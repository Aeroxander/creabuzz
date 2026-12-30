// lib/clips.mjs — the shared five-clip performance for every HM chibi.
//
// Names/durations are fixed by the client contract:
//   Idle 2.0 s loop · Walk 1.0 s loop · Run 0.7 s loop · Jump 0.5 s one-shot · Use 0.6 s one-shot
//
// Torso/arm/head key data is the friendly performance template from this
// repo's older villager generator (scripts/world-assets/villager/villager.mjs),
// adapted here; the walking/running/jumping leg cycles are authored fresh for
// the short chibi legs. Every clip is auto-grounded: for each key the generator
// forward-kinematics-solves the boot soles with the hips at rest height and
// then lowers/raises the Hips bone so the lowest sole lands exactly on the
// intended ground/lift target for that key. That keeps both feet grounded for
// Idle/Use, adds a natural bob to Walk/Run, and guarantees the Jump arc.
//
// Coordinate conventions (glTF, character faces +Z, +X is the character's left):
//   X rotation = pitch (+ tips the upper body forward; + swings a hanging limb
//                 backward; + bends a knee; + points a foot's toe down)
//   Y rotation = yaw (+ turns the front toward +X)
//   Z rotation = side lean (+ raises the left arm sideways, - raises the right)
//   Euler order Z * Y * X, stored as a unit quaternion.

import { CLIP_CONTRACT, JOINT_NAMES } from '../characters.mjs';

export const DEG = Math.PI / 180;

export const quatMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

export function quatFromEuler([xDeg, yDeg, zDeg]) {
  const x = xDeg * DEG;
  const y = yDeg * DEG;
  const z = zDeg * DEG;
  const qx = [Math.sin(x / 2), 0, 0, Math.cos(x / 2)];
  const qy = [0, Math.sin(y / 2), 0, Math.cos(y / 2)];
  const qz = [0, 0, Math.sin(z / 2), Math.cos(z / 2)];
  const q = quatMul(quatMul(qz, qy), qx);
  const length = Math.hypot(q[0], q[1], q[2], q[3]);
  return q.map((v) => v / length);
}

const PARENT = {
  Root: null,
  Hips: 'Root',
  Spine: 'Hips',
  Chest: 'Spine',
  Head: 'Chest',
  'UpperArm.L': 'Chest',
  'Forearm.L': 'UpperArm.L',
  'UpperArm.R': 'Chest',
  'Forearm.R': 'UpperArm.R',
  'Thigh.L': 'Hips',
  'Shin.L': 'Thigh.L',
  'Foot.L': 'Shin.L',
  'Thigh.R': 'Hips',
  'Shin.R': 'Thigh.R',
  'Foot.R': 'Shin.R',
};

export function makeJoints(rig) {
  const positions = {
    Root: [0, 0, 0],
    Hips: [0, rig.hipsY, 0],
    Spine: [0, rig.spineY, 0],
    Chest: [0, rig.chestY, 0],
    Head: [0, rig.headPivotY, 0.005],
    'UpperArm.L': [rig.shoulderX, rig.shoulderY, 0],
    'Forearm.L': [rig.elbowX, rig.elbowY, rig.elbowZ],
    'UpperArm.R': [-rig.shoulderX, rig.shoulderY, 0],
    'Forearm.R': [-rig.elbowX, rig.elbowY, rig.elbowZ],
    'Thigh.L': [rig.thighX, rig.hipJointY, 0],
    'Shin.L': [rig.thighX, rig.kneeY, rig.kneeZ],
    'Foot.L': [rig.thighX, rig.ankleY, 0],
    'Thigh.R': [-rig.thighX, rig.hipJointY, 0],
    'Shin.R': [-rig.thighX, rig.kneeY, rig.kneeZ],
    'Foot.R': [-rig.thighX, rig.ankleY, 0],
  };
  const joints = JOINT_NAMES.map((name) => ({ name, parent: PARENT[name], pos: positions[name] }));
  const index = Object.fromEntries(joints.map((j, i) => [j.name, i]));
  const restLocal = joints.map((j) => {
    const p = j.parent ? positions[j.parent] : [0, 0, 0];
    return [j.pos[0] - p[0], j.pos[1] - p[1], j.pos[2] - p[2]];
  });
  return { joints, index, restLocal };
}

