/* PLNT FlipHub 2.2 — Cloudflare Access employee authentication only (no passwords handled by FlipHub). */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util;
  var CFG = window.FLIPHUB_CONFIG || {};
  var AUTH_TIMEOUT_MS = 5000;
  var ALL_ROLES = ["admin", "marketer", "website_team"];
  var EMPLOYEE_PAGES = ["dashboard", "websites", "tasks", "task-details", "preview", "compare", "team", "resources", "settings", "integration", "assets", "links", "domains", "customer-view"];
  var PAGE_ROLES = {
    dashboard: ALL_ROLES, websites: ALL_ROLES, tasks: ALL_ROLES, "task-details": ALL_ROLES,
    preview: ALL_ROLES, compare: ALL_ROLES, team: ALL_ROLES, links: ALL_ROLES, "customer-view": ALL_ROLES,
    resources: ALL_ROLES, settings: ALL_ROLES, integration: ["admin"], assets: ["admin"], domains: ["admin"]
  };
  var loginState = { checking: false, user: null, error: null };

  function normalizeRole(role) {
    var value = String(role || "").trim().toLowerCase();
    return value === "website" ? "website_team" : value;
  }
  function roleLabel(role) {
    var value = normalizeRole(role);
    return FH.i18n.t(value === "admin" ? "role.admin" : value === "marketer" ? "role.marketer" : "role.website_team");
  }
  function canAccess(user, page) {
    if (!user) return false;
    var allowed = PAGE_ROLES[page];
    return Boolean(allowed && allowed.indexOf(normalizeRole(user.role)) >= 0);
  }
  function safeNext(next) {
    var clean = String(next || "").replace(/^.*?([a-z0-9-]+)\.html$/i, "$1");
    return EMPLOYEE_PAGES.indexOf(clean) >= 0 ? clean + ".html" : "dashboard.html";
  }
  async function requireEmployee(page) {
    try {
      var user = await FH.data.getSession();
      user.role = normalizeRole(user.role);
      if (!canAccess(user, page)) return { ok: false, reason: "forbidden", user: user, error: new FH.data.ApiError("FORBIDDEN", 403, "Role not permitted") };
      return { ok: true, user: user };
    } catch (err) {
      return { ok: false, reason: err && (err.code === "UNAUTHORIZED" || err.code === "FORBIDDEN") ? "unauthorized" : "error", error: err };
    }
  }
  function signOut() {
    var controller = new AbortController();
    var timer = setTimeout(function () { try { controller.abort(); } catch (e) {} }, 3000);
    var finish = function () { window.location.href = "login.html?signedOut=1"; };
    try {
      fetch("/cdn-cgi/access/logout", { credentials: "include", redirect: "manual", signal: controller.signal })
        .catch(function () {}).finally(function () { clearTimeout(timer); finish(); });
    } catch (e) { clearTimeout(timer); finish(); }
  }
  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = setTimeout(function () { if (!settled) { settled = true; reject(new FH.data.ApiError("TIMEOUT", 0, "Session check timed out")); } }, ms);
      Promise.resolve(promise).then(function (value) { if (!settled) { settled = true; clearTimeout(timer); resolve(value); } }, function (err) { if (!settled) { settled = true; clearTimeout(timer); reject(err); } });
    });
  }

  function renderShell(contentHtml) {
    var root = document.getElementById("login-root");
    if (!root) return null;
    var t = FH.i18n.t;
    root.innerHTML = '<div class="login-shell"><section class="login-visual" aria-hidden="true"><div>' + FH.app.brandHtml("index.html") + '</div><div class="login-visual-copy"><h1>' + U.escapeHtml(t("login.headline")) + "</h1><p>" + U.escapeHtml(t("login.visualCopy")) + '</p></div><div class="login-points">' +
      '<span>' + U.icon("globe", "icon-sm") + U.escapeHtml(t("page.websites")) + "</span><span>" + U.icon("columns", "icon-sm") + U.escapeHtml(t("nav.compare")) + "</span></div></section>" +
      '<section class="login-pane"><div class="login-box"><div class="row-between"><a class="btn btn-sm btn-ghost" href="index.html">' + U.icon("arrowLeft", "icon-sm") + "<span>" + U.escapeHtml(t("login.back")) + "</span></a>" + FH.app.languageButtons() + "</div>" + contentHtml + "</div></section></div>";
    return root;
  }
  function renderLoginView() {
    var t = FH.i18n.t, content;
    if (loginState.checking) {
      content = '<div class="stack-12"><h2 class="page-title">' + U.escapeHtml(t("login.title")) + "</h2>" + U.skeletonRows(2) + '<p class="t-meta">' + U.escapeHtml(t("login.checking")) + "</p></div>";
    } else if (loginState.user) {
      var user = loginState.user;
      content = '<div class="stack-12"><h2 class="page-title">' + U.escapeHtml(t("login.title")) + '</h2><div class="note note-ok">' + U.icon("shield", "icon-sm") + "<span>" + U.escapeHtml(user.name + " · " + roleLabel(user.role)) + "</span></div>" +
        '<a class="btn btn-primary btn-block" href="' + U.escapeHtml(safeNext(U.param("next", "dashboard.html"))) + '">' + U.escapeHtml(t("login.continue")) + "</a>" +
        '<a class="btn btn-secondary btn-block" href="index.html">' + U.escapeHtml(t("gallery.title")) + "</a>" +
        '<button type="button" class="btn btn-ghost btn-block" id="login-signout">' + U.escapeHtml(t("login.logout")) + "</button></div>";
    } else {
      var err = loginState.error;
      content = '<div class="stack-12"><h2 class="page-title">' + U.escapeHtml(t("login.title")) + '</h2><p class="t-body">' + U.escapeHtml(t("login.connectedCopy")) + "</p>" +
        (err ? '<div class="note note-warn">' + U.icon("lock", "icon-sm") + "<span>" + U.escapeHtml(U.errText(err)) + "</span></div>" : "") +
        '<a class="btn btn-primary btn-block" href="dashboard.html">' + U.icon("shield", "icon-sm") + "<span>" + U.escapeHtml(t("login.connectedButton")) + "</span></a>" +
        '<p class="t-meta">' + U.escapeHtml(t("login.accessHelp")) + "</p></div>";
    }
    var root = renderShell(content);
    if (!root) return;
    root.onclick = function (event) { if (event.target.closest("#login-signout")) signOut(); };
  }
  async function initLoginPage(force) {
    if (loginState.checking && !force) return;
    loginState.checking = true;
    loginState.error = null;
    loginState.user = null;
    renderLoginView();
    try {
      loginState.user = await withTimeout(FH.data.getSession(Boolean(force)), AUTH_TIMEOUT_MS);
    } catch (err) {
      loginState.error = err;
    } finally {
      loginState.checking = false;
      renderLoginView();
    }
  }

  document.addEventListener("fh:language-changed", function () { if (document.getElementById("login-root")) renderLoginView(); });
  FH.auth = {
    normalizeRole: normalizeRole, roleLabel: roleLabel, canAccess: canAccess, safeNext: safeNext,
    requireEmployee: requireEmployee, signOut: signOut, initLoginPage: initLoginPage,
    refreshLoginMode: function () { initLoginPage(false); }, EMPLOYEE_PAGES: EMPLOYEE_PAGES, PAGE_ROLES: PAGE_ROLES
  };
})(window);
