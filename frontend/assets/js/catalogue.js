/* PLNT FlipHub 2.2 — homepage router and public catalogue.
   Authenticated employees get the internal Website Gallery (role-filtered, from the private snapshot).
   Everyone else sees only the separately approved public catalogue; no internal data is requested for them. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util, P = FH.preview;
  var CFG = window.FLIPHUB_CONFIG || {};
  function t(key, vars) { return FH.i18n.t(key, vars); }
  function esc(v) { return U.escapeHtml(v); }
  var pub = { result: null, error: null, q: "", market: "", retryTimer: null };

  function langScreen() {
    var host = document.getElementById("lang-overlay");
    if (!host || FH.i18n.hasChosenLang()) { if (host) { host.innerHTML = ""; host.hidden = true; } return; }
    host.hidden = false;
    host.innerHTML = '<div class="lang-screen"><div class="lang-panel"><div class="lang-head">' + FH.app.brandHtml("index.html") + '<h1>Welcome to FlipHub.</h1><p>Selamat datang ke FlipHub.</p></div><div class="lang-cards"><button type="button" class="lang-card" data-set-lang="en"><span class="lang-code">EN</span><strong>English</strong><span>Continue in English</span></button><button type="button" class="lang-card" data-set-lang="bm"><span class="lang-code">BM</span><strong>Bahasa Melayu</strong><span>Teruskan dalam Bahasa Melayu</span></button></div></div></div>';
  }
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var el = document.createElement("script");
      el.src = src; el.async = false;
      el.onload = resolve; el.onerror = function () { reject(new Error("Failed to load " + src)); };
      document.body.appendChild(el);
    });
  }
  async function initHome() {
    var root = document.getElementById("page-root");
    if (root) root.innerHTML = '<div class="container section-sm">' + U.skeletonRows(4) + "</div>";
    var user = null;
    try { user = await Promise.race([FH.data.getSession(), new Promise(function (_, rej) { setTimeout(function () { rej(new Error("timeout")); }, 6000); })]); } catch (err) { user = null; }
    if (user) {
      try {
        for (var i = 0; i < (CFG.privateScripts || []).length; i += 1) await loadScript(CFG.privateScripts[i]);
        ["site-header", "site-footer", "page-root"].forEach(function (id) { var el = document.getElementById(id); if (el) el.remove(); });
        await FH.shell.boot({ page: "gallery", user: user });
        langScreen();
        return;
      } catch (err) { /* fall back to the public catalogue if the employee scripts cannot be loaded */ }
    }
    FH.app.refreshPublicShell();
    langScreen();
    loadPublic();
  }
  function stateBlock(iconName, title, copy, actions) { return '<div class="empty">' + U.icon(iconName) + "<h2>" + esc(title) + "</h2>" + (copy ? "<p>" + esc(copy) + "</p>" : "") + (actions || "") + "</div>"; }
  function employeeLink() { return CFG.publicOnly ? "" : '<a class="btn btn-secondary" href="login.html">' + U.icon("lock", "icon-sm") + "<span>" + esc(t("nav.employee")) + "</span></a>"; }
  function publicCard(p) {
    var m = p.markets[pub.market || "MY"] && p.markets[pub.market || "MY"].available ? (pub.market || "MY") : (p.markets.MY.available ? "MY" : "SG");
    var mk = p.markets[m];
    return '<article class="g-card"><a class="g-media" href="' + esc(U.buildUrl("public-preview.html", { id: p.id, market: m })) + '">' + P.heroHtml(p, m) + '</a><div class="g-body"><span class="g-title">' + esc(p.name) + '</span><div class="g-foot">' + '<span class="mkt">' + ["MY", "SG"].map(function (x) { return '<span class="mkt-pill ' + (p.markets[x].available ? "is-ok" : "is-none") + '">' + x + "</span>"; }).join("") + '</span><div class="row-xs"><a class="btn btn-xs btn-primary" href="' + esc(U.buildUrl("public-preview.html", { id: p.id, market: m })) + '">' + esc(t("nav.preview")) + "</a>" + (mk.secureUrl ? '<a class="icon-btn" href="' + esc(mk.secureUrl) + '" target="_blank" rel="noopener noreferrer" aria-label="' + esc(t("product.openWebsite")) + '">' + U.icon("external", "icon-sm") + "</a>" : "") + "</div></div></div></article>";
  }
  function renderPublic() {
    var root = document.getElementById("page-root");
    if (!root) return;
    var body;
    if (pub.error && pub.error.code === "SNAPSHOT_INITIALIZING") body = stateBlock("clock", t("home.preparing"), t("home.preparingCopy"));
    else if (pub.error) body = stateBlock("wifiOff", t("error.connection"), U.errText(pub.error), '<button type="button" class="btn btn-primary" id="pub-retry">' + esc(t("common.retry")) + "</button>");
    else if (!pub.result) body = U.skeletonRows(4);
    else if (!pub.result.configured || !pub.result.approved) body = stateBlock("lock", t("home.notPublished"), t("home.notPublishedCopy"), employeeLink());
    else {
      var q = pub.q.trim().toLowerCase();
      var list = pub.result.products.filter(function (p) { return (!q || p.name.toLowerCase().indexOf(q) >= 0) && (!pub.market || p.markets[pub.market].available); });
      body = '<div class="filterbar"><label class="search">' + U.icon("search", "icon-sm") + '<input type="search" id="pub-q" value="' + esc(pub.q) + '" placeholder="' + esc(t("filter.searchPlaceholder")) + '"></label><div class="seg"><button type="button" class="seg-btn' + (!pub.market ? " is-active" : "") + '" data-pub-market="">' + esc(t("filter.allMarkets")) + '</button><button type="button" class="seg-btn' + (pub.market === "MY" ? " is-active" : "") + '" data-pub-market="MY">MY</button><button type="button" class="seg-btn' + (pub.market === "SG" ? " is-active" : "") + '" data-pub-market="SG">SG</button></div><span class="result-count">' + esc(t("gallery.count", { n: list.length })) + "</span></div>" +
        (list.length ? '<div class="g-grid">' + list.map(publicCard).join("") + "</div>" : stateBlock("search", t("directory.empty"), ""));
    }
    root.innerHTML = '<section class="container section-sm"><div class="page-head"><div class="page-title-block"><h2 class="page-title">' + esc(t("home.title")) + "</h2></div></div>" + body + "</section>";
    var input = root.querySelector("#pub-q");
    if (input) input.oninput = U.debounce(function () { pub.q = input.value; renderPublic(); var again = document.getElementById("pub-q"); if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); } }, 200);
  }
  async function loadPublic() {
    clearTimeout(pub.retryTimer);
    renderPublic();
    try { pub.result = await FH.data.getPublicCatalogue(); pub.error = null; }
    catch (err) { pub.error = err; if (err.code === "SNAPSHOT_INITIALIZING") pub.retryTimer = setTimeout(loadPublic, 15000); }
    renderPublic();
  }
  document.addEventListener("click", function (e) {
    if (document.body.getAttribute("data-shell") === "employee") return;
    var b;
    if (e.target.closest("#pub-retry")) { pub.error = null; loadPublic(); return; }
    if ((b = e.target.closest("[data-pub-market]"))) { pub.market = b.getAttribute("data-pub-market"); renderPublic(); }
  });
  document.addEventListener("fh:language-changed", function () { if (document.body.getAttribute("data-shell") !== "employee" && document.body.getAttribute("data-page") === "index") renderPublic(); });

  async function publicProduct(id) {
    try { pub.result = pub.result || await FH.data.getPublicCatalogue(); } catch (err) { pub.error = err; return null; }
    if (!pub.result.approved) return null;
    return pub.result.products.filter(function (p) { return p.id === U.cleanId(id); })[0] || null;
  }
  async function initPublicPreview() {
    var root = document.getElementById("page-root"); if (!root) return;
    root.innerHTML = '<div class="container section-sm">' + U.skeletonRows(3) + "</div>";
    var product = await publicProduct(U.param("id", ""));
    if (!product) { root.innerHTML = '<div class="container section-sm">' + stateBlock("lock", t("preview.notFound"), t("preview.notFoundCopy"), '<a class="btn btn-secondary" href="index.html">' + esc(t("common.back")) + "</a>") + "</div>"; return; }
    root.innerHTML = '<div class="container section-sm" id="pub-studio"></div>';
    P.mountPreview(root.querySelector("#pub-studio"), product, { employee: false });
  }
  async function initPublicCompare() {
    var root = document.getElementById("page-root"); if (!root) return;
    root.innerHTML = '<div class="container section-sm">' + U.skeletonRows(3) + "</div>";
    var product = await publicProduct(U.param("id", ""));
    if (!product) { root.innerHTML = '<div class="container section-sm">' + stateBlock("lock", t("home.notPublished"), t("home.notPublishedCopy"), '<a class="btn btn-secondary" href="index.html">' + esc(t("common.back")) + "</a>") + "</div>"; return; }
    root.innerHTML = '<div class="container section-sm" id="pub-compare"></div>';
    P.mountCompare(root.querySelector("#pub-compare"), pub.result.products, product.id, { employee: false });
  }
  FH.catalogue = { initHome: initHome, initPublicPreview: initPublicPreview, initPublicCompare: initPublicCompare };
})(window);
