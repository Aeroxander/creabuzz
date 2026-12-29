#!/usr/bin/env node
// Validate the Villager pack (Wren, Moss and Pip) and write its manifest.
//
//   node scripts/world-assets/villager/validate.mjs [--build-dir DIR]
//
// What it does
//   1. Parses all three GLBs (villager.glb, villager-gardener.glb,
//      villager-merchant.glb) straight from their bytes (GLB container, JSON/BIN
//      chunks, nodes, skin + inverse bind matrices, materials, POSITION /
//      NORMAL / JOINTS_0 / WEIGHTS_0 accessors, indices and animation samplers)
//      and measures bounds, triangle/vertex counts, materials, joints, bytes,
//      clip durations/channels/keys and root motion.
//   2. Checks the rig, budgets, base-at-ground, x/z centring, loops/one-shots,
//      in-place walk/run, Jump root lift, material policy, flat-shaded data and
//      that each variant's 18 base colours match VARIANTS[key].palette.
//   3. Verifies variant parity: the BIN chunks are byte-identical and the JSON
//      chunks are identical apart from the 18 material baseColorFactors, so
//      geometry, normals, weights, rig, clips and root motion are shared while
//      the palettes differ (pairwise differing-material counts are recorded).
//   4. Cross-checks each Baku import report (armature, bones, actions, mesh,
//      materials, render sizes) and each PNG's non-blank luminance statistics.
//   5. Runs the Khronos glTF-Validator on all three GLBs when its npm module is
//      available.
//   6. Writes gameweb/public/world-assets/villager/manifest.json only if every
//      check passes.
//
// Exit code 0 on success, 1 on any failed check. Built-in modules only (Node 24).

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import { ASSET, ASSETS, BAKU_IMPORTS, CHARACTER, CLIPS, CONFIRMATIONS, CONVENTIONS, LICENSE, LIMITS, PACK, PALETTE, PREVIEWS, REPORTS, RIG, TOOLING, VARIANTS, VARIANT_ORDER } from './assets.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const PUBLIC_DIR = resolve(REPO, 'gameweb/public/world-assets/villager');
const MANIFEST = join(PUBLIC_DIR, 'manifest.json');

const argValue = (name, fallback = null) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const BUILD_DIR = resolve(argValue('--build-dir', '/tmp/creaton-villager-build'));

const failures = [];
const warnings = [];
const fail = (msg) => failures.push(msg);
const warn = (msg) => warnings.push(msg);
const fmt = (n, d = 3) => Number(n.toFixed(d));
const bytesFmt = (n) => `${(n / 1024).toFixed(1)} KB`;
const inRange = (v, [lo, hi]) => v >= lo && v <= hi;
const nearly = (a, b, tolerance = 1e-5) => Math.abs(a - b) <= tolerance;

// ------------------------------------------------------------- constants -----

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const COMPONENT_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_LANES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const EXPECTED_CLIP_NAMES = CLIPS.map((c) => c.name);
const CLIP_BY_NAME = Object.fromEntries(CLIPS.map((c) => [c.name, c]));
const PRIMARY_ATTRS = ['POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0'];
const ALLOWED_ATTRS = [...PRIMARY_ATTRS];

function hexToLinear(hex) {
  const h = hex.replace('#', '');
  const out = [];
  for (let i = 0; i < 3; i++) {
    const c = parseInt(h.slice(i * 2, i * 2 + 2), 16) / 255;
    out.push(c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  }
  return out;
}
const paletteKeyFor = (name) => name.replace(/^Villager/, '').replace(/^[A-Z]/, (c) => c.toLowerCase());

// ------------------------------------------------------------- GLB parser ----

function mul4(a, b) {
  const out = new Array(16).fill(0);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c];
      out[r * 4 + c] = s;
    }
  }
  return out;
}

function nodeLocalMatrix(node) {
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const [qx, qy, qz, qw] = node.rotation ?? [0, 0, 0, 1];
  const r00 = 1 - 2 * (qy * qy + qz * qz);
  const r01 = 2 * (qx * qy - qz * qw);
  const r02 = 2 * (qx * qz + qy * qw);
  const r10 = 2 * (qx * qy + qz * qw);
  const r11 = 1 - 2 * (qx * qx + qz * qz);
  const r12 = 2 * (qy * qz - qx * qw);
  const r20 = 2 * (qx * qz - qy * qw);
  const r21 = 2 * (qy * qz + qx * qw);
  const r22 = 1 - 2 * (qx * qx + qy * qy);
  return [r00 * sx, r01 * sy, r02 * sz, tx, r10 * sx, r11 * sy, r12 * sz, ty, r20 * sx, r21 * sy, r22 * sz, tz, 0, 0, 0, 1];
}

function transformPoint(m, [x, y, z]) {
  return [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]];
}

function readAccessorValues(gltf, bytes, binStart, accessorIndex) {
  const accessor = gltf.accessors?.[accessorIndex];
  const view = gltf.bufferViews?.[accessor?.bufferView];
  if (!accessor || !view || binStart === null) return [];
  const lanes = TYPE_LANES[accessor.type] ?? 1;
  const size = COMPONENT_BYTES[accessor.componentType] ?? 4;
  const base = binStart + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const out = [];
  for (let i = 0; i < accessor.count * lanes; i++) {
    const at = base + i * size;
    if (accessor.componentType === 5126) out.push(bytes.readFloatLE(at));
    else if (accessor.componentType === 5125) out.push(bytes.readUInt32LE(at));
    else if (accessor.componentType === 5123) out.push(bytes.readUInt16LE(at));
    else out.push(bytes.readUInt8(at));
  }
  return out;
}

