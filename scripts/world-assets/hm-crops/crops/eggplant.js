// Eggplant — five growth stages.
// A bushy, big-leafed plant. Violet-white star flowers open at stage 3 and
// glossy purple teardrop fruit with green calyces hang from stage 4 on.
import { addMound, leafAt, bentTube, flower, calyx, blob, rng } from '../lib/crop-kit.js';

const EGG_PROFILE = [
  [0, 0],
  [0.34, 0.02],
  [0.62, 0.08],
  [0.84, 0.2],
  [0.97, 0.38],
  [1.0, 0.56],
  [0.97, 0.72],
  [0.88, 0.86],
  [0.68, 0.95],
  [0.36, 0.99],
  [0, 1.0],
];
const RIPE_BANDS = ['HM_EggplantDeep', 'HM_Eggplant', 'HM_Eggplant', 'HM_EggplantLight', 'HM_EggplantLight', 'HM_Eggplant', 'HM_Eggplant', 'HM_EggplantDeep', 'HM_EggplantDeep', 'HM_EggplantDeep'];
const TURNING_BANDS = ['HM_EggplantYoung', 'HM_EggplantYoung', 'HM_EggplantYoung', 'HM_Eggplant', 'HM_Eggplant', 'HM_Eggplant', 'HM_Eggplant', 'HM_Eggplant', 'HM_EggplantDeep', 'HM_EggplantDeep'];
const YOUNG_BANDS = ['HM_EggplantYoung', 'HM_EggplantYoung', 'HM_EggplantYoung', 'HM_EggplantYoung', 'HM_EggplantYoung', 'HM_EggplantYoung', 'HM_EggplantYoung', 'HM_EggplantYoung', 'HM_EggplantYoung', 'HM_EggplantYoung'];

function eggplantFruit(b, { x, y, topZ, R, H, attach, seed = 1, ripeness = 'ripe' }) {
  const bands = ripeness === 'ripe' ? RIPE_BANDS : ripeness === 'turning' ? TURNING_BANDS : YOUNG_BANDS;
  blob(b, {
    x,
    y,
    z: topZ - H,
    R,
    H,
    profile: EGG_PROFILE,
    sides: 9,
    phase: 0.26,
    mats: bands,
    jitter: 0.025,
    seed,
  });
  // Green star calyx hugging the shoulder.
  calyx(b, { x, y, z: topZ - 0.006, radius: R * 0.95, points: 5, mat: 'HM_EggplantCalyx', droop: 0.52, width: 0.62, seed: seed + 2 });
  // Short curved pedicel from the branch to the calyx.
  bentTube(b, [[x, y, topZ + 0.004], [(x + attach[0]) / 2 + 0.008, (y + attach[1]) / 2, (topZ + attach[2]) / 2 + 0.02], attach], {
    rA: 0.012,
    rB: 0.008,
    sides: 4,
    mat: 'HM_EggplantCalyx',
    capStart: false,
    capEnd: false,
  });
}

