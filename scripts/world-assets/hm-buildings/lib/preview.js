// Preview-only set dressing for the HM buildings pack.
//
// Everything in this module is built AFTER the asset GLB has been exported,
// so preview materials, ground, paths, plants and background trees never
// reach a GLB. The stage (sky, sun, ground, colour management, render size)
// comes from ./stage.js, which is an adapted copy of the spike helper.
import { MeshBuilder, material, rng } from './geo.js';
import { sky, sun, ground, colorManagement, renderSettings } from './stage.js';

export function definePreviewMaterials() {
  const M = (name, hex, opts) => material(name, hex, opts);
  M('Prev_StoneA', '#C0B197', { roughness: 0.94 });
  M('Prev_StoneB', '#B3A288', { roughness: 0.94 });
  M('Prev_StoneC', '#9C8D76', { roughness: 0.94 });
  M('Prev_StoneLight', '#D1C3AA', { roughness: 0.93 });
  M('Prev_GrassA', '#6E8C45', { roughness: 0.9 });
  M('Prev_GrassB', '#7FA050', { roughness: 0.9 });
  M('Prev_GrassC', '#5C7A3C', { roughness: 0.9 });
  M('Prev_Leaf', '#4F7C40', { roughness: 0.86 });
  M('Prev_LeafLight', '#6C9747', { roughness: 0.84 });
  M('Prev_LeafDeep', '#3F6637', { roughness: 0.86 });
  M('Prev_Trunk', '#5F4530', { roughness: 0.9 });
  M('Prev_TrunkLight', '#7C5A3C', { roughness: 0.9 });
  M('Prev_FlowerCoral', '#E07852', { roughness: 0.75 });
  M('Prev_FlowerYellow', '#EFBB45', { roughness: 0.75 });
  M('Prev_FlowerCream', '#F6EBD2', { roughness: 0.78 });
  M('Prev_FlowerPink', '#D57A92', { roughness: 0.75 });
  M('Prev_FlowerLavender', '#B58BC9', { roughness: 0.76 });
  M('Prev_FlowerCentre', '#F3C64E', { roughness: 0.7 });
  M('Prev_Terracotta', '#C06A45', { roughness: 0.88 });
  M('Prev_TerracottaDark', '#A25538', { roughness: 0.88 });
  M('Prev_Soil', '#4E3624', { roughness: 0.97 });
  M('Prev_FenceWhite', '#F3EBD8', { roughness: 0.86 });
  M('Prev_FenceShade', '#DCCFB4', { roughness: 0.86 });
  M('Prev_PathDirt', '#B99A6E', { roughness: 0.96 });
  M('Prev_Hay', '#E8BB54', { roughness: 0.9 });
  M('Prev_HayDark', '#C99A3A', { roughness: 0.9 });
  M('Prev_Oak', '#C08A55', { roughness: 0.76 });
  M('Prev_OakDark', '#98683D', { roughness: 0.8 });
  M('Prev_Iron', '#3F3A34', { roughness: 0.5, metallic: 0.45 });
  M('Prev_SignCream', '#F4E7CC', { roughness: 0.8 });
  M('Prev_SignCoral', '#D8623F', { roughness: 0.85 });
  M('Prev_ProduceWhite', '#F2E6D2', { roughness: 0.72 });
  M('Prev_ProducePurple', '#9B5E9E', { roughness: 0.72 });
  M('Prev_ProduceOrange', '#E9812E', { roughness: 0.76 });
  M('Prev_ProduceGreen', '#7FA84E', { roughness: 0.8 });
  M('Prev_ProduceGreenLight', '#A3C26A', { roughness: 0.8 });
  M('Prev_Pumpkin', '#E07A2E', { roughness: 0.76 });
  M('Prev_PumpkinDark', '#C5621F', { roughness: 0.78 });
}

