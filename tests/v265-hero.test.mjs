// PLNT FlipHub 2.6.5 (audit fixes) — regression tests for the COMPLETE browser hero import endpoint.
// Real visual evidence is sent through /api/fh/private/hero/upload, the image is stored in R2 and read back
// byte for byte. Covers the 2.6.5.0 use-before-declaration regression (HTTP 500), the unified visualMatch
// evidence contract, the review + administrator acceptance workflow, screenshot fallbacks, malformed evidence,
// and the approved image CDN allowlist. Mock ClickUp / Access / R2 — no live ClickUp task is touched.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createHarness, authHeaders } from "./server.mjs";
import { validateSafeUrl, assertSafeDestination, isUnsafeHost } from "./hero-render.mjs";

const WORKER = new URL("../integration/worker.js", import.meta.url).pathname;
const FRONTEND = new URL("../frontend", import.meta.url).pathname;
const ADMIN = "admin@plnt.test", HELMI = "helmi@plnt.test";
const ORIGIN = { Origin: "https://fliphub.test" };
const UPLOAD = "/api/fh/private/hero/upload";
const harness = (o) => createHarness(Object.assign({
  worker: WORKER, frontend: FRONTEND, count: 60,
  env: Object.assign({ FLIPHUB_PLAN: "paid", HERO_BATCH: "0", VERIFY_BATCH: "0", CLICKUP_WRITE_ENABLED: "1", CLICKUP_WRITE_ROLES: "admin" }, (o && o.env) || {})
}, o || {}));

