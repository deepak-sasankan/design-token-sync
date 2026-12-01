/**
 * Turns a TokenSet into resolved tokens: CSS-safe names, per-mode values with
 * aliases followed (and cycles detected), and units applied.
 */

import { type RGBA, type RawValue, type TokenSet, type TokenType, type Variable, TokenError, isAlias, isRGBA } from "./model.js";

export interface Options {
  prefix?: string; // added to every name, e.g. "ds" -> --ds-colors-primary
  includeCollectionName?: boolean; // prefix names with the collection name
  units?: "px" | "rem";
  remBase?: number;
  includeHidden?: boolean;
  collections?: string[]; // only these collection names (default: all)
}

export interface ModeValue {
  /** Final literal value, aliases followed, units applied (e.g. "#1e40af", "16px"). */
  value: string;
  /** Name of the token this mode aliases, if any (kept so CSS can emit var()). */
  ref?: string;
}

export interface ResolvedToken {
  name: string; // kebab-case, prefix applied
  path: string[]; // kebab segments without prefix/collection
  type: TokenType;
  category: Category;
  collection: string;
  description?: string;
  defaultMode: string;
  modes: Record<string, ModeValue>; // mode name -> value
}

export type Category =
  | "color" | "spacing" | "radius" | "fontSize" | "fontWeight" | "lineHeight"
  | "letterSpacing" | "opacity" | "borderWidth" | "fontFamily" | "size" | "other";

export interface Resolved {
  tokens: ResolvedToken[];
  /** Mode names per collection, default first. */
  collections: { name: string; modes: string[] }[];
  warnings: string[];
}

export function kebab(segment: string): string {
  return segment
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

export function toPath(name: string): string[] {
  const parts = name.split("/").map(kebab).filter(Boolean);
  if (parts.length === 0) throw new TokenError(`variable name "${name}" has no usable characters`);
  return parts;
}

const CATEGORY_BY_SCOPE: Record<string, Category> = {
  CORNER_RADIUS: "radius",
  GAP: "spacing",
  WIDTH_HEIGHT: "size",
  FONT_SIZE: "fontSize",
  FONT_WEIGHT: "fontWeight",
  LINE_HEIGHT: "lineHeight",
  LETTER_SPACING: "letterSpacing",
  OPACITY: "opacity",
  STROKE_FLOAT: "borderWidth",
  FONT_FAMILY: "fontFamily",
};

const CATEGORY_BY_NAME: [RegExp, Category][] = [
  [/^(colou?rs?|palette)$/, "color"],
  [/^(spacing|space|spacer|gap)s?$/, "spacing"],
  [/^(radius|radii|rounded|corner-radius|border-radius)$/, "radius"],
  [/^(font-size|font-sizes|text-size|size-text)$/, "fontSize"],
  [/^(font-weight|font-weights|weight)$/, "fontWeight"],
  [/^(line-height|line-heights|leading)$/, "lineHeight"],
  [/^(letter-spacing|tracking)$/, "letterSpacing"],
  [/^(opacity|opacities)$/, "opacity"],
  [/^(border-width|stroke|stroke-width)$/, "borderWidth"],
  [/^(font-family|font-families|fonts?)$/, "fontFamily"],
  [/^(size|sizes|sizing)$/, "size"],
];

/** Path segments plus adjacent pairs ("font","size" -> "font-size"), pairs first. */
export function nameCandidates(path: string[]): { word: string; end: number }[] {
  const pairs = path.slice(0, -1).map((p, i) => ({ word: `${p}-${path[i + 1]}`, end: i + 1 }));
  return [...pairs, ...path.map((p, i) => ({ word: p, end: i }))];
}

export function categorise(v: Pick<Variable, "type" | "scopes">, path: string[]): Category {
  if (v.type === "color") return "color";
  const scoped = [...new Set(v.scopes.filter((s) => s in CATEGORY_BY_SCOPE).map((s) => CATEGORY_BY_SCOPE[s]))];
  if (scoped.length === 1) return scoped[0];
  const candidates = nameCandidates(path);
  for (const [re, cat] of CATEGORY_BY_NAME) if (candidates.some((c) => re.test(c.word))) return cat;
  return "other";
}

function hex2(n: number): string {
  return Math.round(n * 255).toString(16).padStart(2, "0");
}

export function formatColor(c: RGBA): string {
  if (c.a >= 0.999) return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`;
  const ch = (n: number) => Math.round(n * 255);
  return `rgba(${ch(c.r)}, ${ch(c.g)}, ${ch(c.b)}, ${Number(c.a.toFixed(3))})`;
}

const UNITLESS: Category[] = ["fontWeight", "opacity"];

export function formatNumber(n: number, category: Category, opts: Options): string {
  if (category === "opacity") return String(Number((n > 1 ? n / 100 : n).toFixed(4)));
  if (UNITLESS.includes(category) || category === "other") return String(Number(n.toFixed(4)));
  // Line heights written as a ratio (1.5) stay unitless; larger values are pixel heights.
  if (category === "lineHeight" && n > 0 && n <= 10) return String(Number(n.toFixed(4)));
  if (n === 0) return "0";
  // "Full" / pill radii (9999) are an effect, not a size: never convert to rem.
  if (category === "radius" && n >= 999) return `${Number(n.toFixed(4))}px`;
  if (opts.units === "rem" && category !== "borderWidth") {
    return `${Number((n / (opts.remBase ?? 16)).toFixed(4))}rem`;
  }
  return `${Number(n.toFixed(4))}px`;
}

function formatString(s: string, category: Category): string {
  if (category === "fontFamily") {
    return s.split(",").map((f) => f.trim()).filter(Boolean)
      .map((f) => (/^[a-z-]+$/i.test(f) && !/\s/.test(f) ? f : `"${f.replace(/"/g, '\\"')}"`)).join(", ");
  }
  return JSON.stringify(s);
}

