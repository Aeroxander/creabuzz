// HM nature pack — original, procedural, Harvest-Moon-inspired cozy 3D props.
//
//   node scripts/world-assets/hm-nature/assets.mjs [--out <dir>] [--manifest <file>]
//
// Writes one self-contained GLB per asset plus manifest.json. Pure Node ESM,
// deterministic, no dependencies, no Baku needed. Every vertex comes from the
// code below; no third-party or copyrighted art is read, copied or converted.
// Baku is used only by preview.js for optional preview renders.
//
// Style: bright, rounded, saturated cozy-meadow palette. +Y up, metres, origin
// at the centre of the base (lowest vertex at y = 0). All materials are
// metallic-roughness with vertex-colour tints; no textures.

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Builder, writeGlb, rng, mix, clamp01, smoothstep } from './lib/gltf.mjs';
import { addFlower, addBud } from './lib/flora.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const DEFAULT_OUT = resolve(REPO, 'gameweb/public/world-assets/hm/nature');
const GENERATOR = 'scripts/world-assets/hm-nature/assets.mjs';
const COMMON_LICENSE_NOTE =
  'Original procedural geometry, vertex colours and materials created for this pack. No third-party models, textures, scans or copyrighted source material were used.';

const TAU = Math.PI * 2;
const nrm = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]);
  if (l < 1e-12) throw new Error('zero vector');
  return [v[0] / l, v[1] / l, v[2] / l];
};

// ===========================================================================
// Grass
// ===========================================================================

// grass-tuft.glb / grass-tuft-b.glb — short, dense, instancing-first clumps.
// 11 blades x 5 tris = 55 tris (variant b: 9 blades = 45 tris). One material,
// one primitive, double-sided, per-vertex greens, no textures.
function buildGrassTuft(b, variant) {
  const isB = variant === 'b';
  const mat = isB ? 'HMGrassTuftB' : 'HMGrassTuft';
  const pal = isB
    ? { base: '#BCDF78', low: '#4B8E3A', mid: '#69A945', high: '#8CC255', sun: '#B4D96C' }
    : { base: '#B0DD6E', low: '#3E8737', mid: '#5CA644', high: '#82C252', sun: '#A6D966' };
  b.material(mat, pal.base, { roughness: 0.86, doubleSided: true });
  const rnd = rng(isB ? 7207 : 5207);
  const count = isB ? 10 : 11;
  for (let i = 0; i < count; i++) {
    const inner = i < 2;
    const angle = (i / count) * TAU + (isB ? 1.1 : 0.6) + (rnd() - 0.5) * 0.26;
    const originAngle = angle + (inner ? 1.9 : (rnd() - 0.5) * 0.3);
    const off = inner ? 0.005 + rnd() * 0.010 : 0.010 + rnd() * 0.026;
    const origin = [Math.cos(originAngle) * off, 0, Math.sin(originAngle) * off];
    const yaw = inner ? angle + 0.9 + (rnd() - 0.5) * 0.5 : angle + (rnd() - 0.5) * 0.26;
    // Correlate start elevation and tip angle so casual blades always arch
    // outward a little without ever blowing the 0.25-0.45 m footprint budget.
    const elevation = inner ? 1.46 + rnd() * 0.05 : 1.40 + rnd() * 0.10;
    const tipAngle = inner ? 1.10 + rnd() * 0.14 : (isB ? 0.95 : 0.92) + rnd() * 0.15;
    const droop = elevation - tipAngle;
    const length = inner ? 0.29 + rnd() * 0.06 : (isB ? 0.34 : 0.35) + rnd() * 0.08;
    const width = 0.021 + rnd() * 0.008;
    b.ribbon({
      origin,
      yaw,
      elevation,
      droop,
      length,
      width,
      segments: 3,
      mat,
      colorBase: mix(pal.low, pal.mid, rnd()),
      colorTip: mix(pal.high, pal.sun, rnd()),
      shape: 'grass',
    });
  }
  b.ground();
}

// grass-tall.glb — taller wild-grass clump for field edges. 14 curved blades
// (4 segments, 7 tris each = 98) + 9 gold seed stalks (thin 3-sided stem 6 tris
// + faceted spindle head 8 tris = 126) = 224 tris.
function buildGrassTall(b) {
  b.material('HMWildGrass', '#B8DE76', { roughness: 0.87, doubleSided: true });
  b.material('HMSeedHead', '#F5E0A0', { roughness: 0.82 });
  const pal = { low: '#4A8C3C', mid: '#6CA94A', light: '#8CBE58', sun: '#B1D46C' };
  const rnd = rng(8801);
  // Long arching blades.
  for (let i = 0; i < 14; i++) {
    const inner = i < 3;
    const angle = (i / 14) * TAU + 0.25 + (rnd() - 0.5) * 0.32;
    const off = inner ? 0.008 + rnd() * 0.02 : 0.02 + rnd() * 0.045;
    const origin = [Math.cos(angle + (inner ? 1.3 : 0)) * off, 0, Math.sin(angle + (inner ? 1.3 : 0)) * off];
    const yaw = angle + (inner ? 0.7 : 0) + (rnd() - 0.5) * 0.3;
    const elevation = inner ? 1.42 + rnd() * 0.08 : 1.36 + rnd() * 0.12;
    const droop = inner ? 0.35 + rnd() * 0.2 : 0.40 + rnd() * 0.26;
    const length = inner ? 0.50 + rnd() * 0.10 : 0.65 + rnd() * 0.15;
    const width = 0.018 + rnd() * 0.009;
    b.ribbon({
      origin,
      yaw,
      elevation,
      droop,
      length,
      width,
      segments: 4,
      mat: 'HMWildGrass',
      colorBase: mix(pal.low, pal.mid, rnd()),
      colorTip: mix(pal.light, pal.sun, rnd()),
      shape: 'grass',
    });
  }
  // Seed stalks with warm gold heads.
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU + 1.2 + (rnd() - 0.5) * 0.5;
    const off = 0.015 + rnd() * 0.075;
    const base = [Math.cos(a) * off, 0, Math.sin(a) * off];
    const lean = 0.02 + rnd() * 0.10;
    const top = [base[0] + Math.cos(a) * lean, 0.62 + rnd() * 0.08, base[2] + Math.sin(a) * lean];
    b.tube({
      a: base,
      b: [top[0], top[1] - 0.015, top[2]],
      rA: 0.008,
      rB: 0.0055,
      sides: 3,
      mat: 'HMWildGrass',
      colorA: pal.mid,
      colorB: pal.light,
    });
    const hc = [top[0], top[1], top[2]];
    b.octa({
      center: hc,
      radius: 1,
      scale: [0.034, 0.088, 0.034],
      mat: 'HMSeedHead',
      faceColor: ({ normal }) =>
        mix('#C39B45', '#F2DA8E', clamp01(0.5 + 0.5 * normal[1] + (rnd() - 0.5) * 0.18)),
    });
    // A tiny bristle at the tip.
    b.octa({
      center: [hc[0] + Math.cos(a) * 0.01, hc[1] + 0.115, hc[2] + Math.sin(a) * 0.01],
      radius: 1,
      scale: [0.012, 0.050, 0.012],
      mat: 'HMSeedHead',
      color: '#E5C777',
    });
  }
  b.ground();
}

// ===========================================================================
// Oak (friendly rounded orchard tree with apples)
// ===========================================================================

const surfacePoint = (lobe, dir, embed = 1.0) => {
  const d = nrm(dir);
  return [
    lobe.c[0] + d[0] * lobe.r * lobe.s[0] * embed,
    lobe.c[1] + d[1] * lobe.r * lobe.s[1] * embed,
    lobe.c[2] + d[2] * lobe.r * lobe.s[2] * embed,
  ];
};
const canopyColor = (low, high, bias = 0) => (pos, normal) =>
  mix(low, high, clamp01(0.46 + 0.52 * normal[1] + bias + 0.08 * normal[0] - 0.05 * normal[2]));

