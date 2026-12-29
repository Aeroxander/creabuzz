// homestead/props.js — original procedural low-poly homestead props for Creaton.
//
// One Baku/Psychoscript generator for the four-asset "homestead props" pack:
//   well.glb    village stone well: stone ring, timber frame, gable roof,
//               windlass with rope and a hanging bucket
//   bench.glb   slatted wooden garden bench with armrests, a teal cushion and
//               brass bolt heads (faces +Z in glTF)
//   lantern.glb timber post with a warm emissive lantern head and terracotta cap
//   fence.glb   modular picket fence segment, 2.0 m wide and centred on x/z
//
// Run from the repo root (one Baku session per asset; run.sh does all four):
//   export PATH="$HOME/.local/bin:$PATH"
//   export BAKU_RUNTIME_DIR=/tmp/creaton-baku-runtime
//   ba --session creaton-homestead-well session.reset --width 1024 --height 768 --samples 32
//   ba --session creaton-homestead-well script scripts/world-assets/homestead/props.js \
//      --root . --module_paths "$PWD/scripts/world-assets" --timeout_ms 900000 \
//      --params '{"outDir":"<abs>/gameweb/public/world-assets/homestead","previewDir":"<abs>/gameweb/public/world-assets/homestead/previews","asset":"well"}'
//
//   params.asset selects one of: well | bench | lantern | fence
//
// Each invocation builds exactly one asset object ("Well", "Bench", "Lantern",
// "Fence"), exports ONLY that object to <outDir>/<asset>.glb, then builds a
// preview-only stage and renders <previewDir>/<asset>.png (1024x768, EEVEE).
// A single session exporting four objects was deliberately avoided; four clean
// sessions keep each GLB free of preview materials and stage objects.
//
// MeshBuilder / material / rng come from the existing spike library
// (../spike/lib/geo.js) and stage helpers from ../spike/lib/stage.js. Nothing
// in scripts/world-assets/spike/ is modified. Baku only allows imports inside
// its module paths, so run.sh passes --module_paths "$REPO_ROOT/scripts/world-assets"
// (the script's own directory is added automatically).
//
// Conventions: metres; +Y up in glTF (Blender +Z is up, converted on export);
// front faces +Z in glTF (Blender -Y); base at y = 0; centred on x/z.
// Flat-shaded, untextured, named Principled materials only; deterministic
// seeded geometry.
import { MeshBuilder, material, rng } from '../spike/lib/geo.js';
import { sky, sun, ground, colorManagement, renderSettings } from '../spike/lib/stage.js';

const OUT = params.outDir;
const PREV = params.previewDir;
const KIND = params.asset;
if (!['well', 'bench', 'lantern', 'fence'].includes(KIND)) {
  throw new Error(`params.asset must be one of well|bench|lantern|fence (got ${KIND})`);
}
if (!OUT || !PREV) throw new Error('params.outDir and params.previewDir are required');

const ASSET = {
  well: { object: 'Well', file: 'well.glb', preview: 'well.png' },
  bench: { object: 'Bench', file: 'bench.glb', preview: 'bench.png' },
  lantern: { object: 'Lantern', file: 'lantern.glb', preview: 'lantern.png' },
  fence: { object: 'Fence', file: 'fence.glb', preview: 'fence.png' },
}[KIND];

// ------------------------------------------------------------- materials ----
// Named Principled colours shared by the whole pack, so the four props read as
// one set and sit next to the existing café / tree palette. No textures.
function defineMaterials() {
  material('HomesteadTimber', '#6A4A32', { roughness: 0.86 });
  material('HomesteadTimberLight', '#8A623E', { roughness: 0.84 });
  material('HomesteadTimberDark', '#523726', { roughness: 0.88 });
  material('HomesteadWoodWarm', '#B27A48', { roughness: 0.74 });
  material('HomesteadWoodTop', '#C08A55', { roughness: 0.68 });
  material('HomesteadRoof', '#C25B36', { roughness: 0.82 });
  material('HomesteadRoofDark', '#9E4428', { roughness: 0.84 });
  material('HomesteadStone', '#B7A88F', { roughness: 0.93 });
  material('HomesteadStoneDark', '#9C8D76', { roughness: 0.93 });
  material('HomesteadStoneLight', '#C9BAA0', { roughness: 0.92 });
  material('HomesteadShaft', '#5C5145', { roughness: 0.95 });
  material('HomesteadWater', '#3F6E73', { roughness: 0.24, specular: 0.55 });
  material('HomesteadCream', '#F1E4C8', { roughness: 0.9 });
  material('HomesteadTeal', '#4F7770', { roughness: 0.78 });
  material('HomesteadIron', '#3F3C37', { roughness: 0.52, metallic: 0.45 });
  material('HomesteadBrass', '#D2A24C', { roughness: 0.35, metallic: 0.65 });
  // The only emissive material in the pack (core glTF emissiveFactor, plus
  // KHR_materials_emissive_strength when the exporter keeps strength > 1).
  material('HomesteadLanternGlow', '#FFD58A', {
    roughness: 0.35,
    specular: 0.4,
    emission: '#FFB45A',
    emissionStrength: 2.4,
  });
}

// -------------------------------------------------------- geometry helpers ---

