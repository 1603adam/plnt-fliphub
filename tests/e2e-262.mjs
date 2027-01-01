// PLNT FlipHub 2.6.2 — end-to-end suite in REAL Chromium for the failures reported from production: assignee filter after entering
// through "/", three preview devices, group conversations of the only administrator, disabled and enabled task editing, hero
// selection on rendered pages, and the recovery utility against the real Worker. Mock ClickUp / Access / R2; nothing contacts
// production.   Run:  cd tests && node e2e-262.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startServer } from "./server.mjs";
import { inspectWebsite } from "./hero-render.mjs";
import { main as recover } from "./hero-recover.mjs";
const __dir = fileURLToPath(new URL(".", import.meta.url)), SHOTS = process.env.E2E_SHOTS || "/tmp/shots262"; fs.mkdirSync(SHOTS, { recursive: true });
const results = [], errors = [];
const assert = (ok, m) => { if (!ok) throw new Error(m || "assertion failed"); };
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m || "values differ"}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
async function step(name, fn) { try { await fn(); results.push(true); console.log("PASS  " + name); } catch (e) { results.push(false); console.log("FAIL  " + name + "\n      " + String(e && e.stack || e).split("\n").slice(0, 4).join("\n      ")); for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: `${SHOTS}/FAIL-${results.length}.png` }).catch(() => {}); } }

const sole = { "admin@plnt.test": { role: "admin", name: "Amir Admin" } };
const { harness: h, url } = await startServer({ worker: __dir + "../integration/worker.js", frontend: __dir + "../frontend", port: 0, count: 300, env: { FLIPHUB_PLAN: "paid", VERIFY_BATCH: "400", HERO_BATCH: "0", TICK_FETCH_BUDGET: "4000", FLIPHUB_EMPLOYEE_ROLES: JSON.stringify(sole) } });
/* The real team, spelled the way ClickUp spells it. */
const TEAM = [["101", "Hasnul"], ["102", "Iskandar"], ["103", "Nadeel"], ["104", "Farah | Web Developer"], ["105", "Arisya"], ["106", "Muaz Hanafee"], ["107", "Adam Iskandar"]];
let n = 0; for (const t of h.clickup.tasks) { const f = (t.custom_fields || []).find((x) => x.name === "Website Assignee"); if (!f) continue; const who = TEAM[n % TEAM.length]; f.value = n % 11 === 10 ? undefined : [{ id: Number(who[0]), username: who[1] }]; n += 1; h.clickup.touch(t, {}); }
for (let i = 0; i < 5; i += 1) await h.cron();

const browser = await chromium.launch({ args: ["--no-sandbox"] });
const SITE = `<!doctype html><meta name="viewport" content="width=device-width"><style>html,body{margin:0}body{height:3000px;background:#cde}#bar{height:20px;background:#333}</style><div id="bar"></div>`;
async function person(email) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await ctx.route(/^https:\/\/[^/]*(kedaisini|grabsini|ordersini|orderjom)\.[a-z]+\//, (r) => r.fulfill({ status: 200, contentType: "text/html", body: SITE }));
  const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(email + ": " + String(e))); p.on("dialog", (d) => d.accept());
  await p.goto(`${url}/__harness/login?email=${email}&next=/`); return p;
}
const loaded = (p) => p.waitForFunction(() => window.FH && FH.data && FH.data.getState().loaded, null, { timeout: 25000 });
const admin = await person("admin@plnt.test"); await loaded(admin); await admin.getByText("Continue in English").click();      // first visit: language choice

