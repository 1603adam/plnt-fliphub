// PLNT FlipHub 2.5.0 (corrected release) — targeted regression suite.
// Covers the specific root causes repaired in this pass: write-configuration fail-closed, already-applied vs
// genuine ClickUp conflicts, create-task idempotency and uncertain-outcome recovery, same-product public hero
// fallback (never another product's artwork), the employee portfolio translation-shadowing crash, the image-modal
// hasImg scope ReferenceError, the public portal image routes, and the Website Directory status filter contract.
//
// These tests never write to production ClickUp: every ClickUp call is answered by tests/mocks.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createHarness, authHeaders } from "./server.mjs";
import { MockClickUp, MockWeb, LIST_ID } from "./mocks.mjs";
import { MockR2 } from "./mock-r2.mjs";
import publicWorker from "../integration/public-worker.js";
import { saveHeroBytes } from "../integration/worker.js";

const WORKER = new URL("../integration/worker.js", import.meta.url).pathname;
const FRONTEND = new URL("../frontend", import.meta.url).pathname;
const ADMIN = "admin@plnt.test";
const ORIGIN = { "Content-Type": "application/json", Origin: "https://fliphub.test" };
const IDEMPOTENCY_KEY = "state/write-idempotency.json";

async function callApi(h, path, email, init = {}) {
  const headers = Object.assign({}, email ? authHeaders(email) : {}, init.headers || {});
  if (init.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  const res = await h.call(path, Object.assign({}, init, { headers }));
  const text = await res.text();
  let body = null; try { body = text ? JSON.parse(text) : null; } catch {}
  return { status: res.status, body, text, headers: res.headers };
}
function makeHarness(env = {}, count = 40, bucket) {
  const clickup = new MockClickUp({ count, rateLimitPerMinute: 3000 });
  return createHarness({
    worker: WORKER, frontend: FRONTEND, bucket: bucket || new MockR2(), clickup,
    env: Object.assign({ FLIPHUB_PLAN: "paid", HERO_BATCH: "0", VERIFY_BATCH: "0" }, env)
  });
}
async function boot(h) { await h.cron(); await h.settle(); await h.cron(); await h.settle(); }
function inListTask(h) {
  const t = h.clickup.tasks.find((x) => x.list && x.list.id === LIST_ID);
  assert.ok(t, "a task exists in the configured ClickUp list");
  return t;
}
function pngBytes(size) {
  const b = new Uint8Array(size);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return b;
}
function writeIdempotency(bucket, records) {
  return bucket.put(IDEMPOTENCY_KEY, JSON.stringify({ records }));
}

/* ================= 1. WRITE CONFIGURATION IS ADMIN-ONLY AND FAILS CLOSED ================= */
test("2.5.0 write configuration: administrator-only by default, explicit roles required, invalid configuration fails closed", async () => {
  const canWrite = async (env, email) => {
    const h = await makeHarness(env);
    await boot(h);
    const r = await callApi(h, "/api/fh/private/task/options", email);
    assert.equal(r.status, 200, r.text);
    return r.body.canWrite;
  };
  assert.equal(await canWrite({}, ADMIN), false, "writes stay disabled until the administrator sets the flag");
  assert.equal(await canWrite({ CLICKUP_WRITE_ENABLED: "1" }, ADMIN), true, "the administrator may write once enabled");
  assert.equal(await canWrite({ CLICKUP_WRITE_ENABLED: "1" }, "helmi@plnt.test"), false, "documented default is administrator-only: a marketer may not write");
  assert.equal(await canWrite({ CLICKUP_WRITE_ENABLED: "1" }, "aina@plnt.test"), false, "documented default is administrator-only: website team may not write");
  assert.equal(await canWrite({ CLICKUP_WRITE_ENABLED: "1", CLICKUP_WRITE_ROLES: "owner,superuser,everyone" }, ADMIN), false, "an invalid role configuration fails closed instead of widening access");
  assert.equal(await canWrite({ CLICKUP_WRITE_ENABLED: "1", CLICKUP_WRITE_ROLES: "admin,marketer" }, "helmi@plnt.test"), true, "an additional role requires explicit configuration");
  assert.equal(await canWrite({ CLICKUP_WRITE_ENABLED: "1", CLICKUP_WRITE_ROLES: "admin,website_team" }, "helmi@plnt.test"), false, "a role that was not configured still cannot write");
});

/* ================= 2. CONFLICT DETECTION: ALREADY APPLIED IS NOT A CONFLICT ================= */
test("2.5.0 conflict detection: an already-applied value is reported as no-change, a genuine conflict still shows all three values", async () => {
  const h = await makeHarness({ CLICKUP_WRITE_ENABLED: "1" });
  await boot(h);
  const task = inListTask(h);
  const detail = (await callApi(h, "/api/fh/private/task?id=" + task.id, ADMIN)).body.task;
  const current = detail.remarks === null || detail.remarks === undefined ? "" : String(detail.remarks);

  const writesBefore = h.clickup.writeCalls().length;
  const same = await callApi(h, "/api/fh/private/task/update", ADMIN, {
    method: "POST", headers: ORIGIN,
    body: JSON.stringify({ taskId: task.id, inline: true, baseValues: { remarks: current }, changes: { remarks: current } })
  });
  assert.equal(same.status, 200, same.text);
  assert.equal(same.body.success, true);
  assert.equal(same.body.unchanged, true, "an already-applied change is a no-change result, not a 409");
  assert.deepEqual(same.body.alreadyApplied, ["remarks"]);
  assert.equal(h.clickup.writeCalls().length, writesBefore, "an already-applied change writes nothing to ClickUp");

  // A checkbox stored as the string "true" against a proposed boolean true is the same value, not a conflict.
  const raw = task.custom_fields.find((f) => f.name === "HTML Order Form");
  if (raw) {
    raw.value = "true";
    const cb = await callApi(h, "/api/fh/private/task/update", ADMIN, {
      method: "POST", headers: ORIGIN,
      body: JSON.stringify({ taskId: task.id, inline: true, baseValues: { html_order_form: false }, changes: { html_order_form: true } })
    });
    assert.equal(cb.status, 200, cb.text);
    assert.equal(cb.body.unchanged, true, "boolean normalisation: remote 'true' equals proposed true");
  }

  const conflict = await callApi(h, "/api/fh/private/task/update", ADMIN, {
    method: "POST", headers: ORIGIN,
    body: JSON.stringify({ taskId: task.id, inline: true, baseValues: { remarks: "STALE-BASE-VALUE" }, changes: { remarks: "ZZ-PROPOSED-VALUE" } })
  });
  assert.equal(conflict.status, 409, conflict.text);
  assert.equal(conflict.body.code, "CONFLICT");
  const c0 = conflict.body.conflicts[0];
  assert.equal(c0.field, "remarks");
  assert.equal(c0.originalValue, "STALE-BASE-VALUE", "A: the value when editing began");
  assert.equal(c0.proposedValue, "ZZ-PROPOSED-VALUE", "C: the newly proposed value");
  assert.ok("remoteValue" in c0, "B: the authoritative ClickUp value is shown so the administrator can resolve it");
  assert.equal(h.clickup.writeCalls().length, writesBefore, "a conflicting change writes nothing to ClickUp");
});

/* ================= 3. CREATE-TASK IDEMPOTENCY UNDER CONCURRENCY ================= */
test("2.5.0 create-task idempotency: concurrent submissions with one requestId create exactly one ClickUp task", async () => {
  const bucket = new MockR2();
  const h = await makeHarness({ CLICKUP_WRITE_ENABLED: "1" }, 40, bucket);
  await boot(h);
  const before = h.clickup.tasks.length;
  const body = JSON.stringify({ requestId: "v251-concurrent-001", changes: { name: "V251 Concurrent Task" } });
  const results = await Promise.all([
    callApi(h, "/api/fh/private/task/create", ADMIN, { method: "POST", headers: ORIGIN, body }),
    callApi(h, "/api/fh/private/task/create", ADMIN, { method: "POST", headers: ORIGIN, body }),
    callApi(h, "/api/fh/private/task/create", ADMIN, { method: "POST", headers: ORIGIN, body })
  ]);
  assert.equal(h.clickup.tasks.length - before, 1, "exactly one ClickUp task was created for three concurrent submissions");
  for (const r of results) assert.ok(r.status === 201 || r.status === 409, "each submission either created the task or was told to stop, got " + r.status + ": " + r.text);
  const created = results.filter((r) => r.status === 201);
  assert.ok(created.length >= 1, "the successful creation is reported");
  assert.ok(created.every((r) => r.body && r.body.taskId), "the created ClickUp task id is returned so it can be opened");
  const stopped = results.filter((r) => r.status === 409);
  assert.ok(stopped.every((r) => ["CREATE_IN_PROGRESS", "CREATE_UNCERTAIN"].includes(r.body.code)), "a stopped submission explains why: " + stopped.map((r) => r.body.code).join(","));
  assert.match(bucket.textOf(IDEMPOTENCY_KEY) || "", /v251-concurrent-001/, "the reservation is persisted in R2, so it survives a Worker restart");
});

/* ================= 4. UNCERTAIN CREATE OUTCOME NEVER CREATES A SECOND TASK ================= */
test("2.5.0 create-task recovery: an uncertain previous attempt is never retried into a second task", async () => {
  const bucket = new MockR2();
  const h = await makeHarness({ CLICKUP_WRITE_ENABLED: "1" }, 40, bucket);
  await boot(h);
  const before = h.clickup.tasks.length;

  // A previous attempt reached ClickUp and timed out: the outcome is unknown.
  await writeIdempotency(bucket, { "v251-uncertain": { status: "in_progress", at: new Date().toISOString(), taskId: null, uncertain: true, reason: "CLICKUP_TIMEOUT", result: null } });
  const r1 = await callApi(h, "/api/fh/private/task/create", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ requestId: "v251-uncertain", changes: { name: "Must not be created" } }) });
  assert.equal(r1.status, 409, r1.text);
  assert.equal(r1.body.code, "CREATE_UNCERTAIN");
  assert.equal(r1.body.success, false);
  assert.match(r1.body.recovery, /ClickUp/i, "an actionable recovery path is returned");
  assert.equal(h.clickup.tasks.length, before, "no second task was created for an uncertain attempt");

  // A previous attempt is known to have created a specific task: report that task instead of creating another.
  await writeIdempotency(bucket, { "v251-known": { status: "in_progress", at: new Date().toISOString(), taskId: "8888777766", result: null } });
  const r2 = await callApi(h, "/api/fh/private/task/create", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ requestId: "v251-known", changes: { name: "Must not be created either" } }) });
  assert.equal(r2.status, 409, r2.text);
  assert.equal(r2.body.code, "CREATE_UNCERTAIN");
  assert.equal(r2.body.taskId, "8888777766", "the administrator is told which ClickUp task to confirm");
  assert.equal(h.clickup.tasks.length, before);

  // A stale reservation with no task id and a definitive rejection is released, so a corrected retry is not blocked.
  await writeIdempotency(bucket, { "v251-released": { status: "in_progress", at: new Date(Date.now() - 3000).toISOString(), taskId: null, result: null } });
  const r3 = await callApi(h, "/api/fh/private/task/create", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ requestId: "v251-released", changes: { name: "V251 Released Reservation" } }) });
  assert.ok(r3.status === 201 || r3.status === 409, "an expired lease is either taken over or reported, got " + r3.status);
  assert.ok(h.clickup.tasks.length - before <= 1, "taking over an expired lease still creates at most one task");
});

