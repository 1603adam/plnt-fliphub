/**
 * PLNT FlipHub 2.0 — Read-only ClickUp API intermediary + protected employee assets (Cloudflare Worker).
 * Preserves the existing Worker name (plnt-fliphub-api), ClickUp secrets and Cloudflare Access configuration.
 * Never returns the ClickUp token, PW fields, raw ClickUp responses, or unreviewed free-text.
 * ClickUp operations are GET-only. Only POST /api/fh/private/hero/cache writes to optional R2 storage.
 */

const SERVICE = "plnt-fliphub-api";
const CLICKUP_BASE = "https://api.clickup.com/api/v2";
const MAX_RETRIES = 2;
const CLICKUP_TIMEOUT_MS = 12000;
const FIELD_CACHE_MS = 5 * 60 * 1000;
const JWKS_CACHE_MS = 5 * 60 * 1000;
const ALLOWED_ROLES = ["marketer", "website_team", "admin"];
function normalizeRole(role) {
  const r = String(role || "").trim().toLowerCase();
  return r === "website" ? "website_team" : r;
}

const FIELD_IDS = {
  myLink: "62c70ebf-ad13-4033-9565-2b7b9d55ece8",
  sgLink: "c3503026-d79e-483a-8fcc-7d4b8f0213bb",
  sku: "7915277c-adc5-43c2-a449-538584dbd235",
  websiteAssignee: "09af1db2-8f93-4e6a-9d1a-475327449ae2",
  productCost: "e3cb61b5-8ae6-4b8d-abd5-e9fb4b7dd45e",
  stateStatus: "b9ec92ca-c44b-46ed-a7e2-0e091e8837e3",
  niche: "b56febf1-bb14-46b9-9f34-b5ca588f6500",
  totalVariants: "7bf68410-9c27-4421-b1bd-dd16f658f032",
  tiktokLink: "232bc7ed-fcdd-4e9e-b87f-45421536097f",
  remarks: "2c139322-08d4-42b5-ac19-d7b9e604d94f",
  pixelOrderForm: "f8eb532c-af93-458d-bbad-9e176d15530b"
};
const HTML_ORDER_FORM_NAMES = ["html order form", "html-order form", "html order forms", "html_order_form", "html_order_forms"];
const SENSITIVE_FIELD_NAME = /(^|[^a-z])(pw|pwd|pass(word)?|passcode|login|credential|token|secret|api[_ -]?key|cookie|auth|private key)([^a-z]|$)/i;

const KNOWN_MARKETERS = [
  { key: "helmi", name: "Helmi", usernames: ["helmi"] },
  { key: "qisaidi", name: "Qi Saidi", usernames: ["qisaidi", "qisaidi"] },
  { key: "zulalif", name: "Zul Alif", usernames: ["zulalif"] },
  { key: "akhmal", name: "Akhmal", usernames: ["akhmal"] }
];
const DEFAULT_IMAGE_HOSTS = ["cdn.luxana.app", "db.luxana.my"];

const EMPLOYEE_ROLES = ["marketer", "website_team", "admin"];
const PRIVATE_PAGE_ROLES = {
  "/dashboard.html": EMPLOYEE_ROLES, "/websites.html": EMPLOYEE_ROLES,
  "/tasks.html": EMPLOYEE_ROLES, "/task-details.html": EMPLOYEE_ROLES,
  "/preview.html": EMPLOYEE_ROLES, "/compare.html": EMPLOYEE_ROLES, "/qa.html": EMPLOYEE_ROLES,
  "/team.html": EMPLOYEE_ROLES, "/resources.html": EMPLOYEE_ROLES, "/settings.html": EMPLOYEE_ROLES,
  "/integration.html": ["admin"], "/assets.html": ["admin"]
};
const PRIVATE_ASSETS = new Set([
  "/assets/js/dashboard.js", "/assets/js/qa.js", "/assets/js/workspace-extra.js"
]);

const fieldCache = new Map();
const workflowCache = new Map();
let jwksCache = { domain: "", keys: [], at: 0 };
let marketerCache = { at: 0, mapping: null, config: null };
let assetCache = { at: 0, heroes: new Map(), thumbnails: new Map(), truncated: false };

class WorkerError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status || 500; this.code = code || "INTERNAL_ERROR"; }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const normalizeName = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
function escapeHtml(v) { return String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function securityHeaders(extra) {
  return Object.assign({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" }, extra || {});
}
function json(data, status, extra) {
  return new Response(JSON.stringify(data), { status: status || 200, headers: securityHeaders(Object.assign({ "Content-Type": "application/json; charset=utf-8" }, extra || {})) });
}
function jsonError(status, code, message) {
  return json({ success: false, code, error: message || code }, status);
}
function htmlError(status, title, message) {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} — PLNT FlipHub</title><style>body{margin:0;font-family:Inter,system-ui,sans-serif;background:#F4F7F5;color:#14251D;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px}main{max-width:520px;background:#fff;border:1px solid #D7E3DA;border-radius:18px;padding:32px;text-align:center}h1{font-size:22px;margin:0 0 10px}p{color:#465B4E;line-height:1.55;margin:0 0 18px}a{display:inline-block;margin:4px;padding:10px 16px;border-radius:9px;background:#123D2B;color:#fff;text-decoration:none;font-weight:600;font-size:14px}a.secondary{background:#fff;color:#14251D;border:1px solid #BFD1C5}</style></head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><a href="/index.html">Public catalogue</a><a class="secondary" href="/login.html">Employee access</a></main></body></html>`;
  return new Response(html, { status, headers: securityHeaders({ "Content-Type": "text/html; charset=utf-8" }) });
}

/* ---------------- access JWT verification ---------------- */
function getAccessConfig(env) {
  const team = String(env.CF_ACCESS_TEAM_DOMAIN || env.TEAM_DOMAIN || env.ACCESS_TEAM_DOMAIN || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "").toLowerCase();
  const aud = String(env.CF_ACCESS_AUD || env.POLICY_AUD || env.ACCESS_AUD || "").trim();
  return { teamDomain: team, aud };
}
function getCookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return "";
}
function b64urlToBytes(str) {
  const norm = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = "=".repeat((4 - (norm.length % 4)) % 4);
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}
async function getJwks(teamDomain) {
  const now = Date.now();
  if (jwksCache.domain === teamDomain && jwksCache.keys.length && now - jwksCache.at < JWKS_CACHE_MS) return jwksCache.keys;
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`, { headers: { Accept: "application/json" }, cf: { cacheTtl: 300, cacheEverything: true } });
  if (!res.ok) throw new WorkerError(503, "ACCESS_VERIFICATION_FAILED", "Unable to retrieve Cloudflare Access signing keys.");
  const data = await res.json();
  const keys = Array.isArray(data.keys) ? data.keys : [];
  if (!keys.length) throw new WorkerError(503, "ACCESS_VERIFICATION_FAILED", "No Access signing keys returned.");
  jwksCache = { domain: teamDomain, keys, at: now };
  return keys;
}
async function verifyAccessJwt(request, env) {
  const cfg = getAccessConfig(env);
  if (!cfg.teamDomain || !cfg.aud) return { ok: false, status: 503, code: "ACCESS_NOT_CONFIGURED", error: "Cloudflare Access verification is not configured on the server." };
  const token = request.headers.get("Cf-Access-Jwt-Assertion") || getCookie(request, "CF_Authorization");
  if (!token) return { ok: false, status: 401, code: "UNAUTHORIZED", error: "Cloudflare Access authentication is required." };
  try {
    const parts = String(token).split(".");
    if (parts.length !== 3) throw new Error("Malformed");
    const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0])));
    const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1])));
    if (!header || header.alg !== "RS256" || !header.kid) throw new Error("Unsupported algorithm");
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== "number" || payload.exp < now) throw new Error("Expired");
    if (payload.nbf !== undefined && payload.nbf > now + 60) throw new Error("Not yet valid");
    const expectedIss = `https://${cfg.teamDomain}`;
    if (String(payload.iss || "").replace(/\/+$/, "") !== expectedIss) throw new Error("Issuer mismatch");
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (aud.indexOf(cfg.aud) < 0) throw new Error("Audience mismatch");
    const keys = await getJwks(cfg.teamDomain);
    const jwk = keys.find((k) => String(k.kid) === String(header.kid));
    if (!jwk) throw new Error("Signing key not found");
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const signature = b64urlToBytes(parts[2]);
    const data = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, data);
    if (!valid) throw new Error("Invalid signature");
    const email = String(payload.email || "").trim().toLowerCase();
    if (!email) throw new Error("Email claim missing");
    return { ok: true, email, payload };
  } catch (err) {
    if (err instanceof WorkerError) return { ok: false, status: err.status, code: err.code, error: err.message };
    return { ok: false, status: 403, code: "FORBIDDEN", error: "Cloudflare Access token verification failed." };
  }
}
function getRoleProfiles(env) {
  const raw = env.FLIPHUB_EMPLOYEE_ROLES || env.EMPLOYEE_ROLES_JSON;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const map = {};
    for (const [email, value] of Object.entries(parsed)) {
      const key = String(email || "").trim().toLowerCase();
      if (!key) continue;
      if (typeof value === "string") { map[key] = { role: normalizeRole(value), name: "", marketerKey: "", teamMemberKey: "" }; }
      else if (value && typeof value === "object") {
        map[key] = { role: normalizeRole(value.role), name: String(value.name || ""), marketerKey: String(value.marketerKey || value.marketer_key || ""), teamMemberKey: String(value.teamMemberKey || value.team_member_key || "") };
      }
    }
    return Object.keys(map).length ? map : null;
  } catch (err) { return null; }
}
async function authorize(request, env, allowedRoles) {
  const jwt = await verifyAccessJwt(request, env);
  if (!jwt.ok) return jwt;
  const profiles = getRoleProfiles(env);
  if (!profiles) return { ok: false, status: 403, code: "ROLES_NOT_CONFIGURED", error: "Employee role allowlist is not configured on the server." };
  const profile = profiles[jwt.email];
  if (!profile || ALLOWED_ROLES.indexOf(profile.role) < 0) return { ok: false, status: 403, code: "FORBIDDEN", error: "Access denied for this identity." };
  const roles = allowedRoles && allowedRoles.length ? allowedRoles : ALLOWED_ROLES;
  if (roles.indexOf(profile.role) < 0) return { ok: false, status: 403, code: "FORBIDDEN", error: "Role is not permitted for this resource." };
  return { ok: true, user: { email: jwt.email, name: profile.name || jwt.email.split("@")[0], role: profile.role, marketerKey: profile.marketerKey || "", teamMemberKey: profile.teamMemberKey || "" } };
}

