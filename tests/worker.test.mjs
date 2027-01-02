// FlipHub 2.2 Worker tests — run the real integration/worker.js with mock bindings (node --test).
import test from "node:test";
import assert from "node:assert/strict";
import { createHarness, authHeaders } from "./server.mjs";
import { MARKETERS, UNKNOWN_ASSIGNEE, TOKEN, PW_SECRET, USERNAME_SECRET, signAccessJwt } from "./mocks.mjs";

const WORKER = process.env.WORKER || new URL("../integration/worker.js", import.meta.url).pathname;
const FRONTEND = process.env.FRONTEND || new URL("../frontend", import.meta.url).pathname;

/* controllable clock: worker code uses Date.now() and new Date() */
const RealDate = Date;
let offset = 0;
class FakeDate extends RealDate {
  constructor(...a) { if (!a.length) super(RealDate.now() + offset); else super(...a); }
  static now() { return RealDate.now() + offset; }
}
globalThis.Date = FakeDate;
function advance(ms) { offset += ms; }

const leaks = [];
async function api(h, path, email, init) {
  const headers = Object.assign({}, email ? authHeaders(email) : {}, (init && init.headers) || {});
  const res = await h.call(path, Object.assign({}, init || {}, { headers }));
  const text = await res.text();
  if (/HARNESS_SECRET|hunter2|login-user-secret|private description/.test(text)) leaks.push(path);
  let body = null; try { body = JSON.parse(text); } catch (e) {}
  return { status: res.status, body, text, headers: res.headers };
}
// The original 2.2 tests describe the Workers Paid profile (one run builds the whole snapshot). They pin it
// explicitly; the Workers Free profile (the default since 2.2.1) is covered by free-plan.test.mjs.
async function fresh(opts) {
  offset = 0;
  opts = Object.assign({ worker: WORKER, frontend: FRONTEND }, opts || {});
  opts.env = Object.assign({ FLIPHUB_PLAN: "paid" }, opts.env || {});
  return createHarness(opts);
}
function meta(h) { return JSON.parse(h.bucket.textOf("snapshot/meta.json")); }
async function snapshot(h, email) { const r = await api(h, "/api/fh/private/snapshot", email || "admin@plnt.test"); assert.equal(r.status, 200, r.text); return r.body; }
function byId(view, id) { return view.tasks.find((t) => t.id === id); }

test("cron builds a complete snapshot with no browser and only GET calls to ClickUp", async () => {
  const h = await fresh();
  await h.cron();
  const m = meta(h);
  assert.equal(m.taskCount, 881);
  assert.ok(m.version && m.syncedAt);
  assert.equal(m.lastMode, "full");
  assert.ok(h.clickup.calls.length <= 12, "full sync uses ~11 ClickUp calls, got " + h.clickup.calls.length);
  assert.equal(h.clickup.writeCalls().length, 0);
  assert.ok(h.bucket.keys("snapshot/details/").length === 16);
  assert.ok(h.bucket.keys("snapshot/views/").length >= 6);
});

test("employee page loads read the shared snapshot: zero ClickUp calls per load", async () => {
  const h = await fresh();
  await h.cron();
  const before = h.clickup.calls.length;
  for (let i = 0; i < 20; i += 1) {
    for (const email of ["admin@plnt.test", "helmi@plnt.test", "aina@plnt.test"]) await snapshot(h, email);
  }
  await api(h, "/api/fh/private/task?id=" + h.clickup.tasks[3].id, "admin@plnt.test");
  await api(h, "/api/fh/private/snapshot/version", "admin@plnt.test");
  await api(h, "/api/fh/private/tasks?page=2", "admin@plnt.test");
  assert.equal(h.clickup.calls.length - before, 0);
  // A client sends back the version it received; with nothing changed the server answers "unchanged".
  const received = (await snapshot(h, "admin@plnt.test")).view.version;
  const v = await api(h, "/api/fh/private/snapshot?since=" + encodeURIComponent(received), "admin@plnt.test");
  assert.equal(v.body.unchanged, true);
  assert.equal(v.headers.get("Cache-Control"), "no-store");
});

