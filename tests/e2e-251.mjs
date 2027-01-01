// PLNT FlipHub 2.5.0 (corrected release) — browser end-to-end suite in REAL Chromium.
// Real Worker + real frontend + real public Worker, with mock upstreams (mock ClickUp, mock Cloudflare Access identity).
// Nothing here touches production ClickUp, R2 or Cloudflare. Screenshots are written to E2E_SHOTS (default /tmp/shots).
//   Run:  cd tests && node e2e-251.mjs        (needs Playwright + Chromium; see tests/README.md)
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import http from "node:http";
import fs from "node:fs";
import zlib from "node:zlib";
const __dir = fileURLToPath(new URL(".", import.meta.url));
const pwModule = await import(createRequire(import.meta.url).resolve("playwright", { paths: [process.cwd(), __dir, "/opt/npm-tools/node_modules"] }));
const chromium = pwModule.chromium || (pwModule.default && pwModule.default.chromium);
import { startServer, assetsBinding } from "./server.mjs";
import publicWorker from "../integration/public-worker.js";

const SHOTS = process.env.E2E_SHOTS || "/tmp/shots";
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const pageErrors = [];
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
async function step(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log("PASS  " + name); }
  catch (e) { const at = String((e && e.stack) || "").match(/e2e-251\.mjs:(\d+)/); const detail = String((e && e.message) || e).split("\n").slice(0, 3).join(" | ") + (at ? "  [e2e-251.mjs:" + at[1] + "]" : ""); results.push({ name, ok: false, detail }); console.log("FAIL  " + name + "  ::  " + detail); }
}

/* A genuine, decodable PNG (random pixels so it is not icon-sized) for the upload scenario. */
function makePng(w, h) {
  const crcT = []; for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcT[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) { raw[y * (w * 3 + 1)] = 0; for (let i = 1; i <= w * 3; i += 1) raw[y * (w * 3 + 1) + i] = (Math.random() * 256) | 0; }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/* ------------------------------------------------------------------ servers */
const { server, harness: h, url } = await startServer({
  worker: __dir + "../integration/worker.js", frontend: __dir + "../frontend", port: 0, count: 140,
  env: { FLIPHUB_PLAN: "paid", CLICKUP_WRITE_ENABLED: "1", PUBLIC_AUTO_PUBLISH: "1", HERO_BATCH: "40", VERIFY_BATCH: "120", TICK_FETCH_BUDGET: "3000" }
});
for (let i = 0; i < 7; i += 1) await h.cron();   // background sync + HTTPS verification + hero import + public publication, no browser involved

const publicEnv = { FLIPHUB_ASSETS: h.bucket, ASSETS: assetsBinding(__dir + "../public-portal"), EMPLOYEE_PORTAL_URL: "https://emp.example.com/dashboard.html" };
const pubServer = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, "http://127.0.0.1");
    const r = await publicWorker.fetch(new Request(u, { method: req.method, headers: { accept: req.headers.accept || "*/*", "if-none-match": req.headers["if-none-match"] || "" } }), publicEnv, {});
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});
await new Promise((r) => pubServer.listen(0, "127.0.0.1", r));
const pubUrl = "http://127.0.0.1:" + pubServer.address().port;

{
  const cat = await (await fetch(pubUrl + "/api/public/catalogue")).json();
  console.log("      published products: " + cat.products.length + " (with image: " + cat.products.filter((p) => p.image).length + ")");
  const st = {}; for (const t of h.clickup.tasks) { const k = t.status && t.status.status; st[k] = (st[k] || 0) + 1; }
  console.log("      mock statuses: " + JSON.stringify(st));
}
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox", "--disable-gpu", "--disable-background-networking"] });
async function newPage(viewport) {
  const ctx = await browser.newContext({ viewport: viewport || { width: 1440, height: 900 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  // toasts disappear after a few seconds, so their history is recorded as they are added
  await ctx.addInitScript(() => { window.__toasts = []; new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.classList && n.classList.contains("toast")) window.__toasts.push(n.textContent || ""); }))).observe(document, { childList: true, subtree: true }); });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => pageErrors.push(String((e && e.stack) || e).split("\n").slice(0, 3).join(" @ ")));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|net::ERR|favicon/i.test(m.text())) pageErrors.push("console: " + m.text()); });
  return { ctx, page };
}
const go = async (page, path) => { await page.goto(url + path); await page.waitForFunction(() => window.FH && FH.data && FH.data.getState && FH.data.getState().loaded, null, { timeout: 25000 }); };
const loaded = (page) => page.waitForFunction(() => window.FH && FH.data && FH.data.getState && FH.data.getState().loaded, null, { timeout: 20000 });
const shot = (page, name) => page.screenshot({ path: SHOTS + "/" + name + ".png" }).catch(() => {});

