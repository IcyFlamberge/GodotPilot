@tool
extends EditorPlugin

## GodotPilot Bridge
## A tiny JSON-lines server on 127.0.0.1 that lets the GodotPilot MCP server
## inspect and control this editor session. Every request must carry the token
## written to res://.godot/godot_pilot/editor.json for this session.

const PORT_START := 7710
const PORT_END := 7731
const DESC_DIR := "res://.godot/godot_pilot"
const DESC_PATH := "res://.godot/godot_pilot/editor.json"
const MAX_BUFFER := 4 * 1024 * 1024

var _server: TCPServer
var _port := 0
var _token := ""
var _peers: Array[StreamPeerTCP] = []
var _buffers: Dictionary = {}
var _request_counter := 0


func _enter_tree() -> void:
	_token = Crypto.new().generate_random_bytes(32).hex_encode()
	_server = TCPServer.new()
	for p in range(PORT_START, PORT_END):
		if _server.listen(p, "127.0.0.1") == OK:
			_port = p
			break
	if _port == 0:
		push_error("godot_pilot: could not bind a local port for the editor bridge")
		return
	_write_descriptor()
	print("[godot_pilot] editor bridge listening on 127.0.0.1:%d" % _port)


func _exit_tree() -> void:
	for peer in _peers:
		if peer is StreamPeerTCP:
			(peer as StreamPeerTCP).disconnect_from_host()
	_peers.clear()
	_buffers.clear()
	if _server != null:
		_server.stop()
	_server = null
	if FileAccess.file_exists(DESC_PATH):
		DirAccess.remove_absolute(ProjectSettings.globalize_path(DESC_PATH))
	print("[godot_pilot] editor bridge stopped")


func _write_descriptor() -> void:
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(DESC_DIR))
	var data := {
		"port": _port,
		"token": _token,
		"pid": OS.get_process_id(),
		"project": ProjectSettings.globalize_path("res://"),
		"version": Engine.get_version_info().get("string", ""),
		"started": Time.get_unix_time_from_system(),
	}
	var f := FileAccess.open(DESC_PATH, FileAccess.WRITE)
	if f != null:
		f.store_string(JSON.stringify(data))
		f.close()


func _process(_delta: float) -> void:
	if _server == null:
		return
	while _server.is_connection_available():
		var conn: StreamPeerTCP = _server.take_connection()
		if conn != null:
			_peers.append(conn)
			_buffers[conn] = ""
	for peer_v in _peers.duplicate():
		var peer := peer_v as StreamPeerTCP
		peer.poll()
		if peer.get_status() != StreamPeerTCP.STATUS_CONNECTED:
			_drop_peer(peer)
			continue
		var available: int = peer.get_available_bytes()
		if available <= 0:
			continue
		var chunk: Array = peer.get_data(available)
		if int(chunk[0]) != OK:
			_drop_peer(peer)
			continue
		var text: String = _buffers.get(peer, "")
		text += (chunk[1] as PackedByteArray).get_string_from_utf8()
		if text.length() > MAX_BUFFER:
			_drop_peer(peer)
			continue
		while text.contains("\n"):
			var idx := text.find("\n")
			var line := text.substr(0, idx)
			text = text.substr(idx + 1)
			if not line.strip_edges().is_empty():
				_handle_line(peer, line)
		_buffers[peer] = text


func _drop_peer(peer: StreamPeerTCP) -> void:
	_peers.erase(peer)
	_buffers.erase(peer)
	peer.disconnect_from_host()


func _handle_line(peer: StreamPeerTCP, line: String) -> void:
	var parsed: Variant = JSON.parse_string(line)
	if typeof(parsed) != TYPE_DICTIONARY:
		_send(peer, {"id": 0, "ok": false, "error": "invalid JSON"})
		return
	var msg: Dictionary = parsed
	var id := int(msg.get("id", 0))
	if str(msg.get("token", "")) != _token:
		_send(peer, {"id": id, "ok": false, "error": "invalid token"})
		return
	var cmd := str(msg.get("cmd", ""))
	var params: Dictionary = msg.get("params", {})
	var response := {"id": id, "ok": true}
	match cmd:
		"ping", "status":
			response["result"] = _cmd_status()
		"scene_read":
			response = _cmd_scene_read(id)
		"node_get":
			response = _cmd_node_get(id, params)
		"selection":
			response["result"] = _cmd_selection()
		"open_scene":
			response = _cmd_open_scene(id, params)
		"reload_scene":
			response = _cmd_reload_scene(id, params)
		"play":
			response = _cmd_play(id, params)
		"stop":
			EditorInterface.stop_playing_scene()
			response["result"] = {"playing": EditorInterface.is_playing_scene()}
		"save":
			EditorInterface.save_all_scenes()
			response["result"] = {"saved": true}
		"filesystem_scan":
			EditorInterface.get_resource_filesystem().scan()
			response["result"] = {"scanning": true}
		"console_clear":
			_cmd_clear_output()
			response["result"] = {"cleared": true}
		_:
			response = {"id": id, "ok": false, "error": "unknown cmd: " + cmd}
	_send(peer, response)


func _send(peer: StreamPeerTCP, data: Dictionary) -> void:
	peer.put_data((JSON.stringify(data) + "\n").to_utf8_buffer())


func _cmd_status() -> Dictionary:
	var root := EditorInterface.get_edited_scene_root()
	return {
		"project": ProjectSettings.globalize_path("res://"),
		"engine": Engine.get_version_info().get("string", ""),
		"edited_scene": root.scene_file_path if root != null else "",
		"edited_scene_root": root.name if root != null else "",
		"open_scenes": EditorInterface.get_open_scenes(),
		"playing": EditorInterface.is_playing_scene(),
		"playing_scene": EditorInterface.get_playing_scene(),
		"port": _port,
	}


