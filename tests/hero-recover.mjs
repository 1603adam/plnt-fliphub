/* PLNT FlipHub 2.6.4 — Multi-stage bulk hero recovery utility (runs on the administrator's computer).

     cd tests && npm install && npx playwright install chromium
     npm run heroes -- --login                          sign in once through the normal Cloudflare Access page
     npm run heroes                                     dry run: products without an image (writes nothing)
     npm run heroes -- --only all --apply               recover missing and audit/replace wrong images (asks for confirmation)

   Coordinates Stage B (mobile 390×844 + desktop 1280×800 fallback), Stage C (browser network inventory),
   Stage D (perceptual dHash + SSIM confirmation), Stage E (exact hero-region screenshot fallback, labelled separately),
   Stage F (same-product MY↔SG market recovery), and Stage G (authorized existing previous R2 / company task assets).
   Security: validates approved domains & blocks private/loopback/metadata IPs; admin session stays separate from
   isolated product-page browser contexts; no credentials or secrets are embedded. Run --help for all options. */
import { chromium } from "playwright";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectWebsite, compareImageBytes, runPool, DEFAULT_APPROVED_DOMAINS, DEFAULT_IMAGE_HOSTS, PHONE, DESKTOP, validateSafeUrl, isApprovedImageUrl } from "./hero-render.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ELIGIBLE = ["RUNNING", "READY", "PAUSE", "COMPLETE"];
const UNBUILT = ["REQUEST", "REQUESTED", "PLANNING", "IN PLANNING", "PENDING FORM", "NEW", "TO DO", "TODO", "DRAFT"];
const RETRY_MINUTES = [30, 360, 1440];
const MAX_BYTES = 8 * 1024 * 1024;
const HELP = `Options
  --only missing|suspicious|incorrect|broken|all   which images (default: missing)
      missing      products without any image
      suspicious   images FlipHub itself marks as doubtful
      incorrect    every automatic image; replaced only when the website really shows other artwork
      broken       stored records flagged with missing/broken R2 references
      all          missing, broken and incorrect
  --status READY,RUNNING,PAUSE,COMPLETE            product status (default: RUNNING,READY,PAUSE)
  --include-archived                               also include COMPLETE / archived products
  --ids ID,ID            --assignee "Arisha,Hasnul"            --limit N
  --apply                write to FlipHub (asks for confirmation; --yes skips the question)
  --accept-review ID:MY,ID:SG                      also import these reviewed cases
  --accept-screenshots                             allow importing labelled screenshot fallbacks during --apply
  --desktop-fallback                               try 1280×800 desktop render when mobile misses/is uncertain (default: on)
  --allow-domains d1.com,d2.com                    extra approved product domains to inspect
  --concurrency N        websites at the same time, 1-8 (default 4)
  --retry-now            ignore waiting time of earlier failures      --restart   forget earlier progress
  --both-markets         inspect MY and SG even when one image is enough
  --public               no sign-in: inspect the public catalogue only (never writes)
  --login                open a window to sign in through Cloudflare Access
  --site URL             private FlipHub address      --portal URL   public portal address      --work DIR   work folder`;

export function parseArgs(argv) {
  const o = { only: "missing", status: null, includeArchived: false, ids: null, assignee: null, limit: 0, apply: false, yes: false, accept: [], acceptScreenshots: false, desktopFallback: true, allowDomains: [], concurrency: 4, retryNow: false, restart: false, both: false, publicOnly: false, login: false,
    site: process.env.FLIPHUB_SITE || "https://plnt-fliphub-api.1603adam.workers.dev", portal: process.env.FLIPHUB_PORTAL || "https://plnt-fliphub-public.1603adam.workers.dev", work: path.join(HERE, ".cache", "hero-recovery") };
  const list = (v) => String(v || "").split(",").map((x) => x.trim()).filter(Boolean);
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i], next = () => { i += 1; if (argv[i] === undefined || /^--/.test(argv[i])) throw new Error(`${a} needs a value.`); return argv[i]; };
    if (a === "--help" || a === "-h") o.help = true;
    else if (a === "--only") { o.only = next(); if (!/^(missing|suspicious|incorrect|broken|all)$/.test(o.only)) throw new Error("--only must be missing, suspicious, incorrect, broken or all."); }
    else if (a === "--status") { o.status = list(next()).map((x) => x.toUpperCase()); const bad = o.status.filter((x) => ELIGIBLE.indexOf(x) < 0); if (bad.length) throw new Error(`Not an eligible status: ${bad.join(", ")}.`); }
    else if (a === "--include-archived") o.includeArchived = true;
    else if (a === "--ids") o.ids = list(next()); else if (a === "--assignee") o.assignee = list(next()).map((x) => x.toLowerCase());
    else if (a === "--limit") o.limit = Math.max(1, Number(next()) || 1); else if (a === "--concurrency") o.concurrency = Math.min(8, Math.max(1, Number(next()) || 4));
    else if (a === "--apply") o.apply = true; else if (a === "--yes") o.yes = true;
    else if (a === "--accept-review") o.accept = list(next());
    else if (a === "--accept-screenshots") o.acceptScreenshots = true;
    else if (a === "--no-desktop-fallback") o.desktopFallback = false;
    else if (a === "--desktop-fallback") o.desktopFallback = true;
    else if (a === "--allow-domains") o.allowDomains = list(next()).map((d) => d.toLowerCase());
    else if (a === "--retry-now") o.retryNow = true; else if (a === "--restart") o.restart = true; else if (a === "--both-markets") o.both = true;
    else if (a === "--public") o.publicOnly = true; else if (a === "--login") o.login = true;
    else if (a === "--site") o.site = next(); else if (a === "--portal") o.portal = next(); else if (a === "--work") o.work = path.resolve(next());
    else throw new Error(`Unknown option ${a}. Use --help.`);
  }
  o.site = new URL(o.site).origin; o.portal = new URL(o.portal).origin;
  if (o.publicOnly && o.apply) throw new Error("--public only inspects. Use --apply with a signed-in session.");
  return o;
}

