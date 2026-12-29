#!/usr/bin/env node
// villager.glb — an original procedural, skinned low-poly villager for One Game,
// with two palette/outfit variants (Moss the gardener, Pip the merchant).
//
//   node scripts/world-assets/villager/villager.mjs            # generate + self-validate
//   node scripts/world-assets/villager/villager.mjs --check    # validate the existing GLB only
//   node scripts/world-assets/villager/villager.mjs --out P    # write somewhere else
//   node scripts/world-assets/villager/villager.mjs --variant gardener   # villager-gardener.glb
//   node scripts/world-assets/villager/villager.mjs --variant merchant   # villager-merchant.glb
//
// Wren (default), the village guide and gardener: a cozy stylised humanoid
// (1.762 m incl. straw hat) with a chestnut bun, cream shirt, moss-green tunic,
// canvas apron with a pocket flower, leather belt/pouch and boots. Moss and Pip
// are the same mesh, rig, weights and clips with different palette values from
// assets.mjs VARIANTS (plus small hat-band/apron/shirt colour changes); only the
// 18 material base colours differ. Built only from numbers in this pack — no
// third-party assets, textures, fonts, UVs or normal maps.
//
// Everything is deterministic: built-in modules only, no randomness, no
// timestamps, no external tools. Output is a self-contained glTF 2.0 binary:
//
//   Rig (15 joints, hard weights, one skinned mesh "VillagerBody"):
//     VillagerRig (armature) -> Root (ground pivot, joint 0)
//       -> Hips (joint 1, pelvis pivot y = 0.92)
//            -> Spine -> Chest -> Head
//            -> Chest -> UpperArm.L/R -> Forearm.L/R   (hands are skinned to the forearm)
//            -> Thigh.L/R -> Shin.L/R -> Foot.L/R
//
//   The character faces +Z, is centred on x/z, stands in an A-pose rest pose and
//   its boot soles sit exactly on y = 0. Flat-shaded, per-face hard skin weights.
//
// Five clips (names exactly Idle, Walk, Run, Jump, Use):
//
//   Idle  2.0 s  loop      breathing (chest scale + spine arch), gentle weight shift, small arm/head sway
//   Walk  1.0 s  loop      in-place walk: alternating leg/arm swings, hip twist, 4.5 cm bob, heel/toe roll
//   Run   0.7 s  loop      in-place run: bigger stride and bent-arm swing, 14 deg forward lean, flight bob
//   Jump  0.5 s  one-shot  crouch, launch, root +0.44 m at the apex, stretch, land squash, settle
//   Use   0.6 s  one-shot  friendly bow + raised right-hand wave, left arm relaxed, back to neutral
//
// Idle/Walk/Run start and end on identical keys. Jump/Use start and end on the
// rest pose. Times are strictly increasing and start at 0. Root animates
// rotation/translation/scale; Hips animates translation/rotation; the other
// joints animate rotation (Chest also scales for breathing). No morph targets.
// Walk/Run/Idle have no root translation (in-place, the client moves the NPC).
//
// Usage (same conventions as sprout.glb):
//   const bytes = await (await fetch('/world-assets/villager/villager.glb')).arrayBuffer();
//   const prefab = Scene.prefab(bytes);
//   const idle = Animation.clip({ glb: bytes, animation: 'Idle' });
//
// The script re-parses the bytes it wrote and checks the container, accessors,
// node/skin structure, inverse bind matrices, flat normals, winding, hard
// weights, joint indices, material policy, bounds, budgets, clip names and
// durations, strictly increasing key times, loop/one-shot endpoints, and that
// every animation value equals the authored clip data. It also runs a small
// forward-kinematics pose check over every key: boot soles must stay on the
// ground for Idle/Use, within a few centimetres for Walk/Run, clear the ground
// at the Jump apex, and the Use wave hand must stay clear of the hat brim.
// Any failure exits non-zero. It is not the Khronos glTF-Validator; see
// README.md ("Validation") for that check.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VARIANTS } from './assets.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const args = process.argv.slice(2);
const argValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : null;
};
const VARIANT_KEY = argValue('--variant') ?? 'wren';
const VARIANT = VARIANTS[VARIANT_KEY];
if (!VARIANT) {
  console.error(`unknown --variant "${VARIANT_KEY}"; expected one of: ${Object.keys(VARIANTS).join(', ')}`);
  process.exit(2);
}
const OUT = argValue('--out') ? resolve(argValue('--out')) : resolve(REPO, 'gameweb/public/world-assets/villager', VARIANT.file);
const CHECK_ONLY = args.includes('--check');

// glTF stores little-endian floats; every supported build machine is LE, but
// fail loudly rather than silently writing a corrupt buffer anywhere else.
if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) throw new Error('villager.mjs requires a little-endian host');

const DEG = Math.PI / 180;
const f32 = Math.fround;

// ------------------------------------------------------------- materials ----
// Palette (sRGB hex in the README / manifest) is converted to the linear RGB
// baseColorFactor glTF expects. Matte Principled look; only the brass buckle,
// buttons and flower centre use a little metallic.

// Material slot contract (names, order, roughness, metallic) is shared by every
// variant; only the hex color comes from VARIANTS[key].palette. Slot names stay
// stable across variants on purpose (e.g. VillagerTerracotta carries the hat
// band/bow and pocket trim, so Moss's is moss green and Pip's is teal). Wren's
// palette is identical to the original literal table, keeping its GLB
// byte-identical.
const MATERIAL_SLOTS = [
  { name: 'VillagerSkin', slot: 'skin', roughness: 0.62 },
  { name: 'VillagerBlush', slot: 'blush', roughness: 0.7 },
  { name: 'VillagerHair', slot: 'hair', roughness: 0.66 },
  { name: 'VillagerEye', slot: 'eye', roughness: 0.32 },
  { name: 'VillagerEyeShine', slot: 'eyeShine', roughness: 0.2 },
  { name: 'VillagerMouth', slot: 'mouth', roughness: 0.55 },
  { name: 'VillagerStraw', slot: 'straw', roughness: 0.82 },
  { name: 'VillagerStrawShade', slot: 'strawShade', roughness: 0.84 },
  { name: 'VillagerCream', slot: 'cream', roughness: 0.78 },
  { name: 'VillagerTunic', slot: 'tunic', roughness: 0.8 },
  { name: 'VillagerApron', slot: 'apron', roughness: 0.82 },
  { name: 'VillagerTrousers', slot: 'trousers', roughness: 0.84 },
  { name: 'VillagerLeather', slot: 'leather', roughness: 0.72 },
  { name: 'VillagerBoots', slot: 'boots', roughness: 0.66 },
  { name: 'VillagerBootCuff', slot: 'bootCuff', roughness: 0.7 },
  { name: 'VillagerTerracotta', slot: 'terracotta', roughness: 0.7 },
  { name: 'VillagerBrass', slot: 'brass', roughness: 0.42, metallic: 0.35 },
  { name: 'VillagerSprout', slot: 'sprout', roughness: 0.7 },
];

const MATERIALS = MATERIAL_SLOTS.map(({ name, slot, roughness, metallic = 0 }) => {
  const hex = VARIANT.palette[slot];
  if (!hex) throw new Error(`variant "${VARIANT.key}" has no palette entry for "${slot}" (${name})`);
  return { name, hex, roughness, ...(metallic ? { metallic } : {}) };
});

function hexToLinear(hex) {
  const h = hex.replace('#', '');
  const out = [];
  for (let i = 0; i < 3; i++) {
    const c = parseInt(h.slice(i * 2, i * 2 + 2), 16) / 255;
    out.push(c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  }
  return out;
}

// ---------------------------------------------------------------- rig ------
// Skin joint order (glTF JOINTS_0 values, and skip 0 = node 1). Each joint's
// world pivot in the rest pose; node local translations are pivot - parent pivot.
// Rotation rows elsewhere in this file: X = pitch (+ tips the upper body forward;
// + swings a hanging limb backward; + bends a knee; - bends an elbow), Y = yaw
// (+ turns the front toward +X = the character's left), Z = side lean
// (+ leans the torso toward -X = the character's right; + raises the left arm
// sideways, - raises the right arm). Composed Z * Y * X into a unit quaternion.

const JOINTS = [
  { name: 'Root', parent: null, pos: [0, 0, 0] },
  { name: 'Hips', parent: 'Root', pos: [0, 0.92, 0] },
  { name: 'Spine', parent: 'Hips', pos: [0, 1.02, 0] },
  { name: 'Chest', parent: 'Spine', pos: [0, 1.21, 0] },
  { name: 'Head', parent: 'Chest', pos: [0, 1.46, 0.005] },
  { name: 'UpperArm.L', parent: 'Chest', pos: [0.222, 1.395, 0] },
  { name: 'Forearm.L', parent: 'UpperArm.L', pos: [0.293, 1.16, 0.013] },
  { name: 'UpperArm.R', parent: 'Chest', pos: [-0.222, 1.395, 0] },
  { name: 'Forearm.R', parent: 'UpperArm.R', pos: [-0.293, 1.16, 0.013] },
  { name: 'Thigh.L', parent: 'Hips', pos: [0.1, 0.9, 0] },
  { name: 'Shin.L', parent: 'Thigh.L', pos: [0.1, 0.5, 0] },
  { name: 'Foot.L', parent: 'Shin.L', pos: [0.1, 0.1, 0] },
  { name: 'Thigh.R', parent: 'Hips', pos: [-0.1, 0.9, 0] },
  { name: 'Shin.R', parent: 'Thigh.R', pos: [-0.1, 0.5, 0] },
  { name: 'Foot.R', parent: 'Shin.R', pos: [-0.1, 0.1, 0] },
];
const J = Object.fromEntries(JOINTS.map((joint, index) => [joint.name, index]));
const JOINT_INDEX = (name) => {
  const index = J[name];
  if (index === undefined) throw new Error(`unknown joint "${name}"`);
  return index;
};
// glTF node index for a joint: armature node is 0, joint i is node i + 1.
const NODE_OF = (jointName) => JOINT_INDEX(jointName) + 1;
const ARMATURE_NODE = 0;
const MESH_NODE = JOINTS.length + 1;
const NODE_NAMES = ['VillagerRig', ...JOINTS.map((joint) => joint.name), 'VillagerBody'];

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
// Flat-shaded: every polygon owns its vertices and one face normal. Primitives
// are grouped by material; every polygon carries a single joint (hard weights).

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
// solid (not necessarily in the polygon's plane); winding is derived from it so
// every face points away from the interior.
function addFace(mat, joint, rawPts, inside) {
  const primIndex = MATERIALS.findIndex((material) => material.name === mat);
  if (primIndex < 0) throw new Error(`unknown material "${mat}"`);
  const jointIndex = JOINT_INDEX(joint);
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
  if (length < 1e-9) throw new Error(`degenerate face (zero area) on ${mat}/${joint}`);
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

  const prim = prims[primIndex];
  const base = prim.pos.length / 3;
  const nx32 = f32(normal[0]);
  const ny32 = f32(normal[1]);
  const nz32 = f32(normal[2]);
  for (const p of pts) {
    prim.pos.push(f32(p[0]), f32(p[1]), f32(p[2]));
    prim.nrm.push(nx32, ny32, nz32);
    prim.joints.push(jointIndex, 0, 0, 0);
    prim.weights.push(1, 0, 0, 0);
  }
  for (let i = 1; i < n - 1; i++) prim.idx.push(base, base + i, base + i + 1);
}

// Like addFace, but the face normal is forced to point along `outward` (used
// for thin panels such as the apron, where one shared "inside" point would
// mis-orient the inner surface).
function addFaceFacing(mat, joint, rawPts, outward) {
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const p of rawPts) {
    cx += p[0];
    cy += p[1];
    cz += p[2];
  }
  const n = rawPts.length;
  addFace(mat, joint, rawPts, [cx / n - outward[0], cy / n - outward[1], cz / n - outward[2]]);
}

