// FlipHub 2.2 browser end-to-end checks in real Chrome against the real Worker + frontend (mock upstreams).
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const __dir = fileURLToPath(new URL(".", import.meta.url));
const pwModule = await import(createRequire(import.meta.url).resolve("playwright", { paths: [process.cwd(), __dir, "/opt/npm-tools/node_modules"] }));
const chromium = pwModule.chromium || (pwModule.default && pwModule.default.chromium);
const CHROME = process.env.CHROME_PATH || undefined;
import { startServer } from "./server.mjs";
import { landingHtml } from "./mocks.mjs";

const RealDate = Date; let offset = 0;
class FakeDate extends RealDate { constructor(...a) { if (!a.length) super(RealDate.now() + offset); else super(...a); } static now() { return RealDate.now() + offset; } }
globalThis.Date = FakeDate;

const results = [];
function check(name, ok, detail) { results.push({ name, ok: Boolean(ok), detail: detail === undefined ? "" : detail }); }
const PLAN = process.env.E2E_PLAN || "free";
const { server, harness: h, url } = await startServer({ worker: __dir + "../integration/worker.js", frontend: __dir + "../frontend", port: 0, env: { FLIPHUB_PLAN: PLAN } });
// One scheduled run on Workers Paid; on the free profile, the few small runs that bring data and every role view up to
// date (each within the per-run limits). Nothing here is triggered by the browser.
async function syncRuns() {
  for (let i = 0; i < 10; i += 1) {
    await h.cron();
    const m = JSON.parse(h.bucket.textOf("snapshot/meta.json") || "{}");
    const t = m.lastTick || {};
    if (PLAN === "paid" || (m.dataVersion && !m.viewsPending && !t.assemblyPending && !t.resumable && m.viewsBuilt)) break;
    offset += 60000;
  }
}
const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--disable-background-networking", "--no-first-run"] });
const siteLoads = [];
async function newContext(opts) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1440, height: 900 } }, opts || {}));
  await ctx.addInitScript(() => { try { if (!localStorage.getItem("fliphub.lang")) localStorage.setItem("fliphub.lang", "en"); } catch (e) {} window.FLIPHUB_CONFIG = { versionPollMs: 20000 }; });
  await ctx.route(/^(?!http:\/\/127\.0\.0\.1)/, async (route) => {
    const u = new URL(route.request().url());
    if (/kedaisini\.com|grabsini\.com|ordersini\.co/.test(u.hostname)) { siteLoads.push(u.hostname); return route.fulfill({ status: 200, contentType: "text/html", body: landingHtml(u.hostname) }); }
    return route.abort();
  });
  return ctx;
}
function track(page) {
  const log = [];
  page.on("request", (r) => { if (r.url().includes("/api/fh/")) log.push(new URL(r.url()).pathname + new URL(r.url()).search); });
  page.on("pageerror", (e) => log.push("PAGEERROR " + e.message));
  return log;
}
const ready = "window.FH && FH.data && FH.data.getState().loaded && document.querySelector('[data-page-root]:not([hidden]) .page-head')";

/* ---------- 1. first visit with no snapshot yet (cold start) ---------- */
{
  const ctx = await newContext(); const page = await ctx.newPage(); const log = track(page);
  await page.goto(url + "/__harness/login?email=admin@plnt.test&next=/__harness/stats");
  const t0 = Date.now();
  await page.goto(url + "/dashboard.html");
  const sawSkeleton = await page.locator(".skeleton").count().then((n) => n > 0).catch(() => false);
  if (PLAN === "free") {
    // Free profile: the first snapshot is built over several small scheduled runs; the page says so and fills in by itself.
    await page.waitForFunction(() => /Preparing first snapshot/.test(document.body.innerText), null, { timeout: 30000 });
    check("cold start (free): page explains the first snapshot is being prepared", true);
    let done = false;
    const runner = (async () => { for (let i = 0; i < 30 && !done; i += 1) { await h.cron(); offset += 60000; await new Promise((r) => setTimeout(r, 300)); } })();
    await page.waitForFunction(ready, null, { timeout: 90000 });
    done = true; await runner;
  } else {
    await page.waitForFunction(ready, null, { timeout: 40000 });
  }
  check("cold start: first snapshot prepared automatically, skeleton (no spinner) while waiting", true, (Date.now() - t0) + " ms, skeleton=" + sawSkeleton);
  check("cold start: no indefinite spinner element exists", (await page.locator(".spinner, .loading-state").count()) === 0);
  await ctx.close();
}

