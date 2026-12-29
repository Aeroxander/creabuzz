// designs/common.mjs — small form helpers shared by the four animal designs.
// Everything is authored in rest world coordinates (metres, animal faces +Z,
// +X is the animal's left) and weighted 100% to one joint, like the chibi cast.

import { add, cross, dot, scale, sub, unit } from '../lib/mesh.mjs';

export const DEG = Math.PI / 180;
const EL = [0, 1, 0];

export const ell = (c, r) => ({ c, r });

/** Ellipsoid surface frame: centre, outward normal, tangent-up and tangent-right. */
export function frameOn(e, yawDeg, pitchDeg) {
  const yaw = yawDeg * DEG;
  const pitch = pitchDeg * DEG;
  const dir = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  const p = [e.c[0] + e.r[0] * dir[0], e.c[1] + e.r[1] * dir[1], e.c[2] + e.r[2] * dir[2]];
  const n = unit([dir[0] / e.r[0], dir[1] / e.r[1], dir[2] / e.r[2]]);
  const v = unit(sub(EL, scale(n, dot(EL, n))));
  const u = cross(v, n);
  return { center: p, n, u, v };
}

/** Ellipsoid blob. */
export function blob(b, M, mat, joint, center, radii, opts = {}) {
  b.addOval({ mat: M[mat], joint, center, radii, rot: opts.rot ?? [0, 0, 0], segments: opts.seg ?? 12, bands: opts.bands ?? 6, phase: opts.phase ?? 0 });
}

/** Oriented ellipsoid with explicit axes u (width), v (height), n (depth). */
export function ovalAxes(b, M, mat, joint, center, axes, radii, opts = {}) {
  b.addOvalAxes({ mat: M[mat], joint, center, axes, radii, segments: opts.seg ?? 12, bands: opts.bands ?? 6, phase: opts.phase ?? 0 });
}

/** Rounded patch / bead lying on an ellipsoid surface. */
export function patch(b, M, mat, joint, e, yawDeg, pitchDeg, ru, rv, depth, { lift = 0.003, tiltDeg = 0, seg = 12, bands = 5 } = {}) {
  const f = frameOn(e, yawDeg, pitchDeg);
  const t = tiltDeg * DEG;
  const uu = add(scale(f.u, Math.cos(t)), scale(f.v, Math.sin(t)));
  const vv = add(scale(f.u, -Math.sin(t)), scale(f.v, Math.cos(t)));
  b.addOvalAxes({ mat: M[mat], joint, center: add(f.center, scale(f.n, lift)), axes: [uu, vv, f.n], radii: [ru, rv, depth], segments: seg, bands });
  return f;
}

/** Big shiny storybook eye with two glints, placed on an ellipsoid surface. */
export function eye(b, M, joint, e, yawDeg, pitchDeg, { ru, rv, depth, lift = 0.004, glint = 0.013, mat = 'eye', shine = 'eyeShine', tiltDeg = 0 } = {}) {
  const f = patch(b, M, mat, joint, e, yawDeg, pitchDeg, ru, rv, depth, { lift, seg: 12, bands: 6, tiltDeg });
  const c = add(f.center, scale(f.n, lift));
  const g1 = add(c, add(add(scale(f.u, -ru * 0.3), scale(f.v, rv * 0.32)), scale(f.n, depth * 0.9)));
  blob(b, M, shine, joint, g1, [glint, glint * 1.2, glint * 0.72], { seg: 8, bands: 4 });
  const g2 = add(c, add(add(scale(f.u, ru * 0.34), scale(f.v, -rv * 0.32)), scale(f.n, depth * 0.84)));
  blob(b, M, shine, joint, g2, [glint * 0.45, glint * 0.48, glint * 0.36], { seg: 6, bands: 3 });
  return f;
}

/** Soft cheek blush. */
export function blush(b, M, joint, e, yawDeg, pitchDeg, ru, rv, mat = 'blush') {
  patch(b, M, mat, joint, e, yawDeg, pitchDeg, ru, rv, 0.012, { lift: 0.002, seg: 10, bands: 4 });
}

/** Tapered round tube between two points. */
export function tube(b, M, mat, joint, a, c, rA, rB, sides = 10, capStart = true, capEnd = true) {
  b.addTube({ mat: M[mat], joint, a, b: c, rA, rB, sides, capStart, capEnd });
}

/**
 * Tapered polyline tube (tails, horns, bell straps). Consecutive segments share
 * their end rings; small ellipsoids at interior joints hide the bend seams.
 */
