---
name: Godot GDScript
description: Write idiomatic, typed GDScript for Godot 4.8 - type system, annotations, lambdas, await, match guards, static vars, warning-as-error pitfalls, and engine-verified syntax. Use when writing or reviewing any .gd file.
---

# GDScript 4.8

GDScript is indentation-based, gradually typed, and tightly integrated with the
engine. Target 4.8 syntax only; verify class/method names with `docs_class`.

## Style (Godot official style guide)

- Tabs for indentation. Files `snake_case.gd`, classes `PascalCase` via
  `class_name`, functions/vars `snake_case`, constants `SCREAMING_SNAKE`.
- Signals are past-tense (`died`, `item_collected`); private members start `_`.
- Order in a file: `@tool`, `class_name`, `extends`, doc comment, signals,
  enums, constants, static vars, `@export` vars, `@onready` vars, plain vars,
  `_static_init`, `_init`, `_enter_tree`, `_ready`, engine callbacks, public
  methods, private methods, inner classes.
- One blank line between functions, two around classes/sections.

## Typing

```gdscript
var speed: float = 120.0
var targets: Array[Node2D] = []
var scores: Dictionary[String, int] = {}
func damage(amount: int) -> bool: ...
```

- Prefer `:=` only when the right side has a concrete type. In 4.8,
  `INFERENCE_ON_VARIANT` is often an **error**: `var x := variant_thing` fails.
  Use `var x: Variant = variant_thing` or cast with `as`.
- `as` returns `null` on mismatch for object types; numeric casts convert.
- Integer division truncates: `5 / 2 == 2`; use `5.0 / 2` for float math.
- `%` is int-only; floats use `fmod()`, true modulo `posmod()`.

## 4.8 essentials

- Annotations: `@export`, `@export_range`, `@onready`, `@tool`, `@icon`,
  `@static_unload`, `@warning_ignore`, `@warning_ignore_start/stop`.
- Exported groups: `@export_group("Movement")`, `@export_subgroup`, `@export_category`.
- Typed dictionaries (4.4+), static vars, and `match` pattern guards:
  `match value: 3 when is_ready: ...`.
- Lambdas: `items.filter(func(x): return x > 0)`; capture with `func` closures.
- `await` signals/coroutines: `await get_tree().create_timer(1.0).timeout`.
- String formatting: `"HP: %d/%d" % [hp, max_hp]`, `StringName` with `&"idle"`.
- Raw strings `r"..."` for regex/paths.

## Engine integration patterns

```gdscript
extends CharacterBody2D
class_name Player

signal died

@export var speed: float = 180.0
@export var jump_velocity: float = -420.0
@onready var sprite: Sprite2D = $Sprite2D

var _gravity: float = ProjectSettings.get_setting("physics/2d/default_gravity")

func _physics_process(delta: float) -> void:
	if not is_on_floor():
		velocity.y += _gravity * delta
	if Input.is_action_just_pressed(&"jump") and is_on_floor():
		velocity.y = jump_velocity
	var direction := Input.get_axis(&"move_left", &"move_right")
	velocity.x = direction * speed
	move_and_slide()
```

- Use `Input.get_axis` for smooth input; declare actions in Project Settings.
- `@onready` runs before `_ready`; don't touch siblings in `@onready` expressions.
- Prefer `_physics_process` for movement, `_process` for visuals.
- `queue_free()` not `free()` in gameplay. `is_instance_valid()` after awaits.
- Prefer `preload()` for known scenes; cache `load()` results.

## Common errors and fixes

| Error | Cause | Fix |
| --- | --- | --- |
| `INFERENCE_ON_VARIANT` | `:=` from Variant-returning call | explicit type or cast |
| `Cannot get return value ... returns "void"` | assigning a void call | drop the assignment |
| `Function not found in base self` | typo / wrong name | `docs_class` the base class |
| `UNSAFE_METHOD_ACCESS` | calling on untyped Variant | type the variable |
| `SHADOWED_VARIABLE` | local reuses a member name | rename |
| `RETURN_VALUE_DISCARDED` | ignoring a meaningful return | assign `_` or handle |

## Verification

`check_script` is authoritative:

1. Write the script with `script_create` (auto-checks) or your file tool.
2. `check_script {script}` → fix every error (line/col included).
3. Exercise it: `run {headless:true, frames:10}` or `run_script`.
4. Read diagnostics in the tool response, not just exit code.

## Senior habits

- Keep functions small and pure where possible; inject dependencies via
  `@export` instead of `get_node("/root/...")`.
- Signals for decoupling, direct calls for ownership.
- Never poll in `_process` what a signal can tell you.
- Use `assert()` for programmer invariants (stripped in release).
- Guard `await` resumptions: the object may be freed.
- Prefer composition: small reusable scenes over deep inheritance.
