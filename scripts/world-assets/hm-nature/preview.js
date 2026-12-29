// preview.js — optional Baku preview of the HM nature pack (preview only; it
// never exports or edits an asset GLB).
//
// Run (see README.md / run.sh):
//   ba --session hm-nature-preview session.reset --width 1280 --height 800 --samples 48
//   ba --session hm-nature-preview script scripts/world-assets/hm-nature/preview.js \
//      --root . --timeout_ms 900000 \
//      --params '{"outDir":"<abs>/gameweb/public/world-assets/hm/nature","previewDir":"<abs>/gameweb/public/world-assets/hm/previews/nature"}'
//
// Imports the generated GLBs with Blender's glTF importer, scatters them into
// a small cozy-meadow diorama and renders two EEVEE stills: pack.png (whole
// pack) and meadow.png (instanced-grass close-up). Only the preview PNGs are
// written. The stage (sky, suns, ground, pond) is preview-only.
import bpy from 'bpy';
import {
  clearPreviewScene,
  previewMaterial,
  sky,
  sun,
  ground,
  colorManagement,
  renderSettings,
} from './lib/stage.mjs';

const D = bpy.data;
const C = bpy.context;
const OUT = params.outDir;
const PREV = params.previewDir;
const TAU = Math.PI * 2;

// Deterministic mulberry32 for scatter (kept local; no Node builtins here).
function rng(seed = 1) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

clearPreviewScene();

// ---------------------------------------------------------------- stage ----
sky({ horizon: '#F8EACD', zenith: '#9FC6E4', strength: 0.95 });
sun({ energy: 3.3, hex: '#FFF2DC', rotation: [0.95, 0, -0.55], angle: 0.12 });
sun({ energy: 0.85, hex: '#CFE0FF', rotation: [1.0, 0, 1.1], angle: 0.3, shadow: false, name: 'Prev_Fill' });
ground({ hex: '#86A656', size: 110, roughness: 0.97 });

// A preview-only pond with a soft sand rim for the lilypads and reeds.
function addDisc(name, cx, cy, rx, ry, z, matName, hex, opts) {
  const mat = previewMaterial(matName, hex, opts);
  const n = 40;
  const verts = [[cx, cy, z]];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    verts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry, z]);
  }
  const faces = [];
  for (let i = 0; i < n; i++) faces.push([0, 1 + i, 1 + ((i + 1) % n)]);
  const me = D.meshes.new(name);
  me.from_pydata(verts, [], faces);
  me.update();
  me.materials.append(mat);
  const ob = D.objects.new(name, me);
  C.scene.collection.objects.link(ob);
  return ob;
}
const POND = { x: -4.3, y: 0.1, rx: 1.15, ry: 0.92 };
addDisc('Prev_PondRim', POND.x, POND.y, POND.rx + 0.16, POND.ry + 0.14, 0.012, 'Prev_Sand', '#C9B88F', { roughness: 0.95 });
addDisc('Prev_PondWater', POND.x, POND.y, POND.rx, POND.ry, 0.02, 'Prev_Water', '#78B3D6', { roughness: 0.14, specular: 0.6 });

// -------------------------------------------------------------- imports ----
const ASSET_FILES = {
  'grass-tuft': 'grass-tuft.glb',
  'grass-tuft-b': 'grass-tuft-b.glb',
  'grass-tall': 'grass-tall.glb',
  oak: 'oak.glb',
  pine: 'pine.glb',
  bush: 'bush.glb',
  'flower-bush': 'flower-bush.glb',
  flowers: 'flowers.glb',
  rock: 'rock.glb',
  mushroom: 'mushroom.glb',
  reeds: 'reeds.glb',
  lilypad: 'lilypad.glb',
};

const templates = {};
for (const [id, file] of Object.entries(ASSET_FILES)) {
  const before = new Set(D.objects);
  bpy.ops.import_scene.gltf({ filepath: `${OUT}/${file}` });
  const added = Array.from(D.objects).filter((o) => !before.has(o));
  const roots = added.filter((o) => o.parent === null);
  if (roots.length !== 1) throw new Error(`expected one root object for ${file}, got ${roots.length}`);
  templates[id] = roots;
}

let instanceCounter = 0;
// Place one instance of an imported template. Objects share mesh data; a
// per-instance Empty carries location/yaw/scale so the importer's Y-up -> Z-up
// mesh conversion is preserved.
function place(id, x, y, { rot = 0, scale = 1, z = 0 } = {}) {
  if (!templates[id]) throw new Error(`unknown template: ${id}`);
  const group = D.objects.new(`G_${id}_${instanceCounter++}`, null);
  C.scene.collection.objects.link(group);
  for (const src of templates[id]) {
    const ob = src.copy();
    ob.data = src.data;
    ob.parent = group;
    C.scene.collection.objects.link(ob);
  }
  group.location = [x, y, z];
  group.rotation_euler = [0, 0, rot];
  group.scale = [scale, scale, scale];
  return group;
}

