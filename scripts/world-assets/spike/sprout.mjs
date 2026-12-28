#!/usr/bin/env node
// sprout.glb — animated, skinned, low-poly sprout avatar for One Game.
//
//   node scripts/world-assets/spike/sprout.mjs            # generate + validate
//   node scripts/world-assets/spike/sprout.mjs --check    # validate the existing GLB only
//   node scripts/world-assets/spike/sprout.mjs --out P    # write somewhere else
//
// Everything is deterministic: built-in modules only, no randomness, no
// timestamps, no external tools. The output is a self-contained glTF 2.0 binary
// with one skinned mesh, a two-joint skeleton (Root -> Tip, the same hierarchy
// the engine-spike avatar used) and five named clips:
//
//   Idle  2.0 s  loop   gentle breathing + side sway
//   Walk  1.0 s  loop   alternating side lean, small bob, counter-rotating tip
//   Run   0.7 s  loop   faster, bigger lean and bob, forward pitch
//   Jump  0.5 s  once   squash, launch +0.44 m, stretch, land squash, settle
//   Use   0.6 s  once   quick forward bow/squash with a small +Z lunge, back to neutral
//
// All clips animate the Root joint (rotation, translation, scale) and the Tip
// joint (rotation). Idle/Walk/Run start and end on identical keys; Jump/Use
// start and end on the rest pose. Times are strictly increasing and start at 0.
//
// The script re-parses the bytes it wrote and checks the container, accessor
// bounds, flat-shaded normals, skin weights, joint indices, quaternion lengths,
// key times and loop endpoints. Any failure exits non-zero. It does not claim to
// be the Khronos glTF-Validator; see README.md ("Sprout avatar") for that check.
//
// Rig (nodes): 0 RigRoot -> 1 Root (joint 0, ground pivot) -> 2 Tip (joint 1,
// y = 0.5 pivot) ; 3 SproutBody (mesh 0, skin 0). Both joints use hard weights.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const OUT = outIndex >= 0 && args[outIndex + 1] ? resolve(args[outIndex + 1]) : resolve(REPO, 'gameweb/public/world-assets/spike/sprout.glb');
const CHECK_ONLY = args.includes('--check');

// glTF stores little-endian floats; every supported build machine is LE, but
// fail loudly rather than silently writing a corrupt buffer anywhere else.
if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) throw new Error('sprout.mjs requires a little-endian host');

const DEG = Math.PI / 180;
const f32 = Math.fround;

// ------------------------------------------------------------- materials ----
// baseColorFactor is linear RGB (glTF), roughness/metallic follow the spike's
// matte Principled look. doubleSided matches the other spike assets.

const MATERIALS = [
  { name: 'SproutStem', rgb: [0.24, 0.52, 0.22], roughness: 0.78 },
  { name: 'SproutLeaf', rgb: [0.42, 0.72, 0.25], roughness: 0.68 },
  { name: 'SproutLeafDark', rgb: [0.2, 0.42, 0.19], roughness: 0.72 },
  { name: 'SproutHead', rgb: [0.95, 0.74, 0.4], roughness: 0.62 },
  { name: 'SproutBlush', rgb: [0.94, 0.42, 0.36], roughness: 0.74 },
  { name: 'SproutFace', rgb: [0.11, 0.08, 0.06], roughness: 0.36 },
  { name: 'SproutEyeShine', rgb: [1.0, 0.98, 0.9], roughness: 0.22 },
  { name: 'SproutRoot', rgb: [0.48, 0.31, 0.17], roughness: 0.86 },
];
const M = { STEM: 0, LEAF: 1, LEAF_DARK: 2, HEAD: 3, BLUSH: 4, FACE: 5, SHINE: 6, ROOT: 7 };

// ------------------------------------------------------- glTF buffer store -----

const BIN_CHUNKS = [];
let BIN_LENGTH = 0;
const bufferViews = [];
const accessors = [];

const align4 = (n) => (n + 3) & ~3;

function addBufferView(typedArray, target) {
  const pad = align4(BIN_LENGTH) - BIN_LENGTH;
  if (pad) {
    BIN_CHUNKS.push(Buffer.alloc(pad));
    BIN_LENGTH += pad;
  }
  const bytes = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
  const view = { buffer: 0, byteOffset: BIN_LENGTH, byteLength: bytes.length };
  if (target !== undefined) view.target = target;
  BIN_CHUNKS.push(bytes);
  BIN_LENGTH += bytes.length;
  bufferViews.push(view);
  return bufferViews.length - 1;
}

function addAccessor(typedArray, { componentType, type, count, target, min, max }) {
  const bufferView = addBufferView(typedArray, target);
  const accessor = { bufferView, componentType, count, type };
  if (min) accessor.min = min;
  if (max) accessor.max = max;
  accessors.push(accessor);
  return accessors.length - 1;
}

// ---------------------------------------------------------- mesh builder ------
// Flat-shaded: every triangle owns its three vertices and one face normal.
// Primitives are grouped by material; each face carries a single joint (hard
// weights), which is all this two-joint rig needs.

const prims = MATERIALS.map(() => ({ pos: [], nrm: [], joints: [], weights: [], idx: [] }));

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]);
  if (l < 1e-9) throw new Error('cannot normalise a zero-length vector');
  return [a[0] / l, a[1] / l, a[2] / l];
};

