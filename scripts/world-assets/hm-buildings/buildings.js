// hm-buildings/buildings.js — original Harvest-Moon-inspired procedural
// farmstead buildings for the Creaton world.
//
// One Baku/Psychoscript generator for the six-asset HM buildings pack:
//   farmhouse.glb       cream/timber cottage, terracotta gable roof, chimney
//   barn.glb            red gambrel barn, cream X-braced double doors, hayloft
//   chicken-coop.glb    raised cream/red coop, wire window, ramp, hen, nest box
//   shipping-bin.glb    chunky oak chest, ajar arched lid, iron straps, SHIP plaque
//   windmill.glb        tapered octagonal tower, lattice sails, terracotta cap
//   village-store.glb   sage/cream shop, striped awning, FRESH sign, crates
//
// Optional Alderwick skin (backwards compatible; omit params.style for HM):
//   params.style = "alderwick" re-colours the same named materials through
//   ./lib/alderwick.mjs, changes the store/bin signage to PANTRY / SHARE, uses a
//   golden-hour preview stage, and adds the Alderwick-only meeting-house asset
//   (HALL sign, belfry, central double door). With params.style omitted the
//   palette, signs, preview stage and asset list are exactly the HM pack, so
//   default rebuilds stay byte-identical.
//
// Run from the repo root (run.sh builds all six, one clean Baku session each):
//   export PATH="$HOME/.local/bin:$PATH"
//   export BAKU_RUNTIME_DIR=/tmp/creaton-baku-runtime
//   ba --session hm-buildings-farmhouse session.reset --width 1024 --height 768 --samples 32
//   ba --session hm-buildings-farmhouse script scripts/world-assets/hm-buildings/buildings.js \
//      --root . --timeout_ms 900000 \
//      --params '{"outDir":"<abs>/gameweb/public/world-assets/hm/buildings","previewDir":"<abs>/gameweb/public/world-assets/hm/previews/buildings","asset":"farmhouse"}'
//
// params.asset selects one of: farmhouse | barn | chicken-coop | shipping-bin |
// windmill | village-store
//
// Each invocation builds one asset object, exports ONLY that object to
// <outDir>/<asset>.glb, then builds a preview-only stage and renders
// <previewDir>/<asset>.png (1024x768, EEVEE). All shared palette materials are
// defined up front; only the ones actually used by the mesh are attached to
// the exported object.
//
// Conventions: metres; +Y up in glTF (Blender +Z is up, converted on export);
// front faces +Z in glTF (Blender -Y); base at y = 0; centred on x/z except
// the coop's side nest box. Flat-shaded, untextured, named Principled
// materials only; deterministic geometry (fixed constants + seeded PRNGs).
// All geometry is original procedural work inspired by the Harvest Moon
// reference; no third-party or extracted assets.
import { MeshBuilder, material, rng, vadd, vsub, vmul, vcross, vnorm, vlerp } from './lib/geo.js';
import { ASSET_BY_ID } from './assets.mjs';
import {
  ALDERWICK_MEETING_HOUSE,
  ALDERWICK_PREVIEW_STAGE,
  ALDERWICK_SIGNS,
  alderwickPaletteFor,
} from './lib/alderwick.mjs';
import {
  definePreviewMaterials,
  dressStage,
  flagPath,
  tufts,
  flower,
  shrub,
  tree,
  pottedPlant,
  picketFence,
  hayBale,
  barrel,
  produceCrate,
  pumpkin,
} from './lib/preview.js';

const OUT = params.outDir;
const PREV = params.previewDir;
const KIND = params.asset;
// Style skin selection. Anything other than "alderwick" keeps the original HM
// paths (palette, signs, preview stage, six-asset list) byte-for-byte.
const STYLE = params.style === 'alderwick' ? 'alderwick' : 'hm';
const ASSET_TABLE =
  STYLE === 'alderwick'
    ? { ...ASSET_BY_ID, [ALDERWICK_MEETING_HOUSE.id]: ALDERWICK_MEETING_HOUSE }
    : ASSET_BY_ID;
if (!ASSET_TABLE[KIND]) {
  throw new Error(
    `params.asset must be one of ${Object.keys(ASSET_TABLE).join('|')} (got ${KIND})`,
  );
}
if (!OUT || !PREV) throw new Error('params.outDir and params.previewDir are required');
const ASSET = ASSET_TABLE[KIND];
// Alderwick signage overrides (text + lettering fit); null on the HM path.
const SIGN = STYLE === 'alderwick' ? ALDERWICK_SIGNS[KIND] : null;

// ------------------------------------------------------------- materials ----
// Shared palette for the whole pack so every asset sits in the same world.
function defineMaterials() {
  // Alderwick resolves the same material names to a new palette. On the HM
  // path `pal` is null and M() is the original material(name, hex, opts).
  const pal = STYLE === 'alderwick' ? alderwickPaletteFor(KIND) : null;
  const M = (name, hex, opts) => {
    const over = pal && pal[name];
    if (!over) return material(name, hex, opts);
    return material(name, over.hex, over.opts ? { ...opts, ...over.opts } : opts);
  };
  // cream plaster
  M('HM_Plaster', '#F4E6C8', { roughness: 0.92 });
  M('HM_PlasterShade', '#E9D3AB', { roughness: 0.93 });
  M('HM_PlasterLight', '#FAF0DA', { roughness: 0.92 });
  // cream trim + timber
  M('HM_CreamTrim', '#F6EDD8', { roughness: 0.82 });
  M('HM_CreamShade', '#EADCB9', { roughness: 0.85 });
  M('HM_TimberDark', '#5A3B28', { roughness: 0.86 });
  M('HM_Timber', '#7A5334', { roughness: 0.86 });
  M('HM_TimberLight', '#A9794C', { roughness: 0.84 });
  // oak / honey wood
  M('HM_Oak', '#C08A55', { roughness: 0.72 });
  M('HM_OakLight', '#D5A26B', { roughness: 0.72 });
  M('HM_OakDark', '#98683D', { roughness: 0.76 });
  // sage / olive
  M('HM_Sage', '#72815A', { roughness: 0.86 });
  M('HM_SageDark', '#586647', { roughness: 0.86 });
  M('HM_SageLight', '#8E9D6E', { roughness: 0.84 });
  // terracotta / orange roofs
  M('HM_RoofOrange', '#D2602F', { roughness: 0.82 });
  M('HM_RoofOrangeLight', '#E0773F', { roughness: 0.8 });
  M('HM_RoofOrangeDark', '#B24A25', { roughness: 0.84 });
  // red roofs (barn / coop)
  M('HM_RoofRed', '#B63A2E', { roughness: 0.82 });
  M('HM_RoofRedLight', '#CC4B39', { roughness: 0.8 });
  M('HM_RoofRedDark', '#8E2A23', { roughness: 0.84 });
  // barn red paint
  M('HM_BarnRed', '#B83A2E', { roughness: 0.84 });
  M('HM_BarnRedLight', '#CC4A3B', { roughness: 0.82 });
  M('HM_BarnRedDark', '#93291F', { roughness: 0.86 });
  // stone
  M('HM_Stone', '#B5A68D', { roughness: 0.93 });
  M('HM_StoneDark', '#968873', { roughness: 0.93 });
  M('HM_StoneLight', '#CBBBA0', { roughness: 0.92 });
  M('HM_StoneWarm', '#C2A98C', { roughness: 0.93 });
  M('HM_Brick', '#B5674B', { roughness: 0.92 });
  M('HM_BrickDark', '#96503A', { roughness: 0.92 });
  // doors / teal
  M('HM_DoorTeal', '#3F7770', { roughness: 0.7 });
  M('HM_DoorTealDark', '#2F5B56', { roughness: 0.74 });
  // windows
  M('HM_WindowGlow', '#FFD37F', { roughness: 0.5, emission: '#FFB347', emissionStrength: 0.7 });
  M('HM_WindowWarm', '#FFCB72', { roughness: 0.5, emission: '#FFA53D', emissionStrength: 0.55 });
  M('HM_WindowDark', '#3A2E26', { roughness: 0.9 });
  M('HM_InteriorDark', '#2E241D', { roughness: 0.95 });
  // metal + rope
  M('HM_Iron', '#3F3A34', { roughness: 0.48, metallic: 0.5 });
  M('HM_IronDark', '#2C2925', { roughness: 0.5, metallic: 0.45 });
  M('HM_Brass', '#D9A84E', { roughness: 0.35, metallic: 0.65 });
  M('HM_BrassDark', '#B07F32', { roughness: 0.4, metallic: 0.6 });
  M('HM_Rope', '#C9A56B', { roughness: 0.9 });
  // plants
  M('HM_Leaf', '#5C8B42', { roughness: 0.82 });
  M('HM_LeafLight', '#7FA84E', { roughness: 0.8 });
  M('HM_LeafDeep', '#47703A', { roughness: 0.84 });
  M('HM_Stem', '#6F8F45', { roughness: 0.85 });
  M('HM_FlowerCoral', '#E07852', { roughness: 0.75 });
  M('HM_FlowerYellow', '#EFBB45', { roughness: 0.75 });
  M('HM_FlowerCream', '#F6EBD2', { roughness: 0.78 });
  M('HM_FlowerPink', '#D57A92', { roughness: 0.75 });
  M('HM_FlowerLavender', '#B58BC9', { roughness: 0.76 });
  M('HM_FlowerCentre', '#F3C64E', { roughness: 0.7 });
  M('HM_Terracotta', '#C06A45', { roughness: 0.88 });
  M('HM_TerracottaDark', '#A25538', { roughness: 0.88 });
  M('HM_Soil', '#4E3624', { roughness: 0.97 });
  // hay / straw
  M('HM_Hay', '#E8BB54', { roughness: 0.9 });
  M('HM_HayDark', '#C99A3A', { roughness: 0.9 });
  M('HM_Straw', '#D8AE58', { roughness: 0.92 });
  // produce
  M('HM_TurnipWhite', '#F2E6D2', { roughness: 0.72 });
  M('HM_TurnipPurple', '#9B5E9E', { roughness: 0.72 });
  M('HM_Carrot', '#E9812E', { roughness: 0.76 });
  M('HM_CarrotDark', '#C9651E', { roughness: 0.78 });
  M('HM_Cabbage', '#7FA84E', { roughness: 0.8 });
  M('HM_CabbageLight', '#A3C26A', { roughness: 0.8 });
  // signs / awning / clock
  M('HM_SignCream', '#F4E7CC', { roughness: 0.8 });
  M('HM_SignTeal', '#376A63', { roughness: 0.78 });
  M('HM_SignInk', '#8E2A23', { roughness: 0.8 });
  M('HM_AwningCream', '#F6E9CE', { roughness: 0.92 });
  M('HM_AwningCoral', '#D8623F', { roughness: 0.92 });
  M('HM_ClockFace', '#F7EEDB', { roughness: 0.7 });
  M('HM_Chalk', '#F1E8D4', { roughness: 0.85 });
  // hen
  M('HM_HenCream', '#F3E7CE', { roughness: 0.9 });
  M('HM_HenShade', '#E3D2AE', { roughness: 0.9 });
  M('HM_Beak', '#EFAF3C', { roughness: 0.7 });
  M('HM_Comb', '#D24A36', { roughness: 0.75 });
  M('HM_Eye', '#2B211B', { roughness: 0.5 });
}

// ---------------------------------------------------------- shared helpers ---

// Rectangular beam in the XZ plane (for gable braces, bargeboards, X-braces).
// `width` is measured perpendicular to the beam inside the XZ plane.
function barXZ(b, y, x0, z0, x1, z1, width, thickness, mat) {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const l = Math.hypot(dx, dz) || 1;
  const nx = (-dz / l) * (width / 2);
  const nz = (dx / l) * (width / 2);
  b.prismY({
    x: 0,
    y,
    z: 0,
    thickness,
    mat,
    points: [
      [x0 + nx, z0 + nz],
      [x0 - nx, z0 - nz],
      [x1 - nx, z1 - nz],
      [x1 + nx, z1 + nz],
    ],
  });
}

// Rectangular beam in the YZ plane (for porch brackets, axle supports).
function barYZ(b, x, y0, z0, y1, z1, width, thickness, mat) {
  const dy = y1 - y0;
  const dz = z1 - z0;
  const l = Math.hypot(dy, dz) || 1;
  const ny = (-dz / l) * (width / 2);
  const nz = (dy / l) * (width / 2);
  b.prismX({
    x,
    y: 0,
    z: 0,
    thickness,
    mat,
    points: [
      [y0 + ny, z0 + nz],
      [y0 - ny, z0 - nz],
      [y1 - ny, z1 - nz],
      [y1 + ny, z1 + nz],
    ],
  });
}

// Upward normal of a slab top surface (same rule as MeshBuilder.slab).
function slopeNormal(ridge, eave) {
  const [r0, r1] = ridge;
  const [e0, e1] = eave;
  let n = vcross(vsub(r1, r0), vsub(e0, r0));
  if (n[2] < 0) n = vmul(n, -1);
  return vnorm(n);
}

// Shingled roof slope for a front-gabled roof (ridge along Z, y0..y1).
function roofSlopeZ(b, opts) {
  const {
    side,
    y0,
    y1,
    zRidge,
    xEave,
    zEave,
    xRidge = 0,
    thickness = 0.13,
    baseMat,
    bandMats,
    bands = 5,
    gap = 0.014,
    lift = 0.016,
  } = opts;
  const xr = side * xRidge;
  const ridge = [
    [xr, y0, zRidge],
    [xr, y1, zRidge],
  ];
  const eave = [
    [side * xEave, y0, zEave],
    [side * xEave, y1, zEave],
  ];
  const { normal } = b.slab({ ridge, eave, thickness, mat: baseMat });
  for (let i = 0; i < bands; i++) {
    const t0 = i / bands + (i > 0 ? gap / 2 : 0);
    const t1 = (i + 1) / bands - (i < bands - 1 ? gap / 2 : 0);
    const rA = vadd(vlerp(ridge[0], eave[0], t0), vmul(normal, lift));
    const rB = vadd(vlerp(ridge[1], eave[1], t0), vmul(normal, lift));
    const eA = vadd(vlerp(ridge[0], eave[0], t1), vmul(normal, lift));
    const eB = vadd(vlerp(ridge[1], eave[1], t1), vmul(normal, lift));
    b.slab({
      ridge: [rA, rB],
      eave: [eA, eB],
      thickness: lift + 0.035,
      mat: bandMats[i % bandMats.length],
    });
  }
}

// Cream bargeboard along a front-gable roof edge, in the XZ plane at y.
function bargeboardZ(b, opts) {
  const { side, y, zRidge, xEave, zEave, xRidge = 0, drop = 0.16, thickness = 0.07, mat } = opts;
  const xr = side * xRidge;
  const xe = side * xEave;
  const dx = xe - xr;
  const dz = zEave - zRidge;
  // upward roof normal in XZ
  let nx = side > 0 ? -dz : dz;
  let nz = side > 0 ? dx : -dx;
  const l = Math.hypot(nx, nz) || 1;
  nx /= l;
  nz /= l;
  const A = [xr, zRidge];
  const B = [xe, zEave];
  const C = [xe - nx * drop, zEave - nz * drop];
  const D = [xr - nx * drop, zRidge - nz * drop];
  const pts = side > 0 ? [A, D, C, B] : [A, B, C, D];
  b.prismY({ x: 0, y, z: 0, points: pts, thickness, mat });
}

// Ridge cap box for a ridge along Z at x = xMid.
function ridgeCapZ(b, { xMid = 0, z, y0, y1, width = 0.2, height = 0.075, mat }) {
  b.box({
    center: [xMid, (y0 + y1) / 2, z + height / 2 - 0.018],
    size: [width, y1 - y0 + 0.02, height],
    mat,
  });
}

// Gable wall strip (trapezoid or triangle) in the front/back wall plane.
function gableWallY(b, { y, thickness, points, mat }) {
  b.prismY({ x: 0, y, z: 0, points, thickness, mat });
}

// Stone plinth: dark base box plus two courses of individually coloured,
// slightly proud ashlar blocks on the front, back and both sides.
function stoneBase(b, { x0, x1, y0, y1, z0 = 0, zTop, rowH = 0.17, minW = 0.4, maxW = 0.78, seed = 7, blockDepth = 0.06 }) {
  b.box({
    center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + zTop) / 2],
    size: [x1 - x0, y1 - y0, zTop - z0],
    mat: 'HM_StoneDark',
  });
  const rnd = rng(seed);
  const rows = Math.max(1, Math.round((zTop - z0) / rowH));
  const rh = (zTop - z0) / rows;
  const mats = ['HM_Stone', 'HM_StoneLight', 'HM_StoneWarm', 'HM_Stone'];
  // front and back, running along X
  for (const [yy, dir] of [
    [y0, -1],
    [y1, 1],
  ]) {
    for (let r = 0; r < rows; r++) {
      let x = x0;
      while (x < x1 - 0.01) {
        let w = Math.min(x1 - x, minW + rnd() * (maxW - minW));
        if (x1 - (x + w) < minW * 0.72) w = x1 - x;
        const mat = mats[Math.floor(rnd() * mats.length)];
        const zc = z0 + (r + 0.5) * rh;
        b.box({
          center: [x + w / 2, yy + dir * (blockDepth / 2 - 0.005), zc],
          size: [w - 0.024, blockDepth, rh - 0.022],
          mat,
        });
        x += w;
      }
    }
  }
  // sides, running along Y
  for (const [xx, dir] of [
    [x0, -1],
    [x1, 1],
  ]) {
    for (let r = 0; r < rows; r++) {
      let y = y0;
      while (y < y1 - 0.01) {
        let w = Math.min(y1 - y, minW + rnd() * (maxW - minW));
        if (y1 - (y + w) < minW * 0.72) w = y1 - y;
        const mat = mats[Math.floor(rnd() * mats.length)];
        const zc = z0 + (r + 0.5) * rh;
        b.box({
          center: [xx + dir * (blockDepth / 2 - 0.005), y + w / 2, zc],
          size: [blockDepth, w - 0.024, rh - 0.022],
          mat,
        });
        y += w;
      }
    }
  }
}

// --- plants attached to buildings ------------------------------------------

// One small potted-style flower plant at (x, y, z); used in window boxes.
function flowerPlant(b, x, y, z, height, mat, seed, out = [0, 0]) {
  const rnd = rng(seed);
  const tx = x + (rnd() - 0.5) * 0.07;
  const ty = y + out[1] * 0.05;
  const tz = z + height;
  b.tube({ a: [x, y, z], b: [tx, ty, tz], rA: 0.013, rB: 0.008, sides: 4, mat: 'HM_Stem', capStart: false, capEnd: false });
  for (let i = 0; i < 2; i++) {
    b.ico({
      center: [x + (rnd() - 0.5) * 0.1, y + out[1] * 0.04 + (rnd() - 0.5) * 0.05, z + height * (0.4 + i * 0.22)],
      radius: 0.045,
      scale: [1.25, 0.85, 0.5],
      mat: i ? 'HM_LeafLight' : 'HM_Leaf',
      subdiv: 0,
      jitter: 0.18,
      seed: seed + i,
    });
  }
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + rnd();
    b.ico({
      center: [tx + Math.cos(a) * 0.04, ty + Math.sin(a) * 0.032, tz],
      radius: 0.047,
      mat,
      subdiv: 0,
      jitter: 0.15,
      seed: seed + 10 + i,
    });
  }
  b.ico({ center: [tx, ty, tz + 0.018], radius: 0.028, mat: 'HM_FlowerCentre', subdiv: 0 });
}

const FLOWER_MATS = ['HM_FlowerCoral', 'HM_FlowerYellow', 'HM_FlowerCream', 'HM_FlowerPink', 'HM_FlowerLavender'];
const ASSET_PRODUCE_PALETTE = {
  oak: 'HM_Oak',
  oakDark: 'HM_OakDark',
  turnipWhite: 'HM_TurnipWhite',
  turnipPurple: 'HM_TurnipPurple',
  carrot: 'HM_Carrot',
  cabbage: 'HM_Cabbage',
  cabbageLight: 'HM_CabbageLight',
  leaf: 'HM_Leaf',
  leafLight: 'HM_LeafLight',
};

function planterFlowersX(b, { cx, span, y, z, out, seed, count = 5 }) {
  for (let i = 0; i < count; i++) {
    const x = cx - span / 2 + (count === 1 ? span / 2 : (span * i) / (count - 1));
    const mat = FLOWER_MATS[(i + seed) % FLOWER_MATS.length];
    flowerPlant(b, x, y + out * (i % 2 ? 0.04 : -0.02), z, 0.16 + (i % 3) * 0.045, mat, seed + i * 13, [0, out]);
  }
  // trailing greenery over the box lip
  for (let i = 0; i < Math.max(2, Math.round(count / 2)); i++) {
    const x = cx - span / 2 + ((i + 0.4) / Math.max(2, Math.round(count / 2))) * span;
    b.ico({
      center: [x, y + out * 0.15, z - 0.07 - (i % 2) * 0.04],
      radius: 0.07,
      scale: [1.2, 0.9, 0.85],
      mat: i % 2 ? 'HM_Leaf' : 'HM_LeafDeep',
      subdiv: 0,
      jitter: 0.22,
      seed: seed + 41 + i,
    });
  }
}

function planterFlowersY(b, { cy, span, x, z, out, seed, count = 5 }) {
  for (let i = 0; i < count; i++) {
    const y = cy - span / 2 + (count === 1 ? span / 2 : (span * i) / (count - 1));
    const mat = FLOWER_MATS[(i + seed) % FLOWER_MATS.length];
    flowerPlant(b, x + out * (i % 2 ? 0.04 : -0.02), y, z, 0.16 + (i % 3) * 0.045, mat, seed + i * 13, [out, 0]);
  }
  for (let i = 0; i < Math.max(2, Math.round(count / 2)); i++) {
    const y = cy - span / 2 + ((i + 0.4) / Math.max(2, Math.round(count / 2))) * span;
    b.ico({
      center: [x + out * 0.15, y, z - 0.07 - (i % 2) * 0.04],
      radius: 0.07,
      scale: [0.9, 1.2, 0.85],
      mat: i % 2 ? 'HM_Leaf' : 'HM_LeafDeep',
      subdiv: 0,
      jitter: 0.22,
      seed: seed + 41 + i,
    });
  }
}

