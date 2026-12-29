// Carrot — five growth stages.
// Feathery green fronds over an orange carrot shoulder that emerges from the
// soil at stage 3 and swells through stages 4-5.
import { addMound, leafAt, frond, blob, rng, TAU } from '../lib/crop-kit.js';

// Normalised root shoulder: rounded top, tapering neck, hidden lower root.
const ROOT_PROFILE = [
  [0, 0],
  [0.55, 0.03],
  [0.9, 0.12],
  [1.0, 0.3],
  [0.95, 0.52],
  [0.8, 0.75],
  [0.56, 0.95],
  [0.28, 1.12],
  [0, 1.3],
];
const ROOT_BANDS = ['HM_CarrotDeep', 'HM_Carrot', 'HM_CarrotLight', 'HM_Carrot', 'HM_Carrot', 'HM_CarrotDeep', 'HM_Carrot', 'HM_CarrotLight'];

export function buildCarrot(b, n) {
  const seed = 12100 + n * 61;
  const moundR = [0.2, 0.22, 0.24, 0.26, 0.28][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  // Root shoulder (stages 3-5).
  let topZ = 0.065;
  if (n >= 3) {
    const R = [0, 0, 0.032, 0.056, 0.078][n - 1];
    const H = [0, 0, 0.055, 0.1, 0.13][n - 1];
    topZ = blob(b, {
      z: 0.024,
      R,
      H,
      profile: ROOT_PROFILE,
      sides: 10,
      phase: 0.26,
      mats: ROOT_BANDS,
      jitter: 0.025,
      seed: seed + 3,
      capBottom: false,
    });
    // thin green collar at the crown where the fronds attach
    b.tube({ a: [0, 0, topZ - 0.02], b: [0.004, 0.002, topZ + 0.02], rA: 0.016 + R * 0.18, rB: 0.012, sides: 5, mat: 'HM_Stem', capStart: false });
  }

  const count = [2, 4, 6, 8, 9][n - 1];
  const len = [0.15, 0.22, 0.28, 0.36, 0.42][n - 1];
  const wid = [0.03, 0.032, 0.034, 0.036, 0.038][n - 1];
  const baseZ = n >= 3 ? topZ - 0.008 : 0.062;
  const rnd = rng(seed + 9);
  const mats = ['HM_Leaf', 'HM_LeafLight', 'HM_Leaf', 'HM_LeafDeep', 'HM_LeafLight'];
  const matSides = ['HM_LeafLight', 'HM_Leaf', 'HM_LeafDeep'];
  for (let i = 0; i < count; i++) {
    const yaw = 0.35 + (i / count) * TAU + (rnd() - 0.5) * 0.25;
    const r0 = 0.016 + rnd() * 0.02;
    frond(b, {
      x: Math.cos(yaw) * r0,
      y: Math.sin(yaw) * r0,
      z: baseZ,
      yaw,
      length: len * (0.88 + rnd() * 0.24),
      width: wid,
      elevation: 1.3 - (i % 3 === 2 ? 0.16 : 0) + (rnd() - 0.5) * 0.1,
      curl: 0.78,
      cards: 3,
      spread: 0.3,
      mat: mats[i % mats.length],
      matSide: matSides[i % matSides.length],
      segments: 4,
      seed: seed + i * 7,
    });
  }
}