// Warm late-morning stage shared by every building preview. The lighting
// options are optional so the HM pack keeps its exact original call (no
// arguments) while the Alderwick skin can request a golden-hour stage.
export function dressStage({
  horizon = '#F7E6C8',
  zenith = '#9DBBD9',
  strength = 0.93,
  groundHex = '#8A9A5A',
  groundSize = 220,
  sunEnergy = 3.2,
  sunHex = '#FFEBCB',
  sunRotation = [0.95, 0, -0.7],
  sunAngle = 0.11,
  fillEnergy = 0.65,
  fillHex = '#CFE0FF',
  exposure = 0,
  samples = 48,
  look = 'None',
} = {}) {
  sky({ horizon, zenith, strength });
  sun({ energy: sunEnergy, hex: sunHex, rotation: sunRotation, angle: sunAngle, name: 'Prev_Sun' });
  sun({ energy: fillEnergy, hex: fillHex, rotation: [1.0, 0, 1.15], angle: 0.3, shadow: false, name: 'Prev_Fill' });
  ground({ hex: groundHex, size: groundSize, roughness: 0.96 });
  colorManagement({ viewTransform: 'Standard', look, exposure });
  renderSettings({ width: 1024, height: 768, samples });
}

// Flat flagstone; y is Blender Y (negative = towards the camera/front).
export function flag(b, x, y, w, d, yaw, mat) {
  b.baseBox({ cx: x, cy: y, zb: -0.02, sx: w, sy: d, sz: 0.055, mat, yaw, topX: 0.9, topY: 0.86 });
}

// A winding flagstone path laid out from a list of [x, y, w, d, yaw, mat].
export function flagPath(b, stones) {
  for (const [x, y, w, d, yaw, mat] of stones) flag(b, x, y, w, d, yaw, mat);
}

export function tuft(b, x, y, size, seed, opts = {}) {
  const rnd = rng(seed);
  const blades = opts.blades || 7;
  const mats = ['Prev_GrassA', 'Prev_GrassB', 'Prev_GrassC'];
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2 + rnd() * 0.7;
    const r = size * (0.06 + rnd() * 0.1);
    b.leaf({
      origin: [x + Math.cos(a) * r, y + Math.sin(a) * r, 0],
      yaw: a + (rnd() - 0.5) * 0.5,
      elevation: 1.02 + rnd() * 0.26,
      curl: 0.75 + rnd() * 0.55,
      length: size * (0.36 + rnd() * 0.24),
      width: size * (0.075 + rnd() * 0.035),
      fold: 0.14,
      segments: 4,
      mat: mats[(i + Math.round(rnd() * 2)) % mats.length],
    });
  }
}

export function flower(b, x, y, h, mat, seed, drift = [0, 0]) {
  const rnd = rng(seed);
  const top = [x + drift[0], y + drift[1], h];
  b.tube({ a: [x, y, 0], b: top, rA: 0.012, rB: 0.009, sides: 4, mat: 'Prev_Leaf', capStart: false, capEnd: false });
  // two small leaves low on the stem
  for (let i = 0; i < 2; i++) {
    const a = rnd() * Math.PI * 2;
    b.leaf({
      origin: [x, y, h * (0.24 + i * 0.16)],
      yaw: a,
      elevation: 0.55,
      curl: 0.9,
      length: 0.12 + rnd() * 0.05,
      width: 0.05,
      segments: 3,
      mat: i ? 'Prev_LeafLight' : 'Prev_Leaf',
    });
  }
  // five-petal blossom: petals + bright centre
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rnd() * 0.3;
    b.ico({
      center: [top[0] + Math.cos(a) * 0.05, top[1] + Math.sin(a) * 0.05, top[2] + 0.005],
      radius: 0.05,
      scale: [1, 1, 0.55],
      mat,
      subdiv: 0,
      jitter: 0.15,
      seed: seed + i,
    });
  }
  b.ico({ center: [top[0], top[1], top[2] + 0.03], radius: 0.032, scale: [1, 1, 0.7], mat: 'Prev_FlowerCentre', subdiv: 0 });
}

