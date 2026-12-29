// Cabbage — five growth stages.
// Broad blue-green outer leaves open into a rosette; a pale layered head forms
// in the centre from stage 3 and is cradled by upright wrapper leaves at stages
// 4-5.
import { addMound, leafAt, bentTube, blob, rng, TAU } from '../lib/crop-kit.js';

const HEAD_PROFILE = [
  [0, 0],
  [0.45, 0.03],
  [0.78, 0.1],
  [0.95, 0.22],
  [1.0, 0.38],
  [0.99, 0.56],
  [0.94, 0.72],
  [0.82, 0.86],
  [0.6, 0.95],
  [0.3, 0.99],
  [0, 1.0],
];
const PALE_BANDS = ['HM_CabbageHeadGreen', 'HM_CabbageHeadGreen', 'HM_CabbageHead', 'HM_CabbageHead', 'HM_CabbageHeadLight', 'HM_CabbageHeadLight', 'HM_CabbageHead', 'HM_CabbageHead', 'HM_CabbageHeadGreen', 'HM_CabbageHeadGreen'];
const YOUNG_BANDS = ['HM_CabbageHeadGreen', 'HM_CabbageHeadGreen', 'HM_CabbageHeadGreen', 'HM_CabbageHead', 'HM_CabbageHead', 'HM_CabbageHead', 'HM_CabbageHeadGreen', 'HM_CabbageHeadGreen', 'HM_CabbageHeadGreen', 'HM_CabbageHeadGreen'];

function head(b, { x = 0, y = 0, z, R, H, seed, young = false }) {
  blob(b, {
    x,
    y,
    z,
    R,
    H,
    profile: HEAD_PROFILE,
    sides: 12,
    phase: 0.26,
    mats: young ? YOUNG_BANDS : PALE_BANDS,
    jitter: 0.045,
    seed,
  });
  // A couple of pressed-in wrapper leaf cards on the head so it reads as folded
  // leaves rather than a smooth ball.
  for (let i = 0; i < 3; i++) {
    const yaw = 0.5 + i * (TAU / 3);
    leafAt(b, {
      x: x + Math.cos(yaw) * R * 0.74,
      y: y + Math.sin(yaw) * R * 0.74,
      z: z + H * 0.18,
      yaw,
      length: R * 1.25,
      width: R * 0.8,
      elevation: 1.28,
      curl: 1.0,
      fold: 0.24,
      segments: 4,
      mat: i % 2 === 0 ? 'HM_CabbageHeadGreen' : 'HM_CabbageHead',
    });
  }
}

export function buildCabbage(b, n) {
  const seed = 5500 + n * 31;
  const moundR = [0.2, 0.22, 0.24, 0.27, 0.3][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  if (n === 1) {
    leafAt(b, { x: 0.01, y: 0, z: 0.07, yaw: 0.4, length: 0.15, width: 0.085, elevation: 1.25, curl: 0.6, fold: 0.22, segments: 4, mat: 'HM_CabbageOuter' });
    leafAt(b, { x: -0.01, y: 0.01, z: 0.065, yaw: 3.55, length: 0.14, width: 0.08, elevation: 1.12, curl: 0.62, fold: 0.22, segments: 4, mat: 'HM_Leaf' });
    return;
  }

  const crownZ = n === 2 ? 0.1 : [0, 0, 0.09, 0.1, 0.09][n - 1];
  bentTube(b, [[0, 0, 0.04], [0.006, 0.004, crownZ * 0.55], [-0.004, 0.002, crownZ + 0.02]], { rA: 0.022, rB: 0.016, sides: 6, mat: 'HM_Stem', capStart: false, capEnd: false });

  // Outer rosette leaves.
  const outerCount = [0, 4, 6, 7, 9][n - 1];
  const outerLen = [0, 0.22, 0.28, 0.3, 0.34][n - 1];
  const outerWid = [0, 0.11, 0.13, 0.15, 0.17][n - 1];
  const outerElev = [0, 1.1, 1.08, 1.02, 0.98][n - 1];
  const outerCurl = [0, 0.75, 0.8, 0.95, 1.05][n - 1];
  const rnd = rng(seed + 13);
  for (let i = 0; i < outerCount; i++) {
    const yaw = i * (TAU / outerCount) + 0.3 + (rnd() - 0.5) * 0.14;
    const outer = i % 3 === 2;
    leafAt(b, {
      x: Math.cos(yaw) * (0.03 + rnd() * 0.02),
      y: Math.sin(yaw) * (0.03 + rnd() * 0.02),
      z: crownZ - (outer ? 0.025 : 0),
      yaw,
      length: outerLen * (outer ? 0.88 : 1) * (0.94 + rnd() * 0.12),
      width: outerWid * (outer ? 0.92 : 1),
      elevation: outerElev - (outer ? 0.14 : 0) + (rnd() - 0.5) * 0.1,
      curl: outerCurl * (0.94 + rnd() * 0.1),
      fold: 0.24,
      segments: 5,
      mat: outer ? 'HM_CabbageOuterDeep' : i % 2 === 0 ? 'HM_CabbageOuter' : 'HM_Leaf',
    });
  }

  // Forming head.
  if (n === 3) head(b, { z: 0.055, R: 0.065, H: 0.11, seed: seed + 7, young: true });
  if (n === 4) head(b, { z: 0.055, R: 0.14, H: 0.28, seed: seed + 7, young: false });
  if (n === 5) head(b, { z: 0.055, R: 0.21, H: 0.46, seed: seed + 7, young: false });

  // Upright wrapper leaves cupping the head (stages 4-5).
  const wrapCount = [0, 0, 0, 4, 5][n - 1];
  const wrapR = [0, 0, 0, 0.12, 0.16][n - 1];
  const wrapLen = [0, 0, 0, 0.26, 0.3][n - 1];
  for (let i = 0; i < wrapCount; i++) {
    const yaw = i * (TAU / wrapCount) + 0.75 + (rnd() - 0.5) * 0.15;
    leafAt(b, {
      x: Math.cos(yaw) * wrapR,
      y: Math.sin(yaw) * wrapR,
      z: [0, 0, 0, 0.1, 0.09][n - 1],
      yaw,
      length: wrapLen * (0.94 + rnd() * 0.12),
      width: [0, 0, 0, 0.14, 0.16][n - 1],
      elevation: 1.32 + (rnd() - 0.5) * 0.08,
      curl: 0.82,
      fold: 0.26,
      segments: 5,
      mat: i % 2 === 0 ? 'HM_Leaf' : 'HM_CabbageOuter',
    });
  }
}
