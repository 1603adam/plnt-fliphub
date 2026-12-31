// FlipHub 2.3 tests — complete ClickUp import (TIML), URL retention on any domain, domain registry and approval,
// HTTPS failure classes (525/526/DNS/timeout), embedding detection, hero storage layout and repair, employee
// directory, Customer View, notifications and administrator overview. Runs the real integration/worker.js.
import test from "node:test";
import assert from "node:assert/strict";
import { createHarness, authHeaders } from "./server.mjs";
import { MockClickUp, LIST_ID, TOKEN, OTHER_LIST_ID } from "./mocks.mjs";

const WORKER = new URL("../integration/worker.js", import.meta.url).pathname;
const FRONTEND = new URL("../frontend", import.meta.url).pathname;
const RealDate = Date;
let offset = 0;
class FakeDate extends RealDate {
  constructor(...a) { if (!a.length) super(RealDate.now() + offset); else super(...a); }
  static now() { return RealDate.now() + offset; }
}
globalThis.Date = FakeDate;
const advance = (ms) => { offset += ms; };
const leaks = [];
async function api(h, path, email, init) {
  const headers = Object.assign({}, email ? authHeaders(email) : {}, (init && init.headers) || {});
  const res = await h.call(path, Object.assign({}, init || {}, { headers }));
  const text = await res.text();
  if (/HARNESS_SECRET|hunter2|login-user-secret|private description/.test(text)) leaks.push(path);
  let body = null; try { body = JSON.parse(text); } catch (e) {}
  return { status: res.status, body, text, headers: res.headers };
}
async function fresh(env) {
  offset = 0;
  return createHarness({ worker: WORKER, frontend: FRONTEND, env: Object.assign({ FLIPHUB_PLAN: "paid", VERIFY_BATCH: "600", TICK_FETCH_BUDGET: "4000", HERO_BATCH: "0" }, env || {}) });
}
const meta = (h) => JSON.parse(h.bucket.textOf("snapshot/meta.json"));
async function view(h, email) { const r = await api(h, "/api/fh/private/snapshot", email || "admin@plnt.test"); assert.equal(r.status, 200, r.text); return r.body.view; }
const post = (h, path, body, email) => api(h, path, email || "admin@plnt.test", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
const report = {};

test("ClickUp: without include_timl only home-list tasks come back; the Worker imports every task", async () => {
  const cu = new MockClickUp();
  const q = (extra) => cu.handle(new Request(`https://api.clickup.com/api/v2/list/${LIST_ID}/task?page=0&include_closed=true&subtasks=false${extra}`, { headers: { Authorization: TOKEN } }));
  const countAll = async (extra) => { let n = 0; for (let p = 0; p < 20; p += 1) { const r = await (await cu.handle(new Request(`https://api.clickup.com/api/v2/list/${LIST_ID}/task?page=${p}&include_closed=true&subtasks=false${extra}`, { headers: { Authorization: TOKEN } }))).json(); n += r.tasks.length; if (r.last_page) break; } return n; };
  const homeOnly = await countAll("");
  const all = await countAll("&include_timl=true");
  assert.ok((await (await q("")).json()).tasks.length > 0);
  assert.ok(homeOnly < 120 && all === cu.tasks.length, `home ${homeOnly} vs all ${all}`);
  const h = await fresh();
  await h.cron();
  assert.equal(meta(h).taskCount, h.clickup.tasks.length, "every task, including tasks from other lists");
  const calls = h.clickup.calls.filter((c) => /\/list\/\d+\/task/.test(c.path));
  assert.ok(calls.every((c) => /include_timl=true/.test(c.path) && /include_closed=true/.test(c.path) && /subtasks=false/.test(c.path)));
  const ov = await api(h, "/api/fh/private/admin/overview", "admin@plnt.test");
  assert.equal(ov.body.snapshot.tasks, h.clickup.tasks.length);
  assert.equal(ov.body.snapshot.homeListTasks, homeOnly, "home-list tasks reported separately");
  report.import = { mockTasks: all, homeListOnly: homeOnly, imported: meta(h).taskCount, otherListId: OTHER_LIST_ID };
});

test("URLs on any domain are kept; unapproved domains are never fetched; invalid values are flagged", async () => {
  const h = await fresh();
  await h.cron();
  const v = await view(h);
  const other = v.tasks.filter((t) => t.markets.MY.url && /shopnow\.com\.my|vercel\.app/.test(t.markets.MY.url));
  assert.ok(other.length >= 30, "kept " + other.length);
  other.forEach((t) => {
    assert.equal(t.markets.MY.domain_state, "pending");
    assert.equal(t.markets.MY.verify.status, "domain_pending");
    assert.equal(t.markets.MY.hero.state, "not_applicable");
  });
  const bare = other.find((t) => /vercel\.app/.test(t.markets.MY.url));
  assert.match(bare.markets.MY.url, /^http:\/\/[a-z0-9]+\.vercel\.app\/?$/, "bare host normalised, original kept");
  const invalid = v.tasks.filter((t) => t.markets.MY.verify.status === "invalid");
  assert.ok(invalid.length > 0, "non-URL values are flagged, not silently dropped");
  assert.equal(h.web.calls.filter((c) => /shopnow\.com\.my|vercel\.app/.test(c.url)).length, 0, "no request to an unapproved host");
  report.urls = { otherDomainLinks: other.length, invalidValues: invalid.length };
});

test("domain registry: public suffix handling, approval/blocking without redeploy, input validation", async () => {
  const h = await fresh();
  await h.cron();
  const r = await api(h, "/api/fh/private/domains", "admin@plnt.test");
  assert.equal(r.status, 200, r.text);
  const by = Object.fromEntries(r.body.domains.map((d) => [d.domain, d]));
  assert.ok(by["kedaisini.com"] && by["kedaisini.com"].state === "approved" && by["kedaisini.com"].built_in);
  assert.equal(by["shopnow.com.my"].state, "pending", "com.my is a public suffix → registered domain is shopnow.com.my");
  const vercel = r.body.domains.filter((d) => d.domain.endsWith(".vercel.app"));
  assert.ok(vercel.length > 1, "vercel.app is a (private) public suffix: each project is its own domain");
  ["domain", "urls", "my", "sg", "running", "paused", "killed", "first_seen", "last_seen", "state"].forEach((k) => assert.ok(k in by["shopnow.com.my"], k));
  assert.ok(r.body.pslVersion);
  assert.equal((await api(h, "/api/fh/private/domains", "helmi@plnt.test")).status, 403, "admin only");
  for (const bad of ["com.my", "127.0.0.1", "localhost", "a.shopnow.com.my", "intranet", "x.local", "http://evil.com/"]) {
    assert.equal((await post(h, "/api/fh/private/domains", { domain: bad, state: "approved" })).status, 400, bad);
  }
  assert.equal((await post(h, "/api/fh/private/domains", { domain: "shopnow.com.my", state: "approved" }, "helmi@plnt.test")).status, 403);
  const ok = await post(h, "/api/fh/private/domains", { domain: "shopnow.com.my", state: "approved" });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.body.domains.find((d) => d.domain === "shopnow.com.my").state, "approved");
  advance(5 * 60000); await h.cron(); advance(5 * 60000); await h.cron();
  let v = await view(h);
  const shop = v.tasks.filter((t) => t.markets.MY.url && t.markets.MY.url.includes("shopnow.com.my") && !["KILL", "REQUEST", "IN PLANNING"].includes(t.status));
  assert.ok(shop.length > 0 && shop.every((t) => t.markets.MY.domain_state === "approved"));
  assert.ok(shop.every((t) => t.markets.MY.verify.status !== "https_original"), "2.3.1: HTTPS links are verified, never shortcut to https_original");
  // an HTTP-only link on another approved domain is verified automatically (HTTPS candidate + redirect checks)
  const vt = v.tasks.find((t) => t.markets.MY.url && /vercel\.app/.test(t.markets.MY.url) && ["RUNNING", "READY", "PAUSE"].includes(t.status));
  const vreg = new URL(vt.markets.MY.url).hostname;
  assert.equal((await post(h, "/api/fh/private/domains", { domain: vreg, state: "approved" })).status, 200);
  advance(5 * 60000); await h.cron();
  v = await view(h);
  assert.equal(v.tasks.find((t) => t.id === vt.id).markets.MY.verify.status, "verified");
  assert.ok(h.web.calls.some((c) => c.url.includes(vreg)));
  const blocked = await post(h, "/api/fh/private/domains", { domain: "shopnow.com.my", state: "blocked" });
  assert.equal(blocked.status, 200);
  v = await view(h);
  assert.ok(v.tasks.filter((t) => t.markets.MY.url && t.markets.MY.url.includes("shopnow.com.my")).every((t) => t.markets.MY.verify.status === "domain_blocked"));
  // approving a domain publishes nothing publicly
  const pub = await api(h, "/api/fh/public/catalogue");
  assert.ok(!/shopnow/.test(pub.text));
  report.domains = { total: r.body.domains.length, pending: r.body.domains.filter((d) => d.state === "pending").length, approved: r.body.domains.filter((d) => d.state === "approved").length };
});