// Gable roof / awning slab: top surface from a ridge edge to an eave edge,
// both parallel to X; the slab hangs `thickness` below the top surface.
function slabX(builder, { x0, x1, yRidge, zRidge, yEave, zEave, thickness, mat }) {
  const t = thickness;
  const verts = [
    [x0, yRidge, zRidge], [x1, yRidge, zRidge], [x1, yEave, zEave], [x0, yEave, zEave],
    [x0, yRidge, zRidge - t], [x1, yRidge, zRidge - t], [x1, yEave, zEave - t], [x0, yEave, zEave - t],
  ];
  const faces = [
    [0, 1, 2, 3],
    [7, 6, 5, 4],
    [0, 4, 7, 3],
    [1, 2, 6, 5],
    [0, 1, 5, 4],
    [3, 7, 6, 2],
  ];
  builder._push(verts, faces, mat);
}

// Box rotated about X (pitch) then Z (yaw): reclined backrest slats, rear
// bench posts. Same local vertex order and winding as MeshBuilder#box.
function tiltedBox(builder, { center, size, pitch = 0, yaw = 0, mat }) {
  const [cx, cy, cz] = center;
  const [sx, sy, sz] = size;
  const hx = sx / 2;
  const hy = sy / 2;
  const hz = sz / 2;
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cyw = Math.cos(yaw);
  const syw = Math.sin(yaw);
  const local = [
    [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
    [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz],
  ];
  const verts = local.map(([x, y, z]) => {
    const y1 = y * cp - z * sp;
    const z1 = y * sp + z * cp;
    return [cx + x * cyw - y1 * syw, cy + x * syw + y1 * cyw, cz + z1];
  });
  const faces = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ];
  builder._push(verts, faces, mat);
}

