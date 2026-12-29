// designs/tilly.mjs — Tilly, the village gardener (optional fifth character).
//
// Twin copper braids tied with coral ribbon, a wide straw sun hat with a big
// ten-petal sunflower, freckles and a smile, sunflower-yellow blouse with
// rolled sleeves, moss-green bib overalls (leaf-emblem pocket, brass buttons,
// back pockets, turned cuffs), a warm brown canvas waist apron with cream hem
// trim, a pocket with a little carrot and a wooden trowel, and chunky work
// boots.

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
  addBow,
} from '../lib/design.mjs';
import { add, cross, scale, unit } from '../lib/mesh.mjs';

export function design(b, M, rig) {
  const torso = torsoShape(rig, rig.torsoWide, rig.torsoDeep);
  const eyeY = rig.headCY + 0.012;

  // ---- legs: moss overalls with turned cuffs, chunky work boots ------------
  for (const s of SIDES) {
    buildTrouserLeg(b, M, rig, s, {
      mat: 'overalls',
      cuff: 'denimLight',
      cuffBottomY: 0.198,
      cuffTopY: 0.24,
      thighR0: 0.091,
      thighR1: 0.078,
      kneeR: 0.081,
      shinR0: 0.077,
      shinR1: 0.073,
      shinEndY: 0.15,
    });
    buildBootFoot(b, M, rig, s, 'work', { boot: 'boot', cuff: 'bootCuff', sole: 'sole' });
  }

  // ---- torso: overalls waist, sunflower-yellow shirt above ------------------
  buildTorso(b, M, torso, (i) => (i <= 3 ? 'overalls' : 'shirt'));
  addCollar(b, M, rig, { mat: 'shirtShade', y0: rig.headPivotY - 0.036, y1: rig.headPivotY + 0.008, rx0: 0.09, rx1: 0.077, rz0: 0.084, rz1: 0.072 });

  // ---- arms: rolled yellow sleeves, bare forearms, mitten hands -------------
  for (const s of SIDES) buildArm(b, M, rig, s, { sleeve: 'shirt', cuff: 'shirtShade', sleeveT: 0.62 });

  // ---- head & face: hazel eyes, freckles, blush, closed smile --------------
  buildHeadBase(b, M, rig, { mouth: 'smile', freckles: true });

  // ---- copper hair, twin braids ---------------------------------------------
  hairMass(b, M, rig, { center: [0, rig.headCY + 0.02, -0.06], radii: [rig.headRX + 0.014, rig.headRY * 0.9, 0.15] });
  hairMass(b, M, rig, { center: [0, rig.headCY - 0.1, -0.122], radii: [0.156, 0.13, 0.076] });
  for (const s of SIDES) {
    hairMass(b, M, rig, { center: [s * (rig.headRX - 0.018), rig.headCY - 0.008, -0.01], radii: [0.042, 0.1, 0.086], rot: [0, 0, s * 5] });
    hairMass(b, M, rig, { center: [s * 0.175, rig.headCY - 0.04, 0.07], radii: [0.033, 0.086, 0.037], rot: [0, 0, s * -6] });
  }
  hairMass(b, M, rig, { center: [0, rig.headCY + 0.13, -0.006], radii: [rig.headRX * 0.93, 0.075, 0.17] });
  hairTuft(b, M, rig, { x: 0.102, y: eyeY + 0.163, rx: 0.055, ry: 0.06, rz: 0.032, tilt: -22 });
  hairTuft(b, M, rig, { x: 0.002, y: eyeY + 0.172, rx: 0.058, ry: 0.062, rz: 0.032, tilt: 14 });
  hairTuft(b, M, rig, { x: -0.096, y: eyeY + 0.163, rx: 0.056, ry: 0.06, rz: 0.032, tilt: 28 });
  for (const s of SIDES) {
    hairTuft(b, M, rig, { x: s * 0.155, y: eyeY + 0.062, rx: 0.036, ry: 0.066, rz: 0.028, tilt: -s * 30 });
  }

  // Twin braids over both shoulders, tied with coral ribbon.
  {
    const stations = [
      [0.185, 0.952, 0.0],
      [0.2, 0.91, 0.034],
      [0.202, 0.867, 0.063],
      [0.197, 0.823, 0.083],
      [0.187, 0.779, 0.096],
      [0.177, 0.74, 0.103],
    ];
    for (const s of SIDES) {
      stations.forEach(([x, y, z], i) => {
        hairMass(b, M, rig, { center: [s * x, y, z], radii: [0.044, 0.048, 0.04], rot: [10, 0, (i % 2 ? -1 : 1) * s * 22], segments: 10, bands: 5 });
      });
      const tie = [s * 0.169, 0.705, 0.108];
      b.addOval({ mat: M.ribbon, joint: 'Head', center: tie, radii: [0.034, 0.015, 0.034], rot: [12, 0, 0], segments: 10, bands: 4 });
      addBow(b, M, { joint: 'Head', center: [tie[0] + s * 0.004, tie[1] - 0.012, tie[2] + 0.026], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1], mat: 'ribbon', size: 0.66, tails: true, tailLength: 0.055 });
      hairMass(b, M, rig, { center: [tie[0] - s * 0.002, tie[1] - 0.054, tie[2] + 0.004], radii: [0.029, 0.047, 0.027], rot: [0, 0, s * 8], segments: 9, bands: 4 });
    }
  }

  // ---- wide straw sun hat with coral band and a big sunflower ---------------
  buildStrawHat(b, M, rig, {
    baseY: 1.165,
    topY: 1.3,
    crownR: 0.198,
    brimR: 0.34,
    droop: 0.05,
    bandMat: 'hatBand',
    bandH: 0.04,
    daisy: { angle: 48, radius: 0.079, lift: 0.004, petals: 10, petalMat: 'flowerPetal', centerMat: 'flowerCenter' },
  });

  // ---- moss-green bib overalls --------------------------------------------
  for (const s of SIDES) {
    addShoulderStrap(b, M, torso, { mat: 'overalls', joint: 'Chest', x: s * 0.1, width: 0.046, thickness: 0.016, frontY: 0.668, backY: 0.6, pad: 0.024 });
  }
  addBodyPanel(b, M, torso, { mat: 'overalls', joint: 'Spine', y0: 0.542, y1: 0.647, halfDeg: 40, pad: 0.012, rows: 4, cols: 9, thickness: 0.014 });
  addBodyPanel(b, M, torso, { mat: 'overalls', joint: 'Chest', y0: 0.636, y1: 0.686, halfDeg: 40, pad: 0.012, rows: 3, cols: 9, thickness: 0.014 });
  addBodyPanel(b, M, torso, { mat: 'denimDark', joint: 'Chest', y0: 0.678, y1: 0.688, halfDeg: 40.5, pad: 0.018, rows: 2, cols: 9, thickness: 0.008 });
  for (const s of SIDES) {
    const c = torso.pointOn(s * 0.096, 0.676, 0.03);
    const u = unit(cross([0, 1, 0], c.n));
    const v = cross(c.n, u);
    addButton(b, M, { joint: 'Chest', center: c.p, u, v, n: c.n, radius: 0.0145, mat: 'brass', thick: 0.008 });
  }
  // Leaf-emblem breast pocket.
  addBodyPanel(b, M, torso, { mat: 'denimLight', joint: 'Spine', y0: 0.568, y1: 0.634, halfDeg: 15, pad: 0.028, rows: 3, cols: 5, thickness: 0.011 });
  addBodyPanel(b, M, torso, { mat: 'apronTrim', joint: 'Spine', y0: 0.626, y1: 0.638, halfDeg: 15.5, pad: 0.033, rows: 2, cols: 5, thickness: 0.008 });
  {
    const c = torso.pointOn(0, 0.598, 0.038);
    const u = unit(cross([0, 1, 0], c.n));
    const v = cross(c.n, u);
    for (const s of [-1, 1]) {
      const dir = unit(add(scale(u, s * 0.85), scale(v, 0.52)));
      const perp = unit(add(scale(u, s * -0.52), scale(v, 0.85)));
      b.addOvalAxes({ mat: M.leaf, joint: 'Spine', center: add(c.p, add(scale(u, s * 0.017), scale(v, 0.004))), axes: [dir, perp, c.n], radii: [0.021, 0.011, 0.006], segments: 8, bands: 4 });
    }
    b.addOvalAxes({ mat: M.leaf, joint: 'Spine', center: add(c.p, scale(v, -0.014)), axes: [u, v, c.n], radii: [0.0045, 0.015, 0.005], segments: 6, bands: 3 });
  }
  // Back patch pockets + brass side buttons.
  for (const s of [-1, 1]) {
    addBodyPanel(b, M, torso, { mat: 'denimLight', joint: 'Hips', y0: 0.412, y1: 0.478, halfDeg: 11, centerDeg: 180 + s * 14, pad: 0.012, rows: 2, cols: 5, thickness: 0.01 });
    addBodyPanel(b, M, torso, { mat: 'denimDark', joint: 'Hips', y0: 0.472, y1: 0.48, halfDeg: 11.5, centerDeg: 180 + s * 14, pad: 0.016, rows: 2, cols: 5, thickness: 0.008 });
    const r = torso.radiiAt(0.532);
    addButton(b, M, { joint: 'Hips', center: [s * (r.rx + 0.008), 0.532, 0.016], u: [0, 0, 1], v: [0, 1, 0], n: [s, 0, 0.25], radius: 0.015, mat: 'brass', thick: 0.009 });
  }

  // ---- brown canvas waist apron: flared skirt, cream trim, pocket, trowel ---
  {
    const rows = [
      { y: 0.27, rx: 0.255, rz: 0.205 },
      { y: 0.33, rx: 0.243, rz: 0.196 },
      { y: 0.4, rx: 0.224, rz: 0.181 },
      { y: 0.47, rx: 0.205, rz: 0.166 },
      { y: 0.535, rx: 0.187, rz: 0.148 },
    ];
    const angles = Array.from({ length: 11 }, (_, i) => (-52 + (104 * i) / 10) * (Math.PI / 180));
    b.addPanel({ mat: M.apron, joint: 'Hips', rows, angles, thickness: 0.012, matInner: M.apronShade });
    const trimRows = [
      { y: 0.27, rx: 0.258, rz: 0.208 },
      { y: 0.278, rx: 0.256, rz: 0.206 },
      { y: 0.296, rx: 0.251, rz: 0.202 },
    ];
    b.addPanel({ mat: M.apronTrim, joint: 'Hips', rows: trimRows, angles: Array.from({ length: 11 }, (_, i) => (-52.5 + (105 * i) / 10) * (Math.PI / 180)), thickness: 0.008 });
    // Cream pocket with a little carrot and a wooden trowel handle.
    b.addPanel({
      mat: M.apronTrim,
      joint: 'Hips',
      rows: [
        { y: 0.345, rx: 0.252, rz: 0.206 },
        { y: 0.385, rx: 0.242, rz: 0.198 },
        { y: 0.425, rx: 0.231, rz: 0.189 },
      ],
      angles: Array.from({ length: 7 }, (_, i) => (-21 + (42 * i) / 6) * (Math.PI / 180)),
      thickness: 0.01,
    });
    b.addPanel({
      mat: M.apronTrim,
      joint: 'Hips',
      rows: [
        { y: 0.418, rx: 0.233, rz: 0.191 },
        { y: 0.431, rx: 0.229, rz: 0.187 },
      ],
      angles: Array.from({ length: 7 }, (_, i) => (-21.5 + (43 * i) / 6) * (Math.PI / 180)),
      thickness: 0.007,
    });
    // Carrot: orange body + two green leaves.
    b.addOval({ mat: M.ribbon, joint: 'Hips', center: [-0.035, 0.384, 0.214], radii: [0.011, 0.031, 0.008], rot: [0, 0, 8], segments: 9, bands: 4 });
    for (const s of [-1, 1]) {
      b.addOval({ mat: M.leaf, joint: 'Hips', center: [-0.035 + s * 0.009, 0.421, 0.214], radii: [0.008, 0.018, 0.006], rot: [0, 0, 8 + s * 22], segments: 8, bands: 4 });
    }
    // Wooden trowel handle peeking over the pocket, with a brass ferrule.
    b.addOval({ mat: M.boot, joint: 'Hips', center: [0.06, 0.47, 0.196], radii: [0.012, 0.046, 0.01], rot: [0, 0, -7], segments: 9, bands: 5 });
    b.addOval({ mat: M.brass, joint: 'Hips', center: [0.061, 0.446, 0.201], radii: [0.014, 0.009, 0.012], rot: [0, 0, -7], segments: 9, bands: 3 });
  }
  // Canvas waistband and a bow at the back.
  b.addLoftY({
    mat: M.apron,
    joint: 'Hips',
    rings: [
      { y: 0.522, rx: 0.198, rz: 0.159 },
      { y: 0.553, rx: 0.195, rz: 0.156 },
    ],
    sides: 16,
    phase: Math.PI / 16,
    capBottom: false,
    capTop: false,
  });
  addBow(b, M, { joint: 'Hips', center: [0, 0.538, -0.186], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, -1], mat: 'apron', size: 0.82, tails: true, tailLength: 0.072 });
}
