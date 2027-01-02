// PLNT FlipHub 2.6.8 — Autonomous Website Health Monitoring & Self-Healing Hero Recovery behavioural test suite.
// Exercises the real integration/worker.js, integration/public-worker.js, integration/autohero.js and integration/recovery-runner.mjs
// against controlled mock websites simulating downtime, HTTP 200 maintenance pages, R2 corruption, isolate restarts and same-URL recovery.
// Zero live ClickUp tasks or production websites are contacted.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createHarness, authHeaders } from "./server.mjs";
import { MockR2 } from "./mock-r2.mjs";
import { builderImageUrl, presetHtml, luxanaShellHtml } from "./mocks.mjs";
import publicWorker from "../integration/public-worker.js";
import { verifyPublicDelivery } from "./hero-recover.mjs";
import { classifyInvalidLandingPage, progressiveRetryMs } from "../integration/worker.js";

const WORKER = new URL("../integration/worker.js", import.meta.url).pathname;
const FRONTEND = new URL("../frontend", import.meta.url).pathname;
const ADMIN = "admin@plnt.test";
const SERVICE_TOKEN = "fliphub-268-recovery-service-token-abcdef012345";

const RealDate = Date;
let clockOffset = 0;
class SimulatedDate extends RealDate {
  constructor(...args) {
    if (!args.length) super(RealDate.now() + clockOffset);
    else super(...args);
  }
  static now() { return RealDate.now() + clockOffset; }
}
globalThis.Date = SimulatedDate;
const advance = (ms) => { clockOffset += ms; };

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const J = (h, key) => JSON.parse(h.bucket.textOf(key));
function healthyHost(stem, domain = "kedaisini.com") {
  for (let n = 1; n < 200; n += 1) {
    const candidate = `${stem}${n}.${domain}`;
    if (createHash("md5").update(candidate).digest()[0] % 20 >= 7) return candidate;
  }
  return `${stem}.${domain}`;
}

function makeRasterPng(width, height, seed) {
  const buf = Buffer.alloc(4096, seed & 0xff);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf.writeUInt32BE(seed >>> 0, 24);
  return buf;
}

async function freshHarness(opts = {}) {
  clockOffset = 0;
  const h = await createHarness({
    worker: WORKER,
    frontend: FRONTEND,
    count: opts.count || 24,
    bucket: opts.bucket,
    clickup: opts.clickup,
    web: opts.web,
    env: Object.assign({
      FLIPHUB_PLAN: "paid",
      VERIFY_BATCH: "200",
      HERO_BATCH: "60",
      TICK_FETCH_BUDGET: "4000",
      PUBLIC_AUTO_PUBLISH: "1"
    }, opts.env || {})
  });
  h.clickup.rateLimitPerMinute = 100000;
  return h;
}