// oak.glb — 4 chunky rounded canopy lobes + 4 small sunlit puffs on a thick
// warm-brown trunk with roots, limbs, 8 tree apples and 2 fallen apples.
function buildOak(b) {
  b.material('HMOakBark', '#B57C52', { roughness: 0.92 });
  b.material('HMOakLeaf', '#B7D86A', { roughness: 0.84 });
  b.material('HMOakFruit', '#FF8A66', { roughness: 0.4 });
  const rnd = rng(4101);

  // Trunk: flared base, thick, gently tapering into the canopy.
  b.lathe({
    profile: [
      [0.50, 0.00], [0.44, 0.08], [0.35, 0.24], [0.29, 0.55], [0.26, 1.10],
      [0.235, 1.70], [0.20, 2.20], [0.145, 2.58], [0.0, 2.72],
    ],
    sides: 10,
    mat: 'HMOakBark',
    colorFn: (p, n) =>
      mix('#6B4329', '#A56F49', clamp01(0.12 + 0.82 * Math.min(1, p[1] / 2.6) + 0.10 * n[1])),
  });
  // Root buttresses.
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU + 0.35;
    b.tube({
      a: [Math.cos(a) * 0.20, 0.30, Math.sin(a) * 0.20],
      b: [Math.cos(a) * 0.62, 0.06, Math.sin(a) * 0.62],
      rA: 0.16,
      rB: 0.055,
      sides: 6,
      mat: 'HMOakBark',
      colorA: '#7A4E31',
      colorB: '#8A5A3B',
    });
  }
  // Limbs reaching into the canopy lobes.
  const limbs = [
    { a: [-0.10, 2.10, 0.0], b: [-0.82, 2.66, -0.10], rA: 0.165, rB: 0.085 },
    { a: [0.10, 2.16, 0.02], b: [0.84, 2.70, 0.0], rA: 0.165, rB: 0.085 },
    { a: [0.0, 2.28, 0.08], b: [0.02, 2.74, 0.62], rA: 0.14, rB: 0.075 },
    { a: [0.0, 2.32, -0.06], b: [0.0, 2.72, -0.78], rA: 0.14, rB: 0.075 },
    { a: [0.0, 2.40, 0.0], b: [0.02, 2.92, 0.08], rA: 0.14, rB: 0.08 },
  ];
  for (const l of limbs) {
    b.tube({
      a: l.a,
      b: l.b,
      rA: l.rA,
      rB: l.rB,
      sides: 6,
      mat: 'HMOakBark',
      colorA: '#7A4E31',
      colorB: '#96653F',
    });
  }

  // 4 chunky rounded canopy lobes (2-4 as required; 320 tris each).
  const lobes = [
    { c: [0.02, 3.08, 0.20], r: 1.0, s: [1.10, 0.90, 1.03], low: '#4C9A3E', high: '#8CC954', seed: 11, jitter: 0.09 },
    { c: [-0.92, 2.80, -0.16], r: 0.86, s: [0.93, 0.92, 1.0], low: '#3D8B3C', high: '#6FB847', seed: 12, jitter: 0.10 },
    { c: [0.92, 2.82, -0.02], r: 0.88, s: [0.93, 0.94, 1.0], low: '#469340', high: '#82C450', seed: 13, jitter: 0.10 },
    { c: [0.0, 2.72, -0.88], r: 0.80, s: [1.02, 0.88, 0.90], low: '#3A853A', high: '#63AE44', seed: 14, jitter: 0.10 },
  ];
  for (const lobe of lobes) {
    b.ico({
      center: lobe.c,
      radius: lobe.r,
      scale: lobe.s,
      subdiv: 2,
      jitter: lobe.jitter,
      seed: lobe.seed,
      mat: 'HMOakLeaf',
      smooth: true,
      color: canopyColor(lobe.low, lobe.high),
    });
  }
  // 4 small sunlit puffs that break up the silhouette (80 tris each).
  const puffs = [
    { c: [0.56, 3.70, 0.44], r: 0.34, s: [1.05, 0.95, 1.0], seed: 21 },
    { c: [-0.72, 3.48, 0.56], r: 0.30, s: [1.0, 0.95, 1.0], seed: 22 },
    { c: [1.34, 3.26, 0.32], r: 0.28, s: [1.0, 0.95, 1.0], seed: 23 },
    { c: [-1.30, 3.20, 0.30], r: 0.27, s: [1.0, 0.95, 1.0], seed: 24 },
  ];
  for (const puff of puffs) {
    b.ico({
      center: puff.c,
      radius: puff.r,
      scale: puff.s,
      subdiv: 1,
      jitter: 0.12,
      seed: puff.seed,
      mat: 'HMOakLeaf',
      smooth: true,
      color: canopyColor('#6FB847', '#B7D86A'),
    });
  }

  // Apples: red-orange, glossy, with a tiny stem and (on some) a leaf.
  const appleColor = (pos, normal) => mix('#D9432F', '#FF8A66', clamp01(0.35 + 0.60 * normal[1] + 0.10 * normal[0]));
  const appleSpots = [
    { lobe: 0, dir: [0.35, -0.55, 0.80] },
    { lobe: 0, dir: [-0.45, -0.50, 0.78] },
    { lobe: 0, dir: [0.72, -0.28, 0.62] },
    { lobe: 1, dir: [-0.82, -0.38, 0.45] },
    { lobe: 1, dir: [-0.62, -0.62, 0.55] },
    { lobe: 2, dir: [0.82, -0.32, 0.47] },
    { lobe: 2, dir: [0.62, -0.62, 0.42] },
    { lobe: 3, dir: [0.45, -0.45, -0.75] },
  ];
  let leafIdx = 0;
  for (const spot of appleSpots) {
    const p = surfacePoint(lobes[spot.lobe], spot.dir, 1.0);
    const r = 0.135 + rnd() * 0.02;
    b.ico({
      center: p,
      radius: r,
      scale: [1, 0.95, 1],
      subdiv: 1,
      jitter: 0.035,
      seed: 100 + leafIdx,
      mat: 'HMOakFruit',
      smooth: true,
      color: appleColor,
    });
    const top = [p[0], p[1] + r * 0.80, p[2]];
    const stemTop = [p[0] + 0.018, p[1] + r * 1.32, p[2] + 0.012];
    b.tube({ a: top, b: stemTop, rA: 0.014, rB: 0.009, sides: 4, mat: 'HMOakBark', color: '#6B4329' });
    if (leafIdx % 2 === 0) {
      b.ribbon({
        origin: stemTop,
        yaw: rnd() * TAU,
        elevation: 0.55,
        droop: 0.55,
        length: 0.12,
        width: 0.032,
        segments: 2,
        mat: 'HMOakLeaf',
        colorBase: '#63AE44',
        colorTip: '#A8D45F',
        shape: 'leaf',
      });
    }
    leafIdx++;
  }
  // Two fallen apples at the foot of the tree.
  for (const [x, z, r] of [[1.02, 0.78, 0.145], [-0.86, 0.58, 0.135]]) {
    b.ico({
      center: [x, r * 0.95 + 0.002, z],
      radius: r,
      scale: [1, 0.95, 1],
      subdiv: 1,
      jitter: 0.03,
      seed: 190 + leafIdx,
      mat: 'HMOakFruit',
      smooth: true,
      color: appleColor,
    });
    b.tube({
      a: [x, r * 1.75, z],
      b: [x + 0.012, r * 2.15, z + 0.01],
      rA: 0.013,
      rB: 0.008,
      sides: 4,
      mat: 'HMOakBark',
      color: '#6B4329',
    });
  }
  // A few fallen leaves in the grass.
  const fallen = [
    { x: 0.62, z: 0.42, yaw: 0.5, len: 0.17, col: '#B0D664' },
    { x: -0.58, z: 0.72, yaw: 2.1, len: 0.15, col: '#A8D45F' },
    { x: 0.28, z: -0.62, yaw: 4.0, len: 0.16, col: '#B7D86A' },
  ];
  for (const l of fallen) {
    b.ribbon({
      origin: [l.x, 0.012, l.z],
      yaw: l.yaw,
      elevation: 0.10,
      droop: -0.06,
      length: l.len,
      width: 0.036,
      segments: 2,
      mat: 'HMOakLeaf',
      colorBase: l.col,
      colorTip: mix(l.col, '#B7D86A', 0.5),
      shape: 'leaf',
    });
  }
  b.ground();
}

