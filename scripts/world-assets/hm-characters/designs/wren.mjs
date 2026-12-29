// designs/wren.mjs — Wren, the village guide (original HM-inspired chibi).
//
// Leaf-green A-line dress with a cream daisy pocket and coral hem trim, cream
// pinafore apron (bib, shoulder straps, brass buttons, flared skirt, back bow),
// puffed cream short sleeves, auburn side-swept fringe and one thick braid over
// her shoulder tied with coral ribbon, cream socks, buttoned ankle boots, and a
// wide coral-banded straw hat with a daisy and leaves on the front-left.

import {
  SIDES,
  buildHeadBase,
  buildArm,
  buildBareLeg,
  buildBootFoot,
  buildTorso,
  torsoShape,
  addBodyPanel,
  addShoulderStrap,
  addCollar,
  buildStrawHat,
  hairMass,
  hairTuft,
  addButton,
  addBow,
  addDaisy,
  addLeaf,
} from '../lib/design.mjs';
import { add, cross, scale, unit } from '../lib/mesh.mjs';

// Flared dress-skirt profile (y, rx, rz); the apron hugs this + 14 mm.
const SKIRT = [
  { y: 0.3, rx: 0.284, rz: 0.23 },
  { y: 0.34, rx: 0.27, rz: 0.218 },
  { y: 0.42, rx: 0.236, rz: 0.19 },
  { y: 0.5, rx: 0.2, rz: 0.16 },
  { y: 0.555, rx: 0.172, rz: 0.134 },
];
function skirtAt(y) {
  if (y <= SKIRT[0].y) {
    const a = SKIRT[0];
    const c = SKIRT[1];
    const t = (y - a.y) / (c.y - a.y);
    return { rx: a.rx + (c.rx - a.rx) * t, rz: a.rz + (c.rz - a.rz) * t };
  }
  const last = SKIRT[SKIRT.length - 1];
  if (y >= last.y) return { rx: last.rx, rz: last.rz };
  for (let i = 0; i < SKIRT.length - 1; i++) {
    const a = SKIRT[i];
    const c = SKIRT[i + 1];
    if (y >= a.y && y <= c.y) {
      const t = (y - a.y) / (c.y - a.y);
      return { rx: a.rx + (c.rx - a.rx) * t, rz: a.rz + (c.rz - a.rz) * t };
    }
  }
  return { rx: last.rx, rz: last.rz };
}

