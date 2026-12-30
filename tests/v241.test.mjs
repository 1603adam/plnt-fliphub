// PLNT FlipHub 2.4.1 — regression tests for the remaining production defects (node --test).
// Uses the real integration/worker.js with the local mock harness. Results are not production verification.
import test from "node:test";
import assert from "node:assert/strict";
import { createHarness, authHeaders } from "./server.mjs";
import { websiteKey, sameWebsite, upgradeHttpsImage } from "../integration/worker.js";

const WORKER = new URL("../integration/worker.js", import.meta.url).pathname;
const FRONTEND = new URL("../frontend", import.meta.url).pathname;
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

async function fresh(count) {
  offset = 0;
  return createHarness({ worker: WORKER, frontend: FRONTEND, count: count || 40, env: Object.assign({}, PAID) });
}
async function api(h, p, email, init) {
  init = init || {};
  const r = await h.call(p, Object.assign({}, init, { headers: Object.assign({}, email ? authHeaders(email) : {}, init.headers || {}) }));
  const text = await r.text();
  let body = null;
  try { body = JSON.parse(text); } catch (e) {}
  return { status: r.status, headers: r.headers, body, text };
}
function feed(h) { return JSON.parse(h.bucket.textOf("public/catalogue.json") || "{}"); }
function images(h) { return JSON.parse(h.bucket.textOf("public/images.json") || "{}"); }
async function settle(h) {
  for (let i = 0; i < 8; i += 1) {
    advance(5 * 60000);
    await h.cron();
  }
}

test("website identity ignores only formatting, and keeps different pages apart", () => {
  assert.equal(websiteKey("https://Root.Kedaisini.com/Product/"), websiteKey("https://root.kedaisini.com/Product"));
  assert.equal(websiteKey("http://root.kedaisini.com/Product"), websiteKey("https://root.kedaisini.com/Product"));
  assert.notEqual(websiteKey("https://www.root.kedaisini.com/Product"), websiteKey("https://root.kedaisini.com/Product"), "www is a different host");
  assert.notEqual(websiteKey("https://root.kedaisini.com/Product"), websiteKey("https://root.kedaisini.com/product"), "path case is kept");
  assert.notEqual(websiteKey("https://root.kedaisini.com/a"), websiteKey("https://root.kedaisini.com/b"), "different paths stay apart");
  assert.notEqual(websiteKey("https://root.kedaisini.com/a?set=trial"), websiteKey("https://root.kedaisini.com/a"), "query is kept");
  assert.equal(sameWebsite("", "https://root.kedaisini.com/a"), true, "a stored image with no website is not invalidated");
  assert.equal(sameWebsite("https://root.kedaisini.com/a/", "http://root.kedaisini.com/a"), true);
  assert.equal(sameWebsite("https://www.root.kedaisini.com/a", "https://root.kedaisini.com/a"), false);
  const env = { APPROVED_DOMAINS: "kedaisini.com,grabsini.com,ordersini.co" };
  assert.equal(upgradeHttpsImage("http://shop.kedaisini.com/wp-content/a.png", env), "https://shop.kedaisini.com/wp-content/a.png");
  assert.equal(upgradeHttpsImage("http://evil.example/a.png", env), "http://evil.example/a.png", "unapproved hosts are not upgraded");
  assert.equal(upgradeHttpsImage("https://cdn.luxana.app/a.webp", env), "https://cdn.luxana.app/a.webp");
});

test("Quick QA stays removed: legacy page redirects, API is gone, private script is not served", async () => {
  const h = await fresh(8);
  const page = await h.call("/qa.html", { headers: authHeaders(ADMIN) });
  assert.equal(page.status, 302);
  assert.match(page.headers.get("location") || "", /\/websites\.html$/);
  const anon = await h.call("/qa");
  assert.equal(anon.status, 302);
  assert.equal((await api(h, "/api/fh/private/qa", ADMIN)).status, 404);
  assert.equal((await api(h, "/api/fh/private/qa")).status, 404, "removed endpoint is not a private 401");
  assert.equal((await h.call("/assets/js/qa.js", { headers: authHeaders(ADMIN) })).status, 404);
});

test("public catalogue follows a ClickUp rename and category change, without a duplicate", async () => {
  const h = await fresh(36);
  await h.cron();
  await settle(h);
  const before = feed(h);
  assert.equal(before.enabled, true);
  assert.ok(before.products.length > 0, "at least one RUNNING product published");
  assert.equal(before.generation, before.updatedAt, "catalogue carries a generation");
  assert.equal(images(h).generation, before.generation, "image manifest is the same generation");
  const sample = before.products[0];
  const task = h.clickup.tasks.find((t) => t.name === sample.name);
  assert.ok(task, "published name exists in ClickUp");
  const niche = task.custom_fields.find((f) => f.name === "Niche");
  const nextNiche = (Number(niche.value) + 1) % niche.type_config.options.length;
  h.clickup.touch(task, { name: task.name + " Renamed" });
  h.clickup.setField(task, "niche", nextNiche);
  advance(5 * 60000);
  await h.cron();
  advance(5 * 60000);
  await h.cron();
  const after = feed(h);
  const hits = after.products.filter((p) => p.pid === sample.pid);
  assert.equal(hits.length, 1, "rename does not create a second public product");
  assert.equal(hits[0].name, sample.name + " Renamed");
  assert.notEqual(hits[0].category, sample.category, "category follows the ClickUp niche");
  assert.equal(images(h).generation, after.generation);
  // Pause removes it. Running publishes the same pid again.
  const status = task.status;
  h.clickup.touch(task, { status: { status: "PAUSE", color: status.color, type: "custom", orderindex: status.orderindex } });
  advance(5 * 60000);
  await h.cron();
  advance(5 * 60000);
  await h.cron();
  assert.equal(feed(h).products.some((p) => p.pid === sample.pid), false, "PAUSE is removed from the public catalogue");
  h.clickup.touch(task, { status: { status: "RUNNING", color: status.color, type: status.type, orderindex: status.orderindex } });
  advance(5 * 60000);
  await h.cron();
  advance(5 * 60000);
  await h.cron();
  const back = feed(h).products.filter((p) => p.pid === sample.pid);
  assert.equal(back.length, 1, "returning to RUNNING publishes the same product");
  assert.equal(back[0].name, sample.name + " Renamed");
});

test("a trailing-slash URL change does not drop a verified public product", async () => {
  const h = await fresh(24);
  await h.cron();
  await settle(h);
  const before = feed(h);
  const sample = before.products.find((p) => p.markets && p.markets.MY);
  assert.ok(sample, "a published MY product");
  const task = h.clickup.tasks.find((t) => t.name === sample.name);
  const field = task.custom_fields.find((f) => f.name === "MY Link");
  assert.ok(field.value);
  h.clickup.setField(task, "myLink", String(field.value).replace(/\/$/, "") + "/");
  advance(5 * 60000);
  await h.cron();
  advance(5 * 60000);
  await h.cron();
  const after = feed(h).products.find((p) => p.pid === sample.pid);
  assert.ok(after, "equivalent URL formatting does not unpublish the product");
  assert.ok(after.markets.MY, "MY market remains");
});