// ================================================================== well ====
// Stone ring: three hand-set courses of blocks around an open shaft, max outer
// radius ~1.10 m. Timber posts + top beam carry a terracotta gable roof whose
// ridge runs along X. A windlass (roller, rope coil, crank) hangs a staved
// bucket over the opening. Overall ~2.2 x 2.76 x 2.2 m, base at z = 0.
function buildWell(b) {
  const rnd = rng(20261229);

  // Three courses of stone blocks. Each box is yawed so local Y is radial.
  function stoneCourse({ count, radius, thickness, width, zMid, height, offset, mats, jitterR, jitterZ, jitterYaw }) {
    for (let i = 0; i < count; i++) {
      const a = offset + (i / count) * Math.PI * 2;
      const r = radius + (rnd() - 0.5) * 2 * jitterR;
      const z = zMid + (rnd() - 0.5) * 2 * jitterZ;
      const yaw = a - Math.PI / 2 + (rnd() - 0.5) * 2 * jitterYaw;
      b.box({
        center: [Math.cos(a) * r, Math.sin(a) * r, z],
        size: [width, thickness, height],
        mat: mats[i % mats.length],
        yaw,
      });
    }
  }
  // Foundations: z 0.00..0.30, no vertical jitter so the base stays at z = 0.
  stoneCourse({
    count: 12, radius: 0.925, thickness: 0.26, width: 0.44,
    zMid: 0.15, height: 0.30, offset: 0.0,
    mats: ['HomesteadStoneDark', 'HomesteadStone', 'HomesteadStone'],
    jitterR: 0.006, jitterZ: 0.0, jitterYaw: 0.03,
  });
  // Second course, staggered by half a block: z ~0.30..0.615.
  stoneCourse({
    count: 12, radius: 0.93, thickness: 0.27, width: 0.44,
    zMid: 0.46, height: 0.31, offset: Math.PI / 12,
    mats: ['HomesteadStone', 'HomesteadStoneLight', 'HomesteadStone', 'HomesteadStoneDark'],
    jitterR: 0.008, jitterZ: 0.004, jitterYaw: 0.03,
  });
  // Overhanging cap stones: outer radius 0.96 + 0.12 = 1.08 m, top ~0.86 m.
  stoneCourse({
    count: 14, radius: 0.955, thickness: 0.24, width: 0.41,
    zMid: 0.74, height: 0.24, offset: 0.11,
    mats: ['HomesteadStoneLight', 'HomesteadStone', 'HomesteadStoneDark', 'HomesteadStone'],
    jitterR: 0.004, jitterZ: 0.003, jitterYaw: 0.012,
  });

  // Dark inner shaft wall with a small lip that hides the cap-stone inner
  // edges, plus a teal water surface ~0.53 m below ground level.
  b.lathe({
    cx: 0, cy: 0, z0: 0, sides: 14,
    mats: 'HomesteadShaft',
    profile: [[0.79, 0.04], [0.79, 0.62], [0.845, 0.62], [0.845, 0.86]],
    capBottom: false,
    capTop: false,
  });
  b.lathe({
    cx: 0, cy: 0, z0: 0, sides: 14,
    mats: 'HomesteadWater',
    profile: [[0.786, 0.50], [0.786, 0.53]],
    capBottom: false,
    capTop: true,
  });

  // Timber frame: two posts seated in the stone ring, knee braces, top beam
  // and a king post under the ridge.
  for (const sx of [-1, 1]) {
    b.baseBox({ cx: sx * 0.80, cy: 0, zb: 0.84, sx: 0.14, sy: 0.14, sz: 1.34, mat: 'HomesteadTimber' });
    b.tube({
      a: [sx * 0.735, 0, 1.86], b: [sx * 0.50, 0, 2.155],
      rA: 0.034, rB: 0.03, sides: 6, mat: 'HomesteadTimberLight',
    });
  }
  b.box({ center: [0, 0, 2.22], size: [1.96, 0.13, 0.13], mat: 'HomesteadTimberDark' });
  b.baseBox({ cx: 0, cy: 0, zb: 2.285, sx: 0.09, sy: 0.09, sz: 0.37, mat: 'HomesteadTimber' });

  // Terracotta gable roof with a ridge cap (ridge along X; eaves overhang).
  const ROOF = { x0: -1.06, x1: 1.06, ridgeZ: 2.70, eaveY: 0.69, eaveZ: 2.25, thick: 0.075 };
  slabX(b, { x0: ROOF.x0, x1: ROOF.x1, yRidge: 0, zRidge: ROOF.ridgeZ, yEave: -ROOF.eaveY, zEave: ROOF.eaveZ, thickness: ROOF.thick, mat: 'HomesteadRoof' });
  slabX(b, { x0: ROOF.x0, x1: ROOF.x1, yRidge: 0, zRidge: ROOF.ridgeZ, yEave: ROOF.eaveY, zEave: ROOF.eaveZ, thickness: ROOF.thick, mat: 'HomesteadRoof' });
  b.box({ center: [0, 0, 2.73], size: [2.16, 0.16, 0.06], mat: 'HomesteadRoofDark' });

  // Windlass: timber roller along X on two support blocks, flanged ends, rope
  // coil, and a crank on the +X side.
  b.tube({ a: [-0.56, 0, 1.70], b: [0.56, 0, 1.70], rA: 0.075, rB: 0.075, sides: 8, mat: 'HomesteadTimberLight', phase: Math.PI / 8 });
  for (const sx of [-1, 1]) {
    b.tube({ a: [sx * 0.44, 0, 1.70], b: [sx * 0.50, 0, 1.70], rA: 0.105, rB: 0.105, sides: 8, mat: 'HomesteadTimberDark', phase: Math.PI / 8 });
    b.baseBox({ cx: sx * 0.60, cy: 0, zb: 1.60, sx: 0.08, sy: 0.18, sz: 0.20, mat: 'HomesteadTimberDark' });
    b.box({ center: [sx * 0.685, 0, 1.70], size: [0.09, 0.10, 0.09], mat: 'HomesteadTimberDark' });
  }
  for (const rx of [0.11, 0.17, 0.23]) {
    b.tube({ a: [rx - 0.022, 0, 1.70], b: [rx + 0.022, 0, 1.70], rA: 0.094, rB: 0.094, sides: 10, mat: 'HomesteadCream' });
  }
  // Crank: axle stub, arm and wooden grip, kept inside the stone-ring footprint.
  b.tube({ a: [0.87, 0, 1.70], b: [0.955, 0, 1.70], rA: 0.03, rB: 0.03, sides: 6, mat: 'HomesteadIron' });
  b.tube({ a: [0.955, 0, 1.70], b: [0.955, -0.17, 1.55], rA: 0.028, rB: 0.024, sides: 6, mat: 'HomesteadIron' });
  b.tube({ a: [0.955, -0.17, 1.55], b: [1.06, -0.17, 1.55], rA: 0.032, rB: 0.032, sides: 6, mat: 'HomesteadWoodTop' });

  // Rope hanging from the coil to the bucket handle, over the well opening.
  const BX = 0.17;
  const BY = -0.02;
  b.tube({ a: [BX, BY, 1.61], b: [BX, BY, 1.45], rA: 0.018, rB: 0.018, sides: 6, mat: 'HomesteadCream' });

  // Staved bucket with two iron hoops and an arched iron handle.
  const bucketBase = 1.00;
  b.lathe({
    cx: BX, cy: BY, z0: bucketBase, sides: 12,
    mats: ['HomesteadTimberDark', 'HomesteadWoodTop', 'HomesteadWoodTop', 'HomesteadTimberDark', 'HomesteadShaft'],
    profile: [[0, 0], [0.13, 0], [0.155, 0.03], [0.19, 0.30], [0.17, 0.30], [0, 0.27]],
    phase: 0.13,
  });
  b.lathe({ cx: BX, cy: BY, z0: bucketBase, sides: 12, mats: 'HomesteadIron', profile: [[0.1655, 0.085], [0.168, 0.11]], capBottom: false, capTop: false, phase: 0.13 });
  b.lathe({ cx: BX, cy: BY, z0: bucketBase, sides: 12, mats: 'HomesteadIron', profile: [[0.180, 0.20], [0.184, 0.225]], capBottom: false, capTop: false, phase: 0.13 });
  const rimZ = bucketBase + 0.295;
  const arch = [
    [BX - 0.185, BY, rimZ], [BX - 0.125, BY, rimZ + 0.125],
    [BX, BY, rimZ + 0.16], [BX + 0.125, BY, rimZ + 0.125], [BX + 0.185, BY, rimZ],
  ];
  for (let i = 0; i < arch.length - 1; i++) {
    b.tube({ a: arch[i], b: arch[i + 1], rA: 0.016, rB: 0.016, sides: 5, mat: 'HomesteadIron' });
  }
}