// ------------------------------------------------------------------ FK ------
// Row-major 4x4 matrices, used by the grounding pass and by the pose checks,
// and mirrored (quaternion slerp/lerp) for the mid-key grounding audit.
const matIdentity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function matMul(a, b) {
  const out = new Array(16).fill(0);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) out[r * 4 + c] += a[r * 4 + k] * b[k * 4 + c];
  return out;
}
function matTRS(t, q, s) {
  const [x, y, z, w] = q;
  const r00 = 1 - 2 * (y * y + z * z);
  const r01 = 2 * (x * y - z * w);
  const r02 = 2 * (x * z + y * w);
  const r10 = 2 * (x * y + z * w);
  const r11 = 1 - 2 * (x * x + z * z);
  const r12 = 2 * (y * z - x * w);
  const r20 = 2 * (x * z - y * w);
  const r21 = 2 * (y * z + x * w);
  const r22 = 1 - 2 * (x * x + y * y);
  return [r00 * s[0], r01 * s[1], r02 * s[2], t[0], r10 * s[0], r11 * s[1], r12 * s[2], t[1], r20 * s[0], r21 * s[1], r22 * s[2], t[2], 0, 0, 0, 1];
}
const matPoint = (m, p) => [
  m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
  m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
  m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
];

function fkFromPose(pose, ctx) {
  const world = {};
  for (let i = 0; i < ctx.joints.length; i++) {
    const joint = ctx.joints[i];
    const parentWorld = joint.parent ? world[ctx.index[joint.parent]] : matIdentity();
    world[i] = matMul(parentWorld, matTRS(pose[i].t, pose[i].q, pose[i].s));
  }
  return world;
}

function poseFromTracks(tracks, keyIndex, ctx) {
  const pose = {};
  for (let i = 0; i < ctx.joints.length; i++) {
    const name = ctx.joints[i].name;
    const track = tracks[name];
    const restT = ctx.restLocal[i];
    const offset = track?.translation?.[keyIndex] ?? [0, 0, 0];
    if (track?.rotation && !track.rotation[keyIndex]) throw new Error(`clip track ${name} has no rotation key ${keyIndex} (${track.rotation.length} keys)`);
    pose[i] = {
      t: [restT[0] + offset[0], restT[1] + offset[1], restT[2] + offset[2]],
      q: track?.rotation ? quatFromEuler(track.rotation[keyIndex]) : [0, 0, 0, 1],
      s: track?.scale?.[keyIndex] ?? [1, 1, 1],
    };
  }
  return pose;
}

// ------------------------------------------------------------------ shows ----
// Leg data: thigh / knee / foot are local X rotations in degrees; `foot` is the
// ankle joint's own rotation (positive = toe down). For Walk/Run a left-leg
// table is given and the right leg is the same table shifted by half a cycle.
const WALK_LEG = {
  thigh: [-26, -14, 2, 16, 26, 12, -12, -26],
  knee: [6, 24, 8, 10, 28, 58, 52, 26],
  foot: [8, -14, -8, -8, -22, -62, -42, -10],
};
const RUN_LEG = {
  thigh: [-38, -20, 10, 34, 30, 0, -34, -44],
  knee: [22, 48, 20, 16, 78, 105, 90, 48],
  foot: [8, -28, -10, -8, -73, -100, -68, -19],
};
const shift = (arr, by) => arr.map((_, i) => arr[(i + by) % arr.length]);
const mirrorLeg = (leg) => ({ thigh: shift(leg.thigh, 4), knee: shift(leg.knee, 4), foot: shift(leg.foot, 4) });

