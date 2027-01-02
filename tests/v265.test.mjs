// PLNT FlipHub 2.6.5 — regression tests for frictionless editing, automatic saving, anchored field selectors,
// status-based task views, the operational Overview dashboard and the hardened hero recovery security.
// Behavioural browser checks live in tests/e2e-265.mjs (Playwright / Chromium).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = new URL("..", import.meta.url).pathname;
const JS = (f) => fs.readFileSync(path.join(ROOT, "frontend/assets/js", f), "utf8");
const WORKER = new URL("../integration/worker.js", import.meta.url).pathname;

/* ---------------- harness: run the real frontend modules against a stubbed window ---------------- */
function makeWindow() {
  const store = new Map(), session = new Map();
  const win = {
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    sessionStorage: { getItem: (k) => (session.has(k) ? session.get(k) : null), setItem: (k, v) => session.set(k, String(v)), removeItem: (k) => session.delete(k) },
    addEventListener() {}, removeEventListener() {}, innerWidth: 1440, innerHeight: 900,
    requestAnimationFrame(fn) { return setTimeout(fn, 0); },
    document: { addEventListener() {}, removeEventListener() {}, documentElement: { lang: "en" }, body: { getAttribute: () => null } },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    setTimeout, clearTimeout, Date, JSON, Math, Object, Array, Promise, Error, isNaN, Number, String, Boolean, URL,
    FH: {}
  };
  win.window = win;
  return win;
}
/* The modules are plain IIFEs taking `window`; evaluating them in the host realm keeps every object and
   promise in one world, so assertions and awaited promises behave exactly like in the browser. */
function load(scripts) {
  const win = makeWindow();
  scripts.forEach((f) => { new Function("window", "document", JS(f))(win, win.document); });
  return win;
}

/* ============================== 1. automatic saving (PART B) ============================== */
let pending = [];
const micro = async () => { for (let i = 0; i < 4; i += 1) await Promise.resolve(); };
const J = (v) => JSON.stringify(v);
function queue(opts) {
  const w = load(["status.js", "fields.js"]);
  return w.FH.fields.createSaveQueue(Object.assign({ schedule: (fn) => { pending.push(fn); return pending.length; }, cancel: () => {} }, opts));
}
/* A controllable sender so responses can arrive in a realistic (and adversarial) order. */
function gatedQueue() {
  const gates = [];
  const q = queue({ send: (p) => new Promise((res, rej) => gates.push({ p, res, rej })) });
  return { q, gates };
}

test("2.6.5 autosave: pickers and toggles save immediately, text is debounced", async () => {
  const a = gatedQueue();
  const pick = a.q.draft("status", "RUNNING", undefined, "picker");
  await micro();
  assert.equal(a.gates.length, 1, "a picker saves immediately");
  assert.equal(a.q.state("status"), "saving");
  a.gates[0].res({ ok: true, value: "RUNNING" });
  await pick; await micro();
  assert.equal(a.q.state("status"), "saved");
  assert.equal(a.q.server("status"), "RUNNING");

  const b = gatedQueue();
  const typed = b.q.draft("sku", "PLNT-1", undefined, "text");
  await micro();
  assert.equal(b.gates.length, 0, "no request per keystroke");
  assert.equal(b.q.state("sku"), "dirty");
  assert.equal(b.q.pending("sku"), "PLNT-1");
  const flushFn = pending.shift();
  const flushed = flushFn();
  await micro();
  assert.equal(b.gates.length, 1, "one debounced flush happened");
  assert.equal(J(b.gates[0].p), J({ key: "sku", value: "PLNT-1", base: null }));
  b.gates[0].res({ ok: true, value: "PLNT-1" });
  await flushed; await typed;
  assert.equal(b.q.state("sku"), "saved");
  assert.equal(b.q.pendingKeys().length, 0);
});

