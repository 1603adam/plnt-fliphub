/* PLNT FlipHub 2.6.6 — Tasks workspace: split-panel List (default), Board and Table.
   Replaces the 2.6.6 accordion layout, which pushed every other status group off screen once a group with
   hundreds of tasks was expanded (942-task dataset): a persistent left workflow navigation replaces it, so
   Running/Pause/Ready stay reachable inside a status with 300+ tasks.
   - one Killed navigation item (the two duplicated "Show killed tasks" controls are gone);
   - fast local search index (name, SKU, domain, URL, marketer, assignee, category), ranked and debounced;
   - bounded rendering: rows are added in chunks while scrolling, so the DOM never holds 942 rows;
   - filters, selected status, view and scroll position survive opening/closing a task and switching views. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var doc = window.document;
  var U = FH.util || {};
  var esc = U.escapeHtml || function (v) { return String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); };
  var t = function (k, v) { return FH.i18n ? FH.i18n.t(k, v) : k; };
  var S = FH.status, F = FH.fields;
  var STORAGE_VIEW = "fliphub.view.tasks";
  var PAGE = 60;                                  // rows rendered per chunk
  function personName(raw) { return (FH.people && FH.people.formatName ? FH.people.formatName(raw) : raw) || raw; }
  function canCreate(user) { return Boolean(user && (user.canCreateTask === true || (user.canCreateTask === undefined && user.role === "admin"))); }

  function readView() { var v = FH.storage.read(STORAGE_VIEW); return v === "board" || v === "table" ? v : "list"; }
  function writeView(v) { try { FH.storage.write(STORAGE_VIEW, v); } catch (e) {} }

  /* ============================== search index (2.6.6 §4) ============================== */
  function norm(v) { return String(v === null || v === undefined ? "" : v).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
  function hostOf(url) { try { return new URL(url).hostname.replace(/^www\./, "").toLowerCase(); } catch (e) { return ""; } }
  var indexCache = { stamp: 0, rows: null };
  function index() {
    var tasks = FH.data.getTasks() || [];
    var stamp = (FH.data.getRevision ? FH.data.getRevision() : 0) + ":" + tasks.length + ":" + (tasks[0] ? tasks[0].id + (tasks[0].updatedMs || 0) : "");
    if (indexCache.rows && indexCache.stamp === stamp) return indexCache.rows;
    var rows = tasks.map(function (tk) {
      var mk = tk.marketers || [], web = tk.website_assignees || [];
      var urls = [];
      ["MY", "SG"].forEach(function (m) { var x = tk.markets && tk.markets[m]; if (x && x.url) urls.push(x.url); });
      var name = norm(tk.name), sku = norm(tk.sku);
      var extra = [norm(tk.niche), norm(tk.category), norm(tk.state_status)].concat(
        mk.map(function (m) { return norm(personName(m.name) || m.key); }),
        web.map(function (u) { return norm(personName(u.name) || u.username); }),
        urls.map(hostOf),
        urls.map(norm)
      ).filter(Boolean);
      return { task: tk, name: name, sku: sku, extra: extra, all: [name, sku].concat(extra).join(" ") };
    });
    indexCache = { stamp: stamp, rows: rows };
    return rows;
  }
  function tokens(q) { return norm(q).split(" ").filter(Boolean); }
  /* Ranked match: 0 exact name/SKU, 1 name prefix, 2 name/SKU phrase, 3 other-field phrase, 4 token match. */
  function score(entry, phrases, toks) {
    for (var i = 0; i < phrases.length; i += 1) {
      var p = phrases[i];
      if (entry.name === p || entry.sku === p) return 0;
      if (entry.name.indexOf(p) === 0) return 1;
      if (entry.name.indexOf(p) >= 0 || entry.sku.indexOf(p) >= 0) return 2;
    }
    for (var j = 0; j < phrases.length; j += 1) {
      for (var k = 0; k < entry.extra.length; k += 1) if (entry.extra[k].indexOf(phrases[j]) >= 0) return 3;
    }
    for (var n = 0; n < toks.length; n += 1) if (entry.all.indexOf(toks[n]) < 0) return -1;
    return 4;
  }
  function search(query, base) {
    var phrases = tokens(query);
    if (!phrases.length) return null;
    var toks = phrases, out = [], seen = Object.create(null);
    (base || index()).forEach(function (e) {
      var sc = score(e, phrases, toks);
      if (sc < 0) return;
      var key = e.task.id;
      if (seen[key]) return;
      seen[key] = true;
      out.push({ task: e.task, score: sc });
    });
    out.sort(function (a, b) { return a.score - b.score || (b.task.updatedMs || 0) - (a.task.updatedMs || 0); });
    return out.map(function (x) { return x.task; });
  }

  /* ============================== filters (shared pipeline) ============================== */
  var D = function () { return FH.directory || {}; };
  function readFilters(scopeKey, defaults, params) {
    var d = D();
    return Object.assign({}, defaults, d.readFilters ? d.readFilters(scopeKey, defaults, params) : {});
  }
  function isArchivedStatus(task) { var k = S.key(task.status); return k === "KILL" || k === "COMPLETE"; }
  function applyFilters(kind, f, user) {
    var tasks = FH.data.getTasks() || [], scope = kind === "websites" ? "websites" : "tasks", d = D();
    var noneAssignee = f.assignee === "__none__";
    var ff = Object.assign({}, f, { status: "" });
    if (noneAssignee) ff.assignee = "";
    var list = d.matches ? tasks.filter(function (tk) { return d.matches(tk, ff, user, scope); }) : tasks.slice();
    if (noneAssignee) list = list.filter(function (tk) { return !(tk.website_assignees || []).length; });
    if (f.market === "MY" || f.market === "SG") list = list.filter(function (tk) { var x = tk.markets && tk.markets[f.market]; return Boolean(x && (x.url || x.available)); });
    if (f.urgent) list = list.filter(S.isUrgentUnassigned);
    var found = null;
    if (String(f.q || "").trim()) {
      found = search(f.q, index());
      var byId = Object.create(null);
      found.forEach(function (tk) { byId[tk.id] = true; });
      list = found.filter(function (tk) { return list.some(function (x) { return x.id === tk.id; }); });
    } else list = sorted(list, f.sort);
    return list;
  }
  /* "priority" is the default order: requests ranked by urgency, every other status newest first. */
  function sorted(list, sort) {
    var d = D();
    if (d.sortTasks) return d.sortTasks(list, sort);
    list = list.slice().sort(function (a, b) { return (b.updatedMs || 0) - (a.updatedMs || 0); });
    return sort === "priority" ? S.orderDefault(list) : list;
  }
  /* One number for every view: urgent + unassigned requests under the other active filters. */
  function urgentCount(kind, f, user) { return applyFilters(kind, Object.assign({}, f, { urgent: false, status: "" }), user).filter(S.isUrgentUnassigned).length; }
  function scopeList(list, status) {
    if (!status) return list.filter(function (tk) { return !isArchivedStatus(tk); });
    return list.filter(function (tk) { return S.key(tk.status) === S.key(status); });
  }
  function countsOf(list) {
    var map = Object.create(null);
    S.distribution(list).forEach(function (d) { map[d.status] = d.count; });
    map.__all = list.filter(function (tk) { return !isArchivedStatus(tk); }).length;
    map.KILL = map.KILL || 0;
    map.COMPLETE = map.COMPLETE || 0;
    return map;
  }

  /* ============================== shared row/card fragments ============================== */
  function bestHero(task) {
    var m = task.markets || {}, src = "";
    ["MY", "SG"].some(function (k) {
      var x = m[k];
      if (!x || !x.hero || x.hero.state !== "available") return false;
      src = x.hero.thumb_url || x.hero.hero_url || "";
      if (src && U.sameOriginPath) src = U.sameOriginPath(src);
      return Boolean(src);
    });
    return src;
  }
  function thumb(task) {
    var src = bestHero(task);
    return src ? '<span class="fh-thumb"><img src="' + esc(src) + '" alt="" loading="lazy" decoding="async"></span>'
      : '<span class="fh-thumb is-empty" aria-hidden="true">' + (U.icon ? U.icon("package", "icon-xs") : "") + "</span>";
  }
  function marketerOf(task) { return (task.marketers || []).filter(function (m) { return m.confirmed !== false; }).map(function (m) { return personName(m.name); }).join(", "); }
  function peopleOf(task) { return (task.website_assignees || []).map(function (u) { return personName(u.name || u.username || String(u.id)); }).join(", "); }
  function marketDots(task) {
    return '<span class="fh-mkts">' + ["MY", "SG"].map(function (m) {
      var mk = task.markets && task.markets[m], on = Boolean(mk && mk.available);
      return '<span class="fh-mkt' + (on ? " is-on" : "") + '" title="' + esc(m + (on ? "" : " · " + t("health.noUrl"))) + '">' + m + "</span>";
    }).join("") + "</span>";
  }
  function prio(task) {
    return S.priorityChip(task) + S.unassignedChip(task);
  }
  function updated(task) {
    var ms = task.updatedMs || Date.parse(task.date_updated || 0);
    if (!ms) return "";
    try { return U.relativeTime(new Date(ms).toISOString()); } catch (e) { return ""; }
  }
  function rowHtml(task) {
    return '<li class="fh-row' + (S.isUrgentUnassigned(task) ? " is-urgent-open" : "") + '" data-fh-row="' + esc(task.id) + '">' +
      '<a class="fh-row-main" href="task-details.html?id=' + encodeURIComponent(task.id) + '" data-fh-open="' + esc(task.id) + '">' +
        thumb(task) +
        '<span class="fh-row-name"><strong class="truncate">' + esc(task.name || "—") + "</strong>" +
          '<span class="fh-row-meta">' + (task.sku ? '<span class="t-mono">' + esc(task.sku) + "</span>" : "") + (task.niche || task.category ? "<span>" + esc(task.niche || task.category) + "</span>" : "") + "</span></span>" +
        '<span class="fh-row-people">' +
          '<span class="fh-person" title="' + esc(t("col.marketer")) + '">' + (U.icon ? U.icon("megaphone", "icon-xs") : "") + '<span class="truncate">' + esc(marketerOf(task) || t("common.unassigned")) + "</span></span>" +
          '<span class="fh-person" title="' + esc(t("col.websiteAssignee")) + '">' + (U.icon ? U.icon("wrench", "icon-xs") : "") + '<span class="truncate">' + esc(peopleOf(task) || t("common.unassigned")) + "</span></span>" +
        "</span>" +
        '<span class="fh-row-side">' + prio(task) + marketDots(task) + '<span class="fh-row-date t-meta">' + esc(updated(task)) + "</span>" + S.badge(task.status) + "</span>" +
      "</a></li>";
  }
  function cardHtml(task, writable) {
    return '<article class="fh-card' + (S.isUrgentUnassigned(task) ? " is-urgent-open" : "") + '" tabindex="0" draggable="' + (writable ? "true" : "false") + '" data-fh-card="' + esc(task.id) + '" data-fh-open="' + esc(task.id) + '" data-fh-card-status="' + esc(task.status) + '">' +
      '<div class="fh-card-top"><span class="fh-card-name" data-fh-open="' + esc(task.id) + '">' + esc(task.name || "—") + "</span>" + "</div>" + (prio(task) ? '<div class="fh-card-prio">' + prio(task) + "</div>" : "") +
      '<div class="fh-card-status">' + S.badge(task.status) + marketDots(task) + "</div>" +
      '<div class="fh-card-people"><span>' + (U.icon ? U.icon("megaphone", "icon-xs") : "") + '<span class="truncate">' + esc(marketerOf(task) || t("common.unassigned")) + "</span></span>" +
        "<span>" + (U.icon ? U.icon("wrench", "icon-xs") : "") + '<span class="truncate">' + esc(peopleOf(task) || t("common.unassigned")) + "</span></span></div>" +
      "</article>";
  }

  /* ============================== list view (split panel) ============================== */
  function mountList(slot, ctx, kind, state) {
    var user = ctx.user, alive = true, rendered = 0, list = [], observer = null;
    var NAV = [{ key: "", label: t("ws.all"), status: "" }].concat(
      ["NEW", "IN PLANNING", "REQUEST", "PENDING FORM", "READY", "RUNNING", "PAUSE"].map(function (k) { return { key: k, label: S.groupLabel(k), status: k }; }),
      [{ key: "KILL", label: S.groupLabel("KILL"), status: "KILL" }]
    );
    slot.innerHTML =
      '<div class="fh-ws">' +
        '<nav class="fh-nav" aria-label="' + esc(t("views.title")) + '"><ul class="fh-nav-list" id="fh-status-nav"></ul>' +
          '<p class="fh-nav-foot t-meta" id="fh-nav-foot"></p></nav>' +
        '<div class="fh-main">' +
          '<div class="fh-main-head"><div class="fh-main-title" id="fh-main-title"></div>' +
            '<div class="fh-main-tools"><span class="result-count" id="fh-result-count"></span>' +
            '<button type="button" class="btn btn-xs btn-ghost" id="fh-clear-filters" hidden>' + esc(t("ws.clearFilters")) + "</button></div></div>" +
          '<div class="fh-hint" id="fh-scope-hint" hidden></div>' +
          '<div class="fh-main-body" id="fh-rows-host"></div>' +
          '<div class="fh-sentinel" id="fh-sentinel" aria-hidden="true"></div>' +
        "</div>" +
      "</div>";

    var navEl = slot.querySelector("#fh-status-nav");
    var rowsHost = slot.querySelector("#fh-rows-host");
    var titleEl = slot.querySelector("#fh-main-title");
    var countEl = slot.querySelector("#fh-result-count");
    var hintEl = slot.querySelector("#fh-scope-hint");
    var clearEl = slot.querySelector("#fh-clear-filters");
    var sentinel = slot.querySelector("#fh-sentinel");

    function filters() { return state.f; }
    function baseList() { return applyFilters(kind, filters(), user); }
    function recompute() {
      list = scopeList(baseList(), filters().status);
      rendered = 0;
    }
    function renderNav() {
      var all = baseList(), c = countsOf(all);
      navEl.innerHTML = NAV.map(function (item) {
        var n = item.key ? (c[item.key] || 0) : c.__all;
        var on = S.key(filters().status || "") === S.key(item.key || "");
        return '<li><button type="button" class="fh-nav-item' + (on ? " is-active" : "") + '" data-fh-status-nav="' + esc(item.key) + '"' +
          (item.key ? ' style="' + S.cssVars(item.key) + '"' : "") + ' aria-pressed="' + on + '">' +
          (item.key ? S.accent(item.key) : '<span class="fh-accent" style="background:var(--brand-2)" aria-hidden="true"></span>') +
          '<span class="fh-nav-name">' + esc(item.label) + '</span><strong class="fh-nav-n">' + esc(String(n)) + "</strong></button></li>";
      }).join("");
      var foot = slot.querySelector("#fh-nav-foot");
      if (foot) foot.textContent = c.KILL || c.COMPLETE ? t("ws.archiveNote", { k: c.KILL || 0, c: c.COMPLETE || 0 }) : "";
    }
    function renderHead() {
      var st = filters().status;
      titleEl.innerHTML = '<span class="fh-main-name">' + esc(st ? S.groupLabel(st) : t("ws.all")) + "</span>" +
        (st ? S.badge(st) : "");
      countEl.textContent = t("ws.matching", { n: list.length });
      var dirty = Boolean(filters().q || filters().marketer || filters().assignee || filters().market || filters().status || filters().urgent);
      clearEl.hidden = !dirty;
      if (String(filters().q || "").trim() && filters().status) {
        hintEl.hidden = false;
        hintEl.innerHTML = '<span>' + esc(t("ws.restricted", { status: S.groupLabel(filters().status) })) + '</span><button type="button" class="btn btn-xs btn-secondary" id="fh-search-all">' + esc(t("ws.searchAll")) + "</button>";
      } else if (String(filters().q || "").trim()) {
        var killedMatches = search(filters().q, index()).filter(function (tk) { return S.key(tk.status) === "KILL"; }).length;
        hintEl.hidden = false;
        hintEl.innerHTML = killedMatches ? '<button type="button" class="btn btn-xs btn-secondary" id="fh-search-killed">' + esc(t("ws.moreInKilled", { n: killedMatches })) + "</button>" : "";
      } else hintEl.hidden = true;
    }
    function renderChunk() {
      var next = list.slice(rendered, rendered + PAGE);
      if (!next.length) return 0;
      var ul = rowsHost.querySelector("ul.fh-rows");
      if (!ul) { rowsHost.innerHTML = '<ul class="fh-rows"></ul>'; ul = rowsHost.querySelector("ul.fh-rows"); }
      ul.insertAdjacentHTML("beforeend", next.map(rowHtml).join(""));
      rendered += next.length;
      return next.length;
    }
    function renderBody() {
      rowsHost.innerHTML = "";
      rendered = 0;
      if (!list.length) {
        rowsHost.innerHTML = '<div class="fh-empty">' + (U.icon ? U.icon("search") : "") + "<div><strong>" + esc(t("ws.empty")) + "</strong>" +
          '<p class="t-meta">' + esc(t("ws.emptyHint")) + "</p>" +
          '<button type="button" class="btn btn-xs btn-secondary" id="fh-clear-filters-2">' + esc(t("ws.clearFilters")) + "</button></div></div>";
        return;
      }
      renderChunk();
    }
    function renderAll() { recompute(); renderNav(); renderHead(); renderBody(); observe(); }
    /* A data refresh keeps the rows already scrolled into view and the scroll position. */
    function renderKeep() {
      var had = rendered, y = window.scrollY, box = slot.closest(".fh-view-slot"), by = box ? box.scrollTop : 0;
      renderAll();
      while (rendered < had && renderChunk()) { /* same depth as before */ }
      observe();
      if (box) box.scrollTop = by;
      if (window.scrollY !== y) window.scrollTo(0, y);
    }
    function renderRowsOnly() { recompute(); renderHead(); renderBody(); observe(); }
    function observe() {
      if (observer) { observer.disconnect(); observer = null; }
      if (!("IntersectionObserver" in window) || rendered >= list.length) return;
      observer = new window.IntersectionObserver(function (entries) {
        entries.forEach(function (e) { if (e.isIntersecting) { renderChunk(); if (rendered >= list.length && observer) { observer.disconnect(); observer = null; } } });
      }, { rootMargin: "400px" });
      observer.observe(sentinel);
    }

    function onClick(e) {
      var nav = e.target.closest("[data-fh-status-nav]");
      if (nav) {
        state.f.status = nav.getAttribute("data-fh-status-nav") || "";
        try { FH.storage.write("fliphub.tasksStatus", state.f.status); } catch (e) {}
        renderAll();
        var host = slot.closest(".fh-view-slot");
        if (host && host.parentElement) host.parentElement.scrollTop = 0;
        return;
      }
      if (e.target.closest("#fh-clear-filters") || e.target.closest("#fh-clear-filters-2")) {
        state.f.status = ""; state.f.q = ""; state.f.marketer = ""; state.f.assignee = ""; state.f.market = ""; state.f.urgent = false; state.f.sort = "priority";
        try { FH.storage.write("fliphub.tasksStatus", ""); } catch (e) {}
        state.renderToolbar(); renderAll();
        return;
      }
      if (e.target.closest("#fh-search-all")) { state.f.status = ""; try { FH.storage.write("fliphub.tasksStatus", ""); } catch (err) {} renderAll(); return; }
      if (e.target.closest("#fh-search-killed")) { state.f.status = "KILL"; renderAll(); return; }
      var open = e.target.closest("[data-fh-open]");
      if (open) {
        if (e.metaKey || e.ctrlKey) return;
        e.preventDefault();
        openTask(open.getAttribute("data-fh-open"), open);
      }
    }
    function openTask(id, anchor) {
      if (FH.taskModal && FH.taskModal.open) { FH.taskModal.open(id, "", { opener: anchor }); return; }
      window.location.href = "task-details.html?id=" + encodeURIComponent(id);
    }
    slot.addEventListener("click", onClick);
    renderAll();
    return {
      onData: function (evt) { if (!alive || !evt || evt.type !== "data") return; renderKeep(); },
      onShow: function () { renderAll(); },
      onLang: function () { renderAll(); },
      refresh: function () { renderAll(); },
      hasUnsaved: function () { return false; },
      focusSearch: function () { var i = slot.querySelector("#fh-q"); if (i) i.focus(); },
      destroy: function () { alive = false; if (observer) observer.disconnect(); slot.removeEventListener("click", onClick); }
    };
  }

  /* ============================== board view (incrementally rendered columns) ============================== */
  var BOARD_LANE_PAGE = 40;
  function canWriteBoard(u) {
    if (!u) return false;
    if (typeof u.canWrite === "boolean") return u.canWrite;
    return u.role === "admin";
  }
  function resolveStatusName(statusKey) {
    var statuses = (FH.data && FH.data.getStatuses && FH.data.getStatuses()) || [];
    var want = S.key(statusKey);
    for (var i = 0; i < statuses.length; i += 1) {
      var st = statuses[i] && (statuses[i].status || statuses[i].name);
      if (st && S.key(st) === want) return st;
    }
    return statusKey;
  }
  function mountBoard(slot, ctx, kind, state) {
    var user = ctx.user, alive = true;
    var writable = canWriteBoard(user);
    var laneObservers = [];
    var laneCleanup = [];
    slot.innerHTML = '<div class="fh-board-tools"><div class="row-xs row-wrap">' +
      '<label class="fh-board-group t-label">' + esc(t("board.groupBy")) +
      '<select class="select select-sm" id="fh-board-group"><option value="status">' + esc(t("col.status")) + '</option><option value="marketer">' + esc(t("col.marketer")) + '</option><option value="assignee">' + esc(t("col.websiteAssignee")) + "</option></select></label>" +
      '<span class="result-count" id="fh-board-count"></span>' +
      (writable ? '<span class="t-meta">' + esc(t("board.dragNote")) + "</span>" : "") + "</div></div>" +
      '<div class="fh-board-scroll"><div class="fh-board" id="fh-board"></div></div>';
    var boardEl = slot.querySelector("#fh-board"), countEl = slot.querySelector("#fh-board-count");
    function clearLaneWatchers() {
      laneObservers.forEach(function (obs) { try { obs.disconnect(); } catch (e) {} });
      laneObservers = [];
      laneCleanup.forEach(function (fn) { try { fn(); } catch (e) {} });
      laneCleanup = [];
    }
    function lanes() {
      var tasks = scopeList(applyFilters(kind, state.f, user), state.f.status);
      var mode = state.boardGroup || "status", map = Object.create(null), order = [];
      if (mode === "status") {
        S.distribution(tasks).forEach(function (d) { map[d.status] = { key: d.status, title: S.groupLabel(d.status), status: d.status, items: [] }; order.push(d.status); });
        tasks.forEach(function (tk) { var k = S.key(tk.status); if (!map[k]) { map[k] = { key: k, title: S.groupLabel(k), status: k, items: [] }; order.push(k); } map[k].items.push(tk); });
      } else {
        tasks.forEach(function (tk) {
          var names = mode === "marketer" ? (tk.marketers || []).filter(function (m) { return m.confirmed !== false; }).map(function (m) { return personName(m.name); }) : (tk.website_assignees || []).map(function (u) { return personName(u.name); });
          if (!names.length) names = [t("common.unassigned")];
          names.forEach(function (n) { if (!map[n]) { map[n] = { key: n, title: n, status: "", items: [] }; order.push(n); } map[n].items.push(tk); });
        });
        order.sort(function (a, b) { return a.localeCompare(b); });
      }
      return order.map(function (k) { var l = map[k]; if (!String(state.f.q || "").trim()) l.items = sorted(l.items, state.f.sort); return l; });
    }
    /* 2.6.6b: each independently scrollable column renders incrementally with NO 200-task cap,
       so a status column with 300+ or 1,000+ tasks keeps initial DOM light while making every task accessible. */
    function bindLaneIncremental(laneEl, lane) {
      var bodyEl = laneEl.querySelector(".fh-lane-body");
      if (!bodyEl || !lane.items.length) return;
      var rendered = Math.min(BOARD_LANE_PAGE, lane.items.length);
      var sentinel = bodyEl.querySelector(".fh-lane-sentinel");
      if (rendered >= lane.items.length) { if (sentinel) sentinel.remove(); return; }
      function appendLaneChunk() {
        if (!alive || rendered >= lane.items.length) return 0;
        var next = lane.items.slice(rendered, rendered + BOARD_LANE_PAGE);
        if (!next.length) return 0;
        var html = next.map(function (tk) { return cardHtml(tk, writable); }).join("");
        if (sentinel && sentinel.parentNode === bodyEl) sentinel.insertAdjacentHTML("beforebegin", html);
        else bodyEl.insertAdjacentHTML("beforeend", html);
        rendered += next.length;
        if (rendered >= lane.items.length && sentinel && sentinel.parentNode) sentinel.remove();
        return next.length;
      }
      var onScroll = function () {
        if (rendered >= lane.items.length) return;
        if (bodyEl.scrollTop + bodyEl.clientHeight >= bodyEl.scrollHeight - 240) appendLaneChunk();
      };
      bodyEl.addEventListener("scroll", onScroll, { passive: true });
      laneCleanup.push(function () { bodyEl.removeEventListener("scroll", onScroll); });
      if ("IntersectionObserver" in window && sentinel) {
        var obs = new window.IntersectionObserver(function (entries) {
          entries.forEach(function (entry) {
            if (entry.isIntersecting) {
              appendLaneChunk();
              if (rendered >= lane.items.length) { try { obs.disconnect(); } catch (e) {} }
            }
          });
        }, { root: bodyEl, rootMargin: "240px 0px" });
        obs.observe(sentinel);
        laneObservers.push(obs);
      }
    }
    function render() {
      if (!alive) return;
      clearLaneWatchers();
      var ls = lanes();
      boardEl.innerHTML = ls.map(function (lane) {
        var initial = lane.items.slice(0, BOARD_LANE_PAGE);
        var hasMore = lane.items.length > initial.length;
        return '<section class="fh-lane" data-fh-lane="' + esc(lane.key) + '" data-fh-lane-status="' + esc(lane.status || "") + '" style="' + (lane.status ? S.cssVars(lane.status) : "") + '">' +
          '<header class="fh-lane-head">' + (lane.status ? S.accent(lane.status) : "") + '<span class="fh-lane-name">' + esc(lane.title) + '</span><strong class="fh-lane-count">' + esc(String(lane.items.length)) + "</strong></header>" +
          '<div class="fh-lane-body" data-fh-drop="' + esc(lane.key) + '">' +
            (initial.length ? initial.map(function (tk) { return cardHtml(tk, writable); }).join("") + (hasMore ? '<div class="fh-lane-sentinel" aria-hidden="true"></div>' : "") : '<p class="fh-lane-empty t-meta">' + esc(t("board.emptyLane")) + "</p>") +
          "</div></section>";
      }).join("");
      var laneNodes = boardEl.querySelectorAll(".fh-lane");
      for (var i = 0; i < ls.length; i += 1) {
        if (laneNodes[i]) bindLaneIncremental(laneNodes[i], ls[i]);
      }
      countEl.textContent = t("ws.matching", { n: ls.reduce(function (n, l) { return n + l.items.length; }, 0) });
      var sel = slot.querySelector("#fh-board-group"); if (sel) sel.value = state.boardGroup || "status";
    }
    function openStatusPicker(anchor, taskId, current) {
      var task = FH.data.getTaskById(taskId);
      if (!task || !writable || !F) return;
      var options = ((FH.data.getStatuses && FH.data.getStatuses()) || []).map(function (s) { return { value: s.status, label: s.status, swatch: S.hex(s.status) }; });
      if (!options.length) return;
      F.openPicker(anchor, {
        label: t("col.status"), multiple: false, searchable: true, selected: [String(current || task.status)],
        groups: [{ label: t("views.pickStatus"), options: options }],
        onApply: function (values) { var next = values[0]; if (next && next !== String(current || task.status)) moveStatus(task, next); }
      });
    }
    function moveStatus(task, nextStatus) {
      var targetStatus = resolveStatusName(nextStatus);
      var before = S.key(task.status), after = S.key(targetStatus);
      var hasLinks = Boolean((task.markets && task.markets.MY && task.markets.MY.url) || (task.markets && task.markets.SG && task.markets.SG.url));
      var confirmPublic = Boolean((before === "RUNNING" || after === "RUNNING") && hasLinks);
      if (confirmPublic && !window.confirm(t("ed.publicConfirm"))) { render(); return; }
      var payload = { taskId: task.id, inline: true, baseValues: { status: task.status }, changes: { status: targetStatus } };
      if (confirmPublic) payload.confirmPublic = true;
      FH.data.updateTask(payload)
        .then(function (res) {
          if (res && res.partial) { render(); if (U.toast) U.toast(t("board.moveFailed"), "error"); return; }
          if (res && res.task && FH.data.updateTaskDetailCache) FH.data.updateTaskDetailCache(res.task);
          if (U.toast) U.toast(t("board.statusMoved", { status: S.groupLabel(targetStatus) }));
          render();
          setTimeout(function () { if (FH.data.checkVersion) FH.data.checkVersion(); }, 400);
        })
        .catch(function () {
          /* Rejected updates return the card to its confirmed lane without mutating local task state. */
          render();
          if (U.toast) U.toast(t("board.moveFailed"), "error");
        });
    }
    var dragId = null;
    function resolveLane(target) {
      if (!target || !target.closest) return null;
      var laneEl = target.closest(".fh-lane");
      if (!laneEl) return null;
      var status = laneEl.getAttribute("data-fh-lane-status") || "";
      return { el: laneEl, key: laneEl.getAttribute("data-fh-lane") || "", status: status };
    }
    function onChange(e) {
      if (e.target.id === "fh-board-group") { state.boardGroup = e.target.value; render(); }
    }
    function onClick(e) {
      var open = e.target.closest("[data-fh-open]");
      if (!open) return;
      e.preventDefault();
      if (FH.taskModal && FH.taskModal.open) FH.taskModal.open(open.getAttribute("data-fh-open"), "", { opener: open });
    }
    function onKeyDown(e) {
      if (e.key !== "Enter" && e.key !== " ") return;
      var card = e.target.closest && e.target.closest("[data-fh-card][data-fh-open]");
      if (!card) return;
      e.preventDefault();
      if (FH.taskModal && FH.taskModal.open) FH.taskModal.open(card.getAttribute("data-fh-open"), "", { opener: card });
    }
    function onDragStart(e) {
      var card = e.target.closest && e.target.closest("[data-fh-card]");
      if (!card || !writable) return;
      dragId = card.getAttribute("data-fh-card");
      try { e.dataTransfer.setData("text/plain", dragId); e.dataTransfer.effectAllowed = "move"; } catch (x) {}
      card.classList.add("is-dragging");
    }
    function onDragEnd(e) {
      dragId = null;
      var c = e.target.closest && e.target.closest("[data-fh-card]");
      if (c) c.classList.remove("is-dragging");
      slot.querySelectorAll(".fh-lane.is-over").forEach(function (l) { l.classList.remove("is-over"); });
    }
    function onOver(e) {
      var info = resolveLane(e.target);
      if (!info || !info.status || !writable) return;
      e.preventDefault();
      if (e.dataTransfer) { try { e.dataTransfer.dropEffect = "move"; } catch (x) {} }
      info.el.classList.add("is-over");
    }
    function onLeave(e) {
      var info = resolveLane(e.target);
      if (info && (!e.relatedTarget || !info.el.contains(e.relatedTarget))) info.el.classList.remove("is-over");
    }
    function onDrop(e) {
      var info = resolveLane(e.target);
      if (!info || !writable) return;
      e.preventDefault();
      info.el.classList.remove("is-over");
      var taskId = (e.dataTransfer && e.dataTransfer.getData("text/plain")) || dragId;
      dragId = null;
      var task = taskId && FH.data.getTaskById(taskId);
      if (task && info.status && S.key(info.status) !== S.key(task.status)) moveStatus(task, info.status);
    }
    slot.addEventListener("change", onChange);
    slot.addEventListener("click", onClick);
    slot.addEventListener("keydown", onKeyDown);
    slot.addEventListener("dragstart", onDragStart);
    slot.addEventListener("dragend", onDragEnd);
    slot.addEventListener("dragover", onOver);
    slot.addEventListener("dragleave", onLeave);
    slot.addEventListener("drop", onDrop);
    render();
    return {
      onData: function (evt) { if (evt && evt.type === "data") render(); },
      onShow: render, onLang: render, refresh: render, hasUnsaved: function () { return false; },
      destroy: function () {
        alive = false;
        clearLaneWatchers();
        slot.removeEventListener("change", onChange); slot.removeEventListener("click", onClick); slot.removeEventListener("keydown", onKeyDown);
        slot.removeEventListener("dragstart", onDragStart); slot.removeEventListener("dragend", onDragEnd);
        slot.removeEventListener("dragover", onOver); slot.removeEventListener("dragleave", onLeave); slot.removeEventListener("drop", onDrop);
      }
    };
  }

  /* ============================== workspace shell ============================== */
  function mountTaskWorkspace(root, ctx, kind) {
    var user = ctx.user, inst = null, destroyed = false;
    var dirMount = FH.directoryPage ? FH.directoryPage(kind) : null;
    var host = doc.createElement("div");
    host.className = "fh-taskws";
    root.appendChild(host);
    var defaults = { q: "", status: "", marketer: "", assignee: "", market: "", sort: "priority", page: 1 };
    var state = {
      view: readView(), boardGroup: "status",
      f: readFilters(kind === "websites" ? "websites" : "tasks", defaults, ctx.params),
      savedStatus: (function () { try { return FH.storage.read("fliphub.tasksStatus") || ""; } catch (e) { return ""; } })(),
      renderToolbar: function () { renderToolbar(); }
    };
    var bar = doc.createElement("div");
    bar.className = "fh-ws-toolbar";
    host.appendChild(bar);
    var viewSwitchHost = doc.createElement("div");
    viewSwitchHost.className = "fh-view-host";
    host.appendChild(viewSwitchHost);

    function optHtml(list, pick) {
      return list.map(function (o) { return '<option value="' + esc(String(o.value)) + '"' + (String(pick) === String(o.value) ? " selected" : "") + ">" + esc(o.label) + "</option>"; }).join("");
    }
    function renderToolbar() {
      var tasks = FH.data.getTasks() || [];
      var mkMap = Object.create(null), asMap = Object.create(null);
      tasks.forEach(function (tk) {
        (tk.marketers || []).filter(function (m) { return m.confirmed !== false; }).forEach(function (m) { mkMap[m.key] = personName(m.name); });
        (tk.website_assignees || []).forEach(function (u) { asMap[String(u.id || u.name)] = personName(u.name || String(u.id)); });
      });
      var marketers = [{ value: "", label: t("filter.allMarketers") }].concat(Object.keys(mkMap).sort(function (a, b) { return mkMap[a].localeCompare(mkMap[b]); }).map(function (k) { return { value: k, label: mkMap[k] }; }));
      var assignees = [{ value: "", label: t("filter.allAssignees") }, { value: "__none__", label: t("common.unassigned") }].concat(Object.keys(asMap).sort(function (a, b) { return asMap[a].localeCompare(asMap[b]); }).map(function (k) { return { value: asMap[k], label: asMap[k] }; }));
      var views = [{ id: "list", icon: "list", label: t("views.list") }, { id: "board", icon: "columns", label: t("views.board") }, { id: "table", icon: "table", label: t("views.table") }];
      bar.innerHTML =
        '<div class="fh-ws-tools">' +
          '<div class="fh-ws-search"><label class="sr-only" for="fh-q">' + esc(t("ws.search")) + '</label>' +
            (U.icon ? U.icon("search", "icon-sm") : "") +
            '<input class="input" id="fh-q" type="search" autocomplete="off" spellcheck="false" placeholder="' + esc(t("ws.searchPh")) + '" value="' + esc(state.f.q || "") + '">' +
            '<button type="button" class="icon-btn icon-btn-xs" id="fh-q-clear" title="' + esc(t("ws.clear")) + '" aria-label="' + esc(t("ws.clear")) + '"' + (state.f.q ? "" : " hidden") + '>' + (U.icon ? U.icon("x", "icon-xs") : "×") + "</button></div>" +
          (canCreate(user) ? '<button type="button" class="btn btn-primary btn-sm" id="fh-create-task">' + (U.icon ? U.icon("plus", "icon-sm") : "+") + "<span>" + esc(t("ws.createTask")) + "</span></button>" : "") +
        "</div>" +
        '<div class="fh-ws-filters">' +
          '<label class="fh-sel"><span class="sr-only">' + esc(t("col.marketer")) + '</span><select class="select select-sm" id="fh-f-marketer">' + optHtml(marketers, state.f.marketer || "") + "</select></label>" +
          '<label class="fh-sel"><span class="sr-only">' + esc(t("col.websiteAssignee")) + '</span><select class="select select-sm" id="fh-f-assignee">' + optHtml(assignees, state.f.assignee || "") + "</select></label>" +
          '<label class="fh-sel"><span class="sr-only">' + esc(t("filter.market")) + '</span><select class="select select-sm" id="fh-f-market">' + optHtml([{ value: "", label: t("filter.allMarkets") }, { value: "MY", label: "MY" }, { value: "SG", label: "SG" }], state.f.market || "") + "</select></label>" +
          '<label class="fh-sel"><span class="sr-only">' + esc(t("ws.sort")) + '</span><select class="select select-sm" id="fh-f-sort">' + optHtml([{ value: "priority", label: t("ws.sortPriority") }, { value: "updated", label: t("ws.sortUpdated") }, { value: "name", label: t("ws.sortName") }, { value: "created", label: t("ws.sortCreated") }], state.f.sort || "priority") + "</select></label>" +
          '<button type="button" class="fh-urgent-btn" id="fh-urgent" aria-pressed="false"></button>' +
          '<div class="fh-view-switch seg seg-sm" role="tablist" aria-label="' + esc(t("views.title")) + '">' +
            views.map(function (v) { return '<button type="button" class="seg-btn' + (state.view === v.id ? " is-active" : "") + '" role="tab" aria-selected="' + (state.view === v.id) + '" data-fh-view="' + v.id + '" title="' + esc(v.label) + '">' + (U.icon ? U.icon(v.icon, "icon-xs") : "") + '<span class="hide-md">' + esc(v.label) + "</span></button>"; }).join("") +
          "</div>" +
        "</div>";
      drawUrgent();
    }
    function drawUrgent() {
      var b = bar.querySelector("#fh-urgent");
      if (!b) return;
      var n = urgentCount(kind, state.f, user), on = Boolean(state.f.urgent);
      b.hidden = !n && !on;
      b.setAttribute("aria-pressed", String(on));
      b.classList.toggle("is-active", on);
      b.innerHTML = '<svg class="fh-prio-flag" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4h13l-3 4.5L18 13H5"/></svg><span>' + esc(t("ws.urgentOpen")) + '</span><strong class="fh-urgent-n">' + n + "</strong>";
    }
    function refreshView() { drawUrgent(); FH.taskFocus = { urgent: Boolean(state.f.urgent) }; if (inst && inst.refresh) inst.refresh(); }
    var slot = doc.createElement("div");
    slot.className = "fh-view-slot fh-view-" + state.view;
    host.appendChild(slot);
    var booted = false;

    function viewChanged() {
      state.view = readView();
      if (inst && inst.destroy) { try { inst.destroy(); } catch (e) {} inst = null; }
      slot.className = "fh-view-slot fh-view-" + state.view;
      Array.prototype.forEach.call(bar.querySelectorAll("[data-fh-view]"), function (b) { var on = b.getAttribute("data-fh-view") === state.view; b.classList.toggle("is-active", on); b.setAttribute("aria-selected", String(on)); });
      slot.innerHTML = "";
      if (state.view === "table") {
        if (!dirMount) { slot.innerHTML = '<div class="fh-empty">' + (U.icon ? U.icon("alert") : "") + "<p>" + esc(t("ws.empty")) + "</p></div>"; return; }
        inst = dirMount(slot, ctx) || {};
        return;
      }
      inst = state.view === "board" ? mountBoard(slot, ctx, kind, state) : mountList(slot, ctx, kind, state);
    }
    function boot() {
      if (booted) return; booted = true;
      /* 2.6.6: the selected workflow status is remembered like the view, unless the URL asks for another one. */
      if (state.savedStatus && !(ctx.params && ctx.params.has && ctx.params.has("status"))) state.f.status = state.savedStatus;
      renderToolbar();
      var st = FH.data.getState();
      if (st.loaded) viewChanged();
      else Promise.resolve(ctx && ctx.requireData ? ctx.requireData() : null).then(function () { renderToolbar(); viewChanged(); }).catch(function () { viewChanged(); });
    }
    var searchTimer = null;
    function onInput(e) {
      if (e.target.id !== "fh-q") return;
      state.f.q = e.target.value;
      var clear = bar.querySelector("#fh-q-clear"); if (clear) clear.hidden = !state.f.q;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { refreshView(); }, 180);
    }
    function onChange(e) {
      if (e.target.id === "fh-f-marketer") state.f.marketer = e.target.value;
      else if (e.target.id === "fh-f-assignee") state.f.assignee = e.target.value;
      else if (e.target.id === "fh-f-market") state.f.market = e.target.value;
      else if (e.target.id === "fh-f-sort") state.f.sort = e.target.value;
      else return;
      refreshView();
    }
    function onClick(e) {
      var b = e.target.closest("[data-fh-view]");
      if (b) { var next = b.getAttribute("data-fh-view"); if (next === state.view) return; writeView(next); viewChanged(); return; }
      if (e.target.closest("#fh-q-clear")) {
        state.f.q = "";
        var i = bar.querySelector("#fh-q"), c = bar.querySelector("#fh-q-clear");
        if (i) { i.value = ""; i.focus(); } if (c) c.hidden = true;
        refreshView();
        return;
      }
      if (e.target.closest("#fh-urgent")) { state.f.urgent = !state.f.urgent; refreshView(); return; }
      if (e.target.closest("#fh-create-task")) { if (FH.editor && FH.editor.openCreate) FH.editor.openCreate(); return; }
    }
    host.addEventListener("input", onInput);
    host.addEventListener("change", onChange);
    host.addEventListener("click", onClick);
    boot();
    return {
      onData: function (evt) { if (evt && evt.type === "data") drawUrgent(); if (inst && inst.onData) inst.onData(evt); },
      onShow: function (params, opts) { drawUrgent(); if (inst && inst.onShow) inst.onShow(params, opts); },
      onLang: function () { renderToolbar(); viewChanged(); },
      hasUnsaved: function () { return Boolean(inst && inst.hasUnsaved && inst.hasUnsaved()); },
      refresh: function () { renderToolbar(); if (inst && inst.refresh) inst.refresh(); },
      destroy: function () {
        destroyed = true; clearTimeout(searchTimer); FH.taskFocus = null;
        host.removeEventListener("input", onInput); host.removeEventListener("change", onChange); host.removeEventListener("click", onClick);
        if (inst && inst.destroy) { try { inst.destroy(); } catch (e) {} }
      }
    };
  }

  FH.views = {
    version: "2.6.8",
    readView: readView, writeView: writeView,
    mount: function (root, ctx, kind) { return mountTaskWorkspace(root, ctx, kind); },
    mountList: mountList, mountBoard: mountBoard,
    search: search, index: index, score: score, norm: norm
  };
  FH.pages = FH.pages || {};
  FH.pages.tasks = {
    title: "page.tasks", keepAlive: true,
    mount: function (root, ctx) { return FH.views.mount(root, ctx, "tasks"); }
  };
})(window);
