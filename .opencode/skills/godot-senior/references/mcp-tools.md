# Godot MCP tool cheat sheet

Server name: `godot`. All tools take an optional `path` (project directory).

## Project
- `project_create {path, name?, main_scene?, renderer?}` – new 4.8 project.
- `project_info {path?}` – engine version, name, main scene, autoloads, counts.
- `project_settings {path?, setting?, section?, key?, value?}` – read all/one or write one setting (saves project.godot).
- `autoload {path?, action: list|set|remove, name?, autoload_path?}`.
- `import_project {path?}` – `--import` assets.
- `export_project {path?, preset, output, debug?, pack_only?}`.

## Run & verify
- `run {path?, scene?, headless?, frames?, fixed_fps?, timeout_sec?, args?}` – runs the project/scene, returns exit code + parsed diagnostics + output.
- `check_script {path?, script}` – parse check, structured errors with file/line.
- `run_script {path?, code, args?}` – inline GDScript in project context (full script with `extends`, or a snippet that is wrapped in `SceneTree._init`).
- `capture {path?, scene?, frames?, width?, height?, output?}` – windowed run, PNG screenshot, quits.

## Scenes
- `scene_create {path?, scene_path, root_type?, root_name?, properties?}`.
- `scene_read {path?, scene_path}` – nodes, stored properties (with literals), groups, script, instance, connections.
- `scene_apply {path?, scene_path, operations[]}` – transactional ops:
  `add_node`, `instance_scene`, `remove_node`, `rename_node`, `move_node`,
  `set`, `attach_script`, `detach_script`, `connect_signal`,
  `disconnect_signal`, `add_group`, `remove_group`, `set_meta`, `remove_meta`.
  Node paths are relative to the scene root; `"."` is the root.

## Scripts & resources
- `script_create {path?, script_path, content?, extends?, class_name?}` – writes and parse-checks.
- `resource_read {path?, resource_path}`.
- `resource_create {path?, resource_path, type, properties?}`.
- `resource_list {path?, dir?, recursive?, extension?}`.

## Introspection
- `class_info {path?, class_name?}` – ClassDB dump (methods/args/defaults, properties, signals, enums, constants) or list of all classes.
- `docs_search {query, limit?}` – offline 4.8 class reference search.
- `docs_class {class_name}` – full 4.8 reference for a class.

## Live editor (addon `addons/godot_pilot` enabled)
- `editor_status {path?}` – edited scene, open scenes, play state, port.
- `editor_scene {path?}` – live in-memory scene tree (unsaved changes included).
- `editor_node {path?, node_path}` – non-default properties of one live node.
- `editor_selection {path?}` – selected nodes.
- `editor_open_scene {path?, scene_path, reload?}` – open or reload from disk.
- `editor_control {path?, action: play|stop|save|scan, mode?}`.