test("2.6.5 autosave: an earlier response can never overwrite a newer draft", async () => {
  const { q, gates } = gatedQueue();
  const first = q.draft("sku", "v1", 0, "text");
  await micro();
  assert.equal(gates.length, 1);
  assert.equal(q.state("sku"), "saving");
  const second = q.draft("sku", "v2", 0, "text");   // a newer draft while request 1 is in flight
  assert.equal(q.pending("sku"), "v2", "newer intent is preserved, not dropped");
  gates[0].res({ ok: true, value: "v1" });          // the first response arrives
  await micro();                                    // the queued (newer) value is sent now
  assert.equal(gates.length, 2, "the newer value goes out once the first request has settled");
  assert.equal(gates[1].p.value, "v2");
  assert.equal(q.server("sku"), "v1", "the confirmed value is recorded");
  assert.notEqual(q.state("sku"), "saved", "not reported as saved while a newer value is pending");
  gates[1].res({ ok: true, value: "v2" });
  await first; await second; await micro();
  assert.equal(q.state("sku"), "saved");
  assert.equal(q.server("sku"), "v2");
  assert.equal(q.hasPending(), false);
});

test("2.6.5 autosave: a failed save keeps the intended value and retry resends exactly that", async () => {
  const { q, gates } = gatedQueue();
  const run = q.draft("remarks", "line one\nline two", 0, "area");
  await micro();
  gates[0].rej(Object.assign(new Error("HTTP 502"), { code: "UPSTREAM" }));
  await run; await micro();
  assert.equal(q.state("remarks"), "error");
  assert.equal(q.pending("remarks"), "line one\nline two", "the draft survives the failure");
  assert.ok(/502/.test(q.message("remarks")));
  const again = q.retry("remarks");
  await micro();
  assert.equal(gates.length, 2);
  assert.equal(gates[1].p.value, "line one\nline two", "retry resends the exact intended value");
  gates[1].res({ ok: true, value: "line one\nline two" });
  await again; await micro();
  assert.equal(q.state("remarks"), "saved");
  assert.equal(q.message("remarks"), "");
});

test("2.6.5 autosave: genuine conflicts are surfaced, never silently overwritten", async () => {
  const { q, gates } = gatedQueue();
  const run = q.draft("my_link", "https://kedaisini.com/a", 0, "text");
  await micro();
  gates[0].rej(Object.assign(new Error("Remote changed"), { code: "CONFLICT" }));
  await run; await micro();
  assert.equal(q.state("my_link"), "conflict");
  assert.equal(q.pending("my_link"), "https://kedaisini.com/a", "the intended value is kept for a deliberate decision");
  assert.ok(/Remote changed/.test(q.message("my_link")));
});

test("2.6.5 autosave: background synchronisation never interrupts or clobbers active typing", async () => {
  const { q, gates } = gatedQueue();
  const run = q.draft("niche", "beauty", 0, "text");
  await micro();
  assert.equal(gates.length, 1);
  // a background snapshot refresh reports a different server value while the request is out
  assert.equal(q.setServer("niche", "healthcare"), false, "the server value is not applied over an unsent change");
  assert.equal(q.server("niche"), null, "the confirmed value is still unknown");
  assert.equal(q.draftValue("niche"), "beauty", "the user's draft is untouched");
  gates[0].res({ ok: true, value: "beauty" });
  await run; await micro();
  assert.equal(q.server("niche"), "beauty");
  assert.equal(q.setServer("niche", "beauty"), true, "a confirmed value is adopted when nothing is pending");
  assert.equal(q.pendingKeys().length, 0);
});

test("2.6.5 autosave: several fields can be edited at once without losing information", async () => {
  const { q, gates } = gatedQueue();
  const runs = [q.draft("sku", "A", 0, "text"), q.draft("niche", "B", 0, "text"), q.draft("state_status", "MY", 0, "picker")];
  await micro();
  assert.equal(gates.length, 3, "three independent fields, three requests");
  assert.equal(J(gates.map((g) => g.p.key).sort()), J(["niche", "sku", "state_status"]));
  gates.forEach((g) => g.res({ ok: true, value: g.p.value }));
  await Promise.all(runs); await micro();
  assert.equal(q.hasPending(), false);
  assert.equal(J(q.dump().map((d) => d.state).sort()), J(["saved", "saved", "saved"]));
});

