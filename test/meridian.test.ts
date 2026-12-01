import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { build, diffDtcg, parseFigmaVariables } from "../src/core/index.js";
import { createSyncServer } from "../src/cli/serve.js";
import type { Config } from "../src/cli/index.js";

// dist/test/ -> repo root
const root = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const read = (f: string) => JSON.parse(readFileSync(join(root, "examples/meridian", f), "utf8"));
const meridian = read("figma-variables.json");
const next = read("figma-variables.next.json");
const ALL = ["css", "scss", "tailwind3", "tailwind3ts", "tailwind4", "ts", "json"] as const;

test("Meridian: 59 tokens across five collections and four modes", () => {
  const set = parseFigmaVariables(meridian, "test");
  assert.equal(set.variables.length, 59);
  assert.deepEqual(set.collections.map((c) => c.name), ["Primitives", "Brand", "Semantic", "Typography", "Spacing"]);
  assert.deepEqual(set.collections.find((c) => c.name === "Semantic")!.modes.map((m) => m.name), ["Light", "Dark", "Brand", "HC"]);
});

test("Meridian: demo values come through (primary, hover, dark mode, spacing, type)", () => {
  const out = build(parseFigmaVariables(meridian, "test"), [...ALL], { units: "rem" });
  const css = out.files["tokens.css"];
  assert.match(css, /--blue-600: #2563eb;/);
  assert.match(css, /--color-primary: var\(--blue-600\);/);
  assert.match(css, /--color-primary-hover: var\(--blue-700\);/);
  assert.match(css, /--space-4: 0\.25rem;/);
  assert.match(css, /--space-64: 4rem;/);
  assert.match(css, /--font-size-base: 1rem;/);
  assert.match(css, /--line-height-base: 1.5;/);
  assert.match(css, /--radius-full: 9999px;/);
  assert.match(css, /--font-weight-display: 800;/);
  assert.match(css, /--font-family-display: Syne;/);
  // Dark theme overrides only what differs and resolves aliases to the Dark primitive.
  const dark = css.slice(css.indexOf('[data-theme="dark"]'));
  assert.match(dark, /--color-primary: var\(--blue-400\);/);
  assert.match(dark, /--bg-surface: var\(--slate-900\);/);
  assert.doesNotMatch(dark, /--space-4/);
  for (const name of Object.keys(out.files)) assert.ok(out.files[name].length > 100, name);
});

test("Meridian: generated tokens.ts and tailwind.tokens.ts are valid TypeScript", () => {
  const out = build(parseFigmaVariables(meridian, "test"), ["ts", "tailwind3ts"], { units: "rem" });
  const dir = mkdtempSync(join(tmpdir(), "dts-ts-"));
  writeFileSync(join(dir, "tokens.ts"), out.files["tokens.ts"]);
  writeFileSync(join(dir, "tailwind.tokens.ts"), out.files["tailwind.tokens.ts"]);
  writeFileSync(join(dir, "use.ts"), 'import { cssVar, themes } from "./tokens.js";\nexport const a: string = cssVar("color-primary");\nexport const t: readonly string[] = themes;\n');
  writeFileSync(join(dir, "stub.d.ts"), "declare module 'tailwindcss' { export type Config = Record<string, unknown>; }\n");
  const tsc = join(root, "node_modules/typescript/bin/tsc");
  execFileSync("node", [tsc, "--noEmit", "--strict", "--skipLibCheck", "--module", "nodenext", "--moduleResolution", "nodenext",
    "--target", "es2022", join(dir, "use.ts"), join(dir, "tailwind.tokens.ts"), join(dir, "stub.d.ts")], { stdio: "pipe", cwd: dir });
});

test("Meridian: editing Blue/600 and adding Color/Info yields the expected diff", () => {
  const a = JSON.parse(build(parseFigmaVariables(meridian, "t"), ["json"], {}).files["tokens.json"]);
  const b = JSON.parse(build(parseFigmaVariables(next, "t"), ["json"], {}).files["tokens.json"]);
  const changes = diffDtcg(a, b);
  const byName = Object.fromEntries(changes.map((c) => [c.name, c.kind]));
  assert.deepEqual(byName, { "blue-600": "changed", "color-info": "added", "color-primary": "changed", "sky-500": "added" });
});

// ---- live sync server -------------------------------------------------------

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "dts-serve-"));
  const input = join(dir, "figma-variables.json");
  const cfg: Config = { input, outDir: join(dir, "out"), formats: ["css", "json"], units: "px", themeSelector: '[data-theme="{mode}"]' } as Config;
  const logs: string[] = [];
  const server = createSyncServer(cfg, (l) => logs.push(l));
  return new Promise<{ url: string; dir: string; logs: string[]; close: () => void }>((ok) => {
    server.listen(0, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, dir, logs, close: () => server.close() }));
  });
}
const H = { "content-type": "application/json", "x-design-token-sync": "1" };

