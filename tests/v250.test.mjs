// PLNT FlipHub 2.5.0 comprehensive behavioural tests (node --test).
// Covers the Hero Image Test Matrix and the ClickUp Editing Test Matrix using local mocks only.
// Never contacts live ClickUp, Cloudflare, or external websites.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createHarness, authHeaders } from "./server.mjs";
import { MockClickUp, MockWeb, LIST_ID, TOKEN, expectedHeroUrl, builderImageUrl } from "./mocks.mjs";
import { MockR2 } from "./mock-r2.mjs";
import { LIVE_PAGES } from "./fixtures/live-pages.mjs";
import publicWorker from "../integration/public-worker.js";
import { extractHeroCandidates, chooseHero, updatedValueMs, detectImageFormat, saveHeroBytes } from "../integration/worker.js";

const WORKER = new URL("../integration/worker.js", import.meta.url).pathname;
const FRONTEND = new URL("../frontend", import.meta.url).pathname;
const ADMIN = "admin@plnt.test";
const ORIGIN = { Origin: "https://fliphub.test" };

async function callApi(h, path, email, init) {
  init = init || {};
  const headers = Object.assign({}, email ? authHeaders(email) : {}, init.headers || {});
  if (init.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  const res = await h.call(path, Object.assign({}, init, { headers }));
  const text = await res.text(); let body = null; try { body = text ? JSON.parse(text) : null; } catch (err) {}
  return { status: res.status, body, text, headers: res.headers };
}
async function boot(h) { await h.cron(); await h.settle(); await h.cron(); await h.settle(); }
function makeHarness(env, count = 90) {
  const clickup = new MockClickUp({ count, rateLimitPerMinute: 3000 });
  return createHarness({ worker: WORKER, frontend: FRONTEND, clickup, env: Object.assign({ FLIPHUB_PLAN: "paid", HERO_BATCH: "0", VERIFY_BATCH: "0" }, env || {}) });
}
async function adminSnapshot(h) { const r = await callApi(h, "/api/fh/private/snapshot", ADMIN); assert.equal(r.status, 200, r.text); return r.body.view.tasks; }
function seedTarget(clickup, idx = 0) {
  const inList = clickup.tasks.filter((t) => t.list && t.list.id === LIST_ID);
  const target = inList[idx];
  assert.ok(target, "mock task in configured list at index " + idx);
  target.status = { status: "RUNNING", color: "#16a34a", type: "custom", orderindex: 4 };
  clickup.setField(target, "myLink", `https://writetest${idx}.kedaisini.com`);
  clickup.setField(target, "sgLink", `https://sgwritetest${idx}.grabsini.com`);
  return target;
}
function pngBytes(width = 800, height = 800, totalBytes = 4096) {
  const b = new Uint8Array(totalBytes);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, width, false);
  dv.setUint32(20, height, false);
  return b;
}

/* ==================== HERO IMAGE TEST MATRIX ==================== */

test("hero matrix: live PLNT Luxana fixtures (all 4 observed pages) select exact real hero slot", () => {
  const env = { APPROVED_DOMAINS: "kedaisini.com,grabsini.com,ordersini.co,orderjom.com", APPROVED_IMAGE_HOSTS: "cdn.luxana.app,db.luxana.my" };
  for (const [host, fixture] of Object.entries(LIVE_PAGES)) {
    const cands = extractHeroCandidates(fixture.html, `https://${host}/`, env);
    const choice = chooseHero(cands);
    assert.equal(choice.decision, "auto", host + " auto-selected");
    assert.equal(choice.rule, "builder-hero-slot", host + " used builder-hero-slot");
    assert.ok(choice.pick.url.endsWith(fixture.hero), host + " picked exact hero: " + choice.pick.url);
    assert.ok(!cands.some((c) => /pakej|alert-set/i.test(c.url)), host + " rejected toast/package posters");
  }
});

