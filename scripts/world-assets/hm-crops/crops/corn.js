// Corn — five growth stages.
// Tall stalks with long arching strap leaves. Stage 3 shows a young tassel,
// stage 4 carries green husked cobs, and stage 5 has two full stalks with
// golden kernel cobs, peeled-back husks and tassels (~1.55 m tall).
import { addMound, bentTube, blob, rng, TAU } from '../lib/crop-kit.js';

function tassel(b, { x, y, z, height = 0.2, count = 7, seed = 1 }) {
  const rnd = rng(seed);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU + rnd() * 0.5;
    const lean = 0.07 + rnd() * 0.1;
    const h = height * (0.72 + rnd() * 0.4);
    b.tube({
      a: [x, y, z],
      b: [x + Math.cos(a) * lean, y + Math.sin(a) * lean, z + h],
      rA: 0.008,
      rB: 0.0015,
      sides: 4,
      mat: 'HM_CornTassel',
      phase: a,
      capStart: false,
      capEnd: false,
    });
  }
  // central spike
  b.tube({ a: [x, y, z], b: [x, y, z + height * 1.1], rA: 0.01, rB: 0.002, sides: 4, mat: 'HM_CornTassel', capStart: false, capEnd: false });
}

const COB_PROFILE = [
  [0, 0],
  [0.45, 0.02],
  [0.8, 0.07],
  [0.97, 0.16],
  [1.0, 0.32],
  [0.99, 0.52],
  [0.94, 0.72],
  [0.8, 0.88],
  [0.52, 0.97],
  [0, 1.0],
];

// Cob at [x, y], baseZ bottom, `length` long. Ripe cobs show golden kernels with
// husk leaves peeled back; `ripe: false` is a fully wrapped green cob.
function cob(b, { x, y, baseZ, length, R, attach, seed = 1, ripe = true, husks = 3 }) {
  const rnd = rng(seed);
  blob(b, {
    x,
    y,
    z: baseZ,
    R,
    H: length,
    profile: COB_PROFILE,
    sides: 8,
    phase: 0.3,
    matFn: ripe
      ? (band, col) => ((band + col) % 2 === 0 ? 'HM_CornKernelLight' : 'HM_CornKernel')
      : (band, col) => ((band + col) % 2 === 0 ? 'HM_CornHusk' : 'HM_CornHuskLight'),
    jitter: 0.03,
    seed,
  });
  // Husk leaves; ripe ones peel outward, unripe ones wrap the cob.
  for (let i = 0; i < husks; i++) {
    const yaw = (i / husks) * TAU + 0.5 + (rnd() - 0.5) * 0.2;
    b.leaf({
      origin: [x + Math.cos(yaw) * R * 0.62, y + Math.sin(yaw) * R * 0.62, baseZ + 0.006],
      yaw,
      elevation: ripe ? 1.04 + (rnd() - 0.5) * 0.1 : 1.34,
      curl: ripe ? 0.86 : 0.22,
      length: length * (ripe ? 0.6 : 1.14),
      width: R * (ripe ? 1.22 : 1.05),
      fold: 0.16,
      segments: 4,
      mat: i % 2 === 0 ? 'HM_CornHusk' : 'HM_CornHuskLight',
    });
  }
  // Pedicel joining the cob to the stalk.
  bentTube(b, [attach, [x + (attach[0] - x) * 0.4, y + (attach[1] - y) * 0.4, baseZ + length * 0.35], [x, y, baseZ + 0.02]], {
    rA: 0.013,
    rB: 0.009,
    sides: 4,
    mat: 'HM_CornStalk',
    capStart: false,
    capEnd: false,
  });
}

