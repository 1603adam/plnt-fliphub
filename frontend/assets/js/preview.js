/* PLNT FlipHub 2.4.2 — hero image states, website health labels, controlled preview studio, and easy multi-website Compare. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util;
  var CFG = window.FLIPHUB_CONFIG || {};
  /* 2.6.0: one set of viewports for Preview, Compare and Settings. w × h is the CSS-pixel viewport of the website itself;
     the device border (bezel) is drawn OUTSIDE it. Before, a 1px border inside a border-box shell made "390 × 844"
     a 388 × 842 viewport, Compare used other heights, and Fit ignored the available height. */
  var DEVICES = {
    phone: { key: "preview.phone", w: 390, h: 844, icon: "smartphone", bezel: 5 },
    tablet: { key: "preview.tablet", w: 768, h: 1024, icon: "tablet", bezel: 6 },
    desktop: { key: "preview.desktop", w: 1280, h: 800, icon: "monitor", bezel: 0 }
  };
  /* 2.6.2: three controls only. A remembered "small phone" or "large phone" from an older version becomes Phone. */
  function deviceKey(k, fallback) { return DEVICES[k] ? k : /^phone/.test(String(k || "")) ? "phone" : fallback || "desktop"; }
  function deviceButtons(attr, active) {
    return '<div class="seg device-seg" role="group" aria-label="' + esc(t("preview.device")) + '">' + Object.keys(DEVICES).map(function (k) {
      var on = k === active;
      return '<button type="button" class="seg-btn' + (on ? " is-active" : "") + '" ' + attr + '="' + k + '" aria-pressed="' + on + '" title="' + esc(deviceTitle(k)) + '">' + U.icon(DEVICES[k].icon, "icon-sm") + "<span>" + esc(t(DEVICES[k].key)) + "</span></button>";
    }).join("") + "</div>";
  }
  function deviceTitle(k) { return t(DEVICES[k].key) + " · " + DEVICES[k].w + " × " + DEVICES[k].h; }
  /* Fit: the largest uniform scale at which the whole device fits both ways (never enlarged, never stretched). */
  function fitScale(w, h, availW, availH) { return Math.min(1, Math.max(120, availW) / w, Math.max(200, availH) / h); }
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
    if (p !== "SG") return "MY";
    return p;
  }

  /* ---------------- hero image states ---------------- */
  var HERO_STATE = {
    available: { key: "hero.available", icon: "image", cls: "is-ok" },
    pending: { key: "ph.noImage", icon: "image", cls: "is-neutral" },
    importing: { key: "hero.importing", icon: "download", cls: "is-pending" },
    retry: { key: "ph.noImage", icon: "image", cls: "is-neutral" },
    review: { key: "ph.unavailable", icon: "image", cls: "is-off" },
    unavailable: { key: "ph.unavailable", icon: "image", cls: "is-off" },
    not_applicable: { key: "hero.notApplicable", icon: "package", cls: "is-na" },
    /* 2.5.0: an archived/killed product whose genuine artwork is still stored. The image is preserved and shown,
       labelled as archived. It is deliberately NOT counted as live hero coverage. */
    stored: { key: "hero.stored", icon: "package", cls: "is-na" }
  };
  function heroState(task, m) { var mk = market(task, m); return mk && mk.hero ? mk.hero : { state: "not_applicable" }; }
  function heroStateMeta(state) { return HERO_STATE[state] || HERO_STATE.not_applicable; }

  /* 2.4.2: never display indefinite "Image being prepared" on cards.
     Distinguish killed, unbuilt ("Website not built"), genuinely unavailable, active import, and neutral no-image. */
  function contextMeta(task, state) {
    var c = FH.eligibility ? FH.eligibility.classify(task.status) : "other";
    if (c === "archived") return { key: "ph.archived", icon: "package", cls: "is-na" };
    if (c === "unbuilt") return { key: "ph.unbuilt", icon: "clock", cls: "is-na" };
    if (state === "importing") return { key: "hero.importing", icon: "download", cls: "is-pending" };
    if (state === "unavailable" || state === "review") return { key: "ph.unavailable", icon: "image", cls: "is-off" };
    return { key: "ph.noImage", icon: "image", cls: "is-neutral" };
  }
  function heroPlaceholder(state, compact, task) {
    var meta = task ? contextMeta(task, state) : heroStateMeta(state);
    return '<div class="hero-ph ' + meta.cls + (compact ? " is-compact" : "") + '" role="img" aria-label="' + esc(t(meta.key)) + '">' + U.icon(meta.icon, compact ? "icon-sm" : "icon") + (compact ? "" : "<span>" + esc(t(meta.key)) + "</span>") + "</div>";
  }
  function bestHero(task, m) {
    var chosen = m === "SG" ? "SG" : "MY";
    var best = FH.eligibility && FH.eligibility.bestHeroMarket ? FH.eligibility.bestHeroMarket(task, chosen) : { m: chosen, fallback: false };
    var h = heroState(task, best.m);
    var src = U.sameOriginPath(h.thumb_url || h.hero_url), full = U.sameOriginPath(h.hero_url);
    return { market: best.m, hero: h, src: src, full: full, fallback: best.fallback };
  }
  function heroHtml(task, m, opts) {
    opts = opts || {};
    var pick = bestHero(task, m), h = pick.hero;
    var src = opts.full ? pick.full : pick.src;
    if ((h.state !== "available" && h.state !== "stored") || !src) return heroPlaceholder(h.state, false, task);
    var label = h.thumb_kind === "original-fallback" && !opts.full && opts.showFallbackLabel ? '<span class="hero-tag" title="' + esc(t("hero.fallbackTip")) + '">' + esc(t("hero.originalAsThumb")) + "</span>" : "";
    if (pick.fallback && opts.showAltLabel) label = '<span class="hero-tag is-alt" title="' + esc(t("hero.altMarketTip")) + '">' + esc(t("hero.altMarket", { market: pick.market })) + "</span>" + label;
    var reqMk = market(task, m);
    var siteDown = Boolean(opts.showOfflineBadge && reqMk && reqMk.available && (reqMk.health_state === "temporarily_unavailable" || (reqMk.verify && (reqMk.verify.status === "retry" || reqMk.verify.status === "failed"))));
    if (siteDown) label += '<span class="hero-tag is-offline" data-site-offline title="' + esc(t("wh.lkgOfflineTip")) + '">' + esc(t("wh.tempUnavailable")) + "</span>";
    return '<img class="hero-img" src="' + esc(src) + '" alt="' + esc(task.name + " · " + U.cleanMarket(pick.market)) + '" loading="' + (opts.eager ? "eager" : "lazy") + '" decoding="async" data-hero-img data-hero-market="' + esc(pick.market) + '">' + label;
  }
  function heroThumbHtml(task, m) {
    var pick = bestHero(task, m), h = pick.hero, src = pick.src;
    var meta = task ? contextMeta(task, h.state) : heroStateMeta(h.state);
    if ((h.state === "available" || h.state === "stored") && src) return '<span class="thumb' + (h.state === "stored" ? " is-stored" : "") + '" title="' + esc(h.state === "stored" ? t("hero.storedTip") : (pick.fallback ? t("hero.altMarketTip") : "")) + '"><img src="' + esc(src) + '" alt="" loading="lazy" decoding="async" data-hero-img data-hero-market="' + esc(pick.market) + '"></span>';
    return '<span class="thumb thumb-ph ' + meta.cls + '" title="' + esc(t(meta.key)) + '">' + U.icon(meta.icon, "icon-sm") + "</span>";
  }
  document.addEventListener("error", function (e) {
    var img = e.target;
    if (!img || img.tagName !== "IMG" || !img.hasAttribute("data-hero-img")) return;
    var wrap = document.createElement("span");
    wrap.innerHTML = img.closest(".thumb") ? U.icon("image", "icon-sm") : heroPlaceholder("unavailable", false);
    if (img.closest(".thumb")) { img.parentNode.classList.add("thumb-ph", "is-off"); img.parentNode.replaceChild(wrap.firstChild, img); }
    else img.parentNode.replaceChild(wrap.firstChild, img);
  }, true);

  /* ---------------- website technical health (2.6.8 autonomous monitoring indicators) ---------------- */
  function health(mk) {
    if (mk && !mk.available && mk.verify && mk.verify.status === "invalid") return { cls: "is-fail", key: "health.invalid", icon: "alert" };
    if (!mk || !mk.available) return { cls: "is-muted", key: "health.noUrl", icon: "globe" };
    var v = mk.verify || {}, hs = mk.health_state || "";
    if (v.status === "domain_pending" || hs === "domain_pending") return { cls: "is-review", key: "health.domainPending", icon: "shield" };
    if (v.status === "domain_blocked" || hs === "domain_blocked") return { cls: "is-fail", key: "health.domainBlocked", icon: "shield" };
    if (hs === "manual_review_required") return { cls: "is-review", key: "wh.manualReview", icon: "eye" };
    if (hs === "recovering") return { cls: "is-pending", key: "wh.recovering", icon: "refresh" };
    if (hs === "recovered") return { cls: "is-ok", key: "wh.recovered", icon: "checkCircle" };
    if (v.status === "retry" || v.status === "failed" || hs === "temporarily_unavailable") return { cls: "is-fail", key: "wh.tempUnavailable", icon: "alert" };
    if (v.status === "https_original" || v.status === "verified" || hs === "online") return { cls: "is-ok", key: "wh.online", icon: "lock" };
    if (v.status === "not_checked") return { cls: "is-muted", key: "health.notChecked", icon: "info" };
    return { cls: "is-pending", key: "wh.recoveryPending", icon: "clock" };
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
    if (v.recovered_at && v.status === "verified") parts.push(t("wh.recovered") + " " + U.relativeTime(v.recovered_at));
    else if (v.checked_at) parts.push(t("health.checked") + " " + U.relativeTime(v.checked_at));
    if (v.next_attempt_at && (v.status === "retry" || v.status === "failed")) parts.push(t("health.nextCheck") + " " + U.formatDateTime(v.next_attempt_at));
    return parts.join(" · ");
  }
  function healthBadge(mk, withText) {
    var h = health(mk), detail = healthDetail(mk);
    return '<span class="health ' + h.cls + '" title="' + esc(t(h.key) + (detail ? " · " + detail : "")) + '">' + U.icon(h.icon, "icon-xs") + (withText === false ? "" : "<span>" + esc(t(h.key)) + "</span>") + "</span>";
  }
  function heroSrcOf(mk) { return mk && mk.hero && mk.hero.state === "available" ? U.sameOriginPath(mk.hero.thumb_url || mk.hero.hero_url) : ""; }
  function overlayHtml(kind, mk) {
    var url = externalUrl(mk);
    var open = url ? '<a class="btn btn-sm btn-primary" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + U.icon("external", "icon-sm") + "<span>" + esc(t("product.openWebsite")) + "</span></a>" : "";
    var hero = heroSrcOf(mk);
    var media = function (iconName) { return hero ? '<img class="frame-fallback-img" src="' + esc(hero) + '" alt="" loading="lazy">' : U.icon(iconName); };
    if (kind === "loading") return '<div class="frame-msg"><span class="pulse-dot" aria-hidden="true"></span><span>' + esc(t("preview.loading")) + "</span></div>";
    if (kind === "unconfirmed") return '<div class="frame-msg frame-fallback">' + media("info") + "<strong>" + esc(t("preview.unconfirmedNote")) + "</strong>" + open + "</div>";
    if (kind === "restricted") return '<div class="frame-msg frame-fallback">' + media("shield") + "<strong>" + esc(t("preview.restricted")) + "</strong><span>" + esc(t("preview.restrictedCopy")) + '</span><span class="t-mono t-meta">' + esc((mk && mk.domain) || "") + "</span>" + open + "</div>";
    if (kind === "missing") return '<div class="frame-msg">' + U.icon("globe") + "<strong>" + esc(t("health.noUrl")) + "</strong></div>";
    if (kind === "na") return '<div class="frame-msg' + (hero ? " frame-fallback" : "") + '">' + media("package") + "<strong>" + esc(t("preview.notLoaded")) + "</strong><span>" + esc(t("preview.notLoadedCopy")) + "</span>" + open + "</div>";
    if (kind === "insecure") {
      var v = mk && mk.verify ? mk.verify.status : "pending";
      var isHttps = /^https:\/\//i.test((mk && mk.url) || "");
      var title, copy;
      if (v === "failed") { title = t("health.failed"); copy = t("preview.httpsFailedCopy"); }
      else if (v === "retry") { title = t("health.retry"); copy = t("preview.retryCopy"); }
      else if (v === "not_checked") { title = t("health.notChecked"); copy = t("preview.notCheckedCopy"); }
      else if (v === "domain_pending") { title = t("health.domainPending"); copy = t("preview.domainPendingCopy"); }
      else if (v === "domain_blocked") { title = t("health.domainBlocked"); copy = t("preview.domainBlockedCopy"); }
      else { title = isHttps ? t("health.verifyQueued") : t("health.pending"); copy = isHttps ? t("preview.httpsQueuedCopy") : t("preview.httpsPendingCopy"); }
      var when = mk && mk.verify && mk.verify.next_attempt_at && (v === "retry" || v === "failed") ? " · " + t("preview.nextCheck", { time: U.formatDateTime(mk.verify.next_attempt_at) }) : "";
      return '<div class="frame-msg' + (hero ? " frame-fallback" : "") + '">' + media(v === "failed" || v === "retry" ? "alert" : "lock") + "<strong>" + esc(title) + "</strong><span>" + esc(copy) + (healthDetail(mk) ? " · " + esc(healthDetail(mk)) : "") + esc(when) + "</span>" + open + "</div>";
    }
    return '<div class="frame-msg' + (hero ? " frame-fallback" : "") + '">' + media("alert") + "<strong>" + esc(t("preview.blocked")) + "</strong><span>" + esc(t("preview.blockedCopy")) + '</span><div class="row-sm"><button type="button" class="btn btn-sm btn-secondary" data-frame-retry>' + U.icon("refresh", "icon-sm") + "<span>" + esc(t("common.retry")) + "</span></button>" + open + "</div></div>";
  }
  function canEmbed(task, mk) { return Boolean(mk && mk.embeddable && mk.secureUrl && mk.embedPolicy !== "restricted" && U.statusKey(task.status) !== "KILL"); }
  function fallbackKind(task, m) { return !m.available ? "missing" : U.statusKey(task.status) === "KILL" ? "na" : m.embeddable && m.embedPolicy === "restricted" ? "restricted" : "insecure"; }

  /* ---------------- controlled iframe queue ---------------- */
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
      item.iframe.onload = function () { if (item.iframe.getAttribute("src")) done(item.market && item.market.embedPolicy === "allowed"); };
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

  /* ---------------- 2.4.2 slim preview studio ---------------- */
  function mountPreview(root, task, opts) {
    opts = opts || {};
    var employee = opts.employee !== false;
    function validMarkets() {
      var list = [];
      ["MY", "SG"].forEach(function (m) { var mk = task.markets[m]; if (mk && mk.available) list.push(m); });
      if (list.length === 2 && FH.eligibility && FH.eligibility.normalizeUrl && FH.eligibility.normalizeUrl(task.markets[list[0]].secureUrl || task.markets[list[0]].url) === FH.eligibility.normalizeUrl(task.markets[list[1]].secureUrl || task.markets[list[1]].url)) list = [list[0]];
      return list;
    }
    var valid = validMarkets();
    var paramMarket = U.param("market", "");
    var initialMarket;
    if ((paramMarket === "MY" || paramMarket === "SG") && valid.indexOf(paramMarket) >= 0) initialMarket = paramMarket;
    else {
      var eligMarket = FH.eligibility && FH.eligibility.previewMarket ? FH.eligibility.previewMarket(task, "") : null;
      initialMarket = eligMarket || valid[0] || "MY";
    }
    var st = {
      market: initialMarket,
      device: window.innerWidth < 760 ? "phone" : (FH.storage.read(FH.storage.KEYS.DEVICE) || "desktop"),
      fit: true, timer: null
    };
    st.device = deviceKey(st.device);
    function mk() { return task.markets[st.market]; }
    function d() { return DEVICES[st.device]; }
    function render() {
      var cu = employee && task.clickup_url ? U.safeUrl(task.clickup_url) : "";
      root.innerHTML = '<div class="studio">' +
        '<div class="studio-bar"><div class="studio-id"><a class="btn btn-sm btn-ghost" href="websites.html" data-back aria-label="' + esc(t("common.back")) + '">' + U.icon("arrowLeft", "icon-sm") + '</a>' +
          '<div class="min-w-0"><h1 class="studio-title truncate">' + esc(task.name) + '</h1><div class="row-xs row-wrap t-meta">' + (employee ? U.statusPill(task.status, task.status_color) : "") + '<span id="pv-health"></span></div></div></div>' +
        '<div class="studio-tools">' + (valid.length === 2 ? '<div class="seg" role="group" aria-label="' + esc(t("common.market")) + '">' + valid.map(function (m) { return '<button type="button" class="seg-btn" data-pv-market="' + m + '">' + m + "</button>"; }).join("") + "</div>" : "") +
          deviceButtons("data-pv-device", st.device) +
          '<div class="seg" role="group" aria-label="' + esc(t("preview.size")) + '"><button type="button" class="seg-btn" data-pv-fit="fit" title="' + esc(t("preview.fitTip")) + '">' + esc(t("preview.fit")) + '</button><button type="button" class="seg-btn" data-pv-fit="actual" title="' + esc(t("preview.actualTip")) + '">100%</button></div>' +
          '<button type="button" class="icon-btn" data-pv-reload title="' + esc(t("common.reload")) + '" aria-label="' + esc(t("common.reload")) + '">' + U.icon("refresh", "icon-sm") + "</button>" +
          '<button type="button" class="icon-btn" data-pv-fullscreen title="' + esc(t("preview.fullscreen")) + '" aria-label="' + esc(t("preview.fullscreen")) + '">' + U.icon("maximize", "icon-sm") + "</button>" +
          '<a class="btn btn-sm btn-primary" id="pv-open" href="#" target="_blank" rel="noopener noreferrer">' + U.icon("external", "icon-sm") + "<span>" + esc(t("product.openWebsite")) + "</span></a>" +
          (cu ? '<a class="btn btn-sm btn-secondary" href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("tasks.openInClickUp")) + '" aria-label="' + esc(t("tasks.openInClickUp")) + '">' + U.icon("branch", "icon-sm") + '<span class="hide-md">ClickUp</span></a>' : "") +
        "</div></div>" +
        '<div class="studio-stage" id="pv-stage"><div class="studio-canvas" id="pv-canvas"><div class="device-shell" id="pv-shell"><div class="device-view" id="pv-view"><iframe id="pv-frame" title="' + esc(task.name) + '" referrerpolicy="strict-origin-when-cross-origin" sandbox="' + SANDBOX + '"></iframe><div class="frame-overlay" id="pv-overlay"></div></div></div></div></div>' +
        '<div class="studio-foot t-meta"><span id="pv-dims" class="t-mono"></span><span id="pv-zoom" class="t-mono"></span><span>' + esc(t("preview.sandboxNote")) + "</span></div><p class=\"studio-note t-meta\">" + esc(t("preview.viewportNote")) + "</p></div>";
      applyMarket(); applyScale();
    }
    function setOverlay(html) { var o = root.querySelector("#pv-overlay"); if (o) { o.classList.remove("is-note"); o.innerHTML = html; o.hidden = false; } }
    function loadFrame() {
      var m = mk(), frame = root.querySelector("#pv-frame");
      if (!frame) return;
      clearTimeout(st.timer);
      var gen = st.gen = (st.gen || 0) + 1;
      if (canEmbed(task, m)) {
        setOverlay(overlayHtml("loading"));
        frame.onload = function () {
          if (gen !== st.gen || !frame.getAttribute("src")) return;
          clearTimeout(st.timer);
          var o = root.querySelector("#pv-overlay"); if (!o) return;
          if (m.embedPolicy === "allowed") { o.hidden = true; return; }
          o.classList.add("is-note"); o.hidden = false;
          o.innerHTML = '<div class="frame-note"><span>' + esc(t("preview.unconfirmedNote")) + "</span>" + (externalUrl(m) ? '<a class="btn btn-xs btn-secondary" href="' + esc(externalUrl(m)) + '" target="_blank" rel="noopener noreferrer">' + esc(t("product.openWebsite")) + "</a>" : "") + "</div>";
        };
        st.timer = setTimeout(function () { if (gen === st.gen) setOverlay(overlayHtml("blocked", m)); }, Number(CFG.previewTimeoutMs) || 13000);
        if (frame.getAttribute("src") !== m.secureUrl) frame.setAttribute("src", m.secureUrl); else frame.contentWindow && frame.setAttribute("src", m.secureUrl);
      } else {
        frame.onload = null;
        frame.removeAttribute("src");
        setOverlay(overlayHtml(fallbackKind(task, m), m));
      }
    }
    function applyMarket() {
      root.querySelectorAll("[data-pv-market]").forEach(function (b) { var m = b.getAttribute("data-pv-market"); b.disabled = !task.markets[m].available; b.classList.toggle("is-active", m === st.market); b.setAttribute("aria-pressed", String(m === st.market)); });
      root.querySelectorAll("[data-pv-device]").forEach(function (b) { var on = b.getAttribute("data-pv-device") === st.device; b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on)); });
      paintFit();
      var h = root.querySelector("#pv-health"); if (h) h.innerHTML = healthBadge(mk());
      var open = root.querySelector("#pv-open"), url = externalUrl(mk());
      if (open) { open.href = url || "#"; open.toggleAttribute("aria-disabled", !url); open.hidden = !url; }
      FH.storage.write(FH.storage.KEYS.MARKET, st.market);
      if (opts.onMarket) opts.onMarket(st.market);
      loadFrame();
    }
    function paintFit() { root.querySelectorAll("[data-pv-fit]").forEach(function (b) { var on = (b.getAttribute("data-pv-fit") === "fit") === st.fit; b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on)); }); }
    function applyScale() {
      var stage = root.querySelector("#pv-stage"), shell = root.querySelector("#pv-shell"), canvas = root.querySelector("#pv-canvas"), view = root.querySelector("#pv-view"), frame = root.querySelector("#pv-frame");
      if (!stage || !shell || !canvas || !view) return;
      var dev = d(), b = dev.bezel, full = document.fullscreenElement === stage, cs = window.getComputedStyle(stage);
      var top = stage.getBoundingClientRect().top + window.scrollY, room = full ? window.innerHeight : Math.max(380, window.innerHeight - top - 62);
      stage.style.maxHeight = st.fit || full ? "" : room + "px";
      var scale = st.fit ? fitScale(dev.w + b * 2, dev.h + b * 2, stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), room - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 2) : 1;
      view.style.width = dev.w + "px"; view.style.height = dev.h + "px";
      shell.style.width = dev.w + b * 2 + "px"; shell.style.height = dev.h + b * 2 + "px"; shell.style.padding = b + "px";
      shell.style.transform = scale === 1 ? "none" : "scale(" + scale.toFixed(5) + ")";
      shell.classList.toggle("is-phone", dev.icon === "smartphone"); shell.classList.toggle("is-tablet", st.device === "tablet");
      canvas.style.width = Math.floor((dev.w + b * 2) * scale) + "px"; canvas.style.height = Math.floor((dev.h + b * 2) * scale) + "px";
      var dims = root.querySelector("#pv-dims"), zoom = root.querySelector("#pv-zoom");
      if (dims) dims.textContent = (frame ? frame.clientWidth + " × " + frame.clientHeight : dev.w + " × " + dev.h) + " CSS px";      // measured, not the preset's label
      if (zoom) zoom.textContent = Math.round(scale * 100) + "%";
      FH.storage.write(FH.storage.KEYS.DEVICE, st.device);
    }
    var onResize = U.debounce(applyScale, 120);
    root.onclick = function (e) {
      var b;
      if ((b = e.target.closest("[data-pv-market]")) && !b.disabled) { st.market = b.getAttribute("data-pv-market"); applyMarket(); return; }
      if ((b = e.target.closest("[data-pv-device]"))) { st.device = b.getAttribute("data-pv-device"); applyMarket(); applyScale(); return; }
      if ((b = e.target.closest("[data-pv-fit]"))) { st.fit = b.getAttribute("data-pv-fit") === "fit"; paintFit(); applyScale(); return; }
      if (e.target.closest("[data-pv-reload]") || e.target.closest("[data-frame-retry]")) { var f = root.querySelector("#pv-frame"); if (f) f.removeAttribute("src"); loadFrame(); return; }
      if (e.target.closest("[data-pv-fullscreen]")) { requestFullscreen(root.querySelector(".studio-stage")); return; }
      if ((b = e.target.closest("#pv-open")) && b.hasAttribute("aria-disabled")) e.preventDefault();
    };
    window.addEventListener("resize", onResize);
    document.addEventListener("fullscreenchange", onResize);
    render();
    return {
      market: function () { return st.market; },
      update: function (next) { if (!next) return; var prevUrl = mk().secureUrl; task = next; if (task.markets[st.market].secureUrl !== prevUrl) render(); else { var h = root.querySelector("#pv-health"); if (h) h.innerHTML = healthBadge(mk()); } },
      relayout: applyScale,
      destroy: function () { clearTimeout(st.timer); window.removeEventListener("resize", onResize); document.removeEventListener("fullscreenchange", onResize); var f = root.querySelector("#pv-frame"); if (f) { f.onload = null; f.removeAttribute("src"); } root.onclick = null; }
    };
  }

  /* ---------------- 2.4.2 easy multi-website & MY/SG compare studio ---------------- */
  function mountCompare(root, tasksIn, initialSpec, opts) {
    opts = opts || {};
    var employee = opts.employee !== false;
    var E = FH.eligibility;
    function itemOk(x) {
      if (!employee) return x.status === "RUNNING" && (x.markets.MY.available || x.markets.SG.available);
      return E && E.compareItemEligible ? E.compareItemEligible(x).ok : canEmbed(x, x.markets.MY) || canEmbed(x, x.markets.SG);
    }
    var tasks = (tasksIn || []).filter(itemOk);
    function byId(id) { return tasks.filter(function (x) { return x.id === id; })[0] || null; }
    function bestM(item, pref) {
      if (!item) return "MY";
      if (pref && canEmbed(item, item.markets[pref])) return pref;
      if (canEmbed(item, item.markets.MY)) return "MY";
      if (canEmbed(item, item.markets.SG)) return "SG";
      return defaultMarket(item, pref || "MY");
    }
    function distinctMarkets(item) {
      if (!item) return [];
      var list = ["MY", "SG"].filter(function (m) { return employee ? E.marketPreviewable(item, m) : Boolean(item.markets[m] && item.markets[m].available); });
      if (list.length === 2 && E && E.normalizeUrl && E.normalizeUrl(mUrl(item, "MY")) === E.normalizeUrl(mUrl(item, "SG"))) return [list[0]];
      return list;
    }
    function initSlots() {
      var idsParam = Array.isArray(initialSpec) ? initialSpec : (typeof initialSpec === "string" && initialSpec ? initialSpec.split(",") : []);
      idsParam = idsParam.map(function (s) { return U.cleanId(s); }).filter(Boolean);
      if (idsParam.length >= 2) {
        return idsParam.slice(0, 3).map(function (id) {
          var item = byId(id) || tasks[0];
          return item ? { id: item.id, market: bestM(item, "MY") } : null;
        }).filter(Boolean);
      }
      var one = (idsParam[0] && byId(idsParam[0])) || tasks.filter(function (x) { return E && E.compareEligibility(x).ok; })[0] || tasks[0];
      if (!one) return [];
      if (E && E.compareEligibility(one).ok) {
        return [{ id: one.id, market: "MY" }, { id: one.id, market: "SG" }];
      }
      var second = tasks.filter(function (x) { return x.id !== one.id; })[0] || one;
      return [{ id: one.id, market: bestM(one, "MY") }, { id: second.id, market: bestM(second, "MY") }];
    }

    var st = {
      slots: initSlots(),
      device: window.innerWidth < 760 ? "phone" : "desktop",
      fit: true,
      tab: 0,
      q: "", cat: "", marketer: "",
      timers: {}, loadedUrls: {}, gens: {}
    };
    var DEVW = {}, DEVH = {};
    Object.keys(DEVICES).forEach(function (k) { DEVW[k] = DEVICES[k].w; DEVH[k] = DEVICES[k].h; });

    function mUrl(item, m) { return item && item.markets[m] ? (item.markets[m].secureUrl || item.markets[m].url || "") : ""; }
    function mkCanEmbed(item, m) {
      if (!item || !item.markets[m]) return false;
      if (!employee) return Boolean(item.markets[m].url || item.markets[m].secureUrl);
      return canEmbed(item, item.markets[m]);
    }
    function filteredPool(currentId) {
      var q = st.q.trim().toLowerCase();
      return tasks.filter(function (x) {
        if (x.id === currentId) return true;
        if (st.cat && x.niche !== st.cat) return false;
        if (st.marketer && !(x.marketers || []).some(function (m) { return m.key === st.marketer; })) return false;
        if (q && (x._search || x.name.toLowerCase()).indexOf(q) < 0) return false;
        return true;
      });
    }

    function panel(slot, idx) {
      var item = byId(slot.id) || tasks[0];
      if (!item) return "";
      var m = slot.market, mk = item.markets[m] || { available: false };
      var mks = distinctMarkets(item);
      var pool = filteredPool(item.id);
      var selId = idx === 0 ? 'id="cmp-task" ' : "";
      var optsHtml = pool.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === item.id ? " selected" : "") + ">" + esc(x.name) + "</option>"; }).join("");
      return '<section class="cmp2-panel' + (st.tab !== idx ? " is-tab-hidden" : "") + '" data-cmp-slot="' + idx + '">' +
        '<div class="cmp2-head">' +
          '<div class="cmp2-head-l">' +
            heroThumbHtml(item, m) +
            '<select ' + selId + 'class="select select-sm cmp-slot-sel" data-cmp-select="' + idx + '" aria-label="' + esc(t("compare.select")) + '">' + optsHtml + "</select>" +
            (mks.length > 1 ? '<div class="seg seg-sm" role="group" aria-label="' + esc(t("common.market")) + '">' + mks.map(function (c) { return '<button type="button" class="seg-btn' + (m === c ? " is-active" : "") + '" data-cmp-mk="' + idx + '" data-m="' + c + '">' + c + "</button>"; }).join("") + "</div>" : '<span class="mkt-pill is-ok">' + esc(m) + "</span>") +
          "</div>" +
          '<div class="cmp2-head-r">' +
            '<button type="button" class="icon-btn" data-cmp-reload="' + idx + '" title="' + esc(t("common.reload")) + '" aria-label="' + esc(t("common.reload")) + '">' + U.icon("refresh", "icon-sm") + "</button>" +
            '<a class="icon-btn" href="' + esc(U.buildUrl("preview.html", { id: item.id, market: m })) + '" title="' + esc(t("product.fullPreview")) + '" aria-label="' + esc(t("product.fullPreview")) + '">' + U.icon("maximize", "icon-sm") + "</a>" +
            (mUrl(item, m) ? '<a class="icon-btn" href="' + esc(mUrl(item, m)) + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("product.openWebsite")) + '" aria-label="' + esc(t("product.openWebsite")) + '">' + U.icon("external", "icon-sm") + "</a>" : "") +
            (st.slots.length > 2 ? '<button type="button" class="icon-btn" data-cmp-remove="' + idx + '" title="' + esc(t("cmp.remove")) + '" aria-label="' + esc(t("cmp.remove")) + '">' + U.icon("x", "icon-sm") + "</button>" : "") +
          "</div>" +
        "</div>" +
        '<div class="cmp2-stage" data-cmp-stage="' + idx + '"><div class="cmp2-scale" data-cmp-wrap="' + idx + '"><iframe id="cmp-frame-' + idx + '" title="' + esc(item.name + " " + m) + '" referrerpolicy="strict-origin-when-cross-origin" sandbox="' + SANDBOX + '"></iframe><div class="frame-overlay" id="cmp-overlay-' + idx + '"></div></div></div>' +
      "</section>";
    }

    function render(reloadFrames) {
      if (!tasks.length || !st.slots.length) {
        root.innerHTML = '<div class="empty">' + U.icon("columns") + "<h2>" + esc(t("compare.none")) + "</h2><p>" + esc(t("cmp2.emptyCopy")) + "</p></div>";
        return;
      }
      var cats = Object.create(null), mkts = Object.create(null);
      tasks.forEach(function (x) {
        if (x.niche) cats[x.niche] = 1;
        (x.marketers || []).forEach(function (m) { mkts[m.key] = m.name; });
      });
      var catOpts = Object.keys(cats).sort().map(function (c) { return '<option value="' + esc(c) + '"' + (st.cat === c ? " selected" : "") + ">" + esc(c) + "</option>"; }).join("");
      var mktOpts = Object.keys(mkts).sort().map(function (k) { return '<option value="' + esc(k) + '"' + (st.marketer === k ? " selected" : "") + ">" + esc(mkts[k]) + "</option>"; }).join("");

      root.innerHTML = '<div class="cmp2 studio-compare">' +
        '<div class="cmp2-bar panel">' +
          '<div class="cmp2-picker">' +
            '<label class="search cmp2-q">' + U.icon("search", "icon-sm") + '<input type="search" id="cmp-q" value="' + esc(st.q) + '" placeholder="' + esc(t("filter.searchPlaceholder")) + '" aria-label="' + esc(t("filter.search")) + '"></label>' +
            (catOpts ? '<select id="cmp-cat" class="select select-sm" aria-label="' + esc(t("field.niche")) + '"><option value="">' + esc(t("filter.allNiches")) + "</option>" + catOpts + "</select>" : "") +
            (mktOpts ? '<select id="cmp-mkt" class="select select-sm" aria-label="' + esc(t("col.marketer")) + '"><option value="">' + esc(t("filter.allMarketers")) + "</option>" + mktOpts + "</select>" : "") +
          "</div>" +
          '<div class="cmp2-tools">' +
            deviceButtons("data-cmp-device", st.device) +
            '<div class="seg cmp2-tabs" role="group" aria-label="Panel">' + st.slots.map(function (sl, i) { return '<button type="button" class="seg-btn' + (st.tab === i ? " is-active" : "") + '" data-cmp-tab="' + i + '">#' + (i + 1) + "</button>"; }).join("") + "</div>" +
            (st.slots.length < 3 && tasks.length >= 2 ? '<button type="button" class="btn btn-sm btn-secondary hide-md" id="cmp-add">' + U.icon("plus", "icon-sm") + "<span>" + esc(t("cmp.addPanel")) + "</span></button>" : "") +
            '<button type="button" class="icon-btn" data-cmp-reload-all title="' + esc(t("common.reload")) + '" aria-label="' + esc(t("common.reload")) + '">' + U.icon("refresh", "icon-sm") + "</button>" +
            '<button type="button" class="icon-btn" data-cmp-fs title="' + esc(t("preview.fullscreen")) + '" aria-label="' + esc(t("preview.fullscreen")) + '">' + U.icon("maximize", "icon-sm") + "</button>" +
          "</div>" +
        "</div>" +
        '<div class="cmp2-grid' + (st.slots.length === 3 ? " is-3" : "") + '">' + st.slots.map(panel).join("") + "</div>" +
        '<details class="cmp2-details panel"><summary>' + esc(t("common.details")) + '</summary><dl class="field-grid compact">' +
          st.slots.map(function (sl, i) {
            var item = byId(sl.id); if (!item) return "";
            var mk = item.markets[sl.market] || {};
            return '<div><dt>#' + (i + 1) + " " + esc(item.name) + " (" + esc(sl.market) + ')</dt><dd class="t-mono">' + esc(mUrl(item, sl.market)) + '</dd></div>';
          }).join("") +
        '</dl><p class="t-meta">' + esc(t("cmp2.detailsNote")) + "</p></details>" +
      "</div>";

      fit();
      st.slots.forEach(function (_, idx) { loadSlot(idx, reloadFrames !== false); });
      if (opts.onChange) opts.onChange(st.slots);
    }

    function fit() {
      root.querySelectorAll("[data-cmp-wrap]").forEach(function (wrap) {
        var stage = wrap.parentElement;
        var dw = DEVW[st.device] || DEVW.desktop, dh = DEVH[st.device] || DEVH.desktop;
        var avail = Math.max(120, (stage.clientWidth || 500) - 16);
        var scale = st.fit ? fitScale(dw, dh, avail, Math.max(420, window.innerHeight - 240)) : 1;
        wrap.style.width = dw + "px"; wrap.style.height = dh + "px";
        wrap.style.transform = "scale(" + scale.toFixed(4) + ")";
        stage.style.height = Math.round(dh * scale + 18) + "px";
      });
    }

    function loadSlot(idx, force) {
      var sl = st.slots[idx]; if (!sl) return;
      var item = byId(sl.id);
      var frame = root.querySelector("#cmp-frame-" + idx), overlay = root.querySelector("#cmp-overlay-" + idx);
      if (!frame || !overlay) return;
      clearTimeout(st.timers[idx]);
      if (!item) {
        frame.onload = null; frame.removeAttribute("src"); st.loadedUrls[idx] = null;
        overlay.hidden = false; overlay.innerHTML = overlayHtml("missing");
        return;
      }
      var mk = item.markets[sl.market], target = mUrl(item, sl.market);
      if (!mkCanEmbed(item, sl.market)) {
        frame.onload = null; frame.removeAttribute("src"); st.loadedUrls[idx] = null; st.gens[idx] = (st.gens[idx] || 0) + 1;
        overlay.hidden = false;
        overlay.innerHTML = overlayHtml(fallbackKind(item, mk), mk);
        return;
      }
      if (!force && st.loadedUrls[idx] === target && frame.getAttribute("src") === target) return;
      st.loadedUrls[idx] = target;
      overlay.hidden = false; overlay.innerHTML = overlayHtml("loading");
      var gen = st.gens[idx] = (st.gens[idx] || 0) + 1;
      frame.onload = function () {
        if (gen !== st.gens[idx] || !frame.getAttribute("src")) return;
        clearTimeout(st.timers[idx]);
        if (mk.embedPolicy === "allowed") { overlay.hidden = true; return; }
        overlay.hidden = false;
        overlay.innerHTML = overlayHtml("unconfirmed", mk);
      };
      frame.onerror = function () { if (gen !== st.gens[idx]) return; clearTimeout(st.timers[idx]); overlay.hidden = false; overlay.innerHTML = overlayHtml("blocked", mk); };
      st.timers[idx] = setTimeout(function () { if (gen !== st.gens[idx]) return; overlay.hidden = false; overlay.innerHTML = overlayHtml("blocked", mk); }, Number(CFG.previewTimeoutMs) || 13000);
      frame.setAttribute("src", target);
    }

    var onResize = U.debounce(fit, 120);
    window.addEventListener("resize", onResize);
    function refreshSelects() {
      root.querySelectorAll("[data-cmp-select]").forEach(function (sel) {
        var idx = Number(sel.getAttribute("data-cmp-select")), curId = st.slots[idx] && st.slots[idx].id;
        var pool = filteredPool(curId);
        sel.innerHTML = pool.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === curId ? " selected" : "") + ">" + esc(x.name) + "</option>"; }).join("");
      });
    }
    root.addEventListener("input", function (e) {
      if (e.target && e.target.id === "cmp-q") { st.q = e.target.value; refreshSelects(); }
    });
    root.onchange = function (e) {
      if (e.target && e.target.id === "cmp-cat") { st.cat = e.target.value; refreshSelects(); return; }
      if (e.target && e.target.id === "cmp-mkt") { st.marketer = e.target.value; refreshSelects(); return; }
      if (e.target && e.target.hasAttribute("data-cmp-select")) {
        var idx = Number(e.target.getAttribute("data-cmp-select"));
        var nextItem = byId(e.target.value);
        if (nextItem) {
          st.slots[idx] = { id: nextItem.id, market: bestM(nextItem, st.slots[idx].market) };
          render(true);
        }
      }
    };
    root.onclick = function (e) {
      var b;
      if ((b = e.target.closest("[data-cmp-device]"))) {
        st.device = b.getAttribute("data-cmp-device");
        root.querySelectorAll("[data-cmp-device]").forEach(function (x) { x.classList.toggle("is-active", x === b); x.setAttribute("aria-pressed", String(x === b)); });
        fit(); return;
      }
      if ((b = e.target.closest("[data-cmp-tab]"))) {
        st.tab = Number(b.getAttribute("data-cmp-tab"));
        root.querySelectorAll("[data-cmp-tab]").forEach(function (x) { x.classList.toggle("is-active", x === b); });
        root.querySelectorAll("[data-cmp-slot]").forEach(function (c) { c.classList.toggle("is-tab-hidden", Number(c.getAttribute("data-cmp-slot")) !== st.tab); });
        setTimeout(fit, 10); return;
      }
      if ((b = e.target.closest("[data-cmp-mk]"))) {
        var idx = Number(b.getAttribute("data-cmp-mk"));
        st.slots[idx].market = b.getAttribute("data-m");
        render(true); return;
      }
      if (e.target.closest("#cmp-add") && st.slots.length < 3) {
        var used = st.slots.map(function (s) { return s.id; });
        var pick = tasks.filter(function (x) { return used.indexOf(x.id) < 0; })[0] || tasks[0];
        if (pick) { st.slots.push({ id: pick.id, market: bestM(pick, "MY") }); render(true); }
        return;
      }
      if ((b = e.target.closest("[data-cmp-remove]")) && st.slots.length > 2) {
        var ri = Number(b.getAttribute("data-cmp-remove"));
        st.slots.splice(ri, 1);
        if (st.tab >= st.slots.length) st.tab = st.slots.length - 1;
        render(true); return;
      }
      if ((b = e.target.closest("[data-cmp-reload]"))) { loadSlot(Number(b.getAttribute("data-cmp-reload")), true); return; }
      if (e.target.closest("[data-cmp-reload-all]")) { st.slots.forEach(function (_, i) { loadSlot(i, true); }); return; }
      if (e.target.closest("[data-cmp-fs]")) { requestFullscreen(root.querySelector(".cmp2") || root); return; }
      if (e.target.closest("[data-frame-retry]")) { var col = e.target.closest("[data-cmp-slot]"); if (col) loadSlot(Number(col.getAttribute("data-cmp-slot")), true); return; }
    };
    render(false);
    return {
      setTasks: function (nextRaw) {
        tasks = (nextRaw || []).filter(itemOk);
        if (!tasks.length) { root.innerHTML = '<div class="empty">' + U.icon("columns") + "<h2>" + esc(t("compare.none")) + "</h2><p>" + esc(t("cmp2.emptyCopy")) + "</p></div>"; return; }
        var changed = false;
        st.slots.forEach(function (sl) { if (!byId(sl.id)) { sl.id = tasks[0].id; sl.market = bestM(tasks[0], "MY"); changed = true; } });
        if (changed || !root.querySelector(".cmp2-panel")) render(true); else refreshSelects();
      },
      relayout: fit,
      destroy: function () {
        Object.keys(st.timers).forEach(function (k) { clearTimeout(st.timers[k]); });
        window.removeEventListener("resize", onResize);
        root.querySelectorAll("iframe").forEach(function (f) { f.onload = null; f.onerror = null; f.removeAttribute("src"); });
        root.innerHTML = "";
      }
    };
  }

  FH.preview = {
    DEVICES: DEVICES, deviceKey: deviceKey, SANDBOX: SANDBOX, heroHtml: heroHtml, heroThumbHtml: heroThumbHtml, heroState: heroState, heroStateMeta: heroStateMeta, heroPlaceholder: heroPlaceholder,
    health: health, healthBadge: healthBadge, healthDetail: healthDetail, overlayHtml: overlayHtml, canEmbed: canEmbed, externalUrl: externalUrl,
    defaultMarket: defaultMarket, createQueue: createQueue, requestFullscreen: requestFullscreen, mountPreview: mountPreview, mountCompare: mountCompare
  };
})(window);