// ===========================================================================
// Pine (optional softer stylized conifer)
// ===========================================================================

function buildPine(b) {
  b.material('HMPineBark', '#B07D57', { roughness: 0.92 });
  b.material('HMPineNeedles', '#9CD17A', { roughness: 0.86, doubleSided: true });
  b.material('HMPineCone', '#C08A5C', { roughness: 0.86 });
  const rnd = rng(6401);
  // Trunk.
  b.lathe({
    profile: [
      [0.27, 0.0], [0.23, 0.12], [0.19, 0.50], [0.16, 1.20], [0.14, 2.00],
      [0.12, 2.90], [0.095, 3.70], [0.065, 4.15], [0.0, 4.42],
    ],
    sides: 9,
    mat: 'HMPineBark',
    colorFn: (p, n) => mix('#6B4830', '#A57648', clamp01(0.10 + 0.80 * Math.min(1, p[1] / 4.0) + 0.08 * n[1])),
  });
  // Four soft, scalloped foliage tiers.
  const tiers = [
    { baseY: 1.30, R: 1.00, H: 1.10, phase: 0.2, low: '#3C8D55', high: '#74BF6C' },
    { baseY: 2.00, R: 0.84, H: 1.00, phase: 0.55, low: '#418F54', high: '#7FC46E' },
    { baseY: 2.68, R: 0.66, H: 0.92, phase: 0.9, low: '#4A9A58', high: '#8BCB74' },
    { baseY: 3.30, R: 0.47, H: 0.82, phase: 1.25, low: '#57A65C', high: '#9CD17A' },
  ];
  for (const t of tiers) {
    const { R, H } = t;
    b.lathe({
      base: [0, t.baseY, 0],
      profile: [
        [R * 0.50, 0.0], [R * 0.92, 0.015 * H], [R * 1.0, 0.12 * H], [R * 0.88, 0.34 * H],
        [R * 0.64, 0.58 * H], [R * 0.38, 0.80 * H], [R * 0.16, 0.94 * H], [0.0, H],
      ],
      sides: 12,
      phase: t.phase,
      jitter: 0.02,
      seed: 300 + Math.round(t.baseY * 10),
      mat: 'HMPineNeedles',
      smooth: true,
      scallop: { amp: 0.075, count: 4, rings: 2, phase: 0.4 },
      colorFn: (p, n) =>
        mix(t.low, t.high, clamp01(0.08 + 0.82 * ((p[1] - t.baseY) / H) + 0.20 * n[1] + 0.08 * n[0])),
    });
  }
  // Rounded crown knob.
  b.ico({
    center: [0, 4.12, 0],
    radius: 0.17,
    scale: [1, 1.1, 1],
    subdiv: 1,
    jitter: 0.06,
    seed: 55,
    mat: 'HMPineNeedles',
    smooth: true,
    color: canopyColor('#74BF6C', '#9CD17A'),
  });
  // A few warm pinecones tucked under the tiers.
  const cones = [
    [0.80, 1.22, 0.30], [-0.68, 1.24, -0.48], [0.38, 1.94, 0.62], [-0.52, 1.98, 0.40], [0.30, 2.62, -0.45],
  ];
  for (let i = 0; i < cones.length; i++) {
    const [x, y, z] = cones[i];
    b.ico({
      center: [x, y, z],
      radius: 0.085,
      scale: [0.72, 1.35, 0.72],
      subdiv: 0,
      jitter: 0.12,
      seed: 570 + i,
      yaw: rnd() * TAU,
      mat: 'HMPineCone',
      smooth: false,
      color: (p, n) => mix('#8A5E3A', '#C08A5C', clamp01(0.45 + 0.55 * n[1])),
    });
  }
  b.ground();
}

// ===========================================================================
// Bushes
// ===========================================================================

// Shared leafy-shrub base: 6 rounded main lobes (80 tris each), 3 accent
// puffs, a ring of ground-hugging leaf sprigs, surface sprigs and 3 short
// woody stems. Returns the lobe list so flower-bush can dress it.
function buildShrubBase(b, { matName, leafBase, lobes, accents, sprigCount, groundSprigCount, seed, roughness = 0.86 }) {
  b.material(matName, leafBase, { roughness, doubleSided: false });
  b.material('HMBushStem', '#9A6A45', { roughness: 0.93 });
  const rnd = rng(seed);
  for (let i = 0; i < lobes.length; i++) {
    const l = lobes[i];
    b.ico({
      center: l.c,
      radius: l.r,
      scale: l.s,
      subdiv: 1,
      jitter: 0.08,
      seed: seed + 10 + i,
      mat: matName,
      smooth: true,
      color: canopyColor(l.low, l.high, l.bias ?? 0),
    });
  }
  for (let i = 0; i < accents.length; i++) {
    const l = accents[i];
    b.ico({
      center: l.c,
      radius: l.r,
      scale: l.s ?? [1, 0.95, 1],
      subdiv: 1,
      jitter: 0.09,
      seed: seed + 40 + i,
      mat: matName,
      smooth: true,
      color: canopyColor(l.low ?? '#6FB548', l.high ?? '#B6DB6E'),
    });
  }
  // Short woody stems peeking out at the base.
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.7 + (rnd() - 0.5) * 0.4;
    b.tube({
      a: [Math.cos(a) * 0.05, 0.0, Math.sin(a) * 0.05],
      b: [Math.cos(a) * 0.24, 0.34 + rnd() * 0.10, Math.sin(a) * 0.24],
      rA: 0.045,
      rB: 0.028,
      sides: 5,
      mat: 'HMBushStem',
      colorA: '#6F482D',
      colorB: '#845739',
    });
  }
  // Ground-hugging leaf sprigs: these bring the base down to y = 0.
  for (let i = 0; i < groundSprigCount; i++) {
    const a = (i / groundSprigCount) * TAU + 0.3 + (rnd() - 0.5) * 0.25;
    const off = 0.16 + rnd() * 0.10;
    b.ribbon({
      origin: [Math.cos(a) * off, 0, Math.sin(a) * off],
      yaw: a + (rnd() - 0.5) * 0.4,
      elevation: 0.90 + rnd() * 0.35,
      droop: 0.55 + rnd() * 0.40,
      length: 0.24 + rnd() * 0.10,
      width: 0.055 + rnd() * 0.02,
      segments: 2,
      mat: matName,
      colorBase: mix('#3E8B3A', '#55A340', rnd()),
      colorTip: mix('#86C251', '#B6DB6E', rnd()),
      shape: 'leaf',
    });
  }
  // Leafy sprigs on the lobe surfaces for a less spherical silhouette.
  for (let i = 0; i < sprigCount; i++) {
    const l = lobes[Math.floor(rnd() * lobes.length)];
    const a = rnd() * TAU;
    const elev = -0.15 + rnd() * 0.85;
    const dir = [Math.cos(a) * Math.cos(elev), Math.sin(elev), Math.sin(a) * Math.cos(elev)];
    const origin = surfacePoint(l, dir, 0.94);
    b.ribbon({
      origin,
      yaw: Math.atan2(dir[2], dir[0]) + (rnd() - 0.5) * 0.5,
      elevation: 0.45 + rnd() * 0.45,
      droop: 0.45 + rnd() * 0.5,
      length: 0.15 + rnd() * 0.08,
      width: 0.045 + rnd() * 0.015,
      segments: 2,
      mat: matName,
      colorBase: mix('#55A340', '#77BA4B', rnd()),
      colorTip: mix('#98CB5A', '#B6DB6E', rnd()),
      shape: 'leaf',
    });
  }
  return rnd;
}