test("first request with no snapshot prepares it once (deduplicated)", async () => {
  const h = await fresh();
  const results = await Promise.all([1, 2, 3, 4, 5].map(() => api(h, "/api/fh/private/snapshot", "admin@plnt.test")));
  results.forEach((r) => assert.equal(r.status, 200));
  await h.settle();
  const fullRuns = h.clickup.calls.filter((c) => c.path.includes("/field")).length;
  assert.equal(fullRuns, 1, "only one synchronization ran");
});

test("incremental sync picks up new tasks, renames, status, marketer, website assignee, links and SKU", async () => {
  const h = await fresh();
  await h.cron();
  advance(5 * 60000);
  const t0 = h.clickup.tasks[10], t1 = h.clickup.tasks[9], t2 = h.clickup.tasks[12];
  h.clickup.touch(t0, { name: "Renamed Product", status: { status: "KILL", color: "#dc2626", type: "closed" } });
  h.clickup.touch(t1, { assignees: [{ id: MARKETERS.akhmal.id, username: MARKETERS.akhmal.username }] });
  h.clickup.setField(t2, "sku", "NEW-SKU-1");
  h.clickup.setField(t2, "myLink", "https://brandnew.kedaisini.com");
  h.clickup.setField(t2, "websiteAssignee", [{ id: 77000002, username: "Haziq" }]);
  const created = h.clickup.addTask("Fresh From ClickUp");
  const calls = h.clickup.calls.length;
  await h.cron();
  assert.ok(h.clickup.calls.length - calls <= 2, "incremental uses 1-2 ClickUp calls");
  const view = (await snapshot(h)).view;
  assert.equal(byId(view, t0.id).name, "Renamed Product");
  assert.equal(byId(view, t0.id).status, "KILL");
  assert.deepEqual(byId(view, t1.id).marketers.map((m) => m.key), ["akhmal"]);
  assert.equal(byId(view, t2.id).sku, "NEW-SKU-1");
  assert.equal(byId(view, t2.id).markets.MY.url, "https://brandnew.kedaisini.com/");
  assert.deepEqual(byId(view, t2.id).website_assignees.map((u) => u.id), ["77000002"]);
  assert.ok(byId(view, created.id), "new task appears without manual sync");
  const kinds = view.changes.map((c) => c.kind);
  ["created", "status", "marketer", "name", "sku", "link", "website_assignee"].forEach((k) => assert.ok(kinds.includes(k), "change log has " + k));
  assert.equal(byId(view, t0.id).markets.MY.hero.state, "not_applicable", "KILL website drops out of image queue");
});

test("full reconciliation removes archived tasks and restores RUNNING websites", async () => {
  const h = await fresh();
  await h.cron();
  const gone = h.clickup.tasks[20];
  h.clickup.archive(gone);
  advance(31 * 60000);
  await h.cron();
  const view = (await snapshot(h)).view;
  assert.equal(byId(view, gone.id), undefined);
  assert.ok(view.changes.some((c) => c.kind === "removed" && c.id === gone.id));
});

test("ClickUp outage keeps the last complete snapshot, backs off, then recovers automatically", async () => {
  const h = await fresh();
  await h.cron();
  const good = meta(h);
  advance(5 * 60000);
  h.clickup.failAll = true;
  await h.cron();
  let m = meta(h);
  assert.equal(m.dataVersion, good.dataVersion, "ClickUp data unchanged (queues may still update verification states)");
  assert.equal(m.consecutiveFailures, 1);
  assert.equal(m.syncedAt, good.syncedAt, "sync time is not refreshed on failure");
  assert.ok(m.nextRetryAt);
  const v = await api(h, "/api/fh/private/snapshot/version", "helmi@plnt.test");
  assert.equal(v.body.meta.state, "degraded");
  assert.equal((await snapshot(h, "helmi@plnt.test")).view.tasks.length > 0, true, "employees still get the last authorized data");
  advance(20 * 60000);
  const stale = await api(h, "/api/fh/private/snapshot/version", "helmi@plnt.test");
  assert.equal(stale.body.meta.state, "stale", "never labelled live when stale");
  h.clickup.failAll = false;
  advance(5 * 60000);
  await h.cron();
  m = meta(h);
  assert.equal(m.consecutiveFailures, 0);
  assert.notEqual(m.syncedAt, good.syncedAt);
});

