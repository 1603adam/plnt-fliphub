/* PLNT FlipHub 2.6.8 — OPTIONAL unattended browser recovery. Runs outside the administrator's computer (CI job, container, VM).
 *
 *   FLIPHUB_RECOVERY_ONCE=1 node integration/recovery-runner.mjs            one cycle, then exit (cron / CI)
 *   node integration/recovery-runner.mjs                                    a cycle every FLIPHUB_RECOVERY_INTERVAL_MS
 *   node integration/recovery-runner.mjs --check                            prints the number of waiting websites; needs no browser
 *
 * Required: FLIPHUB_PRIVATE_URL, FLIPHUB_RECOVERY_TOKEN, CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET (Access SERVICE token).
 * Optional: FLIPHUB_PUBLIC_PORTAL_URL (checks the real customer address too), FLIPHUB_RECOVERY_BATCH (3), _CONCURRENCY (2),
 *           _INTERVAL_MS (300000), _WAKE_PORT (off), _DOMAINS (extra approved domains).
 *
 * Page inspection is the code of the local utility (tests/hero-render.mjs), with the same rule: an uncertain image or a
 * screenshot is handed to a person, never stored. This process has no ClickUp token, no employee sign-in and no R2 access. */
import http from "node:http";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { inspectWebsite, runPool, PHONE, DESKTOP, DEFAULT_APPROVED_DOMAINS, DEFAULT_IMAGE_HOSTS } from "../tests/hero-render.mjs";

/* Node looks for a package next to the importing FILE, not in the working directory. Playwright is installed once, in tests/,
   so it is resolved from there. It is loaded only when a page has to be opened. */
