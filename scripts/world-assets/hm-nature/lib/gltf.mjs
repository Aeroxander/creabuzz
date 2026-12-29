// Original procedural low-poly glTF 2.0 builder for the HM nature pack.
//
// Pure JavaScript (Node ESM), no runtime dependencies and no Baku/Blender
// requirement: every vertex in the generated GLBs comes from the numbers in
// scripts/world-assets/hm-nature/assets.mjs. Baku is used only for optional
// preview renders (preview.js / lib/stage.mjs).
//
// Conventions
//   - glTF space: +Y up, right-handed, metres. The origin of every asset is the
//     centre of its base (min Y is snapped to exactly 0 by ground()).
//   - Shading is either smooth (shared, explicit normals) or flat (per-face
//     normals). Geometry is welded per material by (position, normal, colour)
//     so smooth lobes share vertices while flat facets stay crisp.
//   - Colour: every material carries a *bright* baseColorFactor and every
//     vertex carries COLOR_0, used as a linear tint relative to that base
//     (values are clamped to 0..1 so the Khronos validator accepts them). A
//     viewer that ignores COLOR_0 therefore still sees the pleasant base
//     colour instead of white, while a compliant viewer sees the full
//     hue/value gradient. Authoring passes sRGB hex targets in the asset file;
//     _ratio() converts them to linear multipliers against the material base.
//   - No textures, images, UVs, skins or animations. One node, one mesh with
//     one primitive per material.

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// ---------------------------------------------------------------- colour ----

export function hexToLinear(hex) {
  const h = String(hex).replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) throw new Error(`hexToLinear: expected #RRGGBB, got ${hex}`);
  const out = [];
  for (let i = 0; i < 3; i++) {
    const c = parseInt(h.slice(i * 2, i * 2 + 2), 16) / 255;
    out.push(c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  }
  return out;
}

// Mix two colours (sRGB hex or linear triples) in linear space.
export function mix(a, b, t) {
  const la = typeof a === 'string' ? hexToLinear(a) : a;
  const lb = typeof b === 'string' ? hexToLinear(b) : b;
  const u = Math.min(1, Math.max(0, t));
  return [la[0] + (lb[0] - la[0]) * u, la[1] + (lb[1] - la[1]) * u, la[2] + (lb[2] - la[2]) * u];
}