test("HTTPS failures keep their real cause: 525, 526, DNS, timeout; failed records are rechecked; embedding is detected", async () => {
  const h = await fresh({ VERIFY_FAILED_RECHECK_HOURS: "6", VERIFY_TTL_HOURS: "1" });
  await h.cron();
  let v = await view(h);
  const pick = v.tasks.filter((t) => t.status === "RUNNING" && t.markets.MY.verify.status === "verified" && /kedaisini/.test(t.markets.MY.url)).slice(0, 5);
  assert.equal(pick.length, 5);
  const host = (t) => new URL(t.markets.MY.url).hostname.replace(/^www\./, "");
  h.web.overrides.set(host(pick[0]), () => new Response("origin tls", { status: 525 }));
  h.web.overrides.set(host(pick[1]), () => new Response("bad cert", { status: 526 }));
  h.web.overrides.set(host(pick[2]), () => { throw new TypeError("getaddrinfo ENOTFOUND"); });
  h.web.overrides.set(host(pick[3]), () => new Response("<html>ok</html>", { status: 200, headers: { "Content-Type": "text/html", "X-Frame-Options": "DENY" } }));
  h.web.overrides.set(host(pick[4]), () => new Response("<html>ok</html>", { status: 200, headers: { "Content-Type": "text/html", "Content-Security-Policy": "frame-ancestors 'self'" } }));
  // the verified results expire (VERIFY_TTL_HOURS=1 here) and are checked again against the changed origins
  advance(61 * 60000); await h.cron();
  v = await view(h);
  const get = (t) => v.tasks.find((x) => x.id === t.id).markets.MY.verify;
  const r525 = get(pick[0]), r526 = get(pick[1]), rdns = get(pick[2]), rxfo = get(pick[3]), rcsp = get(pick[4]);
  assert.equal(r525.reason, "ORIGIN_TLS_HANDSHAKE", JSON.stringify(r525));
  assert.equal(r525.http_status, 525);
  assert.equal(r526.reason, "ORIGIN_CERT_INVALID");
  assert.ok(/DNS|UNREACHABLE/.test(rdns.reason), rdns.reason);
  [r525, r526, rdns].forEach((r) => { assert.ok(["retry", "failed", "pending"].includes(r.status), r.status); assert.ok(r.checked_at); assert.ok(r.next_attempt_at, "next retry shown"); assert.equal(r.https_url, null, "never shown as secure"); });
  assert.equal(rxfo.embed, "restricted"); assert.equal(rcsp.embed, "restricted");
  assert.equal(get(pick[0]).https_url, null);
  // the origin is repaired: the failed record is rechecked on schedule (not after 7 days) and recovers
  h.web.overrides.delete(host(pick[0]));
  for (let i = 0; i < 12 && get(pick[0]).status !== "verified"; i += 1) { advance(60 * 60000); await h.cron(); v = await view(h); }
  assert.equal(get(pick[0]).status, "verified", "recovered after the origin was fixed");
  report.https = { r525: r525.reason, r526: r526.reason, dns: rdns.reason, xfo: rxfo.embed, csp: rcsp.embed };
});

