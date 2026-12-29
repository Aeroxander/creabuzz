// designs/dog.mjs — Biscuit, the farm dog.
//
// Honey/cream short-legged pup: chunky bean body, big round head, floppy
// chocolate ears, cream muzzle, chest bib and paws, red collar with a green
// leaf tag, and a curled tail that wags over the back. Roughly 0.74 m tall and
// 0.96 m nose-to-tail (including tag/ears), so it fits the 0.55–0.75 m and
// 0.75–1.0 m budgets while still reading as a puppy beside the 1.3 m cast.

import { add, cross, scale, unit } from '../lib/mesh.mjs';
import { blob, ovalAxes, patch, eye, blush, tube, chain, leafTag, ell } from './common.mjs';

export function design(b, M) {
  const S = M;

  // ------------------------------------------------------------- torso ------
  // Two overlapping bean ovals: rear (Body) and chest (Chest, breathes).
  blob(b, S, 'honey', 'Body', [0, 0.35, -0.09], [0.165, 0.17, 0.22], { seg: 14, bands: 7 });
  blob(b, S, 'honey', 'Chest', [0, 0.37, 0.1], [0.155, 0.165, 0.2], { seg: 14, bands: 7 });
  // cream tummy and chest bib
  blob(b, S, 'cream', 'Body', [0, 0.268, 0.0], [0.118, 0.086, 0.19], { seg: 12, bands: 6 });
  blob(b, S, 'cream', 'Chest', [0, 0.352, 0.243], [0.098, 0.122, 0.072], { seg: 12, bands: 6 });
  // soft honey highlight on the rump and shoulder
  blob(b, S, 'honeyLight', 'Body', [0, 0.46, -0.17], [0.1, 0.055, 0.11], { seg: 10, bands: 5 });
  // neck
  tube(b, S, 'honey', 'Neck', [0, 0.42, 0.21], [0, 0.53, 0.315], 0.12, 0.102, 12);

  // ------------------------------------------------------------- tail -------
  chain(b, S, {
    joint: 'Tail2',
    joints: ['Tail1', 'Tail1', 'Tail2', 'Tail2', 'Tail2'],
    mats: ['honey', 'honey', 'honey', 'cream', 'cream'],
    pts: [
      [0, 0.45, -0.25],
      [0, 0.53, -0.31],
      [0, 0.61, -0.3],
      [0, 0.655, -0.23],
      [0, 0.64, -0.16],
      [0, 0.6, -0.135],
    ],
    radii: [0.052, 0.058, 0.052, 0.042, 0.032, 0.018],
    sides: 9,
    balls: true,
  });
  // rump fluff around the tail root
  blob(b, S, 'honey', 'Body', [0, 0.47, -0.27], [0.085, 0.075, 0.06], { seg: 10, bands: 5 });

  // ------------------------------------------------------------- legs -------
  const leg = (legJoint, pawJoint, x, z) => {
    // honey thigh, chunkier at the hip
    blob(b, S, 'honey', legJoint, [x, 0.298, z], [0.074, 0.088, 0.08], { seg: 10, bands: 5 });
    tube(b, S, 'honey', legJoint, [x, 0.325, z], [x, 0.19, z + 0.002], 0.066, 0.056, 10);
    // cream knee-sock covers the Paw joint (the knee) and overlaps the honey thigh
    tube(b, S, 'cream', pawJoint, [x, 0.235, z + 0.003], [x, 0.15, z + 0.004], 0.06, 0.055, 10);
    // round sock + paw + three toes; the foot blob's lowest point is y = 0
    blob(b, S, 'cream', pawJoint, [x, 0.105, z + 0.01], [0.056, 0.08, 0.068], { seg: 10, bands: 5 });
    blob(b, S, 'cream', pawJoint, [x, 0.045, z + 0.04], [0.064, 0.045, 0.09], { seg: 12, bands: 6 });
    for (const dx of [-0.036, 0, 0.036]) {
      blob(b, S, 'cream', pawJoint, [x + dx, 0.032, z + 0.116 + (dx === 0 ? 0.008 : 0)], [0.026, 0.03, 0.034], { seg: 8, bands: 4 });
    }
  };
  leg('LegFL', 'PawFL', 0.105, 0.13);
  leg('LegFR', 'PawFR', -0.105, 0.13);
  leg('LegBL', 'PawBL', 0.11, -0.17);
  leg('LegBR', 'PawBR', -0.11, -0.17);

  // ------------------------------------------------------------- collar -----
  // Red band around the tilted neck, with a brass leaf-tag ring.
  b.addTorus({ mat: S.collarRed, joint: 'Chest', center: [0, 0.48, 0.275], axis: unit([0, 0.72, 0.69]), r: 0.108, rRadial: 0.02, rAxial: 0.032, sides: 16, tubeSides: 6 });
  leafTag(b, S, { joint: 'Chest', top: [0, 0.386, 0.368], width: 0.05, height: 0.084, thickness: 0.014, leaf: 'leaf', vein: 'leafDark', ring: 'brass', tiltX: 8 });

  // ------------------------------------------------------------- head -------
  const head = ell([0, 0.56, 0.35], [0.185, 0.16, 0.175]);
  const muzzle = ell([0, 0.512, 0.49], [0.1, 0.08, 0.085]);
  blob(b, S, 'honey', 'Head', head.c, head.r, { seg: 16, bands: 8 });
  // forehead highlight + little honey top-knot
  patch(b, S, 'honeyLight', 'Head', head, 0, 34, 0.05, 0.038, 0.012, { lift: 0.004 });
  blob(b, S, 'honey', 'Head', [0, 0.708, 0.36], [0.045, 0.032, 0.052], { seg: 10, bands: 5 });
  blob(b, S, 'honey', 'Head', [0.04, 0.702, 0.345], [0.034, 0.028, 0.04], { seg: 8, bands: 4 });
  blob(b, S, 'honey', 'Head', [-0.04, 0.702, 0.345], [0.034, 0.028, 0.04], { seg: 8, bands: 4 });
  // cream muzzle and bridge
  blob(b, S, 'cream', 'Head', muzzle.c, muzzle.r, { seg: 14, bands: 7 });
  blob(b, S, 'cream', 'Head', [0, 0.556, 0.47], [0.062, 0.046, 0.058], { seg: 10, bands: 5 });
  // dark nose with a wet highlight
  blob(b, S, 'nose', 'Head', [0, 0.535, 0.566], [0.036, 0.028, 0.023], { seg: 12, bands: 6 });
  blob(b, S, 'eyeShine', 'Head', [0.012, 0.545, 0.584], [0.009, 0.006, 0.005], { seg: 8, bands: 4 });
  // open smile + pink tongue
  blob(b, S, 'mouth', 'Head', [0, 0.487, 0.575], [0.043, 0.016, 0.014], { seg: 12, bands: 5 });
  blob(b, S, 'tongue', 'Head', [0, 0.468, 0.57], [0.028, 0.032, 0.026], { seg: 10, bands: 5 });

  // face: big glossy eyes, brows, blush
  for (const s of [1, -1]) {
    const yaw = 33 * s;
    eye(b, S, 'Head', head, yaw, 8, { ru: 0.04, rv: 0.05, depth: 0.026, glint: 0.013 });
    patch(b, S, 'brow', 'Head', head, 31 * s, 28, 0.035, 0.012, 0.014, { lift: 0.004, tiltDeg: 15 * s, seg: 10, bands: 4 });
    blush(b, S, 'Head', head, 62 * s, -12, 0.05, 0.028);
  }

  // ------------------------------------------------------------- ears -------
  // Long floppy chocolate ears hanging from the sides of the head. Each ear's
  // pivot (the Ear.L/R joint) is at its top inner edge so it can flop.
  for (const s of [1, -1]) {
    const joint = s > 0 ? 'Ear.L' : 'Ear.R';
    const pivot = [0.155 * s, 0.6, 0.34];
    const v = unit([0.3 * s, -1, 0.03]); // down and slightly out
    const n = unit([0.95 * s, 0.15, 0.3]); // facing outward / a little forward
    const u = unit(cross(v, n));
    const center = add(pivot, add(scale(v, 0.105), scale(n, 0.015)));
    ovalAxes(b, S, 'ear', joint, center, [u, v, n], [0.062, 0.135, 0.03], { seg: 12, bands: 6 });
    ovalAxes(b, S, 'earInner', joint, add(center, scale(n, 0.026)), [u, v, n], [0.038, 0.098, 0.014], { seg: 10, bands: 5 });
    // honey root tuft hides the seam against the head
    blob(b, S, 'honey', joint, add(pivot, add(scale(v, 0.012), scale(n, 0.01))), [0.042, 0.052, 0.042], { seg: 10, bands: 5 });
  }
}
