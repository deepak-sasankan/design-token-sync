import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { main, runPull } from "../src/cli/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "..", "..", "test", "fixtures", "figma-variables.json");

function workspace() {
  const dir = mkdtempSync(join(tmpdir(), "dts-"));
  cpSync(fixture, join(dir, "vars.json"));
  writeFileSync(join(dir, "cfg.json"), JSON.stringify({ input: join(dir, "vars.json"), outDir: join(dir, "out"), formats: ["css", "json"] }));
  return dir;
}

test("build writes files, is idempotent, and --check passes afterwards", async () => {
  const dir = workspace();
  const logs: string[] = [];
  assert.equal(await main(["build", "-c", join(dir, "cfg.json")], (s) => logs.push(s)), 0);
  assert.match(readFileSync(join(dir, "out", "tokens.css"), "utf8"), /--colors-primary/);
  logs.length = 0;
  assert.equal(await main(["build", "-c", join(dir, "cfg.json")], (s) => logs.push(s)), 0);
  assert.ok(logs.some((l) => l.startsWith("unchanged")));
  assert.equal(await main(["build", "--check", "-c", join(dir, "cfg.json")], () => undefined), 0);
});

test("--check fails when Figma changed but outputs were not rebuilt", async () => {
  const dir = workspace();
  await main(["build", "-c", join(dir, "cfg.json")], () => undefined);
  const data = JSON.parse(readFileSync(join(dir, "vars.json"), "utf8"));
  data.meta.variables["V:21"].valuesByMode["3:0"] = 20;
  writeFileSync(join(dir, "vars.json"), JSON.stringify(data));
  const logs: string[] = [];
  assert.equal(await main(["build", "--check", "-c", join(dir, "cfg.json")], (s) => logs.push(s)), 1);
  assert.ok(logs.some((l) => l.includes("out of date")));
});

test("diff command prints changes", async () => {
  const dir = workspace();
  await main(["build", "-c", join(dir, "cfg.json")], () => undefined);
  cpSync(join(dir, "out", "tokens.json"), join(dir, "old.json"));
  const data = JSON.parse(readFileSync(join(dir, "vars.json"), "utf8"));
  data.meta.variables["V:21"].valuesByMode["3:0"] = 24;
  writeFileSync(join(dir, "vars.json"), JSON.stringify(data));
  await main(["build", "-c", join(dir, "cfg.json")], () => undefined);
  const logs: string[] = [];
  await main(["diff", join(dir, "old.json"), join(dir, "out", "tokens.json")], (s) => logs.push(s));
  assert.ok(logs.some((l) => /changed\s+spacing-md\s+Default=16px -> Default=24px/.test(l)), logs.join("\n"));
});

test("rejects unknown formats and commands", async () => {
  await assert.rejects(main(["build", "-f", "less"], () => undefined), /unknown format/);
  assert.equal(await main(["frobnicate"], () => undefined), 1);
});

test("pull explains the Enterprise requirement on 403 and saves valid responses", async () => {
  const dir = workspace();
  process.env.FIGMA_TOKEN = "test-token";
  const cfg = { input: join(dir, "pulled.json"), outDir: join(dir, "out"), formats: ["css" as const] };
  const forbidden = (async () => new Response("forbidden", { status: 403 })) as typeof fetch;
  await assert.rejects(runPull(cfg, "AbCdEf1234567890", () => undefined, forbidden), /Enterprise/);

  let seenUrl = "";
  const ok = (async (url: string | URL | Request, init?: RequestInit) => {
    seenUrl = String(url);
    assert.equal((init?.headers as Record<string, string>)["X-Figma-Token"], "test-token");
    return new Response(readFileSync(fixture, "utf8"), { status: 200 });
  }) as typeof fetch;
  assert.equal(await runPull(cfg, "AbCdEf1234567890", () => undefined, ok), 0);
  assert.equal(seenUrl, "https://api.figma.com/v1/files/AbCdEf1234567890/variables/local");
  assert.ok(JSON.parse(readFileSync(cfg.input, "utf8")).meta.variables["V:1"]);
  await assert.rejects(runPull(cfg, "../../etc", () => undefined, ok), /does not look like a Figma file key/);
  delete process.env.FIGMA_TOKEN;
});
