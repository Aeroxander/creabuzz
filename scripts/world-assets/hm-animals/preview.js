// preview.js — Baku/Psychoscript hero-shot renderer for the farm animals
// (preview only; nothing here is exported and the stage is never part of a GLB).
//
//   ba --session hm-animals-hero session.reset --width 1024 --height 768 --samples 32
//   ba --session hm-animals-hero script scripts/world-assets/hm-animals/preview.js \
//      --root . --module_paths scripts/world-assets --timeout_ms 900000 \
//      --params '{"glb":"<abs>/dog.glb","previewDir":"<abs>/previews/animals","animal":"dog","rig":"DogRig","body":"DogBody","heroFile":"dog.png","height":0.74,"idleTime":0.35}'
import bpy from 'bpy';
import { MeshBuilder, material, rng } from '../spike/lib/geo.js';
import { sky, sun, ground, colorManagement, renderSettings } from '../spike/lib/stage.js';

const GLB = params.glb;
const PREV = params.previewDir;
const ANIMAL = params.animal;
const RIG = params.rig;
const BODY = params.body;
const HERO_FILE = params.heroFile;
const H = params.height ?? 0.75;
const IDLE_T = params.idleTime ?? 0.35;
const FPS = bpy.context.scene.render.fps;

const imported = bpy.ops.import_scene.gltf({ filepath: GLB });
const armature = bpy.data.objects.get(RIG);
const body = bpy.data.objects.get(BODY);
if (!armature || !body) throw new Error(`expected the GLB to import as ${RIG} (armature) + ${BODY} (skinned mesh)`);
const actions = Array.from(bpy.data.actions).map((a) => a.name);
const idle = bpy.data.actions.get('Idle');
if (!idle) throw new Error('imported GLB has no action named Idle');
const animation = armature.animation_data;
if (animation) {
  for (const track of Array.from(animation.nla_tracks)) track.mute = true;
  animation.action = idle;
}
const helper = bpy.data.objects.get('Icosphere');
if (helper) helper.hide_render = true;

// -------------------------------------------------------------- stage --------
sky({ horizon: '#FAEBCB', zenith: '#9DC3E2', strength: 0.8 });
sun({ energy: 2.5, hex: '#FFF2DC', rotation: [0.95, 0, -0.55], angle: 0.12 });
sun({ energy: 0.6, hex: '#CFE0FF', rotation: [1.0, 0, 1.1], angle: 0.3, shadow: false, name: 'Prev_Fill' });
ground({ hex: '#8EA55C', size: 80, roughness: 0.95 });

material('PrevGrassLight', '#9DB066', { roughness: 0.97 });
material('PrevGrassDark', '#7E9350', { roughness: 0.97 });
material('PrevStone', '#B7A98F', { roughness: 0.9 });
material('PrevStoneLight', '#CDBEA2', { roughness: 0.9 });
material('PrevFenceWood', '#B67D49', { roughness: 0.86 });
material('PrevFenceWoodDark', '#8B603A', { roughness: 0.88 });
material('PrevFencePale', '#C58E58', { roughness: 0.86 });
material('PrevLeaf', '#6C9747', { roughness: 0.82 });
material('PrevLeafDark', '#4F7C40', { roughness: 0.84 });
material('PrevPetalCream', '#F7ECD4', { roughness: 0.7 });
material('PrevPetalYellow', '#F0BB45', { roughness: 0.7 });
material('PrevPetalCoral', '#E57954', { roughness: 0.72 });
material('PrevPetalPink', '#F2A6A1', { roughness: 0.72 });
material('PrevPetalCentre', '#D2A24C', { roughness: 0.55 });
material('PrevPumpkin', '#E8862F', { roughness: 0.72 });
material('PrevPumpkinDark', '#C96B23', { roughness: 0.75 });
material('PrevCrate', '#B98550', { roughness: 0.86 });
material('PrevCrateDark', '#94693C', { roughness: 0.88 });
material('PrevStem', '#6B8A3A', { roughness: 0.8 });
material('PrevHay', '#E3C271', { roughness: 0.92 });
material('PrevHayDark', '#C9A552', { roughness: 0.92 });
material('PrevBallRed', '#D6573C', { roughness: 0.6 });
material('PrevBallCream', '#F7EBD2', { roughness: 0.62 });
material('PrevNest', '#C9A15C', { roughness: 0.93 });
material('PrevEgg', '#F8EEDC', { roughness: 0.45 });
material('PrevBucket', '#C99A58', { roughness: 0.76 });
material('PrevBucketBand', '#7C5B3A', { roughness: 0.6 });
material('PrevBone', '#F3E7CE', { roughness: 0.7 });

