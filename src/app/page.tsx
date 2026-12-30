import type { CSSProperties } from "react";
const DONE = [
  "Public product names and categories refresh when ClickUp changes, even if the RUNNING count does not",
  "Public catalogue and image manifest share a generation, so a removed product cannot keep serving an old image",
  "Website identity ignores only hostname case and a trailing slash. Path case, query string and www stay distinct",
  "Failed hero jobs from older extraction logic are retried once. Successful and administrator-chosen images are kept",
  "Previews no longer treat a blank iframe load as success. Quick QA stays removed",
];
const TESTS = [
  "v241 4/4, v233 7/7, v232 7/7, worker.test 21/21",
  "Real landing pages (previous run of the same extractor): 12 of 12 tested markets selected a real hero",
  "Chromium suites were updated and were not executed here",
];
const PENDING = [
  "Redeploy both Workers. No new secrets or bindings",
  "Stored hero counts and the public image percentage after the scheduled queue runs",
  "Origin 525/526/530 and sites that block automated requests still need website-side repair",
];
export default function Page() {
  const card: CSSProperties = { background: "#fff", border: "1px solid #DCE6DD", borderRadius: 18, padding: 22 };
  return (
    <main style={{ maxWidth: 980, margin: "0 auto", padding: "40px 24px" }}>
      <p style={{ margin: 0, fontSize: 12, letterSpacing: ".14em", textTransform: "uppercase", color: "#287A54", fontWeight: 700 }}>PLNT.co · internship project</p>
      <h1 style={{ margin: "6px 0 4px", fontSize: 30, color: "#12382A" }}>PLNT FlipHub 2.4.1 — release package</h1>
      <p style={{ margin: "0 0 22px", color: "#35443D" }}>This page only describes the package. The application itself is HTML, CSS and JavaScript on Cloudflare Workers and is not served here.</p>
      <section style={{ ...card, marginBottom: 16 }}>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>Download</h2>
        <a href="/plnt-fliphub-2.4.1.zip" style={{ display: "inline-block", background: "#12382A", color: "#fff", padding: "10px 16px", borderRadius: 10, textDecoration: "none", fontWeight: 600 }}>plnt-fliphub-2.4.1.zip</a>
        <p style={{ margin: "10px 0 0", fontSize: 13, color: "#52665B" }}>Extract over the repository root. Windows CMD steps are in COMPLETION_2.4.1.md.</p>
      </section>
      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}>
        <section style={card}><h2 style={{ margin: "0 0 10px", fontSize: 16 }}>Implemented</h2><ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6, fontSize: 14 }}>{DONE.map((d) => <li key={d}>{d}</li>)}</ul></section>
        <section style={card}><h2 style={{ margin: "0 0 10px", fontSize: 16 }}>Test results</h2><ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6, fontSize: 14 }}>{TESTS.map((d) => <li key={d}>{d}</li>)}</ul></section>
        <section style={card}><h2 style={{ margin: "0 0 10px", fontSize: 16 }}>Requires deployment or website repair</h2><ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6, fontSize: 14 }}>{PENDING.map((d) => <li key={d}>{d}</li>)}</ul></section>
      </div>
    </main>
  );
}
