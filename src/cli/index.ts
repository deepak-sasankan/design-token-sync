#!/usr/bin/env node
/**
 * design-token-sync CLI
 *
 *   dts init                       write a starter tokens.config.json
 *   dts pull  [--file KEY]         fetch variables via the Figma REST API (Enterprise)
 *   dts build [--input FILE]       generate CSS, SCSS, Tailwind and DTCG JSON
 *   dts build --check              exit 1 if generated files are out of date (CI)
 *   dts build --watch              rebuild when the input file changes
 *   dts serve [--port 7777]        live sync: receive exports from the Figma plugin and rebuild
 *   dts diff OLD.json NEW.json     list added, removed and changed tokens
 */

import { existsSync, mkdirSync, readFileSync, renameSync, watch, writeFileSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { parseArgs } from "node:util";

import { ALL_FORMATS, type Format, TokenError, build, diffDtcg, parseFigmaVariables } from "../core/index.js";
import { createSyncServer } from "./serve.js";

export const VERSION = "1.0.0";

export interface Config {
  input: string;
  outDir: string;
  formats: Format[];
  prefix?: string;
  includeCollectionName?: boolean;
  units?: "px" | "rem";
  remBase?: number;
  themeSelector?: string;
  collections?: string[];
  figmaFileKey?: string;
}

const DEFAULT_CONFIG: Config = {
  input: "tokens/figma-variables.json",
  outDir: "src/styles/tokens",
  formats: ["css", "scss", "tailwind3ts", "ts", "json"],
  units: "px",
  themeSelector: '[data-theme="{mode}"]',
};

const HELP = `design-token-sync ${VERSION}

Usage: dts <command> [options]

Commands:
  init                 Create token-sync.config.json
  pull                 Download variables from the Figma REST API (needs FIGMA_TOKEN;
                       the Variables REST API is available on Figma Enterprise plans)
  build                Generate token files from the input JSON
  serve                Live sync server for the Figma plugin (localhost only)
  diff <old> <new>     Compare two tokens.json (DTCG) files

Options:
  -c, --config <file>  Config file (default: token-sync.config.json)
  -i, --input <file>   Input JSON (plugin export or REST response)
  -o, --out <dir>      Output directory
  -f, --formats <list> Comma list: ${ALL_FORMATS.join(",")}
      --file <key>     Figma file key for pull
      --check          Do not write; exit 1 if outputs differ from what is on disk
      --watch          Rebuild when the input changes
  -p, --port <n>       Port for serve (default 7777)
  -h, --help           Show help
  -v, --version        Show version
`;

function loadConfig(path: string): Config {
  if (!existsSync(path)) return { ...DEFAULT_CONFIG };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new TokenError(`${path} is not valid JSON: ${(err as Error).message}`);
  }
  const cfg = { ...DEFAULT_CONFIG, ...(raw as Partial<Config>) };
  const bad = cfg.formats.filter((f) => !ALL_FORMATS.includes(f));
  if (bad.length) throw new TokenError(`unknown format(s) in ${path}: ${bad.join(", ")}`);
  return cfg;
}

export function writeAtomic(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, content);
  renameSync(tmp, path);
}

export function runBuild(cfg: Config, check: boolean, log: (s: string) => void): number {
  const inputPath = resolvePath(cfg.input);
  if (!existsSync(inputPath)) {
    throw new TokenError(`input not found: ${cfg.input}. Export it with the Figma plugin or run "dts pull".`);
  }
  const set = parseFigmaVariables(JSON.parse(readFileSync(inputPath, "utf8")), cfg.input);
  const result = build(set, cfg.formats, cfg);
  for (const w of result.warnings) log(`warning: ${w}`);
  let stale = 0;
  for (const [name, content] of Object.entries(result.files)) {
    const out = join(resolvePath(cfg.outDir), name);
    const current = existsSync(out) ? readFileSync(out, "utf8") : null;
    if (check) {
      if (current !== content) {
        stale++;
        log(`out of date: ${out}`);
      }
    } else if (current !== content) {
      writeAtomic(out, content);
      log(`wrote ${out}`);
    } else {
      log(`unchanged ${out}`);
    }
  }
  if (check) {
    log(stale ? `${stale} file(s) out of date. Run "dts build".` : `all ${Object.keys(result.files).length} files up to date`);
    return stale ? 1 : 0;
  }
  log(`${result.tokenCount} tokens -> ${Object.keys(result.files).length} files`);
  return 0;
}

