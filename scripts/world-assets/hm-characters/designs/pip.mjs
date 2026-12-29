// designs/pip.mjs — Pip, the village merchant (original HM-inspired chibi).
//
// Short, round shopkeeper: warm red newsboy cap with teal band + brass button,
// ginger sideburns/fringe, freckles and a small ginger moustache, open happy
// smile, teal-blue apron (bib with shoulder straps, big cream pocket with a
// wooden spoon, flared skirt with cream hem trim, waistband + back bow) over a
// cream shirt with rolled sleeves, plum-brown trousers with turned cuffs,
// buckled brown shoes and a leather coin pouch on the right hip.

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
  buildNewsboyCap,
  hairMass,
  hairTuft,
  addButton,
  addBow,
  faceBasis,
} from '../lib/design.mjs';
import { add, cross, scale, unit } from '../lib/mesh.mjs';

export function design(b, M, rig) {
  const torso = torsoShape(rig, rig.torsoWide, rig.torsoDeep);
  const eyeY = rig.headCY + 0.012;

  // ---- legs: plum-brown trousers with turned cuffs, buckled shoes ----------
  for (const s of SIDES) {
    buildTrouserLeg(b, M, rig, s, {
      mat: 'trousers',
      cuff: 'trousersShade',
      cuffBottomY: 0.14,
      cuffTopY: 0.185,
      thighR0: 0.1,
      thighR1: 0.085,
      kneeR: 0.087,
      shinR0: 0.083,
      shinR1: 0.079,
      shinEndY: 0.09,
    });
    buildBootFoot(b, M, rig, s, 'shoe', { boot: 'shoe', cuff: 'shoeCuff', sole: 'sole', leather: 'leather' });
  }

  // ---- torso: trousers waist, cream shirt over the round belly ------------
  buildTorso(b, M, torso, (i) => (i <= 1 ? 'trousers' : 'shirt'));
  addCollar(b, M, rig, { mat: 'shirtShade', y0: rig.headPivotY - 0.04, y1: rig.headPivotY + 0.006, rx0: 0.1, rx1: 0.084, rz0: 0.094, rz1: 0.078 });

  // ---- arms: rolled cream sleeves, bare forearms, mitten hands -------------
  for (const s of SIDES) buildArm(b, M, rig, s, { sleeve: 'shirt', cuff: 'shirtShade', sleeveT: 0.62, shoulderR: 0.078, sleeveR0: 0.072, sleeveR1: 0.064 });

  // ---- head & face: big teal eyes, freckles, open smile ---------------------
  buildHeadBase(b, M, rig, { mouth: 'open', freckles: true, browLift: 0.055, browOuter: 0.044, browInner: 0.032 });

  // ---- ginger hair: sideburns, fringe, nape tufts, moustache ---------------
  hairMass(b, M, rig, { center: [0, rig.headCY + 0.02, -0.058], radii: [rig.headRX + 0.012, rig.headRY * 0.8, 0.155] });
  for (const s of SIDES) {
    hairMass(b, M, rig, { center: [s * (rig.headRX - 0.03), rig.headCY - 0.012, 0.045], radii: [0.036, 0.086, 0.05], rot: [0, 0, s * -5] });
    hairMass(b, M, rig, { center: [s * (rig.headRX - 0.02), rig.headCY - 0.085, 0.055], radii: [0.033, 0.04, 0.034], rot: [0, 0, s * 20] });
  }
  for (const x of [-0.085, 0, 0.085]) {
    hairMass(b, M, rig, { center: [x, rig.headCY - 0.075, -0.138], radii: [0.064, 0.055, 0.042], rot: [0, 0, x * 70] });
  }
  hairTuft(b, M, rig, { x: 0.106, y: eyeY + 0.163, rx: 0.05, ry: 0.06, rz: 0.03, tilt: -24 });
  hairTuft(b, M, rig, { x: 0.004, y: eyeY + 0.172, rx: 0.052, ry: 0.058, rz: 0.03, tilt: 12 });
  hairTuft(b, M, rig, { x: -0.098, y: eyeY + 0.163, rx: 0.05, ry: 0.06, rz: 0.03, tilt: 26 });
  // Ginger moustache with curled tips, sitting between nose and smile.
  for (const s of SIDES) {
    const c = faceBasis(rig, s * 0.04, eyeY - 0.05, 0.022);
    b.addOval({ mat: M.hair, joint: 'Head', center: [c.center[0], c.center[1], c.center[2] + 0.004], radii: [0.044, 0.016, 0.024], rot: [0, 0, -s * 14], segments: 9, bands: 4 });
    const t = faceBasis(rig, s * 0.086, eyeY - 0.064, 0.02);
    b.addOval({ mat: M.hair, joint: 'Head', center: t.center, radii: [0.02, 0.021, 0.02], rot: [0, 0, -s * 30], segments: 8, bands: 4 });
  }

  // ---- warm red newsboy cap with teal band, peak and brass button ----------
  buildNewsboyCap(b, M, rig, { baseY: 1.165, baseRX: 0.228, baseRZ: 0.218 });

  // ---- teal apron: straps, bib, skirt, cream pocket with spoon, waistband --
  for (const s of SIDES) {
    addShoulderStrap(b, M, torso, { mat: 'apron', joint: 'Chest', x: s * 0.115, width: 0.042, thickness: 0.014, frontY: 0.686, backY: 0.62, pad: 0.016 });
  }
  addBodyPanel(b, M, torso, { mat: 'apron', joint: 'Spine', y0: 0.55, y1: 0.664, halfDeg: 46, pad: 0.014, rows: 4, cols: 11, thickness: 0.014 });
  addBodyPanel(b, M, torso, { mat: 'apron', joint: 'Chest', y0: 0.652, y1: 0.702, halfDeg: 46, pad: 0.014, rows: 3, cols: 11, thickness: 0.014 });
  for (const s of SIDES) {
    const c = torso.pointOn(s * 0.106, 0.691, 0.03);
    const u = unit(cross([0, 1, 0], c.n));
    const v = cross(c.n, u);
    addButton(b, M, { joint: 'Chest', center: c.p, u, v, n: c.n, radius: 0.0145, mat: 'brass', thick: 0.008 });
  }
  // Flared apron skirt over the belly and knees, cream hem trim.
  const APRON = [
    { y: 0.2, rx: 0.3, rz: 0.245 },
    { y: 0.26, rx: 0.288, rz: 0.235 },
    { y: 0.33, rx: 0.27, rz: 0.22 },
    { y: 0.41, rx: 0.245, rz: 0.198 },
    { y: 0.49, rx: 0.225, rz: 0.18 },
    { y: 0.552, rx: 0.208, rz: 0.164 },
  ];
  const apronRows = APRON.map((r) => ({ ...r }));
  const apronAngles = Array.from({ length: 11 }, (_, i) => (-58 + (116 * i) / 10) * (Math.PI / 180));
  b.addPanel({ mat: M.apron, joint: 'Hips', rows: apronRows, angles: apronAngles, thickness: 0.012, matInner: M.apronShade });
  const trimRows = [
    { y: 0.2, rx: 0.303, rz: 0.248 },
    { y: 0.208, rx: 0.301, rz: 0.246 },
    { y: 0.231, rx: 0.2945, rz: 0.24 },
  ];
  b.addPanel({ mat: M.apronTrim, joint: 'Hips', rows: trimRows, angles: apronAngles, thickness: 0.008 });
  // Cream apron pocket with a wooden spoon poking out.
  {
    const rows = [
      { y: 0.33, rx: 0.284, rz: 0.233 },
      { y: 0.38, rx: 0.274, rz: 0.224 },
      { y: 0.43, rx: 0.262, rz: 0.213 },
    ];
    const angles = Array.from({ length: 7 }, (_, i) => (-18 + (36 * i) / 6) * (Math.PI / 180));
    b.addPanel({ mat: M.apronTrim, joint: 'Hips', rows, angles, thickness: 0.01 });
    b.addPanel({
      mat: M.apronTrim,
      joint: 'Hips',
      rows: [
        { y: 0.424, rx: 0.265, rz: 0.216 },
        { y: 0.436, rx: 0.262, rz: 0.213 },
      ],
      angles: Array.from({ length: 7 }, (_, i) => (-18.5 + (37 * i) / 6) * (Math.PI / 180)),
      thickness: 0.007,
    });
    // Wooden spoon: handle from the pocket, bowl above it.
    b.addOval({ mat: M.leather, joint: 'Hips', center: [0.055, 0.472, 0.196], radii: [0.012, 0.055, 0.011], rot: [0, 0, -8], segments: 9, bands: 5 });
    b.addOval({ mat: M.leather, joint: 'Hips', center: [0.047, 0.532, 0.189], radii: [0.026, 0.033, 0.012], rot: [0, 0, -8], segments: 10, bands: 5 });
  }
  // Teal waistband + bow at the back.
  {
    b.addLoftY({
      mat: M.apronShade,
      joint: 'Spine',
      rings: [
        { y: 0.544, rx: 0.216, rz: 0.174 },
        { y: 0.576, rx: 0.214, rz: 0.172 },
      ],
      sides: 18,
      phase: Math.PI / 18,
      capBottom: false,
      capTop: false,
    });
    addBow(b, M, { joint: 'Spine', center: [0, 0.56, -0.204], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, -1], mat: 'apron', size: 0.95, tails: true, tailLength: 0.1 });
  }
  // Leather coin pouch on the right hip, with flap and brass clasp.
  {
    b.addOval({ mat: M.leather, joint: 'Hips', center: [-0.218, 0.5, 0.045], radii: [0.05, 0.06, 0.04], rot: [0, 0, 8], segments: 10, bands: 5 });
    b.addOval({ mat: M.leatherShade, joint: 'Hips', center: [-0.218, 0.532, 0.052], radii: [0.05, 0.03, 0.038], rot: [0, 0, 8], segments: 10, bands: 4 });
    addButton(b, M, { joint: 'Hips', center: [-0.221, 0.512, 0.09], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1], radius: 0.015, mat: 'brass', thick: 0.009 });
  }
}
