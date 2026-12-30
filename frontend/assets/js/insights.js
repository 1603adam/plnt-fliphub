/* PLNT FlipHub 2.3 — Website Links directory, Customer View, Domain Management, employee directory and notifications.
   Vanilla JavaScript on the existing shell. All data comes from authorized Worker endpoints; nothing private is cached
   in persistent browser storage (only layout and filter preferences). Exports never contain credentials or cost data. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util, P = FH.preview;
  function t(k, v) { return FH.i18n.t(k, v); }
  function esc(v) { return U.escapeHtml(v); }
  function head(title, sub, actions) { return '<div class="page-head"><div class="page-title-block"><h2 class="page-title">' + esc(title) + "</h2>" + (sub ? '<span class="result-count">' + esc(sub) + "</span>" : "") + "</div>" + (actions ? '<div class="page-actions">' + actions + "</div>" : "") + "</div>"; }
  function metric(label, value, foot, href, cls) {
    var inner = '<span class="metric-label">' + esc(label) + '</span><span class="metric-value">' + esc(value) + "</span>" + (foot ? '<span class="metric-foot">' + esc(foot) + "</span>" : "");
    return href ? '<a class="metric ' + (cls || "") + '" href="' + esc(href) + '">' + inner + "</a>" : '<div class="metric ' + (cls || "") + '">' + inner + "</div>";
  }
  function pager(page, pages) {
    if (pages <= 1) return "";
    var html = '<button type="button" class="pg-btn" data-pg="' + (page - 1) + '"' + (page <= 1 ? " disabled" : "") + ' aria-label="' + esc(t("common.previous")) + '">' + U.icon("chevronLeft", "icon-sm") + "</button>";
    for (var i = 1; i <= pages; i += 1) {
      if (i === 1 || i === pages || Math.abs(i - page) <= 1) html += '<button type="button" class="pg-btn' + (i === page ? " is-active" : "") + '" data-pg="' + i + '"' + (i === page ? ' aria-current="page"' : "") + ">" + i + "</button>";
      else if (Math.abs(i - page) === 2) html += '<span class="pg-gap">…</span>';
    }
    return '<nav class="pager">' + html + '<button type="button" class="pg-btn" data-pg="' + (page + 1) + '"' + (page >= pages ? " disabled" : "") + ' aria-label="' + esc(t("common.next")) + '">' + U.icon("chevronRight", "icon-sm") + "</button></nav>";
  }
  function waitData(root, ctx, title, fn) {
    if (FH.data.getState().loaded) { fn(); return; }
    root.innerHTML = head(title) + U.skeletonRows(6);
    ctx.requireData().then(fn).catch(function (err) {
      if (FH.data.isAuthError(err)) return;
      root.innerHTML = head(title) + '<div class="note note-warn">' + esc(err && err.code === "SNAPSHOT_INITIALIZING" ? t("sync.initializingCopy") : U.errText(err)) + '</div><button type="button" class="btn btn-secondary btn-sm" id="wd-retry">' + esc(t("common.retry")) + "</button>";
      var b = root.querySelector("#wd-retry"); if (b) b.onclick = function () { waitData(root, ctx, title, fn); };
    });
  }
  function download(name, text, type) {
    var blob = new Blob([text], { type: type });
    var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function csvCell(v) { var s = v === null || v === undefined ? "" : String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function stamp() { return new Date().toISOString().slice(0, 10); }
  function prefs(key, fallback) { var v = FH.storage.readJSON ? FH.storage.readJSON("fliphub.pref." + key) : null; return v && typeof v === "object" ? Object.assign({}, fallback, v) : Object.assign({}, fallback); }
  function savePrefs(key, value) { try { FH.storage.writeJSON("fliphub.pref." + key, value); } catch (e) {} }

  /* =========================================================================================================
     Website Links directory — one row per website link (task × market), every domain, nothing hidden.
     ========================================================================================================= */
  var DOMAIN_STATES = ["approved", "pending", "blocked"];
  var HEALTH = ["verified", "pending", "retry", "failed", "not_checked", "domain_pending", "domain_blocked"];
  function linkRows() {
    var rows = [];
    FH.data.getTasks().forEach(function (task) {
      ["MY", "SG"].forEach(function (m) {
        var mk = task.markets && task.markets[m];
        if (!mk) return;
        var invalid = !mk.url && mk.verify && mk.verify.status === "invalid";
        if (!mk.url && !invalid) return;
        rows.push({ task: task, market: m, mk: mk, url: mk.url || "", domain: mk.domain || "", reg: mk.reg || mk.domain || "", domainState: invalid ? "invalid" : (mk.domain_state || "approved"), health: (mk.verify && mk.verify.status) || "pending", invalid: invalid });
      });
    });
    return rows;
  }
  function healthLabel(row) { return row.invalid ? t("health.invalid") : t(P.health(row.mk).key); }
  function exportRows(rows) {
    // Customer- and employee-safe fields only: no SKU, cost, remarks, credentials or employee contact details.
    return rows.map(function (r) {
      var v = r.mk.verify || {};
      return { task_id: r.task.id, product: r.task.name, clickup_status: r.task.status, market: r.market, url: r.url, https_url: v.https_url || "", host: r.domain, domain: r.reg, domain_state: r.domainState, website_status: r.invalid ? "invalid" : v.status || "", reason: v.reason || "", http_status: v.http_status || "", checked_at: v.checked_at || "", clickup_url: r.task.clickup_url || "" };
    });
  }
  function mountLinks(root, ctx) {
    var f = prefs("links", { q: "", market: "", status: "", domainState: "", health: "", domain: "", sort: "updated", page: 1 });
    ["q", "market", "status", "domainState", "health", "domain"].forEach(function (k) { var v = ctx.params.get(k); if (v !== null) f[k] = v; });
    var refs = {};
    function filtered() {
      var q = f.q.trim().toLowerCase();
      var list = linkRows().filter(function (r) {
        if (f.market && r.market !== f.market) return false;
        /* 2.3.1: shared visibility policy — built websites by default; KILL and unbuilt only through their explicit views */
        var cls = FH.eligibility.classify(r.task.status);
        if (f.status === "__archived") { if (cls !== "archived") return false; }
        else if (f.status === "__dev") { if (cls !== "unbuilt") return false; }
        else if (!f.status) { if (cls === "archived" || cls === "unbuilt") return false; }
        else if (r.task.status !== f.status) return false;
        if (f.domainState && r.domainState !== f.domainState) return false;
        if (f.health && r.health !== f.health && !(f.health === "invalid" && r.invalid)) return false;
        if (f.domain && r.reg !== f.domain) return false;
        if (q && (r.task.name + " " + r.url + " " + r.task.id + " " + (r.task.sku || "")).toLowerCase().indexOf(q) < 0) return false;
        return true;
      });
      var key = f.sort;
      list.sort(function (a, b) {
        if (key === "name") return a.task.name < b.task.name ? -1 : a.task.name > b.task.name ? 1 : 0;
        if (key === "domain") return a.reg < b.reg ? -1 : a.reg > b.reg ? 1 : a.domain < b.domain ? -1 : 1;
        if (key === "status") return a.task.status < b.task.status ? -1 : a.task.status > b.task.status ? 1 : 0;
        if (key === "health") return a.health < b.health ? -1 : a.health > b.health ? 1 : 0;
        return String(b.task.date_updated || "").localeCompare(String(a.task.date_updated || ""));
      });
      return list;
    }
    function options(values, current, labelFn, allKey) {
      return '<option value="">' + esc(t(allKey)) + "</option>" + values.map(function (v) { return '<option value="' + esc(v) + '"' + (v === current ? " selected" : "") + ">" + esc(labelFn ? labelFn(v) : v) + "</option>"; }).join("");
    }
    function render() {
      var rows = linkRows();
      var domains = {}; rows.forEach(function (r) { if (r.reg) domains[r.reg] = (domains[r.reg] || 0) + 1; });
      var statuses = {}; FH.data.getTasks().forEach(function (x) { statuses[x.status] = 1; });
      var admin = ctx.user.role === "admin";
      root.innerHTML = head(t("links.title"), t("links.count", { n: rows.length }), '<button type="button" class="btn btn-secondary btn-sm" data-export="csv">' + U.icon("download", "icon-sm") + "<span>CSV</span></button>" +
        '<button type="button" class="btn btn-secondary btn-sm" data-export="json">' + U.icon("download", "icon-sm") + "<span>JSON</span></button>" +
        '<button type="button" class="btn btn-secondary btn-sm" data-export="print">' + U.icon("printer", "icon-sm") + "<span>" + esc(t("links.print")) + "</span></button>") +
        '<p class="t-meta">' + esc(t("links.intro")) + "</p>" +
        '<div class="filterbar" role="search"><label class="search"><span class="sr-only">' + esc(t("filter.search")) + "</span>" + U.icon("search", "icon-sm") + '<input type="search" id="l-q" value="' + esc(f.q) + '" placeholder="' + esc(t("links.searchPlaceholder")) + '" autocomplete="off"></label>' +
        '<select class="select" id="l-market" aria-label="' + esc(t("common.market")) + '">' + options(["MY", "SG"], f.market, function (m) { return t("market." + m); }, "filter.allMarkets") + "</select>" +
        '<select class="select" id="l-status" aria-label="' + esc(t("col.status")) + '">' + options(Object.keys(statuses).sort().concat(["__dev", "__archived"]), f.status, function (v) { return v === "__archived" ? t("filter.archivedWebsites") : v === "__dev" ? t("filter.underDev") : v; }, "filter.builtOnly") + "</select>" +
        '<select class="select" id="l-health" aria-label="' + esc(t("links.health")) + '">' + options(HEALTH.concat(["invalid"]), f.health, function (k) { return t("vstate." + k); }, "links.allHealth") + "</select>" +
        '<select class="select" id="l-dstate" aria-label="' + esc(t("links.domainState")) + '">' + options(DOMAIN_STATES.concat(["invalid"]), f.domainState, function (k) { return t("dstate." + k); }, "links.allDomainStates") + "</select>" +
        '<select class="select select-wide" id="l-domain" aria-label="' + esc(t("filter.domain")) + '">' + options(Object.keys(domains).sort(function (a, b) { return domains[b] - domains[a]; }), f.domain, function (d) { return d + " (" + domains[d] + ")"; }, "filter.allDomains") + "</select>" +
        '<div class="filterbar-end"><select id="l-sort" class="select" aria-label="' + esc(t("filter.sort")) + '">' + ["updated", "name", "domain", "status", "health"].map(function (k) { return '<option value="' + k + '"' + (f.sort === k ? " selected" : "") + ">" + esc(t("links.sort." + k)) + "</option>"; }).join("") + "</select>" +
        '<button type="button" class="btn btn-ghost btn-sm" id="l-reset">' + esc(t("filter.clear")) + "</button></div></div>" +
        '<div id="l-results"></div>' + (admin ? '<p class="t-meta">' + esc(t("links.adminNote")) + "</p>" : "");
      refs.results = root.querySelector("#l-results");
      bind(); renderResults();
    }
    function renderResults() {
      var list = filtered(), per = Number(FH.storage.read(FH.storage.KEYS.PAGE_SIZE)) || 50;
      var pages = Math.max(1, Math.ceil(list.length / per)); if (f.page > pages) f.page = pages;
      var slice = list.slice((f.page - 1) * per, f.page * per);
      var count = root.querySelector(".result-count"); if (count) count.textContent = t("links.count", { n: list.length });
      refs.results.innerHTML = !list.length ? '<div class="empty">' + U.icon("link") + "<strong>" + esc(t("links.empty")) + "</strong></div>" :
        '<div class="table-wrap"><table class="dir-table links-table"><thead><tr><th>' + esc(t("col.product")) + "</th><th>" + esc(t("common.market")) + "</th><th>" + esc(t("links.url")) + "</th><th>" + esc(t("filter.domain")) + "</th><th>" + esc(t("col.status")) + "</th><th>" + esc(t("links.health")) + "</th><th>" + esc(t("col.updated")) + "</th></tr></thead><tbody>" +
        slice.map(function (r) {
          var open = r.mk.verify && r.mk.verify.https_url ? r.mk.verify.https_url : r.url;
          return "<tr><td class=\"c-product\"><a class=\"link\" href=\"" + esc(U.buildUrl("task-details.html", { id: r.task.id, market: r.market })) + "\">" + esc(r.task.name) + '</a><span class="t-meta t-mono">' + esc(r.task.id) + "</span></td>" +
            '<td><span class="mkt-pill">' + esc(r.market) + "</span></td>" +
            '<td class="c-url">' + (r.invalid ? '<span class="t-meta">' + esc(t("links.invalidValue")) + "</span>" : '<a class="link t-mono" href="' + esc(open) + '" target="_blank" rel="noopener noreferrer">' + esc(r.url.replace(/^https?:\/\//, "").replace(/\/$/, "")) + "</a>" + (/^http:/.test(r.url) ? ' <span class="chip">HTTP</span>' : "")) + "</td>" +
            '<td><span class="t-mono">' + esc(r.reg) + '</span><span class="dstate is-' + esc(r.domainState) + '">' + esc(t("dstate." + r.domainState)) + "</span></td>" +
            "<td>" + U.statusPill(r.task.status, r.task.status_color) + "</td>" +
            '<td title="' + esc(P.healthDetail(r.mk)) + '">' + (r.invalid ? '<span class="health is-fail">' + U.icon("alert", "icon-xs") + "<span>" + esc(t("health.invalid")) + "</span></span>" : P.healthBadge(r.mk)) + "</td>" +
            '<td class="c-date">' + esc(U.formatDate(r.task.date_updated)) + "</td></tr>";
        }).join("") + "</tbody></table></div>" + pager(f.page, pages);
      savePrefs("links", f);
    }
    function bind() {
      var deb = U.debounce(function () { f.q = root.querySelector("#l-q").value; f.page = 1; renderResults(); }, 200);
      root.querySelector("#l-q").addEventListener("input", deb);
      [["#l-market", "market"], ["#l-status", "status"], ["#l-health", "health"], ["#l-dstate", "domainState"], ["#l-domain", "domain"], ["#l-sort", "sort"]].forEach(function (p) {
        root.querySelector(p[0]).onchange = function (e) { f[p[1]] = e.target.value; f.page = 1; renderResults(); };
      });
      root.querySelector("#l-reset").onclick = function () { f = { q: "", market: "", status: "", domainState: "", health: "", domain: "", sort: "updated", page: 1 }; render(); };
      root.onclick = function (e) {
        var b = e.target.closest("[data-pg]"); if (b && !b.disabled) { f.page = Number(b.getAttribute("data-pg")); renderResults(); root.scrollIntoView({ block: "start" }); return; }
        var x = e.target.closest("[data-export]"); if (!x) return;
        var rows = exportRows(filtered()), kind = x.getAttribute("data-export");
        if (kind === "json") download("fliphub-website-links-" + stamp() + ".json", JSON.stringify({ exported_at: new Date().toISOString(), count: rows.length, links: rows }, null, 2), "application/json");
        else if (kind === "csv") { var cols = Object.keys(rows[0] || { task_id: 1 }); download("fliphub-website-links-" + stamp() + ".csv", "\ufeff" + [cols.join(",")].concat(rows.map(function (r) { return cols.map(function (c) { return csvCell(r[c]); }).join(","); })).join("\n"), "text/csv;charset=utf-8"); }
        else printRows(rows);
      };
    }
    function printRows(rows) {
      var w = window.open("", "_blank", "noopener=no"); if (!w) { U.toast(t("links.popupBlocked"), "error"); return; }
      w.document.write("<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>FlipHub website links</title><style>body{font:12px system-ui,sans-serif;margin:24px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:4px 6px;text-align:left;vertical-align:top}th{background:#f3f4f6}</style></head><body><h1>FlipHub — " + esc(t("links.title")) + "</h1><p>" + esc(new Date().toLocaleString()) + " · " + rows.length + "</p><table><thead><tr><th>Product</th><th>Status</th><th>Market</th><th>URL</th><th>Domain</th><th>Website</th></tr></thead><tbody>" +
        rows.map(function (r) { return "<tr><td>" + esc(r.product) + "</td><td>" + esc(r.clickup_status) + "</td><td>" + esc(r.market) + "</td><td>" + esc(r.url) + "</td><td>" + esc(r.domain) + " (" + esc(r.domain_state) + ")</td><td>" + esc(r.website_status + (r.reason ? " · " + r.reason : "")) + "</td></tr>"; }).join("") + "</tbody></table></body></html>");
      w.document.close(); w.focus(); setTimeout(function () { w.print(); }, 300);
    }
    waitData(root, ctx, t("links.title"), render);
    return { onData: function (e) { if (e.type === "data") { if (e.first) render(); else renderResults(); } }, onLang: function () { if (FH.data.getState().loaded) render(); } };
  }

  /* =========================================================================================================
     Customer View — authenticated demonstration of the customer catalogue (not public).
     ========================================================================================================= */
  function mountCustomerView(root) {
    var st = { data: null, error: null, q: "", cat: "", market: "MY" };
    function load() { FH.data.getCustomerView().then(function (d) { st.data = d; st.error = null; }).catch(function (e) { st.error = e; }).then(render); }
    function render() {
      if (st.error) { root.innerHTML = head(t("cv.title")) + '<div class="note note-error">' + esc(U.errText(st.error)) + "</div>"; return; }
      if (!st.data) { root.innerHTML = head(t("cv.title")) + U.skeletonRows(4); return; }
      var cats = {}; st.data.products.forEach(function (p) { if (p.category) cats[p.category] = 1; });
      var q = st.q.trim().toLowerCase();
      var list = st.data.products.filter(function (p) { return p.markets[st.market] && (!st.cat || p.category === st.cat) && (!q || p.name.toLowerCase().indexOf(q) >= 0); });
      root.innerHTML = '<div class="cv-banner">' + U.icon("eye", "icon-sm") + "<span>" + esc(t("cv.banner")) + (typeof st.data.publishedCount === "number" ? " " + esc(t("cv.published", { n: st.data.publishedCount })) : "") + "</span></div>" + head(t("cv.title"), t("cv.count", { n: list.length })) +
        '<div class="filterbar" role="search"><label class="search">' + U.icon("search", "icon-sm") + '<input type="search" id="cv-q" value="' + esc(st.q) + '" placeholder="' + esc(t("cv.search")) + '" aria-label="' + esc(t("cv.search")) + '"></label>' +
        '<select class="select" id="cv-cat" aria-label="' + esc(t("cv.category")) + '"><option value="">' + esc(t("cv.allCategories")) + "</option>" + Object.keys(cats).sort().map(function (c) { return '<option' + (c === st.cat ? " selected" : "") + ">" + esc(c) + "</option>"; }).join("") + "</select>" +
        '<div class="seg" role="group"><button type="button" class="seg-btn' + (st.market === "MY" ? " is-active" : "") + '" data-cv-m="MY">' + esc(t("market.MY")) + '</button><button type="button" class="seg-btn' + (st.market === "SG" ? " is-active" : "") + '" data-cv-m="SG">' + esc(t("market.SG")) + "</button></div></div>" +
        (list.length ? '<div class="g-grid cv-grid">' + list.map(function (p) {
          var m = p.markets[st.market], img = U.sameOriginPath(m.thumb_url || m.hero_url);
          return '<article class="g-card cv-card"><div class="g-media">' + (img ? '<img class="hero-img" src="' + esc(img) + '" alt="' + esc(p.name) + '" loading="lazy" decoding="async" data-hero-img>' : P.heroPlaceholder ? "" : "") + (img ? "" : '<div class="hero-ph is-na" role="img" aria-label="' + esc(t("cv.noImage")) + '">' + U.icon("image") + "</div>") + '</div><div class="g-body"><h3 class="g-title">' + esc(p.name) + "</h3>" + (p.category ? '<span class="chip">' + esc(p.category) + "</span>" : "") +
            '</div><div class="g-foot"><a class="btn btn-primary btn-sm btn-block" href="' + esc(m.url) + '" target="_blank" rel="noopener noreferrer">' + U.icon("external", "icon-sm") + "<span>" + esc(t("cv.visit")) + "</span></a></div></article>";
        }).join("") + "</div>" : '<div class="empty">' + U.icon("package") + "<strong>" + esc(t("cv.empty")) + "</strong></div>");
      var qi = root.querySelector("#cv-q");
      qi.addEventListener("input", U.debounce(function () { st.q = qi.value; render(); var n = root.querySelector("#cv-q"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250));
      root.querySelector("#cv-cat").onchange = function (e) { st.cat = e.target.value; render(); };
      root.querySelectorAll("[data-cv-m]").forEach(function (b) { b.onclick = function () { st.market = b.getAttribute("data-cv-m"); render(); }; });
    }
    render(); load();
    return { onLang: render, onShow: load };
  }

  /* =========================================================================================================
     Domain Management (administrator) — approve / keep pending / block without a redeploy.
     ========================================================================================================= */
  function mountDomains(root, ctx) {
    var st = { data: null, error: null, filter: ctx.params.get("state") || "", q: "", busy: "" };
    function load() { return FH.data.admin.domains().then(function (d) { st.data = d; st.error = null; }).catch(function (e) { st.error = e; }).then(render); }
    function setState(domain, state) {
      st.busy = domain; render();
      FH.data.admin.setDomain(domain, state).then(function (d) { st.data = d; U.toast(t("domains.saved", { d: domain, s: t("dstate." + state) }), "ok"); setTimeout(function () { FH.data.checkVersion(); }, 1500); })
        .catch(function (e) { U.toast(U.errText(e), "error"); }).finally(function () { st.busy = ""; render(); });
    }
    function render() {
      if (st.error) { root.innerHTML = head(t("domains.title")) + '<div class="note note-error">' + esc(U.errText(st.error)) + "</div>"; return; }
      if (!st.data) { root.innerHTML = head(t("domains.title")) + U.skeletonRows(6); return; }
      var d = st.data, list = d.domains.slice();
      var c = { approved: 0, pending: 0, blocked: 0 }; list.forEach(function (x) { c[x.state] = (c[x.state] || 0) + 1; });
      var q = st.q.trim().toLowerCase();
      var shown = list.filter(function (x) { return (!st.filter || x.state === st.filter) && (!q || x.domain.indexOf(q) >= 0 || (x.hosts || []).join(" ").indexOf(q) >= 0); })
        .sort(function (a, b) { var o = { pending: 0, blocked: 1, approved: 2 }; return (o[a.state] - o[b.state]) || ((b.urls || 0) - (a.urls || 0)); });
      root.innerHTML = head(t("domains.title"), t("domains.count", { n: list.length }), '<button type="button" class="btn btn-secondary btn-sm" id="d-reload">' + U.icon("refresh", "icon-sm") + "<span>" + esc(t("common.reload")) + "</span></button>") +
        '<div class="metric-grid">' + metric(t("domains.total"), list.length, d.totals ? t("domains.totalsFoot", { urls: d.totals.urls, my: d.totals.my, sg: d.totals.sg }) : "") +
        metric(t("dstate.approved"), c.approved || 0, t("domains.approvedFoot"), "domains.html?state=approved") +
        metric(t("dstate.pending"), c.pending || 0, t("domains.pendingFoot"), "domains.html?state=pending", c.pending ? "is-warn" : "") +
        metric(t("dstate.blocked"), c.blocked || 0, "", "domains.html?state=blocked") + "</div>" +
        '<div class="note">' + esc(t("domains.safety")) + "</div>" +
        '<div class="filterbar"><label class="search">' + U.icon("search", "icon-sm") + '<input type="search" id="d-q" value="' + esc(st.q) + '" placeholder="' + esc(t("domains.search")) + '" aria-label="' + esc(t("domains.search")) + '"></label>' +
        '<div class="seg">' + ["", "pending", "approved", "blocked"].map(function (s) { return '<button type="button" class="seg-btn' + (st.filter === s ? " is-active" : "") + '" data-d-filter="' + s + '">' + esc(s ? t("dstate." + s) : t("common.all")) + "</button>"; }).join("") + "</div>" +
        '<form class="filterbar-end row-sm" id="d-add"><input class="input t-mono" name="domain" placeholder="example.com.my" aria-label="' + esc(t("domains.addLabel")) + '" autocomplete="off"><button type="submit" class="btn btn-primary btn-sm">' + esc(t("domains.approve")) + "</button></form></div>" +
        '<div class="table-wrap"><table class="dir-table"><thead><tr><th>' + esc(t("filter.domain")) + "</th><th>" + esc(t("domains.urls")) + "</th><th>MY</th><th>SG</th><th>" + esc(t("domains.rpk")) + "</th><th>" + esc(t("domains.discovered")) + "</th><th>" + esc(t("domains.verification")) + "</th><th>" + esc(t("domains.approval")) + "</th><th></th></tr></thead><tbody>" +
        shown.map(function (x) {
          var v = x.verification || {};
          var busy = st.busy === x.domain;
          return '<tr><td><strong class="t-mono">' + esc(x.domain) + "</strong>" + (x.built_in ? ' <span class="chip">' + esc(t("domains.builtIn")) + "</span>" : "") + (x.present === false ? ' <span class="chip">' + esc(t("domains.notPresent")) + "</span>" : "") + '<span class="t-meta">' + esc((x.hosts || []).slice(0, 3).join(", ")) + "</span></td>" +
            "<td>" + esc(x.urls || 0) + "</td><td>" + esc(x.my || 0) + "</td><td>" + esc(x.sg || 0) + "</td>" +
            '<td><a class="link" href="' + esc(U.buildUrl("links.html", { domain: x.domain, status: "RUNNING" })) + '">' + esc((x.running || 0) + " / " + (x.paused || 0) + " / " + (x.killed || 0)) + "</a></td>" +
            '<td class="c-date"><span>' + esc(x.first_seen ? U.formatDate(x.first_seen) : "—") + '</span><span class="t-meta">' + esc(x.last_seen ? t("domains.lastSeen") + " " + U.relativeTime(x.last_seen) : "") + "</span></td>" +
            '<td class="t-meta">' + (x.state === "approved" ? esc(t("domains.verSummary", { ok: (v.verified || 0) + (v.https_original || 0), failed: v.failed || 0, pending: v.pending || 0 })) : esc(t("domains.notFetched"))) + "</td>" +
            '<td><span class="dstate is-' + esc(x.state) + '">' + esc(t("dstate." + x.state)) + "</span>" + (x.decision && x.decision.at ? '<span class="t-meta">' + esc(U.formatDate(x.decision.at)) + "</span>" : "") + "</td>" +
            '<td class="c-actions">' + (x.built_in ? "" : ["approved", "pending", "blocked"].filter(function (s) { return s !== x.state; }).map(function (s) { return '<button type="button" class="btn btn-xs ' + (s === "approved" ? "btn-primary" : "btn-secondary") + '" data-d-set="' + esc(s) + '" data-d="' + esc(x.domain) + '"' + (busy ? " disabled" : "") + ">" + esc(t("domains.to." + s)) + "</button>"; }).join(" ")) + "</td></tr>";
        }).join("") + "</tbody></table></div>" +
        '<p class="t-meta">' + esc(t("domains.psl", { v: d.pslVersion || "—" })) + (d.builtAt ? " · " + esc(t("domains.builtAt")) + " " + esc(U.relativeTime(d.builtAt)) : "") + "</p>";
      root.querySelector("#d-reload").onclick = load;
      var qi = root.querySelector("#d-q"); qi.addEventListener("input", U.debounce(function () { st.q = qi.value; render(); var n = root.querySelector("#d-q"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250));
      root.querySelectorAll("[data-d-filter]").forEach(function (b) { b.onclick = function () { st.filter = b.getAttribute("data-d-filter"); ctx.replaceQuery && ctx.replaceQuery({ state: st.filter || null }); render(); }; });
      root.querySelectorAll("[data-d-set]").forEach(function (b) { b.onclick = function () {
        var s = b.getAttribute("data-d-set"), dom = b.getAttribute("data-d");
        if (s === "approved" && !window.confirm(t("domains.confirmApprove", { d: dom }))) return;
        setState(dom, s);
      }; });
      root.querySelector("#d-add").onsubmit = function (e) { e.preventDefault(); var v = String(e.target.elements.domain.value || "").trim().toLowerCase(); if (!v) return; if (window.confirm(t("domains.confirmApprove", { d: v }))) setState(v, "approved"); };
    }
    render(); load();
    return { onLang: render, onShow: load };
  }

  /* =========================================================================================================
     Team: dynamic employee directory (administrator) added below the existing Team page.
     ========================================================================================================= */
  var GROUPS = ["known_marketer", "known_website_team", "other"];
  function directoryPanel(box) {
    var st = { data: null, error: null, open: "" };
    function load() { FH.data.admin.people().then(function (d) { st.data = d; st.error = null; }).catch(function (e) { st.error = e; }).then(render); }
    function card(p) {
      var open = st.open === p.key;
      return '<article class="person-card' + (open ? " is-open" : "") + '"><button type="button" class="person-head" data-p-open="' + esc(p.key) + '" aria-expanded="' + open + '"><span class="avatar">' + esc(U.initials(p.alias || p.name)) + '</span><span class="min-w-0"><strong class="truncate">' + esc(p.alias || p.name) + "</strong>" +
        '<span class="t-meta">' + esc(t("people.summary", { tasks: p.tasks, sites: p.websites, run: p.running })) + "</span></span>" + (p.employment === "unconfirmed" ? '<span class="chip">' + esc(t("people.unconfirmed")) + "</span>" : "") + "</button>" +
        (open ? '<div class="person-body"><dl class="field-grid compact">' +
          [["people.running", p.running], ["people.paused", p.paused], ["people.killed", p.killed], ["MY", p.my], ["SG", p.sg], ["people.lastUpdated", p.last_updated ? U.formatDate(p.last_updated) : "—"]].map(function (r) { return "<div><dt>" + esc(r[0].indexOf(".") > 0 ? t(r[0]) : r[0]) + "</dt><dd>" + esc(r[1]) + "</dd></div>"; }).join("") + "</dl>" +
          (p.niches.length ? '<p class="t-meta">' + esc(t("people.categories")) + ": " + esc(p.niches.map(function (n) { return n.niche + " (" + n.count + ")"; }).join(", ")) + "</p>" : "") +
          '<p class="t-meta t-mono">ClickUp ID: ' + esc(p.ids.join(", ") || "—") + (p.display_names && p.display_names.length > 1 ? " · " + esc(p.display_names.join(" / ")) : "") + "</p>" +
          '<div class="row-sm"><a class="btn btn-secondary btn-xs" href="' + esc(U.buildUrl("tasks.html", { q: p.name.split(" ")[0] })) + '">' + esc(t("people.viewTasks")) + "</a></div>" +
          (p.ids.length ? '<form class="row-sm" data-p-form="' + esc(p.ids[0]) + '"><input class="input" name="alias" maxlength="60" placeholder="' + esc(t("people.alias")) + '" value="' + esc(p.alias || "") + '"><select class="select" name="group"><option value="">' + esc(t("people.autoGroup")) + '</option><option value="marketer">' + esc(t("people.g.known_marketer")) + '</option><option value="website_team">' + esc(t("people.g.known_website_team")) + '</option><option value="other">' + esc(t("people.g.other")) + '</option></select><button type="submit" class="btn btn-primary btn-xs">' + esc(t("common.save")) + "</button></form>" : "") + "</div>" : "") + "</article>";
    }
    function render() {
      if (st.error) { box.innerHTML = '<div class="note note-warn">' + esc(U.errText(st.error)) + "</div>"; return; }
      if (!st.data) { box.innerHTML = U.skeletonRows(3); return; }
      var d = st.data;
      box.innerHTML = '<section class="panel"><div class="panel-head"><h3>' + esc(t("people.title")) + '</h3><span class="chip">' + esc(t("role.admin")) + '</span></div><div class="panel-body stack-12"><p class="t-meta">' + esc(t("people.note")) + "</p>" +
        GROUPS.map(function (g) {
          var list = d.people.filter(function (p) { return p.group === g; }).sort(function (a, b) { return b.tasks - a.tasks || (a.name < b.name ? -1 : 1); });
          return list.length ? '<h4 class="people-group">' + esc(t("people.g." + g)) + ' <span class="count-pill">' + list.length + '</span></h4><div class="people-grid">' + list.map(card).join("") + "</div>" : "";
        }).join("") +
        '<p class="t-meta">' + esc(t("people.unassigned", { a: d.unassigned.native, w: d.unassigned.website })) + "</p></div></section>";
      box.querySelectorAll("[data-p-open]").forEach(function (b) { b.onclick = function () { st.open = st.open === b.getAttribute("data-p-open") ? "" : b.getAttribute("data-p-open"); render(); }; });
      box.querySelectorAll("[data-p-form]").forEach(function (f) {
        var p = d.people.find(function (x) { return x.ids[0] === f.getAttribute("data-p-form"); });
        if (p && p.group !== "known_marketer" && p.group !== "known_website_team") f.elements.group.value = "";
        f.onsubmit = function (e) { e.preventDefault(); FH.data.admin.setPerson(f.getAttribute("data-p-form"), f.elements.alias.value, f.elements.group.value).then(function (r) { st.data = r; U.toast(t("common.saved"), "ok"); render(); }).catch(function (err) { U.toast(U.errText(err), "error"); }); };
      });
    }
    render(); load();
    return { reload: load, render: render };
  }

  /* =========================================================================================================
     Notifications (administrator) — shown on the dashboard; deduplicated by the Worker.
     ========================================================================================================= */
  function noteText(n) {
    var key = "notify." + n.kind;
    return t(key, { name: n.name || n.task_id || "", from: n.from || "—", to: n.to || "—", domain: n.domain || "", market: n.market || "", count: n.count || 0, reason: n.reason || "" });
  }
  function notificationsPanel(box) {
    var st = { data: null, all: false };
    function load() { FH.data.admin.notifications().then(function (d) { st.data = d; render(); }).catch(function () { box.innerHTML = ""; }); }
    function render() {
      var d = st.data; if (!d) { box.innerHTML = ""; return; }
      var items = st.all ? d.items : d.items.slice(0, 8);
      box.innerHTML = '<section class="panel notify-panel"><div class="panel-head"><h3>' + U.icon("bell", "icon-sm") + " " + esc(t("notify.title")) + (d.unread ? ' <span class="count-pill">' + d.unread + "</span>" : "") + '</h3><div class="row-sm">' + (d.unread ? '<button type="button" class="btn btn-ghost btn-xs" data-n-all>' + esc(t("notify.markAll")) + "</button>" : "") + "</div></div>" +
        (items.length ? '<ul class="list notify-list">' + items.map(function (n) {
          var href = n.task_id ? U.buildUrl("task-details.html", { id: n.task_id, market: n.market || null }) : n.domain ? U.buildUrl("domains.html", { state: "pending" }) : "";
          return '<li class="list-item' + (n.read ? "" : " is-unread") + '"><span class="notify-dot" aria-hidden="true"></span><span class="min-w-0">' + (href ? '<a class="link" href="' + esc(href) + '" data-n-id="' + esc(n.id) + '">' + esc(noteText(n)) + "</a>" : esc(noteText(n))) + '<span class="t-meta">' + esc(U.relativeTime(n.at)) + "</span></span></li>";
        }).join("") + "</ul>" : '<div class="panel-empty t-meta">' + esc(t("notify.empty")) + "</div>") +
        '<div class="panel-foot t-meta">' + esc(d.startedAt ? t("notify.since", { d: U.formatDate(d.startedAt) }) : t("notify.notStarted")) + (d.items.length > 8 ? ' · <button type="button" class="link" data-n-more>' + esc(st.all ? t("notify.less") : t("notify.more", { n: d.items.length })) + "</button>" : "") + "</div></section>";
      var all = box.querySelector("[data-n-all]"); if (all) all.onclick = function () { FH.data.admin.markRead().then(function (r) { st.data = r; render(); }); };
      var more = box.querySelector("[data-n-more]"); if (more) more.onclick = function () { st.all = !st.all; render(); };
      box.querySelectorAll("[data-n-id]").forEach(function (a) { a.addEventListener("click", function () { FH.data.admin.markRead(a.getAttribute("data-n-id")).catch(function () {}); }); });
    }
    load();
    return { reload: load, render: render };
  }

  /* ---------------- wrappers around existing pages (behaviour kept; panels added for the administrator) ---------------- */
  function wrapWithPanel(name, place, factory) {
    var def = FH.pages[name]; if (!def) return;
    var orig = def.mount;
    def.mount = function (root, ctx) {
      var res = orig(root, ctx) || {};
      if (ctx.user.role !== "admin") return res;
      var box = document.createElement("div"); box.className = "fh23-panel";
      var panel = null;
      function attach() { if (!box.isConnected) { if (place === "top") root.insertBefore(box, root.querySelector(".page-head") ? root.querySelector(".page-head").nextSibling : root.firstChild); else root.appendChild(box); } if (panel) panel.render(); }
      panel = factory(box);
      attach();
      // The page re-renders its own content (innerHTML) when data arrives; put the panel back each time.
      var obs = new MutationObserver(function () { if (!box.isConnected && root.querySelector(".page-head")) { obs.disconnect(); attach(); obs.observe(root, { childList: true }); } });
      obs.observe(root, { childList: true });
      var wrapped = Object.assign({}, res);
      ["onData", "onLang", "onShow"].forEach(function (k) { wrapped[k] = function () { var r = res[k] ? res[k].apply(res, arguments) : undefined; attach(); if (k === "onShow" && panel.reload) panel.reload(); return r; }; });
      wrapped.destroy = function () { obs.disconnect(); if (res.destroy) return res.destroy.apply(res, arguments); };
      return wrapped;
    };
  }

  Object.assign(FH.pages = FH.pages || {}, {
    links: { title: "links.title", keepAlive: true, mount: mountLinks },
    "customer-view": { title: "cv.title", mount: mountCustomerView },
    domains: { title: "domains.title", roles: ["admin"], mount: mountDomains }
  });
  /* 2.3.3: the Team page renders the directory itself (Marketers / Website Production / Other discovered). */
  wrapWithPanel("dashboard", "top", notificationsPanel);
})(window);
