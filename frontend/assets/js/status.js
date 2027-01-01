/* PLNT FlipHub 2.6.5 — centralized semantic status system.
   One source of truth for status colour, icon, capitalization and group ordering, used by Tasks,
   Websites, Board, Overview, Portfolios, the task modal, filters, activity and data visualizations.
   Colour is never the only signal: every status also has a distinct icon and a readable label. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var esc = function (v) { return String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); };

  /* Semantic palette (2.6.5 §14). The same hue is used everywhere; text contrast and background
     treatment adapt to the active theme through color-mix(), never by hard-coding light-only values. */
  var STATUS = {
    "NEW":          { hex: "#78828E", icon: "plus",         tint: 12 },
    "IN PLANNING":  { hex: "#D97706", icon: "clipboard",    tint: 14 },
    "REQUEST":      { hex: "#9333EA", icon: "send",         tint: 14 },
    "PENDING FORM": { hex: "#DB2777", icon: "clock",        tint: 14 },
    "READY":        { hex: "#2563EB", icon: "checkCircle",  tint: 14 },
    "RUNNING":      { hex: "#15966B", icon: "globe",        tint: 14 },
    "PAUSE":        { hex: "#0891B2", icon: "pause",        tint: 14 },
    "KILL":         { hex: "#DC2626", icon: "x",            tint: 14 },
    "COMPLETE":     { hex: "#0D9488", icon: "checkCircle",  tint: 12 }
  };

  /* Workflow order used by Grouped List, Board lanes and the workload bar. COMPLETE is intentionally
     not a workflow category (2.6.5 §11) — it stays a real ClickUp status on the task itself. */
  var ORDER = ["NEW", "IN PLANNING", "REQUEST", "PENDING FORM", "READY", "RUNNING", "PAUSE", "KILL"];
  /* Groups collapsed by default so hundreds of archived tasks never expand on page load. */
  var COLLAPSED_DEFAULT = { "RUNNING": false, "PAUSE": true, "KILL": true };
  var ARCHIVE_GROUPS = { "KILL": true, "COMPLETE": true };

  var ALIASES = { "TODO": "NEW", "TO DO": "NEW", "DRAFT": "NEW", "PLANNING": "IN PLANNING", "REQUESTED": "REQUEST", "PENDING": "PENDING FORM", "PAUSED": "PAUSE", "KILLED": "KILL", "COMPLETED": "COMPLETE", "DONE": "COMPLETE" };

  function key(status) {
    var raw = String(status === null || status === undefined ? "" : status).trim().replace(/\s+/g, " ").toUpperCase();
    return ALIASES[raw] || raw;
  }
  function meta(status) {
    var k = key(status);
    return STATUS[k] || { hex: "#64748B", icon: "package", tint: 12 };
  }
  function hex(status) { return meta(status).hex; }
  function icon(status) { return meta(status).icon; }
  function isArchive(status) { var k = key(status); return Boolean(ARCHIVE_GROUPS[k]); }
  function order(status) {
    var k = key(status), i = ORDER.indexOf(k);
    if (i >= 0) return i;
    return STATUS[k] ? ORDER.length + 1 : ORDER.length + 2;
  }
  function label(status) {
    var k = key(status);
    if (!k) return "—";
    return k.charAt(0) + k.slice(1).toLowerCase().replace(" in planning", "In Planning").replace("pending form", "Pending Form");
  }
  function groupOf(status) { return key(status); }

  function groupLabel(status) {
    var k = key(status);
    if (FH.i18n) {
      var known = { "NEW": "status.group.new", "IN PLANNING": "status.group.planning", "REQUEST": "status.group.request", "PENDING FORM": "status.group.pendingForm", "READY": "status.group.ready", "RUNNING": "status.group.running", "PAUSE": "status.group.pause", "KILL": "status.group.kill", "COMPLETE": "status.group.complete" };
      if (known[k]) return FH.i18n.t(known[k]);
    }
    return label(k);
  }

  /* ---------- inline styles: hex values come from this module, never from scattered CSS ---------- */
  function cssVars(status) {
    var m = meta(status), h = m.hex;
    return "--fh-st:" + h + ";--fh-st-soft:color-mix(in srgb, " + h + " " + m.tint + "%, var(--surface));--fh-st-bd:color-mix(in srgb, " + h + " 38%, var(--border));--fh-st-ink:color-mix(in srgb, " + h + " 78%, var(--text));";
  }
  function badge(status, opts) {
    var m = meta(status), text = (opts && opts.label) || groupLabel(status);
    return '<span class="fh-badge" style="' + cssVars(status) + '" data-status="' + esc(key(status)) + '" title="' + esc(label(status)) + '"><span class="fh-badge-dot" aria-hidden="true"></span>' +
      '<svg class="fh-badge-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + iconPath(m.icon) + "</svg>" +
      "<span>" + esc(text) + "</span></span>";
  }
  function marker(status) {
    return '<span class="fh-marker" style="' + cssVars(status) + '" data-status="' + esc(key(status)) + '" aria-hidden="true"></span>';
  }
  function chip(status, count) {
    return '<button type="button" class="fh-chip" style="' + cssVars(status) + '" data-status-jump="' + esc(key(status)) + '"><span class="fh-badge-dot" aria-hidden="true"></span><span>' + esc(groupLabel(status)) + "</span>" +
      (count === undefined || count === null ? "" : '<strong class="fh-chip-n">' + esc(String(count)) + "</strong>") + "</button>";
  }
  function accent(status) { return '<span class="fh-accent" style="background:' + meta(status).hex + '" aria-hidden="true"></span>'; }

  function iconPath(name) {
    var P = {
      plus: '<line x1="12" x2="12" y1="5" y2="19"/><line x1="5" x2="19" y1="12" y2="12"/>',
      clipboard: '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
      send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
      clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
      checkCircle: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
      globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
      pause: '<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>',
      x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
      package: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/>'
    };
    return P[name] || P.package;
  }

  /* ---------- counting helpers (2.6.5 §16: never double-count MY and SG variants) ---------- */
  function countTasks(tasks, status) {
    var k = key(status), n = 0;
    (tasks || []).forEach(function (t) { if (key(t && t.status) === k) n += 1; });
    return n;
  }
  function distribution(tasks) {
    var out = Object.create(null);
    (tasks || []).forEach(function (t) { var k = key(t && t.status); if (k) out[k] = (out[k] || 0) + 1; });
    var list = [];
    ORDER.forEach(function (k) { if (out[k]) { list.push({ status: k, count: out[k] }); delete out[k]; } });
    Object.keys(out).sort().forEach(function (k) { list.push({ status: k, count: out[k] }); });
    return list;
  }

  FH.status = {
    version: "2.6.5",
    ORDER: ORDER, COLLAPSED_DEFAULT: COLLAPSED_DEFAULT, ARCHIVE_GROUPS: ARCHIVE_GROUPS, STATUS: STATUS,
    key: key, meta: meta, hex: hex, icon: icon, label: label, groupLabel: groupLabel, groupOf: groupOf,
    isArchive: isArchive, order: order, cssVars: cssVars, badge: badge, marker: marker, chip: chip, accent: accent,
    countTasks: countTasks, distribution: distribution
  };
})(window);
