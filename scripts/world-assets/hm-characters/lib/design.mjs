// lib/design.mjs — shared chibi design helpers: head & face, hair tufts, straw
// hat, newsboy cap, flat cap, torso shape, arms, legs, boots and small
// decorations (bows, daisies, buttons). Every metre/number here is original
// design work for this pack.

import { add, cross, dot, lerp, scale, sub, unit, DEG } from './mesh.mjs';

export const SIDES = [1, -1];
export const sideName = (s) => (s > 0 ? 'L' : 'R');

// --------------------------------------------------------------- head -------
// The head is a chubby superellipse loft; decals are placed analytically on
// the same profile so big eyes, brows, blush, nose and mouth hug the face.
export function headRadii(rig, y) {
  const t = (y - rig.headCY) / rig.headRY;
  const k = Math.max(0, 1 - t * t);
  const f = Math.pow(k, 0.45);
  return { rx: rig.headRX * f, rz: rig.headRZ * f };
}

export function faceBasis(rig, x, y, lift = 0) {
  const { rx, rz } = headRadii(rig, y);
  const q = Math.min(0.995, Math.abs(x) / Math.max(1e-6, rx));
  const z = rz * Math.sqrt(Math.max(0, 1 - q * q));
  const n = unit([x / (rx * rx), (0.8 * (y - rig.headCY)) / (rig.headRY * rig.headRY), z / (rz * rz)]);
  const u = unit(cross([0, 1, 0], n));
  const v = cross(n, u);
  return { center: add([x, y, z], scale(n, lift)), n, u, v };
}

export function buildHeadBase(b, M, rig, opts = {}) {
  const cy = rig.headCY;
  const RY = rig.headRY;
  const RX = rig.headRX;
  const RZ = rig.headRZ;
  const S = RX / 0.215;
  const ts = [-0.965, -0.86, -0.72, -0.55, -0.34, -0.1, 0.14, 0.38, 0.6, 0.78, 0.9, 0.965];
  const rings = ts.map((t) => {
    const f = Math.pow(Math.max(0, 1 - t * t), 0.45);
    return { y: cy + t * RY, rx: RX * f, rz: RZ * f };
  });
  b.addLoftY({ mat: M.skin, joint: 'Head', rings, sides: 16, phase: Math.PI / 16 });

  // Ears (slightly outboard of the skull so they peek past short hair).
  for (const s of SIDES) {
    b.addOval({ mat: M.skin, joint: 'Head', center: [s * (RX + 0.004), cy - 0.012, -0.008], radii: [0.028, 0.054, 0.04], rot: [0, 0, s * -8], segments: 8, bands: 4 });
    b.addOval({ mat: M.skinShade, joint: 'Head', center: [s * (RX + 0.022), cy - 0.012, 0.004], radii: [0.01, 0.03, 0.022], rot: [0, 0, s * -8], segments: 6, bands: 3 });
  }

  // Neck, skinned to the head so it follows head tilts and hides under the chin.
  b.addTube({ mat: M.skin, joint: 'Head', a: [0, rig.headPivotY - 0.05, 0.004], b: [0, cy - RY + 0.035, 0.006], rA: 0.072, rB: 0.062, sides: 10 });

  const eyeX = 0.083 * S;
  const eyeY = cy + 0.012 * S;
  const eyeW = 0.034 * S;
  const eyeH = 0.05 * S;
  const browOuter = opts.browOuter ?? 0.043 * S;
  const browInner = opts.browInner ?? 0.032 * S;
  const browLift = opts.browLift ?? 0.058 * S;
  const browA0 = opts.browA0 ?? 28;
  const browA1 = opts.browA1 ?? 152;
  const eyeScale = opts.eyeScale ?? 1;

  // Eyes: dark outline, coloured iris, pupil, two highlights. Flat discs in the
  // face tangent plane read as crisp cartoon eyes even at 12 m.
  for (const s of SIDES) {
    const c = faceBasis(rig, s * eyeX, eyeY, 0.006);
    const disc = (mat, offN, dx, dy, ru, rv, sides) =>
      b.addDisc({
        mat,
        joint: 'Head',
        center: add(c.center, add(scale(c.n, offN), add(scale(c.u, dx), scale(c.v, dy)))),
        u: c.u,
        v: c.v,
        ru,
        rv,
        sides,
      });
    disc(M.eye, 0, 0, 0, eyeW * eyeScale, eyeH * eyeScale, 16);
    disc(M.iris, 0.0012, 0, -0.002 * S, 0.026 * S * eyeScale, 0.0385 * S * eyeScale, 14);
    // Warm lower iris crescent (a slightly smaller iris shifted down shows as a
    // brighter pool in the bottom of the eye).
    disc(M.eye, 0.0022, 0, -0.008 * S, 0.0145 * S * eyeScale, 0.024 * S * eyeScale, 12);
    disc(M.eyeShine, 0.0034, -0.0115 * S, 0.0185 * S, 0.0115 * S, 0.0145 * S, 10);
    disc(M.eyeShine, 0.0034, 0.0095 * S, -0.016 * S, 0.0055 * S, 0.0065 * S, 8);
  }

  // Brows (arched ribbons; Bram gets a bushier pair through the options).
  for (const s of SIDES) {
    const c = faceBasis(rig, s * eyeX, eyeY + browLift, 0.007);
    b.addArcBand({ mat: M.brow, joint: 'Head', center: c.center, u: c.u, v: c.v, rOuter: browOuter, rInner: browInner, a0: browA0, a1: browA1, segments: 8 });
  }

  // Blush ovals.
  for (const s of SIDES) {
    const c = faceBasis(rig, s * (eyeX + 0.066 * S), eyeY - 0.058 * S, 0.005);
    b.addDisc({ mat: M.blush, joint: 'Head', center: c.center, u: c.u, v: c.v, ru: 0.038 * S, rv: 0.021 * S, sides: 12 });
  }

  // Button nose.
  {
    const c = faceBasis(rig, 0, eyeY - 0.042 * S, 0.004);
    b.addOvalAxes({ mat: M.skinShade, joint: 'Head', center: c.center, axes: [c.u, c.v, c.n], radii: [0.017 * S, 0.012 * S, 0.016 * S], segments: 8, bands: 4 });
  }

  // Mouth.
  {
    const c = faceBasis(rig, 0, eyeY - 0.087 * S, 0.006);
    if (opts.mouth === 'open') {
      b.addDisc({ mat: M.mouth, joint: 'Head', center: c.center, u: c.u, v: c.v, ru: 0.034 * S, rv: 0.026 * S, sides: 14 });
      const tongue = add(c.center, add(scale(c.n, 0.0012), scale(c.v, -0.0105 * S)));
      b.addDisc({ mat: M.blush, joint: 'Head', center: tongue, u: c.u, v: c.v, ru: 0.021 * S, rv: 0.011 * S, sides: 12 });
      const teeth = add(c.center, add(scale(c.n, 0.0014), scale(c.v, 0.016 * S)));
      b.addDisc({ mat: M.eyeShine, joint: 'Head', center: teeth, u: c.u, v: c.v, ru: 0.022 * S, rv: 0.0055 * S, sides: 10 });
    } else {
      b.addArcBand({ mat: M.mouth, joint: 'Head', center: c.center, u: c.u, v: c.v, rOuter: 0.038 * S, rInner: 0.0285 * S, a0: 206, a1: 334, segments: 8 });
    }
  }

  // Freckles (Pip).
  if (opts.freckles) {
    for (const s of SIDES) {
      for (const [dx, dy, rr] of [[0.052, -0.008, 0.0055], [0.075, -0.02, 0.006], [0.038, -0.028, 0.0048]]) {
        const c = faceBasis(rig, s * (eyeX + dx), eyeY - 0.03 + dy, 0.0055);
        b.addDisc({ mat: M.freckle, joint: 'Head', center: c.center, u: c.u, v: c.v, ru: rr * S, rv: rr * S, sides: 8 });
      }
    }
  }
  return { S, eyeX, eyeY };
}

