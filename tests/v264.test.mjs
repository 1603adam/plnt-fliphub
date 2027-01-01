// PLNT FlipHub 2.6.4 — unit & integration tests for Visual Hero Recovery security/vision/prioritization,
// AVIF support, screenshot fallback & cross-market provenance, audit_existing bulk recovery, coverage diagnostics,
// task comments endpoint (on-demand, gated, never stored in R2 snapshot), and repository cleanup / version consistency.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { createHarness, authHeaders } from "./server.mjs";
import { isPrivateOrUnsafeIp, isUnsafeHost, validateSafeUrl, isApprovedImageUrl, firstPrincipal, hammingHex, compareSignatures } from "./hero-render.mjs";
import { planJobs, parseArgs } from "./hero-recover.mjs";

const WORKER = new URL("../integration/worker.js", import.meta.url).pathname;
const FRONTEND = new URL("../frontend", import.meta.url).pathname;
const ADMIN = "admin@plnt.test", HELMI = "helmi@plnt.test", ORIGIN = { Origin: "https://fliphub.test" };
const harness = (o) => createHarness(Object.assign({ worker: WORKER, frontend: FRONTEND, count: 60 }, o, { env: Object.assign({ FLIPHUB_PLAN: "paid", HERO_BATCH: "0", VERIFY_BATCH: "0" }, (o && o.env) || {}) }));
async function api(h, path, email, body, method) {
  const form = body instanceof FormData;
  const res = await h.call(path, {
    method: method || (body ? "POST" : "GET"),
    headers: Object.assign({}, email ? authHeaders(email) : {}, body ? ORIGIN : {}, body && !form ? { "Content-Type": "application/json" } : {}),
    body: body ? (form ? body : JSON.stringify(body)) : undefined
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch (err) {}
  return { status: res.status, body: json, text };
}
const J = (h, k) => JSON.parse(h.bucket.textOf(k) || "null");
const PNG = (n) => { const b = new Uint8Array(5000 + n); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 3, 32, 0, 0, 5, 0]); b[200] = n; return b; };
const form = (t, m, bytes, url, extra) => {
  const f = new FormData();
  Object.entries(Object.assign({ taskId: t.id, market: m, source: "browser", method: "browser-render", sourceUrl: "https://cdn.luxana.app/builder/a/b/x.png", websiteUrl: url, sha256: createHash("sha256").update(bytes).digest("hex") }, extra || {})).forEach(([k, v]) => f.append(k, v));
  f.append("file", new Blob([bytes], { type: "image/png" }), "hero.png");
  return f;
};

/* ---------------- §9 URL / IP / Domain security ---------------- */
test("hero security: private IPs, loopback, link-local, metadata, unsafe protocols and unapproved domains are blocked", () => {
  for (const ip of ["127.0.0.1", "10.0.0.1", "172.16.5.10", "192.168.1.25", "169.254.169.254", "0.0.0.0", "::1", "::ffff:127.0.0.1", "fe80::1", "fc00::1"]) {
    assert.equal(isPrivateOrUnsafeIp(ip), true, "IP should be blocked: " + ip);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "104.21.45.1"]) assert.equal(isPrivateOrUnsafeIp(ip), false, "public IP allowed: " + ip);
  for (const h of ["localhost", "foo.localhost", "printer.local", "db.internal", "metadata.google.internal", "2130706433", "0x7f000001"]) {
    assert.equal(isUnsafeHost(h), true, "host should be blocked: " + h);
  }
  for (const u of ["http://127.0.0.1/", "http://169.254.169.254/latest/meta-data/", "file:///etc/passwd", "javascript:alert(1)", "https://user:pass@kedaisini.com/", "https://evil.example.com/", "https://kedaisini.com:8443/"]) {
    assert.equal(validateSafeUrl(u, { allowedDomains: ["kedaisini.com"] }).ok, false, "URL blocked: " + u);
  }
  assert.equal(validateSafeUrl("https://shop.kedaisini.com/", { allowedDomains: ["kedaisini.com"] }).ok, true);
  assert.equal(isApprovedImageUrl("https://cdn.luxana.app/a.webp"), true);
  assert.equal(isApprovedImageUrl("https://db.luxana.my/a.png"), true);
  assert.equal(isApprovedImageUrl("https://evil.example/a.png"), false);
  assert.equal(isApprovedImageUrl("https://assets.kedaisini.com/img.png", null, null, "https://shop.kedaisini.com/"), true);
});

