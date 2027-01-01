/* PLNT FlipHub 2.6.6 — operational Overview dashboard (PART E).
   Answers the daily questions directly: how many websites are waiting to be built, which requests need
   attention, how many are waiting for order forms, how many are ready, how many are running, who carries
   the most outstanding work, what is unassigned and how healthy the customer catalogue is.
   Everything is derived from the synchronized ClickUp snapshot — no analytics are invented.
   Products are never counted twice: every metric counts TASKS (products), not MY/SG market variants. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util || {};
  var esc = U.escapeHtml || function (v) { return String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); };
  var t = function (k, v) { return FH.i18n ? FH.i18n.t(k, v) : k; };
  var S = FH.status;
  var MARKETERS = FH.fields ? FH.fields.CURRENT_MARKETERS.map(function (m) { return m.name; }) : [];
  var WEBSITE_TEAM = FH.fields ? FH.fields.CURRENT_WEBSITE_TEAM : [];

  /* ============================ pure metric computation ============================ */
  function available(task, m) { var mk = task.markets && task.markets[m]; return Boolean(mk && mk.available); }
  function hasLink(task) { return available(task, "MY") || available(task, "SG"); }
  function assigneeNames(task) { return (task.website_assignees || []).map(function (u) { return String(u.name || u.username || ""); }).filter(Boolean); }
  function marketerNames(task) { return (task.marketers || []).filter(function (m) { return m.confirmed !== false; }).map(function (m) { return String(m.name || ""); }).filter(Boolean); }
  function unassigned(task) { return assigneeNames(task).length === 0; }
  function isBuilt(task) { var c = S.key(task.status); return c !== "KILL" && c !== "COMPLETE"; }
  function verifyFailed(task) {
    return ["MY", "SG"].some(function (m) {
      var mk = task.markets && task.markets[m];
      return Boolean(mk && mk.available && mk.verify && mk.verify.status === "failed");
    });
  }
  function overdue(task, now) {
    if (!task.due_date) return false;
    var ms = Date.parse(task.due_date);
    if (!isFinite(ms)) return false;
    return ms < (now || Date.now()) - 86400000;
  }
  function heroOk(task) {
    var m = task.markets || {};
    return ["MY", "SG"].some(function (k) { return m[k] && m[k].hero && m[k].hero.state === "available"; });
  }

  function compute(tasks, opts) {
    var conf = opts || {}, now = conf.now || Date.now();
    tasks = tasks || [];
    var by = Object.create(null);
    S.distribution(tasks).forEach(function (d) { by[d.status] = d.count; });
    var out = {
      total: tasks.length,
      /* Primary KPIs (products / tasks, never market variants) */
      requests: (by["REQUEST"] || 0) + (by["IN PLANNING"] || 0),
      planning: by["IN PLANNING"] || 0,
      requestOnly: by["REQUEST"] || 0,
      pendingForm: by["PENDING FORM"] || 0,
      ready: by["READY"] || 0,
      running: by["RUNNING"] || 0,
      paused: by["PAUSE"] || 0,
      unassigned: tasks.filter(unassigned).length,
      /* Secondary */
      fresh: by["NEW"] || 0,
      kill: by["KILL"] || 0,
      complete: by["COMPLETE"] || 0,
      archived: (by["KILL"] || 0) + (by["COMPLETE"] || 0),
      active: tasks.filter(isBuilt).length,
      /* Website health */
      noLink: tasks.filter(function (x) { return isBuilt(x) && !hasLink(x); }).length,
      verifyFailed: tasks.filter(verifyFailed).length,
      overdue: tasks.filter(function (x) { return overdue(x, now); }).length,
      heroOk: tasks.filter(heroOk).length,
      heroMissing: tasks.filter(function (x) { return isBuilt(x) && hasLink(x) && !heroOk(x); }).length,
      byStatus: by
    };
    out.readyAwaiting = tasks.filter(function (x) { return S.key(x.status) === "READY" && unassigned(x); }).length;
    /* Workload per person, derived only from real assignments in the snapshot. */
    out.marketers = MARKETERS.map(function (name) {
      var own = tasks.filter(function (x) { return marketerNames(x).indexOf(name) >= 0; });
      return personStat(name, own);
    }).filter(function (p) { return p.total > 0; }).sort(function (a, b) { return b.outstanding - a.outstanding || b.total - a.total; });
    out.team = WEBSITE_TEAM.map(function (name) {
      var own = tasks.filter(function (x) { return assigneeNames(x).indexOf(name) >= 0; });
      return personStat(name, own);
    }).filter(function (p) { return p.total > 0; }).sort(function (a, b) { return b.outstanding - a.outstanding || b.total - a.total; });
    out.otherTeam = tasks.filter(function (x) {
      var names = assigneeNames(x);
      return names.length && !names.some(function (n) { return WEBSITE_TEAM.indexOf(n) >= 0; });
    }).length;
    /* Prioritized operational attention list. */
    out.attention = attention(tasks, now);
    return out;
  }
  function personStat(name, own) {
    var c = Object.create(null);
    own.forEach(function (x) { var k = S.key(x.status); c[k] = (c[k] || 0) + 1; });
    return {
      name: name, total: own.length,
      running: c["RUNNING"] || 0, ready: c["READY"] || 0, paused: c["PAUSE"] || 0,
      outstanding: (c["REQUEST"] || 0) + (c["IN PLANNING"] || 0) + (c["PENDING FORM"] || 0) + (c["NEW"] || 0),
      pendingForm: c["PENDING FORM"] || 0, planning: c["IN PLANNING"] || 0, request: c["REQUEST"] || 0,
      unassigned: own.filter(unassigned).length, noLink: own.filter(function (x) { return isBuilt(x) && !hasLink(x); }).length,
      heroMissing: own.filter(function (x) { return isBuilt(x) && !heroOk(x); }).length
    };
  }
  function attention(tasks, now) {
    var items = [];
    tasks.forEach(function (x) {
      var k = S.key(x.status);
      if (k === "KILL" || k === "COMPLETE") return;
      if (unassigned(x) && (k === "REQUEST" || k === "IN PLANNING")) items.push({ task: x, kind: "unassigned", severity: 1, key: "attention.unassigned" });
      else if (k === "PENDING FORM") items.push({ task: x, kind: "pendingForm", severity: 2, key: "attention.pendingForm" });
      else if (k === "READY" && !hasLink(x)) items.push({ task: x, kind: "missingLink", severity: 2, key: "attention.missingLink" });
      else if (verifyFailed(x)) items.push({ task: x, kind: "verify", severity: 2, key: "attention.verify" });
      else if (overdue(x, now)) items.push({ task: x, kind: "overdue", severity: 1, key: "attention.overdue" });
      else if (k === "REQUEST" || k === "IN PLANNING" || k === "PENDING FORM") items.push({ task: x, kind: "newWork", severity: 3, key: "attention.newWork" });
    });
    return items.sort(function (a, b) { return a.severity - b.severity || (b.task.updatedMs || 0) - (a.task.updatedMs || 0); }).slice(0, 12);
  }

  FH.metrics = { version: "2.6.6", compute: compute, isBuilt: isBuilt, hasLink: hasLink, unassigned: unassigned, heroOk: heroOk, verifyFailed: verifyFailed, overdue: overdue, personStat: personStat, attention: attention };

  /* ============================ rendering ============================ */
  function kpiCard(label, value, foot, href, cls, unit) {
    var tag = unit || "tasks";
    return '<a class="fh-kpi' + (cls ? " " + cls : "") + '" href="' + esc(href) + '">' +
      '<span class="fh-kpi-unit t-meta">' + esc(tag) + "</span>" +
      '<strong class="fh-kpi-value">' + esc(String(value === undefined || value === null ? 0 : value)) + "</strong>" +
      '<span class="fh-kpi-label">' + esc(label) + "</span>" +
      (foot ? '<span class="fh-kpi-foot t-meta">' + esc(foot) + "</span>" : "") +
      "</a>";
  }
  function secondary(label, value, href) {
    return '<a class="fh-mini" href="' + esc(href) + '"><strong>' + esc(String(value || 0)) + "</strong><span>" + esc(label) + "</span></a>";
  }
  function stackedBar(dist, total, activeCount) {
    if (!total) return '<div class="fh-empty t-meta">' + esc(t("common.noData")) + "</div>";
    var segs = dist.map(function (d) {
      var pct = Math.round((d.count / total) * 1000) / 10;
      return '<a class="fh-seg" href="tasks.html?status=' + encodeURIComponent(d.status) + '" style="background:' + S.hex(d.status) + ';" data-status="' + esc(d.status) + '" title="' + esc(S.groupLabel(d.status) + " · " + d.count + " (" + pct + "%)") + '" tabindex="0"></a>';
    }).join("");
    var legend = dist.map(function (d) {
      var pct = Math.round((d.count / total) * 1000) / 10;
      return '<a class="fh-legend-item" href="tasks.html?status=' + encodeURIComponent(d.status) + '" style="' + S.cssVars(d.status) + '">' +
        '<span class="fh-legend-dot" aria-hidden="true"></span><span class="fh-legend-name">' + esc(S.groupLabel(d.status)) + "</span>" +
        '<strong class="fh-legend-n">' + esc(String(d.count)) + '</strong><span class="fh-legend-pct t-meta">' + esc(pct + "%") + "</span></a>";
    }).join("");
    return '<div class="fh-bar" role="img" aria-label="' + esc(t("dash.workload")) + '">' + segs + "</div>" +
      '<div class="fh-legend" data-fh-legend>' + legend + "</div>" +
      '<div class="fh-bar-foot t-meta"><span>' + esc(t("dash.activeWorkload")) + "</span><span>" + esc(t("dash.archiveCount", { n: activeCount })) + "</span></div>";
  }
  function personRows(list, kind) {
    if (!list.length) return '<p class="t-meta">' + esc(t("common.noData")) + "</p>";
    var max = Math.max.apply(null, list.map(function (p) { return Math.max(p.total, 1); }));
    return '<div class="fh-people">' + list.map(function (p) {
      var href = kind === "marketer" ? "tasks.html?marketer=" + encodeURIComponent(p.name) : "tasks.html?assignee=" + encodeURIComponent(p.name);
      var w = Math.max(4, Math.round((p.total / max) * 100));
      return '<a class="fh-person-row" href="' + esc(href) + '">' +
        '<span class="fh-person-name"><span class="avatar">' + esc(U.initials(p.name)) + "</span><strong class=\"truncate\">" + esc(p.name) + "</strong></span>" +
        '<span class="fh-person-bars"><span class="fh-person-bar" style="width:' + w + '%"></span></span>' +
        '<span class="fh-person-nums">' +
          '<span class="fh-pill" data-k="total" title="' + esc(t("teampf.products")) + '">' + esc(String(p.total)) + "</span>" +
          '<span class="fh-pill is-out" title="' + esc(t("dash.outstanding")) + '">' + esc(String(p.outstanding)) + "</span>" +
          '<span class="fh-pill is-ready" title="' + esc(t("status.group.ready")) + '">' + esc(String(p.ready)) + "</span>" +
          '<span class="fh-pill is-run" title="' + esc(t("status.group.running")) + '">' + esc(String(p.running)) + "</span>" +
          '<span class="fh-pill is-pf" title="' + esc(t("status.group.pendingForm")) + '">' + esc(String(p.pendingForm)) + "</span>" +
          (p.noLink ? '<span class="fh-pill is-warn" title="' + esc(t("dash.noUrl")) + '">' + esc(String(p.noLink)) + "</span>" : "") +
        "</span></a>";
    }).join("") + "</div>";
  }
  function attentionList(items) {
    if (!items.length) return '<div class="fh-empty">' + U.icon("checkCircle") + "<p>" + esc(t("attention.none")) + "</p></div>";
    return '<ul class="fh-attention">' + items.map(function (it) {
      var tk = it.task;
      var href = "task-details.html?id=" + encodeURIComponent(tk.id);
      return '<li class="fh-attention-item sev-' + it.severity + '"><a href="' + esc(href) + '" data-fh-open="' + esc(tk.id) + '">' +
        '<span class="fh-at-kind">' + esc(t(it.key)) + "</span>" +
        '<strong class="truncate">' + esc(tk.name || "—") + "</strong>" +
        '<span class="fh-at-side">' + S.badge(tk.status) + '<span class="t-meta">' + esc(assigneeNames(tk).join(", ") || t("common.unassigned")) + "</span></span>" +
        "</a></li>";
    }).join("") + "</ul>";
  }
  function recentList(changes, tasks) {
    var rows = [];
    (changes || []).slice(0, 8).forEach(function (c) {
      var key = "change." + (c.field || c.kind || "status");
      rows.push({ when: c.at || c.date, text: (FH.i18n.has && FH.i18n.has(key) ? t(key) : (c.field || "Status")) + " · " + (c.taskName || c.name || ""), href: c.taskId ? "task-details.html?id=" + encodeURIComponent(c.taskId) : "tasks.html", who: c.by || "" });
    });
    tasks.slice(0, 6).forEach(function (tk) {
      rows.push({ when: tk.date_updated, text: (S.key(tk.status) === "RUNNING" ? t("dash.nowRunning") : t("dash.updated")) + " · " + tk.name, href: "task-details.html?id=" + encodeURIComponent(tk.id), who: assigneeNames(tk).join(", ") });
    });
    rows.sort(function (a, b) { return Date.parse(b.when || "") - Date.parse(a.when || ""); });
    rows = rows.slice(0, 10);
    if (!rows.length) return '<p class="t-meta">' + esc(t("dash.noChanges")) + "</p>";
    return '<ul class="fh-activity">' + rows.map(function (r) {
      return '<li><a href="' + esc(r.href) + '"><span class="fh-act-text">' + esc(r.text) + "</span><span class=\"t-meta\">" + esc(r.who ? r.who + " · " : "") + esc(r.when ? U.relativeTime(r.when) : "") + "</span></a></li>";
    }).join("") + "</ul>";
  }
  function heroHealth(m) {
    var cards = [
      { label: t("dash.heroOk"), value: m.heroOk, href: "websites.html?images=1" },
      { label: t("dash.heroMissing"), value: m.heroMissing, href: "settings.html?tab=images" }
    ];
    return '<div class="fh-hero-grid">' + cards.map(function (c) {
      return '<a class="fh-hero-cell" href="' + esc(c.href) + '"><strong>' + esc(String(c.value)) + "</strong><span>" + esc(c.label) + "</span></a>";
    }).join("") + "</div>" +
      '<p class="t-meta">' + esc(t("dash.heroNote")) + "</p>" +
      '<div class="row-xs"><a class="btn btn-xs btn-secondary" href="settings.html?tab=images">' + U.icon("image", "icon-xs") + "<span>" + esc(t("imgdiag.title")) + "</span></a></div>";
  }
  function panel(title, body, sub, actions) {
    return '<section class="panel fh-panel"><div class="panel-head"><h3>' + esc(title) + "</h3>" +
      (sub ? '<span class="result-count">' + esc(sub) + "</span>" : "") + (actions || "") + "</div>" +
      '<div class="panel-body">' + body + "</div></section>";
  }

  function mount(root, ctx) {
    var alive = true;
    root.innerHTML = '<div class="fh-overview">' + U.skeletonRows(10) + "</div>";
    function user() { return ctx.user || {}; }
    function tasks() { return FH.data.getTasks() || []; }
    function render() {
      if (!alive) return;
      var list = tasks(), changes = FH.data.getChanges ? FH.data.getChanges() : [];
      var m = FH.metrics.compute(list, {});
      var recent = list.filter(function (x) { return x.updatedMs; }).sort(function (a, b) { return (b.updatedMs || 0) - (a.updatedMs || 0); }).slice(0, 8);
      var dist = S.distribution(list);
      var total = list.length;

      var html = '<div class="page-head"><div class="page-title-block"><h2 class="page-title">' + esc(t("dash.title")) + '</h2><span class="result-count">' + esc(t("dash.subtitle", { n: total })) + "</span></div>" +
        '<div class="page-actions"><a class="btn btn-secondary btn-sm" href="tasks.html">' + U.icon("layers", "icon-sm") + "<span>" + esc(t("page.tasks")) + "</span></a>" +
        '<a class="btn btn-primary btn-sm" href="websites.html">' + U.icon("globe", "icon-sm") + "<span>" + esc(t("page.websites")) + "</span></a></div></div>";

      /* KPI row */
      html += '<section class="fh-kpis">' +
        kpiCard(t("dash.kpi.total"), m.total, t("dash.kpi.totalFoot"), "tasks.html", "is-neutral", t("dash.unit.products")) +
        kpiCard(t("dash.kpi.requests"), m.requests, t("dash.kpi.requestsFoot"), "tasks.html?status=REQUEST", "is-request", t("dash.unit.tasks")) +
        kpiCard(t("dash.kpi.pendingForm"), m.pendingForm, t("dash.kpi.pendingFoot"), "tasks.html?status=PENDING%20FORM", "is-pending", t("dash.unit.tasks")) +
        kpiCard(t("dash.kpi.ready"), m.ready, t("dash.kpi.readyFoot"), "tasks.html?status=READY", "is-ready", t("dash.unit.products")) +
        kpiCard(t("dash.kpi.running"), m.running, t("dash.kpi.runningFoot"), "tasks.html?status=RUNNING", "is-running", t("dash.unit.websites")) +
        kpiCard(t("dash.kpi.unassigned"), m.unassigned, t("dash.kpi.unassignedFoot"), "tasks.html?assignee=__none__", m.unassigned > 0 ? "is-warn" : "is-neutral", t("dash.unit.tasks")) +
        "</section>";

      /* secondary metrics */
      html += '<div class="fh-minis">' +
        secondary(t("dash.kpi.planning"), m.planning, "tasks.html?status=IN%20PLANNING") +
        secondary(t("dash.kpi.paused"), m.paused, "tasks.html?status=PAUSE") +
        secondary(t("dash.kpi.fresh"), m.fresh, "tasks.html?status=NEW") +
        secondary(t("dash.kpi.noLink"), m.noLink, "tasks.html?assignee=__none__") +
        secondary(t("dash.kpi.verifyFailed"), m.verifyFailed, "websites.html?health=failed") +
        secondary(t("dash.kpi.overdue"), m.overdue, "tasks.html") +
        secondary(t("dash.kpi.archived"), m.archived, "tasks.html?status=KILL") +
        "</div>";

      html += '<div class="fh-grid fh-grid-2">' +
        panel(t("dash.workload"), stackedBar(dist, total, m.active), t("dash.workloadSub", { n: total })) +
        panel(t("dash.attention"), attentionList(m.attention), t("dash.attentionSub", { n: m.attention.length }), '<a class="btn btn-xs btn-ghost" href="tasks.html">' + esc(t("dash.openAll")) + "</a>") +
        "</div>";

      html += '<div class="fh-grid fh-grid-2">' +
        panel(t("dash.marketers"), personRows(m.marketers, "marketer"), t("dash.marketersSub")) +
        panel(t("dash.team"), personRows(m.team, "team"), t("dash.teamSub") + (m.otherTeam ? " · " + t("dash.otherTeam", { n: m.otherTeam }) : "")) +
        "</div>";

      html += '<div class="fh-grid fh-grid-3">' +
        panel(t("dash.activity"), recentList(changes, recent)) +
        panel(t("dash.heroHealth"), heroHealth(m), t("dash.heroSub")) +
        panel(t("dash.catalogue"), catalogueHealth(m), t("dash.catalogueSub")) +
        "</div>";

      root.innerHTML = '<div class="fh-overview">' + html + "</div>";
      bind();
    }
    function catalogueHealth(m) {
      var rows = [
        { label: t("dash.cat.running"), value: m.running, href: "tasks.html?status=RUNNING" },
        { label: t("dash.cat.ready"), value: m.ready, href: "tasks.html?status=READY" },
        { label: t("dash.cat.paused"), value: m.paused, href: "tasks.html?status=PAUSE" },
        { label: t("dash.cat.noLink"), value: m.noLink, href: "tasks.html?assignee=__none__" }
      ];
      return '<div class="fh-cat-list">' + rows.map(function (r) {
        return '<a class="fh-cat-row" href="' + esc(r.href) + '"><span>' + esc(r.label) + "</span><strong>" + esc(String(r.value)) + "</strong></a>";
      }).join("") + "</div>" +
        '<p class="t-meta">' + esc(t("dash.catNote")) + "</p>" +
        '<div class="row-xs"><a class="btn btn-xs btn-secondary" href="websites.html">' + U.icon("globe", "icon-xs") + "<span>" + esc(t("page.websites")) + "</span></a></div>";
    }
    function bind() {
      root.querySelectorAll("[data-fh-open]").forEach(function (a) {
        a.addEventListener("click", function (e) {
          if (e.metaKey || e.ctrlKey) return;
          e.preventDefault();
          var idA = a.getAttribute("data-fh-open");
          if (FH.taskModal && FH.taskModal.open) FH.taskModal.open(idA, "", { opener: a });
          else window.location.href = "task-details.html?id=" + encodeURIComponent(idA);
        });
      });
    }
    /* 2.6.6: the Overview uses the same data bootstrap as every other page, so its KPIs and charts are never
       rendered from an empty snapshot while the first synchronised view is still loading. */
    var st0 = FH.data.getState();
    if (st0.loaded) render();
    else Promise.resolve(ctx && ctx.requireData ? ctx.requireData() : (FH.data.start ? FH.data.start() : null)).then(render).catch(function () { render(); });
    return {
      onData: function (evt) { if (evt && (evt.type === "data" || evt.type === "initializing")) render(); },
      onShow: render, onLang: render, refresh: render, hasUnsaved: function () { return false; },
      destroy: function () { alive = false; }
    };
  }

  /* The 2.6.6 Overview replaces the flat statistical presentation while keeping navigation and identity. */
  FH.pages = FH.pages || {};
  FH.pages.dashboard = { title: "page.dashboard", keepAlive: true, mount: mount };
  FH.overview = { version: "2.6.6", mount: mount };
})(window);
