/* PLNT FlipHub 2.1 — six-check temporary Quick QA inspection. No simulated records or scoring. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util;
  function t(key, vars) { return FH.i18n.t(key, vars); }
  function esc(value) { return U.escapeHtml(value); }
  var ITEMS = [
    { id: "content", key: "qa.quick.content" },
    { id: "mobile", key: "qa.quick.mobile" },
    { id: "desktop", key: "qa.quick.desktop" },
    { id: "offers", key: "qa.quick.offers" },
    { id: "cta", key: "qa.quick.cta" },
    { id: "errors", key: "qa.quick.errors" }
  ];
  function computeSummary(checks) {
    var result = { passed: 0, issue: 0, unchecked: 0 };
    ITEMS.forEach(function (item) {
      var status = checks && checks[item.id];
      if (status === "pass") result.passed += 1;
      else if (status === "issue") result.issue += 1;
      else result.unchecked += 1;
    });
    return result;
  }
  function summaryText(summary) {
    return summary.passed + " " + t("qa.passedShort") + " · " + summary.issue + " " + t("qa.issueShort") + " · " + summary.unchecked + " " + t("qa.uncheckedShort");
  }
  function buildSummaryText(task, market, checks, notes) {
    var summary = computeSummary(checks);
    var lines = ["Quick QA · " + task.name + " (" + market + ")", summaryText(summary), ""];
    ITEMS.forEach(function (item) {
      var status = checks[item.id] || "unchecked";
      lines.push("- " + t(item.key) + ": " + (status === "pass" ? t("qa.pass") : status === "issue" ? t("qa.issue") : t("qa.unchecked")));
    });
    if (notes && notes.trim()) lines.push("", t("qa.notes") + ": " + notes.trim());
    lines.push("", t("qa.temporaryNote"));
    return lines.join("\n");
  }
  function mountQA(root, tasks, user) {
    if (!root) return;
    tasks = tasks || [];
    if (!tasks.length) {
      root.innerHTML = '<div class="empty-state"><span class="empty-icon">' + U.icon("clipboard") + "</span><h2>" + esc(t("qa.noTask")) + "</h2><p>" + esc(t("qa.noTaskCopy")) + "</p></div>";
      return;
    }
    var requested = U.cleanId(U.param("id", ""));
    var state = {
      tasks: tasks,
      taskId: tasks.some(function (task) { return task.id === requested; }) ? requested : tasks[0].id,
      market: U.cleanMarket(U.param("market", "MY")),
      device: window.innerWidth < 760 ? "phone" : (FH.storage.read(FH.storage.KEYS.DEVICE) || "desktop"),
      checks: {}, notes: "", timer: null, currentUrl: ""
    };
    if (!state.tasks[0].markets[state.market].available) state.market = state.market === "MY" ? "SG" : "MY";
    function task() { return state.tasks.filter(function (item) { return item.id === state.taskId; })[0] || state.tasks[0]; }
    function market() { return task().markets[state.market]; }
    function deviceWidth() { return state.device === "phone" ? "390px" : state.device === "tablet" ? "768px" : "100%"; }
    function summaryHtml() {
      var summary = computeSummary(state.checks);
      return '<div class="panel panel-pad-sm"><div class="row-between row-wrap"><div><span class="t-label">' + esc(t("qa.title")) + '</span><strong class="t-card" style="display:block;margin-top:4px" id="qa-summary-text">' + esc(summaryText(summary)) + "</strong></div>" +
        '<div class="row-sm"><span class="badge status-running" id="qa-pass-count">' + summary.passed + " " + esc(t("qa.passedShort")) + '</span><span class="badge status-kill" id="qa-issue-count">' + summary.issue + " " + esc(t("qa.issueShort")) + '</span><span class="badge badge-neutral" id="qa-unchecked-count">' + summary.unchecked + " " + esc(t("qa.uncheckedShort")) + "</span></div></div></div>";
    }
    function checklistHtml() {
      return '<div class="stack-12">' + ITEMS.map(function (item) {
        var status = state.checks[item.id] || "unchecked";
        return '<div class="qa-item" data-quick-item="' + item.id + '"><div class="qa-item-top"><span class="qa-item-name">' + esc(t(item.key)) + '</span><div class="segmented" role="group" aria-label="' + esc(t(item.key)) + '">' +
          ["pass", "issue", "unchecked"].map(function (value) {
            var cls = value === "pass" ? "is-pass" : value === "issue" ? "is-fail" : "is-nt";
            return '<button type="button" class="qa-opt ' + (status === value ? cls : "") + '" data-quick-status="' + value + '" aria-pressed="' + (status === value) + '">' + esc(value === "pass" ? t("qa.pass") : value === "issue" ? t("qa.issue") : t("qa.unchecked")) + "</button>";
          }).join("") + "</div></div></div>";
      }).join("") + '<div class="field"><label class="field-label" for="quick-notes">' + esc(t("qa.notesOptional")) + '</label><textarea id="quick-notes" class="textarea" style="min-height:76px" placeholder="' + esc(t("qa.notePlaceholder")) + '">' + esc(state.notes) + "</textarea></div></div>";
    }
    function render() {
      var item = task(), mk = market(), cu = FH.preview.clickupHref(item);
      var options = state.tasks.map(function (product) { return '<option value="' + esc(product.id) + '"' + (product.id === state.taskId ? " selected" : "") + ">" + esc(product.name) + "</option>"; }).join("");
      root.innerHTML = '<div class="page-title-row"><div class="page-title-copy"><span class="t-label">' + esc(item.name) + '</span><h1 class="t-page">' + esc(t("qa.title")) + '</h1><p class="t-sub">' + esc(t("qa.temporaryNote")) + "</p></div>" +
        '<div class="page-title-actions"><button type="button" class="btn btn-sm btn-secondary" id="quick-copy">' + U.icon("copy", "icon-sm") + "<span>" + esc(t("qa.copySummary")) + "</span></button>" +
        (cu ? '<a class="btn btn-sm btn-primary" href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer">' + esc(t("tasks.openInClickUp")) + "</a>" : "") + "</div></div>" +
        '<div class="note" style="margin-bottom:14px">' + U.icon("info", "icon-sm") + "<span>" + esc(t("qa.manualNote")) + "</span></div>" +
        '<div class="filter-bar"><div class="filter-group"><select id="quick-task" class="select select-sm" style="width:260px;max-width:100%" aria-label="' + esc(t("qa.selectWebsite")) + '">' + options + "</select>" +
        '<div class="segmented"><button type="button" class="segment" data-quick-market="MY">MY</button><button type="button" class="segment" data-quick-market="SG">SG</button></div></div>' +
        '<div class="filter-group"><div class="segmented"><button type="button" class="segment" data-quick-device="phone" title="' + esc(t("preview.phone")) + '">' + U.icon("smartphone", "icon-sm") + '</button><button type="button" class="segment" data-quick-device="tablet" title="' + esc(t("preview.tablet")) + '">' + U.icon("tablet", "icon-sm") + '</button><button type="button" class="segment" data-quick-device="desktop" title="' + esc(t("preview.desktop")) + '">' + U.icon("monitor", "icon-sm") + "</button></div></div></div>" +
        '<div class="qa-layout"><div class="qa-preview-col"><div class="browser"><div class="browser-chrome"><div class="row-sm min-w-0"><span class="badge badge-brand">' + state.market + '</span><span class="t-meta t-mono truncate">' + esc(mk.domain || t("health.noUrl")) + "</span></div>" +
        '<div class="browser-tools"><button type="button" class="btn-icon is-ghost" id="quick-reload" title="' + esc(t("common.reload")) + '">' + U.icon("refresh", "icon-sm") + '</button><a class="btn-icon is-ghost" href="' + esc(FH.preview.externalUrl(mk) || "#") + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("product.openWebsite")) + '">' + U.icon("external", "icon-sm") + '</a><a class="btn-icon is-ghost" href="' + esc(FH.preview.previewHref(item.id, state.market, true)) + '" title="' + esc(t("preview.title")) + '">' + U.icon("maximize", "icon-sm") + "</a></div></div>" +
        '<div style="background:var(--surface-2);padding:12px;display:flex;justify-content:center;overflow:auto"><div class="compare-frame-wrap" id="quick-frame-wrap" style="width:' + deviceWidth() + ';max-width:100%;height:640px;flex:0 0 auto"><iframe id="quick-frame" title="' + esc(item.name + " Quick QA") + '" referrerpolicy="strict-origin-when-cross-origin" allow="fullscreen"></iframe><div class="frame-overlay" id="quick-overlay"></div></div></div>' +
        '<div class="frame-caption"><span>' + esc(FH.preview.healthText(mk)) + "</span><span>" + esc(t("qa.manualNote")) + "</span></div></div>" +
        '<div class="panel panel-pad-sm stack-8"><div class="row-between row-wrap"><div class="stack-4"><strong>' + esc(item.name) + '</strong><span class="t-meta">' + esc((item.marketer && item.marketer.name ? item.marketer.name : t("common.unassigned")) + " · " + (item.websiteAssignees.length ? item.websiteAssignees.map(function (a) { return a.name || a.username; }).join(", ") : t("common.unassigned"))) + "</span></div>" +
        '<div class="row-sm"><a class="btn btn-sm btn-secondary" href="' + esc(FH.preview.compareHref(item.id, true)) + '">' + esc(t("nav.compare")) + '</a><a class="btn btn-sm btn-secondary" href="' + esc(U.buildUrl("task-details.html", { id: item.id })) + '">' + esc(t("common.details")) + "</a></div></div></div></div>" +
        '<div class="stack-12"><div id="quick-summary">' + summaryHtml() + '</div><section class="panel panel-pad" id="quick-checklist">' + checklistHtml() + "</section></div></div>";
      root.querySelectorAll("[data-quick-market]").forEach(function (button) {
        var m = button.getAttribute("data-quick-market");
        button.disabled = !item.markets[m].available;
        button.classList.toggle("is-active-brand", m === state.market);
      });
      root.querySelectorAll("[data-quick-device]").forEach(function (button) { button.classList.toggle("is-active-brand", button.getAttribute("data-quick-device") === state.device); });
      loadPreview();
      try { history.replaceState(null, "", U.buildUrl("qa.html", { id: state.taskId, market: state.market })); } catch (e) {}
    }
    function loadPreview() {
      var mk = market(), frame = root.querySelector("#quick-frame"), overlay = root.querySelector("#quick-overlay");
      if (!frame || !overlay) return;
      clearTimeout(state.timer); state.currentUrl = "";
      if (FH.preview.clearLoadNote) FH.preview.clearLoadNote(frame);
      if (mk.embeddable && mk.secureUrl) {
        state.currentUrl = mk.secureUrl;
        overlay.classList.remove("is-hidden"); overlay.innerHTML = FH.preview.overlayHtml("loading");
        frame.onload = function () { clearTimeout(state.timer); overlay.classList.add("is-hidden"); if (FH.preview.showLoadNote) FH.preview.showLoadNote(frame); };
        frame.onerror = function () { overlay.innerHTML = FH.preview.overlayHtml("unavailable", { market: mk, url: mk.secureUrl }); overlay.classList.remove("is-hidden"); };
        state.timer = setTimeout(function () { overlay.innerHTML = FH.preview.overlayHtml("unavailable", { market: mk, url: mk.secureUrl }); overlay.classList.remove("is-hidden"); }, 13000);
        try { frame.setAttribute("src", mk.secureUrl); } catch (e) {}
      } else {
        try { frame.setAttribute("src", "about:blank"); } catch (e) {}
        overlay.innerHTML = mk.url ? FH.preview.overlayHtml("insecure", { market: mk, canVerify: true }) : FH.preview.overlayHtml("missing");
        overlay.classList.remove("is-hidden");
      }
    }
    function updateSummary() {
      var summary = computeSummary(state.checks), wrap = root.querySelector("#quick-summary");
      if (wrap) wrap.innerHTML = summaryHtml();
    }
    root.onchange = function (event) {
      if (event.target.id === "quick-task") {
        state.taskId = event.target.value; state.checks = {}; state.notes = "";
        if (!task().markets[state.market].available) state.market = state.market === "MY" ? "SG" : "MY";
        render(); return;
      }
      if (event.target.id === "quick-notes") state.notes = event.target.value;
    };
    root.oninput = function (event) { if (event.target.id === "quick-notes") state.notes = event.target.value; };
    root.onclick = async function (event) {
      var item = task();
      var marketButton = event.target.closest("[data-quick-market]");
      if (marketButton && !marketButton.disabled) { state.market = marketButton.getAttribute("data-quick-market"); render(); return; }
      var deviceButton = event.target.closest("[data-quick-device]");
      if (deviceButton) {
        state.device = deviceButton.getAttribute("data-quick-device");
        FH.storage.write(FH.storage.KEYS.DEVICE, state.device);
        root.querySelectorAll("[data-quick-device]").forEach(function (button) { button.classList.toggle("is-active-brand", button === deviceButton); });
        var wrap = root.querySelector("#quick-frame-wrap"); if (wrap) wrap.style.width = deviceWidth();
        return;
      }
      var statusButton = event.target.closest("[data-quick-status]");
      if (statusButton) {
        var row = statusButton.closest("[data-quick-item]"), id = row.getAttribute("data-quick-item"), value = statusButton.getAttribute("data-quick-status");
        state.checks[id] = value;
        row.querySelectorAll("[data-quick-status]").forEach(function (button) {
          var active = button === statusButton, val = button.getAttribute("data-quick-status");
          button.classList.toggle(val === "pass" ? "is-pass" : val === "issue" ? "is-fail" : "is-nt", active);
          button.setAttribute("aria-pressed", String(active));
        });
        updateSummary(); return;
      }
      if (event.target.closest("#quick-reload") || event.target.closest("[data-frame-retry]")) { loadPreview(); return; }
      if (event.target.closest("[data-verify-https]")) {
        try { await FH.data.verifyHttps(item.id, state.market); render(); } catch (err) { U.toast(U.errText(err), "error"); loadPreview(); }
        return;
      }
      if (event.target.closest("#quick-copy")) {
        var text = buildSummaryText(item, state.market, state.checks, state.notes);
        U.copyText(text).then(function () { U.toast(t("qa.copied"), "ok"); });
      }
    };
    window.addEventListener("beforeunload", function () { clearTimeout(state.timer); }, { once: true });
    render();
  }
  FH.qa = { ITEMS: ITEMS, computeSummary: computeSummary, summaryText: summaryText, buildSummaryText: buildSummaryText, mountQA: mountQA };
})(window);