const BUSH_LOBES = [
  { c: [0.0, 0.40, 0.0], r: 0.34, s: [1.04, 0.94, 1.04], low: '#3B8838', high: '#77BA4B' },
  { c: [-0.26, 0.33, 0.06], r: 0.28, s: [0.97, 0.95, 0.97], low: '#3E8B3A', high: '#6FB548' },
  { c: [0.26, 0.34, -0.04], r: 0.28, s: [0.97, 0.95, 0.97], low: '#3E8B3A', high: '#7CBC4D' },
  { c: [0.05, 0.31, 0.26], r: 0.25, s: [0.98, 0.95, 0.94], low: '#469340', high: '#86C251' },
  { c: [-0.05, 0.33, -0.25], r: 0.26, s: [0.98, 0.95, 0.94], low: '#3A853A', high: '#63AE44' },
  { c: [0.0, 0.60, -0.02], r: 0.24, s: [1.05, 0.95, 1.0], low: '#55A340', high: '#98CB5A' },
];
const BUSH_ACCENTS = [
  { c: [-0.41, 0.52, 0.14], r: 0.17, low: '#6FB548', high: '#A6D466' },
  { c: [0.40, 0.54, 0.10], r: 0.16, low: '#6FB548', high: '#B6DB6E' },
  { c: [0.10, 0.72, 0.12], r: 0.15, low: '#77BA4B', high: '#B6DB6E' },
];

// bush.glb — rounded leafy shrub ~0.9 m tall, ~1.1 m wide.
function buildBush(b) {
  buildShrubBase(b, {
    matName: 'HMBushLeaf',
    leafBase: '#B6DB6E',
    lobes: BUSH_LOBES,
    accents: BUSH_ACCENTS,
    sprigCount: 10,
    groundSprigCount: 7,
    seed: 3101,
  });
  b.ground();
}

// flower-bush.glb — the same rounded shrub dressed with 15 bright blossoms and
// 5 buds (pink / white / yellow / peach), ~1.0 m tall.
const FB_LOBES = [
  { c: [0.0, 0.43, 0.0], r: 0.36, s: [1.04, 0.94, 1.04], low: '#3B8838', high: '#77BA4B' },
  { c: [-0.26, 0.36, 0.05], r: 0.285, s: [0.97, 0.95, 0.97], low: '#3E8B3A', high: '#6FB548' },
  { c: [0.26, 0.37, -0.05], r: 0.285, s: [0.97, 0.95, 0.97], low: '#3E8B3A', high: '#7CBC4D' },
  { c: [0.06, 0.33, 0.25], r: 0.26, s: [0.98, 0.95, 0.94], low: '#469340', high: '#86C251' },
  { c: [-0.05, 0.36, -0.25], r: 0.27, s: [0.98, 0.95, 0.94], low: '#3A853A', high: '#63AE44' },
  { c: [0.0, 0.64, -0.02], r: 0.26, s: [1.05, 0.95, 1.0], low: '#55A340', high: '#98CB5A' },
];
const FB_ACCENTS = [
  { c: [-0.40, 0.56, 0.13], r: 0.18, low: '#6FB548', high: '#A6D466' },
  { c: [0.39, 0.58, 0.10], r: 0.18, low: '#6FB548', high: '#B6DB6E' },
  { c: [0.09, 0.78, 0.11], r: 0.17, low: '#77BA4B', high: '#B6DB6E' },
  { c: [-0.10, 0.50, -0.38], r: 0.16, low: '#63AE44', high: '#98CB5A' },
];

function buildFlowerBush(b) {
  buildShrubBase(b, {
    matName: 'HMFlowerBushLeaf',
    leafBase: '#B6DB6E',
    lobes: FB_LOBES,
    accents: FB_ACCENTS,
    sprigCount: 10,
    groundSprigCount: 8,
    seed: 3701,
  });
  b.material('HMFlowerBushBlossom', '#FFFFFF', { roughness: 0.62, doubleSided: true });
  const petals = {
    pink: { base: '#FF9DBF', tip: '#FFD3E0' },
    white: { base: '#FFF7EA', tip: '#FFFFFF' },
    yellow: { base: '#FFD04E', tip: '#FFE89A' },
    peach: { base: '#FFB88A', tip: '#FFD9BD' },
  };
  const blossoms = [
    { lobe: 0, dir: [0.15, 0.0, 1.0], color: 'pink', r: 0.072, phase: 0.2 },
    { lobe: 0, dir: [-0.55, 0.25, 0.80], color: 'white', r: 0.064, phase: 0.6 },
    { lobe: 0, dir: [0.75, 0.10, 0.65], color: 'yellow', r: 0.064, phase: 0.1 },
    { lobe: 1, dir: [-0.82, 0.15, 0.55], color: 'pink', r: 0.070, phase: 0.4 },
    { lobe: 1, dir: [-0.60, -0.20, 0.78], color: 'white', r: 0.060, phase: 0.8 },
    { lobe: 2, dir: [0.86, 0.12, 0.50], color: 'pink', r: 0.070, phase: 0.0 },
    { lobe: 2, dir: [0.60, -0.15, 0.78], color: 'yellow', r: 0.062, phase: 0.5 },
    { lobe: 3, dir: [0.45, 0.10, 0.88], color: 'pink', r: 0.068, phase: 0.3 },
    { lobe: 3, dir: [-0.50, 0.20, 0.84], color: 'peach', r: 0.064, phase: 0.7 },
    { lobe: 4, dir: [-0.40, 0.10, -0.90], color: 'white', r: 0.060, phase: 0.2 },
    { lobe: 4, dir: [0.55, 0.25, -0.80], color: 'pink', r: 0.062, phase: 0.6 },
    { lobe: 5, dir: [0.20, 0.70, 0.68], color: 'pink', r: 0.062, phase: 0.9 },
    { lobe: 5, dir: [-0.75, 0.55, 0.35], color: 'white', r: 0.058, phase: 0.3 },
    { lobe: 1, dir: [-0.95, 0.05, 0.25], color: 'yellow', r: 0.062, phase: 0.0 },
    { lobe: 2, dir: [0.95, 0.05, 0.20], color: 'white', r: 0.060, phase: 0.5 },
  ];
  for (const bl of blossoms) {
    const lobe = FB_LOBES[bl.lobe];
    const d = nrm(bl.dir);
    const p = surfacePoint(lobe, d, 1.0);
    const normal = nrm([d[0] * 0.80, d[1] * 0.80 + 0.65, d[2] * 0.80]);
    const pal = petals[bl.color];
    addFlower(b, {
      center: [p[0] + normal[0] * 0.008, p[1] + normal[1] * 0.008, p[2] + normal[2] * 0.008],
      normal,
      radius: bl.r,
      petals: 5,
      petalWidth: 0.38,
      petalMat: 'HMFlowerBushBlossom',
      petalColor: pal.base,
      petalTipColor: pal.tip,
      centerColor: '#FFC23C',
      centerDark: '#F0A93B',
      centerRadius: 0.018,
      phase: bl.phase,
    });
  }
  // A few unopened buds.
  const buds = [
    { lobe: 0, dir: [0.45, 0.35, 0.82], color: '#FFA1BF', dark: '#E8799E' },
    { lobe: 1, dir: [-0.45, 0.45, 0.78], color: '#FFD04E', dark: '#E8B23A' },
    { lobe: 2, dir: [0.50, 0.42, 0.76], color: '#FFA1BF', dark: '#E8799E' },
    { lobe: 3, dir: [0.15, 0.55, 0.82], color: '#FFF7EA', dark: '#EFE0C8' },
    { lobe: 4, dir: [0.10, 0.55, -0.83], color: '#FFA1BF', dark: '#E8799E' },
    { lobe: 5, dir: [0.55, 0.62, 0.56], color: '#FFF7EA', dark: '#EFE0C8' },
  ];
  for (const bd of buds) {
    const lobe = FB_LOBES[bd.lobe];
    const d = nrm(bd.dir);
    const p = surfacePoint(lobe, d, 1.0);
    addBud(b, {
      center: [p[0] + d[0] * 0.025, p[1] + 0.025, p[2] + d[2] * 0.025],
      mat: 'HMFlowerBushBlossom',
      color: bd.color,
      dark: bd.dark,
      radius: 0.026,
    });
  }
  b.ground();
}

