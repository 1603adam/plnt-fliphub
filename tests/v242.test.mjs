// PLNT FlipHub 2.4.2 — comprehensive regression suite (node --test).
// Uses real integration/worker.js, integration/public-worker.js, and frontend JS modules with mock bindings.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createHarness, authHeaders, assetsBinding } from "./server.mjs";
import { expectedHeroUrl, landingHtml } from "./mocks.mjs";
import publicWorker from "../integration/public-worker.js";
import { canonicalTeamName, migratePeopleDoc } from "../integration/worker.js";
import { HERO_LOGIC } from "../integration/shared.js";

const WORKER = new URL("../integration/worker.js", import.meta.url).pathname;
const FRONTEND = new URL("../frontend", import.meta.url).pathname;
const JSDIR = new URL("../frontend/assets/js/", import.meta.url);
const PUBLIC_PORTAL = new URL("../public-portal", import.meta.url).pathname;

const RealDate = Date;
let offset = 0;
class FakeDate extends RealDate {
  constructor(...a) { if (!a.length) super(RealDate.now() + offset); else super(...a); }
  static now() { return RealDate.now() + offset; }
}
globalThis.Date = FakeDate;
const advance = (ms) => { offset += ms; };
const PAID = { FLIPHUB_PLAN: "paid", PUBLIC_AUTO_PUBLISH: "1", VERIFY_BATCH: "500", TICK_FETCH_BUDGET: "4000", HERO_BATCH: "400" };
const ADMIN = "admin@plnt.test";

async function fresh(count, env) {
  offset = 0;
  return createHarness({ worker: WORKER, frontend: FRONTEND, count: count || 80, env: Object.assign({}, PAID, env || {}) });
}
async function api(h, p, email, init) {
  init = init || {};
  const r = await h.call(p, Object.assign({}, init, { headers: Object.assign({}, email ? authHeaders(email) : {}, init.headers || {}) }));
  const text = await r.text();
  let body = null;
  try { body = JSON.parse(text); } catch (e) {}
  return { status: r.status, headers: r.headers, body, text };
}
function pubCall(bucket, path, headers) {
  const pubEnv = { FLIPHUB_ASSETS: bucket, ASSETS: assetsBinding(PUBLIC_PORTAL), EMPLOYEE_PORTAL_URL: "https://plnt-fliphub-api.1603adam.workers.dev/dashboard.html" };
  return publicWorker.fetch(new Request("https://public.example" + path, { headers: headers || {} }), pubEnv);
}
async function settle(h, max) {
  for (let i = 0; i < (max || 8); i += 1) { advance(5 * 60000); await h.cron(); }
}
function loadFrontendVm() {
  const store = {}, sess = {};
  const mkEl = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, getAttribute() { return null; }, appendChild() {}, addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, innerHTML: "", hidden: false });
  const doc = {
    readyState: "complete",
    documentElement: { setAttribute() {}, removeAttribute() {}, lang: "en", dataset: {} },
    body: { appendChild() {}, getAttribute() { return null; }, setAttribute() {}, classList: { add() {}, remove() {} } },
    addEventListener() {}, removeEventListener() {}, createElement: mkEl, querySelector() { return null; }, querySelectorAll() { return []; }, getElementById() { return null; }
  };
  const ctx = {
    console, setTimeout, clearTimeout, setInterval() {}, clearInterval() {}, URL, URLSearchParams, Promise, JSON, Math, Date,
    Object, Array, String, Number, RegExp, Error, Map, Set, encodeURIComponent, decodeURIComponent,
    navigator: {}, location: { href: "https://fliphub.example/websites.html", origin: "https://fliphub.example", pathname: "/websites.html", search: "" },
    history: { replaceState() {}, pushState() {} }, matchMedia() { return { matches: false, addEventListener() {} }; },
    IntersectionObserver: function () { this.observe = () => {}; this.disconnect = () => {}; },
    addEventListener() {}, removeEventListener() {}, document: doc,
    localStorage: { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; }, length: 0, key: () => null },
    sessionStorage: { getItem: (k) => sess[k] || null, setItem: (k, v) => { sess[k] = String(v); }, removeItem: (k) => { delete sess[k]; } },
    fetch: async () => { throw new Error("offline"); }, AbortController, requestAnimationFrame() {}, cancelAnimationFrame() {}
  };
  ctx.window = ctx; ctx.self = ctx; vm.createContext(ctx);
  for (const f of ["config", "storage", "i18n", "theme", "app", "api", "auth", "eligibility", "preview", "dashboard", "workspace-extra", "insights", "shell"]) {
    vm.runInContext(fs.readFileSync(new URL(f + ".js", JSDIR), "utf8"), ctx, { filename: f + ".js" });
  }
  return ctx;
}