// Tapered, optionally elliptical multi-ring prism around the Y axis. Front is
// +Z. `mats`/`joints` may give one entry per band (rings.length - 1).
function addLoftY({ mat, mats, joint, joints, rings, sides = 10, phase = 0, capBottom = true, capTop = true }) {
  if (rings.length < 2) throw new Error('addLoftY needs at least two rings');
  const bandMats = mats ?? rings.slice(0, -1).map(() => mat);
  const bandJoints = joints ?? rings.slice(0, -1).map(() => joint);
  if (bandMats.length !== rings.length - 1) throw new Error('addLoftY: one material per band is required');
  if (bandJoints.length !== rings.length - 1) throw new Error('addLoftY: one joint per band is required');
  const loops = rings.map((ring) => {
    const cx = ring.cx ?? 0;
    const cz = ring.cz ?? 0;
    return Array.from({ length: sides }, (_, i) => {
      const a = phase + (i / sides) * Math.PI * 2;
      return [cx + Math.cos(a) * ring.rx, ring.y, cz + Math.sin(a) * ring.rz];
    });
  });
  for (let b = 0; b < rings.length - 1; b++) {
    const a = rings[b];
    const c = rings[b + 1];
    const inside = [((a.cx ?? 0) + (c.cx ?? 0)) / 2, (a.y + c.y) / 2, ((a.cz ?? 0) + (c.cz ?? 0)) / 2];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      addFace(bandMats[b], bandJoints[b], [loops[b][i], loops[b][j], loops[b + 1][j], loops[b + 1][i]], inside);
    }
  }
  if (capBottom) {
    const a = rings[0];
    const c = rings[1];
    addFace(bandMats[0], bandJoints[0], loops[0], [((a.cx ?? 0) + (c.cx ?? 0)) / 2, (a.y + c.y) / 2, ((a.cz ?? 0) + (c.cz ?? 0)) / 2]);
  }
  if (capTop) {
    const last = rings.length - 1;
    const a = rings[last - 1];
    const c = rings[last];
    addFace(bandMats[last - 1], bandJoints[last - 1], loops[last], [((a.cx ?? 0) + (c.cx ?? 0)) / 2, (a.y + c.y) / 2, ((a.cz ?? 0) + (c.cz ?? 0)) / 2]);
  }
}

// Surface of revolution around the Y axis. `profile` is a closed outline of
// { r, y } points from pole to pole (r = 0 makes a pole); `mats`/`joints` give
// one entry per band.
function addRevolve({ mat, mats, joint, joints, profile, sides = 12, phase = 0, center = [0, 0] }) {
  const bandMats = mats ?? profile.slice(0, -1).map(() => mat);
  const bandJoints = joints ?? profile.slice(0, -1).map(() => joint);
  if (bandMats.length !== profile.length - 1) throw new Error('addRevolve: one material per band is required');
  if (bandJoints.length !== profile.length - 1) throw new Error('addRevolve: one joint per band is required');
  const rings = profile.map((p) => {
    if (p.r > 1e-9) {
      return {
        ring: Array.from({ length: sides }, (_, i) => {
          const a = phase + (i / sides) * Math.PI * 2;
          return [center[0] + Math.cos(a) * p.r, p.y, center[1] + Math.sin(a) * p.r];
        }),
      };
    }
    return { pole: [center[0], p.y, center[1]] };
  });
  for (let b = 0; b < profile.length - 1; b++) {
    const A = rings[b];
    const B = rings[b + 1];
    const inside = [center[0], (profile[b].y + profile[b + 1].y) / 2, center[1]];
    if (A.ring && B.ring) {
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        addFace(bandMats[b], bandJoints[b], [A.ring[i], A.ring[j], B.ring[j], B.ring[i]], inside);
      }
    } else if (A.ring && B.pole) {
      for (let i = 0; i < sides; i++) addFace(bandMats[b], bandJoints[b], [A.ring[i], A.ring[(i + 1) % sides], B.pole], inside);
    } else if (A.pole && B.ring) {
      for (let i = 0; i < sides; i++) addFace(bandMats[b], bandJoints[b], [A.pole, B.ring[(i + 1) % sides], B.ring[i]], inside);
    }
  }
}

// Tapered tube between two arbitrary points.
function addTube({ mat, joint, a, b, rA, rB = rA, sides = 8, phase = 0, capStart = true, capEnd = true }) {
  const axis = unit(sub(b, a));
  const helper = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = unit(cross(axis, helper));
  const v = cross(axis, u);
  const ring = (origin, radius) =>
    Array.from({ length: sides }, (_, i) => {
      const ang = phase + (i / sides) * Math.PI * 2;
      const ca = Math.cos(ang) * radius;
      const sa = Math.sin(ang) * radius;
      return [origin[0] + u[0] * ca + v[0] * sa, origin[1] + u[1] * ca + v[1] * sa, origin[2] + u[2] * ca + v[2] * sa];
    });
  const ringA = ring(a, rA);
  const ringB = ring(b, rB);
  const inside = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    addFace(mat, joint, [ringA[i], ringA[j], ringB[j], ringB[i]], inside);
  }
  if (capStart) addFace(mat, joint, ringA, inside);
  if (capEnd) addFace(mat, joint, ringB, inside);
}

// Low-poly UV ellipsoid (y = up, a = 0 at +X, +Z at a = 90 deg).
function addSphere({ mat, joint, center, radii, segments = 8, bands = 5, phase = 0 }) {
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

// Oriented box. Rotation is Rz(roll) * Ry(yaw) * Rx(pitch), then translation.
function addBox({ mat, joint, center, size, roll = 0, pitch = 0, yaw = 0 }) {
  const [cx, cy, cz] = center;
  const [hx, hy, hz] = size.map((s) => s / 2);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cyw = Math.cos(yaw);
  const syw = Math.sin(yaw);
  const place = ([x, y, z]) => {
    // Rx
    const y1 = y * cp - z * sp;
    const z1 = y * sp + z * cp;
    // Ry
    const x2 = x * cyw + z1 * syw;
    const z2 = -x * syw + z1 * cyw;
    // Rz
    const x3 = x2 * cr - y1 * sr;
    const y3 = x2 * sr + y1 * cr;
    return [cx + x3, cy + y3, cz + z2];
  };
  // corner index = (x+ ? 4 : 0) | (y+ ? 2 : 0) | (z+ ? 1 : 0)
  const corners = [];
  for (let i = 0; i < 8; i++) corners.push(place([i & 4 ? hx : -hx, i & 2 ? hy : -hy, i & 1 ? hz : -hz]));
  const faces = [
    [4, 5, 7, 6], // +X
    [0, 2, 3, 1], // -X
    [2, 3, 7, 6], // +Y
    [0, 1, 5, 4], // -Y
    [1, 3, 7, 5], // +Z
    [0, 4, 6, 2], // -Z
  ];
  for (const face of faces) addFace(mat, joint, face.map((i) => corners[i]), center);
}

// Thin curved panel that hugs an ellipse in the XZ plane: rows go bottom ->
// top ({ y, rx, rz }), angles are measured from +Z toward +X (radians).
function addApronPanel({ mat, joint, rows, angles, thickness = 0.016 }) {
  const cols = angles.length;
  const outer = [];
  const inner = [];
  const normals = [];
  const tangents = [];
  for (const row of rows) {
    const o = [];
    const inn = [];
    const nrm = [];
    const tan = [];
    for (const a of angles) {
      const px = Math.sin(a);
      const pz = Math.cos(a);
      const p = [row.rx * px, row.y, row.rz * pz];
      const n = unit([px / row.rx, 0, pz / row.rz]);
      o.push(p);
      inn.push([p[0] - n[0] * thickness, p[1], p[2] - n[2] * thickness]);
      nrm.push(n);
      tan.push([pz, 0, -px]);
    }
    outer.push(o);
    inner.push(inn);
    normals.push(nrm);
    tangents.push(tan);
  }
  const rowCount = rows.length;
  for (let i = 0; i < rowCount - 1; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const hint = unit([
        normals[i][j][0] + normals[i + 1][j][0] + normals[i][j + 1][0] + normals[i + 1][j + 1][0],
        0,
        normals[i][j][2] + normals[i + 1][j][2] + normals[i][j + 1][2] + normals[i + 1][j + 1][2],
      ]);
      addFaceFacing(mat, joint, [outer[i][j], outer[i][j + 1], outer[i + 1][j + 1], outer[i + 1][j]], hint);
      addFaceFacing(mat, joint, [inner[i][j], inner[i + 1][j], inner[i + 1][j + 1], inner[i][j + 1]], [-hint[0], 0, -hint[2]]);
    }
  }
  // bottom and top edges
  for (let j = 0; j < cols - 1; j++) {
    addFaceFacing(mat, joint, [outer[rowCount - 1][j], inner[rowCount - 1][j], inner[rowCount - 1][j + 1], outer[rowCount - 1][j + 1]], [0, -1, 0]);
    addFaceFacing(mat, joint, [outer[0][j], outer[0][j + 1], inner[0][j + 1], inner[0][j]], [0, 1, 0]);
  }
  // left and right side edges
  for (let i = 0; i < rowCount - 1; i++) {
    const left = tangents[i][0];
    addFaceFacing(mat, joint, [outer[i][0], inner[i][0], inner[i + 1][0], outer[i + 1][0]], [-left[0], 0, -left[2]]);
    const right = tangents[i][cols - 1];
    addFaceFacing(mat, joint, [outer[i][cols - 1], outer[i + 1][cols - 1], inner[i + 1][cols - 1], inner[i][cols - 1]], [right[0], 0, right[2]]);
  }
}

// -------------------------------------------------------------- build body ----
// All coordinates are glTF space: metres, +Y up, the character faces +Z, arms
// hang in a relaxed A-pose, boot soles sit exactly on y = 0.

const SIDES = [1, -1]; // +X is the character's left, -X the right
const sideName = (s) => (s > 0 ? 'L' : 'R');
const FRONT_PHASE = { 6: 0, 8: Math.PI / 8, 10: 0, 12: Math.PI / 12 };

// ---- legs, boots (trousers + cuffed leather boots with toe, heel and sole) ----
for (const s of SIDES) {
  const side = sideName(s);
  const x = 0.1 * s;
  const thigh = `Thigh.${side}`;
  const shin = `Shin.${side}`;
  const foot = `Foot.${side}`;

  // Thigh (trousers) and knee cap.
  addTube({ mat: 'VillagerTrousers', joint: thigh, a: [x, 0.9, 0.005], b: [x, 0.5, 0.005], rA: 0.094, rB: 0.076, sides: 8, phase: Math.PI / 8 });
  addSphere({ mat: 'VillagerTrousers', joint: shin, center: [x, 0.5, 0.005], radii: [0.08, 0.082, 0.084], segments: 8, bands: 4, phase: Math.PI / 8 });

  // Shin (trousers tucked into the boot cuff).
  addTube({ mat: 'VillagerTrousers', joint: shin, a: [x, 0.5, 0.005], b: [x, 0.19, 0], rA: 0.076, rB: 0.066, sides: 8, phase: Math.PI / 8 });

  // Boot cuff (lighter tan leather) and shaft.
  addLoftY({
    mat: 'VillagerBootCuff',
    joint: foot,
    rings: [
      { y: 0.215, rx: 0.084, rz: 0.089, cx: x, cz: 0.002 },
      { y: 0.252, rx: 0.09, rz: 0.096, cx: x, cz: 0 },
    ],
    sides: 8,
    phase: FRONT_PHASE[8],
  });
  addLoftY({
    mat: 'VillagerBoots',
    joint: foot,
    rings: [
      { y: 0.07, rx: 0.08, rz: 0.09, cx: x, cz: 0.008 },
      { y: 0.13, rx: 0.078, rz: 0.086, cx: x, cz: 0.005 },
      { y: 0.22, rx: 0.08, rz: 0.086, cx: x, cz: 0 },
    ],
    sides: 8,
    phase: FRONT_PHASE[8],
  });

  // Rounded toe box and heel quarter.
  addSphere({ mat: 'VillagerBoots', joint: foot, center: [x, 0.075, 0.092], radii: [0.07, 0.06, 0.108], segments: 8, bands: 5, phase: Math.PI / 8 });
  addSphere({ mat: 'VillagerBoots', joint: foot, center: [x, 0.078, -0.038], radii: [0.068, 0.06, 0.062], segments: 6, bands: 4 });

  // Sole slab: its underside is exactly y = 0.
  addBox({ mat: 'VillagerBoots', joint: foot, center: [x, 0.018, 0.05], size: [0.152, 0.036, 0.29] });
}

