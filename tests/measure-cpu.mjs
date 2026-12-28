// Measures the Worker's own CPU time per scheduled run on the Workers Free profile, with 881 tasks.
// Each run is profiled with V8's sampling profiler (node:inspector, 50 µs interval). A sample counts as Worker CPU
// when the nearest JavaScript frame on its stack is in integration/worker.js (natives such as JSON.parse or regex
// count toward their caller); samples in the mocks (image rendering, fake ClickUp) are reported separately, as is
// garbage collection. Usage: node measure-cpu.mjs [--count 881] [--runs 120] [--out file.json]
import inspector from "node:inspector";
import { writeFileSync } from "node:fs";
import { createHarness } from "./server.mjs";
import { MockWeb } from "./mocks.mjs";

const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) => a.startsWith("--") ? [a.slice(2), all[i + 1]] : null).filter(Boolean));
const COUNT = Number(args.count || 881), RUNS = Number(args.runs || 120);
const WORKER = process.env.WORKER || new URL("../integration/worker.js", import.meta.url).pathname;
const FRONTEND = new URL("../frontend", import.meta.url).pathname;

const RealDate = Date; let offset = 0;
class FakeDate extends RealDate { constructor(...a) { if (!a.length) super(RealDate.now() + offset); else super(...a); } static now() { return RealDate.now() + offset; } }
globalThis.Date = FakeDate;

// Pre-render one realistic 1254x1254-class product image so image encoding in the mock does not pollute timings.
class FastWeb extends MockWeb {
  async handle(request) {
    const url = new URL(request.url);
    if (url.hostname === "cdn.luxana.app" || /\/wp-content\/uploads\//.test(url.pathname)) {
      this.calls.push({ method: request.method, url: url.toString() });
      if (!FastWeb.bytes) FastWeb.bytes = new Uint8Array(await (await super.handle(new Request("https://cdn.luxana.app/builder/x/y/sample-hero-8.webp"))).arrayBuffer());
      return new Response(FastWeb.bytes, { status: 200, headers: { "Content-Type": "image/webp" } });
    }
    return super.handle(request);
  }
}

const session = new inspector.Session();
session.connect();
const post = (m, p) => new Promise((res, rej) => session.post(m, p || {}, (e, r) => (e ? rej(e) : res(r))));
await post("Profiler.enable");
await post("Profiler.setSamplingInterval", { interval: 50 });

function attribute(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  profile.nodes.forEach((n) => (n.children || []).forEach((c) => parent.set(c, n.id)));
  const totals = { worker: 0, mock: 0, gc: 0, other: 0 };
  const deltas = profile.timeDeltas || [];
  profile.samples.forEach((id, i) => {
    const us = Math.max(0, deltas[i + 1] !== undefined ? deltas[i + 1] : 50);
    let node = byId.get(id);
    if (node.callFrame.functionName === "(garbage collector)") { totals.gc += us; return; }
    if (node.callFrame.functionName === "(idle)" || node.callFrame.functionName === "(program)") return;
    let bucket = "other";
    while (node) {
      const url = node.callFrame.url || "";
      if (url.includes("/integration/worker.js")) { bucket = "worker"; break; }
      if (url.includes("/tests/mocks.mjs") || url.includes("/tests/mock-r2.mjs") || url.includes("sharp")) { bucket = "mock"; break; }
      if (url && !url.startsWith("node:")) { bucket = "other"; break; }
      node = byId.get(parent.get(node.id));
    }
    totals[bucket] += us;
  });
  Object.keys(totals).forEach((k) => { totals[k] = Math.round(totals[k] / 10) / 100; });
  return totals;
}

const h = await createHarness({ worker: WORKER, frontend: FRONTEND, count: COUNT, web: new FastWeb(), env: { FLIPHUB_PLAN: "free" } });
const runs = [];
async function profiledRun(label) {
  await post("Profiler.start");
  await h.cron();
  const { profile } = await post("Profiler.stop");
  const meta = JSON.parse(h.bucket.textOf("snapshot/meta.json") || "{}");
  const t = meta.lastTick || {};
  const run = { label, workerCpuMs: attribute(profile).worker, gcMs: attribute(profile).gc, mockMs: attribute(profile).mock, estimateMs: t.cpuEstimateMs, external: t.externalFetches, r2: t.storageOps, sync: t.sync || t.error || null, viewsRebuilt: t.viewsRebuilt || 0, verified: t.verified || 0, heroes: t.heroes || 0 };
  runs.push(run);
  offset += 5 * 60000;
  return run;
}
for (let i = 0; i < 3; i += 1) await profiledRun("warm-up");   // JIT warm-up, excluded below
runs.length = 0;
for (let i = 0; i < RUNS; i += 1) await profiledRun("run");
// A ClickUp change while queues are busy, and quiet runs once everything is done.
h.clickup.touch(h.clickup.tasks[3], { name: "Measured Rename" });
await profiledRun("clickup-change");
const pct = (arr, p) => arr.slice().sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor(arr.length * p))];
const w = runs.map((r) => r.workerCpuMs), wg = runs.map((r) => r.workerCpuMs + r.gcMs);
const summary = {
  tasks: COUNT, runs: runs.length,
  workerCpuMs: { median: pct(w, 0.5), p95: pct(w, 0.95), max: Math.max(...w) },
  workerPlusGcMs: { median: pct(wg, 0.5), p95: pct(wg, 0.95), max: Math.max(...wg) },
  overTenMs: runs.filter((r) => r.workerCpuMs + r.gcMs > 10).map((r) => ({ sync: r.sync, workerCpuMs: r.workerCpuMs, gcMs: r.gcMs, viewsRebuilt: r.viewsRebuilt, heroes: r.heroes })),
  maxExternal: Math.max(...runs.map((r) => r.external || 0)), maxR2: Math.max(...runs.map((r) => r.r2 || 0)),
  maxEstimateMs: Math.max(...runs.map((r) => r.estimateMs || 0)),
  verifiedTotal: runs.reduce((a, r) => a + r.verified, 0), heroesTotal: runs.reduce((a, r) => a + r.heroes, 0),
  firstSnapshotRun: runs.findIndex((r) => r.sync === "full") + 4, firstViewsRun: runs.findIndex((r) => r.viewsRebuilt > 0) + 4
};
const heaviest = runs.slice().sort((a, b) => b.workerCpuMs - a.workerCpuMs).slice(0, 10);
console.log(JSON.stringify({ summary, heaviest }, null, 1));
if (args.out) writeFileSync(args.out, JSON.stringify({ summary, heaviest, runs }, null, 1));
session.disconnect();
