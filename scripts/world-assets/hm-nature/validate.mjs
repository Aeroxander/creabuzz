// Independent validator for the HM nature pack.
//
//   node scripts/world-assets/hm-nature/validate.mjs [--dir <pack dir>] [--report <json>]
//
// Reads manifest.json, decodes every GLB's JSON + binary chunks from scratch
// (deliberately not importing lib/gltf.mjs), checks glTF structure, geometry
// integrity, budgets, instancing constraints and manifest accuracy. No
// dependencies, no network. Exit code 0 only when every check passes.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const DEFAULT_DIR = resolve(REPO, 'gameweb/public/world-assets/hm/nature');

// Expected acceptance rules (kept independent of assets.mjs / manifest data).
const RULES = {
  'grass-tuft': {
    required: true,
    tris: [20, 80],
    maxBytes: 30720,
    height: [0.25, 0.45],
    width: [0.25, 0.45],
    depth: [0.25, 0.45],
    materials: 1,
    primitives: 1,
    doubleSided: true,
    blades: [6, 12],
  },
  'grass-tuft-b': {
    required: false,
    tris: [20, 80],
    maxBytes: 30720,
    height: [0.25, 0.45],
    maxHorizontal: [0.25, 0.45],
    materials: 1,
    primitives: 1,
    doubleSided: true,
    blades: [6, 12],
  },
  'grass-tall': { required: true, tris: [120, 300], height: [0.6, 0.9], maxBytes: 1048576 },
  oak: { required: true, tris: [1500, 5000], height: [3.0, 4.5], width: [2.5, 3.8], maxBytes: 1048576 },
  pine: { required: false, tris: [0, 4000], height: [3.5, 5.0], maxBytes: 1048576 },
  bush: { required: true, tris: [0, 5000], height: [0.7, 1.0], width: [0.85, 1.25], maxBytes: 1048576 },
  'flower-bush': { required: true, tris: [0, 5000], height: [0.7, 1.1], width: [0, 1.35], maxBytes: 1048576 },
  flowers: { required: true, tris: [0, 1000], height: [0.25, 0.4], maxHorizontal: [0, 0.6], maxBytes: 1048576 },
  rock: { required: true, tris: [0, 5000], height: [0.6, 0.9], width: [0.6, 1.0], maxBytes: 1048576 },
  mushroom: { required: true, tris: [0, 5000], height: [0.2, 0.35], maxBytes: 1048576 },
  reeds: { required: false, tris: [0, 5000], maxBytes: 1048576 },
  lilypad: { required: false, tris: [0, 5000], maxBytes: 1048576 },
};
const REQUIRED = Object.keys(RULES).filter((id) => RULES[id].required);
const OPTIONAL = Object.keys(RULES).filter((id) => !RULES[id].required);

const EXPECTED_LIMITS = {
  maxTrianglesPerAsset: 5000,
  maxBytesPerAsset: 1048576,
  grassTuftTriangles: [20, 80],
  grassTuftMaxBytes: 30720,
  grassTuftHeight: [0.25, 0.45],
  grassTuftWidth: [0.25, 0.45],
  grassTallTriangles: [120, 300],
  grassTallHeight: [0.6, 0.9],
  oakHeight: [3.0, 4.5],
  oakWidth: [2.5, 3.8],
  oakTriangles: [1500, 5000],
  pineHeight: [3.5, 5.0],
  pineMaxTriangles: 4000,
  bushHeight: [0.7, 1.0],
  bushWidth: [0.85, 1.25],
  flowerBushMaxTriangles: 5000,
  flowersHeight: [0.25, 0.4],
  rockHeight: [0.6, 0.9],
  rockWidth: [0.6, 1.0],
  mushroomHeight: [0.2, 0.35],
  maxYMinAbs: 0.00001,
};

const REQUIRED_ASSET_KEYS = [
  'id', 'file', 'name', 'description', 'dimensions', 'bounds', 'footprintRadius',
  'triangles', 'vertices', 'indices', 'bytes', 'sha256', 'materials', 'generator',
  'original', 'license', 'licenseNote',
];

// ---------------------------------------------------------------- helpers ----

const near = (a, b, tol = 0.0005) => Math.abs(a - b) <= tol;
const inside = (v, [lo, hi]) => v >= lo - 1e-9 && v <= hi + 1e-9;
const hashFile = (buf) => createHash('sha256').update(buf).digest('hex');
const fmt = (n, digits = 2) => (typeof n === 'number' ? n.toFixed(digits) : String(n));

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

const CT = {
  5120: { size: 1, read: (buf, o) => buf.readInt8(o) },
  5121: { size: 1, read: (buf, o) => buf.readUInt8(o) },
  5122: { size: 2, read: (buf, o) => buf.readInt16LE(o) },
  5123: { size: 2, read: (buf, o) => buf.readUInt16LE(o) },
  5125: { size: 4, read: (buf, o) => buf.readUInt32LE(o) },
  5126: { size: 4, read: (buf, o) => buf.readFloatLE(o) },
};
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