export async function runPull(cfg: Config, fileKey: string | undefined, log: (s: string) => void,
  fetchImpl: typeof fetch = fetch): Promise<number> {
  const key = fileKey ?? cfg.figmaFileKey;
  const token = process.env.FIGMA_TOKEN;
  if (!key) throw new TokenError("no Figma file key: pass --file or set figmaFileKey in the config");
  if (!token) throw new TokenError("FIGMA_TOKEN is not set (create a personal access token with file_variables:read)");
  if (!/^[A-Za-z0-9]{10,64}$/.test(key)) throw new TokenError(`"${key}" does not look like a Figma file key`);
  const res = await fetchImpl(`https://api.figma.com/v1/files/${key}/variables/local`, {
    headers: { "X-Figma-Token": token },
  });
  if (res.status === 403) {
    throw new TokenError("Figma returned 403. The Variables REST API needs an Enterprise plan and the " +
      "file_variables:read scope. On other plans, export with the Figma plugin instead.");
  }
  if (!res.ok) throw new TokenError(`Figma API error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const body = await res.json();
  parseFigmaVariables(body); // validate before writing
  writeAtomic(resolvePath(cfg.input), `${JSON.stringify(body, null, 2)}\n`);
  log(`saved variables to ${cfg.input}`);
  return 0;
}

export async function main(argv: string[], log: (s: string) => void = console.log): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      config: { type: "string", short: "c" },
      port: { type: "string", short: "p", default: "7777" },
      input: { type: "string", short: "i" },
      out: { type: "string", short: "o" },
      formats: { type: "string", short: "f" },
      file: { type: "string" },
      check: { type: "boolean", default: false },
      watch: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
  });
  if (values.version) return log(VERSION), 0;
  const [cmd, ...rest] = positionals;
  if (values.help || !cmd) return log(HELP), cmd || values.help ? 0 : 1;

  // token-sync.config.json, falling back to the pre-1.0 name tokens.config.json
  values.config ??= !existsSync("token-sync.config.json") && existsSync("tokens.config.json")
    ? "tokens.config.json" : "token-sync.config.json";
  const cfg = loadConfig(values.config);
  if (values.input) cfg.input = values.input;
  if (values.out) cfg.outDir = values.out;
  if (values.formats) {
    const f = values.formats.split(",").map((s) => s.trim()) as Format[];
    const bad = f.filter((x) => !ALL_FORMATS.includes(x));
    if (bad.length) throw new TokenError(`unknown format(s): ${bad.join(", ")}`);
    cfg.formats = f;
  }

  switch (cmd) {
    case "init": {
      if (existsSync(values.config!)) return log(`${values.config} already exists`), 1;
      writeAtomic(values.config!, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`);
      log(`created ${values.config}`);
      return 0;
    }
    case "pull":
      return runPull(cfg, values.file, log);
    case "build": {
      const code = runBuild(cfg, values.check!, log);
      if (!values.watch) return code;
      log(`watching ${cfg.input}`);
      let timer: NodeJS.Timeout | undefined;
      watch(resolvePath(cfg.input), () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          try { runBuild(cfg, false, log); } catch (e) { log(`error: ${(e as Error).message}`); }
        }, 150);
      });
      return new Promise<number>(() => undefined);
    }
    case "serve": {
      const port = Number(values.port);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new TokenError("--port must be 1024-65535");
      const server = createSyncServer(cfg, log);
      await new Promise<void>((ok, fail) => {
        server.once("error", fail);
        server.listen(port, "127.0.0.1", () => ok());
      });
      log(`Design Token Sync is listening on http://localhost:${port} (writing ${cfg.outDir})`);
      log("In Figma, open the plugin and turn on Live sync.");
      return new Promise<number>(() => undefined);
    }
    case "diff": {
      if (rest.length !== 2) throw new TokenError("usage: dts diff <old tokens.json> <new tokens.json>");
      const [a, b] = rest.map((p) => JSON.parse(readFileSync(p, "utf8")));
      const changes = diffDtcg(a, b);
      if (!changes.length) return log("no token changes"), 0;
      for (const c of changes) {
        const fmt = (m?: Record<string, string>) => (m ? Object.entries(m).map(([k, v]) => `${k}=${v}`).join(" ") : "");
        log(`${c.kind.padEnd(8)} ${c.name}${c.kind === "changed" ? `  ${fmt(c.before)} -> ${fmt(c.after)}` : `  ${fmt(c.after ?? c.before)}`}`);
      }
      log(`${changes.length} change(s)`);
      return 0;
    }
    default:
      log(`unknown command "${cmd}"\n\n${HELP}`);
      return 1;
  }
}

const isEntry = process.argv[1] && /(cli[\\/]index\.(js|ts)|dts(\.js)?)$/.test(process.argv[1]);
if (isEntry) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (err) => {
      console.error(err instanceof TokenError ? `error: ${err.message}` : err);
      process.exitCode = 2;
    },
  );
}
