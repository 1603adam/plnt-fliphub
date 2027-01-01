// PLNT FlipHub 2.6.1 — end-to-end hero image measurement on the REAL product websites (read-only).
//
// Runs the real private Worker, unchanged, against the live landing pages listed in the public catalogue:
//   product link → domain check → HTTPS verification → page retrieval → candidate discovery → ranking → download →
//   validation → R2 → image index → private image route → public manifest → public image route → (optional) browser.
// ClickUp, Cloudflare Access and R2 are local mocks. Only GET requests reach the internet; nothing is written to ClickUp,
// Cloudflare or any website. Downloads are cached on disk, so a second run measures code changes on identical data.
//
// Usage (from the project root; needs internet access and `cd tests && npm install`):
//   node tests/real-landing-pages.mjs --all                      every published product (a few minutes on the first run)
//   node tests/real-landing-pages.mjs --names "Akar Booster,Jus Beetroot"
//   node tests/real-landing-pages.mjs                            the products reported wrong or missing earlier
//   options:  --browser   also render the customer portal in Chromium and count images that really appear
//             --out DIR   report.json and contact sheets of the stored images (default: <tmp>/fliphub-real)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createHarness, authHeaders, assetsBinding } from "./server.mjs";
import { MockClickUp } from "./mocks.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const require2 = createRequire(import.meta.url);
const CATALOGUE = process.env.FLIPHUB_PUBLIC_URL || "https://plnt-fliphub-public.1603adam.workers.dev";
const argv = process.argv.slice(2);
const opt = (name) => (argv.indexOf(name) >= 0 ? argv[argv.indexOf(name) + 1] : null);
const OUT = path.resolve(opt("--out") || path.join(os.tmpdir(), "fliphub-real"));
const CACHE = path.resolve(process.env.REAL_CACHE || path.join(os.tmpdir(), "fliphub-real-cache"));
fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(CACHE, { recursive: true });
const DEFAULT_NAMES = ["AL MEDINA HERBAL PATCH", "Asam Katok", "BLOOM Plant Booster", "Madu Habbatus Sauda", "Nasi Arab Mendhi", "Night Cream 2.0", "RISSA Night Silk Cream", "RISSA Night Silk Cream 2.0", "Sabun Bidara Limau",
  "Apple Cider Gummy", "Rempah Ayam Madu (Orang Picnic)", "Berry Fiber V-Asia 2.0", "Jus Beetroot Mr Bentong", "Mr Bentong Hafiz Oon", "Ubat Gigi Pemutih Dr. Ritta", "i", "Tanah Subur"];

/* ---------------- read-only internet with a disk cache ---------------- */
const realFetch = globalThis.fetch;
const stats = { requests: 0, cached: 0, failed: 0, bytes: 0 };
const web = {
  calls: [],
  async handle(request) {
    if (request.method !== "GET" && request.method !== "HEAD") throw new Error("This measurement never writes to a website: " + request.method + " " + request.url);
    const key = crypto.createHash("sha1").update(request.url + "|" + (request.headers.get("Accept") || "")).digest("hex");
    const meta = path.join(CACHE, key + ".json"), body = path.join(CACHE, key + ".bin");
    if (fs.existsSync(meta)) {
      const m = JSON.parse(fs.readFileSync(meta, "utf8"));
      stats.cached += 1;
      if (m.error) throw new TypeError(m.error);
      return new Response(m.status === 204 || m.status === 304 ? null : fs.readFileSync(body), { status: m.status, headers: m.headers });
    }
    stats.requests += 1;
    try {
      const res = await realFetch(request.url, { method: "GET", redirect: "manual", headers: { "User-Agent": request.headers.get("User-Agent") || "PLNT-FlipHub/2.6 (read-only check)", Accept: request.headers.get("Accept") || "*/*" }, signal: AbortSignal.timeout(20000) });
      const bytes = Buffer.from(await res.arrayBuffer());
      const headers = {};
      for (const h of ["content-type", "location", "x-frame-options", "content-security-policy", "retry-after"]) if (res.headers.get(h)) headers[h] = res.headers.get(h);
      stats.bytes += bytes.length;
      fs.writeFileSync(body, bytes);
      fs.writeFileSync(meta, JSON.stringify({ url: request.url, status: res.status, headers }));
      return new Response(res.status === 204 || res.status === 304 ? null : bytes, { status: res.status, headers });
    } catch (err) {
      stats.failed += 1;
      const error = "fetch failed: " + String((err && err.cause && err.cause.code) || err.name || err);
      fs.writeFileSync(meta, JSON.stringify({ url: request.url, error }));
      throw new TypeError(error);
    }
  }
};

