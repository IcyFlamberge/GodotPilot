# pilot_ops.gd
# Engine-side operation runner for the GodotPilot MCP server.
# Runs headless inside a Godot project:
#   godot --headless --path <project> -s <this file> -- <request.json>
# Reads a JSON request and writes <request>.response.json next to it.
#
# Request shape:
#   { "op": "scene_read", "params": { ... } }
# Response shape:
#   { "ok": true, "op": "...", "result": ... } | { "ok": false, "op": "...", "error": "..." }
#
# Every op runs inside the real engine, so results match Godot 4.8 exactly.
extends SceneTree

const RESPONSE_SUFFIX := ".response.json"

var _request_path: String = ""
var _op: String = ""


func _init() -> void:
	var args := OS.get_cmdline_user_args()
	if args.is_empty():
		printerr("pilot_ops: missing request path")
		quit(2)
		return
	_request_path = args[0]
	var request: Variant = _read_json(_request_path)
	if request == null or typeof(request) != TYPE_DICTIONARY:
		_write_response({"ok": false, "op": "", "error": "Cannot read request JSON: " + _request_path})
		quit(2)
		return
	_op = str(request.get("op", ""))
	var params: Dictionary = request.get("params", {})
	var response: Dictionary
	match _op:
		"ping":
			response = _op_ping(params)
		"classdb_dump":
			response = _op_classdb_dump(params)
		"project_settings_get":
			response = _op_project_settings_get(params)
		"project_settings_set":
			response = _op_project_settings_set(params)
		"autoload_list":
			response = _op_autoload_list(params)
		"autoload_set":
			response = _op_autoload_set(params)
		"autoload_remove":
			response = _op_autoload_remove(params)
		"input_map_list":
			response = _op_input_map_list(params)
		"scene_read":
			response = _op_scene_read(params)
		"scene_create":
			response = _op_scene_create(params)
		"scene_apply":
			response = _op_scene_apply(params)
		"resource_read":
			response = _op_resource_read(params)
		"resource_create":
			response = _op_resource_create(params)
		"resource_list":
			response = _op_resource_list(params)
		_:
			response = {"ok": false, "op": _op, "error": "Unknown op: " + _op}
	_write_response(response)
	quit(0 if response.get("ok", false) else 1)


# ---------------------------------------------------------------------------
# Ops
# ---------------------------------------------------------------------------

func _op_ping(_params: Dictionary) -> Dictionary:
	return {
		"ok": true,
		"op": _op,
		"result": {
			"version": Engine.get_version_info(),
			"class_count": ClassDB.get_class_list().size(),
			"project": ProjectSettings.globalize_path("res://"),
		},
	}


func _op_classdb_dump(params: Dictionary) -> Dictionary:
	var class_name_arg := str(params.get("class", ""))
	if class_name_arg.is_empty():
		var names: Array = ClassDB.get_class_list()
		names.sort()
		return {"ok": true, "op": _op, "result": names}
	if not ClassDB.class_exists(class_name_arg):
		return {"ok": false, "op": _op, "error": "Unknown class: " + class_name_arg}
	var info := {
		"name": class_name_arg,
		"inherits": ClassDB.get_parent_class(class_name_arg),
		"can_instantiate": ClassDB.can_instantiate(class_name_arg),
		"methods": _classdb_methods(class_name_arg),
		"properties": _classdb_properties(class_name_arg),
		"signals": _classdb_signals(class_name_arg),
		"enums": _classdb_enums(class_name_arg),
		"constants": _classdb_constants(class_name_arg),
	}
	return {"ok": true, "op": _op, "result": info}


func _classdb_methods(cls: String) -> Array:
	var out: Array = []
	for m in ClassDB.class_get_method_list(cls, true):
		var args_out: Array = []
		for a in m.get("args", []):
			args_out.append(_property_info(a))
		out.append({
			"name": m.get("name", ""),
			"return": _type_info(m.get("return", {})),
			"args": args_out,
			"default_args": m.get("default_args", []),
			"flags": m.get("flags", 0),
		})
	out.sort_custom(func(a, b): return str(a.name) < str(b.name))
	return out


func _classdb_properties(cls: String) -> Array:
	var out: Array = []
	for p in ClassDB.class_get_property_list(cls, true):
		out.append(_property_info(p))
	out.sort_custom(func(a, b): return str(a.name) < str(b.name))
	return out


