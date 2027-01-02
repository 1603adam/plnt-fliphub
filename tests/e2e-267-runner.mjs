// PLNT FlipHub 2.6.7 — the remote recovery runner, as a scheduled job really runs it:
//  1. a clean copy of the repository (no node_modules), `npm ci` in tests/, then `node integration/recovery-runner.mjs`;
//  2. a website that only works in a browser: ClickUp sync -> queue -> lease -> rendered page -> stored original -> employee and customer.
// Mock ClickUp / Access / R2; the product website is served inside the browser. Run: cd tests && npm run test:browser:267:runner
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chromium } from "playwright";
import { startServer, authHeaders } from "./server.mjs";
import { runCycle } from "../integration/recovery-runner.mjs";
import { verifyPublicDelivery } from "./hero-recover.mjs";
import publicWorker from "../integration/public-worker.js";

const ROOT = new URL("..", import.meta.url).pathname, TOKEN = "runner-token-for-tests-0123456789abc", HOST = "jsonly.kedaisini.com", results = [];
const assert = (ok, m) => { if (!ok) throw new Error(m || "assertion failed"); }, sha = (b) => createHash("sha256").update(b).digest("hex");
const run = (cmd, args, opts) => new Promise((ok) => execFile(cmd, args, Object.assign({ timeout: 240000, maxBuffer: 1e7 }, opts), (e, out, err) => ok({ code: e ? e.code || 1 : 0, out: out + err })));
const { harness: h, url } = await startServer({ worker: ROOT + "integration/worker.js", frontend: ROOT + "frontend", port: 0, count: 16, env: { FLIPHUB_PLAN: "paid", VERIFY_BATCH: "400", HERO_BATCH: "12", TICK_FETCH_BUDGET: "4000", PUBLIC_AUTO_PUBLISH: "1", FLIPHUB_RECOVERY_TOKEN: TOKEN, FLIPHUB_RECOVERY_BATCH: "8", FLIPHUB_RECOVERY_CONCURRENCY: "8", FLIPHUB_EMPLOYEE_ROLES: JSON.stringify({ "admin@plnt.test": { role: "admin", name: "A" } }) } });
const J = (k) => JSON.parse(h.bucket.textOf(k)), item = (key) => J("state/auto-hero/queue.json").items.find((x) => x.key === key);
for (let i = 0; i < 4; i += 1) await h.cron();
async function newWebsite(name, host) {
  const t = h.clickup.addTask(name, { status: { status: "RUNNING", color: "#16a34a", type: "custom" } }); h.clickup.setField(t, "myLink", `https://${host}`); h.clickup.setField(t, "sgLink", undefined); await h.cron(); await h.cron();
  const key = `${t.id}::MY`, idx = J("state/hero-index.json"); idx.entries[key] = { s: "u", r: "CLIENT_RENDERED", a: 2, br: 1, w: `https://${host}/`, lv: 6, c: Math.round(Date.now() / 1000) }; await h.bucket.put("state/hero-index.json", JSON.stringify(idx)); await h.cron(); return { t, key };
}
async function step(name, fn) { try { await fn(); results.push(true); console.log("PASS  " + name); } catch (e) { results.push(false); console.log("FAIL  " + name + "\n      " + String((e && e.stack) || e).split("\n").slice(0, 5).join("\n      ")); } }
const env = Object.assign({}, process.env, { FLIPHUB_PRIVATE_URL: url, FLIPHUB_RECOVERY_TOKEN: TOKEN, FLIPHUB_RECOVERY_ONCE: "1" });

