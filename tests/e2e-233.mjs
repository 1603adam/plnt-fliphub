// PLNT FlipHub 2.3.3 — browser checks for the production defects (real Chromium, real Workers, mock upstreams).
// Usage: from a folder where playwright (and optionally sharp) are installed:  node /path/to/tests/e2e-233.mjs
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
const { server, harness: h, url } = await startServer({ worker: __dir + "../integration/worker.js", frontend: __dir + "../frontend", port: 0, count: 300, env: { FLIPHUB_PLAN: "paid", PUBLIC_AUTO_PUBLISH: "1", VERIFY_BATCH: "0", TICK_FETCH_BUDGET: "3000", HERO_BATCH: "400" } });
const field = (t, n) => (t.custom_fields.find((x) => x.name === n) || {}).value;
const SITE = /^https?:\/\/[a-z0-9]+\.(kedaisini\.com|grabsini\.com|ordersini\.co)$/;
const running = h.clickup.tasks.filter((x) => x.status.status === "RUNNING" && SITE.test(field(x, "MY Link") || ""));
const httpsTask = running.find((x) => /^https:/.test(field(x, "MY Link")));
const httpTask = running.find((x) => /^http:/.test(field(x, "MY Link")));
const restricted = running.filter((x) => x !== httpsTask && x !== httpTask).slice(0, 4);
restricted.forEach((x) => h.web.overrides.set(new URL(field(x, "MY Link")).hostname.replace(/^www\./, ""), (req) => new Response(req.method === "HEAD" ? null : "<!doctype html><html><body>blocked</body></html>", { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY" } })));
const alias = h.clickup.addTask("Alias Test Product"); h.clickup.setField(alias, "websiteAssignee", [{ id: 88000001, username: "Adam Iskandar", email: "88000001@example.test" }]);
await h.cron();

const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-background-networking", "--no-first-run"] });
async function ctxNew(opts) {
  const c = await browser.newContext(Object.assign({ viewport: { width: 1440, height: 900 } }, opts || {}));
  await c.addInitScript(() => { try { if (!localStorage.getItem("fliphub.lang")) localStorage.setItem("fliphub.lang", "en"); if (!localStorage.getItem("plnt.pub.lang")) localStorage.setItem("plnt.pub.lang", "en"); } catch (e) {} window.FLIPHUB_CONFIG = { versionPollMs: 20000 }; });
  await c.route(/^(?!http:\/\/127\.0\.0\.1)/, async (route) => {
    const u = new URL(route.request().url());
    if (/kedaisini\.com|grabsini\.com|ordersini\.co/.test(u.hostname)) return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><html><body><h1>" + u.hostname + "</h1></body></html>" });
    if (/fonts\./.test(u.hostname)) return route.fulfill({ status: 200, contentType: "text/css", body: "" });
    return route.abort();
  });
  return c;
}
const errors = [];
const ready = "window.FH && FH.data && FH.data.getState().loaded && document.querySelector('[data-page-root]:not([hidden]) .page-head')";
const c = await ctxNew(); const p = await c.newPage();
p.on("pageerror", (e) => errors.push(e.message));
await p.goto(url + "/__harness/login?email=admin@plnt.test&next=/__harness/stats");

/* 1. HTTPS link awaiting verification: accurate copy (never "This link uses HTTP") */
await p.goto(url + "/preview.html?id=" + httpsTask.id + "&market=MY");
await p.waitForSelector("#pv-overlay .frame-msg", { timeout: 15000 });
const ovA = await p.textContent("#pv-overlay");
check("HTTPS link awaiting verification shows an accurate status (not 'uses HTTP')", /Verification queued|automatic check/i.test(ovA) && !/uses HTTP/i.test(ovA), ovA.slice(0, 140));
await p.goto(url + "/preview.html?id=" + httpTask.id + "&market=MY");
await p.waitForSelector("#pv-overlay .frame-msg", { timeout: 15000 });
const ovB = await p.textContent("#pv-overlay");
check("HTTP link awaiting verification keeps the HTTP→HTTPS explanation", /uses HTTP/i.test(ovB), ovB.slice(0, 140));

/* verification + hero import now run automatically */
h.env.VERIFY_BATCH = "500";
for (let i = 0; i < 4; i += 1) { offset += 5 * 60000; await h.cron(); }

/* 2. Known X-Frame-Options restriction: Preview unavailable + genuine hero + Open website, no blank viewport */
await p.goto(url + "/dashboard.html"); await p.waitForFunction(ready, null, { timeout: 20000 });
const states = await p.evaluate((ids) => ids.map((id) => { const t = FH.data.getTaskById(id); return { id, embed: t.markets.MY.embedPolicy, hero: t.markets.MY.hero.state }; }), restricted.map((x) => x.id));
const r = states.find((s) => s.embed === "restricted" && s.hero === "available") || states.find((s) => s.embed === "restricted");
check("X-Frame-Options DENY detected during verification and carried in the data model", Boolean(r), JSON.stringify(states));
if (r) {
  await p.goto(url + "/preview.html?id=" + r.id + "&market=MY");
  await p.waitForSelector("#pv-overlay .frame-msg", { timeout: 15000 });
  const rs = await p.evaluate(() => ({ text: document.querySelector("#pv-overlay").textContent, img: Boolean(document.querySelector("#pv-overlay img.frame-fallback-img")), open: Boolean(document.querySelector('#pv-overlay a[target="_blank"]')), src: document.querySelector("#pv-frame") ? document.querySelector("#pv-frame").getAttribute("src") : null, hidden: document.querySelector("#pv-overlay").hidden }));
  check("restricted website: Preview unavailable + Open website, never a blank iframe", /Preview unavailable/.test(rs.text) && rs.open && !rs.src && !rs.hidden, JSON.stringify(rs).slice(0, 200));
  check("restricted website: genuine stored hero shown in the fallback", r.hero !== "available" || rs.img, JSON.stringify(r));
}

/* 3. Team: correct sections and administrator alias confirmation */
await p.goto(url + "/team.html"); await p.waitForSelector(".fh23-panel .person-card", { timeout: 20000 });
await p.waitForTimeout(600);
const sec = await p.$$eval(".fh23-panel > section", (els) => els.map((e) => e.textContent));
check("Team: Marketers section lists only the four marketers", sec.length === 3 && ["Helmi", "Qi Saidi", "Zul Alif", "Akhmal"].every((n) => sec[0].includes(n)) && !/Iskandar|Arisya|Adam|Aina|Hasnul|Nadeel|Farah/.test(sec[0]), (sec[0] || "").slice(0, 160));
check("Team: Website Production lists all five known members (even with zero tasks)", ["Hasnul", "Iskandar", "Nadeel", "Farah", "Arisya"].every((n) => (sec[1] || "").includes(n)));
check("Team: 'Adam Iskandar' is an Other discovered assignee with a suggestion, not merged", /Adam Iskandar/.test(sec[2] || "") && /Possibly Iskandar/.test(sec[2] || ""));
await p.locator(".fh23-panel > section").nth(2).locator(".t-cell", { hasText: "Adam Iskandar" }).locator("[data-map-confirm]").click();
await p.waitForFunction(() => { const s = document.querySelectorAll(".fh23-panel > section"); return s.length === 3 && !/Adam Iskandar/.test(s[2].textContent); }, null, { timeout: 15000 }).catch(() => {});
const sec2 = await p.$$eval(".fh23-panel > section", (els) => els.map((e) => e.textContent));
check("Team: confirmed alias merges into Website Production (Iskandar)", !/Adam Iskandar/.test(sec2[2] || "") && /Adam Iskandar/.test(sec2[1] || ""), (sec2[1] || "").slice(0, 160));

/* 4. Asset Library default view */
await p.goto(url + "/assets.html"); await p.waitForSelector(".al-bar", { timeout: 20000 });
const al = await p.evaluate(() => ({ active: (document.querySelector("[data-al-tab].btn-primary") || { getAttribute() { return ""; } }).getAttribute("data-al-tab"), pct: [...document.querySelectorAll(".al-cov-pct")].map((e) => e.textContent), rows: document.querySelectorAll(".al-table tbody tr").length, noUrlRows: [...document.querySelectorAll(".al-table tbody tr")].filter((x) => /No website link/.test(x.textContent)).length, glued: /No website linkNext retry/.test(document.body.innerText) }));
check("Asset Library: eligible assets by default, product and market coverage shown separately, no glued text", al.active === "eligible" && al.pct.length === 2 && al.rows > 0 && al.noUrlRows === 0 && !al.glued, JSON.stringify(al));

/* 5. Integration diagnostics without raw keys */
await p.goto(url + "/integration.html");
await p.waitForFunction(() => /Verification queue/.test(document.body.innerText) && /Public customer catalogue/.test(document.body.innerText), null, { timeout: 20000 });
const intText = await p.evaluate(() => document.querySelector("#content").innerText);
const raw = intText.match(/\b(admin|int|vcat|pubr|fcat|team3|al|qa2|cmp2|dash2|team2|syncState|reason)\.[A-Za-z][A-Za-z_-]*\b/g) || [];
check("Integration: queue + publication diagnostics, category check, no raw translation keys", !raw.length && /Category check/i.test(intText) && /Why the last batch stopped/i.test(intText) && /RUNNING not published/i.test(intText), raw.slice(0, 5).join(", "));
check("no JavaScript errors (employee pages)", errors.length === 0, errors.join(" | "));
await c.close();

/* 6. Public portal layout on the separate public Worker */
const pubMod = await import(pathToFileURL(path.resolve(__dir, "../integration/public-worker.js")).href + "?v=" + RealDate.now());
const pubEnv = { FLIPHUB_ASSETS: h.bucket, ASSETS: assetsBinding(path.resolve(__dir, "../public-portal")), EMPLOYEE_PORTAL_URL: url + "/dashboard.html" };
const pubServer = http.createServer(async (req, res) => {
  try {
    const headers = new Headers(); Object.entries(req.headers).forEach(([k, v]) => { if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v); });
    const response = await pubMod.default.fetch(new Request(`https://${req.headers.host}${req.url}`, { method: req.method, headers }), pubEnv);
    const out = {}; response.headers.forEach((v, k) => { out[k] = v; });
    res.writeHead(response.status, out); res.end(response.body ? Buffer.from(await response.arrayBuffer()) : undefined);
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});
await new Promise((rs) => pubServer.listen(0, "127.0.0.1", rs));
const pubUrl = `http://127.0.0.1:${pubServer.address().port}`;
for (const [w, minCols] of [[1920, 6], [1440, 5], [820, 3], [390, 2]]) {
  const pc = await ctxNew({ viewport: { width: w, height: 900 } }); const pp = await pc.newPage();
  await pp.goto(pubUrl + "/"); await pp.waitForFunction(() => document.querySelectorAll(".pub-card").length > 8, null, { timeout: 15000 });
  const m = await pp.evaluate(() => { const cards = [...document.querySelectorAll(".pub-card")]; const top = cards[0].getBoundingClientRect().top; const hs = cards.slice(0, 12).map((x) => Math.round(x.getBoundingClientRect().height)); return { cols: cards.filter((x) => Math.abs(x.getBoundingClientRect().top - top) < 2).length, overflow: document.documentElement.scrollWidth - window.innerWidth, sameHeight: Math.max(...hs) - Math.min(...hs) <= 2, firstImg: Boolean(cards[0].querySelector("img[data-pub-img]")), anyImg: Boolean(document.querySelector(".pub-card img[data-pub-img]")), counts: /\(\d+\)/.test(document.querySelector("#pub-cats").textContent) }; });
  check(`public portal ${w}px: ${m.cols} cards per row (≥ ${minCols}), consistent card size, no overflow`, m.cols >= minCols && m.overflow <= 1 && m.sameHeight, JSON.stringify(m));
  if (w === 1440) check("public portal: products with genuine hero images first; category counts shown", (!m.anyImg || m.firstImg) && m.counts, JSON.stringify(m));
  await pc.close();
}
await browser.close(); server.close(); pubServer.close();
const failed = results.filter((x) => !x.ok);
results.forEach((x) => console.log((x.ok ? "PASS " : "FAIL ") + x.name + (x.detail ? "  — " + x.detail : "")));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