function stalkPlant(b, { x, y, baseZ, height, leaves, leafLen, seed, cobs = [], tasselHeight = 0, tasselCount = 7 }) {
  const rnd = rng(seed);
  const pts = [
    [x, y, baseZ],
    [x + 0.02, y + 0.012, baseZ + height * 0.36],
    [x - 0.015, y + 0.02, baseZ + height * 0.68],
    [x + 0.008, y + 0.02, baseZ + height],
  ];
  bentTube(b, pts, { rA: 0.03, rB: 0.014, sides: 6, mat: 'HM_CornStalk', capStart: false });
  const mats = ['HM_Leaf', 'HM_LeafLight', 'HM_LeafDeep', 'HM_Leaf', 'HM_LeafLight'];
  for (let i = 0; i < leaves; i++) {
    const t = 0.3 + (i / Math.max(1, leaves - 1)) * 0.68;
    const z = baseZ + height * t;
    const yaw = i * 2.4 + 0.35 + (rnd() - 0.5) * 0.3;
    const bulge = 0.78 + 0.28 * Math.sin(Math.PI * Math.min(1, t));
    b.leaf({
      origin: [x, y + 0.02, z],
      yaw,
      elevation: 1.08 - 0.12 * t + (rnd() - 0.5) * 0.1,
      curl: 1.32,
      length: leafLen * bulge * (0.9 + rnd() * 0.2),
      width: 0.062 * (0.9 + rnd() * 0.2),
      fold: 0.16,
      segments: 5,
      mat: mats[i % mats.length],
    });
  }
  if (tasselHeight > 0) tassel(b, { x: pts[3][0], y: pts[3][1], z: baseZ + height, height: tasselHeight, count: tasselCount, seed: seed + 50 });
  for (let i = 0; i < cobs.length; i++) {
    const c = cobs[i];
    cob(b, { ...c, seed: seed + 80 + i * 9 });
  }
}

export function buildCorn(b, n) {
  const seed = 7700 + n * 41;
  const moundR = [0.2, 0.22, 0.24, 0.27, 0.29][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });
  const baseZ = 0.045;

  if (n === 1) {
    // Young shoot: three narrow upright blades.
    for (let i = 0; i < 3; i++) {
      const yaw = 0.35 + i * 2.15;
      b.leaf({ origin: [Math.cos(yaw) * 0.015, Math.sin(yaw) * 0.015, 0.065], yaw, elevation: 1.36 - i * 0.05, curl: 0.46, length: 0.16 - i * 0.01, width: 0.036, fold: 0.14, segments: 4, mat: i === 1 ? 'HM_LeafLight' : 'HM_Leaf' });
    }
    return;
  }

  if (n === 2) {
    stalkPlant(b, { x: 0, y: 0, baseZ, height: 0.22, leaves: 4, leafLen: 0.2, seed: seed + 1 });
    return;
  }

  if (n === 3) {
    stalkPlant(b, { x: 0, y: 0, baseZ, height: 0.55, leaves: 6, leafLen: 0.26, seed: seed + 1, tasselHeight: 0.1, tasselCount: 5 });
    // a smaller second shoot at the base
    stalkPlant(b, { x: 0.12, y: 0.06, baseZ, height: 0.24, leaves: 3, leafLen: 0.18, seed: seed + 2 });
    return;
  }

  if (n === 4) {
    stalkPlant(b, {
      x: -0.11,
      y: 0.02,
      baseZ,
      height: 0.82,
      leaves: 7,
      leafLen: 0.28,
      seed: seed + 1,
      tasselHeight: 0.15,
      cobs: [{ x: 0.0, y: -0.09, baseZ: 0.44, length: 0.17, R: 0.038, attach: [-0.1, 0.02, 0.56], ripe: false }],
    });
    stalkPlant(b, { x: 0.14, y: -0.02, baseZ, height: 0.7, leaves: 6, leafLen: 0.25, seed: seed + 2, tasselHeight: 0.12, tasselCount: 6 });
    return;
  }

  // Stage 5: two tall stalks, three golden cobs, full tassels.
  stalkPlant(b, {
    x: -0.11,
    y: 0.02,
    baseZ,
    height: 1.33,
    leaves: 9,
    leafLen: 0.34,
    seed: seed + 1,
    tasselHeight: 0.19,
    cobs: [
      { x: 0.05, y: -0.13, baseZ: 0.66, length: 0.3, R: 0.055, attach: [-0.09, 0.02, 0.84], ripe: true, husks: 2 },
      { x: -0.25, y: 0.03, baseZ: 0.82, length: 0.24, R: 0.046, attach: [-0.12, 0.03, 0.96], ripe: true, husks: 2 },
    ],
  });
  stalkPlant(b, {
    x: 0.14,
    y: -0.02,
    baseZ,
    height: 1.18,
    leaves: 8,
    leafLen: 0.3,
    seed: seed + 2,
    tasselHeight: 0.16,
    cobs: [{ x: 0.29, y: -0.13, baseZ: 0.6, length: 0.26, R: 0.049, attach: [0.15, 0.02, 0.78], ripe: true, husks: 2 }],
  });
}
