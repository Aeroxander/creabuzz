// Moondrop (optional flower extra) — five growth stages.
// Arching stems carry drooping blue bell blossoms above a leafy base.
import { addMound, leafAt, bentTube, rosette, blob, rng, TAU } from '../lib/crop-kit.js';

const BELL_PROFILE = [
  [0.58, 0],
  [1.0, 0.07],
  [0.97, 0.28],
  [0.74, 0.54],
  [0.44, 0.78],
  [0.26, 0.94],
  [0, 1.0],
];
const BELL_BANDS = ['HM_MoonBlueDeep', 'HM_MoonBlue', 'HM_MoonBlueLight', 'HM_MoonBlue', 'HM_MoonBlue', 'HM_MoonBlueDeep'];

function bell(b, { x, y, topZ, R, H, seed = 1 }) {
  blob(b, {
    x,
    y,
    z: topZ - H,
    R,
    H,
    profile: BELL_PROFILE,
    sides: 8,
    phase: 0.3,
    mats: BELL_BANDS,
    capBottom: true,
    capTop: true,
    jitter: 0.02,
    seed,
  });
  // Little yellow stamen showing under the open skirt.
  b.ico({ center: [x, y, topZ - H - 0.006], radius: R * 0.2, scale: [1, 1, 1.5], mat: 'HM_MoonCenter', subdiv: 0, seed: seed + 1 });
  // Green calyx at the top where the stem joins.
  b.ico({ center: [x, y, topZ + 0.004], radius: R * 0.3, scale: [1.2, 1.2, 0.6], mat: 'HM_Leaf', subdiv: 0, seed: seed + 2 });
}

// Closed bud: an elongated blue teardrop with green sepals.
function bud(b, { x, y, z, R, seed = 1 }) {
  b.ico({ center: [x, y, z], radius: R, scale: [0.8, 0.8, 1.45], mat: 'HM_MoonBlue', subdiv: 1, jitter: 0.04, seed });
  b.ico({ center: [x, y, z - R * 0.9], radius: R * 0.55, scale: [1.2, 1.2, 0.8], mat: 'HM_Leaf', subdiv: 0, seed: seed + 1 });
}

// Arching stem from the crown to (dx, dy, topZ) where a bell/bud hangs.
function archingStem(b, { dx, dy, topZ, baseZ = 0.07, seed = 1 }) {
  const pts = [
    [dx * 0.06, dy * 0.06, baseZ],
    [dx * 0.2, dy * 0.2, baseZ + (topZ - baseZ) * 0.55],
    [dx * 0.62, dy * 0.62, topZ + 0.035],
    [dx, dy, topZ],
  ];
  bentTube(b, pts, { rA: 0.014, rB: 0.007, sides: 5, mat: 'HM_Stem', capStart: false });
}

export function buildMoondrop(b, n) {
  const seed = 16100 + n * 79;
  const moundR = [0.2, 0.22, 0.24, 0.26, 0.28][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  // Leafy base.
  if (n === 1) {
    leafAt(b, { x: 0.01, y: 0, z: 0.065, yaw: 0.35, length: 0.14, width: 0.065, elevation: 1.25, curl: 0.62, fold: 0.2, segments: 4, mat: 'HM_LeafLight' });
    leafAt(b, { x: -0.01, y: 0.01, z: 0.06, yaw: 3.5, length: 0.13, width: 0.06, elevation: 1.15, curl: 0.62, fold: 0.2, segments: 4, mat: 'HM_Leaf' });
    return;
  }
  const leafCount = [0, 4, 5, 6, 7][n - 1];
  const leafLen = [0, 0.2, 0.22, 0.24, 0.26][n - 1];
  if (n >= 3) {
    bentTube(b, [[0, 0, 0.04], [0.005, 0.003, 0.085], [-0.004, 0.003, 0.12]], { rA: 0.016, rB: 0.01, sides: 5, mat: 'HM_Stem', capStart: false, capEnd: false });
  }
  rosette(b, {
    z: n >= 3 ? 0.1 : 0.07,
    count: leafCount,
    yaw0: 0.35,
    length: leafLen,
    width: 0.075,
    elevation: 1.18,
    curl: 0.7,
    fold: 0.22,
    segments: 4,
    mats: ['HM_Leaf', 'HM_LeafLight', 'HM_LeafDeep'],
    outerMat: 'HM_LeafDeep',
    seed: seed + 5,
  });

  // Stems: [angle, tip radius, topZ, kind]
  const stems = {
    3: [{ a: 0.6, r: 0.14, topZ: 0.31, kind: 'bud', R: 0.026 }],
    4: [
      { a: 0.0, r: 0.2, topZ: 0.38, kind: 'bell', R: 0.055, H: 0.1 },
      { a: 2.4, r: 0.17, topZ: 0.35, kind: 'bud', R: 0.027 },
    ],
    5: [
      { a: -0.45, r: 0.24, topZ: 0.43, kind: 'bell', R: 0.07, H: 0.12 },
      { a: 1.5, r: 0.2, topZ: 0.4, kind: 'bell', R: 0.06, H: 0.105 },
      { a: 3.2, r: 0.22, topZ: 0.41, kind: 'bell', R: 0.062, H: 0.11 },
    ],
  }[n] || [];
  for (let i = 0; i < stems.length; i++) {
    const s = stems[i];
    const dx = Math.cos(s.a) * s.r;
    const dy = Math.sin(s.a) * s.r;
    archingStem(b, { dx, dy, topZ: s.topZ, baseZ: n >= 3 ? 0.1 : 0.07, seed: seed + i });
    if (s.kind === 'bell') bell(b, { x: dx, y: dy, topZ: s.topZ, R: s.R, H: s.H, seed: seed + 30 + i });
    else bud(b, { x: dx, y: dy, z: s.topZ + 0.022, R: s.R, seed: seed + 30 + i });
  }
}
