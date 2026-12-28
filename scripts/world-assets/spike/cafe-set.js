// cafe-set.glb — a small cozy café set for the Harvest Moon-style world.
//
// Run (see README.md for installation):
//   ba --session creaton-spike-cafe session.reset --width 1024 --height 768 --samples 32
//   ba --session creaton-spike-cafe script scripts/world-assets/spike/cafe-set.js \
//      --root . --params '{"outDir":"<abs>/gameweb/public/world-assets/spike","previewDir":"<abs>/.../previews"}'
//
// One mesh object "CafeSet" (~7 m wide, ~4.5 m tall, origin at ground level,
// centred roughly on the patio). It contains:
//   - a cream plaster café kiosk with terracotta gable roof, timber frame,
//     brick chimney, teal door with porthole, glowing serving window + side window
//   - a striped scalloped awning and a hanging round "coffee cup" sign
//   - a wooden counter shelf with espresso machine, stacked cups, a cake stand
//     of pastries and a herb pot
//   - two pedestal tables with four bistro chairs, cups and a pastry plate
//   - an A-frame chalkboard menu
//   - two terracotta planters with shrubs and a flower box on the side window
//
// Preview-only set dressing: grass, stone patio, background shrubs, sky and suns.
import { MeshBuilder, material, rng } from './lib/geo.js';
import { sky, sun, ground, colorManagement, renderSettings } from './lib/stage.js';

const OUT = params.outDir;
const PREV = params.previewDir;

// ------------------------------------------------------------- materials ----
const M = (name, hex, opts) => material(name, hex, opts);
M('CafePlaster', '#F2E2C4', { roughness: 0.92 });
M('CafePlasterShade', '#E6D1AC', { roughness: 0.93 });
M('CafeTimber', '#5A3D2A', { roughness: 0.86 });
M('CafeTimberLight', '#7B573A', { roughness: 0.86 });
M('CafeRoof', '#C25B36', { roughness: 0.82 });
M('CafeRoofDark', '#9E4428', { roughness: 0.84 });
M('CafeChimney', '#A65E45', { roughness: 0.92 });
M('CafeChimneyDark', '#8A4B36', { roughness: 0.92 });
M('CafeDoor', '#4F7770', { roughness: 0.7 });
M('CafeDoorDark', '#3C5D57', { roughness: 0.75 });
M('CafeWindowGlow', '#F6C26B', { roughness: 0.5, emission: '#FFC46A', emissionStrength: 0.55 });
M('CafeAwningCream', '#F4E4C6', { roughness: 0.92 });
M('CafeAwningTerracotta', '#C25B36', { roughness: 0.92 });
M('CafeSignCream', '#F6E9CE', { roughness: 0.82 });
M('CafeSignInk', '#B5502F', { roughness: 0.8 });
M('CafeIron', '#3F3C37', { roughness: 0.5, metallic: 0.45 });
M('CafeBrass', '#D2A24C', { roughness: 0.35, metallic: 0.65 });
M('CafeWoodTop', '#C08A55', { roughness: 0.68 });
M('CafeDoily', '#F1E5CE', { roughness: 0.95 });
M('CafeSeatWood', '#B27A48', { roughness: 0.74 });
M('CafeChairWood', '#8A5F3C', { roughness: 0.82 });
M('CafeWoodDark', '#6A472E', { roughness: 0.86 });
M('CafeCushion', '#E9D7B2', { roughness: 0.95 });
M('CafeStone', '#B7A88F', { roughness: 0.93 });
M('CafeStoneDark', '#9C8D76', { roughness: 0.93 });
M('CafeStoneLight', '#C6B79E', { roughness: 0.92 });
M('CafeLeaf', '#5C8B42', { roughness: 0.82 });
M('CafeLeafLight', '#7FA84E', { roughness: 0.8 });
M('CafeLeafDeep', '#47703A', { roughness: 0.84 });
M('CafeStem', '#6F8F45', { roughness: 0.85 });
M('CafeFlowerCoral', '#E07852', { roughness: 0.75 });
M('CafeFlowerYellow', '#EFBB45', { roughness: 0.75 });
M('CafeFlowerCream', '#F6EBD2', { roughness: 0.78 });
M('CafeFlowerPink', '#D57A92', { roughness: 0.75 });
M('CafeTerracotta', '#C06A45', { roughness: 0.88 });
M('CafeTerracottaDark', '#A25538', { roughness: 0.88 });
M('CafePotSoil', '#4E3624', { roughness: 0.97 });
M('CafeCup', '#F5ECDA', { roughness: 0.45, specular: 0.4 });
M('CafePlate', '#EFE6D2', { roughness: 0.5, specular: 0.35 });
M('CafeCoffee', '#4A2E20', { roughness: 0.3, specular: 0.5 });
M('CafePastry', '#D9A05B', { roughness: 0.78 });
M('CafePastryDark', '#B87B3E', { roughness: 0.8 });
M('CafeIcing', '#F2C6C0', { roughness: 0.65 });
M('CafeChalkboard', '#2F3B33', { roughness: 0.92 });
M('CafeChalk', '#E9E2CF', { roughness: 0.95 });
M('CafeMenuWood', '#8A5F3C', { roughness: 0.85 });
M('CafeMenuWoodDark', '#6A472E', { roughness: 0.86 });