test("hero matrix: relative URLs, <base href>, protocol-relative, lazy attrs, picture srcset, CSS/Elementor bg, OG & JSON-LD", () => {
  const env = { APPROVED_DOMAINS: "kedaisini.com,grabsini.com,ordersini.co,orderjom.com", APPROVED_IMAGE_HOSTS: "cdn.luxana.app,db.luxana.my" };
  // 1. Relative URL + <base href> + protocol-relative + lazy data-full-url + picture source
  const relHtml = '<html><head><base href="https://reltest.orderjom.com/landing/"><meta property="og:image" content="/assets/og-cover.webp"></head><body><main>' +
    '<img src="images/hero-main.jpg" data-full-url="//reltest.orderjom.com/media/hero-hi.webp" width="1200" height="1200" alt="hero produk">' +
    '<picture><source srcset="/media/pic-800.webp 800w, /media/pic-1600.webp 1600w"></picture>' +
    '</main></body></html>';
  const relCands = extractHeroCandidates(relHtml, "https://reltest.orderjom.com/", env);
  assert.ok(relCands.some((c) => c.url === "https://reltest.orderjom.com/media/hero-hi.webp"), "protocol-relative data-full-url resolved");
  assert.ok(relCands.some((c) => c.url === "https://reltest.orderjom.com/media/pic-1600.webp"), "picture source largest srcset resolved");
  assert.ok(relCands.some((c) => c.url === "https://reltest.orderjom.com/assets/og-cover.webp" && c.kind === "og"), "OG fallback candidate included");

  // 2. Elementor data-settings background + JSON-LD Product.image
  const elSettings = JSON.stringify({ background_image: { url: "https://elementor.kedaisini.com/wp-content/uploads/hero-el.webp" } }).replace(/"/g, "&quot;");
  const elHtml = `<html><body><div class="elementor-section" data-settings="${elSettings}"></div>` +
    '<script type="application/ld+json">{"@type":"Product","image":"https://elementor.kedaisini.com/wp-content/uploads/jsonld-prod.jpg"}</script></body></html>';
  const elCands = extractHeroCandidates(elHtml, "https://elementor.kedaisini.com/", env);
  assert.ok(elCands.some((c) => c.url === "https://elementor.kedaisini.com/wp-content/uploads/hero-el.webp"), "Elementor background discovered");
  assert.ok(elCands.some((c) => c.url === "https://elementor.kedaisini.com/wp-content/uploads/jsonld-prod.jpg"), "JSON-LD Product.image discovered");
});

test("hero matrix: rejects logos, placeholders, testimonials, pricing posters below boundary, and ACCEPTS valid promotional hero in hero container", () => {
  const env = { APPROVED_DOMAINS: "kedaisini.com,grabsini.com,ordersini.co,orderjom.com", APPROVED_IMAGE_HOSTS: "cdn.luxana.app,db.luxana.my" };
  const html = '<html><body><header><img src="https://cdn.luxana.app/logo.png" width="500" height="140"></header>' +
    '<img src="https://product.kedaisini.com/placeholder.jpg" width="1200" height="1200">' +
    '<main><section class="tsm-hero"><div class="product-hero"><img src="https://cdn.luxana.app/promo-set-banner.webp" width="1200" height="1200" alt="hero promo utama" fetchpriority="high"></div></section>' +
    '<form id="order">Order</form>' +
    '<div class="pakej"><img src="https://cdn.luxana.app/set-meriah-poster.jpg" width="1200" height="1200"></div>' +
    '<div class="testimonial"><img src="https://cdn.luxana.app/testimoni-big.jpg" width="2000" height="1500"></div></main></body></html>';
  const cands = extractHeroCandidates(html, "https://product.kedaisini.com/", env);
  const urls = cands.map((c) => c.url);
  assert.ok(urls.includes("https://cdn.luxana.app/promo-set-banner.webp"), "valid promotional hero inside tsm-hero is accepted: " + urls.join(","));
  assert.ok(!urls.some((u) => /logo|placeholder|testimoni|meriah/.test(u)), "logo/placeholder/testimonial/lower-pricing poster excluded: " + urls.join(","));
  const choice = chooseHero(cands);
  assert.equal(choice.decision, "auto");
  assert.equal(choice.pick.url, "https://cdn.luxana.app/promo-set-banner.webp");
});

test("hero matrix: strict magic-byte validation rejects HTML/text disguised as image and unsafe SSRF URLs", async () => {
  // Spoofed Content-Type: image/jpeg with HTML body must be rejected!
  const fakeHtml = new TextEncoder().encode("<!doctype html><html><body>403 Forbidden</body></html>".padEnd(2048, " "));
  assert.equal(detectImageFormat(fakeHtml, "image/jpeg"), null, "HTML disguised as image/jpeg rejected");
  const fakeSvg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"></svg>'.padEnd(2048, " "));
  assert.equal(detectImageFormat(fakeSvg, "image/webp"), null, "SVG disguised as image/webp rejected");
  const validPng = pngBytes(800, 800, 4096);
  assert.deepEqual(detectImageFormat(validPng, "application/octet-stream"), { ext: "png", mime: "image/png" }, "real PNG magic bytes accepted");
  // Tiny icon-sized PNG (<64px) rejected.
  const bucket = new MockR2();
  const env = { APPROVED_DOMAINS: "kedaisini.com,grabsini.com,ordersini.co,orderjom.com", APPROVED_IMAGE_HOSTS: "cdn.luxana.app,db.luxana.my" };
  await assert.rejects(() => saveHeroBytes(env, bucket, pngBytes(16, 16, 4096), "t1", "MY", "https://cdn.luxana.app/tiny.png", "https://a.kedaisini.com/", "auto"), /too small/i);
  // Empty bytes rejected.
  await assert.rejects(() => saveHeroBytes(env, bucket, new Uint8Array(10), "t1", "MY", "https://cdn.luxana.app/empty.png", "https://a.kedaisini.com/", "auto"), /too small or empty/i);
  // SSRF: cacheHero rejects localhost, IP, cloud metadata, internal host, and unapproved domain.
  const h = await makeHarness({ CLICKUP_WRITE_ENABLED: "1" }, 40);
  const target = seedTarget(h.clickup, 0);
  await boot(h);
  for (const badUrl of ["http://127.0.0.1/hero.png", "http://169.254.169.254/latest/meta-data/", "https://localhost/hero.png", "https://evil.example.com/hero.png"]) {
    const r = await callApi(h, "/api/fh/private/hero/cache", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: target.id, market: "MY", imageUrl: badUrl }) });
    assert.equal(r.status, 400, "unsafe URL rejected: " + badUrl);
  }
});