// Hair tuft hugging the forehead: base at (x, y), tip pointing with `tilt`
// (negative tilt makes a tuft on the +X side hang toward the centre).
export function hairTuft(b, M, rig, { x, y, rx = 0.05, ry = 0.07, rz = 0.032, tilt = 0, lift = 0.02, mat = 'hair', segments = 9, bands = 5, tipRef = 0.8 }) {
  // Anchor the tuft's depth at its TIP height (below the centre): the forehead
  // bulges forward as it descends, so a tuft centred on the upper skull would
  // otherwise sink into the face and lose its visible lower half. With the tip
  // anchored on the lower forehead the upper half tucks under the hat/hair cap
  // while the tip hangs cleanly in front of the brow line.
  const refY = Math.max(rig.headCY - rig.headRY * 0.9, y - ry * tipRef);
  const { rx: hrx } = headRadii(rig, refY);
  const cx = Math.max(-hrx * 0.92, Math.min(hrx * 0.92, x));
  const c = faceBasis(rig, cx, refY, lift);
  b.addOval({ mat: M[mat], joint: 'Head', center: [x, y, c.center[2]], radii: [rx, ry, rz], rot: [0, 0, tilt], segments, bands });
}

// A chunky chibi hair mass at the back/sides of the skull.
export function hairMass(b, M, rig, { center, radii, rot = [0, 0, 0], mat = 'hair', segments = 14, bands = 6 }) {
  b.addOval({ mat: M[mat], joint: 'Head', center, radii, rot, segments, bands });
}

// ------------------------------------------------------------ decorations ---
export function addDaisy(b, M, { joint, center, u, v, n, radius = 0.05, petals = 6, petalMat = 'flowerPetal', centerMat = 'flowerCenter', thick = 0.011 }) {
  for (let i = 0; i < petals; i++) {
    const a = (i / petals) * Math.PI * 2 + 0.26;
    const dir = add(scale(u, Math.cos(a)), scale(v, Math.sin(a)));
    const perp = add(scale(u, -Math.sin(a)), scale(v, Math.cos(a)));
    const c = add(center, scale(dir, radius * 0.58));
    b.addOvalAxes({ mat: M[petalMat], joint, center: c, axes: [dir, perp, n], radii: [radius * 0.52, radius * 0.36, thick], segments: 8, bands: 4 });
  }
  b.addOvalAxes({ mat: M[centerMat], joint, center: add(center, scale(n, 0.006)), axes: [u, v, n], radii: [radius * 0.32, radius * 0.32, thick * 1.2], segments: 9, bands: 4 });
}

