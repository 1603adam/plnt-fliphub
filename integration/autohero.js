/* PLNT FlipHub 2.6.8 — autonomous hero recovery: durable queue, self-healing states, and scoped browser runner API.
 *
 * The lightweight extraction in worker.js (heroPhase) is unchanged and always runs first. This module:
 *   1. queues new, changed or reactivated MY/SG websites during ClickUp sync, prioritized by operational impact;
 *   2. hands pages that static extraction cannot read to rendered-browser recovery;
 *   3. distinguishes temporary website failures (progressive retry up to 24h + automatic wakeup on website recovery),
 *      genuine manual review cases (ambiguous artwork, held until page/URL/recovery change), and permanent exclusions;
 *   4. lets an optional remote runner (integration/recovery-runner.mjs) lease and submit, and nothing else;
 *   5. verifies the exact stored bytes through both the private and public customer image routes;
 *   6. preserves durable leases, progressive retry deadlines, fairness, rate limits and append-only history in R2.
 *
 * /api/fh/service/hero/* accepts only FLIPHUB_RECOVERY_TOKEN. Without it, lightweight monitoring and recovery
 * run autonomously inside the scheduled Cloudflare Worker and browser-only pages wait for runner configuration or `npm run heroes`. */
export const AUTO_VERSION = "2.6.8";
export const AUTO_KEYS = { queue: "state/auto-hero/queue.json", history: "state/auto-hero/history.json", leases: "state/auto-hero/leases.json" };
export const RECOVERY_STATES = {
  queued: { key: "queued", label: "Queued" },
  extracting: { key: "extracting", label: "Extracting" },
  browser_recovery_required: { key: "browserRecoveryRequired", label: "Browser Recovery Required" },
  recovering: { key: "recovering", label: "Recovering" },
  awaiting_publication: { key: "awaitingPublication", label: "Awaiting Publication" },
  image_recovered: { key: "imageRecovered", label: "Image Recovered" },
  manual_review_required: { key: "manualReviewRequired", label: "Manual Review Required" },
  external_website_failure: { key: "externalWebsiteFailure", label: "External Website Failure" }
};
/* 2.6.8: external_website_failure is NEVER a permanent dead-end. Only completed recoveries are disposable first when trimming;
   manual_review_required pauses until a page/URL change, website recovery or administrator action. */
const COMPLETED = new Set(["image_recovered"]);
const EXTERNAL = /^(HTTP_|DNS_FAILED|TLS_FAILED|TIMEOUT|UNREACHABLE|DOMAIN_|REDIRECT_|UNSAFE_|ORIGIN_|HTTPS_UNAVAILABLE|MAINTENANCE_|SOFT_404_|SITE_UNAVAILABLE|PAGE_NOT_FOUND|AUTOMATION_REFUSED)/;
const IMMEDIATE_COOLDOWN_REASONS = /^(DNS_FAILED|DOMAIN_EXPIRED_PAGE|REDIRECT_UNRELATED|DOMAIN_NOT_APPROVED|MAINTENANCE_PAGE|SOFT_404_PAGE|ORIGIN_ERROR_PAGE)/;
export const PROGRESSIVE_RETRY_MS = [5 * 60000, 15 * 60000, 30 * 60000, 60 * 60000, 3 * 3600000, 6 * 3600000, 24 * 3600000];
const MAX_QUEUE = 400, MAX_HISTORY = 500, PER_COMMIT = 80;

export function progressiveRetryMs(attempt, key, capMs) {
  const maxCap = capMs || 24 * 3600000;
  const idx = Math.max(0, Math.min((Number(attempt) || 1) - 1, PROGRESSIVE_RETRY_MS.length - 1));
  const base = Math.min(PROGRESSIVE_RETRY_MS[idx], maxCap);
  let h = 0;
  const seed = String(key || "") + ":" + String(attempt || 1);
  for (let i = 0; i < seed.length; i += 1) h = ((h << 5) - h + seed.charCodeAt(i)) | 0;
  const pct = 0.02 + ((Math.abs(h) % 61) / 1000); // 2%..8% deterministic jitter spreads concurrent retries
  if (base >= maxCap) return Math.max(60000, Math.round(maxCap * (1 - pct))); // capped up to 24h
  return Math.min(maxCap, Math.round(base * (1 + pct)));
}