export function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function smoothstep(t) {
  const u = clamp01(t);
  return u * u * (3 - 2 * u);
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

// ---------------------------------------------------------------- vectors ----

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scaleV = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const length = (a) => Math.sqrt(dot(a, a));
function normalize(a) {
  const l = length(a);
  if (l < 1e-12) throw new Error('normalize: zero-length vector');
  return [a[0] / l, a[1] / l, a[2] / l];
}
function rotY(v, a) {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}
function faceNormal(a, b, c) {
  const n = cross(sub(b, a), sub(c, a));
  const l = length(n);
  if (l < 1e-10) {
    throw new Error(`degenerate triangle at ${JSON.stringify(a)} ${JSON.stringify(b)} ${JSON.stringify(c)}`);
  }
  return [n[0] / l, n[1] / l, n[2] / l];
}
function centroid(a, b, c) {
  return [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
}

const round4 = (v) => Math.round(v * 1e4) / 1e4;
const roundKey = (v, q) => Math.round(v / q) * q;

// --------------------------------------------------------------- builder ----

export class Builder {
  constructor() {
    this.materials = new Map();
    this.buckets = new Map();
    this.order = [];
  }

  // Register a material. `hex` is the bright base colour; all vertex tints are
  // ratios against it and must not exceed 1.
  material(name, hex, { roughness = 0.85, metallic = 0, doubleSided = false } = {}) {
    if (this.materials.has(name)) throw new Error(`material already defined: ${name}`);
    this.materials.set(name, {
      name,
      hex,
      base: hexToLinear(hex),
      roughness,
      metallic,
      doubleSided,
    });
    return this;
  }

  _bucket(mat) {
    if (!this.materials.has(mat)) throw new Error(`unknown material: ${mat}`);
    let b = this.buckets.get(mat);
    if (!b) {
      b = { positions: [], normals: [], colors: [], indices: [], lookup: new Map() };
      this.buckets.set(mat, b);
    }
    return b;
  }

  // Convert a target (hex string, linear triple, or function returning one)
  // into a linear vertex-colour multiplier against the material base.
  _ratio(mat, target) {
    const m = this.materials.get(mat);
    if (!m) throw new Error(`unknown material: ${mat}`);
    const lin = typeof target === 'string' ? hexToLinear(target) : target;
    if (!Array.isArray(lin) || lin.length !== 3) throw new Error(`bad colour target for ${mat}`);
    const out = [1, 1, 1, 1];
    for (let i = 0; i < 3; i++) {
      const r = lin[i] / m.base[i];
      if (!Number.isFinite(r)) throw new Error(`bad colour ratio for ${mat}`);
      if (r > 1.002) {
        throw new Error(
          `tint ${i} for ${mat} exceeds material base ${m.hex} (ratio ${r.toFixed(3)}); choose a brighter base or darker target`,
        );
      }
      out[i] = clamp01(r);
    }
    return out;
  }

  // Resolve a per-vertex colour spec (single target or callback) to a ratio.
  _vc(mat, spec, pos, normal, info) {
    if (spec === undefined) return [1, 1, 1, 1];
    const target = typeof spec === 'function' ? spec(pos, normal, info) : spec;
    return this._ratio(mat, target);
  }

  _pushVertex(bucket, p, n, c) {
    const key =
      `${roundKey(p[0], 1e-4)},${roundKey(p[1], 1e-4)},${roundKey(p[2], 1e-4)}|` +
      `${roundKey(n[0], 1e-3)},${roundKey(n[1], 1e-3)},${roundKey(n[2], 1e-3)}|` +
      `${roundKey(c[0], 1e-3)},${roundKey(c[1], 1e-3)},${roundKey(c[2], 1e-3)},${roundKey(c[3], 1e-3)}`;
    const existing = bucket.lookup.get(key);
    if (existing !== undefined) return existing;
    const index = bucket.positions.length;
    bucket.positions.push(p);
    bucket.normals.push(n);
    bucket.colors.push(c);
    bucket.lookup.set(key, index);
    return index;
  }

  // Low-level triangle. `normals` and `colors` are optional per-vertex arrays
  // of 3 ([normal, normal, normal] / [ratio, ratio, ratio]); otherwise the
  // face normal and `color` are used.
  _tri(mat, a, b, c, { normals, colors, color } = {}) {
    const bucket = this._bucket(mat);
    const fn = faceNormal(a, b, c);
    const ns = normals ?? [fn, fn, fn];
    const cs = colors ?? [this._vc(mat, color, a, fn), this._vc(mat, color, b, fn), this._vc(mat, color, c, fn)];
    const ia = this._pushVertex(bucket, a, ns[0], cs[0]);
    const ib = this._pushVertex(bucket, b, ns[1], cs[1]);
    const ic = this._pushVertex(bucket, c, ns[2], cs[2]);
    if (ia === ib || ib === ic || ia === ic) throw new Error(`collapsed triangle in ${mat}`);
    bucket.indices.push(ia, ib, ic);
  }

  // ------------------------------------------------------------------ ico ----
  // Low-poly truncated-by-subdivision icosphere: subdiv 0 = 20 tris, 1 = 80,
  // 2 = 320. `scale` stretches it per axis, `jitter` pushes vertices radially,
  // `clipBelow`/`clipAbove` flatten world-Y extrema (used for the rock base).
  ico({
    center = [0, 0, 0],
    radius = 1,
    scale = [1, 1, 1],
    subdiv = 1,
    jitter = 0,
    seed = 1,
    yaw = 0,
    mat,
    smooth = true,
    color,
    faceColor,
    clipBelow,
    clipAbove,
  }) {
    if (![0, 1, 2].includes(subdiv)) throw new Error('ico subdiv must be 0, 1 or 2');
    const t = (1 + Math.sqrt(5)) / 2;
    const baseVerts = [
      [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
      [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
      [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
    ].map((v) => normalize(v));
    let verts = baseVerts;
    let faces = [
      [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
      [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
      [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
    ];
    for (let s = 0; s < subdiv; s++) {
      const cache = new Map();
      const midpoint = (ia, ib) => {
        const key = ia < ib ? `${ia}:${ib}` : `${ib}:${ia}`;
        if (cache.has(key)) return cache.get(key);
        const v = normalize([
          (verts[ia][0] + verts[ib][0]) / 2,
          (verts[ia][1] + verts[ib][1]) / 2,
          (verts[ia][2] + verts[ib][2]) / 2,
        ]);
        verts.push(v);
        cache.set(key, verts.length - 1);
        return verts.length - 1;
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
    const world = verts.map((v) => {
      const jr = 1 + (jitter ? (rnd() * 2 - 1) * jitter : 0);
      const local = rotY([v[0] * radius * jr * scale[0], v[1] * radius * jr * scale[1], v[2] * radius * jr * scale[2]], yaw);
      const p = [center[0] + local[0], center[1] + local[1], center[2] + local[2]];
      if (clipBelow !== undefined && p[1] < clipBelow) p[1] = clipBelow;
      if (clipAbove !== undefined && p[1] > clipAbove) p[1] = clipAbove;
      return p;
    });
    // Ellipsoid normal of the un-jittered unit sphere, rotated with the mesh.
    const smoothN = verts.map((v) => rotY(normalize([v[0] / scale[0], v[1] / scale[1], v[2] / scale[2]]), yaw));

    for (let fi = 0; fi < faces.length; fi++) {
      let [ia, ib, ic] = faces[fi];
      let a = world[ia];
      let b = world[ib];
      let c = world[ic];
      let fn = faceNormal(a, b, c);
      const mid = centroid(a, b, c);
      const outward = [mid[0] - center[0], mid[1] - center[1], mid[2] - center[2]];
      if (dot(fn, outward) < 0) {
        // Defensive: keep winding outward for every face.
        [ib, ic] = [ic, ib];
        b = world[ib];
        c = world[ic];
        fn = faceNormal(a, b, c);
      }
      if (smooth) {
        let nA = smoothN[ia];
        let nB = smoothN[ib];
        let nC = smoothN[ic];
        if (dot(fn, add(add(nA, nB), nC)) < 0) {
          [nB, nC] = [nC, nB];
        }
        const cA = this._vc(mat, color, a, nA);
        const cB = this._vc(mat, color, b, nB);
        const cC = this._vc(mat, color, c, nC);
        this._tri(mat, a, b, c, { normals: [nA, nB, nC], colors: [cA, cB, cC] });
      } else {
        const col = faceColor
          ? this._ratio(mat, faceColor({ centroid: mid, normal: fn, index: fi }))
          : this._vc(mat, color, mid, fn);
        this._tri(mat, a, b, c, { normals: [fn, fn, fn], colors: [col, col, col] });
      }
    }
  }

  // ---------------------------------------------------------------- octa ----
  // Faceted octahedron (8 tris): flower centres, buds and mushroom spots.
  octa({ center = [0, 0, 0], radius = 1, scale = [1, 1, 1], yaw = 0, mat, color, faceColor }) {
    const dirs = [
      [1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0], [0, -1, 0], [0, 0, -1],
    ];
    const world = dirs.map((d) => {
      const local = rotY([d[0] * radius * scale[0], d[1] * radius * scale[1], d[2] * radius * scale[2]], yaw);
      return [center[0] + local[0], center[1] + local[1], center[2] + local[2]];
    });
    const faces = [
      [0, 1, 2], [1, 3, 2], [3, 4, 2], [4, 0, 2],
      [1, 0, 5], [3, 1, 5], [4, 3, 5], [0, 4, 5],
    ];
    for (let fi = 0; fi < faces.length; fi++) {
      let [ia, ib, ic] = faces[fi];
      let a = world[ia];
      let b = world[ib];
      let c = world[ic];
      let fn = faceNormal(a, b, c);
      const mid = centroid(a, b, c);
      if (dot(fn, [mid[0] - center[0], mid[1] - center[1], mid[2] - center[2]]) < 0) {
        [ib, ic] = [ic, ib];
        b = world[ib];
        c = world[ic];
        fn = faceNormal(a, b, c);
      }
      const col = faceColor ? this._ratio(mat, faceColor({ centroid: mid, normal: fn, index: fi })) : this._vc(mat, color, mid, fn);
      this._tri(mat, [a, b, c][0], [a, b, c][1], [a, b, c][2], { normals: [fn, fn, fn], colors: [col, col, col] });
    }
  }

  // --------------------------------------------------------------- lathe ----
  // Surface of revolution around +Y through `base`. `profile` is [[radius, y]]
  // from bottom to top; radius 0 is a pole, and the profile may first sweep
  // outward/downward (e.g. a mushroom underside) before rising over the top.
  lathe({
    base = [0, 0, 0],
    profile,
    sides = 12,
    mat,
    phase = 0,
    jitter = 0,
    seed = 1,
    smooth = true,
    color,
    colorFn,
    scallop,
    capBottom = false,
    capTop = false,
  }) {
    if (!Array.isArray(profile) || profile.length < 2) throw new Error('lathe needs at least two profile points');
    const rnd = rng(seed);
    const rings = [];
    for (let j = 0; j < profile.length; j++) {
      const [r, y] = profile[j];
      if (r <= 1e-9) {
        const p = [base[0], base[1] + y, base[2]];
        let ny = 1;
        if (j === 0) ny = -1;
        const n = [0, ny, 0];
        rings.push({ pole: true, p, n, c: this._vc(mat, colorFn ?? color, p, n, { ring: j, angle: 0 }) });
        continue;
      }
      const jPrev = Math.max(0, j - 1);
      const jNext = Math.min(profile.length - 1, j + 1);
      const dr = profile[jNext][0] - profile[jPrev][0];
      const dy = profile[jNext][1] - profile[jPrev][1];
      const nl = Math.sqrt(dr * dr + dy * dy) || 1;
      const nr = dy / nl;
      const ny = -dr / nl;
      const ring = { p: [], n: [], c: [], a: [] };
      for (let i = 0; i < sides; i++) {
        const a = phase + (i / sides) * Math.PI * 2;
        let rr = r;
        if (scallop && j < (scallop.rings ?? 2)) {
          rr *= 1 + (scallop.amp ?? 0) * Math.sin((scallop.count ?? 5) * a + phase + (scallop.phase ?? 0));
        }
        if (jitter) rr *= 1 + (rnd() * 2 - 1) * jitter;
        const p = [base[0] + Math.cos(a) * rr, base[1] + y, base[2] + Math.sin(a) * rr];
        const n = [Math.cos(a) * nr, ny, Math.sin(a) * nr];
        ring.p.push(p);
        ring.n.push(n);
        ring.c.push(this._vc(mat, colorFn ?? color, p, n, { ring: j, angle: a }));
        ring.a.push(a);
      }
      rings.push(ring);
    }

    // Helper for one triangle with explicit per-vertex normals/colours.
    const triSmooth = (ringA, iA, ringB, iB, ringC, iC, poleNormals, poleColors) => {
      // We pass vertices as arrays to stay uniform: [p, n, c].
      const V = [
        ringA.pole ? { p: ringA.p, n: poleNormals ?? ringA.n, c: poleColors ?? ringA.c } : { p: ringA.p[iA], n: ringA.n[iA], c: ringA.c[iA] },
        ringB.pole ? { p: ringB.p, n: poleNormals ?? ringB.n, c: poleColors ?? ringB.c } : { p: ringB.p[iB], n: ringB.n[iB], c: ringB.c[iB] },
        ringC.pole ? { p: ringC.p, n: poleNormals ?? ringC.n, c: poleColors ?? ringC.c } : { p: ringC.p[iC], n: ringC.n[iC], c: ringC.c[iC] },
      ];
      if (smooth) {
        this._tri(mat, V[0].p, V[1].p, V[2].p, {
          normals: [V[0].n, V[1].n, V[2].n],
          colors: [V[0].c, V[1].c, V[2].c],
        });
      } else {
        const fn = faceNormal(V[0].p, V[1].p, V[2].p);
        const mid = centroid(V[0].p, V[1].p, V[2].p);
        const col = this._vc(mat, colorFn ?? color, mid, fn);
        this._tri(mat, V[0].p, V[1].p, V[2].p, { normals: [fn, fn, fn], colors: [col, col, col] });
      }
    };

    for (let j = 0; j < rings.length - 1; j++) {
      const lo = rings[j];
      const hi = rings[j + 1];
      for (let i = 0; i < sides; i++) {
        const i2 = (i + 1) % sides;
        if (!lo.pole && !hi.pole) {
          // Quad: lower_i, upper_i, upper_i2, lower_i2 (outward winding).
          triSmooth(lo, i, hi, i, hi, i2);
          triSmooth(lo, i, hi, i2, lo, i2);
        } else if (!lo.pole && hi.pole) {
          // Ring below, pole above: lower_i, pole, lower_i2.
          const pn = [0, 1, 0];
          triSmooth(lo, i, hi, 0, lo, i2, pn, this._vc(mat, colorFn ?? color, hi.p, pn));
        } else if (lo.pole && !hi.pole) {
          // Pole below, ring above: pole, upper_i, upper_i2.
          const pn = [0, -1, 0];
          triSmooth(lo, 0, hi, i, hi, i2, pn, this._vc(mat, colorFn ?? color, lo.p, pn));
        }
      }
    }

    if (capBottom && !rings[0].pole) {
      const lo = rings[0];
      const centerP = [base[0], base[1] + profile[0][1], base[2]];
      const n = [0, -1, 0];
      const col = this._vc(mat, colorFn ?? color, centerP, n);
      const prevSmooth = smooth;
      // Flat cap fan, regardless of the body shading mode.
      const capSmooth = prevSmooth;
      void capSmooth;
      for (let i = 0; i < sides; i++) {
        const i2 = (i + 1) % sides;
        this._tri(mat, centerP, lo.p[i], lo.p[i2], { normals: [n, n, n], colors: [col, col, col] });
      }
    }
    if (capTop && !rings[rings.length - 1].pole) {
      const hi = rings[rings.length - 1];
      const centerP = [base[0], base[1] + profile[profile.length - 1][1], base[2]];
      const n = [0, 1, 0];
      const col = this._vc(mat, colorFn ?? color, centerP, n);
      for (let i = 0; i < sides; i++) {
        const i2 = (i + 1) % sides;
        this._tri(mat, centerP, hi.p[i2], hi.p[i], { normals: [n, n, n], colors: [col, col, col] });
      }
    }
  }

  // ---------------------------------------------------------------- tube ----
  // Tapered cylinder between two points; smooth radial normals. Optional caps.
  tube({
    a,
    b,
    rA,
    rB = rA,
    sides = 6,
    mat,
    phase = 0,
    smooth = true,
    color,
    colorA,
    colorB,
    colorFn,
    capStart = false,
    capEnd = false,
  }) {
    const axisVec = sub(b, a);
    const len = length(axisVec);
    if (len < 1e-6) throw new Error('tube endpoints coincide');
    const axis = scaleV(axisVec, 1 / len);
    const h = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = normalize(cross(axis, h));
    const v = cross(axis, u);
    const mkRing = (center, radius, t) => {
      const ring = { p: [], n: [], c: [] };
      for (let i = 0; i < sides; i++) {
        const ang = phase + (i / sides) * Math.PI * 2;
        const radial = add(scaleV(u, Math.cos(ang)), scaleV(v, Math.sin(ang)));
        const p = add(center, scaleV(radial, radius));
        const target = colorFn ?? (colorA !== undefined || colorB !== undefined
          ? mix(colorA ?? colorB ?? color, colorB ?? colorA ?? color, t)
          : color);
        ring.p.push(p);
        ring.n.push(radial);
        ring.c.push(this._vc(mat, target, p, radial));
      }
      return ring;
    };
    const A = mkRing(a, rA, 0);
    const B = mkRing(b, rB, 1);
    for (let i = 0; i < sides; i++) {
      const i2 = (i + 1) % sides;
      if (smooth) {
        this._tri(mat, A.p[i], A.p[i2], B.p[i2], {
          normals: [A.n[i], A.n[i2], B.n[i2]],
          colors: [A.c[i], A.c[i2], B.c[i2]],
        });
        this._tri(mat, A.p[i], B.p[i2], B.p[i], {
          normals: [A.n[i], B.n[i2], B.n[i]],
          colors: [A.c[i], B.c[i2], B.c[i]],
        });
      } else {
        for (const [p0, p1, p2] of [
          [A.p[i], A.p[i2], B.p[i2]],
          [A.p[i], B.p[i2], B.p[i]],
        ]) {
          const fn = faceNormal(p0, p1, p2);
          const mid = centroid(p0, p1, p2);
          const col = this._vc(mat, colorFn ?? color, mid, fn);
          this._tri(mat, p0, p1, p2, { normals: [fn, fn, fn], colors: [col, col, col] });
        }
      }
    }
    if (capStart) {
      const n = scaleV(axis, -1);
      const col = this._vc(mat, colorFn ?? color, a, n);
      for (let i = 0; i < sides; i++) {
        const i2 = (i + 1) % sides;
        this._tri(mat, a, A.p[i2], A.p[i], { normals: [n, n, n], colors: [col, col, col] });
      }
    }
    if (capEnd) {
      const n = axis;
      const col = this._vc(mat, colorFn ?? color, b, n);
      for (let i = 0; i < sides; i++) {
        const i2 = (i + 1) % sides;
        this._tri(mat, b, B.p[i], B.p[i2], { normals: [n, n, n], colors: [col, col, col] });
      }
    }
  }

  // -------------------------------------------------------------- ribbon ----
  // A curved grass blade or leaf. The spine starts at `origin` (y = 0 at the
  // ground), grows at `elevation` radians above horizontal along `yaw`, and
  // droops by `droop` radians over its length. `width` is the half-width at
  // the widest point. Flat faceted normals, per-vertex colour gradient.
  ribbon({
    origin = [0, 0, 0],
    yaw = 0,
    elevation = 1.25,
    droop = 0.85,
    length = 0.4,
    width = 0.03,
    segments = 3,
    mat,
    colorBase,
    colorTip,
    colorFn,
    shape = 'grass',
  }) {
    if (!Number.isInteger(segments) || segments < 2) throw new Error('ribbon segments must be >= 2');
    const fwd = [Math.cos(yaw), 0, Math.sin(yaw)];
    const side = [-Math.sin(yaw), 0, Math.cos(yaw)];
    // Spine in (forward, up) coordinates: spine[i] at t = i / segments.
    const spine = [];
    let x = 0;
    let y = 0;
    const ds = length / segments;
    for (let i = 0; i <= segments; i++) {
      spine.push([x, y]);
      const ang = elevation - droop * ((i + 0.5) / segments);
      x += Math.cos(ang) * ds;
      y += Math.sin(ang) * ds;
    }
    const halfWidth = (t) => {
      if (t >= 1) return 0;
      if (shape === 'leaf') return width * Math.sin(Math.PI * (0.13 + 0.87 * t));
      return width * (0.58 + 0.42 * Math.sin(Math.PI * t));
    };
    const targetAt = (t) =>
      colorFn ? colorFn(t) : mix(colorBase ?? colorTip ?? '#7FBF4D', colorTip ?? colorBase ?? '#A8D565', smoothstep(t));
    const ring = (i) => {
      const t = i / segments;
      const [sf, su] = spine[i];
      const w = halfWidth(t);
      const center = add(origin, add(scaleV(fwd, sf), [0, su, 0]));
      const L = add(center, scaleV(side, -w));
      const R = add(center, scaleV(side, w));
      return { t, L, R, colorTarget: targetAt(t) };
    };
    const rings = [];
    for (let i = 0; i < segments; i++) rings.push(ring(i));
    const tipT = 1;
    const tip = add(origin, add(scaleV(fwd, spine[segments][0]), [0, spine[segments][1], 0]));
    const tipColor = this._vc(mat, targetAt(tipT), tip, [0, 1, 0]);

    for (let i = 0; i < rings.length; i++) {
      const cur = rings[i];
      if (i < rings.length - 1) {
        const nxt = rings[i + 1];
        const cL0 = this._vc(mat, cur.colorTarget, cur.L, [0, 1, 0]);
        const cR0 = this._vc(mat, cur.colorTarget, cur.R, [0, 1, 0]);
        const cL1 = this._vc(mat, nxt.colorTarget, nxt.L, [0, 1, 0]);
        const cR1 = this._vc(mat, nxt.colorTarget, nxt.R, [0, 1, 0]);
        // Quad (L0, R0, R1, L1) -> two flat tris, upward-biased normals.
        for (const [a, b, c, ca, cb, cc] of [
          [cur.L, cur.R, nxt.R, cL0, cR0, cR1],
          [cur.L, nxt.R, nxt.L, cL0, cR1, cL1],
        ]) {
          const fn = faceNormal(a, b, c);
          this._tri(mat, a, b, c, { normals: [fn, fn, fn], colors: [ca, cb, cc] });
        }
      } else {
        const cL = this._vc(mat, cur.colorTarget, cur.L, [0, 1, 0]);
        const cR = this._vc(mat, cur.colorTarget, cur.R, [0, 1, 0]);
        const fn = faceNormal(cur.L, cur.R, tip);
        this._tri(mat, cur.L, cur.R, tip, { normals: [fn, fn, fn], colors: [cL, cR, tipColor] });
      }
    }
  }

  // ------------------------------------------------------------------ misc ----

  // Snap the lowest vertex to exactly y = 0 and return the applied offset.
  ground() {
    let minY = Infinity;
    for (const b of this.buckets.values()) for (const p of b.positions) if (p[1] < minY) minY = p[1];
    if (!Number.isFinite(minY)) throw new Error('ground(): no geometry');
    const dy = -minY;
    if (dy !== 0) for (const b of this.buckets.values()) for (const p of b.positions) p[1] += dy;
    return dy;
  }

  bounds() {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    let footprintRadius = 0;
    for (const b of this.buckets.values()) {
      for (const p of b.positions) {
        for (let i = 0; i < 3; i++) {
          if (p[i] < min[i]) min[i] = p[i];
          if (p[i] > max[i]) max[i] = p[i];
        }
        footprintRadius = Math.max(footprintRadius, Math.hypot(p[0], p[2]));
      }
    }
    if (!Number.isFinite(min[0])) throw new Error('bounds(): no geometry');
    return { min, max, footprintRadius };
  }

  // Build the GLB. Returns { glb, stats } and does not touch disk.
  toGlb({ name, title = name, extras = {} } = {}) {
    if (!name) throw new Error('toGlb needs a name');
    const used = [];
    for (const [matName] of this.materials) {
      const b = this.buckets.get(matName);
      if (b && b.indices.length > 0) used.push(matName);
    }
    if (used.length === 0) throw new Error('toGlb: no geometry');
    for (const [matName, b] of this.buckets) {
      if (b.indices.length > 0 && !used.includes(matName)) throw new Error(`internal: bucket ${matName} not used`);
    }
    const chunks = [];
    let byteLength = 0;
    const bufferViews = [];
    const accessors = [];
    const addView = (typed, target) => {
      const pad = (4 - (byteLength % 4)) % 4;
      if (pad) {
        chunks.push(Buffer.alloc(pad));
        byteLength += pad;
      }
      const view = { buffer: 0, byteOffset: byteLength, byteLength: typed.byteLength };
      if (target) view.target = target;
      bufferViews.push(view);
      chunks.push(Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength));
      byteLength += typed.byteLength;
      return bufferViews.length - 1;
    };
    const addAccessor = (typed, { componentType, type, count, target, min, max }) => {
      const view = addView(typed, target);
      const acc = { bufferView: view, componentType, type, count };
      if (min) acc.min = min;
      if (max) acc.max = max;
      accessors.push(acc);
      return accessors.length - 1;
    };

    const primitives = [];
    const materialIndex = new Map(used.map((m, i) => [m, i]));
    let triangles = 0;
    let vertices = 0;
    let indicesTotal = 0;
    for (const matName of used) {
      const b = this.buckets.get(matName);
      const vc = b.positions.length;
      const positions = new Float32Array(vc * 3);
      const normals = new Float32Array(vc * 3);
      const colors = new Float32Array(vc * 4);
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      // Exact Float32 extrema: the accessor min/max must bound the stored data.
      for (let i = 0; i < vc; i++) {
        for (let k = 0; k < 3; k++) {
          const p = b.positions[i][k];
          const n = b.normals[i][k];
          if (!Number.isFinite(p) || !Number.isFinite(n)) throw new Error(`non-finite vertex in ${matName}`);
          positions[i * 3 + k] = p;
          normals[i * 3 + k] = n;
        }
        for (let k = 0; k < 4; k++) colors[i * 4 + k] = b.colors[i][k];
      }
      for (let i = 0; i < vc * 3; i++) {
        const axis = i % 3;
        const p = positions[i];
        if (p < min[axis]) min[axis] = p;
        if (p > max[axis]) max[axis] = p;
      }
      const posAcc = addAccessor(positions, {
        componentType: 5126, type: 'VEC3', count: vc, target: 34962,
        min: [...min], max: [...max],
      });
      const nrmAcc = addAccessor(normals, { componentType: 5126, type: 'VEC3', count: vc, target: 34962 });
      const colAcc = addAccessor(colors, { componentType: 5126, type: 'VEC4', count: vc, target: 34962 });
      const idx = vc <= 65535 ? new Uint16Array(b.indices) : new Uint32Array(b.indices);
      const idxAcc = addAccessor(idx, {
        componentType: vc <= 65535 ? 5123 : 5125, type: 'SCALAR', count: idx.length, target: 34963,
      });
      primitives.push({
        attributes: { POSITION: posAcc, NORMAL: nrmAcc, COLOR_0: colAcc },
        indices: idxAcc,
        material: materialIndex.get(matName),
        mode: 4,
      });
      triangles += idx.length / 3;
      vertices += vc;
      indicesTotal += idx.length;
    }

    const materials = used.map((matName) => {
      const m = this.materials.get(matName);
      return {
        name: m.name,
        doubleSided: m.doubleSided,
        pbrMetallicRoughness: {
          baseColorFactor: [...m.base.map((v) => Math.round(v * 1e6) / 1e6), 1],
          metallicFactor: m.metallic,
          roughnessFactor: m.roughness,
        },
      };
    });

    const paddedLength = (byteLength + 3) & ~3;
    if (paddedLength !== byteLength) {
      chunks.push(Buffer.alloc(paddedLength - byteLength));
      byteLength = paddedLength;
    }
    const bin = Buffer.concat(chunks, byteLength);

    const gltf = {
      asset: {
        version: '2.0',
        generator: 'Creaton HM nature pack — scripts/world-assets/hm-nature (original procedural glTF 2.0, pure Node)',
        extras: {
          title,
          original: true,
          license: 'CC0-1.0',
          provenance: 'Original procedural geometry generated for Creaton. No third-party models, textures or copyrighted assets.',
          ...extras,
        },
      },
      scene: 0,
      scenes: [{ name, nodes: [0] }],
      nodes: [{ name, mesh: 0 }],
      meshes: [{ name, primitives }],
      materials,
      accessors,
      bufferViews,
      buffers: [{ byteLength: bin.length }],
    };

    const jsonBytes = Buffer.from(JSON.stringify(gltf), 'utf8');
    const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
    const jsonChunk = Buffer.concat([jsonBytes, Buffer.alloc(jsonPad, 0x20)]);
    const header = Buffer.alloc(12);
    header.write('glTF', 0, 'ascii');
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + bin.length, 8);
    const jsonHeader = Buffer.alloc(8);
    jsonHeader.writeUInt32LE(jsonChunk.length, 0);
    jsonHeader.writeUInt32LE(0x4e4f534a, 4);
    const binHeader = Buffer.alloc(8);
    binHeader.writeUInt32LE(bin.length, 0);
    binHeader.writeUInt32LE(0x004e4942, 4);
    const glb = Buffer.concat([header, jsonHeader, jsonChunk, binHeader, bin]);

    const bounds = this.bounds();
    const stats = {
      name,
      triangles,
      vertices,
      indices: indicesTotal,
      primitives: primitives.length,
      materials: used,
      bytes: glb.length,
      sha256: createHash('sha256').update(glb).digest('hex'),
      bounds: {
        min: bounds.min.map(round4),
        max: bounds.max.map(round4),
      },
      dimensions: {
        width: round4(bounds.max[0] - bounds.min[0]),
        height: round4(bounds.max[1] - bounds.min[1]),
        depth: round4(bounds.max[2] - bounds.min[2]),
      },
      footprintRadius: round4(bounds.footprintRadius),
    };
    return { glb, stats, gltf };
  }
}

// Write a builder's GLB and return its statistics.
export function writeGlb(file, builder, opts) {
  const { glb, stats } = builder.toGlb(opts);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, glb);
  return stats;
}
