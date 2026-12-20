#!/usr/bin/env node
/**
 * Synchronises the sandbox preview directory (public/) strictly from PLNT-FlipHub/
 * so PLNT-FlipHub/ remains the single canonical source of truth.
 * Also supports --public-dist to assemble a strictly public-safe deployment bundle
 * (excluding employee pages, employee scripts, Worker source, and docs).
 */
import fs from "fs";
import path from "path";

const SRC = path.resolve("PLNT-FlipHub/frontend");
const PREVIEW_DEST = path.resolve("public");

function copyRecursive(src, dest, filterFn) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const ent of fs.readdirSync(src)) {
      const s = path.join(src, ent);
      const d = path.join(dest, ent);
      if (filterFn && !filterFn(s)) continue;
      copyRecursive(s, d, filterFn);
    }
  } else {
    fs.copyFileSync(src, dest);
  }
}

// 1. Sync sandbox preview mirror (public/) from canonical PLNT-FlipHub/
fs.rmSync(PREVIEW_DEST, { recursive: true, force: true });
fs.mkdirSync(PREVIEW_DEST, { recursive: true });
for (const file of fs.readdirSync(SRC)) {
  if (file.endsWith(".html")) {
    fs.copyFileSync(path.join(SRC, file), path.join(PREVIEW_DEST, file));
  }
}
copyRecursive(path.join(SRC, "assets"), path.join(PREVIEW_DEST, "assets"));
console.log("Synced public/ from PLNT-FlipHub/ (single source of truth).");

// 2. Optional strictly public-safe static bundle
if (process.argv.includes("--public-dist")) {
  const PUB_DIST = path.resolve("PLNT-FlipHub/public-dist");
  const PUBLIC_HTML = ["index.html", "public-preview.html", "public-compare.html", "404.html"];
  const PRIVATE_JS = new Set([
    "workspace-data.js",
    "auth.js",
    "qa.js",
    "notifications.js",
    "collab-pages.js",
    "dashboard.js",
    "workspace-extra.js"
  ]);
  fs.rmSync(PUB_DIST, { recursive: true, force: true });
  fs.mkdirSync(PUB_DIST, { recursive: true });
  for (const h of PUBLIC_HTML) {
    fs.copyFileSync(path.join(SRC, h), path.join(PUB_DIST, h));
  }
  copyRecursive(path.join(SRC, "assets"), path.join(PUB_DIST, "assets"), (p) => {
    const base = path.basename(p);
    return !PRIVATE_JS.has(base);
  });
  // Set publicOnly: true in public-dist/assets/js/config.js
  const cfgPath = path.join(PUB_DIST, "assets/js/config.js");
  let cfg = fs.readFileSync(cfgPath, "utf8");
  cfg = cfg.replace("publicOnly: false,", "publicOnly: true,");
  fs.writeFileSync(cfgPath, cfg);
  console.log("Generated strictly public-safe bundle at PLNT-FlipHub/public-dist/");
}
