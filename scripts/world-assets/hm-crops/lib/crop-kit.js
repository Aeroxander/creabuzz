// Shared procedural plant-building helpers for the HM crop stages.
//
// Pure geometry: every function appends to a MeshBuilder (see ./geo.js) using
// absolute Blender coordinates in metres (+Z up, soil line at z = 0) and
// deterministic PRNG seeds. No external assets, no textures.
//
// Geometry budget notes (flat-shaded, exported as triangles):
//   leaf card (segments 5)      18 tris
//   ico subdiv 0 / subdiv 1     20 / 80 tris
//   tube (sides 5, both caps)   20 tris ; open-ended segment 10 tris
//   cupped petal                4 tris
//   soil mound + 3 pebbles      ~156 tris
import { rng } from './geo.js';

export const TAU = Math.PI * 2;
export const lerp = (a, b, t) => a + (b - a) * t;

// ------------------------------------------------------------------ soil ----

// Low tilled-earth mound centred on the stage origin, with a few pebbles on the
// shoulder. Returns the mound top height. base stays at z = 0.
export function addMound(b, { radius = 0.26, height = 0.055, seed = 1, pebbles = 3 } = {}) {
  b.lathe({
    profile: [
      [radius, 0],
      [radius * 0.88, height * 0.36],
      [radius * 0.6, height * 0.78],
      [radius * 0.26, height],
      [0, height * 1.03],
    ],
    sides: 12,
    mats: ['HM_SoilDark', 'HM_Soil', 'HM_Soil', 'HM_SoilLight'],
    jitter: 0.05,
    seed: seed + 1,
    phase: 0.2,
    capBottom: true,
  });
  const rnd = rng(seed + 99);
  for (let i = 0; i < pebbles; i++) {
    const a = (i / Math.max(1, pebbles)) * TAU + 0.35 + rnd() * 0.5;
    const d = radius * (0.74 + rnd() * 0.12);
    const s = 0.02 + rnd() * 0.014;
    b.ico({
      center: [Math.cos(a) * d, Math.sin(a) * d, height * 0.72 + s * 0.3],
      radius: s,
      scale: [1.25, 0.9, 0.62],
      yaw: a,
      mat: i % 2 === 0 ? 'HM_Pebble' : 'HM_PebbleWarm',
      subdiv: 0,
      jitter: 0.16,
      seed: seed + 20 + i,
    });
  }
  return height * 1.03;
}

// --------------------------------------------------------------- foliage ----

// One arching leaf card attached at (x, y, z), growing towards `yaw`.
export function leafAt(b, { x = 0, y = 0, z = 0, yaw = 0, length = 0.3, width = 0.1, elevation = 1.0, curl = 0.9, fold = 0.18, segments = 5, mat = 'HM_Leaf' }) {
  b.leaf({ origin: [x, y, z], yaw, elevation, curl, length, width, fold, segments, mat });
}

// A full rosette of arching leaves around (originX, originY, baseZ). Every
// `outerEvery`-th leaf is shorter, lower and uses `outerMat` if given.
export function rosette(b, {
  x = 0,
  y = 0,
  z = 0,
  count = 6,
  yaw0 = 0.35,
  length = 0.3,
  width = 0.1,
  elevation = 1.2,
  curl = 0.9,
  fold = 0.18,
  segments = 5,
  mats = ['HM_Leaf'],
  outerMat = null,
  seed = 1,
  outerEvery = 3,
  outerScale = 0.86,
  outerDrop = 0.2,
  r0 = 0.02,
  jitter = 0.16,
} = {}) {
  const rnd = rng(seed);
  const matList = Array.isArray(mats) ? mats : [mats];
  for (let i = 0; i < count; i++) {
    const outer = outerEvery > 0 && i % outerEvery === outerEvery - 1;
    const yaw = yaw0 + (i / count) * TAU + (rnd() - 0.5) * 0.22;
    const len = length * (outer ? outerScale : 1) * (1 - jitter / 2 + rnd() * jitter);
    const wid = width * (outer ? 0.92 : 1) * (1 - jitter / 2 + rnd() * jitter);
    const elev = elevation - (outer ? outerDrop : 0) + (rnd() - 0.5) * 0.1;
    const curlJ = curl * (0.94 + rnd() * 0.12);
    const mat = outer && outerMat ? outerMat : matList[i % matList.length];
    const rr = r0 * (0.55 + rnd() * 0.9);
    b.leaf({
      origin: [x + Math.cos(yaw) * rr, y + Math.sin(yaw) * rr, z],
      yaw,
      elevation: elev,
      curl: curlJ,
      length: len,
      width: wid,
      fold,
      segments,
      mat,
    });
  }
}