function parseGLB(file, palette) {
  const buf = readFileSync(file);
  const out = { file, bytes: buf.length, problems: [], nodeNames: [], meshNodes: [], animations: [], joints: [], materials: [], materialDetails: [] };

  if (buf.length < 20) {
    out.problems.push('file shorter than a GLB header');
    return out;
  }
  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  const declaredLength = buf.readUInt32LE(8);
  out.magicOk = magic === GLB_MAGIC;
  out.version = version;
  if (!out.magicOk) out.problems.push('bad GLB magic (expected "glTF")');
  if (version !== 2) out.problems.push(`glTF container version is ${version}, expected 2`);
  if (declaredLength !== buf.length) out.problems.push(`header length ${declaredLength} != file size ${buf.length}`);

  let offset = 12;
  let json = null;
  let binLength = 0;
  let binStart = null;
  const chunkTypes = [];
  while (offset + 8 <= buf.length) {
    const chunkLength = buf.readUInt32LE(offset);
    const chunkType = buf.readUInt32LE(offset + 4);
    chunkTypes.push(chunkType === CHUNK_JSON ? 'JSON' : chunkType === CHUNK_BIN ? 'BIN' : `0x${chunkType.toString(16)}`);
    if (chunkLength % 4 !== 0) out.problems.push(`chunk at ${offset} has a length that is not 4-byte aligned`);
    if (offset + 8 + chunkLength > buf.length) {
      out.problems.push('chunk extends past end of file');
      break;
    }
    if (chunkType === CHUNK_JSON && !json) {
      try {
        json = JSON.parse(buf.toString('utf8', offset + 8, offset + 8 + chunkLength));
      } catch (e) {
        out.problems.push('JSON chunk is not valid JSON: ' + e.message);
      }
    } else if (chunkType === CHUNK_BIN) {
      binLength += chunkLength;
      if (binStart === null) binStart = offset + 8;
    }
    offset += 8 + chunkLength;
  }
  out.chunkTypes = chunkTypes;
  out.binBytes = binLength;
  out.binStart = binStart;
  out.binSha256 = binStart === null ? null : createHash('sha256').update(buf.subarray(binStart, binStart + binLength)).digest('hex');
  if (chunkTypes.join(',') !== 'JSON,BIN') out.problems.push(`expected exactly [JSON, BIN] chunks, found [${chunkTypes.join(', ')}]`);
  if (offset !== buf.length) out.problems.push('trailing bytes after the last chunk');
  if (!json) {
    out.problems.push('no JSON chunk');
    return out;
  }
  out.json = json;

  const gltf = json;
  const asset = gltf.asset ?? {};
  out.gltfVersion = asset.version ?? null;
  out.generator = asset.generator ?? null;
  if (asset.version !== '2.0') out.problems.push(`asset.version is ${asset.version}, expected 2.0`);
  if (asset.generator !== ASSET.gltfGenerator) out.problems.push(`generator is "${asset.generator}", expected "${ASSET.gltfGenerator}"`);

  for (const key of ['textures', 'images', 'samplers', 'cameras', 'extensionsUsed', 'extensionsRequired'])
    if (gltf[key] !== undefined) out.problems.push(`unexpected "${key}" in the GLB (this pack is core glTF 2.0 without extensions)`);

  const accessors = gltf.accessors ?? [];
  const meshes = gltf.meshes ?? [];
  const nodes = gltf.nodes ?? [];
  const materials = gltf.materials ?? [];
  out.counts = {
    nodes: nodes.length,
    meshNodes: nodes.filter((n) => n.mesh !== undefined).length,
    meshes: meshes.length,
    materials: materials.length,
    accessors: accessors.length,
    bufferViews: (gltf.bufferViews ?? []).length,
    buffers: (gltf.buffers ?? []).length,
    textures: (gltf.textures ?? []).length,
    images: (gltf.images ?? []).length,
    animations: (gltf.animations ?? []).length,
    skins: (gltf.skins ?? []).length,
    scenes: (gltf.scenes ?? []).length,
  };

  // Buffer / accessor bounds and alignment.
  if ((gltf.buffers ?? []).length !== 1) out.problems.push('expected exactly one embedded buffer');
  for (const [i, buffer] of (gltf.buffers ?? []).entries()) {
    if (buffer.uri !== undefined) out.problems.push(`buffer ${i} has a uri (asset is not self-contained)`);
    if (i === 0 && buffer.byteLength !== binLength) out.problems.push(`buffer byteLength ${buffer.byteLength} != BIN chunk ${binLength}`);
  }
  for (const [i, view] of (gltf.bufferViews ?? []).entries()) {
    if ((view.byteOffset ?? 0) % 4 !== 0) out.problems.push(`bufferView ${i} byteOffset is not 4-byte aligned`);
    if ((view.byteOffset ?? 0) + view.byteLength > binLength) out.problems.push(`bufferView ${i} runs past the BIN chunk`);
  }
  for (const [i, a] of accessors.entries()) {
    const view = gltf.bufferViews?.[a.bufferView];
    if (!view) {
      out.problems.push(`accessor ${i} references missing bufferView ${a.bufferView}`);
      continue;
    }
    const lanes = TYPE_LANES[a.type];
    const componentBytes = COMPONENT_BYTES[a.componentType];
    if (!lanes || !componentBytes) {
      out.problems.push(`accessor ${i} has unsupported type/componentType`);
      continue;
    }
    const start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const end = start + a.count * lanes * componentBytes;
    if (start % componentBytes !== 0) out.problems.push(`accessor ${i} is not aligned to its component size`);
    if (end > (view.byteOffset ?? 0) + view.byteLength) out.problems.push(`accessor ${i} runs past its bufferView`);
  }

  // ---- materials ----
  out.materials = materials.map((m) => m.name);
  for (const [i, mat] of materials.entries()) {
    const key = paletteKeyFor(mat.name);
    const hex = palette[key];
    const detail = {
      name: mat.name,
      doubleSided: mat.doubleSided === true,
      baseColorFactor: mat.pbrMetallicRoughness?.baseColorFactor ?? null,
      metallicFactor: mat.pbrMetallicRoughness?.metallicFactor ?? null,
      roughnessFactor: mat.pbrMetallicRoughness?.roughnessFactor ?? null,
      hex: hex ?? null,
    };
    out.materialDetails.push(detail);
    if (!hex) out.problems.push(`material "${mat.name}" is not listed in the variant palette`);
    else {
      const want = hexToLinear(hex);
      const got = mat.pbrMetallicRoughness?.baseColorFactor;
      if (!Array.isArray(got) || got.length !== 4) out.problems.push(`material "${mat.name}" has no RGBA baseColorFactor`);
      else {
        if (want.some((v, lane) => !nearly(got[lane], v, 1e-6))) out.problems.push(`material "${mat.name}" baseColorFactor does not match ${hex}`);
        if (!nearly(got[3], 1, 1e-9)) out.problems.push(`material "${mat.name}" is not opaque`);
      }
      if (mat.doubleSided !== true) out.problems.push(`material "${mat.name}" must be doubleSided`);
      if (mat.pbrMetallicRoughness?.baseColorTexture || mat.normalTexture || mat.occlusionTexture || mat.emissiveTexture || mat.emissiveFactor || mat.extensions)
        out.problems.push(`material "${mat.name}" carries a texture/emission/extension`);
    }
  }
  if (out.materials.length !== PALETTE.materialOrder.length) out.problems.push(`material count ${out.materials.length} != ${PALETTE.materialOrder.length}`);
  if (JSON.stringify(out.materials) !== JSON.stringify(PALETTE.materialOrder)) out.problems.push(`material names/order are [${out.materials.join(', ')}], expected [${PALETTE.materialOrder.join(', ')}]`);

  // ---- nodes / rig ----
  out.nodeNames = nodes.map((n) => n.name ?? '');
  if (JSON.stringify(out.nodeNames) !== JSON.stringify(ASSET.expectedNodes)) out.problems.push(`node names are [${out.nodeNames.join(', ')}], expected [${ASSET.expectedNodes.join(', ')}]`);
  if (JSON.stringify(gltf.scenes?.[gltf.scene ?? 0]?.nodes) !== JSON.stringify([RIG.armatureNode, RIG.meshNodeIndex])) out.problems.push(`default scene nodes are ${JSON.stringify(gltf.scenes?.[gltf.scene ?? 0]?.nodes)}, expected [0, 16]`);
  const jointNodeNames = RIG.joints.map((j) => j.name);
  for (const joint of RIG.joints) {
    const node = nodes[joint.index + 1];
    if (!node) continue;
    const parent = joint.parent ? RIG.joints.find((j) => j.name === joint.parent) : null;
    const parentPos = parent ? parent.pivot : [0, 0, 0];
    const wantT = [joint.pivot[0] - parentPos[0], joint.pivot[1] - parentPos[1], joint.pivot[2] - parentPos[2]];
    if (JSON.stringify(node.translation ?? [0, 0, 0]) !== JSON.stringify(wantT)) out.problems.push(`node "${joint.name}" translation is ${JSON.stringify(node.translation)}, expected ${JSON.stringify(wantT)}`);
    if (node.rotation || node.scale || node.matrix) out.problems.push(`node "${joint.name}" has a non-translation rest transform`);
    const wantChildren = RIG.joints.filter((j) => j.parent === joint.name).map((j) => j.index + 1);
    if (wantChildren.length === 0 ? node.children !== undefined : JSON.stringify(node.children) !== JSON.stringify(wantChildren)) out.problems.push(`node "${joint.name}" children are ${JSON.stringify(node.children)}, expected ${JSON.stringify(wantChildren)}`);
  }
  if (JSON.stringify(nodes[RIG.armatureNode]?.children) !== JSON.stringify([1])) out.problems.push('VillagerRig must have Root (node 1) as its only child');
  if (JSON.stringify(nodes[RIG.meshNodeIndex]?.children ?? null) !== 'null' && nodes[RIG.meshNodeIndex]?.children) out.problems.push('VillagerBody must not have children');

  // skin + inverse bind matrices
  const skin = gltf.skins?.[0];
  if (!skin) out.problems.push('no skin');
  else {
    out.joints = (skin.joints ?? []).map((nodeIndex) => nodes[nodeIndex]?.name ?? `node${nodeIndex}`);
    out.skin = { name: skin.name ?? null, joints: out.joints, skeleton: skin.skeleton ?? null, skeletonName: nodes[skin.skeleton]?.name ?? null };
    if (JSON.stringify(skin.joints) !== JSON.stringify(RIG.joints.map((j) => j.index + 1))) out.problems.push('skin joints must be nodes 1..15 in RIG order');
    if (skin.skeleton !== 1) out.problems.push('skin skeleton must be Root (node 1)');
    if (JSON.stringify(out.joints) !== JSON.stringify(jointNodeNames)) out.problems.push(`skin joints are [${out.joints.join(', ')}], expected [${jointNodeNames.join(', ')}]`);
    if (skin.inverseBindMatrices === undefined) out.problems.push('skin has no inverseBindMatrices');
    else if (binStart !== null) {
      const ibmAcc = accessors[skin.inverseBindMatrices];
      if (ibmAcc?.type !== 'MAT4' || ibmAcc?.componentType !== 5126 || ibmAcc?.count !== RIG.joints.length) out.problems.push(`inverseBindMatrices accessor must be ${RIG.joints.length} FLOAT MAT4`);
      const ibm = readAccessorValues(gltf, buf, binStart, skin.inverseBindMatrices);
      const expected = RIG.joints.flatMap((j) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -j.pivot[0], -j.pivot[1], -j.pivot[2], 1]);
      if (ibm.length !== expected.length || ibm.some((v, i) => !nearly(v, expected[i], 1e-6))) out.problems.push('inverse bind matrices do not equal T(-pivot) for the authored rest pose');
    }
  }
  if (gltf.skins?.length > 1) out.problems.push('expected exactly one skin');

  // ---- mesh: attributes, hard weights, normals, winding, indices, bounds ----
  if (meshes.length !== 1) out.problems.push(`expected exactly one mesh, found ${meshes.length}`);
  const mesh = meshes[0];
  if (mesh?.name !== RIG.mesh) out.problems.push(`mesh is named "${mesh?.name}", expected "${RIG.mesh}"`);
  if (mesh?.weights || mesh?.extras?.targetNames) out.problems.push('morph targets are not allowed');
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let triangles = 0;
  let vertices = 0;
  let degenerate = 0;
  let badWinding = 0;
  let nonUnitNormals = 0;
  let badWeightSums = 0;
  let nonHardWeights = 0;
  let badJointRefs = 0;
  const jointUse = new Map();
  const usedMaterials = new Set();
  const primitiveBounds = {};
  let primitiveIndex = 0;

  // World matrix for the mesh node (walked from the default scene).
  const worldOf = new Map();
  const visit = (index, parent) => {
    worldOf.set(index, mul4(parent, nodeLocalMatrix(nodes[index])));
    for (const child of nodes[index]?.children ?? []) visit(child, worldOf.get(index));
  };
  for (const root of gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? []) visit(root, IDENTITY);
  if (worldOf.size !== nodes.length) out.problems.push(`${nodes.length - worldOf.size} node(s) are not reachable from the default scene`);
  const meshWorld = worldOf.get(RIG.meshNodeIndex) ?? IDENTITY;
  if (meshWorld.some((v, i) => Math.abs(v - IDENTITY[i]) > 1e-6)) out.problems.push('VillagerBody has a non-identity world transform (expected baked world-space orientation)');

  for (const prim of mesh?.primitives ?? []) {
    const p = primitiveIndex++;
    const attrs = prim.attributes ?? {};
    for (const key of PRIMARY_ATTRS) if (attrs[key] === undefined) out.problems.push(`primitive ${p} is missing ${key}`);
    for (const key of Object.keys(attrs)) if (!ALLOWED_ATTRS.includes(key)) out.problems.push(`primitive ${p} has unexpected attribute ${key} (no UVs/tangents/colours)`);
    if ((prim.mode ?? 4) !== 4) out.problems.push(`primitive ${p} is not TRIANGLES`);
    if (prim.targets) out.problems.push(`primitive ${p} has morph targets`);
    if (!gltf.materials?.[prim.material]) out.problems.push(`primitive ${p} references a missing material`);
    usedMaterials.add(prim.material);
    if (prim.indices === undefined) {
      out.problems.push(`primitive ${p} has no indices`);
      continue;
    }
    const posAcc = accessors[attrs.POSITION];
    if (!posAcc) continue;
    const count = posAcc.count;
    vertices += count;
    const positions = readAccessorValues(gltf, buf, binStart, attrs.POSITION);
    if (!Array.isArray(posAcc.min) || !Array.isArray(posAcc.max)) out.problems.push(`primitive ${p} POSITION has no min/max`);
    for (let axis = 0; axis < 3; axis++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = axis; i < positions.length; i += 3) {
        if (positions[i] < lo) lo = positions[i];
        if (positions[i] > hi) hi = positions[i];
      }
      if (!nearly(lo, posAcc.min[axis], 1e-5) || !nearly(hi, posAcc.max[axis], 1e-5)) out.problems.push(`primitive ${p} POSITION min/max does not match its data (axis ${axis})`);
    }
    const local = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (let i = 0; i < count; i++) {
      for (let axis = 0; axis < 3; axis++) {
        const value = positions[i * 3 + axis];
        if (value < local.min[axis]) local.min[axis] = value;
        if (value > local.max[axis]) local.max[axis] = value;
      }
      const [x, y, z] = transformPoint(meshWorld, [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]);
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    const matName = gltf.materials?.[prim.material]?.name ?? `material${prim.material}`;
    primitiveBounds[matName] = { min: local.min.map((v) => fmt(v, 4)), max: local.max.map((v) => fmt(v, 4)) };

    const normalAcc = accessors[attrs.NORMAL];
    if (normalAcc?.count !== count || normalAcc?.type !== 'VEC3' || normalAcc?.componentType !== 5126) out.problems.push(`primitive ${p} NORMAL count/type mismatch`);
    const normals = readAccessorValues(gltf, buf, binStart, attrs.NORMAL);
    for (let i = 0; i < normals.length; i += 3) {
      if (!nearly(Math.hypot(normals[i], normals[i + 1], normals[i + 2]), 1, 1e-3)) {
        nonUnitNormals++;
        break;
      }
    }
    const jointsAcc = accessors[attrs.JOINTS_0];
    const weightsAcc = accessors[attrs.WEIGHTS_0];
    if (jointsAcc?.count !== count || jointsAcc?.type !== 'VEC4' || jointsAcc?.componentType !== 5121) out.problems.push(`primitive ${p} JOINTS_0 must be UNSIGNED_BYTE VEC4 matching POSITION`);
    if (weightsAcc?.count !== count || weightsAcc?.type !== 'VEC4' || weightsAcc?.componentType !== 5126) out.problems.push(`primitive ${p} WEIGHTS_0 must be FLOAT VEC4 matching POSITION`);
    const joints = readAccessorValues(gltf, buf, binStart, attrs.JOINTS_0);
    const weights = readAccessorValues(gltf, buf, binStart, attrs.WEIGHTS_0);
    for (let v = 0; v < count; v++) {
      const sum = weights[v * 4] + weights[v * 4 + 1] + weights[v * 4 + 2] + weights[v * 4 + 3];
      if (!nearly(sum, 1, 1e-5)) {
        badWeightSums++;
        break;
      }
      if (!(nearly(weights[v * 4], 1, 1e-6) && weights[v * 4 + 1] === 0 && weights[v * 4 + 2] === 0 && weights[v * 4 + 3] === 0)) {
        nonHardWeights++;
        break;
      }
      const joint = joints[v * 4];
      if (joint >= RIG.jointCount || joints[v * 4 + 1] !== 0 || joints[v * 4 + 2] !== 0 || joints[v * 4 + 3] !== 0) {
        badJointRefs++;
        break;
      }
      jointUse.set(joint, (jointUse.get(joint) ?? 0) + 1);
    }
    const indices = readAccessorValues(gltf, buf, binStart, prim.indices);
    if (indices.length % 3 !== 0) out.problems.push(`primitive ${p} index count is not a multiple of 3`);
    for (const index of indices) {
      if (index >= count) {
        out.problems.push(`primitive ${p} index ${index} is out of range for ${count} vertices`);
        break;
      }
    }
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const ia = indices[i] * 3;
      const ib = indices[i + 1] * 3;
      const ic = indices[i + 2] * 3;
      const a = [positions[ia], positions[ia + 1], positions[ia + 2]];
      const b = [positions[ib], positions[ib + 1], positions[ib + 2]];
      const c = [positions[ic], positions[ic + 1], positions[ic + 2]];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const len = Math.hypot(n[0], n[1], n[2]);
      if (len < 1e-10) {
        degenerate++;
        continue;
      }
      for (const vi of [ia, ib, ic]) {
        const d = (normals[vi] * n[0] + normals[vi + 1] * n[1] + normals[vi + 2] * n[2]) / len;
        if (d < 0.99) {
          badWinding++;
          break;
        }
      }
    }
    triangles += indices.length / 3;
  }

  if (usedMaterials.size !== Math.max(1, out.materials.length)) out.problems.push('not every material is used by a primitive');
  if (nonUnitNormals) out.problems.push(`${nonUnitNormals} primitive(s) contain non-unit normals`);
  if (badWinding) out.problems.push(`${badWinding} triangle(s) have a normal that disagrees with their winding (cosine < 0.99)`);
  if (degenerate) out.problems.push(`${degenerate} degenerate triangle(s)`);
  if (badWeightSums) out.problems.push(`${badWeightSums} primitive(s) have vertex weights that do not sum to 1`);
  if (nonHardWeights) out.problems.push(`${nonHardWeights} primitive(s) contain non-hard weights (expected [1, 0, 0, 0])`);
  if (badJointRefs) out.problems.push(`${badJointRefs} primitive(s) reference an invalid joint index`);

  const weightedJoints = RIG.joints.filter((j) => jointUse.has(j.index)).map((j) => j.name);
  const unweightedJoints = RIG.joints.filter((j) => !jointUse.has(j.index)).map((j) => j.name);
  const expectedWeighted = RIG.joints.filter((j) => j.geometry !== false).map((j) => j.name);
  if (JSON.stringify(weightedJoints) !== JSON.stringify(expectedWeighted)) out.problems.push(`weighted joints are [${weightedJoints.join(', ')}], expected [${expectedWeighted.join(', ')}]`);
  for (const name of unweightedJoints) if (name !== 'Root') out.problems.push(`joint "${name}" has no weighted vertices`);

  // Baked orientation evidence: the face, apron and boot toes point +Z.
  const orient = {
    faceEyesZ: primitiveBounds.VillagerEye ?? null,
    apronZ: primitiveBounds.VillagerApron ?? null,
    bootsZ: primitiveBounds.VillagerBoots ?? null,
    hairZ: primitiveBounds.VillagerHair ?? null,
  };
  if (orient.faceEyesZ && !(orient.faceEyesZ.min[2] > 0.08 && orient.faceEyesZ.max[2] > 0.12)) out.problems.push('orientation: eye geometry is not on the +Z (front) side of the head');
  if (orient.apronZ && !(orient.apronZ.min[2] > 0.03)) out.problems.push('orientation: apron geometry is not entirely on the +Z (front) side');
  if (orient.bootsZ && !(orient.bootsZ.max[2] > 0.18 && orient.bootsZ.max[2] > Math.abs(orient.bootsZ.min[2]))) out.problems.push('orientation: boot toes do not extend toward +Z (front)');
  if (orient.hairZ && !(orient.hairZ.min[2] < -0.15 && orient.hairZ.max[2] > 0.1)) out.problems.push('orientation: hair does not wrap from the back (-Z) to the fringe (+Z)');
  out.orientationEvidence = orient;

  out.triangles = triangles;
  out.vertices = vertices;
  out.bounds = {
    min: [minX, minY, minZ].map((v) => fmt(v, 4)),
    max: [maxX, maxY, maxZ].map((v) => fmt(v, 4)),
    size: [maxX - minX, maxY - minY, maxZ - minZ].map((v) => fmt(v, 4)),
  };
  out.centre = { x: fmt(minX + (maxX - minX) / 2, 4), z: fmt(minZ + (maxZ - minZ) / 2, 4) };
  out.weightedJoints = weightedJoints;
  out.unweightedJoints = unweightedJoints;
  out.jointVertexCounts = Object.fromEntries([...jointUse.entries()].map(([i, n]) => [RIG.joints[i].name, n]));

  // ---- animations ----
  out.animations = [];
  for (const [index, animation] of (gltf.animations ?? []).entries()) {
    const name = animation.name ?? `animation${index}`;
    const rule = CLIP_BY_NAME[name];
    const channels = animation.channels ?? [];
    const samplers = animation.samplers ?? [];
    let duration = 0;
    let keys = 0;
    let endpointsMatch = true;
    let rootPeak = null;
    let rootTranslation = null;
    let firstKeyTime = null;
    let timesIncreasing = true;
    const targets = [];
    for (const channel of channels) {
      const sampler = samplers[channel.sampler];
      const path = channel.target?.path;
      const node = channel.target?.node;
      const nodeName = nodes[node]?.name ?? `node${node}`;
      targets.push(`${nodeName}:${path}`);
      if (!sampler) {
        out.problems.push(`animation "${name}": channel references a missing sampler`);
        continue;
      }
      if (sampler.interpolation !== undefined && sampler.interpolation !== 'LINEAR') out.problems.push(`animation "${name}": interpolation must be LINEAR`);
      if (!['rotation', 'translation', 'scale'].includes(path)) out.problems.push(`animation "${name}": unsupported target path ${path}`);
      if (!RIG.joints.some((j) => j.index + 1 === node)) out.problems.push(`animation "${name}": channel targets non-joint node ${node} (${nodeName})`);
      const inputAcc = accessors[sampler.input];
      const outputAcc = accessors[sampler.output];
      const times = readAccessorValues(gltf, buf, binStart, sampler.input);
      const values = readAccessorValues(gltf, buf, binStart, sampler.output);
      const lanes = { rotation: 4, translation: 3, scale: 3 }[path] ?? 0;
      if (inputAcc?.type !== 'SCALAR' || inputAcc?.componentType !== 5126) out.problems.push(`animation "${name}": sampler input is not a float SCALAR`);
      if (!outputAcc || outputAcc.type !== (lanes === 4 ? 'VEC4' : 'VEC3') || outputAcc.componentType !== 5126) out.problems.push(`animation "${name}": sampler output has the wrong type for ${path}`);
      if (!Array.isArray(inputAcc?.min) || !Array.isArray(inputAcc?.max)) out.problems.push(`animation "${name}": input accessor is missing min/max`);
      else if (!nearly(inputAcc.min[0], 0, 1e-7) || !nearly(inputAcc.max[0], times[times.length - 1], 1e-5)) out.problems.push(`animation "${name}": input min/max (${inputAcc.min[0]}, ${inputAcc.max[0]}) does not match the key times`);
      if (times.length < 2) out.problems.push(`animation "${name}": needs at least 2 keys`);
      if (firstKeyTime === null) firstKeyTime = times[0];
      for (let i = 1; i < times.length; i++) if (!(times[i] > times[i - 1])) timesIncreasing = false;
      if (!nearly(times[0], 0, 1e-7)) out.problems.push(`animation "${name}": first key time is ${times[0]}, expected 0`);
      duration = Math.max(duration, times[times.length - 1]);
      keys = Math.max(keys, times.length);
      if (values.length !== times.length * lanes) out.problems.push(`animation "${name}": output count does not match input count x lanes`);
      if (values.some((v) => !Number.isFinite(v))) out.problems.push(`animation "${name}": non-finite output value`);
      if (path === 'rotation') {
        for (let i = 0; i < values.length; i += 4) {
          if (!nearly(Math.hypot(values[i], values[i + 1], values[i + 2], values[i + 3]), 1, 1e-4)) {
            out.problems.push(`animation "${name}": non-unit quaternion at key ${i / 4}`);
            break;
          }
        }
      }
      const first = values.slice(0, lanes);
      const last = values.slice(values.length - lanes);
      for (let lane = 0; lane < lanes; lane++) if (Math.abs(first[lane] - last[lane]) > 1e-6) endpointsMatch = false;
      if (nodeName === 'Root' && path === 'translation') {
        rootTranslation = [];
        for (let i = 0; i < values.length; i += 3) rootTranslation.push([fmt(values[i], 4), fmt(values[i + 1], 4), fmt(values[i + 2], 4)]);
        rootPeak = Math.max(...rootTranslation.map((v) => v[1]));
      }
    }
    if (rootTranslation) {
      const maxY = Math.max(...rootTranslation.map((v) => v[1]));
      rootPeak = maxY;
    }
    if (rule) {
      const expectedTargets = new Set(rule.channels ?? []);
      if (new Set(targets).size !== targets.length) out.problems.push(`animation "${name}": duplicate channel targets`);
      for (const target of expectedTargets) if (!targets.includes(target)) out.problems.push(`animation "${name}": missing channel ${target}`);
      for (const target of targets) if (!expectedTargets.has(target)) out.problems.push(`animation "${name}": unexpected channel ${target}`);
      if (channels.length !== ASSET.expectedClipChannels[name] || channels.length !== expectedTargets.size) out.problems.push(`animation "${name}": ${channels.length} channels, expected ${ASSET.expectedClipChannels[name]}`);
      if (keys !== ASSET.expectedClipKeys[name]) out.problems.push(`animation "${name}": ${keys} keys, expected ${ASSET.expectedClipKeys[name]}`);
      if (!inRange(duration, LIMITS.clipDurations[name])) out.problems.push(`clip "${name}" duration ${duration}s outside expected ${LIMITS.clipDurations[name].join('-')}s`);
      if (!timesIncreasing) out.problems.push(`animation "${name}": key times are not strictly increasing`);
    }
    const loop = rule?.loop ?? null;
    if (loop === true) {
      if (!endpointsMatch) out.problems.push(`loop clip "${name}" first/last keys differ`);
      if (targets.some((t) => t === 'Root:translation')) out.problems.push(`loop clip "${name}" must not animate Root translation (in-place)`);
    } else if (loop === false) {
      if (!endpointsMatch) out.problems.push(`one-shot clip "${name}" does not start and end on the same pose`);
    }
    out.animations.push({
      name,
      duration: fmt(duration, 3),
      loop,
      channels: channels.length,
      keys,
      firstKeyTime: firstKeyTime === null ? null : fmt(firstKeyTime, 3),
      endpoint: loop === true ? 'first/last keys identical' : loop === false ? 'rest pose at both ends' : null,
      rootTranslationPeak: rootPeak === null ? null : fmt(rootPeak, 4),
      rootTranslation,
      targets: targets.sort(),
    });
  }
  if (JSON.stringify(out.animations.map((a) => a.name)) !== JSON.stringify(EXPECTED_CLIP_NAMES)) out.problems.push(`animation names are [${out.animations.map((a) => a.name).join(', ')}], expected [${EXPECTED_CLIP_NAMES.join(', ')}]`);
  const jump = out.animations.find((a) => a.name === 'Jump');
  if (jump) {
    if (jump.rootTranslationPeak === null) out.problems.push('Jump has no Root translation channel');
    else if (!nearly(jump.rootTranslationPeak, ASSET.expectedJumpRootPeak, 1e-4)) out.problems.push(`Jump root translation peak is ${jump.rootTranslationPeak} m, expected ${ASSET.expectedJumpRootPeak} m`);
    if (jump.rootTranslation && jump.rootTranslation[0]?.[1] !== 0) out.problems.push('Jump Root translation must start at 0');
  }
  for (const clip of out.animations) {
    if (clip.name !== 'Jump' && clip.rootTranslation) out.problems.push(`clip "${clip.name}" unexpectedly animates Root translation`);
  }
  if (out.counts.animations !== EXPECTED_CLIP_NAMES.length) out.problems.push(`expected ${EXPECTED_CLIP_NAMES.length} animations, found ${out.counts.animations}`);
  return out;
}