test("incomplete pagination never replaces the snapshot; the job resumes and completes", async () => {
  const h = await fresh();
  await h.cron();
  const before = meta(h);
  const archived = h.clickup.tasks[30];
  h.clickup.archive(archived);  // archival is only visible to a full reconciliation
  h.clickup.failPages = new Set([4]);
  advance(31 * 60000);
  await h.cron();
  let m = meta(h);
  assert.equal(m.dataVersion, before.dataVersion, "no partial data committed");
  assert.ok(h.bucket.textOf("sync/job.json"), "resumable job kept");
  assert.ok(m.lastError && m.lastError.code);
  h.clickup.failPages = new Set();
  advance(6 * 60000);
  await h.cron();
  m = meta(h);
  assert.notEqual(m.dataVersion, before.dataVersion);
  assert.equal(h.bucket.textOf("sync/job.json"), null, "job cleaned up");
  assert.equal(h.bucket.keys("sync/staging/").length, 0);
  assert.equal(byId((await snapshot(h)).view, archived.id), undefined, "completed reconciliation applied");
});

test("a sudden large drop requires a second full sync to confirm", async () => {
  const h = await fresh();
  await h.cron();
  const all = h.clickup.tasks.slice();
  h.clickup.tasks = all.slice(0, 300);
  advance(31 * 60000);
  await h.cron();
  assert.equal(meta(h).taskCount, 881, "first drop rejected");
  assert.equal(meta(h).lastError.code, "LARGE_DROP_UNCONFIRMED");
  advance(6 * 60000);
  await h.cron();
  assert.equal(meta(h).taskCount, 300, "confirmed by second full sync");
});

test("marketers: all four verified IDs, suffixed names, multiple marketers, unmapped assignees", async () => {
  const h = await fresh();
  await h.cron();
  const view = (await snapshot(h)).view;
  for (const [key, m] of Object.entries(MARKETERS)) {
    const task = view.tasks.find((t) => t.marketers.length === 1 && t.marketers[0].id === String(m.id));
    assert.ok(task, "found task for " + key);
    assert.equal(task.marketers[0].key, key);
    assert.ok(!task.unmapped_assignees.length);
  }
  const suffixed = view.tasks.find((t) => t.marketers.some((m) => m.key === "qisaidi"));
  assert.equal(suffixed.marketers.find((m) => m.key === "qisaidi").name, "Qi Saidi");
  const multi = view.tasks.filter((t) => t.marketers.length > 1);
  assert.ok(multi.length > 0 && multi.every((t) => t.marketers.length === 2));
  const unknown = view.tasks.filter((t) => t.unmapped_assignees.some((a) => a.id === String(UNKNOWN_ASSIGNEE.id)));
  assert.ok(unknown.length > 0);
  unknown.forEach((t) => { assert.equal(t.marketers.length, 0, "unknown assignee never becomes another marketer"); assert.equal(t.unmapped_assignees[0].name, "Farid"); });
  // website assignees never leak into marketers
  view.tasks.forEach((t) => t.marketers.forEach((m) => assert.ok(!["77000001", "77000002"].includes(m.id))));
  const unassigned = view.tasks.filter((t) => !t.marketers.length && !t.unmapped_assignees.length);
  assert.ok(unassigned.length > 0);
});

