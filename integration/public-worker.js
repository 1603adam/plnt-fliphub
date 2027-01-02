/* PLNT FlipHub 2.4.2 — PUBLIC Customer Catalogue Worker (separate deployment from plnt-fliphub-api).
   Deploy with: npx wrangler deploy --config wrangler.public.jsonc
   Security boundary by design:
   - No Cloudflare Access on this Worker, so customers open it without any login.
   - Has NO ClickUp token, NO Cloudflare Access config and NO employee role list.
   - Reads ONLY read-only public projection objects from the shared private R2 bucket (never calls put/delete/list):
       1. public/catalogue.json  (sanitized projection written by the private Worker: RUNNING products on approved domains
          with a verified HTTPS URL only — PAUSE/KILL/READY/REQUEST/PLANNING/IN PLANNING/PENDING FORM are never included).
       2. public/images.json     (map from public pid -> R2 hero image object key — internal keys never leave this Worker).
       3. public/committed.json  (single-object committed release used only if an incomplete write leaves catalogue & images mismatched).
       4. Those hero image objects themselves, and ONLY for pids present with image:true in the active publication.
   - Every API response is re-serialised from a strict whitelist of fields, so employee names, marketers, task IDs,
     SKUs, costs, remarks and ClickUp links cannot leak. */