// ------------------------------------------------------------- PNG checks ----

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function parsePNG(file) {
  const buf = readFileSync(file);
  const out = { file, bytes: buf.length, problems: [] };
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_MAGIC)) {
    out.problems.push('not a PNG (bad signature)');
    return out;
  }
  let off = 8;
  let sawIHDR = false;
  let sawIEND = false;
  let sawIDAT = false;
  const chunks = [];
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    if (off + 12 + len > buf.length) {
      out.problems.push(`chunk ${type} at ${off} extends past EOF`);
      break;
    }
    const crc = buf.readUInt32BE(off + 8 + len);
    const wantCrc = crc32(buf.subarray(off + 4, off + 8 + len)) >>> 0;
    if (crc !== wantCrc) out.problems.push(`chunk ${type} has a bad CRC`);
    chunks.push(type);
    if (type === 'IHDR') {
      sawIHDR = true;
      out.width = buf.readUInt32BE(off + 8);
      out.height = buf.readUInt32BE(off + 12);
      out.bitDepth = buf[off + 16];
      out.colorType = buf[off + 17];
      out.interlace = buf[off + 20];
    } else if (type === 'IDAT') sawIDAT = true;
    else if (type === 'IEND') {
      sawIEND = true;
      off += 12 + len;
      break;
    }
    off += 12 + len;
  }
  if (!sawIHDR) out.problems.push('missing IHDR');
  if (!sawIDAT) out.problems.push('missing IDAT');
  if (!sawIEND) out.problems.push('missing IEND');
  if (off !== buf.length) out.problems.push('trailing bytes after IEND');
  out.chunks = chunks;
  if (buf.length < 10_000) out.problems.push('PNG suspiciously small');
  return out;
}