test("administrator R2 mapping is preserved and merged; conflicting IDs are ignored", async () => {
  const h = await fresh();
  await h.bucket.put("config/marketer-users.json", JSON.stringify({ helmi: ["99999001"], zulalif: "294686500" }));
  await h.cron();
  const view = (await snapshot(h)).view;
  const farid = view.tasks.find((t) => t.marketers.some((m) => m.id === "99999001"));
  assert.equal(farid.marketers[0].key, "helmi", "admin-added ID maps to Helmi");
  const helmiVerified = view.tasks.find((t) => t.marketers.some((m) => m.id === "294686500"));
  assert.equal(helmiVerified.marketers.find((m) => m.id === "294686500").key, "helmi", "verified ID cannot be stolen");
  const map = await api(h, "/api/fh/private/marketer-map", "admin@plnt.test");
  assert.equal(map.status, 200);
  assert.equal(map.body.conflicts.length, 1);
  assert.equal(h.clickup.calls.filter((c) => c.path.includes("/task?")).length, 9, "mapping review uses the snapshot, not ClickUp");
});

test("role filtering applies to every response, including cached views and details", async () => {
  const h = await fresh();
  await h.cron();
  const admin = (await snapshot(h, "admin@plnt.test")).view.tasks;
  const helmi = (await snapshot(h, "helmi@plnt.test")).view.tasks;
  const qi = (await snapshot(h, "qi@plnt.test")).view.tasks;
  const aina = (await snapshot(h, "aina@plnt.test")).view.tasks;
  assert.equal(admin.length, 881);
  assert.ok(helmi.length > 0 && helmi.every((t) => t.marketers.some((m) => m.key === "helmi")));
  assert.ok(qi.every((t) => t.marketers.some((m) => m.key === "qisaidi")));
  assert.ok(aina.every((t) => !t.website_assignees.length || t.website_assignees.some((u) => u.id === "77000001")));
  const otherTask = admin.find((t) => !t.marketers.some((m) => m.key === "helmi"));
  assert.equal((await api(h, "/api/fh/private/task?id=" + otherTask.id, "helmi@plnt.test")).status, 404);
  assert.equal((await api(h, "/api/fh/private/task?id=" + helmi[0].id, "helmi@plnt.test")).status, 200);
  assert.equal((await api(h, "/api/fh/private/verify-https?id=" + otherTask.id + "&market=MY", "helmi@plnt.test")).status, 404);
  const heroTask = admin.find((t) => t.markets.MY.hero.state === "available" && !t.marketers.some((m) => m.key === "helmi"));
  if (heroTask) {
    assert.equal((await api(h, heroTask.markets.MY.hero.hero_url.split("?")[0], "helmi@plnt.test")).status, 404, "private image filtered by role");
    const img = await h.call(heroTask.markets.MY.hero.hero_url, { headers: authHeaders("admin@plnt.test") });
    assert.equal(img.status, 200);
    assert.match(img.headers.get("Cache-Control"), /^private/);
  }
  const page = await api(h, "/api/fh/private/tasks?page=0", "qi@plnt.test");
  assert.ok(page.body.tasks.every((t) => t.marketers.some((m) => m.key === "qisaidi")));
  for (const p of ["/api/fh/private/admin/overview", "/api/fh/private/assets", "/api/fh/private/marketer-map"]) assert.equal((await api(h, p, "helmi@plnt.test")).status, 403, p);
  assert.equal((await api(h, "/api/fh/private/admin/sync", "aina@plnt.test", { method: "POST", body: "{}" })).status, 403);
});

