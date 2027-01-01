// PLNT FlipHub 2.5.0 (corrected release) — hero pipeline regression suite.
// Extraction accuracy on realistic landing-page markup, concurrent-write safety of the hero index, URL-change
// carry-over rules and the resumable bulk recovery. Everything runs against local mocks; nothing touches production.
import test from "node:test";
import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import { createHarness, authHeaders } from "./server.mjs";
import { MockClickUp } from "./mocks.mjs";
import { MockR2 } from "./mock-r2.mjs";
import { extractHeroCandidates, chooseHero, commitIndex, heroStaleWrite, heroUsableFor, heroDue, heroCarryOk, decodeH } from "../integration/worker.js";
import { KEYS } from "../integration/shared.js";

const WORKER = new URL("../integration/worker.js", import.meta.url).pathname;
const FRONTEND = new URL("../frontend", import.meta.url).pathname;
const ADMIN = "admin@plnt.test";
const ORIGIN = { "Content-Type": "application/json", Origin: "https://fliphub.test" };
const BASE = "https://shop.kedaisini.com/";
const PAD = "<p>Lorem ipsum dolor sit amet</p>".repeat(3);

/* ================= 1. HERO EXTRACTION ACCURACY ================= */
function pick(html, base) {
  const candidates = extractHeroCandidates(html, base || BASE, {});
  return { candidates, choice: chooseHero(candidates) };
}
const tail = (p) => (p ? p.pick.url.split("/").pop() : null);

test("hero extraction: the opening product artwork wins over logo, testimonials, pricing poster and footer badges", () => {
  const { choice, candidates } = pick(`<html><body>
    <header><a href="/"><img src="/wp-content/uploads/2026/01/plnt-logo.png" width="180" height="60" alt="PLNT logo"></a></header>
    <section class="hero elementor-section"><h1>Serum Glow</h1><img src="/wp-content/uploads/2026/05/serum-glow-hero.jpg" width="1080" height="1080" alt="Serum Glow"></section>${PAD}
    <section class="testimonials"><img src="/wp-content/uploads/2026/05/testimonial-1.jpg" width="800" height="800"><img src="/wp-content/uploads/2026/05/testimonial-2.jpg" width="800" height="800"></section>
    <section class="pricing"><img src="/wp-content/uploads/2026/05/set-3-botol-harga.jpg" width="1200" height="1200" alt="Set 3 botol"></section>
    <footer><img src="/wp-content/uploads/2026/05/payment-fpx-cod.png" width="400" height="60"><img src="/wp-content/uploads/2026/05/halal-logo.png" width="90" height="90"></footer></body></html>`);
  assert.equal(choice.decision, "auto");
  assert.equal(tail(choice), "serum-glow-hero.jpg");
  assert.ok(choice.confidence >= 0.7, "a clearly dominant opening hero is a confident pick");
  const urls = candidates.map((c) => c.url);
  for (const junk of ["plnt-logo.png", "testimonial-1.jpg", "testimonial-2.jpg", "payment-fpx-cod.png", "halal-logo.png"]) {
    assert.ok(!urls.some((u) => u.endsWith(junk)), junk + " is never even a candidate");
  }
  const pricing = candidates.find((c) => c.url.endsWith("set-3-botol-harga.jpg"));
  assert.ok(!pricing || pricing.score < candidates[0].score, "a later product-set pricing poster ranks below the opening hero");
});