/* ================= 5. PUBLIC MANIFEST: SAME-PRODUCT FALLBACK ONLY ================= */
test("2.5.0 public manifest: no cross-product image indirection is published", async () => {
  const bucket = new MockR2();
  const web = new MockWeb();
  const h = await createHarness({
    worker: WORKER, frontend: FRONTEND, bucket, web,
    env: { FLIPHUB_PLAN: "paid", PUBLIC_AUTO_PUBLISH: "1", HERO_BATCH: "12", VERIFY_BATCH: "80", TICK_FETCH_BUDGET: "1500" },
    count: 45
  });
  for (let i = 0; i < 4; i += 1) { await h.cron(); await h.settle(); }
  const catalogue = JSON.parse(bucket.textOf("public/catalogue.json") || "{}");
  const images = JSON.parse(bucket.textOf("public/images.json") || "{}");
  assert.equal(catalogue.enabled, true, "automatic publication is enabled by the existing flag");
  assert.ok(Array.isArray(catalogue.products), "a catalogue was published");
  assert.ok(Array.isArray(catalogue.recent), "the recently-added order is published");
  assert.equal(catalogue.generation, images.generation, "catalogue and image manifest share one generation");
  const map = images.images || {};
  for (const pid of Object.keys(map)) {
    assert.ok(!("alt" in map[pid]), "the cross-product pid indirection is never published");
    if (map[pid].altKey) {
      assert.match(map[pid].altKey, /^(products|heroes|thumbnails)\//, "the alternate key is a real stored object");
      assert.ok(["MY", "SG"].includes(map[pid].altMarket), "the alternate market is identified");
    }
  }
  // Every published product is RUNNING on an approved domain with a verified HTTPS URL, and carries no internal data.
  for (const p of catalogue.products) {
    assert.match(p.pid, /^p[a-f0-9]{16,24}$/, "opaque public product id");
    assert.ok(p.available.length > 0, "a published product has at least one usable market");
    for (const field of ["id", "sku", "product_cost", "remarks", "marketers", "website_assignees", "clickup_url", "description"]) {
      assert.ok(!(field in p), "internal field never published: " + field);
    }
  }
});

/* ================= 6. PUBLIC IMAGE SERVING BOUNDARY ================= */
test("2.5.0 public image serving: same-product fallback is served, another product's artwork never is", async () => {
  const bucket = new MockR2();
  const gen = "2026-12-31T00:00:00.000Z";
  const env = { FLIPHUB_ASSETS: bucket };
  await bucket.put("products/kedaisini.com/shop/MY/hero.png", pngBytes(2048), { httpMetadata: { contentType: "image/png" } });
  await bucket.put("products/kedaisini.com/shop/SG/hero.png", pngBytes(2560), { httpMetadata: { contentType: "image/png" } });
  await bucket.put("products/grabsini.com/other/MY/hero.png", pngBytes(3072), { httpMetadata: { contentType: "image/png" } });

  const products = [
    { pid: "paaaaaaaaaaaaaaaa", name: "Shop", category: "Beauty", markets: { MY: { url: "https://shop.kedaisini.com/", embed: "unconfirmed" } }, available: ["MY"], image: true },
    { pid: "pbbbbbbbbbbbbbbbb", name: "Other", category: "Beauty", markets: { MY: { url: "https://other.grabsini.com/", embed: "unconfirmed" } }, available: ["MY"], image: true }
  ];
  const images = {
    paaaaaaaaaaaaaaaa: { key: "products/kedaisini.com/shop/MY/hero.png", ct: "image/png", altKey: "products/kedaisini.com/shop/SG/hero.png", altMarket: "SG" },
    // A legacy/stale manifest entry that points at a DIFFERENT product must not be honoured.
    pbbbbbbbbbbbbbbbb: { alt: "paaaaaaaaaaaaaaaa" }
  };
  await bucket.put("public/catalogue.json", JSON.stringify({ schema: 2, enabled: true, generation: gen, updatedAt: gen, products, recent: [] }));
  await bucket.put("public/images.json", JSON.stringify({ schema: 2, generation: gen, updatedAt: gen, images }));

  const get = (path) => publicWorker.fetch(new Request("https://public.test" + path), env, {});

  let r = await get("/i/paaaaaaaaaaaaaaaa");
  assert.equal(r.status, 200, "the published hero is served");
  assert.equal(r.headers.get("Content-Type"), "image/png");

  r = await get("/i/paaaaaaaaaaaaaaaa/hero");
  assert.equal(r.status, 200, "the explicit original-hero route the portal builds is a real route");

  // Primary object disappears (deleted R2 object) -> the SAME product's other market is served.
  await bucket.delete("products/kedaisini.com/shop/MY/hero.png");
  r = await get("/i/paaaaaaaaaaaaaaaa");
  assert.equal(r.status, 200, "a missing R2 object falls back instead of breaking the card");
  assert.equal(r.headers.get("X-FlipHub-Fallback"), "cross-market", "the fallback is labelled");

  // A different product may never borrow this artwork, even when a stale manifest entry asks for it.
  r = await get("/i/pbbbbbbbbbbbbbbbb");
  assert.equal(r.status, 404, "another product's artwork is never served for this product");

  // An unpublished product id is rejected, and arbitrary R2 paths cannot be requested.
  r = await get("/i/pcccccccccccccccc");
  assert.equal(r.status, 404);
  for (const bad of ["/i/../../snapshot/meta.json", "/i/paaaaaaaaaaaaaaaa/../../snapshot/data.json"]) {
    const res = await publicWorker.fetch(new Request("https://public.test" + bad), env, {});
    assert.ok(res.status === 404 || res.status === 400, "path traversal is rejected: " + bad);
  }
});

/* ================= 7. IMMUTABLE HERO STORAGE IS PRESERVED ================= */
test("2.5.0 hero storage: a replacement never overwrites the previous bytes and is verified before activation", async () => {
  const bucket = new MockR2();
  const env = { APPROVED_DOMAINS: "kedaisini.com", APPROVED_IMAGE_HOSTS: "cdn.luxana.app" };
  const first = await saveHeroBytes(env, bucket, pngBytes(4096), "T9", "MY", "https://cdn.luxana.app/first.png", "https://shop.kedaisini.com/", "auto", null, false);
  assert.equal(first.state, "available");
  assert.ok(bucket.textOf(first.key), "the stored object is verified to exist before the index is activated");
  const second = await saveHeroBytes(env, bucket, pngBytes(5120), "T9", "MY", "https://cdn.luxana.app/second.png", "https://shop.kedaisini.com/", "admin-upload", first, false);
  assert.notEqual(first.key, second.key, "a replacement is written to a new immutable key");
  assert.equal(second.previous_key, first.key, "the previous hero reference is preserved");
  assert.equal(bucket.textOf(first.key).length, 4096, "the previous bytes were never overwritten");
  // Non-image bytes disguised as an image are rejected.
  const html = new TextEncoder().encode("<html><body>403 Forbidden</body></html>".padEnd(3000, "x"));
  await assert.rejects(
    () => saveHeroBytes(env, bucket, html, "T9", "MY", "https://cdn.luxana.app/fake.png", "https://shop.kedaisini.com/", "auto", second, false),
    /not a valid|invalid|unsupported|image/i,
    "HTML returned as an image is rejected by magic-byte validation"
  );
  assert.equal(bucket.textOf(second.key).length, 5120, "a rejected replacement leaves the active hero untouched");
});

/* ================= 8. EMPLOYEE PORTFOLIO REGRESSION (translation shadowing) ================= */
function loadUI(files) {
  const doc = { documentElement: { lang: "en" }, addEventListener() {}, visibilityState: "visible", createElement(tag) { return { tagName: String(tag).toUpperCase(), setAttribute() {}, getAttribute() { return ""; }, style: {} }; }, body: {} };
  const ls = { getItem: () => null, setItem() {} };
  const ctx = Object.assign({
    URL, URLSearchParams, console, setTimeout, clearTimeout, Date, Math, JSON, Promise, Array, Object, String, Number, RegExp, Error,
    document: doc, navigator: { clipboard: null }, localStorage: ls, sessionStorage: ls,
    window: { document: doc, localStorage: ls, sessionStorage: ls, addEventListener() {}, removeEventListener() {}, location: { pathname: "/team.html", search: "", href: "https://fliphub.test/team.html", origin: "https://fliphub.test" }, matchMedia: () => ({ matches: false, addEventListener() {} }), confirm: () => true },
    FH: { data: {}, util: { escapeHtml: (v) => String(v === null || v === undefined ? "" : v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])), safeUrl: (v) => { try { return new URL(v).toString(); } catch { return ""; } } } }
  }, {});
  ctx.window = ctx;
  ctx.FH.data.getStatuses = () => [];
  ctx.FH.data.getTaskById = () => null;
  vm.createContext(ctx);
  for (const f of files) {
    let src = fs.readFileSync(new URL("../frontend/assets/js/" + f, import.meta.url), "utf8");
    if (f === "dashboard.js") {
      src = src.replace("  Object.assign(FH.pages = FH.pages || {}, {", "  FH._test = { M: M, matches: matches, readFilters: readFilters, websiteFilterOptions: websiteFilterOptions, openImageModal: openImageModal };\n  Object.assign(FH.pages = FH.pages || {}, {");
    }
    vm.runInContext(src, ctx, { filename: f });
  }
  return ctx.window.FH;
}
function uiTask(id, status, assignees) {
  return {
    id, name: "Product " + id, status, statusKey: String(status).toUpperCase(), niche: "Beauty", sku: "SKU-" + id,
    updatedMs: Date.now(), date_updated: new Date().toISOString(), date_created: new Date().toISOString(),
    marketers: [], unmapped_assignees: [], website_assignees: assignees || [],
    markets: {
      MY: { available: true, url: "https://" + id.toLowerCase() + ".kedaisini.com/", secureUrl: "", embeddable: false, embedPolicy: "unconfirmed", verify: { status: "pending" }, hero: { state: "pending" } },
      SG: { available: false }
    },
    _search: ("product " + id).toLowerCase()
  };
}