const b = new MeshBuilder();
const B = {
  xL: -2.72,
  xR: 1.12,
  yF: -0.18,
  yB: 2.2,
  yM: 1.01,
  zPlinth: 0.18,
  zWallTop: 2.75,
  zRidge: 3.75,
};
const cxB = (B.xL + B.xR) / 2;
const cyB = (B.yF + B.yB) / 2;
const wB = B.xR - B.xL;
const dB = B.yB - B.yF;

// ------------------------------------------------------ structural helpers --
// Solid attic prism between the two gable ends (ridge runs along X).
function gablePrism(xL, xR, yF, yB, yM, z0, zRidge, mat) {
  const verts = [
    [xL, yF, z0], [xL, yB, z0], [xL, yM, zRidge],
    [xR, yF, z0], [xR, yB, z0], [xR, yM, zRidge],
  ];
  const faces = [
    [0, 2, 1],
    [3, 4, 5],
    [0, 1, 4, 3],
    [0, 3, 5, 2],
    [1, 2, 5, 4],
  ];
  b._push(verts, faces, mat);
}

// Roof/awning slab: top surface runs from a high "ridge" edge to a low "eave"
// edge, both parallel to X; the slab hangs `thickness` below that surface.
function slabX({ x0, x1, yRidge, zRidge, yEave, zEave, thickness, mat }) {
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
  b._push(verts, faces, mat);
}

// ------------------------------------------------------------- building -----
// Stone plinth + plaster walls.
b.baseBox({ cx: cxB, cy: cyB, zb: 0, sx: wB + 0.32, sy: dB + 0.3, sz: B.zPlinth, mat: 'CafeStone' });
b.baseBox({ cx: cxB, cy: cyB, zb: B.zPlinth, sx: wB, sy: dB, sz: B.zWallTop - B.zPlinth, mat: 'CafePlaster' });

// Gable attic + roof slabs with generous overhangs.
gablePrism(B.xL, B.xR, B.yF, B.yB, B.yM, B.zWallTop, B.zRidge, 'CafePlaster');
slabX({ x0: B.xL - 0.3, x1: B.xR + 0.3, yRidge: B.yM, zRidge: 3.84, yEave: B.yF - 0.42, zEave: 2.6, thickness: 0.12, mat: 'CafeRoof' });
slabX({ x0: B.xL - 0.3, x1: B.xR + 0.3, yRidge: B.yM, zRidge: 3.84, yEave: B.yB + 0.42, zEave: 2.6, thickness: 0.12, mat: 'CafeRoof' });
b.box({ center: [cxB, B.yM, 3.885], size: [wB + 0.66, 0.22, 0.09], mat: 'CafeRoofDark' });

// Brick chimney with cap and collar.
b.baseBox({ cx: -1.95, cy: 1.42, zb: 3.32, sx: 0.42, sy: 0.42, sz: 0.84, mat: 'CafeChimney' });
b.box({ center: [-1.95, 1.42, 4.2], size: [0.58, 0.58, 0.1], mat: 'CafeChimneyDark' });
b.baseBox({ cx: -1.95, cy: 1.42, zb: 4.24, sx: 0.32, sy: 0.32, sz: 0.13, mat: 'CafeChimney' });
b.box({ center: [-1.95, 1.42, 4.375], size: [0.4, 0.4, 0.035], mat: 'CafeChimneyDark' });

// Timber frame: corner posts, front top/base beams, right-side beams.
for (const [px, py] of [[B.xL + 0.06, B.yF + 0.06], [B.xR - 0.06, B.yF + 0.06], [B.xL + 0.06, B.yB - 0.06], [B.xR - 0.06, B.yB - 0.06]]) {
  b.baseBox({ cx: px, cy: py, zb: B.zPlinth, sx: 0.18, sy: 0.18, sz: B.zWallTop - B.zPlinth, mat: 'CafeTimber' });
}
b.baseBox({ cx: cxB, cy: B.yF - 0.02, zb: 2.55, sx: wB, sy: 0.1, sz: 0.17, mat: 'CafeTimber' });
b.baseBox({ cx: cxB, cy: B.yF - 0.02, zb: B.zPlinth, sx: wB, sy: 0.1, sz: 0.12, mat: 'CafeTimber' });
b.baseBox({ cx: B.xR + 0.02, cy: cyB, zb: 2.55, sx: 0.1, sy: dB, sz: 0.17, mat: 'CafeTimber' });
b.baseBox({ cx: B.xR + 0.02, cy: cyB, zb: 1.28, sx: 0.08, sy: dB, sz: 0.1, mat: 'CafeTimber' });
b.baseBox({ cx: B.xL - 0.02, cy: cyB, zb: 2.55, sx: 0.1, sy: dB, sz: 0.17, mat: 'CafeTimber' });

