// PLNT FlipHub 2.3.3 — regression tests for the observed production defects (node --test).
// Real integration/worker.js + frontend sources with mock bindings at production size. Mock results — NOT production verification.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createHarness, authHeaders } from "./server.mjs";

const WORKER = process.env.WORKER || new URL("../integration/worker.js", import.meta.url).pathname;
const FRONTEND = process.env.FRONTEND || new URL("../frontend", import.meta.url).pathname;
const JSDIR = new URL("../frontend/assets/js/", import.meta.url);
const RealDate = Date; let offset = 0;
class FakeDate extends RealDate { constructor(...a) { if (!a.length) super(RealDate.now() + offset); else super(...a); } static now() { return RealDate.now() + offset; } }
globalThis.Date = FakeDate;
const advance = (ms) => { offset += ms; };
const PAID = { FLIPHUB_PLAN: "paid", VERIFY_BATCH: "500", TICK_FETCH_BUDGET: "4000", HERO_BATCH: "400" };
const ADMIN = "admin@plnt.test";
const SITE = /^https?:\/\/[a-z0-9]+\.(kedaisini\.com|grabsini\.com|ordersini\.co)$/;
async function fresh(count, env) { offset = 0; return createHarness({ worker: WORKER, frontend: FRONTEND, count: count || 120, env: Object.assign({}, env || PAID) }); }
async function api(h, p, email, init) {
  init = init || {};
  const r = await h.call(p, Object.assign({}, init, { headers: Object.assign({}, email ? authHeaders(email) : {}, init.headers || {}) }));
  const text = await r.text(); let body = null; try { body = JSON.parse(text); } catch (e) {}
  return { status: r.status, body, text };
}
const meta = (h) => JSON.parse(h.bucket.textOf("snapshot/meta.json") || "{}");
async function settle(h, max) { for (let i = 0; i < (max || 10); i += 1) { advance(5 * 60000); await h.cron(); const t = meta(h).lastTick || {}; if (i >= 2 && !t.verifyBacklog && !t.heroBacklogMissing) break; } }
const field = (t, name) => { const f = t.custom_fields.find((x) => x.name === name); return f ? f.value : undefined; };

test("production-sized dataset: complete public projection, every RUNNING exclusion explained, categories reconcile", async () => {
  const h = await fresh(1060, Object.assign({ PUBLIC_AUTO_PUBLISH: "1" }, PAID));
  await h.cron(); await settle(h, 12);
  const ov = (await api(h, "/api/fh/private/admin/overview", ADMIN)).body;
  assert.ok(ov.snapshot.tasks > 900, "tasks " + ov.snapshot.tasks);
  assert.ok(ov.verification.total > 1600, "links " + ov.verification.total);
  assert.equal(ov.verificationSum.matches, true, JSON.stringify(ov.verificationSum));
  const p = ov.publication;
  assert.equal(p.enabled, true);
  assert.equal(p.running, p.eligible + p.excludedCount);
  assert.equal(Object.values(p.reasons).reduce((a, b) => a + b, 0), p.excludedCount, "every excluded RUNNING product has a reason");
  const allowed = ["verification_pending", "verification_retry", "website_failed", "domain_pending", "domain_blocked", "no_link", "invalid_link"];
  p.excluded.forEach((x) => assert.ok(allowed.includes(x.reason), x.reason));
  assert.ok((p.reasons.domain_pending || 0) + (p.reasons.domain_blocked || 0) > 0, "unapproved domains identified " + JSON.stringify(p.reasons));
  assert.ok((p.reasons.website_failed || 0) + (p.reasons.verification_retry || 0) > 0, "genuine website failures identified " + JSON.stringify(p.reasons));
  assert.equal(p.withHero + p.withoutHero, p.eligible);
  const tasks = (await api(h, "/api/fh/private/snapshot", ADMIN)).body.view.tasks;
  const running = tasks.filter((t) => t.status === "RUNNING");
  assert.equal(running.length, p.running);
  const expected = running.filter((t) => ["MY", "SG"].some((m) => t.markets[m].url && t.markets[m].domain_state === "approved" && t.markets[m].verify.status === "verified"));
  assert.equal(p.eligible, expected.length);
  const feed = JSON.parse(h.bucket.textOf("public/catalogue.json"));
  assert.equal(feed.products.length, expected.length, "no fixed cap: every eligible RUNNING product is published");
  assert.ok(feed.products.length > 90, "published " + feed.products.length);
  assert.equal(p.publishedInFeed, feed.products.length);
  assert.doesNotMatch(JSON.stringify(feed), /verification_|website_failed|domain_pending|"reason"|"id":/);
  assert.ok(ov.queue && typeof ov.queue.eligibleLinks === "number" && ov.queue.lastRun && "stop" in ov.queue.lastRun);
});

