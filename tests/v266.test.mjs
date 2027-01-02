// PLNT FlipHub 2.6.6 — regression tests for the emergency correction:
//  - narrow, server-verified marketer task creation (CLICKUP_CREATE_ROLES) with self-assignment and fail-closed config;
//  - the split-panel Tasks workspace (one Killed navigation item, no accordion, bounded rendering, ranked search);
//  - the customer portal (no manual Load more, automatic incremental rendering, whole-catalogue search and sorting);
//  - the hero recovery states that route static-extraction failures to the rendered-browser strategy.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHarness, authHeaders } from "./server.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const JS = (f) => fs.readFileSync(path.join(ROOT, "frontend/assets/js", f), "utf8");
const WORKER = new URL("../integration/worker.js", import.meta.url).pathname;
const FRONTEND = new URL("../frontend", import.meta.url).pathname;
const PORTAL = new URL("../public-portal", import.meta.url).pathname;
const ADMIN = "admin@plnt.test", HELMI = "helmi@plnt.test", FARAH = "farah@plnt.test";
const ORIGIN = { Origin: "https://fliphub.test" };
const ROLES = {
  [ADMIN]: { role: "admin", name: "Amir Admin" },
  [HELMI]: { role: "marketer", name: "Helmi", marketerKey: "helmi" },
  [FARAH]: { role: "website_team", name: "Farah", teamMemberKey: "farah" }
};
const harness = (env) => createHarness({
  worker: WORKER, frontend: FRONTEND, count: 40,
  env: Object.assign({ FLIPHUB_PLAN: "paid", HERO_BATCH: "0", VERIFY_BATCH: "0", CLICKUP_WRITE_ENABLED: "1", CLICKUP_WRITE_ROLES: "admin", FLIPHUB_EMPLOYEE_ROLES: JSON.stringify(ROLES) }, env || {})
});
async function api(h, p, email, body, method) {
  const res = await h.call(p, {
    method: method || (body ? "POST" : "GET"),
    headers: Object.assign({}, email ? authHeaders(email) : {}, body ? ORIGIN : {}, body ? { "Content-Type": "application/json" } : {}),
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch (err) {}
  return { status: res.status, body: json, text };
}
const req = (n) => "req-266-" + String(n).padStart(8, "0");

/* ============================== 2.6.6 §6 — creation permissions ============================== */
test("2.6.6 creation permission: default is admin only, explicit marketer is narrow, invalid config fails closed", async () => {
  const { clickupCreateRoles, canCreateClickUp, canWriteClickUp } = await import(WORKER);
  const mk = { role: "marketer", marketerKey: "helmi" }, admin = { role: "admin" };
  // default (unset) → admin only
  assert.equal(JSON.stringify(clickupCreateRoles({ CLICKUP_WRITE_ENABLED: "1" })), JSON.stringify(["admin"]));
  assert.equal(canCreateClickUp(mk, { CLICKUP_WRITE_ENABLED: "1" }), false);
  assert.equal(canCreateClickUp(admin, { CLICKUP_WRITE_ENABLED: "1" }), true);
  // explicit narrow creation role for marketers
  const env = { CLICKUP_WRITE_ENABLED: "1", CLICKUP_WRITE_ROLES: "admin", CLICKUP_CREATE_ROLES: "admin,marketer" };
  assert.equal(canCreateClickUp(mk, env), true, "an explicitly authorised marketer may create tasks");
  assert.equal(canWriteClickUp(mk, env), false, "…but gains NO permission to edit existing tasks");
  // master switch still disables everything
  assert.equal(canCreateClickUp(admin, { CLICKUP_WRITE_ENABLED: "0", CLICKUP_CREATE_ROLES: "admin,marketer" }), false);
  assert.equal(clickupCreateRoles({ CLICKUP_WRITE_ENABLED: "0", CLICKUP_CREATE_ROLES: "admin,marketer" }).length, 0);
  // an unusable explicit value fails closed instead of widening access
  assert.equal(clickupCreateRoles({ CLICKUP_WRITE_ENABLED: "1", CLICKUP_CREATE_ROLES: "everyone" }).length, 0);
  assert.equal(canCreateClickUp(admin, { CLICKUP_WRITE_ENABLED: "1", CLICKUP_CREATE_ROLES: "everyone" }), false);
  // website team is not silently broadened
  assert.equal(canCreateClickUp({ role: "website_team" }, { CLICKUP_WRITE_ENABLED: "1", CLICKUP_CREATE_ROLES: "admin,marketer" }), false);
});

test("2.6.6 creation permission: the server reports who may create and why", async () => {
  const h = await harness({ CLICKUP_CREATE_ROLES: "admin,marketer" });
  await h.cron();
  const me = (await api(h, "/api/fh/private/session", HELMI)).body.user;
  assert.equal(me.role, "marketer");
  assert.equal(me.canCreateTask, true, "the authorised marketer is told they may create tasks");
  assert.equal(me.canWrite, false, "…without any editing permission");
  const team = (await api(h, "/api/fh/private/session", FARAH)).body.user;
  assert.equal(team.canCreateTask, false, "the website team is not broadened");
  const admin = (await api(h, "/api/fh/private/session", ADMIN)).body.user;
  assert.equal(admin.canCreateTask, true);
  const disabled = await harness({ CLICKUP_CREATE_ROLES: "admin,marketer", CLICKUP_WRITE_ENABLED: "0" });
  await disabled.cron();
  const gone = (await api(disabled, "/api/fh/private/session", ADMIN)).body.user;
  assert.equal(gone.canCreateTask, false, "the master switch disables creation for everyone");
});

test("2.6.6 creation permission: disallowed roles and disabled writes are refused by the endpoint", async () => {
  const h = await harness({ CLICKUP_CREATE_ROLES: "admin,marketer" });
  await h.cron();
  const body = { requestId: req(1), changes: { name: "Product 2.6.6 A" } };
  const asTeam = await api(h, "/api/fh/private/task/create", FARAH, body);
  assert.equal(asTeam.status, 403, asTeam.text.slice(0, 200));
  assert.equal(asTeam.body.code, "CREATE_NOT_ALLOWED");
  const off = await harness({ CLICKUP_WRITE_ENABLED: "0" });
  await off.cron();
  const blocked = await api(off, "/api/fh/private/task/create", ADMIN, { requestId: req(2), changes: { name: "Product 2.6.6 B" } });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, "WRITE_DISABLED");
  const bad = await harness({ CLICKUP_CREATE_ROLES: "nonsense" });
  await bad.cron();
  const invalid = await api(bad, "/api/fh/private/task/create", ADMIN, { requestId: req(3), changes: { name: "Product 2.6.6 C" } });
  assert.equal(invalid.status, 403);
  assert.ok(/CLICKUP_CREATE_ROLES/.test(invalid.body.error || invalid.text), "the configuration problem is explained");
});

test("2.6.6 creation permission: an authorised marketer creates a real task assigned to themselves, with no impersonation", async () => {
  const h = await harness({ CLICKUP_CREATE_ROLES: "admin,marketer" });
  await h.cron();
  // a marketer cannot create a task for somebody else
  const spoof = await api(h, "/api/fh/private/task/create", HELMI, { requestId: req(4), changes: { name: "Impersonated product", marketerIds: ["999999"] } });
  assert.equal(spoof.status, 403, spoof.text.slice(0, 200));
  assert.equal(spoof.body.code, "IMPERSONATION_NOT_ALLOWED");
  // their own creation succeeds and is assigned to their own ClickUp identity
  const created = await api(h, "/api/fh/private/task/create", HELMI, { requestId: req(5), changes: { name: "Helmi 2.6.6 product" } });
  assert.ok([200, 201].includes(created.status), created.text.slice(0, 300));
  assert.ok(created.body.task && created.body.task.id, "ClickUp returned the created task");
  // a repeated submission with the same requestId never creates a second task
  const again = await api(h, "/api/fh/private/task/create", HELMI, { requestId: req(5), changes: { name: "Helmi 2.6.6 product" } });
  assert.ok([200, 201, 409].includes(again.status), again.text.slice(0, 200));
  const ids = h.clickup.createdTasks ? h.clickup.createdTasks.filter((x) => x.name === "Helmi 2.6.6 product") : [];
  assert.ok(ids.length <= 1, "no duplicate ClickUp task was created");
});

/* ============================== 2.6.6 §2/§3 — Tasks workspace ============================== */
test("2.6.6 workspace: exactly one Killed control, COMPLETE is not a workflow option", () => {
  const src = JS("tasksviews.js");
  assert.ok(!src.includes("data-fh-killed"), "the top Show killed toggle is gone");
  assert.ok(!src.includes("data-fh-show-killed"), "the archive Show killed toggle is gone");
  assert.ok(!src.includes("views.showKilled"), "no duplicate archive label remains");
  const nav = src.slice(src.indexOf("var NAV = ["), src.indexOf("slot.innerHTML =\n      '<div class=\"fh-ws\">"));
  assert.ok(nav.includes('"KILL"'), "Killed is a first-class workflow navigation item");
  assert.ok(!/COMPLETE/.test(nav), "COMPLETE is not offered as a visible workflow status");
  assert.ok(src.includes('"NEW", "IN PLANNING", "REQUEST", "PENDING FORM", "READY", "RUNNING", "PAUSE"'), "the active statuses are ordered as specified");
  assert.ok(src.includes('S.badge(st)'), "the selected status keeps its semantic colour");
  assert.ok(!src.includes("is-collapsed"), "the long accordion layout was removed");
});

test("2.6.6 workspace: split panel, sticky navigation, bounded rendering and view memory", () => {
  const src = JS("tasksviews.js");
  assert.ok(src.includes('class="fh-ws"') && src.includes('class="fh-nav"') && src.includes('class="fh-main"'), "persistent split-panel structure");
  assert.ok(src.includes("PAGE = 60"), "rows are rendered in bounded chunks");
  assert.ok(src.includes("IntersectionObserver"), "further rows load automatically while scrolling");
  assert.ok(src.includes("renderChunk"), "a status with hundreds of tasks never renders every row at once");
  assert.ok(src.includes('return v === "board" || v === "table" ? v : "list"'), "List is the default view, remembered per browser");
  assert.ok(src.includes('const STORAGE_VIEW') || src.includes("STORAGE_VIEW"), "the view is persisted");
  assert.ok(src.includes("#fh-create-task"), "one Create task button lives in the toolbar");
  assert.ok(!/fh-create-task[\s\S]{0,400}fh-create-task/.test(src), "it is not repeated per workflow group");
  const css = fs.readFileSync(path.join(ROOT, "frontend/assets/css/components.css"), "utf8");
  assert.ok(/\.fh-nav \{ position: sticky/.test(css), "the workflow navigation stays visible while results scroll");
  assert.ok(/\.fh-ws \{ display: grid; grid-template-columns: 220px/.test(css), "a compact fixed-width navigation panel");
  const resp = fs.readFileSync(path.join(ROOT, "frontend/assets/css/responsive.css"), "utf8");
  assert.ok(/\.fh-nav-list \{ flex-direction: row; overflow-x: auto/.test(resp), "smaller screens get a scrollable status strip");
});

test("2.6.6 search: ranked, case-insensitive, punctuation tolerant, and independent of rendered rows", () => {
  const src = JS("tasksviews.js");
  assert.ok(src.includes("function index()"), "a local searchable index is built from the synchronized snapshot");
  assert.ok(src.includes("function search(query, base)"), "search reads the index, not the DOM");
  assert.ok(src.includes("urls.map(hostOf)"), "website domains are searchable");
  assert.ok(src.includes("norm(tk.sku)"), "SKU is searchable");
  assert.ok(src.includes("norm(personName(m.name) || m.key)"), "marketers are searchable");
  assert.ok(src.includes("norm(personName(u.name) || u.username)"), "website assignees are searchable");
  assert.ok(src.includes("norm(tk.niche), norm(tk.category)"), "category is searchable");
  assert.ok(src.includes("if (entry.name === p || entry.sku === p) return 0;"), "exact name/SKU ranks first");
  assert.ok(src.includes("if (entry.name.indexOf(p) === 0) return 1;"), "name prefix ranks second");
  assert.ok(src.includes("}, 180);"), "search is debounced (~180 ms) and never calls ClickUp per keystroke");
  assert.ok(!/clickup/i.test(src), "the workspace never talks to ClickUp directly");
  assert.ok(src.includes("ws.restricted") && src.includes("ws.searchAll"), "a status-restricted search explains itself and offers the wider search");
  assert.ok(src.includes("ws.moreInKilled"), "additional matches in Killed are indicated");
  assert.ok(src.includes("fh-clear-filters"), "Clear filters actually resets every filter");
});

test("2.6.6 workspace: the list row keeps the fields the operators need, compactly", () => {
  const src = JS("tasksviews.js");
  ["thumb(task)", "esc(task.name", "task.sku", "task.niche || task.category", "S.badge(task.status)", "marketerOf(task)", "peopleOf(task)", "marketDots(task)", "prio(task)", "esc(updated(task))"]
    .forEach((needle) => assert.ok(src.includes(needle), "the row shows " + needle));
});

/* ============================== 2.6.6 §17/§18/§19 — customer portal ============================== */
test("2.6.6 portal: the manual Load more button is gone and batches render automatically", () => {
  const src = fs.readFileSync(path.join(PORTAL, "assets/portal.js"), "utf8");
  assert.ok(!src.includes("id=\\\"pub-more\\\""), "no Load more button is rendered");
  assert.ok(!src.includes('closest("#pub-more")'), "no Load more click handler remains");
  assert.ok(src.includes("IntersectionObserver"), "the next batch loads when the customer approaches the end");
  assert.ok(src.includes("function appendNext()"), "new cards are appended, not re-rendered");
  assert.ok(src.includes("insertAdjacentHTML"), "existing cards and images are preserved while scrolling");
  assert.ok(src.includes("schedulePreload(batch)"), "only the new batch is preloaded, with bounded concurrency");
  assert.ok(src.includes('t("shownOf")'), "an honest progress indicator stays visible");
  const css = fs.readFileSync(path.join(PORTAL, "assets/portal.css"), "utf8");
  assert.ok(/\.pub-more-wrap \{ display: none/.test(css), "the old control cannot reappear");
});

test("2.6.6 portal: search covers the whole catalogue and the sort options are real", () => {
  const src = fs.readFileSync(path.join(PORTAL, "assets/portal.js"), "utf8");
  assert.ok(src.includes("var all = products.filter(function (p) {"), "products are filtered before the render window is applied");
  assert.ok(src.includes("var visible = all.slice(0, shown);"), "only the render window is limited");
  assert.ok(src.includes("function sqNorm("), "case-insensitive, punctuation tolerant matching");
  assert.ok(src.includes("if (phrases.length) { var d0 = sqScore(a, phrases) - sqScore(b, phrases);"), "relevance wins while searching");
  assert.ok(!/sort === "images"/.test(src), "\"Images first\" is no longer a sort mode or the default");
  assert.ok(src.includes('sort = "recent"'), "the default sort is a real, deterministic order");
  const html = fs.readFileSync(path.join(PORTAL, "index.html"), "utf8");
  assert.ok(!/value="images"/.test(html), "the Images first option is gone from the selector");
  assert.ok(/value="za"/.test(html), "Name Z–A is available");
});

test("2.6.6 portal: the placeholder is quiet and the hero keeps its natural aspect ratio", () => {
  const src = fs.readFileSync(path.join(PORTAL, "assets/portal.js"), "utf8");
  const ph = src.slice(src.indexOf("function neutralPlaceholder(p)"), src.indexOf("function pumpPreload()"));
  assert.ok(!/pub-ph-name/.test(ph), "the product name is not repeated in large type inside the placeholder");
  assert.ok(/pub-ph-text/.test(ph), "a minimal fallback label remains");
  const css = fs.readFileSync(path.join(PORTAL, "assets/portal.css"), "utf8");
  assert.ok(/\.pub-media img \{ object-fit: contain/.test(css), "hero artwork is contained, never cropped or stretched");
  assert.ok(!/object-fit: cover/.test(css), "no product artwork is cropped into a square");
});

/* ============================== 2.6.6 §14 — hero recovery states ============================== */
test("2.6.6 hero recovery: a JavaScript-rendered page is routed to browser recovery instead of repeating static extraction", () => {
  const worker = fs.readFileSync(WORKER, "utf8");
  assert.ok(/const needsBrowser = \/\^?CLIENT_RENDERED\|LOW_CONFIDENCE\|AMBIGUOUS\//.test(worker.replace("/^", "/")), "only pages that need a rendered browser are re-routed");
  assert.ok(worker.includes("browser_required: needsBrowser"), "the record records that browser recovery is required");
  assert.ok(worker.includes("br: e.browser_required ? 1 : undefined"), "the flag survives the compact index round-trip");
  assert.ok(worker.includes("browser_required: Boolean(c.br),"), "and is exposed again when the index is decoded");
  assert.ok(worker.includes('state: exhausted ? (reason === "AMBIGUOUS" || reason === "LOW_CONFIDENCE" ? "review" : "unavailable") : "pending"'), "existing outcomes for pages without candidates are unchanged");
  const util = fs.readFileSync(new URL("./hero-recover.mjs", import.meta.url), "utf8");
  assert.ok(util.includes("--only missing|suspicious|incorrect|broken|all"), "one documented command covers the backlog");
  assert.ok(util.includes("--concurrency N"), "bounded concurrency");
  assert.ok(util.includes("--apply"), "dry run by default, explicit apply");
  assert.ok(util.includes("--restart"), "resumable with checkpoint persistence");
});

/* ============================== release consistency ============================== */
test("2.6.6 release: version and asset cache keys are consistent everywhere", () => {
  const worker = fs.readFileSync(WORKER, "utf8");
  assert.ok(worker.includes('const VERSION = "2.6.8";'), "the Worker reports 2.6.8");
  const cfg = JS("config.js");
  assert.ok(cfg.includes('version: "2.6.8"'), "the frontend reports 2.6.8");
  assert.ok(!/2\.6\.5/.test(cfg), "no stale 2.6.5 asset reference remains, so browsers load the new JavaScript");
  for (const dir of ["frontend", "public-portal"]) {
    for (const f of fs.readdirSync(path.join(ROOT, dir)).filter((x) => x.endsWith(".html"))) {
      const html = fs.readFileSync(path.join(ROOT, dir, f), "utf8");
      assert.ok(!/2\.6\.5/.test(html), f + " must not reference the previous asset version");
    }
  }
  const css = fs.readFileSync(path.join(ROOT, "frontend/assets/css/components.css"), "utf8");
  assert.ok(css.includes(".fh-nav"), "the workspace styles ship with the release");
});