// ===========================================================================
// flowers.glb — small mixed white/yellow/pink clump, 15 blossoms, one material
// ===========================================================================

function buildFlowers(b) {
  b.material('HMFlowerClump', '#FFFFFF', { roughness: 0.72, doubleSided: true });
  const rnd = rng(9301);
  const petals = {
    white: { base: '#FFF7EA', tip: '#FFFFFF', center: '#FFD34E', dark: '#F5B33C' },
    yellow: { base: '#FFC93F', tip: '#FFE485', center: '#F5A93A', dark: '#E08F2E' },
    pink: { base: '#FF94B8', tip: '#FFD3E1', center: '#FFD34E', dark: '#F5B33C' },
  };
  const order = ['white', 'yellow', 'pink', 'white', 'yellow', 'pink', 'white', 'yellow', 'pink', 'white', 'pink', 'yellow', 'white', 'pink', 'yellow'];
  for (let i = 0; i < order.length; i++) {
    const a = (i / order.length) * TAU + (rnd() - 0.5) * 0.5;
    const off = 0.010 + rnd() * 0.055;
    const base = [Math.cos(a) * off, 0, Math.sin(a) * off];
    const lean = 0.020 + rnd() * 0.060;
    const height = 0.20 + rnd() * 0.12;
    const top = [base[0] + Math.cos(a) * lean, height, base[2] + Math.sin(a) * lean];
    b.tube({
      a: base,
      b: [top[0], top[1] - 0.008, top[2]],
      rA: 0.008,
      rB: 0.006,
      sides: 3,
      mat: 'HMFlowerClump',
      colorA: '#4E8C3A',
      colorB: '#7FBA50',
    });
    const pal = petals[order[i]];
    const tilt = 0.18 + rnd() * 0.40;
    const n = nrm([Math.cos(a) * tilt, 1, Math.sin(a) * tilt]);
    addFlower(b, {
      center: top,
      normal: n,
      radius: 0.034 + rnd() * 0.018,
      petals: 5,
      petalWidth: 0.42,
      petalMat: 'HMFlowerClump',
      petalColor: pal.base,
      petalTipColor: pal.tip,
      centerColor: pal.center,
      centerDark: pal.dark,
      centerRadius: 0.013,
      phase: rnd() * TAU,
    });
  }
  // A few unopened buds at varied heights.
  const budSpots = [
    { a: 0.4, off: 0.07, h: 0.22, color: '#FFB3CB', dark: '#E8799E' },
    { a: 2.6, off: 0.05, h: 0.18, color: '#FFF3E2', dark: '#E8D6B8' },
    { a: 4.3, off: 0.08, h: 0.25, color: '#FFDD7A', dark: '#E8B23A' },
  ];
  for (const s of budSpots) {
    const p0 = [Math.cos(s.a) * s.off, 0, Math.sin(s.a) * s.off];
    const p1 = [p0[0] + Math.cos(s.a) * 0.03, s.h, p0[2] + Math.sin(s.a) * 0.03];
    b.tube({ a: p0, b: p1, rA: 0.007, rB: 0.005, sides: 3, mat: 'HMFlowerClump', colorA: '#4E8C3A', colorB: '#7FBA50' });
    addBud(b, { center: [p1[0], p1[1] + 0.02, p1[2]], mat: 'HMFlowerClump', color: s.color, dark: s.dark, radius: 0.022 });
  }
  // A few small leaves at the base.
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU + 0.8 + (rnd() - 0.5) * 0.4;
    const off = 0.015 + rnd() * 0.045;
    b.ribbon({
      origin: [Math.cos(a) * off, 0, Math.sin(a) * off],
      yaw: a + (rnd() - 0.5) * 0.4,
      elevation: 0.60 + rnd() * 0.4,
      droop: 0.45 + rnd() * 0.4,
      length: 0.10 + rnd() * 0.06,
      width: 0.036 + rnd() * 0.012,
      segments: 2,
      mat: 'HMFlowerClump',
      colorBase: mix('#4E8C3A', '#69A945', rnd()),
      colorTip: mix('#86C251', '#A6D466', rnd()),
      shape: 'leaf',
    });
  }
  b.ground();
}

// ===========================================================================
// Rock
// ===========================================================================

function buildRock(b) {
  b.material('HMRock', '#D6CBB6', { roughness: 0.93 });
  const palette = ['#8D8069', '#9D917B', '#B0A48D', '#C6BBA5'];
  const rockColor = ({ normal, index }) => {
    const h = Math.sin(index * 12.9898 + normal[0] * 7.1 + normal[2] * 3.3) * 0.5 + 0.5;
    const t = clamp01(0.34 + 0.43 * normal[1] + (h - 0.5) * 0.55);
    return mix(palette[0], palette[3], t);
  };
  // Main faceted boulder with its base flattened onto y = 0.
  b.ico({
    center: [0, 0.25, 0],
    radius: 1,
    scale: [0.39, 0.36, 0.38],
    subdiv: 2,
    jitter: 0.15,
    seed: 50,
    yaw: 0.5,
    mat: 'HMRock',
    smooth: false,
    clipBelow: 0.0,
    faceColor: rockColor,
  });
  // A smaller fused companion chunk on the shoulder.
  b.ico({
    center: [0.20, 0.34, -0.10],
    radius: 1,
    scale: [0.155, 0.145, 0.15],
    subdiv: 1,
    jitter: 0.18,
    seed: 91,
    yaw: 1.2,
    mat: 'HMRock',
    smooth: false,
    faceColor: rockColor,
  });
  b.ground();
}

// ===========================================================================
// Mushroom cluster
// ===========================================================================

function addMushroom(b, { x, z, stemH, capR, capH, stemR, seed, spots }) {
  const rnd = rng(seed);
  // Cream stem, flared at the ground and at the cap.
  b.lathe({
    base: [x, 0, z],
    profile: [
      [stemR * 1.5, 0.0], [stemR * 1.22, 0.015], [stemR * 0.95, 0.05], [stemR * 0.85, stemH * 0.55],
      [stemR * 0.95, stemH * 0.92], [stemR * 1.1, stemH],
    ],
    sides: 8,
    mat: 'HMMushroomCream',
    colorFn: (p) => mix('#E3D0AE', '#FFF9EC', clamp01(0.2 + 0.8 * (p[1] / stemH))),
  });
  // Rounded red cap with a continuous underside that sweeps out to the rim.
  b.lathe({
    base: [x, stemH, z],
    profile: [
      [capR * 0.26, capH * 0.085], [capR * 0.66, capH * 0.03], [capR * 0.96, 0.0], [capR * 1.04, capH * 0.20],
      [capR * 0.98, capH * 0.46], [capR * 0.78, capH * 0.72], [capR * 0.48, capH * 0.90],
      [capR * 0.16, capH * 0.985], [0.0, capH],
    ],
    sides: 10,
    mat: 'HMMushroomCap',
    colorFn: (p, n) =>
      mix('#B8382A', '#E95841', clamp01(0.15 + 0.75 * ((p[1] - stemH) / capH))),
  });
  // Re-tint brighter toward the crown with a second pass? One continuous
  // gradient is enough; add cream spots on the dome.
  const rings = [
    [0.22, 0.94], [0.42, 0.86], [0.58, 0.76], [0.72, 0.62], [0.84, 0.44],
  ];
  for (let i = 0; i < spots; i++) {
    const ring = rings[Math.floor(rnd() * rings.length)];
    const a = rnd() * TAU;
    const fr = ring[0] + (rnd() - 0.5) * 0.10;
    const fy = ring[1] + (rnd() - 0.5) * 0.08;
    const sr = capR * (0.15 + rnd() * 0.10);
    b.ico({
      center: [x + Math.cos(a) * capR * fr, stemH + capH * fy + sr * 0.10, z + Math.sin(a) * capR * fr],
      radius: sr,
      scale: [1, 0.30, 1],
      subdiv: 0,
      jitter: 0.16,
      seed: seed + 20 + i,
      yaw: rnd() * TAU,
      mat: 'HMMushroomCream',
      smooth: true,
      color: (p, n) => mix('#F2E3C6', '#FFF9EC', clamp01(0.5 + 0.5 * n[1])),
    });
  }
}

