/* PLNT FlipHub 2.3.3 — PUBLIC Customer Catalogue Worker (separate deployment from plnt-fliphub-api).
   Deploy with: npx wrangler deploy --config wrangler.public.jsonc
   Security boundary by design:
   - No Cloudflare Access on this Worker, so customers open it without any login.
   - Has NO ClickUp token, NO Cloudflare Access config and NO employee role list.
   - Reads ONLY three kinds of R2 objects from the shared private R2 bucket (read-only usage: it never calls put/delete/list):
       1. public/catalogue.json  (sanitized projection written by the private Worker: RUNNING products on approved domains
          with a verified HTTPS URL only — PAUSE/KILL/READY/REQUEST/PLANNING/IN PLANNING/PENDING FORM are never included).
       2. public/images.json     (map from public pid → R2 hero image object key — internal keys never leave this Worker).
       3. Those hero image objects themselves, and ONLY for pids present in public/catalogue.json right now.
   - Every API response is re-serialised from a strict whitelist of fields, so employee names, marketers, task IDs,
     SKUs, costs, remarks and ClickUp links cannot leak. */
const PUBLIC_CAT_KEY = "public/catalogue.json";
const PUBLIC_IMG_KEY = "public/images.json";
const DEFAULT_EMPLOYEE_URL = "https://plnt-fliphub-api.1603adam.workers.dev/dashboard.html";

