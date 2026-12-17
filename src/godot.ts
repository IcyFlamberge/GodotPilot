import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { OPS_SCRIPT, godotPath, isGodotProject } from "./config.js";

export interface GodotResult {
  code: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

export interface RunGodotOptions {
  cwd?: string;
  timeoutMs?: number;
  env?: Record<string, string>;
}

const MAX_OUTPUT = 4 * 1024 * 1024;

export function runGodot(args: string[], opts: RunGodotOptions = {}): Promise<GodotResult> {
  const exe = godotPath();
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const started = Date.now();
  return new Promise((resolvePromise) => {
    const child = spawn(exe, args, {
      cwd: opts.cwd,
      windowsHide: true,
      env: { ...process.env, ...(opts.env ?? {}) },
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
      // On Windows child.kill() maps to TerminateProcess for the direct child.
      setTimeout(() => child.kill("SIGKILL"), 2000).unref();
    }, timeoutMs);

    const append = (target: "out" | "err", chunk: Buffer) => {
      const text = chunk.toString("utf8");
      if (target === "out") {
        if (stdout.length < MAX_OUTPUT) stdout += text;
      } else if (stderr.length < MAX_OUTPUT) stderr += text;
    };

    child.stdout?.on("data", (c: Buffer) => append("out", c));
    child.stderr?.on("data", (c: Buffer) => append("err", c));

    const finish = (code: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise({
        code,
        signal,
        stdout,
        stderr,
        timedOut,
        durationMs: Date.now() - started,
      });
    };

    child.on("error", (err) => {
      stderr += `\n[spawn error] ${err.message}`;
      finish(null, null);
    });
    child.on("close", (code, signal) => finish(code, signal));
  });
}

export interface Diagnostic {
  severity: "error" | "warning" | "info";
  message: string;
  file?: string;
  line?: number;
  raw: string;
}

/**
 * Parse Godot's console output into structured diagnostics.
 * Handles "SCRIPT ERROR: ... at: ... (res://file.gd:12)" blocks and
 * "res://file.gd:12 - Parse Error: ..." one-liners.
 */
export function parseDiagnostics(output: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  const seen = new Set<string>();
  const lines = output.split(/\r?\n/);
  const push = (d: Diagnostic) => {
    const key = `${d.severity}|${d.message}|${d.file ?? ""}|${d.line ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(d);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const inline = line.match(
      /^(?:SCRIPT ERROR|ERROR|USER ERROR|WARNING):\s*(.*?)\s+at:\s+.*?\((.+?):(\d+)\)\s*$/,
    );
    if (inline) {
      push({
        severity: line.startsWith("WARNING") ? "warning" : "error",
        message: inline[1],
        file: inline[2],
        line: Number(inline[3]),
        raw: line,
      });
      continue;
    }
    const head = line.match(/^(SCRIPT ERROR|ERROR|USER ERROR|WARNING):\s*(.*)$/);
    if (!head) continue;
    const severity: Diagnostic["severity"] =
      head[1] === "WARNING" ? "warning" : "error";
    let message = head[2];
    let file: string | undefined;
    let lineNo: number | undefined;
    const at = lines[i + 1]?.match(/^\s+at:\s+.*?\((.*?):(\d+)\)\s*$/);
    if (at) {
      file = at[1];
      lineNo = Number(at[2]);
      i++;
    } else {
      const src = message.match(/^(.*?)\s+\((res:\/\/.*?):(\d+)\)$/);
      if (src) {
        message = src[1];
        file = src[2];
        lineNo = Number(src[3]);
      }
    }
    push({ severity, message, file, line: lineNo, raw: line });
  }
  return out;
}

function assertProject(projectPath: string): string {
  const project = resolve(projectPath);
  if (!isGodotProject(project)) {
    throw new Error(`Not a Godot project (project.godot missing): ${project}`);
  }
  return project;
}

export interface OpsResponse {
  ok: boolean;
  op: string;
  result?: unknown;
  error?: string;
}

/** Run one engine-side operation through pilot_ops.gd inside the real Godot. */
export async function runOps(
  projectPath: string,
  op: string,
  params: Record<string, unknown> = {},
  timeoutMs = 120_000,
): Promise<OpsResponse> {
  const project = assertProject(projectPath);
  const dir = join(project, ".godot", "godot_pilot", "requests");
  mkdirSync(dir, { recursive: true });
  const id = randomUUID();
  const requestPath = join(dir, `${id}.json`);
  const responsePath = `${requestPath}.response.json`;
  writeFileSync(requestPath, JSON.stringify({ op, params }), "utf8");
  try {
    const res = await runGodot(
      ["--headless", "--path", project, "-s", OPS_SCRIPT, "--", requestPath],
      { timeoutMs, cwd: project },
    );
    if (!existsSync(responsePath)) {
      const tail = (res.stdout + res.stderr).split(/\r?\n/).slice(-25).join("\n");
      throw new Error(
        `Engine op '${op}' produced no response${res.timedOut ? " (timed out)" : ""}. Output tail:\n${tail}`,
      );
    }
    return JSON.parse(readFileSync(responsePath, "utf8")) as OpsResponse;
  } finally {
    rmSync(requestPath, { force: true });
    rmSync(responsePath, { force: true });
  }
}

export interface RunProjectOptions {
  scene?: string;
  headless?: boolean;
  frames?: number;
  fixedFps?: number;
  args?: string[];
  timeoutMs?: number;
  renderingMethod?: "forward_plus" | "mobile" | "gl_compatibility";
}

export interface RunProjectResult extends GodotResult {
  diagnostics: Diagnostic[];
}

/** Run the project or a scene, with optional headless/frame-bounded execution. */
export async function runProject(
  projectPath: string,
  opts: RunProjectOptions = {},
): Promise<RunProjectResult> {
  const project = assertProject(projectPath);
  const args = ["--path", project];
  if (opts.headless) args.push("--headless");
  if (opts.renderingMethod) args.push("--rendering-method", opts.renderingMethod);
  if (opts.fixedFps) args.push("--fixed-fps", String(opts.fixedFps));
  if (opts.frames && opts.frames > 0) args.push("--quit-after", String(opts.frames));
  if (opts.scene) args.push(opts.scene);
  if (opts.args?.length) args.push("--", ...opts.args);
  const res = await runGodot(args, {
    cwd: project,
    timeoutMs: opts.timeoutMs ?? 60_000,
  });
  return { ...res, diagnostics: parseDiagnostics(res.stdout + "\n" + res.stderr) };
}

export interface CheckScriptResult {
  ok: boolean;
  diagnostics: Diagnostic[];
  output: string;
}

/** Parse-check a GDScript file with `--check-only --script`. */
export async function checkScript(
  projectPath: string,
  scriptPath: string,
  timeoutMs = 60_000,
): Promise<CheckScriptResult> {
  const project = assertProject(projectPath);
  const res = await runGodot(
    ["--headless", "--path", project, "--check-only", "--script", scriptPath],
    { timeoutMs, cwd: project },
  );
  const output = res.stdout + "\n" + res.stderr;
  return {
    ok: res.code === 0 && !res.timedOut,
    diagnostics: parseDiagnostics(output),
    output: output.trim(),
  };
}

/** Import project assets (also opens the editor headless once). */
export async function importProject(
  projectPath: string,
  timeoutMs = 600_000,
): Promise<GodotResult> {
  const project = assertProject(projectPath);
  return runGodot(["--headless", "--path", project, "--import"], {
    timeoutMs,
    cwd: project,
  });
}

export interface ExportOptions {
  preset: string;
  output: string;
  debug?: boolean;
  packOnly?: boolean;
  timeoutMs?: number;
}

/** Export the project with a preset from export_presets.cfg. */
export async function exportProject(
  projectPath: string,
  opts: ExportOptions,
): Promise<GodotResult> {
  const project = assertProject(projectPath);
  const mode = opts.packOnly
    ? "--export-pack"
    : opts.debug
      ? "--export-debug"
      : "--export-release";
  return runGodot(
    ["--headless", "--path", project, mode, opts.preset, opts.output],
    { timeoutMs: opts.timeoutMs ?? 600_000, cwd: project },
  );
}

export interface InlineScriptResult extends GodotResult {
  diagnostics: Diagnostic[];
}

/**
 * Run an arbitrary GDScript file (must extend SceneTree or MainLoop) inside
 * the project. The file is written into .godot/godot_pilot/scripts and removed
 * afterwards.
 */
export async function runInlineScript(
  projectPath: string,
  code: string,
  args: string[] = [],
  timeoutMs = 120_000,
  headless = true,
): Promise<InlineScriptResult> {
  const project = assertProject(projectPath);
  const dir = join(project, ".godot", "godot_pilot", "scripts");
  mkdirSync(dir, { recursive: true });
  const scriptPath = join(dir, `inline_${randomUUID()}.gd`);
  writeFileSync(scriptPath, code, "utf8");
  try {
    const cliArgs = ["--path", project, "-s", scriptPath];
    if (headless) cliArgs.splice(0, 0, "--headless");
    if (args.length) cliArgs.push("--", ...args);
    const res = await runGodot(cliArgs, { timeoutMs, cwd: project });
    return {
      ...res,
      diagnostics: parseDiagnostics(res.stdout + "\n" + res.stderr),
    };
  } finally {
    rmSync(scriptPath, { force: true });
  }
}

export interface CaptureOptions {
  scene?: string;
  frames?: number;
  width?: number;
  height?: number;
  timeoutMs?: number;
}

export interface CaptureResult {
  ok: boolean;
  imagePath: string;
  output: string;
  diagnostics: Diagnostic[];
}

/**
 * Screenshot a scene: runs the project with rendering, waits N frames, saves
 * the viewport as PNG and quits. Requires a display/GPU (not headless).
 */
export async function captureScene(
  projectPath: string,
  imagePath: string,
  opts: CaptureOptions = {},
): Promise<CaptureResult> {
  const project = assertProject(projectPath);
  const frames = opts.frames ?? 10;
  const args: string[] = [imagePath, String(frames)];
  if (opts.scene) args.push(opts.scene);
  if (opts.width) args.push(String(opts.width));
  if (opts.height) args.push(String(opts.height));
  const code = `extends SceneTree

var _frames := 0
var _target := 10
var _out := ""
var _scene_path := ""
var _want_w := 0
var _want_h := 0

func _init() -> void:
	var a := OS.get_cmdline_user_args()
	_out = a[0]
	_target = int(a[1])
	if a.size() > 2:
		_scene_path = a[2]
	if a.size() > 4:
		_want_w = int(a[3])
		_want_h = int(a[4])
	if _want_w > 0 and _want_h > 0:
		root.size = Vector2i(_want_w, _want_h)
	if not _scene_path.is_empty() and ResourceLoader.exists(_scene_path):
		var node: Node = load(_scene_path).instantiate()
		root.add_child(node)
	process_frame.connect(_on_frame)

func _on_frame() -> void:
	_frames += 1
	if _frames < _target:
		return
	var img := root.get_viewport().get_texture().get_image()
	var err := img.save_png(_out)
	if err != OK:
		printerr("capture: save_png failed: " + error_string(err))
	quit()
`;
  const res = await runInlineScript(project, code, args, opts.timeoutMs ?? 90_000, false);
  return {
    ok: existsSync(imagePath),
    imagePath,
    output: (res.stdout + res.stderr).trim(),
    diagnostics: res.diagnostics,
  };
}