function parseGlb(buf, errors, label) {
  const fail = (msg) => errors.push(`${label}: ${msg}`);
  if (buf.length < 20) {
    fail('file is shorter than a GLB header');
    return null;
  }
  if (buf.readUInt32LE(0) !== GLB_MAGIC) fail('bad GLB magic');
  const version = buf.readUInt32LE(4);
  if (version !== 2) fail(`unsupported GLB version ${version}`);
  const total = buf.readUInt32LE(8);
  if (total !== buf.length) fail(`GLB header length ${total} != file length ${buf.length}`);
  let offset = 12;
  let chunkIndex = 0;
  let json = null;
  let bin = null;
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32LE(offset);
    const type = buf.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (len % 4 !== 0) fail(`chunk ${chunkIndex} length ${len} is not 4-byte aligned`);
    if (start + len > buf.length) {
      fail(`chunk ${chunkIndex} overruns the file`);
      break;
    }
    if (chunkIndex === 0) {
      if (type !== CHUNK_JSON) fail('first chunk is not JSON');
      try {
        json = JSON.parse(buf.subarray(start, start + len).toString('utf8'));
      } catch (e) {
        fail(`JSON chunk does not parse: ${e.message}`);
      }
    } else if (chunkIndex === 1) {
      if (type !== CHUNK_BIN) fail('second chunk is not BIN');
      bin = buf.subarray(start, start + len);
    } else {
      fail(`unexpected extra chunk ${chunkIndex} (type 0x${type.toString(16)})`);
    }
    offset = start + len;
    chunkIndex++;
  }
  if (offset !== buf.length) fail(`trailing bytes after chunks (${buf.length - offset})`);
  if (!json) fail('no JSON chunk');
  if (!bin) fail('no BIN chunk');
  if (json && bin) {
    if (!Array.isArray(json.buffers) || json.buffers.length !== 1) fail('expected exactly one buffer');
    else {
      if (json.buffers[0].uri !== undefined) fail('buffer uses an external uri');
      if (json.buffers[0].byteLength !== bin.length) {
        fail(`buffer byteLength ${json.buffers[0].byteLength} != BIN chunk length ${bin.length}`);
      }
    }
  }
  return { json, bin, version, total };
}

function decodeAccessor(gltf, bin, index, errors, label) {
  const acc = gltf.accessors?.[index];
  if (!acc) {
    errors.push(`${label}: accessor ${index} missing`);
    return null;
  }
  const bv = gltf.bufferViews?.[acc.bufferView];
  if (!bv) {
    errors.push(`${label}: accessor ${index} has no bufferView`);
    return null;
  }
  if (acc.sparse) errors.push(`${label}: accessor ${index} is sparse (not expected)`);
  const ct = CT[acc.componentType];
  const ncomp = NCOMP[acc.type];
  if (!ct || !ncomp) {
    errors.push(`${label}: accessor ${index} has unsupported componentType/type`);
    return null;
  }
  if (acc.normalized) errors.push(`${label}: accessor ${index} should not be normalized`);
  const stride = bv.byteStride ?? ncomp * ct.size;
  const start = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  if (start % ct.size !== 0) errors.push(`${label}: accessor ${index} is not ${ct.size}-byte aligned`);
  if ((bv.byteOffset ?? 0) % 4 !== 0) errors.push(`${label}: bufferView ${acc.bufferView} byteOffset is not 4-byte aligned`);
  if (acc.byteOffset !== undefined && acc.byteOffset % ct.size !== 0) {
    errors.push(`${label}: accessor ${index} byteOffset is not aligned`);
  }
  if (bv.byteStride !== undefined && (bv.byteStride % 4 !== 0 || bv.byteStride < ncomp * ct.size)) {
    errors.push(`${label}: bufferView ${acc.bufferView} has an invalid byteStride`);
  }
  const needed = start + (acc.count - 1) * stride + ncomp * ct.size;
  if (needed > bin.length) {
    errors.push(`${label}: accessor ${index} reads past the BIN chunk`);
    return null;
  }
  const values = new Array(acc.count * ncomp);
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < ncomp; c++) {
      values[i * ncomp + c] = ct.read(bin, start + i * stride + c * ct.size);
    }
  }
  return { values, count: acc.count, ncomp, acc, bv };
}