// Generic window on a wall facing -Y (outward = -1, front) or +Y (+1, back).
function windowY(b, opts) {
  const {
    cx,
    wallY,
    outward,
    z0,
    h,
    w,
    frameW = 0.08,
    frameMat = 'HM_CreamTrim',
    glowMat = 'HM_WindowGlow',
    sillMat = 'HM_CreamShade',
    mullMat = 'HM_CreamTrim',
    vMull = 1,
    hMull = 1,
    shutterMat = null,
    shutterW = 0.3,
    box = null,
    boxSeed = 1,
  } = opts;
  const frameD = 0.09;
  // glass
  b.box({ center: [cx, wallY + outward * 0.015, z0 + h / 2], size: [w, 0.03, h], mat: glowMat });
  // frame
  const fy = wallY + outward * (frameD / 2);
  b.box({ center: [cx, fy, z0 + h + frameW / 2], size: [w + 2 * frameW, frameD, frameW], mat: frameMat });
  b.box({ center: [cx, fy, z0 - frameW / 2], size: [w + 2 * frameW, frameD, frameW], mat: frameMat });
  b.box({ center: [cx - w / 2 - frameW / 2, fy, z0 + h / 2], size: [frameW, frameD, h], mat: frameMat });
  b.box({ center: [cx + w / 2 + frameW / 2, fy, z0 + h / 2], size: [frameW, frameD, h], mat: frameMat });
  // mullions, proud of the glass
  const my = wallY + outward * 0.055;
  for (let i = 1; i <= vMull; i++) {
    const mx = cx - w / 2 + (w * i) / (vMull + 1);
    b.box({ center: [mx, my, z0 + h / 2], size: [0.055, 0.04, h], mat: mullMat });
  }
  for (let i = 1; i <= hMull; i++) {
    const mz = z0 + (h * i) / (hMull + 1);
    b.box({ center: [cx, my, mz], size: [w, 0.04, 0.055], mat: mullMat });
  }
  // sill board
  b.box({
    center: [cx, wallY + outward * 0.09, z0 - frameW - 0.035],
    size: [w + 2 * frameW + 0.16, 0.2, 0.07],
    mat: sillMat,
  });
  // shutters
  if (shutterMat) {
    const sw = shutterW;
    const sh = h + 0.1;
    for (const s of [-1, 1]) {
      const sx = cx + s * (w / 2 + frameW + sw / 2 + 0.015);
      const sy = wallY + outward * 0.065;
      b.box({ center: [sx, sy, z0 + h / 2], size: [sw, 0.055, sh], mat: shutterMat });
      for (let i = 0; i < 4; i++) {
        const sz = z0 + 0.2 + i * ((h - 0.24) / 3);
        b.box({ center: [sx, sy + outward * 0.033, sz], size: [sw * 0.66, 0.022, 0.045], mat: 'HM_DoorTealDark' });
      }
      b.box({ center: [sx, sy + outward * 0.02, z0 + h / 2], size: [sw + 0.03, 0.03, 0.06], mat: 'HM_DoorTealDark' });
      b.box({ center: [sx, sy + outward * 0.02, z0 + 0.08], size: [sw + 0.03, 0.03, 0.06], mat: 'HM_DoorTealDark' });
      b.box({ center: [sx, sy + outward * 0.02, z0 + h - 0.08], size: [sw + 0.03, 0.03, 0.06], mat: 'HM_DoorTealDark' });
    }
  }
  // flower box
  if (box) {
    const bw = box.width || w + 0.34;
    const bd = box.depth || 0.24;
    const bh = box.height || 0.2;
    const topZ = z0 - frameW - 0.02;
    const by = wallY + outward * (0.02 + bd / 2);
    b.box({ center: [cx, by, topZ - bh / 2], size: [bw, bd, bh], mat: 'HM_Oak' });
    b.box({ center: [cx, by, topZ - bh + 0.035], size: [bw + 0.045, bd + 0.045, 0.07], mat: 'HM_OakDark' });
    b.box({ center: [cx, by, topZ - 0.07], size: [bw + 0.045, bd + 0.045, 0.045], mat: 'HM_OakDark' });
    b.box({ center: [cx, by, topZ + 0.012], size: [bw - 0.09, bd - 0.09, 0.035], mat: 'HM_Soil' });
    // brackets
    for (const s of [-1, 1]) {
      const bx = cx + s * (bw / 2 - 0.16);
      b.box({ center: [bx, wallY + outward * 0.1, topZ - bh - 0.05], size: [0.09, 0.2, 0.1], mat: 'HM_OakDark' });
    }
    planterFlowersX(b, {
      cx,
      span: bw - 0.24,
      y: by + outward * 0.02,
      z: topZ + 0.02,
      out: outward,
      seed: boxSeed,
      count: Math.max(3, Math.round(bw / 0.2)),
    });
  }
}

// Generic window on a side wall facing +X (side = +1) or -X (side = -1).
function windowX(b, opts) {
  const {
    side,
    wallX,
    cy,
    z0,
    h,
    w,
    frameW = 0.08,
    frameMat = 'HM_CreamTrim',
    glowMat = 'HM_WindowGlow',
    mullMat = 'HM_CreamTrim',
    vMull = 1,
    hMull = 1,
    box = null,
    boxSeed = 1,
  } = opts;
  const frameD = 0.09;
  b.box({ center: [wallX + side * 0.015, cy, z0 + h / 2], size: [0.03, w, h], mat: glowMat });
  const fx = wallX + side * (frameD / 2);
  b.box({ center: [fx, cy, z0 + h + frameW / 2], size: [frameD, w + 2 * frameW, frameW], mat: frameMat });
  b.box({ center: [fx, cy, z0 - frameW / 2], size: [frameD, w + 2 * frameW, frameW], mat: frameMat });
  b.box({ center: [fx, cy - w / 2 - frameW / 2, z0 + h / 2], size: [frameD, frameW, h], mat: frameMat });
  b.box({ center: [fx, cy + w / 2 + frameW / 2, z0 + h / 2], size: [frameD, frameW, h], mat: frameMat });
  const mx = wallX + side * 0.055;
  for (let i = 1; i <= vMull; i++) {
    const my = cy - w / 2 + (w * i) / (vMull + 1);
    b.box({ center: [mx, my, z0 + h / 2], size: [0.04, 0.055, h], mat: mullMat });
  }
  for (let i = 1; i <= hMull; i++) {
    const mz = z0 + (h * i) / (hMull + 1);
    b.box({ center: [mx, cy, mz], size: [0.04, w, 0.055], mat: mullMat });
  }
  b.box({ center: [wallX + side * 0.09, cy, z0 - frameW - 0.035], size: [0.2, w + 2 * frameW + 0.16, 0.07], mat: 'HM_CreamShade' });
  if (box) {
    const bw = box.width || w + 0.3;
    const bd = box.depth || 0.24;
    const bh = box.height || 0.2;
    const topZ = z0 - frameW - 0.02;
    const bx = wallX + side * (0.02 + bd / 2);
    b.box({ center: [bx, cy, topZ - bh / 2], size: [bd, bw, bh], mat: 'HM_Oak' });
    b.box({ center: [bx, cy, topZ - bh + 0.035], size: [bd + 0.045, bw + 0.045, 0.07], mat: 'HM_OakDark' });
    b.box({ center: [bx, cy, topZ - 0.07], size: [bd + 0.045, bw + 0.045, 0.045], mat: 'HM_OakDark' });
    b.box({ center: [bx, cy, topZ + 0.012], size: [bd - 0.09, bw - 0.09, 0.035], mat: 'HM_Soil' });
    planterFlowersY(b, {
      cy,
      span: bw - 0.24,
      x: bx + side * 0.02,
      z: topZ + 0.02,
      out: side,
      seed: boxSeed,
      count: Math.max(3, Math.round(bw / 0.2)),
    });
  }
}

// Original 3x5 pixel-block lettering, built as raised prisms (no font files).
const FONT = {
  S: ['111', '100', '111', '001', '111'],
  H: ['101', '101', '111', '101', '101'],
  I: ['111', '010', '010', '010', '111'],
  P: ['111', '101', '111', '100', '100'],
  F: ['111', '100', '110', '100', '100'],
  R: ['111', '101', '110', '101', '101'],
  E: ['111', '100', '111', '100', '111'],
  G: ['111', '100', '101', '101', '111'],
  T: ['111', '010', '010', '010', '010'],
  O: ['111', '101', '101', '101', '111'],
  A: ['010', '101', '111', '101', '101'],
  M: ['101', '111', '111', '101', '101'],
  N: ['101', '111', '111', '111', '101'],
  C: ['111', '100', '100', '100', '111'],
  L: ['100', '100', '100', '100', '111'],
  D: ['110', '101', '101', '101', '110'],
  K: ['101', '101', '110', '101', '101'],
  Y: ['101', '101', '010', '010', '010'],
};

// Draw pixel-block text centred on cx, vertically centred on z, on a face at
// `faceY` facing -Y. Returns the measured size.
function blockText(b, { text, cx, z, px, pz, faceY, mat, depth = 0.014, gap = 1 }) {
  const rows = 5;
  const cols = text.length * 3 + (text.length - 1) * gap;
  const x0 = cx - (cols * px) / 2;
  const zTop = z + (rows * pz) / 2;
  let cursor = 0;
  for (const ch of text) {
    const glyph = FONT[ch];
    if (!glyph) throw new Error('No pixel glyph for ' + ch);
    for (let r = 0; r < rows; r++) {
      const row = glyph[r];
      let c = 0;
      while (c < 3) {
        if (row[c] === '1') {
          let c2 = c;
          while (c2 < 3 && row[c2] === '1') c2++;
          const rx0 = x0 + (cursor + c) * px;
          const rx1 = x0 + (cursor + c2) * px;
          const rz1 = zTop - r * pz;
          const rz0 = rz1 - pz;
          b.prismY({
            x: 0,
            y: faceY + depth / 2,
            z: 0,
            thickness: depth,
            mat,
            points: [
              [rx0, rz0],
              [rx1, rz0],
              [rx1, rz1],
              [rx0, rz1],
            ],
          });
          c = c2;
        } else c++;
      }
    }
    cursor += 3 + gap;
  }
  return { width: cols * px, height: rows * pz };
}

// Small green ivy patch with ico leaves + stems (used on the farmhouse).
function ivyPatch(b, { x0, z0, z1, y, seed = 3, wide = 0.3, sideLeaves = false }) {
  const rnd = rng(seed);
  // climbing stems
  b.tube({ a: [x0 - 0.04, y - 0.02, z0], b: [x0 + 0.04, y - 0.03, z0 + 0.5], rA: 0.02, rB: 0.014, sides: 5, mat: 'HM_Stem', capStart: false, capEnd: false });
  b.tube({ a: [x0 + 0.04, y - 0.03, z0 + 0.5], b: [x0 - 0.06, y - 0.04, z0 + 1.05], rA: 0.014, rB: 0.01, sides: 5, mat: 'HM_Stem', capStart: false, capEnd: false });
  b.tube({ a: [x0 - 0.06, y - 0.04, z0 + 1.05], b: [x0 + 0.02, y - 0.03, z1], rA: 0.01, rB: 0.006, sides: 4, mat: 'HM_Stem', capStart: false, capEnd: false });
  const n = 22;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const z = z0 + 0.08 + t * (z1 - z0 - 0.12);
    const x = x0 + Math.sin(t * 6.2 + 0.6) * wide * 0.5 + (rnd() - 0.5) * 0.16;
    const r = 0.065 + rnd() * 0.045;
    const mat = ['HM_Leaf', 'HM_LeafLight', 'HM_LeafDeep'][i % 3];
    b.ico({
      center: [x, y - 0.01 - rnd() * 0.035, z],
      radius: r,
      scale: [1.05, 0.36, 0.92],
      mat,
      subdiv: 0,
      jitter: 0.24,
      seed: seed + i * 3,
      yaw: rnd() * 1.2 - 0.6,
    });
  }
  // a few blossoms / lighter tips
  for (let i = 0; i < 5; i++) {
    const z = z0 + 0.25 + rnd() * (z1 - z0 - 0.4);
    b.ico({
      center: [x0 + (rnd() - 0.5) * wide, y - 0.08, z],
      radius: 0.036,
      mat: i % 2 ? 'HM_FlowerPink' : 'HM_FlowerCream',
      subdiv: 0,
      jitter: 0.1,
      seed: seed + 70 + i,
    });
  }
  if (sideLeaves) {
    for (let i = 0; i < 6; i++) {
      b.ico({
        center: [x0 - 0.14 - rnd() * 0.03, y + 0.05 + i * 0.07, z0 + 0.45 + i * 0.16],
        radius: 0.07 + rnd() * 0.03,
        scale: [0.36, 1.0, 0.9],
        mat: i % 2 ? 'HM_Leaf' : 'HM_LeafDeep',
        subdiv: 0,
        jitter: 0.22,
        seed: seed + 90 + i,
      });
    }
  }
}

// =============================================================== FARMHOUSE ===
function buildFarmhouse(b) {
  const bodyX = 2.45;
  const bodyY = 1.9;
  const wallFront = -bodyY;
  const wallBack = bodyY;
  const plinthTop = 0.36;
  const wallTop = 2.2;
  const gableApex = 3.26;
  const roofRidgeZ = 3.4;
  const eaveX = 2.82;
  const eaveZ = 2.06;
  const roofT = 0.13;
  const roofY0 = -2.32;
  const roofY1 = 2.22;

  // --- stone plinth (bounds ±2.585 x ±2.035) and front step
  stoneBase(b, { x0: -2.53, x1: 2.53, y0: -1.98, y1: 1.98, z0: 0, zTop: 0.36, rowH: 0.18, seed: 11 });
  // two-step stone stoop at the offset door (door centre x = -0.45)
  b.box({ center: [-0.45, -2.1, 0.1], size: [1.56, 0.32, 0.2], mat: 'HM_Stone' });
  b.box({ center: [-0.45, -2.17, 0.1], size: [1.4, 0.26, 0.06], mat: 'HM_StoneLight' });
  b.box({ center: [-0.45, -2.35, 0.05], size: [1.7, 0.3, 0.1], mat: 'HM_StoneWarm' });
  b.box({ center: [-0.45, -2.37, 0.1], size: [1.48, 0.22, 0.04], mat: 'HM_StoneLight' });

  // --- plaster walls + gables
  b.box({ center: [0, 0, (0.32 + wallTop) / 2], size: [2 * bodyX, 2 * bodyY, wallTop - 0.32], mat: 'HM_Plaster' });
  gableWallY(b, {
    y: -bodyY + 0.055,
    thickness: 0.11,
    mat: 'HM_Plaster',
    points: [
      [-bodyX, wallTop],
      [bodyX, wallTop],
      [0, gableApex],
    ],
  });
  gableWallY(b, {
    y: bodyY - 0.055,
    thickness: 0.11,
    mat: 'HM_PlasterShade',
    points: [
      [-bodyX, wallTop],
      [bodyX, wallTop],
      [0, gableApex],
    ],
  });

  // --- roof: terracotta front gable, shingle courses, ridge cap, bargeboards
  for (const side of [1, -1]) {
    roofSlopeZ(b, {
      side,
      y0: roofY0,
      y1: roofY1,
      zRidge: roofRidgeZ,
      xEave: eaveX,
      zEave: eaveZ,
      thickness: roofT,
      baseMat: 'HM_RoofOrangeDark',
      bandMats: ['HM_RoofOrange', 'HM_RoofOrangeLight', 'HM_RoofOrange', 'HM_RoofOrangeDark', 'HM_RoofOrangeLight'],
      bands: 5,
      gap: 0.014,
      lift: 0.017,
    });
    bargeboardZ(b, { side, y: roofY0 - 0.035, zRidge: roofRidgeZ, xEave: eaveX, zEave: eaveZ, drop: 0.17, thickness: 0.07, mat: 'HM_CreamTrim' });
    bargeboardZ(b, { side, y: roofY1 + 0.035, zRidge: roofRidgeZ, xEave: eaveX, zEave: eaveZ, drop: 0.17, thickness: 0.07, mat: 'HM_CreamTrim' });
  }
  ridgeCapZ(b, { z: roofRidgeZ, y0: roofY0 - 0.02, y1: roofY1 + 0.02, width: 0.21, height: 0.075, mat: 'HM_RoofOrangeLight' });

  // --- timber framing: corner posts, sill beams, top plates, studs
  // front/back corner posts
  for (const y of [-1.928, 1.928]) {
    for (const x of [-2.37, 2.37]) {
      b.box({ center: [x, y, (0.32 + wallTop) / 2], size: [0.16, 0.075, wallTop - 0.32], mat: 'HM_TimberDark' });
    }
  }
  // side corner posts
  for (const x of [-2.488, 2.488]) {
    for (const y of [-1.82, 1.82]) {
      b.box({ center: [x, y, (0.32 + wallTop) / 2], size: [0.075, 0.16, wallTop - 0.32], mat: 'HM_TimberDark' });
    }
  }
  // front sill beams (interrupted at the door) and top plate
  for (const [x0, x1] of [
    [-2.37, -1.02],
    [0.12, 2.37],
  ]) {
    b.box({ center: [(x0 + x1) / 2, -1.945, 0.44], size: [x1 - x0, 0.08, 0.15], mat: 'HM_Timber' });
  }
  b.box({ center: [0, -1.95, 2.17], size: [4.9, 0.09, 0.14], mat: 'HM_TimberDark' });
  // back sill beam + top plate
  b.box({ center: [0, 1.945, 0.44], size: [4.74, 0.08, 0.15], mat: 'HM_Timber' });
  b.box({ center: [0, 1.95, 2.17], size: [4.9, 0.09, 0.14], mat: 'HM_TimberDark' });
  // side sill beams + top plates
  for (const s of [-1, 1]) {
    b.box({ center: [s * 2.482, 0, 0.44], size: [0.08, 3.66, 0.15], mat: 'HM_Timber' });
    b.box({ center: [s * 2.488, 0, 2.17], size: [0.08, 3.8, 0.14], mat: 'HM_TimberDark' });
  }
  // front studs between the openings
  for (const [x, z0, z1] of [
    [0.265, 0.52, 2.1],
    [-1.2, 0.52, 2.1],
  ]) {
    b.box({ center: [x, -1.945, (z0 + z1) / 2], size: [0.11, 0.08, z1 - z0], mat: 'HM_Timber' });
  }
  // side studs
  for (const s of [-1, 1]) {
    for (const y of [-1.1, 1.1]) {
      b.box({ center: [s * 2.482, y, 1.31], size: [0.075, 0.11, 1.58], mat: 'HM_Timber' });
    }
  }
  // back studs
  for (const x of [-1.45, 1.7]) {
    b.box({ center: [x, 1.945, 1.31], size: [0.11, 0.08, 1.58], mat: 'HM_Timber' });
  }
  // gable framing: collar beam, raking braces, short studs
  b.box({ center: [0, -1.94, 2.61], size: [2.75, 0.085, 0.11], mat: 'HM_Timber' });
  b.box({ center: [0, 1.94, 2.61], size: [2.75, 0.085, 0.11], mat: 'HM_TimberDark' });
  for (const y of [-1.94, 1.94]) {
    for (const s of [-1, 1]) {
      barXZ(b, y, s * 2.22, 2.27, s * 1.36, 2.61, 0.11, 0.085, 'HM_Timber');
      b.box({ center: [s * 0.66, y, 2.79], size: [0.1, 0.08, 0.3], mat: 'HM_Timber' });
    }
  }

  // --- round gable window (front and back)
  for (const [yy, out] of [
    [-1.9, -1],
    [1.9, 1],
  ]) {
    b.discY({ center: [0, yy + out * 0.02, 2.86], radius: 0.235, thickness: 0.1, mat: 'HM_CreamTrim', sides: 20 });
    b.discY({ center: [0, yy + out * 0.075, 2.86], radius: 0.175, thickness: 0.03, mat: 'HM_WindowGlow', sides: 20 });
    b.box({ center: [0, yy + out * 0.095, 2.86], size: [0.04, 0.03, 0.35], mat: 'HM_CreamTrim' });
    b.box({ center: [0, yy + out * 0.095, 2.86], size: [0.35, 0.03, 0.04], mat: 'HM_CreamTrim' });
  }

  // --- chimney (right slope, near y = +0.45)
  const chX = 1.45;
  const chY = 0.45;
  b.box({ center: [chX, chY, 2.84], size: [0.56, 0.56, 0.9], mat: 'HM_Brick' });
  b.box({ center: [chX, chY, 2.72], size: [0.6, 0.6, 0.12], mat: 'HM_BrickDark' });
  b.box({ center: [chX, chY, 3.05], size: [0.61, 0.61, 0.09], mat: 'HM_StoneDark' });
  // a couple of slightly proud bricks for texture
  b.box({ center: [chX - 0.14, chY - 0.29, 2.86], size: [0.22, 0.035, 0.12], mat: 'HM_BrickDark' });
  b.box({ center: [chX + 0.16, chY - 0.29, 3.06], size: [0.2, 0.035, 0.1], mat: 'HM_BrickDark' });
  b.box({ center: [chX, chY, 3.315], size: [0.74, 0.74, 0.09], mat: 'HM_StoneDark' });
  b.box({ center: [chX, chY, 3.395], size: [0.62, 0.62, 0.07], mat: 'HM_StoneLight' });
  b.lathe({
    cx: chX,
    cy: chY,
    z0: 3.425,
    sides: 12,
    mats: ['HM_Terracotta', 'HM_TerracottaDark'],
    profile: [
      [0.105, 0],
      [0.12, 0.055],
      [0.158, 0.13],
      [0.14, 0.13],
      [0.105, 0.07],
    ],
  });

  // --- front door (offset, x = -0.45)
  const doorX = -0.45;
  const dw = 0.94;
  const dz0 = 0.34;
  const dz1 = 2.08;
  // cream frame
  b.box({ center: [doorX - dw / 2 - 0.05, -1.955, 1.24], size: [0.1, 0.11, 1.88], mat: 'HM_CreamTrim' });
  b.box({ center: [doorX + dw / 2 + 0.05, -1.955, 1.24], size: [0.1, 0.11, 1.88], mat: 'HM_CreamTrim' });
  b.box({ center: [doorX, -1.955, 2.14], size: [dw + 0.2, 0.11, 0.1], mat: 'HM_CreamTrim' });
  // teal slab + plank seams
  b.box({ center: [doorX, -1.935, (dz0 + dz1) / 2], size: [dw, 0.07, dz1 - dz0], mat: 'HM_DoorTeal' });
  for (let i = 1; i < 4; i++) {
    b.box({ center: [doorX - dw / 2 + (dw * i) / 4, -1.978, (dz0 + dz1) / 2], size: [0.015, 0.02, dz1 - dz0 - 0.04], mat: 'HM_DoorTealDark' });
  }
  // two recessed-looking lower panels
  for (const s of [-1, 1]) {
    b.box({ center: [doorX + s * 0.22, -1.978, 0.79], size: [0.31, 0.022, 0.6], mat: 'HM_DoorTealDark' });
    b.box({ center: [doorX + s * 0.22, -1.992, 0.79], size: [0.24, 0.016, 0.52], mat: 'HM_DoorTeal' });
  }
  // glowing lite
  b.box({ center: [doorX, -1.975, 1.7], size: [0.48, 0.03, 0.48], mat: 'HM_CreamTrim' });
  b.box({ center: [doorX, -1.994, 1.7], size: [0.37, 0.02, 0.37], mat: 'HM_WindowGlow' });
  b.box({ center: [doorX, -2.01, 1.7], size: [0.035, 0.02, 0.37], mat: 'HM_CreamTrim' });
  b.box({ center: [doorX, -2.01, 1.7], size: [0.37, 0.02, 0.035], mat: 'HM_CreamTrim' });
  // brass knob, plate, letter slot, kick plate
  b.box({ center: [doorX + 0.32, -1.975, 1.02], size: [0.07, 0.02, 0.17], mat: 'HM_BrassDark' });
  b.ico({ center: [doorX + 0.32, -2.015, 1.04], radius: 0.05, mat: 'HM_Brass', subdiv: 0 });
  b.box({ center: [doorX - 0.2, -1.99, 1.2], size: [0.24, 0.02, 0.055], mat: 'HM_Brass' });
  b.box({ center: [doorX, -1.975, 0.42], size: [dw - 0.12, 0.018, 0.1], mat: 'HM_BrassDark' });

  // --- pent porch canopy over the door with timber brackets + cream fascia
  b.slab({
    ridge: [
      [-1.33, -1.95, 2.36],
      [0.43, -1.95, 2.36],
    ],
    eave: [
      [-1.33, -2.42, 2.2],
      [0.43, -2.42, 2.2],
    ],
    thickness: 0.07,
    mat: 'HM_RoofOrange',
  });
  // canopy shingle accents
  for (let i = 0; i < 2; i++) {
    const t0 = 0.12 + i * 0.38;
    const t1 = t0 + 0.28;
    const yA = -1.95 + (-2.42 + 1.95) * t0;
    const zA = 2.36 + (2.2 - 2.36) * t0;
    const yB = -1.95 + (-2.42 + 1.95) * t1;
    const zB = 2.36 + (2.2 - 2.36) * t1;
    b.slab({
      ridge: [
        [-1.28, yA + 0.012, zA + 0.012],
        [0.38, yA + 0.012, zA + 0.012],
      ],
      eave: [
        [-1.28, yB + 0.012, zB + 0.012],
        [0.38, yB + 0.012, zB + 0.012],
      ],
      thickness: 0.04,
      mat: i ? 'HM_RoofOrangeLight' : 'HM_RoofOrangeDark',
    });
  }
  b.box({ center: [-0.45, -2.435, 2.185], size: [1.84, 0.055, 0.13], mat: 'HM_CreamTrim' });
  for (const x of [-1.25, 0.35]) {
    barYZ(b, x, -1.93, 1.86, -2.37, 2.2, 0.075, 0.065, 'HM_TimberDark');
    b.box({ center: [x, -1.945, 2.04], size: [0.09, 0.075, 0.44], mat: 'HM_TimberDark' });
  }

  // --- front windows
  windowY(b, {
    cx: 1.34,
    wallY: wallFront,
    outward: -1,
    z0: 1.04,
    h: 0.96,
    w: 1.06,
    frameW: 0.08,
    vMull: 1,
    hMull: 1,
    shutterMat: 'HM_DoorTeal',
    shutterW: 0.3,
    box: { width: 1.4, depth: 0.24, height: 0.2 },
    boxSeed: 5,
  });
  windowY(b, {
    cx: -1.76,
    wallY: wallFront,
    outward: -1,
    z0: 1.12,
    h: 0.86,
    w: 0.64,
    frameW: 0.07,
    vMull: 1,
    hMull: 0,
    box: { width: 0.98, depth: 0.22, height: 0.19 },
    boxSeed: 9,
  });
  // side + back windows
  windowX(b, {
    side: 1,
    wallX: bodyX,
    cy: 0.0,
    z0: 1.12,
    h: 0.84,
    w: 0.86,
    frameW: 0.08,
    vMull: 1,
    hMull: 1,
    box: { width: 1.12, depth: 0.22, height: 0.2 },
    boxSeed: 13,
  });
  windowX(b, { side: -1, wallX: -bodyX, cy: 0.15, z0: 1.2, h: 0.76, w: 0.72, frameW: 0.075, vMull: 1, hMull: 0 });
  windowY(b, { cx: 0.8, wallY: wallBack, outward: 1, z0: 1.15, h: 0.84, w: 0.8, frameW: 0.08, vMull: 1, hMull: 1 });

  // --- climbing ivy on the front-left corner
  ivyPatch(b, { x0: -2.33, z0: 0.36, z1: 1.86, y: -1.945, seed: 19, wide: 0.3 });
}