async function api(h, path, email, body, method) {
  const isForm = body instanceof FormData;
  const res = await h.call(path, {
    method: method || (body ? "POST" : "GET"),
    headers: Object.assign({}, email ? authHeaders(email) : {}, body ? ORIGIN : {}, body && !isForm ? { "Content-Type": "application/json" } : {}),
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch (err) {}
  return { status: res.status, body: json, text };
}
const J = (h, k) => JSON.parse(h.bucket.textOf(k) || "null");

/* A real PNG-shaped byte string with explicit dimensions, so aspect ratios can be varied deliberately. */
function png(width, height, tag) {
  const size = 4096 + (tag || 0) * 7;
  const b = new Uint8Array(size);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  b[16] = (width >>> 24) & 255; b[17] = (width >>> 16) & 255; b[18] = (width >>> 8) & 255; b[19] = width & 255;
  b[20] = (height >>> 24) & 255; b[21] = (height >>> 16) & 255; b[22] = (height >>> 8) & 255; b[23] = height & 255;
  for (let i = 64; i < size; i += 1) b[i] = (i * 31 + (tag || 0) * 17) & 255;
  return b;
}
const sha = (b) => createHash("sha256").update(b).digest("hex");

function form(taskId, market, bytes, websiteUrl, extra) {
  const f = new FormData();
  Object.entries(Object.assign({
    taskId, market, source: "browser", method: "browser-render",
    sourceUrl: "https://cdn.luxana.app/builder/a/b/hero.png",
    websiteUrl, sha256: sha(bytes)
  }, extra || {})).forEach(([k, v]) => f.append(k, v));
  f.append("file", new Blob([bytes], { type: "image/png" }), "hero.png");
  return f;
}

/* Picks a hero-eligible product with a real MY link on an approved domain. */
function target(h) {
  const row = J(h, "state/links.json").items.find((r) => /^(running|ready)$/i.test(r[1]) && r[3] && /kedaisini|grabsini|ordersini/.test(r[3]));
  assert.ok(row, "the mock dataset provides an eligible product");
  return { id: row[0], url: row[3], key: row[0] + "::MY" };
}
async function readBack(h, url) {
  const res = await h.call(url, { headers: authHeaders(ADMIN) });
  assert.equal(res.status, 200, "the employee image route serves the stored object");
  return Buffer.from(await res.arrayBuffer());
}

test("2.6.5 fix: real visual evidence imports through the complete endpoint and reads back byte for byte", async () => {
  const h = await harness(); await h.cron();
  const t = target(h);
  const bytes = png(800, 800, 1);
  const res = await api(h, UPLOAD, ADMIN, form(t.id, "MY", bytes, t.url, {
    evidence: JSON.stringify({
      viewport: "390x844", finalUrl: t.url, inspectedUrl: t.url, sourceFrom: "network-inventory",
      visualMatch: { same: true, dHashDistance: 2, ssim: 0.971, diff: 4.2, ratioDiff: 0.01 }
    })
  }));
  assert.equal(res.status, 200, "no HTTP 500: evidence is parsed before it is used — " + res.text.slice(0, 200));
  assert.equal(res.body.success, true);
  assert.equal(res.body.method, "browser-render");
  const served = await readBack(h, res.body.url);
  assert.equal(Buffer.compare(served, Buffer.from(bytes)), 0, "the stored image is the original, unscaled and uncropped");
  const entry = J(h, "state/hero-index.json").entries[t.key];
  assert.equal(entry.s, "a", "the index entry is available (schema-3 short keys)");
  assert.equal(entry.me, "browser-render");
  assert.equal(entry.hs, sha(bytes).slice(0, 24));
  assert.ok(!entry.mn, "an automatic browser import is not a manual choice");
  assert.ok(J(h, `state/hero-evidence/${t.id}-MY.json`).sha256, "provenance is recorded");
});

test("2.6.5 fix: a verified portrait creative is NOT rejected only because the stored image was square", async () => {
  const h = await harness(); await h.cron();
  const t = target(h);
  const square = png(900, 900, 2);
  const first = await api(h, UPLOAD, ADMIN, form(t.id, "MY", square, t.url, { evidence: JSON.stringify({ visualMatch: null }) }));
  assert.equal(first.status, 200, first.text.slice(0, 200));
  const portrait = png(800, 1400, 3);
  const second = await api(h, UPLOAD, ADMIN, form(t.id, "MY", portrait, t.url, {
    evidence: JSON.stringify({ visualMatch: { same: true, dHashDistance: 4, ssim: 0.93, diff: 9.1, ratioDiff: 0.44 } })
  }));
  assert.equal(second.status, 200, "aspect drift alone must never block a confirmed match — " + second.text.slice(0, 200));
  assert.equal(second.body.replaced, true);
  const served = await readBack(h, second.body.url);
  assert.equal(Buffer.compare(served, Buffer.from(portrait)), 0);
  const entry = J(h, "state/hero-index.json").entries[t.key];
  assert.equal(entry.hs, sha(portrait).slice(0, 24), "the portrait creative is now the stored hero");
  assert.ok(entry.pk, "the previous version is kept in R2 and stays restorable");
  assert.ok(h.bucket.keys("products/").concat(h.bucket.keys("heroes/")).length >= 2, "no imported hero image was deleted");
});

test("2.6.5 fix: a genuine visual mismatch requires review instead of replacing a verified hero", async () => {
  const h = await harness(); await h.cron();
  const t = target(h);
  const verified = png(800, 800, 4);
  const first = await api(h, UPLOAD, ADMIN, form(t.id, "MY", verified, t.url, { evidence: JSON.stringify({ visualMatch: { same: true, ssim: 0.96, dHashDistance: 1 } }) }));
  assert.equal(first.status, 200, first.text.slice(0, 200));
  const before = await readBack(h, first.body.url);

  const uncertain = png(800, 800, 5);
  const res = await api(h, UPLOAD, ADMIN, form(t.id, "MY", uncertain, t.url, {
    evidence: JSON.stringify({ visualMatch: { same: false, dHashDistance: 41, ssim: 0.21, diff: 38.4, ratioDiff: 0.02 } })
  }));
  assert.equal(res.status, 409, "the uncertain candidate is refused, not applied — " + res.text.slice(0, 200));
  assert.equal(res.body.code, "VISUAL_MISMATCH_REVIEW");
  assert.equal(res.body.review, true);
  assert.ok(res.body.reviewUrl, "the administrator gets a route to inspect the held candidate");
  assert.ok(res.body.held, "the candidate is held in R2 under a review-only key");
  assert.ok(!/^products\/|^heroes\//.test(res.body.held), "a held candidate is never written to a serving key");

  // the verified hero is untouched and still served byte for byte
  const after = await readBack(h, first.body.url);
  assert.equal(Buffer.compare(before, after), 0, "the stored image was not replaced");
  const entry = J(h, "state/hero-index.json").entries[t.key];
  assert.equal(entry.s, "a", "the verified image stays available");
  assert.equal(entry.sp, 1, "it is marked uncertain for the Asset Library");
  assert.equal(entry.r, "VISUAL_SIMILARITY_LOW", "the reason is recorded (SSIM is evaluated before the hash distance)");
  assert.equal(entry.hs, sha(verified).slice(0, 24), "the index still points at the verified image");

  // administrator review: the held candidate is readable
  const doc = J(h, `state/hero-visual-review/${t.id}-MY.json`);
  assert.equal(doc.reason, "VISUAL_SIMILARITY_LOW");
  assert.equal(doc.proposed.hash, sha(uncertain).slice(0, 24));
  assert.ok(doc.previous && doc.previous.hash === sha(verified).slice(0, 24), "the previous version is recorded for restore");
  const proposed = await readBack(h, res.body.reviewUrl);
  assert.equal(Buffer.compare(proposed, Buffer.from(uncertain)), 0, "the review route serves the exact candidate bytes");
  assert.equal((await api(h, res.body.reviewUrl.replace("/api/fh/private/hero/proposed", "/api/fh/private/hero/proposed"), HELMI)).status, 403, "review is administrator only");

  // administrator acceptance promotes it through the same immutable save path
  const accept = await api(h, "/api/fh/private/hero/accept-proposed", ADMIN, { taskId: t.id, market: "MY" });
  assert.equal(accept.status, 200, accept.text.slice(0, 300));
  assert.equal(accept.body.success, true);
  assert.equal(accept.body.accepted, true);
  assert.equal(accept.body.replaced, true);
  const promoted = await readBack(h, accept.body.url);
  assert.equal(Buffer.compare(promoted, Buffer.from(uncertain)), 0, "the accepted candidate is now the stored hero");
  const accepted = J(h, "state/hero-index.json").entries[t.key];
  assert.equal(accepted.hs, sha(uncertain).slice(0, 24));
  assert.equal(accepted.pk, doc.previous.key, "the previous version stays restorable");
  assert.ok(!accepted.mn, "an accepted automatic candidate is still not a manual override");
  assert.equal(J(h, `state/hero-visual-review/${t.id}-MY.json`).accepted.by.length > 0, true, "the acceptance is recorded");
  assert.equal((await api(h, "/api/fh/private/hero/accept-proposed", HELMI, { taskId: t.id, market: "MY" })).status, 403, "only an administrator can accept");
});

test("2.6.5 fix: screenshot fallbacks and cross-market provenance still import successfully", async () => {
  const h = await harness(); await h.cron();
  const t = target(h);
  const bytes = png(390, 844, 6);
  const res = await api(h, UPLOAD, ADMIN, form(t.id, "MY", bytes, t.url, {
    method: "browser-screenshot", sourceUrl: "",
    evidence: JSON.stringify({ screenshotFallback: true, crossMarketFrom: "SG", viewport: "390x844" })
  }));
  assert.equal(res.status, 200, res.text.slice(0, 200));
  assert.equal(res.body.method, "browser-screenshot");
  const served = await readBack(h, res.body.url);
  assert.equal(Buffer.compare(served, Buffer.from(bytes)), 0);
  const ev = J(h, `state/hero-evidence/${t.id}-MY.json`);
  assert.equal(ev.screenshotFallback, true);
  assert.equal(ev.crossMarketFrom, "SG");
  assert.equal(J(h, "state/hero-index.json").entries[t.key].sf, "SG");
});

test("2.6.5 fix: malformed evidence never turns an import into HTTP 500", async () => {
  const h = await harness(); await h.cron();
  const t = target(h);
  const bytes = png(800, 800, 7);
  for (const bad of ["{not json", "[]", "null", "\"text\"", '{"visualMatch":"nope"}', '{"visualMatch":{"ssim":"high","dHashDistance":"far"}}']) {
    const res = await api(h, UPLOAD, ADMIN, form(t.id, "MY", bytes, t.url, { evidence: bad }));
    assert.notEqual(res.status, 500, "evidence " + bad + " must not crash the import: " + res.text.slice(0, 160));
    assert.ok(res.status === 200 || res.status === 409, "it is either imported or held for review: " + res.status);
  }
});

test("2.6.5 fix: browser-reported destinations are validated, approved image CDNs are not", async () => {
  const w = await import(WORKER);
  const env = {};
  const website = "https://shop.kedaisini.com/products/x";
  for (const ok of ["https://cdn.luxana.app/builder/a/b/hero.png", "https://db.luxana.my/uploads/x.webp", "https://shop.kedaisini.com/wp-content/uploads/x.png"]) {
    assert.equal(w.assertSafeRecoverySource(ok, env, website), ok, ok + " is an approved destination");
  }
  for (const bad of ["http://cdn.luxana.app/x.png", "https://169.254.169.254/latest/meta-data", "https://127.0.0.1/x.png", "https://10.0.0.5/x.png", "https://localhost/x.png", "https://user:pass@cdn.luxana.app/x.png", "https://cdn.luxana.app:8443/x.png", "https://evil.example.com/x.png", "", "ftp://cdn.luxana.app/x.png"]) {
    assert.throws(() => w.assertSafeRecoverySource(bad, env, website), /WorkerError|Error/, bad + " must be refused");
  }
  assert.equal(w.isUnsafeNetworkHost("metadata.google.internal"), true);
  assert.equal(w.isUnsafeNetworkHost("cdn.luxana.app"), false);
});

test("2.6.5 fix: the recovery utility accepts approved image CDN hosts while still blocking everything else", async () => {
  const imageHosts = ["cdn.luxana.app", "db.luxana.my"], domains = ["kedaisini.com", "grabsini.com", "ordersini.co"];
  const allowed = [
    "https://cdn.luxana.app/builder/a/b/hero.png",
    "https://db.luxana.my/uploads/2026/x.webp",
    "https://shop.kedaisini.com/wp-content/uploads/x.png"
  ];
  for (const u of allowed) {
    const check = validateSafeUrl(u, { allowedDomains: domains, approvedImageHosts: imageHosts });
    assert.equal(check.ok, true, u + " must be allowed: " + check.reason);
    const dns = await assertSafeDestination(u, { allowedDomains: domains, approvedImageHosts: imageHosts, skipDns: true });
    assert.equal(dns.ok, true, u + " must survive the destination check");
  }
  for (const u of ["https://evil.example.com/x.png", "http://169.254.169.254/latest/meta-data", "https://10.1.2.3/x.png", "https://cdn.luxana.app:8443/x.png", "https://user:pw@cdn.luxana.app/x.png"]) {
    assert.equal(validateSafeUrl(u, { allowedDomains: domains, approvedImageHosts: imageHosts }).ok, false, u + " must be blocked");
  }
  assert.equal(isUnsafeHost("localhost"), true);
  assert.equal(isUnsafeHost("cdn.luxana.app"), false);
});

test("2.6.5 fix: the evidence contract normalizes SSIM and dHash distance correctly", async () => {
  const w = await import(WORKER);
  const n = w.normalizeVisualEvidence(JSON.stringify({ visualMatch: { same: false, dHashDistance: 32, ssim: 0.55, diff: 20, ratioDiff: 0.3 } }));
  assert.equal(n.parsed, true);
  assert.equal(n.similarity, 0.55, "ssim is already normalized 0..1");
  assert.equal(n.dHashDistance, 32, "the raw bit distance is kept");
  assert.equal(n.hashDistance, 0.5, "32 of 64 bits = 0.5 — a raw distance is never compared as a ratio");
  const prev = { state: "available", key: "products/a/MY/hero.webp", hash: "aaa", width: 800, height: 800 };
  assert.equal(w.visualMismatchDecision(prev, { hash: "bbb", width: 800, height: 1400 }, n).review, true, "0.5 > 0.42 is uncertain");
  const mild = w.normalizeVisualEvidence(JSON.stringify({ visualMatch: { same: false, dHashDistance: 12, ssim: 0.81 } }));
  assert.equal(mild.hashDistance, 0.1875);
  assert.equal(w.visualMismatchDecision(prev, { hash: "bbb", width: 800, height: 800 }, mild).review, false, "a small difference inside tolerance is applied");
  assert.equal(w.visualMismatchDecision(prev, { hash: "bbb" }, w.normalizeVisualEvidence("not json")).review, false, "unparseable evidence is not a measurement");
  assert.equal(w.visualMismatchDecision(prev, { hash: "bbb" }, w.normalizeVisualEvidence(null)).measured, false);
  assert.equal(w.visualMismatchDecision(null, { hash: "bbb" }, n).review, false, "nothing stored means nothing to protect");
  assert.equal(w.visualMismatchDecision(Object.assign({}, prev, { manual: true }), { hash: "bbb" }, n).reason, "MANUAL_OVERRIDE");
});

test("2.6.5 fix: a held review never resets the automatic recovery queue or deletes R2 objects", async () => {
  const h = await harness(); await h.cron();
  const t = target(h);
  const verified = png(800, 800, 8);
  await api(h, UPLOAD, ADMIN, form(t.id, "MY", verified, t.url, { evidence: JSON.stringify({ visualMatch: { same: true, ssim: 0.95, dHashDistance: 2 } }) }));
  const keysBefore = h.bucket.keys("products/").concat(h.bucket.keys("heroes/")).length;
  const indexBefore = J(h, "state/hero-index.json");
  const res = await api(h, UPLOAD, ADMIN, form(t.id, "MY", png(800, 800, 9), t.url, { evidence: JSON.stringify({ visualMatch: { same: false, ssim: 0.12, dHashDistance: 55 } }) }));
  assert.equal(res.status, 409);
  assert.ok(h.bucket.keys("products/").concat(h.bucket.keys("heroes/")).length >= keysBefore, "no stored hero image was deleted");
  const indexAfter = J(h, "state/hero-index.json");
  assert.ok(Object.keys(indexAfter.entries).length >= Object.keys(indexBefore.entries).length, "the recovery index was not cleared");
  assert.equal(indexAfter.entries[t.key].hs, sha(verified).slice(0, 24), "the verified image is still the active one");
  assert.ok(indexAfter.schema === indexBefore.schema, "the index schema is untouched");
  await h.cron();
  assert.equal(J(h, "state/hero-index.json").entries[t.key].hs, sha(verified).slice(0, 24), "a background tick does not undo the review");
});
