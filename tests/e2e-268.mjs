// PLNT FlipHub 2.6.8 — Real Chromium behavioural acceptance suite:
//  1. Unattended remote browser runner: HTTP 200 maintenance page rejected -> external_website_failure (non-terminal) ->
//     website recovers at the SAME URL with zero employee browser open -> scheduled cron wakes job -> runner recovers
//     720x1280 portrait hero -> verified byte-for-byte on private & public customer routes.
//  2. Employee Websites view: website experiencing downtime retains and displays its real stored hero image with a compact
//     "Temporarily Unavailable" indicator (never "Image Unavailable").
//  3. Settings -> Website Health & Images diagnostics: honest runner state and real measured counts.
//  4. 2.6.7 B preservation: Urgent & unassigned request ranking, instant inline picker, and zero JS errors.

import fs from "node:fs";
import { createHash } from "node:crypto";
import { chromium } from "playwright";
import { startServer, authHeaders } from "./server.mjs";
import { runCycle } from "../integration/recovery-runner.mjs";
import { verifyPublicDelivery } from "./hero-recover.mjs";
import publicWorker from "../integration/public-worker.js";

const ROOT = new URL("..", import.meta.url).pathname;
const SHOTS = process.env.E2E_SHOTS || "/tmp/shots268";
fs.mkdirSync(SHOTS, { recursive: true });

const TOKEN = "e2e-268-scoped-recovery-token-0123456789abcdef";
const results = [], pageErrors = [];
const assert = (ok, msg) => { if (!ok) throw new Error(msg || "assertion failed"); };
const sha = (b) => createHash("sha256").update(b).digest("hex");

function healthyHost(stem, domain = "kedaisini.com") {
  for (let n = 1; n < 200; n += 1) {
    const c = `${stem}${n}.${domain}`;
    if (createHash("md5").update(c).digest()[0] % 20 >= 7) return c;
  }
  return `${stem}.${domain}`;
}

const ROLES = {
  "admin@plnt.test": { role: "admin", name: "Amir Admin" },
  "helmi@plnt.test": { role: "marketer", name: "Helmi", marketerKey: "helmi" }
};

const { server, harness: h, url } = await startServer({
  worker: ROOT + "integration/worker.js",
  frontend: ROOT + "frontend",
  port: 0,
  count: 36,
  env: {
    FLIPHUB_PLAN: "paid",
    VERIFY_BATCH: "200",
    HERO_BATCH: "40",
    TICK_FETCH_BUDGET: "4000",
    PUBLIC_AUTO_PUBLISH: "1",
    CLICKUP_WRITE_ENABLED: "1",
    CLICKUP_WRITE_ROLES: "admin",
    FLIPHUB_RECOVERY_TOKEN: TOKEN,
    FLIPHUB_RECOVERY_MAX_ATTEMPTS: "2",
    FLIPHUB_RECOVERY_BATCH: "6",
    FLIPHUB_RECOVERY_CONCURRENCY: "2",
    FLIPHUB_EMPLOYEE_ROLES: JSON.stringify(ROLES)
  }
});
h.clickup.rateLimitPerMinute = 100000;

// Seed one urgent unassigned REQUEST task to verify 2.6.7 B preservation alongside 2.6.8
const reqTask = h.clickup.tasks.find((t) => t.status.status === "REQUEST") || h.clickup.addTask("Urgent Request 268", { status: { status: "REQUEST", color: "#9333ea", type: "open" } });
h.clickup.touch(reqTask, { priority: { id: "1", priority: "urgent" } });
h.clickup.setField(reqTask, "websiteAssignee", []);

