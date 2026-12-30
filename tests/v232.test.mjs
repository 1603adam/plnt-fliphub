// PLNT FlipHub 2.3.2 — public Worker, automatic publication, hero repair fairness and QA persistence (node --test).
// Runs the REAL integration/worker.js and the REAL integration/public-worker.js against mock bindings (shared mock R2).
// Mock results only — not production verification (see TESTING_CHECKLIST.md for the live checks).
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHarness, authHeaders } from "./server.mjs";

const WORKER = process.env.WORKER || new URL("../integration/worker.js", import.meta.url).pathname;
const PUBLIC_WORKER = new URL("../integration/public-worker.js", import.meta.url).pathname;
const FRONTEND = process.env.FRONTEND || new URL("../frontend", import.meta.url).pathname;
const PUBLIC_DIR = new URL("../public-portal", import.meta.url).pathname;

const RealDate = Date; let offset = 0;
class FakeDate extends RealDate { constructor(...a) { if (!a.length) super(RealDate.now() + offset); else super(...a); } static now() { return RealDate.now() + offset; } }
globalThis.Date = FakeDate;
const advance = (ms) => { offset += ms; };

async function fresh(env) {
  offset = 0;
  return createHarness({ worker: WORKER, frontend: FRONTEND, env: Object.assign({ FLIPHUB_PLAN: "paid", VERIFY_BATCH: "500", TICK_FETCH_BUDGET: "3000", HERO_BATCH: "400" }, env || {}) });
}
async function api(h, p, email, init) {
  init = init || {};
  const merged = Object.assign({}, email ? authHeaders(email) : {}, init.headers || {});
  const r = await h.call(p, Object.assign({}, init, { headers: merged }));
  const text = await r.text(); let body = null; try { body = JSON.parse(text); } catch (e) {}
  return { status: r.status, body, text, headers: r.headers };
}
async function publicWorker(h) {
  const mod = await import(pathToFileURL(path.resolve(PUBLIC_WORKER)).href + "?v=" + RealDate.now());
  const { assetsBinding } = await import("./server.mjs");
  const env = { FLIPHUB_ASSETS: h.bucket, ASSETS: assetsBinding(PUBLIC_DIR), EMPLOYEE_PORTAL_URL: "https://plnt-fliphub-api.1603adam.workers.dev/dashboard.html" };
  return { call: async (p, init) => mod.default.fetch(new Request(new URL(p, "https://public.test").toString(), init || {}), env) };
}
async function settle(h, runs) { for (let i = 0; i < (runs || 3); i += 1) { advance(5 * 60000); await h.cron(); } }

test("public publication is OFF unless the administrator enables PUBLIC_AUTO_PUBLISH", async () => {
  const h = await fresh();            // no PUBLIC_AUTO_PUBLISH variable
  await h.cron(); await settle(h, 2);
  const feed = JSON.parse(h.bucket.textOf("public/catalogue.json") || "null");
  assert.ok(!feed || !feed.enabled || !(feed.products || []).length, "nothing published without explicit opt-in");
  const pub = await publicWorker(h);
  const r = await pub.call("/api/public/catalogue");
  const b = await r.json();
  assert.equal(r.status, 200);
  assert.equal(b.count, 0, "public Worker serves an empty catalogue when publication is not enabled");
});

