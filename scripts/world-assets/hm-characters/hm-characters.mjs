#!/usr/bin/env node
// hm-characters.mjs — original procedural HM-inspired chibi characters for the
// Creaton world: skinned glTF 2.0 GLBs on one 15-joint humanoid rig with five
// clips (Idle 2.0 s loop, Walk 1.0 s loop, Run 0.7 s loop, Jump 0.5 s one-shot,
// Use 0.6 s one-shot).
//
//   node scripts/world-assets/hm-characters/hm-characters.mjs                # all characters + self-check
//   node scripts/world-assets/hm-characters/hm-characters.mjs --character farmer
//   node scripts/world-assets/hm-characters/hm-characters.mjs --character all
//   node scripts/world-assets/hm-characters/hm-characters.mjs --check        # validate existing GLBs against fresh builds
//   node scripts/world-assets/hm-characters/hm-characters.mjs --out /tmp/x.glb --character wren
//
// Technical base: the GLB container/animation writer and structural checks are
// adapted from this repo's scripts/world-assets/villager/villager.mjs (same
// client contract). Geometry, rig proportions, outfits, faces, hair and hats
// are new original procedural work; no third-party assets, textures, UVs,
// fonts, morph targets or external tools are involved.
//
// Rig (15 joints, hard weights, one skinned mesh per character):
//   <Name>Rig -> Root (ground pivot) -> Hips -> Spine -> Chest -> Head
//                                          -> Chest -> UpperArm.L/R -> Forearm.L/R
//                                          -> Hips -> Thigh.L/R -> Shin.L/R -> Foot.L/R
// Face +Z, +X is the character's left, soles exactly y = 0, root at origin.
//
// Self-checks: container/accessors, node/skin/IBM structure, flat normals,
// winding, hard weights, joint usage, material policy, bounds/placement,
// budgets, exact clip names/durations, key times, authored values, loop and
// one-shot endpoints, Jump root lift, and a forward-kinematics pose audit over
// every key plus 5 sub-key samples per interval (boot soles grounded, Jump
// apex clear, Use wave hand raised outside the headwear, Jump hands up, A-pose
// hands clear of the torso). Any failure exits non-zero.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASE_RIG, CHARACTERS, CHARACTER_ORDER, CHIBI_PROPORTIONS, chibiRig, CLIP_CONTRACT, JOINT_NAMES, MATERIAL_DEFAULTS } from './characters.mjs';
import { createMesh } from './lib/mesh.mjs';
import { buildClips, makeJoints, poseStats, quatFromEuler } from './lib/clips.mjs';
import { design as farmerDesign } from './designs/farmer.mjs';
import { design as wrenDesign } from './designs/wren.mjs';
import { design as pipDesign } from './designs/pip.mjs';
import { design as bramDesign } from './designs/bram.mjs';
import { design as tillyDesign } from './designs/tilly.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');

const DESIGNS = { farmer: farmerDesign, wren: wrenDesign, pip: pipDesign, bram: bramDesign, tilly: tillyDesign };
// Wave clearance: the raised hand must be outside the headwear's horizontal
// silhouette, or clearly below the lowest brim/peak edge (brimY).
const WAVE_CLEAR = {
  farmer: { r: 0.365, brimY: 1.15 },
  wren: { r: 0.355, brimY: 1.115 },
  pip: { r: 0.3, brimY: 1.14 },
  bram: { r: 0.32, brimY: 1.23 },
  tilly: { r: 0.36, brimY: 1.11 },
};
const GENERATOR = 'scripts/world-assets/hm-characters/hm-characters.mjs (procedural glTF 2.0; original HM-inspired chibi)';

// Style/profile seam. The default HM profile is exactly the existing
// ultra-chibi fold and leaves every HM GLB byte-identical. Another pack can
// pass a profile with its own proportions, per-character budgets, wave
// clearance, generator string and proportion-range checks; see
// scripts/world-assets/alderwick-characters/ for the Alderwick recut.
export const HM_PROFILE = {
  id: 'hm',
  proportions: CHIBI_PROPORTIONS,
  generator: GENERATOR,
};

// ---------------------------------------------------------------- helpers ---
const DEG = Math.PI / 180;
const f32 = Math.fround;
const align4 = (n) => (n + 3) & ~3;
const pascal = (s) => s.replace(/(^|[-_])([a-z0-9])/g, (_, __, c) => c.toUpperCase()).replace(/[^A-Za-z0-9]/g, '');

export function resolveRig(spec) {
  return { ...BASE_RIG, ...spec.rig, sole: { ...BASE_RIG.sole, ...(spec.rig.sole ?? {}) } };
}

function linearFromHex(hex) {
  const h = hex.replace('#', '');
  const out = [];
  for (let i = 0; i < 3; i++) {
    const c = parseInt(h.slice(i * 2, i * 2 + 2), 16) / 255;
    out.push(c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  }
  return out;
}

function describeCharacter(spec, rig) {
  const C = pascal(spec.id);
  return {
    C,
    nodeNames: [`${C}Rig`, ...JOINT_NAMES, `${C}Body`],
    rigName: `${C}Rig`,
    meshNodeName: `${C}Body`,
    meshName: C,
    skinName: `${C}Skin`,
    sceneName: `${C}Scene`,
  };
}

function describeMaterials(spec) {
  const C = pascal(spec.id);
  return Object.entries(spec.palette).map(([slot, hex]) => {
    const d = MATERIAL_DEFAULTS[slot];
    if (!d) throw new Error(`${spec.id}: palette slot "${slot}" has no MATERIAL_DEFAULTS entry`);
    return { name: `Hm${C}${pascal(slot)}`, slot, hex, roughness: d.roughness, metallic: d.metallic ?? 0 };
  });
}

// ------------------------------------------------------------ GLB writer -----
class BinWriter {
  constructor() {
    this.chunks = [];
    this.length = 0;
    this.views = [];
    this.accessors = [];
  }
  view(typedArray, target) {
    const pad = align4(this.length) - this.length;
    if (pad) {
      this.chunks.push(Buffer.alloc(pad));
      this.length += pad;
    }
    const bytes = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const view = { buffer: 0, byteOffset: this.length, byteLength: bytes.length };
    if (target !== undefined) view.target = target;
    this.chunks.push(bytes);
    this.length += bytes.length;
    this.views.push(view);
    return this.views.length - 1;
  }
  accessor(typedArray, { componentType, type, count, target, min, max }) {
    const bufferView = this.view(typedArray, target);
    const accessor = { bufferView, componentType, count, type };
    if (min) accessor.min = min;
    if (max) accessor.max = max;
    this.accessors.push(accessor);
    return this.accessors.length - 1;
  }
}

const LANES_OF = { translation: 3, scale: 3, rotation: 4 };

function buildAnimation(clip, restLocal, writer) {
  const times = Float32Array.from(clip.times);
  for (let i = 1; i < times.length; i++) if (!(times[i] > times[i - 1])) throw new Error(`${clip.name}: key times are not strictly increasing at ${i}`);
  if (times[0] !== 0) throw new Error(`${clip.name}: first key time must be 0`);
  if (Math.abs(times[times.length - 1] - clip.duration) > 1e-6) throw new Error(`${clip.name}: last key time does not equal the duration`);
  const input = writer.accessor(times, { componentType: 5126, type: 'SCALAR', count: times.length, min: [times[0]], max: [times[times.length - 1]] });
  const channels = [];
  const samplers = [];
  for (const [jointName, track] of Object.entries(clip.tracks)) {
    const jointIndex = JOINT_NAMES.indexOf(jointName);
    if (jointIndex < 0) throw new Error(`${clip.name}: unknown joint ${jointName}`);
    const node = jointIndex + 1;
    for (const path of ['rotation', 'translation', 'scale']) {
      let keys = track[path];
      if (!keys) continue;
      if (keys.length !== clip.times.length) throw new Error(`${clip.name}/${jointName}: ${path} has ${keys.length} keys, expected ${clip.times.length}`);
      if (path === 'rotation') keys = keys.map(quatFromEuler);
      if (path === 'translation') keys = keys.map((offset) => [restLocal[jointIndex][0] + offset[0], restLocal[jointIndex][1] + offset[1], restLocal[jointIndex][2] + offset[2]]);
      const lanes = LANES_OF[path];
      const values = new Float32Array(keys.length * lanes);
      keys.forEach((value, i) => {
        if (value.length !== lanes) throw new Error(`${clip.name}/${jointName}: ${path} key has ${value.length} lanes, expected ${lanes}`);
        for (let lane = 0; lane < lanes; lane++) {
          const n = value[lane];
          if (!Number.isFinite(n)) throw new Error(`${clip.name}/${jointName}: non-finite ${path} value`);
          values[i * lanes + lane] = n;
        }
      });
      const output = writer.accessor(values, { componentType: 5126, type: lanes === 4 ? 'VEC4' : 'VEC3', count: keys.length });
      samplers.push({ input, output, interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node, path } });
    }
  }
  return { name: clip.name, channels, samplers };
}

