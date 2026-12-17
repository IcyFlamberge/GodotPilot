---
name: Godot Editor Bridge
description: Drive a live Godot 4.8 editor through the GodotPilot Bridge addon - read the open scene, inspect nodes, open/reload scenes, play/stop, save, rescan. Use when the user has the editor open or asks to control it.
---

# Live editor bridge

The addon `addons/godot_pilot` (EditorPlugin) starts a token-protected TCP server
on 127.0.0.1 and writes `.godot/godot_pilot/editor.json`. The MCP `editor_*` tools
talk to it.

## Setup in a project

1. Copy `addons/godot_pilot` into the project (from this SDK's `godot/addons/`).
2. Project Settings → Plugins → enable **GodotPilot Bridge**
   (or add `res://addons/godot_pilot/plugin.cfg` to `[editor_plugins] enabled`).
3. The editor must be running; the MCP server can run anywhere.

## Tools

| Tool | Use |
| --- | --- |
| `editor_status` | is the bridge up, edited scene, open scenes, play state |
| `editor_scene` | live in-memory scene tree (includes unsaved edits) |
| `editor_node` | non-default properties of one node (path relative to root) |
| `editor_open`/`editor_open_scene` | open a scene, or reload it after external edits |
| `editor_selection` | current selection paths/types |
| `editor_control` | `play` (current/main), `stop`, `save`, `scan` |

## Workflow rules

- Disk state and editor state diverge. After writing files with the MCP tools,
  call `editor_open_scene {reload:true}` (or `editor_control {action:"scan"}`)
  before reading the live scene again.
- Prefer disk tools (`scene_read`, `scene_apply`) for authored changes; use the
  editor bridge for inspection, play-testing, and syncing the editor.
- `editor_scene` is read-only: it reports structure, scripts, groups, owners.
  Use `editor_node` for property values.
- If `editor_status` fails: the editor is closed, the plugin is disabled, or a
  different project is open. Ask the user to open the project.
- Play mode: `editor_control {action:"play", mode:"current"}` starts the
  current scene; `stop` ends it. Console output from the played game appears in
  the editor, not in the MCP response.
- Never leave the editor playing or unsaved at the end of a task; save and stop.

## Diagnostics
- `editor_status` returns port/pid/version - useful when several editors are
  open (each project has its own `.godot/godot_pilot/editor.json`).
- A stale descriptor (editor crashed) means connection refused: delete
  `.godot/godot_pilot/editor.json` or restart the editor.