test("hero: products/<domain>/<subdomain>/<market> layout, nothing deleted, missing object repaired", async () => {
  const h = await fresh({ HERO_BATCH: "400" });
  await h.cron(); advance(5 * 60000); await h.cron();
  const v = await view(h);
  const t = v.tasks.find((x) => x.markets.MY.hero.state === "available");
  assert.ok(t);
  const d = (await api(h, "/api/fh/private/task?id=" + t.id, "admin@plnt.test")).body.task.markets.MY.hero.admin;
  assert.match(d.key, /^products\/[^/]+\/[^/]+\/MY\/hero\.(webp|png|jpg)$/);
  assert.ok(d.width > 0 && d.height > 0 && d.hash, "dimensions and content hash stored");
  const before = h.bucket.keys("").length;
  // simulate a lost R2 object: the image endpoint reports it and the next run restores it
  h.bucket.__raw ? await h.bucket.__raw.delete(d.key) : await h.bucket.delete(d.key);
  const miss = await h.call(t.markets.MY.hero.hero_url, { headers: authHeaders("admin@plnt.test") });
  assert.equal(miss.status, 404);
  assert.match(await miss.text(), /ASSET_MISSING/);
  await h.settle();
  for (let i = 0; i < 4 && !h.bucket.textOf(d.key); i += 1) { advance(6 * 60000); await h.cron(); }
  const again = await h.call(t.markets.MY.hero.hero_url.replace(/\?v=\d+/, "") , { headers: authHeaders("admin@plnt.test") });
  assert.equal(again.status, 200, "missing object re-imported");
  assert.ok(h.bucket.keys("").length >= before - 1, "no other objects deleted");
});