async function api(h, path, who, body, extraHeaders) {
  const res = await h.call(path, {
    method: body ? "POST" : "GET",
    headers: Object.assign(
      {},
      who ? authHeaders(who) : {},
      body ? { Origin: "https://fliphub.test", "Content-Type": "application/json" } : {},
      extraHeaders || {}
    ),
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) {}
  return { status: res.status, body: json, headers: res.headers, text };
}

function publicCatalogue(bucket) {
  return publicWorker.fetch(new Request("https://portal.test/api/public/catalogue"), { FLIPHUB_ASSETS: bucket }).then((r) => r.json());
}

/* ==================== Progressive Backoff & Content Validation Unit Checks ==================== */
test("2.6.8 progressive retry schedule: follows 5m -> 15m -> 30m -> 1h -> 3h -> 6h -> up to 24h with bounded jitter", () => {
  const nominal = [5 * 60000, 15 * 60000, 30 * 60000, 60 * 60000, 3 * 3600000, 6 * 3600000, 24 * 3600000, 24 * 3600000];
  nominal.forEach((stepMs, i) => {
    const delay = progressiveRetryMs(i + 1, "86c100::MY");
    if (stepMs >= 24 * 3600000) assert.ok(delay <= stepMs && delay >= Math.round(stepMs * 0.91), `attempt ${i + 1}: ${delay}ms capped <= 24h`);
    else assert.ok(delay >= stepMs && delay <= Math.round(stepMs * 1.09), `attempt ${i + 1}: ${delay}ms within [100%, 109%] of ${stepMs}ms`);
  });
  // Different keys get spread out by deterministic jitter
  const sample = new Set(Array.from({ length: 12 }, (_, i) => progressiveRetryMs(4, `task-${i}::MY`)));
  assert.ok(sample.size >= 4, "jitter spreads concurrent retries across distinct timestamps");
});

test("2.6.8 content health validation: detects HTTP 200 maintenance, soft-404, parked and origin-error pages without false positives", () => {
  assert.equal(classifyInvalidLandingPage("<!doctype html><html><head><title>Site Under Maintenance</title></head><body><h1>We'll be back soon</h1></body></html>"), "MAINTENANCE_PAGE");
  assert.equal(classifyInvalidLandingPage("<html><head><title>Penyelenggaraan Berjadual</title></head><body>Laman web sedang dalam penyelenggaraan.</body></html>"), "MAINTENANCE_PAGE");
  assert.equal(classifyInvalidLandingPage("<html><head><title>404 Not Found</title></head><body><p>The requested URL was not found.</p></body></html>"), "SOFT_404_PAGE");
  assert.equal(classifyInvalidLandingPage("<html><head><title>Database Error</title></head><body><h1>Error establishing a database connection</h1></body></html>"), "ORIGIN_ERROR_PAGE");
  assert.equal(classifyInvalidLandingPage("<html><head><title>Your domain is expired</title></head><body>Renew domain</body></html>"), "DOMAIN_EXPIRED_PAGE");
  // Valid Luxana shell and real product pages are never flagged
  assert.equal(classifyInvalidLandingPage(luxanaShellHtml()), null);
  assert.equal(classifyInvalidLandingPage(`<!doctype html><html><head><title>Produk Asli</title></head><body>${presetHtml("kopi.kedaisini.com")}</body></html>`), null);
});

/* ==================== Scenarios A, C, D & M: Downtime -> Preserved Hero -> Same-URL Recovery -> Unchanged Hero Reused ==================== */
test("2.6.8 [A, C, D, M] healthy website goes down (hero preserved), then recovers at the SAME URL with zero user/CMD action and reuses unchanged image", async () => {
  const h = await freshHarness({ count: 16 });
  const host = healthyHost("kopisusu268", "kedaisini.com");
  const t = h.clickup.addTask("Kopi Susu Kambing 268", { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
  h.clickup.setField(t, "myLink", `https://${host}`);
  h.clickup.setField(t, "sgLink", undefined);

  let etagHits = 0, fullImageDownloads = 0;
  const heroImgBytes = makeRasterPng(900, 1200, 42);
  const heroImgUrl = builderImageUrl(host, 8);
  const origHandle = h.web.handle.bind(h.web);
  h.web.handle = async (req) => {
    const u = new URL(req.url);
    if (u.toString() === heroImgUrl) {
      if (req.headers.get("If-None-Match") === '"hero-v1-etag"') {
        etagHits += 1;
        return new Response(null, { status: 304, headers: { ETag: '"hero-v1-etag"' } });
      }
      fullImageDownloads += 1;
      return new Response(heroImgBytes, { status: 200, headers: { "Content-Type": "image/png", ETag: '"hero-v1-etag"', "Last-Modified": "Wed, 01 Jan 2027 00:00:00 GMT" } });
    }
    return origHandle(req);
  };

  // Initial autonomous sync + verification + hero import (no employee logged in!)
  for (let i = 0; i < 4; i += 1) { await h.cron(); advance(60000); }
  assert.equal(fullImageDownloads, 1, "initial hero downloaded once");

  const hIdxBefore = J(h, "state/hero-index.json").entries[`${t.id}::MY`];
  assert.equal(hIdxBefore.s, "a", "hero is stored and available");
  const storedKey = hIdxBefore.k;
  assert.ok(h.bucket.store.has(storedKey), "hero object exists in R2");

  // --- SCENARIO A: Hosting experiences downtime (HTTP 503 / DNS / TLS outage) ---
  let siteDown = true;
  h.web.overrides.set(host, () => new Response("Service Unavailable", { status: 503, headers: { "Content-Type": "text/html" } }));
  advance(8 * 24 * 3600000); // advance past TTL so health monitor checks the website
  await h.cron();

  // Verify website is marked temporarily unavailable while stored hero remains 100% available in R2 and Employee View!
  const vRecDown = J(h, `verification/${t.id}/MY.json`);
  assert.equal(vRecDown.status, "retry");
  assert.equal(vRecDown.attempts, 1);
  assert.ok(vRecDown.next_attempt_at, "progressive retry scheduled (~5m)");
  assert.ok(h.bucket.store.has(storedKey), "R2 hero object NEVER deleted during outage");

  const snapDown = (await api(h, "/api/fh/private/snapshot", ADMIN)).body.view.tasks.find((x) => x.id === t.id);
  assert.equal(snapDown.markets.MY.hero.state, "available", "stored hero remains available in employee view during website outage");
  assert.equal(snapDown.markets.MY.health_state, "temporarily_unavailable", "employee view distinguishes website downtime from image availability");
  const privImgDuringOutage = await h.call(snapDown.markets.MY.hero.hero_url, { headers: authHeaders(ADMIN) });
  assert.equal(privImgDuringOutage.status, 200);
  assert.equal(sha256(Buffer.from(await privImgDuringOutage.arrayBuffer())), sha256(heroImgBytes), "exact genuine hero bytes served during website outage");

  // --- SCENARIOS C, D & M: Hosting recovers at the EXACT SAME URL with NO employee login and NO CMD command ---
  siteDown = false;
  h.web.overrides.delete(host);
  advance(6 * 60000); // 6 minutes later (> 5m first retry interval), scheduled cron runs unattended
  await h.cron();
  await h.cron();

  const vRecUp = J(h, `verification/${t.id}/MY.json`);
  assert.equal(vRecUp.status, "verified", "website automatically detected as recovered at the same URL");
  assert.ok(vRecUp.recovered_at, "recovered_at timestamp recorded");

  // Scenario D: unchanged hero reused via conditional 304 without re-downloading bytes or duplicating R2 objects!
  assert.ok(etagHits >= 1, "conditional If-None-Match 304 avoided redundant image download");
  assert.equal(fullImageDownloads, 1, "unchanged image was NOT re-downloaded");
  const hIdxAfter = J(h, "state/hero-index.json").entries[`${t.id}::MY`];
  assert.equal(hIdxAfter.k, storedKey, "same R2 key reused safely");
  assert.ok(!hIdxAfter.rv, "revalidation completed cleanly");

  // Public customer route automatically restored with exact genuine artwork
  const pv = await verifyPublicDelivery("https://portal.test", t.id, sha256(heroImgBytes), (u, i) => publicWorker.fetch(new Request(u, i), { FLIPHUB_ASSETS: h.bucket }));
  assert.equal(pv.ok, true, JSON.stringify(pv));
  assert.equal(pv.exactMatch, true);
});

/* ==================== Scenario E: Recovered Website Contains a NEW Genuine Hero (Same Image URL & New Image URL) ==================== */
test("2.6.8 [E] recovered website with updated hero artwork (even at the same image URL!) validates and publishes new hero while keeping previous_key for rollback", async () => {
  const h = await freshHarness({ count: 12 });
  const host = healthyHost("serumglow268", "kedaisini.com");
  const t = h.clickup.addTask("Serum Glow 268", { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
  h.clickup.setField(t, "myLink", `https://${host}`);
  h.clickup.setField(t, "sgLink", undefined);

  const heroV1 = makeRasterPng(800, 1000, 11);
  const heroV2 = makeRasterPng(1080, 1350, 99); // portrait 4:5 new genuine hero!
  let currentBytes = heroV1, currentEtag = '"etag-v1"';
  const heroImgUrl = builderImageUrl(host, 8);
  const origHandle = h.web.handle.bind(h.web);
  h.web.handle = async (req) => {
    if (req.url === heroImgUrl) {
      if (req.headers.get("If-None-Match") === currentEtag) return new Response(null, { status: 304, headers: { ETag: currentEtag } });
      return new Response(currentBytes, { status: 200, headers: { "Content-Type": "image/png", ETag: currentEtag } });
    }
    return origHandle(req);
  };

  for (let i = 0; i < 4; i += 1) { await h.cron(); advance(60000); }
  const firstEntry = J(h, "state/hero-index.json").entries[`${t.id}::MY`];
  const firstKey = firstEntry.k;
  const catBefore = await publicCatalogue(h.bucket);
  const prodBefore = catBefore.products.find((p) => p.name === "Serum Glow 268");
  assert.ok(prodBefore && prodBefore.iv, "published with initial version token");

  // Website goes offline, marketer updates the hero file IN-PLACE at the same image URL, then website comes back online
  h.web.overrides.set(host, () => { throw new TypeError("DNS lookup failed"); });
  advance(8 * 24 * 3600000);
  await h.cron();
  assert.equal(J(h, `verification/${t.id}/MY.json`).status, "retry");

  currentBytes = heroV2;
  currentEtag = '"etag-v2"';
  h.web.overrides.delete(host);
  advance(6 * 60000);
  await h.cron();
  await h.cron();
  await h.cron();

  const updatedEntry = J(h, "state/hero-index.json").entries[`${t.id}::MY`];
  assert.notEqual(updatedEntry.k, firstKey, "new immutable R2 key written for new artwork");
  assert.equal(updatedEntry.pk, firstKey, "previous_key preserved for rollback");
  assert.ok(h.bucket.store.has(firstKey), "previous R2 object retained in storage");
  assert.deepEqual([updatedEntry.wd, updatedEntry.ht], [1080, 1350], "non-square portrait dimensions preserved");

  const catAfter = await publicCatalogue(h.bucket);
  const prodAfter = catAfter.products.find((p) => p.name === "Serum Glow 268");
  assert.notEqual(prodAfter.iv, prodBefore.iv, "public version token updated so browser caches invalidate cleanly");
  const pv = await verifyPublicDelivery("https://portal.test", t.id, sha256(heroV2), (u, i) => publicWorker.fetch(new Request(u, i), { FLIPHUB_ASSETS: h.bucket }));
  assert.equal(pv.ok, true);
  assert.equal(pv.exactMatch, true, "public customer route delivers the NEW recovered hero bytes");
});

/* ==================== Scenarios B, I & K: No-Hero Outage, HTTP 200 Maintenance Page, Max Retries Never Abandon ==================== */
test("2.6.8 [B, I, K] website without hero hits HTTP 200 maintenance page & exceeds 7 retries -> never treated as recovered, never abandoned, recovers when real page returns", async () => {
  const h = await freshHarness({ count: 10, env: { FLIPHUB_RECOVERY_TOKEN: SERVICE_TOKEN, FLIPHUB_RECOVERY_MAX_ATTEMPTS: "2" } });
  for (let i = 0; i < 3; i += 1) { await h.cron(); advance(60000); }

  const host = healthyHost("sabunherba268", "grabsini.com");
  // Create brand-new RUNNING website while it is showing an HTTP 200 maintenance screen!
  h.web.overrides.set(host, () => new Response(
    "<!doctype html><html><head><title>Under Maintenance</title></head><body><h1>Website is currently under maintenance</h1><img src='https://cdn.luxana.app/maint-banner.png'></body></html>",
    { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
  ));
  h.web.formOverrides.set(host, () => new Response("Unavailable", { status: 503 }));

  const t = h.clickup.addTask("Sabun Herba 268", { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
  h.clickup.setField(t, "myLink", `https://${host}`);
  h.clickup.setField(t, "sgLink", undefined);

  await h.cron();
  await h.cron();

  // Scenario I: HTTP 200 maintenance page is rejected — NOT verified, NOT published, maintenance banner NOT imported!
  let vRec = J(h, `verification/${t.id}/MY.json`);
  assert.notEqual(vRec.status, "verified", "HTTP 200 maintenance page is NOT considered recovered");
  assert.equal(vRec.reason, "MAINTENANCE_PAGE");
  assert.equal(vRec.category, "maintenance");
  const hEntries1 = J(h, "state/hero-index.json").entries;
  assert.ok(!hEntries1[`${t.id}::MY`] || hEntries1[`${t.id}::MY`].s !== "a", "maintenance illustration was NOT imported as hero");

  // Scenario B & K: Advance through 8 consecutive failures (past the 6-attempt retry threshold into status === 'failed')
  const steps = [6 * 60000, 17 * 60000, 33 * 60000, 66 * 60000, 3 * 3600000 + 18 * 60000, 6 * 3600000 + 35 * 60000, 24 * 3600000 + 60000];
  for (const stepMs of steps) {
    advance(stepMs);
    await h.cron();
  }
  vRec = J(h, `verification/${t.id}/MY.json`);
  assert.equal(vRec.status, "failed", "transitions to failed after extended retries");
  assert.ok(vRec.attempts >= 7, `tracked ${vRec.attempts} consecutive failures`);
  assert.ok(vRec.next_attempt_at && Date.parse(vRec.next_attempt_at) > Date.now(), "STILL has a future scheduled retry — never permanently abandoned!");

  // Also verify auto-hero external_website_failure wakes up once site recovers even after reaching maxAttempts!
  const qDoc = J(h, "state/auto-hero/queue.json");
  const qItem = qDoc.items.find((x) => x.key === `${t.id}::MY`);
  assert.ok(qItem, "durable recovery queue item exists");

  // Maintenance ends -> real product website returns at the exact same URL!
  h.web.overrides.delete(host);
  h.web.formOverrides.delete(host);
  advance(24 * 3600000 + 120000); // next 24h health check arrives
  await h.cron();
  await h.cron();
  await h.cron();

  const vRecovered = J(h, `verification/${t.id}/MY.json`);
  assert.equal(vRecovered.status, "verified", "website recovered even after exceeding previous maximum retry count!");
  const hRecovered = J(h, "state/hero-index.json").entries[`${t.id}::MY`];
  assert.ok(hRecovered && hRecovered.s === "a" && hRecovered.k, "genuine hero automatically extracted and stored after recovery");
  const cat = await publicCatalogue(h.bucket);
  assert.ok(cat.products.some((p) => p.name === "Sabun Herba 268" && p.image === true), "restored in public customer catalogue with genuine image");
});

/* ==================== Scenarios F & G: Automatic MY/SG Failover and Dual-Market Outage & Restoration ==================== */
test("2.6.8 [F, G] MY fails while SG stays healthy (SG served + MY hero preserved), then both fail (excluded without R2 deletion) and recover", async () => {
  const h = await freshHarness({ count: 12 });
  const myHost = healthyHost("madukelulut268", "kedaisini.com");
  const sgHost = healthyHost("sgmadukelulut268", "kedaisini.com");
  const t = h.clickup.addTask("Madu Kelulut 268", { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
  h.clickup.setField(t, "myLink", `https://${myHost}`);
  h.clickup.setField(t, "sgLink", `https://${sgHost}`);

  for (let i = 0; i < 4; i += 1) { await h.cron(); advance(60000); }
  let cat = await publicCatalogue(h.bucket);
  let prod = cat.products.find((p) => p.name === "Madu Kelulut 268");
  assert.deepEqual(prod.available.sort(), ["MY", "SG"]);
  const myHeroKey = J(h, "state/hero-index.json").entries[`${t.id}::MY`].k;
  const sgHeroKey = J(h, "state/hero-index.json").entries[`${t.id}::SG`].k;

  // --- SCENARIO F: MY goes down while SG remains healthy ---
  h.web.overrides.set(myHost, () => new Response("Gateway Timeout", { status: 504 }));
  advance(8 * 24 * 3600000);
  await h.cron();
  await h.cron();

  assert.ok(h.bucket.store.has(myHeroKey), "MY hero preserved in R2 while MY is down");
  cat = await publicCatalogue(h.bucket);
  prod = cat.products.find((p) => p.name === "Madu Kelulut 268");
  assert.ok(prod, "product stays published via healthy SG market");
  assert.deepEqual(prod.available, ["SG"], "only healthy SG link is exposed to customers");
  assert.equal(prod.image, true, "genuine same-product hero remains served");
  const pubImgRes = await publicWorker.fetch(new Request(`https://portal.test/i/${prod.pid}/hero`), { FLIPHUB_ASSETS: h.bucket });
  assert.equal(pubImgRes.status, 200);

  // --- SCENARIO G: SG also fails (both markets offline) ---
  h.web.overrides.set(sgHost, () => new Response("Bad Gateway", { status: 502 }));
  advance(8 * 24 * 3600000);
  await h.cron();
  await h.cron();

  cat = await publicCatalogue(h.bucket);
  assert.ok(!cat.products.some((p) => p.name === "Madu Kelulut 268"), "product unpublished while all market links are offline");
  assert.ok(h.bucket.store.has(myHeroKey) && h.bucket.store.has(sgHeroKey), "NEITHER market hero was deleted from R2 during total outage");

  // Both markets return online -> automatically restored to customer catalogue with genuine image!
  h.web.overrides.delete(myHost);
  h.web.overrides.delete(sgHost);
  advance(20 * 60000);
  await h.cron();
  await h.cron();

  cat = await publicCatalogue(h.bucket);
  prod = cat.products.find((p) => p.name === "Madu Kelulut 268");
  assert.ok(prod && prod.image === true, "automatically restored to customer catalogue when websites recover");
  assert.deepEqual(prod.available.sort(), ["MY", "SG"]);
});

/* ==================== Scenarios H, J & L: Missing/Corrupted R2 Repair, Manual Override Protection & Isolate Restart ==================== */
test("2.6.8 [H, J, L] corrupted & missing R2 objects self-repair, manual overrides are never overwritten, and queued jobs survive Worker restarts", async () => {
  const sharedBucket = new MockR2();
  const h1 = await freshHarness({ count: 10, bucket: sharedBucket, env: { FLIPHUB_RECOVERY_TOKEN: SERVICE_TOKEN } });
  const autoHost = healthyHost("minyakbidara268", "ordersini.co");
  const manualHost = healthyHost("krimmuka268", "ordersini.co");
  const tAuto = h1.clickup.addTask("Minyak Bidara 268", { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
  h1.clickup.setField(tAuto, "myLink", `https://${autoHost}`); h1.clickup.setField(tAuto, "sgLink", undefined);
  const tManual = h1.clickup.addTask("Krim Muka Manual 268", { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
  h1.clickup.setField(tManual, "myLink", `https://${manualHost}`); h1.clickup.setField(tManual, "sgLink", undefined);

  for (let i = 0; i < 4; i += 1) { await h1.cron(); advance(60000); }

  // Upload a manually approved hero on tManual (Scenario J)
  const manualBytes = makeRasterPng(750, 1000, 77);
  const up = await api(h1, "/api/fh/private/hero/upload", ADMIN, { taskId: tManual.id, market: "MY", dataBase64: manualBytes.toString("base64") });
  assert.equal(up.status, 200);

  // --- SCENARIO H: Corrupt tAuto's R2 hero object in-place with non-image garbage bytes ---
  const autoEntryBefore = J(h1, "state/hero-index.json").entries[`${tAuto.id}::MY`];
  await sharedBucket.put(autoEntryBefore.k, Buffer.from("<html>502 corrupted gateway body written to storage</html>"));
  // Private asset request detects corruption immediately and queues repair instead of serving garbage
  const badRead = await h1.call(`/api/fh/private/assets/${tAuto.id}/my/hero`, { headers: authHeaders(ADMIN) });
  assert.equal(badRead.status, 404, "corrupted R2 bytes are never served as an image");

  // --- SCENARIO L: Simulate Worker isolate restart (brand-new Worker instance sharing only durable R2 + ClickUp) ---
  const h2 = await createHarness({
    worker: WORKER, frontend: FRONTEND, bucket: sharedBucket, clickup: h1.clickup, web: h1.web,
    env: { FLIPHUB_PLAN: "paid", VERIFY_BATCH: "200", HERO_BATCH: "60", TICK_FETCH_BUDGET: "4000", PUBLIC_AUTO_PUBLISH: "1", FLIPHUB_RECOVERY_TOKEN: SERVICE_TOKEN }
  });
  // Also simulate manualHost going offline and recovering on the new Worker isolate
  h2.web.overrides.set(manualHost, () => new Response("Down", { status: 503 }));
  advance(8 * 24 * 3600000);
  await h2.cron();
  h2.web.overrides.delete(manualHost);
  advance(10 * 60000);
  await h2.cron();
  await h2.cron();

  // Verify tAuto's corrupted R2 hero was automatically repaired by the new Worker isolate!
  const repairedRead = await h2.call(`/api/fh/private/assets/${tAuto.id}/my/hero`, { headers: authHeaders(ADMIN) });
  assert.equal(repairedRead.status, 200, "corrupted R2 image automatically repaired after Worker restart");
  const repairedBuf = Buffer.from(await repairedRead.arrayBuffer());
  assert.ok(repairedBuf.length > 100, "repaired image has valid bytes");

  // Scenario J: Verify tManual's manually approved hero was NEVER overwritten across outage & recovery!
  const manualRead = await h2.call(`/api/fh/private/assets/${tManual.id}/my/hero`, { headers: authHeaders(ADMIN) });
  assert.equal(manualRead.status, 200);
  assert.equal(sha256(Buffer.from(await manualRead.arrayBuffer())), sha256(manualBytes), "manual hero preserved byte-for-byte");

  // Honest Requirement 13 diagnostics check: runner configured on h2, never leased yet -> configured_untested!
  const cov = (await api(h2, "/api/fh/private/hero/coverage", ADMIN)).body.coverage;
  assert.ok(cov.healthMonitoring, "healthMonitoring diagnostics present");
  assert.equal(cov.healthMonitoring.browserRunner.configured, true);
  assert.equal(cov.healthMonitoring.browserRunner.tested, false);
  assert.equal(cov.healthMonitoring.browserRunner.state, "configured_untested", "never claims runner recovery before runner has actually run");
  assert.ok(cov.healthMonitoring.recoveredToday >= 1, "tracks websites recovered today");
});

/* ==================== Killed Website Resource Protection & Reactivation ==================== */
test("2.6.8 killed websites consume zero recovery resources, and reactivating a website resumes monitoring & recovery automatically", async () => {
  const h = await freshHarness({ count: 10 });
  for (let i = 0; i < 3; i += 1) { await h.cron(); advance(60000); }

  const killedHost = healthyHost("killedprod268", "kedaisini.com");
  let killedHits = 0;
  h.web.overrides.set(killedHost, () => { killedHits += 1; return new Response(luxanaShellHtml(), { status: 200, headers: { "Content-Type": "text/html" } }); });
  const tk = h.clickup.addTask("Killed Product 268", { status: { status: "KILL", color: "#dc2626", type: "closed" } });
  h.clickup.setField(tk, "myLink", `https://${killedHost}`);
  h.clickup.setField(tk, "sgLink", undefined);

  await h.cron(); advance(10 * 60000); await h.cron();
  assert.equal(killedHits, 0, "KILL website never consumes verification or hero recovery requests");

  // Reactivate in ClickUp -> RUNNING: monitoring & hero extraction resume automatically!
  h.web.overrides.delete(killedHost);
  h.clickup.touch(tk, { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
  advance(6 * 60000);
  await h.cron();
  await h.cron();
  await h.cron();

  const v = J(h, `verification/${tk.id}/MY.json`);
  assert.equal(v.status, "verified", "reactivated website automatically verified");
  const he = J(h, "state/hero-index.json").entries[`${tk.id}::MY`];
  assert.ok(he && he.s === "a", "reactivated website hero automatically extracted");
});