export function addLeaf(b, M, { joint, center, u, v, n, length = 0.05, width = 0.026, mat = 'leaf', thick = 0.009 }) {
  b.addOvalAxes({ mat: M[mat], joint, center, axes: [u, v, n], radii: [length, width, thick], segments: 8, bands: 4 });
}

export function addButton(b, M, { joint, center, u, v, n, radius = 0.017, mat = 'brass', thick = 0.009 }) {
  b.addOvalAxes({ mat: M[mat], joint, center, axes: [u, v, n], radii: [radius, radius, thick], segments: 10, bands: 3 });
}

// Ribbon bow: two loops, a knot and two tails, built in a tangent frame.
export function addBow(b, M, { joint, center, u, v, n, mat = 'ribbon', size = 1, tails = true, tailLength = 0.07 }) {
  const loopLen = 0.04 * size;
  const loopH = 0.027 * size;
  const loopD = 0.012 * size;
  for (const s of [-1, 1]) {
    const dirT = unit(add(scale(u, 1), scale(v, 0.34 * s)));
    const dirU = unit(add(scale(u, -0.34 * s), scale(v, 1)));
    const c = add(center, add(scale(u, s * loopLen * 0.86), scale(v, 0.004 * s)));
    b.addOvalAxes({ mat: M[mat], joint, center: c, axes: [dirT, dirU, n], radii: [loopLen, loopH, loopD], segments: 9, bands: 4 });
    if (tails) {
      const tc = add(center, add(scale(u, s * loopLen * 0.4), scale(v, -tailLength * 0.62)));
      const tDir = unit(add(scale(u, s * 0.42), scale(v, -1)));
      const tPerp = unit(add(scale(u, s * 1), scale(v, 0.42)));
      b.addOvalAxes({ mat: M[mat], joint, center: tc, axes: [tDir, tPerp, n], radii: [(tailLength * 0.62) + loopH * 0.4, loopH * 0.55, loopD * 0.85], segments: 8, bands: 4 });
    }
  }
  b.addOvalAxes({ mat: M[mat], joint, center: add(center, scale(n, 0.006)), axes: [u, v, n], radii: [0.018 * size, 0.022 * size, 0.016 * size], segments: 9, bands: 4 });
}

// ------------------------------------------------------------------ hats ----
// Wide drooping straw hat (farmer, Wren): a single lathed solid for the brim +
// crown, a ribbon band, and either a back bow or a band daisy.
export function buildStrawHat(b, M, rig, opts) {
  const { baseY, topY, crownR, brimR, droop } = opts;
  const cr = crownR;
  const thick = 0.016;
  const br = brimR;
  const profile = [
    { r: 0, y: topY },
    { r: cr * 0.4, y: topY - 0.012 },
    { r: cr * 0.78, y: topY - 0.05 },
    { r: cr * 0.96, y: topY - 0.1 },
    { r: cr, y: baseY + 0.035 },
    { r: cr + 0.004, y: baseY },
    { r: cr + (br - cr) * 0.45, y: baseY - droop * 0.3 },
    { r: cr + (br - cr) * 0.82, y: baseY - droop * 0.72 },
    { r: br, y: baseY - droop },
    { r: br, y: baseY - droop - thick },
    { r: cr + (br - cr) * 0.82, y: baseY - droop * 0.72 - thick },
    { r: cr + (br - cr) * 0.45, y: baseY - droop * 0.3 - thick },
    { r: cr + 0.004, y: baseY - thick },
    { r: 0, y: baseY - thick },
  ];
  const mats = [M.straw, M.straw, M.straw, M.straw, M.straw, M.straw, M.straw, M.straw, M.strawShade, M.strawShade, M.strawShade, M.strawShade, M.strawShade];
  b.addRevolve({ joint: 'Head', profile, mats, sides: 20, phase: Math.PI / 20 });

  const bandH = opts.bandH ?? 0.042;
  const bandY = baseY + 0.012;
  b.addLoftY({
    joint: 'Head',
    mat: M[opts.bandMat ?? 'hatBand'],
    rings: [
      { y: bandY, rx: cr + 0.009, rz: cr + 0.009 },
      { y: bandY + bandH, rx: cr * 0.972 + 0.009, rz: cr * 0.972 + 0.009 },
    ],
    sides: 20,
    phase: Math.PI / 20,
    capBottom: false,
    capTop: false,
  });

  // A darker woven ring near the crown top for extra straw texture.
  b.addLoftY({
    joint: 'Head',
    mat: M.strawShade,
    rings: [
      { y: topY - 0.105, rx: cr * 0.955 + 0.005, rz: cr * 0.955 + 0.005 },
      { y: topY - 0.088, rx: cr * 0.968 + 0.005, rz: cr * 0.968 + 0.005 },
    ],
    sides: 20,
    phase: Math.PI / 20,
    capBottom: false,
    capTop: false,
  });

  const bandMid = bandY + bandH * 0.5;
  const rMid = cr + 0.016;
  if (opts.bow) {
    const a = opts.bow.angle * DEG;
    const n = [Math.sin(a), 0, Math.cos(a)];
    const u = [Math.cos(a), 0, -Math.sin(a)];
    const v = [0, 1, 0];
    addBow(b, M, { joint: 'Head', center: add([Math.sin(a) * rMid, bandMid, Math.cos(a) * rMid], scale(n, 0.012)), u, v, n, mat: opts.bow.mat ?? 'ribbon', size: opts.bow.size ?? 1.0, tails: true, tailLength: 0.085 });
  }
  if (opts.daisy) {
    const a = opts.daisy.angle * DEG;
    const n = [Math.sin(a), 0, Math.cos(a)];
    const u = [Math.cos(a), 0, -Math.sin(a)];
    const v = [0, 1, 0];
    const c = [Math.sin(a) * (rMid + 0.006), bandMid + (opts.daisy.lift ?? 0.0), Math.cos(a) * (rMid + 0.006)];
    addDaisy(b, M, { joint: 'Head', center: c, u, v, n, radius: opts.daisy.radius ?? 0.055, petals: opts.daisy.petals ?? 6, petalMat: opts.daisy.petalMat ?? 'flowerPetal', centerMat: opts.daisy.centerMat ?? 'flowerCenter' });
    // Two leaves tucked under the flower.
    for (const s of [-1, 1]) {
      const lDir = unit(add(scale(u, s * 0.9), scale(v, -0.55)));
      const lPerp = unit(add(scale(u, s * 0.55), scale(v, 0.9)));
      addLeaf(b, M, { joint: 'Head', center: add(c, add(scale(lDir, 0.062), add(scale(n, -0.002), scale(v, -0.022)))), u: lDir, v: lPerp, n, length: 0.036, width: 0.02, mat: 'leaf' });
    }
  }
}

