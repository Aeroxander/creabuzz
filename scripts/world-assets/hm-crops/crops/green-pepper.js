// Green Pepper — five growth stages.
// A bushy plant with glossy, lobed green bell peppers hanging from curved
// stems. Small white star flowers appear from stage 3; two small peppers form
// at stage 4 and three full bell peppers at stage 5.
import { addMound, leafAt, bentTube, flower, calyx, blob } from '../lib/crop-kit.js';

const PEPPER_PROFILE = [
  [0, 0],
  [0.38, 0.025],
  [0.66, 0.1],
  [0.88, 0.24],
  [1.0, 0.44],
  [1.0, 0.62],
  [0.95, 0.79],
  [0.82, 0.92],
  [0.58, 0.99],
  [0, 1.0],
];

function pepperFruit(b, { x, y, topZ, R, H, attach, seed = 1, red = false }) {
  blob(b, {
    x,
    y,
    z: topZ - H,
    R,
    H,
    profile: PEPPER_PROFILE,
    sides: 12,
    phase: 0.3,
    lobes: 4,
    lobeAmp: 0.1,
    matFn: (band, col) => {
      const k = col % 3;
      return k === 0 ? 'HM_PepperDeep' : k === 1 ? 'HM_Pepper' : 'HM_PepperLight';
    },
    jitter: 0.02,
    seed,
  });
  // Star calyx on the shoulder + curved pedicel up to the branch.
  calyx(b, { x, y, z: topZ - 0.008, radius: R * 0.58, points: 5, mat: 'HM_Leaf', droop: 0.25, width: 0.62, seed: seed + 2 });
  bentTube(b, [[x, y, topZ - 0.002], [x + 0.012, y, topZ + 0.04], [(x + attach[0]) / 2, (y + attach[1]) / 2, (topZ + attach[2]) / 2 + 0.03], attach], {
    rA: 0.014,
    rB: 0.009,
    sides: 5,
    mat: 'HM_PepperStem',
    capStart: false,
    capEnd: false,
  });
}

