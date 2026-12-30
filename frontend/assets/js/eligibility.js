/* PLNT FlipHub 2.3.1 — one website eligibility policy for every page.
   Websites, Website Links, Compare, Quick QA, Customer view and Asset Library all read these rules, so they cannot disagree.
   Three independent axes are kept apart:
     BUSINESS STATUS  — the original ClickUp status (name and colour are shown exactly as ClickUp defines them).
     WEBSITE HEALTH   — verified reachability, HTTPS and embedding policy (from the verification record).
     ASSET STATUS     — whether the original hero image is stored (from the hero record).
   Pure functions only (no DOM), so they are unit-tested in Node (tests/eligibility.test.mjs).
   Status lists are configurable through window.FLIPHUB_POLICY (any status name, normalised). */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});

  var POLICY = {
    archived: ["KILL", "KILLED", "ARCHIVED"],           // hidden by default; never compared, published or extracted
    unbuilt: ["REQUEST", "REQUESTED", "PLANNING", "IN PLANNING", "PENDING FORM", "PENDING_FORM", "TO DO", "TODO", "DRAFT"], // development-stage records
    running: ["RUNNING"],
    ready: ["READY"],
    paused: ["PAUSE", "PAUSED"],                         // internal only, lower extraction priority
    compare: ["RUNNING", "READY"],                       // statuses allowed in Compare
    heroEligible: ["RUNNING", "READY", "PAUSE", "COMPLETE"]
  };
  var override = window.FLIPHUB_POLICY || {};
  Object.keys(override).forEach(function (k) { if (POLICY[k] && Array.isArray(override[k])) POLICY[k] = override[k].map(normKey); });

  /* Normalise a ClickUp status for comparison: trims, collapses separators and whitespace, upper-cases. */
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

  /* Returns: archived | unbuilt | running | ready | paused | other. Unknown or newly added ClickUp statuses are "other"
     (treated as built and visible, but never compared unless listed in POLICY.compare). */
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

  /* A market can be previewed only when its verified URL is embeddable and the embedding policy is not restricted. */
  function marketPreviewable(task, m) {
    var mk = task.markets && task.markets[m];
    if (!mk || !mk.available || !mk.secureUrl) return false;
    if (mk.embeddable !== true || mk.embedPolicy === "restricted") return false;
    if (mk.verify && mk.verify.status && mk.verify.status !== "verified") return false;
    return classify(task.status) !== "archived";
  }
  /* Preferred market first; fall back to the other market; null when neither is previewable. */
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

  /* Websites and Website Links default view: built, active records that have at least one link. */
  function isBuiltWebsite(task) { return isBuilt(task) && hasAnyLink(task); }
  /* Best available hero for a product: the requested market first, then the other market (never another product).
     Returns the market to display and whether it is a fallback the catalogue must label as such. */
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
  /* Quick QA picker: every built website with a link, including KILL only when opened directly by id. */
  function qaEligible(task) { return isBuilt(task) && hasAnyLink(task); }
  /* Compare: status in POLICY.compare, both markets present, both verified and embeddable, distinct URLs. */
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
  /* Hero extraction: eligible statuses only (REQUEST, PLANNING and KILL never enter the queue). */
  function heroEligibleStatus(status) { return inList(POLICY.heroEligible, status); }

  function editDistance(a, b) {
    var m = a.length, n = b.length, d = [], i, j;
    for (i = 0; i <= m; i += 1) d[i] = [i];
    for (j = 0; j <= n; j += 1) d[0][j] = j;
    for (i = 1; i <= m; i += 1) for (j = 1; j <= n; j += 1) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[m][n];
  }
  /* Suggests a known name for a discovered ClickUp user ("Adam Iskandar" → "Iskandar", "ARISHA ZULFAH …" → "Arisya").
     A suggestion only: the administrator confirms it; different people are never merged automatically. */
  function suggestIdentity(name, known) {
    var tokens = String(name || "").toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter(function (x) { return x.length >= 3; });
    for (var i = 0; i < (known || []).length; i += 1) {
      var k = String(known[i]).toLowerCase();
      for (var j = 0; j < tokens.length; j += 1) if (tokens[j] === k || (k.length >= 5 && tokens[j].length >= 5 && editDistance(tokens[j], k) <= 1)) return known[i];
    }
    return null;
  }
  FH.eligibility = {
    POLICY: POLICY, normKey: normKey, classify: classify, isBuilt: isBuilt, marketAvailable: marketAvailable,
    hasAnyLink: hasAnyLink, marketPreviewable: marketPreviewable, previewMarket: previewMarket,
    normalizeUrl: normalizeUrl, isBuiltWebsite: isBuiltWebsite, qaEligible: qaEligible, bestHeroMarket: bestHeroMarket,
    compareEligibility: compareEligibility, heroEligibleStatus: heroEligibleStatus, matchMarketer: matchMarketer, suggestIdentity: suggestIdentity
  };
})(window);
