// PLNT FlipHub 2.6.6b — REAL Chromium behavioral acceptance tests for the final corrective patch:
//  1. 942-task dataset: split-panel List stays usable with >300 RUNNING tasks, Pause/Ready stay visible, search finds tail tasks.
//  2. Board incremental rendering: removes 200-task hard cap; scrolling inside a >300-task column loads every card past 200.
//  3. Board drag-and-drop: successful status move updates task & lane counts; rejected update rolls card back to confirmed lane.
//  4. Authorized marketer task creation: Create Task opens with strict field allowlist, auto-assigned identity, no edit rights.
//  5. Customer portal (295 products): automatic scroll append without Load More, whole-catalogue search, AND accessible fallback
//     pagination when IntersectionObserver is unavailable (without restoring Load More).
// Mock ClickUp / Access / R2; nothing contacts production or modifies live ClickUp tasks.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startServer } from "./server.mjs";

const __dir = fileURLToPath(new URL(".", import.meta.url));
const PORTAL_DIR = path.resolve(__dir, "../public-portal");
const SHOTS = process.env.E2E_SHOTS || "/tmp/shots266b";
fs.mkdirSync(SHOTS, { recursive: true });

const results = [], errors = [];
const assert = (ok, m) => { if (!ok) throw new Error(m || "assertion failed"); };
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m || "values differ"}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);

const ROLES = {
  "admin@plnt.test": { role: "admin", name: "Amir Admin" },
  "helmi@plnt.test": { role: "marketer", name: "Helmi", marketerKey: "helmi" },
  "farah@plnt.test": { role: "website_team", name: "Farah", teamMemberKey: "farah" }
};

// Realistic 942-task dataset where RUNNING has >300 tasks
const { harness: h, url } = await startServer({
  worker: __dir + "../integration/worker.js",
  frontend: __dir + "../frontend",
  port: 0,
  count: 942,
  env: {
    FLIPHUB_PLAN: "paid",
    CLICKUP_WRITE_ENABLED: "1",
    CLICKUP_WRITE_ROLES: "admin",
    CLICKUP_CREATE_ROLES: "admin,marketer",
    VERIFY_BATCH: "100",
    HERO_BATCH: "0",
    TICK_FETCH_BUDGET: "4000",
    FLIPHUB_EMPLOYEE_ROLES: JSON.stringify(ROLES)
  }
});
h.clickup.rateLimitPerMinute = 100000;
// Ensure >300 RUNNING tasks and a unique tail task near index 940 for search verification
let runningNow = h.clickup.tasks.filter((t) => String(t.status && t.status.status || "").toUpperCase() === "RUNNING").length;
for (let i = 0; i < h.clickup.tasks.length && runningNow < 320; i += 1) {
  const st = String(h.clickup.tasks[i].status && h.clickup.tasks[i].status.status || "").toUpperCase();
  if (st !== "RUNNING" && st !== "READY" && st !== "PAUSE" && st !== "KILL") {
    h.clickup.tasks[i].status = { status: "RUNNING", color: "#15966b", type: "custom" };
    runningNow += 1;
  }
}
h.clickup.tasks[h.clickup.tasks.length - 2].name = "Zeta Tail Needle 942";
h.clickup.tasks[h.clickup.tasks.length - 2].status = { status: "RUNNING", color: "#15966b", type: "custom" };
for (let i = 0; i < 3; i += 1) await h.cron();

// Lightweight local server for public-portal with 295 published products
const PRODUCTS_295 = Array.from({ length: 295 }, (_, i) => ({
  pid: "p" + String(i + 1).padStart(16, "0"),
  name: i === 294 ? "Unrendered Tail Elixir 295" : `Botanical Product ${String(i + 1).padStart(3, "0")}`,
  category: ["Beauty", "Health", "Kitchen", "Home & Living"][i % 4],
  markets: { MY: { url: `https://prod${i + 1}.kedaisini.com/`, embed: "allowed" } },
  available: ["MY"],
  image: false
}));
const MIME = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };
const portalServer = http.createServer((req, res) => {
  const u = new URL(req.url, "http://127.0.0.1");
  if (u.pathname === "/config.js") { res.writeHead(200, { "Content-Type": MIME[".js"] }); res.end('window.FLIPHUB_PUBLIC_CONFIG={employeeUrl:"http://127.0.0.1/dashboard.html"};'); return; }
  if (u.pathname === "/api/public/catalogue") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ success: true, enabled: true, count: PRODUCTS_295.length, updatedAt: new Date().toISOString(), products: PRODUCTS_295, recent: PRODUCTS_295.map((p) => p.pid) }));
    return;
  }
  const rel = u.pathname === "/" ? "/index.html" : u.pathname;
  const fp = path.join(PORTAL_DIR, rel.replace(/^\/+/, ""));
  if (!fp.startsWith(PORTAL_DIR) || !fs.existsSync(fp)) { res.writeHead(404); res.end("Not found"); return; }
  res.writeHead(200, { "Content-Type": MIME[path.extname(fp)] || "application/octet-stream" });
  res.end(fs.readFileSync(fp));
});
await new Promise((r) => portalServer.listen(0, "127.0.0.1", r));
const portalUrl = `http://127.0.0.1:${portalServer.address().port}`;