func _classdb_signals(cls: String) -> Array:
	var out: Array = []
	for s in ClassDB.class_get_signal_list(cls, true):
		var args_out: Array = []
		for a in s.get("args", []):
			args_out.append(_property_info(a))
		out.append({"name": s.get("name", ""), "args": args_out})
	out.sort_custom(func(a, b): return str(a.name) < str(b.name))
	return out


func _classdb_enums(cls: String) -> Dictionary:
	var out := {}
	for e in ClassDB.class_get_enum_list(cls, true):
		var values := {}
		for c in ClassDB.class_get_enum_constants(cls, e, true):
			values[c] = ClassDB.class_get_integer_constant(cls, c)
		out[e] = values
	return out


func _classdb_constants(cls: String) -> Dictionary:
	var out := {}
	for c in ClassDB.class_get_integer_constant_list(cls, true):
		out[c] = ClassDB.class_get_integer_constant(cls, c)
	return out


func _op_project_settings_get(params: Dictionary) -> Dictionary:
	var section := str(params.get("section", ""))
	var key := str(params.get("key", ""))
	if not section.is_empty() and not key.is_empty():
		var full := section + "/" + key
		if not ProjectSettings.has_setting(full):
			return {"ok": false, "op": _op, "error": "No setting: " + full}
		return {"ok": true, "op": _op, "result": {
			"setting": full,
			"value": _variant_to_json(ProjectSettings.get_setting(full)),
		}}
	var all := {}
	for prop in ProjectSettings.get_property_list():
		var n := str(prop.get("name", ""))
		if n.is_empty() or n.begins_with("_") or n == "application/config/project_settings_override":
			continue
		if not section.is_empty() and not n.begins_with(section + "/"):
			continue
		all[n] = _variant_to_json(ProjectSettings.get_setting(n))
	return {"ok": true, "op": _op, "result": all}


func _op_project_settings_set(params: Dictionary) -> Dictionary:
	var full := str(params.get("setting", ""))
	if full.is_empty():
		return {"ok": false, "op": _op, "error": "params.setting is required (section/key)"}
	if not params.has("value"):
		return {"ok": false, "op": _op, "error": "params.value is required"}
	var current: Variant = ProjectSettings.get_setting(full, null) if ProjectSettings.has_setting(full) else null
	var value: Variant = _json_to_variant(params.get("value"), current)
	ProjectSettings.set_setting(full, value)
	var err := ProjectSettings.save()
	if err != OK:
		return {"ok": false, "op": _op, "error": "ProjectSettings.save failed: " + error_string(err)}
	return {"ok": true, "op": _op, "result": {"setting": full, "value": _variant_to_json(value)}}


func _op_autoload_list(_params: Dictionary) -> Dictionary:
	var out := {}
	for prop in ProjectSettings.get_property_list():
		var n := str(prop.get("name", ""))
		if n.begins_with("autoload/"):
			out[n.trim_prefix("autoload/")] = str(ProjectSettings.get_setting(n))
	return {"ok": true, "op": _op, "result": out}


func _op_autoload_set(params: Dictionary) -> Dictionary:
	var name := str(params.get("name", ""))
	var path := str(params.get("path", ""))
	if name.is_empty() or path.is_empty():
		return {"ok": false, "op": _op, "error": "params.name and params.path are required"}
	ProjectSettings.set_setting("autoload/" + name, path)
	var err := ProjectSettings.save()
	if err != OK:
		return {"ok": false, "op": _op, "error": "ProjectSettings.save failed: " + error_string(err)}
	return {"ok": true, "op": _op, "result": {"name": name, "path": path}}


func _op_autoload_remove(params: Dictionary) -> Dictionary:
	var name := str(params.get("name", ""))
	if name.is_empty():
		return {"ok": false, "op": _op, "error": "params.name is required"}
	ProjectSettings.set_setting("autoload/" + name, null)
	var err := ProjectSettings.save()
	if err != OK:
		return {"ok": false, "op": _op, "error": "ProjectSettings.save failed: " + error_string(err)}
	return {"ok": true, "op": _op, "result": {"removed": name}}


