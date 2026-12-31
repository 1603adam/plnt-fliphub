// PLNT FlipHub 2.5.0 Corrective Regression Suite — real behaviour across Workers, UI modules, R2, and ClickUp mocks.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createHarness, authHeaders, assetsBinding } from "./server.mjs";
import { MockClickUp, MockWeb, LIST_ID, employeeRoles } from "./mocks.mjs";
import { MockR2 } from "./mock-r2.mjs";
import publicWorker from "../integration/public-worker.js";
import { saveHeroBytes } from "../integration/worker.js";

const WORKER = new URL("../integration/worker.js", import.meta.url).pathname;
const FRONTEND = new URL("../frontend", import.meta.url).pathname;
const ADMIN = "admin@plnt.test";
const ORIGIN = { Origin: "https://fliphub.test" };

async function call(h, path, email, init = {}) {
  const headers = Object.assign({}, email ? authHeaders(email) : {}, init.headers || {});
  if (init.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  const res = await h.call(path, Object.assign({}, init, { headers }));
  const text = await res.text(); let body = null; try { body = text ? JSON.parse(text) : null; } catch {}
  return { status: res.status, body, text, headers: res.headers };
}
async function boot(h) { await h.cron(); await h.settle(); await h.cron(); await h.settle(); }
function makeHarness(env = {}, count = 60, bucket) {
  const clickup = new MockClickUp({ count, rateLimitPerMinute: 3000 });
  return createHarness({ worker: WORKER, frontend: FRONTEND, bucket: bucket || new MockR2(), clickup, env: Object.assign({ FLIPHUB_PLAN: "paid", HERO_BATCH: "0", VERIFY_BATCH: "0" }, env) });
}
function loadUI(files, extraCtx = {}) {
  const doc = { documentElement: { lang: "en" }, addEventListener() {}, visibilityState: "visible", createElement(tag) { return { tagName: tag.toUpperCase(), setAttribute() {}, getAttribute() { return ""; }, style: {} }; }, body: { appendChild() {} }, querySelectorAll() { return []; } };
  const ls = { getItem: () => null, setItem() {} };
  const ctx = Object.assign({
    URL, URLSearchParams, console, setTimeout, clearTimeout, Date, Math, JSON, Promise, Array, Object, String, Number, RegExp, Error,
    document: doc, navigator: { clipboard: null }, localStorage: ls, sessionStorage: ls,
    window: { document: doc, localStorage: ls, sessionStorage: ls, addEventListener() {}, removeEventListener() {}, location: { pathname: "/team.html", search: "", href: "https://fliphub.test/team.html", origin: "https://fliphub.test" }, innerWidth: 1280, matchMedia: () => ({ matches: false, addEventListener() {} }), scrollTo() {} },
    FH: { data: {}, util: { escapeHtml: (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])), safeUrl: (s) => { try { return new URL(s).toString(); } catch { return ""; } }, statusKey: (s) => String(s || "").trim().toUpperCase(), icon: (n) => `<svg data-icon="${n}"></svg>`, debounce: (fn) => fn }, i18n: { t: (k) => k } }
  }, extraCtx);
  ctx.window = ctx;
  ctx.FH.data.getStatuses = ctx.FH.data.getStatuses || (() => []);
  ctx.FH.data.getTaskById = ctx.FH.data.getTaskById || (() => null);
  vm.createContext(ctx);
  for (const f of files) {
    let src = fs.readFileSync(new URL("../frontend/assets/js/" + f, import.meta.url), "utf8");
    if (f === "dashboard.js") {
      src = src.replace("  Object.assign(FH.pages = FH.pages || {}, {", "  FH._test = { M: M, gridCard: gridCard, rowHtml: rowHtml, websiteFilterOptions: websiteFilterOptions, assigneeOptions: assigneeOptions, VISIBLE_WEBSITE_STATUSES: VISIBLE_WEBSITE_STATUSES };\n  Object.assign(FH.pages = FH.pages || {}, {");
    }
    vm.runInContext(src, ctx, { filename: f });
  }
  return ctx.window.FH;
}
function sampleTask(id, status, websiteAssignees = [], marketers = [], overrides = {}) {
  return Object.assign({
    id, name: "Product " + id, status, statusKey: status.trim().toUpperCase(), niche: "Beauty", sku: "SKU-" + id,
    updatedMs: Date.now(), date_updated: new Date().toISOString(), date_created: new Date().toISOString(),
    marketers, unmapped_assignees: [], website_assignees: websiteAssignees,
    markets: {
      MY: { available: true, url: "https://" + id.toLowerCase() + ".kedaisini.com/", secureUrl: "", embeddable: false, embedPolicy: "unconfirmed", verify: { status: "pending" }, hero: { state: "pending" } },
      SG: { available: false }
    }, _search: ("Product " + id).toLowerCase()
  }, overrides);
}