const WALK_TORSO = {
  Hips: {
    rotation: [
      [2, -5, 0], [2, -3.5, 1.0], [2, 0, 1.5], [2, 3.5, 0.8], [2, 5, 0],
      [2, 3.5, -1.0], [2, 0, -1.5], [2, -3.5, -0.8], [2, -5, 0],
    ],
    translationXZ: [
      [0, 0], [0.01, 0], [0.014, 0], [0.008, 0], [0, 0], [-0.01, 0], [-0.014, 0], [-0.008, 0], [0, 0],
    ],
  },
  Spine: {
    rotation: [
      [2, 2, 0], [2, 1.4, -0.7], [2, 0, -1.0], [2, -1.4, -0.6], [2, -2, 0],
      [2, -1.4, 0.7], [2, 0, 1.0], [2, 1.4, 0.6], [2, 2, 0],
    ],
  },
  Chest: {
    rotation: [
      [1.5, 4, 0], [1.5, 2.8, 0.4], [1.5, 0, 0.6], [1.5, -2.8, 0.4], [1.5, -4, 0],
      [1.5, -2.8, -0.4], [1.5, 0, -0.6], [1.5, 2.8, -0.4], [1.5, 4, 0],
    ],
  },
  Head: {
    rotation: [
      [-2.5, -1, 0], [-2.5, -0.7, -0.7], [-2.5, 0, -1.1], [-2.5, 0.7, -0.6], [-2.5, 1, 0],
      [-2.5, 0.7, 0.7], [-2.5, 0, 1.1], [-2.5, -0.7, 0.6], [-2.5, -1, 0],
    ],
  },
  'UpperArm.L': {
    rotation: [[18, 0, 4], [12, 0, 4], [2, 0, 4], [-8, 0, 4], [-18, 0, 4], [-12, 0, 4], [-2, 0, 4], [8, 0, 4], [18, 0, 4]],
  },
  'Forearm.L': {
    rotation: [[-14, 0, 0], [-13, 0, 0], [-11, 0, 0], [-15, 0, 0], [-24, 0, 0], [-21, 0, 0], [-15, 0, 0], [-13, 0, 0], [-14, 0, 0]],
  },
  'UpperArm.R': {
    rotation: [[-18, 0, -4], [-12, 0, -4], [-2, 0, -4], [8, 0, -4], [18, 0, -4], [12, 0, -4], [2, 0, -4], [-8, 0, -4], [-18, 0, -4]],
  },
  'Forearm.R': {
    rotation: [[-24, 0, 0], [-21, 0, 0], [-15, 0, 0], [-13, 0, 0], [-14, 0, 0], [-13, 0, 0], [-11, 0, 0], [-15, 0, 0], [-24, 0, 0]],
  },
};