// --------------------------------------------------------- hero layout -----
place('oak', -2.8, 1.2, { rot: 0.35 });
place('pine', 3.2, 2.35, { rot: -0.35, scale: 0.95 });
place('bush', -0.8, 0.12, { rot: 0.3 });
place('flower-bush', 0.6, -0.5, { rot: -0.25 });
place('bush', 2.25, 0.85, { rot: 1.15, scale: 0.88 });
place('flower-bush', -1.9, 2.0, { rot: 0.9, scale: 0.82 });
place('rock', -0.6, -1.6, { rot: 0.4, scale: 0.95 });
place('rock', 2.15, -1.2, { rot: 1.5, scale: 0.62 });
place('rock', 1.35, 2.55, { rot: 2.2, scale: 0.7 });
place('mushroom', -1.3, -1.25, { rot: 0.2, scale: 1.25 });
place('mushroom', 1.7, -0.3, { rot: 2.0, scale: 0.95 });
place('reeds', 4.55, 0.55, { rot: 0.4, scale: 0.95 });
place('reeds', 4.85, 1.35, { rot: 2.0, scale: 0.78 });
place('lilypad', -4.45, 0.2, { rot: 0.4, scale: 0.9, z: 0.024 });
place('lilypad', -3.95, 0.55, { rot: 2.2, scale: 0.64, z: 0.024 });

// ------------------------------------------------------------- scatter -----
const rnd = rng(20261229);
const avoids = [
  { x: POND.x, y: POND.y, rx: POND.rx + 0.22, ry: POND.ry + 0.22, ellipse: true },
  { x: -2.8, y: 1.2, r: 0.58 },
  { x: 3.2, y: 2.35, r: 0.42 },
  { x: -0.8, y: 0.12, r: 0.36 },
  { x: 0.6, y: -0.5, r: 0.38 },
  { x: 2.25, y: 0.85, r: 0.3 },
  { x: -1.9, y: 2.0, r: 0.3 },
  { x: -1.3, y: -1.25, r: 0.3 },
  { x: 2.15, y: -1.2, r: 0.32 },
  { x: 1.7, y: -0.3, r: 0.26 },
];
function blocked(x, y, pad = 0) {
  for (const a of avoids) {
    if (a.ellipse) {
      const dx = (x - a.x) / (a.rx + pad);
      const dy = (y - a.y) / (a.ry + pad);
      if (dx * dx + dy * dy < 1) return true;
    } else if (Math.hypot(x - a.x, y - a.y) < a.r + pad) {
      return true;
    }
  }
  return false;
}

// Short meadow tufts: hundreds of instances, mixed A/B, random yaw + scale.
let grassCount = 0;
for (let tries = 0; tries < 12000 && grassCount < 520; tries++) {
  const x = -6.4 + rnd() * 12.8;
  const y = -6.8 + rnd() * 12.4;
  if (blocked(x, y)) continue;
  // Dense in the camera foreground, thinner toward the back.
  if (y > 0.2 && rnd() > 0.62) continue;
  const id = rnd() < 0.35 ? 'grass-tuft-b' : 'grass-tuft';
  place(id, x, y, { rot: rnd() * TAU, scale: 0.72 + rnd() * 0.58 });
  grassCount++;
}

// Tall grass around the edges / back of the meadow.
let tallCount = 0;
for (let tries = 0; tries < 6000 && tallCount < 32; tries++) {
  const x = -6.0 + rnd() * 12.0;
  const y = -6.0 + rnd() * 11.2;
  if (blocked(x, y, 0.05)) continue;
  const edge = y > 3.0 || Math.abs(x) > 4.35 || (Math.abs(x) > 2.8 && y > -0.5);
  if (!edge) continue;
  place('grass-tall', x, y, { rot: rnd() * TAU, scale: 0.82 + rnd() * 0.28 });
  tallCount++;
}

// Mixed flowers scattered through the foreground meadow.
let flowerCount = 0;
for (let tries = 0; tries < 8000 && flowerCount < 62; tries++) {
  const x = -4.6 + rnd() * 9.2;
  const y = -6.2 + rnd() * 5.8;
  if (blocked(x, y, 0.04)) continue;
  if (Math.hypot(x + 0.6, y + 1.6) < 0.62) continue; // keep the hero rock clear
  place('flowers', x, y, { rot: rnd() * TAU, scale: 0.85 + rnd() * 0.38 });
  flowerCount++;
}

// Templates are only blueprints: remove their originals so they don't render
// at the world origin. Mesh data stays alive through the instances.
for (const objs of Object.values(templates)) {
  for (const ob of objs) D.objects.remove(ob, { do_unlink: true });
}

// --------------------------------------------------------------- render ----
const cm = colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });
renderSettings({ width: 1280, height: 800, samples: 48 });

const views = [
  {
    file: 'pack.png',
    label: 'HM nature pack diorama',
    view: { location: [0.65, -12.6, 5.15], target: [0.2, 0.45, 1.55], lens: 42 },
  },
  {
    file: 'meadow.png',
    label: 'Instanced meadow close-up',
    view: { location: [1.3, -5.3, 1.6], target: [0.55, -1.0, 0.55], lens: 38 },
  },
];
const shots = [];
for (const v of views) {
  const shot = await ba.render.frame({ path: `${PREV}/${v.file}`, view: v.view, attach: 'none' });
  shots.push({
    file: v.file,
    label: v.label,
    path: shot.path,
    width: shot.width,
    height: shot.height,
    bytes: shot.bytes,
    engine: shot.engine,
    render_ms: shot.render_ms,
    warnings: shot.warnings ?? [],
  });
}

return {
  outDir: OUT,
  previewDir: PREV,
  importedAssets: Object.keys(templates).length,
  renderedObjects: D.objects.length,
  instances: { grass: grassCount, grassTall: tallCount, flowers: flowerCount, hero: 15 },
  pond: POND,
  colorManagement: cm,
  shots,
};
