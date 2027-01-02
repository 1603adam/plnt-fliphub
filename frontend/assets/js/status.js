/* PLNT FlipHub 2.6.6 — centralized semantic status system.
   One source of truth for status colour, icon, capitalization and group ordering, used by Tasks,
   Websites, Board, Overview, Portfolios, the task modal, filters, activity and data visualizations.
   Colour is never the only signal: every status also has a distinct icon and a readable label. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var esc = function (v) { return String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); };

  /* Semantic palette (2.6.6 §14). The same hue is used everywhere; text contrast and background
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
     not a workflow category (2.6.6 §11) — it stays a real ClickUp status on the task itself. */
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
      package: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/>',
      search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
      refresh: '<path d="M21 12a9 9 0 0 0-15-6.7L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 15 6.7L21 16"/><path d="M21 21v-5h-5"/>'
    };
    return P[name] || P.package;
  }

  /* ---------- counting helpers (2.6.6 §16: never double-count MY and SG variants) ---------- */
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

  /* 2.6.7 — automated hero recovery states. Colour is never the only signal: every state has a text label
     (translated through i18n) and a distinct dot. The state itself comes from hero.recovery in the views. */
  var RECOVERY = {
    queued: { hex: "#78828E", icon: "clock", key: "queued" },
    extracting: { hex: "#2563EB", icon: "search", key: "extracting" },
    browser_recovery_required: { hex: "#9333EA", icon: "globe", key: "browserRecoveryRequired" },
    recovering: { hex: "#D97706", icon: "refresh", key: "recovering" },
    awaiting_publication: { hex: "#0891B2", icon: "send", key: "awaitingPublication" },
    image_recovered: { hex: "#15966B", icon: "checkCircle", key: "imageRecovered" },
    manual_review_required: { hex: "#DB2777", icon: "clipboard", key: "manualReviewRequired" },
    external_website_failure: { hex: "#DC2626", icon: "x", key: "externalWebsiteFailure" }
  };
  function recoveryLabel(state) {
    var r = RECOVERY[state];
    if (!r) return String(state || "—");
    return FH.i18n && FH.i18n.has("ah.state." + r.key) ? FH.i18n.t("ah.state." + r.key) : String(state || "—");
  }
  function recoveryBadge(rec) {
    var state = (rec && rec.state) || "queued", r = RECOVERY[state] || RECOVERY.queued;
    return '<span class="fh-badge" style="--fh-st:' + r.hex + ';--fh-st-soft:color-mix(in srgb, ' + r.hex + ' 12%, var(--surface));--fh-st-bd:color-mix(in srgb, ' + r.hex + ' 38%, var(--border));--fh-st-ink:color-mix(in srgb, ' + r.hex + ' 78%, var(--text));" data-recovery="' + esc(state) + '" title="' + esc((rec && rec.reason) || recoveryLabel(state)) + '">' +
      '<span class="fh-badge-dot" aria-hidden="true"></span><svg class="fh-badge-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + iconPath(r.icon) + "</svg>" +
      "<span>" + esc(recoveryLabel(state)) + "</span></span>";
  }

  /* ---------- 2.6.7 — canonical request priority (ONE definition for list, table, board, counts and filters) ----------
     Priority comes only from the ClickUp priority value, "unassigned" only from the Website Assignee field. Neither is
     inferred from a name, a date, the status or the marketer. Values that were not delivered stay "unknown". */
  var PRIORITY_IDS = { urgent: 1, high: 2, normal: 3, low: 4 };
  function priorityOf(task) {
    var p = task ? task.priority : null;
    if (p && typeof p === "object") p = p.id !== undefined && p.id !== null && p.id !== "" ? p.id : (p.priority || p.name);
    if (p === null || p === undefined || p === "" || typeof p === "boolean") return 0;
    var n = Number(p);
    if (n === 1 || n === 2 || n === 3 || n === 4) return n;
    return PRIORITY_IDS[String(p).trim().toLowerCase()] || 0;
  }
  /* "assigned" | "unassigned" | "unknown". A field that is missing from the record is never reported as unassigned. */
  function assigneeState(task) {
    if (!task || task.website_assignees_unknown || !Array.isArray(task.website_assignees)) return "unknown";
    return task.website_assignees.some(function (u) { return u && (u.id || u.name || u.username); }) ? "assigned" : "unassigned";
  }
  function isRequest(task) { return key(task && task.status) === "REQUEST"; }
  function requestTier(task) {
    var p = priorityOf(task), open = assigneeState(task) === "unassigned";
    if (p === 1) return open ? 1 : 3;
    if (p === 2) return open ? 2 : 4;
    return open ? 5 : 6;
  }
  function isUrgentUnassigned(task) { return isRequest(task) && requestTier(task) === 1; }
  /* Waiting time: the recorded Request-entry time when the data has one, otherwise the real creation date. */
  function waitingSince(task) {
    var ms = Date.parse((task && (task.request_entered_at || task.date_created)) || "");
    return isFinite(ms) ? ms : Infinity;
  }
  function compareRequests(a, b) {
    var d = requestTier(a) - requestTier(b);
    if (d) return d;
    var x = waitingSince(a), y = waitingSince(b);
    if (x !== y) return x < y ? -1 : 1;
    var i = String(a.id), j = String(b.id);
    return i < j ? -1 : i > j ? 1 : 0;
  }
  /* Default order for a list in any mix of statuses. Urgent + unassigned requests lead; the other requests are ranked
     within the places requests already hold; every task of another status keeps its relative order. */
  function orderDefault(list) {
    var ranked = list.filter(isRequest).sort(compareRequests), lead = ranked.filter(isUrgentUnassigned), rest = ranked.slice(lead.length), i = 0;
    return lead.concat(list.filter(function (x) { return !isUrgentUnassigned(x); }).map(function (x) { return isRequest(x) ? rest[i++] : x; }));
  }
  function priorityLabel(n) { return n ? (FH.i18n ? FH.i18n.t("prio." + n) : ["", "Urgent", "High", "Normal", "Low"][n]) : ""; }
  function priorityChip(task) {
    var n = priorityOf(task);
    if (!n) return "";
    return '<span class="fh-prio fh-prio-' + n + '" data-priority="' + n + '">' + (n === 1 ? '<svg class="fh-prio-flag" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4h13l-3 4.5L18 13H5"/></svg>' : "") + esc(priorityLabel(n)) + "</span>";
  }
  function unassignedChip(task) { return isUrgentUnassigned(task) ? '<span class="fh-unassigned">' + esc(FH.i18n ? FH.i18n.t("common.unassigned") : "Unassigned") + "</span>" : ""; }

  FH.status = {
    priorityOf: priorityOf, assigneeState: assigneeState, isRequest: isRequest, requestTier: requestTier, isUrgentUnassigned: isUrgentUnassigned,
    waitingSince: waitingSince, compareRequests: compareRequests, orderDefault: orderDefault, priorityLabel: priorityLabel, priorityChip: priorityChip, unassignedChip: unassignedChip,
    version: "2.6.8", RECOVERY: RECOVERY, recoveryLabel: recoveryLabel, recoveryBadge: recoveryBadge,
    ORDER: ORDER, COLLAPSED_DEFAULT: COLLAPSED_DEFAULT, ARCHIVE_GROUPS: ARCHIVE_GROUPS, STATUS: STATUS,
    key: key, meta: meta, hex: hex, icon: icon, label: label, groupLabel: groupLabel, groupOf: groupOf,
    isArchive: isArchive, order: order, cssVars: cssVars, badge: badge, marker: marker, chip: chip, accent: accent,
    countTasks: countTasks, distribution: distribution
  };
})(window);
