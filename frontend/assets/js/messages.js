/* PLNT FlipHub 2.6.0 — internal messages: background unread badge, conversation list, conversation view, task sharing and
   administrator account linking. Delivery uses bounded adaptive polling (never described as realtime). Nothing private is
   written to browser storage: messages live in memory only and in the private R2 bucket on the server. */
(function (window) {
  "use strict";
  var FH = (window.FH = window.FH || {});
  var U = FH.util;
  function t(key, vars) { return FH.i18n.t(key, vars); }
  function esc(v) { return U.escapeHtml(v); }
  var API = "/private/messages/";
  function get(path) { return FH.data.request(API + path, { timeoutMs: 15000, noRetry: true }); }
  function post(path, body) { return FH.data.request(API + path, { method: "POST", body: body, timeoutMs: 20000, noRetry: true }); }
  function newRequestId() { return window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : "m-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 14) + Math.random().toString(36).slice(2, 8); }

  /* ---------------- shared service: summary polling and the sidebar badge ---------------- */
  var svc = { state: null, error: null, unread: 0, timer: null, started: false, listeners: [], pageOpen: false, lastAt: 0, inflight: null, input: Date.now() };
  /* Polling is bounded by real use: nothing frequent while the tab is hidden, and much slower after ten idle minutes. */
  var idle = function () { return Date.now() - svc.input > 10 * 60000; };
  function emit() { svc.listeners.slice().forEach(function (fn) { try { fn(svc); } catch (e) {} }); }
  function badgeText() { return svc.unread > 99 ? "99+" : String(svc.unread); }
  function paintBadge() {
    document.querySelectorAll("[data-msg-badge]").forEach(function (el) {
      el.hidden = !svc.unread; el.textContent = badgeText();
      el.setAttribute("aria-label", t("msg.unreadCount", { n: svc.unread }));
    });
  }
  function delay() {
    if (document.visibilityState === "hidden") return 300000;
    if (idle()) return 180000;
    return svc.pageOpen ? 20000 : 45000;
  }
  function schedule(ms) { clearTimeout(svc.timer); if (svc.started) svc.timer = setTimeout(function () { refresh(false); }, ms === undefined ? delay() : ms); }
  function refresh(full) {
    if (svc.inflight) return svc.inflight;
    svc.inflight = get("summary" + (full || !svc.state ? "?full=1" : "")).then(function (res) {
      var before = svc.state, known = Object.create(null);
      if (before) before.conversations.forEach(function (c) { known[c.id] = c.last ? c.last.id : ""; });
      if (!res.directory && before) { res.directory = before.directory; res.groups = before.groups; }
      svc.state = res; svc.error = null; svc.unread = res.unread || 0; svc.lastAt = Date.now();
      if (before && !svc.pageOpen) {
        var fresh = res.conversations.filter(function (c) { return c.unread && c.last && !c.last.mine && known[c.id] !== c.last.id; })[0];
        if (fresh) U.toast(t("msg.newFrom", { name: fresh.last.from, where: conversationName(fresh) }), "ok");
      }
      paintBadge(); emit();
      return res;
    }).catch(function (err) {
      svc.error = err;
      if (err && (err.code === "MESSAGING_NOT_ACTIVATED" || err.status === 403)) { svc.unread = 0; paintBadge(); }
      emit(); throw err;
    }).finally(function () { svc.inflight = null; schedule(); });
    return svc.inflight;
  }
  function start() {
    if (svc.started) return;
    svc.started = true;
    ["pointerdown", "keydown", "focus"].forEach(function (type) { window.addEventListener(type, function () { var was = idle(); svc.input = Date.now(); if (was) refresh(false).catch(function () {}); }, { capture: true, passive: true }); });
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible" && Date.now() - svc.lastAt > 8000) refresh(false).catch(function () {}); else schedule(); });
    refresh(false).catch(function () {});
  }
  function conversationName(c) { return c.kind === "group" ? t("msg.group." + c.key) : c.name; }
  /* Portfolio and task pages use the same canonical keys as the directory: "m:helmi", "t:arisha". */
  function hrefFor(person, task, market) {
    var q = {};
    if (person) q.to = person;
    if (task) { q.share = task; if (market) q.market = market; }
    return U.buildUrl("messages.html", q);
  }
  FH.messages = {
    start: start, refresh: refresh, hrefFor: hrefFor, paintBadge: paintBadge,
    badgeHtml: function () { return '<span class="nav-badge" data-msg-badge' + (svc.unread ? "" : " hidden") + ' aria-label="' + esc(t("msg.unreadCount", { n: svc.unread })) + '">' + badgeText() + "</span>"; }
  };

  /* ---------------- page ---------------- */
  function dayKey(iso) { var d = new Date(iso); return d.getFullYear() + "-" + d.getMonth() + "-" + d.getDate(); }
  function dayLabel(iso) {
    var d = new Date(iso), now = new Date(), y = new Date(now.getTime() - 86400000);
    if (dayKey(iso) === dayKey(now.toISOString())) return t("msg.today");
    if (dayKey(iso) === dayKey(y.toISOString())) return t("msg.yesterday");
    return U.formatDate(d.toISOString());
  }
  function clock(iso) { try { return new Date(iso).toLocaleTimeString(FH.i18n.getLang() === "bm" ? "ms-MY" : "en-GB", { hour: "2-digit", minute: "2-digit" }); } catch (e) { return U.formatTime(iso); } }
  function linkify(text) {
    return esc(text).replace(/https?:\/\/[^\s<]+/g, function (u) { return '<a class="link break" href="' + u + '" target="_blank" rel="noopener noreferrer">' + u + "</a>"; }).replace(/\n/g, "<br>");
  }

  function mount(root, ctx) {
    var st = { q: "", open: null, conv: null, list: [], rev: null, cursor: null, loading: false, error: null, older: false, drafts: Object.create(null), reply: null, share: null, pending: [], timer: null, quiet: 0, checks: 0, accounts: null, accountsOpen: false, notice: null, alive: true };
    svc.pageOpen = true;

    root.innerHTML = '<div class="msg-page"><div class="page-head"><div class="page-title-block"><h2 class="page-title">' + esc(t("page.messages")) + '</h2><span class="result-count">' + esc(t("msg.polling")) + '</span></div><div class="page-actions" id="msg-actions"></div></div>' +
      '<section id="msg-accounts" class="panel" hidden></section>' +
      '<div class="msg-layout" id="msg-layout"><aside class="msg-side panel" aria-label="' + esc(t("msg.conversations")) + '"><label class="search msg-search"><span class="sr-only">' + esc(t("msg.search")) + "</span>" + U.icon("search", "icon-sm") + '<input type="search" id="msg-q" autocomplete="off" placeholder="' + esc(t("msg.search")) + '"></label><div class="msg-list" id="msg-list"></div></aside>' +
      '<section class="msg-main panel" id="msg-main" aria-live="off"></section></div></div>';
    var listEl = root.querySelector("#msg-list"), mainEl = root.querySelector("#msg-main"), layout = root.querySelector("#msg-layout"), accEl = root.querySelector("#msg-accounts");

    function person(key) { return ((svc.state && svc.state.directory) || []).filter(function (p) { return p.key === key; })[0] || null; }
    function convByAccount(id) { return ((svc.state && svc.state.conversations) || []).filter(function (c) { return c.account === id; })[0] || null; }

    /* ---- left column ---- */
    function renderList() {
      var s = svc.state;
      if (!s) {
        listEl.innerHTML = svc.error ? '<p class="panel-empty">' + esc(errorText(svc.error)) + "</p>" : U.skeletonRows(5);
        return;
      }
      var q = st.q.trim().toLowerCase();
      var match = function (name) { return !q || String(name).toLowerCase().indexOf(q) >= 0; };
      function row(c) {
        var active = st.open && st.open.id === c.id, last = c.last;
        var text = !last ? t("msg.noMessages") : last.deleted ? t("msg.deleted") : (last.mine ? t("msg.you") : c.kind === "group" ? last.from : "") + (last.mine || c.kind === "group" ? ": " : "") + (last.text || (last.task ? t("msg.sharedTask") : ""));
        return '<button type="button" class="msg-row' + (active ? " is-active" : "") + (c.unread ? " is-unread" : "") + '" data-open="' + esc(c.id) + '"' + (active ? ' aria-current="true"' : "") + '><span class="avatar">' + (c.kind === "group" ? U.icon("users", "icon-sm") : esc(U.initials(c.name))) + '</span><span class="msg-row-b"><span class="msg-row-t"><strong class="truncate">' + esc(conversationName(c)) + '</strong><span class="t-meta">' + (last ? esc(dayKey(last.at) === dayKey(new Date().toISOString()) ? clock(last.at) : U.formatDate(last.at)) : "") + '</span></span><span class="msg-row-t"><span class="t-meta truncate">' + esc(text) + "</span>" + (c.unread ? '<span class="count-pill" aria-label="' + esc(t("msg.unreadCount", { n: c.unread })) + '">' + (c.unread > 99 ? "99+" : c.unread) + "</span>" : "") + "</span></span></button>";
      }
      function section(label, html) { return html ? '<div class="msg-sec">' + esc(label) + "</div>" + html : ""; }
      var groups = s.conversations.filter(function (c) { return c.kind === "group" && match(conversationName(c)); });
      var direct = s.conversations.filter(function (c) { return c.kind === "direct" && match(c.name); });
      var talking = Object.create(null); s.conversations.forEach(function (c) { if (c.account) talking[c.account] = 1; });
      var people = (s.directory || []).filter(function (p) { return !p.me && match(p.name) && !(p.account && talking[p.account]); });
      listEl.innerHTML = section(t("msg.groups"), groups.map(row).join("")) + section(t("msg.direct"), direct.map(row).join("")) +
        section(t("msg.people"), people.map(function (p) {
          return '<button type="button" class="msg-row msg-person' + (st.open && st.open.person === p.key ? " is-active" : "") + (p.activated ? "" : " is-inactive") + '" data-person="' + esc(p.key) + '"><span class="avatar">' + esc(U.initials(p.name)) + '</span><span class="msg-row-b"><strong class="truncate">' + esc(p.name) + '</strong><span class="t-meta">' + esc(t("msg.team." + p.group)) + " · " + esc(p.activated ? t("msg.startChat") : t("msg.notActivated")) + "</span></span></button>";
        }).join("")) || '<p class="panel-empty">' + esc(t("msg.noMatch")) + "</p>";
    }

    /* ---- right column ---- */
    function errorText(err) {
      if (!err) return "";
      var key = "msg.err." + err.code, txt = t(key);
      return txt !== key ? txt : err.message || U.errText(err);
    }
    function emptyMain(icon, title, copy) { mainEl.innerHTML = '<div class="empty msg-empty">' + U.icon(icon) + "<h2>" + esc(title) + "</h2><p>" + esc(copy) + "</p></div>"; }
    function renderMain() {
      layout.classList.toggle("has-open", Boolean(st.open));
      if (svc.error && !svc.state) {
        var inactive = svc.error.code === "MESSAGING_NOT_ACTIVATED";
        mainEl.innerHTML = '<div class="empty msg-empty" data-state="' + (inactive ? "not-activated" : "unavailable") + '">' + U.icon(inactive ? "lock" : "wifiOff") + "<h2>" + esc(t(inactive ? "msg.inactiveTitle" : "msg.unavailableTitle")) + "</h2><p>" + esc(errorText(svc.error)) + "</p>" + (inactive ? "" : '<button type="button" class="btn btn-primary" data-retry-all>' + esc(t("common.retry")) + "</button>") + "</div>";
        return;
      }
      if (!st.open) { emptyMain("message", t("msg.pickTitle"), st.share ? t("msg.pickShare") : t("msg.pickCopy")); return; }
      if (st.open.inactive) {
        mainEl.innerHTML = headHtml(st.open.name, t("msg.team." + st.open.group)) + '<div class="empty msg-empty" data-state="person-not-activated">' + U.icon("lock") + "<h2>" + esc(t("msg.personInactive", { name: st.open.name })) + "</h2><p>" + esc(t("msg.personInactiveCopy")) + "</p></div>";
        return;
      }
      var closed = st.conv && st.conv.closed;
      mainEl.innerHTML = headHtml(st.open.name, participants()) + '<div class="msg-scroll" id="msg-scroll" tabindex="0" role="log" aria-label="' + esc(st.open.name) + '"></div>' +
        (closed ? '<p class="msg-closed t-meta">' + esc(t("msg.closed")) + "</p>" : '<form class="msg-composer" id="msg-form"><div id="msg-attach"></div><div class="msg-compose-row"><textarea class="textarea" id="msg-text" rows="1" maxlength="2000" placeholder="' + esc(t("msg.write")) + '" aria-label="' + esc(t("msg.write")) + '"></textarea><button type="submit" class="btn btn-primary" id="msg-send">' + U.icon("send", "icon-sm") + "<span>" + esc(t("msg.send")) + "</span></button></div></form>");
      var ta = mainEl.querySelector("#msg-text");
      if (ta) { ta.value = st.drafts[st.open.id] || ""; grow(ta); }
      renderAttach(); renderMessages(true);
    }
    function headHtml(name, sub) { return '<header class="msg-head"><button type="button" class="icon-btn msg-back" data-back-list aria-label="' + esc(t("common.back")) + '">' + U.icon("arrowLeft", "icon-sm") + '</button><span class="avatar">' + (st.open.kind === "group" ? U.icon("users", "icon-sm") : esc(U.initials(name))) + '</span><div class="min-w-0"><h3 class="truncate">' + esc(name) + '</h3><span class="t-meta truncate" id="msg-people">' + esc(sub) + "</span></div></header>"; }
    function participants() {
      if (!st.conv) return "";
      if (st.conv.kind === "direct") return t("msg.directNote");
      return st.conv.participants.map(function (p) { return p.me ? t("msg.you") : p.name; }).join(", ");
    }
    function renderAttach() {
      var el = mainEl.querySelector("#msg-attach"); if (!el) return;
      var html = "";
      if (st.reply) html += '<div class="msg-attach"><span class="min-w-0"><strong>' + esc(t("msg.replyingTo", { name: st.reply.mine ? t("msg.you") : st.reply.name })) + '</strong><span class="t-meta truncate">' + esc(st.reply.text || t("msg.sharedTask")) + '</span></span><button type="button" class="icon-btn" data-clear-reply aria-label="' + esc(t("common.cancel")) + '">' + U.icon("x", "icon-sm") + "</button></div>";
      if (st.share) {
        var task = FH.data.getTaskById(st.share.id);
        html += '<div class="msg-attach" data-share-preview><span class="min-w-0"><strong class="truncate">' + esc(task ? task.name : t("msg.sharedTask")) + '</strong><span class="t-meta">' + esc(t("msg.willShare")) + '</span></span><button type="button" class="icon-btn" data-clear-share aria-label="' + esc(t("common.cancel")) + '">' + U.icon("x", "icon-sm") + "</button></div>";
      }
      el.innerHTML = html;
    }
    function taskCard(task) {
      if (!task || task.restricted) return '<div class="msg-task is-restricted">' + U.icon("lock", "icon-sm") + "<span>" + esc(t("msg.taskRestricted")) + "</span></div>";
      var thumb = U.sameOriginPath(task.thumb || "");
      return '<div class="msg-task"><span class="thumb' + (thumb ? "" : " thumb-ph is-neutral") + '">' + (thumb ? '<img src="' + esc(thumb) + '" alt="" loading="lazy" data-hero-img>' : U.icon("image", "icon-sm")) + '</span><span class="min-w-0"><a class="msg-task-name" href="' + esc(U.buildUrl("task-details.html", { id: task.id, market: task.market })) + '">' + esc(task.name) + '</a><span class="row-xs row-wrap">' + U.statusPill(task.status, task.status_color) + '<span class="chip">' + esc(task.market) + '</span><a class="link t-meta" href="' + esc(U.buildUrl("task-details.html", { id: task.id, market: task.market })) + '">' + esc(t("msg.openTask")) + "</a>" + (task.preview ? '<a class="link t-meta" href="' + esc(U.buildUrl("preview.html", { id: task.id, market: task.market })) + '">' + esc(t("nav.preview")) + "</a>" : "") + "</span></span></div>";
    }
    function bubble(m, prev) {
      var head = !prev || prev.from !== m.from || dayKey(prev.at) !== dayKey(m.at) || Date.parse(m.at) - Date.parse(prev.at) > 300000;
      return '<article class="msg-item' + (m.mine ? " is-mine" : "") + (m.failed ? " is-failed" : m.sending ? " is-sending" : "") + '" data-mid="' + esc(m.id) + '">' + (head ? '<div class="msg-meta"><strong>' + esc(m.mine ? t("msg.you") : m.name) + '</strong><time datetime="' + esc(m.at) + '">' + esc(clock(m.at)) + "</time></div>" : "") +
        '<div class="msg-bubble">' + (m.deleted ? '<em class="t-meta">' + esc(t("msg.deleted")) + "</em>" :
          (m.replyTo ? '<div class="msg-quote"><strong>' + esc(m.replyTo.name || "") + "</strong><span>" + esc(m.replyTo.deleted ? t("msg.deleted") : m.replyTo.text || t("msg.sharedTask")) + "</span></div>" : "") + (m.text ? '<div class="msg-text">' + linkify(m.text) + "</div>" : "") + (m.task ? taskCard(m.task) : "")) + "</div>" +
        (m.sending ? '<div class="msg-state t-meta">' + esc(t("msg.sending")) + "</div>" : m.failed ? '<div class="msg-state"><span>' + esc(m.failed) + '</span><button type="button" class="btn btn-xs btn-secondary" data-retry-send="' + esc(m.requestId) + '">' + esc(t("common.retry")) + '</button><button type="button" class="btn btn-xs btn-ghost" data-drop-send="' + esc(m.requestId) + '">' + esc(t("msg.discard")) + "</button></div>" :
          m.deleted ? "" : '<div class="msg-tools"><button type="button" class="btn btn-xs btn-ghost" data-reply="' + esc(m.id) + '">' + esc(t("msg.reply")) + "</button>" + (m.mine ? '<button type="button" class="btn btn-xs btn-ghost" data-delete="' + esc(m.id) + '">' + esc(t("msg.delete")) + "</button>" : "") + "</div>") + "</article>";
    }
    /* Only the message list is redrawn: the composer (and what is being typed) is never touched by polling. */
    function renderMessages(toEnd) {
      var box = mainEl.querySelector("#msg-scroll"); if (!box) return;
      var atEnd = toEnd || box.scrollHeight - box.scrollTop - box.clientHeight < 60, fromBottom = box.scrollHeight - box.scrollTop;
      if (st.loading && !st.list.length) { box.innerHTML = U.skeletonRows(4); return; }
      if (st.error && !st.list.length) { box.innerHTML = '<div class="empty msg-empty">' + U.icon("wifiOff") + "<h2>" + esc(t("msg.loadFailed")) + "</h2><p>" + esc(errorText(st.error)) + '</p><button type="button" class="btn btn-primary" data-retry-open>' + esc(t("common.retry")) + "</button></div>"; return; }
      var all = st.list.concat(st.pending.filter(function (p) { return st.open && p.conversation === st.open.id; }));
      var html = st.cursor ? '<div class="msg-more"><button type="button" class="btn btn-sm btn-secondary" data-older' + (st.older ? " disabled" : "") + ">" + esc(t("msg.older")) + "</button></div>" : "", day = "";
      all.forEach(function (m, i) {
        if (dayKey(m.at) !== day) { day = dayKey(m.at); html += '<div class="msg-day"><span>' + esc(dayLabel(m.at)) + "</span></div>"; }
        html += bubble(m, all[i - 1]);
      });
      box.innerHTML = html || '<div class="empty msg-empty">' + U.icon("message") + "<h2>" + esc(t("msg.noMessages")) + "</h2><p>" + esc(t("msg.firstMessage")) + "</p></div>";
      box.scrollTop = atEnd ? box.scrollHeight : box.scrollHeight - fromBottom;
    }
    function grow(ta) { ta.style.height = "auto"; ta.style.height = Math.min(150, Math.max(38, ta.scrollHeight + 2)) + "px"; }

    /* ---- loading and polling the open conversation ---- */
    function merge(page) {
      var seen = Object.create(null), out = [];
      st.list.concat(page).forEach(function (m) { if (seen[m.id] !== undefined) out[seen[m.id]] = m; else { seen[m.id] = out.length; out.push(m); } });
      out.sort(function (a, b) { return a.id < b.id ? 1 : a.id > b.id ? -1 : 0; });      // smaller ID = newer
      return out;
    }
    function load(verify) {
      if (!st.open || st.open.inactive) return Promise.resolve();
      var id = st.open.id;
      return get("history?c=" + encodeURIComponent(id) + (st.rev !== null ? "&rev=" + st.rev : "") + (verify ? "&verify=1" : "")).then(function (res) {
        if (!st.alive || !st.open || st.open.id !== id) return;
        st.error = null;
        if (res.unchanged) { st.quiet += 1; return; }
        var first = st.conv === null, before = st.list.length ? st.list[st.list.length - 1].id : "";
        st.loading = false; st.rev = res.rev; st.conv = res.conversation; st.list = merge(res.messages);
        if (first) st.cursor = res.cursor;
        var newest = st.list.length ? st.list[st.list.length - 1].id : "";
        st.quiet = newest !== before ? 0 : st.quiet + 1;
        if (first) renderMain(); else { var p = mainEl.querySelector("#msg-people"); if (p) p.textContent = participants(); renderMessages(false); }
        if (newest && newest !== before) seen(newest);
      }).catch(function (err) {
        if (!st.alive || !st.open || st.open.id !== id) return;
        if (FH.data.isAuthError && FH.data.isAuthError(err) && err.status === 401) return;
        st.loading = false; st.error = err;
        if (err.status === 403 || err.status === 404) { st.list = []; st.conv = null; }      // access was removed: show nothing
        renderMessages(false);
      }).finally(function () { tick(); });
    }
    function tick() {
      clearTimeout(st.timer);
      if (!st.alive || !st.open || st.open.inactive || !svc.pageOpen || document.visibilityState === "hidden") return;   // resumes when visible
      var ms = idle() ? 60000 : st.quiet < 10 ? 4000 : st.quiet < 30 ? 10000 : 25000;
      st.timer = setTimeout(function () { st.checks += 1; load(st.checks % 12 === 0); }, ms);
    }
    function seen(id) {
      if (document.visibilityState === "hidden" || !st.open) return;
      var conv = st.open.id;
      post("read", { conversation: conv, id: id }).then(function (res) {
        if (!svc.state) return;
        svc.state.conversations.forEach(function (c) { if (c.id === conv) { svc.unread = Math.max(0, svc.unread - c.unread + res.unread); c.unread = res.unread; } });
        paintBadge(); renderList();
      }).catch(function () {});
    }
    function open(target, focus) {
      if (st.open && !st.open.inactive) keepDraft();
      if (st.open && target && st.open.id === target.id && !target.inactive) return;
      clearTimeout(st.timer);
      Object.assign(st, { open: target, conv: null, list: [], rev: null, cursor: null, error: null, reply: null, quiet: 0, loading: Boolean(target && !target.inactive) });
      renderMain(); renderList();
      ctx.replaceQuery(target ? (target.person ? { to: target.person } : { c: target.id }) : {});
      if (target && !target.inactive) load(false);
      if (focus) { var ta = mainEl.querySelector("#msg-text"); if (ta) ta.focus(); }
    }
    function openPerson(key, focus) {
      var p = person(key);
      if (!p) { U.toast(t("msg.unknownPerson"), "warn"); return; }
      if (p.me) { U.toast(t("msg.thatsYou"), "warn"); return; }
      if (!p.activated) { open({ id: "x:" + key, kind: "direct", name: p.name, group: p.group, person: key, inactive: true }); return; }
      var c = convByAccount(p.account);
      if (c) { open({ id: c.id, kind: "direct", name: c.name, person: key, to: p.account }, focus); return; }
      // A direct conversation exists on the server only after its first message; its ID comes back with that message.
      if (st.open && !st.open.inactive) keepDraft();
      clearTimeout(st.timer);
      Object.assign(st, { open: { id: "new:" + p.account, kind: "direct", name: p.name, person: key, to: p.account, fresh: true }, conv: { kind: "direct", participants: [], closed: false }, list: [], rev: null, cursor: null, error: null, reply: null, loading: false });
      renderMain(); renderList(); ctx.replaceQuery({ to: key });
      if (focus) { var ta = mainEl.querySelector("#msg-text"); if (ta) ta.focus(); }
    }
    function keepDraft() { var ta = mainEl.querySelector("#msg-text"); if (ta && st.open) st.drafts[st.open.id] = ta.value; }

    /* ---- sending ---- */
    function submit() {
      var ta = mainEl.querySelector("#msg-text"); if (!ta || !st.open) return;
      var text = ta.value.trim();
      if (!text && !st.share) return;
      var item = { requestId: newRequestId(), id: "p-" + Date.now(), conversation: st.open.id, mine: true, from: "me", name: "", at: new Date().toISOString(), text: text, sending: true, replyTo: st.reply ? { id: st.reply.id, name: st.reply.mine ? t("msg.you") : st.reply.name, text: st.reply.text } : null, task: null, share: st.share, to: st.open.fresh ? st.open.to : null };
      if (st.share) { var task = FH.data.getTaskById(st.share.id); item.task = task ? { id: task.id, name: task.name, status: task.status, status_color: task.status_color, market: st.share.market, thumb: "" } : { restricted: true }; }
      st.pending.push(item);
      ta.value = ""; st.drafts[st.open.id] = ""; st.reply = null; st.share = null; grow(ta); renderAttach(); renderMessages(true); ta.focus();
      deliver(item);
    }
    /* A retry reuses the item's original request ID, so an uncertain send can never appear twice. */
    function deliver(item) {
      item.sending = true; item.failed = ""; renderMessages(false);
      var body = { requestId: item.requestId, text: item.text, replyTo: item.replyTo ? item.replyTo.id : undefined, task: item.share || undefined };
      if (item.to) body.to = item.to; else body.conversation = item.conversation;
      post("send", body).then(function (res) {
        st.pending = st.pending.filter(function (p) { return p !== item; });
        if (st.open && st.open.id === item.conversation) {
          if (st.open.fresh) { st.open.id = res.conversation; st.open.fresh = false; st.pending.forEach(function (p) { if (p.conversation === item.conversation) { p.conversation = res.conversation; p.to = null; } }); }
          st.list = merge([res.message]); st.quiet = 0; renderMessages(true); load(res.summaryDelayed === true);   // a delayed summary is repaired at once
        }
        refresh(false).catch(function () {});
      }).catch(function (err) { item.sending = false; item.failed = errorText(err) || t("msg.sendFailed"); renderMessages(false); });
    }

    /* ---- administrator: link authorized accounts to directory employees ---- */
    function renderAccounts() {
      var btn = root.querySelector("#msg-actions"), admin = ctx.user.role === "admin";
      btn.innerHTML = admin ? '<button type="button" class="btn btn-secondary btn-sm" data-accounts aria-expanded="' + st.accountsOpen + '">' + U.icon("users", "icon-sm") + "<span>" + esc(t("msg.accounts")) + "</span></button>" : "";
      accEl.hidden = !(admin && st.accountsOpen);
      if (accEl.hidden) return;
      var a = st.accounts;
      accEl.innerHTML = '<div class="panel-head"><h3>' + esc(t("msg.accounts")) + '</h3></div><div class="panel-body stack-8"><p class="t-meta">' + esc(t("msg.accountsCopy")) + "</p>" + (!a ? U.skeletonRows(2) : '<div class="msg-acc-list">' + a.accounts.map(function (x) {
        var opts = a.employees.filter(function (e) { return x.role === "admin" || (x.role === "marketer") === (e.group === "marketers"); });
        return '<div class="msg-acc"><span class="min-w-0"><strong class="truncate">' + esc(x.email) + '</strong><span class="t-meta">' + esc(FH.auth.roleLabel(x.role)) + " · " + esc(x.active ? t("msg.activated") : t("msg.notActivated")) + '</span></span><select class="select" data-link="' + esc(x.id) + '" aria-label="' + esc(t("msg.linkTo", { name: x.email })) + '"><option value="">' + esc(t("msg.notLinked")) + "</option>" + opts.map(function (e) { return '<option value="' + esc(e.key) + '"' + (x.employee === e.key ? " selected" : "") + (e.activated && x.employee !== e.key ? " disabled" : "") + ">" + esc(e.name) + "</option>"; }).join("") + "</select></div>";
      }).join("") + "</div>") + "</div>";
    }

    /* ---- events ---- */
    function onClick(e) {
      var b;
      if ((b = e.target.closest("[data-open]"))) { var c = svc.state.conversations.filter(function (x) { return x.id === b.getAttribute("data-open"); })[0]; if (c) open({ id: c.id, kind: c.kind, name: conversationName(c), person: c.person || null, to: c.account || null }, window.innerWidth >= 760); return; }
      if ((b = e.target.closest("[data-person]"))) { openPerson(b.getAttribute("data-person"), window.innerWidth >= 760); return; }
      if (e.target.closest("[data-back-list]")) { open(null); return; }
      if (e.target.closest("[data-older]")) {
        if (st.older) return; st.older = true;
        var id = st.open.id;
        get("history?c=" + encodeURIComponent(id) + "&verify=1&cursor=" + encodeURIComponent(st.cursor)).then(function (res) { if (st.open && st.open.id === id) { st.list = merge(res.messages); st.cursor = res.cursor; } }).catch(function (err) { U.toast(errorText(err), "error"); }).finally(function () { st.older = false; renderMessages(false); });
        return;
      }
      if ((b = e.target.closest("[data-reply]"))) { st.reply = st.list.filter(function (m) { return m.id === b.getAttribute("data-reply"); })[0] || null; renderAttach(); var ta = mainEl.querySelector("#msg-text"); if (ta) ta.focus(); return; }
      if (e.target.closest("[data-clear-reply]")) { st.reply = null; renderAttach(); return; }
      if (e.target.closest("[data-clear-share]")) { st.share = null; renderAttach(); return; }
      if ((b = e.target.closest("[data-delete]"))) {
        if (!window.confirm(t("msg.deleteConfirm"))) return;
        var mid = b.getAttribute("data-delete");
        post("delete", { conversation: st.open.id, id: mid }).then(function () { st.list.forEach(function (m) { if (m.id === mid) { m.deleted = true; m.text = ""; m.task = null; m.replyTo = null; } }); renderMessages(false); refresh(false).catch(function () {}); }).catch(function (err) { U.toast(errorText(err), "error"); });
        return;
      }
      if ((b = e.target.closest("[data-retry-send]"))) { var it = st.pending.filter(function (p) { return p.requestId === b.getAttribute("data-retry-send"); })[0]; if (it) deliver(it); return; }
      if ((b = e.target.closest("[data-drop-send]"))) { st.pending = st.pending.filter(function (p) { return p.requestId !== b.getAttribute("data-drop-send"); }); renderMessages(false); return; }
      if (e.target.closest("[data-retry-open]")) { st.error = null; st.loading = true; renderMessages(false); load(false); return; }
      if (e.target.closest("[data-retry-all]")) { refresh(true).catch(function () {}); return; }
      if (e.target.closest("[data-accounts]")) { st.accountsOpen = !st.accountsOpen; renderAccounts(); if (st.accountsOpen) get("accounts").then(function (r) { st.accounts = r; renderAccounts(); }).catch(function (err) { U.toast(errorText(err), "error"); }); }
    }
    function onChange(e) {
      var sel = e.target.closest && e.target.closest("[data-link]"); if (!sel) return;
      sel.disabled = true;
      FH.data.request(API + "accounts", { method: "PUT", body: { id: sel.getAttribute("data-link"), employee: sel.value || null }, noRetry: true }).then(function (r) { st.accounts = r; U.toast(t("common.saved"), "ok"); refresh(true).catch(function () {}); }).catch(function (err) { U.toast(errorText(err), "error"); }).finally(renderAccounts);
    }
    function onInput(e) {
      if (e.target.id === "msg-q") { st.q = e.target.value; renderList(); return; }
      if (e.target.id === "msg-text") { grow(e.target); if (st.open) st.drafts[st.open.id] = e.target.value; }
    }
    function onKey(e) { if (e.target.id === "msg-text" && e.key === "Enter" && !e.shiftKey && !e.isComposing && window.innerWidth >= 760) { e.preventDefault(); submit(); } }
    function onSubmit(e) { if (e.target.id === "msg-form") { e.preventDefault(); submit(); } }
    var onVisible = function () { if (document.visibilityState === "visible" && svc.pageOpen && st.open && !st.open.inactive) { st.quiet = 0; load(false); } };
    document.addEventListener("visibilitychange", onVisible);
    root.addEventListener("click", onClick); root.addEventListener("change", onChange); root.addEventListener("input", onInput); root.addEventListener("keydown", onKey); root.addEventListener("submit", onSubmit);

    var routed = false;
    function route(params) {
      var share = params && params.get("share"), to = params && params.get("to"), c = params && params.get("c");
      if (share) { st.share = { id: U.cleanId(share), market: params.get("market") === "SG" ? "SG" : "MY" }; if (ctx.requireData) ctx.requireData().then(renderAttach).catch(function () {}); }
      if (!svc.state) return;
      routed = true;
      if (to) openPerson(to, false);
      else if (c) { var conv = svc.state.conversations.filter(function (x) { return x.id === c; })[0]; if (conv) open({ id: conv.id, kind: conv.kind, name: conversationName(conv), person: conv.person || null, to: conv.account || null }); }
      if (st.share) { renderAttach(); if (!st.open) renderMain(); }
    }
    var lastParams = ctx.params;
    function onService() { if (!st.alive) return; renderList(); if (!routed) route(lastParams); if (!st.open) renderMain(); }
    svc.listeners.push(onService);
    renderList(); renderMain(); renderAccounts();
    if (svc.state) route(lastParams);
    refresh(true).catch(function () {});

    return {
      onShow: function (params) { svc.pageOpen = true; lastParams = params; if (params && (params.get("to") || params.get("share") || params.get("c"))) route(params); refresh(true).catch(function () {}); if (st.open) load(false); },
      onHide: function () { keepDraft(); svc.pageOpen = false; clearTimeout(st.timer); schedule(); },
      onLang: function () { keepDraft(); root.querySelector(".page-title").textContent = t("page.messages"); root.querySelector("#msg-q").placeholder = t("msg.search"); renderAccounts(); renderList(); renderMain(); },
      destroy: function () { st.alive = false; document.removeEventListener("visibilitychange", onVisible); svc.pageOpen = false; clearTimeout(st.timer); svc.listeners = svc.listeners.filter(function (fn) { return fn !== onService; }); schedule(); }
    };
  }

  var pages = FH.pages = FH.pages || {};
  pages.messages = { title: "page.messages", mount: mount, keepAlive: true };
})(window);
