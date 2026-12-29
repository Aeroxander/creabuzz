// Pumpkin — five growth stages.
// A sprawling broad-leaf vine: stage 3 sets a tiny green pumpkin, stage 4 an
// orange one, and stage 5 sports a big ribbed orange pumpkin plus a smaller
// companion, yellow blossoms and a curly tendril.
import { addMound, leafAt, bentTube, flower, blob, rng } from '../lib/crop-kit.js';

const PUMPKIN_PROFILE = [
  [0, 0],
  [0.48, 0.05],
  [0.8, 0.18],
  [0.97, 0.38],
  [1.0, 0.6],
  [0.93, 0.78],
  [0.76, 0.9],
  [0.48, 0.98],
  [0, 1.06],
];

function pumpkin(b, { x = 0, y = 0, z = 0.05, R = 0.2, H = 0.26, seed = 1, young = false, stem = true }) {
  const topZ = blob(b, {
    x,
    y,
    z,
    R,
    H,
    profile: PUMPKIN_PROFILE,
    sides: 12,
    phase: 0.26,
    lobes: 6,
    lobeAmp: 0.085,
    matFn: (band, col) =>
      col % 2 === 0
        ? young
          ? 'HM_PumpkinYoung'
          : 'HM_PumpkinLight'
        : young
          ? 'HM_PumpkinYoungDeep'
          : 'HM_Pumpkin',
    jitter: 0.02,
    seed,
    capBottom: false,
  });
  if (stem) {
    bentTube(b, [[x, y, topZ - 0.025], [x + 0.012, y + 0.004, topZ + 0.055], [x + 0.055, y + 0.02, topZ + 0.1]], {
      rA: R * 0.15,
      rB: R * 0.085,
      sides: 5,
      mat: 'HM_PumpkinStem',
      capStart: false,
    });
  }
  return topZ;
}

// Broad pumpkin leaf on a short petiole, growing outwards from the mound.
function vineLeaf(b, { x, y, z, yaw, len, wid, elev = 0.98, curl = 1.02, mat = 'HM_Leaf', seed = 1 }) {
  // petiole
  bentTube(b, [[x * 0.82, y * 0.82, z - 0.02], [x, y, z]], { rA: 0.014, rB: 0.01, sides: 4, mat: 'HM_Stem', capStart: false, capEnd: false });
  leafAt(b, { x, y, z, yaw, length: len, width: wid, elevation: elev, curl, fold: 0.24, segments: 5, mat });
}