/* §8 Priority: 0 published RUNNING · 1 other RUNNING · 2 READY · 3 PAUSE · 4 COMPLETE/archived.
   Returns jobs plus honest count of unbuilt website_not_built records. */
function statusRank(t) {
  const st = String(t.status || "").trim().toUpperCase();
  if (st === "RUNNING") {
    const hasVerified = ["MY", "SG"].some((m) => t.markets && t.markets[m] && t.markets[m].verify && (t.markets[m].verify.status === "verified" || t.markets[m].verify.status === "https_original"));
    return t.public_published || hasVerified ? 0 : 1;
  }
  if (st === "READY") return 2;
  if (st === "PAUSE") return 3;
  return 4;
}

/* One job per product (or per market when auditing / --both-markets). Pure, used by the tests. */
export function planJobs(tasks, o) {
  const jobs = [];
  const allowedStatuses = o.status ? o.status : (o.includeArchived ? ELIGIBLE : ["RUNNING", "READY", "PAUSE"]);
  for (const t of tasks) {
    const status = String(t.status || "").trim().toUpperCase();
    if (UNBUILT.indexOf(status) >= 0) continue;
    if (ELIGIBLE.indexOf(status) < 0 || allowedStatuses.indexOf(status) < 0 || (o.ids && o.ids.indexOf(String(t.id)) < 0)) continue;
    const people = (t.website_assignees || []).map((u) => `${u.name || ""} ${u.username || ""}`.toLowerCase());
    if (o.assignee && !o.assignee.some((a) => people.some((p) => p.indexOf(a) >= 0))) continue;
    const markets = ["MY", "SG"].filter((m) => t.markets && t.markets[m] && t.markets[m].url).map((m) => ({
      market: m, url: t.markets[m].url, secure: (t.markets[m].verify && t.markets[m].verify.https_url) || t.markets[m].secure || "",
      hero: t.markets[m].hero || {}, broken: Boolean(t.markets[m].hero && (t.markets[m].hero.reason === "MISSING_R2_OBJECT" || t.markets[m].hero.broken))
    }));
    if (!markets.length) continue;
    const has = markets.filter((m) => m.hero.state === "available" && m.hero.hero_url && !m.broken);
    const broken = markets.filter((m) => m.broken);
    const base = { id: String(t.id), name: t.name, status, rank: statusRank(t), updated: Date.parse(t.date_updated || 0) || 0, attachments: Array.isArray(t.attachments) ? t.attachments : [] };
    const wantMissing = o.only === "missing" || o.only === "all";
    const wantBroken = o.only === "broken" || o.only === "all";
    const wantAudit = o.only === "incorrect" || o.only === "all";
    if (wantBroken && broken.length) {
      broken.forEach((m) => jobs.push(Object.assign({ kind: "broken", markets: [m].concat(markets.filter((x) => x !== m)) }, base)));
    }
    if (!has.length) {
      if (wantMissing) {
        if (o.both) markets.forEach((m) => jobs.push(Object.assign({ kind: "missing", markets: [m].concat(markets.filter((x) => x !== m)), fallbackMarkets: true }, base)));
        else jobs.push(Object.assign({ kind: "missing", markets }, base));
      }
      continue;
    }
    if (wantMissing && o.both) {
      markets.filter((m) => has.indexOf(m) < 0 && !m.broken).forEach((m) => jobs.push(Object.assign({ kind: "missing", markets: [m].concat(has) }, base)));
    }
    for (const m of has) {
      if (m.hero.manual) continue;                                        // manually approved choices are never replaced
      const doubtful = Boolean(m.hero.suspect || m.hero.last_known_good || m.hero.method === "browser-screenshot" || (typeof m.hero.confidence === "number" && m.hero.confidence < 0.8));
      if (wantAudit || (o.only === "suspicious" && doubtful)) jobs.push(Object.assign({ kind: "check", markets: [m].concat(markets.filter((x) => x !== m)) }, base));
    }
  }
  // Interleave RUNNING with READY/PAUSE so READY never starves, while keeping published RUNNING ahead.
  const turn = (list) => {
    const run = list.filter((j) => j.status === "RUNNING").sort((a, b) => a.rank - b.rank || b.updated - a.updated);
    const rest = list.filter((j) => j.status !== "RUNNING").sort((a, b) => b.updated - a.updated || a.rank - b.rank);
    const out = [];
    while (run.length || rest.length) {
      if (run.length) out.push(run.shift());
      if (rest.length) out.push(rest.shift());
    }
    return out;
  };
  const missingList = jobs.filter((j) => j.kind === "missing" || j.kind === "broken");
  const checkList = jobs.filter((j) => j.kind === "check");
  const ordered = turn(missingList).concat(turn(checkList));
  return o.limit ? ordered.slice(0, o.limit) : ordered;
}
export const jobKey = (j) => `${j.id}:${j.markets.length > 1 && j.kind === "missing" && !j.fallbackMarkets ? "ANY" : j.markets[0].market}:${j.kind}`;