/* ---------------- URL helpers ---------------- */
function approvedDomains(env) {
  const raw = env.APPROVED_DOMAINS || "kedaisini.com,grabsini.com,ordersini.co";
  return String(raw).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}
function approvedImageHosts(env) {
  const raw = env.APPROVED_IMAGE_HOSTS || DEFAULT_IMAGE_HOSTS.join(",");
  return String(raw).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}
function hostMatches(host, domains) { return domains.some((d) => host === d || host.endsWith("." + d)); }
function parseUrl(raw) {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    if (u.username || u.password) return null;
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u;
  } catch (err) { return null; }
}
function isApprovedWebsiteUrl(raw, env) {
  const u = parseUrl(raw); if (!u) return false;
  if (u.port && u.port !== "80" && u.port !== "443") return false;
  return hostMatches(u.hostname.toLowerCase().replace(/\.$/, ""), approvedDomains(env));
}
function isEmbeddableUrl(raw, env) {
  const u = parseUrl(raw); if (!u) return false;
  if (u.protocol !== "https:") return false;
  if (u.port && u.port !== "443") return false;
  return hostMatches(u.hostname.toLowerCase().replace(/\.$/, ""), approvedDomains(env));
}
function isApprovedImageUrl(raw, env) {
  const u = parseUrl(raw); if (!u) return false;
  if (u.protocol !== "https:") return false;
  if (u.port && u.port !== "443") return false;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  return hostMatches(host, approvedDomains(env)) || hostMatches(host, approvedImageHosts(env));
}
function sanitizeCompanyUrl(raw, env) {
  const u = parseUrl(raw); if (!u) return null;
  if (!isApprovedWebsiteUrl(u.toString(), env)) return null;
  return u.toString();
}
function httpsCandidateFrom(raw, env) {
  const safe = sanitizeCompanyUrl(raw, env); if (!safe) return null;
  const u = new URL(safe);
  if (u.protocol === "https:") return u.toString();
  u.protocol = "https:"; if (u.port === "80") u.port = "";
  return u.toString();
}
function safeHttpsWebsiteUrl(raw, env) {
  const safe = sanitizeCompanyUrl(raw, env); if (!safe) return "";
  return isEmbeddableUrl(safe, env) ? safe : "";
}

