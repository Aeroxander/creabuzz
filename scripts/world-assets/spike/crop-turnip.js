// crop-turnip-stage-1..5.glb + crop-turnip-stages.glb — turnip growth stages.
//
// Run (see README.md for installation):
//   ba --session creaton-spike-crop session.reset --width 1024 --height 768 --samples 32
//   ba --session creaton-spike-crop script scripts/world-assets/spike/crop-turnip.js \
//      --root . --params '{"outDir":"<abs>/gameweb/public/world-assets/spike","previewDir":"<abs>/.../previews"}'
//
// Files written:
//   crop-turnip-stage-1.glb … crop-turnip-stage-5.glb (one mesh each, origin at
//   the soil line, +Z up in Blender / +Y up in glTF)
//   crop-turnip-stages.glb (the five stage meshes side by side, 0.8 m apart)
//   previews/crop-turnip-stage-1.png … -5.png (512x512 close-ups)
//   previews/crop-turnip-stages.png (5-tile contact sheet)
//
// Each stage is completely self-contained: a small soil mound with pebbles, the
// turnip bulb (cream belly, purple shoulder) once it appears, and a rosette of
// arching leaves. Heights run from ~0.21 m (sprout) to ~0.70 m (mature).
import bpy from 'bpy';
import { MeshBuilder, material, rng } from './lib/geo.js';
import { sky, sun, ground, colorManagement, renderSettings } from './lib/stage.js';

const OUT = params.outDir;
const PREV = params.previewDir;

// ------------------------------------------------------------- materials ----
material('TurnipCream', '#F2E7CE', { roughness: 0.55, specular: 0.35 });
material('TurnipPurpleLight', '#A55D9B', { roughness: 0.55, specular: 0.35 });
material('TurnipPurple', '#84437E', { roughness: 0.55, specular: 0.35 });
material('TurnipPurpleDeep', '#633462', { roughness: 0.55, specular: 0.35 });
material('TurnipLeaf', '#4E803F', { roughness: 0.78 });
material('TurnipLeafLight', '#74A146', { roughness: 0.74 });
material('TurnipLeafDeep', '#3C6938', { roughness: 0.8 });
material('TurnipStem', '#A7C26B', { roughness: 0.75 });
material('TurnipSoilDark', '#573A27', { roughness: 0.97 });
material('TurnipSoil', '#6A4A32', { roughness: 0.97 });
material('TurnipSoilLight', '#7E5A3C', { roughness: 0.96 });
material('TurnipPebble', '#9A8B78', { roughness: 0.9 });
material('TurnipPebbleWarm', '#B39B7F', { roughness: 0.9 });

// ---------------------------------------------------------------- stages ----
// Capture heights are tuned in the comments; validator.mjs checks the bounds.
const STAGES = [
  { n: 1, label: 'Sprout', leaves: 2, len: 0.14, wid: 0.06, elev: 1.4, curl: 0.95, segs: 6, bulb: 0.0, mound: 0.16, seed: 101 },
  { n: 2, label: 'Seedling', leaves: 4, len: 0.2, wid: 0.08, elev: 1.3, curl: 0.85, segs: 7, bulb: 0.05, mound: 0.17, seed: 202 },
  { n: 3, label: 'Young', leaves: 6, len: 0.28, wid: 0.1, elev: 1.32, curl: 0.9, segs: 8, bulb: 0.075, mound: 0.18, seed: 303 },
  { n: 4, label: 'Bulbing', leaves: 8, len: 0.35, wid: 0.12, elev: 1.33, curl: 0.95, segs: 8, bulb: 0.095, mound: 0.185, seed: 404 },
  { n: 5, label: 'Mature', leaves: 10, len: 0.4, wid: 0.13, elev: 1.34, curl: 1.0, segs: 9, bulb: 0.115, mound: 0.19, seed: 505 },
];
const STAGE_NAMES = STAGES.map((s) => `Turnip_Stage_${s.n}`);
const STAGE_X = [-1.6, -0.8, 0, 0.8, 1.6];
const LEAF_MATS = ['TurnipLeaf', 'TurnipLeafLight', 'TurnipLeaf', 'TurnipLeafDeep', 'TurnipLeafLight', 'TurnipLeafDeep'];

