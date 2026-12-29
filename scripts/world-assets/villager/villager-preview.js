// villager-preview.js — Baku preview of a villager GLB (not an exporter).
//
// Run (see README.md / run.sh):
//   ba --session creaton-villager-preview session.reset --width 1024 --height 768 --samples 32
//   ba --session creaton-villager-preview script scripts/world-assets/villager/villager-preview.js \
//      --root . --module_paths scripts/world-assets \
//      --params '{"outDir":"<abs>/gameweb/public/world-assets/villager","previewDir":"<abs>/.../previews"}'
//
// Default params render Wren: villager.glb -> previews/villager.png (hero) plus
// the four clip stills. Palette variants are hero-only:
//   --params '{"outDir":"...","previewDir":"...","glb":".../villager-gardener.glb",
//              "heroFile":"gardener.png","heroOnly":true,"variant":"gardener",
//              "assetId":"gardener","displayName":"Moss"}'
//   --params '{"outDir":"...","previewDir":"...","glb":".../villager-merchant.glb",
//              "heroFile":"merchant.png","heroOnly":true,"variant":"merchant",
//              "assetId":"merchant","displayName":"Pip"}'
//
// Imports the generated GLB with Blender's glTF importer, checks the imported
// armature / mesh / bone / action names, then renders:
//   previews/villager.png        1024x768  Idle, held at about 0.42 s (frame 10)
//   previews/villager-walk.png    512x512  Walk, first key (heel-strike contact)
//   previews/villager-run.png     512x512  Run, first key (contact, big stride)
//   previews/villager-jump.png    512x512  Jump, ~0.25 s (apex, root +0.44 m)
//   previews/villager-use.png     512x512  Use, ~0.27 s (bow + raised-hand wave)
// run.sh then tiles the four clip stills into previews/villager-clips.png.
//
// Everything except the imported GLB is preview-only set dressing: sky, suns,
// grass ground, a flagstone path, grass tufts, flowers, shrubs, a picket fence
// and a terracotta planter. None of it is exported. Only PNGs are written.
import bpy from 'bpy';
import { MeshBuilder, material, rng } from '../spike/lib/geo.js';
import { sky, sun, ground, colorManagement, renderSettings } from '../spike/lib/stage.js';

const OUT = params.outDir;
const PREV = params.previewDir;
const GLB = params.glb ?? `${OUT}/villager.glb`;
const HERO_FILE = params.heroFile ?? 'villager.png';
const HERO_ONLY = params.heroOnly === true;
const VARIANT = params.variant ?? 'wren';
const ASSET_ID = params.assetId ?? 'villager';
const DISPLAY_NAME = params.displayName ?? 'Wren';
const FPS = bpy.context.scene.render.fps;

// ------------------------------------------------------------- import --------
const imported = bpy.ops.import_scene.gltf({ filepath: GLB });
const armature = bpy.data.objects.get('VillagerRig');
const body = bpy.data.objects.get('VillagerBody');
if (!armature || !body) throw new Error('expected the GLB to import as VillagerRig (armature) + VillagerBody (skinned mesh)');

const actions = Array.from(bpy.data.actions).map((a) => a.name);
const clipNames = ['Idle', 'Walk', 'Run', 'Jump', 'Use'];
const clipDurations = { Idle: 2.0, Walk: 1.0, Run: 0.7, Jump: 0.5, Use: 0.6 };
const bones = armature.data?.bones ? Array.from(armature.data.bones).map((b) => b.name) : [];
const materialNames = body.data?.materials ? Array.from(body.data.materials).map((m) => m.name) : [];
const actionRanges = {};
for (const name of clipNames) {
  const action = bpy.data.actions.get(name);
  if (action) actionRanges[name] = Array.from(action.frame_range).map((v) => Number(v));
}

// The glTF importer parks all but the first clip in NLA tracks; mute those so
// only the action selected below drives the pose.
const animation = armature.animation_data;
if (animation) {
  for (const track of Array.from(animation.nla_tracks)) track.mute = true;
}
// The importer's helper bone shape (in glTF_not_exported) is not part of the look.
const helper = bpy.data.objects.get('Icosphere');
if (helper) helper.hide_render = true;

// -------------------------------------------------------------- preview ------
sky({ horizon: '#F8E9C9', zenith: '#9FC4E0', strength: 0.95 });
sun({ energy: 3.2, hex: '#FFF2DC', rotation: [0.95, 0, -0.55], angle: 0.12 });
sun({ energy: 0.8, hex: '#CFE0FF', rotation: [1.0, 0, 1.1], angle: 0.3, shadow: false, name: 'Prev_Fill' });
ground({ hex: '#8FA35E', size: 80, roughness: 0.95 });

