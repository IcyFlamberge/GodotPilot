#!/usr/bin/env node
// Exercise the live editor bridge tools (requires the editor running with the addon).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const demo = join(root, "demo");

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [join(root, "dist", "index.js")],
  env: { ...process.env, GODOT_PROJECT: demo },
});
const client = new Client({ name: "editor-e2e", version: "0.1.0" });
await client.connect(transport);

const failures = [];
async function call(name, args, check) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "";
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  const ok = !res.isError && (!check || check(parsed) !== false);
  if (!ok) failures.push({ name, text: text.slice(0, 600) });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  if (!ok) console.log("     " + text.slice(0, 400).replace(/\n/g, "\n     "));
  return parsed;
}

await call("editor_status", { path: demo }, (r) => typeof r?.port === "number");
await call("editor_open_scene", { path: demo, scene_path: "res://main.tscn" });
await call("editor_scene", { path: demo }, (r) => r?.root?.name === "Main");
await call("editor_node", { path: demo, node_path: "Player" }, (r) => r?.type === "Sprite2D");
await call("editor_selection", { path: demo }, (r) => Array.isArray(r?.selected));
await call("editor_control", { path: demo, action: "save" });
await call("editor_control", { path: demo, action: "scan" });

await client.close();
console.log(failures.length ? `\nEDITOR E2E FAILURES: ${failures.length}` : "\nEDITOR E2E: all checks passed");
process.exit(failures.length ? 1 : 0);
