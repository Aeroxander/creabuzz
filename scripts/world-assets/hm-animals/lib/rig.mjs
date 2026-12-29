// lib/rig.mjs — generic animal rig, forward kinematics, clip builder and
// grounding for the Creaton farm-animal pack.
//
// Coordinates (glTF): +Y up, animal faces +Z, +X is the animal's left.
// Euler order Z * Y * X, stored as unit quaternions with LINEAR interpolation.
//   X rotation = pitch  (+ tips an upper body forward; + swings a hanging leg
//                        backward/up; for a dangling tail + swings it forward)
//   Y rotation = yaw    (+ turns the front toward +X)
//   Z rotation = roll   (+ leans toward the animal's right side, raises the
//                        left wing/ear)
//
// Clips are in-place: Root is never animated and Body translation only carries
// a small x/z weight shift that returns to zero, plus the y offset solved by
// the grounding pass (the lowest skinned vertex is placed on the clip's target
// height at every key). Because the solver uses the real skinned vertices, the
// grounding is exact for the authored geometry, not an approximation.

import { CLIP_CONTRACT } from '../animals.mjs';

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

// Skip zero Euler components quickly for the FK hot loop.
export function quatFromDeg(xDeg, yDeg, zDeg) {
  return quatFromEuler([xDeg, yDeg, zDeg]);
}

export function makeJoints(spec) {
  const joints = spec.joints.map(([name, parent, pos]) => ({ name, parent, pos: [...pos] }));
  if (joints[0].name !== 'Root' || joints[0].parent !== null) throw new Error(`${spec.id}: first joint must be Root (parent null)`);
  const index = Object.fromEntries(joints.map((j, i) => [j.name, i]));
  for (const [i, j] of joints.entries()) {
    if (j.parent !== null && index[j.parent] === undefined) throw new Error(`${spec.id}: joint ${j.name} has unknown parent ${j.parent}`);
    if (j.parent !== null && index[j.parent] >= i) throw new Error(`${spec.id}: joint ${j.name} is listed before its parent ${j.parent}`);
  }
  const restLocal = joints.map((j) => {
    const p = j.parent ? joints[index[j.parent]].pos : [0, 0, 0];
    return [j.pos[0] - p[0], j.pos[1] - p[1], j.pos[2] - p[2]];
  });
  return { joints, index, restLocal };
}

// ---------------------------------------------------------------- FK ---------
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

/** Rest-pose world matrices of every joint (pure translations). */
export function restWorld(ctx) {
  return ctx.joints.map((j) => {
    const p = j.pos;
    return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, p[0], p[1], p[2], 1];
  });
}

/** FK world matrix per joint for key `keyIndex` of a track set. */
export function fkWorld(tracks, keyIndex, ctx, bodyYOffset = 0) {
  const world = [];
  for (let i = 0; i < ctx.joints.length; i++) {
    const joint = ctx.joints[i];
    const parentWorld = joint.parent ? world[ctx.index[joint.parent]] : matIdentity();
    const track = tracks[joint.name];
    const restT = ctx.restLocal[i];
    const off = track?.translation?.[keyIndex] ?? [0, 0, 0];
    const t = [restT[0] + off[0], restT[1] + off[1] + (joint.name === 'Body' ? bodyYOffset : 0), restT[2] + off[2]];
    const q = track?.rotation ? quatFromEuler(track.rotation[keyIndex]) : [0, 0, 0, 1];
    const s = track?.scale?.[keyIndex] ?? [1, 1, 1];
    world[i] = matMul(parentWorld, matTRS(t, q, s));
  }
  return world;
}

/** Lowest skinned vertex y for a given FK world. Hard weights only. */
export function lowestSkinnedY(world, ctx, skinVerts, ibm) {
  let lowest = Infinity;
  for (const v of skinVerts) {
    const wi = world[v.joint];
    const b = ibm[v.joint];
    const x = v.x + b[0];
    const y = v.y + b[1];
    const z = v.z + b[2];
    const py = wi[4] * x + wi[5] * y + wi[6] * z + wi[7];
    if (py < lowest) lowest = py;
  }
  return lowest;
}

/** Skinned vertices for one FK world, all joints (used by the pose audit). */
export function skinAll(world, ctx, skinVerts, ibm) {
  return skinVerts.map((v) => {
    const wi = world[v.joint];
    const b = ibm[v.joint];
    const x = v.x + b[0];
    const y = v.y + b[1];
    const z = v.z + b[2];
    return [wi[0] * x + wi[1] * y + wi[2] * z + wi[3], wi[4] * x + wi[5] * y + wi[6] * z + wi[7], wi[8] * x + wi[9] * y + wi[10] * z + wi[11]];
  });
}

export function makeSkinCheck(ctx, skinVerts) {
  // IBM of joint i = inverse of its rest world matrix (a pure translation).
  const ibm = ctx.joints.map((j) => [-j.pos[0], -j.pos[1], -j.pos[2]]);
  return { ibm, skinVerts };
}

