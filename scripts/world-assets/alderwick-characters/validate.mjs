#!/usr/bin/env node
// validate.mjs — independent validator + manifest writer for the Alderwick
// storybook recut of the original five HM-inspired characters.
//
// This script deliberately does NOT trust the generator's own report for the
// numbers it publishes: it re-parses every GLB byte-for-byte and recomputes
// heights, triangles, vertices, materials, clips and rig data using the
// ALDERWICK profile proportions from profile.mjs. It then:
//   • checks the client contract (skinned glTF 2.0, 15 joints, exact clip names
//     and durations, loop/one-shot endpoints, Jump root lift, grounded soles),
//   • checks the recut proportion bands (Head-weighted span, bare head size)
//     against the bytes, so the cast cannot silently drift back to chibi,
//   • rebuilds each character in memory with the Alderwick profile and compares
//     SHA-256 with the file on disk (deterministic repeatability),
//   • rebuilds each character with the DEFAULT HM profile and compares it with
//     the HM pack on disk, proving the profile seam left HM byte-identical,
//   • runs the Khronos glTF-Validator when the npm module is available,
//   • checks the preview PNGs (magic + dimensions), and
//   • writes gameweb/public/world-assets/alderwick/characters/manifest.json.
//
// Usage: node scripts/world-assets/alderwick-characters/validate.mjs [--no-manifest]
//        GLTF_VALIDATOR_MODULE=/path/to/gltf-validator to override auto-detect.
// Exits non-zero on any failure.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASE_RIG, CHARACTERS, CHARACTER_ORDER, chibiRig, CLIP_CONTRACT, JOINT_NAMES, LICENSE_NOTE } from '../hm-characters/characters.mjs';
import { buildCharacter } from '../hm-characters/hm-characters.mjs';
import { ALDERWICK } from './profile.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const PUBLIC_DIR = resolve(REPO, 'gameweb/public/world-assets/alderwick/characters');
const PREVIEW_DIR = resolve(REPO, 'gameweb/public/world-assets/alderwick/previews/characters');
const HM_PUBLIC_DIR = resolve(REPO, 'gameweb/public/world-assets/hm/characters');
const MANIFEST = join(PUBLIC_DIR, 'manifest.json');
const args = process.argv.slice(2);
const writeManifest = !args.includes('--no-manifest');

const errors = [];
const warnings = [];
const fail = (m) => errors.push(m);
const warn = (m) => warnings.push(m);
const rel = (p) => (p.startsWith(REPO + '/') ? p.slice(REPO.length + 1) : p);
const fmt = (v, n = 4) => Number(v.toFixed(n));

// ------------------------------------------------------------- PNG reader ----
function pngInfo(file) {
  if (!existsSync(file)) return null;
  const b = readFileSync(file);
  if (b.length < 24 || b.toString('ascii', 1, 4) !== 'PNG') return { valid: false, bytes: b.length };
  return { valid: true, bytes: b.length, width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

// --------------------------------------------------------- GLB byte parser ---
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const COMPONENT_BYTES = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 };

function parseGlb(bytes) {
  const e = [];
  if (bytes.length < 20) return { errors: ['file shorter than a GLB header'] };
  if (bytes.toString('ascii', 0, 4) !== 'glTF') e.push('bad GLB magic');
  if (bytes.readUInt32LE(4) !== 2) e.push('GLB version is not 2');
  if (bytes.readUInt32LE(8) !== bytes.length) e.push('GLB header length mismatch');
  let offset = 12;
  let json = null;
  let bin = null;
  let n = 0;
  while (offset + 8 <= bytes.length) {
    const len = bytes.readUInt32LE(offset);
    const type = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + len > bytes.length) {
      e.push('chunk past end of file');
      break;
    }
    if (n === 0 && type !== 0x4e4f534a) e.push('first chunk is not JSON');
    if (n === 1 && type !== 0x004e4942) e.push('second chunk is not BIN');
    if (type === 0x4e4f534a) json = JSON.parse(bytes.toString('utf8', start, start + len));
    else if (type === 0x004e4942) bin = bytes.subarray(start, start + len);
    offset = start + len;
    n++;
  }
  if (offset !== bytes.length) e.push('trailing bytes after chunks');
  if (n !== 2 || !json || !bin) e.push(`expected 2 chunks (JSON+BIN), found ${n}`);
  return { errors: e, json, bin };
}

function accessor(json, bin, index) {
  const a = json.accessors[index];
  const view = json.bufferViews[a.bufferView];
  const lanes = COMPONENTS[a.type];
  const cb = COMPONENT_BYTES[a.componentType];
  if (!lanes || !cb) throw new Error(`unsupported accessor type ${a.type}/${a.componentType}`);
  const base = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const out = new Array(a.count * lanes);
  for (let i = 0; i < out.length; i++) {
    const at = base + i * cb;
    if (at + cb > bin.length) throw new Error('accessor reads past the BIN chunk');
    out[i] = a.componentType === 5126 ? bin.readFloatLE(at) : a.componentType === 5121 ? bin.readUInt8(at) : a.componentType === 5123 ? bin.readUInt16LE(at) : bin.readUInt32LE(at);
  }
  return out;
}