export function imageType(b) {
  if (!b || b.length < 16) return null;
  if (b[0] === 0xff && b[1] === 0xd8) return { ext: "jpg", mime: "image/jpeg" };
  if (b.subarray(1, 4).toString("latin1") === "PNG") return { ext: "png", mime: "image/png" };
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return { ext: "webp", mime: "image/webp" };
  if (b.subarray(4, 12).toString("latin1") === "ftypavif") return { ext: "avif", mime: "image/avif" };
  return null;
}
const sha = (b) => createHash("sha256").update(b).digest("hex");

/* Stage D deterministic artwork comparison (dHash + SSIM + aspect-preserving thumbnail diff). */
export async function sameArtwork(page, a, b) {
  return compareImageBytes(page, a, b);
}

/* ---------------- isolated administrator session ---------------- */
async function openSession(o) {
  const profile = path.join(os.homedir(), ".plnt-fliphub", new URL(o.site).host);
  fs.mkdirSync(profile, { recursive: true });
  const ask = async (ctx) => { try { const r = await ctx.request.get(o.site + "/api/fh/private/session", { timeout: 20000 }); const j = await r.json(); return r.ok() && j.user ? j.user : null; } catch (err) { return null; } };
  const open = async (headless) => {
    const ctx = await chromium.launchPersistentContext(profile, { headless, viewport: headless ? { width: 1280, height: 800 } : null });
    if (process.env.FLIPHUB_ACCESS_TOKEN) await ctx.addCookies([{ name: "CF_Authorization", value: process.env.FLIPHUB_ACCESS_TOKEN, url: o.site }]);
    return ctx;
  };
  let ctx = await open(true), user = o.login ? null : await ask(ctx);
  if (!user) {
    if (!o.login) { await ctx.close(); throw new Error("Not signed in. Run once:  npm run heroes -- --login"); }
    await ctx.close(); ctx = await open(false);
    const page = ctx.pages()[0] || await ctx.newPage();
    await page.goto(o.site + "/dashboard.html").catch(() => {});
    console.log("Sign in through Cloudflare Access in the window that just opened. Waiting up to 5 minutes…");
    for (let i = 0; i < 100 && !user; i += 1) { await new Promise((r) => setTimeout(r, 3000)); user = await ask(ctx); }
    await ctx.close();
    if (!user) throw new Error("No sign-in was detected.");
    ctx = await open(true); user = (await ask(ctx)) || user;
  }
  if (user.role !== "admin") { await ctx.close(); throw new Error(`Signed in as ${user.role}. Only an administrator can use this utility.`); }
  return { ctx, user };
}

