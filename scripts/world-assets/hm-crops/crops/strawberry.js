// Strawberry — five growth stages.
// Low trifoliate rosette; white five-petal flowers appear at stage 3, and
// seed-dotted red berries hang beneath the leaves at stages 4-5.
import { addMound, leafAt, bentTube, flower, calyx, blob, speck, rng, TAU } from '../lib/crop-kit.js';

function trifoliate(b, { x, y, z, yaw, length = 0.2, width = 0.1, elev = 0.8, curl = 0.7, seed = 1, mat = 'HM_Leaf', matSide = 'HM_LeafLight' }) {
  const rnd = rng(seed);
  leafAt(b, { x, y, z, yaw, length, width, elevation: elev, curl, fold: 0.2, segments: 4, mat });
  for (const s of [-1, 1]) {
    const a = yaw + s * (0.62 + rnd() * 0.1);
    const len = length * (0.74 + rnd() * 0.12);
    leafAt(b, {
      x: x + Math.cos(yaw) * 0.012,
      y: y + Math.sin(yaw) * 0.012,
      z: z - 0.008,
      yaw: a,
      length: len,
      width: width * 0.84,
      elevation: elev + 0.08,
      curl: curl + 0.08,
      fold: 0.2,
      segments: 4,
      mat: matSide,
    });
  }
}

// Hanging cone-shaped berry: widest at the shoulders under the calyx, tapering
// to a rounded point at the bottom. Ripe / turning / unripe material sets.
const BERRY_PROFILE = [
  [0, 0],
  [0.24, 0.02],
  [0.48, 0.08],
  [0.68, 0.18],
  [0.84, 0.32],
  [0.95, 0.5],
  [1.0, 0.68],
  [0.99, 0.82],
  [0.88, 0.92],
  [0.6, 0.98],
  [0, 1.0],
];
const RIPE_BANDS = ['HM_StrawberryDeep', 'HM_StrawberryDeep', 'HM_Strawberry', 'HM_Strawberry', 'HM_Strawberry', 'HM_Strawberry', 'HM_StrawberryLight', 'HM_Strawberry', 'HM_Strawberry', 'HM_StrawberryDeep'];
const TURNING_BANDS = ['HM_StrawberryTurning', 'HM_StrawberryTurning', 'HM_StrawberryTurning', 'HM_StrawberryTurning', 'HM_StrawberryTurning', 'HM_Strawberry', 'HM_Strawberry', 'HM_Strawberry', 'HM_StrawberryTurning', 'HM_StrawberryTurning'];
const UNRIPE_BANDS = ['HM_StrawberryUnripe', 'HM_StrawberryUnripe', 'HM_StrawberryUnripe', 'HM_StrawberryUnripe', 'HM_StrawberryUnripe', 'HM_PineappleYoung', 'HM_PineappleYoung', 'HM_StrawberryUnripe', 'HM_StrawberryUnripe', 'HM_StrawberryUnripe'];

// Place `count` seed specks on the visible surface of a berry.
function berrySeeds(b, { x, y, topZ, length, R, count = 5, seed = 1 }) {
  const rnd = rng(seed);
  const bottomZ = topZ - length;
  for (let i = 0; i < count; i++) {
    const frac = 0.2 + ((i + 0.5) / count) * 0.58; // along the profile height
    const a = -Math.PI / 2 + (i - (count - 1) / 2) * 0.62 + (rnd() - 0.5) * 0.2; // biased to the front (-Y)
    // interpolate the profile radius at this height fraction
    let rf = 1;
    for (let k = 0; k < BERRY_PROFILE.length - 1; k++) {
      const z0 = BERRY_PROFILE[k][1];
      const z1 = BERRY_PROFILE[k + 1][1];
      if (frac >= z0 && frac <= z1) {
        const t = (frac - z0) / Math.max(1e-6, z1 - z0);
        rf = BERRY_PROFILE[k][0] + (BERRY_PROFILE[k + 1][0] - BERRY_PROFILE[k][0]) * t;
        break;
      }
    }
    const rr = R * rf * 1.02;
    speck(b, {
      x: x + Math.cos(a) * rr,
      y: y + Math.sin(a) * rr,
      z: bottomZ + length * frac,
      radius: R * 0.085,
      mat: 'HM_StrawberrySeed',
      scale: [1.1, 0.85, 0.55],
      yaw: a,
      seed: seed + i,
    });
  }
}

