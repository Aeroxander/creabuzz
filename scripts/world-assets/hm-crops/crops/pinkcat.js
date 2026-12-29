// Pinkcat (optional flower extra) — five growth stages.
// Soft pink clustered flower spikes on upright stems above a tuft of narrow
// green leaves. One small spike at stage 3, two at stage 4, three at stage 5.
import { addMound, leafAt, bentTube, rng, TAU } from '../lib/crop-kit.js';

// One spike: stem from (x, y) up to `height`, with pink blossom balls clustered
// over the upper 55%.
function spike(b, { x, y, baseZ, height, balls, R = 0.026, seed = 1, lean = 0.02 }) {
  const rnd = rng(seed);
  bentTube(b, [[x, y, baseZ], [x + lean * 0.4, y + lean * 0.2, baseZ + height * 0.55], [x + lean, y + lean * 0.5, baseZ + height]], {
    rA: 0.013,
    rB: 0.007,
    sides: 5,
    mat: 'HM_Stem',
    capStart: false,
  });
  const mats = ['HM_Pinkcat', 'HM_PinkcatLight', 'HM_PinkcatDeep', 'HM_PinkcatLight'];
  for (let i = 0; i < balls; i++) {
    const t = 0.42 + (i / Math.max(1, balls - 1)) * 0.58;
    const a = i * 2.4 + 0.4;
    const rr = R * (0.55 + rnd() * 0.45);
    b.ico({
      center: [x + lean * t + Math.cos(a) * rr, y + lean * 0.5 * t + Math.sin(a) * rr, baseZ + height * t + R * 0.25],
      radius: R * (0.85 + rnd() * 0.32),
      scale: [1, 1, 0.9],
      mat: mats[i % mats.length],
      subdiv: 0,
      jitter: 0.1,
      seed: seed + i,
    });
  }
  // tip bud
  b.ico({ center: [x + lean, y + lean * 0.5, baseZ + height + R * 0.55], radius: R * 0.85, scale: [0.9, 0.9, 1.25], mat: 'HM_PinkcatLight', subdiv: 0, jitter: 0.08, seed: seed + 40 });
}

export function buildPinkcat(b, n) {
  const seed = 18100 + n * 89;
  const moundR = [0.2, 0.22, 0.24, 0.26, 0.28][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  if (n === 1) {
    leafAt(b, { x: 0.01, y: 0, z: 0.065, yaw: 0.35, length: 0.14, width: 0.045, elevation: 1.3, curl: 0.6, fold: 0.18, segments: 4, mat: 'HM_Leaf' });
    leafAt(b, { x: -0.01, y: 0.01, z: 0.06, yaw: 3.5, length: 0.13, width: 0.042, elevation: 1.2, curl: 0.6, fold: 0.18, segments: 4, mat: 'HM_LeafLight' });
    return;
  }

  // Tuft of narrow leaves around the crown.
  const leafCount = [0, 4, 5, 6, 7][n - 1];
  const leafLen = [0, 0.2, 0.23, 0.26, 0.3][n - 1];
  const rnd = rng(seed + 7);
  for (let i = 0; i < leafCount; i++) {
    const yaw = 0.35 + (i / leafCount) * TAU + (rnd() - 0.5) * 0.2;
    leafAt(b, {
      x: Math.cos(yaw) * 0.025,
      y: Math.sin(yaw) * 0.025,
      z: 0.07,
      yaw,
      length: leafLen * (0.86 + rnd() * 0.24),
      width: 0.045,
      elevation: (n === 2 ? 1.36 : 1.12) - (i % 2) * 0.14 + (rnd() - 0.5) * 0.08,
      curl: 0.86,
      fold: 0.18,
      segments: 4,
      mat: i % 3 === 0 ? 'HM_LeafLight' : i % 2 ? 'HM_Leaf' : 'HM_LeafDeep',
    });
  }

  // Flower spikes.
  const spikes = {
    3: [{ x: 0.0, y: 0.0, height: 0.26, balls: 3, R: 0.02 }],
    4: [
      { x: 0.0, y: 0.0, height: 0.34, balls: 6, R: 0.026, lean: 0.015 },
      { x: 0.1, y: 0.05, height: 0.27, balls: 5, R: 0.024, lean: 0.04 },
    ],
    5: [
      { x: 0.0, y: 0.0, height: 0.46, balls: 10, R: 0.03, lean: 0.02 },
      { x: 0.11, y: 0.05, height: 0.38, balls: 8, R: 0.028, lean: 0.05 },
      { x: -0.1, y: 0.05, height: 0.34, balls: 7, R: 0.026, lean: -0.05 },
    ],
  }[n] || [];
  for (let i = 0; i < spikes.length; i++) {
    const s = spikes[i];
    spike(b, { ...s, baseZ: 0.06, seed: seed + 100 + i * 17 });
  }
}
