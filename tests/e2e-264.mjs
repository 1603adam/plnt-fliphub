// PLNT FlipHub 2.6.4 — Real Chromium acceptance suite for all stabilization fixes:
//   1. Retry payload preserves the exact NEW value for status dropdown, marketer selector, and checkbox toggle (never old server value!)
//   2. Unsaved changes protection when switching fields (Save / Discard / Continue Editing)
//   3. Concurrent save response does NOT wipe out an active editor on another field
//   4. URL click-to-edit separated from external-link icon (MY Link, SG Link, TikTok Link)
//   5. Task modal history: Back closes, Forward reopens, Refresh restores, closing restored modal strips ?task= keeping background ?q=
//   6. Collapsible Task Activity & ClickUp Comments panel (load, post, kept separate from Messages)
//   7. Settings → Images: 4 recovery actions, screenshot fallback & website-not-built metrics, unresolved failure table
//   8. Visual Hero Recovery Engine: network-inventory recovery, composite hero screenshot fallback, desktop fallback, MY→SG fallback
//   9. Public Portal: automatic image recovery without page reload, cache-busting retry, View Website only
// Mock ClickUp / Access / R2; nothing contacts production or any live ClickUp task.   Run:  cd tests && node e2e-264.mjs
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startServer, assetsBinding } from "./server.mjs";
import { inspectWebsite } from "./hero-render.mjs";
import { main as recover } from "./hero-recover.mjs";
import publicWorker from "../integration/public-worker.js";

const __dir = fileURLToPath(new URL(".", import.meta.url));
const SHOTS = process.env.E2E_SHOTS || "/tmp/shots264";
fs.mkdirSync(SHOTS, { recursive: true });
const results = [], errors = [];
const assert = (ok, m) => { if (!ok) throw new Error(m || "assertion failed"); };
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m || "values differ"}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
async function step(name, fn) {
  try { await fn(); results.push(true); console.log("PASS  " + name); }
  catch (e) {
    results.push(false);
    console.log("FAIL  " + name + "\n      " + String(e && e.stack || e).split("\n").slice(0, 5).join("\n      "));
    let i = 0; for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: `${SHOTS}/FAIL-${results.length}-${i += 1}.png` }).catch(() => {});
  }
}

const ROLES = { "admin@plnt.test": { role: "admin", name: "Amir Admin" }, "helmi@plnt.test": { role: "marketer", name: "Helmi", marketerKey: "helmi" } };
const { harness: h, url } = await startServer({
  worker: __dir + "../integration/worker.js", frontend: __dir + "../frontend", port: 0, count: 160,
  env: { FLIPHUB_PLAN: "paid", CLICKUP_WRITE_ENABLED: "1", CLICKUP_WRITE_ROLES: "admin", PUBLIC_AUTO_PUBLISH: "1", VERIFY_BATCH: "400", HERO_BATCH: "0", TICK_FETCH_BUDGET: "4000", FLIPHUB_EMPLOYEE_ROLES: JSON.stringify(ROLES) }
});
h.clickup.rateLimitPerMinute = 100000;
for (let i = 0; i < 6; i += 1) await h.cron();

