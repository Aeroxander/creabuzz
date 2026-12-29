// Potato — five growth stages.
// Leafy compound-leaf bush; pale five-petal flowers appear as it matures, and
// tan tubers push out of the soil around the mound from stage 4 on.
import { addMound, compoundLeaf, flower, bentTube, rng, TAU } from '../lib/crop-kit.js';

function tuber(b, { x, y, z, radius, yaw = 0, seed = 1 }) {
  b.ico({ center: [x, y, z], radius, scale: [1.35, 0.95, 0.82], yaw, mat: 'HM_PotatoSkin', subdiv: 1, jitter: 0.06, seed });
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // dark eyes on the upper surface
  b.ico({ center: [x + c * radius * 0.55, y + s * radius * 0.55, z + radius * 0.58], radius: radius * 0.17, scale: [1.3, 1, 0.5], yaw, mat: 'HM_PotatoSkinDark', subdiv: 0, jitter: 0.12, seed: seed + 1 });
  b.ico({ center: [x - s * radius * 0.58, y + c * radius * 0.58, z + radius * 0.42], radius: radius * 0.14, scale: [1.2, 1, 0.5], yaw: yaw + 0.4, mat: 'HM_PotatoSkinDark', subdiv: 0, jitter: 0.12, seed: seed + 2 });
  // light "dusty" patch on the shoulder
  b.ico({ center: [x - radius * 0.35, y - radius * 0.28, z + radius * 0.52], radius: radius * 0.26, scale: [1.2, 0.9, 0.45], yaw, mat: 'HM_PotatoSkinLight', subdiv: 0, jitter: 0.1, seed: seed + 3 });
}

// One leafy sprig with compound leaves along its stem. Returns its top point.
function sprig(b, { x, y, baseZ, height, leaves, leafLen, leafWid, elev = 0.95, curl = 0.9, seed = 1, lean = [0, 0] }) {
  const rnd = rng(seed);
  const pts = [];
  for (let i = 0; i <= 2; i++) {
    const t = i / 2;
    pts.push([x + lean[0] * t + (rnd() - 0.5) * 0.03 * t, y + lean[1] * t + (rnd() - 0.5) * 0.03 * t, baseZ + height * t]);
  }
  bentTube(b, pts, { rA: 0.017, rB: 0.008, sides: 5, mat: 'HM_Stem', capStart: false });
  for (let i = 0; i < leaves; i++) {
    const t = leaves === 1 ? 0.8 : 0.24 + (i / (leaves - 1)) * 0.76;
    const yaw = i * 2.25 + 0.4 + (rnd() - 0.5) * 0.3;
    compoundLeaf(b, {
      x: x + lean[0] * t,
      y: y + lean[1] * t,
      z: baseZ + height * t,
      yaw,
      length: leafLen * (0.82 + t * 0.33) * (0.92 + rnd() * 0.16),
      width: leafWid * (0.85 + t * 0.25),
      elevation: elev - (i === 0 ? 0.32 : 0) + (rnd() - 0.5) * 0.16,
      curl,
      pairs: 2,
      mat: i % 3 === 0 ? 'HM_Leaf' : 'HM_Leaf',
      matSide: i % 2 === 0 ? 'HM_LeafLight' : 'HM_LeafDeep',
      seed: seed + i * 7,
    });
  }
  return pts[pts.length - 1];
}