// Add a convex, roughly star-shaped polygon. `inside` is a point inside the
// solid (not necessarily the polygon's plane); winding is derived from it, so
// every face ends up pointing away from the interior.
function addFace(mat, joint, rawPts, inside) {
  const pts = rawPts.map((p) => [p[0], p[1], p[2]]);
  const n = pts.length;
  if (n < 3) throw new Error('face needs at least three points');
  // Newell's method gives a robust area-weighted normal for any planar polygon.
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  let normal = [nx, ny, nz];
  const length = Math.hypot(normal[0], normal[1], normal[2]);
  if (length < 1e-9) throw new Error('degenerate face (zero area)');
  normal = [normal[0] / length, normal[1] / length, normal[2] / length];
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const p of pts) {
    cx += p[0];
    cy += p[1];
    cz += p[2];
  }
  cx /= n;
  cy /= n;
  cz /= n;
  if (dot(normal, [cx - inside[0], cy - inside[1], cz - inside[2]]) < 0) {
    pts.reverse();
    normal = [-normal[0], -normal[1], -normal[2]];
  }

  const prim = prims[mat];
  const base = prim.pos.length / 3;
  const nx32 = f32(normal[0]);
  const ny32 = f32(normal[1]);
  const nz32 = f32(normal[2]);
  for (const p of pts) {
    prim.pos.push(f32(p[0]), f32(p[1]), f32(p[2]));
    prim.nrm.push(nx32, ny32, nz32);
    prim.joints.push(joint, 0, 0, 0);
    prim.weights.push(1, 0, 0, 0);
  }
  for (let i = 1; i < n - 1; i++) prim.idx.push(base, base + i, base + i + 1);
}

// Tapered n-gon prism around the Y axis, optionally offset in x/z.
function addPrism({ mat, joint, y0, y1, r0, r1, sides = 8, center = [0, 0], phase = 0, capBottom = true, capTop = true }) {
  const [cx, cz] = center;
  const ring = (y, r) =>
    Array.from({ length: sides }, (_, i) => {
      const a = phase + (i / sides) * Math.PI * 2;
      return [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];
    });
  const bottom = ring(y0, r0);
  const top = ring(y1, r1);
  const inside = [cx, (y0 + y1) / 2, cz];
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    addFace(mat, joint, [bottom[i], top[i], top[j], bottom[j]], inside);
  }
  if (capBottom) addFace(mat, joint, bottom, inside);
  if (capTop) addFace(mat, joint, top, inside);
}

// Low-poly UV ellipsoid. `phase` rotates the longitude so a triangle fan can be
// centred on +Z (used to give the face a flat front facet).
function addSphere({ mat, joint, center, radii, segments = 10, bands = 8, phase = 0 }) {
  const [cx, cy, cz] = center;
  const [rx, ry, rz] = radii;
  const point = (lat, a) => [cx + rx * Math.cos(lat) * Math.cos(a), cy + ry * Math.sin(lat), cz + rz * Math.cos(lat) * Math.sin(a)];
  for (let k = 0; k < bands; k++) {
    const lat0 = -Math.PI / 2 + (k / bands) * Math.PI;
    const lat1 = -Math.PI / 2 + ((k + 1) / bands) * Math.PI;
    for (let i = 0; i < segments; i++) {
      const a0 = phase + (i / segments) * Math.PI * 2;
      const a1 = phase + ((i + 1) / segments) * Math.PI * 2;
      if (k === 0) {
        addFace(mat, joint, [[cx, cy - ry, cz], point(lat1, a0), point(lat1, a1)], center);
      } else if (k === bands - 1) {
        addFace(mat, joint, [point(lat0, a0), point(lat0, a1), [cx, cy + ry, cz]], center);
      } else {
        addFace(mat, joint, [point(lat0, a0), point(lat0, a1), point(lat1, a1), point(lat1, a0)], center);
      }
    }
  }
}

// A ridged, closed 3D leaf. Local +Y is the tip, X the width, Z the thickness.
// pitch tilts the tip toward +Z, tilt leans it sideways (toward -X for +tilt),
// yaw swings the leaf plane around the vertical.
function addLeaf({ mat, joint, origin, length, width, thickness, pitch = 0, yaw = 0, tilt = 0 }) {
  const px = pitch * DEG;
  const yy = yaw * DEG;
  const tz = tilt * DEG;
  const cx = Math.cos(px);
  const sx = Math.sin(px);
  const cy = Math.cos(yy);
  const sy = Math.sin(yy);
  const cz = Math.cos(tz);
  const sz = Math.sin(tz);
  const place = (v) => {
    const [x, y, z] = v;
    const y1 = y * cx - z * sx;
    const z1 = y * sx + z * cx;
    const x2 = x * cz - y1 * sz;
    const y2 = x * sz + y1 * cz;
    return [origin[0] + x2 * cy + z1 * sy, origin[1] + y2, origin[2] - x2 * sy + z1 * cy];
  };
  const mid = length * 0.45;
  const base = [0, 0, 0];
  const left = [-width / 2, mid, 0];
  const tip = [0, length, 0];
  const right = [width / 2, mid, 0];
  const ridgeTop = [0, mid, thickness / 2];
  const ridgeBottom = [0, mid, -thickness / 2];
  const inside = place([0, mid, 0]);
  const faces = [
    [base, left, ridgeTop],
    [left, tip, ridgeTop],
    [tip, right, ridgeTop],
    [right, base, ridgeTop],
    [base, left, ridgeBottom],
    [left, tip, ridgeBottom],
    [tip, right, ridgeBottom],
    [right, base, ridgeBottom],
  ];
  for (const face of faces) addFace(mat, joint, face.map(place), inside);
}

// -------------------------------------------------------------- build body ----
// Y is up, the character faces +Z. Root joint (0) carries the lower stem and
// feet; Tip joint (1, pivot at y = 0.5) carries the upper stem, head, face,
// collar, arms and top leaves. Lowest geometry is exactly y = 0.

// Root feet: two little root nubs peeking out in front of the stem.
addSphere({ mat: M.ROOT, joint: 0, center: [-0.15, 0.065, 0.08], radii: [0.13, 0.065, 0.17], segments: 8, bands: 6 });
addSphere({ mat: M.ROOT, joint: 0, center: [0.15, 0.065, 0.08], radii: [0.13, 0.065, 0.17], segments: 8, bands: 6 });

