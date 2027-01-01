// PLNT FlipHub 2.6.6b — unit & integration tests for the final corrective patch:
//  1. Board incremental rendering (no 200-task cap) & parent-lane drag-and-drop resolution.
//  2. Strict server-side field allowlist for marketer task creation (protected fields & impersonation blocked, admin intact).
//  3. Hero recovery diagnostics: explicit recoveryStages, browserRequired counts, R2 validation & public delivery verification.
//  4. browser_required jobs stop repeating static extraction automatically.
//  5. Dual image verification through BOTH the private image route and the public customer worker image route.
//  6. Accessible fallback pagination in public-portal when IntersectionObserver is unavailable (no Load More button).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createHarness, authHeaders } from "./server.mjs";
import { publicPidFor, verifyPublicDelivery } from "./hero-recover.mjs";
import publicWorker from "../integration/public-worker.js";

const ROOT = new URL("..", import.meta.url).pathname;
const WORKER = new URL("../integration/worker.js", import.meta.url).pathname;
const FRONTEND = new URL("../frontend", import.meta.url).pathname;
const PORTAL = new URL("../public-portal", import.meta.url).pathname;
const ADMIN = "admin@plnt.test", HELMI = "helmi@plnt.test", FARAH = "farah@plnt.test";
const ORIGIN = { Origin: "https://fliphub.test" };
const ROLES = {
  [ADMIN]: { role: "admin", name: "Amir Admin" },
  [HELMI]: { role: "marketer", name: "Helmi", marketerKey: "helmi" },
  [FARAH]: { role: "website_team", name: "Farah", teamMemberKey: "farah" }
};

const harness = (env, count) => createHarness({
  worker: WORKER, frontend: FRONTEND, count: count || 50,
  env: Object.assign({
    FLIPHUB_PLAN: "paid", HERO_BATCH: "0", VERIFY_BATCH: "200", TICK_FETCH_BUDGET: "2000",
    CLICKUP_WRITE_ENABLED: "1", CLICKUP_WRITE_ROLES: "admin", CLICKUP_CREATE_ROLES: "admin,marketer",
    PUBLIC_AUTO_PUBLISH: "1", FLIPHUB_EMPLOYEE_ROLES: JSON.stringify(ROLES)
  }, env || {})
});