export function shrub(b, x, y, r, seed, { trunk = 0.5 } = {}) {
  const rnd = rng(seed);
  if (trunk > 0) b.baseBox({ cx: x, cy: y, zb: 0, sx: 0.12, sy: 0.12, sz: trunk, mat: 'Prev_Trunk' });
  const lobes = 5;
  for (let i = 0; i < lobes; i++) {
    const a = (i / lobes) * Math.PI * 2 + rnd() * 0.5;
    const rr = i === 0 ? r : r * (0.6 + rnd() * 0.16);
    b.ico({
      center: [x + Math.cos(a) * r * (i === 0 ? 0 : 0.42), y + Math.sin(a) * r * (i === 0 ? 0 : 0.38), trunk + r * (i === 0 ? 0.9 : 0.7)],
      radius: rr,
      mat: i % 2 ? 'Prev_Leaf' : 'Prev_LeafLight',
      subdiv: 1,
      jitter: 0.17,
      seed: seed + i * 7,
    });
  }
  // a few flower dots for a lively silhouette
  for (let i = 0; i < 4; i++) {
    const a = rnd() * Math.PI * 2;
    b.ico({
      center: [x + Math.cos(a) * r * 0.75, y + Math.sin(a) * r * 0.75 - 0.1, trunk + r * (0.85 + rnd() * 0.35)],
      radius: 0.055,
      mat: ['Prev_FlowerCream', 'Prev_FlowerPink', 'Prev_FlowerYellow'][i % 3],
      subdiv: 0,
      jitter: 0.1,
      seed: seed + 50 + i,
    });
  }
}

// Friendly background orchard tree (preview only, built from icos + a tube).
export function tree(b, x, y, r, seed, { trunkH = 1.9, trunkR = 0.24 } = {}) {
  const rnd = rng(seed);
  b.tube({ a: [x, y, 0], b: [x + 0.06, y + 0.04, trunkH + 0.5], rA: trunkR, rB: trunkR * 0.55, sides: 7, mat: 'Prev_Trunk' });
  // two stubby branches
  b.tube({ a: [x + 0.05, y, trunkH * 0.78], b: [x - r * 0.55, y + 0.1, trunkH + r * 0.5], rA: trunkR * 0.42, rB: 0.06, sides: 5, mat: 'Prev_TrunkLight' });
  b.tube({ a: [x + 0.06, y, trunkH * 0.86], b: [x + r * 0.55, y - 0.15, trunkH + r * 0.55], rA: trunkR * 0.4, rB: 0.06, sides: 5, mat: 'Prev_TrunkLight' });
  const lobes = [
    [0, 0, trunkH + r * 0.75, r],
    [-r * 0.62, 0.12, trunkH + r * 0.5, r * 0.72],
    [r * 0.64, -0.05, trunkH + r * 0.55, r * 0.72],
    [0.08, r * 0.5, trunkH + r * 0.45, r * 0.66],
    [-0.08, -r * 0.55, trunkH + r * 0.5, r * 0.66],
  ];
  lobes.forEach(([dx, dy, dz, rr], i) => {
    b.ico({
      center: [x + dx, y + dy, dz],
      radius: rr,
      mat: i % 2 ? 'Prev_Leaf' : 'Prev_LeafLight',
      subdiv: 1,
      jitter: 0.16,
      seed: seed + 11 + i * 13,
    });
  });
  // a few warm apples / blossoms
  for (let i = 0; i < 6; i++) {
    const a = rnd() * Math.PI * 2;
    const rr = r * (0.55 + rnd() * 0.35);
    b.ico({
      center: [x + Math.cos(a) * rr, y - r * 0.35 + Math.sin(a) * rr * 0.3, trunkH + r * (0.55 + rnd() * 0.45)],
      radius: 0.075,
      mat: i % 3 === 0 ? 'Prev_FlowerCream' : 'Prev_FlowerCoral',
      subdiv: 0,
      jitter: 0.1,
      seed: seed + 100 + i,
    });
  }
}