test("hero extraction: lazy-loaded, srcset, base-href-relative and picture sources resolve to the real artwork", () => {
  const lazy = pick(`<html><body><header><img src="/wp-content/uploads/logo.png" width="150" height="50"></header>
    <section class="hero"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-lazy-src="https://cdn.luxana.app/p/main-hero.webp" width="1000" height="1000" class="lazyload"></section>${PAD}
    <section><img src="/wp-content/uploads/2026/05/review-3.jpg" width="900" height="900"></section></body></html>`);
  assert.equal(tail(lazy.choice), "main-hero.webp", "data-lazy-src is used, not the 1px placeholder");

  const relative = pick(`<html><head><base href="https://shop.kedaisini.com/wp-content/uploads/"></head><body>
    <section class="hero"><img src="2026/05/relative-hero.jpg" width="1000" height="1000"></section></body></html>`);
  assert.equal(relative.choice.pick.url, "https://shop.kedaisini.com/wp-content/uploads/2026/05/relative-hero.jpg", "relative URL resolves against <base href>");

  const srcset = pick(`<html><body><section class="hero"><picture><source srcset="/wp-content/uploads/hero-480.webp 480w, /wp-content/uploads/hero-1080.webp 1080w"><img src="/wp-content/uploads/hero-480.webp" srcset="/wp-content/uploads/hero-480.webp 480w, /wp-content/uploads/hero-1080.webp 1080w" width="480" height="480"></picture></section></body></html>`);
  assert.equal(tail(srcset.choice), "hero-1080.webp", "the largest responsive variant is chosen");

  const protoRelative = pick(`<html><body><section class="hero"><img src="//cdn.luxana.app/p/proto-hero.webp" width="1000" height="1000"></section></body></html>`);
  assert.equal(protoRelative.choice.pick.url, "https://cdn.luxana.app/p/proto-hero.webp", "protocol-relative URL becomes https");
});

test("hero extraction: Elementor and CSS background artwork is found, a decorative texture is not", () => {
  const elementor = pick(`<html><body><header><img src="/wp-content/uploads/logo.png" width="150" height="50"></header>
    <section class="elementor-section elementor-top-section" data-settings='{"background_background":"classic","background_image":{"url":"https://shop.kedaisini.com/wp-content/uploads/2026/05/hero-banner-bg.jpg","id":1}}'><div class="elementor-container"><h1>Kopi Sihat</h1></div></section>${PAD}
    <section><img src="/wp-content/uploads/2026/05/testimonial-9.jpg" width="900" height="900"></section></body></html>`);
  assert.equal(elementor.choice.decision, "auto");
  assert.equal(tail(elementor.choice), "hero-banner-bg.jpg", "Elementor data-settings background image");

  // Regression: this page used to end as "ambiguous" (no hero stored) because a later banner image tied with it.
  const inline = pick(`<html><body><section class="hero-section" style="background-image:url('/wp-content/uploads/2026/05/product-hero-main.jpg');min-height:600px"><h1>Teh Herba</h1></section>${PAD}
    <section><img src="/wp-content/uploads/2026/05/footer-banner.jpg" width="900" height="300"></section></body></html>`);
  assert.equal(inline.choice.decision, "auto", "an inline CSS background hero is decisive, not ambiguous");
  assert.equal(tail(inline.choice), "product-hero-main.jpg");
  const footerBanner = inline.candidates.find((c) => c.url.endsWith("footer-banner.jpg"));
  assert.ok(!footerBanner || footerBanner.score < 5, "a filename that names a footer placement is penalised");

  const texture = pick(`<html><body><section class="hero" style="background-image:url('/wp-content/uploads/2026/05/hero-pattern.png')"><img src="/wp-content/uploads/2026/05/real-product-poster.jpg" width="1000" height="1000"></section></body></html>`);
  assert.equal(tail(texture.choice), "real-product-poster.jpg", "a decorative pattern background never beats the product artwork");
});