test("Workers Free queue: progress in eligible runs, RUNNING first, KILL/development never verified, identical URLs verified once", async () => {
  const h = await fresh(220, { FLIPHUB_PLAN: "free" });
  const run = h.clickup.tasks.filter((x) => x.status.status === "RUNNING" && SITE.test(field(x, "MY Link") || ""));
  const [t1, t2] = run;
  h.clickup.setField(t2, "myLink", field(t1, "MY Link"));
  const ticks = [];
  for (let i = 0; i < 220; i += 1) {
    await h.cron(); advance(5 * 60000);
    const t = meta(h).lastTick || {};
    ticks.push(t);
    if (i > 12 && t.verifyBacklog === 0) break;
  }
  assert.equal(ticks[ticks.length - 1].plan, "free", "never switches to the paid profile");
  const withBacklog = ticks.filter((t) => t.verifyBacklog > 0);
  assert.ok(withBacklog.length > 3);
  withBacklog.forEach((t) => assert.ok(t.verifyStop, "stop reason recorded"));
  const progressed = withBacklog.filter((t) => (t.verified || 0) > 0).length;
  assert.ok(progressed / withBacklog.length >= 0.6, `measurable progress in ${progressed}/${withBacklog.length} runs`);
  assert.equal(ticks[ticks.length - 1].verifyBacklog, 0, "queue drains automatically");
  const statusOf = new Map(h.clickup.tasks.map((t) => [t.id, t.status.status]));
  const recs = h.bucket.keys("verification/").map((k) => JSON.parse(h.bucket.textOf(k))).sort((a, b) => a.checked_at.localeCompare(b.checked_at));
  const first = recs.slice(0, 20);
  const share = first.filter((r) => statusOf.get(r.task_id) === "RUNNING").length / first.length;
  assert.ok(share >= 0.7, "RUNNING links verified first: " + share);
  const forbidden = new Set(["KILL", "REQUEST", "IN PLANNING", "PENDING FORM"]);
  assert.ok(!recs.some((r) => forbidden.has(statusOf.get(r.task_id))), "no verification of KILL or development records");
  const r1 = recs.find((r) => r.task_id === t1.id && r.market === "MY"), r2 = recs.find((r) => r.task_id === t2.id && r.market === "MY");
  assert.ok(r1 && r2);
  assert.equal(r1.checked_at.slice(0, 16), r2.checked_at.slice(0, 16), "identical links handled together");
  if (r1.status === "verified") {
    const host = new URL(r1.verified_url).hostname;
    assert.equal(h.web.calls.filter((c) => c.method === "HEAD" && new URL(c.url).hostname === host).length, 1, "one request for two identical links");
  }
});

test("existing incorrect hero: replaced only by a confident candidate, previous file kept, manual choice never replaced", async () => {
  const h = await fresh(120);
  await h.cron(); await settle(h, 6);
  let tasks = (await api(h, "/api/fh/private/snapshot", ADMIN)).body.view.tasks;
  const pick = tasks.filter((t) => t.status === "RUNNING" && t.markets.MY.hero.state === "available" && t.markets.MY.hero.method === "auto:builder-hero-slot");
  assert.ok(pick.length >= 2, "builder hero slots imported: " + pick.length);
  const [a, b] = pick;
  const genuine = (await api(h, "/api/fh/private/task?id=" + a.id, ADMIN)).body.task.markets.MY.hero.admin.source_url;
  const cands = (await api(h, "/api/fh/private/hero/candidates?taskId=" + a.id + "&market=MY", ADMIN)).body.candidates;
  const wrong = cands.find((c) => c.url !== genuine && !c.heroSlot);
  assert.ok(wrong, "a non-hero image exists on the page");
  const legacyKey = `heroes/${a.id}/MY/original.webp`;
  const bytes = await (await h.call(a.markets.MY.hero.hero_url, { headers: authHeaders(ADMIN) })).arrayBuffer();
  await h.bucket.put(legacyKey, bytes, { httpMetadata: { contentType: "image/webp" } });
  assert.equal((await api(h, "/api/fh/private/hero/confirm", ADMIN, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taskId: b.id, market: "MY" }) })).status, 200);
  const idx = JSON.parse(h.bucket.textOf("state/hero-index.json"));
  Object.assign(idx.entries[`${a.id}::MY`], { u: wrong.url, me: "auto:single-candidate", k: legacyKey, f: "webp" });
  ["cf", "as", "hs"].forEach((k) => delete idx.entries[`${a.id}::MY`][k]);
  Object.assign(idx.entries[`${b.id}::MY`], { u: wrong.url, me: "auto:single-candidate" });
  idx.version = "tamper" + Date.now();
  await h.bucket.put("state/hero-index.json", JSON.stringify(idx));
  for (let i = 0; i < 2; i += 1) { advance(5 * 60000); await h.cron(); }
  const da = (await api(h, "/api/fh/private/task?id=" + a.id, ADMIN)).body.task.markets.MY.hero.admin;
  assert.equal(da.source_url, genuine, "replaced by the confident builder hero slot");
  assert.equal(da.method, "auto:builder-hero-slot");
  assert.notEqual(da.key, legacyKey);
  assert.ok(h.bucket.textOf(legacyKey) !== null, "previous file kept in R2");
  tasks = (await api(h, "/api/fh/private/snapshot", ADMIN)).body.view.tasks;
  assert.equal(tasks.find((t) => t.id === a.id).markets.MY.hero.confidence, 0.95);
  const vb = tasks.find((t) => t.id === b.id).markets.MY.hero;
  assert.equal(vb.manual, true);
  assert.equal((await api(h, "/api/fh/private/task?id=" + b.id, ADMIN)).body.task.markets.MY.hero.admin.source_url, wrong.url, "administrator choice is never replaced automatically");
});