// ================================================================= bench ====
// Slatted garden bench, 1.83 m wide along X and facing +Z in glTF. Two timber
// side frames carry four seat slats, three gently reclined back slats, a brass
// bolted armrest and a teal cushion with a cream button. Base at z = 0.
function buildBench(b) {
  const X = 0.87; // side-frame centreline
  const LEG_Y = -0.25;

  for (const sx of [-1, 1]) {
    // Front leg rises into the armrest.
    b.baseBox({ cx: sx * X, cy: LEG_Y, zb: 0, sx: 0.075, sy: 0.075, sz: 0.668, mat: 'HomesteadTimber' });
    // Rear post (= back leg), leaning gently back with the backrest.
    tiltedBox(b, {
      center: [sx * X, 0.30, 0.4812], size: [0.075, 0.08, 0.959],
      pitch: -0.0888, mat: 'HomesteadTimber',
    });
    // Armrest bridging front leg to rear post, with a small front overhang.
    b.baseBox({ cx: sx * X, cy: -0.02, zb: 0.667, sx: 0.09, sy: 0.70, sz: 0.055, mat: 'HomesteadWoodTop' });
    // Side stretcher and seat side rail.
    b.box({ center: [sx * X, -0.005, 0.18], size: [0.045, 0.52, 0.055], mat: 'HomesteadTimberLight' });
    b.box({ center: [sx * X, -0.005, 0.44], size: [0.05, 0.58, 0.075], mat: 'HomesteadTimberLight' });
    // Brass bolt heads on the armrest over the two joints.
    for (const by of [LEG_Y, 0.29]) {
      b.ico({ center: [sx * X, by, 0.7235], radius: 0.024, scale: [1, 1, 0.42], mat: 'HomesteadBrass', subdiv: 0 });
    }
  }

  // Four seat slats spanning between the side rails.
  for (const sy of [-0.245, -0.075, 0.095, 0.265]) {
    b.box({ center: [0, sy, 0.4425], size: [1.69, 0.155, 0.045], mat: 'HomesteadWoodWarm' });
  }

  // Three reclined backrest slats, attached to the front faces of the posts.
  for (const sz of [0.645, 0.77, 0.895]) {
    const yPost = 0.30 + (sz - 0.4775) * 0.0891;
    tiltedBox(b, {
      center: [0, yPost - 0.055, sz], size: [1.66, 0.04, 0.13],
      pitch: -0.0888, mat: 'HomesteadWoodWarm',
    });
  }

  // A single soft teal cushion with a cream button — the pack's colour accent.
  b.ico({ center: [0.50, -0.035, 0.505], radius: 0.205, scale: [1.14, 0.96, 0.33], subdiv: 1, jitter: 0.05, seed: 71, mat: 'HomesteadTeal' });
  b.ico({ center: [0.50, -0.035, 0.567], radius: 0.032, scale: [1, 1, 0.5], mat: 'HomesteadCream', subdiv: 0 });
}

// =============================================================== lantern ====
// Timber post on a two-tier stone plinth with a four-panel warm emissive
// lantern head in a timber frame and a terracotta cap (square frustum) with a
// brass finial. Footprint 0.34 m, height ~2.52 m, fully centred on x/z.
function buildLantern(b) {
  // Stone plinth.
  b.baseBox({ cx: 0, cy: 0, zb: 0, sx: 0.34, sy: 0.34, sz: 0.07, mat: 'HomesteadStoneDark' });
  b.baseBox({ cx: 0, cy: 0, zb: 0.07, sx: 0.28, sy: 0.28, sz: 0.08, mat: 'HomesteadStone' });

  // Tapered post with a timber base collar, a cream painted band and two
  // iron bands; the upper band carries four brass studs.
  b.baseBox({ cx: 0, cy: 0, zb: 0.15, sx: 0.13, sy: 0.13, sz: 1.77, mat: 'HomesteadTimber', topX: 0.88, topY: 0.88 });
  b.baseBox({ cx: 0, cy: 0, zb: 0.15, sx: 0.18, sy: 0.18, sz: 0.07, mat: 'HomesteadTimberDark' });
  b.box({ center: [0, 0, 0.625], size: [0.146, 0.146, 0.05], mat: 'HomesteadIron' });
  b.box({ center: [0, 0, 0.72], size: [0.135, 0.135, 0.04], mat: 'HomesteadCream' });
  b.box({ center: [0, 0, 1.55], size: [0.14, 0.14, 0.045], mat: 'HomesteadIron' });
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      b.ico({ center: [sx * 0.071, sy * 0.071, 1.572], radius: 0.019, scale: [1, 1, 0.85], mat: 'HomesteadBrass', subdiv: 0 });
    }
  }

  // Cross bracket, deck and lantern body.
  b.baseBox({ cx: 0, cy: 0, zb: 1.87, sx: 0.30, sy: 0.10, sz: 0.06, mat: 'HomesteadTimberDark' });
  b.baseBox({ cx: 0, cy: 0, zb: 1.92, sx: 0.32, sy: 0.32, sz: 0.045, mat: 'HomesteadTimberDark', topX: 0.92, topY: 0.92 });

  // Warm emissive glass block, wrapped by four corner stiles and eight rails.
  b.box({ center: [0, 0, 2.11], size: [0.22, 0.22, 0.26], mat: 'HomesteadLanternGlow' });
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      b.baseBox({ cx: sx * 0.12, cy: sy * 0.12, zb: 1.955, sx: 0.038, sy: 0.038, sz: 0.315, mat: 'HomesteadTimberDark' });
    }
  }
  for (const s of [-1, 1]) {
    b.box({ center: [0, s * 0.12, 1.975], size: [0.278, 0.04, 0.035], mat: 'HomesteadTimberDark' });
    b.box({ center: [0, s * 0.12, 2.245], size: [0.278, 0.04, 0.035], mat: 'HomesteadTimberDark' });
    b.box({ center: [s * 0.12, 0, 1.975], size: [0.04, 0.278, 0.035], mat: 'HomesteadTimberDark' });
    b.box({ center: [s * 0.12, 0, 2.245], size: [0.04, 0.278, 0.035], mat: 'HomesteadTimberDark' });
  }

  // Terracotta cap (square frustum), dark neck and brass finial ball.
  b.box({ center: [0, 0, 2.34], size: [0.34, 0.34, 0.16], mat: 'HomesteadRoof', topX: 0.2, topY: 0.2 });
  b.baseBox({ cx: 0, cy: 0, zb: 2.42, sx: 0.085, sy: 0.085, sz: 0.025, mat: 'HomesteadRoofDark' });
  b.lathe({
    cx: 0, cy: 0, z0: 2.44, sides: 8, mats: 'HomesteadBrass',
    profile: [[0, 0], [0.038, 0.008], [0.05, 0.035], [0.036, 0.062], [0, 0.075]],
    phase: Math.PI / 8,
  });
}