/* ============================== 2. anchored selectors (PART A §3-§6) ============================== */
test("2.6.5 anchored selectors: no checkbox inputs, options are checkmarked listbox rows", () => {
  const src = JS("fields.js");
  assert.ok(src.includes('role="option"'), "options are listbox rows");
  assert.ok(src.includes("fhsel-check"), "a checkmark indicator marks the selection");
  assert.ok(!/type="checkbox"/.test(src), "no visible checkbox inputs in the anchored selector");
  assert.ok(src.includes("fhsel-up") && src.includes("fhsel-right"), "the selector is clamped to the viewport");
  assert.ok(src.includes(".td-field, .td-edit-field, .fhsel-host"), "it is anchored inside the originating field wrapper");
});

test("2.6.5 marketer selector: the four current marketers, stable keys, Unassigned available", () => {
  const w = load(["status.js", "fields.js", "people.js"]);
  const F = w.FH.fields;
  const opts = F.marketerOptions([{ key: "helmi", name: "Helmi" }, { key: "qisaidi", name: "Qi Saidi" }, { key: "zulalif", name: "Zul Alif" }, { key: "akhmal", name: "Akhmal" }]);
  assert.equal(J(opts.map((o) => o.value)), J(["helmi", "qisaidi", "zulalif", "akhmal"]));
  const fallback = F.marketerOptions([]);
  assert.equal(fallback.length, 4);
  const groups = F.splitPickerGroups({ title: "Marketer", options: fallback.map((o) => ({ value: o.value, label: o.label })) }, "marketerIds");
  assert.ok(groups.some((g) => g.options.some((o) => o.value === "" && /unassigned/i.test(o.label))), "Unassigned is offered");
});

test("2.6.5 website assignee selector: current team first, former employees in a separate section, no duplicates", () => {
  const w = load(["status.js", "fields.js", "people.js", "eligibility.js"]);
  const F = w.FH.fields;
  const users = [
    { id: 11, name: "Hasnul" }, { id: 12, name: "Adam Iskandar" }, { id: 13, name: "Nadeel" },
    { id: 14, name: "Farah" }, { id: 15, name: "Arisha" },
    { id: 21, name: "Nurul | old account" }, { id: 22, name: "adam iskandar" }, { id: 23, name: "Syafiq (former)" }
  ];
  const split = F.splitPeople(users, {});
  assert.equal(split.all.length, 7, "differently spelled duplicates are not invented twice");
  assert.equal(J(split.current.map((u) => u.name)), J(["Hasnul", "Adam Iskandar", "Nadeel", "Farah", "Arisha"]));
  assert.ok(split.other.some((u) => /Nurul/.test(u.name)), "former employees are preserved, never dropped");
  assert.ok(split.other.some((u) => /Syafiq/.test(u.name)));
  const groups = F.splitPickerGroups({ title: "Website assignee", options: split.all.map((u) => ({ value: u.value, label: u.label })) }, "website_assignee");
  assert.equal(groups[0].label.length > 0, true);
  assert.ok(/current/i.test(groups[0].label), "the primary selector lists the current team");
  assert.ok(groups.some((g) => /other|former/i.test(g.label)), "Other / Former employees is a separate section");
});