// ---------------------------------------------------------------- builder ----
export function buildCharacter(id, { profile = HM_PROFILE } = {}) {
  const spec = CHARACTERS[id];
  if (!spec) throw new Error(`unknown character "${id}"`);
  const designFn = DESIGNS[id];
  if (!designFn) throw new Error(`no design registered for "${id}"`);
  const proportions = profile.proportions ?? CHIBI_PROPORTIONS;
  const budgets = profile.budgets?.[id] ?? spec.budgets;
  const generator = profile.generator ?? GENERATOR;
  const wave = profile.waveClear?.[id] ?? WAVE_CLEAR[id] ?? { r: 0.3, brimY: 1.15 };
  const rig = resolveRig(spec);
  const names = describeCharacter(spec, rig);
  const allMaterials = describeMaterials(spec);
  const M = Object.fromEntries(allMaterials.map((m) => [m.slot, m.name]));
  // Joint indices are stable across the chibi fold below; only rest offsets change.
  const { index } = makeJoints(rig);

  // --- geometry -------------------------------------------------------------
  const b = createMesh(allMaterials, (name) => index[name]);
  designFn(b, M, rig, spec);

  // Fold the authored design into the ultra-chibi rest pose. All geometry is
  // either Head-weighted (head, face, hair, hats, braids, head flowers) or body
  // weighted (everything else), so the same transform can be applied per vertex
  // before accessors are written. Both scales are uniform, which keeps the
  // authored flat normals valid and leaves winding untouched.
  const headJoint = JOINT_NAMES.indexOf('Head');
  const bodyScale = proportions.bodyScale;
  const headScale = proportions.headScale;
  const headPivot = rig.headPivotY * bodyScale;
  for (const prim of b.prims) {
    for (let i = 0; i < prim.pos.length / 3; i += 1) {
      const head = prim.joints[i * 4] === headJoint;
      const y = prim.pos[i * 3 + 1];
      prim.pos[i * 3] *= head ? headScale : bodyScale;
      prim.pos[i * 3 + 1] = head ? headPivot + (y - rig.headPivotY) * headScale : y * bodyScale;
      prim.pos[i * 3 + 2] *= head ? headScale : bodyScale;
    }
  }
  const finalRig = chibiRig(rig, proportions);
  const { joints, restLocal } = makeJoints(finalRig);

  // --- mesh → accessors (only materials that actually carry faces) ----------
  const writer = new BinWriter();
  const used = [];
  const primitives = [];
  let vertexCount = 0;
  let triangleCount = 0;
  const usedJoints = new Set();
  for (let mat = 0; mat < allMaterials.length; mat++) {
    const prim = b.prims[mat];
    const count = prim.pos.length / 3;
    if (!count) continue;
    if (count > 65535) throw new Error(`${allMaterials[mat].name} has ${count} vertices; UNSIGNED_SHORT indices would overflow`);
    if (prim.idx.length % 3 !== 0) throw new Error(`${allMaterials[mat].name}: index count is not a multiple of 3`);
    const positions = Float32Array.from(prim.pos);
    const normals = Float32Array.from(prim.nrm);
    const jointsArr = Uint8Array.from(prim.joints);
    const weights = Float32Array.from(prim.weights);
    const indices = Uint16Array.from(prim.idx);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < count; i++) {
      for (let axis = 0; axis < 3; axis++) {
        const value = positions[i * 3 + axis];
        if (value < min[axis]) min[axis] = value;
        if (value > max[axis]) max[axis] = value;
      }
      usedJoints.add(jointsArr[i * 4]);
    }
    const positionAcc = writer.accessor(positions, { componentType: 5126, type: 'VEC3', count, target: 34962, min, max });
    const normalAcc = writer.accessor(normals, { componentType: 5126, type: 'VEC3', count, target: 34962 });
    const jointsAcc = writer.accessor(jointsArr, { componentType: 5121, type: 'VEC4', count, target: 34962 });
    const weightsAcc = writer.accessor(weights, { componentType: 5126, type: 'VEC4', count, target: 34962 });
    const indexAcc = writer.accessor(indices, { componentType: 5123, type: 'SCALAR', count: indices.length, target: 34963 });
    used.push(allMaterials[mat]);
    primitives.push({
      attributes: { POSITION: positionAcc, NORMAL: normalAcc, JOINTS_0: jointsAcc, WEIGHTS_0: weightsAcc },
      indices: indexAcc,
      material: used.length - 1,
      mode: 4,
    });
    vertexCount += count;
    triangleCount += indices.length / 3;
  }
  {
    const missing = joints.filter((j, i) => j.name !== 'Root' && !usedJoints.has(i)).map((j) => j.name);
    if (missing.length) throw new Error(`${id}: joints without any skinned vertex: ${missing.join(', ')}`);
    if (usedJoints.has(JOINT_NAMES.indexOf('Root'))) throw new Error(`${id}: Root must not carry skinned vertices`);
  }

  // --- inverse bind matrices (rest pose = pure joint translations) ----------
  const ibm = [];
  for (const joint of joints) ibm.push(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -joint.pos[0], -joint.pos[1], -joint.pos[2], 1);
  const inverseBindAcc = writer.accessor(Float32Array.from(ibm), { componentType: 5126, type: 'MAT4', count: joints.length });

  // --- clips & animations ---------------------------------------------------
  const { clips } = buildClips(finalRig, { exactGrounding: profile.exactGrounding === true });
  const animations = clips.map((clip) => buildAnimation(clip, restLocal, writer));

  // --- nodes / scene --------------------------------------------------------
  const nodes = [{ name: names.rigName, children: [1] }];
  for (let i = 0; i < joints.length; i++) {
    const joint = joints[i];
    const node = { name: joint.name, translation: restLocal[i] };
    const children = joints.map((child, ci) => (child.parent === joint.name ? ci + 1 : null)).filter((v) => v !== null);
    if (children.length) node.children = children;
    nodes.push(node);
  }
  nodes.push({ name: names.meshNodeName, mesh: 0, skin: 0 });

  const gltf = {
    asset: { version: '2.0', generator },
    scene: 0,
    scenes: [{ name: names.sceneName, nodes: [0, nodes.length - 1] }],
    nodes,
    skins: [{ name: names.skinName, joints: joints.map((_, i) => i + 1), skeleton: 1, inverseBindMatrices: inverseBindAcc }],
    meshes: [{ name: names.meshName, primitives }],
    materials: used.map((m) => ({
      name: m.name,
      doubleSided: true,
      pbrMetallicRoughness: {
        baseColorFactor: [...linearFromHex(m.hex), 1],
        metallicFactor: m.metallic,
        roughnessFactor: m.roughness,
      },
    })),
    animations,
    accessors: writer.accessors,
    bufferViews: writer.views,
    buffers: [{ byteLength: 0 }],
  };

  const bin = Buffer.concat(writer.chunks, writer.length);
  const paddedBin = Buffer.concat([bin, Buffer.alloc(align4(bin.length) - bin.length)]);
  gltf.buffers[0].byteLength = paddedBin.length;
  const jsonBytes = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPadded = Buffer.concat([jsonBytes, Buffer.alloc(align4(jsonBytes.length) - jsonBytes.length, 0x20)]);
  const totalLength = 12 + 8 + jsonPadded.length + 8 + paddedBin.length;
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonPadded.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(paddedBin.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  const glb = Buffer.concat([header, jsonHeader, jsonPadded, binHeader, paddedBin]);

  // --- built-in validation --------------------------------------------------
  const expected = {
    names,
    rig: finalRig,
    materials: used.map((m) => ({ ...m })),
    clips,
    limits: limitsFor(spec, budgets),
    wave,
    generator: generator === GENERATOR ? undefined : generator,
    proportions: profile.id === 'hm' ? undefined : { bodyScale, headScale },
    style: profile.id ?? 'hm',
    headWeightedRange: profile.headWeightedRange?.[id] ?? profile.headWeightedRange,
    bareHeadRange: profile.bareHeadRange?.[id] ?? profile.bareHeadRange,
  };
  const report = validateGlb(glb, spec, expected);
  report.stats.id = spec.id;
  report.stats.file = spec.file;
  report.stats.name = spec.name;
  report.stats.role = spec.role;
  report.stats.generator = generator;
  report.stats.sha256 = createHash('sha256').update(glb).digest('hex');
  return { glb, report, rig: finalRig, spec };
}

