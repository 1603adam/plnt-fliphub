/* PLNT FlipHub 2.4.2 — shared website eligibility & canonical employee identity rules.
   Every page (Overview, Websites, Compare, Tasks, Team, Settings) reads these rules so counts and filters match. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});

  var POLICY = {
    archived: ["KILL", "KILLED", "ARCHIVED"],
    unbuilt: ["REQUEST", "REQUESTED", "PLANNING", "IN PLANNING", "PENDING FORM", "PENDING_FORM", "TO DO", "TODO", "DRAFT"],
    running: ["RUNNING"],
    ready: ["READY"],
    paused: ["PAUSE", "PAUSED"],
    compare: ["RUNNING", "READY"],
    heroEligible: ["RUNNING", "READY", "PAUSE", "COMPLETE"]
  };
  var override = window.FLIPHUB_POLICY || {};
  Object.keys(override).forEach(function (k) { if (POLICY[k] && Array.isArray(override[k])) POLICY[k] = override[k].map(normKey); });

  var KNOWN_MARKETERS = [
    { key: "helmi", name: "Helmi" },
    { key: "qisaidi", name: "Qi Saidi" },
    { key: "zulalif", name: "Zul Alif" },
    { key: "akhmal", name: "Akhmal" }
  ];

  var WEBSITE_TEAM_CANONICAL = [
    { key: "hasnul", name: "Hasnul", aliases: ["hasnul"] },
    { key: "adamiskandar", name: "Adam Iskandar", aliases: ["adam iskandar", "iskandar"] },
    { key: "nadeel", name: "Nadeel", aliases: ["nadeel"] },
    { key: "farah", name: "Farah", aliases: ["farah"] },
    { key: "arisha", name: "Arisha", aliases: ["arisha", "arisya", "arisha zulfah binti abdul razak", "arisha zulfah"] }
  ];

  function cleanPersonText(s) {
    return String(s === null || s === undefined ? "" : s).split("|")[0].trim().replace(/\s+/g, " ").toLowerCase();
  }
  function canonicalTeamEntry(raw) {
    var clean = cleanPersonText(raw);
    if (!clean) return null;
    var first = clean.split(" ")[0];
    for (var i = 0; i < WEBSITE_TEAM_CANONICAL.length; i += 1) {
      var m = WEBSITE_TEAM_CANONICAL[i];
      if (m.aliases.indexOf(clean) >= 0 || m.aliases.indexOf(first) >= 0) return m;
    }
    return null;
  }
  function canonicalTeamName(raw) {
    var m = canonicalTeamEntry(raw);
    return m ? m.name : null;
  }

  /* Resolves a Website Assignee or aliased user into canonical team identity & display name. */
  function resolveWebsitePerson(u, aliases) {
    var id = u && u.id !== undefined && u.id !== null ? String(u.id) : "";
    var rawName = (u && (u.name || u.username)) || id || "";
    var al = id && aliases ? aliases[id] : null;
    var formatted = FH.people ? FH.people.resolve(u || {}, id, aliases || {}) : { name: rawName || "—", fullName: rawName, search: rawName.toLowerCase() };
    if (al && al.group === "other") {
      return { key: id ? "w:" + id : "w:" + cleanPersonText(rawName), id: id, name: formatted.name, fullName: rawName, search: formatted.search, group: "other" };
    }
    if (al && al.group === "marketer") {
      return { key: id ? "w:" + id : "w:" + cleanPersonText(rawName), id: id, name: formatted.name, fullName: rawName, search: formatted.search, group: "marketer" };
    }
    var target = al && al.group === "website_team" && al.alias ? al.alias : rawName;
    var canon = canonicalTeamEntry(target) || canonicalTeamEntry(rawName);
    if (canon) {
      var full = cleanPersonText(rawName) !== cleanPersonText(canon.name) ? rawName : "";
      return { key: "t:" + canon.key, id: id, name: canon.name, fullName: full, search: formatted.search, group: "website_team" };
    }
    if (al && al.group === "website_team") {
      return { key: "w:" + (id || cleanPersonText(target)), id: id, name: formatted.name, fullName: rawName, search: formatted.search, group: "website_team" };
    }
    return { key: "w:" + (id || cleanPersonText(rawName)), id: id, name: formatted.name || "—", fullName: rawName !== formatted.name ? rawName : "", search: formatted.search, group: "other" };
  }

  function matchAssignee(task, filterValue, aliases) {
    if (!filterValue) return true;
    var web = task.website_assignees || [];
    if (filterValue === "__none") return !web.length;
    var want = String(filterValue);
    var wantLower = want.toLowerCase();
    for (var i = 0; i < web.length; i += 1) {
      var u = web[i];
      var res = resolveWebsitePerson(u, aliases);
      if (res.key === want) return true;
      if (u.id && String(u.id) === want) return true;
      if (u.username && String(u.username) === want) return true;
      if (cleanPersonText(res.name) === cleanPersonText(want)) return true;
      if (want.indexOf("w:") === 0 && u.id && ("w:" + String(u.id)) === want) return true;
      if (want.indexOf("t:") === 0 && cleanPersonText(res.name) === wantLower.slice(2)) return true;
    }
    // 2.6.2: only the Website Assignee field decides. A native ClickUp assignee is a different role and is not shown as the
    // website owner on the card, so it must not match this filter either.
    return false;
  }

  /* 2.6.2: the ONE source of Website Assignee filter options. It uses the same resolveWebsitePerson() that prints the names on
     the website cards, so a name that is visible on a card is always selectable, whichever scripts are loaded (people.js was
     missing for employees who entered through "/", which left only "Unassigned" in the list).
     Only the Website Assignee field counts: native ClickUp assignees and marketers never become options here. */
  function assigneeOptions(tasks, aliases) {
    var current = WEBSITE_TEAM_CANONICAL.map(function (m) { return { value: "t:" + m.key, label: m.name, group: "current" }; });
    var seen = Object.create(null), rest = [];
    current.forEach(function (o) { seen[o.value] = o; });
    (tasks || []).forEach(function (task) {
      ((task && task.website_assignees) || []).forEach(function (u) {
        var p = resolveWebsitePerson(u, aliases);
        if (!p || !p.key || p.key === "w:" || seen[p.key]) return;
        var marketer = p.group === "marketer" || KNOWN_MARKETERS.some(function (m) { return normPerson(m.name) === cleanPersonText(p.name); });
        var o = { value: p.key, label: p.name, id: p.id, group: p.group === "website_team" ? "current" : marketer ? "other" : "former" };
        seen[p.key] = o; rest.push(o);
      });
    });
    // Two different ClickUp users may share a display name: both stay, told apart by their ID.
    var names = Object.create(null);
    current.concat(rest).forEach(function (o) { var k = cleanPersonText(o.label); names[k] = (names[k] || 0) + 1; });
    rest.forEach(function (o) { if (names[cleanPersonText(o.label)] > 1 && o.id) o.label += " (#" + o.id + ")"; });
    rest.sort(function (a, b) { return a.label.localeCompare(b.label); });
    var order = { current: 0, former: 1, other: 2 };
    return current.concat(rest).sort(function (a, b) { return order[a.group] - order[b.group]; });
  }
  /* A saved or linked filter may still hold an older value (a ClickUp ID, a name, "w:<id>"): translate it to today's option. */
  function normalizeAssigneeFilter(value, tasks, aliases) {
    if (!value || value === "__none") return value || "";
    var options = assigneeOptions(tasks, aliases);
    if (options.some(function (o) { return o.value === value; })) return value;
    var canon = canonicalTeamEntry(String(value).replace(/^[tw]:/, ""));
    if (canon) return "t:" + canon.key;
    for (var i = 0; i < (tasks || []).length; i += 1) {
      var list = tasks[i].website_assignees || [];
      for (var j = 0; j < list.length; j += 1) if (matchAssignee({ website_assignees: [list[j]] }, value, aliases)) return resolveWebsitePerson(list[j], aliases).key;
    }
    return "";
  }

  function normKey(s) { return String(s === null || s === undefined ? "" : s).trim().replace(/[\s_\-]+/g, " ").toUpperCase(); }
  function inList(list, s) { return list.indexOf(normKey(s)) >= 0; }
  function normPerson(v) { return String(v === null || v === undefined ? "" : v).trim().replace(/\s+/g, " ").toLowerCase(); }
  function matchMarketer(task, value, isMineFn, user) {
    if (!value) return true;
    if (value === "__unmapped") return !(task.marketers || []).length && (task.unmapped_assignees || []).length > 0;
    if (value === "__none") return !(task.marketers || []).length && !(task.unmapped_assignees || []).length;
    if (value === "__mine" && isMineFn) return Boolean(isMineFn(task, user));
    if (value.indexOf("u:") === 0) {
      var wantId = value.slice(2);
      return (task.unmapped_assignees || []).some(function (a) { return a.id ? String(a.id) === wantId : normPerson(a.name).replace(/\s+/g, " ") === wantId; });
    }
    var byKey = (task.marketers || []).some(function (m) { return m.key === value; });
    if (byKey) return true;
    var p = normPerson(value);
    return (task.unmapped_assignees || []).some(function (a) { return normPerson(a.name) === p; });
  }

  function classify(status) {
    if (inList(POLICY.archived, status)) return "archived";
    if (inList(POLICY.unbuilt, status)) return "unbuilt";
    if (inList(POLICY.running, status)) return "running";
    if (inList(POLICY.ready, status)) return "ready";
    if (inList(POLICY.paused, status)) return "paused";
    return "other";
  }
  function isBuilt(task) { var c = classify(task.status); return c !== "archived" && c !== "unbuilt"; }
  function marketAvailable(task, m) { var mk = task.markets && task.markets[m]; return Boolean(mk && mk.available); }
  function hasAnyLink(task) { return marketAvailable(task, "MY") || marketAvailable(task, "SG"); }
  function marketUrl(task, m) { var mk = task.markets[m]; return mk ? (mk.secureUrl || mk.url || "") : ""; }

  function marketPreviewable(task, m) {
    var mk = task.markets && task.markets[m];
    if (!mk || !mk.available || !mk.secureUrl) return false;
    if (mk.embeddable !== true || mk.embedPolicy === "restricted") return false;
    if (mk.verify && mk.verify.status && mk.verify.status !== "verified") return false;
    return classify(task.status) !== "archived";
  }
  function previewMarket(task, preferred) {
    var first = preferred === "SG" ? "SG" : "MY", second = first === "MY" ? "SG" : "MY";
    if (marketPreviewable(task, first)) return first;
    if (marketPreviewable(task, second)) return second;
    return null;
  }
  function normalizeUrl(raw) {
    try {
      var u = new URL(String(raw || ""));
      return (u.hostname.toLowerCase().replace(/^www\./, "") + u.pathname.replace(/\/+$/, "") + u.search).toLowerCase();
    } catch (e) { return String(raw || "").trim().toLowerCase(); }
  }

  function isBuiltWebsite(task) { return isBuilt(task) && hasAnyLink(task); }
  function heroMarketAvailable(task, m) {
    var mk = task.markets && task.markets[m];
    return Boolean(mk && mk.hero && mk.hero.state === "available" && (mk.hero.hero_url || mk.hero.thumb_url));
  }
  function bestHeroMarket(task, preferred) {
    var ask = preferred === "SG" ? "SG" : "MY", other = ask === "MY" ? "SG" : "MY";
    if (heroMarketAvailable(task, ask)) return { m: ask, fallback: false };
    if (heroMarketAvailable(task, other)) return { m: other, fallback: true };
    return { m: ask, fallback: false };
  }

  /* Single-product MY/SG comparison eligibility */
  function compareEligibility(task) {
    var reasons = [];
    if (classify(task.status) === "archived" || classify(task.status) === "unbuilt" || !inList(POLICY.compare, task.status)) reasons.push("status");
    ["MY", "SG"].forEach(function (m) {
      if (!marketAvailable(task, m)) reasons.push("missing-" + m);
      else if (!marketPreviewable(task, m)) reasons.push("unavailable-" + m);
    });
    if (marketAvailable(task, "MY") && marketAvailable(task, "SG") &&
        normalizeUrl(marketUrl(task, "MY")) === normalizeUrl(marketUrl(task, "SG"))) reasons.push("duplicate-url");
    return { ok: reasons.length === 0, reasons: reasons };
  }

  /* Multi-website comparison eligibility: any built non-archived/non-unbuilt website with at least one embeddable market */
  function compareItemEligible(task) {
    var reasons = [];
    if (!isBuilt(task)) reasons.push("status");
    else if (!hasAnyLink(task)) reasons.push("missing-url");
    else if (!marketPreviewable(task, "MY") && !marketPreviewable(task, "SG")) reasons.push("unavailable");
    return { ok: reasons.length === 0, reasons: reasons };
  }

  function heroEligibleStatus(status) { return inList(POLICY.heroEligible, status); }

  function editDistance(a, b) {
    var m = a.length, n = b.length, d = [], i, j;
    for (i = 0; i <= m; i += 1) d[i] = [i];
    for (j = 0; j <= n; j += 1) d[0][j] = j;
    for (i = 1; i <= m; i += 1) for (j = 1; j <= n; j += 1) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[m][n];
  }

  /* Suggests a canonical Website Team name for an unconfirmed name. Never merges unfamiliar people automatically. */
  function suggestIdentity(name, known) {
    var tokens = String(name || "").toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter(function (x) { return x.length >= 3; });
    var list = Array.isArray(known) && known.length ? known : WEBSITE_TEAM_CANONICAL.map(function (x) { return x.name; });
    for (var i = 0; i < list.length; i += 1) {
      var raw = String(list[i]);
      var label = canonicalTeamName(raw) || raw;
      var kTokens = cleanPersonText(label).split(" ").filter(function (x) { return x.length >= 3; });
      for (var tIdx = 0; tIdx < kTokens.length; tIdx += 1) {
        var k = kTokens[tIdx];
        for (var j = 0; j < tokens.length; j += 1) {
          if (tokens[j] === k || (k.length >= 5 && tokens[j].length >= 5 && editDistance(tokens[j], k) <= 1)) return label;
        }
      }
    }
    return null;
  }

  FH.eligibility = {
    POLICY: POLICY, KNOWN_MARKETERS: KNOWN_MARKETERS, WEBSITE_TEAM_CANONICAL: WEBSITE_TEAM_CANONICAL,
    cleanPersonText: cleanPersonText, canonicalTeamEntry: canonicalTeamEntry, canonicalTeamName: canonicalTeamName,
    resolveWebsitePerson: resolveWebsitePerson, matchAssignee: matchAssignee, assigneeOptions: assigneeOptions, normalizeAssigneeFilter: normalizeAssigneeFilter,
    normKey: normKey, classify: classify, isBuilt: isBuilt, marketAvailable: marketAvailable,
    hasAnyLink: hasAnyLink, marketPreviewable: marketPreviewable, previewMarket: previewMarket,
    normalizeUrl: normalizeUrl, isBuiltWebsite: isBuiltWebsite, bestHeroMarket: bestHeroMarket,
    compareEligibility: compareEligibility, compareItemEligible: compareItemEligible,
    heroEligibleStatus: heroEligibleStatus, matchMarketer: matchMarketer, suggestIdentity: suggestIdentity
  };
})(window);
