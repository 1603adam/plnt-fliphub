/* PLNT FlipHub 2.4.2 — Visual Team Portfolios & Consolidated Settings (General, Sync, Health, Images, Domains, Team Mapping). */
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
    var k = "reason." + code, v = t(k);
    if (v !== k) return v;
    var m = String(code).match(/^([A-Z_]+_HTTP)_(\d{3})$/);
    if (m) { var pk = "reason." + m[1], pv = t(pk, { status: m[2] }); if (pv !== pk) return pv; }
    return code;
  }

  /* ---------------- 2.4.2 Team Visual Portfolios ---------------- */
  function mountTeam(root, ctx) {
    var formerOpen = false;
    var formerQ = "";

    function build(tasks) {
      var E = FH.eligibility, al = FH.data.getTeamAliases ? FH.data.getTeamAliases() : {};
      var people = Object.create(null), order = [];
      function ensure(key, base) {
        if (!people[key]) { people[key] = Object.assign({ key: key, tasks: [], seen: Object.create(null), ids: [] }, base); order.push(key); }
        return people[key];
      }
      function addTask(pp, task) {
        if (!pp.seen[task.id]) { pp.seen[task.id] = 1; pp.tasks.push(task); }
      }
      (E.KNOWN_MARKETERS || []).forEach(function (m) { ensure("m:" + m.key, { name: m.name, section: "mkt", labelKey: "team.roleMarketer", href: "websites.html?marketer=" + encodeURIComponent(m.key) }); });
      (E.WEBSITE_TEAM_CANONICAL || []).forEach(function (w) { ensure("t:" + w.key, { name: w.name, section: "web", labelKey: "team.roleWeb", href: "websites.html?assignee=" + encodeURIComponent("t:" + w.key) }); });

      tasks.forEach(function (task) {
        (task.marketers || []).forEach(function (m) {
          var pm = ensure("m:" + m.key, { name: m.name, section: "mkt", labelKey: "team.roleMarketer", href: "websites.html?marketer=" + encodeURIComponent(m.key) });
          addTask(pm, task);
        });
        (task.website_assignees || []).forEach(function (u) {
          var res = E.resolveWebsitePerson(u, al);
          if (res.group === "website_team" && people[res.key]) {
            if (u.id && people[res.key].ids.indexOf(String(u.id)) < 0) people[res.key].ids.push(String(u.id));
            addTask(people[res.key], task);
          } else if (res.group === "marketer") {
            var mk = (E.KNOWN_MARKETERS || []).filter(function (m) { return E.cleanPersonText(m.name) === E.cleanPersonText(res.name); })[0];
            var pk = mk ? ensure("m:" + mk.key, {}) : ensure(res.key, { name: res.name, section: "mkt", labelKey: "team.roleMarketer", href: "websites.html?assignee=" + encodeURIComponent(res.key) });
            addTask(pk, task);
          } else {
            var pf = ensure(res.key, { name: res.name, section: "former", labelKey: "team.roleFormer", href: "websites.html?assignee=" + encodeURIComponent(res.key) });
            if (u.id && pf.ids.indexOf(String(u.id)) < 0) pf.ids.push(String(u.id));
            addTask(pf, task);
          }
        });
        (task.unmapped_assignees || []).forEach(function (x) {
          var id = x.id ? String(x.id) : "";
          var a = id ? al[id] : null;
          if (a && a.group === "website_team") {
            var res = E.resolveWebsitePerson(x, al);
            if (people[res.key]) { addTask(people[res.key], task); return; }
          }
          if (a && a.group === "marketer") {
            var mk = (E.KNOWN_MARKETERS || []).filter(function (m) { return E.cleanPersonText(m.name) === E.cleanPersonText(a.alias || x.name); })[0];
            if (mk) { addTask(people["m:" + mk.key], task); return; }
          }
          if (!a || !a.group) {
            var canon = E.canonicalTeamEntry(x.name);
            if (canon && people["t:" + canon.key]) { addTask(people["t:" + canon.key], task); return; }
          }
          var fKey = "u:" + (id || E.cleanPersonText(x.name));
          var po = ensure(fKey, { name: (a && a.alias) || x.name || "—", section: "former", labelKey: "team.roleFormer", href: "websites.html?marketer=" + encodeURIComponent(fKey) });
          if (id && po.ids.indexOf(id) < 0) po.ids.push(id);
          addTask(po, task);
        });
      });
      return order.map(function (k) { return people[k]; });
    }

    function counts(list) {
      var E = FH.eligibility, built = 0, run = 0;
      list.forEach(function (t2) {
        if (E.isBuilt(t2)) built += 1;
        if (t2.statusKey === "RUNNING") run += 1;
      });
      return { built: built, run: run };
    }

    function card(pp) {
      var c = counts(pp.tasks), E = FH.eligibility;
      var thumbs = pp.tasks.filter(function (t2) { return E.isBuilt(t2); }).slice(0, 4).map(function (t2) {
        return P.heroThumbHtml(t2, E.bestHeroMarket(t2, "MY").m);
      }).join("");
      return '<a class="person-card t-card" href="' + esc(pp.href) + '">' +
        '<span class="avatar">' + esc(U.initials(pp.name)) + "</span>" +
        '<span class="min-w-0 t-card-b"><strong class="t-name">' + esc(pp.name) + '</strong><span class="t-meta">' + esc(t(pp.labelKey)) + '</span><span class="t-meta">' + esc(t("team4.cardLine", { built: c.built, run: c.run })) + "</span></span>" +
        (thumbs ? '<span class="thumb-row">' + thumbs + "</span>" : "") +
        '<span class="t-card-go">' + esc(t("team.viewPortfolio")) + " →</span></a>";
    }

    function section(title, list) {
      return '<section class="panel"><div class="panel-head"><h3>' + esc(title) + '</h3><span class="count-pill">' + list.length + '</span></div><div class="panel-body"><div class="t-grid">' +
        (list.length ? list.map(card).join("") : '<p class="t-meta">' + esc(t("common.noData")) + "</p>") + "</div></div></section>";
    }

    function render() {
      var tasks = FH.data.getTasks(), people = build(tasks);
      var mList = people.filter(function (x) { return x.section === "mkt"; });
      var wList = people.filter(function (x) { return x.section === "web"; });
      var fAll = people.filter(function (x) { return x.section === "former"; }).sort(function (a, b) { return b.tasks.length - a.tasks.length || a.name.localeCompare(b.name); });
      var q = formerQ.trim().toLowerCase();
      var fList = q ? fAll.filter(function (x) { return x.name.toLowerCase().indexOf(q) >= 0; }) : fAll;

      root.innerHTML = head(t("page.team"), "", "") +
        '<div class="stack-16 fh23-panel">' +
          section(t("team.currentMarketers"), mList) +
          section(t("team.currentWeb"), wList) +
          '<section class="panel"><div class="panel-head"><button type="button" class="team-former-btn" id="t-former-toggle" aria-expanded="' + (formerOpen ? "true" : "false") + '">' +
            U.icon(formerOpen ? "chevronDown" : "chevronRight", "icon-sm") + "<h3>" + esc(t("team.formerTitle")) + '</h3><span class="count-pill">' + fAll.length + "</span></button>" +
            (formerOpen && fAll.length ? '<label class="search team-former-q"><span class="sr-only">' + esc(t("filter.search")) + "</span>" + U.icon("search", "icon-sm") + '<input type="search" id="t-former-q" value="' + esc(formerQ) + '" placeholder="' + esc(t("team.formerSearch")) + '"></label>' : "") +
          "</div>" +
          (formerOpen ? '<div class="panel-body"><div class="t-grid">' + (fList.length ? fList.map(card).join("") : '<p class="t-meta">' + esc(t("common.noData")) + "</p>") + "</div></div>" : "") +
          "</section>" +
        "</div>";

      var fq = root.querySelector("#t-former-q");
      if (fq) fq.oninput = U.debounce(function () { formerQ = fq.value; render(); var n = root.querySelector("#t-former-q"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 180);
    }

    root.addEventListener("click", function (e) {
      if (e.target.closest("#t-former-toggle")) { formerOpen = !formerOpen; render(); }
    });
    waitData(root, ctx, t("page.team"), render);
    return { onData: function (e) { if (e.type === "data" && FH.data.getState().loaded) render(); }, onShow: function (pr, info) { if (info && info.dataDirty) render(); }, onLang: function () { if (FH.data.getState().loaded) render(); } };
  }

  /* ---------------- 2.4.2 Consolidated Settings ---------------- */
  function metric(label, value, foot, cls) { return '<div class="metric ' + (cls || "") + '"><span class="metric-label">' + esc(label) + '</span><span class="metric-value">' + esc(value) + "</span>" + (foot ? '<span class="metric-foot">' + esc(foot) + "</span>" : "") + "</div>"; }
  function stateLabel(state) { return t("syncState." + (state || "initializing")); }

  function mountSettings(root, ctx) {
    var isAdmin = Boolean(ctx.user && ctx.user.role === "admin");
    var validTabs = isAdmin ? ["general", "sync", "health", "images", "domains", "team"] : ["general"];
    var reqTab = ctx.params ? ctx.params.get("tab") : "";
    var st = {
      tab: validTabs.indexOf(reqTab) >= 0 ? reqTab : "general",
      overview: null, library: null, people: null, marketerMap: null, notifications: null,
      loading: false, error: null, busy: "", subInstance: null
    };

    function clearSub() {
      if (st.subInstance && st.subInstance.destroy) { try { st.subInstance.destroy(); } catch (e) {} }
      st.subInstance = null;
    }

    function loadAdminTab() {
      if (!isAdmin || st.tab === "general" || st.tab === "domains") return;
      st.loading = true; st.error = null;
      var tasks = [];
      if (st.tab === "sync" || st.tab === "health" || st.tab === "images") tasks.push(FH.data.admin.overview().then(function (d) { st.overview = d; }));
      if (st.tab === "sync") tasks.push(FH.data.admin.notifications().then(function (d) { st.notifications = d; }).catch(function () {}));
      if (st.tab === "images") tasks.push(FH.data.admin.assetLibrary().then(function (d) { st.library = d; }));
      if (st.tab === "team") tasks.push(Promise.all([FH.data.admin.people(), FH.data.admin.marketerMap()]).then(function (r) { st.people = r[0]; st.marketerMap = r[1]; }));
      Promise.all(tasks).catch(function (e) { st.error = e; }).finally(function () { st.loading = false; render(); });
    }

    function action(name, fn, okKey) {
      st.busy = name; render();
      fn().then(function (res) {
        U.toast(okKey ? t(okKey, { n: res && res.reset !== undefined ? res.reset : "" }) : t("common.saved"), "ok");
        setTimeout(loadAdminTab, 2000);
        setTimeout(function () { FH.data.checkVersion(); }, 3500);
      }).catch(function (err) {
        U.toast(err.code === "REFRESH_COOLDOWN" ? t("admin.cooldown") : U.errText(err), "error");
      }).finally(function () { st.busy = ""; render(); });
    }
    function btn(id, label, iconName, primary) { return '<button type="button" class="btn btn-sm ' + (primary ? "btn-primary" : "btn-secondary") + '" id="' + id + '"' + (st.busy ? " disabled" : "") + ">" + U.icon(iconName || "refresh", "icon-sm") + "<span>" + esc(label) + "</span></button>"; }
    function dd(k, v) { return "<div><dt>" + esc(t(k)) + "</dt><dd>" + esc(v === undefined || v === null || v === "" ? "—" : String(v)) + "</dd></div>"; }

    function renderGeneral() {
      var user = ctx.user, meta = FH.data.getState().meta || {};
      var market = FH.storage.read(FH.storage.KEYS.MARKET) || "MY", device = FH.storage.read(FH.storage.KEYS.DEVICE) || "desktop", size = Number(FH.storage.read(FH.storage.KEYS.PAGE_SIZE)) || Number(CFG.pageSize) || 50;
      var resources = [
        { title: "ClickUp", copy: t("resources.tasks"), icon: "layers", url: "https://app.clickup.com/90181243587/v/b/6-901815189131-2?pr=90189329334" },
        { title: "PLNT Work Activity Log", copy: t("resources.hourly"), icon: "clock", url: "https://forms.clickup.com/90181243587/f/2kzkh4p3-11918/0SK272T2W27BTVSBEC" },
        { title: "Luxana", copy: t("resources.products"), icon: "briefcase", url: "https://luxana.my/bulk-product-edit" }
      ];
      return '<div class="split"><div class="stack-12">' +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("settings.appearance")) + '</h3></div><div class="panel-body" id="set-theme"></div></section>' +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("settings.preferences")) + '</h3></div><div class="panel-body stack-8">' +
        '<div class="set-row"><span>' + esc(t("nav.language")) + "</span>" + FH.app.languageButtons() + "</div>" +
        '<div class="set-row"><span>' + esc(t("settings.market")) + '</span><select class="select" id="set-market"><option value="MY">' + esc(t("market.MY")) + '</option><option value="SG">' + esc(t("market.SG")) + "</option></select></div>" +
        '<div class="set-row"><span>' + esc(t("settings.device")) + '</span><select class="select" id="set-device">' + ["phone", "tablet", "desktop"].map(function (k) { return '<option value="' + k + '">' + esc(t("preview." + k)) + "</option>"; }).join("") + "</select></div>" +
        '<div class="set-row"><span>' + esc(t("settings.pageSize")) + '</span><select class="select" id="set-size">' + [25, 50, 100].map(function (n) { return '<option value="' + n + '">' + n + "</option>"; }).join("") + "</select></div></div></section></div>" +
        '<div class="stack-12"><section class="panel"><div class="panel-head"><h3>' + esc(t("settings.account")) + '</h3></div><div class="panel-body stack-8"><div class="row-sm"><span class="avatar">' + esc(U.initials(user.name)) + '</span><span class="min-w-0"><strong>' + esc(user.name) + '</strong><span class="t-meta">' + esc(FH.auth.roleLabel(user.role) + (user.email ? " · " + user.email : "")) + '</span></span></div><p class="t-meta">' + esc(t("settings.accessNote")) + '</p><button type="button" class="btn btn-secondary btn-sm" id="set-logout">' + U.icon("logout", "icon-sm") + "<span>" + esc(t("login.logout")) + "</span></button></div></section>" +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("page.resources")) + '</h3></div><div class="panel-body stack-8">' + resources.map(function (r) {
          return '<a class="res-card" href="' + esc(r.url) + '" target="_blank" rel="noopener noreferrer"><span class="res-icon">' + U.icon(r.icon) + '</span><span class="min-w-0"><strong>' + esc(r.title) + '</strong><span class="t-meta">' + esc(r.copy) + "</span></span>" + U.icon("external", "icon-sm") + "</a>";
        }).join("") + '</div></section><p class="t-meta">PLNT FlipHub ' + esc(CFG.version) + (meta.syncedAt ? " · " + esc(t("sync.lastSuccess") + ": " + U.formatDateTime(meta.syncedAt)) : "") + "</p></div></div>";
    }

    function renderSyncTab() {
      if (st.error && !st.overview) return M.loadError(st.error, "set-retry");
      if (!st.overview) return U.skeletonRows(5);
      var d = st.overview, s = d.sync || {}, m = d.meta || {}, snap = d.snapshot || {}, q = d.queue || {}, pub = d.publication || {}, lr = q.lastRun || {};
      var notes = (st.notifications && st.notifications.items) || [];
      return '<section class="panel"><div class="panel-head"><h3>' + esc(t("admin.syncTitle")) + '</h3><div class="row-xs row-wrap">' + btn("a-inc", t("admin.refreshNow"), "refresh") + btn("a-full", t("admin.fullReconcile"), "sync") + btn("a-queues", t("admin.queuesOnly"), "refresh") + "</div></div>" +
        '<div class="metric-grid">' +
          metric(t("sync.lastSuccess"), m.syncedAt ? U.relativeTime(m.syncedAt) : "—", stateLabel(m.state), m.state === "ok" ? "is-ok" : "is-warn") +
          metric(t("int.tasks"), snap.tasks || 0, t("int.tasksFoot", { n: snap.tasksWithLinks || 0 }), "") +
          metric(t("int.pubPublished"), pub.publishedInFeed || 0, t("int.pubEligible", { n: pub.eligible || 0 }), "is-ok") +
          metric(t("int.nextRun"), q.nextRunAt ? U.formatTime(q.nextRunAt) : "—", t("int.plan", { plan: q.plan || "free" }), "") +
        "</div>" +
        '<div class="panel-body stack-8">' +
          (s.lastError ? '<div class="note note-warn">' + esc(t("sync.lastError") + ": " + reasonText(s.lastError.code) + " · " + U.formatDateTime(s.lastError.at)) + "</div>" : "") +
          (s.pendingDrop ? '<div class="note note-warn">' + esc(t("admin.pendingDrop", { count: s.pendingDrop.count, previous: s.pendingDrop.previous })) + "</div>" : "") +
          (d.job ? '<div class="note">' + esc(t("admin.jobRunning", { page: d.job.nextPage })) + "</div>" : "") +
          '<details class="im-tech"><summary>' + esc(t("img.techDetails")) + '</summary><dl class="field-grid compact">' +
            dd("int.lastRun", lr.at ? U.formatDateTime(lr.at) + " — " + t("int.lastRunLine", { processed: lr.processed || 0, ok: lr.ok || 0, fail: lr.fail || 0, reused: lr.reused || 0 }) : "") +
            dd("int.stopReason", lr.stop ? t("int.stop." + lr.stop) : "") +
            dd("admin.cpuBudget", lr.cpuEstimateMs !== null && lr.cpuEstimateMs !== undefined ? lr.cpuEstimateMs + " ms" : "") +
            dd("int.pubRunning", pub.running || 0) +
            dd("int.pubExcluded", pub.excludedCount || 0) +
            dd("admin.reconcile", s.lastFullAt ? U.formatDateTime(s.lastFullAt) : "") +
          "</dl></details>" +
        "</div></section>" +
        (notes.length ? '<section class="panel"><div class="panel-head"><h3>' + esc(t("notify.title")) + '</h3></div><ul class="list notify-list">' + notes.slice(0, 10).map(function (n) {
          return '<li class="list-item"><span class="min-w-0">' + esc((n.name || n.domain || n.kind) + (n.to ? " → " + n.to : "") + (n.reason ? " (" + n.reason + ")" : "")) + '<span class="t-meta">' + esc(U.relativeTime(n.at)) + "</span></span></li>";
        }).join("") + "</ul></section>" : "");
    }

    function renderHealthTab() {
      if (st.error && !st.overview) return M.loadError(st.error, "set-retry");
      if (!st.overview) return U.skeletonRows(5);
      var d = st.overview, v = d.verification || {}, q = d.queue || {}, vs = d.verificationSum || {}, fails = d.verificationFailures || [];
      var cats = [["verified", "is-ok"], ["pending", ""], ["retry", "is-warn"], ["failed", "is-warn"], ["not_checked", ""], ["domain_pending", ""]];
      return '<section class="panel"><div class="panel-head"><h3>' + esc(t("admin.verifyTitle")) + "</h3>" + btn("a-retry-v", t("admin.retryFailed"), "refresh") + "</div>" +
        '<div class="metric-grid metric-grid-6">' + cats.map(function (c) { return metric(t("vcat." + c[0]), v[c[0]] || 0, "", c[1]); }).join("") + "</div>" +
        '<div class="panel-body stack-8"><details class="im-tech"><summary>' + esc(t("img.techDetails")) + '</summary><dl class="field-grid compact">' +
          dd("int.eligibleLinks", q.eligibleLinks) + dd("int.dueNow", q.dueNow) + dd("int.oldest", q.oldestPending ? q.oldestPending.name + " (" + q.oldestPending.market + ")" : "") +
          "<div><dt>Sum</dt><dd>" + esc(t(vs.matches === false ? "int.sumMismatch" : "int.sumOk", { total: vs.total || 0, sum: vs.sum || 0 })) + "</dd></div>" +
        "</dl></details></div>" +
        (fails.length ? '<div class="table-wrap"><table class="mini-table"><thead><tr><th>' + esc(t("col.product")) + "</th><th>" + esc(t("common.market")) + "</th><th>" + esc(t("int.failReason")) + "</th><th>" + esc(t("int.next")) + "</th></tr></thead><tbody>" + fails.slice(0, 50).map(function (r) {
          return '<tr><td><a class="link" href="' + esc(M.taskHref(r.id, r.market)) + '">' + esc(r.name) + "</a></td><td>" + esc(r.market) + "</td><td>" + esc(reasonText(r.reason) || "—") + (r.http_status ? " (HTTP " + esc(r.http_status) + ")" : "") + "</td><td>" + esc(r.next_attempt_at ? U.formatDateTime(r.next_attempt_at) : "—") + "</td></tr>";
        }).join("") + "</tbody></table></div>" : "") +
        "</section>";
    }

    function renderImagesTab() {
      if (st.error && !st.library) return M.loadError(st.error, "set-retry");
      if (!st.library) return U.skeletonRows(5);
      var s = st.library.stats || {}, items = (st.library.items || []).filter(function (it) { return it.inDenominator && !it.hasSavedImage; });
      var seenProd = Object.create(null), uniqueMissing = [];
      items.forEach(function (it) { if (!seenProd[it.taskId]) { seenProd[it.taskId] = 1; uniqueMissing.push(it); } });
      return '<section class="panel"><div class="panel-head"><h3>' + esc(t("set.tab.images")) + '</h3><div class="row-xs">' + btn("a-retry-h", t("admin.retryFailed"), "refresh") + btn("a-export", t("assets.export"), "download") + "</div></div>" +
        '<div class="metric-grid">' +
          metric(t("al.eligible"), s.eligibleProducts || 0, "", "") +
          metric(t("al.available"), s.productsWithHero || 0, (s.productCoverage || 0) + "%", "is-ok") +
          metric(t("al.missing"), (s.eligibleProducts || 0) - (s.productsWithHero || 0), "", "is-warn") +
          metric(t("al.review"), s.review || 0, "", "") +
        "</div>" +
        (uniqueMissing.length ? '<div class="table-wrap"><table class="mini-table"><thead><tr><th>' + esc(t("col.product")) + "</th><th>" + esc(t("col.status")) + "</th><th>" + esc(t("al.failureReason")) + "</th><th>" + esc(t("common.actions")) + "</th></tr></thead><tbody>" + uniqueMissing.slice(0, 60).map(function (it) {
          return '<tr><td><a class="link" href="' + esc(M.taskHref(it.taskId, it.market)) + '">' + esc(it.name) + '</a></td><td>' + esc(it.status) + '</td><td class="t-meta">' + esc(reasonText(it.reason) || t("ph.noImage")) + '</td><td><div class="row-xs"><button type="button" class="btn btn-xs btn-primary" data-set-img="' + esc(it.taskId + "|" + it.market) + '">' + esc(t("img.details")) + '</button><button type="button" class="btn btn-xs btn-ghost" data-set-img-retry="' + esc(it.taskId + "|" + it.market) + '">' + esc(t("img.retry")) + "</button></div></td></tr>";
        }).join("") + "</tbody></table></div>" : '<div class="panel-body"><p class="t-meta">' + esc(t("common.noData")) + "</p></div>") +
        "</section>";
    }

    function renderTeamTab() {
      if (st.error && !st.people) return M.loadError(st.error, "set-retry");
      if (!st.people || !st.marketerMap) return U.skeletonRows(5);
      var d = st.marketerMap, stored = d.stored || {}, pData = st.people;
      var aliases = pData.aliases || {};
      var allDiscovered = (pData.people || []).filter(function (p) { return p.ids && p.ids.length; });
      return '<div class="stack-12">' +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("team.mapTitle")) + '</h3></div><div class="panel-body stack-12">' +
        '<form id="map-form" class="form-grid">' + (d.verified || []).map(function (m) {
          var extra = stored[m.key]; if (Array.isArray(extra)) extra = extra.join(", ");
          return '<label class="field"><span>' + esc(m.name) + ' · <span class="t-mono">' + esc(m.ids.join(", ")) + ' ✓</span></span><input class="input t-mono" name="' + esc(m.key) + '" inputmode="numeric" placeholder="' + esc(t("team.extraIds")) + '" value="' + esc(extra || "") + '"></label>';
        }).join("") + '<div class="span-2 row-sm"><button type="submit" class="btn btn-primary btn-sm">' + esc(t("common.save")) + "</button></div></form></div></section>" +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("set.tab.team")) + '</h3><span class="t-meta">' + esc(t("team.knownList", { list: (pData.knownWebsiteTeam || []).join(", ") })) + "</span></div>" +
        '<div class="table-wrap"><table class="mini-table"><thead><tr><th>' + esc(t("team.assignee")) + "</th><th>ClickUp ID</th><th>" + esc(t("col.tasks")) + "</th><th>" + esc(t("team.classCol")) + "</th><th>" + esc(t("people.alias")) + "</th><th></th></tr></thead><tbody>" +
        allDiscovered.map(function (p) {
          var id = p.ids[0], al = aliases[id] || {};
          var grp = al.group || (p.group === "known_website_team" ? "website_team" : p.group === "known_marketer" ? "marketer" : "other");
          var sug = p.suggestion && p.suggestion.alias ? p.suggestion.alias : "";
          return '<tr data-tm-row="' + esc(id) + '"><td><strong>' + esc(p.name) + "</strong>" + (p.display_names && p.display_names.length > 1 ? '<span class="t-meta block">' + esc(p.display_names.join(" / ")) + "</span>" : "") + (sug ? '<span class="chip">' + esc(t("team3.suggest", { name: sug })) + "</span>" : "") + '</td>' +
            '<td class="t-mono">' + esc(p.ids.join(", ")) + "</td><td>" + esc(p.tasks) + "</td>" +
            '<td><select class="select select-sm" data-tm-grp="' + esc(id) + '"><option value="website_team"' + (grp === "website_team" ? " selected" : "") + ">" + esc(t("team.currentWeb")) + '</option><option value="marketer"' + (grp === "marketer" ? " selected" : "") + ">" + esc(t("team.currentMarketers")) + '</option><option value="other"' + (grp === "other" ? " selected" : "") + ">" + esc(t("team.formerTitle")) + "</option></select></td>" +
            '<td><input class="input input-sm" data-tm-alias="' + esc(id) + '" maxlength="60" value="' + esc(al.alias || sug || "") + '" placeholder="' + esc(p.name) + '"></td>' +
            '<td><button type="button" class="btn btn-xs btn-primary" data-tm-save="' + esc(id) + '">' + esc(t("common.save")) + "</button></td></tr>";
        }).join("") +
        "</tbody></table></div></section></div>";
    }

    function render() {
      clearSub();
      var tabsHtml = isAdmin ? '<div class="al-tabs" role="tablist">' + validTabs.map(function (tb) {
        return '<button type="button" class="btn btn-sm ' + (st.tab === tb ? "btn-primary" : "btn-secondary") + '" role="tab" aria-selected="' + (st.tab === tb) + '" data-set-tab="' + tb + '">' + esc(t("set.tab." + tb)) + "</button>";
      }).join("") + "</div>" : "";

      var bodyHtml = "";
      if (st.tab === "general") bodyHtml = renderGeneral();
      else if (st.tab === "sync") bodyHtml = renderSyncTab();
      else if (st.tab === "health") bodyHtml = renderHealthTab();
      else if (st.tab === "images") bodyHtml = renderImagesTab();
      else if (st.tab === "team") bodyHtml = renderTeamTab();
      else if (st.tab === "domains") bodyHtml = '<div id="set-domains-box"></div>';

      root.innerHTML = head(t("page.settings")) + tabsHtml + bodyHtml;

      if (st.tab === "general") {
        var market = FH.storage.read(FH.storage.KEYS.MARKET) || "MY", device = FH.storage.read(FH.storage.KEYS.DEVICE) || "desktop", size = Number(FH.storage.read(FH.storage.KEYS.PAGE_SIZE)) || Number(CFG.pageSize) || 50;
        var theme = root.querySelector("#set-theme"); theme.innerHTML = FH.theme.renderPanelHtml(); FH.theme.bindPanel(theme);
        root.querySelector("#set-market").value = market; root.querySelector("#set-device").value = device; root.querySelector("#set-size").value = String(size);
        root.querySelector("#set-market").onchange = function (e) { FH.storage.write(FH.storage.KEYS.MARKET, e.target.value); U.toast(t("common.saved"), "ok"); };
        root.querySelector("#set-device").onchange = function (e) { FH.storage.write(FH.storage.KEYS.DEVICE, e.target.value); U.toast(t("common.saved"), "ok"); };
        root.querySelector("#set-size").onchange = function (e) { FH.storage.write(FH.storage.KEYS.PAGE_SIZE, e.target.value); U.toast(t("common.saved"), "ok"); };
        root.querySelector("#set-logout").onclick = FH.auth.signOut;
      } else if (st.tab === "domains" && FH.mountDomainsPanel) {
        var box = root.querySelector("#set-domains-box");
        if (box) st.subInstance = FH.mountDomainsPanel(box, ctx);
      } else if (st.tab === "team") {
        var mf = root.querySelector("#map-form");
        if (mf && st.marketerMap) {
          mf.onsubmit = function (e) {
            e.preventDefault();
            var out = {}, bad = false;
            (st.marketerMap.verified || []).forEach(function (m) {
              var ids = (e.target.elements[m.key].value || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean);
              if (ids.some(function (x) { return !/^\d+$/.test(x); })) bad = true;
              if (ids.length) out[m.key] = ids;
            });
            if (bad) { U.toast(t("team.invalidId"), "error"); return; }
            FH.data.admin.saveMarketerMap(out).then(function () { U.toast(t("team.mapSaved"), "ok"); loadAdminTab(); }).catch(function (err) { U.toast(U.errText(err), "error"); });
          };
        }
      }
    }

    root.addEventListener("click", function (e) {
      var b;
      if ((b = e.target.closest("[data-set-tab]"))) {
        st.tab = b.getAttribute("data-set-tab");
        ctx.replaceQuery(st.tab === "general" ? {} : { tab: st.tab });
        render();
        loadAdminTab();
        return;
      }
      if (e.target.closest("#set-retry")) { loadAdminTab(); return; }
      if (e.target.closest("#a-inc")) { action("a-inc", function () { return FH.data.admin.sync("incremental"); }, "admin.started"); return; }
      if (e.target.closest("#a-full")) { action("a-full", function () { return FH.data.admin.sync("full"); }, "admin.started"); return; }
      if (e.target.closest("#a-queues")) { action("a-queues", function () { return FH.data.admin.sync("queues"); }, "admin.started"); return; }
      if (e.target.closest("#a-retry-v")) { action("a-retry-v", function () { return FH.data.admin.retry("verification"); }, "admin.retried"); return; }
      if (e.target.closest("#a-retry-h")) { action("a-retry-h", function () { return FH.data.admin.retry("hero"); }, "admin.retried"); return; }
      if (e.target.closest("#a-export") && st.library) {
        U.downloadJSON("fliphub-r2-hero-manifest.json", { generatedAt: new Date().toISOString(), imagesConfigured: st.library.imagesConfigured, stats: st.library.stats || null, assets: st.library.assets || [] });
        return;
      }
      if ((b = e.target.closest("[data-set-img]"))) {
        var kp = b.getAttribute("data-set-img").split("|"), task = FH.data.getTaskById(kp[0]);
        if (task && FH.imageModal) FH.imageModal.open(task, kp[1]);
        return;
      }
      if ((b = e.target.closest("[data-set-img-retry]"))) {
        var rp = b.getAttribute("data-set-img-retry").split("|"); b.disabled = true;
        FH.data.admin.retryHeroOne(rp[0], rp[1]).then(function () { U.toast(t("admin.started"), "ok"); setTimeout(loadAdminTab, 2500); }).catch(function (err) { b.disabled = false; U.toast(U.errText(err), "error"); });
        return;
      }
      if ((b = e.target.closest("[data-tm-save]"))) {
        var id = b.getAttribute("data-tm-save");
        var grp = root.querySelector('[data-tm-grp="' + id + '"]').value;
        var alias = root.querySelector('[data-tm-alias="' + id + '"]').value.trim();
        b.disabled = true;
        FH.data.admin.setPerson(id, alias, grp).then(function (d) {
          st.people = d;
          if (d && d.aliases && FH.data.setTeamAliases) FH.data.setTeamAliases(d.aliases);
          U.toast(t("common.saved"), "ok");
          render();
          setTimeout(function () { FH.data.checkVersion(); }, 1500);
        }).catch(function (err) { b.disabled = false; U.toast(U.errText(err), "error"); });
      }
    });

    if (isAdmin) ctx.requireData().catch(function () {});
    render();
    loadAdminTab();
    return {
      onShow: function (params) {
        var nt = params && params.get ? params.get("tab") : "";
        if (nt && validTabs.indexOf(nt) >= 0 && nt !== st.tab) { st.tab = nt; render(); loadAdminTab(); }
      },
      onLang: render,
      destroy: clearSub
    };
  }

  Object.assign(FH.pages = FH.pages || {}, {
    team: { title: "page.team", keepAlive: true, mount: mountTeam },
    settings: { title: "page.settings", mount: mountSettings }
  });
})(window);