/* ---------------------------------------------------------------- assignee filter */
const CURRENT = ["Hasnul", "Adam Iskandar", "Nadeel", "Farah", "Arisha"];
const options = (p) => p.$$eval("#f-assignee optgroup", (g) => g.map((x) => [x.label, [...x.children].map((o) => o.textContent)]));
const cards = (p) => p.$$eval("#d-results .d-card, #content .d-card", (c) => c.map((x) => x.textContent));
await step("Websites after entering through \"/\": the dropdown has the whole team, former employees and Unassigned", async () => {
  await admin.click('[data-nav="websites"]'); await admin.waitForSelector("#f-assignee"); await admin.waitForSelector(".d-card");
  const o = await options(admin); eq(o[0], ["Current website team", CURRENT]); eq(o[1], ["Former employees", ["Muaz Hanafee"]]); eq((await admin.$$eval("#f-assignee > option", (x) => x.map((y) => y.textContent))), ["All website assignees", "Unassigned"]);
  await admin.screenshot({ path: SHOTS + "/websites-filter.png" });
});
await step("Websites: every person filters the cards, under every status, market, view and search; options never disappear", async () => {
  const before = JSON.stringify(await options(admin));
  for (const name of CURRENT.concat("Muaz Hanafee")) for (const status of ["", "READY", "RUNNING", "PAUSE"]) for (const market of ["", "MY", "SG"]) {
    await admin.selectOption("#f-status", status); await admin.click(`[data-market-filter="${market}"]`); await admin.selectOption("#f-assignee", { label: name });
    const want = await admin.evaluate(([who, s, m]) => FH.data.getTasks().filter((t) => FH.model.websitePeople(t).some((x) => x.name === who) && (s ? t.statusKey === s : t.statusKey !== "KILL") && (!m || t.markets[m].available)).length, [name, status, market]);
    await admin.waitForTimeout(30); const got = await cards(admin), count = await admin.textContent("#d-count");
    assert(want ? new RegExp("\\b" + want + "\\b").test(count) : !got.length, `${name}/${status}/${market}: ${want} expected, shows "${count}"`); got.forEach((c) => assert(c.includes(name), `${name}: ${c.slice(0, 90)}`));
  }
  eq(JSON.stringify(await options(admin)), before, "options are stable");
  await admin.click("#f-clear"); eq(await admin.$eval("#f-assignee", (s) => s.value), ""); await admin.click('[data-view="compact"]'); await admin.selectOption("#f-assignee", { label: "Arisha" }); await admin.waitForSelector(".dir-table tbody tr"); assert((await admin.$$eval(".dir-table tbody tr", (r) => r.map((x) => x.textContent))).every((x) => x.includes("Arisha")), "table view"); await admin.click('[data-view="grid"]'); await admin.click("#f-clear");
});
await step("Websites: cards and dropdown agree even when people.js is missing; Tasks has the same filter", async () => {
  const p = await admin.context().newPage(); await p.route(/people\.js/, (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: "" })); await p.goto(url + "/websites.html"); await p.waitForSelector(".d-card"); eq((await options(p))[0][1], CURRENT); await p.close();
  await admin.goto(url + "/tasks.html"); await admin.waitForSelector("#f-assignee"); await admin.waitForSelector(".dir-table tbody tr"); eq((await options(admin))[0][1], CURRENT); await admin.selectOption("#f-assignee", { label: "Adam Iskandar" }); await admin.waitForTimeout(150);
  const rows = await admin.$$eval(".dir-table tbody tr", (r) => r.map((x) => x.textContent)); assert(rows.length && rows.every((x) => x.includes("Adam Iskandar"))); await admin.click("#f-clear");
});