function headers(extra) {
  return Object.assign({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Cache-Control": "no-store"
  }, extra || {});
}
function json(body, status, extra) {
  return new Response(JSON.stringify(body), { status: status || 200, headers: headers(Object.assign({ "Content-Type": "application/json; charset=utf-8" }, extra || {})) });
}
function bucketOf(env) { return (env && (env.FLIPHUB_ASSETS || env.HERO_BUCKET)) || null; }
async function readJson(bucket, key) {
  try { const o = await bucket.get(key); if (!o) return null; return await o.json(); } catch (e) { return null; }
}
function safeHttps(raw) {
  try {
    const u = new URL(String(raw || ""));
    if (u.protocol !== "https:" || u.username || u.password || u.port) return "";
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)) return "";
    return u.toString();
  } catch (e) { return ""; }
}
async function loadPublished(env) {
  const b = bucketOf(env);
  if (!b) return { enabled: false, products: [], images: {}, updatedAt: null };
  const doc = await readJson(b, PUBLIC_CAT_KEY);
  const imgsDoc = await readJson(b, PUBLIC_IMG_KEY);
  const enabled = Boolean(doc && doc.enabled !== false);
  const list = enabled && Array.isArray(doc.products) ? doc.products : [];
  // Re-serialise whitelist: only public-safe fields survive.
  const products = list.filter((p) => p && p.pid && /^p[a-f0-9]{16,24}$/.test(p.pid) && typeof p.name === "string" && p.name.trim()).map((p) => {
    const markets = {};
    ["MY", "SG"].forEach((m) => {
      const u = p.markets && p.markets[m] && safeHttps(p.markets[m].url);
      if (u) markets[m] = { url: u };
    });
    const codes = Object.keys(markets);
    // 2.4.1: an image is public only when the catalogue and the image manifest were written together.
    // Files from before generations existed still match (both missing). A mismatch serves the product without the image.
    const genMatch = !doc.generation || !imgsDoc || !imgsDoc.generation || doc.generation === imgsDoc.generation;
    const embedOf = (m) => (p.markets[m] && (p.markets[m].embed === "restricted" || p.markets[m].embed === "allowed") ? p.markets[m].embed : "unconfirmed");
    ["MY", "SG"].forEach((m) => { if (markets[m]) markets[m].embed = embedOf(m); });
    return {
      pid: p.pid,
      name: p.name.trim(),
      category: typeof p.category === "string" ? p.category.trim() : "",
      markets,
      available: codes,
      image: Boolean(p.image) && genMatch && Boolean(imgsDoc && imgsDoc.images && imgsDoc.images[p.pid])
    };
  }).filter((p) => p.available.length > 0);
  return { enabled, products, images: (imgsDoc && imgsDoc.images) || {}, updatedAt: doc ? doc.updatedAt || null : null };
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method.toUpperCase();
      if (method === "OPTIONS") return new Response(null, { status: 204, headers: headers({ "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS" }) });
      if (method !== "GET" && method !== "HEAD") return json({ ok: false, code: "METHOD_NOT_ALLOWED" }, 405);

      if (path === "/config.js") {
        const empUrl = safeHttps(env && env.EMPLOYEE_PORTAL_URL) || DEFAULT_EMPLOYEE_URL;
        return new Response("window.FLIPHUB_PUBLIC_CONFIG=" + JSON.stringify({ employeeUrl: empUrl }) + ";", { status: 200, headers: headers({ "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "public, max-age=300" }) });
      }
      if (path === "/api/public/health") return json({ ok: true, service: "plnt-fliphub-public" });

      if (path === "/api/public/catalogue") {
        const pub = await loadPublished(env);
        // Weak ETag from the feed timestamp + count: browsers polling every minute get a cheap 304 until the private
        // Worker publishes a change (new RUNNING product, or a PAUSE/KILL removal).
        const etag = 'W/"' + String(pub.updatedAt || "0").replace(/[^0-9TZ:.-]/g, "") + "-" + pub.products.length + '"';
        if (request.headers.get("If-None-Match") === etag) return new Response(null, { status: 304, headers: headers({ ETag: etag, "Cache-Control": "public, max-age=30, must-revalidate" }) });
        return json({ success: true, enabled: pub.enabled, count: pub.products.length, updatedAt: pub.updatedAt, products: pub.products }, 200, {
          "Cache-Control": "public, max-age=30, must-revalidate",
          "Access-Control-Allow-Origin": "*",
          ETag: etag
        });
      }

      const im = path.match(/^\/i\/([A-Za-z0-9]{1,32})$/);
      if (im) {
        const pid = im[1];
        const pub = await loadPublished(env);
        // Image is served ONLY while its product is currently in the published RUNNING catalogue.
        const stillPublished = pub.products.some((p) => p.pid === pid && p.image);
        if (!stillPublished || !pub.images[pid]) return json({ ok: false, code: "NOT_FOUND" }, 404);
        const entry = pub.images[pid];
        const key = String(entry && entry.key || "");
        if (!/^(products|heroes)\/[A-Za-z0-9/_.-]+$/.test(key) || key.indexOf("..") >= 0) return json({ ok: false, code: "NOT_FOUND" }, 404);
        const b = bucketOf(env);
        const obj = b ? await b.get(key) : null;
        if (!obj) return json({ ok: false, code: "NOT_FOUND" }, 404);
        const ct = (obj.httpMetadata && obj.httpMetadata.contentType) || entry.ct || "image/webp";
        if (!/^image\/(webp|jpeg|png|avif)$/.test(ct)) return json({ ok: false, code: "UNSUPPORTED_MEDIA" }, 415);
        return new Response(obj.body, {
          status: 200,
          headers: headers({
            "Content-Type": ct,
            "Cache-Control": "public, max-age=60, must-revalidate",
            "Content-Security-Policy": "default-src 'none'; sandbox"
          })
        });
      }

      // Never proxy private APIs or private employee pages on this host.
      if (path.startsWith("/api/") || path.startsWith("/api/fh")) return json({ ok: false, code: "NOT_FOUND" }, 404);
      const publicPages = { "/": "/index.html", "/index.html": "/index.html", "/preview": "/preview.html", "/preview.html": "/preview.html" };
      if (env.ASSETS) {
        if (publicPages[path]) {
          const r = new Request(new URL(publicPages[path], url.origin).toString(), { method, headers: request.headers });
          return env.ASSETS.fetch(r);
        }
        if (/^\/assets\/(portal\.(css|js))$/.test(path)) return env.ASSETS.fetch(request);
      }
      return new Response("Not found", { status: 404, headers: headers({ "Content-Type": "text/plain; charset=utf-8" }) });
    } catch (err) {
      return json({ ok: false, code: "UNAVAILABLE" }, 503);
    }
  }
};