const RUN_TORSO = {
  Hips: {
    rotation: [
      [4, -7, 0], [4, -5, 1.2], [4, 0, 1.8], [4, 5, 0], [4, 7, 0],
      [4, 5, -1.2], [4, 0, -1.8], [4, -5, 0], [4, -7, 0],
    ],
    translationXZ: [
      [0, 0], [0.008, 0], [0.01, 0], [0, 0], [0, 0], [-0.008, 0], [-0.01, 0], [0, 0], [0, 0],
    ],
  },
  Spine: {
    rotation: [
      [6, 2, 0], [6, 1.4, -0.8], [6, 0, -1.2], [6, -1.4, 0], [6, -2, 0],
      [6, -1.4, 0.8], [6, 0, 1.2], [6, 1.4, 0], [6, 2, 0],
    ],
  },
  Chest: {
    rotation: [
      [4, 7, 0], [4, 5, -0.5], [4, 0, -0.8], [4, -5, 0], [4, -7, 0],
      [4, -5, 0.5], [4, 0, 0.8], [4, 5, 0], [4, 7, 0],
    ],
  },
  Head: {
    rotation: [
      [-11, -2, 0], [-11, -1.4, -0.9], [-11, 0, -1.4], [-11, 1.4, 0], [-11, 2, 0],
      [-11, 1.4, 0.9], [-11, 0, 1.4], [-11, -1.4, 0], [-11, -2, 0],
    ],
  },
  'UpperArm.L': {
    rotation: [[38, 0, 6], [28, 0, 6], [8, 0, 6], [-18, 0, 6], [-42, 0, 6], [-28, 0, 6], [-8, 0, 6], [18, 0, 6], [38, 0, 6]],
  },
  'Forearm.L': {
    rotation: [[-68, 0, 0], [-72, 0, 0], [-80, 0, 0], [-88, 0, 0], [-88, 0, 0], [-84, 0, 0], [-76, 0, 0], [-68, 0, 0], [-68, 0, 0]],
  },
  'UpperArm.R': {
    rotation: [[-42, 0, -6], [-28, 0, -6], [-8, 0, -6], [18, 0, -6], [38, 0, -6], [28, 0, -6], [8, 0, -6], [-18, 0, -6], [-42, 0, -6]],
  },
  'Forearm.R': {
    rotation: [[-88, 0, 0], [-84, 0, 0], [-76, 0, 0], [-68, 0, 0], [-68, 0, 0], [-72, 0, 0], [-80, 0, 0], [-88, 0, 0], [-88, 0, 0]],
  },
};

// The untuned Hips rotation entries of RUN above are replaced below with the
// intended alternating side-lean (kept explicit so the table stays readable).
RUN_TORSO.Chest.rotation = [
  [4, 7, 0], [4, 5, 0.5], [4, 0, 0.8], [4, -5, 0], [4, -7, 0],
  [4, -5, -0.5], [4, 0, -0.8], [4, 5, 0], [4, 7, 0],
];

const JUMP_LIFT = [0, 0, 0.1, 0.44, 0.24, 0.02, 0, 0, 0];
const JUMP_TORSO = {
  Root: {
    rotation: [[0, 0, 0], [5, 0, 0], [-4, 0, 0], [-2, 0, 0], [2, 0, 0], [4, 0, 0], [9, 0, 0], [4, 0, 0], [0, 0, 0]],
    scale: [[1, 1, 1], [1.05, 0.93, 1.05], [0.95, 1.09, 0.95], [0.97, 1.05, 0.97], [1, 1, 1], [1, 1, 1], [1.03, 0.96, 1.03], [1.01, 0.98, 1.01], [1, 1, 1]],
  },
  Hips: { rotation: [[0, 0, 0], [2, 0, 0], [0, 0, 0], [-2, 0, 0], [0, 0, 0], [0, 0, 0], [3, 0, 0], [1, 0, 0], [0, 0, 0]] },
  Spine: { rotation: [[0, 0, 0], [10, 0, 0], [-4, 0, 0], [2, 0, 0], [4, 0, 0], [6, 0, 0], [14, 0, 0], [5, 0, 0], [0, 0, 0]] },
  Chest: { rotation: [[0, 0, 0], [8, 0, 0], [-3, 0, 0], [1, 0, 0], [2, 0, 0], [4, 0, 0], [10, 0, 0], [3, 0, 0], [0, 0, 0]] },
  Head: { rotation: [[0, 0, 0], [-10, 0, 0], [3, 0, 0], [-2, 0, 0], [-5, 0, 0], [-8, 0, 0], [-14, 0, 0], [-4, 0, 0], [0, 0, 0]] },
  'UpperArm.L': {
    rotation: [[0, 0, 0], [35, 0, 6], [-95, 0, 18], [-135, 0, 22], [-70, 0, 34], [-40, 0, 30], [-30, 0, 22], [-8, 0, 8], [0, 0, 0]],
  },
  'Forearm.L': {
    rotation: [[0, 0, 0], [-20, 0, 0], [-25, 0, 0], [-30, 0, 0], [-35, 0, 0], [-30, 0, 0], [-40, 0, 0], [-15, 0, 0], [0, 0, 0]],
  },
  'UpperArm.R': {
    rotation: [[0, 0, 0], [35, 0, -6], [-95, 0, -18], [-135, 0, -22], [-70, 0, -34], [-40, 0, -30], [-30, 0, -22], [-8, 0, -8], [0, 0, 0]],
  },
  'Forearm.R': {
    rotation: [[0, 0, 0], [-20, 0, 0], [-25, 0, 0], [-30, 0, 0], [-35, 0, 0], [-30, 0, 0], [-40, 0, 0], [-15, 0, 0], [0, 0, 0]],
  },
};

