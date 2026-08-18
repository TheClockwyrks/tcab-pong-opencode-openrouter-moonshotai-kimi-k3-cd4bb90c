// Build script for Carom. Bundles src/main.ts into dist/bundle.js and copies
// src/index.html to dist/index.html. Usage:
//   node build.mjs                 one-off production build into dist/
//   node build.mjs --watch         rebuild on change
//   node build.mjs --serve         additionally serve dist/ on port 4173
import * as esbuild from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";
import { startServer } from "./serve.mjs";

const outdir = "dist";
const options = {
  entryPoints: ["src/main.ts"],
  bundle: true,
  format: "iife",
  target: "es2020",
  minify: true,
  sourcemap: false,
  outfile: `${outdir}/bundle.js`,
  logLevel: "info",
};

const watch = process.argv.includes("--watch");
const serve = process.argv.includes("--serve");

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  await cp("src/index.html", `${outdir}/index.html`);
  console.log("[build] watching for changes…");
} else {
  await esbuild.build(options);
  await cp("src/index.html", `${outdir}/index.html`);
  console.log("[build] wrote dist/index.html and dist/bundle.js");
}

if (serve) {
  const { url } = await startServer(outdir, 4173);
  console.log(`[serve] ${url}`);
}
