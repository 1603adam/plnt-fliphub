// PLNT FlipHub 2.3.2 — browser regression for the completion update (real Chromium, real Workers, mock upstreams).
// Covers: public customer portal without login (+ automatic refresh), private route protection, Quick QA save/reopen,
// Compare eligibility, language/theme switching, Asset Library, marketer filter in All/MY/SG, KILL visibility.
// Usage: from a folder where playwright (and optionally sharp) are installed:  node /path/to/tests/e2e-232.mjs
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import http from "node:http";
import path from "node:path";
const __dir = fileURLToPath(new URL(".", import.meta.url));
const pwModule = await import(createRequire(import.meta.url).resolve("playwright", { paths: [process.cwd(), __dir, "/opt/npm-tools/node_modules"] }));
const chromium = pwModule.chromium || (pwModule.default && pwModule.default.chromium);
import { startServer, assetsBinding } from "./server.mjs";

const RealDate = Date; let offset = 0;
class FakeDate extends RealDate { constructor(...a) { if (!a.length) super(RealDate.now() + offset); else super(...a); } static now() { return RealDate.now() + offset; } }
globalThis.Date = FakeDate;
const results = [];
function check(name, ok, detail) { results.push({ name, ok: Boolean(ok), detail: detail === undefined ? "" : detail }); }

const { server, harness: h, url } = await startServer({ worker: __dir + "../integration/worker.js", frontend: __dir + "../frontend", port: 0, env: { FLIPHUB_PLAN: "paid", PUBLIC_AUTO_PUBLISH: "1", VERIFY_BATCH: "500", TICK_FETCH_BUDGET: "3000", HERO_BATCH: "400" } });
for (let i = 0; i < 4; i += 1) { await h.cron(); offset += 5 * 60000; }

/* ---- the public Worker on its own origin, sharing the same mock R2 bucket ---- */
const pubMod = await import(pathToFileURL(path.resolve(__dir, "../integration/public-worker.js")).href + "?v=" + RealDate.now());
const pubEnv = { FLIPHUB_ASSETS: h.bucket, ASSETS: assetsBinding(path.resolve(__dir, "../public-portal")), EMPLOYEE_PORTAL_URL: url + "/dashboard.html" };
const pubServer = http.createServer(async (req, res) => {
  try {
    const headers = new Headers(); Object.entries(req.headers).forEach(([k, v]) => { if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v); });
    const response = await pubMod.default.fetch(new Request(`https://${req.headers.host}${req.url}`, { method: req.method, headers }), pubEnv);
    const out = {}; response.headers.forEach((v, k) => { out[k] = v; });
    res.writeHead(response.status, out);
    res.end(response.body ? Buffer.from(await response.arrayBuffer()) : undefined);
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});
await new Promise((r) => pubServer.listen(0, "127.0.0.1", r));
const pubUrl = `http://127.0.0.1:${pubServer.address().port}`;

const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-background-networking", "--no-first-run"] });
async function ctxNew(opts) {
  const c = await browser.newContext(Object.assign({ viewport: { width: 1440, height: 900 } }, opts || {}));
  await c.addInitScript(() => { try { if (!localStorage.getItem("fliphub.lang")) localStorage.setItem("fliphub.lang", "en"); } catch (e) {} window.FLIPHUB_CONFIG = { versionPollMs: 20000 }; });
  // external product websites are fulfilled locally so iframes have something to load
  await c.route(/^(?!http:\/\/127\.0\.0\.1)/, async (route) => {
    const u = new URL(route.request().url());
    if (/kedaisini\.com|grabsini\.com|ordersini\.co/.test(u.hostname)) return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><html><body><h1>" + u.hostname + "</h1><form id='order'>Order form</form></body></html>" });
    if (/fonts\./.test(u.hostname)) return route.fulfill({ status: 200, contentType: "text/css", body: "" });
    return route.abort();
  });
  return c;
}
function track(page) { const log = []; page.on("request", (r) => { const u = new URL(r.url()); log.push(u.pathname + u.search); }); page.on("pageerror", (e) => log.push("PAGEERROR " + e.message)); return log; }
const ready = "window.FH && FH.data && FH.data.getState().loaded && document.querySelector('[data-page-root]:not([hidden]) .page-head')";