func _op_input_map_list(_params: Dictionary) -> Dictionary:
	var out := {}
	for action in InputMap.get_actions():
		var events: Array = []
		for e in InputMap.action_get_events(action):
			events.append(_describe_input_event(e))
		out[str(action)] = {"deadzone": InputMap.action_get_deadzone(action), "events": events}
	return {"ok": true, "op": _op, "result": out}


# --- scenes ---------------------------------------------------------------

func _op_scene_read(params: Dictionary) -> Dictionary:
	var path := _res_path(params)
	if not FileAccess.file_exists(path):
		return {"ok": false, "op": _op, "error": "Scene not found: " + path}
	var packed := load(path) as PackedScene
	if packed == null:
		return {"ok": false, "op": _op, "error": "Not a PackedScene: " + path}
	var state := packed.get_state()
	var nodes: Array = []
	for i in state.get_node_count():
		var props: Array = []
		for j in state.get_node_property_count(i):
			var value: Variant = state.get_node_property_value(i, j)
			props.append({
				"name": str(state.get_node_property_name(i, j)),
				"value": _variant_to_json(value),
				"literal": _variant_literal(value),
			})
		var groups: Array = []
		for g in state.get_node_groups(i):
			groups.append(str(g))
		var node_info := {
			"index": i,
			"name": str(state.get_node_name(i)),
			"type": str(state.get_node_type(i)),
			"path": str(state.get_node_path(i)),
			"parent": str(state.get_node_path(i, true)),
			"owner": str(state.get_node_owner_path(i)) if state.has_method("get_node_owner_path") else "",
			"properties": props,
			"groups": groups,
		}
		if state.has_method("get_node_instance") and state.get_node_instance(i) != null:
			var inst := state.get_node_instance(i)
			node_info["instance"] = inst.resource_path if inst is Resource else ""
		nodes.append(node_info)
	var connections: Array = []
	for c in state.get_connection_count():
		var binds: Array = []
		for b in state.get_connection_binds(c):
			binds.append(_variant_to_json(b))
		connections.append({
			"from": str(state.get_connection_source(c)),
			"signal": str(state.get_connection_signal(c)),
			"to": str(state.get_connection_target(c)),
			"method": str(state.get_connection_method(c)),
			"flags": state.get_connection_flags(c),
			"binds": binds,
		})
	return {"ok": true, "op": _op, "result": {
		"path": path,
		"nodes": nodes,
		"connections": connections,
	}}


func _op_scene_create(params: Dictionary) -> Dictionary:
	var path := _res_path(params)
	var root_type := str(params.get("root_type", "Node"))
	var root_name := str(params.get("root_name", "Root"))
	if not ClassDB.class_exists(root_type) or not ClassDB.can_instantiate(root_type):
		return {"ok": false, "op": _op, "error": "Cannot instantiate class: " + root_type}
	var root: Node = ClassDB.instantiate(root_type)
	root.name = root_name
	if params.has("properties"):
		var res := _apply_properties(root, params["properties"])
		if not res.ok:
			root.free()
			return {"ok": false, "op": _op, "error": res.error}
	var packed := PackedScene.new()
	var err := packed.pack(root)
	root.free()
	if err != OK:
		return {"ok": false, "op": _op, "error": "pack failed: " + error_string(err)}
	return _save_packed(packed, path)


func _op_scene_apply(params: Dictionary) -> Dictionary:
	var path := _res_path(params)
	if not FileAccess.file_exists(path):
		return {"ok": false, "op": _op, "error": "Scene not found: " + path}
	var packed := load(path) as PackedScene
	if packed == null:
		return {"ok": false, "op": _op, "error": "Not a PackedScene: " + path}
	var root: Node = packed.instantiate()
	if root == null:
		return {"ok": false, "op": _op, "error": "Cannot instantiate: " + path}
	# Ensure owners are set so the whole tree is packed back.
	_set_owner_recursive(root, root)
	var ops: Array = params.get("operations", [])
	var results: Array = []
	var failed: Dictionary = {}
	for i in ops.size():
		var op: Dictionary = ops[i]
		var res := _apply_scene_op(root, op)
		results.append(res)
		if not res.get("ok", false):
			failed = {"index": i, "op": op, "result": res}
			break
	if not failed.is_empty():
		root.free()
		return {"ok": false, "op": _op, "error": "Operation %d failed: %s" % [int(failed.index), str(failed.result.get("error", "unknown"))],
			"result": {"operations": results, "failed": failed}}
	var repacked := PackedScene.new()
	var err := repacked.pack(root)
	root.free()
	if err != OK:
		return {"ok": false, "op": _op, "error": "pack failed: " + error_string(err)}
	var saved := _save_packed(repacked, path)
	saved["result"]["operations"] = results
	return saved