// ------------------------------------------------------------- clips --------
// Turns authored show definitions into grounded, loop-closed clips and checks
// the in-place / grounding invariants. Throws on any contract violation.
export function buildClips(spec, ctx, skinVerts, shows) {
  const ibm = ctx.joints.map((j) => [-j.pos[0], -j.pos[1], -j.pos[2]]);
  const clips = [];
  for (const show of shows) {
    const keyCount = show.times.length;
    if (show.duration > 0) {
      if (Math.abs(show.times[keyCount - 1] - show.duration) > 1e-9) throw new Error(`${spec.id}/${show.name}: last key is not the clip duration`);
    }
    for (let k = 1; k < keyCount; k++) if (!(show.times[k] > show.times[k - 1])) throw new Error(`${spec.id}/${show.name}: key times not strictly increasing`);
    const tracks = {};
    for (const [joint, raw] of Object.entries(show.tracks)) {
      if (!(joint in ctx.index)) throw new Error(`${spec.id}/${show.name}: unknown joint ${joint}`);
      const track = {};
      for (const path of ['rotation', 'translation', 'scale']) {
        if (!raw[path]) continue;
        if (raw[path].length !== keyCount) throw new Error(`${spec.id}/${show.name}/${joint}: ${path} has ${raw[path].length} keys, expected ${keyCount}`);
        track[path] = raw[path].map((v) => [...v]);
      }
      if (track.translation && joint !== 'Body') throw new Error(`${spec.id}/${show.name}: translation channels are only allowed on Body (found ${joint})`);
      if (joint === 'Root') throw new Error(`${spec.id}/${show.name}: Root must not be animated (clips are in-place)`);
      tracks[joint] = track;
    }
    if (show.loop) {
      for (const [joint, track] of Object.entries(tracks)) {
        for (const path of ['rotation', 'translation', 'scale']) {
          const keys = track[path];
          if (!keys) continue;
          for (let lane = 0; lane < keys[0].length; lane++) {
            if (Math.abs(keys[0][lane] - keys[keyCount - 1][lane]) > 1e-9) {
              throw new Error(`${spec.id}/${show.name}: ${joint}.${path}[${lane}] does not loop (${keys[0][lane]} -> ${keys[keyCount - 1][lane]})`);
            }
          }
        }
      }
    }
    const targets = show.targets ?? show.times.map(() => 0);
    if (targets.length !== keyCount) throw new Error(`${spec.id}/${show.name}: targets must have one value per key`);
    // Grounding: solve the Body y offset from the real skinned mesh.
    const bodyTrack = (tracks.Body ??= {});
    const xz = bodyTrack.translation ?? show.times.map(() => [0, 0, 0]);
    if (xz.length !== keyCount) throw new Error(`${spec.id}/${show.name}: Body translation must have one key per key time`);
    for (const key of xz) if (key[1] !== 0) throw new Error(`${spec.id}/${show.name}: authored Body y must be 0 (grounding owns it)`);
    const offsets = [];
    for (let k = 0; k < keyCount; k++) {
      const world = fkWorld(tracks, k, ctx, 0);
      const lowest = lowestSkinnedY(world, ctx, skinVerts, ibm);
      offsets.push(targets[k] - lowest);
    }
    bodyTrack.translation = xz.map(([x, , z], k) => [x, offsets[k], z]);
    // Verify and snapshot per-key statistics.
    const perKey = [];
    for (let k = 0; k < keyCount; k++) {
      const world = fkWorld(tracks, k, ctx, 0);
      const skinned = skinAll(world, ctx, skinVerts, ibm);
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of skinned) {
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
      }
      if (Math.abs(minY - targets[k]) > 2e-4) throw new Error(`${spec.id}/${show.name}: grounding failed at key ${k}: lowest ${minY} vs target ${targets[k]}`);
      perKey.push({ t: show.times[k], lowestY: minY, highestY: maxY, bodyOffsetY: offsets[k] });
    }
    if (show.loop) {
      for (const [joint, track] of Object.entries(tracks)) {
        for (const path of ['rotation', 'translation', 'scale']) {
          const keys = track[path];
          if (!keys) continue;
          for (let lane = 0; lane < keys[0].length; lane++) {
            if (Math.abs(keys[0][lane] - keys[keyCount - 1][lane]) > 1e-6) {
              throw new Error(`${spec.id}/${show.name}: ${joint}.${path}[${lane}] breaks loop closure after grounding (${keys[0][lane]} -> ${keys[keyCount - 1][lane]})`);
            }
          }
        }
      }
    }
    clips.push({ name: show.name, duration: show.duration, loop: show.loop, times: [...show.times], tracks, targets, perKey });
  }
  // Contract check: required names + durations.
  const required = spec.clips.map((c) => c.name);
  for (const clipSpec of spec.clips) {
    const clip = clips.find((c) => c.name === clipSpec.name);
    if (!clip) throw new Error(`${spec.id}: missing required clip ${clipSpec.name}`);
    if (Math.abs(clip.duration - clipSpec.duration) > 1e-9) throw new Error(`${spec.id}: ${clipSpec.name} duration ${clip.duration} != declared ${clipSpec.duration}`);
    const range = CLIP_CONTRACT[clipSpec.name]?.duration;
    if (range && (clip.duration < range[0] - 1e-9 || clip.duration > range[1] + 1e-9)) throw new Error(`${spec.id}: ${clipSpec.name} duration ${clip.duration} outside contract ${range.join('–')} s`);
  }
  for (const clip of clips) {
    const range = CLIP_CONTRACT[clip.name]?.duration;
    if (!range) throw new Error(`${spec.id}: clip ${clip.name} is not in the clip contract`);
    if (clip.duration < range[0] - 1e-9 || clip.duration > range[1] + 1e-9) throw new Error(`${spec.id}: ${clip.name} duration ${clip.duration} outside contract ${range.join('–')} s`);
    if (!required.includes(clip.name)) throw new Error(`${spec.id}: unexpected clip ${clip.name}`);
  }
  return clips;
}

