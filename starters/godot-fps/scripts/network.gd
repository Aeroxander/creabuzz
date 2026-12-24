extends Node
## Joins the Colyseus room named by the Play frame URL, predicts movement locally from sequenced inputs, reconciles
## against the server's authoritative state, and smooths the other players' VRM avatars.
##
## The server owns the movement step (server/movement.js); this file mirrors it through scripts/movement.gd.
## Remote players are drawn with the Creaton VRM. The arena hides local Kenney enemies once a match joins; Sky Run adds server-owned platforms and enemies.

const AvatarRig = preload("res://scripts/creaton_avatar.gd")
const Movement = preload("res://scripts/movement.gd")
const SkyEnemyScene = preload("res://models/enemy-flying.glb")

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
var server_tick := 0
var mode := 0
var sky_platforms: Array = []
var sky_root: Node3D
var sky_platform_nodes: Dictionary = {}
var sky_enemy_nodes: Dictionary = {}
var scoreboard: Label
var mode_hint: Label
var mode_button: Button
var damage_flash: ColorRect


func _ready() -> void:
	local_player = get_parent().get_node_or_null("Player")
	var hud := get_parent().get_node_or_null("HUD")
	if hud != null:
		scoreboard = Label.new()
		scoreboard.anchors_preset = Control.PRESET_TOP_RIGHT
		scoreboard.offset_left = -360
		scoreboard.offset_top = 16
		scoreboard.offset_right = -16
		scoreboard.offset_bottom = 260
		scoreboard.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
		scoreboard.add_theme_font_size_override("font_size", 20)
		scoreboard.visible = false
		hud.add_child(scoreboard)
		mode_hint = Label.new()
		mode_hint.text = "Sky Run (default) — Arena"
		mode_hint.position = Vector2(16, 16)
		mode_hint.add_theme_font_size_override("font_size", 14)
		mode_hint.modulate = Color(1, 1, 1, 0.72)
		hud.add_child(mode_hint)
		mode_button = Button.new()
		mode_button.text = "Arena / Sky Run"
		mode_button.position = Vector2(16, 40)
		mode_button.focus_mode = Control.FOCUS_NONE
		mode_button.pressed.connect(_on_mode_button)
		hud.add_child(mode_button)
		damage_flash = ColorRect.new()
		damage_flash.color = Color(1.0, 0.1, 0.12, 0.0)
		damage_flash.mouse_filter = Control.MOUSE_FILTER_IGNORE
		damage_flash.set_anchors_preset(Control.PRESET_FULL_RECT)
		hud.add_child(damage_flash)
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
	room.message_received.connect(_on_message)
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
	# Kenney's local enemies are single-player practice; a Play room uses server-owned PvP instead.
	var enemies := get_parent().get_node_or_null("Enemies")
	if enemies != null:
		enemies.queue_free()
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
		"platform": int(own.get("platform", 0)),
		"maxPlatform": int(own.get("maxPlatform", 0)),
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
	server_tick = int(state.get("tick", 0))
	mode = int(state.get("mode", 0))
	var platforms_value: Variant = state.get("platforms", [])
	sky_platforms = platforms_value if typeof(platforms_value) == TYPE_ARRAY else []
	_update_sky(mode, state.get("enemies", {}))
	if scoreboard != null:
		scoreboard.visible = mode == 1
		scoreboard.text = _scoreboard_text(players) if mode == 1 else ""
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
				if mode == 1:
					predicted_state = Movement.apply_sky_movement(predicted_state, command, sky_platforms, Movement.DT)
				else:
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
	if mode == 1:
		predicted_state = Movement.apply_sky_movement(predicted_state, command, sky_platforms, Movement.DT)
	else:
		predicted_state = Movement.apply_movement(predicted_state, command, Movement.DT)
	_apply_predicted()
	room.send_message("input", command)