func _apply_scene_op(root: Node, op: Dictionary) -> Dictionary:
	var kind := str(op.get("op", ""))
	var node := _find_node(root, str(op.get("node", ".")))
	match kind:
		"add_node":
			var parent := _find_node(root, str(op.get("parent", ".")))
			if parent == null:
				return {"ok": false, "error": "Parent not found"}
			var type := str(op.get("type", "Node"))
			if not ClassDB.class_exists(type) or not ClassDB.can_instantiate(type):
				return {"ok": false, "error": "Cannot instantiate: " + type}
			var n: Node = ClassDB.instantiate(type)
			n.name = str(op.get("name", type))
			if op.has("properties"):
				var res := _apply_properties(n, op["properties"])
				if not res.ok:
					n.free()
					return res
			if op.has("script"):
				var s := load(str(op.script))
				if s == null:
					n.free()
					return {"ok": false, "error": "Script not found: " + str(op.script)}
				n.set_script(s)
			parent.add_child(n)
			n.owner = root
			if op.has("index") and int(op.index) >= 0:
				parent.move_child(n, mini(int(op.index), parent.get_child_count() - 1))
			return {"ok": true, "action": kind, "node": str(root.get_path_to(n))}
		"instance_scene":
			var parent2 := _find_node(root, str(op.get("parent", ".")))
			if parent2 == null:
				return {"ok": false, "error": "Parent not found"}
			var scene_path := _to_res(str(op.get("scene", "")))
			var packed := load(scene_path) as PackedScene
			if packed == null:
				return {"ok": false, "error": "Scene not found: " + scene_path}
			var inst: Node = packed.instantiate()
			if op.has("name"):
				inst.name = str(op.name)
			parent2.add_child(inst)
			inst.owner = root
			if op.has("properties"):
				var res2 := _apply_properties(inst, op["properties"])
				if not res2.ok:
					return res2
			return {"ok": true, "action": kind, "node": str(root.get_path_to(inst))}
		"remove_node":
			if node == null or node == root:
				return {"ok": false, "error": "Node not found (or is root)"}
			var p := node.get_parent()
			p.remove_child(node)
			node.queue_free()
			return {"ok": true, "action": kind, "node": str(op.get("node", ""))}
		"rename_node":
			if node == null:
				return {"ok": false, "error": "Node not found"}
			var new_name := str(op.get("name", ""))
			if new_name.is_empty():
				return {"ok": false, "error": "name required"}
			node.name = new_name
			return {"ok": true, "action": kind, "node": str(root.get_path_to(node))}
		"move_node":
			if node == null or node == root:
				return {"ok": false, "error": "Node not found (or is root)"}
			var new_parent := _find_node(root, str(op.get("parent", ".")))
			if new_parent == null or new_parent == node or new_parent.is_ancestor_of(node) == false and false:
				return {"ok": false, "error": "New parent not found"}
			var idx := int(op.get("index", -1))
			node.reparent(new_parent, idx >= 0)
			if idx >= 0:
				new_parent.move_child(node, mini(idx, new_parent.get_child_count() - 1))
			return {"ok": true, "action": kind, "node": str(root.get_path_to(node))}
		"set":
			if node == null:
				return {"ok": false, "error": "Node not found"}
			var prop := str(op.get("property", ""))
			if prop.is_empty() or not op.has("value"):
				return {"ok": false, "error": "property and value required"}
			var current: Variant = node.get(prop)
			var value: Variant = _json_to_variant(op["value"], current)
			node.set(prop, value)
			return {"ok": true, "action": kind, "node": str(root.get_path_to(node)), "property": prop, "value": _variant_to_json(node.get(prop))}
		"attach_script":
			if node == null:
				return {"ok": false, "error": "Node not found"}
			var script_path := _to_res(str(op.get("script", "")))
			var script_res := load(script_path)
			if script_res == null:
				return {"ok": false, "error": "Script not found: " + script_path}
			node.set_script(script_res)
			return {"ok": true, "action": kind, "node": str(root.get_path_to(node)), "script": script_path}
		"detach_script":
			if node == null:
				return {"ok": false, "error": "Node not found"}
			node.set_script(null)
			return {"ok": true, "action": kind}
		"connect_signal":
			var from := _find_node(root, str(op.get("from", ".")))
			var to := _find_node(root, str(op.get("to", ".")))
			if from == null or to == null:
				return {"ok": false, "error": "Signal source or target not found"}
			var signal_name := str(op.get("signal", ""))
			var method := str(op.get("method", ""))
			if signal_name.is_empty() or method.is_empty():
				return {"ok": false, "error": "signal and method required"}
			var callable := Callable(to, method)
			if from.is_connected(signal_name, callable):
				return {"ok": true, "action": kind, "note": "already connected"}
			var flags := int(op.get("flags", Object.CONNECT_PERSIST))
			var err := from.connect(signal_name, callable, flags)
			if err != OK:
				return {"ok": false, "error": "connect failed: " + error_string(err)}
			return {"ok": true, "action": kind}
		"disconnect_signal":
			var from2 := _find_node(root, str(op.get("from", ".")))
			var to2 := _find_node(root, str(op.get("to", ".")))
			if from2 == null or to2 == null:
				return {"ok": false, "error": "Signal source or target not found"}
			var callable2 := Callable(to2, str(op.get("method", "")))
			from2.disconnect(str(op.get("signal", "")), callable2)
			return {"ok": true, "action": kind}
		"add_group":
			if node == null:
				return {"ok": false, "error": "Node not found"}
			node.add_to_group(str(op.get("group", "")), true)
			return {"ok": true, "action": kind}
		"remove_group":
			if node == null:
				return {"ok": false, "error": "Node not found"}
			node.remove_from_group(str(op.get("group", "")))
			return {"ok": true, "action": kind}
		"set_meta":
			if node == null:
				return {"ok": false, "error": "Node not found"}
			node.set_meta(str(op.get("key", "")), _json_to_variant(op.get("value"), null))
			return {"ok": true, "action": kind}
		"remove_meta":
			if node == null:
				return {"ok": false, "error": "Node not found"}
			node.remove_meta(str(op.get("key", "")))
			return {"ok": true, "action": kind}
		_:
			return {"ok": false, "error": "Unknown operation: " + kind}