test("hero extraction: a promotional poster inside the hero section is genuine; popups and pages with only junk yield nothing", () => {
  const promo = pick(`<html><body><header><img src="/wp-content/uploads/logo.png" width="150" height="50"></header>
    <section class="hero elementor-section"><img src="/wp-content/uploads/2026/05/set-promo-jimat-hero.jpg" width="1080" height="1350" alt="Promosi set jimat"></section>${PAD}</body></html>`);
  assert.equal(promo.choice.decision, "auto", "an offer poster in the main hero is not rejected by filename alone");
  assert.equal(tail(promo.choice), "set-promo-jimat-hero.jpg");

  const popup = pick(`<html><body><div class="popup-modal elementor-popup-modal"><img src="/wp-content/uploads/2026/05/popup-promo-banner.jpg" width="900" height="900"></div>
    <section class="hero"><img src="/wp-content/uploads/2026/05/real-hero-poster.jpg" width="1000" height="1000"></section></body></html>`);
  assert.equal(tail(popup.choice), "real-hero-poster.jpg", "a promotional popup is never the hero");

  const junk = pick(`<html><body><header><img src="/wp-content/uploads/logo.png" width="150" height="50"></header>
    <section class="testimonials"><img src="/wp-content/uploads/testimonial-1.jpg" width="800" height="800"></section>
    <footer><img src="/wp-content/uploads/payment-visa.png" width="300" height="50"><img src="/wp-content/uploads/2026/whatsapp-button.png" width="60" height="60"></footer></body></html>`);
  assert.equal(junk.choice.decision, "none", "no genuine artwork means no pick, never a wrong one");
});

/* ================= 2. HERO INDEX: CONCURRENT WRITE SAFETY ================= */
const T0 = Date.parse("2026-12-01T00:00:00Z");
const iso = (ms) => new Date(ms).toISOString();
const K = "T100::MY";
function entry(name, at, extra) {
  return Object.assign({
    state: "available", key: "products/kedaisini.com/shop/MY/" + name, format: "png", hash: "hash-" + name,
    source_url: "https://cdn.luxana.app/" + name, website_url: BASE, updated_at: iso(at), checked_at: iso(at), method: "auto:dominant-hero"
  }, extra || {});
}
async function seeded(first) {
  const bucket = new MockR2();
  await commitIndex(bucket, KEYS.heroIndex, { [K]: first }, {}, null);
  return bucket;
}
async function stored(bucket) {
  const raw = JSON.parse(bucket.textOf(KEYS.heroIndex)).entries[K];
  return raw ? decodeH(raw, K) : null;
}

test("hero index: an automatic result computed before a manual selection never overwrites that manual choice", async () => {
  const snapshot = entry("auto-0.png", T0);
  const bucket = await seeded(snapshot);
  // while the automatic import is still fetching, the administrator picks a hero
  await commitIndex(bucket, KEYS.heroIndex, { [K]: entry("manual.png", T0 + 60000, { manual: true, method: "admin-select" }) }, {}, null);
  const skipped = [];
  const mem = await commitIndex(bucket, KEYS.heroIndex, { [K]: entry("auto-late.png", T0 + 120000) }, {}, null, { [K]: snapshot }, (k) => skipped.push(k));
  assert.deepEqual(skipped, [K], "the stale automatic write is discarded");
  assert.match(mem.entries[K].key, /manual\.png$/, "the manual choice is what the index still holds");
  assert.ok(mem.entries[K].manual || /^admin-/.test(mem.entries[K].method || ""), "and it is still marked manual");
});

test("hero index: out-of-order completion keeps the newer image; an in-order newer image is applied", async () => {
  const snapshot = entry("auto-0.png", T0);
  // Two imports of the same product read the same snapshot. The NEWER one finishes first.
  let bucket = await seeded(snapshot);
  await commitIndex(bucket, KEYS.heroIndex, { [K]: entry("newer.png", T0 + 300000) }, {}, null, { [K]: snapshot });
  const skipped = [];
  await commitIndex(bucket, KEYS.heroIndex, { [K]: entry("older.png", T0 + 60000) }, {}, null, { [K]: snapshot }, (k) => skipped.push(k));
  assert.deepEqual(skipped, [K], "the older finisher is discarded");
  assert.match((await stored(bucket)).key, /newer\.png$/);
  // The OLDER one finishes first and the newer one second: both are legitimate, the newer replaces the older.
  bucket = await seeded(snapshot);
  await commitIndex(bucket, KEYS.heroIndex, { [K]: entry("older.png", T0 + 60000) }, {}, null, { [K]: snapshot });
  const skipped2 = [];
  await commitIndex(bucket, KEYS.heroIndex, { [K]: entry("newer.png", T0 + 300000) }, {}, null, { [K]: snapshot }, (k) => skipped2.push(k));
  assert.deepEqual(skipped2, [], "a genuinely newer image is applied");
  assert.match((await stored(bucket)).key, /newer\.png$/);
});

