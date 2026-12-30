import type { CSSProperties } from "react";
const DONE = [
  "Hero Asset Recovery: multi-candidate import, rotating R2 reconciliation, automatic repair, bounded backoff, admin review/upload",
  "Public Customer Portal on a separate Worker (wrangler.public.jsonc) — explicit opt-in PUBLIC_AUTO_PUBLISH=1, automatic PAUSE/KILL removal, auto-refresh",
  "Status rules for every real ClickUp status (REQUEST, PLANNING, IN PLANNING, PENDING FORM, KILL …)",
  "Websites grid, Compare Studio, 6-check Quick QA saved in private R2, five-area Dashboard, Asset Library coverage, Team portfolios",
];
const TESTS = ["Node: 63 / 63 (worker 21, free-plan 9, v23 11, v231 15, v232 7)", "Chromium: tests/e2e.mjs 76 / 76 · tests/e2e-232.mjs 42 / 42", "All suites re-run from the extracted ZIP"];
const PENDING = ["Live Cloudflare deployment of 2.3.2 (private + public Worker)", "Real hero coverage on the production R2 bucket", "Real website embedding behaviour from Cloudflare's network"];
export default function Page() {
  const card: CSSProperties = { background: "#fff", border: "1px solid #DCE6DD", borderRadius: 18, padding: 22 };
  return (
    <main style={{ maxWidth: 980, margin: "0 auto", padding: "40px 24px" }}>
      <p style={{ margin: 0, fontSize: 12, letterSpacing: ".14em", textTransform: "uppercase", color: "#287A54", fontWeight: 700 }}>PLNT.co · internship project</p>
      <h1 style={{ margin: "6px 0 4px", fontSize: 30, color: "#12382A" }}>PLNT FlipHub 2.3.2 — release package</h1>
      <p style={{ margin: "0 0 22px", color: "#35443D" }}>This sandbox page only describes the package. The application is HTML5 / CSS3 / vanilla JavaScript on Cloudflare Workers and is <b>not</b> served here.</p>
      <section style={{ ...card, marginBottom: 16 }}>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>Download</h2>
        <a href="/plnt-fliphub-2.3.2.zip" style={{ display: "inline-block", background: "#12382A", color: "#fff", padding: "10px 16px", borderRadius: 10, textDecoration: "none", fontWeight: 600 }}>plnt-fliphub-2.3.2.zip</a>
        <p style={{ margin: "10px 0 0", fontSize: 13, color: "#52665B" }}>Copy its contents over the repository root (same folders: frontend/, integration/, public-portal/, tests/, wrangler*.jsonc, docs). Deployment steps: DEPLOYMENT_CHECKLIST.md and CLOUDFLARE_SETUP.md §8.</p>
      </section>
      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}>
        <section style={card}><h2 style={{ margin: "0 0 10px", fontSize: 16 }}>Implemented and tested (mocks + real Chromium)</h2><ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6, fontSize: 14 }}>{DONE.map((d) => <li key={d}>{d}</li>)}</ul></section>
        <section style={card}><h2 style={{ margin: "0 0 10px", fontSize: 16 }}>Test results</h2><ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6, fontSize: 14 }}>{TESTS.map((d) => <li key={d}>{d}</li>)}</ul></section>
        <section style={card}><h2 style={{ margin: "0 0 10px", fontSize: 16 }}>Requires Cloudflare deployment to verify</h2><ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6, fontSize: 14 }}>{PENDING.map((d) => <li key={d}>{d}</li>)}</ul></section>
      </div>
    </main>
  );
}