// Preview-only palette (Prev* names never reach a GLB).
material('PrevGrassLight', '#9CAE64', { roughness: 0.97 });
material('PrevGrassDark', '#7F9350', { roughness: 0.97 });
material('PrevStone', '#B3A58E', { roughness: 0.9 });
material('PrevStoneLight', '#C9BAA0', { roughness: 0.9 });
material('PrevFenceWood', '#B27A48', { roughness: 0.86 });
material('PrevFenceWoodDark', '#8A623E', { roughness: 0.88 });
material('PrevFencePale', '#C08A55', { roughness: 0.86 });
material('PrevLeaf', '#6C9747', { roughness: 0.82 });
material('PrevLeafDark', '#4F7C40', { roughness: 0.84 });
material('PrevPetalCream', '#F6EBD2', { roughness: 0.7 });
material('PrevPetalYellow', '#EFBB45', { roughness: 0.7 });
material('PrevPetalTerracotta', '#E07852', { roughness: 0.72 });
material('PrevPetalCentre', '#D2A24C', { roughness: 0.55 });
material('PrevPot', '#C06A45', { roughness: 0.88 });

const rnd = rng(73);
const prev = new MeshBuilder();

// Flagstone path leading from the lower right toward the guide's feet.
for (const [i, [sx, sy, sr]] of [[0.12, -0.58, 0.3], [0.36, -1.12, 0.27], [0.66, -1.68, 0.3], [1.02, -2.26, 0.28], [1.42, -2.86, 0.3], [1.86, -3.46, 0.28]].entries()) {
  prev.ico({ center: [sx, sy, 0.018], radius: sr, scale: [1.18, 0.82, 0.1], mat: i % 2 ? 'PrevStoneLight' : 'PrevStone', subdiv: 0, jitter: 0.16, seed: 610 + i });
}

// Low picket fence behind the guide.
for (const px of [-2.3, -1.38, -0.46, 0.46]) {
  prev.box({ center: [px, 1.66, 0.58], size: [0.1, 0.1, 1.16], mat: 'PrevFenceWoodDark' });
  prev.box({ center: [px, 1.66, 1.19], size: [0.15, 0.15, 0.06], mat: 'PrevFenceWoodDark' });
}
for (const z of [0.4, 0.84]) prev.box({ center: [-0.92, 1.66, z], size: [2.9, 0.05, 0.1], mat: 'PrevFenceWood' });
for (let i = 0; i < 15; i++) {
  const px = -2.22 + i * 0.186;
  prev.box({ center: [px, 1.6, 0.58], size: [0.085, 0.035, 0.72], mat: i % 2 ? 'PrevFenceWood' : 'PrevFencePale' });
}

// Seeded grass tufts on a ring around the character (kept off the path).
for (let i = 0; i < 26; i++) {
  const a = (i / 26) * Math.PI * 2 + 0.2;
  const dist = 0.95 + rnd() * 1.85;
  const x = Math.cos(a) * dist;
  const y = Math.sin(a) * dist - 0.25;
  if (x > 0.05 && y < -0.35 && Math.abs(x - (-0.55 - y) * 0.62) < 0.5) continue;
  const r = 0.09 + rnd() * 0.11;
  prev.ico({ center: [x, y, r * 0.3], radius: r, scale: [1.25, 0.85, 0.6], mat: i % 2 ? 'PrevGrassLight' : 'PrevGrassDark', subdiv: 0, jitter: 0.22, seed: 400 + i });
}

// Leafy shrubs at the back corners of the stage.
const shrub = (cx, cy, size, seed) => {
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + seed;
    prev.ico({ center: [cx + Math.cos(a) * size * 0.45, cy + Math.sin(a) * size * 0.35, 0.22 + (i % 3) * size * 0.22], radius: size * (0.52 + rnd() * 0.16), scale: [1.05, 0.95, 0.85], mat: i % 2 ? 'PrevLeaf' : 'PrevLeafDark', subdiv: 1, jitter: 0.2, seed: seed * 10 + i });
  }
};
shrub(-2.05, 1.12, 0.42, 3);
shrub(1.95, 1.3, 0.36, 7);
shrub(-1.55, 0.62, 0.24, 11);

