export * from "./model.js";
export * from "./parse.js";
export * from "./resolve.js";
export * from "./format.js";

import { type FormatOptions, toCss, toDtcg, toScss, toTailwind3, toTailwind3Ts, toTailwind4, toTs } from "./format.js";
import type { TokenSet } from "./model.js";
import { type Options, resolve } from "./resolve.js";

export type Format = "css" | "scss" | "tailwind3" | "tailwind3ts" | "tailwind4" | "ts" | "json";
export const ALL_FORMATS: Format[] = ["css", "scss", "tailwind3", "tailwind3ts", "tailwind4", "ts", "json"];

export const FILE_NAMES: Record<Format, string> = {
  css: "tokens.css",
  scss: "_tokens.scss",
  tailwind3: "tailwind.tokens.js",
  tailwind3ts: "tailwind.tokens.ts",
  tailwind4: "tailwind.theme.css",
  ts: "tokens.ts",
  json: "tokens.json",
};

export interface BuildResult {
  files: Record<string, string>;
  warnings: string[];
  tokenCount: number;
}

/** Everything in one call: used by both the CLI and the Figma plugin. */
export function build(set: TokenSet, formats: Format[], opts: Options & FormatOptions = {}): BuildResult {
  const res = resolve(set, opts);
  const warnings = [...res.warnings];
  const files: Record<string, string> = {};
  for (const f of formats) {
    switch (f) {
      case "css": files[FILE_NAMES.css] = toCss(res, opts); break;
      case "scss": files[FILE_NAMES.scss] = toScss(res, opts); break;
      case "tailwind3": {
        const tw = toTailwind3(res, opts);
        files[FILE_NAMES.tailwind3] = tw.code;
        warnings.push(...tw.warnings);
        break;
      }
      case "tailwind3ts": {
        const tw = toTailwind3Ts(res, opts);
        files[FILE_NAMES.tailwind3ts] = tw.code;
        if (!formats.includes("tailwind3")) warnings.push(...tw.warnings);
        break;
      }
      case "tailwind4": files[FILE_NAMES.tailwind4] = toTailwind4(res, opts); break;
      case "ts": files[FILE_NAMES.ts] = toTs(res, opts); break;
      case "json": files[FILE_NAMES.json] = `${JSON.stringify(toDtcg(res), null, 2)}\n`; break;
    }
  }
  return { files, warnings, tokenCount: res.tokens.length };
}