// Lower stem (joint 0) and upper stem (joint 1), overlapping slightly at y=0.5.
addPrism({ mat: M.STEM, joint: 0, y0: 0, y1: 0.58, r0: 0.2, r1: 0.155, sides: 8, phase: Math.PI / 8 });
addPrism({ mat: M.STEM, joint: 1, y0: 0.52, y1: 1.04, r0: 0.15, r1: 0.13, sides: 8, phase: Math.PI / 8 });

// Leafy collar under the head, hiding the stem/head seam.
addPrism({ mat: M.LEAF_DARK, joint: 1, y0: 0.96, y1: 1.04, r0: 0.155, r1: 0.225, sides: 8, phase: Math.PI / 8 });

// Head: cream, low-poly, flat front facet for the face.
addSphere({ mat: M.HEAD, joint: 1, center: [0, 1.34, 0], radii: [0.34, 0.32, 0.33], segments: 12, bands: 8, phase: Math.PI / 12 });

// Face (all on joint 1, sitting just proud of the front facet).
addSphere({ mat: M.FACE, joint: 1, center: [-0.12, 1.385, 0.3], radii: [0.048, 0.066, 0.03], segments: 8, bands: 6 });
addSphere({ mat: M.FACE, joint: 1, center: [0.12, 1.385, 0.3], radii: [0.048, 0.066, 0.03], segments: 8, bands: 6 });
addSphere({ mat: M.SHINE, joint: 1, center: [-0.134, 1.405, 0.323], radii: [0.013, 0.015, 0.011], segments: 6, bands: 4 });
addSphere({ mat: M.SHINE, joint: 1, center: [0.106, 1.405, 0.323], radii: [0.013, 0.015, 0.011], segments: 6, bands: 4 });
addSphere({ mat: M.BLUSH, joint: 1, center: [-0.205, 1.295, 0.252], radii: [0.055, 0.034, 0.028], segments: 8, bands: 5 });
addSphere({ mat: M.BLUSH, joint: 1, center: [0.205, 1.295, 0.252], radii: [0.055, 0.034, 0.028], segments: 8, bands: 5 });
addSphere({ mat: M.FACE, joint: 1, center: [0, 1.265, 0.315], radii: [0.031, 0.023, 0.017], segments: 8, bands: 5 });

// Sprout stalk + three leaves on top of the head.
addPrism({ mat: M.STEM, joint: 1, y0: 1.62, y1: 1.82, r0: 0.045, r1: 0.03, sides: 6 });
addLeaf({ mat: M.LEAF, joint: 1, origin: [0, 1.8, 0], length: 0.36, width: 0.23, thickness: 0.04, pitch: 4, yaw: 16, tilt: 50 });
addLeaf({ mat: M.LEAF, joint: 1, origin: [0, 1.8, 0], length: 0.36, width: 0.23, thickness: 0.04, pitch: 4, yaw: -16, tilt: -50 });
addLeaf({ mat: M.LEAF, joint: 1, origin: [0, 1.8, 0], length: 0.22, width: 0.14, thickness: 0.035, pitch: 12, yaw: 0, tilt: 0 });

// Leafy arms on the upper stem, angled slightly forward for a friendly stance.
addLeaf({ mat: M.LEAF, joint: 1, origin: [-0.12, 0.88, 0], length: 0.38, width: 0.21, thickness: 0.04, pitch: 0, yaw: 14, tilt: 80 });
addLeaf({ mat: M.LEAF, joint: 1, origin: [0.12, 0.88, 0], length: 0.38, width: 0.21, thickness: 0.04, pitch: 0, yaw: -14, tilt: -80 });

// --------------------------------------------------------------- clips -------
// Each clip lists, per key time, the Root TRS and the Tip rotation. Rotation
// values are Euler degrees (X forward pitch, Y twist, Z side lean), composed
// Z * Y * X into a unit quaternion. Translation is metres, scale is a factor.
// First/last keys match exactly; Jump and Use first/last are the rest pose.