const rnd = rng(47);
const prev = new MeshBuilder();

// Flagstone path (stays in front-left so it never covers the animal).
for (const [i, [sx, sy, sr]] of [[-0.62, -0.62, 0.24], [-0.95, -1.1, 0.24], [-1.32, -1.6, 0.26], [-1.72, -2.12, 0.25], [-2.15, -2.65, 0.27]].entries()) {
  prev.ico({ center: [sx, sy, 0.018], radius: sr, scale: [1.18, 0.82, 0.1], mat: i % 2 ? 'PrevStoneLight' : 'PrevStone', subdiv: 0, jitter: 0.16, seed: 610 + i });
}

// Picket fence along the back of the yard.
for (const [px, py] of [[-1.8, 1.5], [-0.9, 1.58], [0.0, 1.62], [0.9, 1.58], [1.8, 1.5]]) {
  prev.box({ center: [px, py, 0.4], size: [0.09, 0.09, 0.8], mat: 'PrevFenceWoodDark' });
  prev.ico({ center: [px, py, 0.82], radius: 0.06, scale: [1, 1, 0.8], mat: 'PrevFenceWoodDark', subdiv: 0 });
}
for (const z of [0.3, 0.62]) {
  prev.box({ center: [-0.92, 1.54, z], size: [1.9, 0.045, 0.09], mat: 'PrevFenceWood', yaw: 0.03 });
  prev.box({ center: [0.92, 1.54, z], size: [1.9, 0.045, 0.09], mat: 'PrevFenceWood', yaw: -0.03 });
}

// Grass tufts in a ring around the animal.
for (let i = 0; i < 26; i++) {
  const a = (i / 26) * Math.PI * 2 + 0.2;
  const dist = 0.75 + rnd() * 1.7;
  const x = Math.cos(a) * dist;
  const y = Math.sin(a) * dist - 0.2;
  const r = 0.07 + rnd() * 0.08;
  prev.ico({ center: [x, y, r * 0.3], radius: r, scale: [1.25, 0.85, 0.6], mat: i % 2 ? 'PrevGrassLight' : 'PrevGrassDark', subdiv: 0, jitter: 0.22, seed: 400 + i });
}

// Shrubs at the back corners.
const shrub = (cx, cy, size, seed) => {
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + seed;
    prev.ico({ center: [cx + Math.cos(a) * size * 0.45, cy + Math.sin(a) * size * 0.35, 0.2 + (i % 3) * size * 0.2], radius: size * (0.52 + rnd() * 0.16), scale: [1.05, 0.95, 0.85], mat: i % 2 ? 'PrevLeaf' : 'PrevLeafDark', subdiv: 1, jitter: 0.2, seed: seed * 10 + i });
  }
};
shrub(-2.15, 1.0, 0.4, 3);
shrub(2.1, 1.05, 0.36, 7);

// Flowers.
const flower = (fx, fy, height, petalMat, size = 0.05, seed = 1) => {
  prev.tube({ a: [fx, fy, 0], b: [fx, fy, height], rA: 0.011, rB: 0.008, sides: 4, mat: 'PrevLeafDark' });
  for (let p = 0; p < 5; p++) {
    const a = (p / 5) * Math.PI * 2 + rng(seed)();
    prev.ico({ center: [fx + Math.cos(a) * size * 0.85, fy + Math.sin(a) * size * 0.85, height + 0.01], radius: size, scale: [1.0, 1.0, 0.38], mat: petalMat, subdiv: 0, jitter: 0.1, seed: seed * 7 + p });
  }
  prev.ico({ center: [fx, fy, height + 0.028], radius: size * 0.42, scale: [1, 1, 0.7], mat: 'PrevPetalCentre', subdiv: 0 });
};
const flowerBed = (spots, petalMat) => {
  for (const [i, [fx, fy, fh, fs]] of spots.entries()) flower(fx, fy, fh, petalMat, fs, 30 + i);
};
flowerBed([[0.82, 0.5, 0.24, 0.045], [1.06, 0.78, 0.28, 0.05], [0.62, 0.86, 0.22, 0.044]], 'PrevPetalCream');
flowerBed([[1.32, 0.3, 0.25, 0.046], [-1.28, 0.62, 0.27, 0.048], [-1.02, 0.9, 0.22, 0.042]], 'PrevPetalYellow');
flowerBed([[-0.9, 0.36, 0.24, 0.044], [1.5, -0.2, 0.24, 0.044], [0.42, 0.98, 0.2, 0.04]], 'PrevPetalCoral');