# --- resources ------------------------------------------------------------

func _op_resource_read(params: Dictionary) -> Dictionary:
	var path := _res_path(params)
	if not ResourceLoader.exists(path):
		return {"ok": false, "op": _op, "error": "Resource not found: " + path}
	var res := ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_IGNORE)
	if res == null:
		return {"ok": false, "op": _op, "error": "Cannot load: " + path}
	var props: Array = []
	for p in res.get_property_list():
		var usage := int(p.get("usage", 0))
		if usage & PROPERTY_USAGE_STORAGE == 0:
			continue
		var n := str(p.get("name", ""))
		if n == "resource_path" or n == "resource_local_to_scene" or n.begins_with("_"):
			continue
		var value: Variant = res.get(n)
		props.append({
			"name": n,
			"type": _type_name(int(p.get("type", 0))),
			"value": _variant_to_json(value),
			"literal": _variant_literal(value),
		})
	return {"ok": true, "op": _op, "result": {
		"path": path,
		"class": res.get_class(),
		"script": res.get_script().resource_path if res.get_script() != null else "",
		"properties": props,
	}}


func _op_resource_create(params: Dictionary) -> Dictionary:
	var path := _res_path(params)
	var type := str(params.get("type", "Resource"))
	if not ClassDB.class_exists(type) or not ClassDB.can_instantiate(type):
		return {"ok": false, "op": _op, "error": "Cannot instantiate: " + type}
	var res: Resource = ClassDB.instantiate(type)
	res.resource_path = path
	if params.has("properties"):
		for key in params["properties"]:
			var prop := str(key)
			var current: Variant = res.get(prop)
			res.set(prop, _json_to_variant(params["properties"][key], current))
	var err := ResourceSaver.save(res, path)
	if err != OK:
		return {"ok": false, "op": _op, "error": "Save failed: " + error_string(err)}
	return {"ok": true, "op": _op, "result": {"path": path, "class": type}}