function limitsFor(spec, budgets = spec.budgets) {
  return {
    bytes: [30_000, budgets.bytes],
    triangles: [1_500, budgets.triangles],
    materials: [8, 40],
    joints: 15,
    height: budgets.height,
    width: budgets.width,
    depth: budgets.depth,
    groundTolerance: 0.002,
    centreTolerance: 0.045,
  };
}

// ------------------------------------------------------------ GLB reader -----
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const COMPONENT_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const GLB_JSON = 0x4e4f534a;
const GLB_BIN = 0x004e4942;

function readGlb(bytes) {
  const errors = [];
  if (bytes.length < 20) return { errors: ['file is shorter than a GLB header'], json: null, bin: null };
  if (bytes.toString('ascii', 0, 4) !== 'glTF') errors.push('bad GLB magic');
  if (bytes.readUInt32LE(4) !== 2) errors.push('container version is not 2');
  if (bytes.readUInt32LE(8) !== bytes.length) errors.push('header length does not match file size');
  let offset = 12;
  let json = null;
  let bin = null;
  let chunkIndex = 0;
  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32LE(offset);
    const type = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + length > bytes.length) {
      errors.push('chunk extends past the end of the file');
      break;
    }
    if (chunkIndex === 0 && type !== GLB_JSON) errors.push('first chunk is not JSON');
    if (chunkIndex === 1 && type !== GLB_BIN) errors.push('second chunk is not BIN');
    if (type === GLB_JSON) {
      try {
        json = JSON.parse(bytes.toString('utf8', start, start + length));
      } catch (error) {
        errors.push('JSON chunk does not parse: ' + error.message);
      }
    } else if (type === GLB_BIN) {
      bin = bytes.subarray(start, start + length);
    }
    offset = start + length;
    chunkIndex++;
  }
  if (offset !== bytes.length) errors.push('trailing bytes after the last chunk');
  if (!json) errors.push('no JSON chunk');
  if (!bin) errors.push('no BIN chunk');
  if (chunkIndex !== 2) errors.push(`expected exactly 2 chunks, found ${chunkIndex}`);
  return { errors, json, bin };
}

function readAccessor(json, bin, accessorIndex) {
  const a = json.accessors[accessorIndex];
  const view = json.bufferViews[a.bufferView];
  const lanes = COMPONENTS[a.type];
  const componentBytes = COMPONENT_BYTES[a.componentType];
  const base = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const out = new Array(a.count * lanes);
  for (let i = 0; i < out.length; i++) {
    const at = base + i * componentBytes;
    switch (a.componentType) {
      case 5126:
        out[i] = bin.readFloatLE(at);
        break;
      case 5123:
        out[i] = bin.readUInt16LE(at);
        break;
      case 5121:
        out[i] = bin.readUInt8(at);
        break;
      case 5125:
        out[i] = bin.readUInt32LE(at);
        break;
      default:
        throw new Error(`unsupported accessor component type ${a.componentType}`);
    }
  }
  return out;
}