const CLIPS = [
  {
    name: 'Idle',
    duration: 2.0,
    loop: true,
    times: [0, 0.5, 1.0, 1.5, 2.0],
    root: {
      rot: [[0, 0, 0], [1.0, 0, 2.4], [1.4, 0, 0], [1.0, 0, -2.4], [0, 0, 0]],
      pos: [[0, 0, 0], [0, 0.012, 0], [0, 0.016, 0], [0, 0.012, 0], [0, 0, 0]],
      scale: [[1, 1, 1], [0.994, 1.018, 0.994], [0.992, 1.024, 0.992], [0.994, 1.018, 0.994], [1, 1, 1]],
    },
    tip: {
      rot: [[0, 0, 0], [-0.4, 0, -3.6], [-0.5, 0, 0], [-0.4, 0, 3.6], [0, 0, 0]],
    },
  },
  {
    name: 'Walk',
    duration: 1.0,
    loop: true,
    times: [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1.0],
    root: {
      rot: [
        [3, 0, 0], [3, 4, 8], [3, 6, 14], [3, 4, 8], [3, 0, 0],
        [3, -4, -8], [3, -6, -14], [3, -4, -8], [3, 0, 0],
      ],
      pos: [
        [0, 0, 0], [0.022, 0.028, 0], [0.038, 0.006, 0], [0.022, 0.028, 0], [0, 0, 0],
        [-0.022, 0.028, 0], [-0.038, 0.006, 0], [-0.022, 0.028, 0], [0, 0, 0],
      ],
      scale: [
        [1, 1, 1], [0.994, 1.012, 0.994], [1.008, 0.985, 1.008], [0.994, 1.012, 0.994], [1, 1, 1],
        [0.994, 1.012, 0.994], [1.008, 0.985, 1.008], [0.994, 1.012, 0.994], [1, 1, 1],
      ],
    },
    tip: {
      rot: [
        [2, 0, 0], [3, -2, -3.5], [4, -3, -6], [3, -2, -3.5], [2, 0, 0],
        [3, 2, 3.5], [4, 3, 6], [3, 2, 3.5], [2, 0, 0],
      ],
    },
  },
  {
    name: 'Run',
    duration: 0.7,
    loop: true,
    times: [0, 0.0875, 0.175, 0.2625, 0.35, 0.4375, 0.525, 0.6125, 0.7],
    root: {
      rot: [
        [9, 0, 0], [11, 7, 14], [13, 11, 24], [11, 7, 14], [9, 0, 0],
        [11, -7, -14], [13, -11, -24], [11, -7, -14], [9, 0, 0],
      ],
      pos: [
        [0, 0, 0], [0.04, 0.075, 0], [0.075, 0.02, 0], [0.04, 0.075, 0], [0, 0, 0],
        [-0.04, 0.075, 0], [-0.075, 0.02, 0], [-0.04, 0.075, 0], [0, 0, 0],
      ],
      scale: [
        [1, 1, 1], [0.99, 1.02, 0.99], [1.005, 0.99, 1.005], [0.99, 1.02, 0.99], [1, 1, 1],
        [0.99, 1.02, 0.99], [1.005, 0.99, 1.005], [0.99, 1.02, 0.99], [1, 1, 1],
      ],
    },
    tip: {
      rot: [
        [4, 0, 0], [6, -3.5, -7], [8, -5.5, -11], [6, -3.5, -7], [4, 0, 0],
        [6, 3.5, 7], [8, 5.5, 11], [6, 3.5, 7], [4, 0, 0],
      ],
    },
  },
  {
    name: 'Jump',
    duration: 0.5,
    loop: false,
    times: [0, 0.09, 0.17, 0.28, 0.39, 0.45, 0.5],
    root: {
      rot: [[0, 0, 0], [4, 0, 0], [-3, 0, 0], [0, 0, 0], [3, 0, 0], [5, 0, 0], [0, 0, 0]],
      pos: [[0, 0, 0], [0, 0, 0], [0, 0.13, 0], [0, 0.44, 0], [0, 0.16, 0], [0, 0, 0], [0, 0, 0]],
      scale: [
        [1, 1, 1], [1.1, 0.84, 1.1], [0.9, 1.16, 0.9], [1, 1, 1], [1, 1.02, 1], [1.12, 0.82, 1.12], [1, 1, 1],
      ],
    },
    tip: {
      rot: [[0, 0, 0], [10, 0, 0], [-8, 0, 0], [4, 0, 0], [6, 0, 0], [12, 0, 0], [0, 0, 0]],
    },
  },
  {
    name: 'Use',
    duration: 0.6,
    loop: false,
    times: [0, 0.1, 0.22, 0.34, 0.46, 0.6],
    root: {
      rot: [[0, 0, 0], [7, 0, 0], [19, 0, 0], [16, 0, 0], [5, 0, 0], [0, 0, 0]],
      pos: [[0, 0, 0], [0, 0, 0.025], [0, 0, 0.075], [0, 0, 0.06], [0, 0, 0.02], [0, 0, 0]],
      scale: [
        [1, 1, 1], [1.02, 0.96, 1.02], [1.08, 0.88, 1.08], [1.06, 0.9, 1.06], [1.01, 0.98, 1.01], [1, 1, 1],
      ],
    },
    tip: {
      rot: [[0, 0, 0], [9, 0, 0], [24, 0, 0], [20, 0, 0], [7, 0, 0], [0, 0, 0]],
    },
  },
];

const EXPECTED_CLIPS = CLIPS.map(({ name, duration, loop }) => ({ name, duration, loop }));

// ------------------------------------------------------------- quaternions ---

const quatMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

function quatFromEuler([xDeg, yDeg, zDeg]) {
  const x = xDeg * DEG;
  const y = yDeg * DEG;
  const z = zDeg * DEG;
  const qx = [Math.sin(x / 2), 0, 0, Math.cos(x / 2)];
  const qy = [0, Math.sin(y / 2), 0, Math.cos(y / 2)];
  const qz = [0, 0, Math.sin(z / 2), Math.cos(z / 2)];
  const q = quatMul(quatMul(qz, qy), qx); // Z * Y * X
  const length = Math.hypot(q[0], q[1], q[2], q[3]);
  return q.map((v) => v / length);
}

// ------------------------------------------------------ mesh -> accessors -----

const primitivesByMaterial = [];
let vertexCount = 0;
let triangleCount = 0;

for (let mat = 0; mat < MATERIALS.length; mat++) {
  const prim = prims[mat];
  const count = prim.pos.length / 3;
  if (!count) continue;
  if (count > 65535) throw new Error(`material ${MATERIALS[mat].name} has ${count} vertices; UNSIGNED_SHORT indices would overflow`);
  if (prim.idx.length % 3 !== 0) throw new Error('index count is not a multiple of 3');

  const positions = Float32Array.from(prim.pos);
  const normals = Float32Array.from(prim.nrm);
  const joints = Uint8Array.from(prim.joints);
  const weights = Float32Array.from(prim.weights);
  const indices = Uint16Array.from(prim.idx);

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    for (let axis = 0; axis < 3; axis++) {
      const value = positions[i * 3 + axis];
      if (value < min[axis]) min[axis] = value;
      if (value > max[axis]) max[axis] = value;
    }
  }

  const positionAcc = addAccessor(positions, { componentType: 5126, type: 'VEC3', count, target: 34962, min, max });
  const normalAcc = addAccessor(normals, { componentType: 5126, type: 'VEC3', count, target: 34962 });
  const jointsAcc = addAccessor(joints, { componentType: 5121, type: 'VEC4', count, target: 34962 });
  const weightsAcc = addAccessor(weights, { componentType: 5126, type: 'VEC4', count, target: 34962 });
  const indexAcc = addAccessor(indices, { componentType: 5123, type: 'SCALAR', count: indices.length, target: 34963 });
  primitivesByMaterial.push({
    attributes: { POSITION: positionAcc, NORMAL: normalAcc, JOINTS_0: jointsAcc, WEIGHTS_0: weightsAcc },
    indices: indexAcc,
    material: mat,
    mode: 4,
  });
  vertexCount += count;
  triangleCount += indices.length / 3;
}

