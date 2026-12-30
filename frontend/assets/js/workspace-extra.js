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
    var peopleState = { aliases: {}, loaded: false, busy: false };
    var KNOWN_M = [{ key: "helmi", name: "Helmi" }, { key: "qisaidi", name: "Qi Saidi" }, { key: "zulalif", name: "Zul Alif" }, { key: "akhmal", name: "Akhmal" }];
    var KNOWN_T = ["Hasnul", "Iskandar", "Nadeel", "Farah", "Arisya"];
    var selectedKey = (ctx.params && ctx.params.get("person")) || null;
    var isAdmin = Boolean(ctx.user && ctx.user.role === "admin");
    function lc(s) { return String(s || "").trim().toLowerCase(); }
    /* Website Production identity: exact known name (full name or first name), or an administrator-confirmed alias by ClickUp user ID. */
    function knownTeamName(name, id) {
      var al = id ? peopleState.aliases[String(id)] : null;
      if (al && al.group === "website_team" && al.alias) { var hit = KNOWN_T.filter(function (k) { return lc(k) === lc(al.alias); })[0]; if (hit) return hit; }
      var full = lc(name), first = full.split(/\s+/)[0];
      return KNOWN_T.filter(function (k) { return lc(k) === full || lc(k) === first; })[0] || null;
    }
    function build(tasks) {
      var people = {}, order = [];
      function ensure(key, base) { if (!people[key]) { people[key] = Object.assign({ key: key, tasks: [], ids: [], native: 0 }, base); order.push(key); } return people[key]; }
      KNOWN_M.forEach(function (m) { ensure("m:" + m.key, { name: m.name, section: "mkt", label: "team.currentM" }); });
      KNOWN_T.forEach(function (n) { ensure("t:" + lc(n), { name: n, section: "web", label: "team.currentT" }); });
      tasks.forEach(function (task) {
        // Marketers = native ClickUp assignees mapped to marketer keys.
        (task.marketers || []).forEach(function (m) { var pm = ensure("m:" + m.key, { name: m.name, section: "mkt", label: "team.currentM" }); if (pm.tasks.indexOf(task) < 0) pm.tasks.push(task); });
        // Website Production = the Website Assignee custom field.
        (task.website_assignees || []).forEach(function (u) {
          var nm = u.name || u.username || "", known = knownTeamName(nm, u.id);
          var pw = ensure(known ? "t:" + lc(known) : "w:" + (u.id || lc(nm)), known ? { name: known, section: "web", label: "team.currentT" } : { name: nm || "—", section: "other", label: "team.otherWeb" });
          if (u.id && pw.ids.indexOf(String(u.id)) < 0) pw.ids.push(String(u.id));
          if (nm && lc(nm) !== lc(pw.name)) pw.fullName = nm;
          if (pw.tasks.indexOf(task) < 0) pw.tasks.push(task);
        });
        // Other native assignees: never shown as marketers; a confirmed Website Team alias is counted on that person instead.
        (task.unmapped_assignees || []).forEach(function (x) {
          var al = x.id ? peopleState.aliases[String(x.id)] : null;
          var kn = al && al.group === "website_team" ? knownTeamName(x.name, x.id) : null;
          if (kn) { ensure("t:" + lc(kn), { name: kn, section: "web", label: "team.currentT" }).native += 1; return; }
          var po = ensure("u:" + (x.id || lc(x.name)), { name: x.name || "—", section: "other", label: "team.otherNative" });
          if (x.id && po.ids.indexOf(String(x.id)) < 0) po.ids.push(String(x.id));
          if (po.tasks.indexOf(task) < 0) po.tasks.push(task);
        });
      });
      return order.map(function (k) { return people[k]; });
    }
    function stats(list) {
      var E = FH.eligibility, s = { tasks: list.length, built: 0, running: 0, ready: 0, paused: 0, archived: 0, my: 0, sg: 0, links: 0, unique: 0 }, urls = {};
      list.forEach(function (t2) {
        var c = E.classify(t2.status);
        if (c !== "archived" && c !== "unbuilt") s.built += 1;
        if (t2.statusKey === "RUNNING") s.running += 1;
        if (t2.statusKey === "READY") s.ready += 1;
        if (c === "paused") s.paused += 1;
        if (c === "archived") s.archived += 1;
        ["MY", "SG"].forEach(function (m) { var mk = t2.markets[m]; if (mk && mk.available && mk.url) { s[m.toLowerCase()] += 1; s.links += 1; urls[E.normalizeUrl(mk.url)] = 1; } });
      });
      s.unique = Object.keys(urls).length;
      return s;
    }
    function card(pp) {
      var s = stats(pp.tasks);
      var thumbs = pp.tasks.filter(function (t2) { return FH.eligibility.isBuilt(t2); }).slice(0, 4).map(function (t2) { return P.heroThumbHtml(t2, FH.eligibility.bestHeroMarket(t2, "MY").m); }).join("");
      return '<button type="button" class="person-card t-card' + (selectedKey === pp.key ? " is-active" : "") + '" data-person="' + esc(pp.key) + '">' +
        '<span class="avatar">' + esc(U.initials(pp.name)) + '</span><span class="min-w-0 t-card-b"><strong class="t-name">' + esc(pp.name) + "</strong>" + (pp.fullName ? '<span class="t-meta t-full">' + esc(pp.fullName) + "</span>" : "") +
        '<span class="t-meta">' + esc(t(pp.label || "team.otherD")) + '</span><span class="t-meta">' + esc(t("team3.cardLine", { tasks: s.tasks, built: s.built, running: s.running })) + "</span></span>" +
        (thumbs ? '<span class="thumb-row">' + thumbs + "</span>" : "") + "</button>";
    }
    function mapControls(pp) {
      if (!isAdmin || pp.section !== "other" || !pp.ids.length) return "";
      var sug = FH.eligibility.suggestIdentity(pp.fullName || pp.name, KNOWN_T);
      return '<div class="t-map">' + (sug ? '<span class="chip">' + esc(t("team3.suggest", { name: sug })) + "</span>" : "") +
        '<select class="select select-sm" data-map-sel="' + esc(pp.ids[0]) + '" aria-label="' + esc(t("team3.mapTo")) + '"><option value="">' + esc(t("team3.mapTo")) + "</option>" + KNOWN_T.map(function (k) { return '<option value="' + esc(k) + '"' + (sug === k ? " selected" : "") + ">" + esc(k) + "</option>"; }).join("") + "</select>" +
        '<button type="button" class="btn btn-xs btn-primary" data-map-confirm="' + esc(pp.ids[0]) + '">' + esc(t("team3.confirm")) + "</button></div>";
    }
    function portfolio(pp) {
      var s = stats(pp.tasks), E = FH.eligibility;
      var link = pp.key.indexOf("m:") === 0 ? "websites.html?marketer=" + encodeURIComponent(pp.key.slice(2)) : pp.key.indexOf("u:") === 0 ? "websites.html?marketer=" + encodeURIComponent(pp.key) : pp.ids.length ? "websites.html?assignee=" + encodeURIComponent(pp.ids[0]) : "websites.html";
      var list = FH.directory.sortTasks(pp.tasks.slice(), "updated").slice(0, 12);
      return '<section class="panel t-port" id="t-port"><div class="panel-head"><div class="row-sm"><span class="avatar">' + esc(U.initials(pp.name)) + "</span><div><h3>" + esc(pp.name) + '</h3><span class="t-meta">' + esc(t(pp.label || "team.otherD")) + (pp.native ? " · " + esc(t("team3.nativeToo", { n: pp.native })) : "") + '</span></div></div><div class="row-xs"><a class="btn btn-sm btn-primary" href="' + esc(link) + '">' + esc(t("team3.openWebsites")) + '</a><button type="button" class="btn btn-sm btn-ghost" id="t-port-close">' + esc(t("common.close")) + "</button></div></div>" +
        '<div class="panel-body stack-12"><div class="t-stats">' + [[s.tasks, "team3.mTasks"], [s.built, "team3.mBuilt"], [s.running, "team3.mRunning"], [s.my, "team3.mMy"], [s.sg, "team3.mSg"], [s.links, "team3.mLinks"], [s.unique, "team3.mUnique"]].map(function (x) { return '<div class="t-stat"><strong>' + x[0] + '</strong><span class="t-meta">' + esc(t(x[1])) + "</span></div>"; }).join("") +
        '</div><p class="t-meta">' + esc(t("team3.metricNote")) + '</p><div class="t-pgrid">' +
        (list.length ? list.map(function (t2) { var bm = E.bestHeroMarket(t2, "MY").m, cu = U.safeUrl(t2.clickup_url || ""); return '<article class="t-pitem"><a href="' + esc(M.taskHref(t2.id, bm)) + '" class="t-pmedia">' + P.heroHtml(t2, bm, {}) + '</a><div class="t-pb"><a class="t-pname" href="' + esc(M.taskHref(t2.id, bm)) + '">' + esc(t2.name) + '</a><div class="row-xs row-wrap">' + U.statusPill(t2.status, t2.status_color) + (cu ? '<a class="t-meta link" href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer">ClickUp ↗</a>' : "") + "</div></div></article>"; }).join("") : '<p class="t-meta">' + esc(t("common.noData")) + "</p>") +
        "</div></div></section>";
    }
    function section(title, sub, list, extra) {
      return '<section class="panel"><div class="panel-head"><h3>' + esc(title) + '</h3><span class="t-meta">' + esc(sub) + '</span></div><div class="panel-body"><div class="t-grid">' + (list.length ? list.map(function (pp) { return '<div class="t-cell">' + card(pp) + (extra ? extra(pp) : "") + "</div>"; }).join("") : '<p class="t-meta">' + esc(t("common.noData")) + "</p>") + "</div></div></section>";
    }
    function render() {
      var tasks = FH.data.getTasks(), people = build(tasks);
      var mList = people.filter(function (x) { return x.section === "mkt"; }), wList = people.filter(function (x) { return x.section === "web"; });
      var oList = people.filter(function (x) { return x.section === "other"; }).sort(function (a2, b2) { return b2.tasks.length - a2.tasks.length || a2.name.localeCompare(b2.name); });
      var sel = selectedKey ? people.filter(function (x) { return x.key === selectedKey; })[0] : null;
      root.innerHTML = head(t("page.team"), t("team.sub", { n: tasks.length })) + '<p class="page-sub">' + esc(t("team2.note")) + "</p>" + (sel ? portfolio(sel) : "") +
        '<div class="stack-16 fh23-panel">' + section(t("team.marketers"), t("team2.knownMSub"), mList) + section(t("team3.webProduction"), t("team2.knownTSub"), wList) + section(t("team3.otherTitle"), t("team3.otherSub"), oList, mapControls) + "</div>" +
        (isAdmin ? '<div id="team-map"></div>' : "");
      if (isAdmin) renderMap();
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

    function loadAliases() {
      if (!isAdmin || peopleState.loaded || peopleState.busy) return;
      peopleState.busy = true;
      FH.data.admin.people().then(function (d) { peopleState.aliases = (d && d.aliases) || {}; }).catch(function () {}).then(function () { peopleState.loaded = true; peopleState.busy = false; if (FH.data.getState().loaded) render(); });
    }
    root.addEventListener("click", function (e) {
      if (e.target.closest("#t-port-close")) { selectedKey = null; render(); return; }
      var mc = e.target.closest("[data-map-confirm]");
      if (mc) {
        var id = mc.getAttribute("data-map-confirm"), sel = root.querySelector('[data-map-sel="' + id + '"]'), name = sel ? sel.value : "";
        if (!name) { U.toast(t("team3.mapTo"), "info"); return; }
        mc.disabled = true;
        FH.data.admin.setPerson(id, name, "website_team").then(function (d) { peopleState.aliases = (d && d.aliases) || peopleState.aliases; peopleState.aliases[id] = { alias: name, group: "website_team" }; U.toast(t("team3.mapped", { name: name }), "ok"); render(); }).catch(function (err) { mc.disabled = false; U.toast(U.errText(err), "error"); });
        return;
      }
      if (e.target.closest("[data-map-sel]")) return;
      var b = e.target.closest("[data-person]");
      if (b) { selectedKey = b.getAttribute("data-person"); render(); var pEl = root.querySelector("#t-port"); if (pEl) pEl.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
    });
    loadAliases();
    waitData(root, ctx, t("page.team"), render);
    return { onData: function (e) { if (e.type === "data" && FH.data.getState().loaded) render(); }, onShow: function (pr, info) { if (info && info.dataDirty) render(); }, onLang: function () { if (FH.data.getState().loaded) render(); } };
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
    var map = { available: ["is-ok", "al.availableCat"], low_confidence: ["is-review", "al.lowConfCat"], missing: ["is-warn", "al.missingCat"], awaiting_verification: ["is-busy", "al.awaitingCat"], recovering: ["is-busy", "al.retryScheduled"], failed: ["is-fail", "al.failed"], review: ["is-review", "al.review"], not_applicable: ["is-muted", "al.notApplicableCat"] };
    var x = map[it.category] || map.not_applicable;
    return '<span class="health ' + x[0] + '">' + esc(t(x[1])) + "</span>";
  }
  function adminPage(root, ctx, kind) {
    var st = { data: null, error: null, busy: "", library: null, timer: null, al: { q: "", domain: "", market: "", marketer: "", cat: "eligible", health: "", shown: 40 } };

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

    function dd(k, v) { return "<div><dt>" + esc(t(k)) + "</dt><dd>" + esc(v === undefined || v === null || v === "" ? "—" : String(v)) + "</dd></div>"; }
    function mkCell(x) { return x ? esc(t("vcat." + (x.state || "pending"))) + (x.reason ? " · " + esc(reasonText(x.reason)) : "") + (x.next ? '<span class="al-sub">' + esc(t("int.next")) + " " + esc(U.formatDateTime(x.next)) + "</span>" : "") : "—"; }
    function renderIntegration(d) {
      var s = d.sync || {}, m = d.meta || {}, v = d.verification || {}, snap = d.snapshot || {}, q = d.queue || {}, pub = d.publication || {}, vs = d.verificationSum || {}, lr = q.lastRun || {}, th = d.throughput || {};
      var cats = [["verified", "is-ok"], ["pending", ""], ["retry", "is-warn"], ["failed", "is-warn"], ["not_checked", ""], ["domain_pending", ""], ["domain_blocked", ""]];
      var reasons = Object.keys(pub.reasons || {}).sort(function (a2, b2) { return pub.reasons[b2] - pub.reasons[a2]; });
      var fails = d.verificationFailures || [];
      return head(t("page.integration"), stateLabel(m.state), "") +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("admin.syncTitle")) + '</h3><div class="row-xs row-wrap">' + btn("a-inc", t("admin.refreshNow"), "refresh") + btn("a-full", t("admin.fullReconcile"), "sync") + btn("a-queues", t("admin.queuesOnly"), "refresh") + "</div></div>" +
        '<div class="metric-grid">' + metric(t("sync.lastSuccess"), m.syncedAt ? U.relativeTime(m.syncedAt) : "—", m.syncedAt ? U.formatDateTime(m.syncedAt) : "", m.state === "ok" ? "is-ok" : "is-warn") + metric(t("int.tasks"), snap.tasks || 0, t("int.tasksFoot", { n: snap.tasksWithLinks || 0 }), "") + metric(t("admin.totalLinks"), v.total || 0, "", "") + metric(t("int.nextRun"), q.nextRunAt ? U.formatDateTime(q.nextRunAt) : "—", t("int.plan", { plan: q.plan || "free" }), "") + "</div>" +
        '<div class="panel-body stack-8">' + (s.lastError ? '<div class="note note-warn">' + esc(t("sync.lastError") + ": " + reasonText(s.lastError.code) + " · " + U.formatDateTime(s.lastError.at)) + "</div>" : "") + (s.pendingDrop ? '<div class="note note-warn">' + esc(t("admin.pendingDrop", { count: s.pendingDrop.count, previous: s.pendingDrop.previous })) + "</div>" : "") + (d.job ? '<div class="note">' + esc(t("admin.jobRunning", { page: d.job.nextPage })) + "</div>" : "") + '<p class="t-meta">' + esc(t("int.autoNote")) + "</p></div></section>" +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("admin.verifyTitle")) + "</h3>" + btn("a-retry-v", t("admin.retryFailed"), "refresh") + "</div>" +
        '<div class="metric-grid metric-grid-6">' + cats.map(function (c) { return metric(t("vcat." + c[0]), v[c[0]] || 0, "", c[1]); }).join("") + "</div>" +
        '<p class="t-meta int-sum">' + esc(t(vs.matches === false ? "int.sumMismatch" : "int.sumOk", { total: vs.total || 0, sum: vs.sum || 0 })) + "</p>" +
        '<div class="panel-body"><h4 class="int-h">' + esc(t("int.queueTitle")) + '</h4><dl class="field-grid compact">' +
          dd("int.eligibleLinks", q.eligibleLinks) + dd("int.neverChecked", q.neverChecked) + dd("int.dueNow", q.dueNow) + dd("int.retryScheduled", q.retryScheduled) +
          dd("int.dueByStatus", q.byStatus ? "RUNNING " + (q.byStatus.RUNNING || 0) + " · READY " + (q.byStatus.READY || 0) + " · PAUSE " + (q.byStatus.PAUSE || 0) + " · " + t("int.other") + " " + (q.byStatus.other || 0) : "") +
          dd("int.lastRun", lr.at ? U.formatDateTime(lr.at) + " — " + t("int.lastRunLine", { processed: lr.processed || 0, ok: lr.ok || 0, fail: lr.fail || 0, reused: lr.reused || 0 }) : "") +
          dd("int.stopReason", lr.stop ? t("int.stop." + lr.stop) : "") +
          dd("int.oldest", q.oldestPending ? q.oldestPending.name + " (" + q.oldestPending.market + ", " + q.oldestPending.status + ") · " + U.formatDateTime(q.oldestPending.since) : "") +
          dd("int.throughput", th.enough ? t("int.throughputLine", { v: th.verifiedPerHour, h: th.heroesPerHour }) : t("int.throughputWait")) +
          dd("int.eta", th.enough && th.verifyHoursLeft !== null && th.verifyHoursLeft !== undefined ? t("int.etaLine", { h: th.verifyHoursLeft }) : t("int.etaWait")) +
        "</dl></div>" +
        (fails.length ? '<div class="table-wrap"><table class="mini-table"><thead><tr><th>' + esc(t("col.product")) + "</th><th>" + esc(t("common.market")) + "</th><th>" + esc(t("col.status")) + "</th><th>" + esc(t("int.failReason")) + "</th><th>" + esc(t("int.failCategory")) + "</th><th>" + esc(t("int.next")) + "</th></tr></thead><tbody>" + fails.slice(0, 40).map(function (r) { return "<tr><td>" + esc(r.name) + "</td><td>" + esc(r.market) + "</td><td>" + esc(t("vcat." + r.state)) + "</td><td>" + esc(reasonText(r.reason) || "—") + (r.http_status ? " (HTTP " + esc(r.http_status) + ")" : "") + "</td><td>" + esc(t("fcat." + (r.category || "other"))) + "</td><td>" + esc(r.next_attempt_at ? U.formatDateTime(r.next_attempt_at) : "—") + "</td></tr>"; }).join("") + "</tbody></table></div>" : "") +
        "</section>" +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("int.pubTitle")) + '</h3><span class="chip">' + esc(pub.enabled ? t("int.pubOn") : t("int.pubOff")) + "</span></div>" +
        '<div class="metric-grid metric-grid-6">' + metric(t("int.pubRunning"), pub.running || 0, "", "") + metric(t("int.pubWithMy"), pub.runningWithMy || 0, "", "") + metric(t("int.pubWithSg"), pub.runningWithSg || 0, "", "") + metric(t("int.pubVerified"), pub.runningWithVerified || 0, "", "is-ok") + metric(t("int.pubPublished"), pub.publishedInFeed || 0, t("int.pubEligible", { n: pub.eligible || 0 }), "is-ok") + metric(t("int.pubExcluded"), pub.excludedCount || 0, "", pub.excludedCount ? "is-warn" : "") + "</div>" +
        '<div class="panel-body stack-8"><p class="t-meta">' + esc(t("int.pubHero", { a: pub.withHero || 0, b: pub.withoutHero || 0 })) + " " + esc(t("int.pubNote")) + '</p><div class="int-reasons">' + reasons.map(function (r) { return '<span class="chip">' + esc(t("pubr." + r)) + ": " + pub.reasons[r] + "</span>"; }).join("") + "</div></div>" +
        ((pub.excluded || []).length ? '<div class="table-wrap"><table class="mini-table"><thead><tr><th>' + esc(t("col.product")) + "</th><th>" + esc(t("int.pubReason")) + "</th><th>MY</th><th>SG</th></tr></thead><tbody>" + pub.excluded.slice(0, 200).map(function (r) { return '<tr><td><a class="link" href="' + esc(M.taskHref(r.id, "MY")) + '">' + esc(r.name) + "</a></td><td>" + esc(t("pubr." + r.reason)) + "</td><td>" + mkCell(r.my) + "</td><td>" + mkCell(r.sg) + "</td></tr>"; }).join("") + "</tbody></table></div>" : "") +
        "</section>";
    }
    function alFiltered() {
      var lib = st.library || { items: [] }, f = st.al;
      return (lib.items || []).filter(function (it) {
        if (f.cat === "eligible") { if (!it.inDenominator) return false; }
        else if (f.cat === "not_applicable") { if (it.inDenominator) return false; }
        else if (f.cat && it.category !== f.cat) return false;
        if (f.market && it.market !== f.market) return false;
        if (f.domain && String(it.domain || "").replace(/^www\./, "").indexOf(f.domain) < 0) return false;
        if (f.marketer && (it.marketers || []).indexOf(f.marketer) < 0) return false;
        if (f.health && it.health !== f.health) return false;
        if (f.q) { var q = f.q.toLowerCase(); if ((it.name + " " + it.websiteUrl + " " + (it.reason || "") + " " + (it.r2Key || "")).toLowerCase().indexOf(q) < 0) return false; }
        return true;
      });
    }
    function alReason(it) { return it.inDenominator ? (it.reason ? reasonText(it.reason) : "—") : t("al.na." + (it.naReason || "status")); }
    function alTableHtml() {
      var list = alFiltered(), slice = list.slice(0, st.al.shown);
      if (!list.length) return '<div class="panel"><div class="empty"><h3>' + esc(t("directory.empty")) + "</h3><p>" + esc(t("al.emptyCopy")) + "</p></div></div>";
      return '<div class="panel"><div class="panel-body al-count"><span class="t-meta">' + esc(t("al.records", { n: list.length })) + "</span></div>" +
        '<div class="table-wrap"><table class="dir-table al-table"><thead><tr><th>' + esc(t("col.product")) + "</th><th>" + esc(t("common.market")) + "</th><th>" + esc(t("al.stateFilter")) + "</th><th>" + esc(t("al.confidence")) + "</th><th>" + esc(t("al.webHealth")) + "</th><th>" + esc(t("al.sourceImg")) + "</th><th>" + esc(t("al.lastImport")) + "</th><th>" + esc(t("al.failureReason")) + "</th><th>" + esc(t("al.nextRetry")) + "</th><th>" + esc(t("common.actions")) + "</th></tr></thead><tbody>" +
        slice.map(function (it) {
          var key = it.taskId + "|" + it.market;
          var thumb = it.hasSavedImage && it.thumbUrl ? '<img class="al-thumb" src="' + esc(it.thumbUrl) + '" alt="" loading="lazy" data-hero-img>' : '<span class="al-mini-ph is-' + esc(it.category) + '">' + esc(it.market) + "</span>";
          var src = it.sourceUrl ? '<a class="link t-meta al-url" href="' + esc(it.sourceUrl) + '" target="_blank" rel="noopener noreferrer" title="' + esc(it.sourceUrl) + '">' + esc(it.sourceUrl.replace(/^https?:\/\//, "")) + "</a>" : '<span class="t-meta">—</span>';
          var stored = it.hasSavedImage ? '<span class="row-xs al-sub"><a class="btn btn-xs btn-ghost" href="' + esc(it.storedHeroUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(t("al.open")) + '</a><a class="btn btn-xs btn-ghost" href="' + esc(it.storedHeroUrl + "&download=1") + '">' + esc(t("al.download")) + "</a></span>" : "";
          var conf = it.confidence === null || it.confidence === undefined ? "—" : (it.manual ? t("al.confirmed") : it.confidence + "%") + (it.suspect ? " · " + t("al.suspect") : "");
          var actions = "";
          if (it.inDenominator) {
            if (it.hasSavedImage && !it.manual) actions += '<button type="button" class="btn btn-xs btn-secondary" data-al-confirm="' + esc(key) + '">' + esc(t("al.confirm")) + "</button>";
            actions += '<button type="button" class="btn btn-xs btn-primary" data-al-cand="' + esc(key) + '">' + esc(it.hasSavedImage ? t("al.replace") : t("al.findCandidates")) + "</button>";
            if (!it.manual) actions += '<button type="button" class="btn btn-xs btn-ghost" data-al-retry="' + esc(key) + '">' + esc(t("al.retryThis")) + "</button>";
          }
          return '<tr><td class="c-product"><div class="product-cell">' + thumb + '<span class="min-w-0"><a class="product-name link" href="' + esc(M.taskHref(it.taskId, it.market)) + '">' + esc(it.name) + '</a><span class="product-sub t-mono">' + esc(it.domain || t("health.noUrl")) + '</span><span class="product-sub">' + esc(it.status) + "</span></span></div></td>" +
            "<td><strong>" + esc(it.market) + "</strong></td><td>" + alStateBadge(it) + (it.altMarketAvailable ? '<span class="t-meta al-sub">' + esc(t("al.altThumbShort")) + "</span>" : "") + "</td>" +
            '<td class="t-meta">' + esc(conf) + (it.method ? '<span class="al-sub">' + esc(String(it.method).replace(/^auto:/, "").replace(/:.*$/, "")) + "</span>" : "") + "</td>" +
            '<td class="t-meta">' + esc(t("vcat." + (it.health || "missing"))) + "</td>" +
            '<td class="al-src">' + src + (it.width && it.height ? '<span class="t-meta al-sub">' + esc(it.width + "×" + it.height) + "</span>" : "") + stored + "</td>" +
            '<td class="t-meta">' + esc(it.lastImport ? U.formatDateTime(it.lastImport) : "—") + "</td>" +
            '<td class="t-meta al-rsn">' + esc(alReason(it)) + "</td>" +
            '<td class="t-meta">' + esc(it.nextAttemptAt ? U.formatDateTime(it.nextAttemptAt) : "—") + "</td>" +
            '<td><div class="row-xs row-wrap">' + actions + "</div></td></tr>";
        }).join("") + "</tbody></table></div>" +
        (list.length > st.al.shown ? '<div class="panel-body"><button type="button" class="btn btn-sm btn-secondary" data-al-more>' + esc(t("gallery.showMore", { shown: slice.length, total: list.length })) + "</button></div>" : "") + "</div>";
    }
    function renderAssets(d) {
      var lib = st.library || { stats: null, items: [] }, s = lib.stats || {};
      var domains = [], marketers = [];
      (lib.items || []).forEach(function (it) { if (it.inDenominator && it.domain) { var h = String(it.domain).replace(/^www\./, ""); if (domains.indexOf(h) < 0) domains.push(h); } (it.marketers || []).forEach(function (mm) { if (marketers.indexOf(mm) < 0) marketers.push(mm); }); });
      domains.sort(); marketers.sort();
      var cats = [["eligible", "al.catEligible", s.eligibleMarketAssets], ["available", "al.availableCat", s.available], ["missing", "al.missingCat", s.missing], ["low_confidence", "al.lowConfCat", s.lowConfidence], ["awaiting_verification", "al.awaitingCat", s.awaitingVerification], ["recovering", "al.retryScheduled", s.recovering], ["review", "al.review", s.review], ["failed", "al.failed", s.failed], ["not_applicable", "al.notApplicableCat", s.notApplicable]];
      function bar(pct) { return '<div class="al-bar-wrap"><div class="al-bar" role="progressbar" aria-valuenow="' + (pct || 0) + '" aria-valuemin="0" aria-valuemax="100" style="width:' + Math.max(0, Math.min(100, pct || 0)) + '%"></div></div>'; }
      return head(t("page.assets"), t("al.sub"), btn("a-export", t("assets.export"), "download")) +
        '<section class="panel al-summary"><div class="al-cov2"><div><div class="panel-head"><h3>' + esc(t("al.productCoverage")) + '</h3><strong class="al-cov-pct">' + (s.productCoverage || 0) + "%</strong></div>" + bar(s.productCoverage) + '<p class="t-meta al-cov-foot">' + esc(t("al.productCoverageFoot", { a: s.productsWithHero || 0, n: s.eligibleProducts || 0 })) + "</p></div>" +
        '<div><div class="panel-head"><h3>' + esc(t("al.coverage")) + '</h3><strong class="al-cov-pct">' + (s.coverage || 0) + "%</strong></div>" + bar(s.coverage) + '<p class="t-meta al-cov-foot">' + esc(t("al.marketCoverageFoot", { a: s.withImage || 0, n: s.eligibleMarketAssets || 0 })) + "</p></div></div>" +
        '<p class="t-meta al-cov-foot">' + esc(t("al.denominatorNote")) + (s.lastBackgroundAssetAt ? " · " + esc(t("assets.lastBg")) + " " + esc(U.formatDateTime(s.lastBackgroundAssetAt)) : "") + "</p></section>" +
        '<div class="al-tabs" role="group" aria-label="' + esc(t("al.stateFilter")) + '">' + cats.map(function (c) { return '<button type="button" class="btn btn-sm ' + (st.al.cat === c[0] ? "btn-primary" : "btn-secondary") + '" data-al-tab="' + c[0] + '">' + esc(t(c[1])) + ' <span class="al-n">' + (c[2] || 0) + "</span></button>"; }).join("") + "</div>" +
        '<div class="filterbar al-filterbar"><label class="search"><input type="search" id="al-q" value="' + esc(st.al.q) + '" placeholder="' + esc(t("al.searchPh")) + '" aria-label="' + esc(t("filter.search")) + '"></label>' +
          '<select class="select" id="al-domain" aria-label="' + esc(t("filter.domain")) + '"><option value="">' + esc(t("al.allDomains")) + "</option>" + domains.map(function (x) { return '<option value="' + esc(x) + '"' + (st.al.domain === x ? " selected" : "") + ">" + esc(x) + "</option>"; }).join("") + "</select>" +
          '<select class="select" id="al-market" aria-label="' + esc(t("common.market")) + '"><option value="">' + esc(t("filter.allMarkets")) + "</option>" + ["MY", "SG"].map(function (mm) { return '<option value="' + mm + '"' + (st.al.market === mm ? " selected" : "") + ">" + mm + "</option>"; }).join("") + "</select>" +
          '<select class="select" id="al-marketer" aria-label="' + esc(t("col.marketer")) + '"><option value="">' + esc(t("al.allMarketers")) + "</option>" + marketers.map(function (mm) { return '<option value="' + esc(mm) + '"' + (st.al.marketer === mm ? " selected" : "") + ">" + esc(mm) + "</option>"; }).join("") + "</select>" +
          '<select class="select" id="al-health" aria-label="' + esc(t("filter.health")) + '"><option value="">' + esc(t("filter.anyHealth")) + "</option>" + ["verified", "pending", "retry", "failed", "not_checked", "domain_pending"].map(function (h) { return '<option value="' + h + '"' + (st.al.health === h ? " selected" : "") + ">" + esc(t("vcat." + h)) + "</option>"; }).join("") + "</select>" +
        "</div>" +
        '<div id="al-table">' + alTableHtml() + "</div>" + '<div id="al-modal"></div>';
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
      if ((b = e.target.closest("[data-al-confirm]"))) {
        var cp = b.getAttribute("data-al-confirm").split("|"); b.disabled = true;
        FH.data.admin.confirmHero(cp[0], cp[1]).then(function () { U.toast(t("al.confirmedToast"), "ok"); load(); }).catch(function (err) { b.disabled = false; U.toast(U.errText(err), "error"); });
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