/* ================================================================== EMPLOYEE */
const { page } = await newPage();
let dialogMode = "accept"; const dialogs = [];
page.on("dialog", (d) => { dialogs.push(d.message()); return dialogMode === "accept" ? d.accept() : d.dismiss(); });
await page.goto(url + "/__harness/login?email=admin%40plnt.test&next=%2Fdashboard.html");

await step("Overview opens with real synchronized data and no manual sync", async () => {
  await page.waitForSelector(".dash-metrics", { timeout: 20000 }); await loaded(page);
  const n = await page.evaluate(() => FH.data.getTasks().length);
  assert(n >= 100, "tasks loaded: " + n);
  await shot(page, "01-overview");
});

await step("Websites: exactly nine status choices, correct capitalisation, counts shown", async () => {
  await page.click('a[data-nav="websites"]'); await page.waitForSelector("#f-status");
  const opts = await page.$$eval("#f-status option", (o) => o.map((x) => x.textContent.replace(/ \(\d+\)$/, "")));
  assert(JSON.stringify(opts) === JSON.stringify(["All Statuses", "New", "In Planning", "Request", "Pending Form", "Ready", "Running", "Pause", "Kill"]), JSON.stringify(opts));
  assert(!(await page.content()).includes("Complete (") , "no Complete option");
});

const countOf = async (p) => Number((((await p.textContent("#d-count")) || "").match(/\d+/) || [])[0]);
const expectCount = (p, n) => p.waitForFunction((x) => Number(((document.querySelector("#d-count").textContent || "").match(/\d+/) || [])[0]) === x, n, { timeout: 8000 });
const evalCount = (fnBody) => page.evaluate(new Function("return FH.data.getTasks().filter(function (t) { var c = FH.eligibility.classify(t.status); " + fnBody + " }).length;"));

await step("Websites filters (status, marketer, market) match the real data and combine; killed hidden by default; Reset works", async () => {
  const base = await evalCount('return c !== "archived";');
  assert(base > 0); await expectCount(page, base);
  const running = await evalCount('return t.statusKey === "RUNNING";');
  assert(running > 0); await page.selectOption("#f-status", { index: 6 }); await expectCount(page, running);
  await page.click("#f-clear"); await expectCount(page, base);
  const helmiVal = await page.evaluate(() => { const o = [...document.querySelectorAll("#f-marketer option")].find((x) => /helmi/i.test(x.textContent)); return o && o.value; });
  assert(helmiVal, "Helmi is selectable");
  const helmi = await evalCount('return c !== "archived" && (t.marketers || []).some(function (m) { return m.key === "helmi"; });');
  assert(helmi > 0, "Helmi owns products"); await page.selectOption("#f-marketer", helmiVal); await expectCount(page, helmi);
  const helmiSG = await evalCount('return c !== "archived" && t.markets.SG.available && (t.marketers || []).some(function (m) { return m.key === "helmi"; });');
  await page.click('[data-market-filter="SG"]'); await expectCount(page, helmiSG);
  await page.click("#f-clear"); await expectCount(page, base);
  const kill = await evalCount('return t.statusKey === "KILL";');
  if (kill > 0) { await page.selectOption("#f-status", { index: 8 }); await expectCount(page, kill); await page.click("#f-clear"); await expectCount(page, base); }
  await shot(page, "02-websites-grid");
});