/* ---------------------------------------------------------------- devices */
const inner = async (p, sel) => { const f = await (await p.waitForSelector(sel)).contentFrame(); await f.waitForSelector("#bar"); return f.evaluate(() => [innerWidth, innerHeight]); };
await step("Preview and Compare: exactly Phone, Tablet, Desktop with their real viewports, centred; old saved sizes still open", async () => {
  const ids = await admin.evaluate(() => FH.data.getTasks().filter((t) => t.statusKey === "RUNNING" && FH.eligibility.previewMarket(t, "MY") && t.markets.MY.embedPolicy === "allowed").slice(0, 2).map((t) => t.id));
  await admin.evaluate(() => FH.storage.write(FH.storage.KEYS.DEVICE, "phoneL")); await admin.goto(url + "/preview.html?id=" + ids[0]); await admin.waitForSelector("#pv-frame[src]");
  eq(await admin.$$eval("[data-pv-device]", (b) => b.map((x) => x.textContent.trim())), ["Phone", "Tablet", "Desktop"]); eq(await admin.$eval("[data-pv-device].is-active", (b) => b.getAttribute("data-pv-device")), "phone");
  for (const [k, size] of [["phone", [390, 844]], ["tablet", [768, 1024]], ["desktop", [1280, 800]]]) for (const fit of ["fit", "actual"]) {
    await admin.click(`[data-pv-device="${k}"]`); await admin.click(`[data-pv-fit="${fit}"]`); await admin.waitForTimeout(200); eq(await inner(admin, "#pv-frame"), size, `${k} ${fit}`); eq(await admin.$$eval('[data-pv-device][aria-pressed="true"]', (b) => b.length), 1);
    const g = await admin.evaluate(() => { const s = document.querySelector("#pv-stage").getBoundingClientRect(), d = document.querySelector("#pv-shell").getBoundingClientRect(); return [d.left - s.left, s.right - d.right, d.width < s.width]; }); if (g[2]) assert(Math.abs(g[0] - g[1]) <= 4, `${k} ${fit} centred: ${g}`);
    if (fit === "fit") await admin.screenshot({ path: `${SHOTS}/preview-${k}.png` });
  }
  await admin.goto(url + `/compare.html?ids=${ids.join(",")}`); await admin.waitForSelector("#cmp-frame-0[src]"); eq(await admin.$$eval("[data-cmp-device]", (b) => b.map((x) => x.textContent.trim())), ["Phone", "Tablet", "Desktop"]);
  for (const [k, size] of [["phone", [390, 844]], ["tablet", [768, 1024]], ["desktop", [1280, 800]]]) { await admin.click(`[data-cmp-device="${k}"]`); await admin.waitForTimeout(200); for (const i of [0, 1]) eq(await inner(admin, "#cmp-frame-" + i), size, `compare ${k} ${i}`); }
  await admin.click('[data-cmp-device="phone"]'); await admin.screenshot({ path: SHOTS + "/compare-phone.png" });
});

/* ---------------------------------------------------------------- messages */
await step("Messages: the only administrator sees, opens and writes in all three groups, and everything persists", async () => {
  await admin.goto(url + "/messages.html"); await admin.waitForSelector(".msg-row");
  for (const g of ["All Teams", "Marketers", "Website Team"]) {
    await admin.locator(".msg-row", { hasText: g }).first().click(); await admin.waitForFunction((x) => { const e = document.querySelector(".msg-head h3"); return e && e.textContent === x; }, g);
    await admin.fill("#msg-text", "Ujian " + g); await admin.click("#msg-send"); await admin.waitForFunction((x) => [...document.querySelectorAll(".msg-item:not(.is-sending) .msg-text")].some((e) => e.textContent === x), "Ujian " + g);
  }
  await admin.reload(); await admin.waitForSelector(".msg-row"); for (const g of ["All Teams", "Marketers", "Website Team"]) { await admin.locator(".msg-row", { hasText: g }).first().click(); await admin.waitForFunction((x) => [...document.querySelectorAll(".msg-text")].some((e) => e.textContent === x), "Ujian " + g); }
  assert(/Account not activated/.test(await admin.textContent("#msg-list")), "employees without an account are labelled"); await admin.screenshot({ path: SHOTS + "/messages.png" });
});