// Puffy newsboy / baker cap with a forward peak and top button (Pip).
export function buildNewsboyCap(b, M, rig, { baseY, baseRX, baseRZ }) {
  const rings = [
    { y: baseY, rx: baseRX, rz: baseRZ },
    { y: baseY + 0.03, rx: baseRX + 0.016, rz: baseRZ + 0.016 },
    { y: baseY + 0.07, rx: baseRX * 0.95, rz: baseRZ * 0.95 },
    { y: baseY + 0.1, rx: baseRX * 0.6, rz: baseRZ * 0.6 },
    { y: baseY + 0.113, rx: baseRX * 0.2, rz: baseRZ * 0.2 },
  ];
  b.addLoftY({ mat: M.cap, joint: 'Head', rings, sides: 18, phase: Math.PI / 18, capBottom: false, capTop: true });
  // Teal ribbon band around the base.
  b.addLoftY({
    mat: M.capBand,
    joint: 'Head',
    rings: [
      // Clearly proud of the dome so the ribbon reads at 12 m.
      { y: baseY + 0.004, rx: baseRX + 0.014, rz: baseRZ + 0.014 },
      { y: baseY + 0.038, rx: baseRX + 0.03, rz: baseRZ + 0.03 },
    ],
    sides: 18,
    phase: Math.PI / 18,
    capBottom: false,
    capTop: false,
  });
  const topY = baseY + 0.118;
  addButton(b, M, { joint: 'Head', center: [0, topY, 0], u: [1, 0, 0], v: [0, 0, 1], n: [0, 1, 0], radius: 0.022, mat: 'brass', thick: 0.01 });
  // Forward peak, tilted down a little.
  const fwd = unit([0, -0.2, 1]);
  const up = unit([0, 0.98, 0.2]);
  b.addOvalAxes({ mat: M.capShade, joint: 'Head', center: [0, baseY + 0.004, baseRZ * 0.68], axes: [[1, 0, 0], fwd, up], radii: [0.158, 0.105, 0.014], segments: 16, bands: 4 });
  return { topY };
}

// Soft tweed flat cap with a short peak and button (Bram).
export function buildFlatCap(b, M, rig, { baseY, baseRX, baseRZ }) {
  const rings = [
    { y: baseY, rx: baseRX, rz: baseRZ },
    { y: baseY + 0.046, rx: baseRX + 0.024, rz: baseRZ + 0.024 },
    { y: baseY + 0.088, rx: baseRX * 1.0, rz: baseRZ * 1.0 },
    { y: baseY + 0.108, rx: baseRX * 0.62, rz: baseRZ * 0.62 },
    { y: baseY + 0.118, rx: baseRX * 0.22, rz: baseRZ * 0.22 },
  ];
  b.addLoftY({ mat: M.cap, joint: 'Head', rings, sides: 18, phase: Math.PI / 18, capBottom: false, capTop: true });
  b.addLoftY({
    mat: M.capBand,
    joint: 'Head',
    rings: [
      // Proud of the tweed dome so the hat band reads at 12 m.
      { y: baseY + 0.003, rx: baseRX + 0.013, rz: baseRZ + 0.013 },
      { y: baseY + 0.04, rx: baseRX + 0.032, rz: baseRZ + 0.032 },
    ],
    sides: 18,
    phase: Math.PI / 18,
    capBottom: false,
    capTop: false,
  });
  const topY = baseY + 0.124;
  addButton(b, M, { joint: 'Head', center: [0, topY, 0], u: [1, 0, 0], v: [0, 0, 1], n: [0, 1, 0], radius: 0.022, mat: 'brass', thick: 0.01 });
  const fwd = unit([0, -0.16, 1]);
  const up = unit([0, 0.987, 0.16]);
  b.addOvalAxes({ mat: M.capShade, joint: 'Head', center: [0, baseY + 0.012, baseRZ * 0.62], axes: [[1, 0, 0], fwd, up], radii: [0.168, 0.108, 0.019], segments: 16, bands: 4 });
  return { topY };
}

