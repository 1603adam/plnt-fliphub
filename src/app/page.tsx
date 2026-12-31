import type { CSSProperties } from "react";
const DONE = [
  "Corrected employee names (Adam Iskandar, Arisha) with legacy alias migration, merged portfolios, and collapsed Former Employees",
  "Simplified sidebar navigation (Overview, Websites, Compare, ClickUp Tasks, Team, Settings, external Customer Portal link)",
  "Consolidated Website Links into Websites Table View, Asset Library into Product Image Details modal & Settings, and Domains/Integration into Settings",
  "Fixed public Worker strict generation compatibility, incomplete-write committed fallback, SHA-256 ETag invalidation, and Free-plan deferred name refresh",
  "Fixed WordPress hero boundary & placeholder bugs, added restore previous hero endpoint, and removed endless 'Image being prepared' text",
];
const TESTS = [
  "Node automated suite (npm run test:all): 80 / 80 pass (including v242 regression suite)",
  "Live read-only extractor audit across 205 missing-image public products: 202 / 205 (98.5%) HERO-OK",
  "Translation completeness (EN + BM) and VM runtime module checks: pass (Playwright Chromium suites updated, not executed here)",
];
const PENDING = [
  "Redeploy both Workers (git push origin main + npx wrangler deploy --config wrangler.public.jsonc)",
  "Monitor automatic hero backlog drain on Integration / Settings → Images",
  "Manual image upload via Image details for 2 empty client-rendered sites without Luxana presets",
];
export default function Page() {
  const card: CSSProperties = { background: "#fff", border: "1px solid #DCE6DD", borderRadius: 18, padding: 22 };
  return (
    <main style={{ maxWidth: 980, margin: "0 auto", padding: "40px 24px" }}>
      <p style={{ margin: 0, fontSize: 12, letterSpacing: ".14em", textTransform: "uppercase", color: "#287A54", fontWeight: 700 }}>PLNT.co · internship project</p>
      <h1 style={{ margin: "6px 0 4px", fontSize: 30, color: "#12382A" }}>PLNT FlipHub 2.4.2 — release package</h1>
      <p style={{ margin: "0 0 22px", color: "#35443D" }}>This page describes the Cloudflare Workers package. The application itself runs on HTML, CSS, and vanilla JavaScript.</p>
      <section style={{ ...card, marginBottom: 16 }}>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>Download</h2>
        <a href="/plnt-fliphub-2.4.2.zip" style={{ display: "inline-block", background: "#12382A", color: "#fff", padding: "10px 16px", borderRadius: 10, textDecoration: "none", fontWeight: 600 }}>plnt-fliphub-2.4.2.zip</a>
        <p style={{ margin: "10px 0 0", fontSize: 13, color: "#52665B" }}>Extract directly over the repository root. Windows CMD deployment steps are in SIMPLIFICATION_2.4.2.md.</p>
      </section>
      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}>
        <section style={card}><h2 style={{ margin: "0 0 10px", fontSize: 16 }}>Implemented</h2><ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6, fontSize: 14 }}>{DONE.map((d) => <li key={d}>{d}</li>)}</ul></section>
        <section style={card}><h2 style={{ margin: "0 0 10px", fontSize: 16 }}>Test results</h2><ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6, fontSize: 14 }}>{TESTS.map((d) => <li key={d}>{d}</li>)}</ul></section>
        <section style={card}><h2 style={{ margin: "0 0 10px", fontSize: 16 }}>Post-deploy &amp; external notes</h2><ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6, fontSize: 14 }}>{PENDING.map((d) => <li key={d}>{d}</li>)}</ul></section>
      </div>
    </main>
  );
}