test("hero index: a failure computed from older data never replaces a valid hero stored in the meantime", async () => {
  const snapshot = entry("auto-0.png", T0);
  const bucket = await seeded(snapshot);
  await commitIndex(bucket, KEYS.heroIndex, { [K]: entry("valid-now.png", T0 + 60000) }, {}, null);
  const skipped = [];
  await commitIndex(bucket, KEYS.heroIndex, { [K]: { state: "pending", reason: "IMPORT_FAILED", attempts: 1, website_url: BASE, checked_at: iso(T0 + 90000) } }, {}, null, { [K]: snapshot }, (k) => skipped.push(k));
  assert.deepEqual(skipped, [K]);
  const now = await stored(bucket);
  assert.equal(now.state, "available");
  assert.match(now.key, /valid-now\.png$/);
});

test("hero index: unchanged entries, first writes and unguarded (administrator) writes are applied normally", async () => {
  const snapshot = entry("auto-0.png", T0);
  const bucket = await seeded(snapshot);
  const skipped = [];
  await commitIndex(bucket, KEYS.heroIndex, { [K]: entry("auto-1.png", T0 + 60000) }, {}, null, { [K]: snapshot }, (k) => skipped.push(k));
  assert.deepEqual(skipped, [], "nothing changed since the read: the automatic result is applied");
  assert.match((await stored(bucket)).key, /auto-1\.png$/);
  await commitIndex(bucket, KEYS.heroIndex, { "T200::SG": entry("first.png", T0) }, {}, null, { "T200::SG": null }, (k) => skipped.push(k));
  assert.deepEqual(skipped, [], "a brand-new product entry is written");
  await commitIndex(bucket, KEYS.heroIndex, { [K]: entry("admin.png", T0 + 120000, { manual: true, method: "admin-upload" }) }, {}, null);
  assert.match((await stored(bucket)).key, /admin\.png$/, "an administrator write is never blocked");
  assert.equal(heroStaleWrite(null, null, entry("x.png", T0), K), false);
});

test("hero carry-over: a valid hero survives a URL change for the same task, bounded in time, with its own backoff", () => {
  const NOW = Date.now();   // the carry window is measured against the real clock
  const carried = entry("carried.png", NOW - 2 * 86400000, { website_url: "https://old.kedaisini.com/", last_known_good: true });
  assert.equal(heroUsableFor(carried, "https://new.kedaisini.com/"), true, "the preserved hero is still usable while the new URL is revalidated");
  assert.equal(heroUsableFor(entry("same.png", NOW), BASE), true, "same website: always usable");
  assert.equal(heroUsableFor(entry("plain.png", NOW, { website_url: "https://old.kedaisini.com/" }), "https://new.kedaisini.com/"), false, "an entry that was never marked carried is not reused for a different website");
  assert.equal(heroUsableFor({ state: "unavailable", key: null }, BASE), false);
  assert.equal(heroCarryOk(carried, NOW), true);
  assert.equal(heroCarryOk(carried, NOW + 20 * 86400000), false, "an outdated image is never served indefinitely");
  assert.equal(heroUsableFor(entry("stale.png", NOW - 30 * 86400000, { website_url: "https://old.kedaisini.com/", last_known_good: true }), "https://new.kedaisini.com/"), false, "past the bound the old image is dropped");

  const retrying = Object.assign({}, carried, { next_attempt_at: iso(NOW + 3600000) });
  assert.equal(heroDue(retrying, "https://new.kedaisini.com/", NOW, {}), false, "a failing new URL waits for its persisted backoff instead of retrying every tick");
  assert.equal(heroDue(Object.assign({}, carried, { next_attempt_at: iso(NOW - 1000) }), "https://new.kedaisini.com/", NOW, {}), true, "and is retried when the backoff expires");
  assert.equal(heroDue(carried, "https://new.kedaisini.com/", NOW, {}), true, "a freshly changed URL is retried immediately");
});