// ------------------------------------------------------------------ torso ---
// One shared chibi torso profile, scaled per character (wide/deep). The bands
// are material-mapped by each design; joints follow the y height so bends at
// Spine/Chest stay attached.
export function torsoShape(rig, wide = 1, deep = 1) {
  const H = rig.hipsY;
  const S = rig.spineY;
  const C = rig.chestY;
  const Sh = rig.shoulderY;
  const P = rig.headPivotY;
  const raw = [
    [H - 0.075, 0.152, 0.121],
    [H - 0.03, 0.176, 0.138],
    [H + 0.02, 0.18, 0.14],
    [(H + S) / 2 + 0.02, 0.17, 0.132],
    [S + 0.025, 0.172, 0.134],
    [(S + C) / 2, 0.178, 0.138],
    [C + 0.01, 0.188, 0.146],
    [C + 0.06, 0.19, 0.146],
    [Sh + 0.03, 0.125, 0.105],
    [P - 0.008, 0.064, 0.064],
  ];
  const rings = raw.map(([y, rx, rz]) => ({ y, rx: rx * wide, rz: rz * deep }));
  const radiiAt = (y) => {
    if (y <= rings[0].y) return { rx: rings[0].rx, rz: rings[0].rz, y: rings[0].y };
    if (y >= rings[rings.length - 1].y) return { rx: rings[rings.length - 1].rx, rz: rings[rings.length - 1].rz, y: rings[rings.length - 1].y };
    for (let i = 0; i < rings.length - 1; i++) {
      const a = rings[i];
      const c = rings[i + 1];
      if (y >= a.y && y <= c.y) {
        const t = (y - a.y) / (c.y - a.y);
        return { rx: a.rx + (c.rx - a.rx) * t, rz: a.rz + (c.rz - a.rz) * t, y };
      }
    }
    return { rx: rings[0].rx, rz: rings[0].rz, y };
  };
  const surfaceZ = (x, y) => {
    const r = radiiAt(y);
    if (Math.abs(x) >= r.rx) return 0;
    return r.rz * Math.sqrt(1 - (x / r.rx) * (x / r.rx));
  };
  const pointOn = (x, y, pad = 0) => {
    const r = radiiAt(y);
    const q = Math.min(0.998, Math.abs(x) / r.rx);
    const z = r.rz * Math.sqrt(1 - q * q);
    const n = unit([x / (r.rx * r.rx), 0, z / (r.rz * r.rz)]);
    return { p: add([x, y, z], scale(n, pad)), n };
  };
  const bandJoint = (y) => (y < S - 0.012 ? 'Hips' : y < C - 0.012 ? 'Spine' : 'Chest');
  return { ringList: rings, rings, radiiAt, surfaceZ, pointOn, bandJoint, H, S, C, Sh, P };
}

export function buildTorso(b, M, torso, matByBand, { sides = 14, capBottom = true, capTop = true } = {}) {
  const mats = torso.rings.slice(0, -1).map((r, i) => M[typeof matByBand === 'function' ? matByBand(i, r.y, torso.rings[i + 1].y) : matByBand]);
  const joints = torso.rings.slice(0, -1).map((r) => torso.bandJoint(r.y));
  b.addLoftY({ mats, joints, rings: torso.rings, sides, phase: Math.PI / sides, capBottom, capTop });
}

// Curved front/back panel hugging the torso between y0 and y1 (degrees).
export function addBodyPanel(b, M, torso, { mat, joint, y0, y1, halfDeg, pad = 0.012, rows = 3, cols = 7, thickness = 0.012, centerDeg = 0, matInner }) {
  const rr = [];
  for (let i = 0; i < rows; i++) {
    const y = y0 + ((y1 - y0) * i) / (rows - 1);
    const r = torso.radiiAt(y);
    rr.push({ y, rx: r.rx + pad, rz: r.rz + pad });
  }
  const angles = Array.from({ length: cols }, (_, i) => (centerDeg - halfDeg + (2 * halfDeg * i) / (cols - 1)) * DEG);
  b.addPanel({ mat: M[mat], joint, rows: rr, angles, thickness, ...(matInner ? { matInner: M[matInner] } : {}) });
}