/* ---------------- the product list: what the live customer portal publishes today ---------------- */
const live = await (await realFetch(CATALOGUE + "/api/public/catalogue", { signal: AbortSignal.timeout(30000) })).json();
const wanted = argv.includes("--all") ? null : (opt("--names") ? opt("--names").split(",") : DEFAULT_NAMES).map((s) => s.trim().toLowerCase());
const products = live.products.filter((p) => !wanted || wanted.includes(p.name.trim().toLowerCase()));
console.log(`Live catalogue: ${live.count} published, ${live.products.filter((p) => p.image).length} with an image (${live.updatedAt}). Measuring ${products.length}.`);

const LINK = { MY: "62c70ebf-ad13-4033-9565-2b7b9d55ece8", SG: "c3503026-d79e-483a-8fcc-7d4b8f0213bb" };
const clickup = new MockClickUp({ count: 1, rateLimitPerMinute: 100000 });
const template = clickup.tasks[0];
clickup.tasks = products.map((p, i) => {
  const t = JSON.parse(JSON.stringify(template));
  t.id = "live" + String(i).padStart(4, "0"); t.name = p.name; t.list = { id: "901815189131", name: "Products" };
  t.status = { status: "RUNNING", type: "custom", color: "#16a34a", orderindex: 1 };
  t.date_created = String(Date.UTC(2026, 0, 1) + i * 60000); t.date_updated = t.date_created;
  for (const f of t.custom_fields) { if (f.id === LINK.MY) f.value = p.markets.MY ? p.markets.MY.url : undefined; if (f.id === LINK.SG) f.value = p.markets.SG ? p.markets.SG.url : undefined; }
  return t;
});

const env = { FLIPHUB_PLAN: "paid", PUBLIC_AUTO_PUBLISH: "1", HERO_BATCH: "100", VERIFY_BATCH: "500", TICK_FETCH_BUDGET: "5000", TICK_BUDGET_MS: "600000",
  APPROVED_DOMAINS: "kedaisini.com,grabsini.com,ordersini.co,orderjom.com,bumihijau.shop,plntco.online" };
const h = await createHarness({ worker: path.join(root, "integration", "worker.js"), frontend: path.join(root, "frontend"), clickup, web, env });
const J = (k) => JSON.parse(h.bucket.textOf(k) || "null");
const started = Date.now();
let quiet = 0;
for (let tick = 1; tick <= 60 && quiet < 2; tick += 1) {
  await h.cron();
  const t = J("snapshot/meta.json").lastTick || {};
  const busy = (t.heroes || 0) + (t.verified || 0) + (t.heroBacklog > 0 && t.heroes > 0 ? 1 : 0);
  quiet = busy ? 0 : quiet + 1;
  if (tick <= 3 || tick % 5 === 0) console.log(`  run ${tick}: verified ${t.verified || 0}, hero jobs ${t.heroes || 0}, hero backlog ${t.heroBacklog ?? "-"}, ${Math.round((Date.now() - started) / 1000)} s`);
  if (t.error || t.heroError || t.verifyError) console.log("  run error:", t.error || t.heroError || t.verifyError);
}

/* ---------------- stage-by-stage result, measured on what was stored and served ---------------- */
const publicWorker = (await import(path.join(root, "integration", "public-worker.js"))).default;
const publicEnv = { FLIPHUB_ASSETS: h.bucket, ASSETS: assetsBinding(path.join(root, "public-portal")) };
const pub = await (await publicWorker.fetch(new Request("https://portal.test/api/public/catalogue"), publicEnv, {})).json();
const hero = J("state/hero-index.json"), verify = J("state/verification-index.json");
const isImage = (b) => (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50) || b.toString("ascii", 0, 4) === "RIFF" || b.toString("ascii", 4, 12).includes("ftyp");
const byName = new Map(pub.products.map((p) => [p.name, p]));
const rows = [];
for (const task of clickup.tasks) {
  const p = byName.get(task.name), row = { name: task.name, id: task.id, published: Boolean(p), manifestImage: Boolean(p && p.image), publicServed: false, privateServed: false, markets: {} };
  for (const m of ["MY", "SG"]) {
    const link = (task.custom_fields.find((f) => f.id === LINK[m]) || {}).value;
    if (!link) continue;
    const v = verify.entries[`${task.id}::${m}`] || {}, e = hero.entries[`${task.id}::${m}`] || {};
    row.markets[m] = { url: link, verification: v.s === "v" ? "verified" : v.r || v.s || "pending", hero: e.s === "a" ? "stored" : e.r || e.le || e.s || "not processed", rule: e.me || null, confidence: e.cf ?? null, source: e.u || null };
  }
  if (p && p.image) {
    const r = await publicWorker.fetch(new Request(`https://portal.test/i/${p.pid}/hero`), publicEnv, {});
    const bytes = Buffer.from(await r.arrayBuffer());
    row.publicServed = r.status === 200 && isImage(bytes); row.bytes = bytes.length; row.sha = crypto.createHash("sha1").update(bytes).digest("hex").slice(0, 12); row.file = path.join(OUT, "stored", p.pid);
    fs.mkdirSync(path.join(OUT, "stored"), { recursive: true }); fs.writeFileSync(row.file, bytes);
    const stored = Object.entries(hero.entries).find(([k, e]) => k.startsWith(task.id + "::") && e.s === "a");
    if (stored) { const m = stored[0].split("::")[1].toLowerCase(); row.privateServed = (await h.call(`/api/fh/private/assets/${task.id}/${m}/hero`, { headers: authHeaders("admin@plnt.test") })).status === 200; }
  }
  rows.push(row);
}