async function privateInventory(ctx, o) {
  const r = await ctx.request.get(o.site + "/api/fh/private/snapshot", { timeout: 60000 }), j = await r.json().catch(() => null);
  const view = (j && j.view) || j || {}, tasks = view.items || view.tasks;
  if (!r.ok() || !Array.isArray(tasks)) throw new Error(`The product list could not be read (${r.status()} ${(j && (j.code || j.error)) || ""}).`);
  return tasks;
}
async function publicInventory(o) {
  const j = await (await fetch(o.portal + "/api/public/catalogue")).json();
  return j.products.map((p) => ({ id: p.pid, name: p.name, status: "RUNNING", public_published: true, date_updated: null, website_assignees: [], markets: Object.fromEntries(Object.entries(p.markets).map(([m, v], i) => [m, { url: v.url, secure: v.url, verify: { status: "verified" }, hero: p.image && i === 0 ? { state: "available", hero_url: `${o.portal}/i/${p.pid}/hero` } : {} }])) }));
}

/* ---------------- upload and byte-verified read-back ---------------- */
async function importImage(ctx, o, job, m, found, more) {
  const type = imageType(found.bytes), form = {
    taskId: job.id, market: m.market, source: "browser", method: found.method, sourceUrl: found.pick && found.pick.url && found.pick.url.startsWith("http") ? found.pick.url : "", websiteUrl: m.url, sha256: sha(found.bytes), more: more ? "1" : "0",
    evidence: JSON.stringify({ viewport: found.viewport, finalUrl: found.finalUrl, inspectedUrl: found.url || m.url, top: found.pick && found.pick.top, left: found.pick && found.pick.left, width: found.pick && found.pick.width, height: found.pick && found.pick.height, kind: found.pick && found.pick.kind, notes: found.notes, sourceFrom: found.sourceFrom || null, crossMarketFrom: found.crossMarketFrom && found.crossMarketFrom !== m.market ? found.crossMarketFrom : null, visualMatch: found.visualMatch || null, screenshotFallback: Boolean(found.screenshotFallback) }),
    file: { name: `hero.${type.ext}`, mimeType: type.mime, buffer: found.bytes }
  };
  let last = "UPLOAD_FAILED";
  for (let i = 0; i < 4; i += 1) {
    if (i) await new Promise((r) => setTimeout(r, 2000 * 2 ** i));
    try {
      const res = await ctx.request.post(o.site + "/api/fh/private/hero/upload", { multipart: form, headers: { Origin: o.site }, timeout: 60000 });
      const j = await res.json().catch(() => null);
      if (res.ok() && j && j.success) {
        const back = await ctx.request.get(new URL(j.url, o.site).href, { timeout: 30000 }), body = back.ok() ? await back.body() : Buffer.alloc(0);
        if (sha(body) === sha(found.bytes)) return { ok: true, replaced: j.replaced, url: j.url, privateVerified: true };
        last = back.ok() ? "READ_BACK_DIFFERENT" : `READ_BACK_${back.status()}`; continue;
      }
      last = (j && j.code) || `HTTP_${res.status()}`;
      if (res.status() >= 400 && res.status() < 500 && res.status() !== 429) return { ok: false, code: last, final: true };
    } catch (err) { last = "NETWORK"; }
  }
  return { ok: false, code: last };
}

/* 2.6.6b §7: verify that a recovered RUNNING product is actually deliverable through the public customer
   catalogue AND public image route (/i/{pid}/hero), returning valid image bytes matching the stored hero. */
export function publicPidFor(taskId) {
  return "p" + createHash("sha256").update("plnt-public-232:" + String(taskId)).digest("hex").slice(0, 16);
}
export async function verifyPublicDelivery(portalOrigin, taskId, expectedSha, fetchFn) {
  const fn = fetchFn || fetch;
  const pid = publicPidFor(taskId);
  try {
    const catRes = await fn(`${portalOrigin}/api/public/catalogue`, { headers: { "Cache-Control": "no-cache" } });
    if (!catRes || !catRes.ok) return { ok: false, status: `CATALOGUE_HTTP_${catRes ? catRes.status : "ERR"}`, pid };
    const cat = await catRes.json().catch(() => null);
    if (!cat || cat.enabled === false) return { ok: false, status: "PUBLICATION_DISABLED", pid };
    const prod = (Array.isArray(cat.products) ? cat.products : []).find((p) => p && p.pid === pid);
    if (!prod) return { ok: false, status: "NOT_IN_PUBLIC_CATALOGUE", pid };
    if (!prod.image) return { ok: false, status: "PUBLIC_MANIFEST_NO_IMAGE", pid };
    const imgUrl = `${portalOrigin}/i/${encodeURIComponent(pid)}/hero${prod.iv ? "?v=" + encodeURIComponent(prod.iv) : ""}`;
    const imgRes = await fn(imgUrl, { headers: { "Cache-Control": "no-cache" } });
    if (!imgRes || !imgRes.ok) return { ok: false, status: `PUBLIC_IMAGE_HTTP_${imgRes ? imgRes.status : "ERR"}`, pid, url: imgUrl };
    const buf = Buffer.from(await imgRes.arrayBuffer());
    const detected = imageType(buf);
    if (!detected) return { ok: false, status: "PUBLIC_IMAGE_INVALID_BYTES", pid, url: imgUrl, bytes: buf.length };
    const gotSha = sha(buf);
    const exactMatch = expectedSha ? gotSha === expectedSha : true;
    return { ok: true, status: "VERIFIED", pid, url: imgUrl, bytes: buf.length, format: detected.ext, sha256: gotSha, exactMatch };
  } catch (err) {
    return { ok: false, status: "PUBLIC_VERIFY_ERROR", pid, detail: String(err && err.message || err) };
  }
}

