// PLNT FlipHub 2.6.2 — reproduces the failures reported from production. The real Worker and the real frontend modules run
// against mock ClickUp / R2 / Access; nothing contacts production.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { createHarness, authHeaders } from "./server.mjs";
import { extractHeroCandidates, chooseHero, parseElementorBackgrounds, heroDue, heroRendered, discoverHero } from "../integration/worker.js";
import { HERO_LOGIC } from "../integration/shared.js";
import { planJobs, parseArgs } from "./hero-recover.mjs";

const WORKER = new URL("../integration/worker.js", import.meta.url).pathname, FRONTEND = new URL("../frontend", import.meta.url).pathname;
const RealDate = Date; let offset = 0;
class FakeDate extends RealDate { constructor(...a) { if (!a.length) super(RealDate.now() + offset); else super(...a); } static now() { return RealDate.now() + offset; } }
globalThis.Date = FakeDate;
const ADMIN = "admin@plnt.test", HELMI = "helmi@plnt.test", QI = "qi@plnt.test", ORIGIN = { Origin: "https://fliphub.test" };
const harness = (o) => createHarness(Object.assign({ worker: WORKER, frontend: FRONTEND, count: 40 }, o, { env: Object.assign({ FLIPHUB_PLAN: "paid", HERO_BATCH: "0", VERIFY_BATCH: "0" }, (o && o.env) || {}) }));
async function api(h, path, email, body, method) {
  const form = body instanceof FormData;
  const res = await h.call(path, { method: method || (body ? "POST" : "GET"), headers: Object.assign({}, email ? authHeaders(email) : {}, body ? ORIGIN : {}, body && !form ? { "Content-Type": "application/json" } : {}), body: body ? (form ? body : JSON.stringify(body)) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch (e) {}
  return { status: res.status, body: json, text };
}
const J = (h, k) => JSON.parse(h.bucket.textOf(k) || "null");

/* ------------------------------------------------ website assignee filter */
function loadEligibility(withPeople) {
  const w = { FLIPHUB_CONFIG: {} }; w.window = w; const ctx = vm.createContext(Object.assign(w, { console }));
  for (const f of (withPeople ? ["people.js"] : []).concat("eligibility.js")) vm.runInContext(fs.readFileSync(`${FRONTEND}/assets/js/${f}`, "utf8"), ctx);
  return w.FH.eligibility;
}
const people = (...names) => names.map(([id, name]) => ({ id, username: name, name }));
const FIXTURE = [
  { id: "a", website_assignees: people(["1", "Arisya"]), marketers: [{ id: "113526868", key: "akhmal", name: "Akhmal" }], unmapped_assignees: [] },
  { id: "b", website_assignees: people(["2", "Farah | Web Developer"]), marketers: [{ id: "101408963", key: "qisaidi", name: "Qi Saidi" }], unmapped_assignees: [{ id: "9", name: "Hasnul" }] },
  { id: "c", website_assignees: people(["3", "Iskandar"]), marketers: [], unmapped_assignees: [] },
  { id: "d", website_assignees: people(["4", "Adam Iskandar"]), marketers: [], unmapped_assignees: [] },
  { id: "e", website_assignees: people(["5", "Hasnul"], ["6", "Muaz Hanafee"]), marketers: [], unmapped_assignees: [] },
  { id: "f", website_assignees: [], marketers: [], unmapped_assignees: [] }
];
test("assignee filter: every name shown on a card is selectable, with and without people.js (the production failure)", () => {
  for (const withPeople of [true, false]) {
    const E = loadEligibility(withPeople), o = E.assigneeOptions(FIXTURE, {});
    assert.deepEqual(Array.from(o.filter((x) => x.group === "current"), (x) => x.label), ["Hasnul", "Adam Iskandar", "Nadeel", "Farah", "Arisha"], "people.js loaded: " + withPeople);
    assert.deepEqual(Array.from(o.filter((x) => x.group === "former"), (x) => x.label), ["Muaz Hanafee"]);
    assert.equal(o.length, 6, "no marketers, no native assignees, no duplicates for Adam / Iskandar or Arisha / Arisya");
    const match = (v) => FIXTURE.filter((t) => E.matchAssignee(t, v, {})).map((t) => t.id).join("");
    const of = (label) => o.find((x) => x.label === label).value;
    assert.deepEqual(["Hasnul", "Adam Iskandar", "Nadeel", "Farah", "Arisha", "Muaz Hanafee"].map((n) => match(of(n))), ["e", "cd", "", "b", "a", "e"]);
    assert.equal(match("__none"), "f");
    for (const t of FIXTURE) for (const u of t.website_assignees) assert.ok(o.some((x) => x.value === E.resolveWebsitePerson(u, {}).key), "the card identity is an option: " + u.name);
    assert.equal(E.normalizeAssigneeFilter("w:1", FIXTURE, {}), "t:arisha", "a filter saved by an older version still works");
    assert.equal(E.normalizeAssigneeFilter("w:unknown", FIXTURE, {}), "");
  }
});
test("assignee filter: employees who enter through / load the same modules as every other page", () => {
  const w = {}; w.window = w; vm.runInContext(fs.readFileSync(`${FRONTEND}/assets/js/config.js`, "utf8"), vm.createContext(w));
  const names = (list) => list.map((s) => s.replace(/^.*\/|\?.*$/g, ""));
  const page = names([...fs.readFileSync(`${FRONTEND}/websites.html`, "utf8").matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]));
  const home = names([...fs.readFileSync(`${FRONTEND}/index.html`, "utf8").matchAll(/<script src="([^"]+)"/g)].map((m) => m[1])).concat(names(Array.from(w.FLIPHUB_CONFIG.privateScripts)));
  assert.deepEqual(page.filter((f) => home.indexOf(f) < 0), [], "missing on the home entry");
  assert.equal(w.FLIPHUB_CONFIG.version, "2.6.4");
});

/* ------------------------------------------------ messages */
const M = "/api/fh/private/messages/"; let seq = 0;
const send = (h, who, c, text) => api(h, M + "send", who, { requestId: "req-262-" + String(seq += 1).padStart(8, "0"), conversation: c, text });
test("messages: the only administrator opens, writes and keeps all three groups; private conversations stay private", async () => {
  const roles = { [ADMIN]: { role: "admin", name: "Amir Admin" } }, h = await harness({ env: { FLIPHUB_EMPLOYEE_ROLES: JSON.stringify(roles) } }); await h.cron();
  const s = (await api(h, M + "summary?full=1", ADMIN)).body;
  assert.deepEqual(s.conversations.filter((c) => c.kind === "group").map((c) => c.id).sort(), ["g-all", "g-marketers", "g-website"]);
  assert.deepEqual(s.groups.map((g) => [g.member, g.activated]), [[true, 1], [true, 1], [true, 1]], "honest membership: one active participant");
  assert.ok(s.directory.filter((p) => p.group !== "admin").every((p) => !p.activated && !p.account), "employees without an account are not activated and cannot be impersonated");
  for (const g of ["g-all", "g-marketers", "g-website"]) {
    const r = await send(h, ADMIN, g, "Ujian " + g); assert.equal(r.status, 201, r.text);
    const hist = (await api(h, M + "history?c=" + g, ADMIN)).body; assert.deepEqual(hist.messages.map((m) => m.text), ["Ujian " + g]); assert.equal(hist.messages[0].name, "Amir Admin");
    assert.equal((await api(h, M + "read", ADMIN, { conversation: g, id: r.body.message.id })).status, 200);
  }
  // More accounts are activated later: same conversations, correct boundaries.
  h.env.FLIPHUB_EMPLOYEE_ROLES = JSON.stringify(Object.assign({}, roles, { [HELMI]: { role: "marketer", name: "Helmi", marketerKey: "helmi" }, [QI]: { role: "marketer", name: "Qi Saidi", marketerKey: "qisaidi" } }));
  assert.equal((await api(h, M + "history?c=g-marketers", HELMI)).body.messages[0].text, "Ujian g-marketers", "the history survives");
  assert.equal((await api(h, M + "history?c=g-website", HELMI)).status, 403);
  const qi = (await api(h, M + "summary?full=1", HELMI)).body.directory.find((p) => p.name === "Qi Saidi");
  const dm = await api(h, M + "send", HELMI, { requestId: "req-262-direct-0001", to: qi.account, text: "Peribadi 777" }); assert.equal(dm.status, 201, dm.text);
  const id = dm.body.conversation && (dm.body.conversation.id || dm.body.conversation) || (await api(h, M + "summary", HELMI)).body.conversations.find((c) => c.kind === "direct").id;
  assert.ok([403, 404].includes((await api(h, M + "history?c=" + id, ADMIN)).status), "the administrator cannot open it"); assert.ok(!/777/.test((await api(h, M + "summary?full=1", ADMIN)).text));
});

/* ------------------------------------------------ task editing state */
const OPTIONS = "/api/fh/private/task/options", UPDATE = "/api/fh/private/task/update";
test("editing: the real permission state is reported line by line and 'confirmed' needs a real accepted write", async () => {
  const h = await harness(); await h.cron(); const t = h.clickup.tasks[0];
  const off = (await api(h, OPTIONS + "?diagnose=1&taskId=" + t.id, ADMIN)).body.state;
  assert.equal(off.writesEnabled, false); assert.equal(off.tokenConfigured, true); assert.equal(off.tokenWrite.state, "unconfirmed"); assert.equal(off.schema.available, true); assert.equal(off.task.code, "WRITE_DISABLED");
  assert.match((await api(h, OPTIONS, ADMIN)).body.reason, /^Task editing is disabled in production settings\./);
  assert.equal((await api(h, UPDATE, ADMIN, { taskId: t.id, changes: { sku: "X" } })).body.code, "WRITE_DISABLED"); assert.equal(h.clickup.writeCalls().length, 0);
  h.env.CLICKUP_WRITE_ENABLED = "1";
  assert.equal((await api(h, UPDATE, HELMI, { taskId: t.id, changes: { sku: "X" } })).body.code, "WRITE_ROLE_NOT_ALLOWED", "other roles stay read-only");
  const on = (await api(h, OPTIONS + "?diagnose=1&taskId=" + t.id, ADMIN)).body.state; assert.equal(on.administratorAuthorized, true); assert.equal(on.task.editable, true); assert.equal(on.tokenWrite.state, "unconfirmed", "a configured token proves nothing");
  const before = h.clickup.writeCalls().length, saved = await api(h, UPDATE, ADMIN, { taskId: t.id, changes: { sku: "SKU-262" } }); assert.equal(saved.status, 200, saved.text);
  assert.ok(h.clickup.writeCalls().length > before); assert.equal(t.custom_fields.find((f) => f.name === "SKU").value, "SKU-262");
  assert.equal((await api(h, OPTIONS + "?diagnose=1", ADMIN)).body.state.tokenWrite.state, "confirmed");
  const real = globalThis.fetch;
  for (const [status, code] of [[403, "CLICKUP_WRITE_FORBIDDEN"], [401, "CLICKUP_TOKEN_INVALID"]]) {
    globalThis.fetch = async (u, o) => (/api\.clickup\.com/.test(String(u && u.url || u)) && String((o && o.method) || "GET") !== "GET" ? Response.json({ err: "no" }, { status }) : real(u, o));
    const r = await api(h, UPDATE, ADMIN, { taskId: t.id, changes: { sku: "SKU-" + status } }); globalThis.fetch = real;
    assert.ok(r.text.includes(code), r.text); assert.equal((await api(h, OPTIONS + "?diagnose=1", ADMIN)).body.state.tokenWrite.code, code, "different failures are not the same message");
  }
  assert.equal((await api(h, OPTIONS + "?diagnose=1", HELMI)).body.state, undefined, "administrator only");
});

/* ------------------------------------------------ hero selection: position, not shape or name */
const BASE = "https://produk.kedaisini.com/", up = BASE + "wp-content/uploads/", img = (f, a) => `<img src="${up}${f}" ${a || ""}>`;
const heroOf = (html, extra) => chooseHero(extractHeroCandidates(`<html><head><title>Produk</title></head><body>${html}</body></html>`, BASE, {}, extra));
const file = (c) => (c.pick ? c.pick.url.split("/").pop() : null);
const LATER = `<p>${"teks ".repeat(200)}</p><section>${img("hero.jpg", 'width="1200" height="1200" alt="hero"')}</section><section>${img("product-main-image.png", 'width="1254" height="1254"')}</section>`;
test("hero: the opening artwork wins in every shape, against later files named hero.jpg", () => {
  for (const [name, w, hh] of [["square", 1254, 1254], ["portrait", 1087, 1447], ["story", 1080, 1920], ["two-three", 800, 1200], ["landscape", 1600, 900], ["four-three", 1200, 900], ["wide", 1600, 400], ["very-tall", 800, 3600], ["small-but-real", 420, 420]]) {
    const c = heroOf(`<section><h1>Tajuk</h1>${img(`DSC_${name}.jpg`, `width="${w}" height="${hh}"`)}</section>${LATER}`);
    assert.equal(file(c), `DSC_${name}.jpg`, name); assert.equal(c.decision, "auto"); assert.ok(c.confidence >= 0.8, `${name} can replace an older image: ${c.confidence}`);
  }
  assert.equal(file(heroOf(`<h1>Kulit kusam?</h1>${img("Comparing_acne_and_smooth_skin.jpeg", 'width="800" height="800"')}<h2>Memperkenalkan Produk</h2>${LATER}`)), "Comparing_acne_and_smooth_skin.jpeg", "lifestyle and before/after artwork is a legitimate hero");
});
test("hero: icons, logos, purchase notices and popups before the artwork are ignored; entrance animations are not popups", () => {
  const notice = `<div class="ohs-buyer-img-box">${img("Set-Jimat-2-Botol.png", 'id="ohsBuyerImg"')}</div><div class="promo-popup"><div class="popup-box">${img("diskaun.jpg", 'width="800" height="800"')}</div></div>${img("cod.png", 'width="48" height="48"')}<header>${img("logo.png", 'width="300" height="90"')}</header>`;
  assert.equal(file(heroOf(`${notice}<section>${img("artwork.webp", 'width="900" height="1200"')}</section>${LATER}`)), "artwork.webp");
  const slot = `<div class="pvb-hero-img pvb-rv pvb-pop"><img data-lmnslot="img" data-lmnraw="${encodeURIComponent('<lmnimg file="hero.jpg" ratio="1/1">')}" src="https://cdn.luxana.app/builder/a/b/real-hero.webp"></div>`;
  assert.equal(file(heroOf(`${slot}<section>${img("tired-woman.webp", 'width="900" height="900"')}</section>`)), "real-hero.webp", "class pvb-pop is an animation");
});
test("hero: CSS artwork counts where its element is; scenery behind a picture does not; lazy and responsive sources resolve", () => {
  const css = (cls, f) => `<style>.x{color:red}.${cls}{background-image:url('${up}${f}')}</style>`;
  assert.equal(file(heroOf(`${css("pg-hero", "poster-utama.jpg")}<section class="pg-hero"><h1>Produk</h1></section><section>${img("second.jpg", 'width="900" height="900"')}</section>`)), "poster-utama.jpg");
  assert.equal(file(heroOf(`${css("pg-hero", "kampung.jpg")}<section class="pg-hero"><h1>Produk</h1>${img("poster.jpg", 'width="900" height="900"')}</section>`)), "poster.jpg");
  assert.equal(file(heroOf(`<section><img class="lazy" src="data:image/gif;base64,R0lGOD" data-src="${up}lazy-opening.webp"></section>${LATER}`)), "lazy-opening.webp");
  assert.equal(file(heroOf(`<section><picture><source srcset="${up}opening-m.webp 480w, ${up}opening-l.webp 1200w"><img src="${up}opening-l.webp"></picture></section>${LATER}`)), "opening-l.webp");
  const inline = `.elementor-22 .elementor-element.elementor-element-aa11{background-image:url("${up}poster-latar-depan.png");}`, html = `<body class="page-id-22"><div data-elementor-type="wp-page"><div class="elementor-element elementor-element-aa11 e-con e-parent"></div><div class="elementor-element elementor-element-bb22 e-con e-parent">${img("letih.jpeg", 'width="1024" height="1024"')}</div></div>`;
  assert.equal(parseElementorBackgrounds(inline, html).length, 1);
});
test("hero: the page ID comes from Luxana's resolver, so a copied page is read instead of an outdated one", async () => {
  const h = await harness(); const real = globalThis.fetch, asked = [];
  const preset = `<section><img data-lmnslot="img" data-lmnraw="${encodeURIComponent('<lmnimg file="hero.png">')}" src="https://cdn.luxana.app/builder/a/b/current.webp"></section>`;
  globalThis.fetch = async (u) => { const x = new URL(String(u && u.url || u)); asked.push(x.pathname); if (x.pathname.endsWith("/resolve-domain")) return Response.json({ success: true, data: { slug: "another-page-copy-1795" } }); return Response.json({ success: true, data: { html_preset_content: x.pathname.endsWith("/another-page-copy-1795") ? preset : "" } }); };
  try { const d = await discoverHero("https://sgapplegummy.ordersini.co/", h.env, null); assert.equal(d.choice.pick.url, "https://cdn.luxana.app/builder/a/b/current.webp"); } finally { globalThis.fetch = real; }
  assert.deepEqual(asked, ["/api/order-forms/resolve-domain", "/api/order-forms/slug/another-page-copy-1795"]);
});

/* ------------------------------------------------ queue fairness on Workers Free */
test("queue: new READY websites without an image progress on Workers Free while a large RUNNING backlog waits", async () => {
  offset = 0; const h = await harness({ count: 420, env: { VERIFY_BATCH: "0" } }); for (let i = 0; i < 4; i += 1) { await h.cron(); offset += 5 * 60000; }
  h.env.FLIPHUB_PLAN = "free"; delete h.env.HERO_BATCH; delete h.env.VERIFY_BATCH;
  const status = new Map(J(h, "state/links.json").items.map((r) => [r[0], String(r[1]).toUpperCase()])), published = new Set();
  for (let i = 0; i < 72; i += 1) { await h.cron(); offset += 5 * 60000; }                       // six hours; links are NOT verified at the start
  const done = {}; for (const [k, e] of Object.entries(J(h, "state/hero-index.json").entries)) if (e.s === "a") { const s = status.get(k.split("::")[0]); done[s] = (done[s] || 0) + 1; }
  console.log("      six hours on Workers Free:", JSON.stringify(done));
  assert.ok(done.READY >= 3, "READY progresses: " + JSON.stringify(done)); assert.ok(done.RUNNING >= done.READY, "RUNNING keeps the larger share: " + JSON.stringify(done));
  (((J(h, "public/catalogue.json") || {}).products) || []).forEach((p) => published.add(p.name));
  for (const t of h.clickup.tasks) if (/ready/i.test(t.status.status) && published.has(t.name)) assert.fail("a READY product was published: " + t.name);
});

/* ------------------------------------------------ browser recovery through the existing upload route */
const PNG = (n) => { const b = new Uint8Array(5000 + n); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 3, 32, 0, 0, 14, 16]); b[200] = n; return b; };   // 800 x 3600
const form = (t, m, bytes, url, extra) => { const f = new FormData(); Object.entries(Object.assign({ taskId: t.id, market: m, source: "browser", method: "browser-render", sourceUrl: "https://cdn.luxana.app/builder/a/b/x.webp", websiteUrl: url, sha256: createHash("sha256").update(bytes).digest("hex") }, extra || {})).forEach(([k, v]) => f.append(k, v)); f.append("file", new Blob([bytes], { type: "image/png" }), "hero.png"); return f; };
const UPLOAD = "/api/fh/private/hero/upload";
test("browser recovery: administrator only, served byte for byte, keeps manual choices, survives the background queue", async () => {
  offset = 0; const h = await harness({ count: 60 }); await h.cron();
  const row = J(h, "state/links.json").items.find((r) => /^ready$/i.test(r[1]) && r[3] && /kedaisini|grabsini|ordersini/.test(r[3])), t = { id: row[0] }, url = row[3], key = t.id + "::MY", bytes = PNG(1);
  assert.equal((await api(h, UPLOAD, null, form(t, "MY", bytes, url))).status, 401); assert.equal((await api(h, UPLOAD, HELMI, form(t, "MY", bytes, url))).status, 403);
  assert.equal((await api(h, UPLOAD, "aina@plnt.test", form(t, "MY", bytes, url))).status === 200, false, "website team accounts cannot bulk-import");
  assert.equal((await api(h, UPLOAD, ADMIN, form(t, "MY", bytes, "https://lain.kedaisini.com/"))).body.code, "WEBSITE_CHANGED");
  assert.equal((await api(h, UPLOAD, ADMIN, form(t, "MY", bytes, url, { sha256: "0".repeat(64) }))).body.code, "IMAGE_DAMAGED");
  const ok = await api(h, UPLOAD, ADMIN, form(t, "MY", bytes, url)); assert.equal(ok.status, 200, ok.text); await h.settle();
  const served = await h.call(ok.body.url, { headers: authHeaders(ADMIN) }); assert.equal(Buffer.compare(Buffer.from(await served.arrayBuffer()), Buffer.from(bytes)), 0, "the employee image route returns the original, unscaled and uncropped");
  const e = J(h, "state/hero-index.json").entries[key]; assert.equal(e.me, "browser-render"); assert.ok(!e.mn, "not a manual choice"); assert.equal(e.lv, HERO_LOGIC); assert.equal(e.ht, 3600);
  assert.ok(J(h, `state/hero-evidence/${t.id}-MY.json`).sha256);
  const entry = { state: "available", key: "k", method: "browser-render", confidence: 0.97, logic: HERO_LOGIC - 1, website_url: url, assessed_at: new Date().toISOString() };
  assert.ok(heroRendered(entry)); assert.equal(heroDue(entry, url, Date.now(), {}), false, "older logic numbers do not reopen a browser-confirmed image"); assert.equal(heroDue(entry, "https://baru.kedaisini.com/", Date.now(), {}), true, "a changed website does");
  const second = await api(h, UPLOAD, ADMIN, form(t, "MY", PNG(2), url)); assert.equal(second.body.replaced, true); assert.ok(h.bucket.keys("products/").concat(h.bucket.keys("heroes/")).length >= 2, "the previous file is kept");
  const manual = new FormData(); manual.append("taskId", t.id); manual.append("market", "MY"); manual.append("file", new Blob([PNG(3)], { type: "image/png" }), "pilihan.png"); assert.equal((await api(h, UPLOAD, ADMIN, manual)).status, 200); await h.settle();
  assert.equal((await api(h, UPLOAD, ADMIN, form(t, "MY", PNG(4), url))).body.code, "MANUAL_OVERRIDE_KEPT");
  assert.ok(!((J(h, "public/catalogue.json") || {}).products || []).length, "recovering a READY image publishes nothing");
});
test("recovery plan: filters, fair order, manual images excluded; writing needs --apply", () => {
  const T = (id, status, hero, who, date) => ({ id, name: id, status, date_updated: date || "2026-12-01", website_assignees: [{ name: who || "Hasnul" }], markets: { MY: { url: `https://${id}.kedaisini.com/`, hero: hero || {} }, SG: { url: null } } });
  const yes = (x) => Object.assign({ state: "available", hero_url: "/x", confidence: 0.95 }, x);
  const list = [T("r1", "RUNNING"), T("r2", "RUNNING"), T("r3", "RUNNING"), T("p1", "READY", null, "Arisha"), T("z1", "PAUSE", null, "Farah", "2026-12-30"), T("k1", "KILL"), T("ok", "RUNNING", yes()), T("bad", "READY", yes({ suspect: true })), T("man", "RUNNING", yes({ manual: true }))];
  const ids = (argv) => planJobs(list, parseArgs(argv)).map((j) => j.id);
  const order = ids([]); assert.deepEqual(order.slice().sort(), ["p1", "r1", "r2", "r3", "z1"]); assert.ok(order.indexOf("p1") < 4 && order.indexOf("z1") < 2, "READY / PAUSE take turns with RUNNING: " + order);
  assert.deepEqual(ids(["--only", "suspicious"]), ["bad"]); assert.deepEqual(ids(["--only", "incorrect"]).sort(), ["bad", "ok"]); assert.deepEqual(ids(["--status", "READY"]), ["p1"]); assert.deepEqual(ids(["--assignee", "farah"]), ["z1"]); assert.deepEqual(ids(["--ids", "r2"]), ["r2"]);
  assert.equal(parseArgs([]).apply, false); assert.throws(() => parseArgs(["--public", "--apply"])); assert.throws(() => parseArgs(["--status", "KILL"])); assert.throws(() => parseArgs(["--token", "x"]));
});
test("diagnostics: each pipeline stage is a separate number", async () => {
  offset = 0; const h = await harness({ count: 60, env: { HERO_BATCH: "60", VERIFY_BATCH: "200", TICK_FETCH_BUDGET: "2000", PUBLIC_AUTO_PUBLISH: "1" } }); for (let i = 0; i < 4; i += 1) { await h.cron(); offset += 5 * 60000; }
  const s = (await api(h, "/api/fh/private/hero/coverage", ADMIN)).body.coverage.stages;
  for (const k of ["eligible", "verified", "suspicious", "missing", "candidateNotDownloaded", "downloadedNotStored", "brokenReferences", "notPublished", "routeErrors", "browserRecovered", "staticFailures", "external", "review", "oldRules"]) assert.equal(typeof s[k], "number", k);
  assert.ok(s.verified > 0); assert.equal(s.routeErrors, 0); assert.equal(Object.values(s.missingByStatus).reduce((a, b) => a + b, 0), s.missing);
});