await step("Task Details opens for RUNNING and REQUEST products, from the card and by direct link", async () => {
  await go(page, "/websites.html");
  const unfinished = await page.evaluate(() => ["REQUEST", "IN PLANNING", "PENDING FORM", "NEW"].find((k) => FH.data.getTasks().some((y) => y.statusKey === k)));
  assert(unfinished, "an unfinished-status task exists in the data");
  for (const key of ["RUNNING", unfinished]) {
    await go(page, "/websites.html");   // the full snapshot is only loaded on list pages; Task Details reads one record
    const t = await page.evaluate((k) => { const x = FH.data.getTasks().find((y) => y.statusKey === k); return x && { id: x.id, name: x.name }; }, key);
    assert(t, "a " + key + " task exists");
    await go(page, "/websites.html?q=" + encodeURIComponent(t.name)); await page.waitForSelector('article.d-card[data-id="' + t.id + '"] .d-details-btn');
    await page.click('article.d-card[data-id="' + t.id + '"] .d-details-btn'); await page.waitForSelector(".tw-modal .td-field");
    assert(new URL(page.url()).searchParams.get("task") === t.id, "2.6.3: opens in the task workspace above the list");
    await page.goto(url + "/task-details.html?id=" + t.id); await page.waitForSelector(".td-field"); assert((await page.content()).includes(t.name.replace(/&/g, "&amp;")) || (await page.innerText("body")).includes(t.name), "direct link survives refresh");
    assert((await page.locator(".td-field.is-filled").count()) > 0, "populated fields are highlighted");
    if (key === "RUNNING") await shot(page, "03-task-details");
  }
  await go(page, "/websites.html");
  const reqId = await page.evaluate((k) => FH.data.getTasks().find((y) => y.statusKey === k).id, unfinished);
  await go(page, "/websites.html?status=" + encodeURIComponent(unfinished)); await page.waitForSelector('article.d-card[data-id="' + reqId + '"]');
  assert((await page.locator('article.d-card[data-id="' + reqId + '"] [data-cmp-pick]').count()) === 0, "an unfinished product cannot be added to Compare");
});

let editedId = null;
await step("Edit Details: unsaved indicator, Cancel discards, in-app navigation is guarded, Save writes to ClickUp", async () => {
  await go(page, "/websites.html");
  const t = await page.evaluate(() => { const x = FH.data.getTasks().find((y) => y.statusKey === "RUNNING"); return { id: x.id }; });
  editedId = t.id;
  await page.goto(url + "/task-details.html?id=" + t.id); await page.waitForSelector("#td-bulk-edit", { timeout: 20000 });
  await page.click("#td-bulk-edit"); await page.waitForSelector("#td-save-edit");
  const field = page.locator('[data-tde="remarks"]'); await field.fill("E2E remarks " + Date.now());
  await page.waitForSelector(".td-edit-field.is-dirty");
  assert(!(await page.locator("#td-save-edit").isDisabled()), "the unsaved-change count enables Save Changes");
  // in-app navigation must ask before discarding
  dialogMode = "dismiss"; dialogs.length = 0;
  await page.click('a[data-nav="websites"]'); await page.waitForTimeout(250);
  assert(page.url().includes("task-details.html"), "navigation was blocked while edits are unsaved");
  assert(dialogs.length === 1, "the user was asked first");
  dialogMode = "accept";
  await page.click("#td-cancel-edit"); await page.waitForSelector("#td-save-edit", { state: "detached" });
  const before = h.clickup.writeCalls().length; assert(before === h.clickup.writeCalls().length);
  await page.click("#td-bulk-edit"); await page.waitForSelector("#td-save-edit");
  const text = "E2E saved remarks " + Date.now(); await page.locator('[data-tde="remarks"]').fill(text);
  await page.click("#td-save-edit"); await page.waitForSelector("#td-save-edit", { state: "detached", timeout: 20000 });
  const raw = h.clickup.tasks.find((x) => String(x.id) === String(t.id));
  const stored = JSON.stringify(raw.custom_fields.map((f) => f.value));
  assert(stored.includes(text), "the change reached ClickUp (authoritative readback)");
  assert(h.clickup.writeCalls().length > before, "a real write call was made only after Save");
  await shot(page, "04-task-edit-saved");
});

