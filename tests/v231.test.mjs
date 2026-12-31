// PLNT FlipHub 2.3.1 regression tests (node --test). Pure logic is executed from the REAL source files:
//  - frontend/assets/js/eligibility.js (the shared policy)
//  - the matches() function extracted verbatim from frontend/assets/js/dashboard.js
//  - static guards for the delegated-click selectors and the worker HTTPS shortcut.
// These are unit-level checks. They do not replace a browser run against production (see TESTING_CHECKLIST.md).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const JS = new URL("../frontend/assets/js/", import.meta.url);
const read = (rel, base = JS) => fs.readFileSync(new URL(rel, base), "utf8");

function loadEligibility() {
  const ctx = { window: {}, URL };
  vm.createContext(ctx);
  vm.runInContext(read("eligibility.js"), ctx);
  return ctx.window.FH.eligibility;
}
function loadMatches() {
  const src = read("dashboard.js");
  const start = src.indexOf("  /* 2.3.1: scope");
  const end = src.indexOf("  function sortTasks(");
  assert.ok(start > 0 && end > start, "matches() source located in dashboard.js");
  const ctx = {
    URL, FH: { eligibility: loadEligibility() },
    U: { statusKey: (s) => String(s || "").trim().toUpperCase() },
    M: {
      isMine: (task, user) => (task.marketers || []).some((m) => m.key === user.key),
      // Mirrors the real helper in dashboard.js so availability filters can be exercised here.
      links: (task) => (task.markets.MY.available ? 1 : 0) + (task.markets.SG.available ? 1 : 0)
    }
  };
  vm.createContext(ctx);
  vm.runInContext(src.slice(start, end), ctx);
  return ctx.matches;
}

/* fixture: markets = [MYavailable, MYverified, SGavailable, SGverified] */
function task(id, name, status, markets, marketers = [], extra = {}) {
  const mk = (code, avail, verified) => {
    const url = avail ? `https://kedaisini.com/${id}/${code.toLowerCase()}` : null;
    return {
      available: avail, url, secureUrl: avail && verified ? url : "", embeddable: Boolean(avail && verified),
      embedPolicy: "unconfirmed", domain: avail ? "kedaisini.com" : "",
      verify: { status: avail ? (verified ? "verified" : "pending") : "missing" }, hero: { state: "available" }
    };
  };
  return Object.assign({
    id, name, status, statusKey: status.trim().toUpperCase(), marketers, unmapped_assignees: [], website_assignees: [],
    markets: { MY: mk("MY", markets[0], markets[1]), SG: mk("SG", markets[2], markets[3]) }, _search: name.toLowerCase(), niche: ""
  }, extra);
}
const H = { key: "helmi", name: "Helmi" }, Q = { key: "qi", name: "Qi Saidi" }, Z = { key: "zul", name: "Zul Alif" }, A = { key: "akhmal", name: "Akhmal" };
const DATA = [
  task("A", "Alpha Running MY", "RUNNING", [true, true, false, false], [H]),
  task("B", "Beta Ready SG", "READY", [false, false, true, true], [Q]),
  task("C", "Gamma Killed", "KILL", [true, true, true, true], [H]),
  task("D", "Delta Request", "REQUEST", [true, false, false, false], [H]),
  task("E", "Epsilon Planning", "PLANNING", [false, false, false, false], [Z]),
  task("F", "Zeta Both Running", "RUNNING", [true, true, true, true], [Z]),
  task("G", "Eta Paused", "PAUSE", [true, true, false, false], [A]),
  task("H", "Theta Shared", "RUNNING", [true, true, true, true], [H, A]),
  task("I", "Iota Unassigned", "RUNNING", [true, true, false, false], []),
  task("J", "Kappa Waiting", "Waiting Review", [true, true, false, false], [Q])
];
const F = (o) => Object.assign({ q: "", marketer: "", status: "", market: "", assignee: "", niche: "", domain: "", availability: "", health: "", page: 1 }, o);
const ids = (list) => list.map((t) => t.id).sort().join(",");

test("policy: statuses are normalised (case, whitespace, separators) and unknown statuses stay visible", () => {
  const E = loadEligibility();
  assert.equal(E.classify(" running "), "running");
  assert.equal(E.classify("Kill"), "archived");
  assert.equal(E.classify("under_development"), "other");
  assert.equal(E.classify("request"), "unbuilt");
  assert.equal(E.classify("planning"), "unbuilt");
  assert.equal(E.classify("Waiting Review"), "other");
  assert.equal(E.isBuilt({ status: "KILL" }), false);
  assert.equal(E.isBuilt({ status: "PAUSE" }), true, "PAUSE stays visible internally");
});