const nearly = (a, b, tolerance = 1e-5) => Math.abs(a - b) <= tolerance;
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function validateGlb(bytes, spec, expected) {
  const errors = [];
  const fail = (message) => errors.push(message);
  const { errors: containerErrors, json: gltf, bin } = readGlb(bytes);
  for (const message of containerErrors) fail(message);
  if (!gltf || !bin) return { errors, stats: { id: spec.id, bytes: bytes.length } };
  const { names, rig, materials: expMaterials, clips, limits, wave } = expected;
  const ctx = makeJoints(rig);

  if (gltf.asset?.version !== '2.0') fail('asset.version is not 2.0');
  if (typeof gltf.asset?.generator !== 'string' || (expected.generator ? gltf.asset.generator !== expected.generator : !gltf.asset.generator.includes('hm-characters'))) fail('asset.generator does not name the expected generator');

  // buffers / views / accessors stay inside the embedded BIN chunk and aligned.
  if ((gltf.buffers ?? []).length !== 1) fail('expected exactly one embedded buffer');
  const buffer = gltf.buffers?.[0];
  if (buffer) {
    if (buffer.uri !== undefined) fail('buffer has an external uri');
    if (buffer.byteLength !== bin.length) fail(`buffer.byteLength ${buffer.byteLength} != BIN chunk ${bin.length}`);
  }
  const views = gltf.bufferViews ?? [];
  for (const [i, view] of views.entries()) {
    if ((view.byteOffset ?? 0) % 4 !== 0) fail(`bufferView ${i} byteOffset is not 4-byte aligned`);
    if ((view.byteOffset ?? 0) + view.byteLength > bin.length) fail(`bufferView ${i} runs past the BIN chunk`);
  }
  const acc = gltf.accessors ?? [];
  for (const [i, a] of acc.entries()) {
    const view = views[a.bufferView];
    if (!view) {
      fail(`accessor ${i} references missing bufferView ${a.bufferView}`);
      continue;
    }
    const lanes = COMPONENTS[a.type];
    const componentBytes = COMPONENT_BYTES[a.componentType];
    if (!lanes || !componentBytes) {
      fail(`accessor ${i} has unsupported type/componentType`);
      continue;
    }
    const start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const end = start + a.count * lanes * componentBytes;
    if (start % componentBytes !== 0) fail(`accessor ${i} byteOffset is not aligned to its component size`);
    if (end > (view.byteOffset ?? 0) + view.byteLength) fail(`accessor ${i} runs past its bufferView`);
    if (end > bin.length) fail(`accessor ${i} runs past the BIN chunk`);
  }

  for (const key of ['textures', 'images', 'samplers', 'cameras', 'extensionsUsed', 'extensionsRequired']) {
    if (gltf[key] !== undefined) fail(`unexpected "${key}" in the GLB`);
  }

  // node hierarchy and rest transforms.
  const nodes = gltf.nodes ?? [];
  if (nodes.length !== names.nodeNames.length) fail(`expected ${names.nodeNames.length} nodes, found ${nodes.length}`);
  const nodeNames = nodes.map((n) => n.name);
  if (JSON.stringify(nodeNames) !== JSON.stringify(names.nodeNames)) fail(`unexpected node names: ${nodeNames.join(', ')}`);
  if (JSON.stringify(nodes[0]?.children) !== JSON.stringify([1])) fail(`${names.rigName} must have Root as its only child`);
  for (let i = 0; i < ctx.joints.length; i++) {
    const node = nodes[i + 1];
    const joint = ctx.joints[i];
    const want = ctx.restLocal[i];
    if (!node || JSON.stringify(node.translation) !== JSON.stringify(want)) fail(`node "${joint.name}" rest translation must be ${JSON.stringify(want)}`);
    if (node?.rotation || node?.scale || node?.matrix) fail(`node "${joint.name}" must have no rest rotation/scale/matrix`);
    const expectedChildren = ctx.joints.map((child, ci) => (child.parent === joint.name ? ci + 1 : null)).filter((v) => v !== null);
    if (!expectedChildren.length) {
      if (node?.children !== undefined) fail(`leaf joint "${joint.name}" must not have children`);
    } else if (JSON.stringify(node?.children) !== JSON.stringify(expectedChildren)) {
      fail(`joint "${joint.name}" children must be ${JSON.stringify(expectedChildren)}`);
    }
  }
  const meshNode = nodes[nodes.length - 1];
  if (meshNode?.mesh !== 0 || meshNode?.skin !== 0 || meshNode?.children || meshNode?.translation || meshNode?.rotation || meshNode?.scale) fail(`${names.meshNodeName} must be the root mesh node with mesh 0, skin 0 and no transform`);
  if (JSON.stringify(gltf.scenes?.[gltf.scene ?? 0]?.nodes) !== JSON.stringify([0, nodes.length - 1])) fail(`default scene must contain ${names.rigName} and ${names.meshNodeName}`);

  // skin: joints, skeleton, inverse bind matrices matching the rest pivots.
  const skin = gltf.skins?.[0];
  if (!skin) fail('no skin');
  else {
    if (JSON.stringify(skin.joints) !== JSON.stringify(ctx.joints.map((_, i) => i + 1))) fail('skin joints must be nodes 1..15');
    if (skin.skeleton !== 1) fail('skin skeleton must be node 1 (Root)');
    if (skin.inverseBindMatrices === undefined) fail('skin has no inverseBindMatrices');
    else {
      if (acc[skin.inverseBindMatrices]?.count !== ctx.joints.length) fail(`inverseBindMatrices must have ${ctx.joints.length} matrices`);
      const ibm = readAccessor(gltf, bin, skin.inverseBindMatrices);
      const want = ctx.joints.flatMap((joint) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -joint.pos[0], -joint.pos[1], -joint.pos[2], 1]);
      if (ibm.length !== want.length || ibm.some((v, i) => !nearly(v, want[i], 1e-6))) fail('inverse bind matrices do not match the rest pose pivots');
    }
  }

  // materials: plain Principled colours, no textures or extension blocks.
  const materials = gltf.materials ?? [];
  if (materials.length !== expMaterials.length) fail(`expected ${expMaterials.length} used materials, found ${materials.length}`);
  const materialNames = [];
  for (const [i, mat] of materials.entries()) {
    const want = expMaterials[i];
    materialNames.push(mat.name);
    if (!want || mat.name !== want.name) fail(`material ${i} is named "${mat.name}", expected "${want?.name}"`);
    if (mat.doubleSided !== true) fail(`material "${mat.name}" must be doubleSided`);
    if (mat.pbrMetallicRoughness?.baseColorFactor?.length !== 4) fail(`material "${mat.name}" has no RGBA baseColorFactor`);
    else {
      const wantColor = [...linearFromHex(want.hex), 1];
      if (mat.pbrMetallicRoughness.baseColorFactor.some((v, lane) => !nearly(v, wantColor[lane], 1e-6))) fail(`material "${mat.name}" baseColorFactor does not match ${want.hex}`);
    }
    if (mat.pbrMetallicRoughness?.metallicFactor !== want.metallic) fail(`material "${mat.name}" metallicFactor mismatch`);
    if (mat.pbrMetallicRoughness?.roughnessFactor !== want.roughness) fail(`material "${mat.name}" roughnessFactor mismatch`);
    if (mat.pbrMetallicRoughness?.baseColorTexture || mat.normalTexture || mat.occlusionTexture || mat.emissiveTexture || mat.emissiveFactor) fail(`material "${mat.name}" carries a texture or emission`);
    if (mat.extensions) fail(`material "${mat.name}" carries extensions`);
  }

  // meshes: one skinned mesh, flat normals, hard weights, valid indices.
  if ((gltf.meshes ?? []).length !== 1) fail('expected exactly one mesh');
  const mesh = gltf.meshes?.[0];
  const primsOut = mesh?.primitives ?? [];
  if (!primsOut.length) fail('mesh has no primitives');
  if (mesh?.name !== names.meshName) fail(`mesh must be named "${names.meshName}"`);
  if (mesh?.weights || mesh?.extras?.targetNames) fail('morph targets are not allowed');
  if (primsOut.length !== expMaterials.length) fail(`expected ${expMaterials.length} primitives (one per material), found ${primsOut.length}`);
  const usedMaterials = new Set();
  let vertices = 0;
  let triangles = 0;
  let degenerate = 0;
  let badNormal = 0;
  let badWinding = 0;
  let weightSumError = 0;
  let nonHardWeights = 0;
  const boundsMin = [Infinity, Infinity, Infinity];
  const boundsMax = [-Infinity, -Infinity, -Infinity];
  const jointUse = new Set();
  const headJointIndex = JOINT_NAMES.indexOf('Head');
  let headMinY = Infinity;
  let headMaxY = -Infinity;
  for (const [p, prim] of primsOut.entries()) {
    const attrs = prim.attributes ?? {};
    for (const key of ['POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0']) {
      if (attrs[key] === undefined) fail(`primitive ${p} is missing ${key}`);
    }
    for (const key of Object.keys(attrs)) {
      if (!['POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0'].includes(key)) fail(`primitive ${p} has unexpected attribute ${key}`);
    }
    if (prim.mode !== undefined && prim.mode !== 4) fail(`primitive ${p} is not TRIANGLES`);
    if (prim.material !== p) fail(`primitive ${p} must reference material ${p}`);
    if (!gltf.materials?.[prim.material]) fail(`primitive ${p} references a missing material`);
    usedMaterials.add(prim.material);
    if (prim.targets) fail(`primitive ${p} has morph targets`);
    if (prim.indices === undefined) {
      fail(`primitive ${p} has no indices`);
      continue;
    }
    const posAcc = acc[attrs.POSITION];
    if (!posAcc) continue;
    const count = posAcc.count;
    vertices += count;
    if (!Array.isArray(posAcc.min) || !Array.isArray(posAcc.max)) fail(`primitive ${p} POSITION has no min/max`);
    const positions = readAccessor(gltf, bin, attrs.POSITION);
    for (let axis = 0; axis < 3; axis++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = axis; i < positions.length; i += 3) {
        if (positions[i] < lo) lo = positions[i];
        if (positions[i] > hi) hi = positions[i];
        if (positions[i] < boundsMin[axis]) boundsMin[axis] = positions[i];
        if (positions[i] > boundsMax[axis]) boundsMax[axis] = positions[i];
      }
      if (!nearly(lo, posAcc.min[axis], 1e-6) || !nearly(hi, posAcc.max[axis], 1e-6)) fail(`primitive ${p} POSITION min/max does not match its data (axis ${axis})`);
    }
    if (acc[attrs.NORMAL]?.count !== count) fail(`primitive ${p} NORMAL count mismatch`);
    const normals = readAccessor(gltf, bin, attrs.NORMAL);
    for (let i = 0; i < normals.length; i += 3) {
      const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
      if (!nearly(length, 1, 1e-3)) {
        badNormal++;
        break;
      }
    }
    if (acc[attrs.JOINTS_0]?.count !== count || acc[attrs.JOINTS_0]?.type !== 'VEC4' || acc[attrs.JOINTS_0]?.componentType !== 5121) fail(`primitive ${p} JOINTS_0 count/type mismatch`);
    if (acc[attrs.WEIGHTS_0]?.count !== count || acc[attrs.WEIGHTS_0]?.type !== 'VEC4' || acc[attrs.WEIGHTS_0]?.componentType !== 5126) fail(`primitive ${p} WEIGHTS_0 count/type mismatch`);
    const jointsArr = readAccessor(gltf, bin, attrs.JOINTS_0);
    const weights = readAccessor(gltf, bin, attrs.WEIGHTS_0);
    for (let v = 0; v < count; v++) {
      const sums = weights[v * 4] + weights[v * 4 + 1] + weights[v * 4 + 2] + weights[v * 4 + 3];
      if (!nearly(sums, 1, 1e-5)) {
        weightSumError++;
        break;
      }
      if (!(nearly(weights[v * 4], 1, 1e-6) && weights[v * 4 + 1] === 0 && weights[v * 4 + 2] === 0 && weights[v * 4 + 3] === 0)) {
        nonHardWeights++;
        break;
      }
      const joint = jointsArr[v * 4];
      if (joint >= ctx.joints.length || jointsArr[v * 4 + 1] !== 0 || jointsArr[v * 4 + 2] !== 0 || jointsArr[v * 4 + 3] !== 0) {
        fail(`primitive ${p} vertex ${v} has an invalid joint index (${jointsArr.slice(v * 4, v * 4 + 4).join(',')})`);
        break;
      }
      jointUse.add(joint);
      if (joint === headJointIndex) {
        const y = positions[v * 3 + 1];
        if (y < headMinY) headMinY = y;
        if (y > headMaxY) headMaxY = y;
      }
    }
    const indices = readAccessor(gltf, bin, prim.indices);
    if (indices.length % 3 !== 0) fail(`primitive ${p} index count is not a multiple of 3`);
    for (const index of indices) {
      if (index >= count) {
        fail(`primitive ${p} index ${index} is out of range for ${count} vertices`);
        break;
      }
    }
    // Per-triangle checks: non-degenerate, and each stored vertex normal agrees
    // with the triangle winding (0.99 cosine allows slightly non-planar quads).
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const ia = indices[i] * 3;
      const ib = indices[i + 1] * 3;
      const ic = indices[i + 2] * 3;
      const a = [positions[ia], positions[ia + 1], positions[ia + 2]];
      const b3 = [positions[ib], positions[ib + 1], positions[ib + 2]];
      const c = [positions[ic], positions[ic + 1], positions[ic + 2]];
      const n = cross3(sub3(b3, a), sub3(c, a));
      const area2 = Math.hypot(n[0], n[1], n[2]);
      if (area2 < 1e-10) {
        degenerate++;
        continue;
      }
      const geo = [n[0] / area2, n[1] / area2, n[2] / area2];
      for (const vi of [ia, ib, ic]) {
        const stored = [normals[vi], normals[vi + 1], normals[vi + 2]];
        if (dot3(stored, geo) < 0.99) {
          badWinding++;
          break;
        }
      }
    }
    triangles += indices.length / 3;
  }
  if (usedMaterials.size !== expMaterials.length) fail('not every material is used by a primitive');
  if (badNormal) fail(`${badNormal} primitive(s) contain non-unit normals`);
  if (badWinding) fail(`${badWinding} triangle(s) have a normal that disagrees with their winding`);
  if (degenerate) fail(`${degenerate} degenerate triangle(s)`);
  if (weightSumError) fail(`${weightSumError} primitive(s) have vertex weights that do not sum to 1`);
  if (nonHardWeights) fail(`${nonHardWeights} primitive(s) contain non-hard weights (this build expects [1, 0, 0, 0])`);
  if (jointUse.size !== ctx.joints.length - 1) fail(`only ${jointUse.size} of ${ctx.joints.length - 1} geometry joints are referenced by vertices`);
  if (jointUse.has(JOINT_NAMES.indexOf('Root'))) fail('Root (a motion-only joint) must not be referenced by vertices');

  // bounds / budgets / placement.
  const size = [boundsMax[0] - boundsMin[0], boundsMax[1] - boundsMin[1], boundsMax[2] - boundsMin[2]];
  const centre = [(boundsMin[0] + boundsMax[0]) / 2, (boundsMin[2] + boundsMax[2]) / 2];
  if (!(bytes.length >= limits.bytes[0] && bytes.length <= limits.bytes[1])) fail(`file size ${bytes.length} outside ${limits.bytes.join('–')} bytes`);
  if (!(triangles >= limits.triangles[0] && triangles <= limits.triangles[1])) fail(`${triangles} triangles outside ${limits.triangles.join('–')}`);
  if (!(materials.length >= limits.materials[0] && materials.length <= limits.materials[1])) fail(`${materials.length} materials outside ${limits.materials.join('–')}`);
  if (!(size[1] >= limits.height[0] && size[1] <= limits.height[1])) fail(`height ${size[1].toFixed(3)} m outside ${limits.height.join('–')} m`);
  if (!(size[0] >= limits.width[0] && size[0] <= limits.width[1])) fail(`width ${size[0].toFixed(3)} m outside ${limits.width.join('–')} m`);
  if (!(size[2] >= limits.depth[0] && size[2] <= limits.depth[1])) fail(`depth ${size[2].toFixed(3)} m outside ${limits.depth.join('–')} m`);
  if (Math.abs(boundsMin[1]) > limits.groundTolerance) fail(`base is not at y = 0 (min y = ${boundsMin[1]} m)`);
  if (Math.abs(centre[0]) > limits.centreTolerance || Math.abs(centre[1]) > limits.centreTolerance) fail(`bounds are not centred on x/z (centre x = ${centre[0].toFixed(3)}, z = ${centre[1].toFixed(3)})`);
  // Proportion checks used by style profiles (undefined for the HM default):
  // Head-weighted geometry span / total height, and the bare head sphere's
  // diameter / total height. These catch a cast that silently drifts back to
  // chibi proportions even if its height budget still passes.
  const headWeightedFraction = headMaxY > headMinY ? (headMaxY - headMinY) / size[1] : null;
  const bareHeadFraction = (2 * rig.headRY) / size[1];
  if (expected.headWeightedRange && headWeightedFraction !== null) {
    if (!(headWeightedFraction >= expected.headWeightedRange[0] && headWeightedFraction <= expected.headWeightedRange[1])) {
      fail(`Head-weighted geometry span is ${(headWeightedFraction * 100).toFixed(1)}% of total height, outside ${(expected.headWeightedRange[0] * 100).toFixed(0)}–${(expected.headWeightedRange[1] * 100).toFixed(0)}%`);
    }
  }
  if (expected.bareHeadRange) {
    if (!(bareHeadFraction >= expected.bareHeadRange[0] && bareHeadFraction <= expected.bareHeadRange[1])) {
      fail(`bare head diameter is ${(bareHeadFraction * 100).toFixed(1)}% of total height, outside ${(expected.bareHeadRange[0] * 100).toFixed(0)}–${(expected.bareHeadRange[1] * 100).toFixed(0)}%`);
    }
  }

  // animations: names, times, values, endpoints and rest-pose rules.
  const gltfClips = gltf.animations ?? [];
  if (gltfClips.length !== CLIP_CONTRACT.length) fail(`expected ${CLIP_CONTRACT.length} animations, found ${gltfClips.length}`);
  const clipReport = [];
  for (const [c, animation] of gltfClips.entries()) {
    const expectedClip = CLIP_CONTRACT[c];
    const clip = clips[c];
    if (!expectedClip || !clip) break;
    if (animation.name !== expectedClip.name) fail(`animation ${c} is named "${animation.name}", expected "${expectedClip.name}"`);
    const channels = animation.channels ?? [];
    const samplers = animation.samplers ?? [];
    const expectedChannels = Object.values(clip.tracks).reduce((sum, track) => sum + (track.rotation ? 1 : 0) + (track.translation ? 1 : 0) + (track.scale ? 1 : 0), 0);
    if (channels.length !== expectedChannels) fail(`${animation.name}: expected ${expectedChannels} channels, found ${channels.length}`);
    const seen = new Set();
    let duration = 0;
    for (const channel of channels) {
      const sampler = samplers[channel.sampler];
      const path = channel.target?.path;
      const node = channel.target?.node;
      const jointIndex = node - 1;
      const jointName = JOINT_NAMES[jointIndex];
      const key = `${node}:${path}`;
      if (seen.has(key)) fail(`${animation.name}: duplicate channel ${key}`);
      seen.add(key);
      if (!sampler) {
        fail(`${animation.name}: channel references a missing sampler`);
        continue;
      }
      if (sampler.interpolation !== undefined && sampler.interpolation !== 'LINEAR') fail(`${animation.name}: interpolation must be LINEAR`);
      if (jointName === undefined) fail(`${animation.name}: channel targets non-joint node ${node}`);
      if (!['rotation', 'translation', 'scale'].includes(path)) fail(`${animation.name}: unsupported target path ${path}`);
      const lanes = LANES_OF[path];
      if (!lanes || jointName === undefined) continue;
      const inputAcc = acc[sampler.input];
      const outputAcc = acc[sampler.output];
      const times = readAccessor(gltf, bin, sampler.input);
      const values = readAccessor(gltf, bin, sampler.output);
      if (!inputAcc || inputAcc.type !== 'SCALAR' || inputAcc.componentType !== 5126) fail(`${animation.name}: sampler input is not a float SCALAR accessor`);
      if (!outputAcc || outputAcc.type !== (lanes === 4 ? 'VEC4' : 'VEC3') || outputAcc.componentType !== 5126) fail(`${animation.name}: sampler output has the wrong type`);
      if (!Array.isArray(inputAcc?.min) || !Array.isArray(inputAcc?.max)) fail(`${animation.name}: input accessor is missing min/max`);
      else {
        if (!nearly(inputAcc.min[0], times[0], 1e-6) || !nearly(inputAcc.max[0], times[times.length - 1], 1e-6)) fail(`${animation.name}: input min/max does not match the key times`);
        if (inputAcc.min[0] < 0) fail(`${animation.name}: negative key time`);
      }
      if (times.length !== clip.times.length) fail(`${animation.name}: ${path} on ${jointName} has ${times.length} keys, expected ${clip.times.length}`);
      for (let i = 1; i < times.length; i++) if (!(times[i] > times[i - 1])) fail(`${animation.name}: key times are not strictly increasing at index ${i}`);
      if (!nearly(times[0], 0, 1e-7)) fail(`${animation.name}: first key time is ${times[0]}, expected 0`);
      duration = Math.max(duration, times[times.length - 1]);
      if (!nearly(times[times.length - 1], expectedClip.duration, 1e-5)) fail(`${animation.name}: last key time ${times[times.length - 1]} != expected ${expectedClip.duration}`);
      for (let i = 0; i < clip.times.length; i++) {
        if (!nearly(times[i], clip.times[i], 1e-6)) {
          fail(`${animation.name}: key time ${i} (${times[i]}) differs from the authored time ${clip.times[i]}`);
          break;
        }
      }
      if (values.length !== times.length * lanes) fail(`${animation.name}: output count does not match input count × lanes`);
      if (values.some((v) => !Number.isFinite(v))) fail(`${animation.name}: non-finite output value`);

      // Every value must equal the authored clip data.
      const track = clip.tracks[jointName] ?? {};
      const trackKeys = path === 'rotation' ? track.rotation : path === 'translation' ? track.translation : track.scale;
      if (!trackKeys) {
        fail(`${animation.name}: unexpected ${path} channel on ${jointName}`);
        continue;
      }
      for (let k = 0; k < trackKeys.length; k++) {
        let want;
        if (path === 'rotation') want = quatFromEuler(trackKeys[k]);
        else if (path === 'translation') want = [ctx.restLocal[jointIndex][0] + trackKeys[k][0], ctx.restLocal[jointIndex][1] + trackKeys[k][1], ctx.restLocal[jointIndex][2] + trackKeys[k][2]];
        else want = trackKeys[k];
        let mismatch = false;
        for (let lane = 0; lane < lanes; lane++) {
          if (!nearly(values[k * lanes + lane], want[lane], 1e-6)) {
            fail(`${animation.name}: ${path} on ${jointName} key ${k} lane ${lane} is ${values[k * lanes + lane]}, expected ${want[lane]}`);
            mismatch = true;
            break;
          }
        }
        if (mismatch) break;
      }

      if (path === 'rotation') {
        for (let i = 0; i < values.length; i += 4) {
          const length = Math.hypot(values[i], values[i + 1], values[i + 2], values[i + 3]);
          if (!nearly(length, 1, 1e-4)) {
            fail(`${animation.name}: non-unit quaternion at key ${i / 4}`);
            break;
          }
        }
      }
      const first = values.slice(0, lanes);
      const last = values.slice(values.length - lanes);
      if (expectedClip.loop) {
        for (let lane = 0; lane < lanes; lane++) {
          if (!nearly(first[lane], last[lane], 1e-6)) {
            fail(`${animation.name}: loop clip first/last ${path} values differ on lane ${lane}`);
            break;
          }
        }
      } else {
        let rest;
        if (path === 'rotation') rest = [0, 0, 0, 1];
        else if (path === 'translation') rest = ctx.restLocal[jointIndex];
        else rest = [1, 1, 1];
        for (let lane = 0; lane < lanes; lane++) {
          if (!nearly(first[lane], rest[lane], 1e-6) || !nearly(last[lane], rest[lane], 1e-6)) {
            fail(`${animation.name}: must start and end on the rest pose (${path} on ${jointName}, lane ${lane})`);
            break;
          }
        }
      }
    }
    const expectedTargets = new Set();
    for (const [jointName, track] of Object.entries(clip.tracks)) {
      if (track.rotation) expectedTargets.add(`${JOINT_NAMES.indexOf(jointName) + 1}:rotation`);
      if (track.translation) expectedTargets.add(`${JOINT_NAMES.indexOf(jointName) + 1}:translation`);
      if (track.scale) expectedTargets.add(`${JOINT_NAMES.indexOf(jointName) + 1}:scale`);
    }
    for (const target of expectedTargets) if (!seen.has(target)) fail(`${animation.name}: missing channel ${target}`);
    if (expectedClip.loop && seen.has('1:translation')) fail(`${animation.name}: loop clip must not animate root translation`);
    clipReport.push({ name: animation.name, duration: Number(duration.toFixed(3)), loop: expectedClip.loop, channels: channels.length, keys: clip.times.length });
  }

  // Jump root motion must reach +0.44 m (drop-in with the villager/sprout Jump).
  const jump = gltfClips.find((a) => a.name === 'Jump');
  if (jump) {
    let peak = 0;
    for (const channel of jump.channels ?? []) {
      if (channel.target?.path !== 'translation' || channel.target?.node !== JOINT_NAMES.indexOf('Root') + 1) continue;
      const sampler = jump.samplers[channel.sampler];
      const values = readAccessor(gltf, bin, sampler.output);
      for (let i = 1; i < values.length; i += 3) peak = Math.max(peak, values[i]);
    }
    if (!nearly(peak, 0.44, 1e-5)) fail(`Jump root translation peak is ${peak} m, expected 0.44 m`);
  }

  // Forward-kinematics pose audit (keys + 5 sub-key samples per interval).
  const poses = poseStats(clips, rig, { subdiv: 6 });
  const idle = poses.Idle;
  const walk = poses.Walk;
  const run = poses.Run;
  const jumpPose = poses.Jump;
  const use = poses.Use;
  if (idle.lowestSoleY < -0.004 || idle.highestSoleY > 0.006) fail(`Idle soles leave the ground (lowest ${idle.lowestSoleY.toFixed(4)}, highest ${idle.highestSoleY.toFixed(4)})`);
  if (idle.sampledLowestSoleY < -0.012) fail(`Idle sub-key soles dip to ${idle.sampledLowestSoleY.toFixed(4)} m`);
  if (use.lowestSoleY < -0.006 || use.highestSoleY > 0.006) fail(`Use soles leave the ground (lowest ${use.lowestSoleY.toFixed(4)}, highest ${use.highestSoleY.toFixed(4)})`);
  if (use.sampledLowestSoleY < -0.018) fail(`Use sub-key soles dip to ${use.sampledLowestSoleY.toFixed(4)} m`);
  if (walk.lowestSoleY < -0.006) fail(`Walk soles sink ${walk.lowestSoleY.toFixed(4)} m into the ground`);
  if (walk.highestSoleY < 0.015) fail(`Walk has too little bounce (highest key ${walk.highestSoleY.toFixed(4)} m)`);
  if (walk.sampledLowestSoleY < -0.035) fail(`Walk sub-key soles dip to ${walk.sampledLowestSoleY.toFixed(4)} m`);
  if (run.lowestSoleY < -0.006) fail(`Run soles sink ${run.lowestSoleY.toFixed(4)} m into the ground`);
  if (run.highestSoleY < 0.05) fail(`Run has too little flight (highest key ${run.highestSoleY.toFixed(4)} m)`);
  if (run.sampledLowestSoleY < -0.06) fail(`Run sub-key soles dip to ${run.sampledLowestSoleY.toFixed(4)} m`);
  const jumpApexKey = 3;
  const jumpApex = jumpPose.perKey[jumpApexKey];
  if (jumpApex.lowestSoleY < 0.44) fail(`Jump apex boots are only ${jumpApex.lowestSoleY.toFixed(3)} m above the ground`);
  if (Math.abs(jumpPose.perKey[0].lowestSoleY) > 0.004) fail('Jump does not start on the ground');
  if (Math.abs(jumpPose.perKey[jumpPose.perKey.length - 1].lowestSoleY) > 0.004) fail('Jump does not end on the ground');
  if (Math.abs(jumpPose.perKey[6].lowestSoleY) > 0.004) fail('Jump landing key is not on the ground');
  // Use wave: friendly bow + raised right-hand wave clear of the headwear.
  for (const keyIndex of [3, 4]) {
    const hand = use.perKey[keyIndex].handR;
    const horizontal = Math.hypot(hand[0], hand[2]);
    // Chibi arms are short by design; the raised wave only needs to clear the
    // shoulder line (5 cm on the compact body), not the old longer-arm height.
    if (hand[1] < rig.shoulderY + 0.05) fail(`Use wave hand is too low at key ${keyIndex} (y = ${hand[1].toFixed(3)})`);
    if (horizontal < wave.r && hand[1] > wave.brimY - 0.1) fail(`Use wave hand is inside the headwear silhouette at key ${keyIndex} (r = ${horizontal.toFixed(3)}, need ${wave.r}, y = ${hand[1].toFixed(3)})`);
    if (hand[2] < 0.02) fail(`Use wave hand is not in front of the body at key ${keyIndex}`);
  }
  const jumpApexHand = jumpPose.perKey[jumpApexKey].handL;
  if (jumpApexHand[1] < rig.shoulderY + 0.44 + 0.1) fail(`Jump apex hands are not raised (y = ${jumpApexHand[1].toFixed(3)})`);
  // Rest pose is an A-pose: hands clear of the hips/torso.
  const restPose = poses.Idle.perKey[0];
  const restHandX = restPose.handL[0];
  const torsoHalf = 0.18 * rig.torsoWide;
  if (restHandX - 0.06 < torsoHalf + 0.03) fail(`rest-pose hand is too close to the body (x = ${restHandX.toFixed(3)})`);

  const fmt = (v, n = 4) => Number(v.toFixed(n));
  return {
    errors,
    bytes,
    stats: {
      id: spec.id,
      file: spec.file,
      name: spec.name,
      role: spec.role,
      bytes: bytes.length,
      vertices,
      triangles,
      materialCount: materials.length,
      materialNames,
      primitives: primsOut.length,
      joints: skin?.joints?.length ?? 0,
      jointNames: [...JOINT_NAMES],
      rig: { armature: names.rigName, meshNode: names.meshNodeName, mesh: names.meshName, skin: names.skinName },
      clips: clipReport,
      bounds: { min: boundsMin.map((v) => fmt(v)), max: boundsMax.map((v) => fmt(v)), size: size.map((v) => fmt(v)) },
      height: fmt(size[1]),
      centre: { x: fmt(centre[0]), z: fmt(centre[1]) },
      style: expected.style ?? 'hm',
      proportions: expected.proportions ?? null,
      headWeightedFraction: headWeightedFraction === null ? null : fmt(headWeightedFraction, 4),
      headWeightedRange: expected.headWeightedRange ?? null,
      bareHeadFraction: fmt(bareHeadFraction, 4),
      bareHeadRange: expected.bareHeadRange ?? null,
      poses: {
        idleLowestSoleY: fmt(idle.lowestSoleY),
        idleHighestSoleY: fmt(idle.highestSoleY),
        idleSampledLowestSoleY: fmt(idle.sampledLowestSoleY),
        walkLowestSoleY: fmt(walk.lowestSoleY),
        walkHighestSoleY: fmt(walk.highestSoleY),
        walkSampledLowestSoleY: fmt(walk.sampledLowestSoleY),
        runLowestSoleY: fmt(run.lowestSoleY),
        runHighestSoleY: fmt(run.highestSoleY),
        runSampledLowestSoleY: fmt(run.sampledLowestSoleY),
        useLowestSoleY: fmt(use.lowestSoleY),
        useHighestSoleY: fmt(use.highestSoleY),
        useSampledLowestSoleY: fmt(use.sampledLowestSoleY),
        jumpApexLowestSoleY: fmt(jumpApex.lowestSoleY),
        jumpApexRootLift: 0.44,
        jumpSampleCount: clips.reduce((n, clip) => n + clip.times.length + (clip.times.length - 1) * 5, 0),
        useWaveHandR: use.perKey[3].handR.map((v) => fmt(v, 3)),
        useWaveHandRKey4: use.perKey[4].handR.map((v) => fmt(v, 3)),
        useWaveHandRadius: fmt(Math.hypot(use.perKey[3].handR[0], use.perKey[3].handR[2]), 3),
        jumpApexHandL: jumpApexHand.map((v) => fmt(v, 3)),
        restHandX: fmt(restHandX, 3),
        torsoHalfWidth: fmt(torsoHalf, 3),
        waveClear: wave.r,
        waveBrimY: wave.brimY,
      },
      limits: { bytes: limits.bytes, triangles: limits.triangles, height: limits.height, width: limits.width, depth: limits.depth },
    },
  };
}

