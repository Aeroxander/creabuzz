// Sweet Potato — five growth stages.
// Trailing runners with broad heart-shaped leaves. Purple-red tubers push out
// of the soil around the mound at stages 4-5.
import { addMound, leafAt, bentTube, rng, TAU } from '../lib/crop-kit.js';

// One trailing runner from the crown outwards; returns its polyline.
function runner(b, { angle, reach, z0, seed = 1 }) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const pts = [
    [c * 0.02, s * 0.02, z0],
    [c * reach * 0.35, s * reach * 0.35, z0 + 0.07],
    [c * reach * 0.72, s * reach * 0.72, z0 + 0.06],
    [c * reach, s * reach, z0 + 0.012],
  ];
  bentTube(b, pts, { rA: 0.018, rB: 0.006, sides: 5, mat: 'HM_SweetPotatoStem', capStart: false });
  return pts;
}

// Point on a runner polyline at fraction t (0..1), plus its z.
function alongRunner(pts, t) {
  const n = pts.length - 1;
  const f = Math.min(n - 1e-6, Math.max(0, t * n));
  const i = Math.floor(f);
  const u = f - i;
  const a = pts[i];
  const b = pts[i + 1];
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
}

function tuber(b, { x, y, z, R, yaw, seed = 1 }) {
  b.ico({ center: [x, y, z], radius: R, scale: [1.62, 0.72, 0.72], yaw, mat: 'HM_SweetPotato', subdiv: 1, jitter: 0.055, seed });
  // tapered root tail
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  bentTube(b, [[x + c * R * 1.38, y + s * R * 1.38, z], [x + c * R * 1.75, y + s * R * 1.75, z + 0.004], [x + c * R * 2.0, y + s * R * 2.0, z - 0.012]], {
    rA: R * 0.26,
    rB: R * 0.06,
    sides: 4,
    mat: 'HM_SweetPotatoDeep',
    capStart: false,
    capEnd: true,
  });
  // two pale lenticels / eyes on the upper surface
  b.ico({ center: [x + c * R * 0.55, y + s * R * 0.55, z + R * 0.48], radius: R * 0.18, scale: [1.5, 1, 0.5], yaw, mat: 'HM_SweetPotatoLight', subdiv: 0, jitter: 0.12, seed: seed + 1 });
  b.ico({ center: [x - c * R * 0.5, y - s * R * 0.5, z + R * 0.5], radius: R * 0.15, scale: [1.4, 1, 0.5], yaw: yaw + 0.5, mat: 'HM_SweetPotatoLight', subdiv: 0, jitter: 0.12, seed: seed + 2 });
}