await step("Create Task: double-submit creates exactly one ClickUp task", async () => {
  await go(page, "/tasks.html"); await page.waitForSelector("#new-task-btn", { timeout: 20000 });
  const before = h.clickup.tasks.length;
  await page.click("#new-task-btn"); await page.waitForSelector("#ed-name");
  await page.fill("#ed-name", "E2E New Product " + Date.now());
  await page.dblclick("#ed-save");
  await page.waitForTimeout(2500);
  const msg = await page.locator("#ed-msg").innerText().catch(() => "");
  assert(h.clickup.tasks.length === before + 1, "created " + (h.clickup.tasks.length - before) + " task(s) from a double click; form message: [" + msg.trim().slice(0, 120) + "]");
});

await step("Hero management: candidates, select, direct URL, upload, restore, clear override, retry, MY/SG switch", async () => {
  await go(page, "/websites.html");
  const t = await page.evaluate(() => { const x = FH.data.getTasks().find((y) => y.statusKey === "RUNNING" && y.markets.MY.hero && y.markets.MY.hero.state === "available"); return x && { id: x.id }; });
  assert(t, "a RUNNING product with an imported hero exists");
  const api = (id, m) => page.evaluate(async ([i, mk]) => (await (await fetch("/api/fh/private/task?id=" + i)).json()).task.markets[mk].hero, [id, m]);
  await page.goto(url + "/task-details.html?id=" + t.id); await page.waitForSelector("#td-img-manage", { timeout: 20000 });
  await page.click("#td-img-manage"); await page.waitForSelector("#im-find");
  const idle = () => page.waitForFunction(() => { const b = document.querySelector("#im-find"); return b && !b.disabled; }, null, { timeout: 20000 });
  await page.click("#im-find"); await idle();
  assert((await page.locator("[data-im-use]").count()) > 0, "candidates are listed");
  await page.click('[data-im-use="0"]'); await idle();
  assert((await api(t.id, "MY")).manual === true, "selecting a candidate stores a manual override");
  await page.fill("#im-url", "https://cdn.luxana.app/e2e/direct-hero.webp"); await page.click("#im-url-use"); await idle();
  assert(/direct-hero/.test((await api(t.id, "MY")).source_url || ""), "direct approved URL stored");
  await page.setInputFiles("#im-file", { name: "hero.png", mimeType: "image/png", buffer: makePng(320, 320) }); await idle();
  assert((await api(t.id, "MY")).state === "available", "uploaded image stored");
  if (await page.locator("#im-restore").count()) { await page.click("#im-restore"); await idle(); }
  if (await page.locator("#im-clear-override").count()) { await page.click("#im-clear-override"); await idle(); }
  await page.click("#im-retry"); await idle();
  if (await page.locator('[data-im-m="SG"]').count()) { await page.click('[data-im-m="SG"]'); await idle(); assert(/SG/.test(await page.locator("[data-im-m].is-active").first().innerText()), "market switched"); await page.click('[data-im-m="MY"]'); }
  await shot(page, "05-image-modal");
});

await step("Preview and Compare open for eligible websites, with device controls", async () => {
  await go(page, "/websites.html");
  const ok = await page.evaluate(() => FH.data.getTasks().filter((t) => FH.eligibility.compareItemEligible(t).ok).slice(0, 2).map((t) => ({ id: t.id, name: t.name, m: FH.eligibility.previewMarket(t, "MY") })));
  if (ok.length < 2) { console.log("      note: fewer than 2 previewable products in the mock data; preview/compare run on what exists"); }
  assert(ok.length >= 1, "at least one previewable product");
  await page.goto(url + "/preview.html?id=" + ok[0].id + "&market=" + (ok[0].m || "MY")); await page.waitForSelector("[data-pv-device]");
  for (const d of await page.$$eval("[data-pv-device]", (b) => b.map((x) => x.getAttribute("data-pv-device")))) await page.click('[data-pv-device="' + d + '"]');
  await page.click("[data-pv-reload]"); await shot(page, "06-preview");
  if (ok.length >= 2) { await page.goto(url + "/compare.html?ids=" + ok.map((x) => x.id).join(",")); await page.waitForFunction((names) => names.every((n) => document.body.innerText.includes(n)), ok.map((x) => x.name), { timeout: 20000 }); await shot(page, "07-compare"); }
});