// Hay bale for the bigger animals (sits back-right).
const hayBale = (x, y, w, h, d) => {
  prev.box({ center: [x, y, h / 2], size: [w, d, h], mat: 'PrevHay' });
  for (const z of [h * 0.28, h * 0.72]) {
    prev.box({ center: [x, y, z], size: [w + 0.03, d + 0.03, 0.045], mat: 'PrevHayDark' });
  }
};

// Animal-specific set dressing.
if (ANIMAL === 'dog') {
  // red ball and a bone, just off to the right of Biscuit
  prev.ico({ center: [0.72, 0.1, 0.14], radius: 0.14, scale: [1, 1, 1], mat: 'PrevBallRed', subdiv: 2 });
  prev.ico({ center: [0.72, 0.1, 0.29], radius: 0.055, scale: [1.5, 1.5, 0.35], mat: 'PrevBallCream', subdiv: 1 });
  prev.box({ center: [-0.72, 0.34, 0.035], size: [0.3, 0.055, 0.05], mat: 'PrevBone', yaw: 0.4 });
  for (const dx of [-0.17, 0.17]) {
    for (const dy of [-0.04, 0.04]) prev.ico({ center: [-0.72 + dx * Math.cos(0.4) - dy * Math.sin(0.4), 0.34 + dx * Math.sin(0.4) + dy * Math.cos(0.4), 0.045], radius: 0.045, scale: [1, 1, 0.8], mat: 'PrevBone', subdiv: 0 });
  }
  prev.box({ center: [1.25, 0.85, 0.16], size: [0.36, 0.3, 0.32], mat: 'PrevCrate' });
  for (const z of [0.06, 0.16, 0.26]) prev.box({ center: [1.25, 0.7, z], size: [0.38, 0.03, 0.055], mat: 'PrevCrateDark' });
  flowerBed([[1.12, 0.78, 0.34, 0.05], [1.4, 0.74, 0.3, 0.045]], 'PrevPetalPink');
} else if (ANIMAL === 'hen') {
  // straw nest with two eggs and scattered grain
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    prev.ico({ center: [0.62 + Math.cos(a) * 0.17, 0.22 + Math.sin(a) * 0.15, 0.045], radius: 0.085, scale: [1.15, 1, 0.5], mat: i % 2 ? 'PrevNest' : 'PrevHay', subdiv: 0, jitter: 0.18, seed: 90 + i });
  }
  prev.ico({ center: [0.62, 0.22, 0.07], radius: 0.15, scale: [1, 0.9, 0.4], mat: 'PrevNest', subdiv: 0, jitter: 0.1, seed: 77 });
  prev.ico({ center: [0.58, 0.2, 0.14], radius: 0.075, scale: [0.85, 0.85, 1.12], mat: 'PrevEgg', subdiv: 1 });
  prev.ico({ center: [0.68, 0.26, 0.135], radius: 0.068, scale: [0.85, 0.85, 1.12], mat: 'PrevEgg', subdiv: 1 });
  for (let i = 0; i < 14; i++) prev.ico({ center: [-0.42 + rnd() * 0.65, 0.1 + rnd() * 0.5, 0.018], radius: 0.018, scale: [1, 1, 0.6], mat: 'PrevPetalCentre', subdiv: 0 });
  prev.box({ center: [-0.95, 0.9, 0.17], size: [0.34, 0.26, 0.34], mat: 'PrevCrate' });
  for (const z of [0.07, 0.18, 0.28]) prev.box({ center: [-0.95, 0.76, z], size: [0.36, 0.03, 0.055], mat: 'PrevCrateDark' });
  flowerBed([[-0.72, 0.35, 0.2, 0.042], [-0.6, 0.42, 0.24, 0.045], [-0.85, 0.45, 0.22, 0.04]], 'PrevPetalCream');
} else if (ANIMAL === 'cow') {
  hayBale(1.55, 1.0, 0.85, 0.55, 0.6);
  // wooden bucket with a brass-ish band
  prev.tube({ a: [1.05, -0.25, 0], b: [1.05, -0.25, 0.34], rA: 0.17, rB: 0.2, sides: 12, mat: 'PrevBucket' });
  prev.tube({ a: [1.05, -0.25, 0.25], b: [1.05, -0.25, 0.295], rA: 0.203, rB: 0.207, sides: 12, mat: 'PrevBucketBand' });
  prev.ico({ center: [1.05, -0.25, 0.3], radius: 0.185, scale: [1, 1, 0.15], mat: 'PrevPetalCream', subdiv: 1 });
  flowerBed([[-1.15, 0.85, 0.36, 0.055], [-0.92, 1.05, 0.3, 0.05], [1.25, 0.42, 0.34, 0.05], [0.95, 0.62, 0.3, 0.048]], 'PrevPetalYellow');
  flowerBed([[-1.42, 0.6, 0.32, 0.05], [1.5, 0.4, 0.3, 0.05], [-0.6, 1.1, 0.28, 0.045]], 'PrevPetalCream');
} else {
  // sheep: hay bale, a little stone wall of wool-friendly rocks and flowers
  hayBale(1.5, 0.95, 0.8, 0.5, 0.56);
  for (const [x, y, r] of [[1.15, 0.2, 0.14], [1.36, 0.36, 0.11], [-1.25, 0.5, 0.13], [-1.02, 0.72, 0.1]]) {
    prev.ico({ center: [x, y, r * 0.55], radius: r, scale: [1.2, 0.95, 0.7], mat: 'PrevStone', subdiv: 1, jitter: 0.15, seed: 21 });
  }
  flowerBed([[-0.9, 0.42, 0.26, 0.046], [-0.74, 0.72, 0.3, 0.05], [-1.08, 0.82, 0.24, 0.044]], 'PrevPetalPink');
  flowerBed([[0.88, 0.58, 0.26, 0.046], [0.7, 0.9, 0.3, 0.05], [1.15, 0.62, 0.25, 0.044]], 'PrevPetalCream');
  flowerBed([[0.5, 0.25, 0.22, 0.042], [-0.52, 0.22, 0.24, 0.044], [1.68, 0.35, 0.28, 0.046]], 'PrevPetalYellow');
}