/* ---------------- ClickUp read-only requests ---------------- */
async function clickupFetch(env, path) {
  if (!env.CLICKUP_API_TOKEN) throw new WorkerError(503, "TOKEN_NOT_CONFIGURED", "ClickUp token is not configured on the Worker.");
  if (!env.CLICKUP_LIST_ID) throw new WorkerError(503, "LIST_NOT_CONFIGURED", "ClickUp List ID is not configured on the Worker.");
  let lastCode = "UPSTREAM_ERROR", lastStatus = 502;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CLICKUP_TIMEOUT_MS);
    try {
      const res = await fetch(`${CLICKUP_BASE}${path}`, { method: "GET", headers: { Authorization: env.CLICKUP_API_TOKEN, Accept: "application/json" }, signal: ctrl.signal });
      clearTimeout(timer);
      if (res.status === 429) {
        lastCode = "RATE_LIMITED"; lastStatus = 429;
        if (attempt < MAX_RETRIES) { const ra = Number(res.headers.get("Retry-After")) || attempt + 1; await sleep(Math.min(ra * 1000, 5000)); continue; }
        throw new WorkerError(429, "RATE_LIMITED", "ClickUp rate limit reached. Retry shortly.");
      }
      if (res.status === 401 || res.status === 403) throw new WorkerError(502, "CLICKUP_AUTH_FAILED", "ClickUp authorization failed.");
      if (res.status === 404) throw new WorkerError(404, "NOT_FOUND", "The configured ClickUp list or task was not found.");
      if (res.status >= 500) {
        lastCode = "UPSTREAM_ERROR"; lastStatus = 502;
        if (attempt < MAX_RETRIES) { await sleep(400 * Math.pow(2, attempt)); continue; }
        throw new WorkerError(502, "UPSTREAM_ERROR", "ClickUp request failed.");
      }
      if (!res.ok) throw new WorkerError(502, "UPSTREAM_ERROR", "ClickUp request failed.");
      const data = await res.json();
      return data;
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof WorkerError) throw err;
      lastCode = "UPSTREAM_TIMEOUT"; lastStatus = 504;
      if (attempt < MAX_RETRIES) { await sleep(400 * Math.pow(2, attempt)); continue; }
      throw new WorkerError(504, "UPSTREAM_TIMEOUT", "ClickUp request timed out.");
    }
  }
  throw new WorkerError(lastStatus, lastCode, "ClickUp request failed.");
}
async function getFieldInfo(env) {
  const listId = String(env.CLICKUP_LIST_ID || "");
  const cached = fieldCache.get(listId);
  if (cached && Date.now() - cached.at < FIELD_CACHE_MS) return cached;
  const data = await clickupFetch(env, `/list/${encodeURIComponent(listId)}/field`);
  const fields = Array.isArray(data.fields) ? data.fields : [];
  const map = new Map();
  for (const field of fields) {
    if (!field || !field.id) continue;
    map.set(String(field.id), field);
  }
  const htmlField = fields.find((field) => field && field.name && !SENSITIVE_FIELD_NAME.test(String(field.name)) && HTML_ORDER_FORM_NAMES.indexOf(normalizeName(field.name)) >= 0) || null;
  const info = { at: Date.now(), fields, map, htmlOrderFormId: htmlField ? String(htmlField.id) : null };
  fieldCache.set(listId, info);
  return info;
}
async function getWorkflowInfo(env, force = false) {
  const listId = String(env.CLICKUP_LIST_ID || "");
  const cached = workflowCache.get(listId);
  if (!force && cached && Date.now() - cached.at < FIELD_CACHE_MS) return cached;
  const data = await clickupFetch(env, `/list/${encodeURIComponent(listId)}`);
  const statuses = (Array.isArray(data.statuses) ? data.statuses : []).map((item, index) => ({
    id: String(item.id || index),
    status: safeText(item.status || item.name, 80) || "UNKNOWN",
    color: /^#[0-9a-fA-F]{6}$/.test(item.color || "") ? item.color : "",
    orderindex: safeNumber(item.orderindex) !== null ? safeNumber(item.orderindex) : index,
    type: safeText(item.type, 40) || "custom"
  })).sort((a, b) => a.orderindex - b.orderindex);
  const info = { at: Date.now(), statuses };
  workflowCache.set(listId, info);
  return info;
}
function safeText(value, maxLength) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > (maxLength || 200) ? trimmed.slice(0, maxLength || 200) : trimmed;
}
function safeNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function safeIsoFromMs(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const d = new Date(n);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
function cleanUser(user) {
  if (!user) return null;
  if (typeof user === "string" || typeof user === "number") return { id: String(user), username: "", name: "" };
  return { id: user.id !== undefined && user.id !== null ? String(user.id) : "", username: safeText(user.username, 80) || "", name: safeText(user.name, 120) || safeText(user.username, 80) || "" };
}
function resolveFieldValue(cf, def) {
  if (!cf) return null;
  const value = cf.value;
  if (value === null || value === undefined || value === "") return null;
  const type = String((cf && cf.type) || (def && def.type) || "");
  const options = (def && def.type_config && Array.isArray(def.type_config.options) ? def.type_config.options : null) || (cf && cf.type_config && Array.isArray(cf.type_config.options) ? cf.type_config.options : null) || [];
  if (type === "drop_down") {
    const option = options.find((o) => String(o.orderindex) === String(value) || String(o.id) === String(value));
    if (!option) return null;
    return safeText(option.name || option.label, 120);
  }
  if (type === "labels") {
    if (!Array.isArray(value)) return null;
    const labels = value.map((id) => options.find((o) => String(o.id) === String(id))).filter(Boolean).map((o) => safeText(o.label || o.name, 80)).filter(Boolean);
    return labels.length ? labels.join(", ") : null;
  }
  if (type === "users") {
    const arr = Array.isArray(value) ? value : [value];
    const users = arr.map(cleanUser).filter(Boolean).filter((u) => u.id || u.username || u.name);
    return users.length ? users : null;
  }
  if (type === "checkbox") return value === true || value === "true" || value === 1 || value === "1";
  if (type === "number" || type === "currency") return safeNumber(value);
  if (type === "date") return safeIsoFromMs(value);
  if (typeof value === "string") return safeText(value, 240);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const parts = value.map((v) => (typeof v === "object" && v ? safeText(v.name || v.label || v.username || v.value, 80) : safeText(v, 80))).filter(Boolean);
    return parts.length ? parts.join(", ") : null;
  }
  return null;
}
function getFieldValue(task, fieldId, fieldInfo) {
  if (!fieldId) return null;
  const fields = Array.isArray(task.custom_fields) ? task.custom_fields : [];
  const cf = fields.find((f) => f && String(f.id) === String(fieldId));
  if (!cf) return null;
  const def = fieldInfo.map.get(String(fieldId));
  return resolveFieldValue(cf, def);
}
function formStateValue(task, fieldId, fieldInfo) {
  if (!fieldId) return null;
  const fields = Array.isArray(task.custom_fields) ? task.custom_fields : [];
  const cf = fields.find((f) => f && String(f.id) === String(fieldId));
  if (!cf) return null;
  const value = resolveFieldValue(cf, fieldInfo.map.get(String(fieldId)));
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map((v) => (typeof v === "object" ? safeText(v.name || v.label || v.username, 80) : safeText(v, 80))).filter(Boolean).join(", ") || null;
  const str = String(value).trim();
  if (/^https?:\/\//i.test(str)) return "Configured";
  if (/^(true|yes|active|enabled|1)$/i.test(str)) return "Yes";
  if (/^(false|no|inactive|disabled|0)$/i.test(str)) return "No";
  return safeText(str, 140);
}
async function getMarketerMapping(env, force = false) {
  if (!force && marketerCache.mapping && Date.now() - marketerCache.at < FIELD_CACHE_MS) return marketerCache.mapping;
  let custom = null;
  if (env.MARKETER_USERS_JSON) {
    try { custom = JSON.parse(env.MARKETER_USERS_JSON); } catch (err) { custom = null; }
  }
  const bucket = assetBucket(env);
  if (bucket) {
    try {
      const stored = await bucket.get("config/marketer-users.json");
      if (stored) custom = JSON.parse(await stored.text());
    } catch (err) { /* fall back to dashboard configuration */ }
  }
  marketerCache = { at: Date.now(), mapping: custom || {}, config: null };
  return marketerCache.mapping;
}
async function getMarketerConfig(env, force = false) {
  if (!force && marketerCache.config && Date.now() - marketerCache.at < FIELD_CACHE_MS) return marketerCache.config;
  const custom = await getMarketerMapping(env, force);
  const config = KNOWN_MARKETERS.map((m) => {
    let ids = [];
    if (custom) {
      if (Array.isArray(custom)) {
        const hit = custom.find((x) => x && (x.key === m.key || normalizeName(x.name) === normalizeName(m.name)));
        if (hit) ids = (Array.isArray(hit.ids) ? hit.ids : [hit.id]).filter((v) => v !== undefined && v !== null && v !== "").map(String);
      } else if (custom[m.key] !== undefined) {
        const val = custom[m.key];
        ids = (Array.isArray(val) ? val : [val]).filter((v) => v !== undefined && v !== null && v !== "").map(String);
      }
    }
    return { key: m.key, name: m.name, usernames: m.usernames, ids };
  });
  marketerCache.config = config;
  marketerCache.at = Date.now();
  return config;
}
async function identifyMarketer(task, env) {
  const config = await getMarketerConfig(env);
  const assignees = Array.isArray(task.assignees) ? task.assignees : [];
  const matched = [];
  for (const a of assignees) {
    const id = a && a.id !== undefined && a.id !== null ? String(a.id) : "";
    const username = normalizeName(a && (a.username || a.name));
    const name = normalizeName(a && a.name);
    for (const m of config) {
      let method = "";
      if (m.ids.length && id && m.ids.indexOf(id) >= 0) method = "user_id";
      else if (username && m.usernames.indexOf(username) >= 0) method = "username";
      else if (name && (normalizeName(m.name) === name || m.usernames.indexOf(name) >= 0)) method = "name";
      if (method) matched.push({ key: m.key, name: m.name, username: safeText(a.username, 80) || "", id, method });
    }
  }
  const unique = [];
  const seen = new Set();
  for (const m of matched) { const k = `${m.key}:${m.id}:${m.username}`; if (seen.has(k)) continue; seen.add(k); unique.push(m); }
  if (unique.length === 1) return { marketer: unique[0], matched: unique };
  return { marketer: null, matched: unique };
}
async function normalizeEmployeeTask(task, fieldInfo, env) {
  if (!task || task.id === undefined || task.id === null) return null;
  const statusRaw = task.status && task.status.status !== undefined ? String(task.status.status).trim() : "";
  const marketerInfo = await identifyMarketer(task, env);
  const taskAssignees = (Array.isArray(task.assignees) ? task.assignees : []).map(cleanUser).filter(Boolean);
  const websiteRaw = getFieldValue(task, FIELD_IDS.websiteAssignee, fieldInfo);
  const websiteAssignees = Array.isArray(websiteRaw) ? websiteRaw.map(cleanUser).filter(Boolean) : (websiteRaw ? [cleanUser(websiteRaw)].filter(Boolean) : []);
  const nicheValue = getFieldValue(task, FIELD_IDS.niche, fieldInfo);
  const stateValue = getFieldValue(task, FIELD_IDS.stateStatus, fieldInfo);
  const variantsValue = getFieldValue(task, FIELD_IDS.totalVariants, fieldInfo);
  const skuValue = getFieldValue(task, FIELD_IDS.sku, fieldInfo);
  const costValue = getFieldValue(task, FIELD_IDS.productCost, fieldInfo);
  const statusColor = task.status && /^#[0-9a-fA-F]{6}$/.test(task.status.color || "") ? task.status.color : "";
  return {
    id: String(task.id),
    name: safeText(task.name, 240) || "",
    status: statusRaw || "UNKNOWN",
    status_color: statusColor,
    status_type: safeText(task.status && task.status.type, 40) || "custom",
    marketer: marketerInfo.marketer,
    matched_marketers: marketerInfo.matched,
    task_assignees: taskAssignees,
    website_assignees: websiteAssignees,
    my_link: sanitizeCompanyUrl(getFieldValue(task, FIELD_IDS.myLink, fieldInfo), env),
    sg_link: sanitizeCompanyUrl(getFieldValue(task, FIELD_IDS.sgLink, fieldInfo), env),
    sku: skuValue === null ? null : safeText(skuValue, 120),
    product_cost: typeof costValue === "number" ? costValue : safeNumber(costValue),
    niche: nicheValue === null ? null : (Array.isArray(nicheValue) ? nicheValue.map((v) => (typeof v === "object" ? v.name || v.label : v)).filter(Boolean).join(", ") : safeText(nicheValue, 120)),
    state_status: stateValue === null ? null : (Array.isArray(stateValue) ? stateValue.map((v) => (typeof v === "object" ? v.name || v.label : v)).filter(Boolean).join(", ") : safeText(stateValue, 120)),
    total_variants: variantsValue === null ? null : (typeof variantsValue === "number" ? variantsValue : safeText(variantsValue, 80)),
    html_order_form: formStateValue(task, fieldInfo.htmlOrderFormId, fieldInfo),
    pixel_order_form: formStateValue(task, FIELD_IDS.pixelOrderForm, fieldInfo),
    date_created: safeIsoFromMs(task.date_created),
    date_updated: safeIsoFromMs(task.date_updated),
    clickup_url: safeText(task.url, 240) || `https://app.clickup.com/t/${encodeURIComponent(String(task.id))}`
  };
}
function canReadTask(user, task) {
  if (!user || !task) return false;
  if (user.role === "admin") return true;
  if (user.role === "marketer") {
    if (!user.marketerKey) return false;
    if (task.marketer && task.marketer.key === user.marketerKey) return true;
    return Array.isArray(task.matched_marketers) && task.matched_marketers.some((m) => m.key === user.marketerKey);
  }
  if (user.role === "website_team") {
    if (!user.teamMemberKey) return false;
    const assignees = Array.isArray(task.website_assignees) ? task.website_assignees : [];
    if (!assignees.length) return true;
    const wanted = String(user.teamMemberKey).toLowerCase();
    return assignees.some((a) => [a.id, a.username, a.name].filter(Boolean).some((value) => String(value).toLowerCase() === wanted));
  }
  return false;
}
function assertRecordRoleMapping(user) {
  if (user.role === "marketer" && !user.marketerKey) throw new WorkerError(403, "ROLE_MAPPING_REQUIRED", "Marketer ClickUp mapping is required.");
  if (user.role === "website_team" && !user.teamMemberKey) throw new WorkerError(403, "ROLE_MAPPING_REQUIRED", "Website team ClickUp mapping is required.");
}
function listApprovedFieldMapping(fieldInfo) {
  return {
    my_link: FIELD_IDS.myLink, sg_link: FIELD_IDS.sgLink, sku: FIELD_IDS.sku, website_assignee: FIELD_IDS.websiteAssignee,
    product_cost: FIELD_IDS.productCost, state_status: FIELD_IDS.stateStatus, niche: FIELD_IDS.niche, total_variants: FIELD_IDS.totalVariants,
    tiktok_link: FIELD_IDS.tiktokLink, total_variant_remarks: FIELD_IDS.remarks, pixel_order_form: FIELD_IDS.pixelOrderForm,
    html_order_form: fieldInfo.htmlOrderFormId || null
  };
}
function summarizePage(tasks) {
  const summary = { tasks_on_page: tasks.length, websites_on_page: 0, running: 0, pause: 0, kill: 0, other: 0, with_my_link: 0, with_sg_link: 0, with_marketer: 0, unmatched_marketers: 0, with_website_assignee: 0 };
  for (const t of tasks) {
    if (t.my_link) summary.with_my_link += 1;
    if (t.sg_link) summary.with_sg_link += 1;
    if (t.my_link || t.sg_link) summary.websites_on_page += 1;
    const s = String(t.status || "").toUpperCase();
    if (s === "RUNNING") summary.running += 1; else if (s === "PAUSE") summary.pause += 1; else if (s === "KILL") summary.kill += 1; else summary.other += 1;
    if (t.marketer) summary.with_marketer += 1; else if (t.matched_marketers && t.matched_marketers.length) summary.unmatched_marketers += 1;
    if (t.website_assignees && t.website_assignees.length) summary.with_website_assignee += 1;
  }
  return summary;
}
function parsePageParam(url) {
  const raw = url.searchParams.get("page");
  if (raw === null || raw === "") return 0;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new WorkerError(400, "INVALID_PAGE", "Page must be an integer of 0 or more.");
  return Math.min(n, 999);
}
async function fetchTasksPage(env, page, fieldInfo) {
  const listId = String(env.CLICKUP_LIST_ID || "");
  const qs = new URLSearchParams({ page: String(page), include_closed: "true", include_timl: "true", subtasks: "false" });
  const data = await clickupFetch(env, `/list/${encodeURIComponent(listId)}/task?${qs.toString()}`);
  const rawTasks = Array.isArray(data.tasks) ? data.tasks : [];
  const tasks = (await Promise.all(rawTasks.map((task) => normalizeEmployeeTask(task, fieldInfo, env)))).filter(Boolean);
  let lastPage;
  if (data.last_page === true) lastPage = true;
  else if (data.last_page === false) lastPage = false;
  else lastPage = rawTasks.length === 0;
  return { tasks, last_page: lastPage, next_page: lastPage ? null : page + 1, rawCount: rawTasks.length };
}
async function tasksResponse(env, url, includeSummary, user) {
  const page = parsePageParam(url);
  const fieldInfo = await getFieldInfo(env);
  const result = await fetchTasksPage(env, page, fieldInfo);
  const tasks = result.tasks.filter((task) => canReadTask(user, task));
  const withAssets = await attachAssetsToTasks(tasks, env, "private");
  const body = { success: true, service: SERVICE, mode: "connected", page, last_page: result.last_page, next_page: result.next_page, tasks: withAssets, synced_at: new Date().toISOString() };
  if (includeSummary) body.summary = summarizePage(withAssets);
  return json(body, 200);
}
async function taskBelongsToApprovedList(task, env) {
  if (!task || !task.list || String(task.list.id) !== String(env.CLICKUP_LIST_ID)) {
    if (task && Array.isArray(task.locations) && task.locations.some((loc) => String(loc.id) === String(env.CLICKUP_LIST_ID))) return true;
    return false;
  }
  return true;
}
async function getTaskForEmployee(env, taskId, fieldInfo) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(taskId)) throw new WorkerError(400, "INVALID_TASK_ID", "Invalid task ID.");
  const task = await clickupFetch(env, `/task/${encodeURIComponent(taskId)}`);
  if (!task || !task.id) throw new WorkerError(404, "NOT_FOUND", "Task not found.");
  if (!(await taskBelongsToApprovedList(task, env))) throw new WorkerError(403, "FORBIDDEN", "Task does not belong to the approved list.");
  return task;
}