test("2.5.0 employee portfolio: a profile containing projects renders instead of crashing", () => {
  const FH = loadUI(["people.js", "storage.js", "i18n.js", "app.js", "eligibility.js", "preview.js", "dashboard.js", "workspace-extra.js"]);
  FH.data.getState = () => ({ loaded: true, user: { role: "admin" } });
  const aina = [{ id: "77000001", name: "Aina | Web Production" }];
  FH.data.getTasks = () => [uiTask("p1", "New", aina), uiTask("p6", "Running", aina), uiTask("p8", "Kill", aina), uiTask("p9", "Running", [{ id: "99000011", name: "Rizal Former" }])];
  FH.data.getTeamAliases = () => ({});
  FH.data.getChanges = () => [];
  FH.preview.heroThumbHtml = () => '<span class="thumb"></span>';
  const root = { innerHTML: "", addEventListener() {}, querySelector() { return null; } };
  const ctx = { params: new URLSearchParams(), user: { role: "admin" }, requireData: () => Promise.resolve(), navigate() {} };
  const instance = FH.pages.team.mount(root, ctx);
  assert.match(root.innerHTML, /Former Employees/, "historical personnel are grouped as Former Employees");

  instance.onShow(new URLSearchParams("person=w%3A77000001"), { sameRoute: true });
  assert.ok(!/Could not render this portfolio/.test(root.innerHTML), "no render failure: " + root.innerHTML.slice(0, 220));
  assert.match(root.innerHTML, /pf-hero/, "the portfolio header is rendered");
  assert.match(root.innerHTML, /<h2 class="pf-name">Aina<\/h2>/, "the intended employee is shown");
  assert.match(root.innerHTML, /pf-project/, "project rows are rendered (this is what the shadowed translation helper broke)");
  assert.match(root.innerHTML, /task-details\.html\?id=p1/, "every project links to Task Details");
  assert.match(root.innerHTML, /task-details\.html\?id=p8/, "an archived project is still reachable from the portfolio");
  assert.ok(!/common\.details|nav\.preview/.test(root.innerHTML), "action labels are translated, not raw i18n keys");

  // A known marketer with zero projects still renders a profile rather than a blank screen.
  instance.onShow(new URLSearchParams("person=m%3Ahelmi"), { sameRoute: true });
  assert.match(root.innerHTML, /<h2 class="pf-name">Helmi<\/h2>/);
  assert.ok(!/Could not render this portfolio/.test(root.innerHTML));
  // An unknown identity explains itself and offers a way back.
  instance.onShow(new URLSearchParams("person=u%3Adoes-not-exist"), {});
  assert.match(root.innerHTML, /data-pf-back/);
});

