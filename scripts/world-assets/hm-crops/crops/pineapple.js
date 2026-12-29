// Pineapple — five growth stages.
// A rosette of stiff strap leaves with a golden, diamond-checkered fruit under
// a spiky crown. The fruit is tiny and green at stage 3, half-gold at stage 4
// and full golden with a tall crown (~0.9 m) at stage 5.
import { addMound, leafAt, blob, rng, TAU } from '../lib/crop-kit.js';

const FRUIT_PROFILE = [
  [0, 0],
  [0.4, 0.05],
  [0.72, 0.14],
  [0.92, 0.28],
  [1.0, 0.45],
  [0.97, 0.63],
  [0.86, 0.78],
  [0.68, 0.9],
  [0.4, 0.97],
  [0, 1.02],
];

// Diamond "eyes": alternate two golds in a checker across bands and columns.
function goldEyes(band, col) {
  if (band < 2 || band > 7) return 'HM_PineappleGoldDeep';
  return (band + col) % 2 === 0 ? 'HM_PineappleGoldLight' : 'HM_PineappleGold';
}
function youngEyes(band, col) {
  return (band + col) % 2 === 0 ? 'HM_PineappleYoung' : 'HM_PineappleYoungDeep';
}
function turningEyes(band, col) {
  if (band < 3) return (band + col) % 2 === 0 ? 'HM_PineappleYoung' : 'HM_PineappleYoungDeep';
  return goldEyes(band, col);
}

function fruit(b, { x = 0, y = 0, z, R, H, seed, matFn, sides = 10 }) {
  return blob(b, { x, y, z, R, H, profile: FRUIT_PROFILE, sides, phase: 0.2, matFn, jitter: 0.025, seed });
}

// A ring of strap leaves around (x, y, z), growing outward.
function leafRing(b, { x = 0, y = 0, z, count, len, wid, elev, curl, r0, mats, seed, yaw0 = 0.3, segs = 5, outerEvery = 0, outerScale = 0.85, outerElev = 0.25 }) {
  const rnd = rng(seed);
  for (let i = 0; i < count; i++) {
    const outer = outerEvery > 0 && i % outerEvery === outerEvery - 1;
    const yaw = yaw0 + (i / count) * TAU + (rnd() - 0.5) * 0.2;
    const rr = r0 * (0.55 + rnd() * 0.9);
    b.leaf({
      origin: [x + Math.cos(yaw) * rr, y + Math.sin(yaw) * rr, z + (outer ? -0.01 : 0)],
      yaw,
      elevation: elev - (outer ? outerElev : 0) + (rnd() - 0.5) * 0.1,
      curl: curl * (0.94 + rnd() * 0.12),
      length: len * (outer ? outerScale : 1) * (0.9 + rnd() * 0.2),
      width: wid * (0.9 + rnd() * 0.2),
      fold: 0.22,
      segments: segs,
      mat: mats[i % mats.length],
    });
  }
}

export function buildPineapple(b, n) {
  const seed = 10100 + n * 53;
  const moundR = [0.2, 0.22, 0.24, 0.26, 0.29][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  const leafMats = ['HM_Leaf', 'HM_PineappleCrownDeep', 'HM_LeafDeep', 'HM_LeafLight', 'HM_PineappleCrownDeep'];
  const crownMats = ['HM_PineappleCrown', 'HM_PineappleCrownDeep', 'HM_PineappleCrown', 'HM_Leaf', 'HM_PineappleCrownDeep', 'HM_LeafLight'];

  if (n === 1) {
    leafRing(b, { z: 0.06, count: 3, len: 0.14, wid: 0.045, elev: 1.36, curl: 0.5, r0: 0.02, mats: leafMats, seed: seed + 3, yaw0: 0.4, segs: 4 });
    return;
  }
  if (n === 2) {
    leafRing(b, { z: 0.065, count: 6, len: 0.2, wid: 0.05, elev: 1.26, curl: 0.78, r0: 0.03, mats: leafMats, seed: seed + 3, yaw0: 0.35, segs: 4 });
    leafRing(b, { z: 0.065, count: 2, len: 0.15, wid: 0.04, elev: 1.42, curl: 0.4, r0: 0.02, mats: crownMats, seed: seed + 4, yaw0: 1.2, segs: 4 });
    return;
  }

  if (n === 3) {
    leafRing(b, { z: 0.075, count: 7, len: 0.27, wid: 0.055, elev: 1.16, curl: 1.02, r0: 0.05, mats: leafMats, seed: seed + 3, outerEvery: 3, segs: 5 });
    const top = fruit(b, { z: 0.07, R: 0.06, H: 0.14, seed: seed + 5, matFn: youngEyes, sides: 8 });
    leafRing(b, { z: top - 0.02, count: 5, len: 0.2, wid: 0.042, elev: 1.38, curl: 0.55, r0: 0.022, mats: crownMats, seed: seed + 6 });
    return;
  }

  if (n === 4) {
    leafRing(b, { z: 0.08, count: 9, len: 0.34, wid: 0.058, elev: 1.12, curl: 1.12, r0: 0.06, mats: leafMats, seed: seed + 3, outerEvery: 3, segs: 5 });
    const top = fruit(b, { z: 0.08, R: 0.1, H: 0.24, seed: seed + 5, matFn: turningEyes });
    leafRing(b, { z: top - 0.025, count: 7, len: 0.3, wid: 0.048, elev: 1.38, curl: 0.48, r0: 0.025, mats: crownMats, seed: seed + 6 });
    return;
  }

  // Stage 5: full golden fruit, two tiers of base leaves, tall spiky crown.
  leafRing(b, { z: 0.085, count: 11, len: 0.42, wid: 0.062, elev: 1.08, curl: 1.2, r0: 0.06, mats: leafMats, seed: seed + 3, outerEvery: 3, segs: 5 });
  leafRing(b, { z: 0.09, count: 5, len: 0.3, wid: 0.052, elev: 1.38, curl: 0.62, r0: 0.035, mats: leafMats, seed: seed + 4, yaw0: 0.7, segs: 4 });
  const top = fruit(b, { z: 0.12, R: 0.15, H: 0.38, seed: seed + 5, matFn: goldEyes });
  // Crown: an inner ring of tall upright blades and an outer ring flaring out.
  leafRing(b, { z: top - 0.025, count: 5, len: 0.46, wid: 0.052, elev: 1.42, curl: 0.34, r0: 0.024, mats: crownMats, seed: seed + 6, yaw0: 0.2, segs: 5 });
  leafRing(b, { z: top - 0.03, count: 6, len: 0.38, wid: 0.056, elev: 1.2, curl: 0.55, r0: 0.04, mats: crownMats, seed: seed + 7, yaw0: 0.8, segs: 5 });
}
