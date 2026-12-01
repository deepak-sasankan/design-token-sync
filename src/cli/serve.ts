/**
 * Local sync server for live mode.
 *
 * The Figma plugin POSTs its variables export to http://localhost:<port>/tokens
 * whenever they change. The server validates the payload, saves it as the
 * configured input file and rebuilds every output, then answers with the list
 * of token changes so the plugin can show what was synced.
 *
 * Security: binds to 127.0.0.1 only, accepts requests only from the Figma
 * plugin iframe (Origin "null") or non-browser clients, requires a custom
 * header (so a random web page cannot post without a CORS preflight, which is
 * refused), and caps the body size.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import { join, resolve as resolvePath } from "node:path";

import { TokenError, build, diffDtcg, parseFigmaVariables } from "../core/index.js";
import type { Config } from "./index.js";
import { runBuild, writeAtomic } from "./index.js";

export const SYNC_HEADER = "x-design-token-sync";
const MAX_BODY = 10 * 1024 * 1024;

function send(res: ServerResponse, status: number, body: unknown, origin?: string) {
  const headers: Record<string, string> = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  if (origin === "null") {
    headers["Access-Control-Allow-Origin"] = "null";
    headers["Access-Control-Allow-Headers"] = `content-type, ${SYNC_HEADER}`;
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
  }
  res.writeHead(status, headers);
  res.end(status === 204 ? undefined : JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        fail(new TokenError("payload larger than 10 MB"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => ok(Buffer.concat(chunks).toString("utf8")));
    req.on("error", fail);
  });
}

export function hashPayload(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

export function createSyncServer(cfg: Config, log: (s: string) => void): Server {
  let lastHash = "";
  let syncs = 0;
  return createServer(async (req, res) => {
    const origin = req.headers.origin;
    // Browsers attach an Origin; only the Figma plugin iframe (sandboxed, "null") is allowed.
    if (origin !== undefined && origin !== "null") return send(res, 403, { error: "origin not allowed" });
    if (req.method === "OPTIONS") return send(res, 204, {}, origin);
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/health") {
      return send(res, 200, { ok: true, input: cfg.input, outDir: cfg.outDir, formats: cfg.formats, lastHash, syncs }, origin);
    }
    if (req.method !== "POST" || url.pathname !== "/tokens") return send(res, 404, { error: "not found" }, origin);
    if (req.headers[SYNC_HEADER] !== "1") return send(res, 400, { error: `missing ${SYNC_HEADER} header` }, origin);
    if (!String(req.headers["content-type"] ?? "").includes("application/json")) {
      return send(res, 415, { error: "content-type must be application/json" }, origin);
    }
    try {
      const text = await readBody(req);
      const hash = hashPayload(text);
      if (hash === lastHash) return send(res, 200, { ok: true, unchanged: true, hash }, origin);
      const payload = JSON.parse(text);
      const set = parseFigmaVariables(payload, "figma-plugin"); // validate before touching disk

      const jsonOut = join(resolvePath(cfg.outDir), "tokens.json");
      const before = existsSync(jsonOut) ? JSON.parse(readFileSync(jsonOut, "utf8")) : {};
      const after = JSON.parse(build(set, ["json"], cfg).files["tokens.json"]);
      const changes = diffDtcg(before, after);

      const started = Date.now();
      writeAtomic(resolvePath(cfg.input), `${JSON.stringify(payload, null, 2)}\n`);
      const written: string[] = [];
      runBuild(cfg, false, (line) => {
        log(line);
        if (line.startsWith("wrote ")) written.push(line.slice(6));
      });
      lastHash = hash;
      syncs++;
      const ms = Date.now() - started;
      log(`synced ${changes.length} change(s) in ${ms} ms`);
      return send(res, 200, { ok: true, hash, changes, written, ms, tokenCount: set.variables.length }, origin);
    } catch (err) {
      const message = err instanceof SyntaxError ? `invalid JSON: ${err.message}` : (err as Error).message;
      log(`sync rejected: ${message}`);
      return send(res, err instanceof TokenError || err instanceof SyntaxError ? 422 : 500, { error: message }, origin);
    }
  });
}
