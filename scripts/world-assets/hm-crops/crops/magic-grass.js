// Magic Grass (optional flower extra) — five growth stages.
// A tuft of teal blades that gains pale glowing sparkles as it matures.
import { addMound, leafAt, rng, TAU } from '../lib/crop-kit.js';

export function buildMagicGrass(b, n) {
  const seed = 19100 + n * 97;
  const moundR = [0.2, 0.22, 0.24, 0.26, 0.28][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  const count = [2, 4, 6, 9, 11][n - 1];
  const len = [0.14, 0.2, 0.28, 0.38, 0.48][n - 1];
  const wid = [0.034, 0.038, 0.042, 0.045, 0.048][n - 1];
  const rnd = rng(seed + 5);
  const mats = ['HM_MagicTeal', 'HM_MagicTealLight', 'HM_MagicTealDeep', 'HM_MagicTeal', 'HM_MagicTealLight'];
  for (let i = 0; i < count; i++) {
    const yaw = 0.35 + (i / count) * TAU + (rnd() - 0.5) * 0.24;
    const r0 = 0.018 + rnd() * 0.028;
    leafAt(b, {
      x: Math.cos(yaw) * r0,
      y: Math.sin(yaw) * r0,
      z: 0.062,
      yaw,
      length: len * (0.78 + rnd() * 0.38),
      width: wid * (0.85 + rnd() * 0.3),
      elevation: 1.32 - (i % 3 === 2 ? 0.2 : 0) + (rnd() - 0.5) * 0.12,
      curl: i % 4 === 3 ? 1.0 : 0.7,
      fold: 0.2,
      segments: 5,
      mat: mats[i % mats.length],
    });
  }

  // Sparkles: little emissive pale-yellow crystals hovering over the blades.
  const sparkles = [0, 0, 2, 4, 6][n - 1];
  const hMax = [0, 0, 0.3, 0.4, 0.48][n - 1];
  for (let i = 0; i < sparkles; i++) {
    const a = (i / sparkles) * TAU + 0.7;
    const rr = 0.06 + rnd() * 0.12;
    b.ico({
      center: [Math.cos(a) * rr, Math.sin(a) * rr, hMax * (0.62 + rnd() * 0.42)],
      radius: 0.012 + rnd() * 0.006,
      scale: [1, 1, 1.35],
      yaw: a,
      mat: 'HM_MagicSpark',
      subdiv: 0,
      jitter: 0.1,
      seed: seed + 200 + i,
    });
  }
}
