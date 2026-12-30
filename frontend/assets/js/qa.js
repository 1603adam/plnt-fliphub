/* PLNT FlipHub 2.3.2 — Quick QA: 6 practical PLNT website checks, saved in private R2.
   Checks: open, hero, mobile, product, form, market. States: Pass / Fail / N/A (unanswered = Not checked).
   Nothing submits a real customer order: previews use the sandboxed iframe without allow-forms.
   Technical indicators (HTTPS status, stored hero state) are shown as information and never auto-award a Pass. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util, P = FH.preview;
  function t(key, vars) { return FH.i18n.t(key, vars); }
  function esc(v) { return U.escapeHtml(v); }
  var CHECKS = ["open", "hero", "mobile", "product", "form", "market"];
  var VISUAL = { hero: 1, mobile: 1, product: 1, form: 1, market: 1 };
  var DEV = { phone: { w: 390, h: 780 }, tablet: { w: 768, h: 860 }, desktop: { w: 1280, h: 860 } };

  function canPreviewHere(task, m) {
    var mk = task.markets[m];
    return Boolean(mk && mk.available && P.canEmbed(task, mk));
  }

  function mountQA(root, ctx) {
    var id = U.cleanId(ctx.params.get("id") || "");
    var st = {
      task: id ? FH.data.getTaskById(id) : null,
      market: ctx.params.get("market") || "",
      device: window.innerWidth < 760 ? "phone" : "desktop",
      checks: {}, notes: "", savedReviews: {}, reviewsLoadedFor: "",
      savedAt: null, saving: false, error: null, ready: FH.data.getState().loaded,
      timer: null, heroState: "unknown"
    };
    function tasksPool() {
      var base = FH.directory.sortTasks(FH.data.getTasks().filter(function (x) { return FH.eligibility.qaEligible(x); }), "name");
      if (st.task && !base.some(function (x) { return x.id === st.task.id; })) base = [st.task].concat(base);
      else if (!st.task && id && FH.data.getTaskById(id)) { st.task = FH.data.getTaskById(id); }
      return base;
    }
    function initMarket(task) {
      var preferred = ctx.params.get("market") || st.market || "";
      if (preferred && task.markets[preferred] && task.markets[preferred].available) st.market = preferred;
      else {
        var avail = ["MY", "SG"].filter(function (m) { return task.markets[m] && task.markets[m].available; });
        st.market = avail[0] || "MY";
      }
    }
    function applyReview(m) {
      var r = st.savedReviews[m];
      st.checks = {};
      if (r && r.checks) CHECKS.forEach(function (k) { if (r.checks[k]) st.checks[k] = r.checks[k]; });
      st.notes = (r && r.notes) || "";
      st.savedAt = (r && r.reviewedAt) || null;
    }
    function loadSaved(task, force) {
      if (!task || !FH.data.admin.qaGet) return;
      if (!force && st.reviewsLoadedFor === task.id) { applyReview(st.market); renderSide(); return; }
      var tid = task.id;
      FH.data.admin.qaGet(tid).then(function (body) {
        if (st.task && st.task.id === tid) {
          st.savedReviews = (body && body.reviews) || {};
          st.reviewsLoadedFor = tid;
          applyReview(st.market);
          renderSide();
        }
      }).catch(function () { if (st.task && st.task.id === tid) { applyReview(st.market); renderSide(); } });
    }
    function totals() {
      var s = { pass: 0, issue: 0, na: 0, nc: 0 };
      CHECKS.forEach(function (k) { var v = st.checks[k]; if (v === "pass") s.pass += 1; else if (v === "issue") s.issue += 1; else if (v === "na") s.na += 1; else s.nc += 1; });
      return s;
    }
    function summaryText(s) { return t("qa.pass") + " " + s.pass + " · " + t("qa2.fail") + " " + s.issue + " · " + t("qa2.na") + " " + s.na + " · " + t("qa2.nc") + " " + s.nc; }

    function techInfo(task, m, k) {
      var mk = task.markets[m], v = (mk && mk.verify) || {}, h = (mk && mk.hero) || {};
      if (k === "open") {
        var detail = t(P.health(mk).key);
        if (v.http_status) detail += " (HTTP " + v.http_status + ")";
        if (v.checked_at) detail += " · " + U.formatDateTime(v.checked_at);
        return detail;
      }
      if (k === "hero") {
        var stateKey = h.state === "available" ? t("hero.available") : t("hero.heroShort") || "Hero";
        return stateKey;
      }
      return "";
    }
    function sideHtml(task) {
      var m = st.market, previewOk = canPreviewHere(task, m);
      var s = totals();
      var topPanel = '<section class="panel qa2-panel"><div class="panel-head"><h3>' + esc(t("nav.quickQa")) + '</h3><span class="chip" id="qa-counts">' + esc(summaryText(s)) + '</span></div>' +
        (!previewOk ? '<div class="note note-warn qa2-note">' + esc(t("qa2.disabledVisual")) + '</div>' : "") +
        '<ul class="qa2-list">' + CHECKS.map(function (k) {
          var val = st.checks[k] || "", dis = VISUAL[k] && !previewOk;
          var info = techInfo(task, m, k);
          return '<li class="qa2-check" data-qa-row="' + k + '"><div class="qa2-info"><strong>' + esc(t("qa2.check." + k)) + "</strong>" + (info ? '<span class="t-meta">' + esc(info) + "</span>" : "") + "</div>" +
            '<div class="qa2-btns" role="group" aria-label="' + esc(t("qa2.check." + k)) + '">' +
            '<button type="button" class="seg-btn' + (val === "pass" ? " is-active is-pass" : "") + '" data-qa-check="' + k + '" data-qa-val="pass"' + (dis ? " disabled" : "") + ">" + esc(t("qa2.pass")) + "</button>" +
            '<button type="button" class="seg-btn' + (val === "issue" ? " is-active is-fail" : "") + '" data-qa-check="' + k + '" data-qa-val="issue"' + (dis ? " disabled" : "") + ">" + esc(t("qa2.fail")) + "</button>" +
            '<button type="button" class="seg-btn' + (val === "na" ? " is-active" : "") + '" data-qa-check="' + k + '" data-qa-val="na">' + esc(t("qa2.na")) + "</button>" +
            "</div></li>";
        }).join("") + "</ul>" +
        '<div class="qa2-notes"><label class="field"><span>' + esc(t("qa.notes")) + '</span><textarea class="textarea" id="qa-notes" rows="3" maxlength="2000" placeholder="' + esc(t("qa.notesPlaceholder")) + '">' + esc(st.notes) + "</textarea></label>" +
        '<p class="t-meta qa2-safe">' + esc(t("qa2.orderSafe")) + '</p>' +
        '<div class="row-xs row-wrap"><button type="button" class="btn btn-primary" id="qa-save"' + (st.saving ? " disabled" : "") + '>' + esc(st.saving ? t("common.working") : t("qa2.save")) + '</button><button type="button" class="btn btn-secondary" id="qa-export">' + esc(t("qa2.export")) + "</button></div>" +
        '<p class="t-meta" id="qa-last-saved">' + (st.savedAt ? esc(t("qa2.lastSaved", { date: U.formatDateTime(st.savedAt) })) : "") + "</p></div></section>";
      return topPanel;
    }
    function renderSide() {
      var side = root.querySelector("#qa-side");
      if (side && st.task) side.innerHTML = sideHtml(st.task);
    }
    function render() {
      if (!st.task) {
        if (st.error) { root.innerHTML = '<div class="empty">' + U.icon("clipboard") + "<h2>" + esc(t("task.missing")) + '</h2><p>' + esc(U.errText(st.error)) + "</p></div>"; return; }
        if (!st.ready) { root.innerHTML = '<div class="page-head"><h2 class="page-title">' + esc(t("qa.title")) + '</h2></div>' + U.skeletonRows(5); return; }
        var pool = tasksPool();
        root.innerHTML = '<div class="page-head"><div class="page-title-block"><h2 class="page-title">' + esc(t("qa.title")) + '</h2><p class="page-sub">' + esc(t("qa.pick")) + '</p></div></div>' +
          (pool.length ? '<div class="filterbar"><label class="field grow"><span>' + esc(t("compare.select")) + '</span><select class="select select-wide" id="qa-pick"><option value="">' + esc(t("compare.select")) + "</option>" + pool.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.name) + "</option>"; }).join("") + "</select></label></div>" : '<div class="empty">' + U.icon("clipboard") + "<h2>" + esc(t("qa.noTask")) + "</h2></div>");
        var pick = root.querySelector("#qa-pick");
        if (pick) pick.onchange = function () { if (pick.value) ctx.navigate(U.buildUrl("qa.html", { id: pick.value })); };
        return;
      }
      var task = st.task, m = st.market;
      var options = tasksPool(), cu = U.safeUrl(task.clickup_url || ""), mk = task.markets[m] || { available: false };
      var width = DEV[st.device].w, previewOk = canPreviewHere(task, m);
      root.innerHTML = '<div class="page-head"><div class="page-title-block"><h2 class="page-title">' + esc(t("qa.title")) + '</h2><p class="page-sub">' + esc(t("qa2.orderSafe")) + '</p></div></div>' +
        '<div class="filterbar qa2-bar">' +
          '<select class="select select-wide" id="qa-task" aria-label="' + esc(t("qa.selectWebsite")) + '">' + options.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === task.id ? " selected" : "") + ">" + esc(x.name) + (FH.eligibility.classify(x.status) === "archived" ? " (KILL)" : "") + "</option>"; }).join("") + "</select>" +
          (mk.available ? '<div class="seg" role="group" aria-label="' + esc(t("common.market")) + '">' + ["MY", "SG"].filter(function (k) { return task.markets[k].available; }).map(function (k) { return '<button type="button" class="seg-btn' + (st.market === k ? " is-active" : "") + '" data-qmarket="' + k + '">' + k + "</button>"; }).join("") + "</div>" : '<span class="t-meta">' + esc(t("health.noUrl")) + "</span>") +
          '<div class="seg" role="group" aria-label="' + esc(t("preview.device")) + '">' + Object.keys(DEV).map(function (d) { return '<button type="button" class="seg-btn' + (st.device === d ? " is-active" : "") + '" data-qdevice="' + d + '">' + esc(t("preview." + d)) + "</button>"; }).join("") + "</div>" +
          (mk.available ? '<a class="btn btn-sm btn-secondary" id="qa-open-ext" href="' + esc(P.externalUrl(mk) || mk.url) + '" target="_blank" rel="noopener noreferrer">' + esc(t("product.openWebsite")) + "</a>" : "") +
          (cu ? '<a class="btn btn-sm btn-secondary" id="qa-open-cu" href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer">' + esc(t("tasks.openInClickUp")) + "</a>" : "") +
        "</div>" +
        '<div class="qa-grid qa2-grid"><div class="qa-preview panel qa2-preview"><div class="qa-frame-wrap" id="qa-stage"><div class="qa-frame" id="qa-box" style="width:' + width + 'px;height:820px"><iframe id="qa-frame" title="' + esc(task.name) + '" referrerpolicy="strict-origin-when-cross-origin" sandbox="' + P.SANDBOX + '"></iframe><div class="frame-overlay" id="qa-overlay"></div></div></div></div>' +
        '<div id="qa-side">' + sideHtml(task) + "</div></div>";
      fit(); loadFrame();
    }
    function fit() {
      var stage = root.querySelector("#qa-stage"), box = root.querySelector("#qa-box");
      if (!stage || !box) return;
      var w = DEV[st.device].w, scale = Math.min(1, (stage.clientWidth - 20) / w);
      box.style.transform = "scale(" + scale.toFixed(4) + ")";
      stage.style.height = Math.round(820 * scale + 24) + "px";
    }
    function loadFrame() {
      if (!st.task) return;
      var mk = st.task.markets[st.market], frame = root.querySelector("#qa-frame"), overlay = root.querySelector("#qa-overlay");
      if (!frame || !overlay) return;
      clearTimeout(st.timer);
      if (!canPreviewHere(st.task, st.market)) {
        frame.removeAttribute("src");
        overlay.hidden = false;
        overlay.innerHTML = !mk.available ? P.overlayHtml("missing") : (FH.eligibility.classify(st.task.status) === "archived" ? P.overlayHtml("na", mk) : (mk.embedPolicy === "restricted" ? P.overlayHtml("restricted", mk) : P.overlayHtml("insecure", mk)));
        return;
      }
      overlay.hidden = false; overlay.innerHTML = P.overlayHtml("loading");
      frame.onload = function () { if (!frame.getAttribute("src")) return; clearTimeout(st.timer); overlay.hidden = true; };
      st.timer = setTimeout(function () { overlay.hidden = false; overlay.innerHTML = P.overlayHtml("blocked", mk); }, Number((window.FLIPHUB_CONFIG || {}).previewTimeoutMs) || 13000);
      if (frame.getAttribute("src") !== mk.secureUrl) frame.setAttribute("src", mk.secureUrl);
    }
    function selectTask(newId, preferredMarket) {
      var task = FH.data.getTaskById(newId);
      id = newId;
      st.task = task;
      ctx.replaceQuery({ id: newId, market: preferredMarket || "" });
      if (!task) { st.error = new Error("not found"); render(); return; }
      st.error = null; st.market = preferredMarket || ""; initMarket(task);
      st.reviewsLoadedFor = "";
      render();
      loadSaved(task, true);
    }
    root.addEventListener("click", function (e) {
      var b;
      if ((b = e.target.closest("[data-qa-check]"))) {
        if (b.disabled) return;
        var k = b.getAttribute("data-qa-check"), v = b.getAttribute("data-qa-val");
        if (st.checks[k] === v) delete st.checks[k]; else st.checks[k] = v;
        renderSide();
        return;
      }
      if ((b = e.target.closest("[data-qmarket]"))) {
        st.market = b.getAttribute("data-qmarket");
        ctx.replaceQuery({ id: st.task.id, market: st.market });
        applyReview(st.market); render(); return;
      }
      if ((b = e.target.closest("[data-qdevice]"))) {
        st.device = b.getAttribute("data-qdevice");
        root.querySelectorAll("[data-qdevice]").forEach(function (x) { x.classList.toggle("is-active", x === b); });
        var box = root.querySelector("#qa-box"); if (box) box.style.width = DEV[st.device].w + "px";
        fit();
        return;
      }
      if (e.target.closest("#qa-save")) {
        if (!st.task || st.saving) return;
        st.saving = true; renderSide();
        var taskId = st.task.id, market = st.market, notesEl = document.getElementById("qa-notes");
        FH.data.admin.qaSave({ taskId: taskId, market: market, checks: st.checks, notes: st.notes }).then(function (res) {
          st.saving = false;
          if (res && res.review) { st.savedReviews[market] = res.review; st.savedAt = res.review.reviewedAt; }
          st.notes = notesEl ? notesEl.value : st.notes;
          renderSide();
          U.toast(t("qa2.saved"), "ok");
        }).catch(function (err) { st.saving = false; renderSide(); U.toast(U.errText(err), "error"); });
        return;
      }
      if (e.target.closest("#qa-export")) { exportReport(); return; }
    });
    root.addEventListener("input", function (e) { if (e.target && e.target.id === "qa-notes") st.notes = e.target.value; });
    root.onchange = function (e) { if (e.target && e.target.id === "qa-task" && e.target.value && (!st.task || e.target.value !== st.task.id)) selectTask(e.target.value, ""); };

    function exportReport() {
      if (!st.task) return;
      var s = totals(), L = [];
      L.push("PLNT FlipHub — Quick QA Report");
      L.push("Product: " + st.task.name);
      L.push("Market: " + st.market);
      L.push("Website: " + ((st.task.markets[st.market] && (st.task.markets[st.market].secureUrl || st.task.markets[st.market].url)) || "—"));
      L.push("Reviewed at: " + new Date().toISOString());
      L.push("Summary: " + summaryText(s) + " · Outstanding issues: " + s.issue);
      L.push("");
      CHECKS.forEach(function (k) { L.push("- " + t("qa2.check." + k) + ": " + (st.checks[k] === "pass" ? t("qa2.pass") : st.checks[k] === "issue" ? t("qa2.fail") : st.checks[k] === "na" ? t("qa2.na") : t("qa2.nc"))); });
      if (st.notes.trim()) { L.push("", "Remarks:", st.notes.trim()); }
      L.push("", "Note: Inspection only — no real customer order was submitted.");
      var blob = new Blob([L.join("\n")], { type: "text/plain;charset=utf-8" });
      var a = document.createElement("a"), name = "QA-" + st.task.name.replace(/[^a-z0-9]+/gi, "-").slice(0, 40) + "-" + st.market + ".txt";
      a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400);
    }
    window.addEventListener("resize", U.debounce(fit, 120));

    // Always keep the picker current whether snapshot has already loaded or is still loading.
    ctx.requireData().then(function () {
      st.ready = true;
      if (!st.task && id) st.task = FH.data.getTaskById(id);
      if (st.task) {
        if (!st.market || !st.task.markets[st.market] || !st.task.markets[st.market].available) initMarket(st.task);
        render(); loadSaved(st.task, true);
      } else { st.error = new Error("missing"); render(); }
    }).catch(function (err) { st.error = err; render(); });

    // Initial synchronous paint (from already cached data, else skeleton).
    if (st.task) { initMarket(st.task); render(); loadSaved(st.task, false); } else render();

    return {
      onData: function (evt) {
        st.ready = FH.data.getState().loaded || st.ready;
        if (evt.type !== "data") return;
        if (st.task) {
          var fresh = FH.data.getTaskById(st.task.id);
          if (fresh) { st.task = fresh; if (!st.task.markets[st.market] || !st.task.markets[st.market].available) initMarket(st.task); }
          render();
        } else { render(); }
      },
      onShow: function (params) {
        var pid = U.cleanId(params.get("id") || "");
        if (pid && (!st.task || st.task.id !== pid)) selectTask(pid, params.get("market") || "");
        else if (!pid && st.task) { id = ""; st.task = null; render(); }
      },
      onLang: function () { render(); },
      destroy: function () { clearTimeout(st.timer); }
    };
  }

  FH.pages = FH.pages || {};
  FH.pages.qa = { title: "qa.title", mount: mountQA };
})(window);