/* ============================== 3. status system + group visibility (PART D) ============================== */
test("2.6.5 status colours are centralized, semantic and identical everywhere", () => {
  const w = load(["status.js"]);
  const S = w.FH.status;
  assert.equal(S.hex("NEW"), "#78828E");
  assert.equal(S.hex("IN PLANNING"), "#D97706");
  assert.equal(S.hex("REQUEST"), "#9333EA");
  assert.equal(S.hex("PENDING FORM"), "#DB2777");
  assert.equal(S.hex("READY"), "#2563EB");
  assert.equal(S.hex("RUNNING"), "#15966B");
  assert.equal(S.hex("PAUSE"), "#0891B2");
  assert.equal(S.hex("KILL"), "#DC2626");
  assert.equal(J(S.ORDER), J(["NEW", "IN PLANNING", "REQUEST", "PENDING FORM", "READY", "RUNNING", "PAUSE", "KILL"]));
  assert.ok(!S.ORDER.includes("COMPLETE"), "COMPLETE is not a redundant workflow category");
  assert.equal(S.isArchive("KILL"), true);
  assert.equal(S.isArchive("RUNNING"), false);
  assert.equal(S.COLLAPSED_DEFAULT["PAUSE"], true);
  assert.equal(S.COLLAPSED_DEFAULT["RUNNING"], false);
  // every badge carries an icon and a label as well as a colour
  const badge = S.badge("RUNNING");
  assert.ok(/fh-badge-icon/.test(badge) && /Running/.test(badge));
});

test("2.6.5 grouped list: distribution keeps the workflow order and counts every status exactly once", () => {
  const w = load(["status.js"]);
  const S = w.FH.status;
  const tasks = [
    { status: "Running" }, { status: "running" }, { status: "READY" }, { status: "new" },
    { status: "IN PLANNING" }, { status: "request" }, { status: "Pending Form" }, { status: "PAUSE" },
    { status: "KILL" }, { status: "COMPLETE" }, { status: "Todo" }
  ];
  const dist = S.distribution(tasks);
  const keys = dist.map((d) => d.status);
  assert.equal(J(keys), J(["NEW", "IN PLANNING", "REQUEST", "PENDING FORM", "READY", "RUNNING", "PAUSE", "KILL", "COMPLETE"]));
  assert.equal(dist.reduce((a, b) => a + b.count, 0), tasks.length, "no task is counted twice or lost");
  assert.equal(S.countTasks(tasks, "RUNNING"), 2);
});

test("2.6.5/2.6.6 the tasks workspace exists, remembers its view and keeps the table available", () => {
  const src = JS("tasksviews.js");
  assert.ok(src.includes('FH.storage.read(STORAGE_VIEW)'), "the selected view is remembered");
  assert.ok(src.includes('return v === "board" || v === "table" ? v : "list"'), "List is the default view");
  assert.ok(src.includes('FH.pages.tasks ='), "the Tasks page uses the workspace");
  assert.ok(src.includes("FH.directoryPage"), "the conventional table stays reachable");
  assert.ok(src.includes('data-fh-status-nav'), "the persistent workflow navigation renders the statuses");
  assert.ok(src.includes('data-fh-view'), "the compact view selector exists");
  assert.ok(src.includes("IntersectionObserver"), "rows are added in bounded chunks while scrolling");
  assert.ok(src.includes("moveStatus"), "board drag performs a real authorised update");
  assert.ok(src.includes("board.moveFailed"), "a rejected move returns the card to its confirmed lane");
});