// ------------------------------------------------------- inverse bind mats ----
// Same bind pose as the engine-spike avatar: joint 0 (Root) identity, joint 1
// (Tip) the inverse of T(0, 0.5, 0). Column-major, as glTF requires.

const INVERSE_BIND_MATRICES = new Float32Array([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, -0.5, 0, 1,
]);
const inverseBindAcc = addAccessor(INVERSE_BIND_MATRICES, { componentType: 5126, type: 'MAT4', count: 2 });

// -------------------------------------------------- animations -> accessors ---

const NOTE_VEC3_FOR = { translation: 3, scale: 3, rotation: 4 };

function addChannel(targetNode, path, keys) {
  const lanes = NOTE_VEC3_FOR[path];
  const count = keys.length;
  const values = new Float32Array(count * lanes);
  keys.forEach((value, i) => {
    if (value.length !== lanes) throw new Error(`${path} key has ${value.length} lanes, expected ${lanes}`);
    for (let lane = 0; lane < lanes; lane++) {
      const n = value[lane];
      if (!Number.isFinite(n)) throw new Error(`non-finite ${path} value`);
      values[i * lanes + lane] = n;
    }
  });
  const output = addAccessor(values, { componentType: 5126, type: lanes === 4 ? 'VEC4' : 'VEC3', count });
  return { output, lanes, count };
}

function buildAnimation(clip) {
  const times = Float32Array.from(clip.times);
  if (times.length !== clip.root.rot.length || times.length !== clip.root.pos.length || times.length !== clip.root.scale.length || times.length !== clip.tip.rot.length) {
    throw new Error(`${clip.name}: root/tip key arrays must match the time array length`);
  }
  const input = addAccessor(times, {
    componentType: 5126,
    type: 'SCALAR',
    count: times.length,
    min: [times[0]],
    max: [times[times.length - 1]],
  });

  const channels = [];
  const samplers = [];
  const push = (node, path, keys) => {
    const { output } = addChannel(node, path, keys);
    samplers.push({ input, output, interpolation: 'LINEAR' });
    channels.push({ sampler: samplers.length - 1, target: { node, path } });
  };

  push(1, 'rotation', clip.root.rot.map(quatFromEuler));
  push(1, 'translation', clip.root.pos);
  push(1, 'scale', clip.root.scale);
  push(2, 'rotation', clip.tip.rot.map(quatFromEuler));
  return { name: clip.name, channels, samplers };
}

const animations = CLIPS.map(buildAnimation);

// ---------------------------------------------------------------- assemble ---

const bin = Buffer.concat(BIN_CHUNKS, BIN_LENGTH);
const paddedBin = Buffer.concat([bin, Buffer.alloc(align4(bin.length) - bin.length)]);

const gltf = {
  asset: { version: '2.0', generator: 'scripts/world-assets/spike/sprout.mjs (procedural glTF 2.0)' },
  scene: 0,
  scenes: [{ name: 'SproutScene', nodes: [0, 3] }],
  nodes: [
    { name: 'RigRoot', children: [1] },
    { name: 'Root', children: [2] },
    { name: 'Tip', translation: [0, 0.5, 0] },
    { name: 'SproutBody', mesh: 0, skin: 0 },
  ],
  skins: [{ name: 'SproutSkin', joints: [1, 2], skeleton: 1, inverseBindMatrices: inverseBindAcc }],
  meshes: [{ name: 'Sprout', primitives: primitivesByMaterial }],
  materials: MATERIALS.map(({ name, rgb, roughness }) => ({
    name,
    doubleSided: true,
    pbrMetallicRoughness: {
      baseColorFactor: [rgb[0], rgb[1], rgb[2], 1],
      metallicFactor: 0,
      roughnessFactor: roughness,
    },
  })),
  animations,
  accessors,
  bufferViews,
  buffers: [{ byteLength: paddedBin.length }],
};

const jsonBytes = Buffer.from(JSON.stringify(gltf), 'utf8');
const jsonPadded = Buffer.concat([jsonBytes, Buffer.alloc(align4(jsonBytes.length) - jsonBytes.length, 0x20)]);

const totalLength = 12 + 8 + jsonPadded.length + 8 + paddedBin.length;
const header = Buffer.alloc(12);
header.write('glTF', 0, 'ascii');
header.writeUInt32LE(2, 4);
header.writeUInt32LE(totalLength, 8);
const jsonHeader = Buffer.alloc(8);
jsonHeader.writeUInt32LE(jsonPadded.length, 0);
jsonHeader.writeUInt32LE(0x4e4f534a, 4);
const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(paddedBin.length, 0);
binHeader.writeUInt32LE(0x004e4942, 4);

const glb = Buffer.concat([header, jsonHeader, jsonPadded, binHeader, paddedBin]);

// ------------------------------------------------------------ self-validate ---

const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const COMPONENT_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const GLB_JSON = 0x4e4f534a;
const GLB_BIN = 0x004e4942;

