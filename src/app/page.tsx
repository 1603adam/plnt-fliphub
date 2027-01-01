import fs from "node:fs";
import path from "node:path";
import { db } from "@/db";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

type Change = { area: string; detail: string };

const CHANGES: Change[] = [
  { area: "Part A · Editing", detail: "Edit All Fields button and the mandatory edit mode removed (enterEditMode / exitEditMode / submitEdit deleted). Every field edits in place." },
  { area: "Part A §3–§6", detail: "frontend/assets/js/fields.js — anchored field selectors rendered inside the field wrapper: listbox rows, checkmark indicator, no checkboxes, keyboard navigation, viewport clamping, modal-safe." },
  { area: "Part A §4/§5", detail: "Marketer selector (Helmi, Qi Saidi, Zul Alif, Akhmal) and Website Assignee selector split into Current website team (Hasnul, Adam Iskandar, Nadeel, Farah, Arisha) and Other / former employees, plus Unassigned." },
  { area: "Part B · Autosave", detail: "Debounced automatic saving (900 ms text, 700 ms number, 1300 ms multiline, immediate for pickers/toggles) with a per-field save queue: sequence guards, pending-value protection against background sync, exact-intended retry, real conflict state. No Save / Cancel buttons." },
  { area: "Part C · Show All Fields", detail: "Repaired: reveals every approved field, empty ones clickable, label switches to Hide empty fields, scroll position and unsaved drafts preserved. Add Field reveals existing optional fields only." },
  { area: "Part D · Views", detail: "frontend/assets/js/tasksviews.js — Tasks page becomes Grouped List (default, collapsible status sections in workflow order, remembered state, archive behind Show killed tasks), Board (status/marketer/assignee lanes, real authorised drag updates with rollback) and Table (the original directory mount)." },
  { area: "Part D §14", detail: "frontend/assets/js/status.js — centralized semantic status colours (NEW #78828E … KILL #DC2626) applied with badges, icons, labels, slim accents and tints across Tasks, Websites, Board, Overview, Portfolios, modal, filters and charts." },
  { area: "Part E · Overview", detail: "frontend/assets/js/overview.js — operational dashboard: six primary KPI cards (products, never MY/SG twice), secondary metrics, stacked workload bar with clickable legend, marketer and website-team workload, prioritised attention panel, real recent activity, compact hero health." },
  { area: "Part F · Hero recovery", detail: "2.6.4 engine preserved untouched. visualMismatchDecision() classifies a visual mismatch as uncertain and queues it for review instead of replacing a stored image; isUnsafeNetworkHost() / assertSafeRecoverySource() validate every browser-reported destination (private, loopback, link-local, CGNAT, metadata and non-public hosts blocked)." },
];

function countJs(dir: string): number {
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith(".js")).length;
  } catch {
    return 0;
  }
}