func _scoreboard_text(players: Dictionary) -> String:
	var rows: Array = []
	for session_id in players.keys():
		var player: Variant = players[session_id]
		if typeof(player) == TYPE_DICTIONARY:
			rows.append({"name": str(player.get("name", "Player")), "score": int(player.get("score", 0)), "platform": int(player.get("maxPlatform", 0))})
	rows.sort_custom(func(a, b): return int(a.score) > int(b.score))
	var lines := PackedStringArray(["SKY RUN — SCOREBOARD"])
	for row in rows.slice(0, 8):
		lines.append("%s  %d pts  ·  platform %d" % [row.name, row.score, row.platform])
	return "\n".join(lines)


func _update_sky(next_mode: int, enemies_value: Variant) -> void:
	var level := get_parent().get_node_or_null("Level")
	if level != null:
		level.visible = next_mode == 0
	if next_mode != 1:
		if sky_root != null:
			sky_root.visible = false
		return
	if sky_root == null:
		sky_root = Node3D.new()
		sky_root.name = "SkyPlatforms"
		add_child(sky_root)
	sky_root.visible = true
	var seen_platforms: Dictionary = {}
	for platform in sky_platforms:
		if typeof(platform) != TYPE_DICTIONARY:
			continue
		var id := int(platform.get("id", 0))
		seen_platforms[id] = true
		var mesh_node: MeshInstance3D = sky_platform_nodes.get(id)
		if mesh_node == null:
			mesh_node = MeshInstance3D.new()
			var box := BoxMesh.new()
			mesh_node.mesh = box
			var platform_material := StandardMaterial3D.new()
			platform_material.albedo_color = Color(0.32, 0.58, 0.42) if id % 2 == 0 else Color(0.45, 0.36, 0.7)
			platform_material.roughness = 0.9
			mesh_node.material_override = platform_material
			sky_root.add_child(mesh_node)
			sky_platform_nodes[id] = mesh_node
		var box_mesh := mesh_node.mesh as BoxMesh
		box_mesh.size = Vector3(float(platform.get("w", 3.0)), 0.3, float(platform.get("d", 3.0)))
		mesh_node.position = Vector3(float(platform.get("x", 0.0)), float(platform.get("y", 0.0)) - 0.15, float(platform.get("z", 0.0)))
	for id in sky_platform_nodes.keys():
		if not seen_platforms.has(id):
			sky_platform_nodes[id].queue_free()
			sky_platform_nodes.erase(id)
	var enemies: Dictionary = enemies_value if typeof(enemies_value) == TYPE_DICTIONARY else {}
	var seen_enemies: Dictionary = {}
	for enemy_id in enemies.keys():
		var enemy: Variant = enemies[enemy_id]
		if typeof(enemy) != TYPE_DICTIONARY:
			continue
		seen_enemies[str(enemy_id)] = true
		var enemy_node: Node3D = sky_enemy_nodes.get(enemy_id)
		if enemy_node == null:
			enemy_node = SkyEnemyScene.instantiate() as Node3D
			sky_root.add_child(enemy_node)
			sky_enemy_nodes[enemy_id] = enemy_node
		enemy_node.position = Vector3(float(enemy.get("x", 0)), float(enemy.get("y", 1)) + sin(Time.get_ticks_msec() / 420.0 + float(enemy.get("z", 0))) * 0.12, float(enemy.get("z", 0)))
		enemy_node.rotation.y = float(enemy.get("yaw", 0))
	for enemy_id in sky_enemy_nodes.keys():
		if not seen_enemies.has(str(enemy_id)):
			sky_enemy_nodes[enemy_id].queue_free()
			sky_enemy_nodes.erase(enemy_id)


func send_fire(direction: Vector3, weapon: int) -> void:
	if not joined or room == null or direction.length() < 0.001:
		return
	room.send_message("fire", {"x": direction.x, "y": direction.y, "z": direction.z, "weapon": weapon, "viewTick": server_tick})


func _on_message(type: Variant, data: Variant) -> void:
	match str(type):
		"combat":
			_on_combat(data)
		"shot":
			_on_shot(data)


