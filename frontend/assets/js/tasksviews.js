/* PLNT FlipHub 2.6.5 — status-based Tasks workspace: Grouped List (default), Board and Table.
   PART D of the upgrade. The conventional table is kept unchanged (it is the existing directory
   mount, so search, filters and sorting behave exactly as before); Grouped List and Board reuse the
   same filter pipeline, so switching views never resets search, filters or task data, and the chosen
   view is remembered per browser. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var doc = window.document;
  var U = FH.util || {};
  var esc = U.escapeHtml || function (v) { return String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); };
  var t = function (k, v) { return FH.i18n ? FH.i18n.t(k, v) : k; };
  var S = FH.status, F = FH.fields;
  function personName(raw) { return (FH.people && FH.people.formatName ? FH.people.formatName(raw) : raw) || raw; }
  var STORAGE_VIEW = "fliphub.view.tasks", STORAGE_OPEN = "fliphub.groupOpen";

  function readView() { var v = FH.storage.read(STORAGE_VIEW); return v === "board" || v === "table" || v === "grouped" ? v : "grouped"; }
  function writeView(v) { try { FH.storage.write(STORAGE_VIEW, v); } catch (e) {} }
  function readOpen() { return FH.storage.readJSON ? (FH.storage.readJSON(STORAGE_OPEN, null) || {}) : {}; }
  function writeOpen(map) { try { FH.storage.writeJSON(STORAGE_OPEN, map); } catch (e) {} }

  function canWrite(user) { return Boolean(user && (user.role === "admin" || user.canWrite)); }

  /* 2.6.5: the new views reuse the SAME data bootstrap and filter pipeline as the existing directory, so a
     view never renders empty while the snapshot is still loading and filters behave identically everywhere. */
  var D = function () { return FH.directory || {}; };
  function bootData(ctx, render) {
    var st = FH.data.getState();
    if (st.loaded) { render(); return; }
    var run = ctx && ctx.requireData ? ctx.requireData() : (FH.data.start ? FH.data.start() : Promise.resolve());
    Promise.resolve(run).then(render).catch(function () { render(); });
  }
  function filterTasks(kind, f, user) {
    var tasks = FH.data.getTasks() || [];
    var scope = kind === "websites" ? "websites" : "tasks";
    var d = D();
    var noneAssignee = f.assignee === "__none__";
    var ff = Object.assign({}, f);
    if (noneAssignee) ff.assignee = "";
    var list = d.matches ? tasks.filter(function (tk) { return d.matches(tk, ff, user, scope); }) : tasks.slice();
    if (noneAssignee) list = list.filter(function (tk) { return !(tk.website_assignees || []).length; });
    return d.sortTasks ? d.sortTasks(list, f.sort) : list;
  }
  function readFilters(scopeKey, defaults, params) {
    var d = D();
    var f = d.readFilters ? d.readFilters(scopeKey, defaults, params) : Object.assign({}, defaults);
    return Object.assign({}, defaults, f);
  }

  /* ---------- shared view chrome ---------- */
  function switchHtml(active, counts, page) {
    var views = [
      { id: "grouped", icon: "list", label: "views.grouped" },
      { id: "board", icon: "columns", label: "views.board" },
      { id: "table", icon: "table", label: "views.table" }
    ];
    return '<div class="fh-view-switch seg seg-sm" role="tablist" aria-label="' + esc(t("views.title")) + '">' +
      views.map(function (v) {
        return '<button type="button" class="seg-btn' + (active === v.id ? " is-active" : "") + '" role="tab" aria-selected="' + (active === v.id) + '" data-fh-view="' + v.id + '" title="' + esc(t(v.label)) + '">' + U.icon(v.icon, "icon-xs") + "<span class=\"hide-md\">" + esc(t(v.label)) + "</span>" +
          (counts && counts[v.id] ? '<strong class="seg-n">' + esc(String(counts[v.id])) + "</strong>" : "") + "</button>";
      }).join("") + "</div>";
  }

  function peopleOf(task) {
    var w = (task.website_assignees || []).map(function (u) { return personName(u.name || u.username || String(u.id)); });
    return w.join(", ");
  }
  function marketerOf(task) {
    return (task.marketers || []).filter(function (m) { return m.confirmed !== false; }).map(function (m) { return personName(m.name); }).join(", ");
  }
  function marketDots(task) {
    var out = "";
    ["MY", "SG"].forEach(function (m) {
      var mk = task.markets && task.markets[m], on = Boolean(mk && mk.available);
      out += '<span class="fh-mkt' + (on ? " is-on" : "") + '" title="' + esc(t("market." + m) + (on ? "" : " · " + t("health.noUrl"))) + '">' + esc(m) + "</span>";
    });
    return '<span class="fh-mkts">' + out + "</span>";
  }
  function dateText(task) {
    var d = task.due_date || task.start_date;
    if (!d) return "";
    try { return U.formatDate(d); } catch (e) { return String(d).slice(0, 10); }
  }
  function prio(task) {
    var p = task.priority;
    if (p === null || p === undefined || p === "") return "";
    var map = { "1": "Urgent", "2": "High", "3": "Normal", "4": "Low" };
    return '<span class="fh-prio fh-prio-' + esc(String(p)) + '" title="' + esc(t("ed.priority")) + '">' + esc(map[String(p)] || String(p)) + "</span>";
  }

  /* ============================== GROUPED LIST ============================== */
  function groupedHtml(groups, opts) {
    var openMap = readOpen(), out = "";
    groups.forEach(function (g) {
      var collapsed = openMap[g.status] === undefined ? Boolean(S.COLLAPSED_DEFAULT[g.status]) : !openMap[g.status];
      var archived = S.isArchive(g.status);
      out += '<section class="fh-group' + (collapsed ? " is-collapsed" : "") + (archived ? " is-archive" : "") + '" data-fh-group="' + esc(g.status) + '" style="' + S.cssVars(g.status) + '">' +
        '<header class="fh-group-head" data-fh-toggle-group="' + esc(g.status) + '" role="button" tabindex="0" aria-expanded="' + !collapsed + '">' +
          S.accent(g.status) +
          '<button type="button" class="fh-group-caret" aria-hidden="true" tabindex="-1">' + U.icon("chevronRight", "icon-xs") + "</button>" +
          '<span class="fh-group-name">' + esc(S.groupLabel(g.status)) + "</span>" +
          '<strong class="fh-group-count">' + esc(String(g.count)) + "</strong>" +
          '<span class="fh-group-bar" aria-hidden="true"></span>' +
          '<div class="fh-group-actions">' +
            (opts.canCreate && !archived ? '<button type="button" class="btn btn-xs btn-ghost fh-group-add" data-fh-add-in="' + esc(g.status) + '" title="' + esc(t("tasks.newTask")) + '">' + U.icon("plus", "icon-xs") + "<span>" + esc(t("tasks.newTask")) + "</span></button>" : "") +
          "</div>" +
        "</header>" +
        '<div class="fh-group-body"' + (collapsed ? " hidden" : "") + '>' +
          (g.count ? '<ul class="fh-rows">' + g.items.map(function (tk) { return rowHtml(tk, opts); }).join("") + "</ul>" : '<p class="t-meta fh-group-empty">' + esc(t("directory.empty")) + "</p>") +
        "</div>" +
      "</section>";
    });
    return out;
  }

  function rowHtml(task, opts) {
    var hero = heroThumb(task);
    var name = task.name || "—";
    var statusOpen = opts.canWrite ? '<button type="button" class="fh-status-pick" data-fh-status="' + esc(task.id) + '" data-fh-status-now="' + esc(task.status) + '" title="' + esc(t("inline.changeStatus")) + '" aria-haspopup="listbox">' + S.badge(task.status) + '<span class="status-caret" aria-hidden="true">▾</span></button>' : S.badge(task.status);
    return '<li class="fh-row" data-fh-row="' + esc(task.id) + '">' +
      '<a class="fh-row-main" href="task-details.html?id=' + encodeURIComponent(task.id) + '" data-fh-open="' + esc(task.id) + '">' +
        hero +
        '<span class="fh-row-name"><strong class="truncate">' + esc(name) + "</strong>" +
          '<span class="fh-row-meta">' + (task.sku ? '<span class="t-mono">' + esc(task.sku) + "</span>" : "") + (task.niche ? "<span>" + esc(task.niche) + "</span>" : "") + "</span></span>" +
        '<span class="fh-row-people">' +
          '<span class="fh-person" title="' + esc(t("col.marketer")) + '">' + U.icon("megaphone", "icon-xs") + "<span class=\"truncate\">" + esc(marketerOf(task) || t("common.unassigned")) + "</span></span>" +
          '<span class="fh-person" title="' + esc(t("col.websiteAssignee")) + '">' + U.icon("wrench", "icon-xs") + "<span class=\"truncate\">" + esc(peopleOf(task) || t("common.unassigned")) + "</span></span>" +
        "</span>" +
        '<span class="fh-row-side">' + prio(task) + marketDots(task) + '<span class="fh-row-date t-meta">' + esc(dateText(task)) + "</span>" + statusOpen + "</span>" +
      "</a></li>";
  }

  function heroThumb(task) {
    var best = bestHero(task);
    if (best) return '<span class="fh-thumb"><img src="' + esc(best) + '" alt="" loading="lazy" decoding="async"></span>';
    return '<span class="fh-thumb is-empty" aria-hidden="true">' + U.icon("package", "icon-xs") + "</span>";
  }
  function bestHero(task) {
    if (!task || !task.markets) return "";
    var order = [null, "MY", "SG"], src = "";
    order.some(function (m) {
      var mk = m ? task.markets[m] : null;
      var candidates = m ? (mk ? [mk] : []) : [task.markets.MY, task.markets.SG];
      candidates.some(function (x) {
        if (!x || !x.hero || x.hero.state !== "available") return false;
        src = (x.hero.thumb_url || x.hero.hero_url || "");
        if (src && U.sameOriginPath) src = U.sameOriginPath(src);
        return Boolean(src);
      });
      return Boolean(src);
    });
    return src;
  }

  /* ============================== BOARD ============================== */
  function boardHtml(lanes, opts) {
    return '<div class="fh-board" data-fh-board>' + lanes.map(function (lane) {
      return '<section class="fh-lane" data-fh-lane="' + esc(lane.key) + '" data-fh-lane-status="' + esc(lane.status || "") + '" style="' + (lane.status ? S.cssVars(lane.status) : "") + '">' +
        '<header class="fh-lane-head">' + (lane.status ? S.accent(lane.status) : "") +
          '<span class="fh-lane-name">' + esc(lane.title) + "</span>" +
          '<strong class="fh-lane-count">' + esc(String(lane.items.length)) + "</strong>" +
        "</header>" +
        '<div class="fh-lane-body" data-fh-drop="' + esc(lane.key) + '">' +
          (lane.items.length ? lane.items.map(function (tk) { return cardHtml(tk, opts); }).join("") : '<p class="fh-lane-empty t-meta">' + esc(t("board.emptyLane")) + "</p>") +
        "</div></section>";
    }).join("") + "</div>";
  }
  function cardHtml(task, opts) {
    return '<article class="fh-card" draggable="' + (opts.canWrite ? "true" : "false") + '" data-fh-card="' + esc(task.id) + '" data-fh-card-status="' + esc(task.status) + '">' +
      '<div class="fh-card-top"><span class="fh-card-name" title="' + esc(task.name || "") + '">' + esc(task.name || "—") + "</span>" + prio(task) + "</div>" +
      '<div class="fh-card-status">' + S.badge(task.status) + marketDots(task) + "</div>" +
      '<div class="fh-card-people"><span title="' + esc(t("col.marketer")) + '">' + U.icon("megaphone", "icon-xs") + "<span class=\"truncate\">" + esc(marketerOf(task) || t("common.unassigned")) + "</span></span>" +
        '<span title="' + esc(t("col.websiteAssignee")) + '">' + U.icon("wrench", "icon-xs") + "<span class=\"truncate\">" + esc(peopleOf(task) || t("common.unassigned")) + "</span></span></div>" +
      (dateText(task) ? '<div class="fh-card-date t-meta">' + U.icon("clock", "icon-xs") + "<span>" + esc(dateText(task)) + "</span></div>" : "") +
      '<button type="button" class="fh-card-open" data-fh-open="' + esc(task.id) + '" aria-label="' + esc(t("task.hero") + " " + (task.name || "")) + '"><span class="sr-only">' + esc(t("col.product")) + "</span></button>" +
    "</article>";
  }

  /* ============================== controller ============================== */
  function mountTaskWorkspace(root, ctx, kind) {
    var view = readView();
    var dirMount = FH.directoryPage ? FH.directoryPage(kind) : null;
    var host = doc.createElement("div");
    host.className = "fh-taskws";
    root.appendChild(host);

    var body = doc.createElement("div");
    host.appendChild(body);

    var inst = null, currentView = view, destroyed = false;

    function counts() {
      var tasks = FH.data.getTasks() || [];
      return { grouped: tasks.length, board: tasks.length, table: tasks.length };
    }
    function switchBar() {
      var bar = doc.createElement("div");
      bar.className = "fh-view-bar";
      bar.innerHTML = '<div class="page-head"><div class="page-title-block"><h2 class="page-title">' + esc(kind === "websites" ? t("page.websites") : t("page.tasks")) + '</h2><span class="result-count">' + esc(t("views.subtitle")) + "</span></div>" +
        '<div class="page-actions">' + switchHtml(currentView, counts(), kind) + "</div></div>";
      return bar;
    }

    function mountInto(viewId) {
      currentView = viewId;
      writeView(viewId);
      if (inst && inst.destroy) { try { inst.destroy(); } catch (e) {} inst = null; }
      host.innerHTML = "";
      host.appendChild(switchBar());
      var slot = doc.createElement("div");
      slot.className = "fh-view-slot fh-view-" + viewId;
      host.appendChild(slot);

      if (viewId === "table") {
        if (!dirMount) { slot.innerHTML = '<div class="empty">' + U.icon("alert") + "<h2>" + esc(t("error.generic")) + "</h2></div>"; return; }
        inst = dirMount.mount(slot, ctx) || {};
        return;
      }
      if (viewId === "grouped") inst = FH.groups ? FH.groups.mount(slot, ctx, kind) : {};
      else if (viewId === "board") inst = FH.board ? FH.board.mount(slot, ctx, kind) : {};
      if (inst && inst.destroy === undefined) inst.destroy = function () {};
    }

    host.addEventListener("click", function (e) {
      var b = e.target.closest("[data-fh-view]");
      if (!b) return;
      var next = b.getAttribute("data-fh-view");
      if (next === currentView) return;
      mountInto(next);
    });

    mountInto(view);
    return {
      onData: function (evt) { if (inst && inst.onData) inst.onData(evt); },
      onShow: function (params, opts) { if (inst && inst.onShow) inst.onShow(params, opts); },
      onLang: function () { mountInto(currentView); },
      hasUnsaved: function () { return Boolean(inst && inst.hasUnsaved && inst.hasUnsaved()); },
      refresh: function () { if (inst && inst.refresh) inst.refresh(); },
      destroy: function () { destroyed = true; if (inst && inst.destroy) { try { inst.destroy(); } catch (e) {} } }
    };
  }

  /* ---------- Grouped List controller ---------- */
  var groups = {
    mount: function (slot, ctx, kind) {
      var user = ctx.user, alive = true, loading = true;
      var defaults = { q: "", status: "", marketer: "", assignee: "", sort: "updated", page: 1, showKilled: FH.views.readKilled() };
      var f = readFilters(kind === "websites" ? "websites" : "tasks", defaults, ctx.params);
      f.showKilled = f.showKilled === true || f.showKilled === "1" || FH.views.readKilled();
      slot.innerHTML = '<div class="fh-group-wrap">' + (U.skeletonRows ? U.skeletonRows(6) : "") + "</div>";

      function currentList() { return filterTasks(kind, f, user); }
      function buildGroups(list) {
        var dist = S.distribution(list), map = Object.create(null);
        list.forEach(function (tk) { var k = S.key(tk.status); (map[k] = map[k] || []).push(tk); });
        var groupsList = [];
        /* Archive (KILL) is kept out of the visible workflow unless explicitly shown. */
        var showArchive = f.showKilled === true || f.showKilled === "1";
        dist.forEach(function (d) {
          if (S.isArchive(d.status) && !showArchive) return;
          var items = (map[d.status] || []).slice();
          items.sort(function (a, b) { return (b.updatedMs || 0) - (a.updatedMs || 0); });
          groupsList.push({ status: d.status, count: d.count, items: items.slice(0, 400) });
        });
        if (!showArchive) {
          var killCount = S.countTasks(list, "KILL") + S.countTasks(list, "COMPLETE");
          if (killCount) groupsList.push({ status: "__archive__", count: killCount, items: [], archiveOnly: true });
        }
        return groupsList;
      }
      function render() {
        if (!alive) return;
        var list = currentList(), groupsList = buildGroups(list);
        var canCreate = Boolean(user && user.role === "admin" && FH.editor);
        var html = '<div class="fh-group-tools"><div class="row-xs row-wrap">' +
          '<button type="button" class="btn btn-xs btn-secondary" data-fh-killed>' + U.icon("eye", "icon-xs") + "<span>" + esc(f.showKilled ? t("views.hideKilled") : t("views.showKilled")) + "</span></button>" +
          '<span class="result-count">' + esc(t("views.matching", { n: list.length })) + "</span></div>" +
          '<div class="fh-archive-note t-meta">' + esc(t("views.archiveNote")) + "</div></div>" +
          '<div class="fh-groups">' + groupsList.map(function (g) {
            if (g.archiveOnly) {
              return '<section class="fh-group is-archive is-collapsed" data-fh-group="__archive__"><header class="fh-group-head" data-fh-toggle-group="__archive__" role="button" tabindex="0" aria-expanded="false">' +
                '<span class="fh-group-name">' + esc(t("views.archiveGroup")) + '</span><strong class="fh-group-count">' + esc(String(g.count)) + "</strong>" +
                '<button type="button" class="btn btn-xs btn-secondary fh-group-add" data-fh-show-killed>' + esc(t("views.showKilled")) + "</button></header>" +
                '<div class="fh-group-body" hidden><p class="t-meta fh-group-empty">' + esc(t("views.archiveEmpty")) + "</p></div></section>";
            }
            return groupedHtml([g], { canCreate: canCreate });
          }).join("") + "</div>";
        slot.innerHTML = '<div class="fh-group-wrap">' + html + "</div>";
        loading = false;
      }
      function bind() {
        slot.addEventListener("click", function (e) {
          var toggle = e.target.closest("[data-fh-toggle-group]");
          if (toggle) {
            var key = toggle.getAttribute("data-fh-toggle-group");
            var sec = toggle.closest(".fh-group");
            var collapsed = sec.classList.toggle("is-collapsed");
            var body = sec.querySelector(".fh-group-body");
            body.hidden = collapsed;
            if (collapsed) body.setAttribute("hidden", ""); else body.removeAttribute("hidden");
            toggle.setAttribute("aria-expanded", String(!collapsed));
            var map = readOpen(); map[key] = !collapsed; writeOpen(map);
            return;
          }
          if (e.target.closest("[data-fh-show-killed]")) { f.showKilled = true; FH.views.writeKilled(true); render(); return; }
          if (e.target.closest("[data-fh-killed]")) { f.showKilled = !f.showKilled; FH.views.writeKilled(f.showKilled); render(); return; }
          if (e.target.closest("[data-fh-add-in]")) { if (FH.editor) FH.editor.openCreate(); return; }
          var st = e.target.closest("[data-fh-status]");
          if (st) {
            e.preventDefault();
            openStatusPicker(st, st.getAttribute("data-fh-status"), st.getAttribute("data-fh-status-now"));
            return;
          }
          var open = e.target.closest("[data-fh-open]");
          if (open && !e.metaKey && !e.ctrlKey) {
            e.preventDefault();
            if (FH.taskModal && FH.taskModal.open) FH.taskModal.open(open.getAttribute("data-fh-open"), "", { opener: open });
            else window.location.href = "task-details.html?id=" + encodeURIComponent(open.getAttribute("data-fh-open"));
          }
        });
        slot.addEventListener("keydown", function (e) {
          var toggle = e.target.closest("[data-fh-toggle-group]");
          if (!toggle) return;
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle.click(); }
        });
      }
      function openStatusPicker(anchor, taskId, current) {
        var task = FH.data.getTaskById(taskId);
        if (!task || !canWrite(user)) return;
        var statuses = (FH.data.getStatuses && FH.data.getStatuses()) || [];
        var options = statuses.filter(function (s) { return s && s.status; }).map(function (s) {
          return { value: s.status, label: s.status, swatch: S.hex(s.status), current: false };
        });
        if (!options.length) return;
        F.openPicker(anchor, {
          label: t("col.status"), multiple: false, searchable: true, selected: [String(current || task.status)],
          groups: [{ label: t("views.pickStatus"), options: options }],
          onApply: function (values) {
            var next = values[0];
            if (!next || next === String(current || task.status)) return;
            FH.data.updateTask({ taskId: taskId, inline: true, baseValues: { status: current || task.status }, changes: { status: next } })
              .then(function (res) {
                if (res && res.task && FH.data.updateTaskDetailCache) FH.data.updateTaskDetailCache(res.task);
                U.toast(t("inline.saved"));
                render();
              })
              .catch(function (err) {
                render();
                U.toast((err && err.message) || t("inline.failed"));
              });
          }
        });
      }
      bind();
      bootData(ctx, render);
      return {
        onData: function (evt) { if (evt && (evt.type === "data" || evt.type === "initializing")) render(); },
        onShow: function () { render(); },
        onLang: render, refresh: render, hasUnsaved: function () { return false; },
        destroy: function () { alive = false; }
      };
    }
  };

  /* ---------- Board controller ---------- */
  var board = {
    mount: function (slot, ctx, kind) {
      var user = ctx.user, alive = true;
      var defaults = { q: "", status: "", marketer: "", assignee: "", sort: "updated", page: 1 };
      var f = readFilters(kind === "websites" ? "websites" : "tasks", defaults, ctx.params);
      f.boardGroup = "status";
      slot.innerHTML = '<div class="fh-board-wrap">' + U.skeletonRows(6) + "</div>";

      function list() { return filterTasks(kind, f, user); }
      function laneTitleFor(key) { return key; }
      function lanes() {
        var tasks = list(), mode = f.boardGroup || "status";
        var map = Object.create(null), order = [];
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
        return order.map(function (k) { var l = map[k]; l.items.sort(function (a, b) { return (b.updatedMs || 0) - (a.updatedMs || 0); }); return l; });
      }
      function render() {
        var writable = canWrite(user), ls = lanes();
        var groupSel = '<label class="fh-board-group t-label">' + esc(t("board.groupBy")) +
          '<select class="select select-sm" id="fh-board-group"><option value="status"' + ((f.boardGroup || "status") === "status" ? " selected" : "") + ">" + esc(t("col.status")) + "</option>" +
          '<option value="marketer"' + (f.boardGroup === "marketer" ? " selected" : "") + ">" + esc(t("col.marketer")) + "</option>" +
          '<option value="assignee"' + (f.boardGroup === "assignee" ? " selected" : "") + ">" + esc(t("col.websiteAssignee")) + "</option></select></label>";
        var statusFilter = '<label class="fh-board-group t-label">' + esc(t("filter.status")) +
          '<select class="select select-sm" id="fh-board-status"><option value="">' + esc(t("filter.all")) + "</option>" +
          S.ORDER.map(function (s) { return '<option value="' + esc(s) + '"' + (f.status === s ? " selected" : "") + ">" + esc(S.groupLabel(s)) + "</option>"; }).join("") + "</select></label>";
        slot.innerHTML = '<div class="fh-board-tools"><div class="row-xs row-wrap">' + groupSel + statusFilter +
          '<span class="result-count">' + esc(t("views.matching", { n: list().length })) + "</span>" +
          (writable ? '<span class="t-meta">' + esc(t("board.dragNote")) + "</span>" : "") + "</div></div>" +
          '<div class="fh-board-scroll">' + boardHtml(ls, { canWrite: canWrite }) + "</div>";
      }
      function bind() {
        slot.addEventListener("change", function (e) {
          if (e.target.id === "fh-board-group") { f.boardGroup = e.target.value; render(); return; }
          if (e.target.id === "fh-board-status") { f.status = e.target.value; render(); }
        });
        slot.addEventListener("click", function (e) {
          var st = e.target.closest("[data-fh-status]");
          if (st) { e.preventDefault(); openStatusPicker(st, st.getAttribute("data-fh-status"), st.getAttribute("data-fh-status-now")); return; }
          var open = e.target.closest("[data-fh-open]");
          if (open) {
            e.preventDefault();
            if (FH.taskModal && FH.taskModal.open) FH.taskModal.open(open.getAttribute("data-fh-open"), "", { opener: open });
          }
        });
        if (!canWrite(user)) return;
        slot.addEventListener("dragstart", function (e) {
          var card = e.target.closest("[data-fh-card]");
          if (!card) return;
          dragId = card.getAttribute("data-fh-card");
          try { e.dataTransfer.setData("text/plain", dragId); e.dataTransfer.effectAllowed = "move"; } catch (x) {}
          card.classList.add("is-dragging");
        });
        slot.addEventListener("dragend", function (e) {
          var card = e.target.closest("[data-fh-card]");
          if (card) card.classList.remove("is-dragging");
          slot.querySelectorAll(".fh-lane.is-over").forEach(function (l) { l.classList.remove("is-over"); });
        });
        slot.addEventListener("dragover", function (e) {
          var lane = e.target.closest("[data-fh-drop]");
          if (!lane) return;
          e.preventDefault();
          lane.closest(".fh-lane").classList.add("is-over");
        });
        slot.addEventListener("dragleave", function (e) {
          var lane = e.target.closest("[data-fh-drop]");
          if (lane) lane.closest(".fh-lane").classList.remove("is-over");
        });
        slot.addEventListener("drop", function (e) {
          var lane = e.target.closest("[data-fh-drop]");
          if (!lane) return;
          e.preventDefault();
          lane.closest(".fh-lane").classList.remove("is-over");
          var taskId = e.dataTransfer ? e.dataTransfer.getData("text/plain") : dragId;
          if (!taskId) return;
          var task = FH.data.getTaskById(taskId), target = lane.getAttribute("data-fh-drop");
          if (!task) return;
          /* Status lanes: a genuine authorized ClickUp write; anything else is not draggable. */
          if (lane.getAttribute("data-fh-lane-status") && target !== S.key(task.status)) {
            moveStatus(task, lane.getAttribute("data-fh-lane-status"));
          }
        });
      }
      var dragId = null;
      function moveStatus(task, nextStatus) {
        var before = task.status;
        var base = { status: before };
        FH.data.updateTask({ taskId: task.id, inline: true, baseValues: base, changes: { status: nextStatus } })
          .then(function (res) {
            if (res && res.task && FH.data.updateTaskDetailCache) FH.data.updateTaskDetailCache(res.task);
            U.toast(t("board.statusMoved", { status: S.groupLabel(nextStatus) }));
            render();
          })
          .catch(function () {
            render(); /* the card returns to its confirmed lane */
            U.toast(t("board.moveFailed"));
          });
      }
      function openStatusPicker(anchor, taskId, current) {
        var task = FH.data.getTaskById(taskId);
        if (!task || !canWrite(user)) return;
        var options = ((FH.data.getStatuses && FH.data.getStatuses()) || []).map(function (s) { return { value: s.status, label: s.status, swatch: S.hex(s.status) }; });
        F.openPicker(anchor, {
          label: t("col.status"), multiple: false, searchable: true, selected: [String(current || task.status)],
          groups: [{ label: t("views.pickStatus"), options: options }],
          onApply: function (values) { var next = values[0]; if (next && next !== String(current || task.status)) moveStatus(task, next); }
        });
      }
      bind();
      bootData(ctx, render);
      return {
        onData: function (evt) { if (evt && (evt.type === "data" || evt.type === "initializing")) render(); },
        onShow: render, onLang: render, refresh: render, hasUnsaved: function () { return false; },
        destroy: function () { alive = false; }
      };
    }
  };

  function readKilled() { return FH.storage.read("fliphub.showKilled") === "1"; }
  function writeKilled(v) { try { FH.storage.write("fliphub.showKilled", v ? "1" : "0"); } catch (e) {} }

  FH.views = {
    version: "2.6.5",
    readKilled: readKilled, writeKilled: writeKilled, readView: readView, writeView: writeView,
    mount: function (root, ctx, kind) { return mountTaskWorkspace(root, ctx, kind); },
    mountGrouped: groups.mount, mountBoard: board.mount
  };
  FH.groups = groups; FH.board = board;

  /* 2.6.5 §10: the Tasks page becomes the status-based workspace. Grouped List is the default view,
     Board is the visual alternative and the original directory mount stays available as Table.
     The chosen view is remembered; switching never resets search, filters or task data. */
  FH.pages = FH.pages || {};
  FH.pages.tasks = {
    title: "page.tasks", keepAlive: true,
    mount: function (root, ctx) { return FH.views.mount(root, ctx, "tasks"); }
  };
})(window);