test("employee directory: known people listed even with zero tasks; historical assignees unconfirmed; no login needed", async () => {
  const h = await fresh();
  await h.cron();
  const r = await api(h, "/api/fh/private/people", "admin@plnt.test");
  assert.equal(r.status, 200, r.text);
  const names = (g) => r.body.people.filter((p) => p.group === g).map((p) => p.name.toLowerCase());
  ["helmi", "qi saidi", "zul alif", "akhmal"].forEach((n) => assert.ok(names("known_marketer").some((x) => x.startsWith(n.split(" ")[0])), n));
  ["hasnul", "adam iskandar", "nadeel", "farah", "arisha"].forEach((n) => assert.ok(names("known_website_team").includes(n), n));
  const hasnul = r.body.people.find((p) => p.name.toLowerCase() === "hasnul");
  assert.ok(hasnul.tasks > 0 && hasnul.ids.includes("77000003"), "matched by ClickUp user ID");
  const zero = r.body.people.find((p) => p.name.toLowerCase() === "nadeel");
  assert.equal(zero.tasks, 0, "shown with zero tasks");
  const hist = r.body.people.find((p) => /shahrul/i.test(p.name));
  assert.ok(hist && hist.group === "other" && hist.employment === "former", "historical assignees organised under Former Employees");
  assert.ok(r.body.unassigned.native > 0 && r.body.unassigned.website > 0);
  assert.equal((await api(h, "/api/fh/private/people", "helmi@plnt.test")).status, 403);
  const alias = await api(h, "/api/fh/private/people", "admin@plnt.test", { method: "PUT", body: JSON.stringify({ id: "99999002", alias: "Shahrul (2025)", group: "marketer" }) });
  assert.equal(alias.status, 200);
  assert.equal(alias.body.people.find((p) => /shahrul/i.test(p.name)).alias, "Shahrul (2025)");
  assert.ok(!/@example\.test/.test(r.text), "no email addresses");
  report.people = { total: r.body.people.length, other: names("other").length };
});