func _on_combat(data: Variant) -> void:
	if room == null or typeof(data) != TYPE_DICTIONARY:
		return
	var kind := str(data.get("kind", ""))
	if (kind == "hit" or kind == "kill") and str(data.get("by", "")) == str(room.get_session_id()):
		if local_player != null and local_player.has_method("show_hit_confirmation"):
			local_player.show_hit_confirmation(kind == "kill")
	if kind == "enemy_hit" and str(data.get("target", "")) == str(room.get_session_id()) and damage_flash != null:
		damage_flash.color = Color(1.0, 0.1, 0.12, 0.28)
		create_tween().tween_property(damage_flash, "color", Color(1.0, 0.1, 0.12, 0.0), 0.35)


func _input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo and (event.keycode == KEY_G or event.physical_keycode == KEY_G) and joined and room != null:
		_toggle_mode()
		get_viewport().set_input_as_handled()


func _on_mode_button() -> void:
	_toggle_mode()


func _toggle_mode() -> void:
	if joined and room != null:
		room.send_message("mode", {"mode": 1 - mode})


func _process(delta: float) -> void:
	# Smooth between 60 Hz snapshots; a new avatar starts on its target and does not fly in from the origin.
	var weight := clampf(delta * 15.0, 0.0, 1.0)
	for session_id in avatars.keys():
		var avatar: Node3D = avatars.get(session_id)
		var target: Variant = avatar_targets.get(session_id)
		if avatar != null and target != null:
			avatar.position = avatar.position.lerp(target, weight)



## Every accepted shot is broadcast by the server with its clipped world endpoint; draw a short laser trace.
func _on_shot(data: Variant) -> void:
	if typeof(data) != TYPE_DICTIONARY:
		return
	var from := Vector3(float(data.get("ox", 0)), float(data.get("oy", 0)), float(data.get("oz", 0)))
	var to := Vector3(float(data.get("ex", 0)), float(data.get("ey", 0)), float(data.get("ez", 0)))
	var distance := from.distance_to(to)
	if distance < 0.05:
		return
	var enemy_shot := str(data.get("by", "")).begins_with("e")
	var tracer := MeshInstance3D.new()
	var box := BoxMesh.new()
	box.size = Vector3(0.10 if enemy_shot else 0.05, 0.10 if enemy_shot else 0.05, distance)
	tracer.mesh = box
	var material := StandardMaterial3D.new()
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	material.albedo_color = Color(1.0, 0.25, 0.22) if enemy_shot else Color(1.0, 0.82, 0.35)
	material.emission_enabled = true
	material.emission = Color(1.0, 0.18, 0.12) if enemy_shot else Color(1.0, 0.62, 0.2)
	material.emission_energy_multiplier = 3.0
	tracer.material_override = material
	tracer.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(tracer)
	tracer.global_position = (from + to) * 0.5
	var forward := (to - from).normalized()
	var up_axis := Vector3.UP if absf(forward.dot(Vector3.UP)) < 0.98 else Vector3.RIGHT
	tracer.look_at(to, up_axis)
	get_tree().create_timer(0.32 if enemy_shot else 0.18).timeout.connect(tracer.queue_free)
	if enemy_shot:
		var flash := MeshInstance3D.new()
		var flash_mesh := SphereMesh.new()
		flash_mesh.radius = 0.24
		flash_mesh.height = 0.48
		flash.mesh = flash_mesh
		var flash_material := StandardMaterial3D.new()
		flash_material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		flash_material.albedo_color = Color(1.0, 0.55, 0.2)
		flash_material.emission_enabled = true
		flash_material.emission = Color(1.0, 0.35, 0.1)
		flash_material.emission_energy_multiplier = 4.0
		flash.material_override = flash_material
		add_child(flash)
		flash.global_position = from
		get_tree().create_timer(0.14).timeout.connect(flash.queue_free)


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