// ---- pelvis (trousers, hidden under the tunic hem) ----
addLoftY({
  mat: 'VillagerTrousers',
  joint: 'Hips',
  rings: [
    { y: 0.82, rx: 0.158, rz: 0.11 },
    { y: 0.92, rx: 0.17, rz: 0.118 },
    { y: 0.99, rx: 0.165, rz: 0.115 },
  ],
  sides: 10,
  phase: FRONT_PHASE[10],
});

// ---- tunic: cream hem trim, moss-green body, sloped shoulders ----
addLoftY({
  mats: ['VillagerCream', 'VillagerTunic', 'VillagerTunic', 'VillagerTunic', 'VillagerTunic', 'VillagerTunic', 'VillagerTunic', 'VillagerTunic'],
  joints: ['Hips', 'Hips', 'Hips', 'Spine', 'Spine', 'Chest', 'Chest', 'Chest'],
  rings: [
    { y: 0.83, rx: 0.205, rz: 0.143 },
    { y: 0.875, rx: 0.203, rz: 0.141 },
    { y: 0.92, rx: 0.198, rz: 0.136 },
    { y: 1.02, rx: 0.16, rz: 0.114 },
    { y: 1.12, rx: 0.16, rz: 0.112 },
    { y: 1.22, rx: 0.176, rz: 0.12 },
    { y: 1.32, rx: 0.19, rz: 0.124 },
    { y: 1.4, rx: 0.18, rz: 0.118 },
    { y: 1.45, rx: 0.108, rz: 0.088 },
  ],
  sides: 10,
  phase: FRONT_PHASE[10],
});

// ---- leather belt (visible at the sides and back; the apron covers the front) ----
addLoftY({
  mat: 'VillagerLeather',
  joint: 'Spine',
  rings: [
    { y: 1.005, rx: 0.168, rz: 0.124 },
    { y: 1.07, rx: 0.17, rz: 0.126 },
  ],
  sides: 10,
  phase: FRONT_PHASE[10],
});

// ---- apron: curved bib (Spine) + flared skirt (Hips), 16 mm thick ----
const APRON_ANGLES = (halfDeg, cols) => Array.from({ length: cols }, (_, i) => (-halfDeg + (i / (cols - 1)) * halfDeg * 2) * DEG);
addApronPanel({
  mat: 'VillagerApron',
  joint: 'Spine',
  rows: [
    { y: 1.03, rx: 0.174, rz: 0.131 },
    { y: 1.16, rx: 0.176, rz: 0.126 },
    { y: 1.29, rx: 0.2, rz: 0.137 },
  ],
  angles: APRON_ANGLES(32, 5),
  thickness: 0.016,
});
addApronPanel({
  mat: 'VillagerApron',
  joint: 'Hips',
  rows: [
    { y: 0.7, rx: 0.238, rz: 0.215 },
    { y: 0.878, rx: 0.207, rz: 0.162 },
    { y: 1.032, rx: 0.176, rz: 0.133 },
  ],
  angles: APRON_ANGLES(58, 7),
  thickness: 0.016,
});

// Pocket on the apron front (character's left side), with a terracotta trim.
addApronPanel({
  mat: 'VillagerCream',
  joint: 'Hips',
  rows: [
    { y: 0.78, rx: 0.234, rz: 0.204 },
    { y: 0.85, rx: 0.225, rz: 0.186 },
    { y: 0.905, rx: 0.215, rz: 0.173 },
  ],
  angles: APRON_ANGLES(40, 3).map((a) => a + 8 * DEG),
  thickness: 0.014,
});
addApronPanel({
  mat: 'VillagerTerracotta',
  joint: 'Hips',
  rows: [
    { y: 0.905, rx: 0.218, rz: 0.176 },
    { y: 0.94, rx: 0.212, rz: 0.17 },
  ],
  angles: APRON_ANGLES(40, 3).map((a) => a + 8 * DEG),
  thickness: 0.019,
});

// A little cream daisy with a brass centre and two leaves tucked into the pocket.
{
  const cx = 0.095;
  const cy = 0.86;
  const cz = 0.184;
  const petalOffsets = [
    [0, 0.026],
    [-0.025, 0.008],
    [-0.015, -0.021],
    [0.015, -0.021],
    [0.025, 0.008],
  ];
  for (const [dx, dy] of petalOffsets) {
    addSphere({ mat: 'VillagerCream', joint: 'Hips', center: [cx + dx, cy + dy, cz], radii: [0.018, 0.021, 0.006], segments: 5, bands: 2 });
  }
  addSphere({ mat: 'VillagerBrass', joint: 'Hips', center: [cx, cy, cz + 0.004], radii: [0.011, 0.011, 0.009], segments: 6, bands: 3 });
  addSphere({ mat: 'VillagerSprout', joint: 'Hips', center: [cx - 0.03, cy - 0.02, cz - 0.002], radii: [0.013, 0.028, 0.006], segments: 5, bands: 2 });
  addSphere({ mat: 'VillagerSprout', joint: 'Hips', center: [cx + 0.03, cy - 0.022, cz - 0.003], radii: [0.013, 0.028, 0.006], segments: 5, bands: 2 });
}

// Leather belt pouch on the character's right hip, with a tan flap and brass stud.
addBox({ mat: 'VillagerLeather', joint: 'Hips', center: [-0.205, 0.925, 0.03], size: [0.075, 0.12, 0.115] });
addBox({ mat: 'VillagerBootCuff', joint: 'Hips', center: [-0.208, 0.97, 0.032], size: [0.084, 0.05, 0.122] });
addSphere({ mat: 'VillagerBrass', joint: 'Hips', center: [-0.247, 0.962, 0.05], radii: [0.009, 0.012, 0.012], segments: 6, bands: 3 });

// Apron straps from the bib corners up over the shoulders (two short leather
// segments per side, following the chest), with a brass button at each corner.
for (const s of SIDES) {
  addTube({ mat: 'VillagerLeather', joint: 'Chest', a: [0.094 * s, 1.288, 0.126], b: [0.094 * s, 1.36, 0.108], rA: 0.013, rB: 0.013, sides: 4 });
  addTube({ mat: 'VillagerLeather', joint: 'Chest', a: [0.094 * s, 1.36, 0.108], b: [0.094 * s, 1.43, 0.03], rA: 0.013, rB: 0.013, sides: 4 });
  addSphere({ mat: 'VillagerBrass', joint: 'Spine', center: [0.094 * s, 1.305, 0.133], radii: [0.011, 0.011, 0.008], segments: 6, bands: 3 });
}

// ---- neck and shirt collar ----
addLoftY({
  mat: 'VillagerSkin',
  joint: 'Chest',
  rings: [
    { y: 1.45, rx: 0.056, rz: 0.056 },
    { y: 1.52, rx: 0.052, rz: 0.052 },
  ],
  sides: 8,
  phase: FRONT_PHASE[8],
});
addLoftY({
  mat: 'VillagerCream',
  joint: 'Chest',
  rings: [
    { y: 1.445, rx: 0.1, rz: 0.09 },
    { y: 1.487, rx: 0.078, rz: 0.072 },
  ],
  sides: 8,
  phase: FRONT_PHASE[8],
});

// ---- arms: tunic shoulder sphere, rolled cream sleeve, skin forearm, mitten hand ----
for (const s of SIDES) {
  const side = sideName(s);
  const upper = `UpperArm.${side}`;
  const fore = `Forearm.${side}`;

  addSphere({ mat: 'VillagerTunic', joint: upper, center: [0.222 * s, 1.395, 0], radii: [0.086, 0.092, 0.086], segments: 8, bands: 5, phase: Math.PI / 8 });
  // Upper sleeve.
  addTube({ mat: 'VillagerCream', joint: upper, a: [0.232 * s, 1.39, 0], b: [0.288 * s, 1.175, 0.012], rA: 0.076, rB: 0.064, sides: 8, phase: Math.PI / 8 });
  // Rolled cuff at the elbow.
  addTube({ mat: 'VillagerCream', joint: upper, a: [0.286 * s, 1.19, 0.011], b: [0.298 * s, 1.138, 0.016], rA: 0.073, rB: 0.07, sides: 8, phase: Math.PI / 8 });
  // Elbow fill + bare forearm.
  addSphere({ mat: 'VillagerSkin', joint: fore, center: [0.293 * s, 1.148, 0.014], radii: [0.056, 0.06, 0.056], segments: 6, bands: 4 });
  addTube({ mat: 'VillagerSkin', joint: fore, a: [0.293 * s, 1.148, 0.014], b: [0.336 * s, 0.905, 0.038], rA: 0.055, rB: 0.044, sides: 8, phase: Math.PI / 8 });
  // Mitten hand + thumb (both skinned to the forearm; the rig has no wrist joint).
  addSphere({ mat: 'VillagerSkin', joint: fore, center: [0.345 * s, 0.842, 0.048], radii: [0.045, 0.064, 0.051], segments: 8, bands: 5, phase: Math.PI / 8 });
  addSphere({ mat: 'VillagerSkin', joint: fore, center: [0.312 * s, 0.862, 0.074], radii: [0.02, 0.034, 0.022], segments: 6, bands: 4 });
}

// ---- head, ears, hair, face ----
addSphere({ mat: 'VillagerSkin', joint: 'Head', center: [0, 1.535, 0], radii: [0.143, 0.152, 0.14], segments: 12, bands: 7, phase: Math.PI / 12 });
for (const s of SIDES) {
  addSphere({ mat: 'VillagerSkin', joint: 'Head', center: [0.143 * s, 1.53, 0], radii: [0.024, 0.036, 0.028], segments: 6, bands: 4 });
}

// Chestnut hair: back cap, low bun, two side locks and three fringe tufts.
addSphere({ mat: 'VillagerHair', joint: 'Head', center: [0, 1.578, -0.022], radii: [0.153, 0.143, 0.15], segments: 10, bands: 6, phase: 0 });
addSphere({ mat: 'VillagerHair', joint: 'Head', center: [0, 1.47, -0.158], radii: [0.062, 0.07, 0.06], segments: 8, bands: 5 });
for (const s of SIDES) {
  addSphere({ mat: 'VillagerHair', joint: 'Head', center: [0.132 * s, 1.548, 0.045], radii: [0.032, 0.08, 0.048], segments: 6, bands: 4 });
}
for (const dx of [-0.082, 0, 0.082]) {
  addSphere({ mat: 'VillagerHair', joint: 'Head', center: [dx, 1.61, 0.115], radii: [0.042, 0.024, 0.03], segments: 6, bands: 3 });
}

// Ears are partly covered by the side locks; cheek blush, button nose and smile.
for (const s of SIDES) {
  addSphere({ mat: 'VillagerBlush', joint: 'Head', center: [0.097 * s, 1.503, 0.091], radii: [0.032, 0.021, 0.028], segments: 8, bands: 4 });
  addSphere({ mat: 'VillagerEye', joint: 'Head', center: [0.05 * s, 1.548, 0.126], radii: [0.021, 0.031, 0.019], segments: 8, bands: 5, phase: Math.PI / 8 });
  addSphere({ mat: 'VillagerEyeShine', joint: 'Head', center: [0.043 * s, 1.56, 0.14], radii: [0.0075, 0.0085, 0.006], segments: 6, bands: 3 });
  // Eyebrows: outer ends slightly raised for a friendly look.
  addBox({ mat: 'VillagerHair', joint: 'Head', center: [0.051 * s, 1.592, 0.124], size: [0.048, 0.011, 0.014], roll: s * 8 * DEG });
}
addSphere({ mat: 'VillagerSkin', joint: 'Head', center: [0, 1.518, 0.139], radii: [0.017, 0.022, 0.024], segments: 8, bands: 4, phase: Math.PI / 8 });
addSphere({ mat: 'VillagerMouth', joint: 'Head', center: [0, 1.47, 0.132], radii: [0.027, 0.011, 0.011], segments: 8, bands: 3 });

