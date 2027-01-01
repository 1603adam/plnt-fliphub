/* PLNT FlipHub 2.4.2 — simplified shared employee application shell.
   History API routing, keep-alive pages, compact collapsible sidebar, sync indicator,
   immediate language switching, legacy bookmark redirects, and revoked-session handling. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util;
  var CFG = window.FLIPHUB_CONFIG || {};
  function t(key, vars) { return FH.i18n.t(key, vars); }
  function esc(v) { return U.escapeHtml(v); }
  var ALL = ["admin", "marketer", "website_team"];
  var PORTAL_URL = CFG.publicPortalUrl || "https://plnt-fliphub-public.1603adam.workers.dev/";

  var ROUTES = {
    "/": "gallery", "/index.html": "gallery", "/dashboard.html": "dashboard", "/websites.html": "websites", "/tasks.html": "tasks",
    "/task-details.html": "task-details", "/team.html": "team", "/compare.html": "compare", "/preview.html": "preview",
    "/resources.html": "resources", "/settings.html": "settings", "/integration.html": "integration", "/assets.html": "assets",
    "/links.html": "links", "/customer-view.html": "customer-view", "/domains.html": "domains", "/messages.html": "messages"
  };
  var LEGACY_REDIRECTS = {
    assets: { page: "websites", query: { images: "1" }, roles: ["admin"] },
    links: { page: "websites", query: { view: "compact" }, roles: ALL },
    integration: { page: "settings", query: { tab: "sync" }, roles: ["admin"] },
    domains: { page: "settings", query: { tab: "domains" }, roles: ["admin"] },
    resources: { page: "settings", query: { tab: "general" }, roles: ALL },
    "customer-view": { external: PORTAL_URL, roles: ALL }
  };
  var PATHS = { gallery: "index.html", dashboard: "dashboard.html", websites: "websites.html", tasks: "tasks.html", "task-details": "task-details.html", team: "team.html", messages: "messages.html", compare: "compare.html", preview: "preview.html", resources: "resources.html", settings: "settings.html", integration: "integration.html", assets: "assets.html", links: "links.html", "customer-view": "customer-view.html", domains: "domains.html" };

  var NAV = [
    { label: "nav.group.workspace", items: [
      { id: "dashboard", icon: "home", label: "page.dashboard" },
      { id: "websites", icon: "globe", label: "page.websites" },
      { id: "compare", icon: "columns", label: "nav.compare" },
      { id: "tasks", icon: "layers", label: "page.tasks" },
      { id: "team", icon: "users", label: "page.team" },
      { id: "messages", icon: "message", label: "page.messages" }
    ]},
    { label: "nav.group.admin", items: [
      { id: "settings", icon: "settings", label: "page.settings" }
    ]},
    { label: "nav.group.external", items: [
      { id: "portal", icon: "external", label: "nav.customerPortal", href: PORTAL_URL, external: true }
    ]}
  ];
  var ACTIVE_NAV = { "task-details": "tasks", preview: "websites", gallery: "websites" };
  var pages = FH.pages = FH.pages || {};
  var shell = { user: null, app: null, current: null, cache: Object.create(null), syncTimer: null, unsub: null, collapsed: false };

  function roleOk(page) {
    var redir = LEGACY_REDIRECTS[page];
    if (redir) return Boolean(shell.user && (redir.roles || ALL).indexOf(shell.user.role) >= 0);
    var def = pages[page];
    return Boolean(def && shell.user && (def.roles || ALL).indexOf(shell.user.role) >= 0);
  }
  function routeFor(href) {
    var url;
    try { url = new URL(href, window.location.href); } catch (e) { return null; }
    if (url.origin !== window.location.origin) return null;
    var page = ROUTES[url.pathname];
    if (!page || (!pages[page] && !LEGACY_REDIRECTS[page])) return null;
    return { page: page, url: url, params: url.searchParams };
  }
  function titleFor(page) { var def = pages[page]; return def ? t(def.title) : "FlipHub"; }

  /* ---------------- chrome ---------------- */
  function navHtml(active) {
    var admin = shell.user.role === "admin";
    return NAV.map(function (group) {
      var groupLabel = group.label === "nav.group.admin" && !admin ? "nav.group.preferences" : group.label;
      var inner = group.items.map(function (item) {
        if (item.external) {
          return '<a class="side-link" href="' + esc(item.href) + '" target="_blank" rel="noopener noreferrer" title="' + esc(t(item.label)) + '">' + U.icon(item.icon, "icon-sm") + "<span>" + esc(t(item.label)) + "</span></a>";
        }
        if (!pages[item.id] || !roleOk(item.id)) return "";
        var isAct = active === item.id;
        return '<a class="side-link' + (isAct ? " is-active" : "") + '" href="' + PATHS[item.id] + '" data-nav="' + item.id + '" title="' + esc(t(item.label)) + '"' + (isAct ? ' aria-current="page"' : "") + ">" + U.icon(item.icon, "icon-sm") + "<span>" + esc(t(item.label)) + "</span>" + (item.id === "messages" && FH.messages ? FH.messages.badgeHtml() : "") + "</a>";
      }).join("");
      return inner ? '<div class="nav-group"><div class="nav-group-label">' + esc(t(groupLabel)) + "</div>" + inner + "</div>" : "";
    }).join("");
  }
  function applyCollapsed() {
    var el = shell.app && shell.app.querySelector(".app-shell");
    if (el) el.classList.toggle("is-collapsed", Boolean(shell.collapsed));
  }
  function renderChrome() {
    var user = shell.user;
    shell.collapsed = FH.storage.read("fliphub.sidebarCollapsed") === "1";
    shell.app.innerHTML = '<div class="app-shell' + (shell.collapsed ? " is-collapsed" : "") + '"><div class="side-backdrop" id="side-backdrop"></div>' +
      '<aside class="sidebar" id="sidebar" aria-label="' + esc(t("nav.menu")) + '"><div class="sidebar-head">' + FH.app.brandHtml("dashboard.html") + '<button type="button" class="icon-btn side-collapse" id="side-collapse" title="' + esc(t("nav.collapse")) + '" aria-label="' + esc(t("nav.collapse")) + '">' + U.icon("chevronLeft", "icon-sm") + '</button><button type="button" class="icon-btn side-close" id="side-close" aria-label="' + esc(t("common.close")) + '">' + U.icon("x", "icon-sm") + "</button></div>" +
      '<nav class="sidebar-nav" id="sidebar-nav"></nav>' +
      '<div class="sidebar-foot"><div class="user-chip"><span class="avatar">' + esc(U.initials(user.name)) + '</span><span class="min-w-0"><strong class="truncate">' + esc(user.name) + '</strong><span class="truncate t-meta">' + esc(FH.auth.roleLabel(user.role)) + '</span></span><button type="button" class="icon-btn" id="side-logout" title="' + esc(t("login.logout")) + '" aria-label="' + esc(t("login.logout")) + '">' + U.icon("logout", "icon-sm") + "</button></div></div></aside>" +
      '<div class="main"><header class="topbar"><div class="topbar-left"><button type="button" class="icon-btn menu-btn" id="menu-btn" aria-label="' + esc(t("nav.menu")) + '">' + U.icon("menu", "icon-sm") + '</button><h1 class="topbar-title truncate" id="topbar-title"></h1></div>' +
      '<div class="topbar-right"><div class="sync" id="sync" role="status" aria-live="polite"></div><div class="hide-sm" id="lang-slot">' + FH.app.languageButtons() + '</div><div class="popover-anchor"><button type="button" class="icon-btn" id="theme-btn" aria-label="' + esc(t("nav.appearance")) + '" aria-expanded="false">' + U.icon("palette", "icon-sm") + '</button><div class="popover" id="theme-pop" hidden></div></div></div></header>' +
      '<main class="content" id="content" tabindex="-1"></main></div></div>';
    var sidebar = shell.app.querySelector("#sidebar"), backdrop = shell.app.querySelector("#side-backdrop");
    function side(open) { sidebar.classList.toggle("is-open", open); backdrop.classList.toggle("is-open", open); }
    shell.app.querySelector("#menu-btn").onclick = function () { side(true); };
    shell.app.querySelector("#side-close").onclick = function () { side(false); };
    shell.app.querySelector("#side-collapse").onclick = function () { shell.collapsed = !shell.collapsed; FH.storage.write("fliphub.sidebarCollapsed", shell.collapsed ? "1" : "0"); applyCollapsed(); };
    backdrop.onclick = function () { side(false); };
    shell.closeSidebar = function () { side(false); };
    shell.app.querySelector("#side-logout").onclick = FH.auth.signOut;
    var pop = shell.app.querySelector("#theme-pop"), btn = shell.app.querySelector("#theme-btn");
    pop.innerHTML = FH.theme.renderPanelHtml(); FH.theme.bindPanel(pop);
    btn.onclick = function (e) { e.stopPropagation(); pop.hidden = !pop.hidden; btn.setAttribute("aria-expanded", String(!pop.hidden)); };
    document.addEventListener("click", function (e) { if (!pop.hidden && !pop.contains(e.target) && !btn.contains(e.target)) { pop.hidden = true; btn.setAttribute("aria-expanded", "false"); } });
    shell.content = shell.app.querySelector("#content");
    renderSync();
  }
  function updateChrome(page) {
    var nav = shell.app.querySelector("#sidebar-nav");
    if (nav) nav.innerHTML = navHtml(ACTIVE_NAV[page] !== undefined ? ACTIVE_NAV[page] : page);
    var title = shell.app.querySelector("#topbar-title");
    if (title) title.textContent = titleFor(page);
    document.title = titleFor(page) + " — PLNT FlipHub";
  }

  /* ---------------- sync indicator ---------------- */
  function renderSync() {
    var el = shell.app && shell.app.querySelector("#sync");
    if (!el) return;
    var s = FH.data.getState(), meta = s.meta || {}, conn = s.connection;
    var cls = "is-ok", main = "", sub = "";
    var synced = meta.syncedAt;
    if (conn === "loading" || conn === "updating") { cls = "is-busy"; main = t("sync.updating"); sub = synced ? t("sync.updatedAgo", { time: U.relativeTime(synced) }) : ""; }
    else if (conn === "initializing") { cls = "is-busy"; main = t("sync.initializing"); }
    else if (conn === "interrupted" || conn === "error") { cls = "is-off"; main = t("sync.interrupted"); sub = synced ? t("sync.showingFrom", { time: U.formatTime(synced) }) : ""; }
    else if (meta.state === "stale" || meta.state === "degraded") { cls = "is-stale"; main = t("sync.lastAvailable"); sub = synced ? t("sync.updatedAgo", { time: U.relativeTime(synced) }) : ""; }
    else if (synced) { cls = "is-ok"; var ago = Date.now() - Date.parse(synced) < 90000; main = t("sync.connected"); sub = ago ? t("sync.updatedJustNow") : t("sync.updatedAgo", { time: U.relativeTime(synced) }); }
    else { cls = "is-busy"; main = t("sync.connecting"); }
    var next = meta.nextSyncAt && cls !== "is-off" ? t("sync.next", { time: U.formatTime(meta.nextSyncAt) }) : "";
    var tip = [main, sub, synced ? t("sync.lastSuccess") + ": " + U.formatDateTime(synced) : "", next, meta.lastError ? t("sync.lastError") + ": " + meta.lastError.code : ""].filter(Boolean).join("\n");
    el.className = "sync " + cls;
    el.title = tip;
    el.innerHTML = '<span class="sync-dot" aria-hidden="true"></span><span class="sync-text"><strong>' + esc(main) + "</strong>" + (sub ? '<span class="sync-sub">' + esc(sub) + "</span>" : "") + "</span>" + (next ? '<span class="sync-next hide-md">' + esc(next) + "</span>" : "");
  }

  /* ---------------- page lifecycle ---------------- */
  function ctxFor(page, params) {
    return {
      user: shell.user, page: page, params: params,
      navigate: navigate, requireData: requireData, href: function (p, q) { return U.buildUrl(PATHS[p] || p, q || {}); },
      replaceQuery: function (query) {
        if (!shell.current || shell.current.page !== page) return;
        var qs = new URLSearchParams();
        Object.keys(query || {}).forEach(function (k) { if (query[k] !== undefined && query[k] !== null && query[k] !== "") qs.set(k, String(query[k])); });
        // 2.6.5: keep active task workspace query parameters when a background list updates its URL.
        if (FH.taskModal && FH.taskModal.isOpen && FH.taskModal.isOpen()) {
          var cur = new URLSearchParams(window.location.search);
          if (cur.has("task") && !qs.has("task")) qs.set("task", cur.get("task"));
          if (cur.has("taskMarket") && !qs.has("taskMarket")) qs.set("taskMarket", cur.get("taskMarket"));
        }
        var url = window.location.pathname + (qs.toString() ? "?" + qs.toString() : "");
        if (url === window.location.pathname + window.location.search) return;
        try { history.replaceState(Object.assign({}, history.state || {}, { fh: true }), "", url); } catch (e) {}
      }
    };
  }
  var dataStarted = null;
  function requireData() {
    if (!dataStarted) dataStarted = FH.data.start().catch(function (err) { dataStarted = null; throw err; });
    return dataStarted;
  }
  function hideCurrent() {
    var cur = shell.current;
    if (!cur) return;
    cur.scrollY = window.scrollY;
    if (cur.instance && cur.instance.onHide) { try { cur.instance.onHide(); } catch (e) {} }
    if (cur.keepAlive) cur.el.hidden = true;
    else {
      if (cur.instance && cur.instance.destroy) { try { cur.instance.destroy(); } catch (e) {} }
      if (cur.el.parentNode) cur.el.parentNode.removeChild(cur.el);
      delete shell.cache[cur.page];
    }
    shell.current = null;
  }
  function show(route, opts) {
    opts = opts || {};
    U.closeMenu(); U.closeModal();
    if (shell.closeSidebar) shell.closeSidebar();
    var page = route.page;
    if (!roleOk(page)) { hideCurrent(); renderForbidden(); updateChrome(page); return; }
    var redir = LEGACY_REDIRECTS[page];
    if (redir) {
      if (redir.external) { window.location.replace(redir.external); return; }
      var q = Object.assign({}, redir.query || {});
      if (route.params) route.params.forEach(function (v, k) { if (!q[k]) q[k] = v; });
      navigate(U.buildUrl(PATHS[redir.page] || "websites.html", q), { replace: true });
      return;
    }
    var def = pages[page];
    var cached = shell.cache[page];
    if (shell.current && shell.current.page === page && cached) {
      if (cached.instance.onShow) cached.instance.onShow(route.params, { sameRoute: true });
      updateChrome(page);
      return;
    }
    hideCurrent();
    var forbidden = shell.content.querySelector(".page-forbidden"); if (forbidden) forbidden.remove();
    if (cached && def.keepAlive) {
      cached.el.hidden = false;
      shell.current = cached;
      updateChrome(page);
      if (cached.langDirty && cached.instance.onLang) { cached.langDirty = false; cached.instance.onLang(); }
      if (cached.instance.onShow) cached.instance.onShow(route.params, { restored: true, dataDirty: cached.dataDirty });
      cached.dataDirty = false;
      window.scrollTo(0, opts.pop ? cached.scrollY || 0 : (route.params.toString() ? 0 : cached.scrollY || 0));
      return;
    }
    var el = document.createElement("section");
    el.className = "page page-" + page;
    el.setAttribute("data-page-root", page);
    shell.content.appendChild(el);
    var entry = { page: page, el: el, keepAlive: Boolean(def.keepAlive), instance: null, scrollY: 0 };
    shell.cache[page] = entry; shell.current = entry;
    updateChrome(page);
    window.scrollTo(0, 0);
    try { entry.instance = def.mount(el, ctxFor(page, route.params)) || {}; }
    catch (err) { if (window.console) console.error(err); el.innerHTML = '<div class="empty">' + U.icon("alert") + "<h2>" + esc(t("error.generic")) + "</h2></div>"; entry.instance = {}; }
  }
  function navigate(href, opts) {
    opts = opts || {};
    /* 2.5.0 (corrected): a page with unsaved edits registers FH.navGuard; leaving it by an in-app link asks first. */
    if (!opts.force && typeof FH.navGuard === "function" && FH.navGuard() && !window.confirm(t("ed.discardConfirm"))) return;
    var route = routeFor(href);
    if (!route) { window.location.href = href; return; }
    var target = route.url.pathname + route.url.search;
    try {
      if (opts.replace) history.replaceState({ fh: true }, "", target);
      else if (target !== window.location.pathname + window.location.search) { history.pushState({ fh: true }, "", target); shell.depth = (shell.depth || 0) + 1; }
    } catch (e) { window.location.href = href; return; }
    show(route, opts);
  }
  function renderForbidden() {
    var el = document.createElement("section");
    el.className = "page page-forbidden";
    el.innerHTML = '<div class="empty">' + U.icon("lock") + "<h2>" + esc(t("error.role")) + "</h2><p>" + esc(t("error.adminOnly")) + '</p><a class="btn btn-primary" href="dashboard.html">' + esc(t("page.dashboard")) + "</a></div>";
    shell.content.appendChild(el);
  }
  function onClick(e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest("a[href]");
    if (!a || a.target === "_blank" || a.hasAttribute("download") || a.getAttribute("aria-disabled") === "true") return;
    if (a.hasAttribute("data-back") && shell.depth > 0) { e.preventDefault(); history.back(); return; }
    var href = a.getAttribute("href");
    if (!href || href.charAt(0) === "#" || /^(mailto|tel|javascript):/i.test(href)) return;
    var route = routeFor(a.href);
    if (!route) return;
    e.preventDefault();
    /* 2.6.3: a task opens in the floating task workspace; the page behind keeps its filters, sorting and scroll position.
       A link marked data-full-page, or a browser where the workspace is missing, still opens the standalone task page. */
    if (route.page === "task-details" && !a.hasAttribute("data-full-page") && FH.taskModal && typeof FH.taskModal.open === "function") {
      FH.taskModal.open(route.url.searchParams.get("id") || "", route.url.searchParams.get("market") || "", { opener: a });
      return;
    }
    navigate(a.href);
  }

  /* ---------------- data, language and session events ---------------- */
  function onData(evt) {
    if (evt.type === "auth-lost") { renderAuthLost(evt.error); return; }
    if (evt.type === "connection" || evt.type === "meta" || evt.type === "data" || evt.type === "initializing" || evt.type === "error") renderSync();
    if (evt.type !== "data" && evt.type !== "initializing" && evt.type !== "error") return;
    Object.keys(shell.cache).forEach(function (key) {
      var entry = shell.cache[key];
      if (!entry.instance) return;
      if (entry === shell.current) { if (entry.instance.onData) { try { entry.instance.onData(evt); } catch (err) { if (window.console) console.error(err); } } }
      else if (evt.type === "data") entry.dataDirty = true;
    });
  }
  function onLang() {
    var scroll = window.scrollY;
    var slot = shell.app.querySelector("#lang-slot"); if (slot) slot.innerHTML = FH.app.languageButtons();
    var pop = shell.app.querySelector("#theme-pop"); if (pop) pop.innerHTML = FH.theme.renderPanelHtml();
    shell.app.querySelector("#menu-btn").setAttribute("aria-label", t("nav.menu"));
    var colBtn = shell.app.querySelector("#side-collapse");
    if (colBtn) { colBtn.setAttribute("title", t("nav.collapse")); colBtn.setAttribute("aria-label", t("nav.collapse")); }
    var foot = shell.app.querySelector(".user-chip .t-meta"); if (foot) foot.textContent = FH.auth.roleLabel(shell.user.role);
    if (shell.current) updateChrome(shell.current.page);
    renderSync();
    Object.keys(shell.cache).forEach(function (key) {
      var entry = shell.cache[key];
      if (entry === shell.current) { if (entry.instance && entry.instance.onLang) entry.instance.onLang(); }
      else entry.langDirty = true;
    });
    window.scrollTo(0, scroll);
  }
  function renderAuthLost(err) {
    Object.keys(shell.cache).forEach(function (key) { var e = shell.cache[key]; if (e.instance && e.instance.destroy) { try { e.instance.destroy(); } catch (x) {} } });
    shell.cache = Object.create(null); shell.current = null;
    clearInterval(shell.syncTimer);
    var expired = err && (err.code === "UNAUTHORIZED" || err.status === 401);
    shell.app.innerHTML = '<div class="status-page"><div class="status-box">' + U.icon("lock", "icon-lg") + "<h1>" + esc(expired ? t("auth.expired") : t("auth.revoked")) + "</h1><p>" + esc(expired ? t("auth.expiredCopy") : t("auth.revokedCopy")) + '</p><div class="row-sm row-wrap"><button type="button" class="btn btn-primary" id="auth-again">' + esc(t("auth.signInAgain")) + '</button><a class="btn btn-secondary" href="login.html">' + esc(t("login.title")) + "</a></div></div></div>";
    var again = shell.app.querySelector("#auth-again"); if (again) again.onclick = function () { window.location.reload(); };
  }
  function renderAccessDenied(app, err) {
    var forbidden = err && (err.code === "FORBIDDEN" || err.code === "ROLES_NOT_CONFIGURED" || err.code === "ROLE_MAPPING_REQUIRED");
    app.innerHTML = '<div class="status-page"><div class="status-box">' + U.icon("lock", "icon-lg") + "<h1>" + esc(forbidden ? t("error.role") : t("login.title")) + "</h1><p>" + esc(U.errText(err)) + '</p><div class="row-sm row-wrap"><button type="button" class="btn btn-primary" id="access-retry">' + esc(t("common.retry")) + '</button><a class="btn btn-secondary" href="login.html">' + esc(t("login.title")) + "</a></div></div></div>";
    app.querySelector("#access-retry").onclick = function () { window.location.reload(); };
  }

  async function boot(opts) {
    opts = opts || {};
    var app = document.getElementById("app");
    if (!app) { app = document.createElement("div"); app.id = "app"; document.body.appendChild(app); }
    shell.app = app;
    document.body.setAttribute("data-shell", "employee");
    var page = opts.page || ROUTES[window.location.pathname] || document.body.getAttribute("data-page") || "dashboard";
    if (!shell.user) app.innerHTML = '<div class="boot-skeleton">' + U.skeletonRows(6) + "</div>";
    var user = opts.user;
    if (!user) {
      try { user = await FH.data.getSession(); }
      catch (err) { renderAccessDenied(app, err); return; }
    }
    shell.user = user;
    renderChrome();
    document.addEventListener("click", onClick);
    function listSig(p) {
      var q = new URLSearchParams(p.toString()); q.delete("task"); q.delete("taskMarket");
      return q.toString();
    }
    var lastPage = page, lastListSig = listSig(new URLSearchParams(window.location.search));
    window.addEventListener("popstate", function () {
      shell.depth = Math.max(0, (shell.depth || 0) - 1);
      var r = routeFor(window.location.href);
      if (!r) return;
      var sig = listSig(r.params);
      // 2.6.5: when only ?task= / ?taskMarket= changed on the same page, leave the page & Forward stack intact for FH.taskModal.
      if (r.page === lastPage && sig === lastListSig && FH.taskModal) return;
      lastPage = r.page; lastListSig = sig;
      show(r, { pop: true });
    });
    document.addEventListener("fh:language-changed", onLang);
    shell.unsub = FH.data.subscribe(onData);
    if (FH.messages) FH.messages.start();
    shell.syncTimer = setInterval(renderSync, 30000);
    try { history.replaceState({ fh: true }, "", window.location.pathname + window.location.search); } catch (e) {}
    var route = routeFor(window.location.href) || { page: page, params: U.params(), url: new URL(window.location.href) };
    if (opts.page) route.page = opts.page;
    show(route);
    if (FH.taskModal && typeof FH.taskModal.restoreFromUrl === "function") {
      setTimeout(function () { FH.taskModal.restoreFromUrl(); }, 0);
    }
    if (!dataStarted) FH.data.watch().catch(function () {});
  }

  FH.shell = { boot: boot, navigate: navigate, requireData: requireData, pathFor: function (p) { return PATHS[p]; }, renderSync: renderSync, state: shell };
  document.addEventListener("DOMContentLoaded", function () {
    if (document.body && document.body.getAttribute("data-scope") === "employee") boot();
  });
})(window);
