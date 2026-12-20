/* PLNT FlipHub 2.1 — connected-only ClickUp data, session, sync, health and asset services. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var CFG = window.FLIPHUB_CONFIG || {};
  var U = FH.util;

  function newSyncState() {
    return {
      loading: false, initial: true, refreshing: false, currentPage: 0, pagesLoaded: 0, loaded: 0,
      websitesCount: 0, statusCounts: {}, failedPages: [], lastSynced: null, nextSyncAt: null,
      error: null, errorCode: null, partial: false, cancelled: false, stale: false, staleAt: null, startedAt: null
    };
  }
  var state = {
    mode: "checking", apiAvailable: false, accessProtected: false, health: null, user: null,
    tasks: [], tasksLoaded: false, statusDefinitions: [], definitionsSource: "",
    publicProducts: [], publicApproved: null, publicLoaded: false,
    sync: newSyncState(), observedChanges: [], listeners: [], controllers: [],
    activePromise: null, sessionPromise: null, healthPromise: null, metaPromise: null,
    httpsCache: Object.create(null), candidatesCache: Object.create(null), assetLibrary: null
  };

  function ApiError(code, status, message) {
    this.name = "ApiError";
    this.code = code || "UPSTREAM";
    this.status = status || 0;
    this.message = message || this.code;
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  function apiBase() { return String(CFG.apiBase || "/api/fh").replace(/\/+$/, ""); }
  function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
  function emit() {
    var snapshot = getState();
    state.listeners.slice().forEach(function (fn) { try { fn(snapshot); } catch (e) {} });
  }
  function subscribe(fn) {
    if (typeof fn !== "function") return function () {};
    state.listeners.push(fn);
    return function () { var i = state.listeners.indexOf(fn); if (i >= 0) state.listeners.splice(i, 1); };
  }
  function removeController(ctrl) { var i = state.controllers.indexOf(ctrl); if (i >= 0) state.controllers.splice(i, 1); }

  async function request(path, options) {
    options = options || {};
    var method = options.method || "GET";
    var attempts = method === "GET" && !options.noRetry ? 1 + (Number(CFG.maxRetries) || 2) : 1;
    var timeoutMs = Math.min(15000, options.timeoutMs || CFG.requestTimeoutMs || 12000);
    var lastError = null;
    for (var attempt = 0; attempt < attempts; attempt += 1) {
      if (options.cancellable && state.sync.cancelled) throw new ApiError("CANCELLED", 0, "Sync cancelled");
      var controller = new AbortController();
      state.controllers.push(controller);
      var timedOut = false;
      var timer = setTimeout(function () { timedOut = true; try { controller.abort(); } catch (e) {} }, timeoutMs);
      var response, body = null, text = "";
      try {
        response = await fetch(apiBase() + path, {
          method: method,
          credentials: "include",
          cache: "no-store",
          redirect: options.redirect || "follow",
          headers: Object.assign({ Accept: "application/json" }, options.body ? { "Content-Type": "application/json" } : {}),
          body: options.body ? JSON.stringify(options.body) : undefined,
          signal: controller.signal
        });
        if (response.type === "opaqueredirect") throw new ApiError("UNAUTHORIZED", 401, "Cloudflare Access authentication required");
        if (response.redirected && /cloudflareaccess\.com/i.test(response.url || "")) throw new ApiError("UNAUTHORIZED", 401, "Cloudflare Access authentication required");
        text = await response.text();
        try { body = text ? JSON.parse(text) : null; } catch (e) { body = null; }
      } catch (err) {
        if (err instanceof ApiError) throw err;
        if (options.cancellable && state.sync.cancelled) throw new ApiError("CANCELLED", 0, "Sync cancelled");
        lastError = new ApiError(timedOut ? "TIMEOUT" : "NETWORK", 0, timedOut ? "Request timed out" : "Network error");
        if (attempt < attempts - 1) { await sleep(350 * Math.pow(2, attempt)); continue; }
        throw lastError;
      } finally {
        clearTimeout(timer);
        removeController(controller);
      }
      if (response.status === 429) {
        if (attempt < attempts - 1) {
          var retryAfter = Number(response.headers.get("Retry-After")) || attempt + 1;
          await sleep(Math.min(retryAfter * 1000, 6000));
          continue;
        }
        throw new ApiError("RATE_LIMITED", 429, "Rate limited");
      }
      if (response.status >= 500 && attempt < attempts - 1) { await sleep(400 * Math.pow(2, attempt)); continue; }
      if (!response.ok) {
        var code = body && body.code ? String(body.code) : response.status === 401 ? "UNAUTHORIZED" : response.status === 403 ? "FORBIDDEN" : response.status === 404 ? "NOT_FOUND" : response.status === 503 ? "SERVICE_UNAVAILABLE" : "UPSTREAM";
        throw new ApiError(code, response.status, body && body.error ? String(body.error).slice(0, 180) : "Request failed");
      }
      if (!body || typeof body !== "object") throw new ApiError("INVALID_RESPONSE", response.status, "Unexpected response format");
      return body;
    }
    throw lastError || new ApiError("UPSTREAM", 0, "Request failed");
  }

  function normalizeRole(role) {
    var value = String(role || "").trim().toLowerCase();
    return value === "website" ? "website_team" : value;
  }
  function setApiAvailable(available, health) {
    state.apiAvailable = Boolean(available);
    state.mode = available ? "connected" : "unavailable";
    state.health = health || state.health;
    emit();
  }
  async function getHealth(force) {
    if (state.healthPromise && !force) return state.healthPromise;
    state.healthPromise = (async function () {
      try {
        var body = await request("/health", { noRetry: true, timeoutMs: Math.min(5000, CFG.healthTimeoutMs || 3500), redirect: "manual" });
        if (!body || body.success !== true || body.service !== "plnt-fliphub-api") throw new ApiError("INVALID_RESPONSE", 200, "Unexpected health response");
        state.accessProtected = false;
        setApiAvailable(true, body);
        return body;
      } catch (err) {
        if (err && err.code === "UNAUTHORIZED") {
          state.accessProtected = true;
          setApiAvailable(true, { success: false, code: "UNAUTHORIZED", accessProtected: true });
          return state.health;
        }
        setApiAvailable(false, null);
        throw err;
      } finally { state.healthPromise = null; }
    })();
    return state.healthPromise;
  }
  async function getSession(force) {
    if (state.user && !force) return state.user;
    if (state.sessionPromise && !force) return state.sessionPromise;
    state.sessionPromise = (async function () {
      var body;
      try {
        body = await request("/private/session", { noRetry: true, timeoutMs: Math.min(5000, CFG.authTimeoutMs || 5000), redirect: "manual" });
      } catch (err) {
        if (err && err.code === "NOT_FOUND") body = await request("/me", { noRetry: true, timeoutMs: Math.min(5000, CFG.authTimeoutMs || 5000), redirect: "manual" });
        else throw err;
      }
      var raw = body && body.user ? body.user : body;
      var role = normalizeRole(raw && raw.role);
      if (!raw || ["admin", "marketer", "website_team"].indexOf(role) < 0) throw new ApiError("ROLES_NOT_CONFIGURED", 403, "Employee role is not configured");
      state.user = {
        email: String(raw.email || ""), name: String(raw.name || raw.email || "Employee"), role: role,
        marketerKey: String(raw.marketerKey || raw.marketer_key || ""),
        teamMemberKey: String(raw.teamMemberKey || raw.team_member_key || ""), source: "cloudflare-access"
      };
      state.mode = "connected";
      state.apiAvailable = true;
      emit();
      return state.user;
    })();
    try { return await state.sessionPromise; } finally { state.sessionPromise = null; }
  }

  function text(value, max) {
    if (value === null || value === undefined) return null;
    var result = String(value).trim();
    if (!result) return null;
    return result.length > (max || 240) ? result.slice(0, max || 240) : result;
  }
  function numberValue(value) {
    if (value === null || value === undefined || value === "") return null;
    var number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  function formValue(value) {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "boolean") return value ? "Yes" : "No";
    if (typeof value === "object") return text(value.label || value.name || value.value, 140);
    var result = String(value).trim();
    if (/^(true|yes|active|enabled|1|configured)$/i.test(result)) return "Yes";
    if (/^(false|no|inactive|disabled|0)$/i.test(result)) return "No";
    return text(result, 140);
  }
  function cleanUser(user) {
    if (!user) return null;
    if (typeof user === "string" || typeof user === "number") return { id: String(user), username: "", name: "" };
    return { id: user.id !== undefined && user.id !== null ? String(user.id) : "", username: text(user.username, 80) || "", name: text(user.name || user.username, 120) || "" };
  }
  function cleanMarketer(raw) {
    if (!raw) return null;
    if (typeof raw === "string") {
      var name = text(raw, 120);
      return name ? { key: name.toLowerCase().replace(/\s+/g, ""), name: name, username: name, id: "", method: "clickup" } : null;
    }
    var key = text(raw.key || raw.marketerKey || raw.username, 80);
    var display = text(raw.name || raw.username, 120);
    if (!key && !display) return null;
    return { key: (key || display.toLowerCase().replace(/\s+/g, "")).toLowerCase(), name: display || key, username: text(raw.username, 80) || "", id: raw.id !== undefined && raw.id !== null ? String(raw.id) : "", method: text(raw.method, 40) || "clickup" };
  }
  function localAssetFor(url, market) {
    var key = U.normalizeSiteKey(url);
    if (!key) return null;
    var list = window.FLIPHUB_LOCAL_ASSETS || [];
    for (var i = 0; i < list.length; i += 1) {
      var item = list[i];
      if (item.market === market && U.normalizeSiteKey(item.websiteUrl) === key) return item;
    }
    return null;
  }
  function buildMarket(rawUrl, market, extra) {
    extra = extra || {};
    var safe = U.isApprovedUrl(rawUrl) ? U.safeUrl(rawUrl) : "";
    var isHttps = Boolean(safe && U.isHttpsUrl(safe));
    var embeddable = Boolean(isHttps && U.isEmbeddableUrl(safe));
    var candidate = safe && !isHttps ? U.httpsCandidate(safe) : "";
    var local = localAssetFor(safe, market);
    var healthStatus = extra.healthStatus || (!safe ? "missing" : embeddable ? "available" : candidate ? "https_pending" : "unavailable");
    return {
      url: safe, domain: safe ? U.hostOf(safe) : "", available: Boolean(safe),
      embeddable: embeddable, secureUrl: isHttps ? safe : "", httpsCandidate: candidate, isHttps: isHttps,
      healthStatus: healthStatus, httpsChecked: Boolean(extra.httpsChecked || isHttps),
      responseStatus: numberValue(extra.responseStatus), responseMs: numberValue(extra.responseMs), lastChecked: text(extra.lastChecked, 40),
      localHero: local ? local.hero : "", localThumbnail: local ? local.thumbnail : local ? local.hero : "",
      localSource: local ? local.sourceImageUrl : ""
    };
  }
  function buildMarkets(raw) {
    var result = {};
    ["MY", "SG"].forEach(function (market) {
      var source = raw && raw.markets && raw.markets[market] ? raw.markets[market] : {};
      result[market] = buildMarket(source.url || (market === "MY" ? raw.my_link : raw.sg_link), market, source);
    });
    return result;
  }
  function normalizeTask(raw) {
    if (!raw || typeof raw !== "object") return null;
    var id = U.cleanId(raw.id);
    var name = text(raw.name, 240);
    if (!id || !name) return null;
    var status = text(raw.status, 80) || "UNKNOWN";
    var marketer = cleanMarketer(raw.marketer);
    var matched = Array.isArray(raw.matched_marketers) ? raw.matched_marketers.map(cleanMarketer).filter(Boolean) : marketer ? [marketer] : [];
    var assets = raw.assets && typeof raw.assets === "object" ? raw.assets : {};
    return {
      id: id, name: name, status: status,
      statusColor: /^#[0-9a-fA-F]{6}$/.test(raw.status_color || raw.statusColor || "") ? (raw.status_color || raw.statusColor) : "",
      statusType: text(raw.status_type || raw.statusType, 40) || "",
      niche: text(raw.niche, 120) || "",
      marketer: marketer, matchedMarketers: matched,
      taskAssignees: Array.isArray(raw.task_assignees) ? raw.task_assignees.map(cleanUser).filter(Boolean) : [],
      websiteAssignees: Array.isArray(raw.website_assignees) ? raw.website_assignees.map(cleanUser).filter(Boolean) : [],
      myLink: raw.my_link ? U.safeUrl(raw.my_link) : "", sgLink: raw.sg_link ? U.safeUrl(raw.sg_link) : "",
      sku: text(raw.sku, 120), productCost: numberValue(raw.product_cost), stateStatus: text(raw.state_status, 120),
      totalVariants: raw.total_variants === null || raw.total_variants === undefined || raw.total_variants === "" ? null : numberValue(raw.total_variants) !== null ? numberValue(raw.total_variants) : text(raw.total_variants, 80),
      htmlForm: formValue(raw.html_order_form), pixelForm: formValue(raw.pixel_order_form),
      dateCreated: text(raw.date_created, 40), dateUpdated: text(raw.date_updated, 40),
      clickupUrl: raw.clickup_url ? U.safeUrl(raw.clickup_url) : "https://app.clickup.com/t/" + encodeURIComponent(id),
      markets: buildMarkets(raw), assets: assets, source: "clickup", simulated: false
    };
  }
  function normalizePublicProduct(raw) {
    var task = normalizeTask(raw);
    if (!task) return null;
    return {
      id: task.id, name: task.name, niche: task.niche, status: task.status,
      markets: task.markets, assets: task.assets, source: "clickup", simulated: false,
      accent: "", accent2: "", publicApproved: true
    };
  }

  async function getPublicCatalogue(force) {
    if (state.publicLoaded && !force) return { approved: state.publicApproved, products: state.publicProducts.slice(), partial: state.sync.partial };
    var body = await request("/public/catalogue", { noRetry: false, timeoutMs: CFG.requestTimeoutMs || 12000 });
    state.publicApproved = body.publicationApproved === true;
    state.publicProducts = Array.isArray(body.products) ? body.products.map(normalizePublicProduct).filter(Boolean) : [];
    state.publicLoaded = true;
    setApiAvailable(true, state.health);
    return { approved: state.publicApproved, products: state.publicProducts.slice(), partial: Boolean(body.partial), note: text(body.note, 240) || "" };
  }

  function updateSyncCounts(list) {
    var websites = 0, counts = Object.create(null);
    (list || []).forEach(function (task) {
      if (task.markets.MY.available) websites += 1;
      if (task.markets.SG.available) websites += 1;
      var key = task.status || "UNKNOWN";
      counts[key] = (counts[key] || 0) + 1;
    });
    state.sync.loaded = (list || []).length;
    state.sync.websitesCount = websites;
    state.sync.statusCounts = counts;
  }
  function statusCount(status) {
    var wanted = U.statusKey(status);
    var counts = state.sync.statusCounts || {};
    var total = 0;
    Object.keys(counts).forEach(function (key) { if (U.statusKey(key) === wanted) total += counts[key]; });
    return total;
  }
  async function getStatusDefinitions(force) {
    if (state.statusDefinitions.length && !force) return state.statusDefinitions;
    if (state.metaPromise && !force) return state.metaPromise;
    state.metaPromise = (async function () {
      try {
        var body = await request("/private/meta", { noRetry: true, timeoutMs: CFG.requestTimeoutMs || 12000 });
        var list = Array.isArray(body.statuses) ? body.statuses : [];
        state.statusDefinitions = list.map(function (item, index) {
          return {
            id: text(item.id, 80) || String(index), name: text(item.status || item.name, 80) || "UNKNOWN",
            color: /^#[0-9a-fA-F]{6}$/.test(item.color || "") ? item.color : "",
            orderindex: numberValue(item.orderindex) !== null ? numberValue(item.orderindex) : index,
            type: text(item.type, 40) || "custom"
          };
        }).sort(function (a, b) { return a.orderindex - b.orderindex; });
        state.definitionsSource = "clickup-list";
        return state.statusDefinitions;
      } catch (err) {
        if (err && err.code === "NOT_FOUND" && state.tasks.length) {
          var seen = Object.create(null);
          state.statusDefinitions = state.tasks.map(function (task, index) {
            if (seen[task.status]) return null;
            seen[task.status] = true;
            return { id: task.status, name: task.status, color: task.statusColor || "", orderindex: index, type: task.statusType || "custom" };
          }).filter(Boolean);
          state.definitionsSource = "tasks-fallback";
          return state.statusDefinitions;
        }
        throw err;
      } finally { state.metaPromise = null; }
    })();
    return state.metaPromise;
  }

  function recordObservedChanges(previous, next) {
    if (!previous.length) return;
    var oldMap = Object.create(null);
    previous.forEach(function (task) {
      oldMap[task.id] = { status: task.status, marketer: task.marketer ? task.marketer.name : "Unverified" };
    });
    next.forEach(function (task) {
      var before = oldMap[task.id];
      if (!before) return;
      if (before.status !== task.status) {
        state.observedChanges.unshift({ taskId: task.id, taskName: task.name, kind: "status", from: before.status, to: task.status, at: new Date().toISOString() });
      }
      var marketer = task.marketer ? task.marketer.name : "Unverified";
      if (before.marketer !== marketer) {
        state.observedChanges.unshift({ taskId: task.id, taskName: task.name, kind: "assignment", from: before.marketer, to: marketer, at: new Date().toISOString() });
      }
    });
    state.observedChanges = state.observedChanges.slice(0, 50);
  }

  async function performSync(options) {
    options = options || {};
    var append = options.append === true;
    var previous = state.tasks.slice();
    var isRefresh = previous.length > 0 && !append;
    var collected = append ? previous.slice() : [];
    var seen = Object.create(null);
    collected.forEach(function (task) { seen[task.id] = true; });
    var failedPages = append ? state.sync.failedPages.slice() : [];
    var startPage = append && failedPages.length ? Math.min.apply(null, failedPages) : 0;
    var lastSynced = state.sync.lastSynced;
    state.sync = newSyncState();
    state.sync.loading = true;
    state.sync.initial = !previous.length;
    state.sync.refreshing = isRefresh;
    state.sync.lastSynced = lastSynced;
    state.sync.failedPages = failedPages;
    state.sync.startedAt = new Date().toISOString();
    emit();
    var completed = false, partialReason = "", page = startPage, pagesLoaded = 0;
    try {
      await getSession(Boolean(options.forceSession));
      try { await getStatusDefinitions(false); } catch (metaError) { state.definitionsSource = "unavailable"; }
      while (page < 200) {
        if (state.sync.cancelled) throw new ApiError("CANCELLED", 0, "Sync cancelled");
        state.sync.currentPage = page + 1;
        emit();
        var body;
        try {
          body = await request("/private/tasks?page=" + page + "&summary=true", { cancellable: true });
        } catch (err) {
          if (err && err.code === "CANCELLED") throw err;
          if (failedPages.indexOf(page) < 0) failedPages.push(page);
          state.sync.error = err;
          state.sync.errorCode = err.code || "UPSTREAM";
          partialReason = "PAGE_FAILED";
          break;
        }
        pagesLoaded += 1;
        var batch = Array.isArray(body.tasks) ? body.tasks : [];
        batch.forEach(function (raw) {
          var task = normalizeTask(raw);
          if (!task || seen[task.id]) return;
          seen[task.id] = true;
          collected.push(task);
        });
        if (body.synced_at) lastSynced = String(body.synced_at);
        state.sync.pagesLoaded += 1;
        state.sync.lastSynced = lastSynced;
        state.sync.failedPages = failedPages.filter(function (p) { return p !== page; });
        state.tasks = collected.slice();
        state.tasksLoaded = true;
        updateSyncCounts(state.tasks);
        emit();
        if (body.last_page === true) { completed = true; break; }
        var next = body.next_page;
        if (next === null || next === undefined) {
          if (batch.length === 0) { completed = true; break; }
          next = page + 1;
        }
        next = Number(next);
        if (!Number.isFinite(next) || next <= page) { partialReason = "INVALID_PAGINATION"; break; }
        page = next;
        if (state.sync.pagesLoaded >= 200) { partialReason = "MAX_PAGES_REACHED"; break; }
      }
      if (!completed && !partialReason) partialReason = "INCOMPLETE";
      if (partialReason) {
        state.sync.partial = true;
        if (!state.sync.error) {
          state.sync.error = new ApiError("PARTIAL_RETRIEVAL", 0, partialReason);
          state.sync.errorCode = "PARTIAL_RETRIEVAL";
        }
        if (isRefresh) {
          state.tasks = previous;
          state.sync.stale = true;
          state.sync.staleAt = lastSynced;
        } else {
          state.tasks = collected;
        }
      } else {
        state.tasks = collected;
        state.tasksLoaded = true;
        state.sync.error = null;
        state.sync.errorCode = null;
        state.sync.partial = false;
        state.sync.stale = false;
        state.sync.failedPages = [];
        recordObservedChanges(previous, collected);
      }
    } catch (err) {
      var code = err && err.code ? err.code : "UPSTREAM";
      state.sync.error = err;
      state.sync.errorCode = code;
      if (code === "CANCELLED") state.sync.cancelled = true;
      state.sync.partial = collected.length > 0 || previous.length > 0;
      if (isRefresh || previous.length) {
        state.tasks = previous;
        state.sync.stale = true;
        state.sync.staleAt = lastSynced;
      } else state.tasks = collected;
    } finally {
      state.sync.loading = false;
      state.sync.initial = false;
      state.sync.refreshing = false;
      state.sync.failedPages = failedPages;
      var interval = getSyncIntervalMs();
      state.sync.nextSyncAt = interval > 0 ? new Date(Date.now() + interval).toISOString() : null;
      updateSyncCounts(state.tasks);
      emit();
    }
    return state.tasks;
  }
  function syncTasks(options) {
    options = options || {};
    if (state.activePromise) return state.activePromise;
    state.activePromise = performSync(options).finally(function () { state.activePromise = null; });
    return state.activePromise;
  }
  function syncNow() {
    var retry = state.sync.failedPages && state.sync.failedPages.length;
    return syncTasks(retry ? { append: true } : { forceSession: false });
  }
  function retryFailedPages() { return syncTasks({ append: true }); }
  function cancelSync() {
    if (!state.sync.loading) return;
    state.sync.cancelled = true;
    state.controllers.slice().forEach(function (controller) { try { controller.abort(); } catch (e) {} });
    emit();
  }

  function getSyncIntervalMs() {
    var saved = FH.storage.read(FH.storage.KEYS.SYNC_INTERVAL);
    if (saved !== null && saved !== "") {
      var value = Number(saved);
      if (Number.isFinite(value) && value >= 0) return value;
    }
    return Number(CFG.autoRefreshMs) || 300000;
  }
  function setSyncIntervalMs(ms) {
    var value = Math.max(0, Number(ms) || 0);
    FH.storage.write(FH.storage.KEYS.SYNC_INTERVAL, String(value));
    if (!state.sync.loading) state.sync.nextSyncAt = value > 0 ? new Date(Date.now() + value).toISOString() : null;
    emit();
    return value;
  }

  function resolveHero(task, market) {
    var m = U.cleanMarket(market);
    if (!task) return { src: "", thumb: "", status: "ineligible", source: "none" };
    var assets = task.assets && task.assets[m] ? task.assets[m] : null;
    if (assets && assets.heroUrl) {
      return {
        src: assets.heroUrl, thumb: assets.thumbnailUrl || assets.heroUrl,
        status: assets.thumbnailKind === "original-fallback" ? "stored-original-fallback" : "stored-r2",
        source: assets.sourceUrl || "r2", format: assets.format || "", size: assets.size || null,
        updatedAt: assets.updatedAt || null, thumbnailKind: assets.thumbnailKind || "derivative"
      };
    }
    var mk = task.markets && task.markets[m];
    if (mk && mk.localHero) {
      return { src: mk.localHero, thumb: mk.localThumbnail || mk.localHero, status: "bundled-local", source: mk.localSource || "local-original", format: "webp", updatedAt: null };
    }
    var status = U.statusKey(task.status);
    var eligible = ["RUNNING", "READY", "PAUSE", "COMPLETE"].indexOf(status) >= 0 && mk && mk.available;
    return { src: "", thumb: "", status: eligible ? "pending" : "ineligible", source: "none" };
  }
  function heroStatusMeta(status) {
    if (status === "stored-r2") return { badge: "badge-connected", key: "hero.stored" };
    if (status === "stored-original-fallback") return { badge: "badge-connected", key: "hero.originalFallback" };
    if (status === "bundled-local") return { badge: "badge-brand", key: "hero.bundled" };
    if (status === "pending") return { badge: "badge-pause", key: "hero.pending" };
    return { badge: "badge-neutral", key: "hero.notApplicable" };
  }
  async function fetchHeroCandidates(taskId, market) {
    await getSession();
    var key = U.cleanId(taskId) + "::" + U.cleanMarket(market);
    if (state.candidatesCache[key]) return state.candidatesCache[key];
    var body = await request("/private/hero/candidates?taskId=" + encodeURIComponent(taskId) + "&market=" + U.cleanMarket(market), { noRetry: true });
    var candidates = Array.isArray(body.candidates) ? body.candidates.map(function (candidate) {
      var url = U.safeUrl(candidate.url);
      if (!url || url.indexOf("https://") !== 0) return null;
      return { url: url, width: numberValue(candidate.width), height: numberValue(candidate.height), label: text(candidate.label || candidate.reason, 100) || "Candidate", score: numberValue(candidate.score) || 0, kind: text(candidate.kind, 40) || "" };
    }).filter(Boolean) : [];
    var result = { candidates: candidates, pageUrl: U.isEmbeddableUrl(body.pageUrl) ? body.pageUrl : "", note: text(body.note, 240) || "" };
    state.candidatesCache[key] = result;
    return result;
  }
  async function cacheHeroImage(taskId, market, imageUrl) {
    await getSession();
    var safe = U.safeUrl(imageUrl);
    if (!safe || safe.indexOf("https://") !== 0) throw new ApiError("INVALID_IMAGE_URL", 400, "Approved HTTPS image required");
    var body = await request("/private/hero/cache", { method: "POST", noRetry: true, timeoutMs: 20000, body: { taskId: U.cleanId(taskId), market: U.cleanMarket(market), imageUrl: safe } });
    if (!body || body.success !== true) throw new ApiError(body && body.code || "CACHE_FAILED", 502, "Image storage failed");
    var task = getTaskById(taskId);
    if (task) {
      task.assets = task.assets || {};
      task.assets[U.cleanMarket(market)] = {
        heroUrl: body.heroUrl, thumbnailUrl: body.thumbnailUrl || body.heroUrl,
        thumbnailKind: body.thumbnailKind || "original-fallback", sourceUrl: body.sourceUrl || safe,
        format: body.format || "", size: body.bytes || null, updatedAt: body.updatedAt || new Date().toISOString()
      };
    }
    state.assetLibrary = null;
    emit();
    return body;
  }
  async function verifyHttps(taskId, market) {
    await getSession();
    var task = getTaskById(taskId);
    if (!task) throw new ApiError("NOT_FOUND", 404, "Task not found");
    var m = U.cleanMarket(market), mk = task.markets[m];
    if (!mk || !mk.url) throw new ApiError("NOT_FOUND", 404, "No URL for market");
    if (mk.embeddable && mk.secureUrl) return { verified: true, url: mk.secureUrl, healthStatus: "available" };
    var key = task.id + "::" + m;
    if (state.httpsCache[key]) return state.httpsCache[key];
    var body = await request("/private/verify-https?id=" + encodeURIComponent(task.id) + "&market=" + m, { noRetry: true, timeoutMs: 14000 });
    var safe = body && body.verified === true && U.isEmbeddableUrl(body.url) ? body.url : "";
    var result = {
      verified: Boolean(safe), url: safe, healthStatus: safe ? "available" : "unavailable",
      responseStatus: numberValue(body.responseStatus), responseMs: numberValue(body.responseMs),
      lastChecked: text(body.checkedAt, 40) || new Date().toISOString(), reason: text(body.reason, 80) || ""
    };
    state.httpsCache[key] = result;
    mk.httpsChecked = true;
    mk.healthStatus = result.healthStatus;
    mk.responseStatus = result.responseStatus;
    mk.responseMs = result.responseMs;
    mk.lastChecked = result.lastChecked;
    if (safe) { mk.secureUrl = safe; mk.embeddable = true; mk.isHttps = true; }
    emit();
    return result;
  }
  async function getAssetLibrary(force) {
    await getSession();
    if (state.assetLibrary && !force) return state.assetLibrary;
    var body = await request("/private/assets", { noRetry: true, timeoutMs: CFG.requestTimeoutMs || 12000 });
    state.assetLibrary = {
      assets: Array.isArray(body.assets) ? body.assets : [], truncated: Boolean(body.truncated),
      r2Configured: body.r2Configured !== false, imagesConfigured: Boolean(body.imagesConfigured), updatedAt: text(body.updatedAt, 40) || new Date().toISOString()
    };
    return state.assetLibrary;
  }
  async function getMarketerMap() {
    await getSession();
    return request("/private/marketer-map", { noRetry: true, timeoutMs: CFG.requestTimeoutMs || 12000 });
  }
  async function saveMarketerMap(mapping) {
    await getSession();
    var body = await request("/private/marketer-map", { method: "PUT", noRetry: true, timeoutMs: 15000, body: { mapping: mapping } });
    state.tasks = [];
    state.tasksLoaded = false;
    return body;
  }

  function getTaskById(id) {
    var clean = U.cleanId(id);
    return state.tasks.filter(function (task) { return task.id === clean; })[0] || null;
  }
  function getPublicProductById(id) {
    var clean = U.cleanId(id);
    return state.publicProducts.filter(function (task) { return task.id === clean; })[0] || null;
  }
  function getState() {
    return {
      mode: state.mode, apiAvailable: state.apiAvailable, accessProtected: state.accessProtected,
      health: state.health, user: state.user, authenticated: Boolean(state.user),
      tasksCount: state.tasks.length, tasksLoaded: state.tasksLoaded, sync: state.sync,
      lastSynced: state.sync.lastSynced, statusDefinitions: state.statusDefinitions,
      definitionsSource: state.definitionsSource, observedChanges: state.observedChanges,
      publicApproved: state.publicApproved, publicLoaded: state.publicLoaded
    };
  }

  FH.data = {
    ApiError: ApiError,
    getHealth: getHealth, getSession: getSession, getPublicCatalogue: getPublicCatalogue,
    getStatusDefinitions: getStatusDefinitions, syncTasks: syncTasks, syncNow: syncNow,
    retryFailedPages: retryFailedPages, cancelSync: cancelSync,
    getSyncIntervalMs: getSyncIntervalMs, setSyncIntervalMs: setSyncIntervalMs,
    getTasks: function () { return state.tasks.slice(); }, getTaskById: getTaskById,
    getPublicProductById: getPublicProductById, getState: getState, subscribe: subscribe,
    normalizeTask: normalizeTask, normalizePublicProduct: normalizePublicProduct,
    resolveHero: resolveHero, heroStatusMeta: heroStatusMeta,
    fetchHeroCandidates: fetchHeroCandidates, cacheHeroImage: cacheHeroImage,
    verifyHttps: verifyHttps, getAssetLibrary: getAssetLibrary,
    getMarketerMap: getMarketerMap, saveMarketerMap: saveMarketerMap,
    statusCount: statusCount, localAssetFor: localAssetFor,
    isConnected: function () { return state.apiAvailable; },
    isAuthenticated: function () { return Boolean(state.user); }
  };
})(window);