// --------------------------------------------------------- sampling ---------
function lerp3(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Interpolated pose at time t (linear/slerp-like, matching glTF LINEAR). */
export function sampleWorld(clip, t, ctx) {
  const times = clip.times;
  let i = 0;
  while (i < times.length - 2 && t > times[i + 1]) i++;
  const a = Math.min(1, Math.max(0, (t - times[i]) / (times[i + 1] - times[i])));
  const world = [];
  for (let j = 0; j < ctx.joints.length; j++) {
    const joint = ctx.joints[j];
    const parentWorld = joint.parent ? world[ctx.index[joint.parent]] : matIdentity();
    const track = clip.tracks[joint.name];
    const restT = ctx.restLocal[j];
    const trA = track?.translation?.[i] ?? [0, 0, 0];
    const trB = track?.translation?.[i + 1] ?? [0, 0, 0];
    const off = lerp3(trA, trB, a);
    let q = [0, 0, 0, 1];
    if (track?.rotation) {
      const qa = quatFromEuler(track.rotation[i]);
      let qb = quatFromEuler(track.rotation[i + 1]);
      if (qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3] < 0) qb = qb.map((v) => -v);
      const ql = qa.map((v, k) => v + (qb[k] - v) * a);
      const n = Math.hypot(...ql);
      q = ql.map((v) => v / n);
    }
    const sA = track?.scale?.[i] ?? [1, 1, 1];
    const sB = track?.scale?.[i + 1] ?? [1, 1, 1];
    const t3 = [restT[0] + off[0], restT[1] + off[1], restT[2] + off[2]];
    world[j] = matMul(parentWorld, matTRS(t3, q, lerp3(sA, sB, a)));
  }
  return world;
}

/** Grounding audit at every key and `subdiv - 1` in-between samples. */
export function groundingStats(clips, ctx, skinVerts, { subdiv = 6 } = {}) {
  const ibm = ctx.joints.map((j) => [-j.pos[0], -j.pos[1], -j.pos[2]]);
  const stats = {};
  for (const clip of clips) {
    const samples = [];
    for (let k = 0; k < clip.times.length; k++) {
      const world = fkWorld(clip.tracks, k, ctx, 0);
      samples.push({ t: clip.times[k], y: lowestSkinnedY(world, ctx, skinVerts, ibm), key: true });
      if (k < clip.times.length - 1) {
        for (let s = 1; s < subdiv; s++) {
          const t = clip.times[k] + ((clip.times[k + 1] - clip.times[k]) * s) / subdiv;
          const w = sampleWorld(clip, t, ctx);
          samples.push({ t, y: lowestSkinnedY(w, ctx, skinVerts, ibm), key: false });
        }
      }
    }
    stats[clip.name] = {
      lowestY: Math.min(...samples.map((s) => s.y)),
      highestY: Math.max(...samples.map((s) => s.y)),
      keyLowestY: Math.min(...samples.filter((s) => s.key).map((s) => s.y)),
      keyHighestY: Math.max(...samples.filter((s) => s.key).map((s) => s.y)),
      samples,
    };
  }
  return stats;
}

/** Skinned bounds at rest for a clip key (world y of all vertices). */
export function keyBounds(clip, k, ctx, skinVerts) {
  const ibm = ctx.joints.map((j) => [-j.pos[0], -j.pos[1], -j.pos[2]]);
  const world = fkWorld(clip.tracks, k, ctx, 0);
  const skinned = skinAll(world, ctx, skinVerts, ibm);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of skinned) for (let a = 0; a < 3; a++) {
    if (p[a] < min[a]) min[a] = p[a];
    if (p[a] > max[a]) max[a] = p[a];
  }
  return { min, max };
}

export { CLIP_CONTRACT };