test("hero matrix: broken first candidate (404/403) fails over to valid second candidate; R2 put failure preserves last-known-good hero", async () => {
  const web = new MockWeb();
  const h = await createHarness({ worker: WORKER, frontend: FRONTEND, web, env: { FLIPHUB_PLAN: "paid", HERO_BATCH: "20", VERIFY_BATCH: "0", PUBLIC_AUTO_PUBLISH: "1" }, count: 60 });
  // Override a RUNNING task's MY host so its first hero candidate returns 404, second candidate is valid PNG!
  await h.cron(); await h.settle();
  const tasks = await adminSnapshot(h);
  const running = tasks.find((t) => t.status === "RUNNING" && t.markets.MY.url && /kedaisini\.com/.test(t.markets.MY.url));
  assert.ok(running, "found RUNNING task on approved domain");
  const host = new URL(running.markets.MY.url).hostname;
  const brokenRaw = encodeURIComponent('<lmnimg file="hero.png" ratio="1:1" alt="">');
  web.formOverrides.set(host.replace(/^www\./, ""), () => Response.json({
    success: true,
    data: {
      id: "failover-form", slug: host, status: "active",
      html_preset_content: `<section class="tsm-hero"><div><img data-lmnslot="img" data-lmnraw="${brokenRaw}" src="https://cdn.luxana.app/broken-first-404.webp" width="1200" height="1200"></div><div class="product-hero"><img src="https://cdn.luxana.app/valid-second-hero.png" width="1000" height="1000" alt="hero produk" fetchpriority="high"></div></section>`
    }
  }));
  web.overrides.set(host.replace(/^www\./, ""), () => new Response("<!doctype html><html><body>" + host + "</body></html>", { status: 200, headers: { "Content-Type": "text/html" } }));
  // Also override CDN for broken-first-404.webp -> 404 and valid-second-hero.png -> valid PNG bytes!
  web.overrides.set("cdn.luxana.app", (req) => {
    const u = new URL(req.url);
    if (u.pathname.includes("broken-first-404")) return new Response("not found", { status: 404 });
    if (u.pathname.includes("valid-second-hero.png")) return new Response(pngBytes(1000, 1000, 5000), { status: 200, headers: { "Content-Type": "image/png" } });
    if (u.pathname.includes("rate-limited-429")) return new Response("slow down", { status: 429, headers: { "Retry-After": "7200" } });
    if (u.pathname.includes("spoofed-html.jpg")) return new Response("<!doctype html><html>Error</html>".padEnd(4000, " "), { status: 200, headers: { "Content-Type": "image/jpeg" } });
    if (u.pathname.includes("timeout-img.webp")) { const e = new Error("network timeout"); throw e; }
    return new Response(pngBytes(900, 900, 4500), { status: 200, headers: { "Content-Type": "image/png" } });
  });
  // Queue retry on this task and run cron.
  const retryRes = await callApi(h, "/api/fh/private/hero/retry-one", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: running.id, market: "MY" }) });
  assert.equal(retryRes.status, 202);
  await h.settle();
  const det = (await callApi(h, "/api/fh/private/task?id=" + running.id, ADMIN)).body.task;
  assert.equal(det.markets.MY.hero.state, "available", "failed first candidate failed over to valid second candidate");
  assert.ok(det.markets.MY.hero.admin.source_url.includes("valid-second-hero.png"), "stored valid second candidate: " + det.markets.MY.hero.admin.source_url);
  const origKey = det.markets.MY.hero.admin.key;
  assert.ok(h.bucket.textOf(origKey) !== null, "R2 object actually written");

  // Now test Last-Known-Good preservation when the SAME website's image host starts returning HTTP 429!
  web.formOverrides.set(host.replace(/^www\./, ""), () => Response.json({
    success: true,
    data: {
      id: "failover-form", slug: host, status: "active",
      html_preset_content: `<section class="tsm-hero"><div><img data-lmnslot="img" data-lmnraw="${brokenRaw}" src="https://cdn.luxana.app/rate-limited-429.webp" width="1200" height="1200"></div></section>`
    }
  }));
  await callApi(h, "/api/fh/private/hero/retry-one", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: running.id, market: "MY" }) });
  await h.settle();
  const det429 = (await callApi(h, "/api/fh/private/task?id=" + running.id, ADMIN)).body.task;
  // Existing valid hero on otherRunning is preserved as last-known-good while recording last_error = IMAGE_HTTP_429!
  assert.equal(det429.markets.MY.hero.state, "available", "existing valid hero preserved on 429 (last-known-good)");
  assert.equal(det429.markets.MY.hero.last_known_good, true, "last_known_good flagged after failed refresh");
  assert.equal(det429.markets.MY.hero.admin.last_error, "IMAGE_HTTP_429", "429 recorded in last_error");
  // Also verify Retry-After (7200s) on a fresh task with no prior hero.
  const freshTask = seedTarget(h.clickup, 3);
  const freshHost = "ratelimitfresh.kedaisini.com";
  h.clickup.setField(freshTask, "myLink", "https://" + freshHost);
  web.formOverrides.set(freshHost, () => Response.json({ success: true, data: { id: "rl-fresh", slug: freshHost, status: "active", html_preset_content: '<section class="tsm-hero"><img data-lmnslot="img" data-lmnraw="' + brokenRaw + '" src="https://cdn.luxana.app/rate-limited-429.webp" width="1200" height="1200"></section>' } }));
  web.overrides.set(freshHost, () => new Response("<html><body>ok</body></html>", { status: 200, headers: { "Content-Type": "text/html" } }));
  await callApi(h, "/api/fh/private/admin/sync", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ mode: "incremental" }) });
  await h.settle();
  await callApi(h, "/api/fh/private/hero/retry-one", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: freshTask.id, market: "MY" }) });
  await h.settle();
  const detFresh429 = (await callApi(h, "/api/fh/private/task?id=" + freshTask.id, ADMIN)).body.task;
  /* 2.5.0 (corrected): this task already owned a valid hero for its PREVIOUS website (seedTarget 3 was imported earlier);
     the line above then changes its URL. A failed refresh of the new URL no longer drops that same-product hero: it is
     carried (last_known_good) while the new URL is revalidated, the 429 is recorded as last_error, and the Retry-After
     backoff below is still honoured. Before this release the image reference was discarded here. */
  const h429 = detFresh429.markets.MY.hero;
  assert.equal(h429.admin.last_error, "IMAGE_HTTP_429", "429 recorded as the last error");
  assert.equal(h429.state, "available", "the same-product hero is carried across the URL change");
  assert.equal(h429.last_known_good, true, "and flagged as last-known-good");
  const waitMs = Date.parse(detFresh429.markets.MY.hero.admin.next_attempt_at) - Date.now();
  assert.ok(waitMs >= 6900000, "Retry-After (7200s) respected in backoff: " + waitMs + "ms");

  // Test R2 upload failure on manual hero replacement -> fails cleanly, existing valid R2 hero NOT destroyed!
  h.bucket.failPutPrefix = "products/";
  const failUpload = await callApi(h, "/api/fh/private/hero/cache", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: running.id, market: "MY", imageUrl: "https://cdn.luxana.app/new-valid-img.png" }) });
  assert.equal(failUpload.status >= 500, true, "R2 put failure surfaces error instead of fake success");
  h.bucket.failPutPrefix = "";
  assert.ok(h.bucket.textOf(origKey) !== null, "existing R2 hero preserved after R2 upload failure");

  // Test missing R2 object -> private route reports 404 ASSET_MISSING and queues repair; repair restores the R2 object!
  await callApi(h, "/api/fh/private/hero/cache", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: running.id, market: "MY", imageUrl: "https://cdn.luxana.app/new-valid-img.png" }) });
  const detReplaced = (await callApi(h, "/api/fh/private/task?id=" + running.id, ADMIN)).body.task;
  const activeKey = detReplaced.markets.MY.hero.admin.key;
  assert.ok(detReplaced.markets.MY.hero.admin.previous_key, "previous key tracked on replacement");
  await h.bucket.delete([activeKey]);
  const missRes = await h.call(detReplaced.markets.MY.hero.hero_url, { headers: authHeaders(ADMIN) });
  assert.equal(missRes.status, 404, "private route reports 404 ASSET_MISSING and queues repair");
  assert.match(await missRes.text(), /ASSET_MISSING/);
  await h.cron();
  await h.settle();
  assert.ok(h.bucket.textOf(activeKey) !== null, "missing R2 object automatically repaired after repair queue ran");
});

