/* PLNT FlipHub 2.2 — Team, Resources, Settings, and admin-only Integration and Asset Library pages.
   Routine synchronization, HTTPS verification and image import are automatic; recovery controls exist only for admins here. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util, P = FH.preview, M = FH.model;
  var CFG = window.FLIPHUB_CONFIG || {};
  function t(key, vars) { return FH.i18n.t(key, vars); }
  function esc(v) { return U.escapeHtml(v); }
  function head(title, sub, actions) { return '<div class="page-head"><div class="page-title-block"><h2 class="page-title">' + esc(title) + "</h2>" + (sub ? '<span class="result-count">' + esc(sub) + "</span>" : "") + "</div>" + (actions ? '<div class="page-actions">' + actions + "</div>" : "") + "</div>"; }
  function waitData(root, ctx, title, render) {
    if (FH.data.getState().loaded) { render(); return; }
    root.innerHTML = head(title) + U.skeletonRows(6);
    ctx.requireData().then(render).catch(function (err) { if (FH.data.isAuthError(err)) return; root.innerHTML = head(title) + M.loadError(err, "retry-x"); var b = root.querySelector("#retry-x"); if (b) b.onclick = function () { waitData(root, ctx, title, render); }; });
  }
  function reasonText(code) {
    if (!code) return "";
    var k = "reason." + code; var v = t(k);
    if (v !== k) return v;
    var m = String(code).match(/^([A-Z_]+_HTTP)_(\d{3})$/);   // e.g. LANDING_HTTP_404, IMAGE_HTTP_403, PAGE_DATA_HTTP_500
    if (m) { var pk = "reason." + m[1]; var pv = t(pk, { status: m[2] }); if (pv !== pk) return pv; }
    return code;
  }
  function sourceText(src) { if (!src) return "—"; var k = "assets.source." + src; var v = t(k); return v === k ? src : v; }

  /* ---------------- Team ---------------- */
  function mountTeam(root, ctx) {
    var mapState = { loading: false, data: null, error: null };
    function group(tasks, keyFn, nameFn) {
      var map = Object.create(null);
      tasks.forEach(function (task) { keyFn(task).forEach(function (k) { if (!k) return; var g = map[k.key] = map[k.key] || { key: k.key, name: k.name, tasks: [] }; g.tasks.push(task); }); });
      return Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return b.tasks.length - a.tasks.length || a.name.localeCompare(b.name); });
    }
    function card(g, role) {
      var running = g.tasks.filter(function (x) { return x.statusKey === "RUNNING"; }).length, links = g.tasks.reduce(function (n, x) { return n + M.links(x); }, 0);
      var thumbs = g.tasks.filter(function (x) { return x.statusKey === "RUNNING"; }).slice(0, 5).map(function (x) { return P.heroThumbHtml(x, P.defaultMarket(x)); }).join("");
      var href = role === "marketer" ? U.buildUrl("websites.html", { marketer: g.key, availability: "" }) : U.buildUrl("websites.html", { assignee: g.key, availability: "" });
      return '<a class="person-card" href="' + esc(href) + '"><span class="avatar">' + esc(U.initials(g.name)) + '</span><span class="min-w-0"><strong class="truncate">' + esc(g.name) + '</strong><span class="t-meta">' + esc(t("team.counts", { tasks: g.tasks.length, running: running, links: links })) + '</span></span><span class="thumb-row">' + thumbs + "</span></a>";
    }
    function render() {
      var tasks = FH.data.getTasks();
      var marketers = group(tasks, function (x) { return (x.marketers || []).map(function (m) { return { key: m.key, name: m.name }; }); });
      var web = group(tasks, function (x) { return (x.website_assignees || []).map(function (u) { return { key: u.id || u.username, name: u.name || u.username }; }); });
      var unmappedMap = Object.create(null);
      tasks.forEach(function (x) { (x.unmapped_assignees || []).forEach(function (a) { var k = a.id || a.name; var e = unmappedMap[k] = unmappedMap[k] || { id: a.id, name: a.name, tasks: [] }; e.tasks.push(x); }); });
      var unmapped = Object.keys(unmappedMap).map(function (k) { return unmappedMap[k]; }).sort(function (a, b) { return b.tasks.length - a.tasks.length; });
      var unassigned = tasks.filter(function (x) { return !(x.marketers || []).length && !(x.unmapped_assignees || []).length; }).length;
      root.innerHTML = head(t("page.team"), t("team.sub", { n: tasks.length })) +
        '<div class="split"><section class="panel"><div class="panel-head"><h3>' + esc(t("team.marketers")) + '</h3><span class="t-meta">' + esc(t("team.marketersNote")) + "</span></div><div class=\"panel-body stack-8\">" + (marketers.length ? marketers.map(function (g) { return card(g, "marketer"); }).join("") : '<p class="t-muted">' + esc(t("common.noData")) + "</p>") + "</div></section>" +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("team.websiteTeam")) + '</h3><span class="t-meta">' + esc(t("team.websiteNote")) + "</span></div><div class=\"panel-body stack-8\">" + (web.length ? web.map(function (g) { return card(g, "web"); }).join("") : '<p class="t-muted">' + esc(t("common.noData")) + "</p>") + "</div></section></div>" +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("team.unmapped")) + '</h3><span class="chip">' + unmapped.length + "</span></div><div class=\"panel-body\"><p class=\"t-meta\">" + esc(t("team.unmappedNote", { n: unassigned })) + "</p>" +
        (unmapped.length ? '<div class="table-wrap"><table class="mini-table"><thead><tr><th>' + esc(t("team.assignee")) + "</th><th>ClickUp ID</th><th>" + esc(t("col.tasks")) + "</th><th></th></tr></thead><tbody>" + unmapped.map(function (u) { return "<tr><td>" + esc(u.name) + '</td><td class="t-mono">' + esc(u.id || "—") + "</td><td>" + u.tasks.length + '</td><td><a class="btn btn-xs btn-ghost" href="' + esc(U.buildUrl("tasks.html", { marketer: "__unmapped", q: u.name })) + '">' + esc(t("common.view")) + "</a></td></tr>"; }).join("") + "</tbody></table></div>" : "") + "</div></section>" +
        (ctx.user.role === "admin" ? '<div id="team-map"></div>' : "");
      if (ctx.user.role === "admin") renderMap();
    }
    function renderMap() {
      var box = root.querySelector("#team-map"); if (!box) return;
      if (!mapState.data && !mapState.loading && !mapState.error) { mapState.loading = true; FH.data.admin.marketerMap().then(function (d) { mapState.data = d; }).catch(function (e) { mapState.error = e; }).finally(function () { mapState.loading = false; renderMap(); }); }
      if (mapState.loading || (!mapState.data && !mapState.error)) { box.innerHTML = '<section class="panel">' + U.skeletonRows(3) + "</section>"; return; }
      if (mapState.error) { box.innerHTML = '<div class="note note-warn">' + esc(U.errText(mapState.error)) + "</div>"; return; }
      var d = mapState.data, stored = d.stored || {};
      box.innerHTML = '<section class="panel"><div class="panel-head"><h3>' + esc(t("team.mapTitle")) + '</h3><span class="chip">' + esc(t("role.admin")) + '</span></div><div class="panel-body stack-12"><p class="t-meta">' + esc(t("team.mapNote")) + "</p>" +
        (d.conflicts && d.conflicts.length ? '<div class="note note-warn">' + esc(t("team.mapConflicts", { n: d.conflicts.length })) + "</div>" : "") +
        '<form id="map-form" class="form-grid">' + (d.verified || []).map(function (m) {
          var extra = stored[m.key]; if (Array.isArray(extra)) extra = extra.join(", ");
          return '<label class="field"><span>' + esc(m.name) + ' · <span class="t-mono">' + esc(m.ids.join(", ")) + ' ✓</span></span><input class="input t-mono" name="' + esc(m.key) + '" inputmode="numeric" placeholder="' + esc(t("team.extraIds")) + '" value="' + esc(extra || "") + '"></label>';
        }).join("") + '<div class="span-2 row-sm"><button type="submit" class="btn btn-primary btn-sm">' + esc(t("common.save")) + '</button><span class="t-meta">' + esc(t("team.mapSaveNote")) + "</span></div></form></div></section>";
      box.querySelector("#map-form").onsubmit = function (e) {
        e.preventDefault();
        var out = {}, bad = false;
        (d.verified || []).forEach(function (m) {
          var ids = (e.target.elements[m.key].value || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean);
          if (ids.some(function (x) { return !/^\d+$/.test(x); })) bad = true;
          if (ids.length) out[m.key] = ids;
        });
        if (bad) { U.toast(t("team.invalidId"), "error"); return; }
        var btn = e.target.querySelector("button"); btn.disabled = true;
        FH.data.admin.saveMarketerMap(out).then(function () { U.toast(t("team.mapSaved"), "ok"); mapState.data = null; renderMap(); }).catch(function (err) { U.toast(U.errText(err), "error"); btn.disabled = false; });
      };
    }
    waitData(root, ctx, t("page.team"), render);
    return { onData: function (e) { if (e.type === "data") render(); }, onShow: function (p, i) { if (i && i.dataDirty) render(); }, onLang: function () { if (FH.data.getState().loaded) render(); } };
  }

  /* ---------------- Resources ---------------- */
  function mountResources(root) {
    function render() {
      var items = [
        { title: "PLNT Work Activity Log", copy: t("resources.hourly"), icon: "clock", url: "https://forms.clickup.com/90181243587/f/2kzkh4p3-11918/0SK272T2W27BTVSBEC" },
        { title: "ClickUp", copy: t("resources.tasks"), icon: "layers", url: "https://app.clickup.com/90181243587/v/b/6-901815189131-2?pr=90189329334" },
        { title: "Luxana", copy: t("resources.products"), icon: "briefcase", url: "https://luxana.my/bulk-product-edit" }
      ];
      root.innerHTML = head(t("page.resources")) + '<div class="res-grid">' + items.map(function (r) { return '<a class="res-card" href="' + esc(r.url) + '" target="_blank" rel="noopener noreferrer"><span class="res-icon">' + U.icon(r.icon) + '</span><span class="min-w-0"><strong>' + esc(r.title) + '</strong><span class="t-meta">' + esc(r.copy) + "</span></span>" + U.icon("external", "icon-sm") + "</a>"; }).join("") + "</div>";
    }
    render();
    return { onLang: render };
  }

  /* ---------------- Settings ---------------- */
  function mountSettings(root, ctx) {
    function render() {
      var user = ctx.user, meta = FH.data.getState().meta || {};
      var market = FH.storage.read(FH.storage.KEYS.MARKET) || "MY", device = FH.storage.read(FH.storage.KEYS.DEVICE) || "desktop", size = Number(FH.storage.read(FH.storage.KEYS.PAGE_SIZE)) || Number(CFG.pageSize) || 50;
      root.innerHTML = head(t("page.settings")) + '<div class="split"><div class="stack-12">' +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("settings.appearance")) + '</h3></div><div class="panel-body" id="set-theme"></div></section>' +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("settings.preferences")) + '</h3></div><div class="panel-body stack-8">' +
        '<div class="set-row"><span>' + esc(t("nav.language")) + "</span>" + FH.app.languageButtons() + "</div>" +
        '<div class="set-row"><span>' + esc(t("settings.market")) + '</span><select class="select" id="set-market"><option value="MY">' + esc(t("market.MY")) + '</option><option value="SG">' + esc(t("market.SG")) + "</option></select></div>" +
        '<div class="set-row"><span>' + esc(t("settings.device")) + '</span><select class="select" id="set-device">' + ["phone", "tablet", "desktop"].map(function (k) { return '<option value="' + k + '">' + esc(t("preview." + k)) + "</option>"; }).join("") + "</select></div>" +
        '<div class="set-row"><span>' + esc(t("settings.pageSize")) + '</span><select class="select" id="set-size">' + [25, 50, 100].map(function (n) { return '<option value="' + n + '">' + n + "</option>"; }).join("") + "</select></div></div></section></div>" +
        '<div class="stack-12"><section class="panel"><div class="panel-head"><h3>' + esc(t("settings.sync")) + '</h3></div><div class="panel-body stack-8"><p class="t-meta">' + esc(t("settings.syncAuto", { n: meta.intervalMinutes || 5 })) + "</p>" +
        '<dl class="field-grid compact"><div><dt>' + esc(t("sync.lastSuccess")) + "</dt><dd>" + esc(meta.syncedAt ? U.formatDateTime(meta.syncedAt) : "—") + "</dd></div><div><dt>" + esc(t("sync.nextScheduled")) + "</dt><dd>" + esc(meta.nextSyncAt ? U.formatTime(meta.nextSyncAt) : "—") + "</dd></div></dl></div></section>" +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("settings.account")) + '</h3></div><div class="panel-body stack-8"><div class="row-sm"><span class="avatar">' + esc(U.initials(user.name)) + '</span><span class="min-w-0"><strong>' + esc(user.name) + '</strong><span class="t-meta">' + esc(FH.auth.roleLabel(user.role) + (user.email ? " · " + user.email : "")) + '</span></span></div><p class="t-meta">' + esc(t("settings.accessNote")) + '</p><button type="button" class="btn btn-secondary btn-sm" id="set-logout">' + U.icon("logout", "icon-sm") + "<span>" + esc(t("login.logout")) + '</span></button></div></section><p class="t-meta">PLNT FlipHub ' + esc(CFG.version) + "</p></div></div>";
      var theme = root.querySelector("#set-theme"); theme.innerHTML = FH.theme.renderPanelHtml(); FH.theme.bindPanel(theme);
      root.querySelector("#set-market").value = market; root.querySelector("#set-device").value = device; root.querySelector("#set-size").value = String(size);
      root.querySelector("#set-market").onchange = function (e) { FH.storage.write(FH.storage.KEYS.MARKET, e.target.value); U.toast(t("common.saved"), "ok"); };
      root.querySelector("#set-device").onchange = function (e) { FH.storage.write(FH.storage.KEYS.DEVICE, e.target.value); U.toast(t("common.saved"), "ok"); };
      root.querySelector("#set-size").onchange = function (e) { FH.storage.write(FH.storage.KEYS.PAGE_SIZE, e.target.value); U.toast(t("common.saved"), "ok"); };
      root.querySelector("#set-logout").onclick = FH.auth.signOut;
    }
    render();
    return { onLang: render };
  }

  /* ---------------- admin: Integration ---------------- */
  function metric(label, value, foot, cls) { return '<div class="metric ' + (cls || "") + '"><span class="metric-label">' + esc(label) + '</span><span class="metric-value">' + esc(value) + "</span>" + (foot ? '<span class="metric-foot">' + esc(foot) + "</span>" : "") + "</div>"; }
  function stateLabel(state) { return t("syncState." + (state || "initializing")); }
  function adminPage(root, ctx, kind) {
    var st = { data: null, error: null, busy: "", library: null, timer: null };
    function load() {
      return FH.data.admin.overview().then(function (d) { st.data = d; st.error = null; }).catch(function (e) { st.error = e; }).then(function () {
        if (kind === "assets") return FH.data.admin.assetLibrary().then(function (l) { st.library = l; }).catch(function () { st.library = null; });
      }).then(render);
    }
    function action(name, fn, okKey) {
      st.busy = name; render();
      fn().then(function (res) { U.toast(okKey ? t(okKey, { n: res && res.reset !== undefined ? res.reset : "" }) : t("common.saved"), "ok"); setTimeout(load, 2500); setTimeout(function () { FH.data.checkVersion(); }, 4000); })
        .catch(function (err) { U.toast(err.code === "REFRESH_COOLDOWN" ? t("admin.cooldown") : U.errText(err), "error"); })
        .finally(function () { st.busy = ""; render(); });
    }
    function btn(id, label, iconName, primary) { return '<button type="button" class="btn btn-sm ' + (primary ? "btn-primary" : "btn-secondary") + '" id="' + id + '"' + (st.busy ? " disabled" : "") + ">" + U.icon(iconName, "icon-sm") + "<span>" + esc(st.busy === id ? t("common.working") : label) + "</span></button>"; }
    function renderIntegration(d) {
      var s = d.sync || {}, m = d.meta || {}, v = d.verification || {}, c = d.config || {};
      var last = s.lastTick || {};
      return head(t("page.integration"), stateLabel(m.state)) +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("admin.syncTitle")) + '</h3><div class="row-xs">' + btn("a-inc", t("admin.refreshNow"), "refresh", true) + btn("a-full", t("admin.fullReconcile"), "sync") + btn("a-queues", t("admin.runQueues"), "layers") + "</div></div>" +
        '<div class="metric-grid">' + metric(t("sync.lastSuccess"), m.syncedAt ? U.relativeTime(m.syncedAt) : "—", m.syncedAt ? U.formatDateTime(m.syncedAt) : "", m.state === "ok" ? "is-ok" : "is-warn") + metric(t("sync.nextScheduled"), m.nextSyncAt ? U.formatTime(m.nextSyncAt) : "—", t("admin.everyN", { n: c.intervalMinutes || 5 })) + metric(t("admin.lastRun"), s.lastMode ? t("admin.mode." + s.lastMode) : "—", last.durationMs ? t("admin.runStats", { ms: last.durationMs, calls: last.clickupCalls || 0, fetches: last.externalFetches || 0 }) + (last.cpuEstimateMs !== undefined ? " · " + t("admin.runCpu", { ms: last.cpuEstimateMs, r2: last.storageOps || 0 }) : "") : "") + metric(t("admin.plan"), c.plan ? t("admin.plan." + c.plan) : "—", c.cpuBudgetMs ? t("admin.cpuBudget") + ": " + c.cpuBudgetMs + " ms" : "") + metric(t("admin.tasks"), m.taskCount || 0, s.lastFullAt ? t("admin.lastFull", { time: U.relativeTime(s.lastFullAt) }) : "") + "</div>" +
        '<div class="panel-body stack-8">' + (s.lastError ? '<div class="note note-warn">' + esc(t("sync.lastError") + ": " + reasonText(s.lastError.code) + " · " + U.formatDateTime(s.lastError.at) + (s.consecutiveFailures ? " · " + t("admin.failures", { n: s.consecutiveFailures }) : "") + (s.nextRetryAt ? " · " + t("admin.retryAt", { time: U.formatTime(s.nextRetryAt) }) : "")) + "</div>" : "") +
        (s.pendingDrop ? '<div class="note note-warn">' + esc(t("admin.pendingDrop", { count: s.pendingDrop.count, previous: s.pendingDrop.previous })) + "</div>" : "") +
        (d.job ? '<div class="note">' + esc(t("admin.jobRunning", { page: d.job.nextPage })) + "</div>" : "") + '<p class="t-meta">' + esc(t("admin.autoNote")) + "</p></div></section>" +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("admin.verifyTitle")) + "</h3>" + btn("a-retry-v", t("admin.retryFailed"), "refresh") + "</div>" +
        '<div class="metric-grid metric-grid-6">' + metric(t("admin.totalLinks"), v.total || 0) + metric(t("admin.verifiedHttps"), (v.verified || 0) + (v.https_original || 0), t("admin.verifiedSplit", { verified: v.verified || 0, original: v.https_original || 0 }), "is-ok") + metric(t("admin.pendingVerify"), v.pending || 0, "", v.pending ? "is-busy" : "") + metric(t("admin.verifyFailed"), v.failed || 0, "", v.failed ? "is-warn" : "") + metric(t("admin.missingUrl"), v.missing || 0, t("admin.tasksNoLink")) + metric(t("admin.notChecked"), v.not_checked || 0, t("admin.notCheckedFoot")) + "</div>" +
        ((d.verificationFailures || []).length ? '<div class="table-wrap"><table class="mini-table"><thead><tr><th>' + esc(t("col.product")) + "</th><th>" + esc(t("common.market")) + "</th><th>" + esc(t("col.status")) + "</th><th>" + esc(t("admin.reason")) + "</th><th>" + esc(t("health.checked")) + "</th></tr></thead><tbody>" + d.verificationFailures.map(function (f) { return '<tr><td><a class="link" href="' + esc(M.taskHref(f.id, f.market)) + '">' + esc(f.name) + "</a></td><td>" + esc(f.market) + "</td><td>" + esc(f.status) + "</td><td>" + esc(reasonText(f.reason)) + "</td><td>" + esc(f.checked_at ? U.relativeTime(f.checked_at) : "—") + "</td></tr>"; }).join("") + "</tbody></table></div>" : "") + "</section>" +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("admin.configTitle")) + '</h3><a class="btn btn-xs btn-ghost" href="assets.html">' + esc(t("page.assets")) + '</a></div><dl class="field-grid compact"><div><dt>R2 (FLIPHUB_ASSETS)</dt><dd>' + esc(d.r2Configured ? t("common.connected") : t("common.missing")) + "</dd></div><div><dt>Images</dt><dd>" + esc(d.imagesConfigured ? t("common.connected") : t("admin.imagesFallback")) + "</dd></div><div><dt>" + esc(t("admin.fetchBudget")) + "</dt><dd>" + esc(c.tickFetchBudget) + " · " + esc(t("admin.batches", { v: c.verifyBatch, h: c.heroBatch })) + "</dd></div><div><dt>" + esc(t("admin.reconcile")) + "</dt><dd>" + esc(t("admin.everyN", { n: c.fullReconcileMinutes })) + "</dd></div><div><dt>API</dt><dd class=\"t-mono\">" + esc(CFG.apiBase) + '</dd></div><div><dt>ClickUp</dt><dd>' + esc(t("admin.readOnly")) + "</dd></div></dl></section>";
    }
    function renderAssets(d) {
      var h = d.heroes || {}, lib = st.library;
      var rows = lib && lib.assets ? lib.assets.slice().sort(function (a, b) { return String(b.lastUpdated || "").localeCompare(String(a.lastUpdated || "")); }) : [];
      return head(t("page.assets"), d.imagesConfigured ? t("assets.derivativeOn") : t("assets.derivativeOff"), btn("a-export", t("assets.export"), "download")) +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("assets.heroTitle")) + "</h3>" + btn("a-retry-h", t("admin.retryFailed"), "refresh") + "</div>" +
        '<div class="metric-grid metric-grid-6">' + metric(t("hero.available"), h.available || 0, t("assets.split", { d: h.derivative || 0, o: h.fallback || 0 }), "is-ok") + metric(t("hero.pending"), h.pending || 0, "", h.pending ? "is-busy" : "") + metric(t("hero.importing"), h.importing || 0) + metric(t("hero.review"), h.review || 0, "", h.review ? "is-warn" : "") + metric(t("hero.unavailable"), h.unavailable || 0) + metric(t("hero.notApplicable"), h.not_applicable || 0, t("assets.naFoot")) + "</div>" +
        '<div class="panel-body"><p class="t-meta">' + esc(t("assets.autoNote")) + "</p></div>" +
        ((d.heroReviews || []).length ? '<div class="table-wrap"><table class="mini-table"><thead><tr><th>' + esc(t("assets.reviewQueue")) + "</th><th>" + esc(t("common.market")) + "</th><th>" + esc(t("col.status")) + "</th><th></th></tr></thead><tbody>" + d.heroReviews.map(function (r) { return '<tr><td>' + esc(r.name) + "</td><td>" + esc(r.market) + "</td><td>" + esc(r.status) + '</td><td><a class="btn btn-xs btn-primary" href="' + esc(M.taskHref(r.id, r.market)) + '">' + esc(t("assets.review")) + "</a></td></tr>"; }).join("") + "</tbody></table></div>" : "") + "</section>" +
        ((d.heroIssues || []).length ? '<section class="panel"><div class="panel-head"><h3>' + esc(t("assets.issuesTitle")) + '</h3><span class="chip">' + d.heroIssues.length + '</span></div><div class="panel-body"><p class="t-meta">' + esc(t("assets.issuesNote")) + '</p></div><div class="table-wrap"><table class="mini-table"><thead><tr><th>' + esc(t("col.product")) + "</th><th>" + esc(t("common.market")) + "</th><th>" + esc(t("assets.state")) + "</th><th>" + esc(t("admin.reason")) + "</th><th>" + esc(t("assets.sourceCol")) + "</th><th>" + esc(t("assets.attempts")) + "</th><th>" + esc(t("health.checked")) + "</th><th></th></tr></thead><tbody>" +
          d.heroIssues.map(function (r) { return "<tr><td>" + esc(r.name) + "</td><td>" + esc(r.market) + "</td><td>" + esc(t("hero." + r.state)) + "</td><td>" + esc(reasonText(r.reason) || "—") + (r.excluded ? ' <span class="t-meta">· ' + esc(t("assets.excluded", { n: r.excluded })) + "</span>" : "") + "</td><td>" + esc(sourceText(r.markup_source)) + "</td><td>" + esc(String(r.attempts)) + (r.next_attempt_at && r.state === "pending" ? ' <span class="t-meta">· ' + esc(t("assets.nextTry", { time: U.relativeTime(r.next_attempt_at) })) + "</span>" : "") + "</td><td>" + esc(r.checked_at ? U.relativeTime(r.checked_at) : "—") + '</td><td><a class="btn btn-xs" href="' + esc(M.taskHref(r.id, r.market)) + '">' + esc(t("assets.open")) + "</a>" + (r.landing ? ' <a class="btn btn-xs btn-ghost" target="_blank" rel="noopener noreferrer" href="' + esc(r.landing) + '">' + esc(t("product.openWebsite")) + "</a>" : "") + "</td></tr>"; }).join("") + "</tbody></table></div></section>" : "") +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("assets.stored")) + '</h3><span class="chip">' + rows.length + "</span></div>" +
        (rows.length ? '<div class="table-wrap"><table class="mini-table"><thead><tr><th>' + esc(t("col.product")) + "</th><th>" + esc(t("common.market")) + "</th><th>" + esc(t("assets.format")) + "</th><th>" + esc(t("assets.size")) + "</th><th>" + esc(t("assets.thumbnail")) + "</th><th>" + esc(t("assets.method")) + "</th><th>" + esc(t("col.updated")) + "</th></tr></thead><tbody>" + rows.slice(0, 200).map(function (a) { var task = FH.data.getTaskById(a.taskId); return '<tr><td><a class="link" href="' + esc(M.taskHref(a.taskId, a.market)) + '">' + esc(task ? task.name : a.taskId) + "</a></td><td>" + esc(a.market) + "</td><td>" + esc(a.format || "—") + "</td><td>" + esc(a.size ? Math.round(a.size / 1024) + " KB" : "—") + "</td><td>" + esc(a.thumbnailKind === "derivative" ? t("assets.derivative") : t("hero.originalAsThumb")) + "</td><td>" + esc(a.extractionStatus || "") + "</td><td>" + esc(a.lastUpdated ? U.relativeTime(a.lastUpdated) : "—") + "</td></tr>"; }).join("") + "</tbody></table></div>" : '<p class="panel-empty">' + esc(t("assets.none")) + "</p>") + "</section>";
    }
    function render() {
      var title = kind === "assets" ? t("page.assets") : t("page.integration");
      if (st.error && !st.data) { root.innerHTML = head(title) + M.loadError(st.error, "a-reload"); var r = root.querySelector("#a-reload"); if (r) r.onclick = function () { st.error = null; load(); }; return; }
      if (!st.data) { root.innerHTML = head(title) + U.skeletonRows(6); return; }
      root.innerHTML = kind === "assets" ? renderAssets(st.data) : renderIntegration(st.data);
    }
    root.addEventListener("click", function (e) {
      if (e.target.closest("#a-inc")) action("a-inc", function () { return FH.data.admin.sync("incremental"); }, "admin.started");
      else if (e.target.closest("#a-full")) action("a-full", function () { return FH.data.admin.sync("full"); }, "admin.started");
      else if (e.target.closest("#a-queues")) action("a-queues", function () { return FH.data.admin.sync("queues"); }, "admin.started");
      else if (e.target.closest("#a-retry-v")) action("a-retry-v", function () { return FH.data.admin.retry("verification"); }, "admin.retried");
      else if (e.target.closest("#a-retry-h")) action("a-retry-h", function () { return FH.data.admin.retry("hero"); }, "admin.retried");
      else if (e.target.closest("#a-export") && st.library) U.downloadJSON("fliphub-r2-hero-manifest.json", { generatedAt: new Date().toISOString(), imagesConfigured: st.library.imagesConfigured, assets: st.library.assets });
    });
    render();
    if (kind === "assets") ctx.requireData().catch(function () {});
    load();
    st.timer = setInterval(function () { if (document.visibilityState === "visible" && !st.busy) load(); }, 30000);
    return { onShow: load, onLang: render, onData: function (e) { if (e.type === "data" && kind === "assets") render(); }, destroy: function () { clearInterval(st.timer); } };
  }

  Object.assign(FH.pages = FH.pages || {}, {
    team: { title: "page.team", keepAlive: true, mount: mountTeam },
    resources: { title: "page.resources", mount: mountResources },
    settings: { title: "page.settings", mount: mountSettings },
    integration: { title: "page.integration", roles: ["admin"], mount: function (r, c) { return adminPage(r, c, "integration"); } },
    assets: { title: "page.assets", roles: ["admin"], mount: function (r, c) { return adminPage(r, c, "assets"); } }
  });
})(window);