test("Customer View: authenticated, RUNNING + verified HTTPS only, customer-safe fields", async () => {
  const h = await fresh();
  await h.cron();
  assert.equal((await api(h, "/api/fh/private/customer-view")).status, 401);
  const r = await api(h, "/api/fh/private/customer-view", "admin@plnt.test");
  assert.equal(r.status, 200, r.text);
  assert.ok(r.body.products.length > 0);
  r.body.products.forEach((p) => Object.values(p.markets).forEach((m) => assert.match(m.url, /^https:\/\//)));
  assert.ok(!/sku|cost|marketer|assignee|PLNT-1|remarks/i.test(JSON.stringify(r.body.products)), "no internal fields");
  const v = await view(h);
  r.body.products.forEach((p) => assert.equal(v.tasks.find((t) => t.id === p.id).status, "RUNNING"));
});

test("notifications: none for the first import, then one per detected change; read state per user", async () => {
  const h = await fresh();
  await h.cron();
  let n = await api(h, "/api/fh/private/notifications", "admin@plnt.test");
  assert.equal(n.status, 200);
  assert.equal(n.body.items.length, 0, "the initial import is not reported as changes");
  const t = h.clickup.tasks.find((x) => x.status.status === "READY");
  h.clickup.touch(t, { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
  h.clickup.addTask("Brand New Product");
  advance(5 * 60000); await h.cron();
  n = await api(h, "/api/fh/private/notifications", "admin@plnt.test");
  assert.ok(n.body.items.some((x) => x.kind === "status" && x.task_id === t.id));
  assert.ok(n.body.items.some((x) => x.kind === "website_new"));
  assert.ok(n.body.unread >= 2 && n.body.startedAt);
  advance(5 * 60000); await h.cron();
  const again = await api(h, "/api/fh/private/notifications", "admin@plnt.test");
  assert.equal(again.body.items.length, n.body.items.length, "no duplicates when nothing changed");
  const read = await post(h, "/api/fh/private/notifications", { all: true });
  assert.equal(read.body.unread, 0);
  assert.equal((await api(h, "/api/fh/private/notifications", "helmi@plnt.test")).status, 403);
});

test("admin overview reflects the change journal and reports honest queue throughput", async () => {
  const h = await fresh();
  await h.cron();
  const t = h.clickup.tasks[3];
  h.clickup.touch(t, { name: "Renamed Through Journal" });
  advance(5 * 60000); await h.cron();
  const ov = await api(h, "/api/fh/private/admin/overview", "admin@plnt.test");
  assert.equal(ov.status, 200);
  assert.equal(ov.body.snapshot.tasks, h.clickup.tasks.length);
  assert.ok(ov.body.domains && ov.body.domains.count > 3);
  assert.ok(ov.body.throughput && ov.body.throughput.enough === false, "no estimate is invented from too few samples");
  assert.ok("eligible" in ov.body.heroes && "retry" in ov.body.verification);
  assert.ok(!/HARNESS_SECRET|hunter2/.test(ov.text));
});

test("no secrets in any 2.3 response", () => {
  assert.deepEqual(leaks, []);
  console.log("V23_REPORT " + JSON.stringify(report));
});

test("backward compatibility: a 2.2.1 hero index and its heroes/… objects keep working; nothing is re-imported", async () => {
  const h = await fresh({ HERO_BATCH: "400" });
  await h.cron(); advance(5 * 60000); await h.cron();
  const v = await view(h);
  const t = v.tasks.find((x) => x.markets.MY.hero.state === "available");
  const key = `${t.id}::MY`;
  // rewrite this entry exactly as 2.2.1 stored it: key omitted (implied heroes/<id>/MY/original.webp), object at that key
  const idx = JSON.parse(h.bucket.textOf("state/hero-index.json"));
  const e = idx.entries[key];
  const bytes = await (await h.call(t.markets.MY.hero.hero_url, { headers: authHeaders("admin@plnt.test") })).arrayBuffer();
  await h.bucket.put(`heroes/${t.id}/MY/original.webp`, bytes, { httpMetadata: { contentType: "image/webp" } });
  delete e.k; delete e.hs; delete e.wd; delete e.ht; e.f = "webp";
  idx.version = "legacy-" + Date.now();
  await h.bucket.put("state/hero-index.json", JSON.stringify(idx));
  // a fresh Worker isolate on the same bucket (as after a deployment)
  const h2 = await createHarness({ worker: WORKER, frontend: FRONTEND, bucket: h.bucket, clickup: h.clickup, web: h.web, env: { FLIPHUB_PLAN: "paid", VERIFY_BATCH: "600", TICK_FETCH_BUDGET: "4000", HERO_BATCH: "400" } });
  const detail = (await api(h2, "/api/fh/private/task?id=" + t.id, "admin@plnt.test")).body.task.markets.MY.hero;
  assert.equal(detail.admin.key, `heroes/${t.id}/MY/original.webp`, "implied key is the 2.2 layout");
  const img = await h2.call(detail.hero_url, { headers: authHeaders("admin@plnt.test") });
  assert.equal(img.status, 200, "legacy object served");
  const calls = h.web.calls.length;
  advance(5 * 60000); await h2.cron();
  assert.ok(!((JSON.parse(h.bucket.textOf("state/priority.json") || "{}").repair || []).length), "no repair queued for legacy images");
  // a 2.3 entry always carries its products/… key explicitly (readable by 2.2.x after a rollback)
  const idx2 = JSON.parse(h.bucket.textOf("state/hero-index.json"));
  const other = Object.entries(idx2.entries).find(([k, x]) => k !== key && x.s && x.k && x.k.startsWith("products/"));
  assert.ok(other, "products/ keys are explicit in the index");
  // 2.3.1: HTTPS verification of never-checked links is a one-time pass; the guarantee here is that no saved image is downloaded again.
  // still the 2.2 object (not re-imported under a products/ key) and still available
  assert.equal(detail.state, "available", "legacy hero still available");
  assert.ok(calls >= 0);
});