/* ================= 3. RESUMABLE BULK RECOVERY ================= */
async function api(h, path, init = {}) {
  const res = await h.call(path, Object.assign({}, init, { headers: Object.assign({}, authHeaders(ADMIN), init.headers || {}) }));
  const text = await res.text(); let body = null; try { body = JSON.parse(text); } catch {}
  return { status: res.status, body, text };
}

test("bulk recovery: repeated passes advance through the whole catalogue instead of re-queuing the first group", async () => {
  const h = await createHarness({ worker: WORKER, frontend: FRONTEND, bucket: new MockR2(), clickup: new MockClickUp({ count: 120, rateLimitPerMinute: 3000 }), env: { FLIPHUB_PLAN: "paid", HERO_BATCH: "0", VERIFY_BATCH: "0" } });
  await h.cron(); await h.settle(); await h.cron(); await h.settle();
  const queued = new Set();
  let last = null, calls = 0;
  for (; calls < 60; calls += 1) {
    const r = await api(h, "/api/fh/private/hero/recover", { method: "POST", headers: ORIGIN, body: JSON.stringify({ mode: "missing_and_failed", limit: 10 }) });
    assert.equal(r.status, 202, r.text);
    await h.settle();
    for (const it of r.body.items) { assert.ok(!queued.has(it.key), "already-queued item is not queued twice: " + it.key); queued.add(it.key); }
    last = r.body;
    assert.ok(r.body.newlyQueued <= 10, "bounded per call");
    assert.equal(r.body.queued, r.body.items.length, "legacy field kept");
    if (r.body.complete) break;
  }
  assert.ok(last && last.complete, "the pass eventually reports completion, after " + calls + " calls");
  assert.ok(calls >= 1, "a catalogue larger than one batch needs several calls");
  assert.ok(queued.size > 10, "progress went beyond the first group: " + queued.size + " queued in total");
  assert.equal(last.remaining, 0);
  assert.ok(typeof last.nextScheduledRun === "string" && last.nextScheduledRun.length > 10, "the next scheduled execution is reported");
  // A fresh pass finds everything already queued and queues nothing new.
  const again = await api(h, "/api/fh/private/hero/recover", { method: "POST", headers: ORIGIN, body: JSON.stringify({ mode: "missing_and_failed", limit: 50, restart: true }) });
  assert.equal(again.status, 202);
  assert.equal(again.body.newlyQueued, 0, "nothing is queued twice");
  assert.ok(again.body.alreadyQueued > 0, "already-queued records are counted and reported");
});

test("bulk recovery: only the administrator can start it", async () => {
  const h = await createHarness({ worker: WORKER, frontend: FRONTEND, bucket: new MockR2(), clickup: new MockClickUp({ count: 40, rateLimitPerMinute: 3000 }), env: { FLIPHUB_PLAN: "paid", HERO_BATCH: "0", VERIFY_BATCH: "0" } });
  await h.cron(); await h.settle();
  const res = await h.call("/api/fh/private/hero/recover", { method: "POST", headers: Object.assign({}, authHeaders("aina@plnt.test"), ORIGIN), body: JSON.stringify({ mode: "missing_and_failed", limit: 5 }) });
  assert.equal(res.status, 403);
  const anon = await h.call("/api/fh/private/hero/recover", { method: "POST", headers: ORIGIN, body: "{}" });
  assert.equal(anon.status, 401);
});