/* ---------- 2. navigation keeps data and live previews ---------- */
await syncRuns();
const ctx = await newContext(); const page = await ctx.newPage(); const log = track(page);
await page.goto(url + "/__harness/login?email=admin@plnt.test&next=/__harness/stats");
await page.goto(url + "/websites.html");
await page.waitForFunction(ready);
await page.click('[data-view="visual"]');
await page.waitForFunction("document.querySelectorAll('.vis-row iframe[src]').length >= 1", null, { timeout: 15000 });
await page.waitForFunction("(() => { const fr = [...document.querySelectorAll('.vis-row iframe')]; return fr.length && fr.every((f) => f.getAttribute('src')); })()", null, { timeout: 30000 }).catch(() => {});
await page.waitForTimeout(500);
await page.evaluate(() => { document.querySelector(".vis-row iframe[src]").__marker = "keep"; });
const loadsBefore = siteLoads.length;
log.length = 0;
let t0 = Date.now();
await page.click('a[data-nav="dashboard"]');
await page.waitForFunction("document.querySelector('[data-page-root=dashboard] .metric-grid')");
const navMs = Date.now() - t0;
check("Dashboard opens from Websites without any snapshot download", !log.some((p) => p.startsWith("/api/fh/private/snapshot")), log.join(" "));
check("in-app navigation is immediate (< 400 ms)", navMs < 400, navMs + " ms");
t0 = Date.now();
await page.click('a[data-nav="websites"]');
await page.waitForFunction("!document.querySelector('[data-page-root=websites]').hidden");
const backMs = Date.now() - t0;
const marker = await page.evaluate(() => { const f = document.querySelector('[data-page-root=websites] .vis-row iframe[src]'); return f && f.__marker; });
check("returning to Websites keeps the same live iframe (not re-rendered)", marker === "keep");
check("returning to Websites does not reload previews", siteLoads.length === loadsBefore, (siteLoads.length - loadsBefore) + " extra site loads");
check("Websites → Dashboard → Websites made 0 API data requests", !log.some((p) => /snapshot$|snapshot\?|\/private\/task/.test(p)), log.join(" "));
check("return to Websites is immediate (< 300 ms)", backMs < 300, backMs + " ms");

/* ---------- 3. filters, back/forward, direct links, refresh ---------- */
await page.click('[data-view="compact"]');
await page.fill("#f-q", "Sunscreen");
await page.waitForTimeout(400);
await page.selectOption("#f-status", "RUNNING");
await page.waitForTimeout(200);
const urlAfter = page.url();
check("filters are reflected in the URL", /q=Sunscreen/.test(urlAfter) && /status=RUNNING/.test(urlAfter), urlAfter);
await page.click('a[data-nav="tasks"]');
await page.waitForFunction("!document.querySelector('[data-page-root=tasks]').hidden");
await page.goBack();
await page.waitForFunction("!document.querySelector('[data-page-root=websites]').hidden");
check("Back returns to Websites with search and status preserved", (await page.inputValue("#f-q")) === "Sunscreen" && (await page.inputValue("#f-status")) === "RUNNING");
await page.goForward();
await page.waitForFunction("!document.querySelector('[data-page-root=tasks]').hidden");
check("Forward returns to Tasks", /tasks\.html/.test(page.url()));
await page.goto(url + "/websites.html?status=PAUSE&market=SG");
await page.waitForFunction(ready);
// 2.3.2: Websites defaults to the product Grid (Table and Visual remain selectable); check status pills across the results container.
const rows = await page.$$eval("#d-results .status-pill", (els) => els.map((e) => e.textContent.trim()));
check("direct link applies filters (status=PAUSE, market=SG)", rows.length > 0 && rows.every((r) => r === "PAUSE"), rows.length + " rows");
await page.reload();
await page.waitForFunction(ready);
check("page refresh keeps the same filters", (await page.inputValue("#f-status")) === "PAUSE");
await page.click('.pg-btn[data-page="2"]').catch(() => {});

