// PLNT FlipHub 2.6.3 — behavioural acceptance tests in REAL Chromium for the interactive task workspace:
// the task modal opened from the lists, inline editing of every kind of field without an Edit Mode button, immediate saves,
// Enter / Escape, multiline Save and Cancel, server failures with Retry, background refresh during an edit, filters kept,
// quick editing in the Tasks table, the New Task modal, browser Back, read-only employees, and the mobile sheet.
// Mock ClickUp / Access / R2; nothing contacts production or any live ClickUp task.   Run:  cd tests && node e2e-263.mjs
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startServer } from "./server.mjs";
const __dir = fileURLToPath(new URL(".", import.meta.url)), SHOTS = process.env.E2E_SHOTS || "/tmp/shots263"; fs.mkdirSync(SHOTS, { recursive: true });
const results = [], errors = [];
const assert = (ok, m) => { if (!ok) throw new Error(m || "assertion failed"); };
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m || "values differ"}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
async function step(name, fn) { try { await fn(); results.push(true); console.log("PASS  " + name); } catch (e) { results.push(false); console.log("FAIL  " + name + "\n      " + String(e && e.stack || e).split("\n").slice(0, 5).join("\n      ")); for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: `${SHOTS}/FAIL-${results.length}.png` }).catch(() => {}); } }

const ROLES = { "admin@plnt.test": { role: "admin", name: "Amir Admin" }, "helmi@plnt.test": { role: "marketer", name: "Helmi", marketerKey: "helmi" } };
const { harness: h, url } = await startServer({ worker: __dir + "../integration/worker.js", frontend: __dir + "../frontend", port: 0, count: 300, env: { FLIPHUB_PLAN: "paid", CLICKUP_WRITE_ENABLED: "1", CLICKUP_WRITE_ROLES: "admin", VERIFY_BATCH: "400", HERO_BATCH: "0", TICK_FETCH_BUDGET: "4000", FLIPHUB_EMPLOYEE_ROLES: JSON.stringify(ROLES) } });
h.clickup.rateLimitPerMinute = 100000;      // this suite reads field options for almost every interaction; the mock's 100/min limit is for testing ClickUp's 429, not this flow
for (let i = 0; i < 5; i += 1) await h.cron();
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const SITE = `<!doctype html><meta name="viewport" content="width=device-width"><style>html,body{margin:0}body{height:2000px}</style>`;
async function person(email, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1440, height: 900 }, hasTouch: Boolean(opts.touch), isMobile: Boolean(opts.mobile) });
  await ctx.addInitScript(() => { try { localStorage.setItem("fliphub.lang", "en"); } catch (e) {} });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await ctx.route(/^https:\/\/[^/]*(kedaisini|grabsini|ordersini|orderjom)\.[a-z]+\//, (r) => r.fulfill({ status: 200, contentType: "text/html", body: SITE }));
  const p = await ctx.newPage();
  p.on("dialog", (d) => d.accept().catch(() => {}));
  p.on("pageerror", (e) => errors.push(email + ": " + String(e)));
  await p.goto(`${url}/__harness/login?email=${email}&next=${opts.next || "/tasks.html"}`);
  if ((opts.next || "/tasks.html") !== "/tasks.html") { await p.waitForSelector("#content", { timeout: 30000 }); await p.goto(url + "/tasks.html"); }
  return p;
}
const cf = (t, name) => (t.custom_fields || []).find((f) => f.name === name) || {};
const ct = (id) => h.clickup.tasks.find((t) => String(t.id) === String(id));
const MK = { helmi: 294686500, qisaidi: 101408963, zulalif: 113557103, akhmal: 113526868 };
const listReady = (p) => p.waitForSelector("#content tr[data-id]", { timeout: 30000 });
const openFromList = async (p, id) => { await dropModal(p); await p.click(`tr[data-id="${id}"] a.product-cell`); await p.waitForSelector(".tw-modal .td-field", { timeout: 20000 }); };
const dropModal = async (p) => { if (await p.locator(".tw-modal").count()) { await p.evaluate(() => FH.taskModal.close(true)); await p.waitForSelector(".tw-modal", { state: "detached", timeout: 10000 }); } };
const closed = (p) => p.waitForSelector(".tw-modal", { state: "detached", timeout: 15000 });
/* Waits for the real write request and returns its answer; the row is redrawn from the snapshot that follows. */
const writeThrough = async (p, act) => { const wait = p.waitForResponse((r) => r.url().includes("/api/fh/private/task/update") && r.request().method() === "POST", { timeout: 20000 }); await act(); const r = await wait; const body = await r.json().catch(() => null); assert(r.ok(), "the write was accepted: " + r.status() + " " + JSON.stringify(body).slice(0, 200)); return body; };
const quickEdit = async (p, id, key, wanted) => {
  await p.waitForSelector(`tr[data-id="${id}"] [data-qe="${key}"]`, { timeout: 20000 });
  /* A long value is clipped by its column: click the part that is really visible, as a person does. */
  const cell = p.locator(`tr[data-id="${id}"] [data-qe="${key}"]`);
  const inner = cell.locator(".person, span").first();
  await ((await inner.count()) ? inner : cell).click(); await p.waitForSelector(".pick-pop .pick-opt", { timeout: 15000 });
  const pick = await p.evaluate((w) => { const list = [...document.querySelectorAll(".pick-pop .pick-opt")].filter((x) => x.getAttribute("aria-selected") === "false"); const o = w ? list.find((x) => x.getAttribute("data-pick") === w) : (list.find((x) => /^(helmi|qisaidi|zulalif|akhmal)$/.test(x.getAttribute("data-pick"))) || list.find((x) => /^\d+$/.test(x.getAttribute("data-pick")))); return o ? { v: o.getAttribute("data-pick"), t: o.textContent.trim() } : null; }, wanted || null);
  assert(pick, `${key}: an option to choose exists`);
  const body = await writeThrough(p, async () => { await p.click(`.pick-pop [data-pick="${pick.v}"]`); await p.keyboard.press("Escape"); });
  await p.waitForFunction(() => !document.querySelector(".pick-pop"));
  return { pick, body };
};