// ==================================================================== BARN ===
function buildBarn(b) {
  const bodyX = 2.38;
  const bodyY = 1.94;
  const roofY0 = -2.24;
  const roofY1 = 2.24;
  const eaveX = 2.68;
  const eaveZ = 2.36;
  const kneeX = 1.62;
  const kneeZ = 3.2;
  const roofRidgeZ = 4.02;
  const roofT = 0.13;
  const wallTop = 2.56;

  // --- stone plinth + front threshold
  stoneBase(b, { x0: -2.42, x1: 2.42, y0: -1.98, y1: 1.98, z0: 0, zTop: 0.34, rowH: 0.17, seed: 23, minW: 0.44, maxW: 0.8 });
  b.box({ center: [0, -2.2, 0.09], size: [1.92, 0.44, 0.18], mat: 'HM_Stone' });
  b.box({ center: [0, -2.2, 0.2], size: [1.78, 0.38, 0.05], mat: 'HM_StoneLight' });

  // --- red walls + gambrel gables
  b.box({ center: [0, 0, (0.3 + wallTop) / 2], size: [2 * bodyX, 2 * bodyY, wallTop - 0.3], mat: 'HM_BarnRed' });
  for (const [y, mat] of [
    [-bodyY + 0.055, 'HM_BarnRed'],
    [bodyY - 0.055, 'HM_BarnRedDark'],
  ]) {
    // lower trapezoid of the gambrel gable
    gableWallY(b, {
      y,
      thickness: 0.11,
      mat,
      points: [
        [-bodyX, 2.56],
        [bodyX, 2.56],
        [kneeX, kneeZ - 0.02],
        [-kneeX, kneeZ - 0.02],
      ],
    });
    // upper triangle
    gableWallY(b, {
      y,
      thickness: 0.11,
      mat,
      points: [
        [-kneeX, kneeZ - 0.02],
        [kneeX, kneeZ - 0.02],
        [0, roofRidgeZ - 0.02],
      ],
    });
  }

  // --- gambrel roof: two lower + two upper slopes with shingle courses
  for (const side of [1, -1]) {
    roofSlopeZ(b, {
      side,
      y0: roofY0,
      y1: roofY1,
      zRidge: kneeZ + 0.02,
      xRidge: kneeX,
      xEave: eaveX,
      zEave: eaveZ,
      thickness: roofT,
      baseMat: 'HM_RoofRedDark',
      bandMats: ['HM_RoofRed', 'HM_RoofRedLight', 'HM_RoofRed', 'HM_RoofRedDark'],
      bands: 4,
      gap: 0.014,
      lift: 0.017,
    });
    roofSlopeZ(b, {
      side,
      y0: roofY0,
      y1: roofY1,
      zRidge: roofRidgeZ,
      xRidge: 0,
      xEave: kneeX,
      zEave: kneeZ + 0.02,
      thickness: roofT,
      baseMat: 'HM_RoofRedDark',
      bandMats: ['HM_RoofRedLight', 'HM_RoofRed', 'HM_RoofRedDark'],
      bands: 3,
      gap: 0.014,
      lift: 0.017,
    });
    // cream bargeboards on both gable ends, following the lower and upper slopes
    for (const y of [roofY0 - 0.035, roofY1 + 0.035]) {
      bargeboardZ(b, { side, y, zRidge: kneeZ + 0.02, xRidge: kneeX, xEave: eaveX, zEave: eaveZ, drop: 0.16, thickness: 0.07, mat: 'HM_CreamTrim' });
      bargeboardZ(b, { side, y, zRidge: roofRidgeZ, xRidge: 0, xEave: kneeX, zEave: kneeZ + 0.02, drop: 0.16, thickness: 0.07, mat: 'HM_CreamTrim' });
    }
  }
  ridgeCapZ(b, { z: roofRidgeZ, y0: roofY0 - 0.02, y1: roofY1 + 0.02, width: 0.22, height: 0.085, mat: 'HM_CreamTrim' });

  // --- board-and-batten cladding
  // front battens either side of the doors
  for (const s of [-1, 1]) {
    for (const x of [1.36, 1.54, 1.72, 1.9, 2.08, 2.23]) {
      b.box({ center: [s * x, -1.965, 1.43], size: [0.052, 0.055, 2.22], mat: 'HM_BarnRedDark' });
    }
    // gable battens (kept below the roof underside)
    b.box({ center: [s * 1.34, -1.955, 2.84], size: [0.052, 0.055, 0.46], mat: 'HM_BarnRedDark' });
    b.box({ center: [s * 0.78, -1.955, 2.98], size: [0.052, 0.055, 0.74], mat: 'HM_BarnRedDark' });
    // side battens
    for (const y of [-1.82, -1.6, -1.38, -1.16, -0.94, -0.72, -0.5, 1.06, 1.28, 1.5, 1.72]) {
      b.box({ center: [s * 2.405, y, 1.43], size: [0.055, 0.052, 2.22], mat: 'HM_BarnRedDark' });
    }
  }
  // back battens
  for (const s of [-1, 1]) {
    for (const x of [1.18, 1.38, 1.58, 1.78, 1.98, 2.18]) {
      b.box({ center: [s * x, 1.965, 1.43], size: [0.052, 0.055, 2.22], mat: 'HM_BarnRedDark' });
    }
  }

  // --- cream trim: corner boards, top plates, gable break boards
  for (const y of [-1.97, 1.97]) {
    for (const x of [-2.32, 2.32]) {
      b.box({ center: [x, y, 1.44], size: [0.17, 0.075, 2.28], mat: 'HM_CreamTrim' });
    }
  }
  for (const x of [-2.395, 2.395]) {
    for (const y of [-1.86, 1.86]) {
      b.box({ center: [x, y, 1.44], size: [0.08, 0.17, 2.28], mat: 'HM_CreamTrim' });
    }
    // eave top plate along the side walls
    b.box({ center: [x + Math.sign(x) * 0.01, 0, 2.51], size: [0.08, 3.82, 0.14], mat: 'HM_CreamTrim' });
  }
  // front/back gable break boards
  b.box({ center: [0, -1.975, 2.56], size: [4.66, 0.075, 0.13], mat: 'HM_CreamTrim' });
  b.box({ center: [0, 1.975, 2.56], size: [4.66, 0.075, 0.13], mat: 'HM_CreamTrim' });

  // --- big double front doors
  const dz0 = 0.38;
  const dz1 = 2.3;
  const leafIn = 0.02;
  const leafOut = 1.08;
  // cream frame (jambs + header)
  for (const s of [-1, 1]) {
    b.box({ center: [s * 1.18, -1.985, 1.38], size: [0.16, 0.12, 2.14], mat: 'HM_CreamTrim' });
  }
  b.box({ center: [0, -1.985, 2.38], size: [2.52, 0.13, 0.17], mat: 'HM_CreamTrim' });
  // leaves
  for (const s of [-1, 1]) {
    const xc = s * (leafIn + leafOut) / 2;
    const lw = leafOut - leafIn;
    b.box({ center: [xc, -1.985, (dz0 + dz1) / 2], size: [lw, 0.07, dz1 - dz0], mat: s < 0 ? 'HM_BarnRedLight' : 'HM_BarnRed' });
    // dark plank grooves
    for (let i = 1; i < 5; i++) {
      b.box({ center: [s * (leafIn + (lw * i) / 5), -2.028, (dz0 + dz1) / 2], size: [0.016, 0.02, dz1 - dz0 - 0.06], mat: 'HM_BarnRedDark' });
    }
    // cream perimeter rails + stiles
    b.box({ center: [xc, -2.04, dz0 + 0.09], size: [lw - 0.04, 0.035, 0.13], mat: 'HM_CreamTrim' });
    b.box({ center: [xc, -2.04, dz1 - 0.09], size: [lw - 0.04, 0.035, 0.13], mat: 'HM_CreamTrim' });
    b.box({ center: [s * (leafIn + 0.075), -2.04, (dz0 + dz1) / 2], size: [0.11, 0.035, dz1 - dz0 - 0.08], mat: 'HM_CreamTrim' });
    b.box({ center: [s * (leafOut - 0.075), -2.04, (dz0 + dz1) / 2], size: [0.11, 0.035, dz1 - dz0 - 0.08], mat: 'HM_CreamTrim' });
    // cream X-braces
    barXZ(b, -2.062, s * (leafIn + 0.16), dz0 + 0.22, s * (leafOut - 0.16), dz1 - 0.22, 0.14, 0.04, 'HM_CreamTrim');
    barXZ(b, -2.062, s * (leafIn + 0.16), dz1 - 0.22, s * (leafOut - 0.16), dz0 + 0.22, 0.14, 0.04, 'HM_CreamTrim');
    // iron strap hinges on the outer edges
    for (const hz of [0.66, 1.98]) {
      b.box({ center: [s * (leafOut - 0.24), -2.075, hz], size: [0.5, 0.04, 0.075], mat: 'HM_Iron' });
      b.ico({ center: [s * (leafOut - 0.47), -2.08, hz], radius: 0.04, mat: 'HM_IronDark', subdiv: 0 });
      for (const rx of [0.18, 0.34]) {
        b.ico({ center: [s * (leafOut - rx), -2.085, hz], radius: 0.022, mat: 'HM_Brass', subdiv: 0 });
      }
    }
    // brass pull handle near the centre seam
    b.box({ center: [s * 0.2, -2.085, 1.32], size: [0.07, 0.045, 0.4], mat: 'HM_BrassDark' });
    b.tube({ a: [s * 0.2, -2.14, 1.16], b: [s * 0.2, -2.14, 1.48], rA: 0.024, rB: 0.024, sides: 6, mat: 'HM_Brass' });
    for (const hz of [1.22, 1.42]) {
      b.tube({ a: [s * 0.2, -2.085, hz], b: [s * 0.2, -2.14, hz], rA: 0.02, rB: 0.02, sides: 6, mat: 'HM_BrassDark' });
    }
    // brass kick strip
    b.box({ center: [xc, -2.035, 0.48], size: [lw - 0.28, 0.03, 0.07], mat: 'HM_BrassDark' });
  }

  // --- hayloft window with shutters, hay bale, frame and mullions
  const hlx = 0;
  const hlz0 = 2.82;
  const hlz1 = 3.46;
  const hlhw = 0.42;
  b.box({ center: [hlx, -1.955, (hlz0 + hlz1) / 2], size: [hlhw * 2, 0.06, hlz1 - hlz0], mat: 'HM_WindowDark' });
  // hay bale peeking from the lower half of the loft
  b.box({ center: [hlx, -1.99, hlz0 + 0.16], size: [0.68, 0.08, 0.28], mat: 'HM_Hay' });
  b.box({ center: [hlx - 0.2, -2.035, hlz0 + 0.16], size: [0.03, 0.03, 0.28], mat: 'HM_HayDark' });
  b.box({ center: [hlx + 0.22, -2.035, hlz0 + 0.16], size: [0.03, 0.03, 0.28], mat: 'HM_HayDark' });
  for (let i = 0; i < 5; i++) {
    b.tube({ a: [hlx - 0.28 + i * 0.14, -2.03, hlz0 + 0.29], b: [hlx - 0.23 + i * 0.14, -2.07, hlz0 + 0.35], rA: 0.014, rB: 0.006, sides: 4, mat: 'HM_Straw', capStart: false });
  }
  // cream frame
  const hfy = -2.0;
  b.box({ center: [hlx, hfy, hlz0 - 0.055], size: [1.1, 0.13, 0.11], mat: 'HM_CreamTrim' });
  b.box({ center: [hlx, hfy, hlz1 + 0.055], size: [1.1, 0.13, 0.11], mat: 'HM_CreamTrim' });
  for (const s of [-1, 1]) {
    b.box({ center: [hlx + s * (hlhw + 0.055), hfy, (hlz0 + hlz1) / 2], size: [0.11, 0.13, hlz1 - hlz0], mat: 'HM_CreamTrim' });
  }
  // mullions
  b.box({ center: [hlx, -2.045, (hlz0 + hlz1) / 2], size: [0.05, 0.04, hlz1 - hlz0], mat: 'HM_CreamTrim' });
  b.box({ center: [hlx, -2.045, hlz0 + (hlz1 - hlz0) * 0.64], size: [hlhw * 2, 0.04, 0.05], mat: 'HM_CreamTrim' });
  // open red shutters flanking the loft window
  for (const s of [-1, 1]) {
    const sx = s * 0.74;
    const sz = (hlz0 + hlz1) / 2;
    b.box({ center: [sx, -1.995, sz], size: [0.32, 0.07, 0.52], mat: s < 0 ? 'HM_BarnRedLight' : 'HM_BarnRed' });
    b.box({ center: [sx, -2.035, sz + 0.215], size: [0.28, 0.03, 0.085], mat: 'HM_CreamTrim' });
    b.box({ center: [sx, -2.035, sz - 0.215], size: [0.28, 0.03, 0.085], mat: 'HM_CreamTrim' });
    b.box({ center: [sx + s * 0.12, -2.035, sz], size: [0.06, 0.03, 0.42], mat: 'HM_CreamTrim' });
    b.box({ center: [sx - s * 0.12, -2.035, sz], size: [0.06, 0.03, 0.42], mat: 'HM_CreamTrim' });
    // iron hinges on the outer edge
    for (const hz of [sz - 0.16, sz + 0.16]) {
      b.box({ center: [sx + s * 0.13, -2.05, hz], size: [0.17, 0.03, 0.055], mat: 'HM_Iron' });
    }
  }

  // --- hoist beam with iron pulley, rope and hook
  b.box({ center: [0, -2.15, 3.68], size: [0.17, 0.56, 0.17], mat: 'HM_TimberDark' });
  barYZ(b, 0, -1.95, 3.46, -2.34, 3.62, 0.09, 0.075, 'HM_TimberDark');
  b.discY({ center: [0, -2.36, 3.59], radius: 0.11, thickness: 0.075, mat: 'HM_Iron', sides: 14 });
  b.discY({ center: [0, -2.405, 3.59], radius: 0.042, thickness: 0.03, mat: 'HM_Brass', sides: 10 });
  b.tube({ a: [0, -2.375, 3.49], b: [0, -2.4, 2.92], rA: 0.017, rB: 0.015, sides: 5, mat: 'HM_Rope', capStart: false });
  // hook: a small iron curve and stopper knot
  b.ico({ center: [0, -2.4, 2.9], radius: 0.045, mat: 'HM_Rope', subdiv: 0 });
  b.tube({ a: [0, -2.4, 2.86], b: [0.015, -2.41, 2.78], rA: 0.02, rB: 0.018, sides: 5, mat: 'HM_Iron' });
  b.tube({ a: [0.015, -2.41, 2.78], b: [0.075, -2.415, 2.74], rA: 0.018, rB: 0.015, sides: 5, mat: 'HM_Iron' });
  b.tube({ a: [0.075, -2.415, 2.74], b: [0.095, -2.42, 2.79], rA: 0.015, rB: 0.012, sides: 5, mat: 'HM_Iron' });

  // --- small warm stable windows on both sides
  windowX(b, { side: 1, wallX: bodyX, cy: 0.32, z0: 1.42, h: 0.68, w: 0.68, frameW: 0.08, glowMat: 'HM_WindowWarm', vMull: 1, hMull: 1 });
  windowX(b, { side: -1, wallX: -bodyX, cy: 0.32, z0: 1.42, h: 0.68, w: 0.68, frameW: 0.08, glowMat: 'HM_WindowWarm', vMull: 1, hMull: 1 });

  // --- back sliding/hay door with cream frame and X-brace
  b.box({ center: [0, 1.985, 1.32], size: [1.42, 0.07, 1.96], mat: 'HM_BarnRed' });
  for (const s of [-1, 1]) {
    b.box({ center: [s * 0.8, 1.995, 1.32], size: [0.14, 0.11, 2.06], mat: 'HM_CreamTrim' });
  }
  b.box({ center: [0, 1.995, 2.32], size: [1.74, 0.11, 0.14], mat: 'HM_CreamTrim' });
  barXZ(b, 1.06, -0.62, 0.48, 0.62, 2.18, 0.12, 0.035, 'HM_CreamTrim');
  barXZ(b, 1.06, -0.62, 2.18, 0.62, 0.48, 0.12, 0.035, 'HM_CreamTrim');
  b.box({ center: [0.62, 1.085, 1.32], size: [0.07, 0.04, 0.32], mat: 'HM_Brass' });
  // small back hayloft hatch
  b.box({ center: [0, 1.975, 3.18], size: [0.62, 0.06, 0.62], mat: 'HM_WindowDark' });
  b.box({ center: [0, 2.0, 3.5], size: [0.82, 0.12, 0.1], mat: 'HM_CreamTrim' });
  b.box({ center: [0, 2.0, 2.86], size: [0.82, 0.12, 0.1], mat: 'HM_CreamTrim' });
  for (const s of [-1, 1]) b.box({ center: [s * 0.36, 2.0, 3.18], size: [0.1, 0.12, 0.62], mat: 'HM_CreamTrim' });
  b.box({ center: [0, 2.04, 3.18], size: [0.05, 0.04, 0.62], mat: 'HM_CreamTrim' });
}

