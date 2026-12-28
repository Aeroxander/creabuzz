// tree.glb — stylized low-poly harvest apple tree.
//
// Run (after installation, see README.md):
//   ba --session creaton-spike-tree session.reset --width 1024 --height 768 --samples 32
//   ba --session creaton-spike-tree script scripts/world-assets/spike/tree.js \
//      --root scripts/world-assets/spike \
//      --params '{"outDir":"<abs>/gameweb/public/world-assets/spike","previewDir":"<abs>/gameweb/public/world-assets/spike/previews"}'
//
// Asset: mesh object "Tree" (~6.5 m tall, 5.5 m canopy, base at z=0 / glTF +Y=0).
// Preview: EEVEE, 1024x768, with preview-only sky, suns, grass, stones and a
// couple of fallen leaves. Only "Tree" is exported.
import { MeshBuilder, material, rng } from './lib/geo.js';
import { sky, sun, ground, colorManagement, renderSettings } from './lib/stage.js';

const OUT = params.outDir;
const PREV = params.previewDir;

// ------------------------------------------------------------- materials ----
material('TreeBark', '#6B4A33', { roughness: 0.92 });
material('TreeBarkDark', '#553824', { roughness: 0.94 });
material('TreeBarkLight', '#86613F', { roughness: 0.9 });
material('TreeFoliageDeep', '#3F6B3C', { roughness: 0.88 });
material('TreeFoliageMid', '#57873F', { roughness: 0.86 });
material('TreeFoliageLight', '#7BA64B', { roughness: 0.84 });
material('TreeFoliageGold', '#D79A3C', { roughness: 0.84 });
material('TreeFoliageAmber', '#C47B33', { roughness: 0.84 });
material('TreeApple', '#C93F2E', { roughness: 0.42, specular: 0.45 });
material('TreeAppleShine', '#E06A44', { roughness: 0.35, specular: 0.45 });

const b = new MeshBuilder();

// ---------------------------------------------------------------- trunk ----
b.lathe({
  profile: [
    [0.60, 0.0],
    [0.47, 0.12],
    [0.36, 0.42],
    [0.30, 1.0],
    [0.26, 2.0],
    [0.20, 2.9],
    [0.14, 3.45],
  ],
  sides: 10,
  mats: ['TreeBarkDark', 'TreeBark', 'TreeBark', 'TreeBark', 'TreeBark', 'TreeBarkLight'],
  jitter: 0.05,
  seed: 11,
});

// Root buttresses hugging the ground (their lowest point stays at z >= 0).
for (let i = 0; i < 6; i++) {
  const a = (i / 6) * Math.PI * 2 + 0.3;
  b.ico({
    center: [Math.cos(a) * 0.44, Math.sin(a) * 0.44, 0.15],
    radius: 0.26,
    mat: 'TreeBarkDark',
    scale: [1.25, 0.68, 0.44],
    yaw: a,
    subdiv: 0,
    jitter: 0.1,
    seed: 100 + i,
  });
}

// -------------------------------------------------------------- branches ----
const branches = [
  { a: [0.0, 0.02, 2.55], b: [1.15, 0.2, 3.95], rA: 0.17, rB: 0.07 },
  { a: [-0.02, 0.0, 2.65], b: [-1.25, -0.3, 4.05], rA: 0.16, rB: 0.065 },
  { a: [0.02, 0.06, 2.85], b: [0.28, 0.95, 4.35], rA: 0.14, rB: 0.06 },
  { a: [0.0, -0.06, 2.95], b: [-0.35, -0.85, 4.2], rA: 0.13, rB: 0.055 },
  { a: [0.0, 0.0, 3.05], b: [0.55, 0.05, 4.8], rA: 0.12, rB: 0.05 },
  // two secondary limbs for a less symmetrical silhouette
  { a: [0.72, 0.14, 3.32], b: [1.68, -0.12, 4.16], rA: 0.075, rB: 0.035 },
  { a: [-0.82, -0.2, 3.42], b: [-1.78, 0.12, 4.34], rA: 0.075, rB: 0.035 },
];
for (const br of branches) {
  b.tube({ a: br.a, b: br.b, rA: br.rA, rB: br.rB, sides: 7, mat: 'TreeBark', phase: 0.3 });
}