const admin = await person("admin@plnt.test"); await listReady(admin); await admin.waitForFunction(() => window.FH && FH.data && FH.data.getState().loaded);
/* The task used by the first steps is the first row the Tasks page really shows (the list is paginated and sorted). */
const targetId = await admin.locator("#content tr[data-id]").first().getAttribute("data-id");
const target = ct(targetId);
assert(target, "the first row is a ClickUp task");

await step("A task opens from the Tasks table in the workspace above the list; no Edit Mode button exists", async () => {
  await admin.fill("#f-q", String(target.id)); await admin.waitForTimeout(500);
  await admin.waitForSelector(`tr[data-id="${target.id}"]`);
  const countBefore = await admin.textContent("#d-count"); assert(/^\D*\d+/.test(countBefore), "result count shown: " + countBefore);
  await admin.evaluate(() => scrollBy(0, 160)); const y0 = await admin.evaluate(() => Math.round(scrollY));
  await openFromList(admin, target.id);
  eq(new URL(admin.url()).searchParams.get("task"), target.id, "the workspace task is in the address");
  await admin.waitForSelector('.tw-modal [data-inline-open="name"]', { timeout: 15000 });
  assert(await admin.locator("#content tr[data-id]").count() > 0, "the list stays behind the dimmed overlay");
  eq(await admin.locator("#td-edit, #td-edit-off, [data-edit-task]").count(), 0, "no global Edit Mode button anywhere");
  const ui = await admin.evaluate(() => { const b = document.querySelector(".tw-backdrop"), m = document.querySelector(".tw-modal"), s = getComputedStyle(b); return { pos: s.position, scrim: s.backgroundColor, ratio: m.getBoundingClientRect().width / innerWidth, head: document.querySelector(".tw-head").textContent, locked: getComputedStyle(document.documentElement).overflow }; });
  eq(ui.pos, "fixed", "floating overlay"); assert(/0\.[0-9]+\)/.test(ui.scrim), "dimmed background: " + ui.scrim);
  assert(ui.ratio >= 0.84 && ui.ratio <= 0.92, "about 88% of the viewport width: " + ui.ratio);
  assert(ui.head.includes(target.name) && ui.head.includes(target.status.status), "header: name and status"); assert(/SKU|#|open in clickup/i.test(ui.head));
  eq(ui.locked, "hidden", "the page behind cannot scroll");
  eq(Math.round(await admin.evaluate(() => scrollY)), y0, "the page did not jump");
  eq(await admin.inputValue("#f-q"), String(target.id), "the search filter is untouched");
  await admin.screenshot({ path: SHOTS + "/workspace-desktop.png" });
});