/* ---------------------------------------------------------------- editing */
const target = h.clickup.tasks.find((t) => /running/i.test(t.status.status));
await step("Editing switched off: the reason and the exact settings are visible; nothing can be written", async () => {
  await admin.goto(url + "/tasks.html"); await admin.waitForSelector("#tasks-write-note"); const note = await admin.textContent("#tasks-write-note"); assert(note.includes("Task editing is disabled in production settings.") && note.includes("CLICKUP_WRITE_ENABLED=1") && note.includes("CLICKUP_WRITE_ROLES=admin")); eq(await admin.locator("#new-task-btn").count(), 0);
  await admin.goto(url + "/task-details.html?id=" + target.id); await admin.waitForSelector("#td-write-note"); eq(await admin.locator("[data-inline-open]").count(), 0, "nothing offers inline editing while writes are off"); assert(await admin.locator("#td-bulk-edit").count() === 0); await admin.screenshot({ path: SHOTS + "/task-disabled.png" });
  await admin.goto(url + "/settings.html?tab=sync"); await admin.waitForSelector("#write-state"); const s = await admin.textContent("#write-state"); assert(/switched off/.test(s) && /not confirmed yet/.test(s) && /fields loaded/i.test(s), s); await admin.screenshot({ path: SHOTS + "/settings-write.png", fullPage: true }); eq(h.clickup.writeCalls().length, 0);
});
await step("Editing switched on: Create Task and Edit Details appear, a save reaches ClickUp, is read back and shown", async () => {
  h.env.CLICKUP_WRITE_ENABLED = "1"; h.env.CLICKUP_WRITE_ROLES = "admin"; await admin.goto(url + "/tasks.html"); await admin.waitForSelector("#new-task-btn"); await admin.waitForSelector('[data-qe="status"]'); eq(await admin.locator("#tasks-write-note").count(), 0);
  await admin.goto(url + "/task-details.html?id=" + target.id); await admin.waitForSelector('.td-name[data-inline-open="name"]'); await admin.click('.td-name[data-inline-open="name"]'); await admin.waitForSelector("#fh-inline-input");
  await admin.fill("#fh-inline-input", "Produk Diedit 262"); await admin.press("#fh-inline-input", "Enter");
  await admin.waitForFunction(() => /Produk Diedit 262/.test((document.querySelector(".page-title") || {}).textContent || "") && !document.querySelector("#fh-inline-input"), null, { timeout: 15000 }); eq(target.name, "Produk Diedit 262"); assert(h.clickup.writeCalls().length > 0);
  await admin.goto(url + "/settings.html?tab=sync"); await admin.waitForSelector("#write-state"); assert(/accepted a write/.test(await admin.textContent("#write-state")));
});

