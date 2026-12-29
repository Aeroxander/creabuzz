// views.js — clean-background studio turnaround for an HM chibi GLB (Baku,
// preview only; PNGs only). Renders front, three-quarter, side and back views
// at the rest pose in the Idle clip, so silhouettes and outfits can be checked
// (and shipped as previews) without the garden stage.
//
//   ba --session hm-characters-views-<id> script scripts/world-assets/hm-characters/views.js \
//      --root . --module_paths scripts/world-assets --timeout_ms 900000 \
//      --params '{"glb":"<abs>/farmer.glb","outDir":"<abs>/studio/farmer","character":"farmer","rig":"FarmerRig","body":"FarmerBody"}'
import bpy from 'bpy';
import { sky, sun, ground, colorManagement, renderSettings } from '../spike/lib/stage.js';

const GLB = params.glb;
const OUT = params.outDir;
const CHAR = params.character;
const RIG = params.rig;
const BODY = params.body;

const imported = bpy.ops.import_scene.gltf({ filepath: GLB });
const armature = bpy.data.objects.get(RIG);
const body = bpy.data.objects.get(BODY);
if (!armature || !body) throw new Error(`expected the GLB to import as ${RIG} (armature) + ${BODY} (skinned mesh)`);

const clipNames = ['Idle', 'Walk', 'Run', 'Jump', 'Use'];
const actions = Array.from(bpy.data.actions).map((a) => a.name);
const bones = armature.data?.bones ? Array.from(armature.data.bones).map((b) => b.name) : [];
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

// Neutral studio backdrop, soft key + fill.
sky({ horizon: '#8E99A6', zenith: '#5C6672', strength: 0.4 });
sun({ energy: 2.1, hex: '#FFF3DF', rotation: [0.95, 0, -0.55], angle: 0.2 });
sun({ energy: 0.5, hex: '#D6E2FF', rotation: [1.0, 0, 1.15], angle: 0.4, shadow: false, name: 'Studio_Fill' });
sun({ energy: 0.35, hex: '#FFE9CF', rotation: [0.7, 0, 2.4], angle: 0.5, shadow: false, name: 'Studio_Rim' });
ground({ hex: '#77808B', size: 80, roughness: 0.92 });
colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });

const VIEWS = {
  front: { location: [0, -3.3, 1.32], target: [0, 0, 0.7], lens: 70 },
  threeq: { location: [2.0, -2.85, 1.55], target: [0, 0, 0.7], lens: 70 },
  side: { location: [3.3, 0.0, 1.42], target: [0, 0, 0.7], lens: 70 },
  back: { location: [0, 3.3, 1.42], target: [0, 0, 0.7], lens: 70 },
};

const renders = [];
for (const [name, view] of Object.entries(VIEWS)) {
  renderSettings({ width: 640, height: 800, samples: 40 });
  const shot = await ba.render.frame({ path: `${OUT}/${CHAR}-${name}.png`, view, attach: 'none' });
  renders.push({ view: name, file: `${CHAR}-${name}.png`, width: shot.width, height: shot.height, engine: shot.engine, samples: shot.samples, device: shot.device, warnings: shot.warnings });
}

return {
  character: CHAR,
  glb: GLB,
  imported: String(imported),
  armature: { object: armature.name, boneCount: bones.length, bones },
  mesh: { object: body.name },
  actions,
  clips: clipNames,
  renders,
};