/* ============================== 4. overview dashboard metrics (PART E) ============================== */
test("2.6.5 dashboard metrics count products once (never MY and SG twice) and agree with filters", () => {
  const w = load(["status.js", "fields.js", "people.js", "overview.js"]);
  const M = w.FH.metrics;
  const now = Date.parse("2027-01-15T00:00:00Z");
  const mk = (id, status, opts) => Object.assign({
    id: String(id), name: "Product " + id, status, statusKey: status, updatedMs: now - 1000,
    marketers: [], website_assignees: [], markets: {
      MY: { available: false, hero: { state: "pending" }, verify: { status: "missing" } },
      SG: { available: false, hero: { state: "pending" }, verify: { status: "missing" } }
    }
  }, opts || {});
  const tasks = [
    mk(1, "RUNNING", { marketers: [{ key: "helmi", name: "Helmi", confirmed: true }], website_assignees: [{ id: 12, name: "Adam Iskandar" }], due_date: "2027-01-10" }),
    mk(2, "RUNNING", { marketers: [{ key: "helmi", name: "Helmi", confirmed: true }] }),
    mk(3, "READY", { website_assignees: [{ id: 11, name: "Hasnul" }] }),
    mk(4, "REQUEST", { marketers: [{ key: "qisaidi", name: "Qi Saidi", confirmed: true }] }),
    mk(5, "IN PLANNING", {}),
    mk(6, "PENDING FORM", { website_assignees: [{ id: 15, name: "Arisha" }] }),
    mk(7, "PAUSE", {}),
    mk(8, "KILL", { website_assignees: [{ id: 13, name: "Nadeel" }] }),
    mk(9, "COMPLETE", {}),
    mk(10, "RUNNING", { marketers: [{ key: "helmi", name: "Helmi", confirmed: true }], website_assignees: [{ id: 12, name: "Adam Iskandar" }] })
  ];
  // both markets live on product 1 and 10: still two products, not four websites
  [1, 10].forEach((id) => {
    const t = tasks.find((x) => x.id === String(id));
    t.markets.MY.available = true; t.markets.SG.available = true;
    t.markets.MY.verify.status = "verified"; t.markets.SG.verify.status = "verified";
  });
  const m = M.compute(tasks, { now });
  assert.equal(m.total, 10, "products are counted once");
  assert.equal(m.running, 3);
  assert.equal(m.requests, 2, "Request + In Planning");
  assert.equal(m.pendingForm, 1);
  assert.equal(m.ready, 1);
  assert.equal(m.paused, 1);
  assert.equal(m.unassigned, 5, "products without a website assignee");
  assert.equal(m.archived, 2, "KILL + COMPLETE");
  assert.equal(m.noLink, 6, "active products without any link");
  assert.equal(m.overdue, 1, "only products with a real past due date");
  assert.equal(m.heroOk, 0);
  // workload agrees with a manual filter over the same list
  const helmi = m.marketers.find((p) => p.name === "Helmi");
  assert.equal(helmi.total, tasks.filter((t) => (t.marketers || []).some((x) => x.name === "Helmi")).length);
  assert.equal(helmi.running, 3);
  const adam = m.team.find((p) => p.name === "Adam Iskandar");
  assert.equal(adam.total, 2);
  assert.equal(adam.outstanding, 0);
  // attention list is built from real signals and is clickable
  assert.ok(m.attention.length >= 1);
  assert.ok(m.attention.every((a) => a.task && a.key));
  assert.ok(M.attention(tasks, now).some((a) => a.kind === "unassigned"), "unassigned requests are surfaced");
  assert.ok(M.attention(tasks, now).some((a) => a.kind === "overdue"), "overdue work uses a real due date");
});

test("2.6.5 dashboard registration: the Overview page replaces the flat statistics", () => {
  const w = load(["status.js", "fields.js", "people.js", "overview.js"]);
  assert.ok(w.FH.pages && w.FH.pages.dashboard, "pages.dashboard is registered");
  assert.equal(w.FH.pages.dashboard.keepAlive, true);
  assert.equal(typeof w.FH.pages.dashboard.mount, "function");
  assert.ok(w.FH.metrics, "pure metric helpers are exported for tests");
});

