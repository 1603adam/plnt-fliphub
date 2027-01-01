/* PLNT FlipHub 2.2 — shared utilities and the public page shell (classic script, no modules). */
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
    send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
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
    more: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
    sliders: '<line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/><circle cx="9" cy="6" r="2" fill="var(--surface)"/><circle cx="15" cy="12" r="2" fill="var(--surface)"/><circle cx="8" cy="18" r="2" fill="var(--surface)"/>',
    wifiOff: '<path d="M2 8.8a15 15 0 0 1 4.2-2.6"/><path d="M22 8.8a15 15 0 0 0-11.3-3.7"/><path d="M5 12.9a10 10 0 0 1 5.2-2.7"/><path d="M19 12.9a10 10 0 0 0-2.4-1.6"/><path d="M8.5 16.4a5 5 0 0 1 7 0"/><path d="M12 20h.01"/><path d="m2 2 20 20"/>',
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
  function safeUrl(raw) {
    if (!raw || typeof raw !== "string") return "";
    try {
      var u = new URL(raw.trim());
      if (u.username || u.password) return "";
      if (u.protocol !== "https:" && u.protocol !== "http:") return "";
      return u.toString();
    } catch (e) { return ""; }
  }
  function hostOf(url) { try { return new URL(url).hostname.toLowerCase().replace(/\.$/, ""); } catch (e) { return ""; } }
  function isApprovedHost(host) {
    if (!host) return false;
    var h = String(host).toLowerCase().replace(/\.$/, "");
    if (!/^[a-z0-9.-]+$/.test(h) || h.indexOf(".") < 0) return false;
    return (CFG.approvedDomains || []).some(function (d) { return h === d || h.slice(-(d.length + 1)) === "." + d; });
  }
  function isApprovedUrl(url) {
    var safe = safeUrl(url); if (!safe) return false;
    try { var u = new URL(safe); if (u.port && u.port !== "443" && u.port !== "80") return false; return isApprovedHost(u.hostname); } catch (e) { return false; }
  }
  function isEmbeddableUrl(url) {
    var safe = safeUrl(url); if (!safe) return false;
    try { var u = new URL(safe); if (u.protocol !== "https:" || (u.port && u.port !== "443")) return false; return isApprovedHost(u.hostname); } catch (e) { return false; }
  }
  function sameOriginPath(url) { return typeof url === "string" && /^\/api\/fh\/(private|public)\/assets\/[A-Za-z0-9_-]+\/(my|sg)\/(hero|thumbnail)(\?v=\d+)?$/.test(url) ? url : ""; }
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
  function initials(name) { return String(name || "?").trim().split(/\s+/).slice(0, 2).map(function (p) { return p.charAt(0).toUpperCase(); }).join("") || "?"; }
  function toHexColor(v) { return /^#[0-9a-fA-F]{6}$/.test(String(v || "")) ? String(v) : ""; }
  function locale() { return FH.i18n && FH.i18n.getLang() === "bm" ? "ms-MY" : "en-GB"; }
  function formatDate(iso, opts) {
    if (!iso) return "—";
    var d = new Date(iso); if (isNaN(d.getTime())) return "—";
    try { return d.toLocaleDateString(locale(), opts || { day: "2-digit", month: "short", year: "numeric" }); } catch (e) { return d.toISOString().slice(0, 10); }
  }
  function formatDateTime(iso) {
    if (!iso) return "—";
    var d = new Date(iso); if (isNaN(d.getTime())) return "—";
    try { return d.toLocaleString(locale(), { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); } catch (e) { return d.toISOString(); }
  }
  function formatTime(iso) {
    if (!iso) return "—";
    var d = new Date(iso); if (isNaN(d.getTime())) return "—";
    try { return d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" }); } catch (e) { return d.toISOString().slice(11, 16); }
  }
  function relativeTime(iso) {
    if (!iso) return "—";
    var d = new Date(iso); if (isNaN(d.getTime())) return "—";
    var t = FH.i18n.t, diff = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
    if (diff < 60) return t("time.justNow");
    if (diff < 3600) return t("time.minutesAgo", { n: Math.floor(diff / 60) });
    if (diff < 86400) return t("time.hoursAgo", { n: Math.floor(diff / 3600) });
    if (diff < 604800) return t("time.daysAgo", { n: Math.floor(diff / 86400) });
    return formatDate(iso);
  }
  function debounce(fn, wait) {
    var timer = null;
    var wrapped = function () { var args = arguments, ctx = this; clearTimeout(timer); timer = setTimeout(function () { fn.apply(ctx, args); }, wait || 200); };
    wrapped.cancel = function () { clearTimeout(timer); };
    return wrapped;
  }
  function statusKey(status) { return String(status || "").toUpperCase().trim(); }
  /* ClickUp workflow status pill using the colour defined in ClickUp (any status, including future ones). */
  /* 2.5.0 (corrected): known ClickUp statuses use consistent semantic colour families (see --st-* tokens); a status
     this list does not know (a future ClickUp workflow state) still falls back to the colour ClickUp defines. */
  var SEMANTIC_STATUS = { "NEW": "new", "IN PLANNING": "planning", "PLANNING": "planning", "REQUEST": "request", "PENDING FORM": "pending", "READY": "ready", "RUNNING": "running", "PAUSE": "pause", "KILL": "kill", "COMPLETE": "complete" };
  function statusPill(name, color) {
    var k = SEMANTIC_STATUS[String(name || "").trim().replace(/[\s_-]+/g, " ").toUpperCase()];
    var c = k ? "" : toHexColor(color);
    return '<span class="status-pill' + (k ? " st-" + k : "") + '"' + (c ? ' style="--c:' + c + '"' : "") + '><span class="dot" aria-hidden="true"></span>' + escapeHtml(name || "UNKNOWN") + "</span>";
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return false; });
    return Promise.resolve(false);
  }
  function downloadJSON(filename, obj) {
    var blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = doc.createElement("a"); a.href = url; a.download = filename; doc.body.appendChild(a); a.click(); doc.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 800);
  }
  function toast(message, type) {
    var stack = doc.getElementById("fh-toast-stack");
    if (!stack) { stack = doc.createElement("div"); stack.id = "fh-toast-stack"; stack.className = "toast-stack"; stack.setAttribute("role", "status"); stack.setAttribute("aria-live", "polite"); doc.body.appendChild(stack); }
    var el = doc.createElement("div"); el.className = "toast" + (type ? " is-" + type : "");
    el.innerHTML = icon(type === "error" ? "alert" : type === "warn" ? "info" : "checkCircle", "icon-sm") + "<span>" + escapeHtml(message) + "</span>";
    stack.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 3600);
  }
  function openModal(opts) {
    closeModal();
    var backdrop = doc.createElement("div");
    backdrop.className = "modal-backdrop"; backdrop.id = "fh-modal-backdrop";
    backdrop.innerHTML = '<div class="modal' + (opts.wide ? " modal-wide" : "") + '" role="dialog" aria-modal="true" aria-labelledby="fh-modal-title"><div class="modal-head"><h2 id="fh-modal-title">' + escapeHtml(opts.title || "") + '</h2><button type="button" class="icon-btn" data-modal-close aria-label="' + escapeHtml(FH.i18n.t("common.close")) + '">' + icon("x", "icon-sm") + '</button></div><div class="modal-body" id="fh-modal-body"></div>' + (opts.footerHtml ? '<div class="modal-foot">' + opts.footerHtml + "</div>" : "") + "</div>";
    backdrop.querySelector("#fh-modal-body").innerHTML = opts.bodyHtml || "";
    backdrop.addEventListener("click", function (e) { if (e.target === backdrop || e.target.closest("[data-modal-close]")) closeModal(); });
    doc.body.appendChild(backdrop);
    if (typeof opts.onMount === "function") opts.onMount(backdrop);
    return backdrop;
  }
  function closeModal() { var m = doc.getElementById("fh-modal-backdrop"); if (m && m.parentNode) m.parentNode.removeChild(m); }

  /* Overflow menu: one floating menu at a time, keyboard accessible, closes on outside click/Escape/scroll. */
  var openMenuState = null;
  function closeMenu() {
    if (!openMenuState) return;
    var s = openMenuState; openMenuState = null;
    if (s.el.parentNode) s.el.parentNode.removeChild(s.el);
    s.anchor.setAttribute("aria-expanded", "false");
    doc.removeEventListener("mousedown", s.outside, true);
    window.removeEventListener("scroll", closeMenu, true);
    window.removeEventListener("resize", closeMenu);
  }
  function showMenu(anchor, items) {
    if (openMenuState && openMenuState.anchor === anchor) { closeMenu(); return; }
    closeMenu();
    var el = doc.createElement("div");
    el.className = "menu"; el.setAttribute("role", "menu");
    el.innerHTML = items.filter(Boolean).map(function (item, i) {
      if (item.divider) return '<div class="menu-sep" role="separator"></div>';
      var attrs = ' role="menuitem" data-menu-index="' + i + '"';
      var inner = (item.icon ? icon(item.icon, "icon-sm") : "") + "<span>" + escapeHtml(item.label) + "</span>";
      var title = item.title ? ' title="' + escapeHtml(item.title) + '"' : "";
      if (item.href && !item.disabled) return '<a class="menu-item" href="' + escapeHtml(item.href) + '"' + (item.external ? ' target="_blank" rel="noopener noreferrer"' : "") + title + attrs + ">" + inner + (item.external ? icon("external", "icon-xs menu-ext") : "") + "</a>";
      return '<button type="button" class="menu-item"' + title + attrs + (item.disabled ? " disabled" : "") + ">" + inner + "</button>";
    }).join("");
    doc.body.appendChild(el);
    var r = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    var left = Math.min(window.innerWidth - w - 8, Math.max(8, r.right - w));
    var top = r.bottom + 6 + h > window.innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6;
    el.style.left = left + "px"; el.style.top = top + "px";
    anchor.setAttribute("aria-expanded", "true");
    var list = items.filter(Boolean);
    el.addEventListener("click", function (e) {
      var target = e.target.closest("[data-menu-index]"); if (!target) return;
      var item = list[Number(target.getAttribute("data-menu-index"))];
      closeMenu();
      if (item && typeof item.onSelect === "function") { e.preventDefault(); item.onSelect(); }
    });
    el.addEventListener("keydown", function (e) {
      var nodes = [].slice.call(el.querySelectorAll(".menu-item:not([disabled])")), idx = nodes.indexOf(doc.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); (nodes[idx + 1] || nodes[0]).focus(); }
      if (e.key === "ArrowUp") { e.preventDefault(); (nodes[idx - 1] || nodes[nodes.length - 1]).focus(); }
      if (e.key === "Escape") { closeMenu(); anchor.focus(); }
    });
    var outside = function (e) { if (!el.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) closeMenu(); };
    openMenuState = { el: el, anchor: anchor, outside: outside };
    doc.addEventListener("mousedown", outside, true);
    window.addEventListener("scroll", closeMenu, true);
    window.addEventListener("resize", closeMenu);
    var firstItem = el.querySelector(".menu-item"); if (firstItem) firstItem.focus({ preventScroll: true });
  }
  doc.addEventListener("keydown", function (e) { if (e.key === "Escape") { closeModal(); closeMenu(); } });

  function errText(err) {
    if (!err) return FH.i18n.t("error.generic");
    var map = {
      NETWORK: "error.network", TIMEOUT: "error.timeout", RATE_LIMITED: "error.rateLimited", UNAUTHORIZED: "error.unauthorized",
      FORBIDDEN: "error.forbidden", ROLES_NOT_CONFIGURED: "error.rolesNotConfigured", ROLE_MAPPING_REQUIRED: "error.roleMappingRequired",
      ACCESS_NOT_CONFIGURED: "error.accessNotConfigured", NOT_FOUND: "error.notFound", SNAPSHOT_INITIALIZING: "sync.initializing",
      R2_NOT_CONFIGURED: "error.r2NotConfigured", REFRESH_COOLDOWN: "admin.cooldown", INVALID_RESPONSE: "error.invalidResponse"
    };
    return FH.i18n.t(map[err.code] || "error.generic");
  }
  function skeletonRows(n, cls) {
    var out = "";
    for (var i = 0; i < (n || 6); i += 1) out += '<div class="skeleton ' + (cls || "skeleton-row") + '" aria-hidden="true"></div>';
    return '<div class="skeleton-wrap" role="status" aria-label="' + escapeHtml(FH.i18n.t("common.loading")) + '">' + out + "</div>";
  }

  FH.util = {
    escapeHtml: escapeHtml, escape: escapeHtml, esc: escapeHtml, escapeAttr: escapeHtml, icon: icon, safeUrl: safeUrl, hostOf: hostOf,
    errText: errText, isApprovedHost: isApprovedHost, isApprovedUrl: isApprovedUrl, isEmbeddableUrl: isEmbeddableUrl, sameOriginPath: sameOriginPath,
    params: params, param: param, buildUrl: buildUrl, cleanId: cleanId, cleanMarket: cleanMarket, initials: initials, toHexColor: toHexColor,
    formatDate: formatDate, formatDateTime: formatDateTime, formatTime: formatTime, relativeTime: relativeTime, debounce: debounce,
    statusKey: statusKey, statusPill: statusPill, copyText: copyText, downloadJSON: downloadJSON, toast: toast,
    openModal: openModal, closeModal: closeModal, showMenu: showMenu, closeMenu: closeMenu, skeletonRows: skeletonRows
  };
  FH.ui = { icon: icon, toast: toast, openModal: openModal, closeModal: closeModal };

  function brandHtml(linkTo) {
    return '<a class="brand" href="' + escapeHtml(linkTo || "index.html") + '" aria-label="PLNT FlipHub"><span class="brand-mark"><img src="assets/images/logos/logo-mark.svg" alt="" width="30" height="30"></span><span class="brand-text"><span class="brand-kicker">PLNT</span><span class="brand-name">FlipHub</span></span></a>';
  }
  function languageButtons() {
    var lang = FH.i18n.getLang();
    return '<div class="seg seg-sm" role="group" aria-label="' + escapeHtml(FH.i18n.t("nav.language")) + '"><button type="button" class="seg-btn' + (lang === "en" ? " is-active" : "") + '" data-set-lang="en" aria-pressed="' + (lang === "en") + '">EN</button><button type="button" class="seg-btn' + (lang === "bm" ? " is-active" : "") + '" data-set-lang="bm" aria-pressed="' + (lang === "bm") + '">BM</button></div>';
  }
  function selectLanguage(lang) {
    var selected = FH.i18n.setLang(lang === "bm" ? "bm" : "en");
    var overlay = doc.getElementById("lang-overlay");
    if (overlay) { overlay.innerHTML = ""; overlay.hidden = true; }
    doc.documentElement.lang = selected === "bm" ? "ms" : "en";
    FH.i18n.apply(doc);
    doc.querySelectorAll("[data-set-lang]").forEach(function (b) { var on = b.getAttribute("data-set-lang") === selected; b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on)); });
    refreshPublicShell();
    try { doc.dispatchEvent(new CustomEvent("fh:language-changed", { detail: { lang: selected } })); } catch (e) {}
    return selected;
  }
  function renderPublicHeader(active) {
    var host = doc.getElementById("site-header");
    if (!host) return;
    var t = FH.i18n.t;
    host.className = "site-header";
    host.innerHTML = '<div class="container nav-inner"><div class="nav-left">' + brandHtml("index.html") + "</div>" +
      '<div class="nav-actions">' + languageButtons() +
      '<div class="popover-anchor"><button type="button" class="icon-btn" id="pub-theme-toggle" aria-label="' + escapeHtml(t("nav.appearance")) + '" aria-expanded="false">' + icon("palette", "icon-sm") + '</button><div class="popover" id="pub-theme-pop" hidden></div></div>' +
      (CFG.publicOnly ? "" : '<a class="btn btn-sm btn-primary" href="login.html">' + escapeHtml(t("nav.employee")) + "</a>") + "</div></div>";
    var pop = host.querySelector("#pub-theme-pop");
    pop.innerHTML = FH.theme.renderPanelHtml();
    FH.theme.bindPanel(pop);
    var toggle = host.querySelector("#pub-theme-toggle");
    toggle.onclick = function (event) { event.stopPropagation(); pop.hidden = !pop.hidden; toggle.setAttribute("aria-expanded", String(!pop.hidden)); };
    doc.addEventListener("click", function (e) { if (!pop.hidden && !pop.contains(e.target) && e.target !== toggle) pop.hidden = true; });
  }
  function renderPublicFooter() {
    var host = doc.getElementById("site-footer");
    if (!host) return;
    host.className = "site-footer";
    host.innerHTML = '<div class="container footer-inner"><div class="row-sm">' + brandHtml("index.html") + '<span class="t-meta">PLNT.co</span></div><div class="footer-links">' + (CFG.publicOnly ? "" : '<a href="login.html">' + escapeHtml(FH.i18n.t("nav.employee")) + "</a>") + "</div></div>";
  }
  function refreshPublicShell() {
    if (!doc.body || doc.body.getAttribute("data-scope") !== "public" || doc.body.getAttribute("data-shell") === "employee") return;
    var page = doc.body.getAttribute("data-page") || "index";
    if (page === "login") return;
    renderPublicHeader(page);
    renderPublicFooter();
  }
  function bootPublic() {
    var page = doc.body.getAttribute("data-page") || "index";
    if (page === "login") { if (FH.auth && FH.auth.initLoginPage) FH.auth.initLoginPage(); return; }
    if (page === "index" && FH.catalogue) { FH.catalogue.initHome(); return; }
    refreshPublicShell();
    if (page === "public-preview" && FH.catalogue) FH.catalogue.initPublicPreview();
    else if (page === "public-compare" && FH.catalogue) FH.catalogue.initPublicCompare();
  }

  FH.app = { renderPublicHeader: renderPublicHeader, renderPublicFooter: renderPublicFooter, brandHtml: brandHtml, languageButtons: languageButtons, selectLanguage: selectLanguage, refreshPublicShell: refreshPublicShell, bootPublic: bootPublic };

  doc.addEventListener("click", function (event) {
    var button = event.target.closest("[data-set-lang]");
    if (!button) return;
    event.preventDefault();
    selectLanguage(button.getAttribute("data-set-lang"));
  });
  doc.addEventListener("DOMContentLoaded", function () {
    FH.i18n.apply(doc);
    FH.theme.apply();
    if (doc.body && doc.body.getAttribute("data-scope") === "employee") return;
    bootPublic();
  });
})(window);
