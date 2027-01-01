// PLNT FlipHub 2.6.0 — behavioural tests for hero queue progress and selection, internal messaging, duplicate-task
// protection and read-your-writes. Everything runs the real Worker against mock ClickUp / R2 / Access. Nothing contacts
// production. Run: node --test --test-force-exit --test-concurrency=1 v260.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHarness, authHeaders } from "./server.mjs";
import { MockR2 } from "./mock-r2.mjs";
import publicWorker from "../integration/public-worker.js";
import { extractHeroCandidates, chooseHero, parkedPage, parseElementorBackgrounds, heroNeedsStyles, heroKnownWrong, heroDue } from "../integration/worker.js";
import { HERO_LOGIC } from "../integration/shared.js";

const WORKER = new URL("../integration/worker.js", import.meta.url).pathname, FRONTEND = new URL("../frontend", import.meta.url).pathname;
const RealDate = Date; let offset = 0;
class FakeDate extends RealDate { constructor(...a) { if (!a.length) super(RealDate.now() + offset); else super(...a); } static now() { return RealDate.now() + offset; } }
globalThis.Date = FakeDate;
const ORIGIN = { "Content-Type": "application/json", Origin: "https://fliphub.test" };
const ROLES = {
  "admin@plnt.test": { role: "admin", name: "Amir Admin" },
  "helmi@plnt.test": { role: "marketer", name: "Helmi", marketerKey: "helmi" },
  "qi@plnt.test": { role: "marketer", name: "Qi Saidi", marketerKey: "qisaidi" },
  "arisha@plnt.test": { role: "website_team", name: "Arisha", teamMemberKey: "arisha" },
  "hasnul@plnt.test": { role: "website_team", name: "Hasnul", teamMemberKey: "hasnul" },
  "aina@plnt.test": { role: "website_team", name: "Aina", teamMemberKey: "77000001" }          // allowlisted, but not a current directory employee
};
const ADMIN = "admin@plnt.test", HELMI = "helmi@plnt.test", QI = "qi@plnt.test", ARISHA = "arisha@plnt.test", HASNUL = "hasnul@plnt.test", AINA = "aina@plnt.test";
const M = "/api/fh/private/messages/";
async function harness(opts) { return createHarness(Object.assign({ worker: WORKER, frontend: FRONTEND, count: 60 }, opts, { env: Object.assign({ FLIPHUB_PLAN: "paid", FLIPHUB_EMPLOYEE_ROLES: JSON.stringify(ROLES) }, (opts && opts.env) || {}) })); }
async function api(h, path, email, body, method) {
  const res = await h.call(path, { method: method || (body ? "POST" : "GET"), headers: Object.assign({}, email ? authHeaders(email) : {}, body ? ORIGIN : {}), body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch (e) {}
  return { status: res.status, body: json, text };
}
let n = 0; const rid = () => "test-request-" + String(++n).padStart(6, "0");
const send = (h, who, c, text, extra) => api(h, M + "send", who, Object.assign({ requestId: rid(), conversation: c, text }, extra || {}));
const summary = async (h, who) => (await api(h, M + "summary?full=1", who)).body;
const conv = (s, id) => s.conversations.find((c) => c.id === id);
const J = (h, k) => JSON.parse(h.bucket.textOf(k) || "null");

/* ------------------------------------------------ hero queue */
test("hero queue: on Workers Free with production-sized data the queue keeps importing (it used to stop completely)", async () => {
  offset = 0;
  const h = await harness({ count: 881, env: { HERO_BATCH: "100", VERIFY_BATCH: "500", PUBLIC_AUTO_PUBLISH: "1" } });
  for (let i = 0; i < 12; i += 1) { await h.cron(); offset += 5 * 60000; }
  const idx = J(h, "state/hero-index.json"); let k = 0;
  for (const key of Object.keys(idx.entries)) if (idx.entries[key].s === "a" && (k++ % 4) !== 0) idx.entries[key] = { s: "p", w: idx.entries[key].w, a: 1, r: "IMPORT_FAILED", c: Math.round(Date.now() / 1000) - 86400, lv: HERO_LOGIC };
  // Four live images marked as chosen by older rules from weak evidence: they must not wait for the whole backlog.
  const running = new Set(J(h, "state/links.json").items.filter((r) => String(r[1]).toUpperCase() === "RUNNING").map((r) => r[0]));
  const doubtful = Object.keys(idx.entries).filter((key) => idx.entries[key].s === "a" && running.has(key.split("::")[0])).slice(0, 4);
  assert.equal(doubtful.length, 4); doubtful.forEach((key) => { idx.entries[key].lv = 3; idx.entries[key].mk = "static-html"; });
  await h.bucket.put("state/hero-index.json", JSON.stringify(idx));
  h.env.FLIPHUB_PLAN = "free"; delete h.env.HERO_BATCH; delete h.env.VERIFY_BATCH;
  // "before" is what customers see once the damaged state has been published (the first free run may publish one run later;
  // reading the catalogue earlier would show the state from before the simulated loss).
  const stale = J(h, "public/catalogue.json").updatedAt;
  for (let i = 0; i < 4 && J(h, "public/catalogue.json").updatedAt === stale; i += 1) { await h.cron(); offset += 5 * 60000; }
  assert.notEqual(J(h, "public/catalogue.json").updatedAt, stale, "publication continues on Workers Free");
  const before = J(h, "public/catalogue.json").products.filter((p) => p.image).length;
  let jobs = 0, heroTurns = 0, verified = 0, maxCpu = 0, published = 0, lastPublic = J(h, "public/catalogue.json").updatedAt;
  for (let i = 0; i < 24; i += 1) {
    await h.cron(); offset += 5 * 60000;
    const t = J(h, "snapshot/meta.json").lastTick; jobs += t.heroes || 0; verified += t.verified || 0; if (t.heroes) heroTurns += 1; maxCpu = Math.max(maxCpu, t.cpuEstimateMs);
    assert.ok(!t.heroError && !t.error, "no failed run: " + (t.heroError || t.error)); assert.equal(t.sync, "incremental", "ClickUp sync still runs in every run");
    const at = J(h, "public/catalogue.json").updatedAt; if (at !== lastPublic) { published += 1; lastPublic = at; }
  }
  assert.ok(heroTurns >= 8, "at least every third run serves heroes: " + heroTurns);
  assert.ok(jobs >= 14, "two hours of free runs import heroes: " + jobs);
  assert.ok(verified > 0 || J(h, "snapshot/meta.json").verifyQueue.backlog === 0, "HTTPS verification is not starved");
  assert.ok(maxCpu <= 9.5, "estimated CPU stays inside the lane: " + maxCpu);
  const after = J(h, "state/hero-index.json").entries; assert.ok(doubtful.every((key) => after[key].lv === HERO_LOGIC && after[key].s === "a"), "doubtful live images are reassessed early and stay visible");
  assert.ok(published >= 3, "recovered images are published during recovery: " + published);
  const shown = J(h, "public/catalogue.json").products.filter((p) => p.image).length;
  assert.ok(shown >= before + 6, `customers see more genuine images: ${before} -> ${shown} (${jobs} jobs, ${heroTurns} hero turns)`);
  console.log(`      two hours on Workers Free: published images ${before} -> ${shown}, ${jobs} jobs in ${heroTurns} hero turns, max estimate ${maxCpu} ms`);
});
test("hero queue: products without any image come first, and READY / PAUSE are not starved", async () => {
  offset = 0;
  const h = await harness({ count: 420, env: { HERO_BATCH: "0", VERIFY_BATCH: "500" } });
  for (let i = 0; i < 8; i += 1) { await h.cron(); offset += 5 * 60000; }
  h.env.FLIPHUB_PLAN = "free"; delete h.env.HERO_BATCH; delete h.env.VERIFY_BATCH;
  const status = new Map(J(h, "state/links.json").items.map((r) => [r[0], String(r[1]).toUpperCase()])), done = { RUNNING: 0, other: 0 }, seen = new Set(), second = [];
  for (let i = 0; i < 60; i += 1) {
    await h.cron(); offset += 5 * 60000;
    const idx = J(h, "state/hero-index.json"); if (!idx) continue;
    for (const key of Object.keys(idx.entries)) if (!seen.has(key)) { seen.add(key); const id = key.split("::")[0]; done[status.get(id) === "RUNNING" ? "RUNNING" : "other"] += 1; if ([...seen].filter((x) => x.startsWith(id + "::")).length > 1 && idx.entries[key].s === "a" && idx.entries[id + "::MY"] && idx.entries[id + "::MY"].s === "a" && idx.entries[key].hs !== idx.entries[id + "::MY"].hs) second.push(key); }
  }
  assert.ok(done.RUNNING > done.other, "RUNNING first: " + JSON.stringify(done));
  assert.ok(done.other >= 3, "READY / PAUSE receive a regular share: " + JSON.stringify(done));
  assert.equal(second.length, 0, "no second market is imported while other RUNNING products still show nothing");
});

/* ------------------------------------------------ hero selection (structures observed on live landing pages) */
const slot = (name, file, cls) => `<div class="${cls || "x-media"}"><img data-lmnslot="img" data-lmnraw="${encodeURIComponent(`<lmnimg file="${name}" ratio="1:1" alt="">`)}" src="https://cdn.luxana.app/builder/a/b/${file}"></div>`;
const pick = (html, base, extra) => chooseHero(extractHeroCandidates(html, base || "https://sgbloombooster.kedaisini.com/", {}, extra));
test("hero selection: decorative builder slots never win over the real creative", () => {
  const bloom = `<section class="blm-hero"><div class="blm-hero-bg">${slot("hero-background.jpg", "room.webp", "blm-hero-bg")}</div><h1>BLOOM</h1>${slot("hero.jpg", "poster.webp")}</section>${slot("masalah-1.jpg", "problem.webp")}<form></form>`;
  assert.match(pick(bloom).pick.url, /poster\.webp$/);
  const asam = `<section class="akk-hero">${slot("hero-latar.jpg", "village.webp")}<h1>Asam</h1>${slot("hero-poster.jpg", "asam-poster.webp")}</section>`;
  assert.match(pick(asam).pick.url, /asam-poster\.webp$/);
  const honey = `<section>${slot("hero-lebah-1.png", "bee.webp")}${slot("hero-biji-1.png", "seed.webp")}${slot("produk-botol.png", "jar.webp")}${slot("masalah-1.jpg", "cough.webp")}</section><form></form>`;
  assert.match(pick(honey).pick.url, /jar\.webp$/, "a bee or a seed is not the product");
  const onlyDecor = pick(`<section class="hero">${slot("hero-background.jpg", "wall.webp")}</section>`);
  assert.notEqual(onlyDecor.decision, "auto", "decoration alone is sent to review, never published");
});
test("hero selection: the Elementor stylesheet supplies the opening poster; problem photos and set posters do not replace it", () => {
  const base = "https://nightcream.kedaisini.com/", up = base + "wp-content/uploads/2026/07/";
  const html = `<title>Night Cream</title><body class="page-id-55"><link rel="stylesheet" href="${base}wp-content/uploads/elementor/css/post-55.css?ver=1"><div data-elementor-type="wp-page"><div class="elementor-element elementor-element-aa11bb2 e-con e-parent"></div><div class="elementor-element elementor-element-cc33dd4 e-con e-parent"><h2>Kulit kusam?</h2><h2>Letih?</h2><img class="attachment-large" width="1024" height="1024" src="${up}Woman_looking_in_mirror_insecure.jpeg"><img class="attachment-large" width="1024" height="1024" src="${up}Malay_woman_stressed_by_acne.jpeg"></div></div></body>`;
  const css = `.elementor-55 .elementor-element.elementor-element-aa11bb2:not(.elementor-motion-effects-element-type-background){background-image:url("${up}e0771625.png");background-size:cover;}`;
  const plain = pick(html, base);
  assert.ok(plain.decision !== "auto" || plain.confidence < 0.8, "without the stylesheet nothing is certain");
  assert.equal(heroNeedsStyles(plain), true);
  const styled = pick(html, base, { backgrounds: parseElementorBackgrounds(css, html) });
  assert.equal(styled.pick.url, up + "e0771625.png"); assert.ok(styled.confidence >= 0.8);
  const set = pick(`<title>Jus Beetroot</title><div><img alt="Jus Beetroot intro" src="${up}intro.png"><img alt="Set Meriah Jus Beetroot" src="${up}set.png"></div>`, "https://jus.kedaisini.com/");
  assert.ok(!set.pick || !/set\.png$/.test(set.pick.url), "a package poster is not the hero");
});
test("hero selection: an expired-domain page is a website failure, and older wrong images are reassessed once", () => {
  assert.equal(parkedPage("<title>Your domain is expired</title><img src='man-behind-desk.png'>"), true);
  assert.equal(parkedPage("<title>Expired Smell Remover Spray</title>"), false, "a product title is not a parked page");
  const wrong = { state: "available", key: "k", slot: "hero-background.jpg", method: "auto:builder-hero-slot", confidence: 0.95, logic: 3, website_url: "https://a.kedaisini.com/", assessed_at: new Date().toISOString() };
  assert.equal(heroKnownWrong(wrong), true); assert.equal(heroDue(wrong, wrong.website_url, Date.now(), {}), true);
  assert.equal(heroDue(Object.assign({}, wrong, { logic: HERO_LOGIC, slot: "hero.jpg" }), wrong.website_url, Date.now(), {}), false, "already reassessed");
  assert.equal(heroDue(Object.assign({}, wrong, { manual: true, method: "admin-upload" }), wrong.website_url, Date.now(), {}), false, "a manual choice is protected");
});

/* ------------------------------------------------ messaging */
test("messaging: real router and roles — admin, marketer and website team work; outsiders get exact statuses, never 500", async () => {
  offset = 0; const h = await harness(); await h.cron();
  for (const [who, groups] of [[ADMIN, ["g-all", "g-marketers", "g-website"]], [HELMI, ["g-all", "g-marketers"]], [ARISHA, ["g-all", "g-website"]]]) {
    const r = await api(h, M + "summary?full=1", who); assert.equal(r.status, 200, who + " " + r.text); assert.deepEqual(r.body.me.groups, groups);
    assert.ok(!/@plnt\.test/.test(r.text), "emails are not disclosed");
  }
  assert.equal((await api(h, M + "summary", null)).status, 401);
  assert.equal((await api(h, M + "summary", "stranger@evil.test")).status, 403);
  const aina = await api(h, M + "summary", AINA); assert.equal(aina.status, 403); assert.equal(aina.body.code, "MESSAGING_NOT_ACTIVATED");
  assert.equal((await api(h, M + "accounts", HELMI)).status, 403, "account mapping is administrator only");
  assert.equal((await api(h, M + "nothing", ADMIN)).status, 404);
  const bad = await h.call(M + "send", { method: "POST", headers: Object.assign({}, authHeaders(HELMI), { "Content-Type": "application/json", Origin: "https://evil.test" }), body: "{}" });
  assert.equal(bad.status, 403, "cross-site writes are rejected");
  const dir = (await summary(h, HELMI)).directory; assert.equal(dir.filter((p) => p.group !== "admin").length, 9); assert.equal(dir.find((p) => p.name === "Akhmal").activated, false, "a directory employee without an account is shown as not activated");
  assert.ok(dir.some((p) => p.name === "Adam Iskandar") && dir.some((p) => p.name === "Arisha"));
});
test("messaging: groups and direct messages persist, unread counts follow, and private content never leaks", async () => {
  const h = await harness(); await h.cron();
  const first = await send(h, HELMI, "g-marketers", "Rahsia marketer 991"); assert.equal(first.status, 201, first.text);
  assert.equal(first.body.message.name, "Helmi");
  const qi = await summary(h, QI); assert.equal(conv(qi, "g-marketers").unread, 1); assert.equal(conv(qi, "g-marketers").last.text, "Rahsia marketer 991");
  assert.equal(conv(await summary(h, HELMI), "g-marketers").unread, 0, "own messages are not unread");
  // 2.6.2: the administrator is a member of every official group by requirement, so the outsiders here are both website accounts.
  assert.equal(conv(await summary(h, ADMIN), "g-marketers").last.text, "Rahsia marketer 991");
  for (const who of [ARISHA, HASNUL]) {
    const s = await api(h, M + "summary?full=1", who); assert.ok(!/Rahsia|991/.test(s.text), who + " must not see the preview"); assert.equal(conv(s.body, "g-marketers"), undefined);
    const hist = await api(h, M + "history?c=g-marketers", who); assert.equal(hist.status, 403); assert.ok(!/Rahsia/.test(hist.text));
    assert.equal((await send(h, who, "g-marketers", "x")).status, 403); assert.equal((await api(h, M + "read", who, { conversation: "g-marketers", id: first.body.message.id })).status, 403);
    assert.equal((await api(h, M + "delete", who, { conversation: "g-marketers", id: first.body.message.id })).status, 403);
  }
  const arisha = (await summary(h, HELMI)).directory.find((p) => p.name === "Arisha").account;
  const dm = await api(h, M + "send", HELMI, { requestId: rid(), to: arisha, text: "Hanya kita berdua" }); assert.equal(dm.status, 201, dm.text);
  const id = dm.body.conversation; assert.match(id, /^d-/);
  assert.equal(conv(await summary(h, ARISHA), id).last.text, "Hanya kita berdua");
  for (const who of [ADMIN, QI, HASNUL]) { const r = await api(h, M + "history?c=" + id, who); assert.equal(r.status, 404); assert.ok(!/berdua/.test((await api(h, M + "summary?full=1", who)).text), who + " sees nothing of the direct chat"); }
  await api(h, M + "send", ARISHA, { requestId: rid(), conversation: id, text: "Baik", replyTo: dm.body.message.id });
  const hist = (await api(h, M + "history?c=" + id, HELMI)).body; assert.deepEqual(hist.messages.map((m) => m.text), ["Hanya kita berdua", "Baik"]); assert.equal(hist.messages[1].replyTo.text, "Hanya kita berdua");
  assert.equal((await api(h, M + "read", HELMI, { conversation: id, id: hist.messages[1].id })).body.unread, 0); assert.equal(conv(await summary(h, HELMI), id).unread, 0);
  const puts = h.bucket.ops.put; await summary(h, HELMI); await api(h, M + "history?c=" + id, HELMI); await api(h, M + "read", HELMI, { conversation: id, id: hist.messages[1].id }); assert.equal(h.bucket.ops.put, puts, "polling writes nothing");
  assert.equal((await api(h, M + "history?c=" + id + "&rev=" + hist.rev, HELMI)).body.unchanged, true);
  const forged = await api(h, M + "send", QI, { requestId: rid(), conversation: "g-all", text: "hai", from: "u-forged", name: "Helmi", mine: true }); assert.equal(forged.body.message.name, "Qi Saidi", "the sender always comes from the session");
  assert.equal((await api(h, M + "send", QI, { requestId: rid(), conversation: "g-all", text: "x", replyTo: dm.body.message.id })).status, 404, "a message of another conversation cannot be quoted");
  assert.equal((await api(h, M + "delete", QI, { conversation: "g-marketers", id: first.body.message.id })).status, 403, "only the sender deletes");
  assert.equal((await api(h, M + "delete", HELMI, { conversation: "g-marketers", id: first.body.message.id })).status, 200);
  assert.ok(!/Rahsia/.test((await api(h, M + "summary", QI)).text + (await api(h, M + "history?c=g-marketers", QI)).text), "a deleted message disappears from previews too");
  const pub = await publicWorker.fetch(new Request("https://public.test/api/fh/private/messages/summary"), { FLIPHUB_ASSETS: h.bucket, ASSETS: { fetch: async () => new Response("no", { status: 404 }) } }, {});
  assert.ok(pub.status >= 400, "the customer Worker has no messaging route");
});
test("messaging: access follows the CURRENT allowlist and mapping", async () => {
  const h = await harness(); await h.cron();
  await send(h, HASNUL, "g-website", "Nota pasukan web"); assert.equal((await api(h, M + "history?c=g-website", ARISHA)).status, 200);
  const acc = (await api(h, M + "accounts", ADMIN)).body, admin = acc.accounts.find((a) => a.email === ADMIN), aina = acc.accounts.find((a) => a.email === AINA);
  assert.equal((await api(h, M + "accounts", ADMIN, { id: aina.id, employee: "m:zulalif" }, "PUT")).status, 409, "a website account cannot be linked to a marketer");
  assert.equal((await api(h, M + "accounts", ADMIN, { id: aina.id, employee: "t:arisha" }, "PUT")).body.code, "EMPLOYEE_ALREADY_LINKED");
  assert.equal((await api(h, M + "accounts", ADMIN, { id: "u-" + "0".repeat(20), employee: "t:farah" }, "PUT")).status, 404, "unknown accounts cannot be created here");
  assert.equal((await api(h, M + "accounts", ADMIN, { id: admin.id, employee: "t:adamiskandar" }, "PUT")).status, 200);
  assert.deepEqual((await summary(h, ADMIN)).me.groups, ["g-all", "g-marketers", "g-website"]); assert.equal((await summary(h, ADMIN)).me.name, "Adam Iskandar");
  await api(h, M + "accounts", ADMIN, { id: admin.id, employee: null }, "PUT");
  assert.equal((await api(h, M + "history?c=g-website", ADMIN)).status, 200, "2.6.2: the administrator's group access does not depend on an employee link");
  // The rule itself (a link grants the group, unlinking removes it at once) is checked on an employee account.
  assert.equal((await api(h, M + "accounts", ADMIN, { id: aina.id, employee: "t:farah" }, "PUT")).status, 200); assert.equal((await api(h, M + "history?c=g-website", AINA)).status, 200);
  await api(h, M + "accounts", ADMIN, { id: aina.id, employee: null }, "PUT");
  assert.equal((await api(h, M + "history?c=g-website", AINA)).status, 403, "unlinking removes the group at once");
  const left = Object.assign({}, ROLES); delete left[ARISHA]; h.env.FLIPHUB_EMPLOYEE_ROLES = JSON.stringify(left);
  assert.equal((await api(h, M + "history?c=g-website", ARISHA)).status, 403, "a removed account loses access immediately");
  assert.ok(!(await summary(h, HASNUL)).directory.find((p) => p.name === "Arisha").activated);
});
test("messaging: concurrent sends from separate Worker instances lose nothing and duplicate nothing", async () => {
  const bucket = new MockR2(), a = await harness({ bucket }), b = await harness({ bucket }); await a.cron();
  const jobs = []; for (let i = 0; i < 24; i += 1) jobs.push(send(i % 2 ? a : b, i % 3 ? HELMI : QI, "g-all", "serentak " + i));
  const out = await Promise.all(jobs); assert.ok(out.every((r) => r.status === 201), JSON.stringify(out.map((r) => r.status)));
  const page = (await api(a, M + "history?c=g-all&verify=1", ADMIN)).body; assert.equal(new Set(page.messages.map((m) => m.text)).size, 24);
  assert.equal(conv(await summary(b, ADMIN), "g-all").unread, 24, "the summary is complete after opening the conversation");
  const same = rid(), body = { requestId: same, conversation: "g-all", text: "sekali sahaja" };
  const twice = await Promise.all([a, b, a, b].map((h) => api(h, M + "send", HELMI, body))); assert.ok(twice.every((r) => r.status === 200 || r.status === 201)); assert.equal(new Set(twice.map((r) => r.body.message.id)).size, 1);
  assert.equal((await api(b, M + "history?c=g-all&verify=1", QI)).body.messages.filter((m) => m.text === "sekali sahaja").length, 1);
  assert.equal((await api(a, M + "send", HELMI, Object.assign({}, body, { text: "lain" }))).body.code, "REQUEST_ID_REUSED");
  assert.equal((await api(a, M + "send", HELMI, { conversation: "g-all", text: "tanpa id" })).body.code, "REQUEST_ID_REQUIRED");
});
test("messaging: an uncertain send is completed by its retry, and a lost summary repairs itself", async () => {
  const h = await harness(); await h.cron(); const realPut = h.bucket.put.bind(h.bucket);
  let mode = "lost-answer"; h.bucket.put = async (key, v, o) => { if (mode === "lost-answer" && /\/m\//.test(key)) { await realPut(key, v, o); mode = ""; throw new Error("connection lost after the write"); } if (mode === "no-head" && /head\.json$/.test(key)) throw new Error("busy"); return realPut(key, v, o); };
  const body = { requestId: rid(), conversation: "g-marketers", text: "sampai atau tidak?" };
  const first = await api(h, M + "send", HELMI, body); assert.equal(first.status, 503); assert.equal(first.body.code, "SEND_UNCERTAIN");
  const retry = await api(h, M + "send", HELMI, body); assert.equal(retry.status, 200); assert.equal(retry.body.duplicate, true);
  mode = "no-head"; const late = await send(h, HELMI, "g-marketers", "ringkasan hilang"); assert.equal(late.status, 201); assert.equal(late.body.summaryDelayed, true); mode = "";
  const hist = (await api(h, M + "history?c=g-marketers", QI)).body; assert.deepEqual(hist.messages.map((m) => m.text), ["sampai atau tidak?", "ringkasan hilang"]);
  assert.equal(conv(await summary(h, QI), "g-marketers").unread, 2);
});
test("messaging: long histories are paged, input is cleaned, shared tasks obey the viewer's own permission", async () => {
  const h = await harness({ count: 120 }); for (let i = 0; i < 3; i += 1) await h.cron();
  for (let i = 0; i < 65; i += 1) { offset += 1500; const r = await send(h, i % 2 ? HELMI : QI, "g-marketers", "m" + i); assert.equal(r.status, 201, r.text); }
  let page = (await api(h, M + "history?c=g-marketers", HELMI)).body; const all = page.messages.map((m) => m.text); assert.equal(all.length, 30); assert.equal(all[29], "m64");
  while (page.cursor) { page = (await api(h, M + "history?c=g-marketers&verify=1&cursor=" + encodeURIComponent(page.cursor), HELMI)).body; all.unshift(...page.messages.map((m) => m.text)); }
  assert.deepEqual(all, Array.from({ length: 65 }, (_, i) => "m" + i));
  assert.equal((await send(h, HELMI, "g-all", "x".repeat(2001))).status, 413); assert.equal((await send(h, HELMI, "g-all", " \u200b ")).body.code, "MESSAGE_EMPTY");
  const own = h.clickup.tasks.find((t) => (t.assignees || []).some((x) => String(x.id) === "294686500") && !(t.assignees || []).some((x) => String(x.id) === "101408963"));
  const shared = await api(h, M + "send", HELMI, { requestId: rid(), conversation: "g-marketers", text: "", task: { id: own.id, market: "MY" } }); assert.equal(shared.status, 201, shared.text); assert.equal(shared.body.message.task.name, own.name);
  assert.ok(!/product_cost|remarks|description|password/i.test(shared.text), "only card fields are returned");
  const seen = (await api(h, M + "history?c=g-marketers", QI)).body.messages.slice(-1)[0]; assert.deepEqual(seen.task, { restricted: true }, "another marketer does not learn the product from the card");
  assert.equal((await api(h, M + "send", QI, { requestId: rid(), conversation: "g-marketers", text: "", task: { id: own.id } })).status, 404, "a task cannot be shared by someone who may not read it");
});

/* ------------------------------------------------ ClickUp writes */
const CREATE = "/api/fh/private/task/create", W = { CLICKUP_WRITE_ENABLED: "1" };
test("create task: a request ID is mandatory and separate Worker instances create exactly one task", async () => {
  const bucket = new MockR2(), a = await harness({ bucket, env: W }); await a.cron();
  const none = await api(a, CREATE, ADMIN, { changes: { name: "Tanpa ID" } }); assert.equal(none.status, 400); assert.equal(none.body.code, "REQUEST_ID_REQUIRED");
  await bucket.delete("state/write-idempotency.json");                       // the very first reservation document ever written
  const b = await createHarness({ worker: WORKER, frontend: FRONTEND, bucket, clickup: a.clickup, env: Object.assign({ FLIPHUB_PLAN: "paid", FLIPHUB_EMPLOYEE_ROLES: JSON.stringify(ROLES) }, W) });
  const before = a.clickup.tasks.length, body = { requestId: "two-isolates-0001", changes: { name: "Satu sahaja" } };
  const res = await Promise.all([api(a, CREATE, ADMIN, body), api(b, CREATE, ADMIN, body), api(a, CREATE, ADMIN, body), api(b, CREATE, ADMIN, body)]);
  assert.equal(a.clickup.tasks.length - before, 1, JSON.stringify(res.map((r) => [r.status, r.body && r.body.code]))); assert.ok(res.some((r) => r.status === 201)); assert.ok(res.every((r) => r.status === 201 || r.status === 409));
});
test("create task: the new task opens immediately and its links are queued; an upstream 5xx is never retried into a second task", async () => {
  const h = await harness({ env: W }); await h.cron();
  const r = await api(h, CREATE, ADMIN, { requestId: "open-at-once-01", changes: { name: "Produk Baharu Segera", my_link: "https://produkbaharu.kedaisini.com/" } }); assert.equal(r.status, 201, r.text);
  const d = await api(h, "/api/fh/private/task?id=" + r.body.taskId, ADMIN); assert.equal(d.status, 200, "readable before the next background run"); assert.equal(d.body.task.name, "Produk Baharu Segera");
  assert.ok((J(h, "state/priority.json").repair || []).some((x) => x.key === r.body.taskId + "::MY"), "hero and HTTPS work is queued");
  await h.settle(); await h.cron(); const view = J(h, "snapshot/views/admin.json"); assert.ok(view.tasks.some((t) => t.id === r.body.taskId), "and it reaches the Tasks list");
  assert.ok(!Array.isArray(J(h, "snapshot/meta.json").recent), "saving no longer corrupts the list of recently seen tasks");
  const realFetch = globalThis.fetch, count = h.clickup.tasks.length; let hits = 0;
  globalThis.fetch = async (u, o) => { const url = String(u && u.url || u), m = String((o && o.method) || (u && u.method) || "GET").toUpperCase(); if (m === "POST" && /\/list\/\d+\/task$/.test(url)) { hits += 1; await realFetch(u, o); return new Response("{}", { status: 502 }); } return realFetch(u, o); };
  try {
    const body = { requestId: "upstream-error-01", changes: { name: "Tidak Pasti" } };
    assert.equal((await api(h, CREATE, ADMIN, body)).status, 502);
    const again = await api(h, CREATE, ADMIN, body); assert.equal(again.status, 409); assert.equal(again.body.code, "CREATE_UNCERTAIN");
  } finally { globalThis.fetch = realFetch; }
  assert.equal(hits, 1); assert.equal(h.clickup.tasks.length, count + 1, "ClickUp holds one task, not two");
});

test("edit scope: products added from another list are editable; tasks outside the configured list are still refused", async () => {
  const h = await harness({ count: 60, env: W }); await h.cron();
  const other = h.clickup.tasks.find((t) => String(t.list && t.list.id) !== String(h.env.CLICKUP_LIST_ID)); assert.ok(other, "the fixture contains Tasks in Multiple Lists");
  const share = h.clickup.tasks.filter((t) => String(t.list && t.list.id) !== String(h.env.CLICKUP_LIST_ID)).length / h.clickup.tasks.length; assert.ok(share > 0.5, "as on the real list, most tasks have another home list: " + share);
  const ok = await api(h, "/api/fh/private/task/update", ADMIN, { taskId: other.id, changes: { remarks: "Boleh diedit" } }); assert.equal(ok.status, 200, ok.text); assert.ok(JSON.stringify(other.custom_fields).includes("Boleh diedit"));
  assert.equal((await api(h, "/api/fh/private/task?id=" + other.id, ADMIN)).body.task.remarks, "Boleh diedit", "the saved value is readable at once");
  const outside = JSON.parse(JSON.stringify(other)); outside.id = "zz9outside"; h.clickup.tasks.push(outside);
  const no = await api(h, "/api/fh/private/task/update", ADMIN, { taskId: outside.id, changes: { remarks: "tidak" } }); assert.equal(no.status, 403); assert.equal(no.body.code, "OUT_OF_LIST"); assert.ok(!JSON.stringify(outside.custom_fields).includes("tidak"));
  outside.locations = [{ id: String(h.env.CLICKUP_LIST_ID), name: "Produk" }];
  assert.equal((await api(h, "/api/fh/private/task/update", ADMIN, { taskId: outside.id, changes: { remarks: "kini dalam list" } })).status, 200, "ClickUp's own locations are honoured");
});

/* ------------------------------------------------ reporting and release integrity */
test("hero coverage: usable, missing, published and running are separate, consistent numbers", async () => {
  const h = await harness({ count: 140, env: { PUBLIC_AUTO_PUBLISH: "1", HERO_BATCH: "40", VERIFY_BATCH: "200" } }); for (let i = 0; i < 6; i += 1) { await h.cron(); offset += 5 * 60000; }
  const c = (await api(h, "/api/fh/private/hero/coverage", ADMIN)).body.coverage, pub = J(h, "public/catalogue.json").products;
  assert.equal(c.usable + c.missing, c.products); assert.equal(c.published, pub.length); assert.equal(c.publishedWithImage, pub.filter((p) => p.image).length); assert.equal(Object.values(c.reasons).reduce((x, y) => x + y, 0), c.missing, "every missing product has a reason");
  assert.ok(c.running >= c.published); assert.ok(c.queue.nextRunAt); assert.equal((await api(h, "/api/fh/private/hero/coverage", HELMI)).status, 403);
});
test("release: both Workers export only what the Workers runtime accepts (a constant stops them from starting in wrangler dev)", async () => {
  for (const file of ["worker.js", "public-worker.js"]) for (const [name, value] of Object.entries(await import("../integration/" + file))) assert.equal(typeof value, name === "default" ? "object" : "function", file + " exports " + name);
});
test("release: every page loads one asset version, and the private messaging page and script require sign-in", async () => {
  const version = fs.readFileSync(WORKER, "utf8").match(/const VERSION = "([^"]+)"/)[1];
  for (const dir of ["../frontend/", "../public-portal/"]) for (const f of fs.readdirSync(new URL(dir, import.meta.url)).filter((x) => x.endsWith(".html"))) {
    const html = fs.readFileSync(new URL(dir + f, import.meta.url), "utf8");
    for (const m of html.matchAll(/(?:src|href)="\/?(assets\/[^"]+\.(?:js|css))(\?v=([^"]+))?"/g)) assert.equal(m[3], version, f + " loads " + m[1] + " without the release version");
  }
  const h = await harness(); assert.equal((await h.call("/messages.html")).status, 401); assert.equal((await h.call("/assets/js/messages.js?v=" + version)).status, 401); assert.equal((await h.call("/messages.html", { headers: authHeaders(HELMI) })).status, 200);
  const cfg = fs.readFileSync(new URL("../frontend/assets/js/config.js", import.meta.url), "utf8"); for (const s of ["dashboard", "workspace-extra", "insights", "editor", "messages", "shell"]) assert.ok(cfg.includes(`assets/js/${s}.js?v=${version}`), "entering through / also loads " + s);
});
