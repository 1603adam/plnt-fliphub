/* PLNT FlipHub 2.6.4 — Multi-stage Visual Hero Recovery Engine (real rendered browser).

   Company definition: the hero is the FIRST PRINCIPAL VISUAL ARTWORK appearing near the top of the actual product
   landing page. Aspect ratio, filename, and dimensions alone never decide.

   Stages implemented here:
     Stage B — Rendered mobile (390×844) inspection, with optional secondary desktop (1280×800) pass.
     Stage C — Bounded browser network image inventory (redirects, signed CDN URLs, dynamic/cached image bytes).
     Stage D — Deterministic visual confirmation (64-bit perceptual dHash, structural similarity, crop alignment).
     Stage E — Exact hero-region screenshot fallback (overlays hidden, tightly clipped, labelled browser-screenshot).

   Security: validates protocols, blocks localhost/private/link-local/metadata IPs (including DNS resolution),
   enforces approved domains and image CDN hosts, keeps browser contexts isolated without credentials, and never
   disables TLS verification. Nothing in this file writes to ClickUp or R2. */
import { createHash } from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";

export const PHONE = { width: 390, height: 844 };
export const DESKTOP = { width: 1280, height: 800 };
export const USER_AGENT = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
export const DEFAULT_APPROVED_DOMAINS = ["kedaisini.com", "grabsini.com", "ordersini.co", "orderjom.com"];
export const DEFAULT_IMAGE_HOSTS = ["cdn.luxana.app", "db.luxana.my"];