test("unauthorized, tampered, expired, wrong-audience and revoked sessions get nothing", async () => {
  const h = await fresh();
  await h.cron();
  const paths = ["/api/fh/private/snapshot", "/api/fh/private/snapshot/version", "/api/fh/private/task?id=" + h.clickup.tasks[1].id, "/api/fh/private/session"];
  for (const p of paths) {
    assert.equal((await api(h, p)).status, 401, "no token " + p);
    const tampered = signAccessJwt("admin@plnt.test").replace(/\.[^.]+$/, ".AAAA");
    assert.equal((await api(h, p, null, { headers: { "Cf-Access-Jwt-Assertion": tampered } })).status, 403);
    assert.equal((await api(h, p, null, { headers: { "Cf-Access-Jwt-Assertion": signAccessJwt("admin@plnt.test", { expIn: -10 }) } })).status, 403);
    assert.equal((await api(h, p, null, { headers: { "Cf-Access-Jwt-Assertion": signAccessJwt("admin@plnt.test", { aud: "other" }) } })).status, 403);
    assert.equal((await api(h, p, "stranger@plnt.test")).status, 403, "unknown identity");
  }
  // revoke Helmi after his view is cached in the isolate
  await snapshot(h, "helmi@plnt.test");
  const roles = JSON.parse(h.env.FLIPHUB_EMPLOYEE_ROLES); delete roles["helmi@plnt.test"]; h.env.FLIPHUB_EMPLOYEE_ROLES = JSON.stringify(roles);
  const r = await api(h, "/api/fh/private/snapshot", "helmi@plnt.test");
  assert.equal(r.status, 403);
  assert.ok(!r.body.view);
  assert.equal((await api(h, "/api/fh/private/snapshot/version", "helmi@plnt.test")).status, 403, "polling detects revocation");
});

test("direct page links and private scripts are gated by the Worker", async () => {
  const h = await fresh();
  for (const p of ["/websites.html", "/dashboard.html", "/task-details.html", "/preview.html"]) {
    assert.equal((await h.call(p)).status, 401, p);
    const ok = await h.call(p, { headers: authHeaders("helmi@plnt.test") });
    assert.equal(ok.status, 200); assert.match(await ok.text(), /shell\.js/);
  }
  assert.equal((await h.call("/integration.html", { headers: authHeaders("helmi@plnt.test") })).status, 403);
  assert.equal((await h.call("/integration.html", { headers: authHeaders("admin@plnt.test") })).status, 200);
  for (const s of ["/assets/js/shell.js", "/assets/js/dashboard.js", "/assets/js/workspace-extra.js"]) {
    assert.equal((await h.call(s)).status, 401, s);
    assert.equal((await h.call(s, { headers: authHeaders("aina@plnt.test") })).status, 200, s);
  }
  assert.equal((await h.call("/")).status, 200, "homepage is public shell");
  assert.equal((await h.call("/assets/js/local-assets.js")).status, 404, "stale manifest removed");
});

