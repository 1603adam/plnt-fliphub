/**
 * PLNT FlipHub — internal messaging (private Worker only; the public customer Worker never imports this file).
 *
 * Identity and access
 *  - Every request is authenticated by the existing Cloudflare Access + role allowlist check (`authed`). There is no second
 *    login, no passphrase and no way to name another sender: the sender always comes from the verified session.
 *  - An account's stable ID is derived from its verified email. Emails are only ever returned to an administrator.
 *  - Group membership is computed on EVERY request from the current allowlist and the current account mapping, never from
 *    a stored member list, so removing or remapping an account takes effect immediately.
 *  - A conversation is authorized BEFORE anything about it is read, so previews, senders, times, unread counts, history
 *    and shared tasks of other people's conversations cannot leak. Administrators get no access to others' direct messages.
 *
 * R2 layout (private bucket, prefix messages/)
 *   messages/req/<account>/<request hash>.json   durable send reservation (create-only)
 *   messages/c/<conversation>/m/<id>.json        one immutable object per message (create-only); id sorts newest first
 *   messages/c/<conversation>/head.json          derived summary: counters, newest IDs, last preview (etag-conditional)
 *   messages/c/<conversation>/meta.json          participants of a direct conversation (create-only)
 *   messages/u/<account>/read.json, dms.json     read state and direct-conversation index of one account
 *   config/messaging-accounts.json               administrator mapping: account -> directory employee
 *
 * One object per message means concurrent sends never rewrite each other. head.json is only a summary: when an update is
 * lost it is rebuilt from the message objects the next time the conversation is opened.
 * Messages are kept until their sender deletes them; there is no automatic expiry.
 */
