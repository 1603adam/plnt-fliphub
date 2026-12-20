/* PLNT FlipHub 2.1 — public approved catalogue, language selection and public preview/compare. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util;
  var CFG = window.FLIPHUB_CONFIG || {};
  function t(key, vars) { return FH.i18n.t(key, vars); }
  function esc(value) { return U.escapeHtml(value); }
  var pageState = { result: null, error: null, loading: false, query: "", market: "", shown: 0, queue: null };

  function stateBlock(icon, title, copy, actions) {
    return '<div class="empty-state anim-in"><span class="empty-icon">' + U.icon(icon || "info") + "</span><h2>" + esc(title) + "</h2>" + (copy ? '<p class="t-body">' + esc(copy) + "</p>" : "") + (actions ? '<div class="row-sm row-wrap">' + actions + "</div>" : "") + "</div>";
  }
  function loadingBlock() { return '<div class="loading-state"><div class="spinner"></div><span>' + esc(t("common.loading")) + "</span></div>"; }
  function pageHead(title, subtitle, actions) {
    return '<section class="page-head"><div class="container page-head-row"><div class="page-head-copy"><span class="t-label">PLNT.co</span><h1 class="t-page">' + esc(title) + "</h1>" + (subtitle ? '<p class="t-sub">' + esc(subtitle) + "</p>" : "") + "</div>" + (actions ? '<div class="page-head-actions">' + actions + "</div>" : "") + "</div></section>";
  }
  function renderLangScreen(host) {
    if (!host) return;
    host.hidden = false;
    host.innerHTML = '<div class="lang-screen"><div class="lang-panel anim-in"><div class="lang-head"><span class="brand"><span class="brand-mark"><img src="assets/images/logos/logo-mark.svg" alt="" width="24" height="24"></span><span class="brand-text"><span class="brand-kicker">PLNT</span><span class="brand-name">FlipHub</span></span></span><h1>Welcome to FlipHub.</h1><p class="t-section" style="color:var(--text-2);font-weight:600">Selamat Datang ke FlipHub.</p></div>' +
      '<div class="lang-cards"><button type="button" class="lang-card" data-set-lang="en"><span class="lang-code">EN</span><strong>English</strong><span>Continue in English</span></button>' +
      '<button type="button" class="lang-card" data-set-lang="bm"><span class="lang-code">BM</span><strong>Bahasa Melayu</strong><span>Teruskan dalam Bahasa Melayu</span></button></div>' +
      '<p class="lang-foot">' + esc(t("lang.footer")) + "</p></div></div>";
  }
  function approvedProducts() {
    var products = pageState.result && Array.isArray(pageState.result.products) ? pageState.result.products : [];
    return products.filter(function (product) { return U.statusKey(product.status) === "RUNNING" && product.publicApproved !== false; });
  }
  function filteredProducts() {
    var query = pageState.query.trim().toLowerCase();
    return approvedProducts().filter(function (product) {
      if (query && (product.name + " " + (product.niche || "")).toLowerCase().indexOf(query) < 0) return false;
      if (pageState.market && !(product.markets[pageState.market] && product.markets[pageState.market].available)) return false;
      return true;
    });
  }
  function marketFor(product, requested) {
    var market = U.cleanMarket(requested);
    if (product.markets[market] && product.markets[market].available) return market;
    return market === "MY" ? "SG" : "MY";
  }
  function homeRowHtml(product, index, market) {
    var mk = product.markets[market];
    var url = mk.embeddable ? mk.secureUrl : "";
    var external = FH.preview.externalUrl(mk);
    var preview = FH.preview.previewHref(product.id, market, false);
    return '<article class="product-row anim-in" data-public-id="' + esc(product.id) + '" data-market="' + market + '">' +
      '<div class="preview-pane"><div class="browser"><div class="browser-chrome"><div class="browser-dots" aria-hidden="true"><span></span><span></span><span></span></div><div class="browser-address">' + U.icon("lock", "icon-sm") + "<span>" + esc(mk.domain || t("health.noUrl")) + "</span></div>" +
      '<div class="browser-tools"><button type="button" class="btn-icon is-ghost" data-public-reload title="' + esc(t("common.reload")) + '">' + U.icon("refresh", "icon-sm") + '</button><button type="button" class="btn-icon is-ghost" data-public-fullscreen title="' + esc(t("preview.fullscreen")) + '">' + U.icon("maximize", "icon-sm") + '</button><a class="btn-icon is-ghost" href="' + esc(external || "#") + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("product.openWebsite")) + '"' + (external ? "" : ' aria-disabled="true"') + ">" + U.icon("external", "icon-sm") + "</a></div></div>" +
      '<div class="browser-viewport"><iframe data-public-frame title="' + esc(product.name + " " + market) + '" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="fullscreen"></iframe><div class="frame-overlay" data-public-overlay>' + (url ? FH.preview.overlayHtml("loading") : FH.preview.overlayHtml("unavailable", { market: mk })) + "</div></div>" +
      '<div class="frame-caption"><span>' + esc(t("preview.disclaimer")) + "</span></div></div></div>" +
      '<aside class="hero-pane"><div class="product-hero-wrap">' + FH.preview.heroHtml(product, market, { eager: index < 2 }) + '</div><div class="product-info"><div class="product-meta"><span class="badge badge-neutral">' + esc(product.niche || t("common.unavailable")) + '</span><span class="status status-running"><span class="dot"></span>RUNNING</span></div><h2>' + esc(product.name) + "</h2>" +
      '<div class="row-between row-wrap"><div class="segmented" role="group" aria-label="' + esc(t("common.market")) + '">' + ["MY", "SG"].map(function (m) { return '<button type="button" class="segment' + (market === m ? " is-active-brand" : "") + '" data-public-market="' + m + '"' + (product.markets[m].available ? "" : " disabled") + ">" + m + "</button>"; }).join("") + "</div><span class=\"t-meta\">" + esc(market === "MY" ? t("product.my") : t("product.sg")) + "</span></div>" +
      '<div class="product-actions"><a class="btn btn-primary" data-public-preview href="' + esc(preview) + '">' + U.icon("maximize", "icon-sm") + "<span>" + esc(t("product.fullPreview")) + '</span></a><a class="btn btn-secondary" data-public-compare href="' + esc(FH.preview.compareHref(product.id, false)) + '">' + U.icon("columns", "icon-sm") + "<span>" + esc(t("nav.compare")) + '</span></a><a class="btn btn-secondary" href="' + esc(external || "#") + '" target="_blank" rel="noopener noreferrer"' + (external ? "" : ' aria-disabled="true"') + ">" + U.icon("external", "icon-sm") + "<span>" + esc(t("product.openWebsite")) + "</span></a></div></div></aside></article>";
  }
  function renderHome(root) {
    var actions = CFG.publicOnly ? "" : '<a class="btn btn-secondary" href="login.html">' + U.icon("lock", "icon-sm") + "<span>" + esc(t("nav.employee")) + "</span></a>";
    var body;
    if (pageState.loading && !pageState.result) body = loadingBlock();
    else if (pageState.error) body = stateBlock("alert", t("error.connection"), U.errText(pageState.error), '<button type="button" class="btn btn-primary" id="public-retry">' + U.icon("refresh", "icon-sm") + esc(t("common.retry")) + "</button>");
    else if (!pageState.result || pageState.result.approved === false) body = stateBlock("lock", t("home.notPublished"), t("home.notPublishedCopy"), '<button type="button" class="btn btn-secondary" id="public-retry">' + esc(t("common.retry")) + "</button>");
    else {
      var products = filteredProducts();
      body = '<div class="filter-bar"><div class="filter-group"><div class="search-box" style="flex:1 1 240px;max-width:360px">' + U.icon("search", "icon-sm") + '<input type="search" id="public-search" class="input input-sm" value="' + esc(pageState.query) + '" placeholder="' + esc(t("explore.searchPlaceholder")) + '"></div>' +
        '<div class="segmented"><button type="button" class="segment' + (!pageState.market ? " is-active-brand" : "") + '" data-public-filter="">' + esc(t("explore.marketAll")) + '</button><button type="button" class="segment' + (pageState.market === "MY" ? " is-active-brand" : "") + '" data-public-filter="MY">MY</button><button type="button" class="segment' + (pageState.market === "SG" ? " is-active-brand" : "") + '" data-public-filter="SG">SG</button></div></div><span class="result-meta">' + esc(t("explore.results", { count: products.length })) + "</span></div>" +
        (products.length ? '<div class="product-rows" id="public-rows"></div><div class="pagination" id="public-more"></div>' : stateBlock("search", t("explore.empty"), t("explore.emptyCopy"), '<button type="button" class="btn btn-secondary" id="public-clear">' + esc(t("common.clear")) + "</button>"));
    }
    root.innerHTML = pageHead(t("home.title"), t("home.subtitle"), actions) + '<section class="section-sm"><div class="container">' + body + "</div></section>";
    if (pageState.queue) { pageState.queue.destroy(); pageState.queue = null; }
    if (!pageState.result || pageState.result.approved === false || pageState.error || !filteredProducts().length) return;
    var products = filteredProducts(), rows = root.querySelector("#public-rows"), more = root.querySelector("#public-more");
    pageState.shown = Math.min(pageState.shown || Number(CFG.previewGroupSize) || 4, products.length);
    pageState.queue = FH.preview.createQueue(Number(CFG.maxConcurrentPreviews) || 2);
    function drawRows() {
      var visible = products.slice(0, pageState.shown);
      rows.innerHTML = visible.map(function (product, index) { return homeRowHtml(product, index, marketFor(product, FH.storage.read(FH.storage.KEYS.MARKET) || "MY")); }).join("");
      var queueItems = [];
      rows.querySelectorAll("[data-public-id]").forEach(function (row) {
        var product = products.filter(function (item) { return item.id === row.getAttribute("data-public-id"); })[0];
        if (!product) return;
        var market = row.getAttribute("data-market"), mk = product.markets[market];
        var item = { iframe: row.querySelector("[data-public-frame]"), overlay: row.querySelector("[data-public-overlay]"), url: mk.embeddable ? mk.secureUrl : "", market: mk };
        row._fhPublicFrame = item;
        if (item.url) queueItems.push(item);
      });
      pageState.queue.add(queueItems);
      more.innerHTML = pageState.shown < products.length ? '<button type="button" class="btn btn-secondary" id="public-load-more">' + esc(t("home.loadMore")) + " (" + pageState.shown + "/" + products.length + ")</button>" : "";
      var loadMore = root.querySelector("#public-load-more");
      if (loadMore) loadMore.onclick = function () { pageState.shown = Math.min(products.length, pageState.shown + (Number(CFG.previewGroupSize) || 4)); drawRows(); };
    }
    drawRows();
    root.onclick = function (event) {
      if (event.target.closest("#public-retry")) { loadCatalogue(true); return; }
      if (event.target.closest("#public-clear")) { pageState.query = ""; pageState.market = ""; renderHome(root); return; }
      var filter = event.target.closest("[data-public-filter]");
      if (filter) { pageState.market = filter.getAttribute("data-public-filter"); pageState.shown = 0; renderHome(root); return; }
      var row = event.target.closest("[data-public-id]");
      if (!row) return;
      var product = products.filter(function (item) { return item.id === row.getAttribute("data-public-id"); })[0];
      if (!product) return;
      var marketButton = event.target.closest("[data-public-market]");
      if (marketButton && !marketButton.disabled) {
        var next = marketButton.getAttribute("data-public-market"), mk = product.markets[next];
        row.setAttribute("data-market", next);
        row.querySelectorAll("[data-public-market]").forEach(function (button) { button.classList.toggle("is-active-brand", button === marketButton); });
        var preview = row.querySelector("[data-public-preview]"); if (preview) preview.href = FH.preview.previewHref(product.id, next, false);
        var frameItem = row._fhPublicFrame;
        if (frameItem) { frameItem.url = mk.embeddable ? mk.secureUrl : ""; frameItem.market = mk; if (frameItem.url) pageState.queue.loadNow(frameItem, true); }
        return;
      }
      if (event.target.closest("[data-public-reload]")) { var item = row._fhPublicFrame; if (item && item.url) pageState.queue.loadNow(item, true); return; }
      if (event.target.closest("[data-public-fullscreen]")) { FH.preview.requestFullscreen(row.querySelector(".preview-pane")); return; }
    };
    var search = root.querySelector("#public-search");
    if (search) search.oninput = U.debounce(function () { pageState.query = search.value; pageState.shown = 0; renderHome(root); var updated = root.querySelector("#public-search"); if (updated) { updated.focus(); updated.setSelectionRange(updated.value.length, updated.value.length); } }, 180);
  }
  async function loadCatalogue(force) {
    var root = document.getElementById("page-root");
    if (!root) return;
    pageState.loading = true; pageState.error = null;
    renderHome(root);
    try {
      pageState.result = await FH.data.getPublicCatalogue(Boolean(force));
      pageState.error = null;
    } catch (err) {
      pageState.result = null;
      pageState.error = err;
    } finally {
      pageState.loading = false;
      renderHome(root);
    }
  }
  function initHome() {
    var overlay = document.getElementById("lang-overlay");
    if (!FH.i18n.hasChosenLang()) renderLangScreen(overlay);
    else if (overlay) { overlay.innerHTML = ""; overlay.hidden = true; }
    loadCatalogue(false);
  }
  async function resolvePublicProduct(id) {
    if (!pageState.result) {
      try { pageState.result = await FH.data.getPublicCatalogue(false); pageState.error = null; }
      catch (err) { pageState.error = err; return null; }
    }
    return approvedProducts().filter(function (product) { return product.id === U.cleanId(id); })[0] || null;
  }
  async function initPublicPreview() {
    var root = document.getElementById("page-root");
    if (!root) return;
    root.innerHTML = loadingBlock();
    var product = await resolvePublicProduct(U.param("id", ""));
    if (!product) {
      root.innerHTML = '<div class="status-page"><div class="status-box"><h1 class="t-section">' + esc(pageState.error ? t("error.connection") : t("preview.notFound")) + '</h1><p class="t-body">' + esc(pageState.error ? U.errText(pageState.error) : t("preview.notFoundCopy")) + '</p><div class="row-sm"><a class="btn btn-primary" href="index.html">' + esc(t("common.back")) + '</a><button type="button" class="btn btn-secondary" id="public-preview-retry">' + esc(t("common.retry")) + "</button></div></div></div>";
      var retry = root.querySelector("#public-preview-retry"); if (retry) retry.onclick = function () { pageState.result = null; initPublicPreview(); };
      return;
    }
    FH.preview.mountPreview(root, product, { employee: false });
  }
  async function initPublicCompare() {
    var root = document.getElementById("page-root");
    if (!root) return;
    root.innerHTML = loadingBlock();
    if (!pageState.result) {
      try { pageState.result = await FH.data.getPublicCatalogue(false); pageState.error = null; }
      catch (err) { pageState.error = err; }
    }
    if (pageState.error || !approvedProducts().length) {
      root.innerHTML = '<div class="status-page"><div class="status-box"><h1 class="t-section">' + esc(t("home.notPublished")) + '</h1><p class="t-body">' + esc(pageState.error ? U.errText(pageState.error) : t("home.notPublishedCopy")) + '</p><a class="btn btn-primary" href="index.html">' + esc(t("common.back")) + "</a></div></div>";
      return;
    }
    FH.preview.mountCompare(root, approvedProducts(), { employee: false });
  }
  document.addEventListener("fh:language-changed", function () {
    var page = document.body && document.body.getAttribute("data-page");
    if (page === "index") {
      var overlay = document.getElementById("lang-overlay"); if (overlay) { overlay.innerHTML = ""; overlay.hidden = true; }
      renderHome(document.getElementById("page-root"));
    }
  });
  window.addEventListener("beforeunload", function () { if (pageState.queue) pageState.queue.destroy(); });

  FH.catalogue = { initHome: initHome, initPublicPreview: initPublicPreview, initPublicCompare: initPublicCompare, loadCatalogue: loadCatalogue };
})(window);