test("Websites default (2.5.0): every relevant non-killed record, no MY/SG selection needed", () => {
  const m = loadMatches();
  // All Statuses now includes unfinished work (REQUEST / PLANNING / PENDING FORM); only KILL stays hidden.
  assert.equal(ids(DATA.filter((t) => m(t, F({}), null, "websites"))), "A,B,D,E,F,G,H,I,J");
  assert.ok(!DATA.filter((t) => m(t, F({}), null, "websites")).some((t) => t.id === "C"), "KILL is hidden by default");
  assert.equal(ids(DATA.filter((t) => m(t, F({ status: "KILL" }), null, "websites"))), "C", "selecting Kill reveals killed products");
  assert.equal(ids(DATA.filter((t) => m(t, F({ includeKilled: true }), null, "websites"))), "A,B,C,D,E,F,G,H,I,J", "Include killed reveals every record");
  // A real, non-synthetic filter still narrows correctly: only records that actually have a website URL.
  assert.equal(ids(DATA.filter((t) => m(t, F({ availability: "url" }), null, "websites"))), "A,B,D,F,G,H,I,J");
  assert.equal(ids(DATA.filter((t) => m(t, F({ availability: "missing" }), null, "websites"))), "E", "a record with no URL is reported, not hidden");
});

test("Marketer filter: All Markets returns every product of that marketer (multi-marketer tasks included)", () => {
  const m = loadMatches();
  // Marketer matching uses the verified stable identity, so nothing disappears when a display name differs.
  assert.equal(ids(DATA.filter((t) => m(t, F({ marketer: "helmi" }), null, "websites"))), "A,D,H");
  assert.equal(ids(DATA.filter((t) => m(t, F({ marketer: "akhmal" }), null, "websites"))), "G,H");
  assert.equal(ids(DATA.filter((t) => m(t, F({ marketer: "zul" }), null, "websites"))), "E,F");
  assert.equal(ids(DATA.filter((t) => m(t, F({ marketer: "qi" }), null, "websites"))), "B,J");
  // Combining the marketer filter with a real availability filter narrows correctly (E has no URL yet).
  assert.equal(ids(DATA.filter((t) => m(t, F({ marketer: "helmi", availability: "url" }), null, "websites"))), "A,D,H");
  assert.equal(ids(DATA.filter((t) => m(t, F({ marketer: "zul", availability: "url" }), null, "websites"))), "F");
});

test("Marketer filter with MY only / SG only narrows to products available in that market", () => {
  const m = loadMatches();
  assert.equal(ids(DATA.filter((t) => m(t, F({ marketer: "helmi", market: "MY" }), null, "websites"))), "A,D,H");
  assert.equal(ids(DATA.filter((t) => m(t, F({ marketer: "helmi", market: "SG" }), null, "websites"))), "H");
  assert.equal(ids(DATA.filter((t) => m(t, F({ marketer: "qi", market: "MY" }), null, "websites"))), "J");
  // Combining marketer + market + a real status still narrows correctly (no filter swallows the others).
  assert.equal(ids(DATA.filter((t) => m(t, F({ marketer: "helmi", market: "MY", status: "RUNNING" }), null, "websites"))), "A,H");
});

test("Unassigned and unmapped special filters work", () => {
  const m = loadMatches();
  assert.equal(ids(DATA.filter((t) => m(t, F({ marketer: "__none" }), null, "websites"))), "I");
});

test("Killed websites: hidden by default, revealed only by the explicit Archived view", () => {
  const m = loadMatches();
  assert.equal(ids(DATA.filter((t) => m(t, F({ status: "__archived" }), null, "websites"))), "C");
  assert.equal(ids(DATA.filter((t) => m(t, F({ status: "__archived", marketer: "helmi" }), null, "websites"))), "C");
  assert.equal(ids(DATA.filter((t) => m(t, F({ status: "__active" }), null, "websites"))), "A,B,F,G,H,I,J");
});

test("Under Development view shows only REQUEST/PLANNING; ClickUp Tasks scope still lists everything", () => {
  const m = loadMatches();
  assert.equal(ids(DATA.filter((t) => m(t, F({ status: "__dev" }), null, "websites"))), "D,E");
  assert.equal(ids(DATA.filter((t) => m(t, F({}), null, "tasks"))), "A,B,C,D,E,F,G,H,I,J");
});

test("Explicit ClickUp status keeps exact original name matching", () => {
  const m = loadMatches();
  assert.equal(ids(DATA.filter((t) => m(t, F({ status: "READY" }), null, "websites"))), "B");
  assert.equal(ids(DATA.filter((t) => m(t, F({ status: "Waiting Review" }), null, "websites"))), "J");
});

test("Compare: only RUNNING/READY with two distinct verified, embeddable markets", () => {
  const E = loadEligibility();
  const ok = (t) => E.compareEligibility(t);
  assert.equal(ok(DATA[5]).ok, true, "F: both verified, distinct");
  assert.equal(ok(DATA[0]).ok, false, "A: SG missing");
  assert.ok(ok(DATA[0]).reasons.includes("missing-SG"));
  assert.equal(ok(DATA[1]).ok, false, "B: MY missing");
  assert.ok(ok(DATA[1]).reasons.includes("missing-MY"));
  assert.ok(ok(DATA[2]).reasons.includes("status"), "KILL excluded");
  assert.ok(ok(DATA[3]).reasons.includes("status"), "REQUEST excluded");
  assert.ok(ok(DATA[4]).reasons.includes("status"), "PLANNING excluded");
  assert.ok(ok(DATA[6]).reasons.includes("status"), "PAUSE excluded from compare");
  assert.ok(ok(DATA[9]).reasons.includes("status"), "unknown status excluded from compare");
});

