// designs/bram.mjs — Bram, the village elder and mayor (original HM-inspired chibi).
//
// Tallest and broadest chibi: olive tweed flat cap with short peak + brass
// button, silver-white hair, bushy brows, moustache and a full forked beard
// reaching the chest, mustard waistcoat (cream shirt V-neck, brass buttons,
// watch chain, red mayoral rosette with ribbon tails) over a cream shirt with
// rolled sleeves, brown trousers with knee patches tucked into tall tan-cuffed
// leather boots, soft grey-blue eyes and blush.

import {
  SIDES,
  buildHeadBase,
  buildArm,
  buildTrouserLeg,
  buildBootFoot,
  buildTorso,
  torsoShape,
  addBodyPanel,
  addCollar,
  buildFlatCap,
  hairMass,
  hairTuft,
  addButton,
  addDaisy,
  triPrism,
  faceBasis,
} from '../lib/design.mjs';
import { add, cross, scale, unit } from '../lib/mesh.mjs';

export function design(b, M, rig) {
  const torso = torsoShape(rig, rig.torsoWide, rig.torsoDeep);
  const eyeY = rig.headCY + 0.012;

  // ---- legs: brown trousers with knee patches, tall cuffed leather boots -----
  for (const s of SIDES) {
    const x = s * rig.thighX;
    buildTrouserLeg(b, M, rig, s, {
      mat: 'trousers',
      thighR0: 0.1,
      thighR1: 0.088,
      kneeR: 0.09,
      shinR0: 0.086,
      shinR1: 0.079,
      shinEndY: 0.2,
    });
    // Rounded knee patch on the front of each knee.
    b.addOval({ mat: M.trousersShade, joint: `Shin.${s > 0 ? 'L' : 'R'}`, center: [x, rig.kneeY, rig.kneeZ + 0.07], radii: [0.056, 0.058, 0.024], segments: 10, bands: 4 });
    buildBootFoot(b, M, rig, s, 'tall', { boot: 'boot', cuff: 'bootCuff', sole: 'sole', leather: 'leather' });
  }

  // ---- torso: trousers waist, mustard waistcoat, shirt at the collar --------
  buildTorso(b, M, torso, (i) => (i <= 2 ? 'trousers' : i <= 7 ? 'vest' : 'shirt'));
  addCollar(b, M, rig, { mat: 'shirtShade', y0: rig.headPivotY - 0.038, y1: rig.headPivotY + 0.008, rx0: 0.1, rx1: 0.086, rz0: 0.094, rz1: 0.08 });

  // ---- arms: cream shirt sleeves rolled to the elbow, bare forearms ----------
  for (const s of SIDES) buildArm(b, M, rig, s, { sleeve: 'shirt', cuff: 'shirtShade', sleeveT: 0.62, shoulderR: 0.08, sleeveR0: 0.074, sleeveR1: 0.066 });

  // ---- head & face: grey-blue eyes, bushy white brows, blush, closed smile --
  buildHeadBase(b, M, rig, { mouth: 'smile', browLift: 0.052, browOuter: 0.048, browInner: 0.032, browA0: 24, browA1: 156 });

  // ---- silver-white hair under the cap --------------------------------------
  hairMass(b, M, rig, { center: [0, rig.headCY + 0.02, -0.055], radii: [rig.headRX + 0.016, rig.headRY * 0.86, 0.165] });
  for (const s of SIDES) {
    hairMass(b, M, rig, { center: [s * (rig.headRX - 0.012), rig.headCY - 0.008, -0.018], radii: [0.048, 0.104, 0.09], rot: [0, 0, s * 5] });
  }
  for (const x of [-0.09, 0, 0.09]) {
    hairMass(b, M, rig, { center: [x, rig.headCY - 0.075, -0.148], radii: [0.068, 0.07, 0.046], rot: [0, 0, x * 60] });
  }
  hairTuft(b, M, rig, { x: 0.11, y: eyeY + 0.163, rx: 0.048, ry: 0.058, rz: 0.03, tilt: -22 });
  hairTuft(b, M, rig, { x: 0, y: eyeY + 0.17, rx: 0.05, ry: 0.052, rz: 0.03, tilt: 10 });
  hairTuft(b, M, rig, { x: -0.102, y: eyeY + 0.163, rx: 0.048, ry: 0.058, rz: 0.03, tilt: 24 });

  // ---- full silver-white beard, sideburns and moustache ---------------------
  for (const s of SIDES) {
    // Sideburn joining the cheek beard.
    hairMass(b, M, rig, { center: [s * (rig.headRX - 0.032), eyeY - 0.02, 0.07], radii: [0.038, 0.09, 0.05], mat: 'beard' });
    // Cheek masses framing the mouth.
    b.addOval({ mat: M.beard, joint: 'Head', center: [s * 0.118, eyeY - 0.102, 0.098], radii: [0.085, 0.088, 0.072], rot: [0, 0, s * 10], segments: 12, bands: 5 });
  }
  // Chin mass, long tip and forked points.
  b.addOval({ mat: M.beard, joint: 'Head', center: [0, eyeY - 0.205, 0.108], radii: [0.155, 0.1, 0.1], segments: 14, bands: 6 });
  b.addOval({ mat: M.beard, joint: 'Head', center: [0, eyeY - 0.33, 0.112], radii: [0.087, 0.102, 0.076], segments: 12, bands: 5 });
  for (const s of SIDES) {
    b.addOval({ mat: M.beard, joint: 'Head', center: [s * 0.046, eyeY - 0.412, 0.12], radii: [0.042, 0.078, 0.052], rot: [0, 0, s * -8], segments: 10, bands: 5 });
  }
  // Moustache with curled ends, sitting above the smile.
  for (const s of SIDES) {
    const c = faceBasis(rig, s * 0.047, eyeY - 0.058, 0.024);
    b.addOval({ mat: M.beard, joint: 'Head', center: [c.center[0], c.center[1], c.center[2] + 0.004], radii: [0.05, 0.021, 0.028], rot: [0, 0, -s * 18], segments: 9, bands: 4 });
    const t = faceBasis(rig, s * 0.1, eyeY - 0.074, 0.022);
    b.addOval({ mat: M.beard, joint: 'Head', center: t.center, radii: [0.022, 0.03, 0.022], rot: [0, 0, -s * 35], segments: 8, bands: 4 });
  }

  // ---- olive tweed flat cap with short peak + brass button ------------------
  buildFlatCap(b, M, rig, { baseY: 1.238, baseRX: 0.232, baseRZ: 0.224 });

  // ---- waistcoat details: shirt V-neck, buttons, watch chain, rosette -------
  {
    // V-neck shirt panel, split at the Spine/Chest band boundary so it stays
    // glued to the torso through bows.
    const yTop = 0.8;
    const yMid = 0.757;
    const yTip = 0.72;
    const wTop = 0.07;
    const wMid = wTop * ((yMid - yTip) / (yTop - yTip));
    const pt = (x, y) => torso.pointOn(x, y, 0.014).p;
    const TL = pt(-wTop, yTop);
    const TC = pt(0, yTop);
    const TR = pt(wTop, yTop);
    const ML = pt(-wMid, yMid + 0.004);
    const MC = pt(0, yMid + 0.004);
    const MR = pt(wMid, yMid + 0.004);
    const B = pt(0, yTip);
    b.addPrism({ mat: M.shirt, joint: 'Chest', pts: [TL, TC, MC, ML], thickness: 0.012, normal: unit([0, 0.12, 1]), backMat: M.shirtShade });
    b.addPrism({ mat: M.shirt, joint: 'Chest', pts: [TC, TR, MR, MC], thickness: 0.012, normal: unit([0, 0.12, 1]), backMat: M.shirtShade });
    const BL = pt(-wMid, yMid);
    const BC = pt(0, yMid);
    const BR = pt(wMid, yMid);
    triPrism(b, M.shirt, 'Spine', BL, BC, B, 0.012, M.shirtShade);
    triPrism(b, M.shirt, 'Spine', BC, BR, B, 0.012, M.shirtShade);
  }
  // Brass waistcoat buttons down the centre.
  for (const y of [0.705, 0.667, 0.629]) {
    const c = torso.pointOn(0, y, 0.026);
    const u = unit(cross([0, 1, 0], c.n));
    const v = cross(c.n, u);
    addButton(b, M, { joint: 'Spine', center: c.p, u, v, n: c.n, radius: 0.017, mat: 'brass', thick: 0.009 });
  }
  // Brass pocket-watch chain sagging across the waistcoat.
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    const x = 0.035 + 0.115 * t;
    const y = 0.69 - 0.03 * t - 0.022 * Math.sin(Math.PI * t);
    const c = torso.pointOn(x, y, 0.024);
    b.addOvalAxes({ mat: M.brass, joint: 'Spine', center: c.p, axes: [[0, 0, 1], [0, 1, 0], c.n], radii: [0.0085, 0.0085, 0.006], segments: 8, bands: 3 });
  }
  // Red mayoral rosette with ribbon tails on his right chest (-X).
  {
    const c = torso.pointOn(-0.1, 0.742, 0.026);
    const u = unit(cross([0, 1, 0], c.n));
    const v = cross(c.n, u);
    addDaisy(b, M, { joint: 'Spine', center: c.p, u, v, n: c.n, radius: 0.052, petals: 8, petalMat: 'ribbon', centerMat: 'brass', thick: 0.012 });
    for (const s of [-1, 1]) {
      const dir = unit(add(scale(u, s * 0.34), scale(v, -1)));
      const perp = unit(add(scale(u, s * 1), scale(v, 0.34)));
      b.addOvalAxes({ mat: M.ribbon, joint: 'Spine', center: add(c.p, add(scale(u, s * 0.022), scale(v, -0.062))), axes: [dir, perp, c.n], radii: [0.048, 0.016, 0.01], segments: 8, bands: 4 });
    }
  }
}
