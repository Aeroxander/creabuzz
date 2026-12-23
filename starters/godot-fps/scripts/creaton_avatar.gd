extends RefCounted
## The Creaton VRM avatar, scaled from its 0.645 m source to roughly 1.75 m.
## Godot imports the VRM container once it is named .glb; the .vrm file stays as the canonical asset.

const SCENE = preload("res://assets/creaton/creaton-avatar.glb")
const SCALE := 2.7
const FOOT_OFFSET := -0.5

static func build() -> Node3D:
	var avatar := SCENE.instantiate() as Node3D
	avatar.scale = Vector3.ONE * SCALE
	avatar.position = Vector3(0, FOOT_OFFSET, 0)
	avatar.rotation.y = PI
	return avatar