// ---- straw hat: wide drooping brim, tapered crown, terracotta ribbon + bow ----
addRevolve({
  joint: 'Head',
  sides: 12,
  phase: Math.PI / 12,
  profile: [
    { r: 0, y: 1.762 },
    { r: 0.06, y: 1.752 },
    { r: 0.126, y: 1.708 },
    { r: 0.156, y: 1.656 },
    { r: 0.282, y: 1.616 },
    { r: 0.282, y: 1.596 },
    { r: 0.166, y: 1.62 },
    { r: 0, y: 1.64 },
  ],
  mats: ['VillagerStraw', 'VillagerStraw', 'VillagerStraw', 'VillagerStraw', 'VillagerStrawShade', 'VillagerStrawShade', 'VillagerStrawShade'],
});
addLoftY({
  mat: 'VillagerTerracotta',
  joint: 'Head',
  rings: [
    { y: 1.66, rx: 0.158, rz: 0.158 },
    { y: 1.698, rx: 0.134, rz: 0.134 },
  ],
  sides: 12,
  phase: FRONT_PHASE[12],
});
// Ribbon bow at the back-left of the crown.
addSphere({ mat: 'VillagerTerracotta', joint: 'Head', center: [0.112, 1.673, -0.112], radii: [0.03, 0.024, 0.022], segments: 6, bands: 3 });
addSphere({ mat: 'VillagerTerracotta', joint: 'Head', center: [0.128, 1.635, -0.11], radii: [0.018, 0.038, 0.012], segments: 6, bands: 3 });
addSphere({ mat: 'VillagerTerracotta', joint: 'Head', center: [0.098, 1.628, -0.128], radii: [0.016, 0.032, 0.012], segments: 6, bands: 3 });

// --------------------------------------------------------------- clips -------
// Each clip lists, per key time, rotation Euler degrees (X pitch, Y yaw, Z roll,
// composed Z * Y * X into a unit quaternion), optional translation offsets
// (metres from the joint's rest local translation) and optional absolute scale.
// Every channel shares the clip's key times. First and last keys are identical
// for loops; Jump and Use start and end on the rest pose (all zero, scale 1).