// ============================================================ CHICKEN COOP ===
function buildChickenCoop(b) {
  const bx = 1.08; // body half width
  const by = 0.66; // body half depth
  const wallTop = 1.62;
  const gableApex = 2.15;
  const roofRidgeZ = 2.24;
  const eaveX = 1.27;
  const eaveZ = 1.54;
  const roofT = 0.09;
  const roofY0 = -0.88;
  const roofY1 = 0.8;
  const floorTop = 0.46;

  // --- legs, stone footings, cross braces, raised floor
  for (const x of [-0.92, 0.92]) {
    for (const y of [-0.52, 0.52]) {
      b.box({ center: [x, y, 0.055], size: [0.24, 0.24, 0.11], mat: 'HM_Stone' });
      b.box({ center: [x, y, 0.085], size: [0.26, 0.26, 0.045], mat: 'HM_StoneLight' });
      b.box({ center: [x, y, 0.28], size: [0.11, 0.11, 0.36], mat: 'HM_Timber' });
    }
  }
  for (const s of [-1, 1]) {
    barYZ(b, s * 0.92, -0.5, 0.14, 0.5, 0.4, 0.07, 0.06, 'HM_TimberDark');
    barYZ(b, s * 0.92, 0.5, 0.14, -0.5, 0.4, 0.07, 0.06, 'HM_TimberDark');
  }
  b.box({ center: [0, 0, 0.415], size: [2 * bx + 0.08, 2 * by + 0.08, 0.09], mat: 'HM_Oak' });
  b.box({ center: [0, -by - 0.035, 0.415], size: [2 * bx + 0.08, 0.07, 0.09], mat: 'HM_OakDark' });
  b.box({ center: [0, by + 0.035, 0.415], size: [2 * bx + 0.08, 0.07, 0.09], mat: 'HM_OakDark' });

  // --- cream plaster walls + gables
  b.box({ center: [0, 0, (0.44 + wallTop) / 2], size: [2 * bx, 2 * by, wallTop - 0.44], mat: 'HM_Plaster' });
  for (const [y, mat] of [
    [-by + 0.055, 'HM_Plaster'],
    [by - 0.055, 'HM_PlasterShade'],
  ]) {
    gableWallY(b, {
      y,
      thickness: 0.11,
      mat,
      points: [
        [-bx, wallTop],
        [bx, wallTop],
        [0, gableApex],
      ],
    });
  }

  // --- steep terracotta roof with shingle courses, cream bargeboards, red cap
  for (const side of [1, -1]) {
    roofSlopeZ(b, {
      side,
      y0: roofY0,
      y1: roofY1,
      zRidge: roofRidgeZ,
      xEave: eaveX,
      zEave: eaveZ,
      thickness: roofT,
      baseMat: 'HM_RoofOrangeDark',
      bandMats: ['HM_RoofOrange', 'HM_RoofOrangeLight', 'HM_RoofOrange', 'HM_RoofOrangeDark'],
      bands: 4,
      gap: 0.016,
      lift: 0.014,
    });
    for (const y of [roofY0 - 0.028, roofY1 + 0.028]) {
      bargeboardZ(b, { side, y, zRidge: roofRidgeZ, xEave: eaveX, zEave: eaveZ, drop: 0.105, thickness: 0.056, mat: 'HM_CreamTrim' });
    }
  }
  ridgeCapZ(b, { z: roofRidgeZ, y0: roofY0 - 0.015, y1: roofY1 + 0.015, width: 0.16, height: 0.062, mat: 'HM_RoofRed' });

  // --- red-painted base skirt boards on all four sides
  for (const [z, mat] of [
    [0.57, 'HM_BarnRed'],
    [0.76, 'HM_BarnRedDark'],
  ]) {
    b.box({ center: [0, -by - 0.025, z], size: [2 * bx + 0.05, 0.06, 0.18], mat });
    b.box({ center: [0, by + 0.025, z], size: [2 * bx + 0.05, 0.06, 0.18], mat });
    b.box({ center: [-bx - 0.025, 0, z], size: [0.06, 2 * by + 0.05, 0.18], mat });
    b.box({ center: [bx + 0.025, 0, z], size: [0.06, 2 * by + 0.05, 0.18], mat });
  }
  // red sill / top plates and corner boards
  for (const s of [-1, 1]) {
    b.box({ center: [s * 1.0, -by - 0.03, 0.91], size: [0.1, 0.065, 0.86], mat: 'HM_BarnRed' });
    b.box({ center: [s * 1.0, by + 0.03, 0.91], size: [0.1, 0.065, 0.86], mat: 'HM_BarnRed' });
    b.box({ center: [s * (bx + 0.03), -0.58, 0.91], size: [0.065, 0.1, 0.86], mat: 'HM_BarnRed' });
    b.box({ center: [s * (bx + 0.03), 0.58, 0.91], size: [0.065, 0.1, 0.86], mat: 'HM_BarnRed' });
  }
  b.box({ center: [0, -by - 0.03, 1.6], size: [2 * bx + 0.12, 0.075, 0.11], mat: 'HM_BarnRed' });
  b.box({ center: [0, by + 0.03, 1.6], size: [2 * bx + 0.12, 0.075, 0.11], mat: 'HM_BarnRed' });
  for (const s of [-1, 1]) {
    b.box({ center: [s * (bx + 0.03), 0, 1.6], size: [0.075, 2 * by + 0.12, 0.11], mat: 'HM_BarnRed' });
  }

  // --- front pop-hole with cream arch, dark interior, red keystone and sill
  const px = -0.38;
  const popZ0 = 0.52;
  const popZ1 = 0.94;
  // cream outer arch + jambs
  b.discY({ center: [px, -0.7, popZ1], radius: 0.29, thickness: 0.08, mat: 'HM_CreamTrim', sides: 20 });
  for (const s of [-1, 1]) {
    b.box({ center: [px + s * 0.26, -0.71, (popZ0 + popZ1) / 2], size: [0.08, 0.09, popZ1 - popZ0], mat: 'HM_CreamTrim' });
  }
  // dark opening (rectangle + arch)
  b.box({ center: [px, -0.725, (popZ0 + popZ1) / 2], size: [0.44, 0.06, popZ1 - popZ0], mat: 'HM_WindowDark' });
  b.discY({ center: [px, -0.725, popZ1], radius: 0.22, thickness: 0.06, mat: 'HM_WindowDark', sides: 20 });
  // red keystone + red sill + a tiny two-plank half door folded down inside the opening
  b.box({ center: [px, -0.755, popZ1 + 0.275], size: [0.14, 0.06, 0.1], mat: 'HM_BarnRedLight' });
  b.box({ center: [px, -0.73, 0.49], size: [0.8, 0.13, 0.06], mat: 'HM_BarnRed' });
  b.box({ center: [px, -0.765, 0.61], size: [0.4, 0.035, 0.17], mat: 'HM_BarnRedDark' });
  for (const s of [-1, 1]) {
    b.box({ center: [px + s * 0.145, -0.79, 0.61], size: [0.05, 0.02, 0.19], mat: 'HM_Iron' });
  }

  // --- cleated oak ramp from the pop-hole to the ground
  const rampW = 0.52;
  const ridge = [
    [px - rampW / 2, -0.66, 0.52],
    [px + rampW / 2, -0.66, 0.52],
  ];
  const eave = [
    [px - rampW / 2, -1.38, 0.06],
    [px + rampW / 2, -1.38, 0.06],
  ];
  b.slab({ ridge, eave, thickness: 0.055, mat: 'HM_Oak' });
  const rn = slopeNormal(ridge, eave);
  for (const t of [0.08, 0.22, 0.36, 0.5, 0.64, 0.78, 0.9]) {
    const t2 = t + 0.055;
    const a0 = vadd(vlerp(ridge[0], eave[0], t), vmul(rn, 0.022));
    const a1 = vadd(vlerp(ridge[1], eave[1], t), vmul(rn, 0.022));
    const b0 = vadd(vlerp(ridge[0], eave[0], t2), vmul(rn, 0.022));
    const b1 = vadd(vlerp(ridge[1], eave[1], t2), vmul(rn, 0.022));
    b.slab({ ridge: [a0, a1], eave: [b0, b1], thickness: 0.035, mat: 'HM_OakDark' });
  }
  // ramp stringers (raised side lips)
  for (const s of [-1, 1]) {
    const xo = px + s * (rampW / 2 - 0.025);
    const sRidge = [
      [xo - 0.025, -0.66, 0.555],
      [xo + 0.025, -0.66, 0.555],
    ];
    const sEave = [
      [xo - 0.025, -1.385, 0.095],
      [xo + 0.025, -1.385, 0.095],
    ];
    b.slab({ ridge: sRidge, eave: sEave, thickness: 0.035, mat: 'HM_OakDark' });
  }

  // --- front chicken-wire window with dark, straw-filled interior + egg
  const wx = 0.52;
  const wz0 = 0.94;
  const ww = 0.58;
  const wh = 0.5;
  b.box({ center: [wx, -0.7, wz0 + wh / 2], size: [ww, 0.06, wh], mat: 'HM_WindowDark' });
  b.box({ center: [wx, -0.727, wz0 + 0.065], size: [ww - 0.06, 0.05, 0.11], mat: 'HM_Hay' });
  b.ico({ center: [wx + 0.13, -0.712, wz0 + 0.14], radius: 0.052, scale: [1, 0.82, 1.25], mat: 'HM_HenCream', subdiv: 0 });
  // cream frame
  b.box({ center: [wx, -0.7, wz0 + wh + 0.035], size: [ww + 0.14, 0.09, 0.07], mat: 'HM_CreamTrim' });
  b.box({ center: [wx, -0.7, wz0 - 0.035], size: [ww + 0.14, 0.09, 0.07], mat: 'HM_CreamTrim' });
  for (const s of [-1, 1]) {
    b.box({ center: [wx + s * (ww / 2 + 0.035), -0.7, wz0 + wh / 2], size: [0.07, 0.09, wh], mat: 'HM_CreamTrim' });
  }
  // chicken wire lattice (iron bars) + cross bars
  for (let i = 1; i <= 4; i++) {
    b.box({ center: [wx - ww / 2 + (ww * i) / 5, -0.742, wz0 + wh / 2], size: [0.013, 0.022, wh], mat: 'HM_Iron' });
  }
  for (let j = 1; j <= 3; j++) {
    b.box({ center: [wx, -0.742, wz0 + (wh * j) / 4], size: [ww, 0.022, 0.013], mat: 'HM_Iron' });
  }
  // dark diagonal wire strands
  for (const s of [-1, 1]) {
    barXZ(b, -0.738, wx - ww / 2, wz0 + (s > 0 ? 0.02 : wh - 0.02), wx + ww / 2, wz0 + (s > 0 ? wh - 0.02 : 0.02), 0.01, 0.012, 'HM_Iron');
  }
  b.box({ center: [wx, -0.72, wz0 - 0.1], size: [ww + 0.3, 0.16, 0.06], mat: 'HM_OakDark' });

  // --- front perch on two timber brackets
  b.tube({ a: [0.34, -0.9, 0.6], b: [0.98, -0.9, 0.6], rA: 0.03, rB: 0.03, sides: 7, mat: 'HM_OakDark' });
  for (const x of [0.46, 0.86]) {
    b.tube({ a: [x, -0.67, 0.5], b: [x, -0.9, 0.6], rA: 0.024, rB: 0.02, sides: 5, mat: 'HM_TimberDark' });
  }

  // --- side nesting box on the +X wall with sloped orange lid, brass latch, egg hatch
  b.box({ center: [1.2, 0.1, 0.925], size: [0.26, 0.58, 0.37], mat: 'HM_CreamTrim' });
  b.box({ center: [1.205, 0.1, 0.755], size: [0.3, 0.63, 0.055], mat: 'HM_BarnRed' });
  b.box({ center: [1.075, 0.1, 0.925], size: [0.035, 0.64, 0.42], mat: 'HM_BarnRed' });
  b.slab({
    ridge: [
      [1.06, -0.22, 1.16],
      [1.06, 0.42, 1.16],
    ],
    eave: [
      [1.39, -0.22, 1.07],
      [1.39, 0.42, 1.07],
    ],
    thickness: 0.05,
    mat: 'HM_RoofOrange',
  });
  // cream fascia on the lid edge
  b.box({ center: [1.385, 0.1, 1.065], size: [0.045, 0.66, 0.075], mat: 'HM_CreamTrim' });
  // egg hatch facing +X
  b.discX({ center: [1.33, 0.1, 0.95], radius: 0.15, thickness: 0.04, mat: 'HM_BarnRed', sides: 16 });
  b.discX({ center: [1.345, 0.1, 0.95], radius: 0.11, thickness: 0.03, mat: 'HM_WindowDark', sides: 16 });
  b.ico({ center: [1.35, 0.085, 0.94], radius: 0.042, scale: [0.9, 1, 1.25], mat: 'HM_HenCream', subdiv: 0 });
  // brass latch + iron hinge straps on the lid
  b.box({ center: [1.36, 0.1, 1.04], size: [0.045, 0.11, 0.055], mat: 'HM_Brass' });
  b.ico({ center: [1.385, 0.1, 1.02], radius: 0.025, mat: 'HM_BrassDark', subdiv: 0 });
  for (const yy of [-0.12, 0.32]) {
    b.slab({
      ridge: [
        [1.06, yy, 1.166],
        [1.06, yy + 0.06, 1.166],
      ],
      eave: [
        [1.39, yy, 1.076],
        [1.39, yy + 0.06, 1.076],
      ],
      thickness: 0.02,
      mat: 'HM_Iron',
    });
  }

  // --- round slatted gable vents (front + back)
  for (const [yy, out] of [
    [-0.66, -1],
    [0.66, 1],
  ]) {
    b.discY({ center: [0, yy + out * 0.02, 1.9], radius: 0.145, thickness: 0.05, mat: 'HM_CreamTrim', sides: 18 });
    b.discY({ center: [0, yy + out * 0.055, 1.9], radius: 0.1, thickness: 0.025, mat: 'HM_WindowDark', sides: 18 });
    for (const dz of [-0.04, 0.04]) {
      b.box({ center: [0, yy + out * 0.075, 1.9 + dz], size: [0.17, 0.02, 0.018], mat: 'HM_Iron' });
    }
  }

  // --- left-side wire vent and back wire vent
  b.box({ center: [-bx - 0.015, 0.03, 1.12], size: [0.05, 0.46, 0.36], mat: 'HM_WindowDark' });
  b.box({ center: [-bx - 0.03, 0.03, 1.33], size: [0.075, 0.56, 0.065], mat: 'HM_CreamTrim' });
  b.box({ center: [-bx - 0.03, 0.03, 0.91], size: [0.075, 0.56, 0.065], mat: 'HM_CreamTrim' });
  for (const s of [-1, 1]) {
    b.box({ center: [-bx - 0.03, 0.03 + s * 0.245, 1.12], size: [0.075, 0.065, 0.36], mat: 'HM_CreamTrim' });
  }
  for (let i = 0; i < 4; i++) {
    b.box({ center: [-bx - 0.065, -0.12 + i * 0.1, 1.12], size: [0.016, 0.014, 0.36], mat: 'HM_Iron' });
  }
  for (let j = 0; j < 3; j++) {
    b.box({ center: [-bx - 0.065, 0.03, 0.99 + j * 0.13], size: [0.016, 0.44, 0.014], mat: 'HM_Iron' });
  }
  b.box({ center: [0.32, by + 0.015, 1.1], size: [0.44, 0.05, 0.34], mat: 'HM_WindowDark' });
  b.box({ center: [0.32, by + 0.03, 1.3], size: [0.54, 0.075, 0.065], mat: 'HM_CreamTrim' });
  b.box({ center: [0.32, by + 0.03, 0.9], size: [0.54, 0.075, 0.065], mat: 'HM_CreamTrim' });
  for (const s of [-1, 1]) {
    b.box({ center: [0.32 + s * 0.235, by + 0.03, 1.1], size: [0.065, 0.075, 0.34], mat: 'HM_CreamTrim' });
  }
  for (let i = 0; i < 4; i++) {
    b.box({ center: [0.1 + i * 0.145, by + 0.06, 1.1], size: [0.014, 0.016, 0.34], mat: 'HM_Iron' });
  }
  for (let j = 0; j < 2; j++) {
    b.box({ center: [0.32, by + 0.06, 1.0 + j * 0.19], size: [0.42, 0.016, 0.014], mat: 'HM_Iron' });
  }

  // --- red trim battens on sides and back
  for (const y of [-0.46, 0.46]) {
    b.box({ center: [-bx - 0.05, y, 1.2], size: [0.05, 0.07, 0.76], mat: 'HM_BarnRed' });
  }
  for (const y of [-0.44, 0.52]) {
    b.box({ center: [bx + 0.05, y, 1.2], size: [0.05, 0.07, 0.76], mat: 'HM_BarnRed' });
  }
  for (const x of [-0.82, -0.42, 0.78, 0.94]) {
    b.box({ center: [x, by + 0.05, 1.2], size: [0.07, 0.05, 0.76], mat: 'HM_BarnRed' });
  }
  // small red braces in the gable above the collar
  for (const y of [-0.69, 0.69]) {
    for (const s of [-1, 1]) {
      barXZ(b, y, s * 0.84, 1.65, s * 0.44, 1.9, 0.07, 0.055, 'HM_BarnRed');
    }
  }

  // --- a plump original cream hen on the ground beside the ramp
  const hx = 0.4;
  const hy = -1.08;
  b.ico({ center: [hx, hy, 0.21], radius: 0.17, scale: [0.82, 1.05, 0.92], mat: 'HM_HenCream', subdiv: 1, jitter: 0.05, seed: 5 });
  b.ico({ center: [hx, hy - 0.11, 0.235], radius: 0.115, scale: [0.9, 0.92, 0.95], mat: 'HM_HenCream', subdiv: 0, jitter: 0.04, seed: 6 });
  // tail feathers
  b.ico({ center: [hx, hy + 0.14, 0.34], radius: 0.085, scale: [0.55, 1.0, 1.15], mat: 'HM_HenShade', subdiv: 0, jitter: 0.12, seed: 7 });
  b.ico({ center: [hx - 0.06, hy + 0.17, 0.29], radius: 0.065, scale: [0.5, 1.0, 1.05], mat: 'HM_HenCream', subdiv: 0, jitter: 0.12, seed: 8 });
  b.ico({ center: [hx + 0.07, hy + 0.17, 0.3], radius: 0.062, scale: [0.5, 1.0, 1.05], mat: 'HM_HenShade', subdiv: 0, jitter: 0.12, seed: 9 });
  // head
  b.ico({ center: [hx + 0.005, hy - 0.145, 0.385], radius: 0.092, mat: 'HM_HenCream', subdiv: 1, jitter: 0.04, seed: 10 });
  // comb
  b.ico({ center: [hx - 0.045, hy - 0.145, 0.475], radius: 0.028, scale: [0.85, 1, 1.15], mat: 'HM_Comb', subdiv: 0 });
  b.ico({ center: [hx + 0.005, hy - 0.145, 0.495], radius: 0.034, scale: [0.85, 1, 1.15], mat: 'HM_Comb', subdiv: 0 });
  b.ico({ center: [hx + 0.055, hy - 0.145, 0.475], radius: 0.026, scale: [0.85, 1, 1.15], mat: 'HM_Comb', subdiv: 0 });
  // beak, wattle, eyes
  b.tube({ a: [hx + 0.005, hy - 0.225, 0.38], b: [hx + 0.005, hy - 0.3, 0.362], rA: 0.032, rB: 0.004, sides: 5, mat: 'HM_Beak' });
  b.ico({ center: [hx + 0.005, hy - 0.225, 0.338], radius: 0.027, scale: [0.8, 0.9, 1.1], mat: 'HM_Comb', subdiv: 0 });
  for (const s of [-1, 1]) {
    b.ico({ center: [hx + 0.005 + s * 0.062, hy - 0.21, 0.412], radius: 0.015, mat: 'HM_Eye', subdiv: 0 });
  }
  // wings
  for (const s of [-1, 1]) {
    b.ico({ center: [hx + s * 0.135, hy + 0.005, 0.22], radius: 0.092, scale: [0.32, 0.95, 0.76], mat: 'HM_HenShade', subdiv: 0, jitter: 0.08, seed: 11 + s });
  }
  // legs + toes
  for (const s of [-1, 1]) {
    const lx = hx + s * 0.052;
    b.tube({ a: [lx, hy - 0.005, 0.085], b: [lx, hy - 0.02, 0.012], rA: 0.016, rB: 0.013, sides: 5, mat: 'HM_Beak' });
    for (const tx of [-0.035, 0, 0.035]) {
      b.tube({ a: [lx, hy - 0.02, 0.014], b: [lx + tx, hy - 0.1, 0.012], rA: 0.011, rB: 0.005, sides: 4, mat: 'HM_Beak' });
    }
  }
}