test("hero matrix: manual override survives sync & cron, Website Team can manage heroes, clear-override restores auto, cross-market fallback & bulk recovery work", async () => {
  const web = new MockWeb();
  // Enable website_team write roles too to verify Website Team hero permissions (while marketer remains forbidden).
  const h = await createHarness({ worker: WORKER, frontend: FRONTEND, web, env: { FLIPHUB_PLAN: "paid", HERO_BATCH: "40", VERIFY_BATCH: "40", PUBLIC_AUTO_PUBLISH: "1", CLICKUP_WRITE_ENABLED: "1", CLICKUP_WRITE_ROLES: "admin,website_team" }, count: 140 });
  // Configure SG host of one RUNNING task to be an empty client-rendered SPA from the start so MY has a real hero while SG has none (cross-market fallback).
  const sgFallbackCandidate = h.clickup.tasks.find((x) => x.status.status === "RUNNING" && x.custom_fields.some((f) => f.name === "SG Link" && /ordersini\.co|kedaisini\.com/.test(String(f.value || ""))));
  const sgFallbackHost = sgFallbackCandidate ? new URL(sgFallbackCandidate.custom_fields.find((f) => f.name === "SG Link").value.replace(/^http:/, "https:")).hostname.replace(/^www\./, "") : "";
  if (sgFallbackHost) {
    web.formOverrides.set(sgFallbackHost, () => Response.json({ success: false }, { status: 404 }));
    web.overrides.set(sgFallbackHost, () => new Response('<!doctype html><html><head><title>SPA</title></head><body><div id="root"></div></body></html>', { status: 200, headers: { "Content-Type": "text/html" } }));
  }
  await boot(h);
  const snap = await adminSnapshot(h);
  const avail = snap.find((t) => sgFallbackCandidate && t.id === sgFallbackCandidate.id && t.markets.MY.hero.state === "available") || snap.find((t) => t.status === "RUNNING" && t.markets.MY.hero.state === "available" && Boolean(t.markets.SG && t.markets.SG.url));
  assert.ok(avail, "found RUNNING task with available hero");

  // 1. Marketer CANNOT manage heroes (404/403).
  const mktTry = await callApi(h, "/api/fh/private/hero/retry-one", "helmi@plnt.test", { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: avail.id, market: "MY" }) });
  assert.ok(mktTry.status === 403 || mktTry.status === 404, "marketer rejected from hero management: " + mktTry.status);

  // 2. Admin uploads manual override -> survives cron ticks!
  const manualRes = await callApi(h, "/api/fh/private/hero/cache", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: avail.id, market: "MY", imageUrl: "https://cdn.luxana.app/manual-override-hero.png" }) });
  assert.equal(manualRes.status, 200, manualRes.text);
  assert.equal(manualRes.body.sourceUrl, "https://cdn.luxana.app/manual-override-hero.png");
  await h.cron(); await h.settle();
  const afterCron = (await callApi(h, "/api/fh/private/task?id=" + avail.id, ADMIN)).body.task;
  assert.equal(afterCron.markets.MY.hero.manual, true, "manual override survived scheduled sync");
  assert.equal(afterCron.markets.MY.hero.admin.source_url, "https://cdn.luxana.app/manual-override-hero.png");

  // 3. Clear manual override -> removes manual flag & schedules automatic re-extraction!
  const clr = await callApi(h, "/api/fh/private/hero/clear-override", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: avail.id, market: "MY" }) });
  assert.equal(clr.status, 200, clr.text);
  await h.settle();
  const afterClear = (await callApi(h, "/api/fh/private/task?id=" + avail.id, ADMIN)).body.task;
  assert.equal(afterClear.markets.MY.hero.manual, false, "manual override removed");

  // 4. Cross-market fallback: sgFallbackCandidate has verified MY hero and no SG hero (client-rendered empty shell).
  const crossTask = sgFallbackCandidate ? (await callApi(h, "/api/fh/private/task?id=" + sgFallbackCandidate.id, ADMIN)).body.task : null;
  assert.ok(crossTask, "cross-market test task loaded");
  assert.equal(crossTask.markets.MY.hero.state, "available", "MY hero available");
  assert.notEqual(crossTask.markets.SG.hero.state, "available", "SG has no stored hero (client-rendered)");
  assert.equal(crossTask.markets.SG.hero.cross_market_fallback, true, "SG uses same-product MY hero as cross-market fallback");
  assert.equal(crossTask.markets.SG.hero.fallback_market, "MY");

  // 5. Bulk recovery endpoint (admin only) queues missing/failed items & logs activity!
  const bulkDenied = await callApi(h, "/api/fh/private/hero/recover", "aina@plnt.test", { method: "POST", headers: ORIGIN, body: JSON.stringify({ mode: "missing_and_failed", limit: 10 }) });
  assert.equal(bulkDenied.status, 403, "bulk recovery restricted to admin");
  const bulk = await callApi(h, "/api/fh/private/hero/recover", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ mode: "missing_and_failed", limit: 10 }) });
  assert.equal(bulk.status, 202, bulk.text);
  assert.ok(bulk.body.queued >= 1, "bulk recovery queued missing/failed items: " + bulk.body.queued);

  // 6. Diagnostics expose all 10 required real counts.
  const ov = (await callApi(h, "/api/fh/private/admin/overview", ADMIN)).body;
  const hd = ov.heroDiagnostics;
  for (const field of ["eligibleProducts", "heroesAvailable", "heroesMissing", "usingLastKnownGood", "crossMarketFallbacks", "manualOverrides", "pendingJobs", "activeJobs", "failedJobs", "requiresManualAttention"]) {
    assert.equal(typeof hd[field], "number", "real diagnostic count present: " + field);
  }
  assert.ok(hd.crossMarketFallbacks >= 1, "cross-market fallback counted");
  assert.ok(hd.eligibleProducts > 0, "eligible products real count > 0");
  assert.ok(!JSON.stringify(ov).includes(TOKEN), "diagnostics never leak ClickUp token");
});

