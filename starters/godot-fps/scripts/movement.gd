extends RefCounted
## Deterministic movement rules mirrored from server/movement.js. Keep constants and operation order identical.

const TICK_RATE := 60
const DT := 1.0 / 60.0
const MOVE_SPEED := 5.0
const PLAYER_RADIUS := 0.42
const WORLD_HALF := 10.0
const FLOOR_Y := 0.0
const GRAVITY := 20.0
const JUMP_SPEED := 8.0
const MAX_JUMPS := 2
## Footprints of the main scene's low/high walls, in world XZ.
const OBSTACLES := [
	{"x": -1.92, "z": -6.9, "hx": 1.25, "hz": 0.45},
	{"x": 6.08, "z": 6.6, "hx": 1.25, "hz": 0.45},
	{"x": -5.5, "z": 4.0, "hx": 1.25, "hz": 0.45},
	{"x": 11.5, "z": -5.5, "hx": 1.25, "hz": 0.45},
]


## Push the player circle out of every obstacle and keep it inside the arena. Returns (x, z).
static func resolve_position(x: float, z: float) -> Vector2:
	var limit := WORLD_HALF - PLAYER_RADIUS
	var px := clampf(x, -limit, limit)
	var pz := clampf(z, -limit, limit)
	for _pass in range(3):
		for box in OBSTACLES:
			var min_x: float = box.x - box.hx
			var max_x: float = box.x + box.hx
			var min_z: float = box.z - box.hz
			var max_z: float = box.z + box.hz
			var nearest_x := clampf(px, min_x, max_x)
			var nearest_z := clampf(pz, min_z, max_z)
			var dx := px - nearest_x
			var dz := pz - nearest_z
			var d2 := dx * dx + dz * dz
			if d2 >= PLAYER_RADIUS * PLAYER_RADIUS:
				continue
			if d2 > 1e-10:
				var d := sqrt(d2)
				px = nearest_x + (dx / d) * PLAYER_RADIUS
				pz = nearest_z + (dz / d) * PLAYER_RADIUS
			else:
				var left := px - min_x
				var right := max_x - px
				var top := pz - min_z
				var bottom := max_z - pz
				var side := minf(minf(left, right), minf(top, bottom))
				if side == left:
					px = min_x - PLAYER_RADIUS
				elif side == right:
					px = max_x + PLAYER_RADIUS
				elif side == top:
					pz = min_z - PLAYER_RADIUS
				else:
					pz = max_z + PLAYER_RADIUS
		px = clampf(px, -limit, limit)
		pz = clampf(pz, -limit, limit)
	return Vector2(px, pz)


## Apply one fixed-tick input to a player body: {x, y, z, yaw, vy, jumps}. Mutates and returns it.
static func apply_movement(player: Dictionary, command: Dictionary, dt: float = DT) -> Dictionary:
	var yaw: float = float(command.get("yaw", player.get("yaw", 0.0)))
	player["yaw"] = yaw
	var move_x := clampf(float(command.get("moveX", 0.0)), -1.0, 1.0)
	var move_z := clampf(float(command.get("moveZ", 0.0)), -1.0, 1.0)
	var length := sqrt(move_x * move_x + move_z * move_z)
	if length > 1.0:
		move_x /= length
		move_z /= length
	var sin_yaw := sin(yaw)
	var cos_yaw := cos(yaw)
	var resolved := resolve_position(
		float(player.get("x", 0.0)) + (cos_yaw * move_x + sin_yaw * move_z) * MOVE_SPEED * dt,
		float(player.get("z", 0.0)) + (-sin_yaw * move_x + cos_yaw * move_z) * MOVE_SPEED * dt,
	)
	player["x"] = resolved.x
	player["z"] = resolved.y

	var y := float(player.get("y", FLOOR_Y))
	var vy := float(player.get("vy", 0.0))
	var jumps := int(player.get("jumps", MAX_JUMPS))
	if y <= FLOOR_Y + 0.0001 and vy <= 0.0:
		y = FLOOR_Y
		vy = 0.0
		jumps = MAX_JUMPS
	if bool(command.get("jump", false)) and jumps > 0:
		vy = JUMP_SPEED
		jumps -= 1
	vy -= GRAVITY * dt
	y += vy * dt
	if y <= FLOOR_Y:
		y = FLOOR_Y
		vy = 0.0
		jumps = MAX_JUMPS
	player["y"] = y
	player["vy"] = vy
	player["jumps"] = jumps
	return player


## Sky Run movement: same walk/jump constants, but only generated platform tops are ground.
static func apply_sky_movement(player: Dictionary, command: Dictionary, platforms: Array, dt: float = DT) -> Dictionary:
	var yaw: float = float(command.get("yaw", player.get("yaw", 0.0)))
	player["yaw"] = yaw
	var move_x := clampf(float(command.get("moveX", 0.0)), -1.0, 1.0)
	var move_z := clampf(float(command.get("moveZ", 0.0)), -1.0, 1.0)
	var length := sqrt(move_x * move_x + move_z * move_z)
	if length > 1.0:
		move_x /= length
		move_z /= length
	var yaw_sin := sin(yaw)
	var yaw_cos := cos(yaw)
	var x := clampf(float(player.get("x", 0.0)) + (yaw_cos * move_x + yaw_sin * move_z) * MOVE_SPEED * dt, -60.0, 60.0)
	var z := clampf(float(player.get("z", 0.0)) + (-yaw_sin * move_x + yaw_cos * move_z) * MOVE_SPEED * dt, -60.0, 60.0)
	var y := float(player.get("y", FLOOR_Y))
	var vy := float(player.get("vy", 0.0))
	var jumps := int(player.get("jumps", MAX_JUMPS))
	if bool(command.get("jump", false)) and jumps > 0:
		vy = JUMP_SPEED
		jumps -= 1
	vy -= GRAVITY * dt
	y += vy * dt
	var previous_y := float(player.get("y", FLOOR_Y))
	for platform in platforms:
		var px := float(platform.get("x", 0.0))
		var pz := float(platform.get("z", 0.0))
		var half_w := float(platform.get("w", 3.0)) * 0.5
		var half_d := float(platform.get("d", 3.0)) * 0.5
		if absf(x - px) > half_w or absf(z - pz) > half_d:
			continue
		var top := float(platform.get("y", 0.0))
		if previous_y >= top - 0.2 and y <= top and vy <= 0.0:
			y = top
			vy = 0.0
			jumps = MAX_JUMPS
			var platform_id := int(platform.get("id", 0))
			player["platform"] = platform_id
			if platform_id > int(player.get("maxPlatform", 0)):
				player["maxPlatform"] = platform_id
				player["score"] = int(player.get("score", 0)) + 1
			break
	var fallback := {}
	for platform in platforms:
		if int(platform.get("id", 0)) == int(player.get("platform", 0)):
			fallback = platform
			break
	if fallback.is_empty() and not platforms.is_empty():
		fallback = platforms[0]
	if not fallback.is_empty() and y < float(fallback.get("y", FLOOR_Y)) - 8.0:
		x = float(fallback.get("x", 0.0))
		y = float(fallback.get("y", FLOOR_Y))
		z = float(fallback.get("z", 0.0))
		vy = 0.0
		jumps = MAX_JUMPS
	player["x"] = x
	player["y"] = y
	player["z"] = z
	player["vy"] = vy
	player["jumps"] = jumps
	return player