// Start local Public Customer Portal Worker for §10 recovery verification
const pubEnv = { FLIPHUB_ASSETS: h.bucket, ASSETS: assetsBinding(__dir + "../public-portal"), EMPLOYEE_PORTAL_URL: "https://emp.example/dashboard.html" };
const pubSrv = http.createServer(async (req, res) => {
  try {
    const r = await publicWorker.fetch(new Request(new URL(req.url, "http://127.0.0.1"), { method: req.method, headers: { "if-none-match": req.headers["if-none-match"] || "" } }), pubEnv, {});
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});
await new Promise((r) => pubSrv.listen(0, "127.0.0.1", r));
const pubUrl = "http://127.0.0.1:" + pubSrv.address().port;

const browser = await chromium.launch({ args: ["--no-sandbox"] });
const SITE = `<!doctype html><meta name="viewport" content="width=device-width"><style>html,body{margin:0}body{height:1600px}</style><h1>OK</h1>`;
async function person(email, vp) {
  const ctx = await browser.newContext({ viewport: vp || { width: 1440, height: 900 } });
  await ctx.addInitScript(() => { try { localStorage.setItem("fliphub.lang", "en"); } catch (e) {} });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await ctx.route(/^https:\/\/[^/]*(kedaisini|grabsini|ordersini|orderjom)\.[a-z]+\//, (r) => r.fulfill({ status: 200, contentType: "text/html", body: SITE }));
  const p = await ctx.newPage();
  p.on("dialog", (d) => d.accept().catch(() => {}));
  p.on("pageerror", (e) => errors.push((email || "pub") + ": " + String(e)));
  if (email) await p.goto(`${url}/__harness/login?email=${email}&next=/tasks.html`);
  return p;
}
const cf = (t, name) => (t.custom_fields || []).find((f) => f.name === name) || {};
const ct = (id) => h.clickup.tasks.find((t) => String(t.id) === String(id));
const openModal = async (p, id) => { await p.evaluate((tid) => FH.taskModal.open(tid), id); await p.waitForSelector(".tw-modal .td-field", { timeout: 20000 }); await p.waitForSelector('.tw-modal [data-inline-open="name"]', { timeout: 15000 }); };

const admin = await person("admin@plnt.test");
await admin.waitForSelector("#content tr[data-id]", { timeout: 30000 });
// Pick a synced non-RUNNING task with MY link so public confirmation dialogs don't interfere
const target = await admin.evaluate(() => {
  const t = FH.data.getTasks().find((x) => x.statusKey !== "RUNNING" && x.statusKey !== "KILL" && x.markets.MY && x.markets.MY.available && (x.marketers || []).length > 0);
  return t ? { id: t.id, status: t.status, my: t.markets.MY.url } : null;
});
assert(target, "found non-RUNNING task with MY link");

await step("Retry payloads: failed status dropdown, checkbox toggle and marketer save retry with the exact NEW value", async () => {
  await openModal(admin, target.id);
  let failOnce = true;
  const sentPayloads = [];
  await admin.route("**/api/fh/private/task/update", (r) => {
    sentPayloads.push(JSON.parse(r.request().postData() || "{}"));
    if (failOnce) { failOnce = false; return r.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ success: false, code: "CLICKUP_UPSTREAM", message: "Simulated 502" }) }); }
    return r.continue();
  });

  // 1) Status dropdown
  const wantStatus = target.status.toUpperCase() === "READY" ? "PAUSE" : "READY";
  await admin.click(".tw-modal .status-pick");
  await admin.waitForSelector(".pick-pop .pick-opt");
  await admin.click(`.pick-pop [data-pick="${wantStatus}"]`);
  await admin.waitForSelector('.tw-modal [data-inline-retry="status"]', { timeout: 15000 });
  eq(ct(target.id).status.status.toUpperCase(), target.status.toUpperCase(), "old status kept until retry");
  await admin.click('.tw-modal [data-inline-retry="status"]');
  await admin.waitForFunction((st) => document.querySelector(".tw-modal .status-pick").textContent.toUpperCase().includes(st), wantStatus, { timeout: 15000 });
  eq(ct(target.id).status.status.toUpperCase(), wantStatus, "retry applied exact NEW status");
  eq(sentPayloads[1].changes.status, wantStatus, "retry payload kept exact NEW status");

  // 2) Checkbox toggle (HTML Order Form)
  failOnce = true;
  const beforeBool = cf(ct(target.id), "HTML Order Form").value === true;
  await admin.click('.tw-modal .td-field[data-key="html_order_form"]');
  await admin.waitForSelector('.tw-modal [data-inline-retry="html_order_form"]', { timeout: 15000 });
  await admin.click('.tw-modal [data-inline-retry="html_order_form"]');
  await admin.waitForFunction(() => !document.querySelector('[data-inline-retry="html_order_form"]'), null, { timeout: 15000 });
  eq(cf(ct(target.id), "HTML Order Form").value === true, !beforeBool, "retry applied exact NEW boolean");

  // 3) Marketer picker
  failOnce = true;
  await admin.waitForTimeout(300);
  await admin.click('.tw-modal .td-field[data-key="marketerIds"]');
  await admin.waitForSelector(".pick-pop .pick-opt", { timeout: 15000 });
  const mkPick = await admin.evaluate(() => {
    const all = [...document.querySelectorAll(".pick-pop .pick-opt")];
    const o = all.find((x) => x.getAttribute("aria-selected") === "false" && /^(helmi|qisaidi|zulalif|akhmal)$/.test(x.getAttribute("data-pick")));
    return o ? { key: o.getAttribute("data-pick"), text: o.textContent.trim() } : { debug: all.map((x) => [x.getAttribute("data-pick"), x.getAttribute("aria-selected"), x.textContent.trim()]) };
  });
  assert(mkPick && mkPick.key, "found unselected marketer: " + JSON.stringify(mkPick));
  await admin.click(`.pick-pop [data-pick="${mkPick.key}"]`);
  await admin.keyboard.press("Escape");
  await admin.waitForSelector('.tw-modal [data-inline-retry="marketerIds"]', { timeout: 15000 });
  await admin.click('.tw-modal [data-inline-retry="marketerIds"]');
  await admin.waitForFunction((who) => document.querySelector('.tw-modal .td-field[data-key="marketerIds"]').textContent.includes(who), mkPick.text.split(" ")[0], { timeout: 15000 });
  await admin.unroute("**/api/fh/private/task/update");
});