function buildMushroom(b) {
  b.material('HMMushroomCap', '#FF8A6E', { roughness: 0.46 });
  b.material('HMMushroomCream', '#FFF9EC', { roughness: 0.84 });
  b.material('HMMushroomGrass', '#9BD166', { roughness: 0.86, doubleSided: true });
  addMushroom(b, { x: 0.0, z: 0.0, stemH: 0.185, capR: 0.185, capH: 0.135, stemR: 0.045, seed: 1101, spots: 6 });
  addMushroom(b, { x: 0.20, z: -0.05, stemH: 0.120, capR: 0.115, capH: 0.085, stemR: 0.030, seed: 1201, spots: 4 });
  addMushroom(b, { x: -0.15, z: 0.10, stemH: 0.078, capR: 0.078, capH: 0.060, stemR: 0.022, seed: 1301, spots: 2 });
  // A few grass blades at the foot of the cluster.
  const rnd = rng(1401);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + 0.5 + (rnd() - 0.5) * 0.4;
    const off = 0.05 + rnd() * 0.09;
    b.ribbon({
      origin: [Math.cos(a) * off, 0, Math.sin(a) * off],
      yaw: a + (rnd() - 0.5) * 0.4,
      elevation: 1.28 + rnd() * 0.16,
      droop: 0.40 + rnd() * 0.3,
      length: 0.10 + rnd() * 0.07,
      width: 0.013 + rnd() * 0.006,
      segments: 2,
      mat: 'HMMushroomGrass',
      colorBase: '#4C8C3A',
      colorTip: '#8FC557',
      shape: 'grass',
    });
  }
  b.ground();
}

// ===========================================================================
// Optional: reeds and lilypad
// ===========================================================================

function buildReeds(b) {
  b.material('HMReedLeaf', '#BCD97A', { roughness: 0.87, doubleSided: true });
  b.material('HMReedHead', '#C4915C', { roughness: 0.9 });
  const rnd = rng(2101);
  // Long arching leaves.
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU + 0.4 + (rnd() - 0.5) * 0.35;
    const off = 0.02 + rnd() * 0.07;
    b.ribbon({
      origin: [Math.cos(a) * off, 0, Math.sin(a) * off],
      yaw: a + (rnd() - 0.5) * 0.25,
      elevation: 1.30 + rnd() * 0.16,
      droop: 0.55 + rnd() * 0.45,
      length: 0.62 + rnd() * 0.30,
      width: 0.019 + rnd() * 0.009,
      segments: 4,
      mat: 'HMReedLeaf',
      colorBase: mix('#3F8A46', '#5CA24F', rnd()),
      colorTip: mix('#8FBE62', '#BCD97A', rnd()),
      shape: 'grass',
    });
  }
  // Cattail stalks with warm brown cylindrical heads.
  const count = 6;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU + 0.9 + (rnd() - 0.5) * 0.45;
    const off = 0.02 + rnd() * 0.06;
    const base = [Math.cos(a) * off, 0, Math.sin(a) * off];
    const lean = 0.02 + rnd() * 0.07;
    const h = 0.92 + rnd() * 0.14;
    const top = [base[0] + Math.cos(a) * lean, h, base[2] + Math.sin(a) * lean];
    b.tube({
      a: base,
      b: top,
      rA: 0.011,
      rB: 0.007,
      sides: 4,
      mat: 'HMReedLeaf',
      colorA: '#5CA24F',
      colorB: '#A8CE6E',
    });
    b.ico({
      center: [top[0], top[1] - 0.045, top[2]],
      radius: 0.034,
      scale: [1, 3.6, 1],
      subdiv: 1,
      jitter: 0.08,
      seed: 2200 + i,
      mat: 'HMReedHead',
      smooth: true,
      color: (p, n) => mix('#7E5636', '#C4915C', clamp01(0.42 + 0.58 * n[1])),
    });
  }
  b.ground();
}

function addLilyPad(b, { cx, cz, radius, phase, y = 0.012 }) {
  const segs = 16;
  const notch = 0.42;
  const a0 = phase + notch / 2;
  const span = TAU - notch;
  const center = [cx, y + 0.012, cz];
  const inner = [];
  const outer = [];
  for (let i = 0; i <= segs; i++) {
    const a = a0 + (i / segs) * span;
    inner.push([cx + Math.cos(a) * radius * 0.52, y + 0.022, cz + Math.sin(a) * radius * 0.52]);
    outer.push([cx + Math.cos(a) * radius, y, cz + Math.sin(a) * radius]);
  }
  const up = [0, 1, 0];
  const col = (p) => {
    const r = Math.hypot(p[0] - cx, p[2] - cz) / radius;
    return b._ratio('HMLilyPad', mix('#A6D87E', '#3F8A46', clamp01(Math.pow(r, 1.3))));
  };
  const cCenter = b._ratio('HMLilyPad', '#B4DD86');
  for (let i = 0; i < segs; i++) {
    b._tri('HMLilyPad', center, inner[i + 1], inner[i], {
      normals: [up, up, up],
      colors: [cCenter, col(inner[i + 1]), col(inner[i])],
    });
    const ci = col(inner[i]);
    const ci2 = col(inner[i + 1]);
    const co = col(outer[i]);
    const co2 = col(outer[i + 1]);
    b._tri('HMLilyPad', inner[i], inner[i + 1], outer[i + 1], { normals: [up, up, up], colors: [ci, ci2, co2] });
    b._tri('HMLilyPad', inner[i], outer[i + 1], outer[i], { normals: [up, up, up], colors: [ci, co2, co] });
  }
}

function buildLilypad(b) {
  b.material('HMLilyPad', '#B4DD86', { roughness: 0.58, doubleSided: true });
  b.material('HMLotus', '#FFFFFF', { roughness: 0.66, doubleSided: true });
  addLilyPad(b, { cx: -0.19, cz: -0.05, radius: 0.27, phase: 0.4 });
  addLilyPad(b, { cx: 0.20, cz: 0.10, radius: 0.23, phase: 2.4 });
  addLilyPad(b, { cx: -0.02, cz: 0.25, radius: 0.17, phase: 4.4, y: 0.018 });
  // One lotus flower rising from the right-hand pad.
  const lx = 0.20;
  const lz = 0.10;
  b.tube({
    a: [lx, 0.03, lz],
    b: [lx, 0.085, lz],
    rA: 0.009,
    rB: 0.007,
    sides: 3,
    mat: 'HMLilyPad',
    color: '#5CA24F',
  });
  addFlower(b, {
    center: [lx, 0.095, lz],
    normal: [0.10, 1, 0.06],
    radius: 0.085,
    petals: 8,
    petalWidth: 0.30,
    petalMat: 'HMLotus',
    petalColor: '#FFA6C4',
    petalTipColor: '#FFE0EC',
    centerColor: '#FFD45E',
    centerDark: '#E8AE3A',
    centerRadius: 0.022,
    phase: 0.2,
    cup: 0.12,
  });
  b.ground();
}

// ===========================================================================
// Asset catalogue + manifest
// ===========================================================================