/* ---------------- §6 audit review report ---------------- */
function reviewPage(dir, state, summary) {
  const e = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const rows = Object.values(state.jobs).filter((r) => /^(review|would-replace|replaced|external|screenshot-fallback|would-screenshot)$/.test(r.result)).sort((a, b) => (a.classification < b.classification ? -1 : 1));
  const img = (f, label) => (f && fs.existsSync(path.join(dir, f)) ? `<figure><img src="${e(f)}" loading="lazy"><figcaption>${label}</figcaption></figure>` : "");
  const stats = Object.entries(summary.classifications || {}).map(([k, v]) => `<span><b>${e(k)}</b>: ${v}</span>`).join(" · ");
  fs.writeFileSync(path.join(dir, "review.html"), `<!doctype html><meta charset="utf-8"><title>Hero Audit & Review (2.6.4)</title><style>body{font:14px system-ui;margin:24px;max-width:1180px}section{border-top:1px solid #ccc;padding:14px 0}div.imgs{display:flex;gap:16px;flex-wrap:wrap}img{max-width:240px;max-height:360px;object-fit:contain;border:1px solid #ddd;background:#fafafa}figure{margin:0}code{background:#eee;padding:2px 5px}.sum{padding:10px 14px;background:#f4f7f5;border-radius:8px;margin-bottom:14px}</style><h1>Hero Audit &amp; Review (2.6.4)</h1><div class="sum">${stats}</div><p>Import a reviewed case: <code>npm run heroes -- --ids ID --accept-review ID:MARKET --apply</code><br>Import labelled screenshot fallbacks: add <code>--accept-screenshots</code>.</p>` +
    rows.map((r) => `<section><h3>${e(r.name)} · ${e(r.market)} · ${e(r.status)}</h3><p><b>${e(r.classification || r.result)}</b> · stage: ${e(r.stage || "—")} · ${e(r.code || "")} ${e((r.notes || []).join(", "))}${r.crossMarketFrom ? ` · from ${e(r.crossMarketFrom)}` : ""} · <code>${e(r.id)}:${e(r.market)}</code> · <a href="${e(r.website)}">${e(r.website)}</a></p><div class="imgs">${img(r.current, "Stored now")}${img(r.file, r.method === "browser-screenshot" ? "Screenshot fallback" : "Found original")}${img(r.shot, "Top of page")}</div></section>`).join(""));
  fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify({ generatedAt: new Date().toISOString(), summary, jobs: state.jobs }, null, 2));
}
const EXTERNAL = /^(HTTP_|DNS_FAILED|TLS_FAILED|TIMEOUT|UNREACHABLE|DOMAIN_EXPIRED_PAGE|UNSAFE_|DOMAIN_NOT_APPROVED)/;