export function buildGreenPepper(b, n) {
  const seed = 15100 + n * 73;
  const moundR = [0.2, 0.22, 0.24, 0.26, 0.28][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  if (n === 1) {
    bentTube(b, [[0, 0, 0.04], [0.005, 0.002, 0.1]], { rA: 0.018, rB: 0.011, sides: 5, mat: 'HM_Stem', capStart: false });
    leafAt(b, { x: 0.005, y: 0.002, z: 0.085, yaw: 0.4, length: 0.13, width: 0.075, elevation: 1.18, curl: 0.7, fold: 0.22, segments: 4, mat: 'HM_LeafLight' });
    leafAt(b, { x: 0, y: 0.004, z: 0.08, yaw: 3.5, length: 0.12, width: 0.07, elevation: 1.08, curl: 0.7, fold: 0.22, segments: 4, mat: 'HM_Leaf' });
    return;
  }

  const stemH = [0, 0.2, 0.38, 0.5, 0.62][n - 1];
  const stemPts = [[0, 0, 0.04], [0.02, 0.01, stemH * 0.42], [-0.02, 0.01, stemH * 0.72], [0.0, 0.02, stemH]];
  bentTube(b, stemPts, { rA: 0.019, rB: 0.011, sides: 5, mat: 'HM_Stem', capStart: false });

  let branches = [];
  let leaves;
  if (n === 2) {
    leaves = [
      { x: -0.01, y: 0.01, z: 0.1, yaw: 2.2, len: 0.15, wid: 0.085, elev: 0.95, curl: 0.82 },
      { x: 0.01, y: 0.015, z: 0.14, yaw: 0.45, len: 0.16, wid: 0.09, elev: 0.9, curl: 0.82 },
      { x: 0.02, y: 0.02, z: 0.17, yaw: 3.6, len: 0.15, wid: 0.085, elev: 0.86, curl: 0.82 },
      { x: -0.02, y: 0.02, z: 0.19, yaw: 1.4, len: 0.14, wid: 0.08, elev: 0.84, curl: 0.82 },
    ];
  } else if (n === 3) {
    branches = [
      [[0.01, 0.01, 0.24], [0.09, 0.02, 0.3], [0.15, 0.02, 0.34]],
      [[-0.01, 0.01, 0.3], [-0.09, 0.02, 0.35], [-0.15, 0.02, 0.38]],
    ];
    leaves = [
      { x: -0.02, y: 0.01, z: 0.13, yaw: 2.3, len: 0.17, wid: 0.095, elev: 0.9, curl: 0.85 },
      { x: 0.02, y: 0.01, z: 0.22, yaw: 0.5, len: 0.19, wid: 0.105, elev: 0.86, curl: 0.85 },
      { x: -0.01, y: 0.02, z: 0.31, yaw: 3.0, len: 0.19, wid: 0.105, elev: 0.82, curl: 0.85 },
      { x: 0.01, y: 0.02, z: 0.36, yaw: 0.8, len: 0.18, wid: 0.1, elev: 0.84, curl: 0.85 },
      { x: 0.09, y: 0.02, z: 0.3, yaw: 1.5, len: 0.17, wid: 0.095, elev: 0.85, curl: 0.85 },
      { x: -0.15, y: 0.02, z: 0.38, yaw: 3.5, len: 0.18, wid: 0.1, elev: 0.8, curl: 0.85 },
    ];
  } else if (n === 4) {
    branches = [
      [[0.02, 0.01, 0.28], [0.11, 0.02, 0.34], [0.17, 0.02, 0.38]],
      [[-0.01, 0.01, 0.38], [-0.11, 0.02, 0.42], [-0.17, 0.02, 0.44]],
      [[0.0, 0.02, 0.46], [0.05, 0.05, 0.54], [0.08, 0.05, 0.56]],
    ];
    leaves = [
      { x: -0.02, y: 0.01, z: 0.14, yaw: 2.3, len: 0.17, wid: 0.095, elev: 0.9, curl: 0.85 },
      { x: 0.02, y: 0.01, z: 0.25, yaw: 0.5, len: 0.2, wid: 0.11, elev: 0.88, curl: 0.85 },
      { x: -0.01, y: 0.01, z: 0.36, yaw: 3.0, len: 0.2, wid: 0.11, elev: 0.84, curl: 0.86 },
      { x: 0.02, y: 0.02, z: 0.46, yaw: 0.7, len: 0.2, wid: 0.11, elev: 0.82, curl: 0.86 },
      { x: 0.0, y: 0.02, z: 0.52, yaw: -1.1, len: 0.19, wid: 0.105, elev: 0.84, curl: 0.85 },
      { x: 0.11, y: 0.02, z: 0.34, yaw: 1.5, len: 0.18, wid: 0.1, elev: 0.86, curl: 0.85 },
      { x: 0.17, y: 0.02, z: 0.38, yaw: -0.4, len: 0.19, wid: 0.105, elev: 0.8, curl: 0.86 },
      { x: -0.17, y: 0.02, z: 0.44, yaw: 3.5, len: 0.19, wid: 0.105, elev: 0.8, curl: 0.86 },
      { x: 0.08, y: 0.05, z: 0.56, yaw: -0.1, len: 0.18, wid: 0.1, elev: 0.84, curl: 0.85 },
    ];
  } else {
    branches = [
      [[0.02, 0.01, 0.28], [0.13, 0.02, 0.36], [0.19, 0.02, 0.42]],
      [[-0.01, 0.01, 0.38], [-0.13, 0.01, 0.46], [-0.19, 0.02, 0.5]],
      [[0.0, 0.02, 0.48], [0.06, 0.06, 0.6], [0.08, 0.06, 0.68]],
    ];
    leaves = [
      { x: -0.02, y: 0.01, z: 0.14, yaw: 2.3, len: 0.17, wid: 0.095, elev: 0.9, curl: 0.85 },
      { x: 0.02, y: 0.01, z: 0.25, yaw: 0.5, len: 0.2, wid: 0.11, elev: 0.88, curl: 0.85 },
      { x: -0.01, y: 0.01, z: 0.37, yaw: 3.0, len: 0.2, wid: 0.11, elev: 0.82, curl: 0.88 },
      { x: 0.02, y: 0.02, z: 0.48, yaw: 0.7, len: 0.2, wid: 0.11, elev: 0.8, curl: 0.88 },
      { x: -0.01, y: 0.02, z: 0.58, yaw: 2.8, len: 0.19, wid: 0.105, elev: 0.78, curl: 0.88 },
      { x: 0.02, y: 0.03, z: 0.64, yaw: -1.1, len: 0.18, wid: 0.1, elev: 0.82, curl: 0.85 },
      { x: 0.13, y: 0.02, z: 0.36, yaw: 1.5, len: 0.18, wid: 0.1, elev: 0.84, curl: 0.85 },
      { x: 0.19, y: 0.02, z: 0.42, yaw: -0.4, len: 0.19, wid: 0.105, elev: 0.8, curl: 0.88 },
      { x: -0.13, y: 0.01, z: 0.46, yaw: 4.3, len: 0.18, wid: 0.1, elev: 0.84, curl: 0.85 },
      { x: -0.19, y: 0.02, z: 0.5, yaw: 3.5, len: 0.19, wid: 0.105, elev: 0.8, curl: 0.88 },
      { x: 0.06, y: 0.06, z: 0.6, yaw: 0.8, len: 0.17, wid: 0.095, elev: 0.82, curl: 0.85 },
      { x: 0.08, y: 0.06, z: 0.68, yaw: -0.1, len: 0.18, wid: 0.1, elev: 0.85, curl: 0.85 },
    ];
  }
  for (const pts of branches) bentTube(b, pts, { rA: 0.012, rB: 0.007, sides: 4, mat: 'HM_Stem', capStart: false });

  for (let i = 0; i < leaves.length; i++) {
    const s = leaves[i];
    leafAt(b, { x: s.x, y: s.y, z: s.z, yaw: s.yaw, length: s.len, width: s.wid, elevation: s.elev, curl: s.curl, fold: 0.22, segments: 5, mat: i % 3 === 2 ? 'HM_LeafDeep' : i % 2 ? 'HM_Leaf' : 'HM_LeafLight' });
  }

  // White star flowers with yellow centres.
  const flowers = {
    3: [{ x: 0.05, y: -0.04, z: 0.46, from: [0.01, 0.03, 0.4] }],
    4: [
      { x: 0.07, y: -0.05, z: 0.64, from: [0.02, 0.03, 0.56] },
      { x: -0.08, y: -0.04, z: 0.62, from: [-0.02, 0.03, 0.56] },
    ],
    5: [
      { x: 0.1, y: -0.05, z: 0.72, from: [0.03, 0.03, 0.64] },
      { x: -0.09, y: -0.04, z: 0.68, from: [-0.02, 0.03, 0.6] },
      { x: 0.16, y: -0.06, z: 0.55, from: [0.13, 0.02, 0.48] },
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
    flower(b, { x: f.x, y: f.y, z: f.z, radius: 0.05, petals: 5, petalMat: 'HM_PepperFlower', centerMat: 'HM_FlowerYellow', yaw: i * 1.3 + 0.4, tilt: 0.42, seed: seed + 300 + i });
  }

  // Bell peppers.
  const fruits = {
    4: [
      { x: 0.17, y: 0.0, topZ: 0.36, R: 0.066, H: 0.13, attach: [0.17, 0.02, 0.39] },
      { x: -0.17, y: 0.02, topZ: 0.42, R: 0.06, H: 0.12, attach: [-0.17, 0.02, 0.47] },
    ],
    5: [
      { x: 0.19, y: -0.02, topZ: 0.41, R: 0.098, H: 0.195, attach: [0.19, 0.02, 0.43] },
      { x: -0.19, y: 0.02, topZ: 0.47, R: 0.088, H: 0.185, attach: [-0.19, 0.02, 0.51] },
      { x: 0.05, y: 0.08, topZ: 0.32, R: 0.075, H: 0.15, attach: [0.0, 0.03, 0.34] },
    ],
  }[n] || [];
  for (let i = 0; i < fruits.length; i++) {
    const f = fruits[i];
    pepperFruit(b, { ...f, seed: seed + 500 + i * 13 });
  }
}
