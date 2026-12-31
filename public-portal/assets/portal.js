/* PLNT FlipHub Public Customer Portal — runs on the Public Worker only (never contacts employee APIs).
   Shows ONLY products returned by /api/public/catalogue (sanitized RUNNING products on approved domains). */
(function () {
  "use strict";
  var lang = "en", cat = "", q = "", market = "", sort = "images";
  var products = [], enabled = false;
  var DICT = {
    en: { brandSub: "Malaysia & Singapore Catalogue", navCatalogue: "Product Catalogue", empAccess: "Employee access",
      eyebrow: "Official product websites", title: "Explore Our Product Websites", subtitle: "Discover products available in Malaysia and Singapore.",
      searchLabel: "Search products", searchPh: "Search products...", marketLabel: "Market", allMarkets: "All markets",
      langLabel: "Language", themeLabel: "Theme", thLight: "Botanical Light", thSand: "Warm Ivory", thDark: "Forest Night",
      emptyTitle: "Our product catalogue is being refreshed", emptySub: "Please check back shortly.", foot: "Product websites catalogue for Malaysia & Singapore.",
      viewWebsite: "View Website", preview: "Preview", all: "All categories", shown: "{n} products", backCat: "Back to catalogue",
      notListed: "This product is not currently listed", notListedSub: "It may no longer be available right now. Browse our live catalogue.",
      myShort: "Malaysia", sgShort: "Singapore", sortLabel: "Sort", sortImages: "Images first", sortAz: "A–Z", noImage: "No image", previewBlocked: "Preview cannot be shown here", previewBlockedSub: "This website does not allow embedded previews. Open the website to view it.", previewUnconfirmed: "Embedding is not confirmed. If the preview stays blank, open the website.", previewLoading: "Loading preview…" },
    bm: { brandSub: "Katalog Malaysia & Singapura", navCatalogue: "Katalog Produk", empAccess: "Akses pekerja",
      eyebrow: "Laman web produk rasmi", title: "Terokai Laman Web Produk Kami", subtitle: "Temui produk yang tersedia di Malaysia dan Singapura.",
      searchLabel: "Cari produk", searchPh: "Cari produk...", marketLabel: "Pasaran", allMarkets: "Semua pasaran",
      langLabel: "Bahasa", themeLabel: "Tema", thLight: "Botanical Cerah", thSand: "Putih Gading", thDark: "Malam Hutan",
      emptyTitle: "Katalog produk sedang dikemas kini", emptySub: "Sila semak semula tidak lama lagi.", foot: "Katalog laman web produk untuk Malaysia & Singapura.",
      viewWebsite: "Lihat Laman Web", preview: "Pratonton", all: "Semua kategori", shown: "{n} produk", backCat: "Kembali ke katalog",
      notListed: "Produk ini tidak disenaraikan buat masa ini", notListedSub: "Mungkin tidak tersedia buat masa ini. Lihat katalog kami.",
      myShort: "Malaysia", sgShort: "Singapura", sortLabel: "Susun", sortImages: "Bergambar dahulu", sortAz: "A–Z", noImage: "Tiada imej", previewBlocked: "Pratonton tidak dapat dipaparkan di sini", previewBlockedSub: "Laman web ini tidak membenarkan paparan terbenam. Buka laman web untuk melihatnya.", previewUnconfirmed: "Pembenaman tidak disahkan. Jika pratonton kosong, buka laman web.", previewLoading: "Memuatkan pratonton…" }
  };
  function t(k) { return DICT[lang][k] || DICT.en[k] || k; }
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
  function renderHome() {
    renderCats();
    var list = products.filter(function (p) {
      if (cat && p.category !== cat) return false;
      if (market && (p.available || []).indexOf(market) < 0) return false;
      if (q) { var h = (p.name + " " + (p.category || "")).toLowerCase(); if (h.indexOf(q.toLowerCase()) < 0) return false; }
      return true;
    });
    // Products with a genuine hero image first (then A–Z) by default; plain A–Z on request. Nothing is hidden.
    list.sort(function (a, b) { return (sort === "images" ? (b.image ? 1 : 0) - (a.image ? 1 : 0) : 0) || a.name.localeCompare(b.name); });
    var countEl = document.getElementById("pub-count");
    if (countEl) countEl.textContent = products.length ? t("shown").replace("{n}", list.length) : "";
    var grid = document.getElementById("pub-grid"), empty = document.getElementById("pub-empty");
    if (!grid || !empty) return;
    grid.innerHTML = list.map(function (p) {
      var pick = pickUrl(p, market || "");
      var badges = (p.available || []).map(function (m) { return '<span class="pub-mkt">' + m + "</span>"; }).join("");
      var imgSrc = "/i/" + encodeURIComponent(p.pid) + (p.iv ? "?v=" + encodeURIComponent(p.iv) : "");
      var media = p.image
        ? '<img src="' + imgSrc + '" alt="' + esc(p.name) + '" loading="lazy" decoding="async" data-pub-img>'
        : '<div class="pub-ph" aria-hidden="true"><svg viewBox="0 0 64 64" width="46" height="46" fill="none"><path d="M18 46c0-18 14-28 30-28 0 18-10 30-28 30Z" fill="currentColor" opacity=".35"/><path d="M14 50c6-12 14-20 26-25" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg><span class="pub-ph-text">' + esc(t("noImage")) + "</span></div>";
      return '<article class="pub-card" data-pid="' + esc(p.pid) + '">' +
        '<a class="pub-media" href="' + esc(pick.url) + '" target="_blank" rel="noopener noreferrer">' + media + '<span class="pub-mkt-badges">' + badges + "</span></a>" +
        '<div class="pub-card-b">' + (p.category ? '<span class="pub-cat">' + esc(catLabel(p.category)) + "</span>" : "") +
        '<h2 class="pub-name">' + esc(p.name) + "</h2>" +
        '<div class="pub-actions"><a class="pub-btn pub-btn-primary" href="' + esc(pick.url) + '" target="_blank" rel="noopener noreferrer">' + esc(t("viewWebsite")) + '</a><a class="pub-btn pub-btn-outline" href="/preview.html?pid=' + encodeURIComponent(p.pid) + "&market=" + encodeURIComponent(pick.m) + '">' + esc(t("preview")) + "</a></div>" +
        "</div></article>";
    }).join("");
    empty.hidden = list.length > 0;
    if (!list.length && products.length) {
      // Filtered to zero results (still a clean customer-friendly message, never internal details).
      document.getElementById("pub-empty-title").textContent = lang === "bm" ? "Tiada produk sepadan" : "No products match your search";
      document.getElementById("pub-empty-sub").textContent = lang === "bm" ? "Cuba perkataan carian atau kategori lain." : "Try a different search term or category.";
    } else {
      document.getElementById("pub-empty-title").textContent = t("emptyTitle");
      document.getElementById("pub-empty-sub").textContent = t("emptySub");
    }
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
        if (sig === window.__plntPubSig) return false;
        window.__plntPubSig = sig;
        products = next;
        enabled = Boolean(body && body.enabled);
        if (isPreview) renderPreview(); else renderHome();
        return true;
      }).catch(function () { return false; });
    }
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") refreshCatalogue(); });
    fetch("/api/public/catalogue", { cache: "no-store", credentials: "omit" }).then(function (r) { lastEtag = r.headers.get("ETag") || ""; return r.json(); }).then(function (body) {
      products = (body && Array.isArray(body.products)) ? body.products : [];
      enabled = Boolean(body && body.enabled);
      window.__plntPubSig = JSON.stringify(products.map(function (x) { return [x.pid, x.name, x.category, x.available, x.image, x.iv || "", x.markets]; }));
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
        if (qEl) qEl.addEventListener("input", function () { q = qEl.value; renderHome(); });
        if (mEl) mEl.onchange = function () { market = mEl.value; renderHome(); };
        var sEl = document.getElementById("pub-sort");
        if (sEl) sEl.onchange = function () { sort = sEl.value === "az" ? "az" : "images"; renderHome(); };
        var cats = document.getElementById("pub-cats");
        if (cats) cats.addEventListener("click", function (e) { var b = e.target.closest("[data-cat]"); if (!b) return; cat = b.getAttribute("data-cat"); renderHome(); });
      }
    }).catch(function () {
      if (document.getElementById("pub-empty")) renderHome();
      else renderPreview();
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