// ============================================================ SHIPPING BIN ===
function buildShippingBin(b) {
  // --- four chunky feet with iron shoes
  for (const x of [-0.62, 0.62]) {
    for (const y of [-0.24, 0.24]) {
      b.box({ center: [x, y, 0.048], size: [0.15, 0.15, 0.095], mat: 'HM_OakDark' });
      b.box({ center: [x, y, 0.022], size: [0.17, 0.17, 0.044], mat: 'HM_Iron' });
    }
  }

  // --- body core + dark interior floor
  b.box({ center: [0, 0, 0.4], size: [1.58, 0.62, 0.62], mat: 'HM_OakDark' });
  b.box({ center: [0, 0, 0.715], size: [1.54, 0.58, 0.05], mat: 'HM_InteriorDark' });

  // --- layered horizontal oak planks on all four faces
  const rows = [
    [0.1, 0.255],
    [0.26, 0.415],
    [0.42, 0.575],
    [0.58, 0.74],
  ];
  const boardMats = ['HM_OakLight', 'HM_Oak', 'HM_OakLight', 'HM_Oak'];
  rows.forEach(([z0, z1], i) => {
    const zc = (z0 + z1) / 2;
    const bh = z1 - z0;
    b.box({ center: [0, -0.3325, zc], size: [1.58, 0.035, bh], mat: boardMats[i] });
    b.box({ center: [0, 0.3325, zc], size: [1.58, 0.035, bh], mat: boardMats[(i + 1) % 4] });
    b.box({ center: [-0.8075, 0, zc], size: [0.035, 0.58, bh], mat: boardMats[(i + 2) % 4] });
    b.box({ center: [0.8075, 0, zc], size: [0.035, 0.58, bh], mat: boardMats[(i + 3) % 4] });
  });

  // --- corner posts + top rim
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      b.box({ center: [sx * 0.795, sy * 0.315, 0.42], size: [0.1, 0.1, 0.66], mat: 'HM_OakDark' });
    }
  }
  b.box({ center: [0, -0.335, 0.758], size: [1.66, 0.07, 0.085], mat: 'HM_OakDark' });
  b.box({ center: [0, 0.335, 0.758], size: [1.66, 0.07, 0.085], mat: 'HM_OakDark' });
  b.box({ center: [-0.83, 0, 0.758], size: [0.07, 0.6, 0.085], mat: 'HM_OakDark' });
  b.box({ center: [0.83, 0, 0.758], size: [0.07, 0.6, 0.085], mat: 'HM_OakDark' });

  // --- iron corner straps + body straps with brass rivets
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      // front/back plates
      b.box({ center: [sx * 0.795, sy * 0.366, 0.42], size: [0.092, 0.028, 0.62], mat: 'HM_Iron' });
      // side plates
      b.box({ center: [sx * 0.85, sy * 0.315, 0.42], size: [0.028, 0.092, 0.62], mat: 'HM_Iron' });
      for (const z of [0.2, 0.42, 0.64]) {
        b.ico({ center: [sx * 0.795, sy * 0.386, z], radius: 0.016, mat: 'HM_Brass', subdiv: 0 });
        b.ico({ center: [sx * 0.87, sy * 0.315, z], radius: 0.016, mat: 'HM_Brass', subdiv: 0 });
      }
    }
    // vertical body straps front + back
    b.box({ center: [sx * 0.46, -0.362, 0.42], size: [0.082, 0.03, 0.62], mat: 'HM_Iron' });
    b.box({ center: [sx * 0.46, 0.362, 0.42], size: [0.082, 0.03, 0.62], mat: 'HM_Iron' });
    for (const z of [0.2, 0.42, 0.64]) {
      b.ico({ center: [sx * 0.46, -0.384, z], radius: 0.016, mat: 'HM_Brass', subdiv: 0 });
      b.ico({ center: [sx * 0.46, 0.384, z], radius: 0.016, mat: 'HM_Brass', subdiv: 0 });
    }
  }

  // --- SHIP plaque: oak back board, cream face, pixel-block lettering, leaves
  // (Alderwick: SHARE, lettering fit reduced to px 0.028 to sit between the leaves)
  b.box({ center: [0, -0.362, 0.53], size: [0.78, 0.035, 0.4], mat: 'HM_OakDark' });
  b.box({ center: [0, -0.388, 0.53], size: [0.72, 0.04, 0.34], mat: 'HM_SignCream' });
  const binSign = SIGN || { text: 'SHIP', px: 0.034, pz: 0.046, gap: 1 };
  const text = blockText(b, {
    text: binSign.text,
    cx: 0,
    z: 0.53,
    px: binSign.px,
    pz: binSign.pz,
    gap: binSign.gap,
    faceY: -0.41,
    mat: 'HM_SignInk',
    depth: 0.014,
  });
  for (const s of [-1, 1]) {
    b.prismY({
      x: s * 0.305,
      y: -0.414,
      z: 0.53,
      thickness: 0.01,
      mat: 'HM_Leaf',
      points: [
        [0, -0.055],
        [0.028, 0],
        [0, 0.055],
        [-0.028, 0],
      ],
    });
    // small stem tick under each leaf
    b.box({ center: [s * 0.305, -0.416, 0.468], size: [0.012, 0.012, 0.04], mat: 'HM_LeafDeep' });
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.ico({ center: [sx * 0.33, -0.416, 0.53 + sz * 0.13], radius: 0.018, mat: 'HM_Brass', subdiv: 0 });
    }
  }

  // --- brass hasp and small padlock at the front centre of the rim
  b.box({ center: [0, -0.385, 0.775], size: [0.18, 0.035, 0.13], mat: 'HM_Brass' });
  b.ico({ center: [-0.055, -0.407, 0.82], radius: 0.016, mat: 'HM_BrassDark', subdiv: 0 });
  b.ico({ center: [0.055, -0.407, 0.82], radius: 0.016, mat: 'HM_BrassDark', subdiv: 0 });
  // brass lock body
  b.box({ center: [0, -0.407, 0.72], size: [0.11, 0.06, 0.11], mat: 'HM_Brass' });
  b.box({ center: [0, -0.42, 0.673], size: [0.09, 0.035, 0.018], mat: 'HM_BrassDark' });
  b.discY({ center: [0, -0.4385, 0.722], radius: 0.017, thickness: 0.012, mat: 'HM_IronDark', sides: 10 });
  // iron shackle through the hasp
  for (const s of [-1, 1]) {
    b.tube({ a: [s * 0.038, -0.406, 0.772], b: [s * 0.038, -0.406, 0.822], rA: 0.012, rB: 0.012, sides: 5, mat: 'HM_Iron' });
  }
  b.tube({ a: [-0.038, -0.406, 0.822], b: [0.038, -0.406, 0.822], rA: 0.012, rB: 0.012, sides: 5, mat: 'HM_Iron' });

  // --- brass hinge barrels + iron leaves at the back (stay on the body)
  for (const xc of [-0.5, 0.5]) {
    b.tube({ a: [xc - 0.1, 0.405, 0.8], b: [xc + 0.1, 0.405, 0.8], rA: 0.032, rB: 0.032, sides: 10, mat: 'HM_Brass' });
    b.box({ center: [xc, 0.386, 0.775], size: [0.24, 0.035, 0.075], mat: 'HM_Iron' });
    for (const dx of [-0.085, 0.085]) {
      b.ico({ center: [xc + dx, 0.405, 0.79], radius: 0.016, mat: 'HM_BrassDark', subdiv: 0 });
    }
  }

  // --- produce inside the chest (sits on the dark floor at z = 0.74)
  // turnip: white bulb with purple shoulders and short green tops
  b.lathe({
    cx: -0.43,
    cy: -0.15,
    z0: 0.74,
    sides: 12,
    mats: ['HM_TurnipWhite', 'HM_TurnipWhite', 'HM_TurnipPurple', 'HM_TurnipPurple', 'HM_TurnipPurple'],
    profile: [
      [0.035, 0],
      [0.095, 0.035],
      [0.128, 0.08],
      [0.11, 0.12],
      [0.06, 0.145],
      [0.012, 0.155],
    ],
  });
  for (let i = 0; i < 4; i++) {
    b.leaf({
      origin: [-0.43, -0.15, 0.885],
      yaw: -1.2 + i * 0.8,
      elevation: 1.05 + (i % 2) * 0.12,
      curl: 0.7,
      length: 0.085 + (i % 2) * 0.02,
      width: 0.04,
      segments: 3,
      mat: i % 2 ? 'HM_LeafLight' : 'HM_Leaf',
    });
  }
  // two carrots with leafy tops
  for (const [cx, cy, yaw] of [
    [0.02, -0.24, 0.2],
    [0.16, -0.09, -0.4],
  ]) {
    b.lathe({
      cx,
      cy,
      z0: 0.74,
      sides: 9,
      mats: ['HM_Carrot', 'HM_Carrot', 'HM_CarrotDark'],
      profile: [
        [0.048, 0],
        [0.056, 0.035],
        [0.04, 0.08],
        [0.01, 0.125],
      ],
    });
    for (let k = 0; k < 4; k++) {
      b.leaf({
        origin: [cx, cy, 0.855],
        yaw: yaw + (k - 1.5) * 0.55,
        elevation: 1.0 + (k % 2) * 0.16,
        curl: 0.75,
        length: 0.085 + (k % 2) * 0.025,
        width: 0.036,
        segments: 3,
        mat: k % 2 ? 'HM_LeafLight' : 'HM_Leaf',
      });
    }
  }
  // cabbage
  b.ico({ center: [0.46, -0.11, 0.805], radius: 0.14, scale: [1, 1, 0.86], mat: 'HM_Cabbage', subdiv: 1, jitter: 0.09, seed: 31 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.55;
    b.ico({
      center: [0.46 + Math.cos(a) * 0.095, -0.11 + Math.sin(a) * 0.095, 0.78],
      radius: 0.085,
      scale: [1, 0.9, 0.55],
      mat: 'HM_CabbageLight',
      subdiv: 0,
      jitter: 0.14,
      seed: 33 + i,
    });
  }
  // a red apple tucked at the back
  b.ico({ center: [-0.08, 0.03, 0.81], radius: 0.07, scale: [1, 1, 0.92], mat: 'HM_FlowerCoral', subdiv: 0, jitter: 0.05, seed: 41 });
  b.tube({ a: [-0.08, 0.03, 0.86], b: [-0.075, 0.03, 0.905], rA: 0.012, rB: 0.008, sides: 5, mat: 'HM_TimberDark' });
  // a couple of leaves spilling over the front rim
  b.ico({ center: [0.24, -0.395, 0.802], radius: 0.075, scale: [1.3, 0.42, 0.72], mat: 'HM_Leaf', subdiv: 0, jitter: 0.2, seed: 51 });
  b.ico({ center: [0.32, -0.4, 0.785], radius: 0.06, scale: [1.15, 0.42, 0.66], mat: 'HM_LeafLight', subdiv: 0, jitter: 0.2, seed: 52 });

  // --- arched plank lid, hinged at the back and propped 15 degrees open
  // All lid geometry is built closed in the (y, z) plane and then rotated
  // about the hinge line so the lid, its iron straps and rivets stay rigid.
  const hingeY = 0.405;
  const hingeZ = 0.8;
  const openA = 15 * (Math.PI / 180);
  const lidMark = b.mark();
  const bounds = [-0.395, -0.262, -0.128, 0.005, 0.138, 0.272, 0.405];
  const zArch = (y) => 0.845 + 0.06 * (1 - Math.abs(y - 0.005) / 0.4);
  const lidMats = ['HM_OakLight', 'HM_Oak', 'HM_OakLight', 'HM_Oak', 'HM_OakLight', 'HM_Oak'];
  for (let i = 0; i < 6; i++) {
    let a = bounds[i];
    let c = bounds[i + 1];
    if (i > 0) a += 0.004;
    if (i < 5) c -= 0.004;
    const yRidge = Math.abs(a - 0.005) < Math.abs(c - 0.005) ? a : c;
    const yEave = yRidge === a ? c : a;
    b.slab({
      ridge: [
        [-0.88, yRidge, zArch(yRidge)],
        [0.88, yRidge, zArch(yRidge)],
      ],
      eave: [
        [-0.88, yEave, zArch(yEave)],
        [0.88, yEave, zArch(yEave)],
      ],
      thickness: 0.07,
      mat: lidMats[i],
    });
  }
  // iron straps running front-to-back over the arch, plus brass rivets
  for (const xc of [-0.48, 0.48]) {
    for (let i = 0; i < 6; i++) {
      const a = bounds[i];
      const c = bounds[i + 1];
      const yRidge = Math.abs(a - 0.005) < Math.abs(c - 0.005) ? a : c;
      const yEave = yRidge === a ? c : a;
      const lift = 0.012;
      b.slab({
        ridge: [
          [xc - 0.045, yRidge, zArch(yRidge) + lift],
          [xc + 0.045, yRidge, zArch(yRidge) + lift],
        ],
        eave: [
          [xc - 0.045, yEave, zArch(yEave) + lift],
          [xc + 0.045, yEave, zArch(yEave) + lift],
        ],
        thickness: 0.03,
        mat: 'HM_Iron',
      });
    }
    for (const yy of [-0.34, -0.17, 0.0, 0.17, 0.34]) {
      b.ico({ center: [xc, yy, zArch(yy) + 0.045], radius: 0.018, mat: 'HM_Brass', subdiv: 0 });
    }
  }
  // narrow cream inlay strip on the front lip of the lid
  b.box({ center: [0, -0.393, 0.815], size: [1.2, 0.03, 0.035], mat: 'HM_CreamTrim' });
  const cosA = Math.cos(openA);
  const sinA = Math.sin(openA);
  b.transformVertsFrom(lidMark, ([x, y, z]) => {
    const dy = y - hingeY;
    const dz = z - hingeZ;
    return [x, hingeY + dy * cosA + dz * sinA, hingeZ - dy * sinA + dz * cosA];
  });
}

// Small terracotta pot with a leafy flower plant (asset geometry, low-poly).
function potPlant(b, x, y, seed, { h = 0.3, r = 0.16, flowers = 3 } = {}) {
  b.lathe({
    cx: x,
    cy: y,
    z0: 0,
    sides: 10,
    mats: ['HM_Terracotta', 'HM_TerracottaDark', 'HM_Terracotta'],
    profile: [
      [r * 0.68, 0],
      [r * 0.9, h * 0.55],
      [r, h * 0.86],
      [r * 1.03, h],
      [r * 0.86, h],
      [r * 0.84, h * 0.9],
      [0.01, h * 0.9],
    ],
  });
  b.ico({ center: [x, y, h * 0.92], radius: r * 0.8, scale: [1, 1, 0.28], mat: 'HM_Soil', subdiv: 0 });
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + seed * 0.37;
    b.leaf({
      origin: [x + Math.cos(a) * r * 0.16, y + Math.sin(a) * r * 0.16, h * 0.94],
      yaw: a,
      elevation: 0.86 + (i % 2) * 0.22,
      curl: 0.95,
      length: r * (1.65 + (i % 2) * 0.35),
      width: r * 0.56,
      segments: 4,
      mat: i % 2 ? 'HM_Leaf' : 'HM_LeafLight',
    });
  }
  for (let i = 0; i < flowers; i++) {
    const a = seed * 0.7 + i * 2.1;
    const rr = r * (0.25 + 0.32 * (i % 2));
    flowerPlant(
      b,
      x + Math.cos(a) * rr,
      y + Math.sin(a) * rr,
      h * 0.98,
      0.11 + (i % 3) * 0.04,
      FLOWER_MATS[(seed + i) % FLOWER_MATS.length],
      seed + i * 9,
      [0, 0],
    );
  }
}

// ================================================================ WINDMILL ===
function buildWindmill(b) {
  const sides = 8;
  const phase = Math.PI / 8;
  const towerProfile = [
    [0.55, 1.05],
    [1.4, 0.98],
    [2.6, 0.88],
    [3.6, 0.78],
    [4.15, 0.72],
  ];
  const towerR = (z) => {
    if (z <= towerProfile[0][0]) return towerProfile[0][1];
    for (let i = 0; i < towerProfile.length - 1; i++) {
      const [z0, r0] = towerProfile[i];
      const [z1, r1] = towerProfile[i + 1];
      if (z <= z1) return r0 + ((r1 - r0) * (z - z0)) / (z1 - z0);
    }
    return towerProfile[towerProfile.length - 1][1];
  };
  const octApothem = Math.cos(Math.PI / 8);
  const hubZ = 4.32;

  // --- stone base: octagonal plinth + one course of proud stone blocks
  b.lathe({
    cx: 0,
    cy: 0,
    z0: 0,
    sides,
    phase,
    mats: ['HM_StoneDark', 'HM_Stone', 'HM_StoneLight'],
    profile: [
      [1.12, 0],
      [1.12, 0.42],
      [1.07, 0.6],
      [1.0, 0.62],
    ],
  });
  const blockMats = ['HM_Stone', 'HM_StoneWarm', 'HM_StoneLight', 'HM_Stone'];
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    const rr = 1.1;
    b.box({
      center: [Math.cos(a) * rr, Math.sin(a) * rr, 0.26],
      size: [0.62, 0.1, 0.31],
      mat: blockMats[k % blockMats.length],
      yaw: a - Math.PI / 2,
    });
  }
  b.box({ center: [0, -1.14, 0.09], size: [0.9, 0.36, 0.18], mat: 'HM_Stone' });
  b.box({ center: [0, -1.14, 0.2], size: [0.8, 0.3, 0.05], mat: 'HM_StoneLight' });
  b.box({ center: [0, -1.3, 0.075], size: [1.06, 0.3, 0.15], mat: 'HM_StoneWarm' });
  b.box({ center: [0, -1.3, 0.16], size: [0.94, 0.25, 0.04], mat: 'HM_StoneLight' });

  // --- tapered octagonal plaster tower
  b.lathe({
    cx: 0,
    cy: 0,
    z0: 0,
    sides,
    phase,
    mats: 'HM_Plaster',
    profile: [
      [1.05, 0.55],
      [0.98, 1.4],
      [0.88, 2.6],
      [0.78, 3.6],
      [0.72, 4.15],
    ],
  });
  // dark base collar
  b.lathe({
    cx: 0,
    cy: 0,
    z0: 0,
    sides,
    phase,
    mats: 'HM_TimberDark',
    capBottom: false,
    capTop: false,
    profile: [
      [towerR(0.6) + 0.012, 0.6],
      [towerR(0.66) + 0.04, 0.64],
      [towerR(0.74) + 0.04, 0.74],
      [towerR(0.78) + 0.012, 0.78],
    ],
  });
  // red timber belts around the tower
  for (const [z0, z1, mat] of [
    [1.3, 1.44, 'HM_BarnRed'],
    [2.84, 2.98, 'HM_BarnRed'],
    [3.7, 3.84, 'HM_BarnRedDark'],
  ]) {
    b.lathe({
      cx: 0,
      cy: 0,
      z0: 0,
      sides,
      phase,
      mats: mat,
      capBottom: false,
      capTop: false,
      profile: [
        [towerR(z0) + 0.014, z0],
        [towerR(z0 + 0.035) + 0.045, z0 + 0.035],
        [towerR(z1 - 0.035) + 0.045, z1 - 0.035],
        [towerR(z1) + 0.014, z1],
      ],
    });
  }
  // sage corner ribs at the eight octagon vertices
  for (let k = 0; k < 8; k++) {
    const a = phase + (k * Math.PI) / 4;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    b.tube({
      a: [ca * (towerR(0.64) + 0.03), sa * (towerR(0.64) + 0.03), 0.62],
      b: [ca * (towerR(4.08) + 0.025), sa * (towerR(4.08) + 0.025), 4.08],
      rA: 0.05,
      rB: 0.036,
      sides: 5,
      mat: 'HM_Sage',
    });
  }

  // --- front door (teal planks, cream frame, brass knob, glowing porthole)
  for (const s of [-1, 1]) {
    b.box({ center: [s * 0.31, -0.965, 1.085], size: [0.09, 0.14, 0.93], mat: 'HM_CreamTrim' });
  }
  b.box({ center: [0, -0.965, 1.6], size: [0.71, 0.14, 0.1], mat: 'HM_CreamTrim' });
  b.box({ center: [0, -0.995, 1.06], size: [0.53, 0.07, 0.88], mat: 'HM_DoorTeal' });
  for (let i = 1; i < 4; i++) {
    b.box({ center: [-0.265 + (0.53 * i) / 4, -1.036, 1.06], size: [0.015, 0.02, 0.84], mat: 'HM_DoorTealDark' });
  }
  // iron strap bands + glowing porthole
  for (const z of [0.78, 1.36]) {
    b.box({ center: [0, -1.045, z], size: [0.5, 0.022, 0.055], mat: 'HM_Iron' });
  }
  b.discY({ center: [0, -1.045, 1.3], radius: 0.12, thickness: 0.04, mat: 'HM_CreamTrim', sides: 14 });
  b.discY({ center: [0, -1.068, 1.3], radius: 0.085, thickness: 0.025, mat: 'HM_WindowGlow', sides: 14 });
  // brass knob + plate
  b.box({ center: [0.18, -1.04, 1.0], size: [0.06, 0.02, 0.15], mat: 'HM_BrassDark' });
  b.ico({ center: [0.18, -1.08, 1.03], radius: 0.045, mat: 'HM_Brass', subdiv: 0 });
  // door base board + a little red threshold strip
  b.box({ center: [0, -1.02, 0.63], size: [0.62, 0.06, 0.06], mat: 'HM_BarnRed' });

  // --- round glowing tower windows (front and back)
  for (const [yy, out] of [
    [-0.855, -1],
    [0.855, 1],
  ]) {
    b.discY({ center: [0, yy + out * 0.02, 2.36], radius: 0.25, thickness: 0.085, mat: 'HM_CreamTrim', sides: 18 });
    b.discY({ center: [0, yy + out * 0.075, 2.36], radius: 0.185, thickness: 0.03, mat: 'HM_WindowGlow', sides: 18 });
    b.box({ center: [0, yy + out * 0.095, 2.36], size: [0.04, 0.028, 0.37], mat: 'HM_CreamTrim' });
    b.box({ center: [0, yy + out * 0.095, 2.36], size: [0.37, 0.028, 0.04], mat: 'HM_CreamTrim' });
  }

  // --- small glowing windows on the +X and -X octagon faces
  for (const side of [-1, 1]) {
    b.box({ center: [side * 0.868, 0, 2.1], size: [0.03, 0.38, 0.48], mat: 'HM_WindowGlow' });
    const fx = side * 0.892;
    b.box({ center: [fx, 0, 2.39], size: [0.09, 0.52, 0.07], mat: 'HM_CreamTrim' });
    b.box({ center: [fx, 0, 1.81], size: [0.09, 0.52, 0.07], mat: 'HM_CreamTrim' });
    for (const s of [-1, 1]) {
      b.box({ center: [fx, s * 0.225, 2.1], size: [0.09, 0.07, 0.48], mat: 'HM_CreamTrim' });
    }
    b.box({ center: [side * 0.912, 0, 2.1], size: [0.04, 0.05, 0.48], mat: 'HM_CreamTrim' });
    b.box({ center: [side * 0.912, 0, 2.1], size: [0.04, 0.38, 0.05], mat: 'HM_CreamTrim' });
    b.box({ center: [side * 0.92, 0, 1.765], size: [0.18, 0.64, 0.06], mat: 'HM_CreamShade' });
  }

  // --- gallery ledge, brackets, railing
  b.lathe({
    cx: 0,
    cy: 0,
    z0: 0,
    sides,
    phase,
    mats: 'HM_TimberDark',
    profile: [
      [0.74, 3.94],
      [1.02, 3.94],
      [1.02, 4.02],
      [0.74, 4.02],
    ],
  });
  for (let k = 0; k < 8; k++) {
    const a = phase + (k * Math.PI) / 4;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    b.tube({ a: [ca * 0.76, sa * 0.76, 3.7], b: [ca * 0.98, sa * 0.98, 3.93], rA: 0.038, rB: 0.03, sides: 4, mat: 'HM_TimberDark' });
    b.tube({ a: [ca * 0.99, sa * 0.99, 4.0], b: [ca * 0.99, sa * 0.99, 4.43], rA: 0.028, rB: 0.024, sides: 5, mat: 'HM_Timber' });
  }
  b.lathe({
    cx: 0,
    cy: 0,
    z0: 0,
    sides,
    phase,
    mats: 'HM_Timber',
    capBottom: false,
    capTop: false,
    profile: [
      [1.0, 4.38],
      [1.03, 4.4],
      [1.03, 4.46],
      [1.0, 4.48],
    ],
  });

  // --- conical terracotta cap with brass finial
  b.lathe({
    cx: 0,
    cy: 0,
    z0: 0,
    sides,
    phase,
    mats: ['HM_RoofOrangeDark', 'HM_RoofOrange', 'HM_RoofOrange', 'HM_RoofOrangeLight'],
    profile: [
      [1.06, 4.02],
      [0.99, 4.17],
      [0.72, 4.6],
      [0.36, 4.92],
      [0.08, 5.05],
    ],
  });
  b.tube({ a: [0, 0, 5.02], b: [0, 0, 5.2], rA: 0.04, rB: 0.02, sides: 6, mat: 'HM_Brass' });
  b.ico({ center: [0, 0, 5.2], radius: 0.075, mat: 'HM_Brass', subdiv: 0 });
  // short tail beam at the back of the cap
  b.box({ center: [0, 1.0, 4.02], size: [0.14, 0.44, 0.14], mat: 'HM_TimberDark' });
  b.ico({ center: [0, 1.22, 4.02], radius: 0.06, mat: 'HM_BarnRed', subdiv: 0 });

  // --- axle, iron/brass hub, four lattice sails facing +Z (Blender -Y)
  b.tube({ a: [0, -0.45, hubZ], b: [0, -1.08, hubZ], rA: 0.085, rB: 0.07, sides: 8, mat: 'HM_TimberDark' });
  b.tube({ a: [0, -1.04, hubZ], b: [0, -1.22, hubZ], rA: 0.15, rB: 0.23, sides: 12, mat: 'HM_IronDark' });
  b.tube({ a: [0, -1.22, hubZ], b: [0, -1.31, hubZ], rA: 0.21, rB: 0.1, sides: 12, mat: 'HM_Brass' });
  b.ico({ center: [0, -1.325, hubZ], radius: 0.07, mat: 'HM_Brass', subdiv: 1 });

  const sailRadio = [0.56, 1.62];
  for (let k = 0; k < 4; k++) {
    const ang = Math.PI / 4 + (k * Math.PI) / 2;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    // local (u = radial, v = tangential) -> (x, z) in the sail plane
    const W = (u, v) => [u * c - v * s, hubZ + u * s + v * c];
    const bar = (u0, v0, u1, v1, width, y, mat, thickness = 0.045) => {
      const [x0, z0] = W(u0, v0);
      const [x1, z1] = W(u1, v1);
      barXZ(b, y, x0, z0, x1, z1, width, thickness, mat);
    };
    // main timber spar + red tip + brass tip ball
    bar(0.14, 0, 1.82, 0, 0.095, -1.07, 'HM_TimberDark', 0.07);
    bar(1.62, 0, 1.84, 0, 0.115, -1.075, 'HM_BarnRed', 0.08);
    const [tx, tz] = W(1.855, 0);
    b.ico({ center: [tx, -1.075, tz], radius: 0.046, mat: 'HM_Brass', subdiv: 0 });
    // lattice panel on one side of the spar (cream bars, one diagonal)
    const v0 = 0.085;
    const v1 = 0.62;
    // two radial rails
    for (const v of [v0, v1]) {
      bar(sailRadio[0], v, sailRadio[1], v, 0.045, -1.105, 'HM_CreamTrim', 0.04);
    }
    // five tangential cross bars
    for (const u of [0.58, 0.84, 1.1, 1.36, 1.6]) {
      bar(u, v0, u, v1, 0.045, -1.117, 'HM_CreamTrim', 0.038);
    }
    // one diagonal brace
    bar(0.58, v0, 1.6, v1, 0.034, -1.128, 'HM_CreamShade', 0.03);
    // brass root collar
    const [rx, rz] = W(0.32, 0);
    b.ico({ center: [rx, -1.115, rz], radius: 0.058, mat: 'HM_Brass', subdiv: 0 });
  }

  // --- two terracotta flower pots flanking the stoop
  potPlant(b, -0.64, -1.06, 71, { h: 0.28, r: 0.15, flowers: 4 });
  potPlant(b, 0.64, -1.06, 73, { h: 0.26, r: 0.14, flowers: 3 });
}

