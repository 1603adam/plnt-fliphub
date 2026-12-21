/* PLNT FlipHub 2.2 — Quick QA: six practical checks. Two are automatic technical checks (server verification + image load),
   four are manual visual checks. Nothing is stored or sent; previews are sandboxed so forms cannot be submitted. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util, P = FH.preview;
  function M() { return FH.model; }
  function t(key, vars) { return FH.i18n.t(key, vars); }
  function esc(v) { return U.escapeHtml(v); }
  var MANUAL = ["mobile", "details", "form", "assets"];

  function mountQA(root, ctx) {
    var id = U.cleanId(ctx.params.get("id") || "");
    var st = { task: id ? FH.data.getTaskById(id) : null, market: "", device: window.innerWidth < 760 ? "phone" : "phone", checks: {}, notes: "", heroLoad: "unknown", frameLoaded: false, timer: null, error: null, list: FH.data.getState().loaded };
    function auto(task, m) {
      var mk = task.markets[m], v = mk.verify || {}, h = mk.hero || {};
      var open = !mk.available ? { s: "na", note: t("health.noUrl") } : (v.status === "verified" || v.status === "https_original") ? { s: "pass", note: [t(P.health(mk).key), P.healthDetail(mk)].filter(Boolean).join(" · ") + (st.frameLoaded ? " · " + t("qa.frameLoaded") : "") } : v.status === "failed" ? { s: "issue", note: t("health.failed") + (P.healthDetail(mk) ? " · " + P.healthDetail(mk) : "") } : { s: "wait", note: t("qa.waitingVerify") };
      var hero = h.state === "available" ? (st.heroLoad === "error" ? { s: "issue", note: t("qa.heroBroken") } : st.heroLoad === "ok" ? { s: "pass", note: t("hero.available") + (h.thumb_kind === "original-fallback" ? " · " + t("hero.originalAsThumb") : "") } : { s: "wait", note: t("qa.heroChecking") }) : h.state === "not_applicable" ? { s: "na", note: t("hero.notApplicable") } : h.state === "unavailable" || h.state === "review" ? { s: "issue", note: t(P.heroStateMeta(h.state).key) } : { s: "wait", note: t(P.heroStateMeta(h.state).key) };
      return { open: open, hero: hero };
    }
    function badge(s) {
      var map = { pass: ["is-ok", "qa.pass"], issue: ["is-fail", "qa.issue"], wait: ["is-pending", "qa.waiting"], na: ["is-muted", "qa.na"] };
      var x = map[s] || map.na;
      return '<span class="health ' + x[0] + '">' + esc(t(x[1])) + "</span>";
    }
    function summary(task) {
      var a = auto(task, st.market), pass = 0, issue = 0, open = 0;
      [a.open.s, a.hero.s].forEach(function (s) { if (s === "pass") pass += 1; else if (s === "issue") issue += 1; else open += 1; });
      MANUAL.forEach(function (k) { var s = st.checks[k]; if (s === "pass") pass += 1; else if (s === "issue") issue += 1; else open += 1; });
      return { pass: pass, issue: issue, open: open };
    }
    function summaryText(task) {
      var a = auto(task, st.market), s = summary(task), lines = ["Quick QA · " + task.name + " (" + st.market + ")", t("qa.summaryLine", { pass: s.pass, issue: s.issue, open: s.open }), ""];
      lines.push("[" + t("qa.automatic") + "] " + t("qa.check.open") + ": " + t("qa." + (a.open.s === "pass" ? "pass" : a.open.s === "issue" ? "issue" : a.open.s === "na" ? "na" : "waiting")) + " — " + a.open.note);
      lines.push("[" + t("qa.automatic") + "] " + t("qa.check.hero") + ": " + t("qa." + (a.hero.s === "pass" ? "pass" : a.hero.s === "issue" ? "issue" : a.hero.s === "na" ? "na" : "waiting")) + " — " + a.hero.note);
      MANUAL.forEach(function (k) { var s2 = st.checks[k]; lines.push("[" + t("qa.manual") + "] " + t("qa.check." + k) + ": " + (s2 === "pass" ? t("qa.pass") : s2 === "issue" ? t("qa.issue") : t("qa.notChecked"))); });
      if (st.notes.trim()) lines.push("", t("qa.notes") + ": " + st.notes.trim());
      return lines.join("\n");
    }
    function sideHtml(task) {
      var a = auto(task, st.market);
      return '<section class="panel"><div class="panel-head"><h3>' + esc(t("qa.automatic")) + '</h3><span class="t-meta">' + esc(t("qa.automaticNote")) + '</span></div><ul class="qa-list"><li class="qa-check"><div><strong>' + esc(t("qa.check.open")) + '</strong><span class="t-meta">' + esc(a.open.note) + "</span></div>" + badge(a.open.s) + '</li><li class="qa-check"><div class="row-sm">' + P.heroThumbHtml(task, st.market) + "<span><strong>" + esc(t("qa.check.hero")) + '</strong><span class="t-meta">' + esc(a.hero.note) + "</span></span></div>" + badge(a.hero.s) + "</li></ul></section>" +
        '<section class="panel"><div class="panel-head"><h3>' + esc(t("qa.manual")) + '</h3><span class="t-meta">' + esc(t("qa.manualNote")) + '</span></div><ul class="qa-list">' + MANUAL.map(function (k) {
          var v = st.checks[k] || "";
          var hint = k === "form" ? " · HTML: " + (task.html_order_form === true ? t("common.yes") : task.html_order_form === false ? t("common.no") : "—") + " · Pixel: " + (task.pixel_order_form === true ? t("common.yes") : task.pixel_order_form === false ? t("common.no") : "—") : "";
          return '<li class="qa-check"><div><strong>' + esc(t("qa.check." + k)) + '</strong><span class="t-meta">' + esc(t("qa.hint." + k) + hint) + '</span></div><div class="seg seg-sm" role="group" aria-label="' + esc(t("qa.check." + k)) + '"><button type="button" class="seg-btn' + (v === "pass" ? " is-pass" : "") + '" data-qcheck="' + k + '" data-v="pass" aria-pressed="' + (v === "pass") + '">' + esc(t("qa.pass")) + '</button><button type="button" class="seg-btn' + (v === "issue" ? " is-issue" : "") + '" data-qcheck="' + k + '" data-v="issue" aria-pressed="' + (v === "issue") + '">' + esc(t("qa.issue")) + "</button></div></li>";
        }).join("") + '</ul><div class="panel-body"><label class="field"><span>' + esc(t("qa.notes")) + '</span><textarea class="textarea" id="qa-notes" rows="3" placeholder="' + esc(t("qa.notesPlaceholder")) + '">' + esc(st.notes) + "</textarea></label></div></section>";
    }
    function renderSide() { var side = root.querySelector("#qa-side"); if (side && st.task) { side.innerHTML = sideHtml(st.task); refreshSummary(); } }
    function render() {
      var task = st.task;
      if (!task) {
        if (st.error) { root.innerHTML = M().empty("clipboard", t("task.missing"), U.errText(st.error)); return; }
        if (!id) {
          if (!st.list) { root.innerHTML = U.skeletonRows(5); return; }
          var tasks = FH.directory.sortTasks(FH.data.getTasks().filter(function (x) { return M().links(x) && x.statusKey !== "KILL"; }), "updated");
          root.innerHTML = '<div class="page-head"><div class="page-title-block"><h2 class="page-title">' + esc(t("qa.title")) + '</h2><span class="result-count">' + esc(t("qa.pick")) + "</span></div></div>" + (tasks.length ? '<div class="filterbar"><select class="select select-wide" id="qa-pick"><option value="">' + esc(t("qa.selectWebsite")) + "</option>" + tasks.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.name) + "</option>"; }).join("") + "</select></div>" : M().empty("clipboard", t("qa.noTask"), ""));
          var pick = root.querySelector("#qa-pick"); if (pick) pick.onchange = function () { if (pick.value) ctx.navigate(U.buildUrl("qa.html", { id: pick.value })); };
          return;
        }
        root.innerHTML = U.skeletonRows(5); return;
      }
      if (!st.market || !task.markets[st.market].available) st.market = P.defaultMarket(task, ctx.params.get("market"));
      var mk = task.markets[st.market], a = auto(task, st.market), s = summary(task), cu = U.safeUrl(task.clickup_url || "");
      var width = st.device === "phone" ? 390 : st.device === "tablet" ? 768 : 1280;
      var options = st.list ? FH.directory.sortTasks(FH.data.getTasks().filter(function (x) { return M().links(x); }), "name") : [task];
      root.innerHTML = '<div class="page-head"><div class="page-title-block"><h2 class="page-title">' + esc(t("qa.title")) + '</h2><span class="result-count" id="qa-sum">' + esc(t("qa.summaryLine", { pass: s.pass, issue: s.issue, open: s.open })) + '</span></div><div class="page-actions"><button type="button" class="btn btn-secondary btn-sm" id="qa-copy">' + U.icon("copy", "icon-sm") + "<span>" + esc(t("qa.copy")) + "</span></button>" + (cu ? '<a class="btn btn-secondary btn-sm" href="' + esc(cu) + '" target="_blank" rel="noopener noreferrer">' + U.icon("external", "icon-sm") + "<span>" + esc(t("tasks.openInClickUp")) + "</span></a>" : "") + "</div></div>" +
        '<div class="filterbar"><select class="select select-wide" id="qa-task" aria-label="' + esc(t("qa.selectWebsite")) + '">' + options.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === task.id ? " selected" : "") + ">" + esc(x.name) + "</option>"; }).join("") + '</select><div class="seg"><button type="button" class="seg-btn' + (st.market === "MY" ? " is-active" : "") + '" data-qmarket="MY"' + (task.markets.MY.available ? "" : " disabled") + '>MY</button><button type="button" class="seg-btn' + (st.market === "SG" ? " is-active" : "") + '" data-qmarket="SG"' + (task.markets.SG.available ? "" : " disabled") + '>SG</button></div><div class="seg">' + ["phone", "tablet", "desktop"].map(function (k) { return '<button type="button" class="seg-btn' + (st.device === k ? " is-active" : "") + '" data-qdevice="' + k + '" aria-label="' + esc(t("preview." + k)) + '" title="' + esc(t("preview." + k)) + '">' + U.icon(P.DEVICES[k].icon, "icon-sm") + "</button>"; }).join("") + "</div></div>" +
        '<div class="qa-grid"><div class="qa-preview panel"><div class="qa-frame-wrap" id="qa-stage"><div class="qa-frame" id="qa-box" style="width:' + width + 'px"><iframe id="qa-frame" title="' + esc(task.name) + '" referrerpolicy="strict-origin-when-cross-origin" sandbox="' + P.SANDBOX + '"></iframe><div class="frame-overlay" id="qa-overlay"></div></div></div><div class="panel-foot t-meta">' + U.icon("shield", "icon-xs") + " " + esc(t("qa.noOrders")) + "</div></div>" +
        '<div class="stack-12" id="qa-side">' + sideHtml(task) + "</div></div>";
      fit(); loadFrame(); probeHero();
    }
    function fit() {
      var stage = root.querySelector("#qa-stage"), box = root.querySelector("#qa-box");
      if (!stage || !box) return;
      var w = parseInt(box.style.width, 10), scale = Math.min(1, (stage.clientWidth - 16) / w);
      box.style.transform = "scale(" + scale.toFixed(4) + ")";
      stage.style.height = Math.round(720 * scale + 16) + "px";
    }
    function loadFrame() {
      var task = st.task, mk = task.markets[st.market], frame = root.querySelector("#qa-frame"), overlay = root.querySelector("#qa-overlay");
      if (!frame) return;
      clearTimeout(st.timer);
      if (!P.canEmbed(task, mk)) { frame.removeAttribute("src"); overlay.hidden = false; overlay.innerHTML = !mk.available ? P.overlayHtml("missing") : task.statusKey === "KILL" ? P.overlayHtml("na", mk) : P.overlayHtml("insecure", mk); return; }
      overlay.hidden = false; overlay.innerHTML = P.overlayHtml("loading");
      frame.onload = function () { if (!frame.getAttribute("src")) return; clearTimeout(st.timer); overlay.hidden = true; if (!st.frameLoaded) { st.frameLoaded = true; renderSide(); } };
      st.timer = setTimeout(function () { overlay.hidden = false; overlay.innerHTML = P.overlayHtml("blocked", mk); }, 13000);
      frame.setAttribute("src", mk.secureUrl);
    }
    function probeHero() {
      var h = st.task.markets[st.market].hero;
      var src = U.sameOriginPath(h.hero_url || "");
      if (h.state !== "available" || !src || st.heroLoad !== "unknown") return;
      var img = new Image();
      img.onload = function () { st.heroLoad = "ok"; renderSide(); };
      img.onerror = function () { st.heroLoad = "error"; renderSide(); };
      img.src = src;
    }
    function refreshSummary() { var s = summary(st.task), el = root.querySelector("#qa-sum"); if (el) el.textContent = t("qa.summaryLine", { pass: s.pass, issue: s.issue, open: s.open }); }
    function setTask(task) { st.task = task; st.checks = {}; st.notes = ""; st.heroLoad = "unknown"; st.frameLoaded = false; st.market = ""; render(); ctx.replaceQuery({ id: task.id, market: P.defaultMarket(task) }); }
    root.addEventListener("click", function (e) {
      var b;
      if ((b = e.target.closest("[data-qmarket]")) && !b.disabled) { st.market = b.getAttribute("data-qmarket"); st.heroLoad = "unknown"; st.frameLoaded = false; ctx.replaceQuery({ id: st.task.id, market: st.market }); render(); return; }
      if ((b = e.target.closest("[data-qdevice]"))) {
        st.device = b.getAttribute("data-qdevice");
        root.querySelectorAll("[data-qdevice]").forEach(function (x) { x.classList.toggle("is-active", x === b); });
        var box = root.querySelector("#qa-box"); if (box) box.style.width = (st.device === "phone" ? 390 : st.device === "tablet" ? 768 : 1280) + "px";
        fit(); return;
      }
      if ((b = e.target.closest("[data-qcheck]"))) { var k = b.getAttribute("data-qcheck"), v = b.getAttribute("data-v"); st.checks[k] = st.checks[k] === v ? "" : v; var notes = root.querySelector("#qa-notes"); if (notes) st.notes = notes.value; renderSide(); return; }
      if (e.target.closest("[data-frame-retry]")) { var f = root.querySelector("#qa-frame"); if (f) f.removeAttribute("src"); loadFrame(); return; }
      if (e.target.closest("#qa-copy")) U.copyText(summaryText(st.task)).then(function (ok) { U.toast(ok ? t("qa.copied") : t("qa.copyFailed"), ok ? "ok" : "warn"); });
    });
    root.addEventListener("input", function (e) { if (e.target.id === "qa-notes") st.notes = e.target.value; });
    root.addEventListener("change", function (e) {
      if (e.target.id !== "qa-task") return;
      var next = FH.data.getTaskById(e.target.value);
      if (next) setTask(next); else FH.data.getTaskDetail(e.target.value).then(setTask).catch(function (err) { U.toast(U.errText(err), "error"); });
    });
    var onResize = U.debounce(fit, 120);
    window.addEventListener("resize", onResize);
    render();
    if (id && !st.task) FH.data.getTaskDetail(id).then(function (task) { st.task = task; render(); }).catch(function (err) { if (FH.data.isAuthError(err) && err.code !== "FORBIDDEN") return; st.error = err; render(); });
    ctx.requireData().then(function () { st.list = true; if (!st.task && id) st.task = FH.data.getTaskById(id); var sel = root.querySelector("#qa-task"); if (st.task && sel && sel.options.length <= 1) render(); else if (!id) render(); }).catch(function () {});
    return {
      onData: function (evt) { if (evt.type === "data" && st.task && evt.changed.indexOf(st.task.id) >= 0) { var fresh = FH.data.getTaskById(st.task.id); if (fresh) { var notes = root.querySelector("#qa-notes"); if (notes) st.notes = notes.value; var urlChanged = fresh.markets[st.market].secureUrl !== st.task.markets[st.market].secureUrl; st.task = fresh; if (urlChanged) render(); else renderSide(); } } },
      onLang: render,
      destroy: function () { clearTimeout(st.timer); window.removeEventListener("resize", onResize); var f = root.querySelector("#qa-frame"); if (f) { f.onload = null; f.removeAttribute("src"); } }
    };
  }
  FH.pages = FH.pages || {};
  FH.pages.qa = { title: "qa.title", mount: mountQA };
})(window);