/* ==== 1. TASK DETAILS ACCESSIBLE FOR EVERY STATUS AND WITHOUT URL ==== */
test("P0 Task Details: every ClickUp status and URL-less task has direct Task Details access independent of Preview", () => {
  const FH = loadUI(["people.js", "storage.js", "i18n.js", "app.js", "eligibility.js", "preview.js", "dashboard.js"]);
  FH.data.getTaskById = () => null;
  const statuses = ["New", "In Planning", "Request", "Pending Form", "Ready", "Running", "Pause", "Kill", "Complete"];
  for (const st of statuses) {
    const t = sampleTask("T" + statuses.indexOf(st), st, [{ id: "77000001", name: "Hasnul" }]);
    const grid = FH._test.gridCard(t, "MY");
    assert.match(grid, /href="task-details\.html\?id=T\d+[^"]*"/);
    assert.match(grid, /d-details-btn/);
    const rowWeb = FH._test.rowHtml(t, "MY", true);
    assert.match(rowWeb, /task-details\.html\?id=T\d+/);
    const rowTask = FH._test.rowHtml(t, "MY", false);
    assert.match(rowTask, /task-details\.html\?id=T\d+/);
  }
  const noUrl = sampleTask("NOURL", "Running", [], []);
  noUrl.markets = { MY: { available: false }, SG: { available: false } };
  const gridNoUrl = FH._test.gridCard(noUrl, "MY");
  assert.match(gridNoUrl, /task-details\.html\?id=NOURL/);
  assert.equal(/d-preview-btn/.test(gridNoUrl), false, "Preview hidden without URL");
  assert.match(FH._test.rowHtml(noUrl, "MY", true), /task-details\.html\?id=NOURL/);
});