await step("Clean checkout: npm ci in tests/, the runner finds Playwright, starts Chromium and reports to the Worker", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fliphub-clean-"));
  try {
    for (const d of ["integration", "tests", "frontend"]) fs.cpSync(path.join(ROOT, d), path.join(dir, d), { recursive: true, filter: (f) => !f.includes("node_modules") });
    const before = await run("node", ["integration/recovery-runner.mjs", "--check"], { cwd: dir, env }); assert(before.code === 0, "--check needs no installation: " + before.out);
    const { key } = await newWebsite("Runner Unreachable", "runner-unreachable-host.kedaisini.com");
    const ci = await run("npm", ["ci", "--no-audit", "--no-fund"], { cwd: path.join(dir, "tests"), env }); assert(ci.code === 0, ci.out.slice(-400));
    const waiting = await run("node", ["integration/recovery-runner.mjs", "--check"], { cwd: dir, env }); assert(Number(waiting.out.trim().split("\n").pop()) >= 1, "waiting websites are reported: " + waiting.out);
    const r = await run("node", ["integration/recovery-runner.mjs"], { cwd: dir, env }); assert(r.code === 0, `exit ${r.code}: ${r.out.slice(-600)}`); assert(!/ERR_MODULE_NOT_FOUND/.test(r.out)); assert(/"leased":[1-9]/.test(r.out), r.out); assert(!r.out.includes(TOKEN), "the token is never printed");
    const it = item(key); assert(it.browserAttempts === 1 && /DNS_FAILED|UNREACHABLE|TIMEOUT|HTTP_|TLS_/.test(it.reason || ""), JSON.stringify(it));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
await step("JavaScript-only website: the real opening artwork (720 x 1280) is stored unchanged and reaches employees and customers", async () => {
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  try {
    const pg = await browser.newPage(), art = Buffer.from(await pg.evaluate(() => { const c = document.createElement("canvas"); c.width = 720; c.height = 1280; const x = c.getContext("2d"); for (let i = 0; i < 60; i += 1) { x.fillStyle = `hsl(${i * 7},70%,${35 + (i % 5) * 8}%)`; x.fillRect((i % 6) * 120, Math.floor(i / 6) * 128, 120, 128); } x.fillStyle = "#fff"; x.font = "90px sans-serif"; x.fillText("Produk", 150, 640); return c.toDataURL("image/png").split(",")[1]; }), "base64"); await pg.close();
    const SRC = "https://cdn.luxana.app/builder/real/hero.png", page = `<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0}</style><div id="app"></div><script>setTimeout(function(){document.getElementById("app").innerHTML='<h1>Produk</h1><img src="${SRC}" style="width:90%"><div style="height:1500px">teks</div>'},400)</script>`;
    const prepare = async (ctx) => { await ctx.route(`https://${HOST}/**`, (r) => r.fulfill({ status: 200, contentType: "text/html", body: page })); await ctx.route("https://cdn.luxana.app/**", (r) => r.fulfill({ status: 200, contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: art })); };
    const { t, key } = await newWebsite("Runner JavaScript Only", HOST), logs = [], hooks = { browser, prepare, log: (x) => logs.push(x), settings: { site: url, token: TOKEN, batch: 8, portal: "" } };
    const old = J("state/hero-index.json").entries, kept = Object.entries(old).filter(([, e]) => e.k).map(([k, e]) => [k, e.hs]);
    const n = await runCycle(hooks); assert(n.recovered >= 1, JSON.stringify(n) + logs.join("\n"));
    for (let i = 0; i < 4; i += 1) { await h.settle(); await h.cron(); }
    assert(item(key).stage === "image_recovered", JSON.stringify(item(key)));
    const mine = await h.call(`/api/fh/private/assets/${t.id}/my/hero`, { headers: authHeaders("admin@plnt.test") }); assert(sha(Buffer.from(await mine.arrayBuffer())) === sha(art), "employees receive the original bytes");
    const pv = await verifyPublicDelivery("https://portal.test", t.id, sha(art), (u, i) => publicWorker.fetch(new Request(u, i), { FLIPHUB_ASSETS: h.bucket })); assert(pv.ok && pv.exactMatch, "customers receive the same: " + JSON.stringify(pv));
    const view = await (await h.call("/api/fh/private/snapshot", { headers: authHeaders("admin@plnt.test") })).json(), row = view.view.tasks.find((x) => x.id === t.id).markets.MY.hero; assert(row.state === "available" && row.width === 720 && row.height === 1280 && row.recovery.state === "image_recovered", JSON.stringify(row));
    const again = await runCycle(hooks); assert(again.recovered === 0, "nothing is processed twice"); const now = J("state/hero-index.json").entries; assert(kept.every(([k, hash]) => now[k] && now[k].hs === hash), "images that were already correct are untouched");
    const p2 = await browser.newPage(); await p2.goto(`${url}/__harness/login?email=admin@plnt.test&next=/tasks.html`); await p2.waitForSelector(`[data-fh-row="${t.id}"] img`); await p2.waitForFunction((id) => document.querySelector(`[data-fh-row="${id}"] img`).naturalWidth > 0, t.id);
  } finally { await browser.close(); }
});
console.log(`\n${results.filter(Boolean).length} / ${results.length} runner scenarios passed`);
process.exit(results.every(Boolean) ? 0 : 1);
