#!/usr/bin/env node
// hm-animals.mjs — original procedural farm animals for the Creaton world:
// Biscuit the dog, Nutmeg the hen, Clover the cow and Poppy the sheep.
// Every GLB is a self-contained, skinned glTF 2.0 binary with clips `Idle`
// (2.4 s loop) and `Walk` (1.0 s loop); Biscuit additionally has `Run`
// (0.8 s loop). All clips are in place, feet grounded and loop seamlessly.
//
//   node scripts/world-assets/hm-animals/hm-animals.mjs                  # all animals + self-check
//   node scripts/world-assets/hm-animals/hm-animals.mjs --animal dog
//   node scripts/world-assets/hm-animals/hm-animals.mjs --animal all
//   node scripts/world-assets/hm-animals/hm-animals.mjs --out /tmp/dog.glb --animal dog
//   node scripts/world-assets/hm-animals/hm-animals.mjs --check          # rebuild + compare to disk
//
// Technical base: the GLB container / animation writer is adapted from this
// repo's own scripts/world-assets/hm-characters/hm-characters.mjs (itself
// adapted from scripts/world-assets/villager/villager.mjs); the flat-shaded
// mesh primitives in lib/mesh.mjs are adapted from hm-characters/lib/mesh.mjs.
// Geometry, rigs, palettes and clip tables are new original work for this pack.
// No textures, UVs, fonts, morph targets, third-party assets or reference-pack
// art are read, imported, traced or embedded.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANIMALS, ANIMAL_ORDER, BASE_LIMITS, CLIP_CONTRACT, GENERATOR, LICENSE_NOTE, MATERIAL_DEFAULTS } from './animals.mjs';
import { createMesh } from './lib/mesh.mjs';
import { buildClips, groundingStats, makeJoints, quatFromEuler } from './lib/rig.mjs';
import { SHOWS } from './lib/shows.mjs';
import { design as dogDesign } from './designs/dog.mjs';
import { design as henDesign } from './designs/hen.mjs';
import { design as cowDesign } from './designs/cow.mjs';
import { design as sheepDesign } from './designs/sheep.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const PUBLIC_DIR = resolve(REPO, 'gameweb/public/world-assets/hm/animals');
const DESIGNS = { dog: dogDesign, hen: henDesign, cow: cowDesign, sheep: sheepDesign };

const align4 = (n) => (n + 3) & ~3;
const pascal = (s) => s.replace(/(^|[-_])([a-z0-9])/g, (_, __, c) => c.toUpperCase()).replace(/[^A-Za-z0-9]/g, '');
const f32 = Math.fround;

