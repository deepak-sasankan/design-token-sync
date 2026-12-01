import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import {
  TokenError, build, diffDtcg, formatColor, formatNumber, kebab, parseFigmaVariables, resolve, toCss, toDtcg,
  toScss, toTailwind3, toTailwind4,
} from "../src/core/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixturePath = join(here, "..", "..", "test", "fixtures", "figma-variables.json");
const fixture = () => JSON.parse(readFileSync(fixturePath, "utf8"));

test("kebab-cases Figma names", () => {
  assert.equal(kebab("Primary 500"), "primary-500");
  assert.equal(kebab("textColor"), "text-color");
  assert.equal(kebab("Ünïcode / Ñame"), "unicode-name");
});

test("formats colours as hex or rgba", () => {
  assert.equal(formatColor({ r: 30 / 255, g: 64 / 255, b: 175 / 255, a: 1 }), "#1e40af");
  assert.equal(formatColor({ r: 0, g: 0, b: 0, a: 0.4 }), "rgba(0, 0, 0, 0.4)");
});

test("applies units by category", () => {
  assert.equal(formatNumber(16, "spacing", {}), "16px");
  assert.equal(formatNumber(16, "spacing", { units: "rem" }), "1rem");
  assert.equal(formatNumber(1, "borderWidth", { units: "rem" }), "1px"); // hairlines stay px
  assert.equal(formatNumber(700, "fontWeight", {}), "700");
  assert.equal(formatNumber(40, "opacity", {}), "0.4"); // Figma stores opacity as 0-100
  assert.equal(formatNumber(0, "spacing", {}), "0");
});

test("parses the fixture and skips hidden variables by default", () => {
  const set = parseFigmaVariables(fixture());
  assert.equal(set.collections.length, 3);
  const res = resolve(set);
  assert.ok(!res.tokens.some((t) => t.name === "internal-debug"));
  assert.ok(resolve(set, { includeHidden: true }).tokens.some((t) => t.name === "internal-debug"));
});

test("follows aliases across collections and keeps references", () => {
  const res = resolve(parseFigmaVariables(fixture()));
  const surface = res.tokens.find((t) => t.name === "colors-surface")!;
  assert.deepEqual(surface.modes.Light, { value: "#f8fafc", ref: "colors-gray-50" });
  assert.deepEqual(surface.modes.Dark, { value: "#0f172a", ref: "colors-gray-900" });
  assert.equal(surface.description, "Page background");
});