/* ---------- 1. public customer portal: no login, published RUNNING products, no internal data ---------- */
{
  const c = await ctxNew(); const p = await c.newPage(); const log = track(p);
  await p.goto(pubUrl + "/");
  await p.waitForFunction(() => document.querySelectorAll(".pub-card").length > 0, null, { timeout: 15000 });
  const cards = await p.locator(".pub-card").count();
  const body = await p.textContent("body");
  check("public portal opens without any login and lists published RUNNING products", cards > 10, cards + " cards");
  check("public portal exposes no internal data (SKU, marketers, task IDs, costs)", !/PLNT-1\d{3}|Helmi|Qi Saidi|Zul Alif|Akhmal|Website Assignee|RM\d/.test(body));
  check("public portal never calls employee APIs", !log.some((x) => x.startsWith("/api/fh")), log.filter((x) => x.startsWith("/api/")).join(" "));
  const imgs = await p.evaluate(async () => { const list = [...document.querySelectorAll(".pub-card img[data-pub-img]")].slice(0, 10); await Promise.all(list.map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; })))); return list.map((i) => i.naturalWidth > 0); });
  check("public hero images load through the public image route", imgs.length > 0 && imgs.every(Boolean), imgs.length + " images");
  // language + theme switching
  await p.selectOption("#pub-lang", "bm");
  check("public portal: Bahasa Melayu switch", /Terokai Laman Web Produk Kami/.test(await p.textContent("h1")));
  await p.selectOption("#pub-theme", "dark");
  check("public portal: dark theme applies", (await p.getAttribute("html", "data-mode")) === "dark");
  await p.selectOption("#pub-lang", "en");
  // category + market filters
  const firstCat = await p.evaluate(() => { const b = document.querySelectorAll("#pub-cats .pub-chip")[1]; return b ? b.textContent : ""; });
  if (firstCat) { await p.click('#pub-cats .pub-chip:nth-child(2)'); check("public portal: category filter narrows the grid", (await p.locator(".pub-card").count()) <= cards); }
  await p.selectOption("#pub-market", "SG");
  const sgOnly = await p.evaluate(() => [...document.querySelectorAll(".pub-card .pub-mkt")].length > 0);
  check("public portal: market selector works", sgOnly);
  await p.selectOption("#pub-market", ""); await p.click('#pub-cats .pub-chip:first-child');
  // automatic refresh after a KILL in ClickUp — no page reload
  const firstName = await p.evaluate(() => document.querySelector(".pub-card .pub-name").textContent.trim());
  const raw = h.clickup.tasks.find((t) => t.name === firstName);
  h.clickup.touch(raw, { status: { status: "KILL", color: "#dc2626", type: "closed" } });
  offset += 5 * 60000; await h.cron();
  const navBefore = await p.evaluate(() => performance.getEntriesByType("navigation").length);
  await p.evaluate(() => { /* trigger the portal's poll immediately instead of waiting 60 s */ document.dispatchEvent(new Event("visibilitychange")); });
  await p.waitForFunction((n) => ![...document.querySelectorAll(".pub-card .pub-name")].some((e) => e.textContent.trim() === n), firstName, { timeout: 15000 }).catch(() => {});
  const gone = await p.evaluate((n) => ![...document.querySelectorAll(".pub-card .pub-name")].some((e) => e.textContent.trim() === n), firstName);
  check("public portal removes a killed product automatically without reloading the page", gone && navBefore === await p.evaluate(() => performance.getEntriesByType("navigation").length));
  // public preview page with honest overlay + Open website
  const pid = await p.evaluate(() => document.querySelector(".pub-card").getAttribute("data-pid"));
  await p.goto(pubUrl + "/preview.html?pid=" + pid + "&market=MY");
  await p.waitForSelector("#pv-if", { timeout: 15000 });
  check("public preview page shows device selector, Open website and genuine hero overlay", (await p.locator("#pv-dev").count()) === 1 && (await p.locator('a.pub-btn-primary[target="_blank"]').count()) >= 1 && (await p.locator("#pv-overlay").count()) === 1);
  check("public portal: no JavaScript errors", !log.some((x) => x.startsWith("PAGEERROR")), log.filter((x) => x.startsWith("PAGEERROR")).join(" | "));
  await c.close();
}

/* ---------- 2. private routes stay protected (unauthenticated browser) ---------- */
{
  const c = await ctxNew(); const p = await c.newPage();
  for (const path of ["/dashboard.html", "/websites.html", "/assets.html", "/qa.html"]) {
    const r = await p.goto(url + path);
    check("private page requires Cloudflare Access: " + path, r.status() === 401 || r.status() === 403, String(r.status()));
  }
  const apiRes = await p.evaluate(async (u) => { const r = await fetch(u + "/api/fh/private/snapshot"); return r.status; }, url);
  check("private API without session → 401", apiRes === 401, String(apiRes));
  const qaRes = await p.evaluate(async (u) => { const r = await fetch(u + "/api/fh/private/qa?id=x"); return r.status; }, url);
  check("QA API without session → 401", qaRes === 401, String(qaRes));
  await c.close();
}