function addMound(b, spec, rnd) {
  const R = spec.mound;
  b.lathe({
    z0: 0,
    profile: [
      [R, 0],
      [R * 0.86, 0.022],
      [R * 0.58, 0.045],
      [R * 0.24, 0.056],
      [0, 0.058],
    ],
    sides: 16,
    mats: ['TurnipSoilDark', 'TurnipSoil', 'TurnipSoil', 'TurnipSoilLight'],
    jitter: 0.05,
    seed: spec.seed + 1,
    phase: 0.2,
  });
  // Four little clods/pebbles around the mound's shoulder.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.2 + rnd() * 0.6;
    const d = R * (0.8 + rnd() * 0.14);
    const s = 0.02 + rnd() * 0.018;
    b.ico({
      center: [Math.cos(a) * d, Math.sin(a) * d, s * 0.95],
      radius: s,
      scale: [1.25, 0.9, 0.62],
      yaw: a,
      mat: i % 2 === 0 ? 'TurnipPebble' : 'TurnipPebbleWarm',
      subdiv: 0,
      jitter: 0.16,
      seed: spec.seed + 20 + i,
    });
  }
}

function addBulb(b, spec, R) {
  // Normalised profile (radius, height) for the turnip bulb; the top is a pole
  // that the leaves emerge from.
  const zB = 0.02;
  const shape = [
    [0.0, 0.0],
    [0.62, 0.14],
    [0.95, 0.55],
    [1.0, 1.05],
    [0.93, 1.55],
    [0.74, 2.05],
    [0.48, 2.5],
    [0.22, 2.82],
    [0.0, 3.0],
  ];
  const profile = shape.map(([r, z]) => [r * R, zB + z * R]);
  b.lathe({
    z0: 0,
    profile,
    sides: 12,
    mats: [
      'TurnipCream',
      'TurnipCream',
      'TurnipCream',
      'TurnipCream',
      'TurnipPurpleLight',
      'TurnipPurple',
      'TurnipPurple',
      'TurnipPurpleDeep',
    ],
    jitter: 0.035,
    seed: spec.seed + 7,
    phase: 0.26,
  });
  return zB + 3.0 * R; // top of the bulb
}

function buildStage(spec) {
  const b = new MeshBuilder();
  const rnd = rng(spec.seed);
  addMound(b, spec, rnd);

  let leafBaseZ;
  if (spec.bulb > 0) {
    const top = addBulb(b, spec, spec.bulb);
    leafBaseZ = top - 0.02;
  } else {
    // Tiny green stem poking out of the mound for the sprout.
    b.tube({ a: [0, 0, 0.045], b: [0.004, 0.002, 0.088], rA: 0.024, rB: 0.013, sides: 6, mat: 'TurnipStem' });
    leafBaseZ = 0.082;
  }

  for (let i = 0; i < spec.leaves; i++) {
    const outer = i % 3 === 1;
    const yaw = (i / spec.leaves) * Math.PI * 2 + 0.35 + (rnd() - 0.5) * 0.22;
    const len = spec.len * (outer ? 0.82 : 1.0) * (0.92 + rnd() * 0.16);
    const wid = spec.wid * (outer ? 0.9 : 1.0) * (0.9 + rnd() * 0.2);
    const elev = spec.elev - (outer ? 0.22 : 0) + (rnd() - 0.5) * 0.1;
    const curl = spec.curl * (0.94 + rnd() * 0.14);
    const mat = outer ? 'TurnipLeafDeep' : LEAF_MATS[i % LEAF_MATS.length];
    const r0 = 0.012 + rnd() * 0.012;
    b.leaf({
      origin: [Math.cos(yaw) * r0, Math.sin(yaw) * r0, leafBaseZ],
      yaw,
      elevation: elev,
      curl,
      length: len,
      width: wid,
      fold: 0.17,
      segments: spec.segs,
      mat,
    });
  }

  return b;
}

// --------------------------------------------------------------- build ------
const objects = [];
const stats = [];
for (const spec of STAGES) {
  const b = buildStage(spec);
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y, z] of b.verts) {
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const ob = b.build(`Turnip_Stage_${spec.n}`);
  objects.push(ob);
  stats.push({
    stage: spec.n,
    label: spec.label,
    vertices: b.verts.length,
    triangles: b.faces.reduce((n, f) => n + Math.max(0, f.length - 2), 0),
    approxHeight: Number(maxZ.toFixed(3)),
    approxWidth: Number(Math.max(maxX - minX, maxY - minY).toFixed(3)),
    minZ: Number(minZ.toFixed(4)),
  });
}

// -------------------------------------------------- individual stage GLBs ---
// Objects are still at the world origin, so each stage exports centred on (0,0)
// with its soil line at y=0.
const exports = {};
for (const ob of objects) {
  exports[ob.name] = await ba.export.glb({ path: `${OUT}/crop-turnip-stage-${ob.name.slice(-1)}.glb`, objects: [ob.name] });
}

// ---------------------------------------------------------- combined GLB ----
for (let i = 0; i < objects.length; i++) {
  objects[i].location = [STAGE_X[i], 0, 0];
}
bpy.context.view_layer.update();
const combined = await ba.export.glb({ path: `${OUT}/crop-turnip-stages.glb`, objects: STAGE_NAMES });

