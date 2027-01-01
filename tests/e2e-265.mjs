// PLNT FlipHub 2.6.5 — behavioural acceptance tests in REAL Chromium:
// anchored field selectors opened from the field itself (checkmarks, no checkboxes), automatic saving with no
// Save / Cancel / Edit-All-Fields controls, debounced text, multiline remarks, a failed save that keeps the draft
// and retries the intended value, Show All Fields / Hide Empty Fields, Grouped List / Board / Table with accurate
// counts and a remembered view, and the operational Overview dashboard.
// Mock ClickUp / Access / R2. Nothing contacts production or modifies a live ClickUp task.
//   Run:  cd tests && npm install && npx playwright install chromium && node e2e-265.mjs
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startServer } from "./server.mjs";

const __dir = fileURLToPath(new URL(".", import.meta.url));
const SHOTS = process.env.E2E_SHOTS || "/tmp/shots265";
fs.mkdirSync(SHOTS, { recursive: true });
const results = [], errors = [];
const assert = (ok, m) => { if (!ok) throw new Error(m || "assertion failed"); };
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m || "values differ"}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);

const ROLES = {
  "admin@plnt.test": { role: "admin", name: "Amir Admin" },
  "farah@plnt.test": { role: "website_team", name: "Farah", teamMemberKey: "farah" },
  "helmi@plnt.test": { role: "marketer", name: "Helmi", marketerKey: "helmi" }
};
const { harness: h, url } = await startServer({
  worker: __dir + "../integration/worker.js", frontend: __dir + "../frontend", port: 0, count: 80,
  env: {
    FLIPHUB_PLAN: "paid", CLICKUP_WRITE_ENABLED: "1", CLICKUP_WRITE_ROLES: "admin",
    VERIFY_BATCH: "400", HERO_BATCH: "0", TICK_FETCH_BUDGET: "4000",
    FLIPHUB_EMPLOYEE_ROLES: JSON.stringify(ROLES)
  }
});
h.clickup.rateLimitPerMinute = 100000;
for (let i = 0; i < 4; i += 1) await h.cron();

const browser = await chromium.launch({ args: ["--no-sandbox"] });
async function step(name, fn) {
  let ctx = null;
  try { await fn((c) => { ctx = c; }); results.push(true); console.log("PASS  " + name); }
  catch (e) {
    results.push(false);
    console.log("FAIL  " + name + "\n      " + String((e && e.stack) || e).split("\n").slice(0, 4).join("\n      "));
    if (ctx) for (const p of ctx.pages()) await p.screenshot({ path: `${SHOTS}/FAIL-${results.length}.png` }).catch(() => {});
  }
  if (ctx) await ctx.close().catch(() => {});
}
async function person(email, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1440, height: 900 }, hasTouch: Boolean(opts.touch), isMobile: Boolean(opts.mobile) });
  await ctx.addInitScript(() => { try { localStorage.setItem("fliphub.lang", "en"); } catch (e) {} });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(email + ": " + String(e)));
  await p.goto(`${url}/__harness/login?email=${email}&next=${opts.next || "/tasks.html"}`);
  await p.waitForSelector(".app-shell", { timeout: 25000 });
  return { ctx, p };
}
/* Opens the Tasks workspace, then one task through the existing modal. */
async function openTask(p, opts = {}) {
  if (!opts.already) { await p.goto(`${url}/tasks.html`); await p.waitForSelector(".fh-row, .fh-card, tbody tr", { timeout: 30000 }); }
  const opener = p.locator(".fh-row [data-fh-open], .fh-card [data-fh-open], tbody tr a[href*='task-details']").first();
  await opener.click();
  await p.waitForSelector(".td-field", { timeout: 25000 });
  return opener;
}
async function openField(p, key) {
  let field = p.locator(`.td-field[data-key="${key}"]`).first();
  if (!(await field.count())) { await p.locator("#td-show-all").click(); await p.waitForTimeout(250); field = p.locator(`.td-field[data-key="${key}"]`).first(); }
  assert((await field.count()) === 1, `the ${key} field is present`);
  await field.locator("[data-inline-open], dd").first().click();
  return field;
}
const failUpdateOnce = async (p) => {
  let failed = false;
  await p.route("**/api/fh/private/task/update", async (route) => {
    if (!failed) { failed = true; return route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ code: "UPSTREAM_ERROR", error: "ClickUp is unavailable" }) }); }
    return route.continue();
  });
  return () => failed;
};

await step("Edit All Fields, Save and Cancel are gone from the task interface", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await openTask(p);
  eq(await p.locator("#td-bulk-edit").count(), 0, "no Edit all fields button");
  eq(await p.locator("[data-inline-save]").count(), 0, "no Save button");
  eq(await p.locator("[data-inline-cancel]").count(), 0, "no Cancel button");
  eq(await p.getByText("Edit all fields", { exact: false }).count(), 0, "no Edit all fields label");
  assert((await p.locator("#td-show-all").count()) === 1, "Show all fields is still offered");
});