const IDLE_TORSO = {
  Hips: {
    rotation: [[0, 0, 0], [0.4, 1.8, -1.0], [0.6, 0, 0], [0.4, -1.8, 1.0], [0, 0, 0]],
    translationXZ: [[0, 0], [0.012, 0], [0, 0.004], [-0.012, 0], [0, 0]],
  },
  Spine: { rotation: [[0, 0, 0], [-0.4, -1.0, 1.2], [-1.2, 0, 0], [-0.4, 1.0, -1.2], [0, 0, 0]] },
  Chest: {
    rotation: [[0, 0, 0], [-0.6, -0.8, 0.8], [-1.6, 0, 0], [-0.6, 0.8, -0.8], [0, 0, 0]],
    scale: [[1, 1, 1], [1.004, 1.012, 1.004], [1.006, 1.018, 1.006], [1.004, 1.012, 1.004], [1, 1, 1]],
  },
  Head: { rotation: [[0, 0, 0], [1.0, 3.0, 1.8], [-1.2, 0, 0], [1.0, -3.0, -1.8], [0, 0, 0]] },
  'UpperArm.L': { rotation: [[0, 0, 0], [1.2, 0, 1.0], [2.0, 0, 1.8], [1.2, 0, 1.0], [0, 0, 0]] },
  'Forearm.L': { rotation: [[0, 0, 0], [-3, 0, 0], [-5, 0, 0], [-3, 0, 0], [0, 0, 0]] },
  'UpperArm.R': { rotation: [[0, 0, 0], [1.2, 0, -1.0], [2.0, 0, -1.8], [1.2, 0, -1.0], [0, 0, 0]] },
  'Forearm.R': { rotation: [[0, 0, 0], [-3, 0, 0], [-5, 0, 0], [-3, 0, 0], [0, 0, 0]] },
};

const USE_TORSO = {
  Spine: { rotation: [[0, 0, 0], [3, 0, 0], [9, 0, 0], [12, 0, 0], [12, 0, 0], [8, 0, 0], [3, 0, 0], [0, 0, 0]] },
  Chest: { rotation: [[0, 0, 0], [2, 0, 0], [7, 0, 0], [9, 0, 0], [9, 0, 0], [6, 0, 0], [2, 0, 0], [0, 0, 0]] },
  Head: { rotation: [[0, 0, 0], [1, 1, 1], [3, 2, 3], [8, 4, 5], [5, 4, 4], [2, 2, 0], [0, 0, 0], [0, 0, 0]] },
  'UpperArm.R': {
    rotation: [[0, 0, 0], [-6, 0, -25], [-10, 0, -72], [-12, 0, -68], [-12, 0, -78], [-12, 0, -66], [-6, 0, -30], [0, 0, 0]],
  },
  'Forearm.R': {
    rotation: [[0, 0, 0], [-2, 0, -35], [-10, 0, -95], [-6, 0, -78], [-8, 0, -114], [-6, 0, -82], [-4, 0, -40], [0, 0, 0]],
  },
  'UpperArm.L': {
    rotation: [[0, 0, 0], [2, 0, 4], [6, 0, 8], [6, 0, 9], [6, 0, 8], [6, 0, 8], [3, 0, 4], [0, 0, 0]],
  },
  'Forearm.L': {
    rotation: [[0, 0, 0], [-4, 0, 0], [-10, 0, 0], [-12, 0, 0], [-12, 0, 0], [-10, 0, 0], [-6, 0, 0], [0, 0, 0]],
  },
};