func _cmd_scene_read(id: int) -> Dictionary:
	var root := EditorInterface.get_edited_scene_root()
	if root == null:
		return {"id": id, "ok": false, "error": "No scene is open in the editor"}
	return {"id": id, "ok": true, "result": {
		"path": root.scene_file_path,
		"root": _node_to_dict(root, root, 0),
	}}


func _cmd_node_get(id: int, params: Dictionary) -> Dictionary:
	var root := EditorInterface.get_edited_scene_root()
	if root == null:
		return {"id": id, "ok": false, "error": "No scene is open in the editor"}
	var target := _find_node(root, str(params.get("path", ".")))
	if target == null:
		return {"id": id, "ok": false, "error": "Node not found: " + str(params.get("path", ""))}
	var props: Array = []
	for p in target.get_property_list():
		var usage := int(p.get("usage", 0))
		if usage & PROPERTY_USAGE_STORAGE == 0:
			continue
		var name := str(p.get("name", ""))
		if name.begins_with("_") or name == "script":
			continue
		var value: Variant = target.get(name)
		var revert: Variant = target.property_get_revert(name)
		if typeof(value) == typeof(revert) and value == revert:
			continue
		props.append({
			"name": name,
			"type": type_string(int(p.get("type", 0))),
			"value": _json_value(value),
			"literal": var_to_str(value) if not (value is Object) else "<%s>" % (value as Object).get_class(),
		})
		if props.size() >= 200:
			break
	return {"id": id, "ok": true, "result": {
		"path": str(root.get_path_to(target)),
		"type": target.get_class(),
		"script": target.get_script().resource_path if target.get_script() != null else "",
		"properties": props,
	}}


func _cmd_selection() -> Dictionary:
	var selected: Array = []
	for node in EditorInterface.get_selection().get_selected_nodes():
		selected.append({"path": str(node.get_path()), "type": node.get_class(), "name": str(node.name)})
	return {"selected": selected}


func _cmd_open_scene(id: int, params: Dictionary) -> Dictionary:
	var path := str(params.get("path", ""))
	if path.is_empty():
		return {"id": id, "ok": false, "error": "params.path is required"}
	if not FileAccess.file_exists(path):
		return {"id": id, "ok": false, "error": "Scene not found: " + path}
	EditorInterface.open_scene_from_path(path)
	return {"id": id, "ok": true, "result": {"path": path}}


func _cmd_reload_scene(id: int, params: Dictionary) -> Dictionary:
	var path := str(params.get("path", ""))
	if path.is_empty():
		return {"id": id, "ok": false, "error": "params.path is required"}
	if EditorInterface.has_method("reload_scene_from_path"):
		EditorInterface.call("reload_scene_from_path", path)
		return {"id": id, "ok": true, "result": {"reloaded": path}}
	return {"id": id, "ok": false, "error": "EditorInterface.reload_scene_from_path is not available in this Godot version"}


func _cmd_play(id: int, params: Dictionary) -> Dictionary:
	var mode := str(params.get("mode", "current"))
	if EditorInterface.is_playing_scene():
		return {"id": id, "ok": false, "error": "A scene is already playing"}
	if mode == "main":
		EditorInterface.play_main_scene()
	else:
		EditorInterface.play_current_scene()
	return {"id": id, "ok": true, "result": {"playing": EditorInterface.is_playing_scene(), "mode": mode}}


func _cmd_clear_output() -> void:
	# Best-effort: the editor output panel is not directly scriptable; editors
	# expose EditorLog in some versions.
	for child in EditorInterface.get_base_control().get_children():
		if child.get_class() == "EditorLog" and child.has_method("clear"):
			child.call("clear")
			return


func _find_node(root: Node, path: String) -> Node:
	if path.is_empty() or path == "." or path == root.name:
		return root
	return root.get_node_or_null(NodePath(path))


func _node_to_dict(node: Node, root: Node, depth: int) -> Dictionary:
	var children: Array = []
	if depth < 32:
		for child in node.get_children():
			children.append(_node_to_dict(child, root, depth + 1))
	var groups: Array = []
	for g in node.get_groups():
		if not str(g).begins_with("_"):
			groups.append(str(g))
	return {
		"name": str(node.name),
		"type": node.get_class(),
		"path": str(root.get_path_to(node)) if node != root else ".",
		"script": node.get_script().resource_path if node.get_script() != null else "",
		"owner": str(root.get_path_to(node.owner)) if node != root and node.owner != null else "",
		"groups": groups,
		"children": children,
	}


func _json_value(v: Variant) -> Variant:
	match typeof(v):
		TYPE_NIL, TYPE_BOOL, TYPE_INT, TYPE_FLOAT, TYPE_STRING:
			return v
		TYPE_STRING_NAME, TYPE_NODE_PATH:
			return str(v)
		TYPE_ARRAY:
			var arr: Array = []
			for item in v:
				arr.append(_json_value(item))
			return arr
		TYPE_DICTIONARY:
			var d := {}
			for key in v:
				d[str(key)] = _json_value(v[key])
			return d
		TYPE_OBJECT:
			var obj := v as Object
			if obj == null:
				return null
			if obj is Resource:
				var res := obj as Resource
				return {"class": res.get_class(), "resource": res.resource_path}
			return {"class": obj.get_class()}
		_:
			return var_to_str(v)