function readGlb(file) {
  const bytes = readFileSync(file);
  const errors = [];
  if (bytes.length < 20) return { bytes, errors: ['file is shorter than a GLB header'], json: null, bin: null };
  if (bytes.toString('ascii', 0, 4) !== 'glTF') errors.push('bad GLB magic');
  if (bytes.readUInt32LE(4) !== 2) errors.push('container version is not 2');
  if (bytes.readUInt32LE(8) !== bytes.length) errors.push('header length does not match file size');
  let offset = 12;
  let json = null;
  let bin = null;
  let chunkIndex = 0;
  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32LE(offset);
    const type = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + length > bytes.length) {
      errors.push('chunk extends past the end of the file');
      break;
    }
    if (chunkIndex === 0 && type !== GLB_JSON) errors.push('first chunk is not JSON');
    if (chunkIndex === 1 && type !== GLB_BIN) errors.push('second chunk is not BIN');
    if (type === GLB_JSON) {
      try {
        json = JSON.parse(bytes.toString('utf8', start, start + length));
      } catch (error) {
        errors.push('JSON chunk does not parse: ' + error.message);
      }
    } else if (type === GLB_BIN) {
      bin = bytes.subarray(start, start + length);
    }
    offset = start + length;
    chunkIndex++;
  }
  if (offset !== bytes.length) errors.push('trailing bytes after the last chunk');
  if (!json) errors.push('no JSON chunk');
  if (!bin) errors.push('no BIN chunk');
  if (chunkIndex !== 2) errors.push(`expected exactly 2 chunks, found ${chunkIndex}`);
  return { bytes, errors, json, bin };
}

function readAccessor(json, bin, index) {
  const a = json.accessors[index];
  const view = json.bufferViews[a.bufferView];
  const lanes = COMPONENTS[a.type];
  const componentBytes = COMPONENT_BYTES[a.componentType];
  const base = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const out = new Array(a.count * lanes);
  for (let i = 0; i < out.length; i++) {
    const at = base + i * componentBytes;
    switch (a.componentType) {
      case 5126:
        out[i] = bin.readFloatLE(at);
        break;
      case 5123:
        out[i] = bin.readUInt16LE(at);
        break;
      case 5121:
        out[i] = bin.readUInt8(at);
        break;
      case 5125:
        out[i] = bin.readUInt32LE(at);
        break;
      default:
        throw new Error(`unsupported accessor component type ${a.componentType}`);
    }
  }
  return out;
}

function nearly(a, b, tolerance = 1e-5) {
  return Math.abs(a - b) <= tolerance;
}

