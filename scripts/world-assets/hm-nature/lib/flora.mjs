// Small flower composition helper shared by flower-bush.glb and flowers.glb.
// Every shape is original procedural geometry built through lib/gltf.mjs.

import { clamp01, mix } from './gltf.mjs';

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]);
  if (l < 1e-12) throw new Error('flora: zero vector');
  return [a[0] / l, a[1] / l, a[2] / l];
};

// Add a five-petal (configurable) blossom facing `normal` at `center`.
// `radius` is the petal reach from the centre; `petalWidth` is the half-width
// as a fraction of radius. Petals are double-sided cards cradling a faceted
// octahedron centre. Uses `petalMat` for petals + centre (both vertex-coloured).
export function addFlower(b, {
  center,
  normal = [0, 1, 0],
  radius = 0.05,
  petals = 5,
  petalWidth = 0.36,
  petalMat,
  petalColor = '#FFFFFF',
  petalTipColor = '#FFFFFF',
  centerMat = petalMat,
  centerColor = '#FFC23C',
  centerDark = '#F0A93B',
  centerRadius = 0.016,
  phase = 0,
  cup = 0.07,
}) {
  const n = norm(normal);
  const ref = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1];
  const u = norm(cross(ref, n));
  const v = cross(n, u); // u x v = n
  for (let i = 0; i < petals; i++) {
    const ang = phase + (i / petals) * Math.PI * 2;
    const dir = add(mul(u, Math.cos(ang)), mul(v, Math.sin(ang)));
    const side = add(mul(u, -Math.sin(ang)), mul(v, Math.cos(ang)));
    const base = add(add(center, mul(dir, radius * 0.05)), mul(n, 0.003));
    const left = add(add(center, mul(dir, radius * 0.58)), add(mul(side, -radius * petalWidth), mul(n, radius * cup)));
    const tip = add(add(center, mul(dir, radius)), mul(n, radius * 0.04));
    const right = add(add(center, mul(dir, radius * 0.58)), add(mul(side, radius * petalWidth), mul(n, radius * cup)));
    const cBase = b._ratio(petalMat, petalColor);
    const cEdge = b._ratio(petalMat, mix(petalColor, petalTipColor, 0.6));
    const cTip = b._ratio(petalMat, petalTipColor);
    // (base, left, tip) and (base, tip, right): both face roughly along +n.
    let fn = norm(cross(sub(left, base), sub(tip, base)));
    if (dot(fn, n) < 0) {
      // Defensive winding fix; left/right swap keeps the petal shape.
      b._tri(petalMat, base, tip, left, { normals: [fn, fn, fn], colors: [cBase, cTip, cEdge] });
    } else {
      b._tri(petalMat, base, left, tip, { normals: [fn, fn, fn], colors: [cBase, cEdge, cTip] });
    }
    fn = norm(cross(sub(tip, base), sub(right, base)));
    if (dot(fn, n) < 0) {
      b._tri(petalMat, base, right, tip, { normals: [fn, fn, fn], colors: [cBase, cEdge, cTip] });
    } else {
      b._tri(petalMat, base, tip, right, { normals: [fn, fn, fn], colors: [cBase, cTip, cEdge] });
    }
  }
  b.octa({
    center: add(center, mul(n, centerRadius * 0.45)),
    radius: centerRadius,
    scale: [1, 0.62, 1],
    mat: centerMat,
    faceColor: ({ normal: faceN }) => mix(centerDark, centerColor, clamp01(0.55 + 0.45 * faceN[1])),
  });
}

// A tiny unopened bud: two-tone faceted octahedron on a short stem.
export function addBud(b, { center, mat, color = '#FFA1BF', dark = '#E8799E', radius = 0.022 }) {
  b.octa({
    center,
    radius,
    scale: [0.72, 1.35, 0.72],
    mat,
    faceColor: ({ normal }) => mix(dark, color, clamp01(0.45 + 0.55 * normal[1])),
  });
}
