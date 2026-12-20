/* PLNT FlipHub theme manager: System/Light/Dark + 8 colour themes. Product accents stay independent. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var CFG = window.FLIPHUB_CONFIG || {};
  var THEMES = [
    { id: "botanical", key: "settings.theme.botanical", swatch: "swatch-botanical" },
    { id: "ocean", key: "settings.theme.ocean", swatch: "swatch-ocean" },
    { id: "purple", key: "settings.theme.purple", swatch: "swatch-purple" },
    { id: "amber", key: "settings.theme.amber", swatch: "swatch-amber" },
    { id: "rose", key: "settings.theme.rose", swatch: "swatch-rose" },
    { id: "navy", key: "settings.theme.navy", swatch: "swatch-navy" },
    { id: "graphite", key: "settings.theme.graphite", swatch: "swatch-graphite" },
    { id: "mint", key: "settings.theme.mint", swatch: "swatch-mint" }
  ];
  var MODES = ["system", "light", "dark"];
  var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  function getTheme() {
    var id = FH.storage.read(FH.storage.KEYS.THEME) || CFG.defaultTheme || "botanical";
    return THEMES.some(function (t) { return t.id === id; }) ? id : "botanical";
  }
  function getMode() {
    var m = FH.storage.read(FH.storage.KEYS.MODE) || CFG.defaultMode || "system";
    return MODES.indexOf(m) >= 0 ? m : "system";
  }
  function effectiveMode(mode) {
    if (mode === "system") return mq && mq.matches ? "dark" : "light";
    return mode === "dark" ? "dark" : "light";
  }
  function setTheme(id) {
    var valid = THEMES.some(function (t) { return t.id === id; }) ? id : "botanical";
    FH.storage.write(FH.storage.KEYS.THEME, valid);
    apply();
    return valid;
  }
  function setMode(mode) {
    var valid = MODES.indexOf(mode) >= 0 ? mode : "system";
    FH.storage.write(FH.storage.KEYS.MODE, valid);
    apply();
    return valid;
  }
  function apply() {
    var root = document.documentElement;
    var theme = getTheme();
    var eff = effectiveMode(getMode());
    root.setAttribute("data-theme", theme);
    root.setAttribute("data-color-mode", eff);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", eff === "dark" ? "#0D1712" : "#F4F7F5");
  }
  function labelFor(id) { return FH.i18n ? FH.i18n.t(id) : id; }
  function renderPanelHtml() {
    var t = FH.i18n ? FH.i18n.t : function (k) { return k; };
    var mode = getMode();
    var theme = getTheme();
    var modeButtons = MODES.map(function (m) {
      return '<button type="button" class="segment' + (mode === m ? " is-active-brand" : "") + '" data-set-mode="' + m + '" style="flex:1">' + FH.util.escape(t("settings." + m)) + "</button>";
    }).join("");
    var themeButtons = THEMES.map(function (th) {
      return '<button type="button" class="theme-option' + (theme === th.id ? " is-active" : "") + '" data-set-theme="' + th.id + '">' +
        '<span class="theme-swatch ' + th.swatch + '" aria-hidden="true"></span><span class="truncate">' + FH.util.escape(t(th.key)) + "</span></button>";
    }).join("");
    return '<div class="stack-12">' +
      '<div><div class="t-label" style="margin-bottom:7px">' + FH.util.escape(t("settings.mode")) + '</div><div class="segmented" style="width:100%">' + modeButtons + "</div></div>" +
      '<div><div class="t-label" style="margin-bottom:7px">' + FH.util.escape(t("settings.theme")) + '</div><div class="theme-grid">' + themeButtons + "</div></div>" +
      "</div>";
  }
  function bindPanel(container) {
    if (!container) return;
    container.addEventListener("click", function (e) {
      var mb = e.target.closest("[data-set-mode]");
      if (mb) { setMode(mb.getAttribute("data-set-mode")); container.innerHTML = renderPanelHtml(); return; }
      var tb = e.target.closest("[data-set-theme]");
      if (tb) { setTheme(tb.getAttribute("data-set-theme")); container.innerHTML = renderPanelHtml(); }
    });
  }
  if (mq) {
    var onChange = function () { if (getMode() === "system") apply(); };
    if (mq.addEventListener) mq.addEventListener("change", onChange); else if (mq.addListener) mq.addListener(onChange);
  }
  FH.theme = { THEMES: THEMES, getTheme: getTheme, getMode: getMode, setTheme: setTheme, setMode: setMode, apply: apply, renderPanelHtml: renderPanelHtml, bindPanel: bindPanel, effectiveMode: effectiveMode };
  apply();
})(window);
