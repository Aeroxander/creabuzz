// Spinach — five growth stages.
// A dense rosette of deep green savoy leaves on short red-tinged stems. No
// fruit: growth reads through leaf count, height and spread.
import { addMound, leafAt, bentTube, rng, TAU } from '../lib/crop-kit.js';

function stem(b, { yaw, r, z0 = 0.05, z1 = 0.105, seed = 1 }) {
  bentTube(
    b,
    [
      [Math.cos(yaw) * 0.02, Math.sin(yaw) * 0.02, z0],
      [Math.cos(yaw) * (r * 0.8), Math.sin(yaw) * (r * 0.8), (z0 + z1) / 2],
      [Math.cos(yaw) * r, Math.sin(yaw) * r, z1],
    ],
    { rA: 0.013, rB: 0.009, sides: 4, mat: 'HM_SpinachStem', capStart: false, capEnd: false },
  );
}

export function buildSpinach(b, n) {
  const seed = 14100 + n * 71;
  const moundR = [0.2, 0.22, 0.24, 0.26, 0.27][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  if (n === 1) {
    leafAt(b, { x: 0.01, y: 0, z: 0.068, yaw: 0.35, length: 0.14, width: 0.08, elevation: 1.2, curl: 0.7, fold: 0.22, segments: 4, mat: 'HM_Spinach' });
    leafAt(b, { x: -0.01, y: 0.01, z: 0.064, yaw: 3.5, length: 0.13, width: 0.076, elevation: 1.1, curl: 0.7, fold: 0.22, segments: 4, mat: 'HM_SpinachLight' });
    return;
  }

  const innerCount = [0, 2, 3, 4, 5][n - 1];
  const innerLen = [0, 0.18, 0.24, 0.32, 0.4][n - 1];
  const innerWid = [0, 0.1, 0.13, 0.15, 0.17][n - 1];
  const outerCount = [0, 2, 3, 5, 6][n - 1];
  const outerLen = [0, 0.16, 0.19, 0.23, 0.27][n - 1];
  const outerWid = [0, 0.09, 0.115, 0.13, 0.15][n - 1];
  const innerZ = [0, 0.07, 0.08, 0.085, 0.09][n - 1];
  const rnd = rng(seed + 21);

  // Red-tinged stems at the crown (stages 3+).
  const stems = n >= 3 ? Math.min(innerCount + 1, 5) : 0;
  for (let i = 0; i < stems; i++) {
    const yaw = 0.3 + (i / stems) * TAU;
    stem(b, { yaw, r: 0.025 + (i % 2) * 0.015, z1: innerZ + 0.02, seed: seed + i });
  }

  // Inner upright leaves.
  for (let i = 0; i < innerCount; i++) {
    const yaw = 0.35 + (i / innerCount) * TAU + (rnd() - 0.5) * 0.16;
    const r0 = 0.02 + (i % 2) * 0.016;
    leafAt(b, {
      x: Math.cos(yaw) * r0,
      y: Math.sin(yaw) * r0,
      z: innerZ,
      yaw,
      length: innerLen * (0.92 + rnd() * 0.16),
      width: innerWid * (0.9 + rnd() * 0.16),
      elevation: 1.4 - (i % 2) * 0.06 + (rnd() - 0.5) * 0.08,
      curl: 0.6,
      fold: 0.24,
      segments: 5,
      mat: i % 3 === 2 ? 'HM_SpinachLight' : i % 2 ? 'HM_Spinach' : 'HM_SpinachDeep',
    });
  }
  // Outer, lower spreading leaves.
  for (let i = 0; i < outerCount; i++) {
    const yaw = 0.72 + (i / outerCount) * TAU + (rnd() - 0.5) * 0.2;
    const r0 = 0.04 + rnd() * 0.02;
    leafAt(b, {
      x: Math.cos(yaw) * r0,
      y: Math.sin(yaw) * r0,
      z: n === 2 ? 0.07 : 0.075,
      yaw,
      length: outerLen * (0.92 + rnd() * 0.16),
      width: outerWid * (0.9 + rnd() * 0.16),
      elevation: 0.95 - (i % 2) * 0.1 + (rnd() - 0.5) * 0.08,
      curl: 0.9,
      fold: 0.24,
      segments: 5,
      mat: i % 3 === 2 ? 'HM_SpinachLight' : i % 2 ? 'HM_Spinach' : 'HM_SpinachDeep',
    });
  }
}
