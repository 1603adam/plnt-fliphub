// PLNT FlipHub 2.4.0 — real landing-page hero check (read-only).
//
// Downloads the LIVE product landing pages listed in the public catalogue and runs the production extraction code
// (integration/worker.js, loaded from a temporary copy with extra named exports) on them. Each market is reported
// stage by stage: page fetch → Luxana page data → candidate discovery → ranking → image download → image validation.
// Nothing is written to R2, ClickUp or Cloudflare. Needs internet access; no credentials are used.
//
// Usage (from the project root):
//   node tests/real-landing-pages.mjs                       (the 9 named products)
//   node tests/real-landing-pages.mjs --names "Akar Booster,Kopi Hazelnut 1KG"
//   node tests/real-landing-pages.mjs --all                 (every product in the public catalogue; slower)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const CATALOGUE = process.env.FLIPHUB_PUBLIC_URL || "https://plnt-fliphub-public.1603adam.workers.dev";
const UA = "PLNT-FlipHub/2.4 (approved worker asset discovery)";
const STORE_MIN = 0.6; // a hero is stored only with at least this confidence (see HERO_STORE_MIN in worker.js)
const DEFAULT_NAMES = ["Akar Booster", "Baja Yaramila Subur", "Mr Organik Spray", "Acai Berry Beauty", "Basil Whitening ToothPaste",
  "Buttercream Latte 1KG", "Caramel Macchiato 1KG", "Kopi Hazelnut 1KG", "Racun Rumput Tabur"];

const argv = process.argv.slice(2);
const namesArg = argv.indexOf("--names") >= 0 ? argv[argv.indexOf("--names") + 1].split(",").map((s) => s.trim()) : DEFAULT_NAMES;
const useAll = argv.includes("--all");

// 1. Load the production extraction code (a temporary copy; the repository file is not modified).
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fliphub-extract-"));
fs.copyFileSync(path.join(root, "integration", "psl.js"), path.join(tmp, "psl.js"));
const workerSource = fs.readFileSync(path.join(root, "integration", "worker.js"), "utf8");
fs.writeFileSync(path.join(tmp, "worker.mjs"), workerSource +
  "\nexport { extractHeroCandidates, chooseHero, looksClientRendered, isApprovedImageUrl, detectImageFormat };\n");
const W = await import(path.join(tmp, "worker.mjs"));
const env = {}; // production defaults (built-in approved domains and image hosts)

async function get(url, accept) {
  const res = await fetch(url, { redirect: "follow", headers: { "User-Agent": UA, Accept: accept || "text/html" }, signal: AbortSignal.timeout(25000) });
  return res;
}
async function luxanaPageData(host) {
  try {
    const res = await get("https://form.luxana.app/api/order-forms/slug/" + encodeURIComponent(host), "application/json");
    if (res.status === 404) return { found: false, html: "" };
    const body = await res.json();
    return { found: Boolean(body && body.data), html: (body && body.data && typeof body.data.html_preset_content === "string") ? body.data.html_preset_content : "" };
  } catch (err) { return { found: false, html: "", error: err.name || "ERR" }; }
}

async function testMarket(product, market, url) {
  const out = { market, url, stages: {}, result: "not-run" };
  // Stage 1: landing page retrieval (static HTML of the website itself).
  let page = null;
  try {
    const res = await get(url);
    const html = await res.text();
    page = { status: res.status, finalUrl: res.url || url, html };
    out.stages.pageFetch = `HTTP ${res.status}, ${html.length} bytes`;
  } catch (err) { out.stages.pageFetch = `FAILED ${err.name || err.message}`; }
  const host = new URL(url).hostname;
  // Stage 2: Luxana page data (the builder's landing HTML, when the site uses it).
  const lux = await luxanaPageData(host);
  out.stages.pageData = lux.found ? (lux.html ? `preset HTML ${lux.html.length} bytes` : "page data found, no preset HTML") : "none";
  let markup = "", baseUrl = url, source = "";
  if (lux.html && /<img\b|url\(/i.test(lux.html)) { markup = lux.html; baseUrl = url; source = "luxana-page-data"; }
  else if (page && /<img\b|url\(|og:image/i.test(page.html) && !W.looksClientRendered(page.html)) { markup = page.html; baseUrl = page.finalUrl; source = "static-html"; }
  if (!markup) { out.result = "no-markup (client-rendered page without page data)"; out.stages.candidates = "not run"; return out; }
  // Stage 3: candidate discovery + stage 4: ranking.
  const candidates = W.extractHeroCandidates(markup, baseUrl, env);
  const excluded = {};
  (Array.isArray(candidates.excluded) ? candidates.excluded : []).forEach((r) => { const k = String(r).split("|")[0]; excluded[k] = (excluded[k] || 0) + 1; });
  out.stages.candidates = `${candidates.length} candidates via ${source}; excluded ${JSON.stringify(excluded)}`;
  const choice = W.chooseHero(candidates);
  if (choice.decision !== "auto" || !choice.pick) {
    out.stages.ranking = `${choice.decision} (no confident choice)`;
    out.result = choice.decision === "ambiguous" ? "manual-review" : "no-candidate";
    return out;
  }
  out.stages.ranking = `${choice.rule} confidence ${choice.confidence} score ${choice.pick.score}`;
  out.pick = choice.pick.url;
  // Stage 5: image download; stage 6: content validation (real WebP/JPEG/PNG/AVIF bytes, size limit 8 MB).
  try {
    const res = await get(choice.pick.url, "image/*");
    const buf = await res.arrayBuffer();
    const fmt = W.detectImageFormat(buf, res.headers.get("content-type"));
    out.stages.download = `HTTP ${res.status}, ${buf.byteLength} bytes, ${res.headers.get("content-type") || "no type"}`;
    if (!res.ok) { out.result = "image-download-failed"; return out; }
    if (buf.byteLength > 8 * 1024 * 1024) { out.result = "image-too-large"; return out; }
    if (!fmt) { out.result = "image-not-a-real-image"; return out; }
    out.stages.validation = `real ${fmt.ext} image`;
    out.result = choice.confidence >= STORE_MIN ? "HERO-OK" : "low-confidence (kept for review)";
  } catch (err) { out.stages.download = `FAILED ${err.name || err.message}`; out.result = "image-download-failed"; }
  return out;
}

const catalogue = await (await get(CATALOGUE + "/api/public/catalogue", "application/json")).json();
const products = catalogue.products.filter((p) => useAll || namesArg.includes(p.name));
const summary = {};
console.log(`Catalogue: ${catalogue.count} published products (${catalogue.updatedAt}). Testing ${products.length}.\n`);
for (const p of products) {
  console.log(`== ${p.name} [${p.pid}] published image=${p.image}`);
  for (const [market, info] of Object.entries(p.markets || {})) {
    const r = await testMarket(p, market, info.url);
    console.log(`  ${market} ${r.url}`);
    Object.entries(r.stages).forEach(([k, v]) => console.log(`     ${k.padEnd(10)} ${v}`));
    console.log(`     RESULT     ${r.result}${r.pick ? "  -> " + r.pick : ""}`);
    summary[r.result] = (summary[r.result] || 0) + 1;
  }
}
console.log("\nSummary per market:", JSON.stringify(summary));
fs.rmSync(tmp, { recursive: true, force: true });