const SYM = (thigh, knee, foot) => ({ L: { thigh, knee, foot }, R: { thigh, knee, foot } });

const SHOWS = [
  {
    name: 'Idle',
    duration: 2.0,
    loop: true,
    times: [0, 0.5, 1.0, 1.5, 2.0],
    torso: IDLE_TORSO,
    legs: SYM([-2, -2, -2.4, -2, -2], [5, 5, 6, 5, 5], [-3, -3, -3.5, -3, -3]),
    targets: [0, 0, 0, 0, 0],
  },
  {
    name: 'Walk',
    duration: 1.0,
    loop: true,
    times: [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1.0],
    torso: WALK_TORSO,
    legs: { L: WALK_LEG, R: mirrorLeg(WALK_LEG) },
    // Contact is lowest; the body rises through passing and push-off (2 cm),
    // then drops into the next heel strike, giving a readable chibi bounce.
    targets: [0, 0, 0.008, 0.02, 0, 0, 0.008, 0.02, 0],
  },
  {
    name: 'Run',
    duration: 0.7,
    loop: true,
    times: [0, 0.0875, 0.175, 0.2625, 0.35, 0.4375, 0.525, 0.6125, 0.7],
    torso: RUN_TORSO,
    legs: { L: RUN_LEG, R: mirrorLeg(RUN_LEG) },
    // Compression at contact, flight lift through push-off (7 cm target).
    targets: [0, 0, 0.02, 0.07, 0, 0, 0.02, 0.07, 0],
  },
  {
    name: 'Jump',
    duration: 0.5,
    loop: false,
    times: [0, 0.08, 0.15, 0.23, 0.31, 0.37, 0.42, 0.465, 0.5],
    torso: JUMP_TORSO,
    rootLift: JUMP_LIFT,
    legs: SYM([0, -32, -4, -28, -14, -16, -38, -16, 0], [0, 64, 12, 56, 26, 28, 78, 34, 0], [0, -40, 18, -24, -12, -26, -50, -22, 0]),
    // World sole targets: grounded at 0, moving up with the root lift plus a
    // tucked-leg extra at the apex, then landing and settling on the ground.
    targets: [0, 0, 0.14, 0.56, 0.34, 0.05, 0, 0, 0],
  },
  {
    name: 'Use',
    duration: 0.6,
    loop: false,
    times: [0, 0.09, 0.18, 0.27, 0.36, 0.45, 0.52, 0.6],
    torso: USE_TORSO,
    legs: SYM([0, -3, -8, -12, -11, -7, -2, 0], [0, 6, 16, 24, 22, 14, 4, 0], [0, -3, -8, -12, -11, -7, -2, 0]),
    targets: [0, 0, 0, 0, 0, 0, 0, 0],
  },
];

function rawTracks(show) {
  // Deep copy the torso tracks and attach the leg/root channels.
  const tracks = {};
  for (const [joint, track] of Object.entries(show.torso)) {
    tracks[joint] = {
      ...(track.rotation ? { rotation: track.rotation.map((v) => [...v]) } : {}),
      ...(track.translationXZ ? { translation: track.translationXZ.map(([x, z]) => [x, 0, z]) } : {}),
      ...(track.scale ? { scale: track.scale.map((v) => [...v]) } : {}),
    };
  }
  if (show.rootLift) {
    tracks.Root = { ...(tracks.Root ?? {}), translation: show.rootLift.map((y) => [0, y, 0]) };
  }
  for (const side of ['L', 'R']) {
    const leg = show.legs[side];
    // Walk/Run leg tables list one full cycle (8 keys); the authored clip has a
    // closing key that repeats the first, so append it for looping clips.
    const close = (arr) => (arr.length === show.times.length - 1 ? [...arr, arr[0]] : arr);
    tracks[`Thigh.${side}`] = { rotation: close(leg.thigh).map((v) => [v, 0, 0]) };
    tracks[`Shin.${side}`] = { rotation: close(leg.knee).map((v) => [v, 0, 0]) };
    tracks[`Foot.${side}`] = { rotation: close(leg.foot).map((v) => [v, 0, 0]) };
  }
  return tracks;
}

