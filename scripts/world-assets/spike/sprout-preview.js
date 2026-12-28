// sprout-preview.js — optional Baku preview of sprout.glb (not an exporter).
//
// Run (see README.md):
//   ba --session creaton-spike-sprout session.reset --width 1024 --height 768 --samples 32
//   ba --session creaton-spike-sprout script scripts/world-assets/spike/sprout-preview.js \
//      --root . --params '{"outDir":"<abs>/gameweb/public/world-assets/spike","previewDir":"<abs>/gameweb/public/world-assets/spike/previews"}'
//
// Imports the generated GLB with Blender's glTF importer, holds the Idle clip at
// frame 10 (about 0.4 s, a gentle sway) and renders it with preview-only sky,
// suns, grass and stones. It writes no asset files other than the PNG.
import bpy from 'bpy';
import { MeshBuilder, material, rng } from './lib/geo.js';
import { sky, sun, ground, colorManagement, renderSettings } from './lib/stage.js';

const OUT = params.outDir;
const PREV = params.previewDir;
const GLB = params.glb ?? `${OUT}/sprout.glb`;

// ------------------------------------------------------------- import --------
const imported = bpy.ops.import_scene.gltf({ filepath: GLB });
const armature = bpy.data.objects.get('RigRoot');
const body = bpy.data.objects.get('SproutBody');
if (!armature || !body) throw new Error('expected the GLB to import as RigRoot (armature) + SproutBody (skinned mesh)');

const actions = Array.from(bpy.data.actions).map((a) => a.name);
// The glTF importer parks all but the first clip in NLA tracks; mute those and
// hold Idle so the preview pose is unambiguous.
const animation = armature.animation_data;
if (animation) {
  for (const track of Array.from(animation.nla_tracks)) track.mute = true;
  const idle = bpy.data.actions.get('Idle');
  if (idle) animation.action = idle;
}
bpy.context.scene.frame_set(10);
// Import helper geometry (bone custom shape) is not part of the asset's look.
const helper = bpy.data.objects.get('Icosphere');
if (helper) helper.hide_render = true;

// -------------------------------------------------------------- preview ------
sky({ horizon: '#F8E9C9', zenith: '#9FC4E0', strength: 0.95 });
sun({ energy: 3.2, hex: '#FFF2DC', rotation: [0.95, 0, -0.55], angle: 0.12 });
sun({ energy: 0.8, hex: '#CFE0FF', rotation: [1.0, 0, 1.1], angle: 0.3, shadow: false, name: 'Prev_Fill' });
ground({ hex: '#8FA35E', size: 80, roughness: 0.95 });

// Preview-only grass tufts and a few stones, kept away from the character.
material('PrevGrassLight', '#9CAE64', { roughness: 0.97 });
material('PrevGrassDark', '#7F9350', { roughness: 0.97 });
material('PrevStone', '#B3A58E', { roughness: 0.9 });
const prev = new MeshBuilder();
const rnd = rng(31);
for (let i = 0; i < 14; i++) {
  const a = (i / 14) * Math.PI * 2 + 0.35;
  const dist = 0.95 + rnd() * 1.9;
  const r = 0.1 + rnd() * 0.16;
  prev.ico({
    center: [Math.cos(a) * dist, Math.sin(a) * dist, r * 0.3],
    radius: r,
    scale: [1.15, 0.8, 0.55],
    mat: i % 2 === 0 ? 'PrevGrassLight' : 'PrevGrassDark',
    subdiv: 0,
    jitter: 0.18,
    seed: 400 + i,
  });
}
for (const [sx, sy, sr] of [[1.35, -1.15, 0.13], [1.6, -0.9, 0.075], [-1.2, -1.35, 0.1], [-0.6, 1.1, 0.09]]) {
  prev.ico({ center: [sx, sy, sr * 0.32], radius: sr, scale: [1.0, 0.85, 0.58], mat: 'PrevStone', subdiv: 0, jitter: 0.15, seed: 500 + sr * 100 });
}
prev.build('PreviewDressing');

colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });
renderSettings({ width: 1024, height: 768, samples: 48 });
const shot = await ba.render.frame({
  path: `${PREV}/sprout.png`,
  view: { location: [1.5, -4.6, 1.5], target: [0, 0, 1.02], lens: 55 },
  attach: 'none',
});

return {
  asset: 'sprout',
  imported: String(imported),
  actions,
  render: {
    path: shot.path,
    width: shot.width,
    height: shot.height,
    engine: shot.engine,
    samples: shot.samples,
    device: shot.device,
    stats: shot.stats,
    warnings: shot.warnings,
  },
};