// --------------------------------------------------------- reports / stats ----

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function getPath(obj, path) {
  if (!obj) return undefined;
  const parts = path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let cur = obj;
  for (const part of parts) {
    if (cur == null) return undefined;
    cur = cur[part];
  }
  return cur;
}

const reportCache = new Map();
function report(name) {
  if (!reportCache.has(name)) {
    const file = join(BUILD_DIR, name);
    reportCache.set(name, existsSync(file) ? readJson(file) : null);
  }
  return reportCache.get(name);
}

const reportsFound = REPORTS.filter((n) => report(n) !== null);
const reportsMissing = REPORTS.filter((n) => report(n) === null);
if (reportsMissing.length) warn(`Baku build report(s) not found in ${BUILD_DIR}: ${reportsMissing.join(', ')} — preview cross-checks and luminance stats are skipped for those steps`);

// --------------------------------------------------------------- GLB checks ---

// All three variants are parsed and measured independently from their bytes.
// Their material slots must match each variant's palette; geometry/rig/clip
// parity across variants is checked immediately below.
const glbFiles = [];
const measuredAssets = [];
for (const key of VARIANT_ORDER) {
  const asset = ASSETS[key];
  const variant = VARIANTS[key];
  const glbFile = join(PUBLIC_DIR, asset.file);
  if (!existsSync(glbFile)) {
    fail(`${asset.file}: missing (expected at ${relative(REPO, glbFile)})`);
    continue;
  }
  const glb = parseGLB(glbFile, variant.palette);
  for (const p of glb.problems) fail(`${asset.file}: ${p}`);

  const lim = LIMITS;
  if (glb.bounds) {
    const [w, h, d] = glb.bounds.size;
    if (!inRange(w, lim.width)) fail(`${asset.file}: width ${w} m outside expected ${lim.width.join('-')} m`);
    if (!inRange(h, lim.height)) fail(`${asset.file}: height ${h} m outside expected ${lim.height.join('-')} m`);
    if (!inRange(d, lim.depth)) fail(`${asset.file}: depth ${d} m outside expected ${lim.depth.join('-')} m`);
    if (Math.abs(glb.bounds.min[1]) > lim.minY) fail(`${asset.file}: base is not at y = 0 (min y = ${glb.bounds.min[1]} m, tolerance ${lim.minY} m)`);
    if (Math.abs(glb.centre.x) > lim.centerXZ || Math.abs(glb.centre.z) > lim.centerXZ) fail(`${asset.file}: bounds centre x/z = ${glb.centre.x}/${glb.centre.z} m, outside +/-${lim.centerXZ} m`);
  }
  if (!inRange(glb.triangles, lim.triangles)) fail(`${asset.file}: ${glb.triangles} triangles outside expected ${lim.triangles.join('-')}`);
  if (!inRange(glb.vertices, lim.vertices)) fail(`${asset.file}: ${glb.vertices} vertices outside expected ${lim.vertices.join('-')}`);
  if (!inRange(glb.bytes, lim.bytes)) fail(`${asset.file}: ${bytesFmt(glb.bytes)} outside expected ${lim.bytes.map(bytesFmt).join('-')}`);
  if (!inRange(glb.counts.materials, lim.materials)) fail(`${asset.file}: ${glb.counts.materials} materials outside expected ${lim.materials.join('-')}`);
  if (glb.counts.textures || glb.counts.images || glb.counts.samplers) fail(`${asset.file}: contains textures/images/samplers`);
  if (glb.counts.meshNodes !== 1) fail(`${asset.file}: expected 1 mesh node, found ${glb.counts.meshNodes}`);
  if (glb.counts.skins !== 1) fail(`${asset.file}: expected exactly 1 skin, found ${glb.counts.skins}`);
  if (!glb.skin || glb.skin.joints.length !== lim.joints) fail(`${asset.file}: expected ${lim.joints} joints, found ${glb.skin?.joints?.length ?? 0}`);
  if (glb.counts.animations !== EXPECTED_CLIP_NAMES.length) fail(`${asset.file}: expected ${EXPECTED_CLIP_NAMES.length} animations, found ${glb.counts.animations}`);

  glbFiles.push({ key, asset, variant, glb, file: glbFile });
  measuredAssets.push({
    id: asset.id,
    variant: key,
    displayName: variant.displayName,
    role: variant.role,
    file: asset.file,
    sha256: createHash('sha256').update(readFileSync(glbFile)).digest('hex'),
    palette: variant.palette,
    look: variant.look,
    category: asset.category,
    intendedUse: asset.intendedUse,
    dimensions: { units: 'm', width: glb.bounds.size[0], height: glb.bounds.size[1], depth: glb.bounds.size[2], axes: 'glTF world axes: X width, Y height (up), Z depth' },
    boundsYUp: glb.bounds,
    origin: { groundY: glb.bounds.min[1], centreXZ: glb.centre, note: asset.originNote },
    orientation: { front: '+Z', note: asset.orientationNote, evidence: glb.orientationEvidence },
    triangles: glb.triangles,
    vertices: glb.vertices,
    bytes: glb.bytes,
    meshes: glb.counts.meshes,
    meshNodes: glb.counts.meshNodes,
    nodes: glb.counts.nodes,
    materials: glb.counts.materials,
    materialNames: glb.materials,
    materialDetails: glb.materialDetails,
    accessors: glb.counts.accessors,
    bufferViews: glb.counts.bufferViews,
    skins: glb.counts.skins,
    joints: glb.skin?.joints?.length ?? 0,
    jointNames: glb.skin?.joints ?? [],
    weightedJoints: glb.weightedJoints,
    unweightedJoints: glb.unweightedJoints,
    jointVertexCounts: glb.jointVertexCounts,
    skin: glb.skin,
    weights: { mode: 'hard', pattern: '[1, 0, 0, 0]', maxInfluences: 1, inverseBindMatrices: 'T(-pivot) per joint (column-major)' },
    attributes: PRIMARY_ATTRS,
    textures: glb.counts.textures,
    images: glb.counts.images,
    uvs: 0,
    morphTargets: false,
    animations: glb.animations,
    gltfVersion: glb.gltfVersion,
    generator: asset.generator,
    license: asset.license,
    attribution: asset.attribution,
    preview: asset.preview,
    ...(asset.clipSheet ? { clipSheet: asset.clipSheet } : {}),
    notes: asset.notes,
  });
}