export const ASSETS = [
  {
    id: 'grass-tuft',
    file: 'grass-tuft.glb',
    node: 'HMGrassTuft',
    name: 'Meadow grass tuft',
    description:
      'Short, dense meadow clump: 11 curved blades with darker roots and sunlit lime tips in one vertex-coloured, double-sided material. Built for heavy instancing.',
    usage: 'Primary ground cover; GPU-instance by the thousand with random yaw and 0.8-1.25 scale.',
    tags: ['grass', 'meadow', 'instanced', 'ground-cover'],
    budget: { triangles: [20, 80], maxBytes: 30720 },
    instancing: {
      recommended: true,
      drawCalls: 1,
      primitives: 1,
      textures: 0,
      blades: 11,
      originAtBase: true,
      note: 'One primitive + one material, no textures, 55 triangles. Safe to merge with InstancedMesh / a GPU instance buffer; per-instance yaw hides repetition.',
    },
    build: (b) => buildGrassTuft(b, 'a'),
  },
  {
    id: 'grass-tuft-b',
    file: 'grass-tuft-b.glb',
    node: 'HMGrassTuftB',
    name: 'Meadow grass tuft (variant B)',
    description:
      'Slightly more upright companion clump: 10 curved blades, warmer yellow-green tips, 50 triangles, one vertex-coloured material.',
    usage: 'Second instancing variant mixed with grass-tuft to break repetition.',
    tags: ['grass', 'meadow', 'instanced', 'variant'],
    budget: { triangles: [20, 80], maxBytes: 30720 },
    instancing: {
      recommended: true,
      drawCalls: 1,
      primitives: 1,
      textures: 0,
      blades: 10,
      originAtBase: true,
      note: 'One primitive + one material, no textures, 50 triangles.',
    },
    build: (b) => buildGrassTuft(b, 'b'),
  },
  {
    id: 'grass-tall',
    file: 'grass-tall.glb',
    node: 'HMWildGrass',
    name: 'Tall wild grass clump',
    description:
      'Edge-of-field wild grass: 14 long arching green blades plus 9 slender stalks carrying warm gold seed heads. Two materials, vertex-coloured, no textures.',
    usage: 'Field borders, fence lines and pond edges; scatter sparsely around the short meadow tufts.',
    tags: ['grass', 'wild', 'field-edge', 'seed-heads'],
    budget: { triangles: [120, 300], maxBytes: 1048576 },
    build: buildGrassTall,
  },
  {
    id: 'oak',
    file: 'oak.glb',
    node: 'HMOak',
    name: 'Orchard oak',
    description:
      'Friendly rounded orchard tree: thick warm-brown flared trunk with root buttresses, four chunky rounded canopy lobes, four sunlit puffs, glossy red-orange apples with stems and a few leaves, two fallen apples and fallen leaves.',
    usage: 'Hero orchard tree and mid-ground landmark; rotate around Y for variety.',
    tags: ['tree', 'orchard', 'broadleaf', 'apples', 'hero'],
    budget: { triangles: [1500, 5000], maxBytes: 1048576 },
    build: buildOak,
  },
  {
    id: 'pine',
    file: 'pine.glb',
    node: 'HMPine',
    name: 'Soft pine',
    description:
      'Optional softer stylized conifer: warm trunk, four rounded scalloped foliage tiers in bright sage greens, a crown knob and five small pinecones.',
    usage: 'Background tree and evergreen contrast to the oak; optional second tree variant.',
    tags: ['tree', 'conifer', 'optional'],
    budget: { triangles: [0, 4000], maxBytes: 1048576 },
    build: buildPine,
  },
  {
    id: 'bush',
    file: 'bush.glb',
    node: 'HMBush',
    name: 'Rounded leafy bush',
    description:
      'Rounded leafy shrub built from six smooth green lobes, three sunlit puffs, leafy surface sprigs, a ground-hugging leaf skirt and three short woody stems.',
    usage: 'Orchard rows, path borders and filler around trees and rocks.',
    tags: ['shrub', 'foliage', 'border'],
    budget: { triangles: [0, 5000], maxBytes: 1048576 },
    build: buildBush,
  },
  {
    id: 'flower-bush',
    file: 'flower-bush.glb',
    node: 'HMFlowerBush',
    name: 'Flowering shrub',
    description:
      'Lush rounded shrub dressed with 15 five-petal blossoms (pink, white, yellow, peach) with golden centres and six unopened buds.',
    usage: 'Colour accent along paths, orchard corners and cottage gardens.',
    tags: ['shrub', 'flowers', 'colour-accent'],
    budget: { triangles: [0, 5000], maxBytes: 1048576 },
    build: buildFlowerBush,
  },
  {
    id: 'flowers',
    file: 'flowers.glb',
    node: 'HMFlowers',
    name: 'Mixed flower clump',
    description:
      'Small instanced detail clump: 15 five-petal blossoms (5 white, 5 yellow, 5 pink) with golden centres, three buds and ground leaves. Single vertex-coloured material.',
    usage: 'Instance among short grass for meadow colour; mix with grass tufts.',
    tags: ['flowers', 'meadow', 'instanced', 'detail'],
    budget: { triangles: [0, 1000], maxBytes: 1048576 },
    instancing: {
      recommended: true,
      drawCalls: 1,
      primitives: 1,
      textures: 0,
      originAtBase: true,
      note: 'One material + one primitive, no textures; cheap enough to instance alongside grass.',
    },
    build: buildFlowers,
  },
  {
    id: 'rock',
    file: 'rock.glb',
    node: 'HMRock',
    name: 'Warm grey boulder',
    description:
      'Faceted warm-grey boulder with a flattened base and a smaller fused companion chunk, shaded with per-facet warm grey vertex colours.',
    usage: 'Meadow and path-side scatter, pond edges and garden borders.',
    tags: ['rock', 'boulder', 'faceted'],
    budget: { triangles: [0, 5000], maxBytes: 1048576 },
    build: buildRock,
  },
  {
    id: 'mushroom',
    file: 'mushroom.glb',
    node: 'HMMushroom',
    name: 'Red mushroom cluster',
    description:
      'Cluster of three rounded red-capped mushrooms with cream stems, cream dots and a few grass blades at the foot. Smooth capped surfaces with glossy red material.',
    usage: 'Shade-dappled detail near tree roots, bushes and rocks; small scale accent.',
    tags: ['mushroom', 'cluster', 'detail'],
    budget: { triangles: [0, 5000], maxBytes: 1048576 },
    build: buildMushroom,
  },
  {
    id: 'reeds',
    file: 'reeds.glb',
    node: 'HMReeds',
    name: 'Cattail reeds',
    description:
      'Optional pond-edge clump: long arching green reed leaves plus six slender stalks with warm brown cattail heads.',
    usage: 'Pond, stream and marsh edges; pair with lilypad.',
    tags: ['reeds', 'cattail', 'water-edge', 'optional'],
    budget: { triangles: [0, 5000], maxBytes: 1048576 },
    build: buildReeds,
  },
  {
    id: 'lilypad',
    file: 'lilypad.glb',
    node: 'HMLilypad',
    name: 'Lilypad cluster with lotus',
    description:
      'Optional water-surface cluster: three notched lilypads with raised centres and one pink eight-petal lotus with a golden centre. Flat, low-profile geometry with origin at water level.',
    usage: 'Scatter on pond surfaces; the base sits at y = 0 (place at water height).',
    tags: ['lilypad', 'lotus', 'water', 'optional'],
    budget: { triangles: [0, 5000], maxBytes: 1048576 },
    build: buildLilypad,
  },
];

const REQUIRED_IDS = ['grass-tuft', 'grass-tall', 'oak', 'bush', 'flower-bush', 'flowers', 'rock', 'mushroom'];