const fromTests = createRequire(new URL("../tests/package.json", import.meta.url));
const int = (name, fallback, min, max) => Math.min(max, Math.max(min, Number(process.env[name]) || fallback));
const settings = () => ({
  site: String(process.env.FLIPHUB_PRIVATE_URL || "").replace(/\/+$/, ""), portal: String(process.env.FLIPHUB_PUBLIC_PORTAL_URL || "").replace(/\/+$/, ""), token: String(process.env.FLIPHUB_RECOVERY_TOKEN || ""),
  batch: int("FLIPHUB_RECOVERY_BATCH", 3, 1, 8), concurrency: int("FLIPHUB_RECOVERY_CONCURRENCY", 2, 1, 4),
  domains: [...new Set(DEFAULT_APPROVED_DOMAINS.concat(String(process.env.FLIPHUB_RECOVERY_DOMAINS || "").split(",").map((s) => s.trim()).filter(Boolean)))]
});
const EXTERNAL = /^(HTTP_|DNS_FAILED|TLS_FAILED|TIMEOUT|UNREACHABLE|DOMAIN_|UNSAFE_|MAINTENANCE_|SOFT_404_|ORIGIN_|SITE_UNAVAILABLE|AUTOMATION_REFUSED)/;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function api(s, route, body) {
  const headers = { "X-FlipHub-Service-Token": s.token };
  if (process.env.CF_ACCESS_CLIENT_ID) { headers["CF-Access-Client-Id"] = process.env.CF_ACCESS_CLIENT_ID; headers["CF-Access-Client-Secret"] = String(process.env.CF_ACCESS_CLIENT_SECRET || ""); }
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(s.site + "/api/fh/service/hero/" + route, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined, redirect: "manual", signal: AbortSignal.timeout(60000) });
  const out = await res.json().catch(() => null);
  if (res.status >= 300 && res.status < 400) throw new Error(`${route}: Cloudflare Access asked for a sign-in. Check the Access service token and its policy.`);
  if (!res.ok) throw new Error(`${route}: HTTP ${res.status} ${(out && out.code) || ""}`);
  if (!out) throw new Error(`${route}: unexpected answer`);
  return out;
}
/* Phone first, then desktop, then the other market's website of the same product. */
async function inspectJob(browser, job, s, hooks) {
  const look = (url, viewport, screens) => inspectWebsite(browser, url.replace(/^http:/i, "https:"), { viewport, screens, approvedDomains: s.domains, approvedImageHosts: DEFAULT_IMAGE_HOSTS, capture: true, screenshotFallback: true, allowTestHosts: Boolean(hooks.prepare), prepare: hooks.prepare });
  const sure = (r) => r && r.ok && !r.review && r.bytes && r.method === "browser-render";
  let first = null;
  for (const m of [{ market: job.market, url: job.url }].concat(job.otherMarket || [])) {
    let res = await look(m.url, PHONE, 1.5);
    if (!sure(res) && !EXTERNAL.test(res.error || "")) { const desk = await look(m.url, DESKTOP, 1); if (sure(desk)) res = desk; }
    if (sure(res)) return Object.assign(res, { crossMarketFrom: m.market === job.market ? null : m.market });
    first = first || res;
  }
  return first;
}
function report(job, res) {
  const out = { leaseId: job.leaseId, taskId: job.taskId, market: job.market, websiteUrl: job.url };
  if (res.ok && !res.review && res.bytes && res.method === "browser-render") {
    if (res.bytes.length > 8 * 1024 * 1024) return Object.assign(out, { result: "review", code: "IMAGE_TOO_LARGE" });
    const chosenUrl = res.sourceFinalUrl || (res.pick && /^http/.test(String(res.pick.url)) ? res.pick.url : "");
    return Object.assign(out, {
      method: res.method, sourceUrl: chosenUrl, sha256: sha(res.bytes), dataBase64: Buffer.from(res.bytes).toString("base64"),
      evidence: JSON.stringify({ viewport: res.viewport, finalUrl: res.finalUrl, top: res.pick && res.pick.top, width: res.pick && res.pick.width, height: res.pick && res.pick.height, kind: res.pick && res.pick.kind, notes: (res.notes || []).slice(0, 8), sourceFrom: res.sourceFrom || null, crossMarketFrom: res.crossMarketFrom, visualMatch: res.visualMatch || null })
    });
  }
  const code = String(res.error || (res.method === "browser-screenshot" ? "SCREENSHOT_FALLBACK" : "UNCERTAIN"));
  return Object.assign(out, { result: EXTERNAL.test(code) ? "external" : "review", code });
}
export async function runCycle(hooks = {}) {
  const s = Object.assign(settings(), hooks.settings), log = hooks.log || console.log, n = { leased: 0, recovered: 0, handedOver: 0, failed: 0 };
  const jobs = (await api(s, "lease", { limit: s.batch })).jobs || [];
  n.leased = jobs.length;
  if (!jobs.length) return n;
  const browser = hooks.browser || await fromTests("playwright").chromium.launch({ args: ["--no-sandbox"] });
  try {
    await runPool(jobs, s.concurrency, async (job) => {
      try {
        const out = await api(s, "submit", report(job, await inspectJob(browser, job, s, hooks)));
        if (out.accepted) n.recovered += 1; else n.handedOver += 1;
        log(`${job.key} ${out.state}${out.width ? ` ${out.width}x${out.height}` : ""}`);
        if (out.accepted && s.portal && job.status === "RUNNING") {
          const { verifyPublicDelivery } = await import("../tests/hero-recover.mjs"), pv = await verifyPublicDelivery(s.portal, job.taskId, out.sha256, hooks.fetch);
          log(`${job.key} customer address: ${pv.ok ? (pv.exactMatch ? "exact image" : "another image of this product") : pv.status + " (published with a later run)"}`);
        }
      } catch (err) { n.failed += 1; log(`${job.key} failed: ${String((err && err.message) || err).slice(0, 200)}`); }
    });
  } finally { if (!hooks.browser) await browser.close(); }
  return n;
}
export async function main(argv = []) {
  const s = settings();
  if (!s.site || !s.token) { console.error("Set FLIPHUB_PRIVATE_URL and FLIPHUB_RECOVERY_TOKEN. See AUTOMATED_HERO_RECOVERY.md."); return 1; }
  if (argv.includes("--check")) { console.log((await api(s, "status")).waiting); return 0; }
  if (process.env.FLIPHUB_RECOVERY_ONCE === "1") { const n = await runCycle(); console.log(JSON.stringify(n)); return n.failed ? 2 : 0; }
  let busy = false;
  const cycle = async () => { if (busy) return; busy = true; try { console.log(JSON.stringify(await runCycle())); } catch (err) { console.error(String((err && err.message) || err)); } finally { busy = false; } };
  const port = int("FLIPHUB_RECOVERY_WAKE_PORT", 0, 0, 65535);
  /* A wake-up only starts a cycle; it carries no data, and the cycle itself is limited by leases and the hourly rate. */
  if (port) http.createServer((req, res) => { res.writeHead(req.method === "POST" ? 202 : 405); res.end(); if (req.method === "POST") cycle(); }).listen(port);
  await cycle();
  setInterval(cycle, int("FLIPHUB_RECOVERY_INTERVAL_MS", 300000, 30000, 86400000));
  return null;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main(process.argv.slice(2)).then((c) => { if (c !== null) process.exit(c); }, (err) => { console.error(String((err && err.message) || err)); process.exit(1); });