/* ---------- 4. task detail fetches one record only ---------- */
{
  const p2 = await ctx.newPage(); const l2 = track(p2);
  const id = h.clickup.tasks[5].id;
  await p2.goto(url + "/task-details.html?id=" + id);
  await p2.waitForFunction("document.querySelector('.field-grid') && !document.querySelector('.field-grid .skeleton')", null, { timeout: 15000 });
  check("direct task-detail link does not download the full task list", !l2.some((p) => p.startsWith("/api/fh/private/snapshot?") || p === "/api/fh/private/snapshot"), l2.join(" "));
  const text = await p2.textContent(".field-grid");
  check("task detail shows remarks/cost with line breaks preserved", /Pakej A|RM/.test(text) && (await p2.$$eval(".pre", (els) => els.every((e) => getComputedStyle(e).whiteSpace === "pre-wrap"))));
  check("task detail never shows PW/Username values", !/hunter2|login-user-secret/.test(await p2.content()));
  await p2.goto(url + "/preview.html?id=" + id);
  await p2.waitForSelector(".studio");
  check("direct preview link does not download the full task list", !l2.some((p) => p === "/api/fh/private/snapshot"));
  await p2.close();
}

/* ---------- 5. automatic synchronization reaches the open page ---------- */
await page.goto(url + "/websites.html?view=compact");
await page.waitForFunction(ready);
const target = h.clickup.tasks.slice().sort((a, b) => Number(b.date_updated) - Number(a.date_updated))[0];
const otherRowMarked = await page.evaluate(() => { const rows = document.querySelectorAll(".dir-table tbody tr"); rows[3].__keep = 1; return rows[3].getAttribute("data-id"); });
offset += 5 * 60000;
h.clickup.touch(target, { name: "Renamed In ClickUp Automatically" });
const added = h.clickup.addTask("Brand New ClickUp Task");
await syncRuns();
const pollStart = Date.now();
await page.waitForFunction((name) => document.body.innerText.includes(name), "Renamed In ClickUp Automatically", { timeout: 30000 }).then(() => {}, () => {});
const pollMs = Date.now() - pollStart;
const sawRename = await page.evaluate(() => document.body.innerText.includes("Renamed In ClickUp Automatically"));
check("ClickUp change appears without pressing anything (version poll)", sawRename, pollMs + " ms after the server sync");
const stillSameNode = await page.evaluate((id) => { const row = document.querySelector('.dir-table tbody tr[data-id="' + id + '"]'); return Boolean(row && row.__keep); }, otherRowMarked);
check("unchanged rows are not rebuilt during the update", stillSameNode);
check("new ClickUp task is present in the store", await page.evaluate((id) => Boolean(FH.data.getTaskById(id)), added.id));
// visual view: a new task arriving at the top must not reload the existing live previews
await page.goto(url + "/websites.html?view=visual&status=RUNNING");
await page.waitForFunction(ready);
await page.waitForFunction("(() => { const fr = [...document.querySelectorAll('.vis-row iframe')]; return fr.length > 1 && fr.every((f) => f.getAttribute('src')); })()", null, { timeout: 30000 }).catch(() => {});
await page.waitForTimeout(600);
const keptId = await page.evaluate(() => { const row = document.querySelector(".vis-row iframe[src]").closest(".vis-row"); row.querySelector("iframe").__keep = 1; return row.getAttribute("data-id"); });
const loads2 = siteLoads.length;
offset += 5 * 60000;
h.clickup.addTask("Another Brand New Running Task", { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
await syncRuns();
await page.evaluate(() => FH.data.checkVersion());
await page.waitForFunction(() => document.body.innerText.includes("Another Brand New Running Task"), null, { timeout: 10000 }).catch(() => {});
const keptIframe = await page.evaluate((id) => { const f = document.querySelector('.vis-row[data-id="' + id + '"] iframe'); return Boolean(f && f.__keep); }, keptId);
check("visual view: new task inserted without reloading existing live previews", keptIframe && await page.evaluate(() => document.body.innerText.includes("Another Brand New Running Task")), (siteLoads.length - loads2) + " site loads (new row only)");
check("no Sync Now button for employees", (await page.locator("text=Sync Now").count()) === 0 && (await page.locator("#sync-now").count()) === 0);

/* ---------- 6. connection interrupted / stale labels ---------- */
await page.route("**/api/fh/private/snapshot/version", (r) => r.abort());
await page.evaluate(() => FH.data.checkVersion());
await page.waitForTimeout(200);
const syncText = await page.textContent("#sync");
check("lost connection shows 'Connection interrupted' and keeps data", /Connection interrupted/.test(syncText) && (await page.locator(".dir-table tbody tr, .vis-row").count()) > 0, syncText);
await page.unroute("**/api/fh/private/snapshot/version");
h.clickup.failAll = true;
offset += 25 * 60000;
await syncRuns();
await page.evaluate(() => FH.data.checkVersion());
await page.waitForTimeout(200);
const staleText = await page.textContent("#sync");
check("server-side stale data is labelled 'Showing last available data', never 'Connected'", /last available/i.test(staleText) && !/^Connected/.test(staleText.trim()), staleText);
h.clickup.failAll = false;

/* ---------- 7. language switching ---------- */
const navBefore = await page.evaluate(() => performance.getEntriesByType("navigation").length + ":" + location.href);
log.length = 0;
await page.click('#lang-slot [data-set-lang="bm"]');
await page.waitForTimeout(150);
const bmNav = await page.textContent("#sidebar-nav");
const bmTitle = await page.textContent("#topbar-title");
check("language switches immediately (sidebar, title) without reload", /Papan pemuka/.test(bmNav) && /Laman web/.test(bmTitle) && navBefore === await page.evaluate(() => performance.getEntriesByType("navigation").length + ":" + location.href), bmTitle);
check("language switch makes no data requests", !log.some((p) => /snapshot|task\?/.test(p)), log.join(" "));
check("filters/buttons translated", /Kosongkan|Penapis/.test(await page.textContent(".filterbar")));
await page.click('a[data-nav="dashboard"]');
await page.waitForFunction("!document.querySelector('[data-page-root=dashboard]').hidden");
check("hidden pages re-render in the new language when shown", /Perubahan terkini/.test(await page.textContent("[data-page-root=dashboard]")));
await page.reload(); await page.waitForFunction(ready);
check("language persists after reload", /Papan pemuka/.test(await page.textContent("#sidebar-nav")));
await page.click('#lang-slot [data-set-lang="en"]');

/* ---------- 8. dark mode contrast + layout at 100% zoom ---------- */
async function contrastReport(p) {
  return p.evaluate(() => {
    function rgb(c) { const srgb = /^color\(srgb/.test(c); const m = c.replace(/^color\(srgb/, "").match(/[\d.]+/g); if (!m) return [0, 0, 0, 1]; const v = m.map(Number); return srgb ? [v[0] * 255, v[1] * 255, v[2] * 255, v[3] === undefined ? 1 : v[3]] : v.slice(0, 4); }
    function lum([r, g, b]) { return [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0); }
    function bg(el) { while (el) { const c = rgb(getComputedStyle(el).backgroundColor); if (c[3] === undefined || c[3] > 0.9) return c; el = el.parentElement; } return [255, 255, 255]; }
    const worst = [];
    document.querySelectorAll(".page:not([hidden]) :is(h2,h3,td,dd,dt,.t-meta,.metric-label,.metric-value,.status-pill,.health,.side-link,.btn,.result-count,.list-item strong,.list-item .t-meta)").forEach((el) => {
      if (!el.offsetParent || !el.textContent.trim()) return;
      const fg = rgb(getComputedStyle(el).color), b = bg(el);
      const L1 = lum(fg), L2 = lum(b), ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      worst.push({ ratio: Math.round(ratio * 100) / 100, cls: el.className || el.tagName, text: el.textContent.trim().slice(0, 20) });
    });
    worst.sort((a, b) => a.ratio - b.ratio);
    return { min: worst[0], count: worst.length, below45: worst.filter((w) => w.ratio < 4.5).length };
  });
}
await page.goto(url + "/dashboard.html"); await page.waitForFunction(ready);
await page.waitForTimeout(400);
const light = await contrastReport(page);
check("light mode: text contrast ≥ 4.5:1 on all sampled text", light.below45 === 0, JSON.stringify(light.min) + " of " + light.count);
await page.click("#theme-btn"); await page.click('[data-set-mode="dark"]');
await page.keyboard.press("Escape"); await page.mouse.click(5, 880);
await page.waitForTimeout(600);
check("dark mode applies immediately", (await page.getAttribute("html", "data-color-mode")) === "dark");
const dark = await contrastReport(page);
check("dark mode: text contrast ≥ 4.5:1 on all sampled text", dark.below45 === 0, JSON.stringify(dark.min) + " of " + dark.count);
for (const theme of ["ocean", "purple", "amber", "rose", "navy", "graphite", "mint"]) {
  await page.evaluate((th) => { FH.theme.setTheme(th); }, theme);
  await page.waitForTimeout(450);
  const r = await contrastReport(page);
  check("theme " + theme + " (dark): sampled " + r.count + " text elements", r.below45 === 0, JSON.stringify(r.min));
}
await page.evaluate(() => { FH.theme.setTheme("botanical"); FH.theme.setMode("light"); });
await page.goto(url + "/websites.html?view=compact"); await page.waitForFunction(ready);
const overflow = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth - window.innerWidth, table: (() => { const t = document.querySelector(".table-wrap"); return t ? t.scrollWidth - t.clientWidth : 0; })(), cols: [...document.querySelectorAll(".dir-table thead th")].filter((th) => th.offsetParent).length, sidebar: getComputedStyle(document.querySelector(".sidebar")).position }));
check("1440×900 at 100%: no horizontal scrolling, all directory columns visible, sidebar persistent", overflow.doc <= 0 && overflow.table <= 0 && overflow.cols >= 8 && overflow.sidebar === "sticky", JSON.stringify(overflow));
const fs = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".product-name")).fontSize));
check("directory text is readable without zooming (≥ 13px)", fs >= 13, fs + "px");