test("HTTPS verification: automatic, persisted in R2, redirects validated, killed sites skipped", async () => {
  const h = await fresh({ env: { VERIFY_BATCH: "500", TICK_FETCH_BUDGET: "1500", HERO_BATCH: "0" } });
  await h.cron();
  const view = (await snapshot(h)).view;
  const kill = view.tasks.filter((t) => t.status === "KILL" && t.markets.MY.url && t.markets.MY.domain_state === "approved");
  kill.forEach((t) => { assert.equal(h.bucket.textOf(`verification/${t.id}/MY.json`), null, "KILL not verified"); assert.equal(t.markets.MY.verify.status, "not_checked"); });
  const httpTasks = view.tasks.filter((t) => t.status !== "KILL" && t.markets.MY.url && t.markets.MY.url.startsWith("http:"));
  assert.ok(httpTasks.length > 100);
  const states = {};
  httpTasks.forEach((t) => { states[t.markets.MY.verify.status] = (states[t.markets.MY.verify.status] || 0) + 1; });
  assert.ok(states.verified > 50, JSON.stringify(states));
  const verified = httpTasks.find((t) => t.markets.MY.verify.status === "verified");
  const rec = JSON.parse(h.bucket.textOf(`verification/${verified.id}/MY.json`));
  ["original_url", "verified_url", "status", "http_status", "checked_at", "response_ms", "reason"].forEach((k) => assert.ok(k in rec, k));
  assert.equal(rec.original_url, verified.markets.MY.url);
  assert.ok(rec.verified_url.startsWith("https://"));
  assert.equal(verified.markets.MY.verify.https_url, rec.verified_url);
  const bad = httpTasks.find((t) => t.markets.MY.verify.reason === "REDIRECT_NOT_ALLOWED");
  assert.ok(bad, "redirect to a foreign host is rejected");
  assert.equal(bad.markets.MY.verify.https_url, null);
  const www = httpTasks.find((t) => t.markets.MY.verify.https_url && t.markets.MY.verify.https_url.includes("://www."));
  assert.ok(www, "allowed redirect host accepted");
  // drain the backlog (VERIFY_BATCH is capped per run), let 2.6.8's 5-min first retry settle onto its 15-min step, then confirm valid results are reused
  for (let i = 0; i < 6 && meta(h).lastTick.verifyBacklog > 0; i += 1) { advance(60000); await h.cron(); }
  assert.equal(meta(h).lastTick.verifyBacklog, 0);
  advance(5 * 60000); await h.cron();
  const webCalls = h.web.calls.length;
  advance(5 * 60000);
  await h.cron();
  const again = (await snapshot(h)).view;
  assert.equal(byId(again, verified.id).markets.MY.verify.status, "verified");
  assert.equal(h.web.calls.filter((c) => !c.url.includes("luxana")).length - webCalls, 0, "valid results reused, nothing re-verified");
  // URL change triggers re-verification
  const task = h.clickup.tasks.find((t) => t.id === verified.id);
  h.clickup.setField(task, "myLink", "http://changedurl.grabsini.com");
  advance(5 * 60000);
  await h.cron();
  const changed = byId((await snapshot(h)).view, verified.id);
  assert.equal(changed.markets.MY.url, "http://changedurl.grabsini.com/");
  assert.equal(JSON.parse(h.bucket.textOf(`verification/${verified.id}/MY.json`)).original_url, "http://changedurl.grabsini.com/");
});