// ------------------------------------------------------------------- CLI -----
export function printReport(report) {
  const s = report.stats;
  if (!s || !s.bounds) {
    for (const error of report.errors) console.log('  ERROR: ' + error);
    console.log(report.errors.length ? '  validation: FAILED' : '  validation: no stats');
    return;
  }
  const b = s.bounds;
  console.log(`  ${s.name}, the ${s.role.toLowerCase()} — ${s.meshShown ?? ''}${s.vertices} vertices · ${s.triangles} triangles · ${s.materialCount} materials · ${s.primitives} primitives · ${s.joints}-joint skin · ${(s.bytes / 1024).toFixed(1)} KB`);
  console.log(`  size ${b.size[0].toFixed(3)} × ${b.size[1].toFixed(3)} × ${b.size[2].toFixed(3)} m (W × H × D), minY ${b.min[1].toFixed(3)}, centre x/z ${s.centre.x.toFixed(3)}/${s.centre.z.toFixed(3)}`);
  console.log(`  joints: ${s.jointNames.join(', ')}`);
  for (const clip of s.clips) console.log(`  ${clip.name.padEnd(5)} ${clip.duration.toFixed(3)} s  ${clip.loop ? 'loop    ' : 'one-shot'}  ${clip.channels} channels, ${clip.keys} keys`);
  const p = s.poses;
  console.log(`  soles @keys: Idle ${p.idleLowestSoleY.toFixed(3)}..${p.idleHighestSoleY.toFixed(3)}, Walk ${p.walkLowestSoleY.toFixed(3)}..${p.walkHighestSoleY.toFixed(3)}, Run ${p.runLowestSoleY.toFixed(3)}..${p.runHighestSoleY.toFixed(3)}, Use ${p.useLowestSoleY.toFixed(3)}..${p.useHighestSoleY.toFixed(3)}, Jump apex ${p.jumpApexLowestSoleY.toFixed(3)} (root +${p.jumpApexRootLift.toFixed(2)})`);
  console.log(`  sub-key sole minima: Idle ${p.idleSampledLowestSoleY.toFixed(3)}, Walk ${p.walkSampledLowestSoleY.toFixed(3)}, Run ${p.runSampledLowestSoleY.toFixed(3)}, Use ${p.useSampledLowestSoleY.toFixed(3)} (${p.jumpSampleCount} FK samples total)`);
  console.log(`  Use wave hand R (${p.useWaveHandR.join(', ')}) r=${p.useWaveHandRadius} · Jump apex hand L (${p.jumpApexHandL.join(', ')}) · rest hand x ${p.restHandX}`);
  for (const error of report.errors) console.log('  ERROR: ' + error);
  console.log(report.errors.length === 0 ? '  validation: 0 errors' : `  validation: FAILED (${report.errors.length} error${report.errors.length === 1 ? '' : 's'})`);
}