test("hero matrix: portal.js frontend image fallback prevents broken icons & loops and runs bounded preloader", () => {
  const src = fs.readFileSync(new URL("../public-portal/assets/portal.js", import.meta.url), "utf8");
  assert.ok(src.includes('data-img-fallback-done'), "one-shot broken image guard present (no reload loops)");
  assert.ok(src.includes('MAX_PRELOAD = 3') && src.includes('schedulePreload'), "bounded background thumbnail preloader present");
  assert.ok(src.includes('imgState[job.key]') && src.includes('neutralPlaceholder'), "in-memory image state & neutral fallback present");
  assert.ok(!/R2|Worker error|Pending import|Hero extraction failed/i.test(src), "no technical diagnostics exposed to customers");
});

/* ==================== PUBLIC WORKER CONTRACT ==================== */

test("public Worker keeps the exact 2.4.2 product key set while exposing top-level recently-added order", async () => {
  const bucket = new MockR2();
  const p1 = "p0123456789abcdef", p2 = "pabcdef0123456789";
  const products = [
    { pid: p1, name: "Older Product", category: "Beauty", markets: { MY: { url: "https://older.kedaisini.com/", embed: "allowed" } }, available: ["MY"], image: false, createdAt: "2025-01-01T00:00:00.000Z" },
    { pid: p2, name: "Newer Product", category: "Health", markets: { SG: { url: "https://newer.grabsini.com/", embed: "allowed" } }, available: ["SG"], image: false, createdAt: "2026-01-01T00:00:00.000Z" }
  ];
  await bucket.put("public/catalogue.json", JSON.stringify({ schema: 2, enabled: true, generation: "g1", updatedAt: "2026-01-02T00:00:00.000Z", products, recent: [p2, p1] }));
  await bucket.put("public/images.json", JSON.stringify({ schema: 2, generation: "g1", images: {} }));
  const env = { FLIPHUB_ASSETS: bucket };
  const res = await publicWorker.fetch(new Request("https://public.test/api/public/catalogue"), env, {});
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.count, 2);
  body.products.forEach((p) => assert.equal(Object.keys(p).sort().join(","), "available,category,image,markets,name,pid", "exact 2.4.2 contract"));
  assert.ok(!JSON.stringify(body.products).includes("createdAt"));
  assert.deepEqual(body.recent, [p2, p1], "recently added PID order present at top level");
  const etag1 = res.headers.get("ETag");
  await bucket.put("public/catalogue.json", JSON.stringify({ schema: 2, enabled: true, generation: "g1", updatedAt: "2026-01-02T00:00:00.000Z", products, recent: [p1, p2] }));
  const res2 = await publicWorker.fetch(new Request("https://public.test/api/public/catalogue", { headers: { "If-None-Match": etag1 } }), env, {});
  assert.equal(res2.status, 200, "recent order change invalidates ETag");
  const post = await publicWorker.fetch(new Request("https://public.test/api/public/catalogue", { method: "POST" }), env, {});
  assert.equal(post.status, 405, "public Worker is strictly read-only");
});

/* ==================== CLICKUP EDITING TEST MATRIX ==================== */

test("clickup matrix: write gate OFF by default, missing credentials, public/former/non-permitted rejection & origin protection", async () => {
  // 1. Write gate OFF by default.
  const hOff = await makeHarness({});
  const rOff = await callApi(hOff, "/api/fh/private/task/update", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: "x", changes: { name: "x" } }) });
  assert.equal(rOff.status, 403); assert.equal(rOff.body.code, "WRITE_DISABLED");
  const optsOff = await callApi(hOff, "/api/fh/private/task/options", ADMIN);
  assert.equal(optsOff.status, 200); assert.equal(optsOff.body.canWrite, false); assert.equal(optsOff.body.tokenConfigured, true);
  assert.match(optsOff.body.reason, /CLICKUP_WRITE_ENABLED=1/);
  assert.equal(hOff.clickup.writeCalls().length, 0);

  // 2. Missing ClickUp token -> 503.
  const hNoTok = await makeHarness({ CLICKUP_WRITE_ENABLED: "1", CLICKUP_API_TOKEN: "" });
  const rNoTok = await callApi(hNoTok, "/api/fh/private/task/create", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ changes: { name: "No token" } }) });
  assert.equal(rNoTok.status, 503); assert.equal(rNoTok.body.code, "TOKEN_NOT_CONFIGURED");

  // 3. Enabled gate: default role admin only; marketer, website_team, unauthenticated/public rejected; cross-origin rejected.
  const hOn = await makeHarness({ CLICKUP_WRITE_ENABLED: "1" });
  const target = seedTarget(hOn.clickup, 0); await boot(hOn);
  const hAdminOnly = await makeHarness({ CLICKUP_WRITE_ENABLED: "1", CLICKUP_WRITE_ROLES: "admin" });
  const tAdmin = seedTarget(hAdminOnly.clickup, 0); await boot(hAdminOnly);
  for (const email of ["helmi@plnt.test", "aina@plnt.test"]) {
    const r = await callApi(hAdminOnly, "/api/fh/private/task/update", email, { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: tAdmin.id, changes: { sku: "NOPE" } }) });
    assert.equal(r.status, 403); assert.equal(r.body.code, "WRITE_ROLE_NOT_ALLOWED");
  }
  const anon = await hOn.call("/api/fh/private/task/update", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(anon.status, 401);
  const cross = await callApi(hOn, "/api/fh/private/task/update", ADMIN, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: JSON.stringify({ taskId: target.id, changes: { name: "x" } }) });
  assert.equal(cross.status, 403); assert.equal(cross.body.code, "ORIGIN_NOT_ALLOWED");
  assert.equal(hOn.clickup.writeCalls().length, 0, "rejected requests never wrote to ClickUp");
});

