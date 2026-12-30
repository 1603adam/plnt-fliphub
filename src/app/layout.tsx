import type { Metadata } from "next";
import type { ReactNode } from "react";
export const metadata: Metadata = { title: "PLNT FlipHub 2.3.2 — release package", description: "Sandbox preview page for the PLNT FlipHub 2.3.2 release package." };
export default function RootLayout({ children }: { children: ReactNode }) {
  return (<html lang="en"><body style={{ margin: 0, fontFamily: "Inter, system-ui, sans-serif", background: "#F7F8F4", color: "#14291E" }}>{children}</body></html>);
}
