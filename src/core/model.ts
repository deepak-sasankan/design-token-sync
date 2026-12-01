/**
 * Normalised token model shared by the CLI and the Figma plugin.
 *
 * Both input formats (the Figma Variables REST response and the plugin export)
 * are converted into a TokenSet before any output is generated, so every
 * formatter works from one shape.
 */

export type TokenType = "color" | "number" | "string" | "boolean";

export interface RGBA {
  r: number; // 0..1
  g: number;
  b: number;
  a: number;
}

export interface AliasValue {
  alias: string; // id of the referenced variable
}

export type RawValue = RGBA | number | string | boolean | AliasValue;

export interface Variable {
  id: string;
  name: string; // Figma path, e.g. "Colors/Primary/500"
  collectionId: string;
  type: TokenType;
  description?: string;
  scopes: string[]; // Figma scopes, e.g. ["CORNER_RADIUS"]
  valuesByMode: Record<string, RawValue>; // modeId -> value
  hidden?: boolean;
}

export interface Mode {
  id: string;
  name: string;
}

export interface Collection {
  id: string;
  name: string;
  defaultModeId: string;
  modes: Mode[];
}

export interface TokenSet {
  source: string;
  collections: Collection[];
  variables: Variable[];
}

export function isAlias(v: RawValue): v is AliasValue {
  return typeof v === "object" && v !== null && "alias" in v;
}

export function isRGBA(v: RawValue): v is RGBA {
  return typeof v === "object" && v !== null && "r" in v && "g" in v && "b" in v;
}

export class TokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TokenError";
  }
}