function main() {
  const args = process.argv.slice(2);
  const argValue = (name) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? args[i + 1] : null;
  };
  const which = argValue('--character') ?? 'all';
  const outArg = argValue('--out');
  const checkOnly = args.includes('--check');
  const ids = which === 'all' ? CHARACTER_ORDER : [which];
  for (const id of ids) if (!CHARACTERS[id]) {
    console.error(`unknown --character "${which}"; expected all or one of: ${CHARACTER_ORDER.join(', ')}`);
    process.exit(2);
  }
  if (outArg && ids.length !== 1) {
    console.error('--out requires a single --character');
    process.exit(2);
  }
  let failed = false;
  for (const id of ids) {
    const spec = CHARACTERS[id];
    const out = outArg ? resolve(outArg) : resolve(REPO, 'gameweb/public/world-assets/hm/characters', spec.file);
    let report;
    let glb;
    if (checkOnly) {
      // Reproducibility check: rebuild in memory and compare with the file.
      const built = buildCharacter(id);
      glb = built.glb;
      report = built.report;
      let onDisk;
      try {
        onDisk = readFileSync(out);
      } catch (error) {
        console.error(`${spec.file}: cannot read ${out}: ${error.message}`);
        process.exit(1);
      }
      if (!onDisk.equals(glb)) {
        report.errors.push('on-disk GLB differs from a fresh in-memory build (not repeatable)');
      }
    } else {
      const built = buildCharacter(id);
      glb = built.glb;
      report = built.report;
      if (report.errors.length === 0) {
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, glb);
      }
    }
    const relative = out.startsWith(REPO + '/') ? out.slice(REPO.length + 1) : out;
    console.log('');
    console.log(`${spec.file} — ${relative}${checkOnly ? '  [check]' : ''}`);
    printReport(report);
    if (report.errors.length) failed = true;
  }
  if (failed) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