export function buildEggplant(b, n) {
  const seed = 11100 + n * 59;
  const moundR = [0.2, 0.22, 0.24, 0.27, 0.29][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  if (n === 1) {
    bentTube(b, [[0, 0, 0.04], [0.005, 0.002, 0.1]], { rA: 0.018, rB: 0.011, sides: 5, mat: 'HM_Stem', capStart: false });
    leafAt(b, { x: 0.005, y: 0.002, z: 0.085, yaw: 0.4, length: 0.13, width: 0.08, elevation: 1.15, curl: 0.7, fold: 0.22, segments: 4, mat: 'HM_LeafLight' });
    leafAt(b, { x: 0, y: 0.004, z: 0.08, yaw: 3.5, length: 0.12, width: 0.075, elevation: 1.05, curl: 0.7, fold: 0.22, segments: 4, mat: 'HM_Leaf' });
    return;
  }

  const stemH = [0, 0.2, 0.4, 0.54, 0.74][n - 1];
  const stemPts = [[0, 0, 0.04], [0.02, 0.01, stemH * 0.4], [-0.03, 0.015, stemH * 0.72], [0.02, 0.02, stemH * 0.94], [-0.02, 0.02, stemH]];
  bentTube(b, stemPts, { rA: 0.022, rB: 0.012, sides: 6, mat: 'HM_Stem', capStart: false });

  let branches;
  let leaves;
  if (n === 2) {
    branches = [];
    leaves = [
      { x: -0.01, y: 0.01, z: 0.1, yaw: 2.2, len: 0.16, wid: 0.1, elev: 0.95, curl: 0.82 },
      { x: 0.01, y: 0.015, z: 0.14, yaw: 0.45, len: 0.17, wid: 0.1, elev: 0.9, curl: 0.82 },
      { x: 0.02, y: 0.02, z: 0.17, yaw: 3.6, len: 0.16, wid: 0.095, elev: 0.86, curl: 0.82 },
      { x: -0.02, y: 0.02, z: 0.19, yaw: 1.4, len: 0.15, wid: 0.09, elev: 0.84, curl: 0.82 },
    ];
  } else if (n === 3) {
    branches = [
      [[0.0, 0.02, 0.24], [0.11, 0.02, 0.32], [0.15, 0.02, 0.36]],
      [[-0.01, 0.02, 0.32], [-0.11, 0.02, 0.4], [-0.15, 0.03, 0.43]],
    ];
    leaves = [
      { x: -0.02, y: 0.01, z: 0.13, yaw: 2.3, len: 0.18, wid: 0.11, elev: 0.9, curl: 0.85 },
      { x: 0.02, y: 0.015, z: 0.22, yaw: 0.5, len: 0.2, wid: 0.12, elev: 0.86, curl: 0.85 },
      { x: -0.02, y: 0.02, z: 0.31, yaw: 3.0, len: 0.2, wid: 0.12, elev: 0.82, curl: 0.85 },
      { x: 0.02, y: 0.02, z: 0.38, yaw: 0.8, len: 0.19, wid: 0.115, elev: 0.84, curl: 0.85 },
      { x: 0.11, y: 0.02, z: 0.32, yaw: 1.6, len: 0.19, wid: 0.115, elev: 0.85, curl: 0.85 },
      { x: 0.15, y: 0.02, z: 0.36, yaw: -0.4, len: 0.2, wid: 0.12, elev: 0.8, curl: 0.85 },
      { x: -0.15, y: 0.03, z: 0.43, yaw: 3.5, len: 0.19, wid: 0.115, elev: 0.8, curl: 0.85 },
    ];
  } else if (n === 4) {
    branches = [
      [[0.01, 0.02, 0.28], [0.13, 0.03, 0.36], [0.18, 0.02, 0.4]],
      [[-0.01, 0.02, 0.38], [-0.14, 0.02, 0.46], [-0.19, 0.03, 0.5]],
      [[0.01, 0.02, 0.46], [0.1, 0.04, 0.55], [0.14, 0.04, 0.58]],
    ];
    leaves = [
      { x: -0.02, y: 0.01, z: 0.14, yaw: 2.3, len: 0.18, wid: 0.11, elev: 0.9, curl: 0.85 },
      { x: 0.02, y: 0.015, z: 0.26, yaw: 0.5, len: 0.21, wid: 0.125, elev: 0.88, curl: 0.85 },
      { x: -0.02, y: 0.02, z: 0.36, yaw: 3.0, len: 0.21, wid: 0.125, elev: 0.84, curl: 0.86 },
      { x: 0.02, y: 0.02, z: 0.46, yaw: 0.7, len: 0.21, wid: 0.125, elev: 0.82, curl: 0.86 },
      { x: -0.02, y: 0.02, z: 0.54, yaw: 2.8, len: 0.2, wid: 0.12, elev: 0.82, curl: 0.85 },
      { x: 0.13, y: 0.03, z: 0.36, yaw: 1.5, len: 0.19, wid: 0.115, elev: 0.86, curl: 0.85 },
      { x: 0.18, y: 0.02, z: 0.4, yaw: -0.4, len: 0.2, wid: 0.12, elev: 0.8, curl: 0.86 },
      { x: -0.19, y: 0.03, z: 0.5, yaw: 3.5, len: 0.2, wid: 0.12, elev: 0.8, curl: 0.86 },
      { x: 0.14, y: 0.04, z: 0.58, yaw: -0.2, len: 0.19, wid: 0.115, elev: 0.82, curl: 0.85 },
      { x: 0.08, y: 0.04, z: 0.54, yaw: 0.9, len: 0.18, wid: 0.11, elev: 0.84, curl: 0.85 },
    ];
  } else {
    branches = [
      [[0.0, 0.02, 0.3], [0.13, 0.03, 0.4], [0.2, 0.02, 0.46]],
      [[-0.01, 0.02, 0.42], [-0.14, 0.02, 0.52], [-0.21, 0.03, 0.58]],
      [[0.01, 0.02, 0.54], [0.12, 0.04, 0.66], [0.17, 0.04, 0.72]],
    ];
    leaves = [
      { x: -0.02, y: 0.01, z: 0.14, yaw: 2.3, len: 0.18, wid: 0.11, elev: 0.9, curl: 0.85 },
      { x: 0.03, y: 0.02, z: 0.26, yaw: 0.5, len: 0.22, wid: 0.13, elev: 0.88, curl: 0.85 },
      { x: -0.01, y: 0.02, z: 0.38, yaw: 3.0, len: 0.22, wid: 0.13, elev: 0.82, curl: 0.88 },
      { x: 0.02, y: 0.02, z: 0.5, yaw: 0.7, len: 0.22, wid: 0.13, elev: 0.8, curl: 0.88 },
      { x: -0.02, y: 0.02, z: 0.6, yaw: 2.8, len: 0.21, wid: 0.125, elev: 0.78, curl: 0.88 },
      { x: 0.02, y: 0.02, z: 0.7, yaw: -1.2, len: 0.2, wid: 0.12, elev: 0.82, curl: 0.85 },
      { x: 0.13, y: 0.03, z: 0.4, yaw: 1.6, len: 0.2, wid: 0.12, elev: 0.86, curl: 0.85 },
      { x: 0.2, y: 0.02, z: 0.46, yaw: -0.4, len: 0.21, wid: 0.125, elev: 0.8, curl: 0.88 },
      { x: -0.14, y: 0.02, z: 0.52, yaw: 4.2, len: 0.2, wid: 0.12, elev: 0.86, curl: 0.85 },
      { x: -0.21, y: 0.03, z: 0.58, yaw: 3.5, len: 0.21, wid: 0.125, elev: 0.8, curl: 0.88 },
      { x: 0.12, y: 0.04, z: 0.66, yaw: 0.9, len: 0.19, wid: 0.115, elev: 0.84, curl: 0.85 },
      { x: 0.17, y: 0.04, z: 0.72, yaw: -0.2, len: 0.2, wid: 0.12, elev: 0.82, curl: 0.85 },
    ];
  }
  for (const pts of branches) bentTube(b, pts, { rA: 0.013, rB: 0.007, sides: 4, mat: 'HM_Stem', capStart: false });

  for (let i = 0; i < leaves.length; i++) {
    const s = leaves[i];
    leafAt(b, { x: s.x, y: s.y, z: s.z, yaw: s.yaw, length: s.len, width: s.wid, elevation: s.elev, curl: s.curl, fold: 0.24, segments: 5, mat: i % 3 === 2 ? 'HM_LeafDeep' : i % 2 ? 'HM_Leaf' : 'HM_LeafLight' });
  }

  // Star-shaped flowers: pale lilac petals with a yellow centre.
  const flowers = {
    3: [{ x: 0.04, y: -0.04, z: 0.44, from: [0.0, 0.03, 0.4] }],
    4: [
      { x: 0.07, y: -0.05, z: 0.62, from: [0.02, 0.03, 0.54] },
      { x: -0.08, y: -0.04, z: 0.66, from: [-0.02, 0.03, 0.58] },
    ],
    5: [
      { x: 0.09, y: -0.06, z: 0.8, from: [0.02, 0.03, 0.7] },
      { x: -0.08, y: -0.05, z: 0.84, from: [-0.02, 0.03, 0.74] },
    ],
  }[n] || [];
  for (let i = 0; i < flowers.length; i++) {
    const f = flowers[i];
    bentTube(b, [f.from, [(f.from[0] + f.x) / 2, (f.from[1] + f.y) / 2, (f.from[2] + f.z) / 2 + 0.03], [f.x, f.y, f.z - 0.008]], {
      rA: 0.007,
      rB: 0.005,
      sides: 4,
      mat: 'HM_Stem',
      capStart: false,
      capEnd: false,
    });
    flower(b, { x: f.x, y: f.y, z: f.z, radius: 0.056, petals: 6, petalMat: 'HM_EggplantFlower', centerMat: 'HM_FlowerCenter', yaw: i * 1.2 + 0.3, tilt: 0.46, seed: seed + 300 + i });
  }

  // Hanging eggplants.
  const fruits = {
    4: [
      { x: 0.18, y: 0.02, topZ: 0.39, R: 0.048, H: 0.16, attach: [0.18, 0.02, 0.4], ripeness: 'turning' },
      { x: -0.17, y: 0.03, topZ: 0.49, R: 0.044, H: 0.15, attach: [-0.19, 0.03, 0.5], ripeness: 'ripe' },
    ],
    5: [
      { x: 0.2, y: 0.02, topZ: 0.45, R: 0.075, H: 0.26, attach: [0.2, 0.02, 0.47], ripeness: 'ripe' },
      { x: -0.21, y: 0.03, topZ: 0.57, R: 0.07, H: 0.24, attach: [-0.21, 0.03, 0.59], ripeness: 'ripe' },
      { x: 0.08, y: -0.06, topZ: 0.32, R: 0.055, H: 0.18, attach: [0.0, 0.03, 0.33], ripeness: 'ripe' },
    ],
  }[n] || [];
  for (let i = 0; i < fruits.length; i++) {
    const f = fruits[i];
    eggplantFruit(b, { ...f, seed: seed + 500 + i * 13 });
  }
}