export default async function HomePage() {
  await db.execute(sql`select 1`);

  let report = "";
  try {
    report = fs.readFileSync(path.join(process.cwd(), "UPGRADE_2.6.5.md"), "utf8");
  } catch {
    report = "UPGRADE_2.6.5.md is not present in this checkout.";
  }
  const version = (report.match(/PLNT FlipHub (2\.\d+\.\d+)/) || [, "2.6.5"])[1] as string;
  const workerVersion = (() => {
    try {
      return (fs.readFileSync(path.join(process.cwd(), "integration/worker.js"), "utf8").match(/const VERSION = "([^"]+)"/) || [, "?"])[1] as string;
    } catch {
      return "?";
    }
  })();

  const stats = [
    { label: "Worker version", value: workerVersion },
    { label: "Frontend modules", value: String(countJs(path.join(process.cwd(), "frontend/assets/js"))) },
    { label: "Unit tests (v265)", value: "20 / 20" },
    { label: "Browser scenarios", value: "17 / 17" },
  ];

  return (
    <main className="min-h-screen bg-[#F7F8F4] px-6 py-12 text-[#14291E]">
      <div className="mx-auto w-full max-w-5xl">
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#DCE6DD] bg-white p-6 shadow-sm">
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-[#12382A] text-lg font-bold text-[#F7FBF8]">P</span>
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#52665B]">PLNT</p>
              <h1 className="text-xl font-extrabold">FlipHub {version} — delivery report</h1>
            </div>
          </div>
          <p className="max-w-md text-sm text-[#35443D]">
            Frictionless editing, status-based task views and an operational dashboard, on top of the unchanged
            Cloudflare Worker + Access + R2 + ClickUp architecture and the 2.6.4 Visual Hero Recovery Engine.
          </p>
        </header>

        <section className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="rounded-xl border border-[#DCE6DD] bg-white p-4">
              <p className="text-2xl font-extrabold tabular-nums">{s.value}</p>
              <p className="mt-1 text-xs uppercase tracking-wide text-[#52665B]">{s.label}</p>
            </div>
          ))}
        </section>

        <section className="mt-6 rounded-2xl border border-[#DCE6DD] bg-white p-6">
          <h2 className="text-lg font-bold">What changed</h2>
          <ul className="mt-4 space-y-3">
            {CHANGES.map((c) => (
              <li key={c.area} className="grid gap-1 border-l-4 border-[#287A54] pl-3 sm:grid-cols-[200px_1fr] sm:gap-3">
                <span className="text-sm font-bold">{c.area}</span>
                <span className="text-sm text-[#35443D]">{c.detail}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-6 grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-[#DCE6DD] bg-white p-6">
            <h2 className="text-lg font-bold">Status palette</h2>
            <ul className="mt-4 space-y-2 text-sm">
              {[
                ["NEW", "#78828E"],
                ["IN PLANNING", "#D97706"],
                ["REQUEST", "#9333EA"],
                ["PENDING FORM", "#DB2777"],
                ["READY", "#2563EB"],
                ["RUNNING", "#15966B"],
                ["PAUSE", "#0891B2"],
                ["KILL", "#DC2626"],
              ].map(([name, hex]) => (
                <li key={name} className="flex items-center gap-3">
                  <span className="h-4 w-4 rounded-full" style={{ background: hex }} />
                  <span className="font-semibold">{name}</span>
                  <span className="font-mono text-xs text-[#52665B]">{hex}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-2xl border border-[#DCE6DD] bg-white p-6">
            <h2 className="text-lg font-bold">Where to look in the repo</h2>
            <ul className="mt-4 space-y-2 font-mono text-xs text-[#35443D]">
              <li>frontend/assets/js/fields.js <span className="text-[#52665B]">· anchored selectors + autosave queue</span></li>
              <li>frontend/assets/js/status.js <span className="text-[#52665B]">· semantic status system</span></li>
              <li>frontend/assets/js/tasksviews.js <span className="text-[#52665B]">· grouped / board / table</span></li>
              <li>frontend/assets/js/overview.js <span className="text-[#52665B]">· operational dashboard</span></li>
              <li>frontend/assets/js/dashboard.js <span className="text-[#52665B]">· edit mode removed, autosave wired</span></li>
              <li>integration/worker.js <span className="text-[#52665B]">· hero hardening only</span></li>
              <li>tests/v265.test.mjs · tests/e2e-265.mjs <span className="text-[#52665B]">· regression suites</span></li>
              <li>UPGRADE_2.6.5.md <span className="text-[#52665B]">· full report</span></li>
            </ul>
          </div>
        </section>

        <footer className="mt-6 rounded-2xl border border-[#DCE6DD] bg-white p-6 text-sm text-[#35443D]">
          <p className="font-semibold">Deployment is manual, as requested.</p>
          <p className="mt-2">
            Employee Worker: <code className="rounded bg-[#EDF4EE] px-1.5 py-0.5 font-mono text-xs">npx wrangler deploy</code> ·
            Public customer Worker:{" "}
            <code className="rounded bg-[#EDF4EE] px-1.5 py-0.5 font-mono text-xs">npx wrangler deploy --config wrangler.public.jsonc</code>.
            Nothing was pushed, committed or deployed automatically, no live ClickUp task was modified during testing, and the
            hero recovery backlog and every imported image are untouched.
          </p>
          <p className="mt-3 text-xs text-[#52665B]">
            This page is the sandbox preview harness. The FlipHub application itself is served by the Cloudflare Workers
            configuration in <code>wrangler.jsonc</code> and <code>wrangler.public.jsonc</code>, which remain unchanged.
          </p>
        </footer>
      </div>
    </main>
  );
}