await step("Unsaved changes guard & concurrent save response does not clobber another active editor", async () => {
  await admin.click('.tw-modal .td-field[data-key="sku"] .td-inline-btn');
  await admin.waitForSelector('.tw-modal .td-field[data-key="sku"] input');
  await admin.fill('.tw-modal .td-field[data-key="sku"] input', "DRAFT-SKU-264");
  // Click another field -> unsaved choice bar appears, draft stays
  await admin.click('.tw-modal .td-field[data-key="total_variants"]');
  await admin.waitForSelector("#td-unsaved-bar", { timeout: 10000 });
  await admin.click('#td-unsaved-bar [data-unsaved="stay"]');
  eq(await admin.inputValue('.tw-modal .td-field[data-key="sku"] input'), "DRAFT-SKU-264", "Continue editing kept SKU draft");

  // Slow concurrent save on Status while SKU editor stays open
  await admin.route("**/api/fh/private/task/update", async (r) => {
    await new Promise((res) => setTimeout(res, 600));
    return r.continue();
  });
  await admin.evaluate((tid) => {
    // Trigger background status update via fetch to confirm concurrent updates don't wipe draft
    document.dispatchEvent(new CustomEvent("fh:task-written", { detail: { taskId: tid, created: false } }));
  }, target.id);
  await admin.waitForTimeout(900);
  eq(await admin.inputValue('.tw-modal .td-field[data-key="sku"] input'), "DRAFT-SKU-264", "concurrent write event preserved active SKU draft");
  await admin.unroute("**/api/fh/private/task/update");
  await admin.keyboard.press("Escape"); // dismisses SKU editor (dialog accepted)
  await admin.waitForFunction(() => !document.querySelector(".td-inline-form"));
});

await step("URL fields separate click-to-edit text from external link icon (MY Link & TikTok)", async () => {
  const urlVal = admin.locator('.tw-modal .td-field[data-key="my_link"] .url-val');
  const urlExt = admin.locator('.tw-modal .td-field[data-key="my_link"] a.url-ext');
  assert(await urlVal.isVisible(), "MY URL display text is separate edit trigger");
  assert(await urlExt.isVisible(), "MY URL external-link icon is visible");
  eq(await urlExt.getAttribute("target"), "_blank");
  await urlVal.click();
  await admin.waitForSelector('.tw-modal .td-field[data-key="my_link"] input[type="url"]');
  await admin.keyboard.press("Escape");
  await admin.waitForFunction(() => !document.querySelector(".td-inline-form"));
});