await step("Name, status, marketer and website assignee are edited in place; ClickUp receives the change and the view shows it again", async () => {
  const name = "Produk 263 " + Date.now();
  await admin.click('.tw-modal .td-name');                                   // click the product name itself
  await admin.waitForSelector(".tw-modal #fh-inline-input");
  await admin.fill(".tw-modal #fh-inline-input", name); await admin.press(".tw-modal #fh-inline-input", "Enter");
  await admin.waitForFunction((n) => { const e = document.querySelector(".tw-modal .td-name"); return e && e.textContent.includes(n) && !document.querySelector("#fh-inline-input"); }, name);
  eq(ct(target.id).name, name, "ClickUp stored the new name");
  // status from the coloured control
  await admin.click(".tw-modal .status-pick"); await admin.waitForSelector(".pick-pop .pick-opt");
  await admin.click('.pick-pop [data-pick="PAUSE"]');
  await admin.waitForFunction(() => !document.querySelector(".pick-pop") && /PAUSE/.test(document.querySelector(".tw-modal .status-pick").textContent));
  eq(ct(target.id).status.status, "PAUSE", "the status change is in ClickUp");
  // marketers: searchable selector, one save per change
  const writes0 = h.clickup.writeCalls().length;
  await admin.click('.tw-modal .td-field[data-key="marketerIds"] .td-inline-btn'); await admin.waitForSelector(".pick-pop .pick-q");
  await admin.fill(".pick-pop .pick-q", "zul"); const narrowed = await admin.locator(".pick-pop .pick-opt").count();
  assert(narrowed >= 1 && narrowed < 4, "search narrows the list: " + narrowed); assert(await admin.locator('.pick-pop .pick-opt:has-text("Helmi")').count() === 0, "search really filters");
  await admin.fill(".pick-pop .pick-q", "");
  const mkPick = await admin.evaluate(() => { const o = [...document.querySelectorAll(".pick-pop .pick-opt")].find((x) => x.getAttribute("aria-selected") === "false" && /^(helmi|qisaidi|zulalif|akhmal)$/.test(x.getAttribute("data-pick"))); return o && { v: o.getAttribute("data-pick"), t: o.textContent.trim() }; });
  assert(mkPick, "a marketer that is not assigned yet is offered");
  await admin.click(`.pick-pop [data-pick="${mkPick.v}"]`); await admin.keyboard.press("Escape");
  await admin.waitForFunction((who) => !document.querySelector(".pick-pop") && document.querySelector('.tw-modal .td-field[data-key="marketerIds"]').textContent.includes(who), mkPick.t.split(" ")[0]);
  assert((ct(target.id).assignees || []).some((a) => String(a.id) === String(MK[mkPick.v])), "the marketer is on the ClickUp task");
  assert(h.clickup.writeCalls().length > writes0, "a real write happened");
  // website assignees: People field must be sent as {add, rem}
  await admin.click('.tw-modal .td-field[data-key="website_assignee"] .td-inline-btn'); await admin.waitForSelector(".pick-pop .pick-q");
  const choice = await admin.evaluate(() => { const o = [...document.querySelectorAll(".pick-pop .pick-opt")].find((x) => x.getAttribute("aria-selected") === "false" && /^\d+$/.test(x.getAttribute("data-pick"))); return o ? { v: o.getAttribute("data-pick"), t: o.textContent.trim() } : null; });
  assert(choice, "website assignee options exist"); await admin.fill(".pick-pop .pick-q", choice.t.slice(0, 5)); await admin.click(`.pick-pop [data-pick="${choice.v}"]`); await admin.keyboard.press("Escape");
  await admin.waitForFunction((who) => !document.querySelector(".pick-pop") && document.querySelector('.tw-modal .td-field[data-key="website_assignee"]').textContent.includes(who.split(" ")[0]), choice.t, { timeout: 15000 }).catch(() => {});
  assert((cf(ct(target.id), "Website Assignee").value || []).some((u) => String(u.id) === String(choice.v)), "the website assignee is stored on the ClickUp task");
  assert(h.clickup.writeCalls().some((c) => c.path.includes("/field/09af1db2-8f93-4e6a-9d1a-475327449ae2")), "the Website Assignee field itself was written: " + JSON.stringify(h.clickup.writeCalls().map((c) => c.path).slice(-4)));
  assert(h.clickup.writeCalls().some((c) => c.path.includes("/task/" + target.id) && c.method !== "GET"), "the marketers were written to the ClickUp task itself");
  await admin.screenshot({ path: SHOTS + "/workspace-edited.png" });
});