// Little daisies: a stem, five petals and a brass-yellow centre.
const flower = (fx, fy, height, petalMat, size = 0.05, seed = 1) => {
  prev.tube({ a: [fx, fy, 0], b: [fx, fy, height], rA: 0.012, rB: 0.008, sides: 4, mat: 'PrevLeafDark' });
  const r2 = rng(seed);
  for (let p = 0; p < 5; p++) {
    const a = (p / 5) * Math.PI * 2 + r2();
    prev.ico({ center: [fx + Math.cos(a) * size * 0.85, fy + Math.sin(a) * size * 0.85, height + 0.01], radius: size, scale: [1.0, 1.0, 0.38], mat: petalMat, subdiv: 0, jitter: 0.1, seed: seed * 7 + p });
  }
  prev.ico({ center: [fx, fy, height + 0.028], radius: size * 0.42, scale: [1, 1, 0.7], mat: 'PrevPetalCentre', subdiv: 0 });
};
flower(-0.92, -0.38, 0.3, 'PrevPetalCream', 0.055, 21);
flower(-1.22, 0.08, 0.26, 'PrevPetalYellow', 0.05, 22);
flower(-0.68, 0.5, 0.34, 'PrevPetalTerracotta', 0.055, 23);
flower(1.02, 0.32, 0.28, 'PrevPetalCream', 0.05, 24);
flower(1.42, 0.62, 0.32, 'PrevPetalYellow', 0.055, 25);
flower(0.56, 0.86, 0.24, 'PrevPetalTerracotta', 0.048, 26);
flower(-1.45, -0.72, 0.2, 'PrevPetalCream', 0.045, 27);

// A small terracotta planter with broad leaves on the left of the frame.
{
  const px = -1.02;
  const py = -0.18;
  prev.lathe({ cx: px, cy: py, z0: 0, profile: [[0.11, 0], [0.145, 0.025], [0.175, 0.24], [0.2, 0.27], [0.19, 0.3], [0.16, 0.28], [0.15, 0.12], [0, 0.12]], sides: 10, mats: 'PrevPot', phase: 0.3 });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4;
    prev.leaf({ origin: [px, py, 0.27], yaw: a, elevation: 1.05, curl: 0.95, length: 0.26 + (i % 2) * 0.05, width: 0.1, fold: 0.18, segments: 5, mat: i % 2 ? 'PrevLeaf' : 'PrevLeafDark' });
  }
  prev.ico({ center: [px + 0.02, py + 0.01, 0.5], radius: 0.05, scale: [1, 1, 0.7], mat: 'PrevPetalTerracotta', subdiv: 0 });
  prev.ico({ center: [px + 0.02, py + 0.01, 0.53], radius: 0.022, scale: [1, 1, 0.7], mat: 'PrevPetalCentre', subdiv: 0 });
}

prev.build('VillagerPreviewDressing');

// ------------------------------------------------------------ shoot clips -----
colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });

const HERO_VIEW = { location: [1.42, -4.05, 1.66], target: [0, 0, 0.97], lens: 55 };
const CLIP_VIEW = { location: [1.65, -4.0, 1.95], target: [0, 0, 1.1], lens: 50 };

async function shoot(file, clip, seconds, width, height, view, samples) {
  const action = bpy.data.actions.get(clip);
  if (!action) throw new Error(`imported GLB has no action named ${clip}`);
  if (animation) animation.action = action;
  const [start, end] = action.frame_range;
  const frame = Math.max(Math.round(start), Math.min(Math.round(end), Math.round(start + seconds * FPS)));
  bpy.context.scene.frame_set(frame);
  renderSettings({ width, height, samples });
  const shot = await ba.render.frame({ path: `${PREV}/${file}`, view, attach: 'none' });
  return {
    file: `previews/${file}`,
    clip,
    seconds,
    frame,
    frameRange: [Number(start), Number(end)],
    width: shot.width,
    height: shot.height,
    engine: shot.engine,
    samples: shot.samples,
    device: shot.device,
    stats: shot.stats,
    warnings: shot.warnings,
  };
}

const renders = [];
// Hero: Idle held at ~0.42 s (gentle inhale + weight shift), like sprout-preview.
renders.push(await shoot(HERO_FILE, 'Idle', 0.42, 1024, 768, HERO_VIEW, 48));
if (!HERO_ONLY) {
  // Clip stills at their most readable moments (Wren's clip sheet).
  renders.push(await shoot('villager-walk.png', 'Walk', 0.0, 512, 512, CLIP_VIEW, 40));
  renders.push(await shoot('villager-run.png', 'Run', 0.0, 512, 512, CLIP_VIEW, 40));
  renders.push(await shoot('villager-jump.png', 'Jump', 0.25, 512, 512, CLIP_VIEW, 40));
  renders.push(await shoot('villager-use.png', 'Use', 0.27, 512, 512, CLIP_VIEW, 40));
}

return {
  asset: ASSET_ID,
  variant: VARIANT,
  displayName: DISPLAY_NAME,
  glb: GLB,
  fps: FPS,
  imported: String(imported),
  armature: { object: armature.name, boneCount: bones.length, bones },
  mesh: { object: body.name, materials: materialNames },
  actions,
  actionRanges,
  clips: Object.fromEntries(clipNames.map((name) => [name, { duration: clipDurations[name], frames: actionRanges[name] ?? null }])),
  render: renders[0],
  renders,
};
