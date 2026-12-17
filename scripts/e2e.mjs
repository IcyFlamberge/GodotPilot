#!/usr/bin/env node
// Full end-to-end exercise of engine-backed tools against the demo project.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
// Run against a throwaway copy so the committed demo project stays clean.
const demo = mkdtempSync(join(tmpdir(), "godot-pilot-e2e-"));
cpSync(join(root, "demo"), demo, { recursive: true });
rmSync(join(demo, ".godot"), { recursive: true, force: true });
rmSync(join(demo, "main.tscn"), { force: true });
rmSync(join(demo, "player.gd"), { force: true });
rmSync(join(demo, "player.gd.uid"), { force: true });

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [join(root, "dist", "index.js")],
  env: { ...process.env, GODOT_PROJECT: demo },
});
const client = new Client({ name: "e2e", version: "0.1.0" });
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
  const isError = !!res.isError;
  let checkOk = true;
  let checkMsg = "";
  if (check) {
    try {
      checkOk = check(parsed) !== false;
    } catch (e) {
      checkOk = false;
      checkMsg = String(e?.message ?? e);
    }
  }
  const status = isError || !checkOk ? "FAIL" : "PASS";
  if (status === "FAIL") failures.push({ name, text: text.slice(0, 800), checkMsg });
  console.log(`${status} ${name}${checkMsg ? " :: " + checkMsg : ""}`);
  if (status === "FAIL") console.log("     " + text.slice(0, 500).replace(/\n/g, "\n     "));
  return parsed;
}

await call("project_settings", { path: demo, setting: "application/config/name" }, (r) => r?.value === "Pilot Demo" || r?.value);
await call("project_settings", { path: demo, setting: "application/config/description", value: "E2E demo" });
await call("autoload", { path: demo, action: "set", name: "DemoSingleton", autoload_path: "res://player.gd" });
await call("autoload", { path: demo, action: "list" }, (r) => r?.DemoSingleton);
await call("autoload", { path: demo, action: "remove", name: "DemoSingleton" });
await call("scene_create", { path: demo, scene_path: "res://main.tscn", root_type: "Node2D", root_name: "Main" });
await call("script_create", {
  path: demo,
  script_path: "res://player.gd",
  content: `extends Sprite2D\n\n@export var speed: float = 120.0\n\nfunc _ready() -> void:\n\tprint("player ready")\n`,
});
await call(
  "scene_apply",
  {
    path: demo,
    scene_path: "res://main.tscn",
    operations: [
      { op: "add_node", parent: ".", type: "Sprite2D", name: "Player", properties: { position: [100, 50] } },
      { op: "attach_script", node: "Player", script: "res://player.gd" },
      { op: "add_node", parent: "Player", type: "Camera2D", name: "Camera" },
      { op: "add_group", node: "Player", group: "actors" },
      { op: "set", node: "Player", property: "modulate", value: "Color(1, 0.5, 0.5, 1)" },
    ],
  },
  (r) => r?.operations?.length === 5,
);
const scene = await call("scene_read", { path: demo, scene_path: "res://main.tscn" }, (r) => r?.nodes?.length === 3);
const player = scene.nodes?.find((n) => n.name === "Player");
if (player) {
  const propNames = player.properties.map((p) => p.name);
  console.log("     player props:", propNames.join(", "));
  if (!propNames.includes("script")) failures.push({ name: "scene_read script prop", text: propNames.join(",") });
}
await call("check_script", { path: demo, script: "res://player.gd" }, (r) => r?.ok === true);
await call("resource_create", {
  path: demo,
  resource_path: "res://red.tres",
  type: "StandardMaterial3D",
  properties: { albedo_color: "Color(1, 0, 0, 1)" },
});
await call("resource_read", { path: demo, resource_path: "res://red.tres" }, (r) => r?.class === "StandardMaterial3D");
await call("run", { path: demo, scene: "res://main.tscn", headless: true, frames: 5, timeout_sec: 30 }, (r) => r?.exit_code === 0);
await call("run_script", { path: demo, code: 'print("hello from ", ProjectSettings.get_setting("application/config/name"))' }, (r) => String(r?.stdout ?? "").includes("hello from Pilot Demo"));
await call("class_info", { path: demo, class_name: "Timer" }, (r) => Array.isArray(r?.methods) && r.methods.length > 0);
if (process.env.GODOT_E2E_VISUAL !== "0") {
  await call("capture", { path: demo, scene: "res://main.tscn", frames: 6, width: 640, height: 360 }, (r) => r?.ok === true);
} else {
  console.log("SKIP capture (GODOT_E2E_VISUAL=0)");
}
await call("resource_list", { path: demo, extension: ".tscn" }, (r) => Array.isArray(r) && r.includes("res://main.tscn"));

await client.close();
rmSync(demo, { recursive: true, force: true });
console.log(failures.length ? `\nE2E FAILURES: ${failures.length}` : "\nE2E: all checks passed");
process.exit(failures.length ? 1 : 0);