test("hero images import automatically into R2; ambiguous pages need review; KILL is not applicable", async () => {
  const h = await fresh({ env: { VERIFY_BATCH: "500", TICK_FETCH_BUDGET: "3000", HERO_BATCH: "400" } });
  await h.cron();
  // 2.3.1: HTTPS links are verified before their hero is imported, so imports complete over the scheduled ticks (every 5 min).
  for (let i = 0; i < 3; i += 1) { advance(5 * 60000); await h.cron(); }
  let view = (await snapshot(h)).view;
  const available = view.tasks.filter((t) => t.markets.MY.hero.state === "available");
  assert.ok(available.length > 50, "imported " + available.length);
  const t = available[0];
  // 2.3: new imports are stored under products/<registered domain>/<subdomain>/<MARKET>/hero.<ext>
  const host = new URL(t.markets.MY.verify.https_url).hostname.replace(/^www\./, "");
  const reg = host.split(".").slice(-2).join("."), sub = host.slice(0, -reg.length - 1);
  const key = h.bucket.keys(`products/${reg}/${sub || "_root"}/MY/`).find((k) => /\/hero\./.test(k));
  assert.match(key || "", /^products\/[^/]+\/[^/]+\/MY\/hero\.(webp|png|jpg|avif)$/);
  assert.equal(t.markets.MY.hero.thumb_kind, "original-fallback", "no Images binding → labelled fallback");
  view.tasks.filter((x) => ["KILL", "REQUEST", "IN PLANNING"].includes(x.status)).forEach((x) => assert.equal(x.markets.MY.hero.state, "not_applicable"));
  assert.ok(!view.tasks.some((x) => ["pending", "importing"].includes(x.markets.MY.hero.state) && x.markets.MY.hero.state === "loading"));
  // ambiguous → pending (retry with backoff) → review after bounded attempts
  let review = [];
  for (let i = 0; i < 15 && !review.length; i += 1) { advance(31 * 60000); await h.cron(); view = (await snapshot(h)).view; review = view.tasks.filter((x) => x.markets.MY.hero.state === "review"); }
  assert.ok(review.length > 0, "ambiguous pages go to review after retries");
  const unavailable = view.tasks.filter((x) => x.markets.MY.hero.state === "unavailable" || x.markets.SG.hero.state === "unavailable");
  assert.ok(unavailable.length > 0, "no-image pages end as unavailable, not loading");
  // unchanged images are not downloaded again (even when the weekly re-check runs)
  const src = t.markets.MY.hero.source_url;
  const imgCalls = h.web.calls.filter((c) => c.url === src).length;
  for (let i = 0; i < 3; i += 1) { advance(3 * 24 * 3600000); await h.cron(); }
  assert.equal(h.web.calls.filter((c) => c.url === src).length, imgCalls, "same source image not re-downloaded");
  // admin review stores the chosen genuine image
  const r = review[0];
  const detail = await api(h, "/api/fh/private/task?id=" + r.id, "admin@plnt.test");
  const cands = detail.body.task.markets.MY.hero.admin.candidates;
  assert.ok(cands.length >= 2);
  const saved = await api(h, "/api/fh/private/hero/cache", "admin@plnt.test", { method: "POST", body: JSON.stringify({ taskId: r.id, market: "MY", imageUrl: cands[0].url }) });
  assert.equal(saved.status, 200, saved.text);
  await h.settle();
  assert.equal(byId((await snapshot(h)).view, r.id).markets.MY.hero.state, "available");
  const evil = await api(h, "/api/fh/private/hero/cache", "admin@plnt.test", { method: "POST", body: JSON.stringify({ taskId: r.id, market: "MY", imageUrl: "https://evil.example.com/x.webp" }) });
  assert.equal(evil.status, 400);
  // status change to KILL removes it from queues and the gallery data; back to RUNNING restores
  const run = h.clickup.tasks.find((x) => x.id === t.id);
  h.clickup.touch(run, { status: { status: "KILL", color: "#dc2626", type: "closed" } });
  advance(5 * 60000); await h.cron();
  /* 2.5.0 (corrected): archiving a product must NOT discard its genuine artwork. A killed product that still has a
     stored hero reports "stored" (preserved, shown as archived, excluded from live coverage); a killed product that
     never had one still reports "not_applicable". The previous expectation ("not_applicable" for both) described the
     pre-2.5.0 behaviour where a preserved image was hidden. */
  const killedView = (await snapshot(h)).view;
  assert.equal(byId(killedView, t.id).markets.MY.hero.state, "stored", "preserved artwork on an archived product");
  assert.ok(byId(killedView, t.id).markets.MY.hero.hero_url, "preserved artwork is still served");
  const killedNoHero = killedView.tasks.find((x) => x.status === "KILL" && x.id !== t.id && x.markets.MY && x.markets.MY.available);
  if (killedNoHero) assert.equal(killedNoHero.markets.MY.hero.state, "not_applicable", "archived without artwork stays not_applicable");
  h.clickup.touch(run, { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
  advance(5 * 60000); await h.cron();
  assert.equal(byId((await snapshot(h)).view, t.id).markets.MY.hero.state, "available", "restored without re-download");
});

test("legacy 2.1 hero objects in R2 are preserved and reused", async () => {
  const h = await fresh({ env: { HERO_BATCH: "0" } });
  const id = h.clickup.tasks[1].id;
  await h.bucket.put(`heroes/${id}/my/original-image.webp`, new Uint8Array(4000).fill(1), { httpMetadata: { contentType: "image/webp" }, customMetadata: { sourceUrl: "https://cdn.luxana.app/x/hero.webp", updatedAt: "2026-12-18T00:00:00.000Z" } });
  await h.cron();
  const t = byId((await snapshot(h)).view, id);
  assert.equal(t.markets.MY.hero.state, t.status === "KILL" || !t.markets.MY.url ? "not_applicable" : "available");
});

test("cron runs are deduplicated across isolates by the R2 lock", async () => {
  const h = await fresh();
  const other = await createHarness({ worker: WORKER, frontend: FRONTEND, bucket: h.bucket, clickup: h.clickup, web: h.web, env: { FLIPHUB_PLAN: "paid" } });
  await Promise.all([h.cron(), other.cron()]);
  const fieldCalls = h.clickup.calls.filter((c) => c.path.includes("/field")).length;
  assert.equal(fieldCalls, 1, "only one isolate synchronized");
});

test("stale snapshot triggers a controlled background refresh from requests (cron fallback)", async () => {
  const h = await fresh();
  await h.cron();
  const before = meta(h).lastTickAt;
  advance(16 * 60000);
  await api(h, "/api/fh/private/snapshot/version", "admin@plnt.test");
  await h.settle();
  assert.notEqual(meta(h).lastTickAt, before);
  const calls = h.clickup.calls.length;
  await api(h, "/api/fh/private/snapshot/version", "admin@plnt.test");
  await h.settle();
  assert.equal(h.clickup.calls.length, calls, "no repeated refresh");
});

test("admin manual refresh is bounded; retry-failed requeues", async () => {
  const h = await fresh();
  await h.cron();
  const a = await api(h, "/api/fh/private/admin/sync", "admin@plnt.test", { method: "POST", body: JSON.stringify({ mode: "incremental" }) });
  assert.equal(a.status, 202);
  await h.settle();
  const b = await api(h, "/api/fh/private/admin/sync", "admin@plnt.test", { method: "POST", body: JSON.stringify({ mode: "full" }) });
  assert.equal(b.status, 429);
  const r = await api(h, "/api/fh/private/admin/retry", "admin@plnt.test", { method: "POST", body: JSON.stringify({ queue: "verification" }) });
  assert.equal(r.status, 200);
  await h.settle();
  const o = await api(h, "/api/fh/private/admin/overview", "admin@plnt.test");
  assert.equal(o.status, 200);
  ["total", "verified", "https_original", "pending", "failed", "missing"].forEach((k) => assert.ok(k in o.body.verification, k));
});

test("public catalogue stays disabled without approval and exposes no internal data", async () => {
  const h = await fresh();
  await h.cron();
  const r = await api(h, "/api/fh/public/catalogue");
  assert.equal(r.status, 200);
  assert.equal(r.body.configured, false);
  assert.equal(r.body.products.length, 0);
  const t = (await snapshot(h)).view.tasks.find((x) => x.markets.MY.hero.state === "available");
  if (t) assert.equal((await api(h, `/api/fh/public/assets/${t.id}/my/hero`)).status, 404);
});

test("no credential exposure and no ClickUp write operations anywhere", async () => {
  const h = await fresh({ env: { VERIFY_BATCH: "100", TICK_FETCH_BUDGET: "400", HERO_BATCH: "20" } });
  await h.cron();
  const admin = await api(h, "/api/fh/private/snapshot", "admin@plnt.test");
  for (const t of admin.body.view.tasks.slice(0, 40)) await api(h, "/api/fh/private/task?id=" + t.id, "admin@plnt.test");
  await api(h, "/api/fh/private/admin/overview", "admin@plnt.test");
  await api(h, "/api/fh/schema", "admin@plnt.test");
  await api(h, "/api/fh/health");
  for (const k of h.bucket.keys("")) { const txt = h.bucket.textOf(k) || ""; assert.ok(!txt.includes(TOKEN) && !txt.includes(PW_SECRET) && !txt.includes(USERNAME_SECRET) && !txt.includes("private description"), "R2 leak in " + k); }
  assert.deepEqual(leaks, [], "API responses leaked secrets: " + leaks.join(","));
  assert.equal(h.clickup.writeCalls().length, 0);
});
