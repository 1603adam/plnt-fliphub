/**
 * PLNT FlipHub 2.2 — Read-only ClickUp intermediary, shared R2 task snapshot, background sync,
 * HTTPS verification and hero import queues (Cloudflare Worker).
 *
 * Preserves: Worker name (plnt-fliphub-api), ClickUp secrets, Cloudflare Access JWT verification,
 * the employee role allowlist (FLIPHUB_EMPLOYEE_ROLES), the private FLIPHUB_ASSETS R2 bucket and all 2.1 endpoints.
 *
 * Security rules:
 *  - ClickUp is read-only unless CLICKUP_WRITE_ENABLED=1; writes are then limited to CLICKUP_WRITE_ROLES (default: admin).
 *  - The ClickUp token, PW/Username fields, descriptions, comments and raw ClickUp responses are never stored or returned.
 *  - Every private response is authorized with a verified Access JWT + role, and role-filtered (cached data included).
 *  - Private responses use Cache-Control: no-store (or private for images); nothing is placed in a public CDN cache.
 *
 * R2 layout (private bucket):
 *   snapshot/meta.json                 sync status, versions, timestamps (small)
 *   snapshot/data.json                 last complete sanitized dataset (approved fields only)
 *   snapshot/details/NN.json           16 shards of full sanitized task records (task-details without the full list)
 *   snapshot/views/<view>.json         role-filtered list projections (admin, m-<marketerKey>, w-<teamMemberKey>)
 *   sync/lock.json, sync/job.json      background job coordination; sync/staging/<runId>/<page>.json resumable pages
 *   verification/<taskId>/<MY|SG>.json HTTPS verification records; state/verification-index.json summary
 *   heroes/<taskId>/<MY|SG>/original.<ext>, thumbnails/<taskId>/<MY|SG>/thumbnail.webp; state/hero-index.json summary
 *   config/marketer-users.json         administrator-managed marketer ID mapping (preserved from 2.1)
 */

import { PSL_BY_TLD, PSL_VERSION } from "./psl.js";
import FHPeople from "../frontend/assets/js/people.js";
import { createMessaging } from "./messaging.js";
import { createAutoHero, progressiveRetryMs } from "./autohero.js";
import publicWorker from "./public-worker.js";
import { HERO_LOGIC, KEYS } from "./shared.js";

const SERVICE = "plnt-fliphub-api";
const VERSION = "2.6.8";
const CLICKUP_BASE = "https://api.clickup.com/api/v2";
const MAX_RETRIES = 2;
const CLICKUP_TIMEOUT_MS = 15000;
const JWKS_CACHE_MS = 5 * 60 * 1000;
const ALLOWED_ROLES = ["marketer", "website_team", "admin"];
const SHARDS = 16;
const LOCK_TTL_MS = 120000;
const JOB_MAX_AGE_MS = 25 * 60 * 1000;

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
const REQUEST_SAMPLE_NAMES = ["request sample", "request samples", "request_sample", "sample request"];
const CONTENT_BRIEF_NAMES = ["content brief", "content_brief", "content brief / link"];
const SHOPEE_NAMES = ["shopee link", "shopee_link", "shopee"];
const EXTRA_SAFE_FIELD_NAMES = {
  launch_date: ["launch date", "launch_date", "release date", "go live date"],
  unit_price: ["unit price", "unit_price", "selling price", "retail price", "price"],
  contact_email: ["contact email", "contact_email", "client email", "email"],
  contact_phone: ["contact phone", "contact_phone", "phone", "whatsapp"],
  campaign_labels: ["campaign labels", "campaign_labels", "campaign tags", "labels"]
};
const SENSITIVE_FIELD_NAME = /(^|[^a-z])(pw|pwd|pass(word)?|passcode|login|username|user name|credential|token|secret|api[_ -]?key|cookie|auth|private key)([^a-z]|$)/i;

/* Native ClickUp assignees are marketers. These IDs are verified; administrator-managed R2 mappings may add IDs. */
const VERIFIED_MARKETERS = [
  { key: "helmi", name: "Helmi", ids: ["294686500"] },
  { key: "qisaidi", name: "Qi Saidi", ids: ["101408963"] },
  { key: "zulalif", name: "Zul Alif", ids: ["113557103"] },
  { key: "akhmal", name: "Akhmal", ids: ["113526868"] }
];
const DEFAULT_IMAGE_HOSTS = ["cdn.luxana.app", "db.luxana.my"];

const EMPLOYEE_ROLES = ["marketer", "website_team", "admin"];
const PRIVATE_PAGE_ROLES = {
  "/dashboard.html": EMPLOYEE_ROLES, "/websites.html": EMPLOYEE_ROLES,
  "/tasks.html": EMPLOYEE_ROLES, "/task-details.html": EMPLOYEE_ROLES,
  "/preview.html": EMPLOYEE_ROLES, "/compare.html": EMPLOYEE_ROLES,
  "/team.html": EMPLOYEE_ROLES, "/resources.html": EMPLOYEE_ROLES, "/settings.html": EMPLOYEE_ROLES,
  "/links.html": EMPLOYEE_ROLES, "/customer-view.html": EMPLOYEE_ROLES, "/messages.html": EMPLOYEE_ROLES,
  "/integration.html": ["admin"], "/assets.html": ["admin"], "/domains.html": ["admin"]
};
const PRIVATE_ASSETS = new Set([
  "/assets/js/dashboard.js", "/assets/js/workspace-extra.js", "/assets/js/shell.js", "/assets/js/insights.js", "/assets/js/editor.js", "/assets/js/messages.js"
]);

let jwksCache = { domain: "", keys: [], at: 0 };
let activeTick = null;
let lastBackgroundTrigger = 0;
const memo = new Map();

class WorkerError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status || 500; this.code = code || "INTERNAL_ERROR"; }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const normalizeName = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
function safeJson(text) { try { return JSON.parse(text); } catch (err) { return null; } }
function escapeHtml(v) { return String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function securityHeaders(extra) {
  return Object.assign({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" }, extra || {});
}
function json(data, status, extra) {
  return new Response(JSON.stringify(data), { status: status || 200, headers: securityHeaders(Object.assign({ "Content-Type": "application/json; charset=utf-8" }, extra || {})) });
}
function jsonError(status, code, message, extra) {
  return json({ success: false, code, error: message || code }, status, extra);
}
function htmlError(status, title, message) {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} — PLNT FlipHub</title><style>body{margin:0;font-family:Inter,system-ui,sans-serif;background:#F4F7F5;color:#14251D;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px}main{max-width:520px;background:#fff;border:1px solid #D7E3DA;border-radius:14px;padding:28px;text-align:center}h1{font-size:21px;margin:0 0 10px}p{color:#3F5648;line-height:1.55;margin:0 0 18px}a{display:inline-block;margin:4px;padding:9px 15px;border-radius:8px;background:#123D2B;color:#fff;text-decoration:none;font-weight:600;font-size:14px}a.secondary{background:#fff;color:#14251D;border:1px solid #BFD1C5}</style></head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><a href="/index.html">FlipHub home</a><a class="secondary" href="/login.html">Employee access</a></main></body></html>`;
  return new Response(html, { status, headers: securityHeaders({ "Content-Type": "text/html; charset=utf-8" }) });
}
function numEnv(env, name, fallback, min, max) {
  const n = Number(env && env[name]);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min === undefined ? -Infinity : min, Math.min(max === undefined ? Infinity : max, n));
}

/* ---------------- operating profile: Workers Free (default) or Workers Paid ----------------
   Workers Free allows 10 ms CPU per invocation (HTTP and Cron), 50 external subrequests and 1,000 calls to Cloudflare
   services (R2) per invocation. A Worker cannot measure its own CPU time (the clock only advances on I/O), so the free
   profile budgets work with conservative per-operation estimates measured offline (tests/RESULTS-2.2.md) and saves
   progress after every step, so the next scheduled run continues where this one stopped. */
function planMode(env) { return String((env && env.FLIPHUB_PLAN) || "free").trim().toLowerCase() === "paid" ? "paid" : "free"; }
function planLimits(env, source) {
  const free = planMode(env) === "free";
  const requestTriggered = source && source !== "cron" && source !== "admin";
  return {
    mode: free ? "free" : "paid",
    cpuBudgetMs: free ? numEnv(env, "FREE_TICK_CPU_MS", 5, 2, 9) - (requestTriggered ? 1.5 : 0) : Infinity,
    externalFetches: free ? numEnv(env, "TICK_FETCH_BUDGET", 40, 5, 45) : numEnv(env, "TICK_FETCH_BUDGET", 150, 5, 5000),
    storageOps: free ? 800 : 9000,
    incrementalPages: free ? 1 : 5,
    fullPagesPerRun: numEnv(env, "SYNC_MAX_PAGES_PER_RUN", free ? 1 : 20, 1, 200),
    fullReconcileMs: numEnv(env, "FULL_RECONCILE_MINUTES", free ? 360 : 30, 10, 1440) * 60000,
    verifyBatch: numEnv(env, "VERIFY_BATCH", free ? 10 : 80, 0, free ? 20 : 500),
    heroBatch: numEnv(env, "HERO_BATCH", free ? 3 : 12, 0, free ? 4 : 100),
    separateAssembly: free
  };
}
/* Estimated CPU milliseconds per operation. Calibrated against per-run V8 profiles of the real Worker with 881 tasks
   (tests/measure-cpu.mjs): measured CPU including garbage collection was a median 1.25x and a p95 2x of the first
   estimates, so the table below is the measured cost scaled by 1.6. */
const COST = {
  base: 1.0,                // lock, meta, timers, URL checks for one run
  parsePerKB: 0.004,        // JSON.parse
  stringifyPerKB: 0.0045,   // JSON.stringify
  hashPerKB: 0.0035,        // SHA-256 (native)
  clickupPage: 4.0,         // parse + normalize + stage one raw ClickUp page of 100 tasks
  viewPerTask: 0.0068,      // build + stringify one task in a role view
  verifyLink: 0.15,        // HEAD, then the start of the page for the destination check         // one HTTPS verification (no body read)
  heroItem: 1.9,            // fetch landing data, parse, select, copy image bytes
  queueScan: 0.0004         // per link, building a queue's due list
};
function spend(tick, ms) { if (tick) tick.cpu = (tick.cpu || 0) + ms; }
function canSpend(tick, ms) { return !tick || !Number.isFinite(tick.limits.cpuBudgetMs) || (tick.cpu || 0) + ms <= tick.limits.cpuBudgetMs; }
function fetchesLeft(tick) { return tickStats ? tick.limits.externalFetches - tickStats.external : Infinity; }
/* A "heavy" step (assembling the snapshot, committing data, rebuilding the admin view) may run once per invocation
   even when its estimate alone fills the budget, but only as the first heavy step; everything else must fit. */
function allowHeavy(tick, estimate) {
  if (canSpend(tick, estimate)) return true;
  return !tick.heavyDone && (tick.cpu || 0) <= tick.limits.cpuBudgetMs * 0.5;
}
function storageLeft(tick) { return tickStats ? tick.limits.storageOps - tickStats.storage : Infinity; }
function countingBucket(bucket) {
  // Every R2 call counts toward the per-invocation limit for Cloudflare services.
  const wrap = (name) => (...args) => { if (tickStats) tickStats.storage += 1; return bucket[name](...args); };
  return { get: wrap("get"), put: wrap("put"), delete: wrap("delete"), head: wrap("head"), list: wrap("list"), __raw: bucket };
}
function syncIntervalMs(env) { return numEnv(env, "SYNC_INTERVAL_MINUTES", 5, 1, 60) * 60000; }
async function memoGet(key, ttlMs, loader) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await loader();
  memo.set(key, { at: Date.now(), value });
  if (memo.size > 80) memo.delete(memo.keys().next().value);
  return value;
}
function memoClear(prefix) { for (const key of [...memo.keys()]) if (!prefix || key.startsWith(prefix)) memo.delete(key); }
async function sha(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/* ---------------- Access JWT verification (unchanged from 2.1) ---------------- */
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
        map[key] = { role: normalizeRole(value.role), name: String(value.name || ""), marketerKey: String(value.marketerKey || value.marketer_key || "").trim().toLowerCase(), teamMemberKey: String(value.teamMemberKey || value.team_member_key || "").trim() };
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
function assertRecordRoleMapping(user) {
  if (user.role === "marketer" && !user.marketerKey) throw new WorkerError(403, "ROLE_MAPPING_REQUIRED", "Marketer ClickUp mapping is required.");
  if (user.role === "website_team" && !user.teamMemberKey) throw new WorkerError(403, "ROLE_MAPPING_REQUIRED", "Website team ClickUp mapping is required.");
}

/* ---------------- URL helpers ---------------- */
const listCache = new Map();
function cachedList(raw) {
  let v = listCache.get(raw);
  if (!v) { v = String(raw).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean); if (listCache.size > 50) listCache.clear(); listCache.set(raw, v); }
  return v;
}
/* ---- domain approvals ----
   Built-in trusted domains (APPROVED_DOMAINS, default kedaisini.com, grabsini.com, ordersini.co) plus domains the
   administrator approved in FlipHub (R2 config/domains.json). A blocked domain is never fetched, even a built-in one.
   Newly discovered domains stay "pending" (never fetched) until approved. */
const DEFAULT_APPROVED = "kedaisini.com,grabsini.com,ordersini.co,orderjom.com";
let domainState = { version: "0", approved: [], blocked: [], loadedAt: 0, decisions: {} };
function builtInDomains(env) { return cachedList(env.APPROVED_DOMAINS || DEFAULT_APPROVED); }
function approvedDomains(env) {
  const all = builtInDomains(env).concat(domainState.approved);
  return domainState.blocked.length ? all.filter((d) => domainState.blocked.indexOf(d) < 0) : all;
}
function setDomainConfig(cfg) {
  const decisions = (cfg && cfg.domains) || {};
  const approved = [], blocked = [];
  for (const d of Object.keys(decisions)) { if (decisions[d].state === "approved") approved.push(d); else if (decisions[d].state === "blocked") blocked.push(d); }
  domainState = { version: String((cfg && cfg.version) || "0"), approved, blocked, loadedAt: Date.now(), decisions };
}
async function loadDomainConfig(env, force) {
  const bucket = assetBucket(env);
  if (!bucket) return domainState;
  if (!force && Date.now() - domainState.loadedAt < 30000) return domainState;
  const raw = bucket.__raw || bucket;
  try { const obj = await raw.get(KEYS.domainConfig); setDomainConfig(obj ? JSON.parse(await obj.text()) : null); } catch (err) { domainState.loadedAt = Date.now(); }
  return domainState;
}
/* Approval state of a URL's host: approved | blocked | pending. */
function domainStateOf(url, env) { return typeof url === "string" ? memoUrl("ds", url, env, () => domainStateOfRaw(url, env)) : "invalid"; }
function domainStateOfRaw(url, env) {
  const u = parseUrl(url); if (!u) return "invalid";
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (domainState.blocked.length && hostMatches(host, domainState.blocked)) return "blocked";
  if (hostMatches(host, approvedDomains(env))) return "approved";
  const reg = registeredDomain(host);
  if (reg && domainState.blocked.indexOf(reg) >= 0) return "blocked";
  return "pending";
}

/* ---- Public Suffix List: registered domain of a host (e.g. shop.example.com.my -> example.com.my) ---- */
let pslSets = null;
// Parsed lazily per top-level label: a lookup for *.com.my parses only the "my" rules (a few dozen), never the whole list.
function psl(tld) {
  pslSets = pslSets || new Map();
  let sets = pslSets.get(tld);
  if (sets) return sets;
  const rules = new Set(), wild = new Set(), exc = new Set();
  const src = Object.prototype.hasOwnProperty.call(PSL_BY_TLD, tld) ? PSL_BY_TLD[tld] : "";
  if (src) for (const r of src.split("\n")) { if (r.startsWith("!")) exc.add(r.slice(1)); else if (r.startsWith("*.")) wild.add(r.slice(2)); else rules.add(r); }
  sets = { rules, wild, exc };
  pslSets.set(tld, sets);
  return sets;
}
const regMemo = new Map();
function registeredDomain(host) {
  host = String(host || "").toLowerCase().replace(/\.$/, "");
  if (!host || isIpHost(host) || host.indexOf(".") < 0) return null;
  if (regMemo.has(host)) return regMemo.get(host);
  const labels = host.split(".");
  const { rules, wild, exc } = psl(labels[labels.length - 1]);
  let suffixLen = 1;   // default rule "*": the last label is a public suffix
  for (let i = 0; i < labels.length; i += 1) {
    const cand = labels.slice(i).join(".");
    const parent = labels.slice(i + 1).join(".");
    if (exc.has(cand)) { suffixLen = labels.length - i - 1; break; }
    if (rules.has(cand) || (parent && wild.has(parent))) { suffixLen = labels.length - i; break; }
  }
  const reg = labels.length > suffixLen ? labels.slice(labels.length - suffixLen - 1).join(".") : null;
  if (regMemo.size > 5000) regMemo.clear();
  regMemo.set(host, reg);
  return reg;
}
function isIpHost(host) { return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.indexOf(":") >= 0 || /^\[/.test(host); }
/* 2.6.6 §23: the browser recovery utility reports resource and image destinations. Every one of them is
   re-validated here (defence in depth): approved HTTPS hosts only, no credentials, no non-standard ports and
   never a private, loopback, link-local, CGNAT, metadata or otherwise non-public destination (SSRF + DNS
   rebinding protection). Legitimate approved landing pages and image CDN hosts are unaffected. */
const UNSAFE_HOSTNAME = /\.(localhost|local|internal|intranet|lan|home|corp|arpa|onion|ip6-arity\.invalid)$/i;
function isUnsafeNetworkHost(host) {
  const h = String(host || "").toLowerCase().replace(/\.$/, "");
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost") || UNSAFE_HOSTNAME.test(h)) return true;
  if (h.indexOf(".") < 0) return true;
  if (isIpHost(h)) {
    const parts = h.split(".").map((x) => Number(x));
    if (parts.length === 4 && parts.every((n) => n >= 0 && n <= 255)) {
      const [a, b] = parts;
      if (a === 0 || a === 10 || a === 127) return true;                                  // this-network, private, loopback
      if (a === 169 && b === 254) return true;                                            // link-local + cloud metadata
      if (a === 172 && b >= 16 && b <= 31) return true;                                   // private
      if (a === 192 && b === 168) return true;                                            // private
      if (a === 100 && b >= 64 && b <= 127) return true;                                  // CGNAT
      if (a === 198 && (b === 18 || b === 19)) return true;                               // benchmarking
      if (a >= 224) return true;                                                          // multicast / reserved / broadcast
    }
    return true;                                                                          // literal IPs that are not public IPv4 are refused
  }
  if (h.startsWith("[") || h.indexOf(":") >= 0) return true;                              // IPv6 literals are not approved destinations
  return false;
}
/* A browser-reported source URL is only accepted when it is a public HTTPS URL on an approved image host or
   on the same website host as the product itself. */
function assertSafeRecoverySource(raw, env, websiteUrl) {
  const clean = sanitizeLinkUrl(String(raw || ""));
  if (!clean) throw new WorkerError(400, "UNSAFE_SOURCE_URL", "The reported image address is not a usable HTTPS URL.");
  let u;
  try { u = new URL(clean); } catch (err) { throw new WorkerError(400, "UNSAFE_SOURCE_URL", "The reported image address could not be parsed."); }
  if (u.protocol !== "https:") throw new WorkerError(400, "UNSAFE_SOURCE_URL", "Only HTTPS image addresses are accepted.");
  if (u.username || u.password) throw new WorkerError(400, "UNSAFE_SOURCE_URL", "Image addresses with credentials are refused.");
  if (u.port && u.port !== "443") throw new WorkerError(400, "UNSAFE_SOURCE_URL", "Image addresses must use the standard HTTPS port.");
  if (isUnsafeNetworkHost(u.hostname)) throw new WorkerError(400, "UNSAFE_SOURCE_URL", "Image addresses pointing at private or non-public destinations are blocked.");
  const okImageHost = isApprovedImageUrl(clean, env);
  const okWebsiteHost = Boolean(websiteUrl) && hostMatches(u.hostname, [urlInfo(websiteUrl).host || ""]);
  if (!okImageHost && !okWebsiteHost) throw new WorkerError(400, "IMAGE_HOST_NOT_APPROVED", "The image address is not an approved image host for this product.");
  return clean;
}

function isInternalHost(host) {
  host = String(host || "").toLowerCase().replace(/\.$/, "");
  return !host || isIpHost(host) || host === "localhost" || /\.(localhost|local|internal|intranet|lan|home|corp|arpa)$/.test(host) || host.indexOf(".") < 0;
}
/* Parts of a website URL as shown in the Website Links directory and the domain registry. */
const urlInfoMemo = new Map();
function urlInfo(url) {
  if (typeof url === "string" && urlInfoMemo.has(url)) return urlInfoMemo.get(url);
  const v = urlInfoRaw(url);
  if (typeof url === "string") { if (urlInfoMemo.size > 20000) urlInfoMemo.clear(); urlInfoMemo.set(url, v); }
  return v;
}
function urlInfoRaw(url) {
  const u = parseUrl(url); if (!u) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  const reg = registeredDomain(host);
  return { host, registered: reg, subdomain: reg && host !== reg ? host.slice(0, -reg.length - 1) : "", protocol: u.protocol.replace(":", "") };
}
function approvedImageHosts(env) { return cachedList(env.APPROVED_IMAGE_HOSTS || DEFAULT_IMAGE_HOSTS.join(",")); }
/* URL checks are pure functions of (configuration, URL); the queues evaluate the same links every run. */
const urlMemos = new Map();
let memoCfg = { a: null, i: null, v: null, kinds: null };
function memoUrl(kind, raw, env, fn) {
  // The memo is valid for one configuration (approved domains, image hosts, administrator decisions). Comparing the
  // three values is cheaper than building a key string on every call (this runs for every link on every run).
  if (memoCfg.a !== (env.APPROVED_DOMAINS || "") || memoCfg.i !== (env.APPROVED_IMAGE_HOSTS || "") || memoCfg.v !== domainState.version || !memoCfg.kinds) {
    memoCfg = { a: env.APPROVED_DOMAINS || "", i: env.APPROVED_IMAGE_HOSTS || "", v: domainState.version, kinds: Object.create(null) };
  }
  let memo = memoCfg.kinds[kind];
  if (!memo) { memo = new Map(); memoCfg.kinds[kind] = memo; }
  let v = memo.get(raw);
  if (v === undefined) { v = fn(); if (memo.size > 20000) memo.clear(); memo.set(raw, v); }
  return v;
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
function isApprovedWebsiteUrl(raw, env) { return typeof raw === "string" ? memoUrl("w", raw, env, () => isApprovedWebsiteUrlRaw(raw, env)) : false; }
function isApprovedWebsiteUrlRaw(raw, env) {
  const u = parseUrl(raw); if (!u) return false;
  if (u.port && u.port !== "80" && u.port !== "443") return false;
  if (isInternalHost(u.hostname)) return false;
  return hostMatches(u.hostname.toLowerCase().replace(/\.$/, ""), approvedDomains(env));
}
function isEmbeddableUrl(raw, env) { return typeof raw === "string" ? memoUrl("e", raw, env, () => isEmbeddableUrlRaw(raw, env)) : false; }
function isEmbeddableUrlRaw(raw, env) {
  const u = parseUrl(raw); if (!u) return false;
  if (u.protocol !== "https:") return false;
  if (u.port && u.port !== "443") return false;
  if (isInternalHost(u.hostname)) return false;
  return hostMatches(u.hostname.toLowerCase().replace(/\.$/, ""), approvedDomains(env));
}
function isApprovedImageUrl(raw, env) {
  const u = parseUrl(raw); if (!u) return false;
  if (u.protocol !== "https:") return false;
  if (u.port && u.port !== "443") return false;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  return hostMatches(host, approvedDomains(env)) || hostMatches(host, approvedImageHosts(env));
}
/* Website links are kept whatever their domain (never silently dropped); fetching is decided separately by the domain
   approval state. Only http/https URLs without credentials, at most 2048 characters, are valid. */
function sanitizeLinkUrl(raw) {
  if (typeof raw !== "string") return null;
  let text = raw.trim();
  if (!text || text.length > 2048) return null;
  if (!/^https?:\/\//i.test(text) && /^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(text)) text = "http://" + text;   // "shop.example.com" typed without a scheme
  const u = parseUrl(text);
  if (!u || !u.hostname || u.hostname.indexOf(".") < 0) return null;
  return u.toString();
}
function linkFields(raw, prefix) {
  const out = {};
  const url = sanitizeLinkUrl(raw);
  out[prefix + "_link"] = url;
  if (!url && raw !== null && raw !== undefined && String(raw).trim()) out[prefix + "_link_invalid"] = safeText(String(raw), 300);
  return out;
}
function sanitizeCompanyUrl(raw, env) {
  const u = parseUrl(typeof raw === "string" ? raw : ""); if (!u) return null;
  if (!isApprovedWebsiteUrl(u.toString(), env)) return null;
  return u.toString();
}
function sanitizeTiktokUrl(raw) {
  const u = parseUrl(typeof raw === "string" ? raw : ""); if (!u || u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase();
  return host === "tiktok.com" || host.endsWith(".tiktok.com") ? u.toString() : null;
}
function httpsCandidateFrom(raw, env) { return typeof raw === "string" ? memoUrl("h", raw, env, () => httpsCandidateFromRaw(raw, env)) : null; }
function httpsCandidateFromRaw(raw, env) {
  const safe = sanitizeCompanyUrl(raw, env); if (!safe) return null;
  const u = new URL(safe);
  if (u.protocol === "https:") return u.toString();
  u.protocol = "https:"; if (u.port === "80") u.port = "";
  return u.toString();
}

/* ---------------- ClickUp read-only requests ---------------- */
let tickStats = null;
async function clickupFetch(env, path, options) {
  const maxRetries = options && options.retries !== undefined ? options.retries : MAX_RETRIES, timeoutMs = (options && options.timeoutMs) || CLICKUP_TIMEOUT_MS;
  if (!env.CLICKUP_API_TOKEN) throw new WorkerError(503, "TOKEN_NOT_CONFIGURED", "ClickUp token is not configured on the Worker.");
  if (!env.CLICKUP_LIST_ID) throw new WorkerError(503, "LIST_NOT_CONFIGURED", "ClickUp List ID is not configured on the Worker.");
  let lastCode = "UPSTREAM_ERROR", lastStatus = 502;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    if (tickStats) { tickStats.clickup += 1; tickStats.external += 1; }
    try {
      // GET only: FlipHub never writes to ClickUp.
      const res = await fetch(`${CLICKUP_BASE}${path}`, { method: "GET", headers: { Authorization: env.CLICKUP_API_TOKEN, Accept: "application/json" }, signal: ctrl.signal });
      clearTimeout(timer);
      if (res.status === 429) {
        lastCode = "RATE_LIMITED"; lastStatus = 429;
        const ra = Number(res.headers.get("Retry-After")) || attempt + 1;
        if (attempt < maxRetries) { await sleep(Math.min(ra * 1000, 5000)); continue; }
        throw Object.assign(new WorkerError(429, "RATE_LIMITED", "ClickUp rate limit reached. Retry shortly."), { retryAfterMs: Math.min(ra * 1000, 120000) });
      }
      if (res.status === 401 || res.status === 403) throw new WorkerError(502, "CLICKUP_AUTH_FAILED", "ClickUp authorization failed.");
      if (res.status === 404) throw new WorkerError(404, "NOT_FOUND", "The configured ClickUp list or task was not found.");
      if (res.status >= 500) {
        lastCode = "UPSTREAM_ERROR"; lastStatus = 502;
        if (attempt < maxRetries) { await sleep(400 * Math.pow(2, attempt)); continue; }
        throw new WorkerError(502, "UPSTREAM_ERROR", "ClickUp request failed.");
      }
      if (!res.ok) throw new WorkerError(502, "UPSTREAM_ERROR", "ClickUp request failed.");
      return await res.json();
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof WorkerError) throw err;
      lastCode = "UPSTREAM_TIMEOUT"; lastStatus = 504;
      if (attempt < maxRetries) { await sleep(400 * Math.pow(2, attempt)); continue; }
      throw new WorkerError(504, "UPSTREAM_TIMEOUT", "ClickUp request timed out.");
    }
  }
  throw new WorkerError(lastStatus, lastCode, "ClickUp request failed.");
}
async function fetchFieldDefs(env) {
  const data = await clickupFetch(env, `/list/${encodeURIComponent(String(env.CLICKUP_LIST_ID))}/field`);
  const fields = Array.isArray(data.fields) ? data.fields : [];
  const approved = new Set(Object.values(FIELD_IDS));
  const publicField = String(env.PUBLIC_APPROVAL_FIELD_ID || "").trim();
  if (publicField) approved.add(publicField);
  const byName = (names) => fields.find((f) => f && f.name && !SENSITIVE_FIELD_NAME.test(String(f.name)) && names.indexOf(normalizeName(f.name)) >= 0) || null;
  const html = byName(HTML_ORDER_FORM_NAMES);
  const requestSample = byName(REQUEST_SAMPLE_NAMES);
  const contentBrief = byName(CONTENT_BRIEF_NAMES);
  const shopee = byName(SHOPEE_NAMES);
  const extraIds = {};
  [html, requestSample, contentBrief, shopee].forEach((f) => { if (f) approved.add(String(f.id)); });
  for (const [key, names] of Object.entries(EXTRA_SAFE_FIELD_NAMES)) {
    const f = byName(names);
    if (f) { approved.add(String(f.id)); extraIds[key] = String(f.id); }
  }
  if (env && env.CLICKUP_EXTRA_CUSTOM_FIELDS) {
    try {
      const parsed = JSON.parse(String(env.CLICKUP_EXTRA_CUSTOM_FIELDS));
      for (const [k, fid] of Object.entries(parsed || {})) {
        if (/^[a-z][a-z0-9_]{1,40}$/.test(k) && typeof fid === "string") {
          const hit = fields.find((f) => f && String(f.id) === fid && !SENSITIVE_FIELD_NAME.test(String(f.name || "")));
          if (hit) { approved.add(String(hit.id)); extraIds[k] = String(hit.id); }
        }
      }
    } catch (err) {}
  }
  const defs = {}, readOnlyDefs = [];
  const UNSUPPORTED_READ_TYPES = new Set(["formula", "rollup", "progress", "auto_progress", "count_tasks", "tasks", "location", "emoji_rating", "automatic_progress"]);
  for (const f of fields) {
    if (!f || !f.id || SENSITIVE_FIELD_NAME.test(String(f.name || ""))) continue;
    const options = f.type_config && Array.isArray(f.type_config.options) ? f.type_config.options.map((o) => ({ id: String(o.id || ""), name: safeText(o.name || o.label, 120), orderindex: o.orderindex })) : [];
    if (approved.has(String(f.id))) defs[String(f.id)] = { id: String(f.id), name: safeText(f.name, 80), type: String(f.type || ""), options };
    else if (UNSUPPORTED_READ_TYPES.has(String(f.type || "").toLowerCase())) readOnlyDefs.push({ id: String(f.id), name: safeText(f.name, 80), type: String(f.type || ""), reason: "Computed or read-only ClickUp field" });
  }
  return { defs, readOnlyDefs, htmlOrderFormId: html ? String(html.id) : null, requestSampleId: requestSample ? String(requestSample.id) : null, contentBriefId: contentBrief ? String(contentBrief.id) : null, shopeeId: shopee ? String(shopee.id) : null, extraIds };
}
async function fetchStatuses(env, listId) {
  const data = await clickupFetch(env, `/list/${encodeURIComponent(String(listId || env.CLICKUP_LIST_ID))}`);
  return (Array.isArray(data.statuses) ? data.statuses : []).map((item, index) => ({
    id: String(item.id || index),
    status: safeText(item.status || item.name, 80) || "UNKNOWN",
    color: /^#[0-9a-fA-F]{6}$/.test(item.color || "") ? item.color : "",
    orderindex: safeNumber(item.orderindex) !== null ? safeNumber(item.orderindex) : index,
    type: safeText(item.type, 40) || "custom"
  })).sort((a, b) => a.orderindex - b.orderindex);
}
function safeText(value, maxLength) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\r\n?/g, "\n").trim();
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
function displayName(raw) {
  const text = safeText(raw, 120) || "";
  const base = text.split("|")[0].trim();
  return base || text;
}
function cleanUser(user) {
  if (!user) return null;
  if (typeof user === "string" || typeof user === "number") return { id: String(user), username: "", name: "" };
  const username = safeText(user.username, 120) || "";
  const name = displayName(user.username || user.name) || "";
  return { id: user.id !== undefined && user.id !== null ? String(user.id) : "", username, name };
}
function resolveFieldValue(cf, def, maxLength) {
  if (!cf) return null;
  const value = cf.value;
  if (value === null || value === undefined || value === "") return null;
  const type = String((def && def.type) || (cf && cf.type) || "");
  const options = (def && Array.isArray(def.options) && def.options.length ? def.options : null) || (cf && cf.type_config && Array.isArray(cf.type_config.options) ? cf.type_config.options : []) || [];
  if (type === "drop_down") {
    const option = options.find((o) => String(o.orderindex) === String(value) || String(o.id) === String(value));
    return option ? safeText(option.name || option.label, 120) : null;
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
  if (typeof value === "string") return safeText(value, maxLength || 240);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const parts = value.map((v) => (typeof v === "object" && v ? safeText(v.name || v.label || v.value, 80) : safeText(v, 80))).filter(Boolean);
    return parts.length ? parts.join(", ") : null;
  }
  return null;
}
function fieldValue(task, fieldId, defs, maxLength) {
  if (!fieldId) return null;
  const list = Array.isArray(task.custom_fields) ? task.custom_fields : [];
  const cf = list.find((f) => f && String(f.id) === String(fieldId));
  if (!cf || SENSITIVE_FIELD_NAME.test(String(cf.name || ""))) return null;
  return resolveFieldValue(cf, defs[String(fieldId)], maxLength);
}
function checkboxValue(task, fieldId, defs) {
  if (!fieldId) return null;
  const def = defs[String(fieldId)];
  const value = fieldValue(task, fieldId, defs);
  if (def && def.type === "checkbox") return value === true;
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value;
  const str = String(value).trim();
  if (/^(true|yes|active|enabled|1)$/i.test(str)) return true;
  if (/^(false|no|inactive|disabled|0)$/i.test(str)) return false;
  return safeText(str, 140);
}
function textOrNumber(value, maxLength) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map((v) => (typeof v === "object" ? v.name || v.username : v)).filter(Boolean).join(", ") || null;
  return safeText(value, maxLength);
}

/* ---------------- marketers: native ClickUp assignees, matched by stable user ID ---------------- */
async function loadMarketerConfig(env, bucket) {
  let custom = {};
  if (env.MARKETER_USERS_JSON) { try { custom = Object.assign(custom, JSON.parse(env.MARKETER_USERS_JSON) || {}); } catch (err) {} }
  if (bucket) {
    try { const stored = await bucket.get(KEYS.marketerMap); if (stored) custom = Object.assign(custom, JSON.parse(await stored.text()) || {}); } catch (err) {}
  }
  const verifiedOwner = new Map();
  VERIFIED_MARKETERS.forEach((m) => m.ids.forEach((id) => verifiedOwner.set(id, m.key)));
  const conflicts = [];
  const config = VERIFIED_MARKETERS.map((m) => {
    const ids = new Set(m.ids);
    let extra = [];
    if (Array.isArray(custom)) {
      const hit = custom.find((x) => x && (x.key === m.key || normalizeName(x.name) === normalizeName(m.name)));
      if (hit) extra = Array.isArray(hit.ids) ? hit.ids : [hit.id];
    } else if (custom && custom[m.key] !== undefined) extra = Array.isArray(custom[m.key]) ? custom[m.key] : [custom[m.key]];
    extra.map((v) => String(v === null || v === undefined ? "" : v).trim()).filter((v) => /^\d+$/.test(v)).forEach((id) => {
      const owner = verifiedOwner.get(id);
      if (owner && owner !== m.key) conflicts.push({ id, mappedTo: m.key, verifiedFor: owner });
      else ids.add(id);
    });
    return { key: m.key, name: m.name, ids: [...ids], verifiedIds: m.ids.slice() };
  });
  const byId = new Map();
  config.forEach((m) => m.ids.forEach((id) => byId.set(id, m)));
  return { list: config, byId, conflicts, storedMapping: custom };
}
function identifyAssignees(assignees, marketerConfig) {
  const marketers = [], unmapped = [], seen = new Set();
  for (const raw of Array.isArray(assignees) ? assignees : []) {
    if (!raw) continue;
    const id = raw.id !== undefined && raw.id !== null ? String(raw.id) : "";
    const match = id ? marketerConfig.byId.get(id) : null;
    if (match) {
      if (seen.has(match.key)) continue;
      seen.add(match.key);
      marketers.push({ key: match.key, name: match.name, id, confirmed: true });
    } else {
      unmapped.push({ id, name: displayName(raw.username || raw.name) || "Unknown" });
    }
  }
  return { marketers, unmapped };
}

/* ---------------- task normalization (approved fields only) ---------------- */
/* 2.6.7: every form ClickUp uses for a priority ({id:"1",priority:"urgent"}, 1, "1", "urgent") becomes 1 to 4; no priority is null. */
const PRIORITY_IDS = { urgent: 1, high: 2, normal: 3, low: 4 };
function normalizePriority(p) {
  if (p && typeof p === "object") return normalizePriority(p.id) || normalizePriority(p.priority || p.name);
  if (p === null || p === undefined || p === "" || typeof p === "boolean") return null;
  const n = Number(p);
  return [1, 2, 3, 4].includes(n) ? n : PRIORITY_IDS[String(p).trim().toLowerCase()] || null;
}
function normalizeTask(task, ctx) {
  if (!task || task.id === undefined || task.id === null) return null;
  const env = ctx.env, defs = ctx.defs;
  const people = identifyAssignees(task.assignees, ctx.marketers);
  const websiteRaw = fieldValue(task, FIELD_IDS.websiteAssignee, defs);
  const website = (Array.isArray(websiteRaw) ? websiteRaw : websiteRaw ? [websiteRaw] : []).map((u) => (u && typeof u === "object" && "username" in u ? u : cleanUser(u))).filter(Boolean);
  const status = task.status && task.status.status !== undefined ? String(task.status.status).trim() : "";
  const updatedMs = safeNumber(task.date_updated) || safeNumber(task.date_created) || 0;
  const record = {
    id: String(task.id),
    name: safeText(task.name, 240) || "",
    description: textOrNumber(typeof task.description === "string" ? task.description : "", 8000) || "",
    status: status || "UNKNOWN",
    status_color: task.status && /^#[0-9a-fA-F]{6}$/.test(task.status.color || "") ? task.status.color : "",
    status_type: safeText(task.status && task.status.type, 40) || "custom",
    marketers: people.marketers,
    unmapped_assignees: people.unmapped,
    website_assignees: website,
    my_link: null, sg_link: null,
    sku: textOrNumber(fieldValue(task, FIELD_IDS.sku, defs, 120), 120),
    niche: textOrNumber(fieldValue(task, FIELD_IDS.niche, defs, 120), 120),
    state_status: textOrNumber(fieldValue(task, FIELD_IDS.stateStatus, defs, 120), 120),
    total_variants: (function () { const v = fieldValue(task, FIELD_IDS.totalVariants, defs, 80); return typeof v === "number" ? v : textOrNumber(v, 80); })(),
    product_cost: textOrNumber(fieldValue(task, FIELD_IDS.productCost, defs, 2000), 2000),
    remarks: textOrNumber(fieldValue(task, FIELD_IDS.remarks, defs, 4000), 4000),
    tiktok_link: sanitizeTiktokUrl(fieldValue(task, FIELD_IDS.tiktokLink, defs)),
    html_order_form: ctx.htmlOrderFormId ? checkboxValue(task, ctx.htmlOrderFormId, defs) : null,
    request_sample: ctx.requestSampleId ? checkboxValue(task, ctx.requestSampleId, defs) : null,
    pixel_order_form: checkboxValue(task, FIELD_IDS.pixelOrderForm, defs),
    date_created: safeIsoFromMs(task.date_created),
    date_updated: safeIsoFromMs(task.date_updated),
    updated_ms: updatedMs,
    clickup_url: (function () { const u = parseUrl(typeof task.url === "string" ? task.url : ""); return u && /(^|\.)clickup\.com$/i.test(u.hostname) ? u.toString() : `https://app.clickup.com/t/${encodeURIComponent(String(task.id))}`; })(),
    start_date: safeIsoFromMs(task.start_date),
    due_date: safeIsoFromMs(task.due_date),
    priority: normalizePriority(task.priority),
    tags: Array.isArray(task.tags) ? task.tags.map((tg) => safeText(typeof tg === "string" ? tg : (tg && tg.name), 60)).filter(Boolean).slice(0, 20) : [],
    home_list: task.list && task.list.id !== undefined ? String(task.list.id) : null
  };
  /* The Website Assignee field was not delivered with this task: "no assignee" is then unknown, not confirmed. */
  if (!(Array.isArray(task.custom_fields) ? task.custom_fields : []).some((f) => f && f.id === FIELD_IDS.websiteAssignee)) record.website_assignees_unknown = true;
  Object.assign(record, linkFields(fieldValue(task, FIELD_IDS.myLink, defs), "my"), linkFields(fieldValue(task, FIELD_IDS.sgLink, defs), "sg"));
  if (ctx.extraIds && typeof ctx.extraIds === "object") {
    for (const [ek, fid] of Object.entries(ctx.extraIds)) {
      if (SENSITIVE_FIELD_NAME.test(ek)) continue;
      const ev = fieldValue(task, fid, defs, 500);
      if (ev !== null) record[ek] = ev;
    }
  }
  // Optional fields found by name in the list's field definitions (only when present, never credential-like fields).
  for (const cf of Array.isArray(task.custom_fields) ? task.custom_fields : []) {
    const name = String(cf && cf.name || "");
    if (!name || SENSITIVE_FIELD_NAME.test(name) || cf.value === undefined || cf.value === null || cf.value === "") continue;
    if (/shopee/i.test(name) && !record.shopee_link) { const u = parseUrl(String(cf.value)); if (u && u.protocol === "https:" && /(^|\.)shopee\.[a-z.]+$/i.test(u.hostname)) record.shopee_link = u.toString(); }
    else if (/content\s*brief/i.test(name) && !record.content_brief) {
      const u = parseUrl(String(cf.value).trim());
      record.content_brief = u && u.protocol === "https:" ? { url: u.toString() } : (typeof cf.value === "string" ? { text: safeText(cf.value, 1500) } : null);
    }
  }
  const publicField = String(env.PUBLIC_APPROVAL_FIELD_ID || "").trim();
  if (publicField) {
    const approved = fieldValue(task, publicField, defs);
    record.public_approved = approved === true || (typeof approved === "string" && /^(yes|true|approved|public|published|1)$/i.test(approved.trim()));
  }
  return record;
}
function canReadTask(user, task) {
  if (!user || !task) return false;
  if (user.role === "admin") return true;
  if (user.role === "marketer") {
    if (!user.marketerKey) return false;
    return Array.isArray(task.marketers) && task.marketers.some((m) => m.confirmed && m.key === user.marketerKey);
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
function viewKeyFor(user) {
  if (user.role === "admin") return "admin";
  const clean = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 60);
  if (user.role === "marketer") return "m-" + clean(user.marketerKey);
  return "w-" + clean(user.teamMemberKey);
}
function viewUsers(env) {
  const profiles = getRoleProfiles(env) || {};
  const users = new Map([["admin", { role: "admin" }]]);
  Object.values(profiles).forEach((p) => {
    if (p.role === "marketer" && p.marketerKey) users.set(viewKeyFor(p), { role: "marketer", marketerKey: p.marketerKey });
    if (p.role === "website_team" && p.teamMemberKey) users.set(viewKeyFor(p), { role: "website_team", teamMemberKey: p.teamMemberKey });
  });
  return users;
}

/* ---------------- R2 JSON helpers ---------------- */
function assetBucket(env) { return env.FLIPHUB_ASSETS || env.HERO_BUCKET || null; }
const JSON_META = { contentType: "application/json; charset=utf-8", cacheControl: "no-store" };
async function readJson(bucket, key) {
  const obj = await bucket.get(key);
  if (!obj) return { data: null, etag: null, kb: 0 };
  const text = await obj.text();
  const kb = text.length / 1024;
  try { return { data: JSON.parse(text), etag: obj.etag, kb }; } catch (err) { return { data: null, etag: obj.etag, kb }; }
}
async function writeJson(bucket, key, data, onlyIf) {
  return bucket.put(key, typeof data === "string" ? data : JSON.stringify(data), Object.assign({ httpMetadata: JSON_META }, onlyIf ? { onlyIf } : {}));
}
async function updateJson(bucket, key, fallback, mutator) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const current = await readJson(bucket, key);
    const data = current.data || fallback();
    const changed = await mutator(data);
    if (changed === false) return data;
    /* 2.6.0: the very first write of a document is create-only (If-None-Match: *). It used to be unconditional, so two
       Worker instances that both found no document could overwrite each other's reservation or index. */
    const res = await writeJson(bucket, key, data, current.etag ? { etagMatches: current.etag } : new Headers({ "If-None-Match": "*" }));
    if (res) return data;
    await sleep(40 + Math.random() * 120);
  }
  throw new WorkerError(409, "STORAGE_CONFLICT", "Concurrent update conflict. Retry shortly.");
}
function shardOf(id) { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return String(h % SHARDS).padStart(2, "0"); }
async function readMeta(bucket) { return (await readJson(bucket, KEYS.meta)).data || null; }
async function patchMeta(bucket, patch) {
  return updateJson(bucket, KEYS.meta, () => ({ schema: 2 }), (meta) => { (typeof patch === "function" ? patch(meta) : Object.assign(meta, patch)); return true; });
}
async function getMetaCached(env) {
  const bucket = assetBucket(env);
  if (!bucket) return null;
  return memoGet("meta", 3000, () => readMeta(bucket));
}

/* ---------------- background job lock (best-effort, etag-guarded) ---------------- */
async function acquireLock(bucket, owner) {
  let current = await bucket.get(KEYS.lock);
  if (!current) {
    await writeJson(bucket, KEYS.lock, { owner: "", expiresAt: 0 });
    current = await bucket.get(KEYS.lock);
    if (!current) return null;
  }
  let state = {};
  try { state = JSON.parse(await current.text()); } catch (err) { state = {}; }
  if (state.expiresAt && state.expiresAt > Date.now()) return null;
  const claimed = await writeJson(bucket, KEYS.lock, { owner, expiresAt: Date.now() + LOCK_TTL_MS, at: new Date().toISOString() }, { etagMatches: current.etag });
  return claimed ? { owner, etag: claimed.etag } : null;
}
async function renewLock(bucket, lock) {
  if (!lock) return false;
  const res = await writeJson(bucket, KEYS.lock, { owner: lock.owner, expiresAt: Date.now() + LOCK_TTL_MS, at: new Date().toISOString() }, { etagMatches: lock.etag });
  if (res) { lock.etag = res.etag; return true; }
  lock.lost = true;
  return false;
}
async function releaseLock(bucket, lock) {
  if (!lock || lock.lost) return;
  try { await writeJson(bucket, KEYS.lock, { owner: "", expiresAt: 0, releasedAt: new Date().toISOString() }, { etagMatches: lock.etag }); } catch (err) {}
}

/* ---------------- sync engine: incremental updates + periodic full reconciliation ---------------- */
function taskQuery(params) {
    return new URLSearchParams(Object.assign({
        include_closed: "true",
        include_timl: "true",
        subtasks: "false",
        archived: "false"
    }, params)).toString();
}
/* Change journal: incremental commits write only the changed detail shards plus snapshot/delta.json (changed tasks)
   and snapshot/changes.json; the full dataset (snapshot/data.json) is rewritten only by a reconciliation or a
   compaction. Readers that need every task apply the journal on load. */
async function loadData(tick) {
  if (tick.data !== undefined) return tick.data;
  const read = await readJson(tick.bucket, KEYS.data);
  spend(tick, read.kb * COST.parsePerKB);
  let data = read.data || null;
  const m = Object.assign({}, tick.meta || {}, tick.metaPatch || {});
  if (data && m.deltaCount) {
    const d = await readJson(tick.bucket, KEYS.delta);
    const c = await readJson(tick.bucket, KEYS.changes);
    spend(tick, (d.kb + c.kb) * COST.parsePerKB);
    if (d.data && d.data.base === data.dataVersion) data = applyDelta(data, d.data, c.data);
  }
  tick.data = data;
  return tick.data;
}
function applyDelta(data, delta, changes) {
  const map = new Map(data.tasks.map((t) => [t.id, t]));
  for (const id in (delta.tasks || {})) map.set(id, delta.tasks[id]);
  const tasks = [...map.values()].sort((a, b) => (b.updated_ms || 0) - (a.updated_ms || 0));
  return Object.assign({}, data, { tasks, dataVersion: delta.dataVersion || data.dataVersion, watermark: Math.max(data.watermark || 0, delta.watermark || 0), changes: changes && Array.isArray(changes.changes) ? changes.changes : data.changes });
}
function rememberRecent(prev, tasks) {
  const recent = Object.assign({}, prev || {});
  tasks.forEach((t) => { const ms = Number(t.updated_ms || t.date_updated) || 0; if (!recent[t.id] || recent[t.id] < ms) recent[t.id] = ms; });
  const keys = Object.keys(recent).sort((a, b) => recent[b] - recent[a]).slice(0, 400);
  const out = {}; keys.forEach((k) => { out[k] = recent[k]; });
  return out;
}
async function incrementalCommit(tick, updates) {
  const bucket = tick.bucket, at = new Date().toISOString();
  const meta = Object.assign({}, tick.meta || {}, tick.metaPatch || {});
  tick.metaPatch.recent = rememberRecent(meta.recent, updates);
  const byShard = {};
  updates.forEach((t) => { const sh = shardOf(t.id); (byShard[sh] = byShard[sh] || []).push(t); });
  const shardTasks = {}, prevMap = new Map(), fresh = [];
  for (const sh of Object.keys(byShard)) {
    const read = await readJson(bucket, `snapshot/details/${sh}.json`);
    spend(tick, read.kb * COST.parsePerKB);
    shardTasks[sh] = (read.data && read.data.tasks) || {};
    byShard[sh].forEach((t) => { const p = shardTasks[sh][t.id]; if (!p || (t.updated_ms || 0) > (p.updated_ms || 0)) { fresh.push(t); if (p) prevMap.set(t.id, p); } });
  }
  if (!fresh.length) return 0;
  const diff = diffTasks(prevMap, fresh, at);
  const shardHashes = Object.assign({}, meta.shardHashes || {});
  for (const sh of [...new Set(fresh.map((t) => shardOf(t.id)))]) {
    fresh.filter((t) => shardOf(t.id) === sh).forEach((t) => { shardTasks[sh][t.id] = t; });
    const text = JSON.stringify({ tasks: shardTasks[sh] });
    spend(tick, (text.length / 1024) * (COST.stringifyPerKB + COST.hashPerKB));
    await bucket.put(`snapshot/details/${sh}.json`, text, { httpMetadata: JSON_META });
    shardHashes[sh] = await sha(text);
  }
  const dataVersion = await sha(Object.keys(shardHashes).sort().map((k) => shardHashes[k]).join("|") + "|" + (meta.statusesHash || ""));
  // A snapshot written by 2.2 has no baseVersion: with an empty journal the current version is the dataset file's.
  const base = meta.baseVersion || (meta.deltaCount ? null : meta.dataVersion);
  const d = await readJson(bucket, KEYS.delta);
  const delta = d.data && d.data.base === base ? d.data : { base, tasks: {} };
  fresh.forEach((t) => { delta.tasks[t.id] = t; });
  delta.watermark = Math.max(delta.watermark || 0, meta.watermark || 0, ...fresh.map((t) => t.updated_ms || 0));
  delta.dataVersion = dataVersion;
  const deltaText = JSON.stringify(delta);
  spend(tick, ((d.kb || 0) * COST.parsePerKB) + (deltaText.length / 1024) * COST.stringifyPerKB);
  await writeJson(bucket, KEYS.delta, deltaText);
  if (diff.changes.length) {
    const c = await readJson(bucket, KEYS.changes);
    const list = diff.changes.concat((c.data && c.data.changes) || []).slice(0, 150);
    await writeJson(bucket, KEYS.changes, { changes: list });
    spend(tick, (c.kb || 0) * (COST.parsePerKB + COST.stringifyPerKB));
  }
  const links = await loadLinks(tick);
  if (links) {
    const byId = new Map(links.items.map((r) => [r[0], r]));
    fresh.forEach((t) => { if (t.my_link || t.sg_link) byId.set(t.id, [t.id, t.status, t.updated_ms || 0, t.my_link || null, t.sg_link || null]); else byId.delete(t.id); });
    tick.links = { dataVersion, items: [...byId.values()] };
    await writeJson(bucket, KEYS.links, tick.links);
    spend(tick, 83 * (COST.stringifyPerKB));
  }
  const newCount = fresh.filter((t) => !prevMap.has(t.id)).length;
  const deltaCount = Object.keys(delta.tasks).length;
  Object.assign(tick.metaPatch, { baseVersion: base, dataVersion, shardHashes, watermark: delta.watermark, taskCount: (meta.taskCount || 0) + newCount, deltaCount, compactDue: deltaCount > 150 });
  tick.data = undefined;
  tick.result.changes = diff.changes.length;
  notesFromChanges(tick, diff.changes);
  /* 2.6.7: incremental ClickUp commit — detect new/changed MY/SG URLs HERE (only `fresh` tasks, so
     no dataset parse and no extra CPU on Workers Free), then bump the existing hero lane. */
  try {
    const touched = new Set(diff.changes.filter((c) => /^(created|link|status)$/.test(c.kind)).map((c) => c.id));
    if (touched.size) await autoHero.onDataCommit({ tick, tasks: fresh.filter((t) => touched.has(t.id)), created: new Set(diff.changes.filter((c) => c.kind === "created").map((c) => c.id)) });
  }
  catch (err) { tick.result.autoHeroError = String(err && err.code || err && err.message || err).slice(0, 80); }
  memoClear("shard:");
  return fresh.length;
}
/* Compact work list for the HTTPS and hero queues, so queue runs do not parse the full dataset. */
function linksFromTasks(tasks, dataVersion) {
  return { dataVersion, items: tasks.filter((t) => t.my_link || t.sg_link).map((t) => [t.id, t.status, t.updated_ms || 0, t.my_link || null, t.sg_link || null]) };
}
async function loadLinks(tick) {
  if (tick.links) return tick.links;
  const read = await readJson(tick.bucket, KEYS.links);
  spend(tick, read.kb * COST.parsePerKB);
  const want = (tick.metaPatch && tick.metaPatch.dataVersion) || (tick.meta && tick.meta.dataVersion);
  if (read.data && Array.isArray(read.data.items) && (!want || read.data.dataVersion === want)) { tick.links = read.data; return tick.links; }
  const data = await loadData(tick);
  if (!data || !Array.isArray(data.tasks)) return null;
  tick.links = linksFromTasks(data.tasks, data.dataVersion);
  await writeJson(tick.bucket, KEYS.links, tick.links);
  return tick.links;
}
function linkTasks(links) { return (links && links.items || []).map((r) => ({ id: r[0], status: r[1], updated_ms: r[2], my_link: r[3], sg_link: r[4] })); }
function diffTasks(prevMap, nextTasks, at) {
  const changes = [];
  const key = (t, f) => JSON.stringify(t[f] === undefined ? null : t[f]);
  const marketerKeys = (t) => (t.marketers || []).map((m) => m.name).join(", ") || "—";
  const webNames = (t) => (t.website_assignees || []).map((u) => u.name || u.username).join(", ") || "—";
  const scope = (t) => ({ _m: (t.marketers || []).map((m) => m.key), _w: (t.website_assignees || []).map((u) => [u.id, u.username, u.name].filter(Boolean).map((v) => String(v).toLowerCase())).flat(), _open: !(t.website_assignees || []).length });
  const seen = new Set();
  for (const t of nextTasks) {
    seen.add(t.id);
    const p = prevMap.get(t.id);
    if (!p) { changes.push(Object.assign({ at, id: t.id, name: t.name, kind: "created", from: "", to: t.status }, scope(t))); continue; }
    if (p.status !== t.status) changes.push(Object.assign({ at, id: t.id, name: t.name, kind: "status", from: p.status, to: t.status }, scope(t)));
    if (marketerKeys(p) !== marketerKeys(t)) changes.push(Object.assign({ at, id: t.id, name: t.name, kind: "marketer", from: marketerKeys(p), to: marketerKeys(t) }, scope(t)));
    if (webNames(p) !== webNames(t)) changes.push(Object.assign({ at, id: t.id, name: t.name, kind: "website_assignee", from: webNames(p), to: webNames(t) }, scope(t)));
    if (p.name !== t.name) changes.push(Object.assign({ at, id: t.id, name: t.name, kind: "name", from: p.name, to: t.name }, scope(t)));
    if (key(p, "my_link") !== key(t, "my_link") || key(p, "sg_link") !== key(t, "sg_link")) changes.push(Object.assign({ at, id: t.id, name: t.name, kind: "link", from: "", to: [t.my_link ? "MY" : "", t.sg_link ? "SG" : ""].filter(Boolean).join(" + ") || "—" }, scope(t)));
    if (key(p, "sku") !== key(t, "sku")) changes.push(Object.assign({ at, id: t.id, name: t.name, kind: "sku", from: p.sku || "—", to: t.sku || "—" }, scope(t)));
  }
  return { changes, seen };
}
async function commitData(tick, nextTasks, extra) {
  const bucket = tick.bucket;
  // extra.lightPrev: header facts of the previous snapshot (no task list), used when the diff was computed earlier.
  const prev = extra.lightPrev || await loadData(tick);
  const prevTasks = !extra.lightPrev && prev && Array.isArray(prev.tasks) ? prev.tasks : [];
  const prevMap = new Map(prevTasks.map((t) => [t.id, t]));
  const at = new Date().toISOString();
  const sorted = nextTasks.slice().sort((a, b) => (b.updated_ms || 0) - (a.updated_ms || 0));
  const diff = extra.changes ? { changes: extra.changes.slice(), seen: null } : prev ? diffTasks(prevMap, sorted, at) : { changes: [], seen: new Set(sorted.map((t) => t.id)) };
  const changes = diff.changes, seen = diff.seen;
  if (extra.full && prev && !extra.changes) {
    prevTasks.forEach((t) => { if (!seen.has(t.id)) changes.push({ at, id: t.id, name: t.name, kind: "removed", from: t.status, to: "", _m: (t.marketers || []).map((m) => m.key), _w: [], _open: false }); });
  }
  return writeSnapshot(tick, sorted.map(taskRecord), changes, prev, extra, sorted);
}
/* A record is one task in serialized form plus the few fields the snapshot files need, so a snapshot can be written
   from staged lines without parsing or re-serializing the tasks. */
function taskRecord(t) { return { id: t.id, updated: t.updated_ms || 0, status: t.status, my: t.my_link || null, sg: t.sg_link || null, json: JSON.stringify(t) }; }
function recordLine(r) { return JSON.stringify([r.id, r.updated, r.status, r.my, r.sg]) + "\t" + r.json; }
function parseRecordLines(text) {
  const out = [];
  for (const line of text.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    const h = JSON.parse(line.slice(0, tab));
    out.push({ id: h[0], updated: h[1] || 0, status: h[2], my: h[3], sg: h[4], json: line.slice(tab + 1) });
  }
  return out;
}
async function autoHeroFromRecords(tick, records, changes, prev) {
  /* The change list names every created task, link change and status change, so nothing else has to be read or parsed.
     Without a previous snapshot (first run) every eligible product is new. */
  const names = {}, ids = prev ? new Set() : null;
  (changes || []).forEach((c) => { if (!c || !c.id) return; if (c.name) names[c.id] = c.name; if (ids && /^(created|link|status)$/.test(c.kind)) ids.add(c.id); });
  if (ids && !ids.size) return 0;
  const tasks = records.filter((r) => !ids || ids.has(r.id)).map((r) => ({ id: r.id, name: names[r.id] || "", status: r.status, my_link: r.my, sg_link: r.sg, updated_ms: r.updated }));
  return autoHero.onDataCommit({ tick, tasks, created: new Set((changes || []).filter((c) => c && c.kind === "created").map((c) => c.id)) });
}
async function writeSnapshot(tick, records, changes, prev, extra, objects) {
  const bucket = tick.bucket;
  const at = new Date().toISOString();
  records.sort((a, b) => b.updated - a.updated);
  let totalChars = 0;
  const shardParts = {};
  for (const r of records) { totalChars += r.json.length; const sh = shardOf(r.id); (shardParts[sh] = shardParts[sh] || []).push(JSON.stringify(r.id) + ":" + r.json); }
  spend(tick, (totalChars / 1024) * COST.hashPerKB + records.length * 0.0015);
  const shardTexts = {}, shardHashes = {};
  for (let i = 0; i < SHARDS; i += 1) {
    const sh = String(i).padStart(2, "0");
    shardTexts[sh] = `{"tasks":{${(shardParts[sh] || []).join(",")}}}`;
    shardHashes[sh] = await sha(shardTexts[sh]);
  }
  const statusesText = JSON.stringify(extra.statuses || (prev && prev.statuses) || []);
  const statusesHash = await sha(statusesText);
  const dataVersion = await sha(Object.keys(shardHashes).sort().map((k) => shardHashes[k]).join("|") + "|" + statusesHash);
  const watermark = records.reduce((max, r) => Math.max(max, r.updated || 0), 0);
  const unchanged = prev && prev.dataVersion === dataVersion;
  const data = {
    schema: 2, dataVersion, syncedAt: at,
    fullAt: extra.full ? at : (prev && prev.fullAt) || null,
    watermark: Math.max(watermark, (prev && prev.watermark) || 0),
    statuses: extra.statuses || (prev && prev.statuses) || [],
    defs: extra.defs || (prev && prev.defs) || {},
    htmlOrderFormId: extra.htmlOrderFormId !== undefined ? extra.htmlOrderFormId : (prev && prev.htmlOrderFormId) || null,
    changes: changes.concat((prev && prev.changes) || []).slice(0, 150)
  };
  if (!unchanged || extra.full) {
    const head = JSON.stringify(data);
    await writeJson(tick.bucket, KEYS.data, head.slice(0, -1) + (head.length > 2 ? "," : "") + `"tasks":[${records.map((r) => r.json).join(",")}]}`);
    const previous = (tick.meta && tick.meta.shardHashes) || {};
    for (const sh of Object.keys(shardTexts)) {
      if (previous[sh] === shardHashes[sh]) continue;
      await bucket.put(`snapshot/details/${sh}.json`, shardTexts[sh], { httpMetadata: JSON_META });
    }
    tick.metaPatch.shardHashes = shardHashes;
    tick.links = { dataVersion, items: records.filter((r) => r.my || r.sg).map((r) => [r.id, r.status, r.updated, r.my, r.sg]) };
    await writeJson(bucket, KEYS.links, tick.links);
    await writeJson(bucket, KEYS.head, { defs: data.defs, htmlOrderFormId: data.htmlOrderFormId, statuses: data.statuses, fullAt: data.fullAt });
    await writeJson(bucket, KEYS.changes, { changes: data.changes });
  }
  // The dataset file now contains everything: the journal starts again from this base.
  if ((tick.meta && tick.meta.deltaCount) || (tick.metaPatch && tick.metaPatch.deltaCount)) await bucket.delete(KEYS.delta);
  Object.assign(tick.metaPatch, { baseVersion: dataVersion, statusesHash, deltaCount: 0, compactDue: false });
  if (extra.full) tick.metaPatch.incrementalOverflow = false;
  tick.data = objects ? Object.assign(data, { tasks: objects }) : undefined;
  tick.metaPatch.dataVersion = dataVersion;
  tick.metaPatch.taskCount = records.length;
  tick.metaPatch.watermark = data.watermark;
  // Every task inside the incremental overlap window (2 minutes) plus recent others, at most 400 entries: lets
  // incremental runs skip tasks they have already seen without loading the dataset.
  const recent = {};
  let n = 0;
  for (const r of records) { const ms = r.updated || 0; if (n >= 400 || (ms < data.watermark - 180000 && (n >= 80 || ms < data.watermark - 600000))) break; recent[r.id] = ms; n += 1; }
  tick.metaPatch.recent = recent;
  tick.result.changes = changes.length;
  if (prev) notesFromChanges(tick, changes);
  /* 2.6.7: full reconciliation / journal compaction commit. Detection works from the COMPACT record
     headers and the change log only — the full task list is never parsed for this (Workers Free safe). */
  try { await autoHeroFromRecords(tick, records, changes, prev); } catch (err) { tick.result.autoHeroError = String(err && err.code || err && err.message || err).slice(0, 80); }
  memoClear("shard:");
  return data;
}
function mergeIncremental(baseTasks, updates) {
  const map = new Map(baseTasks.map((t) => [t.id, t]));
  updates.forEach((t) => { const cur = map.get(t.id); if (!cur || (t.updated_ms || 0) >= (cur.updated_ms || 0)) map.set(t.id, t); });
  return [...map.values()];
}
async function normalizeContext(tick, defsInfo) {
  if (!tick.marketers) tick.marketers = await loadMarketerConfig(tick.env, tick.bucket);
  // Field definitions live in the small head file, so normalizing a changed task never parses the dataset.
  let data = tick.data;
  if (!defsInfo && !data) { const head = (await readJson(tick.bucket, KEYS.head)).data; data = head || await loadData(tick); }
  const defs = defsInfo ? defsInfo.defs : (data && data.defs) || {};
  const htmlOrderFormId = defsInfo ? defsInfo.htmlOrderFormId : (data && data.htmlOrderFormId) || null;
  return { env: tick.env, defs, htmlOrderFormId, requestSampleId: defsInfo ? defsInfo.requestSampleId || null : null, contentBriefId: defsInfo ? defsInfo.contentBriefId || null : null, shopeeId: defsInfo ? defsInfo.shopeeId || null : null, extraIds: defsInfo ? defsInfo.extraIds || {} : {}, marketers: tick.marketers };
}
async function incrementalSync(tick) {
  const env = tick.env;
  // The watermark is kept in meta, so a run with no ClickUp changes never parses the dataset.
  const watermark = tick.meta && tick.meta.watermark ? tick.meta.watermark : ((await loadData(tick)) || {}).watermark;
  const since = Math.max(0, (watermark || 0) - 120000);
  let ctx = null;
  const updates = [];
  let complete = false;
  for (let page = 0; page < tick.limits.incrementalPages; page += 1) {
    const body = await clickupFetch(env, `/list/${encodeURIComponent(String(env.CLICKUP_LIST_ID))}/task?${taskQuery({ page: String(page), date_updated_gt: String(since), order_by: "updated", reverse: "true" })}`);
    const raw = Array.isArray(body.tasks) ? body.tasks : [];
    const lastPage = body.last_page === true || raw.length === 0;
    // Tasks re-seen through the overlap window are recognized from meta.recent without loading the dataset.
    const recent = (tick.meta && tick.meta.recent) || {};
    const unseen = raw.filter((task) => { const ms = Number(task.date_updated) || 0; return !(recent[task.id] && recent[task.id] >= ms); });
    if (!lastPage && page === tick.limits.incrementalPages - 1) {
      // Newest page entirely already seen: everything older in the window was seen too.
      if (!unseen.length) { spend(tick, 0.3); complete = true; break; }
      // More changes than this run may fetch: a reconciliation takes over; do not spend CPU normalizing them.
      spend(tick, 0.3); break;
    }
    spend(tick, 0.05 + COST.clickupPage * unseen.length / 100);
    if (unseen.length && !ctx) ctx = await normalizeContext(tick, null);
    unseen.forEach((task) => { const n = normalizeTask(task, ctx); if (n) updates.push(n); });
    if (body.last_page === true || raw.length === 0) { complete = true; break; }
  }
  if (!complete) { tick.result.fullDue = true; tick.metaPatch.incrementalOverflow = true; return { mode: "incremental", complete: false }; }
  // The query window overlaps the watermark by two minutes, so recently seen tasks come back: only tasks that are
  // new or newer than the stored copy are real updates.
  if (!updates.length) { tick.result.updated = 0; return { mode: "incremental", complete: true, updated: 0 }; }
  const updated = await incrementalCommit(tick, updates);
  tick.result.updated = updated;
  return { mode: "incremental", complete: true, updated };
}
async function fullSyncStep(tick) {
  const env = tick.env, bucket = tick.bucket;
  const maxPages = tick.limits.fullPagesPerRun;
  let job = (await readJson(bucket, KEYS.job)).data;
  const maxAge = tick.limits.mode === "free" ? numEnv(env, "FREE_JOB_MAX_AGE_MINUTES", 240, 60, 1440) * 60000 : JOB_MAX_AGE_MS;
  if (job && Date.now() - job.startedAt > maxAge) { await cleanupJob(bucket, job); job = null; }
  if (!job) {
    const defsInfo = await fetchFieldDefs(env);
    const statuses = await fetchStatuses(env);
    job = { runId: "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), startedAt: Date.now(), nextPage: 0, defs: defsInfo.defs, htmlOrderFormId: defsInfo.htmlOrderFormId, statuses, done: false };
    await writeJson(bucket, KEYS.job, job);
  }
  const ctx = await normalizeContext(tick, { defs: job.defs, htmlOrderFormId: job.htmlOrderFormId });
  let pagesThisRun = 0;
  while (!job.done && pagesThisRun < maxPages) {
    if (Date.now() > tick.deadline - 3000) break;
    if (!(pagesThisRun === 0 ? allowHeavy(tick, COST.clickupPage) : canSpend(tick, COST.clickupPage)) || fetchesLeft(tick) < 2 || storageLeft(tick) < 10) break;
    tick.heavyDone = true;
    const page = job.nextPage;
    const body = await clickupFetch(env, `/list/${encodeURIComponent(String(env.CLICKUP_LIST_ID))}/task?${taskQuery({ page: String(page), order_by: "created", reverse: "true" })}`);
    const raw = Array.isArray(body.tasks) ? body.tasks : [];
    const tasks = raw.map((task) => normalizeTask(task, ctx)).filter(Boolean);
    spend(tick, COST.clickupPage * Math.max(raw.length, 10) / 100);
    const last = body.last_page === true || (body.last_page === undefined && raw.length === 0);
    await writeJson(bucket, `sync/staging/${job.runId}/${String(page).padStart(4, "0")}.json`, { page, last, count: raw.length, tasks });
    job.nextPage = page + 1;
    job.done = last;
    pagesThisRun += 1;
    await writeJson(bucket, KEYS.job, job);
    await renewLock(bucket, tick.lock);
    if (page > 300) throw new WorkerError(502, "INVALID_PAGINATION", "ClickUp pagination did not terminate.");
  }
  tick.result.pages = pagesThisRun;
  if (!job.done) { tick.result.resumable = true; return { mode: "full", complete: false, nextPage: job.nextPage }; }
  // Assembly happens in two runs on the free profile: (a) validate and merge the staged pages, (b) diff and commit.
  const assembledKey = `sync/staging/${job.runId}/assembled.ndjson`;
  const prevCount = (tick.meta && tick.meta.taskCount) || 0;
  let collected = null;
  if (!job.assembled) {
    const mergeEstimate = Math.max(job.nextPage, 1) * 75 * (COST.parsePerKB + COST.stringifyPerKB) + 0.5;
    if ((tick.limits.separateAssembly && pagesThisRun > 0) || !allowHeavy(tick, mergeEstimate)) {
      tick.result.resumable = true; tick.result.assemblyPending = true;
      return { mode: "full", complete: false, nextPage: job.nextPage };
    }
    tick.heavyDone = true;
    // Assemble only a verifiably complete page sequence 0..N with the final page flagged last_page.
    collected = [];
    const seen = new Set();
    for (let page = 0; page < job.nextPage; page += 1) {
      const read = await readJson(bucket, `sync/staging/${job.runId}/${String(page).padStart(4, "0")}.json`);
      spend(tick, read.kb * COST.parsePerKB);
      const part = read.data;
      if (!part || part.page !== page || (page === job.nextPage - 1 && !part.last)) {
        await cleanupJob(bucket, job);
        throw new WorkerError(502, "INCOMPLETE_PAGINATION", "The page sequence could not be confirmed as complete; the previous snapshot is kept.");
      }
      part.tasks.forEach((t) => { if (!seen.has(t.id)) { seen.add(t.id); collected.push(t); } });
    }
    if (prevCount >= 50 && collected.length < prevCount * 0.5) {
      const pending = tick.meta && tick.meta.pendingDrop;
      if (!pending || Math.abs(pending.count - collected.length) > 5) {
        tick.metaPatch.pendingDrop = { count: collected.length, previous: prevCount, at: new Date().toISOString() };
        await cleanupJob(bucket, job);
        throw new WorkerError(409, "LARGE_DROP_UNCONFIRMED", `Full sync returned ${collected.length} tasks (previously ${prevCount}). Keeping the previous snapshot until a second full sync confirms.`);
      }
    }
    if (tick.limits.separateAssembly) {
      // Stored as record lines, so the write run can build every snapshot file without parsing the tasks again.
      const text = JSON.stringify({ count: collected.length }) + "\n" + collected.map((t) => recordLine(taskRecord(t))).join("\n");
      spend(tick, (text.length / 1024) * COST.stringifyPerKB);
      await bucket.put(assembledKey, text, { httpMetadata: { contentType: "application/x-ndjson; charset=utf-8" } });
      job.assembled = true;
      await writeJson(bucket, KEYS.job, job);
      tick.result.resumable = true; tick.result.assemblyPending = true; tick.result.merged = collected.length;
      return { mode: "full", complete: false, nextPage: job.nextPage };
    }
  } else {
    const writeRun = job.diffed || !(tick.meta && tick.meta.dataVersion);
    const commitEstimate = (prevCount || 900) * (writeRun ? 0.004 : 0.75 * 3 * COST.parsePerKB);
    if (!allowHeavy(tick, commitEstimate)) { tick.result.resumable = true; tick.result.assemblyPending = true; return { mode: "full", complete: false, nextPage: job.nextPage }; }
    tick.heavyDone = true;
    const obj = await bucket.get(assembledKey);
    const text = obj ? await obj.text() : "";
    const nl = text.indexOf("\n");
    let headLine = null;
    try { headLine = nl > 0 ? JSON.parse(text.slice(0, nl)) : null; } catch (err) { headLine = null; }
    const records = headLine ? parseRecordLines(text.slice(nl + 1)) : [];
    if (!headLine || headLine.count !== records.length) {
      await cleanupJob(bucket, job);
      throw new WorkerError(502, "INCOMPLETE_PAGINATION", "The assembled page sequence could not be read; the previous snapshot is kept.");
    }
    spend(tick, (text.length / 1024) * 0.0006 + records.length * 0.0008);
    if (writeRun) {
      // (b) write run: snapshot files are built from the record lines (no task parsing or re-serialization).
      tick.metaPatch.pendingDrop = null;
      const extra = { full: true, statuses: job.statuses, defs: job.defs, htmlOrderFormId: job.htmlOrderFormId };
      let changes = [], lightPrev = null;
      if (job.diffed) {
        const staged = (await readJson(bucket, `sync/staging/${job.runId}/diff.json`)).data || { changes: [], keep: [] };
        if (staged.keep && staged.keep.length) { const byId = new Map(records.map((r) => [r.id, r])); staged.keep.forEach((t) => byId.set(t.id, taskRecord(t))); records.length = 0; byId.forEach((r) => records.push(r)); }
        const head = (await readJson(bucket, KEYS.head)).data || {};
        const log = (await readJson(bucket, KEYS.changes)).data || {};
        const m = tick.meta || {};
        changes = staged.changes || [];
        lightPrev = { dataVersion: m.dataVersion, fullAt: m.lastFullAt || null, watermark: m.watermark || 0, statuses: head.statuses, defs: head.defs, htmlOrderFormId: head.htmlOrderFormId, changes: log.changes || [] };
      }
      await writeSnapshot(tick, records, changes, lightPrev, extra, null);
      tick.metaPatch.lastFullAt = new Date().toISOString();
      await cleanupJob(bucket, job);
      return { mode: "full", complete: true, count: records.length };
    }
    collected = records.map((r) => JSON.parse(r.json));
    spend(tick, (text.length / 1024) * COST.parsePerKB);
  }
  tick.metaPatch.pendingDrop = null;
  const extra = { full: true, statuses: job.statuses, defs: job.defs, htmlOrderFormId: job.htmlOrderFormId };
  const diffKey = `sync/staging/${job.runId}/diff.json`;
  let merged = collected;
  if (job.diffed) {
    // (b) write run: the diff was computed in the previous run; apply the kept tasks and write the snapshot.
    const staged = (await readJson(bucket, diffKey)).data || { changes: [], keep: [] };
    if (staged.keep && staged.keep.length) { const byId = new Map(collected.map((t) => [t.id, t])); staged.keep.forEach((t) => byId.set(t.id, t)); merged = [...byId.values()]; }
    const head = (await readJson(bucket, KEYS.head)).data || {};
    const log = (await readJson(bucket, KEYS.changes)).data || {};
    const m = tick.meta || {};
    extra.changes = staged.changes || [];
    extra.lightPrev = m.dataVersion ? { dataVersion: m.dataVersion, fullAt: m.lastFullAt || null, watermark: m.watermark || 0, statuses: head.statuses, defs: head.defs, htmlOrderFormId: head.htmlOrderFormId, changes: log.changes || [] } : null;
    if (!extra.lightPrev) delete extra.changes;
  } else {
    const prev = await loadData(tick);
    // Keep tasks created or updated after this job started (seen by incremental runs while the job was resuming).
    const keep = [];
    if (prev && Array.isArray(prev.tasks)) {
      const byId = new Map(collected.map((t) => [t.id, t]));
      prev.tasks.forEach((t) => {
        const cur = byId.get(t.id);
        if ((cur && (t.updated_ms || 0) > (cur.updated_ms || 0)) || (!cur && t.date_created && Date.parse(t.date_created) > job.startedAt)) { byId.set(t.id, t); keep.push(t); }
      });
      merged = [...byId.values()];
    }
    if (tick.limits.separateAssembly && prev) {
      // (a) diff run (free profile): compute what changed against the current snapshot, save it, write next run.
      const at = new Date().toISOString();
      const prevMap = new Map(prev.tasks.map((t) => [t.id, t]));
      const diff = diffTasks(prevMap, merged, at);
      prev.tasks.forEach((t) => { if (!diff.seen.has(t.id)) diff.changes.push({ at, id: t.id, name: t.name, kind: "removed", from: t.status, to: "", _m: (t.marketers || []).map((x) => x.key), _w: [], _open: false }); });
      spend(tick, merged.length * 0.75 * COST.parsePerKB);
      await writeJson(bucket, diffKey, { changes: diff.changes, keep });
      job.diffed = true;
      await writeJson(bucket, KEYS.job, job);
      tick.result.resumable = true; tick.result.assemblyPending = true; tick.result.diffed = diff.changes.length;
      return { mode: "full", complete: false, nextPage: job.nextPage };
    }
  }
  await commitData(tick, merged, extra);
  tick.metaPatch.lastFullAt = new Date().toISOString();
  await cleanupJob(bucket, job);
  return { mode: "full", complete: true, count: merged.length };
}
async function cleanupJob(bucket, job) {
  try {
    const listed = await bucket.list({ prefix: `sync/staging/${job.runId}/`, limit: 1000 });
    const keys = (listed.objects || []).map((o) => o.key);
    if (keys.length) await bucket.delete(keys);
  } catch (err) {}
  try { await bucket.delete(KEYS.job); } catch (err) {}
}
async function syncPhase(tick, opts) {
  const env = tick.env, meta = tick.meta || {};
  const now = Date.now();
  if (!env.CLICKUP_API_TOKEN || !env.CLICKUP_LIST_ID) throw new WorkerError(503, env.CLICKUP_API_TOKEN ? "LIST_NOT_CONFIGURED" : "TOKEN_NOT_CONFIGURED", "ClickUp is not configured on the Worker.");
  if (!opts.force && meta.nextRetryAt && Date.parse(meta.nextRetryAt) > now) { tick.result.sync = "backoff"; return; }
  // Decide from meta (small) whenever possible; the dataset itself is only parsed when work needs it.
  const data = meta.dataVersion ? { fullAt: meta.lastFullAt || (await loadData(tick) || {}).fullAt } : await loadData(tick);
  const jobExists = Boolean((await readJson(tick.bucket, KEYS.job)).data);
  const fullEvery = tick.limits.fullReconcileMs;
  const fullDue = !data || !data.fullAt || now - Date.parse(data.fullAt) > fullEvery || meta.fullDue;
  tick.metaPatch.lastAttemptAt = new Date(now).toISOString();
  const started = Date.now();
  let outcome;
  // Compaction folds a long journal back into the dataset, in a run of its own.
  if (data && meta.compactDue && !jobExists && !tick.heavyDone && allowHeavy(tick, (meta.taskCount || 900) * 0.75 * (2 * COST.parsePerKB + COST.stringifyPerKB + COST.hashPerKB))) {
    tick.heavyDone = true;
    const full = await loadData(tick);
    if (full) { await commitData(tick, full.tasks, { full: false }); tick.result.compacted = true; }
  }
  if (data && (jobExists || fullDue || opts.force === "full") && opts.force !== "incremental") {
    // Always run the cheap incremental pass first when a reconciliation is due or in progress, so the dataset
    // becomes fresh (and failures clear) even if this run's budget only allows part of the full reconciliation.
    if (data.fullAt && !meta.incrementalOverflow) { try { const inc = await incrementalSync(tick); if (inc.complete) tick.freshAt = new Date().toISOString(); } catch (err) { tick.incrementalError = err; } }
    outcome = await fullSyncStep(tick);
  } else if (!data) {
    outcome = await fullSyncStep(tick);
  } else {
    outcome = await incrementalSync(tick);
    if (tick.result.fullDue) outcome = await fullSyncStep(tick);
  }
  tick.result.sync = outcome.mode + (outcome.complete ? "" : "-partial");
  tick.metaPatch.lastMode = outcome.mode;
  tick.metaPatch.lastDurationMs = Date.now() - started;
  tick.metaPatch.fullDue = outcome.mode === "full" && !outcome.complete;
  if (outcome.complete || tick.freshAt) tick.metaPatch.syncedAt = outcome.complete ? new Date().toISOString() : tick.freshAt;
  // Every ClickUp request in this run succeeded (a failure would have thrown): the outage is over, even if a
  // multi-run reconciliation is still in progress. "Last successful sync" moves only when data is current.
  if (!tick.incrementalError) {
    tick.metaPatch.consecutiveFailures = 0;
    tick.metaPatch.lastError = null;
    tick.metaPatch.nextRetryAt = null;
  }
}

/* ---------------- controlled external fetches (approved hosts only) ---------------- */
async function fetchManual(startUrl, options, validateUrl) {
  let url = startUrl;
  const method = (options && options.method) || "GET";
  const chain = [];
  for (let hop = 0; hop < 5; hop += 1) {
    if (!validateUrl(url)) throw new WorkerError(400, "REDIRECT_NOT_ALLOWED", "URL is not an approved destination.");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), (options && options.timeoutMs) || 10000);
    if (tickStats) tickStats.external += 1;
    try {
      const res = await fetch(url, { method, redirect: "manual", headers: (options && options.headers) || { Accept: "text/html,application/json;q=0.8,*/*;q=0.5" }, signal: ctrl.signal });
      clearTimeout(timer);
      if (res.status >= 300 && res.status < 400 && res.status !== 304) {
        const loc = res.headers.get("Location");
        if (!loc) throw new WorkerError(502, "REDIRECT_INVALID", "Redirect without location.");
        let next;
        try { next = new URL(loc, url).toString(); } catch (err) { throw new WorkerError(502, "REDIRECT_INVALID", "Invalid redirect."); }
        chain.push(next);
        if (!validateUrl(next)) throw new WorkerError(502, "REDIRECT_NOT_ALLOWED", "Redirect left approved destinations.");
        url = next; continue;
      }
      let retryAfterMs = 0;
      if (res.status === 429) {
        const ra = res.headers.get("Retry-After");
        if (ra) {
          const secs = Number(ra);
          if (Number.isFinite(secs) && secs > 0) retryAfterMs = Math.min(secs * 1000, 86400000);
          else { const dt = Date.parse(ra); if (Number.isFinite(dt) && dt > Date.now()) retryAfterMs = Math.min(dt - Date.now(), 86400000); }
        }
      }
      return { res, url, chain, retryAfterMs };
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof WorkerError) throw err;
      const msg = String(err && err.message || "");
      const code = ctrl.signal.aborted ? "TIMEOUT" : /dns|resolve|not known|enotfound|nxdomain/i.test(msg) ? "DNS_FAILED" : /ssl|tls|certificate|handshake/i.test(msg) ? "TLS_FAILED" : "UNREACHABLE";
      throw new WorkerError(504, code, "External request failed.");
    }
  }
  throw new WorkerError(502, "TOO_MANY_REDIRECTS", "Too many redirects.");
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
  const len = Number(res.headers.get("Content-Length"));
  if (Number.isFinite(len) && len > maxBytes) throw new WorkerError(413, "CONTENT_TOO_LARGE", "Image is too large.");
  const buffer = await res.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw new WorkerError(413, "CONTENT_TOO_LARGE", "Image is too large.");
  return buffer;
}
/* Cloudflare 52x codes describe the website's own server, not FlipHub: 525 = the origin failed the TLS handshake,
   526 = the origin's certificate is invalid; 520-524 = origin errors/timeouts. 403/429 = automated requests refused. */
function httpReason(status) {
  if (status === 525) return "ORIGIN_TLS_HANDSHAKE";          // SSL/TLS handshake between Cloudflare and the origin failed
  if (status === 526) return "ORIGIN_CERT_INVALID";           // origin certificate invalid
  if (status === 530) return "ORIGIN_DNS_ERROR";              // Cloudflare 530 / 1016: origin DNS error
  if (status >= 520 && status <= 524) return "ORIGIN_ERROR_" + status;
  if (status === 502 || status === 503 || status === 504) return "SITE_UNAVAILABLE_" + status;
  if (status === 403 || status === 429) return "AUTOMATION_REFUSED_" + status;
  if (status === 404 || status === 410) return "PAGE_NOT_FOUND_" + status;
  return "HTTP_" + status;
}
/* Failure category for diagnostics and the UI (the original reason code is always kept as well). */
function failureCategory(reason) {
  const r = String(reason || "");
  if (!r) return null;
  if (r === "MAINTENANCE_PAGE") return "maintenance";
  if (r === "SOFT_404_PAGE") return "not_found";
  if (r === "ORIGIN_ERROR_PAGE") return "unavailable";
  if (r === "ORIGIN_TLS_HANDSHAKE" || r === "TLS_FAILED") return "tls";
  if (r === "ORIGIN_CERT_INVALID" || /CERT/.test(r)) return "certificate";
  if (r === "ORIGIN_DNS_ERROR" || r === "DNS_FAILED") return "dns";
  if (r === "TIMEOUT" || r === "ORIGIN_ERROR_522" || r === "ORIGIN_ERROR_524") return "timeout";
  if (/^(ORIGIN_ERROR_|SITE_UNAVAILABLE_|HTTP_5)/.test(r) || r === "UNREACHABLE") return "unavailable";
  if (r === "RATE_LIMITED" || /_429$/.test(r)) return "rate_limited";
  if (/^AUTOMATION_REFUSED_/.test(r)) return "refused";
  if (/^PAGE_NOT_FOUND_/.test(r)) return "not_found";
  if (/^REDIRECT_|TOO_MANY_REDIRECTS/.test(r)) return "redirect";
  if (r === "NOT_HTML") return "not_html";
  if (r === "DOMAIN_EXPIRED_PAGE") return "expired";
  return "other";
}
function normLink(u) { try { const x = new URL(u); return (x.hostname.toLowerCase().replace(/^www\./, "") + x.pathname.replace(/\/+$/, "")).toLowerCase(); } catch (err) { return String(u || "").toLowerCase(); } }
function editDistance(a, b) {
  const m = a.length, n = b.length, d = [];
  for (let i = 0; i <= m; i += 1) { d[i] = [i]; }
  for (let j = 0; j <= n; j += 1) d[0][j] = j;
  for (let i = 1; i <= m; i += 1) for (let j = 1; j <= n; j += 1) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}
/* 2.4.2: canonical current Website Team identities & safe migration of historical spellings. */
const WEBSITE_TEAM_CANONICAL = [
  { key: "hasnul", name: "Hasnul", aliases: ["hasnul"] },
  { key: "adamiskandar", name: "Adam Iskandar", aliases: ["adam iskandar", "iskandar"] },
  { key: "nadeel", name: "Nadeel", aliases: ["nadeel"] },
  { key: "farah", name: "Farah", aliases: ["farah"] },
  { key: "arisha", name: "Arisha", aliases: ["arisha", "arisya", "arisha zulfah binti abdul razak", "arisha zulfah"] }
];
function cleanPersonText(s) {
  return String(s || "").split("|")[0].trim().replace(/\s+/g, " ").toLowerCase();
}
function canonicalTeamEntry(raw) {
  const clean = cleanPersonText(raw);
  if (!clean) return null;
  const first = clean.split(" ")[0];
  for (const m of WEBSITE_TEAM_CANONICAL) {
    if (m.aliases.indexOf(clean) >= 0 || m.aliases.indexOf(first) >= 0) return m;
  }
  return null;
}
function canonicalTeamName(raw) { const m = canonicalTeamEntry(raw); return m ? m.name : null; }
function migratePeopleDoc(doc) {
  const out = doc && typeof doc === "object" ? Object.assign({}, doc) : { aliases: {} };
  const aliases = out.aliases && typeof out.aliases === "object" ? out.aliases : {};
  let changed = false;
  const next = {};
  for (const id of Object.keys(aliases)) {
    const entry = Object.assign({}, aliases[id] || {});
    if (entry.alias) {
      const canon = canonicalTeamName(entry.alias);
      if (canon && canon !== entry.alias) { entry.alias = canon; changed = true; }
    }
    next[id] = entry;
  }
  out.aliases = next;
  return { doc: out, changed };
}
function knownWebsiteTeamList(env) {
  const raw = cachedList(env.KNOWN_WEBSITE_TEAM || DEFAULT_WEBSITE_TEAM);
  const out = [], seen = new Set();
  for (const item of raw) {
    const m = canonicalTeamEntry(item);
    const key = m ? m.key : cleanPersonText(item).replace(/[^a-z0-9]+/g, "");
    const name = m ? m.name : String(item || "").trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ key, name });
  }
  for (const m of WEBSITE_TEAM_CANONICAL) {
    if (!seen.has(m.key)) { seen.add(m.key); out.push({ key: m.key, name: m.name }); }
  }
  return out;
}
/* Suggestion only (never applied automatically) for unconfirmed names. */
function suggestKnown(name, known) {
  const tokens = String(name || "").toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter((x) => x.length >= 3);
  const list = Array.isArray(known) ? known : WEBSITE_TEAM_CANONICAL;
  for (const item of list) {
    const label = typeof item === "string" ? (canonicalTeamName(item) || (item.charAt(0).toUpperCase() + item.slice(1))) : item.name;
    const matchTokens = cleanPersonText(label).split(" ").filter((x) => x.length >= 3);
    for (const k of matchTokens) {
      for (const tok of tokens) {
        if (tok === k || (k.length >= 5 && tok.length >= 5 && editDistance(tok, k) <= 1)) return { alias: label, group: "website_team" };
      }
    }
  }
  return null;
}
/* Embedding allowed by the response headers? X-Frame-Options (any value except ALLOWALL) or a CSP frame-ancestors list
   without * / https: means a browser will refuse to show the page in FlipHub's iframe. */
function embedPolicy(headers) {
  const xfo = String(headers.get("X-Frame-Options") || "").trim().toUpperCase();
  if (xfo && xfo !== "ALLOWALL") return { state: "restricted", reason: "X-Frame-Options: " + xfo.slice(0, 40) };
  const csp = String(headers.get("Content-Security-Policy") || "");
  const m = csp.match(/frame-ancestors\s+([^;]+)/i);
  if (m) {
    const v = m[1].trim();
    if (!/(^|\s)(\*|https:)(\s|$)/i.test(v)) return { state: "restricted", reason: "CSP frame-ancestors " + v.slice(0, 80) };
  }
  return { state: "allowed", reason: null };
}
/* 2.6.1 — DESTINATION CHECK. An HTTP 200 does not prove there is a product page: an expired Hostinger domain answers 200
   with its own advertisement. The title is decisive; body phrases count only on an almost empty page. */
function parkedPage(html) {
  const raw = String(html);
  const title = decodeEntities((raw.match(/<title\b[^>]*>([\s\S]{0,200}?)<\/title>/i) || [])[1] || "").replace(/\s+/g, " ").trim();
  if (/\b(domain (?:name )?(?:is |has |was )?(?:been )?(?:expired|suspended|parked|for sale)|parked domain|account (?:is |has been )?suspended|(?:site|website) (?:is |has been )?(?:expired|suspended|not found|not published)|default (?:web ?)?(?:site )?page|welcome to nginx|index of \/)/i.test(title)) return true;
  if (raw.length >= 32000 || !/expired|for sale|buy this domain|suspended|github pages|default page|renew/i.test(raw)) return false;   // real pages: no further work
  const visible = raw.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return visible.length < 1500 && /(domain (?:name )?(?:is |has |was )?(?:been )?expired|domain (?:is |may be )?for sale|buy this domain|renew (?:your|this) domain to|account (?:has been )?suspended|there isn.t a github pages site here|apache2 (?:ubuntu|debian) default page)/i.test(visible);
}
/* A product address that now forwards to the bare home page of a domain no longer shows that product. */
function unrelatedDestination(from, to) {
  try {
    const a = new URL(from), b = new URL(to), strip = (h) => h.toLowerCase().replace(/^www\./, "");
    const ah = strip(a.hostname), bh = strip(b.hostname);
    return ah !== bh && (b.pathname === "/" || b.pathname === "") && !b.search && registeredDomain(bh) === bh && registeredDomain(ah) !== ah;
  } catch (err) { return false; }
}
const INVALID_DESTINATION = /^(DOMAIN_EXPIRED_PAGE|REDIRECT_UNRELATED)$/;
/* 2.6.8 — CONTENT HEALTH VALIDATION. HTTP 200 alone never proves a product website is functioning:
   maintenance notices, soft-404 screens, parked domains and origin/database error pages answer 200 OK.
   Real product markup (builder slots, Elementor content, order forms, or large landing pages) is never flagged. */
function classifyInvalidLandingPage(html) {
  const raw = String(html || "");
  if (!raw) return null;
  if (parkedPage(raw)) return "DOMAIN_EXPIRED_PAGE";
  const title = decodeEntities((raw.match(/<title\b[^>]*>([\s\S]{0,240}?)<\/title>/i) || [])[1] || "").replace(/\s+/g, " ").trim();
  if (/\b(under\s+maintenance|scheduled\s+maintenance|down\s+for\s+maintenance|maintenance\s+mode|site\s+maintenance|temporarily\s+unavailable\s+for\s+maintenance|sedang\s+diselenggara|dalam\s+penyelenggaraan|penyelenggaraan\s+berjadual)\b/i.test(title)) return "MAINTENANCE_PAGE";
  if (/\b(error\s+establishing\s+a\s+database\s+connection|502\s+bad\s+gateway|503\s+service\s+(?:temporarily\s+)?unavailable|504\s+gateway\s+time-?out|web\s+server\s+is\s+down|origin\s+is\s+unreachable)\b/i.test(title)) return "ORIGIN_ERROR_PAGE";
  const hasProductSignals = /data-lmnslot|data-lmnraw|elementor-element-|<form\b[^>]*id\s*=\s*["']?order/i.test(raw) || raw.length >= 48000;
  if (hasProductSignals) return null;
  const visible = raw.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (visible.length >= 2500) return null;
  if (/^(?:404\b|error\s+404\b|page\s+not\s+found\b|404\s*[-–:|]\s*(?:page\s+)?not\s+found|halaman\s+tidak\s+(?:dijumpai|ditemui))/i.test(title)) return "SOFT_404_PAGE";
  if (/\b(website\s+is\s+(?:currently\s+)?(?:under|down\s+for)\s+maintenance|undergoing\s+(?:scheduled\s+)?maintenance|we(?:'ll|\s+will)\s+be\s+back\s+(?:soon|shortly)|sedang\s+dalam\s+penyelenggaraan|kami\s+akan\s+kembali\s+sebentar\s+lagi)\b/i.test(visible)) return "MAINTENANCE_PAGE";
  if (/\b(error\s+establishing\s+a\s+database\s+connection|502\s+bad\s+gateway|503\s+service\s+(?:temporarily\s+)?unavailable|504\s+gateway\s+time-?out|web\s+server\s+is\s+down|origin\s+is\s+unreachable)\b/i.test(visible)) return "ORIGIN_ERROR_PAGE";
  return null;
}
/* Reads at most maxBytes of a page and stops the download there. */
async function peekText(res, maxBytes) {
  if (!res.body) return String(await res.text()).slice(0, maxBytes);
  const reader = res.body.getReader(), decoder = new TextDecoder();
  let total = 0, out = "";
  while (total < maxBytes) { const { done, value } = await reader.read(); if (done) return out + decoder.decode(); total += value.byteLength; out += decoder.decode(value, { stream: true }); }
  try { await reader.cancel(); } catch (err) {}
  return out;
}
async function inspectDestination(url, env) {
  try {
    const { res, url: finalUrl } = await fetchManual(url, { method: "GET", timeoutMs: 8000, headers: { Accept: "text/html,application/xhtml+xml", "User-Agent": "PLNT-FlipHub/2.6 (HTTPS verification)" } }, (u) => isEmbeddableUrl(u, env));
    if (res.status < 200 || res.status >= 300) { try { if (res.body) await res.body.cancel(); } catch (err) {} return httpReason(res.status); }
    if (unrelatedDestination(url, finalUrl)) return "REDIRECT_UNRELATED";
    return classifyInvalidLandingPage(await peekText(res, 32768));
  } catch (err) { return null; }                    // the HEAD request already proved the site answers; do not punish a failed read
}
async function verifyHttpsLanding(startUrl, env) {
  const candidate = httpsCandidateFrom(startUrl, env);
  if (!candidate || !isEmbeddableUrl(candidate, env)) return { verified: false, url: null, reason: "NOT_APPROVED", responseStatus: null, responseMs: null };
  const started = Date.now();
  let lastReason = "UNREACHABLE", lastStatus = null;
  for (const method of ["HEAD", "GET"]) {
    try {
      const { res, url } = await fetchManual(candidate, { method, timeoutMs: 8000, headers: { Accept: "text/html,application/xhtml+xml", "User-Agent": "PLNT-FlipHub/2.2 (HTTPS verification)" } }, (u) => isEmbeddableUrl(u, env));
      const responseMs = Date.now() - started;
      try { if (res.body) await res.body.cancel(); } catch (err) {}
      if (method === "HEAD" && res.status >= 400) { lastStatus = res.status; continue; }
      if (res.status >= 200 && res.status < 300) {
        const ct = (res.headers.get("Content-Type") || "").toLowerCase();
        if (ct && ct.indexOf("text/html") < 0 && ct.indexOf("application/xhtml") < 0) return { verified: false, url: null, reason: "NOT_HTML", responseStatus: res.status, responseMs };
        const embed = embedPolicy(res.headers);
        const invalid = unrelatedDestination(candidate, url) ? "REDIRECT_UNRELATED" : await inspectDestination(url, env);
        if (invalid) return { verified: false, url: null, reason: invalid, responseStatus: res.status, responseMs };
        return { verified: true, url, responseStatus: res.status, responseMs, embed: embed.state, embedReason: embed.reason };
      }
      return { verified: false, url: null, reason: httpReason(res.status), responseStatus: res.status, responseMs };
    } catch (err) {
      lastReason = err instanceof WorkerError ? err.code : "UNREACHABLE";
      if (lastReason === "REDIRECT_NOT_ALLOWED") return { verified: false, url: null, reason: lastReason, responseStatus: lastStatus, responseMs: Date.now() - started };
    }
  }
  return { verified: false, url: null, reason: lastReason, responseStatus: lastStatus, responseMs: Date.now() - started };
}
/* ---------------- hero discovery on real landing pages ----------------
   PLNT landing pages on kedaisini.com / grabsini.com / ordersini.co are Luxana order forms: the HTML the server sends
   is an empty application shell (<title>Luxana</title>, no body markup); the landing page HTML built in BCL is loaded by
   the browser from Luxana's public page-data endpoint (form.luxana.app/api/order-forms/slug/<host>, field
   data.html_preset_content). Images in that HTML are builder slots: <img data-lmnslot="img"
   data-lmnraw="%3Clmnimg%20file%3D%22hero.png%22..." src="https://cdn.luxana.app/builder/...webp">. The slot named
   hero.* is the product hero poster; popup slots (pakej-*, alert-set-*) come first in the document and are excluded. */
const DEFAULT_PAGE_DATA_API = "https://form.luxana.app/api/order-forms/slug/";
function pageDataApiBase(env) { return String(env.LUXANA_PAGE_DATA_API || DEFAULT_PAGE_DATA_API); }
function isApprovedApiUrl(raw, env) {
  const u = parseUrl(raw); if (!u || u.protocol !== "https:" || (u.port && u.port !== "443")) return false;
  const hosts = String(env.LUXANA_API_HOSTS || "form.luxana.app").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  return hosts.indexOf(u.hostname.toLowerCase()) >= 0;
}
async function fetchPageData(landingUrl, env) {
  let host;
  try { host = new URL(landingUrl).hostname.toLowerCase(); } catch (err) { return { found: false, reason: "INVALID_URL" }; }
  /* 2.6.2: the page behind a domain is NOT always the one whose ID equals the host name. A copied or renamed order form keeps its
     old ID, so asking for the host returned an empty or outdated page (Apple Cider Gummy, Rempah Ayam Madu and others were
     reported as "no artwork" that way). Luxana's own resolver gives the current ID first, exactly as the browser asks for it. */
  const base = pageDataApiBase(env);
  let slug = host;
  if (/\/slug\/$/.test(base)) {
    const resolver = base.replace(/slug\/$/, "resolve-domain?host=") + encodeURIComponent(host);
    try {
      const { res } = await fetchManual(resolver, { method: "GET", timeoutMs: 8000, headers: { Accept: "application/json", "User-Agent": "PLNT-FlipHub/2.2 (hero discovery)" } }, (u) => isApprovedApiUrl(u, env));
      const answer = JSON.parse(await readLimitedText(res, 20000));
      if (res.ok && answer && answer.data && typeof answer.data.slug === "string" && /^[A-Za-z0-9._-]{1,300}$/.test(answer.data.slug)) slug = answer.data.slug;
      else if (res.status === 404 && /domain not found/i.test(String(answer && answer.message))) return { found: false, reason: "PAGE_DATA_NOT_FOUND" };   // not a Luxana website
    } catch (err) { /* resolver unavailable: the host name is the ID of most pages */ }
  }
  const apiUrl = base + encodeURIComponent(slug);
  if (!isApprovedApiUrl(apiUrl, env)) return { found: false, reason: "PAGE_DATA_API_NOT_APPROVED" };
  const { res } = await fetchManual(apiUrl, { method: "GET", timeoutMs: 10000, headers: { Accept: "application/json", "User-Agent": "PLNT-FlipHub/2.2 (hero discovery)" } }, (u) => isApprovedApiUrl(u, env));
  if (res.status === 404) { try { if (res.body) await res.body.cancel(); } catch (err) {} return { found: false, reason: "PAGE_DATA_NOT_FOUND" }; }
  if (!res.ok) { try { if (res.body) await res.body.cancel(); } catch (err) {} throw new WorkerError(502, "PAGE_DATA_HTTP_" + res.status, "Landing page data request failed."); }
  const text = await readLimitedText(res, 3000000);
  let body = null;
  try { body = JSON.parse(text); } catch (err) { throw new WorkerError(502, "PAGE_DATA_INVALID", "Landing page data was not valid JSON."); }
  // Only the landing page HTML is used; nothing else from the response is stored.
  const html = body && body.data && typeof body.data.html_preset_content === "string" ? body.data.html_preset_content : "";
  const productImages = [];
  if (body && body.data && Array.isArray(body.data.products)) {
    for (const prod of body.data.products.slice(0, 4)) {
      if (prod && typeof prod.image === "string" && prod.image.trim()) productImages.push({ url: prod.image.trim(), name: safeText(prod.name || "", 80) });
    }
  }
  return { found: Boolean(body && body.data), html, productImages, kb: text.length / 1024 };
}
function looksClientRendered(html) {
  const body = (String(html).match(/<body[^>]*>([\s\S]*)<\/body>/i) || [null, ""])[1].replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]+>/g, "").trim();
  return !/<img\b/i.test(html) && body.length < 200;
}
/* Returns the markup to search for the hero and where it came from. */
async function loadLandingMarkup(landingUrl, env, tick) {
  let pageData = null, pageDataError = null;
  try { pageData = await fetchPageData(landingUrl, env); } catch (err) { pageDataError = err instanceof WorkerError ? err.code : "PAGE_DATA_FAILED"; }
  if (pageData && pageData.kb) spend(tick, pageData.kb * COST.parsePerKB);
  if (pageData && pageData.found && pageData.html) {
    const invalidData = classifyInvalidLandingPage(pageData.html);
    if (invalidData) {
      const badDataErr = new WorkerError(422, invalidData, "The website data shows a maintenance, expired or error page instead of the product.");
      badDataErr.markup = pageData.html.slice(0, 200000);
      throw badDataErr;
    }
  }
  if (pageData && pageData.found && /<img\b|url\(/i.test(pageData.html)) return { html: pageData.html, baseUrl: landingUrl, source: "luxana-page-data" };
  const page = await fetchLandingHtml(landingUrl, env);
  const invalidPage = classifyInvalidLandingPage(page.html);
  if (invalidPage) {
    const parked = new WorkerError(422, invalidPage, "The website shows a maintenance, expired, soft-404 or error page instead of the product.");
    parked.markup = page.html.slice(0, 200000);
    throw parked;
  }
  if (/<img\b|url\(|og:image/i.test(page.html) && !looksClientRendered(page.html)) return { html: page.html, baseUrl: page.finalUrl, source: "static-html" };
  if (pageData && pageData.found) {
    if (pageData.productImages && pageData.productImages.length) {
      const fallbackHtml = pageData.productImages.map((pi) => `<img src="${escapeHtml(pi.url)}" alt="${escapeHtml(pi.name)}" class="luxana-product-hero">`).join("");
      return { html: fallbackHtml, baseUrl: landingUrl, source: "luxana-product-data" };
    }
    return { html: pageData.html || "", baseUrl: landingUrl, source: "luxana-page-data", empty: true };
  }
  throw new WorkerError(422, pageDataError || "CLIENT_RENDERED_NO_DATA", pageDataError ? "The landing page is rendered in the browser and its page data could not be loaded." : "The landing page is rendered in the browser and no page data was found for it.");
}
function decodeEntities(v) { return String(v || "").replace(/&quot;|&#34;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"); }
function builderSlotName(attrs) {
  let raw = attrs["data-lmnraw"] || "";
  if (raw) {
    try { raw = decodeURIComponent(raw); } catch (err) {}
    raw = decodeEntities(raw);
    const m = raw.match(/\bfile\s*=\s*["']([^"']+)["']/i);
    if (m) return m[1].split("/").pop().toLowerCase();
  }
  const named = String(attrs["data-lmnslot"] || attrs["data-slot"] || "").trim().toLowerCase();
  return named ? named.split("/").pop() : "";
}
const EXCLUDE_ANY = /(^|[\W_])(logo|icon|favicon|sprite|pixel|tracking|avatar|whatsapp|flag|badge|payment|courier|duitnow|fpx|qr|stripe|testimonial|review|certificate|certification|halal|kkm|sijil)([\W_]|$)/i;
const PURCHASE_NOTICE = /buyer(?!s?[-_ ]?(?:love|review))|recent[-_]?(?:order|sale|purchase)|sales?[-_]?(?:pop|notif|alert|float)|floating[-_]?(?:notif|sales|order|bar|cart)|baru[-_]?beli|social[-_]?proof/i;
/* 2.6.2: a bare "pop" is usually an entrance animation ("pvb-hero-img pvb-rv pvb-pop"), not a popup. It threw away the real
   opening artwork of several pages. Only names that really mean a popup count. */
const EXCLUDE_CONTEXT = /(^|[\W_])(alert|notif|notification|popup|pop[-_](?:up|over|box|wrap|modal|img|ic|card|inner|content)|discount[-_](?:popup|modal|banner|toast|bar)|promo[-_](?:popup|modal|toast|bar)|checkout[-_](?:banner|header|badge)|maintenance[-_](?:banner|img|image|icon)|modal|toast|pakej|package|bundle|cart|testimoni|testimonial|review|ulasan|avatar|logo|icon|badge|payment)([\W_]|$)/i;
/* 2.6.0 — HERO SELECTION EVIDENCE (measured on the 296 live products of 31 Dec 2026).
   Three selection errors were confirmed on real landing pages:
   1. builder slots such as hero-background.jpg / hero-latar.jpg / hero-lebah-1.png only decorate the opening section,
      but the first slot whose name started with "hero" was always taken (BLOOM Plant Booster showed an empty room,
      Asam Katok a village house) although hero.jpg / hero-poster.jpg was the real creative;
   2. on Elementor pages the hero poster is a section background declared in the external page stylesheet, which was
      never read, so the first "problem" photo below it was taken instead;
   3. an expired-domain page returns HTTP 200 with a stock illustration, which was accepted as a product image. */
const HERO_DECOR = /(^|[\W_])(background|backdrop|bg|latar|latarbelakang|wallpaper|shade|overlay|texture|tekstur|pattern|corak|bingkai|shadow|bayang|glow|cahaya|leaf|leaves|daun|flower|bunga|petal|kelopak|seed|biji|droplets?|drops?|titisan|splash|percikan|bee|lebah|smoke|asap|steam|wap|cloud|awan|sparkle|hiasan|decor\w*|ornamen\w*|divider|shape|dots|noise|blob)(?=[\W_\d]|$)/i;
/* "transparent_background" or "background removed" in a file name describes a product cut-out, not a decorative background. */
const decorName = (s) => String(s || "").replace(/(transparent|remove[d]?|no|without|white)[-_ ]?(background|bg)|(background|bg)[-_ ]?(remove[d]?|transparent)/gi, "");
const DECOR_FILE = /(^|[\W_])(background|backdrop|latar|latarbelakang|wallpaper|texture|tekstur|pattern|overlay)(?=[\W_\d]|$)/i;
const HERO_SLOT_MAIN = /^hero(?:[-_ ]?(?:poster|utama|main|produk|product|banner|image|img|visual|artwork|creative|cover|desktop|mobile|full|0?1))?(?:[-_ ]?\d+x\d+)?(?:\.[a-z0-9]+)?$/i;
const PRODUCT_SLOT = /^(produk|product|poster|packshot|botol|kenalkan|intro)([\W_\d]|$)/i;
/* Photos that illustrate the customer's problem (BM + EN). Demoted, never excluded: a product named after a symptom keeps
   its own artwork because product relevance outweighs this. */
const PROBLEM_CONTEXT = /(^|[\W_])(masalah|problems?|simptom|symptoms?|sakit|pain\w*|pening|dizz\w*|headache|letih|lesu|penat|tired|fatigue|exhaust\w*|kembung|buncit|bloat\w*|sembelit|constipat\w*|stress\w*|worr\w*|risau|insecure|sedih|acne|jerawat|sunburn|kusam|dull|gatal|itch\w*|insomnia|susah|gugur|unhappy|frustrat\w*|suffer\w*|uncomfortable|sleepless)(?=[\W_\d]|$)/i;
/* 2.6.1: many landing pages open with "have you faced this problem?" followed by symptom photos, then "introducing
   <product>". The photos of that block are problem illustrations even when their file names say nothing. */
const PROBLEM_HEADING = /(pernah(kah)?\b.{0,60}(\?|masalah|situasi|alami|hadapi)|adakah anda|anda (sedang |selalu |sering )?(alami|mengalami|hadapi|menghadapi)|masalah (ini|ni|tersebut|seperti)|situasi (ini|ni)|do you (have|face|suffer)|struggling with)/i;
const SOLUTION_HEADING = /(memperkenalkan|perkenalkan|penyelesaian|solusinya|jawapannya|inilah |kini hadir|introducing|the solution|meet )/i;
function sectionMarks(html) {
  const marks = [];
  for (const m of html.matchAll(/<(h[1-6])\b[^>]*>([\s\S]{0,300}?)<\/\1>/gi)) {
    const text = decodeEntities(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    const kind = SOLUTION_HEADING.test(text) ? "solution" : PROBLEM_HEADING.test(text) ? "problem" : null;
    if (kind) marks.push({ at: m.index, kind });
  }
  return marks;
}
const TOKEN_STOP = new Set(["home", "page", "official", "website", "laman", "utama", "beli", "sekarang", "promo", "promosi", "order", "form", "malaysia", "singapore", "singapura", "image", "images", "photo", "gambar", "poster", "hero", "banner", "scaled", "copy", "untuk", "dengan", "yang", "anda", "with", "your", "from", "chatgpt", "gemini", "generated", "attachment", "size", "large", "full", "medium", "untitled", "design", "final", "webp", "jpeg", "plnt"]);
function words(text) { return [...new Set(String(text || "").toLowerCase().split(/[^a-z\u00c0-\u024f]+/).filter((w) => w.length >= 4 && !TOKEN_STOP.has(w)))]; }
/* Product words of the page itself (title, og:title, first h1) plus its host label, so relevance needs no ClickUp data. */
function pageIdentity(html, baseUrl) {
  const grab = (re) => { const m = html.match(re); return m ? decodeEntities(String(m[1]).replace(/<[^>]+>/g, " ")) : ""; };
  let host = "";
  try { host = new URL(baseUrl).hostname.toLowerCase().split(".")[0].replace(/[^a-z]/g, ""); } catch (err) {}
  return { host, tokens: new Set(words([grab(/<title\b[^>]*>([\s\S]{0,240}?)<\/title>/i), grab(/<meta\b[^>]*og:title["'][^>]*content\s*=\s*["']([^"']{0,240})["']/i), grab(/<h1\b[^>]*>([\s\S]{0,600}?)<\/h1>/i)].join(" "))) };
}
function relevanceOf(identity, text) {
  let n = 0;
  for (const w of words(text)) if (identity.tokens.has(w) || (identity.host.length >= 6 && identity.host.indexOf(w) >= 0)) n += 1;
  return Math.min(n, 3);
}
/* Elementor keeps section backgrounds in <uploads>/elementor/css/post-<page id>.css. Returns the backgrounds that belong to
   an element of this page, with the element's position in the markup. */
function elementorStylesheet(html, baseUrl, env) {
  const links = [...String(html).matchAll(/<link\b[^>]*href\s*=\s*["']([^"']*\/elementor\/css\/post-(\d+)\.css[^"']*)["']/gi)];
  if (!links.length) return "";
  const pageId = (html.match(/<body\b[^>]*class\s*=\s*["'][^"']*\bpage-id-(\d+)/i) || html.match(/data-elementor-type\s*=\s*["'](?:wp-page|landing-page|wp-post)["'][^>]*data-elementor-id\s*=\s*["'](\d+)/i) || [])[1];
  const mine = links.find((l) => l[2] === pageId) || links[links.length - 1];
  try { const u = upgradeHttpsImage(new URL(decodeEntities(mine[1]), baseUrl).toString(), env); return isEmbeddableUrl(u, env) ? u : ""; } catch (err) { return ""; }
}
function parseElementorBackgrounds(css, html) {
  const out = [], seen = new Set(), elements = new Set();
  for (const m of String(css || "").matchAll(/\.elementor-element-([a-z0-9]{4,12})\b[^{}]*\{([^{}]*)\}/gi)) {
    const bg = m[2].match(/background-image\s*:\s*url\(\s*["']?([^)"']+?)["']?\s*\)/i);
    if (!bg || seen.has(bg[1]) || /^data:/i.test(bg[1])) continue;
    /* One element, one artwork. 2.6.2: a later rule for phones REPLACES the desktop picture, because these pages are phone pages
       and the two can differ completely (Mr Bentong: factory promotion on desktop, the product poster on phones). */
    if (elements.has(m[1])) {
      const before = css.slice(0, m.index), media = before.slice(Math.max(0, before.lastIndexOf("@media")));
      const phone = /^@media/.test(media) && (media.match(/\{/g) || []).length > (media.match(/\}/g) || []).length && Number((media.slice(0, media.indexOf("{")).match(/max-width\s*:\s*(\d+)/) || [])[1]) <= 1024;
      const same = phone && out.find((o) => o.element === m[1]);
      if (same) { seen.add(bg[1]); same.url = bg[1]; }
      continue;
    }
    const at = html.search(new RegExp("elementor-element-" + m[1] + "\\b"));
    if (at < 0) continue;
    seen.add(bg[1]); elements.add(m[1]); out.push({ url: bg[1], at, element: m[1] });
    if (out.length >= 16) break;
  }
  return out.sort((a, b) => a.at - b.at);
}
async function loadElementorBackgrounds(page, env) {
  /* Elementor prints the same rules inline on some websites (As-Syifa): read those first, they need no request. */
  const inline = [...page.html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).filter((css) => css.indexOf("elementor-element-") >= 0 && /background-image/i.test(css)).join("\n");
  const own = inline ? parseElementorBackgrounds(inline, page.html) : [];
  if (own.length) return own;
  const url = elementorStylesheet(page.html, page.baseUrl, env);
  if (!url) return [];
  try {
    const { res } = await fetchManual(url, { method: "GET", timeoutMs: 8000, headers: { Accept: "text/css", "User-Agent": "PLNT-FlipHub/2.2 (hero discovery)" } }, (u) => isEmbeddableUrl(u, env));
    if (!res.ok || /text\/html/i.test(res.headers.get("Content-Type") || "")) { try { if (res.body) await res.body.cancel(); } catch (err) {} return []; }
    return parseElementorBackgrounds(await readLimitedText(res, 600000), page.html);
  } catch (err) { return []; }
}
/* A selection that rests on explicit evidence does not need the stylesheet (saves one request per product). */
function heroNeedsStyles(choice) {
  const p = choice && choice.pick;
  if (!p || choice.decision !== "auto") return true;
  /* 2.6.2: an ordinary first <img> does not prove that nothing opens the page before it. Without a builder slot the page's own
     Elementor stylesheet is always read (pages without one cost nothing: elementorStylesheet returns no address). */
  return !p.heroSlot;
}
/* One discovery path for the background queue and the administrator's candidate list. */
async function discoverHero(landing, env, tick) {
  const page = await loadLandingMarkup(landing, env, tick);
  let candidates = extractHeroCandidates(page.html, page.baseUrl, env), choice = chooseHero(candidates);
  if (page.source === "static-html" && heroNeedsStyles(choice) && (!tick || fetchesLeft(tick) >= 4)) {
    const backgrounds = await loadElementorBackgrounds(page, env);
    if (backgrounds.length) { candidates = extractHeroCandidates(page.html, page.baseUrl, env, { backgrounds }); choice = chooseHero(candidates); }
  }
  /* A client-rendered order form has no landing artwork; its product / package photos are order-form images. They are kept
     as candidates for an administrator, never published automatically. */
  if (page.source === "luxana-product-data" && choice.decision === "auto") choice = { decision: "ambiguous", candidates: candidates.slice(0, 6), confidence: 0 };
  return { page, candidates, choice };
}
function pickSrcset(raw) {
  if (!raw) return "";
  let best = "", bestW = -1;
  String(raw).split(",").map((x) => x.trim()).filter(Boolean).forEach((part, i) => {
    const [u, d] = part.split(/\s+/);
    const w = d && /w$/i.test(d) ? parseFloat(d) : d && /x$/i.test(d) ? parseFloat(d) * 1000 : i;
    if (u && w >= bestW) { best = u; bestW = w; }
  });
  return best;
}
/* 2.4: WordPress/Luxana markup often writes http:// image URLs on approved hosts; the HTTPS equivalent is fetched
   instead of the candidate being dropped (the real Baja Yaramila Subur and Acai Berry Beauty pages were lost this way). */
function upgradeHttpsImage(raw, env) {
  let u;
  try { u = new URL(String(raw)); } catch (err) { return raw; }
  if (u.protocol !== "http:") return raw;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostMatches(host, approvedDomains(env)) && !hostMatches(host, approvedImageHosts(env))) return raw;
  u.protocol = "https:";
  if (u.port === "80") u.port = "";
  return u.toString();
}
/* 2.4.1: equivalent formatting only. Hostname letter case and a trailing slash do not make a different website.
   Path case, the query string and a www host are kept, so two product pages are never merged.
   http and https of the same host, path and query are the same website (ClickUp often stores http). */
function websiteKey(raw) {
  const text = String(raw || "").trim();
  try {
    const u = new URL(text);
    const host = u.hostname.toLowerCase().replace(/\.$/, "");
    let path = u.pathname || "/";
    if (path.length > 1) path = path.replace(/\/+$/, "");
    return host + path + (u.search || "");
  } catch (err) { return text; }
}
function sameWebsite(stored, current) { return !stored || websiteKey(stored) === websiteKey(current); }
function extractHeroCandidates(html, baseUrl, env, extra) {
  const candidates = new Map();
  let order = 0, eligibleImages = 0;
  const excluded = [];
  // Honour safe <base href="..."> when it resolves to an approved HTTPS URL.
  const baseMatch = html.match(/<base\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
  let effectiveBase = baseUrl;
  if (baseMatch) {
    try {
      const bUrl = upgradeHttpsImage(new URL(decodeEntities(baseMatch[1] || baseMatch[2] || baseMatch[3] || ""), baseUrl).toString(), env);
      if (isEmbeddableUrl(bUrl, env)) effectiveBase = bUrl;
    } catch (err) {}
  }
  function addCandidate(rawUrl, info) {
    if (!rawUrl) return;
    let resolved;
    try { resolved = new URL(decodeEntities(rawUrl).trim(), effectiveBase).toString(); } catch (err) { return; }
    resolved = upgradeHttpsImage(resolved, env);
    if (/^data:/i.test(resolved) || /\.(svg|gif)(\?|#|$)/i.test(resolved)) { excluded.push("vector-or-animated"); return; }
    if (!isApprovedImageUrl(resolved, env)) { excluded.push("host-not-approved"); return; }
    const existing = candidates.get(resolved);
    if (!existing) candidates.set(resolved, Object.assign({ url: resolved, order: order++ }, info));
    else { const seen = [existing, info].filter((c) => c.at !== undefined), flow = seen.filter((c) => c.flow), at = Math.min(...(flow.length ? flow : seen).map((c) => c.at)); if (existing.score < info.score) Object.assign(existing, info); existing.flow = flow.length > 0; if (Number.isFinite(at)) existing.at = at; }
  }
  const identity = pageIdentity(html, baseUrl);
  const marks = sectionMarks(html);
  let symptomShots = 0, solutionSeen = false, introTaken = false;
  let ogUrl = "";
  // 2.3.3 placement signals: where the content starts (after inline <style>) and where order/pricing/testimonial/footer begins.
  const firstImg = html.search(/<img\b/i);
  const styleEnd = firstImg > 0 ? html.lastIndexOf("</style>", firstImg) : -1;
  const contentStart = styleEnd >= 0 ? styleEnd : 0;
  // 2.4.2: order/pricing/footer boundary must be located at or after the first content image (never in header/head scripts).
  const markerBase = firstImg > contentStart ? firstImg : contentStart;
  const markerAt = html.slice(markerBase).search(/<form\b|<footer\b|<[a-z]+\b[^>]*(?:\bid\s*=\s*["'][^"']*(?:order|checkout|harga|pricing|price|testimon|footer)[^"']*["']|class\s*=\s*["'][^"']*(?:order-form|checkout|pricing|testimon|site-footer)[^"']*["'])/i);
  const boundary = markerAt >= 0 ? markerBase + markerAt : -1;
  const mainAt = html.search(/<(main|article)\b/i);
  // Headings between the start of the page content and the first image: a poster-first page has none.
  const rootAt = Math.max(0, html.search(/data-elementor-type\s*=\s*["'](?:wp-page|landing-page|wp-post)["']/i), mainAt, contentStart);
  const leadHeadings = firstImg > rootAt ? (html.slice(rootAt, firstImg).match(/<h[1-3]\b/gi) || []).length : 0;
  for (const m of html.matchAll(/<meta\b[^>]*(property|name)\s*=\s*["'](og:image|og:image:secure_url|twitter:image)["'][^>]*>/gi)) {
    const content = (m[0].match(/content\s*=\s*["']([^"']+)["']/i) || [])[1];
    if (content && !ogUrl) { try { ogUrl = new URL(decodeEntities(content), effectiveBase).toString(); } catch (err) {} }
  }
  for (const m of [...html.matchAll(/<img\b[^>]*>/gi)].slice(0, 120)) {
    const tag = m[0];
    const attrs = {};
    for (const am of tag.matchAll(/([a-zA-Z0-9_:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) attrs[am[1].toLowerCase()] = (am[3] !== undefined ? am[3] : am[4] !== undefined ? am[4] : am[5] || "");
    const slot = builderSlotName(attrs);
    const lazySrc = attrs["data-orig-file"] || attrs["data-large-file"] || attrs["data-large_image"] || attrs["data-full-url"] || attrs["data-lazy-src"] || attrs["data-src"] || attrs["data-src-webp"] || attrs["data-original"] || attrs["data-image"] || attrs["data-thumb"] || attrs["data-bg"] || attrs["data-background"] || attrs["data-background-image"] || pickSrcset(attrs["data-srcset"] || attrs["data-lazy-srcset"]);
    const rawAttrSrc = attrs.src && !/(?:^|[/._-])(blank|spacer|placeholder|loading)\.(gif|png|svg)$/i.test(attrs.src) ? attrs.src : "";
    const src = lazySrc || pickSrcset(attrs.srcset) || rawAttrSrc;
    if (!src || /^data:/i.test(src) || /^\.{2,}$/.test(String(src).trim())) continue;
    if (/^(?:image|img|placeholder|blank|spacer|loading)(?:[._-][a-z0-9]+)?\.(?:png|jpe?g|webp|gif|svg)$/i.test(String(src).trim()) || /(?:^|[/._-])(placeholder|spacer|blank|dummy)(?:[/._-]|$)/i.test(String(src).split("?")[0])) { excluded.push("placeholder"); continue; }
    if (/<img\b[^>]*\bsrc\s*=\s*["']\.{2,}["']/i.test(tag) && !lazySrc) { excluded.push("placeholder"); continue; }
    const w = safeNumber(attrs.width), h = safeNumber(attrs.height);
    if ((w && w <= 2) || (h && h <= 2)) { excluded.push("tracking-pixel"); continue; }
    const fileName = String(src).split("?")[0].split("/").pop();
    const context = [slot, attrs.alt, attrs.class, attrs.id, attrs.title].join(" ").toLowerCase();
    if (EXCLUDE_ANY.test(fileName) || EXCLUDE_ANY.test(context)) { excluded.push("logo-icon-or-badge"); continue; }
    if (EXCLUDE_CONTEXT.test(slot) || EXCLUDE_CONTEXT.test([attrs.alt, attrs.class, attrs.id].join(" "))) { excluded.push("popup-package-or-review"); continue; }
    // 2.6.2: "someone just bought this" notices are often the first <img> of the markup, but never the opening of the page.
    if (!HERO_SLOT_MAIN.test(slot) && PURCHASE_NOTICE.test([attrs.class, attrs.id, slot, html.slice(Math.max(0, m.index - 160), m.index).split(/[<>]/).slice(-4).join(" ")].join(" "))) { excluded.push("purchase-notice"); continue; }
    // Images inside a popup/notification container (e.g. the sales alert) are never the hero.
    const before = html.slice(Math.max(0, m.index - 700), m.index);
    // (Luxana toast alerts use <span class="tsm-al-ic"><span class="tsm-al-img" data-set="Set Jimat"><img ...>.)
    const openers = [...before.matchAll(/<(div|section|aside|span)\b[^>]*class\s*=\s*["']([^"']*)["'][^>]*>/gi)];
    const lastOpener = openers.length ? openers[openers.length - 1][2] : "";
    const inPopup = !HERO_SLOT_MAIN.test(slot) && /(^|[\s_-])(popup|pop[-_](?:up|over|box|wrap|modal|img|ic|card|inner|content)|modal|toast|notif|alert|al|overlay|drawer)([\s_-]|$)/i.test(lastOpener) && !/<\/(div|section|aside|span)>[\s\S]*$/i.test(before.slice(before.lastIndexOf(lastOpener)));
    if (inPopup) { excluded.push("inside-popup"); continue; }
    const enclosing = enclosingContext(html.slice(Math.max(0, m.index - 1500), m.index));
    const heroNamed = /^hero([\W_]|\d|$)/i.test(slot);
    const inBackdrop = /(^|[\s_-])(bg|background|backdrop|latar)([\s_-]|$)/i.test(lastOpener) && !/<\/(div|section|aside|span)>/i.test(before.slice(before.lastIndexOf(lastOpener)));
    const decor = (heroNamed && HERO_DECOR.test(decorName(slot.replace(/^hero/i, "")))) || DECOR_FILE.test(decorName(slot)) || DECOR_FILE.test(decorName(fileName)) || inBackdrop;
    const heroSlot = heroNamed && !decor;
    const relevance = relevanceOf(identity, [attrs.alt, attrs.title, fileName.replace(/\.[a-z0-9]+$/i, "")].join(" "));
    let section = null, sinceSolution = false;
    for (const mark of marks) { if (mark.at > m.index) break; if (mark.kind === "problem") section = "problem"; else { sinceSolution = section === "problem" || sinceSolution; section = null; } }
    const symptom = section === "problem" && symptomShots < 6 && relevance < 2;
    if (symptom) symptomShots += 1;
    if (sinceSolution) solutionSeen = true;
    const solutionFirst = solutionSeen && section !== "problem" && !introTaken && symptomShots > 0;
    if (solutionFirst) introTaken = true;
    const problem = !heroNamed && relevance < 2 && (symptom || PROBLEM_CONTEXT.test([slot, attrs.alt, attrs.title, fileName].join(" ")));
    if (/(^|[\s_-])(footer|testimoni\w*|testimonial\w*|review\w*|ulasan|payment\w*|cert\w*|sijil|halal|kkm|navbar|site-header|site-nav|menu)([\s_-]|$)/i.test(enclosing) && !heroSlot) { excluded.push("non-hero-section"); continue; }
    const offerSection = /(^|[\s_-])(pakej|package\w*|harga|price\w*|pricing|order\w*|checkout|faq|guarantee|jaminan|bonus)([\s_-]|$)/i.test(enclosing);
    const sectionHero = /(^|[\s_-])(hero\w*|banner\w*|masthead|cover|poster|utama|header-image)([\s_-]|$)/i.test(enclosing);
    const belowBoundary = boundary >= 0 && m.index > boundary;
    const firstScreenCheck = boundary > contentStart && m.index < boundary && (eligibleImages === 0 || (m.index - contentStart) / (boundary - contentStart) <= 0.35);
    // 2.5.0: do not hard-reject a valid promotional poster solely by filename when it sits inside the main hero section.
    const looksOfferPoster = /(?:^|[\W_])(set[-_ ]?(?:trial|jimat|meriah|combo|bundle)|pakej[-_ ]?\w*)(?:[\W_]|$)/i.test([slot, fileName, attrs.alt || ""].join(" "));
    if (looksOfferPoster && !heroSlot && !sectionHero && (!firstScreenCheck || offerSection)) { excluded.push("offer-poster"); continue; }
    if (!decor) eligibleImages += 1;      // decoration in front of the creative does not take its "first image" evidence
    let score = 1;
    if (heroSlot) score += HERO_SLOT_MAIN.test(slot) ? 46 : 40;
    else if (/(^|[\W_])hero([\W_]|$)/i.test(context + " " + fileName)) score += 12;
    if (/(banner|poster|utama|main|wp-post-image|featured)/i.test(context)) score += 6;
    if (decor) score += 0; else if (eligibleImages === 1) score += 5; else if (eligibleImages === 2) score += 2;
    if (/^high$/i.test(attrs.fetchpriority || "")) score += 3;
    // 2.6.2: dimensions reject icons and strips only. Square, portrait, landscape, very tall and very wide artwork are equal.
    const tiny = Boolean((w && w < 120) || (h && h < 70));
    if (tiny) score -= 6;
    let resolved = "";
    try { resolved = new URL(decodeEntities(src), baseUrl).toString(); } catch (err) {}
    if (ogUrl && resolved === ogUrl) score += 6;
    if (mainAt >= 0 && m.index >= mainAt && !belowBoundary) score += 4;
    if (/(product[-_ ]?(?:image|photo|hero)|main[-_ ]?(?:image|photo)|featured[-_ ]?image)/i.test(context)) score += 5;
    const firstScreen = boundary > contentStart && m.index < boundary && (eligibleImages === 1 || (m.index - contentStart) / (boundary - contentStart) <= 0.35);
    if (sectionHero) score += 8;
    if (firstScreen) score += 3;
    if (looksOfferPoster && !heroSlot && !sectionHero) score -= 14;   // a later package poster is not the opening artwork
    if (offerSection) score -= 12;
    if (belowBoundary) score -= 8;
    if (/(^|[\W_])(footer|sidebar|widget|checkout|order-?form|cta|bottom)([\W_]|$)/i.test(fileName)) score -= 8;
    if (relevance) score += relevance >= 2 ? 7 : 4;
    if (PRODUCT_SLOT.test(slot)) score += 6;
    if (problem) score -= 10;
    if (decor) score = Math.min(score, 4) - 12;
    addCandidate(src, { at: m.index, flow: !decor && !tiny && !belowBoundary && !offerSection && !(looksOfferPoster && !heroSlot), decor, problem, solutionFirst, relevance, lead: eligibleImages === 1 ? leadHeadings : 0, mainSlot: heroSlot && HERO_SLOT_MAIN.test(slot), label: slot ? `slot ${slot}` : `${safeText(attrs.alt || attrs.class, 60) || "img"} · image`, score, kind: "img", width: w && w > 2 ? w : null, height: h && h > 2 ? h : null, heroSlot, slot: slot || null, heroSection: sectionHero, firstScreen });
  }
  for (const m of [...html.matchAll(/<source\b[^>]*>/gi)].slice(0, 30)) {
    const tag = m[0];
    const sm = tag.match(/srcset\s*=\s*("([^"]*)"|'([^']*)')/i) || [];
    const url = pickSrcset(sm[2] || sm[3] || "");
    if (!url) continue;
    const fName = url.split("?")[0].split("/").pop();
    const enc = enclosingContext(html.slice(Math.max(0, m.index - 1200), m.index));
    if (EXCLUDE_ANY.test(fName) || EXCLUDE_CONTEXT.test(tag) || /(^|[\s_-])(footer|testimoni\w*|testimonial\w*|review\w*|ulasan|popup|modal|toast|notif|navbar|site-header)([\s_-]|$)/i.test(enc)) continue;
    const picHero = /hero|banner|poster|masthead|utama/i.test(tag + " " + enc);
    const picFirst = boundary > contentStart && m.index < boundary && (m.index - contentStart) / (boundary - contentStart) <= 0.35;
    addCandidate(url, { at: m.index, label: "picture source", score: (picHero ? 10 : 3) + (picFirst ? 3 : 0), kind: "picture", heroSection: picHero, firstScreen: picFirst });
  }
  let bgCount = 0;
  for (const m of html.matchAll(/background(?:-image)?\s*:[^;"'{}]*url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi)) {
    if (bgCount >= 12) break;
    const around = html.slice(Math.max(0, m.index - 200), m.index);
    /* 2.6.2: a rule inside <style> is placed where its ELEMENT is, and it is the opening artwork only when that section has
       no picture of its own (otherwise it is scenery behind that picture). */
    let at = m.index, scenery = false;
    const inStyle = html.lastIndexOf("<style", m.index) > html.lastIndexOf("</style", m.index);
    if (inStyle) {
      const rule = html.slice(Math.max(html.lastIndexOf("}", m.index), html.lastIndexOf("<style", m.index)), html.lastIndexOf("{", m.index));
      const name = (rule.match(/\.([A-Za-z_][\w-]{2,60})(?![\s\S]*\.[A-Za-z_])/) || [])[1];
      const el = name ? html.slice(m.index).search(new RegExp("class\\s*=\\s*[\"'][^\"']*(?<![\\w-])" + name + "(?![\\w-])")) : -1;
      at = el >= 0 ? m.index + el : Infinity;
    }
    if (Number.isFinite(at)) { const end = html.slice(at, at + 12000).search(/<\/section>|<section\b/i); scenery = /<img\b/i.test(html.slice(at, at + (end >= 0 ? end : 3000))); }
    const bgFirst = boundary > contentStart && at < boundary && (at - contentStart) / (boundary - contentStart) <= 0.4;
    if (/hero|banner|masthead/i.test(around) && !/(^|[\W_])(pattern|texture|overlay|noise|divider|shape|dots)([\W_]|$)/i.test(String(m[2]).split("/").pop())) { bgCount += 1; addCandidate(m[2], { at, flow: Number.isFinite(at) && (boundary < 0 || at < boundary) && !scenery && !HERO_DECOR.test(decorName(String(m[2]).split("?")[0].split("/").pop())), label: "hero background image", score: 13 + (bgFirst ? 3 : 0), kind: "background", heroSection: true, firstScreen: bgFirst }); continue; }
    if (EXCLUDE_ANY.test(m[2]) || EXCLUDE_CONTEXT.test(around.slice(-80))) continue;
    bgCount += 1; addCandidate(m[2], { label: "CSS background image", score: 3 + (bgFirst ? 3 : 0), kind: "background", firstScreen: bgFirst });
  }
  // 2.6.0: section backgrounds from the page's Elementor stylesheet. A background that opens the page in a section of its
  // own (no content image inside that section) is the promotional poster; one behind other images is only decoration.
  for (const bg of (extra && extra.backgrounds) || []) {
    const file = String(bg.url).split("?")[0].split("/").pop();
    if (EXCLUDE_ANY.test(file) || HERO_DECOR.test(file)) continue;
    const beforeFirst = firstImg < 0 || bg.at < firstImg;
    const between = firstImg > bg.at ? html.slice(bg.at, firstImg) : "";
    const ownSection = firstImg < 0 || /class\s*=\s*["'][^"']*(?:\be-parent\b|elementor-top-section)/i.test(between);
    const opens = beforeFirst && ownSection && (boundary < 0 || bg.at < boundary);
    addCandidate(bg.url, { at: bg.at, flow: opens, label: opens ? "Opening section background" : "Section background", score: opens ? 30 : 4, kind: "background", heroSection: opens, firstScreen: opens, relevance: relevanceOf(identity, file), order: -1 });
  }
  // Elementor builder data-settings JSON background images.
  for (const em of [...html.matchAll(/data-settings\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)].slice(0, 24)) {
    try {
      const parsed = JSON.parse(decodeEntities(em[1] || em[2] || ""));
      const bgUrl = parsed && parsed.background_image && parsed.background_image.url;
      if (bgUrl && typeof bgUrl === "string" && !EXCLUDE_ANY.test(bgUrl.split("?")[0].split("/").pop())) {
        const close = html.slice(em.index).search(/<\/section>/i), own = !/<img\b/i.test(html.slice(em.index, em.index + (close >= 0 ? close : 3000)));
        addCandidate(bgUrl, { at: em.index, flow: own && (boundary < 0 || em.index < boundary) && !HERO_DECOR.test(decorName(bgUrl.split("?")[0].split("/").pop()).replace(/[-_]?bg(?=\.)/i, "")), label: "Elementor background image", score: 6, kind: "background" });
      }
    } catch (err) {}
  }
  if (ogUrl) addCandidate(ogUrl, { label: "Open Graph image", score: 2, kind: "og" });
  // Structured product metadata (JSON-LD Product.image or Organization images), modest score (never beats a builder hero slot).
  for (const jm of [...html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].slice(0, 6)) {
    try {
      const data = JSON.parse(jm[1].trim());
      const stack = [data];
      while (stack.length) {
        const node = stack.pop();
        if (!node || typeof node !== "object") continue;
        if (Array.isArray(node)) { stack.push(...node.slice(0, 20)); continue; }
        const im = node.image;
        const urls = Array.isArray(im) ? im.slice(0, 6) : (im ? [im] : []);
        urls.forEach((u) => { const raw = typeof u === "string" ? u : (u && (u.url || u.contentUrl)); if (raw && !EXCLUDE_ANY.test(String(raw)) && !/(testimoni|testimonial|review)/i.test(String(raw))) addCandidate(raw, { label: "Product metadata image", score: 5, kind: "meta" }); });
        Object.keys(node).forEach((k) => { if (k !== "image" && typeof node[k] === "object") stack.push(node[k]); });
      }
    } catch (err) {}
  }
  // Relevance is evidence only when it separates one image from the others (a file prefix shared by all of them is not).
  const contentImages = [...candidates.values()].filter((c) => c.kind === "img" && !c.decor);
  const shared = contentImages.length > 1 ? Math.min(...contentImages.map((c) => c.relevance || 0)) : 0;
  if (shared) contentImages.forEach((c) => { c.score -= (c.relevance >= 2 ? 7 : 4) - (c.relevance - shared >= 2 ? 7 : c.relevance - shared === 1 ? 4 : 0); c.relevance -= shared; });
  /* 2.6.2 — company definition: the hero is the first principal picture of the page. `flow` marks content pictures in front of
     the order form (no icons, strips, popups, package posters or scenery); the first of them in the markup is the opening. */
  const opening = [...candidates.values()].filter((c) => c.flow && c.at !== undefined).sort((a, b) => a.at - b.at)[0] || null;
  const ranked = [...candidates.values()].sort((a, b) => b.score - a.score || a.order - b.order);
  const kept = ranked.slice(0, 8);
  if (opening && kept.indexOf(opening) < 0) kept[kept.length - 1] = opening;
  const list = kept
    .map((c) => ({ opening: c === opening, url: c.url, label: c.label, score: c.score, width: c.width || null, height: c.height || null, kind: c.kind, order: c.order, heroSlot: Boolean(c.heroSlot), slot: c.slot || null, heroSection: Boolean(c.heroSection), firstScreen: Boolean(c.firstScreen), decor: Boolean(c.decor), problem: Boolean(c.problem), solutionFirst: Boolean(c.solutionFirst), relevance: c.relevance || 0, lead: c.lead || 0, mainSlot: Boolean(c.mainSlot) }));
  list.excluded = excluded.length;
  return list;
}
/* Enclosing section context of a position (class/id of still-open containers in the preceding markup). */
function enclosingContext(before) {
  const stack = [];
  for (const t of before.matchAll(/<(\/?)(div|section|aside|span|header|figure|main|article|footer)\b([^>]*)>/gi)) {
    if (t[1]) { stack.pop(); continue; }
    const a = t[3] || "";
    stack.push((t[2] + " " + ((a.match(/class\s*=\s*["']([^"']*)["']/i) || [])[1] || "") + " " + ((a.match(/\bid\s*=\s*["']([^"']*)["']/i) || [])[1] || "")).toLowerCase());
  }
  return stack.join(" ");
}
/* Decision + confidence (0–1). Only a builder hero slot or a clearly dominant image in the first screen / hero section
   is confident enough to replace an existing image; weaker choices are kept for review instead of guessing. */
function chooseHero(candidates) {
  const real = candidates.filter((c) => !c.decor);
  /* 2.6.2: position decides. The builder's own opening slot is the opening of the page (it agreed with the rendered page on every
     live page that has one); a picture that is only NAMED hero.jpg has no such standing. */
  const slots = real.filter((c) => c.heroSlot).sort((a, b) => (b.mainSlot ? 1 : 0) - (a.mainSlot ? 1 : 0) || a.order - b.order);
  if (slots.length) return { decision: "auto", pick: slots[0], rule: "builder-hero-slot", confidence: 0.95 };
  const primary = real.filter((c) => c.kind !== "og");
  const pool = primary.length ? primary : real;
  // Only decoration was found: show it to a reviewer, never publish it.
  if (!pool.length) return candidates.length ? { decision: "ambiguous", candidates: candidates.slice(0, 6), confidence: 0 } : { decision: "none", confidence: 0 };
  /* A first picture that only illustrates the customer's problem can mean that the real artwork above it was not readable from
     the markup. It is still the first one, but with low confidence: it never replaces an image and the browser check looks at it. */
  /* No builder slot: the first principal picture of the page is the hero, whatever its name, shape or subject (lifestyle,
     before/after, promotional text). Ranking agrees with it on most pages; where it does not, position wins. */
  const opening = real.find((c) => c.opening);
  if (opening) {
    const ranked = (primary.length ? primary : real)[0], agrees = ranked === opening, sure = Boolean(opening.heroSection || opening.firstScreen);
    return { decision: "auto", pick: opening, rule: "opening-visual", confidence: opening.problem ? 0.6 : agrees ? (sure ? 0.9 : 0.85) : sure ? 0.85 : 0.8 };   // measured: right on 541 of 544 rendered live pages
  }
  /* After a block of symptom photos, the first picture of the solution is the product artwork, unless the page has a clear
     opening poster of its own. */
  const intro = pool.find((c) => c.solutionFirst && !c.problem);
  if (intro && !pool.some((c) => !c.problem && c !== intro && (c.heroSection || c.score - intro.score >= 6))) return { decision: "auto", pick: intro, rule: "solution-intro", confidence: 0.65 };
  // Every remaining image illustrates the customer's problem: a person decides.
  if (pool[0].problem) return { decision: "ambiguous", candidates: pool.slice(0, 6), confidence: 0 };
  const top = pool[0], second = pool[1];
  const placed = Boolean(top.heroSection || top.firstScreen);
  if (pool.length === 1) return primary.length ? { decision: "auto", pick: top, rule: "single-candidate", confidence: placed ? 0.7 : 0.55 } : { decision: "auto", pick: top, rule: "open-graph-only", confidence: 0.4 };
  /* Text headings come before the first image and nothing ties that image to the product: usable, but not proven. It is
     stored with low confidence, so it is reported as suspicious, reassessed, and never replaces a better image. */
  if (top.lead >= 2 && !top.heroSection && !top.relevance) return { decision: "auto", pick: top, rule: "unproven-first-image", confidence: 0.5 };
  if (top.score >= 10 && top.score - second.score >= 4) return { decision: "auto", pick: top, rule: "dominant-hero", confidence: placed ? 0.85 : 0.72 };
  /* The first picture on the page that shows the product itself (named after it), after any problem photos: usable, but
     reported as low confidence so that it is reviewed and yields to stronger evidence. */
  const product = pool.filter((c) => !c.problem).sort((a, b) => a.order - b.order)[0];
  if (product === top && top.relevance >= 2 && top.score >= 8 && top.score > second.score) return { decision: "auto", pick: top, rule: "product-intro", confidence: 0.6 };
  const earliest = pool.slice().sort((a, b) => a.order - b.order)[0];
  if (earliest === top && top.score >= 8 && top.score > second.score) return { decision: "auto", pick: top, rule: "first-large-image", confidence: placed ? 0.68 : 0.6 };
  return { decision: "ambiguous", candidates: pool.slice(0, 6), confidence: 0 };
}
function heroStem(u) {
  return String(u || "").split("?")[0].split("#")[0].split("/").pop().toLowerCase().replace(/\.(webp|png|jpe?g|avif)$/, "").replace(/[-_@](\d{2,4}x\d{2,4}|\d{2,4}w|\d{2,4}|scaled|large|medium|small|\dx)$/g, "");
}
async function fetchLandingHtml(url, env) {
  const { res, url: finalUrl } = await fetchManual(url, { method: "GET", timeoutMs: 10000, headers: { Accept: "text/html,application/xhtml+xml", "User-Agent": "PLNT-FlipHub/2.2 (approved worker asset discovery)" } }, (u) => isEmbeddableUrl(u, env));
  if (!res.ok) { try { if (res.body) await res.body.cancel(); } catch (err) {} throw new WorkerError(502, "LANDING_HTTP_" + res.status, "Landing page request failed."); }
  const ct = (res.headers.get("Content-Type") || "").toLowerCase();
  if (ct && ct.indexOf("text/html") < 0) { try { if (res.body) await res.body.cancel(); } catch (err) {} throw new WorkerError(502, "NOT_HTML", "Landing page did not return HTML."); }
  const html = await readLimitedText(res, 1500000);
  return { html, finalUrl };
}
function detectImageFormat(buffer, contentType) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length > 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return { ext: "webp", mime: "image/webp" };
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { ext: "jpg", mime: "image/jpeg" };
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return { ext: "png", mime: "image/png" };
  if (bytes.length > 12) {
    const brand = new TextDecoder().decode(bytes.slice(4, 12));
    if (brand.indexOf("ftyp") === 0 && (brand.indexOf("avif") >= 0 || brand.indexOf("avis") >= 0)) return { ext: "avif", mime: "image/avif" };
  }
  // Never trust Content-Type alone: reject HTML/JSON/XML/SVG error pages or corrupt bytes disguised as images.
  return null;
}

/* ---------------- website states: eligibility rules ---------------- */
const statusSetCache = new Map();
/* 2.3.2: one status normaliser — case-insensitive, collapses whitespace, keeps real ClickUp names when displaying. */
function normStatus(st) { return String(st === null || st === undefined ? "" : st).trim().replace(/\s+/g, " ").toUpperCase(); }
function isUnbuiltStatus(st) { return ["REQUEST", "REQUESTED", "PLANNING", "IN PLANNING", "PENDING FORM", "TO DO", "TODO", "DRAFT"].indexOf(normStatus(st)) >= 0; }
function statusSet(env, name, fallback) {
  const raw = name + "|" + String(env[name] || fallback);
  let v = statusSetCache.get(raw);
  if (!v) { v = new Set(String(env[name] || fallback).split(",").map((s) => normStatus(s)).filter(Boolean)); statusSetCache.set(raw, v); }
  return v;
}
function verifySkip(env) { return statusSet(env, "VERIFY_SKIP_STATUSES", "KILL,REQUEST,PLANNING,IN PLANNING,PENDING FORM"); }
function heroEligible(env) { return statusSet(env, "HERO_ELIGIBLE_STATUSES", "RUNNING,READY,PAUSE,COMPLETE"); }
/* Queue priority: 0 recently updated RUNNING (7 days), 1 RUNNING, 2 READY, 3 PAUSE, 4 COMPLETE, 5 other. Records an
   employee is looking at right now (state/priority.json) go first. */
const PRIORITY = { RUNNING: 1, READY: 2, PAUSE: 3, COMPLETE: 4 };
function priorityOf(status, updatedMs) {
  const s = String(status || "").toUpperCase();
  if (s === "RUNNING" && updatedMs && Date.now() - updatedMs < 7 * 86400000) return 0;
  const p = PRIORITY[s]; return p === undefined ? 5 : p;
}
async function loadPriorityKeys(tick) {
  if (tick.priorityKeys) return tick.priorityKeys;
  // One small object holds both lists: records being viewed ("items", 30 min) and images to repair ("repair").
  const data = (await readJson(tick.bucket, KEYS.priority)).data;
  const now = Date.now();
  tick.priorityKeys = new Set(((data && data.items) || []).filter((x) => now - x.at < 30 * 60000).map((x) => x.key));
  tick.repairKeys = new Set(((data && data.repair) || []).map((x) => x.key));
  tick.brokenKeys = new Set(((data && data.repair) || []).filter((x) => x.missing).map((x) => x.key));
  return tick.priorityKeys;
}
function marketUrl(task, market) { return market === "SG" ? task.sg_link : task.my_link; }
function verificationView(task, market, vIndex, env) {
  const url = marketUrl(task, market);
  if (!url) return { status: task[(market === "SG" ? "sg" : "my") + "_link_invalid"] ? "invalid" : "missing", https_url: null };
  const ds = domainStateOf(url, env);
  if (ds === "blocked") return { status: "domain_blocked", https_url: null };
  if (ds !== "approved") return { status: "domain_pending", https_url: null };
  // 2.3.1: an https:// scheme is NOT proof of health. The stored verification record is the only source of truth
  // for every market URL (HTTP or HTTPS). A known failure is never overridden by the scheme.
  const rec = vIndex && vIndex.entries ? vIndex.entries[`${task.id}::${market}`] : null;
  if (rec && sameWebsite(rec.original_url, url)) {
    const base = {
      checked_at: rec.checked_at || null, last_verified_at: rec.last_verified_at || (rec.status === "verified" ? rec.checked_at || null : null),
      last_failed_at: rec.last_failed_at || (rec.status !== "verified" ? rec.checked_at || null : null), recovered_at: rec.recovered_at || null,
      http_status: rec.http_status || null, response_ms: rec.response_ms === undefined ? null : rec.response_ms, reason: rec.reason || null,
      attempts: rec.attempts || 0, next_attempt_at: rec.next_attempt_at || null, embed: rec.embed || null, embed_reason: rec.embed_reason || null
    };
    if (rec.status === "verified" && isEmbeddableUrl(rec.verified_url, env)) return Object.assign({ status: "verified", https_url: rec.verified_url }, base);
    if (rec.status === "failed") return Object.assign({ status: "failed", https_url: null, category: failureCategory(rec.reason) }, base);
    if (rec.status === "retry") return Object.assign({ status: "retry", https_url: null, category: failureCategory(rec.reason) }, base);
    return Object.assign({ status: "pending", https_url: null }, base);
  }
  return { status: verifySkip(env).has(normStatus(task.status)) ? "not_checked" : "pending", https_url: null };
}
/* 2.6.7/2.6.8: one recovery state travels with the normal role-filtered view, so the Employee Workspace,
   employee portfolios, the task modal and the asset library all show the same state without a new API. */
function heroView(task, market, hIndex, verify, env) {
  const out = heroViewRaw(task, market, hIndex, verify, env);
  const entry = hIndex && hIndex.entries ? hIndex.entries[`${task.id}::${market}`] : null;
  try { const rec = autoHero.recoveryOf(entry, task, market, env, hIndex && hIndex.auto ? hIndex.auto.get(`${task.id}::${market}`) : null, verify); if (rec) out.recovery = rec; } catch (err) { /* the image itself is still shown */ }
  return out;
}
function heroViewRaw(task, market, hIndex, verify, env) {
  const url = marketUrl(task, market);
  if (!url) return { state: "not_applicable", reason: "NO_WEBSITE" };
  const entry = hIndex && hIndex.entries ? hIndex.entries[`${task.id}::${market}`] : null;
  // KILL / request-only records leave the gallery; any saved image stays in R2 and returns without re-download.
  // A previously saved image stays visible while its domain waits for approval.
  const eligibleNow = heroEligible(env).has(String(task.status).toUpperCase());
  if (entry && entry.state === "available" && entry.key) {
    const v = entry.updated_at ? Date.parse(entry.updated_at) || 0 : 0;
    const base = `/api/fh/private/assets/${encodeURIComponent(task.id)}/${market.toLowerCase()}`;
    return { state: eligibleNow ? "available" : "stored", hero_url: `${base}/hero?v=${v}`, thumb_url: `${base}/${entry.thumb_key ? "thumbnail" : "hero"}?v=${v}`, thumb_kind: entry.thumb_key ? "derivative" : "original-fallback", updated_at: entry.updated_at || null, last_success_at: entry.last_success_at || entry.updated_at || null, landing_url: entry.landing_url || null, source_url: entry.source_url || null, width: entry.width || null, height: entry.height || null, confidence: Math.round(heroConfidence(entry) * 100) / 100, manual: heroIsManual(entry), suspect: Boolean(entry.suspect), last_known_good: Boolean(entry.last_known_good), method: entry.method || null, screenshot_fallback: String(entry.method || "") === "browser-screenshot", has_previous: Boolean(entry.previous_key), status_not_auto_eligible: !eligibleNow };
  }
  if (!eligibleNow) return { state: "not_applicable", reason: "STATUS_NOT_ELIGIBLE", stored: false };
  if (verify.status === "domain_pending") return { state: "not_applicable", reason: "DOMAIN_NOT_APPROVED" };
  if (verify.status === "domain_blocked") return { state: "not_applicable", reason: "DOMAIN_BLOCKED" };
  const diag = entry ? { reason: entry.reason || null, attempts: entry.attempts || 0, checked_at: entry.checked_at || null, next_attempt_at: entry.next_attempt_at || null } : {};
  if (entry && entry.state === "review") return Object.assign({ state: "review" }, diag, { reason: entry.reason || "AMBIGUOUS" });
  if (entry && entry.state === "unavailable" && sameWebsite(entry.website_url, url)) return Object.assign({ state: "unavailable" }, diag, { next_attempt_at: entry.checked_at ? new Date(Date.parse(entry.checked_at) + 3 * 86400000).toISOString() : null });
  if (entry && entry.state === "importing" && entry.claimed_at && Date.now() - Date.parse(entry.claimed_at) < 10 * 60000) return { state: "importing" };
  if (verify.status === "failed") return { state: "unavailable", reason: verify.reason || "HTTPS_UNAVAILABLE", next_attempt_at: verify.next_attempt_at || null };
  if (entry && entry.state === "pending" && entry.attempts > 0 && entry.next_attempt_at && Date.parse(entry.next_attempt_at) > Date.now()) return Object.assign({ state: "retry" }, diag);
  return Object.assign({ state: "pending" }, diag, { reason: diag.reason || "QUEUED" });
}
function computeWebsiteHealthState(url, verify, hero, hEntry) {
  if (!url) return "no_url";
  if (verify.status === "domain_pending" || verify.status === "domain_blocked" || verify.status === "invalid") return verify.status;
  if (hero.state === "review" || (hero.recovery && hero.recovery.state === "manual_review_required")) return "manual_review_required";
  if (hero.state === "importing" || (hero.recovery && hero.recovery.state === "recovering") || (hEntry && hEntry.revalidate_due && verify.status === "verified")) return "recovering";
  if (verify.status === "retry" || verify.status === "failed") return "temporarily_unavailable";
  if (verify.status === "pending") return "recovery_pending";
  if (verify.status === "verified" && verify.recovered_at && Date.now() - Date.parse(verify.recovered_at) < 24 * 3600000) return "recovered";
  if (verify.status === "verified" || verify.status === "https_original") return "online";
  return "not_checked";
}
function marketView(task, market, vIndex, hIndex, env) {
  const url = marketUrl(task, market);
  const verify = verificationView(task, market, vIndex, env);
  const base = marketData(task, market);
  const hero = heroView(task, market, hIndex, verify, env);
  const hEntry = hIndex && hIndex.entries ? hIndex.entries[`${task.id}::${market}`] : null;
  if (hero.state !== "available" && hero.state !== "not_applicable" && hIndex && hIndex.entries) {
    const other = market === "MY" ? "SG" : "MY";
    const otherUrl = marketUrl(task, other);
    const otherEntry = hIndex.entries[`${task.id}::${other}`];
    if (otherUrl && otherEntry && otherEntry.state === "available" && otherEntry.key && sameWebsite(otherEntry.website_url, otherUrl)) {
      hero.cross_market_fallback = true;
      hero.fallback_market = other;
    }
  }
  const healthState = computeWebsiteHealthState(url, verify, hero, hEntry);
  const hasStoredHero = Boolean(hero && (hero.state === "available" || hero.state === "stored"));
  const health = {
    state: healthState,
    online: verify.status === "verified" || verify.status === "https_original",
    last_verified_at: verify.last_verified_at || null,
    last_failed_at: verify.last_failed_at || null,
    recovered_at: verify.recovered_at || null,
    consecutive_failures: verify.attempts || 0,
    category: verify.category || null,
    next_retry_at: verify.next_attempt_at || (hero.recovery && hero.recovery.nextRetryAt) || null,
    recovery_status: hero.recovery ? hero.recovery.state : hero.state,
    has_stored_hero: hasStoredHero,
    last_hero_at: hero.last_success_at || hero.updated_at || null,
    last_hero_hash: hEntry && hEntry.hash || null
  };
  return Object.assign(base, { domain_state: url ? domainStateOf(url, env) : null, health_state: healthState, health, verify, hero });
}

/* ---------------- HTTPS verification queue ---------------- */
/* ---- compact index storage (schema 3) ----
   The two state indexes are parsed and rewritten by every queue run, so their size is most of a run's CPU on the free
   profile. Entries are stored with short keys and epoch-second times, without values that can be derived (the verified
   URL when it is just the HTTPS form of the link, object keys, content types); review candidates live in their own
   files. In memory the indexes are expanded to the verbose entries the rest of the Worker uses. */
const sec = (iso) => (iso ? Math.round(Date.parse(iso) / 1000) || undefined : undefined);
const iso = (s) => (s ? new Date(s * 1000).toISOString() : null);
const V_CODE = { verified: "v", failed: "f", retry: "r" }, V_NAME = { v: "verified", f: "failed", r: "retry" };
const H_CODE = { available: "a", pending: "p", importing: "i", review: "r", unavailable: "u" }, H_NAME = { a: "available", p: "pending", i: "importing", r: "review", u: "unavailable" };
function encodeV(e, env) {
  if (!e) return e;
  const cand = e.original_url ? httpsCandidateFrom(e.original_url, env) : null;
  return { o: e.original_url, s: V_CODE[e.status] || e.status, u: e.verified_url && e.verified_url !== cand ? e.verified_url : undefined, h: e.http_status || undefined, m: e.response_ms === null || e.response_ms === undefined ? undefined : e.response_ms, r: e.reason || undefined, c: sec(e.checked_at), lv: sec(e.last_verified_at), lf: sec(e.last_failed_at), rc: sec(e.recovered_at), a: e.attempts || undefined, n: sec(e.next_attempt_at), x: e.retry_requested ? 1 : undefined, e: e.embed === "restricted" ? "r" : e.embed === "allowed" ? "a" : undefined, er: e.embed_reason || undefined, lg: e.logic || undefined };
}
function decodeV(c, env) {
  if (!c || c.original_url !== undefined) return c;     // already verbose (2.2 index)
  const status = V_NAME[c.s] || c.s;
  return { original_url: c.o, status, verified_url: status === "verified" ? (c.u || httpsCandidateFrom(c.o, env)) : null, http_status: c.h || null, response_ms: c.m === undefined ? null : c.m, reason: c.r || null, checked_at: iso(c.c), last_verified_at: iso(c.lv) || (status === "verified" ? iso(c.c) : null), last_failed_at: iso(c.lf) || (status !== "verified" ? iso(c.c) : null), recovered_at: iso(c.rc), attempts: c.a || 0, next_attempt_at: iso(c.n), retry_requested: Boolean(c.x), embed: c.e === "r" ? "restricted" : c.e === "a" ? "allowed" : null, embed_reason: c.er || null, logic: c.lg || 0 };
}
function encodeH(e, taskKey) {
  if (!e) return e;
  const [id, market] = String(taskKey).split("::");
  // Only the 2.2 key layout is ever implied (omitted). 2.3 keys (products/…) are always written out, so 2.2.x can still
  // read a 2.3 index after a rollback and 2.3 reads every existing 2.2 entry exactly as before.
  const stdKey = e.format ? `heroes/${id}/${market}/original.${e.format}` : null;
  const stdThumb = `thumbnails/${id}/${market}/thumbnail.webp`;
  return { s: H_CODE[e.state] || e.state, k: e.key && e.key !== stdKey ? e.key : undefined, f: e.format || undefined, z: e.size || undefined, t: e.thumb_key ? (e.thumb_key === stdThumb ? 1 : e.thumb_key) : undefined, hs: e.hash || undefined, wd: e.width || undefined, ht: e.height || undefined, u: e.source_url || undefined, et: e.source_etag ? String(e.source_etag).slice(0, 120) : undefined, lm: e.source_lm ? String(e.source_lm).slice(0, 80) : undefined, w: e.website_url || undefined, lu: e.landing_url || undefined, d: sec(e.updated_at), c: sec(e.checked_at), ls: sec(e.last_success_at), lvf: sec(e.last_verify_at), me: e.method || undefined, mk: e.markup_source || undefined, sl: e.slot || undefined, a: e.attempts || undefined, n: sec(e.next_attempt_at), r: e.reason || undefined, le: e.last_error || undefined, lea: sec(e.last_error_at), ra: sec(e.retry_after), lkg: e.last_known_good ? 1 : undefined, rv: e.revalidate_due ? 1 : undefined, ca: sec(e.claimed_at), e: e.excluded || undefined, x: e.retry_requested ? 1 : undefined, cf: typeof e.confidence === "number" ? Math.round(e.confidence * 100) : undefined, mn: e.manual ? 1 : undefined, sp: e.suspect ? 1 : undefined, as: sec(e.assessed_at), sf: e.shared_from || undefined, pk: e.previous_key || undefined, lv: e.logic || undefined, br: e.browser_required ? 1 : undefined };
}
function decodeH(c, taskKey) {
  if (!c || c.state !== undefined) return c;
  const [id, market] = String(taskKey).split("::");
  const state = H_NAME[c.s] || c.s;
  const format = c.f || null;
  const key = c.k || (state === "available" && format ? `heroes/${id}/${market}/original.${format}` : null);
  return { state, key, format, hash: c.hs || null, width: c.wd || null, height: c.ht || null, content_type: format ? `image/${format === "jpg" ? "jpeg" : format}` : null, size: c.z || null, thumb_key: c.t === 1 ? `thumbnails/${id}/${market}/thumbnail.webp` : (c.t || null), source_url: c.u || null, source_etag: c.et || null, source_lm: c.lm || null, website_url: c.w || null, landing_url: c.lu || null, updated_at: iso(c.d), checked_at: iso(c.c), last_success_at: iso(c.ls) || iso(c.d), last_verify_at: iso(c.lvf), method: c.me || null, markup_source: c.mk || null, slot: c.sl || null, attempts: c.a || 0, next_attempt_at: iso(c.n), reason: c.r || null, last_error: c.le || null, last_error_at: iso(c.lea), retry_after: iso(c.ra), last_known_good: Boolean(c.lkg), revalidate_due: Boolean(c.rv), claimed_at: iso(c.ca), excluded: c.e || 0, retry_requested: Boolean(c.x), confidence: c.cf !== undefined ? c.cf / 100 : null, manual: Boolean(c.mn), suspect: Boolean(c.sp), browser_required: Boolean(c.br), assessed_at: iso(c.as), shared_from: c.sf || null, previous_key: c.pk || null, logic: c.lv || 0 };
}
function decodeIndex(data, kind, env) {
  if (!data || !data.entries) return { version: "0", entries: {} };
  const entries = {};
  for (const k in data.entries) entries[k] = kind === "hero" ? decodeH(data.entries[k], k) : decodeV(data.entries[k], env);
  return Object.assign({}, data, { entries });
}
async function loadIndex(bucket, key, tick, env) {
  const read = await readJson(bucket, key);
  spend(tick, read.kb * COST.parsePerKB);
  if (tick) tick.indexKb = Object.assign(tick.indexKb || {}, { [key]: read.kb });
  return decodeIndex(read.data, key === KEYS.heroIndex ? "hero" : "verify", env || (tick && tick.env) || {});
}
function indexCommitCost(tick, key) { return ((tick && tick.indexKb && tick.indexKb[key]) || 20) * (COST.parsePerKB + COST.stringifyPerKB) + 0.1; }
/* 2.5.0 (corrected): HERO WRITE SAFETY.
   heroPhase reads the index, then spends seconds fetching a landing page and downloading images before it commits.
   During that window an administrator may select, upload or confirm a hero, another isolate may finish an import for
   the same product, or the website URL may change. The old commit wrote its result unconditionally, so a stale
   automatic result silently replaced newer valid data (including a manual override).
   Every automatic result is now committed against the entry it was computed from, inside the same etag-conditional
   R2 update that writes it, and is discarded when a newer write has happened in between. */
function heroStamp(e, k) {
  if (!e) return "";
  const d = decodeH(encodeH(e, k), k) || {};
  return [d.state, d.key, d.source_url, d.hash, d.updated_at, d.website_url, heroIsManual(d) ? 1 : 0].join("|");
}
function heroStaleWrite(cur, snap, next, k) {
  if (!cur) return false;                                    // nothing stored yet: write
  if (next && heroIsManual(next)) return false;              // an administrator action always wins
  if (heroIsManual(cur) && !heroIsManual(snap)) return true; // a manual choice arrived meanwhile: never override it automatically
  if (heroStamp(cur, k) === heroStamp(snap, k)) return false; // unchanged since we read it: safe to write
  // Someone else wrote the entry after we read it.
  if (cur.state === "available" && (!next || next.state !== "available")) return true;   // never trade a valid hero for a failure computed from older data
  if (cur.state === "available" && next && next.state === "available" && cur.key !== next.key) {
    return (Date.parse(cur.updated_at || 0) || 0) >= (Date.parse(next.updated_at || 0) || 0);  // out-of-order completion: keep the newer image
  }
  return false;
}
/* A valid hero is carried across a website URL change for the SAME task (same product) while the new URL is being
   revalidated, but only for a bounded time, so an outdated image is never served indefinitely. */
function heroCarryOk(e, now) {
  if (!e || e.state !== "available" || !e.key) return false;
  const at = Date.parse(e.updated_at || e.last_success_at || e.checked_at || 0) || 0;
  return (now || Date.now()) - at <= 14 * 86400000;
}
function heroUsableFor(e, url) {
  if (!e || e.state !== "available" || !e.key) return false;
  if (sameWebsite(e.website_url, url)) return true;
  return Boolean(e.last_known_good) && heroCarryOk(e);
}
async function commitIndex(bucket, key, changes, env, memIndex, guards, onSkip) {
  const keys = Object.keys(changes);
  if (!keys.length) return null;
  const hero = key === KEYS.heroIndex;
  const enc = (k, e) => (hero ? encodeH(e, k) : encodeV(e, env || {}));
  const stored = await updateJson(bucket, key, () => ({ version: "0", entries: {} }), (idx) => {
    idx.entries = idx.entries || {};
    if (idx.schema !== 3) { for (const k in idx.entries) idx.entries[k] = enc(k, idx.entries[k]); idx.schema = 3; }  // upgrade a 2.2 index
    let wrote = 0;
    keys.forEach((k) => {
      if (guards && hero && Object.prototype.hasOwnProperty.call(guards, k)) {
        const cur = idx.entries[k] ? decodeH(idx.entries[k], k) : null;
        if (heroStaleWrite(cur, guards[k], changes[k], k)) { if (onSkip) onSkip(k); return; }
      }
      wrote += 1;
      if (changes[k] === null) delete idx.entries[k]; else idx.entries[k] = enc(k, changes[k]);
    });
    if (!wrote) return false;     // every change was stale: leave the stored index (and its etag) untouched
    idx.version = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    idx.updatedAt = new Date().toISOString();
    return true;
  });
  // Keep the expanded in-memory copy current without decoding the whole index again.
  const mem = memIndex || { entries: {} };
  keys.forEach((k) => { if (changes[k] === null) delete mem.entries[k]; else mem.entries[k] = hero ? decodeH(stored.entries[k], k) : decodeV(stored.entries[k], env || {}); });
  mem.version = stored.version; mem.updatedAt = stored.updatedAt;
  return mem;
}
async function runPool(items, concurrency, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (i < items.length) { const item = items[i++]; await fn(item); }
  });
  await Promise.all(workers);
}
const VERIFY_LOGIC = 2; // 2.6.1+: verified links are inspected for expired, maintenance, soft-404 and unrelated destinations
/* 2.6.8 progressive retry schedule: 5m -> 15m -> 30m -> 1h -> 3h -> 6h -> up to 24h, with bounded jitter.
   No temporary failure is ever permanently abandoned. */
const VERIFY_BACKOFF_MS = [5 * 60000, 15 * 60000, 30 * 60000, 60 * 60000, 3 * 3600000, 6 * 3600000, 24 * 3600000];
function failedRecheckMs(env) { return numEnv(env, "VERIFY_FAILED_RECHECK_HOURS", 24, 1, 720) * 3600000; }
function verificationDue(task, market, url, rec, env, now) {
  if (!rec || !sameWebsite(rec.original_url, url)) return true;
  if (rec.retry_requested) return true;
  if (rec.status === "verified" && (rec.logic || 0) < VERIFY_LOGIC) return true;   // checked before destinations were inspected
  if (rec.status === "verified") return now - Date.parse(rec.checked_at || 0) > numEnv(env, "VERIFY_TTL_HOURS", 168, 1, 2160) * 3600000;
  // 2.6.8: both retry and failed states honour their persisted progressive next_attempt_at deadline (never abandoned).
  if (rec.next_attempt_at) return Date.parse(rec.next_attempt_at) <= now;
  if (rec.status === "failed") return now - Date.parse(rec.checked_at || 0) > failedRecheckMs(env);
  return true;
}
async function verificationPhase(tick) {
  const env = tick.env, bucket = tick.bucket, links = await loadLinks(tick);
  if (!links) { tick.result.verifyStop = "no-work-list"; return; }
  const data = { tasks: linkTasks(links) };
  const index = tick.vIndex || await loadIndex(bucket, KEYS.verifyIndex, tick);
  tick.vIndex = index;
  spend(tick, data.tasks.length * 2 * COST.queueScan);
  const skip = verifySkip(env), now = Date.now();
  const viewed = await loadPriorityKeys(tick);
  const ttlMs = numEnv(env, "VERIFY_TTL_HOURS", 168, 1, 2160) * 3600000;
  // Identical links (MY = SG, the same site on two tasks) reuse a fresh verified result without another request.
  const freshByUrl = new Map();
  for (const k in index.entries) {
    const e = index.entries[k];
    if (e && e.status === "verified" && (e.logic || 0) >= VERIFY_LOGIC && e.original_url && now - Date.parse(e.checked_at || 0) <= ttlMs && !freshByUrl.has(websiteKey(e.original_url))) freshByUrl.set(websiteKey(e.original_url), e);
  }
  const groups = new Map();
  let eligible = 0, runningDue = 0;
  for (const task of data.tasks) {
    // KILL, REQUEST, PLANNING, IN PLANNING, PENDING FORM: never verified (no capacity spent on archived/unbuilt websites).
    if (skip.has(normStatus(task.status)) || isUnbuiltStatus(task.status)) continue;
    for (const market of ["MY", "SG"]) {
      const url = marketUrl(task, market);
      if (!url || domainStateOf(url, env) !== "approved") continue;
      eligible += 1;
      const key = `${task.id}::${market}`;
      const rec = index.entries[key];
      if (!verificationDue(task, market, url, rec, env, now)) continue;
      const st = normStatus(task.status);
      const hEnt = tick.hIndex && tick.hIndex.entries ? tick.hIndex.entries[key] : null;
      const missingRunHero = st === "RUNNING" && hEnt !== null && (!hEnt || !heroUsableFor(hEnt, url));
      const recoveringRun = st === "RUNNING" && rec && sameWebsite(rec.original_url, url) && (rec.status === "retry" || rec.status === "failed");
      const priority = viewed.has(key) ? -3 : missingRunHero ? -2 : recoveringRun ? -1 : priorityOf(task.status, task.updated_ms);
      if (st === "RUNNING") runningDue += 1;
      const lastTry = rec && sameWebsite(rec.original_url, url) ? Date.parse(rec.checked_at || 0) || 0 : 0;
      const groupKey = websiteKey(url);
      let g = groups.get(groupKey);
      if (!g) { g = { url, items: [], priority, lastTry, updated: task.updated_ms || 0, recheck: 1 }; groups.set(groupKey, g); }
      if (!(rec && rec.status === "verified" && sameWebsite(rec.original_url, url) && (rec.logic || 0) < VERIFY_LOGIC)) g.recheck = 0;
      g.items.push({ task, market, url, rec, key });
      if (priority < g.priority) g.priority = priority;
      if (lastTry < g.lastTry) g.lastTry = lastTry;
    }
  }
  const due = [...groups.values()];
  // RUNNING (recently updated first), READY, PAUSE, COMPLETE, other; never-checked links first, then the longest-waiting retries.
  // New and failed links first; the one-time destination inspection of already verified links uses the remaining capacity.
  due.sort((a, b) => (a.priority < 0 ? 0 : 1) - (b.priority < 0 ? 0 : 1) || a.recheck - b.recheck || a.priority - b.priority || a.lastTry - b.lastTry || b.updated - a.updated);
  tick.result.verifyEligible = eligible;
  tick.result.verifyBacklog = due.reduce((n, g) => n + g.items.length, 0);
  tick.result.verifyBacklogRunning = runningDue;
  tick.metaPatch.verifyQueue = { eligible, backlog: tick.result.verifyBacklog, running: runningDue, left: due.length, at: new Date(now).toISOString() };
  if (!due.length) { tick.result.verifyStop = "queue-empty"; return; }
  const changes = {};
  let reused = 0;
  const pending = [];
  for (const g of due) {
    const fresh = freshByUrl.get(websiteKey(g.url));
    if (fresh && canSpend(tick, 0.02)) {
      for (const it of g.items) { changes[it.key] = { logic: VERIFY_LOGIC, original_url: it.url, status: "verified", verified_url: fresh.verified_url, http_status: fresh.http_status, response_ms: fresh.response_ms, reason: null, checked_at: fresh.checked_at, attempts: 0, next_attempt_at: null, embed: fresh.embed || null, embed_reason: fresh.embed_reason || null }; reused += 1; }
      spend(tick, 0.02);
    } else pending.push(g);
  }
  // Hero imports only keep a CPU/subrequest reserve when they have not run in this tick and still have work to do.
  const heroNeedsReserve = !tick.heroRan && tick.heroWanted !== false;
  const available = Math.max(0, fetchesLeft(tick));
  const heroReserve = heroNeedsReserve ? Math.min(tick.limits.heroBatch * 4, Math.floor(available * 0.4)) : 0;
  const byFetch = Math.floor((available - heroReserve) / 2);
  const cpuReserve = heroNeedsReserve ? COST.heroItem * Math.min(1, tick.limits.heroBatch) : 0;
  const ceiling = tick.meta && tick.meta.publicDeferred ? Math.min(tick.limits.cpuBudgetMs, numEnv(env, "HERO_LANE_CPU_MS", 7.5, 4, 9.5) - 3.2) : tick.limits.cpuBudgetMs;
  const byCpu = Number.isFinite(tick.limits.cpuBudgetMs) ? Math.floor(Math.max(0, ceiling - tick.cpu - indexCommitCost(tick, KEYS.verifyIndex) - cpuReserve) / COST.verifyLink) : Infinity;
  const byStorage = Math.floor(storageLeft(tick) / 2) - 20;
  const limit = Math.max(0, Math.min(tick.limits.verifyBatch, byFetch, byCpu, byStorage));
  const batch = pending.slice(0, limit);
  // Anti-starvation: with room for 3+, the last slot goes to the longest-waiting group further down the order.
  if (batch.length >= 3 && pending.length > batch.length) {
    let oldest = pending[batch.length];
    for (const g of pending.slice(batch.length)) if ((g.lastTry || g.updated || 0) < (oldest.lastTry || oldest.updated || 0)) oldest = g;
    batch[batch.length - 1] = oldest;
  }
  tick.metaPatch.verifyQueue.left = Math.max(0, pending.filter((g) => !g.recheck).length - batch.filter((g) => !g.recheck).length);      // websites still waiting after this run
  const limitBy = limit === tick.limits.verifyBatch ? "batch-limit" : limit === byCpu ? "cpu-budget" : limit === byFetch ? "subrequest-budget" : "storage-budget";
  tick.result.verifyLimit = limit;
  tick.result.verifyStop = pending.length > batch.length ? limitBy : (pending.length ? "batch-complete" : "reused-only");
  let ok = 0, fail = 0, cut = false;
  const recoveredSites = [];
  const capMs = failedRecheckMs(env);
  await runPool(batch, 4, async (g) => {
    if (Date.now() > tick.deadline - 4000) { cut = true; return; }
    const check = await verifyHttpsLanding(g.url, env);
    spend(tick, COST.verifyLink);
    if (check.verified) ok += 1; else fail += 1;
    for (const it of g.items) {
      const sameUrl = Boolean(it.rec && sameWebsite(it.rec.original_url, it.url));
      const prevAttempts = sameUrl && !it.rec.retry_requested ? it.rec.attempts || 0 : 0;
      const nextAttempts = check.verified ? 0 : prevAttempts + 1;
      const failedNow = nextAttempts >= 6 || INVALID_DESTINATION.test(check.reason || "");
      const at = new Date().toISOString();
      const was = sameUrl ? it.rec.status : null;
      const wasDown = was === "failed" || was === "retry" || (sameUrl && (it.rec.attempts || 0) > 0 && was !== "verified");
      const lastVerifiedAt = check.verified ? at : (sameUrl ? (it.rec.last_verified_at || (was === "verified" ? it.rec.checked_at : null)) : null);
      const lastFailedAt = check.verified ? (sameUrl ? (it.rec.last_failed_at || (wasDown ? it.rec.checked_at : null)) : null) : at;
      const recoveredAt = check.verified && wasDown ? at : (check.verified && sameUrl ? it.rec.recovered_at || null : null);
      const retryDelayMs = check.verified ? 0 : progressiveRetryMs(nextAttempts, it.key, capMs);
      const record = {
        task_id: it.task.id, market: it.market, original_url: it.url, https_candidate: httpsCandidateFrom(it.url, env),
        status: check.verified ? "verified" : (failedNow ? "failed" : "retry"),
        verified_url: check.verified ? check.url : null, http_status: check.responseStatus || null, response_ms: check.responseMs === undefined ? null : check.responseMs,
        reason: check.verified ? null : check.reason || "UNREACHABLE", category: check.verified ? null : failureCategory(check.reason || "UNREACHABLE"),
        checked_at: at, last_verified_at: lastVerifiedAt, last_failed_at: lastFailedAt, recovered_at: recoveredAt,
        attempts: nextAttempts, logic: VERIFY_LOGIC,
        next_attempt_at: check.verified ? null : new Date(Date.now() + retryDelayMs).toISOString(),
        embed: check.embed || null, embed_reason: check.embedReason || null
      };
      await writeJson(bucket, `verification/${it.task.id}/${it.market}.json`, record);
      if (was === "verified" && record.status !== "verified") note(tick, { kind: "availability_lost", task_id: it.task.id, market: it.market, reason: record.reason });
      else if (wasDown && record.status === "verified") {
        note(tick, { kind: "availability_restored", task_id: it.task.id, market: it.market });
        recoveredSites.push({ key: it.key, task: it.task, market: it.market, url: it.url, at });
      }
      changes[it.key] = { logic: VERIFY_LOGIC, original_url: record.original_url, status: record.status, verified_url: record.verified_url, http_status: record.http_status, response_ms: record.response_ms, reason: record.reason, checked_at: at, last_verified_at: lastVerifiedAt, last_failed_at: lastFailedAt, recovered_at: recoveredAt, attempts: record.attempts, next_attempt_at: record.next_attempt_at, embed: record.embed, embed_reason: record.embed_reason };
    }
  });
  if (cut) tick.result.verifyStop = "deadline";
  tick.result.verified = Object.keys(changes).length;
  tick.result.verifyOk = ok; tick.result.verifyFail = fail; tick.result.verifyReused = reused; tick.result.verifyRequests = batch.length;
  if (Object.keys(changes).length) spend(tick, indexCommitCost(tick, KEYS.verifyIndex));
  const committed = await commitIndex(bucket, KEYS.verifyIndex, changes, env, index);
  if (committed) tick.vIndex = committed;
  /* 2.6.8 — AUTONOMOUS SAME-URL WEBSITE RECOVERY:
     When a website returns online without changing its URL, immediately enqueue hero revalidation while keeping any
     stored R2 hero 100% preserved. No URL edit, status edit, browser session or CMD command is needed. */
  if (recoveredSites.length) {
    const elig = heroEligible(env);
    const eligibleRecovered = recoveredSites.filter((s) => elig.has(normStatus(s.task.status)) && !isUnbuiltStatus(s.task.status));
    if (eligibleRecovered.length) {
      const hIndex = tick.hIndex || await loadHeroIndex(bucket, tick);
      const hPatches = {};
      for (const s of eligibleRecovered) {
        const cur = (hIndex.entries && hIndex.entries[s.key]) || null;
        if (cur && cur.state === "available" && cur.key) {
          // Stored hero stays available; revalidate_due triggers smart R2 + landing-page verification on the recovered site.
          hPatches[s.key] = Object.assign({}, cur, { revalidate_due: true, next_attempt_at: null });
        } else {
          const keepBrowserFlag = Boolean(cur && (cur.reason === "CLIENT_RENDERED" || cur.reason === "CLIENT_RENDERED_NO_DATA"));
          hPatches[s.key] = Object.assign({}, cur || {}, {
            state: "pending", revalidate_due: true, attempts: 0, next_attempt_at: null, reason: null,
            browser_required: keepBrowserFlag, website_url: s.url
          });
        }
      }
      const updatedH = await commitIndex(bucket, KEYS.heroIndex, hPatches, env, hIndex);
      if (updatedH) tick.hIndex = updatedH;
      const prioKeys = eligibleRecovered.slice(0, 12).map((s) => s.key);
      await updateJson(bucket, KEYS.priority, () => ({ items: [], repair: [] }), (doc) => {
        const tNow = Date.now();
        doc.items = (doc.items || []).filter((x) => !prioKeys.includes(x.key) && tNow - x.at < 24 * 3600000).slice(-28).concat(prioKeys.map((key) => ({ key, at: tNow })));
        return true;
      });
      if (tick.priorityKeys) prioKeys.forEach((k) => tick.priorityKeys.add(k));
      try { await autoHero.onWebsiteRecovered(tick, eligibleRecovered); } catch (err) {}
      tick.recoveredWebsites = (tick.recoveredWebsites || 0) + eligibleRecovered.length;
      tick.result.websitesRecovered = tick.recoveredWebsites;
    }
  }
  await renewLock(bucket, tick.lock);
}

/* ---------------- hero image import queue ---------------- */
async function bootstrapHeroIndex(bucket) {
  const entries = {};
  for (const prefix of ["heroes/", "thumbnails/"]) {
    let cursor;
    for (let page = 0; page < 20; page += 1) {
      let listed;
      try { listed = await bucket.list({ prefix, limit: 1000, cursor, include: ["customMetadata", "httpMetadata"] }); } catch (err) { listed = await bucket.list({ prefix, limit: 1000, cursor }); }
      for (const obj of listed.objects || []) {
        const hero = String(obj.key).match(/^heroes\/([^/]+)\/(my|sg)\/(original-image|original)(?:-[a-f0-9]{12,24})?\.([a-z0-9]+)$/i);
        const thumb = String(obj.key).match(/^thumbnails\/([^/]+)\/(my|sg)\/thumbnail\.([a-z0-9]+)$/i);
        const m = hero || thumb;
        if (!m) continue;
        const k = `${m[1]}::${m[2].toUpperCase()}`;
        const meta = obj.customMetadata || {};
        const entry = entries[k] = entries[k] || { state: "available", attempts: 0 };
        if (hero) Object.assign(entry, { key: obj.key, format: m[4].toLowerCase(), size: obj.size || null, source_url: safeText(meta.sourceUrl, 500) || null, website_url: safeText(meta.websiteUrl, 500) || null, updated_at: safeText(meta.updatedAt, 40) || (obj.uploaded ? new Date(obj.uploaded).toISOString() : null), checked_at: safeText(meta.updatedAt, 40) || null, method: "legacy-import" });
        if (thumb) entry.thumb_key = obj.key;
      }
      if (!listed.truncated) break;
      cursor = listed.cursor;
    }
  }
  Object.keys(entries).forEach((k) => { if (!entries[k].key) delete entries[k]; });
  const index = { version: Date.now().toString(36), bootstrapped: true, entries, updatedAt: new Date().toISOString() };
  const compact = { schema: 3, version: index.version, bootstrapped: true, updatedAt: index.updatedAt, entries: {} };
  for (const k in entries) compact.entries[k] = encodeH(entries[k], k);
  await writeJson(bucket, KEYS.heroIndex, compact);
  return index;
}
async function loadHeroIndex(bucket, tick) {
  const read = await readJson(bucket, KEYS.heroIndex);
  spend(tick, read.kb * COST.parsePerKB);
  if (tick) tick.indexKb = Object.assign(tick.indexKb || {}, { [KEYS.heroIndex]: read.kb });
  if (read.data && read.data.bootstrapped) return decodeIndex(read.data, "hero");
  return bootstrapHeroIndex(bucket);
}
async function deleteHeroObjects(bucket, taskId, market) {
  const keys = [];
  for (const prefix of [`heroes/${taskId}/${market}/`, `heroes/${taskId}/${market.toLowerCase()}/`, `thumbnails/${taskId}/${market}/`, `thumbnails/${taskId}/${market.toLowerCase()}/`]) {
    try { const listed = await bucket.list({ prefix, limit: 50 }); (listed.objects || []).forEach((o) => keys.push(o.key)); } catch (err) {}
  }
  if (keys.length) await bucket.delete([...new Set(keys)]);
}
/* New imports: products/<registered domain>/<subdomain or _root>[/<path>]/<MARKET>/hero.<ext> and thumbnail.webp.
   Images imported by 2.1-2.2.1 (heroes/<taskId>/...) stay where they are and are still served. */
function productBase(websiteUrl, market) {
  const info = urlInfo(websiteUrl);
  if (!info || !info.registered) return null;
  let path = "";
  try { path = new URL(websiteUrl).pathname.replace(/\/+$/, "").replace(/^\/+/, "").toLowerCase().replace(/[^a-z0-9/_-]+/g, "-").slice(0, 80); } catch (err) {}
  return `products/${info.registered}/${info.subdomain || "_root"}${path ? "/" + path : ""}/${market}`;
}
function imageDimensions(bytes) {
  const b = new Uint8Array(bytes);
  const u32 = (o) => (b[o] << 24 | b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3]) >>> 0;
  if (b[0] === 0x89 && b[1] === 0x50) return { width: u32(16), height: u32(20) };                                  // PNG IHDR
  if (b[0] === 0x52 && b[8] === 0x57) {                                                                               // WebP
    const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (chunk === "VP8X") return { width: 1 + (b[24] | b[25] << 8 | b[26] << 16), height: 1 + (b[27] | b[28] << 8 | b[29] << 16) };
    if (chunk === "VP8L") return { width: 1 + ((b[22] << 8 | b[21]) & 0x3fff), height: 1 + (((b[24] << 8 | b[23]) << 2 | b[22] >> 6) & 0x3fff) };
    if (chunk === "VP8 ") return { width: (b[26] | b[27] << 8) & 0x3fff, height: (b[28] | b[29] << 8) & 0x3fff };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {                                                                               // JPEG SOFn
    let o = 2;
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) { o += 1; continue; }
      const marker = b[o + 1], len = b[o + 2] << 8 | b[o + 3];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: b[o + 7] << 8 | b[o + 8], height: b[o + 5] << 8 | b[o + 6] };
      o += 2 + len;
    }
  }
  // AVIF ISOBMFF: scan for 'ispe' box (width u32 at +8 after box type, height u32 at +12)
  if (b.length > 24 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const cap = Math.min(b.length - 20, 8192);
    for (let o = 8; o < cap; o += 1) {
      if (b[o] === 0x69 && b[o + 1] === 0x73 && b[o + 2] === 0x70 && b[o + 3] === 0x65) {
        const w = u32(o + 8), h = u32(o + 12);
        if (w > 0 && w < 30000 && h > 0 && h < 30000) return { width: w, height: h };
      }
    }
  }
  return { width: null, height: null };
}
async function shaBinary(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest("SHA-256", arr.buffer.slice(arr.byteOffset, arr.byteOffset + arr.byteLength));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function saveHeroBytes(env, bucket, bytes, taskId, market, finalUrl, websiteUrl, method, prev, repair, keyMode, landingUrl) {
  if (!bytes || !bytes.byteLength || bytes.byteLength < 1024) throw new WorkerError(422, "INVALID_IMAGE", "Image is too small or empty.");
  if (bytes.byteLength > 8 * 1024 * 1024) throw new WorkerError(413, "IMAGE_TOO_LARGE", "Image exceeds the 8 MB limit.");
  const detected = detectImageFormat(bytes, "");
  if (!detected) throw new WorkerError(415, "INVALID_IMAGE_TYPE", "Image bytes are not an approved WebP, JPEG, PNG or AVIF image.");
  const dims = imageDimensions(bytes);
  if (dims.width !== null && dims.height !== null && dims.width > 0 && dims.height > 0 && (dims.width < 64 || dims.height < 64)) {
    throw new WorkerError(422, "IMAGE_TOO_SMALL", "Image is too small to be a hero creative (icon-sized).");
  }
  const base = keyMode === "task" ? null : productBase(websiteUrl, market);
  const updatedAt = new Date().toISOString();
  const hash = (await shaBinary(bytes)).slice(0, 24);
  const legacyKey = (keyMode === "task" || !base) ? `heroes/${taskId}/${market}/original.${detected.ext}` : `${base}/hero.${detected.ext}`;
  const legacyThumb = (keyMode === "task" || !base) ? `thumbnails/${taskId}/${market}/thumbnail.webp` : `${base}/thumbnail.webp`;
  const preservedPrevKey = prev && prev.state === "available" && prev.key ? prev.key : null;
  if (!repair && prev && prev.state === "available" && prev.hash === hash) {
    const old = await bucket.head(prev.key || legacyKey);
    if (old) return Object.assign({}, prev, { checked_at: updatedAt, website_url: websiteUrl || prev.website_url, reason: null, last_error: null, last_error_at: null, attempts: 0, next_attempt_at: null });
  }
  // Immutable versioning: reuse legacy key ONLY when no object exists there; never overwrite an existing R2 object.
  let originalKey = legacyKey, thumbnailKey = legacyThumb;
  const existingLegacy = await bucket.head(legacyKey);
  if (existingLegacy) {
    const prefix = legacyKey.replace(/\.[a-z0-9]+$/i, "");
    originalKey = `${prefix}-${hash}.${detected.ext}`;
    const thumbPrefix = legacyThumb.replace(/\.webp$/i, "");
    thumbnailKey = `${thumbPrefix}-${hash}.webp`;
  }
  const already = await bucket.head(originalKey);
  if (already) {
    return { state: "available", key: originalKey, previous_key: preservedPrevKey, format: detected.ext, content_type: detected.mime, size: bytes.byteLength, thumb_key: await bucket.head(thumbnailKey) ? thumbnailKey : null, thumb_size: bytes.byteLength, source_url: finalUrl || null, website_url: websiteUrl || null, landing_url: landingUrl || websiteUrl || null, updated_at: updatedAt, checked_at: updatedAt, last_success_at: updatedAt, last_verify_at: updatedAt, last_known_good: false, last_error: null, last_error_at: null, retry_after: null, next_attempt_at: null, attempts: 0, reason: null, candidates: null, method: method || "auto", hash, width: dims.width, height: dims.height };
  }
  let thumbKey = null, thumbBytes = null;
  if (env.IMAGES) {
    try {
      const transformed = await env.IMAGES.input(bytes).transform({ width: 640, fit: "scale-down" }).output({ format: "image/webp", quality: 82 });
      const derivative = await transformed.response().arrayBuffer();
      if (derivative.byteLength > 0) {
        await bucket.put(thumbnailKey, derivative, { httpMetadata: { contentType: "image/webp", cacheControl: "private, max-age=3600" }, customMetadata: { taskId, market, sourceUrl: finalUrl || "", thumbnailKind: "derivative", format: "webp", updatedAt, hash } });
        const th = await bucket.head(thumbnailKey);
        if (th) { thumbKey = thumbnailKey; thumbBytes = derivative.byteLength; }
      }
    } catch (err) { thumbKey = null; }
  }
  await bucket.put(originalKey, bytes, {
    httpMetadata: { contentType: detected.mime, cacheControl: "private, max-age=3600" },
    customMetadata: { taskId, market, sourceUrl: finalUrl || "", websiteUrl: websiteUrl || "", landingUrl: landingUrl || websiteUrl || "", extractionStatus: "stored", format: detected.ext, contentType: detected.mime, thumbnailKind: thumbKey ? "derivative" : "original-fallback", updatedAt, method: method || "auto", width: String(dims.width || ""), height: String(dims.height || ""), sha256: hash, assetVersion: "2.5.0-immutable" }
  });
  // Verify stored R2 object BEFORE activating active index reference.
  if (!await bucket.head(originalKey)) throw new WorkerError(502, "R2_VERIFY_FAILED", "Saved hero image could not be verified in R2.");
  return { state: "available", key: originalKey, previous_key: preservedPrevKey, format: detected.ext, content_type: detected.mime, size: bytes.byteLength, thumb_key: thumbKey, thumb_size: thumbBytes, source_url: finalUrl || null, website_url: websiteUrl || null, landing_url: landingUrl || websiteUrl || null, updated_at: updatedAt, checked_at: updatedAt, last_success_at: updatedAt, last_verify_at: updatedAt, last_known_good: false, last_error: null, last_error_at: null, retry_after: null, next_attempt_at: null, attempts: 0, reason: null, candidates: null, method: method || "auto", hash, width: dims.width, height: dims.height };
}
async function verifyStoredHeroR2(bucket, entry, checkHash) {
  if (!entry || !entry.key) return { ok: false, reason: "NO_KEY" };
  try {
    const obj = await bucket.get(entry.key);
    if (!obj) return { ok: false, reason: "MISSING_R2_OBJECT" };
    const buf = new Uint8Array(await obj.arrayBuffer());
    if (buf.byteLength < 64 || !detectImageFormat(buf, "")) return { ok: false, reason: "CORRUPTED_R2_OBJECT" };
    if (checkHash && entry.hash) {
      const gotHash = (await shaBinary(buf)).slice(0, 24);
      if (gotHash !== entry.hash) return { ok: false, reason: "HASH_MISMATCH_R2_OBJECT" };
    }
    return { ok: true, size: buf.byteLength };
  } catch (err) { return { ok: false, reason: "R2_READ_ERROR" }; }
}
async function storeHeroImage(env, bucket, taskId, market, imageUrl, websiteUrl, method, prev, repair, landingUrl, opts) {
  const canConditional = Boolean(!repair && !(opts && opts.forceDownload) && prev && prev.state === "available" && prev.key && prev.source_url === imageUrl && (prev.source_etag || prev.source_lm));
  const reqHeaders = { Accept: "image/avif,image/webp,image/png,image/jpeg" };
  if (canConditional) {
    if (prev.source_etag) reqHeaders["If-None-Match"] = prev.source_etag;
    if (prev.source_lm) reqHeaders["If-Modified-Since"] = prev.source_lm;
  }
  const { res, url: finalUrl, retryAfterMs } = await fetchManual(imageUrl, { method: "GET", timeoutMs: 12000, headers: reqHeaders }, (u) => isApprovedImageUrl(u, env));
  if (res.status === 304 && canConditional) {
    try { if (res.body) await res.body.cancel(); } catch (err) {}
    const r2Ok = await bucket.head(prev.key);
    if (r2Ok) {
      const nowIso = new Date().toISOString();
      return Object.assign({}, prev, {
        checked_at: nowIso, last_verify_at: nowIso, assessed_at: nowIso, website_url: websiteUrl || prev.website_url,
        landing_url: landingUrl || websiteUrl || prev.landing_url || null, revalidate_due: false, last_known_good: false,
        last_error: null, last_error_at: null, reason: null, attempts: 0, next_attempt_at: null, suspect: false, retry_requested: false
      });
    }
    return storeHeroImage(env, bucket, taskId, market, imageUrl, websiteUrl, method, prev, true, landingUrl, { forceDownload: true });
  }
  if (!res.ok) {
    try { if (res.body) await res.body.cancel(); } catch (err) {}
    const err = new WorkerError(res.status === 429 ? 429 : 502, "IMAGE_HTTP_" + res.status, res.status === 429 ? "Image host rate limit reached." : "Image download failed.");
    if (retryAfterMs) err.retryAfterMs = retryAfterMs;
    throw err;
  }
  const ct = String(res.headers.get("Content-Type") || "").toLowerCase();
  if (ct && /(text\/html|application\/json|text\/plain|image\/svg)/.test(ct)) {
    try { if (res.body) await res.body.cancel(); } catch (err) {}
    throw new WorkerError(415, "INVALID_IMAGE_TYPE", "Response is not a valid raster image.");
  }
  const etag = res.headers.get("ETag") || null;
  const lastMod = res.headers.get("Last-Modified") || null;
  const bytes = await readLimitedBytes(res, 8 * 1024 * 1024);
  const stored = await saveHeroBytes(env, bucket, bytes, taskId, market, finalUrl || imageUrl, websiteUrl, method, prev, repair, undefined, landingUrl);
  stored.source_etag = etag;
  stored.source_lm = lastMod;
  stored.revalidate_due = false;
  return stored;
}
/* Two live pages reference their artwork on a sibling subdomain that no longer resolves, while the same upload exists on the
   page's own host (customers see a broken image on those websites). Only WordPress uploads of the same domain qualify. */
function mirrorOnPageHost(imageUrl, pageUrl) {
  try {
    const img = new URL(imageUrl), page = new URL(httpsUrl(pageUrl));
    if (img.hostname === page.hostname || !/\/wp-content\/uploads\//.test(img.pathname) || registeredDomain(img.hostname) !== registeredDomain(page.hostname)) return null;
    img.hostname = page.hostname;
    return img.toString();
  } catch (err) { return null; }
}
const httpsUrl = (u) => String(u || "").replace(/^http:\/\//i, "https://");
const HERO_RETRY_MS = [30 * 60000, 6 * 3600000, 24 * 3600000];
/* Confidence model (0–1). Images stored before 2.3.3 get the value implied by the rule that selected them. */
const HERO_CONF = { "builder-hero-slot": 0.95, "opening-visual": 0.8, "browser-render": 0.97, "dominant-hero": 0.75, "first-large-image": 0.6, "product-intro": 0.6, "solution-intro": 0.65, "single-candidate": 0.55, "open-graph-only": 0.4, "alternate-candidate": 0.3, "same-creative": 0.7, "legacy-import": 0.5 };
const HERO_STORE_MIN = 0.5, HERO_REPLACE_MIN = 0.8;
/* 2.6.6 §23 + 2.6.6 audit: a visual mismatch between the proposed hero and the genuine opening artwork makes the
   candidate UNCERTAIN. It is then never applied automatically — the stored image is kept and the proposed bytes are
   held for administrator review and acceptance. Logging alone is not enough (2.6.4 audit finding).

   EVIDENCE CONTRACT (single source of truth, shared with tests/hero-render.mjs and tests/hero-recover.mjs):
     evidence.visualMatch = { same: boolean, dHashDistance: 0..64 raw differing bits, ssim: 0..1, diff: number|null, ratioDiff: number|null }
   `ssim` is already a normalized 0..1 similarity; `dHashDistance` is a RAW bit distance and must be divided by 64
   before it is compared with a ratio threshold. Aspect ratio alone is never a mismatch reason: a verified portrait
   creative must not be rejected only because the previous stored image was square. */
const VISUAL_MISMATCH = { ssim: 0.62, hashDistance: 0.42 };
const DHASH_BITS = 64;
function aspectOf(width, height) { const w = Number(width) || 0, h = Number(height) || 0; return w > 0 && h > 0 ? w / h : 0; }
function aspectDrift(a, b) { const x = aspectOf(a[0], a[1]), y = aspectOf(b[0], b[1]); if (!x || !y) return 0; return Math.abs(x - y) / Math.min(x, y); }
function numOrNull(v) { return typeof v === "number" && Number.isFinite(v) ? v : null; }
/* Parses and validates whatever the browser recovery utility submitted. Malformed evidence degrades to "no
   measurement" instead of throwing, so an import is never turned into a 500 by a bad evidence string. */
function normalizeVisualEvidence(raw) {
  const out = { parsed: false, error: null, visualMatch: null, similarity: null, hashDistance: null, same: null, dHashDistance: null, diff: null, ratioDiff: null, screenshotFallback: false, crossMarketFrom: null, viewport: null, sourceFrom: null };
  if (raw === null || raw === undefined || raw === "") return out;
  let ev = raw;
  if (typeof raw === "string") { try { ev = JSON.parse(raw); } catch (err) { out.error = "EVIDENCE_NOT_JSON"; return out; } }
  if (!ev || typeof ev !== "object") { out.error = "EVIDENCE_NOT_OBJECT"; return out; }
  out.parsed = true;
  out.screenshotFallback = ev.screenshotFallback === true;
  out.crossMarketFrom = typeof ev.crossMarketFrom === "string" && /^(MY|SG)$/i.test(ev.crossMarketFrom) ? ev.crossMarketFrom.toUpperCase().slice(0, 8) : null;
  out.viewport = typeof ev.viewport === "string" ? ev.viewport.slice(0, 24) : null;
  out.sourceFrom = typeof ev.sourceFrom === "string" ? ev.sourceFrom.slice(0, 32) : null;
  const vm = ev.visualMatch && typeof ev.visualMatch === "object" ? ev.visualMatch : null;
  if (!vm) return out;
  out.visualMatch = vm;
  out.same = typeof vm.same === "boolean" ? vm.same : null;
  out.similarity = numOrNull(vm.ssim);                       // normalized 0..1 structural similarity
  out.dHashDistance = numOrNull(vm.dHashDistance);           // raw 0..64 differing bits
  out.hashDistance = out.dHashDistance === null ? null : Math.min(1, Math.max(0, out.dHashDistance / DHASH_BITS));
  out.diff = numOrNull(vm.diff);
  out.ratioDiff = numOrNull(vm.ratioDiff);
  return out;
}
/* Pure decision helper (unit tested): decides whether an incoming image may replace a stored one. */
function visualMismatchDecision(prev, incoming, evidence) {
  const ev = normalizeVisualEvidence(evidence);
  const hasPrev = Boolean(prev && prev.state === "available" && prev.key);
  const out = {
    hasPrevious: hasPrev, manual: Boolean(prev && heroIsManual(prev)), measured: Boolean(ev.visualMatch),
    similarity: ev.similarity, hashDistance: ev.hashDistance, same: ev.same, evidenceError: ev.error,
    mismatch: false, review: false, reason: null
  };
  out.aspectDrift = Math.round(aspectDrift([prev && prev.width, prev && prev.height], [incoming && incoming.width, incoming && incoming.height]) * 100) / 100;
  if (out.manual) { out.reason = "MANUAL_OVERRIDE"; return out; }
  if (!hasPrev) { out.reason = "NO_STORED_IMAGE"; return out; }
  if (prev.hash && incoming && incoming.hash && prev.hash === incoming.hash) { out.reason = "SAME_IMAGE"; return out; }
  /* Without a real measurement nothing can be classified as uncertain: the automatic pipeline keeps working. */
  if (!out.measured) { out.reason = ev.error || "NOT_MEASURED"; return out; }
  /* The comparison itself says this is the same artwork: accept it, whatever the shapes are. */
  if (out.same === true) { out.reason = "VISUAL_MATCH_SAME"; return out; }
  if (out.same === false && out.similarity !== null && out.similarity < VISUAL_MISMATCH.ssim) {
    out.mismatch = true; out.review = true; out.reason = "VISUAL_SIMILARITY_LOW"; return out;
  }
  if (out.same === false && out.hashDistance !== null && out.hashDistance > VISUAL_MISMATCH.hashDistance) {
    out.mismatch = true; out.review = true; out.reason = "VISUAL_HASH_DISTANCE"; return out;
  }
  out.reason = out.same === false ? "VISUAL_DIFFERENCE_WITHIN_TOLERANCE" : "VISUALLY_CONSISTENT";
  return out;
}
/* Where a proposed-but-uncertain image is held for administrator review. It is never written to a serving key. */
function proposedReviewKey(taskId, market, hash, ext) { return `hero-review/${taskId}/${market}/proposed-${hash}.${ext || "img"}`; }
function visualReviewDocKey(taskId, market) { return `state/hero-visual-review/${taskId}-${market}.json`; }
/* The stored builder slot already proves that the older logic picked decoration (hero-background, hero-latar, …). */
function heroKnownWrong(e) { return Boolean(e && e.state === "available" && !heroIsManual(e) && (e.logic || 0) < HERO_LOGIC && e.slot && /^hero/i.test(e.slot) && HERO_DECOR.test(String(e.slot).replace(/^hero/i, ""))); }
/* 2.6.2: chosen from the rendered page in a real browser. Stronger than any reading of the markup: the background queue keeps it
   until the website itself changes, and it is not an administrator's manual choice either. */
function heroRendered(e) { return Boolean(e && /^browser-render/.test(String(e.method || ""))); }
function heroOutdated(e) { return Boolean(e && e.state === "available" && !heroIsManual(e) && !heroRendered(e) && (e.logic || 0) < HERO_LOGIC); }
function heroIsManual(e) { return Boolean(e && (e.manual || /^admin-/.test(String(e.method || "")))); }
function heroConfidence(e) {
  if (!e) return 0;
  if (heroIsManual(e)) return 1;
  if (typeof e.confidence === "number") return e.confidence;
  const m = String(e.method || "").replace(/^auto:/, "");
  return HERO_CONF[m] !== undefined ? HERO_CONF[m] : 0.5;
}
function heroWeak(e) { return Boolean(e && e.state === "available" && !heroIsManual(e) && (e.suspect || heroConfidence(e) < HERO_REPLACE_MIN)); }
function heroDue(entry, url, now, env) {
  if (!entry) return true;
  if (entry.retry_requested) return true;
  if (entry.revalidate_due) return true;
  if (entry.website_url && !sameWebsite(entry.website_url, url)) {
    /* 2.5.0 (corrected): a changed website URL is retried at once, but afterwards it follows its persisted backoff.
       Previously it returned true on every tick, so one persistently failing new URL was retried every five minutes
       forever and could crowd out the rest of the queue. */
    return entry.next_attempt_at ? Date.parse(entry.next_attempt_at) <= now : true;
  }
  /* 2.6.6b: once static extraction has failed and routed a job to browser recovery (browser_required),
     do NOT repeat the same unsuccessful static extraction strategy on later ticks. It waits for the
     rendered-browser utility / remote runner unless the URL changes, website recovers or an admin requests retry. */
  if (entry.browser_required && entry.state !== "available" && (entry.attempts || 0) >= 2) return false;
  // Older extraction (before HTTP-image upgrade and the HTTPS-queue decoupling) left recoverable failures. One retry, then normal backoff.
  if ((entry.logic || 0) < HERO_LOGIC && entry.state !== "available" && !heroIsManual(entry)) return true;
  if (entry.state === "available") {
    if (heroOutdated(entry)) return true;                      // chosen by older selection rules: reassessed once, in rotation
    if (heroIsManual(entry)) return false;                     // administrator choices are never re-extracted (missing objects are still repaired)
    if (!entry.assessed_at && heroWeak(entry)) return true;    // images chosen by weaker rules are reassessed (rotating, batch-limited)
    const days = heroWeak(entry) ? numEnv(env || {}, "HERO_REASSESS_WEAK_DAYS", 7, 1, 90) : numEnv(env || {}, "HERO_REASSESS_DAYS", 21, 1, 180);
    return now - Date.parse(entry.assessed_at || entry.checked_at || entry.updated_at || 0) > days * 86400000;
  }
  if (entry.state === "review") return now - Date.parse(entry.checked_at || 0) > numEnv(env || {}, "HERO_REVIEW_RECHECK_DAYS", 14, 1, 90) * 86400000;
  if (entry.state === "unavailable") {
    if (entry.next_attempt_at) return Date.parse(entry.next_attempt_at) <= now;
    return now - Date.parse(entry.checked_at || 0) > numEnv(env || {}, "HERO_UNAVAILABLE_RECHECK_DAYS", 1, 1, 30) * 86400000;
  }
  if (entry.state === "importing") return !entry.claimed_at || now - Date.parse(entry.claimed_at) > 10 * 60000;
  return entry.next_attempt_at ? Date.parse(entry.next_attempt_at) <= now : true;
}
async function heroPhase(tick) {
  const env = tick.env, bucket = tick.bucket, links = await loadLinks(tick);
  if (!links) return;
  const data = { tasks: linkTasks(links) };
  const index = tick.hIndex || await loadHeroIndex(bucket, tick);
  tick.hIndex = index;
  const vIndex = tick.vIndex || (tick.vIndex = await loadIndex(bucket, KEYS.verifyIndex, tick));
  const eligible = heroEligible(env), now = Date.now();
  const heroCursor = String((tick.meta && tick.meta.heroCursor) || "");
  spend(tick, data.tasks.length * 2 * COST.queueScan);
  const viewed = await loadPriorityKeys(tick);
  const repair = tick.repairKeys || new Set();
  // Rotating R2 reconciliation (state/priority.json → reconcileCursor): a few stored assets per run, every one eventually.
  if (canSpend(tick, 0.3) && storageLeft(tick) > 60) {
    const keysSorted = Object.keys(index.entries || {}).filter((k) => { const e = index.entries[k]; return e && e.state === "available" && e.key && !repair.has(k); }).sort();
    if (keysSorted.length) {
      const per = tick.limits.mode === "paid" ? 12 : 4;
      const prio = (await readJson(bucket, KEYS.priority)).data || {};
      const startKey = prio.reconcileCursor || "";
      let start = keysSorted.findIndex((k) => k > startKey);
      if (start < 0) start = 0;
      const batch = [];
      for (let i = 0; i < Math.min(per, keysSorted.length); i += 1) batch.push(keysSorted[(start + i) % keysSorted.length]);
      const missingFound = [];
      for (const k of batch) {
        try {
          if (tick.limits.mode === "free") {
            const head = await bucket.head(index.entries[k].key);
            if (!head || (head.size !== undefined && head.size < 64)) missingFound.push(k);
          } else {
            const check = await verifyStoredHeroR2(bucket, index.entries[k], false);
            if (!check.ok) missingFound.push(k);
          }
        } catch (err) {}
      }
      const nextCursor = batch[batch.length - 1];
      await updateJson(bucket, KEYS.priority, () => ({ items: [], repair: [] }), (doc) => {
        const now2 = Date.now();
        doc.repair = (doc.repair || []).filter((x) => now2 - x.at < 24 * 3600000);
        missingFound.forEach((k) => { if (!doc.repair.some((x) => x.key === k)) doc.repair.push({ key: k, at: now2, missing: true }); });
        doc.repair = doc.repair.slice(-40);
        doc.reconcileCursor = nextCursor;
        doc.reconcileCheckedAt = new Date(now2).toISOString();
        return true;
      });
      missingFound.forEach((k) => repair.add(k));
      tick.result.heroReconciled = batch.length;
      if (missingFound.length) tick.result.heroMissingR2Found = missingFound.length;
    }
  }
  const due = [];
  const cover = { products: 0, usable: 0, runningMissing: 0, readyMissing: 0, pauseMissing: 0 };
  for (const task of data.tasks) {
    const st = normStatus(task.status);
    if (!eligible.has(st) || isUnbuiltStatus(task.status) || (!task.my_link && !task.sg_link)) continue;
    /* 2.6.0: a product needs ONE genuine hero to be presentable (the other market reuses it), so the first market of a
       product that shows nothing comes before the second market of a product that already has an image. */
    const covered = ["MY", "SG"].some((m) => marketUrl(task, m) && heroUsableFor(index.entries[`${task.id}::${m}`], marketUrl(task, m)));
    cover.products += 1;
    if (covered) cover.usable += 1; else if (st === "RUNNING") cover.runningMissing += 1; else if (st === "READY") cover.readyMissing += 1; else if (st === "PAUSE") cover.pauseMissing += 1;
    let firstDue = !covered;
    for (const market of ["MY", "SG"]) {
      const url = marketUrl(task, market);
      if (!url) continue;
      const key = `${task.id}::${market}`;
      const entry = index.entries[key];
      const isRepair = repair.has(key);
      if (!isRepair && !heroDue(entry, url, now, env)) continue;
      const verify = verificationView(task, market, vIndex, env);
      // 2.4.2: hero extraction does not wait for never-checked HTTPS links (verify.status === "pending"),
      // while links that already failed verification or hit an unapproved redirect ("failed" / "retry") wait for verification recovery.
      const landing = verify.https_url || (verify.status === "pending" && domainStateOf(url, env) === "approved" ? httpsCandidateFrom(url, env) : null);
      if (!landing) continue;
      const hasImage = entry && entry.state === "available" && entry.key && sameWebsite(entry.website_url, url);
      const revalidating = Boolean(entry && entry.revalidate_due);
      /* 2.6.8 priority: 0 explicit request · RUNNING: 1 without usable hero · 1.5 recovering from downtime ·
         2 wrong/suspicious · 3 broken R2 reference · 4 reassessment · 5 READY · 6 PAUSE · 7 other built · 7.5 unverified · 7.6 second markets. */
      const byStatus = st === "RUNNING" ? 0 : st === "READY" ? 5 : st === "PAUSE" ? 6 : 7;
      const wrong = Boolean(hasImage && (heroKnownWrong(entry) || entry.suspect));
      const broken = Boolean(isRepair && tick.brokenKeys && tick.brokenKeys.has(key));
      const doubt = Boolean(hasImage && st === "RUNNING" && heroOutdated(entry) && entry.markup_source === "static-html");
      let cls;
      if (broken) cls = byStatus || 3;
      else if (isRepair) cls = 0;
      else if (!hasImage) { cls = firstDue ? byStatus || 1 : (revalidating ? (byStatus || 1.5) : 7.6); firstDue = false; }
      else if (revalidating) cls = byStatus || 1.5;
      else if (viewed.has(key)) cls = 0;
      else if (wrong) cls = byStatus || 2;
      else if (heroWeak(entry) || heroOutdated(entry)) cls = st === "RUNNING" ? 4 : 8;
      else cls = 9;
      if (!verify.https_url && cls >= 1 && cls < 7.5) cls = 7.5;
      due.push({ task, market, url, landing, entry, repair: isRepair, revalidating, cls, doubt, st, primary: (!hasImage || revalidating) && cls !== 7.6, noImage: !hasImage, qkey: key, recent: st === "RUNNING" && task.updated_ms && now - task.updated_ms < 7 * 86400000 ? 0 : 1, last: entry ? Date.parse(entry.assessed_at || entry.checked_at || 0) || 0 : 0 });
    }
  }
  due.sort((a, b) => a.cls - b.cls || a.recent - b.recent || (a.entry ? 1 : 0) - (b.entry ? 1 : 0) || ((a.qkey > heroCursor ? 0 : 1) - (b.qkey > heroCursor ? 0 : 1)) || a.last - b.last || (b.task.updated_ms || 0) - (a.task.updated_ms || 0));
  const byCpu = Number.isFinite(tick.limits.cpuBudgetMs) ? Math.floor(Math.max(0, tick.limits.cpuBudgetMs - tick.cpu - indexCommitCost(tick, KEYS.heroIndex)) / COST.heroItem) : Infinity;
  let limit = Math.max(0, Math.min(tick.limits.heroBatch, Math.floor(fetchesLeft(tick) / 4), byCpu, Math.floor(storageLeft(tick) / 12)));
  if (!limit && due.length && tick.limits.heroBatch > 0 && fetchesLeft(tick) >= 4 && storageLeft(tick) >= 12 && (!Number.isFinite(byCpu) || byCpu >= 1)) limit = 1;
  /* 2.6.0 — ROOT CAUSE of the hero backlog that never shrank in production.
     byCpu is what is left of the 5 ms estimate after the fixed cost of a run (parsing the work list and both indexes) and
     the commit. With production-sized indexes that remainder is negative on EVERY run, so the batch was always 0 and the
     old "at least one" rule also required byCpu >= 1. Reproduced locally: 40 of 40 free runs imported nothing.
     A hero turn is now the run's one heavy step: it always processes at least one product, more when the lane allows. */
  if (tick.heroLane && Number.isFinite(tick.limits.cpuBudgetMs) && due.length && tick.limits.heroBatch > 0 && fetchesLeft(tick) >= 5 && storageLeft(tick) >= 12) {
    const room = Math.floor((numEnv(env, "HERO_LANE_CPU_MS", 7.5, 4, 9.5) - tick.cpu - indexCommitCost(tick, KEYS.heroIndex)) / COST.heroItem);
    limit = Math.max(limit, Math.min(tick.limits.heroBatch, Math.floor(fetchesLeft(tick) / 5), Math.max(1, room)));
  }
  if (Number.isFinite(tick.limits.cpuBudgetMs) && tick.result.updated > 0) limit = Math.min(limit, 1);   // ClickUp changes come first
  const heroTurn = (tick.meta && tick.meta.heroTurn) || 0;
  if (limit > 0) tick.metaPatch.heroTurn = heroTurn + 1;
  tick.metaPatch.heroQueue = Object.assign({}, (tick.meta && tick.meta.heroQueue) || {}, cover, { backlog: due.length, missing: cover.runningMissing + cover.readyMissing + cover.pauseMissing, at: new Date(now).toISOString(), ranAt: new Date(now).toISOString() });
  // MY and SG pointing at the very same website: import once in this batch and share the stored file with the other market.
  const orderedDue = due.slice();
  /* One place of the batch is reserved, so no group can block another one:
     - small batches (Workers Free): every fourth hero turn serves READY / PAUSE / other built products;
     - images chosen by older rules from weak evidence share the turn with missing ones, because customers see them now;
     - otherwise the item that has waited longest. A second market never takes the place of a product without any image. */
  const place = limit - 1, more = limit >= 1 && orderedDue.length > limit;
  const swapIn = (index) => { if (index >= limit) orderedDue[place] = orderedDue[index]; return index >= limit; };
  /* 2.6.2: READY and PAUSE products were starved in production. They got one turn in four, and not even that while their link had
     not been verified yet (class 7.5 was outside the reserved range), which is the normal state of a website that was just
     built. Now: every second free turn belongs to a READY / PAUSE / other built product without an image, newest first,
     alternating with the one that has waited longest. RUNNING keeps the other turns. Larger batches reserve a quarter. */
  const builtMissing = (from, newest) => {
    let best = -1;
    for (let i = from; i < orderedDue.length; i += 1) {
      const x = orderedDue[i];
      if (!x.primary || x.st === "RUNNING") continue;
      if (best < 0) { best = i; continue; }
      const y = orderedDue[best], ready = (x.st === "READY" ? 0 : 1) - (y.st === "READY" ? 0 : 1);
      if (newest ? ready < 0 || (ready === 0 && (x.task.updated_ms || 0) > (y.task.updated_ms || 0)) : (x.last || x.task.updated_ms || 0) < (y.last || y.task.updated_ms || 0)) best = i;
    }
    return best;
  };
  const servesBuilt = more && limit < 3 && heroTurn % 2 === 1;
  if (more && limit >= 3) {
    const share = Math.max(1, Math.floor(limit / 4)), have = orderedDue.slice(0, limit).filter((x) => x.primary && x.st !== "RUNNING").length;
    for (let k = have; k < share; k += 1) { const i = builtMissing(limit, true); if (i < 0) break; const at = place - 1 - k; if (at < 0) break; const moved = orderedDue[at]; orderedDue[at] = orderedDue[i]; orderedDue[i] = moved; }
  }
  if (servesBuilt && swapIn(builtMissing(limit, heroTurn % 4 === 1))) { /* a READY / PAUSE product */ }
  else if (more && (limit >= 2 || heroTurn % 4 === 2) && swapIn(orderedDue.findIndex((x, i) => i >= limit && x.doubt))) { /* reassessing a doubtful image */ }
  else if (more && limit >= 3) {
    let oldest = -1;
    const waitedSince = (x) => x.last || x.task.updated_ms || 0;
    for (let i = limit; i < orderedDue.length; i += 1) {
      const x = orderedDue[i];
      if (x.cls > 7) continue;
      if (oldest < 0 || waitedSince(x) < waitedSince(orderedDue[oldest])) oldest = i;
    }
    swapIn(oldest);
  }
  const batch = [], dups = [], seenSite = new Map();
  for (const it of orderedDue.slice(0, limit)) { const sk = it.task.id + "|" + it.url; if (seenSite.has(sk)) dups.push({ item: it, of: seenSite.get(sk) }); else { seenSite.set(sk, it); batch.push(it); } }
  if (batch.length) tick.metaPatch.heroCursor = batch[batch.length - 1].qkey;
  tick.result.heroBacklog = due.length;
  tick.result.heroBacklogMissing = due.filter((d) => d.noImage).length;
  if (!batch.length) return;
  const changes = {}, parked = [];
  let replaced = 0, reused = 0;
  const mapCands = (list) => list.slice(0, 6).map((c) => ({ url: c.url, label: c.label, score: c.score, width: c.width, height: c.height, kind: c.kind }));
  const siteHero = new Map();
  for (const k of Object.keys(index.entries || {})) {
    const e = index.entries[k];
    if (e && e.state === "available" && e.key && e.website_url) { const wk = websiteKey(e.website_url); if (!siteHero.has(wk)) siteHero.set(wk, e); }
  }
  await runPool(batch, 2, async (item) => {
    if (Date.now() > tick.deadline - 5000) return;
    const key = `${item.task.id}::${item.market}`;
    const other = item.market === "MY" ? "SG" : "MY";
    const sameSite = item.entry && sameWebsite(item.entry.website_url, item.url);
    const prev = item.entry && sameSite && (item.entry.state === "available" || !item.entry.retry_requested) ? item.entry : null;
    let keepImage = prev && prev.state === "available" && prev.key ? prev : null;
    const manualOld = item.entry && item.entry.state === "available" && item.entry.key && heroIsManual(item.entry) ? item.entry : null;
    /* 2.6.8 §6 & 16.H: on repair or post-recovery revalidation, confirm the stored R2 image exists and is intact.
       An intact R2 object stays r2Broken = false so transient CDN errors (429/5xx) on manual retry never drop LKG! */
    let r2Broken = false;
    if ((item.repair || item.revalidating) && (keepImage || manualOld)) {
      const checkR2 = await verifyStoredHeroR2(bucket, keepImage || manualOld, true);
      if (!checkR2.ok) { r2Broken = true; keepImage = null; }
    } else if (item.repair && !(keepImage || manualOld)) {
      r2Broken = true;
    }
    const attempts = prev && prev.state !== "available" ? prev.attempts || 0 : 0;
    const carryOld = item.entry && !sameSite && item.entry.state === "available" && item.entry.key && !heroIsManual(item.entry) && heroCarryOk(item.entry, now) ? item.entry : null;
    const stamp = new Date().toISOString();
    const sharedSite = !manualOld && !keepImage && !r2Broken && !item.revalidating ? siteHero.get(websiteKey(item.url)) : null;
    if (sharedSite) {
      changes[key] = Object.assign({}, sharedSite, { website_url: item.url, checked_at: stamp, assessed_at: stamp, revalidate_due: false, shared_from: sharedSite.shared_from || "same-website", manual: false, suspect: false, attempts: 0, reason: null, next_attempt_at: null, retry_requested: false, method: sharedSite.method || "auto:same-website", previous_key: null });
      reused += 1;
      return;
    }
    try {
      const { page, candidates, choice } = await discoverHero(item.landing, env, tick);
      spend(tick, COST.heroItem);
      const conf = choice.decision === "auto" ? choice.confidence || 0 : 0;
      if (manualOld) {   // administrator choice: never replaced automatically; missing/corrupted R2 objects ARE repaired from source_url!
        if (r2Broken && manualOld.source_url && isApprovedImageUrl(manualOld.source_url, env)) {
          try {
            const restored = await storeHeroImage(env, bucket, item.task.id, item.market, manualOld.source_url, item.url, manualOld.method || "admin-repair", manualOld, true, page.baseUrl);
            restored.manual = true; restored.confidence = 1; restored.assessed_at = stamp; restored.suspect = false; restored.retry_requested = false; restored.revalidate_due = false;
            changes[key] = restored;
            return;
          } catch (err) {}
        }
        changes[key] = Object.assign({}, manualOld, { checked_at: stamp, assessed_at: stamp, website_url: item.url, revalidate_due: false, last_known_good: false, last_error: null, retry_requested: false, suspect: Boolean(item.entry.website_url && !sameWebsite(item.entry.website_url, item.url)) });
        return;
      }
      /* 2.6.8 §6: never blindly assume matching URLs mean unchanged content!
         Use conditional ETag/Last-Modified (304 Not Modified) when available, and SHA-256 hash comparison otherwise.
         Allow confident current heroes (conf >= HERO_REPLACE_MIN) to replace an older stored hero while keeping previous_key for rollback. */
      const canReplace = !keepImage || r2Broken || (conf >= HERO_REPLACE_MIN && (conf >= heroConfidence(keepImage) || item.revalidating && (!heroRendered(keepImage) || choice.rule === "builder-hero-slot") || heroOutdated(keepImage)));
      if (choice.decision === "auto" && conf >= HERO_STORE_MIN && canReplace) {
        const oe = changes[`${item.task.id}::${other}`] || index.entries[`${item.task.id}::${other}`];
        let stored = null;
        if (!item.revalidating && !r2Broken && !keepImage && oe && oe.state === "available" && oe.key && oe.source_url === choice.pick.url) {
          stored = Object.assign({}, oe, { website_url: item.url, landing_url: page.baseUrl, checked_at: stamp, last_verify_at: stamp, assessed_at: stamp, revalidate_due: false, shared_from: other, attempts: 0, reason: null, last_error: null, last_error_at: null, last_known_good: false, retry_after: null, next_attempt_at: null, suspect: false, manual: false, retry_requested: false, method: "auto:" + choice.rule, confidence: conf, previous_key: null });
          reused += 1;
        } else {
          // Multi-candidate failover: try same-creative alternatives first, then up to 3 next-ranked validated candidates.
          const stem = heroStem(choice.pick.url);
          const sameStem = candidates.filter((c) => c.url !== choice.pick.url && heroStem(c.url) === stem && !c.decor).slice(0, 2);
          const rankedNext = candidates.filter((c) => c.url !== choice.pick.url && heroStem(c.url) !== stem && c.kind !== "og" && !c.decor && !c.problem).slice(0, 3);
          const toTry = [choice.pick].concat(sameStem, rankedNext).slice(0, 4);
          const errs = [];
          let firstErrObj = null;
          for (const cand of toTry) {
            const mirror = !cand.mirrored && mirrorOnPageHost(cand.url, item.url);
            if (errs.length && fetchesLeft(tick) < 4) break;
            try {
              const urlChangedOnPage = Boolean(keepImage && keepImage.source_url && cand.url !== keepImage.source_url);
              stored = await storeHeroImage(env, bucket, item.task.id, item.market, cand.url, item.url, "auto:" + (cand === choice.pick || cand.of === choice.pick ? choice.rule : (heroStem(cand.url) === stem ? "same-creative" : "fallback-candidate")), keepImage, r2Broken, page.baseUrl, { forceDownload: urlChangedOnPage });
              break;
            } catch (e2) {
              if (!firstErrObj && e2 instanceof WorkerError) firstErrObj = e2;
              const code = e2 instanceof WorkerError ? e2.code : "IMPORT_FAILED";
              errs.push(code);
              if (code === "REDIRECT_NOT_ALLOWED" || /^R2_/.test(code)) break;
              if (mirror && /^(DNS_FAILED|TLS_FAILED|UNREACHABLE|TIMEOUT|ORIGIN_)/.test(code)) toTry.splice(toTry.indexOf(cand) + 1, 0, { url: mirror, mirrored: true, of: cand });
            }
          }
          if (!stored) {
            const errOut = new WorkerError((firstErrObj && firstErrObj.status) || 502, errs[0] || "IMPORT_FAILED", "Hero image download failed.");
            if (firstErrObj && firstErrObj.retryAfterMs) errOut.retryAfterMs = firstErrObj.retryAfterMs;
            throw errOut;
          }
          stored.confidence = Math.max(conf, keepImage && stored.key === keepImage.key ? heroConfidence(keepImage) : 0);
          stored.assessed_at = stamp; stored.suspect = false; stored.manual = false; stored.retry_requested = false; stored.revalidate_due = false;
          if (keepImage && stored.key === keepImage.key) reused += 1;
        }
        stored.landing_url = page.baseUrl; stored.markup_source = page.source; stored.slot = choice.pick.slot || null;
        const lkg = keepImage || carryOld;
        if (lkg && lkg.key && lkg.key !== stored.key) { stored.previous_key = lkg.key; replaced += 1; }
        changes[key] = stored;
        return;
      }
      if (keepImage) {
        const stillOnPage = Boolean(keepImage.source_url) && candidates.some((c) => c.url === keepImage.source_url);
        const different = choice.decision === "auto" && choice.pick.url !== keepImage.source_url;
        const onPage = candidates.find((c) => c.url === keepImage.source_url);
        const suspect = !heroRendered(keepImage) && (!stillOnPage || Boolean(onPage && (onPage.decor || onPage.problem)) || heroConfidence(keepImage) < HERO_STORE_MIN || (different && heroConfidence(keepImage) < HERO_REPLACE_MIN));
        changes[key] = Object.assign({}, keepImage, { checked_at: stamp, last_verify_at: stamp, assessed_at: stamp, website_url: item.url, revalidate_due: false, last_known_good: suspect, suspect, retry_requested: false, candidates: suspect ? mapCands(choice.candidates || candidates) : null });
        return;
      }
      const nextAttempts = attempts + 1;
      if (carryOld) {
        changes[key] = Object.assign({}, carryOld, { checked_at: stamp, assessed_at: stamp, revalidate_due: false, last_known_good: true, last_error: choice.decision === "none" ? "NO_CANDIDATES" : "LOW_CONFIDENCE", last_error_at: stamp, retry_requested: false, attempts: (carryOld.attempts || 0) + 1, next_attempt_at: new Date(Date.now() + HERO_RETRY_MS[Math.min(carryOld.attempts || 0, HERO_RETRY_MS.length - 1)]).toISOString() });
        return;
      }
      const reason = choice.decision === "none" ? (page.empty ? (looksClientRendered(page.html || "") ? "CLIENT_RENDERED" : "PAGE_DATA_EMPTY") : "NO_CANDIDATES") : choice.decision === "auto" ? "LOW_CONFIDENCE" : "AMBIGUOUS";
      const exhausted = nextAttempts >= 2;
      const needsBrowser = /CLIENT_RENDERED|LOW_CONFIDENCE|AMBIGUOUS/.test(String(reason));
      changes[key] = {
        state: exhausted ? (reason === "AMBIGUOUS" || reason === "LOW_CONFIDENCE" ? "review" : "unavailable") : "pending", reason, attempts: nextAttempts, browser_required: needsBrowser, revalidate_due: false, logic: HERO_LOGIC, website_url: item.url, landing_url: page.baseUrl, markup_source: page.source, excluded: candidates.excluded || 0,
        candidates: mapCands(choice.candidates || candidates),
        checked_at: stamp, next_attempt_at: exhausted ? (reason === "AMBIGUOUS" || reason === "LOW_CONFIDENCE" ? null : new Date(Date.now() + progressiveRetryMs(nextAttempts, key)).toISOString()) : new Date(Date.now() + HERO_RETRY_MS[Math.min(attempts, HERO_RETRY_MS.length - 1)]).toISOString()
      };
    } catch (err) {
      const code = err instanceof WorkerError ? err.code : "IMPORT_FAILED";
      const retryAfterMs = err && typeof err.retryAfterMs === "number" ? err.retryAfterMs : 0;
      if (!keepImage && !manualOld && carryOld) {
        const cAttempts = (carryOld.attempts || 0) + 1;
        const cBackoff = Math.max(progressiveRetryMs(cAttempts, key), retryAfterMs);
        changes[key] = Object.assign({}, carryOld, { checked_at: stamp, assessed_at: stamp, revalidate_due: false, last_known_good: true, last_error: code, last_error_at: stamp, retry_requested: false, attempts: cAttempts, next_attempt_at: new Date(Date.now() + cBackoff).toISOString() });
        return;
      }
      if (/^(DOMAIN_EXPIRED_PAGE|MAINTENANCE_PAGE|SOFT_404_PAGE|ORIGIN_ERROR_PAGE)$/.test(code)) parked.push({ item, code });
      /* 2.6.8 §2: NEVER delete or drop a valid stored hero because of website downtime, maintenance, DNS/TLS/HTTP errors or extraction failures. */
      const preserved = (prev && prev.state === "available" && prev.key && !r2Broken) ? prev : manualOld;
      if (preserved) {
        changes[key] = Object.assign({}, preserved, { checked_at: stamp, assessed_at: stamp, revalidate_due: false, last_known_good: true, last_error: code, last_error_at: stamp, retry_requested: false });
        return;
      }
      const nextAttempts = attempts + 1;
      const exhausted = nextAttempts >= 3;
      const backoffMs = Math.max(progressiveRetryMs(nextAttempts, key), retryAfterMs);
      const needsBrowser = code === "CLIENT_RENDERED_NO_DATA" || code === "CLIENT_RENDERED";
      changes[key] = {
        state: exhausted ? "unavailable" : "pending", reason: code, last_error: code, last_error_at: stamp,
        retry_after: retryAfterMs ? new Date(Date.now() + retryAfterMs).toISOString() : null,
        attempts: nextAttempts, browser_required: needsBrowser, revalidate_due: false, logic: HERO_LOGIC, website_url: item.url,
        checked_at: stamp, next_attempt_at: needsBrowser ? null : new Date(Date.now() + backoffMs).toISOString()
      };
    }
  });
  for (const d of dups) {
    const src = changes[`${d.of.task.id}::${d.of.market}`];
    if (!src || src.state !== "available" || !src.key || (d.item.entry && heroIsManual(d.item.entry))) continue;
    changes[`${d.item.task.id}::${d.item.market}`] = Object.assign({}, src, { website_url: d.item.url, shared_from: d.of.market, previous_key: null, candidates: null });
    reused += 1;
  }
  tick.result.heroes = Object.keys(changes).length;
  tick.result.heroJobsOk = Object.values(changes).filter((c) => c && c.state === "available").length;
  tick.result.heroJobsFailed = Object.values(changes).filter((c) => c && c.state !== "available").length;
  if (replaced) tick.result.heroReplaced = replaced;
  if (reused) tick.result.heroReused = reused;
  for (const k of Object.keys(changes)) {
    const c = changes[k], before = index.entries[k];
    if (c && (c.state === "review" || c.state === "unavailable") && (!before || before.state !== c.state)) note(tick, { kind: "hero_attention", task_id: k.split("::")[0], market: k.split("::")[1], state: c.state, reason: c.reason || null });
  }
  const repaired = batch.filter((b) => b.repair && changes[`${b.task.id}::${b.market}`]).map((b) => `${b.task.id}::${b.market}`);
  repaired.forEach((k) => priorityWrites.delete("repair|" + k));      // if the object disappears again, the next report is queued at once
  if (repaired.length) await updateJson(bucket, KEYS.priority, () => ({ items: [], repair: [] }), (doc) => { doc.repair = (doc.repair || []).filter((x) => repaired.indexOf(x.key) < 0); return true; });
  if (Object.keys(changes).length) spend(tick, indexCommitCost(tick, KEYS.heroIndex));
  for (const k of Object.keys(changes)) {
    const c = changes[k];
    if (c && c.candidates && c.candidates.length) await writeJson(bucket, `state/hero-review/${k.replace("::", "-")}.json`, { candidates: c.candidates, checked_at: c.checked_at || null });
    if (c) delete c.candidates;
  }
  for (const ck of Object.keys(changes)) if (changes[ck] && typeof changes[ck] === "object") changes[ck].logic = HERO_LOGIC;
  // Commit each automatic result against the entry it was computed from (see heroStaleWrite above).
  const guards = {};
  for (const b of batch) guards[b.task.id + "::" + b.market] = b.entry || null;
  for (const d of dups) guards[d.item.task.id + "::" + d.item.market] = d.item.entry || null;
  let stale = 0;
  const committed = await commitIndex(bucket, KEYS.heroIndex, changes, env, index, guards, () => { stale += 1; });
  if (parked.length) {
    const at = new Date().toISOString(), found = {};
    for (const p of parked) {
      const it = p.item || p, reasonCode = p.code || "DOMAIN_EXPIRED_PAGE";
      const isExpired = INVALID_DESTINATION.test(reasonCode);
      const prevV = vIndex && vIndex.entries ? vIndex.entries[it.qkey] : null;
      const nextAtt = (prevV && sameWebsite(prevV.original_url, it.url) ? (prevV.attempts || 0) : 0) + 1;
      const delay = progressiveRetryMs(nextAtt, it.qkey, failedRecheckMs(env));
      found[it.qkey] = {
        logic: VERIFY_LOGIC, original_url: it.url, status: isExpired || nextAtt >= 6 ? "failed" : "retry",
        verified_url: null, http_status: 200, reason: reasonCode, checked_at: at,
        last_verified_at: prevV && sameWebsite(prevV.original_url, it.url) ? prevV.last_verified_at || null : null,
        last_failed_at: at, recovered_at: null, attempts: nextAtt,
        next_attempt_at: new Date(Date.now() + delay).toISOString(), embed: null, embed_reason: null
      };
    }
    const v = await commitIndex(bucket, KEYS.verifyIndex, found, env, vIndex);
    if (v) tick.vIndex = v;
  }
  if (stale) tick.result.heroStaleDiscarded = stale;
  if (committed) tick.hIndex = committed;
  tick.metaPatch.heroQueue = Object.assign({}, tick.metaPatch.heroQueue || {}, { ranAt: new Date().toISOString() }, tick.result.heroJobsOk ? { lastOkAt: new Date().toISOString() } : {});
  await renewLock(bucket, tick.lock);
}

/* ---------------- role-filtered list views ---------------- */
/* 2.6.7: format 3 adds priority, home list and the unknown-assignee marker. Stored views of an older format are rebuilt once. */
const VIEW_FORMAT = 3;
function listItem(task, vIndex, hIndex, env) {
  const item = listItemBase(task, vIndex, hIndex, env);
  item.priority = normalizePriority(task.priority);
  item.home_list = task.home_list || null;
  if (task.website_assignees_unknown) item.website_assignees_unknown = true;
  return item;
}
function listItemBase(task, vIndex, hIndex, env) {
  return {
    id: task.id, name: task.name, status: task.status, status_color: task.status_color, status_type: task.status_type,
    marketers: (task.marketers || []).map((m) => ({ key: m.key, name: m.name, id: m.id, confirmed: m.confirmed !== false })),
    unmapped_assignees: task.unmapped_assignees || [],
    website_assignees: (task.website_assignees || []).map((u) => ({ id: u.id, username: u.username, name: u.name })),
    sku: task.sku, niche: task.niche, state_status: task.state_status, total_variants: task.total_variants,
    html_order_form: task.html_order_form, pixel_order_form: task.pixel_order_form,
    date_created: task.date_created, date_updated: task.date_updated, due_date: task.due_date || null, clickup_url: task.clickup_url,
    markets: vIndex ? { MY: marketView(task, "MY", vIndex, hIndex, env), SG: marketView(task, "SG", vIndex, hIndex, env) } : { MY: marketData(task, "MY"), SG: marketData(task, "SG") }
  };
}
function marketData(task, market) {
  const url = marketUrl(task, market);
  const info = url ? urlInfo(url) : null;
  const invalid = task[(market === "SG" ? "sg" : "my") + "_link_invalid"] || null;
  const out = { url: url || null, domain: info ? info.host : "", reg: info ? info.registered : null, protocol: info ? info.protocol : null };
  if (invalid) out.invalid = invalid;
  return out;
}
/* Stored role views hold ClickUp data only. Current HTTPS-verification and hero states are merged in when a view is
   served (cached per data and state version), so queue progress never forces the views to be rebuilt. */
function applyStates(viewText, vIndex, hIndex, env, version, aliases) {
  const view = JSON.parse(viewText);
  (view.tasks || []).forEach((item) => {
    const M = (item.markets && item.markets.MY) || {}, S = (item.markets && item.markets.SG) || {};
    const task = { id: item.id, status: item.status, my_link: M.url || null, sg_link: S.url || null, my_link_invalid: M.invalid || null, sg_link_invalid: S.invalid || null };
    item.markets = { MY: marketView(task, "MY", vIndex, hIndex, env), SG: marketView(task, "SG", vIndex, hIndex, env) };
  });
  view.version = version;
  if (aliases && typeof aliases === "object") view.teamAliases = aliases;
  return JSON.stringify(view);
}
function stateVersionOf(meta) { return (meta && meta.stateVersion) || "0"; }
function changeVisible(change, user) {
  if (user.role === "admin") return true;
  if (user.role === "marketer") return (change._m || []).indexOf(user.marketerKey) >= 0;
  if (user.role === "website_team") return change._open || (change._w || []).indexOf(String(user.teamMemberKey).toLowerCase()) >= 0;
  return false;
}
function buildView(key, user, data, vIndex, hIndex, env, version) {
  const tasks = data.tasks.filter((t) => canReadTask(user, t)).map((t) => listItem(t, null, null, env));
  const changes = (data.changes || []).filter((c) => changeVisible(c, user)).slice(0, 40).map((c) => ({ at: c.at, id: c.id, name: c.name, kind: c.kind, from: c.from, to: c.to }));
  return { count: tasks.length, text: JSON.stringify({ schema: 2, view: key, version, generatedAt: new Date().toISOString(), statuses: data.statuses || [], tasks, changes }) };
}
function buildViewText(key, user, data, vIndex, hIndex, env, version) { return buildView(key, user, data, vIndex, hIndex, env, version).text; }
const VIEWS_MAX_LAG_MS = 10 * 60000;
/* One line of snapshot/views/items.ndjson: [confirmed marketer keys, website-assignee values, updated ms, id] TAB item */
function itemLine(t, text) {
  return JSON.stringify([(t.marketers || []).filter((x) => x.confirmed !== false).map((x) => x.key), (t.website_assignees || []).map((a) => [a.id, a.username, a.name].filter(Boolean).map((v) => String(v).toLowerCase())), t.updated_ms || 0, t.id]) + "\t" + text;
}
function itemFilter(f) { return { id: f[3], updated_ms: f[2] || 0, marketers: f[0].map((k) => ({ key: k, confirmed: true })), website_assignees: f[1].map((vals) => ({ id: vals[0], username: vals[1], name: vals[2] })) }; }
/* Routine ClickUp edits: patch the stored item lines with the journal's changed tasks instead of re-parsing the dataset.
   Returns null when a full rebuild is needed (no line file, or the dataset was rewritten since it was made). */
async function patchedItems(tick, meta, env) {
  if (!meta.deltaCount || !meta.baseVersion) return null;
  const obj = await tick.bucket.get("snapshot/views/items.ndjson");
  if (!obj) return null;
  const text = await obj.text();
  const nl = text.indexOf("\n");
  let head = null;
  try { head = JSON.parse(text.slice(0, nl)); } catch (err) { return null; }
  if (!head || head.base !== meta.baseVersion || head.format !== VIEW_FORMAT) return null;
  const d = await readJson(tick.bucket, KEYS.delta);
  if (!d.data || d.data.base !== meta.baseVersion) return null;
  const byId = new Map();
  for (const line of text.slice(nl + 1).split("\n")) {
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    const f = itemFilter(JSON.parse(line.slice(0, tab)));
    byId.set(f.id, [f, line.slice(tab + 1)]);
  }
  for (const id in d.data.tasks) { const t = d.data.tasks[id]; byId.set(id, [t, JSON.stringify(listItem(t, null, null, env))]); }
  const items = [...byId.values()].sort((a, b) => (b[0].updated_ms || 0) - (a[0].updated_ms || 0));
  spend(tick, (text.length / 1024) * 0.0012 + items.length * 0.0009 + d.kb * COST.parsePerKB + Object.keys(d.data.tasks).length * COST.viewPerTask);
  return { items, statuses: head.statuses || [] };
}
/* Each role view records the version it was built at (meta.viewVersions). Clients compare against their own view's
   version, so a view that is rebuilt in a later run never makes other employees refetch. reason "data" rebuilds only
   views whose ClickUp data is out of date (shown first); reason "state" also applies HTTPS/hero state changes. */
async function viewsPhase(tick, opts) {
  opts = opts || {};
  const bucket = tick.bucket, env = tick.env;
  const meta = Object.assign({}, tick.meta || {}, tick.metaPatch);
  if (!meta.dataVersion) return;
  const users = viewUsers(env);
  // Plain comparison: localeCompare loads ICU collation data on first use (several ms of CPU per isolate).
  const viewKeys = [...users.keys()].sort((a, b) => (a === "admin" ? -1 : b === "admin" ? 1 : a < b ? -1 : a > b ? 1 : 0));
  const target = await sha([meta.dataVersion, viewKeys.slice().sort().join(","), VERSION, "data-view-" + VIEW_FORMAT].join("|"));
  const built = Object.assign({}, meta.viewVersions || {});
  const builtData = Object.assign({}, meta.viewDataVersions || {});
  const sizes = Object.assign({}, meta.viewSizes || {});
  let dirty = viewKeys.filter((k) => opts.force || built[k] !== target);
  const formats = Object.assign({}, meta.viewFormats || {});
  if (opts.reason === "data") dirty = dirty.filter((k) => opts.force || builtData[k] !== meta.dataVersion || formats[k] !== VIEW_FORMAT);
  let rebuilt = 0;
  const taskCount = meta.taskCount || 900;
  const viewWriteCost = 0.25 + taskCount * 0.0007;
  let items = null, changeLog = null;
  const writeView = async (k) => {
    const user = users.get(k);
    const parts = [];
    for (const [t, text] of items) if (canReadTask(user, t)) parts.push(text);
    const changes = (changeLog || []).filter((c) => changeVisible(c, user)).slice(0, 40).map((c) => ({ at: c.at, id: c.id, name: c.name, kind: c.kind, from: c.from, to: c.to }));
    const text = `{"schema":2,"view":${JSON.stringify(k)},"version":${JSON.stringify(target)},"generatedAt":${JSON.stringify(new Date().toISOString())},"statuses":${statusesText},"tasks":[${parts.join(",")}],"changes":${JSON.stringify(changes)}}`;
    spend(tick, viewWriteCost);   // filtering every item for this role + joining (measured ~0.6 ms for 881 tasks)
    await bucket.put(`snapshot/views/${k}.json`, text, { httpMetadata: JSON_META });
    built[k] = target; builtData[k] = meta.dataVersion; formats[k] = VIEW_FORMAT; sizes[k] = parts.length;
    rebuilt += 1;
  };
  let statusesText = "[]";
  // (1) The admin view is built from the dataset: every list item is built and serialized once.
  if (dirty.indexOf("admin") >= 0 && Number.isFinite(tick.limits.cpuBudgetMs) && tick.data === undefined && allowHeavy(tick, taskCount * 0.003)) {
    const patched = await patchedItems(tick, meta, env);
    if (patched) {
      tick.heavyDone = true;
      items = patched.items;
      statusesText = JSON.stringify(patched.statuses);
      const log = await readJson(bucket, KEYS.changes);
      changeLog = (log.data && log.data.changes) || [];
      await writeView("admin");
      await bucket.put("snapshot/views/items.ndjson", JSON.stringify({ version: target, format: VIEW_FORMAT, base: meta.baseVersion, statuses: patched.statuses }) + "\n" + items.map(([t, text]) => itemLine(t, text)).join("\n"), { httpMetadata: { contentType: "application/x-ndjson; charset=utf-8" } });
      tick.result.viewsPatched = true;
    }
  }
  if (!items && (dirty.indexOf("admin") >= 0 || (dirty.length && !Number.isFinite(tick.limits.cpuBudgetMs)))) {
    const est = (tick.data === undefined ? taskCount * 0.75 * COST.parsePerKB : 0) + taskCount * COST.viewPerTask + 0.5;
    if (allowHeavy(tick, est) && storageLeft(tick) >= dirty.length + 5) {
      const data = await loadData(tick);
      if (!data || !Array.isArray(data.tasks)) return;
      tick.heavyDone = true;
      items = data.tasks.map((t) => [t, JSON.stringify(listItem(t, null, null, env))]);
      changeLog = data.changes || [];
      statusesText = JSON.stringify(data.statuses || []);
      spend(tick, taskCount * COST.viewPerTask);
      if (dirty.indexOf("admin") >= 0) await writeView("admin");
      // Line file for the other role views: one line per task = tiny role filter, a tab, the serialized list item.
      // Building role views from it needs no JSON parse of the items (string split and join only).
      if (Number.isFinite(tick.limits.cpuBudgetMs)) {
        const lines = items.map(([t, text]) => itemLine(t, text));
        await bucket.put("snapshot/views/items.ndjson", JSON.stringify({ version: target, format: VIEW_FORMAT, base: meta.baseVersion || null, statuses: data.statuses || [] }) + "\n" + lines.join("\n"), { httpMetadata: { contentType: "application/x-ndjson; charset=utf-8" } });
      }
    }
  }
  // (2) Other role views are filtered from the admin view's items (no dataset parse); on the free profile this is
  //     normally the following run.
  const others = dirty.filter((k) => k !== "admin" && built[k] !== target);
  if (others.length && built.admin === target) {
    if (!items) {
      const est = taskCount * 0.75 * 0.0012 + taskCount * 0.0008 + viewWriteCost;
      if (allowHeavy(tick, est) && storageLeft(tick) >= others.length + 5) {
        tick.heavyDone = true;
        const obj = await bucket.get("snapshot/views/items.ndjson");
        const log = await readJson(bucket, KEYS.changes);
        spend(tick, log.kb * COST.parsePerKB);
        const text = obj ? await obj.text() : "";
        const nl = text.indexOf("\n");
        let head = null;
        try { head = nl > 0 ? JSON.parse(text.slice(0, nl)) : null; } catch (err) { head = null; }
        if (head && head.version === target) {
          items = [];
          for (const line of text.slice(nl + 1).split("\n")) {
            const tab = line.indexOf("\t");
            if (tab < 0) continue;
            items.push([itemFilter(JSON.parse(line.slice(0, tab))), line.slice(tab + 1)]);
          }
          statusesText = JSON.stringify(head.statuses || []);
          changeLog = (log.data && log.data.changes) || [];
          spend(tick, (text.length / 1024) * 0.0012 + taskCount * 0.0008);
        }
      }
    }
    // On the free profile, role views continue in later runs once the budget is used (the admin view's run stops here).
    let first = rebuilt === 0;
    if (items) for (const k of others) { if (!first && !canSpend(tick, viewWriteCost)) break; first = false; await writeView(k); }
  }
  const pending = viewKeys.filter((k) => built[k] !== target);
  Object.keys(built).forEach((k) => { if (viewKeys.indexOf(k) < 0) { delete built[k]; delete builtData[k]; delete sizes[k]; delete formats[k]; } });
  Object.assign(tick.metaPatch, { viewVersions: built, viewFormats: formats, viewDataVersions: builtData, viewSizes: sizes, viewKeys, viewsBuilt: !pending.length, viewsPending: pending.length });
  if (meta.version !== target) tick.metaPatch.version = target;
  tick.metaPatch.viewsStaleSince = pending.length ? (meta.viewsStaleSince || new Date().toISOString()) : null;
  if (rebuilt) { tick.metaPatch.versionChangedAt = new Date().toISOString(); tick.result.viewsRebuilt = (tick.result.viewsRebuilt || 0) + rebuilt; memoClear("view:"); }
}
function dataViewVersionFor(meta, key) { return meta ? ((meta.viewVersions && meta.viewVersions[key]) || meta.version || null) : null; }
/* What a client sees as its version: its data view plus the HTTPS/hero state version. */
function viewVersionFor(meta, key) { const v = dataViewVersionFor(meta, key); return v ? v + "~" + stateVersionOf(meta).replace(/[^A-Za-z0-9.]/g, "") + ".d" + domainState.version.replace(/[^A-Za-z0-9]/g, "") : null; }

/* ---------------- tick orchestration ---------------- */
/* A scheduled run must never be lost: if another tick (request fallback, admin action) is already running in this
   isolate, wait for it and then run the cron's own tick; if another isolate holds the R2 lease, wait for the lease to
   clear (waiting uses no CPU time) and try again. */
async function waitForLease(bucket, maxMs) {
  const until = Date.now() + maxMs;
  const realStart = performanceNow();
  while (performanceNow() - realStart < maxMs && Date.now() < until + maxMs) {
    const lock = (await readJson(bucket, KEYS.lock)).data;
    if (!lock || !lock.expiresAt || lock.expiresAt <= Date.now()) return true;
    await sleep(1500);
  }
  return false;
}
function performanceNow() { return (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now(); }
async function runScheduledTick(env, opts) {
  let last = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (activeTick) { try { await activeTick; } catch (err) {} continue; }
    last = await runTick(env, opts);
    if (!last || last.skipped !== "LOCKED") return last;
    const bucket = assetBucket(env);
    if (!bucket || !(await waitForLease(bucket, numEnv(env, "CRON_LOCK_WAIT_MS", 45000, 0, 120000)))) break;
  }
  return last || { skipped: "BUSY" };
}
/* 2.6.0 — queue turns on Workers Free. One run cannot afford two queues at production size, so each run serves one:
   - "publish": the public catalogue has waited more than 20 minutes for budget (never two runs in a row; normally a
                verification run has room to publish as well);
   - "hero":    two of three runs while products lack a genuine image and no website waits for its HTTPS check, one of
                three while websites are waiting, every second run otherwise; always for an administrator's hero action;
   - "verify":  the remaining runs. ClickUp synchronization still runs first in every scheduled run. */
const HERO_STARVED_MS = 15 * 60000, PUBLISH_OVERDUE_MS = 20 * 60000;
function queuePlan(tick, opts) {
  const meta = tick.meta || {}, now = Date.now(), hq = meta.heroQueue || null, last = meta.lastTick || {};
  if (tick.limits.mode !== "free") return "verify";
  if (tick.heroForced || /^admin-hero/.test(String(opts.source || ""))) return "hero";
  const lastPublic = Date.parse(meta.publicUpdatedAt || 0) || 0;
  if (publicEnabled(tick.env) && meta.publicDeferred && meta.lastPlan !== "publish" && !tick.heavyDone && now - lastPublic > PUBLISH_OVERDUE_MS) return "publish";
  // A stored image that is missing in R2, or one somebody asked for, is repaired in the next run (two of three runs at most).
  if (tick.repairKeys && tick.repairKeys.size && !tick.heavyDone && (meta.lastPlan !== "hero" || (meta.queueTurn || 0) % 3 !== 0)) return "hero";
  const hasWork = hq ? hq.backlog > 0 || now - (Date.parse(hq.at || 0) || 0) > 30 * 60000 : (last.heroBacklog === undefined || last.heroBacklog === null || last.heroBacklog > 0);
  if (!hasWork || tick.heavyDone) return "verify";
  const turn = meta.queueTurn || 0;
  // 2.6.2: while products show no image, heroes get two of five runs even if links still wait for their check (was one in three).
  if (meta.verifyQueue && meta.verifyQueue.left > 0) return (hq && hq.missing > 0 ? turn % 5 === 1 || turn % 5 === 3 : turn % 3 === 2) ? "hero" : "verify";
  return (hq && hq.missing > 0 ? turn % 3 !== 0 : turn % 2 === 1) ? "hero" : "verify";
}
/* During office hours almost every run rebuilds views, which used to leave no room for any queue. When heroes have waited
   15 minutes the rebuild moves to the next run (role views may lag by at most one run; ClickUp data is already saved). */
function heroStarved(tick, opts) {
  const meta = tick.meta || {}, hq = meta.heroQueue;
  if (tick.limits.mode !== "free" || opts.syncOnly || opts.queuesOnly || opts.rebuildViews || tick.heavyDone || !hq || !(hq.missing > 0) || !(hq.backlog > 0) || !hq.ranAt) return false;
  if (meta.viewsStaleSince && Date.now() - Date.parse(meta.viewsStaleSince) > 4 * 60000) return false;
  return Date.now() - Date.parse(hq.ranAt) > HERO_STARVED_MS;
}
function runTick(env, opts) {
  opts = opts || {};
  if (activeTick) return activeTick;
  activeTick = (async () => {
    const raw = assetBucket(env);
    if (!raw) return { skipped: "R2_NOT_CONFIGURED" };
    const started = Date.now();
    tickStats = { clickup: 0, external: 0, storage: 0 };
    const bucket = countingBucket(raw);
    const limits = planLimits(env, opts.source);
    let lock = null;
    try {
      lock = await acquireLock(bucket, `${opts.source || "tick"}-${started.toString(36)}`);
      if (!lock) return { skipped: "LOCKED" };
      const tick = { env, bucket, lock, limits, cpu: 0, deadline: started + (opts.budgetMs || numEnv(env, "TICK_BUDGET_MS", 25000, 5000, 600000)), metaPatch: {}, result: { source: opts.source || "tick", plan: limits.mode } };
      spend(tick, COST.base);
      tick.meta = (await readMeta(bucket)) || { schema: 2 };
      await loadDomainConfig(env, true);
      // 1. ClickUp synchronization always comes first.
      if (!opts.queuesOnly) {
        try { await syncPhase(tick, opts); }
        catch (err) {
          const failures = (tick.meta.consecutiveFailures || 0) + 1;
          tick.metaPatch.consecutiveFailures = failures;
          tick.metaPatch.lastError = { code: err instanceof WorkerError ? err.code : "SYNC_FAILED", message: err instanceof WorkerError ? err.message : "Synchronization failed.", at: new Date().toISOString() };
          tick.metaPatch.nextRetryAt = new Date(Date.now() + Math.min(60, 2.5 * Math.pow(2, failures - 1)) * 60000 - 15000).toISOString();
          if (tick.freshAt) tick.metaPatch.syncedAt = tick.freshAt;  // incremental data is current; only the reconciliation failed
          tick.result.error = tick.metaPatch.lastError.code;
        }
      }
      // 2. Show ClickUp changes: rebuild role views whose data is out of date (views hold ClickUp data only).
      if (heroStarved(tick, opts)) { tick.heroForced = true; tick.result.viewsDeferred = true; }
      else await viewsPhase(tick, { reason: "data", force: opts.rebuildViews });
      const merged = Object.assign({}, tick.meta, tick.metaPatch);
      // 2b. Domain registry (only when the data or the administrator's decisions changed; small and bounded).
      try { await domainsPhase(tick); } catch (err) { tick.result.domainsError = err instanceof WorkerError ? err.code : String(err && err.message || err); }
      // 3. Background queues: HTTPS verification, then hero images.
      if (limits.mode === "free" && !opts.syncOnly) await loadPriorityKeys(tick);
      const plan = queuePlan(tick, opts);     // see queuePlan: one queue per free run
      tick.metaPatch.lastPlan = plan; tick.result.plan_turn = plan;
      if (!opts.syncOnly && merged.dataVersion && plan !== "publish" && canSpend(tick, 1.0)) {
        // On the free profile the two queues take turns going first, so neither starves the other.
        // Verification feeds hero import and publication: while RUNNING links still wait for a check, hero imports go
        // first only on every third free run (otherwise every other run) and get no reserve on verification-first runs.
        const lastRun = (tick.meta && tick.meta.lastTick) || {};
        const turn = tick.meta.queueTurn || 0;
        const heroHasWork = plan === "hero" || lastRun.heroBacklog === undefined || lastRun.heroBacklog === null || lastRun.heroBacklog > 0;
        // 2.5.0: hero import goes first every other free run AND gets a reserved slice after verification on every run,
        // so HTTPS verification can never starve image recovery.
        const heroFirst = plan === "hero";
        tick.heroLane = heroFirst;
        tick.metaPatch.queueTurn = turn + 1;
        // Free: heroes have their own turns, so a verification turn keeps no reserve for them and uses its full budget.
        tick.heroWanted = limits.mode === "free" ? false : heroHasWork;
        if (heroFirst) { tick.heroRan = true; try { await heroPhase(tick); } catch (err) { tick.result.heroError = err instanceof WorkerError ? err.code : String(err && err.message || err); } }
        if (!heroFirst || canSpend(tick, 1.0)) try { await verificationPhase(tick); } catch (err) { tick.result.verifyError = err instanceof WorkerError ? err.code : String(err && err.message || err); }
        if ((!heroFirst || tick.recoveredWebsites > 0) && (canSpend(tick, COST.heroItem) || (tick.recoveredWebsites > 0 && fetchesLeft(tick) >= 5 && storageLeft(tick) >= 12))) {
          tick.heroRan = true;
          try { await heroPhase(tick); } catch (err) { tick.result.heroError = err instanceof WorkerError ? err.code : String(err && err.message || err); }
        }
      }
      // A run that served only one queue still reports the other queue's last known backlog.
      if (tick.result.verifyBacklog === undefined && tick.meta.verifyQueue) { tick.result.verifyBacklog = tick.meta.verifyQueue.left || 0; tick.result.verifyBacklogRunning = tick.meta.verifyQueue.running; tick.result.verifyStop = tick.result.verifyStop || (tick.result.plan_turn === "verify" ? "cpu-budget" : tick.result.plan_turn + "-turn"); }
      if (tick.result.heroBacklog === undefined && tick.meta.heroQueue) tick.result.heroBacklog = tick.meta.heroQueue.backlog;
      /* 2.6.7: reconcile the automated recovery states, bounded retries, leases and the optional remote
         browser service wake-up. No outbound fetch and no browser work when the service is unconfigured. */
      if (!opts.syncOnly && (tick.hIndex || canSpend(tick, 1.5))) {
        try { await autoHero.phase(tick); } catch (err) { tick.result.autoHeroError = String(err && err.code || err && err.message || err).slice(0, 80); }
      }
      // 4. Views not finished in step 2 (budget) continue with whatever budget is left.
      await viewsPhase(tick, { reason: "data" });
      // HTTPS/hero states are merged when views are served; publish their version so open tabs pick changes up.
      if (tick.vIndex && tick.hIndex) tick.metaPatch.stateVersion = tick.vIndex.version + "." + tick.hIndex.version;
      else if (tick.vIndex || tick.hIndex) {
        const prev = String((tick.meta && tick.meta.stateVersion) || "0.0").split(".");
        tick.metaPatch.stateVersion = (tick.vIndex ? tick.vIndex.version : prev[0]) + "." + (tick.hIndex ? tick.hIndex.version : (prev[1] || "0"));
      }
      try { await flushNotifications(tick); } catch (err) {}
      try { await recordThroughput(tick); } catch (err) {}
      // Public customer feed (automatic RUNNING policy, explicit opt-in). Publish hero progress promptly.
      try {
        const pubMeta = Object.assign({}, tick.meta || {}, tick.metaPatch || {});
        if (!publicEnabled(env)) {
          if (pubMeta.publicSig !== "off") { await clearPublicFeed(tick); tick.metaPatch.publicSig = "off"; }
        } else {
          const structural = (pubMeta.dataVersion || "") + "|" + domainState.version;
          const adminView = (pubMeta.viewVersions && pubMeta.viewVersions.admin) || "";
          const pubSig = structural + "|" + adminView + "|" + (tick.metaPatch.stateVersion || pubMeta.stateVersion || "0");
          const prevStructural = String(pubMeta.publicSig || "").split("|").slice(0, 2).join("|");
          const lastAt = pubMeta.publicUpdatedAt ? Date.parse(pubMeta.publicUpdatedAt) : 0;
          const due = pubMeta.publicSig !== pubSig && (structural !== prevStructural || Boolean(pubMeta.publicDeferred) || limits.mode === "paid" || Date.now() - lastAt >= 5 * 60000 || (tick.result.heroes || 0) > 0 || (tick.result.verified || 0) > 0);
          tick.publishLane = limits.mode === "free" && tick.result.plan_turn !== "hero" && !tick.heavyDone && tick.cpu + 3.2 <= numEnv(env, "HERO_LANE_CPU_MS", 7.5, 4, 9.5);
          if (due && (limits.mode === "paid" || opts.queuesOnly || tick.publishLane || canSpend(tick, 0.9))) {
            const published = await publicPhase(tick, opts);
            if (published) { tick.metaPatch.publicSig = pubSig; tick.metaPatch.publicDeferred = false; }
            else { tick.metaPatch.publicDeferred = true; }
          } else if (due) {
            tick.metaPatch.publicDeferred = true;
          }
        }
      } catch (err) { tick.result.publicError = err instanceof WorkerError ? err.code : String(err && err.message || err); }
      tick.metaPatch.lastTickAt = new Date().toISOString();
      tick.metaPatch.lastTick = Object.assign({}, tick.result, { clickupCalls: tickStats.clickup, externalFetches: tickStats.external, storageOps: tickStats.storage + 2, cpuEstimateMs: Math.round(tick.cpu * 100) / 100, durationMs: Date.now() - started });
      tick.metaPatch.schema = 2;
      tick.metaPatch.plan = limits.mode;
      await patchMeta(bucket, (meta) => Object.assign(meta, tick.metaPatch));
      memoClear("meta");
      return tick.metaPatch.lastTick;
    } finally {
      if (lock) await releaseLock(bucket, lock);
      tickStats = null;
    }
  })().finally(() => { activeTick = null; });
  return activeTick;
}


/* Administrator manual original-image upload (multipart/form-data `file` or JSON dataBase64). Stored bytes are validated. */
function canManageHero(user, task) {
  if (!user || !task) return false;
  if (user.role === "admin") return true;
  if (user.role === "website_team") return canReadTask(user, task);
  return false;
}
async function handleHeroUpload(request, env, ctx) {
  const user = await authed(request, env, ["admin", "website_team"]);
  assertRecordRoleMapping(user);
  const bucket = assetBucket(env);
  if (!bucket) throw new WorkerError(503, "R2_NOT_CONFIGURED", "Storage is not configured.");
  let taskId = "", market = "MY", bytes = null, label = "admin-upload", rendered = null;
  const ct = String(request.headers.get("Content-Type") || "").toLowerCase();
  if (ct.indexOf("multipart/form-data") >= 0) {
    const fd = await request.formData();
    taskId = String(fd.get("taskId") || "").trim();
    market = String(fd.get("market") || "MY").toUpperCase() === "SG" ? "SG" : "MY";
    const f = fd.get("file");
    if (!f || typeof f.arrayBuffer !== "function") throw new WorkerError(400, "NO_FILE", "Choose an image file to upload.");
    if (f.size > 8 * 1024 * 1024) throw new WorkerError(413, "IMAGE_TOO_LARGE", "Image exceeds the 8 MB limit.");
    bytes = new Uint8Array(await f.arrayBuffer());
    label = "admin-upload:" + safeText(f.name || "", 120);
    if (fd.get("source") === "browser") rendered = { method: fd.get("method") === "browser-screenshot" ? "browser-screenshot" : "browser-render", sourceUrl: String(fd.get("sourceUrl") || "").slice(0, 1200), websiteUrl: String(fd.get("websiteUrl") || ""), sha256: String(fd.get("sha256") || "").toLowerCase(), evidence: String(fd.get("evidence") || "").slice(0, 4000), more: fd.get("more") === "1" };
  } else {
    let body = {}; try { body = await request.json(); } catch (err) {}
    // 2.6.2: end of a browser recovery run: show everything that was imported with "more" (one rebuild instead of hundreds).
    if (body.refresh === true && user.role === "admin") {
      await appendActivity(env, { kind: "hero.recovery_run", actor: { name: user.name, email: user.email, role: user.role }, taskId: null, taskName: `Browser recovery: ${Math.min(5000, Math.max(0, Number(body.imported) || 0))} images`, fields: [], changes: [], result: "success" });
      await rebuildViewsLater(env, ctx);
      return json({ success: true, refreshed: true }, 202);
    }
    taskId = String(body.taskId || "").trim();
    market = String(body.market || "MY").toUpperCase() === "SG" ? "SG" : "MY";
    const b64 = String(body.dataBase64 || "").replace(/^data:image\/[a-z0-9.+-]+;base64,/, "");
    if (!b64) throw new WorkerError(400, "NO_FILE", "Provide base64 image data.");
    if (b64.length > 12 * 1024 * 1024) throw new WorkerError(413, "IMAGE_TOO_LARGE", "Image exceeds the 8 MB limit.");
    const bin = atob(b64); bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  }
  const task = await getTaskRecord(env, taskId);
  if (!task || !canManageHero(user, task)) throw new WorkerError(404, "NOT_FOUND", "Task not found or not permitted for this role.");
  if (!marketUrl(task, market)) throw new WorkerError(422, "NO_WEBSITE", "Add a MY or SG website URL before managing a hero.");
  const hIndex = decodeIndex((await readJson(bucket, KEYS.heroIndex)).data, "hero");
  const prev = hIndex.entries ? hIndex.entries[`${task.id}::${market}`] : null;
  if (rendered) return await importRenderedHero({ request, env, ctx, user, bucket, task, market, bytes, prev, rendered });
  const stored = await saveHeroBytes(env, bucket, bytes, task.id, market, "", marketUrl(task, market), label, prev, false, "task");
  stored.manual = true; stored.confidence = 1; stored.browser_required = false; stored.logic = HERO_LOGIC; stored.assessed_at = stored.checked_at;
  await commitIndex(bucket, KEYS.heroIndex, { [`${task.id}::${market}`]: stored }, env);
  await appendActivity(env, { kind: "hero.uploaded", actor: { name: user.name, email: user.email, role: user.role }, taskId: task.id, taskName: task.name, fields: [`hero:${market}`], changes: [{ field: `hero:${market}`, previousValue: prev && prev.key ? prev.key : null, newValue: stored.key }], result: "success" });
  memoClear("idx:");
  await rebuildViewsLater(env, ctx);
  const job = runTick(env, { source: "admin-hero-upload", queuesOnly: true });
  if (ctx && ctx.waitUntil) ctx.waitUntil(job.catch(() => {}));
  return json({ success: true, state: "available", url: `/api/fh/private/assets/${encodeURIComponent(task.id)}/${market.toLowerCase()}/hero`, key: stored.key, format: stored.format, width: stored.width, height: stored.height, size: stored.size }, 200);
}

/* 2.6.2: result of the administrator's browser recovery utility (tests/hero-recover.mjs). Same route, same sign-in and same origin
   check as a manual upload, administrator only. It is stored as an AUTOMATIC image with its own method, so it never counts as a
   manual choice and never replaces one. The previous file stays in R2 and can be restored. */
async function importRenderedHero({ env, ctx, user, bucket, task, market, bytes, prev, rendered }) {
  if (user.role !== "admin") throw new WorkerError(403, "ADMIN_ONLY", "Only an administrator can import browser-recovered images.");
  const key = `${task.id}::${market}`, url = marketUrl(task, market);
  if (!heroEligible(env).has(normStatus(task.status)) || isUnbuiltStatus(task.status)) throw new WorkerError(422, "STATUS_NOT_ELIGIBLE", "This product's status is not eligible for hero images.");
  if (!sameWebsite(rendered.websiteUrl || "-", url)) throw new WorkerError(409, "WEBSITE_CHANGED", "The website link of this product changed since it was inspected. Run the recovery again.");
  if (heroIsManual(prev)) throw new WorkerError(409, "MANUAL_OVERRIDE_KEPT", "An administrator chose this image by hand. It is not replaced automatically.");
  const sum = await shaBinary(bytes);
  if (rendered.sha256 && rendered.sha256 !== sum) throw new WorkerError(422, "IMAGE_DAMAGED", "The image was damaged during the transfer. Retry.");
  const shot = rendered.method === "browser-screenshot";
  /* 2.6.6: the submitted evidence is parsed and validated ONCE, here, before anything reads it. The 2.6.6.0
     regression was a use-before-declaration of this variable, which turned every browser import into HTTP 500. */
  const evidenceInfo = normalizeVisualEvidence(rendered.evidence);
  const evidence = evidenceInfo.parsed ? (typeof rendered.evidence === "string" ? safeJson(rendered.evidence) : rendered.evidence) : null;
  /* 2.6.6 §23: the browser-reported image destination is re-validated on the server before anything is stored.
     A labelled screenshot fallback carries no source URL, so there is nothing to validate for it. */
  const source = shot ? "" : assertSafeRecoverySource(rendered.sourceUrl, env, url);
  /* 2.6.6 §23 + audit §2: a genuine visual mismatch never replaces a verified stored image automatically. */
  const sumForVisual = sum.slice(0, 24);
  const incomingShape = imageDimensions(bytes);
  const decision = visualMismatchDecision(prev, { hash: sumForVisual, width: incomingShape ? incomingShape.width : null, height: incomingShape ? incomingShape.height : null }, evidenceInfo);
  if (decision.review) {
    return await holdProposedForReview({ env, ctx, bucket, user, task, market, key, url, bytes, prev, decision, rendered, source, sum, evidenceInfo, evidence, shot });
  }
  // Same image as the index says, but the stored file is not that image any more: write it again instead of keeping the damaged file.
  const held = prev && prev.state === "available" && prev.key && prev.hash === sum.slice(0, 24) ? await bucket.head(prev.key) : null;
  const damaged = Boolean(held && held.size !== undefined && held.size !== bytes.byteLength);
  const stored = Object.assign({}, await saveHeroBytes(env, bucket, bytes, task.id, market, source, url, rendered.method, prev, damaged));
  const stamp = new Date().toISOString();
  Object.assign(stored, { method: rendered.method, markup_source: "browser", source_url: source || null, slot: null, manual: false, suspect: false, browser_required: false, last_known_good: false, retry_requested: false, confidence: shot ? 0.6 : 0.97, assessed_at: stamp, checked_at: stamp, logic: HERO_LOGIC });
  if (evidence && evidence.crossMarketFrom && evidence.crossMarketFrom !== market) stored.shared_from = String(evidence.crossMarketFrom).slice(0, 8);
  if (prev && prev.key && prev.key !== stored.key) stored.previous_key = prev.key;
  let skipped = false;
  await commitIndex(bucket, KEYS.heroIndex, { [key]: stored }, env, null, { [key]: prev }, () => { skipped = true; });
  if (skipped) throw new WorkerError(409, "CHANGED_MEANWHILE", "This image was changed by someone else at the same moment. Nothing was replaced.");
  await writeJson(bucket, `state/hero-evidence/${task.id}-${market}.json`, { at: stamp, by: user.name, method: rendered.method, screenshotFallback: shot, crossMarketFrom: evidence && evidence.crossMarketFrom || null, sourceUrl: source || null, websiteUrl: url, sha256: sum, width: stored.width, height: stored.height, replaced: prev && prev.key !== stored.key ? prev.key || null : null, evidence });
  memoClear("idx:"); memoClear("hero-coverage");
  if (!rendered.more) {
    await appendActivity(env, { kind: "hero.recovered", actor: { name: user.name, email: user.email, role: user.role }, taskId: task.id, taskName: task.name, fields: [`hero:${market}`], changes: [{ field: `hero:${market}`, previousValue: prev && prev.key ? prev.key : null, newValue: stored.key }], result: "success" });
    await rebuildViewsLater(env, ctx);
  }
  return json({ success: true, state: "available", method: rendered.method, sha256: sum, replaced: Boolean(prev && prev.key && prev.key !== stored.key), url: `/api/fh/private/assets/${encodeURIComponent(task.id)}/${market.toLowerCase()}/hero?v=${Date.parse(stored.updated_at)}`, width: stored.width, height: stored.height, size: stored.size }, 200);
}

/* 2.6.6: an uncertain candidate is HELD, not applied. The proposed bytes are stored under a review-only key
   (never a serving key), the stored image stays exactly as it was, the index entry records why it is uncertain,
   and an administrator can inspect and accept it through the two routes below. Nothing in the automatic recovery
   queue is reset and no R2 object is deleted. */
async function holdProposedForReview({ env, ctx, bucket, user, task, market, key, url, bytes, prev, decision, rendered, source, sum, evidenceInfo, evidence, shot }) {
  const stamp = new Date().toISOString();
  const detected = detectImageFormat(bytes, "");
  const dims = imageDimensions(bytes);
  const hash = sum.slice(0, 24);
  const reviewKey = proposedReviewKey(task.id, market, hash, detected ? detected.ext : "img");
  let storedReview = false;
  if (detected) {
    const existing = await bucket.head(reviewKey);
    if (!existing) {
      await bucket.put(reviewKey, bytes, {
        httpMetadata: { contentType: detected.mime, cacheControl: "private, max-age=3600" },
        customMetadata: { taskId: task.id, market, kind: "visual-review", sourceUrl: source || "", websiteUrl: url || "", format: detected.ext, sha256: hash, width: String((dims && dims.width) || ""), height: String((dims && dims.height) || ""), reason: decision.reason, updatedAt: stamp }
      });
      storedReview = Boolean(await bucket.head(reviewKey));
    } else storedReview = true;
  }
  const doc = {
    version: 1, taskId: task.id, market, at: stamp, by: user.name, reason: decision.reason,
    similarity: decision.similarity, hashDistance: decision.hashDistance, same: decision.same, measured: decision.measured,
    aspectDrift: decision.aspectDrift, screenshotFallback: shot, method: rendered.method || null,
    proposed: storedReview ? { key: reviewKey, hash, size: bytes.byteLength, format: detected ? detected.ext : null, width: (dims && dims.width) || null, height: (dims && dims.height) || null, sourceUrl: source || null, websiteUrl: url || null } : null,
    previous: prev && prev.key ? { key: prev.key, hash: prev.hash || null, width: prev.width || null, height: prev.height || null } : null,
    crossMarketFrom: evidenceInfo.crossMarketFrom, viewport: evidenceInfo.viewport, evidence: evidence || null, accepted: null
  };
  await writeJson(bucket, visualReviewDocKey(task.id, market), doc);
  /* The stored image is preserved; it is only marked uncertain so the Asset Library and coverage explain it. */
  const keep = Object.assign({}, prev, {
    state: prev && prev.state === "available" ? "available" : "review",
    suspect: true, last_known_good: Boolean(prev && prev.key), reason: decision.reason,
    last_error: decision.reason, last_error_at: stamp, retry_requested: false,
    previous_key: prev && prev.key ? (prev.previous_key || null) : null,
    assessed_at: stamp, checked_at: stamp
  });
  await commitIndex(bucket, KEYS.heroIndex, { [key]: keep }, env);
  memoClear("idx:");
  await appendActivity(env, { kind: "hero.visual_review", actor: { name: user.name, email: user.email, role: user.role }, taskId: task.id, taskName: task.name, fields: [`hero:${market}`], changes: [{ field: `hero:${market}`, previousValue: prev && prev.key ? prev.key : null, newValue: null }], result: "review", note: decision.reason });
  if (ctx && ctx.waitUntil) ctx.waitUntil(rebuildViewsLater(env, ctx).catch(() => {}));
  return json({
    success: false, review: true, code: "VISUAL_MISMATCH_REVIEW", reason: decision.reason,
    similarity: decision.similarity, hashDistance: decision.hashDistance, measured: decision.measured,
    kept: prev && prev.key ? prev.key : null, held: storedReview ? reviewKey : null,
    reviewUrl: storedReview ? `/api/fh/private/hero/proposed?taskId=${encodeURIComponent(task.id)}&market=${market.toLowerCase()}` : null,
    message: "The proposed image differs visually from the opening artwork. The stored image is kept and the candidate is held for administrator review."
  }, 409);
}

/* GET the held candidate so an administrator can compare it with the stored hero. Administrator only. */
async function handleHeroProposed(request, env, url) {
  const user = await authed(request, env, ["admin"]);
  assertRecordRoleMapping(user);
  const bucket = assetBucket(env);
  if (!bucket) return jsonError(503, "R2_NOT_CONFIGURED", "Storage is not configured.");
  const taskId = String(url.searchParams.get("taskId") || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
  const market = String(url.searchParams.get("market") || "MY").toUpperCase() === "SG" ? "SG" : "MY";
  if (!taskId) return jsonError(400, "INVALID_REQUEST", "taskId is required.");
  const doc = (await readJson(bucket, visualReviewDocKey(taskId, market))).data;
  if (!doc || !doc.proposed || !doc.proposed.key) return jsonError(404, "NO_PROPOSED_IMAGE", "No candidate is held for review.");
  const object = await bucket.get(doc.proposed.key);
  if (!object) return jsonError(404, "NO_PROPOSED_IMAGE", "The held candidate could not be read.");
  const body = await object.arrayBuffer();
  return new Response(body, { status: 200, headers: securityHeaders({ "Content-Type": doc.proposed.format === "jpg" ? "image/jpeg" : `image/${doc.proposed.format || "png"}`, "Cache-Control": "private, no-store", "X-FlipHub-Review-Reason": String(doc.reason || "") }) });
}

/* POST an administrator's acceptance of a held candidate: it becomes the stored hero through the same immutable
   save path, so the previous version stays in R2 and can still be restored. */
async function handleHeroAcceptProposed(request, env, ctx) {
  const user = await authed(request, env, ["admin"]);
  assertRecordRoleMapping(user);
  const bucket = assetBucket(env);
  if (!bucket) throw new WorkerError(503, "R2_NOT_CONFIGURED", "Storage is not configured.");
  let body = {}; try { body = await request.json(); } catch (err) {}
  const taskId = String(body.taskId || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
  const market = String(body.market || "MY").toUpperCase() === "SG" ? "SG" : "MY";
  if (!taskId) throw new WorkerError(400, "INVALID_REQUEST", "taskId is required.");
  const docKey = visualReviewDocKey(taskId, market);
  const doc = (await readJson(bucket, docKey)).data;
  if (!doc || !doc.proposed || !doc.proposed.key) throw new WorkerError(404, "NO_PROPOSED_IMAGE", "No candidate is held for review.");
  const object = await bucket.get(doc.proposed.key);
  if (!object) throw new WorkerError(404, "NO_PROPOSED_IMAGE", "The held candidate could not be read.");
  const bytes = new Uint8Array(await object.arrayBuffer());
  const task = await getTaskRecord(env, taskId);
  if (!task || !canManageHero(user, task)) throw new WorkerError(404, "NOT_FOUND", "Task not found or not permitted for this role.");
  const url = marketUrl(task, market);
  if (!url) throw new WorkerError(422, "NO_WEBSITE", "This product has no website link for that market.");
  const key = `${taskId}::${market}`;
  const idx = decodeIndex((await readJson(bucket, KEYS.heroIndex)).data, "hero");
  const prev = idx.entries ? idx.entries[key] : null;
  if (heroIsManual(prev)) throw new WorkerError(409, "MANUAL_OVERRIDE_KEPT", "An administrator already chose this image by hand.");
  const stored = Object.assign({}, await saveHeroBytes(env, bucket, bytes, taskId, market, doc.proposed.sourceUrl || "", url, "admin-accepted-render", prev, false));
  const stamp = new Date().toISOString();
  Object.assign(stored, {
    manual: false, suspect: false, last_known_good: false, retry_requested: false, confidence: 1,
    assessed_at: stamp, checked_at: stamp, logic: HERO_LOGIC, reason: null, last_error: null, last_error_at: null,
    attempts: 0, next_attempt_at: null, markup_source: "browser",
    previous_key: prev && prev.key && prev.key !== stored.key ? prev.key : (stored.previous_key || null)
  });
  if (doc.crossMarketFrom && doc.crossMarketFrom !== market) stored.shared_from = String(doc.crossMarketFrom).slice(0, 8);
  let skipped = false;
  await commitIndex(bucket, KEYS.heroIndex, { [key]: stored }, env, null, { [key]: prev }, () => { skipped = true; });
  if (skipped) throw new WorkerError(409, "CHANGED_MEANWHILE", "This image was changed by someone else at the same moment. Nothing was replaced.");
  await writeJson(bucket, docKey, Object.assign({}, doc, { accepted: { at: stamp, by: user.name, key: stored.key } }));
  await writeJson(bucket, `state/hero-evidence/${taskId}-${market}.json`, { at: stamp, by: user.name, method: "admin-accepted-render", screenshotFallback: Boolean(doc.screenshotFallback), crossMarketFrom: doc.crossMarketFrom || null, sourceUrl: doc.proposed.sourceUrl || null, websiteUrl: url, sha256: doc.proposed.hash || null, width: stored.width, height: stored.height, replaced: prev && prev.key !== stored.key ? prev.key || null : null, evidence: doc.evidence || null, acceptedFrom: doc.proposed.key });
  memoClear("idx:"); memoClear("hero-coverage");
  await appendActivity(env, { kind: "hero.review_accepted", actor: { name: user.name, email: user.email, role: user.role }, taskId, taskName: task.name, fields: [`hero:${market}`], changes: [{ field: `hero:${market}`, previousValue: prev && prev.key ? prev.key : null, newValue: stored.key }], result: "success", note: doc.reason || null });
  await rebuildViewsLater(env, ctx);
  return json({ success: true, state: "available", accepted: true, reason: doc.reason || null, url: `/api/fh/private/assets/${encodeURIComponent(taskId)}/${market.toLowerCase()}/hero?v=${Date.parse(stored.updated_at)}`, key: stored.key, replaced: Boolean(prev && prev.key && prev.key !== stored.key), width: stored.width, height: stored.height, size: stored.size }, 200);
}

/* Trigger one bounded background recovery step for one item (admin "Retry" button in Asset Library) and mark it due now. */
async function markHeroRetry(env, key) {
  await updateJson(assetBucket(env), KEYS.heroIndex, () => ({ version: "0", entries: {} }), (idx) => {
    idx.entries = idx.entries || {};
    if (idx.schema !== 3) idx.schema = 3;
    const e = decodeH(idx.entries[key] || {}, key) || {};
    e.retry_requested = true; e.attempts = 0; e.next_attempt_at = null;
    if (e.state !== "available") e.state = "pending";
    e.reason = null;
    idx.entries[key] = encodeH(e, key);
    return true;
  });
  await requestPriority(env, "repair", key, true);
}
async function handleHeroRetryOne(request, env, ctx) {
  const user = await authed(request, env, ["admin", "website_team"]);
  assertRecordRoleMapping(user);
  const bucket = assetBucket(env);
  const body = await request.json().catch(() => ({}));
  const taskId = String(body.taskId || "").trim();
  const market = String(body.market || "MY").toUpperCase() === "SG" ? "SG" : "MY";
  const task = await getTaskRecord(env, taskId);
  if (!task || !task.id || !canManageHero(user, task)) throw new WorkerError(404, "NOT_FOUND", "Task not found or not permitted for this role.");
  if (!marketUrl(task, market)) throw new WorkerError(422, "NO_WEBSITE", "This task has no URL for the selected market.");
  const key = `${task.id}::${market}`;
  await markHeroRetry(env, key);
  await appendActivity(env, { kind: "hero.retry_requested", actor: { name: user.name, email: user.email, role: user.role }, taskId: task.id, taskName: task.name, fields: [`hero:${market}`], changes: [{ field: `hero:${market}`, previousValue: null, newValue: "retry_queued" }], result: "success" });
  memoClear();
  const job = runTick(env, { source: "admin-hero-retry", queuesOnly: true });
  if (ctx && ctx.waitUntil) ctx.waitUntil(job.catch(() => {}));
  return json({ success: true, queued: key }, 202);
}

/* ---------------- automatic public catalogue projection (for the separate Public Worker) ----------------
   Written to R2 in public/catalogue.json (safe public fields only) and public/images.json (R2 object keys for the
   Public Worker to serve ONLY while the product is still published). Automatic policy: original status RUNNING,
   approved domain, verified secure HTTPS URL, non-empty product name. PAUSE, KILL, READY, REQUEST, PLANNING,
   IN PLANNING, PENDING FORM and COMPLETE are NEVER included. */
/* The company administrator enables automatic publication explicitly (Cloudflare variable PUBLIC_AUTO_PUBLISH=1 on the
   private Worker). Default is OFF: nothing is published until that decision is recorded. */
function publicEnabled(env) { return /^(1|true|yes|on)$/i.test(String(env.PUBLIC_AUTO_PUBLISH === undefined ? "" : env.PUBLIC_AUTO_PUBLISH).trim()); }
function publicPolicyVer(env) { return publicEnabled(env) ? "1" : "0"; }
async function publicPid(id) { return "p" + (await sha("plnt-public-232:" + String(id))).slice(0, 18); }
/* One publication rule, shared by the public feed and the administrator diagnostics. */
function publicationDecision(t, vIndex, env) {
  if (normStatus(t.status) !== "RUNNING") return { publish: false, reason: "not_running", markets: {}, states: {} };
  const markets = {}, states = {};
  let links = 0, approved = 0, pending = 0, retry = 0, invalid = 0, domPending = 0;
  for (const m of ["MY", "SG"]) {
    const url = marketUrl(t, m);
    if (!url) { if (t[(m === "SG" ? "sg" : "my") + "_link_invalid"]) invalid += 1; continue; }
    links += 1;
    const ds = domainStateOf(url, env);
    if (ds === "blocked") { states[m] = { status: "domain_blocked" }; continue; }
    if (ds !== "approved") { domPending += 1; states[m] = { status: "domain_pending" }; continue; }
    approved += 1;
    const v = verificationView(t, m, vIndex, env);
    states[m] = v;
    if (v.status === "verified" && v.https_url) markets[m] = v.https_url;
    else if (v.status === "retry") retry += 1;
    else if (v.status !== "failed") pending += 1;
  }
  if (Object.keys(markets).length) return { publish: true, reason: "published", markets, states };
  let reason;
  if (!links) reason = invalid ? "invalid_link" : "no_link";
  else if (!approved) reason = domPending ? "domain_pending" : "domain_blocked";
  else if (pending) reason = "verification_pending";
  else if (retry) reason = "verification_retry";
  else reason = "website_failed";
  return { publish: false, reason, markets, states };
}
async function clearPublicFeed(tick) {
  const nowIso = new Date().toISOString();
  await writeJson(tick.bucket, KEYS.publicCommitted, { schema: 3, enabled: false, generation: null, updatedAt: nowIso, products: [], images: {} });
  const cur = await readJson(tick.bucket, KEYS.publicCatalogue);
  if (!cur.data || cur.data.enabled !== false || (cur.data.products || []).length) await writeJson(tick.bucket, KEYS.publicCatalogue, { schema: 2, enabled: false, generation: null, updatedAt: nowIso, products: [] });
  await writeJson(tick.bucket, KEYS.publicImages, { schema: 2, generation: null, updatedAt: nowIso, images: {} });
}
async function publicPhase(tick, opts) {
  const env = tick.env, bucket = tick.bucket;
  const meta = Object.assign({}, tick.meta || {}, tick.metaPatch || {});
  if (!meta.dataVersion) return false;
  // Eligibility always comes from the CURRENT work list (state/links.json, rewritten by every data commit).
  const links = await loadLinks(tick);
  if (!links || !Array.isArray(links.items)) return false;
  const running = linkTasks(links).filter((t) => normStatus(t.status) === "RUNNING");
  const vIndex = tick.vIndex || await loadIndex(bucket, KEYS.verifyIndex, tick, env);
  tick.vIndex = vIndex;
  const hIndex = tick.hIndex || await loadHeroIndex(bucket, tick);
  tick.hIndex = hIndex;
  // 2.4.2: ensure names & categories match the CURRENT dataVersion before committing.
  // If tick.data is already loaded in memory, refresh at zero parse cost; if admin view is behind dataVersion
  // or budget is too low to parse admin.json, defer cleanly and do NOT mark publicSig as up-to-date.
  const namesRead = await readJson(bucket, KEYS.publicNames);
  spend(tick, namesRead.kb * COST.parsePerKB);
  let names = (namesRead.data && namesRead.data.names) || null;
  const adminVersion = (meta.viewVersions && meta.viewVersions.admin) || meta.version || null;
  const adminDataVersion = (meta.viewDataVersions && meta.viewDataVersions.admin) || null;
  const adminUpToDate = !adminDataVersion || adminDataVersion === meta.dataVersion;
  const staleNames = !namesRead.data || namesRead.data.dataVersion !== meta.dataVersion || namesRead.data.viewVersion !== adminVersion;
  const missing = running.some((t) => !(names && names[t.id]));
  if (!names || staleNames || missing) {
    if (tick.data && Array.isArray(tick.data.tasks)) {
      const want = new Set(running.map((t) => t.id));
      const next = {};
      for (const it of tick.data.tasks) if (want.has(it.id)) next[it.id] = [safeText(it.name, 180), safeText(it.niche || "", 80), it.date_created || null];
      names = next;
      await writeJson(bucket, KEYS.publicNames, { schema: 2, dataVersion: meta.dataVersion, viewVersion: adminVersion, updatedAt: new Date().toISOString(), names });
    } else {
      if (!adminUpToDate) { tick.result.publicDeferred = "awaiting-admin-view"; return false; }
      const sizeKb = ((meta.viewSizes && meta.viewSizes.admin) || 600 * 1024) / 1024;
      if (!(tick.limits.mode === "paid" || (opts && opts.queuesOnly) || tick.publishLane || canSpend(tick, sizeKb * COST.parsePerKB + 0.3))) {
        tick.result.publicDeferred = "cpu-budget";
        return false;
      }
      const viewObj = await bucket.get("snapshot/views/admin.json");
      if (!viewObj) { tick.result.publicDeferred = "no-admin-view"; return false; }
      const text = await viewObj.text();
      spend(tick, (text.length / 1024) * COST.parsePerKB + 0.2);
      const want = new Set(running.map((t) => t.id));
      const next = Object.assign({}, names || {});
      try { ((JSON.parse(text) || {}).tasks || []).forEach((it) => { if (want.has(it.id)) next[it.id] = [safeText(it.name, 180), safeText(it.niche || "", 80), it.date_created || null]; }); } catch (err) {}
      Object.keys(next).forEach((id) => { if (!want.has(id)) delete next[id]; });
      names = next;
      await writeJson(bucket, KEYS.publicNames, { schema: 2, dataVersion: meta.dataVersion, viewVersion: adminVersion, updatedAt: new Date().toISOString(), names });
    }
  }
  if (!names) return false;
  await loadPriorityKeys(tick);
  const brokenKeys = tick.brokenKeys || new Set();
  const products = [], images = {}, createdByPid = {};
  let awaitingName = 0;
  for (const t of running) {
    const d = publicationDecision(t, vIndex, env);
    if (!d.publish) continue;
    const nm = names[t.id];
    if (!nm || !nm[0]) { awaitingName += 1; continue; }
    const pid = await publicPid(t.id);
    createdByPid[pid] = nm[2] || null;
    const heM = hIndex.entries && hIndex.entries[`${t.id}::MY`], heS = hIndex.entries && hIndex.entries[`${t.id}::SG`];
    let okM = heroUsableFor(heM, t.my_link);
    let okS = heroUsableFor(heS, t.sg_link);
    // A file known to be missing gives way to the other market of the same product (otherwise the previous file is served).
    if (okM && okS && brokenKeys.has(`${t.id}::MY`)) okM = false;
    if (okM && okS && brokenKeys.has(`${t.id}::SG`)) okS = false;
    // 2.6.8 §8: when MY is offline and SG is healthy, prefer SG's hero first while keeping MY's verified same-product hero as fallback.
    const preferSg = !d.markets.MY && Boolean(d.markets.SG);
    const use = preferSg ? (okS ? heS : okM ? heM : null) : (okM ? heM : okS ? heS : null);
    if (use) {
      const imgEntry = { key: use.key, ct: use.content_type || (use.format === "png" ? "image/png" : use.format === "jpg" ? "image/jpeg" : use.format === "avif" ? "image/avif" : "image/webp"), hash: use.hash ? String(use.hash).slice(0, 8) : undefined };
      if (use.previous_key) imgEntry.prev = use.previous_key;
      if (use.thumb_key) imgEntry.thumb = use.thumb_key;
      /* 2.5.0 (corrected): SAME-PRODUCT cross-market fallback. The other market of this very task is offered as an
         alternate object key, so a missing R2 object or a market-specific gap still shows genuine artwork of the
         same product. Another product artwork is never used as a fallback. */
      const altEntry = use === heM ? (okS ? heS : null) : (use === heS ? (okM ? heM : null) : null);
      if (altEntry && altEntry.key && altEntry.key !== use.key) { imgEntry.altKey = altEntry.key; imgEntry.altMarket = use === heM ? "SG" : "MY"; }
      images[pid] = imgEntry;
    }
    const markets = {};
    Object.keys(d.markets).forEach((m) => {
      const embed = d.states[m] && d.states[m].embed;
      markets[m] = { url: d.markets[m], embed: embed === "restricted" || embed === "allowed" ? embed : "unconfirmed" };
    });
    products.push({ pid, name: nm[0], category: nm[1] || "", markets, available: Object.keys(markets), image: Boolean(use), heroMarket: use ? (use === heM ? "MY" : "SG") : null });
  }
  /* 2.5.0 (corrected): the previous cross-market hint block could never execute — it iterated the pids that
     already had an image and then required the target product to have none, which is contradictory, so
     images[pid].alt was never written and no cross-market fallback ever reached the public portal. It is
     replaced by the same-product altKey written above. The cross-product pid indirection is also no longer
     honoured by the public Worker, because one product artwork must never be served for another product. */
  spend(tick, running.length * 0.004 + products.length * 0.003);
  products.sort((a, b) => a.name.localeCompare(b.name));
  // 2.5.0: genuine recently-added PID order (ClickUp date_created), kept out of each sanitized product object.
  const recent = products.filter((p) => createdByPid[p.pid]).slice().sort((a, b) => (Date.parse(createdByPid[b.pid]) || 0) - (Date.parse(createdByPid[a.pid]) || 0) || String(a.name).localeCompare(String(b.name))).map((p) => p.pid);
  const nowIso = new Date().toISOString();
  const generation = nowIso;
  // Write catalogue + images with matching generation, then commit single-object bundle so any incomplete write
  // preserves the previous valid publication.
  await writeJson(bucket, KEYS.publicCatalogue, { schema: 2, enabled: true, policy: "RUNNING", generation, updatedAt: nowIso, products, recent });
  await writeJson(bucket, KEYS.publicImages, { schema: 2, generation, updatedAt: nowIso, images });
  await writeJson(bucket, KEYS.publicCommitted, { schema: 3, enabled: true, policy: "RUNNING", generation, updatedAt: nowIso, products, images, recent });
  tick.metaPatch.publicUpdatedAt = nowIso;
  tick.metaPatch.publicCount = products.length;
  tick.result.publicPublished = products.length;
  if (awaitingName) tick.result.publicAwaitingName = awaitingName;
  return true;
}
async function handleHeroRestore(request, env, ctx) {
  const user = await authed(request, env, ["admin", "website_team"]);
  assertRecordRoleMapping(user);
  const bucket = assetBucket(env);
  if (!bucket) throw new WorkerError(503, "R2_NOT_CONFIGURED", "Storage is not configured.");
  const body = await request.json().catch(() => ({}));
  const task = await getTaskRecord(env, String(body.taskId || "").trim());
  if (!task || !canManageHero(user, task)) throw new WorkerError(404, "NOT_FOUND", "Task not found or not permitted for this role.");
  const market = String(body.market || "MY").toUpperCase() === "SG" ? "SG" : "MY";
  const key = `${task.id}::${market}`;
  const idx = decodeIndex((await readJson(bucket, KEYS.heroIndex)).data, "hero") || { entries: {} };
  const cur = idx.entries && idx.entries[key];
  if (!cur || !cur.previous_key) throw new WorkerError(409, "NO_PREVIOUS_IMAGE", "No previous hero image is recorded for this product.");
  const head = await bucket.head(cur.previous_key);
  if (!head) throw new WorkerError(404, "ASSET_MISSING", "The previous hero object is no longer in R2.");
  const extMatch = cur.previous_key.match(/\.(webp|png|jpe?g|avif)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase().replace("jpeg", "jpg") : (cur.format || "webp");
  const stamp = new Date().toISOString();
  const next = Object.assign({}, cur, {
    state: "available", key: cur.previous_key, previous_key: cur.key || null, thumb_key: null, format: ext,
    content_type: `image/${ext === "jpg" ? "jpeg" : ext}`, size: head.size || null,
    manual: true, suspect: false, confidence: 1, method: "admin-restore",
    updated_at: stamp, checked_at: stamp, assessed_at: stamp, logic: HERO_LOGIC
  });
  await commitIndex(bucket, KEYS.heroIndex, { [key]: next }, env);
  await appendActivity(env, { kind: "hero.restored", actor: { name: user.name, email: user.email, role: user.role }, taskId: task.id, taskName: task.name, fields: [`hero:${market}`], changes: [{ field: `hero:${market}`, previousValue: cur.key || null, newValue: next.key }], result: "success" });
  await rebuildViewsLater(env, ctx);
  return json({ success: true, restored: key, key: next.key }, 200);
}
async function handleHeroClearOverride(request, env, ctx) {
  const user = await authed(request, env, ["admin", "website_team"]);
  assertRecordRoleMapping(user);
  const bucket = assetBucket(env);
  if (!bucket) throw new WorkerError(503, "R2_NOT_CONFIGURED", "Storage is not configured.");
  const body = await request.json().catch(() => ({}));
  const task = await getTaskRecord(env, String(body.taskId || "").trim());
  if (!task || !canManageHero(user, task)) throw new WorkerError(404, "NOT_FOUND", "Task not found or not permitted for this role.");
  const market = String(body.market || "MY").toUpperCase() === "SG" ? "SG" : "MY";
  const key = `${task.id}::${market}`;
  let cleared = false, prevState = null;
  await updateJson(bucket, KEYS.heroIndex, () => ({ version: "0", entries: {} }), (idx) => {
    const e = idx.entries && idx.entries[key] ? decodeH(idx.entries[key], key) : null;
    if (!e) return false;
    prevState = e.manual ? "manual" : e.state;
    e.manual = false;
    e.method = "auto-restored";
    e.suspect = false;
    e.retry_requested = true;
    e.attempts = 0;
    e.next_attempt_at = null;
    if (e.state === "available") e.last_known_good = true;
    else e.state = "pending";
    idx.entries[key] = encodeH(e, key); idx.schema = 3; idx.version = Date.now().toString(36); cleared = true;
    return true;
  });
  if (!cleared) throw new WorkerError(409, "NO_OVERRIDE", "No hero record exists for this market.");
  await requestPriority(env, "repair", key, true);
  await appendActivity(env, { kind: "hero.override_removed", actor: { name: user.name, email: user.email, role: user.role }, taskId: task.id, taskName: task.name, fields: [`hero:${market}`], changes: [{ field: `hero:${market}`, previousValue: prevState, newValue: "auto_extraction" }], result: "success" });
  memoClear();
  await rebuildViewsLater(env, ctx);
  return json({ success: true, cleared: key, automatic: true }, 200);
}
async function handleHeroBulkRecover(request, env, ctx) {
  const user = await authed(request, env, ["admin"]);
  assertRecordRoleMapping(user);
  const bucket = assetBucket(env);
  if (!bucket) throw new WorkerError(503, "R2_NOT_CONFIGURED", "Storage is not configured.");
  const body = await request.json().catch(() => ({}));
  const mode = ["missing_and_failed", "failed_only", "verify_r2", "audit_existing"].indexOf(body.mode) >= 0 ? body.mode : "missing_and_failed";
  const limit = Math.max(1, Math.min(Number(body.limit) || 30, 50));
  const links = await loadLinks({ bucket });
  const index = await loadHeroIndex(bucket, null);
  const items = (links && Array.isArray(links.items)) ? linkTasks(links) : [];
  const eligible = heroEligible(env);
  /* 2.5.0 (corrected): a deterministic order plus a PERSISTED cursor. The previous version rescanned from the first
     record on every call and re-queued the same first group each time, so repeated presses never reached the rest of
     the catalogue, and verify_r2 issued an unbounded number of R2 head requests in one invocation. */
  const rank = (st) => (st === "RUNNING" ? 0 : st === "READY" ? 1 : st === "PAUSE" ? 2 : 3);
  const pairs = [];
  let deferred = 0;
  for (const task of items) {
    if (!eligible.has(normStatus(task.status)) || isUnbuiltStatus(task.status)) continue;
    for (const market of ["MY", "SG"]) {
      const url = marketUrl(task, market);
      if (!url) continue;
      if (domainStateOf(url, env) !== "approved") { deferred += 1; continue; }
      pairs.push({ task, market, url, key: task.id + "::" + market, rank: rank(normStatus(task.status)) });
    }
  }
  const cur = (p) => p.rank + "|" + p.key;
  pairs.sort((a, b) => (cur(a) < cur(b) ? -1 : cur(a) > cur(b) ? 1 : 0));
  const prio = (await readJson(bucket, KEYS.priority)).data || {};
  const after = body.restart === true ? "" : String((prio.bulkCursor && prio.bulkCursor[mode]) || "");
  let startIdx = after ? pairs.findIndex((p) => cur(p) > after) : 0;
  const resumed = startIdx > 0;
  if (startIdx < 0) startIdx = 0;   // the previous pass reached the end: start a new pass
  const maxInspect = mode === "verify_r2" ? 40 : 800;
  const targets = [];
  const stats = { inspected: 0, alreadyValid: 0, alreadyQueued: 0, skippedManual: 0, notApplicable: 0 };
  let pos = startIdx, last = after;
  while (pos < pairs.length && stats.inspected < maxInspect && targets.length < limit) {
    const p = pairs[pos]; pos += 1; stats.inspected += 1; last = cur(p);
    const entry = index.entries ? index.entries[p.key] : null;
    if (entry && heroIsManual(entry)) { stats.skippedManual += 1; continue; }
    const queued = Boolean(entry && entry.retry_requested);
    const t = { key: p.key, taskId: p.task.id, market: p.market, taskName: p.task.name };
    if (mode === "failed_only") {
      const failing = entry && (entry.state === "unavailable" || entry.state === "review" || (entry.state === "pending" && (entry.attempts || 0) > 0));
      if (!failing) { stats.notApplicable += 1; continue; }
      if (queued) { stats.alreadyQueued += 1; continue; }
      t.reason = entry.reason || "FAILED"; targets.push(t);
    } else if (mode === "audit_existing") {
      if (!(entry && entry.state === "available" && entry.key)) { stats.notApplicable += 1; continue; }
      if (heroRendered(entry) && entry.logic >= HERO_LOGIC && !entry.suspect) { stats.alreadyValid += 1; continue; }
      if (queued) { stats.alreadyQueued += 1; continue; }
      t.reason = entry.suspect ? "SUSPECT_HERO" : "AUDIT_REASSESS"; targets.push(t);
    } else if (mode === "verify_r2") {
      if (!(entry && entry.state === "available" && entry.key)) { stats.notApplicable += 1; continue; }
      let head = null;
      try { head = await bucket.head(entry.key); } catch (err) {}
      if (head) { stats.alreadyValid += 1; continue; }
      if (queued) { stats.alreadyQueued += 1; continue; }
      t.reason = "MISSING_R2_OBJECT"; targets.push(t);
    } else {
      const avail = Boolean(entry && entry.state === "available" && entry.key && sameWebsite(entry.website_url, p.url));
      const stale = Boolean(entry && entry.state === "importing" && (!entry.claimed_at || Date.now() - Date.parse(entry.claimed_at) > 10 * 60000));
      if (avail && !stale) { stats.alreadyValid += 1; continue; }
      if (queued && !stale) { stats.alreadyQueued += 1; continue; }
      t.reason = stale ? "STALE_JOB" : (entry && entry.reason) || "MISSING_OR_FAILED"; targets.push(t);
    }
  }
  const complete = pos >= pairs.length;
  const remaining = Math.max(0, pairs.length - pos);
  if (targets.length) {
    await updateJson(bucket, KEYS.heroIndex, () => ({ version: "0", entries: {} }), (idx) => {
      idx.entries = idx.entries || {};
      idx.schema = 3;
      for (const item of targets) {
        const e = decodeH(idx.entries[item.key] || {}, item.key) || {};
        if (heroIsManual(e)) continue;
        e.retry_requested = true;
        e.attempts = 0;
        e.next_attempt_at = null;
        e.reason = null;
        if (e.state !== "available") e.state = "pending";
        else e.last_known_good = true;
        idx.entries[item.key] = encodeH(e, item.key);
      }
      idx.version = Date.now().toString(36);
      return true;
    });
  }
  await updateJson(bucket, KEYS.priority, () => ({ items: [], repair: [] }), (doc) => {
    const now = Date.now();
    const existing = (doc.repair || []).filter((x) => now - x.at < 24 * 3600000);
    const seen = new Set(existing.map((x) => x.key));
    for (const item of targets) { if (!seen.has(item.key)) { existing.push({ key: item.key, at: now }); seen.add(item.key); } }
    doc.repair = existing.slice(-80);
    doc.bulkCursor = Object.assign({}, doc.bulkCursor || {}, { [mode]: complete ? "" : last });
    doc.bulkAt = new Date(now).toISOString();
    return true;
  });
  if (targets.length) {
    await appendActivity(env, { kind: "hero.bulk_recovery", actor: { name: user.name, email: user.email, role: user.role }, taskId: null, taskName: "Bulk recovery (" + mode + ")", fields: targets.slice(0, 20).map((x) => x.key), changes: [], result: "queued" });
    memoClear();
    const job = runTick(env, { source: "admin-hero-bulk-recover", queuesOnly: true });
    if (ctx && ctx.waitUntil) ctx.waitUntil(job.catch(() => {}));
  }
  const every = syncIntervalMs(env);
  return json({
    success: true, mode, queued: targets.length, newlyQueued: targets.length,
    alreadyQueued: stats.alreadyQueued, alreadyValid: stats.alreadyValid, skipped: stats.skippedManual,
    notApplicable: stats.notApplicable, deferred, inspected: stats.inspected, total: pairs.length, remaining,
    complete, resumed, nextCursor: complete ? null : last,
    note: complete ? "This pass has inspected every eligible product. The scheduled background run keeps processing the queue by itself." : "Partial pass: press again to continue from the saved position, or leave it - the scheduled background run keeps processing the queue by itself.",
    nextScheduledRun: new Date(Math.ceil(Date.now() / every) * every).toISOString(),
    items: targets
  }, 202);
}
async function handleHeroConfirm(request, env, ctx) {
  const user = await authed(request, env, ["admin", "website_team"]);
  assertRecordRoleMapping(user);
  const bucket = assetBucket(env);
  const body = await request.json().catch(() => ({}));
  const task = await getTaskRecord(env, String(body.taskId || "").trim());
  if (!task || !canManageHero(user, task)) throw new WorkerError(404, "NOT_FOUND", "Task not found or not permitted for this role.");
  const market = String(body.market || "MY").toUpperCase() === "SG" ? "SG" : "MY";
  const key = `${task.id}::${market}`;
  let ok = false;
  await updateJson(bucket, KEYS.heroIndex, () => ({ version: "0", entries: {} }), (idx) => {
    const e = idx.entries && idx.entries[key] ? decodeH(idx.entries[key], key) : null;
    if (!e || e.state !== "available" || !e.key) return false;
    Object.assign(e, { manual: true, suspect: false, confidence: 1, assessed_at: new Date().toISOString() });
    idx.entries[key] = encodeH(e, key); idx.schema = 3; idx.version = Date.now().toString(36); ok = true;
    return true;
  });
  if (!ok) throw new WorkerError(409, "NO_STORED_IMAGE", "There is no stored image to confirm for this market.");
  await appendActivity(env, { kind: "hero.confirmed", actor: { name: user.name, email: user.email, role: user.role }, taskId: task.id, taskName: task.name, fields: [`hero:${market}`], changes: [{ field: `hero:${market}`, previousValue: "auto", newValue: "manual_confirmed" }], result: "success" });
  await rebuildViewsLater(env, ctx);
  return json({ success: true, confirmed: key }, 200);
}

function publicMeta(meta, env, viewKey) {
  const interval = syncIntervalMs(env);
  const now = Date.now();
  const synced = meta && meta.syncedAt ? Date.parse(meta.syncedAt) : 0;
  const staleAfter = interval * 3;
  let state = "ok";
  if (!meta || !meta.version) state = "initializing";
  else if (!synced || now - synced > staleAfter) state = "stale";
  else if (meta.consecutiveFailures) state = "degraded";
  return {
    version: viewKey ? viewVersionFor(meta, viewKey) : (meta && meta.version || null), syncedAt: meta && meta.syncedAt || null, lastAttemptAt: meta && meta.lastAttemptAt || null,
    nextSyncAt: new Date(Math.ceil((now + 1000) / interval) * interval).toISOString(), intervalMinutes: interval / 60000,
    state, consecutiveFailures: meta && meta.consecutiveFailures || 0, lastError: meta && meta.lastError ? { code: meta.lastError.code, at: meta.lastError.at } : null,
    taskCount: meta && meta.taskCount || 0, lastMode: meta && meta.lastMode || null, versionChangedAt: meta && meta.versionChangedAt || null, serverTime: new Date(now).toISOString()
  };
}
function maybeBackgroundRefresh(env, ctx, meta) {
  if (!ctx || !ctx.waitUntil) return;
  const interval = syncIntervalMs(env);
  const last = meta && (meta.lastTickAt || meta.syncedAt) ? Date.parse(meta.lastTickAt || meta.syncedAt) : 0;
  if (Date.now() - last < interval * 2 + 60000) return;
  if (Date.now() - lastBackgroundTrigger < 60000) return;
  lastBackgroundTrigger = Date.now();
  ctx.waitUntil(runTick(env, { source: "request-fallback", syncOnly: planMode(env) === "free" }).catch(() => {}));
}
async function ensureMeta(env, ctx) {
  let meta = await getMetaCached(env);
  if (meta && meta.version) { maybeBackgroundRefresh(env, ctx, meta); return meta; }
  const first = runTick(env, { source: "first-request", budgetMs: 25000 }).catch(() => null);
  await Promise.race([first, sleep(26000)]);
  memoClear("meta");
  meta = await getMetaCached(env);
  return meta && meta.version ? meta : null;
}
async function getViewText(env, user, meta) {
  const key = viewKeyFor(user);
  const version = viewVersionFor(meta, key);
  return memoGet(`served:${key}:${version}`, 30000, async () => {
    const dataText = await getDataViewText(env, user, meta);
    const { vIndex, hIndex, aliases } = await getIndexesCached(env, meta);
    return applyStates(dataText, vIndex, hIndex, env, version, aliases);
  });
}
async function getDataViewText(env, user, meta) {
  const bucket = assetBucket(env);
  const key = viewKeyFor(user);
  const version = dataViewVersionFor(meta, key);
  return memoGet(`view:${key}:${version}`, 30000, async () => {
    // The stored view is always served as is (the background job keeps it current); a view is only built on
    // request when it does not exist yet, e.g. for a newly added employee role.
    const obj = await bucket.get(`snapshot/views/${key}.json`);
    if (obj) return obj.text();
    const data = (await readJson(bucket, KEYS.data)).data;
    if (!data) throw new WorkerError(503, "SNAPSHOT_INITIALIZING", "The first snapshot is being prepared.");
    const text = buildViewText(key, { role: user.role, marketerKey: user.marketerKey, teamMemberKey: user.teamMemberKey }, data, null, null, env, version);
    await bucket.put(`snapshot/views/${key}.json`, text, { httpMetadata: JSON_META });
    return text;
  });
}
async function getTaskRecord(env, taskId) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(taskId || ""))) throw new WorkerError(400, "INVALID_TASK_ID", "Invalid task ID.");
  const bucket = assetBucket(env);
  if (!bucket) throw new WorkerError(503, "R2_NOT_CONFIGURED", "Connect the FLIPHUB_ASSETS R2 binding.");
  const meta = await getMetaCached(env);
  const shard = shardOf(taskId);
  const data = await memoGet(`shard:${shard}:${meta && meta.dataVersion}`, 30000, async () => (await readJson(bucket, `snapshot/details/${shard}.json`)).data || { tasks: {} });
  const stored = data.tasks[taskId] || null;
  /* 2.6.0: a task saved or created from FlipHub is readable at once, from the copy ClickUp returned after the write.
     The background run then commits the same data to the snapshot; the newer copy always wins. */
  const written = await memoGet("recent-writes", 10000, async () => (await readJson(bucket, KEYS.recentWrites)).data || { tasks: {} });
  const fresh = written.tasks && written.tasks[taskId];
  if (fresh && fresh.task && Date.now() - Date.parse(fresh.at) < 3600000 && (!stored || (fresh.task.updated_ms || 0) > (stored.updated_ms || 0))) return fresh.task;
  return stored;
}
async function rememberWrite(bucket, task) {
  if (!bucket || !task) return;
  try {
    await updateJson(bucket, KEYS.recentWrites, () => ({ tasks: {} }), (doc) => {
      doc.tasks = doc.tasks || {};
      doc.tasks[task.id] = { at: new Date().toISOString(), task };
      Object.keys(doc.tasks).sort((a, b) => Date.parse(doc.tasks[b].at) - Date.parse(doc.tasks[a].at)).forEach((id, i) => { if (i >= 25 || Date.now() - Date.parse(doc.tasks[id].at) > 3600000) delete doc.tasks[id]; });
      return true;
    });
  } catch (err) {}
  memoClear("recent-writes");
}
async function getIndexesCached(env, meta) {
  const bucket = assetBucket(env);
  const v = stateVersionOf(meta);
  return memoGet(`idx:${v}`, 15000, async () => {
    const peopleRaw = (await readJson(bucket, KEYS.people)).data || { aliases: {} };
    const migrated = migratePeopleDoc(peopleRaw).doc;
    const hIndex = decodeIndex((await readJson(bucket, KEYS.heroIndex)).data, "hero") || { entries: {} };
    hIndex.auto = await autoHero.queueMap(bucket);
    return { vIndex: await loadIndex(bucket, KEYS.verifyIndex, null, env), hIndex, aliases: migrated.aliases || {} };
  });
}

/* ---------------- handlers ---------------- */

/* ---------------- 2.5.0 controlled ClickUp write integration ---------------- */
const WRITE_RATE = new Map();
const WRITE_NATIVE_KEYS = new Set(["name", "description", "status", "priority", "start_date", "due_date", "marketerIds", "tags"]);
const WEBSITE_TEAM_WRITE_FIELDS = new Set(["my_link", "sg_link", "website_assignee", "html_order_form", "pixel_order_form", "state_status", "remarks", "content_brief", "request_sample", "launch_date", "campaign_labels"]);
const MARKETER_WRITE_FIELDS = new Set(["my_link", "sg_link", "niche", "product_cost", "remarks", "content_brief", "tiktok_link", "shopee_link", "request_sample", "description", "launch_date", "unit_price", "contact_email", "contact_phone", "campaign_labels"]);
/* 2.6.6b §3: strict server-side field allowlist specifically for marketer task creation.
   Protected workflow/production/admin fields (status, website_assignee, state_status, html_order_form,
   pixel_order_form, tags, start_date, due_date, public_approved, etc.) are rejected when a marketer creates a task.
   Administrators retain all existing creation and editing permissions. */
const MARKETER_CREATE_FIELDS = new Set([
  "name", "description", "priority", "marketerIds",
  "sku", "niche", "product_cost", "content_brief", "total_variants", "remarks",
  "tiktok_link", "shopee_link", "my_link", "sg_link", "request_sample"
]);
function marketerCreateAllowedFields() { return [...MARKETER_CREATE_FIELDS]; }
const WRITE_CUSTOM_KEYS = new Set(["my_link", "sg_link", "sku", "website_assignee", "product_cost", "state_status", "niche", "total_variants", "tiktok_link", "remarks", "pixel_order_form", "html_order_form", "request_sample", "shopee_link", "content_brief", "launch_date", "unit_price", "contact_email", "contact_phone", "campaign_labels"]);
function clickupWriteEnabled(env) { return /^(1|true|yes|on)$/i.test(String((env && env.CLICKUP_WRITE_ENABLED) || "").trim()); }
/* 2.5.0 (corrected): the documented default is ADMINISTRATOR-ONLY writes. The previous code defaulted to
   "admin,website_team,marketer" and also fell back to that same wide list when CLICKUP_WRITE_ROLES contained
   only invalid values, so a typo silently granted every employee role write access (fail-open).
   Now: unset/empty => ["admin"]; an explicit but unusable value => [] (nobody may write, fail-closed).
   Additional roles require explicit configuration, e.g. CLICKUP_WRITE_ROLES="admin,website_team". */
function clickupWriteRoles(env) {
  if (!clickupWriteEnabled(env)) return [];
  const raw = String((env && env.CLICKUP_WRITE_ROLES) || "").trim().toLowerCase();
  if (!raw) return ["admin"];
  return [...new Set(raw.split(/[,\s]+/).map(normalizeRole).filter((r) => ALLOWED_ROLES.indexOf(r) >= 0))];
}
function updatedValueMs(v) {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v).trim();
  if (/^\d+$/.test(s)) return Number(s);
  const n = Date.parse(s);
  return Number.isFinite(n) ? n : null;
}
function canWriteClickUp(user, env) { return Boolean(user && clickupWriteEnabled(env) && clickupWriteRoles(env).indexOf(normalizeRole(user.role)) >= 0); }
/* 2.6.6 §6 — operation-specific permissions. Creating a task is a NARROW permission, separate from editing an
   existing task: CLICKUP_CREATE_ROLES (default "admin"). Marketers are never added to the global write role, so
   they can create their own tasks without gaining edit rights on existing ClickUp tasks. The master switch
   CLICKUP_WRITE_ENABLED still disables every write. An explicit but unusable value fails CLOSED and explains why. */
function clickupCreateRoles(env) {
  if (!clickupWriteEnabled(env)) return [];
  const raw = String((env && env.CLICKUP_CREATE_ROLES) || "").trim().toLowerCase();
  if (!raw) return ["admin"];
  return [...new Set(raw.split(/[,\s]+/).map(normalizeRole).filter((r) => ALLOWED_ROLES.indexOf(r) >= 0))];
}
function canCreateClickUp(user, env) { return Boolean(user && clickupWriteEnabled(env) && clickupCreateRoles(env).indexOf(normalizeRole(user.role)) >= 0); }
function createReason(user, env) {
  if (!clickupWriteEnabled(env)) return "Task creation is disabled: set CLICKUP_WRITE_ENABLED=1 on the private Worker.";
  const roles = clickupCreateRoles(env);
  if (!roles.length) return "CLICKUP_CREATE_ROLES contains no usable role. Set CLICKUP_CREATE_ROLES=admin,marketer (or leave it unset for admin only).";
  if (!canCreateClickUp(user, env)) return `Role "${user && user.role}" cannot create ClickUp tasks. Configured create roles: ${roles.join(", ")}.`;
  return "";
}
async function assertWriter(request, env) {
  const user = await authed(request, env);
  assertRecordRoleMapping(user);
  if (!clickupWriteEnabled(env)) throw new WorkerError(403, "WRITE_DISABLED", "ClickUp write access is disabled on the server. Ask the administrator to set CLICKUP_WRITE_ENABLED=1 and redeploy.");
  if (!canWriteClickUp(user, env)) throw new WorkerError(403, "WRITE_ROLE_NOT_ALLOWED", "This employee role is read-only for ClickUp writes.");
  const origin = request.headers.get("Origin") || "";
  const site = request.headers.get("Sec-Fetch-Site") || "";
  if (origin) { let ok = false; try { ok = new URL(origin).origin === new URL(request.url).origin; } catch (err) {} if (!ok) throw new WorkerError(403, "ORIGIN_NOT_ALLOWED", "Cross-origin write request rejected."); }
  else if (site && site !== "same-origin" && site !== "none") throw new WorkerError(403, "ORIGIN_NOT_ALLOWED", "Cross-site write request rejected.");
  return user;
}
/* 2.6.6: the same origin, master-switch and rate-limit guards as a writer, but only the narrow create permission. */
async function assertCreator(request, env) {
  const user = await authed(request, env);
  assertRecordRoleMapping(user);
  if (!clickupWriteEnabled(env)) throw new WorkerError(403, "WRITE_DISABLED", "ClickUp write access is disabled on the server. Ask the administrator to set CLICKUP_WRITE_ENABLED=1 and redeploy.");
  if (!canCreateClickUp(user, env)) throw new WorkerError(403, clickupCreateRoles(env).length ? "CREATE_NOT_ALLOWED" : "CREATE_ROLES_INVALID", createReason(user, env));
  const origin = request.headers.get("Origin") || "", site = request.headers.get("Sec-Fetch-Site") || "";
  if (origin) { let ok = false; try { ok = new URL(origin).origin === new URL(request.url).origin; } catch (err) {} if (!ok) throw new WorkerError(403, "ORIGIN_NOT_ALLOWED", "Cross-origin write request rejected."); }
  else if (site && site !== "same-origin" && site !== "none") throw new WorkerError(403, "ORIGIN_NOT_ALLOWED", "Cross-site write request rejected.");
  return user;
}
function enforceWriteRate(user, bucketName) {
  const key = String((user && user.email) || "employee") + ":" + bucketName;
  const now = Date.now(), arr = (WRITE_RATE.get(key) || []).filter((t) => now - t < 60000);
  if (arr.length >= 30) throw new WorkerError(429, "WRITE_RATE_LIMIT", "Too many changes in one minute. Please wait a moment and try again.");
  arr.push(now); WRITE_RATE.set(key, arr);
  if (WRITE_RATE.size > 500) for (const [k, v] of WRITE_RATE) if (!v.length || now - v[v.length - 1] > 300000) WRITE_RATE.delete(k);
}
/* 2.6.2: what ClickUp actually answered to the last write. A configured token proves nothing about its permission, so the
   administrator is told "confirmed" only after ClickUp accepted a real write, and "refused" after a 401/403. */
let writeOutcome = null;
async function rememberWriteOutcome(env, work) {
  writeOutcome = null;
  try { return await work(); }
  finally {
    const seen = writeOutcome, state = seen && (seen.ok ? "confirmed" : seen.code ? "refused" : null);
    if (state) {
      try {
        const bucket = assetBucket(env), old = (await readJson(bucket, KEYS.writeCapability)).data;
        if (!old || old.state !== state || old.code !== seen.code || Date.parse(seen.at) - Date.parse(old.at || 0) > 86400000) await writeJson(bucket, KEYS.writeCapability, { state, code: seen.code, status: seen.status, at: seen.at });
      } catch (err) {}
    }
  }
}
/* The permission state shown to an administrator. Every line is measured separately; nothing is inferred. */
async function writeDiagnostics(env, user, taskId) {
  const enabled = clickupWriteEnabled(env), tokenConfigured = Boolean(env.CLICKUP_API_TOKEN && env.CLICKUP_LIST_ID);
  const roles = clickupWriteRoles(env), bucket = assetBucket(env);
  const out = { version: VERSION, role: user.role, writesEnabled: enabled, writeRoles: roles, administratorAuthorized: enabled ? roles.indexOf("admin") >= 0 : null, tokenConfigured, tokenWrite: { state: "unconfirmed", at: null, code: null }, schema: { available: false, fields: 0, code: null }, task: null };
  try { const cap = bucket ? (await readJson(bucket, KEYS.writeCapability)).data : null; if (cap && cap.state) out.tokenWrite = { state: cap.state, at: cap.at || null, code: cap.code || null }; } catch (err) {}
  if (!tokenConfigured) { out.schema.code = "TOKEN_NOT_CONFIGURED"; return out; }
  try { const defs = await fetchFieldDefs(env); out.schema.fields = Object.keys(defs.defs).length; out.schema.available = out.schema.fields > 0; if (!out.schema.available) out.schema.code = "NO_APPROVED_FIELDS"; }
  catch (err) { out.schema.code = err instanceof WorkerError ? err.code : "SCHEMA_FAILED"; }
  if (taskId) {
    try {
      const raw = await clickupFetch(env, `/task/${encodeURIComponent(taskId)}`), ok = await taskInScope(env, raw);
      out.task = { id: taskId, accessible: true, editable: Boolean(ok && canWriteClickUp(user, env)), code: !ok ? "OUT_OF_LIST" : !enabled ? "WRITE_DISABLED" : canWriteClickUp(user, env) ? null : "WRITE_ROLE_NOT_ALLOWED" };
    } catch (err) { out.task = { id: taskId, accessible: false, editable: false, code: err instanceof WorkerError ? err.code : "TASK_UNAVAILABLE" }; }
  }
  return out;
}
async function clickupRequest(env, path, options) {
  options = options || {};
  const method = String(options.method || "GET").toUpperCase();
  if (!env.CLICKUP_API_TOKEN) throw new WorkerError(503, "TOKEN_NOT_CONFIGURED", "ClickUp token is not configured on the Worker.");
  if (!env.CLICKUP_LIST_ID) throw new WorkerError(503, "LIST_NOT_CONFIGURED", "ClickUp List ID is not configured on the Worker.");
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), CLICKUP_TIMEOUT_MS);
  try {
    const res = await fetch(`${CLICKUP_BASE}${path}`, { method, headers: Object.assign({ Authorization: env.CLICKUP_API_TOKEN, Accept: "application/json" }, options.body ? { "Content-Type": "application/json" } : {}), body: options.body ? JSON.stringify(options.body) : undefined, signal: ctrl.signal });
    clearTimeout(timer);
    // The upstream status tells a definitive refusal (4xx) from an unknown outcome.
    const refused = (status, code, message) => Object.assign(new WorkerError(status, code, message), { upstream: res.status });
    if (method !== "GET") writeOutcome = { ok: res.ok, status: res.status, code: res.status === 401 ? "CLICKUP_TOKEN_INVALID" : res.status === 403 ? "CLICKUP_WRITE_FORBIDDEN" : null, at: new Date().toISOString() };
    if (res.status === 401) throw refused(403, "CLICKUP_TOKEN_INVALID", "ClickUp rejected the API token. It is invalid, expired or was revoked. Replace the CLICKUP_API_TOKEN secret.");
    if (res.status === 403) throw refused(403, "CLICKUP_WRITE_FORBIDDEN", "ClickUp refused this write. The API token needs write permission for this Workspace and List.");
    if (res.status === 429) throw refused(429, "CLICKUP_RATE_LIMITED", "ClickUp rate limit reached. Retry shortly.");
    if (res.status === 404) throw refused(404, "CLICKUP_NOT_FOUND", "The ClickUp task or list was not found.");
    if (res.status >= 500) throw refused(502, "CLICKUP_UPSTREAM", "ClickUp request failed.");
    if (res.status === 204) return null;
    const text = await res.text(); let data = null; try { data = text ? JSON.parse(text) : null; } catch (err) {}
    if (!res.ok) throw refused(502, "CLICKUP_WRITE_FAILED", data && (data.err || data.error) ? String(data.err || data.error).slice(0, 180) : "ClickUp request failed.");
    return data;
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof WorkerError) throw err;
    throw new WorkerError(504, "CLICKUP_TIMEOUT", "ClickUp did not respond in time.");
  }
}
function writeFieldMap(defsInfo) {
  return { my_link: FIELD_IDS.myLink, sg_link: FIELD_IDS.sgLink, sku: FIELD_IDS.sku, website_assignee: FIELD_IDS.websiteAssignee, product_cost: FIELD_IDS.productCost, state_status: FIELD_IDS.stateStatus, niche: FIELD_IDS.niche, total_variants: FIELD_IDS.totalVariants, tiktok_link: FIELD_IDS.tiktokLink, remarks: FIELD_IDS.remarks, pixel_order_form: FIELD_IDS.pixelOrderForm, html_order_form: defsInfo.htmlOrderFormId || null, request_sample: defsInfo.requestSampleId || null, shopee_link: defsInfo.shopeeId || null, content_brief: defsInfo.contentBriefId || null, ...((defsInfo && defsInfo.extraIds) || {}) };
}
function writeFieldOptionValues(def, value) {
  if (value === null || value === undefined || value === "") return [];
  const raw = Array.isArray(value) ? value : [value];
  const opts = (def && def.options) || [];
  return raw.map((v) => { const q = String(v).trim(); const hit = opts.find((o) => String(o.id) === q || normalizeName(o.name) === normalizeName(q)); if (!hit) throw new WorkerError(400, "INVALID_FIELD_OPTION", `"${q.slice(0, 40)}" is not an allowed option for ${def && def.name ? def.name : "this field"}.`); return String(hit.id); });
}
function validateWriteUrl(value, label) {
  const clean = sanitizeLinkUrl(value);
  if (!clean) throw new WorkerError(400, "INVALID_URL", `${label} must be a valid http(s) link without credentials.`);
  let u = null; try { u = new URL(clean); } catch (err) {}
  if (!u || (u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname || isIpHost(u.hostname) || isInternalHost(u.hostname)) throw new WorkerError(400, "INVALID_URL", `${label} must be a public website link.`);
  return clean;
}
function convertWriteValue(def, key, value) {
  const type = String((def && def.type) || "").toLowerCase();
  const empty = value === null || value === undefined || value === "" || (Array.isArray(value) && !value.length);
  if (key === "my_link" || key === "sg_link") return empty ? { remove: true } : { value: validateWriteUrl(value, key === "my_link" ? "Malaysia link" : "Singapore link") };
  if (key === "tiktok_link") { if (empty) return { remove: true }; const clean = sanitizeTiktokUrl(value); if (!clean) throw new WorkerError(400, "INVALID_URL", "TikTok link must be a tiktok.com URL."); return { value: clean }; }
  if (key === "shopee_link") { if (empty) return { remove: true }; let u = null; try { u = new URL(String(value).trim()); } catch (err) {} if (!u || u.protocol !== "https:" || !/(^|\.)shopee\.[a-z.]+$/i.test(u.hostname)) throw new WorkerError(400, "INVALID_URL", "Shopee link must be an https shopee.* URL."); return { value: u.toString() }; }
  if (key === "content_brief") { if (empty) return { remove: true }; const text = String(value).trim(); if (/^https?:\/\//i.test(text)) { let u = null; try { u = new URL(text); } catch (err) {} if (!u || u.protocol !== "https:") throw new WorkerError(400, "INVALID_URL", "Content brief link must use HTTPS, or enter plain text."); return { value: u.toString() }; } const clean = textOrNumber(text, 1500); if (!clean) return { remove: true }; return { value: clean }; }
  if (empty) return { remove: true };
  if (type === "drop_down" || type === "select") { const ids = writeFieldOptionValues(def, value); return { value: ids[0] }; }
  if (type === "labels") return { value: writeFieldOptionValues(def, value) };
  if (type === "users") { const ids = (Array.isArray(value) ? value : [value]).map((v) => String(v).trim()).filter((v) => v); if (!ids.length) return { remove: true }; return { value: ids }; }
  if (type === "checkbox") return { value: value === true || value === "true" || value === "1" || value === 1 };
  if (type === "number" || type === "currency") { const n = Number(value); if (!Number.isFinite(n) || n < -1000000000 || n > 1000000000) throw new WorkerError(400, "INVALID_NUMBER", "This field must be a valid number."); return { value: n }; }
  if (type === "date") {
    if (typeof value === "number" && Number.isFinite(value)) { if (value < Date.UTC(2000, 0, 1) || value > Date.UTC(2100, 0, 1)) throw new WorkerError(400, "INVALID_DATE", "Date is out of range."); return { value: Math.round(value) }; }
    const str = String(value).trim();
    const dm = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const ms = dm ? Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), 4, 0, 0) : Date.parse(str);
    if (!Number.isFinite(ms) || ms < Date.UTC(2000, 0, 1) || ms > Date.UTC(2100, 0, 1)) throw new WorkerError(400, "INVALID_DATE", "Date must be a valid YYYY-MM-DD date.");
    return { value: ms };
  }
  if (type === "email") { const email = String(value).trim().slice(0, 240); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new WorkerError(400, "INVALID_EMAIL", "Enter a valid email address."); return { value: email }; }
  if (type === "phone") { const ph = String(value).trim().slice(0, 60); if (!/^[+0-9()\s-]{5,40}$/.test(ph)) throw new WorkerError(400, "INVALID_PHONE", "Enter a valid phone number."); return { value: ph }; }
  if (type === "url") { let u = null; try { u = new URL(String(value).trim()); } catch (err) {} if (!u || (u.protocol !== "https:" && u.protocol !== "http:") || !u.hostname || isIpHost(u.hostname) || isInternalHost(u.hostname)) throw new WorkerError(400, "INVALID_URL", "This field must be a valid public URL."); return { value: String(value).trim().slice(0, 2000) }; }
  if (["text", "short_text", "long_text", "automatic_check"].indexOf(type) >= 0) { const text = textOrNumber(String(value), 8000); if (!text) return { remove: true }; return { value: text }; }
  throw new WorkerError(400, "UNSUPPORTED_FIELD_TYPE", `Field type "${type || "unknown"}" cannot be written safely.`);
}
async function prepareWriteChanges(env, bucket, defsInfo, changes) {
  const fieldMap = writeFieldMap(defsInfo);
  const native = {}, custom = [], changedKeys = [];
  for (const key of Object.keys(changes || {})) {
    const value = changes[key];
    if (WRITE_NATIVE_KEYS.has(key)) {
      if (key === "name") { const v = safeText(value, 240); if (!v) throw new WorkerError(400, "NAME_REQUIRED", "Product name is required."); native.name = v; }
      else if (key === "description") native.description = textOrNumber(typeof value === "string" ? value : "", 8000) || "";
      else if (key === "status") { const v = safeText(value, 80); if (!v) throw new WorkerError(400, "STATUS_REQUIRED", "Status is required."); native.status = v; }
      else if (key === "priority") { if (value === null || value === "") native.priority = null; else { const n = Number(value); if (![1, 2, 3, 4].includes(n)) throw new WorkerError(400, "INVALID_PRIORITY", "Priority must be 1 to 4."); native.priority = n; } }
      else if (key === "due_date" || key === "start_date") {
        if (value === null || value === "") native[key] = null;
        else {
          const str = String(value).trim();
          const dm = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
          const n = dm ? Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), 4, 0, 0) : Number(value);
          if (!Number.isFinite(n) || n < Date.UTC(2000, 0, 1) || n > Date.UTC(2100, 0, 1)) throw new WorkerError(400, key === "due_date" ? "INVALID_DUE_DATE" : "INVALID_START_DATE", "Date is not valid.");
          native[key] = Math.round(n);
        }
      }
      else if (key === "marketerIds") { if (!Array.isArray(value)) throw new WorkerError(400, "INVALID_ASSIGNEES", "Marketers must be a list of ClickUp user IDs."); native.marketerIds = value.map((v) => String(v).trim()).filter(Boolean); }
      else if (key === "tags") { if (!Array.isArray(value)) throw new WorkerError(400, "INVALID_TAGS", "Tags must be a list of tag names."); native.tags = [...new Set(value.map((v) => safeText(String(v || "").trim(), 60)).filter((v) => v && !/[\/\\]/.test(v)))].slice(0, 20); }
      changedKeys.push(key);
      continue;
    }
    if (!WRITE_CUSTOM_KEYS.has(key)) throw new WorkerError(400, "FIELD_NOT_ALLOWED", `Field "${String(key).slice(0, 40)}" cannot be edited from FlipHub.`);
    const fieldId = fieldMap[key]; const def = fieldId ? defsInfo.defs[fieldId] : null;
    if (!fieldId || !def) throw new WorkerError(400, "FIELD_NOT_SUPPORTED", `This ClickUp list does not expose "${key}" as an approved editable field.`);
    const conv = convertWriteValue(def, key, value);
    custom.push({ key, field: def, remove: Boolean(conv.remove), value: conv.value });
    changedKeys.push(key);
  }
  return { native, custom, changedKeys };
}
async function validateWritePeople(env, bucket, native, custom) {
  const cfg = await loadMarketerConfig(env, bucket);
  if (native.marketerIds !== undefined) {
    const allowed = new Set(); cfg.list.forEach((m) => m.ids.forEach((id) => allowed.add(String(id))));
    native.marketerIds.forEach((id) => { if (!/^\d+$/.test(id) || !allowed.has(id)) throw new WorkerError(400, "INVALID_MARKETER", "One or more selected marketers are not mapped in FlipHub."); });
  }
  const web = custom.find((c) => c.key === "website_assignee");
  if (web && !web.remove) {
    const ids = Array.isArray(web.value) ? web.value : [web.value];
    const known = new Set();
    const data = await loadFullData(env);
    for (const t of (data && data.tasks) || []) {
      (t.website_assignees || []).forEach((u) => { if (u.id) known.add(String(u.id)); });
      (t.marketers || []).forEach((m) => { if (m.id) known.add(String(m.id)); });
      (t.unmapped_assignees || []).forEach((u) => { if (u.id) known.add(String(u.id)); });
    }
    const profiles = getRoleProfiles(env) || {};
    Object.values(profiles).forEach((p) => { if (p.teamMemberKey) known.add(String(p.teamMemberKey)); });
    ids.forEach((id) => { if (!/^\d+$/.test(String(id)) || !known.has(String(id))) throw new WorkerError(400, "INVALID_ASSIGNEE", "A selected website assignee is not a known ClickUp user in this workspace."); });
  }
}
async function normalizeTaskForWrite(env, raw) {
  const bucket = assetBucket(env);
  const defsInfo = (await readJson(bucket, KEYS.head)).data || {};
  const fallbackCtx = await loadWriteDefs(env);
  const ctx = { env, defs: fallbackCtx.defs, htmlOrderFormId: fallbackCtx.defsInfo.htmlOrderFormId, requestSampleId: fallbackCtx.defsInfo.requestSampleId || null, contentBriefId: fallbackCtx.defsInfo.contentBriefId || null, shopeeId: fallbackCtx.defsInfo.shopeeId || null, extraIds: fallbackCtx.defsInfo.extraIds || {}, marketers: fallbackCtx.marketers };
  return normalizeTask(raw, ctx);
}
/* 2.6.7: field definitions change rarely but were read from ClickUp up to three times per saved field. They are reused for a
   few minutes; an options refresh, an administrator change or a refused write reads them again. */
const DEFS_TTL_MS = 5 * 60000;
async function loadWriteDefs(env, refresh) {
  if (refresh) memoClear("write-defs");
  const bucket = assetBucket(env);
  const [defsInfo, marketers] = await Promise.all([memoGet("write-defs", DEFS_TTL_MS, () => fetchFieldDefs(env)), loadMarketerConfig(env, bucket)]);
  return { defsInfo, defs: defsInfo.defs, marketers };
}
async function buildDetailItem(task, env) {
  const meta = await getMetaCached(env);
  const { vIndex, hIndex } = await getIndexesCached(env, meta);
  const item = listItem(task, vIndex, hIndex, env);
  Object.assign(item, { description: task.description || "", product_cost: task.product_cost, remarks: task.remarks, tiktok_link: task.tiktok_link, shopee_link: task.shopee_link || null, content_brief: task.content_brief || null, request_sample: task.request_sample === undefined ? null : task.request_sample, start_date: task.start_date || null, priority: normalizePriority(task.priority), tags: task.tags || [], home_list: task.home_list || null });
  return item;
}
async function appendActivity(env, entry) {
  const bucket = assetBucket(env);
  if (!bucket) return;
  try {
    await updateJson(bucket, KEYS.activity, () => ({ items: [] }), (doc) => {
      doc.items = Array.isArray(doc.items) ? doc.items : [];
      doc.items.push(Object.assign({ at: new Date().toISOString() }, entry));
      if (doc.items.length > 200) doc.items = doc.items.slice(-200);
      doc.updatedAt = new Date().toISOString();
      return true;
    });
  } catch (err) {}
}
function scheduleRefreshAfterWrite(env, ctx) {
  memoClear("served:"); memoClear("meta"); memoClear("idx:"); memoClear("view:");
  const job = runTick(env, { source: "write-refresh", budgetMs: 25000 }).catch(() => {});
  if (ctx && ctx.waitUntil) { ctx.waitUntil(job); return true; }
  return false;
}
async function discoverTaskTypeId(env) {
  const configured = String(env.CLICKUP_TASK_TYPE_ID === undefined ? "" : env.CLICKUP_TASK_TYPE_ID).trim();
  if (configured !== "" && Number.isFinite(Number(configured))) return Number(configured);
  try {
    const data = await clickupFetch(env, `/list/${encodeURIComponent(String(env.CLICKUP_LIST_ID))}/task?page=0&per_page=1&order_by=updated&include_closed=true`);
    const t = (data && Array.isArray(data.tasks) ? data.tasks : [])[0];
    if (t && t.custom_item_id !== undefined && t.custom_item_id !== null && Number.isFinite(Number(t.custom_item_id))) return Number(t.custom_item_id);
  } catch (err) {}
  return 0;
}

function roleAllowedWriteKeys(role, env) {
  const r = normalizeRole(role);
  if (r === "admin") return null; // null = all allowed keys
  if (r === "website_team") return WEBSITE_TEAM_WRITE_FIELDS;
  if (r === "marketer") return MARKETER_WRITE_FIELDS;
  return new Set();
}
function canEditSpecificTask(user, env, task) {
  if (!canWriteClickUp(user, env) || !task) return false;
  const r = normalizeRole(user.role);
  if (r === "admin") return true;
  if (r === "marketer") return canReadTask(user, task);
  if (r === "website_team") {
    const assignees = task.website_assignees || [];
    if (!assignees.length) return canReadTask(user, task);
    return canReadTask(user, task);
  }
  return false;
}
/* 2.6.1: values are compared by ClickUp field TYPE, not by how the browser formatted them. Before this, an unset checkbox
   against "unchecked", a dropdown option ID against its name, a second website assignee, a date shown in Malaysia time or
   Windows line endings were all reported as "changed in ClickUp" although nothing had changed. */
function fieldKind(key, def) {
  if (key === "status") return "status";
  if (key === "marketerIds") return "marketers";
  if (key === "tags") return "list";
  if (key === "priority") return "number";
  if (key === "start_date" || key === "due_date") return "date";
  if (key === "my_link" || key === "sg_link") return "url";
  const type = String((def && def.type) || "").toLowerCase();
  if (type === "checkbox" || key === "html_order_form" || key === "pixel_order_form" || key === "request_sample") return "bool";
  if (type === "drop_down" || type === "select") return "option";
  if (type === "labels" || key === "campaign_labels") return "labels";
  if (type === "users" || key === "website_assignee") return "users";
  if (type === "date") return "date";
  if (type === "number" || type === "currency") return "number";
  if (type === "url") return "url";
  return "text";
}
function comparableValue(kind, def, val, marketers) {
  if (val && typeof val === "object" && !Array.isArray(val) && (val.url || val.text)) val = val.url || val.text;
  if (kind === "bool") return val === true || val === "true" || val === 1 || val === "1" ? "1" : "0";
  if (val === undefined || val === null || val === "" || (Array.isArray(val) && !val.length)) return "";
  const list = () => (Array.isArray(val) ? val : String(val).split(","));
  const optionName = (v) => { const q = String(v).trim(); const o = ((def && def.options) || []).find((x) => String(x.id) === q || normalizeName(x.name || x.label) === normalizeName(q)); return normalizeName(o ? o.name || o.label : q); };
  const ids = (items) => [...new Set(items.map((x) => String(x && typeof x === "object" ? x.id || x.key || x.name || "" : x).replace(/^u:/, "").trim().toLowerCase()).filter(Boolean))].sort().join(",");
  if (kind === "status") return normStatus(val);
  if (kind === "option") return optionName(Array.isArray(val) ? val[0] : val);
  if (kind === "labels") return [...new Set(list().map(optionName).filter(Boolean))].sort().join(",");
  if (kind === "users" || kind === "list") return ids(list());
  if (kind === "marketers") return ids((Array.isArray(val) ? val : [val]).map((x) => { const raw = String(x && typeof x === "object" ? x.id || x.key || x.name : x); const m = marketers && (marketers.byId.get(raw.replace(/^u:/, "")) || marketers.list.find((y) => y.key === raw)); return m ? m.key : raw; }));
  if (kind === "number") { const n = Number(val); return Number.isFinite(n) ? String(n) : String(val).trim(); }
  if (kind === "date") { const s = String(val).trim(); if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return "day:" + s; const ms = updatedValueMs(val); return ms ? "at:" + ms : s; }
  if (kind === "url") return sanitizeLinkUrl(val) || String(val).trim();
  return String(val).replace(/\r\n?/g, "\n").trim();
}
/* tz = minutes east of UTC of the person editing (default Malaysia). byDay compares calendar days, which is what "already
   set" means for a date; base-versus-current compares the exact instant when both sides have one. */
function sameFieldValue(key, def, a, b, opts) {
  const o = opts || {}, kind = fieldKind(key, def);
  const x = comparableValue(kind, def, a, o.marketers), y = comparableValue(kind, def, b, o.marketers);
  if (x === y) return true;
  if (kind !== "date" || !x || !y) return false;
  if (!o.byDay && x.startsWith("at:") && y.startsWith("at:")) return Math.abs(Number(x.slice(3)) - Number(y.slice(3))) < 60000;
  const tz = Number.isFinite(o.tz) ? o.tz : 480, day = (v) => (v.startsWith("day:") ? v.slice(4) : v.startsWith("at:") ? new Date(Number(v.slice(3)) + tz * 60000).toISOString().slice(0, 10) : v);
  return day(x) === day(y);
}
/* ClickUp writes People fields as {add, rem}; the plain list sent before is not accepted by the API. */
async function writeCustomField(env, taskId, w, currentIds) {
  let value = w.value;
  if (String((w.field && w.field.type) || "").toLowerCase() === "users") {
    const want = (Array.isArray(w.value) ? w.value : [w.value]).map(Number), have = (currentIds || []).map(Number);
    value = { add: want.filter((id) => have.indexOf(id) < 0), rem: have.filter((id) => want.indexOf(id) < 0) };
    if (!value.add.length && !value.rem.length) return;
  }
  await clickupRequest(env, `/task/${encodeURIComponent(taskId)}/field/${encodeURIComponent(w.field.id)}`, { method: "POST", body: { value } });
}
function currentTaskFieldValue(task, key) {
  if (!task) return "";
  if (key === "marketerIds") return (task.marketers || []).filter((m) => m.confirmed !== false).map((m) => m.id || m.key);
  if (key === "my_link") return task.my_link || "";
  if (key === "sg_link") return task.sg_link || "";
  if (key === "website_assignee") return (task.website_assignees || []).map((u) => u.id || u.name || u.username);
  return task[key];
}
function auditPreview(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "boolean" || typeof v === "number") return v;
  if (Array.isArray(v)) return v.slice(0, 10).map((x) => auditPreview(x));
  if (typeof v === "object") return safeText(v.name || v.username || v.label || v.url || JSON.stringify(v), 120);
  return safeText(String(v), 120);
}
async function applyImmediateWriteCache(env, bucket, afterTask, urlChangedMarkets) {
  if (!bucket || !afterTask) return;
  /* 2.6.0: this used to turn meta.recent (a map of task ID -> time) into an array on every save, which discarded the list
     of recently seen tasks. The refresh run below re-reads the task from ClickUp, so nothing has to be recorded here. */
  await rememberWrite(bucket, afterTask);
  // When MY or SG URL changes, queue verification & hero revalidation for that market while keeping any existing hero as last-known-good.
  if (urlChangedMarkets && urlChangedMarkets.length) {
    for (const market of urlChangedMarkets) {
      const key = `${afterTask.id}::${market}`;
      const newUrl = marketUrl(afterTask, market);
      try {
        await updateJson(bucket, KEYS.heroIndex, () => ({ version: "0", entries: {} }), (idx) => {
          idx.entries = idx.entries || {}; idx.schema = 3;
          const e = idx.entries[key] ? decodeH(idx.entries[key], key) : {};
          e.retry_requested = true;
          e.attempts = 0;
          e.next_attempt_at = null;
          e.reason = null;
          if (e.state === "available") e.last_known_good = true;
          else e.state = newUrl ? "pending" : "not_applicable";
          idx.entries[key] = encodeH(e, key);
          idx.version = Date.now().toString(36);
          return true;
        });
        if (newUrl) await requestPriority(env, "repair", key, true);
      } catch (err) {}
    }
  }
}
async function handleTaskOptions(request, env) {
  const user = await authed(request, env);
  assertRecordRoleMapping(user);
  const url = new URL(request.url);
  const refresh = url.searchParams.get("refresh") === "1";
  const enabled = clickupWriteEnabled(env);
  const tokenConfigured = Boolean(env.CLICKUP_API_TOKEN && env.CLICKUP_LIST_ID);
  const can = canWriteClickUp(user, env);
  const roles = clickupWriteRoles(env);
  if (user.role === "admin" && url.searchParams.get("diagnose") === "1") {
    return json({ success: true, writeEnabled: enabled, canWrite: can, role: user.role, state: await writeDiagnostics(env, user, String(url.searchParams.get("taskId") || "").replace(/[^0-9A-Za-z_-]/g, "").slice(0, 80)) }, 200);
  }
  const canCreateOnly = !can && canCreateClickUp(user, env) && enabled && tokenConfigured;
  if (!can && !canCreateOnly) {
    const reason = !enabled
      ? "Task editing is disabled in production settings. An administrator must set CLICKUP_WRITE_ENABLED=1 on the private Worker and confirm the API token has write scope."
      : !tokenConfigured
        ? "ClickUp API token or List ID is not configured on the Worker."
        : `Role "${user.role}" is read-only. Configured write roles: ${roles.join(", ")}.`;
    return json({ success: true, writeEnabled: enabled, tokenConfigured, writeRoles: roles, canWrite: false, canCreate: canCreateClickUp(user, env), createRoles: clickupCreateRoles(env), createReason: createReason(user, env), role: user.role, reason, note: reason, fields: {}, readOnlyFields: [] }, 200);
  }
  const bucket = assetBucket(env);
  const { defsInfo, marketers } = await loadWriteDefs(env, refresh);
  if (refresh) { memoClear("list-statuses"); memoClear("task-type"); }
  const statusesOf = (listId) => memoGet(`list-statuses:${listId}`, DEFS_TTL_MS, async () => (await fetchStatuses(env, listId)).sort((a, b) => a.orderindex - b.orderindex));
  let statuses = [], listTags = [];
  try {
    statuses = (await statusesOf(String(env.CLICKUP_LIST_ID))).slice();
  } catch (err) { statuses = []; }
  const forTask = String(url.searchParams.get("taskId") || "");
  if (forTask) { const rec = await getTaskRecord(env, forTask); if (rec && canReadTask(user, rec) && rec.home_list && rec.home_list !== String(env.CLICKUP_LIST_ID)) { try { const own = await statusesOf(rec.home_list); if (own.length) statuses = own.slice(); } catch (err) {} } }
  const data = await loadFullData(env);
  if (!statuses.length) statuses = (data && data.statuses) || [];
  /* Tasks that live in another ClickUp list have that list's statuses. The few lists in use are delivered together, so one
     cached answer serves every task and no status picker has to wait for a per-task request. */
  const homes = new Map(), statusesByList = {};
  for (const t of (data && data.tasks) || []) if (t.home_list && t.home_list !== String(env.CLICKUP_LIST_ID)) homes.set(t.home_list, (homes.get(t.home_list) || 0) + 1);
  await Promise.all([...homes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(async ([listId]) => { try { const own = await statusesOf(listId); if (own.length) statusesByList[listId] = own; } catch (err) {} }));
  const tagSet = new Set();
  const users = new Map();
  for (const t of (data && data.tasks) || []) {
    (t.tags || []).forEach((tg) => { if (tg) tagSet.add(tg); });
    (t.website_assignees || []).forEach((u) => { if (u.id) users.set(String(u.id), u.name || u.username || String(u.id)); });
    (t.marketers || []).forEach((m) => { if (m.id) users.set(String(m.id), m.name || String(m.id)); });
    (t.unmapped_assignees || []).forEach((u) => { if (u.id) users.set(String(u.id), u.name || String(u.id)); });
  }
  listTags = [...tagSet].sort((a, b) => a.localeCompare(b)).slice(0, 60);
  const profiles = getRoleProfiles(env) || {};
  Object.values(profiles).forEach((p) => { if (p.teamMemberKey && !users.has(String(p.teamMemberKey))) users.set(String(p.teamMemberKey), p.name || String(p.teamMemberKey)); });
  const fieldMap = writeFieldMap(defsInfo);
  const allowedKeys = canCreateOnly ? MARKETER_CREATE_FIELDS : roleAllowedWriteKeys(user.role, env);
  const fields = {}, writableFields = [], createFields = [];
  WRITE_CUSTOM_KEYS.forEach((key) => {
    if (allowedKeys && !allowedKeys.has(key)) return;
    const id = fieldMap[key]; const def = id ? defsInfo.defs[id] : null;
    if (def) {
      fields[key] = { id: def.id, name: def.name, type: def.type, options: def.options || [], writable: !canCreateOnly, creatable: true };
      if (!canCreateOnly) writableFields.push(key);
      createFields.push(key);
    }
  });
  if (!allowedKeys) {
    ["name", "description", "status", "priority", "start_date", "due_date", "marketerIds", "tags"].forEach((k) => { writableFields.push(k); createFields.push(k); });
  } else {
    allowedKeys.forEach((k) => {
      if (WRITE_NATIVE_KEYS.has(k)) {
        if (!canCreateOnly) writableFields.push(k);
        createFields.push(k);
      }
    });
  }
  const marketerList = marketers.list
    .filter((m) => !canCreateOnly || user.role !== "marketer" || m.key === user.marketerKey)
    .map((m) => ({ key: m.key, name: m.name, ids: m.ids.filter((id) => m.verifiedIds.indexOf(id) >= 0 || m.ids.indexOf(id) >= 0) }));
  return json({
    success: true, writeEnabled: true, tokenConfigured, writeRoles: roles, canWrite: !canCreateOnly, canCreate: canCreateClickUp(user, env), createOnly: canCreateOnly, createRoles: clickupCreateRoles(env), createReason: createReason(user, env), marketerSelf: user.role === "marketer" ? user.marketerKey : null,
    role: user.role, schemaRefreshedAt: new Date().toISOString(), refreshed: refresh,
    listId: String(env.CLICKUP_LIST_ID), taskTypeId: await memoGet("task-type", DEFS_TTL_MS, () => discoverTaskTypeId(env)),
    statuses, statusesByList, tags: canCreateOnly ? [] : listTags,
    marketers: marketerList,
    websiteUsers: canCreateOnly ? [] : [...users.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    fields, readOnlyFields: defsInfo.readOnlyDefs || [],
    fieldsAllowed: Object.keys(fields), writableFields, createFields,
    nativeAllowed: user.role === "admin" ? [...WRITE_NATIVE_KEYS] : [...(allowedKeys || [])].filter((k) => WRITE_NATIVE_KEYS.has(k))
  }, 200);
}
/* 2.6.6: on-demand ClickUp task comments (never stored in R2 snapshots, kept separate from employee Messages).
   POST requires CLICKUP_WRITE_ENABLED=1 and admin role. Refused token scopes report an honest unsupported state. */
async function handleTaskComments(request, env) {
  const method = request.method.toUpperCase();
  const user = method === "POST" ? await assertWriter(request, env) : await authed(request, env);
  assertRecordRoleMapping(user);
  if (method === "POST" && user.role !== "admin") throw new WorkerError(403, "ADMIN_ONLY", "Only administrators can post ClickUp task comments.");
  const url = new URL(request.url);
  const body = method === "POST" ? (await request.json().catch(() => ({}))) : {};
  const taskId = String(method === "POST" ? body.taskId || "" : url.searchParams.get("id") || url.searchParams.get("taskId") || "").replace(/[^0-9A-Za-z_-]/g, "").slice(0, 80);
  if (!taskId) throw new WorkerError(400, "TASK_REQUIRED", "A ClickUp task ID is required.");
  const task = await getTaskRecord(env, taskId);
  if (!task || !canReadTask(user, task)) throw new WorkerError(404, "NOT_FOUND", "Task not found or not permitted for this employee role.");
  if (!env.CLICKUP_API_TOKEN || !env.CLICKUP_LIST_ID) return json({ success: true, supported: false, reason: "TOKEN_NOT_CONFIGURED", canPost: false, comments: [] }, 200);
  if (method === "GET") {
    try {
      const data = await clickupRequest(env, `/task/${encodeURIComponent(taskId)}/comment`, { method: "GET" });
      const list = Array.isArray(data && data.comments) ? data.comments : [];
      const comments = list.slice(0, 50).map((cm) => ({
        id: safeText(cm.id, 80),
        text: safeText(cm.comment_text || "", 2000),
        author: safeText((cm.user && (cm.user.username || cm.user.initials)) || "ClickUp user", 80),
        at: safeIsoFromMs(cm.date)
      })).filter((cm) => cm.text);
      return json({ success: true, supported: true, canPost: user.role === "admin" && canWriteClickUp(user, env), comments }, 200);
    } catch (err) {
      if (err instanceof WorkerError && (err.code === "CLICKUP_WRITE_FORBIDDEN" || err.code === "CLICKUP_TOKEN_INVALID" || err.code === "CLICKUP_NOT_FOUND")) {
        return json({ success: true, supported: false, reason: err.code, canPost: false, comments: [] }, 200);
      }
      throw err;
    }
  }
  enforceWriteRate(user, "comment");
  const text = safeText(body.text || "", 2000);
  if (!text) throw new WorkerError(400, "COMMENT_EMPTY", "Write a comment before posting.");
  const created = await clickupRequest(env, `/task/${encodeURIComponent(taskId)}/comment`, { method: "POST", body: { comment_text: text, notify_all: false } });
  await appendActivity(env, { kind: "task.comment_added", actor: { name: user.name, email: user.email, role: user.role }, taskId: task.id, taskName: task.name, fields: ["comment"], changes: [{ field: "comment", previousValue: null, newValue: text.slice(0, 80) }], result: "success" });
  return json({ success: true, comment: { id: safeText(created && created.id, 80) || ("c-" + Date.now()), text, author: user.name || "Administrator", at: new Date().toISOString() } }, 201);
}
async function handleActivity(request, env) {
  const user = await authed(request, env);
  assertRecordRoleMapping(user);
  const url = new URL(request.url);
  const filterTaskId = String(url.searchParams.get("taskId") || "").replace(/[^0-9A-Za-z_-]/g, "").slice(0, 80);
  if (filterTaskId) {
    const task = await getTaskRecord(env, filterTaskId);
    if (!task || !canReadTask(user, task)) throw new WorkerError(404, "NOT_FOUND", "Task not found or not permitted.");
  } else if (user.role !== "admin") {
    throw new WorkerError(403, "FORBIDDEN", "Administrator role required to view the full activity log.");
  }
  const bucket = assetBucket(env);
  const doc = bucket ? (await readJson(bucket, KEYS.activity)).data || { items: [] } : { items: [] };
  let items = (doc.items || []).slice();
  if (filterTaskId) items = items.filter((it) => it && it.taskId === filterTaskId);
  else if (user.role !== "admin") items = items.filter((it) => it && it.actor && it.actor.email === user.email);
  return json({ success: true, items: items.slice(-100).reverse(), writeEnabled: clickupWriteEnabled(env), canWrite: canWriteClickUp(user, env) }, 200);
}
/* ---------------- 2.6.1 durable create-task lifecycle ----------------
   ROOT CAUSE of the duplicate found by audit: ClickUp has no idempotency key, and the in-progress marker expired after
   120 s and was then treated as "never happened". The Worker now records what it is about to do BEFORE doing it.
     state/create/req-<hash>.json    one object per request (user + requestId); never expired, never deleted
       reserved    ClickUp not contacted yet: may be taken over after the lease
       executing   written BEFORE the POST: the outcome is unknown until something else is recorded
       completed   the ClickUp task ID is recorded, with the response a repeated request receives
       rejected    ClickUp definitively refused, or the administrator confirmed nothing was created: may be sent again
       uncertain   ClickUp may have created the task: never POSTed again; the administrator reconciles it
     state/create/name-<hash>.json   the one request allowed to create a task with that name, so a new request ID (reload,
                                     second tab, second device) cannot get around an unresolved attempt
   state/write-idempotency.json stays a readable index of the same requests; 2.5 / 2.6 records in it are still honoured. */
const CREATE_LEASE_MS = 120000, CREATE_MATCH_BEFORE_MS = 120000, CREATE_MATCH_AFTER_MS = 15 * 60000, CREATE_SETTLE_MS = 120000, CREATE_SAME_NAME_MS = 45000;
const createKey = async (user, requestId) => `state/create/req-${await sha("create|" + String(user.email).toLowerCase() + "|" + requestId)}.json`;
const createNameKey = async (env, name) => `state/create/name-${await sha("name|" + env.CLICKUP_LIST_ID + "|" + normalizeName(name))}.json`;
const stableJson = (v) => (Array.isArray(v) ? "[" + v.map(stableJson).join(",") + "]" : v && typeof v === "object" ? "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + stableJson(v[k])).join(",") + "}" : JSON.stringify(v === undefined ? null : v));
const leaseLive = (rec) => Boolean(rec && rec.leaseUntil && Date.parse(rec.leaseUntil) > Date.now());
const unresolvedCreate = (rec) => Boolean(rec && (rec.state === "executing" || rec.state === "uncertain" || (rec.state === "reserved" && leaseLive(rec))));
const guardUnavailable = () => new WorkerError(503, "IDEMPOTENCY_UNAVAILABLE", "The duplicate-submission guard is unavailable, so the task was NOT created. Retry shortly; if this repeats, ask the administrator to check the R2 binding.");
async function readState(bucket, key) {
  let found;
  try { found = await readJson(bucket, key); } catch (err) { throw guardUnavailable(); }
  if (found.etag && !found.data) throw guardUnavailable();        // an unreadable record is never treated as "nothing happened"
  return found;
}
/* Compare-and-swap (create-only without an etag). Returns the new etag, or null when somebody else wrote first. */
async function writeState(bucket, key, data, etag) {
  let res;
  try { res = await writeJson(bucket, key, data, etag ? { etagMatches: etag } : new Headers({ "If-None-Match": "*" })); }
  catch (err) { throw guardUnavailable(); }
  return res ? res.etag : null;
}
async function indexCreate(bucket, requestId, entry) {
  try {
    await updateJson(bucket, KEYS.idempotency, () => ({ records: {} }), (doc) => {
      doc.records = doc.records || {};
      if (entry) doc.records[requestId] = Object.assign({ at: new Date().toISOString() }, entry); else delete doc.records[requestId];
      Object.keys(doc.records).filter((k) => doc.records[k].status === "completed").sort((a, b) => Date.parse(doc.records[b].at) - Date.parse(doc.records[a].at)).slice(200).forEach((k) => delete doc.records[k]);
      return true;
    });
  } catch (err) {}                                                // the per-request object decides; this is only the index
}
function createUncertain(rec, requestId) {
  const id = rec && rec.taskId ? String(rec.taskId) : "";
  return json({
    success: false, code: "CREATE_UNCERTAIN", requestId, taskId: id || null, name: (rec && rec.name) || null, at: (rec && (rec.executingAt || rec.at)) || null, reason: (rec && rec.reason) || null,
    error: id ? `A previous attempt reached ClickUp (task ${id}) but was not confirmed. No second task was created.` : "ClickUp may already have created this task, but no confirmation was received. No second task was created.",
    recovery: id ? `Open ClickUp task ${id} to confirm it.` : "Check the ClickUp list. If the task is there, link it; if it is not, confirm that it was not created and send it again."
  }, 409);
}
const createInProgress = (rec, requestId) => json({ success: false, code: "CREATE_IN_PROGRESS", requestId, at: (rec && rec.at) || null, error: "This task is being created right now.", recovery: "Wait a moment, then send the same form again." }, 409);
const requestReused = (requestId) => json({ success: false, code: "REQUEST_ID_REUSED", requestId, error: "This request ID already belongs to different task content. Nothing was created." }, 409);
async function markUncertain(bucket, key, rec, etag, requestId, reason) {
  const next = Object.assign({}, rec, { state: "uncertain", reason: String(reason || "NO_CONFIRMATION").slice(0, 60), at: new Date().toISOString() });
  try { await writeState(bucket, key, next, etag); } catch (err) {}  // if this fails the record stays "executing", which is never re-sent either
  await indexCreate(bucket, requestId, { status: "in_progress", uncertain: true, reason: next.reason, name: rec.name, taskId: null, result: null });
}
/* The task an unconfirmed POST may have created: same name, created around the attempt, in the configured list, not bound to
   another request. Exactly one match is accepted; none or several are left to the administrator. This never creates. */
async function findCreatedTask(env, bucket, rec) {
  const started = Date.parse(rec.executingAt || rec.at), from = started - CREATE_MATCH_BEFORE_MS, hits = [];
  const index = (await readJson(bucket, KEYS.idempotency)).data;
  const bound = new Set(Object.values((index && index.records) || {}).filter((r) => r.status === "completed").map((r) => String(r.taskId || (r.result && r.result.taskId) || "")));
  for (let page = 0; page < 5; page += 1) {
    const body = await clickupFetch(env, `/list/${encodeURIComponent(String(env.CLICKUP_LIST_ID))}/task?page=${page}&include_closed=true&include_timl=true&subtasks=false&order_by=created&date_created_gt=${from}`);
    const tasks = body && Array.isArray(body.tasks) ? body.tasks : [];
    tasks.forEach((t) => { if (normalizeName(t.name) === normalizeName(rec.name) && Number(t.date_created) >= from && Number(t.date_created) <= started + CREATE_MATCH_AFTER_MS && !bound.has(String(t.id))) hits.push(t); });
    if (!tasks.length || body.last_page !== false) break;
  }
  return hits.length === 1 ? hits[0] : null;
}
/* Completes an uncertain request with a task that exists in ClickUp. Fields the interrupted request may not have written are
   compared with the task and reported, so they can be saved on the real record. */
async function finishFromTask(env, ctx, bucket, key, rec, etag, requestId, taskId) {
  const raw = await clickupFetch(env, `/task/${encodeURIComponent(taskId)}`);
  if (!raw || !(await taskInScope(env, raw))) throw new WorkerError(400, "OUT_OF_LIST", "That task is not in the configured ClickUp List.");
  const after = await normalizeTaskForWrite(env, raw), { defsInfo, marketers } = await loadWriteDefs(env), map = writeFieldMap(defsInfo);
  const saved = [], failed = [];
  for (const [k, value] of Object.entries(rec.changes || {})) {
    if (value === null || value === "" || (Array.isArray(value) && !value.length)) continue;
    if (sameFieldValue(k, map[k] ? defsInfo.defs[map[k]] : null, currentTaskFieldValue(after, k), value, { marketers, byDay: true })) saved.push(k);
    else failed.push({ field: k, code: "NOT_CONFIRMED", error: "Not confirmed on the ClickUp task." });
  }
  let item = null; try { item = await buildDetailItem(after, env); } catch (err) {}
  const result = { success: !failed.length, partial: failed.length > 0, created: true, reconciled: true, taskId: String(taskId), task: item, saved, failed, writeEnabled: true };
  await writeState(bucket, key, Object.assign({}, rec, { state: "completed", taskId: String(taskId), result, reconciled: true, at: new Date().toISOString() }), etag);
  await indexCreate(bucket, requestId, { status: "completed", taskId: String(taskId), result, name: rec.name });
  await applyImmediateWriteCache(env, bucket, after, ["MY", "SG"].filter((m) => marketUrl(after, m)));
  result.refreshScheduled = scheduleRefreshAfterWrite(env, ctx);
  return result;
}
/* Claims the task name for this request, unless another request with the same name is still unresolved. */
async function claimName(env, bucket, key, rec) {
  const guard = await createNameKey(env, rec.name);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const held = await readState(bucket, guard);
    if (held.data && held.data.request && held.data.request !== key) {
      const other = (await readState(bucket, held.data.request)).data;
      if (unresolvedCreate(other)) return other.state !== "uncertain" && leaseLive(other) ? createInProgress(other, other.requestId) : createUncertain(other, other.requestId);
      // A second submission that arrives just after the first one finished (two tabs, a second device) is the same click.
      if (other && other.state === "completed" && Date.now() - Date.parse(other.at || 0) < CREATE_SAME_NAME_MS) return json({ success: false, code: "CREATE_DUPLICATE_NAME", requestId: other.requestId, taskId: other.taskId, error: `A task with this name was created a moment ago (ClickUp task ${other.taskId}). Open it, or wait a minute before creating another one.` }, 409);
    }
    if (await writeState(bucket, guard, { request: key, at: new Date().toISOString() }, held.etag)) return null;
  }
  return createInProgress(rec, rec.requestId);
}
async function handleTaskCreate(request, env, ctx) {
  /* 2.6.6 §6/§7: administrators keep full creation; verified active marketers may create tasks that are assigned
     to their OWN ClickUp user. This never grants edit rights on existing tasks. */
  const user = await assertCreator(request, env);
  enforceWriteRate(user, "create");
  let body = {}; try { body = await request.json(); } catch (err) { body = {}; }
  const requestId = String(body.requestId || "").trim();
  if (!env.CLICKUP_API_TOKEN || !env.CLICKUP_LIST_ID) throw new WorkerError(503, env.CLICKUP_API_TOKEN ? "LIST_NOT_CONFIGURED" : "TOKEN_NOT_CONFIGURED", "ClickUp is not configured on the Worker.");
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(requestId)) throw new WorkerError(400, "REQUEST_ID_REQUIRED", "A valid request ID is required to create a task, so a repeated submission can never create it twice.");
  const bucket = assetBucket(env);
  if (!bucket) throw guardUnavailable();
  const changes = JSON.parse(JSON.stringify(body.changes && typeof body.changes === "object" ? body.changes : {}));
  /* A marketer can only create a task for themselves: the assignment is derived from the verified Cloudflare
     Access identity on the SERVER, never from the browser profile and never from the request body. */
  if (user.role === "marketer") {
    /* 2.6.6b §3: strict server-side field allowlist for marketer creation. Any protected, administrative,
       production or unknown field is rejected with 403 FORBIDDEN_CREATE_FIELD — never silently accepted. */
    const forbidden = Object.keys(changes).filter((k) => changes[k] !== undefined && !MARKETER_CREATE_FIELDS.has(k));
    if (forbidden.length) throw new WorkerError(403, "FORBIDDEN_CREATE_FIELD", "Marketers cannot set protected field(s) when creating a task: " + forbidden.join(", ") + ".");
    const cfg = await loadMarketerConfig(env, bucket);
    const own = cfg.list.find((m) => m.key === user.marketerKey);
    if (!own || !own.ids || !own.ids.length) throw new WorkerError(403, "MARKETER_MAPPING_MISSING", "Your marketer account is not mapped to a ClickUp user, so a task cannot be assigned to you.");
    const ownSet = new Set(own.ids.map(String));
    if (changes.marketerIds !== undefined) {
      const asked = Array.isArray(changes.marketerIds) ? changes.marketerIds.map((x) => String(x).trim()).filter(Boolean) : [String(changes.marketerIds).trim()].filter(Boolean);
      const foreign = asked.some((val) => !ownSet.has(val) && val.toLowerCase() !== own.key);
      if (foreign || asked.length > ownSet.size) throw new WorkerError(403, "IMPERSONATION_NOT_ALLOWED", "A marketer can only create tasks assigned to their own ClickUp account.");
    }
    changes.marketerIds = own.ids.map(String);
  }
  const key = await createKey(user, requestId), payloadHash = await sha(stableJson(changes));
  const found = await readState(bucket, key), prior = found.data;
  if (prior) {
    if (prior.state === "completed") return prior.payload === payloadHash ? json(prior.result, 201) : requestReused(requestId);
    if (prior.state !== "rejected") {
      if (prior.payload !== payloadHash) return requestReused(requestId);
      if (prior.state !== "uncertain" && leaseLive(prior)) return createInProgress(prior, requestId);
      if (prior.state !== "reserved") return createUncertain(prior, requestId);    // an expired lease proves nothing about ClickUp
    }
  } else {
    const legacy = (((await readState(bucket, KEYS.idempotency)).data || {}).records || {})[requestId];
    if (legacy) return legacy.status === "completed" && legacy.result ? json(legacy.result, 201) : createUncertain(legacy, requestId);
  }
  const { defsInfo } = await loadWriteDefs(env);
  const prepared = await prepareWriteChanges(env, bucket, defsInfo, changes);
  if (!prepared.native.name) throw new WorkerError(400, "NAME_REQUIRED", "Product name is required.");
  await validateWritePeople(env, bucket, prepared.native, prepared.custom);
  let status = null;
  if (prepared.native.status !== undefined) { const statuses = await fetchStatuses(env), hit = statuses.find((x) => normalizeName(x.status) === normalizeName(prepared.native.status)); if (!hit) throw new WorkerError(400, "INVALID_STATUS", "The selected status does not exist in this ClickUp List."); status = hit.status; }
  const hasLinks = prepared.custom.some((c) => (c.key === "my_link" || c.key === "sg_link") && !c.remove);
  if (normStatus(status || "") === "RUNNING" && hasLinks && !body.confirmPublic) throw new WorkerError(428, "CONFIRM_REQUIRED", "This new RUNNING task with a website link will be published to the public catalogue. Confirm to continue.");
  const post = { name: prepared.native.name, custom_item_id: await discoverTaskTypeId(env) };
  if (prepared.native.description !== undefined) post.description = prepared.native.description;
  if (status) post.status = status;
  if (prepared.native.marketerIds && prepared.native.marketerIds.length) post.assignees = prepared.native.marketerIds.map(Number);
  if (prepared.native.priority) post.priority = prepared.native.priority;
  if (prepared.native.start_date) { post.start_date = prepared.native.start_date; post.start_date_time = true; }
  if (prepared.native.due_date) { post.due_date = prepared.native.due_date; post.due_date_time = true; }
  if (prepared.native.tags && prepared.native.tags.length) post.tags = prepared.native.tags;

  /* 1. reserve the request, 2. claim the name, 3. record that ClickUp is about to be called. Any failure stops here. */
  const stamp = () => new Date().toISOString(), lease = () => new Date(Date.now() + CREATE_LEASE_MS).toISOString();
  let rec = { v: 1, requestId, name: prepared.native.name, payload: payloadHash, changes, user: user.email, state: "reserved", at: stamp(), leaseUntil: lease() };
  let etag = await writeState(bucket, key, rec, found.etag);
  if (!etag) return createInProgress(rec, requestId);                // another Worker instance took this request
  const blocked = await claimName(env, bucket, key, rec);
  if (blocked) { try { await writeState(bucket, key, Object.assign({}, rec, { state: "rejected", reason: "SAME_NAME_PENDING" }), etag); } catch (err) {} return blocked; }
  rec = Object.assign({}, rec, { state: "executing", executingAt: stamp(), at: stamp(), leaseUntil: lease() });
  etag = await writeState(bucket, key, rec, etag);
  if (!etag) return createInProgress(rec, requestId);
  await indexCreate(bucket, requestId, { status: "in_progress", uncertain: true, reason: "EXECUTING", name: rec.name, taskId: null, result: null });

  let created = null;
  try { created = await clickupRequest(env, `/list/${encodeURIComponent(String(env.CLICKUP_LIST_ID))}/task`, { method: "POST", body: post }); }
  catch (err) {
    const upstream = err && err.upstream;
    if (upstream >= 400 && upstream < 500 && upstream !== 408) {     // ClickUp refused: nothing was created
      try { await writeState(bucket, key, Object.assign({}, rec, { state: "rejected", reason: err.code, at: stamp() }), etag); } catch (e) {}
      await indexCreate(bucket, requestId, null);
      throw err;
    }
    await markUncertain(bucket, key, rec, etag, requestId, err && err.code);
    throw err;
  }
  if (!created || !created.id) { await markUncertain(bucket, key, rec, etag, requestId, "NO_TASK_ID"); throw new WorkerError(502, "CLICKUP_CREATE_FAILED", "ClickUp did not return the created task."); }

  /* 4. record the task ID before anything else can fail. If storage refuses, the record stays "executing": never re-sent. */
  const taskId = String(created.id);
  const pending = prepared.custom.filter((c) => !c.remove).map((c) => ({ field: c.key, code: "NOT_CONFIRMED", error: "Not confirmed yet." }));
  rec = Object.assign({}, rec, { state: "completed", taskId, at: stamp(), result: { success: !pending.length, partial: pending.length > 0, created: true, taskId, saved: [], failed: pending, writeEnabled: true } });
  let recorded = null;
  for (let attempt = 0; attempt < 3 && !recorded; attempt += 1) {
    try { recorded = await writeState(bucket, key, rec, etag); } catch (err) { await sleep(80); }
  }
  await indexCreate(bucket, requestId, { status: "completed", taskId, result: rec.result, name: rec.name });

  const saved = Object.keys(prepared.native).filter((k) => prepared.native[k] !== undefined), failed = [];
  for (const w of prepared.custom) {
    try {
      if (w.remove) await clickupRequest(env, `/task/${encodeURIComponent(taskId)}/field/${encodeURIComponent(w.field.id)}`, { method: "DELETE" });
      else await writeCustomField(env, taskId, w, []);
      saved.push(w.key);
    } catch (err) { memoClear("write-defs"); failed.push({ field: w.key, code: err instanceof WorkerError ? err.code : "WRITE_FAILED", error: err instanceof WorkerError ? err.message : "Write failed." }); }
  }
  let after = null, taskItem = null;
  try { const raw = await clickupFetch(env, `/task/${encodeURIComponent(taskId)}`); after = await normalizeTaskForWrite(env, raw); taskItem = await buildDetailItem(after, env); } catch (err) {}
  // The new task is readable now, and its links are verified and searched for a hero ahead of the normal order.
  if (after) await applyImmediateWriteCache(env, bucket, after, ["MY", "SG"].filter((m) => marketUrl(after, m)));
  const partial = failed.length > 0;
  const result = { success: !partial, partial, created: true, taskId, task: taskItem, saved, failed, writeEnabled: true, refreshScheduled: scheduleRefreshAfterWrite(env, ctx) };
  if (recorded) { try { await writeState(bucket, key, Object.assign({}, rec, { result }), recorded); } catch (err) {} await indexCreate(bucket, requestId, { status: "completed", taskId, result, name: rec.name }); }
  await appendActivity(env, { kind: partial ? "task.create.partial" : "task.created", actor: { name: user.name, email: user.email, role: user.role }, taskId, taskName: prepared.native.name, fields: saved, failedFields: failed.map((f) => f.field), changes: saved.map((k) => ({ field: k, previousValue: null, newValue: auditPreview(changes[k]) })), result: partial ? "partial" : "success" });
  return json(result, partial ? 207 : 201);
}
/* Administrator reconciliation of an uncertain create: search ClickUp again, link an existing task, or record that the task
   was not created (only after a settling time, and only if the search still finds nothing). */
async function handleTaskCreateResolve(request, env, ctx) {
  const user = await assertWriter(request, env);
  if (user.role !== "admin") throw new WorkerError(403, "CREATE_NOT_ALLOWED", "Only authorized administrators can reconcile a task creation.");
  enforceWriteRate(user, "resolve");
  let body = {}; try { body = await request.json(); } catch (err) { body = {}; }
  const requestId = String(body.requestId || "").trim(), action = String(body.action || "check");
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(requestId) || ["check", "link", "not_created"].indexOf(action) < 0) throw new WorkerError(400, "INVALID_REQUEST", "A request ID and a valid action are required.");
  const bucket = assetBucket(env);
  if (!bucket) throw guardUnavailable();
  const key = await createKey(user, requestId), found = await readState(bucket, key);
  let rec = found.data;
  if (!rec) {
    const legacy = (((await readState(bucket, KEYS.idempotency)).data || {}).records || {})[requestId];
    if (!legacy) throw new WorkerError(404, "REQUEST_NOT_FOUND", "There is no task creation with this request ID.");
    if (legacy.status === "completed" && legacy.result) return json(legacy.result, 200);
    rec = { requestId, name: legacy.name || "", state: "uncertain", at: legacy.at, reason: legacy.reason || null, taskId: legacy.taskId || null, changes: {} };
  }
  if (rec.state === "completed") return json(rec.result, 200);
  const notCreated = () => json({ success: true, state: "rejected", requestId, message: "Nothing was created for this request. It can be sent again." }, 200);
  if (rec.state === "rejected") return notCreated();
  if (rec.state !== "uncertain" && leaseLive(rec)) return createInProgress(rec, requestId);
  let taskId = action === "link" ? String(body.taskId || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80) : rec.taskId || null;
  if (action === "link" && !taskId) throw new WorkerError(400, "TASK_REQUIRED", "Enter the ClickUp task ID to link.");
  if (!taskId) { if (!rec.name) return createUncertain(rec, requestId); const hit = await findCreatedTask(env, bucket, rec); taskId = hit ? String(hit.id) : null; }
  const actor = { name: user.name, email: user.email, role: user.role };
  if (taskId) {
    const result = await finishFromTask(env, ctx, bucket, key, rec, found.etag, requestId, taskId);
    await appendActivity(env, { kind: "task.create.reconciled", actor, taskId, taskName: rec.name, fields: result.saved, failedFields: result.failed.map((f) => f.field), changes: [], result: result.partial ? "partial" : "success" });
    return json(result, 200);
  }
  if (action !== "not_created") return createUncertain(rec, requestId);
  if (Date.now() - Date.parse(rec.executingAt || rec.at || 0) < CREATE_SETTLE_MS) return json({ success: false, code: "CREATE_TOO_RECENT", requestId, error: "The attempt is less than two minutes old. ClickUp may still be working on it; check again shortly." }, 409);
  if (!(await writeState(bucket, key, Object.assign({}, rec, { state: "rejected", reason: "CONFIRMED_NOT_CREATED", resolvedBy: user.email, at: new Date().toISOString() }), found.etag))) return createInProgress(rec, requestId);
  await indexCreate(bucket, requestId, null);
  await appendActivity(env, { kind: "task.create.not_created", actor, taskId: null, taskName: rec.name, fields: [], changes: [], result: "success" });
  return notCreated();
}
/* 2.6.0 — ROOT CAUSE of "tasks cannot be edited": most products are Tasks in Multiple Lists. Their HOME list is another list
   and they were ADDED to the configured one (on the real list only about 1 in 9 tasks has it as home list), but only the home
   list was checked, so ClickUp edits were refused with OUT_OF_LIST for nearly every product.
   A task is in scope when the configured list is its home list or one of its locations, or when FlipHub's snapshot holds it
   (the snapshot contains only what ClickUp returned for the configured list). Everything else is still refused. */
async function taskInScope(env, raw) {
  const list = String(env.CLICKUP_LIST_ID);
  if (raw.list && String(raw.list.id) === list) return true;
  if ((Array.isArray(raw.locations) ? raw.locations : []).some((l) => l && String(l.id) === list)) return true;
  try { return Boolean(await getTaskRecord(env, String(raw.id))); } catch (err) { return false; }
}
/* ClickUp validates a status against the task's home list. */
async function statusesForTask(env, homeList) {
  if (homeList && homeList !== String(env.CLICKUP_LIST_ID)) { try { const own = await fetchStatuses(env, homeList); if (own.length) return own; } catch (err) {} }
  return fetchStatuses(env);
}
async function handleTaskUpdate(request, env, ctx) {
  const user = await assertWriter(request, env);
  enforceWriteRate(user, "update");
  let body = {}; try { body = await request.json(); } catch (err) { body = {}; }
  const taskId = String(body.taskId || "").replace(/[^0-9A-Za-z_-]/g, "").slice(0, 80);
  if (!taskId) throw new WorkerError(400, "TASK_REQUIRED", "A ClickUp task ID is required.");
  const raw = await clickupFetch(env, `/task/${encodeURIComponent(taskId)}`);
  if (!raw || String(raw.id) !== taskId) throw new WorkerError(404, "CLICKUP_NOT_FOUND", "The ClickUp task was not found.");
  const homeList = raw.list && raw.list.id !== undefined ? String(raw.list.id) : "";
  if (!(await taskInScope(env, raw))) throw new WorkerError(403, "OUT_OF_LIST", "This task is not in the configured ClickUp List and cannot be edited from FlipHub.");
  const bucket = assetBucket(env);
  const { defsInfo, defs, marketers } = await loadWriteDefs(env);
  const tz = Math.max(-840, Math.min(840, Number.isFinite(Number(body.tzOffset)) ? Number(body.tzOffset) : 480));
  const before = normalizeTask(raw, { env, defs, htmlOrderFormId: defsInfo.htmlOrderFormId, requestSampleId: defsInfo.requestSampleId || null, contentBriefId: defsInfo.contentBriefId || null, shopeeId: defsInfo.shopeeId || null, extraIds: defsInfo.extraIds || {}, marketers });
  if (!canEditSpecificTask(user, env, before)) throw new WorkerError(403, "TASK_OWNERSHIP_REQUIRED", "You do not have permission to edit this ClickUp task.");
  const changes = body.changes && typeof body.changes === "object" ? body.changes : {};
  if (!Object.keys(changes).length) throw new WorkerError(400, "NOTHING_TO_UPDATE", "No changes were supplied.");
  const allowedKeys = roleAllowedWriteKeys(user.role, env);
  if (allowedKeys) {
    for (const key of Object.keys(changes)) {
      if (!allowedKeys.has(key)) throw new WorkerError(403, "FIELD_FORBIDDEN", `Your role (${user.role}) cannot edit field "${key}".`);
    }
  }
  /* 2.5.0 (corrected): an ALREADY-APPLIED change is not a conflict.
     A = value when editing began (baseValues), B = authoritative ClickUp value now, C = proposed value.
       B === C            => already applied: report it, write nothing, never answer 409.
       A !== B && B !== C => genuine conflict, still reported below with all three values.
     Previously a field whose remote value already equalled the proposal (e.g. HTML Order Form stored as the
     string "true" against a proposed boolean true) was reported as CONFLICT, blocking legitimate saves. */
  const alreadyApplied = [];
  const declaredBase = body.baseValues && typeof body.baseValues === "object" ? body.baseValues : null;
  const fieldIds = writeFieldMap(defsInfo), defOf = (key) => (fieldIds[key] ? defsInfo.defs[fieldIds[key]] || null : null);
  if (declaredBase) {
    for (const key of Object.keys(changes)) {
      if (!Object.prototype.hasOwnProperty.call(declaredBase, key)) continue;
      if (sameFieldValue(key, defOf(key), currentTaskFieldValue(before, key), changes[key], { marketers, tz, byDay: true })) alreadyApplied.push(key);
    }
  }
  if (alreadyApplied.length) alreadyApplied.forEach((key) => { delete changes[key]; });
  if (!Object.keys(changes).length) {
    let unchangedItem = null;
    try { unchangedItem = await buildDetailItem(before, env); } catch (err) {}
    return json({ success: true, partial: false, unchanged: true, alreadyApplied, saved: [], failed: [], conflicts: [], taskId, task: unchangedItem, writeEnabled: true }, 200);
  }
  // Per-field conflict detection when baseValues is provided; fallback to task-level baseUpdatedAt.
  if (body.baseValues && typeof body.baseValues === "object" && !body.resolveConflicts) {
    const conflicts = [];
    for (const key of Object.keys(changes)) {
      if (!Object.prototype.hasOwnProperty.call(body.baseValues, key)) continue;
      const remoteVal = currentTaskFieldValue(before, key);
      if (!sameFieldValue(key, defOf(key), body.baseValues[key], remoteVal, { marketers, tz })) {
        const def = defOf(key);
        conflicts.push({ field: key, label: (def && def.name) || key, originalValue: auditPreview(body.baseValues[key]), remoteValue: auditPreview(remoteVal), proposedValue: auditPreview(changes[key]) });
      }
    }
    if (conflicts.length) {
      let latest = null; try { latest = await buildDetailItem(before, env); } catch (err) {}
      return json({ success: false, code: "CONFLICT", error: "One or more fields changed in ClickUp while you were editing.", conflicts, latestUpdatedAt: raw.date_updated || null, task: latest }, 409);
    }
  } else if (!body.inline && body.baseUpdatedAt !== undefined && body.baseUpdatedAt !== null && body.baseUpdatedAt !== "" && !body.resolveConflicts && updatedValueMs(body.baseUpdatedAt) !== updatedValueMs(raw.date_updated)) {
    let latest = null; try { latest = await buildDetailItem(before, env); } catch (err) {}
    return json({ success: false, code: "CONFLICT", error: "This task changed in ClickUp since it was loaded. Reload it before saving.", conflicts: Object.keys(changes).map((k) => ({ field: k, label: k, originalValue: null, remoteValue: auditPreview(currentTaskFieldValue(before, k)), proposedValue: auditPreview(changes[k]) })), latestUpdatedAt: raw.date_updated || null, task: latest }, 409);
  }
  const prepared = await prepareWriteChanges(env, bucket, defsInfo, changes);
  await validateWritePeople(env, bucket, prepared.native, prepared.custom);
  let status = null;
  if (prepared.native.status !== undefined) { const statuses = await statusesForTask(env, homeList), hit = statuses.find((x) => normalizeName(x.status) === normalizeName(prepared.native.status)); if (!hit) throw new WorkerError(400, "INVALID_STATUS", "The selected status does not exist in this task's ClickUp List."); status = hit.status; prepared.native.status = hit.status; }
  const beforeRunning = normStatus(before.status) === "RUNNING";
  const afterStatus = status || before.status;
  const publicKeys = prepared.changedKeys.filter((k) => k === "status" || k === "my_link" || k === "sg_link");
  const publicAffecting = publicKeys.length > 0 && (beforeRunning || normStatus(afterStatus) === "RUNNING");
  if (publicAffecting && !body.confirmPublic) throw new WorkerError(428, "CONFIRM_REQUIRED", "This change can publish, archive or unpublish the product in the public catalogue. Confirm to continue.");
  const nativePatch = {};
  ["name", "description", "status", "priority"].forEach((k) => { if (prepared.native[k] !== undefined) nativePatch[k] = prepared.native[k]; });
  if (prepared.native.start_date !== undefined) { nativePatch.start_date = prepared.native.start_date; if (prepared.native.start_date) nativePatch.start_date_time = true; }
  if (prepared.native.due_date !== undefined) { nativePatch.due_date = prepared.native.due_date; if (prepared.native.due_date) nativePatch.due_date_time = true; }
  if (prepared.native.marketerIds !== undefined) {
    const current = (raw.assignees || []).map((a) => String(a.id));
    const add = prepared.native.marketerIds.filter((id) => current.indexOf(id) < 0).map(Number);
    const rem = current.filter((id) => prepared.native.marketerIds.indexOf(id) < 0).map(Number);
    if (add.length || rem.length) nativePatch.assignees = {}; if (add.length) nativePatch.assignees.add = add; if (rem.length) nativePatch.assignees.rem = rem;
  }
  const saved = [], failed = [];
  if (Object.keys(nativePatch).length) {
    try {
      await clickupRequest(env, `/task/${encodeURIComponent(taskId)}`, { method: "PUT", body: nativePatch });
      Object.keys(nativePatch).forEach((k) => { if (k !== "start_date_time" && k !== "due_date_time") saved.push(k === "assignees" ? "marketerIds" : k); });
    } catch (err) {
      if (err instanceof WorkerError && (err.code === "CLICKUP_WRITE_FORBIDDEN" || err.code === "CLICKUP_RATE_LIMITED" || err.code === "CLICKUP_TIMEOUT")) throw err;
      const code = err instanceof WorkerError ? err.code : "WRITE_FAILED";
      const message = err instanceof WorkerError ? err.message : "Native task update failed.";
      Object.keys(nativePatch).filter((k) => k !== "start_date_time" && k !== "due_date_time").forEach((k) => {
        failed.push({ field: k === "assignees" ? "marketerIds" : k, code, error: message });
      });
    }
  }
  if (prepared.native.tags !== undefined) {
    const beforeTags = new Set((before.tags || []).map((t) => t.toLowerCase()));
    const afterTags = new Set(prepared.native.tags.map((t) => t.toLowerCase()));
    const toAdd = prepared.native.tags.filter((t) => !beforeTags.has(t.toLowerCase()));
    const toRem = (before.tags || []).filter((t) => !afterTags.has(t.toLowerCase()));
    let tagFailed = false;
    for (const tag of toAdd) {
      try { await clickupRequest(env, `/task/${encodeURIComponent(taskId)}/tag/${encodeURIComponent(tag)}`, { method: "POST" }); }
      catch (err) { tagFailed = true; failed.push({ field: "tags", code: err instanceof WorkerError ? err.code : "WRITE_FAILED", error: err instanceof WorkerError ? err.message : "Tag add failed." }); }
    }
    for (const tag of toRem) {
      try { await clickupRequest(env, `/task/${encodeURIComponent(taskId)}/tag/${encodeURIComponent(tag)}`, { method: "DELETE" }); }
      catch (err) { tagFailed = true; failed.push({ field: "tags", code: err instanceof WorkerError ? err.code : "WRITE_FAILED", error: err instanceof WorkerError ? err.message : "Tag remove failed." }); }
    }
    if (!tagFailed) saved.push("tags");
  }
  for (const w of prepared.custom) {
    try {
      const held = ((raw.custom_fields || []).find((f) => f.id === w.field.id) || {}).value;
      if (w.remove) await clickupRequest(env, `/task/${encodeURIComponent(taskId)}/field/${encodeURIComponent(w.field.id)}`, { method: "DELETE" });
      else await writeCustomField(env, taskId, w, Array.isArray(held) ? held.map((u) => (u && typeof u === "object" ? u.id : u)) : []);
      saved.push(w.key);
    } catch (err) { failed.push({ field: w.key, code: err instanceof WorkerError ? err.code : "WRITE_FAILED", error: err instanceof WorkerError ? err.message : "Write failed." }); }
  }
  let after = null, verifyError = null, taskItem = null;
  try { const freshRaw = await clickupFetch(env, `/task/${encodeURIComponent(taskId)}`); after = await normalizeTaskForWrite(env, freshRaw); taskItem = await buildDetailItem(after, env); }
  catch (err) { verifyError = err instanceof WorkerError ? err.code : "VERIFY_FAILED"; }
  const urlChangedMarkets = [];
  if (prepared.changedKeys.includes("my_link") && saved.includes("my_link")) urlChangedMarkets.push("MY");
  if (prepared.changedKeys.includes("sg_link") && saved.includes("sg_link")) urlChangedMarkets.push("SG");
  LIVE.cache.delete(taskId);
  if (after) { LIVE.cache.set(taskId, { at: Date.now(), task: after }); await applyImmediateWriteCache(env, bucket, after, urlChangedMarkets); taskItem = taskItem && Object.assign(taskItem, { can_manage_hero: canManageHero(user, after), can_edit_task: canEditSpecificTask(user, env, after) }); }
  const partial = failed.length > 0 || Boolean(verifyError);
  const result = { success: !partial, partial, taskId, task: taskItem, saved, failed, verifyError, latestUpdatedAt: after ? after.date_updated : null, writeEnabled: true, heroRevalidationQueued: urlChangedMarkets, refreshScheduled: scheduleRefreshAfterWrite(env, ctx) };
  const auditChanges = saved.map((k) => ({ field: k, previousValue: auditPreview(currentTaskFieldValue(before, k)), newValue: auditPreview(after ? currentTaskFieldValue(after, k) : changes[k]) }));
  await appendActivity(env, { kind: partial ? "task.update.partial" : "task.updated", actor: { name: user.name, email: user.email, role: user.role }, taskId, taskName: after ? after.name : before.name, fields: saved, failedFields: failed.map((f) => f.field), changes: auditChanges, result: partial ? "partial" : "success" });
  return json(result, partial ? 207 : 200);
}
async function handleHealth(env) {
  const access = getAccessConfig(env);
  const meta = await getMetaCached(env).catch(() => null);
  return json({ success: true, service: SERVICE, version: VERSION, mode: "connected", configured: { clickup: Boolean(env.CLICKUP_API_TOKEN && env.CLICKUP_LIST_ID), access: Boolean(access.teamDomain && access.aud), roles: Boolean(getRoleProfiles(env)), assets: Boolean(env.ASSETS), r2: Boolean(assetBucket(env)), images: Boolean(env.IMAGES), clickupWrite: clickupWriteEnabled(env), clickupWriteRoles: clickupWriteRoles(env), clickupTokenConfigured: Boolean(env.CLICKUP_API_TOKEN && env.CLICKUP_LIST_ID), autoHero: autoHero.health(env) }, snapshot: { ready: Boolean(meta && meta.version), syncedAt: meta && meta.syncedAt || null }, time: new Date().toISOString() }, 200);
}
async function assertSafeRequestOrigin(request) {
  const method = String(request.method || "GET").toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;
  const origin = String(request.headers.get("Origin") || "").trim();
  const site = String(request.headers.get("Sec-Fetch-Site") || "").toLowerCase();
  if (site && site !== "same-origin" && site !== "none") throw new WorkerError(403, "ORIGIN_NOT_ALLOWED", "Cross-site mutation request rejected.");
  if (origin) {
    let same = false;
    try { same = new URL(origin).origin === new URL(request.url).origin; } catch (err) {}
    if (!same) throw new WorkerError(403, "ORIGIN_NOT_ALLOWED", "Cross-origin mutation request rejected.");
  }
  const ct = String(request.headers.get("Content-Type") || "").toLowerCase();
  if (!origin && ct && !ct.includes("application/json") && !ct.includes("multipart/form-data")) {
    if (!request.headers.get("Cf-Access-Jwt-Assertion")) throw new WorkerError(403, "ORIGIN_NOT_ALLOWED", "Form submissions require a same-origin browser request.");
  }
}
async function authed(request, env, roles) {
  const auth = await authorize(request, env, roles || ALLOWED_ROLES);
  if (!auth.ok) throw new WorkerError(auth.status, auth.code, auth.error);
  return auth.user;
}
async function handleMe(request, env) {
  const user = await authed(request, env);
  return json({ success: true, user: { email: user.email, name: user.name, role: user.role, marketerKey: user.marketerKey, teamMemberKey: user.teamMemberKey, canWrite: canWriteClickUp(user, env), canCreateTask: canCreateClickUp(user, env), createReason: createReason(user, env), source: "cloudflare-access" } }, 200);
}
async function handleVersion(request, env, ctx) {
  const user = await authed(request, env);
  assertRecordRoleMapping(user);
  const meta = await getMetaCached(env);
  if (meta && meta.version) maybeBackgroundRefresh(env, ctx, meta);
  else if (ctx && ctx.waitUntil && Date.now() - lastBackgroundTrigger > 30000) { lastBackgroundTrigger = Date.now(); ctx.waitUntil(runTick(env, { source: "first-request" }).catch(() => {})); }
  return json({ success: true, meta: publicMeta(meta, env, viewKeyFor(user)) }, 200);
}
async function handleSnapshot(request, env, ctx, url) {
  const user = await authed(request, env);
  assertRecordRoleMapping(user);
  const meta = await ensureMeta(env, ctx);
  if (!meta) return jsonError(503, "SNAPSHOT_INITIALIZING", "The first ClickUp snapshot is being prepared. FlipHub will retry automatically.", { "Retry-After": "10" });
  const pub = publicMeta(meta, env, viewKeyFor(user));
  if (url.searchParams.get("since") && url.searchParams.get("since") === pub.version) return json({ success: true, unchanged: true, meta: pub }, 200);
  const text = await getViewText(env, user, meta);
  return new Response(`{"success":true,"meta":${JSON.stringify(pub)},"view":${text}}`, { status: 200, headers: securityHeaders({ "Content-Type": "application/json; charset=utf-8" }) });
}
/* ---------------- 2.6.7 live task read ----------------
   The open task is read from ClickUp itself, never from the R2 snapshot. Access login, role mapping and the task permission are
   checked on every request; the ClickUp token stays here. One short-lived copy per task is shared by everybody who has it open,
   and the number of ClickUp reads is bounded per Worker instance. */
const LIVE = { cache: new Map(), inflight: new Map(), stamps: [], cooldownUntil: 0 };
const LIVE_FRESH_MS = 2000, LIVE_PARALLEL = 4, LIVE_TIMEOUT_MS = 8000;
function liveBusy(ms, code, message) { return Object.assign(new WorkerError(429, code, message), { retryAfterMs: Math.max(1000, Math.round(ms)) }); }
async function readLiveTask(env, ctx, taskId, afterMs) {
  const now = Date.now(), hit = LIVE.cache.get(taskId);
  if (hit && now - hit.at < LIVE_FRESH_MS && (hit.task.updated_ms || 0) >= afterMs) return hit;
  for (const [k, v] of LIVE.inflight) if (now - v.at > LIVE_TIMEOUT_MS + 4000) LIVE.inflight.delete(k);      // the request that started it was cancelled
  const running = LIVE.inflight.get(taskId);
  if (running) return running.job;
  if (now < LIVE.cooldownUntil) throw liveBusy(LIVE.cooldownUntil - now, "RATE_LIMITED", "ClickUp rate limit reached. Retry shortly.");
  if (LIVE.inflight.size >= LIVE_PARALLEL) throw liveBusy(2000, "LIVE_BUSY", "Too many live reads at once. Retry shortly.");
  LIVE.stamps = LIVE.stamps.filter((t) => now - t < 60000);
  if (LIVE.stamps.length >= numEnv(env, "LIVE_READS_PER_MINUTE", 40, 1, 600)) throw liveBusy(60000 - (now - LIVE.stamps[0]), "LIVE_BUDGET", "The live read budget of this minute is used. Retry shortly.");
  LIVE.stamps.push(now);
  const job = (async () => {
    try {
      const raw = await clickupFetch(env, `/task/${encodeURIComponent(taskId)}`, { retries: 0, timeoutMs: LIVE_TIMEOUT_MS });
      if (!raw || String(raw.id) !== taskId || !(await taskInScope(env, raw))) throw new WorkerError(404, "NOT_FOUND", "Task not found or not permitted for this employee role.");
      const task = await normalizeTaskForWrite(env, raw), known = LIVE.cache.get(taskId);
      // A save that finished while this read was travelling is newer than the answer.
      if (known && (known.task.updated_ms || 0) > (task.updated_ms || 0)) return known;
      const entry = { at: Date.now(), task };
      LIVE.cache.set(taskId, entry);
      if (LIVE.cache.size > 60) LIVE.cache.delete(LIVE.cache.keys().next().value);
      return entry;
    } catch (err) { if (err && err.code === "RATE_LIMITED") LIVE.cooldownUntil = Date.now() + (err.retryAfterMs || 5000); throw err; }
    finally { LIVE.inflight.delete(taskId); }
  })();
  LIVE.inflight.set(taskId, { at: now, job });
  if (ctx && ctx.waitUntil) ctx.waitUntil(job.catch(() => {}));
  return job;
}
async function handleTaskLive(request, env, ctx, url) {
  const user = await authed(request, env);
  assertRecordRoleMapping(user);
  const id = String(url.searchParams.get("id") || "");
  const denied = () => new WorkerError(404, "NOT_FOUND", "Task not found or not permitted for this employee role.");
  const stored = await getTaskRecord(env, id);
  if (stored && !canReadTask(user, stored)) throw denied();
  const live = await readLiveTask(env, ctx, id, Number(url.searchParams.get("after")) || 0);
  if (!canReadTask(user, live.task)) throw denied();          // access can end while the task is open
  if (!stored || (live.task.updated_ms || 0) > (stored.updated_ms || 0)) { const job = rememberWrite(assetBucket(env), live.task); if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job; }
  const item = await buildDetailItem(live.task, env);
  item.can_manage_hero = canManageHero(user, live.task);
  item.can_edit_task = canEditSpecificTask(user, env, live.task);
  return json({ success: true, live: true, source: "clickup", readAt: new Date(live.at).toISOString(), revision: live.task.updated_ms || 0, task: item }, 200);
}
async function handleTaskDetail(request, env, url) {
  const user = await authed(request, env);
  assertRecordRoleMapping(user);
  const id = String(url.searchParams.get("id") || "");
  const task = await getTaskRecord(env, id);
  if (!task || !canReadTask(user, task)) throw new WorkerError(404, "NOT_FOUND", "Task not found or not permitted for this employee role.");
  const meta = await getMetaCached(env);
  const { vIndex, hIndex } = await getIndexesCached(env, meta);
  const item = listItem(task, vIndex, hIndex, env);
  Object.assign(item, { description: task.description || "", product_cost: task.product_cost, remarks: task.remarks, tiktok_link: task.tiktok_link, shopee_link: task.shopee_link || null, content_brief: task.content_brief || null, request_sample: task.request_sample === undefined ? null : task.request_sample, start_date: task.start_date || null, priority: normalizePriority(task.priority), tags: task.tags || [], home_list: task.home_list || null });
  // Someone is looking at this record: move its pending HTTPS check / image import to the front of the queues.
  for (const m of ["MY", "SG"]) {
    const mk = item.markets[m];
    if (mk && mk.url && mk.domain_state === "approved" && (["pending", "retry"].indexOf(mk.verify.status) >= 0 || ["pending", "retry"].indexOf(mk.hero.state) >= 0)) await requestPriority(env, "viewed", `${task.id}::${m}`);
  }
  item.can_manage_hero = canManageHero(user, task);
  item.can_edit_task = canEditSpecificTask(user, env, task);
  if (canManageHero(user, task)) {
    for (const m of ["MY", "SG"]) {
      const entry = hIndex.entries && hIndex.entries[`${task.id}::${m}`];
      if (!entry) continue;
      let candidates = entry.candidates || null;
      if (!candidates && entry.state !== "available") { const rv = (await readJson(assetBucket(env), `state/hero-review/${task.id}-${m}.json`)).data; candidates = rv && rv.candidates || null; }
      item.markets[m].hero.admin = { state: entry.state, reason: entry.reason || null, last_error: entry.last_error || null, last_error_at: entry.last_error_at || null, last_known_good: Boolean(entry.last_known_good), landing_url: entry.landing_url || null, last_success_at: entry.last_success_at || null, attempts: entry.attempts || 0, checked_at: entry.checked_at || null, next_attempt_at: entry.next_attempt_at || null, method: entry.method || null, confidence: Math.round(heroConfidence(entry) * 100) / 100, manual: heroIsManual(entry), suspect: Boolean(entry.suspect), markup_source: entry.markup_source || null, slot: entry.slot || null, source_url: entry.source_url || null, previous_key: entry.previous_key || null, excluded: entry.excluded || 0, candidates, key: entry.key || null, thumb_key: entry.thumb_key || null, size: entry.size || null, format: entry.format || null, width: entry.width || null, height: entry.height || null, hash: entry.hash || null, updated_at: entry.updated_at || null };
    }
  }
  return json({ success: true, task: item, meta: publicMeta(meta, env, viewKeyFor(user)) }, 200);
}
async function handleTasksPage(request, env, ctx, url) {
  const user = await authed(request, env);
  assertRecordRoleMapping(user);
  const raw = url.searchParams.get("page");
  const page = raw === null || raw === "" ? 0 : Number(raw);
  if (!Number.isInteger(page) || page < 0) throw new WorkerError(400, "INVALID_PAGE", "Page must be an integer of 0 or more.");
  const meta = await ensureMeta(env, ctx);
  if (!meta) return jsonError(503, "SNAPSHOT_INITIALIZING", "The first ClickUp snapshot is being prepared.", { "Retry-After": "10" });
  const view = JSON.parse(await getViewText(env, user, meta));
  const slice = view.tasks.slice(page * 100, page * 100 + 100);
  const last = (page + 1) * 100 >= view.tasks.length;
  return json({ success: true, service: SERVICE, mode: "snapshot", page, last_page: last, next_page: last ? null : page + 1, tasks: slice, synced_at: meta.syncedAt, snapshot_version: viewVersionFor(meta, viewKeyFor(user)) }, 200);
}
async function handleMeta(request, env) {
  await authed(request, env);
  const bucket = assetBucket(env);
  const data = bucket ? await memoGet("statuses", 30000, async () => { const d = (await readJson(bucket, KEYS.data)).data; return d ? { statuses: d.statuses || [], syncedAt: d.syncedAt } : null; }) : null;
  const profiles = getRoleProfiles(env) || {};
  const team = Object.values(profiles).map((p) => ({ name: p.name || "Employee", role: normalizeRole(p.role), marketerKey: p.marketerKey || "", teamMemberKey: p.teamMemberKey || "" }));
  return json({ success: true, service: SERVICE, statuses: data ? data.statuses : [], team, definitionsSource: "snapshot", synced_at: data ? data.syncedAt : null }, 200);
}
async function handleSchema(request, env) {
  await authed(request, env, ["admin"]);
  const info = await fetchFieldDefs(env);
  const mapping = { my_link: FIELD_IDS.myLink, sg_link: FIELD_IDS.sgLink, sku: FIELD_IDS.sku, website_assignee: FIELD_IDS.websiteAssignee, product_cost: FIELD_IDS.productCost, state_status: FIELD_IDS.stateStatus, niche: FIELD_IDS.niche, total_variants: FIELD_IDS.totalVariants, tiktok_link: FIELD_IDS.tiktokLink, total_variant_remarks: FIELD_IDS.remarks, pixel_order_form: FIELD_IDS.pixelOrderForm, html_order_form: info.htmlOrderFormId };
  const found = {};
  Object.entries(mapping).forEach(([k, id]) => { found[k] = Boolean(id && info.defs[id]); });
  return json({ success: true, service: SERVICE, field_mapping: mapping, fields_found: found, html_order_form_validated: Boolean(info.htmlOrderFormId), excluded_fields: ["PW", "Username"], sensitive_fields_excluded: true, synced_at: new Date().toISOString() }, 200);
}
async function handleTest(request, env) {
  const user = await authed(request, env);
  const meta = await getMetaCached(env);
  return json({ success: true, service: SERVICE, mode: "connected", role: user.role, clickup_configured: Boolean(env.CLICKUP_API_TOKEN && env.CLICKUP_LIST_ID), snapshot_ready: Boolean(meta && meta.version), access_configured: true, time: new Date().toISOString() }, 200);
}
function publicApprovalEnabled(env) { return Boolean(String(env.PUBLIC_APPROVAL_FIELD_ID || "").trim()); }
async function handlePublicCatalogue(env, ctx) {
  if (!publicApprovalEnabled(env)) return json({ success: true, service: SERVICE, mode: "public", configured: false, publicationApproved: false, count: 0, products: [], partial: false, note: "Public publication is disabled until PUBLIC_APPROVAL_FIELD_ID is configured with a verified ClickUp custom field ID." }, 200);
  const bucket = assetBucket(env);
  const meta = bucket ? await getMetaCached(env) : null;
  if (!meta || !meta.version) { if (ctx && bucket) maybeBackgroundRefresh(env, ctx, meta); return jsonError(503, "SNAPSHOT_INITIALIZING", "The catalogue is being prepared.", { "Retry-After": "15" }); }
  const products = await memoGet(`public:${meta.version}`, 30000, async () => {
    const data = (await readJson(bucket, KEYS.data)).data || { tasks: [] };
    const { vIndex, hIndex } = await getIndexesCached(env, meta);
    return data.tasks.filter((t) => t.public_approved === true && String(t.status).toUpperCase() === "RUNNING").map((t) => {
      const markets = {}, assets = {};
      ["MY", "SG"].forEach((m) => {
        const v = verificationView(t, m, vIndex, env);
        markets[m] = { url: v.https_url || "" };
        const h = heroView(t, m, hIndex, v, env);
        if (h.state === "available") assets[m] = { heroUrl: h.hero_url.replace("/private/", "/public/"), thumbnailUrl: h.thumb_url.replace("/private/", "/public/"), thumbnailKind: h.thumb_kind };
      });
      return { id: t.id, name: t.name, status: "RUNNING", publicApproved: true, markets, assets };
    }).filter((p) => p.markets.MY.url || p.markets.SG.url);
  });
  return json({ success: true, service: SERVICE, mode: "public", configured: true, publicationApproved: true, count: products.length, products, partial: false, synced_at: meta.syncedAt }, 200);
}
async function handleVerifyHttps(request, env, url, ctx) {
  const user = await authed(request, env);
  assertRecordRoleMapping(user);
  const taskId = String(url.searchParams.get("id") || "").replace(/[^A-Za-z0-9_-]/g, "");
  const market = String(url.searchParams.get("market") || "").toUpperCase() === "SG" ? "SG" : "MY";
  const task = await getTaskRecord(env, taskId);
  if (!task || !canReadTask(user, task)) throw new WorkerError(404, "NOT_FOUND", "Task not found or not permitted.");
  const meta = await getMetaCached(env);
  const { vIndex } = await getIndexesCached(env, meta);
  let view = verificationView(task, market, vIndex, env);
  if (url.searchParams.get("refresh") === "1" && user.role === "admin" && marketUrl(task, market)) {
    const check = await verifyHttpsLanding(marketUrl(task, market), env);
    const at = new Date().toISOString();
    const record = { task_id: task.id, market, original_url: marketUrl(task, market), status: check.verified ? "verified" : "retry", verified_url: check.verified ? check.url : null, http_status: check.responseStatus || null, response_ms: check.responseMs, reason: check.verified ? null : check.reason, checked_at: at, attempts: check.verified ? 0 : 1, next_attempt_at: check.verified ? null : new Date(Date.now() + VERIFY_BACKOFF_MS[0]).toISOString() };
    const bucket = assetBucket(env);
    await writeJson(bucket, `verification/${task.id}/${market}.json`, record);
    const idx = await commitIndex(bucket, KEYS.verifyIndex, { [`${task.id}::${market}`]: { original_url: record.original_url, status: record.status, verified_url: record.verified_url, http_status: record.http_status, response_ms: record.response_ms, reason: record.reason, checked_at: at, attempts: record.attempts, next_attempt_at: record.next_attempt_at } }, env);
    view = verificationView(task, market, idx, env);
    if (ctx) ctx.waitUntil(runTick(env, { source: "admin-verify", queuesOnly: true }).catch(() => {}));
  }
  return json({ success: true, verified: Boolean(view.https_url), url: view.https_url, status: view.status, original_scheme: marketUrl(task, market) ? new URL(marketUrl(task, market)).protocol.replace(":", "") : null, reason: view.reason || "", responseStatus: view.http_status || null, responseMs: view.response_ms === undefined ? null : view.response_ms, checkedAt: view.checked_at || null }, 200);
}
async function handleHeroCandidates(request, env, url) {
  const user = await authed(request, env, ["admin", "website_team"]);
  const taskId = String(url.searchParams.get("taskId") || "").replace(/[^A-Za-z0-9_-]/g, "");
  const market = String(url.searchParams.get("market") || "").toUpperCase() === "SG" ? "SG" : "MY";
  const task = await getTaskRecord(env, taskId);
  if (!task || !canManageHero(user, task)) throw new WorkerError(404, "NOT_FOUND", "Task not found or not permitted for this role.");
  if (!heroEligible(env).has(normStatus(task.status)) || isUnbuiltStatus(task.status)) return json({ success: true, candidates: [], pageUrl: "", note: "Hero extraction is not applicable for this task status." }, 200);
  const meta = await getMetaCached(env);
  const { vIndex } = await getIndexesCached(env, meta);
  const v = verificationView(task, market, vIndex, env);
  const rawUrl = marketUrl(task, market);
  const targetUrl = v.https_url || (rawUrl && domainStateOf(rawUrl, env) === "approved" ? httpsCandidateFrom(rawUrl, env) : null);
  if (!targetUrl) return json({ success: true, candidates: [], pageUrl: "", note: "An approved website link is required before candidate lookup." }, 200);
  let page, candidates;
  try { ({ page, candidates } = await discoverHero(targetUrl, env, null)); }
  catch (err) {
    if (err instanceof WorkerError && err.code === "DOMAIN_EXPIRED_PAGE") throw err;
    try { page = await fetchLandingHtml(targetUrl, env); } catch (e2) { throw err instanceof WorkerError ? err : e2; }
    candidates = extractHeroCandidates(page.html || "", page.finalUrl || targetUrl, env);
  }
  return json({ success: true, candidates, pageUrl: page.baseUrl || page.finalUrl || targetUrl, suggestion: chooseHero(candidates).decision, markupSource: page.source || "static-html", note: candidates.length ? "Candidates found on the landing page." : "No hero image candidates were detected on this page." }, 200);
}
async function rebuildViewsLater(env, ctx) {
  memoClear();
  const job = runTick(env, { source: "admin-change", queuesOnly: true, rebuildViews: true }).catch(() => {});
  if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
}
async function handleHeroCache(request, env, ctx) {
  const user = await authed(request, env, ["admin", "website_team"]);
  const bucket = assetBucket(env);
  if (!bucket) return jsonError(501, "R2_NOT_CONFIGURED", "Connect the FLIPHUB_ASSETS R2 binding before importing images.");
  let body;
  try { body = await request.json(); } catch (err) { return jsonError(400, "INVALID_JSON", "Request body must be JSON."); }
  const taskId = String(body.taskId || "").replace(/[^A-Za-z0-9_-]/g, "");
  const market = String(body.market || "").toUpperCase() === "SG" ? "SG" : "MY";
  const imageUrl = String(body.imageUrl || "").trim();
  if (!taskId || !imageUrl) return jsonError(400, "INVALID_REQUEST", "taskId and imageUrl are required.");
  if (!isApprovedImageUrl(imageUrl, env)) return jsonError(400, "INVALID_IMAGE_URL", "Image URL must be an approved HTTPS source.");
  /* 2.6.6 §23: direct image downloads may never point at private, loopback or metadata destinations. */
  if (isUnsafeNetworkHost((() => { try { return new URL(imageUrl).hostname; } catch (err) { return ""; } })())) return jsonError(400, "UNSAFE_IMAGE_URL", "Image URL points at a non-public destination.");
  const task = await getTaskRecord(env, taskId);
  if (!task || !canManageHero(user, task)) throw new WorkerError(404, "NOT_FOUND", "Task not found or not permitted for this role.");
  if (!marketUrl(task, market)) return jsonError(422, "NO_WEBSITE", "Add a MY or SG website URL before selecting an image.");
  const idxPrev = decodeIndex((await readJson(bucket, KEYS.heroIndex)).data, "hero");
  const prevEntry = idxPrev && idxPrev.entries ? idxPrev.entries[`${taskId}::${market}`] : null;
  const stored = await storeHeroImage(env, bucket, taskId, market, imageUrl, marketUrl(task, market), "admin-review", prevEntry, false);
  stored.manual = true; stored.confidence = 1; stored.assessed_at = stored.checked_at;
  stored.previous_key = stored.previous_key || (prevEntry && prevEntry.key ? prevEntry.key : null);
  await commitIndex(bucket, KEYS.heroIndex, { [`${taskId}::${market}`]: stored }, env);
  await appendActivity(env, { kind: "hero.selected", actor: { name: user.name, email: user.email, role: user.role }, taskId, taskName: task.name, fields: [`hero:${market}`], changes: [{ field: `hero:${market}`, previousValue: prevEntry && prevEntry.key ? prevEntry.key : null, newValue: stored.key }], result: "success" });
  await rebuildViewsLater(env, ctx);
  const base = `/api/fh/private/assets/${encodeURIComponent(taskId)}/${market.toLowerCase()}`;
  const v = Date.parse(stored.updated_at);
  return json({ success: true, heroUrl: `${base}/hero?v=${v}`, thumbnailUrl: `${base}/${stored.thumb_key ? "thumbnail" : "hero"}?v=${v}`, thumbnailKind: stored.thumb_key ? "derivative" : "original-fallback", sourceUrl: stored.source_url, format: stored.format, bytes: stored.size, key: stored.key, thumbnailKey: stored.thumb_key, updatedAt: stored.updated_at }, 200);
}
/* Full Asset Library (2.3.2): lists every product-market link with its real image state, storage metadata and
   eligibility-aware statistics. Denominator excludes KILL, REQUEST, PLANNING, IN PLANNING and PENDING FORM. */
async function handleAssetLibrary(request, env) {
  await authed(request, env, ["admin"]);
  const bucket = assetBucket(env);
  if (!bucket) return json({ success: true, assets: [], items: [], stats: null, r2Configured: false, imagesConfigured: Boolean(env.IMAGES) }, 200);
  const meta = await readMeta(bucket);
  const data = await loadFullData(env);
  const vIndex = await loadIndex(bucket, KEYS.verifyIndex, null, env);
  const hIndex = decodeIndex((await readJson(bucket, KEYS.heroIndex)).data, "hero") || { entries: {} };
  const he = heroEligible(env);
  const items = [];
  const stats = { eligibleProducts: 0, productsWithHero: 0, productCoverage: 0, eligibleMarketAssets: 0, withImage: 0, available: 0, lowConfidence: 0, missing: 0, awaitingVerification: 0, recovering: 0, failed: 0, review: 0, notApplicable: 0, coverage: 0, lastBackgroundAssetAt: null };
  const productHas = new Map();
  let lastBgAt = null;
  for (const t of ((data && data.tasks) || [])) {
    const st = normStatus(t.status);
    const eligibleStatus = he.has(st) && !isUnbuiltStatus(t.status);
    for (const m of ["MY", "SG"]) {
      const url = marketUrl(t, m) || "";
      const domState = url ? domainStateOf(url, env) : "missing";
      const verify = verificationView(t, m, vIndex, env);
      const h = heroView(t, m, hIndex, verify, env);
      const e = (hIndex.entries && hIndex.entries[`${t.id}::${m}`]) || null;
      const stored = Boolean(e && e.state === "available" && e.key);
      const oe = (hIndex.entries && hIndex.entries[`${t.id}::${m === "MY" ? "SG" : "MY"}`]) || null;
      const inDenom = eligibleStatus && Boolean(url) && domState === "approved";
      const naReason = inDenom ? null : !url ? "no_url" : (st === "KILL" || st === "KILLED") ? "archived" : isUnbuiltStatus(t.status) ? "unbuilt" : !eligibleStatus ? "status" : domState === "blocked" ? "domain_blocked" : "domain_pending";
      let category = "not_applicable";
      if (inDenom) {
        if (h.state === "available") category = heroWeak(e) ? "low_confidence" : "available";
        else if (h.state === "review") category = "review";
        else if (h.state === "unavailable") category = "failed";
        else if (h.state === "retry" || h.state === "importing") category = "recovering";
        else category = "missing";
        stats.eligibleMarketAssets += 1;
        if (!productHas.has(t.id)) productHas.set(t.id, false);
        if (category === "available" || category === "low_confidence") { stats.withImage += 1; productHas.set(t.id, true); }
        const statKey = { available: "available", low_confidence: "lowConfidence", missing: "missing", awaiting_verification: "awaitingVerification", recovering: "recovering", failed: "failed", review: "review" }[category];
        stats[statKey] += 1;
      } else stats.notApplicable += 1;
      if (e && e.updated_at && (!lastBgAt || e.updated_at > lastBgAt)) lastBgAt = e.updated_at;
      const v = stored ? String(Date.parse(e.updated_at) || 0) : "";
      const base = `/api/fh/private/assets/${encodeURIComponent(t.id)}/${m.toLowerCase()}`;
      items.push({
        taskId: t.id, name: t.name, status: t.status, statusColor: t.status_color || "", market: m, niche: t.niche || "",
        domain: url ? urlInfo(url).host : "", marketers: (t.marketers || []).map((x) => x.name).concat((t.unmapped_assignees || []).map((x) => x.name)),
        websiteUrl: url, domainState: domState, health: verify.status, healthReason: verify.reason || null, healthCategory: verify.category || null,
        inDenominator: inDenom, eligibleStatus, category, naReason, heroState: h.state,
        confidence: stored ? Math.round(heroConfidence(e) * 100) : null, method: (e && e.method) || null, manual: heroIsManual(e), suspect: Boolean(e && e.suspect), sharedFrom: (e && e.shared_from) || null,
        sourceUrl: (e && e.source_url) || null, r2Key: (e && e.key) || null, thumbKey: (e && e.thumb_key) || null, width: (e && e.width) || null, height: (e && e.height) || null, size: (e && e.size) || null, format: (e && e.format) || null,
        storedHeroUrl: stored ? `${base}/hero?v=${v}` : "", thumbUrl: stored ? `${base}/${e.thumb_key ? "thumbnail" : "hero"}?v=${v}` : "",
        lastImport: (e && e.updated_at) || null, lastSuccessAt: (e && (e.last_success_at || e.updated_at)) || null, lastAttemptAt: (e && e.checked_at) || null, lastAssessed: (e && e.assessed_at) || null, attempts: (e && e.attempts) || h.attempts || 0,
        landingUrl: (e && e.landing_url) || (verify && verify.https_url) || null,
        lastKnownGood: Boolean(stored && e && e.last_known_good),
        lastError: (e && e.last_error) || null, lastErrorAt: (e && e.last_error_at) || null,
        failureCategory: failureCategory(h.reason || (e && (e.last_error || e.reason)) || verify.reason || null),
        retryStatus: e && e.state === "importing" ? "active" : (h.next_attempt_at || (e && e.next_attempt_at)) ? "scheduled" : (stored ? "ok" : (e && (e.state === "review" || e.state === "unavailable") ? "needs_attention" : "queued")),
        crossMarketFallback: Boolean(!stored && oe && oe.state === "available" && oe.key && sameWebsite(oe.website_url, marketUrl(t, m === "MY" ? "SG" : "MY"))),
        reason: h.reason || (e && e.reason) || (category === "missing" ? "QUEUED" : null), nextAttemptAt: h.next_attempt_at || (e && e.next_attempt_at) || null,
        altMarketAvailable: !stored && Boolean(oe && oe.state === "available" && oe.key), hasSavedImage: stored
      });
    }
  }
  stats.eligibleProducts = productHas.size;
  stats.productsWithHero = [...productHas.values()].filter(Boolean).length;
  stats.productCoverage = stats.eligibleProducts ? Math.round(stats.productsWithHero / stats.eligibleProducts * 1000) / 10 : 0;
  stats.coverage = stats.eligibleMarketAssets ? Math.round(stats.withImage / stats.eligibleMarketAssets * 1000) / 10 : 0;
  stats.lastBackgroundAssetAt = lastBgAt || (meta && meta.lastTickAt) || null;
  stats.generatedAt = new Date().toISOString();
  const assets = Object.entries(hIndex.entries || {}).filter(([, e]) => e && e.state === "available").map(([k, e]) => {
    const [taskId, market] = k.split("::");
    return { taskId, market, websiteUrl: e.website_url || "", sourceUrl: e.source_url || "", r2Key: e.key, format: e.format || null, size: e.size || null, extractionStatus: e.method || "stored", confidence: Math.round(heroConfidence(e) * 100), lastUpdated: e.updated_at || null, thumbnailKey: e.thumb_key || null, thumbnailKind: e.thumb_key ? "derivative" : "original-fallback" };
  });
  return json({ success: true, assets, items, stats, r2Configured: true, imagesConfigured: Boolean(env.IMAGES), updatedAt: (meta && meta.lastTickAt) || null }, 200);
}
/* Small bounded lists in R2 used to move items to the front of the queues (records being viewed; repairs). */
const priorityWrites = new Map();
async function requestPriority(env, list, key, force) {
  const bucket = assetBucket(env);
  if (!bucket) return;
  const field = list === "repair" ? "repair" : "items";
  const stamp = field + "|" + key;
  if (!force && priorityWrites.has(stamp) && Date.now() - priorityWrites.get(stamp) < 5 * 60000) return;   // per-isolate throttle for passive views only
  priorityWrites.set(stamp, Date.now());
  try {
    await updateJson(bucket, KEYS.priority, () => ({ items: [], repair: [] }), (doc) => {
      const now = Date.now();
      doc[field] = (doc[field] || []).filter((x) => x.key !== key && now - x.at < 24 * 3600000).slice(-39);
      doc[field].push({ key, at: now });
      return true;
    });
  } catch (err) {}
}
/* 2.6.7: internal-only delivery probes. A WeakSet of requests created INSIDE this Worker can never be
   forged by a network client, so the private image route can be exercised without an administrator JWT. */
const INTERNAL_PROBES = new WeakSet();
async function probePrivateAsset(taskId, market, env) {
  const url = new URL(`/api/fh/private/assets/${encodeURIComponent(taskId)}/${String(market).toLowerCase()}/hero`, "https://fliphub.internal");
  const req = new Request(url.toString());
  INTERNAL_PROBES.add(req);
  return handleAssetRequest(req, env, url);
}
async function probePublicImage(pid, env) {
  const url = new URL(`/i/${encodeURIComponent(String(pid || "").replace(/[^A-Za-z0-9]/g, ""))}/hero`, "https://portal.internal");
  return publicWorker.fetch(new Request(url.toString()), env);
}
async function handleAssetRequest(request, env, url) {
  const match = url.pathname.match(/^\/api\/fh\/(private|public)\/assets\/([A-Za-z0-9_-]{1,80})\/(my|sg)\/(hero|thumbnail)$/i);
  if (!match) return jsonError(404, "NOT_FOUND", "Asset not found.");
  const scope = match[1], taskId = match[2], market = match[3].toUpperCase(), kind = match[4].toLowerCase();
  const bucket = assetBucket(env);
  if (!bucket) return jsonError(404, "NOT_FOUND", "Asset not found.");
  const task = await getTaskRecord(env, taskId);
  if (scope === "private") {
    if (!INTERNAL_PROBES.has(request)) {
      const user = await authed(request, env);
      assertRecordRoleMapping(user);
      if (!task || !canReadTask(user, task)) return jsonError(404, "NOT_FOUND", "Asset not found.");
    }
  } else {
    if (!publicApprovalEnabled(env) || !task || task.public_approved !== true || String(task.status).toUpperCase() !== "RUNNING") return jsonError(404, "NOT_FOUND", "Asset not found.");
  }
  const meta = await getMetaCached(env);
  const { hIndex } = await getIndexesCached(env, meta);
  const entry = hIndex.entries && hIndex.entries[`${taskId}::${market}`];
  let object = null, servedEntry = entry, fallbackKind = null, useThumb = false;
  if (entry && entry.state === "available" && entry.key) {
    useThumb = kind === "thumbnail" && Boolean(entry.thumb_key);
    object = useThumb ? await bucket.get(entry.thumb_key) : null;
    if (useThumb && !object) { useThumb = false; object = await bucket.get(entry.key); }
    if (!object) object = await bucket.get(entry.key);
    if (object) {
      const rawBuf = new Uint8Array(await object.arrayBuffer());
      if (rawBuf.byteLength < 64 || !detectImageFormat(rawBuf, "")) {
        object = null; // corrupted R2 bytes: queue repair and try safe same-product fallback
      } else {
        object = Object.assign({}, object, { body: rawBuf });
      }
    }
    if (!object) {
      await requestPriority(env, "repair", `${taskId}::${market}`);
      if (scope === "public" && entry.previous_key) {
        object = await bucket.get(entry.previous_key);
        if (object) { fallbackKind = "previous"; useThumb = false; }
      }
      if (scope === "public" && !object) {
        const otherMarket = market === "MY" ? "SG" : "MY";
        const otherUrl = task && marketUrl(task, otherMarket);
        const otherEntry = hIndex.entries[`${taskId}::${otherMarket}`];
        if (otherUrl && otherEntry && otherEntry.state === "available" && otherEntry.key && sameWebsite(otherEntry.website_url, otherUrl)) {
          object = await bucket.get(otherEntry.thumb_key || otherEntry.key);
          if (object) { fallbackKind = "cross-market"; servedEntry = otherEntry; }
        }
      }
    }
  }
  if (!object) return jsonError(404, entry && entry.key ? "ASSET_MISSING" : "NOT_FOUND", entry && entry.key ? "The stored image is missing and has been queued for repair." : "Asset not found.");
  const contentType = (object.httpMetadata && object.httpMetadata.contentType) || servedEntry.content_type || `image/${servedEntry.format === "jpg" ? "jpeg" : servedEntry.format || "webp"}`;
  const extraHeaders = { "Content-Type": contentType, "Cache-Control": scope === "public" ? "public, max-age=300" : "private, max-age=600", "Content-Disposition": (scope === "private" && url.searchParams.get("download") === "1") ? `attachment; filename="hero-${taskId}-${market.toLowerCase()}.${servedEntry.format || "webp"}"` : "inline", "X-FlipHub-Thumbnail": useThumb ? "derivative" : (kind === "thumbnail" ? "original-fallback" : "original") };
  if (fallbackKind) extraHeaders["X-FlipHub-Fallback"] = fallbackKind;
  return new Response(object.body, { status: 200, headers: securityHeaders(extraHeaders) });
}
function cleanMarketerMappingInput(input) {
  const cleaned = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new WorkerError(400, "INVALID_MAPPING", "Mapping must be an object.");
  for (const marketer of VERIFIED_MARKETERS) {
    if (input[marketer.key] === undefined || input[marketer.key] === null || input[marketer.key] === "") continue;
    const values = (Array.isArray(input[marketer.key]) ? input[marketer.key] : [input[marketer.key]]).flatMap((value) => String(value).split(",")).map((value) => value.trim()).filter(Boolean);
    if (!values.length || values.length > 20 || values.some((value) => !/^\d+$/.test(value))) throw new WorkerError(400, "INVALID_MAPPING", `Invalid ClickUp user ID for ${marketer.name}.`);
    cleaned[marketer.key] = values.length === 1 ? values[0] : values;
  }
  return cleaned;
}
async function handleMarketerMap(request, env, ctx) {
  await authed(request, env, ["admin"]);
  const bucket = assetBucket(env);
  if (request.method === "PUT") {
    if (!bucket) return jsonError(501, "R2_NOT_CONFIGURED", "Connect FLIPHUB_ASSETS or configure MARKETER_USERS_JSON in the dashboard.");
    let body;
    try { body = await request.json(); } catch (err) { return jsonError(400, "INVALID_JSON", "Request body must be JSON."); }
    const mapping = cleanMarketerMappingInput(body.mapping || {});
    const updatedAt = new Date().toISOString();
    await bucket.put(KEYS.marketerMap, JSON.stringify(mapping), { httpMetadata: { contentType: "application/json", cacheControl: "no-store" }, customMetadata: { updatedAt } });
    await patchMeta(bucket, { fullDue: true, nextRetryAt: null });
    memoClear("meta");
    if (ctx) ctx.waitUntil(runTick(env, { source: "marketer-map", force: "full" }).catch(() => {}));
    return json({ success: true, mapping, updatedAt, note: "Saved. A full reconciliation has been scheduled to apply the mapping." }, 200);
  }
  const config = await loadMarketerConfig(env, bucket);
  const data = bucket ? (await readJson(bucket, KEYS.data)).data : null;
  const tasks = data && Array.isArray(data.tasks) ? data.tasks : [];
  const unmapped = new Map();
  let withMarketer = 0, unassigned = 0, onlyUnmapped = 0;
  tasks.forEach((t) => {
    if ((t.marketers || []).length) withMarketer += 1;
    else if ((t.unmapped_assignees || []).length) onlyUnmapped += 1;
    else unassigned += 1;
    (t.unmapped_assignees || []).forEach((a) => { const k = a.id || a.name; const cur = unmapped.get(k) || { id: a.id, name: a.name, tasks: 0 }; cur.tasks += 1; unmapped.set(k, cur); });
  });
  const mapping = {};
  config.list.forEach((m) => { mapping[m.key] = m.ids; });
  return json({ success: true, mapping, verified: VERIFIED_MARKETERS.map((m) => ({ key: m.key, name: m.name, ids: m.ids })), stored: config.storedMapping || {}, conflicts: config.conflicts, stats: { total: tasks.length, matched: withMarketer, unmatched: onlyUnmapped, unassigned }, unresolvedAssignees: [...unmapped.values()].sort((a, b) => b.tasks - a.tasks).slice(0, 50), source: "snapshot", synced_at: data ? data.syncedAt : null, r2Configured: Boolean(bucket) }, 200);
}

/* ======================================================================================================
   2.3 — domain registry, notifications, employee directory, customer view, queue throughput
   ====================================================================================================== */
/* Full task list for administrator endpoints (dataset + change journal). */
async function loadFullData(env) {
  const bucket = assetBucket(env);
  const meta = await readMeta(bucket);
  const tick = { bucket, meta: meta || {}, metaPatch: {}, env };
  return loadData(tick);
}
const DOMAIN_LIST_MAX = 400;
/* Registry of every registered domain found in MY/SG links (state/domains.json). Rebuilt when the data or the
   administrator's decisions change; first/last discovery dates are kept across rebuilds. */
async function domainsPhase(tick) {
  const bucket = tick.bucket;
  const meta = Object.assign({}, tick.meta || {}, tick.metaPatch || {});
  if (!meta.dataVersion) return;
  const read = await readJson(bucket, KEYS.domains);
  const prev = read.data || null;
  if (prev && prev.dataVersion === meta.dataVersion && prev.cfgVersion === domainState.version && prev.builtIn === builtInDomains(tick.env).join(",")) return;
  // Never in the same invocation as a role-view rebuild on a CPU-limited plan: the next run (5 minutes) picks it up.
  if (tick.result.viewsRebuilt && Number.isFinite(tick.limits.cpuBudgetMs)) return;
  if (!canSpend(tick, 2.4)) return;
  const links = await loadLinks(tick);
  if (!links) return;
  spend(tick, links.items.length * 0.002 + 0.3);
  const now = new Date().toISOString();
  const domains = {};
  const seenUrls = new Set();
  const totals = { urls: 0, my: 0, sg: 0, tasksWithLinks: 0 };
  for (const [id, status, , my, sg] of links.items) {
    totals.tasksWithLinks += 1;
    for (const [market, url] of [["MY", my], ["SG", sg]]) {
      if (!url) continue;
      totals[market === "MY" ? "my" : "sg"] += 1;
      const info = urlInfo(url);
      const reg = (info && info.registered) || (info ? info.host : "invalid");
      const d = domains[reg] || (domains[reg] = { domain: reg, urls: 0, my: 0, sg: 0, tasks: 0, running: 0, paused: 0, killed: 0, other: 0, http: 0, https: 0, hosts: {}, taskIds: {} });
      const isNewUrl = !seenUrls.has(url);
      if (isNewUrl) { seenUrls.add(url); totals.urls += 1; d.urls += 1; }
      d[market === "MY" ? "my" : "sg"] += 1;
      if (info && info.protocol === "https") d.https += 1; else d.http += 1;
      if (info && Object.keys(d.hosts).length < 8) d.hosts[info.host] = 1;
      if (!d.taskIds[id]) {
        d.taskIds[id] = 1; d.tasks += 1;
        const st = String(status || "").toUpperCase();
        if (st === "RUNNING") d.running += 1; else if (st === "PAUSE" || st === "PAUSED") d.paused += 1; else if (st === "KILL" || st === "KILLED") d.killed += 1; else d.other += 1;
      }
    }
  }
  const prevDomains = (prev && prev.domains) || {};
  const out = {};
  const builtIn = builtInDomains(tick.env);
  const newlyFound = [];
  for (const reg of Object.keys(domains)) {
    const d = domains[reg]; delete d.taskIds;
    d.hosts = Object.keys(d.hosts);
    const p = prevDomains[reg];
    d.first_seen = (p && p.first_seen) || now;
    d.last_seen = now;
    d.present = true;
    d.built_in = builtIn.indexOf(reg) >= 0;
    d.state = domainStateOfDomain(reg, tick.env);
    if (!p && prev && !d.built_in) newlyFound.push(reg);
    out[reg] = d;
  }
  // Domains that no longer appear in ClickUp stay in the registry (history), marked as not present.
  for (const reg of Object.keys(prevDomains)) if (!out[reg]) out[reg] = Object.assign({}, prevDomains[reg], { present: false, state: domainStateOfDomain(reg, tick.env) });
  const keys = Object.keys(out).sort((a, b) => (out[b].urls || 0) - (out[a].urls || 0)).slice(0, DOMAIN_LIST_MAX);
  const domainsOut = {}; keys.forEach((k) => { domainsOut[k] = out[k]; });
  await writeJson(bucket, KEYS.domains, { schema: 1, dataVersion: meta.dataVersion, cfgVersion: domainState.version, builtIn: builtIn.join(","), builtAt: now, firstBuiltAt: (prev && prev.firstBuiltAt) || now, totals, domains: domainsOut });
  tick.result.domains = keys.length;
  newlyFound.forEach((reg) => note(tick, { kind: "domain_discovered", domain: reg, count: out[reg].urls }));
}
function domainStateOfDomain(reg, env) {
  if (domainState.blocked.indexOf(reg) >= 0) return "blocked";
  if (approvedDomains(env).some((d) => reg === d || reg.endsWith("." + d))) return "approved";
  return "pending";
}

/* ---- notifications (bounded history; generated only from detected changes, never repeated) ---- */
function note(tick, item) { (tick.notes = tick.notes || []).push(item); }
async function flushNotifications(tick) {
  if (!tick.notes || !tick.notes.length) return;
  const at = new Date().toISOString();
  const items = tick.notes.slice(0, 200).map((n, i) => Object.assign({ id: Date.now().toString(36) + i.toString(36) + Math.random().toString(36).slice(2, 5), at }, n));
  await updateJson(tick.bucket, KEYS.notifications, () => ({ startedAt: at, items: [] }), (doc) => {
    doc.startedAt = doc.startedAt || at;
    doc.items = items.concat(doc.items || []).slice(0, 300);
    doc.version = Date.now().toString(36);
    return true;
  });
  tick.metaPatch.notificationsVersion = Date.now().toString(36);
}
const NOTIFY_KINDS = { created: "website_new", status: "status", marketer: "marketer", website: "website_assignee", link: "link" };
function notesFromChanges(tick, changes) {
  for (const c of changes || []) {
    const kind = NOTIFY_KINDS[c.kind];
    if (!kind) continue;
    note(tick, { kind, task_id: c.id, name: c.name, from: c.from || "", to: c.to || "" });
  }
}
async function handleNotifications(request, env) {
  const user = await authed(request, env, ["admin"]);
  const bucket = assetBucket(env);
  const readKey = `state/notification-reads/${viewKeyFor(user)}-${(await sha(String(user.email || ""))).slice(0, 12)}.json`;
  if (request.method === "POST") {
    let body = {}; try { body = await request.json(); } catch (err) {}
    await updateJson(bucket, readKey, () => ({ readAllAt: null, read: [] }), (doc) => {
      if (body.all) { doc.readAllAt = new Date().toISOString(); doc.read = []; }
      else if (typeof body.id === "string") { doc.read = [body.id].concat((doc.read || []).filter((x) => x !== body.id)).slice(0, 300); }
      return true;
    });
  }
  const doc = (await readJson(bucket, KEYS.notifications)).data || { startedAt: null, items: [] };
  const reads = (await readJson(bucket, readKey)).data || { readAllAt: null, read: [] };
  const readSet = new Set(reads.read || []);
  const items = (doc.items || []).map((n) => Object.assign({}, n, { read: readSet.has(n.id) || Boolean(reads.readAllAt && n.at <= reads.readAllAt) }));
  return json({ success: true, startedAt: doc.startedAt || null, unread: items.filter((n) => !n.read).length, items }, 200);
}

/* ---- domain management (administrator) ---- */
async function handleDomains(request, env) {
  const user = await authed(request, env, ["admin"]);
  const bucket = assetBucket(env);
  if (!bucket) throw new WorkerError(503, "R2_NOT_CONFIGURED", "Storage is not configured.");
  await loadDomainConfig(env, true);
  if (request.method === "POST") {
    let body = {}; try { body = await request.json(); } catch (err) {}
    const domain = String(body.domain || "").trim().toLowerCase().replace(/^\*\./, "").replace(/\.$/, "");
    const state = String(body.state || "");
    if (["approved", "pending", "blocked"].indexOf(state) < 0) throw new WorkerError(400, "INVALID_STATE", "State must be approved, pending or blocked.");
    // Only a registered domain (e.g. example.com.my, shop.vercel.app) can be approved: never an IP address, an internal
    // name, a public suffix (com.my) or a subdomain of something else.
    if (!domain || isInternalHost(domain) || registeredDomain(domain) !== domain) throw new WorkerError(400, "INVALID_DOMAIN", "Enter a registered domain such as example.com.my.");
    await updateJson(bucket, KEYS.domainConfig, () => ({ version: "0", domains: {} }), (cfg) => {
      cfg.domains = cfg.domains || {};
      if (state === "pending") delete cfg.domains[domain];
      else cfg.domains[domain] = { state, at: new Date().toISOString(), by: user.name || "admin", note: safeText(body.note, 200) || undefined };
      cfg.version = Date.now().toString(36);
      return true;
    });
    await loadDomainConfig(env, true);
    memoCfg.kinds = null; urlMemos.clear(); memoClear("served:"); memoClear("idx:");
  }
  const reg = (await readJson(bucket, KEYS.domains)).data || { domains: {}, totals: null };
  const meta = await readMeta(bucket);
  const { vIndex } = await getIndexesCached(env, meta);
  const links = (await readJson(bucket, KEYS.links)).data || { items: [] };
  // verification summary per registered domain
  const ver = {};
  for (const [id, , , my, sg] of links.items) {
    for (const [market, url] of [["MY", my], ["SG", sg]]) {
      if (!url) continue;
      const info = urlInfo(url); const regd = (info && info.registered) || (info && info.host) || "invalid";
      const v = ver[regd] || (ver[regd] = { verified: 0, https_original: 0, failed: 0, pending: 0, not_fetched: 0 });
      const st = verificationView({ id, my_link: market === "MY" ? url : null, sg_link: market === "SG" ? url : null, status: "" }, market, vIndex, env).status;
      if (st === "verified") v.verified += 1; else if (st === "https_original") v.https_original += 1; else if (st === "failed") v.failed += 1; else if (st === "domain_pending" || st === "domain_blocked") v.not_fetched += 1; else v.pending += 1;
    }
  }
  const domains = Object.values(reg.domains || {}).map((d) => Object.assign({}, d, { state: domainStateOfDomain(d.domain, env), decision: domainState.decisions[d.domain] || null, verification: ver[d.domain] || null }));
  // decisions for domains not (yet) seen in ClickUp
  Object.keys(domainState.decisions).forEach((k) => { if (!reg.domains || !reg.domains[k]) domains.push({ domain: k, urls: 0, my: 0, sg: 0, tasks: 0, running: 0, paused: 0, killed: 0, other: 0, present: false, state: domainStateOfDomain(k, env), decision: domainState.decisions[k], built_in: false }); });
  return json({ success: true, builtIn: builtInDomains(env), pslVersion: PSL_VERSION, builtAt: reg.builtAt || null, firstBuiltAt: reg.firstBuiltAt || null, totals: reg.totals || null, domains }, 200);
}

/* ---- employee directory (independent of login accounts) ---- */
const DEFAULT_WEBSITE_TEAM = "Hasnul,Adam Iskandar,Nadeel,Farah,Arisha";
function displayPersonName(raw, id, aliases) { return FHPeople.resolve(raw || {}, id, aliases || {}).name; }
async function handlePeople(request, env) {
  const user = await authed(request, env, ["admin"]);
  const bucket = assetBucket(env);
  if (request.method === "PUT") {
    let body = {}; try { body = await request.json(); } catch (err) {}
    const id = String(body.id || "").replace(/[^0-9A-Za-z_-]/g, "").slice(0, 40);
    if (!id) throw new WorkerError(400, "INVALID_ID", "A ClickUp user ID is required.");
    const group = ["website_team", "marketer", "other", ""].indexOf(body.group) >= 0 ? body.group : "";
    await updateJson(bucket, KEYS.people, () => ({ aliases: {} }), (doc) => {
      const migrated = migratePeopleDoc(doc);
      doc.aliases = migrated.doc.aliases || {};
      const rawAlias = safeText(body.alias, 60);
      const alias = rawAlias ? (canonicalTeamName(rawAlias) || rawAlias) : "";
      if (!alias && !group) delete doc.aliases[id];
      else doc.aliases[id] = { alias: alias || undefined, group: group || undefined, at: new Date().toISOString(), by: user.name || "admin" };
      return true;
    });
    memoClear("idx:");
  }
  const rawPeople = (await readJson(bucket, KEYS.people)).data || { aliases: {} };
  const mig = migratePeopleDoc(rawPeople);
  const people = mig.doc;
  if (mig.changed && bucket) {
    try { await updateJson(bucket, KEYS.people, () => ({ aliases: {} }), (d) => { d.aliases = migratePeopleDoc(d).doc.aliases; return true; }); } catch (err) {}
  }
  const data = await loadFullData(env);
  const tasks = (data && data.tasks) || [];
  const knownTeam = knownWebsiteTeamList(env);
  const knownByKey = new Map(knownTeam.map((m) => [m.key, m]));
  const dir = new Map();
  const person = (key, base) => { if (!dir.has(key)) dir.set(key, Object.assign({ key, tasks: 0, websites: 0, running: 0, paused: 0, killed: 0, my: 0, sg: 0, niches: {}, roles: {}, display_names: [], last_updated: null }, base)); return dir.get(key); };
  VERIFIED_MARKETERS.forEach((m) => person("m:" + m.key, { name: m.name, group: "known_marketer", ids: m.ids.slice(), confirmed: true }));
  knownTeam.forEach((m) => person("t:" + m.key, { name: m.name, group: "known_website_team", ids: [], confirmed: true }));
  let unassignedNative = 0, unassignedWebsite = 0;
  const recordName = (p, rawName) => { if (rawName && p.display_names.indexOf(rawName) < 0 && p.display_names.length < 6) p.display_names.push(rawName); };
  const count = (p, t, role) => {
    p.roles[role] = (p.roles[role] || 0) + 1;
    p._ids = p._ids || new Set();
    if (p._ids.has(t.id)) return;                       // one task counted once per person
    p._ids.add(t.id);
    p.tasks += 1;
    const st = normStatus(t.status);
    if (st === "RUNNING") p.running += 1; else if (st === "PAUSE") p.paused += 1; else if (st === "KILL") p.killed += 1;
    if (st !== "KILL" && !isUnbuiltStatus(t.status)) p.built = (p.built || 0) + 1;
    p._urls = p._urls || new Set();
    if (t.my_link) { p.my += 1; p.websites += 1; p._urls.add(websiteKey(t.my_link)); }
    if (t.sg_link) { p.sg += 1; p.websites += 1; p._urls.add(websiteKey(t.sg_link)); }
    if (t.niche) p.niches[t.niche] = (p.niches[t.niche] || 0) + 1;
    if (!p.last_updated || (t.date_updated && t.date_updated > p.last_updated)) p.last_updated = t.date_updated || p.last_updated;
  };
  const resolveWebPerson = (rawName, rawId) => {
    const alias = rawId ? people.aliases[String(rawId)] || null : null;
    if (alias && alias.group === "other") return { key: "w:" + rawId, group: "other", name: alias.alias || rawName || "Unknown", confirmed: false, alias };
    if (alias && alias.group === "marketer") {
      const mMatch = VERIFIED_MARKETERS.find((m) => cleanPersonText(m.name) === cleanPersonText(alias.alias || rawName));
      if (mMatch) return { key: "m:" + mMatch.key, group: "known_marketer", name: mMatch.name, confirmed: true, alias };
      return { key: "u:" + rawId, group: "known_marketer", name: alias.alias || rawName || "Unknown", confirmed: true, alias };
    }
    const targetName = alias && alias.group === "website_team" && alias.alias ? alias.alias : rawName;
    const canon = canonicalTeamEntry(targetName) || canonicalTeamEntry(rawName);
    if (canon && knownByKey.has(canon.key)) return { key: "t:" + canon.key, group: "known_website_team", name: canon.name, confirmed: true, alias };
    if (alias && alias.group === "website_team") return { key: "w:" + (rawId || cleanPersonText(targetName)), group: "known_website_team", name: alias.alias || rawName || "Unknown", confirmed: true, alias };
    return { key: "w:" + (rawId || cleanPersonText(rawName)), group: "other", name: rawName || "Unknown", confirmed: false, alias };
  };
  for (const t of tasks) {
    const native = (t.marketers || []).filter((m) => m.confirmed !== false).map((m) => ({ key: "m:" + m.key, id: m.id, name: m.name, known: true }))
      .concat((t.unmapped_assignees || []).map((u) => ({ key: "u:" + (u.id || cleanPersonText(u.name)), id: u.id, name: u.name, known: false })));
    if (!native.length) unassignedNative += 1;
    for (const a of native) {
      const alias = a.id ? people.aliases[String(a.id)] || null : null;
      if (!a.known) {
        if (alias && alias.group === "website_team") {
          const r = resolveWebPerson(a.name, a.id);
          const p = person(r.key, { name: r.name, group: r.group, ids: [], confirmed: true });
          if (a.id && p.ids.indexOf(String(a.id)) < 0) p.ids.push(String(a.id));
          recordName(p, a.name);
          count(p, t, "assignee");
          continue;
        }
        if (!alias || !alias.group) {
          const canon = canonicalTeamEntry(a.name);
          if (canon && knownByKey.has(canon.key)) {
            const p = person("t:" + canon.key, { name: canon.name, group: "known_website_team", ids: [], confirmed: true });
            if (a.id && p.ids.indexOf(String(a.id)) < 0) p.ids.push(String(a.id));
            recordName(p, a.name);
            count(p, t, "assignee");
            continue;
          }
        }
      }
      const p = person(a.key, { name: displayPersonName(a.name, a.id), group: a.known ? "known_marketer" : (alias && alias.group === "marketer" ? "known_marketer" : "other"), ids: a.id ? [String(a.id)] : [], confirmed: a.known });
      if (alias && !a.known) { p.alias = alias.alias || null; if (alias.group === "marketer") p.group = "known_marketer"; else if (alias.group === "other") p.group = "other"; }
      if (a.id && p.ids.indexOf(String(a.id)) < 0) p.ids.push(String(a.id));
      recordName(p, a.name);
      count(p, t, "assignee");
    }
    const web = t.website_assignees || [];
    if (!web.length) unassignedWebsite += 1;
    for (const w of web) {
      const rawName = w.name || w.username || "Unknown";
      const r = resolveWebPerson(rawName, w.id);
      const p = person(r.key, { name: displayPersonName(rawName, w.id), group: r.group, ids: [], confirmed: r.confirmed });
      if (w.id && p.ids.indexOf(String(w.id)) < 0) p.ids.push(String(w.id));
      recordName(p, rawName);
      if (r.alias && r.group !== "known_website_team") p.alias = r.alias.alias || null;
      count(p, t, "website_assignee");
    }
  }
  const list = [...dir.values()].map((p) => Object.assign(p, {
    niches: Object.entries(p.niches).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n, c]) => ({ niche: n, count: c })),
    employment: p.group === "other" ? "former" : "known_current",
    built: p.built || 0,
    unique_websites: p._urls ? p._urls.size : 0,
    suggestion: p.group === "other" ? suggestKnown((p.display_names && p.display_names[0]) || p.name, knownTeam) : null,
    _ids: undefined, _urls: undefined
  }));
  return json({ success: true, people: list, unassigned: { native: unassignedNative, website: unassignedWebsite }, knownWebsiteTeam: knownTeam.map((m) => m.name), aliases: people.aliases || {} }, 200);
}

/* ---- authenticated Customer View (administrator demonstration; public catalogue rules still apply publicly) ---- */
async function handleCustomerView(request, env) {
  const user = await authed(request, env);
  assertRecordRoleMapping(user);
  const meta = await getMetaCached(env);
  if (!meta || !meta.version) throw new WorkerError(503, "SNAPSHOT_INITIALIZING", "The first snapshot is being prepared.");
  const view = JSON.parse(await getViewText(env, user, meta));
  const products = [];
  for (const t of view.tasks || []) {
    if (String(t.status).toUpperCase() !== "RUNNING") continue;
    const markets = {};
    for (const m of ["MY", "SG"]) {
      const mk = t.markets && t.markets[m];
      if (!mk || !mk.verify || !mk.verify.https_url) continue;   // only approved, HTTPS-confirmed websites
      markets[m] = { url: mk.verify.https_url, embed: mk.verify.embed || null, hero_url: mk.hero && mk.hero.state === "available" ? mk.hero.hero_url : null, thumb_url: mk.hero && mk.hero.state === "available" ? mk.hero.thumb_url : null };
    }
    if (!Object.keys(markets).length) continue;
    // Customer-safe fields only: no employees, SKU, cost, ClickUp IDs or internal notes.
    products.push({ ref: (await sha("c:" + t.id)).slice(0, 12), id: t.id, name: t.name, category: t.niche || null, markets });
  }
  const bucket = assetBucket(env);
  const feed = bucket ? (await readJson(bucket, KEYS.publicCatalogue)).data : null;
  const published = feed && feed.enabled !== false && Array.isArray(feed.products) ? feed.products.length : 0;
  return json({ success: true, mode: "demo", note: "Authenticated demonstration of the customer catalogue. Not public.", count: products.length, products, publishedCount: published, feedUpdatedAt: feed ? feed.updatedAt || null : null, feedGeneration: feed ? feed.generation || null : null }, 200);
}

/* ---- measured queue throughput for remaining-work estimates (no invented estimates) ---- */
async function recordThroughput(tick) {
  const v = tick.result.verified || 0, h = tick.result.heroes || 0;
  const vb = tick.result.verifyBacklog, hb = tick.result.heroBacklog;
  if (!v && !h && !(vb > 0) && !(hb > 0)) return;   // samples when work happened or is waiting (stalled runs become visible)
  await updateJson(tick.bucket, KEYS.throughput, () => ({ samples: [] }), (doc) => {
    const now = Date.now();
    doc.samples = (doc.samples || []).filter((x) => now - x.t < 24 * 3600000).slice(-400);
    doc.samples.push({ t: now, v, h, vb: vb === undefined ? null : vb, hb: hb === undefined ? null : hb });
    if (v || h) doc.lastWorkAt = new Date().toISOString();
    if (h) doc.lastHeroAt = new Date().toISOString();
    return true;
  });
}
function throughputSummary(doc) {
  const samples = (doc && doc.samples) || [];
  if (samples.length < 6) return { enough: false, samples: samples.length };
  const span = (samples[samples.length - 1].t - samples[0].t) / 3600000;
  if (span < 0.5) return { enough: false, samples: samples.length };
  const v = samples.reduce((a, x) => a + x.v, 0), h = samples.reduce((a, x) => a + x.h, 0);
  const last = samples[samples.length - 1];
  const vRate = v / span, hRate = h / span;
  return { enough: true, samples: samples.length, hours: Math.round(span * 10) / 10, verifiedPerHour: Math.round(vRate * 10) / 10, heroesPerHour: Math.round(hRate * 10) / 10,
    verifyBacklog: last.vb, heroBacklog: last.hb,
    verifyHoursLeft: last.vb && vRate > 0 ? Math.round(last.vb / vRate * 10) / 10 : (last.vb ? null : 0),
    heroHoursLeft: last.hb && hRate > 0 ? Math.round(last.hb / hRate * 10) / 10 : (last.hb ? null : 0),
    lastWorkAt: doc.lastWorkAt || null, lastHeroAt: doc.lastHeroAt || null };
}

/* 2.6.0 — HERO COVERAGE. "Usable" means: genuine image stored for the current website, its bytes were validated when it was
   stored, and the rotating R2 check has not reported it missing. RUNNING products and published products are separate
   numbers, and every product without an image carries the reason that has to be solved. */
function coverageReason(t, m, entry, vIndex, env) {
  const v = verificationView(t, m, vIndex, env);
  if (v.status === "domain_pending") return "DOMAIN_NOT_APPROVED";
  if (v.status === "domain_blocked") return "DOMAIN_BLOCKED";
  if (entry && entry.state === "review") return "NEEDS_REVIEW";
  if (entry && (entry.last_error || entry.reason) && (entry.state === "unavailable" || entry.attempts > 0)) return entry.last_error || entry.reason;
  if (v.status === "failed" || v.status === "retry") return v.reason || "WEBSITE_FAILED";
  return "QUEUED";
}
const EXTERNAL_REASON = /^(DOMAIN_EXPIRED_PAGE|WEBSITE_FAILED|ORIGIN_|DNS_|TIMEOUT|TLS_|LANDING_HTTP_|PAGE_NOT_FOUND|AUTOMATION_REFUSED|REDIRECT_|PAGE_DATA_|IMAGE_HTTP_|HTTP_|UNREACHABLE|NETWORK)/;
async function heroCoverageReport(env) {
  const bucket = assetBucket(env), meta = (await readMeta(bucket)) || {};
  const data = await loadFullData(env), { vIndex, hIndex } = await getIndexesCached(env, meta);
  const prio = (await readJson(bucket, KEYS.priority)).data || {}, pub = (await readJson(bucket, KEYS.publicCatalogue)).data || {};
  const broken = new Set((prio.repair || []).filter((x) => x.missing).map((x) => x.key)), eligible = heroEligible(env), now = Date.now();
  const c = { products: 0, markets: 0, usable: 0, missing: 0, suspicious: 0, manual: 0, broken: broken.size, waiting: 0, review: 0, externalFailures: 0, running: 0, runningUsable: 0, reasons: {}, items: [], suspiciousItems: [], nextRetryAt: null };
  for (const t of (data && data.tasks) || []) {
    if (!eligible.has(normStatus(t.status)) || isUnbuiltStatus(t.status) || (!t.my_link && !t.sg_link)) continue;
    const running = normStatus(t.status) === "RUNNING";
    let usable = false, reason = "", market = "", next = null;
    c.products += 1; if (running) c.running += 1;
    for (const m of ["MY", "SG"]) {
      const url = marketUrl(t, m); if (!url) continue;
      c.markets += 1;
      const e = hIndex.entries[`${t.id}::${m}`] || null;
      if (heroUsableFor(e, url) && !broken.has(`${t.id}::${m}`)) {
        usable = true;
        if (heroIsManual(e)) c.manual += 1;
        else if (e.suspect || heroKnownWrong(e) || heroConfidence(e) < 0.55) { c.suspicious += 1; if (c.suspiciousItems.length < 40) c.suspiciousItems.push({ id: t.id, name: t.name, market: m, status: t.status }); }
        continue;
      }
      const r = broken.has(`${t.id}::${m}`) ? "MISSING_R2_OBJECT" : coverageReason(t, m, e, vIndex, env);
      if (!reason || reason === "QUEUED") { reason = r; market = m; next = e && e.next_attempt_at || null; }
    }
    if (usable) { c.usable += 1; if (running) c.runningUsable += 1; continue; }
    c.missing += 1; c.reasons[reason] = (c.reasons[reason] || 0) + 1;
    if (/^(NEEDS_REVIEW|AMBIGUOUS|LOW_CONFIDENCE)$/.test(reason)) c.review += 1; else if (EXTERNAL_REASON.test(reason)) c.externalFailures += 1; else if (!/^DOMAIN_/.test(reason)) c.waiting += 1;
    if (next && Date.parse(next) > now && (!c.nextRetryAt || next < c.nextRetryAt)) c.nextRetryAt = next;
    c.items.push({ id: t.id, name: t.name, status: t.status, market, reason, next_attempt_at: next });
  }
  c.items.sort((a, b) => (normStatus(a.status) === "RUNNING" ? 0 : 1) - (normStatus(b.status) === "RUNNING" ? 0 : 1) || (a.name < b.name ? -1 : 1));
  const stageOf = (r) => {
    if (/^(IMAGE_|INVALID_IMAGE|IMPORT_FAILED)/.test(r)) return "download";
    if (/^(R2_|STORAGE_|WRITE_|MISSING_R2_OBJECT)/.test(r)) return "storage";
    if (/^(NO_CANDIDATES|CLIENT_RENDERED|PAGE_DATA_EMPTY|LOW_CONFIDENCE|AMBIGUOUS|NEEDS_REVIEW)/.test(r)) return "discovery";
    if (EXTERNAL_REASON.test(r)) return "website";
    if (/^DOMAIN_/.test(r)) return "domain";
    return "queue";
  };
  const byStage = { candidateNotDownloaded: 0, downloadedNotStored: 0, staticFailures: 0 }, missingByStatus = {};
  for (const x of c.items) {
    const st = normStatus(x.status); missingByStatus[st] = (missingByStatus[st] || 0) + 1;
    const stg = stageOf(x.reason);
    if (stg === "download") byStage.candidateNotDownloaded += 1;
    else if (stg === "storage") byStage.downloadedNotStored += 1;
    else if (stg === "discovery") byStage.staticFailures += 1;
  }
  const products = Array.isArray(pub.products) ? pub.products : [], queue = meta.heroQueue || {}, every = syncIntervalMs(env);
  const stored = new Set();
  for (const prefix of ["products/", "heroes/"]) { let cursor; for (let i = 0; i < 5; i += 1) { const page = await bucket.list(cursor ? { prefix, limit: 1000, cursor } : { prefix, limit: 1000 }); (page.objects || []).forEach((o) => stored.add(o.key)); if (!page.truncated) break; cursor = page.cursor; } }
  const pubImgsDoc = (await readJson(bucket, KEYS.publicImages)).data || {};
  const manifest = pubImgsDoc.images || {};
  const docGen = typeof pub.generation === "string" ? pub.generation : "";
  const imgGen = typeof pubImgsDoc.generation === "string" ? pubImgsDoc.generation : "";
  const generationMatch = Boolean(pub && pubImgsDoc) && (docGen ? docGen === imgGen : !imgGen);
  const all = (data && data.tasks) || [], day = now - 86400000, recent = (list, field) => Object.values(list || {}).filter((e) => e && Date.parse(e[field] || 0) > day).length;
  const allHeroPairs = Object.entries(hIndex.entries || {});
  const allHeroEntries = allHeroPairs.map((p) => p[1]);
  const heroes = allHeroEntries.filter((e) => e.state === "available");
  const screenshotFallbacks = heroes.filter((e) => String(e.method || "") === "browser-screenshot").length;
  const processing = allHeroEntries.filter((e) => e.state === "importing").length;
  const websiteNotBuilt = all.filter((t) => isUnbuiltStatus(t.status) && !t.my_link && !t.sg_link).length;
  const noValidWebsite = all.filter((t) => eligible.has(normStatus(t.status)) && !isUnbuiltStatus(t.status) && !t.my_link && !t.sg_link).length;

  /* 2.6.6b §4: explicit R2 validation against actual stored objects. */
  const brokenKeys = [];
  let r2Checked = 0, r2Valid = 0;
  for (const [k, e] of allHeroPairs) {
    if (!e || e.state !== "available" || !e.key) continue;
    r2Checked += 1;
    if (stored.has(e.key)) r2Valid += 1;
    else if (brokenKeys.length < 40) { const [tid, mkt] = k.split("::"); brokenKeys.push({ id: tid, market: mkt || "", key: e.key }); }
  }
  const r2Missing = r2Checked - r2Valid;

  /* 2.6.6b §4: explicit public delivery verification — checks generation match, manifest entry, and readable R2 object. */
  const manifestDeliverable = (m) => Boolean(m && (stored.has(m.key) || (m.altKey && stored.has(m.altKey)) || (m.prev && stored.has(m.prev))));
  const withValidR2Hero = new Set();
  for (const [k, e] of allHeroPairs) if (e && e.state === "available" && e.key && stored.has(e.key)) withValidR2Hero.add(k.split("::")[0]);
  const ids = new Map(); for (const t of all) if (normStatus(t.status) === "RUNNING" && withValidR2Hero.has(t.id)) ids.set(await publicPid(t.id), t.id);
  const failedPids = [];
  let verifiedDeliverable = 0;
  for (const p of products) {
    if (!p.image) continue;
    const m = manifest[p.pid];
    if (generationMatch && manifestDeliverable(m)) verifiedDeliverable += 1;
    else if (failedPids.length < 40) failedPids.push({ pid: p.pid, name: p.name || "", reason: !generationMatch ? "GENERATION_MISMATCH" : !m ? "MISSING_MANIFEST_ENTRY" : "MISSING_R2_OBJECT" });
  }
  const awaitingPublication = products.filter((p) => !p.image && ids.has(p.pid)).length;
  const deliveryFailures = products.filter((p) => p.image).length - verifiedDeliverable;

  /* 2.6.6b §4: explicit browser-required tracking and unified recovery stage classification. */
  const browserRequiredItems = [];
  const recoveryStages = {
    pendingInspection: 0, staticExtractionFailed: 0, browserRequired: 0,
    imageRecovered: c.usable, awaitingPublication, manualReviewRequired: 0,
    missingR2Object: r2Missing, publicDeliveryFailed: deliveryFailures,
    externalOriginFailure: 0, noValidWebsite
  };
  const recoveryStageOf = (x, entry) => {
    const r = x.reason || "";
    const br = Boolean((entry && entry.browser_required) || r === "CLIENT_RENDERED");
    if (r === "MISSING_R2_OBJECT") return "missing_r2_object";
    if (br) return "browser_required";
    if (/^(NEEDS_REVIEW|AMBIGUOUS|LOW_CONFIDENCE|VISUAL_)/.test(r)) return "manual_review_required";
    if (EXTERNAL_REASON.test(r)) return "external_origin_failure";
    if (/^(NO_CANDIDATES|PAGE_DATA_EMPTY|IMAGE_|INVALID_IMAGE|IMPORT_FAILED)/.test(r)) return "static_extraction_failed";
    if (/^DOMAIN_/.test(r)) return "no_valid_website";
    return "pending_inspection";
  };
  const taskById = new Map(all.map((t) => [t.id, t]));
  for (const x of c.items) {
    const entry = x.market ? hIndex.entries[`${x.id}::${x.market}`] : null;
    const rs = recoveryStageOf(x, entry);
    x.browserRequired = Boolean((entry && entry.browser_required) || x.reason === "CLIENT_RENDERED");
    x.recoveryStage = rs;
    if (rs === "browser_required") {
      recoveryStages.browserRequired += 1;
      if (browserRequiredItems.length < 60) {
        const tObj = taskById.get(x.id);
        browserRequiredItems.push({ id: x.id, name: x.name, status: x.status, market: x.market || "", landingUrl: tObj && x.market ? (marketUrl(tObj, x.market) || "") : "", reason: x.reason, attempts: (entry && entry.attempts) || 0 });
      }
    } else if (rs === "manual_review_required") recoveryStages.manualReviewRequired += 1;
    else if (rs === "external_origin_failure") recoveryStages.externalOriginFailure += 1;
    else if (rs === "static_extraction_failed") recoveryStages.staticExtractionFailed += 1;
    else if (rs === "no_valid_website") recoveryStages.noValidWebsite += 1;
    else if (rs === "pending_inspection") recoveryStages.pendingInspection += 1;
  }
  const unresolvedItems = c.items.slice(0, 60).map((x) => {
    const tObj = taskById.get(x.id);
    return { id: x.id, name: x.name, status: x.status, market: x.market || "", landingUrl: tObj && x.market ? (marketUrl(tObj, x.market) || "") : "", stage: stageOf(x.reason), recoveryStage: x.recoveryStage || "pending_inspection", browserRequired: Boolean(x.browserRequired), reason: x.reason, next_attempt_at: x.next_attempt_at || null };
  });
  c.items = c.items.slice(0, 60);
  c.unresolvedItems = unresolvedItems;
  c.browserRequired = recoveryStages.browserRequired;
  c.browserRequiredItems = browserRequiredItems;
  c.recoveryStages = recoveryStages;
  c.r2Validation = { checkedObjects: r2Checked, validObjects: r2Valid, missingObjects: r2Missing, brokenKeys };
  c.publicDelivery = {
    publicationEnabled: publicEnabled(env), catalogueGeneration: docGen || null, manifestGeneration: imgGen || null, generationMatch,
    publishedProducts: products.length, publishedWithImage: products.filter((p) => p.image).length, publishedWithoutImage: products.filter((p) => !p.image).length,
    verifiedDeliverable, deliveryFailures, awaitingPublication, failedPids
  };
  c.system = {
    tasks: all.length, productsWithWebsite: all.filter((t) => t.my_link || t.sg_link).length, myWebsites: all.filter((t) => t.my_link).length, sgWebsites: all.filter((t) => t.sg_link).length,
    eligibleRunning: all.filter((t) => normStatus(t.status) === "RUNNING" && (t.my_link || t.sg_link)).length, publishedReadable: Object.values(manifest).filter((m) => stored.has(m.key)).length,
    awaitingHttps: (meta.verifyQueue && meta.verifyQueue.left) || 0, checked24h: recent(vIndex.entries, "checked_at"), imported24h: heroes.filter((e) => Date.parse(e.updated_at || 0) > day).length,
    lastSync: meta.syncedAt || null, lastImport: heroes.map((e) => e.updated_at || "").sort().pop() || null, lastPublication: pub.updatedAt || null,
    websiteNotBuilt
  };
  c.stages = Object.assign(byStage, {
    eligible: c.products, verified: Math.max(0, c.usable - new Set(c.suspiciousItems.map((x) => x.id)).size),
    screenshotFallbacks, processing, websiteNotBuilt,
    browserRequired: recoveryStages.browserRequired,
    suspicious: c.suspicious, missing: c.missing, missingByStatus,
    brokenReferences: r2Missing, notPublished: awaitingPublication,
    routeErrors: Object.values(manifest).filter((m) => !manifestDeliverable(m)).length,
    browserRecovered: heroes.filter((e) => /^browser-/.test(String(e.method || ""))).length, external: c.externalFailures, review: c.review, oldRules: heroes.filter(heroOutdated).length
  });
  const healthMonitoring = await buildHealthMonitoringReport(all, vIndex, hIndex, stored, meta, env, bucket);
  return Object.assign(c, {
    healthMonitoring,
    published: products.length, publishedWithImage: products.filter((p) => p.image).length, publishedWithoutImage: products.filter((p) => !p.image).length, publishedAt: pub.updatedAt || null, publicationEnabled: publicEnabled(env),
    queue: { remaining: queue.backlog === undefined ? null : queue.backlog, lastRunAt: queue.ranAt || null, lastSuccessAt: queue.lastOkAt || null, nextRunAt: new Date(Math.ceil((now + 1000) / every) * every).toISOString(), plan: planMode(env) }
  });
}
async function buildHealthMonitoringReport(tasks, vIndex, hIndex, storedOrNull, meta, env, bucket) {
  const elig = heroEligible(env), now = Date.now(), dayAgo = now - 86400000;
  const vEntries = (vIndex && vIndex.entries) || {}, hEntries = (hIndex && hIndex.entries) || {};
  const runner = await autoHero.diagnostics(env, bucket);
  const retrySchedule = [];
  let eligibleWebsites = 0, healthyWebsites = 0, temporarilyUnavailable = 0, recoveredToday = 0;
  let awaitingRevalidation = 0, withLastKnownGood = 0, missingHeroes = 0, imagesRecovered = 0;
  let externalFailures = 0, manualReviewCases = 0, nextRetryAt = null;
  for (const t of tasks || []) {
    const st = normStatus(t.status);
    if (!elig.has(st) || isUnbuiltStatus(t.status)) continue;
    for (const m of ["MY", "SG"]) {
      const url = marketUrl(t, m);
      if (!url || domainStateOf(url, env) !== "approved") continue;
      eligibleWebsites += 1;
      const key = `${t.id}::${m}`;
      const v = verificationView(t, m, vIndex, env);
      const he = hEntries[key] || null;
      const hasValidHero = Boolean(he && he.state === "available" && he.key && sameWebsite(he.website_url, url) && (!storedOrNull || storedOrNull.has(he.key)));
      if (v.status === "verified" || v.status === "https_original") {
        healthyWebsites += 1;
        if (v.recovered_at && Date.parse(v.recovered_at) > dayAgo) recoveredToday += 1;
      } else if (v.status === "retry" || v.status === "failed") {
        temporarilyUnavailable += 1;
        externalFailures += 1;
      } else if (v.status === "pending") {
        awaitingRevalidation += 1;
      }
      if (he && he.revalidate_due) awaitingRevalidation += 1;
      if (hasValidHero) {
        imagesRecovered += 1;
        if (he.last_known_good || v.status === "retry" || v.status === "failed") withLastKnownGood += 1;
      } else {
        missingHeroes += 1;
        const r = (he && (he.reason || he.last_error)) || "";
        if (he && he.state === "review" || /^(AMBIGUOUS|LOW_CONFIDENCE|VISUAL_|SCREENSHOT_FALLBACK)/.test(r)) manualReviewCases += 1;
        else if (v.status !== "retry" && v.status !== "failed" && EXTERNAL_REASON.test(r)) externalFailures += 1;
      }
      const next = [v.next_attempt_at, he && he.next_attempt_at].filter((d) => d && Date.parse(d) > now).sort()[0] || null;
      if (next) {
        if (!nextRetryAt || next < nextRetryAt) nextRetryAt = next;
        retrySchedule.push({ id: t.id, name: t.name, market: m, status: t.status, kind: v.status === "retry" || v.status === "failed" ? "website_health" : "hero_recovery", reason: v.reason || (he && (he.reason || he.last_error)) || null, attempts: (v.attempts || 0) || (he && he.attempts || 0), nextRetryAt: next, hasStoredHero: hasValidHero });
      }
    }
  }
  retrySchedule.sort((a, b) => a.nextRetryAt.localeCompare(b.nextRetryAt));
  return {
    eligibleWebsites,
    healthyWebsites,
    temporarilyUnavailable,
    recoveredToday,
    awaitingRevalidation,
    withLastKnownGood,
    missingHeroes,
    imagesRecovered,
    externalFailures,
    manualReviewCases,
    nextRetryAt,
    retrySchedule: retrySchedule.slice(0, 25),
    lastWorkerRunAt: (meta && meta.lastTickAt) || (meta && meta.heroQueue && meta.heroQueue.ranAt) || null,
    browserRunner: runner
  };
}
async function handleHeroCoverage(request, env) {
  await authed(request, env, ["admin", "website_team"]);
  if (!assetBucket(env)) throw new WorkerError(503, "R2_NOT_CONFIGURED", "Storage is not configured.");
  return json({ success: true, coverage: await memoGet("hero-coverage", 60000, () => heroCoverageReport(env)) }, 200);
}
async function handleAdminOverview(request, env) {
  await authed(request, env, ["admin"]);
  const bucket = assetBucket(env);
  if (!bucket) return json({ success: true, r2Configured: false }, 200);
  const meta = await readMeta(bucket);
  const data = await loadFullData(env);
  const vIndex = await loadIndex(bucket, KEYS.verifyIndex, null, env);
  const hIndex = decodeIndex((await readJson(bucket, KEYS.heroIndex)).data, "hero");
  const job = (await readJson(bucket, KEYS.job)).data;
  const lock = (await readJson(bucket, KEYS.lock)).data;
  const throughput = throughputSummary((await readJson(bucket, KEYS.throughput)).data);
  const domainsDoc = (await readJson(bucket, KEYS.domains)).data;
  const v = { total: 0, verified: 0, https_original: 0, pending: 0, retry: 0, failed: 0, not_checked: 0, missing: 0, invalid: 0, domain_pending: 0, domain_blocked: 0 };
  const h = { available: 0, pending: 0, retry: 0, importing: 0, review: 0, unavailable: 0, not_applicable: 0, derivative: 0, fallback: 0, eligible: 0 };
  let lastImport = null;
  const failures = [], reviews = [], heroIssues = [];
  (data && data.tasks || []).forEach((t) => {
    if (!t.my_link && !t.sg_link) v.missing += 1;
    ["MY", "SG"].forEach((m) => {
      const mv = marketView(t, m, vIndex, hIndex, env);
      if (mv.url) { v.total += 1; v[mv.verify.status] = (v[mv.verify.status] || 0) + 1; } else if (mv.invalid) v.invalid += 1;
      h[mv.hero.state] = (h[mv.hero.state] || 0) + 1;
      if (mv.hero.state !== "not_applicable") h.eligible += 1;
      if (mv.hero.updated_at && (!lastImport || mv.hero.updated_at > lastImport)) lastImport = mv.hero.updated_at;
      if (mv.hero.state === "available") { if (mv.hero.thumb_kind === "derivative") h.derivative += 1; else h.fallback += 1; }
      if ((mv.verify.status === "failed" || mv.verify.status === "retry") && failures.length < 60) failures.push({ id: t.id, name: t.name, market: m, status: t.status, state: mv.verify.status, reason: mv.verify.reason, category: failureCategory(mv.verify.reason), http_status: mv.verify.http_status || null, checked_at: mv.verify.checked_at, next_attempt_at: mv.verify.next_attempt_at || null, attempts: mv.verify.attempts || 0, url: mv.url });
      if (mv.hero.state === "review" && reviews.length < 30) reviews.push({ id: t.id, name: t.name, market: m, status: t.status });
      const he = hIndex.entries && hIndex.entries[`${t.id}::${m}`];
      if (he && ["review", "unavailable"].indexOf(he.state) >= 0 || (he && he.state === "pending" && he.attempts > 0)) {
        if (heroIssues.length < 60) heroIssues.push({ id: t.id, name: t.name, market: m, status: t.status, state: he.state, reason: he.reason || null, attempts: he.attempts || 0, checked_at: he.checked_at || null, next_attempt_at: he.next_attempt_at || null, markup_source: he.markup_source || null, excluded: he.excluded || 0, landing: mv.verify.https_url || null });
      }
    });
  });
  // 2.3.3 diagnostics: verification queue, publication decisions for every RUNNING product, category reconciliation.
  const nowMs = Date.now(), skipSet = verifySkip(env);
  const q = { plan: planMode(env), eligibleLinks: 0, neverChecked: 0, dueNow: 0, retryScheduled: 0, failed: 0, verified: 0, byStatus: { RUNNING: 0, READY: 0, PAUSE: 0, other: 0 }, oldestPending: null };
  const pub = { enabled: publicEnabled(env), running: 0, runningWithMy: 0, runningWithSg: 0, runningWithVerified: 0, eligible: 0, withHero: 0, withoutHero: 0, reasons: {}, excluded: [] };
  for (const t of (data && data.tasks) || []) {
    const st = normStatus(t.status);
    if (!skipSet.has(st) && !isUnbuiltStatus(t.status)) {
      for (const m of ["MY", "SG"]) {
        const url = marketUrl(t, m);
        if (!url || domainStateOf(url, env) !== "approved") continue;
        q.eligibleLinks += 1;
        const rec = vIndex.entries && vIndex.entries[`${t.id}::${m}`];
        const fresh = Boolean(rec && sameWebsite(rec.original_url, url));
        if (!fresh) q.neverChecked += 1; else if (rec.status === "retry") q.retryScheduled += 1; else if (rec.status === "failed") q.failed += 1; else if (rec.status === "verified") q.verified += 1;
        if (verificationDue(t, m, url, rec, env, nowMs)) {
          q.dueNow += 1;
          q.byStatus[st === "RUNNING" || st === "READY" || st === "PAUSE" ? st : "other"] += 1;
          const since = fresh ? Date.parse(rec.checked_at || 0) : (t.updated_ms || Date.parse(t.date_updated || 0) || 0);
          if (since && (!q.oldestPending || since < q.oldestPending.since)) q.oldestPending = { since, name: t.name, market: m, status: t.status, kind: fresh ? "retry" : "first-check" };
        }
      }
    }
    if (st !== "RUNNING") continue;
    pub.running += 1;
    if (t.my_link) pub.runningWithMy += 1;
    if (t.sg_link) pub.runningWithSg += 1;
    const d = publicationDecision(t, vIndex, env);
    if (d.publish) {
      pub.runningWithVerified += 1; pub.eligible += 1;
      const hasHero = ["MY", "SG"].some((m) => { const e = hIndex.entries && hIndex.entries[`${t.id}::${m}`]; return e && e.state === "available" && e.key && sameWebsite(e.website_url, marketUrl(t, m)); });
      if (hasHero) pub.withHero += 1; else pub.withoutHero += 1;
      continue;
    }
    pub.reasons[d.reason] = (pub.reasons[d.reason] || 0) + 1;
    const cell = (m) => { const url = marketUrl(t, m); if (!url) return null; const x = d.states[m] || {}; return { url, state: x.status || null, reason: x.reason || null, category: x.category || null, next: x.next_attempt_at || null }; };
    if (pub.excluded.length < 400) pub.excluded.push({ id: t.id, name: t.name, reason: d.reason, my: cell("MY"), sg: cell("SG") });
  }
  if (q.oldestPending) q.oldestPending.since = new Date(q.oldestPending.since).toISOString();
  const feedDoc = (await readJson(bucket, KEYS.publicCatalogue)).data;
  pub.publishedInFeed = feedDoc && feedDoc.enabled !== false ? (feedDoc.products || []).length : 0;
  pub.feedUpdatedAt = feedDoc ? feedDoc.updatedAt || null : null;
  pub.feedGeneration = feedDoc ? feedDoc.generation || null : null;
  pub.imagesGeneration = ((await readJson(bucket, KEYS.publicImages)).data || {}).generation || null;
  pub.generationsMatch = !pub.feedGeneration || pub.feedGeneration === pub.imagesGeneration;
  pub.excludedCount = pub.running - pub.eligible;
  const lt = (meta && meta.lastTick) || {};
  q.lastRun = { at: (meta && meta.lastTickAt) || null, processed: lt.verified || 0, requests: lt.verifyRequests || 0, ok: lt.verifyOk || 0, fail: lt.verifyFail || 0, reused: lt.verifyReused || 0, stop: lt.verifyStop || null, limit: lt.verifyLimit === undefined ? null : lt.verifyLimit, backlog: lt.verifyBacklog === undefined ? null : lt.verifyBacklog, cpuEstimateMs: lt.cpuEstimateMs || null, heroes: lt.heroes || 0, heroBacklog: lt.heroBacklog === undefined ? null : lt.heroBacklog, heroJobsOk: lt.heroJobsOk || 0, heroJobsFailed: lt.heroJobsFailed || 0, heroCursor: (meta && meta.heroCursor) || null };
  q.nextRunAt = publicMeta(meta, env).nextSyncAt;
  const vSum = ["verified", "pending", "retry", "failed", "not_checked", "domain_pending", "domain_blocked", "https_original"].reduce((n, k) => n + (v[k] || 0), 0);

  // 2.5.0 hero recovery diagnostics (recorded values only; no simulated coverage).
  const heroDiag = {
    eligibleProducts: 0, heroesAvailable: 0, heroesMissing: 0, verifiedScreenshotFallbacks: 0, websiteNotBuilt: 0,
    usingLastKnownGood: 0, crossMarketFallbacks: 0, manualOverrides: 0,
    pendingJobs: 0, activeJobs: 0, failedJobs: 0, requiresManualAttention: 0,
    invalidOrWrong: 0, awaitingHttpsVerification: 0, temporaryFailures: 0, permanentlyUnavailable: 0, needsAdminReview: 0,
    jobsProcessedLastRun: lt.heroes || 0, jobsSucceededLastRun: lt.heroJobsOk || 0, jobsFailedLastRun: lt.heroJobsFailed || 0,
    lastSuccessfulHeroImport: lastImport, oldestPendingJob: null, nextAutomaticProcessingAt: publicMeta(meta, env).nextSyncAt,
    publicProducts: 0, publicImagesVerified: 0, publicCoverage: 0, storedNotPublished: 0, publishedWithoutManifest: 0, mismatches: []
  };
  const diagEligible = heroEligible(env);
  const diagEntries = (hIndex && hIndex.entries) || {};
  let oldestPendingMs = 0;
  for (const t of (data && data.tasks) || []) {
    const st = normStatus(t.status);
    if (isUnbuiltStatus(t.status) && !t.my_link && !t.sg_link) { heroDiag.websiteNotBuilt += 1; continue; }
    if (!diagEligible.has(st) || isUnbuiltStatus(t.status)) continue;
    const urls = ["MY", "SG"].map((m) => ({ m, url: marketUrl(t, m) })).filter((x) => x.url);
    if (!urls.length) continue;
    heroDiag.eligibleProducts += 1;
    let productAvailable = false, productWrong = false, productAwait = false, productTemp = false, productPerm = false, productReview = false;
    let productLkg = false, productCross = false, productManual = false;
    for (const { m, url } of urls) {
      const mv = marketView(t, m, vIndex, hIndex, env);
      const he = diagEntries[`${t.id}::${m}`];
      const avail = Boolean(he && he.state === "available" && he.key && sameWebsite(he.website_url, url));
      if (avail) {
        productAvailable = true;
        if (he.last_known_good || he.last_error) productLkg = true;
        if (heroIsManual(he)) productManual = true;
        if (String(he.method || "") === "browser-screenshot") heroDiag.verifiedScreenshotFallbacks += 1;
      }
      if (mv.hero && mv.hero.cross_market_fallback) productCross = true;
      if (he && (he.suspect || (he.state === "available" && heroWeak(he)))) productWrong = true;
      if (mv.verify && (mv.verify.status === "pending" || mv.verify.status === "retry" || mv.verify.status === "domain_pending")) productAwait = true;
      if (he && he.state === "importing") heroDiag.activeJobs += 1;
      if (he && (he.state === "pending" || he.state === "retry")) {
        heroDiag.pendingJobs += 1;
        if ((he.attempts || 0) > 0) { productTemp = true; heroDiag.failedJobs += 1; }
      }
      if (he && he.state === "unavailable") { productPerm = true; heroDiag.failedJobs += 1; }
      if (he && he.state === "review") { productPerm = true; productReview = true; heroDiag.failedJobs += 1; }
      if (he && (he.state === "pending" || he.state === "retry")) {
        const since = Date.parse(he.checked_at || he.next_attempt_at || 0) || 0;
        if (since && (!oldestPendingMs || since < oldestPendingMs)) { oldestPendingMs = since; }
        if (since && (!heroDiag.oldestPendingJob || since < Date.parse(heroDiag.oldestPendingJob.since))) heroDiag.oldestPendingJob = { since: new Date(since).toISOString(), id: t.id, name: t.name, market: m, state: he.state, reason: he.reason || null, attempts: he.attempts || 0, next_attempt_at: he.next_attempt_at || null };
      }
    }
    if (productAvailable) heroDiag.heroesAvailable += 1; else heroDiag.heroesMissing += 1;
    if (productLkg) heroDiag.usingLastKnownGood += 1;
    if (productCross) heroDiag.crossMarketFallbacks += 1;
    if (productManual) heroDiag.manualOverrides += 1;
    if (productWrong) heroDiag.invalidOrWrong += 1;
    if (productAwait) heroDiag.awaitingHttpsVerification += 1;
    if (productTemp) heroDiag.temporaryFailures += 1;
    if (productPerm && !productAvailable) { heroDiag.permanentlyUnavailable += 1; heroDiag.requiresManualAttention += 1; if (productReview) heroDiag.needsAdminReview += 1; }
  }
  const feedProductsDiag = feedDoc && feedDoc.enabled !== false && Array.isArray(feedDoc.products) ? feedDoc.products : [];
  const imagesDiag = (((await readJson(bucket, KEYS.publicImages)).data || {}).images) || {};
  const feedByPid = new Map(feedProductsDiag.map((p) => [p.pid, p]));
  heroDiag.publicProducts = feedProductsDiag.length;
  heroDiag.publicImagesVerified = feedProductsDiag.filter((p) => p.image && imagesDiag[p.pid]).length;
  heroDiag.publicCoverage = heroDiag.publicProducts ? Math.round((heroDiag.publicImagesVerified / heroDiag.publicProducts) * 1000) / 10 : 0;
  for (const p of feedProductsDiag) {
    if (p.image && !imagesDiag[p.pid]) { heroDiag.publishedWithoutManifest += 1; if (heroDiag.mismatches.length < 20) heroDiag.mismatches.push({ pid: p.pid, name: p.name, issue: "published-image-missing-from-manifest" }); }
  }
  for (const t of (data && data.tasks) || []) {
    if (normStatus(t.status) !== "RUNNING") continue;
    const pid = await publicPid(t.id);
    const fp = feedByPid.get(pid);
    if (!fp) continue;
    const stored = ["MY", "SG"].some((m) => { const he = diagEntries[`${t.id}::${m}`]; return he && he.state === "available" && he.key && sameWebsite(he.website_url, marketUrl(t, m)); });
    if (stored && !fp.image) { heroDiag.storedNotPublished += 1; if (heroDiag.mismatches.length < 20) heroDiag.mismatches.push({ pid, name: t.name, issue: "stored-hero-not-published" }); }
  }

  const healthMonitoring = await buildHealthMonitoringReport((data && data.tasks) || [], vIndex, hIndex, null, meta, env, bucket);
  heroDiag.healthMonitoring = healthMonitoring;

  return json({
    success: true, r2Configured: true, imagesConfigured: Boolean(env.IMAGES), meta: Object.assign(publicMeta(meta, env), { clickupWrite: clickupWriteEnabled(env), clickupWriteRoles: clickupWriteRoles(env), clickupTokenConfigured: Boolean(env.CLICKUP_API_TOKEN && env.CLICKUP_LIST_ID) }),
    queue: q, publication: pub, verificationSum: { total: v.total, sum: vSum, matches: vSum === v.total },
    sync: meta ? { lastTick: meta.lastTick || null, lastTickAt: meta.lastTickAt || null, lastFullAt: meta.lastFullAt || null, lastMode: meta.lastMode || null, lastDurationMs: meta.lastDurationMs || null, consecutiveFailures: meta.consecutiveFailures || 0, lastError: meta.lastError || null, nextRetryAt: meta.nextRetryAt || null, pendingDrop: meta.pendingDrop || null, lastManualAt: meta.lastManualAt || null } : null,
    job: job ? { runId: job.runId, startedAt: new Date(job.startedAt).toISOString(), nextPage: job.nextPage } : null,
    lockActive: Boolean(lock && lock.expiresAt > Date.now()),
    verification: v, heroes: Object.assign(h, { lastImportAt: lastImport }), heroDiagnostics: heroDiag, healthMonitoring, verificationFailures: failures, heroReviews: reviews, heroIssues, throughput,
    snapshot: { tasks: (data && data.tasks || []).length, tasksWithLinks: (data && data.tasks || []).filter((t) => t.my_link || t.sg_link).length, deltaCount: meta && meta.deltaCount || 0, version: meta && meta.dataVersion || null, homeListTasks: (data && data.tasks || []).filter((t) => !t.home_list || t.home_list === String(env.CLICKUP_LIST_ID)).length },
    domains: domainsDoc ? { totals: domainsDoc.totals, count: Object.keys(domainsDoc.domains || {}).length, pending: Object.values(domainsDoc.domains || {}).filter((d) => domainStateOfDomain(d.domain, env) === "pending" && d.present !== false).length, builtAt: domainsDoc.builtAt } : null,
    worker: { version: VERSION, pslVersion: PSL_VERSION },
    config: (() => { const L = planLimits(env, "cron"); return { plan: L.mode, cpuBudgetMs: Number.isFinite(L.cpuBudgetMs) ? L.cpuBudgetMs : null, intervalMinutes: syncIntervalMs(env) / 60000, fullReconcileMinutes: L.fullReconcileMs / 60000, tickFetchBudget: L.externalFetches, verifyBatch: L.verifyBatch, heroBatch: L.heroBatch, maxPagesPerRun: L.fullPagesPerRun }; })()
  }, 200);
}
async function handleAdminSync(request, env, ctx) {
  await authed(request, env, ["admin"]);
  const bucket = assetBucket(env);
  if (!bucket) return jsonError(501, "R2_NOT_CONFIGURED", "Connect the FLIPHUB_ASSETS R2 binding.");
  let body = {};
  try { body = await request.json(); } catch (err) { body = {}; }
  const meta = (await readMeta(bucket)) || {};
  const minGap = 60000;
  if (meta.lastManualAt && Date.now() - Date.parse(meta.lastManualAt) < minGap) return jsonError(429, "REFRESH_COOLDOWN", "A manual refresh was requested less than a minute ago.", { "Retry-After": "60" });
  await patchMeta(bucket, { lastManualAt: new Date().toISOString(), nextRetryAt: null });
  memoClear("meta");
  const mode = body.mode === "full" ? "full" : body.mode === "queues" ? "queues" : "incremental";
  const job = runTick(env, mode === "queues" ? { source: "admin", queuesOnly: true } : { source: "admin", force: mode });
  if (ctx && ctx.waitUntil) ctx.waitUntil(job.catch(() => {}));
  return json({ success: true, accepted: true, mode, note: "Refresh started in the background." }, 202);
}
async function handleAdminRetry(request, env, ctx) {
  await authed(request, env, ["admin"]);
  const bucket = assetBucket(env);
  if (!bucket) return jsonError(501, "R2_NOT_CONFIGURED", "Connect the FLIPHUB_ASSETS R2 binding.");
  let body = {};
  try { body = await request.json(); } catch (err) { body = {}; }
  const queue = body.queue === "hero" ? "hero" : "verification";
  const key = queue === "hero" ? KEYS.heroIndex : KEYS.verifyIndex;
  let reset = 0;
  await updateJson(bucket, key, () => ({ version: "0", entries: {} }), (idx) => {
    const kind = queue === "hero" ? "hero" : "verify";
    for (const k in (idx.entries || {})) {
      const e = kind === "hero" ? decodeH(idx.entries[k], k) : decodeV(idx.entries[k], env);
      const failed = kind === "hero" ? (e.state === "unavailable" || e.state === "review" || e.state === "pending") : (e.status === "failed" || e.status === "retry");
      if (failed) { e.retry_requested = true; e.attempts = 0; e.next_attempt_at = null; if (kind === "hero" && e.state !== "available") e.state = "pending"; reset += 1; }
      idx.entries[k] = kind === "hero" ? encodeH(e, k) : encodeV(e, env);
    }
    idx.schema = 3;
    idx.version = Date.now().toString(36);
    return reset > 0;
  });
  memoClear();
  const job = runTick(env, { source: "admin-retry", queuesOnly: true, rebuildViews: true });
  if (ctx && ctx.waitUntil) ctx.waitUntil(job.catch(() => {}));
  return json({ success: true, queue, reset }, 200);
}
/* ---------------- internal messaging (integration/messaging.js) ---------------- */
async function messageTaskCard(env, user, id, wanted) {
  let task = null;
  try { task = await getTaskRecord(env, id); } catch (err) { return null; }
  if (!task || !canReadTask(user, task)) return null;
  const meta = await getMetaCached(env), { vIndex, hIndex } = await getIndexesCached(env, meta);
  const market = marketUrl(task, wanted) ? wanted : task.my_link ? "MY" : task.sg_link ? "SG" : wanted;
  const view = { MY: marketView(task, "MY", vIndex, hIndex, env), SG: marketView(task, "SG", vIndex, hIndex, env) };
  const hero = [view[market], view[market === "MY" ? "SG" : "MY"]].map((v) => v.hero).find((x) => x && x.state === "available");
  const v = view[market].verify;
  return { id: task.id, name: task.name, status: task.status, status_color: task.status_color || null, market, thumb: hero ? hero.thumb_url || hero.hero_url : null, preview: v.status === "verified" && v.embed !== "restricted" && !verifySkip(env).has(normStatus(task.status)) };
}
const handleMessages = createMessaging({
  WorkerError, json, authed, assetBucket, getRoleProfiles, canonicalTeamEntry, marketers: VERIFIED_MARKETERS, websiteTeam: WEBSITE_TEAM_CANONICAL, taskCard: messageTaskCard,
  loadPeopleAliases: async (env) => migratePeopleDoc((await readJson(assetBucket(env), KEYS.people)).data || { aliases: {} }).doc.aliases || {}
});
/* 2.6.7 — Automated Hero Recovery. Additive module; the 2.6.6b static pipeline and the local CMD utility
   are not replaced. Only these narrowly scoped dependencies are handed to the automation layer: no
   ClickUp token, no clickupRequest, no administrator authorization object and no unrestricted writes. */
const autoHero = createAutoHero({
  WorkerError, json, jsonError, readJson, updateJson, assetBucket, authed, canManageHero, getTaskRecord,
  marketUrl, heroEligible, isUnbuiltStatus, domainStateOf, requestPriority, KEYS, decodeIndex,
  importRenderedHero, rebuildViewsLater, note, appendActivity, probePrivateAsset, probePublicImage,
  publicPid, shaBinary, numEnv, memoClear, sameWebsite, heroIsManual, publicEnabled, loadHeroIndex, loadIndex, loadLinks, linkTasks, markHeroRetry, runTick
});
async function serveAsset(request, env) {
  if (!env.ASSETS) return jsonError(404, "NOT_FOUND", "Resource not found.");
  try {
    const u = new URL(request.url);
    if (u.pathname === "/") return env.ASSETS.fetch(new Request(new URL("/index.html", u).toString(), { method: request.method, headers: request.headers }));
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
      if (method !== "GET" && method !== "HEAD") await assertSafeRequestOrigin(request);

      /* API routes */
      if (path.startsWith("/api/fh/") || path === "/tasks" || path === "/schema" || path === "/test") {
        if (path.startsWith("/api/fh/private/") || path === "/tasks") await loadDomainConfig(env);
        if (path === "/api/fh/health" && method === "GET") return await handleHealth(env);
        /* 2.6.7: scoped recovery-service API (service token only, never an administrator JWT). */
        if (path.startsWith("/api/fh/service/hero/")) {
          await loadDomainConfig(env);
          const serviceResponse = await autoHero.service(request, env, ctx, path);
          if (serviceResponse) return serviceResponse;
        }
        if (path === "/api/fh/private/hero/recover-one" && method === "POST") return await autoHero.recoverOne(request, env, ctx);
        if (path.startsWith("/api/fh/private/messages/")) return await handleMessages(request, env, url);
        if (path === "/api/fh/private/hero/coverage" && method === "GET") return await handleHeroCoverage(request, env);
        if (path === "/api/fh/private/domains" && (method === "GET" || method === "POST")) return await handleDomains(request, env);
        if (path === "/api/fh/private/notifications" && (method === "GET" || method === "POST")) return await handleNotifications(request, env);
        if (path === "/api/fh/private/people" && (method === "GET" || method === "PUT")) return await handlePeople(request, env);
        if (path === "/api/fh/private/customer-view" && method === "GET") return await handleCustomerView(request, env);
        if (path === "/api/fh/public/catalogue" && method === "GET") return await handlePublicCatalogue(env, ctx);
        if ((path === "/api/fh/me" || path === "/api/fh/private/session") && method === "GET") return await handleMe(request, env);
        if (path === "/api/fh/private/snapshot/version" && method === "GET") return await handleVersion(request, env, ctx);
        if (path === "/api/fh/private/snapshot" && method === "GET") return await handleSnapshot(request, env, ctx, url);
        if (path === "/api/fh/private/task" && method === "GET") return await handleTaskDetail(request, env, url);
        if (path === "/api/fh/private/task/live" && method === "GET") return await handleTaskLive(request, env, ctx, url);
        if (path === "/api/fh/private/task/options" && method === "GET") return await handleTaskOptions(request, env);
        if (path === "/api/fh/private/task/create" && method === "POST") return await rememberWriteOutcome(env, () => handleTaskCreate(request, env, ctx));
        if (path === "/api/fh/private/task/create/resolve" && method === "POST") return await handleTaskCreateResolve(request, env, ctx);
        if (path === "/api/fh/private/task/update" && method === "POST") return await rememberWriteOutcome(env, () => handleTaskUpdate(request, env, ctx));
        if (path === "/api/fh/private/task/comments" && (method === "GET" || method === "POST")) return await handleTaskComments(request, env);
        if (path === "/api/fh/private/activity" && method === "GET") return await handleActivity(request, env);
        if (path === "/api/fh/private/meta" && method === "GET") return await handleMeta(request, env);
        if (path === "/api/fh/private/assets" && method === "GET") return await handleAssetLibrary(request, env);
        if (path === "/api/fh/private/hero/upload" && method === "POST") return await handleHeroUpload(request, env, ctx);
        if (path === "/api/fh/private/hero/proposed" && method === "GET") return await handleHeroProposed(request, env, url);
        if (path === "/api/fh/private/hero/accept-proposed" && method === "POST") return await handleHeroAcceptProposed(request, env, ctx);
        if (path === "/api/fh/private/hero/retry-one" && method === "POST") return await handleHeroRetryOne(request, env, ctx);
        if (path === "/api/fh/private/hero/confirm" && method === "POST") return await handleHeroConfirm(request, env, ctx);
        if (path === "/api/fh/private/hero/restore" && method === "POST") return await handleHeroRestore(request, env, ctx);
        if (path === "/api/fh/private/hero/clear-override" && method === "POST") return await handleHeroClearOverride(request, env, ctx);
        if (path === "/api/fh/private/hero/recover" && method === "POST") return await handleHeroBulkRecover(request, env, ctx);
        if (path === "/api/fh/private/marketer-map" && (method === "GET" || method === "PUT")) return await handleMarketerMap(request, env, ctx);
        if (/^\/api\/fh\/(private|public)\/assets\//.test(path) && method === "GET") return await handleAssetRequest(request, env, url);
        if ((path === "/tasks" || path === "/api/fh/private/tasks") && method === "GET") return await handleTasksPage(request, env, ctx, url);
        if ((path === "/schema" || path === "/api/fh/schema") && method === "GET") return await handleSchema(request, env);
        if (path === "/test" && method === "GET") return await handleTest(request, env);
        if (path === "/api/fh/private/verify-https" && method === "GET") return await handleVerifyHttps(request, env, url, ctx);
        if (path === "/api/fh/private/hero/candidates" && method === "GET") return await handleHeroCandidates(request, env, url);
        if (path === "/api/fh/private/hero/cache" && method === "POST") return await handleHeroCache(request, env, ctx);
        if (path === "/api/fh/private/admin/overview" && method === "GET") return await handleAdminOverview(request, env);
        if (path === "/api/fh/private/admin/sync" && method === "POST") return await handleAdminSync(request, env, ctx);
        if (path === "/api/fh/private/admin/retry" && method === "POST") return await handleAdminRetry(request, env, ctx);
        return jsonError(method === "GET" ? 404 : 405, method === "GET" ? "NOT_FOUND" : "METHOD_NOT_ALLOWED", "Endpoint not approved.");
      }

      /* 2.4: Quick QA was removed. Legacy bookmarks go to the Website Directory (the destination is still Access-protected). */
      if (path === "/qa.html" || path === "/qa") return Response.redirect(new URL("/websites.html", request.url).toString(), 302);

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
      if (err instanceof WorkerError) return err.retryAfterMs ? json({ success: false, code: err.code, error: err.message, retryAfterMs: err.retryAfterMs }, err.status, { "Retry-After": String(Math.ceil(err.retryAfterMs / 1000)) }) : jsonError(err.status, err.code, err.message);
      return jsonError(500, "INTERNAL_ERROR", "Unexpected server error.");
    }
  },
  // Cloudflare Cron Trigger: background ClickUp sync + HTTPS verification + hero import (runs with no browser open).
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduledTick(env, { source: "cron", budgetMs: numEnv(env, "TICK_BUDGET_MS", 25000, 5000, 600000) }).catch(() => {}));
  }
};
/* Only functions may be exported here: a number or string stops the Worker from starting in `wrangler dev`. Constants shared
   with the tests live in shared.js. */
export { clickupCreateRoles, canCreateClickUp, canWriteClickUp, createReason, marketerCreateAllowedFields, websiteKey, sameWebsite, normalizePriority, upgradeHttpsImage, publicationDecision, canonicalTeamName, migratePeopleDoc, extractHeroCandidates, chooseHero, parkedPage, classifyInvalidLandingPage, progressiveRetryMs, parseElementorBackgrounds, heroNeedsStyles, updatedValueMs, fetchFieldDefs, detectImageFormat, saveHeroBytes, commitIndex, heroStaleWrite, heroStamp, heroUsableFor, heroDue, heroCarryOk, heroKnownWrong, heroOutdated, queuePlan, decodeH, decodeV, unrelatedDestination, heroRendered, discoverHero, isUnsafeNetworkHost, assertSafeRecoverySource, visualMismatchDecision, normalizeVisualEvidence, proposedReviewKey, visualReviewDocKey };