function checkFinite(values, errors, label, what) {
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i])) {
      errors.push(`${label}: non-finite ${what}[${i}]`);
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------- GLB check ----

function inspectGlb(id, file, manifestAsset, limits, errors) {
  const buf = readFileSync(file);
  const label = `${id}.glb`;
  const parsed = parseGlb(buf, errors, label);
  if (!parsed) return null;
  const { json, bin } = parsed;

  // --- GLB-level and top-level structural checks ---------------------------
  if (!json.asset || json.asset.version !== '2.0') errors.push(`${label}: asset.version must be 2.0`);
  if (typeof json.asset?.generator !== 'string' || !json.asset.generator.includes('hm-nature')) {
    errors.push(`${label}: asset.generator does not identify the HM nature generator`);
  }
  if (json.asset?.extras?.original !== true) errors.push(`${label}: asset.extras.original must be true`);
  if (json.asset?.extras?.license !== 'CC0-1.0') errors.push(`${label}: asset.extras.license must be CC0-1.0`);
  for (const forbidden of ['images', 'textures', 'samplers', 'skins', 'animations', 'cameras', 'extensionsUsed', 'extensionsRequired']) {
    if (json[forbidden] !== undefined) errors.push(`${label}: unexpected top-level "${forbidden}" (self-contained, untextured pack)`);
  }
  const nodes = json.nodes ?? [];
  if (nodes.length !== 1) errors.push(`${label}: expected exactly one node, found ${nodes.length}`);
  else {
    const node = nodes[0];
    if (node.mesh !== 0) errors.push(`${label}: root node does not reference mesh 0`);
    for (const t of ['translation', 'rotation', 'scale', 'matrix']) {
      if (node[t] !== undefined) errors.push(`${label}: root node must carry an identity transform (has ${t})`);
    }
    if (manifestAsset && node.name !== manifestAsset.node) {
      errors.push(`${label}: node name "${node.name}" != manifest.node "${manifestAsset.node}"`);
    }
  }
  if ((json.scenes ?? []).length !== 1 || json.scene !== 0) errors.push(`${label}: expected exactly one scene (index 0)`);
  else if (!deepEqual(json.scenes[0].nodes, [0])) errors.push(`${label}: scene 0 must reference only node 0`);
  const meshes = json.meshes ?? [];
  if (meshes.length !== 1) errors.push(`${label}: expected exactly one mesh, found ${meshes.length}`);
  if (!Array.isArray(json.materials) || json.materials.length === 0) errors.push(`${label}: no materials`);
  if (!Array.isArray(json.accessors) || !Array.isArray(json.bufferViews)) errors.push(`${label}: missing accessors/bufferViews`);

  // bufferView ranges.
  for (let i = 0; i < (json.bufferViews ?? []).length; i++) {
    const bv = json.bufferViews[i];
    const start = bv.byteOffset ?? 0;
    if (start + bv.byteLength > bin.length) errors.push(`${label}: bufferView ${i} overruns the buffer`);
    if (start % 4 !== 0) errors.push(`${label}: bufferView ${i} byteOffset is not 4-byte aligned`);
    if (bv.buffer !== 0) errors.push(`${label}: bufferView ${i} must use buffer 0`);
  }

  // Materials: no textures, metallic 0, valid rough/base colour, no alpha tricks.
  const materials = json.materials ?? [];
  const doubleSided = [];
  for (let i = 0; i < materials.length; i++) {
    const m = materials[i];
    const pbr = m.pbrMetallicRoughness;
    if (!pbr) {
      errors.push(`${label}: material ${i} (${m.name}) lacks pbrMetallicRoughness`);
      continue;
    }
    if (pbr.baseColorTexture || pbr.metallicRoughnessTexture || m.normalTexture || m.occlusionTexture || m.emissiveTexture) {
      errors.push(`${label}: material ${i} (${m.name}) references a texture`);
    }
    if (pbr.metallicFactor !== 0) errors.push(`${label}: material ${i} (${m.name}) metallicFactor must be 0`);
    if (!(pbr.roughnessFactor >= 0 && pbr.roughnessFactor <= 1)) {
      errors.push(`${label}: material ${i} (${m.name}) roughnessFactor out of range: ${pbr.roughnessFactor}`);
    }
    const bc = pbr.baseColorFactor;
    if (!Array.isArray(bc) || bc.length !== 4 || bc.some((v) => !(v >= 0 && v <= 1))) {
      errors.push(`${label}: material ${i} (${m.name}) baseColorFactor must be four values in 0..1`);
    }
    if (m.alphaMode !== undefined && m.alphaMode !== 'OPAQUE') errors.push(`${label}: material ${i} (${m.name}) must be OPAQUE (got ${m.alphaMode})`);
    if (m.emissiveFactor && m.emissiveFactor.some((v) => v !== 0)) errors.push(`${label}: material ${i} unexpected emissiveFactor`);
    if (typeof m.name !== 'string' || !m.name) errors.push(`${label}: material ${i} has no name`);
    doubleSided.push(m.doubleSided === true);
  }
  const matNames = materials.map((m) => m.name);
  if (new Set(matNames).size !== matNames.length) errors.push(`${label}: duplicate material names`);

  // --- Geometry decode + integrity ----------------------------------------
  const prims = meshes[0]?.primitives ?? [];
  if (prims.length === 0) errors.push(`${label}: mesh has no primitives`);
  if (manifestAsset) {
    if (!deepEqual(matNames, manifestAsset.materials)) {
      errors.push(`${label}: GLB materials ${JSON.stringify(matNames)} != manifest.materials ${JSON.stringify(manifestAsset.materials)}`);
    }
    if (prims.length !== manifestAsset.primitives) {
      errors.push(`${label}: primitives ${prims.length} != manifest.primitives ${manifestAsset.primitives}`);
    }
  }
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let footprintRadius = 0;
  let triangles = 0;
  let vertices = 0;
  let indicesTotal = 0;
  let colorsMin = Infinity;
  let colorsMax = -Infinity;
  let minNormal = Infinity;
  const usedMaterials = new Set();

  for (let p = 0; p < prims.length; p++) {
    const prim = prims[p];
    const plabel = `${label} primitive ${p}`;
    if (prim.mode !== undefined && prim.mode !== 4) errors.push(`${plabel}: mode must be 4 (TRIANGLES)`);
    if (!(prim.material >= 0 && prim.material < materials.length)) errors.push(`${plabel}: invalid material index ${prim.material}`);
    else usedMaterials.add(prim.material);
    const attrs = prim.attributes ?? {};
    const allowed = ['POSITION', 'NORMAL', 'COLOR_0'];
    for (const k of Object.keys(attrs)) if (!allowed.includes(k)) errors.push(`${plabel}: unexpected attribute ${k}`);
    for (const k of allowed) if (attrs[k] === undefined) errors.push(`${plabel}: missing attribute ${k}`);
    if (prim.indices === undefined) errors.push(`${plabel}: non-indexed primitive (indices expected)`);
    if (attrs.POSITION === undefined) continue;
    const pos = decodeAccessor(json, bin, attrs.POSITION, errors, plabel);
    const nrm = attrs.NORMAL !== undefined ? decodeAccessor(json, bin, attrs.NORMAL, errors, plabel) : null;
    const col = attrs.COLOR_0 !== undefined ? decodeAccessor(json, bin, attrs.COLOR_0, errors, plabel) : null;
    const idx = prim.indices !== undefined ? decodeAccessor(json, bin, prim.indices, errors, plabel) : null;
    if (!pos || !idx) continue;
    const pacc = json.accessors[attrs.POSITION];
    const nacc = attrs.NORMAL !== undefined ? json.accessors[attrs.NORMAL] : null;
    const cacc = attrs.COLOR_0 !== undefined ? json.accessors[attrs.COLOR_0] : null;
    const iacc = json.accessors[prim.indices];
    if (pacc.componentType !== 5126 || pacc.type !== 'VEC3') errors.push(`${plabel}: POSITION must be VEC3 float`);
    if (nacc && (nacc.componentType !== 5126 || nacc.type !== 'VEC3')) errors.push(`${plabel}: NORMAL must be VEC3 float`);
    if (cacc && (cacc.componentType !== 5126 || cacc.type !== 'VEC4')) errors.push(`${plabel}: COLOR_0 must be VEC4 float`);
    if (iacc.componentType !== 5123 && iacc.componentType !== 5125) errors.push(`${plabel}: indices must be unsigned 16/32-bit`);
    if (iacc.type !== 'SCALAR') errors.push(`${plabel}: indices must be SCALAR`);
    if (!Array.isArray(pacc.min) || !Array.isArray(pacc.max) || pacc.min.length !== 3 || pacc.max.length !== 3) {
      errors.push(`${plabel}: POSITION accessor needs min/max`);
    }
    if (!checkFinite(pos.values, errors, plabel, 'POSITION')) continue;
    if (nrm && !checkFinite(nrm.values, errors, plabel, 'NORMAL')) continue;
    if (col && !checkFinite(col.values, errors, plabel, 'COLOR_0')) continue;
    if (idx.values.some((v) => !Number.isInteger(v))) errors.push(`${plabel}: non-integer index`);
    if (idx.values.length % 3 !== 0) errors.push(`${plabel}: index count ${idx.values.length} is not a multiple of 3`);
    if (nrm && nrm.count !== pos.count) errors.push(`${plabel}: NORMAL count != POSITION count`);
    if (col && col.count !== pos.count) errors.push(`${plabel}: COLOR_0 count != POSITION count`);

    // Accessor min/max must match the stored data exactly.
    const pmin = [Infinity, Infinity, Infinity];
    const pmax = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.count; i++) {
      for (let k = 0; k < 3; k++) {
        const v = pos.values[i * 3 + k];
        if (v < pmin[k]) pmin[k] = v;
        if (v > pmax[k]) pmax[k] = v;
        if (v < min[k]) min[k] = v;
        if (v > max[k]) max[k] = v;
      }
      footprintRadius = Math.max(footprintRadius, Math.hypot(pos.values[i * 3], pos.values[i * 3 + 2]));
    }
    if (Array.isArray(pacc.min)) {
      for (let k = 0; k < 3; k++) {
        if (!near(pacc.min[k], pmin[k], 1e-6)) errors.push(`${plabel}: POSITION.min[${k}] ${pacc.min[k]} != decoded ${pmin[k]}`);
        if (!near(pacc.max[k], pmax[k], 1e-6)) errors.push(`${plabel}: POSITION.max[${k}] ${pacc.max[k]} != decoded ${pmax[k]}`);
      }
    }
    if (nrm) {
      for (let i = 0; i < nrm.count; i++) {
        const l = Math.hypot(nrm.values[i * 3], nrm.values[i * 3 + 1], nrm.values[i * 3 + 2]);
        if (Math.abs(l - 1) > 0.002) {
          errors.push(`${plabel}: normal ${i} is not unit length (${l.toFixed(4)})`);
          break;
        }
        if (l < minNormal) minNormal = l;
      }
    }
    if (col) {
      for (let i = 0; i < col.values.length; i++) {
        const v = col.values[i];
        if (v < colorsMin) colorsMin = v;
        if (v > colorsMax) colorsMax = v;
        if (v < -1e-6 || v > 1 + 1e-6) {
          errors.push(`${plabel}: COLOR_0 value ${v} outside 0..1`);
          break;
        }
      }
    }
    // Index range + degeneracy.
    let maxIndex = -1;
    for (let i = 0; i < idx.values.length; i++) {
      const v = idx.values[i];
      if (v < 0 || v >= pos.count) {
        errors.push(`${plabel}: index ${v} out of range (vertex count ${pos.count})`);
        break;
      }
      if (v > maxIndex) maxIndex = v;
    }
    for (let t = 0; t + 2 < idx.values.length; t += 3) {
      const [a, b, c] = [idx.values[t], idx.values[t + 1], idx.values[t + 2]];
      if (a >= pos.count || b >= pos.count || c >= pos.count) break;
      const ax = pos.values[a * 3], ay = pos.values[a * 3 + 1], az = pos.values[a * 3 + 2];
      const bx = pos.values[b * 3], by = pos.values[b * 3 + 1], bz = pos.values[b * 3 + 2];
      const cx = pos.values[c * 3], cy = pos.values[c * 3 + 1], cz = pos.values[c * 3 + 2];
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      const nxn = uy * vz - uz * vy;
      const nyn = uz * vx - ux * vz;
      const nzn = ux * vy - uy * vx;
      if (Math.hypot(nxn, nyn, nzn) < 2e-9) {
        errors.push(`${plabel}: degenerate triangle at index ${t}`);
        break;
      }
    }
    triangles += idx.values.length / 3;
    indicesTotal += idx.values.length;
    vertices += pos.count;
  }
  for (let i = 0; i < materials.length; i++) {
    if (!usedMaterials.has(i)) errors.push(`${label}: material ${i} (${materials[i].name}) is unused`);
  }

  // --- manifest accuracy ---------------------------------------------------
  const bounds = { min, max };
  const dimensions = { width: max[0] - min[0], height: max[1] - min[1], depth: max[2] - min[2] };
  const reported = {
    bytes: buf.length,
    sha256: hashFile(buf),
    triangles,
    vertices,
    indices: indicesTotal,
    primitives: prims.length,
    materials: matNames,
    dimensions,
    bounds,
    footprintRadius,
    minNormal,
  };
  if (manifestAsset) {
    if (manifestAsset.bytes !== buf.length) errors.push(`${label}: manifest bytes ${manifestAsset.bytes} != file bytes ${buf.length}`);
    if (manifestAsset.sha256 !== reported.sha256) errors.push(`${label}: manifest sha256 does not match file`);
    if (manifestAsset.triangles !== triangles) errors.push(`${label}: manifest triangles ${manifestAsset.triangles} != decoded ${triangles}`);
    if (manifestAsset.vertices !== vertices) errors.push(`${label}: manifest vertices ${manifestAsset.vertices} != decoded ${vertices}`);
    if (manifestAsset.indices !== indicesTotal) errors.push(`${label}: manifest indices ${manifestAsset.indices} != decoded ${indicesTotal}`);
    if (manifestAsset.materialCount !== matNames.length) errors.push(`${label}: manifest materialCount != ${matNames.length}`);
    if (manifestAsset.textures !== 0) errors.push(`${label}: manifest textures must be 0`);
    if (manifestAsset.vertexColors !== true) errors.push(`${label}: manifest vertexColors must be true`);
    for (const key of ['width', 'height', 'depth']) {
      if (!near(manifestAsset.dimensions[key], dimensions[key], 0.0005)) {
        errors.push(`${label}: manifest dimensions.${key} ${manifestAsset.dimensions[key]} != decoded ${dimensions[key].toFixed(4)}`);
      }
    }
    for (let k = 0; k < 3; k++) {
      if (!near(manifestAsset.bounds.min[k], min[k], 0.0005)) errors.push(`${label}: manifest bounds.min[${k}] mismatch`);
      if (!near(manifestAsset.bounds.max[k], max[k], 0.0005)) errors.push(`${label}: manifest bounds.max[${k}] mismatch`);
    }
    if (!near(manifestAsset.footprintRadius, footprintRadius, 0.0005)) {
      errors.push(`${label}: manifest footprintRadius ${manifestAsset.footprintRadius} != decoded ${footprintRadius.toFixed(4)}`);
    }
  }

  // --- universal limits -----------------------------------------------------
  if (triangles > limits.maxTrianglesPerAsset) errors.push(`${label}: ${triangles} tris > ${limits.maxTrianglesPerAsset} budget`);
  if (buf.length > limits.maxBytesPerAsset) errors.push(`${label}: ${buf.length} bytes > ${limits.maxBytesPerAsset} budget`);

  // --- per-asset acceptance rules ------------------------------------------
  const rule = RULES[id];
  if (rule) {
    if (rule.tris && !inside(triangles, rule.tris)) errors.push(`${label}: triangles ${triangles} outside required ${rule.tris.join('-')}`);
    if (rule.maxBytes && buf.length > rule.maxBytes) errors.push(`${label}: bytes ${buf.length} > required max ${rule.maxBytes}`);
    if (rule.height && !inside(dimensions.height, rule.height)) errors.push(`${label}: height ${fmt(dimensions.height)} outside ${rule.height.join('-')} m`);
    if (rule.width && !inside(dimensions.width, rule.width)) errors.push(`${label}: width ${fmt(dimensions.width)} outside ${rule.width.join('-')} m`);
    if (rule.depth && !inside(dimensions.depth, rule.depth)) errors.push(`${label}: depth ${fmt(dimensions.depth)} outside ${rule.depth.join('-')} m`);
    if (rule.maxHorizontal && !inside(Math.max(dimensions.width, dimensions.depth), rule.maxHorizontal)) {
      errors.push(`${label}: max(width, depth) ${fmt(Math.max(dimensions.width, dimensions.depth))} outside ${rule.maxHorizontal.join('-')} m`);
    }
    if (rule.materials !== undefined && matNames.length !== rule.materials) errors.push(`${label}: ${matNames.length} materials, expected ${rule.materials}`);
    if (rule.primitives !== undefined && prims.length !== rule.primitives) errors.push(`${label}: ${prims.length} primitives, expected ${rule.primitives}`);
    if (rule.doubleSided !== undefined && doubleSided.some((d) => d !== rule.doubleSided)) {
      errors.push(`${label}: all materials must be ${rule.doubleSided ? 'double-sided' : 'single-sided'}`);
    }
    if (rule.blades) {
      const blades = manifestAsset?.instancing?.blades;
      if (blades === undefined) errors.push(`${label}: manifest.instancing.blades missing`);
      else {
        if (!inside(blades, rule.blades)) errors.push(`${label}: blades ${blades} outside ${rule.blades.join('-')}`);
        if (triangles !== blades * 5) errors.push(`${label}: expected ${blades} blades x 5 tris = ${blades * 5}, got ${triangles}`);
      }
    }
    if (manifestAsset?.budget) {
      if (!inside(triangles, [manifestAsset.budget.trianglesMin, manifestAsset.budget.trianglesMax])) {
        errors.push(`${label}: triangles outside manifest budget`);
      }
      if (buf.length > manifestAsset.budget.maxBytes) errors.push(`${label}: bytes outside manifest budget`);
    }
  }

  // Origin at base: lowest vertex at y = 0.
  if (Math.abs(min[1]) > limits.maxYMinAbs) errors.push(`${label}: min Y is ${min[1]} (origin must be at ground y=0)`);
  if (manifestAsset && manifestAsset.bounds.min[1] !== 0) errors.push(`${label}: manifest bounds.min[1] must be 0`);

  return {
    id,
    file,
    triangles,
    vertices,
    bytes: buf.length,
    dimensions,
    bounds,
    footprintRadius,
    minNormal,
    colorRange: [colorsMin, colorsMax],
    materials: matNames,
    doubleSided,
    sha256: reported.sha256,
  };
}

