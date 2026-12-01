/**
 * Plugin UI (iframe). Uses the same core as the CLI to preview and download
 * every output format, so what designers see is exactly what developers get.
 */

import { ALL_FORMATS, type Format, build, parseFigmaVariables } from "../src/core/index.js";

type Payload = Record<string, unknown>;
let payload: Payload | null = null;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function selectedFormats(): Format[] {
  return ALL_FORMATS.filter((f) => ($(`fmt-${f}`) as HTMLInputElement).checked);
}

function download(name: string, content: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function render() {
  const out = $("output");
  const tabs = $("tabs");
  const status = $("status");
  tabs.replaceChildren();
  out.textContent = "";
  if (!payload) return;
  try {
    const set = parseFigmaVariables(payload, "figma-plugin");
    const result = build(set, selectedFormats(), {
      prefix: ($("prefix") as HTMLInputElement).value.trim() || undefined,
      units: ($("units") as HTMLSelectElement).value as "px" | "rem",
      includeCollectionName: ($("collection-names") as HTMLInputElement).checked,
    });
    status.textContent = `${result.tokenCount} tokens from ${set.collections.length} collection(s)` +
      (result.warnings.length ? ` · ${result.warnings.length} warning(s)` : "");
    status.title = result.warnings.join("\n");
    const names = Object.keys(result.files);
    names.forEach((name, i) => {
      const b = document.createElement("button");
      b.className = "tab";
      b.textContent = name;
      b.onclick = () => {
        tabs.querySelectorAll(".tab").forEach((t) => t.classList.remove("on"));
        b.classList.add("on");
        out.textContent = result.files[name];
      };
      tabs.append(b);
      if (i === 0) b.click();
    });
    ($("download-all") as HTMLButtonElement).onclick = () => names.forEach((n) => download(n, result.files[n]));
  } catch (err) {
    status.textContent = `Error: ${(err as Error).message}`;
  }
}

// ---- Live sync -------------------------------------------------------------
// While "Live sync" is on, the UI asks the plugin for a fresh export every
// 1.5 s, hashes it, and only when the hash changes POSTs it to the local
// `dts serve` process, which rebuilds the project's token files.

const POLL_MS = 1500;
let liveTimer: ReturnType<typeof setInterval> | undefined;
let lastSentHash = "";
let inFlight = false;

/** FNV-1a 32-bit: cheap change detection, not security. */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function setLive(text: string) {
  $("live-status").textContent = text;
}

function showChanges(changes: { name: string; kind: string }[]) {
  const list = $("changes");
  list.replaceChildren(
    ...changes.slice(0, 50).map((c) => {
      const li = document.createElement("li");
      li.className = `chg-${c.kind}`;
      li.textContent = c.name;
      return li;
    }),
  );
}

async function pushLive(p: Payload) {
  const text = JSON.stringify(p);
  const hash = fnv1a(text);
  if (hash === lastSentHash || inFlight) return;
  inFlight = true;
  setLive(`Detecting changes… token hash ${hash}`);
  const port = Number(($("port") as HTMLInputElement).value) || 7777;
  try {
    const res = await fetch(`http://localhost:${port}/tokens`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-design-token-sync": "1" },
      body: text,
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
    lastSentHash = hash;
    if (body.unchanged) {
      setLive(`Up to date (${hash})`);
    } else {
      showChanges(body.changes);
      setLive(`Synced ${body.changes.length} change(s), ${body.written.length} file(s) written in ${body.ms} ms`);
      parent.postMessage({ pluginMessage: { type: "notify", text: `Design Token Sync: ${body.changes.length} change(s) synced` } }, "*");
    }
  } catch (err) {
    setLive(`Can't reach dts serve on port ${port}: ${(err as Error).message}`);
  } finally {
    inFlight = false;
  }
}

$("live").addEventListener("change", () => {
  const on = ($("live") as HTMLInputElement).checked;
  clearInterval(liveTimer);
  lastSentHash = "";
  if (!on) return setLive("Off.");
  setLive("Connecting…");
  if (payload) void pushLive(payload);
  liveTimer = setInterval(() => parent.postMessage({ pluginMessage: { type: "export" } }, "*"), POLL_MS);
});

window.onmessage = (event: MessageEvent) => {
  const msg = event.data.pluginMessage;
  if (!msg) return;
  if (msg.type === "variables") {
    const changed = JSON.stringify(msg.payload) !== JSON.stringify(payload);
    payload = msg.payload;
    if (changed) render();
    if (($("live") as HTMLInputElement).checked) void pushLive(msg.payload);
  } else if (msg.type === "error") {
    $("status").textContent = `Error: ${msg.message}`;
  }
};

for (const id of ["prefix", "units", "collection-names", ...ALL_FORMATS.map((f) => `fmt-${f}`)]) {
  $(id).addEventListener("input", render);
  $(id).addEventListener("change", render);
}
$("refresh").onclick = () => parent.postMessage({ pluginMessage: { type: "export" } }, "*");
$("download-raw").onclick = () => payload && download("figma-variables.json", JSON.stringify(payload, null, 2), "application/json");
parent.postMessage({ pluginMessage: { type: "export" } }, "*");