export function resolve(set: TokenSet, opts: Options = {}): Resolved {
  const warnings: string[] = [];
  const wanted = opts.collections?.map((c) => c.toLowerCase());
  const collections = set.collections.filter((c) => !wanted || wanted.includes(c.name.toLowerCase()));
  const colById = new Map(set.collections.map((c) => [c.id, c]));
  const byId = new Map(set.variables.map((v) => [v.id, v]));
  const included = set.variables.filter(
    (v) => collections.some((c) => c.id === v.collectionId) && (opts.includeHidden || !v.hidden),
  );

  const nameOf = new Map<string, string>();
  const pathOf = new Map<string, string[]>();
  for (const v of set.variables) {
    const col = colById.get(v.collectionId);
    let path = toPath(v.name);
    pathOf.set(v.id, path);
    if (opts.includeCollectionName && col) path = [kebab(col.name), ...path];
    nameOf.set(v.id, [opts.prefix ? kebab(opts.prefix) : "", ...path].filter(Boolean).join("-"));
  }

  const seen = new Map<string, string>();
  for (const v of included) {
    const n = nameOf.get(v.id)!;
    if (seen.has(n)) {
      throw new TokenError(
        `two variables produce the token name "${n}" ("${seen.get(n)}" and "${v.name}"); ` +
          "rename one or enable includeCollectionName",
      );
    }
    seen.set(n, v.name);
  }

  /** Follow aliases to a literal, choosing the matching mode in other collections. */
  function literal(v: Variable, modeName: string, chain: string[]): { raw: RawValue; owner: Variable } {
    if (chain.includes(v.id)) {
      const names = [...chain, v.id].map((id) => byId.get(id)?.name ?? id);
      throw new TokenError(`alias cycle: ${names.join(" -> ")}`);
    }
    const col = colById.get(v.collectionId);
    if (!col) throw new TokenError(`variable "${v.name}" belongs to an unknown collection`);
    const mode = col.modes.find((m) => m.name === modeName) ?? col.modes.find((m) => m.id === col.defaultModeId)!;
    const raw = v.valuesByMode[mode.id] ?? v.valuesByMode[col.defaultModeId];
    if (raw === undefined) throw new TokenError(`variable "${v.name}" has no value for mode "${mode.name}"`);
    if (isAlias(raw)) {
      const target = byId.get(raw.alias);
      if (!target) throw new TokenError(`variable "${v.name}" aliases a missing variable (${raw.alias})`);
      return literal(target, modeName, [...chain, v.id]);
    }
    return { raw, owner: v };
  }

  const tokens: ResolvedToken[] = [];
  for (const v of included) {
    const col = colById.get(v.collectionId)!;
    const path = pathOf.get(v.id)!;
    const category = categorise(v, path);
    const modes: Record<string, ModeValue> = {};
    for (const mode of col.modes) {
      const own = v.valuesByMode[mode.id] ?? v.valuesByMode[col.defaultModeId];
      if (own === undefined) {
        warnings.push(`"${v.name}" has no value for mode "${mode.name}"; skipped`);
        continue;
      }
      const { raw } = literal(v, mode.name, []);
      let value: string;
      if (isRGBA(raw)) value = formatColor(raw);
      else if (typeof raw === "number") value = formatNumber(raw, category, opts);
      else if (typeof raw === "boolean") value = raw ? "1" : "0";
      else value = formatString(String(raw), category);
      const target = isAlias(own) ? byId.get(own.alias) : undefined;
      const refIncluded = target && included.includes(target);
      if (target && !refIncluded) warnings.push(`"${v.name}" aliases "${target.name}", which is excluded; value inlined`);
      modes[mode.name] = { value, ref: refIncluded ? nameOf.get(target.id) : undefined };
    }
    tokens.push({
      name: nameOf.get(v.id)!,
      path,
      type: v.type,
      category,
      collection: col.name,
      description: v.description || undefined,
      defaultMode: col.modes.find((m) => m.id === col.defaultModeId)?.name ?? col.modes[0].name,
      modes,
    });
  }
  return {
    tokens,
    collections: collections.map((c) => {
      const def = c.modes.find((m) => m.id === c.defaultModeId) ?? c.modes[0];
      return { name: c.name, modes: [def.name, ...c.modes.filter((m) => m !== def).map((m) => m.name)] };
    }),
    warnings,
  };
}
