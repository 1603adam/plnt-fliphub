/* PLNT FlipHub 2.4.2 — Overview, Websites (Grid + Table + Image Details + Compare Bar), ClickUp Tasks, Details, Preview, Compare.
   All pages share the in-memory snapshot (FH.data) and canonical employee identity rules (FH.eligibility). */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util, P = FH.preview;
  var CFG = window.FLIPHUB_CONFIG || {};
  function t(key, vars) { return FH.i18n.t(key, vars); }
  function esc(v) { return U.escapeHtml(v); }
  function aliases() { return FH.data && FH.data.getTeamAliases ? FH.data.getTeamAliases() : {}; }

  /* ---------------- shared model helpers ---------------- */
  var M = FH.model = {};
  function displayName(raw, id, rawExtra) {
    var name = FH.people ? FH.people.resolve({ name: raw || "", username: rawExtra || "" }, id).name : (raw || rawExtra || t("common.unassigned"));
    return name || t("common.unassigned");
  }
  M.marketerNames = function (task) {
    var names = (task.marketers || []).map(function (m) { return displayName(m.name, m.id); });
    (task.unmapped_assignees || []).forEach(function (a) { var n = displayName(a.name, a.id); if (n && names.indexOf(n) < 0) names.push(n); });
    return names.length ? names.join(", ") : t("common.unassigned");
  };
  M.marketerHtml = function (task) {
    var out = [];
    (task.marketers || []).forEach(function (m) { var n = displayName(m.name, m.id); out.push('<span class="person" title="' + esc(m.name || n) + '">' + esc(n) + "</span>"); });
    (task.unmapped_assignees || []).forEach(function (a) { var n = displayName(a.name, a.id); out.push('<span class="person" title="' + esc(a.name || n) + '">' + esc(n) + "</span>"); });
    return out.length ? out.join("") : '<span class="t-muted">' + esc(t("common.unassigned")) + "</span>";
  };
  M.websitePeople = function (task) {
    var E = FH.eligibility, al = aliases(), out = [], seen = Object.create(null);
    (task.website_assignees || []).forEach(function (u) {
      var res = E && E.resolveWebsitePerson ? E.resolveWebsitePerson(u, al) : { key: u.id || u.username || u.name, name: u.name || u.username || u.id };
      var k = res.key || res.name;
      if (seen[k]) return;
      seen[k] = 1;
      out.push(res);
    });
    return out;
  };
  M.websiteNames = function (task) {
    var list = M.websitePeople(task);
    return list.length ? list.map(function (p) { return p.name; }).join(", ") : t("common.unassigned");
  };
  M.websiteHtml = function (task) {
    var list = M.websitePeople(task);
    return list.length ? list.map(function (p) { return '<span class="person"' + (p.fullName ? ' title="' + esc(p.fullName) + '"' : "") + ">" + esc(p.name) + "</span>"; }).join("") : '<span class="t-muted">' + esc(t("common.unassigned")) + "</span>";
  };
  /* ---------------- 2.6.3 quick-edit pickers (shared by the task view, the task modal and the lists) ---------------- */
  var pk = { close: null };
  M.closePicker = function () { if (pk.close) { try { pk.close(false); } catch (e) {} pk.close = null; } };
  M.openPicker = function (anchor, spec) {
    spec = spec || {}; M.closePicker();
    var opts = (spec.options || []).map(function (o) { return { value: String(o.value), label: o.label || String(o.value), html: o.html || "", badge: o.badge || "", color: o.color || "" }; });
    var chosen = {}; (spec.selected || []).forEach(function (v) { chosen[String(v)] = true; });
    var multiple = Boolean(spec.multiple), el = document.createElement("div");
    el.className = "pick-pop"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", spec.title || "");
    el.innerHTML = '<div class="pick-in">' + (spec.title ? '<div class="pick-title">' + esc(spec.title) + "</div>" : "") +
      (spec.search ? '<label class="search pick-search">' + U.icon("search", "icon-sm") + '<input type="search" class="pick-q" autocomplete="off" placeholder="' + esc(spec.searchPlaceholder || t("pick.search")) + '" aria-label="' + esc(t("pick.search")) + '"></label>' : "") +
      '<div class="pick-list" role="listbox"' + (multiple ? ' aria-multiselectable="true"' : "") + "></div>" +
      '<div class="pick-foot t-meta">' + esc(multiple ? (spec.freeAdd ? t("pick.tagsHint") : t("pick.multiHint")) : t("pick.singleHint")) + "</div></div>";
    var listEl = el.querySelector(".pick-list"), qEl = el.querySelector(".pick-q");
    function values() { return Object.keys(chosen).filter(function (k) { return chosen[k]; }); }
    function paint() {
      var q = qEl ? qEl.value.trim().toLowerCase() : "";
      var rows = opts.filter(function (o) { return !q || o.label.toLowerCase().indexOf(q) >= 0; });
      listEl.innerHTML = rows.length ? rows.map(function (o) {
        var on = Boolean(chosen[o.value]);
        return '<button type="button" class="pick-opt' + (on ? " is-on" : "") + '" role="option" aria-selected="' + (on ? "true" : "false") + '" data-pick="' + esc(o.value) + '">' +
          (o.badge ? '<span class="pick-badge" aria-hidden="true">' + o.badge + "</span>" : o.html ? "" : '<span class="pick-dot"' + (o.color ? ' style="--c:' + esc(o.color) + '"' : "") + "></span>") +
          '<span class="pick-lbl">' + (o.html || esc(o.label)) + "</span>" + (multiple ? '<span class="pick-check" aria-hidden="true">' + (on ? U.icon("check", "icon-xs") : "") + "</span>" : "") + "</button>";
      }).join("") : '<div class="pick-empty t-meta">' + esc(t("pick.none")) + "</div>";
    }
    /* 2.6.3: the picker is measured first, then clamped so it always ends up fully inside the window, and only then shown. */
    function place() {
      var r = { left: 20, top: 80, bottom: 100 };
      try { if (anchor && anchor.getBoundingClientRect) { var box0 = anchor.getBoundingClientRect(); if (box0.bottom - box0.top > 0) r = box0; } } catch (e) {}
      var vw = window.innerWidth || 1024, vh = window.innerHeight || 768, pad = 8;
      document.body.appendChild(el);
      el.style.visibility = "hidden";
      var w = Math.max(220, Math.min(340, vw - pad * 2));
      el.style.width = w + "px"; el.style.left = pad + "px"; el.style.top = pad + "px"; el.style.maxHeight = "none";
      var natural = el.scrollHeight || 260, room = Math.max(160, vh - pad * 2), h = Math.min(natural, room);
      var left = Math.max(pad, Math.min(vw - w - pad, r.left));
      var below = r.bottom + 6, above = r.top - h - 6;
      var top = (below + h <= vh - pad) ? below : (above >= pad ? above : Math.max(pad, Math.min(vh - h - pad, below)));
      el.style.maxHeight = h + "px"; el.style.left = Math.round(left) + "px"; el.style.top = Math.round(Math.max(pad, top)) + "px";
      el.style.visibility = "visible"; el.setAttribute("data-placed", "1");
    }
    function finish(focusBack) {
      document.removeEventListener("mousedown", onDoc, true); document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onResize); window.removeEventListener("scroll", onResize, true);
      if (el.parentNode) el.parentNode.removeChild(el); if (pk.close === finish) pk.close = null;
      if (focusBack && anchor && anchor.focus) { try { anchor.focus(); } catch (e) {} }
    }
    function onDoc(e) { if (!el.contains(e.target) && !(anchor && (e.target === anchor || (anchor.contains && anchor.contains(e.target))))) finish(false); }
    function onKey(e) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(true); return; }
      if (e.key === "Tab") { var f = el.querySelectorAll("button, input"); if (!f.length) return; var first = f[0], last = f[f.length - 1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); } }
    }
    var openedAt = Date.now();
    function onResize(e) {
      if (e && e.type === "scroll") {
        if (el.contains(e.target) || Date.now() - openedAt < 180) return;
      }
      finish(false);
    }
    el.addEventListener("click", function (e) {
      var b = e.target.closest("[data-pick]"); if (!b) return;
      var v = b.getAttribute("data-pick");
      if (multiple) { chosen[v] = !chosen[v]; paint(); var again = listEl.querySelector('[data-pick="' + v.replace(/"/g, "") + '"]'); if (again) again.focus(); }
      else { chosen = {}; chosen[v] = true; finish(false); }
      if (typeof spec.onApply === "function") spec.onApply(values());
    });
    if (qEl) {
      qEl.addEventListener("input", paint);
      qEl.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && spec.freeAdd) {
          e.preventDefault(); var text = qEl.value.trim().replace(/\s+/g, " "); if (!text) return;
          var hit = opts.filter(function (o) { return o.label.toLowerCase() === text.toLowerCase(); })[0];
          if (!hit) { hit = { value: text, label: text, html: "", badge: "", color: "" }; opts.push(hit); }
          chosen[hit.value] = true; qEl.value = ""; paint();
          if (typeof spec.onApply === "function") spec.onApply(values());
        } else if (e.key === "Enter") { var first = listEl.querySelector(".pick-opt"); if (first) { e.preventDefault(); first.click(); } }
      });
    }
    paint(); place(); pk.close = finish;
    document.addEventListener("mousedown", onDoc, true); document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize); window.addEventListener("scroll", onResize, true);
    var f = qEl || listEl.querySelector(".pick-opt"); if (f) f.focus();
    return finish;
  };
  /* Options of one field. ClickUp option IDs, user IDs and field types are used, never a label in place of an ID. */
  M.pickerSpec = function (task, key, options) {
    var o = options || {}, fields = o.fields || {}, def = fields[key] || null, type = def ? String(def.type || "").toLowerCase() : "";
    if (key === "status") return { title: t("col.status"), selected: [task.status], options: (o.statuses || []).map(function (x) { return { value: x.status, label: x.status, html: U.statusPill(x.status, x.color) }; }) };
    if (key === "priority") return { title: t("ed.priority"), selected: [String(FH.status.priorityOf(task) || "")], options: [["1", "#d64545"], ["2", "#e08a1e"], ["3", "#3f9142"], ["4", "#7a8794"], ["", "#cbd5e1"]].map(function (x) { return { value: x[0], label: t("prio." + (x[0] || "0")), color: x[1] }; }) };
    if (key === "marketerIds") return { title: t("col.marketer"), multiple: true, search: true, selected: (task.marketers || []).filter(function (m) { return m.confirmed !== false; }).map(function (m) { return m.key; }), options: (o.marketers || []).map(function (m) { return { value: m.key, label: m.name }; }) };
    if (key === "website_assignee") return { title: t("col.websiteAssignee"), multiple: true, search: true, selected: (task.website_assignees || []).map(function (u) { return String(u.id); }), options: (o.websiteUsers || []).map(function (u) { return { value: String(u.id), label: u.name }; }) };
    if (key === "tags") return { title: t("ed.tags"), multiple: true, search: true, freeAdd: true, selected: task.tags || [], options: (o.tags || []).map(function (x) { return { value: x, label: x }; }) };
    if (type === "users") {
      var cur = Array.isArray(task[key]) ? task[key] : [], list = (def.options || []).map(function (u) { return { value: String(u.id !== undefined ? u.id : u), label: u.name || String(u.id !== undefined ? u.id : u) }; });
      cur.forEach(function (u) { if (u && u.id && !list.some(function (x) { return x.value === String(u.id); })) list.unshift({ value: String(u.id), label: u.name || String(u.id) }); });
      return { title: def.name, multiple: true, search: true, selected: cur.map(function (u) { return String(u && u.id !== undefined ? u.id : u); }), options: list };
    }
    if (type === "labels") {
      var have = Array.isArray(task[key]) ? task[key].map(function (x) { return String(x).toLowerCase(); }) : [];
      return { title: def.name, multiple: true, search: true, selected: (def.options || []).filter(function (x) { return have.indexOf(String(x.name).toLowerCase()) >= 0 || have.indexOf(String(x.id).toLowerCase()) >= 0; }).map(function (x) { return String(x.id); }), options: (def.options || []).map(function (x) { return { value: String(x.id), label: x.name }; }) };
    }
    if (type === "drop_down" || type === "select") {
      var hit = (def.options || []).filter(function (x) { return String(x.id) === String(task[key]) || String(x.name) === String(task[key]); })[0];
      return { title: def.name, selected: hit ? [String(hit.id)] : [], options: (def.options || []).map(function (x) { return { value: String(x.id), label: x.name }; }) };
    }
    return null;
  };
  /* The value sent to ClickUp for a picker choice. */
  M.pickerValue = function (task, key, values, options) {
    var o = options || {}, def = (o.fields || {})[key] || null, type = def ? String(def.type || "").toLowerCase() : "";
    if (key === "status") return String(values[0] || "UNKNOWN");
    /* ClickUp people are written as its own user IDs, never as our keys or display names. */
    if (key === "marketerIds") {
      var byKey = {}; (o.marketers || []).forEach(function (m) { byKey[m.key] = m; });
      var out = [];
      values.forEach(function (k) { var m = byKey[k]; if (m && m.ids && m.ids.length) m.ids.forEach(function (id) { if (out.indexOf(String(id)) < 0) out.push(String(id)); }); else if (/^\d+$/.test(String(k))) out.push(String(k)); });
      return out;
    }
    if (key === "priority") return values[0] ? Number(values[0]) : null;
    if (type === "drop_down" || type === "select") return values[0] ? String(values[0]) : null;
    return values.slice();
  };
  /* A list cell that opens a compact picker anchored to itself. */
  M.qeBtn = function (task, key, html, label) {
    var user = FH.data && FH.data.getState ? FH.data.getState().user : null;
    if (!(FH.editor && FH.editor.canEditTask(user, task)) || task.can_edit_task === false) return html;
    return '<button type="button" class="qe" data-qe="' + esc(key) + '" data-id="' + esc(task.id) + '" title="' + esc(t("inline.editLabel", { label: label })) + '" aria-haspopup="listbox">' + html + '<span class="qe-pen" aria-hidden="true">' + U.icon("edit", "icon-xs") + "</span></button>";
  };
  M.status = function (task) { return U.statusPill(task.status, task.status_color); };
  M.statusRaw = function (task) { return task; };
  M.marketPills = function (task) {
    return '<span class="mkt">' + ["MY", "SG"].map(function (m) {
      var mk = task.markets[m], h = P.health(mk), det = P.healthDetail(mk);
      return '<span class="mkt-pill ' + (mk.available ? h.cls : "is-none") + '" title="' + esc(m + " · " + t(h.key) + (det ? " · " + det : "")) + '">' + m + "</span>";
    }).join("") + "</span>";
  };
  M.isMine = function (task, user) {
    if (!user || user.role === "admin") return false;
    if (user.role === "marketer") return (task.marketers || []).some(function (m) { return m.key === user.marketerKey; });
    if (FH.eligibility && FH.eligibility.matchAssignee) {
      var canon = FH.eligibility.canonicalTeamEntry ? FH.eligibility.canonicalTeamEntry(user.teamMemberKey) : null;
      if (canon && FH.eligibility.matchAssignee(task, "t:" + canon.key, aliases())) return true;
      return FH.eligibility.matchAssignee(task, user.teamMemberKey, aliases());
    }
    var key = String(user.teamMemberKey || "").toLowerCase();
    return (task.website_assignees || []).some(function (u) { return [u.id, u.username, u.name].filter(Boolean).some(function (v) { return String(v).toLowerCase() === key; }); });
  };
  M.statusList = function (tasks) {
    var defs = (FH.data.getStatuses() || []).map(function (s) { return { name: s.status, color: s.color, order: s.orderindex }; });
    var seen = Object.create(null);
    defs.forEach(function (s) { seen[U.statusKey(s.name)] = true; });
    (tasks || []).forEach(function (task) { if (!seen[task.statusKey]) { seen[task.statusKey] = true; defs.push({ name: task.status, color: task.status_color, order: 1000 + defs.length }); } });
    return defs.sort(function (a, b) { return a.order - b.order; });
  };
  M.count = function (tasks, status) { var k = U.statusKey(status); return tasks.filter(function (x) { return x.statusKey === k; }).length; };
  M.links = function (task) { return (task.markets.MY.available ? 1 : 0) + (task.markets.SG.available ? 1 : 0); };
  function compareReason(r) {
    if (r === "status") return t("compare.reason.status");
    if (r === "duplicate-url") return t("compare.reason.duplicate");
    if (r && r.indexOf("missing") === 0) return t("compare.reason.missing", { market: r.slice(8) });
    if (r && r.indexOf("unavailable") === 0) return t("compare.reason.unavailable", { market: r.slice(12) });
    return t("compare.reason.other");
  }
  M.taskHref = function (id, market) { return U.buildUrl("task-details.html", { id: id, market: market || "" }); };
  M.previewHref = function (id, market) {
    var task = FH.data.getTaskById(id);
    if (task) {
      var elig = FH.eligibility && FH.eligibility.previewMarket ? FH.eligibility.previewMarket(task, market || "") : null;
      if (elig) market = elig;
      else if (!market) { market = P.defaultMarket(task, "MY"); }
    }
    return U.buildUrl("preview.html", { id: id, market: market || "" });
  };
  M.updated = function (task) { return task.date_updated ? U.formatDate(task.date_updated) : "—"; };

  /* ---------------- compare selection bar ---------------- */
  var cmpSel = (function () {
    var KEY = "compare.ids";
    function read() {
      var arr = FH.storage.uiRead(KEY, []);
      return Array.isArray(arr) ? arr.filter(Boolean).slice(0, 3) : [];
    }
    function write(arr) { FH.storage.uiWrite(KEY, arr.slice(0, 3)); }
    function toggle(id) {
      var list = read(), i = list.indexOf(id);
      if (i >= 0) list.splice(i, 1);
      else {
        if (list.length >= 3) { U.toast(t("cmp.maxToast"), "info"); return list; }
        list.push(id);
      }
      write(list);
      return list;
    }
    function remove(id) { var list = read().filter(function (x) { return x !== id; }); write(list); return list; }
    function clear() { write([]); return []; }
    return { read: read, toggle: toggle, remove: remove, clear: clear, has: function (id) { return read().indexOf(id) >= 0; } };
  })();

  /* ---------------- contextual product image details modal (admin) ---------------- */
  function reasonText(code) {
    if (!code) return "";
    var k = "reason." + code, v = t(k);
    if (v !== k) return v;
    var m = String(code).match(/^([A-Z_]+_HTTP)_(\d{3})$/);
    if (m) { var pk = "reason." + m[1], pv = t(pk, { status: m[2] }); if (pv !== pk) return pv; }
    return code;
  }

  function openImageModal(taskIn, initialMarket, opts) {
    opts = opts || {};
    var st = {
      task: taskIn,
      detail: null,
      market: (initialMarket && taskIn.markets[initialMarket] && taskIn.markets[initialMarket].available) ? initialMarket : P.defaultMarket(taskIn, "MY"),
      cands: null,
      candErr: null,
      busy: false,
      /* 2.5.0 (corrected): the click handlers below are registered once, outside renderModal(), but they must know
         whether the CURRENT task/market already has a hero so a replacement can be confirmed. That value used to be
         a local var inside renderModal(), so every handler reading it threw "ReferenceError: hasImg is not defined"
         (direct image URL and candidate selection were broken). It is now derived from the latest detail state and
         the selected market on every render, so switching MY/SG never leaves a stale value behind. */
      hasImg: false
    };
    var backdrop = U.openModal({ title: taskIn.name + " — " + t("img.details"), wide: true, bodyHtml: U.skeletonRows(4) });
    var body = backdrop.querySelector("#fh-modal-body");

    function renderModal() {
      if (!backdrop.isConnected) return;
      var task = st.detail || st.task;
      var m = st.market;
      var mk = task.markets[m] || { hero: { state: "not_applicable" } };
      var h = mk.hero || { state: "not_applicable" };
      var admin = h.admin || {};
      var hasImg = h.state === "available" && Boolean(h.hero_url || h.thumb_url);
      st.hasImg = hasImg;
      var altM = m === "MY" ? "SG" : "MY";
      var altH = task.markets[altM] && task.markets[altM].hero;
      var canPrev = Boolean(admin.previous_key || h.has_previous);
      var cands = st.cands !== null ? st.cands : (admin.candidates || null);

      var mTabs = ["MY", "SG"].filter(function (k) { return task.markets[k] && task.markets[k].available; }).map(function (k) {
        return '<button type="button" class="seg-btn' + (k === m ? " is-active" : "") + '" data-im-m="' + k + '">' + k + "</button>";
      }).join("");

      body.innerHTML = '<div class="stack-12">' +
        '<div class="row-between row-wrap"><div class="seg seg-sm">' + mTabs + '</div>' +
          '<div class="row-xs row-wrap">' +
            (hasImg && !h.manual ? '<button type="button" class="btn btn-xs btn-secondary" id="im-confirm"' + (st.busy ? " disabled" : "") + '>' + U.icon("check", "icon-xs") + "<span>" + esc(t("al.confirm")) + "</span></button>" : "") +
            (h.manual ? '<button type="button" class="btn btn-xs btn-secondary" id="im-clear-override"' + (st.busy ? " disabled" : "") + '>' + U.icon("refresh", "icon-xs") + "<span>" + esc(t("img.clearOverride")) + "</span></button>" : "") +
            (canPrev ? '<button type="button" class="btn btn-xs btn-secondary" id="im-restore"' + (st.busy ? " disabled" : "") + '>' + U.icon("refresh", "icon-xs") + "<span>" + esc(t("img.restore")) + "</span></button>" : "") +
            '<button type="button" class="btn btn-xs btn-secondary" id="im-retry"' + (st.busy ? " disabled" : "") + '>' + U.icon("refresh", "icon-xs") + "<span>" + esc(t("img.retry")) + "</span></button>" +
            '<button type="button" class="btn btn-xs btn-primary" id="im-find"' + (st.busy ? " disabled" : "") + '>' + U.icon("search", "icon-xs") + "<span>" + esc(t("hero.findCandidates")) + "</span></button>" +
            '<label class="btn btn-xs btn-secondary"><span>' + esc(t("img.upload")) + '</span><input type="file" accept="image/png,image/jpeg,image/webp,image/avif" id="im-file" style="display:none"' + (st.busy ? " disabled" : "") + "></label>" +
          "</div></div>" +
        '<div class="im-grid">' +
          '<div class="im-preview">' + P.heroHtml(task, m, { full: true, eager: true }) + "</div>" +
          '<div class="stack-8">' +
            '<div class="row-xs row-wrap"><strong>' + esc(t(P.heroStateMeta(h.state).key)) + "</strong>" + (h.manual ? '<span class="chip">' + esc(t("al.confirmed")) + "</span>" : "") + (h.last_known_good ? '<span class="chip">' + esc(t("imgdiag.lkg")) + "</span>" : "") + (h.cross_market_fallback ? '<span class="chip">' + esc(t("hero.altMarket", { market: h.fallback_market || altM })) + "</span>" : "") + "</div>" +
            (h.updated_at ? '<p class="t-meta">' + esc(t("al.lastImport") + ": " + U.formatDateTime(h.updated_at)) + "</p>" : "") +
            ((admin.reason || h.reason) ? '<p class="t-meta">' + esc(reasonText(admin.reason || h.reason)) + "</p>" : "") +
            (h.source_url ? '<div class="row-xs row-wrap"><a class="btn btn-xs btn-ghost" href="' + esc(U.safeUrl(h.source_url)) + '" target="_blank" rel="noopener noreferrer">' + U.icon("external", "icon-xs") + "<span>" + esc(t("img.openSource")) + "</span></a>" + (hasImg ? '<a class="btn btn-xs btn-ghost" href="' + esc(U.sameOriginPath(h.hero_url) + "&download=1") + '">' + U.icon("download", "icon-xs") + "<span>" + esc(t("al.download")) + "</span></a>" : "") + "</div>" : "") +
            (altH && altH.state === "available" ? '<p class="t-meta">' + esc(t("hero.altMarket", { market: altM })) + ": " + esc(t("hero.available")) + "</p>" : "") +
            '<details class="im-tech"><summary>' + esc(t("img.techDetails")) + '</summary><dl class="kv-compact">' +
              '<div><dt>' + esc(t("al.failureReason")) + '</dt><dd>' + esc(reasonText(admin.reason || h.reason) || "—") + "</dd></div>" +
              '<div><dt>' + esc(t("assets.method")) + '</dt><dd>' + esc(admin.method || h.method || "—") + "</dd></div>" +
              '<div><dt>' + esc(t("al.confidence")) + '</dt><dd>' + esc(typeof h.confidence === "number" ? Math.round(h.confidence * 100) + "%" : "—") + "</dd></div>" +
              '<div><dt>' + esc(t("al.nextRetry")) + '</dt><dd>' + esc(admin.next_attempt_at ? U.formatDateTime(admin.next_attempt_at) : "—") + "</dd></div>" +
              '<div><dt>R2 key</dt><dd class="t-mono">' + esc(admin.key || "—") + "</dd></div>" +
              '<div><dt>' + esc(t("assets.size")) + '</dt><dd class="t-mono">' + esc((admin.width && admin.height ? admin.width + "×" + admin.height + " · " : "") + (admin.size ? Math.round(admin.size / 1024) + " KB" : "—")) + "</dd></div>" +
            "</dl></details>" +
          "</div>" +
        "</div>" +
        (st.candErr ? '<div class="note note-warn">' + esc(st.candErr) + "</div>" : "") +
        '<div class="im-url-row row-xs"><input type="url" class="input input-sm" id="im-url" placeholder="' + esc(t("img.directUrlPh")) + '" value=""' + (st.busy ? " disabled" : "") + '><button type="button" class="btn btn-sm btn-secondary" id="im-url-use"' + (st.busy ? " disabled" : "") + ">" + esc(t("img.useUrl")) + "</button></div>" +
        (cands && cands.length ? '<div class="cand-grid">' + cands.map(function (c, i) {
          return '<figure class="cand"><img src="' + esc(U.safeUrl(c.url)) + '" alt="" loading="lazy" referrerpolicy="no-referrer"><figcaption><span class="t-meta truncate">' + esc((c.label || ("Candidate " + (i + 1))) + (c.width ? " · " + c.width + "×" + (c.height || "?") : "")) + '</span><button type="button" class="btn btn-xs btn-primary" data-im-use="' + i + '"' + (st.busy ? " disabled" : "") + ">" + esc(t("hero.useImage")) + "</button></figcaption></figure>";
        }).join("") + "</div>" : (cands ? '<p class="t-meta">' + esc(t("hero.noCandidates")) + "</p>" : "")) +
      "</div>";
    }

    function fetchDetail() {
      FH.data.getTaskDetail(taskIn.id, true).then(function (d) { st.detail = d; renderModal(); }).catch(function () {});
    }
    function loadCandidates() {
      st.busy = true; st.candErr = null; renderModal();
      FH.data.admin.heroCandidates(taskIn.id, st.market).then(function (res) {
        st.cands = (res && res.candidates) || [];
        if (!st.cands.length && res && res.note) st.candErr = res.note;
      }).catch(function (err) { st.candErr = U.errText(err); }).finally(function () { st.busy = false; renderModal(); });
    }

    backdrop.addEventListener("click", function (e) {
      var b;
      if ((b = e.target.closest("[data-im-m]"))) { st.market = b.getAttribute("data-im-m"); st.cands = null; st.candErr = null; renderModal(); return; }
      if (e.target.closest("#im-find")) { loadCandidates(); return; }
      if (e.target.closest("#im-confirm")) {
        st.busy = true; renderModal();
        FH.data.admin.confirmHero(taskIn.id, st.market).then(function () { U.toast(t("al.confirmedToast"), "ok"); fetchDetail(); setTimeout(function () { FH.data.checkVersion(); }, 1500); }).catch(function (err) { U.toast(U.errText(err), "error"); }).finally(function () { st.busy = false; renderModal(); });
        return;
      }
      if (e.target.closest("#im-restore")) {
        if (!window.confirm(t("img.confirmRestore"))) return;
        st.busy = true; renderModal();
        FH.data.admin.restoreHero(taskIn.id, st.market).then(function () { U.toast(t("img.restored"), "ok"); fetchDetail(); setTimeout(function () { FH.data.checkVersion(); }, 1500); }).catch(function (err) { U.toast(U.errText(err), "error"); }).finally(function () { st.busy = false; renderModal(); });
        return;
      }
      if (e.target.closest("#im-clear-override")) {
        if (!window.confirm(t("img.confirmClearOverride"))) return;
        st.busy = true; renderModal();
        FH.data.admin.clearHeroOverride(taskIn.id, st.market).then(function () { U.toast(t("img.overrideCleared"), "ok"); fetchDetail(); setTimeout(function () { FH.data.checkVersion(); }, 2000); }).catch(function (err) { U.toast(U.errText(err), "error"); }).finally(function () { st.busy = false; renderModal(); });
        return;
      }
      if (e.target.closest("#im-url-use")) {
        var urlEl = body.querySelector("#im-url");
        var directUrl = urlEl ? String(urlEl.value || "").trim() : "";
        if (!directUrl || !U.safeUrl(directUrl)) { U.toast(t("img.invalidUrl"), "warn"); return; }
        if (st.hasImg && !window.confirm(t("img.confirmReplace"))) return;
        st.busy = true; renderModal();
        FH.data.admin.cacheHero(taskIn.id, st.market, directUrl).then(function () { U.toast(t("hero.saved"), "ok"); st.cands = null; fetchDetail(); setTimeout(function () { FH.data.checkVersion(); }, 1500); }).catch(function (err) { U.toast(err && err.message ? err.message : U.errText(err), "error"); }).finally(function () { st.busy = false; renderModal(); });
        return;
      }
      if (e.target.closest("#im-retry")) {
        st.busy = true; renderModal();
        FH.data.admin.retryHeroOne(taskIn.id, st.market).then(function () { U.toast(t("admin.started"), "ok"); setTimeout(fetchDetail, 2500); setTimeout(function () { FH.data.checkVersion(); }, 3500); }).catch(function (err) { U.toast(U.errText(err), "error"); }).finally(function () { st.busy = false; renderModal(); });
        return;
      }
      if ((b = e.target.closest("[data-im-use]"))) {
        /* 2.5.0 (corrected): derive candidates from the CURRENT market of the latest detail state (switching
           MY/SG used to be able to read the wrong market), guard a missing hero object, and read the shared
           st.hasImg instead of the renderModal() local that is not in scope here. */
        var mHero = (st.detail && st.detail.markets[st.market] && st.detail.markets[st.market].hero) || null;
        var stored = (mHero && mHero.admin && mHero.admin.candidates) || null;
        var list = st.cands !== null ? st.cands : (stored || []);
        var c = list[Number(b.getAttribute("data-im-use"))];
        if (!c) return;
        if (st.hasImg && !window.confirm(t("img.confirmReplace"))) return;
        st.busy = true; renderModal();
        FH.data.admin.cacheHero(taskIn.id, st.market, c.url).then(function () { U.toast(t("hero.saved"), "ok"); st.cands = null; fetchDetail(); setTimeout(function () { FH.data.checkVersion(); }, 1500); }).catch(function (err) { U.toast(U.errText(err), "error"); }).finally(function () { st.busy = false; renderModal(); });
      }
    });
    backdrop.addEventListener("change", function (e) {
      if (e.target && e.target.id === "im-file") {
        var file = e.target.files && e.target.files[0];
        if (!file || !file.size) return;
        st.busy = true; renderModal();
        FH.data.admin.uploadHero(taskIn.id, st.market, file).then(function () { U.toast(t("al.uploaded"), "ok"); fetchDetail(); setTimeout(function () { FH.data.checkVersion(); }, 1500); }).catch(function (err) { U.toast(U.errText(err), "error"); }).finally(function () { st.busy = false; renderModal(); });
      }
    });

    renderModal();
    fetchDetail();
    if (opts.focusCandidates) loadCandidates();
  }
  FH.imageModal = { open: openImageModal };

  M.actionsMenu = function (task, market, user) {
    var mk = task.markets[market], ext = P.externalUrl(mk), cu = U.safeUrl(task.clickup_url || "");
    var curRole = (user && user.role) || (FH.data.getState().user && FH.data.getState().user.role) || "";
    var canImg = (curRole === "admin" || (curRole === "website_team" && task.can_manage_hero !== false)) && FH.eligibility.isBuilt(task) && FH.eligibility.heroEligibleStatus(task.status) && M.links(task) > 0;
    var cmpOk = FH.eligibility.compareItemEligible ? FH.eligibility.compareItemEligible(task).ok : FH.eligibility.compareEligibility(task).ok;
    var items = [
      { label: t("common.details"), icon: "info", href: M.taskHref(task.id, market) },
      { label: cmpSel.has(task.id) ? t("cmp.selected") : t("cmp.selectBtn"), icon: "columns", disabled: !cmpOk, onSelect: function () { cmpSel.toggle(task.id); if (FH._onCmpChange) FH._onCmpChange(); } },
      ext ? { label: t("product.openWebsite") + " (" + market + ")", icon: "globe", href: ext, external: true } : null,
      cu ? { label: t("tasks.openInClickUp"), icon: "external", href: cu, external: true } : null
    ];
    if (canImg) {
      items.push({ divider: true });
      items.push({ label: t("img.details"), icon: "image", onSelect: function () { openImageModal(task, market); } });
      items.push({ label: t("img.replace"), icon: "edit", onSelect: function () { openImageModal(task, market, { focusCandidates: true }); } });
      items.push({ label: t("img.retry"), icon: "refresh", onSelect: function () { FH.data.admin.retryHeroOne(task.id, market).then(function () { U.toast(t("admin.started"), "ok"); setTimeout(function () { FH.data.checkVersion(); }, 2500); }).catch(function (err) { U.toast(U.errText(err), "error"); }); } });
    }
    return items;
  };
  M.empty = function (iconName, title, copy, action) {
    return '<div class="empty">' + U.icon(iconName || "search") + "<h2>" + esc(title) + "</h2>" + (copy ? "<p>" + esc(copy) + "</p>" : "") + (action || "") + "</div>";
  };
  M.loadError = function (err, retryId) {
    return M.empty("wifiOff", t("error.connection"), U.errText(err), '<button type="button" class="btn btn-primary" id="' + (retryId || "retry-load") + '">' + esc(t("common.retry")) + "</button>");
  };
  function optionList(values, selected, placeholder) {
    return '<option value="">' + esc(placeholder) + "</option>" + values.map(function (v) { var val = typeof v === "object" ? v.value : v, label = typeof v === "object" ? v.label : v; return '<option value="' + esc(val) + '"' + (String(val) === String(selected) ? " selected" : "") + ">" + esc(label) + "</option>"; }).join("");
  }
  /* Groups keep the order of the values; values without a group stay outside. */
  function groupedOptionList(values, selected, placeholder, labels) {
    var html = '<option value="">' + esc(placeholder) + "</option>", open = "";
    values.forEach(function (v) {
      var g = v.group || "";
      if (g !== open) { html += (open ? "</optgroup>" : "") + (g ? '<optgroup label="' + esc(labels[g] || g) + '">' : ""); open = g; }
      html += '<option value="' + esc(v.value) + '"' + (String(v.value) === String(selected) ? " selected" : "") + ">" + esc(v.label) + "</option>";
    });
    return html + (open ? "</optgroup>" : "");
  }
  function distinct(list) { var seen = Object.create(null); return list.filter(function (v) { if (!v || seen[v]) return false; seen[v] = true; return true; }).sort(function (a, b) { return String(a).localeCompare(String(b)); }); }
  function initialLoading(root, title) { root.innerHTML = '<div class="page-head"><h2 class="page-title">' + esc(title) + "</h2></div>" + U.skeletonRows(8); }
  function waitForData(root, ctx, title, render) {
    var st = FH.data.getState();
    if (st.loaded) { render(); return; }
    initialLoading(root, title);
    ctx.requireData().then(render).catch(function (err) {
      if (FH.data.isAuthError(err)) return;
      if (err && err.code === "SNAPSHOT_INITIALIZING") { root.innerHTML = M.empty("clock", t("sync.initializing"), t("sync.initializingCopy")); return; }
      root.innerHTML = M.loadError(err, "retry-load");
      var b = root.querySelector("#retry-load"); if (b) b.onclick = function () { waitForData(root, ctx, title, render); };
    });
  }

  /* ---------------- filters (shared by gallery and directory) ---------------- */
  var FILTER_VERSION = 4;
  var FILTER_KEYS = ["q", "marketer", "status", "market", "assignee", "niche", "domain", "availability", "health", "view", "sort", "page", "images", "includeKilled"];
  /* 2.3.1: scope "websites" applies the shared visibility policy (FH.eligibility): KILL and unbuilt records are hidden
     by default and shown only through the explicit Archived / Under Development views. Scope "tasks" lists everything. */
  function matches(task, f, user, scope) {
    var E = FH.eligibility, cls = E.classify(task.status);
    var al = FH.data && FH.data.getTeamAliases ? FH.data.getTeamAliases() : {};
    if (f.q) { var q = f.q.trim().toLowerCase(); var hay = task._search || String(task.name || "").toLowerCase(); if (hay.indexOf(q) < 0) return false; }
    if (f.status === "__archived") { if (cls !== "archived") return false; }
    else if (f.status === "__dev") { if (cls !== "unbuilt") return false; }
    else if (f.status === "__active") { if (cls === "archived" || (scope === "websites" && cls === "unbuilt")) return false; }
    else if (f.status === "__live") { if (task.statusKey !== "RUNNING" && task.statusKey !== "READY") return false; }
    else if (f.status) { if (task.statusKey !== U.statusKey(f.status)) return false; }
    else if (scope === "websites") {
      /* 2.5.0: "All Statuses" shows every relevant non-killed record. Unfinished work (New, In Planning, Request,
         Pending Form) is no longer silently hidden from the Website Directory; it is labelled as unfinished on the
         card and in the table. Killed products stay hidden until Kill is selected or "Include killed" is on. */
      if (cls === "archived" && !f.includeKilled) return false;
    }
    if (f.marketer && !E.matchMarketer(task, f.marketer, M.isMine, user)) return false;
    if (f.market && !(task.markets[f.market] && task.markets[f.market].available)) return false;
    if (f.assignee && !E.matchAssignee(task, f.assignee, al)) return false;
    if (f.niche && task.niche !== f.niche) return false;
    if (f.domain && !["MY", "SG"].some(function (m) { var mk = task.markets[m]; return mk && mk.available && mk.domain && (mk.domain === f.domain || (mk.domain.slice(-(f.domain.length + 1)) === "." + f.domain)); })) return false;
    if (f.availability === "url" && !M.links(task)) return false;
    if (f.availability === "missing" && M.links(task)) return false;
    if (f.availability === "both" && M.links(task) < 2) return false;
    if (f.health) {
      var hs = ["MY", "SG"].filter(function (m) { return task.markets[m] && task.markets[m].available; }).map(function (m) { return task.markets[m].verify.status; });
      if (f.health === "secure" && !hs.some(function (s) { return s === "verified"; })) return false;
      if (f.health === "pending" && hs.indexOf("pending") < 0 && hs.indexOf("retry") < 0) return false;
      if (f.health === "failed" && hs.indexOf("failed") < 0 && hs.indexOf("retry") < 0) return false;
      if (f.health === "hero_missing" && !["MY", "SG"].some(function (m) { var mk = task.markets[m]; return mk && mk.available && mk.hero && mk.hero.state !== "available"; })) return false;
    }
    return true;
  }
  function sortTasks(list, sort) {
    var copy = list.slice();
    if (sort === "name") copy.sort(function (a, b) { return a.name.localeCompare(b.name); });
    else if (sort === "priority") { copy.sort(function (a, b) { return b.updatedMs - a.updatedMs; }); return FH.status.orderDefault(copy); }
    else if (sort === "created") copy.sort(function (a, b) { return (Date.parse(b.date_created || 0) || 0) - (Date.parse(a.date_created || 0) || 0); });
    else if (sort === "status") { var order = Object.create(null); M.statusList(list).forEach(function (s, i) { order[U.statusKey(s.name)] = i; }); copy.sort(function (a, b) { return (order[a.statusKey] || 0) - (order[b.statusKey] || 0) || b.updatedMs - a.updatedMs; }); }
    else copy.sort(function (a, b) { return b.updatedMs - a.updatedMs; });
    return copy;
  }
  function readFilters(key, defaults, params) {
    var f = Object.assign({}, defaults);
    var hasUrl = FILTER_KEYS.some(function (k) { return params && params.has(k); });
    if (hasUrl) FILTER_KEYS.forEach(function (k) { if (params.has(k)) f[k] = params.get(k) || ""; });
    else { var saved = FH.storage.uiRead("filters." + key, {}) || {}; if (saved._v === FILTER_VERSION) { Object.assign(f, saved); if (key === "tasks" && !saved._priority && f.sort === "updated") f.sort = defaults.sort; } }    // "updated" was the old default, not a choice
    if (params && params.get("images") === "1" && !f.health) f.health = "hero_missing";
    f.page = Math.max(1, Number(f.page) || 1);
    if (f.status === "__archived") f.status = "KILL";
    else if (f.status === "__live" || f.status === "__active") f.status = "";
    /* 2.5.0 (corrected): the Website Directory offers exactly nine real ClickUp choices (All Statuses, New,
       In Planning, Request, Pending Form, Ready, Running, Pause, Kill). websiteFilterOptions() already cleared a
       synthetic or obsolete value such as "__dev" or "COMPLETE" from the CONTROL, but matches() still filtered by
       it, so the page silently showed a hidden subset while the dropdown claimed "All Statuses". The same
       normalisation is now applied to the filter state for the websites scope, so control and list always agree.
       The ClickUp Tasks scope keeps its synthetic shortcuts, which its own dropdown does offer. */
    else if (key === "websites" && (f.status === "__dev" || U.statusKey(f.status) === "COMPLETE")) f.status = "";
    f.includeKilled = f.includeKilled === true || f.includeKilled === "1" || f.includeKilled === "true";
    return f;
  }
  function filterQuery(f, defaults) {
    var q = {};
    FILTER_KEYS.forEach(function (k) { if (k !== "images" && f[k] !== undefined && String(f[k]) !== String(defaults[k] === undefined ? "" : defaults[k])) q[k] = f[k]; });
    if (String(f.page) === "1") delete q.page;
    return q;
  }
  function marketerOptions(tasks, includeSpecial, user) {
    var map = Object.create(null);
    ["helmi:Helmi", "qisaidi:Qi Saidi", "zulalif:Zul Alif", "akhmal:Akhmal"].forEach(function (s) { var p = s.split(":"); map[p[0]] = p[1]; });
    tasks.forEach(function (task) { (task.marketers || []).forEach(function (m) { map[m.key] = displayName(m.name, m.id); }); });
    var opts = Object.keys(map).sort(function (a, b) { return map[a].localeCompare(map[b]); }).map(function (k) { return { value: k, label: map[k] }; });
    var seenOther = Object.create(null), E = FH.eligibility;
    tasks.forEach(function (task) {
      (task.unmapped_assignees || []).forEach(function (a) {
        if (E && E.canonicalTeamEntry && E.canonicalTeamEntry(a.name)) return; // never list current website team under marketers
        var key = a.id ? ("u:" + a.id) : normOther(a.name);
        if (!key || seenOther[key]) return;
        seenOther[key] = 1;
        opts.push({ value: key, label: displayName(a.name, a.id) });
      });
    });
    if (includeSpecial) { opts.push({ value: "__unmapped", label: t("marketer.unmappedFilter") }); opts.push({ value: "__none", label: t("common.unassigned") }); }
    if (user && user.role === "website_team") opts.unshift({ value: "__mine", label: t("filter.mine") });
    return opts;
  }
  function assigneeOptions(tasks) {
    return FH.eligibility.assigneeOptions(tasks, aliases()).concat([{ value: "__none", label: t("common.unassigned") }]);
  }
  function assigneeOptionsHtml(options, selected) {
    return groupedOptionList(options, selected, t("filter.allAssignees"), { current: t("filter.teamCurrent"), former: t("filter.teamFormer"), other: t("filter.teamOther") });
  }
  function normOther(s) { return String(s || "").trim().toLowerCase().replace(/\s+/g, " "); }
  function statusOptions(tasks, selected, extras, firstLabel) {
    var html = '<option value="">' + esc(firstLabel || t("filter.allStatuses")) + "</option>";
    (extras || []).forEach(function (e) { html += '<option value="' + e.value + '"' + (selected === e.value ? " selected" : "") + ">" + esc(e.label) + "</option>"; });
    M.statusList(tasks).forEach(function (s) { html += '<option value="' + esc(s.name) + '"' + (U.statusKey(selected) === U.statusKey(s.name) ? " selected" : "") + ">" + esc(s.name) + " (" + M.count(tasks, s.name) + ")</option>"; });
    return html;
  }
  var VISIBLE_WEBSITE_STATUSES = [
    { value: "NEW", label: "New" },
    { value: "IN PLANNING", label: "In Planning" },
    { value: "REQUEST", label: "Request" },
    { value: "PENDING FORM", label: "Pending Form" },
    { value: "READY", label: "Ready" },
    { value: "RUNNING", label: "Running" },
    { value: "PAUSE", label: "Pause" },
    { value: "KILL", label: "Kill" }
  ];
  function websiteFilterOptions(tasks, selected) {
    var selectedKey = U.statusKey(selected);
    if (["__archived", "__dev", "__live", "__active", "COMPLETE"].indexOf(selectedKey) >= 0) selected = "";
    var list = M.statusList(tasks) || [];
    var opts = [{ value: "", label: t("filter.allStatuses") }].concat(VISIBLE_WEBSITE_STATUSES.map(function (item) {
      var def = list.filter(function (s) { return U.statusKey(s.name) === item.value; })[0];
      var realStatus = def ? def.name : item.value;
      return { value: realStatus, label: item.label + " (" + M.count(tasks, realStatus) + ")" };
    }));
    return opts.map(function (o) { return '<option value="' + esc(o.value) + '"' + (U.statusKey(o.value) === U.statusKey(selected) ? " selected" : "") + ">" + esc(o.label) + "</option>"; }).join("");
  }

  function pagerHtml(page, pages) {
    if (pages <= 1) return "";
    var html = '<button type="button" class="pg-btn" data-page="' + (page - 1) + '"' + (page <= 1 ? " disabled" : "") + ' aria-label="' + esc(t("common.previous")) + '">' + U.icon("chevronLeft", "icon-sm") + "</button>";
    for (var i = 1; i <= pages; i += 1) {
      if (i === 1 || i === pages || Math.abs(i - page) <= 1) html += '<button type="button" class="pg-btn' + (i === page ? " is-active" : "") + '" data-page="' + i + '"' + (i === page ? ' aria-current="page"' : "") + ">" + i + "</button>";
      else if (Math.abs(i - page) === 2) html += '<span class="pg-gap">…</span>';
    }
    return html + '<button type="button" class="pg-btn" data-page="' + (page + 1) + '"' + (page >= pages ? " disabled" : "") + ' aria-label="' + esc(t("common.next")) + '">' + U.icon("chevronRight", "icon-sm") + "</button>";
  }

  /* ---------------- Websites Table View (combines Website Links) & ClickUp Tasks Table ---------------- */
  function urlCell(task, m) {
    var mk = task.markets[m];
    if (!mk || !mk.available) {
      if (mk && mk.verify && mk.verify.status === "invalid") return '<span class="t-meta">' + esc(m + ": " + t("health.invalid")) + "</span>";
      return "";
    }
    var open = P.externalUrl(mk) || mk.url;
    var h = P.health(mk);
    var disp = mk.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
    return '<div class="tbl-url"><span class="mkt-pill ' + h.cls + '" title="' + esc(t(h.key) + (P.healthDetail(mk) ? " · " + P.healthDetail(mk) : "")) + '">' + m + "</span>" +
      '<a class="link t-mono truncate" href="' + esc(open) + '" target="_blank" rel="noopener noreferrer" title="' + esc(mk.url) + '">' + esc(disp) + "</a>" +
      '<button type="button" class="icon-btn icon-btn-xs" data-copy-url="' + esc(open) + '" title="' + esc(t("common.copy")) + '" aria-label="' + esc(t("common.copy") + " " + m) + '">' + U.icon("copy", "icon-xs") + "</button></div>";
  }

  function compactHeadHtml(isWeb) {
    if (!isWeb) {
      return '<thead><tr><th class="c-product">' + esc(t("col.product")) + '</th><th class="c-status">' + esc(t("col.status")) + '</th><th class="c-people">' + esc(t("col.marketer")) + '</th><th class="c-people">' + esc(t("col.websiteAssignee")) + '</th><th class="c-mkt">' + esc(t("tasks.availCol")) + '</th><th class="c-date">' + esc(t("col.updated")) + '</th><th class="c-actions">' + esc(t("common.actions")) + "</th></tr></thead>";
    }
    return '<thead><tr><th class="c-product">' + esc(t("col.product")) + '</th><th class="c-status">' + esc(t("col.status")) + '</th><th class="c-people">' + esc(t("col.marketer")) + '</th><th class="c-people">' + esc(t("col.websiteAssignee")) + '</th><th class="c-urls">' + esc(t("links.url")) + '</th><th class="c-date">' + esc(t("col.updated")) + '</th><th class="c-actions">' + esc(t("common.actions")) + "</th></tr></thead>";
  }

  function rowHtml(task, market, isWeb) {
    var m = task.markets[market] && task.markets[market].available ? market : P.defaultMarket(task, "MY");
    var mk = task.markets[m], cls = FH.eligibility.classify(task.status);
    var cu = U.safeUrl(task.clickup_url || "");
    if (!isWeb) {
      var availCell = cls === "unbuilt" ? '<span class="t-meta">' + esc(t("ph.unbuilt")) + "</span>" : (M.links(task) ? M.marketPills(task) : '<span class="t-meta">' + esc(t("health.noUrl")) + "</span>");
      var chips = FH.status ? FH.status.priorityChip(task) + FH.status.unassignedChip(task) : "", urgentOpen = Boolean(FH.status && FH.status.isUrgentUnassigned(task));
      return '<tr data-id="' + esc(task.id) + '"' + (urgentOpen ? ' class="is-urgent-open"' : "") + '><td class="c-product" data-label="' + esc(t("col.product")) + '"><a class="product-cell" href="' + esc(M.taskHref(task.id, m)) + '">' + P.heroThumbHtml(task, m) + '<span class="min-w-0"><span class="product-name">' + esc(task.name) + '</span><span class="product-sub">' + esc([task.niche, task.sku].filter(Boolean).join(" · ")) + "</span>" + (chips ? '<span class="tbl-prio">' + chips + "</span>" : "") + "</span></a></td>" +
        '<td class="c-status" data-label="' + esc(t("col.status")) + '">' + M.qeBtn(task, "status", M.status(task), t("col.status")) + "</td>" +
        '<td class="c-people" data-label="' + esc(t("col.marketer")) + '">' + M.qeBtn(task, "marketerIds", M.marketerHtml(task), t("col.marketer")) + "</td>" +
        '<td class="c-people" data-label="' + esc(t("col.websiteAssignee")) + '">' + M.qeBtn(task, "website_assignee", M.websiteHtml(task), t("col.websiteAssignee")) + "</td>" +
        '<td class="c-mkt" data-label="' + esc(t("tasks.availCol")) + '">' + availCell + "</td>" +
        '<td class="c-date" data-label="' + esc(t("col.updated")) + '">' + esc(M.updated(task)) + "</td>" +
        '<td class="c-actions" data-label="' + esc(t("common.actions")) + '"><div class="row-xs">' + '<a class="btn btn-xs btn-secondary" href="' + esc(M.taskHref(task.id, m)) + '">' + esc(t("tasks.viewDetails")) + "</a>" +
        "" +
        (FH.eligibility.previewMarket && FH.eligibility.previewMarket(task, m) ? '<a class="icon-btn" data-open-preview href="' + esc(M.previewHref(task.id, FH.eligibility.previewMarket(task, m))) + '" title="' + esc(t("nav.preview")) + '" aria-label="' + esc(t("nav.preview")) + '">' + U.icon("maximize", "icon-sm") + "</a>" : "") +
        (cu ? '<a class="icon-btn" data-open-clickup href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("tasks.openInClickUp")) + '" aria-label="' + esc(t("tasks.openInClickUp")) + '">' + U.icon("external", "icon-sm") + "</a>" : "") + '<button type="button" class="icon-btn" data-more="' + esc(task.id) + '" aria-haspopup="menu" aria-expanded="false" aria-label="' + esc(t("common.more")) + '">' + U.icon("more", "icon-sm") + "</button></div></td></tr>";
    }
    var linksHtml = [urlCell(task, "MY"), urlCell(task, "SG")].filter(Boolean).join("") || '<span class="t-meta">' + esc(t("health.noUrl")) + "</span>";
    var cmpOk = FH.eligibility.compareItemEligible(task).ok, picked = cmpSel.has(task.id);
    return '<tr data-id="' + esc(task.id) + '"><td class="c-product" data-label="' + esc(t("col.product")) + '"><a class="product-cell" href="' + esc(M.taskHref(task.id, m)) + '">' + P.heroThumbHtml(task, m) + '<span class="min-w-0"><span class="product-name">' + esc(task.name) + '</span><span class="product-sub">' + esc([task.niche, task.sku].filter(Boolean).join(" · ")) + "</span></span></a></td>" +
      '<td class="c-status" data-label="' + esc(t("col.status")) + '">' + M.qeBtn(task, "status", M.status(task), t("col.status")) + "</td>" +
      '<td class="c-people" data-label="' + esc(t("col.marketer")) + '">' + M.qeBtn(task, "marketerIds", M.marketerHtml(task), t("col.marketer")) + "</td>" +
      '<td class="c-people" data-label="' + esc(t("col.websiteAssignee")) + '">' + M.qeBtn(task, "website_assignee", M.websiteHtml(task), t("col.websiteAssignee")) + "</td>" +
      '<td class="c-urls" data-label="' + esc(t("links.url")) + '">' + linksHtml + "</td>" +
      '<td class="c-date" data-label="' + esc(t("col.updated")) + '">' + esc(M.updated(task)) + "</td>" +
      '<td class="c-actions" data-label="' + esc(t("common.actions")) + '"><div class="row-xs">' + '<a class="btn btn-xs btn-secondary" href="' + esc(M.taskHref(task.id, m)) + '">' + esc(t("common.details")) + "</a>" + (mk && mk.available && cls !== "archived" ? '<a class="btn btn-xs btn-primary" href="' + esc(M.previewHref(task.id, FH.eligibility.previewMarket ? (FH.eligibility.previewMarket(task, m) || m) : m)) + '">' + esc(t("nav.preview")) + "</a>" : "") +
        (cmpOk ? '<button type="button" class="btn btn-xs ' + (picked ? "btn-primary" : "btn-secondary") + '" data-cmp-pick="' + esc(task.id) + '" title="' + esc(t("cmp.selectBtn")) + '">' + (picked ? "✓" : "+") + "</button>" : "") +
        '<button type="button" class="icon-btn" data-more="' + esc(task.id) + '" aria-haspopup="menu" aria-expanded="false" aria-label="' + esc(t("common.more")) + '">' + U.icon("more", "icon-sm") + "</button></div></td></tr>";
  }

  /* ---------------- Websites Grid Card (2.4.2 clean visual focus) ---------------- */
  function gridCard(task, market) {
    var pref = market || "MY";
    var m = (task.markets[pref] && task.markets[pref].available) ? pref : P.defaultMarket(task, "MY");
    var mk = task.markets[m] || { available: false }, cls = FH.eligibility.classify(task.status);
    var bestImg = FH.eligibility.bestHeroMarket(task, m).m;
    var pv = FH.eligibility.previewMarket(task, m) || m, ext = P.externalUrl(mk), cu = U.safeUrl(task.clickup_url || "");
    var canGoPv = mk.available && cls !== "archived";
    var cmpOk = FH.eligibility.compareItemEligible ? FH.eligibility.compareItemEligible(task).ok : FH.eligibility.compareEligibility(task).ok;
    var picked = cmpSel.has(task.id);
    return '<article class="g-card d-card' + (picked ? " is-picked" : "") + '" data-id="' + esc(task.id) + '">' +
      '<a class="g-media d-media" href="' + esc(M.taskHref(task.id, m)) + '" aria-label="' + esc(task.name + " · Task Details") + '">' +
        P.heroHtml(task, m, { showAltLabel: false, showOfflineBadge: true }) +
        '<span class="d-card-status">' + M.status(task) + "</span>" +
      "</a>" +
      '<div class="g-body d-body">' +
        '<a class="g-title d-title" href="' + esc(M.taskHref(task.id, m)) + '" title="' + esc(task.name) + '">' + esc(task.name) + "</a>" +
        '<div class="d-meta t-meta"><span class="truncate" title="' + esc(t("col.marketer") + " · " + t("col.websiteAssignee")) + '">' + esc(M.marketerNames(task)) + (task.website_assignees && task.website_assignees.length ? " · " + esc(M.websiteNames(task)) : "") + "</span>" + M.marketPills(task) + "</div>" +
        '<div class="g-foot d-foot">' +
          '<a class="btn btn-sm btn-primary d-details-btn" href="' + esc(M.taskHref(task.id, m)) + '">' + esc(t("common.details")) + "</a>" + (canGoPv ? '<a class="btn btn-sm btn-secondary d-preview-btn" href="' + esc(M.previewHref(task.id, pv)) + '">' + esc(t("nav.preview")) + "</a>" : '<span class="d-state-text t-meta">' + esc(cls === "archived" ? t("ph.archived") : cls === "unbuilt" ? t("ph.unbuilt") : t("health.noUrl")) + "</span>") +
          '<span class="row-xs">' +
          "" +
          (cmpOk ? '<button type="button" class="btn btn-xs ' + (picked ? "btn-primary" : "btn-secondary") + '" data-cmp-pick="' + esc(task.id) + '" title="' + esc(picked ? t("cmp.selected") : t("cmp.selectBtn")) + '">' + esc(picked ? "✓ " + t("nav.compare") : "+ " + t("nav.compare")) + "</button>" : "") +
          (ext && cls !== "archived" ? '<a class="icon-btn" href="' + esc(ext) + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("product.openWebsite")) + '" aria-label="' + esc(t("product.openWebsite")) + '">' + U.icon("external", "icon-sm") + "</a>" : "") +
          (cu ? '<a class="icon-btn" href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("tasks.openInClickUp")) + '" aria-label="' + esc(t("tasks.openInClickUp")) + '">' + U.icon("branch", "icon-sm") + "</a>" : "") +
          '<button type="button" class="icon-btn" data-more="' + esc(task.id) + '" aria-haspopup="menu" aria-expanded="false" aria-label="' + esc(t("common.more")) + '">' + U.icon("more", "icon-sm") + "</button></span>" +
        "</div></div></article>";
  }

  /* visual row preserved for ?view=visual compatibility */
  function visualInfo(task, market) {
    var mk = task.markets[market], ce = FH.eligibility.compareEligibility(task);
    var mkExt = P.externalUrl(mk), cu = U.safeUrl(task.clickup_url || "");
    var comp = ce.ok ? '<a class="btn btn-sm btn-secondary" href="' + esc(U.buildUrl("compare.html", { id: task.id })) + '">' + esc(t("nav.compare")) + "</a>" : "";
    return '<div class="vis-top">' + M.status(task) + P.healthBadge(mk) + '</div><h3 class="vis-title"><a href="' + esc(M.taskHref(task.id, market)) + '">' + esc(task.name) + "</a></h3>" +
      '<dl class="kv-compact"><div><dt>SKU</dt><dd class="t-mono">' + esc(task.sku || "—") + '</dd></div><div><dt>' + esc(t("col.marketer")) + '</dt><dd>' + M.marketerHtml(task) + '</dd></div><div><dt>' + esc(t("col.websiteAssignee")) + '</dt><dd>' + M.websiteHtml(task) + '</dd></div><div><dt>' + esc(t("col.updated")) + '</dt><dd>' + esc(M.updated(task)) + '</dd></div></dl>' +
      '<div class="vis-actions stack-8"><div class="seg seg-sm" role="group" aria-label="' + esc(t("common.market")) + '">' +
      ["MY", "SG"].map(function (m) { return '<button type="button" class="seg-btn' + (market === m ? " is-active" : "") + '" data-vmarket="' + m + '"' + (task.markets[m].available ? "" : " disabled") + ">" + m + "</button>"; }).join("") + "</div>" +
      '<div class="row-xs row-wrap">' +
      (mk.available ? '<a class="btn btn-sm btn-primary" href="' + esc(M.previewHref(task.id, market)) + '">' + esc(t("nav.preview")) + "</a>" : "") + comp +
      (mkExt ? '<a class="btn btn-sm btn-secondary" href="' + esc(mkExt) + '" target="_blank" rel="noopener noreferrer">' + esc(t("product.openWebsite")) + "</a>" : "") +
      (cu ? '<a class="icon-btn" href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer" title="ClickUp" aria-label="ClickUp">' + U.icon("external", "icon-sm") + "</a>" : "") +
      '<button type="button" class="icon-btn" data-more="' + esc(task.id) + '" aria-haspopup="menu" aria-expanded="false" aria-label="' + esc(t("common.more")) + '">' + U.icon("more", "icon-sm") + "</button></div></div>";
  }
  function visualRow(task, market) {
    var mk = task.markets[market] || task.markets.MY, embed = P.canEmbed(task, mk);
    var placeholder = !mk.available ? P.overlayHtml("missing") : task.statusKey === "KILL" ? P.overlayHtml("na", mk) : P.overlayHtml("insecure", mk);
    return '<article class="vis-row" data-id="' + esc(task.id) + '" data-row-market="' + market + '"><div class="vis-hero">' + P.heroHtml(task, market, { full: true, showAltLabel: true }) + "</div>" +
      '<div class="vis-preview"><div class="vis-frame"><div class="vis-frame-inner">' + (embed ? '<iframe data-vframe title="' + esc(task.name + " " + market) + '" referrerpolicy="strict-origin-when-cross-origin" sandbox="' + P.SANDBOX + '" loading="lazy"></iframe>' : "") + '</div><div class="frame-overlay" data-voverlay>' + (embed ? P.overlayHtml("loading") : placeholder) + "</div></div></div>" +
      '<div class="vis-info">' + visualInfo(task, market) + "</div></article>";
  }

  function prioritySig(task) { return FH.status ? FH.status.priorityOf(task) + FH.status.assigneeState(task) : ""; }
  function taskSig(task, mode, fmarket) {
    var s = [task.name, task.status, task.status_color, task.sku, task.niche, task.date_updated, task.statusKey, prioritySig(task), cmpSel.has(task.id) ? 1 : 0].join("|");
    (task.marketers || []).forEach(function (m) { s += "," + m.key + m.name; });
    M.websitePeople(task).forEach(function (u) { s += ",w" + u.key + u.name; });
    ["MY", "SG"].forEach(function (k) {
      var mk = task.markets[k]; if (!mk) { s += "|none" + k; return; }
      var h = mk.hero || {};
      s += "|" + k + (mk.available ? 1 : 0) + (mk.health_state || "") + (mk.secureUrl || "") + (mk.domain || "") + (mk.embedPolicy || "") + (mk.verify ? mk.verify.status + (mk.verify.http_status || "") : "") + (h.state || "") + (h.thumb_url || "") + (h.hero_url || "") + (h.thumb_kind || "");
    });
    return s + "|m:" + (mode === "grid" ? (fmarket || "") : "");
  }

  /* ---------------- Websites & ClickUp Tasks directory ---------------- */
  M.reasonText = reasonText;
  M.writeReason = function (o) {
    if (!o) return t("writecfg.disabledToast");
    if (!o.writeEnabled) return t("writecfg.why.disabled");
    if (!o.tokenConfigured) return t("writecfg.why.token");
    if (!o.canWrite) return t("writecfg.why.role", { role: o.role || "", roles: (o.writeRoles || []).join(", ") || "—" });
    return "";
  };
  /* Administrator only: the exact server settings that turn editing on. */
  M.writeHelpHtml = function (o) {
    if (!o || o.writeEnabled || o.role !== "admin") return "";
    return '<span class="write-help">' + esc(t("writecfg.help")) + ' <code>CLICKUP_WRITE_ENABLED=1</code> <code>CLICKUP_WRITE_ROLES=admin</code>' + (o.here ? "" : ' <a class="link" href="settings.html?tab=sync">' + esc(t("writecfg.openState")) + "</a>") + "</span>";
  };
  /* The actual permission state, one line per question, as reported by the server. */
  M.writeStateHtml = function (s) {
    if (!s) return "";
    function li(ok, key, vars) { return '<li class="wr-row ' + (ok === true ? "is-ok" : ok === false ? "is-bad" : "is-unknown") + '">' + U.icon(ok === true ? "checkCircle" : ok === false ? "x" : "clock", "icon-sm") + "<span>" + esc(t(key, vars)) + "</span></li>"; }
    var w = s.tokenWrite || {};
    return '<ul class="wr-state" id="write-state">' +
      li(s.writesEnabled, s.writesEnabled ? "wr.enabled" : "wr.disabled") +
      li(s.administratorAuthorized, s.administratorAuthorized ? "wr.admin" : s.writesEnabled ? "wr.adminNo" : "wr.adminWait", { roles: (s.writeRoles || []).join(", ") || "—" }) +
      li(s.tokenConfigured, s.tokenConfigured ? "wr.token" : "wr.tokenNo") +
      (w.state === "confirmed" ? li(true, "wr.tokenWrite", { time: U.formatDateTime(w.at) }) : w.state === "refused" ? li(false, w.code === "CLICKUP_TOKEN_INVALID" ? "wr.tokenInvalid" : "wr.tokenRefused", { time: U.formatDateTime(w.at) }) : li(null, "wr.tokenUnknown")) +
      li(s.schema && s.schema.available, s.schema && s.schema.available ? "wr.schema" : "wr.schemaNo", { n: (s.schema && s.schema.fields) || 0, code: (s.schema && s.schema.code) || "" }) +
      (s.task ? li(s.task.editable, s.task.editable ? "wr.task" : "wr.taskNo", { code: s.task.code || "" }) : "") + "</ul>";
  };
  M.messageLink = function (key, name, task, market) {
    if (!FH.messages || !/^(m:(helmi|qisaidi|zulalif|akhmal)|t:(hasnul|adamiskandar|nadeel|farah|arisha))$/.test(key)) return "";
    var label = t("msg.messagePerson", { name: name });
    return '<a class="icon-btn msg-link" href="' + esc(FH.messages.hrefFor(key, task || "", market || "")) + '" title="' + esc(label) + '" aria-label="' + esc(label) + '">' + U.icon("message", "icon-sm") + "</a>";
  };
  /* 2.6.0: genuine hero coverage, shared by Overview and Settings → Images. */
  M.coverageHtml = function (c, full) {
    function m(key, value, foot, cls) { return '<div class="metric ' + (cls || "") + '"><span class="metric-label">' + esc(t(key)) + '</span><span class="metric-value">' + esc(value) + "</span>" + (foot ? '<span class="metric-foot t-meta">' + esc(foot) + "</span>" : "") + "</div>"; }
    function reason(code) { var a = t("reason." + code), b = t("cov.reason." + code); return b !== "cov.reason." + code ? b : a !== "reason." + code ? a : M.reasonText ? M.reasonText(code) : code; }
    var q = c.queue || {}, pct = c.products ? Math.round(c.usable / c.products * 100) : 0;
    var html = '<div class="panel cov-panel"><div class="panel-head"><h3>' + esc(t("cov.title")) + '</h3>' + (full ? "" : '<a class="link" href="settings.html?tab=images">' + esc(t("cov.open")) + "</a>") + '</div><div class="panel-body stack-12"><div class="cov-bar" role="img" aria-label="' + esc(t("cov.barLabel", { n: pct })) + '"><span style="width:' + pct + '%"></span></div><div class="metric-grid">' +
      m("cov.usable", c.usable + " / " + c.products, t("cov.usableFoot"), "is-ok") + m("cov.missing", c.missing, t("cov.missingFoot"), c.missing ? "is-warn" : "") +
      m("cov.published", c.publishedWithImage + " / " + c.published, t("cov.publishedFoot", { n: c.publishedWithoutImage }), "") + m("cov.remaining", q.remaining === null || q.remaining === undefined ? "—" : q.remaining, q.lastSuccessAt ? t("cov.lastOk", { time: U.relativeTime(q.lastSuccessAt) }) : t("cov.noneYet"), "") +
      (full ? m("cov.markets", c.markets, "", "") + m("cov.suspicious", c.suspicious, t("cov.suspiciousFoot"), c.suspicious ? "is-warn" : "") + m("cov.broken", c.broken, "", c.broken ? "is-warn" : "") + m("cov.waiting", c.waiting, "", "") + m("cov.review", c.review, "", "") + m("cov.external", c.externalFailures, t("cov.externalFoot"), "") + m("cov.nextRun", U.formatTime(q.nextRunAt), "", "") + m("cov.nextRetry", c.nextRetryAt ? U.formatDateTime(c.nextRetryAt) : "—", "", "") : "") + "</div>";
    if (full && c.stages) {
      var g = c.stages, line = [["stage.eligible", g.eligible], ["stage.verified", g.verified], ["stage.screenshot", g.screenshotFallbacks || 0], ["stage.processing", g.processing || 0], ["stage.suspicious", g.suspicious], ["stage.oldRules", g.oldRules], ["stage.missing", g.missing], ["stage.candidate", g.candidateNotDownloaded], ["stage.notStored", g.downloadedNotStored], ["stage.broken", g.brokenReferences], ["stage.notPublished", g.notPublished], ["stage.route", g.routeErrors], ["stage.browser", g.browserRecovered], ["stage.static", g.staticFailures], ["stage.external", g.external], ["stage.review", g.review], ["stage.unbuilt", g.websiteNotBuilt || 0]];
      var by = Object.keys(g.missingByStatus || {}).map(function (k) { return k + " " + g.missingByStatus[k]; }).join(" · ");
      html += '<div class="cov-stages" id="cov-stages"><h4>' + esc(t("stage.title")) + '</h4><dl class="field-grid compact">' + line.map(function (r) { return "<div><dt>" + esc(t(r[0])) + "</dt><dd>" + esc(String(r[1])) + "</dd></div>"; }).join("") + "</dl>" + (by ? '<p class="t-meta">' + esc(t("stage.byStatus", { list: by })) + "</p>" : "") + '<p class="t-meta">' + esc(t("stage.tool")) + " <code>cd tests && npm run heroes -- --only all --apply</code></p></div>";
    }
    if (full && c.system) {
      var s = c.system, rows = [["cov.sys.tasks", s.tasks], ["cov.sys.products", s.productsWithWebsite], ["cov.sys.my", s.myWebsites], ["cov.sys.sg", s.sgWebsites], ["cov.sys.running", s.eligibleRunning], ["cov.sys.published", c.published], ["cov.sys.readable", s.publishedReadable], ["cov.sys.https", s.awaitingHttps], ["cov.sys.checked", s.checked24h], ["cov.sys.imported", s.imported24h], ["cov.sys.sync", s.lastSync ? U.formatDateTime(s.lastSync) : "—"], ["cov.sys.import", s.lastImport ? U.formatDateTime(s.lastImport) : "—"], ["cov.sys.publication", s.lastPublication ? U.formatDateTime(s.lastPublication) : "—"]];
      html += '<details class="cov-system"><summary>' + esc(t("cov.system")) + '</summary><dl class="field-grid compact">' + rows.map(function (r) { return "<div><dt>" + esc(t(r[0])) + "</dt><dd>" + esc(String(r[1])) + "</dd></div>"; }).join("") + "</dl></details>";
    }
    if (full) {
      var codes = Object.keys(c.reasons || {}).sort(function (a, b) { return c.reasons[b] - c.reasons[a]; });
      html += codes.length ? '<div class="cov-reasons">' + codes.map(function (k) { return '<span class="chip">' + esc(reason(k)) + " · " + c.reasons[k] + "</span>"; }).join("") + "</div>" : "";
      html += (c.items || []).length ? '<div class="table-wrap"><table class="mini-table"><thead><tr><th>' + esc(t("col.product")) + "</th><th>" + esc(t("col.status")) + "</th><th>" + esc(t("cov.why")) + "</th></tr></thead><tbody>" + c.items.slice(0, 40).map(function (x) { return '<tr><td><a class="link" href="' + esc(M.taskHref(x.id, x.market)) + '">' + esc(x.name) + "</a></td><td>" + U.statusPill(x.status) + "</td><td>" + esc(reason(x.reason)) + "</td></tr>"; }).join("") + "</tbody></table></div>" : "";
    }
    return html + "</div></div>";
  };

  function directoryPage(kind) {
    return function mount(root, ctx) {
      var isWeb = kind === "websites";
      var scope = isWeb ? "websites" : "tasks";
      var defaults = { q: "", marketer: "", status: "", market: "", assignee: "", niche: "", domain: "", availability: "", health: "", includeKilled: false, view: isWeb ? "grid" : "compact", sort: isWeb ? "updated" : "priority", page: 1 };
      var f = readFilters(kind, defaults, ctx.params);
      if (isWeb && ["grid", "visual", "compact"].indexOf(f.view) < 0) f.view = "grid";
      if (!isWeb) f.view = "compact";
      var queue = isWeb ? P.createQueue(CFG.maxConcurrentPreviews || 2) : null;
      var advancedOpen = false, refs = {}, curMode = null;

      function persist() { var copy = Object.assign({}, f, { _v: FILTER_VERSION, _priority: 1 }); FH.storage.uiWrite("filters." + kind, copy); ctx.replaceQuery(filterQuery(f, defaults)); }
      function advancedCount() { return ["niche", "domain", "health", "availability"].filter(function (k) { return f[k] && f[k] !== defaults[k]; }).length + (f.status === "__archived" ? 1 : 0); }
      function anyFilter() { return ["q", "marketer", "status", "market", "assignee", "niche", "domain", "health"].some(function (k) { return f[k]; }) || Boolean(f.availability && f.availability !== defaults.availability); }
      function filtered() { return sortTasks(FH.data.getTasks().filter(function (task) { return matches(task, f, ctx.user, scope) && (isWeb || !FH.taskFocus || !FH.taskFocus.urgent || FH.status.isUrgentUnassigned(task)); }), f.sort); }

      function drawCompareBar() {
        if (!refs.cmpBar) return;
        var ids = cmpSel.read();
        if (!isWeb || !ids.length) { refs.cmpBar.hidden = true; refs.cmpBar.innerHTML = ""; return; }
        var items = ids.map(function (id) { return FH.data.getTaskById(id); }).filter(Boolean);
        if (!items.length) { refs.cmpBar.hidden = true; refs.cmpBar.innerHTML = ""; return; }
        var target = items.length >= 2 ? U.buildUrl("compare.html", { ids: items.map(function (x) { return x.id; }).join(",") }) : U.buildUrl("compare.html", { id: items[0].id });
        refs.cmpBar.hidden = false;
        refs.cmpBar.innerHTML = '<div class="cmp-bar-in">' +
          '<div class="cmp-bar-items">' + items.map(function (x) {
            return '<div class="cmp-bar-item">' + P.heroThumbHtml(x, P.defaultMarket(x, "MY")) + '<span class="truncate">' + esc(x.name) + '</span><button type="button" class="icon-btn icon-btn-xs" data-cmp-drop="' + esc(x.id) + '" aria-label="' + esc(t("cmp.remove")) + '">' + U.icon("x", "icon-xs") + "</button></div>";
          }).join("") + "</div>" +
          '<div class="cmp-bar-actions"><button type="button" class="btn btn-ghost btn-sm" id="cmp-bar-clear">' + esc(t("filter.clear")) + '</button><a class="btn btn-primary btn-sm" href="' + esc(target) + '">' + U.icon("columns", "icon-sm") + "<span>" + esc(t("cmp.barCompare", { n: items.length })) + "</span></a></div>" +
        "</div>";
      }

      function renderFrame() {
        if (queue) queue.pause();
        var tasks = FH.data.getTasks(), user = ctx.user;
        if (tasks.length) f.assignee = FH.eligibility.normalizeAssigneeFilter(f.assignee, tasks, aliases());
        var assignees = assigneeOptions(tasks);
        var niches = distinct(tasks.map(function (x) { return x.niche; }));
        var domains = distinct(tasks.reduce(function (l, x) { ["MY", "SG"].forEach(function (m) { if (x.markets[m] && x.markets[m].available && x.markets[m].domain) l.push(x.markets[m].domain.split(".").slice(-2).join(".")); }); return l; }, []));
        var viewBtns = isWeb ? '<div class="seg" role="group" aria-label="' + esc(t("directory.view")) + '">' +
          '<button type="button" class="seg-btn" data-view="grid">' + U.icon("grid", "icon-sm") + "<span>" + esc(t("dir.grid")) + '</span></button>' +
          '<button type="button" class="seg-btn" data-view="compact">' + U.icon("list", "icon-sm") + "<span>" + esc(t("dir.table")) + "</span></button></div>" : "";
        var exportBtns = isWeb ? '<div class="row-xs" id="d-exports"' + (f.view === "compact" ? "" : " hidden") + '><button type="button" class="btn btn-secondary btn-sm" data-tbl-export="csv">' + U.icon("download", "icon-sm") + '<span>CSV</span></button><button type="button" class="btn btn-secondary btn-sm" data-tbl-export="json">' + U.icon("download", "icon-sm") + "<span>JSON</span></button></div>" : "";
        var newTaskBtn = !isWeb && FH.editor && FH.editor.canEdit(ctx.user) && ctx.user.role === "admin" ? '<button type="button" class="btn btn-primary btn-sm" id="new-task-btn">' + U.icon("plus", "icon-sm") + "<span>" + esc(t("tasks.createTask")) + "</span></button>" : "";

        root.innerHTML = '<div class="page-head"><div class="page-title-block"><h2 class="page-title">' + esc(titleForKind()) + '</h2><span class="result-count" id="d-count" aria-live="polite"></span></div><div class="page-actions">' +
          newTaskBtn + exportBtns + viewBtns + "</div></div>" +
          noteHtml + '<div class="filterbar" role="search">' +
            '<label class="search"><span class="sr-only">' + esc(t("filter.search")) + "</span>" + U.icon("search", "icon-sm") + '<input type="search" id="f-q" value="' + esc(f.q) + '" placeholder="' + esc(t("filter.searchPlaceholder")) + '" autocomplete="off"></label>' +
            '<select id="f-marketer" class="select" aria-label="' + esc(t("col.marketer")) + '">' + optionList(marketerOptions(tasks, true, user), f.marketer, t("filter.allMarketers")) + "</select>" +
            '<select id="f-assignee" class="select" aria-label="' + esc(t("col.websiteAssignee")) + '">' + assigneeOptionsHtml(assignees, f.assignee) + "</select>" +
            '<select id="f-status" class="select" aria-label="' + esc(t("col.status")) + '">' + (isWeb ? websiteFilterOptions(tasks, f.status) : statusOptions(tasks, f.status, [{ value: "__active", label: t("filter.activeOnly") }, { value: "__dev", label: t("filter.underDev") }, { value: "__archived", label: t("filter.archivedWebsites") }], t("filter.allStatuses"))) + "</select>" +
            (isWeb ? '<div class="seg" role="group" aria-label="' + esc(t("common.market")) + '"><button type="button" class="seg-btn" data-market-filter="">' + esc(t("filter.allMarkets")) + '</button><button type="button" class="seg-btn" data-market-filter="MY">MY</button><button type="button" class="seg-btn" data-market-filter="SG">SG</button></div>' : "") +
            '<button type="button" class="btn btn-secondary btn-sm" id="f-adv" aria-expanded="' + (advancedOpen ? "true" : "false") + '" aria-controls="f-advanced">' + U.icon("sliders", "icon-sm") + "<span>" + esc(t("filter.advanced")) + '</span><span class="count-pill" id="f-adv-count"' + (advancedCount() ? "" : " hidden") + ">" + advancedCount() + "</span></button>" +
            '<button type="button" class="btn btn-ghost btn-sm" id="f-clear"' + (anyFilter() ? "" : " hidden") + ">" + esc(t("filter.clear")) + "</button>" +
          "</div>" +
          '<div class="advanced" id="f-advanced"' + (advancedOpen ? "" : " hidden") + '>' +
            '<label class="field"><span>' + esc(t("field.niche")) + '</span><select id="f-niche" class="select">' + optionList(niches, f.niche, t("filter.allNiches")) + "</select></label>" +
            '<label class="field"><span>' + esc(t("filter.domain")) + '</span><select id="f-domain" class="select">' + optionList(domains, f.domain, t("filter.allDomains")) + "</select></label>" +
            '<label class="field"><span>' + esc(t("filter.availability")) + '</span><select id="f-availability" class="select"><option value="">' + esc(t("filter.allRecords")) + '</option><option value="url">' + esc(t("filter.hasUrl")) + '</option><option value="both">' + esc(t("filter.bothMarkets")) + '</option><option value="missing">' + esc(t("health.noUrl")) + "</option></select></label>" +
            '<label class="field"><span>' + esc(t("filter.health")) + '</span><select id="f-health" class="select"><option value="">' + esc(t("filter.anyHealth")) + '</option><option value="secure">' + esc(t("filter.healthSecure")) + '</option><option value="pending">' + esc(t("health.pending")) + '</option><option value="failed">' + esc(t("filter.healthFailedOrRetry")) + '</option><option value="hero_missing">' + esc(t("filter.heroMissing")) + "</option></select></label>" +
            '<label class="field"><span>' + esc(t("filter.sort")) + '</span><select id="f-sort" class="select">' + (isWeb ? "" : '<option value="priority">' + esc(t("ws.sortPriority")) + "</option>") + '<option value="updated">' + esc(t("sort.updated")) + '</option><option value="created">' + esc(t("sort.created")) + '</option><option value="name">' + esc(t("sort.name")) + '</option><option value="status">' + esc(t("sort.status")) + "</option></select></label>" +
            (isWeb ? '<div class="adv-foot"><label class="switch-pill"><input type="checkbox" id="f-killed"' + (f.includeKilled ? " checked" : "") + "><span>" + esc(t("filter.showKilled")) + "</span></label></div>" : "") +
          "</div>" +
          '<div id="d-results" class="results"></div><nav class="pager" id="d-pager" aria-label="' + esc(t("common.pagination")) + '"></nav>' +
          '<div class="cmp-float-bar" id="cmp-float-bar" hidden></div>';

        refs = { count: root.querySelector("#d-count"), results: root.querySelector("#d-results"), pager: root.querySelector("#d-pager"), cmpBar: root.querySelector("#cmp-float-bar"), exports: root.querySelector("#d-exports") };
        curMode = null;
        root.querySelector("#f-sort").value = f.sort;
        root.querySelector("#f-availability").value = f.availability || "";
        root.querySelector("#f-health").value = f.health;
        bind();
        drawResults(true);
        drawCompareBar();
        if (queue) queue.resume();
      }
      /* New data can bring a new person: rebuild the list in place and keep the selection (never while it is open). */
      function refreshAssignees() {
        var sel = root.querySelector("#f-assignee");
        if (!sel || document.activeElement === sel) return;
        var html = assigneeOptionsHtml(assigneeOptions(FH.data.getTasks()), f.assignee);
        if (sel._html === html) return;
        sel._html = html; sel.innerHTML = html; sel.value = f.assignee || "";
      }
      /* 2.6.3: edit status, marketers or website assignees straight in the list; the row keeps its old value until ClickUp confirms. */
      function quickEditSave(anchor, taskId, key, values, opts) {
        var task = FH.data.getTaskById(taskId); if (!task) return;
        var spec = M.pickerSpec(task, key, opts) || { selected: [] };
        var a = (spec.selected || []).map(String).sort(), b = (values || []).map(String).sort();
        if (JSON.stringify(a) === JSON.stringify(b)) return;
        var value = M.pickerValue(task, key, values, opts);
        var before = U.statusKey(task.status), after = U.statusKey(key === "status" ? value : task.status);
        if (Boolean((key === "status" || key === "my_link" || key === "sg_link") && (before === "RUNNING" || after === "RUNNING")) && !window.confirm(t("ed.publicConfirm"))) return;
        var base = {}; base[key] = key === "marketerIds" ? (task.marketers || []).filter(function (m) { return m.confirmed !== false; }).map(function (m) { return m.key; }) : key === "website_assignee" ? (task.website_assignees || []).map(function (u) { return String(u.id); }) : key === "status" ? task.status : serverValueFor(task, key);
        var payload = { taskId: taskId, inline: true, baseValues: base, changes: {}, tzOffset: -new Date().getTimezoneOffset() };
        payload.changes[key] = value;
        if (Boolean((key === "status" || key === "my_link" || key === "sg_link") && (before === "RUNNING" || after === "RUNNING"))) payload.confirmPublic = true;
        anchor.classList.add("is-saving"); anchor.setAttribute("aria-busy", "true");
        FH.data.updateTask(payload).then(function (res) {
          anchor.classList.remove("is-saving"); anchor.removeAttribute("aria-busy");
          if (res && res.task) {
            if (FH.data.updateTaskDetailCache) FH.data.updateTaskDetailCache(res.task);
            var cached = FH.data.getTasks ? FH.data.getTasks() : [];
            for (var i2 = 0; i2 < cached.length; i2 += 1) if (cached[i2].id === res.task.id) { /* snapshot refresh below replaces the row */ break; }
          }
          if (res && res.partial) { U.toast(t("ed.partialMsg", { fields: (res.failed || []).map(function (f) { return f.field; }).join(", ") || "—" }), "warn"); }
          document.dispatchEvent(new CustomEvent("fh:task-written", { detail: { taskId: taskId, created: false, task: res && res.task } }));
          if (FH.data.checkVersion) FH.data.checkVersion();
        }).catch(function (err) {
          anchor.classList.remove("is-saving"); anchor.removeAttribute("aria-busy");
          anchor.classList.add("is-error"); setTimeout(function () { anchor.classList.remove("is-error"); }, 2500);
          U.toast(err && err.code === "CONFLICT" ? t("ed.conflictMsg") : (err && err.message) || U.errText(err) || t("ed.saveFailed"), "error");
          FH.data.loadSnapshot(true).catch(function () {});
        });
      }
      function serverValueFor(task, key) {
        if (key === "my_link" || key === "sg_link") { var mk = task.markets && task.markets[key === "my_link" ? "MY" : "SG"]; return mk ? mk.url || "" : ""; }
        var v = task[key]; return v === undefined ? null : v;
      }
      function titleForKind() { return isWeb ? t("page.websites") : t("page.tasks"); }
      /* A read-only administrator sees WHY editing is unavailable (reported by the server), not just missing buttons. */
      function explainReadOnly() {
        if (isWeb || noteHtml || !ctx.user || ctx.user.role !== "admin" || (FH.editor && FH.editor.canEdit(ctx.user))) return;
        FH.data.taskOptions().then(function (o) {
          if (!o || o.canWrite) return;
          noteHtml = '<div class="note tasks-write-note" id="tasks-write-note">' + U.icon("lock", "icon-sm") + "<span><strong>" + esc(t("writecfg.whyTitle")) + "</strong> " + esc(M.writeReason(o)) + M.writeHelpHtml(o) + "</span></div>";
          var bar = root.querySelector(".filterbar");
          if (bar && !root.querySelector("#tasks-write-note")) bar.insertAdjacentHTML("beforebegin", noteHtml);
        }).catch(function () {});
      }
      function drawControls() {
        root.querySelectorAll("[data-market-filter]").forEach(function (b) { var on = b.getAttribute("data-market-filter") === f.market; b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on)); });
        root.querySelectorAll("[data-view]").forEach(function (b) { var on = b.getAttribute("data-view") === f.view; b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on)); });
        if (refs.exports) refs.exports.hidden = f.view !== "compact";
        var advBtn = root.querySelector("#f-adv");
        if (advBtn) { var n = advancedCount(); var pill = root.querySelector("#f-adv-count"); if (pill) { pill.textContent = n ? String(n) : ""; pill.hidden = !n; } }
        var clear = root.querySelector("#f-clear"); if (clear) clear.hidden = !anyFilter();
      }
      function drawResults(rebuildShell) {
        if (!refs.results) return;
        var list = filtered(), visual = isWeb && f.view === "visual";
        var per = visual ? (Number(CFG.visualPageSize) || 6) : (f.view === "grid" ? 24 : (Number(FH.storage.read(FH.storage.KEYS.PAGE_SIZE)) || Number(CFG.pageSize) || 50));
        var pages = Math.max(1, Math.ceil(list.length / per));
        if (f.page > pages) f.page = pages;
        var start = (f.page - 1) * per, slice = list.slice(start, start + per);
        refs.count.textContent = list.length ? t("dir.resultsCount", { n: list.length }) : t("directory.none");
        refs.pager.innerHTML = pagerHtml(f.page, pages);

        var container = null;
        if (!list.length) {
          if (curMode !== "empty" || rebuildShell || !refs.results.querySelector(".empty")) {
            refs.results.innerHTML = M.empty("search", t("directory.empty"), anyFilter() ? t("directory.emptyCopy") : t("dir.emptyDefaultCopy"), '<button type="button" class="btn btn-secondary" data-clear>' + esc(t("filter.clear")) + "</button>");
          }
          curMode = "empty"; drawControls(); persist(); return;
        }
        if (curMode !== f.view || rebuildShell || !refs.results.firstElementChild) {
          if (curMode === "visual") destroyRowsNotReused([]);
          refs.results.innerHTML = f.view === "compact" ? '<div class="table-wrap"><table class="dir-table dir-fit' + (isWeb ? "" : " dir-tasks") + '">' + compactHeadHtml(isWeb) + "<tbody></tbody></table></div>" : (visual ? '<div class="vis-list"></div>' : '<div class="d-grid"></div>');
          curMode = f.view;
          container = f.view === "compact" ? refs.results.querySelector("tbody") : refs.results.firstElementChild;
        } else {
          container = f.view === "compact" ? refs.results.querySelector("tbody") : refs.results.firstElementChild;
        }
        var existing = Object.create(null);
        Array.prototype.slice.call(container.children).forEach(function (el) { var id = el.getAttribute("data-id"); if (id) existing[id] = el; });
        var desired = slice.map(function (task) {
          var m = P.defaultMarket(task, f.market || "MY"), sig = taskSig(task, f.view, f.market);
          var ex = existing[task.id];
          if (ex && ex._sig === sig) return ex;
          var html = visual ? visualRow(task, m) : (isWeb && f.view === "grid" ? gridCard(task, f.market) : rowHtml(task, f.market, isWeb));
          var tmp = document.createElement("tbody"); tmp.innerHTML = html;
          var node = tmp.firstElementChild; node._sig = sig; return node;
        });
        Object.keys(existing).forEach(function (id) {
          var el = existing[id];
          if (desired.indexOf(el) < 0) { if (el._fhItem && queue) queue.remove(el._fhItem); el.parentNode && el.parentNode.removeChild(el); }
        });
        var cursor = container.firstElementChild;
        desired.forEach(function (n) {
          if (n === cursor) { cursor = cursor.nextElementSibling; return; }
          container.insertBefore(n, cursor);
        });
        if (visual && queue) {
          desired.forEach(function (row) {
            if (row._fhItem) return;
            var task = FH.data.getTaskById(row.getAttribute("data-id")), iframe = row.querySelector("[data-vframe]"), rm = row.getAttribute("data-row-market");
            if (!task || !iframe) return;
            var mk = task.markets[rm] || task.markets.MY;
            var item = { iframe: iframe, overlay: row.querySelector("[data-voverlay]"), url: mk.secureUrl || "", market: mk };
            row._fhItem = item; queue.add([item]);
          });
        }
        drawControls(); persist();
      }
      function destroyRowsNotReused() { if (queue) { queue.destroy(); queue = P.createQueue(CFG.maxConcurrentPreviews || 2); } }
      var noteHtml = "";
      function clearAll() { var keepView = isWeb ? f.view : "compact"; f = Object.assign({}, defaults, { view: keepView }); renderFrame(); }

      function exportTable(kindOut) {
        var rows = [];
        filtered().forEach(function (task) {
          ["MY", "SG"].forEach(function (m) {
            var mk = task.markets[m]; if (!mk || !mk.available) return;
            rows.push({ task_id: task.id, product: task.name, clickup_status: task.status, market: m, url: mk.url || "", https_url: mk.secureUrl || "", domain: mk.domain || "", domain_state: mk.domain_state || "approved", website_status: mk.verify ? mk.verify.status : "", clickup_url: task.clickup_url || "" });
          });
        });
        var stamp = new Date().toISOString().slice(0, 10);
        if (kindOut === "json") U.downloadJSON("fliphub-websites-" + stamp + ".json", { exported_at: new Date().toISOString(), count: rows.length, links: rows });
        else {
          var cols = Object.keys(rows[0] || { task_id: 1 });
          var escCsv = function (v) { var s = v === null || v === undefined ? "" : String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
          var csv = "\ufeff" + [cols.join(",")].concat(rows.map(function (r) { return cols.map(function (c) { return escCsv(r[c]); }).join(","); })).join("\n");
          var blob = new Blob([csv], { type: "text/csv;charset=utf-8" }), a = document.createElement("a");
          a.href = URL.createObjectURL(blob); a.download = "fliphub-websites-" + stamp + ".csv";
          document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
        }
      }

      var onSearch = U.debounce(function (val) { f.q = val; f.page = 1; drawResults(); drawControls(); }, 180);
      function bind() {
        var q = root.querySelector("#f-q");
        q.addEventListener("input", function () { onSearch(q.value); });
        [["marketer", "#f-marketer"], ["status", "#f-status"], ["assignee", "#f-assignee"], ["niche", "#f-niche"], ["domain", "#f-domain"], ["availability", "#f-availability"], ["health", "#f-health"], ["sort", "#f-sort"]].forEach(function (pair) {
          var el = root.querySelector(pair[1]);
          if (el) el.onchange = function () {
            f[pair[0]] = el.value; f.page = 1;
            if (pair[0] === "status") { var kb = root.querySelector("#f-killed"); if (kb) kb.checked = Boolean(f.includeKilled); }
            drawControls(); drawResults();
          };
        });
        var killed = root.querySelector("#f-killed");
        if (killed) killed.onchange = function () {
          f.includeKilled = Boolean(killed.checked);
          f.page = 1; drawControls(); drawResults();
        };
      }
      FH._onCmpChange = function () { drawResults(); drawCompareBar(); };
      root.onclick = function (e) {
        var b;
        if ((b = e.target.closest("[data-market-filter]"))) { f.market = b.getAttribute("data-market-filter"); f.page = 1; drawControls(); drawResults(); return; }
        if ((b = e.target.closest("[data-view]"))) { if (!isWeb) return; f.view = b.getAttribute("data-view"); f.page = 1; drawResults(); return; }
        if (e.target.closest("#f-adv")) { advancedOpen = !advancedOpen; var adv = root.querySelector("#f-advanced"); adv.hidden = !advancedOpen; root.querySelector("#f-adv").setAttribute("aria-expanded", String(advancedOpen)); return; }
        if (e.target.closest("#new-task-btn")) { if (FH.editor) FH.editor.openCreate(); return; }
        if ((b = e.target.closest("[data-qe]"))) {
          e.preventDefault(); e.stopPropagation();
          var qtask = FH.data.getTaskById(b.getAttribute("data-id"));
          if (!qtask || !(FH.editor && FH.editor.canEditTask(ctx.user, qtask))) return;
          var qkey = b.getAttribute("data-qe");
          FH.data.taskOptions(false, qtask.id).then(function (opts) {
            if (!opts || !opts.canWrite) { U.toast(M.writeReason(opts), "warn"); return; }
            var spec = M.pickerSpec(qtask, qkey, opts); if (!spec) return;
            M.openPicker(b, Object.assign({}, spec, { onApply: function (values) { quickEditSave(b, qtask.id, qkey, values, opts); } }));
          }).catch(function (err) { U.toast(U.errText(err), "error"); });
          return;
        }
        if (e.target.closest("#f-clear") || e.target.closest("[data-clear]")) { clearAll(); return; }
        if ((b = e.target.closest("[data-tbl-export]"))) { exportTable(b.getAttribute("data-tbl-export")); return; }
        if ((b = e.target.closest("[data-copy-url]"))) {
          e.preventDefault();
          U.copyText(b.getAttribute("data-copy-url")).then(function (ok) { U.toast(ok ? t("common.copied") : t("common.copyFailed"), ok ? "ok" : "warn"); });
          return;
        }
        if ((b = e.target.closest("[data-cmp-pick]"))) { e.preventDefault(); cmpSel.toggle(b.getAttribute("data-cmp-pick")); drawResults(); drawCompareBar(); return; }
        if ((b = e.target.closest("[data-cmp-drop]"))) { cmpSel.remove(b.getAttribute("data-cmp-drop")); drawResults(); drawCompareBar(); return; }
        if (e.target.closest("#cmp-bar-clear")) { cmpSel.clear(); drawResults(); drawCompareBar(); return; }
        if ((b = e.target.closest("[data-more]"))) {
          e.preventDefault();
          var task = FH.data.getTaskById(b.getAttribute("data-more"));
          var rowEl = b.closest("[data-row-market]");
          if (task) U.showMenu(b, M.actionsMenu(task, rowEl ? rowEl.getAttribute("data-row-market") : P.defaultMarket(task, f.market), ctx.user));
          return;
        }
        if ((b = e.target.closest(".pg-btn[data-page]")) && !b.disabled) { var pg = Number(b.getAttribute("data-page")); if (isFinite(pg) && pg >= 1) { f.page = pg; drawResults(); window.scrollTo(0, 0); } return; }
        if ((b = e.target.closest("[data-vmarket]")) && !b.disabled) {
          var row = b.closest(".vis-row"), market = b.getAttribute("data-vmarket"), task = FH.data.getTaskById(row.getAttribute("data-id"));
          if (!task || !queue) return;
          if (row._fhItem) queue.remove(row._fhItem);
          var fresh = document.createElement("div"); fresh.innerHTML = visualRow(task, market); var nr = fresh.firstElementChild;
          row.parentNode.replaceChild(nr, row);
          var iframe = nr.querySelector("[data-vframe]");
          if (iframe) { var mk = task.markets[market]; nr._fhItem = { iframe: iframe, overlay: nr.querySelector("[data-voverlay]"), url: mk.secureUrl || "", market: mk }; queue.add([nr._fhItem]); }
          return;
        }
      };
      waitForData(root, ctx, titleForKind(), renderFrame);
      explainReadOnly();
      return {
        onData: function (evt) { if (evt.type === "data" && refs.results) { refreshAssignees(); if (!root.querySelector("#f-q:focus")) { drawResults(); drawCompareBar(); } } },
        onShow: function (params, info) {
          if (params && params.toString && params.toString()) {
            var next = Object.assign({}, defaults);
            FILTER_KEYS.forEach(function (k) { if (params.has(k)) next[k] = params.get(k) || ""; });
            if (params.get("images") === "1" && !next.health) next.health = "hero_missing";
            if (next.status === "__archived") next.status = isWeb ? "KILL" : "";
            else if (isWeb && ["__dev", "__live", "__active", "COMPLETE"].indexOf(U.statusKey(next.status)) >= 0) next.status = "";
            next.includeKilled = next.includeKilled === true || next.includeKilled === "1" || next.includeKilled === "true";
            next.page = Math.max(1, Number(next.page) || 1);
            next.view = isWeb ? (["grid", "visual", "compact"].indexOf(next.view) >= 0 ? next.view : defaults.view) : "compact";
            f = next; renderFrame(); return;
          }
          if (info && info.dataDirty && refs.results) drawResults();
          drawCompareBar();
        },
        onLang: function () { if (refs.results) { curMode = null; renderFrame(); } },
        refresh: function () { if (refs.results) { f.page = 1; drawResults(); } },
        onHide: function () { if (queue) queue.pause(); onSearch.cancel(); },
        destroy: function () { if (queue) queue.destroy(); onSearch.cancel(); }
      };
    };
  }

  /* ---------------- internal homepage gallery ---------------- */
  function mountGallery(root, ctx) {
    var defaults = { q: "", market: "", marketer: "", status: "RUNNING", sort: "updated" };
    var savedG = FH.storage.uiRead("filters.gallery", {}) || {};
    var f = Object.assign({}, defaults, savedG._v === FILTER_VERSION ? savedG : {});
    ["q", "market", "marketer", "status"].forEach(function (k) { if (ctx.params && ctx.params.has(k)) f[k] = ctx.params.get(k); });
    var shown = Number(CFG.galleryBatch) || 24, refs = {};
    function persist() { FH.storage.uiWrite("filters.gallery", Object.assign({ _v: FILTER_VERSION }, f)); var q = filterQuery(f, defaults); ctx.replaceQuery(q); }
    function list() {
      return sortTasks(FH.data.getTasks().filter(function (task) {
        return matches(task, { q: f.q, status: f.status, marketer: f.marketer, market: f.market }, ctx.user, "websites");
      }), "updated");
    }
    function card(task) {
      var m = f.market && task.markets[f.market].available ? f.market : P.defaultMarket(task, "MY"), mk = task.markets[m];
      var canPreview = mk.available && task.statusKey !== "KILL";
      return '<article class="g-card" data-id="' + esc(task.id) + '"><a class="g-media" href="' + esc(M.taskHref(task.id, m)) + '" aria-label="' + esc(task.name + " · Task Details") + '">' + P.heroHtml(task, m, { showAltLabel: false }) + "</a>" +
        '<div class="g-body"><div class="g-title-row"><a class="g-title" href="' + esc(M.taskHref(task.id, m)) + '">' + esc(task.name) + "</a></div>" +
        '<div class="g-meta t-meta"><span class="truncate">' + esc(M.marketerNames(task)) + '</span>' + M.marketPills(task) + "</div>" +
        '<div class="g-foot"><a class="btn btn-xs btn-secondary" href="' + esc(M.taskHref(task.id, m)) + '">' + esc(t("common.details")) + "</a>" + (canPreview ? '<a class="btn btn-xs btn-primary" href="' + esc(M.previewHref(task.id, m)) + '">' + esc(t("nav.preview")) + "</a>" : "") + (P.externalUrl(mk) ? '<a class="icon-btn" href="' + esc(P.externalUrl(mk)) + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("product.openWebsite")) + '" aria-label="' + esc(t("product.openWebsite")) + '">' + U.icon("external", "icon-sm") + "</a>" : "") + "</div></div></article>";
    }
    function render() {
      var tasks = FH.data.getTasks(), mOpts = marketerOptions(tasks, false, ctx.user);
      root.innerHTML = '<div class="page-head"><div class="page-title-block"><h2 class="page-title">' + esc(t("gallery.title")) + '</h2><span class="result-count" id="g-count"></span></div><div class="page-actions"><a class="btn btn-secondary" href="dashboard.html">' + U.icon("home", "icon-sm") + "<span>" + esc(t("page.dashboard")) + '</span></a><a class="btn btn-primary" href="websites.html">' + U.icon("globe", "icon-sm") + "<span>" + esc(t("page.websites")) + "</span></a></div></div>" +
        '<div class="filterbar" role="search"><label class="search"><span class="sr-only">' + esc(t("filter.search")) + "</span>" + U.icon("search", "icon-sm") + '<input type="search" id="g-q" value="' + esc(f.q) + '" placeholder="' + esc(t("filter.searchPlaceholder")) + '" autocomplete="off"></label>' +
        '<div class="seg" role="group" aria-label="' + esc(t("common.market")) + '"><button type="button" class="seg-btn" data-gmarket="MY">MY</button><button type="button" class="seg-btn" data-gmarket="SG">SG</button></div>' +
        (mOpts.length > 1 ? '<select id="g-marketer" class="select" aria-label="' + esc(t("col.marketer")) + '">' + optionList(mOpts, f.marketer, t("filter.allMarketers")) + "</select>" : "") +
        '<select id="g-status" class="select" aria-label="' + esc(t("col.status")) + '">' + websiteFilterOptions(tasks, f.status) + "</select></div>" +
        '<div id="g-results"></div><div class="more-row" id="g-more"></div>';
      refs = { count: root.querySelector("#g-count"), results: root.querySelector("#g-results"), more: root.querySelector("#g-more") };
      var q = root.querySelector("#g-q");
      q.oninput = U.debounce(function () { f.q = q.value; shown = Number(CFG.galleryBatch) || 24; draw(); }, 160);
      var mSel = root.querySelector("#g-marketer"); if (mSel) mSel.onchange = function () { f.marketer = mSel.value; shown = Number(CFG.galleryBatch) || 24; draw(); };
      root.querySelector("#g-status").onchange = function (e) { f.status = e.target.value; shown = Number(CFG.galleryBatch) || 24; draw(); };
      draw();
    }
    function draw() {
      root.querySelectorAll("[data-gmarket]").forEach(function (b) { var on = b.getAttribute("data-gmarket") === f.market; b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on)); });
      var items = list(), visible = items.slice(0, shown);
      refs.count.textContent = t("gallery.count", { n: items.length });
      refs.results.innerHTML = items.length ? '<div class="g-grid">' + visible.map(card).join("") + "</div>" : M.empty("globe", t("gallery.empty"), t("gallery.emptyCopy"));
      refs.more.innerHTML = items.length > shown ? '<button type="button" class="btn btn-secondary" id="g-more-btn">' + esc(t("gallery.showMore", { shown: visible.length, total: items.length })) + "</button>" : "";
      persist();
    }
    root.addEventListener("click", function (e) {
      var b;
      if ((b = e.target.closest("[data-gmarket]"))) { var val = b.getAttribute("data-gmarket"); f.market = f.market === val ? "" : val; FH.storage.write(FH.storage.KEYS.MARKET, f.market || "MY"); draw(); return; }
      if (e.target.closest("#g-more-btn")) { shown += Number(CFG.galleryBatch) || 24; draw(); }
    });
    waitForData(root, ctx, t("gallery.title"), render);
    return {
      onData: function (evt) { if (evt.type === "data" && refs.results) draw(); },
      onShow: function (params, info) { if (refs.results) { persist(); if (info && info.dataDirty) draw(); } },
      onLang: function () { if (refs.results) render(); },
      destroy: function () {}
    };
  }

  /* ---------------- 2.4.2 simplified Overview homepage ---------------- */
  function mountDashboard(root, ctx) {
    function metric(label, value, foot, href, cls, iconName) {
      return '<a class="metric dash-metric ' + (cls || "") + '" href="' + esc(href) + '"><span class="dash-m-ico">' + U.icon(iconName || "globe", "icon-sm") + '</span><span class="metric-label">' + esc(label) + '</span><span class="metric-value">' + esc(value) + '</span>' + (foot ? '<span class="metric-foot t-meta">' + esc(foot) + "</span>" : "") + "</a>";
    }
    function render() {
      var all = FH.data.getTasks(), meta = FH.data.getState().meta || {}, E = FH.eligibility, al = aliases();
      var running = all.filter(function (t) { return E.classify(t.status) === "running"; });
      var built = all.filter(function (t) { return E.isBuilt(t) && M.links(t); });
      var dev = all.filter(function (t) { return E.classify(t.status) === "unbuilt"; });

      // Canonical 4 marketers
      var mMap = { helmi: { key: "helmi", name: "Helmi", list: [] }, qisaidi: { key: "qisaidi", name: "Qi Saidi", list: [] }, zulalif: { key: "zulalif", name: "Zul Alif", list: [] }, akhmal: { key: "akhmal", name: "Akhmal", list: [] } };
      all.forEach(function (t) { (t.marketers || []).forEach(function (m) { if (mMap[m.key]) mMap[m.key].list.push(t); }); });

      // Canonical 5 Website Team members (deduplicated)
      var webMap = Object.create(null);
      (E.WEBSITE_TEAM_CANONICAL || []).forEach(function (w) { webMap["t:" + w.key] = { key: "t:" + w.key, name: w.name, tasks: [], seen: Object.create(null) }; });
      all.forEach(function (t) {
        M.websitePeople(t).forEach(function (p) {
          if (p.group !== "website_team" || !webMap[p.key]) return;
          if (!webMap[p.key].seen[t.id]) { webMap[p.key].seen[t.id] = 1; webMap[p.key].tasks.push(t); }
        });
      });
      var webList = Object.keys(webMap).map(function (k) { return webMap[k]; });

      var recentUpdated = sortTasks(built, "updated").slice(0, 6);
      var recentLaunched = running.filter(function (t) { return M.links(t); }).slice().sort(function (a, b) { return (Date.parse(b.date_created || 0) || 0) - (Date.parse(a.date_created || 0) || 0); }).slice(0, 6);

      function stripHtml(list) {
        if (!list.length) return '<p class="panel-empty">' + esc(t("common.noData")) + "</p>";
        return '<div class="recent-strip">' + list.map(function (t2) {
          var bm = E.bestHeroMarket(t2, "MY").m;
          return '<a class="recent-item" href="' + esc(M.taskHref(t2.id, bm)) + '">' + P.heroThumbHtml(t2, bm) + '<span class="min-w-0"><strong class="truncate">' + esc(t2.name) + '</strong><span class="t-meta truncate">' + esc(M.marketerNames(t2)) + " · " + esc(M.updated(t2)) + '</span></span>' + M.status(t2) + "</a>";
        }).join("") + "</div>";
      }

      root.innerHTML =
        '<div class="page-head dash-head">' +
          '<div class="page-title-block"><h2 class="page-title">' + esc(t("page.dashboard")) + '</h2>' + (meta.syncedAt ? '<span class="result-count">' + esc(t("sync.updatedAgo", { time: U.relativeTime(meta.syncedAt) })) + "</span>" : "") + "</div>" +
          '<form class="ov-search-form" id="ov-search-form" role="search"><label class="search"><span class="sr-only">' + esc(t("filter.search")) + "</span>" + U.icon("search", "icon-sm") + '<input type="search" id="ov-search" placeholder="' + esc(t("ov.searchPh")) + '" autocomplete="off"></label><a class="btn btn-primary btn-sm" href="websites.html">' + U.icon("globe", "icon-sm") + "<span>" + esc(t("page.websites")) + "</span></a></form>" +
        "</div>" +

        '<section class="dash-sec"><div class="metric-grid dash-metrics">' +
          metric(t("ov.running"), running.length, "RUNNING", "websites.html?status=RUNNING", "is-ok", "checkCircle") +
          metric(t("ov.built"), built.length, t("ov.builtFoot"), "websites.html?availability=url", "", "globe") +
          metric(t("ov.dev"), dev.length, t("ov.devFoot"), "tasks.html?status=__dev", "", "wrench") +
          metric(t("ov.team"), webList.length, t("ov.teamFoot"), "team.html", "", "users") +
        "</div></section>" +
        (ctx.user.role === "admin" ? '<section class="dash-sec" id="ov-hero">' + (coverage ? M.coverageHtml(coverage, false) : "") + "</section>" : "") +

        '<div class="split dash-sec">' +
          '<section class="panel dash-panel"><div class="panel-head"><h3>' + esc(t("ov.recentUpdated")) + '</h3><a class="link" href="websites.html">' + esc(t("common.viewAll")) + '</a></div><div class="panel-body">' + stripHtml(recentUpdated) + "</div></section>" +
          '<section class="panel dash-panel"><div class="panel-head"><h3>' + esc(t("ov.recentLaunched")) + '</h3><a class="link" href="websites.html?status=RUNNING">' + esc(t("common.viewAll")) + '</a></div><div class="panel-body">' + stripHtml(recentLaunched) + "</div></section>" +
        "</div>" +

        '<section class="dash-sec"><div class="dash-sec-head"><h3 class="dash-h">' + esc(t("dash2.marketerPort")) + '</h3><a class="link" href="team.html">' + esc(t("common.viewAll")) + '</a></div><div class="mkt-grid">' +
          ["helmi", "qisaidi", "zulalif", "akhmal"].map(function (key) {
            var m = mMap[key];
            var mRun = m.list.filter(function (t) { return t.statusKey === "RUNNING"; }).length, mBuilt = m.list.filter(function (t) { return E.isBuilt(t); }).length;
            var thumbs = m.list.filter(function (t) { return E.isBuilt(t); }).map(function (t) { var bm = E.bestHeroMarket(t, "MY"); return t.markets[bm.m].hero.state === "available" ? { t: t, m: bm.m } : null; }).filter(Boolean).slice(0, 4);
            return '<a class="panel mkt-card" href="' + esc("websites.html?marketer=" + encodeURIComponent(m.key)) + '"><div class="mkt-top"><span class="avatar">' + esc(U.initials(m.name)) + '</span><div class="min-w-0"><strong>' + esc(m.name) + '</strong><span class="t-meta block">' + esc(t("dash2.mktLine", { active: mBuilt, run: mRun })) + '</span></div></div><div class="mkt-thumbs">' +
              (thumbs.length ? thumbs.map(function (x) { return P.heroThumbHtml(x.t, x.m); }).join("") : '<span class="t-meta">' + esc(t("common.noData")) + "</span>") + "</div></a>";
          }).join("") + "</div></section>" +

        '<section class="dash-sec"><div class="dash-sec-head"><h3 class="dash-h">' + esc(t("dash2.teamLoad")) + '</h3><a class="link" href="team.html">' + esc(t("common.viewAll")) + '</a></div><div class="panel dash-panel"><div class="team-bars">' +
          webList.map(function (w) {
            var r = w.tasks.filter(function (t) { return t.statusKey === "RUNNING"; }).length, act = w.tasks.filter(function (t) { return E.isBuilt(t); }).length;
            return '<a class="team-bar-card" href="' + esc("websites.html?assignee=" + encodeURIComponent(w.key)) + '"><strong>' + esc(w.name) + '</strong><span class="t-meta">' + esc(t("dash2.mktLine", { active: act, run: r })) + "</span></a>";
          }).join("") +
        "</div></div></section>";

      var form = root.querySelector("#ov-search-form");
      if (form) form.onsubmit = function (e) {
        e.preventDefault();
        var q = (root.querySelector("#ov-search").value || "").trim();
        ctx.navigate(U.buildUrl("websites.html", q ? { q: q } : {}));
      };
      void al;
    }
    var coverage = null, coverageAt = 0;
    function loadCoverage() {
      if (ctx.user.role !== "admin" || Date.now() - coverageAt < 60000) return;
      coverageAt = Date.now();
      FH.data.admin.heroCoverage().then(function (c) { coverage = c; var el = root.querySelector("#ov-hero"); if (el) el.innerHTML = M.coverageHtml(c, false); }).catch(function () {});
    }
    waitForData(root, ctx, t("page.dashboard"), render);
    loadCoverage();
    return { onData: function (evt) { if (evt.type === "data" || evt.type === "meta") { render(); loadCoverage(); } }, onShow: loadCoverage, onLang: render, destroy: function () {} };
  }

  /* ---------------- task details (2.5.0 structured workspace + intentional in-page edit mode) ---------------- */
  function mountTaskDetails(root, ctx, inst) {
    var mod = inst || {}, inModal = Boolean(mod.modal);
    var id = U.cleanId(ctx.params.get("id") || "");
    var st = {
      task: FH.data.getTaskById(id), detail: FH.data.peekDetail ? FH.data.peekDetail(id) : null, activity: [], market: "", error: null, showAll: false,
      editing: false, options: null, draft: null, initial: null, saving: false,
      bases: Object.create(null), conf: Object.create(null), composing: false, closeOnSave: null, watch: null, live: { state: "checking", lastOk: 0 }, gone: false,
      saveMsg: null, fieldErrors: {}, conflicts: null, retryOnlyFields: null,
      inlineKey: null, inlineValue: null, inlineOriginal: null, inlineSaving: {}, inlineStatuses: Object.create(null), inlineStatus: null, inlineError: null, addFieldOpen: false, autoTimers: Object.create(null), autoQueued: Object.create(null), reloadPending: false, savedTimers: Object.create(null), alive: true, saveSeq: Object.create(null), unsavedPrompt: null, comments: null, commentsOpen: false, commentsLoading: false, commentDraft: "", commentSaving: false, commentError: null
    };
    var E = FH.eligibility;
    var wantEdit = false;                               // 2.6.6: the bulk edit mode was removed; fields edit in place

    function hasValue(v) {
      if (v === false || v === 0) return true;
      if (v === null || v === undefined) return false;
      if (Array.isArray(v)) return v.length > 0;
      return String(v).trim() !== "";
    }
    function checkboxHtml(v) {
      if (v === true) return '<span class="check is-on">' + U.icon("check", "icon-xs") + esc(t("common.yes")) + "</span>";
      if (v === false) return '<span class="check">' + esc(t("common.no")) + "</span>";
      return '<span class="t-muted">' + esc(t("common.notSet")) + "</span>";
    }
    function inlineRich(escaped) {
      var re = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<)]+)|(\*\*[^*]+\*\*)/g, out = "", last = 0, m;
      while ((m = re.exec(escaped))) {
        out += escaped.slice(last, m.index);
        if (m[1] && m[2]) out += '<a class="link" href="' + m[2] + '" target="_blank" rel="noopener noreferrer">' + m[1] + "</a>";
        else if (m[3]) out += '<a class="link break" href="' + m[3] + '" target="_blank" rel="noopener noreferrer">' + m[3] + "</a>";
        else if (m[4]) out += "<strong>" + m[4].slice(2, -2) + "</strong>";
        last = re.lastIndex;
      }
      return out + escaped.slice(last);
    }
    function richBody(raw) {
      var text = String(raw || "").replace(/\r\n?/g, "\n").trim();
      if (!text) return "";
      var blocks = text.split(/\n{2,}/), html = "";
      blocks.forEach(function (block) {
        var lines = block.split("\n");
        var nonEmpty = lines.filter(function (l) { return l.trim(); });
        if (!nonEmpty.length) return;
        var ul = nonEmpty.every(function (l) { return /^\s*[-*+]\s+/.test(l); });
        var ol = nonEmpty.every(function (l) { return /^\s*\d+[.)]\s+/.test(l); });
        if (ul || ol) {
          html += "<" + (ul ? "ul" : "ol") + ' class="rich-list">' + nonEmpty.map(function (l) { return "<li>" + inlineRich(U.escapeHtml(l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ""))) + "</li>"; }).join("") + "</" + (ul ? "ul" : "ol") + ">";
        } else {
          html += "<p>" + nonEmpty.map(function (l) { return inlineRich(U.escapeHtml(l)); }).join("<br>") + "</p>";
        }
      });
      return html;
    }
    function richBlock(raw) {
      if (!hasValue(raw)) return "";
      var text = String(raw).replace(/\r\n?/g, "\n").trim();
      if (text.length <= 700) return '<div class="rich-text">' + richBody(text) + "</div>";
      var cut = text.slice(0, 280).replace(/\s+\S*$/, "");
      return '<div class="rich-preview">' + richBody(cut) + '…</div><details class="rich-details"><summary>' + esc(t("td.showFull")) + "</summary><div class=\"rich-text\">" + richBody(text) + "</div></details>";
    }
    function canInline(key) {
      return Boolean(!st.gone && st.options && st.options.canWrite && (st.detail || st.task || {}).can_edit_task !== false && st.options.writableFields && st.options.writableFields.indexOf(key) >= 0 && !st.editing);
    }
    function isPeople(key) { var f = st.options && st.options.fields && st.options.fields[key]; return key === "website_assignee" || Boolean(f && f.type === "users"); }
    function personIds(value) { return (Array.isArray(value) ? value : []).map(function (u) { return String(u && typeof u === "object" ? u.id : u); }).filter(Boolean); }
    function serverValue(task, key) {
      if (key === "marketerIds") return (task.marketers || []).filter(function (m) { return m.confirmed !== false; }).map(function (m) { return m.key; });
      if (key === "website_assignee") return personIds(task.website_assignees);
      if (key === "my_link" || key === "sg_link") { var mk = task.markets && task.markets[key === "my_link" ? "MY" : "SG"]; return mk ? mk.url || "" : ""; }
      if (isPeople(key)) return personIds(task[key]);
      var v = task[key];
      return v === undefined ? null : v;
    }
    /* Comparable form of a field value, so an ID and its label, a date and its day or a list in another order are not "changes". */
    function canon(key, v) {
      if (v && typeof v === "object" && !Array.isArray(v)) v = v.url || v.text || v.id || "";
      var def = fieldDef(key), named = function (x) { x = String(x && typeof x === "object" ? x.id : x); var o = ((def && def.options) || []).filter(function (y) { return String(y.id) === x; })[0]; return String(o ? o.name : x).trim().toLowerCase(); };
      if (key === "marketerIds") { var list = (st.options && st.options.marketers) || []; return (v || []).map(function (x) { var m = list.filter(function (y) { return y.key === String(x) || (y.ids || []).map(String).indexOf(String(x)) >= 0; })[0]; return m ? m.key : String(x); }).filter(function (x, i, a) { return a.indexOf(x) === i; }).sort().join(","); }
      if (inlineMode(key) === "toggle") return v === true || v === "true" ? "1" : "0";
      if (v === null || v === undefined || v === "") return "";
      if (Array.isArray(v)) return v.map(named).sort().join(",");
      if (key === "status") return U.statusKey(v);
      if (inlineDateKey(key)) { var dt = new Date(typeof v === "number" || !/^\d+$/.test(String(v)) ? v : Number(v)); return isNaN(dt) ? String(v) : dt.getFullYear() + "-" + dt.getMonth() + "-" + dt.getDate(); }
      if (inlineNumberKey(key)) return String(Number(v));
      if (/_link$/.test(key)) return String(v).trim().replace(/\/+$/, "").toLowerCase();
      return inlineMode(key) === "picker" ? named(v) : String(v).replace(/\r\n/g, "\n").trim();
    }
    function sameValue(key, a, b) { return canon(key, a) === canon(key, b); }
    function showValue(key, v) {
      if (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length)) return "—";
      if (key === "priority") return t("prio." + FH.status.priorityOf({ priority: v }));
      if (inlineMode(key) === "toggle") return v === true ? "✓" : "—";
      if (inlineDateKey(key)) return U.formatDate(typeof v === "number" ? new Date(v).toISOString() : v);
      var def = fieldDef(key), o = st.options || {}, people = (o.websiteUsers || []).map(function (u) { return [String(u.id), u.name]; }), opts = ((def && def.options) || []).map(function (x) { return [String(x.id), x.name]; });
      (o.marketers || []).forEach(function (m) { people.push([m.key, m.name]); (m.ids || []).forEach(function (i) { people.push([String(i), m.name]); }); });
      return [].concat(v).map(function (x) { x = String(x && typeof x === "object" ? x.name || x.id : x); var hit = people.concat(opts).filter(function (p) { return p[0] === x; })[0]; return hit ? hit[1] : x; }).filter(function (x, i, a) { return a.indexOf(x) === i; }).join(", ");
    }
    function baseFor(task, keys) { var base = {}; keys.forEach(function (k) { base[k] = serverValue(task, k); }); return base; }
    function peopleChecks(key, selected, attr) {
      var users = ((st.options && st.options.websiteUsers) || []).slice(), task = st.detail || st.task || {};
      (key === "website_assignee" ? task.website_assignees || [] : Array.isArray(task[key]) ? task[key] : []).forEach(function (u) { if (u && u.id && !users.some(function (x) { return String(x.id) === String(u.id); })) users.unshift({ id: u.id, name: u.name || u.username || String(u.id) }); });
      return '<div class="ed-checks ed-people">' + (users.length ? users.map(function (u) {
        return '<label class="ed-check"><input type="checkbox" ' + attr + '="' + esc(key) + '" value="' + esc(u.id) + '"' + (selected.indexOf(String(u.id)) >= 0 ? " checked" : "") + '><span>' + esc(FH.people ? FH.people.formatName(u.name) : u.name) + "</span></label>";
      }).join("") : '<span class="t-muted">' + esc(t("common.noData")) + "</span>") + "</div>";
    }
    function inlineValueFor(task, key) {
      if (key === "marketerIds") return (task.marketers || []).filter(function (m) { return m.confirmed !== false; }).map(function (m) { return m.key; });
      if (isPeople(key)) return serverValue(task, key);
      var field = st.options && st.options.fields && st.options.fields[key];
      if (key === "html_order_form" || key === "pixel_order_form" || key === "request_sample" || (field && field.type === "checkbox")) return task[key] === true;
      if (key === "my_link") return task.markets && task.markets.MY ? (task.markets.MY.url || "") : "";
      if (key === "sg_link") return task.markets && task.markets.SG ? (task.markets.SG.url || "") : "";
      if (key === "start_date" || key === "due_date") return FH.editor && FH.editor.dateInput ? FH.editor.dateInput(task[key]) : (task[key] ? String(task[key]).slice(0, 10) : "");
      if (key === "tags") return (task.tags || []).join(", ");
      var v = task[key];
      return v === null || v === undefined ? "" : (Array.isArray(v) ? v : String(v));
    }
    /* ---- 2.6.3 inline field editing: click the value itself; no separate Edit Mode is needed ---- */
    function fieldDef(key) { return (st.options && st.options.fields && st.options.fields[key]) || null; }
    function inlineMode(key) {
      var def = fieldDef(key), type = def ? String(def.type || "").toLowerCase() : "";
      if (key === "status" || key === "priority" || key === "marketerIds" || key === "website_assignee" || key === "tags") return "picker";
      if (type === "users" || type === "drop_down" || type === "select" || type === "labels") return "picker";
      if (type === "checkbox" || key === "html_order_form" || key === "pixel_order_form" || key === "request_sample") return "toggle";
      if (type === "long_text" || type === "textarea" || key === "description" || key === "remarks" || key === "content_brief") return "area";
      return "text";
    }
    function inlineBusy(key) { return queueState(key) === "saving" || Boolean(st.inlineSaving && st.inlineSaving[key]); }
    function inlineDateKey(key) { var d = fieldDef(key), ty = d ? String(d.type || "").toLowerCase() : ""; return ty === "date" || key === "start_date" || key === "due_date"; }
    function inlineNumberKey(key) { var d = fieldDef(key), ty = d ? String(d.type || "").toLowerCase() : ""; return ty === "number" || ty === "currency" || key === "total_variants"; }
    function inlineControlHtml(key, val) {
      var def = fieldDef(key), type = def ? String(def.type || "").toLowerCase() : "";
      var common = ' id="fh-inline-input" data-inline-input="' + esc(key) + '" aria-label="' + esc((def && def.name) || t("field." + key) || key) + '"';
      if (inlineMode(key) === "area") return '<textarea class="textarea td-inline-area"' + common + ' rows="' + (key === "description" || key === "remarks" ? 6 : 4) + '" maxlength="' + (key === "remarks" ? 4000 : key === "content_brief" ? 1500 : 6000) + '">' + esc(val === null || val === undefined ? "" : String(val)) + "</textarea>";
      if (inlineNumberKey(key)) return '<input class="input" type="number" step="' + (type === "currency" ? "0.01" : "any") + '"' + common + ' value="' + esc(val === 0 || val ? String(val) : "") + '">';
      if (inlineDateKey(key)) return '<input class="input" type="date"' + common + ' value="' + esc(val || "") + '">';
      var itype = (type === "url" || /_link$/.test(key)) ? "url" : type === "email" ? "email" : type === "phone" ? "tel" : "text";
      return '<input class="input" type="' + itype + '"' + common + (itype === "url" ? ' inputmode="url" placeholder="https://…"' : "") + ' maxlength="' + (key === "name" ? 240 : key === "sku" ? 120 : 2000) + '" value="' + esc(val === 0 || val ? String(val) : "") + '">';
    }
    function statusOfKey(key) { return (st.inlineStatuses && st.inlineStatuses[key]) || null; }
    function setKeyStatus(key, obj) {
      if (!st.inlineStatuses) st.inlineStatuses = Object.create(null);
      if (obj) st.inlineStatuses[key] = obj; else delete st.inlineStatuses[key];
      st.inlineStatus = obj || null;
    }
    function hasInlineDraft() {
      if (!st.inlineKey || inlineMode(st.inlineKey) === "picker") return false;
      return JSON.stringify(readInlineValue(st.inlineKey)) !== JSON.stringify(st.inlineOriginal);
    }
    function inlineFeedbackHtml(key) {
      var f = statusOfKey(key);
      if (!f) return "";
      if (st.conf[key]) return '<div class="td-field-conflict" role="alert" data-conflict="' + esc(key) + '"><strong>' + esc(t("conf.title")) + "</strong><dl><dt>" + esc(t("conf.remote")) + '</dt><dd data-conf-remote>' + esc(showValue(key, st.conf[key].remote)) + "</dd><dt>" + esc(t("conf.mine")) + '</dt><dd data-conf-mine>' + esc(showValue(key, st.conf[key].mine)) + '</dd></dl><div class="row-xs row-wrap"><button type="button" class="btn btn-xs btn-secondary" data-inline-reload="' + esc(key) + '">' + esc(t("conf.useRemote")) + '</button><button type="button" class="btn btn-xs btn-primary" data-conf-keep="' + esc(key) + '">' + esc(t("conf.keepMine")) + "</button></div></div>";
      if (f.state === "saving") return '<span class="td-inline-fb is-saving" role="status">' + esc(t("inline.saving")) + "</span>";
      if (f.state === "saved") return '<span class="td-inline-fb is-saved" role="status">' + U.icon("checkCircle", "icon-xs") + esc(t("inline.saved")) + "</span>";
      if (f.state === "retry") return '<span class="td-inline-fb">' + U.icon("alert", "icon-xs") + esc(t("inline.failed")) + "</span>" + (f.message ? '<span class="td-inline-fb-msg">' + esc(f.message) + "</span>" : "") + '<button type="button" class="btn btn-xs btn-secondary" data-inline-retry="' + esc(key) + '"' + (inlineBusy(key) ? " disabled" : "") + ">" + esc(t("common.retry")) + "</button>";
      return '<span class="td-inline-fb">' + U.icon("alert", "icon-xs") + esc(t("inline.failed")) + "</span>" + (f.message ? '<span class="td-inline-fb-msg">' + esc(f.message) + "</span>" : "") + (f.reload ? '<button type="button" class="btn btn-xs btn-secondary" data-inline-reload="' + esc(key) + '">' + esc(t("inline.reload")) + "</button>" : '<button type="button" class="btn btn-xs btn-secondary" data-inline-retry="' + esc(key) + '"' + (inlineBusy(key) ? " disabled" : "") + ">" + esc(t("common.retry")) + "</button>");
    }
    /* 2.6.6 §7: ordinary field editing saves automatically. No Save / Cancel controls are shown; only
       subtle state feedback ("Saving…", "Saved", "Could not save — Retry") next to the field. */
    function inlineActionsHtml(key) {
      var area = inlineMode(key) === "area";
      var hint = area ? t("inline.autoHintArea") : t("inline.autoHint");
      return '<div class="td-inline-actions is-auto"><span class="t-meta">' + esc(hint) + "</span>" + inlineFeedbackHtml(key) + "</div>";
    }
    var AUTO_DELAY = { picker: 0, toggle: 0, area: 800, text: 700 };
    function FDEBOUNCE(mode) { return AUTO_DELAY[mode] === undefined ? 900 : AUTO_DELAY[mode]; }
    function autoDelay(key) { return FDEBOUNCE(inlineMode(key)); }
    /* 2.6.6 audit §4: the task interface does NOT keep a second, untested autosave implementation. Every field write
       is coordinated by FH.fields.createSaveQueue — the module covered by tests/v265.test.mjs — so request sequencing,
       pending-draft protection against background sync, exact-intent retry and conflict handling are the tested
       behaviour. This wrapper only translates queue state into the existing field feedback markup. */
    function saveQueue() {
      if (st.queue || !(FH.fields && FH.fields.createSaveQueue)) return st.queue;
      st.writeOpts = Object.create(null);
      st.queue = FH.fields.createSaveQueue({
        payload: function (key, value, base) {
          var b = base && typeof base === "object" && Object.prototype.hasOwnProperty.call(base, key) ? base : {};
          /* The baseline is the value the person started from. A background read may already have brought a newer one. */
          if (Object.prototype.hasOwnProperty.call(st.bases, key)) { b = {}; b[key] = st.bases[key]; }
          if (!Object.prototype.hasOwnProperty.call(b, key)) b[key] = serverValue(st.detail || st.task || {}, key);
          return { key: key, value: value, base: b, opts: st.writeOpts[key] || {} };
        },
        send: function (payload) { return sendFieldWrite(payload.key, payload.value, payload.opts || {}, payload.base); },
        onTask: function (task) { applyServerTask(task); }
      });
      return st.queue;
    }
    function queueState(key) { var q = saveQueue(); return q ? q.state(key) : "idle"; }
    /* The confirmed remote value for a field; refused while that field has an unsent draft (background sync safe). */
    function noteServerValue(key) {
      var q = saveQueue();
      if (!q) return true;
      return q.setServer(key, serverValue(st.detail || st.task || {}, key));
    }
    function startBase(key) { if (!Object.prototype.hasOwnProperty.call(st.bases, key)) st.bases[key] = serverValue(st.detail || st.task || {}, key); }
    function scheduleAutoSave(key) {
      if (!key || inlineMode(key) === "picker" || inlineMode(key) === "toggle") return;
      var q = saveQueue();
      var raw = readInlineValue(key);
      var value = parseInlineValue(key, raw);
      if (value === INVALID) { setKeyStatus(key, { key: key, state: "retry", message: key === "name" ? t("inline.nameRequired") : t("inline.invalid"), retry: null }); decorateField(key); return; }
      st.inlineValue = raw;
      startBase(key);
      if (q && st.conf[key]) { st.conf[key].mine = value; q.hold(key, value); return; }
      if (q && q.state(key) === "idle") noteServerValue(key);
      if (st.writeOpts) st.writeOpts[key] = { keepEditor: true };
      if (q) { q.draft(key, value, autoDelay(key), inlineMode(key)); mirrorQueueStatus(key); return; }
      clearTimeout(st.autoTimers[key]);
      st.autoTimers[key] = setTimeout(function () { st.autoTimers[key] = null; saveInline({ auto: true }); }, autoDelay(key));
      var f = { key: key, state: "dirty", message: "" }; st.inlineStatuses[key] = f; st.inlineStatus = f; decorateField(key);
    }
    function flushAutoSave(key) {
      if (!key) return;
      var q = saveQueue();
      if (q) { if (st.inlineKey === key && inlineMode(key) !== "picker" && inlineMode(key) !== "toggle") { st.inlineValue = readInlineValue(key); scheduleAutoSave(key); } return q.flush(key); }
      clearTimeout(st.autoTimers[key]); st.autoTimers[key] = null;
      if (st.inlineKey === key && inlineMode(key) !== "picker" && inlineMode(key) !== "toggle") { st.inlineValue = readInlineValue(key); }
      return saveInline({ auto: true });
    }
    function flushAutoQueued(key) {
      var q = st.autoQueued && st.autoQueued[key];
      if (!q) return;
      delete st.autoQueued[key];
      commitInline(key, q.value, { base: q.base, keepEditor: false });
    }
    var INVALID = { __invalid: true };
    function parseInlineValue(key, raw) {
      if (key === "name" && !String(raw || "").trim()) return INVALID;
      if (inlineDateKey(key)) return raw ? ((FH.editor && FH.editor.dateMs ? FH.editor.dateMs(raw) : Date.parse(raw)) || null) : null;
      if (inlineNumberKey(key)) return (raw === "" || raw === null || raw === undefined) ? null : Number(raw);
      return raw;
    }
    /* Queue state → the existing subtle field feedback ("Saving…", "Saved", "Could not save — Retry"). */
    function mirrorQueueStatus(key) {
      var q = st.queue;
      if (!q) return;
      var qs = q.state(key), msg = q.message(key), pending = q.pending(key);
      if (qs === "saving") setKeyStatus(key, { key: key, state: "saving", message: "", retry: { key: key, value: pending } });
      else if (qs === "dirty") setKeyStatus(key, { key: key, state: "dirty", message: "" });
      else if (qs === "conflict") setKeyStatus(key, { key: key, state: "error", message: (msg || t("ed.conflictMsg")) + " — " + t("inline.reloadHint"), reload: true, retry: { key: key, value: pending } });
      else if (qs === "error") setKeyStatus(key, { key: key, state: "retry", message: msg || t("inline.failed"), retry: { key: key, value: pending } });
      decorateField(key);
    }
    function discardAutoSave(key) {
      clearTimeout(st.autoTimers[key]); st.autoTimers[key] = null; delete st.autoQueued[key];
      if (st.queue) { st.queue.discard(key); mirrorQueueStatus(key); }
      dropBase(key);
    }
    function dropBase(key) { delete st.bases[key]; delete st.conf[key]; }
    /* 2.6.6 §9: Show All Fields / Hide Empty Fields preserves scroll position and unsaved drafts. */
    function toggleShowAll() {
      var scroll = inModal ? (root.querySelector(".modal-body") || root).scrollTop : window.scrollY;
      st.showAll = !st.showAll;
      render();
      var box = inModal ? (root.querySelector(".modal-body") || root) : null;
      if (box) box.scrollTop = scroll; else try { window.scrollTo(0, scroll); } catch (e) {}
    }
    function inlineEditorHtml(key) {
      return '<div class="td-inline-form" data-form="' + esc(key) + '">' + inlineControlHtml(key, st.inlineValue) + inlineActionsHtml(key) + "</div>";
    }
    function readInlineValue(key) {
      var box = root.querySelector(".td-inline-form");
      if (!box) return st.inlineValue;
      if (st.inlineKey !== key) return st.inlineValue;
      var ctrl = box.querySelector("[data-inline-input]");
      return ctrl ? ctrl.value : st.inlineValue;
    }
    function inlineFocus() { var c = root.querySelector(".td-inline-form [data-inline-input]"); if (c) { try { c.focus(); } catch (e) {} } }
    function openInlineConfirmed(key, anchor) {
      var task = st.detail || st.task;
      if (!task || !canInline(key) || inlineBusy(key)) return;
      var mode = inlineMode(key);
      st.unsavedPrompt = null;
      if (mode === "picker") { openInlinePicker(key, anchor, task); return; }
      if (mode === "toggle") { toggleInline(key, task); return; }
      st.inlineOriginal = inlineValueFor(task, key);
      st.inlineValue = JSON.parse(JSON.stringify(st.inlineOriginal));
      st.inlineKey = key; st.inlineError = null; st.addFieldOpen = false; st.closeOnSave = null;
      if (!pendingFor(key)) { dropBase(key); startBase(key); } else { st.inlineValue = pendingText(key); }
      render(); inlineFocus();
      if (mode === "text") { var inp = root.querySelector("#fh-inline-input"); if (inp && inp.select) inp.select(); }
    }
    /* A failed or held draft is offered again when its field is opened, never replaced by the stored value. */
    function pendingFor(key) { return Boolean(st.queue && st.queue.pendingKeys().indexOf(key) >= 0); }
    function pendingText(key) { var v = st.queue.pending(key); if (v === null || v === undefined) return ""; return inlineDateKey(key) && FH.editor && FH.editor.dateInput ? FH.editor.dateInput(typeof v === "number" ? new Date(v).toISOString() : v) : String(v); }
    /* 2.6.6: never silently discard unsaved edits when switching to another field. */
    function startInline(key, anchor) {
      var task = st.detail || st.task;
      if (!task || !canInline(key) || inlineBusy(key)) return;
      /* 2.6.6 audit §4: clicking another field flushes the pending draft instead of discarding it, so no
         unsaved value is lost and no confirmation dialog interrupts the flow. */
      if (st.inlineKey && st.inlineKey !== key && hasInlineDraft()) {
        st.inlineValue = readInlineValue(st.inlineKey);
        flushAutoSave(st.inlineKey);
      }
      openInlineConfirmed(key, anchor);
    }
    function cancelInline(force) {
      if (!st.inlineKey) return false;
      var key = st.inlineKey;
      if (!force && hasInlineDraft() && !window.confirm(t("ed.discardConfirm"))) return false;
      st.inlineKey = null; st.inlineValue = null; st.inlineOriginal = null; st.inlineError = null; st.unsavedPrompt = null;
      clearTimeout(st.autoTimers[key]); st.autoTimers[key] = null; delete st.autoQueued[key];
      if (st.queue) { st.queue.discard(key); delete st.writeOpts[key]; }
      dropBase(key);
      if (statusOfKey(key) && statusOfKey(key).state !== "saving") setKeyStatus(key, null);
      render();
      st.reloadPending = false;
      return true;
    }
    function openInlinePicker(key, anchor, task) {
      var spec = M.pickerSpec(task, key, st.options);
      if (!spec) return;
      var field = root.querySelector('.td-field[data-key="' + key + '"]') || anchor || root;
      /* 2.6.6 §3: the selector is anchored inside the field wrapper — it opens next to the field,
         stays inside the viewport and scrolls with it. No centred dialog, no second modal. */
      var open = FH.fields && FH.fields.openPicker ? FH.fields.openPicker(field, {
        label: spec.title || key, multiple: Boolean(spec.multiple), searchable: spec.searchable !== false,
        selected: (spec.selected || []).map(String), removable: Boolean(spec.multiple),
        groups: FH.fields.splitPickerGroups ? FH.fields.splitPickerGroups(spec, key) : [{ label: spec.title || "", options: (spec.options || []).map(function (o) { return { value: String(o.value), label: o.label || String(o.value), swatch: o.color || (o.html && /#[0-9a-f]{6}/i.test(o.html) ? (o.html.match(/#[0-9a-f]{6}/i) || [])[0] : ""), hint: o.hint || "" }; }) }],
        onApply: function (values) { applyPickerValue(key, values); }
      }) : null;
      if (!open) M.openPicker(field, Object.assign({}, spec, { onApply: function (values) { applyPickerValue(key, values); } }));
    }
    function applyPickerValue(key, values) {
      var task = st.detail || st.task, spec = M.pickerSpec(task, key, st.options) || { selected: [] };
      var a = (spec.selected || []).map(String).sort(), b = (values || []).map(String).sort();
      if (JSON.stringify(a) === JSON.stringify(b)) return;
      commitInline(key, M.pickerValue(task, key, values, st.options), { keepEditor: false });
    }
    function toggleInline(key, task) { commitInline(key, !inlineValueFor(task, key), { keepEditor: false }); }
    function touchesPublished(key, value) {
      var task = st.detail || st.task, before = U.statusKey(task.status), after = U.statusKey(key === "status" ? value : task.status);
      return Boolean((key === "status" || key === "my_link" || key === "sg_link") && (before === "RUNNING" || after === "RUNNING"));
    }
    function decorateField(key) {
      var box = root.querySelector('.td-field[data-key="' + key + '"], .td-inline-head[data-key="' + key + '"], .td-name[data-key="' + key + '"], .status-pick[data-key="' + key + '"]');
      if (!box) return;
      var f = statusOfKey(key), busy = inlineBusy(key);
      box.classList.toggle("is-saving", Boolean(busy || (f && f.state === "saving")));
      box.classList.toggle("is-saved", Boolean(f && f.state === "saved"));
      box.classList.toggle("is-field-error", Boolean(f && (f.state === "retry" || f.state === "error")));
      var fb = box.querySelector(".td-field-fb");
      if (fb) fb.innerHTML = inlineFeedbackHtml(key);
    }
    /* One field, one request. 2.6.6: preserves exact intended retry payload & conflict baseline,
       guards against stale/destroyed responses, and never clobbers a different active editor. */
    /* One field, one request. Sequencing, single-in-flight and retry intent are the queue's job; this function is
       only the transport plus the field feedback the 2.6.3/2.6.4 UI already relies on. */
    function applyServerTask(task) {
      if (!task) return;
      var fresh = FH.data.applyLiveTask ? FH.data.applyLiveTask(task) : task;
      if (fresh) takeTask(fresh);
    }
    /* 2.6.7: one authoritative task, merged field by field. Untouched fields show it at once. A field with a draft keeps the draft:
       unchanged in ClickUp = the save goes on; already the proposed value = done; anything else = a conflict with both values. */
    function takeTask(task) {
      if (!st.alive || !task) return;
      var known = st.detail;
      if (known && known.updatedMs > task.updatedMs) return;
      var keys = pendingFieldKeys().slice();
      if (st.inlineKey && inlineMode(st.inlineKey) !== "picker" && keys.indexOf(st.inlineKey) < 0) keys.push(st.inlineKey);
      st.detail = task; st.task = task;
      st.market = st.market || P.defaultMarket(task, "MY");
      keys.forEach(function (key) {
        if (inlineBusy(key)) return;                                  // the server decides about a request that is already on its way
        var open = st.inlineKey === key, dirty = pendingFor(key) || (open && hasInlineDraft()), remote = serverValue(task, key);
        if (!dirty) {
          if (open && !sameValue(key, remote, st.bases[key])) {
            st.inlineOriginal = inlineValueFor(task, key); st.inlineValue = st.inlineOriginal;
            var c = root.querySelector("#fh-inline-input"); if (c) c.value = st.inlineOriginal;
          }
          if (open) st.bases[key] = remote;
          return;
        }
        var mine = pendingFor(key) ? st.queue.pending(key) : parseInlineValue(key, readInlineValue(key));
        if (mine === INVALID || sameValue(key, remote, st.bases[key])) return;
        if (sameValue(key, remote, mine)) {
          if (st.queue) st.queue.discard(key);
          dropBase(key); setKeyStatus(key, { key: key, state: "saved", message: "" }); clearSaved(key);
          if (open) { st.inlineOriginal = inlineValueFor(task, key); st.bases[key] = remote; }
          return;
        }
        st.conf[key] = { remote: remote, mine: mine };
        saveQueue().hold(key, mine);
        setKeyStatus(key, { key: key, state: "error", message: "" });
      });
      seedServerValues();
      render();
    }
    function clearSaved(key) {
      clearTimeout(st.savedTimers[key]);
      st.savedTimers[key] = setTimeout(function () { var cur = statusOfKey(key); if (st.alive && cur && cur.state === "saved") { setKeyStatus(key, null); decorateField(key); } }, 1800);
    }
    function keepMine(key) {
      var c = st.conf[key]; if (!c) return;
      delete st.conf[key]; st.bases[key] = c.remote;
      setKeyStatus(key, null);
      commitInline(key, c.mine, { keepEditor: st.inlineKey === key });
    }
    function useRemote(key) {
      if (st.queue) st.queue.discard(key);
      dropBase(key); setKeyStatus(key, null); noteServerValue(key);
      if (st.inlineKey === key) { st.inlineKey = null; st.inlineValue = null; st.inlineOriginal = null; }
      render();
      if (st.watch) st.watch.kick();
    }
    async function sendFieldWrite(key, value, opts2, baseIn) {
      opts2 = opts2 || {};
      var task = st.detail || st.task;
      if (!task || !canInline(key)) return { ok: false, code: "NOT_WRITABLE", message: t("task.readOnlyNote") };
      var base = baseIn && typeof baseIn === "object" ? baseIn : {};
      if (!Object.prototype.hasOwnProperty.call(base, key)) base[key] = serverValue(task, key);
      var confirmPublic = Boolean(opts2.confirmPublic || touchesPublished(key, value));
      if (!opts2.confirmPublic && confirmPublic && !window.confirm(t("ed.publicConfirm"))) return { ok: false, code: "CANCELLED", message: "", silent: true };
      var attempt = { key: key, value: JSON.parse(JSON.stringify(value)), base: JSON.parse(JSON.stringify(base)), keepEditor: Boolean(opts2.keepEditor), confirmPublic: confirmPublic, taskId: id };
      st.inlineSaving[key] = true;
      setKeyStatus(key, { key: key, state: "saving", message: "", retry: attempt });
      decorateField(key);
      if (opts2.keepEditor && st.inlineKey === key) {
        var fee = root.querySelector(".td-inline-actions");
        if (fee) fee.innerHTML = inlineActionsHtml(key).replace(/^<div class="td-inline-actions">|<\/div>$/g, "");
      }
      var payload = { taskId: id, inline: true, baseValues: base, changes: {}, tzOffset: -new Date().getTimezoneOffset() };
      payload.changes[key] = value;
      if (confirmPublic) payload.confirmPublic = true;
      var otherEditorActive = function () { return Boolean(st.inlineKey && st.inlineKey !== key && hasInlineDraft()); };
      try {
        var res = await FH.data.updateTask(payload);
        delete st.inlineSaving[key];
        if (res && res.task) applyServerTask(res.task);
        if (res && res.partial) {
          var msg = ((res.failed || []).map(function (f) { return f.field + ": " + (f.error || f.code); }).join("; ") || t("ed.saveFailed"));
          setKeyStatus(key, { key: key, state: "retry", message: msg, retry: attempt });
          if (otherEditorActive()) decorateField(key); else render();
          return { ok: false, code: "PARTIAL", message: msg, partial: res.failed || [] };
        }
        /* The editor stays while somebody is still in it: an automatic save must not take the focus or the next characters away. */
        delete st.conf[key];
        if (st.inlineKey === key) {
          var ed = root.querySelector("#fh-inline-input"), typed = ed ? ed.value : st.inlineValue, newer = !sameValue(key, parseInlineValue(key, typed), value);
          if (newer || (document.activeElement === ed && ed && st.closeOnSave !== key)) { st.bases[key] = serverValue(st.detail, key); st.inlineOriginal = inlineValueFor(st.detail, key); }
          else { st.inlineKey = null; st.inlineValue = null; st.inlineOriginal = null; st.closeOnSave = null; dropBase(key); }
        } else if (!pendingFor(key)) dropBase(key); else st.bases[key] = serverValue(st.detail, key);
        setKeyStatus(key, { key: key, state: "saved", message: "", retry: null });
        render();
        clearTimeout(st.savedTimers[key]);
        st.savedTimers[key] = setTimeout(function () {
          if (!st.alive) return;
          var cur = statusOfKey(key);
          if (cur && cur.state === "saved") { setKeyStatus(key, null); decorateField(key); }
        }, 1800);
        noteServerValue(key);
        if (st.watch) st.watch.kick(st.detail && st.detail.updatedMs);
        setTimeout(function () { if (FH.data.checkVersion) FH.data.checkVersion(); }, 500);
        document.dispatchEvent(new CustomEvent("fh:task-written", { detail: { taskId: id, created: false, task: res && res.task } }));
        return { ok: true, value: value, task: res && res.task };
      } catch (err) {
        delete st.inlineSaving[key];
        if (err && err.code === "CONFLICT") {
          var latest = err.body && err.body.task;
          if (latest) { var merged = FH.data.applyLiveTask && FH.data.applyLiveTask(latest); if (merged) { st.detail = merged; st.task = merged; } st.conf[key] = { remote: serverValue(merged || latest, key), mine: value }; }
          setKeyStatus(key, { key: key, state: "error", message: (err.message || t("ed.conflictMsg")) + " — " + t("inline.reloadHint"), reload: true, retry: null });
          if (otherEditorActive()) decorateField(key); else render();
          return { ok: false, code: "CONFLICT", message: err.message || t("ed.conflictMsg") };
        }
        var text = err && err.message ? err.message : U.errText(err);
        setKeyStatus(key, { key: key, state: "retry", message: text, retry: attempt });
        if (otherEditorActive()) decorateField(key); else { render(); if (opts2.keepEditor && st.inlineKey === key) inlineFocus(); }
        return { ok: false, code: (err && err.code) || "FAILED", message: text };
      }
    }
    async function commitInline(key, value, opts2) {
      opts2 = opts2 || {};
      var task = st.detail || st.task;
      if (!task || !canInline(key)) return false;
      var q = saveQueue();
      if (!q) return (await sendFieldWrite(key, value, opts2, opts2.base)).ok === true;
      st.writeOpts[key] = opts2;
      startBase(key);
      if (q.state(key) === "idle" || q.state(key) === "saved") noteServerValue(key);
      /* Pickers, toggles and explicit commits save immediately; the queue still guarantees ordering. */
      var started = q.draft(key, value, 0, "picker");
      mirrorQueueStatus(key);
      var done = await started;
      if (!st.alive) return done === true;
      mirrorQueueStatus(key);
      return done === true;
    }
    async function saveInline(opts) {
      opts = opts || {};
      var key = st.inlineKey;
      if (!key) return false;
      var raw = readInlineValue(key);
      var value = parseInlineValue(key, raw);
      if (value === INVALID) {
        setKeyStatus(key, { key: key, state: "retry", message: key === "name" ? t("inline.nameRequired") : t("inline.invalid"), retry: null });
        if (!opts.auto) render();
        inlineFocus();
        return false;
      }
      if (JSON.stringify(value) === JSON.stringify(st.inlineOriginal)) { if (!opts.auto) cancelInline(true); return true; }
      st.inlineValue = raw;
      return await commitInline(key, value, { keepEditor: true, keepOpen: opts.auto });
    }
    /* 2.6.6: Retry ALWAYS sends the exact intended value & original conflict baseline — never the old server value. */
    /* 2.6.6 + audit §4: Retry ALWAYS resends the exact intended value held by the queue — never the old server value. */
    function retryInline(targetKey) {
      var key = targetKey || (st.inlineStatus && st.inlineStatus.key);
      if (!key) return;
      var q = saveQueue();
      if (q) {
        if (st.inlineKey === key && inlineMode(key) !== "picker" && inlineMode(key) !== "toggle") scheduleAutoSave(key);
        var run = q.retry(key);
        mirrorQueueStatus(key);
        Promise.resolve(run).then(function () { mirrorQueueStatus(key); });
        return;
      }
      if (st.inlineKey === key && inlineMode(key) !== "picker") { saveInline(); return; }
      var f = statusOfKey(key);
      if (f && f.retry) commitInline(key, f.retry.value, { base: f.retry.base, keepEditor: f.retry.keepEditor, confirmPublic: f.retry.confirmPublic });
    }
    function row(label, valueHtml, filled, opts) {
      opts = opts || {};
      var iconName = opts.icon || null, key = opts.key || null;
      var editable = Boolean(key && canInline(key));
      if (!filled && !st.showAll && st.inlineKey !== key && !editable) return "";
      var isOpen = Boolean(key && st.inlineKey === key);
      var kf = key ? statusOfKey(key) : null;
      var cls = "td-field " + (filled ? "is-filled" : "is-empty") + (opts.span ? " span-2" : "") + (editable ? " is-writable" : "") + (isOpen ? " is-inline-editing" : "") + (inlineBusy(key) ? " is-saving" : "") + (kf ? " is-status-" + kf.state : "");
      var content = "";
      if (isOpen) content = inlineEditorHtml(key);
      else {
        var emptyText = key === "marketerIds" || key === "website_assignee" ? t("common.unassigned") : key === "my_link" || key === "sg_link" ? t("td.noLink") : t("common.notSet");
        content = (filled ? valueHtml : '<span class="t-muted td-empty-hint">' + esc(emptyText) + (editable ? " · " + esc(t("td.clickToAdd")) : "") + "</span>") +
          (editable ? '<button type="button" class="td-inline-btn" data-inline-open="' + esc(key) + '" title="' + esc(t("ed.inlineEdit")) + '" aria-label="' + esc(t("ed.inlineEdit") + " " + label) + '">' + U.icon("edit", "icon-xs") + "</button>" : "") +
          (key ? '<span class="td-field-fb">' + inlineFeedbackHtml(key) + "</span>" : "");
      }
      return '<div class="' + cls + '"' + (key ? ' data-key="' + esc(key) + '"' : "") + (editable && !isOpen ? ' data-inline-open="' + esc(key) + '"' : "") + "><dt>" + (iconName ? U.icon(iconName, "icon-xs") : "") + esc(label) + "</dt><dd>" + content + "</dd></div>";
    }
    function section(title, body, iconName) {
      if (!body) return "";
      return '<section class="panel td-panel"><div class="panel-head"><h3>' + (iconName ? U.icon(iconName, "icon-sm") : "") + esc(title) + '</h3></div><dl class="td-fields">' + body + "</dl></section>";
    }
    function pending() { return '<span class="skeleton skeleton-text"></span>'; }
    function editableUrlHtml(key, href, display) {
      if (!hasValue(href)) return "";
      var safe = U.safeUrl(href) || href;
      if (canInline(key)) return '<span class="url-edit-row"><span class="link url-val break" data-inline-open="' + esc(key) + '" title="' + esc(t("inline.clickToEditUrl")) + '">' + esc(display || href) + '</span><a class="icon-btn icon-btn-xs url-ext" href="' + esc(safe) + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("product.openWebsite")) + '" aria-label="' + esc(t("product.openWebsite")) + '">' + U.icon("external", "icon-xs") + "</a></span>";
      return '<a class="link break" href="' + esc(safe) + '" target="_blank" rel="noopener noreferrer">' + esc(display || href) + "</a>";
    }
    function linkRow(label, href, display, iconName) {
      if (!hasValue(href)) return "";
      return row(label, '<a class="link break" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(display || href) + "</a>", true, { icon: iconName || "link", span: true });
    }
    function marketCell(task, m, canHero) {
      var x = task.markets[m], ext = P.externalUrl(x) || x.url || "";
      if (!x || !x.available) {
        return '<div class="td-site is-empty"><div class="row-between"><strong>' + esc(t("market." + m)) + "</strong></div><span class=\"t-muted\">" + esc(t("health.noUrl")) + (x && x.verify && x.verify.status === "invalid" ? " · " + esc(t("health.invalid")) : "") + "</span></div>";
      }
      var pv = E.previewMarket ? E.previewMarket(task, m) : (x.embeddable ? m : null);
      var buttons = '<div class="row-xs row-wrap"><a class="btn btn-xs btn-secondary" href="' + esc(ext) + '" target="_blank" rel="noopener noreferrer">' + U.icon("external", "icon-xs") + "<span>" + esc(t("product.openWebsite")) + "</span></a>" +
        '<button type="button" class="icon-btn icon-btn-xs" data-copy-url="' + esc(ext) + '" title="' + esc(t("common.copy")) + '" aria-label="' + esc(t("common.copy")) + '">' + U.icon("copy", "icon-xs") + "</button>" +
        (pv ? '<a class="btn btn-xs btn-primary" href="' + esc(M.previewHref(task.id, pv)) + '">' + U.icon("eye", "icon-xs") + "<span>" + esc(t("nav.preview")) + "</span></a>" : "") +
        (canHero && x.hero && x.hero.recovery && x.hero.recovery.state !== "image_recovered" ? '<button type="button" class="btn btn-xs btn-ghost" data-recover-hero="' + m + '" title="' + esc(t("ah.recoverHint")) + '">' + U.icon("refresh", "icon-xs") + "<span>" + esc(t("ah.recover")) + "</span></button>" : "") +
        (canHero && x.verify.status !== "https_original" ? '<button type="button" class="btn btn-xs btn-ghost" data-verify="' + m + '">' + esc(t("admin.verifyNow")) + "</button>" : "") + "</div>";
      var urlKey = m === "SG" ? "sg_link" : "my_link";
      var urlNode = canInline(urlKey) ? '<span class="url-edit-row"><span class="t-mono site-url url-val break" data-inline-open="' + urlKey + '" title="' + esc(t("inline.clickToEditUrl")) + '">' + esc(x.url) + '</span><a class="icon-btn icon-btn-xs url-ext" href="' + esc(ext) + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("product.openWebsite")) + '" aria-label="' + esc(t("product.openWebsite")) + '">' + U.icon("external", "icon-xs") + "</a></span>" : '<a class="t-mono site-url break" href="' + esc(ext) + '" target="_blank" rel="noopener noreferrer">' + esc(x.url) + "</a>";
      return '<div class="td-site"><div class="row-between"><strong>' + esc(t("market." + m)) + "</strong>" + P.healthBadge(x) + "</div>" + urlNode + (x.hero && x.hero.recovery && x.hero.recovery.state !== "image_recovered" && FH.status && FH.status.recoveryBadge ? '<div class="td-recovery">' + FH.status.recoveryBadge(x.hero.recovery) + "</div>" : "") + (P.healthDetail(x) ? '<span class="t-meta">' + esc(P.healthDetail(x)) + "</span>" : "") + buttons + "</div>";
    }

    /* ---- In-page edit mode helpers ---- */
    function buildInitialDraft(task, options) {
      var fields = (options && options.fields) || {};
      var d = {
        name: task.name || "",
        description: task.description || "",
        status: task.status || "",
        priority: task.priority !== null && task.priority !== undefined ? String(task.priority) : "",
        start_date: FH.editor && FH.editor.dateInput ? FH.editor.dateInput(task.start_date) : "",
        due_date: FH.editor && FH.editor.dateInput ? FH.editor.dateInput(task.due_date) : "",
        tags: Array.isArray(task.tags) ? task.tags.join(", ") : "",
        marketerIds: (task.marketers || []).filter(function (m) { return m.confirmed !== false; }).map(function (m) { return m.key; }),
        website_assignee: personIds(task.website_assignees),
        sku: task.sku || "",
        niche: task.niche || "",
        state_status: task.state_status || "",
        my_link: task.markets && task.markets.MY ? (task.markets.MY.url || "") : "",
        sg_link: task.markets && task.markets.SG ? (task.markets.SG.url || "") : "",
        product_cost: task.product_cost !== null && task.product_cost !== undefined ? String(task.product_cost) : "",
        content_brief: typeof task.content_brief === "object" && task.content_brief ? (task.content_brief.url || task.content_brief.text || "") : (task.content_brief || ""),
        total_variants: task.total_variants !== null && task.total_variants !== undefined ? String(task.total_variants) : "",
        remarks: task.remarks !== null && task.remarks !== undefined ? String(task.remarks) : "",
        tiktok_link: task.tiktok_link || "",
        shopee_link: task.shopee_link || "",
        html_order_form: task.html_order_form === true,
        pixel_order_form: task.pixel_order_form === true,
        request_sample: task.request_sample === true
      };
      Object.keys(fields).forEach(function (k) {
        if (Object.prototype.hasOwnProperty.call(d, k)) return;
        var def = fields[k], type = String((def && def.type) || "short_text").toLowerCase();
        var raw = task[k];
        if (type === "checkbox") d[k] = raw === true;
        else if (type === "labels") d[k] = Array.isArray(raw) ? raw.slice() : (raw ? String(raw).split(",").map(function (x) { return x.trim(); }).filter(Boolean) : []);
        else if (type === "date") d[k] = FH.editor && FH.editor.dateInput ? FH.editor.dateInput(raw) : "";
        else if (type === "users") d[k] = personIds(raw);
        else d[k] = raw === null || raw === undefined ? "" : String(raw);
      });
      return d;
    }
    function cloneDraft(d) { return JSON.parse(JSON.stringify(d || {})); }
    function computeChanges(onlyKeys) {
      var cur = st.draft, init = st.initial, opts = st.options;
      if (!cur || !init) return {};
      var fields = (opts && opts.fields) || {};
      var allowed = (opts && opts.writableFields) || [];
      var keys = onlyKeys && onlyKeys.length ? onlyKeys : Object.keys(cur);
      var out = {};
      keys.forEach(function (k) {
        if (allowed.indexOf(k) < 0) return;
        if (k === "html_order_form" || k === "pixel_order_form" || k === "request_sample" || (fields[k] && fields[k].type === "checkbox")) {
          if (cur[k] !== init[k]) out[k] = Boolean(cur[k]);
          return;
        }
        if (k === "marketerIds") {
          if (JSON.stringify(cur[k]) !== JSON.stringify(init[k])) {
            var idList = [];
            (opts.marketers || []).forEach(function (m) { if (cur[k].indexOf(m.key) >= 0) (m.ids || []).forEach(function (uid) { if (idList.indexOf(uid) < 0) idList.push(uid); }); });
            out[k] = idList;
          }
          return;
        }
        if (isPeople(k)) {
          if (JSON.stringify((cur[k] || []).slice().sort()) !== JSON.stringify((init[k] || []).slice().sort())) out[k] = cur[k];
          return;
        }
        if (k === "tags") {
          var cTags = String(cur.tags || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean);
          var iTags = String(init.tags || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean);
          if (JSON.stringify(cTags) !== JSON.stringify(iTags)) out[k] = cTags;
          return;
        }
        if (fields[k] && fields[k].type === "labels") {
          if (JSON.stringify(cur[k]) !== JSON.stringify(init[k])) out[k] = cur[k];
          return;
        }
        if (k === "priority") {
          var pv = cur[k] === "" ? null : Number(cur[k]), piv = init[k] === "" ? null : Number(init[k]);
          if (pv !== piv) out[k] = pv;
          return;
        }
        if (k === "start_date" || k === "due_date" || (fields[k] && fields[k].type === "date")) {
          var dv = cur[k] && FH.editor && FH.editor.dateMs ? FH.editor.dateMs(cur[k]) : null;
          var div = init[k] && FH.editor && FH.editor.dateMs ? FH.editor.dateMs(init[k]) : null;
          if (dv !== div) out[k] = dv;
          return;
        }
        if (k === "total_variants" || (fields[k] && (fields[k].type === "number" || fields[k].type === "currency"))) {
          var nv = cur[k] === "" || cur[k] === null ? null : Number(cur[k]);
          var ov = init[k] === "" || init[k] === null ? null : Number(init[k]);
          if (nv !== ov) out[k] = nv;
          return;
        }
        if (String(cur[k] || "") !== String(init[k] || "")) out[k] = cur[k];
      });
      return out;
    }
    function editWrap(key, label, controlHtml, span) {
      var dirty = st.draft && st.initial && JSON.stringify(st.draft[key]) !== JSON.stringify(st.initial[key]);
      var err = st.fieldErrors && st.fieldErrors[key];
      return '<div class="td-edit-field' + (span ? " span-2" : "") + (dirty ? " is-dirty" : "") + (err ? " is-error" : "") + '"><label class="td-edit-label" for="tde-' + esc(key) + '">' + esc(label) + (dirty ? ' <span class="td-dirty-tag">' + esc(t("ed.changed")) + "</span>" : "") + "</label>" + controlHtml + (err ? '<div class="td-field-err">' + esc(err) + "</div>" : "") + "</div>";
    }
    function canEditField(key) {
      if (!st.options || !st.options.writableFields) return false;
      return st.options.writableFields.indexOf(key) >= 0;
    }
    function customControl(key, fallbackLabel, span) {
      var def = st.options && st.options.fields && st.options.fields[key];
      if (!def || !canEditField(key)) return "";
      var type = String(def.type || "short_text").toLowerCase();
      var val = st.draft[key];
      var ctrl;
      if (type === "checkbox") {
        ctrl = '<label class="ed-check"><input type="checkbox" data-tde="' + esc(key) + '"' + (val === true ? " checked" : "") + '><span>' + esc(def.name || fallbackLabel) + "</span></label>";
      } else if (type === "drop_down" || type === "select") {
        var sel = FH.editor && FH.editor.optionValue ? FH.editor.optionValue(def.options, val) : "";
        ctrl = '<select class="select" id="tde-' + esc(key) + '" data-tde="' + esc(key) + '"><option value="">—</option>' + (def.options || []).map(function (o) { return '<option value="' + esc(o.id) + '"' + (String(o.id) === sel ? " selected" : "") + ">" + esc(o.name) + "</option>"; }).join("") + "</select>";
      } else if (type === "labels") {
        var cur = Array.isArray(val) ? val : [];
        ctrl = '<div class="ed-checks">' + (def.options || []).map(function (o) {
          var on = cur.indexOf(o.name) >= 0 || cur.indexOf(o.id) >= 0;
          return '<label class="ed-check"><input type="checkbox" data-tde-label="' + esc(key) + '" value="' + esc(o.id) + '"' + (on ? " checked" : "") + '><span>' + esc(o.name) + "</span></label>";
        }).join("") + "</div>";
      } else if (type === "date") {
        ctrl = '<input class="input" type="date" id="tde-' + esc(key) + '" data-tde="' + esc(key) + '" value="' + esc(val || "") + '">';
      } else if (type === "number" || type === "currency") {
        ctrl = '<input class="input" type="number" step="' + (type === "currency" ? "0.01" : "any") + '" id="tde-' + esc(key) + '" data-tde="' + esc(key) + '" value="' + esc(val === 0 || val ? String(val) : "") + '">';
      } else if (type === "long_text" || key === "product_cost" || key === "remarks" || key === "content_brief" || key === "description") {
        ctrl = '<textarea class="textarea" id="tde-' + esc(key) + '" data-tde="' + esc(key) + '" rows="' + (key === "description" || key === "remarks" ? 4 : 2) + '">' + esc(val || "") + "</textarea>";
      } else {
        var itype = type === "email" ? "email" : type === "phone" ? "tel" : (type === "url" || /_link$/.test(key)) ? "url" : "text";
        ctrl = '<input class="input" type="' + itype + '" id="tde-' + esc(key) + '" data-tde="' + esc(key) + '" value="' + esc(val === 0 || val ? String(val) : "") + '">';
      }
      return type === "checkbox" ? '<div class="td-edit-field' + (span ? " span-2" : "") + '">' + ctrl + (st.fieldErrors[key] ? '<div class="td-field-err">' + esc(st.fieldErrors[key]) + "</div>" : "") + "</div>" : editWrap(key, def.name || fallbackLabel, ctrl, span);
    }

    function renderEditSections(task) {
      var opts = st.options, fields = (opts && opts.fields) || {};
      var statuses = (opts && opts.statuses) || [];
      var statusSel = '<select class="select" id="tde-status" data-tde="status">' + statuses.map(function (s) { return '<option value="' + esc(s.status) + '"' + (U.statusKey(s.status) === U.statusKey(st.draft.status) ? " selected" : "") + ">" + esc(s.status) + "</option>"; }).join("") + "</select>";
      var marketerPills = (opts.marketers || []).map(function (m) {
        var on = (st.draft.marketerIds || []).indexOf(m.key) >= 0;
        return '<label class="ed-check"><input type="checkbox" data-tde-marketer value="' + esc(m.key) + '"' + (on ? " checked" : "") + '><span>' + esc(m.name) + "</span></label>";
      }).join("");
      var prioSel = '<select class="select" id="tde-priority" data-tde="priority"><option value="">—</option><option value="1"' + (st.draft.priority === "1" ? " selected" : "") + '>Urgent</option><option value="2"' + (st.draft.priority === "2" ? " selected" : "") + '>High</option><option value="3"' + (st.draft.priority === "3" ? " selected" : "") + '>Normal</option><option value="4"' + (st.draft.priority === "4" ? " selected" : "") + '>Low</option></select>';

      var overviewEdit =
        (canEditField("name") ? editWrap("name", t("field.product") + " *", '<input class="input" id="tde-name" data-tde="name" maxlength="240" value="' + esc(st.draft.name) + '">', true) : "") +
        (canEditField("status") ? editWrap("status", t("col.status"), statusSel) : "") +
        customControl("sku", "SKU") +
        customControl("niche", t("field.niche")) +
        customControl("state_status", t("field.stateStatus")) +
        (canEditField("marketerIds") ? '<div class="td-edit-field span-2"><span class="td-edit-label">' + esc(t("col.marketer")) + '</span><div class="ed-checks">' + marketerPills + "</div>" + (st.fieldErrors.marketerIds ? '<div class="td-field-err">' + esc(st.fieldErrors.marketerIds) + "</div>" : "") + "</div>" : "") +
        (canEditField("website_assignee") ? editWrap("website_assignee", t("col.websiteAssignee"), peopleChecks("website_assignee", st.draft.website_assignee || [], "data-tde-person"), true) : "") +
        (canEditField("priority") ? editWrap("priority", t("ed.priority"), prioSel) : "") +
        (canEditField("start_date") ? editWrap("start_date", t("ed.startDate"), '<input class="input" type="date" id="tde-start_date" data-tde="start_date" value="' + esc(st.draft.start_date) + '">') : "") +
        (canEditField("due_date") ? editWrap("due_date", t("ed.dueDate"), '<input class="input" type="date" id="tde-due_date" data-tde="due_date" value="' + esc(st.draft.due_date) + '">') : "") +
        (canEditField("tags") ? editWrap("tags", t("ed.tags"), '<input class="input" id="tde-tags" data-tde="tags" placeholder="launch, featured" value="' + esc(st.draft.tags) + '">', true) : "");

      var briefEdit =
        (canEditField("description") ? customControl("description", t("field.productDescription"), true) : "") +
        (canEditField("content_brief") ? customControl("content_brief", "Content brief", true) : "") +
        (canEditField("remarks") ? customControl("remarks", t("field.remarks"), true) : "");

      var packagesEdit =
        (canEditField("product_cost") ? customControl("product_cost", t("field.productCost"), true) : "") +
        (canEditField("total_variants") ? customControl("total_variants", t("field.totalVariants")) : "");

      var linksEdit =
        (canEditField("my_link") ? customControl("my_link", "Malaysia URL", true) : "") +
        (canEditField("sg_link") ? customControl("sg_link", "Singapore URL", true) : "");

      var marketingEdit =
        (canEditField("tiktok_link") ? customControl("tiktok_link", "TikTok", true) : "") +
        (canEditField("shopee_link") ? customControl("shopee_link", "Shopee", true) : "");

      var prodChecks = ["html_order_form", "pixel_order_form", "request_sample"].filter(canEditField).map(function (k) {
        var def = fields[k];
        return '<label class="ed-check"><input type="checkbox" data-tde="' + esc(k) + '"' + (st.draft[k] === true ? " checked" : "") + '><span>' + esc((def && def.name) || k) + "</span></label>";
      }).join("");
      var prodEdit = (prodChecks ? '<div class="td-edit-field span-2"><div class="ed-checks">' + prodChecks + "</div></div>" : "");

      // Any additional approved custom fields discovered dynamically from ClickUp schema (email, phone, currency, date, labels, etc.).
      var builtIn = ["name", "description", "status", "priority", "start_date", "due_date", "tags", "marketerIds", "website_assignee", "sku", "niche", "state_status", "my_link", "sg_link", "product_cost", "content_brief", "total_variants", "remarks", "tiktok_link", "shopee_link", "html_order_form", "pixel_order_form", "request_sample"];
      var extraEdit = Object.keys(fields).filter(function (k) { return builtIn.indexOf(k) < 0 && canEditField(k); }).map(function (k) { return customControl(k, fields[k].name, true); }).join("");
      var readOnlyBox = (opts.readOnlyFields || []).length ? '<section class="panel td-panel"><div class="panel-head"><h3>' + esc(t("writecfg.readOnlyFields")) + '</h3></div><div class="panel-body stack-8"><p class="t-meta">' + esc(t("ed.readOnlyExplain")) + '</p><div class="row-xs row-wrap">' + opts.readOnlyFields.map(function (rf) { return '<span class="chip">' + esc(rf.name) + " · " + esc(rf.type) + "</span>"; }).join("") + "</div></div></section>" : "";

      return '<section class="panel td-panel"><div class="panel-head"><h3>' + U.icon("package", "icon-sm") + esc(t("task.sections.overview")) + '</h3></div><div class="td-edit-grid">' + overviewEdit + "</div></section>" +
        (briefEdit ? '<section class="panel td-panel"><div class="panel-head"><h3>' + U.icon("message", "icon-sm") + esc(t("task.sections.brief")) + '</h3></div><div class="td-edit-grid">' + briefEdit + "</div></section>" : "") +
        (packagesEdit ? '<section class="panel td-panel"><div class="panel-head"><h3>' + U.icon("package", "icon-sm") + esc(t("task.sections.packages")) + '</h3></div><div class="td-edit-grid">' + packagesEdit + "</div></section>" : "") +
        (linksEdit ? '<section class="panel td-panel"><div class="panel-head"><h3>' + U.icon("globe", "icon-sm") + esc(t("task.sections.links")) + '</h3></div><div class="td-edit-grid">' + linksEdit + "</div></section>" : "") +
        (marketingEdit ? '<section class="panel td-panel"><div class="panel-head"><h3>' + U.icon("megaphone", "icon-sm") + esc(t("task.sections.marketing")) + '</h3></div><div class="td-edit-grid">' + marketingEdit + "</div></section>" : "") +
        (prodEdit ? '<section class="panel td-panel"><div class="panel-head"><h3>' + U.icon("wrench", "icon-sm") + esc(t("task.sections.production")) + '</h3></div><div class="td-edit-grid">' + prodEdit + "</div></section>" : "") +
        (extraEdit ? '<section class="panel td-panel"><div class="panel-head"><h3>' + U.icon("sliders", "icon-sm") + esc(t("ed.moreFields")) + '</h3></div><div class="td-edit-grid">' + extraEdit + "</div></section>" : "") +
        readOnlyBox;
    }

    function renderConflictBox() {
      if (!st.conflicts || !st.conflicts.length) return "";
      return '<div class="td-conflict" role="alert"><div class="td-conflict-head">' + U.icon("alert", "icon-sm") + "<strong>" + esc(t("ed.conflictTitle")) + '</strong></div><p class="t-meta">' + esc(t("ed.conflictSub")) + '</p><div class="table-wrap"><table class="mini-table"><thead><tr><th>' + esc(t("audit.event")) + "</th><th>" + esc(t("ed.conflictOrig")) + "</th><th>" + esc(t("ed.conflictRemote")) + "</th><th>" + esc(t("ed.conflictYours")) + "</th></tr></thead><tbody>" + st.conflicts.map(function (c) {
        return "<tr><td><strong>" + esc(c.label || c.field) + "</strong></td><td>" + esc(c.originalValue === null || c.originalValue === undefined || c.originalValue === "" ? "—" : String(c.originalValue)) + "</td><td>" + esc(c.remoteValue === null || c.remoteValue === undefined || c.remoteValue === "" ? "—" : String(c.remoteValue)) + "</td><td>" + esc(c.proposedValue === null || c.proposedValue === undefined || c.proposedValue === "" ? "—" : String(c.proposedValue)) + "</td></tr>";
      }).join("") + '</tbody></table></div><div class="row-xs row-wrap"><button type="button" class="btn btn-sm btn-primary" id="td-conflict-force">' + esc(t("ed.keepMine")) + '</button><button type="button" class="btn btn-sm btn-secondary" id="td-conflict-reload">' + esc(t("ed.reloadRemote")) + "</button></div></div>";
    }

    function renderEditBar() {
      return ""; /* 2.6.6: bulk edit mode removed — fields save automatically, so there is no edit bar. */
      if (!st.editing) return "";
      var count = Object.keys(computeChanges()).length;
      return '<div class="td-edit-bar" id="td-edit-bar">' +
        '<div class="td-edit-bar-status">' + (st.saveMsg ? '<span class="ed-msg-inline is-' + esc(st.saveMsg.kind) + '">' + esc(st.saveMsg.text) + "</span>" : '<span class="t-meta">' + esc(count ? t("ed.unsavedCount", { n: count }) : t("ed.editModeHint")) + "</span>") + "</div>" +
        '<div class="row-xs row-wrap">' +
          '<button type="button" class="btn btn-sm btn-secondary" id="td-cancel-edit"' + (st.saving ? " disabled" : "") + ">" + esc(t("common.cancel")) + "</button>" +
          '<button type="button" class="btn btn-sm btn-primary" id="td-save-edit"' + (st.saving || (!count && !st.retryOnlyFields) ? " disabled" : "") + ">" + U.icon("check", "icon-sm") + "<span>" + esc(st.saving ? t("ed.saving") : (st.retryOnlyFields ? t("ed.retryFailedOnly") : t("ed.saveChanges"))) + "</span></button>" +
        "</div></div>" + renderConflictBox();
    }

    function loadComments() {
      if (st.commentsLoading || !FH.data.taskComments) return;
      st.commentsLoading = true;
      FH.data.taskComments(id).then(function (res) {
        if (!st.alive) return;
        st.commentsLoading = false;
        st.comments = res || { supported: false, comments: [] };
        if (st.commentsOpen && !st.inlineKey) render();
      }).catch(function (err) {
        if (!st.alive) return;
        st.commentsLoading = false;
        st.comments = { supported: false, reason: (err && err.code) || "COMMENTS_UNAVAILABLE", comments: [] };
        if (st.commentsOpen && !st.inlineKey) render();
      });
    }
    function renderActivitySection() {
      var actCount = (st.activity || []).length;
      var cmCount = st.comments && Array.isArray(st.comments.comments) ? st.comments.comments.length : 0;
      var body = "";
      if (st.commentsOpen) {
        var actHtml = actCount ? '<div class="td-subsec"><h4>' + esc(t("audit.title")) + '</h4><ul class="list">' + st.activity.slice(0, 12).map(function (ev) {
          var ch = (ev.changes || []).slice(0, 3).map(function (c) { return esc(c.field) + (c.newValue !== null && c.newValue !== undefined ? " → " + esc(String(c.newValue).slice(0, 40)) : ""); }).join(", ");
          return '<li class="list-item"><span class="min-w-0"><strong>' + esc(ev.actor && ev.actor.name || "Employee") + '</strong> <span class="t-meta">' + esc(ev.kind || "updated") + (ch ? " · " + ch : "") + '</span></span><span class="t-meta">' + esc(U.relativeTime(ev.at)) + "</span></li>";
        }).join("") + "</ul></div>" : '<p class="t-meta">' + esc(t("common.noData")) + "</p>";
        var cmHtml = "";
        if (st.commentsLoading) cmHtml = '<p class="t-meta">' + esc(t("common.loading")) + "</p>";
        else if (st.comments && st.comments.supported) {
          var listHtml = cmCount ? '<ul class="list td-comments-list">' + st.comments.comments.map(function (cm) {
            return '<li class="list-item"><span class="min-w-0"><strong>' + esc(cm.author) + '</strong><span class="td-cm-text">' + esc(cm.text) + '</span></span><span class="t-meta">' + esc(cm.at ? U.relativeTime(cm.at) : "") + "</span></li>";
          }).join("") + "</ul>" : '<p class="t-meta">' + esc(t("cm.empty")) + "</p>";
          var formHtml = st.comments.canPost ? '<div class="td-cm-form"><textarea class="textarea" id="td-cm-input" rows="2" maxlength="2000" placeholder="' + esc(t("cm.placeholder")) + '">' + esc(st.commentDraft || "") + '</textarea>' + (st.commentError ? '<div class="td-field-err">' + esc(st.commentError) + "</div>" : "") + '<div class="row-xs"><button type="button" class="btn btn-xs btn-primary" id="td-cm-post"' + (st.commentSaving ? " disabled" : "") + ">" + esc(st.commentSaving ? t("inline.saving") : t("cm.post")) + '</button><span class="t-meta">' + esc(t("cm.separateNote")) + "</span></div></div>" : "";
          cmHtml = '<div class="td-subsec"><h4>' + esc(t("cm.title")) + "</h4>" + listHtml + formHtml + "</div>";
        } else if (st.comments) {
          cmHtml = '<div class="td-subsec"><h4>' + esc(t("cm.title")) + '</h4><p class="t-meta">' + esc(t("cm.unavailable")) + " (" + esc(st.comments.reason || "READ_ONLY") + ')</p></div>';
        }
        body = '<div class="panel-body stack-12">' + cmHtml + actHtml + "</div>";
      }
      return '<details class="panel td-panel td-activity-panel"' + (st.commentsOpen ? " open" : "") + '><summary class="panel-head td-activity-sum" id="td-activity-toggle"><h3>' + U.icon("clock", "icon-sm") + esc(t("cm.panelTitle")) + '</h3><span class="count-pill">' + (actCount + cmCount) + "</span></summary>" + body + "</details>";
    }

    function render() {
      var task = st.detail || st.task;
      if (!task) {
        if (st.error) { root.innerHTML = M.empty(st.error.code === "NOT_FOUND" ? "layers" : "wifiOff", st.error.code === "NOT_FOUND" ? t("task.missing") : t("error.connection"), st.error.code === "NOT_FOUND" ? t("task.missingCopy") : U.errText(st.error), '<a class="btn btn-secondary" href="tasks.html">' + esc(t("task.back")) + "</a>"); return; }
        root.innerHTML = '<div class="page-head"><h2 class="page-title">' + esc(t("page.taskDetails")) + "</h2></div>" + U.skeletonRows(6);
        return;
      }
      if (!st.market) st.market = P.defaultMarket(task, ctx.params.get("market"));
      var cu = U.safeUrl(task.clickup_url || ""), d = st.detail;
      var canHero = Boolean((ctx.user.role === "admin" || (ctx.user.role === "website_team" && task.can_manage_hero !== false)) && M.links(task) > 0);
      var canEditThis = Boolean(FH.editor && FH.editor.canEditTask(ctx.user, task));
      var pvMarket = E.previewMarket ? E.previewMarket(task, st.market) : null;
      var cmpOk = E.compareItemEligible ? E.compareItemEligible(task).ok : false;
      var detailsPending = !d;

      var mainBody = "";
      if (st.editing && st.options && st.draft) {
        mainBody = renderEditSections(task);
      } else {
        var marketerFilled = (task.marketers || []).length > 0 || (task.unmapped_assignees || []).length > 0;
        var webFilled = (task.website_assignees || []).length > 0;
        var overview = row(t("field.product"), esc(task.name), true, { icon: "package", key: "name", span: true }) +
          row(t("col.status"), M.status(task), true, { icon: "flag", key: "status" }) +
          row("SKU", esc(task.sku), hasValue(task.sku), { icon: "link", key: "sku" }) +
          row(t("field.niche"), esc(task.niche), hasValue(task.niche), { icon: "layers", key: "niche" }) +
          row(t("col.marketer"), M.marketerHtml(task), marketerFilled, { icon: "megaphone", key: "marketerIds" }) +
          row(t("col.websiteAssignee"), M.websiteHtml(task), webFilled, { icon: "wrench", key: "website_assignee" }) +
          row(t("ed.priority"), esc(task.priority ? ({ "1": "Urgent", "2": "High", "3": "Normal", "4": "Low" }[String(task.priority)] || task.priority) : ""), hasValue(task.priority), { icon: "flag", key: "priority" }) +
          row(t("ed.tags"), (task.tags || []).map(function (tg) { return '<span class="chip">' + esc(tg) + "</span>"; }).join(" "), hasValue(task.tags), { icon: "layers", span: true, key: "tags" });
        var brief = (detailsPending ? row(t("field.productDescription"), pending(), true, { icon: "message", span: true }) : row(t("field.productDescription"), richBlock(d.description), hasValue(d.description), { icon: "message", span: true, key: "description" })) +
          (detailsPending ? row("Content brief", pending(), true, { icon: "clipboard", span: true }) : (hasValue(d.content_brief) ? row("Content brief", /^https?:/i.test(String(d.content_brief)) ? editableUrlHtml("content_brief", d.content_brief, d.content_brief) : richBlock(typeof d.content_brief === "object" ? (d.content_brief.text || d.content_brief.url || "") : d.content_brief), true, { icon: "clipboard", span: true, key: "content_brief" }) : "")) +
          (detailsPending ? row(t("field.remarks"), pending(), true, { icon: "message", span: true }) : row(t("field.remarks"), richBlock(d.remarks), hasValue(d.remarks), { icon: "message", span: true, key: "remarks" }));
        var packages = (detailsPending ? row(t("field.productCost"), pending(), true, { icon: "package", span: true }) : row(t("field.productCost"), richBlock(d.product_cost), hasValue(d.product_cost), { icon: "package", span: true, key: "product_cost" })) +
          row(t("field.totalVariants"), esc(task.total_variants), hasValue(task.total_variants), { icon: "list", key: "total_variants" });
        var links = (task.markets.MY.available ? row("Malaysia (MY)", marketCell(task, "MY", canHero), true, { span: true, icon: "globe", key: "my_link" }) : row("Malaysia (MY)", marketCell(task, "MY", canHero), false, { span: true, icon: "globe", key: "my_link" })) +
          (task.markets.SG.available ? row("Singapore (SG)", marketCell(task, "SG", canHero), true, { span: true, icon: "globe", key: "sg_link" }) : row("Singapore (SG)", marketCell(task, "SG", canHero), false, { span: true, icon: "globe", key: "sg_link" }));
        var knownKeys = ["name", "status", "sku", "niche", "marketerIds", "website_assignee", "priority", "start_date", "due_date", "tags", "description", "content_brief", "remarks", "product_cost", "total_variants", "my_link", "sg_link", "tiktok_link", "shopee_link", "html_order_form", "pixel_order_form", "request_sample", "state_status"];
        var customFields = (st.options && st.options.fields) || {};
        var extraReadable = Object.keys(customFields).filter(function (k) { return knownKeys.indexOf(k) < 0; }).map(function (k) {
          var val = task[k];
          var cHtml = val === true ? checkboxHtml(true) : val === false ? checkboxHtml(false) : (val !== null && val !== undefined && val !== "" ? (customFields[k].type === "url" && /^https?:/i.test(String(val)) ? editableUrlHtml(k, String(val), String(val)) : esc(Array.isArray(val) ? val.join(", ") : String(val))) : "");
          return row(customFields[k].name, cHtml, hasValue(val), { icon: "sliders", key: k });
        }).join("");
        var marketing = (detailsPending ? "" : row("TikTok", d.tiktok_link ? editableUrlHtml("tiktok_link", d.tiktok_link, d.tiktok_link) : "", hasValue(d.tiktok_link), { icon: "megaphone", span: true, key: "tiktok_link" }) + row("Shopee", d.shopee_link ? editableUrlHtml("shopee_link", d.shopee_link, d.shopee_link) : "", hasValue(d.shopee_link), { icon: "package", span: true, key: "shopee_link" }));
        var production = row(t("field.htmlForm"), detailsPending ? pending() : checkboxHtml(task.html_order_form), detailsPending || task.html_order_form !== null && task.html_order_form !== undefined, { icon: "checkCircle", key: "html_order_form" }) +
          row(t("field.pixelForm"), detailsPending ? pending() : checkboxHtml(task.pixel_order_form), detailsPending || task.pixel_order_form !== null && task.pixel_order_form !== undefined, { icon: "checkCircle", key: "pixel_order_form" }) +
          row("Request sample", detailsPending ? pending() : checkboxHtml(task.request_sample), detailsPending || task.request_sample !== null && task.request_sample !== undefined, { icon: "checkCircle", key: "request_sample" }) +
          row(t("field.stateStatus"), esc(task.state_status), hasValue(task.state_status), { icon: "wrench", key: "state_status" });
        var dates = row(t("field.created"), esc(task.date_created ? U.formatDateTime(task.date_created) : ""), hasValue(task.date_created), { icon: "clock" }) +
          row(t("col.updated"), esc(task.date_updated ? U.formatDateTime(task.date_updated) : ""), hasValue(task.date_updated), { icon: "clock" }) +
          (detailsPending ? "" : row(t("ed.startDate"), esc(d.start_date ? U.formatDate(d.start_date) : ""), hasValue(d.start_date), { icon: "clock", key: "start_date" }) + row(t("ed.dueDate"), esc(d.due_date ? U.formatDate(d.due_date) : ""), hasValue(d.due_date), { icon: "clock", key: "due_date" }));
        mainBody = section(t("task.sections.overview") || "Product Overview", overview, "package") +
          section(t("task.sections.brief") || "Product Brief", brief, "message") +
          section(t("task.sections.packages") || "Packages and Pricing", packages, "package") +
          section(t("task.sections.links") || "Website Links", links, "globe") +
          section(t("task.sections.marketing") || "Marketing Resources", marketing, "megaphone") +
          section(t("task.sections.production") || "Production Requirements", production, "wrench") +
          (extraReadable ? section(t("ed.moreFields"), extraReadable, "sliders") : "") +
          section(t("task.sections.additional") || "Additional Information", dates, "clock") +
          renderActivitySection();
      }

      var backWarn = st.editing ? ' data-back-edit="1"' : " data-back";
      var nameOpen = st.inlineKey === "name";
      var nameHtml = nameOpen ? '<span class="td-inline-head is-inline-editing" data-key="name">' + inlineEditorHtml("name") + "</span>"
        : canInline("name") ? '<h2 class="page-title td-name" data-inline-open="name" data-key="name" title="' + esc(t("inline.editName")) + '">' + esc(task.name) + '<button type="button" class="td-inline-btn" data-inline-open="name" title="' + esc(t("ed.inlineEdit")) + '" aria-label="' + esc(t("ed.inlineEdit") + " " + t("field.product")) + '">' + U.icon("edit", "icon-xs") + "</button></h2>"
        : '<h2 class="page-title">' + esc(task.name) + "</h2>";
      var statusHtml = canInline("status") ? '<button type="button" class="status-pick" data-inline-open="status" data-key="status" aria-haspopup="listbox" title="' + esc(t("inline.changeStatus")) + '">' + M.status(task) + '<span class="status-caret" aria-hidden="true">▾</span></button>' : M.status(task);
      var html = (inModal ? (st.editing ? renderEditBar() : "") : '<a class="back-link" href="websites.html"' + backWarn + '>' + U.icon("arrowLeft", "icon-sm") + "<span>" + esc(t("task.back")) + "</span></a>" + (st.editing ? renderEditBar() : "")) +
        (inModal ? '<header class="tw-head"><div class="tw-head-main">' + nameHtml + '<div class="row-xs row-wrap">' + statusHtml + (task.sku ? '<span class="tw-sku t-mono">' + esc(task.sku) + "</span>" : "") + "</div></div>" +
          '<div class="row-xs tw-head-actions">' + (cu ? '<a class="btn btn-sm btn-secondary" href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer">' + U.icon("external", "icon-sm") + "<span>" + esc(t("tasks.openInClickUp")) + "</span></a>" : "") +
          '<button type="button" class="icon-btn" id="tw-expand" title="' + esc(t("tw.expand")) + '" aria-label="' + esc(t("tw.expand")) + '" aria-pressed="false">' + U.icon("maximize", "icon-sm") + "</button>" +
          '<button type="button" class="icon-btn" id="tw-close" title="' + esc(t("tw.close")) + '" aria-label="' + esc(t("tw.close")) + '">' + U.icon("x", "icon-sm") + "</button></div></header>" : "") +
        '<div class="page-head detail-head td-head' + (inModal ? " tw-actions-row" : "") + '">' + (inModal ? "" : '<div class="page-title-block">' + nameHtml + '<div class="row-xs row-wrap">' + statusHtml + (task.niche ? '<span class="chip">' + esc(task.niche) + "</span>" : "") + (task.sku ? '<span class="t-meta">' + esc(task.sku) + "</span>" : "") + "</div></div>") +
        liveHtml() + '<div class="page-actions">' +
          (!st.editing && pvMarket ? '<a class="btn btn-secondary" href="' + esc(M.previewHref(task.id, pvMarket)) + '">' + U.icon("maximize", "icon-sm") + "<span>" + esc(t("nav.preview")) + "</span></a>" : "") +
          (!st.editing && cmpOk ? '<a class="btn btn-secondary" href="' + esc(U.buildUrl("compare.html", { id: task.id })) + '">' + U.icon("columns", "icon-sm") + "<span>" + esc(t("nav.compare")) + "</span></a>" : "") +
          (!st.editing && canHero ? '<button type="button" class="btn btn-secondary" id="td-img-manage">' + U.icon("image", "icon-sm") + "<span>" + esc(t("img.details")) + "</span></button>" : "") +
          (!st.editing && cu ? '<a class="btn btn-secondary" href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer">' + U.icon("external", "icon-sm") + "<span>" + esc(t("tasks.openInClickUp")) + "</span></a>" : "") +
          (!st.editing && FH.messages ? '<a class="btn btn-secondary" id="td-share" href="' + esc(FH.messages.hrefFor("", task.id, st.market)) + '">' + U.icon("message", "icon-sm") + "<span>" + esc(t("msg.shareTask")) + "</span></a>" : "") +
        "</div></div>" +
        (st.unsavedPrompt ? '<div class="note note-warn td-unsaved-bar" id="td-unsaved-bar" role="alert"><span>' + esc(t("inline.unsavedSwitch")) + '</span><div class="row-xs row-wrap"><button type="button" class="btn btn-xs btn-primary" data-unsaved="save">' + esc(t("common.save")) + '</button><button type="button" class="btn btn-xs btn-secondary" data-unsaved="discard">' + esc(t("inline.discard")) + '</button><button type="button" class="btn btn-xs btn-ghost" data-unsaved="stay">' + esc(t("inline.continue")) + '</button></div></div>' : "") +
        (!st.editing && !canEditThis && st.writeInfo && ctx.user.role === "admin" ? '<div class="note tasks-write-note" id="td-write-note">' + U.icon("lock", "icon-sm") + "<span><strong>" + esc(t("writecfg.whyTitle")) + "</strong> " + esc(M.writeReason(st.writeInfo)) + M.writeHelpHtml(st.writeInfo) + "</span></div>" : "") +
        '<div class="detail-grid"><div class="detail-side"><section class="panel td-hero-panel"><div class="panel-head"><h3>' + esc(t("task.hero")) + '</h3><div class="seg seg-sm"><button type="button" class="seg-btn' + (st.market === "MY" ? " is-active" : "") + '" data-dmarket="MY"' + (task.markets.MY.available ? "" : " disabled") + '>MY</button><button type="button" class="seg-btn' + (st.market === "SG" ? " is-active" : "") + '" data-dmarket="SG"' + (task.markets.SG.available ? "" : " disabled") + ">SG</button></div></div>" +
        '<div class="detail-hero">' + P.heroHtml(task, st.market, { full: true, eager: true, showFallbackLabel: true }) + '</div><div class="panel-foot t-meta">' + esc(t(P.heroStateMeta(task.markets[st.market].hero.state).key)) + (task.markets[st.market].hero.updated_at ? " · " + esc(U.formatDateTime(task.markets[st.market].hero.updated_at)) : "") + "</div></section>" +
        '<section class="panel td-people-panel"><div class="panel-head"><h3>' + esc(t("task.people")) + '</h3></div><div class="panel-body stack-8"><div class="td-person"><span class="t-label">' + esc(t("col.marketer")) + "</span>" + M.marketerHtml(task) + (task.marketers || []).filter(function (m) { return m.confirmed !== false; }).map(function (m) { return M.messageLink("m:" + m.key, m.name, task.id, st.market); }).join("") + '</div><div class="td-person"><span class="t-label">' + esc(t("col.websiteAssignee")) + "</span>" + M.websiteHtml(task) + M.websitePeople(task).map(function (p) { return M.messageLink(p.key, p.name, task.id, st.market); }).join("") + "</div></div></section></div>" +
        '<div class="detail-main">' + (!st.editing ? '<div class="td-toolbar"><span class="t-meta">' + U.icon("shield", "icon-xs") + " " + esc(st.options && st.options.canWrite ? t("inline.hint") : st.writeReason || t("task.readOnlyNote")) + '</span><div class="row-xs row-wrap">' +
          (st.options && st.options.canWrite && st.options.writableFields ? '<div class="popover-anchor"><button type="button" class="btn btn-xs btn-secondary" id="td-add-field"' + (st.addFieldOpen ? " disabled" : "") + '>+ ' + esc(t("ed.addField")) + '</button>' + (st.addFieldOpen ? '<div class="menu td-add-menu"><select class="select select-sm" id="td-add-field-select"><option value="">—</option>' + st.options.writableFields.filter(function (k) { return !hasValue((st.detail || task)[k]) && k !== "my_link" && k !== "sg_link"; }).map(function (k) { var lbl = (st.options.fields && st.options.fields[k] && st.options.fields[k].name) || k; return '<option value="' + esc(k) + '">' + esc(lbl) + "</option>"; }).join("") + '</select></div>' : "") + '</div>' : "") +
          '<button type="button" class="btn btn-xs btn-secondary" id="td-show-all" aria-pressed="' + String(st.showAll) + '">' + U.icon("sliders", "icon-xs") + "<span>" + esc(st.showAll ? t("td.hideEmpty") : t("td.showAll")) + "</span></button>" +
          (st.options && st.options.canWrite && st.options.writableFields ? '<button type="button" class="btn btn-xs btn-ghost" id="td-add-empty">' + U.icon("plus", "icon-xs") + "<span>" + esc(t("ed.addField")) + "</span></button>" : "") +
          "</div></div>" : "") +
        mainBody + (st.error && st.task ? '<div class="note note-warn">' + esc(U.errText(st.error)) + "</div>" : "") + "</div></div>";
      if (st.painted && root.firstChild && FH.fields && FH.fields.patchHtml) FH.fields.patchHtml(root, html); else root.innerHTML = html;
      st.painted = true;
    }

    /* Seeds the queue's confirmed values, so conflict baselines and background-sync protection are accurate.
       Refused automatically for any field that still has an unsent draft. */
    function seedServerValues() {
      if (!st.queue || !st.detail) return;
      var keys = (st.options && st.options.writableFields) || [];
      keys.forEach(function (k) { noteServerValue(k); });
    }
    /* Field metadata and permission do not wait for the task values, images, comments or activity. Choices that are already in
       memory are used at once; the server still decides about every single save. */
    function ensureOptions() {
      if (st.options || !FH.editor || !FH.editor.canEdit(ctx.user)) return;
      var known = FH.data.cachedOptions ? FH.data.cachedOptions(id) : null;
      if (known) { st.options = known; seedServerValues(); }
      FH.data.taskOptions(false, id).then(function (opts) { if (!st.alive || st.options === opts) return; st.options = opts; seedServerValues(); render(); }).catch(function () {});
    }
    function liveText() {
      var l = st.live, ago = l.lastOk ? Math.max(0, Math.round((Date.now() - l.lastOk) / 1000)) : -1;
      var time = ago < 0 ? t("live.never") : ago < 5 ? t("live.now") : ago < 60 ? t("live.seconds", { n: ago }) : U.relativeTime(new Date(l.lastOk).toISOString());
      return l.state === "ok" ? t("live.synced", { time: time }) : l.state === "retry" ? t("live.retry", { time: time }) : l.state === "gone" ? t("live.gone") : l.state === "paused" ? t("live.paused") : t("live.checking");
    }
    function liveHtml() { return '<span class="td-live" id="td-live" role="status" data-state="' + st.live.state + '">' + esc(liveText()) + "</span>"; }
    function drawLive() { var el = root.querySelector("#td-live"); if (!el) return; el.setAttribute("data-state", st.live.state); var x = liveText(); if (el.textContent !== x) el.textContent = x; }
    function onLive(evt) {
      if (!st.alive) return;
      st.live = { state: evt.type === "task" ? "ok" : evt.type, lastOk: evt.lastOk || st.live.lastOk };
      if (evt.type === "gone" && !st.gone) { st.gone = true; render(); }
      if (evt.type === "task") { var back = st.gone; st.gone = false; st.error = null; applyServerTask(evt.task); if (back) render(); }
      drawLive();
    }
    function loadDetail(force) {
      st.error = null;
      ensureOptions();
      FH.data.getTaskDetail(id, force).then(function (task) {
        if (!st.alive) return;
        takeTask(task);
        wantEdit = false; /* 2.6.6: no edit mode — every field edits in place with automatic saving. */
        if (!st.options && !st.writeReason && ctx.user.role === "admin" && FH.editor && !FH.editor.canEdit(ctx.user)) {
          FH.data.taskOptions().then(function (o) { st.writeReason = M.writeReason(o); st.writeInfo = st.writeReason ? o : null; if (st.writeReason && !st.editing) render(); }).catch(function () {});
        }
      }).catch(function (err) {
        if (!st.alive || (FH.data.isAuthError(err) && err.code !== "FORBIDDEN")) return;
        if (st.detail && st.live.state === "ok") return;               // ClickUp itself already answered
        st.error = err; render();
        /* 2.6.3: a task that ClickUp has but the snapshot has not collected yet (one created a moment ago) can still be edited:
           the list record is enough, and the server reads and validates the live task itself. */
        if (err && err.code === "NOT_FOUND" && st.task && FH.editor && FH.editor.canEdit(ctx.user)) {
          FH.data.taskOptions(false, id).then(function (opts) { if (opts && opts.canWrite) { st.options = opts; if (!st.editing) render(); } }).catch(function () {});
        }
      });
      if (FH.data.taskActivity) FH.data.taskActivity(id).then(function (res) { if (!st.alive) return; st.activity = (res && res.items) || []; render(); }).catch(function () {});
    }

    /* 2.6.6: the bulk edit mode (enterEditMode / exitEditMode / submitEdit) and its Save & Cancel bar were
       removed. Fields edit in place and save automatically, so there is no editing mode to enter or leave,
       and no global "Edit all fields" button exists any more. */

    function onEditInput(e) {
      if (!st.editing || !st.draft) return;
      var tEl = e.target;
      if (!tEl) return;
      var key = tEl.getAttribute("data-tde");
      if (key) {
        if (tEl.type === "checkbox") st.draft[key] = Boolean(tEl.checked);
        else st.draft[key] = tEl.value;
        if (st.fieldErrors[key]) delete st.fieldErrors[key];
        // Update dirty indicators + save bar without losing input focus!
        var wrap = tEl.closest(".td-edit-field");
        if (wrap && st.initial) {
          var isDirty = JSON.stringify(st.draft[key]) !== JSON.stringify(st.initial[key]);
          wrap.classList.toggle("is-dirty", isDirty);
          wrap.classList.remove("is-error");
          var errEl = wrap.querySelector(".td-field-err"); if (errEl) errEl.remove();
        }
        updateEditBarOnly();
        return;
      }
      var mk = tEl.getAttribute("data-tde-marketer");
      if (mk !== null) {
        var list = [];
        root.querySelectorAll("[data-tde-marketer]:checked").forEach(function (el) { list.push(el.value); });
        st.draft.marketerIds = list;
        updateEditBarOnly();
        return;
      }
      var who = tEl.getAttribute("data-tde-person");
      if (who) {
        var picked = [];
        root.querySelectorAll('[data-tde-person="' + who + '"]:checked').forEach(function (el) { picked.push(String(el.value)); });
        st.draft[who] = picked;
        updateEditBarOnly();
        return;
      }
      var lbl = tEl.getAttribute("data-tde-label");
      if (lbl) {
        var vals = [];
        root.querySelectorAll('[data-tde-label="' + lbl + '"]:checked').forEach(function (el) { vals.push(el.value); });
        st.draft[lbl] = vals;
        updateEditBarOnly();
      }
    }
    function updateEditBarOnly() {
      var bar = root.querySelector("#td-edit-bar");
      if (!bar || !st.draft || !st.initial) return;
      var count = Object.keys(computeChanges()).length;
      var statusEl = bar.querySelector(".td-edit-bar-status");
      if (statusEl && !st.saveMsg) statusEl.innerHTML = '<span class="t-meta">' + esc(count ? t("ed.unsavedCount", { n: count }) : t("ed.editModeHint")) + "</span>";
      var saveBtn = bar.querySelector("#td-save-edit");
      if (saveBtn) saveBtn.disabled = st.saving || (!count && !st.retryOnlyFields);
    }

    var beforeUnload = function (e) {
      if (st.editing && Object.keys(computeChanges()).length) { e.preventDefault(); e.returnValue = ""; }
    };
    window.addEventListener("beforeunload", beforeUnload);
    var navGuard = function () { return Boolean(pendingAutoSaves() || (st.inlineKey && hasInlineDraft())); };
    if (!inModal) FH.navGuard = navGuard;

    function onClick(e) {
      var b;
      if ((b = e.target.closest("[data-back-edit]"))) {
        if (Object.keys(computeChanges()).length && !window.confirm(t("ed.discardConfirm"))) { e.preventDefault(); return; }
        return;
      }
      if ((b = e.target.closest("[data-dmarket]")) && !b.disabled) { st.market = b.getAttribute("data-dmarket"); ctx.replaceQuery({ id: id, market: st.market }); render(); return; }
      if ((b = e.target.closest("[data-verify]"))) { b.disabled = true; FH.data.admin.verifyNow(id, b.getAttribute("data-verify")).then(function () { U.toast(t("admin.verifyDone"), "ok"); loadDetail(true); }).catch(function (err) { U.toast(U.errText(err), "error"); b.disabled = false; }); return; }
      if ((b = e.target.closest("[data-copy-url]"))) { e.preventDefault(); U.copyText(b.getAttribute("data-copy-url")).then(function (ok) { U.toast(ok ? t("common.copied") : t("common.copyFailed"), ok ? "ok" : "warn"); }); return; }
      if (e.target.closest("#td-img-manage")) { openImageModal(st.detail || st.task, st.market); return; }
      if (e.target.closest("#td-add-field")) { st.addFieldOpen = !st.addFieldOpen; render(); return; }
      if (e.target.closest("#tw-close")) { if (mod.close) mod.close(); return; }
      if ((b = e.target.closest("#tw-expand"))) {
        var tw = root.closest(".tw-modal"), full = !(tw && tw.classList.contains("is-full"));
        if (tw) tw.classList.toggle("is-full", full);
        b.setAttribute("aria-pressed", String(full)); b.title = t(full ? "tw.shrink" : "tw.expand"); b.setAttribute("aria-label", b.title);
        return;
      }
      if ((b = e.target.closest("[data-unsaved]"))) {
        var act = b.getAttribute("data-unsaved"), nextK = st.unsavedPrompt && st.unsavedPrompt.nextKey;
        st.unsavedPrompt = null;
        if (act === "stay") { render(); inlineFocus(); return; }
        if (act === "discard") { st.inlineKey = null; st.inlineValue = null; st.inlineOriginal = null; if (nextK) openInlineConfirmed(nextK); else render(); return; }
        if (act === "save") { saveInline().then(function (ok) { if (ok && nextK && st.alive) openInlineConfirmed(nextK); }); return; }
      }
      if (e.target.closest("#td-activity-toggle")) {
        e.preventDefault();
        st.commentsOpen = !st.commentsOpen;
        if (st.commentsOpen && !st.comments && !st.commentsLoading) loadComments();
        if (!st.inlineKey) render();
        return;
      }
      if (e.target.closest("#td-cm-post")) {
        if (st.commentSaving) return;
        var inpCm = root.querySelector("#td-cm-input"), txtCm = inpCm ? inpCm.value.trim() : st.commentDraft.trim();
        if (!txtCm) { st.commentError = t("cm.emptyError"); render(); return; }
        st.commentDraft = txtCm; st.commentSaving = true; st.commentError = null; render();
        FH.data.addTaskComment(id, txtCm).then(function (res) {
          if (!st.alive) return;
          st.commentSaving = false; st.commentDraft = "";
          if (res && res.comment && st.comments && Array.isArray(st.comments.comments)) st.comments.comments.unshift(res.comment);
          render();
        }).catch(function (err) {
          if (!st.alive) return;
          st.commentSaving = false; st.commentError = (err && err.message) || U.errText(err);
          render();
        });
        return;
      }
      if ((b = e.target.closest("[data-inline-retry]"))) { retryInline(b.getAttribute("data-inline-retry")); return; }
      if ((b = e.target.closest("[data-conf-keep]"))) { keepMine(b.getAttribute("data-conf-keep")); return; }
      if ((b = e.target.closest("[data-recover-hero]"))) {
        b.disabled = true;
        FH.data.admin.recoverHero(id, b.getAttribute("data-recover-hero")).then(function () { U.toast(t("ah.recoverStarted"), "ok"); loadDetail(true); }).catch(function (err) { b.disabled = false; U.toast(t("ah.recoverFailed") + ": " + ((err && err.message) || U.errText(err)), "error"); });
        return;
      }
      if ((b = e.target.closest("[data-inline-reload]"))) {
        var rk = b.getAttribute("data-inline-reload");
        if (rk) { useRemote(rk); return; }
        if (rk) setKeyStatus(rk, null);
        st.inlineKey = null; st.inlineValue = null; st.inlineOriginal = null; st.inlineStatus = null; loadDetail(true); return;
      }
      if ((b = e.target.closest("[data-inline-open]")) && !e.target.closest("a, summary, label, input, select, textarea, [data-inline-retry], [data-inline-reload]")) { startInline(b.getAttribute("data-inline-open"), b); return; }
      if (e.target.closest("#td-cancel-edit")) { exitEditMode(false); return; }
      if (e.target.closest("#td-save-edit")) { submitEdit(false); return; }
      if (e.target.closest("#td-conflict-force")) { submitEdit(true); return; }
      if (e.target.closest("#td-conflict-reload")) { exitEditMode(true); loadDetail(true); return; }
      if (e.target.closest("#td-show-all")) { toggleShowAll(); return; }
      if (e.target.closest("#td-add-empty")) {
        var empties = (st.options && st.options.writableFields || []).filter(function (k) { return !hasValue((st.detail || task)[k]) && k !== "my_link" && k !== "sg_link"; });
        if (!empties.length) { U.toast(t("td.noEmptyFields")); return; }
        if (!st.showAll) toggleShowAll();
        return;
      }
    }
    function onWritten(e) {
      if (!e || !e.detail || String(e.detail.taskId) !== String(id)) return;
      /* A write from elsewhere must never replace what the user is typing right now. */
      if (e.detail.task) applyServerTask(e.detail.task); else if (st.watch) st.watch.kick();
    }
    function onInlineInput(e) {
      var cm = e.target && e.target.closest ? e.target.closest("#td-cm-input") : null;
      if (cm) { st.commentDraft = cm.value; return; }
      if (!st.inlineKey || inlineMode(st.inlineKey) === "picker") return;
      var ctrl = e.target && e.target.closest ? e.target.closest("#fh-inline-input") : null;
      if (!ctrl) return;
      st.inlineValue = ctrl.value;
      if (e.isComposing || st.composing) return;             // an unfinished IME composition is not a value yet
      scheduleAutoSave(st.inlineKey);
    }
    function onComposition(e) { st.composing = e.type === "compositionstart"; if (!st.composing) onInlineInput({ target: e.target }); }
    function onKeyDown(e) {
      if (!st.inlineKey || inlineMode(st.inlineKey) === "picker" || e.isComposing || st.composing || e.keyCode === 229) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); discardAutoSave(st.inlineKey); cancelInline(true); return; }
      if (e.key !== "Enter") return;
      var ctrl = root.querySelector("#fh-inline-input");
      if (!ctrl || document.activeElement !== ctrl) return;
      if (inlineMode(st.inlineKey) === "area" && !(e.metaKey || e.ctrlKey)) return;      // a line break, not a save
      e.preventDefault();
      if (!hasInlineDraft() && !pendingFor(st.inlineKey) && !inlineBusy(st.inlineKey)) { cancelInline(true); return; }
      st.closeOnSave = st.inlineKey; flushAutoSave(st.inlineKey);
    }
    /* Leaving the field flushes any valid pending edit; an invalid value is kept as a draft. */
    function onFocusOut(e) {
      if (!st.inlineKey || inlineMode(st.inlineKey) === "picker") return;
      var form = root.querySelector(".td-inline-form");
      if (!form || !form.contains(e.target) || (e.relatedTarget && form.contains(e.relatedTarget))) return;
      var key = st.inlineKey;
      /* Judged after the focus really moved: switching to another window leaves the editor as it is. */
      setTimeout(function () {
        if (!st.alive || st.inlineKey !== key || (document.activeElement && form.contains(document.activeElement))) return;
        if (!hasInlineDraft() && !pendingFor(key) && !inlineBusy(key)) { cancelInline(true); return; }
        st.closeOnSave = key;
        if (!st.conf[key]) flushAutoSave(key);
      }, 0);
    }
    root.addEventListener("click", onClick);
    root.addEventListener("keydown", onKeyDown);
    root.addEventListener("input", onEditInput);
    root.addEventListener("input", onInlineInput);
    root.addEventListener("change", function (e) { if (e.target && e.target.id === "td-add-field-select" && e.target.value) { startInline(e.target.value); return; } if (e.target && e.target.id === "fh-inline-input" && (inlineDateKey(st.inlineKey) || inlineNumberKey(st.inlineKey))) { st.inlineValue = e.target.value; flushAutoSave(st.inlineKey); return; } onEditInput(e); });
    root.addEventListener("focusout", onFocusOut, true);
    root.addEventListener("compositionstart", onComposition);
    root.addEventListener("compositionend", onComposition);
    document.addEventListener("fh:task-written", onWritten);
    if (!id) { st.error = new FH.data.ApiError("NOT_FOUND", 404, "Missing task"); render(); return {}; }
    ensureOptions();
    render();
    loadDetail(false);
    if (FH.data.watchTask) { st.watch = FH.data.watchTask(id, onLive); st.liveTimer = setInterval(drawLive, 5000); }
    function hasUnsaved() {
      return Boolean(pendingAutoSaves() || (st.inlineKey && inlineMode(st.inlineKey) !== "picker" && JSON.stringify(readInlineValue(st.inlineKey)) !== JSON.stringify(st.inlineOriginal)));
    }
    /* 2.6.6 + audit §4: a field with an unsent, in-flight or failed automatic save is a real pending change, so
       closing the task asks first instead of silently losing it. */
    function pendingAutoSaves() {
      if (st.queue && st.queue.hasPending()) return true;
      var keys = Object.keys(st.inlineStatuses || {});
      for (var i = 0; i < keys.length; i += 1) { var f = st.inlineStatuses[keys[i]]; if (f && (f.state === "dirty" || f.state === "saving" || f.state === "error" || f.state === "conflict")) return true; }
      return Boolean(st.autoQueued && Object.keys(st.autoQueued).length);
    }
    function pendingFieldKeys() { return st.queue ? st.queue.pendingKeys() : []; }
    return {
      onData: function (evt) {
        if (evt.type !== "data" || evt.changed.indexOf(id) < 0) return;
        /* 2.6.3 + 2.6.6 audit §4: a field being edited, or one with an unsent automatic save, is never replaced by a
           background refresh. The queue itself also refuses a server value while a draft is pending. */
        if (!evt.live && st.watch) st.watch.kick();          // merged per field by takeTask; an open draft never blocks the rest
      },
      onLang: render,
      hasUnsaved: hasUnsaved,
      /* The person chose to discard: drafts that were not sent yet, failed or are held by a conflict are not written. */
      dropDrafts: function () { if (st.queue) st.queue.pendingKeys().forEach(function (k) { st.queue.discard(k); }); },
      cancelActiveEdit: function () { if (st.inlineKey && inlineMode(st.inlineKey) !== "picker") { return cancelInline(false) !== false; } return false; },
      refresh: function () { loadDetail(true); },
      destroy: function () {
        /* Flush any valid pending edit before the view goes away, so closing a task never loses confirmed work. */
        if (st.queue) { try { st.queue.flushAll(); } catch (e) {} }
        st.alive = false;
        if (st.watch) st.watch.stop();
        clearInterval(st.liveTimer);
        Object.keys(st.savedTimers || {}).forEach(function (k) { clearTimeout(st.savedTimers[k]); });
        Object.keys(st.autoTimers || {}).forEach(function (k) { clearTimeout(st.autoTimers[k]); });
        window.removeEventListener("beforeunload", beforeUnload);
        if (FH.navGuard === navGuard) FH.navGuard = null;
        root.removeEventListener("click", onClick);
        root.removeEventListener("keydown", onKeyDown);
        root.removeEventListener("input", onEditInput);
        root.removeEventListener("input", onInlineInput);
        root.removeEventListener("change", onEditInput);
        document.removeEventListener("fh:task-written", onWritten);
      }
    };
  }

  /* ---------------- 2.6.3 unified task workspace modal ----------------
     One controller for every place a task can be opened. The same task details view is mounted inside it, so the page behind
     keeps its filters, sorting and scroll position, and every field can be edited in place. The standalone task-details page
     stays for direct links. */
  var TM = { el: null, inst: null, opener: null, pushed: false, onKey: null, taskId: null, market: "", popBound: false };
  function tmOpen() { return Boolean(TM.el && TM.el.isConnected); }
  function stripTaskParams() {
    try {
      var q = new URLSearchParams(window.location.search);
      if (!q.has("task") && !q.has("taskMarket")) return;
      q.delete("task"); q.delete("taskMarket");
      var qs = q.toString();
      history.replaceState({ fh: true }, "", window.location.pathname + (qs ? "?" + qs : ""));
    } catch (e) {}
  }
  function bindGlobalModalPop() {
    if (TM.popBound || typeof window.addEventListener !== "function") return;
    TM.popBound = true;
    window.addEventListener("popstate", function () {
      var q = new URLSearchParams(window.location.search), want = q.get("task") || "", wantMkt = q.get("taskMarket") || "";
      if (!want && tmOpen()) {
        if (TM.inst && TM.inst.hasUnsaved && TM.inst.hasUnsaved() && !window.confirm(t("ed.discardConfirm"))) {
          try {
            q.set("task", TM.taskId || "");
            if (TM.market) q.set("taskMarket", TM.market);
            history.pushState({ fh: true, fhTask: TM.taskId }, "", window.location.pathname + "?" + q.toString());
            TM.pushed = true;
          } catch (e) {}
          return;
        }
        closeTaskModal(true, { fromPop: true });
      } else if (want && (!tmOpen() || TM.taskId !== want)) {
        openTaskModal(want, wantMkt, { noHistory: true });
      }
    });
  }
  function closeTaskModal(force, copts) {
    copts = copts || {};
    if (!tmOpen()) return true;
    if (!force && TM.inst && TM.inst.hasUnsaved && TM.inst.hasUnsaved() && !window.confirm(t("ed.discardConfirm"))) return false;
    var inst = TM.inst, wasPushed = TM.pushed, opener = TM.opener, tid = TM.taskId, asked = TM.askedClose;
    TM.askedClose = false;
    TM.inst = null; TM.pushed = false; TM.opener = null; TM.taskId = null; TM.market = "";
    try { if (inst && inst.destroy) inst.destroy(); } catch (e) {}
    if (TM.onKey) document.removeEventListener("keydown", TM.onKey, true);
    if (TM.el && TM.el.parentNode) TM.el.parentNode.removeChild(TM.el);
    TM.el = null;
    document.documentElement.classList.remove("tw-open");
    M.closePicker();
    if (!copts.keepUrl && !copts.fromPop) {
      if ((!force || asked) && wasPushed) { try { history.back(); } catch (e) { stripTaskParams(); } }
      else stripTaskParams();
    } else if (!copts.keepUrl && !wasPushed && copts.fromPop) {
      stripTaskParams();
    }
    setTimeout(function () {
      var target = opener && opener.isConnected ? opener : (tid ? document.querySelector('[data-fh-row="' + tid + '"] [data-fh-open], [data-fh-card="' + tid + '"], [data-id="' + tid + '"] a.product-cell, [data-id="' + tid + '"] .d-title, [data-id="' + tid + '"] .d-details-btn, [data-id="' + tid + '"] .g-media, [data-id="' + tid + '"] .pf-project-media, [data-id="' + tid + '"] a, a[href*="task=' + tid + '"]') : null);
      if (target && target.focus) { try { target.focus({ preventScroll: true }); } catch (e) {} }
    }, 10);
    return true;
  }
  function tmRequestClose(force) {
    if (!force && tmOpen() && TM.inst && TM.inst.cancelActiveEdit && TM.inst.cancelActiveEdit()) return false;
    return closeTaskModal(force);
  }
  function tmActionClose(force) {
    if (!force && TM.inst && TM.inst.hasUnsaved && TM.inst.hasUnsaved()) {
      if (!window.confirm(t("ed.discardConfirm"))) return false;
      if (TM.inst.dropDrafts) TM.inst.dropDrafts();
      force = true; TM.askedClose = true;
    }
    return closeTaskModal(force);
  }
  function openTaskModal(taskOrId, market, mopts) {
    mopts = mopts || {};
    bindGlobalModalPop();
    if (!FH.data || !FH.data.getState || !FH.data.getState().user) return;
    var id = taskOrId && typeof taskOrId === "object" ? U.cleanId(taskOrId.id || "") : U.cleanId(taskOrId || "");
    if (!id) return;
    var replacing = tmOpen();
    if (replacing && TM.taskId === id && !market) return;
    if (replacing) closeTaskModal(true, { keepUrl: true });
    TM.opener = mopts.opener || (document.activeElement && document.activeElement !== document.body ? document.activeElement : null);
    var back = document.createElement("div");
    back.className = "tw-backdrop"; back.setAttribute("data-tw-backdrop", "");
    back.innerHTML = '<section class="tw-modal" role="dialog" aria-modal="true" aria-label="' + esc(t("task.workspace")) + '" tabindex="-1"><div class="tw-body" id="tw-body"></div></section>';
    document.body.appendChild(back);
    TM.el = back; TM.taskId = id; TM.market = market || ""; document.documentElement.classList.add("tw-open");
    var params = new URLSearchParams(); params.set("id", id); if (market) params.set("market", market);
    var modalCtx = {
      user: FH.data.getState().user, params: params,
      replaceQuery: function () {}, requireData: function () { return Promise.resolve(); },
      navigate: function (h) { if (FH.shell) FH.shell.navigate(h); }, href: function (pg, q) { return U.buildUrl(pg, q || {}); }
    };
    TM.inst = mountTaskDetails(back.querySelector("#tw-body"), modalCtx, { modal: true, close: function () { tmActionClose(false); } });
    back.addEventListener("mousedown", function (e) { if (e.target === back) tmActionClose(false); });
    back.addEventListener("click", function (e) {
      var a = e.target.closest("a[href]"); if (!a || a.target === "_blank") return;
      if (/^[^:]*((preview|compare|websites|tasks|team|messages|settings|dashboard)\.html)/.test(a.getAttribute("href") || "")) closeTaskModal(true, { keepUrl: true });
    });
    TM.onKey = function (e) {
      if (!tmOpen()) return;
      if (document.querySelector(".pick-pop")) return;
      if (e.key === "Escape") { if (e.defaultPrevented) return; e.preventDefault(); e.stopPropagation(); tmRequestClose(false); return; }
      if (e.key !== "Tab") return;
      var f = TM.el.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1], act = document.activeElement;
      if (!TM.el.contains(act)) { e.preventDefault(); first.focus(); return; }
      if (e.shiftKey && act === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && act === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", TM.onKey, true);
    if (!mopts.noHistory) {
      try {
        var q2 = new URLSearchParams(window.location.search);
        var alreadySame = q2.get("task") === id && (q2.get("taskMarket") || "") === (market || "");
        if (!alreadySame) {
          q2.set("task", id);
          if (market) q2.set("taskMarket", market); else q2.delete("taskMarket");
          if (replacing) history.replaceState({ fh: true, fhTask: id }, "", window.location.pathname + "?" + q2.toString());
          else { history.pushState({ fh: true, fhTask: id }, "", window.location.pathname + "?" + q2.toString()); TM.pushed = true; }
        }
      } catch (e) {}
    }
    setTimeout(function () { var m = back.querySelector(".tw-modal"); if (m) { try { m.focus(); } catch (e) {} } }, 0);
    document.dispatchEvent(new CustomEvent("fh:task-modal-open", { detail: { id: id } }));
  }
  function restoreFromUrl() {
    bindGlobalModalPop();
    try {
      var q = new URLSearchParams(window.location.search), id = q.get("task") || "";
      if (id && !tmOpen()) openTaskModal(id, q.get("taskMarket") || "", { noHistory: true });
    } catch (e) {}
  }
  bindGlobalModalPop();
  FH.taskModal = { open: openTaskModal, close: function (force) { return tmActionClose(Boolean(force)); }, isOpen: tmOpen, restoreFromUrl: restoreFromUrl };

  /* ---------------- preview and compare routes ---------------- */
  function mountPreviewPage(root, ctx) {
    var id = U.cleanId(ctx.params.get("id") || ""), inst = null;
    function start(task) { if (inst) inst.destroy(); inst = P.mountPreview(root, task, { employee: true, onMarket: function (m) { ctx.replaceQuery({ id: task.id, market: m }); } }); }
    var cached = FH.data.getTaskById(id);
    if (cached) start(cached);
    else {
      root.innerHTML = U.skeletonRows(4);
      FH.data.getTaskDetail(id).then(start).catch(function (err) {
        if (FH.data.isAuthError(err) && err.code !== "FORBIDDEN") return;
        root.innerHTML = M.empty(err.code === "NOT_FOUND" ? "layers" : "wifiOff", err.code === "NOT_FOUND" ? t("task.missing") : t("error.connection"), err.code === "NOT_FOUND" ? t("task.missingCopy") : U.errText(err), '<a class="btn btn-secondary" href="websites.html">' + esc(t("page.websites")) + "</a>");
      });
    }
    return {
      onData: function (evt) { if (inst && evt.type === "data" && evt.changed.indexOf(id) >= 0) inst.update(FH.data.getTaskById(id)); },
      onLang: function () { var task = FH.data.getTaskById(id) || null; if (task) start(task); else FH.data.getTaskDetail(id).then(start).catch(function () {}); },
      destroy: function () { if (inst) inst.destroy(); }
    };
  }
  function mountComparePage(root, ctx) {
    var inst = null;
    var idsParam = ctx.params.get("ids") || "", idParam = ctx.params.get("id") || "";
    var initial = idsParam || idParam || cmpSel.read().join(",");
    function start() {
      var tasks = sortTasks(FH.data.getTasks().filter(function (x) { return FH.eligibility.compareItemEligible(x).ok; }), "name");
      if (inst) inst.destroy();
      inst = P.mountCompare(root, tasks, initial, {
        employee: true,
        onChange: function (slots) {
          var uniq = []; slots.forEach(function (s) { if (uniq.indexOf(s.id) < 0) uniq.push(s.id); });
          if (slots.length === 2 && slots[0].id === slots[1].id) ctx.replaceQuery({ id: slots[0].id });
          else if (uniq.length) ctx.replaceQuery({ ids: slots.map(function (s) { return s.id; }).join(",") });
        }
      });
    }
    waitForData(root, ctx, t("compare.title"), start);
    return {
      onData: function (evt) { if (evt.type === "data" && evt.first) start(); else if (inst && evt.type === "data") inst.setTasks(sortTasks(FH.data.getTasks().filter(function (x) { return FH.eligibility.compareItemEligible(x).ok; }), "name")); },
      onLang: function () { if (FH.data.getState().loaded) start(); },
      destroy: function () { if (inst) inst.destroy(); }
    };
  }

  Object.assign(FH.pages = FH.pages || {}, {
    gallery: { title: "gallery.title", keepAlive: true, mount: mountGallery },
    dashboard: { title: "page.dashboard", keepAlive: true, mount: mountDashboard },
    websites: { title: "page.websites", keepAlive: true, mount: directoryPage("websites") },
    tasks: { title: "page.tasks", keepAlive: true, mount: directoryPage("tasks") },
    "task-details": { title: "page.taskDetails", mount: mountTaskDetails },
    preview: { title: "preview.title", mount: mountPreviewPage },
    compare: { title: "nav.compare", mount: mountComparePage }
  });
  FH.directory = { matches: matches, sortTasks: sortTasks, readFilters: readFilters, filterQuery: filterQuery };
  /* 2.6.6: the conventional table stays available as the "Table" view of the Tasks workspace. */
  FH.directoryPage = directoryPage;
})(window);
