/* PLNT FlipHub shared utilities and public page shell (classic script, no modules). */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var CFG = window.FLIPHUB_CONFIG || {};
  var doc = window.document;

  /* ---------------- icons ---------------- */
  var ICON_PATHS = {
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    layers: '<path d="m12.8 2.2-9.2 4a1 1 0 0 0 0 1.8l9.2 4a1.7 1.7 0 0 0 1.4 0l9.2-4a1 1 0 0 0 0-1.8l-9.2-4a1.7 1.7 0 0 0-1.4 0Z"/><path d="m22 17.6-9.2 4a1.7 1.7 0 0 1-1.4 0l-9.2-4"/><path d="m22 12.6-9.2 4a1.7 1.7 0 0 1-1.4 0l-9.2-4"/>',
    grid: '<rect width="7" height="7" x="3" y="3" rx="1.5"/><rect width="7" height="7" x="14" y="3" rx="1.5"/><rect width="7" height="7" x="14" y="14" rx="1.5"/><rect width="7" height="7" x="3" y="14" rx="1.5"/>',
    list: '<line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/>',
    table: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/>',
    external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
    smartphone: '<rect width="14" height="20" x="5" y="2" rx="2.5"/><path d="M12 18h.01"/>',
    tablet: '<rect width="16" height="20" x="4" y="2" rx="2.5"/><line x1="12" x2="12.01" y1="18" y2="18"/>',
    monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
    zoomIn: '<circle cx="11" cy="11" r="8"/><line x1="21" x2="16.7" y1="21" y2="16.7"/><line x1="11" x2="11" y1="8" y2="14"/><line x1="8" x2="14" y1="11" y2="11"/>',
    zoomOut: '<circle cx="11" cy="11" r="8"/><line x1="21" x2="16.7" y1="21" y2="16.7"/><line x1="8" x2="14" y1="11" y2="11"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    checkCircle: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    alert: '<path d="M10.3 3.7 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.7a2 2 0 0 0-3.4 0Z"/><line x1="12" x2="12" y1="9" y2="13"/><line x1="12" x2="12.01" y1="17" y2="17"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    image: '<rect width="18" height="18" x="3" y="3" rx="2.5"/><circle cx="9" cy="9" r="1.6"/><path d="m21 15-4.5-4.5L6 21"/>',
    home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><polyline points="9 22 9 12 15 12 15 22"/>',
    package: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><polyline points="3.3 7 12 12 20.7 7"/><line x1="12" x2="12" y1="22" y2="12"/>',
    megaphone: '<path d="m3 11 18-5v12L3 13v-2Z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
    clipboard: '<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
    wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9l-3.8 3.8Z"/>',
    message: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    user: '<path d="M19 21v-2a7 7 0 0 0-14 0v2"/><circle cx="12" cy="7" r="4"/>',
    briefcase: '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
    plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
    printer: '<polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect width="12" height="8" x="6" y="14"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    award: '<circle cx="12" cy="8" r="6"/><path d="M15.5 12.9 17 22l-5-3-5 3 1.5-9.1"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1Z"/>',
    lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    menu: '<line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    chevronLeft: '<path d="m15 18-6-6 6-6"/>',
    chevronRight: '<path d="m9 18 6-6-6-6"/>',
    arrowLeft: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    arrowRight: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    trash: '<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
    filter: '<polygon points="22 3 2 3 10 12.5 10 19 14 21 14 12.5 22 3"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
    columns: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M12 3v18"/>',
    sync: '<path d="M21 12a9 9 0 0 1-15.5 6.3L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.3L21 8"/><path d="M21 3v5h-5"/>',
    star: '<polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.7 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2"/>',
    palette: '<circle cx="13.5" cy="6.5" r=".8" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".8" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".8" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".8" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.7 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1a1.6 1.6 0 0 1 1.7-1.7h2c3 0 5.5-2.5 5.5-5.6C22 6 17.5 2 12 2Z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    branch: '<circle cx="6" cy="4" r="2"/><circle cx="6" cy="20" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 6v12M18 10c0 6-6 4-12 8"/>',
    flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V4s-1 1-4 1-5-2-8-2-4 1-4 1Z"/><line x1="4" x2="4" y1="22" y2="15"/>',
    mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>'
  };
  function icon(name, cls) {
    return '<svg class="' + (cls || "icon") + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICON_PATHS[name] || "") + "</svg>";
  }

  /* ---------------- utils ---------------- */
  function escapeHtml(v) {
    if (v === null || v === undefined) return "";
    return String(v).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; });
  }
  function escapeAttr(v) { return escapeHtml(v); }
  function safeUrl(raw) {
    if (!raw || typeof raw !== "string") return "";
    try {
      var u = new URL(raw.trim());
      if (u.username || u.password) return "";
      if (u.protocol !== "https:" && u.protocol !== "http:") return "";
      return u.toString();
    } catch (e) { return ""; }
  }
  function hostOf(url) {
    try { return new URL(url).hostname.toLowerCase().replace(/\.$/, ""); } catch (e) { return ""; }
  }
  function isApprovedHost(host) {
    if (!host) return false;
    var h = String(host).toLowerCase().replace(/\.$/, "");
    if (!/^[a-z0-9.-]+$/.test(h) || h.indexOf(".") < 0) return false;
    return (CFG.approvedDomains || []).some(function (d) { return h === d || h.slice(-(d.length + 1)) === "." + d; });
  }
  function isApprovedUrl(url) {
    var safe = safeUrl(url);
    if (!safe) return false;
    try {
      var u = new URL(safe);
      if (u.username || u.password) return false;
      if (u.port && u.port !== "443" && u.port !== "80") return false;
      return isApprovedHost(u.hostname);
    } catch (e) { return false; }
  }
  function isEmbeddableUrl(url) {
    var safe = safeUrl(url);
    if (!safe) return false;
    try {
      var u = new URL(safe);
      if (u.protocol !== "https:") return false;
      if (u.username || u.password) return false;
      if (u.port && u.port !== "443") return false;
      return isApprovedHost(u.hostname);
    } catch (e) { return false; }
  }
  function httpsCandidate(url) {
    var safe = safeUrl(url);
    if (!safe) return "";
    try {
      var u = new URL(safe);
      if (!isApprovedHost(u.hostname)) return "";
      if (u.username || u.password) return "";
      u.protocol = "https:";
      if (u.port === "80") u.port = "";
      return u.toString();
    } catch (e) { return ""; }
  }
  function normalizeSiteKey(url) {
    var safe = safeUrl(url);
    if (!safe) return "";
    try {
      var u = new URL(safe);
      var host = u.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
      var path = u.pathname.replace(/\/+$/, "");
      return host + path;
    } catch (e) { return ""; }
  }
  function isHttpsUrl(url) { return safeUrl(url).indexOf("https://") === 0; }
  function params() { return new URLSearchParams(window.location.search || ""); }
  function param(name, fallback) { var v = params().get(name); return v === null || v === "" ? (fallback || "") : v.trim(); }
  function buildUrl(page, query) {
    var qs = new URLSearchParams();
    Object.keys(query || {}).forEach(function (k) { if (query[k] !== undefined && query[k] !== null && query[k] !== "") qs.set(k, String(query[k])); });
    var s = qs.toString();
    return page + (s ? "?" + s : "");
  }
  function cleanId(v) { return String(v || "").trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80); }
  function cleanMarket(v) { return String(v || "").toUpperCase() === "SG" ? "SG" : "MY"; }
  function displayName(key) { return String(key || "").replace(/[-_]+/g, " ").replace(/\b\w/g, function (m) { return m.toUpperCase(); }); }
  function initials(name) {
    return String(name || "?").trim().split(/\s+/).slice(0, 2).map(function (p) { return p.charAt(0).toUpperCase(); }).join("") || "?";
  }
  function toHexColor(v) { return /^#[0-9a-fA-F]{6}$/.test(String(v || "")) ? String(v) : ""; }
  function luminance(hex) {
    var c = toHexColor(hex); if (!c) return 0;
    var rgb = [c.slice(1, 3), c.slice(3, 5), c.slice(5, 7)].map(function (h) { var x = parseInt(h, 16) / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  }
  function contrastForeground(hex) { return luminance(hex) > 0.44 ? "#14251D" : "#FFFFFF"; }
  function accentStyle(accent, accent2) {
    var a = toHexColor(accent), b = toHexColor(accent2);
    if (!a) return "";
    return "--product-accent:" + a + ";--product-accent-ink:" + contrastForeground(a) + (b ? ";--product-accent-2:" + b + ";--product-accent-2-ink:" + contrastForeground(b) : "") + ";";
  }
  function formatDate(iso, opts) {
    if (!iso) return "—";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "—";
    try { return d.toLocaleString(FH.i18n.getLang() === "bm" ? "ms-MY" : "en-GB", opts || { day: "2-digit", month: "short", year: "numeric" }); } catch (e) { return d.toISOString().slice(0, 10); }
  }
  function formatDateTime(iso) {
    if (!iso) return "—";
    var d = new Date(iso); if (isNaN(d.getTime())) return "—";
    try { return d.toLocaleString(FH.i18n.getLang() === "bm" ? "ms-MY" : "en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); } catch (e) { return d.toISOString(); }
  }
  function relativeTime(iso) {
    if (!iso) return "—";
    var d = new Date(iso); if (isNaN(d.getTime())) return "—";
    var diff = Math.floor((Date.now() - d.getTime()) / 1000);
    if (diff < 45) return FH.i18n.getLang() === "bm" ? "Baru sahaja" : "Just now";
    if (diff < 3600) return Math.floor(diff / 60) + "m";
    if (diff < 86400) return Math.floor(diff / 3600) + "h";
    if (diff < 604800) return Math.floor(diff / 86400) + "d";
    return formatDate(iso);
  }
  function debounce(fn, wait) {
    var timer = null;
    return function () {
      var args = arguments, ctx = this;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(ctx, args); }, wait || 220);
    };
  }
  var STATUS_CLASS = { "RUNNING": "running", "PAUSE": "pause", "KILL": "kill", "READY": "ready", "REQUEST": "request", "COMPLETE": "complete", "IN PLANNING": "in-planning", "PENDING FORM": "pending-form", "NEW": "new" };
  function statusKey(status) { return String(status || "").toUpperCase().trim(); }
  function statusClass(status) { return "status-" + (STATUS_CLASS[statusKey(status)] || "unknown"); }
  function statusBadge(status) {
    var key = statusKey(status) || "NEW";
    return '<span class="status ' + statusClass(key) + '"><span class="dot" aria-hidden="true"></span>' + escapeHtml(key) + "</span>";
  }
  function requestStatusBadge(status) {
    var s = String(status || "Open");
    var cls = s === "Resolved" ? "status-complete" : s === "In Progress" ? "status-ready" : s === "Closed" ? "status-new" : "status-pause";
    return '<span class="status ' + cls + '"><span class="dot" aria-hidden="true"></span>' + escapeHtml(FH.i18n.t("requests.status." + s)) + "</span>";
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    try {
      var ta = doc.createElement("textarea"); ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.left = "-9999px";
      doc.body.appendChild(ta); ta.select(); var ok = doc.execCommand("copy"); doc.body.removeChild(ta); return ok;
    } catch (e) { return false; }
  }
  function downloadBlob(filename, content, mime) {
    var blob = new Blob([content], { type: mime || "application/json" });
    var url = URL.createObjectURL(blob);
    var a = doc.createElement("a"); a.href = url; a.download = filename; doc.body.appendChild(a); a.click(); doc.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 800);
  }
  function downloadJSON(filename, obj) { downloadBlob(filename, JSON.stringify(obj, null, 2), "application/json"); }
  function toast(message, type) {
    var stack = doc.getElementById("fh-toast-stack");
    if (!stack) { stack = doc.createElement("div"); stack.id = "fh-toast-stack"; stack.className = "toast-stack"; stack.setAttribute("role", "status"); stack.setAttribute("aria-live", "polite"); doc.body.appendChild(stack); }
    var el = doc.createElement("div"); el.className = "toast" + (type ? " is-" + type : "");
    el.innerHTML = icon(type === "error" ? "alert" : type === "warn" ? "info" : "checkCircle", "icon-sm") + "<span>" + escapeHtml(message) + "</span>";
    stack.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 3400);
  }
  function openModal(opts) {
    closeModal();
    var backdrop = doc.createElement("div");
    backdrop.className = "modal-backdrop"; backdrop.id = "fh-modal-backdrop";
    backdrop.innerHTML = '<div class="modal' + (opts && opts.wide ? " modal-wide" : "") + '" role="dialog" aria-modal="true" aria-labelledby="fh-modal-title">' +
      '<div class="modal-head"><h2 id="fh-modal-title">' + escapeHtml(opts && opts.title || "") + '</h2><button type="button" class="btn-icon is-ghost" data-modal-close aria-label="' + escapeHtml(FH.i18n.t("common.close")) + '">' + icon("x", "icon-sm") + "</button></div>" +
      '<div class="modal-body" id="fh-modal-body"></div>' +
      (opts && opts.footerHtml ? '<div class="modal-foot" id="fh-modal-foot">' + opts.footerHtml + "</div>" : "") + "</div>";
    var body = backdrop.querySelector("#fh-modal-body");
    if (typeof opts.bodyHtml === "string") body.innerHTML = opts.bodyHtml; else if (opts.bodyNode) body.appendChild(opts.bodyNode);
    backdrop.addEventListener("click", function (e) { if (e.target === backdrop || e.target.closest("[data-modal-close]")) closeModal(); });
    doc.body.appendChild(backdrop);
    doc.body.style.overflow = "hidden";
    if (typeof opts.onMount === "function") opts.onMount(backdrop);
    return backdrop;
  }
  function closeModal() {
    var m = doc.getElementById("fh-modal-backdrop"); if (m && m.parentNode) m.parentNode.removeChild(m);
    doc.body.style.overflow = "";
  }
  doc.addEventListener("keydown", function (e) { if (e.key === "Escape") { closeModal(); } });

  function errText(err) {
    if (!err) return FH.i18n.t("error.generic");
    var map = {
      NETWORK: "error.network", TIMEOUT: "error.timeout", RATE_LIMITED: "error.rateLimited",
      UNAUTHORIZED: "error.unauthorized", FORBIDDEN: "error.forbidden",
      ROLES_NOT_CONFIGURED: "error.rolesNotConfigured", ROLE_MAPPING_REQUIRED: "error.roleMappingRequired",
      ACCESS_NOT_CONFIGURED: "error.accessNotConfigured", UPSTREAM: "error.upstream",
      INVALID_RESPONSE: "error.invalidResponse", NOT_FOUND: "error.notFound",
      SERVICE_UNAVAILABLE: "error.clickupNotConfigured", CANCELLED: "shell.cancelled",
      PARTIAL_RETRIEVAL: "error.partial", R2_NOT_CONFIGURED: "error.r2NotConfigured"
    };
    return FH.i18n.t(map[err.code] || "error.generic");
  }
  FH.util = {
    escapeHtml: escapeHtml, escape: escapeHtml, esc: escapeHtml, escapeAttr: escapeAttr, icon: icon,
    safeUrl: safeUrl, hostOf: hostOf, errText: errText, isApprovedHost: isApprovedHost,
    isApprovedUrl: isApprovedUrl, isEmbeddableUrl: isEmbeddableUrl, httpsCandidate: httpsCandidate,
    normalizeSiteKey: normalizeSiteKey, isHttpsUrl: isHttpsUrl, params: params, param: param,
    buildUrl: buildUrl, cleanId: cleanId, cleanMarket: cleanMarket, displayName: displayName,
    initials: initials, toHexColor: toHexColor, contrastForeground: contrastForeground,
    accentStyle: accentStyle, formatDate: formatDate, formatDateTime: formatDateTime,
    relativeTime: relativeTime, debounce: debounce, statusKey: statusKey, statusClass: statusClass,
    statusBadge: statusBadge, requestStatusBadge: requestStatusBadge, copyText: copyText,
    downloadJSON: downloadJSON, downloadBlob: downloadBlob, toast: toast,
    openModal: openModal, closeModal: closeModal
  };
  FH.ui = { icon: icon, toast: toast, openModal: openModal, closeModal: closeModal };

  function brandHtml(linkTo) {
    return '<a class="brand" href="' + escapeAttr(linkTo || "index.html") + '" aria-label="PLNT FlipHub">' +
      '<span class="brand-mark"><img src="assets/images/logos/logo-mark.svg" alt="" width="24" height="24"></span>' +
      '<span class="brand-text"><span class="brand-kicker">PLNT</span><span class="brand-name">FlipHub</span></span></a>';
  }
  function languageButtons() {
    var lang = FH.i18n.getLang();
    return '<div class="segmented" role="group" aria-label="' + escapeAttr(FH.i18n.t("nav.language")) + '">' +
      '<button type="button" class="segment' + (lang === "en" ? " is-active" : "") + '" data-set-lang="en" aria-pressed="' + (lang === "en") + '">EN</button>' +
      '<button type="button" class="segment' + (lang === "bm" ? " is-active" : "") + '" data-set-lang="bm" aria-pressed="' + (lang === "bm") + '">BM</button></div>';
  }
  function selectLanguage(lang) {
    var selected = FH.i18n.setLang(lang === "bm" ? "bm" : "en");
    var overlay = doc.getElementById("lang-overlay");
    if (overlay) { overlay.innerHTML = ""; overlay.hidden = true; }
    doc.documentElement.lang = selected === "bm" ? "ms" : "en";
    FH.i18n.apply(doc);
    refreshPublicShell();
    try { doc.dispatchEvent(new CustomEvent("fh:language-changed", { detail: { lang: selected } })); } catch (e) {}
    return selected;
  }
  function modePillHtml() {
    var available = FH.data && FH.data.getState ? FH.data.getState().apiAvailable : false;
    return '<span class="badge ' + (available ? "badge-connected" : "badge-neutral") + '" data-api-pill>' + escapeHtml(available ? FH.i18n.t("mode.live") : FH.i18n.t("mode.offline")) + "</span>";
  }
  function renderPublicHeader(active) {
    var host = doc.getElementById("site-header");
    if (!host) return;
    var t = FH.i18n.t;
    host.className = "site-header";
    host.innerHTML = '<div class="container nav-inner"><div class="nav-left">' + brandHtml("index.html") +
      '<nav class="nav-links" aria-label="Primary"><a class="nav-link' + (active === "index" ? " is-active" : "") + '" href="index.html">' + escapeHtml(t("nav.catalogue")) + "</a></nav></div>" +
      '<div class="nav-actions">' + modePillHtml() + '<div class="hide-on-mobile">' + languageButtons() + "</div>" +
      '<div class="popover-anchor"><button type="button" class="btn-icon is-ghost" id="pub-theme-toggle" aria-label="' + escapeAttr(t("nav.appearance")) + '" aria-expanded="false">' + icon("palette", "icon-sm") + '</button><div class="popover" id="pub-theme-pop" hidden></div></div>' +
      (CFG.publicOnly ? "" : '<a class="btn btn-sm btn-primary hide-on-mobile" href="login.html">' + escapeHtml(t("nav.employee")) + "</a>") +
      '<button type="button" class="btn-icon is-ghost mobile-nav-toggle" id="pub-menu-toggle" aria-label="' + escapeAttr(t("nav.menu")) + '" aria-expanded="false">' + icon("menu", "icon-sm") + "</button></div></div>" +
      '<div class="mobile-nav" id="pub-mobile-nav"><a class="nav-link" href="index.html">' + escapeHtml(t("nav.catalogue")) + "</a>" +
      '<div class="mobile-nav-row">' + languageButtons() + (CFG.publicOnly ? "" : '<a class="btn btn-sm btn-primary" href="login.html">' + escapeHtml(t("nav.employee")) + "</a>") + "</div></div>";
    var pop = host.querySelector("#pub-theme-pop");
    pop.innerHTML = FH.theme.renderPanelHtml();
    FH.theme.bindPanel(pop);
    var toggle = host.querySelector("#pub-theme-toggle");
    toggle.onclick = function (event) { event.stopPropagation(); pop.hidden = !pop.hidden; toggle.setAttribute("aria-expanded", String(!pop.hidden)); };
    var menu = host.querySelector("#pub-menu-toggle"), mobile = host.querySelector("#pub-mobile-nav");
    menu.onclick = function () { var open = mobile.classList.toggle("is-open"); menu.setAttribute("aria-expanded", String(open)); };
  }
  function renderPublicFooter() {
    var host = doc.getElementById("site-footer");
    if (!host) return;
    host.className = "site-footer";
    host.innerHTML = '<div class="container footer-inner"><div class="row-sm">' + brandHtml("index.html") + '<span class="t-meta">PLNT.co · ' + escapeHtml(FH.i18n.t("brand.prototype")) + "</span></div>" +
      '<div class="footer-links">' + languageButtons() + (CFG.publicOnly ? "" : '<a href="login.html">' + escapeHtml(FH.i18n.t("nav.employee")) + "</a>") + "</div></div>";
  }
  function refreshPublicShell() {
    if (!doc.body || doc.body.getAttribute("data-scope") === "employee") return;
    var page = doc.body.getAttribute("data-page") || "index";
    if (page === "login") return;
    renderPublicHeader(page);
    renderPublicFooter();
  }
  function updatePublicModePill() {
    doc.querySelectorAll("[data-api-pill]").forEach(function (pill) {
      var available = FH.data && FH.data.getState ? FH.data.getState().apiAvailable : false;
      pill.textContent = available ? FH.i18n.t("mode.live") : FH.i18n.t("mode.offline");
      pill.className = "badge " + (available ? "badge-connected" : "badge-neutral");
    });
  }
  function bootPublic() {
    var page = doc.body.getAttribute("data-page") || "index";
    if (page === "login") { if (FH.auth && FH.auth.initLoginPage) FH.auth.initLoginPage(); return; }
    refreshPublicShell();
    if (FH.data && FH.data.getHealth) FH.data.getHealth().then(updatePublicModePill).catch(updatePublicModePill);
    if (page === "index" && FH.catalogue) FH.catalogue.initHome();
    else if (page === "public-preview" && FH.catalogue) FH.catalogue.initPublicPreview();
    else if (page === "public-compare" && FH.catalogue) FH.catalogue.initPublicCompare();
  }

  FH.app = {
    renderPublicHeader: renderPublicHeader, renderPublicFooter: renderPublicFooter,
    brandHtml: brandHtml, languageButtons: languageButtons, selectLanguage: selectLanguage,
    refreshPublicShell: refreshPublicShell, updatePublicModePill: updatePublicModePill,
    bindLanguageButtons: function () {}, bootPublic: bootPublic
  };

  doc.addEventListener("click", function (event) {
    var button = event.target.closest("[data-set-lang]");
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    selectLanguage(button.getAttribute("data-set-lang"));
  });
  doc.addEventListener("DOMContentLoaded", function () {
    FH.i18n.apply(doc);
    FH.theme.apply();
    if (doc.body && doc.body.getAttribute("data-scope") === "employee") return;
    bootPublic();
  });
})(window);
