---
name: Godot Gameplay
description: Architect Godot 4.8 gameplay systems - CharacterBody movement, input, state machines, signals, autoloads, save data, object pooling, and physics layer discipline. Use for player/enemy/level/game-loop code.
---

# Gameplay architecture (4.8)

## Movement

- `CharacterBody2D/3D` for player/enemies: set `velocity`, call
  `move_and_slide()` in `_physics_process`. `is_on_floor()`, `is_on_wall()`,
  `get_wall_normal()`, `floor_snap_length`.
- `RigidBody2D/3D` for physics-driven objects; use `_integrate_forces(state)`
  for custom forces, never set `position` directly every frame.
- `Area2D/3D` for triggers/hitboxes; collision layers/masks instead of distance
  checks.
- `move_and_collide()` when you need the collision result (KinematicCollision2D).
- Get gravity from `ProjectSettings.get_setting("physics/2d/default_gravity")`
  or define your own constant; do not hardcode 9.8 in 2D.

```gdscript
func _physics_process(delta: float) -> void:
	if not is_on_floor():
		velocity += get_gravity() * delta   # 4.3+: get_gravity() on bodies
	var dir := Input.get_axis(&"move_left", &"move_right")
	velocity.x = dir * speed
	move_and_slide()
```

## Input

- Declare actions in Project Settings → Input Map; reference with `&"action"`.
- `Input.get_axis(neg, pos)`, `is_action_just_pressed`, `is_action_pressed`,
  `Input.get_vector(left, right, up, down)` for normalized 8-way input.
- Buffer jumps with a small timer; coyote-time with `is_on_floor()` history.
- `_unhandled_input()` for gameplay, `_input()` only for global cases, UI uses
  `Control._gui_input` / focus.

## Signals and communication

- **Downward calls, upward signals.** Parent calls child methods; child emits
  signals.
- Connect in `_ready` (or from the editor, persisted in `.tscn`):
  `button.pressed.connect(_on_pressed)`; `connect(..., CONNECT_PERSIST)` for scenes.
- Use an event bus autoload only for truly cross-cutting events; otherwise pass
  signals up.

## State machines

```gdscript
class_name State extends Node
signal transitioned(next: StringName)
func enter() -> void: pass
func exit() -> void: pass
func update(delta: float) -> void: pass
func physics_update(delta: float) -> void: pass
```

```gdscript
@export var initial_state: State
var current: State
var states: Dictionary[StringName, State] = {}

func _ready() -> void:
	for child in get_children():
		if child is State:
			states[child.name] = child
			child.transitioned.connect(_on_transition)
	current = initial_state
	current.enter()

func _on_transition(next: StringName) -> void:
	current.exit()
	current = states[next]
	current.enter()
```

Keep states stateless-ish; the owner actor holds shared data.

## Autoloads that earn their place

- `AudioManager`, `SaveManager`, `SceneRouter`, `EventBus` (small!).
- Never a god-object `GameManager` holding player/enemy/UI references.
- Autoloads are global singletons: they persist across scene changes and are
  hard to test. Access them sparingly, and via typed `get_node` guards.

## Save/load

- Data as `Resource` subclasses saved with `ResourceSaver.save()` to
  `user://save.tres` (or JSON for hand-editable saves).
- Version your save format (`save_version: int`) and migrate.
- Save only data (ids, stats), never node references.
- `FileAccess.open("user://...", FileAccess.WRITE)` + `JSON.stringify` for
  portable saves; handle corrupt files with a fallback.

## Physics layers

Name layers in Project Settings → Layer Names. Keep a table in the README:

| Layer | Use |
| --- | --- |
| 1 | world |
| 2 | player |
| 3 | enemies |
| 4 | pickups |
| 5 | player hitbox |

Set `collision_layer` (what I am) and `collision_mask` (what I detect).

## Performance rules

- Pool bullets/particles instead of instantiate/free per shot.
- `queue_free()` deferred, not `free()`.
- Avoid per-frame allocations: cache vectors, reuse arrays.
- Use `Timer` / `SceneTreeTimer` instead of accumulating delta.
- Profile with the editor profiler or `--print-fps`; measure before optimizing.
- Use `VisibleOnScreenNotifier2D` to disable off-screen AI/animation.

## Verification loop

1. `check_script` all touched scripts.
2. `run {headless:true, frames:120, fixed_fps:60}` - deterministic-ish.
3. For input-driven paths, write a `run_script` harness that calls the logic
   directly (or use input simulation via `Input.parse_input_event`).
4. Capture a screenshot (`capture`) for visual changes.
