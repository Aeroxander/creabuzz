extends Node
## Joins the Colyseus room named by the Play frame URL, predicts movement locally from sequenced inputs, reconciles
## against the server's authoritative state, and smooths the other players' VRM avatars.
##
## The server owns the movement step (server/movement.js); this file mirrors it through scripts/movement.gd.
## Remote players are drawn with the Creaton VRM; the local NPC and its enemies remain local single-player targets.

const AvatarRig = preload("res://scripts/creaton_avatar.gd")
const Movement = preload("res://scripts/movement.gd")

var client: Colyseus.Client
var room: Colyseus.Room
var joined := false
var avatars: Dictionary = {}
var avatar_targets: Dictionary = {}
var local_player: Node3D
var prediction_ready := false
var predicted_state: Dictionary = {}
var pending_inputs: Array = []
var input_seq := 0
var was_alive := true


func _ready() -> void:
	local_player = get_parent().get_node_or_null("Player")
	var endpoint := _query("creatonMatchEndpoint")
	var room_id := _query("creatonMatchRoom")
	var ticket := _query("creatonMatchTicket")
	if endpoint == "" or room_id == "" or ticket == "":
		return
	# Play passes the public http(s) host; the Godot Colyseus SDK needs the WebSocket scheme.
	if endpoint.begins_with("http://"):
		endpoint = "ws://" + endpoint.substr(7)
	elif endpoint.begins_with("https://"):
		endpoint = "wss://" + endpoint.substr(8)
	endpoint = endpoint.rstrip("/")
	print("Creaton: joining ", endpoint, " room ", room_id)
	client = Colyseus.Client.new(endpoint)
	client.auth.set_token(ticket)
	room = client.join_by_id(room_id)
	room.joined.connect(_on_joined)
	room.state_changed.connect(_on_state_changed)
	room.on_message("combat", _on_combat)
	room.error.connect(_on_error)
	room.left.connect(_on_left)


func _query(key: String) -> String:
	if not OS.has_feature("web"):
		return ""
	var value: Variant = JavaScriptBridge.eval(
		"new URLSearchParams(window.location.search).get(%s)" % JSON.stringify(key), true
	)
	if value == null:
		return ""
	return str(value)


func _on_joined() -> void:
	joined = true
	print("Creaton: joined room ", room.get_id() if room != null else "?")


## The prediction body the server sends: x/y/z, yaw, vertical velocity and remaining jumps.
func _server_body(own: Variant) -> Dictionary:
	return {
		"x": float(own.get("x", 0.0)),
		"y": float(own.get("y", Movement.FLOOR_Y)),
		"z": float(own.get("z", 0.0)),
		"yaw": float(own.get("yaw", 0.0)),
		"vy": float(own.get("vy", 0.0)),
		"jumps": int(own.get("jumps", Movement.MAX_JUMPS)),
	}


func _apply_predicted() -> void:
	if local_player == null or predicted_state.is_empty():
		return
	local_player.global_position = Vector3(float(predicted_state.x), float(predicted_state.y), float(predicted_state.z))
	local_player.rotation.y = float(predicted_state.yaw)
	local_player.rotation_target.y = float(predicted_state.yaw)


