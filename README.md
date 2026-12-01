# Design Token Sync

[![CI](https://github.com/deepak-sasankan/design-token-sync/actions/workflows/ci.yml/badge.svg)](https://github.com/deepak-sasankan/design-token-sync/actions/workflows/ci.yml)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

**Turn Figma Variables into code your app can use**: CSS custom properties, SCSS, Tailwind CSS (v3 config and
v4 `@theme`) and W3C Design Tokens JSON, with light/dark (and any other) modes as themes.

It ships as two parts that share one engine:

- **A Figma plugin** that reads your local variables on **any Figma plan**, previews every output and downloads the files.
- **A CLI (`dts`)** for your repo and CI: build the files, fail the build when they are out of date, and diff token changes.
  It can also pull variables directly through the Figma REST API on Enterprise plans.

![Plugin preview](docs/plugin.png)

## Why

Designers change a colour in Figma, and someone has to copy hex codes into `variables.scss`, `tailwind.config.js`
and a dark-mode stylesheet by hand. Design Token Sync makes Figma the source of truth and generates all of them
from one export, keeping alias relationships (`Surface → Gray/50`) as `var()` references so themes switch at runtime.

## What you get

From these Figma variables (collections *Primitives*, *Semantic* with Light/Dark modes, *Layout*):

```css
/* tokens.css */
:root {
  --colors-blue-500: #1e40af;
  --colors-primary: var(--colors-blue-500);
  --colors-surface: var(--colors-gray-50); /* Page background */
  --spacing-md: 16px;
  --radius-md: 8px;
}
[data-theme="dark"] {
  --colors-primary: var(--colors-blue-300);
  --colors-surface: var(--colors-gray-900);
}
```

```js
// tailwind.tokens.js -> bg-surface, text-primary, p-md, rounded-md, font-bold …
module.exports = { theme: { extend: {
  colors: { primary: "var(--colors-primary)", surface: "var(--colors-surface)", blue: { 500: "var(--colors-blue-500)" } },
  spacing: { md: "var(--spacing-md)" }, borderRadius: { md: "var(--radius-md)" } } } };
```

```scss
// _tokens.scss
$colors-surface: #f8fafc;
$tokens-dark: ("colors-surface": #0f172a, …);
```

See the full generated set in [`examples/output`](examples/output).

| Output | File | Notes |
|---|---|---|
| CSS custom properties | `tokens.css` | Default mode in `:root`, other modes in `[data-theme="…"]` (selector configurable). Only values that change are repeated per theme. |
| SCSS | `_tokens.scss` | `$name` for default values plus one map per mode (`$tokens-dark`). |
| Tailwind v3 | `tailwind.tokens.js` / `.ts` | Use as a preset; values reference the CSS variables, so themes still work. The `.ts` variant is typed with `satisfies Partial<Config>`. |
| TypeScript | `tokens.ts` | Typed `tokens` object, `TokenName` / `ThemeName` unions and a `cssVar()` helper. |
| Tailwind v4 | `tailwind.theme.css` | `@theme inline` block mapped to v4 namespaces (`--color-*`, `--spacing-*`, `--radius-*`, `--text-*` …). |
| DTCG JSON | `tokens.json` | W3C Design Tokens format with every mode under `$extensions`; used by `dts diff`. |

## Quick start

### 1. Export from Figma

1. In Figma desktop: **Plugins → Development → Import plugin from manifest…** and pick `manifest.json` from this repo
   (after `npm install && npm run build`).
2. Run **Design Token Sync**. Preview the outputs, then either **Download files** or **Export variables JSON** for the CLI.

### 2. Build in your project

```bash
npm install --save-dev github:deepak-sasankan/design-token-sync
npx dts init                    # creates token-sync.config.json
# save the plugin export as tokens/figma-variables.json
npx dts build                   # writes src/styles/tokens/*
```

```js
// tailwind.config.js
module.exports = { presets: [require("./src/styles/tokens/tailwind.tokens.js")], content: ["./src/**/*.{js,jsx,ts,tsx,html}"] };
```

```css
/* app.css */
@import "./styles/tokens/tokens.css";
```

Switch themes with `document.documentElement.dataset.theme = "dark"`.

### 3. Keep it honest in CI

```yaml
- run: npx dts build --check   # exits 1 if someone exported new variables but did not rebuild
```

`npx dts diff old/tokens.json new/tokens.json` prints what changed between two exports, which is handy in a pull request:

```
changed  colors-primary   Light=#1e40af Dark=#93c5fd -> Light=#1d4ed8 Dark=#93c5fd
added    spacing-lg       Default=24px
removed  radius-xl        Default=24px
```

### Live sync while you design

```bash
npx dts serve            # listens on http://localhost:7777 (127.0.0.1 only)
```

In the plugin, turn on **Live sync**. Every 1.5 s the plugin reads your variables, hashes them and, only when something
changed, posts them to `dts serve`, which validates the payload, saves it as the configured input file and rebuilds every
output. The plugin lists what changed (`ADD`, `MOD`, `DEL`) and how long the rebuild took.

The server accepts requests only from the Figma plugin iframe (`Origin: null`) or non-browser clients, requires an
`x-design-token-sync: 1` header and a JSON content type, caps the body at 10 MB, and writes files atomically.
Live sync uses `devAllowedDomains` in the plugin manifest, so it works for plugins imported from the manifest
(development), not for a published plugin.

### Pull directly from Figma (Enterprise plans)

```bash
export FIGMA_TOKEN=figd_…        # personal access token with file_variables:read
npx dts pull --file <FILE_KEY>   # saves to the configured input path
```

The Figma Variables REST API is only available to members of Enterprise organisations; on other plans use the plugin export.

## Configuration (`token-sync.config.json`)

| Key | Default | Description |
|---|---|---|
| `input` | `tokens/figma-variables.json` | Plugin export or REST response |
| `outDir` | `src/styles/tokens` | Where files are written |
| `formats` | `["css","scss","tailwind3ts","ts","json"]` | Any of `css`, `scss`, `tailwind3`, `tailwind3ts`, `tailwind4`, `ts`, `json` |
| `prefix` | none | Prepended to every name (`ds` → `--ds-colors-primary`) |
| `includeCollectionName` | `false` | Prefix names with the collection, to avoid clashes |
| `units` | `px` | `px` or `rem` (border widths stay `px`) |
| `remBase` | `16` | Root font size for rem conversion |
| `themeSelector` | `[data-theme="{mode}"]` | Selector for non-default modes, e.g. `.theme-{mode}` |
| `collections` | all | Only these collections; aliases into excluded ones are inlined |
| `figmaFileKey` | none | Default file for `dts pull` |

## Example: the Meridian design system

`examples/meridian/` is a fictional design system (v3.4.0, dummy data) used for the tests and the walkthrough above:
five collections (Primitives, Brand, Semantic, Typography, Spacing), four modes (Light, Dark, Brand, HC), 59 tokens.

```bash
npx dts build -c examples/meridian/token-sync.config.json     # writes examples/meridian/output/*
npx dts build -c examples/meridian/token-sync.config.json \
  -i examples/meridian/figma-variables.next.json -o /tmp/next
npx dts diff examples/meridian/output/tokens.json /tmp/next/tokens.json
```

```
changed  blue-600  Value=#2563eb -> Value=#1d4ed8
added    color-info  Light=#0ea5e9 Dark=#0ea5e9 Brand=#0ea5e9 HC=#000000
changed  color-primary  Light=#2563eb Dark=#60a5fa Brand=#ff5a5f HC=#1d4ed8 -> Light=#1d4ed8 Dark=#60a5fa Brand=#ff5a5f HC=#1d4ed8
added    sky-500  Value=#0ea5e9
4 change(s)
```

`Color/Primary` aliases `Blue/600`, so editing the primitive moves the semantic token with it. With `units: "rem"`,
`Space/4` becomes `0.25rem`; line heights written as ratios stay unitless (`1.5`) and the pill radius stays `9999px`.
The generated `tokens.ts` and `tailwind.tokens.ts` are compiled in strict mode by the tests and by CI.
`scripts/make-meridian.py` regenerates the input files.

## How values are converted

- **Names**: Figma paths become kebab-case: `Colors/Text/Default` → `colors-text-default`.
- **Colours**: hex, or `rgba()` when not fully opaque.
- **Numbers**: opacity 0–100 becomes 0–1, font weights and line-height ratios stay unitless, radii of 999 or more stay `px`.
- **Numbers**: categorised by the variable's Figma scope (Gap, Corner radius, Font size …) or by its name, then given units.
  Font weights stay unitless, and opacity is converted from Figma's 0–100 to 0–1.
- **Aliases**: followed across collections (a Light mode alias resolves through the Light mode of the target, if it has one).
  Cycles and missing targets are reported with the variable names involved.
- **Name clashes** between collections are errors, never silent overwrites.
- Variables hidden from publishing are skipped unless `includeHidden` is set.

## Development

```bash
npm install
npm test          # unit, CLI, Meridian and live-sync server tests (node:test)
npm run build     # CLI to dist/src, plugin to dist/plugin
npm run example   # regenerate examples/output and examples/meridian/output
```

CI runs the tests on Linux and Windows (Node 20 and 22), type-checks the plugin against `@figma/plugin-typings`,
compiles the generated SCSS with Dart Sass and builds real Tailwind utilities from the generated config.

## Project structure

```
src/core/      parse (Figma JSON) → resolve (names, aliases, units) → format (CSS, SCSS, Tailwind, DTCG, diff)
src/cli/       dts command line
plugin/        Figma plugin (main thread + UI bundled with esbuild)
examples/      small sample, plus the Meridian design system (dummy data) with generated output
test/          node:test suites and fixtures
```

## Licence

MIT © 2026 Deepak Sasankan