test("MY and SG with the same website share one stored hero (single download)", async () => {
  const h = await fresh(120);
  const chosen = h.clickup.tasks.filter((x) => x.status.status === "RUNNING" && SITE.test(field(x, "MY Link") || "")).slice(0, 6);
  chosen.forEach((t) => h.clickup.setField(t, "sgLink", field(t, "MY Link")));
  await h.cron(); await settle(h, 6);
  let both = 0;
  for (const t of chosen) {
    const d = (await api(h, "/api/fh/private/task?id=" + t.id, ADMIN)).body.task.markets;
    if (d.MY.hero.state !== "available" || d.SG.hero.state !== "available") continue;
    both += 1;
    assert.equal(d.SG.hero.admin.key, d.MY.hero.admin.key, "same stored file");
    assert.equal(h.web.calls.filter((c) => c.url === d.MY.hero.admin.source_url).length, 1, "downloaded once");
  }
  assert.ok(both >= 2, "products checked: " + both);
});

test("identity: canonical Website Team names (Adam Iskandar, Arisha) merge confirmed identities and keep unconfirmed names separate", async () => {
  const ctx = { window: {}, URL }; vm.createContext(ctx); vm.runInContext(fs.readFileSync(new URL("eligibility.js", JSDIR), "utf8"), ctx);
  const E = ctx.window.FH.eligibility, K = ["Hasnul", "Adam Iskandar", "Nadeel", "Farah", "Arisha"];
  assert.equal(E.canonicalTeamName("Iskandar"), "Adam Iskandar");
  assert.equal(E.canonicalTeamName("Adam Iskandar"), "Adam Iskandar");
  assert.equal(E.canonicalTeamName("Arisya"), "Arisha");
  assert.equal(E.canonicalTeamName("ARISHA ZULFAH BINTI ABDUL RAZAK"), "Arisha");
  assert.equal(E.suggestIdentity("Iskandar Zulkarnain", K), "Adam Iskandar");
  assert.equal(E.suggestIdentity("Arishah", K), "Arisha");
  assert.equal(E.suggestIdentity("Farhana Ahmad", K), null);
  assert.equal(E.suggestIdentity("Nadia", K), null);
  const h = await fresh(120);
  const a = h.clickup.addTask("Alias Product One"); h.clickup.setField(a, "websiteAssignee", [{ id: 88000001, username: "Adam Iskandar", email: "88000001@example.test" }]);
  const b = h.clickup.addTask("Alias Product Two"); h.clickup.setField(b, "websiteAssignee", [{ id: 88000002, username: "ARISHA ZULFAH BINTI ABDUL RAZAK", email: "88000002@example.test" }]);
  const c = h.clickup.addTask("Former Product Three"); h.clickup.setField(c, "websiteAssignee", [{ id: 88000003, username: "Zainal Abidin", email: "88000003@example.test" }]);
  await h.cron();
  let r = await api(h, "/api/fh/private/people", ADMIN);
  const find = (list, re) => list.find((p) => re.test(p.name || ""));
  const adam = r.body.people.find((p) => p.key === "t:adamiskandar");
  const arisha = r.body.people.find((p) => p.key === "t:arisha");
  assert.equal(adam.name, "Adam Iskandar"); assert.equal(adam.group, "known_website_team"); assert.equal(adam.tasks, 1);
  assert.equal(arisha.name, "Arisha"); assert.equal(arisha.group, "known_website_team"); assert.equal(arisha.tasks, 1);
  assert.ok(!find(r.body.people.filter((p) => p.group === "other"), /adam iskandar|arisha|arisya/i), "confirmed current team never appears under Former Employees");
  assert.ok(!r.body.people.some((p) => p.group === "known_marketer" && /iskandar|arisha|arisya|hasnul|nadeel|farah/i.test(p.name)), "no website team member in the marketer group");
  const zainal = find(r.body.people.filter((p) => p.group === "other"), /zainal/i);
  assert.ok(zainal && zainal.employment === "former");
  r = await api(h, "/api/fh/private/people", ADMIN, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: "88000003", alias: "Zainal", group: "website_team" }) });
  assert.equal(r.status, 200);
  assert.equal(r.body.aliases["88000003"].alias, "Zainal");
  assert.ok("unique_websites" in adam && "built" in adam);
});