export function pottedPlant(b, x, y, seed, { potH = 0.3, leafR = 0.22, flowers = 3 } = {}) {
  const rnd = rng(seed);
  b.lathe({
    cx: x,
    cy: y,
    z0: 0,
    sides: 10,
    mats: ['Prev_Terracotta', 'Prev_TerracottaDark', 'Prev_Terracotta'],
    profile: [
      [0.12, 0],
      [0.155, potH * 0.55],
      [0.17, potH * 0.86],
      [0.18, potH],
      [0.15, potH],
      [0.145, potH * 0.9],
      [0.01, potH * 0.9],
    ],
  });
  b.ico({ center: [x, y, potH * 0.92], radius: 0.13, scale: [1, 1, 0.28], mat: 'Prev_Soil', subdiv: 0 });
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rnd() * 0.4;
    b.leaf({
      origin: [x + Math.cos(a) * 0.03, y + Math.sin(a) * 0.03, potH * 0.95],
      yaw: a,
      elevation: 0.85 + rnd() * 0.25,
      curl: 0.95,
      length: leafR * (0.9 + rnd() * 0.3),
      width: leafR * 0.34,
      segments: 4,
      mat: i % 2 ? 'Prev_Leaf' : 'Prev_LeafLight',
    });
  }
  for (let i = 0; i < flowers; i++) {
    const a = rnd() * Math.PI * 2;
    const r = leafR * (0.3 + rnd() * 0.4);
    b.ico({
      center: [x + Math.cos(a) * r, y + Math.sin(a) * r, potH + 0.12 + rnd() * 0.12],
      radius: 0.055,
      mat: ['Prev_FlowerCoral', 'Prev_FlowerYellow', 'Prev_FlowerCream', 'Prev_FlowerPink'][i % 4],
      subdiv: 0,
      jitter: 0.12,
      seed: seed + 30 + i,
    });
  }
}

// A short white picket fence run along X at a given Y (preview only).
export function picketFence(b, x0, x1, y, { height = 0.85, postEvery = 1.5 } = {}) {
  const span = x1 - x0;
  const n = Math.max(1, Math.round(span / 0.18));
  for (let i = 0; i < n; i++) {
    const x = x0 + ((i + 0.5) / n) * span;
    b.baseBox({ cx: x, cy: y, zb: 0, sx: 0.075, sy: 0.04, sz: height, mat: i % 2 ? 'Prev_FenceWhite' : 'Prev_FenceShade', topX: 0.5, topY: 0.7 });
  }
  for (const z of [height * 0.3, height * 0.68]) {
    b.baseBox({ cx: (x0 + x1) / 2, cy: y + 0.035, zb: z, sx: span + 0.1, sy: 0.05, sz: 0.075, mat: 'Prev_FenceShade' });
  }
  for (let x = x0; x <= x1 + 0.01; x += postEvery) {
    b.baseBox({ cx: x, cy: y + 0.04, zb: 0, sx: 0.12, sy: 0.12, sz: height + 0.12, mat: 'Prev_FenceWhite', topX: 0.8, topY: 0.8 });
    b.baseBox({ cx: x, cy: y + 0.04, zb: height + 0.1, sx: 0.16, sy: 0.16, sz: 0.05, mat: 'Prev_FenceShade' });
  }
}

// Rectangular hay bale with two twine bands (preview-only farmyard dressing).
export function hayBale(b, x, y, z, { w = 0.86, d = 0.52, h = 0.46, yaw = 0, mat = 'Prev_Hay' } = {}) {
  b.box({ center: [x, y, z + h / 2], size: [w, d, h], mat, yaw, topX: 0.98, topY: 0.96 });
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  for (const off of [-w * 0.24, w * 0.24]) {
    b.box({
      center: [x + off * c, y + off * s, z + h / 2],
      size: [0.035, d + 0.025, h + 0.03],
      mat: 'Prev_HayDark',
      yaw,
    });
  }
  // a few loose straws poking out
  for (let i = 0; i < 4; i++) {
    const sx = x + (i % 2 ? 1 : -1) * (w * 0.5 - 0.05);
    b.tube({
      a: [sx, y + (i - 1.5) * 0.08, z + h * (0.3 + i * 0.1)],
      b: [sx + (i % 2 ? 1 : -1) * 0.12, y + (i - 1.5) * 0.1, z + h * (0.35 + i * 0.12)],
      rA: 0.018,
      rB: 0.005,
      sides: 4,
      mat: 'Prev_HayDark',
      capStart: false,
    });
  }
}

