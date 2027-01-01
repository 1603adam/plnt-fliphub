// PLNT FlipHub 2.6.0 — end-to-end suite in REAL Chromium: customer portal, portfolios, task editing and creation, exact
// preview viewports and internal messages between separately signed-in employees. The real Workers and the real frontend run
// against mock ClickUp / Access / R2; nothing here contacts production. Screenshots: E2E_SHOTS (default /tmp/shots260).
//   Run:  cd tests && node e2e-260.mjs        (needs Playwright + Chromium; see tests/README.md)
import http from "node:http";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { startServer, assetsBinding } from "./server.mjs";
import publicWorker from "../integration/public-worker.js";
const __dir = fileURLToPath(new URL(".", import.meta.url));
const pw = await import(createRequire(import.meta.url).resolve("playwright", { paths: [process.cwd(), __dir] }));
const chromium = pw.chromium || pw.default.chromium;
const SHOTS = process.env.E2E_SHOTS || "/tmp/shots260"; fs.mkdirSync(SHOTS, { recursive: true });
const results = [], errors = [];
function assert(ok, message) { if (!ok) throw new Error(message || "assertion failed"); }
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m || "values differ"}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
async function step(name, fn) {
  try { await fn(); results.push(true); console.log("PASS  " + name); }
  catch (e) { results.push(false); const at = [...String(e && e.stack || "").matchAll(/e2e-260\.mjs:(\d+)/g)].map((m) => m).filter((m) => Number(m[1]) > 60)[0]; let i = 0; for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: `${SHOTS}/FAIL-${results.length}-${i += 1}.png` }).catch(() => {}); console.log("FAIL  " + name + "\n      " + String(e && e.message || e).split("\n").slice(0, 4).join(" | ") + (at ? "  [line " + at[1] + "]" : "")); }
}
const roles = {
  "admin@plnt.test": { role: "admin", name: "Amir Admin" }, "helmi@plnt.test": { role: "marketer", name: "Helmi", marketerKey: "helmi" }, "qi@plnt.test": { role: "marketer", name: "Qi Saidi", marketerKey: "qisaidi" },
  "arisha@plnt.test": { role: "website_team", name: "Arisha", teamMemberKey: "arisha" }, "hasnul@plnt.test": { role: "website_team", name: "Hasnul", teamMemberKey: "hasnul" }, "aina@plnt.test": { role: "website_team", name: "Aina", teamMemberKey: "77000001" }
};
const { harness: h, url } = await startServer({ worker: __dir + "../integration/worker.js", frontend: __dir + "../frontend", port: 0, count: 420, env: { FLIPHUB_PLAN: "paid", CLICKUP_WRITE_ENABLED: "1", PUBLIC_AUTO_PUBLISH: "1", HERO_BATCH: "60", VERIFY_BATCH: "400", TICK_FETCH_BUDGET: "4000", FLIPHUB_EMPLOYEE_ROLES: JSON.stringify(roles) } });
for (let i = 0; i < 7; i += 1) await h.cron();
const publicEnv = { FLIPHUB_ASSETS: h.bucket, ASSETS: assetsBinding(__dir + "../public-portal"), EMPLOYEE_PORTAL_URL: "https://emp.example.com/dashboard.html" };
const pub = http.createServer(async (req, res) => { try { const r = await publicWorker.fetch(new Request(new URL(req.url, "http://127.0.0.1"), { method: req.method, headers: { "if-none-match": req.headers["if-none-match"] || "" } }), publicEnv, {}); res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); } catch (e) { res.writeHead(500); res.end(String(e)); } });
await new Promise((r) => pub.listen(0, "127.0.0.1", r)); const pubUrl = "http://127.0.0.1:" + pub.address().port;

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
/* A controlled responsive website stands in for every product page and reports the viewport it really receives. */
const SITE = `<!doctype html><meta name="viewport" content="width=device-width"><style>html,body{margin:0}body{height:3000px;background:linear-gradient(#fff,#9cf)}#bar{width:100%;height:20px;background:#333}</style><div id="bar"></div>`;
async function person(email, viewport) {
  const ctx = await browser.newContext({ viewport: viewport || { width: 1440, height: 900 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await ctx.route(/^https:\/\/[^/]*(kedaisini|grabsini|ordersini|orderjom)\.[a-z]+\//, (r) => r.fulfill({ status: 200, contentType: "text/html", body: SITE }));
  const page = await ctx.newPage(); const who = email || "customer";
  page.on("pageerror", (e) => errors.push(who + ": " + String(e && e.stack || e).split("\n").slice(0, 2).join(" @ ")));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|net::ERR|favicon/i.test(m.text())) errors.push(who + " console: " + m.text()); });
  if (email) await page.goto(`${url}/__harness/login?email=${email}&next=/dashboard.html`);
  return page;
}
const ready = (p) => p.waitForFunction(() => window.FH && FH.data && FH.data.getState().loaded, null, { timeout: 25000 });
const go = async (p, path) => { await p.goto(url + path); await ready(p); };
const visit = async (p, path) => { await p.goto(url + path); await p.waitForSelector("#content .page"); };      // detail and preview pages load one record, not the snapshot
const shot = (p, name) => p.screenshot({ path: `${SHOTS}/${name}.png` }).catch(() => {});
const task = (fn) => h.clickup.tasks.find(fn), statusOf = (t) => String(t.status && t.status.status).toUpperCase();
const cf = (t, name) => (t.custom_fields || []).find((f) => f.name === name);
const admin = await person("admin@plnt.test"); await ready(admin);

/* ---------------------------------------------------------------- customer portal */
await step("Customer portal: no login, one full-width View Website action per card, genuine images, filters intact", async () => {
  const p = await person(null); await p.goto(pubUrl + "/"); await p.waitForSelector(".pub-card");
  const cards = await p.$$eval(".pub-card", (els) => els.map((c) => ({ actions: [...c.querySelectorAll(".pub-actions a, .pub-actions button")].map((a) => a.textContent.trim()), preview: c.querySelectorAll('a[href*="preview"]').length, ratio: c.querySelector(".pub-actions a").getBoundingClientRect().width / c.querySelector(".pub-actions").getBoundingClientRect().width, target: c.querySelector(".pub-actions a").href })));
  assert(cards.length >= 12); cards.forEach((c) => { eq(c.actions, ["View Website"]); eq(c.preview, 0); assert(c.ratio > 0.98, "full width: " + c.ratio); assert(/^https:\/\//.test(c.target)); });
  await p.waitForFunction(() => [...document.querySelectorAll(".pub-card img")].slice(0, 6).every((i) => i.complete && i.naturalWidth > 64));
  const total = (await (await fetch(pubUrl + "/api/public/catalogue")).json()).products; const name = total.find((x) => x.image).name;
  await p.fill("#pub-q", name); await p.waitForTimeout(250); assert((await p.$$eval(".pub-name", (e) => e.map((x) => x.textContent))).every((x) => x.toLowerCase().includes(name.toLowerCase())));
  await p.fill("#pub-q", ""); await p.selectOption("#pub-market", "SG"); await p.waitForTimeout(250); assert((await p.$$eval(".pub-card", (e) => e.map((x) => x.textContent))).every((x) => x.includes("SG")));
  await p.setViewportSize({ width: 390, height: 844 }); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "no sideways scrolling on a phone"); await shot(p, "portal-mobile"); await p.context().close();
});

/* ---------------------------------------------------------------- portfolios */
await step("Portfolios: all nine current employees, former employees and empty portfolios render; every project is reachable", async () => {
  const keys = ["m:helmi", "m:qisaidi", "m:zulalif", "m:akhmal", "t:hasnul", "t:adamiskandar", "t:nadeel", "t:farah", "t:arisha"], names = ["Helmi", "Qi Saidi", "Zul Alif", "Akhmal", "Hasnul", "Adam Iskandar", "Nadeel", "Farah", "Arisha"];
  await admin.route(/\/assets\/[^/]+\/(my|sg)\/(hero|thumbnail)/, (r) => r.abort());           // every image fails: portfolios must not care
  let largest = 0, empty = 0;
  for (let i = 0; i < keys.length; i += 1) {
    await go(admin, "/team.html?person=" + encodeURIComponent(keys[i])); await admin.waitForSelector(".pf-hero");
    eq(await admin.textContent(".pf-name"), names[i]); assert(!/is not a function|Could not render/.test(await admin.textContent("#content")));
    const total = Number(await admin.textContent(".pf-projects-panel .count-pill")); if (!total) empty += 1;
    while (await admin.locator("[data-pf-more]").count()) await admin.click("[data-pf-more]");
    eq(await admin.locator(".pf-project").count(), total, names[i] + " reaches every project"); largest = Math.max(largest, total);
    assert(await admin.locator("[data-pf-message]").count() === 1, "message action for a current employee");
  }
  assert(largest > 60, "a history longer than one page was tested: " + largest);
  await go(admin, "/team.html"); await admin.click("#t-former-toggle"); const former = await admin.$$eval(".pf-person-card", (e) => e.map((a) => a.getAttribute("href")).filter((x) => /person=(u|w|n)%3A|person=(u|w|n):/.test(x)));
  assert(former.length >= 1, "former employees are listed"); await admin.goto(url + "/" + former[0]); await ready(admin); await admin.waitForSelector(".pf-hero"); eq(await admin.locator("[data-pf-message]").count(), 0, "former employees get no messaging shortcut");
  const zero = await person("aina@plnt.test"); await ready(zero); await go(zero, "/team.html?person=m%3Ahelmi"); await zero.waitForSelector(".pf-hero"); assert(!/is not a function/.test(await zero.textContent("#content"))); await zero.context().close();
  await admin.unroute(/\/assets\/[^/]+\/(my|sg)\/(hero|thumbnail)/); console.log("      largest history " + largest + ", empty portfolios " + empty);
});

/* ---------------------------------------------------------------- tasks */
const target = task((t) => statusOf(t) === "READY" && cf(t, "HTML Order Form") !== undefined && (t.custom_fields || []).length);
await step("Tasks: entering through / shows the same actions; Edit details opens the right task in edit mode", async () => {
  await admin.evaluate(() => localStorage.setItem("fliphub.lang", "en")); await admin.goto(url + "/"); await admin.waitForSelector('[data-nav="tasks"]', { timeout: 20000 }); await admin.click('[data-nav="tasks"]'); await admin.waitForSelector("tr[data-id]");
  eq((await admin.textContent('[data-nav="tasks"]')).trim(), "Tasks"); assert(await admin.locator("#new-task-btn").isVisible());
  const row = admin.locator("tr[data-id]").first(), id = await row.getAttribute("data-id");
  assert(await row.getByText("View details").isVisible() && await row.locator('[data-qe="status"]').isVisible() && await row.locator("[data-open-clickup]").isVisible());
  const inside = await row.evaluate((r) => { const c = r.querySelector(".c-actions").getBoundingClientRect(); return [...r.querySelectorAll(".c-actions a, .c-actions button")].every((b) => { const x = b.getBoundingClientRect(); return x.left >= c.left - 1 && x.right <= c.right + 1; }) && r.getBoundingClientRect().height < 80; }); assert(inside, "actions fit in one row");
  await shot(admin, "tasks"); await row.locator("a.product-cell").click(); await admin.waitForSelector(".tw-modal .td-field"); assert(new URL(admin.url()).searchParams.get("task") === id, "2.6.3: opens in the task workspace"); assert(await admin.locator("tr[data-id]").count() > 0, "the list stays behind");
  await admin.click("#td-bulk-edit"); await admin.waitForSelector("#td-save-edit"); await admin.keyboard.press("Escape"); await admin.waitForSelector(".tw-modal", { state: "detached", timeout: 10000 });
});
await step("Editing: text, checkbox, website link and assignees are written to the ClickUp record and shown again", async () => {
  await visit(admin, `/task-details.html?id=${target.id}&edit=1`); await admin.waitForSelector("#td-save-edit");
  const note = "Baris pertama\nBaris kedua " + Date.now(), link = "https://editsaja.kedaisini.com/";
  await admin.fill('[data-tde="remarks"]', note); await admin.fill('[data-tde="my_link"]', link);
  const box = admin.locator('input[type="checkbox"][data-tde="html_order_form"]'), select = admin.locator('select[data-tde="html_order_form"]'); let want;
  if (await box.count()) { want = !(await box.isChecked()); await box.setChecked(want, { force: true }); } else { want = (await select.inputValue()) !== "true"; await select.selectOption(String(want)); }
  for (const c of await admin.locator("[data-tde-marketer]").all()) await c.setChecked((await c.getAttribute("value")) === "akhmal", { force: true });
  admin.once("dialog", (d) => d.accept()); await admin.click("#td-save-edit"); await admin.waitForSelector("#td-save-edit", { state: "detached", timeout: 20000 });
  const val = (n) => { const f = cf(target, n); return f && f.value; };
  assert(JSON.stringify(target.custom_fields).includes("Baris kedua"), "text saved"); assert(JSON.stringify(target.custom_fields).includes(link), "link saved"); eq(String(val("HTML Order Form")), String(want), "checkbox saved"); eq(target.assignees.map((a) => String(a.id)), ["113526868"], "marketer saved");
  await visit(admin, "/task-details.html?id=" + target.id); await admin.waitForFunction(() => /Baris kedua/.test(document.querySelector("#content").textContent)); assert(/Akhmal/.test(await admin.textContent(".td-people-panel")));
});
await step("Conflicts: a field changed in ClickUp meanwhile is protected and the typed text is kept", async () => {
  await visit(admin, `/task-details.html?id=${target.id}&edit=1`); await admin.waitForSelector("#td-save-edit"); const f = target.custom_fields.find((x) => /Baris kedua/.test(String(x.value)));
  h.clickup.touch(target, {}); f.value = "Diubah oleh orang lain"; await admin.fill('[data-tde="remarks"]', "Teks saya yang belum disimpan"); await admin.click("#td-save-edit"); await admin.waitForSelector("#td-conflict-force");
  eq(f.value, "Diubah oleh orang lain"); eq(await admin.inputValue('[data-tde="remarks"]'), "Teks saya yang belum disimpan"); admin.once("dialog", (d) => d.accept()); await admin.click("#td-conflict-reload"); await admin.waitForSelector("#td-save-edit", { state: "detached" });
});
await step("Create task: a double click creates one ClickUp task and opens its page", async () => {
  await go(admin, "/tasks.html"); const before = h.clickup.tasks.length, name = "Produk E2E " + Date.now(); await admin.click("#new-task-btn"); await admin.waitForSelector("#ed-name"); await admin.fill("#ed-name", name);
  const save = admin.locator(".modal-backdrop .btn-primary, .modal .btn-primary").last(); await save.dblclick(); await admin.waitForSelector(".tw-modal .td-field", { timeout: 20000 }); await admin.waitForFunction((n) => document.querySelector(".tw-modal").textContent.includes(n), name);
  eq(h.clickup.tasks.length - before, 1); eq(new URL(admin.url()).searchParams.get("task"), String(task((t) => t.name === name).id));
  await admin.keyboard.press("Escape"); await admin.waitForSelector(".tw-modal", { state: "detached", timeout: 10000 });
});
await step("Read-only administrator: no edit controls, and the page says why", async () => {
  h.env.CLICKUP_WRITE_ENABLED = "0"; await go(admin, "/tasks.html"); await admin.waitForSelector("#tasks-write-note"); assert(/CLICKUP_WRITE_ENABLED/.test(await admin.textContent("#tasks-write-note"))); eq(await admin.locator("[data-edit-task]").count(), 0); eq(await admin.locator("#new-task-btn").count(), 0); h.env.CLICKUP_WRITE_ENABLED = "1";
});

/* ---------------------------------------------------------------- preview */
const PRESETS = { phone: [390, 844], tablet: [768, 1024], desktop: [1280, 800] };
const eligible = await admin.evaluate(() => FH.data.getTasks().filter((t) => t.statusKey === "RUNNING" && FH.eligibility.previewMarket(t, "MY") && t.markets.MY.embedPolicy === "allowed").slice(0, 3).map((t) => t.id));
const inner = async (p, sel) => { const f = await (await p.waitForSelector(sel)).contentFrame(); await f.waitForSelector("#bar"); return f.evaluate(() => [innerWidth, innerHeight, document.documentElement.clientWidth >= innerWidth - 20]); };
await step("Preview: the website receives exactly the selected viewport; Fit shows the whole device, centred and undistorted", async () => {
  await visit(admin, "/preview.html?id=" + eligible[0]); await admin.waitForSelector("#pv-frame[src]");
  for (const [k, [w, hh]] of Object.entries(PRESETS)) {
    await admin.click(`[data-pv-device="${k}"]`); await admin.click('[data-pv-fit="fit"]'); await admin.waitForTimeout(250); const got = await inner(admin, "#pv-frame"); eq(got.slice(0, 2), [w, hh], k + " viewport");
    const g = await admin.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(), s = r("#pv-stage"), d = r("#pv-shell"), v = r("#pv-view"); return { vw: v.width, vh: v.height, left: d.left - s.left, right: s.right - d.right, bottom: d.bottom, win: innerHeight, clipped: d.left < s.left || d.right > s.right }; });
    assert(Math.abs(g.vw / g.vh - w / hh) < 0.005, k + " keeps its proportions"); assert(!g.clipped && g.bottom <= g.win + 1, k + " is completely visible: " + JSON.stringify(g)); assert(Math.abs(g.left - g.right) <= 3, k + " is centred"); assert((await admin.textContent("#pv-dims")).startsWith(`${w} × ${hh}`));
  }
  await admin.click('[data-pv-device="phone"]'); await shot(admin, "preview-phone"); await admin.setViewportSize({ width: 700, height: 700 }); await admin.click('[data-pv-device="desktop"]'); await admin.click('[data-pv-fit="actual"]'); await admin.waitForTimeout(250);
  const a = await admin.evaluate(() => { const s = document.querySelector("#pv-stage"), v = document.querySelector("#pv-view").getBoundingClientRect(); s.scrollLeft = 0; return { w: v.width, reach: s.scrollWidth > s.clientWidth, left: document.querySelector("#pv-shell").getBoundingClientRect().left - s.getBoundingClientRect().left }; });
  eq(a.w, 1280, "100% is one CSS pixel per pixel"); assert(a.reach && a.left >= 0, "the left edge stays reachable"); await admin.setViewportSize({ width: 1440, height: 900 });
});
await step("Compare uses the same viewport definitions", async () => {
  await go(admin, `/compare.html?ids=${eligible[0]},${eligible[1]}`); for (const k of ["phone", "tablet", "desktop"]) { await admin.click(`[data-cmp-device="${k}"]`); await admin.waitForTimeout(200); for (const i of [0, 1]) eq((await inner(admin, `#cmp-frame-${i}`)).slice(0, 2), PRESETS[k], `panel ${i} ${k}`); }
});

/* ---------------------------------------------------------------- messages */
const helmi = await person("helmi@plnt.test"), qi = await person("qi@plnt.test"), arisha = await person("arisha@plnt.test");
const openMessages = async (p, q) => { await p.goto(url + "/messages.html" + (q || "")); await p.waitForSelector(".msg-row"); };
const pickChat = async (p, name) => { await p.locator(".msg-row", { has: p.locator("strong", { hasText: new RegExp("^" + name + "$") }) }).first().click(); await p.waitForFunction((n) => { const h = document.querySelector(".msg-head h3"), b = document.querySelector("#msg-scroll"); return h && h.textContent === n && b && !b.querySelector(".skeleton, .sk-row"); }, name); };
const say = async (p, text) => { await p.fill("#msg-text", text); await p.click("#msg-send"); await p.waitForFunction((t) => [...document.querySelectorAll(".msg-item:not(.is-sending):not(.is-failed) .msg-text")].some((e) => e.textContent === t), text); };
const sees = (p, text) => p.waitForFunction((t) => [...document.querySelectorAll(".msg-text")].some((e) => e.textContent === t), text, { timeout: 20000 });
await step("Messages: Marketers, Website Team and All Teams exchange messages between separate sign-ins; outsiders see nothing", async () => {
  await Promise.all([openMessages(helmi), openMessages(qi), openMessages(arisha), openMessages(admin)]);
  await pickChat(helmi, "Marketers"); await say(helmi, "Harga baharu untuk marketer sahaja"); await pickChat(qi, "Marketers"); await sees(qi, "Harga baharu untuk marketer sahaja"); await say(qi, "Diterima"); await sees(helmi, "Diterima");
  await pickChat(arisha, "Website Team"); await say(arisha, "Laman siap diuji"); await pickChat(arisha, "All Teams"); await say(arisha, "Salam semua"); await pickChat(admin, "All Teams"); await sees(admin, "Salam semua");
  await openMessages(admin); assert(/Diterima/.test(await admin.textContent("#msg-list")), "2.6.2: the administrator sees the Marketers group");
  for (const p of [arisha]) { await openMessages(p); const text = await p.textContent("#msg-list"); assert(!/marketer sahaja|Diterima/.test(text)); assert(!(await p.locator(".msg-row", { hasText: /^Marketers/ }).count())); }
  assert(/Laman siap/.test(await admin.textContent("#msg-list")), "2.6.2: the administrator sees the Website Team group"); await openMessages(helmi); assert(!/Laman siap/.test(await helmi.textContent("#msg-list")), "a marketer does not"); await shot(helmi, "messages-group");
});
await step("Messages: direct chat, reply, unread badge, reload, and typing survives polling", async () => {
  await openMessages(helmi); await pickChat(helmi, "Arisha"); await say(helmi, "Boleh semak laman ini?"); await arisha.goto(url + "/websites.html"); await ready(arisha); await arisha.waitForFunction(() => { const b = document.querySelector("[data-msg-badge]"); return b && !b.hidden && Number(b.textContent) >= 1; }, null, { timeout: 15000 });
  await arisha.click('[data-nav="messages"]'); await arisha.waitForSelector(".msg-row.is-unread"); await pickChat(arisha, "Helmi"); await sees(arisha, "Boleh semak laman ini?"); await arisha.waitForFunction(() => { const r = [...document.querySelectorAll(".msg-row")].find((x) => /Helmi/.test(x.textContent)); return r && !r.classList.contains("is-unread"); });
  await helmi.fill("#msg-text", "sedang menaip…"); await helmi.focus("#msg-text"); await arisha.locator("[data-reply]").first().click({ force: true }); await say(arisha, "Boleh, petang ini"); await sees(helmi, "Boleh, petang ini");
  eq(await helmi.inputValue("#msg-text"), "sedang menaip…", "polling keeps the draft"); assert(/Boleh semak laman ini/.test(await helmi.textContent(".msg-quote")));
  await helmi.reload(); await helmi.waitForSelector(".msg-item"); await sees(helmi, "Boleh, petang ini"); for (const p of [qi, admin]) { await openMessages(p); assert(!/petang ini|semak laman/.test(await p.textContent("#content"))); }
  await shot(arisha, "messages-direct");
});
await step("Messages: a failed send can be retried and appears once; a quick double click sends once; script is shown as text", async () => {
  await openMessages(helmi); await pickChat(helmi, "All Teams"); let cut = 1; await helmi.route("**/messages/send", async (r) => { if (cut) { cut -= 1; await r.fetch().catch(() => {}); return r.abort(); } return r.continue(); });     // the server stores it, the answer is lost
  await helmi.fill("#msg-text", "Hantar walau talian putus"); await helmi.click("#msg-send"); await helmi.click("[data-retry-send]"); await sees(helmi, "Hantar walau talian putus"); await helmi.waitForFunction(() => !document.querySelector(".is-failed, .is-sending"));
  await helmi.fill("#msg-text", "<img src=x onerror=window.__xss=1><b>teks</b>"); await helmi.locator("#msg-send").dblclick(); await sees(helmi, "<img src=x onerror=window.__xss=1><b>teks</b>");
  await openMessages(qi); await pickChat(qi, "All Teams"); await sees(qi, "Hantar walau talian putus"); const all = await qi.$$eval(".msg-text", (e) => e.map((x) => x.textContent)); eq(all.filter((x) => x === "Hantar walau talian putus").length, 1); eq(all.filter((x) => x.includes("<b>teks</b>")).length, 1); eq(await qi.evaluate(() => window.__xss), undefined);
});
await step("Messages: a task is shared from Task Details; the card opens it, and hides it from people without access", async () => {
  const id = await helmi.evaluate(async () => { await FH.data.start(); return FH.data.getTasks().filter((t) => t.markets.MY.hero.state === "available" && t.marketers.length === 1)[0].id; }); await visit(helmi, "/task-details.html?id=" + id); await helmi.click("#td-share"); await helmi.waitForSelector(".msg-row"); await pickChat(helmi, "Marketers"); await helmi.waitForSelector("[data-share-preview]"); await helmi.click("#msg-send");
  await helmi.waitForSelector(".msg-item:not(.is-sending) .msg-task img"); await helmi.locator(".msg-task-name").last().click(); await helmi.waitForSelector(".tw-modal .td-field"); assert(new URL(helmi.url()).searchParams.get("task") === id, "2.6.3: the shared task opens in the workspace");
  await helmi.keyboard.press("Escape"); await helmi.waitForSelector(".tw-modal", { state: "detached", timeout: 10000 }); await openMessages(qi); await pickChat(qi, "Marketers"); await qi.waitForSelector(".msg-task.is-restricted");
});
await step("Messages: portfolio shortcut, inactive accounts, onboarding by the administrator, and removal of access", async () => {
  await go(admin, "/team.html?person=t%3Aarisha"); await admin.click("[data-pf-message]"); await admin.waitForSelector("#msg-text"); assert(/Arisha/.test(await admin.textContent(".msg-head"))); await openMessages(admin, "?to=t:farah"); await admin.waitForSelector('[data-state="person-not-activated"]');
  const aina = await person("aina@plnt.test"); await aina.goto(url + "/messages.html"); await aina.waitForSelector('[data-state="not-activated"]'); await admin.click("[data-accounts]"); const sel = admin.locator(".msg-acc", { hasText: "aina@plnt.test" }).locator("select"); await sel.selectOption("t:farah"); await admin.waitForFunction(() => [...document.querySelectorAll(".msg-acc")].some((x) => /aina@/.test(x.textContent) && /Messaging active/.test(x.textContent)));
  await openMessages(aina); assert(/Website Team/.test(await aina.textContent("#msg-list"))); await admin.locator(".msg-acc", { hasText: "aina@plnt.test" }).locator("select").selectOption(""); await admin.waitForFunction(() => [...document.querySelectorAll(".msg-acc")].some((x) => /aina@/.test(x.textContent) && /not activated/.test(x.textContent))); await aina.reload(); await aina.waitForSelector('[data-state="not-activated"]'); await aina.context().close();
});
await step("Messages on a phone: list, conversation, back; Bahasa Melayu labels; no sideways scrolling", async () => {
  const m = await person("qi@plnt.test", { width: 390, height: 844 }); await openMessages(m); assert(await m.locator("#msg-list").isVisible() && !(await m.locator("#msg-main").isVisible())); await pickChat(m, "Marketers"); await m.waitForSelector(".msg-item"); assert(!(await m.locator("#msg-list").isVisible())); await shot(m, "messages-mobile"); await m.click("[data-back-list]"); assert(await m.locator("#msg-list").isVisible());
  assert(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)); await m.evaluate(() => { FH.i18n.setLang("bm"); document.dispatchEvent(new CustomEvent("fh:language-changed", { detail: { lang: "bm" } })); }); await m.waitForTimeout(200); assert(/Kumpulan/.test(await m.textContent("#msg-list"))); eq((await m.textContent('[data-nav="messages"]')).trim().replace(/\d+\+?$/, ""), "Mesej"); eq((await m.textContent('[data-nav="tasks"]')).trim(), "Tugasan"); await m.context().close();
});
await step("Overview and Settings report hero coverage; no JavaScript errors in any session", async () => {
  await go(admin, "/dashboard.html"); await admin.waitForSelector("#ov-hero .cov-panel"); await go(admin, "/settings.html?tab=images"); await admin.waitForSelector(".cov-panel"); assert(/Suspicious images/.test(await admin.textContent(".cov-panel"))); await shot(admin, "settings-images"); assert(!errors.length, errors.slice(0, 5).join(" || "));
});
/* ---------------------------------------------------------------- 2.6.1 */
admin.removeAllListeners("dialog"); admin.on("dialog", (d) => d.accept().catch(() => {}));      // one handler for the remaining steps
const openCreate = async () => { await go(admin, "/tasks.html"); await admin.click("#new-task-btn"); await admin.waitForSelector("#ed-name"); };
const createPosts = (mode) => { const real = globalThis.fetch; let n = 0; globalThis.fetch = async (u, o) => { const post = String((o && o.method) || (u && u.method) || "").toUpperCase() === "POST" && /\/list\/\d+\/task$/.test(String((u && u.url) || u)); if (!post) return real(u, o); n += 1; if (mode === "lost") await real(u, o); throw Object.assign(new Error("aborted"), { name: "AbortError" }); }; return () => { globalThis.fetch = real; return n; }; };
await step("Create recovery: a lost answer shows the recovery panel, and checking ClickUp opens the one real task", async () => {
  const name = "Pemulihan " + Date.now(), before = h.clickup.tasks.length; await openCreate(); await admin.fill("#ed-name", name);
  const restore = createPosts("lost"); await admin.click("#ed-save"); await admin.waitForSelector("#ed-recovery"); eq(restore(), 1);
  assert((await admin.textContent("#ed-recovery")).includes(name)); await shot(admin, "create-recovery"); await admin.click('#ed-recovery [data-rec="check"]');
  await admin.waitForSelector(".tw-modal .td-field", { timeout: 20000 }); await admin.waitForFunction((n) => document.querySelector(".tw-modal").textContent.includes(n), name); eq(h.clickup.tasks.length - before, 1);
  await admin.keyboard.press("Escape"); await admin.waitForSelector(".tw-modal", { state: "detached", timeout: 10000 });
});
await step("Create recovery after a reload: the same request is resumed and no second task can be created", async () => {
  const name = "Muat Semula " + Date.now(), before = h.clickup.tasks.length; await openCreate(); await admin.fill("#ed-name", name);
  const restore = createPosts("never"); await admin.click("#ed-save"); await admin.waitForSelector("#ed-recovery"); restore();
  await admin.reload(); await openCreate(); await admin.waitForSelector("#ed-recovery"); assert((await admin.textContent("#ed-recovery")).includes(name));
  await admin.fill("#ed-name", name); await admin.click("#ed-save"); await admin.waitForSelector("#ed-recovery"); eq(h.clickup.tasks.length - before, 0, "nothing is sent again");
  await admin.evaluate(() => sessionStorage.removeItem("fliphub.pendingCreate")); await openCreate(); await admin.fill("#ed-name", name); await admin.click("#ed-save"); await admin.waitForSelector("#ed-recovery"); eq(h.clickup.tasks.length - before, 0, "even without browser storage the server refuses");
  await admin.evaluate(() => sessionStorage.removeItem("fliphub.pendingCreate"));
});
await step("Editing: dropdown, checkbox that was never set and two website assignees save without a false conflict", async () => {
  const t = task((x) => statusOf(x) === "RUNNING" && cf(x, "Website Assignee") && x !== target), who = cf(t, "Website Assignee"); who.value = [{ id: 11001, username: "Hasnul" }, { id: 11002, username: "Nadeel" }]; cf(t, "HTML Order Form").value = undefined; h.clickup.touch(t, {});
  await h.cron(); await h.cron();                                  // the background sync picks the change up
  await visit(admin, `/task-details.html?id=${t.id}&edit=1`); await admin.waitForSelector('[data-tde-person="website_assignee"]');
  eq(await admin.locator('[data-tde-person="website_assignee"]:checked').count(), 2); await admin.locator('[data-tde-person="website_assignee"][value="11002"]').uncheck();
  const niche = admin.locator('select[data-tde="niche"]'), options = await niche.locator("option").evaluateAll((o) => o.map((x) => x.value).filter(Boolean)); await niche.selectOption(options[options.length - 1]);
  const box = admin.locator('input[type="checkbox"][data-tde="html_order_form"]'); await box.check({ force: true });
  await admin.click("#td-save-edit"); await admin.waitForSelector("#td-save-edit", { state: "detached", timeout: 20000 });
  eq(who.value.map((u) => String(u.id)), ["11001"]); eq(cf(t, "HTML Order Form").value, true); assert(String(cf(t, "Niche").value) === options[options.length - 1], "dropdown saved");
});
await step("Websites: a marketer filter with All Markets keeps results, and cards offer details and editing", async () => {
  await go(admin, "/websites.html"); await admin.waitForSelector(".g-card"); const value = await admin.locator("#f-marketer option").evaluateAll((o) => o.map((x) => x.value).filter(Boolean)[0]);
  await admin.selectOption("#f-marketer", value); await admin.waitForTimeout(400); assert(await admin.locator(".g-card").count() > 0, "results with All Markets");
  const card = admin.locator(".g-card").first(); assert(await card.locator(".d-details-btn").isVisible()); assert(await card.locator("a.g-title").count() === 1, "the product name opens the task workspace");
});
await step("Portfolio figures and system figures are shown from measured data", async () => {
  await go(admin, "/team.html?person=t%3Ahasnul"); await admin.waitForSelector(".pf-hero"); assert(/Currently built/.test(await admin.textContent(".pf-metrics"))); assert(await admin.locator("[data-pf-site]").count() > 0);
  await go(admin, "/settings.html?tab=images"); await admin.waitForSelector(".cov-system"); await admin.click(".cov-system summary"); const text = await admin.textContent(".cov-system"); assert(/Published images present in storage/.test(text) && /Last image import/.test(text)); await shot(admin, "system");
  assert(!errors.filter((e) => !/Failed to fetch/.test(e)).length, errors.slice(0, 5).join(" || "));
});
const passed = results.filter(Boolean).length; console.log(`\n${passed} / ${results.length} browser scenarios passed`);
await browser.close(); process.exit(passed === results.length ? 0 : 1);