test("clickup matrix: all supported field types (native, tags, dates, currency, email, phone, labels, dropdown, users, checkbox, zero/false, clear)", async () => {
  const h = await makeHarness({ CLICKUP_WRITE_ENABLED: "1" });
  const target = seedTarget(h.clickup, 0); await boot(h);
  const options = (await callApi(h, "/api/fh/private/task/options?refresh=1", ADMIN)).body;
  assert.equal(options.canWrite, true);
  assert.ok(options.fields.launch_date && options.fields.launch_date.type === "date");
  assert.ok(options.fields.unit_price && options.fields.unit_price.type === "currency");
  assert.ok(options.fields.contact_email && options.fields.contact_email.type === "email");
  assert.ok(options.fields.contact_phone && options.fields.contact_phone.type === "phone");
  assert.ok(options.fields.campaign_labels && options.fields.campaign_labels.type === "labels");
  assert.ok(options.readOnlyFields.some((f) => f.type === "formula"), "computed formula field surfaced as read-only");
  assert.ok(!JSON.stringify(options).includes("PW") && !JSON.stringify(options).includes("Username"), "credential fields never returned");

  // Update all supported types including empty fields, zero (0), and false!
  const upd = await callApi(h, "/api/fh/private/task/update", ADMIN, {
    method: "POST", headers: ORIGIN,
    body: JSON.stringify({
      taskId: target.id,
      baseUpdatedAt: target.date_updated,
      changes: {
        name: "Full Field Edit Product",
        description: "Line 1\n- bullet item",
        priority: 2,
        start_date: "2026-06-01",
        due_date: "2026-06-30",
        tags: ["launch", "featured"],
        sku: "SKU-ALL-TYPES",
        total_variants: 0,
        pixel_order_form: false,
        html_order_form: true,
        launch_date: "2026-07-15",
        unit_price: 0,
        contact_email: "ops@plnt.test",
        contact_phone: "+60198765432",
        campaign_labels: ["l0", "l2"],
        tiktok_link: "https://www.tiktok.com/@plnt/video/99999",
        website_assignee: ["77000001"]
      }
    })
  });
  assert.equal(upd.status, 200, upd.text);
  assert.equal(upd.body.success, true);
  assert.equal(upd.body.partial, false);
  assert.equal(target.name, "Full Field Edit Product");
  assert.equal(target.priority, 2);
  assert.equal(target.start_date, String(Date.UTC(2026, 5, 1, 4, 0, 0)));
  assert.equal(target.due_date, String(Date.UTC(2026, 5, 30, 4, 0, 0)));
  assert.deepEqual(target.tags.map((x) => x.name).sort(), ["featured", "launch"]);
  assert.equal(target.custom_fields.find((f) => f.name === "Total Variants").value, 0, "zero preserved");
  assert.equal(target.custom_fields.find((f) => f.name === "Pixel Order Form").value, false, "false preserved");
  assert.equal(target.custom_fields.find((f) => f.name === "HTML Order Form").value, true);
  assert.equal(target.custom_fields.find((f) => f.name === "Launch Date").value, Date.UTC(2026, 6, 15, 4, 0, 0), "date converted to Unix ms");
  assert.equal(target.custom_fields.find((f) => f.name === "Unit Price").value, 0, "currency zero preserved");
  assert.equal(target.custom_fields.find((f) => f.name === "Contact Email").value, "ops@plnt.test");
  assert.equal(target.custom_fields.find((f) => f.name === "Contact Phone").value, "+60198765432");
  assert.deepEqual(target.custom_fields.find((f) => f.name === "Campaign Labels").value, ["l0", "l2"]);
  assert.equal(String(target.custom_fields.find((f) => f.name === "Website Assignee").value[0].id), "77000001");

  // Intentionally clear fields (custom fields via DELETE, labels via empty array, tags via DELETE).
  const clr = await callApi(h, "/api/fh/private/task/update", ADMIN, {
    method: "POST", headers: ORIGIN,
    body: JSON.stringify({
      taskId: target.id,
      baseValues: upd.body.task ? { sku: "SKU-ALL-TYPES", campaign_labels: ["Hero Priority", "Bundle"], tags: ["featured", "launch"] } : undefined,
      changes: { sku: "", campaign_labels: [], tags: ["launch"] }
    })
  });
  assert.equal(clr.status, 200, clr.text);
  assert.equal(target.custom_fields.find((f) => f.name === "SKU").value, undefined, "SKU cleared via DELETE");
  assert.deepEqual(target.custom_fields.find((f) => f.name === "Campaign Labels").value, undefined, "labels cleared via DELETE");
  assert.deepEqual(target.tags.map((x) => x.name), ["launch"], "removed tag deleted");

  // Validation errors: invalid dropdown option, invalid email, invalid URL, computed formula field rejected.
  const badOpt = await callApi(h, "/api/fh/private/task/update", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: target.id, changes: { niche: "NOT_A_REAL_NICHE" } }) });
  assert.equal(badOpt.status, 400); assert.equal(badOpt.body.code, "INVALID_FIELD_OPTION");
  const badEmail = await callApi(h, "/api/fh/private/task/update", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: target.id, changes: { contact_email: "not-an-email" } }) });
  assert.equal(badEmail.status, 400); assert.equal(badEmail.body.code, "INVALID_EMAIL");
  const badUrl = await callApi(h, "/api/fh/private/task/update", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: target.id, changes: { my_link: "http://127.0.0.1/admin" } }) });
  assert.equal(badUrl.status, 400); assert.equal(badUrl.body.code, "INVALID_URL");
  const badFormula = await callApi(h, "/api/fh/private/task/update", ADMIN, { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: target.id, changes: { "33339999-computed-score-field": "100" } }) });
  assert.equal(badFormula.status, 400); assert.equal(badFormula.body.code, "FIELD_NOT_ALLOWED");
});