// Seed a healthy RUNNING website that will later go temporarily offline AFTER its hero is stored
const lkgHost = healthyHost("kopilkg268", "kedaisini.com");
const lkgTask = h.clickup.addTask("Kopi LKG Preserved 268", { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
h.clickup.setField(lkgTask, "myLink", `https://${lkgHost}`);
h.clickup.setField(lkgTask, "sgLink", undefined);

for (let i = 0; i < 4; i += 1) await h.cron();

const browser = await chromium.launch({ args: ["--no-sandbox"] });

async function step(name, fn) {
  let ctx = null;
  try {
    await fn((c) => { ctx = c; });
    results.push(true);
    console.log("PASS  " + name);
  } catch (err) {
    results.push(false);
    console.log("FAIL  " + name + "\n      " + String((err && err.stack) || err).split("\n").slice(0, 5).join("\n      "));
  } finally {
    if (ctx) await ctx.close().catch(() => {});
  }
}

await step("Unattended lifecycle: HTTP 200 maintenance rejected -> non-terminal external_website_failure -> same-URL recovery -> 720x1280 hero delivered privately & publicly", async () => {
  const jsHost = healthyHost("jsonly268", "ordersini.co");
  let maintenanceMode = true;

  // Worker-side mock: while in maintenanceMode, returns HTTP 200 maintenance HTML; once recovered, returns client-rendered JS shell
  h.web.formOverrides.set(jsHost, () => Response.json({ success: false }, { status: 404 }));
  h.web.overrides.set(jsHost, () => maintenanceMode
    ? new Response("<!doctype html><html><head><title>Site Under Maintenance</title></head><body><h1>We'll be back soon</h1></body></html>", { status: 200, headers: { "Content-Type": "text/html" } })
    : new Response("<!doctype html><html><head><title>JS Product 268</title></head><body><div id='app'></div><script src='/app.js'></script></body></html>", { status: 200, headers: { "Content-Type": "text/html" } })
  );

  // Create real PNG artwork inside Chromium canvas (720 x 1280 portrait)
  const artPage = await browser.newPage();
  const portraitArt = Buffer.from(await artPage.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 720; c.height = 1280;
    const g = c.getContext("2d");
    for (let i = 0; i < 48; i += 1) {
      g.fillStyle = `hsl(${(i * 11) % 360}, 68%, ${34 + (i % 5) * 9}%)`;
      g.fillRect((i % 6) * 120, Math.floor(i / 6) * 160, 120, 160);
    }
    g.fillStyle = "#ffffff"; g.font = "bold 72px sans-serif"; g.fillText("PLNT 268", 160, 620);
    return c.toDataURL("image/png").split(",")[1];
  }), "base64");
  await artPage.close();

  const CDN_IMG = "https://cdn.luxana.app/builder/268/portrait-hero.png";
  // Also allow Worker's verifyRendered / store checks if needed
  const origWebHandle = h.web.handle.bind(h.web);
  h.web.handle = async (req) => {
    if (req.url === CDN_IMG) return new Response(portraitArt, { status: 200, headers: { "Content-Type": "image/png" } });
    return origWebHandle(req);
  };

  const prepareBrowserRoutes = async (ctx) => {
    await ctx.route(`https://${jsHost}/**`, (route) => {
      if (maintenanceMode) {
        return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><html><head><title>Scheduled Maintenance</title></head><body><h1>Website is under maintenance</h1><img src='https://cdn.luxana.app/builder/268/maint.png' style='width:90%'></body></html>" });
      }
      return route.fulfill({
        status: 200, contentType: "text/html",
        body: `<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0}</style><div id="app"></div><script>setTimeout(function(){document.getElementById("app").innerHTML='<h1>JS Product 268</h1><img src="${CDN_IMG}" style="width:92%"><div style="height:1400px">details</div>'},250)</script>`
      });
    });
    await ctx.route("https://cdn.luxana.app/**", (route) => route.fulfill({ status: 200, contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: portraitArt }));
  };

  // Add the task while website is in HTTP 200 maintenance mode (zero browser session on FlipHub!)
  const jsTask = h.clickup.addTask("JS Autonomous Product 268", { status: { status: "RUNNING", color: "#16a34a", type: "custom" } });
  h.clickup.setField(jsTask, "myLink", `https://${jsHost}`);
  h.clickup.setField(jsTask, "sgLink", undefined);

  await h.cron();
  await h.cron();
  const vMaint = JSON.parse(h.bucket.textOf(`verification/${jsTask.id}/MY.json`));
  assert(vMaint.status !== "verified" && vMaint.reason === "MAINTENANCE_PAGE", "Worker rejected HTTP 200 maintenance page: " + JSON.stringify(vMaint));

  // Now test the rendered-browser runner encountering an HTTP 200 maintenance page (e.g., JS app enters maintenance right after check)
  let workerSeesMaintenance = false;
  h.web.overrides.set(jsHost, () => workerSeesMaintenance
    ? new Response("<!doctype html><html><head><title>Site Under Maintenance</title></head><body><h1>We'll be back soon</h1></body></html>", { status: 200, headers: { "Content-Type": "text/html" } })
    : new Response("<!doctype html><html><head><title>JS Product 268</title></head><body><div id='app'></div><script src='/app.js'></script></body></html>", { status: 200, headers: { "Content-Type": "text/html" } })
  );
  const key = `${jsTask.id}::MY`;
  const vIdxReady = JSON.parse(h.bucket.textOf("state/verification-index.json"));
  vIdxReady.entries[key].n = Math.round(Date.now() / 1000) - 5;
  await h.bucket.put("state/verification-index.json", JSON.stringify(vIdxReady));
  await h.cron();
  await h.cron();

  // Runner inspects HTTP 200 maintenance page in real Chromium -> rejects it as external_website_failure (IMMEDIATE_COOLDOWN_REASONS)
  const cyc = await runCycle({ browser, prepare: prepareBrowserRoutes, log: () => {}, settings: { site: url, token: TOKEN, batch: 6, portal: "" } });
  assert(cyc.recovered === 0 && cyc.leased >= 1, "maintenance page leased and rejected by rendered browser: " + JSON.stringify(cyc));
  const qMaint = JSON.parse(h.bucket.textOf("state/auto-hero/queue.json")).items.find((x) => x.key === key);
  assert(qMaint.stage === "external_website_failure" && qMaint.reason === "MAINTENANCE_PAGE" && qMaint.recheckAt, "classified as external_website_failure with future recheckAt: " + JSON.stringify(qMaint));

  // Website goes through downtime and then recovers at the EXACT SAME URL — zero ClickUp edits, zero employee browser open!
  maintenanceMode = false;
  const vIdxDown = JSON.parse(h.bucket.textOf("state/verification-index.json"));
  vIdxDown.entries[key] = { o: `https://${jsHost}`, s: "r", r: "MAINTENANCE_PAGE", a: 2, c: Math.round(Date.now() / 1000) - 600, n: Math.round(Date.now() / 1000) - 5, lg: 2 };
  await h.bucket.put("state/verification-index.json", JSON.stringify(vIdxDown));

  // Unattended scheduled Worker runs detect same-URL recovery and wake the browser recovery job!
  await h.cron();
  await h.cron();
  const vRestored = JSON.parse(h.bucket.textOf(`verification/${jsTask.id}/MY.json`));
  assert(vRestored.status === "verified" && vRestored.recovered_at, "same-URL recovery detected automatically");

  // Unattended remote browser runner executes cycle and recovers genuine 720x1280 portrait hero!
  const recoveredCycle = await runCycle({ browser, prepare: prepareBrowserRoutes, log: () => {}, settings: { site: url, token: TOKEN, batch: 6, portal: "" } });
  assert(recoveredCycle.recovered >= 1, "remote runner recovered the hero after same-URL recovery: " + JSON.stringify(recoveredCycle));
  for (let i = 0; i < 3; i += 1) { await h.settle(); await h.cron(); }

  const privRes = await h.call(`/api/fh/private/assets/${jsTask.id}/my/hero`, { headers: authHeaders("admin@plnt.test") });
  assert(privRes.status === 200 && sha(Buffer.from(await privRes.arrayBuffer())) === sha(portraitArt), "private route delivers exact 720x1280 bytes");
  const pubCheck = await verifyPublicDelivery("https://portal.test", jsTask.id, sha(portraitArt), (u, init) => publicWorker.fetch(new Request(u, init), { FLIPHUB_ASSETS: h.bucket }));
  assert(pubCheck.ok && pubCheck.exactMatch, "public customer route delivers exact 720x1280 bytes: " + JSON.stringify(pubCheck));
});

