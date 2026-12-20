/* PLNT FlipHub storage: non-sensitive preferences only. Never stores roles, sessions or connected task data. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var memory = Object.create(null);
  var KEYS = {
    LANG: "fliphub.lang",
    THEME: "fliphub.theme",
    MODE: "fliphub.mode",
    DENSITY: "fliphub.density",
    LAST_VIEW: "fliphub.lastView",
    FILTERS: "fliphub.filters",
    DEVICE: "fliphub.device",
    MARKET: "fliphub.market",
    SYNC_INTERVAL: "fliphub.syncIntervalMs",
    COMPARE_CHECKS: "fliphub.compareChecks"
  };
  function read(key) {
    try { var value = window.localStorage.getItem(key); if (value !== null) return value; } catch (e) {}
    return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null;
  }
  function write(key, value) {
    var text = String(value);
    memory[key] = text;
    try { window.localStorage.setItem(key, text); return true; } catch (e) { return false; }
  }
  function remove(key) {
    delete memory[key];
    try { window.localStorage.removeItem(key); } catch (e) {}
  }
  function readJSON(key, fallback) {
    var raw = read(key);
    if (!raw) return fallback;
    try { var value = JSON.parse(raw); return value === null || value === undefined ? fallback : value; } catch (e) { return fallback; }
  }
  function writeJSON(key, value) { try { return write(key, JSON.stringify(value)); } catch (e) { return false; } }
  function clearLegacySimulatedData() {
    try {
      var prefixes = ["fliphub.demo.", "fliphub.adminMarketerIds"];
      var keys = [];
      for (var i = 0; i < window.localStorage.length; i += 1) {
        var key = window.localStorage.key(i);
        if (key && prefixes.some(function (p) { return key.indexOf(p) === 0; })) keys.push(key);
      }
      keys.forEach(function (key) { window.localStorage.removeItem(key); });
    } catch (e) {}
  }
  FH.storage = {
    KEYS: KEYS, read: read, write: write, remove: remove, readJSON: readJSON, writeJSON: writeJSON,
    clearLegacySimulatedData: clearLegacySimulatedData,
    available: (function () { try { window.localStorage.setItem("__fh", "1"); window.localStorage.removeItem("__fh"); return true; } catch (e) { return false; } })()
  };
  clearLegacySimulatedData();
})(window);