// --------------------------------------------------------------- preview ----
sky(); // shared warm-horizon / soft-blue sky defaults from lib/stage.js
sun({ energy: 3.1, hex: '#FFF0D6', rotation: [0.9, 0, -0.62], angle: 0.12 });
sun({ energy: 0.65, hex: '#CFE0FF', rotation: [1.0, 0, 1.15], angle: 0.3, shadow: false, name: 'Prev_Fill' });
ground({ hex: '#7F8F52', size: 160, roughness: 0.96 });

// Preview-only raised garden bed under the five stages.
material('PrevBedWood', '#7A5A3C', { roughness: 0.9 });
material('PrevBedWoodDark', '#5F4430', { roughness: 0.9 });
material('PrevSoil', '#5E4029', { roughness: 0.98 });
const bed = new MeshBuilder();
bed.box({ center: [0, 0, 0.0], size: [5.3, 0.92, 0.05], mat: 'PrevSoil' }); // top at z=0.025
for (const sy of [-1, 1]) {
  bed.box({ center: [0, sy * 0.5, 0.03], size: [5.46, 0.09, 0.14], mat: 'PrevBedWood' });
  bed.box({ center: [0, sy * 0.5, 0.105], size: [5.52, 0.12, 0.035], mat: 'PrevBedWoodDark' });
}
for (const sx of [-1, 1]) {
  bed.box({ center: [sx * 2.69, 0, 0.03], size: [0.09, 1.09, 0.14], mat: 'PrevBedWood' });
  bed.box({ center: [sx * 2.69, 0, 0.105], size: [0.12, 1.15, 0.035], mat: 'PrevBedWoodDark' });
}
// three subtle clods on the soil so the bed is not a flat plane
const soilRnd = rng(808);
for (let i = 0; i < 8; i++) {
  bed.ico({
    center: [-2.2 + soilRnd() * 4.4, (soilRnd() - 0.5) * 0.7, 0.03],
    radius: 0.035 + soilRnd() * 0.035,
    scale: [1.4, 1.1, 0.5],
    mat: 'PrevSoil',
    subdiv: 0,
    jitter: 0.2,
    seed: 830 + i,
  });
}
bed.build('PreviewBed');

const cm = colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });
renderSettings({ width: 1024, height: 768, samples: 32 });

// One close-up per stage, same 3/4 angle, auto-framed to the plant.
const stageRenders = [];
for (let i = 0; i < STAGES.length; i++) {
  const s = stats[i];
  const H = s.approxHeight;
  const W = s.approxWidth;
  const x = STAGE_X[i];
  const target = [x, 0, Math.max(0.11, H * 0.43)];
  const dist = Math.max(W * 1.8, H * 1.9, 0.45);
  const dir = [0.48, -0.8, 0.37];
  const loc = [target[0] + dir[0] * dist, target[1] + dir[1] * dist, target[2] + dir[2] * dist];
  const shot = await ba.render.frame({
    path: `${PREV}/crop-turnip-stage-${STAGES[i].n}.png`,
    width: 512,
    height: 512,
    samples: 40,
    view: { location: loc, target, lens: 50 },
    isolate: [STAGE_NAMES[i], 'Prev_*'],
    attach: 'none',
  });
  stageRenders.push({ stage: STAGES[i].n, path: shot.path, stats: shot.stats, width: shot.width, height: shot.height });
}

// Compose the five close-ups into the growth-stage preview.
const sheet = await ba.render.contact_sheet({
  path: `${PREV}/crop-turnip-stages.png`,
  images: stageRenders.map((r) => r.path),
  cols: 5,
  tile_width: 400,
  tile_height: 400,
  gutter: 8,
  title: 'Turnip growth stages 1-5  |  Baku / Blender EEVEE',
  labels: STAGES.map((s) => `Stage ${s.n} - ${s.label}`),
  label_position: 'above',
});

return {
  asset: 'crop-turnip',
  stages: stats,
  exports: Object.values(exports).map((e) => ({ path: e.path, bytes: e.bytes, triangles: e.triangles, vertices: e.vertices, bounds_yup: e.bounds_yup, degenerate_tris: e.degenerate_tris })),
  combined: { path: combined.path, bytes: combined.bytes, triangles: combined.triangles, vertices: combined.vertices, bounds_yup: combined.bounds_yup, degenerate_tris: combined.degenerate_tris },
  stageRenders,
  sheet: { path: sheet.path, width: sheet.width, height: sheet.height, bytes: sheet.bytes, stats: sheet.stats, labels: sheet.labels, cols: sheet.cols, rows: sheet.rows },
  colorManagement: cm,
};