/* ---------------- Stage B/E composite hero & overlay exclusion ---------------- */
test("hero visual logic: composite opening section detected; cookie/countdown/buyer overlays excluded", () => {
  const overlays = [
    { kind: "img", url: "https://shop.kedaisini.com/cookie.png", top: 10, left: 0, width: 390, height: 180, naturalWidth: 600, naturalHeight: 300, popup: true, floating: false, header: false },
    { kind: "img", url: "https://shop.kedaisini.com/buyer.png", top: 0, left: 0, width: 300, height: 300, naturalWidth: 600, naturalHeight: 600, popup: false, floating: true, header: false }
  ];
  const pair = [
    { kind: "img", url: "https://shop.kedaisini.com/left.png", top: 120, left: 12, width: 150, height: 180, naturalWidth: 600, naturalHeight: 720, popup: false, floating: false, header: false },
    { kind: "img", url: "https://shop.kedaisini.com/right.png", top: 125, left: 175, width: 150, height: 180, naturalWidth: 600, naturalHeight: 720, popup: false, floating: false, header: false }
  ];
  const res = firstPrincipal(overlays.concat(pair), { vw: 390, vh: 844 });
  assert.equal(res.pick.kind, "composite");
  assert.ok(res.compositeRect && res.compositeRect.width >= 300 && res.compositeRect.parts === 2);
  assert.ok(res.notes.includes("composite-hero-section"));
  assert.equal(res.review, true);
});

/* ---------------- Stage D perceptual signature comparison ---------------- */
test("hero perceptual comparison: dHash + SSIM distinguish identical/near-identical from different artwork", () => {
  assert.equal(hammingHex("0000000000000000", "0000000000000000"), 0);
  assert.equal(hammingHex("0000000000000000", "000000000000000f"), 4);
  const a = { dHash: "0123456789abcdef", rgb: Array(576 * 3).fill(120), grey: Array(576).fill(120), ratio: 1 };
  const b = { dHash: "0123456789abcdef", rgb: Array(576 * 3).fill(122), grey: Array(576).fill(122), ratio: 1 };
  const c = { dHash: "fedcba9876543210", rgb: Array.from({ length: 576 * 3 }, (_, i) => (i % 2 ? 240 : 10)), grey: Array.from({ length: 576 }, (_, i) => (i % 2 ? 240 : 10)), ratio: 1.8 };
  assert.equal(compareSignatures(a, b).same, true);
  assert.equal(compareSignatures(a, c).same, false);
});

/* ---------------- §8 prioritization, unbuilt & broken modes ---------------- */
test("recovery plan 2.6.4: published RUNNING first, READY interleaved, archived excluded by default, unbuilt excluded", () => {
  const T = (id, status, opts = {}) => ({
    id, name: id, status, public_published: Boolean(opts.pub), date_updated: opts.date || "2026-12-01",
    website_assignees: [{ name: "Hasnul" }],
    markets: { MY: { url: opts.noUrl ? null : `https://${id}.kedaisini.com/`, verify: opts.verified ? { status: "verified" } : {}, hero: opts.hero || {} }, SG: { url: null } }
  });
  const list = [
    T("unbuilt1", "REQUEST", { noUrl: true }),
    T("unbuilt2", "IN PLANNING", { noUrl: true }),
    T("arch1", "COMPLETE"),
    T("runPlain", "RUNNING", { date: "2026-12-20" }),
    T("runPub", "RUNNING", { pub: true, verified: true, date: "2026-12-01" }),
    T("ready1", "READY", { date: "2026-12-25" }),
    T("pause1", "PAUSE", { date: "2026-12-28" }),
    T("broken1", "READY", { hero: { state: "available", hero_url: "/x", reason: "MISSING_R2_OBJECT" } })
  ];
  const ids = (argv) => planJobs(list, parseArgs(argv)).map((j) => j.id);
  const def = ids([]);
  assert.ok(!def.includes("unbuilt1") && !def.includes("unbuilt2") && !def.includes("arch1"));
  assert.equal(def[0], "runPub", "published RUNNING prioritized ahead of unverified RUNNING");
  assert.ok(def.indexOf("ready1") < 4, "READY is interleaved and not starved");
  assert.ok(ids(["--include-archived"]).includes("arch1"));
  assert.deepEqual(ids(["--only", "broken"]), ["broken1"]);
  assert.equal(parseArgs(["--allow-domains", "extra.example"]).allowDomains[0], "extra.example");
});