function manifestFor(statsById) {
  const assets = ASSETS.map((def) => {
    const s = statsById.get(def.id);
    return {
      id: def.id,
      file: def.file,
      name: def.name,
      description: def.description,
      usage: def.usage,
      tags: def.tags,
      original: true,
      license: 'CC0-1.0',
      licenseNote: COMMON_LICENSE_NOTE,
      generator: `${GENERATOR} (pure Node.js glTF 2.0, deterministic)`,
      node: def.node,
      dimensions: s.dimensions,
      bounds: s.bounds,
      footprintRadius: s.footprintRadius,
      triangles: s.triangles,
      vertices: s.vertices,
      indices: s.indices,
      primitives: s.primitives,
      materials: s.materials,
      materialCount: s.materials.length,
      textures: 0,
      vertexColors: true,
      bytes: s.bytes,
      sha256: s.sha256,
      budget: {
        trianglesMin: def.budget.triangles[0],
        trianglesMax: def.budget.triangles[1],
        maxBytes: def.budget.maxBytes,
      },
      ...(def.instancing ? { instancing: def.instancing } : {}),
    };
  });
  const total = assets.reduce(
    (acc, a) => {
      acc.files += 1;
      acc.bytes += a.bytes;
      acc.triangles += a.triangles;
      acc.vertices += a.vertices;
      return acc;
    },
    { files: 0, bytes: 0, triangles: 0, vertices: 0 },
  );
  const required = REQUIRED_IDS.map((id) => {
    if (!assets.some((a) => a.id === id)) throw new Error(`required asset missing from catalogue: ${id}`);
    return id;
  });
  const optional = assets.filter((a) => !required.includes(a.id)).map((a) => a.id);
  return {
    schema: 'creaton.world-assets.hm-nature/1',
    pack: {
      id: 'creaton-world-assets-hm-nature',
      branch: 'gameframework',
      title: 'Creaton meadow pack — original cozy nature',
      summary:
        'A bright, rounded, Harvest-Moon-inspired meadow set made entirely from original procedural geometry: instancing-first short and tall grass, a friendly apple orchard oak, a soft pine, rounded bushes and flowering shrubs, mixed flowers, a faceted warm-grey boulder, a red mushroom cluster, plus optional reeds and a lilypad cluster.',
      generatorDir: 'scripts/world-assets/hm-nature/',
      assetsDir: 'gameweb/public/world-assets/hm/nature/',
      previewsDir: 'gameweb/public/world-assets/hm/previews/nature/',
      generatorCommand: 'bash scripts/world-assets/hm-nature/run.sh',
      files: total.files,
      bytes: total.bytes,
      triangles: total.triangles,
      vertices: total.vertices,
      required,
      optional,
    },
    provenance: {
      original: true,
      summary:
        'All geometry, vertex colours and materials in this pack are original procedural work generated by the script below. No third-party models, textures, scans, or assets from Harvest Moon / Story of Seasons or any other game were copied, extracted, converted or downloaded.',
      inspiration:
        'Style direction only: bright saturated greens, warm browns, rounded chunky silhouettes, friendly orchard motifs and a cozy low-poly farm-sim mood. The designs and generator code are original.',
    },
    license: {
      id: 'CC0-1.0',
      name: 'CC0 1.0 Universal (CC0 1.0) Public Domain Dedication',
      url: 'https://creativecommons.org/publicdomain/zero/1.0/',
      note: 'The generated GLBs and manifest are dedicated to the public domain. See LICENSE.txt in this folder.',
    },
    conventions: {
      units: 'metres',
      up: '+Y (glTF right-handed)',
      origin: 'centre of the base; the lowest vertex sits at y = 0 after ground() snapping',
      dimensions: 'width = X extent, height = Y extent, depth = Z extent; all measured from decoded vertex positions',
      bounds: 'glTF-space min/max; X/Z are not re-centred after growth, so slightly asymmetric plants record asymmetric bounds',
      footprintRadius: 'largest horizontal distance sqrt(x^2 + z^2) of any vertex from the origin; conservative circular footprint',
      materials: 'metallic-roughness, metallic 0, one primitive per material, no textures/images/UVs, no extensions',
      vertexColors:
        'all geometry carries linear COLOR_0 (VEC4) as a tint against a bright baseColorFactor. A viewer that ignores COLOR_0 still shows the bright base colour; compliant viewers show the full gradient.',
      doubleSided: 'grass blades, flowers/petals and pine needles are double-sided; solid trunks, lobes, rocks and stems are single-sided',
      transforms: 'one root node + one mesh per GLB, identity transform; yaw/scale/instancing is the host\'s job',
      collision: 'none embedded; use footprintRadius for a conservative circular footprint',
    },
    tooling: {
      generator: 'pure Node.js ESM glTF 2.0 writer in scripts/world-assets/hm-nature/lib/gltf.mjs (no npm dependencies)',
      preview: 'Baku 0.7.5 / Blender 5.3 EEVEE — optional, previews the generated GLBs by import; not needed to build assets',
      validation: 'scripts/world-assets/hm-nature/validate.mjs (structural + budget + manifest checks, no dependencies)',
      optionalKhronosValidator: 'scripts/world-assets/hm-nature/validate-khronos.mjs when gltf-validator is installed (see README)',
    },
    limits: {
      maxTrianglesPerAsset: 5000,
      maxBytesPerAsset: 1048576,
      grassTuftTriangles: [20, 80],
      grassTuftMaxBytes: 30720,
      grassTuftHeight: [0.25, 0.45],
      grassTuftWidth: [0.25, 0.45],
      grassTallTriangles: [120, 300],
      grassTallHeight: [0.6, 0.9],
      oakHeight: [3.0, 4.5],
      oakWidth: [2.5, 3.8],
      oakTriangles: [1500, 5000],
      pineHeight: [3.5, 5.0],
      pineMaxTriangles: 4000,
      bushHeight: [0.7, 1.0],
      bushWidth: [0.85, 1.25],
      flowerBushMaxTriangles: 5000,
      flowersHeight: [0.25, 0.4],
      rockHeight: [0.6, 0.9],
      rockWidth: [0.6, 1.0],
      mushroomHeight: [0.2, 0.35],
      maxYMinAbs: 0.00001,
    },
    assets,
  };
}

// ===========================================================================
// CLI
// ===========================================================================

function parseArgs(argv) {
  const out = { out: DEFAULT_OUT, manifest: null };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') out.out = resolve(argv[++i]);
    else if (a === '--manifest') out.manifest = resolve(argv[++i]);
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/world-assets/hm-nature/assets.mjs [--out <dir>] [--manifest <file>]');
      process.exit(0);
    } else throw new Error(`unknown argument: ${a}`);
  }
  out.manifest ??= resolve(out.out, 'manifest.json');
  return out;
}

function main() {
  const args = parseArgs(process.argv);
  mkdirSync(args.out, { recursive: true });
  const statsById = new Map();
  const rows = [];
  for (const def of ASSETS) {
    const b = new Builder();
    def.build(b);
    const file = resolve(args.out, def.file);
    const stats = writeGlb(file, b, { name: def.node, title: def.name });
    statsById.set(def.id, stats);
    rows.push({ id: def.id, ...stats });
  }
  const manifest = manifestFor(statsById);
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  writeFileSync(args.manifest, manifestBytes);
  // Human-readable summary for the build log.
  console.log(`HM nature pack → ${args.out}`);
  console.log(
    ['asset', 'tris', 'verts', 'bytes', 'W×H×D (m)', 'mat'].join('\t'),
  );
  for (const r of rows) {
    console.log(
      [
        r.id,
        r.triangles,
        r.vertices,
        r.bytes,
        `${r.dimensions.width.toFixed(2)}×${r.dimensions.height.toFixed(2)}×${r.dimensions.depth.toFixed(2)}`,
        r.materials.length,
      ].join('\t'),
    );
  }
  console.log(
    `manifest: ${args.manifest} (${manifestBytes.length} bytes, ${manifest.pack.files} assets, ${manifest.pack.triangles} tris, ${manifest.pack.bytes} GLB bytes)`,
  );
}

main();