const PARKED = /domain (?:name )?(?:has |is |was )?(?:been )?(?:expired|for sale|parked|suspended)|this domain (?:has|is)|domain anda (?:telah )?tamat|renew (?:your|this) domain|buy this domain|account (?:has been )?suspended|default web page/i;
const MAINTENANCE = /\b(under\s+maintenance|scheduled\s+maintenance|down\s+for\s+maintenance|maintenance\s+mode|site\s+maintenance|sedang\s+diselenggara|dalam\s+penyelenggaraan|undergoing\s+(?:scheduled\s+)?maintenance|we(?:'ll|\s+will)\s+be\s+back\s+(?:soon|shortly))\b/i;
const SOFT_404 = /^(?:404\b|error\s+404\b|page\s+not\s+found\b|404\s*[-–:|]\s*(?:page\s+)?not\s+found|halaman\s+tidak\s+(?:dijumpai|ditemui))/i;
const ORIGIN_ERR = /\b(error\s+establishing\s+a\s+database\s+connection|502\s+bad\s+gateway|503\s+service\s+(?:temporarily\s+)?unavailable|504\s+gateway\s+time-?out|web\s+server\s+is\s+down|origin\s+is\s+unreachable)\b/i;
const LIMITS = { maxScreens: 4, minWidth: 0.42, minHeight: 96, maxNetEntries: 60, maxNetBytes: 8 * 1024 * 1024, maxNetTotalBytes: 48 * 1024 * 1024 };

/* ---------------- §9 URL, IP & domain security validation ---------------- */
function ipv4ToInt(ip) {
  const parts = String(ip).split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}
export function isPrivateOrUnsafeIp(rawIp) {
  const ip = String(rawIp || "").trim().replace(/^\[|\]$/g, "").toLowerCase();
  if (!ip) return true;
  // IPv4-mapped IPv6 e.g. ::ffff:127.0.0.1
  const v4Mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (v4Mapped) return isPrivateOrUnsafeIp(v4Mapped[1]);
  const fam = net.isIP(ip);
  if (fam === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return true;
    const inCidr = (base, bits) => { const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0; return (n & mask) === (ipv4ToInt(base) & mask); };
    return inCidr("0.0.0.0", 8) || inCidr("10.0.0.0", 8) || inCidr("100.64.0.0", 10) || inCidr("127.0.0.0", 8) ||
      inCidr("169.254.0.0", 16) || inCidr("172.16.0.0", 12) || inCidr("192.0.0.0", 24) || inCidr("192.168.0.0", 16) ||
      inCidr("198.18.0.0", 15) || inCidr("224.0.0.0", 4) || inCidr("240.0.0.0", 4);
  }
  if (fam === 6) {
    if (ip === "::" || ip === "::1" || ip === "0:0:0:0:0:0:0:1") return true;
    if (/^(fc|fd|fe8|fe9|fea|feb|ff)/i.test(ip)) return true; // ULA, link-local, multicast
    return false;
  }
  return false;
}
export function isUnsafeHost(host) {
  const h = String(host || "").trim().toLowerCase().replace(/\.$/, "");
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h === "metadata.google.internal" || h === "metadata") return true;
  const bare = h.replace(/^\[|\]$/g, "");
  if (net.isIP(bare)) return isPrivateOrUnsafeIp(bare);
  if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return true; // decimal/hex IP obfuscation
  return false;
}
export function hostMatches(host, list) {
  const h = String(host || "").trim().toLowerCase().replace(/\.$/, "");
  return (list || []).some((d) => { const clean = String(d || "").trim().toLowerCase().replace(/^\.+|\.+$/g, ""); return clean && (h === clean || h.endsWith("." + clean)); });
}
export function validateSafeUrl(raw, options = {}) {
  let u;
  try { u = new URL(String(raw || "").trim()); } catch (err) { return { ok: false, reason: "INVALID_URL" }; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, reason: "UNSAFE_PROTOCOL" };
  if (u.username || u.password) return { ok: false, reason: "CREDENTIALS_IN_URL" };
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (isUnsafeHost(host)) return { ok: false, reason: "UNSAFE_HOST" };
  if (options.requireHttps && u.protocol !== "https:") return { ok: false, reason: "NOT_HTTPS" };
  /* 2.6.5 audit §3: an approved IMAGE CDN is a legitimate destination even when it is not a product domain.
     The allowlists are distinct: approved product domains (landing pages) and approved image hosts (creatives).
     A host is approved when it matches either list; every other safety check still applies. */
  const domainList = options.allowedDomains || null;
  const imageList = options.approvedImageHosts || options.imageHosts || null;
  const onDomains = Boolean(domainList) && hostMatches(host, domainList);
  const onImageHosts = Boolean(imageList) && hostMatches(host, imageList);
  if ((domainList || imageList) && !onDomains && !onImageHosts) return { ok: false, reason: "DOMAIN_NOT_APPROVED" };
  if (u.port && u.port !== "443" && u.port !== "80") return { ok: false, reason: "UNSAFE_PORT" };
  return { ok: true, url: u.toString(), host };
}
export async function assertSafeDestination(raw, options = {}) {
  const check = validateSafeUrl(raw, options);
  if (!check.ok) return check;
  if (options.skipDns || options.allowTestHosts) return check;
  try {
    const records = await dns.lookup(check.host, { all: true, verbatim: true });
    if (!records || !records.length) return { ok: false, reason: "DNS_FAILED" };
    if (records.some((r) => isPrivateOrUnsafeIp(r.address))) return { ok: false, reason: "UNSAFE_IP" };
    return check;
  } catch (err) {
    return { ok: false, reason: "DNS_FAILED" };
  }
}
export function isApprovedImageUrl(raw, approvedDomains, approvedImageHosts, pageUrl) {
  const check = validateSafeUrl(raw);
  if (!check.ok) return false;
  if (hostMatches(check.host, approvedImageHosts || DEFAULT_IMAGE_HOSTS)) return true;
  if (hostMatches(check.host, approvedDomains || DEFAULT_APPROVED_DOMAINS)) return true;
  if (pageUrl) {
    try {
      const pu = new URL(pageUrl);
      const pParts = pu.hostname.toLowerCase().split("."), cParts = check.host.split(".");
      if (pParts.length >= 2 && cParts.length >= 2 && pParts.slice(-2).join(".") === cParts.slice(-2).join(".")) return true;
    } catch (err) {}
  }
  return false;
}

/* ---------------- DOM visual collector (runs inside the rendered page) ---------------- */
function collectVisuals(limits) {
  const vw = innerWidth, vh = limits.vh || innerHeight, maxTop = vh * limits.maxScreens;
  const out = [];
  const floatingName = /(^|[\s_-])(pop-?ups?|modal|toast|notif\w*|sales-?alert|cookie\w*|gdpr|consent|whats-?app|wa-?(?:btn|button|float)|floating|loader|preloader|lightbox|countdown|sticky-?(?:cta|bar|btn|button)|buyer-?(?:pop|toast|alert|notif|img))([\s_-]|$)/i;
  const nameOf = (el) => `${typeof el.className === "string" ? el.className : ""} ${el.id || ""}`;
  const styleCache = new Map();
  const styleOf = (el) => { let s = styleCache.get(el); if (!s) { s = getComputedStyle(el); styleCache.set(el, s); } return s; };
  function state(el) {
    let opacity = 1, floating = false, header = false, clip = null, popup = false;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement || (n.getRootNode && n.getRootNode().host) || null) {
      const s = styleOf(n);
      if (s.display === "none" || s.visibility === "hidden" || s.visibility === "collapse") return null;
      // An entrance animation that has not run yet is temporary, not hidden content.
      if (Number(s.opacity) < 0.05 && s.animationName === "none" && !/opacity|all/.test(s.transitionProperty || "")) opacity = 0;
      if (s.position === "fixed") floating = true;
      if (s.position === "sticky" && n.getBoundingClientRect().height < vh * 0.25) floating = true;
      if (n !== document.body && n !== document.documentElement && floatingName.test(nameOf(n)) && (s.position === "absolute" || s.position === "fixed" || Number(s.zIndex) >= 50 || /buyer|cookie|consent|toast|notif|sales-?alert/i.test(nameOf(n)))) popup = true;
      if (/^(NAV)$/.test(n.tagName) || (n.tagName === "HEADER" && n.getBoundingClientRect().height < 140)) header = true;
      if (n !== el && n !== document.body && n !== document.documentElement && /hidden|clip|auto|scroll/.test(s.overflowX + s.overflowY)) {
        const r = n.getBoundingClientRect();
        clip = clip ? { l: Math.max(clip.l, r.left), t: Math.max(clip.t, r.top), r: Math.min(clip.r, r.right), b: Math.min(clip.b, r.bottom) } : { l: r.left, t: r.top, r: r.right, b: r.bottom };
      }
    }
    return opacity ? { floating, popup, header, clip } : null;
  }
  function push(el, kind, url, natural, extra) {
    const st = state(el);
    if (!st) return;
    const r = el.getBoundingClientRect();
    let l = Math.max(0, r.left), rgt = Math.min(vw, r.right), t = r.top, b = r.bottom;
    if (st.clip) { l = Math.max(l, st.clip.l); rgt = Math.min(rgt, st.clip.r); t = Math.max(t, st.clip.t); b = Math.min(b, st.clip.b); }
    const width = rgt - l, height = b - t, top = t + scrollY;
    if (width <= 2 || height <= 2 || top > maxTop || top + height < 0) return;
    out.push(Object.assign({ el, kind, url, top: Math.round(top), left: Math.round(l), width: Math.round(width), height: Math.round(height), naturalWidth: natural.w, naturalHeight: natural.h, floating: st.floating, popup: st.popup, header: st.header,
      alt: (el.getAttribute && (el.getAttribute("alt") || "")).slice(0, 80) }, extra || {}));
  }
  const roots = [document];
  for (const el of document.querySelectorAll("*")) if (el.shadowRoot) roots.push(el.shadowRoot);
  for (const root of roots) {
    for (const img of root.querySelectorAll("img")) {
      const lazy = img.getAttribute("data-src") || img.getAttribute("data-lazy-src") || img.getAttribute("data-original") || "";
      const url = img.currentSrc || img.src || "";
      push(img, "img", url, { w: img.naturalWidth, h: img.naturalHeight }, { complete: img.complete, lazy: lazy ? new URL(lazy, document.baseURI).href : "", inPicture: img.parentElement && img.parentElement.tagName === "PICTURE" });
    }
    for (const v of root.querySelectorAll("video[poster]")) push(v, "video-poster", v.poster, { w: v.videoWidth || null, h: v.videoHeight || null });
    for (const c of root.querySelectorAll("canvas")) push(c, "canvas", "", { w: c.width, h: c.height });
    for (const i of root.querySelectorAll("svg image")) {
      const href = i.getAttribute("href") || i.getAttribute("xlink:href") || "";
      if (href) push(i, "svg-image", new URL(href, document.baseURI).href, { w: null, h: null });
    }
    for (const el of root.querySelectorAll("body, body *")) {
      const box = el.getBoundingClientRect();
      if (box.top + scrollY > maxTop || box.width < 20 || box.height < 20) continue;      // outside the opening area: no style work
      for (const pseudo of [null, "::before", "::after"]) {
        const s = pseudo ? getComputedStyle(el, pseudo) : styleOf(el);
        if (pseudo && (s.content === "none" || s.content === "normal")) continue;
        const bg = s.backgroundImage;
        if (!bg || bg === "none" || bg.indexOf("url(") < 0) continue;
        const m = bg.match(/url\((['"]?)(.*?)\1\)/);
        if (!m || /^data:/i.test(m[2])) continue;
        push(el, "background", new URL(m[2], document.baseURI).href, { w: null, h: null }, { size: s.backgroundSize, repeat: s.backgroundRepeat, root: el === document.body || el === document.documentElement, pseudo: pseudo || "" });
      }
    }
  }
  const pageHeight = document.documentElement.scrollHeight;
  for (const b of out) {
    if (b.kind !== "background") continue;
    b.holdsArtwork = out.some((x) => x !== b && x.kind !== "background" && b.el.contains(x.el) && x.width >= vw * limits.minWidth && x.height >= limits.minHeight && !x.floating && !x.popup);
    b.wrapsPage = b.root || (pageHeight > vh * 3 && b.height > pageHeight * 0.5);
    b.pattern = /repeat/.test(b.repeat) && !/no-repeat/.test(b.repeat) && !/cover|contain|100%/.test(b.size);
    b.textInside = (b.el.innerText || "").trim().length;
  }
  return {
    items: out.map(({ el, ...rest }) => rest).sort((a, b) => a.top - b.top || b.width * b.height - a.width * a.height),
    title: document.title, text: (document.body ? document.body.innerText : "").slice(0, 1500), pageHeight, vw, vh
  };
}

const within = (work, ms) => { let timer; return Promise.race([work, new Promise((_, no) => { timer = setTimeout(() => no(new Error("FRAME_TIMEOUT")), ms); })]).finally(() => clearTimeout(timer)); };
async function collect(page) {
  const vh = page.viewportSize().height;
  const main = await page.evaluate(collectVisuals, Object.assign({ vh }, LIMITS));
  const scroll = await page.evaluate(() => scrollY);
  for (const frame of page.frames()) {
    if (frame === page.mainFrame() || frame.parentFrame() !== page.mainFrame()) continue;
    try {
      if (/stripe\.(com|network)|youtube|facebook|google|tiktok\.com\/embed/.test(frame.url())) continue;
      const el = await within(frame.frameElement(), 2500);
      const box = await within(el.evaluate((n) => { const r = n.getBoundingClientRect(), s = getComputedStyle(n); let fixed = false; for (let x = n; x && x.nodeType === 1; x = x.parentElement) if (getComputedStyle(x).position === "fixed") fixed = true; return { x: r.left, y: r.top, width: r.width, height: r.height, skip: fixed || s.display === "none" || s.visibility === "hidden" }; }), 2500);
      if (box.skip || box.width < main.vw * 0.8 || box.height < vh * 0.5) continue;
      const inner = await within(frame.evaluate(collectVisuals, Object.assign({ vh }, LIMITS)), 4000);
      const shift = Math.round(box.y + scroll);
      inner.items.forEach((x) => { x.top += shift; x.left += Math.round(box.x); x.frame = true; main.items.push(x); });
      main.text += " " + inner.text;
      main.pageHeight = Math.max(main.pageHeight, shift + inner.pageHeight);
    } catch (err) { /* detached or slow frame */ }
  }
  main.items = main.items.filter((x) => x.top <= vh * LIMITS.maxScreens).sort((a, b) => a.top - b.top || b.width * b.height - a.width * a.height);
  return main;
}

/* Applies the company definition to the collected visuals. Pure, so it can be tested without a browser.
   Also identifies when multiple visual elements form one composite opening section. */
export function firstPrincipal(items, view) {
  const vw = view.vw, vh = view.vh, ignored = [];
  const big = (x) => x.width >= vw * LIMITS.minWidth && x.height >= LIMITS.minHeight;
  const bandVisual = (x) => x.width >= vw * 0.22 && x.height >= 72;
  const usable = (x) => !x.floating && !x.popup && !x.header && big(x) && !(x.kind === "img" && x.naturalWidth === 0);
  const carries = (x) => items.some((y) => {
    if (y === x || y.url === x.url || y.kind === "background" || !usable(y) || y.width * y.height * 1.35 > x.width * x.height) return false;
    const w = Math.min(x.left + x.width, y.left + y.width) - Math.max(x.left, y.left), h = Math.min(x.top + x.height, y.top + y.height) - Math.max(x.top, y.top);
    return w > 0 && h > 0 && w * h >= y.width * y.height * 0.8;
  });
  const reasonOf = (x) => {
    if (x.floating) return "floating";
    if (x.popup) return "popup";
    if (x.header) return "navigation";
    if (x.kind === "background" && (x.wrapsPage || x.pattern)) return "page-backdrop";
    if (x.holdsArtwork || (big(x) && carries(x))) return "behind-artwork";
    if (x.kind === "background" && x.textInside > 400) return "text-backdrop";
    if (/^data:image\/svg/i.test(x.url) || /\.svg(\?|#|$)/i.test(x.url)) return "vector";
    if (!big(x)) return "small";
    return "";
  };
  const principal = [];
  for (const x of items) {
    const why = reasonOf(x);
    if (why) ignored.push({ why, kind: x.kind, url: String(x.url || "").slice(0, 200), top: x.top, left: x.left, width: x.width, height: x.height, floating: x.floating, popup: x.popup, header: x.header, naturalWidth: x.naturalWidth });
    else principal.push(x);
  }
  // Check for an opening composite band (e.g. 2–4 side-by-side product visuals forming the hero row near the top).
  let compositeRect = null;
  const bandCandidates = items.filter((x) => !x.floating && !x.popup && !x.header && x.kind !== "background" && x.top <= vh * 1.15 && bandVisual(x) && !/^data:image\/svg/i.test(x.url) && !/\.svg(\?|#|$)/i.test(x.url) && !(x.kind === "img" && x.naturalWidth === 0));
  if (!principal.length && bandCandidates.length >= 2) {
    const topBand = bandCandidates[0].top;
    const group = bandCandidates.filter((x) => Math.abs(x.top - topBand) <= 80 && x.top + x.height <= topBand + vh * 1.3);
    if (group.length >= 2) {
      const l = Math.max(0, Math.min(...group.map((x) => x.left)));
      const t = Math.max(0, Math.min(...group.map((x) => x.top)));
      const r = Math.min(vw, Math.max(...group.map((x) => x.left + x.width)));
      const b = Math.max(...group.map((x) => x.top + x.height));
      if (r - l >= vw * 0.55 && b - t >= 110) {
        compositeRect = { left: Math.round(l), top: Math.round(t), width: Math.round(r - l), height: Math.round(b - t), parts: group.length };
      }
    }
  }
  // Same band at the top: visually larger artwork wins.
  principal.sort((a, b) => (Math.abs(a.top - b.top) <= 24 ? b.width * b.height - a.width * a.height : a.top - b.top));
  const working = principal.filter((x) => x.kind === "canvas" || !(x.kind === "img" && x.naturalWidth === 0));
  const first = principal[0] || null;
  let pick = working[0] || null;
  const notes = [];
  if (!pick && compositeRect) {
    pick = { kind: "composite", url: "", left: compositeRect.left, top: compositeRect.top, width: compositeRect.width, height: compositeRect.height, naturalWidth: null, naturalHeight: null, parts: compositeRect.parts };
    notes.push("composite-hero-section");
  } else if (principal.length >= 2 && pick && Math.abs(principal[0].top - principal[1].top) <= 24 && Math.abs(principal[0].left - principal[1].left) > 40) {
    notes.push("multi-element-opening");
    const l = Math.max(0, Math.min(principal[0].left, principal[1].left)), t = Math.max(0, Math.min(principal[0].top, principal[1].top));
    const r = Math.min(vw, Math.max(principal[0].left + principal[0].width, principal[1].left + principal[1].width)), b = Math.max(principal[0].top + principal[0].height, principal[1].top + principal[1].height);
    compositeRect = { left: Math.round(l), top: Math.round(t), width: Math.round(r - l), height: Math.round(b - t), parts: 2 };
  }
  if (first && pick && first !== pick && pick.kind !== "composite") notes.push("first-image-broken");
  if (pick && pick.top > vh * 1.6) notes.push("below-opening");
  return { pick, first, compositeRect, broken: first && first !== pick && pick && pick.kind !== "composite" ? first.url : null, review: !pick || notes.some((n) => n === "first-image-broken" || n === "below-opening" || n === "composite-hero-section"), notes, principal: principal.slice(0, 6), ignored: ignored.slice(0, 12) };
}

/* ---------------- Stage D: deterministic visual hashing & similarity (runs in Chromium) ---------------- */
function mimeFromBytes(b) {
  if (!b || b.length < 16) return null;
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70 && b[8] === 0x61 && b[9] === 0x76 && b[10] === 0x69 && b[11] === 0x66) return "image/avif";
  return null;
}
function dataUrl(bytes) {
  const mime = mimeFromBytes(bytes) || "image/png";
  return `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
}
export function hammingHex(a, b) {
  if (!a || !b || a.length !== b.length) return 64;
  let dist = 0;
  for (let i = 0; i < a.length; i += 1) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) { dist += x & 1; x >>= 1; }
  }
  return dist;
}
export async function imageSignature(page, bytes) {
  if (!bytes || !bytes.length) return null;
  const src = dataUrl(bytes);
  return page.evaluate(async (url) => {
    const img = new Image(); img.src = url; await img.decode();
    // 1) 64-bit dHash (9x8 luminance gradient)
    const ch = document.createElement("canvas"); ch.width = 9; ch.height = 8;
    const xh = ch.getContext("2d"); xh.fillStyle = "#fff"; xh.fillRect(0, 0, 9, 8); xh.drawImage(img, 0, 0, 9, 8);
    const dh = xh.getImageData(0, 0, 9, 8).data;
    const lum = (i) => dh[i] * 0.299 + dh[i + 1] * 0.587 + dh[i + 2] * 0.114;
    let bits = "";
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) bits += lum((y * 9 + x) * 4) > lum((y * 9 + x + 1) * 4) ? "1" : "0";
    }
    let hex = "";
    for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
    // 2) 24x24 RGB + luminance thumbnail for structural comparison
    const ct = document.createElement("canvas"); ct.width = ct.height = 24;
    const xt = ct.getContext("2d"); xt.fillStyle = "#fff"; xt.fillRect(0, 0, 24, 24); xt.drawImage(img, 0, 0, 24, 24);
    const dt = xt.getImageData(0, 0, 24, 24).data, rgb = [], grey = [];
    for (let i = 0; i < dt.length; i += 4) {
      rgb.push(dt[i], dt[i + 1], dt[i + 2]);
      grey.push(dt[i] * 0.299 + dt[i + 1] * 0.587 + dt[i + 2] * 0.114);
    }
    return { dHash: hex, rgb, grey, width: img.naturalWidth, height: img.naturalHeight, ratio: img.naturalWidth / Math.max(1, img.naturalHeight) };
  }, src).catch(() => null);
}
export function compareSignatures(p, q) {
  if (!p || !q || !p.rgb || !q.rgb || !p.grey || !q.grey) return { same: false, dHashDistance: 64, ssim: 0, diff: null, ratioDiff: null };
  const dHashDistance = hammingHex(p.dHash, q.dHash);
  const diff = p.rgb.reduce((n, v, i) => n + Math.abs(v - q.rgb[i]), 0) / p.rgb.length;
  const n = p.grey.length;
  const muP = p.grey.reduce((a, b) => a + b, 0) / n, muQ = q.grey.reduce((a, b) => a + b, 0) / n;
  let varP = 0, varQ = 0, cov = 0;
  for (let i = 0; i < n; i += 1) { const dp = p.grey[i] - muP, dq = q.grey[i] - muQ; varP += dp * dp; varQ += dq * dq; cov += dp * dq; }
  varP /= n; varQ /= n; cov /= n;
  const c1 = (0.01 * 255) ** 2, c2 = (0.03 * 255) ** 2;
  const ssim = ((2 * muP * muQ + c1) * (2 * cov + c2)) / ((muP * muP + muQ * muQ + c1) * (varP + varQ + c2));
  const ratioDiff = Math.abs(Math.log(Math.max(0.01, p.ratio) / Math.max(0.01, q.ratio)));
  const same = ratioDiff < 0.14 && ((diff < 14) || (dHashDistance <= 6 && ssim >= 0.85) || (ssim >= 0.92 && diff < 22));
  return { same, dHashDistance, ssim: Math.round(ssim * 1000) / 1000, diff: Math.round(diff * 10) / 10, ratioDiff: Math.round(ratioDiff * 1000) / 1000 };
}
export async function compareImageBytes(page, a, b) {
  const [sa, sb] = await Promise.all([imageSignature(page, a), imageSignature(page, b)]);
  return compareSignatures(sa, sb);
}

/* ---------------- Stage C: bounded browser network image inventory ---------------- */
function normalizeImgUrlKey(raw) {
  try { const u = new URL(raw); return u.hostname.toLowerCase() + u.pathname; } catch (err) { return String(raw || ""); }
}
function matchNetworkEntry(netMap, targetUrl) {
  if (!targetUrl) return null;
  if (netMap.has(targetUrl)) return netMap.get(targetUrl);
  const norm = normalizeImgUrlKey(targetUrl);
  for (const entry of netMap.values()) {
    if (normalizeImgUrlKey(entry.requestedUrl) === norm || normalizeImgUrlKey(entry.finalUrl) === norm) return entry;
    if (entry.redirectChain && entry.redirectChain.some((u) => u === targetUrl || normalizeImgUrlKey(u) === norm)) return entry;
  }
  return null;
}

async function settle(page, ms) {
  const until = Date.now() + ms;
  let last = "", same = 0;
  while (Date.now() < until) {
    const now = await collect(page).then((r) => r.items.filter((x) => !x.floating && !x.popup && x.width > 150 && x.height > 90).slice(0, 4).map((x) => [x.url, x.top, x.height, x.naturalWidth, x.complete].join("|")).join("\n")).catch(() => "");
    if (now && now === last && !/\|false$/m.test(now)) { same += 1; if (same >= 2) return; } else same = 0;
    last = now;
    await page.waitForTimeout(350);
  }
}

/* Temporarily hide floating/sticky/popup/cookie/alert overlays during a tight hero crop screenshot. */
async function withHiddenOverlays(page, fn) {
  const styleId = "__fh_hide_overlays__";
  await page.evaluate((id) => {
    const hidden = [];
    for (const el of document.querySelectorAll("body *")) {
      const s = getComputedStyle(el);
      const name = `${typeof el.className === "string" ? el.className : ""} ${el.id || ""}`;
      const overlay = s.position === "fixed" || (s.position === "sticky" && el.getBoundingClientRect().height < innerHeight * 0.25) ||
        /(^|[\s_-])(pop-?ups?|modal|toast|notif\w*|sales-?alert|cookie\w*|gdpr|consent|whats-?app|wa-?(?:btn|button|float)|countdown|buyer-?(?:pop|toast|alert|notif))([\s_-]|$)/i.test(name);
      if (overlay && s.visibility !== "hidden") { hidden.push([el, el.style.visibility]); el.style.setProperty("visibility", "hidden", "important"); }
    }
    window[id] = hidden;
  }, styleId).catch(() => {});
  try { return await fn(); }
  finally {
    await page.evaluate((id) => {
      for (const [el, prev] of window[id] || []) { if (prev) el.style.visibility = prev; else el.style.removeProperty("visibility"); }
      delete window[id];
    }, styleId).catch(() => {});
  }
}

/* Opens one website and runs Stages B, C, D and E. Never bypasses TLS or security controls. */
export async function inspectWebsite(browser, url, options = {}) {
  let timer, open = null;
  const limit = new Promise((resolve) => { timer = setTimeout(() => resolve({ url, ok: false, method: "browser-render", error: "TIMEOUT", stage: "render", detail: "The website did not finish within the time limit." }), options.limitMs || 75000); });
  const result = await Promise.race([inspect(browser, url, options, (context) => { open = context; }), limit]);
  clearTimeout(timer);
  if (open) await Promise.race([open.close().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
  return result;
}

async function inspect(browser, url, options, opened) {
  const approvedDomains = options.approvedDomains || DEFAULT_APPROVED_DOMAINS;
  const approvedImageHosts = options.approvedImageHosts || DEFAULT_IMAGE_HOSTS;
  const safeNav = options.allowLoopbackForTest ? { ok: true, url } : options.allowTestHosts ? validateSafeUrl(url) : await assertSafeDestination(url, { allowedDomains: approvedDomains });
  if (!safeNav.ok) {
    return { url, ok: false, method: "browser-render", stage: "security-check", error: safeNav.reason, detail: `Blocked navigation (${safeNav.reason}).` };
  }
  const view = options.viewport || PHONE, mobile = view.width < 700;
  const context = await browser.newContext({ viewport: view, userAgent: mobile ? USER_AGENT : undefined, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1, locale: "ms-MY", serviceWorkers: "block", reducedMotion: "reduce", ignoreHTTPSErrors: false });
  opened(context);
  let pageRef = null;
  // Enforce route-level security guard for external websites (never block test harness prepare()).
  if (!options.allowTestHosts && !options.allowLoopbackForTest && !options.prepare) {
    await context.route("**/*", async (route) => {
      const req = route.request(), rUrl = req.url(), type = req.resourceType();
      if (/^(data|blob|about):/i.test(rUrl)) return route.continue();
      const check = validateSafeUrl(rUrl);
      if (!check.ok) return route.abort("blockedbyclient");
      if (type === "document" && req.isNavigationRequest() && pageRef && req.frame() === pageRef.mainFrame() && !hostMatches(check.host, approvedDomains)) {
        return route.abort("blockedbyclient");
      }
      return route.continue();
    });
  }
  if (options.prepare) await options.prepare(context);
  const page = await context.newPage();
  pageRef = page;
  page.on("dialog", (d) => d.dismiss().catch(() => {}));

  // Stage C: bounded browser network image inventory.
  const netInventory = new Map();
  let netBytesTotal = 0;
  const pendingReads = [];
  page.on("response", (res) => {
    try {
      const req = res.request(), type = req.resourceType(), ct = String(res.headers()["content-type"] || "").toLowerCase();
      if (type !== "image" && !/^image\/(webp|jpeg|png|avif)/.test(ct)) return;
      if (!res.ok() || netInventory.size >= LIMITS.maxNetEntries || netBytesTotal >= LIMITS.maxNetTotalBytes) return;
      const finalUrl = res.url();
      const chain = [];
      let prev = req.redirectedFrom();
      while (prev && chain.length < 6) { chain.unshift(prev.url()); prev = prev.redirectedFrom(); }
      const requestedUrl = chain[0] || req.url();
      const entry = { requestedUrl, finalUrl, redirectChain: chain, status: res.status(), mimeType: ct.split(";")[0] || "", bytes: null, sha256: null, size: 0 };
      netInventory.set(finalUrl, entry);
      const p = res.body().then((buf) => {
        if (buf && buf.length && buf.length <= LIMITS.maxNetBytes && netBytesTotal + buf.length <= LIMITS.maxNetTotalBytes) {
          const valid = mimeFromBytes(buf);
          if (valid) { entry.bytes = buf; entry.size = buf.length; entry.mimeType = valid; entry.sha256 = createHash("sha256").update(buf).digest("hex"); netBytesTotal += buf.length; }
        }
      }).catch(() => {});
      pendingReads.push(p);
    } catch (err) {}
  });

  const out = { url, viewport: `${view.width}x${view.height}`, ok: false, method: "browser-render", stage: "render", networkCount: 0, visualMatch: null };
  try {
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: options.timeoutMs || 25000 });
    out.http = response ? response.status() : null;
    if (!response || response.status() >= 400) { out.stage = "navigate"; out.error = `HTTP_${out.http || "NO_RESPONSE"}`; return out; }
    out.finalUrl = page.url();
    if (!options.allowTestHosts && !options.allowLoopbackForTest && !options.prepare) {
      const fin = await assertSafeDestination(out.finalUrl, { allowedDomains: approvedDomains });
      if (!fin.ok) { out.stage = "redirect-check"; out.error = fin.reason; out.detail = `Redirect blocked: ${fin.reason}`; return out; }
    }
    await page.waitForLoadState("load", { timeout: 9000 }).catch(() => {});
    await settle(page, options.settleMs || 6000);
    let seen = await collect(page);
    let choice = firstPrincipal(seen.items, seen);
    // Bounded scroll: at most three screens, only to trigger lazy loading of the first content images, then back to the top.
    if (!choice.pick || choice.broken || choice.pick.top > view.height) {
      for (let i = 1; i <= 3; i += 1) { await page.evaluate((y) => scrollTo(0, y), Math.round(view.height * 0.8 * i)); await page.waitForTimeout(450); }
      await page.evaluate(() => scrollTo(0, 0));
      await settle(page, 3000);
      seen = await collect(page);
      choice = firstPrincipal(seen.items, seen);
    }
    await Promise.allSettled(pendingReads);
    out.networkCount = [...netInventory.values()].filter((e) => e.bytes).length;
    out.title = seen.title.slice(0, 120);
    if (PARKED.test(seen.title) || (PARKED.test(seen.text.slice(0, 600)) && seen.pageHeight < view.height * 2.5)) { out.stage = "parked-check"; out.error = "DOMAIN_EXPIRED_PAGE"; return out; }
    if (MAINTENANCE.test(seen.title) || (MAINTENANCE.test(seen.text.slice(0, 800)) && seen.pageHeight < view.height * 2.5)) { out.stage = "maintenance-check"; out.error = "MAINTENANCE_PAGE"; return out; }
    if (SOFT_404.test(seen.title.trim()) && seen.pageHeight < view.height * 2.5) { out.stage = "soft404-check"; out.error = "SOFT_404_PAGE"; return out; }
    if (ORIGIN_ERR.test(seen.title) || (ORIGIN_ERR.test(seen.text.slice(0, 600)) && seen.pageHeight < view.height * 2.5)) { out.stage = "origin-check"; out.error = "ORIGIN_ERROR_PAGE"; return out; }
    Object.assign(out, { pick: choice.pick, broken: choice.broken, compositeRect: choice.compositeRect || null, review: choice.review, notes: choice.notes, principal: choice.principal, ignored: choice.ignored });
    if (!choice.pick) { await shoot(); out.stage = "discover"; out.error = "NO_PRINCIPAL_VISUAL"; return out; }
    out.ok = true;
    out.stage = "discovered";

    if (options.capture) {
      const target = choice.pick;
      const canUseSourceUrl = target.url && /^https?:/i.test(target.url) && target.kind !== "composite" && target.kind !== "canvas";
      if (canUseSourceUrl) {
        // Stage C: recover directly from the browser network inventory first (handles signed URLs, redirects, cache).
        const netHit = matchNetworkEntry(netInventory, target.url);
        let bytes = netHit && netHit.bytes ? netHit.bytes : null;
        if (netHit && netHit.finalUrl) out.sourceFinalUrl = netHit.finalUrl;
        if (!bytes) {
          const allowedImg = options.allowTestHosts || options.allowLoopbackForTest || options.prepare || isApprovedImageUrl(target.url, approvedDomains, approvedImageHosts, out.finalUrl);
          if (allowedImg) {
            /* 2.6.5 §23: a direct image download is a real network request, so its destination (and every
               redirect hop it takes) is validated again — protocol, public IP after DNS resolution and
               approved host. Nothing here disables TLS or browser security. */
            const downloadCheck = options.allowLoopbackForTest || options.allowTestHosts
              ? validateSafeUrl(target.url, { approvedImageHosts, allowedDomains: approvedDomains })
              : await assertSafeDestination(target.url, { allowedDomains: approvedDomains, approvedImageHosts, requireHttps: true });
            if (!downloadCheck.ok) { out.stage = "image-security"; out.ok = false; out.error = downloadCheck.reason || "UNSAFE_IMAGE_DESTINATION"; out.detail = `Direct image download blocked: ${downloadCheck.reason}`; return out; }
            /* Redirects are followed one hop at a time so each destination is validated before it is contacted. */
            let hopUrl = target.url, r = null;
            for (let hop = 0; hop < 4 && !bytes; hop += 1) {
              if (hop > 0) {
                const hopCheck = options.allowLoopbackForTest || options.allowTestHosts
                  ? validateSafeUrl(hopUrl, { approvedImageHosts, allowedDomains: approvedDomains })
                  : await assertSafeDestination(hopUrl, { allowedDomains: approvedDomains, approvedImageHosts, requireHttps: true });
                if (!hopCheck.ok) { out.stage = "image-security"; out.ok = false; out.error = hopCheck.reason || "UNSAFE_REDIRECT"; out.detail = `Image redirect blocked: ${hopCheck.reason}`; return out; }
              }
              r = await context.request.get(hopUrl, { maxRedirects: 0, headers: { referer: out.finalUrl }, timeout: 15000 }).catch(() => null);
              if (!r) break;
              const loc = r.headers() && r.headers()["location"];
              if (r.status() >= 300 && r.status() < 400 && loc) {
                try { hopUrl = new URL(loc, hopUrl).toString(); } catch (e) { break; }
                continue;
              }
              if (r.ok()) {
                const buf = await r.body().catch(() => null);
                if (buf && buf.length <= LIMITS.maxNetBytes && mimeFromBytes(buf)) { bytes = buf; out.sourceFinalUrl = hopUrl; }
              }
              break;
            }
          } else {
            out.stage = "image-security"; out.ok = false; out.error = "IMAGE_HOST_NOT_APPROVED";
          }
        }
        if (bytes && bytes.length) {
          out.bytes = bytes;
          out.sha256 = createHash("sha256").update(bytes).digest("hex");
          out.sourceFrom = netHit && netHit.bytes ? "network-inventory" : "direct-fetch";
          out.stage = "captured";
          // Stage D: deterministic visual confirmation against the rendered top hero box when it is on screen.
          if (options.verifyVisual !== false && target.height >= 80 && target.width >= 80 && target.top >= 0 && target.top < view.height * 2.5) {
            try {
              const clip = { x: Math.max(0, target.left), y: Math.max(0, target.top), width: Math.min(view.width - Math.max(0, target.left), target.width), height: Math.min(target.height, view.height * 1.6) };
              if (clip.width >= 64 && clip.height >= 64) {
                const crop = await withHiddenOverlays(page, () => page.screenshot({ clip, fullPage: true, type: "png" })).catch(() => null);
                if (crop) {
                  const cmp = await compareImageBytes(page, bytes, crop);
                  out.visualMatch = cmp;
                  // Record mismatch honestly for review, without rejecting legitimate cover-cropped or overlay-topped heroes.
                  if (cmp && cmp.dHashDistance > 26 && (cmp.ssim || 0) < 0.35) out.notes = [...new Set((out.notes || []).concat("visual-diff-high"))];
                }
              }
            } catch (err) {}
          }
        } else if (out.ok) {
          out.ok = false; out.stage = "download"; out.error = "ORIGINAL_NOT_DOWNLOADABLE";
        }
      }
      // Stage E: exact hero section screenshot fallback (canvas, composite section, or undownloadable original).
      if (!out.bytes && (target.kind === "canvas" || target.kind === "composite" || options.screenshotFallback) && out.error !== "IMAGE_HOST_NOT_APPROVED") {
        const box = target.kind === "composite" && choice.compositeRect ? choice.compositeRect : target;
        const x = Math.max(0, Math.round(box.left || 0)), y = Math.max(0, Math.round(box.top || 0));
        const width = Math.max(1, Math.min(view.width - x, Math.round(box.width || view.width)));
        const height = Math.max(1, Math.min(view.height * 2, Math.round(box.height || view.height)));
        if (width >= 64 && height >= 64) {
          const shot = await withHiddenOverlays(page, () => page.screenshot({ clip: { x, y, width, height }, fullPage: true, type: "png" })).catch(() => null);
          if (shot && shot.length) {
            out.bytes = shot;
            out.sha256 = createHash("sha256").update(shot).digest("hex");
            out.method = "browser-screenshot";
            out.screenshotFallback = true;
            out.ok = true; out.review = true; out.error = undefined; out.stage = "screenshot-fallback";
          }
        }
      }
    }
    await shoot();
    return out;
  } catch (err) {
    const text = String(err && err.message || err).split("\n")[0];
    out.stage = "navigate";
    out.error = /ERR_NAME_NOT_RESOLVED/.test(text) ? "DNS_FAILED" : /SSL|CERT/.test(text) ? "TLS_FAILED" : /ERR_BLOCKED_BY_CLIENT/.test(text) ? "DOMAIN_NOT_APPROVED" : /Timeout/i.test(text) ? "TIMEOUT" : "UNREACHABLE";
    out.detail = text.slice(0, 200);
    return out;
  }
  async function shoot() {
    if (options.screenshot) await page.screenshot({ path: options.screenshot, clip: { x: 0, y: 0, width: view.width, height: view.height * (options.screens || 1) }, fullPage: true, type: "jpeg", quality: 60 }).catch(() => {});
  }
}

/* Runs `work` over the items with a fixed number of pages. Failures never stop the run. */
export async function runPool(items, size, work) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(size, items.length)) }, async () => { while (next < items.length) { const i = next; next += 1; await work(items[i], i); } }));
}