// ================================================================= fence ====
// Modular picket fence segment: two capped posts at x = ±0.93 (posts sit
// slightly behind the pickets), two horizontal rails, five pointed pickets in
// two wood tones. Width exactly 2.00 m, depth 0.24 m, height 1.04 m; the
// bounding box is centred on x/z. Posts at both ends make segments tile.
function buildFence(b) {
  // Posts are 0.10 m deep at the back (glTF -Z side is Blender +Y, so the
  // pickets sit on the front/Blender -Y face). AABB y: -0.12 .. +0.12.
  for (const sx of [-1, 1]) {
    b.baseBox({ cx: sx * 0.93, cy: 0.06, zb: 0, sx: 0.10, sy: 0.10, sz: 0.96, mat: 'HomesteadTimber' });
    b.baseBox({ cx: sx * 0.93, cy: 0.05, zb: 0.96, sx: 0.14, sy: 0.14, sz: 0.045, mat: 'HomesteadTimberDark' });
    b.baseBox({ cx: sx * 0.93, cy: 0.05, zb: 1.005, sx: 0.085, sy: 0.085, sz: 0.035, mat: 'HomesteadTimberDark' });
  }
  // Two horizontal rails behind the pickets, running into both posts.
  for (const rz of [0.36, 0.72]) {
    b.box({ center: [0, -0.0375, rz], size: [1.80, 0.095, 0.075], mat: 'HomesteadTimberLight' });
  }
  // Five pointed pickets, extruded in XZ in two alternating wood tones.
  for (const px of [-0.6, -0.3, 0, 0.3, 0.6]) {
    b.prismY({
      x: px, y: -0.1025, z: 0.16, thickness: 0.035,
      mat: Math.round((px + 0.6) * 10) % 2 === 0 ? 'HomesteadWoodWarm' : 'HomesteadTimberLight',
      points: [[-0.055, 0], [0.055, 0], [0.055, 0.74], [0, 0.80], [-0.055, 0.74]],
    });
  }
}

// =========================================================== preview stage ===
// Everything below is preview-only: it is built AFTER the asset export and is
// never included in the GLB. Materials use the Prev* prefix so they cannot be
// confused with asset materials.

function defineDressingMaterials() {
  material('PrevGrassA', '#8FA35E', { roughness: 0.97 });
  material('PrevGrassB', '#7C9150', { roughness: 0.97 });
  material('PrevStoneA', '#C0B197', { roughness: 0.94 });
  material('PrevStoneB', '#B3A288', { roughness: 0.94 });
  material('PrevStoneC', '#9C8D76', { roughness: 0.94 });
  material('PrevLeaf', '#4F7C40', { roughness: 0.86 });
  material('PrevLeafLight', '#6C9747', { roughness: 0.84 });
  material('PrevTrunk', '#5F4530', { roughness: 0.9 });
  material('PrevStem', '#6F8F45', { roughness: 0.85 });
  material('PrevTerracotta', '#C06A45', { roughness: 0.88 });
  material('PrevSoil', '#4E3624', { roughness: 0.97 });
  material('PrevFlowerCoral', '#E07852', { roughness: 0.75 });
  material('PrevFlowerCream', '#F6EBD2', { roughness: 0.78 });
  material('PrevFlowerYellow', '#EFBB45', { roughness: 0.75 });
}

function dressSky({ horizon, zenith, strength = 0.94 }) {
  sky({ horizon, zenith, strength });
  sun({ energy: 3.1, hex: '#FFEBCB', rotation: [0.95, 0, -0.68], angle: 0.11 });
  sun({ energy: 0.7, hex: '#CFE0FF', rotation: [1.0, 0, 1.15], angle: 0.3, shadow: false, name: 'Prev_Fill' });
}

// A flat paving flag sitting on the grass (preview-only, 3 cm deep).
function flag(prev, x, y, w, d, yaw, mat) {
  prev.baseBox({ cx: x, cy: y, zb: 0, sx: w, sy: d, sz: 0.03, mat, yaw, topX: 0.96, topY: 0.96 });
}

// A low-poly grass tuft made from a few arching leaf blades.
function tuft(prev, x, y, seed, { blades = 5, size = 0.26 } = {}) {
  const rnd = rng(seed);
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2 + rnd() * 0.9;
    prev.leaf({
      origin: [x + Math.cos(a) * 0.012, y + Math.sin(a) * 0.012, 0],
      yaw: a,
      elevation: 1.0 + rnd() * 0.45,
      curl: 0.8 + rnd() * 0.5,
      length: size * (0.6 + rnd() * 0.55),
      width: size * 0.1,
      fold: 0.14,
      segments: 3,
      mat: i % 2 ? 'PrevGrassA' : 'PrevGrassB',
    });
  }
}

