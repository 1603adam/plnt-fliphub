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
    (task.unmapped_assignees || []).forEach(function (a) { if (a.name && names.indexOf(a.name) < 0) names.push(a.name); });
    return names.length ? names.join(", ") : t("common.unassigned");
  };
  M.marketerHtml = function (task) {
    var out = [];
    (task.marketers || []).forEach(function (m) { out.push('<span class="person">' + esc(m.name) + "</span>"); });
    (task.unmapped_assignees || []).forEach(function (a) { out.push('<span class="person" title="' + esc(t("marketer.otherTip")) + '">' + esc(a.name) + "</span>"); });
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
  function compareReason(r) {
    if (r === "status") return t("compare.reason.status");
    if (r === "duplicate-url") return t("compare.reason.duplicate");
    if (r && r.indexOf("missing") === 0) return t("compare.reason.missing", { market: r.slice(8) });
    if (r && r.indexOf("unavailable") === 0) return t("compare.reason.unavailable", { market: r.slice(12) });
    return t("compare.reason.other");
  }
  M.taskHref = function (id, market) { return U.buildUrl("task-details.html", { id: id, market: market || "" }); };
  /* 2.3.1: Preview opens on the best eligible market (preferred first, then any verified/embeddable one). The studio
     still shows the chosen market if it cannot be verified — it just shows an honest overlay inside the studio. */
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
  M.actionsMenu = function (task, market) {
    var mk = task.markets[market], ext = P.externalUrl(mk), cu = U.safeUrl(task.clickup_url || "");
    return [
      { label: t("common.details"), icon: "info", href: M.taskHref(task.id, market) },
      (() => { const c = FH.eligibility.compareEligibility(task); return { label: t("nav.compare"), icon: "columns", href: U.buildUrl("compare.html", { id: task.id }), disabled: !c.ok, title: c.ok ? "" : t("compare.notEligible", { reason: compareReason(c.reasons[0]) }) }; })(),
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
  var FILTER_VERSION = 3; /* 2.3.1: saved filter preferences from 2.3.0 are discarded (they could hold stale marketer or market values) */
  var FILTER_KEYS = ["q", "marketer", "status", "market", "assignee", "niche", "domain", "availability", "health", "view", "sort", "page"];
  /* 2.3.1: scope "websites" applies the shared visibility policy (FH.eligibility): KILL and unbuilt records are hidden
     by default and shown only through the explicit Archived / Under Development views. Scope "tasks" lists everything. */
  function matches(task, f, user, scope) {
    var E = FH.eligibility, cls = E.classify(task.status);
    if (f.q) { var q = f.q.trim().toLowerCase(); var hay = task._search || String(task.name || "").toLowerCase(); if (hay.indexOf(q) < 0) return false; }
    if (f.status === "__archived") { if (cls !== "archived") return false; }
    else if (f.status === "__dev") { if (cls !== "unbuilt") return false; }
    else if (f.status === "__active") { if (cls === "archived" || (scope === "websites" && cls === "unbuilt")) return false; }
    else if (f.status === "__live") { if (task.statusKey !== "RUNNING" && task.statusKey !== "READY") return false; }
    else if (f.status) { if (task.statusKey !== U.statusKey(f.status)) return false; }
    else if (scope === "websites" && (cls === "archived" || cls === "unbuilt")) return false;
    if (f.marketer && !E.matchMarketer(task, f.marketer, M.isMine, user)) return false;
    if (f.market && !(task.markets[f.market] && task.markets[f.market].available)) return false;
    if (f.assignee === "__none") { if ((task.website_assignees || []).length) return false; }
    else if (f.assignee && !(task.website_assignees || []).some(function (u) { return (u.id || u.username) === f.assignee; })) return false;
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
    else if (sort === "created") copy.sort(function (a, b) { return (Date.parse(b.date_created || 0) || 0) - (Date.parse(a.date_created || 0) || 0); });
    else if (sort === "status") { var order = Object.create(null); M.statusList(list).forEach(function (s, i) { order[U.statusKey(s.name)] = i; }); copy.sort(function (a, b) { return (order[a.statusKey] || 0) - (order[b.statusKey] || 0) || b.updatedMs - a.updatedMs; }); }
    else copy.sort(function (a, b) { return b.updatedMs - a.updatedMs; });
    return copy;
  }
  function readFilters(key, defaults, params) {
    var f = Object.assign({}, defaults);
    var hasUrl = FILTER_KEYS.some(function (k) { return params && params.has(k); });
    if (hasUrl) FILTER_KEYS.forEach(function (k) { if (params.has(k)) f[k] = params.get(k) || ""; });
    else { var saved = FH.storage.uiRead("filters." + key, {}) || {}; if (saved._v === FILTER_VERSION) Object.assign(f, saved); }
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
    ["helmi:Helmi", "qisaidi:Qi Saidi", "zulalif:Zul Alif", "akhmal:Akhmal"].forEach(function (s) { var p = s.split(":"); map[p[0]] = p[1]; });
    tasks.forEach(function (task) { (task.marketers || []).forEach(function (m) { map[m.key] = m.name; }); });
    var opts = Object.keys(map).sort(function (a, b) { return map[a].localeCompare(map[b]); }).map(function (k) { return { value: k, label: map[k] }; });
    var seenOther = Object.create(null);
    tasks.forEach(function (task) {
      (task.unmapped_assignees || []).forEach(function (a) {
        var key = a.id ? ("u:" + a.id) : normOther(a.name);
        if (!key || seenOther[key]) return;
        seenOther[key] = 1;
        opts.push({ value: key, label: (a.name || t("marketer.other")) });
      });
    });
    if (includeSpecial) { opts.push({ value: "__unmapped", label: t("marketer.unmappedFilter") }); opts.push({ value: "__none", label: t("common.unassigned") }); }
    if (user && user.role === "website_team") opts.unshift({ value: "__mine", label: t("filter.mine") });
    return opts;
  }
  function normOther(s) { return String(s || "").trim().toLowerCase().replace(/\s+/g, " "); }
  function statusOptions(tasks, selected, extras, firstLabel) {
    var html = '<option value="">' + esc(firstLabel || t("filter.allStatuses")) + "</option>";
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
  var COMPACT_COLS = '<colgroup><col style="width:21%"><col style="width:8%"><col style="width:10%"><col style="width:11%"><col style="width:12%"><col style="width:8%"><col style="width:10%"><col style="width:10%"><col style="width:10%"></colgroup>';
  function compactHeadHtml() {
    return COMPACT_COLS + '<thead><tr><th class="c-product">' + esc(t("col.product")) + '</th><th class="c-sku">SKU</th><th class="c-status">' + esc(t("col.status")) + '</th><th class="c-people">' + esc(t("col.marketer")) + '</th><th class="c-people">' + esc(t("col.websiteAssignee")) + '</th><th class="c-mkt">' + esc(t("col.websites")) + '</th><th>' + esc(t("healthShort")) + '</th><th class="c-date">' + esc(t("col.updated")) + '</th><th>' + esc(t("common.actions")) + '</th></tr></thead>';
  }
  function rowHtml(task, market) {
    var m = task.markets[market] && task.markets[market].available ? market : P.defaultMarket(task, "MY"), mk = task.markets[m], cls = FH.eligibility.classify(task.status);
    return '<tr data-id="' + esc(task.id) + '"><td class="c-product" data-label="' + esc(t("col.product")) + '"><a class="product-cell" href="' + esc(M.taskHref(task.id, m)) + '">' + P.heroThumbHtml(task, m) + '<span class="min-w-0"><span class="product-name">' + esc(task.name) + '</span><span class="product-sub">' + esc(task.niche || "") + '</span></span></a></td>' +
      '<td class="c-sku t-mono" data-label="SKU">' + esc(task.sku || "—") + '</td><td class="c-status" data-label="' + esc(t("col.status")) + '">' + M.status(task) + '</td><td class="c-people" data-label="' + esc(t("col.marketer")) + '">' + M.marketerHtml(task) + '</td><td class="c-people" data-label="' + esc(t("col.websiteAssignee")) + '">' + M.websiteHtml(task) + '</td><td class="c-mkt" data-label="' + esc(t("col.websites")) + '">' + M.marketPills(task) + '</td><td class="c-health" data-label="' + esc(t("healthShort")) + '">' + (mk && mk.available ? P.healthBadge(mk) : '<span class="t-meta">' + esc(t("health.noUrl")) + "</span>") + '</td><td class="c-date" data-label="' + esc(t("col.updated")) + '">' + esc(M.updated(task)) + '</td>' +
      '<td class="c-actions" data-label="' + esc(t("common.actions")) + '"><div class="row-xs">' + (mk && mk.available && cls !== "archived" ? '<a class="btn btn-xs btn-primary" href="' + esc(M.previewHref(task.id, m)) + '">' + esc(t("nav.preview")) + "</a>" : "") + '<button type="button" class="icon-btn" data-more="' + esc(task.id) + '" aria-haspopup="menu" aria-expanded="false" aria-label="' + esc(t("common.more")) + '">' + U.icon("more", "icon-sm") + "</button></div></td></tr>";
  }
  function compactTable(tasks, market) {
    return '<div class="table-wrap"><table class="dir-table dir-fit">' + compactHeadHtml() + "<tbody>" + tasks.map(function (task) { return rowHtml(task, market); }).join("") + "</tbody></table></div>";
  }

  function gridCard(task, market) {
    var pref = market || "MY";
    var m = (task.markets[pref] && task.markets[pref].available) ? pref : P.defaultMarket(task, "MY");
    var mk = task.markets[m] || { available: false }, cls = FH.eligibility.classify(task.status);
    var bestImg = FH.eligibility.bestHeroMarket(task, m).m;
    var pv = FH.eligibility.previewMarket(task, m) || m, ext = P.externalUrl(mk), cu = U.safeUrl(task.clickup_url || "");
    var mkDomain = mk.domain || (task.markets.MY.domain || task.markets.SG.domain || "");
    var canGoPv = mk.available && cls !== "archived";
    return '<article class="g-card d-card" data-id="' + esc(task.id) + '">' +
      '<a class="g-media d-media" href="' + esc(canGoPv || M.links(task) ? M.previewHref(task.id, pv) : M.taskHref(task.id, m)) + '" aria-label="' + esc(task.name) + '">' +
        P.heroHtml(task, bestImg, {}) +
        '<span class="d-card-status">' + M.status(task) + "</span>" +
      "</a>" +
      '<div class="g-body d-body">' +
        '<a class="g-title d-title" href="' + esc(M.taskHref(task.id, m)) + '" title="' + esc(task.name) + '">' + esc(task.name) + "</a>" +
        '<div class="d-meta t-meta"><span class="truncate" title="' + esc(t("col.marketer")) + '">' + esc(M.marketerNames(task)) + '</span><span class="t-mono">' + esc(task.sku || "") + "</span></div>" +
        '<div class="d-meta t-meta"><span class="truncate" title="' + esc(t("col.websiteAssignee")) + '">' + esc(M.websiteNames(task)) + "</span></div>" +
        '<div class="d-badges">' + M.marketPills(task) + (cls !== "unbuilt" && cls !== "archived" && mk.available ? P.healthBadge(mk) : "") + (mkDomain ? '<span class="d-domain t-mono truncate" title="' + esc(mkDomain) + '">' + esc(mkDomain) + "</span>" : "") + "</div>" +
        '<div class="g-foot d-foot">' +
          (canGoPv ? '<a class="btn btn-sm btn-primary d-preview-btn" href="' + esc(M.previewHref(task.id, pv)) + '">' + esc(t("nav.preview")) + "</a>" : '<span class="d-state-text t-meta">' + esc(cls === "archived" ? t("ph.archived") : cls === "unbuilt" ? t("ph.underDev") : t("health.noUrl")) + "</span>") +
          '<span class="row-xs">' +
          (ext && cls !== "archived" ? '<a class="icon-btn" href="' + esc(ext) + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("product.openWebsite")) + '" aria-label="' + esc(t("product.openWebsite")) + '">' + U.icon("external", "icon-sm") + "</a>" : "") +
          (cu ? '<a class="icon-btn" href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("tasks.openInClickUp")) + '" aria-label="' + esc(t("tasks.openInClickUp")) + '">' + U.icon("branch", "icon-sm") + "</a>" : "") +
          '<button type="button" class="icon-btn" data-more="' + esc(task.id) + '" aria-haspopup="menu" aria-expanded="false" aria-label="' + esc(t("common.more")) + '">' + U.icon("more", "icon-sm") + "</button></span>" +
        "</div></div></article>";
  }

  function visualInfo(task, market) {
    var mk = task.markets[market], ce = FH.eligibility.compareEligibility(task);
    var mkExt = P.externalUrl(mk), cu = U.safeUrl(task.clickup_url || "");
    var comp = ce.ok ? '<a class="btn btn-sm btn-secondary" href="' + esc(U.buildUrl("compare.html", { id: task.id })) + '">' + esc(t("nav.compare")) + "</a>" :
      '<button type="button" class="btn btn-sm btn-secondary" disabled title="' + esc(t("compare.notEligible", { reason: compareReason(ce.reasons[0]) })) + '">' + esc(t("nav.compare")) + "</button>";
    return '<div class="vis-top">' + M.status(task) + P.healthBadge(mk) + '</div><h3 class="vis-title"><a href="' + esc(M.taskHref(task.id, market)) + '">' + esc(task.name) + "</a></h3>" +
      '<dl class="kv-compact"><div><dt>SKU</dt><dd class="t-mono">' + esc(task.sku || "—") + '</dd></div><div><dt>' + esc(t("col.marketer")) + '</dt><dd>' + M.marketerHtml(task) + '</dd></div><div><dt>' + esc(t("col.websiteAssignee")) + '</dt><dd>' + M.websiteHtml(task) + '</dd></div><div><dt>' + esc(t("col.updated")) + '</dt><dd>' + esc(M.updated(task)) + '</dd></div></dl>' +
      '<div class="vis-actions stack-8"><div class="seg seg-sm" role="group" aria-label="' + esc(t("common.market")) + '">' +
      ["MY", "SG"].map(function (m) { return '<button type="button" class="seg-btn' + (market === m ? " is-active" : "") + '" data-vmarket="' + m + '"' + (task.markets[m].available ? "" : " disabled") + ">" + m + "</button>"; }).join("") + "</div>" +
      '<div class="row-xs row-wrap">' +
      (mk.available ? '<a class="btn btn-sm btn-primary" href="' + esc(M.previewHref(task.id, market)) + '">' + esc(t("nav.preview")) + "</a>" : "") +
      comp +
      (FH.eligibility.qaEligible(task) ? '<a class="btn btn-sm btn-secondary" href="' + esc(U.buildUrl("qa.html", { id: task.id, market: market })) + '">' + esc(t("nav.quickQa")) + "</a>" : "") +
      (mkExt ? '<a class="btn btn-sm btn-secondary" href="' + esc(mkExt) + '" target="_blank" rel="noopener noreferrer">' + esc(t("product.openWebsite")) + "</a>" : "") +
      (cu ? '<a class="icon-btn" href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer" title="ClickUp" aria-label="ClickUp">' + U.icon("external", "icon-sm") + "</a>" : "") +
      '<button type="button" class="icon-btn" data-more="' + esc(task.id) + '" aria-haspopup="menu" aria-expanded="false" aria-label="' + esc(t("common.more")) + '">' + U.icon("more", "icon-sm") + "</button>" +
      "</div></div>";
  }
  function visualRow(task, market) {
    var mk = task.markets[market] || task.markets.MY, embed = P.canEmbed(task, mk);
    var placeholder = !mk.available ? P.overlayHtml("missing") : task.statusKey === "KILL" ? P.overlayHtml("na", mk) : P.overlayHtml("insecure", mk);
    return '<article class="vis-row" data-id="' + esc(task.id) + '" data-row-market="' + market + '"><div class="vis-hero">' + P.heroHtml(task, market, { full: true, showFallbackLabel: true }) + "</div>" +
      '<div class="vis-preview"><div class="vis-frame"><div class="vis-frame-inner">' + (embed ? '<iframe data-vframe title="' + esc(task.name + " " + market) + '" referrerpolicy="strict-origin-when-cross-origin" sandbox="' + P.SANDBOX + '" loading="lazy"></iframe>' : "") + '</div><div class="frame-overlay" data-voverlay>' + (embed ? P.overlayHtml("loading") : placeholder) + "</div></div></div>" +
      '<div class="vis-info">' + visualInfo(task, market) + "</div></article>";
  }

  function taskSig(task, mode, fmarket) {
    var s = [task.name, task.status, task.status_color, task.sku, task.niche, task.date_updated, task.statusKey].join("|");
    (task.marketers || []).forEach(function (m) { s += "," + m.key + m.name; });
    (task.website_assignees || []).forEach(function (u) { s += ",w" + (u.id || u.username) + (u.name || ""); });
    ["MY", "SG"].forEach(function (k) {
      var mk = task.markets[k]; if (!mk) { s += "|none" + k; return; }
      var h = mk.hero || {};
      s += "|" + k + (mk.available ? 1 : 0) + (mk.secureUrl || "") + (mk.domain || "") + (mk.embedPolicy || "") + (mk.verify ? mk.verify.status + (mk.verify.http_status || "") : "") + (h.state || "") + (h.thumb_url || "") + (h.thumb_kind || "");
    });
    return s + "|m:" + (mode === "grid" ? (fmarket || "") : "");
  }

  function directoryPage(kind) {
    return function mount(root, ctx) {
      var isWeb = kind === "websites";
      var scope = isWeb ? "websites" : "tasks";
      var defaults = { q: "", marketer: "", status: "", market: "", assignee: "", niche: "", domain: "", availability: "", health: "", view: isWeb ? "grid" : "compact", sort: "updated", page: 1 };
      var f = readFilters(kind, defaults, ctx.params);
      if (isWeb && ["grid", "visual", "compact"].indexOf(f.view) < 0) f.view = "grid";
      if (!isWeb) f.view = "compact";
      var queue = isWeb ? P.createQueue(CFG.maxConcurrentPreviews || 2) : null;
      var advancedOpen = false, refs = {}, curMode = null;

      function persist() { var copy = Object.assign({}, f, { _v: FILTER_VERSION }); FH.storage.uiWrite("filters." + kind, copy); ctx.replaceQuery(filterQuery(f, defaults)); }
      function advancedCount() { return ["assignee", "niche", "domain", "health", "availability"].filter(function (k) { return f[k] && f[k] !== defaults[k]; }).length; }
      function anyFilter() { return ["q", "marketer", "status", "market", "assignee", "niche", "domain", "health"].some(function (k) { return f[k]; }) || Boolean(f.availability && f.availability !== defaults.availability); }
      function filtered() { return sortTasks(FH.data.getTasks().filter(function (task) { return matches(task, f, ctx.user, scope); }), f.sort); }

      function renderFrame() {
        if (queue) queue.pause();
        var tasks = FH.data.getTasks(), user = ctx.user;
        var assignees = (function () { var map = Object.create(null); tasks.forEach(function (task) { (task.website_assignees || []).forEach(function (u) { map[u.id || u.username] = u.name || u.username; }); }); return Object.keys(map).map(function (k) { return { value: k, label: map[k] }; }).sort(function (a, b) { return a.label.localeCompare(b.label); }); })();
        assignees.push({ value: "__none", label: t("common.unassigned") });
        var niches = distinct(tasks.map(function (x) { return x.niche; }));
        var domains = distinct(tasks.reduce(function (l, x) { ["MY", "SG"].forEach(function (m) { if (x.markets[m] && x.markets[m].available && x.markets[m].domain) l.push(x.markets[m].domain.split(".").slice(-2).join(".")); }); return l; }, []));
        var viewBtns = isWeb ? '<div class="seg" role="group" aria-label="' + esc(t("directory.view")) + '">' +
          '<button type="button" class="seg-btn" data-view="grid">' + U.icon("grid", "icon-sm") + "<span>" + esc(t("dir.grid")) + '</span></button>' +
          '<button type="button" class="seg-btn" data-view="visual">' + U.icon("columns", "icon-sm") + "<span>" + esc(t("directory.visual")) + '</span></button>' +
          '<button type="button" class="seg-btn" data-view="compact">' + U.icon("list", "icon-sm") + "<span>" + esc(t("dir.table")) + "</span></button></div>" : "";
        root.innerHTML = '<div class="page-head"><div class="page-title-block"><h2 class="page-title">' + esc(titleForKind()) + '</h2><p class="page-sub">' + esc(t(isWeb ? "dir.websitesSub" : "dir.tasksSub")) + '</p></div><div class="page-actions">' +
          '<span class="result-count" id="d-count" aria-live="polite"></span>' + viewBtns + "</div></div>" +
          '<div class="filterbar" role="search"><label class="search"><span class="sr-only">' + esc(t("filter.search")) + '</span>' + U.icon("search", "icon-sm") + '<input type="search" id="f-q" value="' + esc(f.q) + '" placeholder="' + esc(t("filter.searchPlaceholder")) + '" autocomplete="off"></label>' +
          '<select id="f-marketer" class="select" aria-label="' + esc(t("col.marketer")) + '">' + optionList(marketerOptions(tasks, true, user), f.marketer, t("filter.allMarketers")) + "</select>" +
          '<select id="f-status" class="select" aria-label="' + esc(t("col.status")) + '">' + statusOptions(tasks, f.status, isWeb ? [{ value: "__live", label: t("filter.runningReady") }, { value: "__dev", label: t("filter.underDev") }, { value: "__archived", label: t("filter.archivedWebsites") }] : [{ value: "__active", label: t("filter.activeOnly") }, { value: "__dev", label: t("filter.underDev") }, { value: "__archived", label: t("filter.archivedWebsites") }], isWeb ? t("filter.builtOnly") : t("filter.allStatuses")) + "</select>" +
          '<div class="seg" role="group" aria-label="' + esc(t("common.market")) + '"><button type="button" class="seg-btn" data-market-filter="">' + esc(t("filter.allMarkets")) + '</button><button type="button" class="seg-btn" data-market-filter="MY">MY</button><button type="button" class="seg-btn" data-market-filter="SG">SG</button></div>' +
          (isWeb ? '<label class="switch-pill" title="' + esc(t("filter.showKilledTip")) + '"><input type="checkbox" id="f-killed"' + (f.status === "__archived" ? " checked" : "") + '><span>' + esc(t("filter.showKilled")) + "</span></label>" : "") +
          '<button type="button" class="btn btn-secondary btn-sm" id="f-adv" aria-expanded="' + (advancedOpen ? "true" : "false") + '" aria-controls="f-advanced">' + U.icon("sliders", "icon-sm") + "<span>" + esc(t("filter.advanced")) + '</span><span class="count-pill" id="f-adv-count"' + (advancedCount() ? "" : " hidden") + ">" + advancedCount() + '</span></button>' +
          '<div class="filterbar-end"><select id="f-sort" class="select" aria-label="' + esc(t("filter.sort")) + '"><option value="updated">' + esc(t("sort.updated")) + '</option><option value="created">' + esc(t("sort.created")) + '</option><option value="name">' + esc(t("sort.name")) + '</option><option value="status">' + esc(t("sort.status")) + '</option></select>' +
          '<button type="button" class="btn btn-ghost btn-sm" id="f-clear"' + (anyFilter() ? "" : " hidden") + '>' + esc(t("filter.clear")) + "</button></div></div>" +
          '<div class="advanced" id="f-advanced"' + (advancedOpen ? "" : " hidden") + '><label class="field"><span>' + esc(t("col.websiteAssignee")) + '</span><select id="f-assignee" class="select">' + optionList(assignees, f.assignee, t("filter.allAssignees")) + "</select></label>" +
          '<label class="field"><span>' + esc(t("field.niche")) + '</span><select id="f-niche" class="select">' + optionList(niches, f.niche, t("filter.allNiches")) + "</select></label>" +
          '<label class="field"><span>' + esc(t("filter.domain")) + '</span><select id="f-domain" class="select">' + optionList(domains, f.domain, t("filter.allDomains")) + "</select></label>" +
          '<label class="field"><span>' + esc(t("filter.availability")) + '</span><select id="f-availability" class="select"><option value="">' + esc(t("filter.allRecords")) + '</option><option value="url">' + esc(t("filter.hasUrl")) + '</option><option value="both">' + esc(t("filter.bothMarkets")) + '</option><option value="missing">' + esc(t("health.noUrl")) + "</option></select></label>" +
          '<label class="field"><span>' + esc(t("filter.health")) + '</span><select id="f-health" class="select"><option value="">' + esc(t("filter.anyHealth")) + '</option><option value="secure">' + esc(t("filter.healthSecure")) + '</option><option value="pending">' + esc(t("health.pending")) + '</option><option value="failed">' + esc(t("filter.healthFailedOrRetry")) + '</option><option value="hero_missing">' + esc(t("filter.heroMissing")) + "</option></select></label></div>" +
          '<div id="d-results" class="results"></div><nav class="pager" id="d-pager" aria-label="' + esc(t("common.pagination")) + '"></nav>';
        refs = { count: root.querySelector("#d-count"), results: root.querySelector("#d-results"), pager: root.querySelector("#d-pager") };
        curMode = null;
        root.querySelector("#f-sort").value = f.sort;
        root.querySelector("#f-availability").value = f.availability || "";
        root.querySelector("#f-health").value = f.health;
        bind(); drawResults(true);
        if (queue) queue.resume();
      }
      function titleForKind() { return isWeb ? t("page.websites") : t("page.tasks"); }
      function drawControls() {
        root.querySelectorAll("[data-market-filter]").forEach(function (b) { var on = b.getAttribute("data-market-filter") === f.market; b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on)); });
        root.querySelectorAll("[data-view]").forEach(function (b) { var on = b.getAttribute("data-view") === f.view; b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on)); });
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
          refs.results.innerHTML = f.view === "compact" ? '<div class="table-wrap"><table class="dir-table dir-fit">' + compactHeadHtml() + "<tbody></tbody></table></div>" : (visual ? '<div class="vis-list"></div>' : '<div class="d-grid"></div>');
          // Build clean structure explicitly (avoid string replace hazards)
          if (f.view === "compact") refs.results.innerHTML = '<div class="table-wrap"><table class="dir-table dir-fit">' + compactHeadHtml() + "<tbody></tbody></table></div>";
          curMode = f.view;
          container = f.view === "compact" ? refs.results.querySelector("tbody") : refs.results.firstElementChild;
        } else {
          container = f.view === "compact" ? refs.results.querySelector("tbody") : refs.results.firstElementChild;
        }
        // Minimal-move reconciliation: reuse unchanged DOM nodes (and live iframes in Visual view).
        var existing = Object.create(null);
        Array.prototype.slice.call(container.children).forEach(function (el) { var id = el.getAttribute("data-id"); if (id) existing[id] = el; });
        var desired = slice.map(function (task) {
          var m = P.defaultMarket(task, f.market || "MY"), sig = taskSig(task, f.view, f.market);
          var ex = existing[task.id];
          if (ex && ex._sig === sig) return ex;
          var html = visual ? visualRow(task, m) : (isWeb && f.view === "grid" ? gridCard(task, f.market) : rowHtml(task, f.market));
          var tmp = document.createElement("tbody"); tmp.innerHTML = html;
          var node = tmp.firstElementChild; node._sig = sig; return node;
        });
        var desiredSet = desired;
        // Remove old elements that will not be reused BEFORE inserting (never removes reused nodes).
        Object.keys(existing).forEach(function (id) {
          var el = existing[id];
          if (desiredSet.indexOf(el) < 0) { if (el._fhItem && queue) queue.remove(el._fhItem); el.parentNode && el.parentNode.removeChild(el); }
        });
        var cursor = container.firstElementChild;
        desired.forEach(function (n) {
          if (n === cursor) { cursor = cursor.nextElementSibling; return; }
          container.insertBefore(n, cursor);
        });
        if (visual && queue) {
          desired.forEach(function (row) {
            if (row._fhItem) return; // already tracked by queue (loaded/loading)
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

      function clearAll() { var keepView = isWeb ? f.view : "compact"; f = Object.assign({}, defaults, { view: keepView }); renderFrame(); }
      var onSearch = U.debounce(function (val) { f.q = val; f.page = 1; drawResults(); drawControls(); }, 180);
      function bind() {
        var q = root.querySelector("#f-q");
        q.addEventListener("input", function () { onSearch(q.value); });
        [["marketer", "#f-marketer"], ["status", "#f-status"], ["assignee", "#f-assignee"], ["niche", "#f-niche"], ["domain", "#f-domain"], ["availability", "#f-availability"], ["health", "#f-health"], ["sort", "#f-sort"]].forEach(function (pair) {
          var el = root.querySelector(pair[1]);
          if (el) el.onchange = function () {
            f[pair[0]] = el.value; f.page = 1;
            if (pair[0] === "status") { var kb = root.querySelector("#f-killed"); if (kb) kb.checked = (f.status === "__archived"); }
            drawControls(); drawResults();
          };
        });
        var killed = root.querySelector("#f-killed");
        if (killed) killed.onchange = function () {
          f.status = killed.checked ? "__archived" : "";
          var stSel = root.querySelector("#f-status"); if (stSel) stSel.value = f.status;
          f.page = 1; drawControls(); drawResults();
        };
      }
      root.onclick = function (e) {
        var b;
        if ((b = e.target.closest("[data-market-filter]"))) { f.market = b.getAttribute("data-market-filter"); f.page = 1; drawControls(); drawResults(); return; }
        if ((b = e.target.closest("[data-view]"))) { if (!isWeb) return; f.view = b.getAttribute("data-view"); f.page = 1; drawResults(); return; }
        if (e.target.closest("#f-adv")) { advancedOpen = !advancedOpen; var adv = root.querySelector("#f-advanced"); adv.hidden = !advancedOpen; root.querySelector("#f-adv").setAttribute("aria-expanded", String(advancedOpen)); return; }
        if (e.target.closest("#f-clear") || e.target.closest("[data-clear]")) { clearAll(); return; }
        if ((b = e.target.closest("[data-more]"))) {
          e.preventDefault();
          var task = FH.data.getTaskById(b.getAttribute("data-more"));
          var rowEl = b.closest("[data-row-market]");
          if (task) U.showMenu(b, M.actionsMenu(task, rowEl ? rowEl.getAttribute("data-row-market") : P.defaultMarket(task, f.market)));
          return;
        }
        // Only real pager buttons: <body data-page="…"> must never be treated as a page number.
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
      return {
        onData: function (evt) { if (evt.type === "data" && refs.results && !root.querySelector("#f-q:focus")) drawResults(); },
        onShow: function (params, info) {
          if (params && params.toString && params.toString()) {
            var next = Object.assign({}, defaults);
            FILTER_KEYS.forEach(function (k) { if (params.has(k)) next[k] = params.get(k) || ""; });
            next.page = Math.max(1, Number(next.page) || 1);
            next.view = isWeb ? (["grid", "visual", "compact"].indexOf(next.view) >= 0 ? next.view : defaults.view) : "compact";
            f = next; renderFrame(); return;
          }
          if (info && info.dataDirty && refs.results) drawResults();
        },
        onLang: function () { if (refs.results) { curMode = null; renderFrame(); } },
        onHide: function () { if (queue) queue.pause(); onSearch.cancel(); },
        destroy: function () { if (queue) queue.destroy(); onSearch.cancel(); }
      };
    };
  }

  /* ---------------- website gallery: internal homepage for authenticated employees ---------------- */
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
          if (el && task && matches(task, { q: f.q, status: f.status, marketer: f.marketer, market: f.market }, ctx.user, "websites")) { var tmp = document.createElement("div"); tmp.innerHTML = card(task); el.parentNode.replaceChild(tmp.firstChild, el); }
        });
        if (evt.added.length || evt.removed.length || evt.changed.some(function (id) { var x = FH.data.getTaskById(id); return !x || !refs.results.querySelector('.g-card[data-id="' + id + '"]') !== !matches(x, { q: f.q, status: f.status, marketer: f.marketer, market: f.market }, ctx.user, "websites"); })) draw();
      },
      onShow: function (params, info) { if (refs.results) { persist(); if (info && info.dataDirty) draw(); } },
      onLang: function () { if (refs.results) render(); },
      destroy: function () {}
    };
  }

  /* ---------------- dashboard ---------------- */
  function mountDashboard(root, ctx) {
    function metric(label, value, foot, href, cls, iconName) {
      return '<a class="metric dash-metric ' + (cls || "") + '" href="' + esc(href) + '"><span class="dash-m-ico">' + U.icon(iconName || "globe", "icon-sm") + '</span><span class="metric-label">' + esc(label) + '</span><span class="metric-value">' + esc(value) + '</span>' + (foot ? '<span class="metric-foot t-meta">' + esc(foot) + "</span>" : "") + "</a>";
    }
    function render() {
      var all = FH.data.getTasks(), user = ctx.user, E = FH.eligibility;
      var running = all.filter(function (t) { return E.classify(t.status) === "running"; });
      var built = all.filter(function (t) { return E.isBuilt(t); });
      var dev = all.filter(function (t) { return E.classify(t.status) === "unbuilt"; });
      var archived = all.filter(function (t) { return E.classify(t.status) === "archived"; });
      var heroEligibleTasks = all.filter(function (t) { return E.heroEligibleStatus(t.status); });
      var heroAvail = 0, heroTot = 0, httpsFail = 0, embedRestricted = 0, previewOk = 0, verifyPending = 0, missingLinkRun = 0, noMarketer = 0;
      heroEligibleTasks.forEach(function (t) {
        var hasA = ["MY", "SG"].some(function (m) { var mk = t.markets[m]; return mk && mk.hero && mk.hero.state === "available"; });
        heroTot += 1; if (hasA) heroAvail += 1;
      });
      built.forEach(function (t) {
        var anyPrev = false;
        ["MY", "SG"].forEach(function (m) {
          var mk = t.markets[m]; if (!mk || !mk.available) return;
          if (mk.verify.status === "verified") previewOk += 1;
          if (mk.verify.status === "failed" || mk.verify.status === "retry") httpsFail += 1;
          if (mk.verify.status === "pending" || mk.verify.status === "retry") verifyPending += 1;
          if (mk.embedPolicy === "restricted") embedRestricted += 1;
        });
        anyPrev = E.marketPreviewable(t, "MY") || E.marketPreviewable(t, "SG");
        void anyPrev;
      });
      missingLinkRun = running.filter(function (t) { return !M.links(t); }).length;
      noMarketer = all.filter(function (t) { return !(t.marketers || []).length && !(t.unmapped_assignees || []).length; }).length;
      var heroPct = heroTot ? Math.round(heroAvail / heroTot * 100) : 0;
      var healthTotal = Math.max(1, previewOk + verifyPending + httpsFail);

      // Area 3: marketer portfolios (4 known marketers + any other confirmed marketers found in ClickUp)
      var mMap = { helmi: { key: "helmi", name: "Helmi", list: [] }, qisaidi: { key: "qisaidi", name: "Qi Saidi", list: [] }, zulalif: { key: "zulalif", name: "Zul Alif", list: [] }, akhmal: { key: "akhmal", name: "Akhmal", list: [] } };
      all.forEach(function (t) { (t.marketers || []).forEach(function (m) { var r = mMap[m.key] || (mMap[m.key] = { key: m.key, name: m.name, list: [] }); r.list.push(t); }); });

      // Area 4: website team workload (from Website Assignee field)
      var webMap = Object.create(null);
      all.forEach(function (t) { (t.website_assignees || []).forEach(function (u) { var k = u.id || u.username || u.name; var g = webMap[k] || (webMap[k] = { key: k, name: u.name || u.username || k, tasks: [] }); if (g.tasks.indexOf(t) < 0) g.tasks.push(t); }); });
      var webList = Object.keys(webMap).map(function (k) { return webMap[k]; }).sort(function (a, b) { return b.tasks.length - a.tasks.length || a.name.localeCompare(b.name); });

      var recentRun = sortTasks(running.filter(function (t) { return M.links(t); }), "updated").slice(0, 6);
      var changes = FH.data.getChanges ? FH.data.getChanges().slice(0, 6) : [];
      var statusList = M.statusList(all).map(function (s) { var n = M.count(all, s.name); return { s: s, n: n }; }).filter(function (x) { return x.n > 0; });
      var maxStatus = Math.max.apply(null, statusList.map(function (x) { return x.n; }).concat([1]));
      var greetKey = new Date().getHours() < 12 ? "dash.morning" : new Date().getHours() < 18 ? "dash.afternoon" : "dash.evening";

      root.innerHTML = '<div class="page-head dash-head"><div class="page-title-block"><h2 class="page-title">' + esc(t(greetKey, { name: String(user.name || "").split(" ")[0] })) + '</h2><p class="page-sub">' + esc(t("dash2.subtitle")) + '</p></div><a class="btn btn-primary btn-sm" href="websites.html">' + U.icon("globe", "icon-sm") + "<span>" + esc(t("page.websites")) + "</span></a></div>" +

        '<section class="dash-sec"><h3 class="dash-h">' + esc(t("dash2.overview")) + '</h3><div class="metric-grid dash-metrics">' +
          metric(t("dash2.activeWebsites"), built.filter(function (t) { return M.links(t); }).length, t("dash2.activeFoot"), "websites.html?availability=url", "", "globe") +
          metric(t("dash.live"), running.length, "RUNNING", "websites.html?status=RUNNING", "is-ok", "checkCircle") +
          metric(t("dash2.inDev"), dev.length, "REQUEST · PLANNING · PENDING FORM", "websites.html?status=__dev", "", "wrench") +
          metric(t("dash2.heroCoverage"), heroPct + "%", t("dash2.coverageFoot", { a: heroAvail, n: heroTot }), "websites.html?health=hero_missing", heroPct >= 80 ? "is-ok" : "is-warn", "image") +
        "</div></section>" +

        '<section class="dash-sec"><div class="dash-sec-head"><h3 class="dash-h">' + esc(t("dash2.statuses")) + '</h3><a class="link" href="tasks.html">' + esc(t("page.tasks")) + '</a></div><div class="panel dash-panel"><div class="wf-bars">' +
          statusList.map(function (x) {
            var col = U.toHexColor ? U.toHexColor(x.s.color) || "#64748b" : (x.s.color || "#64748b");
            var url = E.classify(x.s.name) === "archived" ? "websites.html?status=__archived" : (E.classify(x.s.name) === "unbuilt" ? "websites.html?status=" + encodeURIComponent(x.s.name) : U.buildUrl("tasks.html", { status: x.s.name }));
            if (E.classify(x.s.name) !== "archived" && E.classify(x.s.name) !== "unbuilt" && E.isBuilt({ status: x.s.name })) url = "websites.html?status=" + encodeURIComponent(x.s.name);
            return '<a class="wf-bar-row" href="' + esc(url) + '"><span class="wf-name">' + esc(x.s.name) + '</span><span class="wf-track"><span class="wf-fill" style="width:' + Math.round(x.n / maxStatus * 100) + "%;background:" + esc(col) + '"></span></span><strong class="wf-n">' + x.n + "</strong></a>";
          }).join("") +
        '</div></div></section>' +

        '<section class="dash-sec"><h3 class="dash-h">' + esc(t("dash2.marketerPort")) + '</h3><div class="mkt-grid">' +
          ["helmi", "qisaidi", "zulalif", "akhmal"].map(function (key) { return mMap[key]; }).concat(Object.keys(mMap).filter(function (k) { return ["helmi", "qisaidi", "zulalif", "akhmal"].indexOf(k) < 0; }).map(function (k) { return mMap[k]; })).map(function (m) {
            var mRun = m.list.filter(function (t) { return t.statusKey === "RUNNING"; }).length, mBuilt = m.list.filter(function (t) { return E.isBuilt(t); }).length;
            var thumbs = m.list.filter(function (t) { return E.isBuilt(t); }).map(function (t) { var bm = E.bestHeroMarket(t, "MY"); return t.markets[bm.m].hero.state === "available" ? { t: t, m: bm.m } : null; }).filter(Boolean).slice(0, 4);
            return '<a class="panel mkt-card" href="' + esc("websites.html?marketer=" + encodeURIComponent(m.key)) + '"><div class="mkt-top"><span class="avatar">' + esc(U.initials(m.name)) + '</span><div class="min-w-0"><strong>' + esc(m.name) + '</strong><span class="t-meta block">' + esc(t("dash2.mktLine", { active: mBuilt, run: mRun })) + '</span></div></div><div class="mkt-thumbs">' +
              (thumbs.length ? thumbs.map(function (x) { return P.heroThumbHtml(x.t, x.m); }).join("") : '<span class="t-meta">' + esc(t("common.noData")) + "</span>") + "</div></a>";
          }).join("") + "</div></section>" +

        '<section class="dash-sec"><h3 class="dash-h">' + esc(t("dash2.teamLoad")) + '</h3><div class="panel dash-panel">' +
          (webList.length ? '<div class="team-bars">' + webList.map(function (w) {
            var r = w.tasks.filter(function (t) { return t.statusKey === "RUNNING"; }).length, act = w.tasks.filter(function (t) { return E.isBuilt(t); }).length;
            return '<a class="team-bar-card" href="' + esc("websites.html?assignee=" + encodeURIComponent(w.key)) + '"><strong>' + esc(w.name) + '</strong><span class="t-meta">' + esc(t("dash2.teamLine", { total: w.tasks.length, active: act, run: r })) + '</span><div class="wf-track"><span class="wf-fill" style="width:' + (w.tasks.length ? Math.round(act / w.tasks.length * 100) : 0) + '%"></span></div></a>';
          }).join("") + "</div>" : '<p class="panel-empty">' + esc(t("common.noData")) + "</p>") +
        "</div></section>" +

        '<section class="dash-sec"><h3 class="dash-h">' + esc(t("dash2.attention")) + '</h3><div class="attn-grid">' +
          '<a class="panel attn-card" href="websites.html?health=failed"><span class="attn-num is-fail">' + httpsFail + '</span><strong>' + esc(t("dash2.httpsFail")) + '</strong><span class="t-meta">' + esc(t("dash2.openList")) + '</span></a>' +
          '<a class="panel attn-card" href="websites.html?health=hero_missing"><span class="attn-num is-warn">' + (heroTot - heroAvail) + '</span><strong>' + esc(t("dash2.heroMissingP")) + '</strong><span class="t-meta">' + esc(t("page.assets")) + '</span></a>' +
          '<a class="panel attn-card" href="websites.html?availability=missing&status=__active"><span class="attn-num is-warn">' + missingLinkRun + '</span><strong>' + esc(t("dash2.missingLinks")) + '</strong><span class="t-meta">' + esc(t("dash2.openList")) + '</span></a>' +
          '<a class="panel attn-card" href="tasks.html?marketer=__none"><span class="attn-num">' + noMarketer + '</span><strong>' + esc(t("dash2.noMarketer")) + '</strong><span class="t-meta">' + esc(t("page.tasks")) + '</span></a>' +
        "</div></section>" +

        '<div class="split"><section class="panel dash-panel"><div class="panel-head"><h3>' + esc(t("dash2.recentRun")) + '</h3><a class="link" href="websites.html?status=RUNNING">' + esc(t("common.viewAll")) + '</a></div><div class="panel-body"><div class="recent-strip">' +
          (recentRun.length ? recentRun.map(function (t2) { return '<a class="recent-item" href="' + esc(M.previewHref(t2.id, "MY")) + '">' + P.heroThumbHtml(t2, E.bestHeroMarket(t2, "MY").m) + '<span class="min-w-0"><strong class="truncate">' + esc(t2.name) + '</strong><span class="t-meta truncate">' + esc(M.marketerNames(t2)) + " · " + esc(M.updated(t2)) + "</span></span></a>"; }).join("") : '<p class="t-meta">' + esc(t("common.noData")) + "</p>") +
        "</div></div></section>" +
        '<section class="panel dash-panel"><div class="panel-head"><h3>' + esc(t("dash.recentChanges")) + '</h3><span class="t-meta">' + archived.length + " " + esc(t("filter.archivedShort")) + '</span></div><ul class="activity-list">' +
          (changes.length ? changes.map(function (c) { return '<li><strong>' + esc(c.name || c.id || "") + '</strong><span class="t-meta"> ' + esc(c.kind || "") + (c.to ? " → " + esc(c.to) : "") + '</span></li>'; }).join("") : '<li class="t-meta">' + esc(t("dash.noChanges")) + "</li>") +
        "</ul></section></div>";
    }
    waitForData(root, ctx, t("page.dashboard"), render);
    return { onData: function (evt) { if (evt.type === "data") render(); }, onLang: render, destroy: function () {} };
  }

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
      var tasks = sortTasks(FH.data.getTasks().filter(function (x) { return FH.eligibility.compareEligibility(x).ok; }), "name");
      if (inst) inst.destroy();
      inst = P.mountCompare(root, tasks, tasks.some(function (x) { return x.id === id; }) ? id : (tasks[0] && tasks[0].id), { employee: true, onTask: function (tid) { id = tid; ctx.replaceQuery({ id: tid }); } });
    }
    waitForData(root, ctx, t("compare.title"), start);
    return {
      onData: function (evt) { if (evt.type === "data" && evt.first) start(); else if (inst && evt.type === "data") inst.setTasks(sortTasks(FH.data.getTasks().filter(function (x) { return FH.eligibility.compareEligibility(x).ok; }), "name")); },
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