// ---------------------------------------------------------- front door ------
const doorX = 0.64;
const doorFaceY = B.yF - 0.065;
b.baseBox({ cx: doorX, cy: B.yF - 0.035, zb: B.zPlinth, sx: 0.72, sy: 0.06, sz: 2.0, mat: 'CafeDoor' });
b.baseBox({ cx: 0.24, cy: B.yF - 0.03, zb: B.zPlinth, sx: 0.09, sy: 0.115, sz: 2.14, mat: 'CafeTimber' });
b.baseBox({ cx: 1.04, cy: B.yF - 0.03, zb: B.zPlinth, sx: 0.09, sy: 0.115, sz: 2.14, mat: 'CafeTimber' });
b.baseBox({ cx: doorX, cy: B.yF - 0.03, zb: 2.2, sx: 0.98, sy: 0.115, sz: 0.1, mat: 'CafeTimber' });
// vertical plank grooves
for (const gx of [0.52, 0.76]) {
  b.baseBox({ cx: gx, cy: doorFaceY, zb: 0.26, sx: 0.024, sy: 0.018, sz: 1.84, mat: 'CafeDoorDark' });
}
// porthole window: timber rim, glowing glass, cross muntins
b.discY({ center: [doorX, doorFaceY + 0.002, 1.62], radius: 0.175, thickness: 0.04, mat: 'CafeTimber', sides: 18 });
b.discY({ center: [doorX, doorFaceY - 0.018, 1.62], radius: 0.135, thickness: 0.02, mat: 'CafeWindowGlow', sides: 18 });
b.box({ center: [doorX, doorFaceY - 0.036, 1.62], size: [0.29, 0.022, 0.026], mat: 'CafeTimber' });
b.box({ center: [doorX, doorFaceY - 0.036, 1.62], size: [0.026, 0.022, 0.29], mat: 'CafeTimber' });
// brass knob + plate
b.discY({ center: [0.955, doorFaceY - 0.008, 1.05], radius: 0.052, thickness: 0.024, mat: 'CafeBrass', sides: 12 });
b.ico({ center: [0.955, doorFaceY - 0.05, 1.05], radius: 0.036, mat: 'CafeBrass', subdiv: 1, jitter: 0 });
// stone step in front of the door
b.baseBox({ cx: doorX, cy: B.yF - 0.36, zb: 0, sx: 1.2, sy: 0.56, sz: 0.095, mat: 'CafeStoneDark' });
b.baseBox({ cx: doorX, cy: B.yF - 0.62, zb: 0, sx: 0.95, sy: 0.32, sz: 0.05, mat: 'CafeStone' });

// ------------------------------------------------------- serving window -----
const winX0 = -2.32;
const winX1 = -0.3;
const winCX = (winX0 + winX1) / 2;
b.box({ center: [winCX, B.yF - 0.02, 1.64], size: [winX1 - winX0, 0.04, 1.04], mat: 'CafeWindowGlow' });
// frame
b.baseBox({ cx: winX0 - 0.05, cy: B.yF - 0.035, zb: 1.07, sx: 0.1, sy: 0.1, sz: 1.2, mat: 'CafeTimber' });
b.baseBox({ cx: winX1 + 0.05, cy: B.yF - 0.035, zb: 1.07, sx: 0.1, sy: 0.1, sz: 1.2, mat: 'CafeTimber' });
b.baseBox({ cx: winCX, cy: B.yF - 0.035, zb: 1.07, sx: winX1 - winX0 + 0.2, sy: 0.1, sz: 0.09, mat: 'CafeTimber' });
b.baseBox({ cx: winCX, cy: B.yF - 0.035, zb: 2.18, sx: winX1 - winX0 + 0.2, sy: 0.1, sz: 0.09, mat: 'CafeTimber' });
for (const mx of [-1.64, -0.98]) {
  b.box({ center: [mx, B.yF - 0.05, 1.64], size: [0.05, 0.07, 1.04], mat: 'CafeTimberLight' });
}
b.box({ center: [winCX, B.yF - 0.05, 1.88], size: [winX1 - winX0, 0.07, 0.045], mat: 'CafeTimberLight' });
// wooden counter shelf under the window, with two corbels
b.baseBox({ cx: winCX, cy: B.yF - 0.3, zb: 1.04, sx: 2.36, sy: 0.62, sz: 0.085, mat: 'CafeWoodTop' });
b.baseBox({ cx: winCX, cy: B.yF - 0.3, zb: 1.11, sx: 2.4, sy: 0.04, sz: 0.035, mat: 'CafeWoodDark' });
for (const bx of [-2.33, -0.29]) {
  b.baseBox({ cx: bx, cy: B.yF - 0.22, zb: 0.88, sx: 0.08, sy: 0.3, sz: 0.16, mat: 'CafeTimber' });
}
const shelfZ = 1.125;

// ------------------------------------------------------- side window --------
const sxWinY = 0.95;
b.box({ center: [B.xR + 0.02, sxWinY, 1.9], size: [0.04, 0.9, 0.78], mat: 'CafeWindowGlow' });
for (const fz of [1.47, 2.33]) {
  b.box({ center: [B.xR + 0.045, sxWinY, fz], size: [0.1, 1.08, 0.09], mat: 'CafeTimber' });
}
for (const fy of [0.45, 1.45]) {
  b.box({ center: [B.xR + 0.045, fy, 1.9], size: [0.1, 0.09, 0.78], mat: 'CafeTimber' });
}
b.box({ center: [B.xR + 0.055, sxWinY, 1.9], size: [0.07, 0.045, 0.78], mat: 'CafeTimberLight' });
b.box({ center: [B.xR + 0.055, sxWinY, 1.9], size: [0.07, 0.9, 0.045], mat: 'CafeTimberLight' });

