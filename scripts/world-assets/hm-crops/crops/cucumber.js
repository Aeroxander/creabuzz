// Cucumber — five growth stages.
// A broad-leaf vine that climbs a simple wooden trellis from stage 4 on, with
// yellow blossoms and dark-green striped cucumbers hanging off the vine.
import { addMound, leafAt, bentTube, flower, blob, rng, TAU } from '../lib/crop-kit.js';

function trellis(b, { height, spread = 0.18, y = 0.1 }) {
  for (const sx of [-1, 1]) {
    bentTube(b, [[sx * spread, y, 0], [sx * spread, y, height * 0.55], [sx * (spread - 0.015), y, height]], {
      rA: 0.016,
      rB: 0.013,
      sides: 6,
      mat: 'HM_Wood',
      capStart: false,
    });
  }
  b.tube({ a: [-spread - 0.03, y, height * 0.94], b: [spread + 0.03, y, height * 0.94], rA: 0.014, rB: 0.014, sides: 6, mat: 'HM_Wood' });
  b.tube({ a: [-spread, y, height * 0.42], b: [spread, y, height * 0.42], rA: 0.011, rB: 0.011, sides: 5, mat: 'HM_Wood', capStart: false, capEnd: false });
}

const CUCUMBER_PROFILE = [
  [0, 0],
  [0.35, 0.015],
  [0.72, 0.07],
  [0.94, 0.18],
  [1.0, 0.36],
  [0.99, 0.56],
  [0.95, 0.74],
  [0.84, 0.88],
  [0.62, 0.96],
  [0.3, 0.99],
  [0, 1.0],
];
const RIPE_BANDS = ['HM_CucumberDark', 'HM_Cucumber', 'HM_CucumberLight', 'HM_Cucumber', 'HM_Cucumber', 'HM_CucumberDark', 'HM_Cucumber', 'HM_CucumberLight', 'HM_Cucumber', 'HM_CucumberDark'];
const YOUNG_BANDS = ['HM_CucumberYoung', 'HM_CucumberYoung', 'HM_CucumberLight', 'HM_CucumberYoung', 'HM_CucumberYoung', 'HM_CucumberYoung', 'HM_CucumberLight', 'HM_CucumberYoung', 'HM_CucumberYoung', 'HM_CucumberYoung'];

// Hanging cucumber from attachPoint (vine) down to topZ, body `length` long.
function cucumberFruit(b, { x, y, topZ, length, R, attach, seed = 1, young = false }) {
  blob(b, {
    x,
    y,
    z: topZ - length,
    R,
    H: length,
    profile: CUCUMBER_PROFILE,
    sides: 8,
    phase: 0.2,
    mats: young ? YOUNG_BANDS : RIPE_BANDS,
    jitter: 0.03,
    seed,
  });
  // Pedicel from the vine down to the shoulder.
  bentTube(b, [attach, [x + (attach[0] - x) * 0.35, y + (attach[1] - y) * 0.35, topZ + 0.035], [x, y, topZ - 0.005]], {
    rA: 0.011,
    rB: 0.008,
    sides: 4,
    mat: 'HM_Stem',
    capStart: false,
    capEnd: false,
  });
  // Blossom-end scar: a tiny yellow nub at the tip.
  b.ico({ center: [x, y, topZ - length + 0.004], radius: R * 0.24, scale: [1, 1, 0.7], mat: young ? 'HM_FlowerYellow' : 'HM_PineappleGoldDeep', subdiv: 0, jitter: 0.1, seed: seed + 3 });
}