// A little low-poly flower: stem tube + flattened ico head + cream centre.
function flower(prev, x, y, h, mat, seed, lean = [0, 0]) {
  const top = [x + lean[0], y + lean[1], h];
  prev.tube({ a: [x, y, 0], b: top, rA: 0.009, rB: 0.006, sides: 4, mat: 'PrevStem' });
  prev.ico({ center: [top[0], top[1], h + 0.018], radius: 0.05, scale: [1.0, 1.0, 0.5], subdiv: 0, jitter: 0.12, seed, mat });
  prev.ico({ center: [top[0], top[1], h + 0.04], radius: 0.02, scale: [1, 1, 0.6], subdiv: 0, mat: 'PrevFlowerCream' });
}

// A rounded leafy shrub with a short trunk, good for background depth.
function shrub(prev, x, y, r, seed, { trunk = 0.34 } = {}) {
  const rnd = rng(seed);
  prev.baseBox({ cx: x, cy: y, zb: 0, sx: 0.12, sy: 0.12, sz: trunk + r * 0.5, mat: 'PrevTrunk' });
  for (let i = 0; i < 4; i++) {
    const a = i * 1.6 + seed * 0.07;
    prev.ico({
      center: [x + Math.cos(a) * r * 0.42, y + Math.sin(a) * r * 0.4, trunk + r * 0.55 + (i % 2) * r * 0.2],
      radius: r * (i === 0 ? 1.0 : 0.72 + rnd() * 0.16),
      mat: i % 2 ? 'PrevLeaf' : 'PrevLeafLight',
      subdiv: 1,
      jitter: 0.16,
      seed: seed + i,
    });
  }
}

// A terracotta pot with a leafy plant and a few flowers (preview-only).
function pottedPlant(prev, x, y, seed, { potH = 0.28, leafR = 0.2, flowers = 4 } = {}) {
  const rnd = rng(seed);
  prev.lathe({
    cx: x, cy: y, z0: 0, sides: 12, mats: 'PrevTerracotta',
    phase: 0.2,
    profile: [[0, 0], [0.105, 0], [0.12, 0.02], [0.15, potH], [0.165, potH + 0.03], [0.15, potH + 0.03], [0.145, potH - 0.02], [0, potH - 0.02]],
  });
  prev.lathe({ cx: x, cy: y, z0: potH - 0.025, sides: 12, mats: 'PrevSoil', profile: [[0, 0], [0.14, 0], [0.14, 0.02], [0, 0.02]] });
  for (let i = 0; i < 4; i++) {
    const a = i * 1.6 + seed * 0.11;
    prev.ico({
      center: [x + Math.cos(a) * leafR * 0.42, y + Math.sin(a) * leafR * 0.38, potH + 0.1 + leafR * 0.45 + (i % 2) * leafR * 0.22],
      radius: leafR * (i === 0 ? 1.0 : 0.68 + rnd() * 0.16),
      mat: i % 2 ? 'PrevLeaf' : 'PrevLeafLight',
      subdiv: 1,
      jitter: 0.16,
      seed: seed + i,
    });
  }
  for (let i = 0; i < flowers; i++) {
    const a = i * 1.7 + 0.5;
    const fx = x + Math.cos(a) * leafR * 0.78;
    const fy = y + Math.sin(a) * leafR * 0.72;
    const fh = potH + 0.22 + (i % 3) * 0.07;
    prev.tube({ a: [x + Math.cos(a) * 0.03, y + Math.sin(a) * 0.03, potH + 0.1], b: [fx, fy, fh], rA: 0.008, rB: 0.006, sides: 4, mat: 'PrevStem' });
    prev.ico({ center: [fx, fy, fh + 0.02], radius: 0.045, scale: [1, 1, 0.55], subdiv: 0, jitter: 0.12, seed: seed + 20 + i, mat: ['PrevFlowerCoral', 'PrevFlowerYellow', 'PrevFlowerCream'][i % 3] });
  }
}