func _on_state_changed() -> void:
	if room == null or local_player == null:
		return
	var state: Variant = room.get_state()
	if typeof(state) != TYPE_DICTIONARY:
		return
	var players: Variant = state.get("players", {})
	if typeof(players) != TYPE_DICTIONARY:
		return
	var own: Variant = players.get(room.get_session_id())
	if own != null and typeof(own) == TYPE_DICTIONARY:
		var ack := int(own.get("lastProcessedSeq", 0))
		var own_alive := bool(own.get("alive", true))
		predicted_state = _server_body(own)
		var remaining: Array = []
		for command in pending_inputs:
			if int(command.get("seq", 0)) > ack:
				remaining.append(command)
		pending_inputs = remaining
		if prediction_ready and own_alive:
			for command in pending_inputs:
				predicted_state = Movement.apply_movement(predicted_state, command, Movement.DT)
		if not own_alive:
			pending_inputs.clear()
		var first_state := not prediction_ready
		prediction_ready = true
		if local_player.has_method("apply_server_state"):
			local_player.apply_server_state(int(own.get("health", 100)), int(own.get("score", 0)), own_alive)
		if own_alive and not was_alive:
			local_player.teleport(Vector3(float(predicted_state.x), float(predicted_state.y), float(predicted_state.z)))
		if not first_state or own_alive:
			_apply_predicted()
		was_alive = own_alive

	var seen: Dictionary = {}
	for session_id in players.keys():
		var player: Variant = players[session_id]
		if typeof(player) != TYPE_DICTIONARY:
			continue
		if str(session_id) == room.get_session_id():
			continue
		seen[str(session_id)] = true
		var avatar: Node3D = avatars.get(session_id)
		var target := Vector3(float(player.get("x", 0)), float(player.get("y", 0.5)), float(player.get("z", 0)))
		if avatar == null:
			avatar = AvatarRig.build()
			add_child(avatar)
			var label := Label3D.new()
			label.name = "Name"
			label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
			label.position = Vector3(0, 0.8, 0)
			label.font_size = 48
			label.pixel_size = 0.0018
			label.outline_size = 12
			label.outline_modulate = Color(0.02, 0.01, 0.06, 1)
			label.modulate = Color(0.53, 0.84, 0.66, 1)
			avatar.add_child(label)
			avatars[session_id] = avatar
			avatar.position = target
		avatar_targets[session_id] = target
		avatar.rotation.y = PI + float(player.get("yaw", 0))
		var alive := bool(player.get("alive", true))
		avatar.visible = alive
		var name_label := avatar.get_node_or_null("Name") as Label3D
		if name_label != null:
			name_label.text = "%s  %d%%" % [str(player.get("name", "Player")), int(player.get("health", 100))]
	for session_id in avatars.keys():
		if not seen.has(str(session_id)):
			avatars[session_id].queue_free()
			avatars.erase(session_id)
			avatar_targets.erase(session_id)


## Read the local input once per fixed physics tick: Godot's get_vector gives moveX/moveZ (forward is negative Z).
func _physics_process(_delta: float) -> void:
	if not joined or room == null or local_player == null or not prediction_ready:
		return
	if not was_alive or local_player.server_dead:
		return
	var command: Dictionary = local_player.read_move_command()
	input_seq += 1
	command["seq"] = input_seq
	pending_inputs.append(command)
	if pending_inputs.size() > 90:
		pending_inputs.pop_front()
	predicted_state = Movement.apply_movement(predicted_state, command, Movement.DT)
	_apply_predicted()
	room.send_message("input", command)


func send_fire(direction: Vector3, weapon: int) -> void:
	if not joined or room == null or direction.length() < 0.001:
		return
	room.send_message("fire", {"x": direction.x, "y": direction.y, "z": direction.z, "weapon": weapon})


func _on_combat(data: Variant) -> void:
	if room == null or typeof(data) != TYPE_DICTIONARY:
		return
	var kind := str(data.get("kind", ""))
	if (kind == "hit" or kind == "kill") and str(data.get("by", "")) == str(room.get_session_id()):
		if local_player != null and local_player.has_method("show_hit_confirmation"):
			local_player.show_hit_confirmation(kind == "kill")


func _process(delta: float) -> void:
	# Smooth between 60 Hz snapshots; a new avatar starts on its target and does not fly in from the origin.
	var weight := clampf(delta * 15.0, 0.0, 1.0)
	for session_id in avatars.keys():
		var avatar: Node3D = avatars.get(session_id)
		var target: Variant = avatar_targets.get(session_id)
		if avatar != null and target != null:
			avatar.position = avatar.position.lerp(target, weight)


func _on_error(code: int, message: String) -> void:
	print("Creaton: room error ", code, ": ", message)


func _on_left(_code: int, _reason: String) -> void:
	for avatar in avatars.values():
		avatar.queue_free()
	avatars.clear()
	avatar_targets.clear()
	pending_inputs.clear()
	prediction_ready = false


func _exit_tree() -> void:
	if room != null:
		room.leave()
