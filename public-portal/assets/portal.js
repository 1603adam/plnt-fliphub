/* PLNT FlipHub Public Customer Portal — runs on the Public Worker only (never contacts employee APIs).
   Shows ONLY products returned by /api/public/catalogue (sanitized RUNNING products on approved domains). */
(function () {
  "use strict";
  var lang = "en", cat = "", q = "", market = "", sort = "recent";   // 2.6.6: no "images first" default
  var shown = 24, PAGE_SIZE = 24, recentOrder = [];
  function recentRank(p) { var i = recentOrder.indexOf(p.pid); return i < 0 ? 1e9 : i; }
  var products = [], enabled = false;
  var imgState = Object.create(null), imgCooldown = Object.create(null), preloadQueue = [], preloadActive = 0, MAX_PRELOAD = 3, preloadSeen = Object.create(null);
  /* 2.5.0 (corrected): bounded, exponential retry. 30 s after the first failure, then 60 s, 120 s ... capped at 10 min,
     and no more automatic attempts after 6 failures of the same image version (a new published version has a new key
     and starts fresh). This prevents both a permanent "failed" state and an endless retry storm. */
  var imgFails = Object.create(null), MAX_IMG_FAILS = 6;
  function cooldownMs(k) { return Math.min(30000 * Math.pow(2, Math.max(0, (imgFails[k] || 1) - 1)), 600000); }
  function isCooling(k) { return Boolean(imgCooldown[k]) && Date.now() - imgCooldown[k] < cooldownMs(k); }
  function noteFailure(k) { imgFails[k] = (imgFails[k] || 0) + 1; imgCooldown[k] = Date.now(); imgState[k] = "failed"; }
  function imgKey(p) { return p.pid + ":" + (p.iv || ""); }
  /* 2.5.0 (corrected): the public hero routes are built explicitly and never by rewriting another URL.
     /i/{pid}            manifest image (thumbnail when published, original otherwise)
     /i/{pid}/hero       original hero route, used for the single bounded retry
     The version parameter is appended separately so it can never collide with the path. */
  function heroSrc(p) { return "/i/" + encodeURIComponent(p.pid) + (p.iv ? "?v=" + encodeURIComponent(p.iv) : ""); }
  function heroRetrySrc(p, attempt) {
    var base = heroSrc(p);
    return attempt ? base + (base.indexOf("?") >= 0 ? "&" : "?") + "r=" + encodeURIComponent(String(attempt)) : base;
  }
  function heroOriginalSrc(p) { return "/i/" + encodeURIComponent(p.pid) + "/hero?t=" + Date.now(); }
  function imgTag(p, key, src, prioAttr) {
    return '<img src="' + src + '" alt="' + esc(p.name) + '"' + (prioAttr || "") + ' decoding="async" data-pub-img data-pid="' + esc(p.pid) + '" data-img-key="' + esc(key) + '">';
  }
  function neutralPlaceholder(p) {
    /* 2.6.6 §19: a quiet neutral placeholder. The product name is already printed under the card, so it is not
       repeated here in large type, and the card never dominates the page with oversized "unavailable" text. */
    return '<div class="pub-ph" role="img" aria-label="' + esc(t("noImage")) + '"><span class="pub-ph-mark" aria-hidden="true"><svg viewBox="0 0 64 64" width="34" height="34" fill="none"><path d="M18 46c0-18 14-28 30-28 0 18-10 30-28 30Z" fill="currentColor" opacity=".35"/><path d="M14 50c6-12 14-20 26-25" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg></span><span class="pub-ph-text">' + esc(t("noImage")) + "</span></div>";
  }
  function pumpPreload() {
    while (preloadActive < MAX_PRELOAD && preloadQueue.length) {
      var job = preloadQueue.shift();
      if (!job || imgState[job.key] === "loaded" || imgState[job.key] === "failed") continue;
      preloadActive += 1;
      (function (j) {
        var loader = new Image();
        loader.decoding = "async";
        loader.onload = function () {
          imgState[j.key] = "loaded"; delete imgFails[j.key]; delete imgCooldown[j.key];
          preloadActive -= 1; pumpPreload();
          syncCardImages();   // a recovered image replaces its placeholder immediately, without a page reload
        };
        loader.onerror = function () {
          if (!j.attempt && j.original) {
            j.attempt = 1; loader.src = j.original;
          } else {
            noteFailure(j.key);
            preloadActive -= 1; pumpPreload();
          }
        };
        loader.src = j.src;
      })(job);
    }
  }
  function schedulePreload(list) {
    list.forEach(function (p) {
      if (!p || !p.image) return;
      var key = imgKey(p);
      if (imgState[key] === "loaded") return;
      /* 2.5.0 (corrected): a failed image is no longer failed forever. While the cooldown runs it is left alone
         (no retry storm); once the cooldown has elapsed the failure is cleared and the image is retried, so a
         temporary origin problem or a late-arriving stored image recovers without a page reload. */
      if (imgState[key] === "failed") {
        if (isCooling(key)) return;
        delete imgState[key];
        delete preloadSeen[key];
      }
      if (preloadSeen[key]) return;
      preloadSeen[key] = 1;
      preloadQueue.push({ key: key, src: heroRetrySrc(p, imgFails[key] || 0), original: heroOriginalSrc(p) });
    });
    pumpPreload();
  }
  document.addEventListener("load", function (e) {
    var img = e.target;
    if (img && img.tagName === "IMG" && img.hasAttribute("data-pub-img")) {
      var k = img.getAttribute("data-img-key");
      if (k) imgState[k] = "loaded";
    }
  }, true);
  document.addEventListener("error", function (e) {
    var img = e.target;
    if (!img || img.tagName !== "IMG" || !img.hasAttribute("data-pub-img")) return;
    var key = img.getAttribute("data-img-key");
    /* 2.5.0 (corrected): an error is never ignored just because the image loaded once earlier. A cached image can
       later fail (evicted, origin hiccup, republished object). The one-shot flags below still bound the reaction. */
    if (img.getAttribute("data-img-fallback-done") === "1") return;
    if (img.getAttribute("data-img-original-retried") !== "1") {
      img.setAttribute("data-img-original-retried", "1");
      var base = "/i/" + encodeURIComponent(img.getAttribute("data-pid") || "") + "/hero";
      img.src = base + "?t=" + Date.now();
      return;
    }
    img.setAttribute("data-img-fallback-done", "1");
    if (key) noteFailure(key);
    var holder = img.closest(".pub-media");
    if (holder) {
      var tmp = document.createElement("div");
      tmp.innerHTML = neutralPlaceholder({ name: img.getAttribute("alt") || "" });
      if (tmp.firstChild) holder.replaceChild(tmp.firstChild, img);
    }
  }, true);
  /* RESTORED (2.5.0 corrected): the 'sekejap' commit deleted the dictionary, t(), catClass(), CAT_BM, catLabel() and esc()
     from this file, so the public portal threw 'ReferenceError: t is not defined' and rendered nothing. Restored verbatim from
     the previous commit (aa2899f). */
  var DICT = {
    en: { brandSub: "Malaysia & Singapore Catalogue", navCatalogue: "Product Catalogue", empAccess: "Employee access",
      eyebrow: "Official product websites", title: "Explore Our Product Websites", subtitle: "Discover products available in Malaysia and Singapore.",
      searchLabel: "Search products", searchPh: "Search products...", marketLabel: "Market", allMarkets: "All markets",
      langLabel: "Language", themeLabel: "Theme", thLight: "Botanical Light", thSand: "Warm Ivory", thDark: "Forest Night",
      emptyTitle: "Our product catalogue is being refreshed", emptySub: "Please check back shortly.", foot: "Product websites catalogue for Malaysia & Singapore.",
      viewWebsite: "View Website", preview: "Preview", all: "All categories", shown: "{n} products", backCat: "Back to catalogue",
      notListed: "This product is not currently listed", notListedSub: "It may no longer be available right now. Browse our live catalogue.",
      myShort: "Malaysia", sgShort: "Singapore", sortLabel: "Sort", sortZa: "Z–A", sortAz: "A–Z", noImage: "No image", previewBlocked: "Preview cannot be shown here", previewBlockedSub: "This website does not allow embedded previews. Open the website to view it.", previewUnconfirmed: "Embedding is not confirmed. If the preview stays blank, open the website.", previewLoading: "Loading preview…" },
    bm: { brandSub: "Katalog Malaysia & Singapura", navCatalogue: "Katalog Produk", empAccess: "Akses pekerja",
      eyebrow: "Laman web produk rasmi", title: "Terokai Laman Web Produk Kami", subtitle: "Temui produk yang tersedia di Malaysia dan Singapura.",
      searchLabel: "Cari produk", searchPh: "Cari produk...", marketLabel: "Pasaran", allMarkets: "Semua pasaran",
      langLabel: "Bahasa", themeLabel: "Tema", thLight: "Botanical Cerah", thSand: "Putih Gading", thDark: "Malam Hutan",
      emptyTitle: "Katalog produk sedang dikemas kini", emptySub: "Sila semak semula tidak lama lagi.", foot: "Katalog laman web produk untuk Malaysia & Singapura.",
      viewWebsite: "Lihat Laman Web", preview: "Pratonton", all: "Semua kategori", shown: "{n} produk", backCat: "Kembali ke katalog",
      notListed: "Produk ini tidak disenaraikan buat masa ini", notListedSub: "Mungkin tidak tersedia buat masa ini. Lihat katalog kami.",
      myShort: "Malaysia", sgShort: "Singapura", sortLabel: "Susun", sortZa: "Z–A", sortAz: "A–Z", noImage: "Tiada imej", previewBlocked: "Pratonton tidak dapat dipaparkan di sini", previewBlockedSub: "Laman web ini tidak membenarkan paparan terbenam. Buka laman web untuk melihatnya.", previewUnconfirmed: "Pembenaman tidak disahkan. Jika pratonton kosong, buka laman web.", previewLoading: "Memuatkan pratonton…" }
  };
  Object.assign(DICT.en, { sortRecent: "Recently added", shownOf: "{shown} of {total} products", noImage: "Image unavailable", catLabel: "Category", pagerLabel: "Catalogue pagination", pagerPrev: "Previous", pagerNext: "Next", pagerPageOf: "Page {page} of {pages}" });
  Object.assign(DICT.bm, { sortRecent: "Baru ditambah", shownOf: "{shown} daripada {total} produk", noImage: "Imej tidak tersedia", catLabel: "Kategori", pagerLabel: "Penomboran katalog", pagerPrev: "Sebelumnya", pagerNext: "Seterusnya", pagerPageOf: "Halaman {page} daripada {pages}" });
  function t(k) { return DICT[lang][k] || DICT.en[k] || k; }
  function catClass(c) { var s = String(c || ""), n = 0; for (var i = 0; i < s.length; i += 1) n = (n + s.charCodeAt(i)) % 6; return "c" + n; }
  /* 2.4: ClickUp category names are kept as stored; Bahasa Melayu labels are shown when a translation exists (EN fallback). */
  var CAT_BM = { "Beauty": "Kecantikan", "Health": "Kesihatan", "Food & Grocery": "Makanan & Barangan Runcit", "Home Appliances": "Perkakas Rumah", "Book": "Buku", "Agriculture": "Pertanian", "Cleaning Supplies": "Barangan Pembersihan", "Home & Living": "Rumah & Gaya Hidup", "Personal Care": "Penjagaan Diri", "Supplements": "Suplemen", "Fashion": "Fesyen", "Baby": "Bayi", "Kitchen": "Dapur", "Pet": "Haiwan Peliharaan" };
  function catLabel(c) { return lang === "bm" && CAT_BM[c] ? CAT_BM[c] : c; }
  function esc(v) { return String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function applyTexts() {
    document.querySelectorAll("[data-i]").forEach(function (el) { el.textContent = t(el.getAttribute("data-i")); });
    document.querySelectorAll("[data-ph]").forEach(function (el) { el.setAttribute("placeholder", t(el.getAttribute("data-ph"))); });
    document.documentElement.lang = lang === "bm" ? "ms" : "en";
    var el = document.getElementById("emp-link"), cfg = window.FLIPHUB_PUBLIC_CONFIG;
    if (el && cfg && cfg.employeeUrl) el.href = cfg.employeeUrl;
  }
  function normUrl(u) { try { var x = new URL(u); return (x.hostname.toLowerCase().replace(/^www\./, "") + x.pathname.replace(/\/+$/, "")).toLowerCase(); } catch (e) { return String(u || ""); } }
  function pickUrl(p, pref) {
    var mks = p.available || [];
    var first = pref === "SG" ? "SG" : "MY", second = first === "MY" ? "SG" : "MY";
    if (mks.indexOf(first) >= 0 && p.markets[first]) return { m: first, url: p.markets[first].url };
    if (mks.indexOf(second) >= 0 && p.markets[second]) return { m: second, url: p.markets[second].url };
    return { m: mks[0] || "MY", url: (p.markets[mks[0]] && p.markets[mks[0]].url) || "" };
  }

  /* ---------------- Homepage ---------------- */
  function renderCats() {
    var box = document.getElementById("pub-cats"); if (!box) return;
    var map = {};
    products.forEach(function (p) { if (p.category) map[p.category] = (map[p.category] || 0) + 1; });
    var cats = Object.keys(map).sort(function (a, b) { return a.localeCompare(b); });
    var items = [{ v: "", label: t("all") + " (" + products.length + ")" }].concat(cats.map(function (c) { return { v: c, label: catLabel(c) + " (" + map[c] + ")" }; }));
    box.innerHTML = items.map(function (c) { return '<button type="button" class="pub-chip' + (cat === c.v ? " is-active" : "") + '" data-cat="' + esc(c.v) + '">' + esc(c.label) + "</button>"; }).join("");
  }
  /* 2.6.6 §18: the search runs over EVERY published product (not the rendered batch), is case-insensitive,
     ignores harmless punctuation and ranks exact / prefix matches before partial ones. */
  function sqNorm(v) { return String(v === null || v === undefined ? "" : v).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
  function sqScore(p, toks) {
    var name = sqNorm(p.name), cat = sqNorm(p.category);
    if (name === toks.join(" ")) return 0;
    if (name.indexOf(toks[0]) === 0) return 1;
    if (name.indexOf(toks.join(" ")) >= 0) return 2;
    if (cat.indexOf(toks.join(" ")) >= 0) return 3;
    for (var i = 0; i < toks.length; i += 1) if ((name + " " + cat).indexOf(toks[i]) < 0) return -1;
    return 4;
  }
  function renderHome() {
    renderCats();
    var phrases = q ? sqNorm(q).split(" ").filter(Boolean) : [];
    var all = products.filter(function (p) {
      if (cat && p.category !== cat) return false;
      if (market && (p.available || []).indexOf(market) < 0) return false;
      if (phrases.length && sqScore(p, phrases) < 0) return false;
      return true;
    });
    // 2.5.0: genuine recently-added sort using the top-level recent PID order from ClickUp date_created; unknown PIDs sort last.
    all.sort(function (a, b) {
      /* 2.6.6 §18: "Images first" is gone — a missing hero is a defect to repair, not something to hide by
         pushing products to the bottom. When searching, relevance wins. */
      if (phrases.length) { var d0 = sqScore(a, phrases) - sqScore(b, phrases); if (d0) return d0; }
      if (sort === "recent") return (recentRank(a) - recentRank(b)) || (a.name || "").localeCompare(b.name || "");
      if (sort === "za") return (b.name || "").localeCompare(a.name || "");
      return (a.name || "").localeCompare(b.name || "");
    });
    var visible = all.slice(0, shown);
    var fallbackMode = !("IntersectionObserver" in window);
    var totalPages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
    if (fallbackMode) {
      fallbackPage = Math.max(1, Math.min(totalPages, fallbackPage));
      var pStart = (fallbackPage - 1) * PAGE_SIZE;
      visible = all.slice(pStart, pStart + PAGE_SIZE);
    }
    var countEl = document.getElementById("pub-count");
    if (countEl) countEl.textContent = products.length ? t("shownOf").replace("{shown}", fallbackMode ? Math.min(all.length, fallbackPage * PAGE_SIZE) : visible.length).replace("{total}", all.length) : "";
    var grid = document.getElementById("pub-grid"), empty = document.getElementById("pub-empty");
    if (!grid || !empty) return;
    grid.innerHTML = visible.map(function (p, idx) { return cardHtml(p, idx); }).join("");
    allNow = all;
    empty.hidden = all.length > 0;

    // Visible cards first, then the rest of this batch and the start of the next one (bounded: 3 at a time).
    schedulePreload(visible.slice(6).concat(all.slice(shown, shown + 12)));
    if (!all.length && products.length) {
      document.getElementById("pub-empty-title").textContent = lang === "bm" ? "Tiada produk sepadan" : "No products match your search";
      document.getElementById("pub-empty-sub").textContent = lang === "bm" ? "Cuba kata carian atau kategori lain." : "Try a different search term or category.";
    } else {
      document.getElementById("pub-empty-title").textContent = t("emptyTitle");
      document.getElementById("pub-empty-sub").textContent = t("emptySub");
    }
    armSentinel();
  }
  function cardHtml(p, idx) {
    var pick = pickUrl(p, market || "");
    var badges = (p.available || []).map(function (m) { return '<span class="pub-mkt">' + m + "</span>"; }).join("");
    var key = imgKey(p);
    var canShowImg = Boolean(p.image) && imgState[key] !== "failed";
    var prioAttr = idx < 6 ? ' loading="eager" fetchpriority="high"' : (idx < 12 ? ' loading="eager"' : ' loading="lazy"');
    var media = canShowImg ? imgTag(p, key, heroSrc(p), prioAttr) : neutralPlaceholder(p);
    return '<article class="pub-card" data-pid="' + esc(p.pid) + '">' +
      '<a class="pub-media" href="' + esc(pick.url) + '" target="_blank" rel="noopener noreferrer">' + media + '<span class="pub-mkt-badges">' + badges + "</span></a>" +
      '<div class="pub-card-b">' + (p.category ? '<span class="pub-cat ' + catClass(p.category) + '">' + esc(catLabel(p.category)) + "</span>" : "") +
      '<h2 class="pub-name">' + esc(p.name) + "</h2>" +
      '<div class="pub-actions"><a class="pub-btn pub-btn-primary" href="' + esc(pick.url) + '" target="_blank" rel="noopener noreferrer">' + esc(t("viewWebsite")) + "</a>" +
      "</div></div></article>";
  }
  /* 2.6.6 §17: the manual "Load more" button is gone. The next batch is appended automatically when the
     customer approaches the end of the rendered list, and the images of that batch load lazily with the
     existing bounded preloader, so a 295-product catalogue never requests 295 images at once. */
  var allNow = null, autoObserver = null, fallbackPage = 1;
  function renderedCount() { var g = document.getElementById("pub-grid"); return g ? g.querySelectorAll("article.pub-card").length : 0; }
  function appendNext() {
    var grid = document.getElementById("pub-grid");
    if (!grid || !allNow) return false;
    if (renderedCount() >= allNow.length) return false;
    var from = renderedCount(), to = Math.min(allNow.length, from + PAGE_SIZE);
    var batch = allNow.slice(from, to);
    if (!batch.length) return false;
    grid.insertAdjacentHTML("beforeend", batch.map(function (p, i) { return cardHtml(p, from + i); }).join(""));
    shown = to;
    var countEl = document.getElementById("pub-count");
    if (countEl) countEl.textContent = t("shownOf").replace("{shown}", String(renderedCount())).replace("{total}", String(allNow.length));
    schedulePreload(batch);
    return true;
  }
  /* 2.6.6b §8: accessible fallback pagination rendered ONLY when IntersectionObserver is unavailable.
     Does not restore a Load More button; uses real Previous / numbered page / Next controls with aria-current. */
  function renderFallbackPager(grid) {
    var nav = document.getElementById("pub-fallback-pager");
    var hasIO = "IntersectionObserver" in window;
    var totalPages = allNow ? Math.max(1, Math.ceil(allNow.length / PAGE_SIZE)) : 1;
    if (hasIO || !allNow || totalPages <= 1) {
      if (nav) { nav.hidden = true; nav.innerHTML = ""; }
      return;
    }
    if (!nav && grid && grid.parentNode) {
      nav = document.createElement("nav");
      nav.id = "pub-fallback-pager";
      nav.className = "pub-pager";
      grid.parentNode.insertBefore(nav, grid.nextSibling);
      nav.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-pub-page]");
        if (!btn || btn.disabled) return;
        var target = Number(btn.getAttribute("data-pub-page"));
        if (!target || target === fallbackPage) return;
        fallbackPage = target;
        renderHome();
        if (grid.scrollIntoView) { try { grid.scrollIntoView({ behavior: "auto", block: "start" }); } catch (err) {} }
      });
    }
    if (!nav) return;
    nav.hidden = false;
    nav.setAttribute("aria-label", t("pagerLabel"));
    var pages = [];
    for (var i = 1; i <= totalPages; i += 1) {
      if (i === 1 || i === totalPages || Math.abs(i - fallbackPage) <= 1) pages.push(i);
      else if (pages[pages.length - 1] !== "…") pages.push("…");
    }
    var nums = pages.map(function (p) {
      if (p === "…") return '<span class="pub-pager-gap" aria-hidden="true">…</span>';
      var cur = p === fallbackPage;
      return '<button type="button" class="pub-pager-btn' + (cur ? " is-active" : "") + '" data-pub-page="' + p + '"' + (cur ? ' aria-current="page"' : "") + ">" + p + "</button>";
    }).join("");
    nav.innerHTML =
      '<button type="button" class="pub-pager-btn" data-pub-page="' + Math.max(1, fallbackPage - 1) + '"' + (fallbackPage <= 1 ? " disabled" : "") + ">" + esc(t("pagerPrev")) + "</button>" +
      '<div class="pub-pager-nums">' + nums + "</div>" +
      '<button type="button" class="pub-pager-btn" data-pub-page="' + Math.min(totalPages, fallbackPage + 1) + '"' + (fallbackPage >= totalPages ? " disabled" : "") + ">" + esc(t("pagerNext")) + "</button>" +
      '<span class="pub-pager-status" aria-live="polite">' + esc(t("pagerPageOf").replace("{page}", String(fallbackPage)).replace("{pages}", String(totalPages))) + "</span>";
  }
  function armSentinel() {
    var grid = document.getElementById("pub-grid");
    if (!grid || !grid.parentNode) return;
    var s = document.getElementById("pub-sentinel");
    if (!s) {
      s = document.createElement("div");
      s.id = "pub-sentinel"; s.className = "pub-sentinel"; s.setAttribute("aria-hidden", "true");
      grid.parentNode.insertBefore(s, grid.nextSibling);
    }
    if (autoObserver) { autoObserver.disconnect(); autoObserver = null; }
    renderFallbackPager(grid);
    if (!("IntersectionObserver" in window) || !allNow || allNow.length <= renderedCount()) { s.hidden = true; return; }
    s.hidden = false;
    autoObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) appendNext(); });
    }, { rootMargin: "600px 0px" });
    autoObserver.observe(s);
  }

  /* 2.5.0 (corrected): when the published manifest changes ONLY in image availability, patch the affected cards
     in place. Search text, category, market, sort, the Load More position and the scroll offset are preserved and
     images that already loaded are never requested again. Returns true when the grid was patched. */
  function syncCardImages() {
    var grid = document.getElementById("pub-grid");
    if (!grid) return false;
    var byId = {};
    products.forEach(function (p) { byId[p.pid] = p; });
    var patched = 0;
    Array.prototype.forEach.call(grid.querySelectorAll("article.pub-card"), function (card) {
      var p = byId[card.getAttribute("data-pid")];
      if (!p) return;
      var media = card.querySelector(".pub-media");
      if (!media) return;
      var key = imgKey(p);
      var img = media.querySelector("img[data-pub-img]");
      var wantImg = Boolean(p.image) && imgState[key] !== "failed";
      if (img && wantImg && img.getAttribute("data-img-key") === key) return;   // already showing this version
      if (!img && !wantImg) return;                                             // still a genuine placeholder
      var badges = media.querySelector(".pub-mkt-badges");
      var holder = document.createElement("div");
      holder.innerHTML = wantImg ? imgTag(p, key, heroRetrySrc(p, imgFails[key] || 0), ' loading="lazy"') : neutralPlaceholder(p);
      var node = holder.firstChild;
      if (!node) return;
      // Replace whatever currently fills the card (a broken/previous image OR the neutral placeholder) so the card
      // never ends up with both an image and a leftover placeholder.
      var current = img || media.querySelector(".pub-ph");
      if (current) media.replaceChild(node, current); else media.insertBefore(node, media.firstChild);
      if (badges && badges.parentNode === media) media.appendChild(badges);
      patched += 1;
      if (wantImg) preloadSeen[key] = 1;
    });
    return patched > 0;
  }

  /* 2.5.0 (corrected): failed-image recovery runs on its OWN timer, independent of catalogue polling. A catalogue
     that answers HTTP 304 (nothing changed) used to leave a failed image failed until the next real data change. */
  var retryTimer = null;
  function retryFailedImages() {
    if (document.visibilityState === "hidden") return 0;
    var started = 0;
    products.forEach(function (p) {
      if (started >= MAX_PRELOAD || !p || !p.image) return;
      var key = imgKey(p);
      if (imgState[key] !== "failed" || isCooling(key) || (imgFails[key] || 0) >= MAX_IMG_FAILS) return;
      delete imgState[key]; delete preloadSeen[key];
      started += 1;
      schedulePreload([p]);
    });
    return started;
  }
  function startImageRetrySweep() {
    if (retryTimer) return;
    retryTimer = setInterval(retryFailedImages, 20000);
  }

  /* ---------------- Public preview page (published products only) ---------------- */
  var pvState = { pid: "", market: "MY", device: "desktop" };
  var DEV_W = { phone: 390, tablet: 768, desktop: 1200 };
  function renderPreview() {
    var root = document.getElementById("pv-root"); if (!root) return;
    var p = products.filter(function (x) { return x.pid === pvState.pid; })[0];
    if (!p) {
      root.innerHTML = '<div class="pub-empty" style="margin-top:20px"><h2>' + esc(t("notListed")) + '</h2><p>' + esc(t("notListedSub")) + '</p><p style="margin-top:18px"><a class="pub-btn pub-btn-primary" href="/">' + esc(t("backCat")) + "</a></p></div>";
      return;
    }
    var urls = [];
    ["MY", "SG"].forEach(function (m) {
      if (p.markets && p.markets[m] && p.markets[m].url) {
        if (urls.length && normUrl(urls[0].u) === normUrl(p.markets[m].url)) return;   // identical websites: one choice only
        urls.push({ m: m, u: p.markets[m].url, embed: p.markets[m].embed === "restricted" || p.markets[m].embed === "allowed" ? p.markets[m].embed : "unconfirmed" });
      }
    });
    if (!urls.some(function (x) { return x.m === pvState.market; })) pvState.market = urls[0].m;
    var cur = urls.filter(function (x) { return x.m === pvState.market; })[0] || urls[0];
    root.innerHTML = '<div class="pv-bar"><div><h1 class="pv-title">' + esc(p.name) + '</h1><div class="t-meta" style="color:var(--text2);font-size:13px">' + esc(p.category || "PLNT") + '</div></div>' +
      '<div class="pv-tools">' +
      (urls.length > 1 ? '<div class="pub-chip pv-tabs" style="display:inline-flex;padding:0;overflow:hidden">' + urls.map(function (x) { return '<button type="button" class="pub-chip' + (x.m === pvState.market ? " is-active" : "") + '" data-pv-m="' + x.m + '" style="border-radius:0;border:0">' + x.m + '</button>'; }).join("") + "</div>" : "") +
      '<select id="pv-dev" class="pub-btn" aria-label="Device">' + ["phone", "tablet", "desktop"].map(function (d) { return '<option value="' + d + '"' + (pvState.device === d ? " selected" : "") + ">" + d.charAt(0).toUpperCase() + d.slice(1) + " (" + DEV_W[d] + "px)</option>"; }).join("") + "</select>" +
      '<a class="pub-btn pub-btn-primary" href="' + esc(cur.u) + '" target="_blank" rel="noopener noreferrer">' + esc(t("viewWebsite")) + '</a>' +
      "</div></div>" +
      '<div class="pv-stage"><div class="pv-frame-wrap" id="pv-wrap"><div class="pv-frame-box" style="width:' + DEV_W[pvState.device] + 'px;height:820px"><iframe id="pv-if" title="' + esc(p.name) + '" style="width:100%;height:100%" sandbox="allow-scripts allow-same-origin allow-popups" referrerpolicy="strict-origin-when-cross-origin"></iframe>' +
      '<div class="pv-overlay" id="pv-overlay"><div class="pv-overlay-in">' + (p.image ? '<img class="pv-overlay-img" src="/i/' + encodeURIComponent(p.pid) + '" alt="' + esc(p.name) + '">' : '<div class="pub-ph pv-overlay-img"><strong>' + esc(p.name.slice(0, 2).toUpperCase()) + "</strong></div>") +
      '<strong id="pv-overlay-title">' + esc(lang === "bm" ? "Memuatkan pratonton…" : "Loading preview…") + '</strong><span id="pv-overlay-sub" class="pv-overlay-sub"></span><a class="pub-btn pub-btn-primary" href="' + esc(cur.u) + '" target="_blank" rel="noopener noreferrer">' + esc(t("viewWebsite")) + "</a></div></div></div></div></div>";
    var devSel = document.getElementById("pv-dev");
    /* 2.4: MY / SG chips were rendered without a handler, so SG kept the MY website. Each chip now re-renders the preview
       for its market: iframe source, Open Website link and state all follow the selected market. */
    root.querySelectorAll("[data-pv-m]").forEach(function (btn) {
      btn.onclick = function () { pvState.market = btn.getAttribute("data-pv-m") === "SG" ? "SG" : "MY"; renderPreview(); };
    });
    if (devSel) devSel.onchange = function () { pvState.device = devSel.value; renderPreview(); };
    // Honest load handling: a cross-origin iframe that is blocked (X-Frame-Options / CSP) or stalls keeps the overlay,
    // which already shows the genuine stored hero image and an "Open website" button. We never remove security headers.
    var frame = document.getElementById("pv-if"), overlay = document.getElementById("pv-overlay");
    var embed = cur.embed || "unconfirmed";
    // A known embedding block never loads the frame, so a later load event cannot be reported as success.
    if (embed === "restricted") {
      document.getElementById("pv-overlay-title").textContent = t("previewBlocked");
      document.getElementById("pv-overlay-sub").textContent = t("previewBlockedSub");
      return;
    }
    var settled = false;
    var timer = setTimeout(function () {
      if (settled || frame !== document.getElementById("pv-if")) return; settled = true;
      document.getElementById("pv-overlay-title").textContent = t("previewBlocked");
      document.getElementById("pv-overlay-sub").textContent = t("previewBlockedSub");
    }, 12000);
    frame.onload = function () {
      if (settled || frame !== document.getElementById("pv-if")) return;
      settled = true; clearTimeout(timer);
      // A cross-origin load event also fires for a blank, blocked frame. Only a server-confirmed
      // embedding policy may hide the fallback. Otherwise keep an honest note and Open Website.
      if (embed === "allowed") { overlay.classList.add("is-loaded"); return; }
      overlay.classList.add("is-note");
      var title = document.getElementById("pv-overlay-title");
      if (title) title.textContent = t("previewUnconfirmed");
      var sub = document.getElementById("pv-overlay-sub");
      if (sub) sub.textContent = "";
    };
    frame.setAttribute("src", cur.u);
  }

  function init() {
    try { var l = localStorage.getItem("plnt.pub.lang"); if (l === "bm" || l === "en") lang = l; } catch (e) {}
    var langSel = document.getElementById("pub-lang"), thSel = document.getElementById("pub-theme");
    if (langSel) { langSel.value = lang; langSel.onchange = function () { lang = langSel.value; try { localStorage.setItem("plnt.pub.lang", lang); } catch (e) {} applyTexts(); if (document.getElementById("pub-grid")) renderHome(); else renderPreview(); }; }
    if (thSel) {
      try { thSel.value = document.documentElement.getAttribute("data-mode") || "light"; } catch (e) {}
      thSel.onchange = function () { document.documentElement.setAttribute("data-mode", thSel.value); try { localStorage.setItem("plnt.pub.mode", thSel.value); } catch (e) {} };
    }
    var emp = document.getElementById("emp-link"), cfg = window.FLIPHUB_PUBLIC_CONFIG;
    if (emp && cfg && cfg.employeeUrl) emp.href = cfg.employeeUrl;
    applyTexts();

    var isPreview = Boolean(document.getElementById("pv-root"));
    var lastEtag = "", pollTimer = null;
    function schedulePoll() {
      clearTimeout(pollTimer);
      pollTimer = setTimeout(function tick() {
        if (document.visibilityState === "visible") refreshCatalogue();
        schedulePoll();
      }, 60000);
    }
    /* Automatic refresh: the catalogue follows the published feed without a page reload. Products that are no longer
       eligible (PAUSE, KILL, link failed) disappear on the next poll; newly RUNNING products appear. */
    function refreshCatalogue() {
      return fetch("/api/public/catalogue", { cache: "no-store", credentials: "omit", headers: lastEtag ? { "If-None-Match": lastEtag } : {} }).then(function (r) {
        if (r.status === 304) return null;
        lastEtag = r.headers.get("ETag") || "";
        return r.json();
      }).then(function (body) {
        if (!body) return false;
        var next = (body && Array.isArray(body.products)) ? body.products : [];
        var sig = JSON.stringify(next.map(function (x) { return [x.pid, x.name, x.category, x.available, x.image, x.iv || "", x.markets]; }));
        var structSig = JSON.stringify(next.map(function (x) { return [x.pid, x.name, x.category, x.available, x.markets]; }));
        if (sig === window.__plntPubSig) return false;
        /* An images-only change (a hero recovered, or a product gained its first genuine image) patches the
           visible cards instead of rebuilding the catalogue. */
        var prevByPid = Object.create(null);
        products.forEach(function (x) { prevByPid[x.pid] = x; });
        var imagesOnly = !isPreview && structSig === window.__plntPubStructSig;
        window.__plntPubSig = sig;
        window.__plntPubStructSig = structSig;
        products = next;
        // 2.6.6: clear stale failed-image state whenever a product newly gains an image or gets a new image version.
        next.forEach(function (p) {
          var prev = prevByPid[p.pid];
          if (p.image && (!prev || !prev.image || prev.iv !== p.iv)) {
            var k = imgKey(p);
            delete imgState[k]; delete imgFails[k]; delete imgCooldown[k]; delete preloadSeen[k];
            if (prev) { var oldK = imgKey(prev); delete imgState[oldK]; delete imgFails[oldK]; delete imgCooldown[oldK]; delete preloadSeen[oldK]; }
          }
        });
        recentOrder = Array.isArray(body && body.recent) ? body.recent : [];
        enabled = Boolean(body && body.enabled);
        if (isPreview) renderPreview();
        else if (!(imagesOnly && syncCardImages())) renderHome();
        return true;
      }).catch(function () { return false; });
    }
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") refreshCatalogue(); });
    fetch("/api/public/catalogue", { cache: "no-store", credentials: "omit" }).then(function (r) { lastEtag = r.headers.get("ETag") || ""; return r.json(); }).then(function (body) {
      products = (body && Array.isArray(body.products)) ? body.products : [];
      recentOrder = Array.isArray(body && body.recent) ? body.recent : [];
      enabled = Boolean(body && body.enabled);
      window.__plntPubSig = JSON.stringify(products.map(function (x) { return [x.pid, x.name, x.category, x.available, x.image, x.iv || "", x.markets]; }));
      window.__plntPubStructSig = JSON.stringify(products.map(function (x) { return [x.pid, x.name, x.category, x.available, x.markets]; }));
      startImageRetrySweep();
      schedulePoll();
      if (isPreview) {
        var ps = new URLSearchParams(location.search);
        pvState.pid = ps.get("pid") || "";
        pvState.market = ps.get("market") === "SG" ? "SG" : "MY";
        if (window.innerWidth < 700) pvState.device = "phone";
        renderPreview();
      } else {
        renderHome();
        var qEl = document.getElementById("pub-q"), mEl = document.getElementById("pub-market");
        if (qEl) qEl.addEventListener("input", function () { q = qEl.value; shown = PAGE_SIZE; fallbackPage = 1; renderHome(); });
        if (mEl) mEl.onchange = function () { market = mEl.value; shown = PAGE_SIZE; fallbackPage = 1; renderHome(); };
        var sEl = document.getElementById("pub-sort");
        if (sEl) sEl.onchange = function () { sort = sEl.value === "az" ? "az" : sEl.value === "za" ? "za" : "recent"; shown = PAGE_SIZE; fallbackPage = 1; renderHome(); };
        var cats = document.getElementById("pub-cats");
        if (cats) cats.addEventListener("click", function (e) { var b = e.target.closest("[data-cat]"); if (!b) return; cat = b.getAttribute("data-cat"); shown = PAGE_SIZE; fallbackPage = 1; renderHome(); });
        if (sEl) sort = sEl.value === "az" ? "az" : sEl.value === "za" ? "za" : "recent";
      }
    }).catch(function () {
      if (document.getElementById("pub-empty")) renderHome();
      else renderPreview();
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
