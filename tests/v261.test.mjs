// PLNT FlipHub 2.6.1 — behavioural tests for the defects fixed in this release. Everything runs the real Worker against
// mock ClickUp / R2 / Access; nothing contacts production. Run: node --test --test-force-exit --test-concurrency=1 v261.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createHarness, authHeaders } from "./server.mjs";
import { MockR2 } from "./mock-r2.mjs";
import { STATUSES } from "./mocks.mjs";
import { extractHeroCandidates, chooseHero, parseElementorBackgrounds } from "../integration/worker.js";

const WORKER = new URL("../integration/worker.js", import.meta.url).pathname, FRONTEND = new URL("../frontend", import.meta.url).pathname;
const RealDate = Date; let offset = 0;
class FakeDate extends RealDate { constructor(...a) { if (!a.length) super(RealDate.now() + offset); else super(...a); } static now() { return RealDate.now() + offset; } }
globalThis.Date = FakeDate;
const ORIGIN = { "Content-Type": "application/json", Origin: "https://fliphub.test" };
const ADMIN = "admin@plnt.test";
const CREATE = "/api/fh/private/task/create", RESOLVE = "/api/fh/private/task/create/resolve", UPDATE = "/api/fh/private/task/update";
const WRITE = { CLICKUP_WRITE_ENABLED: "1" };
async function harness(opts) { return createHarness(Object.assign({ worker: WORKER, frontend: FRONTEND, count: 40 }, opts, { env: Object.assign({ FLIPHUB_PLAN: "paid", HERO_BATCH: "0", VERIFY_BATCH: "0" }, (opts && opts.env) || {}) })); }
async function api(h, path, email, body, method) {
  const res = await h.call(path, { method: method || (body ? "POST" : "GET"), headers: Object.assign({}, email ? authHeaders(email) : {}, body ? ORIGIN : {}), body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch (e) {}
  return { status: res.status, body: json, text };
}
const J = (h, k) => JSON.parse(h.bucket.textOf(k) || "null");
const isCreatePost = (u, o) => String((o && o.method) || (u && u.method) || "GET").toUpperCase() === "POST" && /\/list\/\d+\/task$/.test(String((u && u.url) || u));
/* Replaces fetch for the duration of fn: `onPost(real, u, o)` decides what happens to a create request. */
async function withCreate(h, onPost, fn) {
  const real = globalThis.fetch; let posts = 0;
  globalThis.fetch = async (u, o) => (isCreatePost(u, o) ? (posts += 1, onPost(real, u, o)) : real(u, o));
  try { await fn(); } finally { globalThis.fetch = real; h.bucket.failPuts = false; }
  return posts;
}
const named = (h, name) => h.clickup.tasks.filter((t) => t.name === name).length;

/* ------------------------------------------------ duplicate-task prevention */
test("audit scenario: the Worker dies after ClickUp created the task — no retry, however late, creates a second one", async () => {
  offset = 0;
  const bucket = new MockR2(), a = await harness({ bucket, env: WRITE }); await a.cron();
  const body = { requestId: "audit-crash-0001", changes: { name: "Produk Crash Audit", sku: "SKU-CRASH" } };
  const posts = await withCreate(a, async (real, u, o) => { await real(u, o); a.bucket.failPuts = true; throw new Error("Worker terminated"); }, async () => {
    const r = await api(a, CREATE, ADMIN, body); assert.ok(r.status >= 500, "the interrupted request fails: " + r.status);
  });
  assert.equal(posts, 1); assert.equal(named(a, "Produk Crash Audit"), 1, "ClickUp did create it");
  const rec = bucket.keys("state/create/req-").map((k) => JSON.parse(bucket.textOf(k)))[0];
  assert.equal(rec.state, "executing", "the record written before the POST survives the crash"); assert.equal(rec.taskId, undefined);
  const b = await harness({ bucket, clickup: a.clickup, env: WRITE });            // a new Worker instance
  const early = await api(b, CREATE, ADMIN, body); assert.equal(early.body.code, "CREATE_IN_PROGRESS", "while the lease is live the attempt is still running");
  for (const wait of [3 * 60000, 25 * 3600000]) {                                  // past the lease, and past the old 24 h expiry
    offset += wait;
    const again = await api(b, CREATE, ADMIN, body);
    assert.equal(again.status, 409, again.text); assert.equal(again.body.code, "CREATE_UNCERTAIN"); assert.match(again.body.recovery, /ClickUp/);
  }
  const otherId = await api(b, CREATE, ADMIN, { requestId: "audit-crash-new-id", changes: { name: "produk  crash audit" } });
  assert.equal(otherId.status, 409, "a new request ID (browser reload) is not a way around it"); assert.equal(otherId.body.code, "CREATE_UNCERTAIN"); assert.equal(otherId.body.requestId, body.requestId);
  assert.equal(named(b, "Produk Crash Audit"), 1, "still exactly one task");
  const found = await api(b, RESOLVE, ADMIN, { requestId: body.requestId, action: "check" });
  assert.equal(found.status, 200, found.text); assert.equal(found.body.reconciled, true); assert.equal(found.body.taskId, a.clickup.tasks.find((t) => t.name === "Produk Crash Audit").id);
  assert.deepEqual(found.body.failed.map((f) => f.field), ["sku"], "the custom field the crash prevented is reported, not assumed");
  const after = await api(b, CREATE, ADMIN, body); assert.equal(after.status, 201); assert.equal(after.body.taskId, found.body.taskId);
  assert.equal(named(b, "Produk Crash Audit"), 1);
});
test("uncertain outcome without a task: only an explicit, later administrator confirmation allows sending it again", async () => {
  offset = 0;
  const h = await harness({ env: WRITE }); await h.cron();
  const body = { requestId: "timeout-nothing-1", changes: { name: "Tamat Masa" } };
  const posts = await withCreate(h, async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); }, async () => {
    assert.equal((await api(h, CREATE, ADMIN, body)).status, 504);
    assert.equal((await api(h, CREATE, ADMIN, body)).body.code, "CREATE_UNCERTAIN", "an upstream timeout is not retried");
    assert.equal((await api(h, RESOLVE, ADMIN, { requestId: body.requestId, action: "check" })).body.code, "CREATE_UNCERTAIN");
    assert.equal((await api(h, RESOLVE, ADMIN, { requestId: body.requestId, action: "not_created" })).body.code, "CREATE_TOO_RECENT");
  });
  assert.equal(posts, 1);
  offset += 3 * 60000;
  const ok = await api(h, RESOLVE, ADMIN, { requestId: body.requestId, action: "not_created" }); assert.equal(ok.status, 200, ok.text); assert.equal(ok.body.state, "rejected");
  assert.equal((await api(h, CREATE, ADMIN, body)).status, 201); assert.equal(named(h, "Tamat Masa"), 1);
  assert.equal((await api(h, RESOLVE, ADMIN, { requestId: "never-sent-000001", action: "check" })).status, 404);
  assert.equal((await api(h, RESOLVE, "helmi@plnt.test", { requestId: body.requestId, action: "check" })).status, 403);
});
test("upstream refusals free the request; 5xx never does; a linked task must be in the configured list", async () => {
  offset = 0;
  const h = await harness({ env: WRITE }); await h.cron();
  const refused = { requestId: "refused-400-0001", changes: { name: "Ditolak Dahulu" } };
  await withCreate(h, async () => new Response(JSON.stringify({ err: "Status not found", ECODE: "CRTSK_001" }), { status: 400 }), async () => {
    assert.equal((await api(h, CREATE, ADMIN, refused)).status, 502);
  });
  assert.equal((await api(h, CREATE, ADMIN, refused)).status, 201, "ClickUp refused it, so the same request may be sent again"); assert.equal(named(h, "Ditolak Dahulu"), 1);
  const down = { requestId: "server-503-000001", changes: { name: "Pelayan Rosak" } };
  await withCreate(h, async () => new Response("{}", { status: 503 }), async () => { await api(h, CREATE, ADMIN, down); });
  offset += 10 * 60000;
  assert.equal((await api(h, CREATE, ADMIN, down)).body.code, "CREATE_UNCERTAIN"); assert.equal(named(h, "Pelayan Rosak"), 0);
  const outside = JSON.parse(JSON.stringify(h.clickup.tasks[0])); outside.id = "zzoutside1"; outside.list = { id: "999" }; outside.locations = []; h.clickup.tasks.push(outside);
  const link = await api(h, RESOLVE, ADMIN, { requestId: down.requestId, action: "link", taskId: "zzoutside1" }); assert.equal(link.status, 400, link.text); assert.equal(link.body.code, "OUT_OF_LIST");
  assert.equal((await api(h, CREATE, ADMIN, down)).body.code, "CREATE_UNCERTAIN", "a refused link changes nothing");
});
test("one request ID is one content: reuse with other content is refused, before and after completion", async () => {
  offset = 0;
  const h = await harness({ env: WRITE }); await h.cron();
  assert.equal((await api(h, CREATE, ADMIN, { requestId: "payload-bound-01", changes: { name: "Asal" } })).status, 201);
  const other = await api(h, CREATE, ADMIN, { requestId: "payload-bound-01", changes: { name: "Lain Sama Sekali" } });
  assert.equal(other.status, 409); assert.equal(other.body.code, "REQUEST_ID_REUSED"); assert.equal(named(h, "Lain Sama Sekali"), 0);
});
test("concurrent submissions with different request IDs for the same product still create one task", async () => {
  offset = 0;
  const bucket = new MockR2(), a = await harness({ bucket, env: WRITE }); await a.cron(); const b = await harness({ bucket, clickup: a.clickup, env: WRITE });
  a.clickup.latencyMs = 40;
  const out = await Promise.all([a, b, a, b].map((h, i) => api(h, CREATE, ADMIN, { requestId: "two-tabs-00000" + i, changes: { name: "Dua Tab" } })));
  a.clickup.latencyMs = 0;
  assert.equal(named(a, "Dua Tab"), 1, JSON.stringify(out.map((r) => [r.status, r.body && r.body.code])));
  assert.equal(out.filter((r) => r.status === 201).length, 1); assert.ok(out.filter((r) => r.status === 409).every((r) => /CREATE_(IN_PROGRESS|UNCERTAIN)/.test(r.body.code)));
  const soon = await api(b, CREATE, ADMIN, { requestId: "just-after-00001", changes: { name: "Dua Tab" } });
  assert.equal(soon.status, 409); assert.equal(soon.body.code, "CREATE_DUPLICATE_NAME"); assert.ok(soon.body.taskId); assert.equal(named(a, "Dua Tab"), 1);
  offset += 60000;
  assert.equal((await api(a, CREATE, ADMIN, { requestId: "same-name-later-1", changes: { name: "Dua Tab" } })).status, 201, "a finished task does not block a deliberate second one later");
});
test("storage unavailable: nothing is sent to ClickUp; failed field writes never lead to a second task", async () => {
  offset = 0;
  const h = await harness({ env: WRITE }); await h.cron();
  const realGet = h.bucket.get.bind(h.bucket);
  h.bucket.get = async (k) => { if (String(k).startsWith("state/create/")) throw new Error("R2 down"); return realGet(k); };
  const down = await api(h, CREATE, ADMIN, { requestId: "storage-down-0001", changes: { name: "Storan Mati" } }); h.bucket.get = realGet;
  assert.equal(down.status, 503, down.text); assert.equal(down.body.code, "IDEMPOTENCY_UNAVAILABLE");
  h.bucket.failPutPrefix = "state/create/";
  const noWrite = await api(h, CREATE, ADMIN, { requestId: "storage-down-0002", changes: { name: "Storan Mati" } }); h.bucket.failPutPrefix = "";
  assert.equal(noWrite.status, 503, noWrite.text); assert.equal(named(h, "Storan Mati"), 0, "no task without a durable record");
  h.clickup.writeForbidden = false;
  const real = globalThis.fetch;
  globalThis.fetch = async (u, o) => (/\/field\//.test(String((u && u.url) || u)) && String((o && o.method) || "").toUpperCase() === "POST" ? new Response("{}", { status: 500 }) : real(u, o));
  let partial;
  try { partial = await api(h, CREATE, ADMIN, { requestId: "field-fails-00001", changes: { name: "Medan Gagal", sku: "S-1" } }); } finally { globalThis.fetch = real; }
  assert.equal(partial.status, 207, partial.text); assert.deepEqual(partial.body.failed.map((f) => f.field), ["sku"]);
  const again = await api(h, CREATE, ADMIN, { requestId: "field-fails-00001", changes: { name: "Medan Gagal", sku: "S-1" } });
  assert.equal(again.body.taskId, partial.body.taskId); assert.equal(named(h, "Medan Gagal"), 1);
  await h.bucket.delete(h.bucket.keys("state/create/req-"));                      // even if the per-request objects are lost
  assert.equal((await api(h, CREATE, ADMIN, { requestId: "field-fails-00001", changes: { name: "Medan Gagal", sku: "S-1" } })).body.taskId, partial.body.taskId, "the index still answers");
  assert.equal(named(h, "Medan Gagal"), 1);
});

/* ------------------------------------------------ editing: no false conflicts, real writes */
const field = (t, name) => t.custom_fields.find((f) => f.name === name);
async function editable(opts) {
  const h = await harness(Object.assign({ env: WRITE }, opts)); await h.cron();
  const t = h.clickup.tasks.find((x) => String(x.list.id) === String(h.env.CLICKUP_LIST_ID) && field(x, "Website Assignee"));
  return { h, t };
}
const detail = async (h, id) => (await api(h, "/api/fh/private/task?id=" + id, ADMIN)).body.task;
test("editing: an unset checkbox, a dropdown, a second assignee, Malaysian dates and CRLF text are not conflicts", async () => {
  offset = 0;
  const { h, t } = await editable();
  field(t, "HTML Order Form").value = undefined;
  const two = [{ id: 11001, username: "Hasnul", email: "" }, { id: 11002, username: "Nadeel", email: "" }];
  field(t, "Website Assignee").value = two;
  t.due_date = String(Date.UTC(2027, 0, 4, 20, 0, 0));                            // 5 Jan, 4:00 in Kuala Lumpur
  const note = h.clickup.tasks[0].custom_fields.find((f) => /remarks|variant/i.test(f.name) && f.type === "text");
  const remarks = t.custom_fields.find((f) => f.id === note.id); remarks.value = "Satu\r\nDua";
  h.clickup.touch(t, {});
  const others = h.clickup.tasks.flatMap((x) => (field(x, "Website Assignee") && field(x, "Website Assignee").value) || []);
  const knownIds = [...new Set(others.map((u) => String(u.id)))].filter((id) => id !== "11001" && id !== "11002").slice(0, 1);
  assert.equal(knownIds.length, 1);
  offset += 5 * 60000; await h.cron();                                          // the background sync picks the values up
  const before = await detail(h, t.id);
  assert.equal(before.html_order_form === true, false); assert.equal(before.website_assignees.length, 2);
  const res = await api(h, UPDATE, ADMIN, { taskId: t.id, tzOffset: 480, baseValues: { html_order_form: false, due_date: before.due_date, website_assignee: ["11001", "11002"], remarks: "Satu\nDua" },
    changes: { html_order_form: true, due_date: Date.UTC(2027, 0, 9, 4), website_assignee: ["11001", knownIds[0]], remarks: "Tiga" } });
  assert.equal(res.status, 200, res.text);
  assert.equal(field(t, "HTML Order Form").value, true);
  assert.deepEqual(field(t, "Website Assignee").value.map((u) => String(u.id)).sort(), ["11001", knownIds[0]].sort(), "People field written with add / rem");
  assert.equal(remarks.value, "Tiga");
  const call = h.clickup.writeCalls().filter((c) => /\/field\//.test(c.path)); assert.ok(call.length >= 3);
});
test("editing: dropdown values compare by option, so an already applied choice is reported as done", async () => {
  offset = 0;
  const { h, t } = await editable();
  const niche = field(t, "Niche"), options = niche.type_config.options;
  niche.value = options[0].id; h.clickup.touch(t, {});
  const base = (await detail(h, t.id)).niche; assert.equal(base, options[0].name);
  const first = await api(h, UPDATE, ADMIN, { taskId: t.id, baseValues: { niche: base }, changes: { niche: options[1].id } }); assert.equal(first.status, 200, first.text);
  assert.equal(String(niche.value), String(options[1].id));
  const repeat = await api(h, UPDATE, ADMIN, { taskId: t.id, baseValues: { niche: base }, changes: { niche: options[1].id } });
  assert.equal(repeat.status, 200, repeat.text); assert.equal(repeat.body.unchanged, true); assert.deepEqual(repeat.body.alreadyApplied, ["niche"]);
});
test("editing: a real concurrent change is still a conflict, for values and for assignees", async () => {
  offset = 0;
  const { h, t } = await editable();
  field(t, "Website Assignee").value = [{ id: 11001, username: "Hasnul" }]; t.due_date = String(Date.UTC(2027, 0, 5, 4)); h.clickup.touch(t, {});
  offset += 5 * 60000; await h.cron();
  const res = await api(h, UPDATE, ADMIN, { taskId: t.id, baseValues: { due_date: new RealDate(Date.UTC(2027, 0, 4, 4)).toISOString(), website_assignee: ["11002"], status: STATUSES[0].status },
    changes: { due_date: Date.UTC(2027, 0, 9, 4), website_assignee: ["11001", "11002"] } });
  assert.equal(res.status, 409, res.text); assert.equal(res.body.code, "CONFLICT"); assert.deepEqual(res.body.conflicts.map((c) => c.field).sort(), ["due_date", "website_assignee"]);
  assert.equal(h.clickup.writeCalls().length, 0);
});

/* ------------------------------------------------ messaging account links */
const ROLES = { "admin@plnt.test": { role: "admin", name: "Amir Admin" }, "web1@plnt.test": { role: "website_team", name: "W1", teamMemberKey: "77000001" }, "web2@plnt.test": { role: "website_team", name: "W2", teamMemberKey: "77000002" } };
const ACCOUNTS = "/api/fh/private/messages/accounts";
test("account linking: two simultaneous links can never give one employee to two accounts", async () => {
  offset = 0;
  const bucket = new MockR2(), env = { FLIPHUB_EMPLOYEE_ROLES: JSON.stringify(ROLES) };
  const a = await harness({ bucket, env }); await a.cron(); const b = await harness({ bucket, env });
  for (let round = 0; round < 3; round += 1) {
    const list = (await api(a, ACCOUNTS, ADMIN)).body.accounts, w1 = list.find((x) => x.email === "web1@plnt.test"), w2 = list.find((x) => x.email === "web2@plnt.test");
    const out = await Promise.all([api(a, ACCOUNTS, ADMIN, { id: w1.id, employee: "t:farah" }, "PUT"), api(b, ACCOUNTS, ADMIN, { id: w2.id, employee: "t:farah" }, "PUT")]);
    assert.deepEqual(out.map((r) => r.status).sort(), [200, 409], out.map((r) => r.text).join());
    const linked = (await api(a, ACCOUNTS, ADMIN)).body.accounts.filter((x) => x.employee === "t:farah"); assert.equal(linked.length, 1);
    await api(a, ACCOUNTS, ADMIN, { id: linked[0].id, employee: null }, "PUT");
  }
  // a duplicate already stored (possible before 2.6.1) resolves to the earlier link only
  const list = (await api(a, ACCOUNTS, ADMIN)).body.accounts, w1 = list.find((x) => x.email === "web1@plnt.test"), w2 = list.find((x) => x.email === "web2@plnt.test");
  await bucket.put("config/messaging-accounts.json", JSON.stringify({ version: 1, accounts: { [w2.id]: { employee: "t:farah", at: "2026-12-31T10:00:00.000Z" }, [w1.id]: { employee: "t:farah", at: "2026-12-31T11:00:00.000Z" } } }));
  const now = (await api(a, ACCOUNTS, ADMIN)).body.accounts;
  assert.equal(now.find((x) => x.id === w2.id).employee, "t:farah"); assert.equal(now.find((x) => x.id === w1.id).employee, null); assert.equal(now.find((x) => x.id === w1.id).active, false);
  assert.equal((await api(a, "/api/fh/private/messages/history?c=g-website", "web1@plnt.test")).status, 403);
});

/* ------------------------------------------------ expired and unrelated destinations */
const EXPIRED = `<!doctype html><html><head><title>Your domain is expired</title></head><body><h1>Your domain is expired.</h1><p>Renew the domain to activate the website.</p><img src="man-behind-desk.png"></body></html>`;
const page = (body) => (req) => new Response(req.method === "HEAD" ? null : body, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
test("destinations: an expired-domain page with HTTP 200 is not published or previewable, and returns once repaired", async () => {
  offset = 0;
  const h = await harness({ count: 60, env: { PUBLIC_AUTO_PUBLISH: "1", VERIFY_BATCH: "500" } });
  for (let i = 0; i < 4; i += 1) { await h.cron(); offset += 5 * 60000; }
  const first = J(h, "public/catalogue.json").products;
  const victim = first.find((p) => p.markets.MY && /kedaisini|grabsini|ordersini/.test(p.markets.MY.url)), host = new URL(victim.markets.MY.url).hostname.replace(/^www\./, ""), sgHost = victim.markets.SG ? new URL(victim.markets.SG.url).hostname.replace(/^www\./, "") : null;
  h.web.overrides.set(host, page(EXPIRED)); if (sgHost) h.web.overrides.set(sgHost, page(EXPIRED));
  offset += 8 * 86400000;                                                          // the verified result expires
  for (let i = 0; i < 6; i += 1) { await h.cron(); offset += 5 * 60000; }
  const now = J(h, "public/catalogue.json").products;
  assert.ok(!now.some((p) => p.pid === victim.pid), "excluded from the customer catalogue");
  assert.ok(now.length >= first.length - 1, "other products are unaffected");
  const id = J(h, "state/links.json").items.find((r) => r[3] && r[3].includes(host))[0];
  const task = (await api(h, "/api/fh/private/task?id=" + id, ADMIN)).body.task;
  assert.equal(task.markets.MY.verify.status, "failed"); assert.equal(task.markets.MY.verify.reason, "DOMAIN_EXPIRED_PAGE"); assert.equal(task.markets.MY.verify.category, "expired");
  assert.ok(h.clickup.tasks.some((t) => t.id === id), "the ClickUp task is not changed");
  h.web.overrides.delete(host); if (sgHost) h.web.overrides.delete(sgHost);
  offset += 25 * 3600000;
  for (let i = 0; i < 6; i += 1) { await h.cron(); offset += 5 * 60000; }
  assert.ok(J(h, "public/catalogue.json").products.some((p) => p.pid === victim.pid), "restored automatically after the website was repaired");
});
test("destinations: parked and hosting pages are recognised; product pages and client-rendered shells are not", async () => {
  const { parkedPage, unrelatedDestination } = await import("../integration/worker.js");
  assert.equal(parkedPage(EXPIRED), true);
  assert.equal(parkedPage("<title>Parked Domain name on Hostinger DNS system</title>"), true);
  assert.equal(parkedPage("<title>Akar</title><body><p>This domain may be for sale. Buy this domain</p></body>"), true);
  assert.equal(parkedPage("<title>Buang Bau Expired Dalam Peti Ais</title><body>" + "<p>Makanan expired berbau? Domain of freshness.</p>".repeat(60) + "<img src=a.jpg></body>"), false);
  assert.equal(parkedPage('<title></title><div id="app"></div><script src="/app.js"></script>'), false, "a client-rendered shell is not a parked page");
  assert.equal(unrelatedDestination("https://produk.kedaisini.com/", "https://kedaisini.com/"), true);
  assert.equal(unrelatedDestination("https://produk.kedaisini.com/", "https://sgproduk.kedaisini.com/"), false);
  assert.equal(unrelatedDestination("https://www.produk.kedaisini.com/", "https://produk.kedaisini.com/"), false);
});

/* ------------------------------------------------ hero selection and recovery (structures observed on live pages) */
const pickOf = (html, base, extra) => chooseHero(extractHeroCandidates(html, base || "https://sgmoringaplus.grabsini.com/", {}, extra));
const img = (src, alt) => `<img src="https://sgmoringaplus.grabsini.com/wp-content/uploads/${src}" alt="${alt || ""}" width="1024" height="1024">`;
// 2.6.2: the company redefined the hero as the FIRST principal picture of the page, whatever it shows, so the product further down no
// longer wins. What stays from 2.6.1: such a choice is never certain. (The live As-Syifa page opens with a poster that is a CSS
// background; the poster is now read from the page's own styles and wins with high confidence, see the second half.)
test("hero: a page that opens with symptom photos keeps its first picture with low confidence; artwork above them wins", () => {
  const html = `<title>As Syifa</title><h2>Pernahkah anda hadapi situasi ini?</h2><h2>Sering kebas</h2>${img("a1.jpeg")}<h2>Bacaan gula naik</h2>${img("a2.jpeg")}<h2>Letih</h2>${img("a3.jpeg")}<h2>Memperkenalkan</h2>${img("22de.png")}${img("357a.png")}`;
  const r = pickOf(html); assert.equal(r.decision, "auto"); assert.match(r.pick.url, /a1\.jpeg$/); assert.ok(r.confidence < 0.8, "reported for review, never replaces an image");
  const css = `.elementor-element-aa11bb2{background-image:url("https://sgmoringaplus.grabsini.com/wp-content/uploads/poster.png");}`, page = `<div data-elementor-type="wp-page"><div class="elementor-element elementor-element-aa11bb2 e-con e-parent"></div><div class="elementor-element e-con e-parent">${html}</div></div>`;
  const top = pickOf(page, null, { backgrounds: parseElementorBackgrounds(css, page) }); assert.match(top.pick.url, /poster\.png$/); assert.ok(top.confidence >= 0.8);
});
test("hero: a transparent-background cut-out is a product image; a phone variant of a poster is not a second candidate", () => {
  const cut = pickOf(`<title>Jus Beetroot</title>${img("Make_transparent_background_promote_2K-Photoroom.png", "Jus Beetroot")}${img("Mirror_image_eye.jpeg", "badan letih")}`, "https://sgjus.grabsini.com/");
  assert.match(cut.pick && cut.pick.url, /Photoroom\.png$/);
  const base = "https://gigi.ordersini.co/", up = base + "wp-content/uploads/";
  const html = `<body class="page-id-19"><div data-elementor-type="wp-page"><div class="elementor-element elementor-element-ee071b8 e-con e-parent"></div><div class="elementor-element elementor-element-cc12 e-con e-parent"><img src="${up}stain.jpeg" width="1024" height="1024"></div></div>`;
  const css = `.elementor-19 .elementor-element.elementor-element-ee071b8{background-image:url("${up}desktop.png");}@media(max-width:767px){.elementor-19 .elementor-element.elementor-element-ee071b8{background-image:url("${up}mobile.png");}}`;
  // 2.6.2: still ONE candidate, but the phone rule supplies it. These are phone pages, and on the live Mr Bentong page the two
  // rules show different artwork: customers see the phone one (checked in a rendered 390 x 844 page).
  const bgs = parseElementorBackgrounds(css, html); assert.deepEqual(bgs.map((b) => b.url), [up + "mobile.png"]);
  assert.equal(pickOf(html, base, { backgrounds: bgs }).pick.url, up + "mobile.png");
});
test("hero: a file referenced on a dead sibling host is recovered from the page's own host", async () => {
  offset = 0;
  const h = await harness({ count: 12, env: { HERO_BATCH: "40", VERIFY_BATCH: "200" } });
  const t = h.clickup.tasks[0], sg = t.custom_fields.find((f) => f.id === "c3503026-d79e-483a-8fcc-7d4b8f0213bb"), my = t.custom_fields.find((f) => f.id === "62c70ebf-ad13-4033-9565-2b7b9d55ece8");
  t.status = { status: "RUNNING", type: "custom" }; my.value = undefined; sg.value = "https://sgmata.ordersini.co/"; h.clickup.touch(t, {});
  const { MockWeb } = await import("./mocks.mjs");
  h.web.formOverrides.set("sgmata.ordersini.co", () => Response.json({ success: false }, { status: 404 }));
  h.web.overrides.set("sgmata.ordersini.co", async (req) => new URL(req.url).pathname.startsWith("/wp-content/") ? new MockWeb().handle(new Request("https://cdn.luxana.app/x/y/mata-hero-8.webp")) : new Response(req.method === "HEAD" ? null : `<title>Mata</title><img src="https://mata.ordersini.co/wp-content/uploads/mata.png" alt="Mata">`, { status: 200, headers: { "Content-Type": "text/html" } }));
  h.web.overrides.set("mata.ordersini.co", () => { throw new TypeError("getaddrinfo ENOTFOUND mata.ordersini.co"); });
  for (let i = 0; i < 4; i += 1) { await h.cron(); offset += 5 * 60000; }
  const d = (await api(h, "/api/fh/private/task?id=" + t.id, ADMIN)).body.task.markets.SG.hero;
  assert.equal(d.state, "available", JSON.stringify(d)); assert.equal(d.source_url, "https://sgmata.ordersini.co/wp-content/uploads/mata.png");
});
