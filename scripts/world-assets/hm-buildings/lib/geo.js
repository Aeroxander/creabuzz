// Procedural low-poly geometry helpers for the HM buildings pack.
//
// Psychoscript (Baku's bpy-style JavaScript) ES module. No Python, no external
// assets: every vertex is generated deterministically from the numbers in
// ../buildings.js. This file is an adapted copy of the World Assets spike
// helper scripts/world-assets/spike/lib/geo.js (same MeshBuilder / material /
// rng API) plus a handful of additions used by the building generators:
// slab() roof planes, raw tri/quad faces, vertex transforms and small vector
// helpers. The spike copy is left untouched.
//
// Conventions
//   - Blender space: +Z up, +Y "into the screen" (front of an asset faces -Y).
//   - glTF export converts Blender (x, y, z) to glTF (x, z, -y): +Y up and
//     front = +Z. All numbers in the generators are Blender metres.
//   - All primitives take absolute world coordinates in metres.
//   - Geometry is flat shaded and kept low-poly on purpose.
//   - Every primitive appends separate vertices, so materials/flat faces never
//     share a vertex across primitives.
import bpy from 'bpy';

const D = bpy.data;
const C = bpy.context;

// ---------------------------------------------------------------- vector ----
export const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const vmul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const vcross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const vlen = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
export const vnorm = (a) => {
  const l = vlen(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const vlerp = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

// ---------------------------------------------------------------- colour ----

// sRGB hex -> linear RGBA (Blender node sockets and glTF factors are linear).
export function hexToLinear(hex) {
  const h = String(hex).replace('#', '');
  const out = [];
  for (let i = 0; i < 3; i++) {
    const c = parseInt(h.slice(i * 2, i * 2 + 2), 16) / 255;
    out.push(c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  }
  out.push(1);
  return out;
}

// A matte Principled material, created once and reused by name.
export function material(name, hex, opts = {}) {
  const existing = D.materials.get(name);
  if (existing) return existing;
  const mat = D.materials.new(name);
  mat.use_nodes = true;
  const nt = mat.node_tree;
  const bsdf = nt.nodes.get('Principled BSDF');
  if (!bsdf) throw new Error('Principled BSDF node missing on ' + name);
  bsdf.inputs.get('Base Color').default_value = hexToLinear(hex);
  bsdf.inputs.get('Roughness').default_value = opts.roughness === undefined ? 0.82 : opts.roughness;
  bsdf.inputs.get('Metallic').default_value = opts.metallic === undefined ? 0.0 : opts.metallic;
  const spec = bsdf.inputs.get('Specular IOR Level');
  if (spec) spec.default_value = opts.specular === undefined ? 0.22 : opts.specular;
  if (opts.emission) {
    bsdf.inputs.get('Emission Color').default_value = hexToLinear(opts.emission);
    bsdf.inputs.get('Emission Strength').default_value =
      opts.emissionStrength === undefined ? 1.0 : opts.emissionStrength;
  }
  // Keep leaf cards / sign faces visible from both sides, and export
  // glTF doubleSided=true for them.
  mat.use_backface_culling = false;
  mat.diffuse_color = hexToLinear(hex);
  return mat;
}

// Deterministic PRNG (mulberry32) so rebuilds are byte-for-byte repeatable.
export function rng(seed = 1) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --------------------------------------------------------------- builder ----

export class MeshBuilder {
  constructor() {
    this.verts = [];
    this.faces = [];
    this.faceMats = [];
    this.matNames = [];
  }

  _matIndex(name) {
    let i = this.matNames.indexOf(name);
    if (i === -1) {
      this.matNames.push(name);
      i = this.matNames.length - 1;
    }
    return i;
  }

  // faces: array of vertex-index arrays; mats: one material name per face.
  _pushMixed(verts, faces, mats) {
    const base = this.verts.length;
    for (const v of verts) this.verts.push(v);
    for (let i = 0; i < faces.length; i++) {
      this.faces.push(faces[i].map((n) => n + base));
      this.faceMats.push(this._matIndex(mats[i]));
    }
  }

  _push(verts, faces, mat) {
    this._pushMixed(verts, faces, faces.map(() => mat));
  }

  // ---- additions over the spike helper ------------------------------------

  // Vertex cursor, used with transformVertsFrom() (e.g. rotate a lid open).
  mark() {
    return this.verts.length;
  }

  // Apply fn([x, y, z]) to every vertex added after `mark`.
  transformVertsFrom(mark, fn) {
    for (let i = mark; i < this.verts.length; i++) this.verts[i] = fn(this.verts[i]);
  }

  // Raw faces (indices local to `verts`); `mats` may be one name or per face.
  raw(verts, faces, mats) {
    if (Array.isArray(mats)) this._pushMixed(verts, faces, mats);
    else this._push(verts, faces, mats);
  }

  tri(a, b, c, mat) {
    this._push([a, b, c], [[0, 1, 2]], mat);
  }

  // Quad a-b-c-d, counter-clockwise as seen from the outside.
  quad(a, b, c, d, mat) {
    this._push([a, b, c, d], [[0, 1, 2, 3]], mat);
  }

  // Thick slab whose top surface is the quad spanned by a ridge edge and an
  // eave edge (both [p0, p1] pairs, p1 - p0 pointing along the ridge/eave).
  // The top face is forced to point upward (+Z-ish); the slab hangs `thickness`
  // below the top surface. Used for roof slopes, awning panels and ramps.
  slab({ ridge, eave, thickness = 0.1, mat }) {
    const [r0, r1] = ridge;
    const [e0, e1] = eave;
    const a = vsub(r1, r0);
    const b = vsub(e0, r0);
    const n0 = vcross(a, b);
    const up = n0[2] >= 0;
    const n = vnorm(up ? n0 : vmul(n0, -1));
    const top = up ? [r0, r1, e1, e0] : [r0, e0, e1, r1];
    const d = vmul(n, -thickness);
    const bot = top.map((p) => vadd(p, d));
    const verts = [...top, ...bot];
    const faces = [
      [0, 1, 2, 3],
      [7, 6, 5, 4],
      [0, 1, 5, 4],
      [1, 2, 6, 5],
      [2, 3, 7, 6],
      [3, 0, 4, 7],
    ];
    this._push(verts, faces, mat);
    return { normal: n, top };
  }

  // ---- original spike primitives -----------------------------------------

  // Axis-aligned box with optional yaw about Z, tapered top and top shift.
  // center is the box centre; size is [width(x), depth(y), height(z)].
  box({ center, size, mat, yaw = 0, topX = 1, topY = 1, topShift = [0, 0] }) {
    const [cx, cy, cz] = center;
    const [sx, sy, sz] = size;
    const hx = sx / 2;
    const hy = sy / 2;
    const hz = sz / 2;
    const tx = hx * topX;
    const ty = hy * topY;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const local = [
      [-hx, -hy, -hz],
      [hx, -hy, -hz],
      [hx, hy, -hz],
      [-hx, hy, -hz],
      [topShift[0] - tx, topShift[1] - ty, hz],
      [topShift[0] + tx, topShift[1] - ty, hz],
      [topShift[0] + tx, topShift[1] + ty, hz],
      [topShift[0] - tx, topShift[1] + ty, hz],
    ];
    const verts = local.map(([x, y, z]) => [cx + x * c - y * s, cy + x * s + y * c, cz + z]);
    const faces = [
      [0, 3, 2, 1],
      [4, 5, 6, 7],
      [0, 1, 5, 4],
      [1, 2, 6, 5],
      [2, 3, 7, 6],
      [3, 0, 4, 7],
    ];
    this._push(verts, faces, mat);
  }

  // Box anchored at its base: (cx, cy) is the footprint centre, zb the bottom.
  baseBox({ cx, cy, zb, sx, sy, sz, mat, yaw = 0, topX = 1, topY = 1, topShift = [0, 0] }) {
    this.box({ center: [cx, cy, zb + sz / 2], size: [sx, sy, sz], mat, yaw, topX, topY, topShift });
  }

  // Surface of revolution around a vertical axis through (cx, cy).
  // profile: [[radius, z], ...] bottom -> top; radius 0 makes a pole.
  // mats: one name, or one per profile band (profile.length - 1).
  // jitter: radial randomness per ring vertex (0..1), seeded for repeatability.
  lathe({
    cx = 0,
    cy = 0,
    z0 = 0,
    profile,
    sides = 12,
    mats,
    phase = 0,
    jitter = 0,
    seed = 1,
    capBottom = true,
    capTop = true,
  }) {
    const rnd = rng(seed);
    const verts = [];
    const rings = [];
    for (let j = 0; j < profile.length; j++) {
      const [r, z] = profile[j];
      if (r <= 1e-9) {
        rings.push({ pole: verts.length });
        verts.push([cx, cy, z0 + z]);
      } else {
        const idx = [];
        for (let i = 0; i < sides; i++) {
          const a = phase + (i / sides) * Math.PI * 2;
          const rr = r * (1 + (jitter ? (rnd() - 0.5) * 2 * jitter : 0));
          idx.push(verts.length);
          verts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, z0 + z]);
        }
        rings.push({ ring: idx });
      }
    }
    const matFor = (i) => (Array.isArray(mats) ? mats[Math.min(i, mats.length - 1)] : mats);
    const faces = [];
    const fm = [];
    for (let j = 0; j < profile.length - 1; j++) {
      const a = rings[j];
      const b = rings[j + 1];
      const mm = matFor(j);
      if (a.ring && b.ring) {
        for (let i = 0; i < sides; i++) {
          const i2 = (i + 1) % sides;
          faces.push([a.ring[i], a.ring[i2], b.ring[i2], b.ring[i]]);
          fm.push(mm);
        }
      } else if (a.ring && b.pole !== undefined) {
        for (let i = 0; i < sides; i++) {
          faces.push([a.ring[i], a.ring[(i + 1) % sides], b.pole]);
          fm.push(mm);
        }
      } else if (a.pole !== undefined && b.ring) {
        for (let i = 0; i < sides; i++) {
          faces.push([a.pole, b.ring[(i + 1) % sides], b.ring[i]]);
          fm.push(mm);
        }
      }
      // pole -> pole is a zero-length band: nothing to add.
    }
    if (capBottom && rings[0].ring) {
      const center = verts.length;
      verts.push([cx, cy, z0 + profile[0][1]]);
      for (let i = 0; i < sides; i++) {
        faces.push([center, rings[0].ring[(i + 1) % sides], rings[0].ring[i]]);
        fm.push(matFor(0));
      }
    }
    const last = rings.length - 1;
    if (capTop && rings[last].ring) {
      const center = verts.length;
      verts.push([cx, cy, z0 + profile[last][1]]);
      for (let i = 0; i < sides; i++) {
        faces.push([center, rings[last].ring[i], rings[last].ring[(i + 1) % sides]]);
        fm.push(matFor(last - 1));
      }
    }
    this._pushMixed(verts, faces, fm);
  }

  // Tapered tube between two arbitrary points (for branches, stems, rails).
  tube({ a, b, rA, rB = rA, sides = 6, mat, phase = 0, capStart = true, capEnd = true }) {
    const ax = b[0] - a[0];
    const ay = b[1] - a[1];
    const az = b[2] - a[2];
    const len = Math.sqrt(ax * ax + ay * ay + az * az);
    if (len < 1e-6) throw new Error('tube endpoints coincide');
    const axis = [ax / len, ay / len, az / len];
    // helper vector least parallel to axis
    const h = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    // u = normalize(axis x h); v = axis x u  =>  u x v = axis
    let ux = axis[1] * h[2] - axis[2] * h[1];
    let uy = axis[2] * h[0] - axis[0] * h[2];
    let uz = axis[0] * h[1] - axis[1] * h[0];
    const ul = Math.sqrt(ux * ux + uy * uy + uz * uz);
    ux /= ul;
    uy /= ul;
    uz /= ul;
    const vx = axis[1] * uz - axis[2] * uy;
    const vy = axis[2] * ux - axis[0] * uz;
    const vz = axis[0] * uy - axis[1] * ux;
    const verts = [];
    const ringA = [];
    const ringB = [];
    for (let i = 0; i < sides; i++) {
      const ang = phase + (i / sides) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const ox = ux * ca + vx * sa;
      const oy = uy * ca + vy * sa;
      const oz = uz * ca + vz * sa;
      ringA.push(verts.length);
      verts.push([a[0] + ox * rA, a[1] + oy * rA, a[2] + oz * rA]);
    }
    for (let i = 0; i < sides; i++) {
      const ang = phase + (i / sides) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const ox = ux * ca + vx * sa;
      const oy = uy * ca + vy * sa;
      const oz = uz * ca + vz * sa;
      ringB.push(verts.length);
      verts.push([b[0] + ox * rB, b[1] + oy * rB, b[2] + oz * rB]);
    }
    const faces = [];
    for (let i = 0; i < sides; i++) {
      const i2 = (i + 1) % sides;
      faces.push([ringA[i], ringA[i2], ringB[i2], ringB[i]]);
    }
    if (capStart) {
      const c = verts.length;
      verts.push(a.slice());
      for (let i = 0; i < sides; i++) {
        faces.push([c, ringA[(i + 1) % sides], ringA[i]]);
      }
    }
    if (capEnd) {
      const c = verts.length;
      verts.push(b.slice());
      for (let i = 0; i < sides; i++) {
        faces.push([c, ringB[i], ringB[(i + 1) % sides]]);
      }
    }
    this._push(verts, faces, mat);
  }

  // Low-poly icosphere blob: subdiv 0 = 20 tris, subdiv 1 = 80 tris.
  // scale stretches the ball per axis; jitter pushes verts in/out radially.
  ico({ center, radius, mat, scale = [1, 1, 1], subdiv = 0, jitter = 0, seed = 1, yaw = 0 }) {
    const t = (1 + Math.sqrt(5)) / 2;
    const baseVerts = [
      [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
      [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
      [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
    ];
    const normalize = (v) => {
      const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
      return [v[0] / l, v[1] / l, v[2] / l];
    };
    let verts = baseVerts.map(normalize);
    let faces = [
      [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
      [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
      [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
    ];
    if (subdiv >= 1) {
      const cache = {};
      const midpoint = (ia, ib) => {
        const key = ia < ib ? ia + ':' + ib : ib + ':' + ia;
        if (cache[key] !== undefined) return cache[key];
        const v = normalize([
          (verts[ia][0] + verts[ib][0]) / 2,
          (verts[ia][1] + verts[ib][1]) / 2,
          (verts[ia][2] + verts[ib][2]) / 2,
        ]);
        verts.push(v);
        cache[key] = verts.length - 1;
        return cache[key];
      };
      const next = [];
      for (const [a, b, c] of faces) {
        const ab = midpoint(a, b);
        const bc = midpoint(b, c);
        const ca = midpoint(c, a);
        next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
      }
      faces = next;
    }
    const rnd = rng(seed);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const out = verts.map((v) => {
      const r = radius * (1 + (jitter ? (rnd() - 0.5) * 2 * jitter : 0));
      const x = v[0] * r * scale[0];
      const y = v[1] * r * scale[1];
      return [center[0] + x * c - y * s, center[1] + x * s + y * c, center[2] + v[2] * r * scale[2]];
    });
    this._push(out, faces, mat);
  }

  // A creased, arching leaf card. It grows along +X, rises by `elevation`
  // radians and droops by `curl` along its length, then is yawed about Z and
  // placed at `origin`.
  leaf({
    origin,
    yaw = 0,
    elevation = 0.9,
    curl = 1.0,
    length = 0.3,
    width = 0.1,
    fold = 0.16,
    segments = 7,
    mat,
  }) {
    const spine = [];
    let x = 0;
    let z = 0;
    const ds = length / segments;
    for (let i = 0; i <= segments; i++) {
      spine.push([x, z, i / segments]);
      const ang = elevation - curl * (i / segments);
      x += Math.cos(ang) * ds;
      z += Math.sin(ang) * ds;
    }
    // Width profile: narrow petiole, widest at 55% of the length, rounded tip.
    const halfWidth = (t) => {
      if (t >= 1) return 0;
      if (t < 0.55) return width * (0.10 + 0.90 * Math.sin((Math.PI / 2) * (t / 0.55)));
      return width * Math.cos((Math.PI / 2) * ((t - 0.55) / 0.45));
    };
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const verts = [];
    const place = (px, py, pz) => [origin[0] + px * cy - py * sy, origin[1] + px * sy + py * cy, origin[2] + pz];
    const rows = [];
    for (let i = 0; i < segments; i++) {
      const [sx, sz, t] = spine[i];
      const w = halfWidth(t);
      const drop = fold * w;
      rows.push({
        L: verts.length,
        C: verts.length + 1,
        R: verts.length + 2,
      });
      verts.push(place(sx, -w, sz - drop), place(sx, 0, sz + drop), place(sx, w, sz - drop));
    }
    const tipIdx = verts.length;
    const tip = spine[segments];
    verts.push(place(tip[0], 0, tip[1]));
    const faces = [];
    for (let i = 0; i < rows.length - 1; i++) {
      const a = rows[i];
      const b = rows[i + 1];
      faces.push([a.L, b.L, b.C, a.C]); // left half
      faces.push([a.C, b.C, b.R, a.R]); // right half
    }
    const lastRow = rows[rows.length - 1];
    faces.push([lastRow.L, tipIdx, lastRow.C]);
    faces.push([lastRow.C, tipIdx, lastRow.R]);
    this._push(verts, faces, mat);
  }

  // Flat extruded polygon in the XZ plane, facing -Y (use for signs, icons,
  // valances, brackets). `points` are [dx, dz] offsets around (x, z) in
  // counter-clockwise order as seen from -Y (x right, z up). Convex polygons
  // only: the front/back faces are fan-triangulated from point 0.
  prismY({ x, y, z, points, thickness = 0.02, mat }) {
    const h = thickness / 2;
    const n = points.length;
    const front = [];
    const back = [];
    const verts = [];
    for (const [px, pz] of points) {
      front.push(verts.length);
      verts.push([x + px, y - h, z + pz]);
    }
    for (const [px, pz] of points) {
      back.push(verts.length);
      verts.push([x + px, y + h, z + pz]);
    }
    const faces = [];
    for (let i = 1; i < n - 1; i++) faces.push([front[0], front[i], front[i + 1]]);
    for (let i = 1; i < n - 1; i++) faces.push([back[0], back[i + 1], back[i]]);
    for (let i = 0; i < n; i++) {
      const i2 = (i + 1) % n;
      faces.push([front[i], back[i], back[i2], front[i2]]);
    }
    this._push(verts, faces, mat);
  }

  // Flat extruded polygon in the YZ plane, facing +X (and -X for the back).
  // `points` are [dy, dz] offsets around (y, z), counter-clockwise as seen
  // from +X (y right, z up). Convex polygons only.
  prismX({ x, y, z, points, thickness = 0.02, mat }) {
    const h = thickness / 2;
    const n = points.length;
    const front = [];
    const back = [];
    const verts = [];
    for (const [py, pz] of points) {
      front.push(verts.length);
      verts.push([x + h, y + py, z + pz]);
    }
    for (const [py, pz] of points) {
      back.push(verts.length);
      verts.push([x - h, y + py, z + pz]);
    }
    const faces = [];
    for (let i = 1; i < n - 1; i++) faces.push([front[0], front[i], front[i + 1]]);
    for (let i = 1; i < n - 1; i++) faces.push([back[0], back[i + 1], back[i]]);
    for (let i = 0; i < n; i++) {
      const i2 = (i + 1) % n;
      faces.push([front[i], back[i], back[i2], front[i2]]);
    }
    this._push(verts, faces, mat);
  }

  // Round disc lying in the XZ plane, facing -Y (signs, medallions).
  discY({ center, radius, thickness = 0.04, mat, sides = 16, phase = 0 }) {
    const [cx, cy, cz] = center;
    const h = thickness / 2;
    const verts = [];
    const f = [];
    const b = [];
    for (let i = 0; i < sides; i++) {
      const a = phase + (i / sides) * Math.PI * 2;
      f.push(verts.length);
      verts.push([cx + Math.cos(a) * radius, cy - h, cz + Math.sin(a) * radius]);
    }
    for (let i = 0; i < sides; i++) {
      const a = phase + (i / sides) * Math.PI * 2;
      b.push(verts.length);
      verts.push([cx + Math.cos(a) * radius, cy + h, cz + Math.sin(a) * radius]);
    }
    const cf = verts.length;
    verts.push([cx, cy - h, cz]);
    const cb = verts.length;
    verts.push([cx, cy + h, cz]);
    const faces = [];
    for (let i = 0; i < sides; i++) {
      const i2 = (i + 1) % sides;
      faces.push([cf, f[i], f[i2]]);
      faces.push([cb, b[i2], b[i]]);
      faces.push([f[i], b[i], b[i2], f[i2]]);
    }
    this._push(verts, faces, mat);
  }

  // Round disc lying in the YZ plane, facing +X.
  discX({ center, radius, thickness = 0.04, mat, sides = 16, phase = 0 }) {
    const [cx, cy, cz] = center;
    const h = thickness / 2;
    const verts = [];
    const f = [];
    const b = [];
    for (let i = 0; i < sides; i++) {
      const a = phase + (i / sides) * Math.PI * 2;
      f.push(verts.length);
      verts.push([cx + h, cy + Math.cos(a) * radius, cz + Math.sin(a) * radius]);
    }
    for (let i = 0; i < sides; i++) {
      const a = phase + (i / sides) * Math.PI * 2;
      b.push(verts.length);
      verts.push([cx - h, cy + Math.cos(a) * radius, cz + Math.sin(a) * radius]);
    }
    const cf = verts.length;
    verts.push([cx + h, cy, cz]);
    const cb = verts.length;
    verts.push([cx - h, cy, cz]);
    const faces = [];
    for (let i = 0; i < sides; i++) {
      const i2 = (i + 1) % sides;
      faces.push([cf, f[i2], f[i]]);
      faces.push([cb, b[i], b[i2]]);
      faces.push([f[i], b[i], b[i2], f[i2]]);
    }
    this._push(verts, faces, mat);
  }

  // Create the Blender mesh + object for everything collected so far.
  // Materials are looked up by name from bpy.data (create them first).
  build(name) {
    const me = D.meshes.new(name);
    me.from_pydata(this.verts, [], this.faces);
    me.update();
    for (const matName of this.matNames) {
      const mat = D.materials.get(matName);
      if (!mat) throw new Error('Material not created before build: ' + matName);
      me.materials.append(mat);
    }
    if (me.polygons.length !== this.faces.length) {
      throw new Error('from_pydata produced ' + me.polygons.length + ' faces, expected ' + this.faces.length);
    }
    for (let i = 0; i < this.faces.length; i++) me.polygons[i].material_index = this.faceMats[i];
    me.update();
    const ob = D.objects.new(name, me);
    C.scene.collection.objects.link(ob);
    return ob;
  }
}
