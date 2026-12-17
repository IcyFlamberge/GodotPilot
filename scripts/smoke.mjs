#!/usr/bin/env node
// End-to-end smoke test: launches the built MCP server over stdio with the
// official SDK client and exercises a few tools against the demo project.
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
const client = new Client({ name: "smoke", version: "0.1.0" });
await client.connect(transport);

const tools = await client.listTools();
console.log("tools:", tools.tools.length, tools.tools.map((t) => t.name).join(", "));

async function call(name, args) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "";
  console.log(`\n=== ${name} ${res.isError ? "(ERROR)" : ""}`);
  console.log(text.slice(0, 1200));
  return { name, isError: !!res.isError, text };
}

const results = [];
results.push(await call("project_info", { path: demo }));
results.push(await call("docs_search", { query: "move_and_slide", limit: 3 }));
results.push(await call("docs_class", { class_name: "CharacterBody2D" }));
results.push(await call("class_info", { path: demo, class_name: "Camera2D" }));
results.push(await call("check_script", { path: demo, script: "res://missing.gd" }));

await client.close();

const failed = results.filter((r) => r.isError);
if (failed.length) {
  console.error(`\nsmoke: ${failed.length}/${results.length} calls failed`);
  process.exit(1);
}
console.log("\nsmoke: all calls succeeded");