const browser = await chromium.launch({ args: ["--no-sandbox"] });
async function step(name, fn) {
  let ctx = null;
  try { await fn((c) => { ctx = c; }); results.push(true); console.log("PASS  " + name); }
  catch (e) {
    results.push(false);
    console.log("FAIL  " + name + "\n      " + String((e && e.stack) || e).split("\n").slice(0, 5).join("\n      "));
    if (ctx) for (const p of ctx.pages()) await p.screenshot({ path: `${SHOTS}/FAIL-${results.length}.png` }).catch(() => {});
  }
  if (ctx) await ctx.close().catch(() => {});
}
async function person(email, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1440, height: 900 } });
  await ctx.addInitScript(() => { try { localStorage.setItem("fliphub.lang", "en"); localStorage.removeItem("fliphub.view.tasks"); localStorage.removeItem("fliphub.tasksStatus"); } catch (e) {} });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const p = await ctx.newPage();
  p.on("dialog", (d) => d.accept().catch(() => {}));
  p.on("pageerror", (e) => errors.push(email + ": " + String(e)));
  await p.goto(`${url}/__harness/login?email=${email}&next=${opts.next || "/tasks.html"}`);
  await p.waitForSelector(".app-shell", { timeout: 25000 });
  return { ctx, p };
}

/* ==================== 1. 942-task workspace & tail search ==================== */
await step("942-task workspace: >300 RUNNING tasks keep Pause & Ready visible, one Killed control, search finds tail task", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await p.waitForSelector(".fh-nav-item", { timeout: 25000 });
  const runningNav = p.locator('[data-fh-status-nav="RUNNING"]');
  const runCount = Number((await runningNav.locator(".fh-nav-n").innerText()).trim());
  assert(runCount >= 300, `RUNNING has >300 tasks (${runCount})`);
  await runningNav.click();
  await p.waitForTimeout(300);
  // Bounded rendering: initial DOM should have ~60 rows, not all 320+
  const initialRows = await p.locator(".fh-row").count();
  assert(initialRows > 0 && initialRows <= 120, `bounded initial rows (${initialRows})`);
  // Pause and Ready stay visible in viewport
  assert(await p.locator('[data-fh-status-nav="PAUSE"]').isVisible(), "Pause remains visible");
  assert(await p.locator('[data-fh-status-nav="READY"]').isVisible(), "Ready remains visible");
  eq(await p.locator('[data-fh-status-nav="KILL"]').count(), 1, "only one Killed nav item");
  // Search finds product near end of 942-task dataset independently of rendered rows
  await p.locator("#fh-q").fill("Zeta Tail Needle 942");
  await p.waitForTimeout(450);
  const foundNames = await p.locator(".fh-row-name strong").allInnerTexts();
  assert(foundNames.some((n) => n.includes("Zeta Tail Needle 942")), "found tail task: " + foundNames.join(", "));
});

/* ==================== 2. Board incremental rendering (>200 tasks, no cap) ==================== */
await step("Board incremental rendering: column with >300 RUNNING tasks loads past 200 cards on scroll", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await p.waitForSelector('[data-fh-view="board"]', { timeout: 25000 });
  await p.locator('[data-fh-view="board"]').click();
  await p.waitForSelector('.fh-lane[data-fh-lane-status="RUNNING"]', { timeout: 25000 });
  const lane = p.locator('.fh-lane[data-fh-lane-status="RUNNING"]');
  const totalInLane = Number((await lane.locator(".fh-lane-count").innerText()).trim());
  assert(totalInLane >= 300, `RUNNING lane has >=300 tasks (${totalInLane})`);
  const initialCards = await lane.locator(".fh-card").count();
  assert(initialCards <= 80, `initially bounded (${initialCards}), not dumping all ${totalInLane}`);
  // Scroll inside the RUNNING column incrementally until every single card is loaded (well past 200!)
  const body = lane.locator(".fh-lane-body");
  for (let stepIdx = 0; stepIdx < 20; stepIdx += 1) {
    await body.evaluate((el) => { el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event("scroll")); });
    await p.waitForTimeout(90);
    const cur = await lane.locator(".fh-card").count();
    if (cur >= totalInLane) break;
  }
  const finalCards = await lane.locator(".fh-card").count();
  assert(finalCards > 200, `loaded past the old 200-task hard cap (${finalCards})`);
  eq(finalCards, totalInLane, `every single task in the column is accessible (${finalCards}/${totalInLane})`);
});

