import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import os from "node:os";

const here = dirname(fileURLToPath(import.meta.url));

/** Repository root (dist/config.js -> package root). */
export const PACKAGE_ROOT = resolve(here, "..");
export const OPS_SCRIPT = join(PACKAGE_ROOT, "godot", "pilot_ops.gd");
export const DOCS_DIR = join(PACKAGE_ROOT, "docs", "godot-api");

const GODOT_EXE_NAMES = [
  "godot.windows.opt.tools.64.exe",
  "godot.windows.editor.x86_64.exe",
  "godot.exe",
  "Godot.exe",
  "godot",
  "Godot",
];

function exeInDir(dir: string): string | null {
  try {
    const entries = readdirSync(dir);
    for (const name of GODOT_EXE_NAMES) {
      if (entries.includes(name)) return join(dir, name);
    }
    // Steam builds version the binary name (godot.windows.opt.tools.64.exe).
    const candidate = entries.find(
      (e) => /^godot.*\.exe$/i.test(e) || e === "godot" || e === "Godot",
    );
    return candidate ? join(dir, candidate) : null;
  } catch {
    return null;
  }
}

function candidates(): string[] {
  const out: string[] = [];
  const fromEnv = process.env.GODOT_PATH;
  if (fromEnv) out.push(fromEnv);
  if (process.platform === "win32") {
    out.push(
      "D:\\SteamGames\\steamapps\\common\\Godot Engine",
      "C:\\Program Files\\Godot\\Godot.exe",
      "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Godot Engine",
      join(process.env.LOCALAPPDATA ?? "", "Godot"),
    );
  } else if (process.platform === "darwin") {
    out.push("/Applications/Godot.app/Contents/MacOS/Godot");
  } else {
    out.push("/usr/local/bin/godot", "/usr/bin/godot", join(os.homedir(), ".local/bin/godot"));
  }
  return out.filter(Boolean);
}

let cachedGodotPath: string | null = null;

/** Resolve the Godot editor executable. GODOT_PATH wins; then common installs. */
export function godotPath(): string {
  if (cachedGodotPath && existsSync(cachedGodotPath)) return cachedGodotPath;
  for (const c of candidates()) {
    if (!existsSync(c)) continue;
    const st = statSync(c);
    if (st.isDirectory()) {
      const exe = exeInDir(c);
      if (exe) {
        cachedGodotPath = exe;
        return exe;
      }
    } else {
      cachedGodotPath = c;
      return c;
    }
  }
  throw new Error(
    "Godot executable not found. Set GODOT_PATH to the Godot 4.8 editor binary (e.g. D:\\SteamGames\\steamapps\\common\\Godot Engine\\godot.windows.opt.tools.64.exe).",
  );
}

/** Default project: GODOT_PROJECT env, else the current working directory when it is a Godot project. */
export function defaultProjectPath(): string {
  if (process.env.GODOT_PROJECT) return resolve(process.env.GODOT_PROJECT);
  const cwd = process.cwd();
  if (existsSync(join(cwd, "project.godot"))) return cwd;
  return cwd;
}

export function isGodotProject(path: string): boolean {
  return existsSync(join(path, "project.godot"));
}