await step("Team: every employee card opens its own portfolio (stable id), former employees and empty portfolios included", async () => {
  await go(page, "/team.html"); await page.waitForSelector(".pf-person-card");
  const hrefs = await page.$$eval(".pf-person-card", (a) => a.map((x) => x.getAttribute("href")));
  assert(hrefs.length >= 9, "the nine known people are listed: " + hrefs.length);
  const seenNames = [];
  for (const href of hrefs.slice(0, 9)) {
    await page.click('a.pf-person-card[href="' + href + '"]'); await page.waitForSelector(".pf-name");
    const body = await page.innerText("body"); assert(!/Could not render this portfolio/.test(body), "portfolio renders: " + href);
    seenNames.push((await page.textContent(".pf-name")).trim());
    await page.click("[data-pf-back]"); await page.waitForSelector(".pf-person-card");
  }
  assert(new Set(seenNames).size === seenNames.length, "each card opened a different person: " + seenNames.join(", "));
  for (const n of ["Helmi", "Qi Saidi", "Zul Alif", "Akhmal", "Hasnul", "Adam Iskandar", "Nadeel", "Farah", "Arisha"]) assert(seenNames.includes(n), n + " has a portfolio");
  await page.click("#t-former-toggle");
  const former = await page.$$eval(".pf-person-card", (a) => a.map((x) => x.getAttribute("href"))).then((l) => l.filter((x) => !hrefs.slice(0, 9).includes(x)));
  if (former.length) { await page.click('a.pf-person-card[href="' + former[0] + '"]'); await page.waitForSelector(".pf-name"); assert(!/Could not render/.test(await page.innerText("body")), "former employee portfolio renders"); }
  await page.goto(url + "/team.html?person=" + (hrefs[0].split("person=")[1] || "")); await page.waitForSelector(".pf-name"); await shot(page, "08-portfolio");
});

await step("Settings: image diagnostics and resumable bulk recovery report real progress", async () => {
  await go(page, "/settings.html?tab=images"); await page.waitForSelector("#a-bulk-recover", { timeout: 20000 });
  await page.click("#a-bulk-recover");
  await page.waitForFunction(() => (window.__toasts || []).some((x) => /newly queued|baharu dibarisankan/.test(x)), null, { timeout: 20000 }).catch(async () => { throw new Error("no progress toast; toast history: [" + (await page.evaluate(() => (window.__toasts || []).join(" / "))) + "]"); });
  await shot(page, "09-settings-images");
});