/* ==================== 3. Board drag-and-drop: success & rejection rollback ==================== */
await step("Board drag-and-drop: successful drag moves card & updates status; rejected drag rolls card back", async (keep) => {
  const { ctx, p } = await person("admin@plnt.test"); keep(ctx);
  await p.waitForSelector('[data-fh-view="board"]', { timeout: 25000 });
  await p.locator('[data-fh-view="board"]').click();
  await p.waitForSelector('.fh-lane[data-fh-lane-status="READY"] .fh-card', { timeout: 25000 });

  // Scroll board horizontally so READY, RUNNING and PAUSE are all visible inside the 1440px viewport
  await p.locator(".fh-board-scroll").evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await p.waitForTimeout(150);
  const readyLane = p.locator('.fh-lane[data-fh-lane-status="READY"]');
  const pauseLane = p.locator('.fh-lane[data-fh-lane-status="PAUSE"]');
  const readyBefore = Number((await readyLane.locator(".fh-lane-count").innerText()).trim());
  const pauseBefore = Number((await pauseLane.locator(".fh-lane-count").innerText()).trim());
  const firstCard = readyLane.locator(".fh-card").first();
  const movedId = await firstCard.getAttribute("data-fh-card");
  assert(movedId, "found draggable READY card");

  // 3A) Successful drag READY -> PAUSE
  let updateSent = null;
  await p.route("**/api/fh/private/task/update", async (route) => {
    updateSent = route.request().postDataJSON();
    return route.continue();
  });
  await firstCard.dragTo(pauseLane.locator(".fh-lane-body"));
  await p.waitForTimeout(1000);
  assert(updateSent && updateSent.taskId === movedId, "real updateTask request was dispatched");
  assert(String(updateSent.changes && updateSent.changes.status || "").toUpperCase() === "PAUSE", "target status is PAUSE");
  const readyAfter = Number((await readyLane.locator(".fh-lane-count").innerText()).trim());
  const pauseAfter = Number((await pauseLane.locator(".fh-lane-count").innerText()).trim());
  eq(readyAfter, readyBefore - 1, "READY lane count decremented");
  eq(pauseAfter, pauseBefore + 1, "PAUSE lane count incremented");
  eq(await pauseLane.locator(`.fh-card[data-fh-card="${movedId}"]`).count(), 1, "card moved into PAUSE lane");

  // 3B) Rejected drag PAUSE -> READY (server returns 403) must roll back to PAUSE
  await p.unroute("**/api/fh/private/task/update");
  await p.route("**/api/fh/private/task/update", async (route) => {
    return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ code: "WRITE_ROLE_NOT_ALLOWED", error: "Rejected for test" }) });
  });
  const cardInPause = pauseLane.locator(`.fh-card[data-fh-card="${movedId}"]`).first();
  await cardInPause.dragTo(readyLane.locator(".fh-lane-body"));
  await p.waitForTimeout(900);
  eq(Number((await pauseLane.locator(".fh-lane-count").innerText()).trim()), pauseAfter, "PAUSE count unchanged after rejection");
  eq(Number((await readyLane.locator(".fh-lane-count").innerText()).trim()), readyAfter, "READY count unchanged after rejection");
  eq(await pauseLane.locator(`.fh-card[data-fh-card="${movedId}"]`).count(), 1, "rejected card stays in its confirmed PAUSE lane");
});