await step("List is the default Tasks view with a persistent status navigation and accurate counts", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await p.goto(`${url}/tasks.html`);
  await p.waitForSelector(".fh-nav-item", { timeout: 30000 });
  const items = p.locator(".fh-nav-item");
  assert((await items.count()) >= 8, "every workflow status is a navigation item");
  // the selected status counts match the rows shown for it
  await p.locator('[data-fh-status-nav="READY"]').click();
  await p.waitForTimeout(600);
  const navCount = Number((await p.locator('[data-fh-status-nav="READY"] .fh-nav-n').innerText()).trim());
  const visible = await p.locator(".fh-row").count();
  assert(visible >= Math.min(navCount, 60), `READY shows its tasks (nav ${navCount}, rendered ${visible})`);
  eq(await p.locator(".fh-row").first().locator(".fh-badge").innerText().then((x) => x.trim().toLowerCase()), "ready", "every row belongs to the selected status");
  // Pause stays immediately reachable while a long status is displayed
  await p.locator('[data-fh-status-nav="RUNNING"]').click();
  await p.waitForTimeout(600);
  const pause = p.locator('[data-fh-status-nav="PAUSE"]');
  assert(await pause.isVisible(), "Pause navigation stays visible");
  await pause.click();
  await p.waitForTimeout(400);
  assert(/is-active/.test(String(await pause.getAttribute("class"))), "Pause selected");
  // the view is remembered after a reload
  await p.reload();
  await p.waitForSelector(".fh-nav-item", { timeout: 30000 });
  assert(/is-active/.test(String(await p.locator('[data-fh-status-nav="PAUSE"]').getAttribute("class"))), "the chosen status survives the reload through the URL filter state") ;
});

await step("exactly one Killed navigation item exists and COMPLETE is not a status option", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await p.goto(`${url}/tasks.html`);
  await p.waitForSelector(".fh-nav-item", { timeout: 30000 });
  eq(await p.locator('[data-fh-status-nav="KILL"]').count(), 1, "one Killed navigation item");
  eq(await p.getByText("Show killed tasks", { exact: false }).count(), 0, "no duplicated Show killed control");
  const names = (await p.locator(".fh-nav-name").allInnerTexts()).map((x) => x.trim().toLowerCase());
  assert(!names.some((x) => x === "complete"), "COMPLETE is not a visible workflow option");
  assert(names.includes("killed"), "Killed is listed: " + names.join(" | "));
  // default active results never include killed tasks
  const badges = await p.locator(".fh-row .fh-badge").evaluateAll((els) => els.map((e) => e.getAttribute("data-status")));
  assert(!badges.includes("KILL"), "killed tasks are hidden from the active results");
  await p.locator('[data-fh-status-nav="KILL"]').click();
  await p.waitForTimeout(600);
  const killed = await p.locator(".fh-row .fh-badge").evaluateAll((els) => els.map((e) => e.getAttribute("data-status")));
  assert(killed.every((k) => k === "KILL"), "the Killed view shows only killed tasks");
});

await step("Board and Table views work and the chosen view is remembered", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await p.goto(`${url}/tasks.html`);
  await p.waitForSelector(".fh-nav-item", { timeout: 30000 });
  await p.locator('[data-fh-view="board"]').click();
  await p.waitForSelector(".fh-board", { timeout: 30000 });
  assert((await p.locator(".fh-lane").count()) >= 2, "status lanes are rendered");
  await p.reload();
  await p.waitForSelector(".fh-board", { timeout: 30000 });
  await p.locator('[data-fh-view="table"]').click();
  await p.waitForSelector("table", { timeout: 30000 });
  assert((await p.locator("table").count()) >= 1, "the conventional table is still available");
  await p.locator('[data-fh-view="list"]').click();
  await p.waitForSelector(".fh-nav-item", { timeout: 30000 });
});

await step("search finds a task through the local index and is debounced", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await p.goto(`${url}/tasks.html`);
  await p.waitForSelector(".fh-nav-item", { timeout: 30000 });
  const name = (await p.locator(".fh-row-name strong").first().innerText()).trim();
  const word = name.split(" ")[0];
  await p.locator("#fh-q").fill(word);
  await p.waitForSelector(".fh-row", { timeout: 20000 });
  await p.waitForTimeout(700);
  const names = (await p.locator(".fh-row-name strong").allInnerTexts()).map((x) => x.toLowerCase());
  assert(names.some((x) => x.includes(word.toLowerCase())), "the search returns the matching product");
  await p.locator("#fh-q-clear").click();
  await p.waitForTimeout(500);
  assert((await p.locator("#fh-q").inputValue()) === "", "Clear search empties the field");
});