function berry(b, { x, y, topZ, length, R, attach, seed = 1, ripeness = 'ripe', seeds = 5 }) {
  const bands = ripeness === 'ripe' ? RIPE_BANDS : ripeness === 'turning' ? TURNING_BANDS : UNRIPE_BANDS;
  blob(b, {
    x,
    y,
    z: topZ - length,
    R,
    H: length,
    profile: BERRY_PROFILE,
    sides: 8,
    phase: 0.26,
    mats: bands,
    jitter: 0.035,
    seed,
  });
  // Green star calyx hugging the shoulders.
  calyx(b, { x, y, z: topZ - 0.006, radius: R * 0.86, points: 5, mat: 'HM_Leaf', droop: 0.42, width: 0.52, seed: seed + 5 });
  // Arching pedicel from the crown down to the berry.
  bentTube(b, [attach, [(attach[0] + x) / 2 + 0.01, (attach[1] + y) / 2, topZ + 0.07], [x, y, topZ - 0.002]], {
    rA: 0.008,
    rB: 0.006,
    sides: 4,
    mat: 'HM_Stem',
    capStart: false,
    capEnd: false,
  });
  if (ripeness === 'ripe') berrySeeds(b, { x, y, topZ, length, R, count: seeds, seed: seed + 11 });
  else if (ripeness === 'turning') berrySeeds(b, { x, y, topZ, length, R, count: Math.max(2, seeds - 2), seed: seed + 11 });
}