const PAGE_SIZE = 30;
const RECENT_MAX = 40;
const MAX_TEXT = 2000;
const GROUPS = [
  { id: "g-all", key: "all", name: "All Teams" },
  { id: "g-marketers", key: "marketers", name: "Marketers" },
  { id: "g-website", key: "website", name: "Website Team" }
];
const ACCOUNTS_KEY = "config/messaging-accounts.json";
const ID_RE = /^\d{13}-[a-f0-9]{12}$/;
const CONVERSATION_RE = /^(g-(?:all|marketers|website)|d-[a-f0-9]{24})$/;
const ACCOUNT_RE = /^u-[a-f0-9]{20}$/;
const JSON_META = { contentType: "application/json; charset=utf-8", cacheControl: "no-store" };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createMessaging(deps) {
  const { WorkerError, json, authed, assetBucket, getRoleProfiles, marketers, websiteTeam, canonicalTeamEntry, loadPeopleAliases, taskCard } = deps;
  const sendRate = new Map();

  async function hash(text, length) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, length);
  }
  const accountId = async (email) => "u-" + await hash("plnt-messaging-account:" + String(email).trim().toLowerCase(), 20);
  const directId = async (a, b) => "d-" + await hash("plnt-messaging-direct:" + [a, b].sort().join("|"), 24);

  /* ---------------- storage ---------------- */
  async function read(bucket, key) {
    const obj = await bucket.get(key);
    if (!obj) return { data: null, etag: null };
    try { return { data: JSON.parse(await obj.text()), etag: obj.etag }; } catch (err) { return { data: null, etag: obj.etag }; }
  }
  /* Atomic create: `If-None-Match: *` stores the object only when the key does not exist yet, across all isolates. */
  async function createOnly(bucket, key, data) {
    return Boolean(await bucket.put(key, JSON.stringify(data), { httpMetadata: JSON_META, onlyIf: new Headers({ "If-None-Match": "*" }) }));
  }
  /* Compare-and-swap update. The first write is create-only too, so two isolates can never overwrite each other. */
  async function swap(bucket, key, initial, mutate, attempts) {
    for (let i = 0; i < (attempts || 8); i += 1) {
      try {
        const current = await read(bucket, key);
        const data = current.data || initial();
        if (mutate(data) === false) return { ok: true, data, changed: false };
        const body = JSON.stringify(data);
        const stored = current.etag ? await bucket.put(key, body, { httpMetadata: JSON_META, onlyIf: { etagMatches: current.etag } }) : await createOnly(bucket, key, data);
        if (stored) return { ok: true, data, changed: true };
      } catch (err) { if (i + 1 >= (attempts || 8)) return { ok: false, data: null, changed: false }; }
      await sleep(25 + Math.random() * 90 * (i + 1));
    }
    return { ok: false, data: null, changed: false };
  }
  async function pool(items, size, fn) {
    const out = new Array(items.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (next < items.length) { const i = next; next += 1; out[i] = await fn(items[i], i); } }));
    return out;
  }

  /* ---------------- accounts, directory and membership ---------------- */
  function directoryEmployees() {
    return marketers.map((m) => ({ key: "m:" + m.key, name: m.name, group: "marketers" })).concat(websiteTeam.map((w) => ({ key: "t:" + w.key, name: w.name, group: "website" })));
  }
  /* The employee an account stands for. Explicit configuration only: the administrator's mapping, the allowlist's
     marketerKey / teamMemberKey, or an administrator-confirmed ClickUp ID. A display name alone never grants membership. */
  function employeeFor(profile, mapped, aliases, byKey) {
    const allowed = (e) => (e && (profile.role === "admin" || (profile.role === "marketer" && e.group === "marketers") || (profile.role === "website_team" && e.group === "website")) ? e : null);
    if (mapped && mapped.employee) return { employee: allowed(byKey.get(mapped.employee)), source: "mapping" };
    if (profile.role === "marketer" && profile.marketerKey) return { employee: allowed(byKey.get("m:" + profile.marketerKey)), source: "allowlist" };
    if (profile.role === "website_team" && profile.teamMemberKey) {
      const raw = String(profile.teamMemberKey), confirmed = aliases[raw];
      const entry = /^\d+$/.test(raw) ? (confirmed && confirmed.alias && confirmed.group !== "other" && confirmed.group !== "marketer" ? canonicalTeamEntry(confirmed.alias) : null) : byKey.has("t:" + raw.toLowerCase()) ? { key: raw.toLowerCase() } : canonicalTeamEntry(raw);
      return { employee: entry ? allowed(byKey.get("t:" + entry.key)) : null, source: "allowlist" };
    }
    return { employee: null, source: null };
  }
  async function loadAccounts(env, bucket) {
    const profiles = getRoleProfiles(env) || {};
    const byKey = new Map(directoryEmployees().map((e) => [e.key, e]));
    const mapping = ((await read(bucket, ACCOUNTS_KEY)).data || {}).accounts || {};
    const needsAliases = Object.values(profiles).some((p) => p.role === "website_team" && /^\d+$/.test(p.teamMemberKey || ""));
    const aliases = needsAliases ? await loadPeopleAliases(env) : {};
    const list = [];
    // One employee belongs to one account: should the mapping ever name the same employee twice, the earlier link holds.
    const holder = new Map();
    Object.keys(mapping).sort((a, b) => String(mapping[a].at || "").localeCompare(String(mapping[b].at || "")) || a.localeCompare(b)).forEach((id) => { const e = mapping[id] && mapping[id].employee; if (e && !holder.has(e)) holder.set(e, id); });
    for (const email of Object.keys(profiles)) {
      const p = profiles[email];
      if (["admin", "marketer", "website_team"].indexOf(p.role) < 0) continue;
      const id = await accountId(email), mine = mapping[id] && holder.get(mapping[id].employee) === id ? mapping[id] : null;
      const link = mapping[id] && !mine ? { employee: null, source: "conflict" } : employeeFor(p, mine, aliases, byKey), employee = link.employee;
      list.push({
        id, email, role: p.role, employee, source: employee ? link.source : null, active: Boolean(employee) || p.role === "admin",
        name: employee ? employee.name : (p.name || (p.role === "admin" ? "Administrator" : "Employee")),
        /* 2.6.2: an administrator of the allowlist belongs to all three official company groups, with or without a directory
           link. This is membership of the GROUPS only: direct conversations are authorized by their participants (openConversation). */
        groups: p.role === "admin" ? GROUPS.map((g) => g.id) : employee ? ["g-all", employee.group === "marketers" ? "g-marketers" : "g-website"] : []
      });
    }
    return { list, byId: new Map(list.map((a) => [a.id, a])) };
  }
  async function context(request, env, roles) {
    const user = await authed(request, env, roles);
    const bucket = assetBucket(env);
    if (!bucket) throw new WorkerError(503, "R2_NOT_CONFIGURED", "Message storage is not configured on the server.");
    const accounts = await loadAccounts(env, bucket);
    const me = accounts.byId.get(await accountId(user.email));
    if (!me) throw new WorkerError(403, "FORBIDDEN", "Access denied for this identity.");
    return { env, bucket, user, accounts, me };
  }
  function requireActive(c) {
    if (!c.me.active) throw new WorkerError(403, "MESSAGING_NOT_ACTIVATED", "This account is authorized for FlipHub but is not linked to a current employee yet. Ask the administrator to link it in Messages > Accounts.");
  }

  /* ---------------- conversations ---------------- */
  /* Returns the conversation only when the CURRENT identity may open it. Nothing is read from it before this check. */
  async function openConversation(c, id) {
    if (!CONVERSATION_RE.test(String(id || ""))) throw new WorkerError(400, "INVALID_CONVERSATION", "Unknown conversation.");
    const group = GROUPS.find((g) => g.id === id);
    if (group) {
      if (c.me.groups.indexOf(id) < 0) throw new WorkerError(403, "CONVERSATION_FORBIDDEN", "You are not a member of this group.");
      return { id, kind: "group", key: group.key, name: group.name, members: c.accounts.list.filter((a) => a.active && a.groups.indexOf(id) >= 0).map((a) => a.id) };
    }
    for (const other of c.accounts.list) {
      if (other.id !== c.me.id && await directId(c.me.id, other.id) === id) return { id, kind: "direct", name: other.name, peer: other, members: [c.me.id, other.id] };
    }
    // The other account may have left the allowlist: its former partner keeps the history, read-only.
    const meta = (await read(c.bucket, `messages/c/${id}/meta.json`)).data;
    if (!meta || !Array.isArray(meta.members) || meta.members.indexOf(c.me.id) < 0) throw new WorkerError(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
    const at = meta.members.indexOf(c.me.id) === 0 ? 1 : 0;
    return { id, kind: "direct", name: String((meta.names || [])[at] || "Former account"), peer: null, members: meta.members, closed: true };
  }
  const personName = (c, id, names) => { const a = c.accounts.byId.get(id); return a ? a.name : (names && names[id]) || "Former account"; };
  function unreadOf(c, head, seen) {
    if (!head) return 0;
    return Math.max(0, (head.count || 0) - ((head.by || {})[c.me.id] || 0) - (seen || 0));
  }
  const previewOf = (m) => (m.deleted ? "" : String(m.text || "").replace(/\s+/g, " ").slice(0, 120));
  const summaryOf = (m) => ({ id: m.id, from: m.from, at: m.at, text: previewOf(m), task: Boolean(m.task) && !m.deleted, deleted: Boolean(m.deleted) });
  function addToHead(head, m) {
    head.recent = Array.isArray(head.recent) ? head.recent : [];
    if (head.recent.some((r) => r[0] === m.id)) return false;
    head.count = (head.count || 0) + 1;
    head.by = head.by || {}; head.by[m.from] = (head.by[m.from] || 0) + 1;
    head.recent.push([m.id, m.from]);
    head.recent.sort((a, b) => (a[0] < b[0] ? -1 : 1));      // smaller ID = newer message
    head.recent = head.recent.slice(0, RECENT_MAX);
    if (head.recent[0][0] === m.id) head.last = summaryOf(m);
    head.rev = (head.rev || 0) + 1;
    return true;
  }
  const newHead = () => ({ count: 0, by: {}, recent: [], last: null, rev: 0 });

  async function summary(c, url) {
    requireActive(c);
    const seen = (await read(c.bucket, `messages/u/${c.me.id}/read.json`)).data || { seen: {} };
    const items = [];
    for (const g of GROUPS) if (c.me.groups.indexOf(g.id) >= 0) items.push({ id: g.id, kind: "group", key: g.key, name: g.name });
    const known = new Set();
    for (const a of c.accounts.list) {
      if (a.id === c.me.id) continue;
      const id = await directId(c.me.id, a.id);
      known.add(id);
      items.push({ id, kind: "direct", name: a.name, account: a.id, person: a.employee ? a.employee.key : null, active: a.active });
    }
    const index = (await read(c.bucket, `messages/u/${c.me.id}/dms.json`)).data;
    for (const id of Object.keys((index && index.conversations) || {}).slice(0, 100)) {
      if (known.has(id) || !CONVERSATION_RE.test(id)) continue;
      try { const conv = await openConversation(c, id); items.push({ id, kind: "direct", name: conv.name, account: null, person: null, active: false }); } catch (err) {}
    }
    const heads = await pool(items, 6, async (it) => (await read(c.bucket, `messages/c/${it.id}/head.json`)).data);
    const conversations = items.map((it, i) => {
      const head = heads[i], last = head && head.last;
      return Object.assign(it, { unread: unreadOf(c, head, (seen.seen || {})[it.id]), rev: (head && head.rev) || 0, started: Boolean(head && head.count), last: last ? { id: last.id, at: last.at, mine: last.from === c.me.id, from: personName(c, last.from), text: last.text, task: Boolean(last.task), deleted: Boolean(last.deleted) } : null });
    }).filter((it) => it.kind === "group" || it.started);
    conversations.sort((a, b) => String((b.last && b.last.at) || "").localeCompare(String((a.last && a.last.at) || "")) || (a.kind === b.kind ? 0 : a.kind === "group" ? -1 : 1));
    const out = { success: true, me: { id: c.me.id, name: c.me.name, person: c.me.employee ? c.me.employee.key : null, groups: c.me.groups, admin: c.me.role === "admin" }, conversations, unread: conversations.reduce((n, x) => n + x.unread, 0), delivery: "polling", serverTime: new Date().toISOString() };
    if (url.searchParams.get("full") === "1") {
      const holder = (key) => c.accounts.list.find((a) => a.active && a.employee && a.employee.key === key);
      out.directory = directoryEmployees().map((e) => { const a = holder(e.key); return { key: e.key, name: e.name, group: e.group, activated: Boolean(a), account: a && a.id !== c.me.id ? a.id : null, me: Boolean(a && a.id === c.me.id) }; })
        .concat(c.accounts.list.filter((a) => a.active && !a.employee && a.id !== c.me.id).map((a) => ({ key: "a:" + a.id, name: a.name, group: "admin", activated: true, account: a.id, me: false })));
      out.groups = GROUPS.map((g) => ({ id: g.id, key: g.key, member: c.me.groups.indexOf(g.id) >= 0, activated: c.accounts.list.filter((a) => a.active && a.groups.indexOf(g.id) >= 0).length }));
    }
    return json(out, 200);
  }

  /* ---------------- messages ---------------- */
  async function present(c, m, originals) {
    const out = { id: m.id, from: m.from, name: personName(c, m.from), mine: m.from === c.me.id, at: m.at, deleted: Boolean(m.deleted), text: m.deleted ? "" : m.text };
    if (m.deleted) return out;
    if (m.replyTo) { const o = originals && originals.get(m.replyTo); out.replyTo = { id: m.replyTo, name: o ? personName(c, o.from) : "", text: o ? previewOf(o) : "", deleted: !o || Boolean(o.deleted) }; }
    // The stored reference is only a task ID. What the card shows is decided by the VIEWER's own task permission.
    if (m.task) out.task = (await taskCard(c.env, c.user, m.task.id, m.task.market)) || { restricted: true };
    return out;
  }
  async function presentAll(c, conversation, list) {
    const originals = new Map(list.map((m) => [m.id, m]));
    const wanted = [...new Set(list.map((m) => m.replyTo).filter((id) => id && !originals.has(id)))].slice(0, PAGE_SIZE);
    (await pool(wanted, 6, async (id) => (await read(c.bucket, `messages/c/${conversation}/m/${id}.json`)).data)).forEach((m) => { if (m) originals.set(m.id, m); });
    return pool(list, 6, (m) => present(c, m, originals));
  }
  async function history(c, url) {
    requireActive(c);
    const conv = await openConversation(c, url.searchParams.get("c"));
    const headKey = `messages/c/${conv.id}/head.json`;
    const head = (await read(c.bucket, headKey)).data;
    const since = url.searchParams.get("rev");
    if (since !== null && url.searchParams.get("verify") !== "1" && head && String(head.rev || 0) === since) return json({ success: true, unchanged: true, rev: head.rev || 0 }, 200);
    const cursor = String(url.searchParams.get("cursor") || "").slice(0, 2000);
    const prefix = `messages/c/${conv.id}/m/`;
    let listed;
    try { listed = await c.bucket.list(Object.assign({ prefix, limit: PAGE_SIZE }, cursor ? { cursor } : {})); }
    catch (err) { throw new WorkerError(cursor ? 400 : 503, cursor ? "INVALID_CURSOR" : "MESSAGES_UNAVAILABLE", "The message history could not be read. Reload the conversation."); }
    // Whatever a client sends as cursor, only objects of the authorized conversation are ever opened.
    const stored = (await pool((listed.objects || []).filter((o) => o.key.startsWith(prefix)), 6, async (o) => (await read(c.bucket, o.key)).data)).filter((m) => m && ID_RE.test(m.id));
    let rev = (head && head.rev) || 0;
    if (!cursor) {
      // The message objects are authoritative. Repair a summary that missed an update (no write when nothing is missing).
      const have = new Set(((head && head.recent) || []).map((r) => r[0]));
      const lost = stored.filter((m) => !have.has(m.id) && !(head && (head.recent || []).length >= RECENT_MAX && m.id > head.recent[head.recent.length - 1][0]));
      if (lost.length) { const fixed = await swap(c.bucket, headKey, newHead, (h) => lost.slice().reverse().map((m) => addToHead(h, m)).some(Boolean)); if (fixed.ok) rev = fixed.data.rev; }
    }
    return json({
      success: true, rev,
      conversation: { id: conv.id, kind: conv.kind, key: conv.key || null, name: conv.name, closed: Boolean(conv.closed) || Boolean(conv.kind === "direct" && conv.peer && !conv.peer.active), person: conv.peer && conv.peer.employee ? conv.peer.employee.key : null, participants: conv.members.map((id) => ({ id, name: personName(c, id), me: id === c.me.id })) },
      messages: (await presentAll(c, conv.id, stored)).reverse(), cursor: listed.truncated ? listed.cursor : null
    }, 200);
  }
  function cleanText(value) {
    return String(value === undefined || value === null ? "" : value).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b\u202a-\u202e\u2066-\u2069]/g, "").replace(/\n{4,}/g, "\n\n\n").trim();
  }
  async function send(c, body) {
    requireActive(c);
    const requestId = String(body.requestId || "");
    if (!/^[A-Za-z0-9_-]{12,80}$/.test(requestId)) throw new WorkerError(400, "REQUEST_ID_REQUIRED", "A valid message request ID is required so a retry cannot send the message twice.");
    let target = body.conversation;
    if (!target && body.to) {
      const other = ACCOUNT_RE.test(String(body.to)) ? c.accounts.byId.get(String(body.to)) : null;
      if (!other || !other.active || other.id === c.me.id) throw new WorkerError(404, "ACCOUNT_NOT_ACTIVATED", "This employee does not have an activated FlipHub account yet.");
      target = await directId(c.me.id, other.id);
    }
    const conv = await openConversation(c, target);
    if (conv.closed || (conv.kind === "direct" && !conv.peer.active)) throw new WorkerError(409, "CONVERSATION_CLOSED", "The other account is no longer active, so this conversation is read-only.");
    const text = cleanText(body.text);
    if (text.length > MAX_TEXT) throw new WorkerError(413, "MESSAGE_TOO_LONG", `A message can contain up to ${MAX_TEXT} characters.`);
    let task = null;
    if (body.task && body.task.id) {
      const market = body.task.market === "SG" ? "SG" : "MY";
      const card = /^[A-Za-z0-9_-]{1,80}$/.test(String(body.task.id)) ? await taskCard(c.env, c.user, String(body.task.id), market) : null;
      if (!card) throw new WorkerError(404, "TASK_NOT_FOUND", "This task does not exist or you may not share it.");
      task = { id: card.id, market };
    }
    if (!text && !task) throw new WorkerError(400, "MESSAGE_EMPTY", "Write a message or attach a task.");
    let replyTo = null;
    if (body.replyTo) {
      replyTo = String(body.replyTo);
      if (!ID_RE.test(replyTo) || !(await read(c.bucket, `messages/c/${conv.id}/m/${replyTo}.json`)).data) throw new WorkerError(404, "REPLY_NOT_FOUND", "The message you are replying to was not found in this conversation.");
    }
    const now = Date.now(), recent = (sendRate.get(c.me.id) || []).filter((t) => now - t < 60000);
    if (recent.length >= 40) throw new WorkerError(429, "MESSAGE_RATE_LIMIT", "Too many messages in one minute. Please wait a moment.");
    recent.push(now); sendRate.set(c.me.id, recent);

    /* 1. Durable reservation (create-only). It fixes the message ID and time for this request, in every isolate. It is
          never deleted: if the outcome below is unknown, the retry finds it and completes the SAME message. */
    const requestHash = await hash(c.me.id + "|" + requestId, 40);
    const bodyHash = await hash(JSON.stringify([conv.id, text, task, replyTo]), 24);
    const reservationKey = `messages/req/${c.me.id}/${requestHash}.json`;
    let slot = { id: String(9999999999999 - now).padStart(13, "0") + "-" + requestHash.slice(0, 12), c: conv.id, at: new Date(now).toISOString(), body: bodyHash };
    try {
      if (!(await createOnly(c.bucket, reservationKey, slot))) {
        const earlier = (await read(c.bucket, reservationKey)).data;
        if (!earlier || !ID_RE.test(earlier.id)) throw new Error("reservation unreadable");
        if (earlier.c !== conv.id || earlier.body !== bodyHash) throw new WorkerError(409, "REQUEST_ID_REUSED", "This request ID was already used for a different message.");
        slot = earlier;
      }
    } catch (err) {
      if (err instanceof WorkerError) throw err;
      throw new WorkerError(503, "MESSAGE_NOT_SENT", "The message could not be stored. Retry: it will not be sent twice.");
    }
    if (conv.kind === "direct") {
      const names = conv.members.map((id) => personName(c, id));
      try {
        if (await createOnly(c.bucket, `messages/c/${conv.id}/meta.json`, { members: conv.members, names, at: slot.at })) {
          for (const id of conv.members) await swap(c.bucket, `messages/u/${id}/dms.json`, () => ({ conversations: {} }), (d) => { if (d.conversations[conv.id]) return false; d.conversations[conv.id] = slot.at; return true; });
        }
      } catch (err) { throw new WorkerError(503, "MESSAGE_NOT_SENT", "The conversation could not be opened. Retry: the message will not be sent twice."); }
    }
    /* 2. The message itself: create-only under its reserved ID, so a repeated or concurrent attempt cannot duplicate it. */
    const key = `messages/c/${conv.id}/m/${slot.id}.json`;
    let message = { v: 1, id: slot.id, c: conv.id, from: c.me.id, at: slot.at, text, task, replyTo }, duplicate = false;
    try {
      if (!(await createOnly(c.bucket, key, message))) { const stored = (await read(c.bucket, key)).data; if (!stored) throw new Error("unreadable"); message = stored; duplicate = true; }
    } catch (err) { throw new WorkerError(503, "SEND_UNCERTAIN", "The server could not confirm the message. Retry: it will not be sent twice."); }
    /* 3. Summary. A lost update is repaired when the conversation is opened; the message itself is already safe. */
    const head = await swap(c.bucket, `messages/c/${conv.id}/head.json`, newHead, (h) => addToHead(h, message));
    return json({ success: true, duplicate, conversation: conv.id, message: (await presentAll(c, conv.id, [message]))[0], rev: head.ok ? head.data.rev : null, summaryDelayed: !head.ok }, duplicate ? 200 : 201);
  }
  async function markRead(c, body) {
    requireActive(c);
    const conv = await openConversation(c, body.conversation);
    const id = String(body.id || "");
    if (!ID_RE.test(id)) throw new WorkerError(400, "INVALID_MESSAGE", "Unknown message.");
    const head = (await read(c.bucket, `messages/c/${conv.id}/head.json`)).data;
    if (!head) return json({ success: true, unread: 0 }, 200);
    const others = (head.count || 0) - ((head.by || {})[c.me.id] || 0);
    const value = Math.max(0, others - (head.recent || []).filter((r) => r[0] < id && r[1] !== c.me.id).length);
    const saved = await swap(c.bucket, `messages/u/${c.me.id}/read.json`, () => ({ seen: {} }), (d) => { d.seen = d.seen || {}; if ((d.seen[conv.id] || 0) >= value) return false; d.seen[conv.id] = value; return true; });
    if (!saved.ok) throw new WorkerError(503, "READ_STATE_BUSY", "The read state could not be saved. It will be retried.");
    return json({ success: true, unread: Math.max(0, others - (saved.data.seen[conv.id] || 0)) }, 200);
  }
  async function remove(c, body) {
    requireActive(c);
    const conv = await openConversation(c, body.conversation);
    const id = String(body.id || "");
    if (!ID_RE.test(id)) throw new WorkerError(400, "INVALID_MESSAGE", "Unknown message.");
    const key = `messages/c/${conv.id}/m/${id}.json`, current = await read(c.bucket, key);
    if (!current.data) throw new WorkerError(404, "MESSAGE_NOT_FOUND", "Message not found.");
    if (current.data.from !== c.me.id) throw new WorkerError(403, "NOT_YOUR_MESSAGE", "Only the sender can delete a message.");
    if (!current.data.deleted) {
      const tombstone = { v: 1, id, c: conv.id, from: c.me.id, at: current.data.at, text: "", task: null, replyTo: null, deleted: new Date().toISOString() };
      if (!(await c.bucket.put(key, JSON.stringify(tombstone), { httpMetadata: JSON_META, onlyIf: { etagMatches: current.etag } }))) throw new WorkerError(409, "MESSAGE_CHANGED", "The message changed at the same moment. Try again.");
    }
    const head = await swap(c.bucket, `messages/c/${conv.id}/head.json`, newHead, (h) => { h.rev = (h.rev || 0) + 1; if (h.last && h.last.id === id) h.last = Object.assign({}, h.last, { text: "", task: false, deleted: true }); return true; });
    return json({ success: true, deleted: id, rev: head.ok ? head.data.rev : null }, 200);
  }

  /* ---------------- account onboarding (administrator) ---------------- */
  function accountsBody(c) {
    const taken = new Set(c.accounts.list.filter((a) => a.employee).map((a) => a.employee.key));
    return { success: true, accounts: c.accounts.list.map((a) => ({ id: a.id, email: a.email, role: a.role, name: a.name, employee: a.employee ? a.employee.key : null, source: a.source, active: a.active, me: a.id === c.me.id })), employees: directoryEmployees().map((e) => Object.assign({ activated: taken.has(e.key) }, e)) };
  }
  async function accounts(c, request) {
    if (request.method === "PUT") {
      const body = await request.json().catch(() => ({}));
      const account = ACCOUNT_RE.test(String(body.id || "")) ? c.accounts.byId.get(String(body.id)) : null;
      if (!account) throw new WorkerError(404, "ACCOUNT_NOT_FOUND", "Only accounts on the FlipHub allowlist can be linked.");
      const wanted = body.employee ? directoryEmployees().find((e) => e.key === String(body.employee)) : null;
      if (body.employee && !wanted) throw new WorkerError(400, "EMPLOYEE_NOT_FOUND", "Choose a current employee from the directory.");
      if (wanted && account.role !== "admin" && (account.role === "marketer") !== (wanted.group === "marketers")) throw new WorkerError(409, "ROLE_MISMATCH", "The account's role does not belong to this employee's team. Correct the role in the allowlist first.");
      const holder = wanted && c.accounts.list.find((a) => a.id !== account.id && a.employee && a.employee.key === wanted.key);
      if (holder) throw new WorkerError(409, "EMPLOYEE_ALREADY_LINKED", `${wanted.name} is already linked to another account.`);
      /* The check above is repeated INSIDE the atomic update: two administrators linking at the same moment both pass the
         first check, but only one of them can win the compare-and-swap for this employee. */
      let taken = false;
      const saved = await swap(c.bucket, ACCOUNTS_KEY, () => ({ version: 1, accounts: {} }), (d) => {
        d.accounts = d.accounts || {};
        taken = Boolean(wanted) && Object.keys(d.accounts).some((id) => id !== account.id && d.accounts[id] && d.accounts[id].employee === wanted.key);
        if (taken) return false;
        if (wanted) d.accounts[account.id] = { employee: wanted.key, at: new Date().toISOString(), by: c.me.id }; else delete d.accounts[account.id];
        return true;
      });
      if (taken) throw new WorkerError(409, "EMPLOYEE_ALREADY_LINKED", `${wanted.name} was just linked to another account.`);
      if (!saved.ok) throw new WorkerError(503, "STORAGE_BUSY", "The mapping could not be saved. Try again.");
      c.accounts = await loadAccounts(c.env, c.bucket);
    }
    return json(accountsBody(c), 200);
  }

  return async function handleMessages(request, env, url) {
    const action = url.pathname.replace(/^\/api\/fh\/private\/messages\/?/, ""), method = request.method.toUpperCase();
    if (action === "accounts" && (method === "GET" || method === "PUT")) return accounts(await context(request, env, ["admin"]), request);
    const c = await context(request, env);
    if (method === "GET" && action === "summary") return summary(c, url);
    if (method === "GET" && action === "history") return history(c, url);
    if (method === "POST") {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") throw new WorkerError(400, "INVALID_BODY", "A JSON body is required.");
      if (action === "send") return send(c, body);
      if (action === "read") return markRead(c, body);
      if (action === "delete") return remove(c, body);
    }
    throw new WorkerError(method === "GET" ? 404 : 405, method === "GET" ? "NOT_FOUND" : "METHOD_NOT_ALLOWED", "Endpoint not approved.");
  };
}