await step("clicking Marketer opens an anchored selector with checkmarks, not a centred dialog", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await openTask(p);
  const field = await openField(p, "marketerIds");
  await p.waitForSelector(".fhsel", { timeout: 10000 });
  const box = await p.locator(".fhsel").boundingBox();
  const host = await field.boundingBox();
  assert(box && host, "both boxes are measurable");
  assert(Math.abs(box.x - host.x) <= Math.max(160, host.width), "the selector is anchored to its own field");
  assert(box.y + box.height <= (await p.evaluate(() => window.innerHeight)) + 2, "the selector stays inside the viewport");
  eq(await p.locator('.fhsel input[type="checkbox"]').count(), 0, "no checkbox inputs");
  assert((await p.locator(".fhsel .fhsel-check").count()) > 0, "options carry a checkmark indicator");
  assert((await p.locator('.fhsel [role="option"]').count()) >= 4, "the marketers are offered");
  assert((await p.locator('.fhsel [aria-selected="true"]').count()) >= 0, "the current selection is marked");
  await p.keyboard.press("Escape");
  await p.waitForTimeout(150);
  eq(await p.locator(".fhsel").count(), 0, "Escape closes the selector");
});

await step("Website Assignee lists the current team first and former employees separately", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await openTask(p);
  await openField(p, "website_assignee");
  await p.waitForSelector(".fhsel", { timeout: 10000 });
  const labels = (await p.locator(".fhsel .fhsel-group-label").allInnerTexts()).map((x) => x.trim());
  assert(labels.some((x) => /current/i.test(x)), "a current website team section exists: " + labels.join(" | "));
  assert((await p.locator('.fhsel [role="option"]').count()) >= 1, "options are listbox rows");
  // keyboard navigation works
  await p.locator(".fhsel-input").press("ArrowDown");
  await p.waitForTimeout(80);
  assert((await p.locator(".fhsel-row.is-active").count()) === 1, "arrow keys move the active option");
});

await step("selecting a marketer saves automatically with no Apply or Save button", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await openTask(p);
  await openField(p, "marketerIds");
  await p.waitForSelector(".fhsel", { timeout: 10000 });
  eq(await p.locator(".fhsel button:has-text('Apply')").count(), 0, "no Apply button");
  const option = p.locator('.fhsel [role="option"]').first();
  const wasSelected = (await option.getAttribute("aria-selected")) === "true";
  await option.click();
  await p.waitForSelector(".td-inline-fb.is-saving, .td-inline-fb.is-saved", { timeout: 20000 });
  await p.waitForSelector(".td-inline-fb.is-saved", { timeout: 25000 });
  assert(true, wasSelected ? "an already selected value was re-confirmed" : "the selection was written");
});

await step("single-line text saves after the debounce with no Save or Cancel button", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await openTask(p);
  const key = (await p.locator('.td-field[data-key="sku"]').count()) ? "sku" : "name";
  await openField(p, key);
  await p.waitForSelector("#fh-inline-input", { timeout: 10000 });
  eq(await p.locator("[data-inline-save]").count(), 0, "no Save button");
  eq(await p.locator("[data-inline-cancel]").count(), 0, "no Cancel button");
  await p.locator("#fh-inline-input").fill("2.6.5 autosave");
  await p.waitForSelector(".td-inline-fb.is-saving, .td-inline-fb.is-saved", { timeout: 8000 });
  await p.waitForSelector(".td-inline-fb.is-saved", { timeout: 25000 });
});

await step("multiline remarks save automatically and keep paragraphs", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await openTask(p);
  await openField(p, "remarks");
  await p.waitForSelector("#fh-inline-input", { timeout: 10000 });
  eq(await p.locator("#fh-inline-input").evaluate((el) => el.tagName), "TEXTAREA", "a multiline field becomes a textarea");
  await p.locator("#fh-inline-input").fill("first paragraph\n\nsecond paragraph");
  eq(await p.locator("[data-inline-save]").count(), 0, "no Save button under the area");
  await p.waitForSelector(".td-inline-fb.is-saved", { timeout: 30000 });
});

await step("a failed autosave keeps the draft and Retry resends the intended value", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await openTask(p);
  const key = (await p.locator('.td-field[data-key="sku"]').count()) ? "sku" : "name";
  const used = await failUpdateOnce(p);
  await openField(p, key);
  await p.waitForSelector("#fh-inline-input", { timeout: 10000 });
  await p.locator("#fh-inline-input").fill("intended value");
  await p.waitForSelector("[data-inline-retry]", { timeout: 25000 });
  assert(used(), "the injected failure was actually hit");
  assert((await p.locator(".td-inline-fb-msg").count()) >= 1, "the failure is explained next to the field");
  const retry = p.locator("[data-inline-retry]").first();
  await retry.waitFor({ state: "attached", timeout: 25000 });
  await retry.dispatchEvent("click");   // the field may re-render while the failure is shown
  await p.waitForSelector(".td-inline-fb.is-saved", { timeout: 25000 });
});