// Oak barrel with iron hoops (preview-only farmyard dressing).
export function barrel(b, x, y, { h = 0.72, r = 0.26, yaw = 0 } = {}) {
  b.lathe({
    cx: x,
    cy: y,
    z0: 0,
    sides: 14,
    mats: ['Prev_Oak', 'Prev_OakDark', 'Prev_Oak', 'Prev_OakDark'],
    profile: [
      [r * 0.82, 0],
      [r * 0.94, h * 0.16],
      [r, h * 0.5],
      [r * 0.94, h * 0.84],
      [r * 0.82, h],
    ],
  });
  // top lid disc
  b.lathe({
    cx: x,
    cy: y,
    z0: h - 0.025,
    sides: 14,
    mats: 'Prev_OakDark',
    profile: [
      [r * 0.78, 0],
      [r * 0.78, 0.035],
    ],
  });
  for (const [z0, rr] of [
    [h * 0.14, r * 0.94],
    [h * 0.46, r * 1.01],
    [h * 0.78, r * 0.96],
  ]) {
    b.lathe({
      cx: x,
      cy: y,
      z0,
      sides: 14,
      mats: 'Prev_Iron',
      capBottom: false,
      capTop: false,
      profile: [
        [rr + 0.004, 0],
        [rr + 0.02, 0.015],
        [rr + 0.02, 0.075],
        [rr + 0.004, 0.09],
      ],
    });
  }
}