export function design(b, M, rig) {
  const torso = torsoShape(rig, rig.torsoWide, rig.torsoDeep);
  const eyeY = rig.headCY + 0.012;

  // ---- legs: bare skin, cream socks, buttoned ankle boots -------------------
  for (const s of SIDES) {
    const x = s * rig.thighX;
    const side = s > 0 ? 'L' : 'R';
    buildBareLeg(b, M, rig, s, { thighR0: 0.074, thighR1: 0.062, kneeR: 0.06, shinR0: 0.057, shinR1: 0.05, ankleTopY: 0.2 });
    // Cream sock with a ribbed cuff, skinned to the shin; the boot overlaps below.
    b.addLoftY({
      mat: M.sock,
      joint: `Shin.${side}`,
      rings: [
        { y: 0.16, rx: 0.055, rz: 0.06, cx: x, cz: 0.002 },
        { y: 0.215, rx: 0.058, rz: 0.062, cx: x, cz: 0.002 },
        { y: 0.245, rx: 0.063, rz: 0.066, cx: x, cz: 0.002 },
      ],
      sides: 10,
      phase: Math.PI / 10,
    });
    buildBootFoot(b, M, rig, s, 'ankle', { boot: 'boot', cuff: 'bootCuff', sole: 'sole' });
  }

  // ---- dress bodice + flared skirt -----------------------------------------
  buildTorso(b, M, torso, () => 'dress');
  b.addLoftY({
    joint: 'Hips',
    mats: [M.cream, M.cream, M.dress, M.dress, M.dress, M.dress],
    rings: [
      { y: 0.3, rx: 0.286, rz: 0.232 },
      { y: 0.316, rx: 0.28, rz: 0.227 },
      { y: 0.34, rx: 0.27, rz: 0.218 },
      { y: 0.42, rx: 0.236, rz: 0.19 },
      { y: 0.5, rx: 0.2, rz: 0.16 },
      { y: 0.555, rx: 0.172, rz: 0.134 },
      { y: 0.565, rx: 0.166, rz: 0.128 },
    ],
    sides: 18,
    phase: Math.PI / 18,
    capBottom: false,
    capTop: false,
  });

  // Cream puffed collar.
  addCollar(b, M, rig, { mat: 'cream', y0: rig.headPivotY - 0.036, y1: rig.headPivotY + 0.008, rx0: 0.092, rx1: 0.078, rz0: 0.086, rz1: 0.073 });

  // ---- arms: puffed cream short sleeves, bare forearms, mitten hands -------
  for (const s of SIDES) {
    buildArm(b, M, rig, s, { sleeve: 'cream', cuff: 'creamShade', sleeveT: 0.42, sleeveR0: 0.072, sleeveR1: 0.084, shoulderR: 0.086 });
  }

  // ---- head & face: green eyes, soft brows, blush, closed smile ------------
  buildHeadBase(b, M, rig, { mouth: 'smile', browLift: 0.058, browOuter: 0.042, browInner: 0.031 });

  // ---- auburn hair: cap, long back mass, side locks, fringe, braid ---------
  hairMass(b, M, rig, { center: [0, rig.headCY + 0.02, -0.06], radii: [rig.headRX + 0.015, rig.headRY * 0.9, 0.15] });
  hairMass(b, M, rig, { center: [0, rig.headCY - 0.105, -0.125], radii: [0.162, 0.136, 0.078] });
  for (const s of SIDES) {
    hairMass(b, M, rig, { center: [s * (rig.headRX - 0.018), rig.headCY - 0.008, -0.01], radii: [0.042, 0.102, 0.086], rot: [0, 0, s * 5] });
    // Long face-framing lock in front of the ear.
    hairMass(b, M, rig, { center: [s * 0.176, rig.headCY - 0.035, 0.072], radii: [0.034, 0.092, 0.038], rot: [0, 0, s * -6] });
  }
  hairMass(b, M, rig, { center: [0, rig.headCY + 0.13, -0.006], radii: [rig.headRX * 0.93, 0.075, 0.17] });
  // Side-swept fringe under the brim.
  hairTuft(b, M, rig, { x: 0.1, y: eyeY + 0.163, rx: 0.055, ry: 0.06, rz: 0.032, tilt: -22 });
  hairTuft(b, M, rig, { x: 0.002, y: eyeY + 0.172, rx: 0.058, ry: 0.062, rz: 0.032, tilt: 14 });
  hairTuft(b, M, rig, { x: -0.092, y: eyeY + 0.163, rx: 0.057, ry: 0.06, rz: 0.032, tilt: 28 });
  for (const s of SIDES) {
    hairTuft(b, M, rig, { x: s * 0.155, y: eyeY + 0.062, rx: 0.036, ry: 0.068, rz: 0.028, tilt: -s * 30 });
  }

  // Thick braid over her left (+X) shoulder, tied with coral ribbon.
  {
    const stations = [
      [0.202, 0.958, 0.0],
      [0.212, 0.915, 0.042],
      [0.213, 0.872, 0.075],
      [0.207, 0.83, 0.1],
      [0.197, 0.788, 0.116],
      [0.186, 0.748, 0.126],
    ];
    stations.forEach((c, i) => {
      hairMass(b, M, rig, { center: c, radii: [0.047, 0.052, 0.043], rot: [10, 0, i % 2 ? -24 : 24], segments: 10, bands: 5 });
    });
    // Ribbon tie + bow at the end of the braid.
    const tie = [0.178, 0.708, 0.132];
    b.addOval({ mat: M.ribbon, joint: 'Head', center: tie, radii: [0.036, 0.016, 0.036], rot: [12, 0, 0], segments: 10, bands: 4 });
    addBow(b, M, { joint: 'Head', center: [tie[0] + 0.004, tie[1] - 0.012, tie[2] + 0.026], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1], mat: 'ribbon', size: 0.78, tails: true, tailLength: 0.065 });
    // Soft tuft below the tie.
    hairMass(b, M, rig, { center: [tie[0] - 0.002, tie[1] - 0.06, tie[2] + 0.004], radii: [0.033, 0.052, 0.028], rot: [0, 0, 10], segments: 9, bands: 4 });
  }

  // ---- wide straw hat with coral band and a daisy + leaves ------------------
  buildStrawHat(b, M, rig, {
    baseY: 1.175,
    topY: 1.315,
    crownR: 0.2,
    brimR: 0.335,
    droop: 0.042,
    bandMat: 'hatBand',
    bandH: 0.04,
    daisy: { angle: 52, radius: 0.064, lift: 0.004 },
  });

  // ---- cream pinafore apron: bib, daisy pocket, straps, skirt, waistband ---
  // Shoulder straps first (behind the bib top corners).
  for (const s of SIDES) {
    addShoulderStrap(b, M, torso, { mat: 'apron', joint: 'Chest', x: s * 0.098, width: 0.04, thickness: 0.014, frontY: 0.684, backY: 0.62, pad: 0.016 });
  }
  // Bib (lower on Spine, upper on Chest), then straps' brass buttons.
  addBodyPanel(b, M, torso, { mat: 'apron', joint: 'Spine', y0: 0.552, y1: 0.66, halfDeg: 40, pad: 0.012, rows: 4, cols: 9, thickness: 0.014 });
  addBodyPanel(b, M, torso, { mat: 'apron', joint: 'Chest', y0: 0.648, y1: 0.7, halfDeg: 40, pad: 0.012, rows: 3, cols: 9, thickness: 0.014 });
  for (const s of SIDES) {
    const c = torso.pointOn(s * 0.093, 0.69, 0.028);
    const u = unit(cross([0, 1, 0], c.n));
    const v = cross(c.n, u);
    addButton(b, M, { joint: 'Chest', center: c.p, u, v, n: c.n, radius: 0.014, mat: 'brass', thick: 0.008 });
  }
  // Coral pocket with a white-and-yellow daisy on the bib.
  addBodyPanel(b, M, torso, { mat: 'apronTrim', joint: 'Spine', y0: 0.575, y1: 0.64, halfDeg: 14.5, pad: 0.027, rows: 3, cols: 5, thickness: 0.011 });
  {
    const c = torso.pointOn(0, 0.61, 0.04);
    const u = unit(cross([0, 1, 0], c.n));
    const v = cross(c.n, u);
    addDaisy(b, M, { joint: 'Spine', center: c.p, u, v, n: c.n, radius: 0.05, petals: 6 });
    for (const s of [-1, 1]) {
      const dir = unit(add(scale(u, s * 0.9), scale(v, -0.5)));
      const perp = unit(add(scale(u, s * 0.5), scale(v, 0.9)));
      addLeaf(b, M, { joint: 'Spine', center: add(c.p, add(scale(u, s * 0.04), scale(v, -0.048))), u: dir, v: perp, n: c.n, length: 0.028, width: 0.015, mat: 'leaf' });
    }
  }
  // Flared apron skirt over the dress, with a coral hem trim.
  {
    const rows = [0.262, 0.3, 0.34, 0.42, 0.5, 0.558].map((y) => {
      const r = skirtAt(y);
      return { y, rx: r.rx + 0.014, rz: r.rz + 0.014 };
    });
    const angles = Array.from({ length: 9 }, (_, i) => (-52 + (104 * i) / 8) * (Math.PI / 180));
    b.addPanel({ mat: M.apron, joint: 'Hips', rows, angles, thickness: 0.012, matInner: M.dressShade });
    const trimRows = [0.262, 0.268, 0.287].map((y) => {
      const r = skirtAt(y);
      return { y, rx: r.rx + 0.017, rz: r.rz + 0.017 };
    });
    const trimAngles = Array.from({ length: 9 }, (_, i) => (-52.5 + (105 * i) / 8) * (Math.PI / 180));
    b.addPanel({ mat: M.apronTrim, joint: 'Hips', rows: trimRows, angles: trimAngles, thickness: 0.008 });
  }
  // Apron waistband + bow at the back.
  {
    // The sash wraps around the flared skirt top, so it is sized from the skirt.
    const r = { rx: 0.189, rz: 0.152 };
    b.addLoftY({
      mat: M.apron,
      joint: 'Spine',
      rings: [
        { y: 0.546, rx: r.rx, rz: r.rz },
        { y: 0.572, rx: r.rx - 0.002, rz: r.rz - 0.002 },
      ],
      sides: 16,
      phase: Math.PI / 16,
      capBottom: false,
      capTop: false,
    });
    addBow(b, M, { joint: 'Spine', center: [0, 0.562, -(r.rz + 0.03)], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, -1], mat: 'apron', size: 0.85, tails: true, tailLength: 0.085 });
  }
}