/* ================= 9. WEBSITE DIRECTORY STATUS FILTER CONTRACT ================= */
test("2.5.0 website status filter: exactly nine real choices, Kill hidden by default, control and filtering agree", () => {
  const FH = loadUI(["people.js", "storage.js", "i18n.js", "app.js", "eligibility.js", "preview.js", "dashboard.js"]);
  const tasks = ["New", "In Planning", "Request", "Pending Form", "Ready", "Running", "Pause", "Kill", "Complete", "Running"].map((st, i) => uiTask("s" + i, st, []));
  const html = FH._test.websiteFilterOptions(tasks, "");
  const options = [...html.matchAll(/<option value="([^"]*)"[^>]*>([^<]+)<\/option>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(options.map((x) => x[1].replace(/ \(\d+\)$/, "")), ["All Statuses", "New", "In Planning", "Request", "Pending Form", "Ready", "Running", "Pause", "Kill"], "exactly nine real choices with correct capitalisation");
  assert.equal(options[6][1], "Running (2)", "real counts are shown");
  for (const forbidden of ["Complete", "All except KILL", "Under development", "Archived websites", "Built Websites"]) {
    assert.ok(!html.includes(forbidden), "no synthetic or obsolete group: " + forbidden);
  }

  const DEFAULTS = { q: "", marketer: "", status: "", market: "", assignee: "", niche: "", domain: "", availability: "", health: "", includeKilled: false, view: "grid", sort: "updated", page: 1 };
  const ids = (params) => tasks.filter((x) => FH._test.matches(x, FH._test.readFilters("websites", DEFAULTS, new URLSearchParams(params)), null, "websites")).map((x) => x.id);
  const all = ids("");
  assert.ok(!all.includes("s7"), "killed products are hidden by default");
  assert.ok(all.includes("s0") && all.includes("s1") && all.includes("s2") && all.includes("s3"), "unfinished work is visible under All Statuses");
  assert.deepEqual(ids("status=Kill"), ["s7"], "selecting Kill intentionally reveals killed products");
  assert.deepEqual(ids("status=Running"), ["s5", "s9"], "a real status filters exactly");
  assert.deepEqual(ids("status=COMPLETE"), tasks.map((x) => x.id).filter((id) => id !== "s7"), "an obsolete Complete selection falls back to All Statuses instead of hiding records");
});

