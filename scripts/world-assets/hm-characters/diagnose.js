// diagnose.js — developer diagnostic (Baku, preview only, never exported).
//
// Imports a GLB, replaces each material with a flat emission of its base colour
// and renders near-orthographic front / three-quarter / back views on a neutral
// backdrop. Because every pixel then carries its material's exact sRGB colour,
// a palette-matching pass (see README "Checking without eyes") can verify where
// each material actually lands (hat, eyes, bib, straps, boots, ...).
//
//   ba --session hm-characters-diag script scripts/world-assets/hm-characters/diagnose.js \
//      --root . --module_paths scripts/world-assets --timeout_ms 900000 \
//      --params '{"glb":"<abs>/farmer.glb","outDir":"<abs>/diag","character":"farmer","rig":"FarmerRig","body":"FarmerBody"}'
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
if (!armature || !body) throw new Error(`expected ${RIG} + ${BODY} in ${GLB}`);

const animation = armature.animation_data;
if (animation) {
  for (const track of Array.from(animation.nla_tracks)) track.mute = true;
  const idle = bpy.data.actions.get('Idle');
  if (idle) {
    animation.action = idle;
    bpy.context.scene.frame_set(Math.round(idle.frame_range[0]));
  }
}
const helper = bpy.data.objects.get('Icosphere');
if (helper) helper.hide_render = true;

// Replace Principled materials with flat emission of their base colour.
const materials = [];
for (const mat of body.data.materials) {
  if (!mat.use_nodes || !mat.node_tree) continue;
  const nt = mat.node_tree;
  const bsdf = Array.from(nt.nodes).find((n) => n.type === 'BSDF_PRINCIPLED');
  if (!bsdf) continue;
  const col = Array.from(bsdf.inputs['Base Color'].default_value).slice(0, 3);
  materials.push({ name: mat.name, linear: col.map((v) => Number(v.toFixed(6))) });
  nt.nodes.clear();
  const out = nt.nodes.new('ShaderNodeOutputMaterial');
  const em = nt.nodes.new('ShaderNodeEmission');
  em.inputs['Color'].default_value = [col[0], col[1], col[2], 1];
  em.inputs['Strength'].default_value = 1.0;
  nt.links.new(em.outputs['Emission'], out.inputs['Surface']);
}

// Flat grey world, no shadows, no ground texture; emission ignores lights.
sky({ horizon: '#808080', zenith: '#808080', strength: 0.0 });
sun({ energy: 0.0, hex: '#FFFFFF', rotation: [0.95, 0, -0.55], angle: 0.2, shadow: false, name: 'Diag_Off' });
ground({ hex: '#808080', size: 80, roughness: 1.0 });
colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });

// Narrow vertical FOV from far away ≈ orthographic; 1.65 m tall frame.
const VIEWS = {
  front: { location: [0, -9.0, 0.7], target: [0, 0, 0.7] },
  threeq: { location: [5.2, -7.35, 1.2], target: [0, 0, 0.7] },
  back: { location: [0, 9.0, 0.7], target: [0, 0, 0.7] },
  side: { location: [9.0, 0, 0.7], target: [0, 0, 0.7] },
};

const renders = [];
for (const [name, base] of Object.entries(VIEWS)) {
  renderSettings({ width: 800, height: 1000, samples: 8 });
  const view = { ...base, fov_v: 10.5 };
  const shot = await ba.render.frame({ path: `${OUT}/${CHAR}-${name}-flat.png`, view, attach: 'none' });
  renders.push({ view: name, file: `${CHAR}-${name}-flat.png`, width: shot.width, height: shot.height });
}

return { character: CHAR, glb: GLB, materials, renders, imported: String(imported) };