// A shoulder strap hugging the torso from the front, over the shoulder, to the
// back. Returns the path used (front first). `widthDir` is X.
export function addShoulderStrap(b, M, torso, { mat, joint, x, width = 0.05, thickness = 0.016, frontY, backY, pad = 0.016 }) {
  const s = Math.sign(x);
  const path = [];
  const top = torso.Sh + 0.052;
  // Keep the front run strictly upward so the ribbon never folds back on itself
  // (characters differ in how close their chest ring is to the shoulder).
  const fy = [frontY];
  for (const y of [torso.C + 0.04, torso.Sh - 0.06, torso.Sh - 0.015, torso.Sh + 0.012]) {
    fy.push(Math.max(y, fy[fy.length - 1] + 0.01));
  }
  for (const y of fy) path.push([s * Math.abs(x), y, Math.max(0.02, torso.surfaceZ(Math.abs(x), y)) + pad]);
  path.push([s * Math.abs(x) * 1.02, top, 0]);
  const by = [...fy].reverse().map((y) => Math.max(y, backY));
  for (const y of by) path.push([s * Math.abs(x), y, -(Math.max(0.02, torso.surfaceZ(Math.abs(x), y)) + pad)]);
  b.addStrap({ mat: M[mat], joint, path, width, thickness, widthDir: [1, 0, 0] });
  return path;
}

// ---------------------------------------------------------------- limbs -----
export function buildArm(b, M, rig, s, opts = {}) {
  const side = sideName(s);
  const upper = `UpperArm.${side}`;
  const fore = `Forearm.${side}`;
  const S = [s * rig.shoulderX, rig.shoulderY, 0];
  const E = [s * rig.elbowX, rig.elbowY, rig.elbowZ];
  const H = [s * rig.handX, rig.handY, rig.handZ];
  const sleeveMat = M[opts.sleeve ?? 'shirt'];
  const cuffMat = M[opts.cuff ?? 'shirtShade'];
  const skinMat = M[opts.skin ?? 'skin'];
  const sr = opts.shoulderR ?? 0.072;
  b.addOval({ mat: sleeveMat, joint: upper, center: [S[0], S[1] + 0.004, S[2]], radii: [sr, sr, sr * 0.94], segments: 10, bands: 5 });
  const t = opts.sleeveT ?? 0.62;
  const rA = opts.sleeveR0 ?? 0.068;
  const rB = opts.sleeveR1 ?? 0.061;
  b.addTube({ mat: sleeveMat, joint: upper, a: S, b: lerp(S, E, t), rA, rB, sides: 10 });
  // Rolled cuff around the sleeve end.
  b.addTube({ mat: cuffMat, joint: upper, a: lerp(S, E, Math.max(0, t - 0.085)), b: lerp(S, E, Math.min(1, t + 0.055)), rA: rB + 0.009, rB: rB + 0.006, sides: 10 });
  // Bare arm from the sleeve to the elbow, elbow ball, forearm and mitten hand.
  b.addTube({ mat: skinMat, joint: upper, a: lerp(S, E, Math.max(0, t - 0.035)), b: E, rA: 0.055, rB: 0.052, sides: 8 });
  b.addOval({ mat: skinMat, joint: fore, center: E, radii: [0.054, 0.054, 0.054], segments: 8, bands: 4 });
  b.addTube({ mat: skinMat, joint: fore, a: E, b: lerp(E, H, 0.75), rA: 0.052, rB: 0.047, sides: 8 });
  b.addOval({ mat: skinMat, joint: fore, center: [H[0], H[1] + 0.003, H[2]], radii: [0.052, 0.064, 0.05], rot: [0, 0, -s * 4], segments: 10, bands: 5 });
  // Thumb pointing forward / inwards.
  b.addOval({ mat: skinMat, joint: fore, center: [H[0] - s * 0.038, H[1] + 0.022, H[2] + 0.03], radii: [0.022, 0.033, 0.023], rot: [0, 0, -s * 22], segments: 8, bands: 4 });
}

// Trouser leg: baggy tube thigh, knee ball, shin tube and a turned cuff.
export function buildTrouserLeg(b, M, rig, s, opts = {}) {
  const side = sideName(s);
  const x = s * rig.thighX;
  const knee = [x, rig.kneeY, rig.kneeZ];
  b.addTube({ mat: M[opts.mat], joint: `Thigh.${side}`, a: [x, rig.hipJointY + 0.015, 0.003], b: knee, rA: opts.thighR0 ?? 0.092, rB: opts.thighR1 ?? 0.078, sides: 10, phase: Math.PI / 10 });
  b.addOval({ mat: M[opts.mat], joint: `Shin.${side}`, center: knee, radii: [opts.kneeR ?? 0.081, opts.kneeR ?? 0.081, opts.kneeR ?? 0.081], segments: 10, bands: 4 });
  // The shin tube runs down inside the boot so the ankle stays filled when the
  // foot joint rotates; the turned cuff sits above the boot top.
  b.addTube({ mat: M[opts.mat], joint: `Shin.${side}`, a: knee, b: [x, opts.shinEndY ?? 0.15, 0.001], rA: opts.shinR0 ?? 0.078, rB: (opts.shinR1 ?? 0.072) - 0.006, sides: 10, phase: Math.PI / 10 });
  if (opts.cuff) {
    const cy0 = opts.cuffBottomY ?? (opts.cuffTopY ?? 0.17) - 0.045;
    const cy1 = opts.cuffTopY ?? 0.17;
    const rr = (opts.shinR1 ?? 0.072) + 0.011;
    b.addLoftY({
      mat: M[opts.cuff],
      joint: `Shin.${side}`,
      rings: [
        { y: cy0, rx: rr, rz: rr, cx: x, cz: 0.002 },
        { y: cy1, rx: rr + 0.002, rz: rr + 0.002, cx: x, cz: 0.002 },
      ],
      sides: 10,
      phase: Math.PI / 10,
      capBottom: false,
      capTop: false,
    });
  }
}