// Build the preview-only set for the selected asset and render it.
async function renderPreview() {
  defineDressingMaterials();
  const prev = new MeshBuilder();

  if (KIND === 'well') {
    dressSky({ horizon: '#F7E8CE', zenith: '#9DBBD9', strength: 0.93 });
    ground({ hex: '#8A9A5C', size: 180, roughness: 0.96 });
    // Flagstone path leading to the well from the front-right.
    const flags = [
      [-0.38, -1.62, 0.62, 0.45, 0.06, 'PrevStoneA'], [0.30, -1.66, 0.58, 0.42, -0.08, 'PrevStoneB'],
      [-0.42, -2.14, 0.60, 0.44, -0.05, 'PrevStoneB'], [0.26, -2.18, 0.56, 0.42, 0.09, 'PrevStoneA'],
      [-0.50, -2.66, 0.62, 0.46, 0.04, 'PrevStoneC'], [0.20, -2.70, 0.60, 0.44, -0.06, 'PrevStoneA'],
      [-0.58, -3.18, 0.60, 0.44, 0.07, 'PrevStoneA'], [0.12, -3.22, 0.62, 0.46, -0.04, 'PrevStoneB'],
    ];
    for (const [fx, fy, fw, fd, fyaw, fm] of flags) flag(prev, fx, fy, fw, fd, fyaw, fm);
    // Grass tufts around the base and along the path edges.
    const tufts = [
      [-1.55, -0.95, 1.02], [1.62, -0.78, 1.05], [-1.82, 0.42, 0.95], [1.78, 0.62, 1.0],
      [-1.30, 1.25, 0.92], [1.25, 1.35, 0.95], [-1.05, -1.72, 0.85], [1.05, -1.95, 0.9],
      [0.95, -2.68, 0.95], [-1.12, -2.62, 0.9], [-1.95, -1.55, 1.05], [2.02, -1.60, 1.0],
    ];
    tufts.forEach(([tx, ty, ts], i) => tuft(prev, tx, ty, 200 + i, { size: ts }));
    // Flowers at the path edges.
    flower(prev, -0.92, -1.95, 0.26, 'PrevFlowerCoral', 251, [-0.02, -0.02]);
    flower(prev, 0.84, -2.05, 0.22, 'PrevFlowerCream', 252, [0.03, 0.01]);
    flower(prev, 1.22, 0.38, 0.28, 'PrevFlowerYellow', 253, [0.02, 0.02]);
    flower(prev, -1.28, 0.44, 0.24, 'PrevFlowerCoral', 254, [-0.02, 0.01]);
    // Background shrubs for depth and scale.
    shrub(prev, -2.15, 1.72, 0.60, 301);
    shrub(prev, 2.22, 1.52, 0.54, 321);
    shrub(prev, 0.22, 2.35, 0.46, 341, { trunk: 0.3 });
    // Pick up leaf shadows softly without extra lights.
    colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });
    renderSettings({ width: 1024, height: 768, samples: 48 });
    return ba.render.frame({
      path: `${PREV}/well.png`,
      view: { location: [3.2, -5.9, 2.8], target: [0, 0, 1.2], lens: 50 },
      attach: 'none',
    });
  }

  if (KIND === 'bench') {
    dressSky({ horizon: '#F7E8CE', zenith: '#9DBBD9', strength: 0.94 });
    ground({ hex: '#8A9A5C', size: 180, roughness: 0.96 });
    // A small flagstone apron in front of the bench.
    const flags = [
      [-0.68, -0.72, 0.62, 0.40, 0.05, 'PrevStoneA'], [0.0, -0.76, 0.66, 0.42, -0.04, 'PrevStoneB'],
      [0.68, -0.72, 0.62, 0.40, 0.06, 'PrevStoneA'], [-0.34, -1.22, 0.62, 0.40, -0.05, 'PrevStoneC'],
      [0.36, -1.24, 0.64, 0.42, 0.04, 'PrevStoneA'],
    ];
    for (const [fx, fy, fw, fd, fyaw, fm] of flags) flag(prev, fx, fy, fw, fd, fyaw, fm);
    // Planters flanking the bench, plus a few grass tufts.
    pottedPlant(prev, -1.14, 0.34, 401, { potH: 0.28, leafR: 0.21, flowers: 4 });
    pottedPlant(prev, 1.12, 0.42, 421, { potH: 0.24, leafR: 0.18, flowers: 3 });
    const tufts = [
      [-1.28, -0.56, 0.92], [1.28, -0.52, 0.9], [-0.92, -1.62, 0.85], [0.96, -1.68, 0.88],
      [-1.52, -1.15, 0.95], [1.56, -1.1, 0.95], [-1.42, 0.95, 0.9], [1.46, 0.98, 0.9],
    ];
    tufts.forEach(([tx, ty, ts], i) => tuft(prev, tx, ty, 500 + i, { size: ts }));
    flower(prev, -0.74, -0.52, 0.2, 'PrevFlowerCream', 531);
    flower(prev, 0.86, -0.56, 0.22, 'PrevFlowerCoral', 532);
    // Low shrubs behind the bench give the backrest a readable silhouette.
    shrub(prev, -1.42, 1.32, 0.52, 551);
    shrub(prev, 1.52, 1.28, 0.48, 571);
    shrub(prev, 0.18, 1.78, 0.40, 591, { trunk: 0.28 });
    colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });
    renderSettings({ width: 1024, height: 768, samples: 48 });
    return ba.render.frame({
      path: `${PREV}/bench.png`,
      view: { location: [1.7, -2.95, 1.3], target: [0.06, -0.02, 0.5], lens: 50 },
      attach: 'none',
    });
  }

  if (KIND === 'lantern') {
    // Slightly later-day light so the warm lantern glow reads, while keeping
    // the same procedural sky / sun stage as the other previews.
    dressSky({ horizon: '#F5DDB8', zenith: '#86A7C9', strength: 0.86 });
    sun({ energy: 2.45, hex: '#FFE3BD', rotation: [0.98, 0, 0.72], angle: 0.14, name: 'Prev_Key' });
    sun({ energy: 0.55, hex: '#CFE0FF', rotation: [1.0, 0, -1.05], angle: 0.3, shadow: false, name: 'Prev_Fill2' });
    ground({ hex: '#869658', size: 180, roughness: 0.96 });
    // Stepping stones leading past the post.
    const flags = [
      [0.10, -0.62, 0.52, 0.40, 0.08, 'PrevStoneA'], [-0.04, -1.12, 0.48, 0.38, -0.06, 'PrevStoneB'],
      [0.12, -1.62, 0.50, 0.38, 0.05, 'PrevStoneC'], [-0.02, -2.12, 0.48, 0.38, -0.04, 'PrevStoneA'],
    ];
    for (const [fx, fy, fw, fd, fyaw, fm] of flags) flag(prev, fx, fy, fw, fd, fyaw, fm);
    const tufts = [
      [-0.44, -0.34, 0.78], [0.46, -0.28, 0.8], [-0.52, 0.34, 0.8], [0.5, 0.38, 0.82],
      [-0.9, -0.85, 0.9], [0.92, -0.9, 0.88], [-0.82, -1.62, 0.9], [0.92, -1.72, 0.86],
      [-1.45, 0.32, 1.0], [1.5, 0.42, 0.95], [0.42, 1.35, 0.95], [-0.48, 1.5, 0.95],
    ];
    tufts.forEach(([tx, ty, ts], i) => tuft(prev, tx, ty, 600 + i, { size: ts }));
    flower(prev, -0.3, 0.25, 0.26, 'PrevFlowerCream', 641, [-0.02, 0.02]);
    flower(prev, 0.36, 0.26, 0.22, 'PrevFlowerCoral', 642, [0.02, 0.02]);
    flower(prev, 0.34, -0.36, 0.2, 'PrevFlowerYellow', 643, [0.02, -0.01]);
    // Background shrubs, kept clear of the post and the path.
    shrub(prev, -1.48, 1.18, 0.58, 661);
    shrub(prev, 1.58, 1.02, 0.54, 681);
    shrub(prev, -0.28, 1.92, 0.44, 701, { trunk: 0.3 });
    colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });
    renderSettings({ width: 1024, height: 768, samples: 64 });
    return ba.render.frame({
      path: `${PREV}/lantern.png`,
      view: { location: [1.8, -5.2, 2.2], target: [0, 0, 1.3], lens: 50 },
      attach: 'none',
    });
  }

  // fence
  dressSky({ horizon: '#F7E8CE', zenith: '#9DBBD9', strength: 0.94 });
  ground({ hex: '#8A9A5C', size: 180, roughness: 0.96 });
  // A small flower bed in front of the fence and a flagstone path beyond it.
  const flags = [
    [-0.58, -1.26, 0.6, 0.42, 0.06, 'PrevStoneA'], [0.04, -1.3, 0.62, 0.42, -0.05, 'PrevStoneB'],
    [0.64, -1.28, 0.58, 0.42, 0.05, 'PrevStoneA'], [-0.3, -1.8, 0.62, 0.42, -0.04, 'PrevStoneC'],
    [0.34, -1.82, 0.6, 0.42, 0.05, 'PrevStoneA'], [-0.58, -2.32, 0.58, 0.4, 0.03, 'PrevStoneB'],
    [0.06, -2.34, 0.62, 0.42, -0.05, 'PrevStoneA'], [0.68, -2.32, 0.56, 0.4, 0.04, 'PrevStoneC'],
  ];
  for (const [fx, fy, fw, fd, fyaw, fm] of flags) flag(prev, fx, fy, fw, fd, fyaw, fm);
  const tufts = [
    [-0.92, -0.32, 0.74], [-0.62, -0.5, 0.7], [-0.31, -0.36, 0.72], [0.0, -0.52, 0.7],
    [0.31, -0.35, 0.72], [0.62, -0.5, 0.7], [0.92, -0.32, 0.74],
    [-1.2, -0.95, 0.9], [1.22, -0.98, 0.9], [-1.35, 0.75, 0.95], [1.38, 0.72, 0.95],
  ];
  tufts.forEach(([tx, ty, ts], i) => tuft(prev, tx, ty, 800 + i, { size: ts }));
  const blooms = [
    [-0.66, -0.42, 0.24, 'PrevFlowerCoral'], [-0.38, -0.46, 0.2, 'PrevFlowerCream'],
    [-0.02, -0.36, 0.26, 'PrevFlowerYellow'], [0.34, -0.46, 0.22, 'PrevFlowerCoral'],
    [0.64, -0.38, 0.25, 'PrevFlowerCream'], [-0.5, -0.62, 0.2, 'PrevFlowerYellow'],
    [0.5, -0.64, 0.22, 'PrevFlowerCoral'],
  ];
  blooms.forEach(([fx, fy, fh, fm], i) => flower(prev, fx, fy, fh, fm, 840 + i, [i % 2 ? 0.02 : -0.02, 0]));
  shrub(prev, -1.55, 1.05, 0.56, 861);
  shrub(prev, 1.58, 1.1, 0.54, 881);
  shrub(prev, -0.2, 1.85, 0.42, 901, { trunk: 0.3 });
  colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });
  renderSettings({ width: 1024, height: 768, samples: 48 });
  return ba.render.frame({
    path: `${PREV}/fence.png`,
    view: { location: [1.58, -3.05, 1.4], target: [0.065, 0, 0.52], lens: 50 },
    attach: 'none',
  });
}

// ------------------------------------------------------------------ build ---
defineMaterials();
const b = new MeshBuilder();
if (KIND === 'well') buildWell(b);
else if (KIND === 'bench') buildBench(b);
else if (KIND === 'lantern') buildLantern(b);
else buildFence(b);

const assetObject = b.build(ASSET.object);

// Export ONLY the asset object; preview materials and stage dressing are
// created later and are never part of the GLB.
const exported = await ba.export.glb({ path: `${OUT}/${ASSET.file}`, objects: [ASSET.object] });

// Preview render (preview-only stage, 1024x768 EEVEE).
const shot = await renderPreview();

return {
  asset: KIND,
  object: assetObject.name,
  export: exported,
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
