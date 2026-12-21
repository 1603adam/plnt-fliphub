// Browser measurement: page-load time and request counts for a sequence of employee navigations.
// node measure.mjs <label> <worker.js> <frontendDir> <readyExpr> <step1> <step2> ...
// A step is "goto:<path>" (full page load) or "click:<css selector>" (in-app navigation).
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const __dir = fileURLToPath(new URL(".", import.meta.url));
const pwModule = await import(createRequire(import.meta.url).resolve("playwright", { paths: [process.cwd(), __dir, "/opt/npm-tools/node_modules"] }));
const chromium = pwModule.chromium || (pwModule.default && pwModule.default.chromium);
const CHROME = process.env.CHROME_PATH || undefined;
import { startServer } from "./server.mjs";
import { landingHtml } from "./mocks.mjs";

const [label, worker, frontend, readyExpr, ...steps] = process.argv.slice(2);
const latency = Number(process.env.LATENCY || 600);
const { server, harness, url } = await startServer({ worker, frontend, port: 0, latency });
if (process.env.PRESYNC === "1") { await harness.cron(); }
const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--disable-background-networking", "--disable-component-update", "--no-first-run"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.route(/^(?!http:\/\/127\.0\.0\.1)/, async (route) => {
  const u = new URL(route.request().url());
  if (/kedaisini\.com|grabsini\.com|ordersini\.co/.test(u.hostname)) return route.fulfill({ status: 200, contentType: "text/html", body: landingHtml(u.hostname) });
  return route.abort();
});
const page = await context.newPage();
const apiLog = [];
page.on("request", (r) => { if (r.url().includes("/api/fh/")) apiLog.push(new URL(r.url()).pathname + new URL(r.url()).search); });
await page.goto(url + "/__harness/login?email=admin@plnt.test&next=/__harness/stats");
const results = [];
for (const step of steps) {
  await fetch(url + "/__harness/reset-stats");
  apiLog.length = 0;
  const t0 = Date.now();
  if (step.startsWith("goto:")) await page.goto(url + step.slice(5), { waitUntil: "domcontentloaded" });
  else if (step.startsWith("click:")) await page.click(step.slice(6));
  let ready = true;
  try { await page.waitForFunction(readyExpr, null, { timeout: 60000, polling: 50 }); } catch (e) { ready = false; }
  const ms = Date.now() - t0;
  const stats = await (await fetch(url + "/__harness/stats")).json();
  results.push({ step, ready, ms, browserApiRequests: apiLog.length, clickupCalls: stats.clickupCalls, clickupWrites: stats.clickupWrites, apiPaths: [...new Set(apiLog.map((p) => p.split("?")[0]))] });
}
console.log(JSON.stringify({ label, latencyMs: latency, results }, null, 2));
await browser.close();
server.close();
process.exit(0);