// A thin triangular cloth patch facing roughly +Z (V-necks, kerchief tips).
export function triPrism(b, mat, joint, p0, p1, p2, thickness = 0.012, backMat) {
  let n = unit(cross(sub(p1, p0), sub(p2, p0)));
  if (n[2] < 0) n = scale(n, -1);
  b.addPrism({ mat, joint, pts: [p0, p1, p2], thickness, normal: n, ...(backMat ? { backMat } : {}) });
}

// Bare leg (Wren): skin thigh and shin with a knee ball.
export function buildBareLeg(b, M, rig, s, opts = {}) {
  const side = sideName(s);
  const x = s * rig.thighX;
  const knee = [x, rig.kneeY, rig.kneeZ];
  b.addTube({ mat: M.skin, joint: `Thigh.${side}`, a: [x, rig.hipJointY + 0.01, 0.003], b: knee, rA: opts.thighR0 ?? 0.074, rB: opts.thighR1 ?? 0.062, sides: 10, phase: Math.PI / 10 });
  b.addOval({ mat: M.skin, joint: `Shin.${side}`, center: knee, radii: [opts.kneeR ?? 0.061, opts.kneeR ?? 0.061, opts.kneeR ?? 0.061], segments: 10, bands: 4 });
  b.addTube({ mat: M.skin, joint: `Shin.${side}`, a: knee, b: [x, opts.ankleTopY ?? 0.19, 0.001], rA: opts.shinR0 ?? 0.058, rB: opts.shinR1 ?? 0.05, sides: 10, phase: Math.PI / 10 });
}