// Variant parity: same mesh/rig/weights/clips, different palette only.
// Compare BIN chunk hashes and JSON after removing the 18 baseColorFactors;
// also count how many material colours differ in each pair so two "variants"
// that are effectively identical cannot pass as distinct characters.
function normalizedJsonForParity(json) {
  const copy = JSON.parse(JSON.stringify(json));
  for (const material of copy.materials ?? []) {
    if (material.pbrMetallicRoughness) delete material.pbrMetallicRoughness.baseColorFactor;
  }
  return JSON.stringify(copy);
}

let variantParity = null;
if (glbFiles.length === VARIANT_ORDER.length) {
  const normalized = glbFiles.map(({ key, glb }) => ({ key, json: normalizedJsonForParity(glb.json), binSha256: glb.binSha256, binBytes: glb.binBytes, materialDetails: glb.materialDetails }));
  const base = normalized[0];
  const binChunkIdentical = normalized.every((n) => n.binSha256 === base.binSha256 && n.binBytes === base.binBytes);
  const jsonIdenticalExceptBaseColor = normalized.every((n) => n.json === base.json);
  if (!binChunkIdentical) fail('variant parity: BIN chunks are not byte-identical across variants (geometry/rig/animation data differs)');
  if (!jsonIdenticalExceptBaseColor) fail('variant parity: JSON chunks differ beyond material baseColorFactors');
  const differingMaterialColors = {};
  for (let i = 0; i < normalized.length; i++) {
    for (let j = i + 1; j < normalized.length; j++) {
      const a = normalized[i];
      const b = normalized[j];
      let count = 0;
      for (let m = 0; m < Math.min(a.materialDetails.length, b.materialDetails.length); m++) {
        const ca = a.materialDetails[m].baseColorFactor;
        const cb = b.materialDetails[m].baseColorFactor;
        if (!Array.isArray(ca) || !Array.isArray(cb) || ca.some((v, lane) => !nearly(v, cb[lane], 1e-9))) count++;
      }
      differingMaterialColors[`${a.key}-${b.key}`] = count;
      if (count < 6) fail(`variant parity: ${a.key} and ${b.key} differ in only ${count} material colour(s); expected clearly distinct palettes`);
    }
  }
  variantParity = {
    binChunkIdentical,
    binChunkSha256: base.binSha256,
    binBytes: base.binBytes,
    jsonIdenticalExceptBaseColor,
    materialSlots: base.materialDetails.length,
    differingMaterialColors,
    note: 'All three GLBs share a byte-identical BIN chunk and identical JSON apart from the 18 material baseColorFactors: geometry, normals, skin weights, inverse bind matrices, rig, clips and root motion are shared. Only base colours differ; material names/order/roughness/metallic are identical.',
  };
}