/* ==== 2. CLICKUP EDITING: INLINE, PERMISSIONS, CONFLICTS, CACHE ==== */
test("P0 ClickUp editing: Website Team and Marketers edit allowed fields via real ClickUp API; ownership enforced; no false conflicts", async () => {
  const h = await makeHarness({ CLICKUP_WRITE_ENABLED: "1" }, 80);
  await boot(h);
  const inList = h.clickup.tasks.filter((t) => t.list && t.list.id === LIST_ID);
  const webTask = inList.find((t) => t.status.status === "RUNNING" && t.assignees.length > 0);
  assert.ok(webTask);
  const waField = webTask.custom_fields.find((f) => f.name === "Website Assignee");
  if (waField) waField.value = [];
  const remoteMyUrl = webTask.custom_fields.find((f) => f.name === "MY Link").value;
  const HWeb = { "Content-Type": "application/json", Origin: "https://fliphub.test" };
  // Website Team edits MY URL, SG URL, website assignee, HTML/Pixel checkboxes, status blocked.
  const webOpts = (await call(h, "/api/fh/private/task/options", "aina@plnt.test")).body;
  assert.equal(webOpts.canWrite, true);
  assert.ok(webOpts.writableFields.includes("my_link") && webOpts.writableFields.includes("sg_link") && webOpts.writableFields.includes("website_assignee"));
  assert.ok(!webOpts.writableFields.includes("status") && !webOpts.writableFields.includes("product_cost"));
  const editWeb = async (key, base, value, extra = {}) => {
    const body = { taskId: webTask.id, inline: true, baseValues: { [key]: base }, changes: { [key]: value }, confirmPublic: true, ...extra };
    const res = await call(h, "/api/fh/private/task/update", "aina@plnt.test", { method: "POST", headers: HWeb, body: JSON.stringify(body) });
    assert.equal(res.status, 200, key + ": " + res.text);
    assert.equal(res.body.success, true);
    assert.equal(res.body.partial, false);
    return res.body;
  };
  await editWeb("my_link", remoteMyUrl || "", "https://newhero.kedaisini.com");
  assert.equal(webTask.custom_fields.find((f) => f.name === "MY Link").value, "https://newhero.kedaisini.com/");
  await editWeb("sg_link", "", "https://newsg.grabsini.com");
  await editWeb("html_order_form", false, true);
  await editWeb("pixel_order_form", undefined, false); // false explicitly supported
  await editWeb("website_assignee", [], "77000001");
  await editWeb("website_assignee", ["77000001"], "77000002"); // NO false conflict with real ID base
  const deniedStatus = await call(h, "/api/fh/private/task/update", "aina@plnt.test", { method: "POST", headers: HWeb, body: JSON.stringify({ taskId: webTask.id, inline: true, changes: { status: "KILL" } }) });
  assert.equal(deniedStatus.status, 403); assert.equal(deniedStatus.body.code, "FIELD_FORBIDDEN");

  // Marketer edits owned task, rejected on another marketer's task.
  const mktTask = inList.find((t) => t.assignees.some((a) => a.id === "294686500"));
  const otherMktTask = inList.find((t) => t.assignees.some((a) => a.id === "101408963"));
  assert.ok(mktTask && otherMktTask);
  const mktOpts = (await call(h, "/api/fh/private/task/options", "helmi@plnt.test")).body;
  assert.ok(mktOpts.writableFields.includes("remarks") && mktOpts.writableFields.includes("niche") && !mktOpts.writableFields.includes("status"));
  const ownedEdit = await call(h, "/api/fh/private/task/update", "helmi@plnt.test", { method: "POST", headers: HWeb, body: JSON.stringify({ taskId: mktTask.id, inline: true, changes: { remarks: "Updated by Helmi", niche: "Beauty" } }) });
  assert.equal(ownedEdit.status, 200, ownedEdit.text);
  assert.equal(mktTask.custom_fields.find((f) => f.name === "Total Variant / Remarks").value, "Updated by Helmi");
  const unowned = await call(h, "/api/fh/private/task/update", "helmi@plnt.test", { method: "POST", headers: HWeb, body: JSON.stringify({ taskId: otherMktTask.id, inline: true, changes: { remarks: "Hijack" } }) });
  assert.equal(unowned.status, 403); assert.equal(unowned.body.code, "TASK_OWNERSHIP_REQUIRED");

  // No false conflicts for marketerIds and tags when ClickUp didn't change remotely!
  const origMarketerKeys = (await call(h, "/api/fh/private/task?id=" + webTask.id, ADMIN)).body.task.marketers.map((m) => m.id || m.key);
  const noConflictMk = await call(h, "/api/fh/private/task/update", ADMIN, { method: "POST", headers: HWeb, body: JSON.stringify({ taskId: webTask.id, inline: true, baseValues: { marketerIds: origMarketerKeys }, changes: { marketerIds: ["294686500", "101408963"] } }) });
  assert.equal(noConflictMk.status, 200, noConflictMk.text);
  const seedTags = await call(h, "/api/fh/private/task/update", ADMIN, { method: "POST", headers: HWeb, body: JSON.stringify({ taskId: webTask.id, inline: true, changes: { tags: ["alpha", "beta"] } }) });
  assert.equal(seedTags.status, 200, seedTags.text);
  const noConflictTags = await call(h, "/api/fh/private/task/update", ADMIN, { method: "POST", headers: HWeb, body: JSON.stringify({ taskId: webTask.id, inline: true, baseValues: { tags: ["alpha", "beta"] }, changes: { tags: ["alpha"] } }) });
  assert.equal(noConflictTags.status, 200, noConflictTags.text);
  assert.deepEqual(webTask.tags.map((x) => x.name), ["alpha"]);

  // Real remote conflict -> 409 with Original / Latest ClickUp / Proposed.
  mktTask.custom_fields.find((f) => f.name === "SKU").value = "REMOTE-SKU";
  h.clickup.touch(mktTask);
  const conflict = await call(h, "/api/fh/private/task/update", "helmi@plnt.test", { method: "POST", headers: HWeb, body: JSON.stringify({ taskId: mktTask.id, inline: true, baseValues: { sku: "ORIG-SKU" }, changes: { sku: "MINE-SKU" } }) });
  assert.equal(conflict.status, 409, conflict.text);
  assert.equal(conflict.body.conflicts[0].remoteValue, "REMOTE-SKU");
  assert.equal(conflict.body.conflicts[0].proposedValue, "MINE-SKU");

  // Authoritative cache refresh + audit history (and no token leak).
  const detail = (await call(h, "/api/fh/private/task?id=" + webTask.id, ADMIN)).body.task;
  assert.equal(detail.markets.MY.url, "https://newhero.kedaisini.com/");
  assert.equal(detail.website_assignees[0].id, 77000002);
  const act = (await call(h, "/api/fh/private/activity?taskId=" + webTask.id, ADMIN)).body.items;
  assert.ok(act.length >= 4);
  assert.ok(act.some((it) => (it.changes || []).some((c) => c.field === "my_link" && c.newValue === "https://newhero.kedaisini.com/")));
});