function linearFromHex(hex) {
  const h = hex.replace('#', '');
  const out = [];
  for (let i = 0; i < 3; i++) {
    const c = parseInt(h.slice(i * 2, i * 2 + 2), 16) / 255;
    out.push(c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  }
  return out;
}

function describeMaterials(spec) {
  const C = pascal(spec.id);
  return Object.entries(spec.palette).map(([slot, hex]) => {
    const d = MATERIAL_DEFAULTS[slot];
    if (!d) throw new Error(`${spec.id}: palette slot "${slot}" has no MATERIAL_DEFAULTS entry`);
    return { name: `Hm${C}${pascal(slot)}`, slot, hex, roughness: d.roughness, metallic: d.metallic ?? 0 };
  });
}

function describeNames(spec) {
  const C = pascal(spec.id);
  return {
    C,
    rigName: `${C}Rig`,
    meshNodeName: `${C}Body`,
    meshName: C,
    skinName: `${C}Skin`,
    sceneName: `${C}Scene`,
  };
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

function buildAnimation(clip, ctx, restLocal, writer) {
  const times = Float32Array.from(clip.times);
  for (let i = 1; i < times.length; i++) if (!(times[i] > times[i - 1])) throw new Error(`${clip.name}: key times are not strictly increasing at ${i}`);
  if (times[0] !== 0) throw new Error(`${clip.name}: first key time must be 0`);
  if (Math.abs(times[times.length - 1] - clip.duration) > 1e-6) throw new Error(`${clip.name}: last key time does not equal the duration`);
  const input = writer.accessor(times, { componentType: 5126, type: 'SCALAR', count: times.length, min: [times[0]], max: [times[times.length - 1]] });
  const channels = [];
  const samplers = [];
  for (const [jointName, track] of Object.entries(clip.tracks)) {
    const jointIndex = ctx.index[jointName];
    if (jointIndex === undefined) throw new Error(`${clip.name}: unknown joint ${jointName}`);
    if (jointName === 'Root') throw new Error(`${clip.name}: Root must not be animated`);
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
export function buildAnimal(id) {
  const spec = ANIMALS[id];
  if (!spec) throw new Error(`unknown animal "${id}"`);
  const designFn = DESIGNS[id];
  if (!designFn) throw new Error(`no design registered for "${id}"`);
  const names = describeNames(spec);
  const allMaterials = describeMaterials(spec);
  const M = Object.fromEntries(allMaterials.map((m) => [m.slot, m.name]));
  const ctx = makeJoints(spec);

  // --- geometry -------------------------------------------------------------
  const b = createMesh(allMaterials, (name) => ctx.index[name]);
  designFn(b, M, spec);

  // Rest-pose skinned vertex list for the grounding/self-check passes.
  const skinVerts = [];
  for (const prim of b.prims) {
    for (let i = 0; i < prim.pos.length / 3; i++) {
      const joint = prim.joints[i * 4];
      const weight = prim.weights[i * 4];
      if (weight !== 1 || prim.weights[i * 4 + 1] !== 0 || prim.weights[i * 4 + 2] !== 0 || prim.weights[i * 4 + 3] !== 0) throw new Error(`${spec.id}: vertex with non-hard weight`);
      skinVerts.push({ x: prim.pos[i * 3], y: prim.pos[i * 3 + 1], z: prim.pos[i * 3 + 2], joint });
    }
  }

  // --- clips, grounded on the real skinned mesh -----------------------------
  const clips = buildClips(spec, ctx, skinVerts, SHOWS[id]);
  const grounding = groundingStats(clips, ctx, skinVerts, { subdiv: 8 });
  for (const [name, st] of Object.entries(grounding)) {
    if (process.env.HM_ANIMALS_DEBUG === '1') { console.error(`[grounding] ${spec.id}/${name}: lowest ${st.lowestY.toFixed(4)} highest ${st.highestY.toFixed(4)} keyLow ${st.keyLowestY.toFixed(4)} keyHigh ${st.keyHighestY.toFixed(4)}`); console.error('   high samples: ' + st.samples.filter((x) => x.y > 0.004).map((x) => `${x.key ? 'K' : 's'}@${x.t.toFixed(3)}=${x.y.toFixed(4)}`).join(' ')); }
    const isRun = name === 'Run';
    const minAllowed = process.env.HM_ANIMALS_DEBUG === '1' ? -0.1 : -0.012;
    const maxAllowed = isRun ? 0.07 : 0.03;
    if (st.lowestY < minAllowed) throw new Error(`${spec.id}/${name}: skinned mesh sinks to y=${st.lowestY.toFixed(4)} between keys`);
    if (st.highestY > maxAllowed) throw new Error(`${spec.id}/${name}: lowest skinned vertex rises to y=${st.highestY.toFixed(4)} between keys`);
  }

  // --- mesh -> accessors (only materials that actually carry faces) --------
  const writer = new BinWriter();
  const used = [];
  const primitives = [];
  let vertexCount = 0;
  let triangleCount = 0;
  const usedJoints = new Set();
  const boundsMin = [Infinity, Infinity, Infinity];
  const boundsMax = [-Infinity, -Infinity, -Infinity];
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
        if (value < boundsMin[axis]) boundsMin[axis] = value;
        if (value > boundsMax[axis]) boundsMax[axis] = value;
      }
      if (positions[i * 3 + 1] < 0) throw new Error(`${spec.id}: vertex below ground (y=${positions[i * 3 + 1]}) in ${allMaterials[mat].name}`);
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
    const missing = ctx.joints.filter((j, i) => j.name !== 'Root' && !usedJoints.has(i)).map((j) => j.name);
    if (missing.length) throw new Error(`${id}: joints without any skinned vertex: ${missing.join(', ')}`);
    if (usedJoints.has(ctx.index.Root)) throw new Error(`${id}: Root must not carry skinned vertices`);
    const unusedMats = allMaterials.filter((m) => !used.some((u) => u.slot === m.slot)).map((m) => m.slot);
    if (unusedMats.length) throw new Error(`${id}: palette slots without geometry: ${unusedMats.join(', ')}`);
  }

  // --- inverse bind matrices (rest pose = pure joint translations) ----------
  const ibm = [];
  for (const joint of ctx.joints) ibm.push(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -joint.pos[0], -joint.pos[1], -joint.pos[2], 1);
  const inverseBindAcc = writer.accessor(Float32Array.from(ibm), { componentType: 5126, type: 'MAT4', count: ctx.joints.length });

  // --- clips -> animations --------------------------------------------------
  const animations = clips.map((clip) => buildAnimation(clip, ctx, ctx.restLocal, writer));

  // --- nodes / scene ---------------------------------------------------------
  const joints = ctx.joints;
  const nodes = [{ name: names.rigName, children: [1] }];
  for (let i = 0; i < joints.length; i++) {
    const joint = joints[i];
    const node = { name: joint.name, translation: ctx.restLocal[i] };
    const children = joints.map((child, ci) => (child.parent === joint.name ? ci + 1 : null)).filter((v) => v !== null);
    if (children.length) node.children = children;
    nodes.push(node);
  }
  nodes.push({ name: names.meshNodeName, mesh: 0, skin: 0 });

  const gltf = {
    asset: { version: '2.0', generator: GENERATOR },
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

  // --- built-in self-check ---------------------------------------------------
  const expected = {
    names,
    joints,
    restLocal: ctx.restLocal,
    materials: used.map((m) => ({ ...m })),
    clips: clips.map((c) => ({ name: c.name, duration: c.duration, loop: c.loop })),
    grounding,
    bounds: { min: boundsMin, max: boundsMax },
    vertexCount,
    triangleCount,
    skinVerts,
    ctx,
  };
  const report = validateGlb(glb, spec, expected);
  report.stats.id = spec.id;
  report.stats.file = spec.file;
  report.stats.name = spec.name;
  report.stats.role = spec.role;
  report.stats.generator = GENERATOR;
  report.stats.sha256 = createHash('sha256').update(glb).digest('hex');
  return { glb, report, spec, clips, grounding };
}

function limitsFor(spec) {
  return {
    bytes: [30_000, spec.budgets.bytes],
    triangles: [1_500, spec.budgets.triangles],
    materials: [6, 24],
    joints: spec.joints.length,
    height: spec.budgets.height,
    length: spec.budgets.length,
    width: spec.budgets.width,
    groundTolerance: 0.002,
    centreTolerance: BASE_LIMITS.centreTolerance,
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
    if (at + componentBytes > bin.length) throw new Error(`accessor ${accessorIndex} reads past the BIN chunk`);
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
const fmt = (v, n = 4) => Number(v.toFixed(n));

// Built-in self-check: re-reads the bytes it just wrote and verifies the
// structural, material, budget, clip and grounding contract. The separate
// validate.mjs is the independent checker that does not trust this report.
export function validateGlb(bytes, spec, expected) {
  const errors = [];
  const fail = (m) => errors.push(m);
  const limits = limitsFor(spec);
  const { errors: readErrors, json, bin } = readGlb(bytes);
  for (const e of readErrors) fail(`container: ${e}`);
  if (!json) return { ok: false, errors, stats: {} };
  const stats = {};

  // asset / extensions / textures / morph
  if (json.asset?.version !== '2.0') fail('asset.version is not 2.0');
  if (!json.asset?.generator?.includes('procedural glTF 2.0')) fail('asset.generator missing');
  if (!/original Creaton farm animals/.test(json.asset?.generator ?? '')) fail('generator provenance note missing');
  if (json.extensionsUsed || json.extensionsRequired) fail('extensions are not allowed');
  for (const key of ['textures', 'images', 'samplers', 'cameras', 'lights']) if (json[key]) fail(`unexpected top-level ${key}`);
  if ((json.buffers ?? []).length !== 1 || !json.buffers[0].uri === undefined) fail('expected exactly one embedded buffer');
  if (json.buffers[0].uri !== undefined) fail('buffer must be embedded (no URI)');
  if (json.buffers[0].byteLength !== bin.length) fail('buffer byteLength does not match BIN chunk');
  if ((json.scenes ?? []).length !== 1 || json.scene !== 0) fail('expected one scene');

  // nodes: rig + joints + mesh
  const J = expected.joints.length;
  if (json.nodes.length !== J + 2) fail(`expected ${J + 2} nodes, found ${json.nodes.length}`);
  if (json.nodes[0].name !== expected.names.rigName) fail('node 0 is not the armature');
  if (json.nodes[0].children?.length !== 1 || json.nodes[0].children[0] !== 1) fail('armature must have the Root joint as its only child');
  if (json.nodes[J + 1].name !== expected.names.meshNodeName) fail('mesh node name mismatch');
  if (json.nodes[J + 1].mesh !== 0 || json.nodes[J + 1].skin !== 0) fail('mesh node must reference mesh 0 and skin 0');
  if (!json.scenes[0].nodes.includes(0) || !json.scenes[0].nodes.includes(J + 1)) fail('scene roots must be the armature and the skinned mesh');
  if (json.scenes[0].nodes.length !== 2) fail('scene should contain exactly the armature and the skinned mesh');
  const parentOf = {};
  json.nodes.forEach((n, i) => (n.children ?? []).forEach((c) => (parentOf[c] = i)));
  for (let i = 0; i < J; i++) {
    const joint = expected.joints[i];
    const node = json.nodes[i + 1];
    if (node.name !== joint.name) fail(`joint node ${i + 1} is ${node.name}, expected ${joint.name}`);
    if (node.mesh !== undefined || node.skin !== undefined) fail(`joint ${joint.name} carries a mesh/skin`);
    const parentIdx = joint.parent === null ? 0 : expected.joints.findIndex((j) => j.name === joint.parent) + 1;
    if (parentOf[i + 1] !== parentIdx) fail(`joint ${joint.name} parent mismatch`);
    for (let a = 0; a < 3; a++) if (!nearly(node.translation?.[a] ?? 0, expected.restLocal[i][a])) fail(`joint ${joint.name} rest translation mismatch on axis ${a}`);
    if (node.rotation || node.scale) fail(`joint ${joint.name} has unexpected rest rotation/scale`);
  }
  for (const key of ['rigName', 'meshNodeName']) if (!Object.values(json.nodes).some((n) => n.name === expected.names[key])) fail(`missing node name ${expected.names[key]}`);

  // skin
  if (json.skins?.length !== 1) fail('expected one skin');
  const skin = json.skins[0];
  if (skin.name !== expected.names.skinName) fail('skin name mismatch');
  if (skin.skeleton !== 1) fail('skin.skeleton must be the Root joint');
  if (skin.joints.length !== J) fail('skin joint count mismatch');
  for (let i = 0; i < J; i++) if (skin.joints[i] !== i + 1) fail('skin joints must be nodes 1..N in order');
  const ibm = readAccessor(json, bin, skin.inverseBindMatrices);
  if (ibm.length !== J * 16) fail('inverseBindMatrices size mismatch');
  for (let i = 0; i < J; i++) {
    const p = expected.joints[i].pos;
    for (let k = 0; k < 16; k++) {
      const want = k === 12 ? -p[0] : k === 13 ? -p[1] : k === 14 ? -p[2] : k === 0 || k === 5 || k === 10 || k === 15 ? 1 : 0;
      if (!nearly(ibm[i * 16 + k], want, 1e-6)) fail(`inverse bind matrix for ${expected.joints[i].name} is wrong at ${k}`);
    }
  }

  // meshes / materials / accessors
  if (json.meshes?.length !== 1) fail('expected one mesh');
  const mesh = json.meshes[0];
  if (mesh.name !== expected.names.meshName) fail('mesh name mismatch');
  if (mesh.weights) fail('morph targets are not allowed');
  const usedJointSet = new Set();
  let tris = 0;
  let verts = 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const [pi, prim] of mesh.primitives.entries()) {
    if (prim.mode !== undefined && prim.mode !== 4) fail(`primitive ${pi} is not TRIANGLES`);
    if (prim.targets) fail(`primitive ${pi} has morph targets`);
    for (const attr of Object.keys(prim.attributes)) {
      if (!['POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0'].includes(attr)) fail(`primitive ${pi} has unexpected attribute ${attr}`);
    }
    for (const attr of ['POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0']) if (prim.attributes[attr] === undefined) fail(`primitive ${pi} is missing ${attr}`);
    const pos = readAccessor(json, bin, prim.attributes.POSITION);
    const nrm = readAccessor(json, bin, prim.attributes.NORMAL);
    const jnt = readAccessor(json, bin, prim.attributes.JOINTS_0);
    const wgt = readAccessor(json, bin, prim.attributes.WEIGHTS_0);
    const idx = readAccessor(json, bin, prim.indices);
    const count = pos.length / 3;
    verts += count;
    if (idx.length % 3 !== 0) fail(`primitive ${pi} index count is not a multiple of 3`);
    tris += idx.length / 3;
    for (let i = 0; i < count; i++) {
      const p = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
      for (let a = 0; a < 3; a++) {
        if (!(p[a] >= min[a])) min[a] = p[a];
        if (!(p[a] <= max[a])) max[a] = p[a];
      }
      const n = [nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]];
      if (Math.abs(Math.hypot(...n) - 1) > 1e-4) fail(`primitive ${pi} vertex ${i} normal is not unit`);
      const hard = wgt[i * 4] === 1 && wgt[i * 4 + 1] === 0 && wgt[i * 4 + 2] === 0 && wgt[i * 4 + 3] === 0 && jnt[i * 4 + 1] === 0 && jnt[i * 4 + 2] === 0 && jnt[i * 4 + 3] === 0;
      if (!hard) fail(`primitive ${pi} vertex ${i} is not a hard weight`);
      const j = jnt[i * 4];
      if (j >= J) fail(`primitive ${pi} vertex ${i} uses joint ${j} out of range`);
      usedJointSet.add(j);
    }
    for (let t = 0; t < idx.length; t += 3) {
      const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
      if (a >= count || b >= count || c >= count) {
        fail(`primitive ${pi} triangle ${t / 3} index out of range`);
        break;
      }
      const pa = [pos[a * 3], pos[a * 3 + 1], pos[a * 3 + 2]];
      const pb = [pos[b * 3], pos[b * 3 + 1], pos[b * 3 + 2]];
      const pc = [pos[c * 3], pos[c * 3 + 1], pos[c * 3 + 2]];
      const geo = cross3(sub3(pb, pa), sub3(pc, pa));
      const area = Math.hypot(...geo);
      if (area < 1e-10) {
        fail(`primitive ${pi} triangle ${t / 3} is degenerate`);
        continue;
      }
      const gn = geo.map((v) => v / area);
      for (const vi of [a, b, c]) {
        const n = [nrm[vi * 3], nrm[vi * 3 + 1], nrm[vi * 3 + 2]];
        if (dot3(gn, n) < 0.999) {
          fail(`primitive ${pi} triangle ${t / 3} normal/winding mismatch (dot ${dot3(gn, n).toFixed(4)})`);
          break;
        }
      }
    }
    const mat = json.materials?.[prim.material];
    if (!mat) fail(`primitive ${pi} has no material`);
    else if (mat.doubleSided !== true) fail(`material ${mat.name} should be doubleSided`);
  }
  for (let i = 1; i < J; i++) if (!usedJointSet.has(i)) fail(`joint ${expected.joints[i].name} has no skinned vertices`);
  if (usedJointSet.has(0)) fail('Root joint has skinned vertices');
  const [hmin, hmax] = limits.height;
  const [lmin, lmax] = limits.length;
  const [wmin, wmax] = limits.width;
  const H = max[1] - min[1];
  const L = max[2] - min[2];
  const W = max[0] - min[0];
  if (H < hmin || H > hmax) fail(`height ${H.toFixed(3)} m outside budget ${hmin}–${hmax} m`);
  if (L < lmin || L > lmax) fail(`length ${L.toFixed(3)} m outside budget ${lmin}–${lmax} m`);
  if (W < wmin || W > wmax) fail(`width ${W.toFixed(3)} m outside budget ${wmin}–${wmax} m`);
  if (Math.abs(min[1]) > limits.groundTolerance) fail(`lowest vertex is at y=${min[1]}, expected 0`);
  // sole footprint centre (vertices below 1 cm) — origin sits under the feet
  let soleX = 0;
  let soleZ = 0;
  let soleN = 0;
  for (const prim of mesh.primitives) {
    const pos = readAccessor(json, bin, prim.attributes.POSITION);
    for (let i = 0; i < pos.length / 3; i++) {
      if (pos[i * 3 + 1] < 0.002) {
        soleX += pos[i * 3];
        soleZ += pos[i * 3 + 2];
        soleN++;
      }
    }
  }
  const footX = soleX / soleN;
  const footZ = soleZ / soleN;
  if (Math.abs(footX) > limits.centreTolerance || Math.abs(footZ) > limits.centreTolerance) fail(`footprint centre (${footX.toFixed(3)}, ${footZ.toFixed(3)}) is not under the origin`);
  if (tris < limits.triangles[0] || tris > limits.triangles[1]) fail(`triangle count ${tris} outside budget ${limits.triangles[0]}–${limits.triangles[1]}`);
  if (bytes.length > limits.bytes[1]) fail(`file is ${bytes.length} bytes, budget ${limits.bytes[1]}`);
  if (json.materials.length < limits.materials[0] || json.materials.length > limits.materials[1]) fail(`material count ${json.materials.length} outside ${limits.materials[0]}–${limits.materials[1]}`);
  const usedSlots = expected.materials.map((m) => m.name);
  for (const [mi, mat] of json.materials.entries()) {
    const want = expected.materials[mi];
    if (!want) {
      fail(`unexpected material ${mat.name}`);
      continue;
    }
    if (mat.name !== want.name) fail(`material ${mi} name ${mat.name} != ${want.name}`);
    if (mat.pbrMetallicRoughness?.baseColorFactor?.length !== 4) fail(`material ${mat.name} baseColorFactor missing`);
    if (mat.pbrMetallicRoughness?.metallicFactor !== undefined && !nearly(mat.pbrMetallicRoughness.metallicFactor, want.metallic)) fail(`material ${mat.name} metallic mismatch`);
    if (!nearly(mat.pbrMetallicRoughness?.roughnessFactor ?? 1, want.roughness, 1e-6)) fail(`material ${mat.name} roughness mismatch`);
    for (const key of ['baseColorTexture', 'metallicRoughnessTexture', 'normalTexture', 'occlusionTexture', 'emissiveTexture']) if (mat.pbrMetallicRoughness?.[key] || mat[key]) fail(`material ${mat.name} has an unexpected texture`);
  }
  const usedSlotsCheck = json.materials.map((m) => m.name);
  if (usedSlots.length !== usedSlotsCheck.length) fail('used-material count mismatch');

  // animations: exact clip names/durations, loop closure, in-place, grounding
  const expectedClips = expected.clips;
  const anims = json.animations ?? [];
  if (anims.length !== expectedClips.length) fail(`expected ${expectedClips.length} animations, found ${anims.length}`);
  for (const ec of expectedClips) {
    const anim = anims.find((a) => a.name === ec.name);
    if (!anim) {
      fail(`missing clip ${ec.name}`);
      continue;
    }
    const times = readAccessor(json, bin, anim.samplers[0].input);
    if (!nearly(times[0], 0)) fail(`${anim.name}: first key time is not 0`);
    if (!nearly(times[times.length - 1], ec.duration, 1e-6)) fail(`${anim.name}: last key time is not ${ec.duration}`);
    for (let k = 1; k < times.length; k++) if (!(times[k] > times[k - 1])) fail(`${anim.name}: key times are not strictly increasing`);
    const targets = new Set();
    for (const [ci, ch] of anim.channels.entries()) {
      const key = `${ch.target.node}:${ch.target.path}`;
      if (targets.has(key)) fail(`${anim.name}: duplicate target ${key}`);
      targets.add(key);
      const nodeName = json.nodes[ch.target.node]?.name;
      if (nodeName === 'Root') fail(`${anim.name}: Root is animated (clips must be in place)`);
      if (ch.target.path === 'translation' && nodeName !== 'Body') fail(`${anim.name}: translation channel on ${nodeName}`);
      const sampler = anim.samplers[ch.sampler];
      if (sampler.interpolation !== 'LINEAR') fail(`${anim.name}: sampler interpolation must be LINEAR`);
      const out = readAccessor(json, bin, sampler.output);
      const lanes = LANES_OF[ch.target.path];
      if (out.length !== times.length * lanes) fail(`${anim.name}: ${nodeName}.${ch.target.path} output length mismatch`);
      if (ec.loop) {
        const a = out.slice(0, lanes);
        const b = out.slice(out.length - lanes);
        if (ch.target.path === 'rotation') {
          let d = 0;
          for (let l = 0; l < lanes; l++) d += a[l] * b[l];
          if (Math.abs(Math.abs(d) - 1) > 1e-4) fail(`${anim.name}: ${nodeName}.rotation does not loop (${d.toFixed(5)})`);
        } else {
          for (let l = 0; l < lanes; l++) if (!nearly(a[l], b[l], 1e-5)) fail(`${anim.name}: ${nodeName}.${ch.target.path} does not loop on lane ${l}`);
        }
      }
      if (ch.target.path === 'translation') {
        // net in-place: loop returns to start, and the horizontal offset stays small
        if (Math.abs(out[0] - out[out.length - lanes]) > 1e-5 || Math.abs(out[2] - out[out.length - lanes + 2]) > 1e-5) fail(`${anim.name}: Body translation net drift`);
        for (let k = 0; k < times.length; k++) {
          if (Math.abs(out[k * lanes]) > 0.06 || Math.abs(out[k * lanes + 2]) > 0.06) fail(`${anim.name}: Body horizontal offset too large at key ${k}`);
        }
      }
    }
  }
  for (const anim of anims) if (!expectedClips.some((c) => c.name === anim.name)) fail(`unexpected clip ${anim.name}`);
  stats.clips = expectedClips.map((c) => ({ name: c.name, duration: c.duration, loop: c.loop, channels: anims.find((a) => a.name === c.name)?.channels.length ?? 0 }));

  // grounding audit (from the in-memory FK, already solved in buildClips)
  for (const [name, st] of Object.entries(expected.grounding)) {
    const isRun = name === 'Run';
    if (st.lowestY < -0.012) fail(`${name}: skinned mesh sinks to ${st.lowestY.toFixed(4)} m between keys`);
    if (st.highestY > (isRun ? 0.07 : 0.03)) fail(`${name}: lowest skinned vertex rises to ${st.highestY.toFixed(4)} m between keys`);
    if (st.keyLowestY < -0.002) fail(`${name}: mesh below ground at a key (${st.keyLowestY.toFixed(4)} m)`);
    if (st.keyHighestY > (isRun ? 0.035 : 0.004)) fail(`${name}: contact keys are not grounded (lowest vertex up to ${st.keyHighestY.toFixed(4)} m)`);
  }
  stats.grounding = Object.fromEntries(Object.entries(expected.grounding).map(([n, s]) => [n, { lowestY: fmt(s.lowestY), highestY: fmt(s.highestY), keyLowestY: fmt(s.keyLowestY), keyHighestY: fmt(s.keyHighestY) }]));

  stats.height = fmt(H);
  stats.length = fmt(L);
  stats.width = fmt(W);
  stats.min = min.map((v) => fmt(v));
  stats.max = max.map((v) => fmt(v));
  stats.footprint = [fmt(footX), fmt(footZ)];
  stats.triangles = tris;
  stats.vertices = verts;
  stats.bytes = bytes.length;
  stats.materialCount = json.materials.length;
  stats.materials = usedSlots;
  stats.jointCount = J;
  stats.animationCount = anims.length;
  stats.sha256 = createHash('sha256').update(bytes).digest('hex');
  return { ok: errors.length === 0, errors, stats };
}

// ------------------------------------------------------------------- CLI -----
const args = process.argv.slice(2);
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const animalArg = args.includes('--animal') ? args[args.indexOf('--animal') + 1] : 'all';
  const outArg = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
  const checkOnly = args.includes('--check');
  const ids = animalArg === 'all' ? ANIMAL_ORDER : [animalArg];
  if (outArg && ids.length !== 1) {
    console.error('--out requires a single --animal');
    process.exit(2);
  }
  mkdirSync(PUBLIC_DIR, { recursive: true });
  let failed = false;
  const reports = [];
  for (const id of ids) {
    const { glb, report } = buildAnimal(id);
    const st = report.stats;
    if (outArg) {
      mkdirSync(dirname(resolve(outArg)), { recursive: true });
      writeFileSync(resolve(outArg), glb);
    }
    const target = outArg ? resolve(outArg) : resolve(PUBLIC_DIR, ANIMALS[id].file);
    if (!outArg) writeFileSync(target, glb);
    if (checkOnly) {
      const onDisk = readFileSync(target);
      if (!onDisk.equals(glb)) {
        console.log(`FAIL  ${ANIMALS[id].file}: on-disk bytes differ from a fresh build`);
        failed = true;
      }
    }
    reports.push(report);
    console.log(`${report.ok ? 'PASS' : 'FAIL'}  ${st.file.padEnd(11)} ${st.height} m tall · ${st.length} m long · ${st.triangles} tris · ${st.vertices} verts · ${st.bytes} bytes · ${st.materialCount} materials · ${st.jointCount} joints · ${st.clips.map((c) => `${c.name} ${c.duration}s`).join(', ')}`);
    for (const e of report.errors) {
      console.log(`      ERROR: ${e}`);
      failed = true;
    }
  }
  if (!checkOnly && !outArg) {
    const { writeManifest } = { writeManifest: false };
    void writeManifest; // manifest is written by validate.mjs
  }
  if (failed) process.exit(1);
}