test("clickup matrix: per-field conflict detection & resolution, partial save retry, URL change hero revalidation, audit history", async () => {
  const h = await makeHarness({ CLICKUP_WRITE_ENABLED: "1" });
  const target = seedTarget(h.clickup, 0); await boot(h);
  const beforeTask = (await callApi(h, "/api/fh/private/task?id=" + target.id, ADMIN)).body.task;

  // Simulate external edit in ClickUp directly.
  target.custom_fields.find((f) => f.name === "SKU").value = "EXTERNAL-SKU";
  h.clickup.touch(target);

  // Submit stale edit with baseValues -> 409 CONFLICT identifying field, original, remote, proposed!
  const conflict = await callApi(h, "/api/fh/private/task/update", ADMIN, {
    method: "POST", headers: ORIGIN,
    body: JSON.stringify({ taskId: target.id, baseValues: { sku: beforeTask.sku, name: beforeTask.name }, changes: { sku: "MY-NEW-SKU", remarks: "My remark" } })
  });
  assert.equal(conflict.status, 409, conflict.text);
  assert.equal(conflict.body.code, "CONFLICT");
  assert.equal(conflict.body.conflicts.length, 1);
  assert.equal(conflict.body.conflicts[0].field, "sku");
  assert.equal(conflict.body.conflicts[0].remoteValue, "EXTERNAL-SKU");
  assert.equal(conflict.body.conflicts[0].proposedValue, "MY-NEW-SKU");

  // Intentional resolution with resolveConflicts: true -> saves cleanly without overwriting unrelated fields.
  const resolved = await callApi(h, "/api/fh/private/task/update", ADMIN, {
    method: "POST", headers: ORIGIN,
    body: JSON.stringify({ taskId: target.id, resolveConflicts: true, changes: { sku: "MY-NEW-SKU", remarks: "My remark" } })
  });
  assert.equal(resolved.status, 200, resolved.text);
  assert.equal(target.custom_fields.find((f) => f.name === "SKU").value, "MY-NEW-SKU");

  // Partial save failure: SKU field fails, description succeeds -> 207 Partial; then retry ONLY SKU -> 200!
  const skuId = target.custom_fields.find((f) => f.name === "SKU").id;
  h.clickup.failFieldWrites.add(skuId);
  const partial = await callApi(h, "/api/fh/private/task/update", ADMIN, {
    method: "POST", headers: ORIGIN,
    body: JSON.stringify({ taskId: target.id, changes: { description: "Saved desc", sku: "SKU-RETRY-ME" } })
  });
  assert.equal(partial.status, 207, partial.text);
  assert.equal(partial.body.partial, true);
  assert.ok(partial.body.saved.includes("description"));
  assert.ok(partial.body.failed.some((f) => f.field === "sku"));
  assert.equal(target.description, "Saved desc");
  assert.equal(target.custom_fields.find((f) => f.name === "SKU").value, "MY-NEW-SKU");
  h.clickup.failFieldWrites.clear();
  const retried = await callApi(h, "/api/fh/private/task/update", ADMIN, {
    method: "POST", headers: ORIGIN,
    body: JSON.stringify({ taskId: target.id, changes: { sku: "SKU-RETRY-ME" } })
  });
  assert.equal(retried.status, 200);
  assert.equal(target.custom_fields.find((f) => f.name === "SKU").value, "SKU-RETRY-ME");

  // MY URL change triggers hero revalidation while preserving existing hero as last-known-good.
  const urlChange = await callApi(h, "/api/fh/private/task/update", ADMIN, {
    method: "POST", headers: ORIGIN,
    body: JSON.stringify({ taskId: target.id, confirmPublic: true, changes: { my_link: "https://updated-url.kedaisini.com" } })
  });
  assert.equal(urlChange.status, 200, urlChange.text);
  assert.deepEqual(urlChange.body.heroRevalidationQueued, ["MY"]);
  const idxAfter = JSON.parse(h.bucket.textOf("state/hero-index.json") || '{"entries":{}}');
  assert.equal(idxAfter.entries[`${target.id}::MY`].x, 1, "MY hero retry_requested set after URL change");

  // Audit history records previous/new values for authorised employee & never logs ClickUp token.
  const act = await callApi(h, "/api/fh/private/activity?taskId=" + target.id, ADMIN);
  assert.equal(act.status, 200, act.text);
  assert.ok(act.body.items.length >= 3, "activity items recorded");
  assert.ok(act.body.items.some((it) => (it.changes || []).some((c) => c.field === "sku" && c.previousValue === "EXTERNAL-SKU" && c.newValue === "MY-NEW-SKU")), "previous/new value audited");
  assert.ok(!JSON.stringify(act.body).includes(TOKEN), "no ClickUp token in audit log");
});