// ------------------------------------------------------------------- main ----

function parseArgs(argv) {
  const out = { dir: DEFAULT_DIR, report: null };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir') out.dir = resolve(argv[++i]);
    else if (a === '--report') out.report = resolve(argv[++i]);
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/world-assets/hm-nature/validate.mjs [--dir <pack dir>] [--report <json file>]');
      process.exit(0);
    } else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv);
  const manifestPath = resolve(args.dir, 'manifest.json');
  const errors = [];
  const err = (msg) => errors.push(msg);

  if (!existsSync(manifestPath)) {
    console.error(`FAIL: manifest not found: ${manifestPath}`);
    process.exit(1);
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    console.error(`FAIL: manifest.json does not parse: ${e.message}`);
    process.exit(1);
  }

  if (manifest.schema !== 'creaton.world-assets.hm-nature/1') err(`unexpected manifest schema: ${manifest.schema}`);
  if (manifest.provenance?.original !== true) err('manifest.provenance.original must be true');
  if (manifest.license?.id !== 'CC0-1.0') err('manifest.license.id must be CC0-1.0');
  if (manifest.pack?.branch !== 'gameframework') err('manifest.pack.branch must be gameframework');
  if (!Array.isArray(manifest.assets)) {
    console.error('FAIL: manifest.assets is not an array');
    process.exit(1);
  }
  if (manifest.limits == null) err('manifest.limits missing');
  else {
    for (const [k, v] of Object.entries(EXPECTED_LIMITS)) {
      if (!deepEqual(manifest.limits[k], v)) err(`manifest.limits.${k} ${JSON.stringify(manifest.limits[k])} != expected ${JSON.stringify(v)}`);
    }
  }
  if (manifest.conventions?.origin == null) err('manifest.conventions.origin missing');
  if (manifest.conventions?.units !== 'metres') err('manifest.conventions.units must be metres');
  if (!String(manifest.conventions?.up ?? '').includes('+Y')) err('manifest.conventions.up must document +Y');

  const limits = { ...EXPECTED_LIMITS };
  if (manifest.limits && typeof manifest.limits.maxTrianglesPerAsset === 'number' && manifest.limits.maxTrianglesPerAsset !== EXPECTED_LIMITS.maxTrianglesPerAsset) {
    err('manifest.limits.maxTrianglesPerAsset was loosened');
  }
  if (manifest.limits && typeof manifest.limits.maxBytesPerAsset === 'number' && manifest.limits.maxBytesPerAsset !== EXPECTED_LIMITS.maxBytesPerAsset) {
    err('manifest.limits.maxBytesPerAsset was loosened');
  }

  // Required / optional lists.
  const requiredList = manifest.pack?.required ?? [];
  if (!deepEqual(requiredList, REQUIRED)) err(`manifest.pack.required ${JSON.stringify(requiredList)} != ${JSON.stringify(REQUIRED)}`);
  for (const id of REQUIRED) {
    if (!manifest.assets.some((a) => a.id === id)) err(`required asset missing from manifest: ${id}`);
  }

  const ids = new Set();
  const files = new Set();
  const results = [];
  for (const asset of manifest.assets) {
    const label = asset.id ?? '<missing id>';
    if (typeof asset.id !== 'string' || !asset.id) {
      err('asset with missing id');
      continue;
    }
    if (ids.has(asset.id)) err(`duplicate asset id: ${asset.id}`);
    ids.add(asset.id);
    if (!RULES[asset.id]) err(`${label}: not a known pack asset id`);
    if (asset.file !== `${asset.id}.glb`) err(`${label}: file must be "${asset.id}.glb"`);
    if (files.has(asset.file)) err(`${label}: duplicate file ${asset.file}`);
    files.add(asset.file);
    for (const key of REQUIRED_ASSET_KEYS) {
      if (asset[key] === undefined || asset[key] === null) err(`${label}: manifest missing required key "${key}"`);
    }
    for (const key of ['name', 'description', 'generator', 'licenseNote']) {
      if (typeof asset[key] !== 'string' || asset[key].length === 0) err(`${label}: ${key} must be a non-empty string`);
    }
    if (asset.original !== true) err(`${label}: original must be true`);
    if (asset.license !== 'CC0-1.0') err(`${label}: license must be CC0-1.0`);
    if (!String(asset.generator ?? '').includes('hm-nature')) err(`${label}: generator must reference scripts/world-assets/hm-nature/`);
    if (!asset.licenseNote || !/original/i.test(asset.licenseNote)) err(`${label}: licenseNote must state the work is original`);
    if (!asset.dimensions || !['width', 'height', 'depth'].every((k) => typeof asset.dimensions[k] === 'number')) {
      err(`${label}: dimensions {width,height,depth} missing or non-numeric`);
    }
    if (typeof asset.footprintRadius !== 'number' || asset.footprintRadius <= 0) err(`${label}: footprintRadius missing/invalid`);
    if (!asset.bounds || !Array.isArray(asset.bounds.min) || !Array.isArray(asset.bounds.max)) err(`${label}: bounds missing`);
    if (!Array.isArray(asset.materials) || asset.materials.length === 0) err(`${label}: materials missing`);
    if (!asset.budget || !Array.isArray([asset.budget.trianglesMin, asset.budget.trianglesMax])) err(`${label}: budget missing`);
    else {
      const rule = RULES[asset.id];
      if (rule?.tris) {
        if (asset.budget.trianglesMin !== rule.tris[0] || asset.budget.trianglesMax !== rule.tris[1]) {
          err(`${label}: manifest budget ${asset.budget.trianglesMin}-${asset.budget.trianglesMax} disagrees with required ${rule.tris.join('-')}`);
        }
      }
      if (rule && asset.budget.maxBytes !== rule.maxBytes) err(`${label}: manifest budget.maxBytes disagrees with required ${rule.maxBytes}`);
    }
    const file = resolve(args.dir, asset.file);
    if (!existsSync(file)) {
      err(`${label}: file not found: ${asset.file}`);
      continue;
    }
    const result = inspectGlb(asset.id, file, asset, limits, errors);
    if (result) results.push(result);
  }

  // Every GLB on disk must be listed in the manifest.
  const onDisk = readdirSync(args.dir).filter((f) => f.endsWith('.glb')).sort();
  for (const f of onDisk) if (!files.has(f)) err(`unlisted GLB on disk: ${f}`);
  for (const f of files) if (!onDisk.includes(f)) err(`listed GLB missing on disk: ${f}`);

  // Pack totals.
  const totals = results.reduce(
    (acc, r) => {
      acc.files += 1;
      acc.triangles += r.triangles;
      acc.vertices += r.vertices;
      acc.bytes += r.bytes;
      return acc;
    },
    { files: 0, triangles: 0, vertices: 0, bytes: 0 },
  );
  if (manifest.pack?.files !== totals.files) err(`manifest.pack.files ${manifest.pack?.files} != ${totals.files}`);
  if (manifest.pack?.triangles !== totals.triangles) err(`manifest.pack.triangles ${manifest.pack?.triangles} != ${totals.triangles}`);
  if (manifest.pack?.vertices !== totals.vertices) err(`manifest.pack.vertices ${manifest.pack?.vertices} != ${totals.vertices}`);
  if (manifest.pack?.bytes !== totals.bytes) err(`manifest.pack.bytes ${manifest.pack?.bytes} != ${totals.bytes}`);
  const optionalList = manifest.pack?.optional ?? [];
  const expectedOptional = Object.keys(RULES).filter((id) => !RULES[id].required && ids.has(id));
  if (!deepEqual([...optionalList].sort(), [...expectedOptional].sort())) {
    err(`manifest.pack.optional ${JSON.stringify(optionalList)} != ${JSON.stringify(expectedOptional)}`);
  }

  // License file is part of the public pack.
  const licensePath = resolve(args.dir, 'LICENSE.txt');
  if (!existsSync(licensePath)) err('LICENSE.txt missing from pack directory');
  else if (!/CC0/i.test(readFileSync(licensePath, 'utf8'))) err('LICENSE.txt does not mention CC0');

  // Preview presence is optional; only report it.
  const previewDir = resolve(args.dir, '../previews/nature');
  const previews = existsSync(previewDir)
    ? readdirSync(previewDir).filter((f) => f.endsWith('.png')).sort()
    : [];

  // --- report ---------------------------------------------------------------
  console.log(`HM nature pack validation — ${args.dir}`);
  console.log(['asset', 'tris', 'verts', 'bytes', 'W×H×D (m)', 'minY', 'mat', 'result'].join('\t'));
  for (const r of results) {
    const assetErrors = errors.filter((e) => e.startsWith(`${r.id}.glb`));
    console.log(
      [
        r.id,
        r.triangles,
        r.vertices,
        r.bytes,
        `${r.dimensions.width.toFixed(2)}×${r.dimensions.height.toFixed(2)}×${r.dimensions.depth.toFixed(2)}`,
        r.bounds.min[1].toFixed(5),
        r.materials.length,
        assetErrors.length ? 'FAIL' : 'ok',
      ].join('\t'),
    );
  }
  console.log('');
  console.log(
    `assets=${results.length}/${manifest.assets.length} required=${REQUIRED.length} blocking=${errors.length} ` +
      `tris=${totals.triangles} bytes=${totals.bytes} previews=${previews.length ? previews.join(',') : 'none'}`,
  );
  if (errors.length) {
    console.error('\nFAILURES:');
    for (const e of errors) console.error(`  - ${e}`);
  } else {
    console.log('PASS — every GLB parses, every budget and manifest field is accurate, origin is at y=0, no textures.');
  }

  if (args.report) {
    writeFileSync(
      args.report,
      `${JSON.stringify(
        {
          generatedBy: 'scripts/world-assets/hm-nature/validate.mjs',
          dir: args.dir,
          manifest: manifestPath,
          manifestBytes: readFileSync(manifestPath).length,
          ok: errors.length === 0,
          totals,
          required: REQUIRED,
          optional: expectedOptional,
          previews,
          assets: results,
          errors,
        },
        null,
        2,
      )}\n`,
    );
    console.log(`report: ${args.report}`);
  }
  process.exit(errors.length ? 1 : 0);
}

main();