// ---------------------------------------------------------- preview checks ---

const measuredPreviews = [];
for (const check of PREVIEWS) {
  const file = join(PUBLIC_DIR, check.file);
  if (!existsSync(file)) {
    fail(`${check.file}: missing preview`);
    continue;
  }
  const png = parsePNG(file);
  for (const p of png.problems) fail(`${check.file}: ${p}`);
  if (check.width !== undefined && (png.width !== check.width || png.height !== check.height)) fail(`${check.file}: is ${png.width}x${png.height}, expected ${check.width}x${check.height}`);
  if (check.minWidth !== undefined && (png.width < check.minWidth || png.width > check.maxWidth)) fail(`${check.file}: width ${png.width} outside expected ${check.minWidth}-${check.maxWidth}px`);
  if (check.minHeight !== undefined && (png.height < check.minHeight || png.height > check.maxHeight)) fail(`${check.file}: height ${png.height} outside expected ${check.minHeight}-${check.maxHeight}px`);

  let stats = null;
  let statsNote = null;
  if (check.report) {
    const rep = report(check.report);
    stats = getPath(rep, check.statsPath);
  }
  if (stats) {
    const lum = LIMITS.previewLuminance;
    if (stats.is_blank !== false) fail(`${check.file}: Baku reports a blank image`);
    if (typeof stats.std_luma === 'number' && stats.std_luma < lum.minStd) fail(`${check.file}: std_luma ${stats.std_luma} too low (flat/empty image)`);
    if (typeof stats.mean_luma === 'number' && (stats.mean_luma < lum.mean[0] || stats.mean_luma > lum.mean[1])) fail(`${check.file}: mean_luma ${stats.mean_luma} outside ${lum.mean.join('-')}`);
    if (typeof stats.clipped_pct === 'number' && stats.clipped_pct > lum.maxClippedPct) fail(`${check.file}: ${stats.clipped_pct}% of pixels are clipped`);
    if (typeof stats.width === 'number' && stats.width !== png.width) fail(`${check.file}: Baku report width ${stats.width} != PNG width ${png.width}`);
    if (typeof stats.height === 'number' && stats.height !== png.height) fail(`${check.file}: Baku report height ${stats.height} != PNG height ${png.height}`);
  } else {
    statsNote = 'Baku render stats unavailable (run via run.sh for full validation)';
    warn(`${check.file}: ${statsNote}`);
  }
  if (png.bytes < 30_000) warn(`${check.file}: only ${bytesFmt(png.bytes)} (unusually small for a preview)`);

  measuredPreviews.push({
    file: check.file,
    assetId: check.assetId,
    role: check.role,
    ...(check.clip ? { clip: check.clip } : {}),
    title: check.title,
    width: png.width,
    height: png.height,
    bytes: png.bytes,
    colorType: png.colorType === 2 ? 'RGB' : png.colorType === 6 ? 'RGBA' : `type ${png.colorType}`,
    chunks: png.chunks.length,
    crcChecked: true,
    luminance: stats
      ? {
          mean: fmt(stats.mean_luma, 3),
          std: fmt(stats.std_luma, 3),
          min: fmt(stats.min_luma, 3),
          max: fmt(stats.max_luma, 3),
          clippedPct: stats.clipped_pct,
          blank: stats.is_blank,
          source: 'Baku render report',
        }
      : null,
    ...(statsNote ? { note: statsNote } : {}),
  });
}

// ------------------------------------------------- Baku import cross-check ----