// flower box under the side window
b.baseBox({ cx: B.xR + 0.14, cy: sxWinY, zb: 1.06, sx: 0.24, sy: 1.0, sz: 0.2, mat: 'CafeTimberLight' });
b.baseBox({ cx: B.xR + 0.14, cy: sxWinY, zb: 1.26, sx: 0.28, sy: 1.04, sz: 0.045, mat: 'CafeWoodDark' });

// ------------------------------------------------------------- awning --------
const awX0 = -2.46;
const awX1 = -0.06;
const awN = 8;
const awW = (awX1 - awX0) / awN;
const AW = { yWall: B.yF - 0.015, zWall: 2.47, yFront: -1.2, zFront: 2.045, thick: 0.03 };
for (let i = 0; i < awN; i++) {
  const x0 = awX0 + i * awW;
  const x1 = x0 + awW;
  const xm = (x0 + x1) / 2;
  const isTerracotta = i % 2 === 0;
  const mat = isTerracotta ? 'CafeAwningTerracotta' : 'CafeAwningCream';
  slabX({ x0, x1, yRidge: AW.yWall, zRidge: AW.zWall, yEave: AW.yFront, zEave: AW.zFront, thickness: AW.thick, mat });
  // Scalloped valance hanging from the front edge.
  b.prismY({
    x: xm,
    y: AW.yFront - 0.012,
    z: 1.995,
    thickness: 0.026,
    mat,
    points: [
      [-awW / 2, -0.085],
      [0, -0.17],
      [awW / 2, -0.085],
      [awW / 2, 0.085],
      [-awW / 2, 0.085],
    ],
  });
}
// Slim timber support arms following the awning's slope, tucked under it.
for (const ax of [awX0 + 0.07, awX1 - 0.07]) {
  b.tube({ a: [ax, B.yF - 0.03, 2.435], b: [ax, AW.yFront + 0.04, 2.0], rA: 0.026, rB: 0.02, sides: 6, mat: 'CafeTimber' });
}

// -------------------------------------------------------- hanging sign ------
const signX = 1.58;
const bracketY = B.yF - 0.13;
b.box({ center: [1.56, bracketY, 2.675], size: [0.95, 0.07, 0.08], mat: 'CafeTimber' });
b.prismY({ x: 1.14, y: bracketY, z: 2.665, points: [[0, 0], [0, -0.26], [0.36, 0]], thickness: 0.065, mat: 'CafeTimber' });
// chains
for (const chx of [1.46, 1.7]) {
  b.box({ center: [chx, bracketY, 2.62], size: [0.022, 0.022, 0.07], mat: 'CafeIron' });
}
// round sign: timber rim, cream face, terracotta cup-and-steam icon
const signZ = 2.2;
b.discY({ center: [signX, bracketY + 0.015, signZ], radius: 0.4, thickness: 0.05, mat: 'CafeTimber', sides: 20, phase: 0.1 });
b.discY({ center: [signX, bracketY - 0.02, signZ], radius: 0.345, thickness: 0.024, mat: 'CafeSignCream', sides: 20, phase: 0.1 });
const yIcon = bracketY - 0.043;
b.prismY({ x: signX, y: yIcon, z: signZ - 0.015, thickness: 0.02, mat: 'CafeSignInk', points: [[-0.075, -0.07], [0.075, -0.07], [0.112, 0.075], [-0.112, 0.075]] });
b.box({ center: [signX, yIcon, signZ - 0.1], size: [0.35, 0.022, 0.038], mat: 'CafeSignInk' });
// handle
b.box({ center: [signX + 0.135, yIcon, signZ + 0.06], size: [0.09, 0.02, 0.032], mat: 'CafeSignInk' });
b.box({ center: [signX + 0.135, yIcon, signZ - 0.05], size: [0.09, 0.02, 0.032], mat: 'CafeSignInk' });
b.box({ center: [signX + 0.18, yIcon, signZ + 0.005], size: [0.032, 0.02, 0.142], mat: 'CafeSignInk' });
// steam
b.box({ center: [signX - 0.035, yIcon, signZ + 0.15], size: [0.026, 0.02, 0.085], mat: 'CafeSignInk' });
b.box({ center: [signX + 0.045, yIcon, signZ + 0.175], size: [0.026, 0.02, 0.1], mat: 'CafeSignInk' });
b.box({ center: [signX - 0.01, yIcon, signZ + 0.21], size: [0.026, 0.02, 0.04], mat: 'CafeSignInk' });

// ------------------------------------------------------ small prop helpers --
function addCup(x, y, z0, withCoffee = true) {
  // saucer
  b.lathe({ cx: x, cy: y, z0, sides: 14, mats: 'CafePlate', profile: [[0, 0], [0.075, 0], [0.083, 0.011], [0, 0.011]] });
  const zc = z0 + 0.011;
  // solid cup: foot -> belly -> slightly flared rim, capped top
  b.lathe({ cx: x, cy: y, z0: zc, sides: 12, mats: 'CafeCup', profile: [[0, 0], [0.03, 0], [0.04, 0.012], [0.05, 0.075], [0, 0.075]] });
  if (withCoffee) {
    b.lathe({ cx: x, cy: y, z0: zc + 0.0754, sides: 12, mats: 'CafeCoffee', profile: [[0, 0], [0.041, 0], [0.041, 0.002], [0, 0.002]] });
  }
  // handle on the +X side
  b.box({ center: [x + 0.066, y, zc + 0.043], size: [0.02, 0.024, 0.056], mat: 'CafeCup' });
  b.box({ center: [x + 0.048, y, zc + 0.068], size: [0.042, 0.024, 0.018], mat: 'CafeCup' });
  b.box({ center: [x + 0.048, y, zc + 0.018], size: [0.042, 0.024, 0.018], mat: 'CafeCup' });
  return zc + 0.075;
}