/* ============================== 5. edit-mode removal + Show All Fields (PART A/C) ============================== */
test("2.6.5 Edit All Fields and edit mode are removed; fields edit in place with autosave", () => {
  const src = JS("dashboard.js");
  assert.ok(!src.includes('id="td-bulk-edit"'), "the Edit All Fields button is gone");
  assert.ok(!src.includes("st.editing = true"), "no mandatory editing mode exists");
  assert.ok(/function renderEditBar\(\) \{\s*\n\s*return "";/.test(src), "the legacy edit bar can no longer render");
  assert.ok(!src.includes('data-inline-save="1"'), "no Save button on ordinary field editing");
  assert.ok(!src.includes('data-inline-cancel="1"'), "no Cancel button on ordinary field editing");
  assert.ok(src.includes("scheduleAutoSave"), "text fields save automatically after a debounce");
  assert.ok(src.includes("onFocusOut"), "leaving a field flushes the pending edit");
  assert.ok(src.includes("AUTO_DELAY = { picker: 0, toggle: 0, area: 800, text: 700 }"), "debounce is per field type");
  assert.ok(src.includes("st.autoQueued"), "an in-flight save never swallows a newer draft");
  assert.ok(src.includes("FH.fields.openPicker"), "selectable fields use the anchored selector");
  assert.ok(/flushAutoQueued\(key\)/.test(src), "the queued value is sent after the current request settles");
});

test("2.6.5 Show All Fields works and is labelled Hide Empty Fields when expanded", () => {
  const src = JS("dashboard.js");
  const i18n = JS("i18n.js");
  assert.ok(src.includes("function toggleShowAll()"), "Show All Fields has a dedicated handler");
  assert.ok(/scrollTop/.test(src), "scroll position is preserved across the toggle");
  assert.ok(src.includes('t("td.hideEmpty")'), "the expanded state is labelled Hide Empty Fields");
  assert.ok(i18n.includes('"td.hideEmpty"'), "both languages provide the label");
  assert.ok(i18n.includes('"td.noEmptyFields"'));
  assert.ok(!src.includes('t("td.editAll")'), "Edit All Fields is fully removed, including its label");
  assert.ok(src.includes("#td-add-empty"), "Add Field reveals existing supported optional fields");
});

/* ============================== 5b. autosave through the ACTUAL task interface (audit §4) ============================== */
test("2.6.5 audit: the task interface drives autosave through the tested coordination layer", () => {
  const src = JS("dashboard.js");
  // one coordinator, not a second private implementation
  assert.ok(src.includes("FH.fields.createSaveQueue"), "the task interface builds the tested save queue");
  assert.ok(src.includes("function saveQueue()"), "the queue is created per task view");
  assert.ok(src.includes("send: function (payload) { return sendFieldWrite("), "the queue performs the real write");
  assert.ok(src.includes("payload: function (key, value, base)"), "the conflict baseline travels with the request");
  // typing / debounce / flush
  assert.ok(src.includes("q.draft(key, value, autoDelay(key), inlineMode(key))"), "typing is debounced per field type");
  assert.ok(src.includes("return q.flush(key)"), "blur and Enter flush the pending edit");
  // clicking another field must not discard a draft
  assert.ok(/hasInlineDraft\(\)\) \{\s*\n\s*st\.inlineValue = readInlineValue\(st\.inlineKey\);\s*\n\s*flushAutoSave/.test(src), "switching fields flushes instead of discarding");
  assert.ok(!src.includes("st.unsavedPrompt = { nextKey"), "no interrupting confirmation when switching fields");
  // failed saves retry the intended value
  assert.ok(src.includes("var run = q.retry(key)"), "Retry resends the exact intended value held by the queue");
  // closing / background sync safety
  assert.ok(src.includes("if (st.queue && st.queue.hasPending()) return true"), "closing a task reports pending changes");
  assert.ok(src.includes("st.queue.flushAll()"), "destroy flushes pending edits instead of losing them");
  // 2.6.7: a background read no longer waits for the editor; it is merged per field and a draft is held (behaviour: v267, e2e-267)
  assert.ok(src.includes("function takeTask(task)") && src.includes("saveQueue().hold(key, mine)"), "background sync never replaces active input");
  assert.ok(src.includes("q.setServer(key, serverValue("), "a confirmed server value is refused while a draft is pending");
  assert.ok(src.includes("function seedServerValues()"), "confirmed values are seeded for conflict detection");
  // multi-select menus save without Apply, and no forbidden buttons exist
  assert.ok(!src.includes("data-inline-save"), "no Save button");
  assert.ok(!src.includes("data-inline-cancel"), "no Cancel button");
  assert.ok(!src.includes("td-bulk-edit"), "no Edit All Fields button");
  const fields = JS("fields.js");
  assert.ok(fields.includes("if (!multiple) { api.close(); return; }"), "single-value selection closes immediately");
  // "onApply" is the internal selection callback; what must not exist is a visible Apply control.
  assert.ok(!/data-fhsel-apply|>\s*Apply\s*</.test(fields), "multi-value selection needs no Apply button");
  assert.ok(fields.includes("if (conf.onApply) conf.onApply(selected.slice()"), "each click applies the selection immediately");
});

/* ============================== 6. hero recovery hardening (PART F) ============================== */
test("2.6.5 hero recovery: non-public network destinations are refused", async () => {
  const { isUnsafeNetworkHost } = await import(WORKER);
  for (const bad of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "100.64.0.9", "192.168.1.4", "172.16.0.2", "0.0.0.0", "224.0.0.1", "255.255.255.255", "localhost", "metadata.google.internal", "intranet", "_worker", "::1"]) {
    assert.equal(isUnsafeNetworkHost(bad), true, bad + " must be blocked");
  }
  for (const ok of ["cdn.luxana.app", "db.luxana.my", "kedaisini.com", "shop.kedaisini.com"]) {
    assert.equal(isUnsafeNetworkHost(ok), false, ok + " must stay allowed");
  }
});