export function createAutoHero(d) {
  const { WorkerError, json, jsonError, readJson, updateJson, assetBucket, authed, canManageHero, getTaskRecord, marketUrl, heroEligible, isUnbuiltStatus, domainStateOf,
    KEYS, decodeIndex, importRenderedHero, note, appendActivity, probePrivateAsset, probePublicImage, publicPid, shaBinary, numEnv, memoClear,
    sameWebsite, heroIsManual, publicEnabled, loadHeroIndex, loadIndex, loadLinks, linkTasks, markHeroRetry, runTick } = d;
  const nowIso = () => new Date().toISOString();
  const up = (v) => String(v || "").trim().toUpperCase();
  const cfg = (env) => ({
    enabled: String(env.FLIPHUB_RECOVERY_ENABLED || "1") !== "0", token: String(env.FLIPHUB_RECOVERY_TOKEN || ""), wakeUrl: String(env.FLIPHUB_RECOVERY_WAKE_URL || ""),
    maxAttempts: numEnv(env, "FLIPHUB_RECOVERY_MAX_ATTEMPTS", 3, 1, 8), concurrency: numEnv(env, "FLIPHUB_RECOVERY_CONCURRENCY", 3, 1, 8), batch: numEnv(env, "FLIPHUB_RECOVERY_BATCH", 3, 1, 8),
    ratePerHour: numEnv(env, "FLIPHUB_RECOVERY_RATE_PER_HOUR", 60, 1, 600), leaseMs: numEnv(env, "FLIPHUB_RECOVERY_LEASE_MS", 15 * 60000, 60000, 3600000), wakeMs: numEnv(env, "FLIPHUB_RECOVERY_WAKE_MS", 5 * 60000, 60000, 3600000)
  });
  const serviceConfigured = (env) => cfg(env).enabled && cfg(env).token.length >= 24;
  const emptyQueue = () => ({ schema: 2, version: "0", items: [] });
  const emptyLeases = () => ({ schema: 2, grants: [], items: [], lastLeaseAt: null, lastSubmitAt: null, lastSuccessAt: null, totalRecovered: 0 });
  const queueOf = async (bucket) => (await readJson(bucket, AUTO_KEYS.queue)).data || emptyQueue();
  const leasesOf = async (bucket) => (await readJson(bucket, AUTO_KEYS.leases)).data || emptyLeases();
  const live = (l, c, now) => now - (l.at || 0) < c.leaseMs;
  const entriesOf = async (bucket) => (decodeIndex((await readJson(bucket, KEYS.heroIndex)).data, "hero") || {}).entries || {};
  const needsBrowser = (e) => Boolean(e && (e.browser_required || e.reason === "CLIENT_RENDERED" || e.reason === "CLIENT_RENDERED_NO_DATA"));
  const hasImage = (e, url) => Boolean(e && e.state === "available" && e.key && (heroIsManual(e) || sameWebsite(e.website_url, url)));
  const rankOfStatus = (st, priority) => {
    const s = up(st);
    if (priority === "recovering" && s === "RUNNING") return 1;
    if (s === "RUNNING") return 0;
    if (s === "READY") return 2;
    if (s === "PAUSE") return 3;
    return 4;
  };

  async function history(bucket, events) {
    const list = [].concat(events || []);
    if (!list.length) return;
    await updateJson(bucket, AUTO_KEYS.history, () => ({ schema: 1, startedAt: nowIso(), items: [] }), (doc) => { const at = nowIso(); doc.items = list.map((e) => Object.assign({ at }, e)).concat(doc.items || []).slice(0, MAX_HISTORY); return true; });
  }
  const touch = (doc) => { doc.version = Date.now().toString(36); doc.updatedAt = nowIso(); return true; };
  async function patchItem(bucket, key, patch) {
    return updateJson(bucket, AUTO_KEYS.queue, emptyQueue, (doc) => { const it = (doc.items = doc.items || []).find((x) => x && x.key === key); if (!it) return false; Object.assign(it, patch); return touch(doc); });
  }
  /* Active, temporarily failing and review items stay ahead of already recovered ones so temporary outages are never evicted. */
  const trim = (items) => {
    const active = items.filter((x) => x && !COMPLETED.has(x.stage));
    const done = items.filter((x) => x && COMPLETED.has(x.stage));
    return done.slice(-Math.max(0, MAX_QUEUE - active.length)).concat(active.slice(-MAX_QUEUE));
  };
  function eligibleUrl(env, task, market) {
    const url = marketUrl(task, market);
    if (!url || !heroEligible(env).has(up(task.status)) || isUnbuiltStatus(task.status)) return null;
    try { return domainStateOf(url, env) === "approved" ? url : null; } catch (err) { return null; }
  }
  const newItem = (task, market, url, source, priority) => ({
    key: `${task.id}::${market}`, taskId: task.id, market, url, name: String(task.name || "").slice(0, 180), status: String(task.status || ""),
    source, stage: "queued", priority, browserAttempts: 0, totalAttempts: 0, addedAt: nowIso(), nextAt: null, recheckAt: null, failedAt: null, recoveredAt: null, reason: null, leaseId: null, sha: null, notified: false
  });

  /* ---------- state of one website ---------- */
  function stageOf(item, e, leased, c, vEntry, now) {
    const tNow = now || Date.now();
    if (hasImage(e, item.url) && !(e && e.revalidate_due)) return item.stage === "awaiting_publication" && item.sha ? "awaiting_publication" : "image_recovered";
    if (item.stage === "recovering" && leased) return "recovering";
    // Genuine manual review stays paused until URL changes, website recovers after failure, or explicit retry.
    if (item.stage === "manual_review_required") return "manual_review_required";
    // 2.6.8: external_website_failure is recoverable! Wake automatically when website health recovers or extended recheck arrives on a reachable site.
    if (item.stage === "external_website_failure") {
      const siteOffline = Boolean(vEntry && (vEntry.status === "failed" || vEntry.status === "retry") && sameWebsite(vEntry.original_url, item.url));
      // Account for 1-second epoch rounding in vIndex: require explicit recovered_at > failedAt + 1s
      const recoveredSinceFailure = Boolean(vEntry && vEntry.status === "verified" && sameWebsite(vEntry.original_url, item.url) && vEntry.recovered_at && (!item.failedAt || Date.parse(vEntry.recovered_at) > Date.parse(item.failedAt) + 1000));
      const recheckDue = Boolean(!siteOffline && item.recheckAt && Date.parse(item.recheckAt) <= tNow);
      if (!recoveredSinceFailure && !recheckDue) return "external_website_failure";
      return needsBrowser(e) ? "browser_recovery_required" : "queued";
    }
    if (!e) {
      if (vEntry && (vEntry.status === "failed" || vEntry.status === "retry") && sameWebsite(vEntry.original_url, item.url)) return "external_website_failure";
      return "queued";
    }
    if (e.revalidate_due) return "extracting";
    const reason = String(item.reason || e.reason || e.last_error || "");
    if ((item.browserAttempts || 0) >= c.maxAttempts) return EXTERNAL.test(reason) ? "external_website_failure" : "manual_review_required";
    if (e.state === "unavailable" && IMMEDIATE_COOLDOWN_REASONS.test(reason)) return "external_website_failure";
    if (vEntry && (vEntry.status === "failed" || vEntry.status === "retry") && sameWebsite(vEntry.original_url, item.url) && e.state !== "available") return "external_website_failure";
    if (needsBrowser(e) || e.state === "unavailable") return "browser_recovery_required";
    if (e.state === "review") return "manual_review_required";
    return e.state === "importing" || (e.attempts || 0) > 0 ? "extracting" : "queued";
  }

  async function queueMap(bucket) { const now = Date.now(), map = new Map(); for (const x of (await queueOf(bucket)).items || []) if (x && x.key) map.set(x.key, x); map.at = now; return map; }
  /* Delivered as hero.recovery with the role-filtered views; null where no website can have a hero. */
  function recoveryOf(entry, task, market, env, item, verify) {
    const url = task && marketUrl(task, market);
    if (!url || !heroEligible(env || {}).has(up(task.status)) || isUnbuiltStatus(task.status)) return null;
    const stage = stageOf(item && sameWebsite(item.url, url) ? item : { url, stage: "queued" }, entry, true, cfg(env || {}), verify, Date.now());
    const s = RECOVERY_STATES[stage] || RECOVERY_STATES.queued;
    const hasSavedHero = hasImage(entry, url);
    return {
      state: stage, label: s.label, i18n: "ah.state." + s.key,
      manual: Boolean(entry && heroIsManual(entry)),
      hasStoredHero: hasSavedHero,
      nextRetryAt: (item && (item.recheckAt || item.nextAt)) || (entry && entry.next_attempt_at) || (verify && verify.next_attempt_at) || null,
      reason: stage === "image_recovered" ? null : (item && item.reason) || (entry && (entry.reason || entry.last_error)) || (verify && verify.reason) || null
    };
  }

  /* ---------- new, changed or reactivated websites, called by the ClickUp commit ---------- */
  async function onDataCommit({ tick, tasks, created }) {
    const env = tick.env, bucket = tick.bucket, index = tick.hIndex || await loadHeroIndex(bucket, tick), entries = (index && index.entries) || {}, adds = [];
    const dropKeys = new Set();
    for (const task of tasks || []) for (const market of ["MY", "SG"]) {
      const key = `${task.id}::${market}`;
      const url = eligibleUrl(env, task, market);
      if (!url) {
        // Killed or unbuilt tasks stop consuming recovery resources (stored R2 images are NEVER deleted).
        if (!heroEligible(env).has(up(task.status)) || isUnbuiltStatus(task.status) || !marketUrl(task, market)) dropKeys.add(key);
        continue;
      }
      if (hasImage(entries[key], url)) continue;
      adds.push(newItem(task, market, url, created && created.has(task.id) ? "clickup-created" : "clickup-change", up(task.status) === "RUNNING" ? "high" : "normal"));
    }
    adds.sort((a, b) => rankOfStatus(a.status, a.priority) - rankOfStatus(b.status, b.priority));
    const bounded = adds.slice(0, PER_COMMIT), queued = [];
    if (!bounded.length && !dropKeys.size) return 0;
    await updateJson(bucket, AUTO_KEYS.queue, emptyQueue, (doc) => {
      queued.length = 0;
      const beforeLen = (doc.items || []).length;
      doc.items = (doc.items || []).filter((x) => x && !dropKeys.has(x.key));
      let changed = doc.items.length !== beforeLen;
      for (const add of bounded) {
        const at = doc.items.findIndex((x) => x && x.key === add.key), old = doc.items[at];
        if (old && !COMPLETED.has(old.stage) && old.stage !== "external_website_failure" && old.stage !== "manual_review_required" && sameWebsite(old.url, add.url)) {
          old.status = add.status;
          if (add.priority === "high") old.priority = "high";
          changed = true;
          continue;
        }
        if (at >= 0) doc.items.splice(at, 1);
        doc.items.push(add); queued.push(add); changed = true;
      }
      if (!changed) return false;
      doc.items = trim(doc.items); return touch(doc);
    });
    if (!queued.length) return 0;
    const keys = queued.slice(0, 12).map((a) => a.key);
    await updateJson(bucket, KEYS.priority, () => ({ items: [], repair: [] }), (doc) => { const now = Date.now(); doc.items = (doc.items || []).filter((x) => !keys.includes(x.key) && now - x.at < 24 * 3600000).slice(-28).concat(keys.map((key) => ({ key, at: now }))); return true; });
    await history(bucket, queued.map((a) => ({ key: a.key, event: "queued", source: a.source, url: a.url })));
    tick.result.autoHeroQueued = queued.length;
    return queued.length;
  }

  /* ---------- 2.6.8: called when verificationPhase detects a previously failing website is back online (same URL!) ---------- */
  async function onWebsiteRecovered(tick, recoveredSites) {
    if (!recoveredSites || !recoveredSites.length) return 0;
    const env = tick.env, bucket = tick.bucket, now = nowIso();
    const entries = ((tick.hIndex && tick.hIndex.entries) || await entriesOf(bucket));
    let woken = 0;
    await updateJson(bucket, AUTO_KEYS.queue, emptyQueue, (doc) => {
      doc.items = doc.items || [];
      let touched = false;
      for (const site of recoveredSites) {
        const st = up(site.task && site.task.status);
        if (!heroEligible(env).has(st) || isUnbuiltStatus(st)) continue;
        const e = entries[site.key];
        const existing = doc.items.find((x) => x && x.key === site.key);
        if (existing) {
          existing.url = site.url;
          existing.status = site.task.status;
          existing.stage = hasImage(e, site.url) ? "extracting" : (needsBrowser(e) ? "browser_recovery_required" : "queued");
          existing.priority = st === "RUNNING" ? "recovering" : "normal";
          existing.browserAttempts = 0;
          existing.nextAt = null;
          existing.recheckAt = null;
          existing.failedAt = null;
          existing.recoveredAt = now;
          existing.reason = null;
          touched = true; woken += 1;
        } else if (!hasImage(e, site.url) || (e && !heroIsManual(e))) {
          const item = newItem(site.task, site.market, site.url, "website-recovered", st === "RUNNING" ? "recovering" : "normal");
          item.stage = hasImage(e, site.url) ? "extracting" : (needsBrowser(e) ? "browser_recovery_required" : "queued");
          item.recoveredAt = now;
          doc.items.push(item);
          touched = true; woken += 1;
        }
      }
      if (!touched) return false;
      doc.items = trim(doc.items); return touch(doc);
    });
    if (woken) {
      await history(bucket, recoveredSites.slice(0, 25).map((s) => ({ key: s.key, event: "website_recovered", url: s.url })));
      memoClear("idx:"); memoClear("served:");
    }
    return woken;
  }

  /* ---------- every run: states, self-healing wakeups, expired leases, publication check, backlog, wake-up ---------- */
  async function phase(tick) {
    const env = tick.env, bucket = tick.bucket, now = Date.now(), c = cfg(env);
    const q = await queueOf(bucket);
    const hasQueueItems = Boolean(q.items && q.items.length);
    // 2.6.8 Free-plan optimization: if no browser jobs are queued and this tick did not touch hIndex, skip heavy index parses!
    if (!hasQueueItems && !tick.hIndex) return;
    const index = tick.hIndex || (tick.hIndex = await loadHeroIndex(bucket, tick)), entries = (index && index.entries) || {};
    const known = new Set((q.items || []).map((x) => x.key)), adds = [];
    const waitingKeys = tick.hIndex ? Object.keys(entries).filter((k) => !known.has(k) && needsBrowser(entries[k]) && entries[k].state !== "available").slice(0, 200) : [];
    if (!known.size && !waitingKeys.length) return;
    const links = await loadLinks(tick), activeTasks = new Map(links ? linkTasks(links).map((t) => [t.id, t]) : []);
    if (waitingKeys.length && (q.items || []).length < MAX_QUEUE && activeTasks.size) {
      for (const k of waitingKeys) {
        const [id, market] = k.split("::"), t = activeTasks.get(id), url = t && eligibleUrl(env, t, market);
        if (url) { adds.push(newItem(t, market, url, "backlog", up(t.status) === "RUNNING" ? "high" : "normal")); known.add(k); }
        if (adds.length >= 20) break;
      }
    }
    if (!known.size && !adds.length) return;
    const needsV = Boolean(tick.vIndex || (q.items || []).some((x) => x.stage === "external_website_failure" || x.stage === "browser_recovery_required"));
    const vIndex = tick.vIndex || (needsV && loadIndex ? (tick.vIndex = await loadIndex(bucket, KEYS.verifyIndex, tick, env)) : { entries: {} });
    const vEntries = (vIndex && vIndex.entries) || {};
    const leases = await leasesOf(bucket), leased = new Set((leases.items || []).filter((l) => live(l, c, now)).map((l) => l.key));
    const patches = new Map(), tell = [], dropKilled = new Set(), wakeHeroKeys = [];
    let checks = 0;

    for (const it of (q.items || []).concat(adds)) {
      if (activeTasks.size) {
        const liveTask = activeTasks.get(it.taskId);
        // Clean up jobs for tasks that were killed, moved to unbuilt, or had their market link removed (never deletes R2 images).
        if (!liveTask || !eligibleUrl(env, liveTask, it.market)) { dropKilled.add(it.key); continue; }
        if (liveTask.status && liveTask.status !== it.status) it.status = liveTask.status;
      }
      const e = entries[it.key], v = vEntries[it.key];
      const nextStage = stageOf(it, e, leased.has(it.key), c, v, now);
      const next = { stage: nextStage };

      // Self-healing transition out of external_website_failure when website recovered or extended retry deadline arrived
      if (it.stage === "external_website_failure" && (nextStage === "queued" || nextStage === "browser_recovery_required")) {
        next.browserAttempts = 0;
        next.nextAt = null;
        next.recheckAt = null;
        next.failedAt = null;
        next.recoveredAt = nowIso();
        if (!needsBrowser(e) && v && v.status === "verified") wakeHeroKeys.push(it.key);
      }
      // Ensure any item entering external_website_failure has a persistent future retry schedule (never null/abandoned)
      if (nextStage === "external_website_failure" && !it.recheckAt) {
        const stepAttempt = Math.max(1, (it.totalAttempts || it.browserAttempts || (v && v.attempts) || 1));
        next.failedAt = it.failedAt || nowIso();
        next.recheckAt = (v && v.next_attempt_at && Date.parse(v.next_attempt_at) > now) ? v.next_attempt_at : new Date(now + progressiveRetryMs(stepAttempt, it.key)).toISOString();
      }
      if (next.stage === "awaiting_publication" && checks < 2) {
        checks += 1;
        const task = await getTaskRecord(env, it.taskId).catch(() => null);
        const res = task && await verifyDelivery(env, task, it.market, it.sha, entries);
        if (res && res.complete) { next.stage = "image_recovered"; next.delivery = res.summary; }
      }
      // Administrators are notified ONLY when genuine human review is required (temporary website failures self-heal).
      if (next.stage === "manual_review_required" && !it.notified) {
        next.notified = true;
        tell.push(Object.assign({}, it, next, { reason: it.reason || (e || {}).reason || null }));
      }
      if (next.stage !== it.stage || next.notified || next.recheckAt || next.recoveredAt) patches.set(it.key, { was: it.stage, lease: it.leaseId || null, next });
    }

    if (patches.size || adds.length || dropKilled.size) await updateJson(bucket, AUTO_KEYS.queue, emptyQueue, (doc) => {
      doc.items = (doc.items || []).filter((x) => x && !dropKilled.has(x.key));
      adds.forEach((a) => { if (!doc.items.some((x) => x.key === a.key)) doc.items.push(a); });
      doc.items.forEach((x) => { const p = patches.get(x.key); if (p && x.stage === p.was && (x.leaseId || null) === p.lease) Object.assign(x, p.next); });
      doc.items = trim(doc.items); return touch(doc);
    });
    if (wakeHeroKeys.length) {
      await updateJson(bucket, KEYS.priority, () => ({ items: [], repair: [] }), (doc) => {
        const tNow = Date.now(), ks = wakeHeroKeys.slice(0, 8);
        doc.items = (doc.items || []).filter((x) => !ks.includes(x.key) && tNow - x.at < 24 * 3600000).slice(-28).concat(ks.map((key) => ({ key, at: tNow })));
        return true;
      });
    }
    if (patches.size || adds.length || dropKilled.size) { memoClear("idx:"); memoClear("served:"); }
    for (const x of tell.slice(0, 10)) {
      const task = x.name ? null : await getTaskRecord(env, x.taskId).catch(() => null);
      note(tick, { kind: x.stage === "manual_review_required" ? "hero_manual_review_required" : "hero_external_website_failure", task_id: x.taskId, name: x.name || (task && task.name) || x.taskId, from: x.market, to: x.reason || "" });
    }
    const due = (q.items || []).concat(adds).filter((x) => {
      if (dropKilled.has(x.key)) return false;
      const p = patches.get(x.key), stg = p ? p.next.stage : x.stage;
      const v = vEntries[x.key];
      const siteDown = Boolean(v && (v.status === "failed" || v.status === "retry") && v.next_attempt_at && Date.parse(v.next_attempt_at) > now);
      return stg === "browser_recovery_required" && !siteDown && (!x.nextAt || Date.parse(x.nextAt) <= now);
    }).length;
    tick.result.autoHeroWaitingBrowser = due;
    if (due && serviceConfigured(env) && /^https:\/\//.test(c.wakeUrl) && now - (Date.parse(leases.lastWakeAt || 0) || 0) >= c.wakeMs) {
      await updateJson(bucket, AUTO_KEYS.leases, emptyLeases, (doc) => { doc.lastWakeAt = nowIso(); return true; });
      try { const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 4000); await fetch(c.wakeUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ waiting: Math.min(due, 100) }), signal: ctrl.signal }); clearTimeout(timer); }
      catch (err) { tick.result.autoHeroWakeError = "WAKE_FAILED"; }
    }
  }

  /* ---------- delivery: the bytes that employees and customers really receive ---------- */
  async function verifyDelivery(env, task, market, sha, entries) {
    const bytesSha = async (res) => (res && res.status === 200 ? shaBinary(new Uint8Array(await res.arrayBuffer())) : null);
    const out = { privateOk: false, publicOk: false, applicable: up(task.status) === "RUNNING" && publicEnabled(env), servedMarket: market };
    try { out.privateOk = (await bytesSha(await probePrivateAsset(task.id, market, env))) === sha; } catch (err) {}
    if (out.applicable) {
      try {
        const pid = await publicPid(task.id), res = await probePublicImage(pid, env), fallback = res && res.headers.get("X-FlipHub-Fallback"), got = await bytesSha(res);
        if (got && !fallback) {
          if (got === sha) out.publicOk = true;
          else {
            const other = market === "MY" ? "SG" : "MY", oe = entries && entries[`${task.id}::${other}`], img = (((await readJson(assetBucket(env), KEYS.publicImages)).data || {}).images || {})[pid];
            if (oe && oe.state === "available" && img && img.key === oe.key) { out.publicOk = true; out.servedMarket = other; }
          }
        }
      } catch (err) {}
    }
    out.complete = out.privateOk && (!out.applicable || out.publicOk);
    out.summary = { private: out.privateOk, public: out.applicable ? out.publicOk : null, servedMarket: out.servedMarket, at: nowIso() };
    return out;
  }

  /* ---------- service API ---------- */
  async function serviceAuth(request, env) {
    if (!serviceConfigured(env)) throw new WorkerError(503, "RECOVERY_SERVICE_NOT_CONFIGURED", "Automatic browser recovery is not configured on this Worker.");
    const enc = new TextEncoder(), a = await shaBinary(enc.encode(String(request.headers.get("X-FlipHub-Service-Token") || ""))), b = await shaBinary(enc.encode(cfg(env).token));
    let diff = 0;
    for (let i = 0; i < b.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    if (diff) throw new WorkerError(401, "SERVICE_TOKEN_INVALID", "A valid recovery service token is required.");
  }
  async function lease(env, limit) {
    const bucket = assetBucket(env), c = cfg(env), now = Date.now(), q = await queueOf(bucket), entries = await entriesOf(bucket);
    const vEntries = loadIndex ? ((await loadIndex(bucket, KEYS.verifyIndex, null, env)) || {}).entries || {} : {};
    const waiting = [];
    for (const x of q.items || []) {
      const v = vEntries[x.key];
      const siteDown = Boolean(v && (v.status === "failed" || v.status === "retry") && sameWebsite(v.original_url, x.url) && v.next_attempt_at && Date.parse(v.next_attempt_at) > now);
      // Wake an external_website_failure job when website explicitly recovered after failure or its extended recheck deadline arrived
      const canWakeExternal = x.stage === "external_website_failure" && !siteDown && Boolean((v && v.status === "verified" && v.recovered_at && (!x.failedAt || Date.parse(v.recovered_at) > Date.parse(x.failedAt) + 1000)) || (x.recheckAt && Date.parse(x.recheckAt) <= now));
      if (!canWakeExternal && (!/^(browser_recovery_required|recovering)$/.test(x.stage) || (x.browserAttempts || 0) >= c.maxAttempts || (x.nextAt && Date.parse(x.nextAt) > now))) continue;
      if (siteDown || (hasImage(entries[x.key], x.url) && !(entries[x.key] && entries[x.key].revalidate_due))) continue;
      waiting.push(Object.assign({}, x, canWakeExternal ? { browserAttempts: 0 } : null));
    }
    waiting.sort((a, b) => rankOfStatus(a.status, a.priority) - rankOfStatus(b.status, b.priority) || Date.parse(a.addedAt || 0) - Date.parse(b.addedAt || 0));
    let granted = [];
    await updateJson(bucket, AUTO_KEYS.leases, emptyLeases, (doc) => {
      granted = [];
      doc.items = (doc.items || []).filter((l) => live(l, c, now));                    // expired leases are reclaimed here
      doc.grants = (doc.grants || []).filter((t) => now - t < 3600000);
      const size = Math.min(Math.max(1, Number(limit) || c.batch), c.batch, c.ratePerHour - doc.grants.length, c.concurrency - doc.items.length);
      if (size <= 0) return false;
      const free = waiting.filter((x) => !doc.items.some((l) => l.key === x.key));
      const high = free.filter((x) => up(x.status) === "RUNNING"), rest = free.filter((x) => up(x.status) !== "RUNNING");
      // Running products first, but at least a third of every batch of three or more goes to READY/PAUSE waiting longest.
      const share = size >= 3 ? Math.min(rest.length, Math.floor(size / 3)) : 0;
      const picked = high.slice(0, size - share).concat(rest); picked.length = Math.min(picked.length, size);
      for (const x of picked) { const id = crypto.randomUUID(); doc.items.push({ id, key: x.key, at: now }); doc.grants.push(now); granted.push({ leaseId: id, item: x }); }
      if (granted.length) doc.lastLeaseAt = nowIso();
      return granted.length > 0;
    });
    const jobs = [], dropped = [];
    for (const g of granted) {
      const x = g.item, task = await getTaskRecord(env, x.taskId).catch(() => null), url = task && eligibleUrl(env, task, x.market), other = x.market === "MY" ? "SG" : "MY";
      if (!url) { dropped.push(x.key); continue; }
      const otherUrl = eligibleUrl(env, task, other);
      const otherVerify = vEntries[`${x.taskId}::${other}`];
      const otherHealthy = Boolean(otherUrl && !(otherVerify && (otherVerify.status === "failed" || otherVerify.status === "retry")));
      const attempt = (x.browserAttempts || 0) + 1;
      jobs.push({ leaseId: g.leaseId, key: x.key, taskId: x.taskId, market: x.market, url, otherMarket: otherHealthy ? { market: other, url: otherUrl } : null, status: up(task.status), attempt });
    }
    if (dropped.length) await updateJson(bucket, AUTO_KEYS.leases, emptyLeases, (doc) => { doc.items = (doc.items || []).filter((l) => !dropped.includes(l.key)); return true; });
    if (granted.length) await updateJson(bucket, AUTO_KEYS.queue, emptyQueue, (doc) => {
      doc.items = (doc.items || []).filter((x) => !dropped.includes(x.key));
      for (const j of jobs) {
        const x = doc.items.find((y) => y.key === j.key);
        if (x) {
          const total = (x.totalAttempts || 0) + 1;
          Object.assign(x, { stage: "recovering", url: j.url, leaseId: j.leaseId, browserAttempts: j.attempt, totalAttempts: total, recheckAt: null, nextAt: new Date(now + progressiveRetryMs(total, j.key)).toISOString() });
        }
      }
      return touch(doc);
    });
    await history(bucket, jobs.map((j) => ({ key: j.key, event: "leased", attempt: j.attempt })));
    memoClear("idx:");
    return jobs;
  }

  async function submit(request, env, ctx) {
    const bucket = assetBucket(env), c = cfg(env), now = Date.now();
    let body; try { body = await request.json(); } catch (err) { throw new WorkerError(400, "INVALID_JSON", "Request body must be JSON."); }
    const taskId = String(body.taskId || ""), market = body.market === "SG" ? "SG" : "MY", key = `${taskId}::${market}`;
    const held = ((await leasesOf(bucket)).items || []).find((l) => l.id === String(body.leaseId || "") && l.key === key && live(l, c, now));
    if (!held) throw new WorkerError(409, "LEASE_REQUIRED", "No active lease for this website.");
    const item = ((await queueOf(bucket)).items || []).find((x) => x.key === key) || {};
    const settle = async (patch, event, succeeded) => {
      await patchItem(bucket, key, Object.assign({ leaseId: null }, patch));
      await updateJson(bucket, AUTO_KEYS.leases, emptyLeases, (doc) => {
        doc.items = (doc.items || []).filter((l) => l.id !== held.id);
        doc.lastSubmitAt = nowIso();
        if (succeeded) { doc.lastSuccessAt = doc.lastSubmitAt; doc.totalRecovered = (doc.totalRecovered || 0) + 1; }
        return true;
      });
      await history(bucket, Object.assign({ key, attempt: item.browserAttempts || 1, totalAttempts: item.totalAttempts || 1 }, event));
      memoClear("idx:"); memoClear("hero-coverage");
    };
    const code = String(body.code || "").replace(/[^A-Z0-9_]/g, "").slice(0, 60);
    const burstLeft = (item.browserAttempts || 1) < c.maxAttempts;
    const totalAttempts = Math.max(1, item.totalAttempts || item.browserAttempts || 1);
    const backoff = new Date(now + progressiveRetryMs(totalAttempts, key)).toISOString();
    if (body.result === "external") {
      const stage = burstLeft && !IMMEDIATE_COOLDOWN_REASONS.test(code) ? "browser_recovery_required" : "external_website_failure";
      await settle({
        stage, reason: code || "UNREACHABLE",
        nextAt: backoff,
        failedAt: stage === "external_website_failure" ? nowIso() : item.failedAt || null,
        recheckAt: stage === "external_website_failure" ? backoff : null
      }, { event: "external", code, nextRetryAt: backoff }, false);
      return json({ success: true, accepted: false, state: stage, nextRetryAt: backoff }, 202);
    }
    if (body.result === "review") {
      await settle({ stage: "manual_review_required", reason: code || "UNCERTAIN", recheckAt: null }, { event: "review", code }, false);
      return json({ success: true, accepted: false, state: "manual_review_required" }, 202);
    }
    const task = await getTaskRecord(env, taskId);
    if (!task || !marketUrl(task, market)) {
      await settle({ stage: "external_website_failure", reason: "NO_WEBSITE", notified: true }, { event: "dropped" }, false);
      throw new WorkerError(404, "NOT_FOUND", "Task not found.");
    }
    const b64 = String(body.dataBase64 || "");
    if (!b64 || b64.length > 11 * 1024 * 1024) throw new WorkerError(413, "IMAGE_TOO_LARGE", "Provide image bytes of at most 8 MB.");
    let bytes; try { bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)); } catch (err) { throw new WorkerError(400, "INVALID_BASE64", "Image data is not valid base64."); }
    const prev = (await entriesOf(bucket))[key] || null;
    if (body.method !== "browser-render") {
      await settle({ stage: "manual_review_required", reason: "SCREENSHOT_FALLBACK" }, { event: "review", code: "SCREENSHOT_FALLBACK" }, false);
      return json({ success: true, accepted: false, state: "manual_review_required" }, 202);
    }
    const rendered = { method: "browser-render", sourceUrl: String(body.sourceUrl || "").slice(0, 1200), websiteUrl: String(body.websiteUrl || ""), sha256: String(body.sha256 || "").toLowerCase().slice(0, 64), evidence: typeof body.evidence === "string" ? body.evidence.slice(0, 4000) : "", more: false };
    let res;
    try { res = await importRenderedHero({ request, env, ctx, user: { name: "Hero recovery service", email: "hero-recovery@service", role: "admin" }, bucket, task, market, bytes, prev, rendered }); }
    catch (err) {
      const why = err instanceof WorkerError ? err.code : "IMPORT_FAILED";
      if (why === "MANUAL_OVERRIDE_KEPT") await settle({ stage: "image_recovered", reason: null, recheckAt: null }, { event: "manual-kept" }, false);
      else if (why === "WEBSITE_CHANGED") await settle({ stage: "queued", url: marketUrl(task, market), browserAttempts: 0, nextAt: null, recheckAt: null, reason: null }, { event: "website-changed" }, false);
      else if (EXTERNAL.test(why)) await settle({ stage: burstLeft ? "browser_recovery_required" : "external_website_failure", reason: why, nextAt: backoff, failedAt: nowIso(), recheckAt: burstLeft ? null : backoff }, { event: "import-failed", code: why }, false);
      else await settle({ stage: burstLeft ? "browser_recovery_required" : "manual_review_required", reason: why }, { event: "import-failed", code: why }, false);
      throw err;
    }
    const saved = await res.clone().json().catch(() => ({}));
    if (!saved.success) {
      await settle({ stage: "manual_review_required", reason: saved.code || "REVIEW" }, { event: "review", code: saved.code || null }, false);
      return json({ success: true, accepted: false, state: "manual_review_required", code: saved.code || null }, 202);
    }
    memoClear("idx:");
    const sha = await shaBinary(bytes), check = await verifyDelivery(env, task, market, sha, await entriesOf(bucket)), stage = check.complete ? "image_recovered" : "awaiting_publication";
    await settle({ stage, sha, reason: null, failedAt: null, recheckAt: null, nextAt: null, delivery: check.summary }, { event: "recovered", sha256: sha, width: saved.width || null, height: saved.height || null, delivery: check.summary }, true);
    return json({ success: true, accepted: true, state: stage, sha256: sha, width: saved.width || null, height: saved.height || null, delivery: check.summary }, 200);
  }

  async function diagnostics(env, bucket) {
    const c = cfg(env), configured = serviceConfigured(env);
    const leases = bucket ? await leasesOf(bucket) : emptyLeases();
    const q = bucket ? await queueOf(bucket) : emptyQueue();
    const now = Date.now();
    const activeLeases = (leases.items || []).filter((l) => live(l, c, now)).length;
    const waitingJobs = (q.items || []).filter((x) => /^(browser_recovery_required|recovering)$/.test(x.stage) && (!x.nextAt || Date.parse(x.nextAt) <= now)).length;
    const tested = Boolean(leases.lastLeaseAt || leases.lastSubmitAt);
    const state = !configured ? "unconfigured" : !tested ? "configured_untested" : activeLeases > 0 ? "busy" : "healthy";
    return {
      version: AUTO_VERSION,
      configured,
      enabled: c.enabled,
      tested,
      state,
      wakeConfigured: Boolean(/^https:\/\//.test(c.wakeUrl)),
      activeLeases,
      waitingJobs,
      totalRecoveredByRunner: tested ? (leases.totalRecovered || 0) : 0,
      lastLeaseAt: leases.lastLeaseAt || null,
      lastSubmitAt: leases.lastSubmitAt || null,
      lastSuccessAt: leases.lastSuccessAt || null
    };
  }

  async function service(request, env, ctx, path) {
    await serviceAuth(request, env);
    const method = request.method.toUpperCase(), bucket = assetBucket(env);
    if (path === "/api/fh/service/hero/lease" && method === "POST") { const body = await request.json().catch(() => ({})); const jobs = await lease(env, body.limit); return json({ success: true, version: AUTO_VERSION, jobs, leaseMs: cfg(env).leaseMs }, 200); }
    if (path === "/api/fh/service/hero/submit" && method === "POST") return submit(request, env, ctx);
    if (path === "/api/fh/service/hero/status" && method === "GET") {
      const q = await queueOf(bucket), counts = {}, now = Date.now();
      (q.items || []).forEach((x) => { counts[x.stage] = (counts[x.stage] || 0) + 1; });
      const waiting = (q.items || []).filter((x) => {
        if (/^(browser_recovery_required|recovering)$/.test(x.stage)) return !x.nextAt || Date.parse(x.nextAt) <= now;
        if (x.stage === "external_website_failure") return Boolean(x.recheckAt && Date.parse(x.recheckAt) <= now);
        return false;
      }).length;
      return json({ success: true, version: AUTO_VERSION, counts, waiting, updatedAt: q.updatedAt || null }, 200);
    }
    return jsonError(404, "NOT_FOUND", "Service endpoint not approved.");
  }

  /* ---------- "Recover Hero" in the task details ---------- */
  async function recoverOne(request, env, ctx) {
    const user = await authed(request, env, ["admin", "website_team"]), bucket = assetBucket(env), body = await request.json().catch(() => ({}));
    const task = await getTaskRecord(env, String(body.taskId || "")), market = body.market === "SG" ? "SG" : "MY";
    if (!task || !canManageHero(user, task)) throw new WorkerError(404, "NOT_FOUND", "Task not found or not permitted for this role.");
    const url = eligibleUrl(env, task, market), key = `${task.id}::${market}`;
    if (!url) throw new WorkerError(422, "NOT_ELIGIBLE", "This market has no approved website, or the product's status has no hero image.");
    if (hasImage((await entriesOf(bucket))[key], url) && !body.force) return json({ success: true, state: "image_recovered", unchanged: true }, 200);
    await updateJson(bucket, AUTO_KEYS.queue, emptyQueue, (doc) => { doc.items = trim((doc.items || []).filter((x) => x.key !== key).concat(newItem(task, market, url, "manual", "high"))); return touch(doc); });
    await markHeroRetry(env, key);
    await history(bucket, { key, event: "queued", source: "manual" });
    await appendActivity(env, { kind: "hero.recover_requested", actor: { name: user.name, email: user.email, role: user.role }, taskId: task.id, taskName: task.name, fields: [`hero:${market}`], changes: [], result: "success" });
    memoClear();
    const job = runTick(env, { source: "admin-hero-recover", queuesOnly: true }).catch(() => {});
    if (ctx && ctx.waitUntil) ctx.waitUntil(job);
    return json({ success: true, state: "queued", browserService: serviceConfigured(env) ? "configured" : "local-utility-only" }, 202);
  }
  const health = (env) => ({ version: AUTO_VERSION, browserService: serviceConfigured(env) ? "configured" : "local-utility-only" });
  return { onDataCommit, onWebsiteRecovered, phase, service, recoverOne, recoveryOf, queueMap, diagnostics, health };
}
