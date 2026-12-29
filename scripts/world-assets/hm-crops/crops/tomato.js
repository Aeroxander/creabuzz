// Tomato — five growth stages.
// A staked vine with compound leaves. Yellow star flowers appear at stage 3,
// green/turning fruit at stage 4 and ripe red tomatoes with green calyx stars
// at stage 5. Mature height ~1.3 m on a wooden stake.
import { addMound, leafAt, compoundLeaf, bentTube, flower, calyx, ball, rng } from '../lib/crop-kit.js';

function tomatoFruit(b, { x, y, z, radius, attachZ, seed = 1, mat = 'HM_Tomato' }) {
  ball(b, { x, y, z, radius, mat, scale: [1, 1, 0.92], jitter: 0.025, seed, subdiv: 1 });
  calyx(b, { x, y, z: z + radius * 0.82, radius: radius * 0.72, points: 5, mat: 'HM_Leaf', droop: 0.35, width: 0.5, seed: seed + 2 });
  bentTube(b, [[x, y, z + radius * 0.78], [x + 0.012, y, z + radius + 0.055], [x, y, attachZ]], {
    rA: 0.007,
    rB: 0.006,
    sides: 4,
    mat: 'HM_Stem',
    capStart: false,
    capEnd: false,
  });
}

export function buildTomato(b, n) {
  const seed = 6600 + n * 37;
  const moundR = [0.2, 0.22, 0.24, 0.27, 0.29][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  // Stem + stake heights per stage.
  const stemH = [0.08, 0.2, 0.52, 0.84, 1.26][n - 1];
  const stakeH = [0, 0, 0.58, 0.9, 1.34][n - 1];
  const stakeX = -0.1;
  if (n >= 3) {
    bentTube(b, [[stakeX, 0.075, 0.0], [stakeX - 0.005, 0.075, stakeH * 0.52], [stakeX + 0.01, 0.075, stakeH]], {
      rA: 0.016,
      rB: 0.013,
      sides: 6,
      mat: 'HM_Wood',
      capStart: false,
    });
    // two soft ties from the stake to the stem
    b.tube({ a: [stakeX, 0.07, stakeH * 0.5], b: [0.0, 0.035, stakeH * 0.5], rA: 0.007, rB: 0.007, sides: 4, mat: 'HM_StemDark', capStart: false, capEnd: false });
  }

  if (n === 1) {
    bentTube(b, [[0, 0, 0.04], [0.005, 0.002, 0.1]], { rA: 0.018, rB: 0.011, sides: 5, mat: 'HM_Stem', capStart: false });
    leafAt(b, { x: 0.005, y: 0.002, z: 0.085, yaw: 0.4, length: 0.13, width: 0.065, elevation: 1.15, curl: 0.7, fold: 0.2, segments: 4, mat: 'HM_LeafLight' });
    leafAt(b, { x: 0, y: 0.004, z: 0.08, yaw: 3.5, length: 0.12, width: 0.06, elevation: 1.05, curl: 0.7, fold: 0.2, segments: 4, mat: 'HM_Leaf' });
    return;
  }

  const stemPts = [
    [0, 0, 0.04],
    [-0.02, 0.01, stemH * 0.26],
    [0.03, 0.02, stemH * 0.52],
    [-0.02, 0.02, stemH * 0.76],
    [-0.04, 0.03, stemH],
  ];
  bentTube(b, stemPts, { rA: 0.02, rB: 0.011, sides: 5, mat: 'HM_Stem', capStart: false });

  if (n === 2) {
    const leaves2 = [
      { x: -0.01, y: 0.01, z: 0.11, yaw: 2.2, len: 0.15, wid: 0.08, elev: 0.95, curl: 0.82 },
      { x: 0.01, y: 0.015, z: 0.15, yaw: 0.45, len: 0.16, wid: 0.082, elev: 0.9, curl: 0.82 },
      { x: 0.02, y: 0.02, z: 0.18, yaw: 3.6, len: 0.15, wid: 0.08, elev: 0.86, curl: 0.82 },
      { x: -0.02, y: 0.02, z: 0.2, yaw: 1.4, len: 0.14, wid: 0.075, elev: 0.84, curl: 0.82 },
    ];
    for (let i = 0; i < leaves2.length; i++) {
      const s = leaves2[i];
      compoundLeaf(b, { x: s.x, y: s.y, z: s.z, yaw: s.yaw, length: s.len, width: s.wid, elevation: s.elev, curl: s.curl, pairs: 2, seed: seed + i * 7 });
    }
    return;
  }

  // Branches: fruit hangs from these.
  let branches;
  if (n === 3) {
    branches = [
      [[0.0, 0.02, 0.3], [0.12, 0.01, 0.4], [0.15, 0.02, 0.46]],
      [[-0.01, 0.02, 0.38], [-0.12, 0.03, 0.48], [-0.15, 0.04, 0.52]],
    ];
  } else if (n === 4) {
    branches = [
      [[0.0, 0.02, 0.44], [0.14, 0.0, 0.6], [0.2, 0.02, 0.7]],
      [[-0.02, 0.02, 0.6], [-0.16, 0.04, 0.76], [-0.2, 0.05, 0.82]],
    ];
  } else {
    branches = [
      [[0.02, 0.02, 0.46], [0.15, 0.0, 0.62], [0.21, 0.02, 0.72]],
      [[0.0, 0.02, 0.62], [0.13, 0.04, 0.82], [0.18, 0.05, 0.92]],
      [[-0.02, 0.02, 0.66], [-0.15, 0.04, 0.82], [-0.21, 0.05, 0.94]],
      [[-0.03, 0.03, 0.9], [-0.12, 0.06, 1.04], [-0.1, 0.05, 1.12]],
    ];
  }
  for (const pts of branches) bentTube(b, pts, { rA: 0.012, rB: 0.006, sides: 4, mat: 'HM_Stem', capStart: false });

  // Compound leaves along the stem and branch ends.
  const leaves = n === 3
    ? [
        { x: -0.02, y: 0.02, z: 0.14, yaw: 2.2, len: 0.17, wid: 0.085, elev: 0.9, curl: 0.85 },
        { x: 0.01, y: 0.02, z: 0.24, yaw: 0.5, len: 0.18, wid: 0.09, elev: 0.85, curl: 0.85 },
        { x: 0.03, y: 0.03, z: 0.32, yaw: 2.9, len: 0.18, wid: 0.09, elev: 0.8, curl: 0.85 },
        { x: 0.12, y: 0.01, z: 0.4, yaw: -0.5, len: 0.17, wid: 0.085, elev: 0.8, curl: 0.85 },
        { x: -0.12, y: 0.03, z: 0.48, yaw: 3.4, len: 0.17, wid: 0.085, elev: 0.78, curl: 0.85 },
        { x: 0.0, y: 0.03, z: 0.48, yaw: 0.3, len: 0.16, wid: 0.08, elev: 0.9, curl: 0.85 },
        { x: 0.04, y: 0.02, z: 0.26, yaw: -1.3, len: 0.16, wid: 0.08, elev: 0.75, curl: 0.85 },
      ]
    : n === 4
      ? [
          { x: -0.02, y: 0.01, z: 0.16, yaw: 2.2, len: 0.18, wid: 0.09, elev: 0.9, curl: 0.85 },
          { x: 0.01, y: 0.02, z: 0.28, yaw: 0.4, len: 0.2, wid: 0.1, elev: 0.85, curl: 0.85 },
          { x: 0.03, y: 0.02, z: 0.4, yaw: 2.9, len: 0.2, wid: 0.1, elev: 0.8, curl: 0.85 },
          { x: -0.02, y: 0.02, z: 0.52, yaw: 0.6, len: 0.2, wid: 0.1, elev: 0.82, curl: 0.85 },
          { x: 0.03, y: 0.02, z: 0.64, yaw: -1.2, len: 0.2, wid: 0.1, elev: 0.78, curl: 0.85 },
          { x: -0.02, y: 0.02, z: 0.74, yaw: 2.6, len: 0.19, wid: 0.095, elev: 0.8, curl: 0.85 },
          { x: 0.14, y: 0.0, z: 0.6, yaw: -0.6, len: 0.19, wid: 0.095, elev: 0.78, curl: 0.85 },
          { x: -0.16, y: 0.04, z: 0.78, yaw: 3.3, len: 0.19, wid: 0.095, elev: 0.78, curl: 0.85 },
          { x: 0.2, y: 0.02, z: 0.7, yaw: -0.9, len: 0.18, wid: 0.09, elev: 0.75, curl: 0.85 },
          { x: -0.2, y: 0.05, z: 0.82, yaw: 3.7, len: 0.18, wid: 0.09, elev: 0.75, curl: 0.85 },
          { x: 0.0, y: 0.02, z: 0.42, yaw: 1.5, len: 0.18, wid: 0.09, elev: 0.72, curl: 0.85 },
        ]
      : [
          { x: -0.02, y: 0.01, z: 0.16, yaw: 2.2, len: 0.18, wid: 0.09, elev: 0.9, curl: 0.85 },
          { x: 0.01, y: 0.02, z: 0.3, yaw: 0.4, len: 0.21, wid: 0.1, elev: 0.85, curl: 0.85 },
          { x: 0.03, y: 0.02, z: 0.42, yaw: 2.9, len: 0.21, wid: 0.1, elev: 0.8, curl: 0.85 },
          { x: -0.02, y: 0.02, z: 0.54, yaw: 0.6, len: 0.22, wid: 0.105, elev: 0.82, curl: 0.85 },
          { x: 0.03, y: 0.02, z: 0.68, yaw: -1.2, len: 0.22, wid: 0.105, elev: 0.78, curl: 0.85 },
          { x: -0.02, y: 0.02, z: 0.82, yaw: 2.6, len: 0.21, wid: 0.1, elev: 0.8, curl: 0.85 },
          { x: -0.04, y: 0.03, z: 0.98, yaw: 0.2, len: 0.2, wid: 0.1, elev: 0.85, curl: 0.85 },
          { x: 0.14, y: 0.0, z: 0.62, yaw: -0.6, len: 0.2, wid: 0.1, elev: 0.78, curl: 0.85 },
          { x: -0.16, y: 0.04, z: 0.82, yaw: 3.3, len: 0.2, wid: 0.1, elev: 0.78, curl: 0.85 },
          { x: 0.2, y: 0.02, z: 0.7, yaw: -0.9, len: 0.2, wid: 0.1, elev: 0.75, curl: 0.85 },
          { x: -0.21, y: 0.05, z: 0.94, yaw: 3.8, len: 0.2, wid: 0.1, elev: 0.75, curl: 0.85 },
          { x: 0.13, y: 0.04, z: 0.86, yaw: -0.3, len: 0.2, wid: 0.1, elev: 0.8, curl: 0.85 },
          { x: 0.18, y: 0.05, z: 0.94, yaw: 0.4, len: 0.19, wid: 0.095, elev: 0.82, curl: 0.85 },
          { x: -0.1, y: 0.05, z: 1.12, yaw: 2.6, len: 0.19, wid: 0.095, elev: 0.85, curl: 0.85 },
          { x: -0.03, y: 0.03, z: 1.16, yaw: 0.9, len: 0.2, wid: 0.1, elev: 0.95, curl: 0.8 },
          { x: 0.03, y: 0.03, z: 1.18, yaw: 3.0, len: 0.19, wid: 0.095, elev: 0.9, curl: 0.8 },
        ];
  for (let i = 0; i < leaves.length; i++) {
    const s = leaves[i];
    compoundLeaf(b, {
      x: s.x,
      y: s.y,
      z: s.z,
      yaw: s.yaw,
      length: s.len,
      width: s.wid,
      elevation: s.elev,
      curl: s.curl,
      pairs: 2,
      mat: i % 3 === 0 ? 'HM_LeafDeep' : 'HM_Leaf',
      matSide: i % 2 === 0 ? 'HM_LeafLight' : 'HM_Leaf',
      seed: seed + 100 + i * 7,
    });
  }

  // Yellow star flowers.
  const flowers = {
    3: [{ x: 0.07, y: -0.04, z: 0.54, from: [0.0, 0.03, 0.5] }],
    4: [
      { x: 0.09, y: -0.05, z: 0.8, from: [0.03, 0.03, 0.74] },
      { x: -0.08, y: -0.04, z: 0.86, from: [-0.02, 0.03, 0.8] },
    ],
    5: [
      { x: 0.09, y: -0.06, z: 0.98, from: [0.03, 0.03, 0.9] },
      { x: -0.07, y: -0.05, z: 1.2, from: [-0.04, 0.03, 1.15] },
    ],
  }[n] || [];
  for (let i = 0; i < flowers.length; i++) {
    const f = flowers[i];
    bentTube(b, [f.from, [(f.from[0] + f.x) / 2, (f.from[1] + f.y) / 2, (f.from[2] + f.z) / 2 + 0.035], [f.x, f.y, f.z - 0.008]], {
      rA: 0.007,
      rB: 0.005,
      sides: 4,
      mat: 'HM_Stem',
      capStart: false,
      capEnd: false,
    });
    flower(b, { x: f.x, y: f.y, z: f.z, radius: 0.052, petals: 5, petalMat: 'HM_FlowerYellow', centerMat: 'HM_FlowerCenter', yaw: i * 1.3 + 0.4, tilt: 0.42, seed: seed + 300 + i });
  }

  // Tomatoes.
  const fruits = {
    4: [
      { x: 0.17, y: 0.0, z: 0.62, radius: 0.05, attachZ: 0.7, mat: 'HM_TomatoTurning' },
      { x: -0.18, y: 0.04, z: 0.74, radius: 0.046, attachZ: 0.82, mat: 'HM_TomatoGreen' },
      { x: 0.1, y: 0.02, z: 0.5, radius: 0.034, attachZ: 0.6, mat: 'HM_TomatoGreen' },
    ],
    5: [
      { x: 0.18, y: 0.0, z: 0.6, radius: 0.068, attachZ: 0.72, mat: 'HM_Tomato' },
      { x: 0.14, y: 0.05, z: 0.82, radius: 0.06, attachZ: 0.92, mat: 'HM_Tomato' },
      { x: -0.19, y: 0.04, z: 0.84, radius: 0.064, attachZ: 0.94, mat: 'HM_Tomato' },
      { x: -0.09, y: 0.06, z: 1.02, radius: 0.055, attachZ: 1.12, mat: 'HM_Tomato' },
    ],
  }[n] || [];
  for (let i = 0; i < fruits.length; i++) {
    const f = fruits[i];
    tomatoFruit(b, { ...f, seed: seed + 500 + i * 11 });
  }
}
