/* PLNT FlipHub 2.2 — employee pages: website gallery (home), dashboard, websites/tasks directory, task details, preview and compare.
   All pages read the shared in-memory snapshot (FH.data); task details and previews fetch only the one record they need. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util, P = FH.preview;
  var CFG = window.FLIPHUB_CONFIG || {};
  function t(key, vars) { return FH.i18n.t(key, vars); }
  function esc(v) { return U.escapeHtml(v); }

  /* ---------------- shared model helpers ---------------- */
  var M = FH.model = {};
  M.marketerNames = function (task) {
    var names = (task.marketers || []).map(function (m) { return m.name; });
    if (names.length) return names.join(", ");
    if ((task.unmapped_assignees || []).length) return t("marketer.unmapped") + ": " + task.unmapped_assignees.map(function (a) { return a.name; }).join(", ");
    return t("common.unassigned");
  };
  M.marketerHtml = function (task) {
    var out = (task.marketers || []).map(function (m) { return '<span class="person">' + esc(m.name) + "</span>"; });
    (task.unmapped_assignees || []).forEach(function (a) { out.push('<span class="person is-unmapped" title="' + esc(t("marketer.unmappedTip") + (a.id ? " · ID " + a.id : "")) + '">' + esc(a.name) + ' <em>' + esc(t("marketer.unmappedShort")) + "</em></span>"); });
    return out.length ? out.join("") : '<span class="t-muted">' + esc(t("common.unassigned")) + "</span>";
  };
  M.websiteNames = function (task) {
    var list = task.website_assignees || [];
    return list.length ? list.map(function (u) { return u.name || u.username || u.id; }).join(", ") : t("common.unassigned");
  };
  M.websiteHtml = function (task) {
    var list = task.website_assignees || [];
    return list.length ? list.map(function (u) { return '<span class="person">' + esc(u.name || u.username || u.id) + "</span>"; }).join("") : '<span class="t-muted">' + esc(t("common.unassigned")) + "</span>";
  };
  M.status = function (task) { return U.statusPill(task.status, task.status_color); };
  M.marketPills = function (task) {
    return '<span class="mkt">' + ["MY", "SG"].map(function (m) {
      var mk = task.markets[m], h = P.health(mk);
      return '<span class="mkt-pill ' + (mk.available ? h.cls : "is-none") + '" title="' + esc(m + " · " + t(h.key)) + '">' + m + "</span>";
    }).join("") + "</span>";
  };
  M.isMine = function (task, user) {
    if (!user) return false;
    if (user.role === "admin") return false;
    if (user.role === "marketer") return (task.marketers || []).some(function (m) { return m.key === user.marketerKey; });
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
  M.taskHref = function (id, market) { return U.buildUrl("task-details.html", { id: id, market: market || "" }); };
  M.previewHref = function (id, market) { return U.buildUrl("preview.html", { id: id, market: market || "" }); };
  M.updated = function (task) { return task.date_updated ? U.formatDate(task.date_updated) : "—"; };
  M.actionsMenu = function (task, market) {
    var mk = task.markets[market], ext = P.externalUrl(mk), cu = U.safeUrl(task.clickup_url || "");
    return [
      { label: t("common.details"), icon: "info", href: M.taskHref(task.id, market) },
      { label: t("nav.compare"), icon: "columns", href: U.buildUrl("compare.html", { id: task.id }), disabled: !M.links(task) },
      { label: t("nav.quickQa"), icon: "clipboard", href: U.buildUrl("qa.html", { id: task.id, market: market }) },
      { divider: true },
      ext ? { label: t("product.openWebsite") + " (" + market + ")", icon: "globe", href: ext, external: true } : null,
      cu ? { label: t("tasks.openInClickUp"), icon: "external", href: cu, external: true } : null
    ];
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
  var FILTER_KEYS = ["q", "marketer", "status", "market", "assignee", "niche", "domain", "availability", "health", "view", "sort", "page"];
  function matches(task, f, user) {
    if (f.q && task._search.indexOf(f.q.trim().toLowerCase()) < 0) return false;
    if (f.status === "__active") { if (task.statusKey === "KILL") return false; }
    else if (f.status === "__live") { if (["RUNNING", "READY"].indexOf(task.statusKey) < 0) return false; }
    else if (f.status && task.statusKey !== U.statusKey(f.status)) return false;
    if (f.marketer === "__unmapped") { if ((task.marketers || []).length || !(task.unmapped_assignees || []).length) return false; }
    else if (f.marketer === "__none") { if ((task.marketers || []).length || (task.unmapped_assignees || []).length) return false; }
    else if (f.marketer === "__mine") { if (!M.isMine(task, user)) return false; }
    else if (f.marketer && !(task.marketers || []).some(function (m) { return m.key === f.marketer; })) return false;
    if (f.market && !task.markets[f.market].available) return false;
    if (f.assignee === "__none") { if ((task.website_assignees || []).length) return false; }
    else if (f.assignee && !(task.website_assignees || []).some(function (u) { return (u.id || u.username) === f.assignee; })) return false;
    if (f.niche && task.niche !== f.niche) return false;
    if (f.domain && !["MY", "SG"].some(function (m) { var mk = task.markets[m]; return mk.available && (mk.domain === f.domain || mk.domain.slice(-(f.domain.length + 1)) === "." + f.domain); })) return false;
    if (f.availability === "url" && !M.links(task)) return false;
    if (f.availability === "missing" && M.links(task)) return false;
    if (f.availability === "both" && M.links(task) < 2) return false;
    if (f.health) {
      var hs = ["MY", "SG"].filter(function (m) { return task.markets[m].available; }).map(function (m) { return task.markets[m].verify.status; });
      if (f.health === "secure" && !hs.some(function (s) { return s === "verified" || s === "https_original"; })) return false;
      if (f.health === "pending" && hs.indexOf("pending") < 0) return false;
      if (f.health === "failed" && hs.indexOf("failed") < 0) return false;
      if (f.health === "hero_missing" && !["MY", "SG"].some(function (m) { var s = task.markets[m].hero.state; return s === "pending" || s === "review" || s === "unavailable" || s === "importing"; })) return false;
    }
    return true;
  }
  function sortTasks(list, sort) {
    var copy = list.slice();
    if (sort === "name") copy.sort(function (a, b) { return a.name.localeCompare(b.name); });
    else if (sort === "created") copy.sort(function (a, b) { return (Date.parse(b.date_created || 0) || 0) - (Date.parse(a.date_created || 0) || 0); });
    else if (sort === "status") { var order = Object.create(null); M.statusList(list).forEach(function (s, i) { order[U.statusKey(s.name)] = i; }); copy.sort(function (a, b) { return (order[a.statusKey] || 0) - (order[b.statusKey] || 0) || b.updatedMs - a.updatedMs; }); }
    else copy.sort(function (a, b) { return b.updatedMs - a.updatedMs; });
    return copy;
  }
  function readFilters(key, defaults, params) {
    var f = Object.assign({}, defaults);
    var hasUrl = FILTER_KEYS.some(function (k) { return params && params.has(k); });
    if (hasUrl) FILTER_KEYS.forEach(function (k) { if (params.has(k)) f[k] = params.get(k) || ""; });
    else Object.assign(f, FH.storage.uiRead("filters." + key, {}) || {});
    f.page = Math.max(1, Number(f.page) || 1);
    return f;
  }
  function filterQuery(f, defaults) {
    var q = {};
    FILTER_KEYS.forEach(function (k) { if (f[k] !== undefined && String(f[k]) !== String(defaults[k] === undefined ? "" : defaults[k])) q[k] = f[k]; });
    if (String(f.page) === "1") delete q.page;
    return q;
  }
  function marketerOptions(tasks, includeSpecial, user) {
    var map = Object.create(null);
    tasks.forEach(function (task) { (task.marketers || []).forEach(function (m) { map[m.key] = m.name; }); });
    var opts = Object.keys(map).sort(function (a, b) { return map[a].localeCompare(map[b]); }).map(function (k) { return { value: k, label: map[k] }; });
    if (includeSpecial) { opts.push({ value: "__unmapped", label: t("marketer.unmappedFilter") }); opts.push({ value: "__none", label: t("common.unassigned") }); }
    if (user && user.role === "website_team") opts.unshift({ value: "__mine", label: t("filter.mine") });
    return opts;
  }
  function statusOptions(tasks, selected, extras) {
    var html = '<option value="">' + esc(t("filter.allStatuses")) + "</option>";
    (extras || []).forEach(function (e) { html += '<option value="' + e.value + '"' + (selected === e.value ? " selected" : "") + ">" + esc(e.label) + "</option>"; });
    M.statusList(tasks).forEach(function (s) { html += '<option value="' + esc(s.name) + '"' + (U.statusKey(selected) === U.statusKey(s.name) ? " selected" : "") + ">" + esc(s.name) + " (" + M.count(tasks, s.name) + ")</option>"; });
    return html;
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

  /* ---------------- directory: compact (default) and visual views ---------------- */
  function compactRow(task, market) {
    var mk = task.markets[market], canPreview = P.canEmbed(task, mk) || (mk.available && task.statusKey !== "KILL");
    return '<tr data-id="' + esc(task.id) + '"><td class="c-product"><a class="product-cell" href="' + esc(M.taskHref(task.id, market)) + '">' + P.heroThumbHtml(task, market) + '<span class="min-w-0"><span class="product-name">' + esc(task.name) + '</span><span class="product-sub">' + (task.sku ? '<span class="sub-sku t-mono">' + esc(task.sku) + " · </span>" : "") + esc([task.niche, task.id].filter(Boolean).join(" · ")) + "</span></span></a></td>" +
      '<td class="c-sku t-mono">' + esc(task.sku || "—") + '</td><td class="c-status">' + M.status(task) + '</td><td class="c-people" data-label="' + esc(t("col.marketer")) + '">' + M.marketerHtml(task) + '</td><td class="c-people c-web" data-label="' + esc(t("col.websiteAssignee")) + '">' + M.websiteHtml(task) + '</td><td class="c-mkt">' + M.marketPills(task) + '</td><td class="c-date">' + esc(M.updated(task)) + "</td>" +
      '<td class="c-actions"><div class="row-xs">' + (canPreview ? '<a class="btn btn-xs btn-primary" href="' + esc(M.previewHref(task.id, market)) + '">' + esc(t("nav.preview")) + "</a>" : '<span class="btn btn-xs btn-ghost is-static">' + esc(task.statusKey === "KILL" ? t("card.archived") : t("health.noUrl")) + "</span>") + '<button type="button" class="icon-btn" data-more="' + esc(task.id) + '" aria-haspopup="menu" aria-expanded="false" aria-label="' + esc(t("common.more")) + '">' + U.icon("more", "icon-sm") + "</button></div></td></tr>";
  }
  function compactTable(tasks, market) {
    return '<div class="table-wrap"><table class="dir-table"><thead><tr><th class="c-product">' + esc(t("col.product")) + '</th><th class="c-sku">SKU</th><th class="c-status">' + esc(t("col.status")) + '</th><th class="c-people">' + esc(t("col.marketer")) + '</th><th class="c-people">' + esc(t("col.websiteAssignee")) + '</th><th class="c-mkt">' + esc(t("col.websites")) + '</th><th class="c-date">' + esc(t("col.updated")) + '</th><th class="c-actions"><span class="sr-only">' + esc(t("common.actions")) + "</span></th></tr></thead><tbody>" + tasks.map(function (task) { return compactRow(task, P.defaultMarket(task, market)); }).join("") + "</tbody></table></div>";
  }
  function visualInfo(task, market) {
    var mk = task.markets[market];
    return '<div class="vis-top">' + M.status(task) + P.healthBadge(mk) + '</div><h3 class="vis-title"><a href="' + esc(M.taskHref(task.id, market)) + '">' + esc(task.name) + "</a></h3>" +
      '<dl class="kv-compact"><div><dt>SKU</dt><dd class="t-mono">' + esc(task.sku || "—") + "</dd></div><div><dt>" + esc(t("col.marketer")) + "</dt><dd>" + M.marketerHtml(task) + "</dd></div><div><dt>" + esc(t("col.websiteAssignee")) + "</dt><dd>" + M.websiteHtml(task) + "</dd></div><div><dt>" + esc(t("col.updated")) + "</dt><dd>" + esc(M.updated(task)) + "</dd></div></dl>" +
      '<div class="vis-actions"><div class="seg seg-sm" role="group" aria-label="' + esc(t("common.market")) + '"><button type="button" class="seg-btn' + (market === "MY" ? " is-active" : "") + '" data-vmarket="MY"' + (task.markets.MY.available ? "" : " disabled") + '>MY</button><button type="button" class="seg-btn' + (market === "SG" ? " is-active" : "") + '" data-vmarket="SG"' + (task.markets.SG.available ? "" : " disabled") + ">SG</button></div>" +
      (mk.available && task.statusKey !== "KILL" ? '<a class="btn btn-sm btn-primary" href="' + esc(M.previewHref(task.id, market)) + '">' + U.icon("maximize", "icon-sm") + "<span>" + esc(t("product.fullPreview")) + "</span></a>" : "") +
      '<button type="button" class="icon-btn" data-more="' + esc(task.id) + '" aria-haspopup="menu" aria-expanded="false" aria-label="' + esc(t("common.more")) + '">' + U.icon("more", "icon-sm") + "</button></div>";
  }
  function visualRow(task, market) {
    var mk = task.markets[market], embed = P.canEmbed(task, mk);
    var placeholder = !mk.available ? P.overlayHtml("missing") : task.statusKey === "KILL" ? P.overlayHtml("na", mk) : P.overlayHtml("insecure", mk);
    return '<article class="vis-row" data-id="' + esc(task.id) + '" data-market="' + market + '"><div class="vis-hero">' + P.heroHtml(task, market, { full: true, showFallbackLabel: true }) + "</div>" +
      '<div class="vis-preview"><div class="vis-frame"><div class="vis-frame-inner">' + (embed ? '<iframe data-vframe title="' + esc(task.name + " " + market) + '" referrerpolicy="strict-origin-when-cross-origin" sandbox="' + P.SANDBOX + '" loading="lazy"></iframe>' : "") + '</div><div class="frame-overlay" data-voverlay>' + (embed ? P.overlayHtml("loading") : placeholder) + "</div></div></div>" +
      '<div class="vis-info">' + visualInfo(task, market) + "</div></article>";
  }

  function directoryPage(kind) {
    return function mount(root, ctx) {
      var isWeb = kind === "websites";
      var defaults = { q: "", marketer: "", status: "", market: "", assignee: "", niche: "", domain: "", availability: isWeb ? "url" : "", health: "", view: "compact", sort: "updated", page: 1 };
      var f = readFilters(kind, defaults, ctx.params);
      var queue = null, rowsShown = [], advancedOpen = false;
      var refs = {};
      var title = isWeb ? t("page.websites") : t("page.tasks");
      function persist() { var copy = Object.assign({}, f); FH.storage.uiWrite("filters." + kind, copy); ctx.replaceQuery(filterQuery(f, defaults)); }
      function advancedCount() { return ["assignee", "niche", "domain", "health"].filter(function (k) { return f[k]; }).length + (f.availability !== defaults.availability ? 1 : 0); }
      function anyFilter() { return ["q", "marketer", "status", "market", "assignee", "niche", "domain", "health"].some(function (k) { return f[k]; }) || f.availability !== defaults.availability; }
      function renderFrame() {
        var tasks = FH.data.getTasks(), user = ctx.user;
        var assignees = (function () { var map = Object.create(null); tasks.forEach(function (task) { (task.website_assignees || []).forEach(function (u) { map[u.id || u.username] = u.name || u.username; }); }); return Object.keys(map).map(function (k) { return { value: k, label: map[k] }; }).sort(function (a, b) { return a.label.localeCompare(b.label); }); })();
        assignees.push({ value: "__none", label: t("common.unassigned") });
        var niches = distinct(tasks.map(function (x) { return x.niche; }));
        var domains = distinct(tasks.reduce(function (l, x) { ["MY", "SG"].forEach(function (m) { if (x.markets[m].available) l.push(x.markets[m].domain.split(".").slice(-2).join(".")); }); return l; }, []));
        root.innerHTML = '<div class="page-head"><div class="page-title-block"><h2 class="page-title">' + esc(title) + '</h2><span class="result-count" id="d-count"></span></div><div class="page-actions">' +
          (isWeb ? '<div class="seg" role="group" aria-label="' + esc(t("directory.view")) + '"><button type="button" class="seg-btn" data-view="compact">' + U.icon("list", "icon-sm") + "<span>" + esc(t("directory.compact")) + '</span></button><button type="button" class="seg-btn" data-view="visual">' + U.icon("grid", "icon-sm") + "<span>" + esc(t("directory.visual")) + "</span></button></div>" : "") + "</div></div>" +
          '<div class="filterbar" role="search"><label class="search"><span class="sr-only">' + esc(t("filter.search")) + "</span>" + U.icon("search", "icon-sm") + '<input type="search" id="f-q" value="' + esc(f.q) + '" placeholder="' + esc(t("filter.searchPlaceholder")) + '" autocomplete="off"></label>' +
          '<select id="f-marketer" class="select" aria-label="' + esc(t("col.marketer")) + '">' + optionList(marketerOptions(tasks, true, user), f.marketer, t("filter.allMarketers")) + "</select>" +
          '<select id="f-status" class="select" aria-label="' + esc(t("col.status")) + '">' + statusOptions(tasks, f.status, [{ value: "__active", label: t("filter.activeOnly") }, { value: "__live", label: t("filter.runningReady") }]) + "</select>" +
          '<div class="seg" role="group" aria-label="' + esc(t("common.market")) + '"><button type="button" class="seg-btn" data-market="">' + esc(t("filter.allMarkets")) + '</button><button type="button" class="seg-btn" data-market="MY">MY</button><button type="button" class="seg-btn" data-market="SG">SG</button></div>' +
          '<button type="button" class="btn btn-secondary" id="f-adv" aria-expanded="false" aria-controls="f-advanced">' + U.icon("sliders", "icon-sm") + "<span>" + esc(t("filter.advanced")) + '</span><span class="count-pill" id="f-adv-count"></span></button>' +
          '<div class="filterbar-end"><select id="f-sort" class="select" aria-label="' + esc(t("filter.sort")) + '"><option value="updated">' + esc(t("sort.updated")) + '</option><option value="created">' + esc(t("sort.created")) + '</option><option value="name">' + esc(t("sort.name")) + '</option><option value="status">' + esc(t("sort.status")) + "</option></select>" +
          '<button type="button" class="btn btn-ghost" id="f-clear">' + esc(t("filter.clear")) + "</button></div></div>" +
          '<div class="advanced" id="f-advanced" hidden><label class="field"><span>' + esc(t("col.websiteAssignee")) + '</span><select id="f-assignee" class="select">' + optionList(assignees, f.assignee, t("filter.allAssignees")) + "</select></label>" +
          '<label class="field"><span>' + esc(t("field.niche")) + '</span><select id="f-niche" class="select">' + optionList(niches, f.niche, t("filter.allNiches")) + "</select></label>" +
          '<label class="field"><span>' + esc(t("filter.domain")) + '</span><select id="f-domain" class="select">' + optionList(domains, f.domain, t("filter.allDomains")) + "</select></label>" +
          '<label class="field"><span>' + esc(t("filter.availability")) + '</span><select id="f-availability" class="select"><option value="">' + esc(t("filter.allRecords")) + '</option><option value="url">' + esc(t("filter.hasUrl")) + '</option><option value="both">' + esc(t("filter.bothMarkets")) + '</option><option value="missing">' + esc(t("health.noUrl")) + "</option></select></label>" +
          '<label class="field"><span>' + esc(t("filter.health")) + '</span><select id="f-health" class="select"><option value="">' + esc(t("filter.anyHealth")) + '</option><option value="secure">' + esc(t("filter.healthSecure")) + '</option><option value="pending">' + esc(t("health.pending")) + '</option><option value="failed">' + esc(t("health.failed")) + '</option><option value="hero_missing">' + esc(t("filter.heroMissing")) + "</option></select></label></div>" +
          '<div id="d-results" class="results"></div><nav class="pager" id="d-pager" aria-label="' + esc(t("common.pagination")) + '"></nav>';
        refs = { count: root.querySelector("#d-count"), results: root.querySelector("#d-results"), pager: root.querySelector("#d-pager"), adv: root.querySelector("#f-advanced"), advBtn: root.querySelector("#f-adv"), advCount: root.querySelector("#f-adv-count") };
        root.querySelector("#f-sort").value = f.sort;
        root.querySelector("#f-availability").value = f.availability;
        root.querySelector("#f-health").value = f.health;
        refs.adv.hidden = !advancedOpen; refs.advBtn.setAttribute("aria-expanded", String(advancedOpen));
        bind();
        drawControls();
        drawResults(true);
      }
      function drawControls() {
        root.querySelectorAll("[data-market]").forEach(function (b) { var on = b.getAttribute("data-market") === f.market; b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on)); });
        root.querySelectorAll("[data-view]").forEach(function (b) { var on = b.getAttribute("data-view") === f.view; b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on)); });
        var n = advancedCount(); refs.advCount.textContent = n ? String(n) : ""; refs.advCount.hidden = !n;
        var clear = root.querySelector("#f-clear"); if (clear) clear.hidden = !anyFilter();
      }
      function filtered() { return sortTasks(FH.data.getTasks().filter(function (task) { return matches(task, f, ctx.user); }), f.sort); }
      function drawResults(scrollKeep) {
        var list = filtered();
        var visual = isWeb && f.view === "visual";
        var per = visual ? Number(CFG.visualPageSize) || 6 : Number(FH.storage.read(FH.storage.KEYS.PAGE_SIZE)) || Number(CFG.pageSize) || 50;
        var pages = Math.max(1, Math.ceil(list.length / per));
        if (f.page > pages) f.page = pages;
        var start = (f.page - 1) * per, slice = list.slice(start, start + per);
        refs.count.textContent = list.length ? t("directory.showing", { from: start + 1, to: start + slice.length, total: list.length }) : t("directory.none");
        rowsShown = slice.map(function (x) { return x.id; });
        if (queue) { queue.destroy(); queue = null; }
        if (!list.length) {
          refs.results.innerHTML = M.empty("search", t("directory.empty"), anyFilter() ? t("directory.emptyCopy") : "", anyFilter() ? '<button type="button" class="btn btn-secondary" data-clear>' + esc(t("filter.clear")) + "</button>" : "");
          refs.pager.innerHTML = ""; persist(); return;
        }
        if (visual) {
          refs.results.innerHTML = '<div class="vis-list">' + slice.map(function (task) { return visualRow(task, P.defaultMarket(task, f.market)); }).join("") + "</div>";
          queue = P.createQueue(CFG.maxConcurrentPreviews);
          var items = [];
          refs.results.querySelectorAll(".vis-row").forEach(function (row) { var item = frameItem(row); if (item) items.push(item); });
          queue.add(items);
        } else refs.results.innerHTML = compactTable(slice, f.market);
        refs.pager.innerHTML = pagerHtml(f.page, pages);
        persist();
      }
      function frameItem(row) {
        var task = FH.data.getTaskById(row.getAttribute("data-id"));
        var iframe = row.querySelector("[data-vframe]");
        if (!task || !iframe) return null;
        var mk = task.markets[row.getAttribute("data-market")];
        var item = { iframe: iframe, overlay: row.querySelector("[data-voverlay]"), url: mk.secureUrl, market: mk };
        row._fhItem = item;
        return item;
      }
      /* Keyed update for data-only changes: keep unchanged row nodes (and their live iframes) in place,
         insert new rows, drop rows that left the page. Existing nodes are never re-appended, so iframes do not reload. */
      function reconcile(changed) {
        var visual = isWeb && f.view === "visual";
        var list = filtered();
        var per = visual ? Number(CFG.visualPageSize) || 6 : Number(FH.storage.read(FH.storage.KEYS.PAGE_SIZE)) || Number(CFG.pageSize) || 50;
        var pages = Math.max(1, Math.ceil(list.length / per));
        if (f.page > pages || !list.length) { drawResults(true); return; }
        var start = (f.page - 1) * per, slice = list.slice(start, start + per);
        var parent = visual ? refs.results.querySelector(".vis-list") : refs.results.querySelector(".dir-table tbody");
        if (!parent) { drawResults(true); return; }
        var existing = Object.create(null), changedSet = Object.create(null);
        (changed || []).forEach(function (id) { changedSet[id] = true; });
        [].slice.call(parent.children).forEach(function (node) { existing[node.getAttribute("data-id")] = node; });
        var wanted = Object.create(null), fresh = [];
        slice.forEach(function (task) { wanted[task.id] = true; });
        Object.keys(existing).forEach(function (id) { if (!wanted[id]) { var n = existing[id]; if (n._fhItem && queue) queue.remove(n._fhItem); n.parentNode.removeChild(n); delete existing[id]; } });
        var cursor = parent.firstElementChild;
        slice.forEach(function (task) {
          var node = existing[task.id];
          if (node && changedSet[task.id]) { updateRows([task.id]); node = parent.querySelector('[data-id="' + task.id + '"]'); }
          if (!node) {
            var tmp = document.createElement(visual ? "div" : "tbody");
            tmp.innerHTML = visual ? visualRow(task, P.defaultMarket(task, f.market)) : compactRow(task, P.defaultMarket(task, f.market));
            node = tmp.firstElementChild; fresh.push(node);
          }
          if (node === cursor) { cursor = cursor.nextElementSibling; return; }
          parent.insertBefore(node, cursor);
        });
        rowsShown = slice.map(function (x) { return x.id; });
        refs.count.textContent = t("directory.showing", { from: start + 1, to: start + slice.length, total: list.length });
        refs.pager.innerHTML = pagerHtml(f.page, pages);
        if (visual && queue) { var items = []; fresh.forEach(function (n) { var it = frameItem(n); if (it) items.push(it); }); queue.add(items); }
      }
      function updateRows(ids) {
        var visual = isWeb && f.view === "visual";
        ids.forEach(function (id) {
          var task = FH.data.getTaskById(id);
          var row = refs.results.querySelector('[data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]');
          if (!task || !row) return;
          if (!visual) { var tmp = document.createElement("tbody"); tmp.innerHTML = compactRow(task, P.defaultMarket(task, f.market)); row.parentNode.replaceChild(tmp.firstChild, row); return; }
          var market = row.getAttribute("data-market");
          if (!task.markets[market].available) market = P.defaultMarket(task, f.market);
          var item = row._fhItem, newUrl = P.canEmbed(task, task.markets[market]) ? task.markets[market].secureUrl : "";
          if ((item ? item.url : "") !== newUrl || row.getAttribute("data-market") !== market) {
            if (item && queue) queue.remove(item);
            var fresh = document.createElement("div"); fresh.innerHTML = visualRow(task, market);
            row.parentNode.replaceChild(fresh.firstChild, row);
            var nrow = refs.results.querySelector('[data-id="' + id + '"]'); var ni = nrow && frameItem(nrow); if (ni && queue) queue.add([ni]);
          } else {
            // Keep the live iframe untouched; refresh only the hero image and the text.
            row.querySelector(".vis-hero").innerHTML = P.heroHtml(task, market, { full: true, showFallbackLabel: true });
            row.querySelector(".vis-info").innerHTML = visualInfo(task, market);
          }
        });
      }
      function switchVisualMarket(row, market) {
        var task = FH.data.getTaskById(row.getAttribute("data-id"));
        if (!task || !task.markets[market].available) return;
        if (row._fhItem && queue) queue.remove(row._fhItem);
        var fresh = document.createElement("div"); fresh.innerHTML = visualRow(task, market);
        row.parentNode.replaceChild(fresh.firstChild, row);
        var nrow = refs.results.querySelector('[data-id="' + task.id + '"]'); var item = nrow && frameItem(nrow);
        if (item && queue) queue.add([item]);
      }
      var onSearch = U.debounce(function (value) { f.q = value; f.page = 1; drawControls(); drawResults(); }, 160);
      function bind() {
        var q = root.querySelector("#f-q");
        q.oninput = function () { onSearch(q.value); };
        [["marketer", "#f-marketer"], ["status", "#f-status"], ["assignee", "#f-assignee"], ["niche", "#f-niche"], ["domain", "#f-domain"], ["availability", "#f-availability"], ["health", "#f-health"], ["sort", "#f-sort"]].forEach(function (pair) {
          var el = root.querySelector(pair[1]); if (el) el.onchange = function () { f[pair[0]] = el.value; f.page = 1; drawControls(); drawResults(); };
        });
      }
      root.addEventListener("click", function (e) {
        var b;
        if ((b = e.target.closest("[data-market]"))) { f.market = b.getAttribute("data-market"); f.page = 1; drawControls(); drawResults(); return; }
        if ((b = e.target.closest("[data-view]"))) { f.view = b.getAttribute("data-view"); f.page = 1; drawControls(); drawResults(); return; }
        if (e.target.closest("#f-adv")) { advancedOpen = !advancedOpen; refs.adv.hidden = !advancedOpen; refs.advBtn.setAttribute("aria-expanded", String(advancedOpen)); return; }
        if (e.target.closest("#f-clear") || e.target.closest("[data-clear]")) { f = Object.assign({}, defaults, { view: f.view }); renderFrame(); return; }
        if ((b = e.target.closest("[data-page]")) && !b.disabled) { f.page = Number(b.getAttribute("data-page")); drawResults(); root.scrollIntoView({ block: "start" }); window.scrollTo(0, 0); return; }
        if ((b = e.target.closest("[data-more]"))) { var task = FH.data.getTaskById(b.getAttribute("data-more")); var row = b.closest("[data-market]"); if (task) U.showMenu(b, M.actionsMenu(task, row ? row.getAttribute("data-market") : P.defaultMarket(task, f.market))); return; }
        if ((b = e.target.closest("[data-vmarket]")) && !b.disabled) { switchVisualMarket(b.closest(".vis-row"), b.getAttribute("data-vmarket")); return; }
        if ((b = e.target.closest("[data-frame-retry]"))) { var r = b.closest(".vis-row"); if (r && r._fhItem && queue) queue.reload(r._fhItem); }
      });
      waitForData(root, ctx, title, renderFrame);
      return {
        onData: function (evt) {
          if (!refs.results) { if (FH.data.getState().loaded) renderFrame(); return; }
          if (evt.type !== "data") return;
          if (evt.first) { renderFrame(); return; }
          var before = rowsShown.join(","), list = filtered();
          var per = isWeb && f.view === "visual" ? Number(CFG.visualPageSize) || 6 : Number(FH.storage.read(FH.storage.KEYS.PAGE_SIZE)) || Number(CFG.pageSize) || 50;
          var after = list.slice((f.page - 1) * per, f.page * per).map(function (x) { return x.id; }).join(",");
          if (before === after) { updateRows(evt.changed.filter(function (id) { return rowsShown.indexOf(id) >= 0; })); refs.count.textContent = t("directory.showing", { from: (f.page - 1) * per + 1, to: (f.page - 1) * per + rowsShown.length, total: list.length }); }
          else reconcile(evt.changed);
        },
        onShow: function (params, info) {
          var hasUrl = FILTER_KEYS.some(function (k) { return params && params.has(k); });
          var next = hasUrl ? readFilters(kind, defaults, params) : null;
          var same = next && FILTER_KEYS.every(function (k) { return String(next[k] === undefined ? "" : next[k]) === String(f[k] === undefined ? "" : f[k]); });
          if (hasUrl && !same) { f = next; if (refs.results) renderFrame(); }
          else if (hasUrl && same && info && info.dataDirty && refs.results) drawResults(true);
          else if (refs.results) { ctx.replaceQuery(filterQuery(f, defaults)); if (info && info.dataDirty) drawResults(true); }
          if (queue) queue.resume();
        },
        onHide: function () { if (queue) queue.pause(); onSearch.cancel(); },
        onLang: function () { if (refs.results) renderFrame(); },
        destroy: function () { if (queue) queue.destroy(); onSearch.cancel(); }
      };
    };
  }

  /* ---------------- website gallery: internal homepage for authenticated employees ---------------- */
  function mountGallery(root, ctx) {
    var defaults = { q: "", market: FH.storage.read(FH.storage.KEYS.MARKET) || "MY", marketer: "", status: "RUNNING", sort: "updated" };
    var f = Object.assign({}, defaults, FH.storage.uiRead("filters.gallery", {}) || {});
    ["q", "market", "marketer", "status"].forEach(function (k) { if (ctx.params && ctx.params.has(k)) f[k] = ctx.params.get(k); });
    var shown = Number(CFG.galleryBatch) || 24, refs = {};
    function persist() { FH.storage.uiWrite("filters.gallery", f); var q = filterQuery(f, defaults); ctx.replaceQuery(q); }
    function list() {
      return sortTasks(FH.data.getTasks().filter(function (task) {
        return matches(task, { q: f.q, status: f.status, marketer: f.marketer, market: f.market }, ctx.user);
      }), "updated");
    }
    function card(task) {
      var m = task.markets[f.market].available ? f.market : P.defaultMarket(task, f.market), mk = task.markets[m];
      var canPreview = mk.available && task.statusKey !== "KILL";
      return '<article class="g-card" data-id="' + esc(task.id) + '"><a class="g-media" href="' + esc(canPreview ? M.previewHref(task.id, m) : M.taskHref(task.id, m)) + '" aria-label="' + esc(task.name) + '">' + P.heroHtml(task, m, { showFallbackLabel: false }) + "</a>" +
        '<div class="g-body"><div class="g-title-row"><a class="g-title" href="' + esc(M.taskHref(task.id, m)) + '">' + esc(task.name) + "</a></div>" +
        '<div class="g-meta t-meta"><span class="truncate">' + esc(M.marketerNames(task)) + '</span><span class="t-mono">' + esc(task.sku || "") + "</span></div>" +
        '<div class="g-foot">' + M.marketPills(task) + '<div class="row-xs">' + (canPreview ? '<a class="btn btn-xs btn-primary" href="' + esc(M.previewHref(task.id, m)) + '">' + esc(t("nav.preview")) + "</a>" : "") + (P.externalUrl(mk) ? '<a class="icon-btn" href="' + esc(P.externalUrl(mk)) + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("product.openWebsite")) + '" aria-label="' + esc(t("product.openWebsite")) + '">' + U.icon("external", "icon-sm") + "</a>" : "") + "</div></div></div></article>";
    }
    function render() {
      var tasks = FH.data.getTasks();
      var mOpts = marketerOptions(tasks, false, ctx.user);
      root.innerHTML = '<div class="page-head"><div class="page-title-block"><h2 class="page-title">' + esc(t("gallery.title")) + '</h2><span class="result-count" id="g-count"></span></div><div class="page-actions"><a class="btn btn-secondary" href="dashboard.html">' + U.icon("home", "icon-sm") + "<span>" + esc(t("page.dashboard")) + '</span></a><a class="btn btn-secondary" href="websites.html">' + U.icon("list", "icon-sm") + "<span>" + esc(t("gallery.directory")) + "</span></a></div></div>" +
        '<div class="filterbar" role="search"><label class="search"><span class="sr-only">' + esc(t("filter.search")) + "</span>" + U.icon("search", "icon-sm") + '<input type="search" id="g-q" value="' + esc(f.q) + '" placeholder="' + esc(t("filter.searchPlaceholder")) + '" autocomplete="off"></label>' +
        '<div class="seg" role="group" aria-label="' + esc(t("common.market")) + '"><button type="button" class="seg-btn" data-gmarket="MY">' + esc(t("market.MY")) + '</button><button type="button" class="seg-btn" data-gmarket="SG">' + esc(t("market.SG")) + "</button></div>" +
        (mOpts.length > 1 ? '<select id="g-marketer" class="select" aria-label="' + esc(t("col.marketer")) + '">' + optionList(mOpts, f.marketer, t("filter.allMarketers")) + "</select>" : "") +
        '<select id="g-status" class="select" aria-label="' + esc(t("col.status")) + '">' + statusOptions(tasks, f.status, [{ value: "__live", label: t("filter.runningReady") }, { value: "__active", label: t("filter.activeOnly") }]) + "</select></div>" +
        '<div id="g-results"></div><div class="more-row" id="g-more"></div>';
      refs = { count: root.querySelector("#g-count"), results: root.querySelector("#g-results"), more: root.querySelector("#g-more") };
      var q = root.querySelector("#g-q");
      var onQ = U.debounce(function () { f.q = q.value; shown = Number(CFG.galleryBatch) || 24; draw(); }, 160);
      q.oninput = onQ;
      var mSel = root.querySelector("#g-marketer"); if (mSel) mSel.onchange = function () { f.marketer = mSel.value; shown = Number(CFG.galleryBatch) || 24; draw(); };
      var sSel = root.querySelector("#g-status"); sSel.onchange = function () { f.status = sSel.value; shown = Number(CFG.galleryBatch) || 24; draw(); };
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
      if ((b = e.target.closest("[data-gmarket]"))) { f.market = b.getAttribute("data-gmarket"); FH.storage.write(FH.storage.KEYS.MARKET, f.market); draw(); return; }
      if (e.target.closest("#g-more-btn")) { shown += Number(CFG.galleryBatch) || 24; draw(); }
    });
    waitForData(root, ctx, t("gallery.title"), render);
    return {
      onData: function (evt) {
        if (!refs.results) { if (FH.data.getState().loaded) render(); return; }
        if (evt.type !== "data") return;
        if (evt.first) { render(); return; }
        evt.changed.forEach(function (id) {
          var el = refs.results.querySelector('.g-card[data-id="' + id + '"]'), task = FH.data.getTaskById(id);
          if (el && task && matches(task, { q: f.q, status: f.status, marketer: f.marketer, market: f.market }, ctx.user)) { var tmp = document.createElement("div"); tmp.innerHTML = card(task); el.parentNode.replaceChild(tmp.firstChild, el); }
        });
        if (evt.added.length || evt.removed.length || evt.changed.some(function (id) { var x = FH.data.getTaskById(id); return !x || !refs.results.querySelector('.g-card[data-id="' + id + '"]') !== !matches(x, { q: f.q, status: f.status, marketer: f.marketer, market: f.market }, ctx.user); })) draw();
      },
      onShow: function (params, info) { if (refs.results) { persist(); if (info && info.dataDirty) draw(); } },
      onLang: function () { if (refs.results) render(); },
      destroy: function () {}
    };
  }

  /* ---------------- dashboard ---------------- */
  function mountDashboard(root, ctx) {
    function render() {
      var tasks = FH.data.getTasks(), user = ctx.user, admin = user.role === "admin";
      var statuses = M.statusList(tasks);
      var live = tasks.filter(function (x) { return x.statusKey === "RUNNING" && M.links(x); }).length;
      var eligible = 0, heroes = 0, links = 0, secure = 0, failed = 0, review = 0;
      tasks.forEach(function (x) { ["MY", "SG"].forEach(function (m) { var mk = x.markets[m]; if (mk.available) { links += 1; if (mk.verify.status === "verified" || mk.verify.status === "https_original") secure += 1; if (mk.verify.status === "failed") failed += 1; } if (mk.hero.state !== "not_applicable") { eligible += 1; if (mk.hero.state === "available") heroes += 1; if (mk.hero.state === "review") review += 1; } }); });
      var unmapped = tasks.filter(function (x) { return !(x.marketers || []).length && (x.unmapped_assignees || []).length; }).length;
      var noUrl = tasks.filter(function (x) { return !M.links(x) && ["KILL", "COMPLETE"].indexOf(x.statusKey) < 0; }).length;
      var recent = sortTasks(tasks, "updated").slice(0, 8);
      var changes = FH.data.getChanges().slice(0, 10);
      var greetKey = new Date().getHours() < 12 ? "dash.morning" : new Date().getHours() < 18 ? "dash.afternoon" : "dash.evening";
      function metric(label, value, foot, href, cls) { return '<a class="metric ' + (cls || "") + '" href="' + esc(href) + '"><span class="metric-label">' + esc(label) + '</span><span class="metric-value">' + esc(value) + '</span><span class="metric-foot">' + esc(foot) + "</span></a>"; }
      var attention = admin ? failed + review + unmapped : noUrl;
      root.innerHTML = '<div class="page-head"><div class="page-title-block"><h2 class="page-title">' + esc(t(greetKey, { name: user.name.split(" ")[0] })) + '</h2><span class="result-count">' + esc(FH.auth.roleLabel(user.role) + " · " + t("dash.tasksVisible", { n: tasks.length })) + '</span></div><div class="page-actions"><a class="btn btn-primary" href="index.html">' + U.icon("grid", "icon-sm") + "<span>" + esc(t("gallery.title")) + "</span></a></div></div>" +
        '<div class="status-strip" aria-label="' + esc(t("dash.workflow")) + '">' + statuses.map(function (s) { var c = U.toHexColor(s.color); return '<a class="status-chip" href="' + esc(U.buildUrl("tasks.html", { status: s.name })) + '"' + (c ? ' style="--c:' + c + '"' : "") + '><span class="dot"></span><span class="status-chip-name">' + esc(s.name) + '</span><strong>' + M.count(tasks, s.name) + "</strong></a>"; }).join("") + "</div>" +
        '<div class="metric-grid">' +
        metric(t("dash.live"), live, t("dash.liveFoot"), U.buildUrl("websites.html", { status: "RUNNING" }), "is-ok") +
        metric(t("dash.heroes"), heroes + " / " + eligible, t("dash.heroesFoot"), U.buildUrl("websites.html", { health: "hero_missing", availability: "url" })) +
        metric(t("dash.secure"), secure + " / " + links, t("dash.secureFoot"), U.buildUrl("websites.html", { health: "pending" })) +
        metric(admin ? t("dash.attention") : t("dash.noUrl"), attention, admin ? t("dash.attentionFoot", { failed: failed, review: review, unmapped: unmapped }) : t("dash.noUrlFoot"), admin ? "integration.html" : U.buildUrl("tasks.html", { availability: "missing", status: "__active" }), attention ? "is-warn" : "") +
        "</div>" +
        '<div class="dash-grid"><section class="panel"><div class="panel-head"><h3>' + esc(t("dash.recentChanges")) + '</h3><span class="t-meta">' + esc(t("dash.fromClickUp")) + "</span></div>" +
        (changes.length ? '<ul class="list">' + changes.map(function (c) { return '<li class="list-item"><a class="min-w-0" href="' + esc(M.taskHref(c.id)) + '"><strong class="truncate">' + esc(c.name) + '</strong><span class="t-meta">' + esc(t("change." + c.kind)) + (c.from || c.to ? " · " + esc((c.from ? c.from + " → " : "") + (c.to || "")) : "") + '</span></a><span class="t-meta nowrap">' + esc(U.relativeTime(c.at)) + "</span></li>"; }).join("") + "</ul>" : '<p class="panel-empty">' + esc(t("dash.noChanges")) + "</p>") + "</section>" +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("dash.recentlyUpdated")) + '</h3><a class="btn btn-xs btn-ghost" href="tasks.html">' + esc(t("common.viewAll")) + "</a></div>" +
        (recent.length ? '<ul class="list">' + recent.map(function (x) { var m = P.defaultMarket(x); return '<li class="list-item"><a class="row-sm min-w-0" href="' + esc(M.taskHref(x.id, m)) + '">' + P.heroThumbHtml(x, m) + '<span class="min-w-0"><strong class="truncate">' + esc(x.name) + '</strong><span class="t-meta truncate">' + esc(M.marketerNames(x) + " · " + M.updated(x)) + "</span></span></a>" + M.status(x) + "</li>"; }).join("") + "</ul>" : '<p class="panel-empty">' + esc(t("common.noData")) + "</p>") + "</section></div>";
    }
    waitForData(root, ctx, t("page.dashboard"), render);
    var dirty = false;
    return {
      onData: function (evt) { if (evt.type === "data" || !root.querySelector(".metric-grid")) { if (FH.data.getState().loaded) render(); } },
      onShow: function (p, info) { if (info && info.dataDirty) render(); },
      onLang: function () { if (FH.data.getState().loaded) render(); },
      destroy: function () { dirty = false; }
    };
  }

  /* ---------------- task details: one record from the server, no full list download ---------------- */
  function mountTaskDetails(root, ctx) {
    var id = U.cleanId(ctx.params.get("id") || "");
    var st = { task: FH.data.getTaskById(id), detail: null, market: "", error: null, candidates: null, candidateError: null, busy: false };
    function value(v) { return v === null || v === undefined || v === "" ? '<span class="t-muted">' + esc(t("common.notSet")) + "</span>" : esc(v); }
    function checkbox(v) { return v === true ? '<span class="check is-on">' + U.icon("check", "icon-xs") + esc(t("common.yes")) + "</span>" : v === false ? '<span class="check">' + esc(t("common.no")) + "</span>" : value(v); }
    function render() {
      var task = st.detail || st.task;
      if (!task) {
        if (st.error) { root.innerHTML = M.empty(st.error.code === "NOT_FOUND" ? "layers" : "wifiOff", st.error.code === "NOT_FOUND" ? t("task.missing") : t("error.connection"), st.error.code === "NOT_FOUND" ? t("task.missingCopy") : U.errText(st.error), '<a class="btn btn-secondary" href="tasks.html">' + esc(t("task.back")) + "</a>"); return; }
        root.innerHTML = '<div class="page-head"><h2 class="page-title">' + esc(t("page.taskDetails")) + "</h2></div>" + U.skeletonRows(6);
        return;
      }
      if (!st.market) st.market = P.defaultMarket(task, ctx.params.get("market"));
      var mk = task.markets[st.market], cu = U.safeUrl(task.clickup_url || ""), d = st.detail;
      var heroAdmin = ctx.user.role === "admin" && d && d.markets[st.market].hero.admin;
      var hstate = task.markets[st.market].hero.state;
      root.innerHTML = '<a class="back-link" href="tasks.html" data-back>' + U.icon("arrowLeft", "icon-sm") + "<span>" + esc(t("task.back")) + "</span></a>" +
        '<div class="page-head detail-head"><div class="page-title-block"><h2 class="page-title">' + esc(task.name) + '</h2><div class="row-xs row-wrap">' + M.status(task) + (task.sku ? '<span class="chip t-mono">' + esc(task.sku) + "</span>" : "") + '<span class="t-meta t-mono">' + esc(task.id) + "</span></div></div>" +
        '<div class="page-actions">' + (mk.available && task.statusKey !== "KILL" ? '<a class="btn btn-primary" href="' + esc(M.previewHref(task.id, st.market)) + '">' + U.icon("maximize", "icon-sm") + "<span>" + esc(t("nav.preview")) + "</span></a>" : "") +
        '<a class="btn btn-secondary" href="' + esc(U.buildUrl("compare.html", { id: task.id })) + '">' + esc(t("nav.compare")) + '</a><a class="btn btn-secondary" href="' + esc(U.buildUrl("qa.html", { id: task.id, market: st.market })) + '">' + esc(t("nav.quickQa")) + "</a>" +
        (cu ? '<a class="btn btn-secondary" href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer">' + U.icon("external", "icon-sm") + "<span>" + esc(t("tasks.openInClickUp")) + "</span></a>" : "") + "</div></div>" +
        '<div class="detail-grid"><div class="detail-side"><section class="panel"><div class="panel-head"><h3>' + esc(t("task.hero")) + '</h3><div class="seg seg-sm"><button type="button" class="seg-btn' + (st.market === "MY" ? " is-active" : "") + '" data-dmarket="MY"' + (task.markets.MY.available ? "" : " disabled") + '>MY</button><button type="button" class="seg-btn' + (st.market === "SG" ? " is-active" : "") + '" data-dmarket="SG"' + (task.markets.SG.available ? "" : " disabled") + ">SG</button></div></div>" +
        '<div class="detail-hero">' + P.heroHtml(task, st.market, { full: true, eager: true, showFallbackLabel: true }) + '</div><div class="panel-foot t-meta">' + esc(t(P.heroStateMeta(hstate).key)) + (task.markets[st.market].hero.updated_at ? " · " + esc(U.formatDateTime(task.markets[st.market].hero.updated_at)) : "") + (task.markets[st.market].hero.thumb_kind === "original-fallback" ? " · " + esc(t("hero.originalAsThumb")) : "") + "</div></section>" +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("task.websites")) + "</h3></div><div class=\"panel-body stack-8\">" + ["MY", "SG"].map(function (m) {
          var x = task.markets[m], ext = P.externalUrl(x);
          return '<div class="site-line"><div class="row-between"><strong>' + esc(t("market." + m)) + "</strong>" + P.healthBadge(x) + "</div>" + (x.available ? '<a class="t-mono site-url" href="' + esc(ext || x.url) + '" target="_blank" rel="noopener noreferrer">' + esc(x.url) + "</a>" + (P.healthDetail(x) ? '<span class="t-meta">' + esc(P.healthDetail(x)) + "</span>" : "") : '<span class="t-muted">' + esc(t("health.noUrl")) + "</span>") +
            (ctx.user.role === "admin" && x.available && x.verify.status !== "https_original" ? '<button type="button" class="btn btn-xs btn-ghost" data-verify="' + m + '">' + esc(t("admin.verifyNow")) + "</button>" : "") + "</div>";
        }).join("") + "</div></section></div>" +
        '<div class="detail-main"><section class="panel"><div class="panel-head"><h3>' + esc(t("task.fields")) + '</h3><span class="t-meta">' + esc(t("task.fromClickUp")) + "</span></div>" +
        '<dl class="field-grid">' +
        "<div><dt>" + esc(t("field.product")) + "</dt><dd>" + esc(task.name) + "</dd></div>" +
        "<div><dt>" + esc(t("col.status")) + "</dt><dd>" + M.status(task) + "</dd></div>" +
        "<div><dt>" + esc(t("field.marketers")) + "</dt><dd>" + M.marketerHtml(task) + "</dd></div>" +
        "<div><dt>" + esc(t("col.websiteAssignee")) + "</dt><dd>" + M.websiteHtml(task) + "</dd></div>" +
        "<div><dt>SKU</dt><dd class=\"t-mono\">" + value(task.sku) + "</dd></div>" +
        "<div><dt>" + esc(t("field.niche")) + "</dt><dd>" + value(task.niche) + "</dd></div>" +
        "<div><dt>" + esc(t("field.stateStatus")) + "</dt><dd>" + value(task.state_status) + "</dd></div>" +
        "<div><dt>" + esc(t("field.totalVariants")) + "</dt><dd>" + value(task.total_variants) + "</dd></div>" +
        "<div><dt>" + esc(t("field.htmlForm")) + "</dt><dd>" + checkbox(task.html_order_form) + "</dd></div>" +
        "<div><dt>" + esc(t("field.pixelForm")) + "</dt><dd>" + checkbox(task.pixel_order_form) + "</dd></div>" +
        "<div><dt>" + esc(t("field.created")) + "</dt><dd>" + value(task.date_created ? U.formatDateTime(task.date_created) : "") + "</dd></div>" +
        "<div><dt>" + esc(t("col.updated")) + "</dt><dd>" + value(task.date_updated ? U.formatDateTime(task.date_updated) : "") + "</dd></div>" +
        '<div><dt>MY link</dt><dd class="t-mono break">' + value(task.markets.MY.url) + "</dd></div>" +
        '<div><dt>SG link</dt><dd class="t-mono break">' + value(task.markets.SG.url) + "</dd></div>" +
        "<div><dt>TikTok</dt><dd>" + (d ? (d.tiktok_link ? '<a class="link break" href="' + esc(d.tiktok_link) + '" target="_blank" rel="noopener noreferrer">' + esc(d.tiktok_link) + "</a>" : value(null)) : '<span class="skeleton skeleton-text"></span>') + "</dd></div>" +
        '<div class="span-2"><dt>' + esc(t("field.productCost")) + "</dt><dd>" + (d ? (d.product_cost ? '<p class="pre">' + esc(d.product_cost) + "</p>" : value(null)) : '<span class="skeleton skeleton-text"></span>') + "</dd></div>" +
        '<div class="span-2"><dt>' + esc(t("field.remarks")) + "</dt><dd>" + (d ? (d.remarks ? '<p class="pre">' + esc(d.remarks) + "</p>" : value(null)) : '<span class="skeleton skeleton-text"></span>') + "</dd></div>" +
        "</dl>" + (st.error && st.task ? '<div class="note note-warn">' + esc(U.errText(st.error)) + "</div>" : "") + '<p class="panel-foot t-meta">' + U.icon("shield", "icon-xs") + " " + esc(t("task.readOnlyNote")) + "</p></section>" +
        (heroAdmin || (ctx.user.role === "admin" && ["review", "unavailable", "pending"].indexOf(hstate) >= 0) ? heroAdminPanel(task, heroAdmin) : "") + "</div></div>";
    }
    function heroAdminPanel(task, info) {
      var saved = info && info.candidates ? info.candidates : null;
      var list = st.candidates ? st.candidates.candidates : saved;
      var html = '<section class="panel"><div class="panel-head"><h3>' + esc(t("hero.adminTitle")) + '</h3><span class="chip">' + esc(t("role.admin")) + "</span></div><div class=\"panel-body stack-8\">";
      if (info) html += '<p class="t-meta">' + esc(t(P.heroStateMeta(info.state).key)) + (info.reason ? " · " + esc(t("reason." + info.reason) !== "reason." + info.reason ? t("reason." + info.reason) : info.reason) : "") + (info.attempts ? " · " + esc(t("hero.attempts", { n: info.attempts })) : "") + (info.method ? " · " + esc(info.method) : "") + "</p>";
      if (st.candidateError) html += '<div class="note note-warn">' + esc(st.candidateError) + "</div>";
      if (list && list.length) html += '<div class="cand-grid">' + list.map(function (c, i) { return '<figure class="cand"><img src="' + esc(U.safeUrl(c.url)) + '" alt="" loading="lazy" referrerpolicy="no-referrer"><figcaption><span class="t-meta truncate">' + esc((c.label || "") + (c.width ? " · " + c.width + "×" + (c.height || "?") : "")) + '</span><button type="button" class="btn btn-xs btn-primary" data-use="' + i + '"' + (st.busy ? " disabled" : "") + ">" + esc(t("hero.useImage")) + "</button></figcaption></figure>"; }).join("") + "</div>";
      else if (list) html += '<p class="t-meta">' + esc(t("hero.noCandidates")) + "</p>";
      html += '<div class="row-sm"><button type="button" class="btn btn-sm btn-secondary" id="find-cand"' + (st.busy ? " disabled" : "") + ">" + U.icon("search", "icon-sm") + "<span>" + esc(t("hero.findCandidates")) + "</span></button></div></div></section>";
      return html;
    }
    function loadDetail(force) {
      st.error = null;
      FH.data.getTaskDetail(id, force).then(function (task) { st.detail = task; render(); }).catch(function (err) { if (FH.data.isAuthError(err) && err.code !== "FORBIDDEN") return; st.error = err; render(); });
    }
    root.addEventListener("click", function (e) {
      var b;
      if ((b = e.target.closest("[data-dmarket]")) && !b.disabled) { st.market = b.getAttribute("data-dmarket"); st.candidates = null; st.candidateError = null; ctx.replaceQuery({ id: id, market: st.market }); render(); return; }
      if ((b = e.target.closest("[data-verify]"))) { b.disabled = true; FH.data.admin.verifyNow(id, b.getAttribute("data-verify")).then(function () { U.toast(t("admin.verifyDone"), "ok"); loadDetail(true); }).catch(function (err) { U.toast(U.errText(err), "error"); b.disabled = false; }); return; }
      if (e.target.closest("#find-cand")) { st.busy = true; render(); FH.data.admin.heroCandidates(id, st.market).then(function (res) { st.candidates = res; st.candidateError = res.candidates && res.candidates.length ? null : res.note; }).catch(function (err) { st.candidateError = U.errText(err); }).finally(function () { st.busy = false; render(); }); return; }
      if ((b = e.target.closest("[data-use]"))) {
        var info = st.detail && st.detail.markets[st.market].hero.admin;
        var list = st.candidates ? st.candidates.candidates : info && info.candidates;
        var c = list && list[Number(b.getAttribute("data-use"))];
        if (!c) return;
        st.busy = true; render();
        FH.data.admin.cacheHero(id, st.market, c.url).then(function () { U.toast(t("hero.saved"), "ok"); st.candidates = null; loadDetail(true); setTimeout(function () { FH.data.checkVersion(); }, 2500); }).catch(function (err) { U.toast(U.errText(err), "error"); }).finally(function () { st.busy = false; render(); });
      }
    });
    if (!id) { st.error = new FH.data.ApiError("NOT_FOUND", 404, "Missing task"); render(); return {}; }
    render();
    loadDetail(false);
    return {
      onData: function (evt) { if (evt.type === "data" && evt.changed.indexOf(id) >= 0) { st.task = FH.data.getTaskById(id); loadDetail(true); } },
      onLang: render, destroy: function () {}
    };
  }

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
    var inst = null, id = U.cleanId(ctx.params.get("id") || "");
    function start() {
      var tasks = sortTasks(FH.data.getTasks().filter(function (x) { return M.links(x); }), "name");
      if (inst) inst.destroy();
      inst = P.mountCompare(root, tasks, tasks.some(function (x) { return x.id === id; }) ? id : (tasks[0] && tasks[0].id), { employee: true, onTask: function (tid) { id = tid; ctx.replaceQuery({ id: tid }); } });
    }
    waitForData(root, ctx, t("compare.title"), start);
    return {
      onData: function (evt) { if (evt.type === "data" && evt.first) start(); else if (inst && evt.type === "data") inst.setTasks(sortTasks(FH.data.getTasks().filter(function (x) { return M.links(x); }), "name")); },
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
  FH.directory = { matches: matches, sortTasks: sortTasks };
})(window);