async function api(h, p, email, body, method) {
  const isForm = body instanceof FormData;
  const res = await h.call(p, {
    method: method || (body ? "POST" : "GET"),
    headers: Object.assign({}, email ? authHeaders(email) : {}, body ? ORIGIN : {}, body && !isForm ? { "Content-Type": "application/json" } : {}),
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch (err) {}
  return { status: res.status, body: json, text };
}

function png(width, height, tag) {
  const size = 4096 + (tag || 0) * 13;
  const b = new Uint8Array(size);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  b[16] = (width >>> 24) & 255; b[17] = (width >>> 16) & 255; b[18] = (width >>> 8) & 255; b[19] = width & 255;
  b[20] = (height >>> 24) & 255; b[21] = (height >>> 16) & 255; b[22] = (height >>> 8) & 255; b[23] = height & 255;
  for (let i = 64; i < size; i += 1) b[i] = (i * 29 + (tag || 0) * 19) & 255;
  return b;
}
const sha = (b) => createHash("sha256").update(b).digest("hex");
const J = (h, k) => JSON.parse(h.bucket.textOf(k) || "null");

/* ============================== 1 & 2. Board incremental rendering & DnD ============================== */
test("2.6.6b Board: removes 200-task cap, renders columns incrementally and resolves parent .fh-lane on drop", () => {
  const src = fs.readFileSync(path.join(ROOT, "frontend/assets/js/tasksviews.js"), "utf8");
  assert.ok(!src.includes("lane.items.slice(0, 200)"), "200-task hard cap is removed from Board lanes");
  assert.ok(src.includes("BOARD_LANE_PAGE"), "Board lanes render in bounded chunks");
  assert.ok(src.includes("bindLaneIncremental"), "each scrollable column has its own incremental renderer");
  assert.ok(src.includes("fh-lane-sentinel"), "each column mounts a scroll sentinel when more cards exist");
  assert.ok(src.includes("root: bodyEl"), "IntersectionObserver observes relative to the column's own scroll container");
  assert.ok(src.includes("function resolveLane(target)"), "drop resolves the parent .fh-lane element");
  assert.ok(src.includes('laneEl.getAttribute("data-fh-lane-status")'), "reads data-fh-lane-status from the parent .fh-lane, not the inner drop target");
  assert.ok(src.includes("resolveStatusName(nextStatus)"), "maps status key to real ClickUp status name");
});

/* ============================== 3. Strict marketer creation field allowlist ============================== */
test("2.6.6b marketer create allowlist: rejects protected fields & impersonation while allowing valid marketer fields", async () => {
  const { marketerCreateAllowedFields } = await import(WORKER);
  const allowed = marketerCreateAllowedFields();
  assert.ok(allowed.includes("name") && allowed.includes("sku") && allowed.includes("niche") && allowed.includes("remarks"));
  for (const blocked of ["status", "website_assignee", "state_status", "html_order_form", "pixel_order_form", "tags", "due_date", "start_date", "public_approved"]) {
    assert.ok(!allowed.includes(blocked), blocked + " must NOT be in marketer create allowlist");
  }

  const h = await harness();
  await h.cron();

  // Protected fields must be rejected with 403 FORBIDDEN_CREATE_FIELD
  const protectedCases = [
    { name: "Bad Status", status: "RUNNING" },
    { name: "Bad Assignee", website_assignee: ["11"] },
    { name: "Bad State", state_status: "MY" },
    { name: "Bad HTML Flag", html_order_form: true },
    { name: "Bad Pixel Flag", pixel_order_form: true },
    { name: "Bad Tags", tags: ["launch"] },
    { name: "Bad Due Date", due_date: Date.now() + 86400000 },
    { name: "Bad Unknown", public_approved: true }
  ];
  for (let i = 0; i < protectedCases.length; i += 1) {
    const res = await api(h, "/api/fh/private/task/create", HELMI, { requestId: `req-266b-prot-${String(i).padStart(4, "0")}`, changes: protectedCases[i] });
    assert.equal(res.status, 403, `case ${i} must be rejected: ${res.text}`);
    assert.equal(res.body.code, "FORBIDDEN_CREATE_FIELD", `case ${i} code: ${res.text}`);
  }

  // Impersonating another marketer must be rejected with 403 IMPERSONATION_NOT_ALLOWED
  const imp1 = await api(h, "/api/fh/private/task/create", HELMI, { requestId: "req-266b-imp-0001", changes: { name: "Impersonate Qi", marketerIds: ["101408963"] } });
  assert.equal(imp1.status, 403);
  assert.equal(imp1.body.code, "IMPERSONATION_NOT_ALLOWED");
  const imp2 = await api(h, "/api/fh/private/task/create", HELMI, { requestId: "req-266b-imp-0002", changes: { name: "Impersonate Both", marketerIds: ["294686500", "101408963"] } });
  assert.equal(imp2.status, 403);
  assert.equal(imp2.body.code, "IMPERSONATION_NOT_ALLOWED");

  // Valid marketer creation succeeds and is auto-assigned to Helmi's verified ClickUp user ID (294686500)
  const ok = await api(h, "/api/fh/private/task/create", HELMI, {
    requestId: "req-266b-ok-0001",
    changes: { name: "Helmi Valid 2.6.6b", sku: "H-266B", description: "Launch brief", remarks: "First batch" }
  });
  assert.ok([200, 201].includes(ok.status), ok.text);
  assert.equal(ok.body.created, true);
  assert.ok(ok.body.task && ok.body.task.id);
  assert.ok((ok.body.task.marketers || []).some((m) => m.key === "helmi" && String(m.id) === "294686500"), "assigned to Helmi's real verified ClickUp ID");

  // Marketer STILL cannot edit existing tasks
  const edit = await api(h, "/api/fh/private/task/update", HELMI, { taskId: ok.body.task.id, changes: { name: "Edited By Marketer" } });
  assert.equal(edit.status, 403);
  assert.equal(edit.body.code, "WRITE_ROLE_NOT_ALLOWED");

  // Task options for authorized marketer returns createOnly options without edit rights
  const opts = await api(h, "/api/fh/private/task/options", HELMI);
  assert.equal(opts.status, 200);
  assert.equal(opts.body.canWrite, false);
  assert.equal(opts.body.canCreate, true);
  assert.equal(opts.body.createOnly, true);
  assert.deepEqual(opts.body.writableFields, []);
  assert.ok(opts.body.createFields.includes("name") && !opts.body.createFields.includes("status") && !opts.body.createFields.includes("website_assignee"));
  assert.equal(opts.body.marketers.length, 1);
  assert.equal(opts.body.marketers[0].key, "helmi");
  assert.deepEqual(opts.body.websiteUsers, []);

  // Administrator retains full creation permissions (including status & tags)
  const adminOk = await api(h, "/api/fh/private/task/create", ADMIN, {
    requestId: "req-266b-adm-0001",
    changes: { name: "Admin Full 2.6.6b", status: "READY", tags: ["launch"], marketerIds: ["101408963"] }
  });
  assert.ok([200, 201].includes(adminOk.status), adminOk.text);
  assert.equal(adminOk.body.created, true);
  assert.equal(String(adminOk.body.task.status).toUpperCase(), "READY");
});

/* ============================== 4 & 5. Hero diagnostics & browser_required retry stop ============================== */
test("2.6.6b heroDue: browser_required jobs do not repeat unsuccessful static extraction automatically", async () => {
  const { heroDue } = await import(WORKER);
  const url = "https://jsapp.kedaisini.com/";
  const now = Date.now();
  const future = now + 45 * 86400000; // 45 days later

  const jsEntry = {
    state: "unavailable", reason: "CLIENT_RENDERED", browser_required: true, attempts: 2,
    website_url: url, checked_at: new Date(now - 30 * 86400000).toISOString(), next_attempt_at: null
  };
  assert.equal(heroDue(jsEntry, url, future, {}), false, "must NOT repeat static extraction even 45 days later");

  const reviewEntry = {
    state: "review", reason: "AMBIGUOUS", browser_required: true, attempts: 2,
    website_url: url, checked_at: new Date(now - 30 * 86400000).toISOString(), next_attempt_at: null
  };
  assert.equal(heroDue(reviewEntry, url, future, {}), false, "review browser_required job stays queued for browser utility");

  // Explicit admin retry or a changed website URL re-enables extraction
  assert.equal(heroDue(Object.assign({}, jsEntry, { retry_requested: true }), url, now, {}), true, "admin retry still works");
  assert.equal(heroDue(jsEntry, "https://newsite.kedaisini.com/", now, {}), true, "changed website URL re-triggers check");
});

test("2.6.6b diagnostics: heroCoverageReport returns explicit recoveryStages, browserRequired, r2Validation & publicDelivery", async () => {
  const h = await harness();
  await h.cron();
  const links = J(h, "state/links.json").items;
  const runningLinks = links.filter((r) => /^running$/i.test(r[1]) && r[3] && /kedaisini|grabsini|ordersini/.test(r[3]));
  assert.ok(runningLinks.length >= 3, "need at least 3 RUNNING products in mock dataset");

  const [tValid, tBroken, tBrowser] = runningLinks;
  // 1) Upload a real valid PNG for tValid
  const validBytes = png(800, 1000, 11);
  const f1 = new FormData();
  f1.append("taskId", tValid[0]); f1.append("market", "MY"); f1.append("source", "browser"); f1.append("method", "browser-render");
  f1.append("sourceUrl", "https://cdn.luxana.app/builder/a/b/valid.png"); f1.append("websiteUrl", tValid[3]); f1.append("sha256", sha(validBytes));
  f1.append("file", new Blob([validBytes], { type: "image/png" }), "hero.png");
  const up = await api(h, "/api/fh/private/hero/upload", ADMIN, f1);
  assert.equal(up.status, 200, up.text);

  // 2) Inject a broken R2 reference for tBroken and a browser_required record for tBrowser into hero-index
  const hIdx = J(h, "state/hero-index.json") || { schema: 3, entries: {} };
  hIdx.entries[`${tBroken[0]}::MY`] = { s: "a", k: `products/missing/${tBroken[0]}/MY/hero.png`, f: "png", w: tBroken[3], lv: 6 };
  hIdx.entries[`${tBrowser[0]}::MY`] = { s: "u", r: "CLIENT_RENDERED", a: 2, br: 1, w: tBrowser[3], lv: 6 };
  await h.bucket.put("state/hero-index.json", JSON.stringify(hIdx));

  // Trigger cron so public publication runs
  await h.cron();

  const covRes = await api(h, "/api/fh/private/hero/coverage", ADMIN);
  assert.equal(covRes.status, 200, covRes.text);
  const cov = covRes.body.coverage;

  // Explicit recoveryStages
  assert.equal(typeof cov.recoveryStages, "object");
  for (const k of ["pendingInspection", "staticExtractionFailed", "browserRequired", "imageRecovered", "awaitingPublication", "manualReviewRequired", "missingR2Object", "publicDeliveryFailed", "externalOriginFailure", "noValidWebsite"]) {
    assert.equal(typeof cov.recoveryStages[k], "number", "recoveryStages." + k);
  }
  assert.ok(cov.browserRequired >= 1, "browserRequired count tracks CLIENT_RENDERED job");
  assert.equal(cov.stages.browserRequired, cov.browserRequired);
  assert.ok(cov.browserRequiredItems.some((x) => x.id === tBrowser[0]), "browserRequiredItems lists the job");

  // Explicit R2 validation
  assert.ok(cov.r2Validation.checkedObjects >= 2);
  assert.ok(cov.r2Validation.validObjects >= 1);
  assert.ok(cov.r2Validation.missingObjects >= 1, "detects missing R2 object directly from bucket listing");
  assert.ok(cov.r2Validation.brokenKeys.some((x) => x.id === tBroken[0]), "brokenKeys identifies the missing object");

  // Explicit public delivery verification
  assert.equal(cov.publicDelivery.publicationEnabled, true);
  assert.equal(cov.publicDelivery.generationMatch, true);
  assert.ok(cov.publicDelivery.verifiedDeliverable >= 1, "valid published image is verified deliverable");
});

/* ============================== 7. Dual route verification (private + public customer worker) ============================== */
test("2.6.6b dual verification: recovered RUNNING hero is verified byte-for-byte on BOTH private and public customer routes", async () => {
  const h = await harness();
  await h.cron(); await h.cron();
  const pub0 = J(h, "public/catalogue.json");
  const pubPids = new Set((pub0 && pub0.products || []).map((p) => p.pid));
  const links = J(h, "state/links.json").items;
  const target = links.find((r) => /^running$/i.test(r[1]) && r[3] && /kedaisini|grabsini|ordersini/.test(r[3]) && pubPids.has(publicPidFor(r[0])));
  assert.ok(target, "found a verified, published RUNNING product with approved MY link");
  const bytes = png(720, 1280, 21);
  const expectedSha = sha(bytes);

  // 1) Import via private Worker upload endpoint
  const form = new FormData();
  form.append("taskId", target[0]); form.append("market", "MY"); form.append("source", "browser"); form.append("method", "browser-render");
  form.append("sourceUrl", "https://cdn.luxana.app/builder/a/b/portrait.png"); form.append("websiteUrl", target[3]); form.append("sha256", expectedSha);
  form.append("evidence", JSON.stringify({ viewport: "390x844", visualMatch: { same: true, ssim: 0.96, dHashDistance: 2 } }));
  form.append("file", new Blob([bytes], { type: "image/png" }), "hero.png");
  const up = await api(h, "/api/fh/private/hero/upload", ADMIN, form);
  assert.equal(up.status, 200, up.text);

  // 2) Verify PRIVATE image route returns exact original bytes
  const privRes = await h.call(up.body.url, { headers: authHeaders(ADMIN) });
  assert.equal(privRes.status, 200);
  const privBuf = Buffer.from(await privRes.arrayBuffer());
  assert.equal(sha(privBuf), expectedSha, "private image route returns exact stored bytes");

  // 3) Run scheduled tick so public/catalogue.json and public/images.json publish the updated generation
  await h.cron();

  // 4) Verify PUBLIC customer worker route via hero-recover.mjs verifyPublicDelivery()
  const pubEnv = { FLIPHUB_ASSETS: h.bucket };
  const pubFetch = (urlStr, init) => publicWorker.fetch(new Request(urlStr, init), pubEnv);
  const verified = await verifyPublicDelivery("https://public.fliphub.test", target[0], expectedSha, pubFetch);
  assert.equal(verified.ok, true, "public customer route verification succeeded: " + JSON.stringify(verified));
  assert.equal(verified.status, "VERIFIED");
  assert.equal(verified.pid, publicPidFor(target[0]));
  assert.equal(verified.exactMatch, true, "public customer image route returns the exact recovered PNG bytes");
});

/* ============================== 8. Portal accessible fallback pagination ============================== */
test("2.6.6b portal: accessible fallback pagination exists only when IntersectionObserver is unavailable, without Load More", () => {
  const js = fs.readFileSync(path.join(PORTAL, "assets/portal.js"), "utf8");
  assert.ok(!js.includes('id="pub-more"'), "Load More button is NOT restored");
  assert.ok(!js.includes("loadMore:"), "Load More string is removed");
  assert.ok(js.includes("function renderFallbackPager("), "fallback pager helper exists");
  assert.ok(js.includes('pub-fallback-pager'), "accessible nav element id present");
  assert.ok(js.includes('aria-current="page"'), "current page marked accessibly");
  assert.ok(js.includes('aria-live="polite"'), "page status announced politely");
  assert.ok(js.includes('if (hasIO || !allNow || totalPages <= 1)'), "fallback pager stays hidden whenever IntersectionObserver is available");
  const css = fs.readFileSync(path.join(PORTAL, "assets/portal.css"), "utf8");
  assert.ok(css.includes(".pub-pager"), "fallback pager styles exist");
});