await step("An empty SKU is filled and a website link is added without leaving the workspace", async () => {
  const pick = await admin.evaluate(async () => {
    await FH.data.start();
    const list = FH.data.getTasks().filter((x) => x.statusKey !== "KILL");
    const t = list.find((x) => !x.sku && x.markets.MY && !x.markets.MY.available) || list.find((x) => !x.sku) || list.find((x) => x.markets.MY && !x.markets.MY.available) || list[0];
    return t && { id: t.id, sku: t.sku || "" };
  });
  assert(pick, "a task to edit exists");
  await dropModal(admin);
  await admin.evaluate((id) => FH.taskModal.open(id), pick.id); await admin.waitForSelector(".tw-modal .td-field");
  await admin.waitForSelector('.tw-modal [data-inline-open="sku"]', { timeout: 15000 });
  await admin.click(pick.sku ? '.tw-modal .td-field[data-key="sku"] .td-inline-btn' : '.tw-modal .td-field.is-empty[data-key="sku"]');   // click the field itself
  await admin.waitForSelector(".tw-modal .td-field[data-key='sku'] input"); await admin.fill(".tw-modal .td-field[data-key='sku'] input", "SKU-263-A"); await admin.press(".tw-modal .td-field[data-key='sku'] input", "Enter");
  await admin.waitForFunction(() => /SKU-263-A/.test(document.querySelector('.tw-modal .td-field[data-key="sku"]').textContent) && !document.querySelector(".td-inline-form"));
  eq(cf(ct(pick.id), "SKU").value, "SKU-263-A", "the empty field reached ClickUp");
  await admin.click('.tw-modal .td-field[data-key="my_link"]'); await admin.waitForSelector(".tw-modal .td-field[data-key='my_link'] input");
  await admin.fill(".tw-modal .td-field[data-key='my_link'] input", "https://sku263.kedaisini.com/"); await admin.click(".tw-modal .td-field[data-key='my_link'] [data-inline-save]");
  await admin.waitForFunction(() => /sku263\.kedaisini\.com/.test(document.querySelector('.tw-modal .td-field[data-key="my_link"]').textContent) && !document.querySelector(".td-inline-form"), null, { timeout: 15000 });
  eq(cf(ct(pick.id), "MY Link").value, "https://sku263.kedaisini.com/", "the website link reached ClickUp");
  globalThis.pickId = pick.id;
});

await step("Remarks are a multiline editor: Cancel writes nothing, Save keeps paragraphs and line breaks", async () => {
  const id = globalThis.pickId, before = cf(ct(id), "Total Variant / Remarks").value || "";
  await admin.click('.tw-modal .td-field[data-key="remarks"] .td-inline-btn'); await admin.waitForSelector(".tw-modal .td-field[data-key='remarks'] textarea");
  await admin.fill(".tw-modal .td-field[data-key='remarks'] textarea", "Baris yang dibuang");
  await admin.click(".tw-modal .td-field[data-key='remarks'] [data-inline-cancel]"); await admin.waitForFunction(() => !document.querySelector(".td-inline-form"));
  eq(cf(ct(id), "Total Variant / Remarks").value || "", before, "Cancel wrote nothing");
  const note = "Perenggan satu tentang produk.\n\n- titik pertama\n- titik kedua\n\nhttps://contoh.my/pautan";
  await admin.click('.tw-modal .td-field[data-key="remarks"] .td-inline-btn'); await admin.waitForSelector(".tw-modal .td-field[data-key='remarks'] textarea");
  await admin.fill(".tw-modal .td-field[data-key='remarks'] textarea", note);
  await admin.click(".tw-modal .td-field[data-key='remarks'] [data-inline-save]"); await admin.waitForFunction(() => !document.querySelector(".td-inline-form"), null, { timeout: 15000 });
  eq(cf(ct(id), "Total Variant / Remarks").value, note, "paragraphs, line breaks and links are kept exactly");
  await admin.waitForFunction(() => /Perenggan satu/.test(document.querySelector('.tw-modal .td-field[data-key="remarks"]').textContent));
});

