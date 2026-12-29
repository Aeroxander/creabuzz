// designs/sheep.mjs — Poppy, the farm sheep.
//
// A cloud of cream wool puffs on short mocha legs with dark hooves, a mocha
// face and muzzle, big shiny eyes, floppy ears with pink insides, and a pair of
// curled ram horns. A little leather collar carries a brass bell under the
// chin. About 0.92 m tall including the forelock tuft and horns.

import { blob, patch, eye, blush, tube, chain, bell, ell, DEG } from './common.mjs';

export function design(b, M) {
  const S = M;

  // ------------------------------------------------------------- wool -------
  const bodyE = ell([0, 0.53, -0.03], [0.22, 0.2, 0.3]);
  blob(b, S, 'wool', 'Body', bodyE.c, bodyE.r, { seg: 14, bands: 7 });
  // fluffy cloud puffs (alternating wool tones so overlapping puffs stay legible)
  const puffs = [
    ['Body', [0, 0.69, -0.12], [0.105, 0.1, 0.105], 'wool'],
    ['Body', [0.03, 0.7, 0.035], [0.095, 0.09, 0.1], 'woolShade'],
    ['Body', [0.2, 0.56, -0.1], [0.11, 0.105, 0.115], 'wool'],
    ['Body', [-0.2, 0.57, 0.0], [0.105, 0.1, 0.11], 'woolShade'],
    ['Body', [0, 0.56, -0.32], [0.11, 0.105, 0.105], 'wool'],
    ['Body', [0.09, 0.46, -0.28], [0.09, 0.085, 0.09], 'woolShade'],
    ['Body', [-0.08, 0.48, -0.3], [0.09, 0.085, 0.09], 'wool'],
    ['Body', [0.15, 0.42, -0.05], [0.09, 0.082, 0.095], 'woolShade'],
    ['Body', [-0.14, 0.42, 0.03], [0.085, 0.08, 0.09], 'wool'],
    ['Body', [0.06, 0.71, -0.24], [0.08, 0.075, 0.085], 'woolShade'],
    ['Body', [-0.08, 0.68, -0.2], [0.085, 0.08, 0.09], 'wool'],
    ['Chest', [-0.03, 0.67, 0.16], [0.09, 0.085, 0.095], 'wool'],
    ['Chest', [0.17, 0.52, 0.14], [0.095, 0.09, 0.095], 'woolShade'],
    ['Chest', [-0.18, 0.51, 0.1], [0.1, 0.095, 0.1], 'wool'],
    ['Chest', [0, 0.51, 0.225], [0.115, 0.115, 0.1], 'woolShade'],
    ['Chest', [0.08, 0.45, 0.19], [0.08, 0.078, 0.08], 'wool'],
    ['Chest', [-0.08, 0.54, 0.2], [0.075, 0.072, 0.075], 'woolShade'],
    ['Chest', [0, 0.6, 0.19], [0.085, 0.08, 0.085], 'wool'],
    ['Chest', [0.1, 0.62, 0.14], [0.075, 0.07, 0.075], 'wool'],
    ['Chest', [-0.1, 0.64, 0.15], [0.075, 0.07, 0.075], 'woolShade'],
  ];
  for (const [joint, c, r, mat] of puffs) blob(b, S, mat, joint, c, r, { seg: 10, bands: 5 });

  // ------------------------------------------------------------- legs -------
  // short mocha legs, dark hooves and a wool cuff at the top
  const leg = (legJoint, pawJoint, x, z) => {
    blob(b, S, 'wool', legJoint, [x, 0.385, z], [0.072, 0.062, 0.072], { seg: 10, bands: 5 });
    tube(b, S, 'mocha', legJoint, [x, 0.4, z], [x, 0.2, z], 0.056, 0.043, 10);
    tube(b, S, 'mocha', pawJoint, [x, 0.21, z], [x, 0.085, z], 0.042, 0.038, 10);
    b.addLoftY({
      mat: S.hoof,
      joint: pawJoint,
      rings: [
        { y: 0, rx: 0.048, rz: 0.056, cx: x, cz: z + 0.01 },
        { y: 0.055, rx: 0.046, rz: 0.05, cx: x, cz: z + 0.01 },
        { y: 0.085, rx: 0.04, rz: 0.042, cx: x, cz: z + 0.006 },
      ],
      sides: 10,
      capBottom: true,
      capTop: true,
    });
  };
  leg('LegFL', 'PawFL', 0.115, 0.14);
  leg('LegFR', 'PawFR', -0.115, 0.14);
  leg('LegBL', 'PawBL', 0.12, -0.18);
  leg('LegBR', 'PawBR', -0.12, -0.18);

  // ------------------------------------------------------------- tail -------
  blob(b, S, 'wool', 'Tail', [0, 0.585, -0.39], [0.078, 0.08, 0.075], { seg: 10, bands: 5 });
  blob(b, S, 'woolShade', 'Tail', [0.01, 0.61, -0.45], [0.05, 0.055, 0.048], { seg: 8, bands: 4 });

  // ------------------------------------------------------------- neck -------
  tube(b, S, 'wool', 'Neck', [0, 0.64, 0.2], [0, 0.74, 0.3], 0.115, 0.095, 12);

  // ------------------------------------------------------------- head -------
  const face = ell([0, 0.735, 0.34], [0.12, 0.125, 0.12]);
  blob(b, S, 'mocha', 'Head', face.c, face.r, { seg: 14, bands: 7 });
  // lighter muzzle with dark nose and a small smile
  blob(b, S, 'muzzle', 'Head', [0, 0.675, 0.42], [0.066, 0.056, 0.062], { seg: 12, bands: 6 });
  blob(b, S, 'darkBrown', 'Head', [0, 0.69, 0.478], [0.03, 0.022, 0.02], { seg: 10, bands: 5 });
  blob(b, S, 'mouth', 'Head', [0, 0.652, 0.48], [0.028, 0.011, 0.012], { seg: 10, bands: 4 });
  // eyes, brows, blush
  for (const s of [1, -1]) {
    eye(b, S, 'Head', face, 42 * s, 8, { ru: 0.032, rv: 0.04, depth: 0.02, glint: 0.011 });
    patch(b, S, 'brow', 'Head', face, 38 * s, 26, 0.026, 0.009, 0.01, { lift: 0.003, tiltDeg: 12 * s, seg: 8, bands: 4 });
    blush(b, S, 'Head', face, 60 * s, -10, 0.03, 0.018);
  }
  // wool cap, side curls, forelock and top tuft
  blob(b, S, 'wool', 'Head', [0, 0.825, 0.31], [0.132, 0.075, 0.115], { seg: 12, bands: 6 });
  blob(b, S, 'woolShade', 'Head', [0.085, 0.805, 0.3], [0.075, 0.072, 0.075], { seg: 10, bands: 5 });
  blob(b, S, 'wool', 'Head', [-0.085, 0.805, 0.3], [0.075, 0.072, 0.075], { seg: 10, bands: 5 });
  blob(b, S, 'wool', 'Head', [0, 0.845, 0.4], [0.07, 0.05, 0.055], { seg: 10, bands: 5 });
  blob(b, S, 'woolShade', 'Head', [0.03, 0.872, 0.435], [0.034, 0.032, 0.034], { seg: 8, bands: 4 });
  blob(b, S, 'wool', 'Head', [0, 0.87, 0.3], [0.056, 0.055, 0.056], { seg: 8, bands: 4 });

  // ears: mocha with pink insides, drooping sideways under the wool cap
  for (const s of [1, -1]) {
    const joint = s > 0 ? 'Ear.L' : 'Ear.R';
    blob(b, S, 'mocha', joint, [0.165 * s, 0.775, 0.3], [0.075, 0.04, 0.052], { rot: [0, 0, -28 * s], seg: 12, bands: 6 });
    blob(b, S, 'innerEar', joint, [0.175 * s, 0.768, 0.325], [0.042, 0.022, 0.03], { rot: [0, 0, -28 * s], seg: 10, bands: 5 });
  }

  // curled ram horns: a spiral swept beside each ear, horn -> hornShade tip
  for (const s of [1, -1]) {
    const joint = s > 0 ? 'Horn.L' : 'Horn.R';
    const pts = [];
    const radii = [];
    const N = 9;
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1);
      const theta = (80 + 450 * t) * DEG;
      pts.push([s * (0.14 + 0.045 * t), 0.8 + 0.078 * Math.cos(theta), 0.245 + 0.078 * Math.sin(theta)]);
      radii.push(0.046 - 0.033 * t);
    }
    chain(b, S, {
      joint,
      mats: ['horn', 'horn', 'horn', 'horn', 'hornShade', 'hornShade', 'hornShade', 'hornShade'],
      pts,
      radii,
      sides: 8,
      balls: true,
      ballMat: 'horn',
    });
    // wool curl hiding the horn root
    blob(b, S, 'wool', joint, [0.125 * s, 0.848, 0.33], [0.055, 0.05, 0.055], { seg: 8, bands: 4 });
  }

  // ------------------------------------------------------------- collar -----
  b.addTorus({ mat: S.collar, joint: 'Chest', center: [0, 0.665, 0.25], axis: [0, 0.8, 0.6], r: 0.105, rRadial: 0.02, rAxial: 0.03, sides: 16, tubeSides: 6 });
  bell(b, S, { joint: 'Bell', center: [0, 0.56, 0.365], r: 0.058, strapFrom: [0, 0.598, 0.335], strapMat: 'collar', strapR: 0.012 });
}
