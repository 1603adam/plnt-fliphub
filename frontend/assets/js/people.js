/* PLNT FlipHub 2.5.0 — central employee display-name resolver shared by worker and employee UI.
   Display names are presentation only; stable IDs and canonical ClickUp identities remain authoritative. */
(function (root, factory) {
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FH = root.FH || {};
  root.FH.people = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  var OVERRIDES_BY_RAW = {
    "adam iskandar": "Adam Iskandar",
    "iskandar": "Adam Iskandar",
    "ahmad syukri ramley": "Ahmad Syukri",
    "aidi zulkarnaen": "Aidi Zulkarnaen",
    "arisha": "Arisha",
    "arisya": "Arisha",
    "arisha zulfah binti abdul razak": "Arisha",
    "farah": "Farah",
    "firdaus": "Firdaus",
    "hasnul": "Hasnul",
    "muaz hanafee": "Muaz Hanafee",
    "muhammad hazim bin kamaludin": "Muhammad Hazim",
    "nadeel": "Nadeel",
    "noor emmirul": "Noor Emmirul",
    "razadanish naufal bin abdul rahim goh": "Razadanish Naufal",
    "wafiq": "Wafiq",
    "helmi": "Helmi",
    "qi saidi": "Qi Saidi",
    "zul alif": "Zul Alif",
    "akhmal": "Akhmal",
    "unassigned": "Unassigned"
  };
  var OVERRIDES_BY_ID = {
    "294686500": "Helmi",
    "101408963": "Qi Saidi",
    "113557103": "Zul Alif",
    "113526868": "Akhmal"
  };
  var PATRONYMIC = /\b(bin|binti|binte|anak|s\/o|d\/o)\b/i;
  var SMALL = { "bin": 1, "binti": 1, "binte": 1, "anak": 1, "s/o": 1, "d/o": 1, "so": 1, "do": 1, "ibni": 1, "b": 1, "bt": 1, "al": 1 };
  function clean(raw) {
    return String(raw === null || raw === undefined ? "" : raw).split("|")[0].replace(/\s+/g, " ").trim();
  }
  function key(raw) { return clean(raw).toLowerCase(); }
  function formatName(raw) {
    var rawClean = clean(raw);
    if (!rawClean) return "Unassigned";
    var low = rawClean.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(OVERRIDES_BY_RAW, low)) return OVERRIDES_BY_RAW[low];
    // Remove explicit patronymic marker and the portion following it.
    var cut = rawClean.search(PATRONYMIC);
    if (cut > 0) {
      var before = rawClean.slice(0, cut).trim();
      if (before) rawClean = before;
    }
    if (Object.prototype.hasOwnProperty.call(OVERRIDES_BY_RAW, rawClean.toLowerCase())) return OVERRIDES_BY_RAW[rawClean.toLowerCase()];
    var words = rawClean.split(/\s+/).filter(Boolean).map(function (word) {
      var lw = word.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(SMALL, lw)) return word;
      // Preserve internal camelCase (e.g. orderJom) and known acronyms.
      if (/[a-z][A-Z]/.test(word) || /^[A-Z]{2,}$/.test(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    });
    return words.join(" ").trim() || "Unassigned";
  }
  function resolve(rawOrObj, id, customAliases) {
    var obj = typeof rawOrObj === "object" && rawOrObj ? rawOrObj : {};
    var rawId = id !== undefined && id !== null ? id : obj.id;
    var stableId = rawId !== undefined && rawId !== null && String(rawId).trim() ? String(rawId).trim().replace(/^w:/, "") : "";
    var raw = obj.name || obj.username || (typeof rawOrObj === "string" ? rawOrObj : "");
    var cleanRaw = clean(raw), lowerRaw = cleanRaw.toLowerCase();
    var aliasMap = customAliases && typeof customAliases === "object" ? customAliases : null;
    var aliasEntry = stableId && aliasMap ? aliasMap[stableId] : null;
    var displaySource = aliasEntry && aliasEntry.alias ? aliasEntry.alias : cleanRaw;
    // ClickUp often formats people as "Long Name | Designation". Strip role suffix before formatting.
    var display = formatName(displaySource);
    var byId = stableId ? OVERRIDES_BY_ID[stableId] : null;
    if (byId && (!aliasEntry || !aliasEntry.alias)) display = byId;
    var canonicalKey = lowerRaw === "iskandar" || lowerRaw === "adam iskandar" ? "adamiskandar" : lowerRaw.replace(/^arisha zulfah.*$/, "arisha").replace(/^arisya$/, "arisha").replace(/[^a-z0-9]+/g, "");
    if (display === "Unassigned" && !stableId && !canonicalKey) canonicalKey = "u:unassigned";
    return {
      id: stableId,
      raw: cleanRaw,
      name: display,
      fullName: aliasEntry && aliasEntry.alias ? cleanRaw : (displaySource !== display ? displaySource : ""),
      search: (cleanRaw + " " + display + " " + (aliasEntry && aliasEntry.alias ? aliasEntry.alias : "")).toLowerCase().trim(),
      canonicalKey: canonicalKey,
      key: stableId ? ("u:" + stableId) : ("n:" + canonicalKey)
    };
  }
  function optionsFromTasks(tasks) {
    var byId = Object.create(null), byName = Object.create(null);
    (tasks || []).forEach(function (task) {
      (task.website_assignees || []).forEach(function (u) {
        var p = resolve(u, u && u.id);
        if (p.id) byId[p.id] = p;
        else if (p.canonicalKey && !byName[p.canonicalKey]) byName[p.canonicalKey] = p;
      });
      (task.unmapped_assignees || []).forEach(function (u) {
        if (u && u.id && !byId[u.id]) { var p2 = resolve(u, u.id); byId[p2.id] = p2; }
      });
      (task.marketers || []).forEach(function (m) {
        if (m && m.id && !byId[m.id]) byId[m.id] = resolve(m, m.id);
      });
    });
    var list = Object.values(byId);
    Object.keys(byName).forEach(function (k) { if (!list.some(function (x) { return x.canonicalKey === k; })) list.push(byName[k]); });
    // If two distinct IDs share a display name, disambiguate presentation only, never merging identity.
    var counts = Object.create(null);
    list.forEach(function (p) { counts[p.name] = (counts[p.name] || 0) + 1; });
    list.forEach(function (p) { if (counts[p.name] > 1 && p.id) p.displayWithId = p.name + " (#" + p.id + ")"; });
    list.sort(function (a, b) { return a.name.localeCompare(b.name) || String(a.id || "").localeCompare(String(b.id || "")); });
    return list;
  }
  return { OVERRIDES_BY_RAW: OVERRIDES_BY_RAW, OVERRIDES_BY_ID: OVERRIDES_BY_ID, clean: clean, key: key, formatName: formatName, resolve: resolve, optionsFromTasks: optionsFromTasks };
});
