// designs/farmer.mjs — Rowan, the player farmer (original HM-inspired chibi).
//
// Wide golden straw hat with scarlet band + back bow, warm brown tufty fringe,
// cream shirt with rolled sleeves, denim-blue bib overalls (leaf-emblem breast
// pocket, straps, brass buttons, back pockets, rolled cuffs), red neckerchief,
// chunky tan-cuffed work boots, big amber eyes, blush and a small smile.

import {
  SIDES,
  buildHeadBase,
  buildArm,
  buildTrouserLeg,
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
  triPrism,
} from '../lib/design.mjs';
import { add, cross, scale, unit } from '../lib/mesh.mjs';

export function design(b, M, rig) {
  const torso = torsoShape(rig, rig.torsoWide, rig.torsoDeep);
  const eyeY = rig.headCY + 0.012;

  // ---- legs: baggy denim legs rolled above chunky work boots ----------------
  for (const s of SIDES) {
    buildTrouserLeg(b, M, rig, s, {
      mat: 'overalls',
      cuff: 'denimLight',
      cuffBottomY: 0.198,
      cuffTopY: 0.24,
      thighR0: 0.093,
      thighR1: 0.08,
      kneeR: 0.083,
      shinR0: 0.079,
      shinR1: 0.075,
      shinEndY: 0.15,
    });
    buildBootFoot(b, M, rig, s, 'work', { boot: 'boot', cuff: 'bootCuff', sole: 'sole' });
  }

  // ---- torso: overalls waist, cream shirt chest -----------------------------
  buildTorso(b, M, torso, (i) => (i <= 3 ? 'overalls' : 'shirt'));

  // Shirt collar under the kerchief.
  addCollar(b, M, rig, { mat: 'shirtShade', y0: rig.headPivotY - 0.032, y1: rig.headPivotY + 0.008, rx0: 0.088, rx1: 0.078, rz0: 0.082, rz1: 0.072 });

  // ---- arms: cream shirt sleeves rolled to mid-upper-arm, bare forearms -----
  for (const s of SIDES) buildArm(b, M, rig, s, { sleeve: 'shirt', cuff: 'shirtShade', sleeveT: 0.62 });

  // ---- head & face ----------------------------------------------------------
  buildHeadBase(b, M, rig, { mouth: 'smile' });

  // ---- warm chestnut-brown hair, tufty under the hat ------------------------
  hairMass(b, M, rig, { center: [0, rig.headCY + 0.045, -0.052], radii: [rig.headRX + 0.012, rig.headRY * 0.8, 0.155] });
  for (const s of SIDES) {
    hairMass(b, M, rig, { center: [s * (rig.headRX - 0.014), rig.headCY + 0.004, -0.012], radii: [0.042, 0.1, 0.088], rot: [0, 0, s * 6] });
  }
  hairMass(b, M, rig, { center: [0, rig.headCY + 0.132, -0.006], radii: [rig.headRX * 0.93, 0.075, 0.17] });
  // Nape tufts peeking below the back brim.
  for (const x of [-0.09, 0, 0.09]) {
    hairMass(b, M, rig, { center: [x, rig.headCY - 0.078, -0.142], radii: [0.064, 0.064, 0.042], rot: [0, 0, x * 70] });
  }
  // Side-swept fringe under the brim.
  hairTuft(b, M, rig, { x: 0.105, y: eyeY + 0.163, rx: 0.055, ry: 0.06, rz: 0.032, tilt: -24 });
  hairTuft(b, M, rig, { x: 0.008, y: eyeY + 0.172, rx: 0.06, ry: 0.062, rz: 0.032, tilt: 16 });
  hairTuft(b, M, rig, { x: -0.095, y: eyeY + 0.163, rx: 0.058, ry: 0.06, rz: 0.032, tilt: 28 });
  // Temple wisps in front of the ears.
  for (const s of SIDES) {
    hairTuft(b, M, rig, { x: s * 0.16, y: eyeY + 0.062, rx: 0.036, ry: 0.064, rz: 0.028, tilt: -s * 34 });
  }

  // ---- wide straw hat with scarlet ribbon band and back bow -----------------
  buildStrawHat(b, M, rig, {
    baseY: 1.205,
    topY: 1.345,
    crownR: 0.205,
    brimR: 0.345,
    droop: 0.036,
    bandMat: 'hatBand',
    bandH: 0.046,
    bow: { angle: 128, mat: 'hatBand', size: 1.08 },
  });

  // ---- denim bib overalls ---------------------------------------------------
  // Lower bib follows the Spine; upper bib follows the Chest. Overlapping rows
  // keep the join closed through the bow animation.
  addBodyPanel(b, M, torso, { mat: 'overalls', joint: 'Spine', y0: 0.552, y1: 0.674, halfDeg: 40, pad: 0.012, rows: 4, cols: 9, thickness: 0.014 });
  addBodyPanel(b, M, torso, { mat: 'overalls', joint: 'Chest', y0: 0.658, y1: 0.708, halfDeg: 40, pad: 0.012, rows: 3, cols: 9, thickness: 0.014 });
  // Dark seam strip along the top of the bib.
  addBodyPanel(b, M, torso, { mat: 'denimDark', joint: 'Chest', y0: 0.7, y1: 0.711, halfDeg: 40.5, pad: 0.018, rows: 2, cols: 9, thickness: 0.008 });

  // Breast pocket with cream top-stitch and a little green leaf emblem.
  addBodyPanel(b, M, torso, { mat: 'denimLight', joint: 'Spine', y0: 0.582, y1: 0.648, halfDeg: 15, pad: 0.028, rows: 3, cols: 5, thickness: 0.011 });
  addBodyPanel(b, M, torso, { mat: 'cream', joint: 'Spine', y0: 0.64, y1: 0.652, halfDeg: 15.5, pad: 0.033, rows: 2, cols: 5, thickness: 0.008 });
  {
    const c = torso.pointOn(0, 0.612, 0.038);
    const u = unit(cross([0, 1, 0], c.n));
    const v = cross(c.n, u);
    for (const s of [-1, 1]) {
      const dir = unit(add(scale(u, s * 0.85), scale(v, 0.52)));
      const perp = unit(add(scale(u, s * -0.52), scale(v, 0.85)));
      b.addOvalAxes({ mat: M.leaf, joint: 'Spine', center: add(c.p, add(scale(u, s * 0.017), scale(v, 0.004))), axes: [dir, perp, c.n], radii: [0.021, 0.011, 0.006], segments: 8, bands: 4 });
    }
    b.addOvalAxes({ mat: M.leaf, joint: 'Spine', center: add(c.p, scale(v, -0.014)), axes: [u, v, c.n], radii: [0.0045, 0.015, 0.005], segments: 6, bands: 3 });
  }

  // Shoulder straps (front, over the shoulder, back) and brass bib buttons.
  for (const s of SIDES) {
    addShoulderStrap(b, M, torso, { mat: 'overalls', joint: 'Chest', x: s * 0.108, width: 0.048, thickness: 0.016, frontY: 0.688, backY: 0.655, pad: 0.024 });
    const c = torso.pointOn(s * 0.104, 0.7, 0.03);
    const u = unit(cross([0, 1, 0], c.n));
    const v = cross(c.n, u);
    addButton(b, M, { joint: 'Chest', center: c.p, u, v, n: c.n, radius: 0.0155, mat: 'brass', thick: 0.009 });
  }

  // Back patch pockets + brass side buttons at the waist.
  for (const s of [-1, 1]) {
    addBodyPanel(b, M, torso, { mat: 'denimLight', joint: 'Hips', y0: 0.432, y1: 0.498, halfDeg: 11, centerDeg: 180 + s * 14, pad: 0.012, rows: 2, cols: 5, thickness: 0.01 });
    addBodyPanel(b, M, torso, { mat: 'denimDark', joint: 'Hips', y0: 0.492, y1: 0.5, halfDeg: 11.5, centerDeg: 180 + s * 14, pad: 0.016, rows: 2, cols: 5, thickness: 0.008 });
    const r = torso.radiiAt(0.548);
    addButton(b, M, { joint: 'Hips', center: [s * (r.rx + 0.008), 0.548, 0.016], u: [0, 0, 1], v: [0, 1, 0], n: [s, 0, 0.25], radius: 0.015, mat: 'brass', thick: 0.009 });
  }

  // ---- red neckerchief: band, front triangle, knot + tails -----------------
  b.addLoftY({
    mat: M.kerchief,
    joint: 'Chest',
    rings: [
      { y: rig.headPivotY - 0.045, rx: 0.094, rz: 0.086 },
      { y: rig.headPivotY - 0.008, rx: 0.084, rz: 0.077 },
    ],
    sides: 12,
    phase: Math.PI / 12,
    capBottom: false,
    capTop: false,
  });
  {
    const P1 = torso.pointOn(-0.086, 0.8, 0.024).p;
    const P2 = torso.pointOn(0.086, 0.8, 0.024).p;
    const TC = torso.pointOn(0, 0.8, 0.024).p;
    const P3 = torso.pointOn(0, 0.722, 0.024).p;
    triPrism(b, M.kerchief, 'Chest', P1, TC, P3, 0.012, M.kerchiefShade);
    triPrism(b, M.kerchief, 'Chest', TC, P2, P3, 0.012, M.kerchiefShade);
  }
  {
    const k = torso.pointOn(0.055, 0.792, 0.034);
    b.addOvalAxes({ mat: M.kerchief, joint: 'Chest', center: k.p, axes: [[1, 0, 0], [0, 1, 0], k.n], radii: [0.028, 0.024, 0.022], segments: 9, bands: 4 });
    b.addOval({ mat: M.kerchief, joint: 'Chest', center: add(k.p, [0.03, -0.04, 0.004]), radii: [0.019, 0.044, 0.018], rot: [0, 0, -24], segments: 8, bands: 4 });
    b.addOval({ mat: M.kerchiefShade, joint: 'Chest', center: add(k.p, [-0.008, -0.046, 0.006]), radii: [0.017, 0.04, 0.016], rot: [0, 0, 14], segments: 8, bands: 4 });
  }
}
