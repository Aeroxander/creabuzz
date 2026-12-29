// views.js — clean studio turnaround for a farm-animal GLB (Baku, preview only;
// PNGs only). Front / three-quarter / side / back views in the Idle pose at
// t = 0, framed to the animal's height so the four species share one sheet.
//
//   ba --session hm-animals-views script scripts/world-assets/hm-animals/views.js \
//      --root . --module_paths scripts/world-assets --timeout_ms 900000 \
//      --params '{"glb":"<abs>/dog.glb","outDir":"<abs>/studio/dog","animal":"dog","rig":"DogRig","body":"DogBody","height":0.74}'
import bpy from 'bpy';
import { sky, sun, ground, colorManagement, renderSettings } from '../spike/lib/stage.js';

const GLB = params.glb;
const OUT = params.outDir;
const ANIMAL = params.animal;
const RIG = params.rig;
const BODY = params.body;
const H = params.height ?? 0.75;

const imported = bpy.ops.import_scene.gltf({ filepath: GLB });
const armature = bpy.data.objects.get(RIG);
const body = bpy.data.objects.get(BODY);
if (!armature || !body) throw new Error(`expected the GLB to import as ${RIG} (armature) + ${BODY} (skinned mesh)`);

const actions = Array.from(bpy.data.actions).map((a) => a.name);
const animation = armature.animation_data;
if (animation) {
  for (const track of Array.from(animation.nla_tracks)) track.mute = true;
  const idle = bpy.data.actions.get('Idle');
  if (!idle) throw new Error('imported GLB has no action named Idle');
  animation.action = idle;
  bpy.context.scene.frame_set(Math.round(idle.frame_range[0]));
}
const helper = bpy.data.objects.get('Icosphere');
if (helper) helper.hide_render = true;

// Neutral studio backdrop, soft key + fill + rim.
sky({ horizon: '#8E99A6', zenith: '#5C6672', strength: 0.4 });
sun({ energy: 2.1, hex: '#FFF3DF', rotation: [0.95, 0, -0.55], angle: 0.2 });
sun({ energy: 0.5, hex: '#D6E2FF', rotation: [1.0, 0, 1.15], angle: 0.4, shadow: false, name: 'Studio_Fill' });
sun({ energy: 0.35, hex: '#FFE9CF', rotation: [0.7, 0, 2.4], angle: 0.5, shadow: false, name: 'Studio_Rim' });
ground({ hex: '#77808B', size: 80, roughness: 0.92 });
colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });

// 640x800 portrait, lens 70: frame height = 1.62 x animal height.
const target = [0, 0, 0.5 * H];
const dist = (1.62 * H) / (2 * Math.tan(Math.atan(18 / 0.8 / 70)));
const elevation = 0.16 * dist + 0.05 * H;
const DIRS = {
  front: [0, -1],
  threeq: [0.62, -0.78],
  side: [1, 0],
  back: [0, 1],
};

const renders = [];
for (const [name, [dx, dy]] of Object.entries(DIRS)) {
  renderSettings({ width: 640, height: 800, samples: 32 });
  const view = { location: [target[0] + dx * dist, target[1] + dy * dist, target[2] + elevation], target, lens: 70 };
  const shot = await ba.render.frame({ path: `${OUT}/${ANIMAL}-${name}.png`, view, attach: 'none' });
  renders.push({ view: name, file: `${ANIMAL}-${name}.png`, width: shot.width, height: shot.height, engine: shot.engine, samples: shot.samples, device: shot.device, warnings: shot.warnings });
}

return {
  animal: ANIMAL,
  glb: GLB,
  imported: String(imported),
  armature: { object: armature.name, boneCount: armature.data?.bones ? armature.data.bones.length : null, bones: armature.data?.bones ? Array.from(armature.data.bones).map((b) => b.name) : [] },
  mesh: { object: body.name },
  actions,
  clips: ['Idle'],
  renders,
};