/* ---------------- Screenshot fallback provenance, audit_existing & coverage diagnostics ---------------- */
test("worker 2.6.4: screenshot fallback provenance, cross-market provenance, audit_existing & unresolved diagnostics", async () => {
  const h = await harness({ count: 60, env: { CLICKUP_WRITE_ENABLED: "1", PUBLIC_AUTO_PUBLISH: "1" } });
  await h.cron();
  const links = J(h, "state/links.json").items;
  const ready = links.find((r) => /^ready$/i.test(r[1]) && r[3] && /kedaisini|grabsini|ordersini/.test(r[3]));
  const task = { id: ready[0] }, url = ready[3], bytes = PNG(5);
  const res = await api(h, "/api/fh/private/hero/upload", ADMIN, form(task, "MY", bytes, url, {
    method: "browser-screenshot",
    sourceUrl: "",
    evidence: JSON.stringify({ screenshotFallback: true, crossMarketFrom: "SG", viewport: "390x844" })
  }));
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.method, "browser-screenshot");
  const ev = J(h, `state/hero-evidence/${task.id}-MY.json`);
  assert.equal(ev.screenshotFallback, true);
  assert.equal(ev.crossMarketFrom, "SG");
  const idxEntry = J(h, "state/hero-index.json").entries[`${task.id}::MY`];
  assert.equal(idxEntry.me, "browser-screenshot");
  assert.equal(idxEntry.sf, "SG");
  const cov = (await api(h, "/api/fh/private/hero/coverage", ADMIN)).body.coverage;
  assert.equal(cov.stages.screenshotFallbacks, 1);
  assert.equal(typeof cov.stages.processing, "number");
  assert.equal(typeof cov.stages.websiteNotBuilt, "number");
  assert.ok(Array.isArray(cov.unresolvedItems));
  // audit_existing queues automatic images for reassessment without deleting R2 objects or touching manual choices
  const keysBefore = h.bucket.keys("products/").length + h.bucket.keys("heroes/").length;
  const audit = await api(h, "/api/fh/private/hero/recover", ADMIN, { mode: "audit_existing", limit: 10 });
  assert.equal(audit.status, 202, audit.text);
  assert.ok(audit.body.queued >= 1);
  assert.equal(h.bucket.keys("products/").length + h.bucket.keys("heroes/").length, keysBefore, "audit never deletes stored R2 objects");
  // manual upload stays protected
  const manual = new FormData();
  manual.append("taskId", task.id); manual.append("market", "MY"); manual.append("file", new Blob([PNG(9)], { type: "image/png" }), "manual.png");
  assert.equal((await api(h, "/api/fh/private/hero/upload", ADMIN, manual)).status, 200);
  const audit2 = await api(h, "/api/fh/private/hero/recover", ADMIN, { mode: "audit_existing", limit: 10, restart: true });
  assert.equal(audit2.status, 202);
  assert.ok(audit2.body.skipped >= 1, "manual override skipped during audit_existing");
});

/* ---------------- §18 Task comments endpoint (gated, sanitized, never in R2 snapshot) ---------------- */
test("worker 2.6.4: task comments endpoint is write-gated, sanitized, handles 403 honestly, never stored in snapshot", async () => {
  const h = await harness({ count: 20, env: { CLICKUP_WRITE_ENABLED: "1", CLICKUP_WRITE_ROLES: "admin" } });
  await h.cron();
  const t = h.clickup.tasks[0];
  // Unauthorized marketer cannot post
  const denied = await api(h, "/api/fh/private/task/comments", HELMI, { taskId: t.id, text: "nope" });
  assert.ok(denied.status === 403);
  // Admin can post & read back
  const posted = await api(h, "/api/fh/private/task/comments", ADMIN, { taskId: t.id, text: "Semak banner utama\nTerima kasih" });
  assert.equal(posted.status, 201, posted.text);
  const got = await api(h, `/api/fh/private/task/comments?id=${encodeURIComponent(t.id)}`, ADMIN);
  assert.equal(got.status, 200);
  assert.equal(got.body.supported, true);
  assert.equal(got.body.canPost, true);
  assert.equal(got.body.comments[0].text, "Semak banner utama\nTerima kasih");
  // Comments never leak into snapshot or task detail JSON
  const snap = await api(h, "/api/fh/private/snapshot", ADMIN);
  assert.ok(!snap.text.includes("Semak banner utama"), "comments are never stored in snapshot");
  const detail = await api(h, `/api/fh/private/task?id=${encodeURIComponent(t.id)}`, ADMIN);
  assert.ok(!detail.text.includes("Semak banner utama"), "comments are never embedded in /private/task");
  // When ClickUp refuses comment scope with 403, API returns honest unsupported state
  h.clickup.commentsForbidden = true;
  const refused = await api(h, `/api/fh/private/task/comments?id=${encodeURIComponent(t.id)}`, ADMIN);
  assert.equal(refused.status, 200);
  assert.equal(refused.body.supported, false);
  assert.equal(refused.body.reason, "CLICKUP_WRITE_FORBIDDEN");
  assert.deepEqual(refused.body.comments, []);
});

/* ---------------- Cleanup & version consistency ---------------- */
test("release 2.6.4: version matches everywhere and obsolete SVG files are removed while logo-mark stays", async () => {
  const h = await harness();
  const health = (await api(h, "/api/fh/health")).body;
  assert.equal(health.version, "2.6.6");
  assert.equal(fs.existsSync(new URL("../frontend/assets/images/logos/logo-mark.svg", import.meta.url)), true);
  for (const gone of ["backgrounds/pattern.svg", "branding/favicon.svg", "branding/logo.svg", "branding/mark.svg", "icons/qa.svg", "icons/hero.svg", "logos/logo-full.svg", "placeholder/hero-pending.svg", "placeholder/site-unavailable.svg"]) {
    assert.equal(fs.existsSync(new URL(`../frontend/assets/images/${gone}`, import.meta.url)), false, "should be cleaned up: " + gone);
  }
});