export function buildCucumber(b, n) {
  const seed = 3300 + n * 23;
  const moundR = [0.2, 0.22, 0.25, 0.27, 0.29][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  const vineH = [0.1, 0.2, 0.4, 0.68, 0.94][n - 1];
  if (n >= 4) trellis(b, { height: n === 4 ? 0.72 : 1.0 });

  // Main vine climbing the trellis (or just a stalk before the trellis appears).
  const mainPts = n >= 4
    ? [[0.02, 0.04, 0.05], [-0.03, 0.06, 0.27], [0.04, 0.085, 0.46], [-0.02, 0.1, 0.62], [0.03, 0.1, vineH]]
    : [[0.02, 0.03, 0.05], [-0.03, 0.04, vineH * 0.4], [0.03, 0.05, vineH * 0.75], [0, 0.05, vineH]];
  bentTube(b, mainPts, { rA: 0.019, rB: 0.009, sides: 5, mat: 'HM_Stem', capStart: false });

  const leafSpecs = [];
  if (n === 1) {
    leafSpecs.push(
      { x: 0.005, y: 0.02, z: 0.1, yaw: 0.4, len: 0.13, wid: 0.07, elev: 1.2, curl: 0.72 },
      { x: 0.005, y: 0.02, z: 0.09, yaw: 3.5, len: 0.12, wid: 0.065, elev: 1.05, curl: 0.72 },
    );
  } else if (n === 2) {
    leafSpecs.push(
      { x: 0, y: 0.03, z: 0.12, yaw: 0.3, len: 0.17, wid: 0.09, elev: 1.05, curl: 0.85 },
      { x: 0, y: 0.03, z: 0.17, yaw: 2.6, len: 0.17, wid: 0.09, elev: 0.95, curl: 0.85 },
      { x: 0.02, y: 0.04, z: 0.2, yaw: 4.4, len: 0.16, wid: 0.085, elev: 0.9, curl: 0.85 },
      { x: -0.01, y: 0.03, z: 0.14, yaw: 1.5, len: 0.15, wid: 0.08, elev: 0.85, curl: 0.8 },
    );
  } else if (n === 3) {
    leafSpecs.push(
      { x: 0.02, y: 0.04, z: 0.16, yaw: 0.5, len: 0.21, wid: 0.11, elev: 0.95, curl: 0.95 },
      { x: -0.01, y: 0.04, z: 0.26, yaw: 2.7, len: 0.21, wid: 0.11, elev: 0.88, curl: 0.95 },
      { x: 0.03, y: 0.05, z: 0.32, yaw: 4.5, len: 0.2, wid: 0.1, elev: 0.85, curl: 0.95 },
      { x: 0.02, y: 0.04, z: 0.38, yaw: 1.3, len: 0.19, wid: 0.1, elev: 0.8, curl: 0.92 },
      { x: -0.01, y: 0.04, z: 0.36, yaw: 3.7, len: 0.18, wid: 0.095, elev: 0.78, curl: 0.9 },
      { x: 0.01, y: 0.035, z: 0.1, yaw: -0.6, len: 0.19, wid: 0.1, elev: 0.72, curl: 0.9 },
    );
    // short ground runner with a leaf
    bentTube(b, [[0.02, 0.03, 0.06], [0.14, -0.07, 0.07], [0.22, -0.12, 0.055]], { rA: 0.012, rB: 0.007, sides: 4, mat: 'HM_Stem', capStart: false });
    leafSpecs.push({ x: 0.17, y: -0.09, z: 0.075, yaw: -0.7, len: 0.18, wid: 0.1, elev: 0.78, curl: 0.9 });
  } else {
    // Stage 4 and 5: vine on the trellis, branches reaching across the frame.
    // Stage 4 is a shorter frame with only small young fruit; stage 5 fills the
    // full trellis and carries three ripe cucumbers.
    const branch = n === 4
      ? [
          [[0.03, 0.08, 0.5], [0.16, 0.07, 0.6], [0.2, 0.06, 0.67]],
          [[-0.02, 0.09, 0.58], [-0.17, 0.07, 0.66], [-0.21, 0.06, 0.7]],
          [[0.0, 0.04, 0.06], [0.14, -0.08, 0.075], [0.22, -0.13, 0.055]],
        ]
      : [
          [[0.03, 0.09, 0.64], [0.17, 0.075, 0.8], [0.2, 0.06, 0.9]],
          [[-0.02, 0.1, 0.78], [-0.18, 0.08, 0.9], [-0.22, 0.06, 0.94]],
          [[0.0, 0.04, 0.06], [0.15, -0.09, 0.08], [0.24, -0.14, 0.055]],
          [[-0.03, 0.05, 0.2], [-0.17, -0.04, 0.09], [-0.25, -0.1, 0.055]],
        ];
    for (const pts of branch) bentTube(b, pts, { rA: 0.013, rB: 0.006, sides: 4, mat: 'HM_Stem', capStart: false });

    const base = n === 4
      ? [
          { x: -0.01, y: 0.06, z: 0.27, yaw: 2.5, len: 0.2, wid: 0.11, elev: 0.85, curl: 1.0 },
          { x: 0.02, y: 0.07, z: 0.36, yaw: 0.4, len: 0.21, wid: 0.115, elev: 0.8, curl: 1.0 },
          { x: 0.03, y: 0.08, z: 0.46, yaw: -1.1, len: 0.22, wid: 0.12, elev: 0.84, curl: 1.02 },
          { x: -0.02, y: 0.09, z: 0.56, yaw: 2.9, len: 0.21, wid: 0.115, elev: 0.82, curl: 1.0 },
          { x: 0.04, y: 0.1, z: 0.66, yaw: 0.15, len: 0.2, wid: 0.11, elev: 0.78, curl: 0.98 },
          { x: 0.03, y: 0.09, z: 0.6, yaw: -2.0, len: 0.18, wid: 0.1, elev: 0.7, curl: 0.95 },
          { x: 0.2, y: 0.06, z: 0.68, yaw: -0.55, len: 0.18, wid: 0.105, elev: 0.76, curl: 0.95 },
          { x: -0.21, y: 0.06, z: 0.7, yaw: 3.65, len: 0.18, wid: 0.105, elev: 0.74, curl: 0.95 },
          { x: 0.22, y: -0.13, z: 0.07, yaw: -0.75, len: 0.19, wid: 0.105, elev: 0.72, curl: 0.9 },
          { x: 0.0, y: 0.05, z: 0.17, yaw: 1.4, len: 0.18, wid: 0.1, elev: 0.75, curl: 0.9 },
        ]
      : [
          { x: -0.01, y: 0.06, z: 0.28, yaw: 2.5, len: 0.22, wid: 0.12, elev: 0.85, curl: 1.0 },
          { x: 0.02, y: 0.07, z: 0.4, yaw: 0.4, len: 0.23, wid: 0.125, elev: 0.8, curl: 1.0 },
          { x: 0.03, y: 0.08, z: 0.52, yaw: -1.1, len: 0.24, wid: 0.13, elev: 0.85, curl: 1.02 },
          { x: -0.02, y: 0.09, z: 0.64, yaw: 2.9, len: 0.23, wid: 0.125, elev: 0.82, curl: 1.0 },
          { x: 0.04, y: 0.1, z: 0.78, yaw: 0.15, len: 0.22, wid: 0.12, elev: 0.78, curl: 0.98 },
          { x: 0.03, y: 0.1, z: 0.89, yaw: 1.25, len: 0.2, wid: 0.11, elev: 0.8, curl: 0.95 },
          { x: 0.03, y: 0.09, z: 0.7, yaw: -2.0, len: 0.2, wid: 0.11, elev: 0.7, curl: 0.95 },
          { x: 0.2, y: 0.06, z: 0.89, yaw: -0.55, len: 0.2, wid: 0.115, elev: 0.78, curl: 0.95 },
          { x: -0.22, y: 0.06, z: 0.92, yaw: 3.65, len: 0.2, wid: 0.115, elev: 0.76, curl: 0.95 },
          { x: 0.24, y: -0.14, z: 0.07, yaw: -0.75, len: 0.2, wid: 0.11, elev: 0.72, curl: 0.9 },
          { x: -0.25, y: -0.1, z: 0.065, yaw: 3.9, len: 0.19, wid: 0.105, elev: 0.7, curl: 0.9 },
          { x: 0.0, y: 0.05, z: 0.2, yaw: 1.4, len: 0.2, wid: 0.11, elev: 0.78, curl: 0.95 },
        ];
    leafSpecs.push(...base);
  }

  for (let i = 0; i < leafSpecs.length; i++) {
    const s = leafSpecs[i];
    const mat = i % 4 === 0 ? 'HM_LeafDeep' : i % 3 === 0 ? 'HM_LeafLight' : 'HM_Leaf';
    leafAt(b, { x: s.x, y: s.y, z: s.z, yaw: s.yaw, length: s.len, width: s.wid, elevation: s.elev, curl: s.curl, fold: 0.22, segments: 5, mat });
  }

  // Yellow blossoms.
  const flowerSpecs = {
    3: [{ x: 0.07, y: -0.02, z: 0.38, from: [0.02, 0.05, 0.36] }],
    4: [
      { x: 0.1, y: -0.04, z: 0.52, from: [0.03, 0.08, 0.46] },
      { x: -0.12, y: -0.02, z: 0.62, from: [-0.02, 0.09, 0.58] },
    ],
    5: [
      { x: 0.1, y: -0.04, z: 0.63, from: [0.03, 0.08, 0.52] },
      { x: -0.13, y: -0.02, z: 0.78, from: [-0.02, 0.1, 0.78] },
      { x: 0.17, y: -0.09, z: 0.36, from: [0.04, 0.04, 0.3] },
    ],
  }[n] || [];
  for (let i = 0; i < flowerSpecs.length; i++) {
    const f = flowerSpecs[i];
    bentTube(b, [f.from, [f.x, f.y, f.z - 0.01]], { rA: 0.007, rB: 0.005, sides: 4, mat: 'HM_Stem', capStart: false, capEnd: false });
    flower(b, { x: f.x, y: f.y, z: f.z, radius: 0.052, petals: 5, petalMat: 'HM_FlowerYellow', centerMat: 'HM_FlowerCenter', yaw: i * 1.1, tilt: 0.35, seed: seed + 60 + i });
  }

  // Hanging cucumbers.
  const fruits = {
    4: [
      { x: 0.13, y: -0.03, topZ: 0.4, length: 0.15, R: 0.028, attach: [0.2, 0.06, 0.67], young: true },
      { x: -0.12, y: -0.01, topZ: 0.33, length: 0.1, R: 0.02, attach: [-0.21, 0.06, 0.7], young: true },
    ],
    5: [
      { x: 0.16, y: -0.03, topZ: 0.72, length: 0.27, R: 0.047, attach: [0.2, 0.06, 0.86], young: false },
      { x: -0.15, y: 0.0, topZ: 0.62, length: 0.24, R: 0.042, attach: [-0.22, 0.06, 0.9], young: false },
      { x: 0.05, y: -0.1, topZ: 0.4, length: 0.19, R: 0.034, attach: [0.03, 0.09, 0.5], young: false },
    ],
  }[n] || [];
  for (let i = 0; i < fruits.length; i++) {
    const f = fruits[i];
    cucumberFruit(b, { ...f, seed: seed + 80 + i * 7 });
  }
}