export function chain(b, M, { pts, radii, mat, mats, joints, joint, sides = 8, balls = true, ballMat, ballJoint }) {
  const n = pts.length;
  for (let i = 0; i < n - 1; i++) {
    b.addTube({
      mat: M[(mats ?? [])[i] ?? mat],
      joint: Array.isArray(joints) ? joints[i] : joint,
      a: pts[i],
      b: pts[i + 1],
      rA: radii[i],
      rB: radii[i + 1],
      sides,
      capStart: i === 0,
      capEnd: i === n - 2,
    });
  }
  if (balls) {
    for (let i = 1; i < n - 1; i++) {
      const rr = radii[i] * 0.98;
      b.addOval({
        mat: M[(ballMat ?? mats?.[i - 1]) ?? mat],
        joint: ballJoint ?? (Array.isArray(joints) ? joints[i - 1] : joint),
        center: pts[i],
        radii: [rr, rr, rr],
        segments: 8,
        bands: 4,
      });
    }
  }
}

/** Flat leaf-shaped tag with a lighter vein, hanging from a brass loop. */
export function leafTag(b, M, { joint, top, width = 0.05, height = 0.085, thickness = 0.014, leaf = 'leaf', vein = 'leafDark', ring = 'brass', tiltX = 0 }) {
  // `top` is the ring centre; the blade hangs below it, facing +Z (tilted by tiltX around X).
  const cx = top[0];
  const cz = top[2];
  const y0 = top[1] - 0.012; // blade top, just under the ring
  const w = width / 2;
  const h = height;
  const pts = [
    [0, y0],
    [w * 0.62, y0 - h * 0.14],
    [w, y0 - h * 0.42],
    [w * 0.66, y0 - h * 0.72],
    [0, y0 - h],
    [-w * 0.66, y0 - h * 0.72],
    [-w, y0 - h * 0.42],
    [-w * 0.62, y0 - h * 0.14],
  ];
  const tilt = tiltX * DEG;
  const place = (x, y, zOff) => {
    const dy = y - y0; // <= 0, so the blade hangs down from the ring
    // Positive tiltX swings the tip forward (+Z) around the top edge.
    return [cx + x, y0 + dy * Math.cos(tilt), cz + zOff - dy * Math.sin(tilt)];
  };
  const front = pts.map(([x, y]) => place(x, y, 0.012 + thickness * 0.5));
  b.addPrism({ mat: M[leaf], joint, pts: front, thickness, normal: [0, 0, 1] });
  // centre vein, slightly proud of the blade
  const vw = w * 0.16;
  const veinPts = [
    [vw, y0 - h * 0.12],
    [vw, y0 - h * 0.74],
    [0, y0 - h * 0.88],
    [-vw, y0 - h * 0.74],
    [-vw, y0 - h * 0.12],
  ].map(([x, y]) => place(x, y, 0.012 + thickness + 0.003));
  b.addPrism({ mat: M[vein], joint, pts: veinPts, thickness: 0.008, normal: [0, 0, 1] });
  // brass loop
  b.addTorus({ mat: M[ring], joint, center: top, axis: [0, 0, 1], r: 0.012, rRadial: 0.0045, rAxial: 0.0045, sides: 12, tubeSides: 5 });
}

/** Bell: brass ball, dark slit, clapper. `center` is the ball centre. */
export function bell(b, M, { joint, center, r = 0.06, strapFrom, strapMat = 'collarRed', ring = 'brass', strapR = 0.012 }) {
  const [x, y, z] = center;
  if (strapFrom) tube(b, M, strapMat, joint, strapFrom, [x, y + r * 0.92, z - r * 0.1], strapR, strapR, 6);
  blob(b, M, ring, joint, center, [r, r, r], { seg: 14, bands: 7 });
  // slit on the front (+Z), a small dark bead sitting proud of the brass
  blob(b, M, 'darkBrown', joint, [x, y - r * 0.12, z + r * 0.93], [r * 0.46, r * 0.14, r * 0.16], { seg: 8, bands: 4 });
  // clapper peeking out under the bell
  blob(b, M, ring, joint, [x, y - r * 0.98, z], [r * 0.28, r * 0.3, r * 0.28], { seg: 8, bands: 4 });
  // little hanger loop
  b.addTorus({ mat: M[ring], joint, center: [x, y + r * 1.02, z], axis: [0, 0, 1], r: r * 0.22, rRadial: r * 0.07, rAxial: r * 0.07, sides: 10, tubeSides: 5 });
}

/** Two mirrored chains of feather-like ovals (used for the hen's tail fan). */
export function mirrorX(pts) {
  return pts.map(([x, y, z]) => [-x, y, z]);
}

export { add, cross, dot, scale, sub, unit };