test("serve: accepts an export, writes files, reports changes, short-circuits repeats", async () => {
  const s = await setup();
  try {
    const r1 = await fetch(`${s.url}/tokens`, { method: "POST", headers: H, body: JSON.stringify(meridian) });
    const b1: any = await r1.json();
    assert.equal(r1.status, 200);
    assert.equal(b1.tokenCount, 59);
    assert.equal(b1.changes.length, 59); // first sync: everything is new
    assert.match(readFileSync(join(s.dir, "out/tokens.css"), "utf8"), /--color-primary: var\(--blue-600\);/);

    const r2 = await fetch(`${s.url}/tokens`, { method: "POST", headers: H, body: JSON.stringify(meridian) });
    assert.equal(((await r2.json()) as any).unchanged, true);

    const r3 = await fetch(`${s.url}/tokens`, { method: "POST", headers: H, body: JSON.stringify(next) });
    const b3: any = await r3.json();
    assert.deepEqual(b3.changes.map((c: { name: string }) => c.name), ["blue-600", "color-info", "color-primary", "sky-500"]);
    assert.match(readFileSync(join(s.dir, "out/tokens.css"), "utf8"), /--blue-600: #1d4ed8;/);

    const health: any = await (await fetch(`${s.url}/health`)).json();
    assert.equal(health.syncs, 2);
  } finally { s.close(); }
});

test("serve: rejects bad requests without touching disk", async () => {
  const s = await setup();
  try {
    const noHeader = await fetch(`${s.url}/tokens`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(noHeader.status, 400);
    const wrongType = await fetch(`${s.url}/tokens`, { method: "POST", headers: { "x-design-token-sync": "1", "content-type": "text/plain" }, body: "{}" });
    assert.equal(wrongType.status, 415);
    const web = await fetch(`${s.url}/tokens`, { method: "POST", headers: { ...H, origin: "https://evil.example" }, body: "{}" });
    assert.equal(web.status, 403);
    const notJson = await fetch(`${s.url}/tokens`, { method: "POST", headers: H, body: "{nope" });
    assert.equal(notJson.status, 422);
    const bad = JSON.parse(JSON.stringify(meridian));
    Object.values<any>(bad.meta.variables)[0].valuesByMode = { x: { r: 4, g: 0, b: 0, a: 1 } };
    const badColour = await fetch(`${s.url}/tokens`, { method: "POST", headers: H, body: JSON.stringify(bad) });
    assert.equal(badColour.status, 422);
    const unknown = await fetch(`${s.url}/other`);
    assert.equal(unknown.status, 404);
    assert.throws(() => readFileSync(join(s.dir, "out/tokens.css")));
    // The plugin iframe (Origin: null) is allowed and gets CORS headers.
    const pre = await fetch(`${s.url}/tokens`, { method: "OPTIONS", headers: { origin: "null" } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get("access-control-allow-origin"), "null");
  } finally { s.close(); }
});
