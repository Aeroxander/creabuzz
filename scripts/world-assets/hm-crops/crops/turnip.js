// Turnip — five growth stages.
// Stage 5: cream-white bulb with a purple crown (~0.13 m radius) under a fan of
// arching green leaves. A small mound + pebbles grounds each stage on the soil.
import { addMound, rosette } from '../lib/crop-kit.js';

// Normalised bulb profile [radius, z] bottom -> top (top is the leaf crown).
const BULB = [
  [0.0, 0.0],
  [0.62, 0.14],
  [0.95, 0.55],
  [1.0, 1.05],
  [0.93, 1.55],
  [0.74, 2.05],
  [0.48, 2.5],
  [0.22, 2.82],
  [0.0, 3.0],
];

export function buildTurnip(b, n) {
  const seed = 1100 + n * 17;
  const moundR = [0.2, 0.22, 0.24, 0.26, 0.28][n - 1];
  addMound(b, { radius: moundR, height: 0.048 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  const bulbR = [0, 0.028, 0.062, 0.095, 0.13][n - 1];
  const leafCount = [2, 4, 6, 8, 10][n - 1];
  const leafLen = [0.13, 0.19, 0.27, 0.34, 0.42][n - 1];
  const leafWid = [0.055, 0.075, 0.095, 0.112, 0.13][n - 1];
  const elev = [1.38, 1.3, 1.3, 1.32, 1.36][n - 1];
  const curl = [0.72, 0.8, 0.9, 0.95, 1.0][n - 1];

  let leafZ;
  if (bulbR > 0) {
    const zB = 0.018;
    b.lathe({
      profile: BULB.map(([r, z]) => [r * bulbR, zB + z * bulbR]),
      sides: 12,
      mats: [
        'HM_TurnipCream',
        'HM_TurnipCream',
        'HM_TurnipCream',
        'HM_TurnipCream',
        'HM_TurnipPurpleLight',
        'HM_TurnipPurple',
        'HM_TurnipPurple',
        'HM_TurnipPurpleDeep',
      ],
      jitter: 0.03,
      seed: seed + 7,
      phase: 0.26,
      capBottom: true,
    });
    leafZ = zB + 3.0 * bulbR - 0.028;
    // Short green collar where the leaves meet the bulb crown.
    b.tube({
      a: [0, 0, leafZ - 0.012],
      b: [0.004, 0.002, leafZ + 0.028],
      rA: 0.018 + bulbR * 0.12,
      rB: 0.013,
      sides: 5,
      mat: 'HM_Stem',
      capStart: false,
    });
  } else {
    b.tube({ a: [0, 0, 0.04], b: [0.006, 0.003, 0.1], rA: 0.02, rB: 0.012, sides: 5, mat: 'HM_Stem', capStart: false });
    leafZ = 0.092;
  }

  rosette(b, {
    z: leafZ,
    count: leafCount,
    yaw0: 0.35,
    length: leafLen,
    width: leafWid,
    elevation: elev,
    curl,
    fold: 0.19,
    segments: n < 3 ? 4 : 6,
    mats: ['HM_Leaf', 'HM_LeafLight', 'HM_LeafDeep', 'HM_Leaf', 'HM_LeafDeep', 'HM_LeafLight'],
    outerMat: 'HM_LeafDeep',
    seed: seed + 33,
  });
}
