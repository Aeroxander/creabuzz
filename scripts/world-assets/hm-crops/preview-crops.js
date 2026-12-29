// HM crop previews — Baku / Psychoscript.
//
// Run in the SAME session right after build-crops.js (run.sh does this): the
// stage objects are already in the scene, this script only adds preview-only
// set dressing named Prev_* and renders:
//   previews/crops/crop-<id>.png           five-stage lineup (1024x600)
//   previews/crops/crop-<id>-mature.png    stage-5 close-up (512x512)
//   previews/crops/hm-crops-lineups.png    contact sheet of the 15 standard crops
//   previews/crops/hm-crops-mature.png     contact sheet of the 15 mature stages
//   previews/crops/hm-flowers-lineups.png  contact sheet of the 4 flower extras
//   previews/crops/hm-flowers-mature.png   contact sheet of the 4 mature flowers
// None of the preview-only objects are part of any GLB (each GLB was exported
// from an explicit stage-object list before this script ran).
//
// Params: previewDir (required, inside the repo root), only (optional csv).
import bpy from 'bpy';
import { MeshBuilder, material, rng } from './lib/geo.js';
import { sky, sun, ground, colorManagement, renderSettings } from './lib/stage.js';
import { ALL_META, STAGE_X } from './crops.mjs';

const PREV = String(params.previewDir || '');
if (!PREV) throw new Error('params.previewDir is required (e.g. "gameweb/public/world-assets/hm/previews/crops")');
const only = params.only ? String(params.only).split(',').map((s) => s.trim()).filter(Boolean) : null;
const names = new Set(Array.from(bpy.data.objects).map((o) => o.name));
const meta = ALL_META.filter((m) => (!only || only.includes(m.id)) && names.has(`${m.nodePrefix}_Stage_1`));
if (meta.length === 0) throw new Error('no built crop stages found in this session — run build-crops.js first');

// ------------------------------------------------------------ preview set ---
material('Prev_Soil', '#5E4029', { roughness: 0.98, specular: 0.1 });
material('Prev_SoilLight', '#7A5638', { roughness: 0.97, specular: 0.1 });
material('Prev_BedWood', '#7A5A3C', { roughness: 0.9, specular: 0.15 });
material('Prev_BedWoodDark', '#5F4430', { roughness: 0.9, specular: 0.15 });

const bed = new MeshBuilder();
// Tilled bed top sits a hair below the stages' soil line (z = 0) so every mound
// rests on it; the five stages sit at x = -1.6 .. 1.6.
bed.box({ center: [0, 0, -0.045], size: [5.62, 1.02, 0.07], mat: 'Prev_Soil' });
for (const sy of [-1, 1]) {
  bed.box({ center: [0, sy * 0.55, 0.0], size: [5.72, 0.1, 0.15], mat: 'Prev_BedWood' });
  bed.box({ center: [0, sy * 0.57, 0.085], size: [5.78, 0.12, 0.035], mat: 'Prev_BedWoodDark' });
}
for (const sx of [-1, 1]) {
  bed.box({ center: [sx * 2.83, 0, 0.0], size: [0.1, 1.2, 0.15], mat: 'Prev_BedWood' });
  bed.box({ center: [sx * 2.85, 0, 0.085], size: [0.12, 1.26, 0.035], mat: 'Prev_BedWoodDark' });
}
const soilRnd = rng(808);
for (let i = 0; i < 12; i++) {
  bed.ico({
    center: [-2.4 + soilRnd() * 4.8, (soilRnd() - 0.5) * 0.74, -0.012],
    radius: 0.03 + soilRnd() * 0.03,
    scale: [1.5, 1.1, 0.45],
    mat: i % 2 === 0 ? 'Prev_Soil' : 'Prev_SoilLight',
    subdiv: 0,
    jitter: 0.2,
    seed: 830 + i,
  });
}
bed.build('Prev_Bed');

sky();
sun({ energy: 3.1, hex: '#FFF0D6', rotation: [0.9, 0, -0.62], angle: 0.12 });
sun({ energy: 0.65, hex: '#CFE0FF', rotation: [1.0, 0, 1.15], angle: 0.3, shadow: false, name: 'Prev_Fill' });
ground({ hex: '#7F8F52', size: 160, roughness: 0.96 });
const cm = colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });
renderSettings({ width: 1024, height: 600, samples: 40 });

// ------------------------------------------------------------- framing ------
const TAN_HALF_H = Math.tan((19.8 * Math.PI) / 180); // 50 mm lens on a 36 mm sensor

function stageInfo(prefix) {
  let H = 0;
  let W = 0;
  for (let n = 1; n <= 5; n++) {
    const ob = bpy.data.objects.get(`${prefix}_Stage_${n}`);
    if (!ob) continue;
    const d = ob.dimensions;
    if (d[2] > H) H = d[2];
    if (Math.max(d[0], d[1]) > W) W = Math.max(d[0], d[1]);
  }
  return { H, W };
}

