extends Node
## Joins the Colyseus room named by the Play frame URL and synchronises player positions.
## Remote players are drawn with the Creaton VRM. Enemies and weapon hits remain local in this starter.

const AvatarRig = preload("res://scripts/creaton_avatar.gd")
const SEND_INTERVAL := 0.05

var client: Colyseus.Client
var room: Colyseus.Room
var joined := false
var avatars: Dictionary = {}
var local_player: Node3D
var send_accum := 0.0


func _ready() -> void:
	local_player = get_parent().get_node_or_null("Player")
	var endpoint := _query("creatonMatchEndpoint")
	var room_id := _query("creatonMatchRoom")
	var ticket := _query("creatonMatchTicket")
	if endpoint == "" or room_id == "" or ticket == "":
		return
	client = Colyseus.Client.new(endpoint)
	client.auth.set_token(ticket)
	room = client.join_by_id(room_id)
	room.joined.connect(_on_joined)
	room.state_changed.connect(_on_state_changed)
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


func _on_state_changed() -> void:
	if room == null:
		return
	var state: Variant = room.get_state()
	if typeof(state) != TYPE_DICTIONARY:
		return
	var players: Variant = state.get("players", {})
	if typeof(players) != TYPE_DICTIONARY:
		return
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
			avatars[session_id] = avatar
		avatar.position = Vector3(float(player.get("x", 0)), float(player.get("y", 0.5)) - 0.5, float(player.get("z", 0)))
		avatar.rotation.y = PI + float(player.get("yaw", 0))
	for session_id in avatars.keys():
		if not seen.has(str(session_id)):
			avatars[session_id].queue_free()
			avatars.erase(session_id)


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
	push_warning("Colyseus room error %s: %s" % [code, message])


func _on_left(_code: int, _reason: String) -> void:
	for avatar in avatars.values():
		avatar.queue_free()
	avatars.clear()


func _exit_tree() -> void:
	if room != null:
		room.leave()