await step("Employee Websites view: offline website retains real stored hero image + 'Temporarily Unavailable' badge; Settings shows honest 2.6.8 diagnostics", async (keep) => {
  // Put lkgHost into temporary downtime AFTER its genuine hero was stored
  h.web.overrides.set(lkgHost, () => new Response("Origin Down", { status: 502 }));
  const vIdx = JSON.parse(h.bucket.textOf("state/verification-index.json"));
  vIdx.entries[`${lkgTask.id}::MY`] = { o: `https://${lkgHost}`, s: "r", r: "HTTP_502", a: 1, c: Math.round(Date.now() / 1000), n: Math.round(Date.now() / 1000) + 300, lg: 2 };
  vIdx.version = "down-" + Date.now().toString(36);
  await h.bucket.put("state/verification-index.json", JSON.stringify(vIdx));
  await h.cron();

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  keep(ctx);
  await ctx.addInitScript(() => { try { localStorage.setItem("fliphub.lang", "en"); } catch (e) {} });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  await page.goto(`${url}/__harness/login?email=admin@plnt.test&next=/websites.html`);
  await page.waitForSelector(".d-card", { timeout: 25000 });
  await page.fill("#f-q", "Kopi LKG Preserved 268");
  await page.waitForTimeout(350);

  const card = page.locator(`.d-card[data-id="${lkgTask.id}"]`);
  assert((await card.count()) === 1, "offline product card is visible in Websites directory");
  await page.waitForFunction((id) => {
    const img = document.querySelector(`.d-card[data-id="${id}"] img[data-hero-img]`);
    return Boolean(img && img.complete && img.naturalWidth > 0);
  }, lkgTask.id, { timeout: 10000 });
  assert((await card.locator("[data-site-offline]").count()) === 1, "compact Temporarily Unavailable badge is shown on preserved hero");
  assert(/Temporarily Unavailable/.test(await card.locator("[data-site-offline]").innerText()), "badge text says Temporarily Unavailable");
  assert(!/Image Unavailable/i.test(await card.innerText()), "never claims Image Unavailable when stored hero exists");
  await page.screenshot({ path: `${SHOTS}/1-employee-offline-lkg-preserved.png` });

  // Verify Settings -> Website Health diagnostics
  await page.goto(`${url}/settings.html?tab=health`);
  await page.waitForSelector("text=Autonomous Website Health & Recovery", { timeout: 20000 });
  const healthText = await page.locator("#app").innerText();
  assert(/Eligible websites/i.test(healthText) && /Temporarily unavailable/i.test(healthText) && /Recovered today/i.test(healthText), "health monitoring metrics rendered");
  assert(/Browser runner: healthy/i.test(healthText), "honest runner status reflects verified runner execution");
  await page.screenshot({ path: `${SHOTS}/2-settings-autonomous-health.png` });

  // Verify 2.6.7 B preservation: Tasks urgent & unassigned ranking + fast inline picker
  await page.goto(`${url}/tasks.html`);
  await page.waitForSelector(".fh-nav-item", { timeout: 20000 });
  await page.locator('[data-fh-status-nav="REQUEST"]').click();
  await page.waitForTimeout(200);
  const firstRow = page.locator(".fh-row").first();
  assert(await firstRow.evaluate((el) => el.classList.contains("is-urgent-open")), "Urgent & unassigned request still ranks first with highlight");

  await firstRow.locator("[data-fh-open]").click();
  await page.waitForSelector('.tw-modal .td-field.is-writable[data-key="priority"]', { timeout: 10000 });
  const t0 = Date.now();
  await page.locator('.tw-modal .td-field[data-key="priority"]').click();
  await page.waitForSelector('.td-field[data-key="priority"] .fhsel', { timeout: 5000 });
  const pickerMs = Date.now() - t0;
  assert(pickerMs < 400, `inline priority picker opened quickly (${pickerMs}ms)`);
  await page.screenshot({ path: `${SHOTS}/3-preserved-267-urgent-and-picker.png` });
});

await step("Zero uncaught JavaScript errors across all 2.6.8 browser scenarios", async () => {
  assert(pageErrors.length === 0, "page errors: " + pageErrors.join("; "));
});

await browser.close();
server.close();
console.log(`\n${results.filter(Boolean).length} / ${results.length} 2.6.8 browser scenarios passed`);
process.exit(results.every(Boolean) ? 0 : 1);
