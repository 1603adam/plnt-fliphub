// Local harness: runs the real FlipHub worker.js in Node with mock bindings and serves it over HTTP
// so a real browser (Playwright/Chrome) can exercise the frontend. Usage:
//   node server.mjs --worker <worker.js> --frontend <frontend dir> --port 8787 [--latency 600]
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { MockR2 } from "./mock-r2.mjs";
import { MockClickUp, MockWeb, installFetch, signAccessJwt, employeeRoles, TOKEN, LIST_ID, AUD, TEAM_HOST } from "./mocks.mjs";

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".json": "application/json" };

export function assetsBinding(frontendDir) {
  return {
    async fetch(request) {
      const url = new URL(request.url);
      let rel = decodeURIComponent(url.pathname);
      const file = path.normalize(path.join(frontendDir, rel));
      if (!file.startsWith(path.normalize(frontendDir))) return new Response("bad", { status: 400 });
      try {
        const s = await stat(file);
        if (s.isFile()) return new Response(await readFile(file), { status: 200, headers: { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" } });
      } catch (e) {}
      const notFound = await readFile(path.join(frontendDir, "404.html")).catch(() => "Not found");
      return new Response(notFound, { status: 404, headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
  };
}

export async function createHarness(opts) {
  const workerMod = await import(pathToFileURL(path.resolve(opts.worker)).href + "?v=" + Date.now());
  const worker = workerMod.default;
  const bucket = opts.bucket || new MockR2();
  const clickup = opts.clickup || new MockClickUp({ latencyMs: opts.latency || 0, count: opts.count || 881 });
  const web = opts.web || new MockWeb();
  const counters = installFetch({ clickup, web });
  const env = Object.assign({
    CLICKUP_API_TOKEN: TOKEN, CLICKUP_LIST_ID: LIST_ID, CLICKUP_WORKSPACE_ID: "90181243587",
    CF_ACCESS_TEAM_DOMAIN: `https://${TEAM_HOST}`, CF_ACCESS_AUD: AUD,
    FLIPHUB_EMPLOYEE_ROLES: employeeRoles(), FLIPHUB_ASSETS: bucket, ASSETS: assetsBinding(path.resolve(opts.frontend))
  }, opts.env || {});
  const pending = new Set();
  function ctx() {
    return { waitUntil(p) { const w = Promise.resolve(p).catch((e) => { if (opts.verbose) console.error("waitUntil error", e); }).finally(() => pending.delete(w)); pending.add(w); }, passThroughOnException() {} };
  }
  async function settle() { while (pending.size) await Promise.all([...pending]); }
  async function call(urlOrRequest, init) {
    const req = urlOrRequest instanceof Request ? urlOrRequest : new Request(new URL(urlOrRequest, "https://fliphub.test").toString(), init);
    return worker.fetch(req, env, ctx());
  }
  async function cron() {
    if (typeof worker.scheduled !== "function") return { skipped: true };
    await worker.scheduled({ cron: "*/5 * * * *", scheduledTime: Date.now(), type: "scheduled" }, env, ctx());
    await settle();
    return { ok: true };
  }
  return { worker, env, bucket, clickup, web, counters, call, cron, settle, ctx };
}

export function authHeaders(email, opts) { return { "Cf-Access-Jwt-Assertion": signAccessJwt(email, opts) }; }

export async function startServer(opts) {
  const h = await createHarness(opts);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (url.pathname === "/__harness/login") {
        const email = url.searchParams.get("email") || "admin@plnt.test";
        res.writeHead(302, { "Set-Cookie": `CF_Authorization=${signAccessJwt(email)}; Path=/; HttpOnly`, Location: url.searchParams.get("next") || "/" });
        return res.end();
      }
      if (url.pathname === "/__harness/logout") { res.writeHead(200, { "Set-Cookie": "CF_Authorization=; Path=/; Max-Age=0" }); return res.end("ok"); }
      if (url.pathname === "/__harness/stats") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ clickupCalls: h.clickup.calls.length, clickupWrites: h.clickup.writeCalls().length, upstream: h.counters, r2: h.bucket.ops, tasks: h.clickup.tasks.length }));
      }
      if (url.pathname === "/__harness/reset-stats") { h.clickup.calls = []; Object.keys(h.counters).forEach((k) => (h.counters[k] = 0)); Object.keys(h.bucket.ops).forEach((k) => (h.bucket.ops[k] = 0)); res.writeHead(200); return res.end("ok"); }
      if (url.pathname === "/__harness/cron") { const r = await h.cron(); res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify(r)); }
      if (url.pathname === "/__harness/settle") { await h.settle(); res.writeHead(200); return res.end("ok"); }
      if (url.pathname === "/__harness/clickup") {
        if (url.searchParams.has("failAll")) h.clickup.failAll = url.searchParams.get("failAll") === "1";
        if (url.searchParams.has("latency")) h.clickup.latencyMs = Number(url.searchParams.get("latency"));
        res.writeHead(200); return res.end("ok");
      }
      if (url.pathname === "/__harness/mutate") {
        const action = url.searchParams.get("action");
        const t = h.clickup.tasks[Number(url.searchParams.get("index") || 0)];
        if (action === "rename") h.clickup.touch(t, { name: url.searchParams.get("name") || "Renamed" });
        if (action === "status") { const s = url.searchParams.get("status"); h.clickup.touch(t, { status: { status: s, color: "#16a34a", type: "custom" } }); }
        if (action === "add") h.clickup.addTask(url.searchParams.get("name") || "New task from ClickUp");
        res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ id: t && t.id }));
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const headers = new Headers();
      Object.entries(req.headers).forEach(([k, v]) => { if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v); });
      const scheme = /^http:/i.test(String(req.headers.origin || "")) ? "http" : "https";   // keep the Worker's same-origin check meaningful for real browsers
      const request = new Request(`${scheme}://${req.headers.host}${req.url}`, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks), redirect: "manual" });
      const response = await h.worker.fetch(request, h.env, h.ctx());
      const out = {};
      response.headers.forEach((v, k) => { out[k] = v; });
      res.writeHead(response.status, out);
      if (response.body && req.method !== "HEAD") res.end(Buffer.from(await response.arrayBuffer())); else res.end();
    } catch (err) {
      res.writeHead(500); res.end("harness error: " + (err && err.stack || err));
    }
  });
  await new Promise((resolve) => server.listen(opts.port || 8787, "127.0.0.1", resolve));
  return { server, harness: h, url: `http://127.0.0.1:${server.address().port}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = Object.fromEntries(process.argv.slice(2).reduce((acc, cur, i, arr) => { if (cur.startsWith("--")) acc.push([cur.slice(2), arr[i + 1]]); return acc; }, []));
  startServer({ worker: args.worker, frontend: args.frontend, port: Number(args.port || 8787), latency: Number(args.latency || 0), verbose: true }).then(({ url }) => console.log("harness listening on " + url));
}
