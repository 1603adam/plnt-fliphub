/* PLNT FlipHub 2.6.6 — anchored field selectors + reliable automatic saving.
   PART A/B of the 2.6.6 upgrade:
   - every selectable field opens a selector that is visually anchored to the field itself
     (rendered inside the field wrapper, never a centred popup, secondary modal or new tab);
   - selected values are shown with a checkmark indicator, never a checkbox input;
   - all ordinary field edits save automatically (debounced per field type) — no Save / Cancel buttons.
   The save queue is a pure, dependency-injected state machine so it can be unit tested in Node
   (see tests/v265.test.mjs): sequence guards, pending-value protection against background sync,
   exact-intended retry and genuine conflict handling are all covered there. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var doc = window.document;
  function esc(v) { return String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); }

  /* ---------- PLNT team identity (2.6.6 §4/§5). IDs come from ClickUp; nothing is invented here. ---------- */
  var CURRENT_MARKETERS = [
    { key: "helmi", name: "Helmi", label: "Helmi" },
    { key: "qisaidi", name: "Qi Saidi", label: "Qi Saidi" },
    { key: "zulalif", name: "Zul Alif", label: "Zul Alif" },
    { key: "akhmal", name: "Akhmal", label: "Akhmal" }
  ];
  var CURRENT_WEBSITE_TEAM = ["Hasnul", "Adam Iskandar", "Nadeel", "Farah", "Arisha"];

  function norm(v) { return String(v === null || v === undefined ? "" : v).replace(/\s+/g, " ").trim().toLowerCase(); }

  /* Splits a ClickUp user list into the current website team and everybody else (former employees,
     differently spelled names, additional authorized people). Historical assignments are never dropped. */
  function splitPeople(users, aliases) {
    var current = [], other = [], seen = Object.create(null), seenName = Object.create(null);
    (users || []).forEach(function (u) {
      if (!u) return;
      var id = String(u.id === undefined || u.id === null ? "" : u.id);
      var name = String(u.name || u.username || (id ? "User " + id : "")).trim();
      var display = FH.people && FH.people.formatName ? FH.people.formatName(name) : name;
      var canonical = FH.eligibility && FH.eligibility.canonicalTeamName ? FH.eligibility.canonicalTeamName(name) : null;
      var fingerprint = id || norm(name);
      if (seen[fingerprint]) return;
      /* The same person spelled differently in ClickUp must not appear twice in the selector. */
      var identity = norm(canonical || display || name);
      if (identity && seenName[identity]) return;
      seen[fingerprint] = true;
      if (identity) seenName[identity] = true;
      var aliasHit = false;
      CURRENT_WEBSITE_TEAM.forEach(function (known) {
        if (aliasHit) return;
        if (norm(known) === norm(name) || norm(known) === norm(canonical || "") || norm(known) === norm(display)) aliasHit = true;
      });
      if (!aliasHit && aliases && aliases[id]) aliasHit = CURRENT_WEBSITE_TEAM.indexOf(aliases[id]) >= 0;
      var entry = { value: id, id: id, name: name, label: display, current: aliasHit, assigned: Boolean(u.assigned) };
      (aliasHit ? current : other).push(entry);
    });
    current.sort(function (a, b) { return CURRENT_WEBSITE_TEAM.findIndex(function (n) { return norm(n) === norm(a.name) || norm(n) === norm(a.label); }) - CURRENT_WEBSITE_TEAM.findIndex(function (n) { return norm(n) === norm(b.name) || norm(n) === norm(b.label); }); });
    other.sort(function (a, b) { return a.label.localeCompare(b.label); });
    return { current: current, other: other, all: current.concat(other) };
  }

  /* Marketer options: the server-provided verified list wins (stable ClickUp IDs); the static
     identity list is only a fallback so the selector is never empty. */
  function marketerOptions(serverOptions) {
    var out = [];
    (serverOptions || []).forEach(function (m) {
      out.push({ value: String(m.key || m.id || m.name), label: (FH.people && FH.people.formatName ? FH.people.formatName(m.name) : m.name) || m.key, id: m.id, assigned: Boolean(m.assigned) });
    });
    if (!out.length) CURRENT_MARKETERS.forEach(function (m) { out.push({ value: m.key, label: m.label, current: true }); });
    return out;
  }

  /* Debounce per field kind: pickers/toggles save immediately, single-line text waits for a short
     pause, multiline text waits a little longer so paragraphs are preserved. */
  var DEBOUNCE = { picker: 0, toggle: 0, date: 0, text: 900, number: 700, area: 1300 };
  function debounceFor(kind) { return Object.prototype.hasOwnProperty.call(DEBOUNCE, kind) ? DEBOUNCE[kind] : 900; }

  /* ================================================================================
     Automatic save queue — one entry per field, dependency injected, order safe.
     ================================================================================ */
  function createSaveQueue(opts) {
    var conf = opts || {};
    var schedule = conf.schedule || function (fn, ms) { return setTimeout(fn, ms); };
    var cancel = conf.cancel || function (t) { clearTimeout(t); };
    var send = conf.send || function () { return Promise.reject(new Error("NO_SENDER")); };
    var now = conf.now || function () { return Date.now(); };
    var fields = Object.create(null);
    /* null means "nothing waiting", so a draft that CLEARS a field needs its own mark. Before 2.6.7 clearing a date, number or
       priority was accepted by the editor and never sent. */
    var CLEARED = { __cleared: true };
    function wrap(v) { return v === null || v === undefined ? CLEARED : v; }
    function unwrap(v) { return v === CLEARED ? null : v; }

    function entry(key) {
      if (!fields[key]) fields[key] = { key: key, server: null, draft: null, pending: null, queued: null, base: null, seq: 0, state: "idle", message: "", timer: null, inflight: null, savedAt: 0 };
      return fields[key];
    }
    function stopTimer(e) { if (e.timer) { cancel(e.timer); e.timer = null; } }
    function setState(e, state, message) { e.state = state; e.message = message || ""; }
    function same(a, b) { return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b); }

    function flush(key) {
      var e = entry(key);
      stopTimer(e);
      var wanted = e.pending;
      if (wanted === null || wanted === undefined) { if (e.state !== "saving") setState(e, same(e.server, e.draft) ? "idle" : e.state); return Promise.resolve(false); }
      if (e.inflight) { e.queued = wanted; return Promise.resolve(false); } // one request per field at a time
      e.seq += 1;
      var seq = e.seq, base = e.base === null ? e.server : e.base;
      e.inflight = { value: wanted, base: base, seq: seq };
      e.pending = null;
      setState(e, "saving");
      var payload;
      try { payload = conf.payload ? conf.payload(key, unwrap(wanted), base) : { key: key, value: unwrap(wanted), base: base }; } catch (err) { payload = { key: key, value: unwrap(wanted), base: base }; }
      return Promise.resolve().then(function () { return send(payload, e); }).then(function (result) {
        var res = result || { ok: true };
        /* A stale response must never win: a newer request for this field, or a newer draft typed
           while the request was in flight, both invalidate this outcome. */
        var stale = seq !== e.seq || (e.pending !== null && e.pending !== undefined) || !same(e.inflight && e.inflight.value, wanted);
        e.inflight = null;
        if (res.ok && res.value !== undefined && res.value !== null) e.server = res.value; else if (res.ok) e.server = unwrap(wanted);
        if (res.ok) e.base = e.server;
        if (res.task && conf.onTask) conf.onTask(res.task);
        var next = e.queued; e.queued = null;
        if (stale) { if (next !== null && next !== undefined) { e.pending = next; return flush(key); } return Promise.resolve(false); }
        if (!res.ok) {
          if (next !== null && next !== undefined) e.pending = next;
          else if (wanted !== null && wanted !== undefined) e.pending = wanted;
          e.draft = unwrap(e.pending);
          if (res.code === "CONFLICT") setState(e, "conflict", res.message || "");
          else setState(e, "error", res.message || (res.partial && res.partial.length ? res.partial.map(function (f) { return f.field + ": " + (f.error || f.code); }).join("; ") : ""));
          return Promise.resolve(false);
        }
        if (next !== null && next !== undefined) { e.pending = next; return flush(key); }
        setState(e, "saved");
        e.savedAt = now();
        return Promise.resolve(true);
      }).catch(function (err) {
        e.inflight = null;
        var next = e.queued; e.queued = null;
        if (next !== null && next !== undefined) e.pending = next;
        else if (wanted !== null && wanted !== undefined) e.pending = wanted;   // the intended value survives the failure
        e.draft = unwrap(e.pending);
        e.seq += 1; // the failed request is abandoned; the next attempt gets a fresh sequence
        var code = err && err.code ? err.code : "FAILED";
        if (code === "CONFLICT") setState(e, "conflict", (err && err.message) || "");
        else setState(e, "error", (err && err.message) || String(err && err.code || code));
        return false;
      });
    }

    return {
      /* The confirmed remote value. Background sync may call this at any time; a field with an
         unsent draft keeps its intended value instead of being overwritten. */
      setServer: function (key, value) {
        var e = entry(key);
        if (e.pending !== null && e.pending !== undefined) return false;
        if (e.inflight && !same(unwrap(e.inflight.value), value)) return false;
        e.server = value; e.base = value;
        if (e.state === "saved" || e.state === "error" || e.state === "conflict") { setState(e, same(e.draft, value) ? "idle" : e.state); }
        if (e.draft === null || same(e.draft, value)) { e.draft = value; setState(e, "idle"); }
        return true;
      },
      draft: function (key, value, debounceMs, kind) {
        var e = entry(key), wait = debounceMs === undefined ? debounceFor(kind) : debounceMs;
        stopTimer(e);
        e.draft = value;
        if (same(value, e.server) && (e.pending === null || e.pending === undefined)) { e.pending = null; setState(e, "idle"); return Promise.resolve(true); }
        e.pending = wrap(value);
        if (e.state !== "saving") setState(e, "dirty");
        if (!wait) return flush(key);
        e.timer = schedule(function () { e.timer = null; flush(key); }, wait);
        return Promise.resolve(false);
      },
      flush: flush,
      flushAll: function () { return Promise.all(Object.keys(fields).map(function (k) { return flush(k); })); },
      retry: function (key) {
        var e = entry(key);
        if (e.pending === null || e.pending === undefined) {
          if (e.inflight) { e.pending = e.inflight.value; } // resend the exact intended value
          else return Promise.resolve(false);
        }
        return flush(key);
      },
      discard: function (key) {
        var e = entry(key);
        stopTimer(e); e.pending = null; e.queued = null; e.draft = e.server;
        if (!e.inflight) setState(e, "idle");              // a request that already left is still reported truthfully
      },
      /* A newer ClickUp value exists for this field: keep the draft, send nothing until the person decides. */
      hold: function (key, value, message) {
        var e = entry(key);
        stopTimer(e); e.queued = null; e.pending = wrap(value); e.draft = value; setState(e, "conflict", message || "");
      },
      clear: function (key) { delete fields[key]; },
      state: function (key) { var e = fields[key]; return e ? e.state : "idle"; },
      message: function (key) { var e = fields[key]; return e ? e.message : ""; },
      pending: function (key) { var e = fields[key]; return e ? unwrap(e.pending) : null; },
      server: function (key) { var e = fields[key]; return e ? e.server : null; },
      draftValue: function (key) { var e = fields[key]; return e ? e.draft : null; },
      pendingKeys: function () { return Object.keys(fields).filter(function (k) { var e = fields[k]; return (e.pending !== null && e.pending !== undefined) || e.queued !== null || (e.inflight && e.state === "error"); }); },
      hasPending: function () { return this.pendingKeys().length > 0; },
      unsavedCount: function () { return this.pendingKeys().length; },
      busyKeys: function () { return Object.keys(fields).filter(function (k) { return fields[k].state === "saving"; }); },
      /* Snapshot for tests / diagnostics. */
      dump: function () {
        return Object.keys(fields).map(function (k) { var e = fields[k]; return { key: k, state: e.state, server: e.server, draft: e.draft, pending: e.pending, queued: e.queued, seq: e.seq, message: e.message, saving: Boolean(e.inflight) }; });
      },
      reset: function () { Object.keys(fields).forEach(function (k) { stopTimer(fields[k]); }); }
    };
  }

  /* ================================================================================
     Anchored selector — rendered INSIDE the field wrapper so it scrolls with the field,
     stays visually connected to it, and never becomes a centred dialog or separate modal.
     ================================================================================ */
  var openInstance = null;
  function closeOpen() { if (openInstance) { openInstance.close(); return true; } return false; }
  document.addEventListener("click", function (event) {
    if (!openInstance) return;
    var inside = openInstance.el.contains(event.target) || (openInstance.anchor && openInstance.anchor.contains(event.target));
    if (inside) return;
    closeOpen();
  }, true);
  document.addEventListener("keydown", function (event) {
    if (openInstance && event.key === "Escape") { event.stopPropagation(); closeOpen(); }
  }, true);
  window.addEventListener("resize", function () { if (openInstance) openInstance.place(); }, true);
  window.addEventListener("scroll", function () { if (openInstance) openInstance.place(); }, true);

  var CHECK = '<svg class="fhsel-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  function optionRow(opt, selected, multiple, removable) {
    var isSel = selected.indexOf(String(opt.value)) >= 0;
    return '<div class="fhsel-row' + (isSel ? " is-selected" : "") + (opt.dim ? " is-dim" : "") + '" role="option" tabindex="-1" aria-selected="' + isSel + '"' +
      ' data-fhsel-value="' + esc(opt.value) + '">' +
      '<span class="fhsel-mark" aria-hidden="true">' + CHECK + "</span>" +
      '<span class="fhsel-label">' + esc(opt.label) + (opt.hint ? '<em class="fhsel-hint">' + esc(opt.hint) + "</em>" : "") + "</span>" +
      (opt.swatch ? '<span class="fhsel-swatch" style="background:' + esc(opt.swatch) + '" aria-hidden="true"></span>' : "") +
      (removable && isSel ? '<span class="fhsel-remove" data-fhsel-remove="' + esc(opt.value) + '" title="Remove" aria-label="Remove ' + esc(opt.label) + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></span>' : "") +
      "</div>";
  }

  function openPicker(anchor, cfg) {
    closeOpen();
    var conf = cfg || {};
    var host = (anchor && anchor.closest(".td-field, .td-edit-field, .fhsel-host")) || anchor || doc.body;
    if (host && host.classList) host.classList.add("fhsel-host");
    var multiple = Boolean(conf.multiple);
    var selected = (conf.selected || []).map(String);
    var groups = (conf.groups || []).filter(function (g) { return g && g.options && g.options.length; });
    var flat = [];
    groups.forEach(function (g) { g.options.forEach(function (o) { flat.push(o); }); });
    if (!flat.length) return null;

    var el = doc.createElement("div");
    el.className = "fhsel" + (multiple ? " is-multi" : "");
    el.setAttribute("role", "listbox");
    if (conf.label) el.setAttribute("aria-label", conf.label);
    el.innerHTML =
      '<div class="fhsel-head">' +
        (conf.searchable === false ? "" : '<div class="fhsel-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="text" class="input fhsel-input" placeholder="' + esc(conf.searchPlaceholder || "Search…") + '" aria-label="Search options" autocomplete="off" spellcheck="false"></div>') +
        (multiple && selected.length ? '<div class="fhsel-selected" data-fhsel-selected></div>' : "") +
      "</div>" +
      '<div class="fhsel-list" data-fhsel-list></div>';

    host.appendChild(el);

    var list = el.querySelector("[data-fhsel-list]");
    var search = el.querySelector(".fhsel-input");
    var active = -1, rows = [];

    function renderList(query) {
      var q = norm(query);
      var html = "";
      groups.forEach(function (g) {
        var opts = g.options.filter(function (o) { return !q || norm(o.label).indexOf(q) >= 0 || norm(String(o.value)).indexOf(q) >= 0 || norm(o.hint || "").indexOf(q) >= 0; });
        if (!opts.length) return;
        html += '<div class="fhsel-group">' + (g.label ? '<div class="fhsel-group-label">' + esc(g.label) + "</div>" : "") + opts.map(function (o) { return optionRow(o, selected, multiple, conf.removable); }).join("") + "</div>";
      });
      if (!html) html = '<div class="fhsel-empty">' + esc(conf.emptyText || "No matching option") + "</div>";
      list.innerHTML = html;
      rows = Array.prototype.slice.call(list.querySelectorAll("[data-fhsel-value]"));
      active = -1;
    }
    function paintSelected() {
      var box = el.querySelector("[data-fhsel-selected]");
      if (!box) return;
      if (!selected.length) { box.innerHTML = ""; return; }
      var byValue = Object.create(null);
      flat.forEach(function (o) { byValue[String(o.value)] = o; });
      box.innerHTML = selected.map(function (v) {
        var o = byValue[v] || { label: v };
        return '<span class="fhsel-chip"><span>' + esc(o.label) + '</span><button type="button" class="fhsel-chip-x" data-fhsel-chip-x="' + esc(v) + '" aria-label="Remove ' + esc(o.label) + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button></span>';
      }).join("");
    }
    function setActive(i) {
      if (!rows.length) return;
      active = Math.max(0, Math.min(rows.length - 1, i));
      rows.forEach(function (r, idx) { r.classList.toggle("is-active", idx === active); });
      var row = rows[active];
      if (row && row.scrollIntoView) { try { row.scrollIntoView({ block: "nearest" }); } catch (e) {} }
    }
    function apply(values) {
      selected = (values || []).map(String);
      if (conf.onApply) conf.onApply(selected.slice(), { value: selected[0] });
      paintSelected();
      if (!multiple) { api.close(); return; }
      renderList(search ? search.value : "");
    }
    function toggle(value) {
      if (!multiple) return apply([value]);
      var i = selected.indexOf(String(value));
      if (i >= 0) selected.splice(i, 1); else selected.push(String(value));
      apply(selected);
    }

    el.addEventListener("click", function (event) {
      var chipX = event.target.closest("[data-fhsel-chip-x]");
      if (chipX) {
        event.preventDefault(); event.stopPropagation();
        var v = chipX.getAttribute("data-fhsel-chip-x"), i = selected.indexOf(v);
        if (i >= 0) selected.splice(i, 1);
        apply(selected);
        return;
      }
      var rem = event.target.closest("[data-fhsel-remove]");
      if (rem) { event.preventDefault(); event.stopPropagation(); toggle(rem.getAttribute("data-fhsel-remove")); return; }
      var rowEl = event.target.closest("[data-fhsel-value]");
      if (rowEl) { event.preventDefault(); event.stopPropagation(); toggle(rowEl.getAttribute("data-fhsel-value")); }
    });
    if (search) {
      search.addEventListener("input", function () { renderList(search.value); });
      search.addEventListener("keydown", function (event) {
        if (event.key === "ArrowDown") { event.preventDefault(); setActive(active < 0 ? 0 : active + 1); }
        else if (event.key === "ArrowUp") { event.preventDefault(); setActive(active < 0 ? rows.length - 1 : active - 1); }
        else if (event.key === "Home") { event.preventDefault(); setActive(0); }
        else if (event.key === "End") { event.preventDefault(); setActive(rows.length - 1); }
        else if (event.key === "Enter") { event.preventDefault(); if (active >= 0 && rows[active]) toggle(rows[active].getAttribute("data-fhsel-value")); }
        else if (event.key === "Tab") { api.close(); }
      });
    }
    el.addEventListener("keydown", function (event) {
      if (event.target === search) return;
      if (event.key === "ArrowDown") { event.preventDefault(); setActive(active < 0 ? 0 : active + 1); }
      else if (event.key === "ArrowUp") { event.preventDefault(); setActive(active < 0 ? rows.length - 1 : active - 1); }
      else if (event.key === "Enter") { event.preventDefault(); if (active >= 0 && rows[active]) toggle(rows[active].getAttribute("data-fhsel-value")); }
    });

    renderList("");
    paintSelected();

    var api = {
      el: el, anchor: anchor,
      place: function () {
        if (!el.isConnected) return;
        el.classList.remove("fhsel-up", "fhsel-right");
        var rect = anchor.getBoundingClientRect(), vh = window.innerHeight || 800, vw = window.innerWidth || 1200;
        var height = Math.min(320, Math.max(160, el.offsetHeight || 240));
        if (rect.bottom + height + 12 > vh && rect.top - height - 12 > 60) el.classList.add("fhsel-up");
        var width = el.offsetWidth || 260;
        if (rect.left + width + 8 > vw) el.classList.add("fhsel-right");
      },
      select: function (values) { apply(values); },
      close: function () {
        if (!el.isConnected) return;
        var focused = doc.activeElement;
        el.remove();
        if (host && host.classList) host.classList.remove("fhsel-host");
        if (openInstance === api) openInstance = null;
        if (conf.onClose) conf.onClose();
        if (focused && focused.isConnected && anchor && anchor.contains(focused) === false && anchor) { try { anchor.focus(); } catch (e) {} }
      }
    };
    openInstance = api;
    window.requestAnimationFrame ? window.requestAnimationFrame(function () { api.place(); if (search) { try { search.focus(); } catch (e) {} } }) : api.place();
    return api;
  }

  /* Turns a picker spec into anchored groups. People fields show the current website team first and keep
     former / differently spelled employees in a separate section instead of inventing or merging identities. */
  function splitPickerGroups(spec, key) {
    var tt = function (k, v) { return FH.i18n && FH.i18n.t ? FH.i18n.t(k, v) : k; };
    var options = (spec.options || []).map(function (o) {
      return { value: String(o.value), label: o.label || String(o.value), hint: o.hint || "", swatch: o.color || o.swatch || "" };
    });
    if (key === "website_assignee" || key === "marketerIds") {
      var current = [], other = [];
      options.forEach(function (o) {
        var hit = key === "marketerIds" ? CURRENT_MARKETERS.some(function (m) { return norm(m.name) === norm(o.label); }) : CURRENT_WEBSITE_TEAM.some(function (n) { return norm(n) === norm(o.label); });
        (hit ? current : other).push(o);
      });
      var groups = [];
      if (key === "website_assignee") {
        groups.push({ label: tt("views.peopleCurrent"), options: current });
        if (other.length) groups.push({ label: tt("views.peopleOther"), options: other });
      } else {
        groups.push({ label: tt("views.peopleMarketers"), options: current.length ? current : options });
        if (other.length) groups.push({ label: tt("views.peopleOther"), options: other });
      }
      groups.push({ label: "", options: [{ value: "", label: tt("common.unassigned"), hint: "" }] });
      return groups;
    }
    return [{ label: (spec && spec.title) || "", options: options }];
  }

  /* Compact Yes / No control for genuine boolean fields (no checkbox lists). */
  function toggleHtml(key, value, labels) {
    var on = (labels && labels.on) || "Yes", off = (labels && labels.off) || "No";
    return '<span class="fh-toggle" data-fh-toggle="' + esc(key) + '" role="group" aria-label="Toggle">' +
      '<button type="button" class="fh-toggle-btn' + (value === true ? " is-on" : "") + '" data-fh-toggle-val="true" aria-pressed="' + (value === true) + '">' + esc(on) + "</button>" +
      '<button type="button" class="fh-toggle-btn' + (value === true ? "" : " is-on") + '" data-fh-toggle-val="false" aria-pressed="' + (value !== true) + '">' + esc(off) + "</button></span>";
  }

  /* Chips shown for multi-value fields (Marketers, Website Assignees, Tags, State Status). */
  function chipsHtml(values, key) {
    if (!values || !values.length) return "";
    return '<span class="fh-chips" data-fh-chips="' + esc(key) + '">' + values.map(function (v) {
      return '<span class="fh-chip is-static"><span>' + esc(v.label || v) + "</span></span>";
    }).join("") + "</span>";
  }

  /* ---------- 2.6.7: in-place update of a rendered view ----------
     Only what changed is touched, so focus, caret, selection, scroll position, loaded images and an open picker survive a save
     or a background read. The open editor (.td-inline-form) keeps its control; just the feedback beside it is refreshed. */
  function isOverlay(n) { return n.nodeType === 1 && n.classList.contains("fhsel"); }
  function nodeKey(n) { return n.nodeType === 1 ? n.tagName + "|" + (n.id || n.getAttribute("data-key") || n.getAttribute("data-form") || "") : "#" + n.nodeType; }
  function syncNode(a, b) {
    if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
    if (a.isEqualNode(b) || a.id === "tw-expand") return;
    if (a.classList.contains("td-inline-form")) { var fa = a.querySelector(".td-inline-actions"), fb = b.querySelector(".td-inline-actions"); if (fa && fb && fa.innerHTML !== fb.innerHTML) fa.innerHTML = fb.innerHTML; return; }
    if (a === doc.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    var i, at, hosts = a.classList.contains("fhsel-host");
    for (i = a.attributes.length - 1; i >= 0; i -= 1) if (!b.hasAttribute(a.attributes[i].name)) a.removeAttribute(a.attributes[i].name);
    for (i = 0; i < b.attributes.length; i += 1) { at = b.attributes[i]; if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value); }
    if (hosts) a.classList.add("fhsel-host");
    if (a.tagName === "TEXTAREA") { a.value = b.value; return; }
    syncChildren(a, b);
  }
  function syncChildren(a, b) {
    var cur = a.firstChild, n, next, active = doc.activeElement;
    Array.prototype.slice.call(b.childNodes).forEach(function (nb) {
      while (cur && isOverlay(cur)) cur = cur.nextSibling;
      var k = nodeKey(nb), hit = cur;
      while (hit && (isOverlay(hit) || nodeKey(hit) !== k)) hit = hit.nextSibling;
      if (!hit) { a.insertBefore(nb, cur); return; }
      if (hit !== cur) {
        if (hit.nodeType === 1 && hit.contains(active)) { while (cur && cur !== hit) { next = cur.nextSibling; a.appendChild(cur); cur = next; } cur = hit.nextSibling; }   // moving a focused node would drop its focus
        else a.insertBefore(hit, cur);
      } else cur = cur.nextSibling;
      syncNode(hit, nb);
    });
    while (cur) { n = cur.nextSibling; if (!isOverlay(cur)) a.removeChild(cur); cur = n; }
  }
  function patchHtml(root, html) {
    var t = doc.createElement("template"); t.innerHTML = html;
    syncChildren(root, doc.importNode(t.content, true));
  }

  FH.fields = {
    patchHtml: patchHtml,
    version: "2.6.8",
    CURRENT_MARKETERS: CURRENT_MARKETERS, CURRENT_WEBSITE_TEAM: CURRENT_WEBSITE_TEAM,
    DEBOUNCE: DEBOUNCE, debounceFor: debounceFor,
    splitPeople: splitPeople, marketerOptions: marketerOptions, splitPickerGroups: splitPickerGroups,
    createSaveQueue: createSaveQueue,
    openPicker: openPicker, closePicker: closeOpen, toggleHtml: toggleHtml, chipsHtml: chipsHtml,
    escape: esc
  };
})(window);