// A frond of `cards` narrow leaf cards fanning from one point (carrot greens).
export function frond(b, { x = 0, y = 0, z = 0, yaw = 0, length = 0.4, width = 0.035, elevation = 1.3, curl = 0.75, cards = 3, spread = 0.3, mat = 'HM_Leaf', matSide = null, segments = 4, seed = 1 }) {
  const rnd = rng(seed);
  for (let i = 0; i < cards; i++) {
    const t = cards === 1 ? 0 : i / (cards - 1); // 0..1
    const off = (t - 0.5) * 2; // -1..1
    const y2 = yaw + off * spread + (rnd() - 0.5) * 0.08;
    const len = length * (0.74 + 0.26 * (1 - Math.abs(off))) * (0.92 + rnd() * 0.16);
    b.leaf({
      origin: [x + Math.cos(yaw) * 0.012 * i, y + Math.sin(yaw) * 0.012 * i, z],
      yaw: y2,
      elevation: elevation + 0.12 * Math.abs(off) + (rnd() - 0.5) * 0.08,
      curl: curl * (0.92 + rnd() * 0.16),
      length: len,
      width: width * (0.86 + 0.14 * (1 - Math.abs(off))),
      fold: 0.2,
      segments,
      mat: i === 1 && matSide ? matSide : mat,
    });
  }
}

// Pinnate compound leaf (potato, tomato): one main leaflet card plus small
// lateral leaflets placed along the rachis, so the silhouette reads as compound
// rather than as a plain rosette. Adds (1 + 2 * pairs) leaf cards.
export function compoundLeaf(b, {
  x = 0,
  y = 0,
  z = 0,
  yaw = 0,
  length = 0.2,
  width = 0.09,
  elevation = 0.9,
  curl = 0.85,
  fold = 0.2,
  segments = 5,
  mat = 'HM_Leaf',
  matSide = 'HM_LeafLight',
  pairs = 2,
  sideScale = 0.46,
  sideYaw = 1.0,
  sideElev = 0.2,
  seed = 1,
} = {}) {
  const rnd = rng(seed);
  b.leaf({ origin: [x, y, z], yaw, elevation, curl, length, width, fold, segments, mat });
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  for (let p = 0; p < pairs; p++) {
    const t = pairs === 1 ? 0.5 : 0.34 + (p / (pairs - 1)) * 0.34;
    const hd = (length * (Math.sin(elevation) - Math.sin(elevation - curl * t))) / curl;
    const rise = (length * (Math.cos(elevation - curl * t) - Math.cos(elevation))) / curl;
    const px = x + c * hd;
    const py = y + s * hd;
    const pz = z + rise;
    for (const side of [-1, 1]) {
      const ly = yaw + side * (sideYaw + (rnd() - 0.5) * 0.15);
      const ll = length * sideScale * (0.92 + rnd() * 0.16);
      b.leaf({
        origin: [px, py, pz],
        yaw: ly,
        elevation: Math.max(0.15, elevation - curl * t + sideElev + (rnd() - 0.5) * 0.1),
        curl: curl * 0.9,
        length: ll,
        width: width * 0.72,
        fold,
        segments: 3,
        mat: side < 0 ? matSide : mat,
      });
    }
  }
}

// ---------------------------------------------------------------- stems -----

// Tapered polyline tube (2+ points). Only the two extreme ends get caps.
export function bentTube(b, points, { rA = 0.015, rB = 0.008, sides = 5, mat = 'HM_Stem', phase = 0, capStart = true, capEnd = true } = {}) {
  const n = points.length - 1;
  for (let i = 0; i < n; i++) {
    const t0 = i / n;
    const t1 = (i + 1) / n;
    b.tube({
      a: points[i],
      b: points[i + 1],
      rA: lerp(rA, rB, t0),
      rB: lerp(rA, rB, t1),
      sides,
      mat,
      phase,
      capStart: capStart && i === 0,
      capEnd: capEnd && i === n - 1,
    });
  }
}