prev.build('HmAnimalPreviewDressing');

// -------------------------------------------------------------- render ------
colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });
renderSettings({ width: 1024, height: 768, samples: 36 });

// Frame from the model height: ~1.55x the animal fills the 4:3 frame with the
// yard behind; target sits at mid-height and the camera looks slightly down.
const dist = 3.15 * H;
const target = [0, 0, 0.5 * H];
const view = { location: [0.36 * dist, -0.93 * dist, 0.5 * H + 0.22 * dist + 0.1 * H], target, lens: 55 };
const frame = Math.max(Math.round(idle.frame_range[0]), Math.min(Math.round(idle.frame_range[1]), Math.round(idle.frame_range[0] + IDLE_T * FPS)));
bpy.context.scene.frame_set(frame);
const shot = await ba.render.frame({ path: `${PREV}/${HERO_FILE}`, view, attach: 'none' });

return {
  animal: ANIMAL,
  name: params.name ?? ANIMAL,
  glb: GLB,
  fps: FPS,
  imported: String(imported),
  armature: { object: armature.name, boneCount: armature.data?.bones ? armature.data.bones.length : null },
  mesh: { object: body.name, materials: body.data?.materials ? Array.from(body.data.materials).map((m) => m.name) : [] },
  actions,
  hero: { file: `previews/animals/${HERO_FILE}`, clip: 'Idle', seconds: IDLE_T, frame, camera: view, width: shot.width, height: shot.height, engine: shot.engine, samples: shot.samples, device: shot.device, warnings: shot.warnings },
};