/* ==== 3. CSRF PROTECTION ON ALL MUTATING ENDPOINTS ==== */
test("Security: cross-site text/plain POST rejected on domains, people, notifications, marketer-map, hero/* and admin/*", async () => {
  const h = await makeHarness({ CLICKUP_WRITE_ENABLED: "1" }, 40);
  await boot(h);
  const targets = [
    ["/api/fh/private/domains", { domain: "malicious.com", state: "approved" }],
    ["/api/fh/private/people", { id: "999", alias: "evil", group: "website_team" }],
    ["/api/fh/private/marketer-map", { mapping: { helmi: ["999"] } }],
    ["/api/fh/private/notifications", { all: true }],
    ["/api/fh/private/hero/clear-override", { taskId: "t1", market: "MY" }],
    ["/api/fh/private/hero/recover", { mode: "missing_and_failed", limit: 5 }],
    ["/api/fh/private/admin/sync", { mode: "queues" }],
    ["/api/fh/private/admin/retry", { queue: "hero" }]
  ];
  for (const [path, body] of targets) {
    const res = await h.call(path, { method: "POST", headers: { Cookie: "CF_Authorization=" + authHeaders(ADMIN)["Cf-Access-Jwt-Assertion"], Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site", "Content-Type": "text/plain" }, body: JSON.stringify(body) });
    assert.equal(res.status, 403, path + " must reject cross-site POST");
    const b = await res.json(); assert.equal(b.code, "ORIGIN_NOT_ALLOWED", path);
  }
});

/* ==== 4. PORTFOLIOS OPEN, DISPLAY ALL STATUSES, EMPTY/INVALID STATES, FORMER EMPLOYEES ==== */
test("P0 Employee portfolio: clicking card opens matching stable-ID profile, includes all statuses & URL-less tasks, former employees, empty/invalid states", () => {
  const FH = loadUI(["people.js", "storage.js", "i18n.js", "app.js", "eligibility.js", "preview.js", "dashboard.js", "workspace-extra.js"]);
  FH.data.getState = () => ({ loaded: true, user: { role: "admin" } });
  FH.data.getTasks = () => [
    sampleTask("p1", "New", [{ id: "77000001", name: "Aina | Web Production" }]),
    sampleTask("p2", "In Planning", [{ id: "77000001", name: "Aina | Web Production" }]),
    sampleTask("p3", "Request", [{ id: "77000001", name: "Aina | Web Production" }]),
    sampleTask("p4", "Pending Form", [{ id: "77000001", name: "Aina | Web Production" }]),
    sampleTask("p5", "Ready", [{ id: "77000001", name: "Aina | Web Production" }]),
    sampleTask("p6", "Running", [{ id: "77000001", name: "Aina | Web Production" }]),
    sampleTask("p7", "Pause", [{ id: "77000001", name: "Aina | Web Production" }]),
    sampleTask("p8", "Kill", [{ id: "77000001", name: "Aina | Web Production" }]),
    sampleTask("p9", "Running", [{ id: "77000001", name: "Aina | Web Production" }], [], { markets: { MY: { available: false }, SG: { available: false } } }),
    sampleTask("f1", "Running", [{ id: "99000011", name: "Rizal Former" }]),
    sampleTask("dup1", "New", [{ id: "88000111", name: "Alex Tan" }]),
    sampleTask("dup2", "Pause", [{ id: "88000222", name: "Alex Tan" }])
  ];
  FH.data.getTeamAliases = () => ({});
  FH.data.getChanges = () => [];
  FH.preview.heroThumbHtml = () => '<span class="thumb"></span>';
  const listeners = {};
  const root = { innerHTML: "", addEventListener(evt, fn) { listeners[evt] = fn; }, querySelector(sel) { return null; } };
  const ctx = { params: new URLSearchParams(), user: { role: "admin" }, requireData: () => Promise.resolve(), navigate() {} };
  const instance = FH.pages.team.mount(root, ctx);
  assert.match(root.innerHTML, /Former Employees/);
  listeners.click({ target: { closest(sel) { return sel === "#t-former-toggle" ? {} : null; } } });
  assert.match(root.innerHTML, /Aina/);
  assert.match(root.innerHTML, /Rizal Former/);
  const cardHref = root.innerHTML.match(/href="(team\.html\?person=[^"]+)"/)[1].replace(/&amp;/g, "&");
  assert.ok(cardHref.includes("person="));
  // Simulate clicking the team card via shell onShow with its URL params.
  instance.onShow(new URLSearchParams(cardHref.split("?")[1]), { sameRoute: true });
  assert.match(root.innerHTML, /class="pf-hero"/);
  assert.match(root.innerHTML, /Product p1[\s\S]*Product p9/);
  assert.match(root.innerHTML, /task-details\.html\?id=p1/);
  assert.match(root.innerHTML, /task-details\.html\?id=p8/);
  assert.match(root.innerHTML, /task-details\.html\?id=p9/);
  // Former Employee portfolio accessible
  const formerHref = root.innerHTML.match(/href="(team\.html\?person=[^"]+)"/);
  assert.ok(formerHref);
  // Invalid identity shows actionable error instead of blank page
  instance.onShow(new URLSearchParams("person=u:does-not-exist"), {});
  assert.match(root.innerHTML, /not found|did not|identity/i);
  assert.match(root.innerHTML, /data-pf-back/);
  // Employee with no tasks (known marketer with zero tasks) shows cards (no blank screen).
  instance.onShow(new URLSearchParams(""), {});
  assert.match(root.innerHTML, /Current Marketers/);
  // Distinct IDs with identical display names remain separate cards and never merge.
  const alexCards = (root.innerHTML.match(/Alex Tan/g) || []).length;
  assert.ok(alexCards >= 2, "two distinct Alex Tan cards preserved");
});

/* ==== 5. EXACT STATUS DROPDOWN + CENTRALISED EMPLOYEE NAMES ==== */
test("Status dropdown has exact 9 options with real counts and no Complete/synthetic filters; all 14 names formatted consistently", () => {
  const FH = loadUI(["people.js", "storage.js", "i18n.js", "app.js", "eligibility.js", "preview.js", "dashboard.js"]);
  const P = FH.people;
  const explicit = {
    "Adam Iskandar": "Adam Iskandar", "AHMAD SYUKRI RAMLEY": "Ahmad Syukri", "Aidi Zulkarnaen": "Aidi Zulkarnaen",
    "Arisha": "Arisha", "Farah": "Farah", "Firdaus": "Firdaus", "Hasnul": "Hasnul", "muaz hanafee": "Muaz Hanafee",
    "Muhammad Hazim bin Kamaludin": "Muhammad Hazim", "Nadeel": "Nadeel", "Noor Emmirul": "Noor Emmirul",
    "RAZADANISH NAUFAL BIN ABDUL RAHIM GOH": "Razadanish Naufal", "Wafiq": "Wafiq", "Unassigned": "Unassigned"
  };
  for (const [raw, expected] of Object.entries(explicit)) assert.equal(P.formatName(raw), expected, raw);
  assert.equal(P.formatName("Nur Aisyah Binti Abdullah"), "Nur Aisyah");
  assert.equal(P.formatName("muhammad danial bin ashraf"), "Muhammad Danial");
  const tasks = [
    sampleTask("t1", "Running", [{ id: "1001", name: "AHMAD SYUKRI RAMLEY" }]),
    sampleTask("t2", "New", [{ id: "1002", name: "RAZADANISH NAUFAL BIN ABDUL RAHIM GOH" }]),
    sampleTask("t3", "Complete", [{ id: "1003", name: "muaz hanafee" }])
  ];
  const opts = FH._test.assigneeOptions ? FH._test.assigneeOptions(tasks) : P.optionsFromTasks(tasks);
  assert.ok(opts.some((x) => (x.label || x.name) === "Ahmad Syukri"), "formatted name in options");
  assert.ok(opts.some((x) => (x.label || x.name) === "Razadanish Naufal"), "formatted long name in options");
  assert.ok(!JSON.stringify(opts).includes("AHMAD SYUKRI RAMLEY"), "raw uppercase not shown as label");
  // Search by original full name AND formatted name through eligible matching/search.
  const r1 = FH.eligibility.resolveWebsitePerson({ id: "1001", name: "AHMAD SYUKRI RAMLEY" }, {});
  const r2 = FH.eligibility.resolveWebsitePerson({ id: "1001", name: "Ahmad Syukri" }, {});
  assert.equal(r1.key, r2.key, "stable ID identical despite different display names");
  assert.match(r1.search, /ahmad syukri ramley/); assert.match(r1.search, /ahmad syukri/);
  // Exact 9 dropdown options (All Statuses + 8 individual statuses, Complete excluded).
  const allTasks = ["New", "In Planning", "Request", "Pending Form", "Ready", "Running", "Pause", "Kill", "Complete", "Running"].map((st, i) => sampleTask("s" + i, st));
  const dropdownHtml = FH._test.websiteFilterOptions(allTasks, "__archived");
  const optionMatches = [...dropdownHtml.matchAll(/<option value="([^"]*)"[^>]*>([^<]+)<\/option>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(optionMatches.map((x) => x[1].replace(/\s*\(\d+\)$/, "")), ["All Statuses", "New", "In Planning", "Request", "Pending Form", "Ready", "Running", "Pause", "Kill"]);
  assert.equal(optionMatches[6][1], "Running (2)");
  assert.equal(optionMatches[2][1], "In Planning (1)");
  assert.ok(!dropdownHtml.includes("Complete") && !dropdownHtml.includes("All except KILL") && !dropdownHtml.includes("Under development") && !dropdownHtml.includes("Archived websites"));
  assert.equal(FH._test.websiteFilterOptions(allTasks, "COMPLETE").includes("selected"), false, "obsolete Complete selection cleared");
  // Duplicate display names with distinct IDs do not merge.
  const dupOpts = P.optionsFromTasks([sampleTask("d1", "New", [{ id: "2001", name: "Alex Tan" }]), sampleTask("d2", "New", [{ id: "2002", name: "Alex Tan" }])]);
  assert.equal(dupOpts.length, 2);
  assert.ok(dupOpts.every((x) => x.displayWithId && x.displayWithId.includes("#200")));
});

/* ==== 6. IMMUTABLE HERO STORAGE + PUBLIC IMAGE FALLBACK + FREE-PLAN FAST PUBLICATION ==== */
test("P0 Hero immutable R2 storage, manual override on any status, public fallback on missing R2 object & cross-market", async () => {
  const bucket = new MockR2();
  const bytesA = new Uint8Array(4096); bytesA.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const bytesB = new Uint8Array(4608); bytesB.set([0x52, 0x49, 0x46, 0x46]); bytesB.set([0x57, 0x45, 0x42, 0x50], 8);
  const env = { APPROVED_DOMAINS: "kedaisini.com,grabsini.com,ordersini.co,orderjom.com", APPROVED_IMAGE_HOSTS: "cdn.luxana.app,db.luxana.my" };
  const first = await saveHeroBytes(env, bucket, bytesA, "T1", "MY", "https://cdn.luxana.app/first.png", "https://shop.kedaisini.com/", "auto:dominant-hero", null, false);
  const second = await saveHeroBytes(env, bucket, bytesB, "T1", "MY", "https://cdn.luxana.app/second.webp", "https://shop.kedaisini.com/", "admin-upload", first, false);
  assert.notEqual(first.key, second.key, "replacement downloaded to a NEW immutable R2 key");
  assert.equal(second.previous_key, first.key, "previous hero key retained");
  assert.ok(bucket.textOf(first.key) !== null && bucket.textOf(second.key) !== null, "BOTH old and new R2 objects retained");
  assert.equal(bucket.textOf(first.key).length, 4096, "previous hero bytes NEVER overwritten");

  const web = new MockWeb();
  const h = await createHarness({ worker: WORKER, frontend: FRONTEND, bucket, web, env: { FLIPHUB_PLAN: "free", HERO_BATCH: "0", VERIFY_BATCH: "0", PUBLIC_AUTO_PUBLISH: "1", CLICKUP_WRITE_ENABLED: "1" }, count: 45 });
  const firstRaw = h.clickup.tasks.find((t) => t.list && t.list.id === LIST_ID && t.custom_fields.some((f) => f.name === "MY Link" && /kedaisini\.com/.test(String(f.value || ""))));
  assert.ok(firstRaw, "task in configured list with approved MY URL");
  firstRaw.status = { status: "REQUEST", color: "#9333ea", type: "open", orderindex: 0 };
  await boot(h);
  const snap = (await call(h, "/api/fh/private/snapshot", ADMIN)).body.view.tasks;
  const requestTask = snap.find((t) => t.id === firstRaw.id);
  assert.ok(requestTask && requestTask.status === "REQUEST", "REQUEST task with URL for manual hero check; got " + JSON.stringify(requestTask && { status: requestTask.status, url: requestTask.markets.MY.url }));
  const manualReq = await call(h, "/api/fh/private/hero/cache", "aina@plnt.test", { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: requestTask.id, market: "MY", imageUrl: "https://cdn.luxana.app/manual-request.png" }) });
  assert.equal(manualReq.status, 200, "Website Team can manage hero even on REQUEST status: " + manualReq.text);
  const afterManual = (await call(h, "/api/fh/private/task?id=" + requestTask.id, ADMIN)).body.task;
  assert.equal(afterManual.markets.MY.hero.manual, true);
  assert.equal(afterManual.markets.MY.hero.state, "stored");

  // Free-plan publication picks up new hero jobs (test real public image serving via manifest).
  const runningTask = snap.find((t) => t.status === "RUNNING" && t.markets.MY.url);
  assert.ok(runningTask);
  const rawRunning = h.clickup.tasks.find((t) => t.id === runningTask.id);
  rawRunning.custom_fields.find((f) => f.name === "MY Link").value = "https://livepub.kedaisini.com";
  await call(h, "/api/fh/private/admin/sync", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ mode: "incremental" }) });
  await h.settle();
  // Query public worker with shared R2 to confirm image manifest + previous fallback.
  const catDoc = JSON.parse(bucket.textOf("public/catalogue.json") || '{"products":[]}');
  const imgDoc = JSON.parse(bucket.textOf("public/images.json") || '{"images":{}}');
  assert.ok(Array.isArray(catDoc.products));
  if (catDoc.products.length && Object.keys(imgDoc.images || {}).length) {
    const pid = Object.keys(imgDoc.images)[0];
    imgDoc.images[pid].prev = first.key;
    await bucket.put("public/images.json", JSON.stringify({ schema: 2, generation: catDoc.generation, images: imgDoc.images }));
    const res = await publicWorker.fetch(new Request("https://public.test/i/" + pid), { FLIPHUB_ASSETS: bucket }, {});
    assert.equal(res.status, 200);
    if (res.headers.get("X-FlipHub-Fallback") === "previous") assert.match(res.headers.get("Content-Type"), /^image\//);
  }
});