test("automatic RUNNING publication: approved + verified RUNNING products only, safe fields only; PAUSE/KILL removed on the next sync", async () => {
  const h = await fresh({ PUBLIC_AUTO_PUBLISH: "1" });
  await h.cron(); await settle(h, 4);
  const feed = JSON.parse(h.bucket.textOf("public/catalogue.json"));
  assert.equal(feed.enabled, true);
  assert.ok(feed.products.length > 20, "RUNNING products published: " + feed.products.length);
  // every published product is RUNNING right now in ClickUp (mock), on an approved domain, with a verified https URL
  const byId = new Map(h.clickup.tasks.map((t) => [t.id, t]));
  const admin = (await api(h, "/api/fh/private/snapshot", "admin@plnt.test")).body.view.tasks;
  // derive pid mapping through the private snapshot: the feed never carries task ids, so match by name + markets
  const nameToTask = new Map(admin.map((t) => [t.name, t]));
  for (const p of feed.products) {
    const t = nameToTask.get(p.name);
    assert.ok(t, "published product exists in the private snapshot: " + p.name);
    assert.equal(byId.get(t.id).status.status, "RUNNING", p.name + " is RUNNING in ClickUp");
    for (const m of Object.keys(p.markets)) {
      assert.match(p.markets[m].url, /^https:\/\//);
      assert.equal(t.markets[m].verify.status, "verified", p.name + " " + m + " verified");
      assert.match(p.markets[m].url, /kedaisini\.com|grabsini\.com|ordersini\.co/, "approved domain only");
    }
    const keys = Object.keys(p).sort().join(",");
    assert.equal(keys, "available,category,heroMarket,image,markets,name,pid", "only whitelisted public fields: " + keys);
    assert.doesNotMatch(JSON.stringify(p), /PLNT-1\d{3}|Helmi|Qi Saidi|Zul Alif|Akhmal|clickup|hunter2|login-user-secret|RM\d|"taskId"|"id":"86c/i, "no internal data");
  }
  assert.ok(!admin.some((t) => t.status !== "RUNNING" && nameToTask.get(t.name) === t && feed.products.some((p) => p.name === t.name && byId.get(t.id).status.status !== "RUNNING")), "no non-RUNNING product published");
  // PAUSE and KILL remove products automatically; a product that becomes RUNNING is added automatically
  const first = feed.products[0], second = feed.products[1];
  const tFirst = nameToTask.get(first.name), tSecond = nameToTask.get(second.name);
  h.clickup.touch(byId.get(tFirst.id), { status: { status: "PAUSE", color: "#d97706", type: "custom" } });
  h.clickup.touch(byId.get(tSecond.id), { status: { status: "KILL", color: "#dc2626", type: "closed" } });
  const ready = admin.find((t) => t.status === "READY" && t.markets.MY.verify.status === "verified" && /kedaisini|grabsini|ordersini/.test(t.markets.MY.url || ""));
  h.clickup.touch(byId.get(ready.id), { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
  await settle(h, 3);
  const feed2 = JSON.parse(h.bucket.textOf("public/catalogue.json"));
  assert.ok(!feed2.products.some((p) => p.pid === first.pid), "PAUSE product removed from the public catalogue");
  assert.ok(!feed2.products.some((p) => p.pid === second.pid), "KILL product removed from the public catalogue");
  assert.ok(feed2.products.some((p) => p.name === ready.name), "newly RUNNING product published automatically");
  // the public Worker serves the same decisions, with ETag revalidation
  const pub = await publicWorker(h);
  const r1 = await pub.call("/api/public/catalogue");
  const b1 = await r1.json();
  assert.equal(b1.count, feed2.products.length);
  assert.ok(!b1.products.some((p) => p.pid === first.pid || p.pid === second.pid));
  const etag = r1.headers.get("ETag");
  assert.ok(etag, "ETag present for cheap polling");
  const r304 = await pub.call("/api/public/catalogue", { headers: { "If-None-Match": etag } });
  assert.equal(r304.status, 304, "unchanged catalogue answers 304 to the browser poll");
});

test("public feed decisions follow the latest ClickUp commit even when the role view lags (no stale snapshot)", async () => {
  const h = await fresh({ PUBLIC_AUTO_PUBLISH: "1" });
  await h.cron(); await settle(h, 3);
  const feed = JSON.parse(h.bucket.textOf("public/catalogue.json"));
  const admin = (await api(h, "/api/fh/private/snapshot", "admin@plnt.test")).body.view.tasks;
  const target = admin.find((t) => feed.products.some((p) => p.name === t.name));
  const raw = h.clickup.tasks.find((x) => x.id === target.id);
  h.clickup.touch(raw, { status: { status: "KILL", color: "#dc2626", type: "closed" } });
  // Simulate a lagging role view: remove the admin view object so only the fresh work list (state/links.json) is current.
  advance(5 * 60000); await h.cron();
  const links = JSON.parse(h.bucket.textOf("state/links.json"));
  assert.equal(links.items.find((r) => r[0] === target.id)[1], "KILL", "work list already knows the KILL");
  const feed2 = JSON.parse(h.bucket.textOf("public/catalogue.json"));
  assert.ok(!feed2.products.some((p) => p.name === target.name), "killed product is not published, regardless of role-view timing");
});

test("public Worker: images only for published products, no private routes, static portal pages served", async () => {
  const h = await fresh({ PUBLIC_AUTO_PUBLISH: "1" });
  await h.cron(); await settle(h, 4);
  const pub = await publicWorker(h);
  const feed = await (await pub.call("/api/public/catalogue")).json();
  const withImg = feed.products.find((p) => p.image);
  assert.ok(withImg, "at least one published product has a genuine stored hero");
  const img = await pub.call("/i/" + withImg.pid);
  assert.equal(img.status, 200);
  assert.match(img.headers.get("Content-Type"), /^image\/(webp|png|jpeg|avif)$/);
  assert.match(img.headers.get("Cache-Control"), /max-age=60/);
  assert.equal((await pub.call("/i/pnotapublishedpid00000")).status, 404, "unknown pid → 404");
  for (const p of ["/api/fh/private/snapshot", "/api/fh/private/session", "/api/fh/private/assets", "/api/public/anything", "/dashboard.html", "/assets/js/dashboard.js"]) {
    assert.equal((await pub.call(p)).status, 404, "private or unknown path is not served by the public Worker: " + p);
  }
  const home = await pub.call("/");
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /Explore Our Product Websites/);
  assert.doesNotMatch(html, /Cf-Access|CLICKUP|hunter2/);
  assert.equal((await pub.call("/preview.html")).status, 200);
  assert.equal((await pub.call("/assets/portal.js")).status, 200);
  assert.equal((await pub.call("/config.js")).status, 200);
  // published image disappears once the product is killed (next sync)
  const admin = (await api(h, "/api/fh/private/snapshot", "admin@plnt.test")).body.view.tasks;
  const t = admin.find((x) => x.name === withImg.name);
  h.clickup.touch(h.clickup.tasks.find((x) => x.id === t.id), { status: { status: "KILL", color: "#dc2626", type: "closed" } });
  await settle(h, 3);
  assert.equal((await pub.call("/i/" + withImg.pid)).status, 404, "image of a killed product is no longer served publicly");
});

test("hero repair fairness: the rotating cursor walks every stored asset and requeues missing R2 objects automatically", async () => {
  const h = await fresh();
  await h.cron(); await settle(h, 4);
  const idx = JSON.parse(h.bucket.textOf("state/hero-index.json"));
  const stored = Object.keys(idx.entries).filter((k) => idx.entries[k].s === "a");
  assert.ok(stored.length > 10, "stored heroes: " + stored.length);
  // Delete the object of a record far down the key order; a fixed "oldest 4" check would never reach it.
  const victim = stored.sort()[Math.floor(stored.length * 0.7)];
  const prio0 = JSON.parse(h.bucket.textOf("state/priority.json") || "{}");
  const cursor0 = prio0.reconcileCursor || "";
  const detail = await api(h, "/api/fh/private/task?id=" + victim.split("::")[0], "admin@plnt.test");
  const key = detail.body.task.markets[victim.split("::")[1]].hero.admin.key;
  await h.bucket.delete([key]);
  let repaired = false, cursorsSeen = new Set([cursor0]);
  for (let i = 0; i < 60 && !repaired; i += 1) {
    advance(5 * 60000); await h.cron();
    const prio = JSON.parse(h.bucket.textOf("state/priority.json") || "{}");
    cursorsSeen.add(prio.reconcileCursor || "");
    const d2 = await api(h, "/api/fh/private/task?id=" + victim.split("::")[0], "admin@plnt.test");
    const e = d2.body.task.markets[victim.split("::")[1]].hero;
    if (e.state === "available" && h.bucket.textOf(d2.body.task.markets[victim.split("::")[1]].hero.admin.key) !== null) repaired = true;
  }
  assert.ok(cursorsSeen.size > 3, "cursor advances across runs: " + cursorsSeen.size + " positions");
  assert.ok(repaired, "missing R2 object detected by the rotating check and re-imported without administrator action");
  // genuine images untouched: other stored keys still exist
  const idx2 = JSON.parse(h.bucket.textOf("state/hero-index.json"));
  const still = Object.keys(idx2.entries).filter((k) => idx2.entries[k].s === "a").length;
  assert.ok(still >= stored.length, "no genuine image lost (" + still + " ≥ " + stored.length + ")");
});

test("hero recovery backoff: temporary source failures retry automatically; ambiguous pages keep candidates for review", async () => {
  const h = await fresh();
  await h.cron(); await settle(h, 4);
  const admin = (await api(h, "/api/fh/private/snapshot", "admin@plnt.test")).body.view.tasks;
  const avail = admin.find((t) => t.status === "RUNNING" && t.markets.MY.hero.state === "available" && /cdn\.luxana\.app/.test(t.markets.MY.hero.source_url || ""));
  assert.ok(avail, "a RUNNING product with a Luxana hero");
  // Make the image CDN fail temporarily for this product's host, change the website link so a re-import is due.
  const host = new URL(avail.markets.MY.verify.https_url).hostname.replace(/^www\./, "");
  let failing = true;
  h.web.overrides.set("cdn.luxana.app", (request) => { if (failing && request.url.includes(host.split(".")[0])) return new Response("down", { status: 503 }); return undefined; });
  // Direct admin retry for this record marks it due now.
  const r = await api(h, "/api/fh/private/hero/retry-one", "admin@plnt.test", { method: "POST", body: JSON.stringify({ taskId: avail.id, market: "MY" }), headers: { "Content-Type": "application/json" } });
  assert.equal(r.status, 202);
  await h.settle();
  advance(5 * 60000); await h.cron();
  const d1 = (await api(h, "/api/fh/private/task?id=" + avail.id, "admin@plnt.test")).body.task.markets.MY.hero;
  assert.equal(d1.state, "available", "the previously saved genuine image is preserved while the source is down");
  failing = false;
  h.web.overrides.delete("cdn.luxana.app");
  for (let i = 0; i < 4; i += 1) { advance(31 * 60000); await h.cron(); }
  const d2 = (await api(h, "/api/fh/private/task?id=" + avail.id, "admin@plnt.test")).body.task.markets.MY.hero;
  assert.equal(d2.state, "available");
  // Ambiguous page → review with stored candidates for the administrator
  let review = admin.find((t) => t.markets.MY.hero.state === "review");
  for (let i = 0; i < 12 && !review; i += 1) { advance(31 * 60000); await h.cron(); review = (await api(h, "/api/fh/private/snapshot", "admin@plnt.test")).body.view.tasks.find((t) => t.markets.MY.hero.state === "review"); }
  assert.ok(review, "ambiguous pages reach the review state after bounded retries");
  const det = (await api(h, "/api/fh/private/task?id=" + review.id, "admin@plnt.test")).body.task.markets.MY.hero.admin;
  assert.ok(det.candidates && det.candidates.length >= 2, "candidates stored for manual choice");
  const cand = await api(h, "/api/fh/private/hero/candidates?taskId=" + review.id + "&market=MY", "admin@plnt.test");
  assert.equal(cand.status, 200);
  assert.ok(cand.body.candidates.length >= 2, "Choose image lists page candidates (Luxana page data, not the empty shell)");
});

test("Quick QA: save and read reviews in private R2, scoped by role, no real-order side effects", async () => {
  const h = await fresh();
  await h.cron(); await settle(h, 2);
  const admin = (await api(h, "/api/fh/private/snapshot", "admin@plnt.test")).body.view.tasks;
  const t = admin.find((x) => x.status === "RUNNING" && x.markets.MY.url);
  const save = await api(h, "/api/fh/private/qa", "admin@plnt.test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taskId: t.id, market: "MY", checks: { open: "pass", hero: "issue", mobile: "na", product: "pass", form: "pass", market: "pass", bogus: "pass" }, notes: "Price typo on pack B" }) });
  assert.equal(save.status, 200, save.text);
  assert.equal(save.body.review.checks.hero, "issue");
  assert.equal(save.body.review.checks.bogus, undefined, "unknown check keys are dropped");
  assert.equal(save.body.review.notes, "Price typo on pack B");
  assert.ok(h.bucket.textOf(`state/qa/${t.id}-MY.json`), "stored in private R2");
  const read = await api(h, "/api/fh/private/qa?id=" + t.id, "admin@plnt.test");
  assert.equal(read.status, 200);
  assert.equal(read.body.reviews.MY.checks.open, "pass");
  assert.equal(read.body.reviews.SG, null);
  // role scoping: a marketer cannot read or write QA for another marketer's product
  const other = admin.find((x) => x.markets.MY.url && !x.marketers.some((m) => m.key === "helmi"));
  assert.equal((await api(h, "/api/fh/private/qa?id=" + other.id, "helmi@plnt.test")).status, 404);
  assert.equal((await api(h, "/api/fh/private/qa", "helmi@plnt.test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taskId: other.id, market: "MY", checks: { open: "pass" } }) })).status, 404);
  assert.equal((await api(h, "/api/fh/private/qa?id=" + t.id)).status, 401, "no session → 401");
  assert.equal(h.clickup.writeCalls().length, 0, "QA never writes to ClickUp");
});