/* ================= 10. SOURCE CONTRACTS FOR THE TWO CONFIRMED FRONTEND DEFECTS ================= */
test("2.5.0 source contracts: image-modal shared state and explicit public image routes", () => {
  const dash = fs.readFileSync(new URL("../frontend/assets/js/dashboard.js", import.meta.url), "utf8");
  assert.ok(!/if \(hasImg &&/.test(dash), "no click handler reads the render-local hasImg (that threw ReferenceError)");
  assert.equal((dash.match(/if \(st\.hasImg &&/g) || []).length, 2, "both consequential replacements confirm through the shared modal state");
  assert.match(dash, /st\.hasImg = hasImg;/, "the shared value is refreshed on every render, so switching MY/SG cannot go stale");

  const portal = fs.readFileSync(new URL("../public-portal/assets/portal.js", import.meta.url), "utf8");
  assert.ok(!portal.includes("baseSrc.replace(/"), "the broken prefix-rewrite fallback URL construction is gone");
  assert.match(portal, /function heroSrc\(p\)/, "the manifest image route is built explicitly");
  assert.match(portal, /function heroOriginalSrc\(p\)/, "the original-hero route is built explicitly");
  assert.match(portal, /\/hero\?t=/, "the retry appends its version parameter separately");
  assert.match(portal, /function syncCardImages\(\)/, "a recovered image patches the visible card without a full rerender");

  const team = fs.readFileSync(new URL("../frontend/assets/js/workspace-extra.js", import.meta.url), "utf8");
  assert.match(team, /function projectRow\(task\)/, "the portfolio project row no longer shadows the translation helper");
});