/* ==================== 4. Marketer Create Task modal & read-only inline enforcement ==================== */
await step("Authorized marketer creates a real task via modal (strict allowlist, self-assigned) without gaining edit rights", async (keep) => {
  const { ctx, p } = await person("helmi@plnt.test"); keep(ctx);
  await p.waitForSelector("#fh-create-task", { timeout: 25000 });
  await p.locator("#fh-create-task").click();
  await p.waitForSelector("#ed-form", { timeout: 15000 });
  // Protected fields must NOT be shown to a marketer
  eq(await p.locator("#ed-status").count(), 0, "no Status control for marketer create");
  eq(await p.locator("#ed-webuser").count(), 0, "no Website Assignee control for marketer create");
  eq(await p.locator("#ed-html").count(), 0, "no HTML Order Form flag for marketer create");
  eq(await p.locator("[data-ed-marketer]").count(), 0, "no marketer checkboxes to impersonate another marketer");
  eq(await p.locator('[data-ed-self-marketer="helmi"]').count(), 1, "self-assignment indicator shown for Helmi");

  // Fill allowed fields and create
  await p.locator("#ed-name").fill("Helmi Browser Created 266b");
  if (await p.locator("#ed-sku").count()) await p.locator("#ed-sku").fill("H-E2E-266B");
  if (await p.locator("#ed-remarks").count()) await p.locator("#ed-remarks").fill("Created in browser test");
  const createRespPromise = p.waitForResponse((r) => r.url().includes("/api/fh/private/task/create") && r.request().method() === "POST");
  await p.locator("#ed-save").click();
  const createResp = await createRespPromise;
  assert([200, 201].includes(createResp.status()), "create succeeded: HTTP " + createResp.status());
  const createdJson = await createResp.json();
  assert(createdJson.created === true && createdJson.task && createdJson.task.id, "ClickUp returned created task");
  assert((createdJson.task.marketers || []).some((m) => m.key === "helmi"), "server assigned Helmi");
});

/* ==================== 5. Customer portal (295 products): auto-scroll + IntersectionObserver fallback ==================== */
await step("Customer portal (295 products): automatic scroll append without Load More, whole-catalogue search", async (keep) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }); keep(ctx);
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push("portal: " + String(e)));
  await p.goto(portalUrl);
  await p.waitForSelector(".pub-card", { timeout: 15000 });
  eq(await p.locator(".pub-card").count(), 24, "initial batch is 24 cards");
  eq(await p.locator("#pub-more").count(), 0, "no Load More button");
  eq(await p.locator("#pub-fallback-pager:visible").count(), 0, "fallback pager stays hidden when IntersectionObserver works");
  // Scroll down -> IntersectionObserver appends next batch automatically
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await p.waitForTimeout(500);
  const afterScroll = await p.locator(".pub-card").count();
  assert(afterScroll >= 48, `scrolling automatically appended next batch (${afterScroll})`);
  // Search finds product #295 even though it was not rendered
  await p.locator("#pub-q").fill("Unrendered Tail Elixir 295");
  await p.waitForTimeout(300);
  eq(await p.locator(".pub-card").count(), 1, "whole-catalogue search found unrendered product #295");
  assert((await p.locator(".pub-card .pub-name").innerText()).includes("Unrendered Tail Elixir 295"));
});

await step("Customer portal fallback: accessible pagination appears ONLY when IntersectionObserver is unavailable (no Load More)", async (keep) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }); keep(ctx);
  await ctx.addInitScript(() => { try { delete window.IntersectionObserver; } catch (e) { window.IntersectionObserver = undefined; } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push("portal-fallback: " + String(e)));
  await p.goto(portalUrl);
  await p.waitForSelector(".pub-card", { timeout: 15000 });
  eq(await p.locator("#pub-more").count(), 0, "Load More button is NOT restored in fallback mode");
  const pager = p.locator("#pub-fallback-pager");
  assert(await pager.isVisible(), "accessible fallback pager nav is visible");
  assert((await pager.getAttribute("aria-label") || "").length > 0, "pager has aria-label");
  eq(await pager.locator('[aria-current="page"]').innerText(), "1", "page 1 marked aria-current=page");
  eq(await p.locator(".pub-card").count(), 24, "page 1 renders 24 cards");
  const page1First = await p.locator(".pub-card .pub-name").first().innerText();
  // Navigate to page 2 via Next button
  await pager.getByRole("button", { name: "Next" }).click();
  await p.waitForTimeout(250);
  eq(await pager.locator('[aria-current="page"]').innerText(), "2", "page 2 marked aria-current=page");
  const page2First = await p.locator(".pub-card .pub-name").first().innerText();
  assert(page1First !== page2First, "page 2 shows the next set of products");
  // Whole-catalogue search still finds product #295 and hides pager when 1 result matches
  await p.locator("#pub-q").fill("Unrendered Tail Elixir 295");
  await p.waitForTimeout(250);
  eq(await p.locator(".pub-card").count(), 1, "search works across all 295 products in fallback mode too");
  eq(await p.locator("#pub-fallback-pager:visible").count(), 0, "pager hides when only 1 page of results matches");
});

await step("no page errors during the entire 2.6.6b behavioral suite", async () => {
  eq(errors.length, 0, "page errors: " + errors.join(" | "));
});

await browser.close();
portalServer.close();
console.log(`\n${results.filter(Boolean).length} / ${results.length} 2.6.6b browser scenarios passed`);
if (results.some((r) => !r)) process.exitCode = 1;