export function buildSweetPotato(b, n) {
  const seed = 13100 + n * 67;
  const moundR = [0.2, 0.22, 0.24, 0.27, 0.29][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });

  if (n === 1) {
    leafAt(b, { x: 0.01, y: 0, z: 0.07, yaw: 0.35, length: 0.14, width: 0.085, elevation: 1.28, curl: 0.65, fold: 0.22, segments: 4, mat: 'HM_SweetPotatoLeaf' });
    leafAt(b, { x: -0.01, y: 0.01, z: 0.065, yaw: 3.5, length: 0.13, width: 0.08, elevation: 1.15, curl: 0.68, fold: 0.22, segments: 4, mat: 'HM_SweetPotatoLeafDeep' });
    return;
  }

  // Short crown stem + upright crown leaves give the plant its height.
  const crownZ = [0, 0.08, 0.09, 0.1, 0.11][n - 1];
  bentTube(b, [[0, 0, 0.04], [0.006, 0.004, crownZ * 0.6], [-0.004, 0.004, crownZ + 0.02]], { rA: 0.019, rB: 0.012, sides: 5, mat: 'HM_SweetPotatoStem', capStart: false, capEnd: false });
  const crownCount = [0, 2, 2, 3, 3][n - 1];
  const crownLen = [0, 0.2, 0.24, 0.28, 0.32][n - 1];
  for (let i = 0; i < crownCount; i++) {
    const yaw = 0.5 + (i / crownCount) * TAU + (i % 2) * 0.3;
    leafAt(b, {
      x: Math.cos(yaw) * 0.02,
      y: Math.sin(yaw) * 0.02,
      z: crownZ,
      yaw,
      length: crownLen * (i === 0 ? 1.06 : 0.9 + (i % 2) * 0.08),
      width: 0.105 + n * 0.008,
      elevation: 1.34 - (i % 2) * 0.1,
      curl: 0.72,
      fold: 0.22,
      segments: 4,
      mat: i % 2 === 0 ? 'HM_SweetPotatoLeaf' : 'HM_Leaf',
    });
  }

  // Trailing runners: [angle, reach, leaves on runner]
  const runnerSpecs = {
    2: [{ a: 0.35, reach: 0.1, leafAt: [0.55, 0.9] }],
    3: [
      { a: 0.35, reach: 0.18, leafAt: [0.4, 0.7, 0.94] },
      { a: 3.4, reach: 0.16, leafAt: [0.5, 0.88] },
    ],
    4: [
      { a: 0.4, reach: 0.23, leafAt: [0.35, 0.62, 0.86] },
      { a: 2.6, reach: 0.22, leafAt: [0.4, 0.7, 0.92] },
      { a: 4.7, reach: 0.2, leafAt: [0.45, 0.82] },
    ],
    5: [
      { a: 0.5, reach: 0.27, leafAt: [0.35, 0.58, 0.8, 0.95] },
      { a: 2.5, reach: 0.26, leafAt: [0.38, 0.62, 0.85] },
      { a: 4.6, reach: 0.25, leafAt: [0.4, 0.68, 0.92] },
    ],
  }[n] || [];
  const rnd = rng(seed + 17);
  for (let r = 0; r < runnerSpecs.length; r++) {
    const spec = runnerSpecs[r];
    const pts = runner(b, { angle: spec.a, reach: spec.reach, z0: 0.06, seed: seed + r });
    for (let j = 0; j < spec.leafAt.length; j++) {
      const t = spec.leafAt[j];
      const p = alongRunner(pts, t);
      const side = (j + r) % 2 === 0 ? 1 : -1;
      const yaw = spec.a + side * (0.72 + rnd() * 0.2);
      leafAt(b, {
        x: p[0],
        y: p[1],
        z: p[2] + 0.012,
        yaw,
        length: 0.15 + n * 0.01 + (j % 2) * 0.015,
        width: 0.112 + n * 0.006,
        elevation: 0.78 + (j % 2) * 0.14 + (rnd() - 0.5) * 0.08,
        curl: 0.88,
        fold: 0.24,
        segments: 4,
        mat: (j + r) % 3 === 0 ? 'HM_SweetPotatoLeafDeep' : (j + r) % 2 === 0 ? 'HM_SweetPotatoLeaf' : 'HM_Leaf',
      });
    }
  }

  // Tubers at the soil line.
  const tubers = {
    4: [
      { a: 1.5, r: 0.15, R: 0.05, yaw: 0.9 },
      { a: 5.6, r: 0.14, R: 0.044, yaw: 4.6 },
    ],
    5: [
      { a: 1.55, r: 0.2, R: 0.072, yaw: 0.85 },
      { a: 3.75, r: 0.19, R: 0.066, yaw: 3.0 },
      { a: 5.45, r: 0.18, R: 0.058, yaw: 4.6 },
    ],
  }[n] || [];
  for (let i = 0; i < tubers.length; i++) {
    const t = tubers[i];
    const x = Math.cos(t.a) * t.r;
    const y = Math.sin(t.a) * t.r;
    tuber(b, { x, y, z: t.R * 0.72 * 1.02 + 0.004, R: t.R, yaw: t.yaw, seed: seed + 400 + i * 9 });
  }
}
