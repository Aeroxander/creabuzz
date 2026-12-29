// Toyflower (optional flower extra) — five growth stages.
// Cheerful daisy-like blooms with yellow petals and orange centres on leafy
// stems: a closed bud at stage 3, one open bloom plus a bud at stage 4, and
// three open blooms at stage 5.
import { addMound, leafAt, bentTube, flower, rng } from '../lib/crop-kit.js';

function bud(b, { x, y, z, R, seed = 1 }) {
  // Tight yellow-orange bud cradled by green sepals.
  b.ico({ center: [x, y, z], radius: R, scale: [1, 1, 1.2], mat: 'HM_ToyYellow', subdiv: 0, jitter: 0.06, seed });
  b.ico({ center: [x, y, z - R * 0.85], radius: R * 0.7, scale: [1.25, 1.25, 0.7], mat: 'HM_Leaf', subdiv: 0, seed: seed + 1 });
  b.ico({ center: [x + R * 0.35, y, z - R * 0.9], radius: R * 0.5, scale: [1, 1.2, 0.7], mat: 'HM_LeafDeep', subdiv: 0, seed: seed + 2 });
}

export function buildToyflower(b, n) {
  const seed = 17100 + n * 83;
  const moundR = [0.2, 0.22, 0.24, 0.26, 0.28][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  if (n === 1) {
    leafAt(b, { x: 0.01, y: 0, z: 0.065, yaw: 0.35, length: 0.14, width: 0.08, elevation: 1.2, curl: 0.66, fold: 0.22, segments: 4, mat: 'HM_LeafLight' });
    leafAt(b, { x: -0.01, y: 0.01, z: 0.06, yaw: 3.5, length: 0.13, width: 0.075, elevation: 1.1, curl: 0.68, fold: 0.22, segments: 4, mat: 'HM_Leaf' });
    return;
  }

  const stemH = [0, 0.22, 0.3, 0.38, 0.44][n - 1];
  const stemPts = [[0, 0, 0.04], [0.02, 0.01, stemH * 0.4], [-0.01, 0.02, stemH * 0.72], [0.01, 0.02, stemH]];
  bentTube(b, stemPts, { rA: 0.017, rB: 0.009, sides: 5, mat: 'HM_Stem', capStart: false });

  let branches = [];
  if (n >= 4) {
    branches = [
      [[0.01, 0.01, 0.22], [0.11, 0.02, stemH * 0.8], [0.17, 0.02, stemH * 0.9]],
      [[-0.01, 0.01, 0.26], [-0.11, 0.02, stemH * 0.84], [-0.16, 0.02, stemH * 0.9]],
    ];
    if (n === 5) branches = branches.slice(0, 2);
  }
  for (const pts of branches) bentTube(b, pts, { rA: 0.01, rB: 0.006, sides: 4, mat: 'HM_Stem', capStart: false });

  // Leaves along the lower stems.
  const leaves = n === 2
    ? [0.4, 2.0, 3.6, 5.2].map((yaw, i) => ({ x: Math.cos(yaw) * 0.02, y: Math.sin(yaw) * 0.02, z: 0.075 + (i % 2) * 0.04, yaw, len: 0.17, wid: 0.095, elev: 1.05 - (i % 2) * 0.12, curl: 0.82 }))
    : [
        { x: -0.01, y: 0.01, z: 0.1, yaw: 2.3, len: 0.16, wid: 0.09, elev: 0.98, curl: 0.84 },
        { x: 0.02, y: 0.01, z: 0.17, yaw: 0.5, len: 0.18, wid: 0.1, elev: 0.92, curl: 0.84 },
        { x: -0.02, y: 0.01, z: 0.23, yaw: 3.1, len: 0.18, wid: 0.1, elev: 0.88, curl: 0.84 },
        { x: 0.01, y: 0.02, z: 0.29, yaw: 0.9, len: 0.17, wid: 0.095, elev: 0.86, curl: 0.84 },
        { x: -0.01, y: 0.02, z: 0.34, yaw: 2.7, len: 0.16, wid: 0.09, elev: 0.9, curl: 0.84 },
        { x: 0.1, y: 0.02, z: stemH * 0.78, yaw: 1.6, len: 0.15, wid: 0.085, elev: 0.9, curl: 0.84 },
      ].slice(0, n === 3 ? 4 : n === 4 ? 6 : 6);
  for (let i = 0; i < leaves.length; i++) {
    const s = leaves[i];
    leafAt(b, { x: s.x, y: s.y, z: s.z, yaw: s.yaw, length: s.len, width: s.wid, elevation: s.elev, curl: s.curl, fold: 0.22, segments: 4, mat: i % 2 ? 'HM_Leaf' : 'HM_LeafLight' });
  }

  // Blooms / bud.
  if (n === 3) {
    bud(b, { x: 0.01, y: 0.02, z: stemH + 0.035, R: 0.032, seed: seed + 3 });
  } else if (n === 4) {
    flower(b, { x: 0.01, y: 0.015, z: stemH + 0.03, radius: 0.075, petals: 8, petalMat: 'HM_ToyYellow', centerMat: 'HM_ToyCenter', yaw: 0.3, tilt: 0.42, seed: seed + 3, petalWidth: 0.5, centerRadius: 0.024 });
    bud(b, { x: 0.17, y: 0.02, z: stemH * 0.9 + 0.035, R: 0.028, seed: seed + 4 });
    bud(b, { x: -0.16, y: 0.02, z: stemH * 0.9 + 0.035, R: 0.028, seed: seed + 5 });
  } else if (n === 5) {
    flower(b, { x: 0.01, y: 0.015, z: stemH + 0.035, radius: 0.09, petals: 9, petalMat: 'HM_ToyYellow', centerMat: 'HM_ToyCenter', yaw: 0.3, tilt: 0.42, seed: seed + 3, petalWidth: 0.5, centerRadius: 0.026 });
    flower(b, { x: 0.18, y: 0.02, z: stemH * 0.92 + 0.03, radius: 0.078, petals: 8, petalMat: 'HM_ToyYellow', centerMat: 'HM_ToyCenter', yaw: 0.9, tilt: 0.45, seed: seed + 4, petalWidth: 0.5, centerRadius: 0.023 });
    flower(b, { x: -0.17, y: 0.02, z: stemH * 0.92 + 0.03, radius: 0.078, petals: 8, petalMat: 'HM_ToyYellow', centerMat: 'HM_ToyCenter', yaw: 1.5, tilt: 0.45, seed: seed + 5, petalWidth: 0.5, centerRadius: 0.023 });
  }
}
