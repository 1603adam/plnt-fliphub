import type { CSSProperties } from "react";
const DONE = [
  "HTTPS verification queue: real progress on Workers Free (no idle hero reserve, verification-first while RUNNING links wait, identical URLs once) with stop reason, throughput and ETA",
  "HTTP 525 / 526 / 530 kept as distinct causes (TLS, certificate, DNS, timeout, unavailable) with bounded automatic retries",
  "Confidence-based hero identification + rotating reassessment: wrong images replaced only by confident candidates, previous files kept, admin choices preserved",
  "Complete public projection (no cap) with a reason for every excluded RUNNING product; Team classification + identity mapping; Asset Library eligible view",
];
const TESTS = ["Node: 70 / 70 (incl. 7 production-sized v233 tests)", "Chromium: e2e 76 / 76 · e2e-232 42 / 42 · e2e-233 17 / 17", "All suites re-run from the extracted ZIP"];
const PENDING = ["Redeploy BOTH Workers (private + public)", "Real verification throughput and hero coverage — read them in Integration and Asset Library", "Websites with 525/530 must be fixed at their origin"];
export default function Page() {
  const card: CSSProperties = { background: "#fff", border: "1px solid #DCE6DD", borderRadius: 18, padding: 22 };
  return (
    <main style={{ maxWidth: 980, margin: "0 auto", padding: "40px 24px" }}>
      <p style={{ margin: 0, fontSize: 12, letterSpacing: ".14em", textTransform: "uppercase", color: "#287A54", fontWeight: 700 }}>PLNT.co · internship project</p>
      <h1 style={{ margin: "6px 0 4px", fontSize: 30, color: "#12382A" }}>PLNT FlipHub 2.3.3 — release package</h1>
      <p style={{ margin: "0 0 22px", color: "#35443D" }}>This sandbox page only describes the package. The application is HTML5 / CSS3 / vanilla JavaScript on Cloudflare Workers and is <b>not</b> served here.</p>
      <section style={{ ...card, marginBottom: 16 }}>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>Download</h2>
        <a href="/plnt-fliphub-2.3.3.zip" style={{ display: "inline-block", background: "#12382A", color: "#fff", padding: "10px 16px", borderRadius: 10, textDecoration: "none", fontWeight: 600 }}>plnt-fliphub-2.3.3.zip</a>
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