function addPastry(x, y, z0, r, mat, icing, seed) {
  b.ico({ center: [x, y, z0 + r * 0.55], radius: r, mat, scale: [1.25, 1.0, 0.68], subdiv: 1, jitter: 0.12, seed });
  if (icing) {
    b.ico({ center: [x + r * 0.1, y - r * 0.08, z0 + r * 0.95], radius: r * 0.55, mat: icing, scale: [1.1, 1.0, 0.42], subdiv: 0, jitter: 0.15, seed: seed + 50 });
  }
}

function addPlateOfPastries(x, y, z0, seed) {
  b.lathe({ cx: x, cy: y, z0, sides: 18, mats: 'CafePlate', profile: [[0, 0], [0.125, 0], [0.155, 0.015], [0.15, 0.024], [0.12, 0.016], [0, 0.013]] });
  const zt = z0 + 0.021;
  addPastry(x - 0.045, y + 0.02, zt, 0.06, 'CafePastry', 'CafeIcing', seed);
  addPastry(x + 0.06, y + 0.03, zt, 0.055, 'CafePastryDark', null, seed + 1);
  addPastry(x + 0.01, y - 0.065, zt, 0.052, 'CafePastry', 'CafeIcing', seed + 2);
  addPastry(x + 0.035, y - 0.01, zt + 0.065, 0.042, 'CafePastryDark', null, seed + 3);
}

// ------------------------------------------------------- counter props ------
// espresso machine
b.baseBox({ cx: -2.12, cy: -0.5, zb: shelfZ, sx: 0.36, sy: 0.34, sz: 0.035, mat: 'CafeIron' });
b.baseBox({ cx: -2.14, cy: -0.49, zb: shelfZ + 0.035, sx: 0.3, sy: 0.3, sz: 0.34, mat: 'CafeIron' });
b.baseBox({ cx: -2.14, cy: -0.49, zb: shelfZ + 0.375, sx: 0.33, sy: 0.32, sz: 0.06, mat: 'CafeIron' });
b.baseBox({ cx: -2.21, cy: -0.665, zb: shelfZ + 0.1, sx: 0.16, sy: 0.03, sz: 0.11, mat: 'CafeBrass' });
b.lathe({ cx: -2.02, cy: -0.665, z0: shelfZ + 0.25, sides: 8, mats: 'CafeBrass', profile: [[0, 0], [0.052, 0], [0.052, 0.035], [0.038, 0.05], [0, 0.05]] });
b.tube({ a: [-1.99, -0.65, shelfZ + 0.3], b: [-1.94, -0.72, shelfZ + 0.06], rA: 0.012, rB: 0.008, sides: 5, mat: 'CafeBrass' });
b.box({ center: [-2.2, -0.675, shelfZ + 0.36], size: [0.2, 0.035, 0.028], mat: 'CafeTimberLight' });
// stack of cups
addCup(-1.68, -0.52, shelfZ, false);
addCup(-1.68, -0.52, shelfZ + 0.086, false);
addCup(-1.68, -0.52, shelfZ + 0.172, true);
// cake stand with pastries
b.lathe({ cx: -1.02, cy: -0.52, z0: shelfZ, sides: 16, mats: 'CafePlate', profile: [[0, 0], [0.125, 0], [0.135, 0.022], [0, 0.022]] });
b.lathe({ cx: -1.02, cy: -0.52, z0: shelfZ + 0.022, sides: 10, mats: 'CafePlate', profile: [[0, 0], [0.024, 0], [0.024, 0.085], [0, 0.085]] });
b.lathe({ cx: -1.02, cy: -0.52, z0: shelfZ + 0.107, sides: 18, mats: 'CafePlate', profile: [[0, 0], [0.18, 0], [0.195, 0.018], [0.185, 0.028], [0, 0.026]] });
const standTop = shelfZ + 0.133;
addPastry(-1.09, -0.48, standTop, 0.058, 'CafePastry', 'CafeIcing', 701);
addPastry(-0.96, -0.5, standTop, 0.062, 'CafePastryDark', null, 702);
addPastry(-1.03, -0.58, standTop, 0.055, 'CafePastry', null, 703);
addPastry(-0.99, -0.44, standTop + 0.065, 0.045, 'CafePastryDark', 'CafeIcing', 704);
// small potted herb at the right end of the counter
b.lathe({ cx: -0.42, cy: -0.5, z0: shelfZ, sides: 10, mats: 'CafeTerracotta', profile: [[0, 0], [0.062, 0], [0.075, 0.015], [0.09, 0.11], [0.082, 0.12], [0, 0.12]] });
b.lathe({ cx: -0.42, cy: -0.5, z0: shelfZ + 0.112, sides: 10, mats: 'CafePotSoil', profile: [[0, 0], [0.08, 0], [0.08, 0.008], [0, 0.008]] });
for (let i = 0; i < 4; i++) {
  b.ico({ center: [-0.42 + Math.cos(i * 1.7) * 0.05, -0.5 + Math.sin(i * 1.7) * 0.045, shelfZ + 0.19 + i * 0.025], radius: 0.06 + (i % 2) * 0.015, mat: i % 2 ? 'CafeLeaf' : 'CafeLeafLight', subdiv: 0, jitter: 0.18, seed: 730 + i });
}