function validateGlb(file) {
  const errors = [];
  const fail = (message) => errors.push(message);
  const { bytes, errors: containerErrors, json: gltf, bin } = readGlb(file);
  for (const message of containerErrors) fail(message);
  if (!gltf || !bin) return { errors, bytes, stats: null };

  if (gltf.asset?.version !== '2.0') fail('asset.version is not 2.0');

  // buffers / views / accessors stay inside the embedded BIN chunk and are aligned.
  if ((gltf.buffers ?? []).length !== 1) fail('expected exactly one embedded buffer');
  const buffer = gltf.buffers?.[0];
  if (!buffer) fail('no buffers');
  else {
    if (buffer.uri !== undefined) fail('buffer has an external uri');
    if (buffer.byteLength !== bin.length) fail(`buffer.byteLength ${buffer.byteLength} != BIN chunk ${bin.length}`);
  }
  const views = gltf.bufferViews ?? [];
  for (const [i, view] of views.entries()) {
    if ((view.byteOffset ?? 0) % 4 !== 0) fail(`bufferView ${i} byteOffset is not 4-byte aligned`);
    if ((view.byteOffset ?? 0) + view.byteLength > bin.length) fail(`bufferView ${i} runs past the BIN chunk`);
  }
  const acc = gltf.accessors ?? [];
  for (const [i, a] of acc.entries()) {
    const view = views[a.bufferView];
    if (!view) {
      fail(`accessor ${i} references missing bufferView ${a.bufferView}`);
      continue;
    }
    const lanes = COMPONENTS[a.type];
    const componentBytes = COMPONENT_BYTES[a.componentType];
    if (!lanes || !componentBytes) {
      fail(`accessor ${i} has unsupported type/componentType`);
      continue;
    }
    const start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const end = start + a.count * lanes * componentBytes;
    if (start % componentBytes !== 0) fail(`accessor ${i} byteOffset is not aligned to its component size`);
    if (end > (view.byteOffset ?? 0) + view.byteLength) fail(`accessor ${i} runs past its bufferView`);
    if (end > bin.length) fail(`accessor ${i} runs past the BIN chunk`);
  }

  // skin / node structure.
  const nodes = gltf.nodes ?? [];
  if (nodes.length !== 4) fail(`expected 4 nodes, found ${nodes.length}`);
  const names = nodes.map((n) => n.name);
  if (JSON.stringify(names) !== JSON.stringify(['RigRoot', 'Root', 'Tip', 'SproutBody'])) fail(`unexpected node names: ${names.join(', ')}`);
  const root = nodes[1];
  const tip = nodes[2];
  if (JSON.stringify(root?.children) !== JSON.stringify([2])) fail('Root must have Tip as its only child');
  if (JSON.stringify(tip?.translation) !== JSON.stringify([0, 0.5, 0])) fail('Tip rest translation must be [0, 0.5, 0]');
  if (root?.translation || root?.rotation || root?.scale) fail('Root must have a neutral rest transform');
  if (JSON.stringify(nodes[0]?.children) !== JSON.stringify([1])) fail('RigRoot must have Root as its only child');
  if (nodes[3]?.mesh !== 0 || nodes[3]?.skin !== 0 || nodes[3]?.children) fail('SproutBody must be the root mesh node with mesh 0 and skin 0');
  if (JSON.stringify(gltf.scenes?.[gltf.scene ?? 0]?.nodes) !== JSON.stringify([0, 3])) fail('default scene must contain RigRoot and SproutBody');

  const skin = gltf.skins?.[0];
  if (!skin) fail('no skin');
  else {
    if (JSON.stringify(skin.joints) !== JSON.stringify([1, 2])) fail('skin joints must be nodes [1, 2]');
    if (skin.skeleton !== 1) fail('skin skeleton must be node 1');
    if (skin.inverseBindMatrices === undefined) fail('skin has no inverseBindMatrices');
    else {
      if (acc[skin.inverseBindMatrices]?.count !== 2) fail('inverseBindMatrices must have 2 matrices');
      const ibm = readAccessor(gltf, bin, skin.inverseBindMatrices);
      // joint 0 identity; joint 1 = T(0, -0.5, 0), column-major.
      const expected = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -0.5, 0, 1];
      if (ibm.length !== expected.length || ibm.some((v, i) => !nearly(v, expected[i]))) fail('inverse bind matrices do not match the Root/Tip bind pose');
    }
  }

  // mesh primitives: attributes, flat normals, hard weights, finite indices.
  if ((gltf.meshes ?? []).length !== 1) fail('expected exactly one mesh');
  const mesh = gltf.meshes?.[0];
  const primsOut = mesh?.primitives ?? [];
  if (!primsOut.length) fail('mesh has no primitives');
  let vertices = 0;
  let triangles = 0;
  for (const [p, prim] of primsOut.entries()) {
    const attrs = prim.attributes ?? {};
    for (const key of ['POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0']) {
      if (attrs[key] === undefined) fail(`primitive ${p} is missing ${key}`);
    }
    if (prim.mode !== undefined && prim.mode !== 4) fail(`primitive ${p} is not TRIANGLES`);
    if (!gltf.materials?.[prim.material]) fail(`primitive ${p} references a missing material`);
    if (prim.indices === undefined) {
      fail(`primitive ${p} has no indices`);
      continue;
    }
    const posAcc = acc[attrs.POSITION];
    if (!posAcc) continue;
    const count = posAcc.count;
    vertices += count;
    if (!Array.isArray(posAcc.min) || !Array.isArray(posAcc.max)) fail(`primitive ${p} POSITION has no min/max`);
    const positions = readAccessor(gltf, bin, attrs.POSITION);
    for (let axis = 0; axis < 3; axis++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = axis; i < positions.length; i += 3) {
        if (positions[i] < lo) lo = positions[i];
        if (positions[i] > hi) hi = positions[i];
      }
      if (!nearly(lo, posAcc.min[axis], 1e-6) || !nearly(hi, posAcc.max[axis], 1e-6)) fail(`primitive ${p} POSITION min/max does not match its data (axis ${axis})`);
    }
    if (acc[attrs.NORMAL]?.count !== count) fail(`primitive ${p} NORMAL count mismatch`);
    const normals = readAccessor(gltf, bin, attrs.NORMAL);
    for (let i = 0; i < normals.length; i += 3) {
      const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
      if (!nearly(length, 1, 1e-3)) {
        fail(`primitive ${p} has a non-unit normal (${length})`);
        break;
      }
    }
    if (acc[attrs.JOINTS_0]?.count !== count || acc[attrs.JOINTS_0]?.type !== 'VEC4') fail(`primitive ${p} JOINTS_0 count/type mismatch`);
    if (acc[attrs.WEIGHTS_0]?.count !== count || acc[attrs.WEIGHTS_0]?.type !== 'VEC4') fail(`primitive ${p} WEIGHTS_0 count/type mismatch`);
    const joints = readAccessor(gltf, bin, attrs.JOINTS_0);
    const weights = readAccessor(gltf, bin, attrs.WEIGHTS_0);
    for (let v = 0; v < count; v++) {
      for (let lane = 0; lane < 4; lane++) {
        if (joints[v * 4 + lane] > 1) {
          fail(`primitive ${p} vertex ${v} references joint ${joints[v * 4 + lane]} (only 0 and 1 exist)`);
          break;
        }
      }
      const sum = weights[v * 4] + weights[v * 4 + 1] + weights[v * 4 + 2] + weights[v * 4 + 3];
      if (!nearly(sum, 1, 1e-5)) {
        fail(`primitive ${p} vertex ${v} weights sum to ${sum}`);
        break;
      }
      for (let lane = 0; lane < 4; lane++) {
        if (weights[v * 4 + lane] < 0 || weights[v * 4 + lane] > 1) fail(`primitive ${p} vertex ${v} has an out-of-range weight`);
      }
    }
    const indices = readAccessor(gltf, bin, prim.indices);
    if (indices.length % 3 !== 0) fail(`primitive ${p} index count is not a multiple of 3`);
    for (const index of indices) {
      if (index >= count) {
        fail(`primitive ${p} index ${index} is out of range for ${count} vertices`);
        break;
      }
    }
    triangles += indices.length / 3;
  }

  // animations: names, durations, decreasing-free key times, endpoints, lanes.
  const clips = gltf.animations ?? [];
  if (clips.length !== EXPECTED_CLIPS.length) fail(`expected ${EXPECTED_CLIPS.length} animations, found ${clips.length}`);
  const clipReport = [];
  const targetJointRotation = [0, 0, 0, 1];
  const targetRootTranslation = [0, 0, 0];
  const targetScale = [1, 1, 1];
  for (const [c, animation] of clips.entries()) {
    const expected = EXPECTED_CLIPS[c];
    if (!expected) break;
    if (animation.name !== expected.name) fail(`animation ${c} is named "${animation.name}", expected "${expected.name}"`);
    const channels = animation.channels ?? [];
    const samplers = animation.samplers ?? [];
    if (channels.length !== 4) fail(`${animation.name}: expected 4 channels, found ${channels.length}`);
    const seen = new Set();
    let duration = 0;
    for (const channel of channels) {
      const sampler = samplers[channel.sampler];
      const path = channel.target?.path;
      const node = channel.target?.node;
      const key = `${node}:${path}`;
      if (seen.has(key)) fail(`${animation.name}: duplicate channel ${key}`);
      seen.add(key);
      if (!sampler) {
        fail(`${animation.name}: channel references a missing sampler`);
        continue;
      }
      if (channel.sampler < 0 || channel.sampler >= samplers.length) fail(`${animation.name}: sampler index out of range`);
      if (sampler.interpolation !== undefined && sampler.interpolation !== 'LINEAR') fail(`${animation.name}: interpolation must be LINEAR`);
      if (node !== 1 && node !== 2) fail(`${animation.name}: channel targets non-joint node ${node}`);
      if (!['rotation', 'translation', 'scale'].includes(path)) fail(`${animation.name}: unsupported target path ${path}`);
      const lanes = NOTE_VEC3_FOR[path];
      if (!lanes) continue;
      const inputAcc = acc[sampler.input];
      const outputAcc = acc[sampler.output];
      const times = readAccessor(gltf, bin, sampler.input);
      const values = readAccessor(gltf, bin, sampler.output);
      if (!inputAcc || inputAcc.type !== 'SCALAR' || inputAcc.componentType !== 5126) fail(`${animation.name}: sampler input is not a float SCALAR accessor`);
      if (!outputAcc || outputAcc.type !== (lanes === 4 ? 'VEC4' : 'VEC3') || outputAcc.componentType !== 5126) fail(`${animation.name}: sampler output has the wrong type`);
      if (!Array.isArray(inputAcc?.min) || !Array.isArray(inputAcc?.max)) fail(`${animation.name}: input accessor is missing min/max`);
      else {
        if (!nearly(inputAcc.min[0], times[0], 1e-6) || !nearly(inputAcc.max[0], times[times.length - 1], 1e-6)) fail(`${animation.name}: input min/max does not match the key times`);
        if (inputAcc.min[0] < 0) fail(`${animation.name}: negative key time`);
      }
      if (times.length < 2) fail(`${animation.name}: needs at least 2 keys`);
      for (let i = 1; i < times.length; i++) {
        if (!(times[i] > times[i - 1])) fail(`${animation.name}: key times are not strictly increasing at index ${i}`);
      }
      if (!nearly(times[0], 0, 1e-7)) fail(`${animation.name}: first key time is ${times[0]}, expected 0`);
      duration = Math.max(duration, times[times.length - 1]);
      if (!nearly(times[times.length - 1], expected.duration, 2e-3)) fail(`${animation.name}: last key time ${times[times.length - 1]} != expected ${expected.duration}`);
      if (values.length !== times.length * lanes) fail(`${animation.name}: output count does not match input count × lanes`);
      if (values.some((v) => !Number.isFinite(v))) fail(`${animation.name}: non-finite output value`);
      const last = values.length - lanes;
      if (expected.loop) {
        for (let lane = 0; lane < lanes; lane++) {
          if (!nearly(values[lane], values[last + lane], 1e-6)) {
            fail(`${animation.name}: loop clip first/last ${path} values differ on lane ${lane}`);
            break;
          }
        }
      }
      if (path === 'rotation') {
        for (let i = 0; i < values.length; i += 4) {
          const length = Math.hypot(values[i], values[i + 1], values[i + 2], values[i + 3]);
          if (!nearly(length, 1, 1e-4)) {
            fail(`${animation.name}: non-unit quaternion at key ${i / 4}`);
            break;
          }
        }
      }
      if (!expected.loop && (animation.name === 'Jump' || animation.name === 'Use')) {
        // Jump and Use must open and close on the rest pose.
        let rest;
        if (path === 'rotation') rest = targetJointRotation;
        else if (path === 'translation') rest = targetRootTranslation;
        else rest = targetScale;
        for (let lane = 0; lane < lanes; lane++) {
          if (!nearly(values[lane], rest[lane], 1e-6) || !nearly(values[last + lane], rest[lane], 1e-6)) {
            fail(`${animation.name}: must start and end on the rest pose (${path} lane ${lane})`);
            break;
          }
        }
      }
    }
    if (seen.size !== 4) fail(`${animation.name}: expected root rotation/translation/scale and tip rotation channels`);
    clipReport.push({
      name: animation.name,
      duration: Number(duration.toFixed(3)),
      loop: expected.loop,
      channels: channels.length,
      keys: samplers[0] ? acc[samplers[0].input].count : 0,
    });
  }

  return {
    errors,
    bytes,
    stats: {
      vertices,
      triangles,
      materials: (gltf.materials ?? []).length,
      primitives: primsOut.length,
      joints: skin?.joints?.length ?? 0,
      clips: clipReport,
    },
  };
}

// ---------------------------------------------------------------- output -----

if (!CHECK_ONLY) {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, glb);
}

const report = validateGlb(OUT);
const relativeOut = OUT.startsWith(REPO + '/') ? OUT.slice(REPO.length + 1) : OUT;
console.log('');
console.log(`sprout.glb — ${relativeOut}`);
if (report.stats) {
  const s = report.stats;
  console.log(`  ${s.vertices} vertices · ${s.triangles} triangles · ${s.materials} materials · ${s.primitives} primitives · ${s.joints}-joint skin · ${(report.bytes.length / 1024).toFixed(1)} KB`);
  for (const clip of s.clips) {
    console.log(`  ${clip.name.padEnd(5)} ${clip.duration.toFixed(3)} s  ${clip.loop ? 'loop    ' : 'one-shot'}  ${clip.channels} channels, ${clip.keys} keys`);
  }
}
for (const error of report.errors) console.log('  ERROR: ' + error);
console.log(report.errors.length === 0 ? '  validation: 0 errors' : `  validation: FAILED (${report.errors.length} error${report.errors.length === 1 ? '' : 's'})`);
console.log('');

if (report.errors.length) process.exit(1);