export function buildPumpkin(b, n) {
  const seed = 9900 + n * 47;
  const moundR = [0.2, 0.22, 0.25, 0.28, 0.3][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  // Leaves: [angle, radius of origin, length, width, elevation, curl, material]
  let leaves;
  let runners = [];
  if (n === 1) {
    leaves = [
      { a: 0.4, r: 0.02, z: 0.075, len: 0.15, wid: 0.092, elev: 1.18, curl: 0.7, mat: 'HM_LeafLight' },
      { a: 3.55, r: 0.02, z: 0.07, len: 0.14, wid: 0.088, elev: 1.08, curl: 0.72, mat: 'HM_Leaf' },
    ];
    leaves = leaves.map((l) => ({ ...l, petiole: false }));
  } else if (n === 2) {
    leaves = [0.4, 2.0, 3.6, 5.2].map((a, i) => ({ a, r: 0.045, z: 0.085, len: 0.18, wid: 0.105, elev: i % 2 ? 1.0 : 1.08, curl: 0.82, mat: i % 2 ? 'HM_Leaf' : 'HM_LeafLight' }));
    runners = [[[0, 0, 0.06], [0.11, -0.02, 0.08], [0.17, -0.05, 0.055]]];
  } else if (n === 3) {
    leaves = [0.3, 1.5, 2.7, 3.9, 5.1, 5.9].map((a, i) => ({ a, r: 0.09 + (i % 2) * 0.03, z: 0.09, len: 0.22, wid: 0.125, elev: 0.98 + (i % 2) * 0.07, curl: 1.0, mat: i % 3 === 2 ? 'HM_LeafDeep' : i % 2 ? 'HM_Leaf' : 'HM_LeafLight' }));
    runners = [
      [[0, 0, 0.06], [0.13, -0.04, 0.09], [0.24, -0.1, 0.07], [0.3, -0.14, 0.05]],
      [[0, 0, 0.06], [-0.1, 0.06, 0.09], [-0.2, 0.12, 0.07], [-0.27, 0.16, 0.05]],
    ];
  } else if (n === 4) {
    leaves = [0.25, 1.25, 2.2, 3.1, 4.0, 4.9, 5.75].map((a, i) => ({ a, r: 0.16 + (i % 2) * 0.03, z: 0.09, len: 0.26, wid: 0.14, elev: 0.95 + (i % 2) * 0.06, curl: 1.0, mat: i % 3 === 2 ? 'HM_LeafDeep' : i % 2 ? 'HM_Leaf' : 'HM_LeafLight' }));
    runners = [
      [[0, 0, 0.06], [0.15, -0.04, 0.09], [0.26, -0.09, 0.07], [0.33, -0.13, 0.05]],
      [[0, 0, 0.06], [-0.12, 0.06, 0.09], [-0.22, 0.12, 0.07], [-0.29, 0.16, 0.05]],
    ];
  } else {
    leaves = [0.25, 1.1, 1.9, 2.7, 3.5, 4.2, 4.95, 5.65, 6.05].map((a, i) => ({ a, r: 0.19 + (i % 2) * 0.035, z: 0.095, len: 0.3, wid: 0.16, elev: 0.94 + (i % 2) * 0.08, curl: 1.02, mat: i % 3 === 2 ? 'HM_LeafDeep' : i % 2 ? 'HM_Leaf' : 'HM_LeafLight' }));
    runners = [
      [[0, 0, 0.06], [0.16, -0.02, 0.095], [0.28, 0.05, 0.075], [0.36, 0.1, 0.05]],
      [[0, 0, 0.06], [-0.15, 0.04, 0.095], [-0.27, 0.1, 0.075], [-0.34, 0.14, 0.05]],
    ];
  }

  for (const pts of runners) bentTube(b, pts, { rA: 0.018, rB: 0.007, sides: 5, mat: 'HM_Stem', capStart: false });

  for (let i = 0; i < leaves.length; i++) {
    const s = leaves[i];
    const x = Math.cos(s.a) * s.r;
    const y = Math.sin(s.a) * s.r;
    if (s.petiole === false) {
      leafAt(b, { x, y, z: s.z, yaw: s.a + 0.1, length: s.len, width: s.wid, elevation: s.elev, curl: s.curl, fold: 0.24, segments: 5, mat: s.mat });
    } else {
      vineLeaf(b, { x, y, z: s.z, yaw: s.a + (i % 2 ? 0.16 : -0.12), len: s.len, wid: s.wid, elev: s.elev, curl: s.curl, mat: s.mat, seed: seed + i });
    }
  }

  // Pumpkins.
  if (n === 3) {
    pumpkin(b, { x: 0.02, y: -0.01, z: 0.052, R: 0.07, H: 0.09, seed: seed + 5, young: true });
  } else if (n === 4) {
    pumpkin(b, { x: 0.02, y: -0.02, z: 0.048, R: 0.15, H: 0.2, seed: seed + 5, young: false });
    pumpkin(b, { x: -0.2, y: 0.1, z: 0.05, R: 0.07, H: 0.09, seed: seed + 6, young: true });
  } else if (n === 5) {
    pumpkin(b, { x: 0.02, y: -0.02, z: 0.04, R: 0.29, H: 0.38, seed: seed + 5, young: false });
    pumpkin(b, { x: -0.25, y: 0.11, z: 0.045, R: 0.16, H: 0.22, seed: seed + 6, young: false });
  }

  // Tendril: a little curled green spiral near the front.
  if (n >= 4) {
    const s = n === 4 ? 0.85 : 1;
    bentTube(b, [[0.26 * s, -0.14 * s, 0.07], [0.33 * s, -0.08 * s, 0.17 * s], [0.28 * s, 0.0, 0.23 * s], [0.2 * s, -0.05 * s, 0.27 * s]], {
      rA: 0.009,
      rB: 0.004,
      sides: 4,
      mat: 'HM_Stem',
      capStart: false,
      capEnd: false,
    });
  }

  // Yellow-orange blossoms.
  const flowers = {
    4: [{ x: 0.13, y: -0.2, z: 0.15, from: [0.12, -0.1, 0.08] }],
    5: [
      { x: 0.16, y: -0.26, z: 0.17, from: [0.14, -0.12, 0.08] },
      { x: -0.17, y: -0.18, z: 0.16, from: [-0.14, -0.08, 0.08] },
    ],
  }[n] || [];
  for (let i = 0; i < flowers.length; i++) {
    const f = flowers[i];
    bentTube(b, [f.from, [(f.from[0] + f.x) / 2, (f.from[1] + f.y) / 2, f.z - 0.02], [f.x, f.y, f.z - 0.01]], {
      rA: 0.009,
      rB: 0.007,
      sides: 4,
      mat: 'HM_Stem',
      capStart: false,
      capEnd: false,
    });
    flower(b, { x: f.x, y: f.y, z: f.z, radius: 0.07, petals: 6, petalMat: 'HM_FlowerYellow', centerMat: 'HM_FlowerCenter', yaw: i * 1.2 + 0.3, tilt: 0.5, seed: seed + 200 + i, centerRadius: 0.02 });
  }
}