export function buildPotato(b, n) {
  const seed = 2200 + n * 19;
  const moundR = [0.2, 0.22, 0.24, 0.27, 0.3][n - 1];
  addMound(b, { radius: moundR, height: 0.05 + n * 0.002, seed, pebbles: n < 3 ? 3 : 4 });
  const baseZ = 0.045;

  const specs = {
    1: [{ x: 0, y: 0, height: 0.075, leaves: 2, leafLen: 0.105, leafWid: 0.06, elev: 1.15, curl: 0.62, lean: [0.01, 0] }],
    2: [{ x: 0, y: 0, height: 0.2, leaves: 3, leafLen: 0.15, leafWid: 0.075, elev: 1.0, curl: 0.82, lean: [0.015, 0.01] }],
    3: [
      { x: -0.01, y: 0, height: 0.3, leaves: 4, leafLen: 0.18, leafWid: 0.085, elev: 0.96, curl: 0.86, lean: [0.02, 0.01] },
      { x: 0.09, y: 0.06, height: 0.24, leaves: 3, leafLen: 0.15, leafWid: 0.075, elev: 0.9, curl: 0.86, lean: [0.05, 0.03] },
    ],
    4: [
      { x: -0.03, y: 0.02, height: 0.42, leaves: 4, leafLen: 0.21, leafWid: 0.095, elev: 0.95, curl: 0.88, lean: [0.02, 0.01] },
      { x: 0.1, y: 0.03, height: 0.36, leaves: 4, leafLen: 0.19, leafWid: 0.09, elev: 0.88, curl: 0.88, lean: [0.06, 0.02] },
      { x: -0.09, y: -0.08, height: 0.31, leaves: 3, leafLen: 0.17, leafWid: 0.082, elev: 0.85, curl: 0.86, lean: [-0.06, -0.04] },
    ],
    5: [
      { x: -0.04, y: 0.02, height: 0.5, leaves: 4, leafLen: 0.23, leafWid: 0.1, elev: 0.95, curl: 0.88, lean: [0.02, 0.01] },
      { x: 0.1, y: 0.04, height: 0.45, leaves: 4, leafLen: 0.21, leafWid: 0.095, elev: 0.88, curl: 0.9, lean: [0.07, 0.03] },
      { x: -0.1, y: -0.06, height: 0.38, leaves: 4, leafLen: 0.19, leafWid: 0.088, elev: 0.84, curl: 0.88, lean: [-0.07, -0.04] },
      { x: 0.02, y: -0.12, height: 0.33, leaves: 3, leafLen: 0.17, leafWid: 0.082, elev: 0.8, curl: 0.86, lean: [0.02, -0.08] },
    ],
  }[n];

  const tops = [];
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    tops.push(sprig(b, { ...s, baseZ, seed: seed + i * 31 }));
  }

  // Pale star flowers on short pedicels at the tops of the mature sprigs.
  const flowerCount = [0, 0, 0, 2, 4][n - 1];
  for (let i = 0; i < flowerCount; i++) {
    const t = tops[i % tops.length];
    const rnd = rng(seed + 400 + i);
    const fx = t[0] + (rnd() - 0.5) * 0.14;
    const fy = t[1] + (rnd() - 0.5) * 0.14;
    const fz = t[2] + 0.045 + rnd() * 0.03;
    bentTube(b, [[t[0], t[1], t[2] - 0.02], [fx, fy, fz - 0.012]], { rA: 0.006, rB: 0.005, sides: 4, mat: 'HM_Stem', capStart: false, capEnd: false });
    flower(b, { x: fx, y: fy, z: fz, radius: 0.05 + (n === 5 ? 0.008 : 0), petals: 5, petalMat: i % 2 === 0 ? 'HM_FlowerWhite' : 'HM_FlowerLilac', centerMat: 'HM_FlowerYellow', yaw: i * 1.3, tilt: 0.38, seed: seed + i * 11 });
  }

  // Tubers pushing out of the soil around the mound shoulder.
  const tubers = {
    4: [
      { a: -0.55, d: 0.18, R: 0.05, yaw: 0.5 },
      { a: 3.62, d: 0.17, R: 0.045, yaw: 2.6 },
    ],
    5: [
      { a: -0.52, d: 0.22, R: 0.075, yaw: 0.55 },
      { a: 3.62, d: 0.21, R: 0.068, yaw: 2.7 },
      { a: 1.72, d: 0.2, R: 0.06, yaw: 4.4 },
    ],
  }[n] || [];
  for (let i = 0; i < tubers.length; i++) {
    const t = tubers[i];
    const x = Math.cos(t.a) * t.d;
    const y = Math.sin(t.a) * t.d;
    tuber(b, { x, y, z: t.R * 0.82 * 1.0 + 0.006, radius: t.R, yaw: t.yaw, seed: seed + 500 + i * 9 });
  }
}
