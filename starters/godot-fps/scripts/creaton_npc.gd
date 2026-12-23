extends Area3D
## A friendly Creaton NPC: the same VRM avatar, facing the player. Shoot it to test hits; it respawns after a moment.

const AvatarRig = preload("res://scripts/creaton_avatar.gd")
const RESPAWN_SECONDS := 2.0

var player: Node3D
var avatar: Node3D
var label: Label3D
var hit_shape: CollisionShape3D
var health := 100
var base_y := 0.5
var time := 0.0
var respawning := false


func _ready() -> void:
	player = get_parent().get_node_or_null("Player")
	base_y = position.y

	avatar = AvatarRig.build()
	add_child(avatar)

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
	time += delta
	position.y = base_y + sin(time * 2.0) * 0.04
	if player != null:
		look_at(player.position + Vector3(0, 0.8, 0), Vector3.UP, true)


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