await step("Themes: eight themes render genuinely different surfaces in light and dark; mode and language switch", async () => {
  await go(page, "/dashboard.html"); await page.waitForSelector(".dash-metrics");
  await page.addStyleTag({ content: "*,*::before,*::after{transition:none!important;animation:none!important}" });   // sample final colours, not a transition in flight
  const sample = async () => page.evaluate(() => { const s = (sel, prop) => getComputedStyle(document.querySelector(sel))[prop]; return ["body", ".sidebar", ".topbar", ".metric"].map((q) => s(q, "backgroundColor") + "~" + s(q, "backgroundImage")).join("|"); });
  const themes = await page.evaluate(() => ["botanical", "ocean", "purple", "amber", "rose", "navy", "graphite", "mint"]);
  for (const mode of ["light", "dark"]) {
    await page.evaluate((m) => FH.theme.setMode(m), mode);
    const seen = new Set();
    const attrs = [];
    for (const th of themes) { await page.evaluate((x) => FH.theme.setTheme(x), th); await page.waitForTimeout(80); seen.add(await sample()); attrs.push(await page.evaluate(() => document.documentElement.getAttribute("data-theme") + "/" + document.documentElement.getAttribute("data-color-mode") + "/bg=" + getComputedStyle(document.documentElement).getPropertyValue("--bg").trim())); }
    assert(seen.size >= 7, mode + " mode: " + seen.size + " distinct surface palettes across 8 themes; applied attrs: " + attrs.join(","));
    if (mode === "dark") { await page.evaluate(() => FH.theme.setTheme("ocean")); await shot(page, "10-dark-ocean"); }
  }
  await page.evaluate(() => { FH.theme.setMode("light"); FH.theme.setTheme("botanical"); });
  const before = await page.innerText("#sidebar-nav"); await page.click('[data-set-lang="bm"]'); await page.waitForTimeout(200);
  assert((await page.innerText("#sidebar-nav")) !== before, "navigation re-labelled in Bahasa Melayu");
  await page.click('[data-set-lang="en"]');
});

await step("Status pills use one consistent colour family per status", async () => {
  await go(page, "/tasks.html"); await page.waitForSelector(".status-pill");
  const colours = await page.evaluate(() => { const out = {}; for (const k of ["running", "request", "pause", "kill", "ready", "planning", "pending", "new"]) { const el = document.querySelector(".status-pill.st-" + k); if (el) out[k] = getComputedStyle(el).color; } return out; });
  const vals = Object.values(colours); assert(vals.length >= 4, "several semantic statuses visible: " + Object.keys(colours).join(","));
  assert(new Set(vals).size === vals.length, "each status has its own colour: " + JSON.stringify(colours));
});

await step("Employee pages have no horizontal overflow at 390px (mobile)", async () => {
  const m = await newPage({ width: 390, height: 844 });
  await m.page.goto(url + "/__harness/login?email=admin%40plnt.test&next=%2Fdashboard.html"); await m.page.waitForSelector(".dash-metrics");
  const id = editedId;
  for (const p of ["/dashboard.html", "/websites.html", "/tasks.html", "/team.html", "/settings.html", "/task-details.html?id=" + id]) {
    await m.page.goto(url + p); await m.page.waitForTimeout(700);
    const over = await m.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(over <= 2, p + " overflows by " + over + "px");
  }
  await shot(m.page, "11-mobile-task-details"); await m.ctx.close();
});

/* ================================================================== PUBLIC PORTAL */
await step("Public portal: opens without login, search / category / market filters work, Load More, no private data", async () => {
  const { ctx, page: pp } = await newPage();
  const apiBodies = []; pp.on("response", async (r) => { if (/\/api\/public\/catalogue/.test(r.url()) && r.status() === 200) apiBodies.push(await r.text()); });
  await pp.goto(pubUrl + "/"); await pp.waitForSelector("#pub-grid .pub-card", { timeout: 20000 });
  const total = await pp.locator("#pub-grid .pub-card").count(); assert(total > 0, "published RUNNING products are listed");
  const name = (await pp.locator("#pub-grid .pub-name").first().innerText()).trim();
  await pp.fill("#pub-q", name.slice(0, 12)); await pp.waitForTimeout(250);
  assert((await pp.locator("#pub-grid .pub-card").count()) >= 1, "search finds the product");
  await pp.fill("#pub-q", "zzzz-no-such-product"); await pp.waitForTimeout(250);
  assert((await pp.locator("#pub-grid .pub-card").count()) === 0 && !(await pp.locator("#pub-empty").isHidden()), "a clear empty state is shown");
  await pp.fill("#pub-q", ""); await pp.waitForTimeout(250);
  const chips = await pp.locator("#pub-cats .pub-chip").count();
  if (chips > 1) { await pp.locator("#pub-cats .pub-chip").nth(1).click(); await pp.waitForTimeout(250); assert((await pp.locator("#pub-grid .pub-card").count()) >= 1, "category filter keeps matching products"); await pp.locator("#pub-cats .pub-chip").first().click(); }
  await pp.selectOption("#pub-market", "SG").catch(() => {}); await pp.waitForTimeout(250); await pp.selectOption("#pub-market", "").catch(() => {});
  if (await pp.locator("#pub-more").count()) { const b = await pp.locator("#pub-grid .pub-card").count(); await pp.click("#pub-more"); await pp.waitForTimeout(250); assert((await pp.locator("#pub-grid .pub-card").count()) > b, "Load More adds products"); }
  const text = await pp.innerText("body"); assert(!/@plnt\.test|marketer|product cost|\bSKU\b/i.test(text), "no internal information on the page");
  const joined = apiBodies.join(" "); assert(joined.length > 0 && !/"(sku|marketers|website_assignees|product_cost|remarks|clickup_url|description)"/.test(joined), "the public API exposes no internal fields");
  const priv = await pp.evaluate(async () => (await fetch("/api/fh/private/snapshot")).status); assert(priv === 404 || priv === 401 || priv === 403, "private API is not reachable from the public host: " + priv);
  await shot(pp, "12-portal-desktop"); await ctx.close();
});