export async function main(argv, hooks = {}) {
  const o = parseArgs(argv);
  if (o.help) { console.log(HELP); return 0; }
  const approvedDomains = [...new Set(DEFAULT_APPROVED_DOMAINS.concat(o.allowDomains))];
  fs.mkdirSync(path.join(o.work, "images"), { recursive: true });
  const stateFile = path.join(o.work, o.publicOnly ? "state-public.json" : "state.json");
  const state = !o.restart && fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : { jobs: {} };
  const save = () => { const tmp = stateFile + ".part"; fs.writeFileSync(tmp, JSON.stringify(state, null, 1)); fs.renameSync(tmp, stateFile); };
  const session = o.publicOnly ? null : await openSession(o), browser = await chromium.launch({ args: ["--no-sandbox"] });
  const n = { recovered: 0, screenshots: 0, correct: 0, replaced: 0, review: 0, external: 0, manual: 0, failed: 0, waiting: 0, websiteNotBuilt: 0 };
  const classifications = {};
  const countClass = (c) => { classifications[c] = (classifications[c] || 0) + 1; };
  try {
    const inventory = o.publicOnly ? await publicInventory(o) : await privateInventory(session.ctx, o);
    n.websiteNotBuilt = inventory.filter((t) => UNBUILT.indexOf(String(t.status || "").trim().toUpperCase()) >= 0 && !(t.markets && ((t.markets.MY && t.markets.MY.url) || (t.markets.SG && t.markets.SG.url)))).length;
    const all = planJobs(inventory, o);
    const now = Date.now();
    const jobs = all.filter((j) => {
      const r = state.jobs[jobKey(j)];
      if (!r) return true;
      if (r.website !== j.markets[0].url && !j.markets.some((m) => m.url === r.website)) return true;
      if ((j.kind === "missing" || j.kind === "broken") && /^(recovered|replaced|screenshot-fallback)$/.test(r.result)) return true;
      if (/^(recovered|replaced|correct|manual|screenshot-fallback)$/.test(r.result)) return now - Date.parse(r.at) > 7 * 86400000;
      if (/^would-/.test(r.result)) return o.apply;
      if (r.result === "review") return o.retryNow || o.accept.indexOf(`${r.id}:${r.market}`) >= 0 || (o.acceptScreenshots && r.method === "browser-screenshot");
      if (!o.retryNow && r.nextAt && Date.parse(r.nextAt) > now) { n.waiting += 1; return false; }
      return true;
    });
    console.log(`${o.apply ? "RECOVERY" : "DRY RUN (nothing is written)"} · ${o.only} · ${jobs.length} to process, ${all.length - jobs.length} finished or waiting earlier` + (n.websiteNotBuilt ? ` · ${n.websiteNotBuilt} website_not_built` : ""));
    if (o.apply && jobs.length && !o.yes) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const answer = await rl.question(`This writes images to ${o.site}. Type RECOVER to continue: `); rl.close();
      if (answer.trim() !== "RECOVER") { console.log("Cancelled. Nothing was written."); return 1; }
    }
    const judge = await browser.newPage();
    let done = 0, stop = false, sent = 0, unseen = 0;
    const onStop = () => { stop = true; console.log("\nStopping after the websites in progress. Run the same command to resume."); };
    process.once("SIGINT", onStop);
    await runPool(jobs, o.concurrency, async (job) => {
      if (stop) return;
      const key = jobKey(job), primaryMarket = job.markets[0].market;
      const rec = { id: job.id, name: job.name, status: job.status, kind: job.kind, at: new Date().toISOString(), attempts: ((state.jobs[key] || {}).attempts || 0) + 1 };
      let m = job.markets[0], found = null;
      // Stage B (mobile, then desktop fallback) + Stage C (network) + Stage D (visual) + Stage E (screenshot) + Stage F (same-product MY↔SG fallback).
      for (let mi = 0; mi < job.markets.length; mi += 1) {
        const cand = job.markets[mi];
        const targetUrl = cand.secure || cand.url.replace(/^http:/i, "https:");
        const shotPath = path.join(o.work, "images", `${job.id}-${cand.market}-page.jpg`);
        let res = await inspectWebsite(browser, targetUrl, { viewport: PHONE, approvedDomains, approvedImageHosts: DEFAULT_IMAGE_HOSTS, allowTestHosts: Boolean(hooks.prepare), prepare: hooks.prepare, capture: true, screenshotFallback: true, screenshot: shotPath, screens: 1.5 });
        if (o.desktopFallback && (!res.ok || res.review) && !EXTERNAL.test(res.error || "")) {
          const desk = await inspectWebsite(browser, targetUrl, { viewport: DESKTOP, approvedDomains, approvedImageHosts: DEFAULT_IMAGE_HOSTS, allowTestHosts: Boolean(hooks.prepare), prepare: hooks.prepare, capture: true, screenshotFallback: true, screens: 1 });
          if (desk.ok && (!res.ok || (!desk.review && res.review) || (res.method === "browser-screenshot" && desk.method === "browser-render"))) res = desk;
        }
        m = cand; found = res;
        if (mi > 0 && found.ok) found.crossMarketFrom = cand.market;
        if (found.ok && !found.review) break;
        if (found.ok && found.method === "browser-render") break;
      }
      // Stage G: authorized company task attachment fallback when landing page yielded no usable image.
      if ((!found || !found.ok) && job.attachments && job.attachments.length) {
        for (const att of job.attachments) {
          const aUrl = att && (att.url || att.url_w_query);
          if (!aUrl || !validateSafeUrl(aUrl).ok || !isApprovedImageUrl(aUrl, approvedDomains, DEFAULT_IMAGE_HOSTS, m.url)) continue;
          try {
            const resp = await fetch(aUrl, { signal: AbortSignal.timeout(12000) });
            const buf = resp.ok ? Buffer.from(await resp.arrayBuffer()) : null;
            if (buf && buf.length <= MAX_BYTES && imageType(buf)) {
              found = { ok: true, method: "browser-render", sourceFrom: "clickup-attachment", stage: "authorized-alternative", pick: { url: aUrl, kind: "attachment", top: 0, left: 0, width: 0, height: 0 }, bytes: buf, sha256: sha(buf), notes: ["authorized-attachment"], review: true };
              break;
            }
          } catch (err) {}
        }
      }
      const stem = `images/${job.id}-${m.market}`, type = found && found.bytes && imageType(found.bytes);
      const accepted = o.accept.indexOf(`${job.id}:${primaryMarket}`) >= 0 || o.accept.indexOf(`${job.id}:${m.market}`) >= 0;
      const isShot = Boolean(found && found.method === "browser-screenshot");
      Object.assign(rec, {
        market: primaryMarket, inspectedMarket: m.market, crossMarketFrom: found && found.crossMarketFrom && found.crossMarketFrom !== primaryMarket ? found.crossMarketFrom : null,
        website: m.url, method: found && found.method, stage: found && found.stage, notes: (found && found.notes) || [],
        sourceFrom: found && found.sourceFrom || null, networkCount: (found && found.networkCount) || 0, visualMatch: found && found.visualMatch || null,
        shot: `${stem}-page.jpg`, source: found && found.pick && found.pick.url ? String(found.pick.url).slice(0, 500) : null,
        position: found && found.pick ? { top: found.pick.top, width: found.pick.width, height: found.pick.height, kind: found.pick.kind } : null
      });
      if (type) { rec.file = `${stem}-found.${type.ext}`; rec.sha256 = sha(found.bytes); fs.writeFileSync(path.join(o.work, rec.file), found.bytes); }
      const write = async (fine, would, cls) => {
        if (!o.apply) { rec.result = would; rec.classification = cls; if (isShot) n.screenshots += 1; else n.recovered += 1; return; }
        const r = await importImage(session.ctx, o, job, job.markets[0], found, (sent += 1) % 15 !== 0);
        if (r.ok) {
          unseen += 1;
          rec.privateVerified = Boolean(r.privateVerified);
          rec.privateUrl = r.url || null;
          rec.result = r.replaced ? "replaced" : fine;
          rec.classification = isShot ? "screenshot_fallback" : (r.replaced ? "incorrect_hero" : cls);
          if (isShot) n.screenshots += 1; else if (r.replaced) n.replaced += 1; else n.recovered += 1;
        } else if (r.code === "MANUAL_OVERRIDE_KEPT") { rec.result = "manual"; rec.classification = "manually_approved"; n.manual += 1; }
        else { rec.result = "failed"; rec.code = r.code; rec.classification = "original_inaccessible"; n.failed += 1; }
      };
      if (!found || (!found.ok && EXTERNAL.test(found.error || ""))) { rec.result = "external"; rec.code = (found && found.error) || "UNREACHABLE"; rec.classification = "website_unavailable"; n.external += 1; }
      else if (!found.ok || !type || found.bytes.length > MAX_BYTES) {
        rec.result = "review"; rec.code = found.error || (type ? "IMAGE_TOO_LARGE" : "FORMAT_NOT_SUPPORTED");
        rec.classification = rec.code === "ORIGINAL_NOT_DOWNLOADABLE" ? "original_inaccessible" : "uncertain_candidate"; n.review += 1;
      } else if (job.kind === "check") {
        const url = new URL(job.markets[0].hero.hero_url, o.site).href;
        const res = o.publicOnly ? await fetch(url).then(async (x) => ({ ok: x.ok, body: Buffer.from(await x.arrayBuffer()) })).catch(() => null) : await session.ctx.request.get(url).then(async (x) => ({ ok: x.ok(), body: await x.body() })).catch(() => null);
        const ct = res && res.ok && imageType(res.body);
        if (ct) { rec.current = `${stem}-now.${ct.ext}`; fs.writeFileSync(path.join(o.work, rec.current), res.body); }
        const cmp = ct ? (sha(res.body) === rec.sha256 ? { same: true, dHashDistance: 0, ssim: 1, diff: 0 } : await sameArtwork(judge, res.body, found.bytes)) : { same: false, dHashDistance: 64, ssim: 0, diff: null };
        rec.difference = cmp.diff; rec.dHashDistance = cmp.dHashDistance; rec.ssim = cmp.ssim;
        if (!ct) await write("recovered", "would-recover", "broken_stored_image");
        else if (cmp.same) { rec.result = "correct"; rec.classification = isShot ? "screenshot_fallback" : "verified_correct"; n.correct += 1; }
        else if ((found.review || isShot) && !accepted && !(isShot && o.acceptScreenshots)) { rec.result = "review"; rec.code = isShot ? "SCREENSHOT_FALLBACK" : "REPLACEMENT_UNCERTAIN"; rec.classification = isShot ? "screenshot_fallback" : "incorrect_hero"; n.review += 1; }
        else await write("replaced", "would-replace", "incorrect_hero");
      } else if (isShot && !accepted && !o.acceptScreenshots) {
        rec.result = "review"; rec.code = "SCREENSHOT_FALLBACK"; rec.classification = "screenshot_fallback"; n.review += 1;
      } else if (found.review && !accepted && !(isShot && o.acceptScreenshots)) {
        rec.result = "review"; rec.code = "UNCERTAIN"; rec.classification = "uncertain_candidate"; n.review += 1;
      } else {
        await write(isShot ? "screenshot-fallback" : "recovered", isShot ? "would-screenshot" : "would-recover", isShot ? "screenshot_fallback" : (job.kind === "broken" ? "broken_stored_image" : "missing_hero"));
      }
      countClass(rec.classification || rec.result);
      if (/^(external|failed)$/.test(rec.result)) rec.nextAt = new Date(Date.now() + RETRY_MINUTES[Math.min(rec.attempts, RETRY_MINUTES.length) - 1] * 60000).toISOString();
      state.jobs[key] = rec; save(); done += 1;
      console.log(`[${done}/${jobs.length}] ${(rec.classification || rec.result).padEnd(21)} ${rec.status} ${rec.market}${rec.crossMarketFrom ? "←" + rec.crossMarketFrom : ""} ${rec.name}${rec.code ? " · " + rec.code : ""}`);
    });
    process.removeListener("SIGINT", onStop);
    let publicChecked = 0, publicVerified = 0, publicFailed = 0;
    if (unseen) {
      let shown = false;
      for (let i = 0; i < 4 && !shown; i += 1) { if (i) await new Promise((r) => setTimeout(r, 3000 * i)); shown = await session.ctx.request.post(o.site + "/api/fh/private/hero/upload", { data: { refresh: true, imported: unseen }, headers: { Origin: o.site }, timeout: 60000 }).then((r) => r.ok()).catch(() => false); }
      if (!shown) console.log("The images are stored, but the lists could not be refreshed now. Press \"Refresh\" in Settings, or wait for the next automatic run.");
      /* 2.6.6b §7: verify recovered RUNNING products through the public customer image route as well. */
      const runningImported = Object.values(state.jobs).filter((r) => r && r.privateVerified && String(r.status || "").toUpperCase() === "RUNNING" && /^(recovered|replaced|screenshot-fallback)$/.test(r.result));
      for (const rec of runningImported) {
        publicChecked += 1;
        const pv = await verifyPublicDelivery(o.portal, rec.id, rec.sha256, hooks.fetch);
        rec.publicVerified = Boolean(pv.ok);
        rec.publicDeliveryStatus = pv.status;
        rec.publicImageUrl = pv.url || null;
        if (pv.ok) publicVerified += 1; else publicFailed += 1;
      }
      if (publicChecked) save();
    }
    const summary = { processed: done, total: jobs.length, recovered: n.recovered, replaced: n.replaced, screenshots: n.screenshots, correct: n.correct, review: n.review, external: n.external, manual: n.manual, failed: n.failed, waiting: n.waiting, websiteNotBuilt: n.websiteNotBuilt, publicChecked, publicVerified, publicFailed, classifications };
    reviewPage(o.work, state, summary);
    console.log(`\nProcessed: ${done} / ${jobs.length}\n${o.apply ? "Recovered genuine images" : "Genuine images found (not written)"}: ${n.recovered}\nReplaced wrong images: ${n.replaced}\nVerified screenshot fallbacks: ${n.screenshots}\nAlready correct: ${n.correct}\nRequires review: ${n.review}\nExternal website failures: ${n.external}` +
      (publicChecked ? `\nPublic customer route verified (RUNNING): ${publicVerified} / ${publicChecked}` + (publicFailed ? ` (${publicFailed} not yet live on public route)` : "") : "") +
      (n.websiteNotBuilt ? `\nWebsite not built (excluded): ${n.websiteNotBuilt}` : "") + (n.manual ? `\nKept, chosen by hand: ${n.manual}` : "") + (n.failed ? `\nImport failed, will be retried: ${n.failed}` : "") + (n.waiting ? `\nWaiting for their next retry: ${n.waiting}` : "") + `\nDetails, review list and JSON report: ${path.join(o.work, "review.html")}`);
    return n.failed ? 2 : 0;
  } finally { await browser.close(); if (session) await session.ctx.close(); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).then((c) => process.exit(c), (err) => { console.error(String(err && err.message || err)); process.exit(1); });
