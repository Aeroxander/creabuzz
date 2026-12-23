extends Area3D
## A friendly Creaton NPC: the same VRM avatar, facing the player. Shoot it to test hits; it respawns after a moment.

const AvatarRig = preload("res://scripts/creaton_avatar.gd")
const RESPAWN_SECONDS := 2.0

var player: Node3D
var avatar: Node3D
var label: Label3D
var hit_shape: CollisionShape3D
var skeleton: Skeleton3D
var rest_rotations: Dictionary = {}
var health := 100
var base_y := 0.5
var base_z := -1.5
var base_x := 0.0
var walk_min_x := -1.4
var walk_max_x := 1.4
var walk_speed := 0.85
var walk_direction := 1.0
var walk_phase := 0.0
var time := 0.0
var respawning := false


func _ready() -> void:
	player = get_parent().get_node_or_null("Player")
	base_y = position.y

	avatar = AvatarRig.build()
	add_child(avatar)
	skeleton = avatar.find_child("Skeleton3D", true, false) as Skeleton3D
	if skeleton != null:
		for bone_name in ["upper_arm.L", "upper_arm.R", "lower_arm.L", "lower_arm.R", "upper_leg.L", "upper_leg.R", "lower_leg.L", "lower_leg.R"]:
			var bone_index := skeleton.find_bone(bone_name)
			if bone_index >= 0:
				rest_rotations[bone_name] = skeleton.get_bone_rest(bone_index).basis.get_rotation_quaternion()

	base_x = position.x
	base_z = position.z
	walk_min_x = base_x - 1.4
	walk_max_x = base_x + 1.4

	hit_shape = CollisionShape3D.new()
	var sphere := SphereShape3D.new()
	sphere.radius = 0.8
	hit_shape.shape = sphere
	hit_shape.position = Vector3(0, 1.0, 0)
	add_child(hit_shape)

	label = Label3D.new()
	label.text = "Creaton NPC"
	label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	label.position = Vector3(0, 2.25, 0)
	label.font_size = 48
	label.pixel_size = 0.0045
	label.outline_size = 12
	label.outline_modulate = Color(0.02, 0.01, 0.06, 1)
	label.modulate = Color(0.53, 0.84, 0.66, 1)
	add_child(label)


func _process(delta: float) -> void:
	if respawning:
		return
	time += delta
	walk_phase += delta * 6.5
	walk_direction = 1.0 if position.x >= walk_max_x else (-1.0 if position.x <= walk_min_x else walk_direction)
	position.x = clamp(position.x + walk_direction * walk_speed * delta, walk_min_x, walk_max_x)
	position.y = base_y + abs(sin(walk_phase)) * 0.025
	position.z = base_z
	# Face the direction of travel (not the player), with the VRM's forward matching the rig.
	var facing := Vector3(walk_direction, 0, 0)
	look_at(position + facing, Vector3.UP, true)
	_animate_walk(sin(walk_phase))


func _animate_walk(cycle: float) -> void:
	if skeleton == null:
		return
	var leg_swing := cycle * 0.55
	var arm_swing := -cycle * 0.5
	var knee_bend: float = maxf(0.0, cycle) * 0.45
	_pose("upper_leg.L", basis_from_x(leg_swing))
	_pose("upper_leg.R", basis_from_x(-leg_swing))
	_pose("lower_leg.L", basis_from_x(-knee_bend))
	_pose("lower_leg.R", basis_from_x(-maxf(0.0, -cycle) * 0.45))
	# The VRM rest pose is a T-pose: first lower each arm, then swing it opposite the leg.
	_pose("upper_arm.L", basis_from_x(arm_swing) * basis_from_z(1.15))
	_pose("upper_arm.R", basis_from_x(-arm_swing) * basis_from_z(-1.15))
	_pose("lower_arm.L", basis_from_x(-0.15))
	_pose("lower_arm.R", basis_from_x(-0.15))


func basis_from_x(angle: float) -> Basis:
	return Basis(Vector3(1, 0, 0), angle)


func basis_from_z(angle: float) -> Basis:
	return Basis(Vector3(0, 0, 1), angle)


func _pose(bone_name: String, delta_basis: Basis) -> void:
	var bone_index := skeleton.find_bone(bone_name)
	if bone_index < 0:
		return
	var rest: Quaternion = rest_rotations.get(bone_name, Quaternion.IDENTITY)
	skeleton.set_bone_pose_rotation(bone_index, rest * delta_basis.get_rotation_quaternion())


func damage(amount: int) -> void:
	if respawning:
		return
	health -= amount
	Audio.play("sounds/enemy_hurt.ogg")
	if health <= 0:
		_destroy()


func _destroy() -> void:
	respawning = true
	Audio.play("sounds/enemy_destroy.ogg")
	avatar.visible = false
	label.visible = false
	hit_shape.disabled = true
	await get_tree().create_timer(RESPAWN_SECONDS).timeout
	if not is_inside_tree():
		return
	health = 100
	avatar.visible = true
	label.visible = true
	hit_shape.disabled = false
	respawning = false
