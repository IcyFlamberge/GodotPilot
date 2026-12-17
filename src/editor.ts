import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import net from "node:net";

export interface EditorDescriptor {
  port: number;
  token: string;
  pid?: number;
  project?: string;
  version?: string;
  started?: number;
}

export function readEditorDescriptor(projectPath: string): EditorDescriptor | null {
  const file = join(projectPath, ".godot", "godot_pilot", "editor.json");
  if (!existsSync(file)) return null;
  try {
    const data = JSON.parse(readFileSync(file, "utf8")) as EditorDescriptor;
    if (!data.port || !data.token) return null;
    return data;
  } catch {
    return null;
  }
}

export interface EditorResponse {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
}

/**
 * One request/response round-trip with the Godot editor bridge addon over a
 * local TCP connection. The addon only binds 127.0.0.1 and requires the token
 * published in .godot/godot_pilot/editor.json.
 */
export function editorRequest(
  projectPath: string,
  cmd: string,
  params: Record<string, unknown> = {},
  timeoutMs = 8000,
): Promise<unknown> {
  const desc = readEditorDescriptor(projectPath);
  if (!desc) {
    return Promise.reject(
      new Error(
        "Godot editor bridge is not running for this project. Open the project in the Godot editor with the 'GodotPilot Bridge' plugin enabled (addons/godot_pilot), then retry.",
      ),
    );
  }
  const id = 1;
  const payload = JSON.stringify({ token: desc.token, id, cmd, params }) + "\n";
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: "127.0.0.1", port: desc.port });
    let buffer = "";
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      fn();
    };
    const timer = setTimeout(
      () => done(() => reject(new Error(`Editor bridge timed out after ${timeoutMs}ms (cmd: ${cmd})`))),
      timeoutMs,
    );
    socket.setNoDelay(true);
    socket.on("connect", () => socket.write(payload));
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const nl = buffer.indexOf("\n");
      if (nl === -1) return;
      const line = buffer.slice(0, nl);
      let parsed: EditorResponse;
      try {
        parsed = JSON.parse(line) as EditorResponse;
      } catch {
        return;
      }
      if (parsed.id !== id) return;
      clearTimeout(timer);
      if (parsed.ok) done(() => resolve(parsed.result));
      else done(() => reject(new Error(parsed.error || "Editor bridge error")));
    });
    socket.on("error", (err) => {
      clearTimeout(timer);
      done(() => reject(new Error(`Editor bridge connection failed: ${err.message}`)));
    });
    socket.on("close", () => {
      clearTimeout(timer);
      if (!settled) done(() => reject(new Error("Editor bridge closed the connection without a response")));
    });
  });
}