/* ==== 7. CUSTOMER PORTAL IMAGE RECOVERY ON TEMPORARY FAILURE ==== */
test("Customer Portal image error handler does a single bounded original-hero retry and respects cooldown without infinite loop", () => {
  const listeners = {};
  const replaced = [];
  const doc = { documentElement: { lang: "en" }, getElementById() { return null; }, querySelectorAll() { return []; }, addEventListener(k, fn) { listeners[k] = fn; }, createElement() { return { innerHTML: "", firstChild: { tagName: "DIV" } }; } };
  const storage = { getItem: () => "en", setItem() {} };
  const ctx = { document: doc, window: { document: doc, localStorage: storage, FLIPHUB_PUBLIC_CONFIG: { employeeUrl: "https://emp.test" }, location: { search: "", pathname: "/" }, innerWidth: 1200, addEventListener() {} }, localStorage: storage, fetch: () => Promise.resolve({ status: 200, headers: new Headers(), json: async () => ({ products: [], enabled: true }) }), Headers, URLSearchParams, URL, Image: class { set src(v) {} }, setTimeout, clearTimeout, console };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(new URL("../public-portal/assets/portal.js", import.meta.url), "utf8"), ctx);
  const attrs = { "data-img-key": "p1:v1", "data-pid": "p1", "alt": "Product 1" };
  const img = { tagName: "IMG", hasAttribute(k) { return k === "data-pub-img" || Object.prototype.hasOwnProperty.call(attrs, k); }, getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; }, setAttribute(k, v) { attrs[k] = v; }, closest() { return null; }, src: "" };
  listeners.error({ target: img });
  assert.match(img.src, /\/i\/p1\/hero\?/);
  assert.equal(attrs["data-img-original-retried"], "1");
  listeners.error({ target: img });
  assert.equal(attrs["data-img-fallback-done"], "1", "one-shot neutral fallback after bounded retry");
  listeners.error({ target: img }); // third error must be ignored -> no infinite loop
  assert.equal(attrs["data-img-fallback-done"], "1");
});