// ---------------------------------------------------------------- tables ----
function addTable(cx, cy) {
  b.lathe({ cx, cy, z0: 0, sides: 14, mats: 'CafeIron', phase: 0.1, profile: [[0, 0], [0.26, 0], [0.27, 0.028], [0.11, 0.065], [0.05, 0.1], [0.05, 0.62], [0.075, 0.66], [0.14, 0.7], [0, 0.7]] });
  b.lathe({ cx, cy, z0: 0.7, sides: 18, mats: 'CafeWoodTop', phase: 0.17, profile: [[0, 0], [0.44, 0], [0.465, 0.016], [0.455, 0.05], [0, 0.05]] });
  b.lathe({ cx, cy, z0: 0.7508, sides: 16, mats: 'CafeDoily', phase: 0.1, profile: [[0, 0], [0.24, 0], [0.243, 0.006], [0, 0.006]] });
}
const tableTopZ = 0.757;

function addChair(cx, cy, yaw) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const P = (lx, ly) => [cx + lx * c - ly * s, cy + lx * s + ly * c];
  // seat pad + cushion
  let p = P(0, 0);
  b.baseBox({ cx: p[0], cy: p[1], zb: 0.42, sx: 0.44, sy: 0.44, sz: 0.055, mat: 'CafeSeatWood', yaw });
  b.baseBox({ cx: p[0], cy: p[1], zb: 0.475, sx: 0.38, sy: 0.38, sz: 0.05, mat: 'CafeCushion', yaw, topX: 0.94, topY: 0.94 });
  // legs: front two stop under the seat, rear two rise into the backrest
  for (const lx of [-0.17, 0.17]) {
    p = P(lx, -0.17);
    b.baseBox({ cx: p[0], cy: p[1], zb: 0, sx: 0.045, sy: 0.045, sz: 0.42, mat: 'CafeChairWood', yaw });
    p = P(lx, 0.17);
    b.baseBox({ cx: p[0], cy: p[1], zb: 0, sx: 0.05, sy: 0.05, sz: 0.98, mat: 'CafeChairWood', yaw });
    // side stretchers
    p = P(lx, 0);
    b.baseBox({ cx: p[0], cy: p[1], zb: 0.16, sx: 0.035, sy: 0.36, sz: 0.035, mat: 'CafeChairWood', yaw });
  }
  // cross stretchers
  for (const ly of [-0.17, 0.17]) {
    p = P(0, ly);
    b.baseBox({ cx: p[0], cy: p[1], zb: 0.16, sx: 0.36, sy: 0.035, sz: 0.035, mat: 'CafeChairWood', yaw });
  }
  // backrest rails
  p = P(0, 0.195);
  b.baseBox({ cx: p[0], cy: p[1], zb: 0.86, sx: 0.44, sy: 0.05, sz: 0.13, mat: 'CafeChairWood', yaw });
  b.baseBox({ cx: p[0], cy: p[1], zb: 0.65, sx: 0.4, sy: 0.04, sz: 0.075, mat: 'CafeChairWood', yaw });
}

// Table A (left) with two chairs facing each other, two cups and pastries.
addTable(-2.5, -1.9);
addChair(-3.22, -1.9, Math.PI / 2);
addChair(-1.78, -1.9, -Math.PI / 2);
addCup(-2.66, -1.97, tableTopZ, true);
addCup(-2.3, -1.9, tableTopZ, true);
addPlateOfPastries(-2.5, -1.77, tableTopZ, 801);

// Table B (right) with two chairs, a cup and a small flower vase.
addTable(2.05, -1.62);
addChair(1.33, -1.62, Math.PI / 2);
addChair(2.77, -1.62, -Math.PI / 2);
addCup(2.21, -1.55, tableTopZ, true);
b.lathe({ cx: 1.97, cy: -1.69, z0: tableTopZ, sides: 12, mats: 'CafeTerracotta', profile: [[0, 0], [0.038, 0], [0.052, 0.02], [0.066, 0.075], [0.04, 0.13], [0.046, 0.17], [0.036, 0.175], [0, 0.172]] });
for (let i = 0; i < 3; i++) {
  const a = i * 2.1 + 0.4;
  const top = [1.97 + Math.cos(a) * 0.055, -1.69 + Math.sin(a) * 0.05, tableTopZ + 0.31 + i * 0.03];
  b.tube({ a: [1.97 + Math.cos(a) * 0.012, -1.69 + Math.sin(a) * 0.012, tableTopZ + 0.15], b: top, rA: 0.008, rB: 0.006, sides: 4, mat: 'CafeStem' });
  b.ico({ center: top, radius: 0.042, mat: ['CafeFlowerCoral', 'CafeFlowerYellow', 'CafeFlowerCream'][i], subdiv: 0, jitter: 0.16, seed: 860 + i });
}