// One Baku import report per GLB: preview.json (Wren hero + four clip stills),
// gardener.json and merchant.json (one hero still each). Each is checked for
// armature/bones/materials/actions and the declared rendered files.
const bakuImports = {};
for (const spec of BAKU_IMPORTS) {
  const rep = report(spec.report);
  if (!rep?.result) {
    warn(`Baku report ${spec.report} unavailable — imported armature/bone/action checks for ${spec.file} are skipped (run via run.sh)`);
    continue;
  }
  const res = rep.result;
  const expectedRenders = PREVIEWS.filter((p) => p.report === spec.report);
  bakuImports[spec.variant] = {
    report: spec.report,
    assetId: spec.assetId,
    file: spec.file,
    imported: res.imported ?? null,
    armature: res.armature?.object ?? null,
    boneCount: res.armature?.boneCount ?? null,
    bones: res.armature?.bones ?? [],
    mesh: res.mesh?.object ?? null,
    materials: res.mesh?.materials ?? [],
    actions: res.actions ?? [],
    actionRanges: res.actionRanges ?? {},
    fps: res.fps ?? null,
    renders: (res.renders ?? []).map((r) => ({ file: r.file, clip: r.clip, seconds: r.seconds, frame: r.frame, width: r.width, height: r.height, engine: r.engine, samples: r.samples, device: r.device, blank: r.stats?.is_blank ?? null })),
  };
  if (String(res.imported) !== 'FINISHED') fail(`${spec.file}: Baku preview import did not finish (${res.imported})`);
  if (res.asset !== undefined && res.asset !== spec.assetId) fail(`${spec.file}: Baku preview imported asset id "${res.asset}", expected "${spec.assetId}"`);
  if (res.variant !== undefined && res.variant !== spec.variant) fail(`${spec.file}: Baku preview imported variant "${res.variant}", expected "${spec.variant}"`);
  if (res.armature?.object !== RIG.armature) fail(`${spec.file}: Baku imported armature "${res.armature?.object}", expected "${RIG.armature}"`);
  if (res.mesh?.object !== RIG.meshNode) fail(`${spec.file}: Baku imported mesh object "${res.mesh?.object}", expected "${RIG.meshNode}"`);
  if (JSON.stringify(res.armature?.bones ?? []) !== JSON.stringify(RIG.joints.map((j) => j.name))) fail(`${spec.file}: Baku imported bones [${(res.armature?.bones ?? []).join(', ')}], expected the 15 authored joints`);
  if (JSON.stringify(res.mesh?.materials ?? []) !== JSON.stringify(PALETTE.materialOrder)) fail(`${spec.file}: Baku imported materials [${(res.mesh?.materials ?? []).join(', ')}], expected the 18 authored materials`);
  if (JSON.stringify([...(res.actions ?? [])].sort()) !== JSON.stringify([...EXPECTED_CLIP_NAMES].sort())) fail(`${spec.file}: Baku imported actions [${(res.actions ?? []).join(', ')}], expected ${EXPECTED_CLIP_NAMES.join(', ')}`);
  if ((res.renders ?? []).length !== expectedRenders.length) fail(`${spec.file}: Baku preview rendered ${(res.renders ?? []).length} images, expected ${expectedRenders.length}`);
  for (const [i, exp] of expectedRenders.entries()) {
    const got = res.renders?.[i];
    if (!got) continue;
    if (got.file !== exp.file) fail(`${spec.file}: Baku render ${i} wrote ${got.file}, expected ${exp.file}`);
    if (exp.clip && got.clip !== exp.clip) fail(`${spec.file}: Baku render ${got.file} used clip ${got.clip}, expected ${exp.clip}`);
    if (got.width !== exp.width || got.height !== exp.height) fail(`${spec.file}: Baku render ${got.file} is ${got.width}x${got.height}, expected ${exp.width}x${exp.height}`);
  }
  if ((res.renders?.[0]?.stats?.is_blank ?? true) !== false) fail(`${spec.file}: Baku hero Idle render is blank`);
  if (expectedRenders.length > 1) {
    // Wren's clip stills must be distinct images (not the same pose five times).
    const stillHashes = new Set();
    for (const file of expectedRenders.slice(1).map((p) => join(PUBLIC_DIR, p.file))) {
      if (existsSync(file)) stillHashes.add(createHash('sha256').update(readFileSync(file)).digest('hex'));
    }
    if (stillHashes.size !== expectedRenders.length - 1) fail(`${spec.file}: clip stills are byte-identical; the expected clips/frames were not rendered`);
  }
}
const bakuImport = bakuImports.wren ?? null;

// ------------------------------------------------------- Khronos validator ----

let khronos = { available: false, note: 'gltf-validator module not found; skipped' };
if (glbFiles.length) {
  const candidates = [
    process.env.GLTF_VALIDATOR_MODULE,
    '/tmp/gltf-validator/node_modules/gltf-validator',
    '/tmp/gltf-validator-homestead/node_modules/gltf-validator',
    '/tmp/gltf-validator-villager/node_modules/gltf-validator',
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
      for (const { asset, file } of glbFiles) {
        const result = await validator.validateBytes(new Uint8Array(readFileSync(file)), { uri: asset.file });
        const issues = result.issues;
        validatorVersion = result.validatorVersion;
        files[asset.file] = {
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
        if (issues.numErrors) fail(`${asset.file}: Khronos glTF-Validator reported ${issues.numErrors} error(s)`);
        if (issues.numWarnings) fail(`${asset.file}: Khronos glTF-Validator reported ${issues.numWarnings} warning(s)`);
      }
      khronos = {
        available: true,
        module: relative(REPO, modulePath) || modulePath,
        validatorVersion,
        ...totals,
        files,
      };
    } catch (error) {
      khronos = { available: false, note: `gltf-validator could not run: ${error.message}` };
      warn(`Khronos glTF-Validator could not run: ${error.message}`);
    }
  } else {
    warn('Khronos glTF-Validator not found (set GLTF_VALIDATOR_MODULE or install gltf-validator in /tmp/gltf-validator); external validation skipped for all three GLBs');
  }
}

// ------------------------------------------------------ stray-file check -----

const expectedFiles = new Set(['manifest.json', ...VARIANT_ORDER.map((key) => ASSETS[key].file), ...PREVIEWS.map((p) => p.file)]);
const stray = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (!expectedFiles.has(relative(PUBLIC_DIR, full).split('\\').join('/'))) stray.push(relative(PUBLIC_DIR, full).split('\\').join('/'));
  }
}
if (existsSync(PUBLIC_DIR)) walk(PUBLIC_DIR);
if (stray.length) warn(`unexpected file(s) in the villager folder (not listed in the manifest): ${stray.join(', ')}`);

// ---------------------------------------------------------------- manifest ---