// =========================================================== VILLAGE STORE ===
function buildVillageStore(b) {
  const bodyX = 2.42;
  const bodyY = 1.85;
  const wallTop = 2.5;
  const gableApex = 3.56;
  const roofRidgeZ = 3.72;
  const eaveX = 2.78;
  const eaveZ = 2.36;
  const roofT = 0.14;
  const roofY0 = -2.16;
  const roofY1 = 2.06;

  // --- stone plinth + shop step
  stoneBase(b, { x0: -2.5, x1: 2.5, y0: -1.93, y1: 1.93, z0: 0, zTop: 0.38, rowH: 0.19, seed: 71, minW: 0.48, maxW: 0.92 });
  b.box({ center: [-1.35, -2.14, 0.1], size: [1.5, 0.44, 0.2], mat: 'HM_Stone' });
  b.box({ center: [-1.35, -2.14, 0.21], size: [1.36, 0.38, 0.05], mat: 'HM_StoneLight' });
  b.box({ center: [-1.35, -2.42, 0.05], size: [1.74, 0.32, 0.1], mat: 'HM_StoneWarm' });
  b.box({ center: [-1.35, -2.42, 0.11], size: [1.6, 0.26, 0.04], mat: 'HM_StoneLight' });

  // --- cream plaster walls + gables
  b.box({ center: [0, 0, (0.36 + wallTop) / 2], size: [2 * bodyX, 2 * bodyY, wallTop - 0.36], mat: 'HM_Plaster' });
  for (const [y, mat] of [
    [-bodyY + 0.055, 'HM_Plaster'],
    [bodyY - 0.055, 'HM_PlasterShade'],
  ]) {
    gableWallY(b, {
      y,
      thickness: 0.11,
      mat,
      points: [
        [-bodyX, wallTop],
        [bodyX, wallTop],
        [0, gableApex],
      ],
    });
  }

  // --- orange shingle roof, cream bargeboards, raised ridge cap
  for (const side of [1, -1]) {
    roofSlopeZ(b, {
      side,
      y0: roofY0,
      y1: roofY1,
      zRidge: roofRidgeZ,
      xEave: eaveX,
      zEave: eaveZ,
      thickness: roofT,
      baseMat: 'HM_RoofOrangeDark',
      bandMats: ['HM_RoofOrange', 'HM_RoofOrangeLight', 'HM_RoofOrange', 'HM_RoofOrangeDark', 'HM_RoofOrangeLight'],
      bands: 5,
      gap: 0.014,
      lift: 0.017,
    });
    for (const y of [roofY0 - 0.035, roofY1 + 0.035]) {
      bargeboardZ(b, { side, y, zRidge: roofRidgeZ, xEave: eaveX, zEave: eaveZ, drop: 0.17, thickness: 0.07, mat: 'HM_CreamTrim' });
    }
  }
  ridgeCapZ(b, { z: roofRidgeZ, y0: roofY0 - 0.02, y1: roofY1 + 0.02, width: 0.21, height: 0.078, mat: 'HM_RoofOrangeLight' });

  // --- stone chimney with brick flue and terracotta pot (right slope)
  const chX = 1.55;
  const chY = 0.42;
  b.box({ center: [chX, chY, 3.08], size: [0.52, 0.52, 0.9], mat: 'HM_Brick' });
  b.box({ center: [chX, chY, 2.92], size: [0.56, 0.56, 0.12], mat: 'HM_BrickDark' });
  b.box({ center: [chX, chY, 3.24], size: [0.57, 0.57, 0.08], mat: 'HM_StoneDark' });
  b.box({ center: [chX - 0.13, chY - 0.27, 3.1], size: [0.2, 0.035, 0.11], mat: 'HM_BrickDark' });
  b.box({ center: [chX, chY, 3.54], size: [0.7, 0.7, 0.085], mat: 'HM_StoneDark' });
  b.box({ center: [chX, chY, 3.615], size: [0.58, 0.58, 0.065], mat: 'HM_StoneLight' });
  b.lathe({
    cx: chX,
    cy: chY,
    z0: 3.645,
    sides: 12,
    mats: ['HM_Terracotta', 'HM_TerracottaDark'],
    profile: [
      [0.1, 0],
      [0.115, 0.05],
      [0.15, 0.12],
      [0.132, 0.12],
      [0.1, 0.065],
    ],
  });

  // --- sage corner posts, sill beams, top plates and chair rail
  for (const y of [-1.878, 1.878]) {
    for (const x of [-2.34, 2.34]) {
      b.box({ center: [x, y, (0.36 + wallTop) / 2], size: [0.16, 0.075, wallTop - 0.36], mat: 'HM_Sage' });
    }
  }
  for (const x of [-2.458, 2.458]) {
    for (const y of [-1.77, 1.77]) {
      b.box({ center: [x, y, (0.36 + wallTop) / 2], size: [0.075, 0.16, wallTop - 0.36], mat: 'HM_Sage' });
    }
  }
  // sill beams (dark timber)
  b.box({ center: [0, -1.878, 0.43], size: [4.84, 0.075, 0.13], mat: 'HM_TimberDark' });
  b.box({ center: [0, 1.878, 0.43], size: [4.84, 0.075, 0.13], mat: 'HM_TimberDark' });
  for (const s of [-1, 1]) {
    b.box({ center: [s * 2.455, 0, 0.43], size: [0.075, 3.7, 0.13], mat: 'HM_TimberDark' });
  }
  // sage top plates
  b.box({ center: [0, -1.885, 2.45], size: [4.9, 0.09, 0.14], mat: 'HM_Sage' });
  b.box({ center: [0, 1.885, 2.45], size: [4.9, 0.09, 0.14], mat: 'HM_Sage' });
  for (const s of [-1, 1]) {
    b.box({ center: [s * 2.46, 0, 2.45], size: [0.09, 3.8, 0.14], mat: 'HM_Sage' });
  }

  // --- sage board wainscot on all four sides + cream chair rail
  const wRows = [
    [0.46, 0.62, 'HM_Sage'],
    [0.625, 0.78, 'HM_SageLight'],
    [0.785, 0.92, 'HM_Sage'],
  ];
  wRows.forEach(([z0, z1, mat], i) => {
    const zc = (z0 + z1) / 2;
    const bh = z1 - z0;
    b.box({ center: [0, -1.875, zc], size: [4.84, 0.035, bh], mat });
    b.box({ center: [0, 1.875, zc], size: [4.84, 0.035, bh], mat });
    b.box({ center: [-2.445, 0, zc], size: [0.035, 3.7, bh], mat });
    b.box({ center: [2.445, 0, zc], size: [0.035, 3.7, bh], mat });
  });
  // Side and back rails run the full width; the front rail stops at the door
  // and display-window frames (door frame x -1.925..-0.775, window frame -0.6..1.6).
  b.box({ center: [0, 1.9, 0.97], size: [4.9, 0.08, 0.08], mat: 'HM_CreamTrim' });
  for (const s of [-1, 1]) {
    b.box({ center: [s * 2.472, 0, 0.97], size: [0.08, 3.76, 0.08], mat: 'HM_CreamTrim' });
  }
  for (const [x0, x1] of [
    [-2.42, -1.94],
    [-0.78, -0.66],
    [1.66, 2.42],
  ]) {
    b.box({ center: [(x0 + x1) / 2, -1.9, 0.97], size: [x1 - x0, 0.08, 0.08], mat: 'HM_CreamTrim' });
  }
  // front / side / back sage studs
  b.box({ center: [1.78, -1.885, 1.4], size: [0.11, 0.08, 1.98], mat: 'HM_Sage' });
  for (const s of [-1, 1]) {
    for (const y of [-0.95, 1.2]) {
      b.box({ center: [s * 2.455, y, 1.4], size: [0.08, 0.11, 1.98], mat: 'HM_Sage' });
    }
  }
  for (const x of [-1.7, 1.7]) {
    b.box({ center: [x, 1.885, 1.4], size: [0.11, 0.08, 1.98], mat: 'HM_Sage' });
  }

  // --- glazed teal shop door (centre x = -1.35)
  const dx = -1.35;
  const dw = 0.95;
  const dz0 = 0.38;
  const dz1 = 2.16;
  b.box({ center: [dx - dw / 2 - 0.05, -1.955, 1.27], size: [0.1, 0.11, 1.9], mat: 'HM_CreamTrim' });
  b.box({ center: [dx + dw / 2 + 0.05, -1.955, 1.27], size: [0.1, 0.11, 1.9], mat: 'HM_CreamTrim' });
  b.box({ center: [dx, -1.955, 2.2], size: [dw + 0.2, 0.11, 0.12], mat: 'HM_CreamTrim' });
  b.box({ center: [dx, -1.925, (dz0 + dz1) / 2], size: [dw, 0.07, dz1 - dz0], mat: 'HM_DoorTeal' });
  for (let i = 1; i < 4; i++) {
    b.box({ center: [dx - dw / 2 + (dw * i) / 4, -1.968, 0.8], size: [0.016, 0.02, 0.78], mat: 'HM_DoorTealDark' });
  }
  // glazed upper lite with cream frame + cross mullions
  b.box({ center: [dx, -1.972, 1.6], size: [0.68, 0.035, 0.86], mat: 'HM_CreamTrim' });
  b.box({ center: [dx, -1.995, 1.6], size: [0.56, 0.02, 0.74], mat: 'HM_WindowGlow' });
  b.box({ center: [dx, -2.015, 1.6], size: [0.035, 0.02, 0.74], mat: 'HM_CreamTrim' });
  b.box({ center: [dx, -2.015, 1.6], size: [0.56, 0.02, 0.035], mat: 'HM_CreamTrim' });
  // lower panels + brass kick plate + pull handle
  b.box({ center: [dx, -1.972, 0.79], size: [0.68, 0.03, 0.46], mat: 'HM_DoorTealDark' });
  b.box({ center: [dx, -1.988, 0.79], size: [0.58, 0.018, 0.36], mat: 'HM_DoorTeal' });
  b.box({ center: [dx, -1.98, 0.45], size: [0.82, 0.022, 0.08], mat: 'HM_BrassDark' });
  b.box({ center: [dx + 0.36, -2.0, 1.32], size: [0.07, 0.03, 0.38], mat: 'HM_BrassDark' });
  b.tube({ a: [dx + 0.36, -2.06, 1.16], b: [dx + 0.36, -2.06, 1.48], rA: 0.026, rB: 0.026, sides: 6, mat: 'HM_Brass' });
  for (const hz of [1.2, 1.44]) {
    b.tube({ a: [dx + 0.36, -2.0, hz], b: [dx + 0.36, -2.06, hz], rA: 0.022, rB: 0.022, sides: 6, mat: 'HM_BrassDark' });
  }
  // little "OPEN" plaque hung inside the door glass
  b.box({ center: [dx, -2.03, 1.34], size: [0.3, 0.025, 0.11], mat: 'HM_SignCream' });
  b.box({ center: [dx, -2.048, 1.34], size: [0.24, 0.012, 0.065], mat: 'HM_SignInk' });

  // --- big glowing display window with flower box (centre x = 0.5)
  windowY(b, {
    cx: 0.5,
    wallY: -bodyY,
    outward: -1,
    z0: 1.12,
    h: 1.02,
    w: 2.0,
    frameW: 0.1,
    vMull: 2,
    hMull: 1,
    box: { width: 2.12, depth: 0.26, height: 0.22 },
    boxSeed: 31,
  });
  // side + back windows
  windowX(b, {
    side: 1,
    wallX: bodyX,
    cy: 0.2,
    z0: 1.12,
    h: 0.95,
    w: 1.05,
    frameW: 0.09,
    vMull: 1,
    hMull: 1,
    box: { width: 1.25, depth: 0.22, height: 0.2 },
    boxSeed: 37,
  });
  windowX(b, {
    side: -1,
    wallX: -bodyX,
    cy: 0.1,
    z0: 1.12,
    h: 0.95,
    w: 0.95,
    frameW: 0.09,
    vMull: 1,
    hMull: 1,
    box: { width: 1.15, depth: 0.22, height: 0.2 },
    boxSeed: 39,
  });
  windowY(b, { cx: 0.85, wallY: bodyY, outward: 1, z0: 1.2, h: 0.82, w: 0.86, frameW: 0.085, vMull: 1, hMull: 1 });

  // --- back service door + step
  b.box({ center: [-0.85, 1.99, 1.3], size: [0.94, 0.07, 1.86], mat: 'HM_DoorTeal' });
  for (const s of [-1, 1]) {
    b.box({ center: [-0.85 + s * 0.52, 1.96, 1.3], size: [0.1, 0.11, 1.96], mat: 'HM_CreamTrim' });
  }
  b.box({ center: [-0.85, 1.96, 2.3], size: [1.14, 0.11, 0.11], mat: 'HM_CreamTrim' });
  for (let i = 1; i < 4; i++) {
    b.box({ center: [-1.32 + (0.94 * i) / 4, 2.03, 1.3], size: [0.016, 0.02, 1.8], mat: 'HM_DoorTealDark' });
  }
  b.ico({ center: [-0.5, 2.06, 1.15], radius: 0.05, mat: 'HM_Brass', subdiv: 0 });
  b.box({ center: [-0.85, 2.03, 0.9], size: [0.55, 0.03, 0.42], mat: 'HM_DoorTealDark' });
  b.box({ center: [-0.85, 2.05, 0.9], size: [0.45, 0.02, 0.34], mat: 'HM_DoorTeal' });
  b.box({ center: [-0.85, 2.08, 0.08], size: [1.3, 0.42, 0.16], mat: 'HM_Stone' });
  b.box({ center: [-0.85, 2.08, 0.17], size: [1.18, 0.36, 0.045], mat: 'HM_StoneLight' });

  // --- striped coral / cream scalloped awning with iron brackets
  b.slab({
    ridge: [
      [-2.25, -1.84, 2.53],
      [2.25, -1.84, 2.53],
    ],
    eave: [
      [-2.25, -2.72, 2.16],
      [2.25, -2.72, 2.16],
    ],
    thickness: 0.06,
    mat: 'HM_CreamShade',
  });
  const stripeCount = 9;
  const stripeW = 4.5 / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    const x0 = -2.25 + i * stripeW;
    const x1 = x0 + stripeW;
    const xm = (x0 + x1) / 2;
    const mat = i % 2 === 0 ? 'HM_AwningCoral' : 'HM_AwningCream';
    // raised strip on the sloping panel
    b.slab({
      ridge: [
        [x0 + 0.007, -1.846, 2.542],
        [x1 - 0.007, -1.846, 2.542],
      ],
      eave: [
        [x0 + 0.007, -2.72, 2.172],
        [x1 - 0.007, -2.72, 2.172],
      ],
      thickness: 0.035,
      mat,
    });
    // hanging valance strip + scalloped round tab
    b.box({ center: [xm, -2.735, 2.075], size: [stripeW - 0.016, 0.035, 0.18], mat });
    b.discY({ center: [xm, -2.735, 1.985], radius: stripeW / 2 - 0.008, thickness: 0.035, mat, sides: 18 });
  }
  // cream front rail on the awning edge + iron support rods
  b.box({ center: [0, -2.75, 2.16], size: [4.56, 0.035, 0.045], mat: 'HM_CreamTrim' });
  for (const x of [-2.1, 2.1]) {
    barYZ(b, x, -1.84, 2.0, -2.66, 2.2, 0.05, 0.045, 'HM_Iron');
    b.box({ center: [x, -1.86, 2.02], size: [0.09, 0.06, 0.16], mat: 'HM_IronDark' });
  }

  // --- FRESH sign + round clock in the gable (Alderwick: PANTRY, same board)
  b.box({ center: [0, -1.93, 2.84], size: [1.42, 0.07, 0.48], mat: 'HM_SignTeal' });
  b.box({ center: [0, -1.955, 2.84 + 0.262], size: [1.5, 0.06, 0.045], mat: 'HM_CreamTrim' });
  b.box({ center: [0, -1.955, 2.84 - 0.262], size: [1.5, 0.06, 0.045], mat: 'HM_CreamTrim' });
  for (const s of [-1, 1]) {
    b.box({ center: [s * 0.7275, -1.955, 2.84], size: [0.045, 0.06, 0.48], mat: 'HM_CreamTrim' });
    b.box({ center: [s * 0.55, -1.885, 2.84], size: [0.1, 0.07, 0.1], mat: 'HM_SageDark' });
  }
  const storeSign = SIGN || { text: 'FRESH', px: 0.05, pz: 0.066, gap: 1 };
  blockText(b, {
    text: storeSign.text,
    cx: 0,
    z: 2.845,
    px: storeSign.px,
    pz: storeSign.pz,
    gap: storeSign.gap,
    faceY: -1.978,
    mat: 'HM_CreamTrim',
    depth: 0.016,
  });
  for (const sx of [-1, 1]) {
    b.ico({ center: [sx * 0.68, -1.99, 2.84 + 0.215], radius: 0.018, mat: 'HM_Brass', subdiv: 0 });
    b.ico({ center: [sx * 0.68, -1.99, 2.84 - 0.215], radius: 0.018, mat: 'HM_Brass', subdiv: 0 });
  }
  // clock
  const clZ = 3.25;
  b.discY({ center: [0, -1.9, clZ], radius: 0.165, thickness: 0.07, mat: 'HM_CreamTrim', sides: 20 });
  b.discY({ center: [0, -1.945, clZ], radius: 0.13, thickness: 0.03, mat: 'HM_ClockFace', sides: 20 });
  barXZ(b, -1.97, 0, clZ, 0.0, clZ + 0.095, 0.018, 0.02, 'HM_BarnRedDark');
  barXZ(b, -1.972, 0, clZ, 0.075, clZ - 0.02, 0.018, 0.02, 'HM_BarnRedDark');
  b.ico({ center: [0, -1.985, clZ], radius: 0.022, mat: 'HM_Brass', subdiv: 0 });
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    b.box({
      center: [Math.cos(a) * 0.108, -1.968, clZ + Math.sin(a) * 0.108],
      size: [0.012, 0.014, 0.03],
      mat: 'HM_SignTeal',
      yaw: 0,
    });
  }

  // --- warm wall lantern right of the display window
  b.box({ center: [2.05, -1.89, 1.92], size: [0.12, 0.06, 0.24], mat: 'HM_Iron' });
  b.tube({ a: [2.05, -1.86, 2.02], b: [2.05, -2.06, 2.02], rA: 0.022, rB: 0.02, sides: 5, mat: 'HM_Iron' });
  b.box({ center: [2.05, -2.06, 2.0], size: [0.24, 0.24, 0.05], mat: 'HM_IronDark' });
  b.ico({ center: [2.05, -2.06, 2.04], radius: 0.035, mat: 'HM_Brass', subdiv: 0 });
  b.box({ center: [2.05, -2.06, 1.82], size: [0.14, 0.14, 0.26], mat: 'HM_WindowWarm' });
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    b.box({ center: [2.05 + sx * 0.075, -2.06 + sy * 0.075, 1.82], size: [0.022, 0.022, 0.28], mat: 'HM_IronDark' });
  }
  b.box({ center: [2.05, -2.06, 1.67], size: [0.2, 0.2, 0.045], mat: 'HM_IronDark' });

  // --- produce crates + flower pots under the awning
  produceCrate(b, 1.9, -2.08, 0, { w: 0.64, d: 0.46, h: 0.34, yaw: 0.1, produce: 'mixed', seed: 101, palette: ASSET_PRODUCE_PALETTE });
  produceCrate(b, 1.9, -2.06, 0.34, { w: 0.56, d: 0.4, h: 0.3, yaw: -0.08, produce: 'greens', seed: 103, palette: ASSET_PRODUCE_PALETTE });
  produceCrate(b, 1.34, -2.26, 0, { w: 0.56, d: 0.4, h: 0.3, yaw: 0.32, produce: 'roots', seed: 105, palette: ASSET_PRODUCE_PALETTE });
  potPlant(b, -2.2, -2.06, 77, { h: 0.32, r: 0.17, flowers: 5 });
  potPlant(b, 2.42, -2.22, 79, { h: 0.28, r: 0.15, flowers: 4 });
}