// Boots / shoes, all skinned to Foot and resting exactly on y = 0.
// styles: 'work' (chunky farmer boots), 'ankle' (Wren's buttoned ankle boots),
// 'shoe' (Pip's buckled shoes), 'tall' (Bram's tall cuffed boots).
export function buildBootFoot(b, M, rig, s, style, mats) {
  const side = sideName(s);
  const joint = `Foot.${side}`;
  const x = s * rig.thighX;
  const sole = rig.sole;
  const halfLen = (sole.toeZ - sole.heelZ) / 2;
  const cz = (sole.toeZ + sole.heelZ) / 2;
  const boot = M[mats.boot];
  const cuff = M[mats.cuff];
  const soleM = M[mats.sole];
  const brass = M.brass;
  const soleH = style === 'ankle' ? 0.026 : style === 'shoe' ? 0.03 : 0.038;
  const fade = 0.006;
  b.addLoftY({
    joint,
    mats: [soleM, boot],
    rings: [
      { y: 0, rx: sole.halfW, rz: halfLen, cz },
      { y: soleH * 0.68, rx: sole.halfW + 0.004, rz: halfLen + 0.003, cz },
      { y: soleH, rx: sole.halfW - fade, rz: halfLen - fade, cz },
    ],
    sides: 14,
    phase: Math.PI / 14,
  });
  const toeC = [x, soleH + 0.036, sole.toeZ - 0.08];
  b.addOval({ mat: boot, joint, center: toeC, radii: [sole.halfW - 0.004, 0.052, 0.093], segments: 12, bands: 5 });
  b.addOval({ mat: boot, joint, center: [x, soleH + 0.038, sole.heelZ + 0.055], radii: [sole.halfW, 0.055, 0.06], segments: 10, bands: 4 });
  b.addOval({ mat: boot, joint, center: [x, soleH + 0.04, cz + 0.01], radii: [sole.halfW + 0.002, 0.058, 0.11], segments: 12, bands: 4 });

  if (style === 'work' || style === 'tall') {
    const top = style === 'tall' ? 0.25 : 0.175;
    b.addLoftY({
      mat: boot,
      joint,
      rings: [
        { y: 0.07, rx: 0.079, rz: 0.1, cx: x, cz: 0.022 },
        { y: 0.13, rx: 0.078, rz: 0.09, cx: x, cz: 0.008 },
        { y: top, rx: 0.081, rz: 0.09, cx: x, cz: 0.003 },
      ],
      sides: 12,
      phase: Math.PI / 12,
      capBottom: false,
    });
    const cuffTop = style === 'tall' ? 0.285 : 0.198;
    const cuffBottom = style === 'tall' ? 0.225 : 0.155;
    b.addLoftY({
      mat: cuff,
      joint,
      rings: [
        { y: cuffBottom, rx: 0.096, rz: 0.1, cx: x, cz: 0.002 },
        { y: cuffTop, rx: 0.099, rz: 0.104, cx: x, cz: 0.002 },
      ],
      sides: 12,
      phase: Math.PI / 12,
    });
    // Toe cap + instep strap with a brass button.
    b.addOval({ mat: cuff, joint, center: [x, soleH + 0.06, sole.toeZ - 0.045], radii: [sole.halfW - 0.014, 0.042, 0.05], segments: 10, bands: 4 });
    b.addOval({ mat: cuff, joint, center: [x, 0.123, 0.075], radii: [0.057, 0.02, 0.024], segments: 8, bands: 4 });
    addButton(b, M, { joint, center: [x + s * 0.045, 0.127, 0.092], u: [0, 0, 1], v: [0, 1, 0], n: [s, 0, 0.15], radius: 0.016, mat: 'brass', thick: 0.01 });
    if (style === 'tall') {
      // Buckled ankle strap.
      b.addLoftY({
        mat: M[mats.leather ?? 'bootCuff'],
        joint,
        rings: [
          { y: 0.185, rx: 0.086, rz: 0.096, cx: x, cz: 0.01 },
          { y: 0.205, rx: 0.086, rz: 0.096, cx: x, cz: 0.01 },
        ],
        sides: 12,
        phase: Math.PI / 12,
        capBottom: false,
        capTop: false,
      });
      addButton(b, M, { joint, center: [x + s * 0.06, 0.195, 0.04], u: [0, 0, 1], v: [0, 1, 0], n: [s, 0, 0.2], radius: 0.017, mat: 'brass', thick: 0.01 });
    }
  } else if (style === 'ankle') {
    b.addLoftY({
      mat: boot,
      joint,
      rings: [
        { y: 0.06, rx: 0.066, rz: 0.082, cx: x, cz: 0.014 },
        { y: 0.12, rx: 0.066, rz: 0.08, cx: x, cz: 0.004 },
        { y: 0.175, rx: 0.07, rz: 0.082, cx: x, cz: 0.002 },
      ],
      sides: 12,
      phase: Math.PI / 12,
      capBottom: false,
    });
    b.addLoftY({
      mat: cuff,
      joint,
      rings: [
        { y: 0.162, rx: 0.08, rz: 0.09, cx: x, cz: 0.002 },
        { y: 0.2, rx: 0.079, rz: 0.088, cx: x, cz: 0.002 },
      ],
      sides: 12,
      phase: Math.PI / 12,
    });
    // Rounded toe cap and a brass ankle button.
    b.addOval({ mat: cuff, joint, center: [x, soleH + 0.055, sole.toeZ - 0.05], radii: [sole.halfW - 0.018, 0.038, 0.046], segments: 10, bands: 4 });
    b.addOval({ mat: cuff, joint, center: [x, 0.105, 0.04], radii: [0.055, 0.016, 0.03], segments: 8, bands: 4 });
    addButton(b, M, { joint, center: [x + s * 0.064, 0.137, 0.03], u: [0, 0, 1], v: [0, 1, 0], n: [s, 0, 0.1], radius: 0.014, mat: 'brass', thick: 0.008 });
  } else {
    // 'shoe' — rounded buckled shoe with a low rolled top.
    b.addLoftY({
      mat: boot,
      joint,
      rings: [
        { y: 0.055, rx: 0.078, rz: 0.092, cx: x, cz: 0.014 },
        { y: 0.1, rx: 0.075, rz: 0.086, cx: x, cz: 0.006 },
        { y: 0.132, rx: 0.076, rz: 0.084, cx: x, cz: 0.002 },
      ],
      sides: 12,
      phase: Math.PI / 12,
      capBottom: false,
    });
    b.addLoftY({
      mat: cuff,
      joint,
      rings: [
        { y: 0.12, rx: 0.086, rz: 0.094, cx: x, cz: 0.002 },
        { y: 0.15, rx: 0.084, rz: 0.09, cx: x, cz: 0.002 },
      ],
      sides: 12,
      phase: Math.PI / 12,
    });
    b.addOval({ mat: cuff, joint, center: [x, soleH + 0.05, sole.toeZ - 0.06], radii: [sole.halfW - 0.02, 0.036, 0.04], segments: 10, bands: 4 });
    // Buckled instep strap.
    b.addOval({ mat: M[mats.leather ?? 'boot'], joint, center: [x, 0.105, 0.058], radii: [0.066, 0.021, 0.028], segments: 10, bands: 4 });
    addButton(b, M, { joint, center: [x + s * 0.05, 0.11, 0.08], u: [0, 0, 1], v: [0, 1, 0], n: [s, 0, 0.3], radius: 0.017, mat: 'brass', thick: 0.01 });
  }
  void brass;
}

// Pop-up collar hugging the neck (shirt or dress collar). Skinned to Chest.
export function addCollar(b, M, rig, { mat, y0, y1, rx0 = 0.09, rx1 = 0.075, rz0 = 0.084, rz1 = 0.072 }) {
  b.addLoftY({
    mat: M[mat],
    joint: 'Chest',
    rings: [
      { y: y0, rx: rx0, rz: rz0 },
      { y: y1, rx: rx1, rz: rz1 },
    ],
    sides: 12,
    phase: Math.PI / 12,
    capBottom: false,
    capTop: false,
  });
}

export { add, cross, dot, lerp, scale, sub, unit };
