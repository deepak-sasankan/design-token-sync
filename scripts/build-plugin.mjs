// Bundles the Figma plugin: code.ts -> dist/plugin/code.js, ui.ts inlined into dist/plugin/ui.html.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

mkdirSync("dist/plugin", { recursive: true });

await build({
  entryPoints: ["plugin/code.ts"],
  bundle: true,
  outfile: "dist/plugin/code.js",
  target: "es2017",
  format: "iife",
  logLevel: "warning",
});

const ui = await build({
  entryPoints: ["plugin/ui.ts"],
  bundle: true,
  write: false,
  target: "es2019",
  format: "iife",
  minify: true,
  logLevel: "warning",
});

const js = ui.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const html = readFileSync("plugin/ui.html", "utf8").replace("<!-- SCRIPT -->", `<script>${js}</script>`);
writeFileSync("dist/plugin/ui.html", html);
console.log("plugin built: dist/plugin/code.js, dist/plugin/ui.html");
