/* PLNT FlipHub 2.2 — session, shared snapshot store (memory only), version polling, task details and admin services.
   No ClickUp records, tokens or roles are ever written to localStorage/sessionStorage. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var CFG = window.FLIPHUB_CONFIG || {};
  var U = FH.util;

  function ApiError(code, status, message) {
    this.name = "ApiError";
    this.code = code || "UPSTREAM";
    this.status = status || 0;
    this.message = message || this.code;
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  var state = {
    user: null, sessionPromise: null, health: null,
    version: null, meta: null, statuses: [], tasks: [], byId: Object.create(null), changes: [], teamAliases: Object.create(null), loaded: false,
    connection: "idle", lastPollAt: 0, lastPollOk: 0, pollTimer: null, loading: null, initAttempts: 0,
    details: Object.create(null), listeners: [], authLost: null, apiAvailable: false, publicResult: null, wantData: false
  };

  function apiBase() { return String(CFG.apiBase || "/api/fh").replace(/\/+$/, ""); }
  function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

  async function request(path, options) {
    options = options || {};
    var method = options.method || "GET";
    var attempts = method === "GET" && !options.noRetry ? 2 : 1;
    var timeoutMs = options.timeoutMs || CFG.requestTimeoutMs || 15000;
    var lastError = null;
    for (var attempt = 0; attempt < attempts; attempt += 1) {
      var controller = new AbortController();
      var timedOut = false;
      var timer = setTimeout(function () { timedOut = true; try { controller.abort(); } catch (e) {} }, timeoutMs);
      var response, body = null;
      try {
        response = await fetch(apiBase() + path, {
          method: method, credentials: "include", cache: "no-store", redirect: options.redirect || "manual",
          headers: Object.assign({ Accept: "application/json" }, options.body ? { "Content-Type": "application/json" } : {}),
          body: options.body ? JSON.stringify(options.body) : undefined, signal: controller.signal
        });
        if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) throw new ApiError("UNAUTHORIZED", 401, "Cloudflare Access sign-in required");
        var text = await response.text();
        try { body = text ? JSON.parse(text) : null; } catch (e) { body = null; }
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof ApiError) throw err;
        lastError = new ApiError(timedOut ? "TIMEOUT" : "NETWORK", 0, timedOut ? "Request timed out" : "Network error");
        if (attempt < attempts - 1) { await sleep(500); continue; }
        throw lastError;
      }
      clearTimeout(timer);
      if (response.status === 429 && attempt < attempts - 1 && !options.noRetry) { await sleep(1500); continue; }
      if (response.status >= 500 && response.status !== 503 && attempt < attempts - 1) { await sleep(600); continue; }
      if (!response.ok) {
        var code = body && body.code ? String(body.code) : response.status === 401 ? "UNAUTHORIZED" : response.status === 403 ? "FORBIDDEN" : response.status === 404 ? "NOT_FOUND" : "UPSTREAM";
        var apiErr = new ApiError(code, response.status, body && body.error ? String(body.error).slice(0, 240) : "Request failed");
        apiErr.body = body;
        throw apiErr;
      }
      if (!body || typeof body !== "object") throw new ApiError("INVALID_RESPONSE", response.status, "Unexpected response format");
      return body;
    }
    throw lastError || new ApiError("UPSTREAM", 0, "Request failed");
  }

  /* ---------------- events ---------------- */
  function emit(evt) {
    state.listeners.slice().forEach(function (fn) { try { fn(evt || { type: "state" }, getState()); } catch (e) { if (window.console) console.error(e); } });
  }
  function subscribe(fn) {
    if (typeof fn !== "function") return function () {};
    state.listeners.push(fn);
    return function () { var i = state.listeners.indexOf(fn); if (i >= 0) state.listeners.splice(i, 1); };
  }
  function isAuthError(err) { return err && (err.code === "UNAUTHORIZED" || err.code === "FORBIDDEN" || err.code === "ROLE_MAPPING_REQUIRED" || err.code === "ROLES_NOT_CONFIGURED" || err.status === 401 || err.status === 403); }
  function loseAuth(err) {
    if (state.authLost) return;
    state.authLost = err;
    state.user = null; state.tasks = []; state.byId = Object.create(null); state.changes = []; state.details = Object.create(null); state.loaded = false;
    stopPolling();
    emit({ type: "auth-lost", error: err });
  }

  /* ---------------- session ---------------- */
  function normalizeRole(role) { var v = String(role || "").trim().toLowerCase(); return v === "website" ? "website_team" : v; }
  async function getSession(force) {
    if (state.user && !force) return state.user;
    if (state.sessionPromise && !force) return state.sessionPromise;
    state.sessionPromise = (async function () {
      var body = await request("/private/session", { noRetry: true, timeoutMs: CFG.authTimeoutMs || 6000 });
      var raw = body && body.user ? body.user : null;
      var role = normalizeRole(raw && raw.role);
      if (!raw || ["admin", "marketer", "website_team"].indexOf(role) < 0) throw new ApiError("ROLES_NOT_CONFIGURED", 403, "Employee role is not configured");
      state.user = { email: String(raw.email || ""), name: String(raw.name || raw.email || "Employee"), role: role, marketerKey: String(raw.marketerKey || ""), teamMemberKey: String(raw.teamMemberKey || ""), canWrite: Boolean(raw.canWrite), canCreateTask: Boolean(raw.canCreateTask), createReason: String(raw.createReason || "") };
      state.apiAvailable = true;
      return state.user;
    })();
    try { return await state.sessionPromise; } finally { state.sessionPromise = null; }
  }
  async function getHealth() {
    try { state.health = await request("/health", { noRetry: true, timeoutMs: 5000 }); state.apiAvailable = true; }
    catch (err) { state.apiAvailable = false; throw err; }
    return state.health;
  }

  /* ---------------- snapshot store ---------------- */
  function marketOf(task, market) {
    var m = task.markets && task.markets[market] ? task.markets[market] : { url: null, verify: { status: "missing" }, hero: { state: "not_applicable" } };
    m.available = Boolean(m.url);
    m.secureUrl = m.verify && m.verify.https_url ? m.verify.https_url : "";
    // The server decides which domains are approved (domain management, no redeploy); the static list is a fallback.
    m.embeddable = Boolean(m.secureUrl && /^https:\/\//i.test(m.secureUrl) && (m.domain_state ? m.domain_state === "approved" : U.isEmbeddableUrl(m.secureUrl)));
    m.embedPolicy = m.verify && m.verify.embed ? m.verify.embed : "unconfirmed";
    if (!m.embeddable) m.secureUrl = "";
    m.domain = m.domain || (m.url ? U.hostOf(m.url) : "");
    return m;
  }
  function prepareTask(raw) {
    if (!raw || !raw.id) return null;
    raw.markets = raw.markets || {};
    raw.markets.MY = marketOf(raw, "MY");
    raw.markets.SG = marketOf(raw, "SG");
    raw.statusKey = String(raw.status || "").toUpperCase();
    raw.updatedMs = raw.date_updated ? Date.parse(raw.date_updated) || 0 : 0;
    var E = FH.eligibility;
    var webTerms = (raw.website_assignees || []).map(function (u) {
      var res = E && E.resolveWebsitePerson ? E.resolveWebsitePerson(u, state.teamAliases) : null;
      var formatted = FH.people ? FH.people.resolve(u, u && u.id, state.teamAliases) : null;
      return [u.id, u.name, u.username, res && res.name, formatted && formatted.name, formatted && formatted.fullName].filter(Boolean).join(" ");
    }).join(" ");
    var otherTerms = (raw.unmapped_assignees || []).map(function (u) {
      var c = E && E.canonicalTeamName ? E.canonicalTeamName(u.name) : null;
      var formatted = FH.people ? FH.people.resolve(u, u && u.id, state.teamAliases) : null;
      return [u.id, u.name, u.username, c, formatted && formatted.name, formatted && formatted.fullName].filter(Boolean).join(" ");
    }).join(" ");
    var marketerTerms = (raw.marketers || []).map(function (m) { var fn = FH.people ? FH.people.formatName(m.name) : m.name; return [m.id, m.name, fn].filter(Boolean).join(" "); }).join(" ");
    raw._search = [raw.name, raw.id, raw.sku, raw.markets.MY.url, raw.markets.SG.url, marketerTerms, webTerms, otherTerms, raw.niche].join(" ").toLowerCase();
    return raw;
  }
  function fingerprint(task) {
    var copy = {};
    Object.keys(task).forEach(function (k) { if (k.charAt(0) !== "_" && k !== "markets") copy[k] = task[k]; });
    copy.m = [task.markets.MY.url, task.markets.MY.verify, task.markets.MY.hero, task.markets.SG.url, task.markets.SG.verify, task.markets.SG.hero];
    return JSON.stringify(copy);
  }
  function applyView(view, meta) {
    var previous = state.byId, prints = Object.create(null);
    Object.keys(previous).forEach(function (id) { prints[id] = previous[id]._print; });
    var next = [], byId = Object.create(null), changed = [], added = [];
    (view.tasks || []).forEach(function (raw) {
      var task = prepareTask(raw);
      if (!task) return;
      task._print = fingerprint(task);
      if (!prints[task.id]) added.push(task.id);
      else if (prints[task.id] !== task._print) changed.push(task.id);
      byId[task.id] = task; next.push(task);
    });
    var removed = Object.keys(previous).filter(function (id) { return !byId[id]; });
    var first = !state.loaded;
    state.teamAliases = view.teamAliases && typeof view.teamAliases === "object" ? view.teamAliases : Object.create(null);
    if (view.teamAliases) next.forEach(function (t) { prepareTask(t); });
    state.tasks = next; state.byId = byId; state.statuses = Array.isArray(view.statuses) ? view.statuses : [];
    state.changes = Array.isArray(view.changes) ? view.changes : [];
    state.version = view.version || (meta && meta.version) || null;
    state.meta = meta || state.meta;
    state.loaded = true;
    changed.concat(removed).forEach(function (id) { Object.keys(state.details).forEach(function (k) { if (k.indexOf(id + "@") === 0) delete state.details[k]; }); });
    emit({ type: "data", first: first, changed: changed, added: added, removed: removed });
  }
  function setConnection(value) { if (state.connection !== value) { state.connection = value; emit({ type: "connection" }); } }
  async function loadSnapshot(force) {
    if (state.loading && !force) return state.loading;
    state.loading = (async function () {
      setConnection(state.loaded ? "updating" : "loading");
      try {
        await getSession();
        var body = await request("/private/snapshot" + (state.version && !force ? "?since=" + encodeURIComponent(state.version) : ""), { timeoutMs: 30000 });
        state.lastPollOk = Date.now();
        state.initAttempts = 0;
        if (body.unchanged) { state.meta = body.meta; setConnection("ok"); emit({ type: "meta" }); return state.tasks; }
        applyView(body.view || {}, body.meta);
        setConnection("ok");
        return state.tasks;
      } catch (err) {
        if (isAuthError(err)) { loseAuth(err); throw err; }
        if (err.code === "SNAPSHOT_INITIALIZING") {
          state.initAttempts += 1;
          setConnection("initializing");
          emit({ type: "initializing", attempts: state.initAttempts });
          var wait = Math.min(15000, 4000 + state.initAttempts * 1000);
          setTimeout(function () { loadSnapshot(true).catch(function () {}); }, wait);
          throw err;
        }
        setConnection(state.loaded ? "interrupted" : "error");
        emit({ type: "error", error: err });
        throw err;
      } finally { state.loading = null; }
    })();
    return state.loading;
  }
  async function checkVersion() {
    if (state.authLost) return;
    state.lastPollAt = Date.now();
    try {
      var body = await request("/private/snapshot/version", { noRetry: true, timeoutMs: 10000 });
      state.lastPollOk = Date.now();
      state.meta = body.meta;
      if (state.wantData && body.meta && body.meta.version && body.meta.version !== state.version) await loadSnapshot(false);
      else { setConnection(body.meta && body.meta.version ? "ok" : "initializing"); emit({ type: "meta" }); }
    } catch (err) {
      if (isAuthError(err)) { loseAuth(err); return; }
      setConnection(state.loaded ? "interrupted" : "error");
      emit({ type: "meta" });
    }
  }
  function schedulePoll() {
    stopPolling();
    var interval = Math.max(20000, Number(CFG.versionPollMs) || 45000);
    state.pollTimer = setTimeout(function tickPoll() {
      if (document.visibilityState === "visible") checkVersion().finally(schedulePoll);
      else schedulePoll();
    }, interval);
  }
  function stopPolling() { if (state.pollTimer) { clearTimeout(state.pollTimer); state.pollTimer = null; } }
  function onVisible() {
    if (document.visibilityState !== "visible" || state.authLost || (!state.loaded && !state.pollTimer)) return;
    if (Date.now() - state.lastPollAt > 25000) checkVersion().finally(schedulePoll);
  }
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", onVisible);
  async function start() {
    state.wantData = true;
    await getSession();
    await loadSnapshot(false);
    schedulePoll();
    return state.tasks;
  }
  /* Indicator-only mode for pages that do not need the full list (task details, preview, settings). */
  async function watch() {
    if (!state.pollTimer) schedulePoll();
    return checkVersion();
  }

  /* ---------------- details and admin services ---------------- */
  async function getTaskDetail(id, force) {
    var clean = U.cleanId(id);
    var key = clean + "@" + (state.version || "");
    if (state.details[key] && !force) return state.details[key];
    try {
      var body = await request("/private/task?id=" + encodeURIComponent(clean), { timeoutMs: 15000 });
      var task = prepareTask(body.task);
      state.details[key] = task;
      return task;
    } catch (err) { if (isAuthError(err) && err.code !== "FORBIDDEN") loseAuth(err); throw err; }
  }
  function adminCall(path, options) { return request(path, Object.assign({ noRetry: true, timeoutMs: 20000 }, options || {})).catch(function (err) { if (err.status === 401) loseAuth(err); throw err; }); }
  var admin = {
    overview: function () { return adminCall("/private/admin/overview"); },
    heroCoverage: function () { return adminCall("/private/hero/coverage").then(function (r) { return r.coverage; }); },
    sync: function (mode) { return adminCall("/private/admin/sync", { method: "POST", body: { mode: mode || "incremental" } }); },
    retry: function (queue) { return adminCall("/private/admin/retry", { method: "POST", body: { queue: queue } }); },
    heroCandidates: function (taskId, market) { return adminCall("/private/hero/candidates?taskId=" + encodeURIComponent(taskId) + "&market=" + U.cleanMarket(market), { timeoutMs: 25000 }); },
    cacheHero: function (taskId, market, imageUrl) { return adminCall("/private/hero/cache", { method: "POST", timeoutMs: 30000, body: { taskId: U.cleanId(taskId), market: U.cleanMarket(market), imageUrl: imageUrl } }); },
    verifyNow: function (taskId, market) { return adminCall("/private/verify-https?id=" + encodeURIComponent(taskId) + "&market=" + U.cleanMarket(market) + "&refresh=1", { timeoutMs: 25000 }); },
    marketerMap: function () { return adminCall("/private/marketer-map"); },
    saveMarketerMap: function (mapping) { return adminCall("/private/marketer-map", { method: "PUT", body: { mapping: mapping } }); },
    assetLibrary: function () { return adminCall("/private/assets"); },
    domains: function () { return adminCall("/private/domains"); },
    setDomain: function (domain, state, note) { return adminCall("/private/domains", { method: "POST", body: { domain: String(domain || ""), state: state, note: note || "" } }); },
    people: function () { return adminCall("/private/people"); },
    setPerson: function (id, alias, group) { return adminCall("/private/people", { method: "PUT", body: { id: String(id || ""), alias: alias || "", group: group || "" } }); },
    notifications: function () { return adminCall("/private/notifications"); },
    markRead: function (id) { return adminCall("/private/notifications", { method: "POST", body: id ? { id: id } : { all: true } }); },
    retryOne: function (queue, taskId, market) { return adminCall("/private/admin/retry", { method: "POST", body: { queue: queue, taskId: U.cleanId(taskId), market: U.cleanMarket(market) } }); },
    confirmHero: function (taskId, market) { return adminCall("/private/hero/confirm", { method: "POST", timeoutMs: 20000, body: { taskId: U.cleanId(taskId), market: U.cleanMarket(market) } }); },
    restoreHero: function (taskId, market) { return adminCall("/private/hero/restore", { method: "POST", timeoutMs: 20000, body: { taskId: U.cleanId(taskId), market: U.cleanMarket(market) } }); },
    clearHeroOverride: function (taskId, market) { return adminCall("/private/hero/clear-override", { method: "POST", timeoutMs: 20000, body: { taskId: U.cleanId(taskId), market: U.cleanMarket(market) } }); },
    bulkRecoverHeroes: function (mode, limit, opts) { return adminCall("/private/hero/recover", { method: "POST", timeoutMs: 25000, body: Object.assign({ mode: mode || "missing_and_failed", limit: limit || 30 }, opts || {}) }); },
    retryHeroOne: function (taskId, market) { return adminCall("/private/hero/retry-one", { method: "POST", timeoutMs: 20000, body: { taskId: U.cleanId(taskId), market: U.cleanMarket(market) } }); },
    uploadHero: function (taskId, market, file) {
      var fd = new FormData(); fd.append("taskId", U.cleanId(taskId)); fd.append("market", U.cleanMarket(market)); fd.append("file", file);
      return fetch(apiBase() + "/private/hero/upload", { method: "POST", body: fd, credentials: "include", cache: "no-store", redirect: "manual" }).then(function (r) {
        return r.text().then(function (txt) { var b = null; try { b = txt ? JSON.parse(txt) : null; } catch (e) {} if (!r.ok) throw new ApiError((b && b.code) || "UPLOAD_FAILED", r.status, (b && b.error) || "Upload failed"); return b; });
      });
    }
  };
  function getCustomerView() { return request("/private/customer-view", { timeoutMs: 20000 }); }

  async function getPublicCatalogue() {
    var body = await request("/public/catalogue", { timeoutMs: 15000 });
    state.publicResult = {
      configured: body.configured !== false, approved: body.publicationApproved === true,
      products: (Array.isArray(body.products) ? body.products : []).map(function (p) {
        var task = { id: U.cleanId(p.id), name: String(p.name || ""), status: "RUNNING", statusKey: "RUNNING", niche: p.niche || "", markets: {}, assets: p.assets || {} };
        ["MY", "SG"].forEach(function (m) {
          var url = p.markets && p.markets[m] && U.isEmbeddableUrl(p.markets[m].url) ? p.markets[m].url : "";
          var asset = task.assets[m];
          task.markets[m] = { url: url || null, available: Boolean(url), secureUrl: url || "", embeddable: Boolean(url), embedPolicy: "allowed", domain: url ? U.hostOf(url) : "", verify: { status: url ? "verified" : "missing", https_url: url || null }, hero: asset ? { state: "available", hero_url: asset.heroUrl, thumb_url: asset.thumbnailUrl, thumb_kind: asset.thumbnailKind } : { state: "pending" } };
        });
        return task;
      }).filter(function (p) { return p.id; })
    };
    return state.publicResult;
  }

  var optsCache = Object.create(null), OPTS_TTL_MS = 60000;
  function clearOptionsCache() { optsCache = Object.create(null); }
  function writeState(taskId) { return adminCall(U.buildUrl("/private/task/options", Object.assign({ diagnose: 1 }, taskId ? { taskId: taskId } : {})), { timeoutMs: 20000 }).then(function (r) { return r.state; }); }
  function taskOptions(refresh, taskId) {
    var key = String(taskId ? U.cleanId(taskId) : "__list__");
    var hit = optsCache[key];
    if (!refresh && hit && Date.now() - hit.at < OPTS_TTL_MS) return hit.p;
    var p = adminCall(U.buildUrl("/private/task/options", Object.assign({}, refresh ? { refresh: 1 } : {}, taskId ? { taskId: taskId } : {})), { timeoutMs: 20000 });
    optsCache[key] = { at: Date.now(), p: p };
    p.catch(function () { if (optsCache[key] && optsCache[key].p === p) delete optsCache[key]; });
    return p;
  }
  function taskActivity(taskId) { return request("/private/activity" + (taskId ? "?taskId=" + encodeURIComponent(U.cleanId(taskId)) : ""), { timeoutMs: 15000 }); }
  function taskComments(taskId) { return request("/private/task/comments?id=" + encodeURIComponent(U.cleanId(taskId)), { timeoutMs: 15000 }); }
  function addTaskComment(taskId, text) { return adminCall("/private/task/comments", { method: "POST", timeoutMs: 20000, body: { taskId: U.cleanId(taskId), text: String(text || "") } }); }
  function createTask(payload) { clearOptionsCache(); return adminCall("/private/task/create", { method: "POST", timeoutMs: 45000, body: payload }); }
  function resolveCreate(payload) { clearOptionsCache(); return adminCall("/private/task/create/resolve", { method: "POST", timeoutMs: 45000, body: payload }); }
  function updateTask(payload) { return adminCall("/private/task/update", { method: "POST", timeoutMs: 45000, body: payload }).then(function (res) { clearOptionsCache(); return res; }); }

  function getState() {
    return {
      user: state.user, loaded: state.loaded, version: state.version, meta: state.meta, connection: state.connection,
      tasksCount: state.tasks.length, statuses: state.statuses, changes: state.changes, lastPollOk: state.lastPollOk,
      authLost: state.authLost, apiAvailable: state.apiAvailable
    };
  }

  FH.data = {
    ApiError: ApiError, request: request, subscribe: subscribe, getState: getState,
    getSession: getSession, getHealth: getHealth, start: start, watch: watch, loadSnapshot: loadSnapshot, checkVersion: checkVersion,
    stopPolling: stopPolling, getTasks: function () { return state.tasks; }, getTaskById: function (id) { return state.byId[U.cleanId(id)] || null; },
    getStatuses: function () { return state.statuses; }, getChanges: function () { return state.changes; }, getTeamAliases: function () { return state.teamAliases; }, setTeamAliases: function (a) { state.teamAliases = a || Object.create(null); },
    updateTaskDetailCache: function (task) {
      if (!task || !task.id) return;
      var id = U.cleanId(task.id), prepared = prepareTask(JSON.parse(JSON.stringify(task)));
      prepared._print = fingerprint(prepared);
      state.details[id + "@" + (state.version || "")] = prepared;
      if (state.byId[id]) { var old = state.byId[id]; state.byId[id] = prepared; var idx = state.tasks.indexOf(old); if (idx >= 0) state.tasks[idx] = prepared; }
    },
    getTaskDetail: getTaskDetail, taskOptions: taskOptions, writeState: writeState, taskActivity: taskActivity, taskComments: taskComments, addTaskComment: addTaskComment, clearOptionsCache: clearOptionsCache, createTask: createTask, resolveCreate: resolveCreate, updateTask: updateTask, admin: admin, getPublicCatalogue: getPublicCatalogue, getCustomerView: getCustomerView, isAuthError: isAuthError,
    isAuthenticated: function () { return Boolean(state.user); }
  };
})(window);