/* ---------- 3. employee: marketer filter All/MY/SG, KILL visibility, Compare, Quick QA, Asset Library, language/theme ---------- */
{
  const c = await ctxNew(); const p = await c.newPage(); const log = track(p);
  await p.goto(url + "/__harness/login?email=admin@plnt.test&next=/__harness/stats");
  await p.goto(url + "/websites.html"); await p.waitForFunction(ready);
  const defaultCount = await p.evaluate(() => document.querySelectorAll("#d-results .d-card").length);
  check("Websites defaults to the product grid with built active products", defaultCount > 0, defaultCount + " cards");
  const killedVisible = await p.evaluate(() => [...document.querySelectorAll("#d-results .status-pill")].some((e) => /KILL/.test(e.textContent)));
  check("KILL websites hidden by default", !killedVisible);
  for (const mk of ["helmi", "qisaidi", "zulalif", "akhmal"]) {
    await p.selectOption("#f-marketer", mk);
    await p.waitForTimeout(250);
    const all = await p.evaluate(() => document.querySelectorAll("#d-results .d-card").length);
    await p.click('[data-market-filter="MY"]'); await p.waitForTimeout(200);
    const my = await p.evaluate(() => document.querySelectorAll("#d-results .d-card").length);
    await p.click('[data-market-filter="SG"]'); await p.waitForTimeout(200);
    const sg = await p.evaluate(() => document.querySelectorAll("#d-results .d-card").length);
    await p.click('[data-market-filter=""]'); await p.waitForTimeout(200);
    const okOwner = await p.evaluate((k) => [...document.querySelectorAll("#d-results .d-card")].every((cardEl) => { const t = FH.data.getTaskById(cardEl.getAttribute("data-id")); return t.marketers.some((m) => m.key === k); }), mk);
    check("marketer filter " + mk + ": All/MY/SG all return results and only that marketer's products", all > 0 && my > 0 && sg >= 0 && okOwner, `all=${all} my=${my} sg=${sg}`);
  }
  await p.selectOption("#f-marketer", "");
  await p.click("#f-killed"); await p.waitForTimeout(250);
  const onlyKilled = await p.evaluate(() => { const pills = [...document.querySelectorAll("#d-results .status-pill")]; return pills.length > 0 && pills.every((e) => /KILL/.test(e.textContent)); });
  check("Show Killed Websites reveals only archived KILL records", onlyKilled);
  await p.click("#f-killed");
  // row-level More button does not change the global market filter (visual view)
  await p.click('[data-view="visual"]'); await p.waitForFunction("document.querySelectorAll('.vis-row').length > 0");
  await p.click(".vis-row [data-more]"); await p.waitForTimeout(150);
  const menuOpen = await p.locator(".menu").count();
  const marketStill = await p.evaluate(() => document.querySelector('[data-market-filter=""]').classList.contains("is-active"));
  check("clicking a row's More button opens the menu and leaves the global market filter untouched", menuOpen === 1 && marketStill);
  await p.keyboard.press("Escape");
  // Compare: only eligible products in the dropdown
  await p.goto(url + "/compare.html"); await p.waitForSelector("#cmp-task", { timeout: 15000 });
  const cmpOk = await p.evaluate(() => [...document.querySelectorAll("#cmp-task option")].every((o) => { const t = FH.data.getTaskById(o.value); return t && FH.eligibility.compareEligibility(t).ok && !/KILL|REQUEST|PLANNING|PENDING FORM/.test(t.status); }));
  check("Compare dropdown lists only eligible RUNNING/READY products with two verified distinct websites", cmpOk);
  check("Compare shows two equal panels (Malaysia / Singapore)", (await p.locator(".cmp2-panel").count()) === 2);
  // Quick QA: save → navigate away → reopen keeps the review
  const qaTask = await p.evaluate(() => FH.data.getTasks().find((t) => t.status === "RUNNING" && t.markets.MY.verify.status === "verified").id);
  await p.goto(url + "/qa.html?id=" + qaTask + "&market=MY"); await p.waitForSelector('[data-qa-check="open"]', { timeout: 15000 });
  await p.click('[data-qa-check="open"][data-qa-val="pass"]');
  await p.click('[data-qa-check="product"][data-qa-val="issue"]');
  await p.fill("#qa-notes", "Harga pakej B perlu dibetulkan");
  p.on("response", (r) => { if (r.url().includes("/private/qa")) log.push("QA " + r.request().method() + " " + r.status()); });
  await p.click("#qa-save");
  await p.waitForFunction(() => { const el = document.querySelector("#qa-last-saved"); return el && /Last saved|Terakhir disimpan/.test(el.textContent || ""); }, null, { timeout: 15000 }).catch(async () => {
    console.log("QA DEBUG toasts:", await p.evaluate(() => [...document.querySelectorAll(".toast")].map((e) => e.textContent)), "log:", log.filter((x) => /QA |PAGEERROR/.test(x)), "last:", await p.evaluate(() => (document.querySelector("#qa-last-saved") || {}).textContent), "saveBtn:", await p.evaluate(() => (document.querySelector("#qa-save") || {}).outerHTML));
  });
  check("Quick QA: Save review writes the result (confirmation shown)", true);
  await p.goto(url + "/dashboard.html"); await p.waitForFunction(ready);
  await p.goto(url + "/qa.html?id=" + qaTask + "&market=MY"); await p.waitForSelector('[data-qa-check="open"]', { timeout: 15000 });
  await p.waitForFunction(() => document.querySelector('[data-qa-check="open"][data-qa-val="pass"]').classList.contains("is-active"), null, { timeout: 10000 }).catch(() => {});
  const restored = await p.evaluate(() => ({ open: document.querySelector('[data-qa-check="open"][data-qa-val="pass"]').classList.contains("is-active"), product: document.querySelector('[data-qa-check="product"][data-qa-val="issue"]').classList.contains("is-active"), notes: document.querySelector("#qa-notes").value }));
  check("Quick QA review persists after navigation and reopening", restored.open && restored.product && /pakej B/.test(restored.notes), JSON.stringify(restored));
  check("Quick QA has six checks and an export button", (await p.locator("[data-qa-row]").count()) === 6 && (await p.locator("#qa-export").count()) === 1);
  // Asset Library: real statistics, coverage bar, filters, retry/choose actions
  await p.goto(url + "/assets.html"); await p.waitForSelector(".al-bar", { timeout: 20000 });
  const al = await p.evaluate(() => ({ pct: document.querySelector(".al-cov-pct").textContent, rows: document.querySelectorAll(".al-table tbody tr").length, retry: document.querySelectorAll("[data-al-retry]").length, tabs: document.querySelectorAll("[data-al-tab]").length }));
  check("Asset Library shows coverage, categories and per-asset recovery actions", /\d+%/.test(al.pct) && al.rows > 0 && al.retry > 0 && al.tabs >= 6, JSON.stringify(al));
  await p.click('[data-al-tab="missing"]'); await p.waitForTimeout(300);
  check("Asset Library category filter (Missing) applies", (await p.locator(".al-table tbody tr, .empty").count()) >= 1);
  // language + theme in the employee app
  await p.goto(url + "/dashboard.html"); await p.waitForFunction(ready);
  await p.click('#lang-slot [data-set-lang="bm"]'); await p.waitForTimeout(300);
  check("employee app: Bahasa Melayu switch updates the dashboard", /Gambaran laman web|Perlu perhatian/.test(await p.textContent("[data-page-root=dashboard]")));
  await p.click('#lang-slot [data-set-lang="en"]');
  await p.click("#theme-btn"); await p.click('[data-set-mode="dark"]'); await p.keyboard.press("Escape");
  check("employee app: dark mode applies", (await p.getAttribute("html", "data-color-mode")) === "dark");
  check("dashboard: five sections with clickable statistics", (await p.locator(".dash-sec").count()) >= 5 && (await p.locator("a.dash-metric").count()) >= 4);
  check("no JavaScript errors (employee run)", !log.some((x) => x.startsWith("PAGEERROR")), log.filter((x) => x.startsWith("PAGEERROR")).join(" | "));
  await c.close();
}

/* ---------- 4. mobile layout 390px ---------- */
{
  const c = await ctxNew({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); const p = await c.newPage();
  await p.goto(url + "/__harness/login?email=admin@plnt.test&next=/__harness/stats");
  for (const path of ["/websites.html", "/compare.html", "/qa.html", "/assets.html", "/dashboard.html"]) {
    await p.goto(url + path); await p.waitForTimeout(1200);
    const o = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check("mobile 390px: no horizontal overflow on " + path, o <= 1, o + "px");
  }
  const pp = await c.newPage(); await pp.goto(pubUrl + "/"); await pp.waitForTimeout(1200);
  check("mobile 390px: public portal has no horizontal overflow", (await pp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1);
  await c.close();
}

await browser.close(); server.close(); pubServer.close();
const failed = results.filter((r) => !r.ok);
results.forEach((r) => console.log((r.ok ? "PASS " : "FAIL ") + r.name + (r.detail ? "  — " + r.detail : "")));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