const PUBLIC_CAT_KEY = "public/catalogue.json";
const PUBLIC_IMG_KEY = "public/images.json";
const PUBLIC_COM_KEY = "public/committed.json";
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
async function sha16(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text || "")));
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function sanitizeProducts(list, genMatch, imagesMap) {
  return (Array.isArray(list) ? list : []).filter((p) => p && p.pid && /^p[a-f0-9]{16,24}$/.test(p.pid) && typeof p.name === "string" && p.name.trim()).map((p) => {
    const markets = {};
    ["MY", "SG"].forEach((m) => {
      const u = p.markets && p.markets[m] && safeHttps(p.markets[m].url);
      if (u) {
        const emb = p.markets[m].embed === "restricted" || p.markets[m].embed === "allowed" ? p.markets[m].embed : "unconfirmed";
        markets[m] = { url: u, embed: emb };
      }
    });
    const codes = Object.keys(markets);
    const hasImg = Boolean(p.image) && genMatch && Boolean(imagesMap && imagesMap[p.pid]);
    const out = {
      pid: p.pid,
      name: p.name.trim(),
      category: typeof p.category === "string" ? p.category.trim() : "",
      markets,
      available: codes,
      image: hasImg
    };
    const imgHash = hasImg && imagesMap[p.pid] && typeof imagesMap[p.pid].hash === "string" ? imagesMap[p.pid].hash : "";
    if (imgHash && /^[A-Za-z0-9_-]{1,24}$/.test(imgHash)) out.iv = imgHash;
    return out;
  }).filter((p) => p.available.length > 0);
}
async function loadPublished(env) {
  const b = bucketOf(env);
  if (!b) return { enabled: false, generation: "", imgGeneration: "", products: [], recent: [], images: {}, updatedAt: null };
  let doc = await readJson(b, PUBLIC_CAT_KEY);
  let imgsDoc = await readJson(b, PUBLIC_IMG_KEY);
  const docGen = doc && typeof doc.generation === "string" ? doc.generation : "";
  const imgGen = imgsDoc && typeof imgsDoc.generation === "string" ? imgsDoc.generation : "";
  // 2.4.2 Bug A fix — strict generation compatibility:
  // - Two genuinely legacy documents (both lack generation) remain compatible during migration.
  // - Two versioned documents are compatible ONLY when their generation identifiers match.
  // - One versioned document and one legacy document are NEVER compatible.
  let strictMatch = Boolean(doc && imgsDoc) && (docGen ? docGen === imgGen : !imgGen);
  let activeImages = (imgsDoc && imgsDoc.images) || {};
  let activeDoc = doc;
  let activeGen = docGen;
  let activeImgGen = imgGen;

  // During an incomplete write over a previously committed atomic snapshot, preserve the last valid publication.
  if (!strictMatch) {
    const com = await readJson(b, PUBLIC_COM_KEY);
    const comGen = com && typeof com.generation === "string" ? com.generation : "";
    const incompleteWriteOverCommitted = Boolean(com) && (
      !doc || !imgsDoc || (Boolean(comGen) && (comGen === imgGen || comGen === docGen))
    );
    if (incompleteWriteOverCommitted) {
      activeDoc = com;
      activeImages = com.images || {};
      activeGen = comGen;
      activeImgGen = comGen;
      strictMatch = true;
    }
  }

  const enabled = Boolean(activeDoc && activeDoc.enabled !== false);
  const list = enabled && Array.isArray(activeDoc.products) ? activeDoc.products : [];
  const products = sanitizeProducts(list, strictMatch, activeImages);
  // 2.5.0: top-level recent PID order only; sanitized products keep the exact 2.4.2 key contract.
  const currentPids = new Set(products.map((p) => p.pid));
  const recent = (Array.isArray(activeDoc && activeDoc.recent) ? activeDoc.recent : []).filter((pid) => typeof pid === "string" && currentPids.has(pid));
  return {
    enabled,
    generation: activeGen,
    imgGeneration: activeImgGen,
    products,
    recent,
    images: strictMatch ? activeImages : {},
    updatedAt: activeDoc ? activeDoc.updatedAt || null : null
  };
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
        // 2.4.2 Bug B fix: ETag reflects ALL visible state (enabled, generation, image manifest generation,
        // product names, categories, market URLs and image availability). Never returns 304 when images appear.
        const payload = { success: true, enabled: pub.enabled, count: pub.products.length, updatedAt: pub.updatedAt, products: pub.products, recent: pub.recent || [] };
        const validator = await sha16(JSON.stringify({ enabled: pub.enabled, g: pub.generation, ig: pub.imgGeneration, u: pub.updatedAt, p: pub.products, r: pub.recent || [], im: pub.products.map((x) => x.image && pub.images[x.pid] ? [x.pid, pub.images[x.pid].key, pub.images[x.pid].hash || ""] : null) }));
        const etag = 'W/"' + validator + '"';
        if (request.headers.get("If-None-Match") === etag) return new Response(null, { status: 304, headers: headers({ ETag: etag, "Cache-Control": "public, max-age=30, must-revalidate" }) });
        return json(payload, 200, {
          "Cache-Control": "public, max-age=30, must-revalidate",
          "Access-Control-Allow-Origin": "*",
          ETag: etag
        });
      }

      const im = path.match(/^\/i(?:\/([A-Za-z0-9]{1,32}))?(?:\/(hero|thumbnail))?$/);
      if (im) {
        const pid = im[1]; const kind = im[2] || "hero";
        const pub = await loadPublished(env);
        // Image is served ONLY while its product is currently in the published RUNNING catalogue with a matched image.
        const stillPublished = pub.products.some((p) => p.pid === pid && p.image);
        if (!stillPublished || !pub.images[pid]) return json({ ok: false, code: "NOT_FOUND" }, 404);
        const entry = pub.images[pid];
        const validKey = (k) => {
          const s = String(k || "");
          return /^(products|heroes|thumbnails)\/[A-Za-z0-9/_.-]+$/.test(s) && s.indexOf("..") < 0;
        };
        const key = String(entry && entry.key || "");
        if (!validKey(key)) return json({ ok: false, code: "NOT_FOUND" }, 404);
        const b = bucketOf(env);
        if (!b) return json({ ok: false, code: "NOT_FOUND" }, 404);
        const readValidImage = async (k) => {
          const o = await b.get(k);
          if (!o) return null;
          const bytes = new Uint8Array(await o.arrayBuffer());
          if (bytes.byteLength < 12) return null;
          const isWebp = bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
          const isJpg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
          const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
          let isAvif = false;
          if (!isWebp && !isJpg && !isPng) {
            const brand = new TextDecoder().decode(bytes.slice(4, 12));
            isAvif = brand.indexOf("ftyp") === 0 && (brand.indexOf("avif") >= 0 || brand.indexOf("avis") >= 0);
          }
          if (!isWebp && !isJpg && !isPng && !isAvif) return null;
          return { bytes, httpMetadata: o.httpMetadata, mime: isWebp ? "image/webp" : isJpg ? "image/jpeg" : isPng ? "image/png" : "image/avif" };
        };
        let obj = await readValidImage(key), servedEntry = entry, fallback = null;
        if (!obj && kind === "thumbnail" && validKey(entry && entry.thumb)) {
          obj = await readValidImage(entry.thumb);
          if (obj) { servedEntry = Object.assign({}, entry, { ct: obj.mime }); fallback = "thumbnail"; }
        }
        if (!obj && validKey(entry && entry.prev)) {
          obj = await readValidImage(entry.prev);
          if (obj) fallback = "previous";
        }
        if (!obj && validKey(entry && entry.altKey)) {
          obj = await readValidImage(entry.altKey);
          if (obj) fallback = "cross-market";
        }
        if (!obj) return json({ ok: false, code: "NOT_FOUND" }, 404);
        const ct = obj.mime || (obj.httpMetadata && obj.httpMetadata.contentType) || servedEntry.ct || "image/webp";
        if (!/^image\/(webp|jpeg|png|avif)$/.test(ct)) return json({ ok: false, code: "UNSUPPORTED_MEDIA" }, 415);
        const respHeaders = {
          "Content-Type": ct,
          "Cache-Control": "public, max-age=60, must-revalidate",
          "Content-Security-Policy": "default-src 'none'; sandbox"
        };
        if (fallback) respHeaders["X-FlipHub-Fallback"] = fallback;
        return new Response(obj.bytes, { status: 200, headers: headers(respHeaders) });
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
