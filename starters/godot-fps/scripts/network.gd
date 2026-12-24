extends Node
## Joins the Colyseus room named by the Play frame URL and synchronises player positions and server-owned combat.
## Remote players are drawn with the Creaton VRM. The local NPC and its enemies remain local single-player targets.

const AvatarRig = preload("res://scripts/creaton_avatar.gd")
const SEND_INTERVAL := 1.0 / 60.0

var client: Colyseus.Client
var room: Colyseus.Room
var joined := false
var avatars: Dictionary = {}
var local_player: Node3D
var send_accum := 0.0
var own_spawned := false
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


func _on_state_changed() -> void:
	if room == null:
		return
	var state: Variant = room.get_state()
	if typeof(state) != TYPE_DICTIONARY:
		return
	var players: Variant = state.get("players", {})
	if typeof(players) != TYPE_DICTIONARY:
		return
	var own: Variant = players.get(room.get_session_id())
	if own != null and typeof(own) == TYPE_DICTIONARY:
		if not own_spawned:
			own_spawned = true
			local_player.global_position = Vector3(float(own.get("x", 0)), float(own.get("y", -0.05)), float(own.get("z", 0)))
			local_player.velocity = Vector3.ZERO
		var own_alive := bool(own.get("alive", true))
		if local_player.has_method("apply_server_state"):
			local_player.apply_server_state(int(own.get("health", 100)), int(own.get("score", 0)), own_alive)
		if own_alive and not was_alive:
			local_player.teleport(Vector3(float(own.get("x", 0)), float(own.get("y", 0.5)), float(own.get("z", 0))))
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
		var alive := bool(player.get("alive", true))
		avatar.visible = alive
		avatar.position = Vector3(float(player.get("x", 0)), float(player.get("y", 0.5)), float(player.get("z", 0)))
		avatar.rotation.y = PI + float(player.get("yaw", 0))
		var name_label := avatar.get_node_or_null("Name") as Label3D
		if name_label != null:
			name_label.text = "%s  %d%%" % [str(player.get("name", "Player")), int(player.get("health", 100))]
	for session_id in avatars.keys():
		if not seen.has(str(session_id)):
			avatars[session_id].queue_free()
			avatars.erase(session_id)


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
	if not joined or room == null or local_player == null:
		return
	send_accum += delta
	if send_accum < SEND_INTERVAL:
		return
	send_accum = 0.0
	var pos: Vector3 = local_player.global_position
	room.send_message("move", {"x": pos.x, "y": pos.y, "z": pos.z, "yaw": local_player.rotation.y})


func _on_error(code: int, message: String) -> void:
	print("Creaton: room error ", code, ": ", message)


func _on_left(_code: int, _reason: String) -> void:
	for avatar in avatars.values():
		avatar.queue_free()
	avatars.clear()


func _exit_tree() -> void:
	if room != null:
		room.leave()
