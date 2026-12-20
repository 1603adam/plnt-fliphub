/* PLNT FlipHub 2.1 — original hero rendering, controlled iframes, preview studio and MY/SG comparison. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util;
  var CFG = window.FLIPHUB_CONFIG || {};
  var DEVICES = {
    phone: { key: "preview.phone", w: 390, h: 844 },
    tablet: { key: "preview.tablet", w: 768, h: 1024 },
    desktop: { key: "preview.desktop", w: 1440, h: 900 }
  };
  function t(key, vars) { return FH.i18n.t(key, vars); }
  function esc(value) { return U.escapeHtml(value); }
  function externalUrl(market) { return market ? (market.secureUrl || (market.isHttps ? market.url : "")) : ""; }
  function previewHref(id, market, employee) { return U.buildUrl(employee ? "preview.html" : "public-preview.html", { id: id, market: market }); }
  function compareHref(id, employee) { return U.buildUrl(employee ? "compare.html" : "public-compare.html", { id: id }); }
  function clickupHref(task) { return task && task.clickupUrl ? U.safeUrl(task.clickupUrl) : ""; }
  function employeeBackHref() {
    var explicit = U.param("from", "");
    if (["websites", "tasks", "team", "dashboard"].indexOf(explicit) >= 0) return explicit + ".html" + (explicit === "websites" || explicit === "tasks" ? "?restore=1" : "");
    var match = (document.referrer || "").match(/(websites|tasks|team|dashboard)\.html/);
    if (match) return match[1] + ".html" + (match[1] === "websites" || match[1] === "tasks" ? "?restore=1" : "");
    return "websites.html?restore=1";
  }

  function heroHtml(task, market, options) {
    options = options || {};
    var hero = FH.data.resolveHero(task, market);
    if (!hero.src) {
      if (hero.status === "ineligible") return "";
      return '<div class="hero-fallback" role="status">' + U.icon("image", "icon-lg") + "<span>" + esc(t("hero.loading")) + "</span></div>";
    }
    var thumb = hero.thumb && hero.thumb !== hero.src ? hero.thumb : "";
    var srcset = thumb ? ' srcset="' + U.escapeAttr(thumb) + ' 640w, ' + U.escapeAttr(hero.src) + ' 1254w" sizes="' + U.escapeAttr(options.sizes || "(max-width: 960px) 92vw, 34vw") + '"' : "";
    return '<img class="hero-poster" src="' + U.escapeAttr(hero.src) + '"' + srcset + ' alt="' + U.escapeAttr(task.name + " · " + market) + '" loading="' + (options.eager ? "eager" : "lazy") + '" decoding="async" onerror="this.style.display=\'none\';var n=this.nextElementSibling;if(n)n.hidden=false;"><div class="hero-fallback" hidden>' + U.icon("image", "icon-lg") + "<span>" + esc(t("hero.unavailable")) + "</span></div>";
  }
  function heroThumbHtml(task, market) {
    var hero = FH.data.resolveHero(task, market);
    if (!hero.src) {
      return '<span class="thumb-sm hero-thumb-fallback" aria-hidden="true">' + U.icon(hero.status === "ineligible" ? "package" : "image", "icon-sm") + "</span>";
    }
    return '<img class="thumb-sm" src="' + U.escapeAttr(hero.thumb || hero.src) + '" alt="' + U.escapeAttr(task.name) + '" loading="lazy" decoding="async" onerror="this.style.visibility=\'hidden\'">';
  }
  function overlayHtml(kind, options) {
    options = options || {};
    var url = externalUrl(options.market) || (options.url && U.isEmbeddableUrl(options.url) ? options.url : "");
    var open = url ? '<a class="btn btn-sm btn-secondary" href="' + U.escapeAttr(url) + '" target="_blank" rel="noopener noreferrer">' + U.icon("external", "icon-sm") + esc(t("product.openWebsite")) + "</a>" : "";
    if (kind === "loading") return '<div class="spinner" aria-hidden="true"></div><span class="t-meta">' + esc(t("product.loadingPreview")) + "</span>";
    if (kind === "insecure") {
      return '<span class="overlay-icon">' + U.icon("lock") + "</span><strong>" + esc(t("health.pending")) + "</strong><p>" + esc(t("product.insecureCopy")) + "</p><div class=\"row-sm row-wrap\">" + (options.canVerify ? '<button type="button" class="btn btn-sm btn-primary" data-verify-https>' + esc(t("product.verifyHttps")) + "</button>" : "") + open + "</div>";
    }
    if (kind === "missing") return '<span class="overlay-icon">' + U.icon("globe") + "</span><strong>" + esc(t("health.noUrl")) + "</strong>";
    return '<span class="overlay-icon">' + U.icon("alert") + "</span><strong>" + esc(t("health.previewUnavailable")) + "</strong><p>" + esc(t("product.previewUnavailableCopy")) + "</p><div class=\"row-sm row-wrap\"><button type=\"button\" class=\"btn btn-sm btn-secondary\" data-frame-retry>" + U.icon("refresh", "icon-sm") + esc(t("common.retry")) + "</button>" + open + "</div>";
  }

  function createQueue(maxConcurrent, options) {
    options = options || {};
    var max = Math.max(1, Number(maxConcurrent) || Number(CFG.maxConcurrentPreviews) || 2);
    var items = [], waiting = [], destroyed = false, observer = null;
    var lazy = options.lazy !== false && "IntersectionObserver" in window;
    function activeCount() { return items.filter(function (item) { return item.loading; }).length; }
    function pump() {
      if (destroyed) return;
      var active = activeCount();
      while (active < max && waiting.length) {
        var item = waiting.shift();
        if (!item || !item.iframe || !item.iframe.isConnected || !item.url) continue;
        start(item); active += 1;
      }
    }
    function start(item) {
      if (destroyed || item.loading || !item.url) return;
      var generation = item.generation = (item.generation || 0) + 1;
      item.loading = true;
      clearLoadNote(item.iframe);
      var finished = false;
      function finish() { if (!finished) { finished = true; item.loading = false; pump(); } }
      if (item.overlay) { item.overlay.classList.remove("is-hidden"); item.overlay.innerHTML = overlayHtml("loading"); }
      var timer = setTimeout(function () {
        if (item.generation !== generation || destroyed) return;
        if (item.overlay) { item.overlay.innerHTML = overlayHtml("unavailable", { market: item.market, url: item.url }); item.overlay.classList.remove("is-hidden"); }
        finish();
      }, Number(item.timeout) || 13000);
      item.timer = timer;
      item.iframe.onload = function () { if (item.generation !== generation) return; clearTimeout(timer); if (item.overlay) item.overlay.classList.add("is-hidden"); showLoadNote(item.iframe); finish(); };
      item.iframe.onerror = function () { if (item.generation !== generation) return; clearTimeout(timer); if (item.overlay) { item.overlay.innerHTML = overlayHtml("unavailable", { market: item.market, url: item.url }); item.overlay.classList.remove("is-hidden"); } finish(); };
      try { item.iframe.setAttribute("src", item.url); } catch (e) { clearTimeout(timer); finish(); }
    }
    function loadNow(item, force) {
      if (destroyed || !item || !item.url) return;
      if (items.indexOf(item) < 0) items.push(item);
      var index = waiting.indexOf(item); if (index >= 0) waiting.splice(index, 1);
      if (observer && item.iframe && !item.queued) { item.queued = true; try { observer.unobserve(item.iframe); } catch (e) {} }
      if (item.loading) { if (!force) return; clearTimeout(item.timer); item.loading = false; }
      start(item);
    }
    if (lazy) {
      observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          var item = entry.target._fhQueueItem;
          if (!item || item.queued || destroyed) return;
          item.queued = true;
          try { observer.unobserve(entry.target); } catch (e) {}
          waiting.push(item); pump();
        });
      }, { rootMargin: "360px 0px", threshold: 0.01 });
    }
    function add(newItems) {
      if (destroyed) return;
      newItems.forEach(function (item) {
        if (!item || !item.iframe) return;
        items.push(item);
        if (lazy) { item.iframe._fhQueueItem = item; try { observer.observe(item.iframe); } catch (e) {} }
        else waiting.push(item);
      });
      if (!lazy) pump();
    }
    function destroy() {
      destroyed = true;
      if (observer) { try { observer.disconnect(); } catch (e) {} }
      items.forEach(function (item) { clearTimeout(item.timer); if (item.iframe) { item.iframe.onload = null; item.iframe.onerror = null; } });
      items = []; waiting = [];
    }
    return { add: add, loadNow: loadNow, reload: function (item) { loadNow(item, true); }, destroy: destroy };
  }
  function requestFullscreen(element) {
    if (!element) return;
    var fn = element.requestFullscreen || element.webkitRequestFullscreen;
    if (fn) { try { fn.call(element); } catch (e) {} }
  }
  function clearLoadNote(frame) {
    if (!frame || !frame.parentElement) return;
    var existing = frame.parentElement.querySelector(".frame-load-note");
    if (existing) existing.remove();
  }
  function showLoadNote(frame) {
    if (!frame || !frame.parentElement) return;
    clearLoadNote(frame);
    var note = document.createElement("div");
    note.className = "frame-load-note";
    note.setAttribute("role", "note");
    note.textContent = t("preview.loadEventNote");
    frame.parentElement.appendChild(note);
  }
  function healthText(market) {
    if (!market) return t("health.noUrl");
    var key = market.healthStatus || (market.available ? "available" : "missing");
    var label = t("health." + (key === "https_pending" ? "pending" : key === "preview_unavailable" ? "previewUnavailable" : key === "noUrl" || key === "missing" ? "noUrl" : key));
    var details = [];
    if (market.responseStatus) details.push("HTTP " + market.responseStatus);
    if (market.responseMs !== null && market.responseMs !== undefined) details.push(market.responseMs + " ms");
    if (market.lastChecked) details.push(U.formatDateTime(market.lastChecked));
    return label + (details.length ? " · " + details.join(" · ") : "");
  }

  function mountPreview(root, task, options) {
    options = options || {};
    var employee = Boolean(options.employee);
    var state = {
      task: task, market: U.cleanMarket(U.param("market", FH.storage.read(FH.storage.KEYS.MARKET) || "MY")),
      device: window.innerWidth < 760 ? "phone" : (FH.storage.read(FH.storage.KEYS.DEVICE) || "desktop"),
      fit: true, scale: 1, currentUrl: "", timer: null
    };
    if (!task.markets[state.market].available) state.market = state.market === "MY" ? "SG" : "MY";
    function market() { return state.task.markets[state.market]; }
    function device() { return DEVICES[state.device] || DEVICES.desktop; }
    function statusBadge() {
      var color = state.task.statusColor;
      return '<span class="status status-unknown"' + (color ? ' style="border-color:' + esc(color) + '"' : "") + '"><span class="dot"' + (color ? ' style="background:' + esc(color) + '"' : "") + "></span>" + esc(state.task.status) + "</span>";
    }
    function render() {
      var mk = market(), d = device(), cu = clickupHref(state.task);
      var back = employee ? employeeBackHref() : "index.html";
      root.innerHTML = '<div class="studio-page"><header class="studio-topbar"><div class="studio-toolbar">' +
        '<div class="toolbar-group"><a class="brand" href="' + esc(back) + '"><span class="brand-mark"><img src="assets/images/logos/logo-mark.svg" alt="" width="24" height="24"></span><span class="brand-text"><span class="brand-kicker">PLNT</span><span class="brand-name">FlipHub</span></span></a><a class="btn btn-sm btn-ghost" href="' + esc(back) + '">' + U.icon("arrowLeft", "icon-sm") + "<span>" + esc(t("common.back")) + "</span></a></div>" +
        '<div class="toolbar-group"><div class="segmented" role="group" aria-label="' + esc(t("common.market")) + '"><button type="button" class="segment" data-pv-market="MY">MY</button><button type="button" class="segment" data-pv-market="SG">SG</button></div>' +
        '<div class="segmented" role="group" aria-label="' + esc(t("compare.device")) + '"><button type="button" class="segment" data-pv-device="phone" title="' + esc(t("preview.phone")) + '">' + U.icon("smartphone", "icon-sm") + '</button><button type="button" class="segment" data-pv-device="tablet" title="' + esc(t("preview.tablet")) + '">' + U.icon("tablet", "icon-sm") + '</button><button type="button" class="segment" data-pv-device="desktop" title="' + esc(t("preview.desktop")) + '">' + U.icon("monitor", "icon-sm") + "</button></div>" +
        '<div class="segmented"><button type="button" class="segment" data-pv-fit="fit">' + esc(t("preview.fit")) + '</button><button type="button" class="segment" data-pv-fit="actual">' + esc(t("preview.actual")) + "</button></div>" +
        '<button type="button" class="btn-icon" data-pv-reload title="' + esc(t("preview.reload")) + '">' + U.icon("refresh", "icon-sm") + '</button><button type="button" class="btn-icon" data-pv-fullscreen title="' + esc(t("preview.fullscreen")) + '">' + U.icon("maximize", "icon-sm") + "</button>" +
        (employee ? '<a class="btn btn-sm btn-secondary" href="' + esc(U.buildUrl("compare.html", { id: state.task.id })) + '">' + esc(t("nav.compare")) + '</a><a class="btn btn-sm btn-secondary" href="' + esc(U.buildUrl("qa.html", { id: state.task.id, market: state.market })) + '">' + esc(t("nav.quickQa")) + "</a>" : "") +
        '<a class="btn btn-sm btn-secondary" id="pv-open" href="#" target="_blank" rel="noopener noreferrer">' + U.icon("external", "icon-sm") + "<span>" + esc(t("product.openWebsite")) + "</span></a>" +
        (employee && cu ? '<a class="btn btn-sm btn-primary" href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer">' + esc(t("tasks.openInClickUp")) + "</a>" : "") +
        "</div></div></header>" +
        '<main class="studio-body"><div class="studio-product-strip"><div class="studio-product-id"><span id="pv-thumb"></span><div class="stack-4 min-w-0"><h1 class="t-card" style="font-size:22px">' + esc(state.task.name) + '</h1><div class="row-sm row-wrap" id="pv-meta"></div></div></div><span class="t-meta" id="pv-health"></span></div>' +
        '<div class="studio-stage" id="pv-stage"><div class="studio-canvas" id="pv-canvas"><div class="device-shell" id="pv-shell"><iframe id="pv-frame" title="' + esc(state.task.name) + '" referrerpolicy="strict-origin-when-cross-origin" allow="fullscreen"></iframe><div class="frame-overlay" id="pv-overlay"></div></div></div></div>' +
        '<div class="studio-statusline"><span class="t-mono" id="pv-dims"></span><span id="pv-zoom"></span><span>' + esc(t("preview.viewportNote")) + "</span></div>" +
        '<p class="studio-footer-note">' + esc(t("preview.disclaimer")) + "</p></main></div>";
      document.title = state.task.name + " · " + t("preview.title") + " — PLNT FlipHub";
      applyMarket();
      applyScale();
      try { history.replaceState(null, "", previewHref(state.task.id, state.market, employee)); } catch (e) {}
    }
    function setOverlay(html) { var overlay = root.querySelector("#pv-overlay"); if (overlay) { overlay.innerHTML = html; overlay.classList.remove("is-hidden"); } }
    function loadFrame() {
      var mk = market(), frame = root.querySelector("#pv-frame");
      if (!frame) return;
      clearTimeout(state.timer); state.currentUrl = "";
      clearLoadNote(frame);
      if (mk.embeddable && mk.secureUrl) {
        state.currentUrl = mk.secureUrl;
        setOverlay(overlayHtml("loading"));
        frame.onload = function () { clearTimeout(state.timer); var overlay = root.querySelector("#pv-overlay"); if (overlay) overlay.classList.add("is-hidden"); showLoadNote(frame); };
        frame.onerror = function () { setOverlay(overlayHtml("unavailable", { market: mk, url: mk.secureUrl })); };
        state.timer = setTimeout(function () { setOverlay(overlayHtml("unavailable", { market: mk, url: mk.secureUrl })); }, 13000);
        try { frame.setAttribute("src", mk.secureUrl); } catch (e) {}
      } else {
        try { frame.setAttribute("src", "about:blank"); } catch (e) {}
        setOverlay(mk.url ? overlayHtml("insecure", { market: mk, canVerify: employee }) : overlayHtml("missing"));
      }
    }
    function applyMarket() {
      var mk = market();
      root.querySelectorAll("[data-pv-market]").forEach(function (button) {
        var m = button.getAttribute("data-pv-market");
        button.disabled = !state.task.markets[m].available;
        button.classList.toggle("is-active-brand", m === state.market);
        button.setAttribute("aria-pressed", String(m === state.market));
      });
      root.querySelectorAll("[data-pv-device]").forEach(function (button) { button.classList.toggle("is-active-brand", button.getAttribute("data-pv-device") === state.device); });
      root.querySelectorAll("[data-pv-fit]").forEach(function (button) { button.classList.toggle("is-active-brand", (button.getAttribute("data-pv-fit") === "fit") === state.fit); });
      var thumb = root.querySelector("#pv-thumb"); if (thumb) thumb.innerHTML = heroThumbHtml(state.task, state.market);
      var meta = root.querySelector("#pv-meta");
      if (meta) meta.innerHTML = statusBadge() + '<span class="badge badge-neutral">' + esc(state.task.niche || t("common.unavailable")) + "</span>" + (employee ? '<span class="badge badge-neutral">' + esc(state.task.marketer && state.task.marketer.name ? state.task.marketer.name : t("common.unassigned")) + "</span>" : "");
      var health = root.querySelector("#pv-health"); if (health) health.textContent = healthText(mk);
      var open = root.querySelector("#pv-open"), url = externalUrl(mk);
      if (open) { open.href = url || "#"; if (!url) open.setAttribute("aria-disabled", "true"); else open.removeAttribute("aria-disabled"); }
      var qa = root.querySelector('a[href^="qa.html"]'); if (qa) qa.href = U.buildUrl("qa.html", { id: state.task.id, market: state.market });
      FH.storage.write(FH.storage.KEYS.MARKET, state.market);
      loadFrame();
    }
    function applyScale() {
      var stage = root.querySelector("#pv-stage"), shell = root.querySelector("#pv-shell"), canvas = root.querySelector("#pv-canvas");
      if (!stage || !shell || !canvas) return;
      var d = device(), available = Math.max(260, stage.clientWidth - 32), scale = state.fit ? Math.min(1, available / d.w) : 1;
      state.scale = Math.max(0.2, scale);
      shell.style.width = d.w + "px"; shell.style.height = d.h + "px";
      shell.style.transform = "scale(" + state.scale.toFixed(4) + ")";
      shell.classList.toggle("is-phone", state.device === "phone"); shell.classList.toggle("is-tablet", state.device === "tablet");
      canvas.style.width = Math.round(d.w * state.scale) + "px"; canvas.style.height = Math.round(d.h * state.scale) + "px";
      var dims = root.querySelector("#pv-dims"), zoom = root.querySelector("#pv-zoom");
      if (dims) dims.textContent = d.w + " × " + d.h;
      if (zoom) zoom.textContent = Math.round(state.scale * 100) + "%";
      FH.storage.write(FH.storage.KEYS.DEVICE, state.device);
    }
    root.onclick = async function (event) {
      var marketButton = event.target.closest("[data-pv-market]");
      if (marketButton && !marketButton.disabled) { state.market = marketButton.getAttribute("data-pv-market"); applyMarket(); try { history.replaceState(null, "", previewHref(state.task.id, state.market, employee)); } catch (e) {} return; }
      var deviceButton = event.target.closest("[data-pv-device]");
      if (deviceButton) { state.device = deviceButton.getAttribute("data-pv-device"); applyMarket(); applyScale(); return; }
      var fitButton = event.target.closest("[data-pv-fit]");
      if (fitButton) { state.fit = fitButton.getAttribute("data-pv-fit") === "fit"; applyMarket(); applyScale(); return; }
      if (event.target.closest("[data-pv-reload]") || event.target.closest("[data-frame-retry]")) { loadFrame(); return; }
      if (event.target.closest("[data-pv-fullscreen]")) { requestFullscreen(root.querySelector(".studio-body")); return; }
      if (event.target.closest("[data-verify-https]")) {
        setOverlay('<div class="spinner"></div><span class="t-meta">' + esc(t("product.verifying")) + "</span>");
        try { await FH.data.verifyHttps(state.task.id, state.market); applyMarket(); } catch (err) { U.toast(U.errText(err), "error"); loadFrame(); }
        return;
      }
      if (event.target.closest("#pv-open") && event.target.closest("#pv-open").getAttribute("aria-disabled") === "true") event.preventDefault();
    };
    window.addEventListener("resize", U.debounce(applyScale, 120));
    window.addEventListener("beforeunload", function () { clearTimeout(state.timer); }, { once: true });
    render();
  }

  function mountCompare(root, tasks, options) {
    options = options || {};
    var employee = Boolean(options.employee);
    var requested = U.cleanId(U.param("id", ""));
    var state = {
      tasks: tasks || [], itemId: tasks.some(function (task) { return task.id === requested; }) ? requested : tasks[0] && tasks[0].id,
      device: window.innerWidth < 760 ? "phone" : (FH.storage.read(FH.storage.KEYS.DEVICE) || "desktop"), mobileMarket: "MY", timers: {}, checks: {}
    };
    if (!state.itemId) { root.innerHTML = '<div class="empty-state"><h2>' + esc(t("product.noApproved")) + "</h2></div>"; return; }
    function task() { return state.tasks.filter(function (item) { return item.id === state.itemId; })[0] || state.tasks[0]; }
    function device() { return DEVICES[state.device] || DEVICES.phone; }
    function frameHtml(item, market) {
      var mk = item.markets[market], d = device(), hidden = state.mobileMarket !== market ? " compare-col-hidden" : "";
      var url = mk.embeddable ? mk.secureUrl : "";
      return '<section class="compare-column' + hidden + '" data-cmp-col="' + market + '"><div class="compare-column-head"><div class="row-sm min-w-0"><span class="badge badge-brand">' + market + '</span><span class="t-meta t-mono truncate">' + esc(mk.domain || t("health.noUrl")) + "</span></div>" +
        '<div class="row-xs"><button type="button" class="btn-icon is-ghost" data-cmp-reload="' + market + '" title="' + esc(t("common.reload")) + '">' + U.icon("refresh", "icon-sm") + '</button><a class="btn-icon is-ghost" href="' + esc(previewHref(item.id, market, employee)) + '" title="' + esc(t("preview.title")) + '">' + U.icon("maximize", "icon-sm") + '</a><a class="btn-icon is-ghost" href="' + esc(externalUrl(mk) || "#") + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("product.openWebsite")) + '"' + (externalUrl(mk) ? "" : ' aria-disabled="true"') + ">" + U.icon("external", "icon-sm") + "</a></div></div>" +
        '<div class="compare-stage"><div class="compare-frame-wrap" style="width:' + d.w + "px;height:" + (state.device === "phone" ? 640 : state.device === "tablet" ? 760 : 800) + 'px" data-cmp-wrap="' + market + '">' +
        (url ? '<iframe id="cmp-frame-' + market + '" title="' + esc(item.name + " " + market) + '" referrerpolicy="strict-origin-when-cross-origin" allow="fullscreen"></iframe>' : "") +
        '<div class="frame-overlay" id="cmp-overlay-' + market + '">' + (url ? overlayHtml("loading") : mk.url ? overlayHtml("insecure", { market: mk, canVerify: employee }) : overlayHtml("missing")) + "</div></div></div></section>";
    }
    function render() {
      var item = task(), d = device(), cu = clickupHref(item);
      var optionsHtml = state.tasks.map(function (product) { return '<option value="' + esc(product.id) + '"' + (product.id === item.id ? " selected" : "") + ">" + esc(product.name) + "</option>"; }).join("");
      var checks = ["currency", "visuals", "packages", "shipping", "cta", "layout", "consistency"];
      root.innerHTML = '<div class="studio-page"><header class="studio-topbar"><div class="studio-toolbar"><div class="toolbar-group"><a class="brand" href="' + esc(employee ? employeeBackHref() : "index.html") + '"><span class="brand-mark"><img src="assets/images/logos/logo-mark.svg" alt="" width="24" height="24"></span><span class="brand-text"><span class="brand-kicker">PLNT</span><span class="brand-name">FlipHub</span></span></a><a class="btn btn-sm btn-ghost" href="' + esc(employee ? employeeBackHref() : "index.html") + '">' + U.icon("arrowLeft", "icon-sm") + esc(t("common.back")) + "</a></div>" +
        '<div class="toolbar-group"><select id="cmp-task" class="select select-sm" style="width:240px;max-width:100%" aria-label="' + esc(t("compare.select")) + '">' + optionsHtml + "</select>" +
        '<div class="segmented"><button type="button" class="segment" data-cmp-device="phone">' + U.icon("smartphone", "icon-sm") + '</button><button type="button" class="segment" data-cmp-device="tablet">' + U.icon("tablet", "icon-sm") + '</button><button type="button" class="segment" data-cmp-device="desktop">' + U.icon("monitor", "icon-sm") + "</button></div>" +
        (employee && cu ? '<a class="btn btn-sm btn-primary" href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer">' + esc(t("tasks.openInClickUp")) + "</a>" : "") + "</div></div></header>" +
        '<main class="studio-body"><div class="studio-product-strip"><div><h1 class="t-card" style="font-size:22px">' + esc(item.name) + '</h1><span class="t-meta">' + esc(t("compare.subtitle")) + "</span></div><span class=\"t-mono t-meta\">" + d.w + " × " + d.h + "</span></div>" +
        '<div class="compare-tabs" style="width:min(100%,1500px)"><div class="segmented" style="width:100%"><button type="button" class="segment" style="flex:1" data-cmp-tab="MY">Malaysia (MY)</button><button type="button" class="segment" style="flex:1" data-cmp-tab="SG">Singapore (SG)</button></div></div>' +
        '<div class="compare-heroes" style="width:min(100%,1500px)">' + ["MY", "SG"].map(function (m) {
          var mk = item.markets[m], hidden = state.mobileMarket !== m ? " compare-col-hidden" : "";
          return '<div class="compare-market-card' + hidden + '" data-cmp-hero="' + m + '"><div style="width:64px;height:64px;flex:0 0 auto">' + heroHtml(item, m, { eager: true }) + '</div><div class="stack-4 min-w-0 flex-1"><strong>' + esc(m === "MY" ? t("compare.my") : t("compare.sg")) + '</strong><span class="t-meta t-mono truncate">' + esc(mk.domain || t("health.noUrl")) + '</span><span class="t-meta">' + esc(healthText(mk)) + '</span></div><a class="btn btn-sm btn-secondary" href="' + esc(externalUrl(mk) || "#") + '" target="_blank" rel="noopener noreferrer"' + (externalUrl(mk) ? "" : ' aria-disabled="true"') + ">" + esc(t("product.openWebsite")) + "</a></div>";
        }).join("") + "</div>" +
        '<div class="compare-grid" style="width:min(100%,1500px)">' + frameHtml(item, "MY") + frameHtml(item, "SG") + "</div>" +
        '<section class="panel panel-pad" style="width:min(100%,1500px);margin-top:16px"><div class="row-between row-wrap" style="margin-bottom:12px"><h2 class="t-section" style="font-size:19px">' + esc(t("compare.checklist")) + '</h2><span class="t-meta">' + esc(t("compare.checklistNote")) + '</span></div><div class=\"compare-checklist\">' + checks.map(function (key) { return '<label class="check-tile"><input type="checkbox" data-cmp-check="' + key + '"' + (state.checks[key] ? " checked" : "") + "><span>" + esc(t("compare." + key)) + "</span></label>"; }).join("") + "</div></section></main></div>";
      root.querySelectorAll("[data-cmp-device]").forEach(function (button) { button.classList.toggle("is-active-brand", button.getAttribute("data-cmp-device") === state.device); });
      root.querySelectorAll("[data-cmp-tab]").forEach(function (button) { button.classList.toggle("is-active-brand", button.getAttribute("data-cmp-tab") === state.mobileMarket); });
      loadFrames();
      try { history.replaceState(null, "", compareHref(item.id, employee)); } catch (e) {}
    }
    function loadOne(market) {
      var item = task(), mk = item.markets[market], frame = root.querySelector("#cmp-frame-" + market), overlay = root.querySelector("#cmp-overlay-" + market);
      if (!frame || !overlay || !mk.embeddable || !mk.secureUrl) return false;
      clearTimeout(state.timers[market]);
      clearLoadNote(frame);
      overlay.classList.remove("is-hidden"); overlay.innerHTML = overlayHtml("loading");
      frame.onload = function () { clearTimeout(state.timers[market]); overlay.classList.add("is-hidden"); showLoadNote(frame); };
      frame.onerror = function () { overlay.innerHTML = overlayHtml("unavailable", { market: mk, url: mk.secureUrl }); overlay.classList.remove("is-hidden"); };
      state.timers[market] = setTimeout(function () { overlay.innerHTML = overlayHtml("unavailable", { market: mk, url: mk.secureUrl }); overlay.classList.remove("is-hidden"); }, 13000);
      try { frame.setAttribute("src", mk.secureUrl); } catch (e) {}
      return true;
    }
    function loadFrames() { loadOne("MY"); loadOne("SG"); }
    root.onchange = function (event) {
      if (event.target.id === "cmp-task") { state.itemId = event.target.value; state.checks = {}; render(); return; }
      var check = event.target.closest("[data-cmp-check]");
      if (check) state.checks[check.getAttribute("data-cmp-check")] = check.checked;
    };
    root.onclick = async function (event) {
      var deviceButton = event.target.closest("[data-cmp-device]");
      if (deviceButton) { state.device = deviceButton.getAttribute("data-cmp-device"); FH.storage.write(FH.storage.KEYS.DEVICE, state.device); render(); return; }
      var tab = event.target.closest("[data-cmp-tab]");
      if (tab) {
        state.mobileMarket = tab.getAttribute("data-cmp-tab");
        root.querySelectorAll("[data-cmp-tab]").forEach(function (button) { button.classList.toggle("is-active-brand", button === tab); });
        root.querySelectorAll("[data-cmp-col], [data-cmp-hero]").forEach(function (element) {
          var market = element.getAttribute("data-cmp-col") || element.getAttribute("data-cmp-hero");
          element.classList.toggle("compare-col-hidden", market !== state.mobileMarket);
        });
        return;
      }
      var reload = event.target.closest("[data-cmp-reload]");
      if (reload) { if (!loadOne(reload.getAttribute("data-cmp-reload"))) render(); return; }
      if (event.target.closest("[data-frame-retry]")) { var column = event.target.closest("[data-cmp-col]"); if (column) loadOne(column.getAttribute("data-cmp-col")); return; }
      if (event.target.closest("[data-verify-https]")) {
        var col = event.target.closest("[data-cmp-col]"); if (!col) return;
        var market = col.getAttribute("data-cmp-col");
        try { await FH.data.verifyHttps(task().id, market); render(); } catch (err) { U.toast(U.errText(err), "error"); }
      }
    };
    window.addEventListener("beforeunload", function () { Object.keys(state.timers).forEach(function (key) { clearTimeout(state.timers[key]); }); }, { once: true });
    render();
  }

  FH.preview = {
    DEVICES: DEVICES, heroHtml: heroHtml, heroThumbHtml: heroThumbHtml, overlayHtml: overlayHtml,
    createQueue: createQueue, requestFullscreen: requestFullscreen, clearLoadNote: clearLoadNote, showLoadNote: showLoadNote, mountPreview: mountPreview,
    mountCompare: mountCompare, previewHref: previewHref, compareHref: compareHref,
    externalUrl: externalUrl, healthText: healthText, clickupHref: clickupHref
  };
})(window);