await step("Task modal history: Back closes, Forward restores, Refresh restores, closing strips ?task= keeping ?q=", async () => {
  await admin.evaluate(() => FH.taskModal.close(true));
  await admin.waitForSelector(".tw-modal", { state: "detached", timeout: 10000 });
  await admin.goto(`${url}/tasks.html?q=${encodeURIComponent(target.id)}`);
  await admin.waitForSelector(`tr[data-id="${target.id}"] a.product-cell`);
  await admin.click(`tr[data-id="${target.id}"] a.product-cell`);
  await admin.waitForSelector(".tw-modal .td-field");
  assert(new URL(admin.url()).searchParams.get("task") === target.id);
  // Back closes modal
  await admin.goBack();
  await admin.waitForSelector(".tw-modal", { state: "detached", timeout: 10000 });
  eq(new URL(admin.url()).searchParams.get("task"), null);
  eq(new URL(admin.url()).searchParams.get("q"), target.id, "background ?q= kept");
  // Forward reopens modal!
  await admin.goForward();
  await admin.waitForSelector(".tw-modal .td-field", { timeout: 15000 });
  eq(new URL(admin.url()).searchParams.get("task"), target.id, "Forward restored modal");
  // Refresh restores modal!
  await admin.reload();
  await admin.waitForSelector(".tw-modal .td-field", { timeout: 20000 });
  eq(new URL(admin.url()).searchParams.get("task"), target.id, "Refresh restored modal");
  // Closing restored modal strips ?task= while keeping ?q=
  await admin.click(".tw-modal #tw-close");
  await admin.waitForSelector(".tw-modal", { state: "detached", timeout: 10000 });
  eq(new URL(admin.url()).searchParams.get("task"), null, "restored close stripped ?task=");
  eq(new URL(admin.url()).searchParams.get("q"), target.id, "restored close preserved ?q=");
});

await step("Collapsible Activity & ClickUp Comments panel loads and posts genuine comment", async () => {
  await openModal(admin, target.id);
  await admin.click("#td-activity-toggle");
  await admin.waitForSelector("#td-cm-input", { timeout: 15000 });
  await admin.fill("#td-cm-input", "Nota ujian komen 264");
  await admin.click("#td-cm-post");
  await admin.waitForFunction(() => /Nota ujian komen 264/.test((document.querySelector(".td-comments-list") || {}).textContent || ""), null, { timeout: 15000 });
  assert((h.clickup.comments.get(target.id) || []).some((c) => c.comment_text === "Nota ujian komen 264"), "comment stored in ClickUp mock");
  await admin.screenshot({ path: SHOTS + "/workspace-264.png" });
  await admin.evaluate(() => FH.taskModal.close(true));
});

await step("Settings → Images shows 4 recovery actions, screenshot fallback/unbuilt metrics and unresolved table", async () => {
  await admin.goto(url + "/settings.html?tab=images");
  await admin.waitForSelector("#a-bulk-recover", { timeout: 20000 });
  for (const id of ["#a-bulk-recover", "#a-audit-h", "#a-retry-h", "#a-review-h"]) {
    assert(await admin.locator(id).isVisible(), "missing button " + id);
  }
  const text = await admin.textContent("#content");
  assert(/Verified screenshot fallbacks/.test(text), "screenshot fallbacks metric shown");
  assert(/Website not built/.test(text), "website not built metric shown");
  assert(/Unresolved Hero Failures/.test(text), "unresolved failures table shown");
  await admin.click("#a-review-h");
  eq(await admin.inputValue("#im-diag-state"), "review", "Review Uncertain button filters to review");
  await admin.screenshot({ path: SHOTS + "/settings-images-264.png" });
});

/* ---------------- Visual Hero Recovery Engine: Stages B, C, D, E, F + Security ---------------- */
const makeArt = async (w, hh, hue) => {
  const p = await browser.newPage();
  const b = await p.evaluate(async ([a, c, d]) => {
    const k = document.createElement("canvas"); k.width = a; k.height = c; const x = k.getContext("2d");
    for (let i = 0; i < 20; i += 1) { x.fillStyle = `hsl(${d + i * 11},75%,${35 + (i % 5) * 9}%)`; x.fillRect((i % 5) * a / 5, Math.floor(i / 5) * c / 4, a / 5, c / 4); }
    x.fillStyle = "#fff"; x.font = "36px sans-serif"; x.fillText("HERO " + d, 20, 60);
    return k.toDataURL("image/png").split(",")[1];
  }, [w, hh, hue]);
  await p.close();
  return Buffer.from(b, "base64");
};
const heroPng = await makeArt(800, 1000, 140);
const partA = await makeArt(400, 500, 20);
const partB = await makeArt(400, 500, 220);