/* ================= 4. PUBLIC PORTAL IMAGE RECOVERY (executed in a VM, no source-string checks) ================= */
async function loadPortal() {
  const listeners = {}, images = [], timers = [];
  let clock = 1000000;
  class FakeImage { constructor() { images.push(this); } }
  class FakeDate extends Date { static now() { return clock; } }
  const doc = { documentElement: { lang: "en" }, visibilityState: "visible", getElementById() { return null; }, querySelectorAll() { return []; }, addEventListener(k, fn) { listeners[k] = fn; }, createElement() { return { innerHTML: "", firstChild: { tagName: "DIV" } }; } };
  const storage = { getItem: () => "en", setItem() {} };
  const ctx = {
    document: doc, localStorage: storage, Headers, URLSearchParams, URL, Image: FakeImage, Date: FakeDate,
    window: { document: doc, localStorage: storage, FLIPHUB_PUBLIC_CONFIG: { employeeUrl: "https://emp.test" }, location: { search: "", pathname: "/" }, innerWidth: 1200, addEventListener() {} },
    fetch: () => Promise.resolve({ status: 200, headers: new Headers(), json: async () => ({ products: [], enabled: true }) }),
    setTimeout() { return 1; }, clearTimeout() {}, setInterval(fn, ms) { timers.push({ fn, ms }); return timers.length; }, clearInterval() {}
  };
  vm.createContext(ctx);
  let src = fs.readFileSync(new URL("../public-portal/assets/portal.js", import.meta.url), "utf8");
  const anchor = '  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();';
  assert.equal(src.split(anchor).length - 1, 1, "portal entry anchor present");
  // Test-only seam appended to the evaluated copy, never to the shipped file.
  src = src.replace(anchor, () => "  globalThis.__portal = { retryFailedImages: retryFailedImages, schedulePreload: schedulePreload, setProducts: function (l) { products = l; }, imgState: imgState, imgFails: imgFails, t: t, esc: esc, catLabel: catLabel, setLang: function (l) { lang = l; } };\n" + anchor);
  vm.runInContext(src, ctx);
  await new Promise((r) => setImmediate(r));
  return { P: ctx.__portal, listeners, images, timers, tick(ms) { clock += ms; } };
}
const product = (pid) => ({ pid, name: "Product " + pid, image: true, iv: "v1", available: ["MY"], markets: { MY: { url: "https://" + pid + ".kedaisini.com/" } } });

test("portal images: a failed hero recovers by itself after its cooldown, even when the catalogue is unchanged (304)", async () => {
  const { P, images, tick, timers } = await loadPortal();
  assert.ok(timers.some((x) => x.ms === 20000), "a dedicated retry sweep is registered at start-up, independent of catalogue polling");
  const p1 = product("p1");
  P.setProducts([p1]);
  P.schedulePreload([p1]);
  assert.equal(images.length, 1);
  assert.equal(images[0].src, "/i/p1?v=v1", "first the manifest image route");
  images[0].onerror();
  assert.match(images[0].src, /^\/i\/p1\/hero\?t=\d+$/, "then exactly ONE explicit original-hero retry: /i/{pid}/hero with the version parameter separate");
  images[0].onerror();
  assert.equal(P.imgState["p1:v1"], "failed");
  tick(10000);
  assert.equal(P.retryFailedImages(), 0, "no retry storm while the cooldown runs");
  tick(25000);
  assert.equal(P.retryFailedImages(), 1, "the cooldown elapsed: retried although no catalogue data changed");
  assert.equal(images.length, 2);
  images[1].onload();
  assert.equal(P.imgState["p1:v1"], "loaded", "recovered");
  assert.ok(!P.imgFails["p1:v1"], "the failure counter is cleared on success");
});

