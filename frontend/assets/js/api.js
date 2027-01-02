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
    details: Object.create(null), lastDetail: Object.create(null), live: Object.create(null), detailInflight: Object.create(null), revision: 0, listeners: [], authLost: null, apiAvailable: false, publicResult: null, wantData: false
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
      if (options.signal) { if (options.signal.aborted) controller.abort(); else options.signal.addEventListener("abort", function () { try { controller.abort(); } catch (e) {} }, { once: true }); }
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
        if (options.signal && options.signal.aborted) throw new ApiError("ABORTED", 0, "Request cancelled");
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
        apiErr.retryAfterMs = Number(body && body.retryAfterMs) || (Number(response.headers.get("Retry-After")) || 0) * 1000;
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
    state.user = null; state.tasks = []; state.byId = Object.create(null); state.changes = []; state.details = Object.create(null); state.lastDetail = Object.create(null); state.live = Object.create(null); state.loaded = false;
    clearOptionsCache(); stopPolling();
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
      var before = state.user;
      state.user = { email: String(raw.email || ""), name: String(raw.name || raw.email || "Employee"), role: role, marketerKey: String(raw.marketerKey || ""), teamMemberKey: String(raw.teamMemberKey || ""), canWrite: Boolean(raw.canWrite), canCreateTask: Boolean(raw.canCreateTask), createReason: String(raw.createReason || "") };
      if (before && (before.email !== state.user.email || before.role !== state.user.role || before.canWrite !== state.user.canWrite)) clearOptionsCache();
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
      /* A snapshot collected before the last confirmed ClickUp read or save never brings the older values back. */
      var ahead = state.live[task.id];
      if (ahead) { if (ahead.updatedMs > task.updatedMs) task = withLiveFields(task, ahead); else delete state.live[task.id]; }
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
    state.loaded = true; state.revision += 1;
    if (first && state.user && state.user.canWrite) (window.requestIdleCallback || function (fn) { return setTimeout(fn, 300); })(function () { taskOptions().catch(function () {}); });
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
  function getTaskDetail(id, force) {
    var clean = U.cleanId(id);
    var key = clean + "@" + (state.version || "");
    if (state.details[key] && !force) return Promise.resolve(state.details[key]);
    if (state.detailInflight[clean]) return state.detailInflight[clean];
    var p = request("/private/task?id=" + encodeURIComponent(clean), { timeoutMs: 15000 }).then(function (body) {
      var task = prepareTask(body.task), ahead = state.live[clean];
      if (ahead && ahead.updatedMs > task.updatedMs) task = withLiveFields(task, ahead);
      state.details[key] = task; rememberDetail(task);
      return task;
    }).catch(function (err) { if (isAuthError(err) && err.code !== "FORBIDDEN") loseAuth(err); throw err; }).finally(function () { delete state.detailInflight[clean]; });
    state.detailInflight[clean] = p;
    return p;
  }
  function rememberDetail(task) {
    delete state.lastDetail[task.id]; state.lastDetail[task.id] = task;
    var ids = Object.keys(state.lastDetail); if (ids.length > 60) delete state.lastDetail[ids[0]];
  }
  /* What is already known about a task, for an immediate first paint. Memory only; the live read follows at once. */
  function peekDetail(id) {
    var clean = U.cleanId(id), d = state.lastDetail[clean], row = state.byId[clean];
    return d && row && row !== d && row.updatedMs > d.updatedMs ? Object.assign({}, d, row) : d || null;
  }

  /* ---------------- 2.6.7 live ClickUp values ---------------- */
  /* ClickUp fields from the newer copy; website checks and image state from the copy that describes the same address. */
  function withLiveFields(base, liveTask) {
    var out = Object.assign({}, base, liveTask, { markets: {} });
    ["MY", "SG"].forEach(function (m) {
      var a = base.markets && base.markets[m], b = liveTask.markets && liveTask.markets[m];
      out.markets[m] = a && b && (a.url || "") === (b.url || "") ? a : b || a;
    });
    return prepareTask(out);
  }
  function listPrint(x) {
    return JSON.stringify([x.name, x.status, x.status_color, x.priority, x.marketers, x.unmapped_assignees, x.website_assignees, x.sku, x.niche, x.state_status, x.due_date, x.html_order_form, x.pixel_order_form, x.total_variants,
      x.markets.MY.url, x.markets.SG.url, x.markets.MY.health_state, x.markets.SG.health_state,
      x.markets.MY.hero && x.markets.MY.hero.state, x.markets.SG.hero && x.markets.SG.hero.state,
      x.markets.MY.hero && x.markets.MY.hero.hero_url, x.markets.SG.hero && x.markets.SG.hero.hero_url]);
  }
  /* Takes a task that ClickUp just returned. An answer older than what is already shown is refused (null). */
  function applyLiveTask(task) {
    if (!task || !task.id) return null;
    var id = U.cleanId(task.id), next = prepareTask(JSON.parse(JSON.stringify(task))), row = state.byId[id] || null, had = state.live[id] || state.lastDetail[id] || row;
    if ((state.live[id] && state.live[id].updatedMs > next.updatedMs) || (row && row.updatedMs > next.updatedMs)) return null;
    if (had) ["MY", "SG"].forEach(function (m) {
      var a = had.markets && had.markets[m], b = next.markets[m];
      if (a && b && a.url === b.url && a.hero && a.hero.admin && b.hero && !b.hero.admin) b.hero.admin = a.hero.admin;
    });
    ["can_manage_hero", "can_edit_task"].forEach(function (k) { var d = state.lastDetail[id]; if (next[k] === undefined && d && d[k] !== undefined) next[k] = d[k]; });
    next._print = fingerprint(next);
    delete state.live[id]; state.live[id] = next;
    var ids = Object.keys(state.live); if (ids.length > 80) delete state.live[ids[0]];
    state.details[id + "@" + (state.version || "")] = next; rememberDetail(next);
    if (!state.loaded) return next;
    var at = row ? state.tasks.indexOf(row) : -1;
    if (at >= 0) state.tasks[at] = next; else state.tasks.unshift(next);
    state.byId[id] = next; state.revision += 1;
    // The field that was edited reports first; lists, counts and dashboards follow in the next turn.
    if (!row || listPrint(row) !== listPrint(next)) setTimeout(function () { emit({ type: "data", live: true, changed: [id], added: row ? [] : [id], removed: [] }); }, 0);
    return next;
  }
  /* One targeted reader for one open task: immediate first read, then every liveTaskMs while the page is visible. Never more
     than one request at a time; waits longer after failures and as long as the server asks for. */
  function watchTask(id, cb) {
    var clean = U.cleanId(id), every = Math.min(60000, Math.max(1000, Number(CFG.liveTaskMs) || 15000));
    var stopped = false, timer = null, ctrl = null, failures = 0, lastOk = 0, again = 0, after = 0;
    function tell(evt) { if (!stopped) { try { cb(evt); } catch (e) { if (window.console) console.error(e); } } }
    function plan(ms) { clearTimeout(timer); timer = null; if (!stopped && document.visibilityState === "visible") timer = setTimeout(read, ms); }
    function read() {
      clearTimeout(timer); timer = null;
      if (stopped || state.authLost || document.visibilityState !== "visible") return;
      if (ctrl) { again = 1; return; }
      var mine = ctrl = new AbortController();
      request("/private/task/live?id=" + encodeURIComponent(clean) + (after ? "&after=" + after : ""), { noRetry: true, timeoutMs: 12000, signal: mine.signal }).then(function (body) {
        if (stopped || ctrl !== mine) return;
        ctrl = null; failures = 0;
        if (body.revision >= after) after = 0;
        lastOk = Date.parse(body.readAt) || Date.now();
        tell({ type: "task", task: body.task, lastOk: lastOk });
        if (again) { again = 0; plan(50); } else plan(every);
      }).catch(function (err) {
        if (stopped || ctrl !== mine) return;
        ctrl = null; again = 0;
        if (err.code === "ABORTED") return;
        if (err.status === 401) { stop(); loseAuth(err); return; }
        if (err.status === 404 || err.status === 403) { tell({ type: "gone", lastOk: lastOk, error: err }); failures = Math.max(failures, 2); }
        else tell({ type: "retry", lastOk: lastOk, error: err });
        failures += 1;
        plan(Math.max(err.retryAfterMs || 0, Math.min(120000, every * Math.pow(2, failures - 1))));
      });
    }
    function halt() { clearTimeout(timer); timer = null; if (ctrl) { var c = ctrl; ctrl = null; try { c.abort(); } catch (e) {} } }
    function onVisibility() { if (document.visibilityState === "visible") { failures = 0; read(); } else { halt(); tell({ type: "paused", lastOk: lastOk }); } }
    function onFocus() { if (!ctrl && Date.now() - lastOk > 3000) read(); }
    function stop() {
      if (stopped) return;
      stopped = true; halt();
      document.removeEventListener("visibilitychange", onVisibility); window.removeEventListener("focus", onFocus); window.removeEventListener("online", onFocus);
    }
    document.addEventListener("visibilitychange", onVisibility); window.addEventListener("focus", onFocus); window.addEventListener("online", onFocus);
    read();
    return { stop: stop, kick: function (afterMs) { if (afterMs) after = Math.max(after, afterMs); read(); } };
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
    recoverHero: function (taskId, market) { return adminCall("/private/hero/recover-one", { method: "POST", timeoutMs: 20000, body: { taskId: U.cleanId(taskId), market: U.cleanMarket(market) } }); },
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

  /* Field metadata and choices change with the ClickUp schema or the signed-in person, not with an ordinary save. One answer
     serves every task; only a task in a list the answer does not cover asks for its own statuses. */
  var optsCache = Object.create(null), OPTS_TTL_MS = 10 * 60000;
  function clearOptionsCache() { optsCache = Object.create(null); }
  function writeState(taskId) { return adminCall(U.buildUrl("/private/task/options", Object.assign({ diagnose: 1 }, taskId ? { taskId: taskId } : {})), { timeoutMs: 20000 }).then(function (r) { return r.state; }); }
  function optionsFor(o, taskId) {
    var id = taskId ? U.cleanId(taskId) : "", tk = id ? state.byId[id] || state.lastDetail[id] : null;
    if (!o || !id || !o.listId) return o || null;
    if (!tk || tk.home_list === undefined) return null;
    if (!tk.home_list || tk.home_list === o.listId) return o;
    var own = o.statusesByList && o.statusesByList[tk.home_list];
    return own ? Object.assign({}, o, { statuses: own }) : null;
  }
  /* The choices that are already here, without waiting. Null when they still have to be requested. */
  function cachedOptions(taskId) {
    var id = taskId ? U.cleanId(taskId) : "__list__", own = optsCache[id], all = optsCache.__list__;
    return (own && own.value) || (all && all.value ? optionsFor(all.value, taskId) : null);
  }
  function taskOptions(refresh, taskId) {
    if (taskId && !refresh) {
      var ready = cachedOptions(taskId), age = optsCache.__list__;
      if (ready && age && Date.now() - age.at < OPTS_TTL_MS) return Promise.resolve(ready);
      var row = state.byId[U.cleanId(taskId)];
      if (row && row.home_list !== undefined) return loadOptions(false, "").then(function (o) { return optionsFor(o, taskId) || loadOptions(false, taskId); });
    }
    return loadOptions(refresh, taskId);
  }
  function loadOptions(refresh, taskId) {
    var key = String(taskId ? U.cleanId(taskId) : "__list__");
    var hit = optsCache[key];
    if (!refresh && hit && Date.now() - hit.at < OPTS_TTL_MS) return hit.p;
    var p = adminCall(U.buildUrl("/private/task/options", Object.assign({}, refresh ? { refresh: 1 } : {}, taskId ? { taskId: taskId } : {})), { timeoutMs: 20000 });
    var slot = optsCache[key] = { at: Date.now(), p: p, value: hit && !refresh ? hit.value : null };
    p.then(function (o) { slot.value = o; }, function () {});
    p.catch(function () { if (optsCache[key] && optsCache[key].p === p) delete optsCache[key]; });
    return p;
  }
  function taskActivity(taskId) { return request("/private/activity" + (taskId ? "?taskId=" + encodeURIComponent(U.cleanId(taskId)) : ""), { timeoutMs: 15000 }); }
  function taskComments(taskId) { return request("/private/task/comments?id=" + encodeURIComponent(U.cleanId(taskId)), { timeoutMs: 15000 }); }
  function addTaskComment(taskId, text) { return adminCall("/private/task/comments", { method: "POST", timeoutMs: 20000, body: { taskId: U.cleanId(taskId), text: String(text || "") } }); }
  function createTask(payload) { clearOptionsCache(); return adminCall("/private/task/create", { method: "POST", timeoutMs: 45000, body: payload }); }
  function resolveCreate(payload) { clearOptionsCache(); return adminCall("/private/task/create/resolve", { method: "POST", timeoutMs: 45000, body: payload }); }
  function updateTask(payload) { return adminCall("/private/task/update", { method: "POST", timeoutMs: 45000, body: payload }).catch(function (err) { if (/^(WRITE_|FIELD_|TASK_OWNERSHIP|INVALID_)/.test(err.code || "")) clearOptionsCache(); throw err; }); }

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
      applyLiveTask(task);
    },
    applyLiveTask: applyLiveTask, watchTask: watchTask, peekDetail: peekDetail, cachedOptions: cachedOptions, getRevision: function () { return state.revision; },
    getTaskDetail: getTaskDetail, taskOptions: taskOptions, writeState: writeState, taskActivity: taskActivity, taskComments: taskComments, addTaskComment: addTaskComment, clearOptionsCache: clearOptionsCache, createTask: createTask, resolveCreate: resolveCreate, updateTask: updateTask, admin: admin, getPublicCatalogue: getPublicCatalogue, getCustomerView: getCustomerView, isAuthError: isAuthError,
    isAuthenticated: function () { return Boolean(state.user); }
  };
})(window);