/* ==================== 1. Employee Mapping & Former Employees ==================== */
test("employee mapping: Iskandar->Adam Iskandar, Arisya/Arisha/full name->Arisha, legacy R2 & env migration, no duplicates, Former Employees preserved", async () => {
  assert.equal(canonicalTeamName("Iskandar"), "Adam Iskandar");
  assert.equal(canonicalTeamName("Adam Iskandar"), "Adam Iskandar");
  assert.equal(canonicalTeamName("Arisya"), "Arisha");
  assert.equal(canonicalTeamName("Arisha"), "Arisha");
  assert.equal(canonicalTeamName("ARISHA ZULFAH BINTI ABDUL RAZAK"), "Arisha");
  assert.equal(canonicalTeamName("Unknown Person"), null);

  const mig = migratePeopleDoc({ aliases: { "111": { alias: "Iskandar", group: "website_team" }, "222": { alias: "Arisya", group: "website_team" }, "333": { alias: "ARISHA ZULFAH BINTI ABDUL RAZAK", group: "website_team" } } });
  assert.equal(mig.changed, true);
  assert.equal(mig.doc.aliases["111"].alias, "Adam Iskandar");
  assert.equal(mig.doc.aliases["222"].alias, "Arisha");
  assert.equal(mig.doc.aliases["333"].alias, "Arisha");

  // Even when Cloudflare env still holds the old KNOWN_WEBSITE_TEAM string and R2 holds legacy aliases:
  const h = await fresh(60, { KNOWN_WEBSITE_TEAM: "Hasnul,Iskandar,Nadeel,Farah,Arisya" });
  await h.bucket.put("config/people.json", JSON.stringify({ aliases: { "88000010": { alias: "Iskandar", group: "website_team" }, "88000020": { alias: "Arisya", group: "website_team" } } }));

  const t1 = h.clickup.addTask("Iskandar Task One", { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
  h.clickup.setField(t1, "websiteAssignee", [{ id: 88000010, username: "Iskandar" }, { id: 88000011, username: "Adam Iskandar" }]); // same task on two IDs: must count ONCE!
  const t2 = h.clickup.addTask("Arisha Task Two", { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
  h.clickup.setField(t2, "websiteAssignee", [{ id: 88000020, username: "Arisya" }]);
  const t3 = h.clickup.addTask("Arisha Task Three", { status: { status: "READY", color: "#2563eb", type: "custom" } });
  h.clickup.setField(t3, "websiteAssignee", [{ id: 88000021, username: "ARISHA ZULFAH BINTI ABDUL RAZAK" }]);
  const tFormer = h.clickup.addTask("Former Running Site", { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
  h.clickup.setField(tFormer, "websiteAssignee", [{ id: 88000099, username: "Rizal (Ex-Staff)" }]);
  h.clickup.setField(tFormer, "myLink", "https://formersite.kedaisini.com/");

  await h.cron();
  await settle(h, 4);

  const ppl = (await api(h, "/api/fh/private/people", ADMIN)).body;
  const web = ppl.people.filter((p) => p.group === "known_website_team");
  const mkt = ppl.people.filter((p) => p.group === "known_marketer");
  const former = ppl.people.filter((p) => p.group === "other");

  assert.deepEqual(mkt.map((p) => p.name).sort(), ["Akhmal", "Helmi", "Qi Saidi", "Zul Alif"]);
  assert.deepEqual(web.map((p) => p.name).sort(), ["Adam Iskandar", "Arisha", "Farah", "Hasnul", "Nadeel"]);

  const adam = web.find((p) => p.key === "t:adamiskandar");
  const arisha = web.find((p) => p.key === "t:arisha");
  assert.equal(adam.tasks, 1, "merged IDs count shared task once");
  assert.equal(adam.running, 1);
  assert.equal(arisha.tasks, 2, "Arisya + ARISHA ZULFAH merged");
  assert.equal(arisha.built, 2);

  // Neither Adam Iskandar nor Arisha nor current marketers appear under Former Employees
  assert.ok(!former.some((p) => /\b(iskandar|arisha|arisya|hasnul|nadeel|farah|helmi|qi saidi|zul alif|akhmal)\b/i.test(p.name)));
  const ex = former.find((p) => /Rizal/i.test(p.name));
  assert.ok(ex && ex.employment === "former" && ex.running === 1);

  // Former employee RUNNING website remains eligible for public Customer Portal
  const pub = await (await pubCall(h.bucket, "/api/public/catalogue")).json();
  assert.ok(pub.products.some((p) => p.name === "Former Running Site"), "historical Running site is published");

  // Migrated aliases persisted cleanly in R2
  const savedPeople = JSON.parse(h.bucket.textOf("config/people.json"));
  assert.equal(savedPeople.aliases["88000010"].alias, "Adam Iskandar");
  assert.equal(savedPeople.aliases["88000020"].alias, "Arisha");

  // Reclassifying a former employee in Settings -> Team Mapping works
  const prom = await api(h, "/api/fh/private/people", ADMIN, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: "88000099", alias: "Rizal", group: "website_team" }) });
  assert.equal(prom.status, 200);
  assert.ok(prom.body.people.some((p) => p.ids.includes("88000099") && p.group === "known_website_team"));
});

/* ==================== 2. Navigation, Legacy Routes, Quick QA & Frontend Module Checks ==================== */
test("navigation & UI logic: simplified sidebar, canonical filters, compare eligibility, clean placeholders", () => {
  const ctx = loadFrontendVm();
  const shellSrc = fs.readFileSync(new URL("shell.js", JSDIR), "utf8");
  // Primary sidebar NAV items must not contain removed standalone items
  const navPart = shellSrc.slice(shellSrc.indexOf("var NAV ="), shellSrc.indexOf("var ACTIVE_NAV ="));
  assert.ok(navPart.includes('"dashboard"') && navPart.includes('"websites"') && navPart.includes('"compare"') && navPart.includes('"tasks"') && navPart.includes('"team"') && navPart.includes('"settings"') && navPart.includes('"portal"'));
  assert.ok(!/assets|links|domains|integration|customer-view|resources|qa/.test(navPart), "simplified primary nav only");
  assert.ok(!fs.existsSync(new URL("../frontend/assets/js/qa.js", import.meta.url)));

  const E = ctx.window.FH.eligibility;
  const aliases = { "88000010": { alias: "Iskandar", group: "website_team" }, "88000020": { alias: "Arisya", group: "website_team" } };
  const taskAdam = { id: "t1", status: "RUNNING", website_assignees: [{ id: "88000011", username: "Adam Iskandar" }], unmapped_assignees: [], markets: { MY: { available: true, secureUrl: "https://a.kedaisini.com/", embeddable: true, embedPolicy: "allowed", verify: { status: "verified" } }, SG: { available: false } } };
  const taskIsk = { id: "t2", status: "READY", website_assignees: [{ id: "88000010", username: "Iskandar" }], unmapped_assignees: [], markets: { MY: { available: true, secureUrl: "https://b.kedaisini.com/", embeddable: true, embedPolicy: "allowed", verify: { status: "verified" } }, SG: { available: false } } };
  const taskKilled = { id: "t3", status: "KILL", website_assignees: [], unmapped_assignees: [], markets: { MY: { available: true, secureUrl: "https://k.kedaisini.com/", embeddable: true, embedPolicy: "allowed", verify: { status: "verified" } }, SG: { available: false } } };
  assert.equal(E.matchAssignee(taskAdam, "t:adamiskandar", aliases), true);
  assert.equal(E.matchAssignee(taskIsk, "t:adamiskandar", aliases), true);
  assert.equal(E.compareItemEligible(taskAdam).ok, true);
  assert.equal(E.compareItemEligible(taskIsk).ok, true);
  assert.equal(E.compareItemEligible(taskKilled).ok, false);

  // Never output "Image being prepared" on cards
  const phPending = ctx.window.FH.preview.heroPlaceholder("pending", false, taskAdam);
  const phUnbuilt = ctx.window.FH.preview.heroPlaceholder("not_applicable", false, { status: "REQUEST" });
  const phKill = ctx.window.FH.preview.heroPlaceholder("not_applicable", false, { status: "KILL" });
  assert.ok(!/being prepared/i.test(phPending), phPending);
  assert.match(phPending, /No image yet/);
  assert.match(phUnbuilt, /Website not built/);
  assert.match(phKill, /Website killed/);
});

/* ==================== 3. Strict Generation Compatibility & Atomic Write Recovery (Bug A) ==================== */
test("public Worker strict generation compatibility: legacy+legacy OK, versioned+legacy rejected, incomplete write preserves committed snapshot", async () => {
  const h = await fresh(30);
  await h.cron();
  await settle(h, 4);

  // 3a. Complete write produced generation-matched catalogue, images, and committed bundle
  const com = JSON.parse(h.bucket.textOf("public/committed.json"));
  const cat = JSON.parse(h.bucket.textOf("public/catalogue.json"));
  const imgs = JSON.parse(h.bucket.textOf("public/images.json"));
  assert.ok(com.generation && cat.generation === com.generation && imgs.generation === com.generation);
  const withImg = cat.products.find((p) => p.image);
  assert.ok(withImg, "has a product with image");

  // 3b. Simulate incomplete write (catalogue updated to G_NEW, images still at G_OLD) -> committed (G_OLD) preserved!
  const staleCat = Object.assign({}, cat, { generation: "2026-12-31T00:00:00.000Z", products: cat.products.concat([{ pid: "p0000000000000001", name: "Half Written", category: "", markets: { MY: { url: "https://half.kedaisini.com/" } }, available: ["MY"], image: true }]) });
  await h.bucket.put("public/catalogue.json", JSON.stringify(staleCat));
  const duringIncomplete = await (await pubCall(h.bucket, "/api/public/catalogue")).json();
  assert.ok(!duringIncomplete.products.some((p) => p.name === "Half Written"), "incomplete write does not expose partial catalogue");
  assert.ok(duringIncomplete.products.find((p) => p.pid === withImg.pid).image, "valid committed image stays available during incomplete write");

  // 3c. Standalone versioned catalogue + legacy images (no matching committed) -> image rejected!
  await h.bucket.delete("public/committed.json");
  await h.bucket.put("public/catalogue.json", JSON.stringify(Object.assign({}, cat, { generation: "2026-12-31T01:00:00.000Z" })));
  const legacyImgs = Object.assign({}, imgs); delete legacyImgs.generation;
  await h.bucket.put("public/images.json", JSON.stringify(legacyImgs));
  const verPlusLeg = await (await pubCall(h.bucket, "/api/public/catalogue")).json();
  assert.equal(verPlusLeg.products.every((p) => p.image === false), true, "versioned catalogue must not accept legacy image manifest");
  assert.equal((await pubCall(h.bucket, "/i/" + withImg.pid)).status, 404, "mismatched image endpoint returns 404");

  // 3d. Two genuinely legacy documents (both without generation) -> compatible!
  const legacyCat = Object.assign({}, cat); delete legacyCat.generation;
  await h.bucket.put("public/catalogue.json", JSON.stringify(legacyCat));
  const legPlusLeg = await (await pubCall(h.bucket, "/api/public/catalogue")).json();
  assert.equal(legPlusLeg.products.find((p) => p.pid === withImg.pid).image, true, "matching legacy docs remain compatible");
  assert.equal((await pubCall(h.bucket, "/i/" + withImg.pid)).status, 200);
});

/* ==================== 4. Public ETag Invalidation on Image Availability Change (Bug B) ==================== */
test("public catalogue ETag changes when image availability changes (never returns stale 304)", async () => {
  const h = await fresh(24);
  await h.cron();
  await settle(h, 4);
  const cat = JSON.parse(h.bucket.textOf("public/catalogue.json"));
  const imgs = JSON.parse(h.bucket.textOf("public/images.json"));
  const target = cat.products[0];
  // Force image:false initially with fixed updatedAt
  const prevImage = target.image;
  target.image = false;
  await h.bucket.put("public/catalogue.json", JSON.stringify(cat));
  await h.bucket.put("public/committed.json", JSON.stringify(Object.assign({}, cat, { images: imgs.images })));

  const r1 = await pubCall(h.bucket, "/api/public/catalogue");
  assert.equal(r1.status, 200);
  const etag1 = r1.headers.get("ETag");
  const b1 = await r1.json();
  assert.equal(b1.products.find((p) => p.pid === target.pid).image, false);

  // Confirm 304 works when unchanged
  const r304 = await pubCall(h.bucket, "/api/public/catalogue", { "If-None-Match": etag1 });
  assert.equal(r304.status, 304);

  // Now image becomes available EVEN WITHOUT changing updatedAt or product count!
  target.image = true;
  if (!imgs.images[target.pid]) imgs.images[target.pid] = Object.values(imgs.images)[0];
  await h.bucket.put("public/catalogue.json", JSON.stringify(cat));
  await h.bucket.put("public/images.json", JSON.stringify(imgs));
  await h.bucket.put("public/committed.json", JSON.stringify(Object.assign({}, cat, { images: imgs.images })));

  const r2 = await pubCall(h.bucket, "/api/public/catalogue", { "If-None-Match": etag1 });
  assert.equal(r2.status, 200, "old ETag must NOT return 304 once image availability changed");
  const etag2 = r2.headers.get("ETag");
  assert.notEqual(etag2, etag1);
  const b2 = await r2.json();
  assert.equal(b2.products.find((p) => p.pid === target.pid).image, Boolean(prevImage || imgs.images[target.pid]));
});

/* ==================== 5. Deferred Public Names Refresh Under Free-Plan Budget ==================== */
test("Free-plan deferred public names refresh retries automatically without another ClickUp edit", async () => {
  const h = await fresh(140, { FLIPHUB_PLAN: "free", PUBLIC_AUTO_PUBLISH: "1" });
  // Build initial snapshot + views + initial public catalogue on Free
  for (let i = 0; i < 45; i += 1) {
    await h.cron(); advance(5 * 60000);
    const f = JSON.parse(h.bucket.textOf("public/catalogue.json") || "null");
    if (f && f.products && f.products.length > 0) break;
  }
  const before = JSON.parse(h.bucket.textOf("public/catalogue.json") || "null");
  assert.ok(before && before.products.length > 0, "initial public catalogue published on Free");
  const sample = before.products[0];
  const task = h.clickup.tasks.find((t) => t.name === sample.name);
  assert.ok(task);
  const nicheField = task.custom_fields.find((f) => f.name === "Niche");
  const nextNicheIdx = (Number(nicheField.value) + 1) % nicheField.type_config.options.length;
  const expectedCat = nicheField.type_config.options[nextNicheIdx].name;

  // Rename & re-categorise in ClickUp; advance Free ticks with zero further ClickUp edits
  h.clickup.touch(task, { name: sample.name + " FreeRenamed" });
  h.clickup.setField(task, "niche", nextNicheIdx);

  let found = null;
  for (let i = 0; i < 12; i += 1) {
    await h.cron(); advance(5 * 60000);
    const cur = JSON.parse(h.bucket.textOf("public/catalogue.json") || "null");
    const hit = cur && cur.products && cur.products.find((p) => p.pid === sample.pid);
    if (hit && hit.name === sample.name + " FreeRenamed" && hit.category === expectedCat) { found = hit; break; }
  }
  assert.ok(found, "rename & category change eventually published on Free without another ClickUp update");
});

/* ==================== 6. Hero Recovery, Logic Bump & Restore Previous Image ==================== */
test("hero recovery retries old failed jobs once (keeping valid heroes) and supports restoring previous hero", async () => {
  const h = await fresh(80);
  await h.cron();
  await settle(h, 5);
  const adminTasks = (await api(h, "/api/fh/private/snapshot", ADMIN)).body.view.tasks;
  const pick = adminTasks.filter((t) => t.status === "RUNNING" && t.markets.MY.hero.state === "available");
  assert.ok(pick.length >= 2);
  const [validTask, failedTask] = pick;

  // Tamper failedTask in hero-index to simulate an old logic < HERO_LOGIC failure (unavailable, no next_attempt_at)
  const idx = JSON.parse(h.bucket.textOf("state/hero-index.json"));
  const validKey = `${validTask.id}::MY`;
  const failKey = `${failedTask.id}::MY`;
  const validBefore = JSON.stringify(idx.entries[validKey]);
  idx.entries[failKey] = { s: "u", r: "NO_CANDIDATES", w: failedTask.markets.MY.url, c: Math.floor(Date.now() / 1000) - 60, a: 2, lv: 1 };
  idx.version = "old-logic-" + Date.now();
  await h.bucket.put("state/hero-index.json", JSON.stringify(idx));

  // Add a previous_key onto validTask so we can test restore
  const prevKey = `heroes/${validTask.id}/MY/prev.webp`;
  const imgBytes = await (await h.call(validTask.markets.MY.hero.hero_url, { headers: authHeaders(ADMIN) })).arrayBuffer();
  await h.bucket.put(prevKey, imgBytes, { httpMetadata: { contentType: "image/webp" } });
  const idx2 = JSON.parse(h.bucket.textOf("state/hero-index.json"));
  idx2.entries[validKey].pk = prevKey;
  idx2.version = "with-prev-" + Date.now();
  await h.bucket.put("state/hero-index.json", JSON.stringify(idx2));

  advance(5 * 60000);
  await h.cron();

  // Old failed job was automatically recovered with new logic version!
  const afterIdx = JSON.parse(h.bucket.textOf("state/hero-index.json"));
  assert.equal(afterIdx.entries[failKey].s, "a", "old failed job recovered automatically");
  assert.equal(afterIdx.entries[failKey].lv, HERO_LOGIC);
  assert.equal(afterIdx.entries[validKey].k, JSON.parse(validBefore).k, "valid stored image not reset");

  // Restore previous hero endpoint works and marks manual
  const res = await api(h, "/api/fh/private/hero/restore", ADMIN, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taskId: validTask.id, market: "MY" }) });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.key, prevKey);
  const det = (await api(h, "/api/fh/private/task?id=" + validTask.id, ADMIN)).body.task.markets.MY.hero;
  assert.equal(det.manual, true);
  assert.equal(det.admin.key, prevKey);
});