const CLIPS = [
  {
    name: 'Idle',
    duration: 2.0,
    loop: true,
    times: [0, 0.5, 1.0, 1.5, 2.0],
    tracks: {
      Hips: {
        translation: [[0, 0, 0], [0.012, 0, 0], [0, 0, 0.004], [-0.012, 0, 0], [0, 0, 0]],
        rotation: [[0, 0, 0], [0.4, 1.8, -1.0], [0.6, 0, 0], [0.4, -1.8, 1.0], [0, 0, 0]],
      },
      Spine: { rotation: [[0, 0, 0], [-0.4, -1.0, 1.2], [-1.2, 0, 0], [-0.4, 1.0, -1.2], [0, 0, 0]] },
      Chest: {
        rotation: [[0, 0, 0], [-0.6, -0.8, 0.8], [-1.6, 0, 0], [-0.6, 0.8, -0.8], [0, 0, 0]],
        scale: [[1, 1, 1], [1.004, 1.012, 1.004], [1.006, 1.018, 1.006], [1.004, 1.012, 1.004], [1, 1, 1]],
      },
      Head: { rotation: [[0, 0, 0], [1.0, 3.0, 1.8], [-1.2, 0, 0], [1.0, -3.0, -1.8], [0, 0, 0]] },
      'UpperArm.L': { rotation: [[0, 0, 0], [1.2, 0, 1.0], [2.0, 0, 1.8], [1.2, 0, 1.0], [0, 0, 0]] },
      'Forearm.L': { rotation: [[0, 0, 0], [-3, 0, 0], [-5, 0, 0], [-3, 0, 0], [0, 0, 0]] },
      'UpperArm.R': { rotation: [[0, 0, 0], [1.2, 0, -1.0], [2.0, 0, -1.8], [1.2, 0, -1.0], [0, 0, 0]] },
      'Forearm.R': { rotation: [[0, 0, 0], [-3, 0, 0], [-5, 0, 0], [-3, 0, 0], [0, 0, 0]] },
    },
  },
  {
    name: 'Walk',
    duration: 1.0,
    loop: true,
    times: [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1.0],
    tracks: {
      Hips: {
        // bob: lowest at heel strike, highest at push-off; 9-14 mm side shift; no Y translation
        translation: [
          [0, -0.03, 0], [0.01, 0.004, 0], [0.014, 0.008, 0], [0.008, 0.024, 0], [0, -0.03, 0],
          [-0.01, 0.004, 0], [-0.014, 0.008, 0], [-0.008, 0.024, 0], [0, -0.03, 0],
        ],
        rotation: [
          [2, -5, 0], [2, -3.5, 1.0], [2, 0, 1.5], [2, 3.5, 0.8], [2, 5, 0],
          [2, 3.5, -1.0], [2, 0, -1.5], [2, -3.5, -0.8], [2, -5, 0],
        ],
      },
      Spine: {
        rotation: [
          [2, 2, 0], [2, 1.4, -0.7], [2, 0, -1.0], [2, -1.4, -0.6], [2, -2, 0],
          [2, -1.4, 0.7], [2, 0, 1.0], [2, 1.4, 0.6], [2, 2, 0],
        ],
      },
      Chest: {
        rotation: [
          [1.5, 4, 0], [1.5, 2.8, 0.4], [1.5, 0, 0.6], [1.5, -2.8, 0.4], [1.5, -4, 0],
          [1.5, -2.8, -0.4], [1.5, 0, -0.6], [1.5, 2.8, -0.4], [1.5, 4, 0],
        ],
      },
      Head: {
        rotation: [
          [-2.5, -1, 0], [-2.5, -0.7, -0.7], [-2.5, 0, -1.1], [-2.5, 0.7, -0.6], [-2.5, 1, 0],
          [-2.5, 0.7, 0.7], [-2.5, 0, 1.1], [-2.5, -0.7, 0.6], [-2.5, -1, 0],
        ],
      },
      'UpperArm.L': { rotation: [[18, 0, 4], [12, 0, 4], [2, 0, 4], [-8, 0, 4], [-18, 0, 4], [-12, 0, 4], [-2, 0, 4], [8, 0, 4], [18, 0, 4]] },
      'Forearm.L': { rotation: [[-14, 0, 0], [-13, 0, 0], [-11, 0, 0], [-15, 0, 0], [-24, 0, 0], [-21, 0, 0], [-15, 0, 0], [-13, 0, 0], [-14, 0, 0]] },
      'UpperArm.R': { rotation: [[-18, 0, -4], [-12, 0, -4], [-2, 0, -4], [8, 0, -4], [18, 0, -4], [12, 0, -4], [2, 0, -4], [-8, 0, -4], [-18, 0, -4]] },
      'Forearm.R': { rotation: [[-24, 0, 0], [-21, 0, 0], [-15, 0, 0], [-13, 0, 0], [-14, 0, 0], [-13, 0, 0], [-11, 0, 0], [-15, 0, 0], [-24, 0, 0]] },
      'Thigh.L': { rotation: [[-22, 0, 0], [-12, 0, 0], [0, 0, 0], [11, 0, 0], [19, 0, 0], [5, 0, 0], [-9, 0, 0], [-27, 0, 0], [-22, 0, 0]] },
      'Shin.L': { rotation: [[6, 0, 0], [14, 0, 0], [2, 0, 0], [5, 0, 0], [18, 0, 0], [46, 0, 0], [52, 0, 0], [22, 0, 0], [6, 0, 0]] },
      'Foot.L': { rotation: [[10, 0, 0], [2, 0, 0], [0, 0, 0], [0, 0, 0], [-8, 0, 0], [-12, 0, 0], [-20, 0, 0], [-16, 0, 0], [10, 0, 0]] },
      'Thigh.R': { rotation: [[19, 0, 0], [5, 0, 0], [-9, 0, 0], [-27, 0, 0], [-22, 0, 0], [-12, 0, 0], [0, 0, 0], [11, 0, 0], [19, 0, 0]] },
      'Shin.R': { rotation: [[18, 0, 0], [46, 0, 0], [52, 0, 0], [22, 0, 0], [6, 0, 0], [14, 0, 0], [2, 0, 0], [5, 0, 0], [18, 0, 0]] },
      'Foot.R': { rotation: [[-8, 0, 0], [-12, 0, 0], [-20, 0, 0], [-16, 0, 0], [10, 0, 0], [2, 0, 0], [0, 0, 0], [0, 0, 0], [-8, 0, 0]] },
    },
  },
  {
    name: 'Run',
    duration: 0.7,
    loop: true,
    times: [0, 0.0875, 0.175, 0.2625, 0.35, 0.4375, 0.525, 0.6125, 0.7],
    tracks: {
      Hips: {
        // compression at contact, extension at push-off, flight bob; lateral sway 1 cm
        translation: [
          [0, -0.06, 0], [0.008, -0.064, 0], [0.01, 0.014, 0], [0, 0.06, 0], [0, -0.06, 0],
          [-0.008, -0.064, 0], [-0.01, 0.014, 0], [0, 0.06, 0], [0, -0.06, 0],
        ],
        rotation: [
          [4, -7, 0], [4, -5, 1.2], [4, 0, 1.8], [4, 5, 0], [4, 7, 0],
          [4, 5, -1.2], [4, 0, -1.8], [4, -5, 0], [4, -7, 0],
        ],
      },
      Spine: {
        rotation: [
          [6, 2, 0], [6, 1.4, -0.8], [6, 0, -1.2], [6, -1.4, 0], [6, -2, 0],
          [6, -1.4, 0.8], [6, 0, 1.2], [6, 1.4, 0], [6, 2, 0],
        ],
      },
      Chest: {
        rotation: [
          [4, 7, 0], [4, 5, 0.5], [4, 0, 0.8], [4, -5, 0], [4, -7, 0],
          [4, -5, -0.5], [4, 0, -0.8], [4, 5, 0], [4, 7, 0],
        ],
      },
      Head: {
        rotation: [
          [-11, -2, 0], [-11, -1.4, -0.9], [-11, 0, -1.4], [-11, 1.4, 0], [-11, 2, 0],
          [-11, 1.4, 0.9], [-11, 0, 1.4], [-11, -1.4, 0], [-11, -2, 0],
        ],
      },
      'UpperArm.L': { rotation: [[38, 0, 6], [28, 0, 6], [8, 0, 6], [-18, 0, 6], [-42, 0, 6], [-28, 0, 6], [-8, 0, 6], [18, 0, 6], [38, 0, 6]] },
      'Forearm.L': { rotation: [[-68, 0, 0], [-72, 0, 0], [-80, 0, 0], [-88, 0, 0], [-88, 0, 0], [-84, 0, 0], [-76, 0, 0], [-68, 0, 0], [-68, 0, 0]] },
      'UpperArm.R': { rotation: [[-42, 0, -6], [-28, 0, -6], [-8, 0, -6], [18, 0, -6], [38, 0, -6], [28, 0, -6], [8, 0, -6], [-18, 0, -6], [-42, 0, -6]] },
      'Forearm.R': { rotation: [[-88, 0, 0], [-84, 0, 0], [-76, 0, 0], [-68, 0, 0], [-68, 0, 0], [-72, 0, 0], [-80, 0, 0], [-88, 0, 0], [-88, 0, 0]] },
      'Thigh.L': { rotation: [[-34, 0, 0], [-16, 0, 0], [12, 0, 0], [32, 0, 0], [6, 0, 0], [-38, 0, 0], [-48, 0, 0], [-41, 0, 0], [-34, 0, 0]] },
      'Shin.L': { rotation: [[20, 0, 0], [46, 0, 0], [16, 0, 0], [72, 0, 0], [100, 0, 0], [96, 0, 0], [52, 0, 0], [26, 0, 0], [20, 0, 0]] },
      'Foot.L': { rotation: [[10, 0, 0], [-30, 0, 0], [2, 0, 0], [0, 0, 0], [-30, 0, 0], [-28, 0, 0], [-12, 0, 0], [6, 0, 0], [10, 0, 0]] },
      'Thigh.R': { rotation: [[6, 0, 0], [-38, 0, 0], [-48, 0, 0], [-41, 0, 0], [-34, 0, 0], [-16, 0, 0], [12, 0, 0], [32, 0, 0], [6, 0, 0]] },
      'Shin.R': { rotation: [[100, 0, 0], [96, 0, 0], [52, 0, 0], [26, 0, 0], [20, 0, 0], [46, 0, 0], [16, 0, 0], [72, 0, 0], [100, 0, 0]] },
      'Foot.R': { rotation: [[-30, 0, 0], [-28, 0, 0], [-12, 0, 0], [6, 0, 0], [10, 0, 0], [-30, 0, 0], [2, 0, 0], [0, 0, 0], [-30, 0, 0]] },
    },
  },
  {
    name: 'Jump',
    duration: 0.5,
    loop: false,
    times: [0, 0.08, 0.15, 0.23, 0.31, 0.37, 0.42, 0.465, 0.5],
    tracks: {
      Root: {
        translation: [[0, 0, 0], [0, 0, 0], [0, 0.1, 0], [0, 0.44, 0], [0, 0.24, 0], [0, 0.02, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]],
        rotation: [[0, 0, 0], [5, 0, 0], [-4, 0, 0], [-2, 0, 0], [2, 0, 0], [4, 0, 0], [9, 0, 0], [4, 0, 0], [0, 0, 0]],
        scale: [[1, 1, 1], [1.05, 0.93, 1.05], [0.95, 1.09, 0.95], [0.97, 1.05, 0.97], [1, 1, 1], [1, 1, 1], [1.03, 0.96, 1.03], [1.01, 0.98, 1.01], [1, 1, 1]],
      },
      Hips: {
        translation: [[0, 0, 0], [0, -0.116, 0], [0, 0.02, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, -0.136, 0], [0, -0.023, 0], [0, 0, 0]],
        rotation: [[0, 0, 0], [2, 0, 0], [0, 0, 0], [-2, 0, 0], [0, 0, 0], [0, 0, 0], [3, 0, 0], [1, 0, 0], [0, 0, 0]],
      },
      Spine: { rotation: [[0, 0, 0], [10, 0, 0], [-4, 0, 0], [2, 0, 0], [4, 0, 0], [6, 0, 0], [14, 0, 0], [5, 0, 0], [0, 0, 0]] },
      Chest: { rotation: [[0, 0, 0], [8, 0, 0], [-3, 0, 0], [1, 0, 0], [2, 0, 0], [4, 0, 0], [10, 0, 0], [3, 0, 0], [0, 0, 0]] },
      Head: { rotation: [[0, 0, 0], [-10, 0, 0], [3, 0, 0], [-2, 0, 0], [-5, 0, 0], [-8, 0, 0], [-14, 0, 0], [-4, 0, 0], [0, 0, 0]] },
      'UpperArm.L': { rotation: [[0, 0, 0], [35, 0, 6], [-95, 0, 18], [-135, 0, 22], [-70, 0, 34], [-40, 0, 30], [-30, 0, 22], [-8, 0, 8], [0, 0, 0]] },
      'Forearm.L': { rotation: [[0, 0, 0], [-20, 0, 0], [-25, 0, 0], [-30, 0, 0], [-35, 0, 0], [-30, 0, 0], [-40, 0, 0], [-15, 0, 0], [0, 0, 0]] },
      'UpperArm.R': { rotation: [[0, 0, 0], [35, 0, -6], [-95, 0, -18], [-135, 0, -22], [-70, 0, -34], [-40, 0, -30], [-30, 0, -22], [-8, 0, -8], [0, 0, 0]] },
      'Forearm.R': { rotation: [[0, 0, 0], [-20, 0, 0], [-25, 0, 0], [-30, 0, 0], [-35, 0, 0], [-30, 0, 0], [-40, 0, 0], [-15, 0, 0], [0, 0, 0]] },
      'Thigh.L': { rotation: [[0, 0, 0], [-34, 0, 0], [-6, 0, 0], [-30, 0, 0], [-16, 0, 0], [-20, 0, 0], [-38, 0, 0], [-18, 0, 0], [0, 0, 0]] },
      'Shin.L': { rotation: [[0, 0, 0], [68, 0, 0], [12, 0, 0], [58, 0, 0], [26, 0, 0], [30, 0, 0], [76, 0, 0], [36, 0, 0], [0, 0, 0]] },
      'Foot.L': { rotation: [[0, 0, 0], [-34, 0, 0], [14, 0, 0], [-20, 0, 0], [-18, 0, 0], [-10, 0, 0], [-38, 0, 0], [-18, 0, 0], [0, 0, 0]] },
      'Thigh.R': { rotation: [[0, 0, 0], [-34, 0, 0], [-6, 0, 0], [-30, 0, 0], [-16, 0, 0], [-20, 0, 0], [-38, 0, 0], [-18, 0, 0], [0, 0, 0]] },
      'Shin.R': { rotation: [[0, 0, 0], [68, 0, 0], [12, 0, 0], [58, 0, 0], [26, 0, 0], [30, 0, 0], [76, 0, 0], [36, 0, 0], [0, 0, 0]] },
      'Foot.R': { rotation: [[0, 0, 0], [-34, 0, 0], [14, 0, 0], [-20, 0, 0], [-18, 0, 0], [-10, 0, 0], [-38, 0, 0], [-18, 0, 0], [0, 0, 0]] },
    },
  },
  {
    name: 'Use',
    duration: 0.6,
    loop: false,
    times: [0, 0.09, 0.18, 0.27, 0.36, 0.45, 0.52, 0.6],
    tracks: {
      Hips: { translation: [[0, 0, 0], [0, -0.003, 0], [0, -0.008, 0], [0, -0.017, 0], [0, -0.015, 0], [0, -0.009, 0], [0, -0.002, 0], [0, 0, 0]] },
      Spine: { rotation: [[0, 0, 0], [3, 0, 0], [9, 0, 0], [12, 0, 0], [12, 0, 0], [8, 0, 0], [3, 0, 0], [0, 0, 0]] },
      Chest: { rotation: [[0, 0, 0], [2, 0, 0], [7, 0, 0], [9, 0, 0], [9, 0, 0], [6, 0, 0], [2, 0, 0], [0, 0, 0]] },
      Head: { rotation: [[0, 0, 0], [1, 1, 1], [3, 2, 3], [8, 4, 5], [5, 4, 4], [2, 2, 0], [0, 0, 0], [0, 0, 0]] },
      // Right arm raises sideways (Z) and the forearm folds up (Z), then waves
      // between an open and a folded forearm; the left arm stays relaxed.
      'UpperArm.R': { rotation: [[0, 0, 0], [-6, 0, -25], [-10, 0, -72], [-12, 0, -68], [-12, 0, -78], [-12, 0, -66], [-6, 0, -30], [0, 0, 0]] },
      'Forearm.R': { rotation: [[0, 0, 0], [-2, 0, -35], [-10, 0, -95], [-6, 0, -78], [-8, 0, -114], [-6, 0, -82], [-4, 0, -40], [0, 0, 0]] },
      'UpperArm.L': { rotation: [[0, 0, 0], [2, 0, 4], [6, 0, 8], [6, 0, 9], [6, 0, 8], [6, 0, 8], [3, 0, 4], [0, 0, 0]] },
      'Forearm.L': { rotation: [[0, 0, 0], [-4, 0, 0], [-10, 0, 0], [-12, 0, 0], [-12, 0, 0], [-10, 0, 0], [-6, 0, 0], [0, 0, 0]] },
      'Thigh.L': { rotation: [[0, 0, 0], [-3, 0, 0], [-8, 0, 0], [-12, 0, 0], [-11, 0, 0], [-7, 0, 0], [-2, 0, 0], [0, 0, 0]] },
      'Shin.L': { rotation: [[0, 0, 0], [6, 0, 0], [16, 0, 0], [24, 0, 0], [22, 0, 0], [14, 0, 0], [4, 0, 0], [0, 0, 0]] },
      'Foot.L': { rotation: [[0, 0, 0], [-3, 0, 0], [-8, 0, 0], [-12, 0, 0], [-11, 0, 0], [-7, 0, 0], [-2, 0, 0], [0, 0, 0]] },
      'Thigh.R': { rotation: [[0, 0, 0], [-3, 0, 0], [-8, 0, 0], [-12, 0, 0], [-11, 0, 0], [-7, 0, 0], [-2, 0, 0], [0, 0, 0]] },
      'Shin.R': { rotation: [[0, 0, 0], [6, 0, 0], [16, 0, 0], [24, 0, 0], [22, 0, 0], [14, 0, 0], [4, 0, 0], [0, 0, 0]] },
      'Foot.R': { rotation: [[0, 0, 0], [-3, 0, 0], [-8, 0, 0], [-12, 0, 0], [-11, 0, 0], [-7, 0, 0], [-2, 0, 0], [0, 0, 0]] },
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

// --------------------------------------------------- rig rest transforms -----

const jointByIndex = JOINT_INDEX;
function restLocalTranslation(jointIndex) {
  const joint = JOINTS[jointIndex];
  const parent = joint.parent ? JOINTS[jointByIndex(joint.parent)] : null;
  const p = parent ? parent.pos : [0, 0, 0];
  return [joint.pos[0] - p[0], joint.pos[1] - p[1], joint.pos[2] - p[2]];
}

// ------------------------------------------------------ mesh -> accessors -----

const primitivesByMaterial = [];
let vertexCount = 0;
let triangleCount = 0;
const usedJoints = new Set();

for (let mat = 0; mat < MATERIALS.length; mat++) {
  const prim = prims[mat];
  const count = prim.pos.length / 3;
  if (!count) throw new Error(`material ${MATERIALS[mat].name} is not used by any face`);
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
    usedJoints.add(joints[i * 4]);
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

// Root is a pure motion joint (no vertices); every other joint must carry geometry.
{
  const missing = JOINTS.filter((joint, i) => joint.name !== 'Root' && !usedJoints.has(i)).map((j) => j.name);
  if (missing.length) throw new Error(`joints without any skinned vertex: ${missing.join(', ')}`);
  if (usedJoints.has(JOINT_INDEX('Root'))) throw new Error('Root must not carry skinned vertices');
}

// ------------------------------------------------------- inverse bind mats ----
// Rest pose = pure joint translations, so each inverse bind matrix is T(-pivot),
// column-major. Built from the same JOINT table the node hierarchy uses.

const ibmValues = [];
for (const joint of JOINTS) {
  ibmValues.push(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -joint.pos[0], -joint.pos[1], -joint.pos[2], 1);
}
const inverseBindAcc = addAccessor(Float32Array.from(ibmValues), { componentType: 5126, type: 'MAT4', count: JOINTS.length });

// -------------------------------------------------- animations -> accessors ---

const LANES_OF = { translation: 3, scale: 3, rotation: 4 };

function buildAnimation(clip) {
  const times = Float32Array.from(clip.times);
  for (let i = 1; i < times.length; i++) {
    if (!(times[i] > times[i - 1])) throw new Error(`${clip.name}: key times are not strictly increasing at ${i}`);
  }
  if (times[0] !== 0) throw new Error(`${clip.name}: first key time must be 0`);
  if (Math.abs(times[times.length - 1] - clip.duration) > 1e-6) throw new Error(`${clip.name}: last key time does not equal the duration`);
  const input = addAccessor(times, {
    componentType: 5126,
    type: 'SCALAR',
    count: times.length,
    min: [times[0]],
    max: [times[times.length - 1]],
  });

  const channels = [];
  const samplers = [];
  for (const [jointName, track] of Object.entries(clip.tracks)) {
    const jointIndex = JOINT_INDEX(jointName);
    const node = jointIndex + 1;
    for (const path of ['rotation', 'translation', 'scale']) {
      let keys = track[path];
      if (!keys) continue;
      if (keys.length !== clip.times.length) throw new Error(`${clip.name}/${jointName}: ${path} has ${keys.length} keys, expected ${clip.times.length}`);
      if (path === 'rotation') keys = keys.map(quatFromEuler);
      if (path === 'translation') {
        const rest = restLocalTranslation(jointIndex);
        keys = keys.map((offset) => [rest[0] + offset[0], rest[1] + offset[1], rest[2] + offset[2]]);
      }
      const lanes = LANES_OF[path];
      const values = new Float32Array(keys.length * lanes);
      keys.forEach((value, i) => {
        if (value.length !== lanes) throw new Error(`${clip.name}/${jointName}: ${path} key has ${value.length} lanes, expected ${lanes}`);
        for (let lane = 0; lane < lanes; lane++) {
          const n = value[lane];
          if (!Number.isFinite(n)) throw new Error(`${clip.name}/${jointName}: non-finite ${path} value`);
          values[i * lanes + lane] = n;
        }
      });
      const output = addAccessor(values, { componentType: 5126, type: lanes === 4 ? 'VEC4' : 'VEC3', count: keys.length });
      samplers.push({ input, output, interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node, path } });
    }
  }
  return { name: clip.name, channels, samplers };
}

const animations = CLIPS.map(buildAnimation);

// ---------------------------------------------------------------- assemble ---

const bin = Buffer.concat(BIN_CHUNKS, BIN_LENGTH);
const paddedBin = Buffer.concat([bin, Buffer.alloc(align4(bin.length) - bin.length)]);

const nodes = [{ name: 'VillagerRig', children: [1] }];
for (let i = 0; i < JOINTS.length; i++) {
  const joint = JOINTS[i];
  const node = { name: joint.name, translation: restLocalTranslation(i) };
  const children = JOINTS.map((child, childIndex) => (child.parent === joint.name ? childIndex + 1 : null)).filter((v) => v !== null);
  if (children.length) node.children = children;
  nodes.push(node);
}
nodes.push({ name: 'VillagerBody', mesh: 0, skin: 0 });

const gltf = {
  asset: { version: '2.0', generator: 'scripts/world-assets/villager/villager.mjs (procedural glTF 2.0)' },
  scene: 0,
  scenes: [{ name: 'VillagerScene', nodes: [ARMATURE_NODE, MESH_NODE] }],
  nodes,
  skins: [{ name: 'VillagerSkin', joints: JOINTS.map((_, i) => i + 1), skeleton: 1, inverseBindMatrices: inverseBindAcc }],
  meshes: [{ name: 'Villager', primitives: primitivesByMaterial }],
  materials: MATERIALS.map(({ name, hex, roughness, metallic = 0 }) => ({
    name,
    doubleSided: true,
    pbrMetallicRoughness: {
      baseColorFactor: [...hexToLinear(hex), 1],
      metallicFactor: metallic,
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
const LIMITS = {
  bytes: [30_000, 500_000],
  triangles: [900, 4_000],
  materials: [6, 18],
  joints: 15,
  height: [1.65, 1.82],
  width: [0.6, 1.0],
  depth: [0.45, 0.75],
  groundTolerance: 0.002,
  centreTolerance: 0.01,
};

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

// ---------------------------------------------- forward kinematics (checks) ---
// Row-major 4x4 matrices. Used only by the pose checks below; both the mesh
// and the animation values are authored in the same rest space.

const matIdentity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function matMul(a, b) {
  const out = new Array(16).fill(0);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c];
      out[r * 4 + c] = s;
    }
  }
  return out;
}
function matTRS(t, q, s) {
  const [x, y, z, w] = q;
  const r00 = 1 - 2 * (y * y + z * z);
  const r01 = 2 * (x * y - z * w);
  const r02 = 2 * (x * z + y * w);
  const r10 = 2 * (x * y + z * w);
  const r11 = 1 - 2 * (x * x + z * z);
  const r12 = 2 * (y * z - x * w);
  const r20 = 2 * (x * z - y * w);
  const r21 = 2 * (y * z + x * w);
  const r22 = 1 - 2 * (x * x + y * y);
  return [
    r00 * s[0], r01 * s[1], r02 * s[2], t[0],
    r10 * s[0], r11 * s[1], r12 * s[2], t[1],
    r20 * s[0], r21 * s[1], r22 * s[2], t[2],
    0, 0, 0, 1,
  ];
}
const matPoint = (m, p) => [
  m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
  m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
  m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
];

function clipKeyAt(clip, keyIndex) {
  // Local T/R/S for every joint at one key, exactly as written to the GLB.
  const pose = {};
  for (let i = 0; i < JOINTS.length; i++) {
    const track = clip.tracks[JOINTS[i].name];
    const restT = restLocalTranslation(i);
    const offset = track?.translation?.[keyIndex] ?? [0, 0, 0];
    pose[i] = {
      t: [restT[0] + offset[0], restT[1] + offset[1], restT[2] + offset[2]],
      q: track?.rotation ? quatFromEuler(track.rotation[keyIndex]) : [0, 0, 0, 1],
      s: track?.scale?.[keyIndex] ?? [1, 1, 1],
    };
  }
  return pose;
}

function fkAt(clip, keyIndex) {
  const pose = clipKeyAt(clip, keyIndex);
  const world = {};
  const armature = matIdentity();
  for (let i = 0; i < JOINTS.length; i++) {
    const joint = JOINTS[i];
    const parentWorld = joint.parent ? world[jointByIndex(joint.parent)] : armature;
    world[i] = matMul(parentWorld, matTRS(pose[i].t, pose[i].q, pose[i].s));
  }
  return world;
}

// Boot sole slab corners (mesh rest space) and hand/head centres used for the
// pose checks. These mirror the geometry numbers above.
const SOLE_CORNERS = [];
for (const s of SIDES) {
  const x = 0.1 * s;
  for (const dx of [-0.076, 0.076]) {
    for (const z of [-0.095, 0.195]) SOLE_CORNERS.push({ side: sideName(s), rest: [x + dx, 0, z] });
  }
}
const HAND_CENTER = { L: [0.345, 0.842, 0.048], R: [-0.345, 0.842, 0.048] };
const HEAD_CENTER = [0, 1.535, 0];
const HAT_BRIM_RADIUS = 0.282;

function poseStats() {
  const stats = {};
  for (const clip of CLIPS) {
    const perKey = [];
    for (let k = 0; k < clip.times.length; k++) {
      const world = fkAt(clip, k);
      let lowest = Infinity;
      for (const corner of SOLE_CORNERS) {
        const fi = JOINT_INDEX(`Foot.${corner.side}`);
        const local = [corner.rest[0] - JOINTS[fi].pos[0], corner.rest[1] - JOINTS[fi].pos[1], corner.rest[2] - JOINTS[fi].pos[2]];
        const p = matPoint(world[fi], local);
        if (p[1] < lowest) lowest = p[1];
      }
      const hand = (side) => {
        const fi = JOINT_INDEX(`Forearm.${side}`);
        const local = [HAND_CENTER[side][0] - JOINTS[fi].pos[0], HAND_CENTER[side][1] - JOINTS[fi].pos[1], HAND_CENTER[side][2] - JOINTS[fi].pos[2]];
        return matPoint(world[fi], local);
      };
      const headIndex = JOINT_INDEX('Head');
      const head = matPoint(world[headIndex], [HEAD_CENTER[0] - JOINTS[headIndex].pos[0], HEAD_CENTER[1] - JOINTS[headIndex].pos[1], HEAD_CENTER[2] - JOINTS[headIndex].pos[2]]);
      perKey.push({ lowestSoleY: lowest, handL: hand('L'), handR: hand('R'), head });
    }
    stats[clip.name] = {
      lowestSoleY: Math.min(...perKey.map((k) => k.lowestSoleY)),
      highestSoleY: Math.max(...perKey.map((k) => k.lowestSoleY)),
      perKey,
    };
  }
  return stats;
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

  // no textures, images, samplers, cameras or extensions: pure geometry, materials and animation.
  for (const key of ['textures', 'images', 'samplers', 'cameras', 'extensionsUsed', 'extensionsRequired']) {
    if (gltf[key] !== undefined) fail(`unexpected "${key}" in the GLB`);
  }

  // node hierarchy and rest transforms.
  const nodes = gltf.nodes ?? [];
  if (nodes.length !== NODE_NAMES.length) fail(`expected ${NODE_NAMES.length} nodes, found ${nodes.length}`);
  const names = nodes.map((n) => n.name);
  if (JSON.stringify(names) !== JSON.stringify(NODE_NAMES)) fail(`unexpected node names: ${names.join(', ')}`);
  if (JSON.stringify(nodes[ARMATURE_NODE]?.children) !== JSON.stringify([1])) fail('VillagerRig must have Root as its only child');
  for (let i = 0; i < JOINTS.length; i++) {
    const node = nodes[i + 1];
    const joint = JOINTS[i];
    const expected = restLocalTranslation(i);
    if (!node || JSON.stringify(node.translation) !== JSON.stringify(expected)) fail(`node "${joint.name}" rest translation must be ${JSON.stringify(expected)}`);
    if (node?.rotation || node?.scale || node?.matrix) fail(`node "${joint.name}" must have no rest rotation/scale/matrix`);
    const expectedChildren = JOINTS.map((child, ci) => (child.parent === joint.name ? ci + 1 : null)).filter((v) => v !== null);
    if (!expectedChildren.length) {
      if (node?.children !== undefined) fail(`leaf joint "${joint.name}" must not have children`);
    } else if (JSON.stringify(node?.children) !== JSON.stringify(expectedChildren)) {
      fail(`joint "${joint.name}" children must be ${JSON.stringify(expectedChildren)}`);
    }
  }
  const body = nodes[MESH_NODE];
  if (body?.mesh !== 0 || body?.skin !== 0 || body?.children || body?.translation || body?.rotation || body?.scale) fail('VillagerBody must be the root mesh node with mesh 0, skin 0 and no transform');
  if (JSON.stringify(gltf.scenes?.[gltf.scene ?? 0]?.nodes) !== JSON.stringify([ARMATURE_NODE, MESH_NODE])) fail('default scene must contain VillagerRig and VillagerBody');

  // skin: joints, skeleton, inverse bind matrices matching the rest pivots.
  const skin = gltf.skins?.[0];
  if (!skin) fail('no skin');
  else {
    if (JSON.stringify(skin.joints) !== JSON.stringify(JOINTS.map((_, i) => i + 1))) fail('skin joints must be nodes 1..15');
    if (skin.skeleton !== 1) fail('skin skeleton must be node 1 (Root)');
    if (skin.inverseBindMatrices === undefined) fail('skin has no inverseBindMatrices');
    else {
      if (acc[skin.inverseBindMatrices]?.count !== JOINTS.length) fail(`inverseBindMatrices must have ${JOINTS.length} matrices`);
      const ibm = readAccessor(gltf, bin, skin.inverseBindMatrices);
      const expected = JOINTS.flatMap((joint) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -joint.pos[0], -joint.pos[1], -joint.pos[2], 1]);
      if (ibm.length !== expected.length || ibm.some((v, i) => !nearly(v, expected[i], 1e-6))) fail('inverse bind matrices do not match the rest pose pivots');
    }
  }

  // materials: plain Principled colours, no textures or extension blocks.
  const materials = gltf.materials ?? [];
  if (materials.length !== MATERIALS.length) fail(`expected ${MATERIALS.length} materials, found ${materials.length}`);
  const materialNames = [];
  for (const [i, mat] of materials.entries()) {
    const expected = MATERIALS[i];
    materialNames.push(mat.name);
    if (!expected || mat.name !== expected.name) fail(`material ${i} is named "${mat.name}", expected "${expected?.name}"`);
    if (mat.doubleSided !== true) fail(`material "${mat.name}" must be doubleSided`);
    if (mat.pbrMetallicRoughness?.baseColorFactor?.length !== 4) fail(`material "${mat.name}" has no RGBA baseColorFactor`);
    else {
      const want = [...hexToLinear(expected.hex), 1];
      if (mat.pbrMetallicRoughness.baseColorFactor.some((v, lane) => !nearly(v, want[lane], 1e-6))) fail(`material "${mat.name}" baseColorFactor does not match ${expected.hex}`);
    }
    if (mat.pbrMetallicRoughness?.metallicFactor !== (expected.metallic ?? 0)) fail(`material "${mat.name}" metallicFactor mismatch`);
    if (mat.pbrMetallicRoughness?.roughnessFactor !== expected.roughness) fail(`material "${mat.name}" roughnessFactor mismatch`);
    if (mat.pbrMetallicRoughness?.baseColorTexture || mat.normalTexture || mat.occlusionTexture || mat.emissiveTexture || mat.emissiveFactor) fail(`material "${mat.name}" carries a texture or emission`);
    if (mat.extensions) fail(`material "${mat.name}" carries extensions`);
  }

  // meshes: one skinned mesh, flat normals, hard weights, valid indices.
  if ((gltf.meshes ?? []).length !== 1) fail('expected exactly one mesh');
  const mesh = gltf.meshes?.[0];
  const primsOut = mesh?.primitives ?? [];
  if (!primsOut.length) fail('mesh has no primitives');
  if (mesh?.name !== 'Villager') fail('mesh must be named "Villager"');
  if (mesh?.weights || mesh?.extras?.targetNames) fail('morph targets are not allowed');
  const usedMaterials = new Set();
  let vertices = 0;
  let triangles = 0;
  let degenerate = 0;
  let badNormal = 0;
  let badWinding = 0;
  let weightSumError = 0;
  let nonHardWeights = 0;
  const boundsMin = [Infinity, Infinity, Infinity];
  const boundsMax = [-Infinity, -Infinity, -Infinity];
  const jointUse = new Set();
  for (const [p, prim] of primsOut.entries()) {
    const attrs = prim.attributes ?? {};
    for (const key of ['POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0']) {
      if (attrs[key] === undefined) fail(`primitive ${p} is missing ${key}`);
    }
    for (const key of Object.keys(attrs)) {
      if (!['POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0'].includes(key)) fail(`primitive ${p} has unexpected attribute ${key}`);
    }
    if (prim.mode !== undefined && prim.mode !== 4) fail(`primitive ${p} is not TRIANGLES`);
    if (!gltf.materials?.[prim.material]) fail(`primitive ${p} references a missing material`);
    usedMaterials.add(prim.material);
    if (prim.targets) fail(`primitive ${p} has morph targets`);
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
        if (positions[i] < boundsMin[axis]) boundsMin[axis] = positions[i];
        if (positions[i] > boundsMax[axis]) boundsMax[axis] = positions[i];
      }
      if (!nearly(lo, posAcc.min[axis], 1e-6) || !nearly(hi, posAcc.max[axis], 1e-6)) fail(`primitive ${p} POSITION min/max does not match its data (axis ${axis})`);
    }
    if (acc[attrs.NORMAL]?.count !== count) fail(`primitive ${p} NORMAL count mismatch`);
    const normals = readAccessor(gltf, bin, attrs.NORMAL);
    for (let i = 0; i < normals.length; i += 3) {
      const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
      if (!nearly(length, 1, 1e-3)) {
        badNormal++;
        break;
      }
    }
    if (acc[attrs.JOINTS_0]?.count !== count || acc[attrs.JOINTS_0]?.type !== 'VEC4' || acc[attrs.JOINTS_0]?.componentType !== 5121) fail(`primitive ${p} JOINTS_0 count/type mismatch`);
    if (acc[attrs.WEIGHTS_0]?.count !== count || acc[attrs.WEIGHTS_0]?.type !== 'VEC4' || acc[attrs.WEIGHTS_0]?.componentType !== 5126) fail(`primitive ${p} WEIGHTS_0 count/type mismatch`);
    const joints = readAccessor(gltf, bin, attrs.JOINTS_0);
    const weights = readAccessor(gltf, bin, attrs.WEIGHTS_0);
    for (let v = 0; v < count; v++) {
      const sums = weights[v * 4] + weights[v * 4 + 1] + weights[v * 4 + 2] + weights[v * 4 + 3];
      if (!nearly(sums, 1, 1e-5)) {
        weightSumError++;
        break;
      }
      if (!(nearly(weights[v * 4], 1, 1e-6) && weights[v * 4 + 1] === 0 && weights[v * 4 + 2] === 0 && weights[v * 4 + 3] === 0)) {
        nonHardWeights++;
        break;
      }
      const joint = joints[v * 4];
      if (joint >= JOINTS.length || joints[v * 4 + 1] !== 0 || joints[v * 4 + 2] !== 0 || joints[v * 4 + 3] !== 0) {
        fail(`primitive ${p} vertex ${v} has an invalid joint index (${joints.slice(v * 4, v * 4 + 4).join(',')})`);
        break;
      }
      jointUse.add(joint);
    }
    const indices = readAccessor(gltf, bin, prim.indices);
    if (indices.length % 3 !== 0) fail(`primitive ${p} index count is not a multiple of 3`);
    for (const index of indices) {
      if (index >= count) {
        fail(`primitive ${p} index ${index} is out of range for ${count} vertices`);
        break;
      }
    }
    // Per-triangle geometric checks: non-degenerate, and each stored face normal
    // agrees with the triangle winding. A 0.99 cosine tolerance allows slightly
    // non-planar quads (e.g. the tapered shoulder band) while still catching any
    // flipped winding.
    const faceNormal = [normals[0], normals[1], normals[2]];
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const ia = indices[i] * 3;
      const ib = indices[i + 1] * 3;
      const ic = indices[i + 2] * 3;
      const a = [positions[ia], positions[ia + 1], positions[ia + 2]];
      const b = [positions[ib], positions[ib + 1], positions[ib + 2]];
      const c = [positions[ic], positions[ic + 1], positions[ic + 2]];
      const n = cross(sub(b, a), sub(c, a));
      const area2 = Math.hypot(n[0], n[1], n[2]);
      if (area2 < 1e-10) {
        degenerate++;
        continue;
      }
      const geo = [n[0] / area2, n[1] / area2, n[2] / area2];
      // faceNormal is the normal stored for the first vertex of the primitive;
      // compare against each vertex's own stored normal instead.
      for (const vi of [ia, ib, ic]) {
        const stored = [normals[vi], normals[vi + 1], normals[vi + 2]];
        if (dot(stored, geo) < 0.99) {
          badWinding++;
          break;
        }
      }
    }
    void faceNormal;
    triangles += indices.length / 3;
  }
  if (usedMaterials.size !== MATERIALS.length) fail('not every material is used by a primitive');
  if (badNormal) fail(`${badNormal} primitive(s) contain non-unit normals`);
  if (badWinding) fail(`${badWinding} triangle(s) have a normal that disagrees with their winding`);
  if (degenerate) fail(`${degenerate} degenerate triangle(s)`);
  if (weightSumError) fail(`${weightSumError} primitive(s) have vertex weights that do not sum to 1`);
  if (nonHardWeights) fail(`${nonHardWeights} primitive(s) contain non-hard weights (this build expects [1, 0, 0, 0])`);
  if (jointUse.size !== JOINTS.length - 1) fail(`only ${jointUse.size} of ${JOINTS.length - 1} geometry joints are referenced by vertices`);
  if (jointUse.has(JOINT_INDEX('Root'))) fail('Root (a motion-only joint) must not be referenced by vertices');

  // bounds / budgets / placement.
  const size = [boundsMax[0] - boundsMin[0], boundsMax[1] - boundsMin[1], boundsMax[2] - boundsMin[2]];
  const centre = [(boundsMin[0] + boundsMax[0]) / 2, (boundsMin[2] + boundsMax[2]) / 2];
  if (!(bytes.length >= LIMITS.bytes[0] && bytes.length <= LIMITS.bytes[1])) fail(`file size ${bytes.length} outside ${LIMITS.bytes.join('–')} bytes`);
  if (!(triangles >= LIMITS.triangles[0] && triangles <= LIMITS.triangles[1])) fail(`${triangles} triangles outside ${LIMITS.triangles.join('–')}`);
  if (!(materials.length >= LIMITS.materials[0] && materials.length <= LIMITS.materials[1])) fail(`${materials.length} materials outside ${LIMITS.materials.join('–')}`);
  if (!(size[1] >= LIMITS.height[0] && size[1] <= LIMITS.height[1])) fail(`height ${size[1].toFixed(3)} m outside ${LIMITS.height.join('–')} m`);
  if (!(size[0] >= LIMITS.width[0] && size[0] <= LIMITS.width[1])) fail(`width ${size[0].toFixed(3)} m outside ${LIMITS.width.join('–')} m`);
  if (!(size[2] >= LIMITS.depth[0] && size[2] <= LIMITS.depth[1])) fail(`depth ${size[2].toFixed(3)} m outside ${LIMITS.depth.join('–')} m`);
  if (Math.abs(boundsMin[1]) > LIMITS.groundTolerance) fail(`base is not at y = 0 (min y = ${boundsMin[1]} m)`);
  if (Math.abs(centre[0]) > LIMITS.centreTolerance || Math.abs(centre[1]) > LIMITS.centreTolerance) fail(`bounds are not centred on x/z (centre x = ${centre[0]}, z = ${centre[1]})`);

  // animations: names, times, values, endpoints and rest-pose rules.
  const clips = gltf.animations ?? [];
  if (clips.length !== EXPECTED_CLIPS.length) fail(`expected ${EXPECTED_CLIPS.length} animations, found ${clips.length}`);
  const clipReport = [];
  for (const [c, animation] of clips.entries()) {
    const expected = EXPECTED_CLIPS[c];
    if (!expected) break;
    if (animation.name !== expected.name) fail(`animation ${c} is named "${animation.name}", expected "${expected.name}"`);
    const channels = animation.channels ?? [];
    const samplers = animation.samplers ?? [];
    const clip = CLIPS[c];
    const expectedChannels = Object.values(clip.tracks).reduce((sum, track) => sum + (track.rotation ? 1 : 0) + (track.translation ? 1 : 0) + (track.scale ? 1 : 0), 0);
    if (channels.length !== expectedChannels) fail(`${animation.name}: expected ${expectedChannels} channels, found ${channels.length}`);
    const seen = new Set();
    let duration = 0;
    for (const channel of channels) {
      const sampler = samplers[channel.sampler];
      const path = channel.target?.path;
      const node = channel.target?.node;
      const jointIndex = node - 1;
      const jointName = JOINTS[jointIndex]?.name;
      const key = `${node}:${path}`;
      if (seen.has(key)) fail(`${animation.name}: duplicate channel ${key}`);
      seen.add(key);
      if (!sampler) {
        fail(`${animation.name}: channel references a missing sampler`);
        continue;
      }
      if (sampler.interpolation !== undefined && sampler.interpolation !== 'LINEAR') fail(`${animation.name}: interpolation must be LINEAR`);
      if (jointName === undefined) fail(`${animation.name}: channel targets non-joint node ${node}`);
      if (!['rotation', 'translation', 'scale'].includes(path)) fail(`${animation.name}: unsupported target path ${path}`);
      const lanes = LANES_OF[path];
      if (!lanes || jointName === undefined) continue;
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
      if (times.length !== clip.times.length) fail(`${animation.name}: ${path} on ${jointName} has ${times.length} keys, expected ${clip.times.length}`);
      for (let i = 1; i < times.length; i++) {
        if (!(times[i] > times[i - 1])) fail(`${animation.name}: key times are not strictly increasing at index ${i}`);
      }
      if (!nearly(times[0], 0, 1e-7)) fail(`${animation.name}: first key time is ${times[0]}, expected 0`);
      duration = Math.max(duration, times[times.length - 1]);
      if (!nearly(times[times.length - 1], expected.duration, 1e-5)) fail(`${animation.name}: last key time ${times[times.length - 1]} != expected ${expected.duration}`);
      for (let i = 0; i < clip.times.length; i++) {
        if (!nearly(times[i], clip.times[i], 1e-6)) {
          fail(`${animation.name}: key time ${i} (${times[i]}) differs from the authored time ${clip.times[i]}`);
          break;
        }
      }
      if (values.length !== times.length * lanes) fail(`${animation.name}: output count does not match input count × lanes`);
      if (values.some((v) => !Number.isFinite(v))) fail(`${animation.name}: non-finite output value`);

      // Every value must equal the authored clip data.
      const track = clip.tracks[jointName] ?? {};
      const trackKeys = path === 'rotation' ? track.rotation : path === 'translation' ? track.translation : track.scale;
      if (!trackKeys) {
        fail(`${animation.name}: unexpected ${path} channel on ${jointName}`);
        continue;
      }
      for (let k = 0; k < trackKeys.length; k++) {
        let want;
        if (path === 'rotation') want = quatFromEuler(trackKeys[k]);
        else if (path === 'translation') {
          const rest = restLocalTranslation(jointIndex);
          want = [rest[0] + trackKeys[k][0], rest[1] + trackKeys[k][1], rest[2] + trackKeys[k][2]];
        } else want = trackKeys[k];
        for (let lane = 0; lane < lanes; lane++) {
          if (!nearly(values[k * lanes + lane], want[lane], 1e-6)) {
            fail(`${animation.name}: ${path} on ${jointName} key ${k} lane ${lane} is ${values[k * lanes + lane]}, expected ${want[lane]}`);
            k = trackKeys.length;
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
      const first = values.slice(0, lanes);
      const last = values.slice(values.length - lanes);
      if (expected.loop) {
        // Loops: first/last keys identical; and no net translation on any channel.
        for (let lane = 0; lane < lanes; lane++) {
          if (!nearly(first[lane], last[lane], 1e-6)) {
            fail(`${animation.name}: loop clip first/last ${path} values differ on lane ${lane}`);
            break;
          }
        }
        if (path === 'translation' && first.some((v, lane) => !nearly(v, last[lane], 1e-6))) fail(`${animation.name}: loop clip has net translation`);
      } else {
        // One-shots open and close on the exact rest pose.
        let rest;
        if (path === 'rotation') rest = [0, 0, 0, 1];
        else if (path === 'translation') rest = restLocalTranslation(jointIndex);
        else rest = [1, 1, 1];
        for (let lane = 0; lane < lanes; lane++) {
          if (!nearly(first[lane], rest[lane], 1e-6) || !nearly(last[lane], rest[lane], 1e-6)) {
            fail(`${animation.name}: must start and end on the rest pose (${path} on ${jointName}, lane ${lane})`);
            break;
          }
        }
      }
    }
    const expectedTargets = new Set();
    for (const [jointName, track] of Object.entries(clip.tracks)) {
      if (track.rotation) expectedTargets.add(`${NODE_OF(jointName)}:rotation`);
      if (track.translation) expectedTargets.add(`${NODE_OF(jointName)}:translation`);
      if (track.scale) expectedTargets.add(`${NODE_OF(jointName)}:scale`);
    }
    for (const target of expectedTargets) if (!seen.has(target)) fail(`${animation.name}: missing channel ${target}`);
    // In-place rule: Idle/Walk/Run must not animate Root translation.
    if (expected.loop && seen.has(`${NODE_OF('Root')}:translation`)) fail(`${animation.name}: loop clip must not animate root translation`);
    clipReport.push({
      name: animation.name,
      duration: Number(duration.toFixed(3)),
      loop: expected.loop,
      channels: channels.length,
      keys: clip.times.length,
    });
  }

  // Jump root motion must reach +0.44 m, and only Jump may move Root.
  const jump = clips.find((a) => a.name === 'Jump');
  if (jump) {
    let peak = 0;
    for (const channel of jump.channels ?? []) {
      if (channel.target?.path !== 'translation' || channel.target?.node !== NODE_OF('Root')) continue;
      const sampler = jump.samplers[channel.sampler];
      const values = readAccessor(gltf, bin, sampler.output);
      for (let i = 1; i < values.length; i += 3) peak = Math.max(peak, values[i]);
    }
    if (!nearly(peak, 0.44, 1e-5)) fail(`Jump root translation peak is ${peak} m, expected 0.44 m`);
  }

  // Forward-kinematics pose sanity over all keys of the authored clips.
  const poses = poseStats();
  const idle = poses.Idle;
  const walk = poses.Walk;
  const run = poses.Run;
  const jumpPose = poses.Jump;
  const use = poses.Use;
  // Idle and Use keep both soles on the ground; Walk/Run may hover/penetrate a
  // few centimetres across the cycle (no IK). Jump's apex clears the 0.44 m root lift.
  if (idle.lowestSoleY < -0.008 || idle.highestSoleY > 0.012) fail(`Idle soles leave the ground (lowest ${idle.lowestSoleY.toFixed(3)}, highest-low ${idle.highestSoleY.toFixed(3)})`);
  if (use.lowestSoleY < -0.012) fail(`Use soles sink into the ground (lowest ${use.lowestSoleY.toFixed(3)})`);
  if (walk.lowestSoleY < -0.03) fail(`Walk soles sink ${walk.lowestSoleY.toFixed(3)} m into the ground`);
  if (run.lowestSoleY < -0.03) fail(`Run soles sink ${run.lowestSoleY.toFixed(3)} m into the ground`);
  const jumpApexKey = 3;
  const jumpApex = jumpPose.perKey[jumpApexKey];
  if (jumpApex.lowestSoleY < 0.44) fail(`Jump apex boots are only ${jumpApex.lowestSoleY.toFixed(3)} m above the ground`);
  if (jumpPose.perKey[0].lowestSoleY < -0.002 || jumpPose.perKey[0].lowestSoleY > 0.002) fail('Jump does not start on the ground');
  if (jumpPose.perKey[jumpPose.perKey.length - 1].lowestSoleY < -0.002 || jumpPose.perKey[jumpPose.perKey.length - 1].lowestSoleY > 0.002) fail('Jump does not end on the ground');
  // Use wave: right hand should be raised and clear of the hat brim at both wave
  // extremes (keys 3 and 4), with the torso bowing forward.
  for (const keyIndex of [3, 4]) {
    const hand = use.perKey[keyIndex].handR;
    const horizontal = Math.hypot(hand[0], hand[2]);
    if (hand[1] < 1.45) fail(`Use wave hand is too low at key ${keyIndex} (y = ${hand[1].toFixed(3)})`);
    if (horizontal < HAT_BRIM_RADIUS + 0.05) fail(`Use wave hand is inside the hat brim at key ${keyIndex} (r = ${horizontal.toFixed(3)})`);
    if (hand[2] < 0.2) fail(`Use wave hand is not in front of the body at key ${keyIndex}`);
  }
  const usePeakHand = use.perKey[3].handR;
  const jumpApexHand = jumpPose.perKey[jumpApexKey].handL;
  if (jumpApexHand[1] < 1.75) fail(`Jump apex hands are not raised (y = ${jumpApexHand[1].toFixed(3)})`);
  // Rest pose is an A-pose: hands stay outside the hips, sleeves clear the torso.
  const restPose = fkAt(CLIPS[0], 0);
  const restHand = matPoint(restPose[JOINT_INDEX('Forearm.L')], [0.345 - JOINTS[JOINT_INDEX('Forearm.L')].pos[0], 0.842 - JOINTS[JOINT_INDEX('Forearm.L')].pos[1], 0.048 - JOINTS[JOINT_INDEX('Forearm.L')].pos[2]]);
  if (restHand[0] < 0.3) fail(`rest-pose hand is too close to the body (x = ${restHand[0].toFixed(3)})`);

  return {
    errors,
    bytes,
    stats: {
      vertices,
      triangles,
      materials: materials.length,
      materialNames,
      primitives: primsOut.length,
      joints: skin?.joints?.length ?? 0,
      jointNames: JOINTS.map((joint) => joint.name),
      clips: clipReport,
      bounds: { min: boundsMin.map((v) => Number(v.toFixed(4))), max: boundsMax.map((v) => Number(v.toFixed(4))), size: size.map((v) => Number(v.toFixed(4))) },
      centre: { x: Number(centre[0].toFixed(4)), z: Number(centre[1].toFixed(4)) },
      poses: {
        idleLowestSoleY: Number(idle.lowestSoleY.toFixed(4)),
        idleHighestSoleY: Number(idle.highestSoleY.toFixed(4)),
        walkLowestSoleY: Number(walk.lowestSoleY.toFixed(4)),
        runLowestSoleY: Number(run.lowestSoleY.toFixed(4)),
        useLowestSoleY: Number(use.lowestSoleY.toFixed(4)),
        jumpApexLowestSoleY: Number(jumpApex.lowestSoleY.toFixed(4)),
        jumpApexRootLift: 0.44,
        useWaveHand: usePeakHand.map((v) => Number(v.toFixed(3))),
        jumpApexHand: jumpApexHand.map((v) => Number(v.toFixed(3))),
        restHandX: Number(restHand[0].toFixed(3)),
      },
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
console.log(`${VARIANT.file} — ${relativeOut}`);
if (report.stats) {
  const s = report.stats;
  const b = s.bounds;
  console.log(`  "${`${VARIANT.displayName}, the ${VARIANT.role.toLowerCase()}`}" (${VARIANT.key} palette) · ${s.vertices} vertices · ${s.triangles} triangles · ${s.materials} materials · ${s.primitives} primitives · ${s.joints}-joint skin · ${(report.bytes.length / 1024).toFixed(1)} KB`);
  console.log(`  bounds ${b.size[0].toFixed(3)} × ${b.size[1].toFixed(3)} × ${b.size[2].toFixed(3)} m (W × H × D), minY ${b.min[1].toFixed(3)}, centre x/z ${s.centre.x.toFixed(3)}/${s.centre.z.toFixed(3)}`);
  console.log(`  joints: ${s.jointNames.join(', ')}`);
  for (const clip of s.clips) {
    console.log(`  ${clip.name.padEnd(5)} ${clip.duration.toFixed(3)} s  ${clip.loop ? 'loop    ' : 'one-shot'}  ${clip.channels} channels, ${clip.keys} keys`);
  }
  const p = s.poses;
  console.log(`  pose check: lowest boot sole — Idle ${p.idleLowestSoleY.toFixed(3)} m, Walk ${p.walkLowestSoleY.toFixed(3)} m, Run ${p.runLowestSoleY.toFixed(3)} m, Use ${p.useLowestSoleY.toFixed(3)} m, Jump apex ${p.jumpApexLowestSoleY.toFixed(3)} m (root lift ${p.jumpApexRootLift.toFixed(2)} m)`);
  console.log(`  pose check: Use wave hand (${p.useWaveHand.join(', ')}) · Jump apex hand (${p.jumpApexHand.join(', ')}) · rest hand x ${p.restHandX}`);
}
for (const error of report.errors) console.log('  ERROR: ' + error);
console.log(report.errors.length === 0 ? '  validation: 0 errors' : `  validation: FAILED (${report.errors.length} error${report.errors.length === 1 ? '' : 's'})`);
console.log('');

if (report.errors.length) process.exit(1);