/* ---------------- controlled external fetches (approved hosts only) ---------------- */
async function fetchManual(startUrl, options, validateUrl) {
  let url = startUrl;
  const method = (options && options.method) || "GET";
  for (let hop = 0; hop < 4; hop += 1) {
    if (!validateUrl(url)) throw new WorkerError(400, "INVALID_URL", "URL is not an approved destination.");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), (options && options.timeoutMs) || 10000);
    try {
      const res = await fetch(url, { method, redirect: "manual", headers: options.headers || { Accept: "text/html,application/json;q=0.8,*/*;q=0.5" }, signal: ctrl.signal });
      clearTimeout(timer);
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("Location");
        if (!loc) throw new WorkerError(502, "UPSTREAM_ERROR", "Redirect without location.");
        let next;
        try { next = new URL(loc, url).toString(); } catch (err) { throw new WorkerError(502, "UPSTREAM_ERROR", "Invalid redirect."); }
        if (!validateUrl(next)) throw new WorkerError(502, "UPSTREAM_ERROR", "Redirect left approved destinations.");
        url = next; continue;
      }
      return { res, url };
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof WorkerError) throw err;
      throw new WorkerError(504, "UPSTREAM_TIMEOUT", "External request failed.");
    }
  }
  throw new WorkerError(502, "UPSTREAM_ERROR", "Too many redirects.");
}
async function readLimitedText(res, maxBytes) {
  if (!res.body) { const text = await res.text(); return text.slice(0, maxBytes); }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0, out = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { try { await reader.cancel(); } catch (err) {} throw new WorkerError(413, "CONTENT_TOO_LARGE", "External response is too large."); }
    out += decoder.decode(value, { stream: true });
  }
  out += decoder.decode();
  return out;
}
async function readLimitedBytes(res, maxBytes) {
  const buffer = await res.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw new WorkerError(413, "CONTENT_TOO_LARGE", "Image is too large.");
  return buffer;
}
async function verifyHttpsLanding(startUrl, env) {
  const candidate = httpsCandidateFrom(startUrl, env);
  if (!candidate || !isEmbeddableUrl(candidate, env)) return { verified: false, url: null, reason: "NOT_APPROVED", responseStatus: null, responseMs: null };
  const started = Date.now();
  for (const method of ["HEAD", "GET"]) {
    try {
      const { res, url } = await fetchManual(candidate, { method, timeoutMs: 9000 }, (u) => isEmbeddableUrl(u, env));
      const responseMs = Date.now() - started;
      if ((method === "HEAD" && (res.status === 405 || res.status === 501 || res.status === 403)) || (method === "HEAD" && res.status >= 400)) continue;
      if (res.status >= 200 && res.status < 300) {
        const ct = (res.headers.get("Content-Type") || "").toLowerCase();
        if (ct && ct.indexOf("text/html") < 0 && ct.indexOf("application/xhtml") < 0) return { verified: false, url: null, reason: "NOT_HTML", responseStatus: res.status, responseMs };
        return { verified: true, url, responseStatus: res.status, responseMs };
      }
      return { verified: false, url: null, reason: "HTTP_" + res.status, responseStatus: res.status, responseMs };
    } catch (err) {
      if (method === "GET") return { verified: false, url: null, reason: "UNREACHABLE", responseStatus: null, responseMs: Date.now() - started };
    }
  }
  return { verified: false, url: null, reason: "UNREACHABLE", responseStatus: null, responseMs: Date.now() - started };
}
function extractHeroCandidates(html, baseUrl, env) {
  const candidates = new Map();
  function addCandidate(rawUrl, label, score, kind, width, height) {
    if (!rawUrl) return;
    let resolved;
    try { resolved = new URL(rawUrl, baseUrl).toString(); } catch (err) { return; }
    if (!isApprovedImageUrl(resolved, env)) return;
    if (/\.svg(\?|#|$)/i.test(resolved) || /^data:/i.test(resolved)) return;
    if (/\.(gif)(\?|#|$)/i.test(resolved)) return;
    const existing = candidates.get(resolved);
    if (!existing || existing.score < score) candidates.set(resolved, { url: resolved, label, score, kind, width: width || null, height: height || null });
  }
  function pickSrcset(raw) {
    if (!raw) return "";
    const parts = String(raw).split(",").map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return "";
    const best = parts[parts.length - 1].split(/\s+/)[0];
    return best || "";
  }
  const lower = html.toLowerCase();
  const imgMatches = [...html.matchAll(/<img\b[^>]*>/gi)].slice(0, 80);
  for (const m of imgMatches) {
    const tag = m[0];
    const attrs = {};
    for (const am of tag.matchAll(/([a-zA-Z0-9_:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs[am[1].toLowerCase()] = (am[3] !== undefined ? am[3] : am[4] !== undefined ? am[4] : am[5] || "");
    }
    const context = [attrs.src, attrs["data-src"], attrs["data-lazy-src"], attrs["data-original"], attrs.alt, attrs.class, tag].join(" ").toLowerCase();
    if (/(alert|notif|logo|icon|pixel|tracking|avatar|whatsapp|sprite|favicon|flag)/i.test([attrs.src, attrs["data-src"], attrs.alt, attrs.class, attrs.id].join(" ").toLowerCase())) continue;
    let src = attrs.src || attrs["data-src"] || attrs["data-lazy-src"] || attrs["data-original"] || pickSrcset(attrs["data-srcset"]) || pickSrcset(attrs.srcset);
    if (!src) continue;
    if (/hero|banner|poster|utama/i.test(context)) src = pickSrcset(attrs.srcset) && /hero|banner|poster/i.test(context) ? pickSrcset(attrs.srcset) : src;
    let score = 1;
    if (/hero/i.test(src) || /hero/i.test(context)) score += 12;
    if (/(banner|poster|utama)/i.test(context)) score += 6;
    if (/lmnimg|hero/i.test(tag)) score += 4;
    if (m.index !== undefined && m.index < lower.length * 0.35) score += 4;
    const w = safeNumber(attrs.width), h = safeNumber(attrs.height);
    if (w && w >= 600) score += 3;
    if (h && h >= 600) score += 2;
    const labelBase = safeText(attrs.alt || attrs.class, 60) || "img";
    addCandidate(src, `${labelBase} · image`, score, "img", w && w > 1 ? w : null, h && h > 1 ? h : null);
  }
  for (const m of [...html.matchAll(/<source\b[^>]*>/gi)].slice(0, 30)) {
    const tag = m[0];
    const srcset = (tag.match(/srcset\s*=\s*("([^"]*)"|'([^']*)')/i) || [])[2] || (tag.match(/srcset\s*=\s*("([^"]*)"|'([^']*)')/i) || [])[3] || "";
    const url = pickSrcset(srcset);
    if (url) addCandidate(url, "picture source", /hero|banner|poster/i.test(tag) ? 10 : 3, "picture");
  }
  const bgRegex = /background(?:-image)?\s*:[^;"']*url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi;
  let bgCount = 0;
  for (const m of html.matchAll(bgRegex)) { if (bgCount >= 12) break; bgCount += 1; if (m[2] && !/^data:/i.test(m[2])) addCandidate(m[2], "CSS background image", 4, "background"); }
  const metaRegex = /<meta\b[^>]*(property|name)\s*=\s*["'](og:image|og:image:secure_url|twitter:image)["'][^>]*>/gi;
  for (const m of html.matchAll(metaRegex)) {
    const content = (m[0].match(/content\s*=\s*["']([^"']+)["']/i) || [])[1];
    if (content) addCandidate(content, "Open Graph image fallback", 2, "og");
  }
  const list = [...candidates.values()].sort((a, b) => b.score - a.score || a.url.localeCompare(b.url)).slice(0, 8);
  return list.map((c) => ({ url: c.url, label: c.label, reason: c.kind, score: c.score, width: c.width, height: c.height, kind: c.kind }));
}
async function fetchLandingHtml(url, env) {
  const { res, url: finalUrl } = await fetchManual(url, { method: "GET", timeoutMs: 10000, headers: { Accept: "text/html,application/xhtml+xml", "User-Agent": "PLNT-FlipHub/2.0 (approved worker asset discovery)" } }, (u) => isEmbeddableUrl(u, env));
  if (!res.ok) throw new WorkerError(502, "UPSTREAM_ERROR", "Landing page request failed.");
  const ct = (res.headers.get("Content-Type") || "").toLowerCase();
  if (ct && ct.indexOf("text/html") < 0) throw new WorkerError(502, "UPSTREAM_ERROR", "Landing page did not return HTML.");
  const len = Number(res.headers.get("Content-Length"));
  if (Number.isFinite(len) && len > 2000000) throw new WorkerError(413, "CONTENT_TOO_LARGE", "Landing page HTML is too large.");
  const html = await readLimitedText(res, 1500000);
  return { html, finalUrl };
}

/* ---------------- persistent R2 assets ---------------- */
function assetBucket(env) { return env.FLIPHUB_ASSETS || env.HERO_BUCKET || null; }
function assetScopeUrl(scope, taskId, market, kind) {
  return `/api/fh/${scope}/assets/${encodeURIComponent(String(taskId))}/${String(market).toLowerCase()}/${kind}`;
}
async function listBucketObjects(bucket, prefix) {
  try {
    return await bucket.list({ prefix, limit: 1000, include: ["customMetadata", "httpMetadata"] });
  } catch (err) {
    return bucket.list({ prefix, limit: 1000 });
  }
}
function parseAssetObject(object, kind) {
  const pattern = kind === "hero"
    ? /^heroes\/([^/]+)\/(my|sg)\/original-image\.([a-z0-9]+)$/i
    : /^thumbnails\/([^/]+)\/(my|sg)\/thumbnail\.([a-z0-9]+)$/i;
  const match = String(object.key || "").match(pattern);
  if (!match) return null;
  const meta = object.customMetadata || {};
  const uploaded = object.uploaded ? new Date(object.uploaded) : null;
  return {
    taskId: match[1], market: match[2].toUpperCase(), key: object.key,
    format: safeText(meta.format, 12) || match[3].toLowerCase(),
    contentType: (object.httpMetadata && object.httpMetadata.contentType) || meta.contentType || "",
    size: safeNumber(object.size), updatedAt: safeText(meta.updatedAt, 40) || (uploaded && !Number.isNaN(uploaded.getTime()) ? uploaded.toISOString() : null),
    sourceUrl: safeText(meta.sourceUrl, 500) || "", websiteUrl: safeText(meta.websiteUrl, 500) || "",
    extractionStatus: safeText(meta.extractionStatus, 40) || "stored",
    thumbnailKind: safeText(meta.thumbnailKind, 40) || (kind === "thumbnail" ? "derivative" : "original-fallback")
  };
}
async function getAssetIndex(env, force = false) {
  if (!force && assetCache.heroes.size && Date.now() - assetCache.at < 60000) return assetCache;
  const bucket = assetBucket(env);
  if (!bucket) return { at: Date.now(), heroes: new Map(), thumbnails: new Map(), truncated: false };
  const [heroResult, thumbnailResult] = await Promise.all([listBucketObjects(bucket, "heroes/"), listBucketObjects(bucket, "thumbnails/")]);
  const heroes = new Map(), thumbnails = new Map();
  for (const object of heroResult.objects || []) {
    const asset = parseAssetObject(object, "hero");
    if (asset) heroes.set(`${asset.taskId}::${asset.market}`, asset);
  }
  for (const object of thumbnailResult.objects || []) {
    const asset = parseAssetObject(object, "thumbnail");
    if (asset) thumbnails.set(`${asset.taskId}::${asset.market}`, asset);
  }
  assetCache = { at: Date.now(), heroes, thumbnails, truncated: Boolean(heroResult.truncated || thumbnailResult.truncated) };
  return assetCache;
}
function invalidateAssetCache() { assetCache.at = 0; }
async function attachAssetsToTasks(tasks, env, scope) {
  const index = await getAssetIndex(env);
  return tasks.map((task) => {
    const assets = {};
    for (const market of ["MY", "SG"]) {
      const key = `${task.id}::${market}`;
      const hero = index.heroes.get(key);
      if (!hero) continue;
      const thumbnail = index.thumbnails.get(key);
      const publicUrls = {
        heroUrl: assetScopeUrl(scope, task.id, market, "hero"),
        thumbnailUrl: assetScopeUrl(scope, task.id, market, thumbnail ? "thumbnail" : "hero"),
        thumbnailKind: thumbnail ? "derivative" : "original-fallback"
      };
      assets[market] = scope === "public" ? publicUrls : Object.assign(publicUrls, {
        sourceUrl: hero.sourceUrl || "", websiteUrl: hero.websiteUrl || "",
        format: hero.format || "", size: hero.size || null, updatedAt: hero.updatedAt || null,
        r2Key: hero.key, thumbnailKey: thumbnail ? thumbnail.key : null
      });
    }
    return Object.assign({}, task, { assets });
  });
}
async function getAuthorizedTask(env, taskId, fieldInfo, user) {
  const raw = await getTaskForEmployee(env, taskId, fieldInfo);
  const normalized = await normalizeEmployeeTask(raw, fieldInfo, env);
  if (!canReadTask(user, normalized)) throw new WorkerError(403, "FORBIDDEN", "Task is not permitted for this employee role.");
  return { raw, normalized };
}
function detectImageFormat(buffer, contentType) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length > 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return { ext: "webp", mime: "image/webp" };
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { ext: "jpg", mime: "image/jpeg" };
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { ext: "png", mime: "image/png" };
  if (bytes.length > 12) {
    const brand = new TextDecoder().decode(bytes.slice(4, 12));
    if (brand.indexOf("ftyp") === 0 && (brand.indexOf("avif") >= 0 || brand.indexOf("avis") >= 0)) return { ext: "avif", mime: "image/avif" };
  }
  const mime = String(contentType || "").toLowerCase().split(";")[0].trim();
  if (mime === "image/webp" || mime === "image/jpeg" || mime === "image/png" || mime === "image/avif") return { ext: mime.split("/")[1] === "jpeg" ? "jpg" : mime.split("/")[1], mime };
  return null;
}
async function deleteAssetPrefix(bucket, prefix) {
  const listed = await listBucketObjects(bucket, prefix);
  const keys = (listed.objects || []).map((object) => object.key).filter(Boolean).slice(0, 100);
  if (keys.length) await bucket.delete(keys);
}
function publicApprovalEnabled(env) { return Boolean(String(env.PUBLIC_APPROVAL_FIELD_ID || "").trim()); }
function isPublicApprovedTask(task, fieldInfo, env) {
  const fieldId = String(env.PUBLIC_APPROVAL_FIELD_ID || "").trim();
  if (!fieldId || String(task.status && task.status.status || "").toUpperCase() !== "RUNNING") return false;
  const approved = getFieldValue(task, fieldId, fieldInfo);
  return approved === true || (typeof approved === "string" && /^(yes|true|approved|public|published|1)$/i.test(approved.trim())) || (Array.isArray(approved) && approved.some((value) => value === true || /^(yes|true|approved|public|published|1)$/i.test(String(value))));
}

/* ---------------- handlers ---------------- */
async function handleHealth(env) {
  const access = getAccessConfig(env);
  return json({ success: true, service: SERVICE, mode: "connected", configured: { clickup: Boolean(env.CLICKUP_API_TOKEN && env.CLICKUP_LIST_ID), access: Boolean(access.teamDomain && access.aud), roles: Boolean(getRoleProfiles(env)), assets: Boolean(env.ASSETS), r2: Boolean(assetBucket(env)), images: Boolean(env.IMAGES) }, time: new Date().toISOString() }, 200);
}
async function handleMe(request, env) {
  const auth = await authorize(request, env, ALLOWED_ROLES);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.error);
  return json({ success: true, user: { email: auth.user.email, name: auth.user.name, role: auth.user.role, marketerKey: auth.user.marketerKey, teamMemberKey: auth.user.teamMemberKey, source: "cloudflare-access" } }, 200);
}
async function handleTasks(request, env, url) {
  const auth = await authorize(request, env, ALLOWED_ROLES);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.error);
  assertRecordRoleMapping(auth.user);
  const summary = url.searchParams.get("summary") === "true" || url.searchParams.get("summary") === "1";
  return tasksResponse(env, url, summary, auth.user);
}
async function handleMeta(request, env) {
  const auth = await authorize(request, env, ALLOWED_ROLES);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.error);
  const workflow = await getWorkflowInfo(env);
  const profiles = getRoleProfiles(env) || {};
  const team = Object.values(profiles).map((profile) => ({
    name: profile.name || "Employee",
    role: normalizeRole(profile.role),
    marketerKey: profile.marketerKey || "",
    teamMemberKey: profile.teamMemberKey || ""
  }));
  return json({ success: true, service: SERVICE, statuses: workflow.statuses, team, definitionsSource: "clickup-list", synced_at: new Date().toISOString() }, 200);
}
async function handleSchema(request, env) {
  const auth = await authorize(request, env, ["admin"]);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.error);
  const fieldInfo = await getFieldInfo(env);
  return json({ success: true, service: SERVICE, mode: "connected", field_mapping: listApprovedFieldMapping(fieldInfo), html_order_form_validated: Boolean(fieldInfo.htmlOrderFormId), excluded_fields: ["PW"], sensitive_fields_excluded: true, note: "Only allowlisted custom fields are accepted. The PW field is never requested or returned.", synced_at: new Date().toISOString() }, 200);
}
async function handleTest(request, env) {
  const auth = await authorize(request, env, ALLOWED_ROLES);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.error);
  const fieldInfo = await getFieldInfo(env);
  return json({ success: true, service: SERVICE, mode: "connected", role: auth.user.role, clickup_configured: Boolean(env.CLICKUP_API_TOKEN && env.CLICKUP_LIST_ID), html_order_form_validated: Boolean(fieldInfo.htmlOrderFormId), access_configured: true, time: new Date().toISOString() }, 200);
}
async function handlePublicCatalogue(env) {
  if (!env.CLICKUP_API_TOKEN || !env.CLICKUP_LIST_ID) throw new WorkerError(503, env.CLICKUP_API_TOKEN ? "LIST_NOT_CONFIGURED" : "TOKEN_NOT_CONFIGURED", "ClickUp is not configured on the Worker.");
  const approvalField = String(env.PUBLIC_APPROVAL_FIELD_ID || "").trim();
  if (!publicApprovalEnabled(env)) return json({ success: true, service: SERVICE, mode: "public", publicationApproved: false, count: 0, products: [], partial: false, synced_at: new Date().toISOString(), note: "Automatic public publication is disabled until PUBLIC_APPROVAL_FIELD_ID is configured with a verified ClickUp custom field ID." }, 200);
  const fieldInfo = await getFieldInfo(env);
  const fieldDef = fieldInfo.map.get(approvalField);
  if (!fieldDef) throw new WorkerError(503, "PUBLICATION_FIELD_NOT_FOUND", "The configured public approval field was not found on the approved list.");
  const products = [];
  let partial = false, page = 0;
  for (let i = 0; i < 30; i += 1) {
    const cp = new URLSearchParams({ page: String(page), include_closed: "true", include_timl: "true", subtasks: "false" });
    let data;
    try { data = await clickupFetch(env, `/list/${encodeURIComponent(env.CLICKUP_LIST_ID)}/task?${cp.toString()}`); }
    catch (err) { if (page === 0) throw err; partial = true; break; }
    const rawTasks = Array.isArray(data.tasks) ? data.tasks : [];
    for (const task of rawTasks) {
      if (!task || task.id === undefined || task.id === null) continue;
      if (String(task.status && task.status.status || "").toUpperCase() !== "RUNNING") continue;
      if (!isPublicApprovedTask(task, fieldInfo, env)) continue;
      const myUrl = safeHttpsWebsiteUrl(getFieldValue(task, FIELD_IDS.myLink, fieldInfo), env);
      const sgUrl = safeHttpsWebsiteUrl(getFieldValue(task, FIELD_IDS.sgLink, fieldInfo), env);
      if (!myUrl && !sgUrl) continue;
      products.push({ id: String(task.id), name: safeText(task.name, 240) || "", status: "RUNNING", publicApproved: true, markets: { MY: { url: myUrl || "" }, SG: { url: sgUrl || "" } } });
    }
    const lastPage = data.last_page === true ? true : data.last_page === false ? false : rawTasks.length === 0;
    if (lastPage) break;
    if (i === 29) partial = true;
    page += 1;
  }
  const publicProducts = await attachAssetsToTasks(products, env, "public");
  return json({ success: true, service: SERVICE, mode: "public", publicationApproved: true, count: publicProducts.length, products: publicProducts, partial, synced_at: new Date().toISOString(), note: "Public catalogue contains only explicitly approved RUNNING records and public fields." }, 200);
}
async function handleVerifyHttps(request, env, url) {
  const auth = await authorize(request, env, ALLOWED_ROLES);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.error);
  const taskId = String(url.searchParams.get("id") || "").replace(/[^A-Za-z0-9_-]/g, "");
  const market = String(url.searchParams.get("market") || "").toUpperCase() === "SG" ? "SG" : "MY";
  if (!taskId) return jsonError(400, "INVALID_TASK_ID", "Missing task ID.");
  const fieldInfo = await getFieldInfo(env);
  const { raw: task } = await getAuthorizedTask(env, taskId, fieldInfo, auth.user);
  const rawLink = getFieldValue(task, market === "SG" ? FIELD_IDS.sgLink : FIELD_IDS.myLink, fieldInfo);
  const original = sanitizeCompanyUrl(rawLink, env);
  if (!original) return json({ success: true, verified: false, url: null, original_scheme: null, reason: "NO_LINK" }, 200);
  const scheme = new URL(original).protocol.replace(":", "").toLowerCase();
  if (scheme === "https") { return json({ success: true, verified: isEmbeddableUrl(original, env), url: isEmbeddableUrl(original, env) ? original : null, original_scheme: "https", reason: isEmbeddableUrl(original, env) ? "" : "NOT_APPROVED_HOST", responseStatus: null, responseMs: null, checkedAt: new Date().toISOString() }, 200); }
  const check = await verifyHttpsLanding(original, env);
  return json({ success: true, verified: check.verified, url: check.verified ? check.url : null, original_scheme: "http", reason: check.reason || "", responseStatus: check.responseStatus || null, responseMs: check.responseMs || null, checkedAt: new Date().toISOString() }, 200);
}
async function handleHeroCandidates(request, env, url) {
  const auth = await authorize(request, env, ALLOWED_ROLES);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.error);
  const taskId = String(url.searchParams.get("taskId") || "").replace(/[^A-Za-z0-9_-]/g, "");
  const market = String(url.searchParams.get("market") || "").toUpperCase() === "SG" ? "SG" : "MY";
  if (!taskId) return jsonError(400, "INVALID_TASK_ID", "Missing task ID.");
  const fieldInfo = await getFieldInfo(env);
  const { raw: task, normalized } = await getAuthorizedTask(env, taskId, fieldInfo, auth.user);
  if (["RUNNING", "READY", "PAUSE", "COMPLETE"].indexOf(String(normalized.status).toUpperCase()) < 0) return json({ success: true, candidates: [], pageUrl: "", note: "Hero extraction is not eligible for this task status." }, 200);
  const rawLink = getFieldValue(task, market === "SG" ? FIELD_IDS.sgLink : FIELD_IDS.myLink, fieldInfo);
  const original = sanitizeCompanyUrl(rawLink, env);
  if (!original) return json({ success: true, candidates: [], pageUrl: "", note: "No approved website link for this market." }, 200);
  const candidate = httpsCandidateFrom(original, env);
  if (!candidate || !isEmbeddableUrl(candidate, env)) return json({ success: true, candidates: [], pageUrl: "", note: "Secure HTTPS landing page is not available." }, 200);
  let page;
  try { page = await fetchLandingHtml(candidate, env); }
  catch (err) { if (err instanceof WorkerError) throw err; throw new WorkerError(502, "UPSTREAM_ERROR", "Landing page could not be fetched."); }
  const candidates = extractHeroCandidates(page.html, page.finalUrl, env);
  return json({ success: true, candidates, pageUrl: page.finalUrl, note: candidates.length ? "Candidates extracted from the landing page HTML. Review before approval." : "No hero image candidates detected in the static HTML. Manual selection is required." }, 200);
}
async function handleAssetLibrary(request, env) {
  const auth = await authorize(request, env, ["admin"]);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.error);
  const index = await getAssetIndex(env, true);
  const assets = [...index.heroes.values()].map((hero) => {
    const thumbnail = index.thumbnails.get(`${hero.taskId}::${hero.market}`);
    return {
      taskId: hero.taskId, market: hero.market, websiteUrl: hero.websiteUrl || "", sourceUrl: hero.sourceUrl || "",
      r2Key: hero.key, format: hero.format, size: hero.size, extractionStatus: hero.extractionStatus,
      lastUpdated: hero.updatedAt, thumbnailKey: thumbnail ? thumbnail.key : null,
      thumbnailKind: thumbnail ? "derivative" : "original-fallback",
      thumbnailFormat: thumbnail ? thumbnail.format : hero.format,
      thumbnailSize: thumbnail ? thumbnail.size : hero.size
    };
  });
  return json({ success: true, assets, truncated: index.truncated, r2Configured: Boolean(assetBucket(env)), imagesConfigured: Boolean(env.IMAGES), updatedAt: new Date().toISOString() }, 200);
}
async function fetchAllNormalizedTasks(env) {
  const fieldInfo = await getFieldInfo(env);
  const tasks = [], seen = new Set(), failedPages = [];
  let partial = false, page = 0;
  for (let i = 0; i < 200; i += 1) {
    let result;
    try { result = await fetchTasksPage(env, page, fieldInfo); }
    catch (err) { failedPages.push(page); partial = true; break; }
    for (const task of result.tasks) {
      if (seen.has(task.id)) continue;
      seen.add(task.id); tasks.push(task);
    }
    if (result.last_page) break;
    if (result.next_page === null || result.next_page === undefined) { partial = true; break; }
    page = Number(result.next_page);
    if (!Number.isFinite(page) || page <= i) { partial = true; break; }
    if (i === 199) partial = true;
  }
  return { tasks, partial, failedPages };
}
function cleanMarketerMappingInput(input) {
  const cleaned = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new WorkerError(400, "INVALID_MAPPING", "Mapping must be an object.");
  for (const marketer of KNOWN_MARKETERS) {
    if (input[marketer.key] === undefined || input[marketer.key] === null || input[marketer.key] === "") continue;
    const values = (Array.isArray(input[marketer.key]) ? input[marketer.key] : [input[marketer.key]])
      .flatMap((value) => String(value).split(",")).map((value) => value.trim()).filter(Boolean);
    if (!values.length || values.length > 20 || values.some((value) => !/^\d+$/.test(value))) {
      throw new WorkerError(400, "INVALID_MAPPING", `Invalid ClickUp user ID for ${marketer.name}.`);
    }
    cleaned[marketer.key] = values.length === 1 ? values[0] : values;
  }
  return cleaned;
}
async function handleMarketerMap(request, env) {
  const auth = await authorize(request, env, ["admin"]);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.error);
  if (request.method === "PUT") {
    const bucket = assetBucket(env);
    if (!bucket) return jsonError(501, "R2_NOT_CONFIGURED", "Connect FLIPHUB_ASSETS or configure MARKETER_USERS_JSON in the dashboard.");
    let body;
    try { body = await request.json(); } catch (err) { return jsonError(400, "INVALID_JSON", "Request body must be JSON."); }
    const mapping = cleanMarketerMappingInput(body.mapping || {});
    const updatedAt = new Date().toISOString();
    await bucket.put("config/marketer-users.json", JSON.stringify(mapping), { httpMetadata: { contentType: "application/json", cacheControl: "no-store" }, customMetadata: { updatedAt } });
    marketerCache = { at: 0, mapping: null, config: null };
    return json({ success: true, mapping, updatedAt }, 200);
  }
  const config = await getMarketerConfig(env, true);
  const mapping = {};
  for (const marketer of config) {
    if (marketer.ids.length) mapping[marketer.key] = marketer.ids.length === 1 ? marketer.ids[0] : marketer.ids;
  }
  const result = await fetchAllNormalizedTasks(env);
  const unmatched = result.tasks.filter((task) => !task.marketer);
  const assigneeMap = new Map();
  for (const task of unmatched) {
    for (const assignee of task.task_assignees || []) {
      const key = String(assignee.id || assignee.username || assignee.name || "");
      if (key && !assigneeMap.has(key)) assigneeMap.set(key, { id: assignee.id || "", username: assignee.username || "", name: assignee.name || assignee.username || "" });
    }
  }
  return json({
    success: true, mapping,
    stats: { matched: result.tasks.length - unmatched.length, unmatched: unmatched.length, total: result.tasks.length },
    unresolvedAssignees: [...assigneeMap.values()].slice(0, 50), partial: result.partial, failedPages: result.failedPages,
    r2Configured: Boolean(assetBucket(env)), synced_at: new Date().toISOString()
  }, 200);
}
async function handleHeroCache(request, env) {
  const auth = await authorize(request, env, ["admin"]);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.error);
  const bucket = assetBucket(env);
  if (!bucket) return jsonError(501, "R2_NOT_CONFIGURED", "Connect the FLIPHUB_ASSETS R2 binding before importing images.");
  let body;
  try { body = await request.json(); } catch (err) { return jsonError(400, "INVALID_JSON", "Request body must be JSON."); }
  const taskId = String(body.taskId || "").replace(/[^A-Za-z0-9_-]/g, "");
  const market = String(body.market || "").toUpperCase() === "SG" ? "SG" : "MY";
  const marketKey = market.toLowerCase();
  const imageUrl = String(body.imageUrl || "").trim();
  if (!taskId || !imageUrl) return jsonError(400, "INVALID_REQUEST", "taskId and imageUrl are required.");
  if (!isApprovedImageUrl(imageUrl, env)) return jsonError(400, "INVALID_IMAGE_URL", "Image URL must be an approved HTTPS source.");
  const fieldInfo = await getFieldInfo(env);
  const { raw, normalized } = await getAuthorizedTask(env, taskId, fieldInfo, auth.user);
  if (["RUNNING", "READY", "PAUSE", "COMPLETE"].indexOf(String(normalized.status).toUpperCase()) < 0) {
    return jsonError(422, "ASSET_NOT_ELIGIBLE", "Automatic hero import is limited to Running, Ready, Pause and Complete records.");
  }
  const { res, url: finalUrl } = await fetchManual(imageUrl, { method: "GET", timeoutMs: 12000, headers: { Accept: "image/avif,image/webp,image/png,image/jpeg" } }, (u) => isApprovedImageUrl(u, env));
  if (!res.ok) throw new WorkerError(502, "UPSTREAM_ERROR", "Image download failed.");
  const bytes = await readLimitedBytes(res, 8 * 1024 * 1024);
  if (bytes.byteLength < 1024) throw new WorkerError(422, "INVALID_IMAGE", "Image is too small or invalid.");
  const detected = detectImageFormat(bytes, res.headers.get("Content-Type"));
  if (!detected) throw new WorkerError(415, "INVALID_IMAGE_TYPE", "Image bytes are not an approved WebP, JPEG, PNG or AVIF image.");
  const originalKey = `heroes/${taskId}/${marketKey}/original-image.${detected.ext}`;
  const thumbnailKey = `thumbnails/${taskId}/${marketKey}/thumbnail.webp`;
  const websiteUrl = sanitizeCompanyUrl(getFieldValue(raw, market === "SG" ? FIELD_IDS.sgLink : FIELD_IDS.myLink, fieldInfo), env) || "";
  const updatedAt = new Date().toISOString();
  await deleteAssetPrefix(bucket, `heroes/${taskId}/${marketKey}/`);
  await deleteAssetPrefix(bucket, `thumbnails/${taskId}/${marketKey}/`);
  let thumbnailKind = "original-fallback", thumbnailBytes = bytes.byteLength, thumbnailFormat = detected.ext;
  if (env.IMAGES) {
    try {
      const transformed = await env.IMAGES.input(bytes).transform({ width: 640, fit: "scale-down" }).output({ format: "image/webp", quality: 82 });
      const response = transformed.response();
      const derivative = await response.arrayBuffer();
      if (derivative.byteLength > 0) {
        await bucket.put(thumbnailKey, derivative, {
          httpMetadata: { contentType: "image/webp", cacheControl: "private, max-age=3600" },
          customMetadata: { taskId, market, sourceUrl: finalUrl, websiteUrl, extractionStatus: "stored", thumbnailKind: "derivative", format: "webp", updatedAt }
        });
        thumbnailKind = "derivative"; thumbnailBytes = derivative.byteLength; thumbnailFormat = "webp";
      }
    } catch (err) { thumbnailKind = "original-fallback"; }
  }
  await bucket.put(originalKey, bytes, {
    httpMetadata: { contentType: detected.mime, cacheControl: "private, max-age=3600" },
    customMetadata: {
      taskId, market, sourceUrl: finalUrl, websiteUrl, extractionStatus: "stored", format: detected.ext,
      contentType: detected.mime, thumbnailKind, thumbnailFormat, thumbnailKey: thumbnailKind === "derivative" ? thumbnailKey : "",
      updatedAt, bytes: String(bytes.byteLength), thumbnailBytes: String(thumbnailBytes)
    }
  });
  invalidateAssetCache();
  const heroUrl = assetScopeUrl("private", taskId, market, "hero");
  const thumbnailUrl = assetScopeUrl("private", taskId, market, thumbnailKind === "derivative" ? "thumbnail" : "hero");
  return json({ success: true, heroUrl, thumbnailUrl, thumbnailKind, thumbnailFormat, sourceUrl: finalUrl, websiteUrl, format: detected.ext, bytes: bytes.byteLength, thumbnailBytes, key: originalKey, thumbnailKey: thumbnailKind === "derivative" ? thumbnailKey : null, updatedAt }, 200);
}
async function handleAssetRequest(request, env, url) {
  const match = url.pathname.match(/^\/api\/fh\/(private|public)\/assets\/([A-Za-z0-9_-]{1,80})\/(my|sg)\/(hero|thumbnail)$/i);
  if (!match) return jsonError(404, "NOT_FOUND", "Asset not found.");
  const scope = match[1], taskId = match[2], market = match[3].toUpperCase(), kind = match[4].toLowerCase();
  const bucket = assetBucket(env);
  if (!bucket) return jsonError(404, "NOT_FOUND", "Asset not found.");
  const fieldInfo = await getFieldInfo(env);
  if (scope === "private") {
    const auth = await authorize(request, env, ALLOWED_ROLES);
    if (!auth.ok) return jsonError(auth.status, auth.code, auth.error);
    assertRecordRoleMapping(auth.user);
    await getAuthorizedTask(env, taskId, fieldInfo, auth.user);
  } else {
    if (!publicApprovalEnabled(env)) return jsonError(404, "NOT_FOUND", "Asset not found.");
    const raw = await getTaskForEmployee(env, taskId, fieldInfo);
    if (!isPublicApprovedTask(raw, fieldInfo, env)) return jsonError(404, "NOT_FOUND", "Asset not found.");
  }
  const index = await getAssetIndex(env);
  const key = `${taskId}::${market}`;
  const hero = index.heroes.get(key);
  if (!hero) return jsonError(404, "NOT_FOUND", "Asset not found.");
  const thumbnail = index.thumbnails.get(key);
  const asset = kind === "thumbnail" && thumbnail ? thumbnail : hero;
  const object = await bucket.get(asset.key);
  if (!object) return jsonError(404, "NOT_FOUND", "Asset not found.");
  const fallback = kind === "thumbnail" && !thumbnail;
  const contentType = asset.contentType || (object.httpMetadata && object.httpMetadata.contentType) || `image/${asset.format === "jpg" ? "jpeg" : asset.format}`;
  return new Response(object.body, {
    status: 200,
    headers: securityHeaders({
      "Content-Type": contentType,
      "Cache-Control": scope === "public" ? "public, max-age=300" : "private, max-age=300",
      "Content-Disposition": "inline",
      "X-FlipHub-Thumbnail": fallback ? "original-fallback" : "derivative"
    })
  });
}
async function serveAsset(request, env) {
  if (!env.ASSETS) return jsonError(404, "NOT_FOUND", "Resource not found.");
  try {
    const u = new URL(request.url);
    if (u.pathname === "/") {
      return env.ASSETS.fetch(new Request(new URL("/index.html", u).toString(), { method: request.method, headers: request.headers }));
    }
  } catch (err) {}
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method.toUpperCase();
      if (method === "OPTIONS") return new Response(null, { status: 204, headers: securityHeaders() });

      /* API routes */
      if (path.startsWith("/api/fh/") || path === "/tasks" || path === "/schema" || path === "/test") {
        if (path === "/api/fh/health" && method === "GET") return handleHealth(env);
        if (path === "/api/fh/public/catalogue" && method === "GET") return await handlePublicCatalogue(env);
        if ((path === "/api/fh/me" || path === "/api/fh/private/session") && method === "GET") return await handleMe(request, env);
        if (path === "/api/fh/private/meta" && method === "GET") return await handleMeta(request, env);
        if (path === "/api/fh/private/assets" && method === "GET") return await handleAssetLibrary(request, env);
        if (path === "/api/fh/private/marketer-map" && (method === "GET" || method === "PUT")) return await handleMarketerMap(request, env);
        if (/^\/api\/fh\/(private|public)\/assets\//.test(path) && method === "GET") return await handleAssetRequest(request, env, url);
        if ((path === "/tasks" || path === "/api/fh/private/tasks") && method === "GET") return await handleTasks(request, env, url);
        if ((path === "/schema" || path === "/api/fh/schema") && method === "GET") return await handleSchema(request, env);
        if (path === "/test" && method === "GET") return await handleTest(request, env);
        if (path === "/api/fh/private/verify-https" && method === "GET") return await handleVerifyHttps(request, env, url);
        if (path === "/api/fh/private/hero/candidates" && method === "GET") return await handleHeroCandidates(request, env, url);
        if (path === "/api/fh/private/hero/cache" && method === "POST") return await handleHeroCache(request, env);
        return jsonError(method === "GET" ? 404 : 405, method === "GET" ? "NOT_FOUND" : "METHOD_NOT_ALLOWED", "Endpoint not approved.");
      }

      /* Protected employee pages and private script assets */
      const pageRoles = PRIVATE_PAGE_ROLES[path];
      if (pageRoles) {
        if (method !== "GET" && method !== "HEAD") return htmlError(405, "Method not allowed", "This page only supports GET requests.");
        const auth = await authorize(request, env, pageRoles);
        if (!auth.ok) {
          if (auth.code === "ACCESS_NOT_CONFIGURED") return htmlError(503, "Employee access not configured", "Cloudflare Access verification must be configured on the Worker before employee pages can be used.");
          if (auth.code === "ROLES_NOT_CONFIGURED") return htmlError(403, "Role configuration missing", "The employee role allowlist is not configured on the server. Access is denied by default.");
          if (auth.code === "UNAUTHORIZED") return htmlError(401, "Authentication required", "Sign in with Cloudflare Access to open the employee workspace.");
          return htmlError(auth.status || 403, "Access denied", "Your identity or role is not permitted to open this employee page.");
        }
        return await serveAsset(request, env);
      }
      if (PRIVATE_ASSETS.has(path)) {
        const auth = await authorize(request, env, ALLOWED_ROLES);
        if (!auth.ok) return jsonError(auth.status, auth.code, auth.error);
        return await serveAsset(request, env);
      }

      /* Everything else is static assets served by the Workers Assets binding */
      if (method !== "GET" && method !== "HEAD") return jsonError(405, "METHOD_NOT_ALLOWED", "Read-only application.");
      return await serveAsset(request, env);
    } catch (err) {
      if (err instanceof WorkerError) return jsonError(err.status, err.code, err.message);
      return jsonError(500, "INTERNAL_ERROR", "Unexpected server error.");
    }
  }
};