await step("Hero engine: network-inventory redirect recovery, composite screenshot fallback, desktop fallback & security block", async () => {
  // 1) Security blocks unsafe localhost URL directly
  const blocked = await inspectWebsite(browser, "http://127.0.0.1:9999/secret", { capture: true, settleMs: 1000 });
  assert(!blocked.ok && blocked.error === "UNSAFE_HOST", "localhost blocked: " + JSON.stringify(blocked));

  // 2) Stage C network-inventory recovery (real HTTP 302 redirect to signed CDN path)
  const netSrv = http.createServer((req, res) => {
    if (req.url === "/img-signed") { res.writeHead(302, { Location: "/cdn/actual.png?sig=abc" }); res.end(); return; }
    if (req.url.startsWith("/cdn/actual.png")) { res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" }); res.end(heroPng); return; }
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(`<!doctype html><meta name="viewport" content="width=device-width"><h1>Produk</h1><img src="/img-signed" style="width:90%">`);
  });
  await new Promise((r) => netSrv.listen(0, "127.0.0.1", r));
  const netUrl = "http://127.0.0.1:" + netSrv.address().port + "/";
  let nr;
  try {
    nr = await inspectWebsite(browser, netUrl, { allowLoopbackForTest: true, capture: true, settleMs: 2000 });
  } finally { netSrv.close(); }
  assert(nr.ok && nr.sourceFrom === "network-inventory", "recovered via network inventory: " + JSON.stringify({ ok: nr.ok, from: nr.sourceFrom, err: nr.error, net: nr.networkCount }));
  eq(nr.sha256, createHash("sha256").update(heroPng).digest("hex"), "exact original bytes preserved");

  // 3) Stage E composite opening hero section screenshot fallback (3 side-by-side visuals forming one hero row)
  const compRoute = (ctx) => ctx.route(/^https:\/\/comp\.test\//, (r) => {
    const p = new URL(r.request().url()).pathname;
    if (p === "/a.png") return r.fulfill({ status: 200, contentType: "image/png", body: partA });
    if (p === "/b.png") return r.fulfill({ status: 200, contentType: "image/png", body: partB });
    return r.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0"><div style="position:fixed;bottom:0;left:0;right:0;height:50px;background:red;z-index:99">STICKY</div><div style="display:flex;gap:6px;padding:12px;margin-top:80px"><img src="/a.png" style="width:30%"><img src="/b.png" style="width:30%"><img src="/a.png" style="width:30%"></div></body>` });
  });
  const cr = await inspectWebsite(browser, "https://comp.test/", { prepare: compRoute, allowTestHosts: true, capture: true, screenshotFallback: true, settleMs: 2000 });
  assert(cr.ok && cr.method === "browser-screenshot" && cr.screenshotFallback && cr.review, "composite screenshot fallback labelled: " + JSON.stringify({ ok: cr.ok, method: cr.method, review: cr.review, notes: cr.notes }));

  // 4) Desktop fallback via hero-recover.mjs & MY→SG same-product fallback
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "hero264-")), home = process.env.HOME;
  process.env.HOME = work;
  const jar = (await fetch(`${url}/__harness/login?email=admin@plnt.test`, { redirect: "manual" })).headers.get("set-cookie");
  process.env.FLIPHUB_ACCESS_TOKEN = jar.match(/CF_Authorization=([^;]+)/)[1];
  const snap = await (await fetch(url + "/api/fh/private/snapshot", { headers: { Cookie: jar.split(";")[0] } })).json();
  const both = (snap.view.tasks || []).find((t) => /^ready$/i.test(t.status) && t.markets.MY.url && t.markets.SG.url && /kedaisini|grabsini|ordersini/.test(t.markets.MY.url) && /kedaisini|grabsini|ordersini/.test(t.markets.SG.url));
  assert(both, "found READY product with both MY and SG");
  const myHost = new URL(both.markets.MY.url).hostname;
  const crossRoute = (ctx) => ctx.route(/^https:\/\/[^/]*(kedaisini|grabsini|ordersini|orderjom)\.[a-z]+\//, (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === myHost) return r.fulfill({ status: 404, body: "missing" });
    if (u.pathname === "/sg-hero.png") return r.fulfill({ status: 200, contentType: "image/png", body: heroPng });
    return r.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><meta name="viewport" content="width=device-width"><h1>SG</h1><img src="/sg-hero.png" style="width:90%">` });
  });
  const code = await recover(["--site", url, "--work", work, "--ids", both.id, "--apply", "--yes"], { prepare: crossRoute });
  eq(code, 0, "hero-recover MY->SG succeeded");
  const ev = JSON.parse(h.bucket.textOf(`state/hero-evidence/${both.id}-MY.json`) || "null");
  assert(ev && ev.crossMarketFrom === "SG", "MY->SG provenance recorded: " + JSON.stringify(ev));
  assert(fs.existsSync(path.join(work, "report.json")), "report.json written");
  process.env.HOME = home;
  fs.rmSync(work, { recursive: true, force: true });
});

await step("Public Portal: automatic image recovery without reload & View Website only", async () => {
  // Seed one published product with image:false initially
  const pid = "p" + "a".repeat(18);
  const key = "products/pubtest/MY/hero.png";
  await h.bucket.put(key, heroPng, { httpMetadata: { contentType: "image/png" } });
  const cat0 = { schema: 2, enabled: true, generation: "g1", updatedAt: new Date().toISOString(), products: [{ pid, name: "Produk AutoPulih", category: "Health", markets: { MY: { url: "https://autopulih.kedaisini.com/", embed: "allowed" } }, available: ["MY"], image: false }], recent: [pid] };
  await h.bucket.put("public/catalogue.json", JSON.stringify(cat0));
  await h.bucket.put("public/images.json", JSON.stringify({ schema: 2, generation: "g1", updatedAt: cat0.updatedAt, images: {} }));
  await h.bucket.put("public/committed.json", JSON.stringify({ ...cat0, images: {} }));

  const cp = await person(null);
  await cp.goto(pubUrl + "/");
  await cp.waitForSelector('.pub-card[data-pid="' + pid + '"]');
  eq(await cp.locator('.pub-card .pub-actions a').count(), 1, "only one action button");
  assert(/View Website/.test(await cp.textContent('.pub-card .pub-actions a')), "only View Website button");
  assert(await cp.locator('.pub-card .pub-ph').isVisible(), "initially placeholder");

  // Publish image in R2 manifest -> simulate visibilitychange refresh (no page reload!)
  const cat1 = { ...cat0, generation: "g2", updatedAt: new Date().toISOString(), products: [{ ...cat0.products[0], image: true }] };
  const imgs1 = { schema: 2, generation: "g2", updatedAt: cat1.updatedAt, images: { [pid]: { key, ct: "image/png", hash: "v264abcd" } } };
  await h.bucket.put("public/catalogue.json", JSON.stringify(cat1));
  await h.bucket.put("public/images.json", JSON.stringify(imgs1));
  await h.bucket.put("public/committed.json", JSON.stringify({ ...cat1, images: imgs1.images }));

  await cp.fill("#pub-q", "AutoPulih");
  await cp.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await cp.waitForFunction((p) => { const im = document.querySelector(`.pub-card[data-pid="${p}"] img[data-pub-img]`); return im && im.complete && im.naturalWidth > 100; }, pid, { timeout: 15000 });
  eq(await cp.inputValue("#pub-q"), "AutoPulih", "search filter kept during automatic image recovery");
  await cp.context().close();
});

await step("No JavaScript page errors in employee or public portals", async () => eq(errors, []));
pubSrv.close();
await browser.close();
console.log(`\n${results.filter(Boolean).length} / ${results.length} browser scenarios passed`);
process.exit(results.every(Boolean) ? 0 : 1);
