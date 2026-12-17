---
name: Godot Testing
description: Verify Godot 4.8 projects deterministically - parse checks, headless frame-bounded runs, structured diagnostics, inline GDScript harnesses, screenshots, GUT/gdUnit4 unit tests, and CI patterns. Use before claiming any Godot change works.
---

# Testing & verification (4.8)

The engine is the source of truth. A change is done only when the engine says so.

## Fast loop (every change)

1. **Parse check** - `check_script {script:"res://..."}` (uses
   `--check-only --script`). Fix all errors and warnings reported.
2. **Load check** - scenes: `scene_read`; resources: `resource_read`.
3. **Headless run** - `run {headless:true, frames:60, fixed_fps:60}`:
   boots the project, runs the main scene for 60 frames, quits.
   Read `diagnostics` (severity/message/file/line) - not just `exit_code`.
4. **Targeted harness** - `run_script` for logic that needs setup:

```gdscript
extends SceneTree

func _init() -> void:
	var scene: PackedScene = load("res://player.tscn")
	var player = scene.instantiate()
	root.add_child(player)
	assert(player.health == 100)
	player.take_damage(30)
	assert(player.health == 70)
	print("player harness ok")
	quit()
```

Note: snippets passed to `run_script` are auto-wrapped in `SceneTree._init`
and auto-quit; full scripts should `quit()` themselves.

## Visual verification

- `capture {scene:"res://...", frames:10, width:1280, height:720}` renders the
  scene and writes a screenshot; inspect the image.
- Deterministic frames matter for animations: capture at the frame of interest.

## Unit testing frameworks

- **GUT** (Godot Unit Test) or **gdUnit4** - add via AssetLib / addon folder.
  GUT: `addons/gut/gut.gd`; run headless:
  `godot --headless -s addons/gut/gut_cmdln.gd -gdir=res://test -gexit`
  (or the project's `gut` CLI scene).
- Write tests under `res://test/unit/`, `res://test/integration/`.
- Prefer pure logic tests (no scene tree) for speed; integration tests for
  signals/state machines with `add_child_autofree`.
- Fail CI on any engine `SCRIPT ERROR` even if tests pass.

## CI patterns

```yaml
# sketch
- run: godot --headless --path . --import
- run: godot --headless --path . --check-only --script res://scripts/...
- run: godot --headless --path . --quit-after 120
- run: godot --headless --path . -s addons/gut/gut_cmdln.gd -gdir=res://test -gexit
```

On GPU-less CI always pass `--headless`; screenshots/movie writing need a
display or virtual framebuffer.

## Reading diagnostics

Godot prints blocks like:

```
SCRIPT ERROR: Invalid access to property 'health' on a null instance.
   at: _ready (res://player.gd:14)
```

The MCP `run`/`run_script`/`check_script` tools parse these into
`{severity, message, file, line}`. Fix the first error, re-run; later errors are
often cascades.

## Regression discipline

- Reproduce the bug with a failing harness first.
- Fix, then keep the harness as a test.
- Verify the previously-failing path AND the neighboring paths.
- Report exactly what was and was not tested.