// Small slatted produce crate with a few vegetables on top (preview only).
export function produceCrate(b, x, y, z = 0, { w = 0.64, d = 0.46, h = 0.34, yaw = 0, produce = 'mixed', seed = 1, palette = null } = {}) {
  // Preview crates use Prev_* materials; asset crates (village store) pass a
  // palette of HM_* material names so no preview material reaches a GLB.
  const pal = palette || {
    oak: 'Prev_Oak',
    oakDark: 'Prev_OakDark',
    turnipWhite: 'Prev_ProduceWhite',
    turnipPurple: 'Prev_ProducePurple',
    carrot: 'Prev_ProduceOrange',
    cabbage: 'Prev_ProduceGreen',
    cabbageLight: 'Prev_ProduceGreenLight',
    leaf: 'Prev_ProduceGreen',
    leafLight: 'Prev_ProduceGreenLight',
  };
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const P = (dx, dy, dz) => [x + dx * c - dy * s, y + dx * s + dy * c, z + dz];
  b.box({ center: P(0, 0, h / 2 + 0.01), size: [w - 0.07, d - 0.07, h - 0.06], mat: pal.oakDark, yaw });
  // slats on the four sides
  for (const [lz, lh] of [[0.06, 0.095], [0.17, 0.095], [0.275, 0.075]]) {
    for (const sy of [-1, 1]) {
      b.box({ center: P(0, sy * (d / 2 - 0.012), lz), size: [w, 0.03, lh], mat: sy < 0 ? pal.oak : pal.oakDark, yaw });
    }
    for (const sx of [-1, 1]) {
      b.box({ center: P(sx * (w / 2 - 0.012), 0, lz), size: [0.03, d - 0.04, lh], mat: sx < 0 ? pal.oak : pal.oakDark, yaw });
    }
  }
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    b.box({ center: P(sx * (w / 2 - 0.025), sy * (d / 2 - 0.025), h / 2), size: [0.055, 0.055, h], mat: pal.oakDark, yaw });
  }
  const top = z + h - 0.07;
  if (produce === 'mixed' || produce === 'roots') {
    // turnip
    const tp = P(-w * 0.2, -0.02, top);
    b.lathe({
      cx: tp[0],
      cy: tp[1],
      z0: tp[2],
      sides: 10,
      mats: [pal.turnipWhite, pal.turnipWhite, pal.turnipPurple, pal.turnipPurple],
      profile: [
        [0.035, 0],
        [0.085, 0.035],
        [0.115, 0.085],
        [0.1, 0.13],
        [0.045, 0.155],
        [0, 0.16],
      ],
    });
    for (let i = 0; i < 3; i++) {
      const cp = P(-w * 0.2 + (i - 1) * 0.02, -0.02, top + 0.15);
      b.leaf({
        origin: cp,
        yaw: yaw + (i - 1) * 0.8,
        elevation: 1.1,
        curl: 0.7,
        length: 0.14,
        width: 0.055,
        segments: 3,
        mat: i % 2 ? pal.leaf : pal.leafLight,
      });
    }
    // carrots
    for (let i = 0; i < 2; i++) {
      const cr = P(w * 0.12 + i * 0.075, -0.06 + i * 0.11, top + 0.01);
      b.lathe({
        cx: cr[0],
        cy: cr[1],
        z0: cr[2],
        sides: 8,
        mats: [pal.carrot, pal.carrot],
        profile: [
          [0.045, 0],
          [0.052, 0.06],
          [0.036, 0.13],
          [0.006, 0.19],
        ],
      });
      for (let k = 0; k < 3; k++) {
        b.leaf({
          origin: P(w * 0.12 + i * 0.075, -0.06 + i * 0.11, top + 0.19),
          yaw: yaw + (k - 1) * 0.9,
          elevation: 1.15,
          curl: 0.8,
          length: 0.16,
          width: 0.05,
          segments: 3,
          mat: k % 2 ? pal.leaf : pal.leafLight,
        });
      }
    }
  }
  if (produce === 'mixed' || produce === 'greens') {
    const gp = P(w * 0.2, 0.02, top + 0.115);
    b.ico({ center: gp, radius: 0.125, scale: [1, 1, 0.9], mat: pal.cabbage, subdiv: 1, jitter: 0.1, seed });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + yaw;
      b.ico({
        center: [gp[0] + Math.cos(a) * 0.085, gp[1] + Math.sin(a) * 0.085, gp[2] - 0.03],
        radius: 0.085,
        scale: [1, 0.9, 0.55],
        mat: pal.cabbageLight,
        subdiv: 0,
        jitter: 0.14,
        seed: seed + i,
      });
    }
  }
}

// Stylized ribbed pumpkin (preview only).
export function pumpkin(b, x, y, r = 0.28, seed = 1, yaw = 0) {
  b.ico({ center: [x, y, r * 0.72], radius: r, scale: [1.18, 1.02, 0.78], mat: 'Prev_Pumpkin', subdiv: 1, jitter: 0.05, seed, yaw });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + yaw;
    b.tube({
      a: [x + Math.cos(a) * r * 0.62, y + Math.sin(a) * r * 0.5, r * 1.57],
      b: [x + Math.cos(a) * r * 1.05, y + Math.sin(a) * r * 0.9, r * 0.76],
      rA: 0.018,
      rB: 0.03,
      sides: 4,
      mat: 'Prev_PumpkinDark',
      capStart: false,
      capEnd: false,
    });
  }
  b.tube({ a: [x, y, r * 1.6], b: [x + 0.03, y, r * 1.6 + 0.16], rA: 0.05, rB: 0.03, sides: 6, mat: 'Prev_LeafDeep' });
  b.leaf({ origin: [x, y, r * 1.62], yaw: yaw + 0.4, elevation: 0.85, curl: 0.9, length: 0.24, width: 0.12, segments: 4, mat: 'Prev_Leaf' });
  b.leaf({ origin: [x, y, r * 1.62], yaw: yaw - 1.9, elevation: 0.8, curl: 0.9, length: 0.2, width: 0.1, segments: 4, mat: 'Prev_LeafLight' });
}

// A scattered group of grass tufts; entries are [x, y, size].
export function tufts(b, entries, seed = 100) {
  entries.forEach(([x, y, size], i) => tuft(b, x, y, size, seed + i * 17));
}