// Simple vertical-ish main stem from (x, y, z0) up to height with a gentle bend.
export function stalk(b, { x = 0, y = 0, z0 = 0.04, height = 0.5, rA = 0.02, rB = 0.011, sway = 0.04, sides = 6, mat = 'HM_Stem', seed = 1 }) {
  const rnd = rng(seed);
  const pts = [];
  const steps = 3;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push([x + (rnd() - 0.5) * sway * t * 2, y + (rnd() - 0.5) * sway * t * 2, z0 + height * t]);
  }
  bentTube(b, pts, { rA, rB, sides, mat, capStart: false, capEnd: true });
  return pts[pts.length - 1];
}

// ------------------------------------------------------------------ fruit ---

// General low-poly surface of revolution with optional lobes (pumpkin ribs,
// bell-pepper lobes) and per-face materials (pineapple diamond eyes, pumpkin
// ribs, pepper facet tones). `profile` is [[rFrac, zFrac], ...] bottom -> top,
// scaled by R horizontally and H vertically, with the base pole at (x, y, z).
// Returns the top z. Pole-to-pole bands are skipped (split them into two blobs).
export function blob(b, {
  x = 0,
  y = 0,
  z = 0,
  R = 0.1,
  H = 0.2,
  profile,
  sides = 10,
  phase = 0,
  lobes = 0,
  lobeAmp = 0,
  lobePhase = 0,
  mats = 'HM_Leaf',
  matFn = null,
  jitter = 0,
  seed = 1,
  capBottom = false,
  capTop = false,
}) {
  const rnd = rng(seed);
  const rings = [];
  const verts = [];
  for (let j = 0; j < profile.length; j++) {
    const [rf, zf] = profile[j];
    if (rf <= 1e-9) {
      rings.push({ pole: verts.length });
      verts.push([x, y, z + H * zf]);
    } else {
      const idx = [];
      for (let i = 0; i < sides; i++) {
        const a = phase + (i / sides) * TAU;
        const lobed = lobes ? 1 + lobeAmp * Math.cos(lobes * a + lobePhase) : 1;
        const jit = jitter ? 1 + (rnd() - 0.5) * 2 * jitter : 1;
        const rr = R * rf * lobed * jit;
        idx.push(verts.length);
        verts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr, z + H * zf]);
      }
      rings.push({ ring: idx });
    }
  }
  const matFor = (band, col, ring) => {
    if (matFn) return matFn(band, col, ring);
    return Array.isArray(mats) ? mats[Math.min(band, mats.length - 1)] : mats;
  };
  const faces = [];
  const fm = [];
  for (let j = 0; j < profile.length - 1; j++) {
    const a = rings[j];
    const c = rings[j + 1];
    if (a.ring && c.ring) {
      for (let i = 0; i < sides; i++) {
        const i2 = (i + 1) % sides;
        faces.push([a.ring[i], a.ring[i2], c.ring[i2], c.ring[i]]);
        fm.push(matFor(j, i, 'band'));
      }
    } else if (a.ring && c.pole !== undefined) {
      for (let i = 0; i < sides; i++) {
        faces.push([a.ring[i], a.ring[(i + 1) % sides], c.pole]);
        fm.push(matFor(j, i, 'top'));
      }
    } else if (a.pole !== undefined && c.ring) {
      for (let i = 0; i < sides; i++) {
        faces.push([a.pole, c.ring[(i + 1) % sides], c.ring[i]]);
        fm.push(matFor(j, i, 'bottom'));
      }
    }
  }
  if (capBottom && rings[0].ring) {
    const center = verts.length;
    verts.push([x, y, z + H * profile[0][1]]);
    for (let i = 0; i < sides; i++) {
      faces.push([center, rings[0].ring[(i + 1) % sides], rings[0].ring[i]]);
      fm.push(matFor(0, i, 'cap'));
    }
  }
  const last = rings.length - 1;
  if (capTop && rings[last].ring) {
    const center = verts.length;
    verts.push([x, y, z + H * profile[last][1]]);
    for (let i = 0; i < sides; i++) {
      faces.push([center, rings[last].ring[i], rings[last].ring[(i + 1) % sides]]);
      fm.push(matFor(last - 1, i, 'cap'));
    }
  }
  b._pushMixed(verts, faces, fm);
  return z + H * profile[profile.length - 1][1];
}