test("Asset Library: eligible-only categories and separate product / market coverage are computed correctly", async () => {
  const h = await fresh(160);
  await h.cron(); await settle(h, 6);
  const body = (await api(h, "/api/fh/private/assets", ADMIN)).body, s = body.stats, items = body.items;
  const el = items.filter((i) => i.inDenominator);
  assert.equal(s.eligibleMarketAssets, el.length);
  assert.equal(s.available + s.lowConfidence + s.missing + s.awaitingVerification + s.recovering + s.failed + s.review, s.eligibleMarketAssets);
  assert.equal(s.notApplicable, items.length - el.length);
  assert.equal(s.withImage, s.available + s.lowConfidence);
  const prods = new Set(el.map((i) => i.taskId)), withHero = new Set(el.filter((i) => i.category === "available" || i.category === "low_confidence").map((i) => i.taskId));
  assert.equal(s.eligibleProducts, prods.size);
  assert.equal(s.productsWithHero, withHero.size);
  assert.equal(s.productCoverage, Math.round(withHero.size / prods.size * 1000) / 10);
  assert.equal(s.coverage, Math.round(s.withImage / s.eligibleMarketAssets * 1000) / 10);
  assert.ok(items.filter((i) => i.status === "KILL" && i.websiteUrl).every((i) => i.category === "not_applicable" && i.naReason === "archived"));
  assert.ok(items.filter((i) => !i.websiteUrl).every((i) => !i.inDenominator && i.naReason === "no_url"));
  assert.ok(items.filter((i) => ["REQUEST", "IN PLANNING", "PENDING FORM"].includes(i.status) && i.websiteUrl).every((i) => i.naReason === "unbuilt"));
});

test("translation completeness: every literal key used by the employee app exists in English and Bahasa Melayu", () => {
  const src = fs.readFileSync(new URL("i18n.js", JSDIR), "utf8").replace("FH.i18n = {", "FH.__DICT = DICT; FH.i18n = {");
  const store = {};
  const doc = { documentElement: { lang: "en", setAttribute() {}, getAttribute() { return null; } }, querySelectorAll() { return []; }, querySelector() { return null; }, getElementById() { return null; }, addEventListener() {}, dispatchEvent() {}, readyState: "complete", body: null };
  const win = { localStorage: { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; }, removeItem() {} }, document: doc, navigator: { language: "en" }, addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, matchMedia() { return { matches: false, addEventListener() {} }; }, CustomEvent: function () {}, FH: { storage: { KEYS: { LANG: "fliphub.lang" }, read: () => null, write() {}, uiRead: () => null, uiWrite() {} } } };
  const ctx = { window: win, document: doc, navigator: win.navigator, localStorage: win.localStorage, CustomEvent: win.CustomEvent, console };
  vm.createContext(ctx); vm.runInContext(src, ctx);
  const D = ctx.window.FH.__DICT;
  const keys = new Set();
  for (const f of fs.readdirSync(JSDIR)) {
    if (!f.endsWith(".js") || f === "i18n.js") continue;
    for (const m of fs.readFileSync(new URL(f, JSDIR), "utf8").matchAll(/\bt\(\s*"([A-Za-z0-9_.-]+)"\s*[,)]/g)) keys.add(m[1]);
  }
  const htmlDir = new URL("../frontend/", import.meta.url);
  for (const f of fs.readdirSync(htmlDir)) if (f.endsWith(".html")) for (const m of fs.readFileSync(new URL(f, htmlDir), "utf8").matchAll(/data-i18n="([^"]+)"/g)) keys.add(m[1]);
  const missEn = [...keys].filter((k) => !(k in D.en)).sort(), missBm = [...keys].filter((k) => !(k in D.bm)).sort();
  assert.equal(missEn.length, 0, "missing EN: " + missEn.join(", "));
  assert.equal(missBm.length, 0, "missing BM: " + missBm.join(", "));
  for (const k of ["admin.queuesOnly", "admin.cause"]) assert.ok(D.en[k] && D.bm[k], k);
});
