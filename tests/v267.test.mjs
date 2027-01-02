// PLNT FlipHub 2.6.7 — Worker and browser-module tests: canonical request priority, the live task read, field metadata reuse,
// the save queue and automatic hero recovery. The real worker.js runs against the mocked ClickUp API, R2, product websites.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { createHarness, authHeaders } from "./server.mjs";
import { LIST_ID, WEB_TEAM } from "./mocks.mjs";

const P = (f) => new URL(f, import.meta.url).pathname;
const ADMIN = "admin@plnt.test", HELMI = "helmi@plnt.test", AKHMAL = "akhmal@plnt.test", TOKEN = "recovery-token-for-tests-0123456789";
const ROLES = { [ADMIN]: { role: "admin", name: "Amir Admin" }, [HELMI]: { role: "marketer", name: "Helmi", marketerKey: "helmi" }, [AKHMAL]: { role: "marketer", name: "Akhmal", marketerKey: "akhmal" } };
const harness = (env, count = 24) => createHarness({ worker: P("../integration/worker.js"), frontend: P("../frontend"), count, env: Object.assign({ FLIPHUB_PLAN: "paid", VERIFY_BATCH: "400", HERO_BATCH: "0", CLICKUP_WRITE_ENABLED: "1", FLIPHUB_EMPLOYEE_ROLES: JSON.stringify(ROLES) }, env || {}) });
async function api(h, path, who, body, headers) {
  const res = await h.call(path, { method: body ? "POST" : "GET", headers: Object.assign({}, who ? authHeaders(who) : {}, body ? { Origin: "https://fliphub.test", "Content-Type": "application/json" } : {}, headers || {}), body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch (e) {}
  return { status: res.status, body: json, headers: res.headers, text };
}
const LIVE = "/api/fh/private/task/live?id=", FIELD_WEB = "09af1db2-8f93-4e6a-9d1a-475327449ae2";
const reads = (h, id) => h.clickup.calls.filter((c) => c.method === "GET" && c.path.startsWith(`/api/v2/task/${id}`)).length;
const J = (h, k) => JSON.parse(h.bucket.textOf(k));
function statusModule() { const w = { }; w.window = w; vm.runInNewContext(fs.readFileSync(P("../frontend/assets/js/status.js"), "utf8"), w); return w.FH.status; }
function queueModule() { const noop = () => {}, w = { addEventListener: noop, document: { addEventListener: noop } }; w.window = w; vm.runInNewContext(fs.readFileSync(P("../frontend/assets/js/fields.js"), "utf8"), Object.assign(w, { Promise, setTimeout, clearTimeout })); return w.FH.fields.createSaveQueue; }

/* ============================== priority ============================== */
test("2.6.7 priority: every ClickUp form is normalised by the Worker and delivered to the list", async () => {
  const h = await harness(), forms = [{ id: "1", priority: "urgent" }, { priority: "urgent" }, 1, "1", "Urgent", { id: 2 }, "high", { id: "3" }, "low", null, "", { id: "9", priority: "odd" }];
  forms.forEach((p, i) => h.clickup.touch(h.clickup.tasks[i], { priority: p }));
  await h.cron(); await h.cron();
  const view = (await api(h, "/api/fh/private/snapshot", ADMIN)).body.view;
  assert.deepEqual(forms.map((_, i) => view.tasks.find((t) => t.id === h.clickup.tasks[i].id).priority), [1, 1, 1, 1, 1, 2, 2, 3, 4, null, null, null]);
});
test("2.6.7 priority: exact Request order, oldest first, with unknown values never treated as urgent or unassigned", () => {
  const S = statusModule(), at = (d) => `2026-01-${String(d).padStart(2, "0")}T00:00:00Z`, one = [{ id: 1, name: "Aina" }];
  const r = (id, priority, web, day, more) => Object.assign({ id, status: "REQUEST", priority, website_assignees: web, date_created: day ? at(day) : null, marketers: [{ key: "helmi" }] }, more);
  const list = [r("other", 3, one, 1), r("none-open", null, [], 2), r("high-set", 2, one, 3), r("urgent-set", 1, one.concat({ id: 2 }), 4), r("high-open", 2, [], 5), r("urgent-new", 1, [], 9), r("urgent-old", { id: "1" }, [null], 6),
    r("tie-b", 1, [], 7), r("tie-a", 1, [], 7), r("no-date", 1, [], 0), r("field-missing", 1, undefined, 1), r("flagged", 1, [], 1, { website_assignees_unknown: true })];
  const want = ["urgent-old", "tie-a", "tie-b", "urgent-new", "no-date", "high-open", "field-missing", "flagged", "urgent-set", "high-set", "none-open", "other"];
  for (let k = 0; k < 20; k += 1) assert.deepEqual([...list].sort(() => Math.random() - 0.5).sort(S.compareRequests).map((x) => x.id), want);
  assert.equal(list.filter(S.isUrgentUnassigned).length, 5);
  assert.equal(S.isUrgentUnassigned({ status: "READY", priority: 1, website_assignees: [] }), false, "only inside Request");
  assert.equal(S.isUrgentUnassigned({ status: "REQUEST", name: "URGENT product", website_assignees: [], due_date: at(1) }), false, "never inferred from a name or a date");
  const mixed = [{ id: "run1", status: "RUNNING" }, r("x", 3, one, 1), { id: "run2", status: "RUNNING" }, r("y", 1, [], 1), r("z", 2, [], 1), { id: "ready", status: "READY" }];
  assert.deepEqual(Array.from(S.orderDefault(mixed), (x) => x.id), ["y", "run1", "z", "run2", "x", "ready"], "other statuses keep their order");
});
test("2.6.7 priority: a task delivered without the Website Assignee field is not reported as unassigned", async () => {
  const h = await harness(), t = h.clickup.tasks[0]; t.custom_fields = t.custom_fields.filter((f) => f.id !== FIELD_WEB); h.clickup.touch(t);
  await h.cron(); await h.cron();
  const v = (await api(h, "/api/fh/private/snapshot", ADMIN)).body.view.tasks.find((x) => x.id === t.id);
  assert.equal(v.website_assignees_unknown, true);
});
test("2.6.7 upgrade: views stored by 2.6.6 are rebuilt once although no ClickUp task changed", async () => {
  const h = await harness(); await h.cron(); await h.cron();
  const meta = J(h, "snapshot/meta.json"); delete meta.viewFormats; Object.keys(meta.viewVersions).forEach((k) => { meta.viewVersions[k] = "old"; });
  await h.bucket.put("snapshot/meta.json", JSON.stringify(meta));
  const old = J(h, "snapshot/views/admin.json"); old.tasks.forEach((t) => { delete t.priority; }); await h.bucket.put("snapshot/views/admin.json", JSON.stringify(old));
  await h.cron();
  assert.ok(J(h, "snapshot/views/admin.json").tasks.every((t) => "priority" in t));
});

/* ============================== live read ============================== */
test("2.6.7 live: the answer comes from ClickUp, not from the stored snapshot, and hides credentials", async () => {
  const h = await harness(); await h.cron(); await h.cron();
  const t = h.clickup.tasks[3]; h.clickup.setField(t, "remarks", "Changed in ClickUp"); h.clickup.touch(t, { priority: { id: "1", priority: "urgent" } }); h.clickup.setField(t, "websiteAssignee", []);
  const stale = await api(h, "/api/fh/private/task?id=" + t.id, ADMIN); assert.notEqual(stale.body.task.remarks, "Changed in ClickUp");
  const live = await api(h, LIVE + t.id, ADMIN);
  assert.equal(live.status, 200, live.text); assert.equal(live.body.source, "clickup"); assert.equal(live.body.task.remarks, "Changed in ClickUp"); assert.equal(live.body.task.priority, 1); assert.deepEqual(live.body.task.website_assignees, []);
  assert.equal(live.body.revision, Number(t.date_updated)); assert.ok(live.body.task.markets.MY.hero, "image and website state are kept"); assert.equal(live.body.task.can_edit_task, true);
  assert.ok(!/never-show|HARNESS_SECRET/.test(live.text)); assert.match(live.headers.get("cache-control"), /no-store/);
  await h.settle();
  assert.equal((await api(h, "/api/fh/private/task?id=" + t.id, ADMIN)).body.task.remarks, "Changed in ClickUp", "the newer copy is used by later reads as well");
});
test("2.6.7 live: sign-in, role and task permission are checked on every request, also when access ends", async () => {
  const h = await harness({ CLICKUP_WRITE_ROLES: "admin" }); await h.cron(); await h.cron();
  const t = h.clickup.tasks.find((x) => x.assignees.length === 1 && x.assignees[0].id === 294686500);
  assert.equal((await api(h, LIVE + t.id)).status, 401);
  const before = reads(h, t.id);
  assert.equal((await api(h, LIVE + t.id, AKHMAL)).status, 404, "another marketer"); assert.equal(reads(h, t.id), before, "and no ClickUp request is spent on it");
  const own = await api(h, LIVE + t.id, HELMI); assert.equal(own.status, 200); assert.equal(own.body.task.can_edit_task, false, "read-only role");
  h.clickup.touch(t, { assignees: [{ id: 113526868, username: "Akhmal" }] });
  await new Promise((r) => setTimeout(r, 2100));
  assert.equal((await api(h, LIVE + t.id, HELMI)).status, 404, "the task was reassigned in ClickUp");
  const pub = (await import("../integration/public-worker.js")).default;
  assert.equal((await pub.fetch(new Request("https://x.test" + LIVE + t.id), { FLIPHUB_ASSETS: h.bucket })).status, 404, "customers cannot reach it");
});
test("2.6.7 live: simultaneous readers share one ClickUp request and a save is never followed by an older answer", async () => {
  const h = await harness(); await h.cron(); await h.cron();
  const t = h.clickup.tasks[5]; h.clickup.latencyMs = 60; h.clickup.calls = [];
  const all = await Promise.all(Array.from({ length: 6 }, () => api(h, LIVE + t.id, ADMIN)));
  assert.ok(all.every((r) => r.status === 200)); assert.equal(reads(h, t.id), 1); h.clickup.latencyMs = 0;
  const base = all[0].body.task, save = await api(h, "/api/fh/private/task/update", ADMIN, { taskId: t.id, inline: true, baseValues: { priority: base.priority }, changes: { priority: 1 } });
  assert.equal(save.status, 200, save.text);
  const next = await api(h, LIVE + t.id, ADMIN); assert.equal(next.body.task.priority, 1, "the shared copy was replaced by the save");
});
test("2.6.7 live: Retry-After is passed on, respected for everybody, and reads are bounded per minute", async () => {
  const h = await harness({ LIVE_READS_PER_MINUTE: "3" }); await h.cron(); await h.cron();
  const ids = h.clickup.tasks.slice(0, 8).map((t) => t.id); h.clickup.rateLimitPerMinute = 0; h.clickup.calls = [];
  const limited = await api(h, LIVE + ids[0], ADMIN); assert.equal(limited.status, 429); assert.equal(limited.headers.get("retry-after"), "1"); assert.equal(h.clickup.calls.length, 1, "no retry storm");
  assert.equal((await api(h, LIVE + ids[1], ADMIN)).status, 429); assert.equal(h.clickup.calls.length, 1, "ClickUp is left alone until the time is over");
  h.clickup.rateLimitPerMinute = 1e6; await new Promise((r) => setTimeout(r, 1050));
  assert.equal((await api(h, LIVE + ids[2], ADMIN)).status, 200); assert.equal((await api(h, LIVE + ids[3], ADMIN)).status, 200);
  const over = await api(h, LIVE + ids[4], ADMIN); assert.equal(over.status, 429); assert.equal(over.body.code, "LIVE_BUDGET"); assert.ok(over.body.retryAfterMs > 1000);
});
test("2.6.7 conflicts: already applied is success, a real difference returns both values, permissions stay on the server", async () => {
  const h = await harness({ CLICKUP_WRITE_ROLES: "admin" }); await h.cron(); await h.cron();
  const t = h.clickup.tasks[2], put = (who, base, value) => api(h, "/api/fh/private/task/update", who, { taskId: t.id, inline: true, baseValues: { remarks: base }, changes: { remarks: value } });
  const base = (await api(h, LIVE + t.id, ADMIN)).body.task.remarks; h.clickup.setField(t, "remarks", "Theirs");
  const c = await put(ADMIN, base, "Mine"); assert.equal(c.status, 409); assert.equal(c.body.conflicts[0].remoteValue, "Theirs"); assert.equal(c.body.conflicts[0].proposedValue, "Mine"); assert.equal(c.body.task.remarks, "Theirs");
  const same = await put(ADMIN, base, "Theirs"); assert.equal(same.status, 200); assert.equal(same.body.unchanged, true);
  assert.equal((await put(ADMIN, "Theirs", "Mine")).status, 200); assert.equal((await put(HELMI, "Mine", "x")).status, 403);
});
test("2.6.7 metadata: one options answer covers every list and ordinary saves do not read the schema again", async () => {
  const h = await harness(); await h.cron(); await h.cron();
  const o = (await api(h, "/api/fh/private/task/options", ADMIN)).body, other = h.clickup.tasks.find((t) => t.list.id !== LIST_ID);
  assert.ok(o.statusesByList[other.list.id].length > 0);
  h.clickup.calls = []; const t = h.clickup.tasks[4];
  const r = await api(h, "/api/fh/private/task/update", ADMIN, { taskId: t.id, inline: true, baseValues: {}, changes: { sku: "NEW-1" } });
  assert.equal(r.status, 200, r.text); await h.settle();
  const own = h.clickup.calls.filter((c) => c.path.includes("/task/" + t.id)).length; assert.ok(own <= 4, "read, write, read back"); assert.equal(h.clickup.calls.filter((c) => /\/field$/.test(c.path) && c.path.includes("/list/")).length, 0);
});

/* ============================== save queue ============================== */
test("2.6.7 save queue: clearing a field is sent, and a held draft is neither sent nor lost", async () => {
  const sent = [], q = queueModule()({ send: (p) => { sent.push(p.value); return Promise.resolve({ ok: true }); } });
  q.setServer("priority", 1); assert.equal(await q.draft("priority", null, 0, "picker"), true); assert.deepEqual(sent, [null]); assert.equal(q.state("priority"), "saved"); assert.equal(q.pending("priority"), null);
  q.setServer("remarks", "a"); q.draft("remarks", "mine", 20); q.hold("remarks", "mine", "changed"); await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(sent, [null]); assert.equal(q.state("remarks"), "conflict"); assert.equal(q.pending("remarks"), "mine"); assert.equal(q.setServer("remarks", "theirs"), false); assert.ok(q.hasPending());
});

/* ============================== automatic hero recovery ============================== */
const SHELL_HOST = "autoheronew";
const svc = (h, route, body, token) => api(h, "/api/fh/service/hero/" + route, null, body, { "X-FlipHub-Service-Token": token === undefined ? TOKEN : token });
const queueOf = (h) => (h.bucket.textOf("state/auto-hero/queue.json") ? J(h, "state/auto-hero/queue.json").items : []);
const png = (w, hgt, seed) => { const b = Buffer.alloc(6000, seed); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write("IHDR", 12, "ascii"); b.writeUInt32BE(w, 16); b.writeUInt32BE(hgt, 20); return b; };
const sha = (b) => createHash("sha256").update(b).digest("hex");
async function withBrowserJob(env) {
  const h = await harness(Object.assign({ HERO_BATCH: "12", TICK_FETCH_BUDGET: "4000", FLIPHUB_RECOVERY_TOKEN: TOKEN, PUBLIC_AUTO_PUBLISH: "1", FLIPHUB_RECOVERY_CONCURRENCY: "8", FLIPHUB_RECOVERY_BATCH: "8" }, env || {}));
  for (let i = 0; i < 4; i += 1) await h.cron();
  const t = h.clickup.addTask("Auto Hero New", { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
  h.clickup.setField(t, "myLink", `https://${SHELL_HOST}.kedaisini.com`); h.clickup.setField(t, "sgLink", undefined);
  await h.cron(); await h.cron();
  const idx = J(h, "state/hero-index.json"), key = `${t.id}::MY`;          // the website's markup holds no readable image
  idx.entries[key] = { s: "u", r: "CLIENT_RENDERED", a: 2, br: 1, w: `https://${SHELL_HOST}.kedaisini.com/`, lv: 6, c: Math.round(Date.now() / 1000) };
  await h.bucket.put("state/hero-index.json", JSON.stringify(idx)); await h.cron();
  return { h, t, key };
}
const leaseFor = async (h, key) => (await svc(h, "lease", { limit: 8 })).body.jobs.find((j) => j.key === key);
const payload = (job, bytes) => ({ leaseId: job.leaseId, taskId: job.taskId, market: job.market, websiteUrl: job.url, method: "browser-render", sourceUrl: "https://cdn.luxana.app/builder/a/hero.png", sha256: sha(bytes), dataBase64: bytes.toString("base64"), evidence: "{}" });

test("2.6.7 hero: a website added in ClickUp is queued by the sync and recovered by the lightweight extraction, nobody runs a command", async () => {
  const h = await harness({ HERO_BATCH: "12", TICK_FETCH_BUDGET: "4000" }); for (let i = 0; i < 4; i += 1) await h.cron();
  const t = h.clickup.addTask("Fresh Product", { status: { status: "RUNNING", color: "#16a34a", type: "custom" } }); h.clickup.setField(t, "myLink", "https://freshproduct.kedaisini.com"); h.clickup.setField(t, "sgLink", "https://sgfreshproduct.kedaisini.com");
  await h.cron();
  const q = queueOf(h).filter((x) => x.taskId === t.id); assert.deepEqual(q.map((x) => x.market).sort(), ["MY", "SG"]); assert.ok(q.every((x) => x.priority === "high" && x.source === "clickup-created"));
  for (let i = 0; i < 4; i += 1) await h.cron();
  const hero = (await api(h, "/api/fh/private/task?id=" + t.id, ADMIN)).body.task.markets.MY.hero; assert.equal(hero.state, "available", JSON.stringify(hero)); assert.equal(hero.recovery.state, "image_recovered");
  const len = queueOf(h).length; h.clickup.touch(t); await h.cron(); assert.equal(queueOf(h).length, len, "an unrelated edit adds nothing");
});
test("2.6.7 hero: unreadable page -> lease -> exact image through the private and the customer route, in its own proportions", async () => {
  const { h, t, key } = await withBrowserJob();
  assert.equal(queueOf(h).find((x) => x.key === key).stage, "browser_recovery_required");
  const job = await leaseFor(h, key); assert.ok(job, "leased"); assert.equal((await leaseFor(h, key)), undefined, "never leased twice");
  assert.equal((await api(h, "/api/fh/private/task?id=" + t.id, ADMIN)).body.task.markets.MY.hero.recovery.state, "recovering");
  const bytes = png(720, 1280, 9), done = await svc(h, "submit", payload(job, bytes)); assert.equal(done.status, 200, done.text); assert.equal(done.body.accepted, true); assert.deepEqual([done.body.width, done.body.height], [720, 1280]);
  for (let i = 0; i < 4; i += 1) { await h.settle(); await h.cron(); }
  const item = queueOf(h).find((x) => x.key === key); assert.equal(item.stage, "image_recovered", JSON.stringify(item)); assert.equal(item.delivery.private, true); assert.equal(item.delivery.public, true);
  const { verifyPublicDelivery } = await import("./hero-recover.mjs"), pub = (await import("../integration/public-worker.js")).default;
  const pv = await verifyPublicDelivery("https://portal.test", t.id, sha(bytes), (u, i) => pub.fetch(new Request(u, i), { FLIPHUB_ASSETS: h.bucket })); assert.equal(pv.exactMatch, true, JSON.stringify(pv));
  assert.equal((await svc(h, "submit", payload(job, bytes))).status, 409, "a finished lease cannot be used again");
  assert.ok(J(h, "state/auto-hero/history.json").items.some((e) => e.key === key && e.event === "recovered"));
});
test("2.6.7 hero: the service token opens nothing else, and a lease is valid for its own website only", async () => {
  const { h, t, key } = await withBrowserJob();
  for (const bad of ["", "wrong-token-wrong-token-wrong", authHeaders(ADMIN)["Cf-Access-Jwt-Assertion"]]) assert.equal((await svc(h, "status", null, bad)).status, 401);
  for (const p of ["/api/fh/private/snapshot", "/api/fh/private/task?id=" + t.id, LIVE + t.id, "/api/fh/private/admin/overview"]) assert.equal((await api(h, p, null, null, { "X-FlipHub-Service-Token": TOKEN })).status, 401, p);
  assert.equal((await api(h, "/api/fh/private/task/update", null, { taskId: t.id, changes: { name: "x" } }, { "X-FlipHub-Service-Token": TOKEN })).status, 401);
  const job = await leaseFor(h, key), other = h.clickup.tasks.find((x) => x.id !== t.id && queueOf(h).every((q) => q.taskId !== x.id)) || h.clickup.tasks[0];
  const steal = await svc(h, "submit", Object.assign(payload(job, png(10, 10, 1)), { taskId: other.id, key })); assert.equal(steal.status, 409); assert.equal(steal.body.code, "LEASE_REQUIRED");
  const off = await harness({}); assert.equal((await svc(off, "status")).status, 503, "closed while not configured");
});
test("2.6.7 hero: uncertain images and screenshots go to a person once; dead websites and repeated failures end", async () => {
  const { h, key } = await withBrowserJob(), notes = () => (h.bucket.textOf("state/notifications.json") ? J(h, "state/notifications.json").items : []).filter((n) => /^hero_/.test(n.kind));
  assert.equal(notes().length, 0, "waiting for the browser is not a reason to call somebody");
  const job = await leaseFor(h, key), shot = await svc(h, "submit", Object.assign(payload(job, png(390, 800, 2)), { method: "browser-screenshot" })); assert.equal(shot.body.state, "manual_review_required");
  assert.ok(!Object.keys(J(h, "state/hero-index.json").entries[key]).includes("k"), "nothing was stored"); for (let i = 0; i < 3; i += 1) await h.cron();
  assert.equal(notes().length, 1); assert.equal(notes()[0].kind, "hero_manual_review_required"); assert.equal(queueOf(h).find((x) => x.key === key).stage, "manual_review_required");
  const b = await withBrowserJob({ FLIPHUB_RECOVERY_MAX_ATTEMPTS: "2" });
  for (const want of ["browser_recovery_required", "external_website_failure"]) {
    const j = await leaseFor(b.h, b.key); const r = await svc(b.h, "submit", { leaseId: j.leaseId, taskId: j.taskId, market: j.market, result: "external", code: "TIMEOUT" }); assert.equal(r.body.state, want);
    assert.equal(await leaseFor(b.h, b.key), undefined, "cooldown"); const d = J(b.h, "state/auto-hero/queue.json"); d.items.find((x) => x.key === b.key).nextAt = null; await b.h.bucket.put("state/auto-hero/queue.json", JSON.stringify(d));
  }
  await b.h.cron(); assert.equal(queueOf(b.h).find((x) => x.key === b.key).stage, "external_website_failure"); assert.equal(await leaseFor(b.h, b.key), undefined);
});
test("2.6.7 hero: an abandoned lease is reclaimed and a hand-chosen image is never replaced", async () => {
  const { h, t, key } = await withBrowserJob(), job = await leaseFor(h, key), age = async () => { const l = J(h, "state/auto-hero/leases.json"); l.items.forEach((x) => { x.at -= 3600000; }); await h.bucket.put("state/auto-hero/leases.json", JSON.stringify(l)); const d = J(h, "state/auto-hero/queue.json"); d.items.find((x) => x.key === key).nextAt = null; await h.bucket.put("state/auto-hero/queue.json", JSON.stringify(d)); };
  await age(); assert.equal((await svc(h, "submit", payload(job, png(9, 9, 1)))).status, 409, "an expired lease is refused"); const again = await leaseFor(h, key); assert.ok(again); assert.equal(again.attempt, 2);
  const hand = png(640, 900, 5), up = await api(h, "/api/fh/private/hero/upload", ADMIN, { taskId: t.id, market: "MY", dataBase64: hand.toString("base64") }); assert.equal(up.status, 200, up.text);
  const late = await svc(h, "submit", payload(again, png(720, 1280, 7))); assert.equal(late.status, 409); assert.equal(late.body.code, "MANUAL_OVERRIDE_KEPT");
  const img = await h.call(`/api/fh/private/assets/${t.id}/my/hero`, { headers: authHeaders(ADMIN) }); assert.equal(sha(Buffer.from(await img.arrayBuffer())), sha(hand));
});
test("2.6.7 hero: Recover Hero queues one market again and respects the role", async () => {
  const { h, t, key } = await withBrowserJob(), r = await api(h, "/api/fh/private/hero/recover-one", ADMIN, { taskId: t.id, market: "MY" }); assert.equal(r.status, 202, r.text); await h.settle();
  assert.ok(J(h, "state/auto-hero/history.json").items.some((e) => e.key === key && e.source === "manual")); assert.equal((await api(h, "/api/fh/private/hero/recover-one", HELMI, { taskId: t.id, market: "MY" })).status, 403);
  assert.equal(WEB_TEAM.length, 3);
});