// --------------------------------------------------- A-frame menu board -----
(function addAFrame() {
  const sx = 3.42;
  const sy = -0.78;
  const yaw = -0.32;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const P = (lx, ly) => [sx + lx * c - ly * s, sy + lx * s + ly * c];
  const k = 0.22 / 0.92; // slope of the front board (dy per dz)
  const frontY0 = -0.12; // local y of the front board's bottom edge
  const zbBoard = 0.02;
  function placed({ lx = 0, ly = 0, zb, sx: w, sy: d, sz: h, topShift = [0, 0], mat }) {
    const p = P(lx, ly);
    b.baseBox({ cx: p[0], cy: p[1], zb, sx: w, sy: d, sz: h, mat, yaw, topShift });
  }
  // On a board face helper: detail slats that follow the front board's slant.
  function frontSlat({ lx = 0, zb, sz, sx: w, sy: d, mat, proud = 0.03 }) {
    const midZ = zb + sz / 2;
    const ly = frontY0 + k * (midZ - zbBoard) - proud;
    placed({ lx, ly, zb, sx: w, sy: d, sz, topShift: [0, k * sz], mat });
  }
  // Front board (wood) and rear board (wood), leaning together.
  placed({ ly: -0.12, zb: zbBoard, sx: 0.64, sy: 0.05, sz: 0.92, topShift: [0, 0.22], mat: 'CafeMenuWood' });
  placed({ ly: 0.14, zb: zbBoard, sx: 0.64, sy: 0.05, sz: 0.92, topShift: [0, -0.22], mat: 'CafeMenuWoodDark' });
  // hinge bar
  placed({ ly: 0.01, zb: 0.925, sx: 0.68, sy: 0.11, sz: 0.05, mat: 'CafeMenuWoodDark' });
  // chalkboard panel, proud of the front board face by ~1.5 cm
  frontSlat({ zb: 0.17, sz: 0.62, sx: 0.52, sy: 0.02, mat: 'CafeChalkboard', proud: 0.036 });
  // three chalk "menu" lines
  frontSlat({ zb: 0.56, sz: 0.04, sx: 0.36, sy: 0.012, mat: 'CafeChalk', proud: 0.053 });
  frontSlat({ zb: 0.47, sz: 0.04, sx: 0.28, sy: 0.012, mat: 'CafeChalk', proud: 0.053 });
  frontSlat({ zb: 0.38, sz: 0.04, sx: 0.32, sy: 0.012, mat: 'CafeChalk', proud: 0.053 });
  frontSlat({ zb: 0.29, sz: 0.04, sx: 0.2, sy: 0.012, mat: 'CafeChalk', proud: 0.053 });
  // timber frame: stiles + top/bottom rails
  for (const lx of [-0.275, 0.275]) {
    frontSlat({ lx, zb: 0.13, sz: 0.74, sx: 0.045, sy: 0.04, mat: 'CafeMenuWoodDark', proud: 0.044 });
  }
  frontSlat({ zb: 0.865, sz: 0.05, sx: 0.64, sy: 0.04, mat: 'CafeMenuWoodDark', proud: 0.044 });
  frontSlat({ zb: 0.06, sz: 0.05, sx: 0.64, sy: 0.04, mat: 'CafeMenuWoodDark', proud: 0.044 });
})();

// ------------------------------------------------------------- planters -----
function addPlanter(px, py, potH, bushR, seed) {
  b.lathe({ cx: px, cy: py, z0: 0, sides: 12, mats: 'CafeTerracotta', phase: 0.2, profile: [[0, 0], [0.115, 0], [0.125, 0.02], [0.16, 0.22], [0.18, 0.25], [0.18, 0.29], [0.155, 0.29], [0.15, 0.26], [0, 0.26]] });
  b.lathe({ cx: px, cy: py, z0: 0.262, sides: 12, mats: 'CafePotSoil', profile: [[0, 0], [0.15, 0], [0.15, 0.022], [0, 0.022]] });
  const rnd = rng(seed);
  for (let i = 0; i < 4; i++) {
    const a = i * 1.6 + seed * 0.1;
    const rr = i === 0 ? 0.0 : 0.11;
    b.ico({
      center: [px + Math.cos(a) * rr, py + Math.sin(a) * rr, 0.3 + potH + i * 0.045 + rnd() * 0.03],
      radius: bushR * (i === 0 ? 1.0 : 0.72 + rnd() * 0.2),
      mat: i % 2 === 0 ? 'CafeLeaf' : 'CafeLeafLight',
      subdiv: 1,
      jitter: 0.16,
      seed: seed + i,
    });
  }
  // tiny flowers on the shrub
  for (let i = 0; i < 4; i++) {
    const a = i * 1.7 + 0.5;
    b.ico({
      center: [px + Math.cos(a) * (bushR * 0.8), py + Math.sin(a) * (bushR * 0.8), 0.3 + potH + bushR * 0.9 + (i % 2) * 0.07],
      radius: 0.036,
      mat: ['CafeFlowerCoral', 'CafeFlowerCream', 'CafeFlowerPink', 'CafeFlowerYellow'][i],
      subdiv: 0,
      jitter: 0.12,
      seed: seed + 30 + i,
    });
  }
}
addPlanter(1.5, -0.48, 0.3, 0.2, 901);
addPlanter(-2.66, -0.38, 0.32, 0.21, 921);
// tiny flowers in the side window box
for (let i = 0; i < 7; i++) {
  const fy = 0.56 + i * 0.13;
  const fx = B.xR + 0.14 + (i % 2 === 0 ? -0.04 : 0.05);
  const fz = 1.43 + (i % 3) * 0.03;
  b.tube({ a: [B.xR + 0.14, fy, 1.27], b: [fx, fy, fz], rA: 0.009, rB: 0.006, sides: 4, mat: 'CafeStem' });
  b.ico({ center: [fx, fy, fz + 0.02], radius: 0.048, mat: ['CafeFlowerCoral', 'CafeFlowerCream', 'CafeFlowerPink', 'CafeFlowerYellow'][i % 4], subdiv: 0, jitter: 0.16, seed: 950 + i });
}
for (let i = 0; i < 4; i++) {
  b.ico({ center: [B.xR + 0.15, 0.62 + i * 0.22, 1.38], radius: 0.075, scale: [0.7, 1.1, 0.75], mat: i % 2 ? 'CafeLeaf' : 'CafeLeafLight', subdiv: 0, jitter: 0.2, seed: 970 + i });
}

