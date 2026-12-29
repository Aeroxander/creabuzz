// designs/cow.mjs — Clover, the farm cow.
//
// A cream, barrel-bodied cow with soft chocolate patches (flank, shoulder,
// rump, one eye, one shank), a big pink muzzle with nostrils and a smile, wide
// lashed eyes, small ivory horns, sideways cream ears with pink insides, brown
// hooves, a small pink udder and a red collar carrying a brass bell. Roughly
// 1.33 m to the horn tips and 1.38 m nose to tail.

import { add, cross, scale, unit } from '../lib/mesh.mjs';
import { blob, patch, eye, blush, tube, chain, bell, ell, frameOn, DEG } from './common.mjs';

export function design(b, M) {
  const S = M;

  // ------------------------------------------------------------- torso ------
  const bodyE = ell([0, 0.73, -0.1], [0.33, 0.3, 0.42]);
  const chestE = ell([0, 0.76, 0.16], [0.3, 0.29, 0.33]);
  blob(b, S, 'cream', 'Body', bodyE.c, bodyE.r, { seg: 16, bands: 8 });
  blob(b, S, 'cream', 'Chest', chestE.c, chestE.r, { seg: 16, bands: 8 });
  blob(b, S, 'creamLight', 'Body', [0, 0.53, 0.02], [0.225, 0.13, 0.28], { seg: 14, bands: 7 });
  // chocolate coat patches (proud soft blobs that read as plush patches)
  patch(b, S, 'patch', 'Body', bodyE, 72, 12, 0.17, 0.14, 0.042, { lift: 0.002, seg: 14, bands: 6 });
  patch(b, S, 'patch', 'Body', bodyE, -85, -2, 0.15, 0.16, 0.042, { lift: 0.002, seg: 14, bands: 6 });
  patch(b, S, 'patch', 'Body', bodyE, 138, 22, 0.13, 0.12, 0.036, { lift: 0.002, seg: 12, bands: 5 });
  patch(b, S, 'patchLight', 'Body', bodyE, 18, 62, 0.12, 0.1, 0.032, { lift: 0.002, seg: 12, bands: 5 });
  patch(b, S, 'patch', 'Body', bodyE, 42, -32, 0.1, 0.09, 0.03, { lift: 0.002, seg: 10, bands: 5 });
  patch(b, S, 'patch', 'Chest', chestE, -55, 16, 0.115, 0.11, 0.036, { lift: 0.002, seg: 12, bands: 5 });
  patch(b, S, 'patchLight', 'Chest', chestE, 62, -22, 0.1, 0.085, 0.03, { lift: 0.002, seg: 12, bands: 5 });

  // ------------------------------------------------------------- neck -------
  tube(b, S, 'cream', 'Neck', [0, 0.82, 0.28], [0, 0.985, 0.4], 0.215, 0.175, 14);

  // ------------------------------------------------------------- tail -------
  chain(b, S, {
    joints: ['Tail1', 'Tail1', 'Tail2'],
    mats: ['cream', 'cream', 'patch'],
    pts: [
      [0, 0.84, -0.47],
      [0, 0.72, -0.55],
      [0, 0.58, -0.58],
      [0, 0.48, -0.575],
    ],
    radii: [0.05, 0.042, 0.034, 0.028],
    sides: 9,
    ballJoint: 'Tail2',
    balls: true,
  });
  blob(b, S, 'patch', 'Tail2', [0, 0.43, -0.575], [0.052, 0.085, 0.052], { seg: 10, bands: 5 });

  // ------------------------------------------------------------- udder ------
  blob(b, S, 'udder', 'Body', [0, 0.47, -0.22], [0.12, 0.1, 0.14], { seg: 12, bands: 6 });
  for (const sx of [1, -1]) {
    for (const z of [-0.16, -0.28]) {
      tube(b, S, 'udder', 'Body', [0.048 * sx, 0.42, z], [0.05 * sx, 0.33, z], 0.026, 0.016, 8);
    }
  }

  // ------------------------------------------------------------- legs -------
  // Cream stockings, a chocolate patch on the front-left shank, brown hooves.
  const leg = (legJoint, pawJoint, x, z, shankMat) => {
    blob(b, S, 'cream', legJoint, [x, 0.5, z], [0.118, 0.125, 0.125], { seg: 12, bands: 6 });
    tube(b, S, 'cream', legJoint, [x, 0.52, z], [x, 0.215, z], 0.105, 0.075, 12);
    tube(b, S, shankMat, pawJoint, [x, 0.235, z], [x, 0.1, z], 0.072, 0.066, 12);
    b.addLoftY({
      mat: S.hoof,
      joint: pawJoint,
      rings: [
        { y: 0, rx: 0.086, rz: 0.096, cx: x, cz: z + 0.012 },
        { y: 0.055, rx: 0.082, rz: 0.088, cx: x, cz: z + 0.012 },
        { y: 0.11, rx: 0.074, rz: 0.076, cx: x, cz: z + 0.008 },
      ],
      sides: 12,
      capBottom: true,
      capTop: true,
    });
  };
  leg('LegFL', 'PawFL', 0.19, 0.26, 'patch');
  leg('LegFR', 'PawFR', -0.19, 0.26, 'cream');
  leg('LegBL', 'PawBL', 0.2, -0.3, 'cream');
  leg('LegBR', 'PawBR', -0.2, -0.3, 'cream');

  // ------------------------------------------------------------- collar -----
  b.addTorus({ mat: S.collarRed, joint: 'Chest', center: [0, 0.87, 0.34], axis: unit([0, 0.8, 0.6]), r: 0.185, rRadial: 0.026, rAxial: 0.04, sides: 18, tubeSides: 6 });
  bell(b, S, { joint: 'Bell', center: [0, 0.69, 0.55], r: 0.072, strapFrom: [0, 0.765, 0.49], strapMat: 'collarRed', strapR: 0.014 });

  // ------------------------------------------------------------- head -------
  const head = ell([0, 1.0, 0.43], [0.255, 0.24, 0.25]);
  const muzzle = ell([0, 0.9, 0.635], [0.165, 0.125, 0.115]);
  blob(b, S, 'cream', 'Head', head.c, head.r, { seg: 16, bands: 8 });
  // chocolate eye patch (animal's right), forehead patch, ear-side fleck
  patch(b, S, 'patch', 'Head', head, -34, 12, 0.105, 0.112, 0.024, { lift: 0.002, seg: 14, bands: 6 });
  patch(b, S, 'patch', 'Head', head, 12, 42, 0.075, 0.056, 0.022, { lift: 0.002, seg: 12, bands: 5 });
  // pink muzzle
  blob(b, S, 'muzzlePink', 'Head', muzzle.c, muzzle.r, { seg: 14, bands: 7 });
  blob(b, S, 'creamLight', 'Head', [0, 0.83, 0.7], [0.09, 0.045, 0.06], { seg: 10, bands: 5 });
  for (const s of [1, -1]) blob(b, S, 'darkBrown', 'Head', [0.06 * s, 0.928, 0.738], [0.022, 0.028, 0.016], { seg: 10, bands: 5 });
  blob(b, S, 'mouth', 'Head', [0, 0.858, 0.744], [0.046, 0.014, 0.014], { seg: 12, bands: 5 });

  // big lashed eyes, brows and blush
  for (const s of [1, -1]) {
    eye(b, S, 'Head', head, 36 * s, 12, { ru: 0.058, rv: 0.072, depth: 0.032, glint: 0.018 });
    patch(b, S, 'brow', 'Head', head, 33 * s, 31, 0.05, 0.018, 0.014, { lift: 0.004, tiltDeg: 15 * s, seg: 10, bands: 4 });
    blush(b, S, 'Head', head, 56 * s, -8, 0.055, 0.034);
    // three little lashes on the upper outer corner
    const f = frameOn(head, 36 * s, 12);
    const c = add(f.center, scale(f.n, 0.006));
    const outer = scale(f.u, s);
    for (const [ou, ov, lu, lv] of [[0.82, 0.74, 0.52, 0.46], [0.5, 0.9, 0.36, 0.52], [0.94, 0.42, 0.46, 0.18]]) {
      const base = add(c, add(scale(outer, 0.058 * ou), scale(f.v, 0.072 * ov)));
      const tip = add(base, add(scale(outer, 0.058 * lu), scale(f.v, 0.072 * lv)));
      tube(b, S, 'eye', 'Head', base, tip, 0.008, 0.003, 6);
    }
  }

  // horns: ivory, curving up and out
  for (const s of [1, -1]) {
    chain(b, S, {
      joint: 'Head',
      mats: ['horn', 'hornTip'],
      pts: [
        [0.1 * s, 1.215, 0.43],
        [0.14 * s, 1.275, 0.43],
        [0.195 * s, 1.312, 0.437],
      ],
      radii: [0.048, 0.036, 0.016],
      sides: 9,
      balls: true,
      ballMat: 'horn',
    });
  }

  // sideways ears with pink insides and chocolate tips
  for (const s of [1, -1]) {
    const joint = s > 0 ? 'Ear.L' : 'Ear.R';
    blob(b, S, 'cream', joint, [0.3 * s, 1.055, 0.395], [0.1, 0.05, 0.078], { rot: [0, 0, -18 * s], seg: 12, bands: 6 });
    blob(b, S, 'innerEar', joint, [0.315 * s, 1.048, 0.43], [0.06, 0.028, 0.045], { rot: [0, 0, -18 * s], seg: 10, bands: 5 });
    blob(b, S, 'patch', joint, [0.375 * s, 1.02, 0.39], [0.036, 0.028, 0.036], { rot: [0, 0, -18 * s], seg: 8, bands: 4 });
  }
}