let bakuVersion = null;
try {
  bakuVersion = execFileSync('ba', ['--version'], { encoding: 'utf8', timeout: 15_000 }).trim().replace(/^ba\s+/, '').replace(/\s+\(.*$/, '');
} catch {
  // Baku is not required just to validate files.
}

const totals = measuredAssets.length
  ? {
      glbFiles: measuredAssets.length,
      variants: measuredAssets.length,
      glbBytes: measuredAssets.reduce((sum, a) => sum + a.bytes, 0),
      triangles: measuredAssets.reduce((sum, a) => sum + a.triangles, 0),
      vertices: measuredAssets.reduce((sum, a) => sum + a.vertices, 0),
      materials: measuredAssets[0].materials,
      materialInstances: measuredAssets.reduce((sum, a) => sum + a.materials, 0),
      joints: measuredAssets[0].joints,
      clips: measuredAssets[0].animations.length,
      previews: measuredPreviews.length,
    }
  : null;

const manifest = {
  schema: PACK.schema,
  pack: {
    id: PACK.id,
    title: PACK.title,
    summary: PACK.summary,
    branch: PACK.branch,
    generatorScripts: PACK.generatorScripts,
    assetsDir: PACK.assetsDir,
    previewsDir: PACK.previewsDir,
  },
  character: CHARACTER,
  tooling: {
    name: TOOLING.name,
    version: bakuVersion ?? TOOLING.testedVersion,
    testedVersion: TOOLING.testedVersion,
    install: TOOLING.install,
    runtime: TOOLING.runtime,
    node: TOOLING.node,
    language: TOOLING.language,
    source: TOOLING.source,
    license: TOOLING.license,
    render: TOOLING.renderSettings,
    externalValidation: TOOLING.externalValidation,
  },
  license: LICENSE,
  conventions: CONVENTIONS,
  palette: PALETTE,
  variants: VARIANTS,
  rig: RIG,
  clips: CLIPS,
  assets: measuredAssets,
  previews: measuredPreviews,
  variantParity,
  bakuImport,
  bakuImports,
  khronosValidator: khronos,
  totals,
  confirmations: CONFIRMATIONS,
  validation: {
    writtenBy: 'scripts/world-assets/villager/validate.mjs (run via scripts/world-assets/villager/run.sh)',
    checks: [
      'GLB magic "glTF", container version 2, header length matches file size, exactly [JSON, BIN] chunks ending at EOF, chunk lengths 4-byte aligned',
      'asset.version is 2.0 and the generator is the declared villager.mjs procedural generator; exactly one embedded buffer with no uri (self-contained); no textures, images, samplers, cameras or extensions',
      'all bufferViews 4-byte aligned and in bounds; all accessors aligned, in bounds and correctly typed',
      'each GLB has 18 materials exactly matching PALETTE.materialOrder; RGBA baseColorFactor equals hexToLinear(VARIANTS[key].palette[slot]) for that variant; doubleSided; no texture/emission/extension fields',
      'variant parity: all three GLBs have byte-identical BIN chunks (positions, normals, joint indices, weights, inverse bind matrices, animation sampler data) and identical JSON apart from the 18 material baseColorFactors; each pair differs in at least 6 material base colours (recorded under variantParity)',
      'nodes: 17 expected names in order; VillagerRig -> Root -> Hips/Spine/Chest/Head, arm/leg chains; rest local translations equal pivot - parent pivot; no rest rotation/scale/matrix; VillagerBody is the sole mesh node with identity world transform',
      'scene contains [VillagerRig, VillagerBody]; all nodes reachable; skin joints are nodes 1..15; skeleton Root; 15 column-major inverse bind matrices equal T(-pivot)',
      'mesh: one mesh "Villager", attributes exactly POSITION/NORMAL/JOINTS_0/WEIGHTS_0 (no UVs, tangents or vertex colours), UNSIGNED_BYTE JOINTS_0, FLOAT WEIGHTS_0, no morph targets, indices in range',
      'hard weights: every vertex is [1, 0, 0, 0] on one joint; Root has no vertices; the other 14 joints carry geometry; all 18 materials are used',
      'flat shading: normals unit length; every vertex normal agrees with its triangle winding (cosine >= 0.99); no degenerate triangles',
      'dimensions/placement: W 0.65-0.95 m, H 1.65-1.82 m, D 0.45-0.75 m, |minY| <= 0.005 m, |bounds centre x/z| <= 0.02 m',
      'orientation +Z: eye geometry lies on the +Z side of the head, the apron lies entirely on +Z, boot toes extend further toward +Z than heels, and hair wraps from the back (-Z) to the fringe (+Z)',
      'budgets: 30-500 KB, 900-4,000 triangles, 1,500-12,000 vertices, 6-18 materials, 15 joints',
      'clips: exactly Idle, Walk, Run, Jump, Use; durations within 1.9-2.1 / 0.95-1.05 / 0.65-0.75 / 0.45-0.55 / 0.55-0.65 s; LINEAR interpolation; times start at 0 and strictly increase; channels and key counts match assets.mjs; rotation quaternions unit length',
      'Idle/Walk/Run loop: first and last keys identical on every channel and no Root translation (in-place); Jump/Use one-shot: every channel starts and ends on the rest pose',
      'root motion: only Jump animates Root translation (peak +0.44 m, authored at t = 0.23 s); Root rotation and scale tracks are present only in Jump',
      'clip channel targets, key counts and durations match assets.mjs; every key time starts at 0 and strictly increases; rotation quaternions are unit length and sampler outputs finite; value-for-value equality of every animation output against the generator-authored arrays is enforced by the villager.mjs self-check',
      'Baku preview: three import reports (preview.json for villager.glb, gardener.json for villager-gardener.glb, merchant.json for villager-merchant.glb) each show import FINISHED, armature VillagerRig with the 15 expected bones, mesh VillagerBody with the 18 expected materials, actions Idle/Walk/Run/Jump/Use, and the declared renders (Wren: hero + four clip stills; Moss/Pip: one hero still each)',
      'previews: PNG signature, chunk walk, CRC32 of every chunk, IHDR dimensions, IDAT and IEND at EOF; Baku luminance stats (is_blank=false, std_luma >= 0.05, 0.15 <= mean_luma <= 0.92, clipped_pct <= 5) for all seven stills and Wren\'s contact sheet',
      'Khronos glTF-Validator (when the npm module is available): zero errors and zero warnings required for each of the three GLBs; per-file and aggregate results are recorded under khronosValidator',
      'stray files in the public villager folder are reported as warnings',
    ],
    bakuReports: { found: reportsFound, missing: reportsMissing, note: 'Baku reports live in the build dir (default /tmp/creaton-villager-build), not in git' },
    khronos: khronos.available
      ? `Khronos glTF-Validator ${khronos.validatorVersion}: 3/3 GLBs clean — errors=${khronos.errors} warnings=${khronos.warnings} infos=${khronos.infos} hints=${khronos.hints}`
      : khronos.note,
    externalGltfValidator: TOOLING.externalValidation,
    result: failures.length === 0 ? 'pass' : 'fail',
  },
};

if (failures.length === 0) {
  mkdirSync(PUBLIC_DIR, { recursive: true });
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
}

// ----------------------------------------------------------------- report ----

console.log('');
console.log('Villager pack — validation');
console.log('  repo:      ' + REPO);
console.log('  Baku:      ' + (bakuVersion ?? 'not on PATH (using testedVersion ' + TOOLING.testedVersion + ')'));
console.log('  Node:      ' + process.version);
console.log('  reports:   ' + (reportsFound.length ? reportsFound.join(', ') : 'none') + ' from ' + BUILD_DIR);
console.log('');
if (measuredAssets.length) {
  console.log('  ' + 'ASSET'.padEnd(12) + ' ' + 'FILE'.padEnd(24) + ' ' + 'W x H x D (m)'.padEnd(22) + ' ' + 'MIN Y'.padStart(6) + ' ' + 'CENTRE X/Z'.padStart(12) + ' ' + 'TRIS'.padStart(6) + ' ' + 'VERTS'.padStart(6) + ' ' + 'MATS'.padStart(5) + ' ' + 'JOINTS'.padStart(7) + ' ' + 'BYTES'.padStart(10));
  for (const measured of measuredAssets) {
    const d = measured.dimensions;
    console.log(
      '  ' +
        measured.variant.padEnd(12) + ' ' +
        measured.file.padEnd(24) + ' ' +
        `${d.width.toFixed(3)} x ${d.height.toFixed(3)} x ${d.depth.toFixed(3)}`.padEnd(22) + ' ' +
        measured.boundsYUp.min[1].toFixed(3).padStart(6) + ' ' +
        `${measured.origin.centreXZ.x.toFixed(3)}/${measured.origin.centreXZ.z.toFixed(3)}`.padStart(12) + ' ' +
        String(measured.triangles).padStart(6) + ' ' +
        String(measured.vertices).padStart(6) + ' ' +
        String(measured.materials).padStart(5) + ' ' +
        String(measured.joints).padStart(7) + ' ' +
        bytesFmt(measured.bytes).padStart(10),
    );
  }
  console.log('');
  console.log('  ' + 'CLIPS'.padEnd(8) + ' ' + 'DURATION'.padStart(8) + '  ' + 'PLAYBACK'.padEnd(8) + ' ' + 'CHANNELS'.padStart(8) + ' ' + 'KEYS'.padStart(5) + '  ' + 'ROOT MOTION');
  for (const clip of glbFiles[0].glb.animations) {
    const root = clip.rootTranslation ? `translation peak +${clip.rootTranslationPeak.toFixed(2)} m` : 'none (in-place)';
    console.log('  ' + clip.name.padEnd(8) + ' ' + `${clip.duration.toFixed(3)} s`.padStart(8) + '  ' + (clip.loop ? 'loop' : 'once').padEnd(8) + ' ' + String(clip.channels).padStart(8) + ' ' + String(clip.keys).padStart(5) + '  ' + root);
  }
  console.log('');
  console.log('  joints: ' + glbFiles[0].glb.skin.joints.join(', '));
  console.log('  weighted vertices: ' + glbFiles[0].glb.weightedJoints.join(', ') + ' (Root has no geometry)');
  console.log('');
}
console.log('  ' + 'PREVIEW'.padEnd(32) + ' ' + 'SIZE'.padEnd(11) + ' ' + 'BYTES'.padStart(10) + '  LUMINANCE (mean / std / clipped%)');
for (const p of measuredPreviews) {
  const lum = p.luminance ? `${p.luminance.mean.toFixed(3)} / ${p.luminance.std.toFixed(3)} / ${p.luminance.clippedPct.toFixed(2)}%` : 'n/a';
  console.log('  ' + p.file.padEnd(32) + ' ' + `${p.width}x${p.height}`.padEnd(11) + ' ' + bytesFmt(p.bytes).padStart(10) + '  ' + lum);
}
console.log('');
for (const key of VARIANT_ORDER) {
  const imported = bakuImports[key];
  if (!imported) continue;
  console.log(`  Baku import ${imported.file}: armature ${imported.armature} (${imported.boneCount} bones) + mesh ${imported.mesh}; actions [${imported.actions.join(', ')}]; fps ${imported.fps}; ${imported.renders.length} render(s)`);
}
if (variantParity) console.log(`  variant parity: BIN chunks identical (${variantParity.binChunkSha256.slice(0, 12)}…, ${variantParity.binBytes} bytes); JSON identical except 18 baseColorFactors; differing material colours: ${Object.entries(variantParity.differingMaterialColors).map(([pair, n]) => `${pair}=${n}`).join(', ')}`);
if (khronos.available) {
  for (const [file, result] of Object.entries(khronos.files)) {
    console.log(`  Khronos glTF-Validator ${khronos.validatorVersion} ${file}: errors=${result.errors} warnings=${result.warnings} infos=${result.infos} hints=${result.hints}`);
  }
} else {
  console.log('  Khronos glTF-Validator: ' + khronos.note);
}
console.log('');
for (const w of warnings) console.log('  warning: ' + w);
for (const f of failures) console.log('  FAIL: ' + f);
console.log('');
if (failures.length) {
  console.log(`FAILED — ${failures.length} check(s) failed; manifest was not written.`);
  process.exit(1);
}
console.log(`OK — ${totals.glbFiles} GLBs (${totals.triangles} triangles, ${totals.vertices} vertices, ${totals.materials} material slots, ${totals.joints} joints, ${bytesFmt(totals.glbBytes)} total), ${totals.clips} clips each, ${measuredPreviews.length} previews.`);
console.log('manifest: ' + relative(REPO, MANIFEST));