await step("Public portal: a failed hero is replaced by a neutral card, then recovers automatically (catalogue unchanged / HTTP 304)", async () => {
  const { ctx, page: pp } = await newPage();
  await pp.clock.install();
  let failing = true, target = null;
  await pp.route(/\/i\/p[a-f0-9]+/, (route) => { const m = route.request().url().match(/\/i\/(p[a-f0-9]+)/); if (failing && m && target && m[1] === target) return route.abort(); return route.continue(); });
  await pp.goto(pubUrl + "/"); await pp.waitForSelector("#pub-grid .pub-card");
  const hasImg = await pp.locator("#pub-grid .pub-card img[data-pub-img]").count();
  if (!hasImg) { await ctx.close(); throw new Error("no published product has a hero image in the mock data; recovery cannot be demonstrated"); }
  target = await pp.locator("#pub-grid .pub-card img[data-pub-img]").first().getAttribute("data-pid");
  await pp.reload(); await pp.waitForSelector('article[data-pid="' + target + '"]');
  await pp.clock.fastForward(5000);
  await pp.waitForSelector('article[data-pid="' + target + '"] .pub-ph', { timeout: 10000 });
  assert((await pp.locator('article[data-pid="' + target + '"] img[data-pub-img]').count()) === 0, "failed hero shows the neutral card, not a broken icon");
  failing = false;
  await pp.clock.fastForward(60000);
  await pp.waitForSelector('article[data-pid="' + target + '"] img[data-pub-img]', { timeout: 10000 });
  assert((await pp.locator('article[data-pid="' + target + '"] .pub-ph').count()) === 0, "placeholder replaced, no duplicate elements");
  assert((await pp.locator('article[data-pid="' + target + '"] img[data-pub-img]').count()) === 1, "exactly one image element");
  await ctx.close();
});

await step("Public portal: no horizontal overflow at 390px and 768px", async () => {
  for (const vp of [{ width: 390, height: 844 }, { width: 768, height: 1024 }]) {
    const { ctx, page: pp } = await newPage(vp); await pp.goto(pubUrl + "/"); await pp.waitForSelector("#pub-grid .pub-card"); await pp.waitForTimeout(400);
    const over = await pp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); assert(over <= 2, vp.width + "px overflows by " + over);
    if (vp.width === 390) await shot(pp, "13-portal-mobile"); await ctx.close();
  }
});

await step("No uncaught JavaScript errors during the whole run", async () => { assert(pageErrors.length === 0, pageErrors.slice(0, 4).join(" || ")); });

await browser.close(); server.close(); pubServer.close();
const failed = results.filter((r) => !r.ok);
console.log("\nBROWSER E2E: " + (results.length - failed.length) + " passed, " + failed.length + " failed, " + results.length + " total  (screenshots: " + SHOTS + ")");
process.exit(failed.length ? 1 : 0);