// --------------------------------------------------------------- canopy ----
// Lumpy icosphere clusters; subdiv 1 = 80 triangles each.
const blobs = [
  { c: [0.1, 0.05, 5.3], r: 1.48, s: [1.0, 0.95, 0.82], mat: 'TreeFoliageMid', seed: 31 },
  { c: [-1.3, 0.3, 4.72], r: 1.25, s: [1.0, 0.95, 0.86], mat: 'TreeFoliageDeep', seed: 32 },
  { c: [1.42, -0.2, 4.68], r: 1.3, s: [1.0, 0.95, 0.86], mat: 'TreeFoliageMid', seed: 33 },
  { c: [0.35, -1.2, 4.52], r: 1.18, s: [1.05, 0.9, 0.86], mat: 'TreeFoliageLight', seed: 34 },
  { c: [-0.25, 1.2, 4.8], r: 1.12, s: [1.0, 0.9, 0.86], mat: 'TreeFoliageDeep', seed: 35 },
  { c: [-1.62, -0.5, 4.1], r: 0.92, s: [1.0, 1.0, 0.82], mat: 'TreeFoliageDeep', seed: 36 },
  { c: [1.62, 0.48, 4.05], r: 0.88, s: [1.0, 1.0, 0.82], mat: 'TreeFoliageLight', seed: 37 },
  { c: [0.55, -1.45, 3.95], r: 0.78, s: [1.0, 0.95, 0.82], mat: 'TreeFoliageMid', seed: 38 },
  { c: [-1.95, -0.38, 4.42], r: 0.62, s: [1.0, 1.0, 0.85], mat: 'TreeFoliageGold', seed: 41 },
  { c: [2.0, -0.05, 4.42], r: 0.58, s: [1.0, 1.0, 0.85], mat: 'TreeFoliageAmber', seed: 42 },
  { c: [0.25, -1.78, 4.28], r: 0.52, s: [1.0, 1.0, 0.85], mat: 'TreeFoliageGold', seed: 43 },
];
for (const blob of blobs) {
  b.ico({
    center: blob.c,
    radius: blob.r,
    mat: blob.mat,
    scale: blob.s,
    subdiv: 1,
    jitter: 0.15,
    seed: blob.seed,
  });
}

// ----------------------------------------------------------------- fruit ----
// Apples sit on the nominal cluster surface at 88% radius so they are always
// embedded in foliage despite the lumps (no floating fruit).
const appleSeeds = [
  // front cluster
  { blob: 3, dir: [0.25, -0.85, -0.42] },
  { blob: 3, dir: [-0.45, -0.75, -0.45] },
  { blob: 3, dir: [0.65, -0.55, -0.5] },
  // right cluster
  { blob: 2, dir: [0.85, -0.25, -0.45] },
  { blob: 2, dir: [0.55, -0.65, -0.5] },
  // left cluster
  { blob: 1, dir: [-0.85, -0.35, -0.38] },
  { blob: 1, dir: [-0.6, -0.65, -0.45] },
  // front-low cluster and the golden front cluster
  { blob: 7, dir: [0.35, -0.8, -0.4] },
  { blob: 10, dir: [0.15, -0.85, 0.1] },
];
function appleAt(p, r, seed) {
  b.ico({ center: p, radius: r, mat: 'TreeApple', subdiv: 1, jitter: 0.06, seed });
  const top = [p[0], p[1], p[2] + r * 0.82];
  b.tube({ a: top, b: [top[0] + 0.012, top[1] - 0.008, top[2] + r * 0.42], rA: 0.012, rB: 0.007, sides: 4, mat: 'TreeBarkDark' });
  b.ico({
    center: [p[0] - r * 0.3, p[1] - r * 0.38, p[2] + r * 0.36],
    radius: r * 0.28,
    mat: 'TreeAppleShine',
    subdiv: 0,
  });
}
let appleSeed = 500;
for (const { blob, dir } of appleSeeds) {
  const cl = blobs[blob];
  const l = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]);
  const embed = 0.9;
  const p = [
    cl.c[0] + (dir[0] / l) * cl.r * cl.s[0] * embed,
    cl.c[1] + (dir[1] / l) * cl.r * cl.s[1] * embed,
    cl.c[2] + (dir[2] / l) * cl.r * cl.s[2] * embed,
  ];
  appleAt(p, 0.16, appleSeed++);
}
// Two apples resting at the foot of the tree (slightly sunk into the ground).
appleAt([1.08, -0.86, 0.176], 0.16, appleSeed++);
appleAt([-0.92, -0.55, 0.166], 0.15, appleSeed++);

