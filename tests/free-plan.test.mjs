// FlipHub 2.2.1 — Workers Free profile, synchronization recovery and real-page hero discovery (node --test).
// Runs the real integration/worker.js with mock bindings. Per-run limits are checked from what the mocks observe
// (external requests, R2 calls) and from the Worker's own CPU estimate; Node CPU per run is recorded for the report.
import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createHarness, authHeaders } from "./server.mjs";
import { MockWeb, luxanaShellHtml, expectedHeroUrl } from "./mocks.mjs";
import { LIVE_PAGES } from "./fixtures/live-pages.mjs";

const WORKER = process.env.WORKER || new URL("../integration/worker.js", import.meta.url).pathname;
const FRONTEND = process.env.FRONTEND || new URL("../frontend", import.meta.url).pathname;

const RealDate = Date;
let offset = 0;
class FakeDate extends RealDate {
  constructor(...a) { if (!a.length) super(RealDate.now() + offset); else super(...a); }
  static now() { return RealDate.now() + offset; }
}
globalThis.Date = FakeDate;
const advance = (ms) => { offset += ms; };
const FREE_LIMITS = { cpuEstimateMs: 6, external: 50, storage: 1000 };

function instrument(h) {
  const stats = { storage: 0 };
  for (const m of ["get", "put", "delete", "head", "list"]) {
    const f = h.bucket[m].bind(h.bucket);
    h.bucket[m] = (...a) => { stats.storage += 1; return f(...a); };
  }
  h.runs = [];
  h.freeCron = async () => {
    const before = { storage: stats.storage, clickup: h.counters.clickup, web: h.counters.web, refused: h.counters.refused };
    const cpu = process.cpuUsage();
    await h.cron();
    const used = process.cpuUsage(cpu);
    const meta = JSON.parse(h.bucket.textOf("snapshot/meta.json") || "{}");
    const run = { storage: stats.storage - before.storage, external: (h.counters.clickup - before.clickup) + (h.counters.web - before.web) + (h.counters.refused - before.refused), nodeCpuMs: (used.user + used.system) / 1000, tick: meta.lastTick || {} };
    h.runs.push(run);
    return run;
  };
  return h;
}
async function fresh(opts) {
  offset = 0;
  opts = Object.assign({ worker: WORKER, frontend: FRONTEND, count: 120 }, opts || {});
  opts.env = Object.assign({ FLIPHUB_PLAN: "free" }, opts.env || {});
  return instrument(await createHarness(opts));
}
const meta = (h) => JSON.parse(h.bucket.textOf("snapshot/meta.json") || "null");
async function detail(h, id) {
  const res = await h.call("/api/fh/private/task?id=" + encodeURIComponent(id), { headers: authHeaders("admin@plnt.test") });
  assert.equal(res.status, 200);
  return (await res.json()).task;
}
async function snapshot(h, email) {
  const res = await h.call("/api/fh/private/snapshot", { headers: authHeaders(email || "admin@plnt.test") });
  assert.equal(res.status, 200, await res.clone().text());
  return (await res.json()).view;
}
function assertWithinFree(run, label) {
  assert.ok(run.external <= FREE_LIMITS.external, `${label}: ${run.external} external requests (limit 50)`);
  assert.ok(run.storage <= FREE_LIMITS.storage, `${label}: ${run.storage} R2 calls (limit 1000)`);
  // The Worker allows one "heavy" step per run even if its estimate alone fills the budget; estimates are ~1.5x real.
  assert.ok((run.tick.cpuEstimateMs || 0) <= FREE_LIMITS.cpuEstimateMs + 4.5, `${label}: estimated ${run.tick.cpuEstimateMs} ms CPU`);
}
const report = { runs: [] };