export function soleCorners(rig) {
  const corners = [];
  for (const s of [1, -1]) {
    for (const dx of [-rig.sole.halfW, rig.sole.halfW]) {
      for (const z of [rig.sole.heelZ, rig.sole.toeZ]) {
        corners.push({ side: s > 0 ? 'L' : 'R', rest: [rig.thighX * s + dx, 0, z] });
      }
    }
  }
  return corners;
}

function measureLowestSole(world, ctx, corners) {
  let lowest = Infinity;
  for (const corner of corners) {
    const fi = ctx.index[`Foot.${corner.side}`];
    const fp = ctx.joints[fi].pos;
    const local = [corner.rest[0] - fp[0], corner.rest[1] - fp[1], corner.rest[2] - fp[2]];
    const p = matPoint(world[fi], local);
    if (p[1] < lowest) lowest = p[1];
  }
  return lowest;
}

// Build the five final clips for a rig, auto-grounding every key.
//
// The historical HM path assumes a Hips-local Y offset lands 1:1 in world Y,
// which is true for Idle/Walk/Run/Use. Jump also animates Root scale/rotation,
// so on longer legs that assumption leaves the landing a few millimetres high.
// `exactGrounding: true` (used by the Alderwick recut profile) solves each
// key's offset from the FK slope instead; the default `false` keeps every HM
// clip byte-identical.
export function buildClips(rig, { exactGrounding = false } = {}) {
  const ctx = makeJoints(rig);
  const corners = soleCorners(rig);
  const clips = [];
  for (const show of SHOWS) {
    const tracks = rawTracks(show);
    const hipsXZ = show.torso.Hips?.translationXZ ?? show.times.map(() => [0, 0]);
    tracks.Hips = { ...(tracks.Hips ?? {}), translation: hipsXZ.map(([x, z]) => [x, 0, z]) };
    // First pass: soles with hips at rest height (offset 0).
    const lowest = [];
    for (let k = 0; k < show.times.length; k++) {
      const world = fkFromPose(poseFromTracks(tracks, k, ctx), ctx);
      lowest.push(measureLowestSole(world, ctx, corners));
    }
    // Grounding: move Hips in Y so the lowest sole lands on the target.
    let offsets = lowest.map((low, k) => show.targets[k] - low);
    if (exactGrounding) {
      for (let k = 0; k < show.times.length; k++) {
        const withOffset = (offset) => hipsXZ.map(([x, z], i) => [x, i === k ? offset : offsets[i], z]);
        tracks.Hips.translation = withOffset(0);
        const low0 = measureLowestSole(fkFromPose(poseFromTracks(tracks, k, ctx), ctx), ctx, corners);
        tracks.Hips.translation = withOffset(1);
        const low1 = measureLowestSole(fkFromPose(poseFromTracks(tracks, k, ctx), ctx), ctx, corners);
        const slope = low1 - low0;
        offsets[k] = Math.abs(slope) > 1e-9 ? (show.targets[k] - low0) / slope : show.targets[k] - low0;
      }
    }
    tracks.Hips.translation = hipsXZ.map(([x, z], k) => [x, offsets[k], z]);
    clips.push({
      name: show.name,
      duration: show.duration,
      loop: show.loop,
      times: show.times,
      tracks,
      targets: show.targets,
      rootLift: show.rootLift ?? null,
    });
  }
  return { clips, ctx, corners, meta: { contract: CLIP_CONTRACT } };
}