func _op_resource_list(params: Dictionary) -> Dictionary:
	var dir := _to_res(str(params.get("dir", "res://")))
	var recursive := bool(params.get("recursive", true))
	var out: Array = []
	_scan_dir(dir, recursive, out)
	out.sort()
	return {"ok": true, "op": _op, "result": out}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

func _read_json(path: String) -> Variant:
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return null
	var text := f.get_as_text()
	f.close()
	var json := JSON.new()
	if json.parse(text) != OK:
		return null
	return json.data


func _write_response(data: Dictionary) -> void:
	var f := FileAccess.open(_request_path + RESPONSE_SUFFIX, FileAccess.WRITE)
	if f == null:
		printerr("pilot_ops: cannot write response")
		return
	f.store_string(JSON.stringify(data, "  "))
	f.close()


func _res_path(params: Dictionary) -> String:
	return _to_res(str(params.get("path", "")))


func _to_res(path: String) -> String:
	if path.begins_with("res://") or path.begins_with("user://"):
		return path
	var abs := path.replace("\\", "/")
	var project_dir := ProjectSettings.globalize_path("res://").replace("\\", "/").trim_suffix("/")
	if abs.begins_with(project_dir):
		return "res://" + abs.trim_prefix(project_dir).trim_prefix("/")
	return abs


func _save_packed(packed: PackedScene, path: String) -> Dictionary:
	var err := ResourceSaver.save(packed, path)
	if err != OK:
		return {"ok": false, "op": _op, "error": "Save failed: " + error_string(err)}
	return {"ok": true, "op": _op, "result": {"path": path}}


func _find_node(root: Node, path: String) -> Node:
	if path.is_empty() or path == ".":
		return root
	if path == "root" or path == "/root":
		return root
	var p := path.trim_prefix("root/").trim_prefix("/root/")
	if p == root.name:
		return root
	return root.get_node_or_null(NodePath(p))


func _set_owner_recursive(node: Node, owner: Node) -> void:
	if node != owner:
		node.owner = owner
	for child in node.get_children():
		_set_owner_recursive(child, owner)


func _apply_properties(node: Object, properties: Dictionary) -> Dictionary:
	for key in properties:
		var prop := str(key)
		if not _has_property(node, prop):
			return {"ok": false, "error": "No property '%s' on %s" % [prop, node.get_class()]}
		var current: Variant = node.get(prop)
		node.set(prop, _json_to_variant(properties[key], current))
	return {"ok": true}


func _has_property(obj: Object, name: String) -> bool:
	if name.contains(":"):  # indexed property like position:x
		return true
	for p in obj.get_property_list():
		if str(p.get("name", "")) == name:
			return true
	return false


func _property_info(p: Dictionary) -> Dictionary:
	return {
		"name": p.get("name", ""),
		"type": _type_name(int(p.get("type", 0))),
		"class_name": p.get("class_name", ""),
		"hint": p.get("hint", 0),
		"hint_string": p.get("hint_string", ""),
	}


func _type_info(t: Dictionary) -> Dictionary:
	return {
		"type": _type_name(int(t.get("type", 0))),
		"class_name": t.get("class_name", ""),
	}


func _type_name(type: int) -> String:
	return type_string(type)


func _variant_literal(v: Variant) -> String:
	if v == null:
		return "null"
	if v is Object:
		var o := v as Object
		if o is Resource and not (o as Resource).resource_path.is_empty():
			return 'load("%s")' % (o as Resource).resource_path
		return "<%s>" % o.get_class()
	return var_to_str(v)