// ============================================================ MEETING HOUSE ===
// Alderwick-only sixth asset: a small honey-stone/plaster meeting house with
// dark oak framing, a slate front-gable roof, a central teal double door, a
// HALL sign over the door, a glowing gable oculus and a small open ridge
// belfry with a brass bell. Front faces +Z (Blender -Y), base at y = 0.
// Kept within the village-store's scale (5.36 x 4.77 x 4.89 m).
function buildMeetingHouse(b) {
  const bodyX = 2.3;
  const bodyY = 1.86;
  const wallTop = 2.86;
  const gableApex = 3.82;
  const roofRidgeZ = 3.97;
  const eaveX = 2.68;
  // Eave sits below the wall top by the same margin the HM store uses: at the
  // wall plane (x = bodyX) the roof surface is ~3.7 cm above wallTop, so the
  // gable wall corners stay tucked under the roof (not poking through it).
  const eaveZ = 2.72;
  const roofT = 0.14;
  const roofY0 = -2.12;
  const roofY1 = 2.08;

  // --- honey limestone plinth with two-course ashlar blocks, central stoop
  stoneBase(b, { x0: -2.42, x1: 2.42, y0: -1.93, y1: 1.93, z0: 0, zTop: 0.4, rowH: 0.2, seed: 173, minW: 0.46, maxW: 0.9 });
  b.box({ center: [0, -2.16, 0.1], size: [1.86, 0.46, 0.2], mat: 'HM_Stone' });
  b.box({ center: [0, -2.16, 0.21], size: [1.72, 0.4, 0.05], mat: 'HM_StoneLight' });
  b.box({ center: [0, -2.44, 0.05], size: [2.1, 0.32, 0.1], mat: 'HM_StoneWarm' });
  b.box({ center: [0, -2.44, 0.11], size: [1.96, 0.26, 0.04], mat: 'HM_StoneLight' });

  // --- honey roughcast plaster walls + front/back gables
  b.box({ center: [0, 0, (0.38 + wallTop) / 2], size: [2 * bodyX, 2 * bodyY, wallTop - 0.38], mat: 'HM_Plaster' });
  for (const [y, mat] of [
    [-bodyY + 0.055, 'HM_Plaster'],
    [bodyY - 0.055, 'HM_PlasterShade'],
  ]) {
    gableWallY(b, {
      y,
      thickness: 0.11,
      mat,
      points: [
        [-bodyX, wallTop],
        [bodyX, wallTop],
        [0, gableApex],
      ],
    });
  }

  // --- slate front-gable roof, buff bargeboards, raised ridge cap
  for (const side of [1, -1]) {
    roofSlopeZ(b, {
      side,
      y0: roofY0,
      y1: roofY1,
      zRidge: roofRidgeZ,
      xEave: eaveX,
      zEave: eaveZ,
      thickness: roofT,
      baseMat: 'HM_RoofRedDark',
      bandMats: ['HM_RoofRed', 'HM_RoofRedLight', 'HM_RoofRed', 'HM_RoofRedDark', 'HM_RoofRedLight'],
      bands: 5,
      gap: 0.014,
      lift: 0.017,
    });
    for (const y of [roofY0 - 0.035, roofY1 + 0.035]) {
      bargeboardZ(b, { side, y, zRidge: roofRidgeZ, xEave: eaveX, zEave: eaveZ, drop: 0.17, thickness: 0.07, mat: 'HM_CreamTrim' });
    }
  }
  ridgeCapZ(b, { z: roofRidgeZ, y0: roofY0 - 0.02, y1: roofY1 + 0.02, width: 0.21, height: 0.078, mat: 'HM_RoofRedLight' });

  // --- open ridge belfry: timber platform + four posts, slate pyramid cap,
  // brass bell and finial
  b.box({ center: [0, 0, 3.99], size: [0.66, 0.66, 0.09], mat: 'HM_TimberDark' });
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      b.box({ center: [sx * 0.235, sy * 0.235, 4.17], size: [0.075, 0.075, 0.28], mat: 'HM_TimberDark' });
    }
  }
  b.lathe({
    cx: 0,
    cy: 0,
    z0: 4.31,
    sides: 4,
    phase: Math.PI / 4,
    mats: ['HM_RoofRed', 'HM_RoofRedLight', 'HM_RoofRed', 'HM_RoofRedDark'],
    profile: [
      [0.48, 0],
      [0.34, 0.1],
      [0.2, 0.2],
      [0.09, 0.27],
      [0.02, 0.31],
    ],
  });
  b.box({ center: [0, 0, 4.315], size: [0.56, 0.56, 0.035], mat: 'HM_CreamTrim' });
  b.tube({ a: [0, 0, 4.61], b: [0, 0, 4.7], rA: 0.035, rB: 0.018, sides: 6, mat: 'HM_Brass' });
  b.ico({ center: [0, 0, 4.72], radius: 0.05, mat: 'HM_Brass', subdiv: 0 });
  // bell (lathe, open bottom) and clapper, hanging inside the posts
  b.lathe({
    cx: 0,
    cy: 0,
    z0: 4.09,
    sides: 10,
    mats: ['HM_Brass', 'HM_BrassDark', 'HM_Brass', 'HM_BrassDark', 'HM_Brass'],
    profile: [
      [0.125, 0],
      [0.11, 0.03],
      [0.088, 0.085],
      [0.062, 0.15],
      [0.03, 0.195],
      [0.016, 0.215],
    ],
    capBottom: false,
  });
  b.ico({ center: [0, 0, 4.08], radius: 0.03, mat: 'HM_BrassDark', subdiv: 0 });
  b.box({ center: [0, 0, 4.29], size: [0.24, 0.09, 0.05], mat: 'HM_Timber' });

  // --- dark oak half-timbering: corner posts, sills, plates and studs
  for (const y of [-1.885, 1.885]) {
    for (const x of [-2.22, 2.22]) {
      b.box({ center: [x, y, (0.4 + wallTop) / 2], size: [0.16, 0.075, wallTop - 0.4], mat: 'HM_TimberDark' });
    }
  }
  for (const x of [-2.315, 2.315]) {
    for (const y of [-1.78, 1.78]) {
      b.box({ center: [x, y, (0.4 + wallTop) / 2], size: [0.075, 0.16, wallTop - 0.4], mat: 'HM_TimberDark' });
    }
  }
  // sills
  b.box({ center: [0, -1.885, 0.44], size: [4.76, 0.08, 0.13], mat: 'HM_TimberDark' });
  b.box({ center: [0, 1.885, 0.44], size: [4.76, 0.08, 0.13], mat: 'HM_TimberDark' });
  for (const s of [-1, 1]) {
    b.box({ center: [s * 2.31, 0, 0.44], size: [0.08, 3.72, 0.13], mat: 'HM_TimberDark' });
  }
  // top plates
  b.box({ center: [0, -1.885, 2.8], size: [4.76, 0.09, 0.14], mat: 'HM_TimberDark' });
  b.box({ center: [0, 1.885, 2.8], size: [4.76, 0.09, 0.14], mat: 'HM_TimberDark' });
  for (const s of [-1, 1]) {
    b.box({ center: [s * 2.31, 0, 2.8], size: [0.09, 3.76, 0.14], mat: 'HM_TimberDark' });
  }
  // mid rail (behind the flower boxes / door) and front studs by the door
  b.box({ center: [0, -1.885, 0.96], size: [4.76, 0.07, 0.1], mat: 'HM_Timber' });
  b.box({ center: [0, 1.885, 0.96], size: [4.76, 0.07, 0.1], mat: 'HM_Timber' });
  for (const s of [-1, 1]) {
    b.box({ center: [s * 2.31, 0, 0.96], size: [0.07, 3.72, 0.1], mat: 'HM_Timber' });
    b.box({ center: [s * 0.84, -1.885, (0.4 + wallTop) / 2], size: [0.1, 0.07, wallTop - 0.4], mat: 'HM_TimberDark' });
  }
  // side studs
  for (const s of [-1, 1]) {
    for (const y of [-1.42, 1.42]) {
      b.box({ center: [s * 2.315, y, (0.4 + wallTop) / 2], size: [0.07, 0.1, wallTop - 0.4], mat: 'HM_TimberDark' });
    }
  }
  // gable: collar beam, two short studs and raking braces
  b.box({ center: [0, -1.885, 3.2], size: [2.34, 0.075, 0.12], mat: 'HM_TimberDark' });
  for (const s of [-1, 1]) {
    b.box({ center: [s * 0.62, -1.885, 3.0], size: [0.09, 0.07, 0.28], mat: 'HM_TimberDark' });
    barXZ(b, -1.885, s * 1.38, 2.88, s * 0.62, 3.2, 0.09, 0.065, 'HM_TimberDark');
  }

  // --- central teal double door with glowing lites, brass handles and kick plates
  // (door base sits on the plinth top at z = 0.40, matching the HM store door)
  const dz0 = 0.4;
  const dz1 = 2.08;
  b.box({ center: [-0.56, -1.95, 1.27], size: [0.12, 0.12, 1.9], mat: 'HM_CreamTrim' });
  b.box({ center: [0.56, -1.95, 1.27], size: [0.12, 0.12, 1.9], mat: 'HM_CreamTrim' });
  b.box({ center: [0, -1.95, 2.14], size: [1.24, 0.12, 0.12], mat: 'HM_CreamTrim' });
  for (const s of [-1, 1]) {
    b.box({ center: [s * 0.245, -1.93, (dz0 + dz1) / 2], size: [0.47, 0.07, dz1 - dz0], mat: 'HM_DoorTeal' });
    for (let i = 1; i < 4; i++) {
      b.box({
        center: [s * 0.245 - 0.235 + (0.47 * i) / 4, -1.972, (dz0 + dz1) / 2],
        size: [0.014, 0.02, dz1 - dz0 - 0.08],
        mat: 'HM_DoorTealDark',
      });
    }
    // upper glowing lite in a cream frame
    b.box({ center: [s * 0.245, -1.972, 1.72], size: [0.3, 0.03, 0.42], mat: 'HM_CreamTrim' });
    b.box({ center: [s * 0.245, -1.992, 1.72], size: [0.22, 0.02, 0.34], mat: 'HM_WindowGlow' });
    b.box({ center: [s * 0.245, -2.008, 1.72], size: [0.022, 0.018, 0.34], mat: 'HM_CreamTrim' });
    b.box({ center: [s * 0.245, -2.008, 1.72], size: [0.22, 0.018, 0.022], mat: 'HM_CreamTrim' });
    // lower raised panel
    b.box({ center: [s * 0.245, -1.972, 1.02], size: [0.32, 0.03, 0.52], mat: 'HM_DoorTealDark' });
    b.box({ center: [s * 0.245, -1.988, 1.02], size: [0.24, 0.018, 0.42], mat: 'HM_DoorTeal' });
    // brass kick plate, hinges and twin pull handles at the meeting stile
    b.box({ center: [s * 0.245, -1.98, 0.52], size: [0.4, 0.022, 0.09], mat: 'HM_BrassDark' });
    for (const hz of [0.62, 1.9]) {
      b.box({ center: [s * 0.465, -1.99, hz], size: [0.05, 0.025, 0.14], mat: 'HM_BrassDark' });
    }
    b.box({ center: [s * 0.07, -1.992, 1.12], size: [0.055, 0.03, 0.28], mat: 'HM_BrassDark' });
    b.tube({ a: [s * 0.07, -2.05, 1.0], b: [s * 0.07, -2.05, 1.24], rA: 0.024, rB: 0.024, sides: 6, mat: 'HM_Brass' });
    for (const hz of [1.03, 1.21]) {
      b.tube({ a: [s * 0.07, -1.992, hz], b: [s * 0.07, -2.05, hz], rA: 0.02, rB: 0.02, sides: 6, mat: 'HM_BrassDark' });
    }
  }

  // --- HALL sign board over the door, cream trim and brass rivets/rosettes
  b.box({ center: [0, -1.92, 2.475], size: [1.42, 0.07, 0.42], mat: 'HM_SignTeal' });
  b.box({ center: [0, -1.945, 2.475 + 0.232], size: [1.5, 0.06, 0.045], mat: 'HM_CreamTrim' });
  b.box({ center: [0, -1.945, 2.475 - 0.232], size: [1.5, 0.06, 0.045], mat: 'HM_CreamTrim' });
  for (const s of [-1, 1]) {
    b.box({ center: [s * 0.7275, -1.945, 2.475], size: [0.045, 0.06, 0.42], mat: 'HM_CreamTrim' });
    b.ico({ center: [s * 0.55, -1.975, 2.475], radius: 0.028, mat: 'HM_Brass', subdiv: 0 });
  }
  const hallSign = SIGN || { text: 'HALL', px: 0.05, pz: 0.062, gap: 1 };
  blockText(b, {
    text: hallSign.text,
    cx: 0,
    z: 2.475,
    px: hallSign.px,
    pz: hallSign.pz,
    gap: hallSign.gap,
    faceY: -1.968,
    mat: 'HM_CreamTrim',
    depth: 0.016,
  });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.ico({ center: [sx * 0.68, -1.978, 2.475 + sz * 0.182], radius: 0.017, mat: 'HM_Brass', subdiv: 0 });
    }
  }

  // --- glowing round oculus in the front gable, over the collar beam
  b.discY({ center: [0, -1.9, 3.49], radius: 0.21, thickness: 0.07, mat: 'HM_CreamTrim', sides: 20 });
  b.discY({ center: [0, -1.94, 3.49], radius: 0.155, thickness: 0.03, mat: 'HM_WindowGlow', sides: 20 });
  b.box({ center: [0, -1.962, 3.49], size: [0.034, 0.022, 0.31], mat: 'HM_TimberDark' });
  b.box({ center: [0, -1.962, 3.49], size: [0.31, 0.022, 0.034], mat: 'HM_TimberDark' });
  b.ico({ center: [0, -1.972, 3.49], radius: 0.034, mat: 'HM_Brass', subdiv: 0 });

  // --- two tall glowing front windows with teal shutters and oak flower boxes
  for (const [cx, seed] of [
    [-1.53, 231],
    [1.53, 233],
  ]) {
    windowY(b, {
      cx,
      wallY: -bodyY,
      outward: -1,
      z0: 1.1,
      h: 1.05,
      w: 0.66,
      frameW: 0.085,
      vMull: 1,
      hMull: 2,
      shutterMat: 'HM_DoorTeal',
      shutterW: 0.16,
      box: { width: 0.98, depth: 0.24, height: 0.2 },
      boxSeed: seed,
    });
  }

  // --- side windows with flower boxes
  windowX(b, {
    side: 1,
    wallX: bodyX,
    cy: 0.15,
    z0: 1.1,
    h: 1.02,
    w: 0.95,
    frameW: 0.085,
    vMull: 1,
    hMull: 2,
    box: { width: 1.16, depth: 0.23, height: 0.2 },
    boxSeed: 241,
  });
  windowX(b, {
    side: -1,
    wallX: -bodyX,
    cy: 0.1,
    z0: 1.1,
    h: 1.02,
    w: 0.95,
    frameW: 0.085,
    vMull: 1,
    hMull: 2,
    box: { width: 1.16, depth: 0.23, height: 0.2 },
    boxSeed: 243,
  });

  // --- back service door + stone step, and a small back window
  b.box({ center: [-0.95, 1.93, 1.24], size: [0.86, 0.07, 1.68], mat: 'HM_DoorTeal' });
  for (const s of [-1, 1]) {
    b.box({ center: [-0.95 + s * 0.48, 1.95, 1.27], size: [0.11, 0.11, 1.9], mat: 'HM_CreamTrim' });
  }
  b.box({ center: [-0.95, 1.95, 2.22], size: [1.1, 0.11, 0.12], mat: 'HM_CreamTrim' });
  for (let i = 1; i < 4; i++) {
    b.box({ center: [-1.38 + (0.86 * i) / 4, 1.965, 1.26], size: [0.016, 0.02, 1.56], mat: 'HM_DoorTealDark' });
  }
  b.ico({ center: [-0.6, 2.0, 1.15], radius: 0.045, mat: 'HM_Brass', subdiv: 0 });
  b.box({ center: [-0.95, 2.0, 0.9], size: [0.52, 0.03, 0.42], mat: 'HM_DoorTealDark' });
  b.box({ center: [-0.95, 2.02, 0.9], size: [0.42, 0.02, 0.34], mat: 'HM_DoorTeal' });
  b.box({ center: [-0.95, 2.08, 0.08], size: [1.25, 0.42, 0.16], mat: 'HM_Stone' });
  b.box({ center: [-0.95, 2.08, 0.17], size: [1.13, 0.36, 0.045], mat: 'HM_StoneLight' });
  windowY(b, {
    cx: 0.8,
    wallY: bodyY,
    outward: 1,
    z0: 1.15,
    h: 0.95,
    w: 0.8,
    frameW: 0.085,
    vMull: 1,
    hMull: 2,
  });

  // --- warm wall lanterns flanking the door, mounted on the front studs
  for (const lx of [-0.78, 0.78]) {
    b.box({ center: [lx, -1.93, 1.92], size: [0.12, 0.06, 0.24], mat: 'HM_Iron' });
    b.tube({ a: [lx, -1.91, 2.02], b: [lx, -2.06, 2.02], rA: 0.022, rB: 0.02, sides: 5, mat: 'HM_Iron' });
    b.box({ center: [lx, -2.06, 2.0], size: [0.24, 0.24, 0.05], mat: 'HM_IronDark' });
    b.ico({ center: [lx, -2.06, 2.04], radius: 0.035, mat: 'HM_Brass', subdiv: 0 });
    b.box({ center: [lx, -2.06, 1.82], size: [0.14, 0.14, 0.26], mat: 'HM_WindowWarm' });
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        b.box({ center: [lx + sx * 0.075, -2.06 + sy * 0.075, 1.82], size: [0.022, 0.022, 0.28], mat: 'HM_IronDark' });
      }
    }
    b.box({ center: [lx, -2.06, 1.67], size: [0.2, 0.2, 0.045], mat: 'HM_IronDark' });
  }

  // --- terracotta pots with flowers on the stoop corners
  potPlant(b, -1.14, -2.14, 251, { h: 0.34, r: 0.17, flowers: 5 });
  potPlant(b, 1.14, -2.14, 253, { h: 0.3, r: 0.15, flowers: 4 });
}

