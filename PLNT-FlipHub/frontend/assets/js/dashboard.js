/* PLNT FlipHub 2.1 — connected employee shell, practical dashboard, directories and task details. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util;
  var CFG = window.FLIPHUB_CONFIG || {};
  function t(key, vars) { return FH.i18n.t(key, vars); }
  function esc(value) { return U.escapeHtml(value); }

  var PAGE_TITLES = {
    dashboard: "page.dashboard", websites: "page.websites", tasks: "page.tasks", "task-details": "page.taskDetails",
    preview: "preview.title", compare: "nav.compare", qa: "qa.title", team: "page.team",
    resources: "page.resources", settings: "page.settings", integration: "page.integration", assets: "assets.title"
  };
  var ALL_ROLES = ["admin", "marketer", "website_team"];
  var NAV = [
    { labelKey: "nav.group.workspace", items: [
      { id: "dashboard", labelKey: "page.dashboard", icon: "home", href: "dashboard.html" },
      { id: "websites", labelKey: "page.websites", icon: "globe", href: "websites.html" },
      { id: "tasks", labelKey: "page.tasks", icon: "layers", href: "tasks.html" },
      { id: "my-websites", labelKey: "nav.myWebsites", icon: "package", href: "websites.html?mine=1", match: "websites" },
      { id: "my-tasks", labelKey: "nav.myTasks", icon: "clipboard", href: "tasks.html?mine=1", match: "tasks" },
      { id: "team", labelKey: "page.team", icon: "users", href: "team.html" }
    ] },
    { labelKey: "", items: [
      { id: "resources", labelKey: "page.resources", icon: "briefcase", href: "resources.html" },
      { id: "settings", labelKey: "page.settings", icon: "settings", href: "settings.html" }
    ] },
    { admin: true, labelKey: "nav.group.admin", items: [
      { id: "integration", labelKey: "page.integration", icon: "plug", href: "integration.html" },
      { id: "assets", labelKey: "assets.title", icon: "image", href: "assets.html" }
    ] }
  ];
  var ACTIVE_MAP = { "task-details": "tasks", preview: "websites", compare: "websites", qa: "websites" };
  var STATUS_FILL = { RUNNING: "running", PAUSE: "pause", KILL: "kill", READY: "ready", REQUEST: "request", COMPLETE: "complete", "IN PLANNING": "planning", "PENDING FORM": "pending-form", NEW: "planning" };

  function errorText(err) { return U.errText ? U.errText(err) : t("error.generic"); }
  function isWebRole(user) { return Boolean(user && (user.role === "website_team" || user.role === "website")); }
  function pageTitle(page) { return t(PAGE_TITLES[page] || "page.dashboard"); }
  function loadingHtml(text) { return '<div class="loading-state"><div class="spinner"></div><span>' + esc(text || t("common.loading")) + "</span></div>"; }
  function titleRow(label, title, subtitle, actions) {
    return '<div class="page-title-row"><div class="page-title-copy">' + (label ? '<span class="t-label">' + esc(label) + "</span>" : "") + '<h1 class="t-page">' + esc(title) + "</h1>" + (subtitle ? '<p class="t-sub">' + esc(subtitle) + "</p>" : "") + "</div>" + (actions ? '<div class="page-title-actions">' + actions + "</div>" : "") + "</div>";
  }
  function recordFromPage() {
    var path = window.location.pathname || "";
    if (/websites\.html$/.test(path)) return "websites";
    if (/tasks\.html$/.test(path)) return "tasks";
    if (/team\.html$/.test(path)) return "team";
    if (/dashboard\.html$/.test(path)) return "dashboard";
    return "";
  }
  function recordQuery(id, market) {
    var from = recordFromPage();
    return { id: id, market: market || "", from: from };
  }
  function backToDirectory() {
    var explicit = U.param("from", "");
    if (["websites", "tasks", "team", "dashboard"].indexOf(explicit) >= 0) return explicit + ".html" + (explicit === "websites" || explicit === "tasks" ? "?restore=1" : "");
    var referrer = document.referrer || "";
    var match = referrer.match(/(websites|tasks|team|dashboard)\.html/);
    if (match) return match[1] + ".html" + (match[1] === "websites" || match[1] === "tasks" ? "?restore=1" : "");
    return "tasks.html?restore=1";
  }
  function taskHref(id, market) { return U.buildUrl("task-details.html", recordQuery(id, market)); }
  function previewHref(id, market) { return U.buildUrl("preview.html", recordQuery(id, market || "MY")); }
  function compareHref(id) { return U.buildUrl("compare.html", recordQuery(id, "")); }
  function qaHref(id, market) { return U.buildUrl("qa.html", recordQuery(id, market || "MY")); }
  function taskById(tasks, id) { return tasks.filter(function (task) { return task.id === id; })[0] || null; }
  function clickupAction(task, compact) {
    var url = task && task.clickupUrl ? U.safeUrl(task.clickupUrl) : "";
    if (!url) return "";
    return '<a class="' + (compact ? "btn-icon is-ghost" : "btn btn-sm btn-secondary") + '" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("tasks.openInClickUp")) + '">' + U.icon("external", "icon-sm") + (compact ? "" : "<span>" + esc(t("tasks.openInClickUp")) + "</span>") + "</a>";
  }
  function marketerName(task) { return task && task.marketer && task.marketer.name ? task.marketer.name : t("common.unassigned"); }
  function websiteNames(task) {
    if (!task || !Array.isArray(task.websiteAssignees) || !task.websiteAssignees.length) return t("common.unassigned");
    return task.websiteAssignees.map(function (user) { return user.name || user.username || user.id || "?"; }).join(", ");
  }
  function defaultMarket(task) {
    if (task.markets.MY.available) return "MY";
    if (task.markets.SG.available) return "SG";
    return "MY";
  }
  function marketPills(task) {
    return ["MY", "SG"].map(function (market) {
      var available = task.markets[market] && task.markets[market].available;
      return '<span class="market-pill ' + (available ? "is-ok" : "is-off") + '" title="' + esc(available ? market : t("health.noUrl")) + '"><span class="dot"></span>' + market + "</span>";
    }).join("");
  }
  function isMyTask(task, user) {
    if (!task || !user) return false;
    if (user.role === "marketer") {
      if (!user.marketerKey || !task.marketer) return false;
      return task.marketer.key === user.marketerKey || (task.matchedMarketers || []).some(function (item) { return item.key === user.marketerKey; });
    }
    if (isWebRole(user)) {
      if (!user.teamMemberKey) return false;
      var key = user.teamMemberKey.toLowerCase();
      return (task.websiteAssignees || []).some(function (assignee) {
        return [assignee.id, assignee.username, assignee.name].filter(Boolean).some(function (value) { return String(value).toLowerCase() === key; });
      });
    }
    return false;
  }
  function websiteCount(task) { return (task.markets.MY.available ? 1 : 0) + (task.markets.SG.available ? 1 : 0); }
  function linkCount(tasks) { return tasks.reduce(function (total, task) { return total + websiteCount(task); }, 0); }
  function updatedText(task) { return task.dateUpdated ? U.formatDate(task.dateUpdated) : t("common.unavailable"); }
  function formatValue(value) { return value === null || value === undefined || value === "" ? t("common.unavailable") : String(value); }
  function formatCost(value) { return value === null || value === undefined ? t("common.unavailable") : Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 }); }

  function statusDefinitions(tasks) {
    var defined = FH.data.getState().statusDefinitions || [];
    var result = defined.map(function (item) { return { name: item.name, color: item.color || "", orderindex: item.orderindex, type: item.type || "custom" }; });
    var seen = Object.create(null);
    result.forEach(function (item) { seen[U.statusKey(item.name)] = true; });
    (tasks || []).forEach(function (task) {
      var key = U.statusKey(task.status);
      if (!seen[key]) {
        seen[key] = true;
        result.push({ name: task.status, color: task.statusColor || "", orderindex: result.length, type: task.statusType || "custom" });
      }
    });
    return result;
  }
  function statusBadge(taskOrStatus) {
    var task = typeof taskOrStatus === "object" ? taskOrStatus : null;
    var name = task ? task.status : String(taskOrStatus || "UNKNOWN");
    var color = task && task.statusColor ? task.statusColor : "";
    return '<span class="status status-unknown"' + (color ? ' style="border-color:' + esc(color) + '"' : "") + '"><span class="dot"' + (color ? ' style="background:' + esc(color) + '"' : "") + "></span>" + esc(name) + "</span>";
  }
  function statusCount(tasks, status) {
    var wanted = U.statusKey(status);
    return tasks.filter(function (task) { return U.statusKey(task.status) === wanted; }).length;
  }
  function statusOptions(tasks, selected, includeVisual) {
    var html = '<option value="">' + esc(t("filter.allStatuses")) + "</option>";
    if (includeVisual) html += '<option value="__visual"' + (selected === "__visual" ? " selected" : "") + ">" + esc(t("filter.runningReady")) + "</option>";
    statusDefinitions(tasks).forEach(function (item) {
      html += '<option value="' + esc(item.name) + '"' + (U.statusKey(selected) === U.statusKey(item.name) ? " selected" : "") + ">" + esc(item.name) + " (" + statusCount(tasks, item.name) + ")</option>";
    });
    return html;
  }
  function syncProgressLine(sync) {
    var counts = sync.statusCounts || {};
    var statusText = Object.keys(counts).map(function (key) { return key + " " + counts[key]; }).join(" · ");
    return t("shell.pages", { p: sync.currentPage || sync.pagesLoaded + 1 }) + " · " + t("shell.tasks", { n: sync.loaded || 0 }) + " · " + (sync.websitesCount || 0) + " " + t("page.websites").toLowerCase() + (statusText ? " · " + statusText : "");
  }
  function syncBanner(tasks) {
    var state = FH.data.getState(), sync = state.sync;
    var retryLabel = sync.failedPages && sync.failedPages.length ? t("dash.retryFailed") : t("common.retry");
    var retry = '<button type="button" class="btn btn-sm btn-secondary" data-sync-retry>' + U.icon("refresh", "icon-sm") + esc(retryLabel) + "</button>";
    if (sync.loading) return '<div class="banner is-info"><span class="row-sm"><span class="spinner" style="width:16px;height:16px;border-width:2px"></span>' + esc(syncProgressLine(sync)) + '</span><button type="button" class="btn btn-sm btn-secondary" data-sync-cancel>' + esc(t("shell.cancel")) + "</button></div>";
    if (state.mode === "unavailable") return '<div class="banner is-error"><span>' + esc(t("error.connection")) + "</span>" + retry + "</div>";
    if (sync.cancelled) return '<div class="banner is-warn"><span>' + esc(t("shell.cancelled")) + " · " + esc(syncProgressLine(sync)) + "</span>" + retry + "</div>";
    if (sync.error) {
      var failed = sync.failedPages && sync.failedPages.length ? " · " + t("dash.failedPages") + ": " + sync.failedPages.map(function (page) { return page + 1; }).join(", ") : "";
      var message = sync.stale ? t("dash.syncBannerStale", { time: U.formatDateTime(sync.staleAt || sync.lastSynced) }) : t("dash.syncBannerError", { error: errorText(sync.error) });
      return '<div class="banner is-error"><span>' + esc(message + failed) + "</span>" + retry + "</div>";
    }
    if (sync.partial) return '<div class="banner is-warn"><span>' + esc(t("dash.partialLabel") + " · " + syncProgressLine(sync)) + "</span>" + retry + "</div>";
    return "";
  }
  function healthBadge(market) {
    if (!market || !market.available) return '<span class="badge badge-neutral">' + esc(t("health.noUrl")) + "</span>";
    var status = market.healthStatus || "available";
    var cls = status === "available" ? "badge-connected" : status === "https_pending" ? "badge-pause" : "badge-neutral";
    var key = status === "https_pending" ? "health.pending" : status === "unavailable" || status === "preview_unavailable" ? "health.previewUnavailable" : "health.available";
    return '<span class="badge ' + cls + '" title="' + esc(FH.preview.healthText(market)) + '">' + esc(t(key)) + "</span>";
  }
  function taskHasHealth(task, wanted) {
    var states = ["MY", "SG"].map(function (market) { return task.markets[market] && task.markets[market].available ? task.markets[market].healthStatus || "available" : "missing"; });
    if (wanted === "available") return states.indexOf("available") >= 0;
    if (wanted === "https_pending") return states.indexOf("https_pending") >= 0;
    if (wanted === "unavailable") return states.indexOf("unavailable") >= 0 || states.indexOf("preview_unavailable") >= 0;
    if (wanted === "missing") return states.every(function (state) { return state === "missing"; });
    return true;
  }

  function compactRecordHtml(task, user) {
    var status = U.statusKey(task.status), market = defaultMarket(task), mk = task.markets[market];
    var archived = status === "KILL";
    var showThumb = ["PAUSE", "COMPLETE"].indexOf(status) >= 0 && mk.available;
    var title = archived ? t("card.archived") : status === "REQUEST" && !mk.available ? t("card.awaiting") : task.name;
    var formInfo = status === "PENDING FORM" ? '<div class="row-sm row-wrap t-meta"><span>HTML: ' + esc(formatValue(task.htmlForm)) + "</span><span>Pixel: " + esc(formatValue(task.pixelForm)) + "</span></div>" : "";
    var urlInfo = mk.available ? '<a class="domain-tag link" href="' + esc(FH.preview.externalUrl(mk) || taskHref(task.id, market)) + '"' + (FH.preview.externalUrl(mk) ? ' target="_blank" rel="noopener noreferrer"' : "") + ">" + esc(mk.domain) + "</a>" : '<span class="t-meta">' + esc(t("health.noUrl")) + "</span>";
    return '<article class="compact-record' + (archived ? " is-archived" : "") + '" data-record-id="' + esc(task.id) + '">' +
      '<div class="compact-record-main">' + (archived ? '<span class="archive-icon">' + U.icon("package", "icon-lg") + "</span>" : showThumb ? FH.preview.heroThumbHtml(task, market) : '<span class="archive-icon">' + U.icon(status === "REQUEST" ? "clipboard" : "layers", "icon-lg") + "</span>") +
      '<div class="stack-4 min-w-0"><div class="row-sm row-wrap"><a class="cell-title" href="' + esc(taskHref(task.id, market)) + '">' + esc(task.name) + "</a>" + statusBadge(task) + (title !== task.name ? '<span class="badge badge-neutral">' + esc(title) + "</span>" : "") + "</div>" +
      '<div class="row-sm row-wrap t-meta"><span>' + esc(marketerName(task)) + "</span><span>·</span><span>" + esc(websiteNames(task)) + "</span>" + (task.sku ? "<span>·</span><span class=\"t-mono\">" + esc(task.sku) + "</span>" : "") + "<span>·</span><span>" + esc(updatedText(task)) + "</span></div>" + formInfo + "</div></div>" +
      '<div class="compact-record-side"><div class="stack-4" style="align-items:flex-end">' + marketPills(task) + urlInfo + healthBadge(mk) + '</div><div class="row-xs">' +
      (mk.available && status !== "KILL" ? '<a class="btn btn-sm btn-secondary" href="' + esc(previewHref(task.id, market)) + '">' + esc(t("nav.preview")) + "</a>" : "") +
      '<a class="btn btn-sm btn-secondary" href="' + esc(taskHref(task.id, market)) + '">' + esc(t("common.details")) + "</a>" + clickupAction(task, true) + "</div></div></article>";
  }

  function visualShowcaseHtml(task, user, mode) {
    var market = defaultMarket(task), mk = task.markets[market], ready = mode === "ready";
    var external = FH.preview.externalUrl(mk), cu = clickupAction(task, false);
    var overlay = mk.embeddable && mk.secureUrl ? FH.preview.overlayHtml("loading") : mk.url ? FH.preview.overlayHtml("insecure", { market: mk, canVerify: true }) : FH.preview.overlayHtml("missing");
    return '<article class="product-row status-showcase' + (ready ? " is-ready" : "") + '" data-visual-id="' + esc(task.id) + '" data-market="' + market + '">' +
      '<div class="preview-pane"><div class="browser"><div class="browser-chrome"><div class="browser-dots"><span></span><span></span><span></span></div><div class="browser-address">' + U.icon("lock", "icon-sm") + "<span>" + esc(mk.domain || t("health.noUrl")) + "</span></div>" +
      '<div class="browser-tools"><button type="button" class="btn-icon is-ghost" data-visual-reload title="' + esc(t("common.reload")) + '">' + U.icon("refresh", "icon-sm") + '</button><button type="button" class="btn-icon is-ghost" data-visual-fullscreen title="' + esc(t("preview.fullscreen")) + '">' + U.icon("maximize", "icon-sm") + '</button><a class="btn-icon is-ghost" href="' + esc(external || "#") + '" target="_blank" rel="noopener noreferrer"' + (external ? "" : ' aria-disabled="true"') + ">" + U.icon("external", "icon-sm") + "</a></div></div>" +
      '<div class="browser-viewport"><iframe data-visual-frame title="' + esc(task.name + " " + market) + '" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="fullscreen"></iframe><div class="frame-overlay" data-visual-overlay>' + overlay + "</div></div>" +
      '<div class="frame-caption"><span>' + esc(FH.preview.healthText(mk)) + "</span><span>" + esc(t("preview.disclaimer")) + "</span></div></div></div>" +
      '<aside class="hero-pane"><div class="product-hero-wrap">' + FH.preview.heroHtml(task, market, { eager: true }) + '</div><div class="product-info"><div class="product-meta">' + statusBadge(task) + '<span class="badge badge-neutral">' + esc(task.niche || t("common.unavailable")) + "</span>" + healthBadge(mk) + "</div>" +
      "<h2>" + esc(task.name) + "</h2>" +
      '<div class="kv-grid employee-card-facts"><div class="kv-item"><span class="kv-key">' + esc(t("task.marketer")) + '</span><span class="kv-val">' + esc(marketerName(task)) + '</span></div><div class="kv-item"><span class="kv-key">' + esc(t("task.websiteAssignee")) + '</span><span class="kv-val">' + esc(websiteNames(task)) + '</span></div>' + (task.sku ? '<div class="kv-item"><span class="kv-key">SKU</span><span class="kv-val t-mono">' + esc(task.sku) + "</span></div>" : "") + "</div>" +
      '<div class="row-sm row-wrap">' + marketPills(task) + '<span class="t-meta">' + esc(updatedText(task)) + "</span></div>" +
      '<div class="product-actions"><a class="btn btn-primary" href="' + esc(previewHref(task.id, market)) + '">' + U.icon("maximize", "icon-sm") + "<span>" + esc(t("product.fullPreview")) + '</span></a><a class="btn btn-secondary" href="' + esc(compareHref(task.id)) + '">' + esc(t("nav.compare")) + '</a><a class="btn btn-secondary" href="' + esc(qaHref(task.id, market)) + '">' + esc(t("nav.quickQa")) + "</a>" +
      (external ? '<a class="btn btn-secondary" href="' + esc(external) + '" target="_blank" rel="noopener noreferrer">' + esc(t("product.openWebsite")) + "</a>" : "") + cu + "</div></div></aside></article>";
  }
  function recordCardHtml(task, user) {
    var status = U.statusKey(task.status), hasUrl = websiteCount(task) > 0;
    if (status === "RUNNING" && hasUrl) return visualShowcaseHtml(task, user, "running");
    if (status === "READY" && hasUrl) return visualShowcaseHtml(task, user, "ready");
    return compactRecordHtml(task, user);
  }
  function compactTableHtml(tasks) {
    if (!tasks.length) return "";
    var rows = tasks.map(function (task) {
      var market = defaultMarket(task);
      return "<tr><td><a class=\"cell-main\" href=\"" + esc(taskHref(task.id, market)) + "\">" + (U.statusKey(task.status) === "KILL" ? '<span class="archive-icon small">' + U.icon("package", "icon-sm") + "</span>" : FH.preview.heroThumbHtml(task, market)) + '<span class="stack-4"><span class="cell-title">' + esc(task.name) + '</span><span class="cell-sub t-mono">' + esc(task.id) + "</span></span></a></td>" +
        "<td>" + marketPills(task) + "</td><td>" + statusBadge(task) + "</td><td>" + esc(marketerName(task)) + "</td><td>" + esc(websiteNames(task)) + "</td><td>" + esc(formatValue(task.sku)) + "</td><td>" + esc(updatedText(task)) + "</td><td>" + healthBadge(task.markets[market]) + '</td><td><div class="row-xs"><a class="btn-icon is-ghost" href="' + esc(taskHref(task.id, market)) + '" title="' + esc(t("common.details")) + '">' + U.icon("eye", "icon-sm") + "</a>" + (websiteCount(task) && U.statusKey(task.status) !== "KILL" ? '<a class="btn-icon is-ghost" href="' + esc(previewHref(task.id, market)) + '" title="' + esc(t("nav.preview")) + '">' + U.icon("maximize", "icon-sm") + "</a>" : "") + clickupAction(task, true) + "</div></td></tr>";
    }).join("");
    return '<div class="table-wrap"><table class="data-table"><thead><tr><th>' + esc(t("common.task")) + "</th><th>" + esc(t("common.market")) + "</th><th>" + esc(t("common.status")) + "</th><th>" + esc(t("task.marketer")) + "</th><th>" + esc(t("task.websiteAssignee")) + "</th><th>SKU</th><th>" + esc(t("common.updated")) + "</th><th>" + esc(t("websites.filterHealth")) + "</th><th>" + esc(t("common.actions")) + "</th></tr></thead><tbody>" + rows + "</tbody></table></div>";
  }

  function defaultFilters(page) {
    return { q: "", status: page === "websites" ? "__visual" : "", marketer: "", assignee: "", market: "", domain: "", niche: "", availability: "", health: "", mine: "", view: page === "websites" ? "visual" : "compact", page: 1 };
  }
  function readFilters(page) {
    var key = "fliphub.filters." + page;
    var saved = FH.storage.readJSON(key, null);
    var state = Object.assign(defaultFilters(page), saved && typeof saved === "object" ? saved : {});
    var params = U.params();
    ["q", "status", "marketer", "assignee", "market", "domain", "niche", "availability", "health", "mine", "view"].forEach(function (name) {
      if (params.has(name)) state[name] = U.param(name, "");
    });
    if (params.has("page")) state.page = Math.max(1, Number(U.param("page", "1")) || 1);
    if (state.mine === "1") state.mine = "1";
    return state;
  }
  function saveFilters(page, state) {
    var copy = Object.assign({}, state); delete copy.page;
    FH.storage.writeJSON("fliphub.filters." + page, copy);
  }
  function clearFilters(page, state) {
    var fresh = defaultFilters(page);
    Object.keys(state).forEach(function (key) { state[key] = fresh[key]; });
    saveFilters(page, state);
    try { history.replaceState(null, "", page + ".html"); } catch (e) {}
  }
  function matchesFilters(task, state, user) {
    var query = state.q.trim().toLowerCase();
    if (state.mine === "1" && !isMyTask(task, user)) return false;
    if (query) {
      var haystack = [task.name, task.id, task.sku, task.myLink, task.sgLink, marketerName(task), websiteNames(task)].join(" ").toLowerCase();
      if (haystack.indexOf(query) < 0) return false;
    }
    if (state.status === "__visual") { if (["RUNNING", "READY"].indexOf(U.statusKey(task.status)) < 0) return false; }
    else if (state.status && U.statusKey(task.status) !== U.statusKey(state.status)) return false;
    if (state.marketer && (!task.marketer || task.marketer.key !== state.marketer)) return false;
    if (state.assignee && !(task.websiteAssignees || []).some(function (assignee) { return [assignee.id, assignee.username, assignee.name].indexOf(state.assignee) >= 0; })) return false;
    if (state.market && !(task.markets[state.market] && task.markets[state.market].available)) return false;
    if (state.domain && !["MY", "SG"].some(function (market) { return task.markets[market].available && task.markets[market].domain === state.domain; })) return false;
    if (state.niche && task.niche !== state.niche) return false;
    if (state.availability === "url" && !websiteCount(task)) return false;
    if (state.availability === "missing" && websiteCount(task)) return false;
    if (state.health && !taskHasHealth(task, state.health)) return false;
    return true;
  }
  function distinct(values) {
    var seen = Object.create(null);
    return values.filter(function (value) { if (!value || seen[value]) return false; seen[value] = true; return true; }).sort(function (a, b) { return String(a).localeCompare(String(b)); });
  }
  function optionsHtml(values, selected, placeholder) {
    return '<option value="">' + esc(placeholder) + "</option>" + values.map(function (value) { return '<option value="' + esc(value) + '"' + (value === selected ? " selected" : "") + ">" + esc(value) + "</option>"; }).join("");
  }
  function paginationHtml(page, totalPages) {
    if (totalPages <= 1) return "";
    var html = '<button type="button" class="page-btn" data-page-number="' + (page - 1) + '"' + (page <= 1 ? " disabled" : "") + ">" + U.icon("chevronLeft", "icon-sm") + "</button>";
    for (var i = 1; i <= totalPages; i += 1) {
      if (i === 1 || i === totalPages || Math.abs(i - page) <= 2) html += '<button type="button" class="page-btn' + (i === page ? " is-active" : "") + '" data-page-number="' + i + '">' + i + "</button>";
      else if (Math.abs(i - page) === 3) html += '<span class="t-meta">…</span>';
    }
    html += '<button type="button" class="page-btn" data-page-number="' + (page + 1) + '"' + (page >= totalPages ? " disabled" : "") + ">" + U.icon("chevronRight", "icon-sm") + "</button>";
    return html;
  }

  function renderDirectory(root, tasks, user, page) {
    var state = readFilters(page);
    var marketers = distinct(tasks.map(function (task) { return task.marketer ? task.marketer.key + "|" + task.marketer.name : ""; })).map(function (value) { var parts = value.split("|"); return { key: parts[0], name: parts[1] }; });
    var assignees = distinct(tasks.reduce(function (list, task) { (task.websiteAssignees || []).forEach(function (assignee) { list.push(assignee.username || assignee.name || assignee.id); }); return list; }, []));
    var domains = distinct(tasks.reduce(function (list, task) { ["MY", "SG"].forEach(function (market) { if (task.markets[market].available) list.push(task.markets[market].domain); }); return list; }, []));
    var niches = distinct(tasks.map(function (task) { return task.niche; }));
    var isWebsites = page === "websites";
    var title = isWebsites ? t("page.websites") : t("page.tasks");
    var viewOptions = isWebsites ? '<button type="button" class="segment" data-directory-view="visual">' + U.icon("grid", "icon-sm") + "<span>" + esc(t("directory.visual")) + '</span></button><button type="button" class="segment" data-directory-view="compact">' + U.icon("table", "icon-sm") + "<span>" + esc(t("directory.compact")) + "</span></button>" : '<button type="button" class="segment" data-directory-view="compact">' + U.icon("table", "icon-sm") + "<span>" + esc(t("directory.compact")) + "</span></button>";
    root.innerHTML = titleRow("PLNT FlipHub", title, "", '<button type="button" class="btn btn-sm btn-secondary" id="directory-clear">' + U.icon("x", "icon-sm") + "<span>" + esc(t("filter.clear")) + "</span></button>") +
      '<div id="directory-sync">' + syncBanner(tasks) + "</div>" +
      '<div class="filter-bar directory-filter"><div class="filter-group directory-search-row"><div class="search-box directory-search">' + U.icon("search", "icon-sm") + '<input type="search" id="directory-q" class="input input-sm" value="' + esc(state.q) + '" placeholder="' + esc(t("filter.searchPlaceholder")) + '"></div>' +
      '<select id="directory-status" class="select select-sm" aria-label="' + esc(t("common.status")) + '">' + statusOptions(tasks, state.status, isWebsites) + "</select>" +
      '<select id="directory-marketer" class="select select-sm" aria-label="' + esc(t("task.marketer")) + '">' + '<option value="">' + esc(t("filter.allMarketers")) + "</option>" + marketers.map(function (item) { return '<option value="' + esc(item.key) + '"' + (state.marketer === item.key ? " selected" : "") + ">" + esc(item.name) + "</option>"; }).join("") + "</select>" +
      '<select id="directory-assignee" class="select select-sm" aria-label="' + esc(t("task.websiteAssignee")) + '">' + optionsHtml(assignees, state.assignee, t("filter.allAssignees")) + "</select>" +
      '<select id="directory-market" class="select select-sm" aria-label="' + esc(t("common.market")) + '">' + optionsHtml(["MY", "SG"], state.market, t("filter.allMarkets")) + "</select>" +
      '<select id="directory-domain" class="select select-sm" aria-label="' + esc(t("websites.filterDomain")) + '">' + optionsHtml(domains, state.domain, t("filter.allDomains")) + "</select>" +
      '<select id="directory-niche" class="select select-sm" aria-label="' + esc(t("task.category")) + '">' + optionsHtml(niches, state.niche, t("filter.allNiches")) + "</select>" +
      '<select id="directory-availability" class="select select-sm" aria-label="' + esc(t("filter.availability")) + '"><option value="">' + esc(t("filter.allUrls")) + '</option><option value="url"' + (state.availability === "url" ? " selected" : "") + ">" + esc(t("filter.hasUrl")) + '</option><option value="missing"' + (state.availability === "missing" ? " selected" : "") + ">" + esc(t("health.noUrl")) + "</option></select>" +
      '<select id="directory-health" class="select select-sm" aria-label="' + esc(t("websites.filterHealth")) + '"><option value="">' + esc(t("websites.healthAll")) + '</option><option value="available"' + (state.health === "available" ? " selected" : "") + ">" + esc(t("websites.healthAvailable")) + '</option><option value="https_pending"' + (state.health === "https_pending" ? " selected" : "") + ">" + esc(t("websites.healthPending")) + '</option><option value="unavailable"' + (state.health === "unavailable" ? " selected" : "") + ">" + esc(t("websites.healthUnavailable")) + '</option><option value="missing"' + (state.health === "missing" ? " selected" : "") + ">" + esc(t("websites.healthMissing")) + "</option></select></div>" +
      '<div class="filter-group"><label class="checkbox-row"><input type="checkbox" id="directory-mine"' + (state.mine === "1" ? " checked" : "") + "><span>" + esc(t("nav.myTasks")) + '</span></label><span class="result-meta" id="directory-count"></span><div class="segmented">' + viewOptions + "</div></div></div>" +
      '<div id="directory-results"></div><div class="pagination" id="directory-pages"></div>';
    var results = root.querySelector("#directory-results"), pages = root.querySelector("#directory-pages"), count = root.querySelector("#directory-count"), queue = null;
    function filtered() { return tasks.filter(function (task) { return matchesFilters(task, state, user); }); }
    function draw() {
      saveFilters(page, state);
      var list = filtered(), perPage = state.view === "visual" ? Number(CFG.previewGroupSize) || 4 : Number(CFG.pageSize) || 50;
      var totalPages = Math.max(1, Math.ceil(list.length / perPage));
      if (state.page > totalPages) state.page = totalPages;
      var slice = list.slice((state.page - 1) * perPage, state.page * perPage);
      count.textContent = t("directory.matching", { count: list.length });
      root.querySelectorAll("[data-directory-view]").forEach(function (button) { button.classList.toggle("is-active-brand", button.getAttribute("data-directory-view") === state.view); });
      if (queue) { queue.destroy(); queue = null; }
      if (!list.length) { results.innerHTML = '<div class="empty-state"><span class="empty-icon">' + U.icon("search") + "</span><h2>" + esc(t("directory.empty")) + "</h2><p>" + esc(t("directory.emptyCopy")) + "</p></div>"; pages.innerHTML = ""; return; }
      if (state.view === "compact") {
        results.innerHTML = compactTableHtml(slice);
      } else {
        results.innerHTML = '<div class="product-rows">' + slice.map(function (task) { return recordCardHtml(task, user); }).join("") + "</div>";
        queue = FH.preview.createQueue(Number(CFG.maxConcurrentPreviews) || 2);
        var items = [];
        results.querySelectorAll("[data-visual-id]").forEach(function (row) {
          var task = taskById(slice, row.getAttribute("data-visual-id")); if (!task) return;
          var market = row.getAttribute("data-market"), mk = task.markets[market];
          var item = { iframe: row.querySelector("[data-visual-frame]"), overlay: row.querySelector("[data-visual-overlay]"), url: mk.embeddable ? mk.secureUrl : "", market: mk };
          row._fhVisualFrame = item;
          if (item.url) items.push(item);
        });
        queue.add(items);
      }
      pages.innerHTML = paginationHtml(state.page, totalPages);
    }
    var query = root.querySelector("#directory-q");
    query.oninput = U.debounce(function () { state.q = query.value; state.page = 1; draw(); }, 180);
    [["status", "directory-status"], ["marketer", "directory-marketer"], ["assignee", "directory-assignee"], ["market", "directory-market"], ["domain", "directory-domain"], ["niche", "directory-niche"], ["availability", "directory-availability"], ["health", "directory-health"]].forEach(function (pair) {
      root.querySelector("#" + pair[1]).onchange = function (event) { state[pair[0]] = event.target.value; state.page = 1; draw(); };
    });
    root.querySelector("#directory-mine").onchange = function (event) { state.mine = event.target.checked ? "1" : ""; state.page = 1; draw(); };
    root.onclick = function (event) {
      if (event.target.closest("#directory-clear")) { clearFilters(page, state); renderDirectory(root, tasks, user, page); return; }
      var view = event.target.closest("[data-directory-view]");
      if (view) { state.view = view.getAttribute("data-directory-view"); state.page = 1; draw(); return; }
      var pageButton = event.target.closest("[data-page-number]");
      if (pageButton && !pageButton.disabled) { state.page = Number(pageButton.getAttribute("data-page-number")); draw(); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
      var row = event.target.closest("[data-visual-id]");
      if (!row) return;
      var task = taskById(tasks, row.getAttribute("data-visual-id")); if (!task) return;
      if (event.target.closest("[data-visual-reload]")) { var item = row._fhVisualFrame; if (item && item.url && queue) queue.loadNow(item, true); return; }
      if (event.target.closest("[data-visual-fullscreen]")) { FH.preview.requestFullscreen(row.querySelector(".preview-pane")); return; }
      if (event.target.closest("[data-verify-https]")) {
        FH.data.verifyHttps(task.id, row.getAttribute("data-market")).then(function () { draw(); }).catch(function (err) { U.toast(errorText(err), "error"); });
      }
    };
    draw();
    window.addEventListener("beforeunload", function () { if (queue) queue.destroy(); }, { once: true });
  }

  function kpiLink(label, value, foot, href, className) {
    return '<a class="kpi-card kpi-link ' + (className || "") + '" href="' + esc(href) + '"><span class="kpi-label">' + esc(label) + '</span><span class="kpi-value">' + esc(value) + "</span>" + (foot ? '<span class="kpi-foot">' + esc(foot) + "</span>" : "") + "</a>";
  }
  function renderDashboard(root, tasks, user) {
    var total = tasks.length, links = linkCount(tasks), running = statusCount(tasks, "RUNNING"), ready = statusCount(tasks, "READY"), paused = statusCount(tasks, "PAUSE"), killed = statusCount(tasks, "KILL");
    var awaiting = tasks.filter(function (task) { return !websiteCount(task) && ["KILL", "COMPLETE"].indexOf(U.statusKey(task.status)) < 0; }).length;
    var mine = tasks.filter(function (task) { return isMyTask(task, user); });
    var recent = tasks.slice().sort(function (a, b) { return new Date(b.dateUpdated || 0) - new Date(a.dateUpdated || 0); }).slice(0, 6);
    var unassigned = tasks.filter(function (task) { return websiteCount(task) && (!task.marketer || !task.websiteAssignees.length); });
    var missing = tasks.filter(function (task) { return !websiteCount(task); });
    var sync = FH.data.getState().sync;
    var observed = FH.data.getState().observedChanges || [];
    var statusRows = statusDefinitions(tasks).map(function (item) {
      var count = statusCount(tasks, item.name);
      return '<a class="status-breakdown-row" href="' + esc(U.buildUrl("tasks.html", { status: item.name })) + '"><span class="row-sm">' + statusBadge(item.name) + '</span><span class="row-sm"><span class="t-meta">' + esc(t("common.task")) + '</span><strong class="t-num">' + count + "</strong>" + U.icon("chevronRight", "icon-sm") + "</span></a>";
    }).join("");
    function taskList(list, emptyKey) {
      return list.length ? '<div class="list-stack">' + list.map(function (task) {
        var market = defaultMarket(task);
        return '<div class="list-row"><a class="row-sm min-w-0" href="' + esc(taskHref(task.id, market)) + '">' + FH.preview.heroThumbHtml(task, market) + '<span class="stack-4 min-w-0"><strong class="truncate">' + esc(task.name) + '</strong><span class="t-meta">' + esc(task.status + " · " + marketerName(task) + " · " + updatedText(task)) + "</span></span></a>" + statusBadge(task) + "</div>";
      }).join("") + "</div>" : '<div class="panel-body"><p class="t-meta">' + esc(t(emptyKey)) + "</p></div>";
    }
    root.innerHTML = titleRow(t("page.dashboard"), t("dash.greeting", { name: user.name }), FH.auth.roleLabel(user.role), '<button type="button" class="btn btn-sm btn-primary" data-sync-now>' + U.icon("sync", "icon-sm") + "<span>" + esc(t("shell.syncNow")) + "</span></button>") +
      '<div id="dashboard-sync">' + syncBanner(tasks) + "</div>" +
      '<div class="kpi-grid kpi-grid-6">' +
      kpiLink(t("dash.totalTasks"), total, links + " " + t("dash.websiteLinks"), U.buildUrl("tasks.html", {})) +
      kpiLink(t("dash.running"), running, t("common.task"), U.buildUrl("websites.html", { status: "RUNNING", view: "visual" }), "is-running") +
      kpiLink(t("dash.ready"), ready, t("common.task"), U.buildUrl("websites.html", { status: "READY", view: "visual" }), "is-brand") +
      kpiLink(t("dash.paused"), paused, t("common.task"), U.buildUrl("tasks.html", { status: "PAUSE" }), "is-pause") +
      kpiLink(t("dash.killed"), killed, t("common.task"), U.buildUrl("tasks.html", { status: "KILL" }), "is-kill") +
      kpiLink(t("dash.awaiting"), awaiting, t("health.noUrl"), U.buildUrl("tasks.html", { availability: "missing" })) +
      "</div>" +
      '<div class="dashboard-grid"><section class="panel"><div class="panel-head"><h2 class="t-card">' + esc(t("dash.statusBreakdown")) + '</h2><span class="badge badge-neutral">' + esc(t("dash.fullDataset")) + "</span></div><div class=\"list-stack\">" + statusRows + "</div></section>" +
      '<section class="panel"><div class="panel-head"><h2 class="t-card">' + esc(t("dash.syncTitle")) + '</h2><span class="mode-pill is-connected">' + esc(t("mode.live")) + '</span></div><div class=\"panel-body stack-12\"><div class=\"kv-grid\"><div class=\"kv-item\"><span class=\"kv-key\">' + esc(t("integration.lastSynced")) + '</span><span class="kv-val">' + esc(sync.lastSynced ? U.formatDateTime(sync.lastSynced) : t("shell.never")) + '</span></div><div class="kv-item"><span class="kv-key">' + esc(t("shell.nextSync")) + '</span><span class="kv-val">' + esc(sync.nextSyncAt ? U.formatDateTime(sync.nextSyncAt) : t("settings.syncOff")) + '</span></div><div class="kv-item"><span class="kv-key">' + esc(t("dash.websiteLinks")) + '</span><span class="kv-val">' + links + '</span></div><div class="kv-item"><span class="kv-key">' + esc(t("dash.partialLabel")) + '</span><span class="kv-val">' + (sync.partial ? esc(t("common.yes")) : esc(t("common.no"))) + "</span></div></div>" +
      (observed.length ? '<div><span class="t-label">' + esc(t("dash.observedChanges")) + '</span><div class="list-stack" style="margin-top:8px">' + observed.slice(0, 4).map(function (change) { return '<div class="list-row"><span class="stack-4 min-w-0"><strong class="truncate">' + esc(change.taskName) + '</strong><span class="t-meta">' + esc(change.from + " → " + change.to) + '</span></div><span class="t-meta">' + esc(U.relativeTime(change.at)) + "</span></div>"; }).join("") + "</div></div>" : "") +
      '<span class="t-meta">' + esc(t("dash.observedNote")) + "</span></div></section></div>" +
      '<div class="dashboard-grid"><section class="panel"><div class="panel-head"><h2 class="t-card">' + esc(t("dash.myCampaigns")) + '</h2><a class="btn btn-sm btn-ghost" href="' + esc(U.buildUrl(user.role === "marketer" ? "websites.html" : "tasks.html", { mine: "1" })) + '">' + esc(t("common.viewAll")) + "</a></div>" + taskList(mine.slice(0, 6), "dash.noAssigned") + "</section>" +
      '<section class="panel"><div class="panel-head"><h2 class="t-card">' + esc(t("dash.recentTasks")) + '</h2><a class="btn btn-sm btn-ghost" href="tasks.html">' + esc(t("common.viewAll")) + "</a></div>" + taskList(recent, "common.noData") + "</section></div>" +
      '<div class="split-2"><section class="panel"><div class="panel-head"><h2 class="t-card">' + esc(t("dash.unassignedWebsites")) + '</h2><span class="badge badge-neutral">' + unassigned.length + "</span></div>" + taskList(unassigned.slice(0, 5), "dash.noneUnassigned") + "</section>" +
      '<section class="panel"><div class="panel-head"><h2 class="t-card">' + esc(t("dash.missingLinks")) + '</h2><span class="badge badge-neutral">' + missing.length + "</span></div>" + taskList(missing.slice(0, 5), "dash.noneMissing") + "</section></div>";
    root.querySelectorAll("[data-sync-now]").forEach(function (button) { button.onclick = function () { FH.data.syncNow().then(function () { renderDashboard(root, FH.data.getTasks(), user); }); }; });
  }

  function renderTaskDetails(root, tasks, user) {
    var id = U.cleanId(U.param("id", "")), task = taskById(tasks, id), backHref = backToDirectory();
    if (!task) {
      root.innerHTML = '<div class="empty-state"><span class="empty-icon">' + U.icon("layers") + "</span><h2>" + esc(t("task.missing")) + "</h2><p>" + esc(t("task.missingCopy")) + '</p><a class="btn btn-primary" href="' + esc(backHref) + '">' + esc(t("task.back")) + "</a></div>";
      return;
    }
    var state = { market: defaultMarket(task), candidates: null, candidateError: "", loadingCandidates: false };
    if (U.param("market", "") && task.markets[U.cleanMarket(U.param("market", ""))].available) state.market = U.cleanMarket(U.param("market", ""));
    function market() { return task.markets[state.market]; }
    function heroPanel() {
      var hero = FH.data.resolveHero(task, state.market), meta = FH.data.heroStatusMeta(hero.status);
      var adminActions = user.role === "admin" && FH.data.isAuthenticated() ? '<div class="row-sm row-wrap"><button type="button" class="btn btn-sm btn-secondary" id="task-find-hero">' + U.icon("search", "icon-sm") + "<span>" + esc(t("task.findCandidates")) + '</span></button><span class="t-meta">' + esc(t("task.adminOnlyExtraction")) + "</span></div>" : "";
      var candidates = "";
      if (state.loadingCandidates) candidates = loadingHtml(t("common.loading"));
      else if (state.candidateError) candidates = '<div class="note note-error">' + esc(state.candidateError) + "</div>";
      else if (state.candidates) {
        candidates = state.candidates.candidates.length ? '<div class="stack-8"><span class="t-label">' + esc(t("task.candidatesFound", { n: state.candidates.candidates.length })) + "</span>" + state.candidates.candidates.map(function (candidate, index) {
          return '<div class="panel panel-pad-sm row-sm"><img src="' + esc(candidate.url) + '" alt="" class="thumb-sm" loading="lazy"><div class="stack-4 min-w-0 flex-1"><strong class="t-meta">' + esc(candidate.label) + '</strong><span class="t-meta t-mono truncate">' + esc(U.hostOf(candidate.url)) + (candidate.width ? " · " + candidate.width + "×" + candidate.height : "") + '</span><button type="button" class="btn btn-sm btn-primary" data-cache-hero="' + index + '">' + esc(t("task.cacheHero")) + "</button></div></div>";
        }).join("") + "</div>" : '<div class="note">' + esc(t("task.noCandidates")) + "</div>";
      }
      return '<section class="panel panel-pad stack-12"><div class="row-between"><h2 class="t-card">' + esc(t("task.hero")) + '</h2><span class="badge ' + meta.badge + '">' + esc(t(meta.key)) + "</span></div>" +
        (hero.src ? '<div class="product-hero-wrap" style="aspect-ratio:1/1">' + FH.preview.heroHtml(task, state.market, { eager: true }) + "</div>" : hero.status === "pending" ? '<div class="hero-fallback" style="min-height:180px">' + U.icon("image", "icon-lg") + "<span>" + esc(t("hero.loading")) + "</span></div>" : '<div class="note">' + esc(t("hero.notApplicable")) + "</div>") +
        '<div class="segmented" style="width:fit-content"><button type="button" class="segment" data-task-market="MY">MY</button><button type="button" class="segment" data-task-market="SG">SG</button></div>' + adminActions + candidates + "</section>";
    }
    function marketPanel(marketName) {
      var mk = task.markets[marketName], external = FH.preview.externalUrl(mk);
      return '<div class="panel panel-pad-sm stack-8"><div class="row-between row-wrap"><strong>' + esc(marketName === "MY" ? t("product.my") : t("product.sg")) + "</strong>" + healthBadge(mk) + "</div>" +
        (mk.available ? '<span class="t-mono t-meta truncate">' + esc(mk.url) + '</span><span class="t-meta">' + esc(FH.preview.healthText(mk)) + "</span>" : '<span class="t-meta">' + esc(t("health.noUrl")) + "</span>") +
        '<div class="row-sm row-wrap">' + (mk.available && U.statusKey(task.status) !== "KILL" ? '<a class="btn btn-sm btn-primary" href="' + esc(previewHref(task.id, marketName)) + '">' + esc(t("nav.preview")) + "</a>" : "") +
        (external ? '<a class="btn btn-sm btn-secondary" href="' + esc(external) + '" target="_blank" rel="noopener noreferrer">' + esc(t("product.openWebsite")) + "</a>" : "") +
        (mk.available && !mk.embeddable ? '<button type="button" class="btn btn-sm btn-secondary" data-check-health="' + marketName + '">' + esc(t("health.check")) + "</button>" : "") + "</div></div>";
    }
    function draw() {
      var mk = market(), cu = FH.preview.clickupHref(task);
      root.innerHTML = '<div class="breadcrumb"><a href="' + esc(backHref) + '">' + esc(t("page.tasks")) + '</a><span>/</span><span>' + esc(task.name) + "</span></div>" +
        titleRow("", task.name, "", '<a class="btn btn-sm btn-secondary" href="' + esc(backHref) + '">' + U.icon("arrowLeft", "icon-sm") + "<span>" + esc(t("task.back")) + "</span></a>" + clickupAction(task, false)) +
        '<div class="row-sm row-wrap" style="margin-bottom:16px">' + statusBadge(task) + marketPills(task) + healthBadge(mk) + '<span class="t-meta t-mono">' + esc(task.id) + "</span></div>" +
        '<div class="detail-layout"><div class="detail-hero">' + heroPanel() + '<section class="panel panel-pad stack-8"><h2 class="t-card">' + esc(t("task.websites")) + "</h2>" + marketPanel("MY") + marketPanel("SG") + "</section></div>" +
        '<div class="stack-16"><section class="panel panel-pad stack-12"><div class="row-between row-wrap"><h2 class="t-card">' + esc(t("task.overview")) + '</h2><div class="row-sm row-wrap"><a class="btn btn-sm btn-primary" href="' + esc(previewHref(task.id, state.market)) + '">' + esc(t("nav.preview")) + '</a><a class="btn btn-sm btn-secondary" href="' + esc(compareHref(task.id)) + '">' + esc(t("nav.compare")) + '</a><a class="btn btn-sm btn-secondary" href="' + esc(qaHref(task.id, state.market)) + '">' + esc(t("nav.quickQa")) + "</a>" + (cu ? '<a class="btn btn-sm btn-secondary" href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer">' + esc(t("tasks.openInClickUp")) + "</a>" : "") + "</div></div>" +
        '<div class="kv-grid">' +
        '<div class="kv-item"><span class="kv-key">' + esc(t("common.status")) + '</span><span class="kv-val">' + statusBadge(task) + "</span></div>" +
        '<div class="kv-item"><span class="kv-key">' + esc(t("task.marketer")) + '</span><span class="kv-val">' + esc(marketerName(task)) + "</span></div>" +
        '<div class="kv-item"><span class="kv-key">' + esc(t("task.websiteAssignee")) + '</span><span class="kv-val">' + esc(websiteNames(task)) + "</span></div>" +
        '<div class="kv-item"><span class="kv-key">' + esc(t("task.category")) + '</span><span class="kv-val">' + esc(formatValue(task.niche)) + "</span></div>" +
        '<div class="kv-item"><span class="kv-key">SKU</span><span class="kv-val t-mono">' + esc(formatValue(task.sku)) + "</span></div>" +
        '<div class="kv-item"><span class="kv-key">' + esc(t("task.productCost")) + '</span><span class="kv-val">' + esc(formatCost(task.productCost)) + "</span></div>" +
        '<div class="kv-item"><span class="kv-key">' + esc(t("task.totalVariants")) + '</span><span class="kv-val">' + esc(formatValue(task.totalVariants)) + "</span></div>" +
        '<div class="kv-item"><span class="kv-key">' + esc(t("task.stateStatus")) + '</span><span class="kv-val">' + esc(formatValue(task.stateStatus)) + "</span></div>" +
        '<div class="kv-item"><span class="kv-key">' + esc(t("task.htmlForm")) + '</span><span class="kv-val">' + esc(formatValue(task.htmlForm)) + "</span></div>" +
        '<div class="kv-item"><span class="kv-key">' + esc(t("task.pixelForm")) + '</span><span class="kv-val">' + esc(formatValue(task.pixelForm)) + "</span></div>" +
        '<div class="kv-item"><span class="kv-key">' + esc(t("common.updated")) + '</span><span class="kv-val">' + esc(task.dateUpdated ? U.formatDateTime(task.dateUpdated) : t("common.unavailable")) + "</span></div></div>" +
        '<div class="note">' + U.icon("shield", "icon-sm") + "<span>" + esc(t("task.securityNote")) + "</span></div></section>" +
        '<section class="panel panel-pad stack-8"><h2 class="t-card">' + esc(t("task.marketStatusNote")) + '</h2><p class="t-sub">' + esc(t("task.marketStatusCopy")) + '</p><div class=\"kv-item\"><span class=\"kv-key\">' + esc(t("task.stateStatus")) + '</span><span class="kv-val">' + esc(formatValue(task.stateStatus)) + "</span></div></section></div></div>";
      root.querySelectorAll("[data-task-market]").forEach(function (button) {
        var m = button.getAttribute("data-task-market");
        button.disabled = !task.markets[m].available;
        button.classList.toggle("is-active-brand", m === state.market);
      });
    }
    root.onclick = async function (event) {
      var marketButton = event.target.closest("[data-task-market]");
      if (marketButton && !marketButton.disabled) { state.market = marketButton.getAttribute("data-task-market"); state.candidates = null; draw(); return; }
      var healthButton = event.target.closest("[data-check-health]");
      if (healthButton) {
        healthButton.disabled = true;
        try { await FH.data.verifyHttps(task.id, healthButton.getAttribute("data-check-health")); draw(); }
        catch (err) { U.toast(errorText(err), "error"); healthButton.disabled = false; }
        return;
      }
      if (event.target.closest("#task-find-hero") && user.role === "admin") {
        state.loadingCandidates = true; state.candidateError = ""; draw();
        try { state.candidates = await FH.data.fetchHeroCandidates(task.id, state.market); }
        catch (err) { state.candidateError = errorText(err); }
        state.loadingCandidates = false; draw(); return;
      }
      var cacheButton = event.target.closest("[data-cache-hero]");
      if (cacheButton && state.candidates && user.role === "admin") {
        var candidate = state.candidates.candidates[Number(cacheButton.getAttribute("data-cache-hero"))];
        if (!candidate) return;
        cacheButton.disabled = true; cacheButton.textContent = t("task.caching");
        try { await FH.data.cacheHeroImage(task.id, state.market, candidate.url); U.toast(t("task.cachedOk"), "ok"); state.candidates = null; draw(); }
        catch (err) { U.toast(errorText(err), "error"); cacheButton.disabled = false; cacheButton.textContent = t("task.cacheHero"); }
      }
    };
    draw();
  }

  function renderShell(app, page, user) {
    var active = ACTIVE_MAP[page] || page;
    if (U.param("mine", "") === "1" && page === "websites") active = "my-websites";
    if (U.param("mine", "") === "1" && page === "tasks") active = "my-tasks";
    var navHtml = NAV.map(function (group) {
      if (group.admin && user.role !== "admin") return "";
      var groupLabel = group.admin ? t("nav.group.admin") : group.labelKey ? t(group.labelKey) : "";
      return (groupLabel ? '<div class="nav-group-label">' + esc(groupLabel) + "</div>" : "") + group.items.map(function (item) {
        var itemActive = active === item.id || (item.match && active === item.match && U.param("mine", "") === "1");
        return '<a class="sidebar-link' + (itemActive ? " is-active" : "") + '" href="' + esc(item.href) + '">' + U.icon(item.icon, "icon-sm") + "<span>" + esc(t(item.labelKey)) + "</span></a>";
      }).join("");
    }).join("");
    app.innerHTML = '<div class="app-shell"><div class="app-sidebar-backdrop" id="ws-backdrop"></div><aside class="app-sidebar no-print" id="ws-sidebar"><div class="app-sidebar-head"><a class="brand" href="dashboard.html"><span class="brand-mark"><img src="assets/images/logos/logo-mark.svg" alt="" width="24" height="24"></span><span class="brand-text"><span class="brand-kicker">PLNT</span><span class="brand-name">FlipHub</span></span></a><button type="button" class="btn-icon is-ghost app-menu-btn" id="ws-sidebar-close" aria-label="' + esc(t("common.close")) + '">' + U.icon("x", "icon-sm") + "</button></div>" +
      '<nav class="app-sidebar-nav" aria-label="Workspace">' + navHtml + '</nav><div class="app-sidebar-foot"><div class="user-chip"><span class="avatar">' + esc(U.initials(user.name)) + '</span><span class="user-chip-info"><strong class="truncate">' + esc(user.name) + '</strong><span class="truncate">' + esc(FH.auth.roleLabel(user.role)) + '</span></span></div><button type=\"button\" class=\"sidebar-link\" id=\"ws-logout\">' + U.icon("logout", "icon-sm") + "<span>" + esc(t("login.logout")) + "</span></button></div></aside>" +
      '<div class="app-main"><header class="app-topbar no-print"><div class="topbar-left"><button type="button" class="btn-icon is-ghost app-menu-btn" id="ws-menu-btn" aria-label="' + esc(t("nav.menu")) + '">' + U.icon("menu", "icon-sm") + '</button><strong class="truncate" style="font-size:15px">' + esc(pageTitle(page)) + "</strong></div>" +
      '<div class="topbar-right"><span class="topbar-sync" id="sync-pill"><span class="dot is-connected" id="sync-dot"></span><span id="sync-text" class="truncate"></span></span><button type="button" class="btn btn-sm btn-primary" id="sync-now">' + U.icon("sync", "icon-sm") + '<span class="hide-on-mobile">' + esc(t("shell.syncNow")) + '</span></button><button type=\"button\" class=\"btn btn-sm btn-secondary\" id=\"sync-cancel\" hidden>' + esc(t("shell.cancel")) + "</button>" +
      '<div class="hide-on-mobile">' + FH.app.languageButtons() + '</div><div class="popover-anchor"><button type="button" class="btn-icon is-ghost" id="ws-theme-toggle" aria-label="' + esc(t("nav.appearance")) + '">' + U.icon("palette", "icon-sm") + '</button><div class="popover" id="ws-theme-pop" hidden></div></div></div></header>' +
      '<main class="app-content"><div id="page-sync-banner"></div><div id="page-body"></div></main></div></div>';
    var sidebar = app.querySelector("#ws-sidebar"), backdrop = app.querySelector("#ws-backdrop");
    function setSidebar(open) { sidebar.classList.toggle("is-open", open); backdrop.classList.toggle("is-open", open); }
    app.querySelector("#ws-menu-btn").onclick = function () { setSidebar(true); };
    app.querySelector("#ws-sidebar-close").onclick = function () { setSidebar(false); };
    backdrop.onclick = function () { setSidebar(false); };
    sidebar.querySelectorAll("a").forEach(function (link) { link.onclick = function () { setSidebar(false); }; });
    app.querySelector("#ws-logout").onclick = FH.auth.signOut;
    var pop = app.querySelector("#ws-theme-pop"), themeButton = app.querySelector("#ws-theme-toggle");
    pop.innerHTML = FH.theme.renderPanelHtml(); FH.theme.bindPanel(pop);
    themeButton.onclick = function (event) { event.stopPropagation(); pop.hidden = !pop.hidden; };
    document.addEventListener("click", function (event) { if (!pop.hidden && !pop.contains(event.target) && event.target !== themeButton) pop.hidden = true; });
    return { body: app.querySelector("#page-body"), banner: app.querySelector("#page-sync-banner") };
  }
  function renderAccessState(app, auth) {
    var err = auth && auth.error;
    var forbidden = auth && auth.reason === "forbidden";
    app.innerHTML = '<div class="status-page"><div class="status-box"><span class="empty-icon" style="width:48px;height:48px;border-radius:var(--radius-md);background:var(--surface-2);display:inline-flex;align-items:center;justify-content:center">' + U.icon("lock") + '</span><span class="mode-pill is-offline">' + esc(t("mode.offline")) + '</span><h1 class="t-section">' + esc(forbidden ? t("error.role") : t("login.title")) + '</h1><p class="t-body">' + esc(forbidden ? t("error.adminOnly") : err ? errorText(err) : t("error.unauthorized")) + '</p><div class="row-sm row-wrap"><a class="btn btn-primary" href="dashboard.html">' + U.icon("shield", "icon-sm") + "<span>" + esc(t("login.connectedButton")) + '</span></a><button type="button" class="btn btn-secondary" id="access-retry">' + esc(t("common.retry")) + '</button><a class="btn btn-secondary" href="index.html">' + esc(t("login.back")) + "</a></div></div></div>";
    var retry = app.querySelector("#access-retry"); if (retry) retry.onclick = function () { window.location.reload(); };
  }
  function renderPage(page, root, user) {
    var tasks = FH.data.getTasks();
    if (page === "dashboard") renderDashboard(root, tasks, user);
    else if (page === "websites" || page === "tasks") renderDirectory(root, tasks, user, page);
    else if (page === "task-details") renderTaskDetails(root, tasks, user);
    else if (page === "qa") FH.qa.mountQA(root, tasks, user);
    else if (window.FH.extraRender && window.FH.extraRender(page, root, tasks, user)) return;
    else root.innerHTML = '<div class="empty-state"><h2>' + esc(t("page.404")) + '</h2><a class="btn btn-primary" href="dashboard.html">' + esc(t("page.dashboard")) + "</a></div>";
  }

  async function boot() {
    if (!document.body || document.body.getAttribute("data-scope") !== "employee") return;
    var app = document.getElementById("app");
    if (!app) return;
    app.innerHTML = loadingHtml();
    FH.theme.apply(); FH.i18n.apply(document);
    var page = document.body.getAttribute("data-page") || "dashboard";
    var auth = await FH.auth.requireEmployee(page);
    if (!auth.ok) { renderAccessState(app, auth); return; }
    var user = auth.user;
    if (page === "preview" || page === "compare") {
      try {
        await FH.data.syncTasks();
        var tasks = FH.data.getTasks(), id = U.cleanId(U.param("id", "")), task = taskById(tasks, id);
        if (!task) { renderAccessState(app, { reason: "error", error: new FH.data.ApiError("NOT_FOUND", 404, "Task not found") }); return; }
        if (page === "preview") FH.preview.mountPreview(app, task, { employee: true, user: user });
        else FH.preview.mountCompare(app, tasks, { employee: true, user: user });
      } catch (err) { renderAccessState(app, { reason: "error", error: err }); }
      return;
    }
    var shell = renderShell(app, page, user), currentLoading = false;
    function updateTopbar() {
      var state = FH.data.getState(), sync = state.sync, text = app.querySelector("#sync-text"), dot = app.querySelector("#sync-dot"), now = app.querySelector("#sync-now"), cancel = app.querySelector("#sync-cancel");
      if (!text || !dot || !now || !cancel) return;
      now.disabled = Boolean(sync.loading); cancel.hidden = !sync.loading;
      dot.className = "dot " + (sync.error || state.mode === "unavailable" ? "is-offline" : "is-connected");
      if (sync.loading) text.textContent = t("shell.syncing") + " · " + syncProgressLine(sync);
      else if (sync.error) text.textContent = t("mode.offline") + " · " + errorText(sync.error);
      else text.textContent = t("shell.lastSynced") + " " + U.relativeTime(sync.lastSynced) + " · " + t("shell.tasks", { n: state.tasksCount });
      now.title = sync.nextSyncAt ? t("shell.nextSync") + ": " + U.formatDateTime(sync.nextSyncAt) : t("settings.syncOff");
      shell.banner.innerHTML = syncBanner(FH.data.getTasks());
    }
    function renderCurrent() { renderPage(page, shell.body, user); updateTopbar(); }
    app.querySelector("#sync-now").onclick = function () { FH.data.syncNow().then(renderCurrent).catch(function (err) { U.toast(errorText(err), "error"); }); };
    app.querySelector("#sync-cancel").onclick = FH.data.cancelSync;
    shell.body.addEventListener("click", function (event) {
      if (event.target.closest("[data-sync-retry]")) {
        var action = FH.data.getState().sync.failedPages.length ? FH.data.retryFailedPages() : FH.data.syncNow();
        action.then(renderCurrent).catch(function (err) { U.toast(errorText(err), "error"); });
      }
      if (event.target.closest("[data-sync-cancel]")) FH.data.cancelSync();
      if (event.target.closest("[data-sync-now]")) FH.data.syncNow().then(renderCurrent);
    });
    FH.data.subscribe(function () { updateTopbar(); });
    try {
      await FH.data.syncTasks();
      renderCurrent();
    } catch (err) {
      shell.body.innerHTML = '<div class="empty-state"><span class="empty-icon">' + U.icon("alert") + "</span><h2>" + esc(t("error.connection")) + "</h2><p>" + esc(errorText(err)) + '</p><button type="button" class="btn btn-primary" data-sync-retry>' + esc(t("common.retry")) + "</button></div>";
      updateTopbar();
    }
    var intervalMs = FH.data.getSyncIntervalMs();
    if (intervalMs > 0) {
      var timer = setInterval(function () {
        if (document.visibilityState === "visible" && !FH.data.getState().sync.loading) FH.data.syncNow().then(renderCurrent).catch(function () {});
      }, Math.max(60000, intervalMs));
      window.addEventListener("beforeunload", function () { clearInterval(timer); }, { once: true });
    }
  }

  FH.ws = {
    titleRow: titleRow, errorText: errorText, syncBanner: syncBanner, syncProgressLine: syncProgressLine,
    statusDefinitions: statusDefinitions, statusBadge: statusBadge, statusCount: statusCount,
    statusOptions: statusOptions, taskHref: taskHref, previewHref: previewHref, compareHref: compareHref,
    qaHref: qaHref, clickupAction: clickupAction, marketerName: marketerName, websiteNames: websiteNames,
    defaultMarket: defaultMarket, marketPills: marketPills, isMyTask: isMyTask, isWebRole: isWebRole,
    websiteCount: websiteCount, linkCount: linkCount, updatedText: updatedText, formatValue: formatValue,
    formatCost: formatCost, healthBadge: healthBadge, taskHasHealth: taskHasHealth,
    compactRecordHtml: compactRecordHtml, compactTableHtml: compactTableHtml, recordCardHtml: recordCardHtml,
    renderPage: renderPage, renderShell: renderShell, loadingHtml: loadingHtml, kpiLink: kpiLink,
    distinct: distinct, optionsHtml: optionsHtml, readFilters: readFilters, saveFilters: saveFilters
  };
  FH.workspace = { boot: boot };
  document.addEventListener("DOMContentLoaded", boot);
})(window);