test("free profile: the first snapshot builds over successive scheduled runs, each within Free limits", async () => {
  const h = await fresh();
  let runs = 0;
  while (!(meta(h) && meta(h).dataVersion) && runs < 12) { assertWithinFree(await h.freeCron(), "build run " + runs); runs += 1; advance(5 * 60000); }
  assert.ok(meta(h).dataVersion, "snapshot committed without any browser request");
  assert.ok(runs >= 2, "pages and assembly are split across runs on Free (took " + runs + ")");
  assert.equal(meta(h).taskCount, 120);
  assert.equal(h.bucket.textOf("sync/job.json"), null, "job finished and cleaned up");
  // views follow in the next runs; employees never need a manual action
  for (let i = 0; i < 6 && !meta(h).viewsBuilt; i += 1) { assertWithinFree(await h.freeCron(), "view run " + i); advance(5 * 60000); }
  assert.ok(meta(h).viewsBuilt, "all role views built automatically");
  const view = await snapshot(h, "helmi@plnt.test");
  assert.ok(view.tasks.length > 0 && view.tasks.every((t) => t.marketers.some((m) => m.key === "helmi")));
  report.runs.push(...h.runs.map((r) => ({ phase: "first snapshot", ...r })));
});

test("free profile: HTTPS verification and real hero import finish in background batches and are served", async () => {
  const h = await fresh();
  // Keep the scheduled runs going (5-minute cron) until every RUNNING/READY card has reached a final state;
  // retries are scheduled with backoff, so a card may legitimately wait for its next attempt in between.
  const waiting = async () => (await snapshot(h)).tasks.filter((t) => ["RUNNING", "READY"].includes(t.status) && t.markets.MY.url && ["pending", "importing"].includes(t.markets.MY.hero.state)).length;
  for (let i = 0; i < 400; i += 1) {
    const run = await h.freeCron();
    assertWithinFree(run, "queue run " + i);
    advance(5 * 60000);
    if (i > 20 && i % 5 === 0 && !run.tick.verifyBacklog && !(await waiting())) break;
  }
  const view = await snapshot(h);
  const live = view.tasks.filter((t) => ["RUNNING", "READY"].includes(t.status) && t.markets.MY.url);
  const states = {};
  live.forEach((t) => { states[t.markets.MY.hero.state] = (states[t.markets.MY.hero.state] || 0) + 1; });
  assert.ok(!live.some((t) => ["pending", "importing"].includes(t.markets.MY.hero.state)), "no RUNNING/READY card left waiting: " + JSON.stringify(states));
  const avail = live.filter((t) => t.markets.MY.hero.state === "available");
  assert.ok(avail.length >= live.length * 0.6, `most RUNNING/READY heroes available (${avail.length}/${live.length})`);
  for (const t of avail) {
    const host = new URL(t.markets.MY.verify.https_url).hostname.replace(/^www\./, "");
    const admin = (await detail(h, t.id)).markets.MY.hero.admin;
    if (admin.markup_source === "luxana-page-data") assert.equal(admin.source_url, expectedHeroUrl(host), "hero.* slot chosen, not a popup image");
    else assert.match(admin.source_url, /poster-1254\.webp$/, "static page: largest original from data-lazy-src/srcset (" + admin.source_url + ")");
  }
  // verified websites load live previews: https URL present and approved
  live.filter((t) => ["verified", "https_original"].includes(t.markets.MY.verify.status)).forEach((t) => assert.match(t.markets.MY.verify.https_url, /^https:\/\//));
  // stored image is served through the authorized endpoint with the real MIME type and survives refresh/view rebuilds
  const sample = avail[0];
  const res = await h.call(sample.markets.MY.hero.thumb_url, { headers: authHeaders("admin@plnt.test") });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("Content-Type"), /^image\/(webp|png|jpeg|avif)$/);
  assert.equal((await h.call(sample.markets.MY.hero.thumb_url)).status === 200, false, "no image without Cloudflare Access");
  const heroFetchesBefore = h.web.calls.filter((c) => /cdn\.luxana\.app/.test(c.url)).length;
  for (let i = 0; i < 3; i += 1) { await h.freeCron(); advance(5 * 60000); }
  const again = (await snapshot(h)).tasks.find((t) => t.id === sample.id);
  assert.equal(again.markets.MY.hero.state, "available", "still available after further runs");
  assert.equal(h.web.calls.filter((c) => /cdn\.luxana\.app/.test(c.url)).length, heroFetchesBefore, "unchanged images are not downloaded again");
  report.queue = { runs: h.runs.length, states, available: avail.length, eligible: live.length };
  report.runs.push(...h.runs.map((r) => ({ phase: "queues", ...r })));
});

test("ClickUp synchronization runs before hero work when a run has little budget left", async () => {
  const h = await fresh();
  for (let i = 0; i < 12; i += 1) { await h.freeCron(); advance(5 * 60000); }
  const t = h.clickup.tasks[7];
  h.clickup.touch(t, { name: "Renamed During Queue Backlog" });
  const run = await h.freeCron();
  assert.ok(run.tick.sync && run.tick.sync.startsWith("incremental"), "sync ran: " + run.tick.sync);
  assert.equal((await detail(h, t.id)).name, "Renamed During Queue Backlog", "ClickUp change committed in this run");
  assert.ok(!run.tick.heroes || run.tick.heroes <= 1, "hero work only with the budget left after synchronization");
});

test("overlapping scheduled runs in two isolates: one syncs at a time, nothing is lost or duplicated", async () => {
  const a = await fresh({ env: { FLIPHUB_PLAN: "paid" }, count: 300 });
  const b = instrument(await createHarness({ worker: WORKER, frontend: FRONTEND, bucket: a.bucket, clickup: a.clickup, web: a.web, env: { FLIPHUB_PLAN: "paid", CRON_LOCK_WAIT_MS: "60000" } }));
  a.clickup.latencyMs = 15;
  await Promise.all([a.cron(), b.cron()]);
  const full = a.clickup.calls.filter((c) => /\/task\?/.test(c.path) && !/date_updated_gt/.test(c.path));
  assert.equal(full.length, 3, "the full sync was fetched once (3 pages), not twice: " + full.length);
  const m = meta(a);
  assert.equal(m.taskCount, 300);
  assert.equal(m.consecutiveFailures || 0, 0);
  assert.ok(["cron"].includes(m.lastTick.source));
  const lock = JSON.parse(a.bucket.textOf("sync/lock.json"));
  assert.ok(!lock.expiresAt, "lease released");
  assert.ok(m.lastTickAt, "the waiting run ran after the lease cleared instead of being dropped");
});

test("a request-triggered run in flight never swallows the scheduled run (regression for the 2.2 outage test)", async () => {
  const h = await fresh({ env: { FLIPHUB_PLAN: "paid" }, count: 300 });
  await h.cron();
  advance(5 * 60000);
  h.clickup.failAll = true;
  await h.cron();
  assert.equal(meta(h).consecutiveFailures, 1);
  advance(20 * 60000);
  // Slow storage keeps the fallback run in flight while the scheduled run fires (the timing that failed before).
  for (const m of ["get", "put"]) { const f = h.bucket[m]; h.bucket[m] = async (...x) => { await new Promise((r) => setTimeout(r, 4)); return f(...x); }; }
  const res = await h.call("/api/fh/private/snapshot/version", { headers: authHeaders("helmi@plnt.test") });
  assert.equal((await res.json()).meta.state, "stale");
  h.clickup.failAll = false;
  advance(5 * 60000);
  await h.cron();
  const m = meta(h);
  assert.equal(m.consecutiveFailures, 0, "recovered automatically");
  assert.equal(m.lastTick.source, "cron", "the scheduled run executed its own synchronization");
  assert.ok(Date.parse(m.syncedAt) > Date.now() - 60000);
});

test("free profile: outage keeps the last snapshot, backs off, and recovers on the next scheduled run", async () => {
  const h = await fresh();
  for (let i = 0; i < 12; i += 1) { await h.freeCron(); advance(5 * 60000); }
  const good = meta(h);
  h.clickup.failAll = true;
  await h.freeCron();
  assert.equal(meta(h).consecutiveFailures, 1);
  assert.equal(meta(h).dataVersion, good.dataVersion);
  assert.ok((await snapshot(h, "helmi@plnt.test")).tasks.length > 0, "employees keep the last authorized data");
  h.clickup.failAll = false;
  advance(5 * 60000);
  await h.freeCron();
  assert.equal(meta(h).consecutiveFailures, 0);
  assert.notEqual(meta(h).syncedAt, good.syncedAt);
});

test("free profile: an incomplete reconciliation is resumed across runs and never committed partially", async () => {
  const h = await fresh({ count: 350 });
  for (let i = 0; i < 12; i += 1) { await h.freeCron(); advance(5 * 60000); }
  const before = meta(h);
  const gone = h.clickup.tasks[40];
  h.clickup.archive(gone);
  h.clickup.failPages = new Set([2]);
  advance(7 * 3600000);   // reconciliation due (6 h on Free)
  for (let i = 0; i < 4; i += 1) { await h.freeCron(); advance(5 * 60000); }
  assert.equal(meta(h).dataVersion, before.dataVersion, "no partial reconciliation committed");
  assert.ok(meta(h).lastError, "failure recorded");
  h.clickup.failPages = new Set();
  for (let i = 0; i < 10 && meta(h).taskCount !== 349; i += 1) { await h.freeCron(); advance(5 * 60000); }
  assert.equal(meta(h).taskCount, 349, "completed reconciliation applied");
  assert.equal(h.bucket.keys("sync/staging/").length, 0);
});

test("hero discovery on the observed live page structure picks the hero.* slot, never popup/package images", async () => {
  class LiveWeb extends MockWeb {
    async handle(request) {
      const url = new URL(request.url);
      const m = url.pathname.match(/^\/api\/order-forms\/slug\/([^/]+)$/);
      if (url.hostname === "form.luxana.app" && m && LIVE_PAGES[decodeURIComponent(m[1])]) {
        this.calls.push({ method: request.method, url: url.toString() });
        return Response.json({ success: true, data: { html_preset_content: LIVE_PAGES[decodeURIComponent(m[1])].html } });
      }
      if (LIVE_PAGES[url.hostname]) {
        this.calls.push({ method: request.method, url: url.toString() });
        if (url.protocol === "http:") return new Response(null, { status: 301, headers: { Location: url.toString().replace(/^http:/, "https:") } });
        return new Response(request.method === "HEAD" ? null : luxanaShellHtml(), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
      }
      return super.handle(request);
    }
  }
  const h = await fresh({ web: new LiveWeb(), env: { FLIPHUB_PLAN: "paid" }, count: 60 });
  const running = h.clickup.tasks.find((t) => t.status.status === "RUNNING");
  const hosts = Object.keys(LIVE_PAGES);
  const picked = h.clickup.tasks.filter((t) => t.status.status === "RUNNING").slice(0, 4);
  assert.ok(running && picked.length === 4);
  picked.forEach((t, i) => { h.clickup.setField(t, "myLink", "http://" + hosts[i]); h.clickup.setField(t, "sgLink", undefined); });
  for (let i = 0; i < 4; i += 1) { await h.cron(); advance(31 * 60000); }
  const results = [];
  for (let i = 0; i < picked.length; i += 1) {
    const d = await detail(h, picked[i].id);
    const e = d.markets.MY.hero.admin || {}, v = d.markets.MY.verify;
    const img = await h.call(d.markets.MY.hero.hero_url, { headers: authHeaders("admin@plnt.test") });
    results.push({ host: hosts[i], verify: v.status, verifiedUrl: v.https_url, state: d.markets.MY.hero.state, rule: e.method, slot: e.slot, file: (e.source_url || "").split("/").pop(), stored: e.key, type: img.headers.get("Content-Type"), served: img.status });
  }
  results.forEach((r) => {
    assert.equal(r.verify, "verified", r.host + " HTTP link verified as HTTPS");
    assert.equal(r.verifiedUrl, `https://${r.host}/`);
    assert.equal(r.state, "available", r.host);
    assert.equal(r.file, LIVE_PAGES[r.host].hero, r.host + " picked " + r.file);
    assert.match(r.slot, /^hero\.(png|jpg)$/);
    assert.equal(r.rule, "auto:builder-hero-slot");
    // 2.3.1 note: originals are stored unchanged, so the extension follows the real image format (webp, png, jpg or avif).
    assert.match(r.stored, new RegExp(`^products/kedaisini\\.com/${r.host.split(".")[0]}/MY/hero\\.(webp|png|jpg|avif)$`), "2.3 R2 layout: products/<domain>/<subdomain>/<market>/hero");
    const ext = (r.stored.match(/\.([a-z]+)$/) || [])[1];
    assert.equal(r.type, { webp: "image/webp", png: "image/png", jpg: "image/jpeg", avif: "image/avif" }[ext], "Content-Type follows the stored original");
    assert.equal(r.served, 200, "served through the authorized image endpoint");
  });
  report.livePageFixtures = results;
});

test.after(() => {
  const runs = report.runs;
  const summary = runs.length ? {
    runs: runs.length,
    maxExternal: Math.max(...runs.map((r) => r.external)), maxStorage: Math.max(...runs.map((r) => r.storage)),
    maxCpuEstimateMs: Math.max(...runs.map((r) => r.tick.cpuEstimateMs || 0)),
    nodeCpuMs: { median: runs.map((r) => r.nodeCpuMs).sort((a, b) => a - b)[Math.floor(runs.length / 2)], p95: runs.map((r) => r.nodeCpuMs).sort((a, b) => a - b)[Math.floor(runs.length * 0.95)], max: Math.max(...runs.map((r) => r.nodeCpuMs)) }
  } : null;
  if (process.env.FREE_REPORT) writeFileSync(process.env.FREE_REPORT, JSON.stringify({ summary, queue: report.queue, livePageFixtures: report.livePageFixtures, heaviest: runs.slice().sort((a, b) => b.nodeCpuMs - a.nodeCpuMs).slice(0, 8) }, null, 1));
});

test("change journal: ClickUp edits commit cheaply, compact after many edits, and agree with a full reconciliation", async () => {
  const h = await fresh({ count: 200 });
  for (let i = 0; i < 12; i += 1) { await h.freeCron(); advance(5 * 60000); }
  const base = meta(h);
  const before = h.bucket.textOf("snapshot/data.json");
  // three edits in separate runs: only shards + journal change; the dataset file is untouched
  for (let i = 0; i < 3; i += 1) {
    h.clickup.touch(h.clickup.tasks[10 + i], { name: "Journal Edit " + i });
    const run = await h.freeCron();
    assertWithinFree(run, "edit run " + i);
    advance(5 * 60000);
  }
  assert.equal(h.bucket.textOf("snapshot/data.json"), before, "full dataset not rewritten for small edits");
  assert.equal(meta(h).deltaCount, 3);
  assert.notEqual(meta(h).dataVersion, base.dataVersion);
  for (let i = 0; i < 3; i += 1) assert.equal((await detail(h, h.clickup.tasks[10 + i].id)).name, "Journal Edit " + i, "task detail current");
  for (let i = 0; i < 3; i += 1) { await h.freeCron(); advance(5 * 60000); }
  const view = await snapshot(h);
  assert.ok(view.tasks.some((t) => t.name === "Journal Edit 2"), "role views rebuilt from dataset + journal");
  assert.ok(view.changes.some((c) => c.kind === "name" && c.to === "Journal Edit 2"), "change log updated");
  // many edits: journal compacts into the dataset automatically
  for (let i = 0; i < 160; i += 1) h.clickup.touch(h.clickup.tasks[i], { name: "Bulk " + i });
  h.clickup.latencyMs = 0;
  for (let i = 0; i < 12 && !(meta(h).deltaCount === 0 && meta(h).taskCount === 200); i += 1) { assertWithinFree(await h.freeCron(), "bulk run " + i); advance(5 * 60000); }
  for (let i = 0; i < 6 && meta(h).deltaCount; i += 1) { await h.freeCron(); advance(5 * 60000); }
  assert.equal(meta(h).deltaCount, 0, "journal compacted");
  const compactVersion = meta(h).dataVersion;
  const data = JSON.parse(h.bucket.textOf("snapshot/data.json"));
  assert.equal(data.tasks.filter((t) => /^Bulk /.test(t.name)).length, 160);
  // a full reconciliation of the same ClickUp state produces the same dataset version
  advance(7 * 3600000);
  for (let i = 0; i < 8; i += 1) { await h.freeCron(); advance(5 * 60000); }
  assert.equal(meta(h).dataVersion, compactVersion, "journal + compaction match a full reconciliation exactly");
});