export function buildStrawberry(b, n) {
  const seed = 4400 + n * 29;
  const moundR = [0.2, 0.22, 0.24, 0.26, 0.28][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  let crownZ;
  if (n === 1) {
    crownZ = 0.07;
    leafAt(b, { x: 0.01, y: 0, z: crownZ, yaw: 0.35, length: 0.15, width: 0.065, elevation: 1.25, curl: 0.6, fold: 0.2, segments: 4, mat: 'HM_LeafLight' });
    leafAt(b, { x: -0.01, y: 0.01, z: crownZ - 0.005, yaw: 3.5, length: 0.14, width: 0.06, elevation: 1.15, curl: 0.6, fold: 0.2, segments: 4, mat: 'HM_Leaf' });
  } else if (n === 2) {
    crownZ = 0.1;
    bentTube(b, [[0, 0, 0.04], [0.005, 0.002, crownZ + 0.015]], { rA: 0.014, rB: 0.01, sides: 5, mat: 'HM_Stem', capStart: false, capEnd: false });
    for (let i = 0; i < 4; i++) {
      const yaw = i * (TAU / 4) + 0.45;
      leafAt(b, { x: Math.cos(yaw) * 0.018, y: Math.sin(yaw) * 0.018, z: crownZ, yaw, length: 0.2, width: 0.085, elevation: 1.08 + (i % 2) * 0.08, curl: 0.7, fold: 0.2, segments: 4, mat: i % 2 ? 'HM_Leaf' : 'HM_LeafLight' });
    }
  } else {
    crownZ = [0, 0, 0.12, 0.15, 0.19][n - 1];
    bentTube(b, [[0, 0, 0.04], [0.005, 0.004, crownZ * 0.55], [-0.004, 0.002, crownZ + 0.02]], { rA: 0.018, rB: 0.012, sides: 5, mat: 'HM_Stem', capStart: false, capEnd: false });
    const count = [0, 0, 5, 6, 8][n - 1];
    const leafLen = [0, 0, 0.24, 0.26, 0.27][n - 1];
    const leafWid = [0, 0, 0.095, 0.105, 0.115][n - 1];
    for (let i = 0; i < count; i++) {
      const yaw = i * (TAU / count) + 0.32;
      const outer = i % 3 === 2;
      const elev = (outer ? 0.86 : 1.02) + (i % 2) * 0.06;
      const r0 = 0.025 + (i % 2) * 0.02;
      trifoliate(b, {
        x: Math.cos(yaw) * r0,
        y: Math.sin(yaw) * r0,
        z: crownZ - (outer ? 0.015 : 0),
        yaw,
        length: leafLen * (outer ? 0.86 : 1),
        width: leafWid * (outer ? 0.9 : 1),
        elev,
        curl: 0.78,
        seed: seed + i * 9,
        mat: outer ? 'HM_LeafDeep' : i % 2 ? 'HM_Leaf' : 'HM_LeafLight',
        matSide: i % 2 ? 'HM_LeafLight' : 'HM_Leaf',
      });
    }
  }

  const flowerSpecs = {
    3: [{ x: 0.05, y: -0.03, z: 0.3, from: [0.01, 0, crownZ] }],
    4: [
      { x: 0.09, y: -0.05, z: 0.31, from: [0.02, 0, crownZ] },
      { x: -0.1, y: 0.02, z: 0.29, from: [-0.02, 0.01, crownZ] },
    ],
    5: [
      { x: 0.11, y: -0.06, z: 0.4, from: [0.02, 0, crownZ] },
      { x: -0.12, y: 0.02, z: 0.38, from: [-0.02, 0.01, crownZ] },
      { x: 0.02, y: 0.12, z: 0.37, from: [0, 0.04, crownZ] },
    ],
  }[n] || [];
  for (let i = 0; i < flowerSpecs.length; i++) {
    const f = flowerSpecs[i];
    bentTube(b, [f.from, [(f.from[0] + f.x) / 2, (f.from[1] + f.y) / 2, (f.z + f.from[2]) / 2 + 0.04], [f.x, f.y, f.z - 0.008]], {
      rA: 0.007,
      rB: 0.005,
      sides: 4,
      mat: 'HM_Stem',
      capStart: false,
      capEnd: false,
    });
    flower(b, { x: f.x, y: f.y, z: f.z, radius: 0.05, petals: 5, petalMat: 'HM_FlowerWhite', centerMat: 'HM_FlowerYellow', yaw: i * 1.2, tilt: 0.32, seed: seed + 200 + i });
  }

  const berries = {
    4: [
      { x: 0.1, y: -0.09, topZ: 0.24, length: 0.11, R: 0.042, attach: [0.02, -0.01, crownZ], ripeness: 'turning', seeds: 3 },
      { x: -0.13, y: -0.06, topZ: 0.23, length: 0.09, R: 0.036, attach: [-0.02, 0, crownZ], ripeness: 'unripe', seeds: 2 },
    ],
    5: [
      { x: 0.14, y: -0.11, topZ: 0.32, length: 0.17, R: 0.06, attach: [0.03, -0.01, crownZ], ripeness: 'ripe', seeds: 6 },
      { x: -0.16, y: -0.08, topZ: 0.31, length: 0.16, R: 0.056, attach: [-0.02, 0, crownZ], ripeness: 'ripe', seeds: 5 },
      { x: 0.04, y: -0.2, topZ: 0.28, length: 0.15, R: 0.052, attach: [0.01, -0.03, crownZ], ripeness: 'ripe', seeds: 5 },
      { x: 0.19, y: 0.05, topZ: 0.29, length: 0.13, R: 0.045, attach: [0.03, 0.01, crownZ], ripeness: 'turning', seeds: 2 },
    ],
  }[n] || [];
  for (let i = 0; i < berries.length; i++) {
    const f = berries[i];
    berry(b, { ...f, seed: seed + 400 + i * 13 });
  }
}