// ------------------------------------------------------------------ sampling -
// Linear time/translation/scale + normalised quaternion lerp, used by the
// grounding audit at mid-key times where the engine interpolates between keys.
function samplePose(clip, t, ctx) {
  const times = clip.times;
  let i = 0;
  while (i < times.length - 2 && t > times[i + 1]) i++;
  const a = Math.min(1, Math.max(0, (t - times[i]) / (times[i + 1] - times[i])));
  const lerp3 = (u, v) => [u[0] + (v[0] - u[0]) * a, u[1] + (v[1] - u[1]) * a, u[2] + (v[2] - u[2]) * a];
  const pose = {};
  for (let j = 0; j < ctx.joints.length; j++) {
    const name = ctx.joints[j].name;
    const track = clip.tracks[name];
    const restT = ctx.restLocal[j];
    const offA = track?.translation?.[i] ?? [0, 0, 0];
    const offB = track?.translation?.[i + 1] ?? [0, 0, 0];
    const off = lerp3(offA, offB);
    let q = [0, 0, 0, 1];
    if (track?.rotation) {
      const qa = quatFromEuler(track.rotation[i]);
      let qb = quatFromEuler(track.rotation[i + 1]);
      if (qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3] < 0) qb = qb.map((v) => -v);
      const ql = qa.map((v, k) => v + (qb[k] - v) * a);
      const qn = Math.hypot(...ql);
      q = ql.map((v) => v / qn);
    }
    const sA = track?.scale?.[i] ?? [1, 1, 1];
    const sB = track?.scale?.[i + 1] ?? [1, 1, 1];
    pose[j] = { t: [restT[0] + off[0], restT[1] + off[1], restT[2] + off[2]], q, s: lerp3(sA, sB) };
  }
  return pose;
}

// Pose statistics for the checks: per key and (optionally) sub-key samples.
export function poseStats(clips, rig, { subdiv = 4 } = {}) {
  const ctx = makeJoints(rig);
  const corners = soleCorners(rig);
  const handRest = (side) => [side === 'L' ? rig.handX : -rig.handX, rig.handY, rig.handZ];
  const stats = {};
  for (const clip of clips) {
    const perKey = [];
    const sampleSoles = [];
    for (let k = 0; k < clip.times.length; k++) {
      const world = fkFromPose(poseFromTracks(clip.tracks, k, ctx), ctx);
      const lowest = measureLowestSole(world, ctx, corners);
      const hand = (side) => {
        const fi = ctx.index[`Forearm.${side}`];
        const fp = ctx.joints[fi].pos;
        const h = handRest(side);
        return matPoint(world[fi], [h[0] - fp[0], h[1] - fp[1], h[2] - fp[2]]);
      };
      const hi = ctx.index.Head;
      const hp = ctx.joints[hi].pos;
      const head = matPoint(world[hi], [0 - hp[0], rig.headCY - hp[1], 0 - hp[2]]);
      perKey.push({ t: clip.times[k], lowestSoleY: lowest, handL: hand('L'), handR: hand('R'), head });
    }
    sampleSoles.push(perKey.map((p) => p.lowestSoleY));
    for (let k = 0; k < clip.times.length - 1; k++) {
      for (let s = 1; s < subdiv; s++) {
        const t = clip.times[k] + ((clip.times[k + 1] - clip.times[k]) * s) / subdiv;
        const world = fkFromPose(samplePose(clip, t, ctx), ctx);
        sampleSoles.push([measureLowestSole(world, ctx, corners)]);
      }
    }
    const allSoles = sampleSoles.flat();
    stats[clip.name] = {
      lowestSoleY: Math.min(...perKey.map((k) => k.lowestSoleY)),
      highestSoleY: Math.max(...perKey.map((k) => k.lowestSoleY)),
      sampledLowestSoleY: Math.min(...allSoles),
      sampledHighestSoleY: Math.max(...allSoles),
      perKey,
    };
  }
  return stats;
}
