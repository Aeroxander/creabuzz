// designs/hen.mjs — Nutmeg, the farm hen.
//
// A round buff-hen with a cream breast and belly, cinnamon speckles scattered
// over her back and flanks, a four-lobed red comb, red wattles, a golden beak
// and feet, and a fanned tail. Two chunky legs with three forward toes give her
// a lively high-step walk and a head-bobbing peck in Idle. ~0.48 m tall.

import { blob, ovalAxes, patch, eye, blush, tube, ell } from './common.mjs';

export function design(b, M) {
  const S = M;

  // ------------------------------------------------------------- body -------
  const body = ell([0, 0.225, -0.01], [0.135, 0.145, 0.17]);
  const chest = ell([0, 0.25, 0.065], [0.12, 0.13, 0.125]);
  blob(b, S, 'buff', 'Body', body.c, body.r, { seg: 14, bands: 7 });
  blob(b, S, 'buffLight', 'Chest', chest.c, chest.r, { seg: 14, bands: 7 });
  blob(b, S, 'cream', 'Body', [0, 0.15, 0.02], [0.105, 0.09, 0.13], { seg: 12, bands: 6 });
  // soft highlight on the back + a fluffy breast ruff
  blob(b, S, 'buffLight', 'Body', [0, 0.33, -0.07], [0.085, 0.055, 0.11], { seg: 10, bands: 5 });
  blob(b, S, 'buffLight', 'Chest', [0, 0.34, 0.11], [0.042, 0.045, 0.04], { seg: 8, bands: 4 });
  blob(b, S, 'buffLight', 'Chest', [0.045, 0.325, 0.1], [0.03, 0.036, 0.032], { seg: 8, bands: 4 });
  blob(b, S, 'buffLight', 'Chest', [-0.045, 0.325, 0.1], [0.03, 0.036, 0.032], { seg: 8, bands: 4 });

  // speckled plumage: cinnamon flecks on the back and flanks (both sides)
  const flecks = [
    [0, 62, 0.03, 0.024],
    [8, 35, 0.024, 0.02],
    [-12, 30, 0.026, 0.022],
    [55, 30, 0.024, 0.02],
    [-58, 26, 0.026, 0.02],
    [80, 8, 0.022, 0.018],
    [-82, 2, 0.026, 0.02],
    [112, 14, 0.028, 0.022],
    [-110, 22, 0.026, 0.02],
    [70, -18, 0.022, 0.02],
    [-72, -14, 0.024, 0.02],
    [128, -8, 0.026, 0.022],
    [-134, 2, 0.024, 0.02],
    [95, 42, 0.024, 0.02],
    [-96, 40, 0.026, 0.022],
    [20, 8, 0.022, 0.018],
    [-24, 2, 0.024, 0.018],
  ];
  for (const [yaw, pitch, ru, rv] of flecks) patch(b, S, 'speckle', 'Body', body, yaw, pitch, ru, rv, 0.007, { lift: 0.002, seg: 10, bands: 4 });
  // two faint flecks on the cream breast so the pattern continues around
  patch(b, S, 'speckle', 'Chest', chest, 28, -28, 0.018, 0.014, 0.006, { lift: 0.002, seg: 8, bands: 3 });
  patch(b, S, 'speckle', 'Chest', chest, -34, -34, 0.016, 0.013, 0.006, { lift: 0.002, seg: 8, bands: 3 });

  // ------------------------------------------------------------- wings ------
  for (const s of [1, -1]) {
    const joint = s > 0 ? 'Wing.L' : 'Wing.R';
    // rounded folded wing on the flank
    ovalAxes(b, S, 'wing', joint, [0.132 * s, 0.245, -0.015], [[0, 0, 1], [0, 1, 0], [s, 0, 0]], [0.1, 0.088, 0.036], { seg: 12, bands: 6 });
    // lighter shoulder covert
    blob(b, S, 'buffLight', joint, [0.135 * s, 0.292, 0.025], [0.03, 0.05, 0.066], { seg: 10, bands: 5 });
    // three cream flight-feather tips stepping down the back of the wing
    blob(b, S, 'cream', joint, [0.138 * s, 0.21, -0.068], [0.024, 0.06, 0.032], { rot: [35, 0, -4 * s], seg: 10, bands: 5 });
    blob(b, S, 'cream', joint, [0.142 * s, 0.183, -0.096], [0.022, 0.062, 0.03], { rot: [38, 0, -6 * s], seg: 10, bands: 5 });
    blob(b, S, 'buffLight', joint, [0.144 * s, 0.156, -0.112], [0.02, 0.05, 0.028], { rot: [42, 0, -8 * s], seg: 10, bands: 5 });
    // a single wing-bar fleck
    blob(b, S, 'speckle', joint, [0.166 * s, 0.263, -0.03], [0.012, 0.026, 0.03], { seg: 8, bands: 4 });
  }

  // ------------------------------------------------------------- tail -------
  // Fan of four raised tail feathers with cream tips, alternating buff/dark.
  for (const [i, x] of [-0.066, -0.022, 0.022, 0.066].entries()) {
    const sign = Math.sign(x);
    const mat = i % 2 === 0 ? 'tailDark' : 'wing';
    const rot = [-35, 0, -12 * sign];
    blob(b, S, mat, 'Tail', [x, 0.365, -0.205], [0.03, 0.095, 0.032], { rot, seg: 12, bands: 6 });
    blob(b, S, 'cream', 'Tail', [x * 1.18, 0.43, -0.25], [0.022, 0.04, 0.024], { rot, seg: 8, bands: 4 });
    // dark band fleck near the feather base
    blob(b, S, 'speckle', 'Tail', [x * 0.62, 0.335, -0.165], [0.016, 0.024, 0.02], { rot: [-30, 0, 0], seg: 8, bands: 4 });
  }
  blob(b, S, 'buffLight', 'Tail', [0, 0.305, -0.15], [0.062, 0.045, 0.05], { seg: 10, bands: 5 });

  // ------------------------------------------------------------- neck -------
  tube(b, S, 'buff', 'Neck', [0, 0.3, 0.05], [0, 0.365, 0.075], 0.068, 0.056, 10);

  // ------------------------------------------------------------- head -------
  const head = ell([0, 0.372, 0.085], [0.082, 0.08, 0.086]);
  blob(b, S, 'buff', 'Head', head.c, head.r, { seg: 14, bands: 7 });
  for (const s of [1, -1]) {
    eye(b, S, 'Head', head, 48 * s, 8, { ru: 0.024, rv: 0.03, depth: 0.016, glint: 0.008 });
    blush(b, S, 'Head', head, 64 * s, -12, 0.025, 0.015);
  }
  // little cream cheek fluff under each eye
  blob(b, S, 'cream', 'Head', [0.062, 0.345, 0.115], [0.024, 0.026, 0.026], { seg: 8, bands: 4 });
  blob(b, S, 'cream', 'Head', [-0.062, 0.345, 0.115], [0.024, 0.026, 0.026], { seg: 8, bands: 4 });

  // four-lobed red comb
  const comb = [
    [[0, 0.438, 0.125], [0.02, 0.024, 0.024]],
    [[0, 0.452, 0.093], [0.024, 0.028, 0.028]],
    [[0, 0.448, 0.06], [0.022, 0.026, 0.026]],
    [[0, 0.436, 0.03], [0.018, 0.022, 0.022]],
  ];
  for (const [c, r] of comb) blob(b, S, 'comb', 'Comb', c, r, { seg: 10, bands: 5 });

  // golden beak (upper + lower) and red wattles
  tube(b, S, 'beak', 'Beak', [0, 0.372, 0.155], [0, 0.36, 0.224], 0.034, 0.006, 8);
  tube(b, S, 'beakDark', 'Beak', [0, 0.352, 0.155], [0, 0.348, 0.202], 0.022, 0.004, 8);
  blob(b, S, 'comb', 'Head', [0, 0.322, 0.154], [0.022, 0.03, 0.022], { seg: 10, bands: 5 });
  blob(b, S, 'comb', 'Head', [0.018, 0.33, 0.151], [0.016, 0.024, 0.018], { seg: 8, bands: 4 });
  blob(b, S, 'comb', 'Head', [-0.018, 0.33, 0.151], [0.016, 0.024, 0.018], { seg: 8, bands: 4 });

  // ------------------------------------------------------------- legs -------
  for (const s of [1, -1]) {
    const leg = s > 0 ? 'Leg.L' : 'Leg.R';
    const shank = s > 0 ? 'Shank.L' : 'Shank.R';
    const x = 0.055 * s;
    // feathered drumstick
    blob(b, S, 'buff', leg, [x, 0.117, 0.012], [0.042, 0.062, 0.054], { seg: 10, bands: 5 });
    blob(b, S, 'buffLight', leg, [x, 0.14, 0.005], [0.036, 0.035, 0.04], { seg: 8, bands: 4 });
    // golden shank, foot pad and toes (pad bottom = y 0)
    tube(b, S, 'legGold', shank, [x, 0.115, 0.012], [x, 0.03, 0.018], 0.018, 0.015, 8);
    blob(b, S, 'legGold', shank, [x, 0.017, 0.022], [0.027, 0.017, 0.034], { seg: 10, bands: 5 });
    tube(b, S, 'legGold', shank, [x, 0.02, 0.03], [x, 0.011, 0.108], 0.014, 0.008, 7);
    tube(b, S, 'legGold', shank, [x, 0.02, 0.028], [x + 0.034 * s, 0.011, 0.088], 0.012, 0.008, 7);
    tube(b, S, 'legGold', shank, [x, 0.02, 0.028], [x - 0.034 * s, 0.011, 0.088], 0.012, 0.008, 7);
    tube(b, S, 'legGold', shank, [x, 0.02, 0.012], [x, 0.011, -0.022], 0.011, 0.007, 6);
  }
}