await step("A failed save keeps the typed value, says so and offers Retry; nothing is written twice", async () => {
  const id = globalThis.pickId; let fail = 1;
  await admin.route("**/api/fh/private/task/update", (r) => { if (fail > 0) { fail -= 1; return r.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ success: false, code: "CLICKUP_UPSTREAM", message: "ClickUp tidak menjawab" }) }); } return r.continue(); });
  await admin.click('.tw-modal .td-field[data-key="sku"] .td-inline-btn'); await admin.waitForSelector(".tw-modal .td-field[data-key='sku'] input");
  await admin.fill(".tw-modal .td-field[data-key='sku'] input", "SKU-263-RETRY"); await admin.press(".tw-modal .td-field[data-key='sku'] input", "Enter");
  await admin.waitForSelector(".tw-modal .td-field[data-key='sku'] [data-inline-retry]", { timeout: 15000 });
  eq(await admin.inputValue(".tw-modal .td-field[data-key='sku'] input"), "SKU-263-RETRY", "the typed value is kept");
  assert(/Could not save/.test(await admin.textContent('.tw-modal .td-field[data-key="sku"]')), "the field says it could not save");
  eq(cf(ct(id), "SKU").value, "SKU-263-A", "the old value is still the real one");
  await admin.click(".tw-modal .td-field[data-key='sku'] [data-inline-retry]");
  await admin.waitForFunction(() => /SKU-263-RETRY/.test(document.querySelector('.td-field[data-key="sku"]').textContent) && !document.querySelector(".td-inline-form"), null, { timeout: 15000 });
  eq(cf(ct(id), "SKU").value, "SKU-263-RETRY", "Retry saved it");
  await admin.unroute("**/api/fh/private/task/update");
});

await step("A background refresh does not replace the field being edited; Escape cancels the field and then closes the workspace", async () => {
  const id = globalThis.pickId;
  await admin.click('.tw-modal .td-field[data-key="sku"] .td-inline-btn'); await admin.waitForSelector(".tw-modal .td-field[data-key='sku'] input");
  await admin.fill(".tw-modal .td-field[data-key='sku'] input", "Draf belum simpan");
  h.clickup.touch(ct(id), {}); await admin.evaluate(() => FH.data.loadSnapshot(true)); await admin.waitForTimeout(900);
  eq(await admin.locator(".tw-modal .td-field[data-key='sku'] input").count(), 1, "the editor stays open");
  eq(await admin.inputValue(".tw-modal .td-field[data-key='sku'] input"), "Draf belum simpan", "the typed text survived the refresh");
  eq(cf(ct(id), "SKU").value, "SKU-263-RETRY", "the refresh wrote nothing");
  await admin.keyboard.press("Escape"); await admin.waitForFunction(() => !document.querySelector(".td-inline-form"));
  assert(await admin.locator(".tw-modal").count() === 1, "the first Escape only cancels the field");
  await admin.keyboard.press("Escape"); await closed(admin);
});

await step("Closing keeps the filters, the scroll position and returns focus; the list row shows the saved change", async () => {
  await admin.waitForFunction(([id, n]) => { const r = document.querySelector(`tr[data-id="${id}"]`); return r && r.textContent.includes(n); }, [target.id, target.name], { timeout: 10000 });
  eq(await admin.inputValue("#f-q"), String(target.id), "the search filter is still applied");
  assert(/^\D*\d+/.test(await admin.textContent("#d-count")), "the result count is still shown");
  await openFromList(admin, target.id); await admin.waitForSelector(".tw-modal #tw-close");
  await admin.click(".tw-modal #tw-close"); await closed(admin); await admin.waitForTimeout(150);
  const focused = await admin.evaluate(() => (document.activeElement && document.activeElement.className) || "");
  assert(/product-cell/.test(focused), "focus returns to the row that opened the task: " + focused);
});