func _variant_to_json(v: Variant) -> Variant:
	match typeof(v):
		TYPE_NIL:
			return null
		TYPE_BOOL, TYPE_INT, TYPE_FLOAT, TYPE_STRING:
			return v
		TYPE_STRING_NAME:
			return str(v)
		TYPE_NODE_PATH:
			return str(v)
		TYPE_ARRAY, TYPE_PACKED_STRING_ARRAY, TYPE_PACKED_INT32_ARRAY, TYPE_PACKED_INT64_ARRAY, TYPE_PACKED_FLOAT32_ARRAY, TYPE_PACKED_FLOAT64_ARRAY:
			var arr: Array = []
			for item in v:
				arr.append(_variant_to_json(item))
			return arr
		TYPE_DICTIONARY:
			var d := {}
			for key in v:
				d[str(key)] = _variant_to_json(v[key])
			return d
		TYPE_OBJECT:
			var obj := v as Object
			if obj == null:
				return null
			if obj is Resource:
				var res := obj as Resource
				return {"class": res.get_class(), "resource": res.resource_path if not res.resource_path.is_empty() else "", "literal": _variant_literal(res)}
			return {"class": obj.get_class()}
		_:
			return _variant_literal(v)


func _json_to_variant(value: Variant, current: Variant) -> Variant:
	# Explicit typed literal: { "literal": "Vector2(1, 2)" }
	if typeof(value) == TYPE_DICTIONARY:
		var d: Dictionary = value
		if d.has("literal"):
			return str_to_var(str(d["literal"]))
		if d.has("resource"):
			var p := str(d["resource"])
			if p.is_empty():
				return null
			return load(p)
		if current is Dictionary:
			var out := {}
			for k in d:
				out[k] = _json_to_variant(d[k], current.get(k, null))
			return out
		if current is Array:
			var arr: Array = []
			for item in d:
				arr.append(_json_to_variant(d[item], null))
			return arr
		# Fall back to interpreting the dict as a constructor-ish literal.
		return str_to_var(JSON.stringify(d))
	if typeof(value) == TYPE_STRING:
		var s := str(value)
		if s == "null":
			return null
		if current is Object:
			if s.begins_with("res://") or s.begins_with("user://"):
				return load(s)
			return str_to_var(s)
		if current is String or current is StringName:
			return s
		var parsed: Variant = str_to_var(s)
		if parsed != null:
			return parsed
		return s
	if typeof(value) == TYPE_ARRAY:
		var arr2: Array = value
		if current is Vector2 and arr2.size() >= 2:
			return Vector2(float(arr2[0]), float(arr2[1]))
		if current is Vector2i and arr2.size() >= 2:
			return Vector2i(int(arr2[0]), int(arr2[1]))
		if current is Vector3 and arr2.size() >= 3:
			return Vector3(float(arr2[0]), float(arr2[1]), float(arr2[2]))
		if current is Vector3i and arr2.size() >= 3:
			return Vector3i(int(arr2[0]), int(arr2[1]), int(arr2[2]))
		if current is Vector4 and arr2.size() >= 4:
			return Vector4(float(arr2[0]), float(arr2[1]), float(arr2[2]), float(arr2[3]))
		if current is Color and arr2.size() >= 3:
			var a := float(arr2[3]) if arr2.size() >= 4 else 1.0
			return Color(float(arr2[0]), float(arr2[1]), float(arr2[2]), a)
		var out2: Array = []
		for item2 in arr2:
			out2.append(_json_to_variant(item2, null))
		return out2
	if current is int and typeof(value) == TYPE_FLOAT:
		return int(value)
	if current is float and typeof(value) == TYPE_INT:
		return float(value)
	return value


func _describe_input_event(e: InputEvent) -> Dictionary:
	var out := {"class": e.get_class()}
	if e is InputEventKey:
		out["keycode"] = OS.get_keycode_string(e.keycode)
		out["physical_keycode"] = OS.get_keycode_string(e.physical_keycode)
	elif e is InputEventMouseButton:
		out["button"] = e.button_index
	elif e is InputEventJoypadButton:
		out["button"] = e.button_index
	elif e is InputEventJoypadMotion:
		out["axis"] = e.axis
		out["axis_value"] = e.axis_value
	return out


func _scan_dir(dir: String, recursive: bool, out: Array) -> void:
	var d := DirAccess.open(dir)
	if d == null:
		return
	d.list_dir_begin()
	var name := d.get_next()
	while not name.is_empty():
		if name.begins_with("."):
			name = d.get_next()
			continue
		var full := dir.path_join(name)
		if d.current_is_dir():
			if recursive:
				_scan_dir(full, recursive, out)
		else:
			out.append(full)
		name = d.get_next()
	d.list_dir_end()
