---
name: Godot Scene Authoring
description: Create and edit Godot 4.8 scenes safely through the MCP scene tools - node trees, owners, instanced sub-scenes, groups, signals, metadata, stored properties, and .tscn 4.8 format details. Use when building or modifying .tscn files.
---

# Scene authoring (4.8)

Scenes are Godot's composition unit: a tree of nodes packed into a `PackedScene`.
Author them through the engine (`scene_create`, `scene_apply`, `scene_read`) so
ownership, UIDs, and property serialization stay correct.

## Mental model

- Each node has a **parent** (tree) and an **owner** (which PackedScene saves it).
  Only nodes owned by the scene root are written to that `.tscn`.
- Instanced sub-scenes keep `instance` provenance; their internals are not
  stored in the parent scene.
- `.tscn` stores only **non-default** properties, plus groups, metadata, and
  signal connections. `format=3` for Godot 4; nodes carry `unique_id` in 4.8.
- `%UniqueName` works only when the node has `unique_name_in_owner = true`.

## Workflow

1. Create the shell:
   `scene_create {scene_path:"res://scenes/player.tscn", root_type:"CharacterBody2D", root_name:"Player"}`
2. Add children, scripts, properties in ONE transaction:

```json
{
  "op": "scene_apply",
  "scene_path": "res://scenes/player.tscn",
  "operations": [
    {"op":"add_node","parent":".","type":"Sprite2D","name":"Sprite"},
    {"op":"add_node","parent":".","type":"CollisionShape2D","name":"Collision"},
    {"op":"add_node","parent":"Collision","type":"RectangleShape2D","name":"Shape","properties":{"size":"Vector2(24, 32)"}},
    {"op":"set","node":"Collision","property":"shape","value":{"resource":"res://shapes/player.tres"}},
    {"op":"attach_script","node":".","script":"res://scripts/player.gd"},
    {"op":"add_group","node":".","group":"player"},
    {"op":"connect_signal","from":"Hitbox","signal":"body_entered","to":".","method":"_on_hitbox_body_entered"}
  ]
}
```

3. Verify with `scene_read` (tree + stored props + connections).
4. Run it headless before handing back.

## Value formats in `set` / properties

- Plain JSON: numbers, bools, strings, arrays, objects.
- Godot literals as strings: `"Vector2(10, 20)"`, `"Color(1, 0, 0, 1)"`,
  `"NodePath(\"Sprite\")"`, `"&\"idle\""`.
- Explicit: `{"literal":"Transform3D(1, 0, 0, ...)"}`.
- Resources: `{"resource":"res://icon.svg"}` or just `"res://icon.svg"`.
- Arrays convert to Vector2/3/4/Color when the current property type matches.

## Operation reference

`add_node` (parent,type,name,properties?,script?,index?) ·
`instance_scene` (parent,scene,name?,properties?) ·
`remove_node` · `rename_node` · `move_node` (parent,index?) ·
`set` (property,value) · `attach_script` / `detach_script` ·
`connect_signal` (from,signal,to,method,flags?) · `disconnect_signal` ·
`add_group` / `remove_group` · `set_meta` / `remove_meta`.

All ops run against one in-memory instance; if any fails, **nothing is saved**.

## Pitfalls

- `owner` matters: nodes added via `scene_apply` are owned by the root
  automatically; hand-edited `.tscn` often loses children on save.
- Duplicate node names get auto-renamed (`@Sprite2D@2`) - check `scene_read`.
- Property names must exist on the node/script (`_has_property` check).
  Script `@export` properties are settable only after the script is attached.
- Setting a `shape`/`material`/`texture` inline creates an embedded sub-resource;
  prefer a separate `.tres` for reuse.
- Signal connections need the target method to exist (or be defined later in
  the script) - verify with `check_script`.
- Physics layers/masks are bitmasks: `1 << 2` style expressions are strings in
  `.tscn`; set them as ints (e.g. `"4"` for layer 3).

## Scene organization conventions

- `res://scenes/<feature>/`, `res://scripts/<feature>/`, `res://resources/<kind>/`.
- Every reusable thing is its own scene (player, enemy, pickup, UI widget).
- Root node name = scene purpose (`Player`, `MainMenu`), not `Node2D`.
- Prefer `Node` roots for pure logic, `Node2D/Node3D` for spatial, `Control`
  for UI, `CharacterBody2D/3D` for controlled actors.

## Definition of done

- `scene_read` shows exactly the intended tree and connections.
- Script attached and parses (`check_script`).
- `run {scene:"res://...", headless:true, frames:10}` has no errors.