function viewFor(focusX, H, frameSize) {
  const dir = [0.5, -1, 0.42];
  const norm = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]);
  const dist = Math.max(1.05, frameSize / 2 / TAN_HALF_H);
  const target = [focusX, 0, Math.max(0.12, H * 0.42)];
  return {
    target,
    view: {
      location: [target[0] + (dir[0] / norm) * dist, target[1] + (dir[1] / norm) * dist, target[2] + (dir[2] / norm) * dist],
      target,
      lens: 50,
    },
  };
}

const lineups = [];
const mature = [];
for (const crop of meta) {
  const stageNames = [1, 2, 3, 4, 5].map((n) => `${crop.nodePrefix}_Stage_${n}`);
  const { H, W } = stageInfo(crop.nodePrefix);

  // Five-stage lineup: frame the whole 5.7 m bed.
  const lineTarget = [0, 0, Math.max(0.22, H * 0.42)];
  const dir = [0.22, -1, 0.36];
  const dn = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]);
  const lineDist = (5.75 / 2) / TAN_HALF_H;
  const lineLoc = [lineTarget[0] + (dir[0] / dn) * lineDist, lineTarget[1] + (dir[1] / dn) * lineDist, lineTarget[2] + (dir[2] / dn) * lineDist];
  const shot = await ba.render.frame({
    path: `${PREV}/crop-${crop.id}.png`,
    width: 1024,
    height: 600,
    samples: 40,
    view: { location: lineLoc, target: lineTarget, lens: 50 },
    isolate: [...stageNames, 'Prev_*'],
    attach: 'none',
  });
  lineups.push({ id: crop.id, name: crop.name, category: crop.category, path: shot.path, bytes: shot.bytes, width: shot.width, height: shot.height });

  // Mature close-up: stage 5 only.
  const { view } = viewFor(STAGE_X[4], H, Math.max(1.05, H * 1.35, W * 1.38));
  const close = await ba.render.frame({
    path: `${PREV}/crop-${crop.id}-mature.png`,
    width: 640,
    height: 640,
    samples: 48,
    view,
    isolate: [`${crop.nodePrefix}_Stage_5`, 'Prev_*'],
    attach: 'none',
  });
  mature.push({ id: crop.id, name: crop.name, category: crop.category, path: close.path, bytes: close.bytes, width: close.width, height: close.height });
}

// ---------------------------------------------------------- contact sheets --
const cropsLineup = lineups.filter((l) => meta.find((m) => m.id === l.id).category === 'crop');
const cropsMature = mature.filter((l) => meta.find((m) => m.id === l.id).category === 'crop');
const flowersLineup = lineups.filter((l) => meta.find((m) => m.id === l.id).category === 'flower');
const flowersMature = mature.filter((l) => meta.find((m) => m.id === l.id).category === 'flower');

const sheets = [];
async function sheet({ file, items, cols, tileWidth, tileHeight, title, label, empty = false }) {
  if (items.length === 0) return null;
  const res = await ba.render.contact_sheet({
    path: `${PREV}/${file}`,
    images: items.map((i) => i.path),
    cols,
    tile_width: tileWidth,
    tile_height: tileHeight,
    gutter: 8,
    title,
    labels: items.map((i) => label(i)),
    label_position: 'above',
  });
  sheets.push({ file, path: res.path, bytes: res.bytes, width: res.width, height: res.height, cols: res.cols, rows: res.rows, cells: res.cells });
  return res;
}

await sheet({
  file: 'hm-crops-lineups.png',
  items: cropsLineup,
  cols: 3,
  tileWidth: 640,
  tileHeight: 375,
  title: 'HM crops — growth stages 1-5 (sprout, seedling, young, maturing, mature) | original procedural low-poly | Baku / Blender EEVEE',
  label: (i) => `${i.name} — stages 1-5`,
});
await sheet({
  file: 'hm-crops-mature.png',
  items: cropsMature,
  cols: 5,
  tileWidth: 400,
  tileHeight: 400,
  title: 'HM crops — mature / harvest-ready stage 5 | original procedural low-poly | Baku / Blender EEVEE',
  label: (i) => i.name,
});
if (flowersLineup.length) {
  await sheet({
    file: 'hm-flowers-lineups.png',
    items: flowersLineup,
    cols: 2,
    tileWidth: 640,
    tileHeight: 375,
    title: 'HM flower extras — growth stages 1-5 | original procedural low-poly | Baku / Blender EEVEE',
    label: (i) => `${i.name} — stages 1-5`,
  });
  await sheet({
    file: 'hm-flowers-mature.png',
    items: flowersMature,
    cols: 4,
    tileWidth: 360,
    tileHeight: 360,
    title: 'HM flower extras — mature stage 5 | original procedural low-poly | Baku / Blender EEVEE',
    label: (i) => i.name,
  });
}

return { previewsDir: PREV, lineups, mature, sheets, colorManagement: cm };