test("CSS output: :root defaults, theme overrides, var() for aliases", () => {
  const css = toCss(resolve(parseFigmaVariables(fixture())));
  assert.match(css, /:root \{[^}]*--colors-blue-500: #1e40af;/s);
  assert.match(css, /--colors-surface: var\(--colors-gray-50\); \/\* Page background \*\//);
  assert.match(css, /\[data-theme="dark"\] \{[^}]*--colors-surface: var\(--colors-gray-900\);/s);
  assert.doesNotMatch(css, /\[data-theme="dark"\][^}]*--colors-overlay/s, "unchanged values are not repeated");
  assert.match(css, /--spacing-md: 16px;/);
  assert.match(css, /--opacity-disabled: 0.4;/);
  assert.match(css, /--font-family-body: Inter, system-ui, sans-serif;/);
  // balanced braces
  assert.equal((css.match(/\{/g) ?? []).length, (css.match(/\}/g) ?? []).length);
});

test("custom theme selector and prefix", () => {
  const css = toCss(resolve(parseFigmaVariables(fixture()), { prefix: "DS" }), { themeSelector: ".theme-{mode}" });
  assert.match(css, /\.theme-dark \{/);
  assert.match(css, /--ds-colors-primary: var\(--ds-colors-blue-500\);/);
});

test("SCSS: literal defaults and per-mode maps", () => {
  const scss = toScss(resolve(parseFigmaVariables(fixture())));
  assert.match(scss, /\$colors-surface: #f8fafc;/);
  assert.match(scss, /\$tokens-dark: \([\s\S]*?"colors-surface": #0f172a,/);
  assert.match(scss, /"font-family-body": \(Inter, system-ui, sans-serif\),/);
  assert.match(scss, /"colors-overlay": rgba\(0, 0, 0, 0.4\),/);
});

test("Tailwind v3 config is valid JS and nests by category", () => {
  const { code, warnings } = toTailwind3(resolve(parseFigmaVariables(fixture())));
  assert.deepEqual(warnings, []);
  const sandbox = { module: { exports: {} as Record<string, any> } };
  vm.runInNewContext(code, sandbox);
  const ext = sandbox.module.exports.theme.extend;
  assert.equal(ext.colors.blue["500"], "var(--colors-blue-500)");
  assert.equal(ext.colors.text.default, "var(--colors-text-default)");
  assert.equal(ext.spacing.md, "var(--spacing-md)");
  assert.equal(ext.borderRadius.md, "var(--radius-md)");
  assert.equal(ext.fontWeight.bold, "var(--font-weight-bold)");
  assert.equal(ext.fontFamily.body, "var(--font-family-body)");
});

test("multi-segment category names nest correctly", () => {
  const data = fixture();
  data.meta.variables["V:26"].name = "Font/Size/Body";
  data.meta.variables["V:26"].scopes = ["ALL_SCOPES"];
  const res = resolve(parseFigmaVariables(data));
  assert.equal(res.tokens.find((t) => t.name === "font-size-body")!.category, "fontSize");
  const sandbox = { module: { exports: {} as Record<string, any> } };
  vm.runInNewContext(toTailwind3(res).code, sandbox);
  assert.equal(sandbox.module.exports.theme.extend.fontSize.body, "var(--font-size-body)");
});

test("Tailwind v4 @theme uses the v4 namespaces", () => {
  const css = toTailwind4(resolve(parseFigmaVariables(fixture())));
  assert.match(css, /@theme inline \{/);
  assert.match(css, /--color-primary: var\(--colors-primary\);/);
  assert.match(css, /--radius-md: var\(--radius-md\);/);
  assert.match(css, /--text-body: var\(--font-size-body\);/);
});

test("DTCG JSON keeps alias references and every mode", () => {
  const tree = toDtcg(resolve(parseFigmaVariables(fixture()))) as any;
  const surface = tree.semantic.colors.surface;
  assert.equal(surface.$type, "color");
  assert.equal(surface.$value, "{colors-gray-50}");
  assert.deepEqual(surface.$extensions["design-token-sync"].modes, { Light: "#f8fafc", Dark: "#0f172a" });
  assert.equal(tree.layout.font.weight.bold.$type, "number");
});

test("detects alias cycles with a readable chain", () => {
  const data = fixture();
  data.meta.variables["V:3"].valuesByMode["1:0"] = { type: "VARIABLE_ALIAS", id: "V:10" };
  assert.throws(() => resolve(parseFigmaVariables(data)), (e: Error) => e instanceof TokenError && /alias cycle/.test(e.message));
});

test("reports missing alias targets and name collisions", () => {
  const missing = fixture();
  missing.meta.variables["V:12"].valuesByMode["2:0"] = { type: "VARIABLE_ALIAS", id: "V:999" };
  assert.throws(() => resolve(parseFigmaVariables(missing)), /missing variable/);

  const clash = fixture();
  clash.meta.variables["V:21"].name = "Spacing/SM";
  assert.throws(() => resolve(parseFigmaVariables(clash)), /token name "spacing-sm"/);
  assert.doesNotThrow(() => resolve(parseFigmaVariables(fixture()), { includeCollectionName: true }));
});

test("validates input shape and colour ranges", () => {
  assert.throws(() => parseFigmaVariables({}), /variableCollections/);
  const bad = fixture();
  bad.meta.variables["V:1"].valuesByMode["1:0"] = { r: 2, g: 0, b: 0, a: 1 };
  assert.throws(() => parseFigmaVariables(bad), /outside 0\.\.1/);
  const unknownType = fixture();
  unknownType.meta.variables["V:1"].resolvedType = "GRADIENT";
  assert.throws(() => parseFigmaVariables(unknownType), /unsupported type/);
});

test("collection filter inlines aliases to excluded collections", () => {
  const res = resolve(parseFigmaVariables(fixture()), { collections: ["Semantic"] });
  const primary = res.tokens.find((t) => t.name === "colors-primary")!;
  assert.deepEqual(primary.modes.Light, { value: "#1e40af", ref: undefined });
  assert.ok(res.warnings.some((w) => w.includes("excluded")));
});

test("build() produces every format and diff finds changes", () => {
  const before = build(parseFigmaVariables(fixture()), ["css", "scss", "tailwind3", "tailwind4", "json"]);
  assert.deepEqual(Object.keys(before.files).sort(),
    ["_tokens.scss", "tailwind.theme.css", "tailwind.tokens.js", "tokens.css", "tokens.json"]);
  const changed = fixture();
  changed.meta.variables["V:1"].valuesByMode["1:0"] = { r: 0, g: 0, b: 1, a: 1 };
  delete changed.meta.variables["V:20"];
  const after = build(parseFigmaVariables(changed), ["json"]);
  const diff = diffDtcg(JSON.parse(before.files["tokens.json"]), JSON.parse(after.files["tokens.json"]));
  const kinds = Object.fromEntries(diff.map((d) => [d.name, d.kind]));
  assert.equal(kinds["colors-blue-500"], "changed");
  assert.equal(kinds["colors-primary"], "changed"); // follows the alias
  assert.equal(kinds["spacing-sm"], "removed");
});