test("portal images: retry backoff doubles and is bounded, so a permanently broken image never causes an endless storm", async () => {
  const { P, images, tick } = await loadPortal();
  const p2 = product("p2");
  P.setProducts([p2]);
  const failLatest = () => { const im = images[images.length - 1]; im.onerror(); im.onerror(); };
  P.schedulePreload([p2]); failLatest();
  for (let n = 1; n < 6; n += 1) {
    const wait = Math.min(30000 * Math.pow(2, n - 1), 600000);
    tick(wait - 1000);
    assert.equal(P.retryFailedImages(), 0, "still cooling after failure " + n + " (cooldown " + wait + " ms)");
    tick(2000);
    assert.equal(P.retryFailedImages(), 1, "retried once the cooldown of " + wait + " ms elapsed");
    failLatest();
  }
  assert.equal(P.imgFails["p2:v1"], 6);
  tick(3 * 3600000);
  assert.equal(P.retryFailedImages(), 0, "after six failures of one image version automatic retries stop");
  // A newly published image version has a new key and starts fresh.
  const p2b = Object.assign({}, p2, { iv: "v2" });
  P.setProducts([p2b]);
  P.schedulePreload([p2b]);
  assert.match(images[images.length - 1].src, /^\/i\/p2\?v=v2$/, "a republished image is requested immediately with its new version");
});

test("portal images: an error is not ignored just because the image loaded earlier, and stays bounded", async () => {
  const { P, listeners } = await loadPortal();
  P.imgState["p3:v1"] = "loaded";
  const attrs = { "data-img-key": "p3:v1", "data-pid": "p3", alt: "Product 3" };
  const img = { tagName: "IMG", hasAttribute(k) { return k === "data-pub-img" || Object.prototype.hasOwnProperty.call(attrs, k); }, getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; }, setAttribute(k, v) { attrs[k] = v; }, closest() { return null; }, src: "" };
  listeners.error({ target: img });
  assert.match(img.src, /\/i\/p3\/hero\?t=/, "a late failure of a previously loaded image triggers the original-route retry");
  listeners.error({ target: img });
  assert.equal(attrs["data-img-fallback-done"], "1");
  assert.equal(P.imgState["p3:v1"], "failed", "and is then recorded as failed so the sweep can recover it later");
  listeners.error({ target: img });
  assert.equal(P.imgFails["p3:v1"], 1, "further errors on the same element do not multiply the failure count");
});

test("portal dictionary: t(), esc() and catLabel() exist and every key the HTML uses translates in EN and BM", async () => {
  // Regression: the 'sekejap' commit deleted the dictionary, t(), esc() and catLabel() from portal.js, so the whole
  // public portal threw "ReferenceError: t is not defined" in a real browser and rendered nothing.
  const { P } = await loadPortal();
  assert.equal(typeof P.t, "function");
  assert.equal(P.t("viewWebsite"), "View Website");
  assert.equal(P.t("definitely-missing-key"), "definitely-missing-key", "an unknown key falls back to the key, never throws");
  assert.equal(P.esc('<b onclick="x">&'), "&lt;b onclick=&quot;x&quot;&gt;&amp;", "customer-visible text is escaped");
  const used = new Set();
  for (const f of ["index.html", "preview.html"]) {
    const html = fs.readFileSync(new URL("../public-portal/" + f, import.meta.url), "utf8");
    for (const m of html.matchAll(/data-(?:i|ph)="([A-Za-z0-9_.-]+)"/g)) used.add(m[1]);
  }
  assert.ok(used.size > 5, "the portal markup references translation keys: " + used.size);
  for (const lang of ["en", "bm"]) {
    P.setLang(lang);
    for (const key of used) assert.notEqual(P.t(key), key, "[" + lang + "] missing translation for " + key);
  }
  P.setLang("bm");
  assert.equal(P.t("viewWebsite"), "Lihat Laman Web");
  assert.equal(P.catLabel("Beauty"), "Kecantikan", "category labels follow the language when a translation exists");
  P.setLang("en");
  assert.equal(P.catLabel("Beauty"), "Beauty");
});