test("clickup matrix: role-scoped & ownership-scoped permissions for Website Team and Marketer when enabled", async () => {
  // 1. Website Team enabled -> can edit website-production fields on permitted task, CANNOT edit status/name/product_cost or create!
  const hWeb = await makeHarness({ CLICKUP_WRITE_ENABLED: "1", CLICKUP_WRITE_ROLES: "admin,website_team" });
  const webTask = hWeb.clickup.tasks.find((t) => t.list && t.list.id === LIST_ID && (t.website_assignees || []).length === 0);
  assert.ok(webTask, "found open website task");
  await boot(hWeb);
  const webOpts = (await callApi(hWeb, "/api/fh/private/task/options", "aina@plnt.test")).body;
  assert.equal(webOpts.canWrite, true);
  assert.equal(webOpts.canCreate, false);
  assert.ok(!webOpts.writableFields.includes("status") && !webOpts.writableFields.includes("name"));
  const webOk = await callApi(hWeb, "/api/fh/private/task/update", "aina@plnt.test", { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: webTask.id, changes: { state_status: "All states", html_order_form: true } }) });
  assert.equal(webOk.status, 200, webOk.text);
  const webDeniedField = await callApi(hWeb, "/api/fh/private/task/update", "aina@plnt.test", { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: webTask.id, changes: { status: "KILL" } }) });
  assert.equal(webDeniedField.status, 403); assert.equal(webDeniedField.body.code, "FIELD_FORBIDDEN");
  const webDeniedCreate = await callApi(hWeb, "/api/fh/private/task/create", "aina@plnt.test", { method: "POST", headers: ORIGIN, body: JSON.stringify({ changes: { name: "Should fail" } }) });
  assert.equal(webDeniedCreate.status, 403); assert.equal(webDeniedCreate.body.code, "CREATE_NOT_ALLOWED");

  // 2. Marketer enabled -> can edit OWNED task marketing fields, rejected on another marketer's task (TASK_OWNERSHIP_REQUIRED) or forbidden field!
  const hMkt = await makeHarness({ CLICKUP_WRITE_ENABLED: "1", CLICKUP_WRITE_ROLES: "admin,marketer" });
  await boot(hMkt);
  const snap = await adminSnapshot(hMkt);
  const inListIds = new Set(hMkt.clickup.tasks.filter((x) => x.list && x.list.id === LIST_ID).map((x) => x.id));
  const helmiTask = snap.find((t) => inListIds.has(t.id) && (t.marketers || []).some((m) => m.key === "helmi"));
  const qiTask = snap.find((t) => inListIds.has(t.id) && !(t.marketers || []).some((m) => m.key === "helmi"));
  assert.ok(helmiTask && qiTask);
  const mktOk = await callApi(hMkt, "/api/fh/private/task/update", "helmi@plnt.test", { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: helmiTask.id, changes: { tiktok_link: "https://www.tiktok.com/@plnt/video/12345", remarks: "Marketer note" } }) });
  assert.equal(mktOk.status, 200, mktOk.text);
  const mktOther = await callApi(hMkt, "/api/fh/private/task/update", "helmi@plnt.test", { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: qiTask.id, changes: { remarks: "Not mine" } }) });
  assert.equal(mktOther.status, 403); assert.equal(mktOther.body.code, "TASK_OWNERSHIP_REQUIRED");
  const mktField = await callApi(hMkt, "/api/fh/private/task/update", "helmi@plnt.test", { method: "POST", headers: ORIGIN, body: JSON.stringify({ taskId: helmiTask.id, changes: { pixel_order_form: true } }) });
  assert.equal(mktField.status, 403); assert.equal(mktField.body.code, "FIELD_FORBIDDEN");
});

test("clickup matrix: persistent R2 create-task idempotency survives fresh Worker isolate restart", async () => {
  const sharedBucket = new MockR2();
  const sharedClickup = new MockClickUp({ count: 40, rateLimitPerMinute: 3000 });
  const h1 = await createHarness({ worker: WORKER, frontend: FRONTEND, bucket: sharedBucket, clickup: sharedClickup, env: { FLIPHUB_PLAN: "paid", HERO_BATCH: "0", VERIFY_BATCH: "0", CLICKUP_WRITE_ENABLED: "1" } });
  seedTarget(sharedClickup, 0);
  await boot(h1);
  const before = sharedClickup.tasks.length;
  const c1 = await callApi(h1, "/api/fh/private/task/create", ADMIN, {
    method: "POST", headers: ORIGIN,
    body: JSON.stringify({ requestId: "persist-req-001", changes: { name: "Persistent Idempotent Task", status: "READY", sku: "SKU-IDEM" } })
  });
  assert.equal(c1.status, 201, c1.text);
  assert.equal(sharedClickup.tasks.length, before + 1);
  assert.ok(sharedBucket.textOf("state/write-idempotency.json").includes("persist-req-001"), "idempotency persisted in R2");

  // Simulate a fresh Worker isolate (new WRITE_IDEMPOTENCY Map via cache-busted import) using the SAME R2 bucket!
  const workerMod2 = await import(new URL("../integration/worker.js", import.meta.url).href + "?isolate=2-" + Date.now());
  const h2 = await createHarness({ worker: WORKER, frontend: FRONTEND, bucket: sharedBucket, clickup: sharedClickup, env: { FLIPHUB_PLAN: "paid", HERO_BATCH: "0", VERIFY_BATCH: "0", CLICKUP_WRITE_ENABLED: "1" } });
  // Invoke the fresh isolate directly to prove memory Map is empty and R2 prevents duplicate creation!
  const req2 = new Request("https://fliphub.test/api/fh/private/task/create", {
    method: "POST",
    headers: Object.assign({ "Content-Type": "application/json", Origin: "https://fliphub.test" }, authHeaders(ADMIN)),
    body: JSON.stringify({ requestId: "persist-req-001", changes: { name: "Persistent Idempotent Task", status: "READY", sku: "SKU-IDEM" } })
  });
  const res2 = await workerMod2.default.fetch(req2, h2.env, h2.ctx());
  assert.equal(res2.status, 201);
  const b2 = await res2.json();
  assert.equal(b2.taskId, c1.body.taskId, "same taskId returned after Worker isolate restart");
  assert.equal(sharedClickup.tasks.length, before + 1, "zero duplicate ClickUp task created across restart");
});

test("2.5.0 UI structure: theme token depth, Task Details in-page edit mode, hero modal controls, Settings diagnostics & portal preloader", () => {
  const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
  const themes = read("frontend/assets/css/themes.css");
  const components = read("frontend/assets/css/components.css");
  ["botanical", "ocean", "purple", "amber", "rose", "navy", "graphite", "mint"].forEach((id) => {
    assert.ok(new RegExp('html\\[data-theme="' + id + '"\\]').test(themes), "theme preserved: " + id);
  });
  assert.ok((themes.match(/--sidebar-grad:/g) || []).length >= 16, "sidebar gradient tokens for light and dark");
  assert.ok(components.includes(".td-edit-bar") && components.includes(".td-edit-field.is-dirty") && components.includes(".td-conflict") && components.includes(".im-url-row"));
  const detail = read("frontend/assets/js/dashboard.js");
  ["td-edit", "td-save-edit", "td-cancel-edit", "td-conflict-force", "im-clear-override", "im-url-use", "td-show-all"].forEach((id) => assert.ok(detail.includes(id), "UI control present: " + id));
  const settings = read("frontend/assets/js/workspace-extra.js");
  ["a-bulk-recover", "im-diag-q", "im-diag-state", "im-diag-market", "writecfg.title", "audit.title"].forEach((id) => assert.ok(settings.includes(id), "Settings control present: " + id));
  const pkg = JSON.parse(read("tests/package.json"));
  assert.ok(pkg.scripts["test:all"].includes("v250.test.mjs"), "test:all includes v250.test.mjs");
});