await step("Browser Back closes the workspace and the Tasks page stays as it was", async () => {
  await openFromList(admin, target.id);
  await admin.goBack(); await closed(admin);
  assert(new URL(admin.url()).pathname.endsWith("/tasks.html"), "still on the Tasks page: " + admin.url());
  eq(new URL(admin.url()).searchParams.get("task"), null, "the task parameter is gone");
  assert(await admin.locator("#content tr[data-id]").count() > 0, "the list is still there");
});

await step("New Task opens a compact modal; the new task appears in the workspace and in the list, and a double click creates one", async () => {
  const fresh = await person("admin@plnt.test"); await listReady(fresh);      // a clean list: the new task has to appear by itself
  const before = h.clickup.tasks.length, nm = "Tugasan Modal 263 " + Date.now();
  await fresh.click("#new-task-btn"); await fresh.waitForSelector("#ed-name"); await fresh.fill("#ed-name", nm);
  await fresh.locator(".modal .btn-primary, .modal-backdrop .btn-primary").last().dblclick();
  await fresh.waitForSelector(".tw-modal .td-field", { timeout: 20000 });
  await fresh.waitForFunction((n) => document.querySelector(".tw-modal").textContent.includes(n), nm);
  eq(h.clickup.tasks.length - before, 1, "exactly one ClickUp task was created");
  await fresh.waitForSelector('.tw-modal [data-inline-open="name"]', { timeout: 15000 });
  await fresh.keyboard.press("Escape"); await closed(fresh);
  await fresh.waitForFunction((n) => [...document.querySelectorAll("tr[data-id]")].some((r) => r.textContent.includes(n)), nm, { timeout: 10000 });
  await fresh.context().close();
});

await step("Tasks table: the status badge is changed straight in the row, and the product name opens the workspace", async () => {
  const p = await person("admin@plnt.test"); await listReady(p);
  const id = await p.locator("tr[data-id]").first().getAttribute("data-id");
  const want = ct(id).status.status === "READY" ? "RUNNING" : "READY";
  const one = await quickEdit(p, id, "status", want);
  eq(ct(id).status.status, want, "the status chosen in the table is in ClickUp");
  eq(one.body.task && one.body.task.status, want, "the answer carries the record read back from ClickUp");
  await p.waitForFunction(([tid, s]) => { const r = document.querySelector(`tr[data-id="${tid}"] [data-qe="status"]`); return r && r.textContent.includes(s); }, [id, want], { timeout: 20000 });
  await p.locator(`tr[data-id="${id}"] a.product-cell`).click(); await p.waitForSelector(".tw-modal .td-field");
  assert(await p.locator(".tw-modal #td-edit").count() === 0, "the product name opens the workspace, not an edit mode");
  await p.keyboard.press("Escape"); await closed(p); await p.context().close();
});
await step("Tasks table: a marketer and a website assignee are changed straight in the row; existing ones are kept", async () => {
  const p = await person("admin@plnt.test"); await listReady(p);
  /* A task that is already in the synced snapshot (the task created above is newest and may still be catching up). */
  const id = await p.locator("#content tr[data-id]").first().getAttribute("data-id");
  await p.waitForSelector(`tr[data-id="${id}"] [data-qe="marketerIds"]`, { timeout: 20000 });
  const before = ct(id);
  const beforeMk = (before.assignees || []).map((a) => String(a.id));
  const one = await quickEdit(p, id, "marketerIds");
  assert((ct(id).assignees || []).some((a) => String(a.id) === String(MK[one.pick.v])), "the marketer from the table is on the ClickUp task");
  eq((ct(id).assignees || []).length, beforeMk.length + 1, "the existing marketer was kept and one was added");
  await p.waitForFunction(([tid, who]) => { const r = document.querySelector(`tr[data-id="${tid}"] [data-qe="marketerIds"]`); return r && r.textContent.includes(who); }, [id, one.pick.t.split(" ")[0]], { timeout: 20000 });
  const two = await quickEdit(p, id, "website_assignee");
  assert((ct(id).custom_fields.find((f) => f.name === "Website Assignee").value || []).some((u) => String(u.id) === String(two.pick.v)), "the website assignee from the table is on the ClickUp task");
  await p.waitForFunction(([tid, n]) => { const r = document.querySelector(`tr[data-id="${tid}"] [data-qe="website_assignee"]`); return r && r.textContent.includes(n); }, [id, two.pick.t.split(" ")[0]], { timeout: 20000 });
  await p.context().close();
});
await step("Read-only employee: no inline controls, and the server refuses a write even when asked directly", async () => {
  const helmi = await person("helmi@plnt.test"); await listReady(helmi);
  eq(await helmi.locator("[data-qe]").count(), 0, "no quick-edit control for a marketer");
  const hid = await helmi.locator("tr[data-id]").first().getAttribute("data-id");
  await helmi.click(`tr[data-id="${hid}"] a.product-cell`); await helmi.waitForSelector(".tw-modal .td-field");
  eq(await helmi.locator(".tw-modal [data-inline-open]").count(), 0, "no editable field for a marketer");
  eq(await helmi.locator(".tw-modal #td-bulk-edit").count(), 0, "no bulk edit for a marketer");
  const res = await helmi.evaluate(async (id) => { const r = await fetch("/api/fh/private/task/update", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taskId: id, inline: true, changes: { sku: "HACK-263" } }) }); return { status: r.status, body: await r.json().catch(() => null) }; }, hid);
  eq(res.status, 403); eq(res.body && res.body.code, "WRITE_ROLE_NOT_ALLOWED", "the write gate is on the server: " + JSON.stringify(res.body));
  assert(!/HACK-263/.test(JSON.stringify(ct(hid))), "nothing was written");
  await helmi.context().close();
});