// A single fallen leaf, nearly flat on the ground.
b.leaf({ origin: [0.72, -0.48, 0.022], yaw: 0.45, elevation: 0.07, curl: 0.12, length: 0.17, width: 0.055, fold: 0.1, segments: 5, mat: 'TreeFoliageGold' });

const tree = b.build('Tree');

// ---------------------------------------------------------------- export ----
const exported = await ba.export.glb({ path: `${OUT}/tree.glb`, objects: ['Tree'] });

// --------------------------------------------------------------- preview ----
sky({ horizon: '#F6E7CC', zenith: '#9FBEDC', strength: 0.9 });
sun({ energy: 3.1, hex: '#FFF0D6', rotation: [0.9, 0, -0.62], angle: 0.12 });
sun({ energy: 0.7, hex: '#CFE0FF', rotation: [1.0, 0, 1.15], angle: 0.3, shadow: false, name: 'Prev_Fill' });
ground({ hex: '#879656', size: 160, roughness: 0.96 });

// Preview-only grass patches and stones for grounding/scale.
material('PrevGrassLight', '#94A45E', { roughness: 0.97 });
material('PrevGrassDark', '#7B8C4E', { roughness: 0.97 });
material('PrevStone', '#A79A85', { roughness: 0.9 });
const prev = new MeshBuilder();
const patchRnd = rng(77);
for (let i = 0; i < 9; i++) {
  const a = (i / 9) * Math.PI * 2 + 0.4;
  const dist = 1.6 + patchRnd() * 2.4;
  prev.ico({
    center: [Math.cos(a) * dist, Math.sin(a) * dist, 0.004],
    radius: 0.9 + patchRnd() * 1.1,
    scale: [1.0, 0.75 + patchRnd() * 0.5, 0.012],
    mat: i % 2 === 0 ? 'PrevGrassLight' : 'PrevGrassDark',
    subdiv: 0,
    jitter: 0.2,
    seed: 900 + i,
  });
}
for (const [sx, sy, sr] of [[2.4, -1.7, 0.2], [2.75, -1.3, 0.12], [-2.5, -1.2, 0.16], [-2.9, 0.2, 0.22]]) {
  prev.ico({ center: [sx, sy, sr * 0.35], radius: sr, scale: [1.0, 0.85, 0.6], mat: 'PrevStone', subdiv: 0, jitter: 0.15, seed: 950 + sr * 100 });
}
prev.build('PreviewDressing');

const cm = colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });
renderSettings({ width: 1024, height: 768, samples: 48 });
const shot = await ba.render.frame({
  path: `${PREV}/tree.png`,
  view: { location: [7.4, -13.0, 4.9], target: [0.05, 0.0, 3.2], lens: 50 },
  attach: 'none',
});

return {
  asset: 'tree',
  export: exported,
  render: { path: shot.path, width: shot.width, height: shot.height, engine: shot.engine, samples: shot.samples, device: shot.device, stats: shot.stats, warnings: shot.warnings },
  colorManagement: cm,
};