/* ---------------------------------------------------------------- rendered hero selection */
const art = async (w, hh, hue) => { const p = await browser.newPage(); const b = await p.evaluate(async ([a, c, d]) => { const k = document.createElement("canvas"); k.width = a; k.height = c; const x = k.getContext("2d"); for (let i = 0; i < 24; i += 1) { x.fillStyle = `hsl(${d + i * 9},70%,${30 + (i % 7) * 8}%)`; x.fillRect((i % 6) * a / 6, Math.floor(i / 6) * c / 4, a / 6, c / 4); } x.fillStyle = "#fff"; x.font = "40px sans-serif"; x.fillText(d, 20, 60); return k.toDataURL("image/png").split(",")[1]; }, [w, hh, hue]); await p.close(); return Buffer.from(b, "base64"); };
const FILES = { "square.png": await art(900, 900, 10), "portrait.png": await art(800, 1200, 50), "landscape.png": await art(1600, 900, 90), "tall.png": await art(600, 2600, 130), "wide.png": await art(1600, 520, 170), "hero.jpg": await art(1000, 1000, 210), "icon.png": await art(64, 64, 250), "notice.png": await art(700, 700, 290), "scenery.png": await art(1200, 2400, 330), "phone.png": await art(780, 1000, 20), "desktop.png": await art(1800, 800, 70) };
const later = `<div style="height:900px">teks</div><img src="/hero.jpg" alt="hero" style="width:100%">`, body = (html) => `<!doctype html><meta name="viewport" content="width=device-width"><title>Produk</title><style>body{margin:0}img{max-width:100%}</style>${html}`;
const P = (f, css) => `<h1>Tajuk produk</h1><img src="/${f}" style="width:88%;${css || ""}">${later}`;
const PAGES = {
  square: [P("square.png"), "square.png"], portrait: [P("portrait.png"), "portrait.png"], landscape: [P("landscape.png"), "landscape.png"], tall: [P("tall.png"), "tall.png"], wide: [P("wide.png"), "wide.png"],
  popups: [`<header style="height:60px"><img src="/icon.png" width="40"></header><div style="position:fixed;top:10px;left:10px;right:10px;z-index:99"><img src="/notice.png" style="width:90%"></div><div class="promo-popup" style="position:absolute;top:0;left:0;width:100%;z-index:60"><img src="/notice.png" style="width:100%"></div><div style="height:90px"></div>${P("portrait.png")}`, "portrait.png"],
  hidden: [`<img src="/notice.png" style="display:none"><div style="visibility:hidden;height:300px"><img src="/notice.png" style="width:300px"></div>${P("square.png")}`, "square.png"],
  scenery: [`<div style="position:relative;min-height:900px"><img src="/scenery.png" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover"><div style="position:relative;padding:30px">${P("square.png")}</div></div>`, "square.png"],
  background: [`<style>.top{height:520px;background:url(/portrait.png) center/cover no-repeat}</style><div class="top"><a>Beli</a></div>${later}`, "portrait.png"],
  responsive: [`<picture><source media="(max-width:767px)" srcset="/phone.png"><img src="/desktop.png" style="width:100%"></picture>${later}`, "phone.png"],
  lazy: [`<h1>Produk</h1><img data-src="/landscape.png" style="width:90%;min-height:180px">${later}<script>new IntersectionObserver(function(e,o){e.forEach(function(x){if(x.isIntersecting){x.target.src=x.target.dataset.src;o.disconnect()}})}).observe(document.querySelector("[data-src]"))</script>`, "landscape.png"],
  javascript: [`<div id="app"></div><script>setTimeout(function(){document.getElementById("app").innerHTML='${P("portrait.png").replace(/'/g, "\\'")}'},700)</script>`, "portrait.png"],
  frame: [`<iframe srcdoc="${P("square.png").replace(/"/g, "&quot;")}" style="border:0;width:100%;height:2400px"></iframe>`, "square.png"]
};
const serve = async (ctx) => ctx.route(/^https:\/\/uji\.test\//, (r) => { const name = new URL(r.request().url()).pathname.slice(1); if (FILES[name]) return r.fulfill({ status: 200, contentType: "image/png", body: FILES[name] }); return PAGES[name] ? r.fulfill({ status: 200, contentType: "text/html", body: body(PAGES[name][0]) }) : r.fulfill({ status: 404, body: "" }); });
await step(`Rendered pages: the first principal artwork is found in all ${Object.keys(PAGES).length} layouts and the original bytes are kept`, async () => {
  for (const [name, [, want]] of Object.entries(PAGES)) { const r = await inspectWebsite(browser, "https://uji.test/" + name, { prepare: serve, allowTestHosts: true, capture: true, settleMs: 2500 }); assert(r.ok, name + ": " + r.error); eq(r.pick.url.split("/").pop(), want, name); eq(createHash("sha256").update(r.bytes).digest("hex"), createHash("sha256").update(FILES[want]).digest("hex"), name + " original"); eq(r.method, "browser-render"); }
});
await step("Rendered pages: a broken opening image, an expired domain and a canvas are never reported as a genuine original", async () => {
  PAGES.broken = [`<h1>x</h1><img src="/tiada.png" style="width:90%;height:300px"><div style="height:400px"></div><img src="/square.png" style="width:90%">`]; PAGES.parked = ["<h1>Your domain is expired</h1><img src='/square.png' style='width:90%'>"]; PAGES.canvas = [`<canvas width="360" height="360" style="width:360px;height:360px"></canvas><script>document.querySelector("canvas").getContext("2d").fillRect(0,0,300,200)</script>`];
  const go = (p) => inspectWebsite(browser, "https://uji.test/" + p, { prepare: serve, allowTestHosts: true, capture: true, screenshotFallback: true, settleMs: 1500 });
  const b = await go("broken"); assert(b.review && b.notes.includes("first-image-broken")); eq((await go("parked")).error, "DOMAIN_EXPIRED_PAGE"); const c = await go("canvas"); eq(c.method, "browser-screenshot"); assert(c.review);
});

/* ---------------------------------------------------------------- recovery utility, end to end */
await step("Recovery utility: dry run writes nothing; --apply recovers, verifies the served bytes, replaces a wrong image and resumes", async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "hero-")), home = process.env.HOME; process.env.HOME = work;
  const jar = (await fetch(`${url}/__harness/login?email=admin@plnt.test`, { redirect: "manual" })).headers.get("set-cookie"); process.env.FLIPHUB_ACCESS_TOKEN = jar.match(/CF_Authorization=([^;]+)/)[1];
  const list = (await (await fetch(url + "/api/fh/private/snapshot", { headers: { Cookie: jar.split(";")[0] } })).json()); const ready = (list.view.items || list.view.tasks).filter((t) => /^ready$/i.test(t.status) && t.markets.MY && t.markets.MY.url && /(kedaisini|grabsini|ordersini)/.test(t.markets.MY.url)).slice(0, 3).map((t) => t.id);
  const heroes = (ctx) => ctx.route(/^https:\/\/[^/]*(kedaisini|grabsini|ordersini|orderjom)\.[a-z]+\//, (r) => { const f = new URL(r.request().url()).pathname.slice(1); return FILES[f] ? r.fulfill({ status: 200, contentType: "image/png", body: FILES[f] }) : r.fulfill({ status: 200, contentType: "text/html", body: body(P("portrait.png")) }); });
  const logs = [], log = console.log; const run = async (...a) => { console.log = (x) => logs.push(x); try { return await recover(["--site", url, "--work", work, "--ids", ready.join(","), ...a], { prepare: heroes }); } finally { console.log = log; } };
  const keys = () => h.bucket.keys("products/").length + h.bucket.keys("heroes/").length, before = keys();
  await run(); eq(keys(), before, "dry run"); assert(logs.join("\n").includes("Genuine images found (not written): 3"), logs.join("\n"));
  logs.length = 0; eq(await run("--apply", "--yes"), 0, logs.join("\n")); assert(logs.join("\n").includes("Recovered genuine images: 3"), logs.join("\n"));
  const index = JSON.parse(h.bucket.textOf("state/hero-index.json")).entries; for (const id of ready) { const e = index[id + "::MY"]; eq(e.me, "browser-render"); const served = Buffer.from(await (await fetch(`${url}/api/fh/private/assets/${id}/my/hero`, { headers: { Cookie: jar.split(";")[0] } })).arrayBuffer()); eq(Buffer.compare(served, FILES["portrait.png"]), 0, "served original"); }
  await h.settle();
  // The stored picture becomes wrong: the audit finds and replaces exactly that one.
  const e = index[ready[0] + "::MY"]; await h.bucket.put(e.k || `heroes/${ready[0]}/MY/original.png`, FILES["hero.jpg"]); logs.length = 0; await run("--only", "incorrect", "--apply", "--yes", "--restart"); const out = logs.join("\n"); assert(/Already correct: 2/.test(out) && /(Replaced wrong images|Recovered genuine images): 1/.test(out), out);
  logs.length = 0; await run("--only", "incorrect", "--apply", "--yes"); assert(/0 to process, 3 finished/.test(logs.join("\n")), logs.join("\n")); process.env.HOME = home; fs.rmSync(work, { recursive: true, force: true });
});
await step("No JavaScript errors in the employee application", async () => eq(errors, []));
await browser.close(); console.log(`\n${results.filter(Boolean).length} / ${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);