test("Compare: failed HTTPS, known embedding restriction and identical URLs are excluded", () => {
  const E = loadEligibility();
  const failed = task("X1", "Failed HTTPS", "RUNNING", [true, true, true, false]);
  assert.ok(E.compareEligibility(failed).reasons.includes("unavailable-SG"));
  const restricted = task("X2", "Blocked embed", "RUNNING", [true, true, true, true]);
  restricted.markets.SG.embedPolicy = "restricted";
  assert.ok(E.compareEligibility(restricted).reasons.includes("unavailable-SG"));
  const same = task("X3", "Same URL", "RUNNING", [true, true, true, true]);
  same.markets.SG.url = same.markets.MY.url; same.markets.SG.secureUrl = same.markets.MY.secureUrl;
  assert.ok(E.compareEligibility(same).reasons.includes("duplicate-url"));
  const sameNormalised = task("X4", "Same URL normalised", "RUNNING", [true, true, true, true]);
  sameNormalised.markets.SG.url = "https://WWW.kedaisini.com/X4/my/"; sameNormalised.markets.SG.secureUrl = sameNormalised.markets.SG.url;
  sameNormalised.markets.MY.url = "https://kedaisini.com/x4/my"; sameNormalised.markets.MY.secureUrl = sameNormalised.markets.MY.url;
  assert.ok(E.compareEligibility(sameNormalised).reasons.includes("duplicate-url"), "www, case and trailing slash are normalised");
});

test("Preview market: preferred market first, falls back to the working market, never an archived product", () => {
  const E = loadEligibility();
  assert.equal(E.previewMarket(DATA[0], "SG"), "MY", "SG unavailable -> MY");
  assert.equal(E.previewMarket(DATA[1], "MY"), "SG", "MY unavailable -> SG");
  assert.equal(E.previewMarket(DATA[5], "SG"), "SG");
  assert.equal(E.previewMarket(DATA[2], "MY"), null, "KILL is never previewed");
});

test("Hero extraction is limited to eligible statuses", () => {
  const E = loadEligibility();
  assert.equal(E.heroEligibleStatus("RUNNING"), true);
  assert.equal(E.heroEligibleStatus("READY"), true);
  assert.equal(E.heroEligibleStatus("KILL"), false);
  assert.equal(E.heroEligibleStatus("REQUEST"), false);
  assert.equal(E.heroEligibleStatus("PLANNING"), false);
});

test("Static guard: global market filter uses narrow selectors (row clicks cannot change it)", () => {
  const src = read("dashboard.js");
  assert.equal(/closest\("\[data-market\]"\)/.test(src), false, "no broad data-market click selector");
  assert.ok(src.includes('closest("[data-market-filter]")'));
  assert.ok(src.includes('closest("[data-row-market]")'));
});

test("Static guard: no unverified HTTPS shortcut remains in the Worker or the frontend fallback", () => {
  const worker = fs.readFileSync(new URL("../integration/worker.js", import.meta.url), "utf8");
  assert.equal(/status: "https_original", https_url: url/.test(worker), false, "https scheme is not proof of health");
  const api = read("api.js");
  assert.equal(/secureUrl: url, embeddable: Boolean\(url\)/.test(api), false, "fallback never marks unverified links embeddable");
});

test("Best hero market: preferred market first, other market as a labelled fallback, never another product's artwork", () => {
  const E = loadEligibility();
  const hero = (avail) => ({ state: avail ? "available" : "pending", hero_url: avail ? "/api/fh/private/assets/x/MY/hero" : null, thumb_url: avail ? "/api/fh/private/assets/x/MY/thumbnail" : null });
  const mk = (p) => ({ markets: { MY: { hero: hero(p[0]) }, SG: { hero: hero(p[1]) } } });
  const v = (...a) => E.bestHeroMarket(...a);
  let r = v(mk([true, true]), "MY"); assert.equal(r.m, "MY"); assert.equal(r.fallback, false);
  r = v(mk([false, true]), "MY"); assert.equal(r.m, "SG", "missing MY → SG fallback"); assert.equal(r.fallback, true);
  r = v(mk([true, false]), "SG"); assert.equal(r.m, "MY", "missing SG → MY fallback"); assert.equal(r.fallback, true);
  r = v(mk([false, false]), "MY"); assert.equal(r.m, "MY", "neither → requested market, placeholder"); assert.equal(r.fallback, false);
  r = v(mk([false, false]), "SG"); assert.equal(r.m, "SG"); assert.equal(r.fallback, false);
});
