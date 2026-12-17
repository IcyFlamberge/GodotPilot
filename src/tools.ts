import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { defaultProjectPath, isGodotProject } from "./config.js";
import {
  captureScene,
  checkScript,
  exportProject,
  importProject,
  runInlineScript,
  runOps,
  runProject,
} from "./godot.js";
import { getClassDoc, searchDocs, listClasses, docsAvailable } from "./docs.js";
import { editorRequest, readEditorDescriptor } from "./editor.js";

type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

function ok(data: unknown): ToolResult {
  const text =
    typeof data === "string" ? data : JSON.stringify(data, null, 2);
  return { content: [{ type: "text", text }] };
}

function fail(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

async function guarded(fn: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await fn();
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

function projectPath(path?: string): string {
  const p = path ? resolve(path) : defaultProjectPath();
  return p;
}

function requireProject(path?: string): string {
  const p = projectPath(path);
  if (!isGodotProject(p)) {
    throw new Error(
      `Not a Godot project: ${p} (project.godot not found). Pass 'path' pointing at a Godot project.`,
    );
  }
  return p;
}

/** Convert res://path or relative path into an absolute filesystem path. */
function fileInProject(project: string, p: string): string {
  if (p.startsWith("res://")) return join(project, p.slice("res://".length));
  if (p.startsWith("user://")) return join(project, ".godot", "app_userdata", p.slice("user://".length));
  return resolve(project, p);
}

export function registerTools(server: McpServer): void {
  // ---------------------------------------------------------------------
  // Project & runtime
  // ---------------------------------------------------------------------

  server.registerTool(
    "project_create",
    {
      title: "Create Godot project",
      description:
        "Create a new Godot 4.8 project at 'path' (project.godot + directory). Optionally set the main scene and renderer.",
      inputSchema: {
        path: z.string().describe("Directory for the new project"),
        name: z.string().optional().describe("Project name (defaults to the directory name)"),
        main_scene: z.string().optional().describe("res:// path of the main scene"),
        renderer: z
          .enum(["forward_plus", "mobile", "gl_compatibility"])
          .optional()
          .describe("Rendering method (default: engine default forward_plus)"),
      },
    },
    async ({ path, name, main_scene, renderer }) =>
      guarded(async () => {
        const dir = resolve(path);
        mkdirSync(dir, { recursive: true });
        if (isGodotProject(dir)) throw new Error(`Project already exists: ${dir}`);
        const projectName = name ?? dir.split(/[\\/]/).filter(Boolean).pop() ?? "Game";
        const lines = [
          "config_version=5",
          "",
          "[application]",
          "",
          `config/name="${projectName.replace(/"/g, '\\"')}"`,
        ];
        if (main_scene) lines.push(`run/main_scene="${main_scene}"`);
        lines.push('config/features=PackedStringArray("4.8")');
        if (renderer) {
          lines.push("", "[rendering]", "");
          lines.push(`renderer/rendering_method="${renderer}"`);
          if (renderer === "mobile") lines.push('renderer/rendering_method.mobile="mobile"');
          if (renderer === "gl_compatibility") lines.push('renderer/rendering_method.web="gl_compatibility"');
        }
        lines.push("");
        writeFileSync(join(dir, "project.godot"), lines.join("\n"), "utf8");
        return ok({ created: dir, project_file: join(dir, "project.godot") });
      }),
  );

  server.registerTool(
    "project_info",
    {
      title: "Project info",
      description:
        "Summarize a Godot project: engine version, project name, main scene, autoloads, and file counts. Runs the real engine once.",
      inputSchema: { path: z.string().optional().describe("Project directory (defaults to cwd)") },
    },
    async ({ path }) =>
      guarded(async () => {
        const project = requireProject(path);
        const ping = await runOps(project, "ping");
        const autoloads = await runOps(project, "autoload_list");
        const files = await runOps(project, "resource_list", { dir: "res://", recursive: true });
        const all = (files.result as string[]) ?? [];
        const configText = readFileSync(join(project, "project.godot"), "utf8");
        const nameMatch = configText.match(/^config\/name="(.*)"$/m);
        const mainMatch = configText.match(/^run\/main_scene="(.*)"$/m);
        return ok({
          path: project,
          engine: (ping.result as any)?.version,
          project_name: nameMatch?.[1] ?? "",
          main_scene: mainMatch?.[1] ?? "",
          autoloads: autoloads.result ?? {},
          counts: {
            scenes: all.filter((f) => f.endsWith(".tscn")).length,
            scripts: all.filter((f) => f.endsWith(".gd")).length,
            resources: all.filter((f) => f.endsWith(".tres") || f.endsWith(".res")).length,
            total: all.length,
          },
        });
      }),
  );

  server.registerTool(
    "project_settings",
    {
      title: "Project settings",
      description:
        "Read or write project.godot settings through the engine. Without 'value' it reads (one setting when 'setting' is given, otherwise all). With 'value' it writes section/key and saves project.godot.",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        setting: z.string().optional().describe("Full setting name, e.g. application/config/name"),
        section: z.string().optional().describe("Section filter for reads, e.g. display"),
        key: z.string().optional().describe("Key (with section) for reads"),
        value: z.unknown().optional().describe("New value; enables the write path"),
      },
    },
    async ({ path, setting, section, key, value }) =>
      guarded(async () => {
        const project = requireProject(path);
        if (value !== undefined) {
          if (!setting) throw new Error("'setting' is required when writing a value");
          const res = await runOps(project, "project_settings_set", { setting, value });
          if (!res.ok) throw new Error(res.error ?? "set failed");
          return ok(res.result);
        }
        const res = await runOps(project, "project_settings_get", { section: section ?? "", key: key ?? "" });
        if (!res.ok) throw new Error(res.error ?? "read failed");
        return ok(res.result);
      }),
  );

  server.registerTool(
    "autoload",
    {
      title: "Autoloads",
      description: "List, add, or remove Godot autoload singletons.",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        action: z.enum(["list", "set", "remove"]).default("list"),
        name: z.string().optional().describe("Autoload name (set/remove)"),
        autoload_path: z.string().optional().describe("res:// path of the script or scene (set)"),
      },
    },
    async ({ path, action, name, autoload_path }) =>
      guarded(async () => {
        const project = requireProject(path);
        if (action === "list") {
          const res = await runOps(project, "autoload_list");
          return ok(res.result ?? {});
        }
        if (!name) throw new Error("'name' is required");
        if (action === "remove") {
          const res = await runOps(project, "autoload_remove", { name });
          if (!res.ok) throw new Error(res.error ?? "remove failed");
          return ok(res.result);
        }
        if (!autoload_path) throw new Error("'autoload_path' is required for set");
        const res = await runOps(project, "autoload_set", { name, path: autoload_path });
        if (!res.ok) throw new Error(res.error ?? "set failed");
        return ok(res.result);
      }),
  );

  server.registerTool(
    "run",
    {
      title: "Run project or scene",
      description:
        "Run a Godot project or scene and capture output. Use headless=true with frames for fast, deterministic checks (errors are parsed into diagnostics with file/line). Omit frames for a normal run bounded by timeout_sec.",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        scene: z.string().optional().describe("Scene to run, e.g. res://main.tscn"),
        headless: z.boolean().default(false),
        frames: z.number().int().positive().optional().describe("Quit after N frames (--quit-after)"),
        fixed_fps: z.number().int().positive().optional(),
        timeout_sec: z.number().positive().optional(),
        args: z.array(z.string()).optional().describe("User args after --"),
      },
    },
    async ({ path, scene, headless, frames, fixed_fps, timeout_sec, args }) =>
      guarded(async () => {
        const project = requireProject(path);
        const res = await runProject(project, {
          scene,
          headless,
          frames,
          fixedFps: fixed_fps,
          args,
          timeoutMs: (timeout_sec ?? 60) * 1000,
        });
        return ok({
          exit_code: res.code,
          signal: res.signal,
          timed_out: res.timedOut,
          duration_ms: res.durationMs,
          diagnostics: res.diagnostics,
          stdout: res.stdout.trim().slice(-8000),
          stderr: res.stderr.trim().slice(-8000),
        });
      }),
  );

  server.registerTool(
    "check_script",
    {
      title: "Check GDScript",
      description:
        "Parse-check a GDScript file with the engine (--check-only) and return structured errors/warnings with line numbers. Fast; no scene needed.",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        script: z.string().describe("Script path: res://..., relative, or absolute"),
      },
    },
    async ({ path, script }) =>
      guarded(async () => {
        const project = requireProject(path);
        const scriptPath = script.startsWith("res://") || /^[A-Za-z]:/.test(script)
          ? script
          : fileInProject(project, script);
        const res = await checkScript(project, scriptPath);
        return ok({ ok: res.ok, diagnostics: res.diagnostics, output: res.output.slice(-6000) });
      }),
  );

  server.registerTool(
    "import_project",
    {
      title: "Import assets",
      description: "Run the Godot import step (--import): imports assets and refreshes .godot cache. Needed after adding raw assets outside the editor.",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        timeout_sec: z.number().positive().optional(),
      },
    },
    async ({ path, timeout_sec }) =>
      guarded(async () => {
        const project = requireProject(path);
        const res = await importProject(project, (timeout_sec ?? 600) * 1000);
        return ok({
          exit_code: res.code,
          timed_out: res.timedOut,
          duration_ms: res.durationMs,
          output: (res.stdout + res.stderr).trim().slice(-8000),
        });
      }),
  );

  server.registerTool(
    "export_project",
    {
      title: "Export project",
      description:
        "Export with a preset from export_presets.cfg (headless). Ensure export templates are installed for the target platform.",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        preset: z.string().describe("Preset name from export_presets.cfg"),
        output: z.string().describe("Output path (relative to the project or absolute)"),
        debug: z.boolean().default(false),
        pack_only: z.boolean().default(false).describe("Export only a .pck/.zip"),
        timeout_sec: z.number().positive().optional(),
      },
    },
    async ({ path, preset, output, debug, pack_only, timeout_sec }) =>
      guarded(async () => {
        const project = requireProject(path);
        const out = output.startsWith("res://") ? fileInProject(project, output) : resolve(project, output);
        mkdirSync(dirname(out), { recursive: true });
        const res = await exportProject(project, {
          preset,
          output: out,
          debug,
          packOnly: pack_only,
          timeoutMs: (timeout_sec ?? 600) * 1000,
        });
        return ok({
          exit_code: res.code,
          timed_out: res.timedOut,
          output_path: out,
          output: (res.stdout + res.stderr).trim().slice(-8000),
        });
      }),
  );

  server.registerTool(
    "run_script",
    {
      title: "Run inline GDScript",
      description:
        "Run GDScript inside the project context. Provide either a full script (starting with 'extends', must extend SceneTree/MainLoop) or a plain snippet, which is wrapped in a SceneTree _init and auto-quits. Returns stdout/stderr and parsed diagnostics. Use for batch edits, queries, and one-off automation.",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        code: z.string().describe("Full script or snippet"),
        args: z.array(z.string()).optional().describe("User args (OS.get_cmdline_user_args())"),
        timeout_sec: z.number().positive().optional(),
      },
    },
    async ({ path, code, args, timeout_sec }) =>
      guarded(async () => {
        const project = requireProject(path);
        const isFullScript = /^\s*(@tool\s*\n\s*)?extends\s/m.test(code);
        const source = isFullScript
          ? code
          : `extends SceneTree\n\nfunc _init() -> void:\n${code
              .split("\n")
              .map((l) => (l.trim() ? "\t" + l : l))
              .join("\n")}\n\tquit()\n`;
        const res = await runInlineScript(project, source, args ?? [], (timeout_sec ?? 120) * 1000);
        return ok({
          exit_code: res.code,
          timed_out: res.timedOut,
          diagnostics: res.diagnostics,
          stdout: res.stdout.trim().slice(-8000),
          stderr: res.stderr.trim().slice(-8000),
        });
      }),
  );

  server.registerTool(
    "capture",
    {
      title: "Capture screenshot",
      description:
        "Run a scene with rendering, wait N frames, save the viewport as PNG, and quit. Requires a display/GPU (not headless). Returns the PNG path.",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        scene: z.string().optional().describe("Scene to capture (default: main scene)"),
        frames: z.number().int().positive().optional().describe("Frames to wait (default 10)"),
        width: z.number().int().positive().optional(),
        height: z.number().int().positive().optional(),
        output: z.string().optional().describe("PNG path (default: .godot/godot_pilot/captures/)"),
      },
    },
    async ({ path, scene, frames, width, height, output }) =>
      guarded(async () => {
        const project = requireProject(path);
        const out = output
          ? fileInProject(project, output)
          : join(project, ".godot", "godot_pilot", "captures", `capture-${Date.now()}.png`);
        mkdirSync(dirname(out), { recursive: true });
        const res = await captureScene(project, out, { scene, frames, width, height });
        return ok({
          ok: res.ok,
          image: out,
          diagnostics: res.diagnostics,
          output: res.output.slice(-4000),
        });
      }),
  );

  // ---------------------------------------------------------------------
  // Scenes, scripts, resources
  // ---------------------------------------------------------------------

  server.registerTool(
    "scene_create",
    {
      title: "Create scene",
      description: "Create a .tscn scene with a root node of the given type (through the engine, format-correct for 4.8).",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        scene_path: z.string().describe("res:// path for the scene, e.g. res://scenes/main.tscn"),
        root_type: z.string().default("Node2D"),
        root_name: z.string().optional(),
        properties: z.record(z.string(), z.unknown()).optional().describe("Root node properties"),
      },
    },
    async ({ path, scene_path, root_type, root_name, properties }) =>
      guarded(async () => {
        const project = requireProject(path);
        const res = await runOps(project, "scene_create", {
          path: scene_path,
          root_type,
          root_name: root_name ?? root_type,
          properties: properties ?? {},
        });
        if (!res.ok) throw new Error(res.error ?? "scene_create failed");
        return ok(res.result);
      }),
  );

  server.registerTool(
    "scene_read",
    {
      title: "Read scene",
      description:
        "Read a .tscn scene as structured JSON: node tree, stored properties (with literal values), groups, script attachments, instanced scenes, and signal connections.",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        scene_path: z.string().describe("res:// path of the scene"),
      },
    },
    async ({ path, scene_path }) =>
      guarded(async () => {
        const project = requireProject(path);
        const res = await runOps(project, "scene_read", { path: scene_path });
        if (!res.ok) throw new Error(res.error ?? "scene_read failed");
        return ok(res.result);
      }),
  );

  server.registerTool(
    "scene_apply",
    {
      title: "Edit scene",
      description:
        "Apply an ordered list of operations to a .tscn transactionally (one load, all-or-nothing, one save). Ops: add_node, instance_scene, remove_node, rename_node, move_node, set, attach_script, detach_script, connect_signal, disconnect_signal, add_group, remove_group, set_meta, remove_meta. 'node' paths are relative to the scene root ('.' = root). Property values accept JSON (numbers/strings/arrays) or Godot literals like \"Vector2(10, 20)\" / {\"literal\": \"Color(1, 0, 0, 1)\"} / {\"resource\": \"res://icon.svg\"}.",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        scene_path: z.string().describe("res:// path of the scene"),
        operations: z.array(z.record(z.string(), z.unknown())).describe("Ordered operation objects; each has an 'op' field"),
      },
    },
    async ({ path, scene_path, operations }) =>
      guarded(async () => {
        const project = requireProject(path);
        const res = await runOps(project, "scene_apply", { path: scene_path, operations });
        if (!res.ok) throw new Error(res.error ?? "scene_apply failed");
        return ok(res.result);
      }),
  );

  server.registerTool(
    "script_create",
    {
      title: "Create script",
      description:
        "Create a .gd file from content or a starter template (extends base class). Attach it to a node afterwards with scene_apply {op:'attach_script'}.",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        script_path: z.string().describe("res:// path, e.g. res://scripts/player.gd"),
        content: z.string().optional().describe("Full script content; overrides template"),
        extends: z.string().optional().describe("Base class for the template (default Node)"),
        class_name: z.string().optional().describe("class_name for the template"),
      },
    },
    async ({ path, script_path, content, extends: base, class_name }) =>
      guarded(async () => {
        const project = requireProject(path);
        const file = fileInProject(project, script_path);
        mkdirSync(dirname(file), { recursive: true });
        if (existsSync(file) && !content) throw new Error(`Script already exists: ${script_path}`);
        const body =
          content ??
          [
            `extends ${base ?? "Node"}`,
            class_name ? `class_name ${class_name}` : null,
            "",
            "",
            "func _ready() -> void:",
            "\tpass",
            "",
          ]
            .filter((l) => l !== null)
            .join("\n");
        writeFileSync(file, body, "utf8");
        const check = await checkScript(project, file);
        return ok({ created: script_path, ok: check.ok, diagnostics: check.diagnostics });
      }),
  );

  server.registerTool(
    "resource_read",
    {
      title: "Read resource",
      description: "Read a .tres/.res resource through the engine: class, script, and stored properties with literal values.",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        resource_path: z.string().describe("res:// path of the resource"),
      },
    },
    async ({ path, resource_path }) =>
      guarded(async () => {
        const project = requireProject(path);
        const res = await runOps(project, "resource_read", { path: resource_path });
        if (!res.ok) throw new Error(res.error ?? "resource_read failed");
        return ok(res.result);
      }),
  );

  server.registerTool(
    "resource_create",
    {
      title: "Create resource",
      description: "Create a .tres resource of any class (e.g. StandardMaterial3D) with properties, through the engine.",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        resource_path: z.string().describe("res:// path of the new resource"),
        type: z.string().describe("Resource class, e.g. StandardMaterial3D"),
        properties: z.record(z.string(), z.unknown()).optional(),
      },
    },
    async ({ path, resource_path, type, properties }) =>
      guarded(async () => {
        const project = requireProject(path);
        const res = await runOps(project, "resource_create", {
          path: resource_path,
          type,
          properties: properties ?? {},
        });
        if (!res.ok) throw new Error(res.error ?? "resource_create failed");
        return ok(res.result);
      }),
  );

  server.registerTool(
    "resource_list",
    {
      title: "List project files",
      description: "List files in the project (res:// paths), optionally filtered by extension, via the engine filesystem.",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        dir: z.string().default("res://"),
        recursive: z.boolean().default(true),
        extension: z.string().optional().describe("Filter, e.g. .tscn or .gd"),
      },
    },
    async ({ path, dir, recursive, extension }) =>
      guarded(async () => {
        const project = requireProject(path);
        const res = await runOps(project, "resource_list", { dir, recursive });
        const files = (res.result as string[]) ?? [];
        return ok(extension ? files.filter((f) => f.endsWith(extension)) : files);
      }),
  );

  // ---------------------------------------------------------------------
  // Introspection & documentation
  // ---------------------------------------------------------------------

  server.registerTool(
    "class_info",
    {
      title: "ClassDB info",
      description:
        "Exact API of any Godot class from the running engine: methods (args, defaults, return types), properties, signals, enums, constants, inheritance. Falls back to the offline 4.8 docs when no project is available. Omit 'class_name' to list all classes.",
      inputSchema: {
        path: z.string().optional().describe("Project directory (for live ClassDB)"),
        class_name: z.string().optional().describe("Class to inspect, e.g. CharacterBody2D"),
      },
    },
    async ({ path, class_name }) =>
      guarded(async () => {
        const project = projectPath(path);
        if (isGodotProject(project)) {
          const res = await runOps(project, "classdb_dump", { class: class_name ?? "" });
          if (!res.ok) throw new Error(res.error ?? "classdb_dump failed");
          return ok(res.result);
        }
        if (!class_name) return ok(listClasses(undefined, 1200));
        const doc = getClassDoc(class_name);
        if (!doc) throw new Error(`Unknown class: ${class_name}`);
        return ok(doc);
      }),
  );

  server.registerTool(
    "docs_search",
    {
      title: "Search Godot docs",
      description:
        "Search the offline Godot 4.8 class reference (1100+ classes): matches class names, methods, properties, signals, constants, and descriptions. Use it to find the right class or API before writing code.",
      inputSchema: {
        query: z.string(),
        limit: z.number().int().positive().max(50).default(10),
      },
    },
    async ({ query, limit }) =>
      guarded(async () => {
        if (!docsAvailable()) throw new Error("Offline docs are missing; regenerate with godot --doctool docs/godot-api");
        return ok(searchDocs(query, limit));
      }),
  );

  server.registerTool(
    "docs_class",
    {
      title: "Godot class reference",
      description:
        "Full offline Godot 4.8 reference for one class: description, methods with signatures, properties, signals, constants, annotations.",
      inputSchema: { class_name: z.string().describe("Exact class name, e.g. CharacterBody2D") },
    },
    async ({ class_name }) =>
      guarded(async () => {
        const doc = getClassDoc(class_name);
        if (!doc) throw new Error(`Class not found in offline docs: ${class_name}. Try docs_search.`);
        return ok(doc);
      }),
  );

  // ---------------------------------------------------------------------
  // Live editor bridge
  // ---------------------------------------------------------------------

  server.registerTool(
    "editor_status",
    {
      title: "Editor status",
      description:
        "Live state of the open Godot editor (requires the GodotPilot Bridge addon enabled): edited scene, open scenes, play state, selection availability, port.",
      inputSchema: { path: z.string().optional().describe("Project directory") },
    },
    async ({ path }) =>
      guarded(async () => {
        const project = requireProject(path);
        const desc = readEditorDescriptor(project);
        if (!desc) throw new Error("Editor bridge is not running. Open the project in the Godot editor and enable the 'GodotPilot Bridge' plugin.");
        return ok(await editorRequest(project, "status"));
      }),
  );

  server.registerTool(
    "editor_scene",
    {
      title: "Live editor scene",
      description:
        "Read the scene currently open in the Godot editor (live in-memory tree with scripts, groups, owners), including unsaved changes.",
      inputSchema: { path: z.string().optional().describe("Project directory") },
    },
    async ({ path }) =>
      guarded(async () => {
        const project = requireProject(path);
        return ok(await editorRequest(project, "scene_read"));
      }),
  );

  server.registerTool(
    "editor_node",
    {
      title: "Live node properties",
      description:
        "Read one node's non-default properties from the scene open in the editor. node_path is relative to the edited scene root ('.' = root).",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        node_path: z.string().default("."),
      },
    },
    async ({ path, node_path }) =>
      guarded(async () => {
        const project = requireProject(path);
        return ok(await editorRequest(project, "node_get", { path: node_path }));
      }),
  );

  server.registerTool(
    "editor_selection",
    {
      title: "Editor selection",
      description: "Nodes currently selected in the Godot editor (path, type, name).",
      inputSchema: { path: z.string().optional().describe("Project directory") },
    },
    async ({ path }) =>
      guarded(async () => {
        const project = requireProject(path);
        return ok(await editorRequest(project, "selection"));
      }),
  );

  server.registerTool(
    "editor_open_scene",
    {
      title: "Open scene in editor",
      description: "Open a scene in the running Godot editor, or reload it from disk after external edits.",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        scene_path: z.string().describe("res:// path of the scene"),
        reload: z.boolean().default(false).describe("Reload from disk instead of opening"),
      },
    },
    async ({ path, scene_path, reload }) =>
      guarded(async () => {
        const project = requireProject(path);
        return ok(await editorRequest(project, reload ? "reload_scene" : "open_scene", { path: scene_path }));
      }),
  );

  server.registerTool(
    "editor_control",
    {
      title: "Control editor",
      description: "Control the running editor: play the current or main scene, stop, save all scenes, rescan the filesystem.",
      inputSchema: {
        path: z.string().optional().describe("Project directory"),
        action: z.enum(["play", "stop", "save", "scan"]),
        mode: z.enum(["current", "main"]).default("current").describe("Play mode"),
      },
    },
    async ({ path, action, mode }) =>
      guarded(async () => {
        const project = requireProject(path);
        const cmd = action === "play" ? "play" : action === "stop" ? "stop" : action === "save" ? "save" : "filesystem_scan";
        return ok(await editorRequest(project, cmd, { mode }));
      }),
  );
}
