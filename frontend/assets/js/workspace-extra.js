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
    var st = { selected: (ctx.params && (ctx.params.get("person") || ctx.params.get("id"))) || "", formerOpen: false, formerQ: "", projectQ: "", projectStatus: "", projectLimit: 60, error: null };

    function normUrl(u) { try { var x = new URL(u); return (x.hostname.toLowerCase().replace(/^www\./, "") + x.pathname.replace(/\/+$/, "")).toLowerCase(); } catch (e) { return String(u || "").toLowerCase(); } }
    function pct(n, d) { return d ? Math.round((n / d) * 100) : 0; }
    function build(tasks) {
      var E = FH.eligibility, al = FH.data.getTeamAliases ? FH.data.getTeamAliases() : {};
      var people = Object.create(null), order = [];
      function ensure(key, base) {
        if (!people[key]) { people[key] = Object.assign({ key: key, tasks: [], seen: Object.create(null), ids: [] }, base); order.push(key); }
        return people[key];
      }
      function addTask(pp, task) { if (!pp.seen[task.id]) { pp.seen[task.id] = 1; pp.tasks.push(task); } }
      (E.KNOWN_MARKETERS || []).forEach(function (m) { ensure("m:" + m.key, { name: m.name, section: "mkt", labelKey: "team.roleMarketer", kind: "marketer" }); });
      (E.WEBSITE_TEAM_CANONICAL || []).forEach(function (w) { ensure("t:" + w.key, { name: w.name, section: "web", labelKey: "team.roleWeb", kind: "website" }); });
      tasks.forEach(function (task) {
        (task.marketers || []).forEach(function (m) {
          var pm = ensure("m:" + m.key, { name: m.name, section: "mkt", labelKey: "team.roleMarketer", kind: "marketer" });
          addTask(pm, task);
        });
        (task.website_assignees || []).forEach(function (u) {
          var res = E.resolveWebsitePerson(u, al);
          if (res.group === "website_team" && people[res.key]) {
            if (u.id && people[res.key].ids.indexOf(String(u.id)) < 0) people[res.key].ids.push(String(u.id));
            addTask(people[res.key], task);
          } else if (res.group === "marketer") {
            var mk = (E.KNOWN_MARKETERS || []).filter(function (m) { return E.cleanPersonText(m.name) === E.cleanPersonText(res.name); })[0];
            var pk = mk ? ensure("m:" + mk.key, {}) : ensure(res.key, { name: res.name, section: "mkt", labelKey: "team.roleMarketer", kind: "marketer" });
            addTask(pk, task);
          } else {
            var pf = ensure(res.key, { name: res.name, section: "former", labelKey: "team.roleFormer", kind: "other" });
            if (u.id && pf.ids.indexOf(String(u.id)) < 0) pf.ids.push(String(u.id));
            addTask(pf, task);
          }
        });
        (task.unmapped_assignees || []).forEach(function (x) {
          var id = x.id ? String(x.id) : "";
          var a = id ? al[id] : null;
          if (a && a.group === "website_team") { var res = E.resolveWebsitePerson(x, al); if (people[res.key]) { addTask(people[res.key], task); return; } }
          if (a && a.group === "marketer") { var mk = (E.KNOWN_MARKETERS || []).filter(function (m) { return E.cleanPersonText(m.name) === E.cleanPersonText(a.alias || x.name); })[0]; if (mk) { addTask(people["m:" + mk.key], task); return; } }
          if (!a || !a.group) { var canon = E.canonicalTeamEntry(x.name); if (canon && people["t:" + canon.key]) { addTask(people["t:" + canon.key], task); return; } }
          var fKey = "u:" + (id || E.cleanPersonText(x.name));
          var po = ensure(fKey, { name: (a && a.alias) || x.name || "—", section: "former", labelKey: "team.roleFormer", kind: "other" });
          if (id && po.ids.indexOf(id) < 0) po.ids.push(id);
          addTask(po, task);
        });
      });
      var recent = Date.now() - 45 * 86400000;
      return order.map(function (k) {
        var pp = people[k], decided = (pp.ids || []).some(function (id) { return al[id] && al[id].group; });
        if (pp.section === "former" && !decided && pp.tasks.length && pp.tasks.every(function (x) { return Date.parse(x.date_created || 0) > recent; })) { pp.section = "new"; pp.labelKey = "team.roleNew"; }
        return pp;
      });
    }

    function statsFor(pp) {
      var E = FH.eligibility, tasks = pp.tasks, s = { built: pp.tasks.filter(function (t) { return E.isBuilt(t) && ((t.markets.MY && t.markets.MY.available) || (t.markets.SG && t.markets.SG.available)); }).length, projects: tasks.length, running: 0, ready: 0, paused: 0, archived: 0, dev: 0, my: 0, sg: 0, websiteUrls: 0, categories: {}, statuses: {}, urls: {} };
      tasks.forEach(function (t) {
        var c = E.classify(t.status);
        if (c === "running") s.running += 1; else if (c === "ready") s.ready += 1; else if (c === "paused") s.paused += 1; else if (c === "archived") s.archived += 1; else if (c === "unbuilt") s.dev += 1;
        if (t.markets.MY && t.markets.MY.available) { s.my += 1; if (t.markets.MY.url) s.urls[normUrl(t.markets.MY.url)] = 1; }
        if (t.markets.SG && t.markets.SG.available) { s.sg += 1; if (t.markets.SG.url) s.urls[normUrl(t.markets.SG.url)] = 1; }
        if (t.niche) s.categories[t.niche] = (s.categories[t.niche] || 0) + 1;
        s.statuses[t.statusKey] = (s.statuses[t.statusKey] || 0) + 1;
      });
      s.websiteUrls = Object.keys(s.urls).length;
      return s;
    }
    function metric(label, value, foot, cls) { return '<div class="metric pf-metric ' + (cls || "") + '"><span class="metric-label">' + esc(label) + '</span><span class="metric-value">' + esc(value) + "</span>" + (foot ? '<span class="metric-foot">' + esc(foot) + "</span>" : "") + "</div>"; }
    /* 2.5.0 (corrected) — ROOT CAUSE of the broken employee portfolios.
       The task parameter used to be named "t", which shadowed this module's translation helper t(key, vars).
       projectRow() calls t("nav.preview") and t("common.details"), so it threw "TypeError: t is not a function"
       for EVERY portfolio that contained at least one project. Portfolios with zero projects rendered normally,
       which is why the failure looked intermittent ("clicking employee cards sometimes failed"). The parameter is
       now named "task" and must never be renamed back to "t". */
    function projectRow(task) {
      var E = FH.eligibility, bm = E.bestHeroMarket(task, "MY").m, pv = E.previewMarket ? E.previewMarket(task, bm) : null;
      return '<article class="pf-project"><a class="pf-project-media" href="' + esc(U.buildUrl("task-details.html", { id: task.id, market: bm })) + '">' + P.heroThumbHtml(task, bm) + '</a><div class="pf-project-b"><a class="pf-project-name" href="' + esc(U.buildUrl("task-details.html", { id: task.id, market: bm })) + '">' + esc(task.name) + '</a><div class="row-xs row-wrap">' + M.status(task) + '<span class="t-meta">' + esc([task.sku, task.niche].filter(Boolean).join(" · ")) + "</span></div>" +
        '<div class="row-xs row-wrap">' + (pv ? '<a class="btn btn-xs btn-primary" href="' + esc(M.previewHref(task.id, pv)) + '">' + esc(t("nav.preview")) + "</a>" : "") + '<a class="btn btn-xs btn-secondary" href="' + esc(U.buildUrl("task-details.html", { id: task.id, market: bm })) + '">' + esc(t("common.details")) + "</a>" + (P.externalUrl(task.markets[bm]) && E.classify(task.status) !== "archived" ? '<a class="btn btn-xs btn-ghost" data-pf-site href="' + esc(P.externalUrl(task.markets[bm])) + '" target="_blank" rel="noopener noreferrer">' + esc(t("product.openWebsite")) + "</a>" : "") + "</div></div></article>";
    }
    function profileHtml(pp) {
      var E = FH.eligibility, s = statsFor(pp), tasks = pp.tasks.slice().sort(function (a, b) { return b.updatedMs - a.updatedMs; });
      var isWeb = s.isWebsite = pp.kind === "website";
      var metrics = isWeb
        ? metric(t("teampf.products"), s.projects, t("teampf.assignedNote")) + metric(t("teampf.built"), s.built, t("teampf.builtNote"), "is-ok") + metric(t("teampf.websites"), s.websiteUrls, t("teampf.websiteNote")) + metric(t("teampf.my"), s.my, "") + metric(t("teampf.sg"), s.sg, "") +
          metric(t("teampf.running"), s.running, "", "is-ok") + metric(t("teampf.ready"), s.ready, "", "is-busy") + metric(t("teampf.paused"), s.paused, "", "is-warn") + metric(t("teampf.archived"), s.archived, "", "") + metric(t("teampf.dev"), s.dev, "", "")
        : metric(t("teampf.products"), s.projects, t("teampf.managedNote")) + metric(t("teampf.built"), s.built, t("teampf.builtNote"), "is-ok") + metric(t("teampf.websites"), s.websiteUrls, t("teampf.websiteNote")) + metric(t("teampf.running"), s.running, "", "is-ok") + metric(t("teampf.ready"), s.ready, "", "is-busy") + metric(t("teampf.requests"), s.dev, "") + metric(t("teampf.paused"), s.paused, "", "is-warn") + metric(t("teampf.archived"), s.archived, "") + metric(t("teampf.my"), s.my, "") + metric(t("teampf.sg"), s.sg, "");
      var catList = Object.keys(s.categories).sort(function (a, b) { return s.categories[b] - s.categories[a] || a.localeCompare(b); }).slice(0, 7);
      var maxCat = catList.length ? s.categories[catList[0]] : 0;
      var catHtml = catList.length ? '<div class="pf-cats">' + catList.map(function (c, i) {
        return '<div class="pf-cat-row"><span class="pf-cat-name">' + esc(c) + '</span><span class="pf-bar"><span class="pf-bar-fill pf-c' + (i % 6) + '" style="width:' + Math.max(4, Math.round(s.categories[c] / maxCat * 100)) + '%"></span></span><span class="pf-cat-n">' + s.categories[c] + "</span></div>";
      }).join("") + "</div>" : '<p class="panel-empty">' + esc(t("common.noData")) + "</p>";
      var recent = tasks.slice(0, 6).map(function (t) { var bm = E.bestHeroMarket(t, "MY").m; return '<a class="pf-recent-item" href="' + esc(U.buildUrl("task-details.html", { id: t.id, market: bm })) + '">' + P.heroThumbHtml(t, bm) + '<span class="min-w-0"><strong class="truncate">' + esc(t.name) + '</strong><span class="t-meta truncate">' + esc(U.formatDate(t.date_updated || "")) + "</span></span>" + M.status(t) + "</a>"; }).join("");
      var statusOpts = '<option value="">' + esc(t("filter.allStatuses")) + "</option>" + (FH.data.getStatuses() || []).filter(function (x) { return s.statuses[U.statusKey(x.status)]; }).map(function (x) { var k = U.statusKey(x.status); return '<option value="' + esc(k) + '"' + (st.projectStatus === k ? " selected" : "") + ">" + esc(x.status) + " (" + s.statuses[k] + ")</option>"; }).join("");
      var q = st.projectQ.trim().toLowerCase();
      var filtered = tasks.filter(function (t) {
        if (st.projectStatus && t.statusKey !== st.projectStatus) return false;
        if (q && String(t._search || t.name).indexOf(q) < 0) return false;
        return true;
      });
      /* 2.6.0: every project is reachable (Load more), and one unusual record can never take the whole portfolio down. */
      var shown = filtered.slice(0, st.projectLimit).map(function (x) { try { return projectRow(x); } catch (err) { return '<article class="pf-project"><div class="pf-project-b"><a class="pf-project-name" href="' + esc(U.buildUrl("task-details.html", { id: x.id })) + '">' + esc(x.name || x.id) + "</a></div></article>"; } }).join("");
      var changes = (FH.data.getChanges() || []).filter(function (c) { return tasks.some(function (t) { return t.id === c.id; }); }).slice(0, 8);
      var activity = changes.length ? '<ul class="list pf-activity">' + changes.map(function (c) { return '<li class="list-item"><span class="min-w-0"><strong>' + esc(c.name || c.id) + '</strong><span class="t-meta">' + esc(t("change." + c.kind)) + (c.to ? " → " + esc(c.to) : "") + "</span></span><span class=\"t-meta\">" + esc(U.relativeTime(c.at)) + "</span></li>"; }).join("") + "</ul>" : '<p class="panel-empty">' + esc(t("dash.noChanges")) + "</p>";
      return '<a class="back-link" href="team.html" data-pf-back>' + U.icon("arrowLeft", "icon-sm") + "<span>" + esc(t("teampf.back")) + "</span></a>" +
        '<section class="panel pf-hero"><div class="pf-hero-in"><span class="pf-avatar">' + esc(U.initials(pp.name)) + '</span><div class="min-w-0"><h2 class="pf-name">' + esc(pp.name) + '</h2><div class="row-xs row-wrap"><span class="chip">' + esc(t(pp.labelKey)) + '</span><span class="t-meta">' + esc(isWeb ? t("teampf.assignedNote") : t("teampf.managedNote")) + '</span></div></div><div class="pf-hero-actions"><a class="btn btn-secondary btn-sm" href="tasks.html?' + (isWeb ? "assignee=" + encodeURIComponent(pp.key) : "marketer=" + encodeURIComponent(pp.key)) + '" data-pf-list>' + U.icon("globe", "icon-sm") + "<span>" + esc(t("teampf.openWebsiteList")) + "</span></a>" + (FH.messages && (pp.section === "mkt" || pp.section === "web") ? '<a class="btn btn-primary btn-sm" data-pf-message href="' + esc(FH.messages.hrefFor(pp.key)) + '">' + U.icon("message", "icon-sm") + "<span>" + esc(t("msg.message")) + "</span></a>" : "") + "</div></div></section>" +
        '<section class="dash-sec"><div class="metric-grid pf-metrics">' + metrics + "</div></section>" +
        '<div class="split pf-split"><section class="panel"><div class="panel-head"><h3>' + esc(t("teampf.categories")) + '</h3></div><div class="panel-body">' + catHtml + "</div></section>" +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("teampf.recent")) + '</h3></div><div class="panel-body">' + (recent || '<p class="panel-empty">' + esc(t("common.noData")) + "</p>") + "</div></section></div>" +
        '<section class="panel pf-projects-panel"><div class="panel-head"><h3>' + esc(t("teampf.projects")) + '<span class="count-pill">' + filtered.length + '</span></h3><div class="row-xs row-wrap"><label class="search pf-search"><span class="sr-only">' + esc(t("filter.search")) + "</span>" + U.icon("search", "icon-sm") + '<input type="search" id="pf-q" value="' + esc(st.projectQ) + '" placeholder="' + esc(t("teampf.searchProjects")) + '"></label><select class="select" id="pf-status" aria-label="' + esc(t("col.status")) + '">' + statusOpts + "</select></div></div>" +
        '<div class="panel-body"><div class="pf-project-grid">' + (shown || '<p class="panel-empty">' + esc(t("common.noData")) + "</p>") + "</div>" + (filtered.length > st.projectLimit ? '<div class="pf-more"><span class="t-meta">' + esc(t("teampf.showing", { n: st.projectLimit, total: filtered.length })) + '</span><button type="button" class="btn btn-secondary btn-sm" data-pf-more>' + esc(t("teampf.loadMore")) + "</button></div>" : "") + "</div></section>" +
        '<div class="split pf-split"><section class="panel"><div class="panel-head"><h3>' + esc(t("teampf.activity")) + '</h3></div><div class="panel-body">' + activity + "</div></section>" +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("teampf.history")) + '</h3></div><div class="panel-body"><div class="note">' + U.icon("info", "icon-sm") + "<span>" + esc(isWeb ? t("teampf.noHistory") : t("teampf.noRevenue")) + "</span></div></div></section></div>";
    }
    function counts(list) { var E = FH.eligibility, built = 0, run = 0; list.forEach(function (t2) { if (E.isBuilt(t2)) built += 1; if (t2.statusKey === "RUNNING") run += 1; }); return { built: built, run: run }; }
    function card(pp) {
      var c = counts(pp.tasks), E = FH.eligibility;
      var thumbs = pp.tasks.filter(function (t2) { return E.isBuilt(t2); }).slice(0, 4).map(function (t2) { return P.heroThumbHtml(t2, E.bestHeroMarket(t2, "MY").m); }).join("");
      return '<a class="person-card t-card pf-person-card" href="' + esc(U.buildUrl("team.html", { person: pp.key })) + '"><span class="avatar">' + esc(U.initials(pp.name)) + '</span><span class="min-w-0 t-card-b"><strong class="t-name">' + esc(pp.name) + '</strong><span class="t-meta">' + esc(t(pp.labelKey)) + '</span><span class="t-meta">' + esc(t("team4.cardLine", { built: c.built, run: c.run })) + '</span></span>' + (thumbs ? '<span class="thumb-row">' + thumbs + "</span>" : "") + '<span class="t-card-go">' + esc(t("team.viewPortfolio")) + " →</span></a>";
    }
    function directoryHtml(tasks) {
      var people = build(tasks);
      var mList = people.filter(function (x) { return x.section === "mkt"; });
      var wList = people.filter(function (x) { return x.section === "web"; });
      var nList = people.filter(function (x) { return x.section === "new"; });
      var fAll = people.filter(function (x) { return x.section === "former"; }).sort(function (a, b) { return b.tasks.length - a.tasks.length || a.name.localeCompare(b.name); });
      var q = st.formerQ.trim().toLowerCase(), fList = q ? fAll.filter(function (x) { return x.name.toLowerCase().indexOf(q) >= 0; }) : fAll;
      function section(title, list) { return '<section class="panel"><div class="panel-head"><h3>' + esc(title) + '</h3><span class="count-pill">' + list.length + '</span></div><div class="panel-body"><div class="t-grid">' + (list.length ? list.map(card).join("") : '<p class="t-meta">' + esc(t("common.noData")) + "</p>") + "</div></div></section>"; }
      return head(t("page.team"), "", "") + '<div class="stack-16 fh23-panel">' + section(t("team.currentMarketers"), mList) + section(t("team.currentWeb"), wList) + (nList.length ? section(t("team.newTitle"), nList) : "") +
        '<section class="panel"><div class="panel-head"><button type="button" class="team-former-btn" id="t-former-toggle" aria-expanded="' + (st.formerOpen ? "true" : "false") + '">' + U.icon(st.formerOpen ? "chevronDown" : "chevronRight", "icon-sm") + "<h3>" + esc(t("team.formerTitle")) + '</h3><span class="count-pill">' + fAll.length + "</span></button>" + (st.formerOpen && fAll.length ? '<label class="search team-former-q"><span class="sr-only">' + esc(t("filter.search")) + "</span>" + U.icon("search", "icon-sm") + '<input type="search" id="t-former-q" value="' + esc(st.formerQ) + '" placeholder="' + esc(t("team.formerSearch")) + '"></label>' : "") + "</div>" + (st.formerOpen ? '<div class="panel-body"><div class="t-grid">' + (fList.length ? fList.map(card).join("") : '<p class="t-meta">' + esc(t("common.noData")) + "</p>") + "</div></div>" : "") + "</section></div>";
    }
    function render() {
      var tasks = FH.data.getTasks();
      if (!FH.data.getState().loaded || !Array.isArray(tasks) || !tasks.length) {
        root.innerHTML = head(t("page.team")) + '<div class="panel"><div class="panel-body"><div class="stack-12">' + U.skeletonRows(4) + '<p class="t-meta">' + esc(t("teampf.loading")) + '</p></div></div></div>';
        return;
      }
      if (st.selected) {
        try {
          var people = build(tasks);
          var pp = people.filter(function (x) { return x.key === st.selected; })[0];
          if (!pp) {
            var qKey = st.selected.replace(/^w:/, "").replace(/^(t|u):/, "");
            pp = people.filter(function (x) { return x.ids && x.ids.some(function (id) { return String(id) === qKey; }) || x.name && x.name.toLowerCase() === qKey.toLowerCase(); })[0];
          }
          if (pp) { st.error = null; root.innerHTML = profileHtml(pp); return; }
          root.innerHTML = head(t("page.team")) + '<section class="panel"><div class="panel-body stack-12"><div class="note note-warn">' + U.icon("alert", "icon-sm") + '<span>' + esc(t("teampf.invalidIdentity", { id: st.selected })) + '</span></div><a class="btn btn-secondary btn-sm" href="team.html" data-pf-back>' + esc(t("teampf.back")) + "</a></div></section>";
          return;
        } catch (err) {
          root.innerHTML = head(t("page.team")) + '<section class="panel"><div class="panel-body stack-12"><div class="note note-warn">' + esc(t("teampf.loadFailed")) + ': ' + esc(err && err.message ? err.message : "error") + '</div><a class="btn btn-secondary btn-sm" href="team.html" data-pf-back>' + esc(t("teampf.back")) + "</a></div></section>";
          return;
        }
      }
      st.error = null;
      root.innerHTML = directoryHtml(tasks);
    }
    var onImgDiagSearch = U.debounce(function (val) { st.imgQ = val; render(); var n = root.querySelector("#im-diag-q"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 160);
    root.addEventListener("input", function (e) { if (e.target && e.target.id === "im-diag-q") onImgDiagSearch(e.target.value); });
    root.addEventListener("change", function (e) {
      if (e.target && e.target.id === "im-diag-state") { st.imgState = e.target.value; render(); }
      if (e.target && e.target.id === "im-diag-market") { st.imgMarket = e.target.value; render(); }
    });
    root.addEventListener("click", function (e) {
      if (e.target.closest("#t-former-toggle")) { st.formerOpen = !st.formerOpen; render(); return; }
      if (e.target.closest("[data-pf-more]")) { st.projectLimit += 60; render(); return; }
      if (e.target.closest("[data-pf-back]")) { e.preventDefault(); st.selected = ""; st.projectLimit = 60; st.projectQ = ""; st.projectStatus = ""; if (ctx.navigate) ctx.navigate("team.html", { replace: true }); else history.replaceState({}, "", "team.html"); render(); return; }
    });
    var onProjectSearch = U.debounce(function (val) { st.projectQ = val; render(); var n = root.querySelector("#pf-q"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 160);
    root.addEventListener("input", function (e) {
      if (e.target.id === "pf-q") onProjectSearch(e.target.value);
      if (e.target.id === "t-former-q") { st.formerQ = e.target.value; render(); var n = root.querySelector("#t-former-q"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }
    });
    root.addEventListener("change", function (e) { if (e.target.id === "pf-status") { st.projectStatus = e.target.value; st.projectLimit = 60; render(); } });
    waitData(root, ctx, t("page.team"), render);
    return {
      onData: function (e) { if (e.type === "data" && FH.data.getState().loaded) render(); },
      onShow: function (params, info) {
        if (params && params.get) {
          var who = params.get("person") || params.get("id") || "";
          if (who !== st.selected) { st.selected = who; st.projectLimit = 60; st.projectQ = ""; st.projectStatus = ""; st.error = null; }
        }
        if (FH.data.getState().loaded) render();
      },
      onLang: function () { if (FH.data.getState().loaded) render(); }
    };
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
      overview: null, library: null, people: null, marketerMap: null, notifications: null, activity: null,
      imgQ: "", imgState: "issues", imgMarket: "",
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
      if (st.tab === "sync") tasks.push(FH.data.writeState().then(function (w) { st.writeState = w; }).catch(function () {}));
      if (st.tab === "sync") {
        tasks.push(FH.data.admin.notifications().then(function (d) { st.notifications = d; }).catch(function () {}));
        tasks.push(FH.data.taskActivity().then(function (d) { st.activity = d; }).catch(function () {}));
      }
      if (st.tab === "images") tasks.push(FH.data.admin.assetLibrary().then(function (d) { st.library = d; }), FH.data.admin.heroCoverage().then(function (c) { st.coverage = c; }).catch(function () {}));
      if (st.tab === "team") tasks.push(Promise.all([FH.data.admin.people(), FH.data.admin.marketerMap()]).then(function (r) { st.people = r[0]; st.marketerMap = r[1]; }));
      Promise.all(tasks).catch(function (e) { st.error = e; }).finally(function () { st.loading = false; render(); });
    }

    function action(name, fn, okKey) {
      st.busy = name; render();
      fn().then(function (res) {
        U.toast(typeof okKey === "function" ? okKey(res) : (okKey ? t(okKey, { n: res && res.reset !== undefined ? res.reset : "" }) : t("common.saved")), "ok");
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
      var market = FH.storage.read(FH.storage.KEYS.MARKET) || "MY", device = P.deviceKey(FH.storage.read(FH.storage.KEYS.DEVICE)), size = Number(FH.storage.read(FH.storage.KEYS.PAGE_SIZE)) || Number(CFG.pageSize) || 50;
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
        '<div class="set-row"><span>' + esc(t("settings.device")) + '</span><select class="select" id="set-device">' + Object.keys(P.DEVICES).map(function (k) { var d = P.DEVICES[k]; return '<option value="' + k + '">' + esc(t(d.key)) + " · " + d.w + " × " + d.h + "</option>"; }).join("") + "</select></div>" +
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
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("writecfg.title")) + '</h3><span class="status-pill ' + (d.meta && d.meta.clickupWrite ? "is-running" : "") + '">' + esc(d.meta && d.meta.clickupWrite ? t("writecfg.enabled") : t("writecfg.disabled")) + '</span></div><div class="panel-body stack-8"><p class="t-meta">' + esc(t("writecfg.desc")) + '</p>' + (st.writeState ? M.writeStateHtml(st.writeState) : '<p class="t-meta">' + esc(t("common.loading")) + "</p>") + (d.meta && d.meta.clickupWrite ? "" : M.writeHelpHtml({ role: "admin", writeEnabled: false, here: true }) + '<p class="t-meta">' + esc(t("writecfg.steps")) + "</p>") + '</div></section>' +
        ((st.activity && st.activity.items && st.activity.items.length) ? '<section class="panel"><div class="panel-head"><h3>' + esc(t("audit.title")) + '</h3><span class="count-pill">' + st.activity.items.length + '</span></div><div class="table-wrap"><table class="mini-table"><thead><tr><th>' + esc(t("audit.when")) + "</th><th>" + esc(t("audit.actor")) + "</th><th>" + esc(t("col.product")) + "</th><th>" + esc(t("audit.event")) + "</th><th>" + esc(t("audit.changes")) + "</th></tr></thead><tbody>" + st.activity.items.slice(0, 25).map(function (ev) {
          var ch = (ev.changes || []).slice(0, 4).map(function (c) { return esc(c.field) + (c.previousValue !== null && c.previousValue !== undefined ? ": " + esc(String(c.previousValue).slice(0, 30)) + " → " : ": ") + esc(String(c.newValue === null || c.newValue === undefined ? "—" : c.newValue).slice(0, 30)); }).join("; ");
          return '<tr><td class="t-meta">' + esc(U.relativeTime(ev.at)) + '</td><td class="t-meta">' + esc(ev.actor && ev.actor.name || "—") + '</td><td class="t-meta">' + (ev.taskId ? '<a class="link" href="' + esc(M.taskHref(ev.taskId)) + '">' + esc(ev.taskName || ev.taskId) + "</a>" : esc(ev.taskName || "—")) + '</td><td class="t-meta">' + esc(ev.kind || "—") + (ev.result === "partial" ? ' <span class="status-pill is-pause">partial</span>' : "") + '</td><td class="t-meta break">' + (ch || esc((ev.fields || []).join(", ") || "—")) + "</td></tr>";
        }).join("") + "</tbody></table></div></section>" : "") +
        (notes.length ? '<section class="panel"><div class="panel-head"><h3>' + esc(t("notify.title")) + '</h3></div><ul class="list notify-list">' + notes.slice(0, 10).map(function (n) {
          return '<li class="list-item"><span class="min-w-0">' + esc((n.name || n.domain || n.kind) + (n.to ? " → " + n.to : "") + (n.reason ? " (" + n.reason + ")" : "")) + '<span class="t-meta">' + esc(U.relativeTime(n.at)) + "</span></span></li>";
        }).join("") + "</ul></section>" : "");
    }

    function runnerLabel(br) {
      if (!br || !br.configured) return t("hm.runnerUnconfigured");
      if (!br.tested) return t("hm.runnerUntested");
      return br.state === "busy" ? t("hm.runnerBusy") : t("hm.runnerHealthy");
    }
    function renderHealthMonitoringBlock(hm) {
      if (!hm) return "";
      var br = hm.browserRunner || {};
      return '<section class="panel"><div class="panel-head"><h3>' + esc(t("hm.title")) + '</h3><span class="chip">' + esc(runnerLabel(br)) + '</span></div>' +
        '<div class="metric-grid metric-grid-6">' +
          metric(t("hm.eligible"), hm.eligibleWebsites || 0, "", "") +
          metric(t("hm.healthy"), hm.healthyWebsites || 0, "", "is-ok") +
          metric(t("hm.tempDown"), hm.temporarilyUnavailable || 0, "", hm.temporarilyUnavailable ? "is-warn" : "") +
          metric(t("hm.recoveredToday"), hm.recoveredToday || 0, "", hm.recoveredToday ? "is-ok" : "") +
          metric(t("hm.awaitingReval"), hm.awaitingRevalidation || 0, "", "") +
          metric(t("hm.lkg"), hm.withLastKnownGood || 0, "", "") +
          metric(t("hm.missingHeroes"), hm.missingHeroes || 0, "", hm.missingHeroes ? "is-warn" : "") +
          metric(t("hm.imagesRecovered"), hm.imagesRecovered || 0, "", "is-ok") +
          metric(t("hm.externalFailures"), hm.externalFailures || 0, "", hm.externalFailures ? "is-warn" : "") +
          metric(t("hm.manualReview"), hm.manualReviewCases || 0, "", "") +
          metric(t("hm.nextRetry"), hm.nextRetryAt ? U.formatTime(hm.nextRetryAt) : "—", "", "") +
          metric(t("hm.lastWorker"), hm.lastWorkerRunAt ? U.relativeTime(hm.lastWorkerRunAt) : "—", "", "") +
        '</div></section>';
    }

    function renderHealthTab() {
      if (st.error && !st.overview) return M.loadError(st.error, "set-retry");
      if (!st.overview) return U.skeletonRows(5);
      var d = st.overview, v = d.verification || {}, q = d.queue || {}, vs = d.verificationSum || {}, fails = d.verificationFailures || [];
      var cats = [["verified", "is-ok"], ["pending", ""], ["retry", "is-warn"], ["failed", "is-warn"], ["not_checked", ""], ["domain_pending", ""]];
      return renderHealthMonitoringBlock(d.healthMonitoring) + '<section class="panel"><div class="panel-head"><h3>' + esc(t("admin.verifyTitle")) + "</h3>" + btn("a-retry-v", t("admin.retryFailed"), "refresh") + "</div>" +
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
      var s = st.library.stats || {}, allItems = (st.library.items || []).filter(function (it) { return it.inDenominator; });
      var ov = st.overview || {}, hd = ov.heroDiagnostics || null;
      var diag = "";
      if (hd) {
        var oldest = hd.oldestPendingJob ? [hd.oldestPendingJob.name + " (" + hd.oldestPendingJob.market + ")", hd.oldestPendingJob.state, hd.oldestPendingJob.reason || "—", hd.oldestPendingJob.next_attempt_at ? U.formatDateTime(hd.oldestPendingJob.next_attempt_at) : "—"].join(" · ") : "—";
        var mismatches = (hd.mismatches || []).length ? '<ul class="list">' + hd.mismatches.map(function (m) { return '<li class="list-item"><span class="min-w-0">' + esc(m.name || m.pid) + '<span class="t-meta">' + esc(m.issue) + "</span></span></li>"; }).join("") + "</ul>" : '<p class="t-meta">' + esc(t("imgdiag.noMismatch")) + "</p>";
        diag = '<section class="panel im-diag"><div class="panel-head"><h3>' + esc(t("imgdiag.title")) + '</h3><div class="row-xs row-wrap">' + btn("a-bulk-recover", t("imgdiag.recoverMissing"), "refresh", true) + btn("a-audit-h", t("imgdiag.auditExisting"), "search") + btn("a-retry-h", t("imgdiag.retryRecoverable"), "refresh") + btn("a-review-h", t("imgdiag.reviewUncertain"), "eye") + btn("a-export", t("assets.export"), "download") + '</div></div>' +
          '<div class="metric-grid metric-grid-6">' +
            metric(t("imgdiag.eligible"), hd.eligibleProducts || 0, "", "") +
            metric(t("imgdiag.available"), hd.heroesAvailable || 0, (s.productCoverage || 0) + "%", "is-ok") +
            metric(t("stage.screenshot"), hd.verifiedScreenshotFallbacks || 0, "", "") +
            metric(t("stage.unbuilt"), hd.websiteNotBuilt || 0, "", "") +
            metric(t("imgdiag.missing"), hd.heroesMissing || 0, "", "is-warn") +
            metric(t("imgdiag.lkg"), hd.usingLastKnownGood || 0, "", "") +
            metric(t("imgdiag.cross"), hd.crossMarketFallbacks || 0, "", "") +
            metric(t("imgdiag.manual"), hd.manualOverrides || 0, "", "is-ok") +
            metric(t("imgdiag.pending"), hd.pendingJobs || 0, "", "") +
            metric(t("imgdiag.active"), hd.activeJobs || 0, "", "is-busy") +
            metric(t("imgdiag.failedJobs"), hd.failedJobs || 0, "", "is-warn") +
            metric(t("imgdiag.attention"), hd.requiresManualAttention || 0, "", "is-warn") +
          "</div>" +
          '<details class="im-tech im-diag-tech"><summary>' + esc(t("imgdiag.advanced")) + '</summary><div class="panel-body"><dl class="field-grid compact">' +
            dd("imgdiag.wrong", hd.invalidOrWrong || 0) + dd("imgdiag.awaiting", hd.awaitingHttpsVerification || 0) +
            dd("imgdiag.jobs", hd.jobsProcessedLastRun || 0) + dd("imgdiag.jobsOk", hd.jobsSucceededLastRun || 0) + dd("imgdiag.jobsFailed", hd.jobsFailedLastRun || 0) +
            dd("imgdiag.lastImport", hd.lastSuccessfulHeroImport ? U.formatDateTime(hd.lastSuccessfulHeroImport) : "—") +
            dd("imgdiag.oldest", oldest) + dd("imgdiag.next", hd.nextAutomaticProcessingAt ? U.formatDateTime(hd.nextAutomaticProcessingAt) : "—") +
            dd("imgdiag.public", (hd.publicImagesVerified || 0) + " / " + (hd.publicProducts || 0) + " (" + (hd.publicCoverage || 0) + "%)") +
            dd("imgdiag.storedNotPublished", hd.storedNotPublished || 0) + dd("imgdiag.publishedNoManifest", hd.publishedWithoutManifest || 0) +
          "</dl>" + mismatches + "</div></details></section>";
      }
      var q = st.imgQ.trim().toLowerCase();
      var filtered = allItems.filter(function (it) {
        if (st.imgMarket && it.market !== st.imgMarket) return false;
        if (st.imgState === "issues") { if (it.hasSavedImage && !it.lastKnownGood && !it.suspect) return false; }
        else if (st.imgState === "missing") { if (it.hasSavedImage) return false; }
        else if (st.imgState === "failed") { if (it.category !== "failed" && !(it.attempts > 0 && !it.hasSavedImage)) return false; }
        else if (st.imgState === "review") { if (it.category !== "review") return false; }
        else if (st.imgState === "lkg") { if (!it.lastKnownGood) return false; }
        else if (st.imgState === "cross") { if (!it.crossMarketFallback) return false; }
        else if (st.imgState === "manual") { if (!it.manual) return false; }
        else if (st.imgState === "available") { if (!it.hasSavedImage) return false; }
        if (q) {
          var hay = [it.name, it.market, it.websiteUrl, it.landingUrl, it.reason, it.lastError, it.status].join(" ").toLowerCase();
          if (hay.indexOf(q) < 0) return false;
        }
        return true;
      });
      var stateOpts = [
        ["issues", t("imgdiag.fIssues")], ["missing", t("al.missing")], ["failed", t("imgdiag.failedJobs")],
        ["review", t("al.review")], ["lkg", t("imgdiag.lkg")], ["cross", t("imgdiag.cross")],
        ["manual", t("imgdiag.manual")], ["available", t("al.available")], ["all", t("filter.allWebsites")]
      ].map(function (o) { return '<option value="' + o[0] + '"' + (st.imgState === o[0] ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("");
      var unresolved = (st.coverage && Array.isArray(st.coverage.unresolvedItems) && st.coverage.unresolvedItems.length) ? '<section class="panel"><div class="panel-head"><h3>' + esc(t("imgdiag.unresolvedTitle")) + '<span class="count-pill">' + st.coverage.unresolvedItems.length + '</span></h3><span class="t-meta">' + esc(t("imgdiag.browserNote")) + '</span></div><div class="table-wrap"><table class="mini-table"><thead><tr><th>' + esc(t("col.product")) + "</th><th>" + esc(t("common.market")) + "</th><th>" + esc(t("imgdiag.stage")) + "</th><th>" + esc(t("al.failureReason")) + "</th><th>" + esc(t("links.url")) + '</th></tr></thead><tbody>' + st.coverage.unresolvedItems.slice(0, 50).map(function (u) {
        return '<tr><td><a class="link" href="' + esc(M.taskHref(u.id, u.market)) + '">' + esc(u.name) + '</a></td><td>' + esc(u.market || "—") + '</td><td><span class="chip">' + esc(u.stage || "—") + '</span></td><td class="t-meta">' + esc(reasonText(u.reason) || u.reason || "—") + '</td><td class="t-mono t-meta break">' + (u.landingUrl ? '<a class="link" href="' + esc(U.safeUrl(u.landingUrl)) + '" target="_blank" rel="noopener noreferrer">' + esc(u.landingUrl) + '</a>' : "—") + "</td></tr>";
      }).join("") + "</tbody></table></div></section>" : "";
      var hmBlock = renderHealthMonitoringBlock((st.coverage && st.coverage.healthMonitoring) || ov.healthMonitoring || null);
      return hmBlock + (st.coverage ? M.coverageHtml(st.coverage, true) : "") + diag + unresolved + '<section class="panel"><div class="panel-head"><h3>' + esc(t("set.tab.images")) + '<span class="count-pill">' + filtered.length + '</span></h3><div class="row-xs row-wrap">' +
        '<label class="search"><span class="sr-only">' + esc(t("filter.search")) + '</span>' + U.icon("search", "icon-sm") + '<input type="search" id="im-diag-q" value="' + esc(st.imgQ) + '" placeholder="' + esc(t("al.searchPh")) + '"></label>' +
        '<select class="select select-sm" id="im-diag-state" aria-label="' + esc(t("al.stateFilter")) + '">' + stateOpts + '</select>' +
        '<select class="select select-sm" id="im-diag-market" aria-label="' + esc(t("common.market")) + '"><option value="">' + esc(t("filter.allMarkets")) + '</option><option value="MY"' + (st.imgMarket === "MY" ? " selected" : "") + '>MY</option><option value="SG"' + (st.imgMarket === "SG" ? " selected" : "") + '>SG</option></select>' +
        '</div></div>' +
        (filtered.length ? '<div class="table-wrap"><table class="mini-table"><thead><tr><th>' + esc(t("col.product")) + "</th><th>" + esc(t("common.market")) + "</th><th>" + esc(t("col.status")) + "</th><th>" + esc(t("imgdiag.source")) + "</th><th>" + esc(t("al.failureReason")) + "</th><th>" + esc(t("imgdiag.lastAttempt")) + "</th><th>" + esc(t("common.actions")) + "</th></tr></thead><tbody>" + filtered.slice(0, 80).map(function (it) {
          var badges = (it.hasSavedImage ? '<span class="status-pill is-running">' + esc(t("al.available")) + "</span>" : '<span class="status-pill is-pause">' + esc(it.heroState) + "</span>") +
            (it.manual ? ' <span class="chip">' + esc(t("imgdiag.manual")) + "</span>" : "") +
            (it.lastKnownGood ? ' <span class="chip">' + esc(t("imgdiag.lkg")) + "</span>" : "") +
            (it.crossMarketFallback ? ' <span class="chip">' + esc(t("imgdiag.cross")) + "</span>" : "");
          var urlCell = it.websiteUrl ? '<a class="t-mono t-meta break" href="' + esc(U.safeUrl(it.websiteUrl)) + '" target="_blank" rel="noopener noreferrer">' + esc(it.domain || it.websiteUrl) + "</a>" : '<span class="t-muted">—</span>';
          var errTxt = it.lastError || it.reason || (it.hasSavedImage ? (it.method || "stored") : t("ph.noImage"));
          return '<tr><td><a class="link" href="' + esc(M.taskHref(it.taskId, it.market)) + '">' + esc(it.name) + '</a><div>' + urlCell + '</div></td><td><span class="mkt-pill is-ok">' + esc(it.market) + '</span></td><td>' + esc(it.status) + '</td><td>' + badges + '</td><td class="t-meta">' + esc(reasonText(errTxt) || errTxt) + (it.failureCategory ? ' <span class="t-muted">(' + esc(it.failureCategory) + ')</span>' : "") + '</td><td class="t-meta">' + esc(it.lastAttemptAt ? U.relativeTime(it.lastAttemptAt) : "—") + (it.lastSuccessAt ? '<div class="t-muted">OK: ' + esc(U.relativeTime(it.lastSuccessAt)) + "</div>" : "") + '</td><td><div class="row-xs"><button type="button" class="btn btn-xs btn-primary" data-set-img="' + esc(it.taskId + "|" + it.market) + '">' + esc(t("img.details")) + '</button><button type="button" class="btn btn-xs btn-ghost" data-set-img-retry="' + esc(it.taskId + "|" + it.market) + '">' + esc(t("img.retry")) + "</button></div></td></tr>";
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
        var market = FH.storage.read(FH.storage.KEYS.MARKET) || "MY", device = P.deviceKey(FH.storage.read(FH.storage.KEYS.DEVICE)), size = Number(FH.storage.read(FH.storage.KEYS.PAGE_SIZE)) || Number(CFG.pageSize) || 50;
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
      if (e.target.closest("#a-bulk-recover")) { action("a-bulk-recover", function () { return FH.data.admin.bulkRecoverHeroes("missing_and_failed", 30); }, function (res) {
          /* Report what really happened: a bulk pass is resumable and is never presented as finished early. */
          res = res || {};
          return t("imgdiag.bulkProgress", { queued: res.newlyQueued || 0, already: res.alreadyQueued || 0, valid: res.alreadyValid || 0, remaining: res.remaining || 0 }) + (res.complete ? " " + t("imgdiag.bulkComplete") : "");
        }); return; }
      if (e.target.closest("#a-audit-h")) { action("a-audit-h", function () { return FH.data.admin.bulkRecoverHeroes("audit_existing", 30, { restart: false }); }, function (res) {
          res = res || {};
          return t("imgdiag.auditProgress", { queued: res.newlyQueued || 0, valid: res.alreadyValid || 0, remaining: res.remaining || 0 });
        }); return; }
      if (e.target.closest("#a-review-h")) { st.imgState = "review"; render(); return; }
      if (e.target.closest("#a-retry-h")) { action("a-retry-h", function () { return FH.data.admin.bulkRecoverHeroes("failed_only", 30, { restart: false }); }, function (res) {
          res = res || {};
          return t("imgdiag.bulkProgress", { queued: res.newlyQueued || 0, already: res.alreadyQueued || 0, valid: res.alreadyValid || 0, remaining: res.remaining || 0 });
        }); return; }
      if (e.target.closest("#a-export") && st.library) {
        U.downloadJSON("fliphub-r2-hero-manifest.json", { generatedAt: new Date().toISOString(), imagesConfigured: st.library.imagesConfigured, stats: st.library.stats || null, assets: st.library.assets || [] });
        return;
      }
      if ((b = e.target.closest("[data-set-img]"))) {
        var kp = b.getAttribute("data-set-img").split("|"), task = FH.data.getTaskById(kp[0]);
        if (task && FH.imageModal) FH.imageModal.open(task, kp[1]);
        else if (FH.imageModal) FH.data.getTaskDetail(kp[0]).then(function (d2) { if (d2) FH.imageModal.open(d2, kp[1]); }).catch(function (err) { U.toast(U.errText(err), "error"); });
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
