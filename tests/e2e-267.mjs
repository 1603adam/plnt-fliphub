// PLNT FlipHub 2.6.7 — REAL Chromium: request priority in list, table and board; instant in-place editing under slow requests;
// an open task that follows changes made in ClickUp. "External" changes are made in the mocked ClickUp API itself, never in the
// browser. Nothing contacts production.   Run: cd tests && npm ci && npx playwright install chromium && npm run test:browser:267
import fs from "node:fs";
import { chromium } from "playwright";
import { startServer } from "./server.mjs";
import { WEB_TEAM } from "./mocks.mjs";

const P = (f) => new URL(f, import.meta.url).pathname, SHOTS = process.env.E2E_SHOTS || "/tmp/shots267"; fs.mkdirSync(SHOTS, { recursive: true });
const results = [], errors = [], timings = {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (ok, m) => { if (!ok) throw new Error(m || "assertion failed"); }, eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m || "values differ"}:\n      got  ${JSON.stringify(a)}\n      want ${JSON.stringify(b)}`);
const until = async (fn, m, ms = 9000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error("not within " + ms + " ms: " + m); await sleep(40); } };
const ROLES = { "admin@plnt.test": { role: "admin", name: "Amir Admin" }, "helmi@plnt.test": { role: "marketer", name: "Helmi", marketerKey: "helmi" } };
const { harness: h, url } = await startServer({ worker: P("../integration/worker.js"), frontend: P("../frontend"), port: 0, count: 120, env: { FLIPHUB_PLAN: "paid", CLICKUP_WRITE_ENABLED: "1", CLICKUP_WRITE_ROLES: "admin", CLICKUP_CREATE_ROLES: "admin,marketer", VERIFY_BATCH: "400", HERO_BATCH: "0", TICK_FETCH_BUDGET: "4000", LIVE_READS_PER_MINUTE: "600", FLIPHUB_EMPLOYEE_ROLES: JSON.stringify(ROLES) } });
const cu = h.clickup; cu.rateLimitPerMinute = 1e6;
const WEB = "09af1db2-8f93-4e6a-9d1a-475327449ae2", web = (t) => t.custom_fields.find((f) => f.id === WEB).value || [], text = (t, n) => t.custom_fields.find((f) => f.name === n).value;
const REQ = () => cu.tasks.filter((t) => t.status.status === "REQUEST");
{ const A = WEB_TEAM[0], combos = [[{ id: "1", priority: "urgent" }, []], [{ id: "2", priority: "high" }, []], [{ id: "1" }, [A, WEB_TEAM[1]]], ["high", [A]], [{ id: "3" }, []], [null, [A]], [{ priority: "urgent" }, undefined], [1, []], ["1", []], [null, undefined], [{ id: "4" }, [WEB_TEAM[2]]]];
  cu.tasks.filter((t) => t.status.status !== "READY").slice(20, 48).forEach((t) => cu.touch(t, { status: { status: "REQUEST", color: "#9333ea", type: "open" } }));
  REQ().forEach((t, i) => { const [pr, w] = combos[i % combos.length]; t.priority = pr; cu.setField(t, "websiteAssignee", w); }); cu.touch(cu.tasks.find((t) => t.status.status === "READY"), { priority: { id: "1" } }); }
for (let i = 0; i < 4; i += 1) await h.cron();
// The expected order, derived independently from the raw ClickUp objects.
const num = (p) => (p && typeof p === "object" ? Number(p.id) || { urgent: 1, high: 2 }[p.priority] || 9 : { high: 2 }[p] || Number(p) || 9);
const tier = (t) => { const p = num(t.priority), open = !web(t).length; return p === 1 ? (open ? 1 : 3) : p === 2 ? (open ? 2 : 4) : open ? 5 : 6; };
const expected = () => REQ().sort((a, b) => tier(a) - tier(b) || a.date_created - b.date_created || (a.id < b.id ? -1 : 1)).map((t) => t.id), openUrgent = () => REQ().filter((t) => tier(t) === 1).map((t) => t.id).sort();

const browser = await chromium.launch({ args: ["--no-sandbox"] });
async function step(name, fn) {
  let ctx = null;
  try { await fn((c) => { ctx = c; }); results.push(true); console.log("PASS  " + name); }
  catch (e) { results.push(false); console.log("FAIL  " + name + "\n      " + String((e && e.stack) || e).split("\n").slice(0, 6).join("\n      ")); if (ctx) for (const p of ctx.pages()) await p.screenshot({ path: `${SHOTS}/FAIL-${results.length}.png` }).catch(() => {}); }
  if (ctx) await ctx.close().catch(() => {});
}
async function person(keep, email = "admin@plnt.test", opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } }); keep(ctx);
  await ctx.addInitScript((o) => { try { localStorage.setItem("fliphub.lang", "en"); } catch (e) {} window.FLIPHUB_CONFIG = { liveTaskMs: o.every || 1200 }; }, opts);
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(name0 + ": " + String(e))); const name0 = email; p.on("dialog", (d) => d.accept().catch(() => {}));
  p.writes = []; p.lives = []; p.navs = 0; p.on("request", (r) => { if (/task\/update$/.test(r.url())) p.writes.push(JSON.parse(r.postData()).changes); if (/task\/live/.test(r.url())) p.lives.push(new URL(r.url()).searchParams.get("id")); if (r.isNavigationRequest()) p.navs += 1; });
  await p.goto(`${url}/__harness/login?email=${email}&next=/tasks.html`); await p.waitForSelector(".fh-row", { timeout: 30000 }); await sleep(opts.settle || 700); return p;
}
const nav = async (p, st) => { await p.locator(`[data-fh-status-nav="${st}"]`).click(); await sleep(120); };
const listIds = (p) => p.locator(".fh-row").evaluateAll((l) => l.map((x) => x.getAttribute("data-fh-row")));
const field = (p, k) => p.locator(`.tw-modal .td-field[data-key="${k}"]`).first();
const openTask = async (p, id) => { await p.evaluate((i) => window.FH.taskModal.open(i), id); await p.waitForSelector(`.tw-modal .td-field.is-writable[data-key="sku"]`); };
const startEdit = async (p, k) => { await field(p, k).click(); await p.waitForSelector(`.td-inline-form[data-form="${k}"]`); };
const all = async (p) => { if (!(await field(p, "remarks").count())) await p.locator("#td-show-all").click(); };
const urgentN = (p) => p.locator("#fh-urgent .fh-urgent-n").innerText().then(Number);
const task = (fn, n = 0) => cu.tasks.filter(fn)[n];

await step("Request order, highlight, labels, count and filter agree with ClickUp in the list, the table and the board", async (keep) => {
  const p = await person(keep); await nav(p, "REQUEST");
  const want = expected(), hot = openUrgent(); assert(hot.length >= 2 && hot.length < want.length, "the fixture mixes tiers"); assert(new Set(REQ().map(tier)).size === 6, "all six tiers are present");
  eq(await listIds(p), want, "list"); eq((await p.locator(".fh-row.is-urgent-open").evaluateAll((l) => l.map((x) => x.getAttribute("data-fh-row")))).sort(), hot, "list highlight");
  const first = p.locator(".fh-row").first(); assert(/Urgent/.test(await first.innerText()) && (await first.locator(".fh-unassigned").count()) === 1 && (await first.locator(".fh-badge").count()) === 1, "urgency, missing assignee and status are separate labels");
  eq(await urgentN(p), hot.length, "count"); await p.screenshot({ path: `${SHOTS}/1-request-list.png` });
  await p.selectOption("#fh-f-sort", "name"); await sleep(150); const names = await p.locator(".fh-row-name strong").allInnerTexts(); eq(names, [...names].sort((a, b) => a.localeCompare(b)), "an explicit sort is respected"); eq(await p.locator(".fh-row.is-urgent-open").count(), hot.length, "urgency stays visible"); await p.selectOption("#fh-f-sort", "priority");
  await p.fill("#fh-q", cu.tasks.find((t) => t.id === hot[0]).name); await sleep(350); assert((await listIds(p)).includes(hot[0]), "search still finds it"); await p.fill("#fh-q", ""); await sleep(300);
  await p.locator("#fh-urgent").click(); await sleep(150); eq((await listIds(p)).sort(), hot, "filter"); 
  await p.locator('[data-fh-view="table"]').click(); await p.waitForSelector(".dir-tasks tbody tr"); eq((await p.locator(".dir-tasks tbody tr").evaluateAll((l) => l.map((x) => x.getAttribute("data-id")))).sort(), hot, "the same filter in the table"); await p.locator("#fh-urgent").click(); await sleep(150);
  await p.selectOption("#f-status", "REQUEST").catch(async () => { await p.locator("#f-adv").click(); await p.selectOption("#f-status", "REQUEST"); }); await sleep(200); eq(await p.locator(".dir-tasks tbody tr").evaluateAll((l) => l.map((x) => x.getAttribute("data-id"))), want.slice(0, 50), "table"); eq(await p.locator(".dir-tasks tr.is-urgent-open").count(), hot.length, "table highlight"); await p.screenshot({ path: `${SHOTS}/2-request-table.png` });
  await p.locator('[data-fh-view="board"]').click(); await p.waitForSelector('[data-fh-lane="REQUEST"] .fh-card'); const lane = await p.locator('[data-fh-lane="REQUEST"] .fh-card').evaluateAll((l) => l.map((x) => x.getAttribute("data-fh-card"))); eq(lane, want.slice(0, lane.length), "board"); await p.screenshot({ path: `${SHOTS}/3-request-board.png` });
  await p.selectOption("#fh-board-group", "marketer"); await sleep(200);
  for (const ids of await p.locator(".fh-lane").evaluateAll((l) => l.map((x) => [...x.querySelectorAll(".fh-card")].map((c) => c.getAttribute("data-fh-card"))))) { const r = ids.filter((i) => want.includes(i)); eq(r, want.filter((i) => r.includes(i)), "each marketer lane"); const top = ids.findIndex((i) => !hot.includes(i)); assert(ids.slice(top < 0 ? ids.length : top).every((i) => !hot.includes(i)), "urgent and unassigned first in the lane"); }
  eq(await urgentN(p), hot.length, "the overall count stays available");
});
await step("Other statuses keep their order; an urgent READY task is not presented as an urgent request", async (keep) => {
  const p = await person(keep); await nav(p, "READY"); const want = cu.tasks.filter((t) => t.status.status === "READY").sort((a, b) => b.date_updated - a.date_updated).map((t) => t.id);
  eq(await listIds(p), want); eq(await p.locator(".fh-row.is-urgent-open").count(), 0);
});
await step("Urgent and Unassigned labels reach 4.5:1 contrast in all 8 themes, light and dark", async (keep) => {
  const p = await person(keep); await nav(p, "REQUEST"); await p.addStyleTag({ content: "*{transition:none!important}" });
  const low = await p.evaluate(() => { const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true }), px = (...cs) => { cv.clearRect(0, 0, 1, 1); cs.forEach((c) => { cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); }); return [...cv.getImageData(0, 0, 1, 1).data].slice(0, 3); }, L = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }, out = [];
    for (const th of ["botanical", "mint", "ocean", "navy", "purple", "rose", "amber", "graphite"]) for (const m of ["light", "dark"]) { const r = document.documentElement; r.setAttribute("data-theme", th); r.setAttribute("data-color-mode", m); const row = document.querySelector(".fh-row.is-urgent-open"), rb = getComputedStyle(row).backgroundColor;
      for (const s of [".fh-prio-1", ".fh-unassigned", ".fh-row-name strong"]) { const e = row.querySelector(s), c = getComputedStyle(e), bg = px("#fff", rb, c.backgroundColor), fg = px(c.color), a = L(fg), b = L(bg), k = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); if (k < 4.5) out.push([th, m, s, k.toFixed(2)]); } } return out; });
  eq(low, []); await p.evaluate(() => { document.documentElement.setAttribute("data-theme", "botanical"); document.documentElement.setAttribute("data-color-mode", "dark"); }); await p.screenshot({ path: `${SHOTS}/4-request-dark.png` });
});

await step("Cached fields open at once while every request takes 2.5 s; the picker is anchored to its field", async (keep) => {
  const p = await person(keep), ctx = p.context(), t = task((x) => x.status.status === "READY"); let optionCalls = 0;
  await ctx.route(/\/private\/(task\?|task\/live|task\/comments|activity|snapshot)/, async (r) => { await sleep(2500); await r.continue().catch(() => {}); }); await ctx.route(/task\/options/, async (r) => { optionCalls += 1; await sleep(2500); await r.continue().catch(() => {}); });
  const m = await p.evaluate(async (id) => { const wait = (f) => new Promise((ok, no) => { const a = performance.now(); (function g() { const v = f(); if (v) return ok(v); if (performance.now() - a > 8000) return no(new Error("timeout")); setTimeout(g, 2); })(); }), $ = (s) => document.querySelector(s), out = {}; let a = performance.now();
    FH.taskModal.open(id); await wait(() => $(".tw-modal .td-field")); out.content = performance.now() - a; await wait(() => $('.tw-modal .td-field.is-writable[data-key="sku"]')); out.editable = performance.now() - a;
    a = performance.now(); $('.tw-modal .td-field[data-key="sku"]').click(); await wait(() => $('.td-inline-form[data-form="sku"]')); out.field = performance.now() - a; a = performance.now(); $('.tw-modal .td-field[data-key="priority"]').click(); await wait(() => $('.td-field[data-key="priority"] .fhsel')); out.picker = performance.now() - a; return out; }, t.id);
  Object.keys(m).forEach((k) => { m[k] = Math.round(m[k]); }); timings.slow2500 = m; assert(m.editable < 200 && m.field < 200 && m.picker < 200, JSON.stringify(m)); eq(optionCalls, 0, "no options request before the click");
  const box = await p.locator(".fhsel").boundingBox(), f = await field(p, "priority").boundingBox(); assert(Math.abs(box.x - f.x) < 60 && (Math.abs(box.y - (f.y + f.height)) < 40 || Math.abs(box.y + box.height - f.y) < 40), "next to the field"); await p.screenshot({ path: `${SHOTS}/5-inline-picker.png` });
  await sleep(3000); eq(await p.locator('.td-field[data-key="priority"] .fhsel').count(), 1, "the answers that arrive later leave the picker open");
});
await step("Confirmed save with 1.5 s and 3 s of network time shows Saving, then Saved", async (keep) => {
  const p = await person(keep); let ms = 1500; await p.context().route(/task\/update/, async (r) => { await sleep(ms); await r.continue(); }); await openTask(p, task((x) => x.status.status === "READY", 1).id);
  for (const [n, v] of [[1500, "2"], [3000, "3"]]) { ms = n; await field(p, "priority").click(); const a = Date.now(); await p.locator(`.fhsel [data-fhsel-value="${v}"]`).click(); await p.waitForSelector('.td-field[data-key="priority"] .is-saving'); eq(await p.locator('.td-field[data-key="priority"] .is-saved').count(), 0, "not claimed early"); await p.waitForSelector('.td-field[data-key="priority"] .is-saved'); timings["save_network_" + n] = Date.now() - a; await sleep(300); }
});
await step("Multiline typing: one save per pause, Enter is a newline, focus and caret stay through the save and a live read", async (keep) => {
  const p = await person(keep), t = task((x) => x.status.status === "READY", 2); await openTask(p, t.id); await all(p); await startEdit(p, "remarks");
  const ed = p.locator("#fh-inline-input"); await ed.fill(""); await ed.pressSequentially("first line", { delay: 25 }); await ed.press("Enter"); await ed.pressSequentially("second", { delay: 25 }); await ed.evaluate((e) => { e.setSelectionRange(3, 3); e.dataset.same = "1"; }); eq(p.writes.length, 0, "nothing per keystroke");
  await until(() => text(t, "Total Variant / Remarks") === "first line\nsecond", "ClickUp has it"); await sleep(2800); eq(p.writes.length, 1, "one request"); eq(await ed.evaluate((e) => [document.activeElement === e, e.selectionStart, e.dataset.same]), [true, 3, "1"], "same control, same caret");
  await ed.press("End"); await ed.pressSequentially("!"); await until(() => text(t, "Total Variant / Remarks") === "first line!\nsecond", "the next edit follows without reopening"); eq(p.writes.length, 2);
  await ed.evaluate((e) => { e.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); e.value += "に"; e.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true })); }); await sleep(1300); eq(p.writes.length, 2, "an open IME composition is not saved"); await ed.evaluate((e) => e.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }))); await until(() => p.writes.length === 3, "saved when finished");
  await sleep(600); await ed.press("End"); await ed.pressSequentially("zzz"); await ed.press("Escape"); await sleep(1200); eq(p.writes.length, 3, "Escape drops the draft only"); assert(!/zzz/.test(text(t, "Total Variant / Remarks")));
});
await step("A failed save keeps the draft, Retry sends exactly it, other fields are not blocked; clearing a value is sent", async (keep) => {
  const p = await person(keep), t = task((x) => x.status.status === "READY", 3); let fail = true; await p.context().route(/task\/update/, async (r) => (fail && /sku/.test(r.request().postData()) ? r.fulfill({ status: 502, contentType: "application/json", body: '{"code":"UPSTREAM_ERROR","error":"ClickUp is unavailable"}' }) : r.continue()));
  await openTask(p, t.id); await startEdit(p, "sku"); await p.fill("#fh-inline-input", "KEEP-ME"); await p.waitForSelector('[data-inline-retry="sku"]'); await sleep(1600); eq(await p.inputValue("#fh-inline-input"), "KEEP-ME", "still there after live reads");
  await field(p, "priority").click(); await p.locator('.fhsel [data-fhsel-value="1"]').click(); await until(() => num(t.priority) === 1, "another field saves"); fail = false; await p.locator('[data-inline-retry="sku"]').first().click(); await until(() => text(t, "SKU") === "KEEP-ME", "retry");
  await sleep(400); await field(p, "priority").click(); await p.locator('.fhsel [data-fhsel-value=""]').click(); await until(() => t.priority === null || t.priority === undefined, "no priority reaches ClickUp"); eq(p.writes.at(-1), { priority: null });
});

await step("A change made in ClickUp appears in the open task without reload; list, highlight and counts follow; the task stays open", async (keep) => {
  const p = await person(keep); await nav(p, "REQUEST"); const id = openUrgent()[0], t = cu.tasks.find((x) => x.id === id), navs = p.navs, before = await urgentN(p); await openTask(p, id); await all(p); await until(() => p.locator('#td-live[data-state="ok"]').count(), "first live read"); await p.screenshot({ path: `${SHOTS}/6-live-before.png` });
  const a = Date.now(); cu.setField(t, "remarks", "Edited in ClickUp, not here"); await p.waitForSelector("text=Edited in ClickUp, not here"); timings.external_change_visible_poll1200 = Date.now() - a;
  cu.setField(t, "websiteAssignee", [WEB_TEAM[0]]); await until(async () => /Aina/.test(await field(p, "website_assignee").innerText()), "assignee"); await until(async () => (await urgentN(p)) === before - 1, "count"); eq(await p.locator(`[data-fh-row="${id}"].is-urgent-open`).count(), 0, "highlight is gone"); eq(await listIds(p), expected(), "ranking");
  cu.touch(t, { status: { status: "IN PLANNING", color: "#64748b", type: "custom" }, priority: { id: "3", priority: "normal" } }); await until(async () => /planning/i.test(await p.locator(".status-pick").first().innerText()) && /Normal/.test(await field(p, "priority").innerText()), "status and priority"); await until(async () => !(await listIds(p)).includes(id), "the row left the Request list"); eq(await p.locator(".tw-modal").count(), 1, "the task is still open"); eq(p.navs, navs, "no page load"); await p.screenshot({ path: `${SHOTS}/7-live-after.png` });
  const r = openUrgent()[0], u = cu.tasks.find((x) => x.id === r); await p.evaluate(() => FH.taskModal.close(true)); cu.setField(u, "websiteAssignee", [WEB_TEAM[1]]); await openTask(p, r); await until(async () => !(await p.locator(`[data-fh-row="${r}"].is-urgent-open`).count()), "live value"); await p.evaluate(() => FH.data.loadSnapshot(true)); await sleep(300); eq(await p.locator(`[data-fh-row="${r}"].is-urgent-open`).count(), 0, "an older snapshot does not bring the old value back");
});
await step("FlipHub autosave reaches ClickUp; its answer updates the task, the row and the count", async (keep) => {
  const p = await person(keep); await nav(p, "REQUEST"); const id = openUrgent()[0], t = cu.tasks.find((x) => x.id === id), n = await urgentN(p); await openTask(p, id); await field(p, "website_assignee").click(); await p.locator(`.fhsel [data-fhsel-value="${WEB_TEAM[0].id}"]`).click();
  await until(() => web(t).some((u) => u.id === WEB_TEAM[0].id), "ClickUp"); await until(async () => (await urgentN(p)) === n - 1 && !(await p.locator(`[data-fh-row="${id}"].is-urgent-open`).count()), "list"); eq(await p.locator(".fhsel").count(), 1, "multi-select stays open"); eq(await p.locator(".tw-modal").count(), 1);
});
await step("While typing: other fields update, a real conflict shows both values, an already applied value is simply saved", async (keep) => {
  const p = await person(keep), t = task((x) => x.status.status === "READY", 4); await openTask(p, t.id); await all(p); await until(() => p.locator('#td-live[data-state="ok"]').count(), "live"); await startEdit(p, "sku"); const type = async (v) => { await p.locator("#fh-inline-input").fill(v); };
  const draft = setInterval(() => p.evaluate(() => { const e = document.querySelector("#fh-inline-input"); if (e) { e.value += "x"; e.dispatchEvent(new InputEvent("input", { bubbles: true })); } }).catch(() => {}), 300);
  cu.setField(t, "remarks", "Other field"); await p.waitForSelector("text=Other field"); eq(await p.evaluate(() => document.activeElement.id), "fh-inline-input", "typing goes on"); eq(p.writes.length, 0, "no save between keystrokes");
  cu.setField(t, "sku", "THEIRS"); await p.waitForSelector('[data-conflict="sku"]'); clearInterval(draft); await sleep(900); eq(p.writes.length, 0, "nothing overwritten"); eq(text(t, "SKU"), "THEIRS"); eq(await p.locator("[data-conf-remote]").innerText(), "THEIRS"); assert(/x$/.test(await p.locator("[data-conf-mine]").innerText())); await p.screenshot({ path: `${SHOTS}/8-conflict.png` });
  await type("MINE"); await p.locator('[data-conf-keep="sku"]').click(); await until(() => text(t, "SKU") === "MINE", "keep mine"); await sleep(500); if (!(await p.locator("#fh-inline-input").count())) await startEdit(p, "sku");
  await type("SAME"); cu.setField(t, "sku", "SAME"); await sleep(2600); eq(await p.locator('[data-conflict="sku"]').count(), 0, "the same value is no conflict"); 
  if (!(await p.locator("#fh-inline-input").count())) await startEdit(p, "sku"); await type("MINE2"); cu.setField(t, "sku", "THEIRS2"); await p.waitForSelector('[data-conflict="sku"]'); const w = p.writes.length; await p.locator('[data-inline-reload="sku"]').click(); await until(async () => /THEIRS2/.test(await field(p, "sku").innerText()), "use ClickUp"); await sleep(900); eq(text(t, "SKU"), "THEIRS2"); assert(p.writes.length <= w, "nothing was sent");
});
await step("Live reads stop on close, switch and hidden tab, never overlap, and a late answer never reaches another task", async (keep) => {
  const p = await person(keep), [a, b] = [task((x) => x.status.status === "READY", 5), task((x) => x.status.status === "READY", 6)]; let busy = 0, most = 0; await p.context().route(/task\/live/, async (r) => { busy += 1; most = Math.max(most, busy); if (r.request().url().includes(a.id)) await sleep(1500); await r.continue().catch(() => {}); busy -= 1; });
  cu.setField(a, "remarks", "ONLY-A"); await openTask(p, a.id); await sleep(200); await openTask(p, b.id); await sleep(2600); assert(!/ONLY-A/.test(await p.locator(".tw-modal").innerText()), "task B is not mixed up"); assert((await p.locator(".tw-modal").innerText()).includes(b.name)); eq([...new Set(p.lives.slice(1))], [b.id], "only B is read after the switch"); assert(most <= 2, "one read per open task");
  const vis = (v) => p.evaluate((x) => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => x }); document.dispatchEvent(new Event("visibilitychange")); }, v); await vis("hidden"); let n = p.lives.length; await sleep(2600); eq(p.lives.length, n, "hidden: no reads"); cu.setField(b, "remarks", "BACK"); await vis("visible"); const t0 = Date.now(); await p.waitForSelector("text=BACK"); timings.visible_again = Date.now() - t0; assert(Date.now() - t0 < 900, "read at once when visible again");
  await p.evaluate(() => FH.taskModal.close(true)); await sleep(200); n = p.lives.length; await sleep(2600); eq(p.lives.length, n, "closed: no reads");
});
await step("Rate limit: says Reconnecting, waits as asked, keeps the last values and recovers by itself", async (keep) => {
  const p = await person(keep), t = task((x) => x.status.status === "READY", 7); await openTask(p, t.id); await until(() => p.locator('#td-live[data-state="ok"]').count(), "live"); let on = true; await p.context().route(/task\/live/, (r) => (on ? r.fulfill({ status: 429, headers: { "Retry-After": "3" }, contentType: "application/json", body: '{"code":"RATE_LIMITED","retryAfterMs":3000}' }) : r.continue()));
  await p.waitForSelector('#td-live[data-state="retry"]'); assert(/Reconnecting/.test(await p.locator("#td-live").innerText())); const n = p.lives.length; await sleep(2000); eq(p.lives.length, n, "no request before Retry-After"); assert((await field(p, "sku").innerText()).length > 3, "values stay"); on = false; cu.setField(t, "sku", "RECOVERED"); await until(async () => /RECOVERED/.test(await field(p, "sku").innerText()), "recovers"); eq(await p.locator("#td-live").getAttribute("data-state"), "ok");
});
await step("Permissions: a marketer without write access reads live values, cannot edit, and may still create", async (keep) => {
  const p = await person(keep, "helmi@plnt.test"), id = (await listIds(p))[0], t = cu.tasks.find((x) => x.id === id); await p.evaluate((i) => FH.taskModal.open(i), id); await p.waitForSelector(".tw-modal .td-field"); cu.setField(t, "sku", "SEEN-LIVE"); await until(async () => /SEEN-LIVE/.test(await field(p, "sku").innerText()), "live"); eq(await p.locator(".td-field.is-writable").count(), 0); await field(p, "sku").click(); eq(await p.locator("#fh-inline-input").count(), 0);
  const r = await p.evaluate((i) => FH.data.updateTask({ taskId: i, changes: { sku: "X" }, baseValues: {}, inline: true }).then(() => 200, (e) => e.status), id); eq(r, 403, "the server refuses"); eq(await p.locator("#fh-create-task").count(), 1, "Create Task is offered as configured");
});
await step("No JavaScript error during the whole run", async () => eq(errors, []));
await browser.close();
console.log(`\n${results.filter(Boolean).length} / ${results.length} 2.6.7 browser scenarios passed\nTimings (ms): ${JSON.stringify(timings)}`);
process.exit(results.every(Boolean) ? 0 : 1);