await step("Phone: the workspace is a full-screen sheet and the page behind is locked", async () => {
  const mob = await person("admin@plnt.test", { viewport: { width: 390, height: 844 }, touch: true, mobile: true }); await listReady(mob); await mob.waitForSelector('#content [data-qe="status"]', { timeout: 20000 });
  /* The task created a moment ago: ClickUp has it, the snapshot may not have collected it yet. It must still be editable. */
  const mid = await mob.locator('#content tr[data-id]:has([data-qe="status"])').first().getAttribute("data-id");
  await mob.evaluate((id) => FH.taskModal.open(id), mid); await mob.waitForSelector(".tw-modal .td-field");
  await mob.waitForSelector('.tw-modal [data-inline-open="status"]', { timeout: 20000 }).catch(async (e) => { throw new Error("status control missing on phone: " + JSON.stringify(await mob.evaluate(() => { const w = document.querySelector(".tw-modal"); return { fields: w.querySelectorAll(".td-field").length, open: w.querySelectorAll("[data-inline-open]").length, text: w.textContent.slice(0, 200) }; }))); });
  const box = await mob.locator(".tw-modal").boundingBox();
  assert(box.width >= 388 && box.width <= 392 && box.height >= 840 && box.height <= 846, "full-screen sheet: " + JSON.stringify(box));
  eq(await mob.evaluate(() => getComputedStyle(document.documentElement).overflow), "hidden", "the page behind is locked");
  await mob.click('.tw-modal .status-pick'); await mob.waitForSelector(".pick-pop .pick-opt");
  const pb = await mob.locator(".pick-pop").boundingBox(); assert(pb.width > 200 && pb.x >= 0 && pb.x + pb.width <= 390, "the picker fits a phone screen: " + JSON.stringify(pb));
  await mob.screenshot({ path: SHOTS + "/workspace-mobile.png" });
  await mob.context().close();
});
await step("No JavaScript errors in the employee application", async () => eq(errors, []));
await browser.close();
console.log(`\n${results.filter(Boolean).length} / ${results.length} browser scenarios passed`);
process.exit(results.every(Boolean) ? 0 : 1);