// Rounded fruit / berry ball (ico subdiv 1 = 80 tris by default).
export function ball(b, { x = 0, y = 0, z = 0, radius = 0.07, mat = 'HM_Tomato', scale = [1, 1, 1], yaw = 0, subdiv = 1, jitter = 0.03, seed = 1 }) {
  b.ico({ center: [x, y, z], radius, mat, scale, yaw, subdiv, jitter, seed });
}

// ----------------------------------------------------------------- blossom --

// One cupped petal card growing from `origin` towards `yaw`, lifted by `tilt`
// radians. 4 triangles, visible from both sides (materials are double-sided).
export function petal(b, { origin, yaw = 0, tilt = 0.45, length = 0.06, width = 0.03, mat = 'HM_FlowerWhite', cup = 0.012, tipLift = 0 }) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  const P = (along, lateral, lift) => {
    const ax = along * ct;
    const az = along * st + lift;
    return [origin[0] + ax * c - lateral * s, origin[1] + ax * s + lateral * c, origin[2] + az];
  };
  const l = length;
  const w = width / 2;
  const verts = [
    P(0, 0, 0),
    P(l * 0.55, -w, cup),
    P(l * 0.55, 0, cup + 0.006),
    P(l * 0.55, w, cup),
    P(l, 0, tipLift),
  ];
  const faces = [
    [0, 1, 2],
    [0, 2, 3],
    [1, 4, 2],
    [2, 4, 3],
  ];
  b._push(verts, faces, mat);
}

// Open flower facing up/out: `petals` cupped petals around a small ico centre.
export function flower(b, {
  x = 0,
  y = 0,
  z = 0,
  radius = 0.055,
  petals = 5,
  petalMat = 'HM_FlowerWhite',
  centerMat = 'HM_FlowerCenter',
  yaw = 0,
  tilt = 0.5,
  cup = 0.012,
  seed = 1,
  petalWidth = 0.52,
  centerRadius = 0.016,
  centerScale = [1, 1, 0.7],
} = {}) {
  const rnd = rng(seed);
  for (let i = 0; i < petals; i++) {
    petal(b, {
      origin: [x, y, z + 0.002],
      yaw: yaw + (i / petals) * TAU + (rnd() - 0.5) * 0.12,
      tilt: tilt + (rnd() - 0.5) * 0.08,
      length: radius * (0.9 + rnd() * 0.2),
      width: radius * petalWidth * (0.9 + rnd() * 0.2),
      mat: petalMat,
      cup,
    });
  }
  b.ico({ center: [x, y, z + radius * 0.18], radius: centerRadius, scale: centerScale, mat: centerMat, subdiv: 0 });
}

// Star of small down-curving sepals around the top of a fruit (tomato, eggplant,
// pepper, strawberry, cucumber). 4 tris per sepal.
export function calyx(b, { x = 0, y = 0, z = 0, radius = 0.045, points = 5, mat = 'HM_Leaf', droop = 0.3, width = 0.5, yaw = 0, seed = 1 }) {
  const rnd = rng(seed);
  for (let i = 0; i < points; i++) {
    petal(b, {
      origin: [x, y, z - 0.002],
      yaw: yaw + (i / points) * TAU + (rnd() - 0.5) * 0.15,
      tilt: -droop + (rnd() - 0.5) * 0.1,
      length: radius * (0.9 + rnd() * 0.2),
      width: radius * width * (0.9 + rnd() * 0.2),
      mat,
      cup: -0.004,
      tipLift: -0.008,
    });
  }
}

// Tiny nodule used for strawberry seeds, potato eyes and fruit speckles.
export function speck(b, { x, y, z, radius = 0.005, mat = 'HM_StrawberrySeed', scale = [1, 1, 0.6], yaw = 0, seed = 1 }) {
  b.ico({ center: [x, y, z], radius, mat, scale, yaw, subdiv: 0, jitter: 0.12, seed });
}

export { rng };
