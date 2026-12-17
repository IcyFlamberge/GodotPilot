#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerTools } from "./tools.js";

const INSTRUCTIONS = `Godot 4.8 tools backed by the real engine binary and offline 4.8 docs.

Conventions:
- Project-scoped tools accept an optional 'path' (project directory). Default: GODOT_PROJECT env or the current directory.
- Scene/resource/script paths use res:// (or project-relative / absolute filesystem paths).
- scene_apply is transactional: pass an ordered operations array; nothing is saved unless every op succeeds.
- Use docs_search/docs_class to confirm 4.8 API names before writing GDScript; class_info gives exact runtime signatures from ClassDB.
- Use run {headless:true, frames:N} or check_script for fast verification; 'capture' produces a PNG screenshot.
- editor_* tools talk to the live Godot editor and need the GodotPilot Bridge addon (addons/godot_pilot) enabled in the project.`;

const server = new McpServer(
  { name: "godot-pilot", version: "0.1.0" },
  { instructions: INSTRUCTIONS },
);

registerTools(server);

const transport = new StdioServerTransport();
await server.connect(transport);

process.on("unhandledRejection", (reason) => {
  console.error("[godot-pilot] unhandled rejection:", reason);
});
