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
    var knownM = [{ key: "helmi", name: "Helmi" }, { key: "qisaidi", name: "Qi Saidi" }, { key: "zulalif", name: "Zul Alif" }, { key: "akhmal", name: "Akhmal" }];
    var knownT = ["Hasnul", "Iskandar", "Nadeel", "Farah", "Arisya"];
    var selectedKey = (ctx.params && ctx.params.get("person")) || null;

    function buildPeople(tasks) {
      var people = {}, order = [];
      function ensure(key, name, group) {
        if (!people[key]) { people[key] = { key: key, name: name, group: group, tasks: [], role: group === "web" || group === "webKnown" ? "web" : "mkt" }; order.push(key); }
        return people[key];
      }
      knownM.forEach(function (m) { ensure("m:" + m.key, m.name, "knownM"); });
      knownT.forEach(function (n) { ensure("t:" + n.toLowerCase(), n, "knownT"); });
      tasks.forEach(function (task) {
        var pushedM = {};
        (task.marketers || []).forEach(function (m) {
          var k = "m:" + m.key, p = ensure(k, m.name, people[k] ? people[k].group : "knownM");
          if (!pushedM["k:" + k] && p.tasks.indexOf(task) < 0) { p.tasks.push(task); pushedM["k:" + k] = 1; }
        });
        (task.unmapped_assignees || []).forEach(function (a) {
          var key = "u:" + (a.id || String(a.name).toLowerCase()), p = ensure(key, a.name || "Assignee", "other");
          if (p.group === "other" || p.group === undefined) p.group = "other";
          if (p.tasks.indexOf(task) < 0) p.tasks.push(task);
        });
        (task.website_assignees || []).forEach(function (u) {
          var first = String(u.name || u.username || "").split(/\s+/)[0].toLowerCase();
          var inKnown = knownT.indexOf(first.charAt(0).toUpperCase() + first.slice(1)) >= 0;
          var key = inKnown ? ("t:" + first) : ("w:" + (u.id || u.username || first));
          var p = ensure(key, u.name || u.username || first, inKnown ? "knownT" : "otherWeb");
          if (!p.assigneeId && (u.id || u.username)) p.assigneeId = u.id || u.username;
          if (inKnown) p.role = "web";
          if (inKnown && p.tasks.indexOf(task) < 0) p.tasks.push(task);
          else if (!inKnown && p.tasks.indexOf(task) < 0) p.tasks.push(task);
        });
      });
      return order.map(function (k) { return people[k]; });
    }
    function groupLabel(g) { return g === "knownM" ? t("team.currentM") : g === "knownT" ? t("team.currentT") : t("team.otherD"); }
    function statsFor(list) {
      var E = FH.eligibility, s = { total: list.length, active: 0, ready: 0, paused: 0, archived: 0 };
      list.forEach(function (t2) { var st = E.classify(t2.status); if (t2.statusKey === "RUNNING") s.active += 1; if (t2.statusKey === "READY") s.ready += 1; if (st === "paused") s.paused += 1; if (st === "archived") s.archived += 1; });
      return s;
    }
    function personCard(p) {
      var s = statsFor(p.tasks), thumbs = p.tasks.filter(function (t2) { return FH.eligibility.isBuilt(t2); }).slice(0, 4);
      var thumbHtml = thumbs.map(function (t2) { return P.heroThumbHtml(t2, FH.eligibility.bestHeroMarket(t2, "MY").m); }).join("");
      return '<button type="button" class="person-card t-card' + (selectedKey === p.key ? " is-active" : "") + '" data-person="' + esc(p.key) + '" data-group="' + esc(p.group) + '">' +
        '<span class="avatar">' + esc(U.initials(p.name)) + '</span><span class="min-w-0 t-card-b"><strong class="truncate">' + esc(p.name) + '</strong><span class="t-meta">' + esc(groupLabel(p.group)) + '</span><span class="t-meta">' + s.total + " " + esc(t("col.tasks")) + " · " + s.active + " RUNNING</span></span>" +
        (thumbHtml ? '<span class="thumb-row">' + thumbHtml + "</span>" : "") + "</button>";
    }
    function portfolioHtml(p) {
      var s = statsFor(p.tasks), E = FH.eligibility;
      var link = p.role === "mkt" && p.group !== "other" && p.key.indexOf("m:") === 0 ? "websites.html?marketer=" + encodeURIComponent(p.key.slice(2)) : (p.key.indexOf("u:") === 0 ? "websites.html?marketer=" + encodeURIComponent(p.key) : "websites.html?assignee=" + encodeURIComponent(p.key.slice(2)));
      if (p.assigneeId) link = "websites.html?assignee=" + encodeURIComponent(p.assigneeId);
      var sorted = FH.directory.sortTasks(p.tasks.slice(), "updated");
      var show = sorted.slice(0, 12);
      return '<section class="panel t-port" id="t-port"><div class="panel-head"><div class="row-sm"><span class="avatar">' + esc(U.initials(p.name)) + '</span><div><h3>' + esc(p.name) + '</h3><span class="t-meta">' + esc(groupLabel(p.group)) + '</span></div></div><div class="row-xs"><a class="btn btn-sm btn-primary" href="' + esc(link) + '">' + esc(t("page.websites")) + '</a><button type="button" class="btn btn-sm btn-ghost" id="t-port-close">' + esc(t("common.close")) + "</button></div></div>" +
        '<div class="panel-body stack-12"><div class="t-stats">' +
          [[s.total, t("col.tasks")], [s.active, "RUNNING"], [s.ready, t("filter.activeReady") || "READY"], [s.paused, "PAUSE"], [s.archived, t("ph.archived")]].map(function (x) { return '<div class="t-stat"><strong>' + x[0] + '</strong><span class="t-meta">' + esc(x[1]) + "</span></div>"; }).join("") +
        '</div><div class="t-pgrid">' +
          (show.length ? show.map(function (t2) {
            var bm = E.bestHeroMarket(t2, "MY").m;
            var cu = U.safeUrl(t2.clickup_url || "");
            return '<article class="t-pitem" data-id="' + esc(t2.id) + '"><a href="' + esc(M.taskHref(t2.id, bm)) + '" class="t-pmedia">' + P.heroHtml(t2, bm, {}) + '</a><div class="t-pb"><a class="t-pname truncate" href="' + esc(M.taskHref(t2.id, bm)) + '">' + esc(t2.name) + '</a><div class="row-xs row-wrap">' + U.statusPill(t2.status, t2.status_color) + (cu ? '<a class="t-meta link" href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer">ClickUp ↗</a>' : "") + "</div></div></article>";
          }).join("") : '<p class="t-meta">' + esc(t("common.noData")) + "</p>") +
        "</div></div></section>";
    }
    function render() {
      var tasks = FH.data.getTasks();
      var people = buildPeople(tasks);
      var mList = people.filter(function (p) { return p.role === "mkt"; }), wList = people.filter(function (p) { return p.role === "web"; });
      var sel = selectedKey ? people.filter(function (p) { return p.key === selectedKey; })[0] : null;
      root.innerHTML = head(t("page.team"), t("team.sub", { n: tasks.length })) +
        '<p class="page-sub">' + esc(t("team2.note")) + "</p>" +
        (sel ? portfolioHtml(sel) : "") +
        '<div class="stack-16">' +
          '<section class="panel"><div class="panel-head"><h3>' + esc(t("team.marketers")) + '</h3><span class="t-meta">' + esc(t("team2.knownMSub")) + "</span></div><div class=\"panel-body\"><div class=\"t-grid\">" + mList.map(personCard).join("") + "</div></div></section>" +
          '<section class="panel"><div class="panel-head"><h3>' + esc(t("team.websiteTeam")) + '</h3><span class="t-meta">' + esc(t("team2.knownTSub")) + "</span></div><div class=\"panel-body\"><div class=\"t-grid\">" + wList.map(personCard).join("") + "</div></div></section>" +
        "</div>" + (ctx.user.role === "admin" ? '<div id="team-map"></div>' : "");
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

    root.addEventListener("click", function (e) {
      if (e.target.closest("#t-port-close")) { selectedKey = null; render(); return; }
      var b = e.target.closest("[data-person]");
      if (b) { selectedKey = b.getAttribute("data-person"); render(); var pEl = root.querySelector("#t-port"); if (pEl) pEl.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
    });
    waitData(root, ctx, t("page.team"), render);
    return { onData: function (e) { if (e.type === "data" && FH.data.getState().loaded) render(); }, onShow: function (p, i) { if (i && i.dataDirty) render(); }, onLang: function () { if (FH.data.getState().loaded) render(); } };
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
  function alStateBadge(it) {
    var map = { available: ["is-ok", t("al.available")], missing: ["is-warn", t("al.missing")], recovering: ["is-busy", t("al.recovering")], failed: ["is-fail", t("al.failed")], review: ["is-review", t("al.review")], not_applicable: ["is-muted", t("al.notApplicableCat")] };
    var x = map[it.category] || map.not_applicable;
    return '<span class="health ' + x[0] + '">' + esc(x[1]) + "</span>";
  }
  function adminPage(root, ctx, kind) {
    var st = { data: null, error: null, busy: "", library: null, timer: null, al: { q: "", domain: "", market: "", marketer: "", cat: "", health: "", shown: 40 } };

    function load() {
      return Promise.all([FH.data.admin.overview(), kind === "assets" ? FH.data.admin.assetLibrary() : Promise.resolve(null)]).then(function (r) {
        st.data = r[0]; st.library = r[1]; st.error = null;
      }).catch(function (e) { st.error = e; }).then(function () { render(); });
    }
    function action(name, fn, okKey) {
      st.busy = name; render();
      fn().then(function (res) { U.toast(okKey ? t(okKey, { n: res && res.reset !== undefined ? res.reset : "" }) : t("common.saved"), "ok"); setTimeout(load, 2500); setTimeout(function () { FH.data.checkVersion(); }, 4000); })
        .catch(function (err) { U.toast(err.code === "REFRESH_COOLDOWN" ? t("admin.cooldown") : U.errText(err), "error"); })
        .finally(function () { st.busy = ""; render(); });
    }
    function btn(id, label, iconName, primary) { return '<button type="button" class="btn btn-sm ' + (primary ? "btn-primary" : "btn-secondary") + '" id="' + id + '"' + (st.busy ? " disabled" : "") + '>' + U.icon(iconName || "refresh", "icon-sm") + "<span>" + esc(label) + "</span></button>"; }

    function renderIntegration(d) {
      var s = d.sync || {}, m = d.meta || {}, v = d.verification || {}, snap = d.snapshot || {};
      return head(t("page.integration"), stateLabel(m.state), "") +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("admin.syncTitle")) + '</h3><div class="row-xs row-wrap">' + btn("a-inc", t("admin.refreshNow"), "refresh", true) + btn("a-full", t("admin.fullReconcile"), "sync") + btn("a-queues", t("admin.queuesOnly") || "Process queues", "play") + "</div></div>" +
        '<div class="metric-grid">' + metric(t("sync.lastSuccess"), m.syncedAt ? U.relativeTime(m.syncedAt) : "—", m.syncedAt ? U.formatDateTime(m.syncedAt) : "", m.state === "ok" ? "is-ok" : "is-warn") + metric(t("admin.totalLinks"), v.total || 0, (snap.tasks || 0) + " tasks", "") + metric(t("dash.heroes"), (d.heroes && d.heroes.available) || 0, t("dash.heroesFoot"), "is-ok") + metric(t("col.status"), m.state || "—", m.consecutiveFailures ? (m.consecutiveFailures + " failures") : "", "") + "</div>" +
        '<div class="panel-body stack-8">' + (s.lastError ? '<div class="note note-warn">' + esc(t("sync.lastError") + ": " + reasonText(s.lastError.code) + " · " + U.formatDateTime(s.lastError.at)) + "</div>" : "") +
        (s.pendingDrop ? '<div class="note note-warn">' + esc(t("admin.pendingDrop", { count: s.pendingDrop.count, previous: s.pendingDrop.previous })) + "</div>" : "") +
        (d.job ? '<div class="note">' + esc(t("admin.jobRunning", { page: d.job.nextPage })) + "</div>" : "") +
        '<p class="t-meta">' + esc(t("admin.autoNote")) + "</p></div></section>" +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("admin.verifyTitle")) + "</h3>" + btn("a-retry-v", t("admin.retryFailed"), "refresh") + "</div>" +
        '<div class="metric-grid metric-grid-6">' + metric(t("admin.totalLinks"), v.total || 0, "", "") + metric(t("admin.verifiedHttps"), v.verified || 0, "", "is-ok") + metric(t("hero.pending"), v.pending || 0, "", "") + metric(t("admin.notChecked"), v.not_checked || 0, "", "") + metric(t("admin.verifyFailed"), v.failed || 0, "", (v.failed ? "is-warn" : "")) + "</div>" +
        ((d.verificationFailures || []).length ? '<div class="table-wrap"><table class="mini-table"><thead><tr><th>' + esc(t("col.product")) + '</th><th>' + esc(t("common.market")) + '</th><th>' + esc(t("col.status")) + '</th><th>' + esc(t("links.health")) + '</th><th>' + esc(t("admin.cause")) + '</th></tr></thead><tbody>' + d.verificationFailures.slice(0, 25).map(function (r) { return "<tr><td>" + esc(r.name) + "</td><td>" + esc(r.market) + "</td><td>" + esc(r.status) + "</td><td>" + esc(r.reason || r.state) + (r.http_status ? " (" + r.http_status + ")" : "") + "</td><td>" + esc(r.next_attempt_at ? U.formatDateTime(r.next_attempt_at) : "") + "</td></tr>"; }).join("") + "</tbody></table></div>" : "") + "</section>";
    }

    function alFiltered() {
      var lib = st.library || { items: [] }, f = st.al;
      return (lib.items || []).filter(function (it) {
        if (f.cat === "not_applicable") { if (it.category !== "not_applicable") return false; }
        else if (f.cat && it.category !== f.cat) return false;
        if (f.market && it.market !== f.market) return false;
        if (f.domain && !(it.websiteUrl || "").toLowerCase().includes(f.domain.toLowerCase())) return false;
        if (f.marketer && (it.marketers || []).indexOf(f.marketer) < 0) return false;
        if (f.health && it.health !== f.health) return false;
        if (f.q) { var q = f.q.toLowerCase(); if ((it.name + " " + it.websiteUrl + " " + (it.reason || "") + " " + (it.r2Key || "")).toLowerCase().indexOf(q) < 0) return false; }
        return true;
      });
    }
    function alTableHtml() {
      var list = alFiltered(), slice = list.slice(0, st.al.shown);
      if (!list.length) return '<div class="panel"><div class="empty"><h3>' + esc(t("directory.empty")) + "</h3><p>" + esc(t("al.emptyCopy")) + '</p></div></div>';
      return '<div class="panel"><div class="panel-body row-xs row-wrap al-count"><span class="t-meta">' + list.length + ' records</span></div>' +
        '<div class="table-wrap"><table class="dir-table al-table"><thead><tr><th>' + esc(t("col.product")) + '</th><th>' + esc(t("common.market")) + '</th><th>' + esc(t("al.stateFilter")) + '</th><th>' + esc(t("al.webHealth")) + '</th><th>' + esc(t("al.sourceImg")) + ' / ' + esc(t("al.storedImg")) + '</th><th>' + esc(t("al.lastImport")) + '</th><th>' + esc(t("al.failureReason")) + ' / ' + esc(t("al.nextRetry")) + '</th><th>' + esc(t("common.actions")) + '</th></tr></thead><tbody>' +
        slice.map(function (it) {
          var key = it.taskId + "|" + it.market;
          var thumb = it.hasSavedImage && it.thumbUrl ? '<img class="al-thumb" src="' + esc(it.thumbUrl) + '" alt="" loading="lazy" data-hero-img>' : '<span class="al-mini-ph is-' + esc(it.category) + '">' + esc(it.market) + "</span>";
          var srcLink = it.sourceUrl ? '<a class="link t-meta block truncate al-url" href="' + esc(it.sourceUrl) + '" target="_blank" rel="noopener noreferrer" title="' + esc(it.sourceUrl) + '">' + esc(it.sourceUrl.replace(/^https?:\/\//, "")) + "</a>" : '<span class="t-meta">—</span>';
          var stLink = it.hasSavedImage ? '<div class="row-xs"><a class="btn btn-xs btn-ghost" href="' + esc(it.storedHeroUrl) + '" target="_blank" rel="noopener noreferrer">Open</a><a class="btn btn-xs btn-ghost" href="' + esc(it.storedHeroUrl + (it.storedHeroUrl.indexOf("?") >= 0 ? "&" : "?") + "download=1") + '" download="' + esc("hero-" + it.taskId + "-" + it.market) + '">↓</a></div>' : "";
          var dims = it.width && it.height ? it.width + "×" + it.height : (it.format ? it.format.toUpperCase() : "");
          return '<tr data-al-row="' + esc(key) + '"><td class="c-product"><div class="product-cell">' + thumb + '<span class="min-w-0"><a class="product-name link" href="' + esc(M.taskHref(it.taskId, it.market)) + '">' + esc(it.name) + '</a><span class="product-sub t-mono truncate" title="' + esc(it.websiteUrl || "") + '">' + esc(it.websiteUrl || "—") + '</span><span class="product-sub t-meta">' + esc(U.statusPill ? it.status : it.status) + "</span></span></div></td>" +
            "<td><strong>" + esc(it.market) + "</strong></td>" +
            '<td>' + alStateBadge(it) + (it.altMarketAvailable ? '<span class="t-meta block" title="' + esc(t("hero.altMarketTip")) + '">' + esc(t("al.altThumbShort")) + "</span>" : "") + "</td>" +
            '<td><span class="t-meta">' + esc(it.health) + "</span></td>" +
            '<td class="al-src">' + srcLink + (dims ? '<span class="t-meta block">' + esc(dims + (it.r2Key ? " · R2" : "")) + "</span>" : "") + stLink + "</td>" +
            '<td class="c-date t-meta">' + esc(it.lastImport ? U.formatDateTime(it.lastImport) : "—") + "</td>" +
            '<td class="t-meta al-rsn"><span title="' + esc(it.reason || "") + '">' + esc(reasonText(it.reason) || "—") + '</span><span class="block">' + esc(t("al.nextRetry") + ": ") + esc(it.nextAttemptAt ? U.formatDateTime(it.nextAttemptAt) : "—") + "</span></td>" +
            '<td><div class="row-xs row-wrap">' +
              (it.eligibleStatus && it.websiteUrl ? '<button type="button" class="btn btn-xs btn-secondary" data-al-retry="' + esc(key) + '">' + esc(t("al.retryThis")) + '</button><button type="button" class="btn btn-xs btn-primary" data-al-cand="' + esc(key) + '">' + esc(t("al.findCandidates")) + "</button>" : "") +
            "</div></td></tr>";
        }).join("") + "</tbody></table></div>" +
        (list.length > st.al.shown ? '<div class="panel-body"><button type="button" class="btn btn-sm btn-secondary" data-al-more>' + esc(t("gallery.showMore", { shown: slice.length, total: list.length })) + "</button></div>" : "") + "</div>";
    }
    function renderAssets(d) {
      var lib = st.library || { stats: null, items: [] }, s = lib.stats || {};
      var domains = [], marketers = [];
      (lib.items || []).forEach(function (it) { if (it.websiteUrl) { try { var h = new URL(it.websiteUrl).hostname.replace(/^www\./, ""); if (domains.indexOf(h) < 0) domains.push(h); } catch (e) {} } (it.marketers || []).forEach(function (m) { if (marketers.indexOf(m) < 0) marketers.push(m); }); });
      domains.sort(); marketers.sort();
      var cats = [["", t("al.catAll")], ["available", t("al.availableCat")], ["missing", t("al.missingCat")], ["recovering", t("al.retryScheduled")], ["failed", t("al.failed")], ["review", t("al.review")], ["not_applicable", t("al.notApplicableCat")]];
      return head(t("page.assets"), t("assets.autoNote"), btn("a-export", t("assets.export"), "download")) +
        '<section class="panel al-summary"><div class="panel-head"><h3>' + esc(t("al.coverage")) + '</h3><strong class="al-cov-pct">' + (s.coverage || 0) + '%</strong></div>' +
          '<div class="al-bar-wrap"><div class="al-bar" role="progressbar" aria-valuenow="' + (s.coverage || 0) + '" aria-valuemin="0" aria-valuemax="100" style="width:' + Math.max(0, Math.min(100, s.coverage || 0)) + '%"></div></div>' +
          '<p class="t-meta al-cov-foot">' + esc(t("al.denominatorNote")) + (s.lastBackgroundAssetAt ? " · " + esc(t("assets.lastBg") + " ") + esc(U.formatDateTime(s.lastBackgroundAssetAt)) : "") + "</p>" +
          '<div class="metric-grid metric-grid-6 al-stats">' +
            metric(t("al.eligible"), s.eligibleProducts || 0, "", "") + metric(t("al.eligibleAssets"), s.eligibleMarketAssets || 0, "", "") + metric(t("al.available"), s.available || 0, "", "is-ok") +
            metric(t("al.recovering") + " / " + t("al.missing"), (s.missing || 0) + (s.recovering || 0), "", "is-warn") + metric(t("al.failed"), s.failed || 0, "", "is-warn") + metric(t("al.review"), s.review || 0, "", "is-review") +
          "</div></section>" +
        '<div class="al-tabs" role="group" aria-label="' + esc(t("al.stateFilter")) + '">' + cats.map(function (c) { return '<button type="button" class="btn btn-sm ' + (st.al.cat === c[0] ? "btn-primary" : "btn-secondary") + '" data-al-tab="' + c[0] + '">' + esc(c[1]) + "</button>"; }).join("") + "</div>" +
        '<div class="filterbar al-filterbar"><label class="search"><input type="search" id="al-q" value="' + esc(st.al.q) + '" placeholder="' + esc(t("al.searchPh")) + '" aria-label="' + esc(t("filter.search")) + '"></label>' +
          '<select class="select" id="al-domain" aria-label="' + esc(t("filter.domain")) + '"><option value="">' + esc(t("al.allDomains")) + "</option>" + domains.map(function (x) { return '<option value="' + esc(x) + '"' + (st.al.domain === x ? " selected" : "") + ">" + esc(x) + "</option>"; }).join("") + "</select>" +
          '<select class="select" id="al-market" aria-label="' + esc(t("common.market")) + '"><option value="">' + esc(t("filter.allMarkets")) + "</option>" + ["MY", "SG"].map(function (m) { return '<option value="' + m + '"' + (st.al.market === m ? " selected" : "") + ">" + m + "</option>"; }).join("") + "</select>" +
          '<select class="select" id="al-marketer" aria-label="' + esc(t("col.marketer")) + '"><option value="">' + esc(t("al.allMarketers")) + "</option>" + marketers.map(function (m) { return '<option value="' + esc(m) + '"' + (st.al.marketer === m ? " selected" : "") + ">" + esc(m) + "</option>"; }).join("") + "</select>" +
          '<select class="select" id="al-health" aria-label="' + esc(t("filter.health")) + '"><option value="">' + esc(t("filter.anyHealth")) + "</option>" + ["verified", "pending", "failed", "not_checked"].map(function (h) { return '<option value="' + h + '"' + (st.al.health === h ? " selected" : "") + ">" + h + "</option>"; }).join("") + "</select>" +
        "</div>" +
        '<div id="al-table">' + alTableHtml() + "</div>" +
        '<div id="al-modal"></div>';
    }
    function refreshAlTable() {
      var el = root.querySelector("#al-table"); if (el && st.library) el.innerHTML = alTableHtml();
    }
    function openCandidates(key) {
      var parts = key.split("|"), taskId = parts[0], market = parts[1], box = root.querySelector("#al-modal");
      if (!box) return;
      box.innerHTML = '<div class="modal-backdrop al-cand-modal" data-al-close="1"><div class="modal al-cand-box" role="dialog" aria-modal="true" aria-label="' + esc(t("hero.adminTitle")) + '"><div class="panel-head"><h3>' + esc(t("hero.adminTitle")) + " — " + esc(market) + '</h3><button type="button" class="btn btn-sm btn-ghost" data-al-close="1">' + esc(t("common.close")) + '</button></div><div class="panel-body" id="al-cand-body">' + U.skeletonRows(3) + "</div></div></div>";
      FH.data.admin.heroCandidates(taskId, market).then(function (res) {
        var bodyEl = root.querySelector("#al-cand-body"); if (!bodyEl) return;
        var cands = (res && res.candidates) || [];
        var html = (cands.length ? '<div class="cand-grid">' + cands.map(function (c, i) { return '<figure class="cand"><img src="' + esc(c.url) + '" alt="" loading="lazy" referrerpolicy="no-referrer"><figcaption class="t-meta">' + esc((c.label || ("Candidate " + (i + 1))) + " · score " + c.score) + '</figcaption><button type="button" class="btn btn-sm btn-primary" data-al-use="' + esc(taskId) + "|" + market + "|" + i + '">' + esc(t("hero.useImage")) + "</button></figure>"; }).join("") + "</div>" : '<p class="t-meta">' + esc(res.note || t("hero.noCandidates")) + "</p>") +
          '<div class="al-upload-box"><h4>' + esc(t("al.uploadLabel")) + '</h4><p class="t-meta">' + esc(t("al.uploadHint")) + '</p><label class="btn btn-secondary btn-sm">Choose image file<input type="file" accept="image/png,image/jpeg,image/webp,image/avif" data-al-file="' + esc(taskId) + "|" + market + '" style="display:none"></label></div>';
        bodyEl.innerHTML = html;
        box._cands = cands;
      }).catch(function (err) { var b2 = root.querySelector("#al-cand-body"); if (b2) b2.innerHTML = '<p class="t-meta">' + esc(U.errText(err)) + "</p>"; });
    }

    root.addEventListener("change", function (e) {
      var el = e.target;
      if (!el) return;
      var map = { "#al-domain": "domain", "#al-market": "market", "#al-marketer": "marketer", "#al-health": "health" };
      for (var sel in map) if (el.matches(sel)) { st.al[map[sel]] = el.value; st.al.shown = 40; refreshAlTable(); return; }
      if (el.hasAttribute("data-al-file")) {
        var parts = el.getAttribute("data-al-file").split("|"), file = el.files && el.files[0];
        if (!file || !file.size) return;
        U.toast(t("common.working"), "info");
        FH.data.admin.uploadHero(parts[0], parts[1], file).then(function () { U.toast(t("al.uploaded"), "ok"); closeModal(); load(); }).catch(function (err) { U.toast(U.errText(err), "error"); });
      }
    });
    var qDeb = U.debounce(function (val) { st.al.q = val; st.al.shown = 40; refreshAlTable(); }, 180);
    root.addEventListener("input", function (e) { if (e.target && e.target.id === "al-q") qDeb(e.target.value); });
    root.addEventListener("click", function (e) {
      var b;
      if (e.target.closest("#a-inc")) action("a-inc", function () { return FH.data.admin.sync("incremental"); }, "admin.started");
      else if (e.target.closest("#a-full")) action("a-full", function () { return FH.data.admin.sync("full"); }, "admin.started");
      else if (e.target.closest("#a-queues")) action("a-queues", function () { return FH.data.admin.sync("queues"); }, "admin.started");
      else if (e.target.closest("#a-retry-v")) action("a-retry-v", function () { return FH.data.admin.retry("verification"); }, "admin.retried");
      else if (e.target.closest("#a-retry-h")) action("a-retry-h", function () { return FH.data.admin.retry("hero"); }, "admin.retried");
      else if (e.target.closest("#a-export") && st.library) U.downloadJSON("fliphub-r2-hero-manifest.json", { generatedAt: new Date().toISOString(), imagesConfigured: st.library.imagesConfigured, stats: st.library.stats || null, assets: st.library.assets || [] });
      if ((b = e.target.closest("[data-al-tab]"))) { st.al.cat = b.getAttribute("data-al-tab"); st.al.shown = 40; render(); return; }
      if (e.target.closest("[data-al-more]")) { st.al.shown += 40; refreshAlTable(); return; }
      if ((b = e.target.closest("[data-al-retry]"))) {
        var kp = b.getAttribute("data-al-retry").split("|"); b.disabled = true;
        FH.data.admin.retryHeroOne(kp[0], kp[1]).then(function () { U.toast(t("admin.started"), "ok"); setTimeout(load, 3000); setTimeout(load, 9000); }).catch(function (err) { b.disabled = false; U.toast(U.errText(err), "error"); });
        return;
      }
      if ((b = e.target.closest("[data-al-cand]"))) { openCandidates(b.getAttribute("data-al-cand")); return; }
      if ((b = e.target.closest("[data-al-use]"))) {
        var up = b.getAttribute("data-al-use").split("|"), box = root.querySelector("#al-modal"), cands = box && box._cands || [], c = cands[Number(up[2])];
        if (!c) return;
        b.disabled = true;
        FH.data.admin.cacheHero(up[0], up[1], c.url).then(function () { U.toast(t("hero.saved"), "ok"); closeModal(); load(); setTimeout(function () { FH.data.checkVersion(); }, 1000); }).catch(function (err) { b.disabled = false; U.toast(U.errText(err), "error"); });
        return;
      }
      if (e.target.closest("[data-al-close]") && (e.target.classList.contains("modal-backdrop") || e.target.hasAttribute("data-al-close"))) closeModal();
    });
    function render() {
      var title = kind === "assets" ? t("page.assets") : t("page.integration");
      if (st.error && !st.data) {
        root.innerHTML = head(title) + M.loadError(st.error, "a-reload");
        var r = root.querySelector("#a-reload"); if (r) r.onclick = function () { st.error = null; load(); };
        return;
      }
      if (!st.data) { root.innerHTML = head(title) + U.skeletonRows(6); return; }
      // Keep an open candidate dialog alive across the 30-second refresh.
      var openModal = root.querySelector("#al-modal") && root.querySelector("#al-modal").innerHTML ? root.querySelector("#al-modal") : null;
      var savedModal = openModal ? { html: openModal.innerHTML, cands: openModal._cands } : null;
      root.innerHTML = kind === "assets" ? renderAssets(st.data) : renderIntegration(st.data);
      if (savedModal) { var m2 = root.querySelector("#al-modal"); if (m2) { m2.innerHTML = savedModal.html; m2._cands = savedModal.cands; } }
    }
    function closeModal() { var m = root.querySelector("#al-modal"); if (m) { m.innerHTML = ""; m._cands = null; } }

    render();
    if (kind === "assets") ctx.requireData().catch(function () {});
    load();
    st.timer = setInterval(function () { if (document.visibilityState === "visible" && !st.busy && !root.querySelector(".al-cand-modal")) load(); }, 30000);
    return { onShow: function () { if (!root.querySelector(".al-cand-modal")) load(); }, onLang: render, onData: function (e) { if (e.type === "data" && kind === "assets" && st.library) refreshAlTable(); }, destroy: function () { clearInterval(st.timer); qDeb.cancel(); } };
  }

  Object.assign(FH.pages = FH.pages || {}, {
    team: { title: "page.team", keepAlive: true, mount: mountTeam },
    resources: { title: "page.resources", mount: mountResources },
    settings: { title: "page.settings", mount: mountSettings },
    integration: { title: "page.integration", roles: ["admin"], mount: function (r, c) { return adminPage(r, c, "integration"); } },
    assets: { title: "page.assets", roles: ["admin"], mount: function (r, c) { return adminPage(r, c, "assets"); } }
  });
})(window);