// ---------------------------------------------------------------- build -----
const cafe = b.build('CafeSet');

// ---------------------------------------------------------------- export ----
const exported = await ba.export.glb({ path: `${OUT}/cafe-set.glb`, objects: ['CafeSet'] });

// --------------------------------------------------------------- preview ----
sky({ horizon: '#F7E6C8', zenith: '#9DBBD9', strength: 0.93 });
sun({ energy: 3.2, hex: '#FFEBCB', rotation: [0.95, 0, -0.7], angle: 0.11 });
sun({ energy: 0.65, hex: '#CFE0FF', rotation: [1.0, 0, 1.15], angle: 0.3, shadow: false, name: 'Prev_Fill' });
ground({ hex: '#8A9859', size: 180, roughness: 0.96 });

material('PrevPatioLight', '#C0B197', { roughness: 0.94 });
material('PrevPatioMid', '#B3A288', { roughness: 0.94 });
material('PrevPatioDark', '#9C8D76', { roughness: 0.94 });
material('PrevGardenLeaf', '#4F7C40', { roughness: 0.86 });
material('PrevGardenLeafLight', '#6C9747', { roughness: 0.84 });
material('PrevGardenTrunk', '#5F4530', { roughness: 0.9 });

const prev = new MeshBuilder();
// Stone terrace in front of the shop (preview only, 3 cm deep).
prev.baseBox({ cx: -0.2, cy: -1.1, zb: -0.04, sx: 7.6, sy: 3.0, sz: 0.065, mat: 'PrevPatioMid' });
// paving flags
const flags = [
  [-2.9, -1.9, 1.0, 0.8, 'PrevPatioLight'], [-1.7, -2.05, 1.1, 0.65, 'PrevPatioDark'], [-0.35, -1.95, 1.2, 0.8, 'PrevPatioLight'],
  [1.0, -2.05, 1.0, 0.65, 'PrevPatioDark'], [2.25, -1.9, 1.2, 0.8, 'PrevPatioLight'], [3.2, -0.85, 0.7, 0.9, 'PrevPatioDark'],
  [-1.2, -0.5, 1.2, 0.5, 'PrevPatioDark'], [1.6, -0.55, 1.0, 0.5, 'PrevPatioLight'], [0.2, -2.45, 1.3, 0.34, 'PrevPatioLight'],
];
for (const [fx, fy, fw, fd, fm] of flags) {
  prev.baseBox({ cx: fx, cy: fy, zb: 0.0, sx: fw, sy: fd, sz: 0.034, mat: fm, yaw: (fx + fy) * 0.07, topX: 0.97, topY: 0.97 });
}
// Background shrubs for depth (outside the asset, behind/beside the café).
function prevShrub(x, y, r, seed) {
  prev.baseBox({ cx: x, cy: y, zb: 0, sx: 0.14, sy: 0.14, sz: 0.55, mat: 'PrevGardenTrunk' });
  for (let i = 0; i < 4; i++) {
    const a = i * 1.6 + seed * 0.07;
    prev.ico({
      center: [x + Math.cos(a) * r * 0.45, y + Math.sin(a) * r * 0.4, 0.55 + r * 0.55 + (i % 2) * r * 0.2],
      radius: r * (i === 0 ? 1.0 : 0.72),
      mat: i % 2 ? 'PrevGardenLeaf' : 'PrevGardenLeafLight',
      subdiv: 1,
      jitter: 0.16,
      seed: seed + i,
    });
  }
}
prevShrub(-3.95, 2.9, 0.95, 1101);
prevShrub(-2.85, 3.5, 0.75, 1121);
prevShrub(3.4, 2.5, 0.9, 1141);
prevShrub(4.3, 1.2, 0.7, 1161);
prev.build('PreviewGarden');

const cm = colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });
renderSettings({ width: 1024, height: 768, samples: 48 });
const shot = await ba.render.frame({
  path: `${PREV}/cafe-set.png`,
  view: { location: [4.9, -11.2, 4.6], target: [-0.15, 0.1, 1.8], lens: 50 },
  attach: 'none',
});

return {
  asset: 'cafe-set',
  export: exported,
  render: { path: shot.path, width: shot.width, height: shot.height, engine: shot.engine, samples: shot.samples, device: shot.device, stats: shot.stats, warnings: shot.warnings },
  colorManagement: cm,
};
