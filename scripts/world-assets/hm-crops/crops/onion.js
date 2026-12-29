// Onion — five growth stages.
// A fan of hollow blue-green shoots above a golden papery bulb that swells and
// rises out of the mound from stage 3 on.
import { addMound, bentTube, rng, TAU } from '../lib/crop-kit.js';

// Normalised onion bulb profile [radius, z] bottom -> top, scaled by R.
const BULB = [
  [0, 0],
  [0.55, 0.08],
  [0.9, 0.3],
  [1.0, 0.55],
  [0.95, 0.8],
  [0.72, 1.05],
  [0.35, 1.25],
  [0.12, 1.35],
  [0, 1.38],
];
const BULB_MATS = ['HM_OnionSkin', 'HM_OnionGold', 'HM_OnionGoldLight', 'HM_OnionGold', 'HM_OnionGoldDeep', 'HM_OnionGold', 'HM_OnionGoldLight', 'HM_OnionGoldDeep'];

function shoot(b, { x, y, z0, height, dx, dy, r0 = 0.012, r1 = 0.004, mat = 'HM_OnionShoot', seed = 1 }) {
  const pts = [
    [x, y, z0],
    [x + dx * 0.3, y + dy * 0.3, z0 + height * 0.55],
    [x + dx, y + dy, z0 + height],
  ];
  bentTube(b, pts, { rA: r0, rB: r1, sides: 5, mat, capStart: false, capEnd: true });
}

export function buildOnion(b, n) {
  const seed = 8800 + n * 43;
  const moundR = [0.2, 0.22, 0.24, 0.26, 0.28][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  const bulbR = [0, 0, 0.035, 0.08, 0.12][n - 1];
  let topZ = 0.06;
  if (bulbR > 0) {
    const zB = 0.016;
    b.lathe({
      profile: BULB.map(([r, z]) => [r * bulbR, zB + z * bulbR]),
      sides: 12,
      mats: BULB_MATS,
      jitter: 0.025,
      seed: seed + 5,
      phase: 0.26,
      capBottom: true,
    });
    topZ = zB + 1.38 * bulbR;
  }

  const count = [3, 5, 6, 7, 9][n - 1];
  const height = [0.15, 0.24, 0.34, 0.46, 0.56][n - 1];
  const z0 = bulbR > 0 ? topZ - 0.012 : 0.055;
  const rnd = rng(seed + 11);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU + 0.35 + (rnd() - 0.5) * 0.25;
    const push = 0.05 + rnd() * 0.08;
    const h = height * (0.82 + rnd() * 0.26) * (i === 0 ? 1.05 : 1);
    const baseR = bulbR > 0 ? Math.min(0.04, bulbR * 0.45) : 0.018;
    const bx = Math.cos(a) * baseR * (0.4 + rnd() * 0.6);
    const by = Math.sin(a) * baseR * (0.4 + rnd() * 0.6);
    shoot(b, {
      x: bx,
      y: by,
      z0,
      height: h,
      dx: Math.cos(a) * push,
      dy: Math.sin(a) * push,
      r0: 0.011 + (bulbR > 0 ? bulbR * 0.04 : 0.002),
      r1: 0.004,
      mat: i % 3 === 0 ? 'HM_OnionShootLight' : 'HM_OnionShoot',
      seed: seed + i,
    });
  }
  // One or two shorter inner shoots for depth.
  if (n >= 4) {
    const inner = n === 4 ? 1 : 2;
    for (let i = 0; i < inner; i++) {
      const a = 1.2 + i * 2.1;
      shoot(b, { x: Math.cos(a) * 0.012, y: Math.sin(a) * 0.012, z0, height: height * 0.62, dx: Math.cos(a) * 0.035, dy: Math.sin(a) * 0.035, r0: 0.009, r1: 0.003, mat: 'HM_OnionShoot', seed: seed + 30 + i });
    }
  }
  // A couple of dried papery skin flakes at the bulb shoulder on the mature bulb.
  if (n === 5) {
    b.leaf({ origin: [0.1, -0.1, 0.075], yaw: -0.6, elevation: 0.35, curl: 0.4, length: 0.1, width: 0.035, fold: 0.2, segments: 3, mat: 'HM_OnionSkin' });
  }
}