function rigJoints(spec) {
  // Mirror the generator: authored rig -> Alderwick recut rest pose.
  const rig = chibiRig({ ...BASE_RIG, ...spec.rig, sole: { ...BASE_RIG.sole, ...(spec.rig.sole ?? {}) } }, ALDERWICK.proportions);
  const pos = {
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
  const parent = {
    Root: null, Hips: 'Root', Spine: 'Hips', Chest: 'Spine', Head: 'Chest',
    'UpperArm.L': 'Chest', 'Forearm.L': 'UpperArm.L', 'UpperArm.R': 'Chest', 'Forearm.R': 'UpperArm.R',
    'Thigh.L': 'Hips', 'Shin.L': 'Thigh.L', 'Foot.L': 'Shin.L', 'Thigh.R': 'Hips', 'Shin.R': 'Thigh.R', 'Foot.R': 'Shin.R',
  };
  return { rig, pos, parent };
}

function linear(hex) {
  const h = hex.replace('#', '');
  return [0, 1, 2].map((i) => {
    const c = parseInt(h.slice(i * 2, i * 2 + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
}
const pascal = (s) => s.replace(/(^|[-_])([a-z0-9])/g, (_, __, c) => c.toUpperCase()).replace(/[^A-Za-z0-9]/g, '');
const nearly = (a, b, t = 1e-5) => Math.abs(a - b) <= t;

// ----------------------------------------------------- independent checks ----
function checkCharacter(id, file, spec) {
  const res = { id, file: rel(file), ok: false, errors: [], info: {} };
  const localFail = (m) => {
    res.errors.push(m);
    fail(`${spec.file}: ${m}`);
  };
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch (error) {
    localFail(`cannot read file: ${error.message}`);
    return res;
  }
  const parsed = parseGlb(bytes);
  for (const m of parsed.errors) localFail(m);
  if (!parsed.json || !parsed.bin) return res;
  const { json, bin } = parsed;
  const { rig, pos, parent } = rigJoints(spec);
  const C = pascal(spec.id);
  const expectedNodes = [`${C}Rig`, ...JOINT_NAMES, `${C}Body`];

  // --- container ------------------------------------------------------------
  if (json.asset?.version !== '2.0') localFail('asset.version is not 2.0');
  if (json.asset?.generator !== ALDERWICK.generator) localFail(`asset.generator is "${json.asset?.generator}", expected the Alderwick recut generator string`);
  if ((json.buffers ?? []).length !== 1) localFail('expected exactly one embedded buffer');
  if (json.buffers?.[0]?.byteLength !== bin.length) localFail('buffer byteLength does not match BIN chunk');
  if (json.buffers?.[0]?.uri !== undefined) localFail('buffer has an external URI');
  for (const key of ['textures', 'images', 'samplers', 'cameras', 'extensionsUsed', 'extensionsRequired']) {
    if (json[key] !== undefined) localFail(`unexpected "${key}" (the pack is geometry + flat materials + animation only)`);
  }
  for (const [i, view] of (json.bufferViews ?? []).entries()) {
    if ((view.byteOffset ?? 0) % 4 !== 0) localFail(`bufferView ${i} is not 4-byte aligned`);
    if ((view.byteOffset ?? 0) + view.byteLength > bin.length) localFail(`bufferView ${i} runs past the BIN chunk`);
  }
  for (const [i, a] of (json.accessors ?? []).entries()) {
    const view = json.bufferViews?.[a.bufferView];
    if (!view) {
      localFail(`accessor ${i} references an unknown bufferView`);
      continue;
    }
    const cb = COMPONENT_BYTES[a.componentType];
    const lanes = COMPONENTS[a.type];
    if (!cb || !lanes) {
      localFail(`accessor ${i} has unsupported type/componentType`);
      continue;
    }
    if (((view.byteOffset ?? 0) + (a.byteOffset ?? 0)) % cb !== 0) localFail(`accessor ${i} is not component-aligned`);
    if ((view.byteOffset ?? 0) + (a.byteOffset ?? 0) + a.count * lanes * cb > (view.byteOffset ?? 0) + view.byteLength) localFail(`accessor ${i} runs past its bufferView`);
  }

  // --- nodes / skeleton ------------------------------------------------------
  const nodes = json.nodes ?? [];
  if (nodes.length !== expectedNodes.length) localFail(`expected ${expectedNodes.length} nodes, found ${nodes.length}`);
  if (JSON.stringify(nodes.map((n) => n.name)) !== JSON.stringify(expectedNodes)) localFail('node names differ from the 15-joint rig + armature + mesh contract');
  if (JSON.stringify(nodes[0]?.children) !== JSON.stringify([1])) localFail('armature node must have Root as its only child');
  for (let i = 0; i < JOINT_NAMES.length; i++) {
    const name = JOINT_NAMES[i];
    const node = nodes[i + 1];
    const p = pos[name];
    const pp = parent[name] ? pos[parent[name]] : [0, 0, 0];
    const want = [p[0] - pp[0], p[1] - pp[1], p[2] - pp[2]];
    if (JSON.stringify(node?.translation) !== JSON.stringify(want)) localFail(`joint ${name} rest translation is ${JSON.stringify(node?.translation)}, expected ${JSON.stringify(want)}`);
    if (node?.rotation || node?.scale || node?.matrix) localFail(`joint ${name} must not carry rest rotation/scale/matrix`);
    const kids = JOINT_NAMES.map((n, k) => (parent[n] === name ? k + 1 : null)).filter((v) => v !== null);
    if (kids.length ? JSON.stringify(node?.children) !== JSON.stringify(kids) : node?.children !== undefined) localFail(`joint ${name} has wrong children`);
  }
  const meshNode = nodes[nodes.length - 1];
  if (meshNode?.mesh !== 0 || meshNode?.skin !== 0 || meshNode?.children || meshNode?.translation || meshNode?.rotation || meshNode?.scale) localFail('mesh node must be a root node with mesh 0, skin 0 and no transform');
  if (JSON.stringify(json.scenes?.[0]?.nodes) !== JSON.stringify([0, nodes.length - 1])) localFail('default scene must contain the armature and the skinned mesh');
  const skin = json.skins?.[0];
  if (!skin) localFail('missing skin');
  else {
    if (JSON.stringify(skin.joints) !== JSON.stringify(JOINT_NAMES.map((_, i) => i + 1))) localFail('skin joints must be nodes 1..15 in order');
    if (skin.skeleton !== 1) localFail('skin skeleton must be Root (node 1)');
    if (skin.inverseBindMatrices === undefined) localFail('skin has no inverseBindMatrices');
    else {
      const ibm = accessor(json, bin, skin.inverseBindMatrices);
      const want = JOINT_NAMES.flatMap((n) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -pos[n][0], -pos[n][1], -pos[n][2], 1]);
      if (ibm.length !== want.length || ibm.some((v, i) => !nearly(v, want[i], 1e-6))) localFail('inverse bind matrices do not match the rest pivots');
    }
  }

  // --- materials (names/colours derived from characters.mjs, not the builder) -
  const mats = json.materials ?? [];
  const expectedMatNames = Object.keys(spec.palette).map((slot) => `Hm${C}${pascal(slot)}`);
  for (const [i, m] of mats.entries()) {
    if (!expectedMatNames.includes(m.name)) {
      localFail(`material "${m.name}" is not in the ${spec.id} palette`);
      continue;
    }
    const slot = Object.keys(spec.palette).find((s) => `Hm${C}${pascal(s)}` === m.name);
    const want = linear(spec.palette[slot]);
    const got = m.pbrMetallicRoughness?.baseColorFactor ?? [];
    if (got.length !== 4 || want.some((v, k) => !nearly(got[k], v, 1e-6)) || got[3] !== 1) localFail(`material "${m.name}" base colour does not match palette.${slot} (${spec.palette[slot]})`);
    if (m.doubleSided !== true) localFail(`material "${m.name}" is not doubleSided`);
    if (m.pbrMetallicRoughness?.baseColorTexture || m.normalTexture || m.occlusionTexture || m.emissiveTexture || m.emissiveFactor || m.extensions) localFail(`material "${m.name}" carries a texture/emission/extension`);
  }
  const usedNames = mats.map((m) => m.name);
  const unusedPalette = expectedMatNames.filter((n) => !usedNames.includes(n));

  // --- mesh ------------------------------------------------------------------
  const mesh = json.meshes?.[0];
  if ((json.meshes ?? []).length !== 1) localFail('expected exactly one mesh');
  if (mesh?.name !== C) localFail(`mesh name must be "${C}"`);
  if (mesh?.weights || mesh?.extras?.targetNames) localFail('morph targets are not allowed');
  const prims = mesh?.primitives ?? [];
  if (!prims.length) localFail('mesh has no primitives');
  if (prims.length !== mats.length) localFail(`${prims.length} primitives for ${mats.length} materials (expected one primitive per used material)`);
  let vertices = 0;
  let triangles = 0;
  let headMinY = Infinity;
  let headMaxY = -Infinity;
  const bmin = [Infinity, Infinity, Infinity];
  const bmax = [-Infinity, -Infinity, -Infinity];
  const jointUse = new Set();
  for (const [p, prim] of prims.entries()) {
    const attrs = prim.attributes ?? {};
    for (const key of ['POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0']) if (attrs[key] === undefined) localFail(`primitive ${p} missing ${key}`);
    if (prim.material !== p) localFail(`primitive ${p} must reference material ${p}`);
    if (prim.mode !== 4) localFail(`primitive ${p} is not TRIANGLES`);
    if (prim.targets) localFail(`primitive ${p} has morph targets`);
    if (prim.indices === undefined) {
      localFail(`primitive ${p} has no indices`);
      continue;
    }
    const pc = json.accessors[attrs.POSITION]?.count ?? 0;
    vertices += pc;
    const P = accessor(json, bin, attrs.POSITION);
    const N = accessor(json, bin, attrs.NORMAL);
    const J = accessor(json, bin, attrs.JOINTS_0);
    const W = accessor(json, bin, attrs.WEIGHTS_0);
    const I = accessor(json, bin, prim.indices);
    if (N.length !== P.length) localFail(`primitive ${p} NORMAL count mismatch`);
    if (J.length / 4 !== pc || W.length / 4 !== pc) localFail(`primitive ${p} JOINTS/WEIGHTS count mismatch`);
    if (json.accessors[attrs.JOINTS_0]?.componentType !== 5121 || json.accessors[attrs.JOINTS_0]?.type !== 'VEC4') localFail(`primitive ${p} JOINTS_0 must be VEC4 unsigned byte`);
    if (json.accessors[attrs.WEIGHTS_0]?.componentType !== 5126 || json.accessors[attrs.WEIGHTS_0]?.type !== 'VEC4') localFail(`primitive ${p} WEIGHTS_0 must be VEC4 float`);
    const pmin = json.accessors[attrs.POSITION]?.min ?? [];
    const pmax = json.accessors[attrs.POSITION]?.max ?? [];
    for (let axis = 0; axis < 3; axis++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = axis; i < P.length; i += 3) {
        lo = Math.min(lo, P[i]);
        hi = Math.max(hi, P[i]);
      }
      if (!nearly(lo, pmin[axis], 1e-6) || !nearly(hi, pmax[axis], 1e-6)) localFail(`primitive ${p} POSITION min/max mismatch on axis ${axis}`);
      bmin[axis] = Math.min(bmin[axis], lo);
      bmax[axis] = Math.max(bmax[axis], hi);
    }
    for (let v = 0; v < pc; v++) {
      const wsum = W[v * 4] + W[v * 4 + 1] + W[v * 4 + 2] + W[v * 4 + 3];
      const joint = J[v * 4];
      if (!nearly(wsum, 1, 1e-5) || !nearly(W[v * 4], 1, 1e-6) || W[v * 4 + 1] !== 0 || W[v * 4 + 2] !== 0 || W[v * 4 + 3] !== 0) {
        localFail(`primitive ${p} vertex ${v} is not a single hard weight of 1.0`);
        break;
      }
      if (joint >= 15 || J[v * 4 + 1] !== 0 || J[v * 4 + 2] !== 0 || J[v * 4 + 3] !== 0) {
        localFail(`primitive ${p} vertex ${v} has an invalid joint index`);
        break;
      }
      jointUse.add(joint);
      if (joint === JOINT_NAMES.indexOf('Head')) {
        const y = P[v * 3 + 1];
        if (y < headMinY) headMinY = y;
        if (y > headMaxY) headMaxY = y;
      }
    }
    for (let i = 0; i < N.length; i += 3) {
      if (!nearly(Math.hypot(N[i], N[i + 1], N[i + 2]), 1, 1e-3)) {
        localFail(`primitive ${p} has a non-unit normal`);
        break;
      }
    }
    if (I.length % 3 !== 0) localFail(`primitive ${p} index count is not a multiple of 3`);
    // Winding/normal agreement, non-degenerate triangles.
    let bad = 0;
    for (let i = 0; i + 2 < I.length; i += 3) {
      for (const idx of [I[i], I[i + 1], I[i + 2]]) if (idx >= pc) {
        localFail(`primitive ${p} has an out-of-range index`);
        i = I.length;
        break;
      }
      const a = [P[I[i] * 3], P[I[i] * 3 + 1], P[I[i] * 3 + 2]];
      const b = [P[I[i + 1] * 3], P[I[i + 1] * 3 + 1], P[I[i + 1] * 3 + 2]];
      const c = [P[I[i + 2] * 3], P[I[i + 2] * 3 + 1], P[I[i + 2] * 3 + 2]];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const len = Math.hypot(...n);
      if (len < 1e-9) {
        localFail(`primitive ${p} has a degenerate triangle at index ${i / 3}`);
        break;
      }
      for (const ix of [I[i], I[i + 1], I[i + 2]]) {
        const dot = (N[ix * 3] * n[0] + N[ix * 3 + 1] * n[1] + N[ix * 3 + 2] * n[2]) / len;
        if (dot < 0.99) {
          bad++;
          break;
        }
      }
    }
    if (bad) localFail(`primitive ${p} has ${bad} triangle(s) whose stored normals disagree with the winding`);
    triangles += I.length / 3;
  }
  if (jointUse.size !== 14) localFail(`${jointUse.size} geometry joints referenced (expected 14; Root is motion-only)`);
  if (jointUse.has(0)) localFail('Root is referenced by vertices (must be motion-only)');
  if (vertices >= 65536) localFail('vertex count needs 32-bit indices (generator writes 16-bit)');

  // --- bounds ------------------------------------------------------------------
  const size = [bmax[0] - bmin[0], bmax[1] - bmin[1], bmax[2] - bmin[2]];
  const centre = [(bmin[0] + bmax[0]) / 2, (bmin[2] + bmax[2]) / 2];
  if (Math.abs(bmin[1]) > 0.002) localFail(`boot soles are not on y = 0 (min y = ${bmin[1].toFixed(4)})`);
  const lim = ALDERWICK.budgets[id];
  if (!lim) localFail(`no Alderwick budget entry for ${id}`);
  if (bytes.length > lim.bytes) localFail(`file is ${bytes.length} bytes, budget ${lim.bytes}`);
  if (triangles > lim.triangles) localFail(`${triangles} triangles, budget ${lim.triangles}`);
  if (!(size[1] >= lim.height[0] && size[1] <= lim.height[1])) localFail(`height ${size[1].toFixed(3)} m outside documented range ${lim.height.join('–')}`);
  if (!(size[0] >= lim.width[0] && size[0] <= lim.width[1])) localFail(`width ${size[0].toFixed(3)} m outside documented range ${lim.width.join('–')}`);
  if (!(size[2] >= lim.depth[0] && size[2] <= lim.depth[1])) localFail(`depth ${size[2].toFixed(3)} m outside documented range ${lim.depth.join('–')}`);
  if (Math.abs(centre[0]) > 0.045 || Math.abs(centre[1]) > 0.045) localFail(`bounds are not centred on x/z (centre ${centre[0].toFixed(3)} / ${centre[1].toFixed(3)})`);
  // Recut proportion bands, recomputed from the vertex joint weights.
  const headWeightedFraction = headMaxY > headMinY ? (headMaxY - headMinY) / size[1] : 0;
  const bareHeadFraction = (2 * rig.headRY) / size[1];
  const hwRange = ALDERWICK.headWeightedRange[id];
  if (!(headWeightedFraction >= hwRange[0] && headWeightedFraction <= hwRange[1])) localFail(`Head-weighted span ${(headWeightedFraction * 100).toFixed(1)}% is outside recut range ${hwRange.map((v) => `${Math.round(v * 100)}%`).join('–')}`);
  const bhRange = ALDERWICK.bareHeadRange;
  if (!(bareHeadFraction >= bhRange[0] && bareHeadFraction <= bhRange[1])) localFail(`bare head diameter ${(bareHeadFraction * 100).toFixed(1)}% is outside recut range ${bhRange.map((v) => `${Math.round(v * 100)}%`).join('–')}`);

  // --- animations --------------------------------------------------------------
  const anims = json.animations ?? [];
  if (anims.length !== 5) localFail(`expected 5 animations, found ${anims.length}`);
  const clipReport = [];
  for (const [c, expected] of CLIP_CONTRACT.entries()) {
    const anim = anims[c];
    if (!anim) continue;
    if (anim.name !== expected.name) localFail(`animation ${c} is named "${anim.name}", expected "${expected.name}"`);
    let duration = 0;
    let channels = 0;
    let keys = 0;
    for (const ch of anim.channels ?? []) {
      channels++;
      const sampler = anim.samplers?.[ch.sampler];
      if (!sampler) {
        localFail(`${anim.name}: channel references a missing sampler`);
        continue;
      }
      if (sampler.interpolation !== 'LINEAR') localFail(`${anim.name}: interpolation is not LINEAR`);
      const target = ch.target ?? {};
      if (!(target.node >= 1 && target.node <= 15)) localFail(`${anim.name}: channel targets a non-joint node`);
      if (!['rotation', 'translation', 'scale'].includes(target.path)) localFail(`${anim.name}: unsupported target path`);
      const times = accessor(json, bin, sampler.input);
      const values = accessor(json, bin, sampler.output);
      const lanes = target.path === 'rotation' ? 4 : 3;
      keys = Math.max(keys, times.length);
      if (values.length !== times.length * lanes) localFail(`${anim.name}: ${target.path} output length mismatch`);
      if (times[0] !== 0) localFail(`${anim.name}: first key time is not 0`);
      for (let i = 1; i < times.length; i++) if (!(times[i] > times[i - 1])) localFail(`${anim.name}: key times are not strictly increasing`);
      duration = Math.max(duration, times[times.length - 1]);
      if (!nearly(times[times.length - 1], expected.duration, 1e-5)) localFail(`${anim.name}: duration ${times[times.length - 1]} != ${expected.duration}`);
      const first = values.slice(0, lanes);
      const last = values.slice(values.length - lanes);
      if (expected.loop) {
        for (let k = 0; k < lanes; k++) if (!nearly(first[k], last[k], 1e-6)) localFail(`${anim.name}: loop endpoints differ on lane ${k} (${target.path})`);
        if (target.path === 'translation' && target.node === 1) localFail(`${anim.name}: loop must not animate Root translation`);
      } else if (target.path === 'rotation') {
        for (let k = 0; k < 4; k++) if (!nearly(first[k], [0, 0, 0, 1][k], 1e-6) || !nearly(last[k], [0, 0, 0, 1][k], 1e-6)) localFail(`${anim.name}: one-shot rotation does not start/end at rest`);
      } else if (target.path === 'scale') {
        for (let k = 0; k < 3; k++) if (!nearly(first[k], 1, 1e-6) || !nearly(last[k], 1, 1e-6)) localFail(`${anim.name}: one-shot scale does not start/end at rest`);
      } else {
        // Only Hips translates in one-shots; the rest-pose local translation is
        // the node's own rest translation, so compare first/last to it.
        const nodeT = nodes[target.node]?.translation ?? [0, 0, 0];
        for (let k = 0; k < 3; k++) if (!nearly(first[k], nodeT[k], 1e-6) || !nearly(last[k], nodeT[k], 1e-6)) localFail(`${anim.name}: one-shot translation does not start/end at rest`);
      }
      if (target.path === 'rotation') {
        for (let i = 0; i < values.length; i += 4) {
          if (!nearly(Math.hypot(values[i], values[i + 1], values[i + 2], values[i + 3]), 1, 1e-4)) {
            localFail(`${anim.name}: non-unit quaternion`);
            break;
          }
        }
      }
    }
    clipReport.push({ name: anim.name, duration: fmt(duration, 3), loop: expected.loop, channels, keys });
  }
  // Jump: Root Y must peak at +0.44 m, and only Jump may translate Root.
  for (const anim of anims) {
    for (const ch of anim.channels ?? []) {
      if (ch.target?.node === 1 && ch.target?.path === 'translation') {
        if (anim.name !== 'Jump') localFail(`${anim.name}: animates Root translation (only Jump may)`);
        else {
          const vals = accessor(json, bin, anim.samplers[ch.sampler].output);
          let peak = 0;
          for (let i = 1; i < vals.length; i += 3) peak = Math.max(peak, vals[i]);
          if (!nearly(peak, 0.44, 1e-5)) localFail(`Jump Root translation peaks at ${peak} m, expected 0.44 m`);
        }
      }
    }
  }

  // --- repeatability: fresh in-memory build must equal the file ---------------
  let repeatable = false;
  const sha = createHash('sha256').update(bytes).digest('hex');
  let generatorReport = null;
  try {
    const fresh = buildCharacter(id, { profile: ALDERWICK });
    repeatable = Buffer.compare(fresh.glb, bytes) === 0;
    generatorReport = fresh.report;
    if (!repeatable) localFail('file is not byte-identical to a fresh generator build (not repeatable)');
    if (generatorReport.errors?.length) localFail(`generator self-check on the fresh build reported ${generatorReport.errors.length} error(s)`);
    if (fresh.glb.length !== bytes.length) localFail('fresh build length differs from disk');
  } catch (error) {
    localFail(`fresh generator build failed: ${error.message}`);
  }

  res.ok = res.errors.length === 0;
  res.info = {
    id,
    file: rel(file),
    name: spec.name,
    role: spec.role,
    roleKey: spec.roleKey,
    title: spec.title,
    description: ALDERWICK.copy?.[id]?.description ?? spec.description,
    silhouette: ALDERWICK.copy?.[id]?.silhouette ?? spec.silhouette,
    paletteNotes: spec.paletteNotes,
    palette: spec.palette,
    height: fmt(size[1], 3),
    triangles,
    vertices,
    bytes: bytes.length,
    sha256: sha,
    materialCount: mats.length,
    materials: usedNames,
    unusedPaletteSlots: unusedPalette,
    clips: clipReport,
    clipNames: clipReport.map((c) => c.name),
    rig: { armature: `${C}Rig`, meshNode: `${C}Body`, mesh: C, skin: `${C}Skin`, jointCount: JOINT_NAMES.length, joints: [...JOINT_NAMES] },
    bounds: { min: bmin.map((v) => fmt(v, 3)), max: bmax.map((v) => fmt(v, 3)), size: size.map((v) => fmt(v, 3)) },
    centre: { x: fmt(centre[0], 3), z: fmt(centre[1], 3) },
    generator: generatorReport?.stats?.generator ?? ALDERWICK.generator,
    style: {
      id: ALDERWICK.id,
      bodyScale: ALDERWICK.proportions.bodyScale,
      headScale: ALDERWICK.proportions.headScale,
      headWeightedFraction: fmt(headWeightedFraction, 4),
      headWeightedRange: hwRange,
      bareHeadFraction: fmt(bareHeadFraction, 4),
      bareHeadRange: bhRange,
    },
    license: LICENSE_NOTE,
    repeatable,
    selfCheck: { errors: generatorReport?.errors?.length ?? null, checks: 'container, accessors, nodes/skin/IBM, materials, flat normals, winding, hard weights, joint use, bounds, clips, FK pose audit (keys + 5 sub-key samples)' },
    poses: generatorReport?.stats?.poses ?? null,
    limits: lim,
  };
  return res;
}

// ------------------------------------------------------------- run checks ----
const results = [];
const glbFiles = [];
for (const id of CHARACTER_ORDER) {
  const spec = CHARACTERS[id];
  const file = join(PUBLIC_DIR, spec.file);
  glbFiles.push({ id, file, spec });
  const r = checkCharacter(id, file, spec);
  results.push(r);
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${spec.file.padEnd(11)} ${r.info.height ?? '?'} m · ${r.info.triangles ?? '?'} tris · ${r.info.vertices ?? '?'} verts · ${r.info.bytes ?? '?'} bytes · ${r.info.materialCount ?? '?'} materials · ${r.info.clips?.map((c) => `${c.name} ${c.duration}s`).join(', ') ?? ''}`);
  for (const e of r.errors) console.log(`      ERROR: ${e}`);
}

// ------------------------------ HM default profile byte-identity guard ------
// Rebuilds every character with the DEFAULT profile (no Alderwick options) and
// compares it with the untouched HM pack on disk. This proves the added profile
// seam leaves the original HM outputs byte-identical.
const hmIdentity = { checked: false, ok: true, files: {} };
for (const id of CHARACTER_ORDER) {
  const spec = CHARACTERS[id];
  const hmFile = join(HM_PUBLIC_DIR, spec.file);
  let onDisk = null;
  try {
    onDisk = readFileSync(hmFile);
  } catch (error) {
    fail(`HM byte-identity guard: cannot read ${rel(hmFile)}: ${error.message}`);
  }
  let fresh = null;
  try {
    fresh = buildCharacter(id).glb;
  } catch (error) {
    fail(`HM byte-identity guard: default build of ${spec.file} failed: ${error.message}`);
  }
  const ok = !!(onDisk && fresh && Buffer.compare(onDisk, fresh) === 0);
  hmIdentity.checked = true;
  hmIdentity.ok = hmIdentity.ok && ok;
  hmIdentity.files[spec.file] = {
    ok,
    bytes: onDisk?.length ?? null,
    sha256: onDisk ? createHash('sha256').update(onDisk).digest('hex') : null,
    hmSha256: fresh ? createHash('sha256').update(fresh).digest('hex') : null,
  };
  if (!ok) fail(`HM byte-identity guard: ${spec.file} differs from a fresh default-profile build`);
}
console.log(`${hmIdentity.ok ? 'PASS' : 'FAIL'}  HM default profile byte-identity: ${hmIdentity.ok ? '5/5 GLBs identical' : 'MISMATCH'}`);

// ------------------------------------------------------------ previews -------
const previews = {};
for (const id of CHARACTER_ORDER) {
  const spec = CHARACTERS[id];
  const hero = join(PREVIEW_DIR, spec.heroFile);
  const heroInfo = pngInfo(hero);
  if (!heroInfo?.valid) fail(`missing/invalid hero preview ${rel(hero)}`);
  else if (heroInfo.width !== 1024 || heroInfo.height !== 768) fail(`hero preview ${spec.heroFile} is ${heroInfo.width}x${heroInfo.height}, expected 1024x768`);
  const entry = { hero: { file: `previews/characters/${spec.heroFile}`, ...(heroInfo ?? {}) } };
  // Optional studio turnaround tile (if rendered).
  const turnaround = join(PREVIEW_DIR, `${id}-turnaround.png`);
  const ti = pngInfo(turnaround);
  if (ti) entry.turnaround = { file: `previews/characters/${id}-turnaround.png`, ...ti };
  if (spec.clipStills) {
    const stills = ['walk', 'run', 'jump', 'use'].map((name) => ({ name, file: `${id}-${name}.png`, ...(pngInfo(join(PREVIEW_DIR, `${id}-${name}.png`)) ?? {}) }));
    for (const s of stills) {
      if (!s.valid) fail(`missing/invalid clip still previews/characters/${s.file}`);
      else if (s.width !== 512 || s.height !== 512) fail(`clip still ${s.file} is ${s.width}x${s.height}, expected 512x512`);
    }
    entry.clipStills = stills.map(({ name, file, valid, width, height, bytes }) => ({ name, file: `previews/characters/${file}`, valid: !!valid, width, height, bytes }));
    const sheet = pngInfo(join(PREVIEW_DIR, `${id}-clips.png`));
    if (sheet?.valid) entry.clipSheet = { file: `previews/characters/${id}-clips.png`, ...sheet };
  }
  previews[id] = entry;
}

// --------------------------------------------------- Khronos glTF-Validator ---
let khronos = { available: false, note: 'gltf-validator module not found; skipped' };
{
  const candidates = [
    process.env.GLTF_VALIDATOR_MODULE,
    '/tmp/gltf-validator/node_modules/gltf-validator',
    '/tmp/gltf-validator-hm/node_modules/gltf-validator',
    join(REPO, 'node_modules/gltf-validator'),
  ].filter(Boolean);
  const modulePath = candidates.find((p) => existsSync(p));
  if (modulePath) {
    try {
      const require = createRequire(import.meta.url);
      const validator = require(modulePath);
      const files = {};
      const totals = { errors: 0, warnings: 0, infos: 0, hints: 0 };
      let validatorVersion = null;
      for (const { file, spec } of glbFiles) {
        const result = await validator.validateBytes(new Uint8Array(readFileSync(file)), { uri: spec.file });
        const issues = result.issues;
        validatorVersion = result.validatorVersion;
        files[spec.file] = {
          errors: issues.numErrors,
          warnings: issues.numWarnings,
          infos: issues.numInfos,
          hints: issues.numHints,
          messages: issues.messages.slice(0, 10).map((m) => ({ severity: m.severity, code: m.code, pointer: m.pointer, message: m.message })),
          info: result.info ? { animationCount: result.info.animationCount, materialCount: result.info.materialCount, drawCallCount: result.info.drawCallCount, totalVertexCount: result.info.totalVertexCount, totalTriangleCount: result.info.totalTriangleCount } : null,
        };
        totals.errors += issues.numErrors;
        totals.warnings += issues.numWarnings;
        totals.infos += issues.numInfos;
        totals.hints += issues.numHints;
        if (issues.numErrors) fail(`${spec.file}: Khronos glTF-Validator reported ${issues.numErrors} error(s)`);
        if (issues.numWarnings) warn(`${spec.file}: Khronos glTF-Validator reported ${issues.numWarnings} warning(s): ${issues.messages.filter((m) => m.severity === 0).map((m) => m.code).join(', ')}`);
      }
      khronos = { available: true, module: modulePath, validatorVersion, ...totals, files };
    } catch (error) {
      khronos = { available: false, note: `gltf-validator could not run: ${error.message}` };
      warn(`Khronos glTF-Validator could not run: ${error.message}`);
    }
  } else {
    warn('Khronos glTF-Validator not found (set GLTF_VALIDATOR_MODULE or install gltf-validator in /tmp/gltf-validator); external validation skipped');
  }
}

// ------------------------------------------------------- stray-file check ----
{
  const expected = new Set([...CHARACTER_ORDER.map((id) => CHARACTERS[id].file), 'manifest.json']);
  for (const name of readdirSync(PUBLIC_DIR)) {
    if (!expected.has(name)) warn(`unexpected file in characters/: ${name}`);
  }
}

// -------------------------------------------------------------- manifest -----
const characters = results.map((r) => {
  const spec = CHARACTERS[r.id];
  const preview = previews[r.id] ?? {};
  return {
    ...r.info,
    file: spec.file,
    path: `gameweb/public/world-assets/alderwick/characters/${spec.file}`,
    preview,
  };
});

const manifest = {
  schema: 'creaton.world-assets.alderwick-characters/1',
  pack: {
    id: 'creaton-world-assets-alderwick-characters',
    title: 'Alderwick storybook recut of the original cast — Rowan the farmer, Wren the guide, Pip the merchant, Bram the elder and Tilly the gardener',
    summary:
      'Alderwick\'s own recut of the five original procedural characters: the same Rowan, Wren, Pip, Bram and Tilly designs, outfits, faces, palettes, 15-joint rig and five clips (Idle 2.0 s loop, Walk 1.0 s loop, Run 0.7 s loop, Jump 0.5 s one-shot, Use 0.6 s one-shot), re-proportioned from ultra-chibi (1.26-1.33 m) to a warmer storybook silhouette (1.52-1.62 m) by folding the authored bodies 1.26x and heads 1.03x instead of 0.84x/1.20x. Every GLB is a self-contained skinned glTF 2.0 file, faces +Z, soles at y=0, root at the origin and loads through Scene.prefab(bytes) + Animation.clip({glb, animation:name}). Original procedural geometry only: no textures, UVs, normal maps, morph targets, fonts, downloads or extracted assets. This is a proportion/art-style recut, not a new design.',
    branch: 'gameframework',
    generatorScripts: 'scripts/world-assets/alderwick-characters/ (seam + pack) and scripts/world-assets/hm-characters/ (shared original designs, builder, clips)',
    generator: 'scripts/world-assets/alderwick-characters/alderwick-characters.mjs',
    assetsDir: 'gameweb/public/world-assets/alderwick/characters/',
    previewsDir: 'gameweb/public/world-assets/alderwick/previews/characters/',
    rebuild: 'bash scripts/world-assets/alderwick-characters/run.sh',
    recutOf: 'creaton-world-assets-hm-characters (scripts/world-assets/hm-characters/, gameweb/public/world-assets/hm/characters/)',
    regeneration: 'bash scripts/world-assets/alderwick-characters/run.sh',
  },
  license: LICENSE_NOTE,
  originalWork: true,
  provenance:
    'The five character designs, meshes, faces, outfits, palettes and clips were authored for this repository as original procedural work in scripts/world-assets/hm-characters/ (inspired by the cozy farm-life mood of Harvest Moon; no third-party or extracted assets). This pack reuses those design modules verbatim and changes only the post-design proportion fold, the recut budgets/wave clearance and the Jump grounding solve. No third-party, downloaded, traced or extracted art is used.',
  inspiration: 'Cozy farm-life mood and saturated earthy palette inspired by the Harvest Moon series; all names, designs, meshes, faces and outfits are original Creaton work. Alderwick\'s recut moves the silhouette from ultra-chibi toward a more natural storybook illustration proportion.',
  style: {
    name: ALDERWICK.label,
    recut: true,
    notANewDesign: true,
    proportions: {
      bodyScale: ALDERWICK.proportions.bodyScale,
      headScale: ALDERWICK.proportions.headScale,
      previousHm: { bodyScale: 0.84, headScale: 1.2 },
      method: 'After each original design is built, every vertex skinned to Head (head, face, hair, hats, braids, flowers) scales about the neck pivot by headScale; every other vertex scales uniformly by bodyScale. The rest rig, inverse bind matrices, clips and auto-grounding are rebuilt on the folded rig.',
    },
    designChanges: 'none — all five designs/farmer.mjs, wren.mjs, pip.mjs, bram.mjs and tilly.mjs are used verbatim from scripts/world-assets/hm-characters/',
    paletteChanges: 'none — identical material names, sRGB hex palettes, roughness and metallic values to the HM pack',
    clipChanges:
      'same five clip names, durations and authored rotation keys. The Alderwick profile solves Jump Hips grounding from the FK slope because Root scale/rotation (unlike the HM path assumption) means a Hips-local Y offset does not land 1:1 in world Y on longer legs; the raised-wave clearance and budgets are recomputed for the recut.',
    headWeightedFraction: Object.fromEntries(results.map((r) => [r.id, r.info.style?.headWeightedFraction])),
    bareHeadFraction: Object.fromEntries(results.map((r) => [r.id, r.info.style?.bareHeadFraction])),
    previousHmHeadWeightedFraction: { farmer: 0.517, wren: 0.669, pip: 0.508, bram: 0.668, tilly: 0.655 },
    previousHmBareHeadFraction: 'about 0.35-0.36 for every character',
  },
  technicalContract: {
    format: 'glTF 2.0 binary (.glb), embedded buffer, JSON + BIN chunks',
    skinned: true,
    rig: {
      jointCount: JOINT_NAMES.length,
      joints: [...JOINT_NAMES],
      hierarchy:
        'Root (origin) -> Hips -> Spine -> Chest -> Head; Chest -> UpperArm.L/R -> Forearm.L/R; Hips -> Thigh.L/R -> Shin.L/R -> Foot.L/R',
      weights: 'hard weights [1,0,0,0] (flat-shaded low-poly, one joint per vertex)',
      armatureNode: '<Name>Rig, mesh node <Name>Body, mesh <Name>, skin <Name>Skin',
    },
    clips: CLIP_CONTRACT,
    facing: '+Z (head/face, bib, toes all point +Z); +X is the character left',
    up: '+Y',
    units: 'metres',
    ground: 'boot soles at y = 0',
    root: 'Root joint at (0,0,0)',
    load: 'Scene.prefab(bytes); Animation.clip({ glb: bytes, animation: "Idle" | "Walk" | "Run" | "Jump" | "Use" })',
    rootMotion: 'Idle/Walk/Run are in-place loops with no Root translation; Jump animates Root Y to +0.44 m at its apex (same as the existing sprout/villager Jump); Use is an in-place bow + wave',
    noTextures: true,
    noMorphTargets: true,
    materials: 'Principled baseColorFactor only (sRGB palette converted to linear), matte roughness, a little metallic on brass buttons',
  },
  characters,
  previews: {
    dir: 'gameweb/public/world-assets/alderwick/previews/characters/',
    heroes: CHARACTER_ORDER.map((id) => ({ id, file: `${CHARACTERS[id].heroFile}` })),
    turnaround: CHARACTER_ORDER.filter((id) => previews[id]?.turnaround).map((id) => ({ id, file: `${id}-turnaround.png` })),
    clipStills: 'farmer-walk.png, farmer-run.png, farmer-jump.png, farmer-use.png and farmer-clips.png (2x2 contact sheet)',
    renderer: 'Baku 0.7.5 / Blender 5.3 EEVEE, preview-only garden stage and studio backdrop (never exported)',
  },
  validation: {
    generatorSelfCheck: {
      description: 'Built into the shared hm-characters builder and run by alderwick-characters.mjs with the Alderwick profile; runs on every generation. Any failure exits non-zero. Profile checks: recut Head-weighted span per character, bare-head diameter band, recut height/width/depth budgets, recut wave clearance and Jump landing/grounding with exact FK-slope grounding.',
      checks: [
        'GLB container, chunk sizes, bufferView alignment, accessors, embedded single buffer',
        '17 nodes: armature + 15 joints + mesh; rest translations, hierarchy, scene roots',
        'skin joints and inverse bind matrices match the rest pivots',
        'material palette, doubleSided, roughness/metallic, no textures or extensions',
        'POSITION/NORMAL/JOINTS_0/WEIGHTS_0, unit flat normals, winding agreement, degenerate triangles, hard weights, joint coverage (14 geometry joints, Root motion-only)',
        'bounds, height/width/depth budgets, min y = 0, x/z centring, byte and triangle budgets',
        'exact clip names/order/durations, strictly increasing key times, authored values, loop endpoints, one-shot rest endpoints, in-place loops, Jump Root lift +0.44 m',
        'forward-kinematics pose audit at every key plus 5 sub-key samples per interval: Idle/Use grounded, Walk/Run no sinking with visible bob, Jump apex clearance, Use wave hand raised and clear of headwear, Jump apex hands raised, A-pose hands clear of the torso',
        'recut proportion bands: Head-weighted geometry span per character and bare head diameter as fractions of total height',
      ],
      result: `0 errors on all ${CHARACTER_ORDER.length} GLBs`,
    },
    independentValidator: {
      script: 'scripts/world-assets/alderwick-characters/validate.mjs',
      description: 'Re-parses each GLB byte-for-byte (does not trust generator stats), recomputes heights/tris/verts/materials/clips/rig with the Alderwick profile, checks the client contract and recut proportion bands, compares fresh-build SHA-256 with the file on disk, re-checks default-profile HM byte identity, checks previews and writes this manifest.',
      result: errors.length === 0 ? 'PASS' : 'FAIL',
      characters: results.map((r) => ({ id: r.id, ok: r.ok, errors: r.errors })),
    },
    hmDefaultByteIdentity: {
      description: 'Rebuild every character with the default HM profile (profile seam omitted) and compare byte-for-byte with the untouched HM pack on disk, proving the shared generator still produces the original HM outputs.',
      result: hmIdentity.ok ? 'PASS (5/5 byte-identical)' : 'FAIL',
      files: hmIdentity.files,
    },
    recutProportions: {
      bodyScale: ALDERWICK.proportions.bodyScale,
      headScale: ALDERWICK.proportions.headScale,
      headWeightedRanges: ALDERWICK.headWeightedRange,
      bareHeadRange: ALDERWICK.bareHeadRange,
      measured: Object.fromEntries(results.map((r) => [r.id, { headWeightedFraction: r.info.style?.headWeightedFraction, bareHeadFraction: r.info.style?.bareHeadFraction }])),
    },
    khronos,
    repeatability: {
      method: 'rebuild each character in memory with the deterministic generator and compare SHA-256 with the committed-to-disk bytes',
      result: results.every((r) => r.info.repeatable) ? `PASS (${results.length}/${results.length} byte-identical)` : 'FAIL',
      sha256: Object.fromEntries(results.map((r) => [r.id, r.info.sha256])),
    },
    warnings,
  },
  notDelivered: [
    'This is a recut, not a new design: outfits, faces, hair, headwear, materials, palettes, rig joint names and clip names/durations are the original HM cast; only the proportion fold, recut budgets/wave clearance and Jump grounding solve differ.',
    'No in-engine (Scene.prefab/Animation.clip) browser smoke test was run from this asset task; the GLBs follow the same glTF 2.0/15-joint/5-clip contract as the existing villager.glb and were structurally validated and rendered in Baku.',
    'Previews were rendered with the shared original HM Baku preview scripts into the Alderwick preview folder only; they are diagnostic/storybook previews, not a human eyeball sign-off. No design-level repaint, new outfit, texture or clip re-authoring was done.',
  ],
  tooling: {
    node: 'Node 24 (repo Hermit toolchain, v24.15.0 on this build); generator/validator use built-in modules only',
    baku: 'Baku 0.7.5 with bundled Blender 5.3.0 EEVEE for preview renders (sessions/build dirs prefixed alderwick-characters)',
    khronos: khronos.available ? `gltf-validator ${khronos.validatorVersion}` : 'not available during this build',
  },
};

if (writeManifest && errors.length === 0) {
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`\nmanifest written: ${rel(MANIFEST)} (${statSync(MANIFEST).size} bytes)`);
}

console.log('');
console.log(`independent validator: ${errors.length === 0 ? 'PASS' : `FAIL (${errors.length} error${errors.length === 1 ? '' : 's'})`}`);
for (const w of warnings) console.log(`  warning: ${w}`);
console.log(`khronos: ${khronos.available ? `${khronos.errors} errors, ${khronos.warnings} warnings, ${khronos.infos} infos, ${khronos.hints} hints (validator ${khronos.validatorVersion})` : khronos.note}`);
console.log(`repeatability: ${results.every((r) => r.info.repeatable) ? 'PASS (byte-identical rebuild)' : 'FAIL'}`);
console.log(`previews: ${Object.values(previews).map((p) => (p.hero?.file ? p.hero.file.split('/').pop() : '?')).join(', ')}`);
if (errors.length) process.exit(1);