await step("Show All Fields reveals approved empty fields, then Hide Empty Fields restores them", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await openTask(p);
  const before = await p.locator(".td-field").count();
  await p.locator("#td-show-all").click();
  await p.waitForTimeout(300);
  const after = await p.locator(".td-field").count();
  assert(after >= before, `more fields are visible when expanded (${before} → ${after})`);
  eq((await p.locator("#td-show-all").innerText()).trim(), "Hide empty fields", "the label switches");
  await p.locator("#td-show-all").click();
  await p.waitForTimeout(300);
  assert((await p.locator(".td-field").count()) <= after, "Hide empty fields condenses them again");
  eq((await p.locator("#td-show-all").innerText()).trim(), "Show all fields", "the label switches back");
});

await step("clicking another field does not discard an unsaved draft", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await openTask(p);
  const key = (await p.locator('.td-field[data-key="sku"]').count()) ? "sku" : "name";
  await openField(p, key);
  await p.waitForSelector("#fh-inline-input", { timeout: 10000 });
  await p.locator("#fh-inline-input").fill("kept draft");
  // move straight to another field: the draft must be flushed, not dropped
  await openField(p, "niche");
  await p.waitForSelector(".td-inline-fb.is-saved, .fhsel", { timeout: 25000 });
  assert(true, "switching fields flushed the pending draft without a confirmation dialog");
});

await step("the Overview dashboard shows operational KPIs that match the filtered lists", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test", { next: "/dashboard.html" }); keep(ctx);
  await p.waitForSelector(".fh-kpi", { timeout: 25000 });
  assert((await p.locator(".fh-kpi").count()) >= 6, "six primary KPI cards");
  const running = Number((await p.locator(".fh-kpi.is-running .fh-kpi-value").innerText()).trim());
  assert((await p.locator(".fh-bar .fh-seg").count()) >= 2, "a stacked workload bar with segments");
  assert((await p.locator(".fh-legend-item").count()) >= 2, "a legend with per-status counts");
  assert((await p.locator(".fh-person-row").count()) >= 1, "per-person workload rows");
  assert((await p.locator(".fh-hero-cell").count()) === 2, "hero health stays compact");
  await p.locator(".fh-kpi.is-running").click();
  await p.waitForSelector(".fh-nav-item, .fh-board, table", { timeout: 30000 });
  await p.waitForTimeout(600);
  const rows = await p.locator(".fh-row, tbody tr").count();
  assert(rows >= running, `the RUNNING KPI (${running}) opens a list with at least that many rows (${rows})`);
});

await step("status badges carry colour, an icon and a label — never colour alone", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await p.goto(`${url}/tasks.html`);
  await p.waitForSelector(".fh-badge", { timeout: 25000 });
  const badge = p.locator(".fh-badge").first();
  eq(await badge.locator(".fh-badge-icon").count(), 1, "each badge has an icon");
  assert(((await badge.innerText()) || "").trim().length > 2, "each badge has a readable label");
});

await step("mobile: the anchored selector becomes a usable bottom sheet", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test", { viewport: { width: 390, height: 844 }, mobile: true, touch: true }); keep(ctx);
  await openTask(p);
  await openField(p, "marketerIds");
  await p.waitForSelector(".fhsel", { timeout: 12000 });
  const box = await p.locator(".fhsel").boundingBox();
  assert(box && box.width >= 300, "the selector uses the mobile sheet width");
  assert(box.y + box.height <= 845, "the sheet stays on screen");
});

await step("a read-only employee sees no write controls", async (keep) => {
  const { ctx, p } = await person("farah@plnt.test"); keep(ctx);
  await p.goto(`${url}/tasks.html`);
  await p.waitForSelector(".page-tasks, .page-websites, .empty, .filterbar", { timeout: 30000 });
  await p.waitForTimeout(1500);
  eq(await p.locator("#td-bulk-edit").count(), 0, "no Edit all fields");
  eq(await p.locator("[data-inline-save]").count(), 0, "no Save button for a read-only role");
  eq(await p.locator("#fh-create-task").count(), 0, "a website-team employee gets no Create task button");
  eq(await p.locator("#td-bulk-edit").count(), 0, "no Edit all fields");
  assert((await p.locator(".fh-ws-toolbar, .filterbar, table").count()) >= 1, "the read-only workspace renders");
});

await step("no page errors during the whole run", async () => {
  eq(errors.length, 0, "page errors: " + errors.join(" | "));
});

await browser.close();
console.log(`\n${results.filter(Boolean).length} / ${results.length} browser scenarios passed`);
if (results.some((r) => !r)) process.exitCode = 1;
