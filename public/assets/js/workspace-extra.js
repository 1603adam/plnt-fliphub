/* PLNT FlipHub 2.1 — Team, Resources, Settings, Integration and admin Asset Library. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util;
  var CFG = window.FLIPHUB_CONFIG || {};
  function t(key, vars) { return FH.i18n.t(key, vars); }
  function esc(value) { return U.escapeHtml(value); }
  function ws() { return FH.ws; }
  var MARKETER_REFERENCES = [
    { key: "helmi", name: "Helmi" }, { key: "qisaidi", name: "Qi Saidi" },
    { key: "zulalif", name: "Zul Alif" }, { key: "akhmal", name: "Akhmal" }
  ];
  var assettImportState = { running: false, failed: Object.create(null), review: Object.create(null), lastUpdate: null };

  function groupTasks(tasks, keyFn, nameFn) {
    var map = Object.create(null);
    tasks.forEach(function (task) {
      var key = keyFn(task);
      if (!key) return;
      if (!map[key]) map[key] = { key: key, name: nameFn(task), tasks: [] };
      map[key].tasks.push(task);
    });
    return Object.keys(map).map(function (key) { return map[key]; }).sort(function (a, b) { return b.tasks.length - a.tasks.length || a.name.localeCompare(b.name); });
  }
  function personCard(person, roleLabel) {
    var W = ws(), websites = person.tasks.reduce(function (total, task) { return total + W.websiteCount(task); }, 0);
    var thumbs = person.tasks.slice(0, 4).map(function (task) { return FH.preview.heroThumbHtml(task, W.defaultMarket(task)); }).join("");
    return '<article class="mk-card"><div class="mk-card-head"><span class="avatar avatar-lg">' + esc(U.initials(person.name)) + '</span><div class="stack-4 min-w-0"><h3>' + esc(person.name) + '</h3><span class="t-meta">' + esc(roleLabel) + "</span></div></div>" +
      '<div class="row-sm row-wrap"><span class="badge badge-neutral">' + esc(t("marketers.campaigns", { n: person.tasks.length })) + '</span><span class="badge badge-neutral">' + esc(t("marketers.websites", { n: websites })) + "</span></div>" +
      '<div class="mk-thumb-row">' + (thumbs || '<span class="t-meta">' + esc(t("common.noData")) + "</span>") + "</div></article>";
  }

  function renderTeam(root, tasks, user) {
    var W = ws();
    var marketerGroups = groupTasks(tasks.filter(function (task) { return task.marketer; }), function (task) { return task.marketer.key; }, function (task) { return task.marketer.name; });
    var assigneeGroups = groupTasks(tasks.reduce(function (list, task) {
      (task.websiteAssignees || []).forEach(function (assignee) {
        list.push({ task: task, assignee: assignee });
      });
      return list;
    }, []), function (entry) { return entry.assignee.id || entry.assignee.username || entry.assignee.name; }, function (entry) { return entry.assignee.name || entry.assignee.username || entry.assignee.id; }).map(function (group) {
      return { key: group.key, name: group.name, tasks: group.tasks.map(function (entry) { return entry.task; }) };
    });
    var unverified = tasks.filter(function (task) { return !task.marketer; });
    var matched = tasks.length - unverified.length;
    var adminPanel = '<div id="team-admin-map"></div>';
    root.innerHTML = W.titleRow("PLNT FlipHub", t("page.team"), "", "") +
      '<div class="kpi-grid" style="margin-bottom:16px">' + W.kpiLink(t("marketers.matchedCount"), matched, t("common.task"), "team.html") + W.kpiLink(t("marketers.unmatchedCount"), unverified.length, t("marketers.unverified"), "team.html#unverified") + W.kpiLink(t("page.websiteTeam"), assigneeGroups.length, t("task.websiteAssignee"), "team.html") + "</div>" +
      '<div class="split-2"><section><div class="row-between" style="margin-bottom:12px"><h2 class="t-section" style="font-size:20px">' + esc(t("page.marketers")) + "</h2></div><div class=\"stack-12\">" + (marketerGroups.length ? marketerGroups.map(function (group) { return personCard(group, t("role.marketer")); }).join("") : '<div class="empty-state"><p class="t-meta">' + esc(t("common.noData")) + "</p></div>") + "</div></section>" +
      '<section><div class="row-between" style="margin-bottom:12px"><h2 class="t-section" style="font-size:20px">' + esc(t("page.websiteTeam")) + "</h2></div><div class=\"stack-12\">" + (assigneeGroups.length ? assigneeGroups.map(function (group) { return personCard(group, t("role.website_team")); }).join("") : '<div class="empty-state"><p class="t-meta">' + esc(t("wt.noAssignments")) + "</p></div>") + "</div></section></div>" +
      adminPanel +
      '<section class="panel panel-pad" style="margin-top:16px" id="unverified"><div class="row-between row-wrap" style="margin-bottom:12px"><h2 class="t-section" style="font-size:20px">' + esc(t("marketers.unverified")) + '</h2><span class="badge badge-neutral">' + unverified.length + '</span></div><p class="t-sub" style="margin-bottom:12px">' + esc(t("marketers.unverifiedNote")) + "</p>" +
      (unverified.length ? '<div class="table-wrap"><table class="data-table"><thead><tr><th>' + esc(t("common.task")) + "</th><th>" + esc(t("common.status")) + "</th><th>" + esc(t("marketers.assignee")) + "</th><th></th></tr></thead><tbody>" + unverified.slice(0, 50).map(function (task) {
        var names = (task.taskAssignees || []).map(function (assignee) { return (assignee.name || assignee.username || "?") + (assignee.id ? " (#" + assignee.id + ")" : ""); }).join(", ") || "—";
        return "<tr><td><a class=\"cell-title\" href=\"" + esc(W.taskHref(task.id)) + "\">" + esc(task.name) + '</a><div class="cell-sub t-mono">' + esc(task.id) + "</div></td><td>" + W.statusBadge(task) + "</td><td>" + esc(names) + '</td><td><span class="badge badge-unavailable">' + esc(t("marketers.unmatchedCount")) + "</span></td></tr>";
      }).join("") + "</tbody></table></div>" : '<div class="note note-ok">' + esc(t("marketers.noneUnverified")) + "</div>") + "</section>";

    if (user.role !== "admin") return;
    var container = root.querySelector("#team-admin-map");
    container.innerHTML = W.loadingHtml(t("common.loading"));
    FH.data.getMarketerMap().then(function (response) {
      var mapping = response.mapping || {}, stats = response.stats || {};
      var unresolved = Array.isArray(response.unresolvedAssignees) ? response.unresolvedAssignees : [];
      container.innerHTML = '<section class="panel panel-pad stack-12" style="margin-top:16px"><div class="row-between row-wrap"><h2 class="t-section" style="font-size:20px">' + esc(t("marketers.adminMapTitle")) + '</h2><span class="badge badge-brand">Admin</span></div>' +
        '<p class="t-sub">' + esc(t("marketers.adminMapCopy")) + "</p>" +
        '<div class="row-sm row-wrap"><span class="badge badge-connected">' + esc(t("marketers.matchedCount")) + ": " + esc(stats.matched || 0) + '</span><span class="badge badge-neutral">' + esc(t("marketers.unmatchedCount")) + ": " + esc(stats.unmatched || 0) + "</span></div>" +
        (unresolved.length ? '<div class="row-sm row-wrap">' + unresolved.slice(0, 30).map(function (assignee) { return '<span class="badge badge-neutral t-mono">' + esc((assignee.name || assignee.username || "User") + (assignee.id ? " · ID: " + assignee.id : "")) + "</span>"; }).join("") + "</div>" : "") +
        '<form id="team-map-form" class="form-grid">' + MARKETER_REFERENCES.map(function (marketer) {
          var value = mapping[marketer.key];
          if (Array.isArray(value)) value = value.join(", ");
          return '<div class="field"><label class="field-label" for="map-' + esc(marketer.key) + '">' + esc(marketer.name) + " · " + esc(t("marketers.clickupUserId")) + '</label><input id="map-' + esc(marketer.key) + '" class="input input-sm t-mono" type="text" inputmode="numeric" placeholder="84123456" value="' + esc(value || "") + '"></div>';
        }).join("") + '<div class="full-span row-sm row-wrap"><button type="submit" class="btn btn-sm btn-primary">' + esc(t("common.save")) + '</button><span class="t-meta">' + esc(t("marketers.serverSaveNote")) + "</span></div></form></section>";
      container.querySelector("#team-map-form").onsubmit = function (event) {
        event.preventDefault();
        var mappingOut = {}, invalid = false;
        MARKETER_REFERENCES.forEach(function (marketer) {
          var input = container.querySelector("#map-" + marketer.key);
          var ids = input ? input.value.split(",").map(function (value) { return value.trim(); }).filter(Boolean) : [];
          if (ids.some(function (id) { return !/^\d+$/.test(id); })) invalid = true;
          if (ids.length) mappingOut[marketer.key] = ids.length === 1 ? ids[0] : ids;
        });
        if (invalid) { U.toast(t("marketers.invalidId"), "error"); return; }
        var button = container.querySelector('button[type="submit"]');
        button.disabled = true;
        FH.data.saveMarketerMap(mappingOut).then(function () {
          U.toast(t("common.saved"), "ok");
          return FH.data.syncTasks({ forceSession: false });
        }).then(function () { renderTeam(root, FH.data.getTasks(), user); }).catch(function (err) { U.toast(W.errorText(err), "error"); button.disabled = false; });
      };
    }).catch(function (err) {
      container.innerHTML = '<div class="note note-error" style="margin-top:16px">' + esc(W.errorText(err)) + "</div>";
    });
  }

  function renderResources(root) {
    var resources = [
      { title: "PLNT Work Activity Log — Hourly", copy: t("resources.hourly"), button: t("resources.openLog"), icon: "clock", url: "https://forms.clickup.com/90181243587/f/2kzkh4p3-11918/0SK272T2W27BTVSBEC" },
      { title: "ClickUp", copy: t("resources.tasks"), button: t("resources.openClickup"), icon: "layers", url: "https://app.clickup.com/90181243587/v/b/6-901815189131-2?pr=90189329334" },
      { title: "Luxana", copy: t("resources.products"), button: t("resources.openLuxana"), icon: "briefcase", url: "https://luxana.my/bulk-product-edit" }
    ];
    root.innerHTML = ws().titleRow("PLNT FlipHub", t("page.resources"), "", "") +
      '<div class="card-grid">' + resources.map(function (resource) {
        return '<article class="resource-card"><span class="resource-icon">' + U.icon(resource.icon, "icon-lg") + '</span><div class="stack-8"><h2 class="t-section" style="font-size:21px">' + esc(resource.title) + '</h2><p class="t-sub">' + esc(resource.copy) + "</p></div><a class=\"btn btn-primary\" href=\"" + esc(resource.url) + '" target="_blank" rel="noopener noreferrer">' + U.icon("external", "icon-sm") + "<span>" + esc(resource.button) + "</span></a></article>";
      }).join("") + "</div>";
  }

  function renderSettings(root, user) {
    var W = ws(), connected = FH.data.isAuthenticated();
    var groupSize = Number(CFG.previewGroupSize) || 4;
    var pageSize = Number(FH.storage.read("fliphub.pageSize")) || Number(CFG.pageSize) || 50;
    var density = FH.storage.read(FH.storage.KEYS.DENSITY) || "comfortable";
    var device = FH.storage.read(FH.storage.KEYS.DEVICE) || "desktop";
    var market = FH.storage.read(FH.storage.KEYS.MARKET) || "MY";
    var interval = FH.data.getSyncIntervalMs();
    root.innerHTML = W.titleRow("PLNT FlipHub", t("page.settings"), "", "") +
      '<div class="settings-layout"><div class="stack-16"><section class="panel panel-pad stack-12"><h2 class="t-card">' + esc(t("settings.appearance")) + '</h2><div id="settings-theme"></div></section>' +
      '<section class="panel panel-pad stack-12"><h2 class="t-card">' + esc(t("settings.language")) + '</h2><div class="settings-row"><div class="settings-row-copy"><strong>' + esc(t("nav.language")) + '</strong><span>' + esc(t("lang.footer")) + "</span></div>" + FH.app.languageButtons() + "</div></section>" +
      '<section class="panel panel-pad stack-12"><h2 class="t-card">' + esc(t("settings.preferences")) + "</h2>" +
      '<div class="settings-row"><div class="settings-row-copy"><strong>' + esc(t("settings.density")) + "</strong></div><select id=\"set-density\" class=\"select select-sm\" style=\"width:150px\"><option value=\"comfortable\"" + (density === "comfortable" ? " selected" : "") + ">" + esc(t("settings.comfortable")) + '</option><option value="compact"' + (density === "compact" ? " selected" : "") + ">" + esc(t("settings.compact")) + "</option></select></div>" +
      '<div class="settings-row"><div class="settings-row-copy"><strong>' + esc(t("settings.device")) + "</strong></div><select id=\"set-device\" class=\"select select-sm\" style=\"width:150px\">" + ["phone", "tablet", "desktop"].map(function (value) { return '<option value="' + value + '"' + (device === value ? " selected" : "") + ">" + esc(t("preview." + value)) + "</option>"; }).join("") + "</select></div>" +
      '<div class="settings-row"><div class="settings-row-copy"><strong>' + esc(t("settings.market")) + "</strong></div><select id=\"set-market\" class=\"select select-sm\" style=\"width:150px\"><option value=\"MY\"" + (market === "MY" ? " selected" : "") + ">Malaysia (MY)</option><option value=\"SG\"" + (market === "SG" ? " selected" : "") + ">Singapore (SG)</option></select></div>" +
      '<div class="settings-row"><div class="settings-row-copy"><strong>' + esc(t("settings.pageSize")) + "</strong></div><select id=\"set-page-size\" class=\"select select-sm\" style=\"width:150px\">" + [25, 50, 100].map(function (value) { return '<option value="' + value + '"' + (pageSize === value ? " selected" : "") + ">" + value + "</option>"; }).join("") + "</select></div>" +
      '<div class="settings-row"><div class="settings-row-copy"><strong>' + esc(t("settings.syncInterval")) + "</strong></div><select id=\"set-sync\" class=\"select select-sm\" style=\"width:150px\">" + [{ v: 0, l: t("settings.syncOff") }, { v: 300000, l: t("settings.syncMinutes", { n: 5 }) }, { v: 600000, l: t("settings.syncMinutes", { n: 10 }) }, { v: 900000, l: t("settings.syncMinutes", { n: 15 }) }].map(function (option) { return '<option value="' + option.v + '"' + (interval === option.v ? " selected" : "") + ">" + esc(option.l) + "</option>"; }).join("") + "</select></div></section></div>" +
      '<div class="stack-16"><section class="panel panel-pad stack-12"><h2 class="t-card">' + esc(t("settings.account")) + '</h2><div class="row-md"><span class="avatar avatar-lg">' + esc(U.initials(user.name)) + '</span><div class="stack-4 min-w-0"><strong>' + esc(user.name) + '</strong><span class="t-meta">' + esc(FH.auth.roleLabel(user.role)) + "</span>" + (user.email ? '<span class="t-meta t-mono">' + esc(user.email) + "</span>" : "") + "</div></div>" +
      '<div class="note">' + U.icon("shield", "icon-sm") + "<span>" + esc(t("settings.connectedNote")) + '</span></div><button type=\"button\" class=\"btn btn-secondary\" id=\"settings-logout\">' + U.icon("logout", "icon-sm") + "<span>" + esc(t("login.logout")) + "</span></button></section>" +
      '<section class="panel panel-pad stack-8"><h2 class="t-card">' + esc(t("settings.about")) + '</h2><p class="t-sub">PLNT FlipHub ' + esc(CFG.version || "2.1.0") + '</p><p class="t-meta">' + esc(t("settings.modeNote")) + "</p></section></div></div>";
    var theme = root.querySelector("#settings-theme"); theme.innerHTML = FH.theme.renderPanelHtml(); FH.theme.bindPanel(theme);
    function applyDensity() { document.documentElement.setAttribute("data-density", FH.storage.read(FH.storage.KEYS.DENSITY) || "comfortable"); }
    applyDensity();
    root.querySelector("#set-density").onchange = function (event) { FH.storage.write(FH.storage.KEYS.DENSITY, event.target.value); applyDensity(); U.toast(t("common.savedLocal"), "ok"); };
    root.querySelector("#set-device").onchange = function (event) { FH.storage.write(FH.storage.KEYS.DEVICE, event.target.value); U.toast(t("common.savedLocal"), "ok"); };
    root.querySelector("#set-market").onchange = function (event) { FH.storage.write(FH.storage.KEYS.MARKET, event.target.value); U.toast(t("common.savedLocal"), "ok"); };
    root.querySelector("#set-page-size").onchange = function (event) { FH.storage.write("fliphub.pageSize", event.target.value); U.toast(t("common.savedLocal"), "ok"); };
    root.querySelector("#set-sync").onchange = function (event) { FH.data.setSyncIntervalMs(Number(event.target.value)); U.toast(t("common.savedLocal"), "ok"); };
    root.querySelector("#settings-logout").onclick = FH.auth.signOut;
  }

  function renderIntegration(root, tasks, user) {
    var W = ws(), state = FH.data.getState(), sync = state.sync;
    var missingUrls = tasks.filter(function (task) { return !W.websiteCount(task); }).length;
    var unverified = tasks.filter(function (task) { return !task.marketer; }).length;
    var unassigned = tasks.filter(function (task) { return W.websiteCount(task) && !task.websiteAssignees.length; }).length;
    var pendingHttps = tasks.reduce(function (total, task) { return total + ["MY", "SG"].filter(function (market) { return task.markets[market].healthStatus === "https_pending"; }).length; }, 0);
    var statusRows = W.statusDefinitions(tasks).map(function (item) { return "<tr><td>" + W.statusBadge(item.name) + '</td><td class="t-num">' + W.statusCount(tasks, item.name) + "</td></tr>"; }).join("");
    root.innerHTML = W.titleRow("PLNT FlipHub", t("page.integration"), "", '<a class="btn btn-sm btn-secondary" href="assets.html">' + U.icon("image", "icon-sm") + "<span>" + esc(t("assets.title")) + "</span></a>") + W.syncBanner(tasks) +
      '<div class="kpi-grid kpi-grid-5" style="margin-top:16px">' +
      W.kpiLink(t("integration.connection"), state.apiAvailable ? t("mode.live") : t("mode.offline"), state.user ? state.user.email : "", "integration.html", state.apiAvailable ? "is-running" : "is-kill") +
      W.kpiLink(t("integration.tasks"), state.tasksCount, t("integration.pages") + ": " + sync.pagesLoaded, "tasks.html") +
      W.kpiLink(t("dash.websiteLinks"), W.linkCount(tasks), "MY + SG", "websites.html") +
      W.kpiLink(t("integration.lastSynced"), sync.lastSynced ? U.relativeTime(sync.lastSynced) : t("shell.never"), sync.lastSynced ? U.formatDateTime(sync.lastSynced) : "", "integration.html") +
      W.kpiLink(t("dash.partialLabel"), sync.partial ? t("common.yes") : t("common.no"), sync.failedPages.length ? t("dash.failedPages") + ": " + sync.failedPages.length : t("integration.none"), "integration.html", sync.partial ? "is-pause" : "") +
      "</div>" +
      '<div class="split-2" style="margin-top:16px"><section class="panel panel-pad stack-12"><h2 class="t-section" style="font-size:20px">' + esc(t("integration.session")) + '</h2><div class="kv-grid">' +
      '<div class="kv-item"><span class="kv-key">' + esc(t("integration.identity")) + '</span><span class="kv-val">' + esc(user.name) + "</span></div>" +
      '<div class="kv-item"><span class="kv-key">' + esc(t("integration.role")) + '</span><span class="kv-val">' + esc(FH.auth.roleLabel(user.role)) + "</span></div>" +
      '<div class="kv-item"><span class="kv-key">' + esc(t("integration.apiBase")) + '</span><span class="kv-val t-mono">' + esc(CFG.apiBase) + "</span></div>" +
      '<div class="kv-item"><span class="kv-key">' + esc(t("integration.worker")) + '</span><span class="kv-val t-mono">' + esc(CFG.existingWorkerUrl) + "</span></div></div>" +
      '<div class="row-sm row-wrap"><button type="button" class="btn btn-sm btn-primary" id="integration-sync">' + U.icon("sync", "icon-sm") + "<span>" + esc(t("shell.syncNow")) + '</span></button><button type="button" class="btn btn-sm btn-secondary" id="integration-health">' + esc(t("integration.test")) + "</button></div><div id=\"integration-message\"></div>" +
      '<div class="note">' + U.icon("info", "icon-sm") + "<span>" + esc(t("integration.envNote")) + ": CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD, FLIPHUB_EMPLOYEE_ROLES, FLIPHUB_ASSETS, IMAGES (optional).</span></div></section>" +
      '<section class="panel panel-pad stack-12"><h2 class="t-section" style="font-size:20px">' + esc(t("integration.integrity")) + '</h2><div class="kv-grid">' +
      '<div class="kv-item"><span class="kv-key">' + esc(t("dash.missingLinks")) + '</span><span class="kv-val">' + missingUrls + "</span></div>" +
      '<div class="kv-item"><span class="kv-key">' + esc(t("marketers.unmatchedCount")) + '</span><span class="kv-val">' + unverified + "</span></div>" +
      '<div class="kv-item"><span class="kv-key">' + esc(t("dash.unassignedWebsites")) + '</span><span class="kv-val">' + unassigned + "</span></div>" +
      '<div class="kv-item"><span class="kv-key">' + esc(t("websites.healthPending")) + '</span><span class="kv-val">' + pendingHttps + "</span></div>" +
      '<div class="kv-item"><span class="kv-key">PW</span><span class="kv-val">' + esc(t("integration.pwExcluded")) + "</span></div></div>" +
      '<div class="table-wrap"><table class="data-table table-mini"><thead><tr><th>' + esc(t("common.status")) + "</th><th>" + esc(t("common.task")) + "</th></tr></thead><tbody>" + statusRows + "</tbody></table></div></section></div>" +
      '<section class="panel panel-pad stack-8" style="margin-top:16px"><h2 class="t-card">' + esc(t("integration.diagnosticTitle")) + '</h2><p class="t-sub">' + esc(t("integration.diagnosticCopy")) + '</p><div class=\"code-block\">GET /api/fh/private/session\nGET /api/fh/private/meta\nGET /api/fh/private/tasks?page=0&summary=true\nGET /api/fh/private/assets\nGET/PUT /api/fh/private/marketer-map</div><p class=\"t-meta\">' + esc(t("integration.tempKeyNote")) + "</p></section>";
    root.querySelector("#integration-sync").onclick = function () { FH.data.syncNow().then(function () { renderIntegration(root, FH.data.getTasks(), user); }); };
    root.querySelector("#integration-health").onclick = async function () {
      var message = root.querySelector("#integration-message");
      message.innerHTML = W.loadingHtml(t("integration.testing"));
      try {
        var health = await FH.data.getHealth(true);
        message.innerHTML = '<div class="banner is-ok"><span>' + esc(t("integration.healthOk") + " · R2: " + (health.configured && health.configured.r2 ? t("common.yes") : t("common.no")) + " · Images: " + (health.configured && health.configured.images ? t("common.yes") : t("common.no"))) + "</span></div>";
      } catch (err) { message.innerHTML = '<div class="banner is-error"><span>' + esc(W.errorText(err)) + "</span></div>"; }
    };
  }

  function assetStats(tasks, library) {
    var W = ws(), available = 0, pending = 0, derivative = 0, fallback = 0, pairs = [];
    (tasks || []).forEach(function (task) {
      ["MY", "SG"].forEach(function (market) {
        var mk = task.markets[market]; if (!mk || !mk.available) return;
        var hero = FH.data.resolveHero(task, market);
        if (hero.src) {
          available += 1;
          if (hero.status === "stored-original-fallback") fallback += 1;
          else if (hero.thumb) derivative += 1;
        } else if (hero.status === "pending") {
          pending += 1;
          pairs.push({ task: task, market: market, priority: ["RUNNING", "READY"].indexOf(U.statusKey(task.status)) >= 0 ? 0 : 1 });
        }
      });
    });
    pairs.sort(function (a, b) { return a.priority - b.priority; });
    var failed = Object.keys(assettImportState.failed).length + (library && Array.isArray(library.assets) ? library.assets.filter(function (asset) { return asset.extractionStatus === "failed"; }).length : 0);
    var review = Object.keys(assettImportState.review).length;
    return { available: available, pending: pending, derivative: derivative, fallback: fallback, failed: failed, review: review, pairs: pairs, stored: library && Array.isArray(library.assets) ? library.assets.length : 0 };
  }
  function renderAssets(root, tasks, user) {
    var W = ws();
    root.innerHTML = W.titleRow("PLNT FlipHub", t("assets.title"), "", "") + W.loadingHtml(t("common.loading"));
    Promise.all([FH.data.getAssetLibrary(true).catch(function (err) { return { error: err, assets: [] }; }), FH.data.getHealth(true).catch(function () { return null; })]).then(function (results) {
      var library = results[0], health = results[1], stats = assetStats(tasks, library);
      var r2Ready = Boolean(health && health.configured && health.configured.r2) || library.r2Configured === true;
      var imagesReady = Boolean(health && health.configured && health.configured.images) || library.imagesConfigured === true;
      var rows = (library.assets || []).slice(0, 150).map(function (asset) {
        return "<tr><td><a class=\"cell-title\" href=\"" + esc(W.taskHref(asset.taskId)) + "\">" + esc(asset.taskId) + "</a></td><td>" + esc(asset.market) + "</td><td>" + esc(asset.format || "—") + "</td><td>" + esc(asset.size ? Math.round(asset.size / 1024) + " KB" : "—") + "</td><td>" + esc(asset.thumbnailKind || "original-fallback") + "</td><td>" + esc(asset.extractionStatus || "stored") + "</td><td>" + esc(asset.lastUpdated ? U.formatDateTime(asset.lastUpdated) : "—") + '</td><td><a class="btn btn-sm btn-secondary" href="' + esc(W.taskHref(asset.taskId, asset.market)) + '">' + esc(t("common.details")) + "</a></td></tr>";
      }).join("");
      root.innerHTML = W.titleRow("PLNT FlipHub", t("assets.title"), "", '<button type="button" class="btn btn-sm btn-secondary" id="assets-export">' + U.icon("download", "icon-sm") + "<span>" + esc(t("assets.exportManifest")) + '</span></button><button type="button" class="btn btn-sm btn-primary" id="assets-import"' + (r2Ready && stats.pairs.length && !assettImportState.running ? "" : " disabled") + ">" + U.icon("image", "icon-sm") + "<span>" + esc(t("assets.importMissing")) + " (" + stats.pairs.length + ")</span></button>") +
        '<div class="note ' + (r2Ready ? "note-ok" : "note-warn") + '" style="margin:14px 0">' + U.icon(r2Ready ? "checkCircle" : "alert", "icon-sm") + "<span>" + esc(r2Ready ? t("assets.r2Ready") + " · " + t("assets.images" ) + ": " + (imagesReady ? t("common.yes") : t("assets.originalFallback")) : t("assets.r2Required")) + "</span></div>" +
        '<div class="kpi-grid kpi-grid-5">' + W.kpiLink(t("assets.available"), stats.available, t("assets.storedLocal"), "assets.html", "is-running") + W.kpiLink(t("assets.pending"), stats.pending, t("assets.queue"), "assets.html", "is-pause") + W.kpiLink(t("assets.thumbnails"), stats.derivative, t("assets.derivative"), "assets.html") + W.kpiLink(t("assets.originalFallbackCount"), stats.fallback, t("assets.originalFallback"), "assets.html") + W.kpiLink(t("assets.failed"), stats.failed + stats.review, stats.review ? t("assets.needsReview") + ": " + stats.review : t("assets.lastUpdate") + " " + (assettImportState.lastUpdate ? U.relativeTime(assettImportState.lastUpdate) : t("shell.never")), "assets.html", stats.failed ? "is-kill" : "") + "</div>" +
        '<div id="assets-progress" class="t-meta" style="margin:12px 0">' + esc(assettImportState.running ? t("assets.importing") : t("assets.controlledBatch")) + "</div>" +
        '<section class="panel"><div class="panel-head"><h2 class="t-card">' + esc(t("assets.storedObjects")) + '</h2><span class="badge badge-neutral">' + stats.stored + (library.truncated ? "+" : "") + "</span></div>" +
        (rows ? '<div class="table-wrap" style="border:0;border-radius:0"><table class="data-table"><thead><tr><th>Task ID</th><th>' + esc(t("common.market")) + "</th><th>" + esc(t("assets.format")) + "</th><th>" + esc(t("assets.size")) + "</th><th>" + esc(t("assets.thumbnail")) + "</th><th>" + esc(t("common.status")) + "</th><th>" + esc(t("assets.lastUpdate")) + "</th><th></th></tr></thead><tbody>" + rows + "</tbody></table></div>" : '<div class="panel-body"><p class="t-meta">' + esc(library.error ? W.errorText(library.error) : t("assets.noStored")) + "</p></div>") + "</section>";
      root.querySelector("#assets-export").onclick = function () {
        U.downloadJSON("fliphub-r2-asset-manifest.json", { generatedAt: new Date().toISOString(), r2Configured: r2Ready, imagesConfigured: imagesReady, summary: stats, assets: library.assets || [], pending: stats.pairs.map(function (pair) { return { taskId: pair.task.id, market: pair.market, websiteUrl: pair.task.markets[pair.market].url }; }) });
      };
      root.querySelector("#assets-import").onclick = function () { runImport(root, tasks, user, stats.pairs); };
    });
  }
  async function runImport(root, tasks, user, pairs) {
    if (assettImportState.running || !pairs.length) return;
    assettImportState.running = true;
    var batch = pairs.slice(0, 6), progress = root.querySelector("#assets-progress");
    renderAssets(root, tasks, user);
    for (var i = 0; i < batch.length; i += 2) {
      var chunk = batch.slice(i, i + 2);
      await Promise.all(chunk.map(async function (pair) {
        var key = pair.task.id + "::" + pair.market;
        try {
          var result = await FH.data.fetchHeroCandidates(pair.task.id, pair.market);
          var candidates = result.candidates || [];
          var original = candidates.filter(function (candidate) { return candidate.kind !== "og"; });
          if (original.length === 1) {
            await FH.data.cacheHeroImage(pair.task.id, pair.market, original[0].url);
            delete assettImportState.failed[key]; delete assettImportState.review[key];
          } else {
            assettImportState.review[key] = true;
          }
        } catch (err) { assettImportState.failed[key] = true; }
      }));
      if (progress) progress.textContent = Math.min(batch.length, i + 2) + "/" + batch.length;
    }
    assettImportState.running = false;
    assettImportState.lastUpdate = new Date().toISOString();
    U.toast(t("assets.batchDone"), "ok");
    renderAssets(root, FH.data.getTasks(), user);
  }

  function renderExtra(page, root, tasks, user) {
    if (page === "team") { renderTeam(root, tasks, user); return true; }
    if (page === "resources") { renderResources(root, tasks, user); return true; }
    if (page === "settings") { renderSettings(root, user); return true; }
    if (page === "integration") { renderIntegration(root, tasks, user); return true; }
    if (page === "assets") { renderAssets(root, tasks, user); return true; }
    return false;
  }
  FH.extraRender = renderExtra;
})(window);
