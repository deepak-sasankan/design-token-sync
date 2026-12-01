/**
 * Input parsers.
 *
 * - Figma REST: GET /v1/files/:key/variables/local (Enterprise plans only).
 * - Plugin export: the JSON produced by this project's Figma plugin, which uses
 *   the same field names as the REST payload so both parse the same way.
 */

import {
  type Collection,
  type RawValue,
  type TokenSet,
  type TokenType,
  type Variable,
  TokenError,
} from "./model.js";

const TYPE_MAP: Record<string, TokenType> = {
  COLOR: "color",
  FLOAT: "number",
  STRING: "string",
  BOOLEAN: "boolean",
};

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TokenError(`${where} must be an object`);
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown, where: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TokenError(`${where} must be a non-empty string`);
  }
  return value;
}

function parseValue(raw: unknown, type: TokenType, where: string): RawValue {
  if (typeof raw === "object" && raw !== null && (raw as { type?: string }).type === "VARIABLE_ALIAS") {
    return { alias: asString((raw as { id?: unknown }).id, `${where}.id`) };
  }
  switch (type) {
    case "color": {
      const c = asObject(raw, where);
      const channels = ["r", "g", "b"].map((k) => Number(c[k]));
      const a = c.a === undefined ? 1 : Number(c.a);
      if ([...channels, a].some((n) => !Number.isFinite(n) || n < 0 || n > 1)) {
        throw new TokenError(`${where} has a colour channel outside 0..1`);
      }
      return { r: channels[0], g: channels[1], b: channels[2], a };
    }
    case "number":
      if (typeof raw !== "number" || !Number.isFinite(raw)) throw new TokenError(`${where} must be a finite number`);
      return raw;
    case "string":
      if (typeof raw !== "string") throw new TokenError(`${where} must be a string`);
      return raw;
    case "boolean":
      if (typeof raw !== "boolean") throw new TokenError(`${where} must be a boolean`);
      return raw;
  }
}

/** Parse a Figma REST response or a plugin export (both use `meta`). */
export function parseFigmaVariables(input: unknown, source = "figma"): TokenSet {
  const root = asObject(input, "input");
  const meta = asObject(root.meta ?? root, "meta");
  const rawCollections = asObject(meta.variableCollections, "meta.variableCollections");
  const rawVariables = asObject(meta.variables, "meta.variables");

  const collections: Collection[] = Object.entries(rawCollections)
    .filter(([, c]) => !(c as { remote?: boolean }).remote)
    .map(([id, c]) => {
      const col = asObject(c, `collection ${id}`);
      const modes = (Array.isArray(col.modes) ? col.modes : []).map((m, i) => {
        const mode = asObject(m, `collection ${id}.modes[${i}]`);
        return { id: asString(mode.modeId, `mode ${i}.modeId`), name: asString(mode.name, `mode ${i}.name`) };
      });
      if (modes.length === 0) throw new TokenError(`collection ${id} has no modes`);
      const defaultModeId = typeof col.defaultModeId === "string" ? col.defaultModeId : modes[0].id;
      return { id, name: asString(col.name, `collection ${id}.name`), defaultModeId, modes };
    });
  const collectionIds = new Set(collections.map((c) => c.id));

  const variables: Variable[] = [];
  for (const [id, v] of Object.entries(rawVariables)) {
    const variable = asObject(v, `variable ${id}`);
    if (variable.remote === true) continue;
    const collectionId = asString(variable.variableCollectionId, `variable ${id}.variableCollectionId`);
    if (!collectionIds.has(collectionId)) continue; // remote or deleted collection
    const type = TYPE_MAP[String(variable.resolvedType)];
    if (!type) throw new TokenError(`variable ${id} has unsupported type ${String(variable.resolvedType)}`);
    const valuesByMode: Record<string, RawValue> = {};
    for (const [modeId, raw] of Object.entries(asObject(variable.valuesByMode, `variable ${id}.valuesByMode`))) {
      valuesByMode[modeId] = parseValue(raw, type, `variable ${id} mode ${modeId}`);
    }
    variables.push({
      id,
      name: asString(variable.name, `variable ${id}.name`),
      collectionId,
      type,
      description: typeof variable.description === "string" ? variable.description : undefined,
      scopes: Array.isArray(variable.scopes) ? variable.scopes.map(String) : [],
      valuesByMode,
      hidden: variable.hiddenFromPublishing === true,
    });
  }
  variables.sort((a, b) => a.name.localeCompare(b.name));
  return { source, collections, variables };
}