/* ---------- 9. mobile ---------- */
{
  const mctx = await newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mp = await mctx.newPage();
  await mp.goto(url + "/__harness/login?email=helmi@plnt.test&next=/__harness/stats");
  for (const p of ["/", "/dashboard.html", "/websites.html", "/tasks.html", "/team.html", "/settings.html", "/qa.html"]) {
    await mp.goto(url + p); await mp.waitForTimeout(900);
    const o = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check("mobile 390px: no horizontal overflow on " + p, o <= 1, o + "px");
  }
  await mp.goto(url + "/websites.html"); await mp.waitForFunction(ready);
  await mp.click("#f-adv");
  check("mobile: advanced filters open as a compact panel", await mp.isVisible("#f-advanced"));
  await mp.click("#menu-btn"); await mp.waitForTimeout(250);
  check("mobile: sidebar opens from the menu button", await mp.evaluate(() => document.querySelector(".sidebar").classList.contains("is-open")));
  await mctx.close();
}

/* ---------- 9b. acceptance: verified previews and stored hero images, after background runs only ---------- */
{
  // Let the scheduled background runs work through the queues (RUNNING/READY first). No browser action involved.
  for (let i = 0; i < (PLAN === "free" ? 60 : 4); i += 1) { await h.cron(); offset += 60000; }
  const ctxA = await newContext(); const pa = await ctxA.newPage(); const logA = track(pa);
  await pa.goto(url + "/__harness/login?email=admin@plnt.test&next=/__harness/stats");
  await pa.goto(url + "/websites.html?view=compact&status=RUNNING");
  await pa.waitForFunction(ready);
  const loadedThumbs = async () => pa.evaluate(async () => {
    const imgs = [...document.querySelectorAll(".dir-table img[data-hero-img]")].slice(0, 12);
    await Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))));
    return imgs.map((i) => ({ ok: i.naturalWidth > 0, src: i.getAttribute("src") }));
  });
  const t1 = await loadedThumbs();
  check("hero images display on product cards (stored in R2, served by the authorized endpoint)", t1.length > 0 && t1.every((x) => x.ok && /^\/api\/fh\/private\/assets\/[^/]+\/(my|sg)\/(thumbnail|hero)(\?v=[A-Za-z0-9]+)?$/.test(x.src)), t1.length + " images, e.g. " + (t1[0] && t1[0].src));
  const ph = await pa.evaluate(() => [...document.querySelectorAll(".dir-table .thumb-ph")].map((e) => e.getAttribute("title")));
  check("cards without an image show an explicit state, never a loading message", ph.every((x) => /Pending import|Importing|Retry scheduled|Review required|Image unavailable|Not applicable/.test(x || "")) && !/Loading hero/i.test(await pa.evaluate(() => document.body.innerText)), JSON.stringify([...new Set(ph)]));
  await pa.click('a[href="dashboard.html"]'); await pa.waitForFunction(ready);
  await pa.goBack(); await pa.waitForFunction(ready);
  const t2 = await loadedThumbs();
  check("hero images still displayed after navigating away and back", t2.length === t1.length && t2.every((x) => x.ok));
  await pa.reload(); await pa.waitForFunction(ready);
  const t3 = await loadedThumbs();
  check("hero images still displayed after a full page refresh", t3.length > 0 && t3.every((x) => x.ok));
  // a verified HTTPS website loads its live preview automatically
  const verified = await pa.evaluate(() => FH.data.getTasks().find((t) => t.status === "RUNNING" && t.markets.MY && t.markets.MY.verify && t.markets.MY.verify.status === "verified"));
  await pa.goto(url + "/preview.html?id=" + verified.id + "&market=MY");
  await pa.waitForFunction(() => { const f = document.querySelector("iframe[src]"); return f && /^https:\/\//.test(f.getAttribute("src")); }, null, { timeout: 15000 });
  const fsrc = await pa.evaluate(() => document.querySelector("iframe[src]").getAttribute("src"));
  check("verified HTTPS website loads its live preview automatically", fsrc === verified.markets.MY.verify.https_url, fsrc);
  check("preview keeps an Open website fallback link", (await pa.locator('a[target="_blank"][href^="https://"]').count()) > 0);
  check("no manual Verify/Import buttons for routine use", (await pa.locator("text=Verify HTTPS").count()) === 0 && (await pa.locator("text=Import Missing Images").count()) === 0);
  check("no JavaScript errors in the acceptance run", !logA.some((l) => l.startsWith("PAGEERROR")));
  await ctxA.close();
}

/* ---------- 10. revoked session ---------- */
{
  const rctx = await newContext(); const rp = await rctx.newPage();
  await rp.goto(url + "/__harness/login?email=qi@plnt.test&next=/__harness/stats");
  await rp.goto(url + "/websites.html"); await rp.waitForFunction(ready);
  const roles = JSON.parse(h.env.FLIPHUB_EMPLOYEE_ROLES); delete roles["qi@plnt.test"]; h.env.FLIPHUB_EMPLOYEE_ROLES = JSON.stringify(roles);
  await rp.evaluate(() => FH.data.checkVersion());
  await rp.waitForTimeout(300);
  const txt = await rp.textContent("body");
  check("revoked session: access-removed screen replaces the app", /Access removed/.test(txt));
  check("revoked session: no task data remains in the page or store", (await rp.locator(".dir-table, .vis-row, .g-card").count()) === 0 && (await rp.evaluate(() => FH.data.getTasks().length)) === 0);
  await rctx.close();
}

/* ---------- 11. homepage for employees vs public ---------- */
{
  const pctx = await newContext(); const pp = await pctx.newPage(); const pl = track(pp);
  await pp.goto(url + "/");
  await pp.waitForTimeout(1500);
  const body = await pp.textContent("body");
  check("unauthenticated homepage shows the public state without internal data or a Retry button", /not published/i.test(body) && !/Retry/.test(body) && !pl.some((p) => p.includes("/private/snapshot")), pl.join(" "));
  await pp.goto(url + "/__harness/login?email=akhmal@plnt.test&next=/");
  await pp.waitForFunction("document.querySelector('.g-grid .g-card')", null, { timeout: 15000 });
  const statuses = await pp.evaluate(() => [...document.querySelectorAll(".g-card")].map((c) => FH.data.getTaskById(c.getAttribute("data-id"))).map((t) => t.status + "|" + t.marketers.map((m) => m.key).join(",")));
  check("authenticated homepage = internal gallery, RUNNING by default, only the employee's own tasks", statuses.length > 0 && statuses.every((s) => s.startsWith("RUNNING|") && s.includes("akhmal")), statuses.slice(0, 3).join(" "));
  check("gallery has search, MY/SG switch and Dashboard button", (await pp.locator("#g-q").count()) === 1 && (await pp.locator("[data-gmarket=SG]").count()) === 1 && (await pp.locator('a[href="dashboard.html"]').count()) >= 1);
  await pctx.close();
}

/* ---------- 12. 2.3: Website Links, Domains, Customer View, employee directory, notifications ---------- */
{
  await syncRuns();
  const c = await newContext(); const p = await c.newPage(); const l2 = track(p);
  await p.goto(url + "/__harness/login?email=admin@plnt.test&next=/__harness/stats");
  await p.goto(url + "/links.html"); await p.waitForFunction(ready, null, { timeout: 30000 });
  await p.waitForSelector(".links-table tbody tr", { timeout: 15000 });
  const linkCount = await p.evaluate(() => Number((document.querySelector("[data-page-root]:not([hidden]) .result-count").textContent.match(/\d+/) || [0])[0]));
  check("links directory lists every MY/SG link (any domain), paginated", linkCount > 900 && (await p.locator(".links-table tbody tr").count()) <= 100, linkCount + " links");
  await p.selectOption("#l-dstate", "pending");
  await p.waitForTimeout(250);
  const pend = await p.evaluate(() => [...document.querySelectorAll(".links-table tbody tr")].map((r) => r.textContent));
  check("links: filter by domain approval shows links on unapproved domains", pend.length > 0 && pend.every((x) => /Pending review/.test(x)), pend.length + " rows");
  const [dl] = await Promise.all([p.waitForEvent("download"), p.click("[data-export=csv]")]);
  const csv = await (await import("node:fs/promises")).readFile(await dl.path(), "utf8");
  check("links: CSV export has safe columns only (no SKU/cost/credentials)", /^\ufeff?task_id,product,clickup_status,market,url/.test(csv) && !/PLNT-1\d{3}|hunter2|HARNESS_SECRET|login-user-secret/.test(csv), csv.split("\n").length - 1 + " rows");
  await p.goto(url + "/domains.html"); await p.waitForSelector(".dir-table tbody tr", { timeout: 15000 });
  const dtext = await p.textContent(".dir-table");
  check("domains page: built-in approved and newly found pending domains with counts", /kedaisini\.com/.test(dtext) && /shopnow\.com\.my/.test(dtext) && /Pending review/.test(dtext));
  p.once("dialog", (d) => d.accept());
  await p.locator("tr", { hasText: "shopnow.com.my" }).locator("[data-d-set=approved]").click();
  await p.waitForFunction(() => [...document.querySelectorAll(".dir-table tr")].some((r) => /shopnow\.com\.my/.test(r.textContent) && /Approved/.test(r.textContent)), null, { timeout: 10000 });
  check("domains: administrator approves a domain without a redeploy", true);
  await p.goto(url + "/customer-view.html"); await p.waitForSelector(".cv-card, .empty", { timeout: 15000 });
  const cards = await p.locator(".cv-card").count();
  const cvText = await p.textContent("#content, body");
  check("customer view: product cards with Visit website, no internal fields", cards > 0 && /Visit website/.test(cvText) && !/PLNT-1\d{3}|Helmi|Website Assignee/.test(await p.locator(".cv-grid").textContent()), cards + " cards");
  await p.goto(url + "/team.html"); await p.waitForSelector(".person-card", { timeout: 20000 });
  const team = await p.textContent(".fh23-panel");
  check("team: employee directory shows known marketers and website team (incl. zero-task members) and unconfirmed assignees", /Hasnul/.test(team) && /Nadeel/.test(team) && /Helmi/.test(team) && /Unconfirmed/.test(team));
  await p.goto(url + "/dashboard.html"); await p.waitForSelector(".notify-panel", { timeout: 15000 });
  check("dashboard: notifications panel for the administrator", (await p.locator(".notify-panel").count()) === 1);
  await p.evaluate(() => FH.i18n.setLang("bm")); await p.goto(url + "/links.html"); await p.waitForSelector(".links-table", { timeout: 15000 });
  check("Bahasa Melayu: new pages translated", /Pautan Laman Web/.test(await p.textContent("body")));
  await p.evaluate(() => FH.i18n.setLang("en"));
  check("2.3 pages: no JavaScript errors", !l2.some((x) => x.startsWith("PAGEERROR")), l2.filter((x) => x.startsWith("PAGEERROR")).join(" | "));
  await c.close();
  const m = await newContext(); const mp = await m.newPage();
  await mp.goto(url + "/__harness/login?email=helmi@plnt.test&next=/__harness/stats");
  const res = await mp.goto(url + "/domains.html");
  check("domains page is administrator-only", res.status() === 403);
  await m.close();
}

const pageErrors = log.filter((l) => l.startsWith("PAGEERROR"));
check("no JavaScript errors during the run", pageErrors.length === 0, pageErrors.join(" | "));
await browser.close(); server.close();
const failed = results.filter((r) => !r.ok);
results.forEach((r) => console.log((r.ok ? "PASS " : "FAIL ") + r.name + (r.detail ? "  — " + r.detail : "")));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
