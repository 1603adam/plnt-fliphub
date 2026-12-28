/* PLNT FlipHub 2.2 — hero image states, website health labels, controlled live-preview queue, preview studio and MY/SG compare.
   Live previews are real sites in sandboxed iframes (form submission disabled); screenshots are never used as replacements. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util;
  var CFG = window.FLIPHUB_CONFIG || {};
  var DEVICES = {
    phone: { key: "preview.phone", w: 390, h: 844, icon: "smartphone" },
    tablet: { key: "preview.tablet", w: 768, h: 1024, icon: "tablet" },
    desktop: { key: "preview.desktop", w: 1440, h: 900, icon: "monitor" }
  };
  var SANDBOX = "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox";
  function t(key, vars) { return FH.i18n.t(key, vars); }
  function esc(v) { return U.escapeHtml(v); }

  function market(task, m) { return task && task.markets ? task.markets[U.cleanMarket(m)] : null; }
  function externalUrl(mk) { return mk ? (mk.secureUrl || U.safeUrl(mk.url || "")) : ""; }
  function defaultMarket(task, preferred) {
    var p = U.cleanMarket(preferred || FH.storage.read(FH.storage.KEYS.MARKET) || "MY");
    if (task.markets[p] && task.markets[p].available) return p;
    if (task.markets.MY.available) return "MY";
    if (task.markets.SG.available) return "SG";
    return p;
  }

  /* ---------------- hero image states ---------------- */
  var HERO_STATE = {
    available: { key: "hero.available", icon: "image", cls: "is-ok" },
    pending: { key: "hero.pending", icon: "clock", cls: "is-pending" },
    importing: { key: "hero.importing", icon: "download", cls: "is-pending" },
    retry: { key: "hero.retry", icon: "refresh", cls: "is-pending" },
    review: { key: "hero.review", icon: "eye", cls: "is-review" },
    unavailable: { key: "hero.unavailable", icon: "image", cls: "is-off" },
    not_applicable: { key: "hero.notApplicable", icon: "package", cls: "is-na" }
  };
  function heroState(task, m) { var mk = market(task, m); return mk && mk.hero ? mk.hero : { state: "not_applicable" }; }
  function heroStateMeta(state) { return HERO_STATE[state] || HERO_STATE.not_applicable; }
  function heroPlaceholder(state, compact) {
    var meta = heroStateMeta(state);
    return '<div class="hero-ph ' + meta.cls + (compact ? " is-compact" : "") + '" role="img" aria-label="' + esc(t(meta.key)) + '">' + U.icon(meta.icon, compact ? "icon-sm" : "icon") + (compact ? "" : "<span>" + esc(t(meta.key)) + "</span>") + "</div>";
  }
  function heroHtml(task, m, opts) {
    opts = opts || {};
    var h = heroState(task, m);
    var src = U.sameOriginPath(opts.full ? h.hero_url : (h.thumb_url || h.hero_url));
    if (h.state !== "available" || !src) return heroPlaceholder(h.state, false);
    var label = h.thumb_kind === "original-fallback" && !opts.full && opts.showFallbackLabel ? '<span class="hero-tag" title="' + esc(t("hero.fallbackTip")) + '">' + esc(t("hero.originalAsThumb")) + "</span>" : "";
    return '<img class="hero-img" src="' + esc(src) + '" alt="' + esc(task.name + " · " + U.cleanMarket(m)) + '" loading="' + (opts.eager ? "eager" : "lazy") + '" decoding="async" data-hero-img>' + label;
  }
  function heroThumbHtml(task, m) {
    var h = heroState(task, m);
    var src = U.sameOriginPath(h.thumb_url || h.hero_url);
    var meta = heroStateMeta(h.state);
    if (h.state === "available" && src) return '<span class="thumb"><img src="' + esc(src) + '" alt="" loading="lazy" decoding="async" data-hero-img></span>';
    return '<span class="thumb thumb-ph ' + meta.cls + '" title="' + esc(t(meta.key)) + '">' + U.icon(meta.icon, "icon-sm") + "</span>";
  }
  // Broken stored images degrade to a labelled placeholder instead of a spinner or broken icon.
  document.addEventListener("error", function (e) {
    var img = e.target;
    if (!img || img.tagName !== "IMG" || !img.hasAttribute("data-hero-img")) return;
    var wrap = document.createElement("span");
    wrap.innerHTML = img.closest(".thumb") ? U.icon("image", "icon-sm") : heroPlaceholder("unavailable", false);
    if (img.closest(".thumb")) { img.parentNode.classList.add("thumb-ph", "is-off"); img.parentNode.replaceChild(wrap.firstChild, img); }
    else img.parentNode.replaceChild(wrap.firstChild, img);
  }, true);

  /* ---------------- website technical health (separate from ClickUp workflow status) ---------------- */
  function health(mk) {
    if (mk && !mk.available && mk.verify && mk.verify.status === "invalid") return { cls: "is-fail", key: "health.invalid", icon: "alert" };
    if (!mk || !mk.available) return { cls: "is-muted", key: "health.noUrl", icon: "globe" };
    var v = mk.verify || {};
    if (v.status === "domain_pending") return { cls: "is-review", key: "health.domainPending", icon: "shield" };
    if (v.status === "domain_blocked") return { cls: "is-fail", key: "health.domainBlocked", icon: "shield" };
    if (v.status === "retry") return { cls: "is-pending", key: "health.retry", icon: "refresh" };
    if (v.status === "https_original") return { cls: "is-ok", key: "health.https", icon: "lock" };
    if (v.status === "verified") return { cls: "is-ok", key: "health.verified", icon: "lock" };
    if (v.status === "failed") return { cls: "is-fail", key: "health.failed", icon: "alert" };
    if (v.status === "not_checked") return { cls: "is-muted", key: "health.notChecked", icon: "info" };
    return { cls: "is-pending", key: "health.pending", icon: "clock" };
  }
  function healthDetail(mk) {
    if (!mk || !mk.verify) return "";
    var v = mk.verify, parts = [];
    if (v.http_status) parts.push("HTTP " + v.http_status);
    if (v.response_ms !== null && v.response_ms !== undefined) parts.push(v.response_ms + " ms");
    if (v.reason) {
      var base = String(v.reason).replace(/_\d+$/, ""), txt = t("reason." + v.reason);
      if (txt === "reason." + v.reason) txt = t("reason." + base) !== "reason." + base ? t("reason." + base) : v.reason;
      parts.push(txt);
    }
    if (v.checked_at) parts.push(t("health.checked") + " " + U.relativeTime(v.checked_at));
    if (v.next_attempt_at && (v.status === "retry" || v.status === "failed")) parts.push(t("health.nextCheck") + " " + U.formatDateTime(v.next_attempt_at));
    return parts.join(" · ");
  }
  function healthBadge(mk, withText) {
    var h = health(mk), detail = healthDetail(mk);
    return '<span class="health ' + h.cls + '" title="' + esc(t(h.key) + (detail ? " · " + detail : "")) + '">' + U.icon(h.icon, "icon-xs") + (withText === false ? "" : "<span>" + esc(t(h.key)) + "</span>") + "</span>";
  }
  function overlayHtml(kind, mk) {
    var url = externalUrl(mk);
    var open = url ? '<a class="btn btn-sm btn-secondary" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + U.icon("external", "icon-sm") + "<span>" + esc(t("product.openWebsite")) + "</span></a>" : "";
    if (kind === "loading") return '<div class="frame-msg"><span class="pulse-dot" aria-hidden="true"></span><span>' + esc(t("preview.loading")) + "</span></div>";
    if (kind === "restricted") {
      var hero = mk && mk.hero && mk.hero.state === "available" ? U.sameOriginPath(mk.hero.thumb_url || mk.hero.hero_url) : "";
      return '<div class="frame-msg frame-fallback">' + (hero ? '<img class="frame-fallback-img" src="' + esc(hero) + '" alt="" loading="lazy">' : U.icon("shield")) + "<strong>" + esc(t("preview.restricted")) + "</strong><span>" + esc(t("preview.restrictedCopy")) + '</span><span class="t-mono t-meta">' + esc(mk.domain || "") + "</span>" + open + "</div>";
    }
    if (kind === "missing") return '<div class="frame-msg">' + U.icon("globe") + "<strong>" + esc(t("health.noUrl")) + "</strong></div>";
    if (kind === "na") return '<div class="frame-msg">' + U.icon("package") + "<strong>" + esc(t("preview.notLoaded")) + "</strong><span>" + esc(t("preview.notLoadedCopy")) + "</span>" + open + "</div>";
    if (kind === "insecure") {
      var v = mk && mk.verify ? mk.verify.status : "pending";
      var title = v === "failed" ? t("health.failed") : v === "not_checked" ? t("health.notChecked") : t("health.pending");
      var copy = v === "failed" ? t("preview.httpsFailedCopy") : v === "not_checked" ? t("preview.notCheckedCopy") : t("preview.httpsPendingCopy");
      return '<div class="frame-msg">' + U.icon(v === "failed" ? "alert" : "lock") + "<strong>" + esc(title) + "</strong><span>" + esc(copy) + (healthDetail(mk) ? " · " + esc(healthDetail(mk)) : "") + "</span>" + open + "</div>";
    }
    return '<div class="frame-msg">' + U.icon("alert") + "<strong>" + esc(t("preview.blocked")) + "</strong><span>" + esc(t("preview.blockedCopy")) + '</span><div class="row-sm"><button type="button" class="btn btn-sm btn-secondary" data-frame-retry>' + U.icon("refresh", "icon-sm") + "<span>" + esc(t("common.retry")) + "</span></button>" + open + "</div></div>";
  }
  // A site that refuses framing (X-Frame-Options / CSP frame-ancestors) is never forced into an iframe: a compact
  // fallback with the stored hero image and an Open Website button is shown instead. "unconfirmed" still tries.
  function canEmbed(task, mk) { return Boolean(mk && mk.embeddable && mk.secureUrl && mk.embedPolicy !== "restricted" && U.statusKey(task.status) !== "KILL"); }
  function fallbackKind(task, m) { return !m.available ? "missing" : U.statusKey(task.status) === "KILL" ? "na" : m.embeddable && m.embedPolicy === "restricted" ? "restricted" : "insecure"; }

  /* ---------------- controlled iframe queue: lazy, limited concurrency, no reload unless asked ---------------- */
  function createQueue(maxConcurrent) {
    var max = Math.max(1, Number(maxConcurrent) || Number(CFG.maxConcurrentPreviews) || 2);
    var items = [], waiting = [], destroyed = false, paused = false;
    var observer = "IntersectionObserver" in window ? new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        var item = entry.target._fhItem;
        if (!item || destroyed) return;
        item.visible = entry.isIntersecting;
        if (entry.isIntersecting && !item.loaded && !item.loading && waiting.indexOf(item) < 0) { waiting.push(item); pump(); }
      });
    }, { rootMargin: "300px 0px", threshold: 0.01 }) : null;
    function active() { return items.filter(function (i) { return i.loading; }).length; }
    function pump() {
      if (destroyed || paused) return;
      var n = active();
      while (n < max && waiting.length) {
        var item = waiting.shift();
        if (!item.iframe || !item.iframe.isConnected || !item.url || item.loaded) continue;
        start(item); n += 1;
      }
    }
    function start(item) {
      var gen = item.gen = (item.gen || 0) + 1;
      item.loading = true; item.loaded = false;
      if (item.overlay) { item.overlay.hidden = false; item.overlay.innerHTML = overlayHtml("loading"); }
      var done = function (ok) {
        if (item.gen !== gen) return;
        clearTimeout(item.timer); item.loading = false; item.loaded = ok;
        if (item.overlay) { if (ok) item.overlay.hidden = true; else { item.overlay.hidden = false; item.overlay.innerHTML = overlayHtml("blocked", item.market); } }
        pump();
      };
      item.timer = setTimeout(function () { done(false); }, Number(CFG.previewTimeoutMs) || 13000);
      item.iframe.onload = function () { if (item.iframe.getAttribute("src")) done(true); };
      item.iframe.onerror = function () { done(false); };
      item.iframe.setAttribute("src", item.url);
    }
    function add(newItems) {
      newItems.forEach(function (item) {
        if (!item || !item.iframe || !item.url) return;
        items.push(item);
        if (observer) { item.iframe._fhItem = item; observer.observe(item.iframe); } else waiting.push(item);
      });
      pump();
    }
    function reload(item) {
      if (!item || destroyed) return;
      var i = waiting.indexOf(item); if (i >= 0) waiting.splice(i, 1);
      if (item.loading) { clearTimeout(item.timer); item.loading = false; }
      item.loaded = false;
      try { item.iframe.removeAttribute("src"); } catch (e) {}
      start(item);
    }
    function remove(item) {
      var i = items.indexOf(item); if (i >= 0) items.splice(i, 1);
      i = waiting.indexOf(item); if (i >= 0) waiting.splice(i, 1);
      clearTimeout(item.timer);
      if (observer && item.iframe) { try { observer.unobserve(item.iframe); } catch (e) {} }
      if (item.iframe) { item.iframe.onload = null; item.iframe.onerror = null; }
      if (item.loading) { item.loading = false; pump(); }
    }
    function destroy() {
      destroyed = true;
      if (observer) observer.disconnect();
      items.forEach(function (item) { clearTimeout(item.timer); if (item.iframe) { item.iframe.onload = null; item.iframe.onerror = null; } });
      items = []; waiting = [];
    }
    return { add: add, reload: reload, remove: remove, destroy: destroy, pause: function () { paused = true; }, resume: function () { paused = false; pump(); }, stats: function () { return { total: items.length, loading: active(), waiting: waiting.length }; } };
  }
  function requestFullscreen(el) { var fn = el && (el.requestFullscreen || el.webkitRequestFullscreen); if (fn) { try { fn.call(el); } catch (e) {} } }

  /* ---------------- preview studio (in-shell) ---------------- */
  function mountPreview(root, task, opts) {
    opts = opts || {};
    var employee = opts.employee !== false;
    var st = {
      market: defaultMarket(task, U.param("market", "")),
      device: window.innerWidth < 760 ? "phone" : (FH.storage.read(FH.storage.KEYS.DEVICE) || "desktop"),
      fit: true, timer: null
    };
    if (!DEVICES[st.device]) st.device = "desktop";
    function mk() { return task.markets[st.market]; }
    function d() { return DEVICES[st.device]; }
    function render() {
      var cu = employee && task.clickup_url ? U.safeUrl(task.clickup_url) : "";
      root.innerHTML = '<div class="studio">' +
        '<div class="studio-bar"><div class="studio-id">' + heroThumbHtml(task, st.market) + '<div class="min-w-0"><h1 class="studio-title truncate">' + esc(task.name) + '</h1><div class="row-xs row-wrap t-meta">' + U.statusPill(task.status, task.status_color) + (task.sku ? '<span class="t-mono">' + esc(task.sku) + "</span>" : "") + '<span id="pv-health"></span></div></div></div>' +
        '<div class="studio-tools"><div class="seg" role="group" aria-label="' + esc(t("common.market")) + '"><button type="button" class="seg-btn" data-pv-market="MY">MY</button><button type="button" class="seg-btn" data-pv-market="SG">SG</button></div>' +
        '<div class="seg" role="group" aria-label="' + esc(t("preview.device")) + '">' + Object.keys(DEVICES).map(function (k) { return '<button type="button" class="seg-btn" data-pv-device="' + k + '" title="' + esc(t(DEVICES[k].key)) + '" aria-label="' + esc(t(DEVICES[k].key)) + '">' + U.icon(DEVICES[k].icon, "icon-sm") + "</button>"; }).join("") + "</div>" +
        '<div class="seg"><button type="button" class="seg-btn" data-pv-fit="fit">' + esc(t("preview.fit")) + '</button><button type="button" class="seg-btn" data-pv-fit="actual">100%</button></div>' +
        '<button type="button" class="icon-btn" data-pv-reload title="' + esc(t("common.reload")) + '" aria-label="' + esc(t("common.reload")) + '">' + U.icon("refresh", "icon-sm") + '</button><button type="button" class="icon-btn" data-pv-fullscreen title="' + esc(t("preview.fullscreen")) + '" aria-label="' + esc(t("preview.fullscreen")) + '">' + U.icon("maximize", "icon-sm") + "</button>" +
        '<a class="btn btn-sm btn-secondary" id="pv-open" href="#" target="_blank" rel="noopener noreferrer">' + U.icon("external", "icon-sm") + "<span>" + esc(t("product.openWebsite")) + "</span></a>" +
        (employee ? '<button type="button" class="icon-btn" id="pv-more" aria-haspopup="menu" aria-expanded="false" aria-label="' + esc(t("common.more")) + '">' + U.icon("more", "icon-sm") + "</button>" : "") +
        "</div></div>" +
        '<div class="studio-stage" id="pv-stage"><div class="studio-canvas" id="pv-canvas"><div class="device-shell" id="pv-shell"><iframe id="pv-frame" title="' + esc(task.name) + '" referrerpolicy="strict-origin-when-cross-origin" sandbox="' + SANDBOX + '"></iframe><div class="frame-overlay" id="pv-overlay"></div></div></div></div>' +
        '<div class="studio-foot t-meta"><span class="t-mono" id="pv-dims"></span><span id="pv-zoom"></span><span>' + esc(t("preview.sandboxNote")) + "</span></div></div>";
      var more = root.querySelector("#pv-more");
      if (more) more.onclick = function () {
        U.showMenu(more, [
          { label: t("common.details"), icon: "info", href: U.buildUrl("task-details.html", { id: task.id, market: st.market }) },
          { label: t("nav.compare"), icon: "columns", href: U.buildUrl("compare.html", { id: task.id }) },
          { label: t("nav.quickQa"), icon: "clipboard", href: U.buildUrl("qa.html", { id: task.id, market: st.market }) },
          cu ? { label: t("tasks.openInClickUp"), icon: "external", href: cu, external: true } : null
        ]);
      };
      applyMarket(); applyScale();
    }
    function setOverlay(html) { var o = root.querySelector("#pv-overlay"); if (o) { o.innerHTML = html; o.hidden = false; } }
    function loadFrame() {
      var m = mk(), frame = root.querySelector("#pv-frame");
      if (!frame) return;
      clearTimeout(st.timer);
      if (canEmbed(task, m)) {
        setOverlay(overlayHtml("loading"));
        frame.onload = function () { if (!frame.getAttribute("src")) return; clearTimeout(st.timer); var o = root.querySelector("#pv-overlay"); if (o) o.hidden = true; };
        st.timer = setTimeout(function () { setOverlay(overlayHtml("blocked", m)); }, Number(CFG.previewTimeoutMs) || 13000);
        if (frame.getAttribute("src") !== m.secureUrl) frame.setAttribute("src", m.secureUrl); else frame.contentWindow && frame.setAttribute("src", m.secureUrl);
      } else {
        frame.removeAttribute("src");
        setOverlay(overlayHtml(fallbackKind(task, m), m));
      }
    }
    function applyMarket() {
      root.querySelectorAll("[data-pv-market]").forEach(function (b) { var m = b.getAttribute("data-pv-market"); b.disabled = !task.markets[m].available; b.classList.toggle("is-active", m === st.market); b.setAttribute("aria-pressed", String(m === st.market)); });
      root.querySelectorAll("[data-pv-device]").forEach(function (b) { b.classList.toggle("is-active", b.getAttribute("data-pv-device") === st.device); });
      root.querySelectorAll("[data-pv-fit]").forEach(function (b) { b.classList.toggle("is-active", (b.getAttribute("data-pv-fit") === "fit") === st.fit); });
      var h = root.querySelector("#pv-health"); if (h) h.innerHTML = healthBadge(mk());
      var open = root.querySelector("#pv-open"), url = externalUrl(mk());
      if (open) { open.href = url || "#"; open.toggleAttribute("aria-disabled", !url); open.hidden = !url; }
      FH.storage.write(FH.storage.KEYS.MARKET, st.market);
      if (opts.onMarket) opts.onMarket(st.market);
      loadFrame();
    }
    function applyScale() {
      var stage = root.querySelector("#pv-stage"), shell = root.querySelector("#pv-shell"), canvas = root.querySelector("#pv-canvas");
      if (!stage || !shell || !canvas) return;
      var dev = d(), avail = Math.max(260, stage.clientWidth - 24), scale = st.fit ? Math.min(1, avail / dev.w) : 1;
      scale = Math.max(0.2, scale);
      shell.style.width = dev.w + "px"; shell.style.height = dev.h + "px"; shell.style.transform = "scale(" + scale.toFixed(4) + ")";
      shell.classList.toggle("is-phone", st.device === "phone"); shell.classList.toggle("is-tablet", st.device === "tablet");
      canvas.style.width = Math.round(dev.w * scale) + "px"; canvas.style.height = Math.round(dev.h * scale) + "px";
      var dims = root.querySelector("#pv-dims"), zoom = root.querySelector("#pv-zoom");
      if (dims) dims.textContent = dev.w + " × " + dev.h;
      if (zoom) zoom.textContent = Math.round(scale * 100) + "%";
      FH.storage.write(FH.storage.KEYS.DEVICE, st.device);
    }
    var onResize = U.debounce(applyScale, 120);
    root.onclick = function (e) {
      var b;
      if ((b = e.target.closest("[data-pv-market]")) && !b.disabled) { st.market = b.getAttribute("data-pv-market"); applyMarket(); return; }
      if ((b = e.target.closest("[data-pv-device]"))) { st.device = b.getAttribute("data-pv-device"); applyMarket(); applyScale(); return; }
      if ((b = e.target.closest("[data-pv-fit]"))) { st.fit = b.getAttribute("data-pv-fit") === "fit"; root.querySelectorAll("[data-pv-fit]").forEach(function (x) { x.classList.toggle("is-active", x === b); }); applyScale(); return; }
      if (e.target.closest("[data-pv-reload]") || e.target.closest("[data-frame-retry]")) { var f = root.querySelector("#pv-frame"); if (f) f.removeAttribute("src"); loadFrame(); return; }
      if (e.target.closest("[data-pv-fullscreen]")) { requestFullscreen(root.querySelector(".studio-stage")); return; }
      if ((b = e.target.closest("#pv-open")) && b.hasAttribute("aria-disabled")) e.preventDefault();
    };
    window.addEventListener("resize", onResize);
    render();
    return {
      market: function () { return st.market; },
      update: function (next) { if (!next) return; var prevUrl = mk().secureUrl; task = next; if (task.markets[st.market].secureUrl !== prevUrl) render(); else { var h = root.querySelector("#pv-health"); if (h) h.innerHTML = healthBadge(mk()); } },
      relayout: applyScale,
      destroy: function () { clearTimeout(st.timer); window.removeEventListener("resize", onResize); var f = root.querySelector("#pv-frame"); if (f) { f.onload = null; f.removeAttribute("src"); } root.onclick = null; }
    };
  }

  /* ---------------- MY / SG compare (in-shell) ---------------- */
  function mountCompare(root, tasks, initialId, opts) {
    opts = opts || {};
    var employee = opts.employee !== false;
    var st = { id: initialId || (tasks[0] && tasks[0].id), device: window.innerWidth < 760 ? "phone" : "phone", tab: "MY", timers: {} };
    function task() { return tasks.filter(function (x) { return x.id === st.id; })[0] || tasks[0]; }
    function frameCol(item, m) {
      var mk = item.markets[m], d = DEVICES[st.device];
      var h = st.device === "phone" ? 700 : st.device === "tablet" ? 820 : 820;
      return '<section class="cmp-col' + (st.tab !== m ? " is-tab-hidden" : "") + '" data-cmp-col="' + m + '"><div class="cmp-head"><div class="row-sm min-w-0">' + heroThumbHtml(item, m) + '<strong>' + esc(m === "MY" ? t("market.MY") : t("market.SG")) + '</strong><span class="t-meta t-mono truncate">' + esc(mk.domain || t("health.noUrl")) + "</span></div>" +
        '<div class="row-xs">' + healthBadge(mk, false) + '<button type="button" class="icon-btn" data-cmp-reload="' + m + '" title="' + esc(t("common.reload")) + '" aria-label="' + esc(t("common.reload")) + '">' + U.icon("refresh", "icon-sm") + "</button>" + (externalUrl(mk) ? '<a class="icon-btn" href="' + esc(externalUrl(mk)) + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("product.openWebsite")) + '" aria-label="' + esc(t("product.openWebsite")) + '">' + U.icon("external", "icon-sm") + "</a>" : "") + "</div></div>" +
        '<div class="cmp-stage"><div class="cmp-frame" style="width:' + d.w + "px;height:" + h + 'px;--scale:1" data-cmp-wrap="' + m + '"><iframe id="cmp-frame-' + m + '" title="' + esc(item.name + " " + m) + '" referrerpolicy="strict-origin-when-cross-origin" sandbox="' + SANDBOX + '"></iframe><div class="frame-overlay" id="cmp-overlay-' + m + '"></div></div></div></section>';
    }
    function render() {
      var item = task();
      if (!item) { root.innerHTML = '<div class="empty">' + U.icon("columns") + "<h2>" + esc(t("compare.none")) + "</h2></div>"; return; }
      var options = tasks.filter(function (x) { return x.markets.MY.available || x.markets.SG.available; }).map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === item.id ? " selected" : "") + ">" + esc(x.name) + "</option>"; }).join("");
      root.innerHTML = '<div class="studio"><div class="studio-bar"><div class="studio-id min-w-0"><h1 class="studio-title">' + esc(t("compare.title")) + '</h1><select id="cmp-task" class="select select-sm" aria-label="' + esc(t("compare.select")) + '">' + options + "</select></div>" +
        '<div class="studio-tools"><div class="seg">' + Object.keys(DEVICES).map(function (k) { return '<button type="button" class="seg-btn' + (k === st.device ? " is-active" : "") + '" data-cmp-device="' + k + '" title="' + esc(t(DEVICES[k].key)) + '" aria-label="' + esc(t(DEVICES[k].key)) + '">' + U.icon(DEVICES[k].icon, "icon-sm") + "</button>"; }).join("") + "</div>" +
        '<div class="seg cmp-tabs"><button type="button" class="seg-btn' + (st.tab === "MY" ? " is-active" : "") + '" data-cmp-tab="MY">MY</button><button type="button" class="seg-btn' + (st.tab === "SG" ? " is-active" : "") + '" data-cmp-tab="SG">SG</button></div>' +
        (employee ? '<a class="btn btn-sm btn-secondary" href="' + esc(U.buildUrl("preview.html", { id: item.id })) + '">' + U.icon("maximize", "icon-sm") + "<span>" + esc(t("product.fullPreview")) + "</span></a>" : "") + "</div></div>" +
        '<div class="cmp-grid">' + frameCol(item, "MY") + frameCol(item, "SG") + "</div></div>";
      fitFrames(); loadOne("MY"); loadOne("SG");
      if (opts.onTask) opts.onTask(item.id);
    }
    function fitFrames() {
      root.querySelectorAll("[data-cmp-wrap]").forEach(function (wrap) {
        var stage = wrap.parentElement, d = DEVICES[st.device];
        var scale = Math.min(1, Math.max(0.25, (stage.clientWidth - 16) / d.w));
        wrap.style.transform = "scale(" + scale.toFixed(4) + ")";
        stage.style.height = Math.round(parseInt(wrap.style.height, 10) * scale + 16) + "px";
      });
    }
    function loadOne(m) {
      var item = task(), mk = item.markets[m], frame = root.querySelector("#cmp-frame-" + m), overlay = root.querySelector("#cmp-overlay-" + m);
      if (!frame || !overlay) return;
      clearTimeout(st.timers[m]);
      if (!canEmbed(item, mk)) { frame.removeAttribute("src"); overlay.hidden = false; overlay.innerHTML = overlayHtml(fallbackKind(item, mk), mk); return; }
      overlay.hidden = false; overlay.innerHTML = overlayHtml("loading");
      frame.onload = function () { if (!frame.getAttribute("src")) return; clearTimeout(st.timers[m]); overlay.hidden = true; };
      st.timers[m] = setTimeout(function () { overlay.hidden = false; overlay.innerHTML = overlayHtml("blocked", mk); }, Number(CFG.previewTimeoutMs) || 13000);
      frame.setAttribute("src", mk.secureUrl);
    }
    var onResize = U.debounce(fitFrames, 120);
    root.onchange = function (e) { if (e.target.id === "cmp-task") { st.id = e.target.value; render(); } };
    root.onclick = function (e) {
      var b;
      if ((b = e.target.closest("[data-cmp-device]"))) { st.device = b.getAttribute("data-cmp-device"); render(); return; }
      if ((b = e.target.closest("[data-cmp-tab]"))) { st.tab = b.getAttribute("data-cmp-tab"); root.querySelectorAll("[data-cmp-tab]").forEach(function (x) { x.classList.toggle("is-active", x === b); }); root.querySelectorAll("[data-cmp-col]").forEach(function (c) { c.classList.toggle("is-tab-hidden", c.getAttribute("data-cmp-col") !== st.tab); }); fitFrames(); return; }
      if ((b = e.target.closest("[data-cmp-reload]"))) { var f = root.querySelector("#cmp-frame-" + b.getAttribute("data-cmp-reload")); if (f) f.removeAttribute("src"); loadOne(b.getAttribute("data-cmp-reload")); return; }
      if ((b = e.target.closest("[data-frame-retry]"))) { var col = b.closest("[data-cmp-col]"); if (col) loadOne(col.getAttribute("data-cmp-col")); }
    };
    window.addEventListener("resize", onResize);
    render();
    return {
      setTasks: function (next) { tasks = next; },
      destroy: function () { Object.keys(st.timers).forEach(function (k) { clearTimeout(st.timers[k]); }); window.removeEventListener("resize", onResize); root.querySelectorAll("iframe").forEach(function (f) { f.onload = null; f.removeAttribute("src"); }); root.onclick = null; root.onchange = null; },
      relayout: fitFrames
    };
  }

  FH.preview = {
    DEVICES: DEVICES, SANDBOX: SANDBOX, heroHtml: heroHtml, heroThumbHtml: heroThumbHtml, heroState: heroState, heroStateMeta: heroStateMeta, heroPlaceholder: heroPlaceholder,
    health: health, healthBadge: healthBadge, healthDetail: healthDetail, overlayHtml: overlayHtml, canEmbed: canEmbed, externalUrl: externalUrl,
    defaultMarket: defaultMarket, createQueue: createQueue, requestFullscreen: requestFullscreen, mountPreview: mountPreview, mountCompare: mountCompare
  };
})(window);