// Preview renderer: builds a preview-only set and renders the asset PNG.
async function renderPreview() {
  definePreviewMaterials();
  // HM keeps the exact original call; Alderwick passes its golden-hour stage.
  if (STYLE === 'alderwick') dressStage(ALDERWICK_PREVIEW_STAGE);
  else dressStage();

  if (KIND === 'farmhouse') {
    const prev = new MeshBuilder();
    // flagstone path from the front step toward the camera
    flagPath(prev, [
      [-0.5, -2.72, 0.96, 0.6, 0.05, 'Prev_StoneA'],
      [-0.34, -3.32, 0.98, 0.62, -0.06, 'Prev_StoneB'],
      [-0.68, -3.92, 0.92, 0.6, 0.07, 'Prev_StoneA'],
      [-0.42, -4.52, 1.0, 0.62, -0.04, 'Prev_StoneC'],
      [-0.76, -5.12, 0.96, 0.6, 0.06, 'Prev_StoneA'],
      [-0.48, -5.74, 1.02, 0.64, -0.03, 'Prev_StoneB'],
    ]);
    // flower beds and grass tufts along the frontage
    tufts(prev, [
      [-1.95, -2.24, 0.72], [-1.55, -2.4, 0.66], [0.98, -2.3, 0.7], [1.5, -2.24, 0.66],
      [2.3, -2.12, 0.72], [-2.55, -2.08, 0.7], [2.85, -1.4, 0.82], [-2.95, -1.1, 0.86],
      [3.1, 0.35, 0.85], [-3.2, 0.5, 0.85], [1.9, -3.1, 0.84], [-1.8, -3.2, 0.8],
      [3.4, -2.7, 0.9], [-3.6, -2.7, 0.9], [0.9, -4.3, 0.85], [-1.6, -4.4, 0.85],
      [2.2, 1.4, 0.95], [-2.4, 1.5, 0.95], [0.4, 3.2, 1.0],
    ], 201);
    flower(prev, -1.85, -2.32, 0.3, 'Prev_FlowerCoral', 231, [0.02, 0.01]);
    flower(prev, -1.45, -2.5, 0.26, 'Prev_FlowerCream', 232, [-0.02, 0.02]);
    flower(prev, 1.12, -2.42, 0.28, 'Prev_FlowerYellow', 233, [0.02, 0.01]);
    flower(prev, 1.62, -2.36, 0.3, 'Prev_FlowerPink', 234, [-0.01, 0.02]);
    flower(prev, 2.42, -2.28, 0.26, 'Prev_FlowerCoral', 235, [0.02, 0.01]);
    flower(prev, -2.62, -2.22, 0.3, 'Prev_FlowerCream', 236, [-0.02, 0.01]);
    flower(prev, 2.3, -3.1, 0.28, 'Prev_FlowerYellow', 237, [0.02, 0.02]);
    flower(prev, -1.72, -3.36, 0.3, 'Prev_FlowerCoral', 238, [0.01, 0.02]);
    pottedPlant(prev, 0.58, -2.6, 401, { potH: 0.28, leafR: 0.2, flowers: 4 });
    pottedPlant(prev, -1.58, -2.56, 421, { potH: 0.25, leafR: 0.18, flowers: 3 });
    shrub(prev, -3.45, 1.15, 0.62, 441);
    shrub(prev, 3.5, 0.95, 0.6, 461);
    shrub(prev, 2.85, 2.4, 0.5, 471);
    tree(prev, -5.5, 4.4, 1.45, 481, { trunkH: 2.1 });
    tree(prev, 5.3, 5.4, 1.55, 501, { trunkH: 2.2 });
    tree(prev, -2.5, 7.4, 1.2, 521, { trunkH: 2.0 });
    picketFence(prev, -8.8, -4.15, 1.5, { height: 0.86 });
    prev.build('PreviewSet');
    return ba.render.frame({ path: `${PREV}/${ASSET.preview}`, view: ASSET.previewCamera, attach: 'none' });
  }

  if (KIND === 'barn') {
    const prev = new MeshBuilder();
    // path from the stone threshold toward the camera
    flagPath(prev, [
      [0.04, -2.72, 1.0, 0.62, 0.05, 'Prev_StoneA'],
      [0.2, -3.34, 0.98, 0.62, -0.06, 'Prev_StoneB'],
      [-0.04, -3.96, 1.02, 0.62, 0.06, 'Prev_StoneA'],
      [0.22, -4.58, 0.96, 0.6, -0.04, 'Prev_StoneC'],
      [-0.06, -5.2, 1.0, 0.62, 0.07, 'Prev_StoneA'],
      [0.2, -5.84, 1.02, 0.62, -0.03, 'Prev_StoneB'],
    ]);
    // farmyard dressing on the right: a small hay stack
    hayBale(prev, 3.28, -2.02, 0, { yaw: 0.14 });
    hayBale(prev, 3.34, -1.98, 0.46, { yaw: -0.1 });
    hayBale(prev, 4.08, -1.42, 0, { yaw: 0.5 });
    // oak barrels by the left corner
    barrel(prev, -2.82, -2.42, { h: 0.74, r: 0.27 });
    barrel(prev, -2.38, -2.72, { h: 0.6, r: 0.22 });
    tufts(prev, [
      [-1.9, -2.25, 0.72], [-1.3, -2.45, 0.66], [1.3, -2.45, 0.7], [1.95, -2.25, 0.68],
      [2.65, -2.3, 0.7], [-2.62, -2.0, 0.68], [3.1, 0.25, 0.85], [-3.1, 0.4, 0.85],
      [3.5, -2.75, 0.9], [-3.5, -2.7, 0.9], [1.7, -3.35, 0.82], [-1.7, -3.4, 0.82],
      [2.6, 1.5, 0.95], [-2.6, 1.6, 0.95], [0.75, 3.4, 1.0], [-1.2, 3.6, 1.0],
      [1.4, 4.6, 1.0], [-3.6, 4.2, 1.05],
    ], 301);
    flower(prev, -1.85, -2.42, 0.3, 'Prev_FlowerCoral', 331, [0.02, 0.01]);
    flower(prev, -1.42, -2.58, 0.26, 'Prev_FlowerYellow', 332, [-0.02, 0.02]);
    flower(prev, 1.45, -2.6, 0.28, 'Prev_FlowerCream', 333, [0.02, 0.01]);
    flower(prev, 1.92, -2.46, 0.3, 'Prev_FlowerPink', 334, [-0.01, 0.02]);
    flower(prev, 2.72, -2.52, 0.26, 'Prev_FlowerCoral', 335, [0.02, 0.01]);
    flower(prev, -2.7, -2.2, 0.28, 'Prev_FlowerCream', 336, [-0.02, 0.02]);
    flower(prev, 2.25, -3.5, 0.28, 'Prev_FlowerYellow', 337, [0.02, 0.02]);
    flower(prev, -1.6, -3.9, 0.3, 'Prev_FlowerCoral', 338, [0.01, 0.02]);
    shrub(prev, -3.55, 1.25, 0.62, 341);
    shrub(prev, 3.62, 1.15, 0.6, 361);
    shrub(prev, 3.0, 2.55, 0.5, 371);
    shrub(prev, -3.05, 2.7, 0.52, 381);
    tree(prev, -5.9, 4.7, 1.5, 381, { trunkH: 2.15 });
    tree(prev, 5.9, 5.7, 1.55, 401, { trunkH: 2.2 });
    tree(prev, -2.8, 8.0, 1.25, 421, { trunkH: 2.05 });
    picketFence(prev, 4.9, 9.4, 2.4, { height: 0.86 });
    prev.build('PreviewSet');
    return ba.render.frame({ path: `${PREV}/${ASSET.preview}`, view: ASSET.previewCamera, attach: 'none' });
  }

  if (KIND === 'chicken-coop') {
    const prev = new MeshBuilder();
    flagPath(prev, [
      [-0.32, -1.98, 0.86, 0.56, 0.06, 'Prev_StoneA'],
      [-0.12, -2.54, 0.84, 0.54, -0.07, 'Prev_StoneB'],
      [-0.4, -3.08, 0.86, 0.56, 0.05, 'Prev_StoneA'],
      [-0.16, -3.64, 0.88, 0.56, -0.04, 'Prev_StoneC'],
      [-0.48, -4.22, 0.9, 0.58, 0.06, 'Prev_StoneA'],
      [-0.22, -4.84, 0.92, 0.58, -0.03, 'Prev_StoneB'],
    ]);
    // preview-only feed bowl with grain on the left
    prev.lathe({
      cx: -1.34,
      cy: -1.62,
      z0: 0,
      sides: 12,
      mats: ['Prev_OakDark', 'Prev_Oak', 'Prev_Iron'],
      profile: [
        [0.12, 0],
        [0.165, 0.075],
        [0.185, 0.14],
        [0.168, 0.14],
        [0.152, 0.1],
        [0.012, 0.1],
      ],
    });
    prev.lathe({
      cx: -1.34,
      cy: -1.62,
      z0: 0.112,
      sides: 12,
      mats: 'Prev_Hay',
      profile: [
        [0.145, 0],
        [0.14, 0.018],
      ],
    });
    // scattered straw near the ramp
    for (let i = 0; i < 9; i++) {
      const sx = -0.85 + (i % 3) * 0.28;
      const sy = -1.5 - (i % 4) * 0.13;
      prev.tube({
        a: [sx, sy, 0.018],
        b: [sx + 0.22 + (i % 3) * 0.05, sy + (i % 2 ? 0.07 : -0.06), 0.016],
        rA: 0.014,
        rB: 0.005,
        sides: 4,
        mat: i % 2 ? 'Prev_Hay' : 'Prev_HayDark',
        capStart: false,
      });
    }
    tufts(prev, [
      [-1.08, -1.02, 0.56], [-0.96, -1.32, 0.5], [1.12, -1.12, 0.54], [1.62, -1.4, 0.6],
      [1.9, -0.6, 0.62], [-1.82, -0.5, 0.66], [-2.1, 0.35, 0.72], [2.2, 0.45, 0.7],
      [-1.75, -2.2, 0.64], [1.55, -2.3, 0.68], [2.3, -2.1, 0.7], [-2.15, -1.9, 0.66],
      [0.85, 1.25, 0.84], [-1.05, 1.35, 0.82], [1.75, 2.6, 0.9], [-2.5, 2.3, 0.9],
      [0.6, -3.4, 0.7], [-1.3, -3.6, 0.72], [1.8, -3.2, 0.72],
    ], 601);
    flower(prev, -1.86, -1.28, 0.26, 'Prev_FlowerCoral', 631, [0.02, 0.01]);
    flower(prev, -1.66, -1.72, 0.24, 'Prev_FlowerCream', 632, [-0.02, 0.02]);
    flower(prev, 1.48, -1.56, 0.24, 'Prev_FlowerYellow', 633, [0.02, 0.01]);
    flower(prev, 1.95, -1.06, 0.26, 'Prev_FlowerPink', 634, [-0.01, 0.02]);
    flower(prev, 2.28, 0.05, 0.26, 'Prev_FlowerCoral', 635, [0.02, 0.01]);
    flower(prev, -2.02, -0.55, 0.26, 'Prev_FlowerYellow', 636, [-0.02, 0.01]);
    flower(prev, 0.92, -3.5, 0.24, 'Prev_FlowerCream', 637, [0.02, 0.02]);
    shrub(prev, -2.62, 0.95, 0.52, 641);
    shrub(prev, 2.78, 0.72, 0.5, 661);
    shrub(prev, 2.15, 2.25, 0.42, 671);
    tree(prev, -4.35, 2.9, 1.28, 681, { trunkH: 1.95 });
    tree(prev, 4.5, 3.5, 1.42, 701, { trunkH: 2.05 });
    tree(prev, 1.5, 5.2, 1.08, 721, { trunkH: 1.8 });
    picketFence(prev, -5.2, 5.2, 1.85, { height: 0.82 });
    prev.build('PreviewSet');
    return ba.render.frame({ path: `${PREV}/${ASSET.preview}`, view: ASSET.previewCamera, attach: 'none' });
  }

  if (KIND === 'shipping-bin') {
    const prev = new MeshBuilder();
    // flagstone apron under the chest + stepping stones leading out front
    flagPath(prev, [
      [0.0, 0.05, 2.1, 1.55, 0.03, 'Prev_StoneB'],
      [0.06, -0.86, 1.18, 0.68, 0.05, 'Prev_StoneA'],
      [-0.08, -1.46, 1.06, 0.66, -0.05, 'Prev_StoneC'],
      [0.12, -2.06, 1.04, 0.64, 0.05, 'Prev_StoneA'],
      [0.0, -2.68, 1.08, 0.66, -0.04, 'Prev_StoneB'],
    ]);
    // produce crates on the left
    produceCrate(prev, -1.42, -0.28, 0, { yaw: 0.2, produce: 'mixed', seed: 3 });
    produceCrate(prev, -1.52, 0.48, 0, { yaw: -0.14, produce: 'greens', seed: 5 });
    // pumpkins on the right and a hay bale behind
    pumpkin(prev, 1.22, -0.5, 0.24, 61, 0.3);
    pumpkin(prev, 1.56, -0.12, 0.16, 63, -0.25);
    hayBale(prev, 1.55, 0.62, 0, { w: 0.82, d: 0.5, h: 0.44, yaw: 0.28 });
    tufts(prev, [
      [-0.96, -0.66, 0.62], [0.96, -0.7, 0.58], [1.86, -0.66, 0.64], [-1.92, -0.72, 0.64],
      [-1.9, 0.2, 0.66], [1.95, 0.25, 0.64], [-0.98, -1.36, 0.58], [0.9, -1.42, 0.56],
      [-1.3, -1.9, 0.66], [1.2, -1.82, 0.62], [1.72, 1.22, 0.78], [-1.82, 1.24, 0.8],
      [-2.5, -1.2, 0.78], [2.42, -1.1, 0.76], [0.46, 1.6, 0.86], [-0.7, 2.3, 0.9],
    ], 801);
    flower(prev, -0.98, -0.9, 0.24, 'Prev_FlowerCoral', 831, [0.02, 0.01]);
    flower(prev, 0.88, -0.96, 0.24, 'Prev_FlowerCream', 832, [-0.02, 0.02]);
    flower(prev, -1.86, -0.52, 0.26, 'Prev_FlowerYellow', 833, [0.02, 0.01]);
    flower(prev, 1.98, -0.58, 0.24, 'Prev_FlowerPink', 834, [-0.01, 0.02]);
    flower(prev, 1.72, 1.34, 0.26, 'Prev_FlowerCoral', 835, [0.02, 0.01]);
    flower(prev, -1.34, -1.76, 0.24, 'Prev_FlowerCream', 836, [-0.02, 0.01]);
    shrub(prev, -2.62, 1.05, 0.56, 841);
    shrub(prev, 2.68, 0.95, 0.52, 861);
    shrub(prev, 2.42, 2.05, 0.4, 871);
    tree(prev, -3.55, 4.1, 1.3, 881, { trunkH: 1.9 });
    tree(prev, 3.65, 4.6, 1.35, 901, { trunkH: 2.0 });
    tree(prev, 0.3, 6.0, 1.02, 921, { trunkH: 1.75 });
    picketFence(prev, -5.0, 5.0, 2.6, { height: 0.8 });
    prev.build('PreviewSet');
    return ba.render.frame({ path: `${PREV}/${ASSET.preview}`, view: ASSET.previewCamera, attach: 'none' });
  }

  if (KIND === 'windmill') {
    const prev = new MeshBuilder();
    flagPath(prev, [
      [-0.08, -1.62, 0.96, 0.6, 0.04, 'Prev_StoneA'],
      [-0.24, -2.22, 0.92, 0.58, -0.05, 'Prev_StoneB'],
      [0.04, -2.84, 0.9, 0.56, 0.05, 'Prev_StoneC'],
      [-0.22, -3.46, 0.95, 0.6, -0.04, 'Prev_StoneA'],
      [0.08, -4.1, 0.98, 0.62, 0.05, 'Prev_StoneB'],
      [-0.14, -4.76, 1.0, 0.62, -0.03, 'Prev_StoneA'],
      [0.14, -5.46, 1.02, 0.64, 0.04, 'Prev_StoneC'],
      [-0.1, -6.18, 1.04, 0.64, -0.03, 'Prev_StoneA'],
    ]);
    hayBale(prev, 2.48, -1.72, 0, { yaw: 0.22 });
    hayBale(prev, 2.54, -1.68, 0.46, { yaw: -0.08 });
    hayBale(prev, 3.22, -1.1, 0, { yaw: 0.55 });
    barrel(prev, -2.42, -1.56, { h: 0.72, r: 0.26 });
    barrel(prev, -2.82, -1.16, { h: 0.58, r: 0.21 });
    tufts(prev, [
      [-1.42, -1.22, 0.64], [1.36, -1.36, 0.62], [1.7, -0.72, 0.68], [-1.78, -0.66, 0.68],
      [1.28, 1.22, 0.72], [-1.36, 1.18, 0.72], [2.95, 0.45, 0.82], [-3.02, 0.55, 0.82],
      [-2.7, -2.3, 0.82], [2.96, -2.4, 0.84], [1.55, -2.9, 0.74], [-1.6, -2.96, 0.74],
      [3.5, 2.1, 0.95], [-3.6, 2.2, 0.95], [0.9, 3.4, 1.0], [-2.2, 4.2, 1.02],
      [2.4, 5.2, 1.05], [-0.9, 5.6, 1.05],
    ], 1001);
    flower(prev, -1.5, -1.36, 0.28, 'Prev_FlowerCoral', 1031, [0.02, 0.01]);
    flower(prev, -1.84, -1.02, 0.25, 'Prev_FlowerCream', 1032, [-0.02, 0.02]);
    flower(prev, 1.46, -1.5, 0.26, 'Prev_FlowerYellow', 1033, [0.02, 0.01]);
    flower(prev, 1.84, -1.02, 0.28, 'Prev_FlowerPink', 1034, [-0.01, 0.02]);
    flower(prev, 2.9, -0.24, 0.26, 'Prev_FlowerCoral', 1035, [0.02, 0.01]);
    flower(prev, -3.05, -0.34, 0.27, 'Prev_FlowerYellow', 1036, [-0.02, 0.01]);
    flower(prev, 1.2, 1.9, 0.26, 'Prev_FlowerCream', 1037, [0.02, 0.02]);
    flower(prev, -1.3, 2.1, 0.26, 'Prev_FlowerLavender', 1038, [-0.02, 0.02]);
    flower(prev, 2.26, -3.36, 0.27, 'Prev_FlowerCoral', 1039, [0.02, 0.02]);
    shrub(prev, -2.72, 0.62, 0.6, 1041);
    shrub(prev, 2.92, 0.92, 0.58, 1061);
    shrub(prev, -2.24, 2.28, 0.46, 1071);
    shrub(prev, 2.3, 2.5, 0.48, 1081);
    tree(prev, -5.3, 4.2, 1.48, 1091, { trunkH: 2.15 });
    tree(prev, 5.5, 5.2, 1.55, 1111, { trunkH: 2.25 });
    tree(prev, -1.7, 7.8, 1.22, 1131, { trunkH: 2.0 });
    tree(prev, 2.9, 8.6, 1.32, 1151, { trunkH: 2.1 });
    picketFence(prev, -6.4, 6.4, 2.95, { height: 0.84 });
    prev.build('PreviewSet');
    return ba.render.frame({ path: `${PREV}/${ASSET.preview}`, view: ASSET.previewCamera, attach: 'none' });
  }

  if (KIND === 'village-store') {
    const prev = new MeshBuilder();
    flagPath(prev, [
      [-1.25, -2.76, 1.02, 0.64, 0.04, 'Prev_StoneA'],
      [-1.02, -3.36, 1.0, 0.62, -0.06, 'Prev_StoneB'],
      [-1.24, -3.98, 0.98, 0.6, 0.06, 'Prev_StoneA'],
      [-0.98, -4.58, 1.0, 0.62, -0.04, 'Prev_StoneC'],
      [-1.18, -5.22, 1.04, 0.64, 0.05, 'Prev_StoneA'],
      [-0.92, -5.88, 1.06, 0.64, -0.03, 'Prev_StoneB'],
      [-1.1, -6.56, 1.08, 0.66, 0.04, 'Prev_StoneC'],
    ]);
    // extra market produce stacked to the right of the shopfront
    produceCrate(prev, 3.16, -1.58, 0, { yaw: -0.22, produce: 'greens', seed: 111 });
    produceCrate(prev, 3.2, -1.56, 0.34, { yaw: 0.14, produce: 'roots', w: 0.54, d: 0.38, h: 0.28, seed: 113 });
    pumpkin(prev, 3.04, -2.42, 0.25, 115, 0.32);
    pumpkin(prev, 3.46, -2.08, 0.18, 117, -0.2);
    hayBale(prev, 3.78, -0.62, 0, { w: 0.86, d: 0.52, h: 0.46, yaw: 0.34 });
    barrel(prev, 3.66, 0.42, { h: 0.72, r: 0.26 });
    tufts(prev, [
      [-2.18, -2.4, 0.66], [-2.72, -1.86, 0.7], [-2.44, -2.9, 0.72], [2.66, -2.62, 0.68],
      [3.04, -1.14, 0.72], [-2.6, -0.7, 0.74], [3.42, 0.24, 0.82], [-3.3, 0.42, 0.86],
      [3.9, 1.34, 0.92], [-3.8, 1.46, 0.92], [-1.94, -3.62, 0.72], [0.28, -3.18, 0.68],
      [1.5, -3.5, 0.72], [-3.05, -2.44, 0.84], [1.98, 2.0, 0.95], [-2.2, 2.4, 0.95],
      [0.9, 3.4, 1.0], [-1.16, 4.3, 1.0], [2.8, 5.2, 1.05],
    ], 1201);
    flower(prev, -2.32, -2.72, 0.27, 'Prev_FlowerCoral', 1231, [0.02, 0.01]);
    flower(prev, -2.56, -2.46, 0.25, 'Prev_FlowerCream', 1232, [-0.02, 0.02]);
    flower(prev, 2.8, -2.9, 0.27, 'Prev_FlowerYellow', 1233, [0.02, 0.01]);
    flower(prev, 3.34, -2.68, 0.25, 'Prev_FlowerPink', 1234, [-0.01, 0.02]);
    flower(prev, -1.82, -3.6, 0.26, 'Prev_FlowerCream', 1235, [0.02, 0.01]);
    flower(prev, 0.34, -3.24, 0.25, 'Prev_FlowerCoral', 1236, [-0.02, 0.02]);
    flower(prev, 1.56, -3.62, 0.26, 'Prev_FlowerLavender', 1237, [0.02, 0.02]);
    flower(prev, -3.36, -2.04, 0.28, 'Prev_FlowerYellow', 1238, [0.02, 0.01]);
    flower(prev, 3.74, -1.74, 0.26, 'Prev_FlowerCoral', 1239, [-0.01, 0.02]);
    pottedPlant(prev, -2.86, -3.38, 1241, { potH: 0.3, leafR: 0.22, flowers: 4 });
    pottedPlant(prev, 2.52, -3.3, 1261, { potH: 0.28, leafR: 0.2, flowers: 3 });
    shrub(prev, -3.68, 0.95, 0.6, 1271);
    shrub(prev, 3.86, 1.34, 0.58, 1291);
    shrub(prev, 3.0, 2.86, 0.46, 1301);
    shrub(prev, -2.95, 2.92, 0.5, 1311);
    tree(prev, -5.85, 4.6, 1.5, 1331, { trunkH: 2.15 });
    tree(prev, 5.95, 5.6, 1.56, 1351, { trunkH: 2.25 });
    tree(prev, -2.7, 8.1, 1.24, 1371, { trunkH: 2.05 });
    tree(prev, 2.6, 8.9, 1.3, 1391, { trunkH: 2.1 });
    picketFence(prev, -9.2, 9.2, 2.72, { height: 0.84 });
    prev.build('PreviewSet');
    return ba.render.frame({ path: `${PREV}/${ASSET.preview}`, view: ASSET.previewCamera, attach: 'none' });
  }

  if (KIND === 'meeting-house') {
    const prev = new MeshBuilder();
    flagPath(prev, [
      [0, -2.88, 1.04, 0.66, 0.04, 'Prev_StoneA'],
      [0.16, -3.5, 1.0, 0.62, -0.06, 'Prev_StoneB'],
      [-0.06, -4.12, 1.02, 0.62, 0.06, 'Prev_StoneA'],
      [0.14, -4.76, 1.0, 0.62, -0.04, 'Prev_StoneC'],
      [-0.08, -5.4, 1.04, 0.64, 0.05, 'Prev_StoneA'],
      [0.12, -6.06, 1.06, 0.64, -0.03, 'Prev_StoneB'],
    ]);
    // a pair of oak barrels by the right front corner
    barrel(prev, 3.36, -1.86, { h: 0.74, r: 0.27 });
    barrel(prev, 3.0, -2.3, { h: 0.6, r: 0.22 });
    tufts(prev, [
      [-1.85, -2.42, 0.72], [-1.35, -2.62, 0.66], [1.4, -2.62, 0.7], [2.0, -2.44, 0.68],
      [2.72, -2.4, 0.7], [-2.65, -2.28, 0.68], [3.2, 0.3, 0.85], [-3.1, 0.4, 0.85],
      [3.55, -2.8, 0.9], [-3.55, -2.75, 0.9], [1.8, -3.4, 0.82], [-1.8, -3.45, 0.82],
      [2.7, 1.5, 0.95], [-2.65, 1.6, 0.95], [0.8, 3.45, 1.0], [-1.25, 3.65, 1.0],
      [1.5, 4.65, 1.0], [-3.65, 4.25, 1.05], [-2.1, -3.9, 0.8], [2.3, -4.0, 0.82],
    ], 2401);
    flower(prev, -1.95, -2.56, 0.3, 'Prev_FlowerCoral', 2431, [0.02, 0.01]);
    flower(prev, -1.5, -2.74, 0.26, 'Prev_FlowerCream', 2432, [-0.02, 0.02]);
    flower(prev, 1.5, -2.76, 0.28, 'Prev_FlowerYellow', 2433, [0.02, 0.01]);
    flower(prev, 2.05, -2.6, 0.3, 'Prev_FlowerPink', 2434, [-0.01, 0.02]);
    flower(prev, 2.8, -2.6, 0.26, 'Prev_FlowerCoral', 2435, [0.02, 0.01]);
    flower(prev, -2.75, -2.36, 0.28, 'Prev_FlowerCream', 2436, [-0.02, 0.02]);
    flower(prev, 2.35, -3.6, 0.28, 'Prev_FlowerYellow', 2437, [0.02, 0.02]);
    flower(prev, -1.7, -3.98, 0.3, 'Prev_FlowerCoral', 2438, [0.01, 0.02]);
    flower(prev, 0.34, -3.04, 0.24, 'Prev_FlowerLavender', 2439, [0.02, 0.02]);
    pottedPlant(prev, -2.82, -2.78, 2461, { potH: 0.3, leafR: 0.22, flowers: 4 });
    pottedPlant(prev, 2.62, -3.1, 2471, { potH: 0.28, leafR: 0.2, flowers: 3 });
    shrub(prev, -3.72, 1.05, 0.6, 2481);
    shrub(prev, 3.9, 1.4, 0.58, 2491);
    shrub(prev, 3.0, 2.92, 0.46, 2501);
    shrub(prev, -2.95, 2.96, 0.5, 2511);
    tree(prev, -5.9, 4.7, 1.5, 2531, { trunkH: 2.15 });
    tree(prev, 6.0, 5.7, 1.56, 2551, { trunkH: 2.25 });
    tree(prev, -2.75, 8.2, 1.24, 2571, { trunkH: 2.05 });
    tree(prev, 2.7, 8.9, 1.3, 2591, { trunkH: 2.1 });
    picketFence(prev, -9.2, 9.3, 2.72, { height: 0.84 });
    prev.build('PreviewSet');
    return ba.render.frame({ path: `${PREV}/${ASSET.preview}`, view: ASSET.previewCamera, attach: 'none' });
  }

  throw new Error('No preview builder for ' + KIND);
}

// ------------------------------------------------------------------ build ---
defineMaterials();
const b = new MeshBuilder();
if (KIND === 'farmhouse') buildFarmhouse(b);
else if (KIND === 'barn') buildBarn(b);
else if (KIND === 'chicken-coop') buildChickenCoop(b);
else if (KIND === 'shipping-bin') buildShippingBin(b);
else if (KIND === 'windmill') buildWindmill(b);
else if (KIND === 'village-store') buildVillageStore(b);
else if (KIND === 'meeting-house') buildMeetingHouse(b);
else throw new Error('No builder for ' + KIND);

const assetObject = b.build(ASSET.object);

// Export ONLY the asset object; preview materials and stage dressing are
// created later and are never part of the GLB.
const exported = await ba.export.glb({ path: `${OUT}/${ASSET.file}`, objects: [ASSET.object] });

const shot = await renderPreview();

return {
  asset: KIND,
  object: assetObject.name,
  ...(STYLE === 'alderwick' ? { style: STYLE } : {}),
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