test("2.6.5 hero recovery: a visual mismatch is queued for review instead of replacing an image", async () => {
  const { visualMismatchDecision, normalizeVisualEvidence } = await import(WORKER);
  const prev = { state: "available", key: "products/a/MY/hero.webp", hash: "abc123", width: 1200, height: 630 };
  const ev = (vm) => normalizeVisualEvidence(JSON.stringify({ visualMatch: vm }));
  // identical payload: nothing to protect
  assert.equal(visualMismatchDecision(prev, { hash: "abc123", width: 1200, height: 630 }, ev({ same: true, ssim: 1, dHashDistance: 0 })).review, false);
  // low structural similarity against the genuine opening artwork: review, never auto-replace
  let d = visualMismatchDecision(prev, { hash: "def456", width: 1200, height: 630 }, ev({ same: false, ssim: 0.31, dHashDistance: 9 }));
  assert.equal(d.review, true);
  assert.equal(d.mismatch, true);
  assert.equal(d.reason, "VISUAL_SIMILARITY_LOW");
  // perceptual hash distance: 41 of 64 bits = 0.64 normalized, above the 0.42 threshold
  d = visualMismatchDecision(prev, { hash: "def456", width: 1200, height: 630 }, ev({ same: false, ssim: 0.79, dHashDistance: 41 }));
  assert.equal(d.review, true);
  assert.equal(d.reason, "VISUAL_HASH_DISTANCE");
  assert.equal(d.hashDistance, 41 / 64);
  // a small difference inside tolerance is applied
  assert.equal(visualMismatchDecision(prev, { hash: "def456", width: 1200, height: 630 }, ev({ same: false, ssim: 0.81, dHashDistance: 12 })).review, false);
  // a verified portrait creative is not rejected only because the stored image was square
  assert.equal(visualMismatchDecision(prev, { hash: "def456", width: 630, height: 1200 }, ev({ same: true, ssim: 0.93, dHashDistance: 4, ratioDiff: 0.44 })).review, false);
  // without a real measurement nothing is classified uncertain, so the automatic pipeline keeps working
  assert.equal(visualMismatchDecision(prev, { hash: "def456", width: 630, height: 1200 }, normalizeVisualEvidence(null)).review, false);
  assert.equal(visualMismatchDecision(prev, { hash: "def456" }, normalizeVisualEvidence("{broken")).review, false);
  // nothing stored yet: no replacement to protect
  assert.equal(visualMismatchDecision(null, { hash: "def456" }, ev({ same: false, ssim: 0.1, dHashDistance: 60 })).review, false);
  // an administrator's manual choice is never replaced automatically
  const manual = visualMismatchDecision(Object.assign({}, prev, { manual: true }), { hash: "def456" }, ev({ same: false, ssim: 0.1, dHashDistance: 60 }));
  assert.equal(manual.review, false);
  assert.equal(manual.reason, "MANUAL_OVERRIDE");
});