/* ---------------- optional: what a customer's browser really shows ---------------- */
let browserResult = null;
if (argv.includes("--browser")) {
  const { chromium } = require2("playwright");
  const server = http.createServer(async (req, res) => { try { const r = await publicWorker.fetch(new Request(new URL(req.url, "http://127.0.0.1"), { method: req.method, headers: { "if-none-match": req.headers["if-none-match"] || "" } }), publicEnv, {}); res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); } catch (e) { res.writeHead(500); res.end(String(e)); } });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch({ args: ["--no-sandbox"] }), page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.goto(`http://127.0.0.1:${server.address().port}/`); await page.waitForSelector(".pub-card");
  while (await page.locator("#pub-more").isVisible().catch(() => false)) { await page.click("#pub-more"); await page.waitForTimeout(60); }
  const cards = await page.locator(".pub-card").count();
  for (let i = 0; i < cards; i += 6) { await page.locator(".pub-card").nth(i).scrollIntoViewIfNeeded(); await page.waitForTimeout(40); }
  await page.waitForFunction(() => [...document.querySelectorAll(".pub-card .pub-media img")].every((img) => img.complete), null, { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(1500);
  browserResult = await page.evaluate(() => { const all = [...document.querySelectorAll(".pub-card")]; return { cards: all.length, rendered: all.filter((c) => { const i = c.querySelector(".pub-media img"); return i && i.complete && i.naturalWidth > 64; }).length, broken: all.filter((c) => { const i = c.querySelector(".pub-media img"); return i && i.complete && !i.naturalWidth; }).map((c) => c.querySelector(".pub-name").textContent), previewButtons: all.filter((c) => c.querySelector('a[href*="preview"]')).length }; });
  browserResult.errors = errors;
  await page.evaluate(() => scrollTo(0, 0)); await page.screenshot({ path: path.join(OUT, "portal.png") });
  await browser.close(); server.close();
}

/* ---------------- contact sheets of the stored artwork, for a visual check ---------------- */
try {
  const sharp = require2("sharp");
  const list = rows.filter((r) => r.file).sort((a, b) => a.name.localeCompare(b.name)), C = 14, R = 9, W = 122, H = 140;
  for (let s = 0; s * C * R < list.length; s += 1) {
    const part = list.slice(s * C * R, (s + 1) * C * R), layers = [];
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${C * W}" height="${Math.ceil(part.length / C) * H}">`;
    for (let i = 0; i < part.length; i += 1) {
      const x = (i % C) * W, y = Math.floor(i / C) * H;
      try { layers.push({ input: await sharp(part[i].file).resize(118, 118, { fit: "contain", background: "#ddd" }).flatten({ background: "#ddd" }).jpeg({ quality: 72 }).toBuffer(), left: x + 2, top: y + 2 }); } catch (e) {}
      svg += `<text x="${x + 3}" y="${y + 132}" font-size="9" font-family="sans-serif">${s * C * R + i}.${part[i].name.replace(/[<>&]/g, "").slice(0, 22)}</text>`;
    }
    await sharp({ create: { width: C * W, height: Math.ceil(part.length / C) * H, channels: 3, background: "#fff" } }).composite([...layers, { input: Buffer.from(svg + "</svg>"), left: 0, top: 0 }]).jpeg({ quality: 74 }).toFile(path.join(OUT, `sheet-${s}.jpg`));
  }
} catch (e) { console.log("contact sheets skipped:", e.message.split("\n")[0]); }

const missing = rows.filter((r) => !r.publicServed);
const reasons = {};
for (const r of missing) { const why = !r.published ? "not published: " + Object.values(r.markets).map((m) => m.verification).join("/") : Object.values(r.markets).map((m) => m.hero).join("/"); reasons[why] = (reasons[why] || 0) + 1; }
const summary = { measuredAt: new Date().toISOString(), liveBefore: { published: live.count, withImage: live.products.filter((p) => p.image).length }, products: rows.length, published: rows.filter((r) => r.published).length, manifestImage: rows.filter((r) => r.manifestImage).length, publicRouteServes: rows.filter((r) => r.publicServed).length, employeeRouteServes: rows.filter((r) => r.privateServed).length, browser: browserResult, reasons, missing: missing.map((r) => ({ name: r.name, published: r.published, markets: r.markets })), downloads: stats, seconds: Math.round((Date.now() - started) / 1000) };
fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify({ summary, rows }, null, 1));
console.log(JSON.stringify(Object.assign({}, summary, { missing: missing.map((r) => r.name) }), null, 1));
process.exit(0);