test("2.6.5 hero recovery: browser-reported source URLs are validated before storage", async () => {
  const w = await import(WORKER);
  assert.ok(typeof w.assertSafeRecoverySource === "function");
  const src = fs.readFileSync(WORKER, "utf8");
  assert.ok(src.includes("const source = shot ? \"\" : assertSafeRecoverySource(rendered.sourceUrl, env, url)"));
  assert.ok(src.includes("VISUAL_MISMATCH_REVIEW"), "the review outcome is returned to the browser utility");
  assert.ok(src.includes("hero.visual_review"), "the review is recorded in the activity log");
  // the browser utility validates navigation, per-request destinations, redirects and direct downloads
  const util = fs.readFileSync(path.join(ROOT, "tests/hero-render.mjs"), "utf8");
  assert.ok(util.includes("downloadCheck"), "direct image downloads are validated");
  assert.ok(/maxRedirects: 0/.test(util), "redirects are followed one validated hop at a time");
  assert.ok(util.includes("UNSAFE_REDIRECT"));
  assert.equal(util.includes("ignoreHTTPSErrors: true"), false, "TLS verification is never disabled");
});

/* ============================== 7. repository & version consistency ============================== */
test("2.6.5 version, scripts and pages are consistent across the repository", () => {
  const worker = fs.readFileSync(WORKER, "utf8");
  assert.ok(worker.includes('const VERSION = "2.6.8";'));
  const cfg = JS("config.js");
  assert.ok(cfg.includes('version: "2.6.8"'));
  const order = ["people.js", "status.js", "fields.js", "dashboard.js", "tasksviews.js", "overview.js", "workspace-extra.js", "insights.js", "editor.js", "messages.js", "shell.js"];
  const priv = cfg.slice(cfg.indexOf("privateScripts"));
  let last = -1;
  order.forEach((f) => { const i = priv.indexOf(f); assert.ok(i > last, f + " must load after the previous module"); last = i; });
  const pages = fs.readdirSync(path.join(ROOT, "frontend")).filter((f) => f.endsWith(".html"));
  const employee = pages.filter((f) => fs.readFileSync(path.join(ROOT, "frontend", f), "utf8").includes('data-scope="employee"'));
  assert.ok(employee.length >= 14, "employee pages found");
  employee.forEach((f) => {
    const html = fs.readFileSync(path.join(ROOT, "frontend", f), "utf8");
    assert.ok(html.includes("assets/js/status.js?v=2.6.8"), f + " loads the status system");
    assert.ok(html.includes("assets/js/fields.js?v=2.6.8"), f + " loads the anchored selectors");
    assert.ok(html.includes("assets/js/dashboard.js?v=2.6.8"), f + " loads the workspace");
    assert.ok(html.indexOf("assets/js/status.js") < html.indexOf("assets/js/dashboard.js"), f + " load order");
    assert.ok(!html.includes("2.6.4"), f + " must not reference the previous version");
  });
  assert.ok(fs.existsSync(path.join(ROOT, "frontend/assets/js/overview.js")));
  assert.ok(fs.existsSync(path.join(ROOT, "frontend/assets/js/tasksviews.js")));
  assert.ok(fs.existsSync(path.join(ROOT, "UPGRADE_2.6.5.md")), "the delivery report is present");
  const heroKeys = fs.readFileSync(path.join(ROOT, "integration/worker.js"), "utf8");
  assert.ok(heroKeys.includes("products/<domain>") || heroKeys.includes("productBase"), "hero storage layout untouched");
  assert.ok(heroKeys.includes("FLIPHUB_ASSETS"), "R2 binding untouched");
});
