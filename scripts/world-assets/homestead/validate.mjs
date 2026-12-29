#!/usr/bin/env node
// Validate the Homestead Props pack and write its manifest.
//
//   node scripts/world-assets/homestead/validate.mjs [--build-dir DIR]
//
// What it does
//   1. Parses every GLB listed in assets.mjs straight from its bytes (header,
//      JSON + BIN chunks, buffers/bufferViews/accessors, node transforms) and
//      reads the POSITION / NORMAL / index accessors to measure real world-space
//      bounds, verify the declared accessor min/max and count triangles/vertices.
//   2. Checks structure (single identity mesh node, embedded buffers, no
//      textures/images/UVs/normal maps), names, budgets, scale ranges, base at
//      y = 0, x/z centring, suggested collision footprint and the lantern's
//      emissive material.
//   3. Cross-checks on-disk bytes/triangles/vertices/bounds against Baku's own
//      export report when run.sh passed the build dir, and checks each PNG's
//      container + non-blank luminance statistics from Baku's render reports.
//   4. Writes gameweb/public/world-assets/homestead/manifest.json only when
//      every check passes.
//
// Exit code 0 on success, 1 on any failed check. Node 24 built-ins only.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import {
  ASSETS,
  CONFIRMATIONS,
  CONVENTIONS,
  LICENSE,
  LIMITS,
  PACK,
  PALETTE,
  PREVIEWS,
  TOOLING,
} from './assets.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const PUBLIC_DIR = resolve(REPO, 'gameweb/public/world-assets/homestead');
const MANIFEST = join(PUBLIC_DIR, 'manifest.json');

const argValue = (name, fallback = null) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const BUILD_DIR = resolve(argValue('--build-dir', '/tmp/creaton-homestead-build'));

const failures = [];
const warnings = [];
const fail = (msg) => failures.push(msg);
const warn = (msg) => warnings.push(msg);
const fmt = (n, d = 3) => Number(n.toFixed(d));
const bytesFmt = (n) => `${(n / 1024).toFixed(1)} KB`;
const inRange = (v, [lo, hi]) => v >= lo && v <= hi;
const ceil2 = (v) => Math.ceil(v * 100 - 1e-9) / 100;

// ------------------------------------------------------------- GLB parser ----

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; // row-major 4x4
const COMPONENT_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_LANES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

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
  if (Array.isArray(node.matrix) && node.matrix.length === 16) {
    const m = node.matrix; // glTF stores matrices column-major.
    return [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14], m[3], m[7], m[11], m[15]];
  }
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
  return [
    r00 * sx, r01 * sy, r02 * sz, tx,
    r10 * sx, r11 * sy, r12 * sz, ty,
    r20 * sx, r21 * sy, r22 * sz, tz,
    0, 0, 0, 1,
  ];
}

function transformPoint(m, [x, y, z]) {
  return [
    m[0] * x + m[1] * y + m[2] * z + m[3],
    m[4] * x + m[5] * y + m[6] * z + m[7],
    m[8] * x + m[9] * y + m[10] * z + m[11],
  ];
}

// Read an accessor's component values from the BIN chunk. Supports the
// component types glTF uses for geometry: FLOAT, UNSIGNED_BYTE/SHORT/INT.
function makeAccessorReader(gltf, buf, binStart, binLength) {
  const problems = [];
  return {
    problems,
    read(accessorIndex, expectedLanes) {
      const acc = gltf.accessors?.[accessorIndex];
      if (!acc) throw new Error(`accessor ${accessorIndex} missing`);
      if (acc.sparse) throw new Error(`accessor ${accessorIndex} is sparse (not supported)`);
      if (acc.bufferView === undefined) throw new Error(`accessor ${accessorIndex} has no bufferView`);
      const view = gltf.bufferViews?.[acc.bufferView];
      if (!view) throw new Error(`accessor ${accessorIndex} references missing bufferView ${acc.bufferView}`);
      if (binStart === null) throw new Error('GLB has no BIN chunk');
      const cs = COMPONENT_BYTES[acc.componentType];
      const lanes = TYPE_LANES[acc.type];
      if (!cs || !lanes) throw new Error(`accessor ${accessorIndex} has unsupported type ${acc.type}/${acc.componentType}`);
      if (expectedLanes !== undefined && lanes !== expectedLanes) {
        throw new Error(`accessor ${accessorIndex} is ${acc.type}, expected ${expectedLanes} lanes`);
      }
      const stride = view.byteStride ?? cs * lanes;
      const base = binStart + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
      const out = new Array(acc.count * lanes);
      for (let i = 0; i < acc.count; i++) {
        for (let l = 0; l < lanes; l++) {
          const at = base + i * stride + l * cs;
          if (at + cs > binStart + binLength) throw new Error(`accessor ${accessorIndex} overruns BIN chunk`);
          let v;
          if (acc.componentType === 5126) v = buf.readFloatLE(at);
          else if (acc.componentType === 5125) v = buf.readUInt32LE(at);
          else if (acc.componentType === 5123) v = buf.readUInt16LE(at);
          else if (acc.componentType === 5121) v = buf.readUInt8(at);
          else if (acc.componentType === 5122) v = buf.readInt16LE(at);
          else v = buf.readInt8(at);
          out[i * lanes + l] = v;
        }
      }
      return out;
    },
    readVec3(accessorIndex) {
      const flat = this.read(accessorIndex, 3);
      const out = new Array(flat.length / 3);
      for (let i = 0; i < out.length; i++) out[i] = [flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]];
      return out;
    },
  };
}

function parseGLB(file, meta = {}) {
  const buf = readFileSync(file);
  const out = {
    file, bytes: buf.length, problems: [], warnings: [], nodes: [], meshNodes: [], nodeNames: [],
    materials: [], extensionsUsed: [], extensionsRequired: [], materialUsage: {},
  };

  if (buf.length < 20) {
    out.problems.push('file shorter than a GLB header');
    return out;
  }
  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  const declaredLength = buf.readUInt32LE(8);
  out.magicOk = magic === GLB_MAGIC;
  out.version = version;
  out.declaredLength = declaredLength;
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
      if (binStart !== null) out.problems.push('more than one BIN chunk');
      binLength += chunkLength;
      if (binStart === null) binStart = offset + 8;
    } else {
      out.problems.push(`unexpected GLB chunk type ${chunkTypes[chunkTypes.length - 1]}`);
    }
    offset += 8 + chunkLength;
  }
  out.chunkTypes = chunkTypes;
  out.binBytes = binLength;
  out.binStart = binStart;
  if (offset !== buf.length) out.problems.push('chunks do not end exactly at end of file');
  if (!json) {
    out.problems.push('no JSON chunk');
    return out;
  }
  const gltf = json;
  out.json = gltf;

  const asset = gltf.asset ?? {};
  out.gltfVersion = asset.version ?? null;
  out.gltfGenerator = asset.generator ?? null;
  if (asset.version !== '2.0') out.problems.push(`asset.version is ${asset.version}, expected 2.0`);
  if (!/Khronos glTF Blender I\/O|Baku/i.test(asset.generator ?? '')) {
    out.problems.push(`asset.generator is "${asset.generator}", expected the Blender/Baku glTF exporter`);
  }
  if (typeof asset.copyright === 'string' && asset.copyright.length) out.copyright = asset.copyright;

  const accessors = gltf.accessors ?? [];
  const meshes = gltf.meshes ?? [];
  const nodes = gltf.nodes ?? [];
  const materials = gltf.materials ?? [];
  const bufferViews = gltf.bufferViews ?? [];
  const buffers = gltf.buffers ?? [];
  out.counts = {
    nodes: nodes.length,
    meshNodes: 0,
    meshes: meshes.length,
    primitives: 0,
    materials: materials.length,
    accessors: accessors.length,
    bufferViews: bufferViews.length,
    buffers: buffers.length,
    textures: (gltf.textures ?? []).length,
    images: (gltf.images ?? []).length,
    samplers: (gltf.samplers ?? []).length,
    animations: (gltf.animations ?? []).length,
    skins: (gltf.skins ?? []).length,
    cameras: (gltf.cameras ?? []).length,
    scenes: (gltf.scenes ?? []).length,
  };
  out.extensionsUsed = [...(gltf.extensionsUsed ?? [])];
  out.extensionsRequired = [...(gltf.extensionsRequired ?? [])];

  // --- containers / buffers ------------------------------------------------
  if (chunkTypes[0] !== 'JSON' || chunkTypes[1] !== 'BIN' || chunkTypes.length !== 2) {
    out.problems.push(`GLB chunks are [${chunkTypes.join(', ')}], expected [JSON, BIN]`);
  }
  if (buffers.length !== 1) out.problems.push(`expected exactly 1 embedded buffer, found ${buffers.length}`);
  for (const [i, buffer] of buffers.entries()) {
    if (buffer.uri !== undefined) out.problems.push(`buffer ${i} has a uri (asset is not self-contained)`);
    if (i === 0 && binLength > 0) {
      if (!(buffer.byteLength <= binLength)) out.problems.push('buffer byteLength exceeds BIN chunk');
      if (binLength - buffer.byteLength > 3) out.problems.push('BIN chunk has more than 3 pad bytes beyond buffer byteLength');
    }
  }
  for (const [i, view] of bufferViews.entries()) {
    const bo = view.byteOffset ?? 0;
    if (bo + view.byteLength > (buffers[0]?.byteLength ?? 0)) out.problems.push(`bufferView ${i} overruns the embedded buffer`);
  }
  for (const [i, acc] of accessors.entries()) {
    if (acc.bufferView === undefined) {
      if (acc.count > 0) out.problems.push(`accessor ${i} has no bufferView`);
      continue;
    }
    const view = bufferViews[acc.bufferView];
    if (!view) {
      out.problems.push(`accessor ${i} references missing bufferView ${acc.bufferView}`);
      continue;
    }
    const cs = COMPONENT_BYTES[acc.componentType];
    const lanes = TYPE_LANES[acc.type];
    if (!cs || !lanes) {
      out.problems.push(`accessor ${i} has unsupported type ${acc.type}/${acc.componentType}`);
      continue;
    }
    const stride = view.byteStride ?? cs * lanes;
    if (stride < cs * lanes) out.problems.push(`accessor ${i} byteStride ${stride} is smaller than its element size`);
    const end = (acc.byteOffset ?? 0) + Math.max(0, acc.count - 1) * stride + cs * lanes;
    if (end > view.byteLength) out.problems.push(`accessor ${i} overruns bufferView ${acc.bufferView}`);
  }

  // --- texture / attribute policy ------------------------------------------
  if (out.counts.textures || out.counts.images || out.counts.samplers) {
    out.problems.push(`contains textures/images/samplers (${out.counts.textures}/${out.counts.images}/${out.counts.samplers}); the pack is untextured`);
  }
  if (out.counts.animations || out.counts.skins) out.problems.push('static props must not contain animations or skins');
  if (out.counts.cameras) out.problems.push('GLB must not contain cameras');
  for (const ext of out.extensionsUsed) {
    if (!LIMITS.allowedExtensions.includes(ext)) out.problems.push(`unexpected extension in extensionsUsed: ${ext}`);
  }
  for (const ext of out.extensionsRequired) {
    out.problems.push(`extensionsRequired must be empty (found ${ext}); the props must load without optional extensions`);
  }

  // --- materials ------------------------------------------------------------
  const materialNames = new Set();
  let emissiveMaterialCount = 0;
  for (const [i, mat] of materials.entries()) {
    const name = mat.name ?? '';
    if (!name) out.problems.push(`material ${i} has no name`);
    if (materialNames.has(name)) out.problems.push(`duplicate material name "${name}"`);
    materialNames.add(name);
    if (name && !name.startsWith('Homestead')) out.problems.push(`material "${name}" is not a pack material (expected a "Homestead*" name)`);
    if (/^Prev/.test(name)) out.problems.push(`preview-only material "${name}" leaked into the GLB`);
    const pbr = mat.pbrMetallicRoughness;
    if (!pbr || !Array.isArray(pbr.baseColorFactor) || pbr.baseColorFactor.length !== 4) {
      out.problems.push(`material "${name}" has no RGBA baseColorFactor`);
    } else {
      for (const c of pbr.baseColorFactor) {
        if (!(c >= 0 && c <= 1)) out.problems.push(`material "${name}" has a baseColorFactor component outside 0..1`);
      }
    }
    if (!mat.doubleSided) warn(`${file}: material "${name}" is single-sided (shared builder sets doubleSided=true)`);
    for (const tex of ['baseColorTexture', 'metallicRoughnessTexture']) {
      if (pbr && pbr[tex]) out.problems.push(`material "${name}" references ${tex}`);
    }
    for (const tex of ['normalTexture', 'occlusionTexture', 'emissiveTexture']) {
      if (mat[tex]) out.problems.push(`material "${name}" references ${tex}`);
    }
    for (const key of Object.keys(mat.extensions ?? {})) {
      if (!LIMITS.allowedExtensions.includes(key)) out.problems.push(`material "${name}" uses unsupported extension ${key}`);
    }
    const ef = mat.emissiveFactor;
    const emissive = (Array.isArray(ef) && ef.some((v) => v > 0)) || (mat.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 0) > 0;
    if (emissive) emissiveMaterialCount += 1;
    out.materials.push({
      name,
      baseColorFactor: pbr?.baseColorFactor?.map((v) => fmt(v, 4)) ?? null,
      metallic: fmt(pbr?.metallicFactor ?? 1, 3),
      roughness: fmt(pbr?.roughnessFactor ?? 1, 3),
      doubleSided: mat.doubleSided === true,
      emissive,
      emissiveFactor: Array.isArray(ef) ? ef.map((v) => fmt(v, 4)) : null,
      emissiveStrength: mat.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? null,
      extensions: Object.keys(mat.extensions ?? {}),
    });
  }
  out.emissiveMaterialCount = emissiveMaterialCount;

  // --- scene graph + geometry ----------------------------------------------
  const dupNames = nodes.map((n) => n.name).filter((n, i, a) => n && a.indexOf(n) !== i);
  if (dupNames.length) out.problems.push(`duplicate node name(s): ${[...new Set(dupNames)].join(', ')}`);
  if ((gltf.scenes ?? []).length !== 1) out.problems.push(`expected exactly 1 scene, found ${(gltf.scenes ?? []).length}`);
  const scene = (gltf.scenes ?? [])[gltf.scene ?? 0];
  if (!scene) {
    out.problems.push('no default scene');
    return out;
  }
  if (meta.object) {
    if (nodes.length !== 1) out.problems.push(`expected exactly 1 node ("${meta.object}"), found ${nodes.length}`);
    if ((scene.nodes ?? []).length !== 1) out.problems.push(`default scene must have exactly 1 root node, found ${(scene.nodes ?? []).length}`);
    if (meshes.length !== 1) out.problems.push(`expected exactly 1 mesh, found ${meshes.length}`);
    if (nodes[0] && nodes[0].name !== meta.object) out.problems.push(`node 0 is "${nodes[0].name}", expected "${meta.object}"`);
    if (nodes[0] && (nodes[0].children ?? []).length) out.problems.push('asset node must not have children');
    if (nodes[0] && nodes[0].camera !== undefined) out.problems.push('asset node must not be a camera');
    if (scene.nodes?.[0] !== 0) out.problems.push('default scene does not point at node 0');
    if (nodes[0] && nodes[0].mesh !== 0) out.problems.push('node 0 does not reference mesh 0');
  }

  const reader = makeAccessorReader(gltf, buf, binStart, binLength);
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let triangles = 0;
  let vertices = 0;
  let hasNormals = true;
  const visited = new Set();

  function visitNode(index, parentMatrix) {
    if (visited.has(index)) {
      out.problems.push(`node ${index} is visited twice (cycle or shared child)`);
      return;
    }
    visited.add(index);
    const node = nodes[index];
    if (!node) return;
    out.nodeNames.push(node.name ?? `node${index}`);
    const world = mul4(parentMatrix, nodeLocalMatrix(node));
    const isIdentity = world.every((v, i) => Math.abs(v - IDENTITY[i]) <= 1e-6);
    if (node.mesh !== undefined) {
      const mesh = meshes[node.mesh];
      out.counts.meshNodes += 1;
      out.meshNodes.push({ name: node.name ?? `node${index}`, mesh: mesh?.name ?? null, identity: isIdentity });
      if (!isIdentity) out.problems.push(`mesh node "${node.name}" has a non-identity transform (expected identity; scale/rotation live in the mesh)`);
      if (!mesh) {
        out.problems.push(`node "${node.name}" references missing mesh ${node.mesh}`);
        return;
      }
      for (const [pi, prim] of (mesh.primitives ?? []).entries()) {
        out.counts.primitives += 1;
        const label = `mesh "${mesh.name}" primitive ${pi}`;
        const mode = prim.mode === undefined ? 4 : prim.mode;
        if (mode !== 4) {
          out.problems.push(`${label}: mode ${mode} (only TRIANGLES/4 is supported)`);
          continue;
        }
        const attrKeys = Object.keys(prim.attributes ?? {});
        for (const key of attrKeys) {
          if (!['POSITION', 'NORMAL'].includes(key)) {
            out.problems.push(`${label}: unexpected vertex attribute ${key} (no UVs, tangents, colours or skin weights are allowed)`);
          }
        }
        if (prim.attributes?.POSITION === undefined) {
          out.problems.push(`${label}: no POSITION accessor`);
          continue;
        }
        if (prim.attributes?.NORMAL === undefined) {
          out.problems.push(`${label}: no NORMAL accessor`);
          hasNormals = false;
        }
        if (prim.targets?.length) out.problems.push(`${label}: morph targets are not supported`);
        if (prim.material === undefined) {
          out.problems.push(`${label}: has no material`);
        } else if (!materials[prim.material]) {
          out.problems.push(`${label}: references missing material ${prim.material}`);
        } else {
          const mn = materials[prim.material].name;
          out.materialUsage[mn] = (out.materialUsage[mn] ?? 0) + 1;
        }

        let positions;
        let normals = null;
        try {
          positions = reader.readVec3(prim.attributes.POSITION);
          if (prim.attributes.NORMAL !== undefined) normals = reader.readVec3(prim.attributes.NORMAL);
        } catch (e) {
          out.problems.push(`${label}: ${e.message}`);
          continue;
        }
        const posAcc = accessors[prim.attributes.POSITION];
        if (!Array.isArray(posAcc.min) || !Array.isArray(posAcc.max) || posAcc.min.length !== 3 || posAcc.max.length !== 3) {
          out.problems.push(`${label}: POSITION accessor lacks min/max[3]`);
          continue;
        }
        // Verify the declared accessor bounds against the actual vertex data.
        const actual = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
        for (const p of positions) {
          for (let a = 0; a < 3; a++) {
            if (!Number.isFinite(p[a])) out.problems.push(`${label}: non-finite POSITION component`);
            if (p[a] < actual.min[a]) actual.min[a] = p[a];
            if (p[a] > actual.max[a]) actual.max[a] = p[a];
          }
        }
        for (let a = 0; a < 3; a++) {
          if (Math.abs(actual.min[a] - posAcc.min[a]) > 1e-4) out.problems.push(`${label}: POSITION min[${a}] ${posAcc.min[a]} != data ${fmt(actual.min[a], 5)}`);
          if (Math.abs(actual.max[a] - posAcc.max[a]) > 1e-4) out.problems.push(`${label}: POSITION max[${a}] ${posAcc.max[a]} != data ${fmt(actual.max[a], 5)}`);
        }
        if (normals) {
          if (normals.length !== positions.length) out.problems.push(`${label}: NORMAL count ${normals.length} != POSITION count ${positions.length}`);
          let badNormals = 0;
          let finiteNormals = true;
          for (const n of normals) {
            const len = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
            if (!Number.isFinite(len)) finiteNormals = false;
            else if (Math.abs(len - 1) > 0.02) badNormals += 1;
          }
          if (!finiteNormals) out.problems.push(`${label}: non-finite NORMAL component`);
          if (badNormals) out.problems.push(`${label}: ${badNormals} NORMAL vector(s) are not unit length`);
        }

        let primTriangles;
        let primIndices = null;
        try {
          if (prim.indices !== undefined) {
            const idx = reader.read(prim.indices);
            if (idx.length % 3 !== 0) out.problems.push(`${label}: index count ${idx.length} is not a multiple of 3`);
            let bad = 0;
            for (const i of idx) {
              if (!Number.isInteger(i) || i < 0 || i >= positions.length) bad += 1;
            }
            if (bad) out.problems.push(`${label}: ${bad} index/indices out of range 0..${positions.length - 1}`);
            primTriangles = Math.floor(idx.length / 3);
            primIndices = idx;
          } else {
            if (positions.length % 3 !== 0) out.problems.push(`${label}: non-indexed POSITION count ${positions.length} is not a multiple of 3`);
            primTriangles = Math.floor(positions.length / 3);
          }
        } catch (e) {
          out.problems.push(`${label}: ${e.message}`);
          continue;
        }
        triangles += primTriangles;
        vertices += positions.length;

        // World-space bounds from every actual vertex (transforms are identity
        // for this pack, but the walk stays correct for any node hierarchy).
        for (const p of positions) {
          const [x, y, z] = transformPoint(world, p);
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (z < minZ) minZ = z;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
          if (z > maxZ) maxZ = z;
        }
      }
    }
    for (const child of node.children ?? []) visitNode(child, world);
  }

  for (const root of scene.nodes ?? []) visitNode(root, IDENTITY);
  if (visited.size !== nodes.length) out.problems.push(`${nodes.length - visited.size} node(s) are not reachable from the default scene`);
  for (const mn of Object.keys(out.materialUsage)) {
    if (!materialNames.has(mn)) out.problems.push(`material "${mn}" is used but not defined`);
  }

  out.triangles = triangles;
  out.vertices = vertices;
  out.hasNormals = hasNormals;
  out.bounds = {
    min: [minX, minY, minZ].map((v) => fmt(v, 4)),
    max: [maxX, maxY, maxZ].map((v) => fmt(v, 4)),
    size: [maxX - minX, maxY - minY, maxZ - minZ].map((v) => fmt(v, 4)),
  };
  out.centerXZ = { x: fmt(minX + (maxX - minX) / 2, 4), z: fmt(minZ + (maxZ - minZ) / 2, 4) };
  out.footprintRadius = fmt(Math.max(Math.abs(minX), Math.abs(maxX), Math.abs(minZ), Math.abs(maxZ)), 4);
  return out;
}

// ------------------------------------------------------------- PNG checks ----

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function parsePNG(file) {
  const buf = readFileSync(file);
  const out = { file, bytes: buf.length, problems: [], chunks: [] };
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_MAGIC)) {
    out.problems.push('not a PNG (bad signature)');
    return out;
  }
  let offset = 8;
  let sawIhdr = false;
  let sawIdat = false;
  let sawIend = false;
  let crcChecked = 0;
  let crcBad = 0;
  const canCrc = typeof zlib.crc32 === 'function';
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    if (offset + 12 + length > buf.length) {
      out.problems.push(`PNG chunk "${type}" extends past end of file`);
      break;
    }
    out.chunks.push(type);
    if (canCrc) {
      const expected = buf.readUInt32BE(offset + 8 + length);
      const actual = zlib.crc32(buf.subarray(offset + 4, offset + 8 + length)) >>> 0;
      crcChecked += 1;
      if (actual !== expected) crcBad += 1;
    }
    if (type === 'IHDR') {
      if (sawIhdr) out.problems.push('duplicate IHDR chunk');
      sawIhdr = true;
      if (length !== 13) out.problems.push('IHDR chunk is not 13 bytes');
      out.width = buf.readUInt32BE(offset + 8);
      out.height = buf.readUInt32BE(offset + 12);
      out.bitDepth = buf[offset + 16];
      out.colorType = buf[offset + 17];
      out.interlace = buf[offset + 20];
    } else if (type === 'IDAT') {
      sawIdat = true;
    } else if (type === 'IEND') {
      sawIend = true;
      if (length !== 0) out.problems.push('IEND chunk is not empty');
    }
    offset += 12 + length;
    if (type === 'IEND') break;
  }
  out.crcChecked = canCrc ? crcChecked : 0;
  out.crcBad = crcBad;
  if (!sawIhdr) out.problems.push('missing IHDR chunk');
  if (!sawIdat) out.problems.push('missing IDAT chunk');
  if (!sawIend) out.problems.push('missing IEND terminator');
  if (sawIend && offset !== buf.length) out.problems.push('data follows the IEND chunk');
  if (out.chunks[0] !== 'IHDR') out.problems.push('first PNG chunk is not IHDR');
  if (crcBad) out.problems.push(`${crcBad} PNG chunk CRC mismatch(es)`);
  if (out.bitDepth !== 8) out.problems.push(`bit depth ${out.bitDepth}, expected 8`);
  if (![2, 6].includes(out.colorType)) out.problems.push(`colour type ${out.colorType}, expected RGB(2) or RGBA(6)`);
  if (out.interlace !== 0) out.problems.push('interlaced PNG is not expected');
  if (buf.length < 10_000) out.problems.push('PNG suspiciously small');
  out.crcAvailable = canCrc;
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
  const parts = String(path).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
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

const REPORT_NAMES = [...new Set([...ASSETS.map((a) => `${a.id}.json`), ...PREVIEWS.map((p) => p.report).filter(Boolean)])];
const reportsFound = REPORT_NAMES.filter((n) => report(n) !== null);
const reportsMissing = REPORT_NAMES.filter((n) => report(n) === null);
if (reportsMissing.length) {
  warn(`Baku build report(s) not found in ${BUILD_DIR}: ${reportsMissing.join(', ')} — export cross-checks and luminance stats are skipped for those steps`);
}

// ------------------------------------------------------------- GLB checks ----

const measured = [];
let crossCheckedExports = 0;
let crossCheckMismatches = 0;
for (const asset of ASSETS) {
  const file = join(PUBLIC_DIR, asset.file);
  if (!existsSync(file)) {
    fail(`${asset.file}: missing (expected at ${relative(REPO, file)})`);
    continue;
  }
  const glb = parseGLB(file, asset);
  for (const p of glb.problems) fail(`${asset.file}: ${p}`);
  for (const w of glb.warnings) warn(`${asset.file}: ${w}`);

  const lim = asset.limits ?? {};
  const g = glb.bounds;
  if (g) {
    const width = g.size[0];
    const height = g.size[1];
    const depth = g.size[2];
    if (lim.width && !inRange(width, lim.width)) fail(`${asset.file}: width ${width} m outside expected ${lim.width.join('–')} m`);
    if (lim.height && !inRange(height, lim.height)) fail(`${asset.file}: height ${height} m outside expected ${lim.height.join('–')} m`);
    if (lim.depth && !inRange(depth, lim.depth)) fail(`${asset.file}: depth ${depth} m outside expected ${lim.depth.join('–')} m`);
    if (lim.footprintRadius && !inRange(glb.footprintRadius, lim.footprintRadius)) {
      fail(`${asset.file}: footprint radius ${glb.footprintRadius} m outside expected ${lim.footprintRadius.join('–')} m (diameter ${fmt(glb.footprintRadius * 2, 2)} m)`);
    }
    if (lim.minY !== undefined && Math.abs(g.min[1]) > lim.minY) {
      fail(`${asset.file}: base is not at y=0 (min y = ${g.min[1]} m, tolerance ${lim.minY} m)`);
    }
    if (lim.centerXZ !== undefined) {
      if (Math.abs(glb.centerXZ.x) > lim.centerXZ) fail(`${asset.file}: bounds centre x = ${glb.centerXZ.x} m, outside ±${lim.centerXZ} m`);
      if (Math.abs(glb.centerXZ.z) > lim.centerXZ) fail(`${asset.file}: bounds centre z = ${glb.centerXZ.z} m, outside ±${lim.centerXZ} m`);
    }
  }

  // Pack-wide budgets and per-asset budgets.
  if (lim.triangles && !inRange(glb.triangles, lim.triangles)) fail(`${asset.file}: ${glb.triangles} triangles outside expected ${lim.triangles.join('–')}`);
  if (!inRange(glb.triangles, LIMITS.triangles)) fail(`${asset.file}: ${glb.triangles} triangles outside pack budget ${LIMITS.triangles.join('–')}`);
  if (lim.bytes && !inRange(glb.bytes, lim.bytes)) fail(`${asset.file}: ${bytesFmt(glb.bytes)} outside expected ${lim.bytes.map(bytesFmt).join('–')}`);
  if (!inRange(glb.bytes, LIMITS.bytes)) fail(`${asset.file}: ${bytesFmt(glb.bytes)} outside pack budget (< 500 KB)`);
  if (lim.materials && !inRange(glb.counts?.materials ?? 0, lim.materials)) fail(`${asset.file}: ${glb.counts?.materials ?? 0} materials outside expected ${lim.materials.join('–')}`);
  if (!inRange(glb.counts?.materials ?? 0, LIMITS.materials)) fail(`${asset.file}: ${glb.counts?.materials ?? 0} materials outside pack budget ${LIMITS.materials.join('–')}`);

  // Emissive policy: only the lantern head glows.
  if (asset.id === 'lantern') {
    if ((glb.emissiveMaterialCount ?? 0) < 1) fail(`${asset.file}: expected at least one emissive material for the lantern head`);
    if (!(glb.materials ?? []).some((m) => m.name === 'HomesteadLanternGlow' && m.emissive)) {
      fail(`${asset.file}: "HomesteadLanternGlow" is missing or not emissive`);
    }
  } else if ((glb.emissiveMaterialCount ?? 0) > 0) {
    fail(`${asset.file}: unexpected emissive material(s) (only the lantern should glow)`);
  }

  // Cross-check against Baku's just-written export report (when available).
  const rep = report(`${asset.id}.json`);
  if (rep) {
    const exp = rep?.result?.export;
    if (!exp) {
      fail(`${asset.file}: Baku report ${asset.id}.json has no result.export`);
      crossCheckMismatches += 1;
    } else {
      crossCheckedExports += 1;
      let ok = true;
      if (exp.path && exp.path.split('/').pop() !== asset.file) {
        ok = false;
        fail(`${asset.file}: Baku export path ${exp.path} does not match`);
      }
      if (exp.bytes !== glb.bytes) {
        ok = false;
        fail(`${asset.file}: on-disk size ${glb.bytes} != Baku export report ${exp.bytes}`);
      }
      if (exp.triangles !== glb.triangles) {
        ok = false;
        fail(`${asset.file}: parsed ${glb.triangles} triangles != Baku export report ${exp.triangles}`);
      }
      if (exp.objects !== undefined && exp.objects !== 1) {
        ok = false;
        fail(`${asset.file}: Baku report exported ${exp.objects} objects, expected 1`);
      }
      if (exp.vertices !== undefined && exp.vertices !== glb.vertices) {
        warn(`${asset.file}: parsed ${glb.vertices} vertices; Baku report says ${exp.vertices} (exporter counting may differ)`);
      }
      const bb = exp.bounds_yup;
      if (bb) {
        for (let i = 0; i < 3; i++) {
          if (Math.abs(bb.size[i] - g.size[i]) > 0.01) {
            ok = false;
            fail(`${asset.file}: bounds size axis ${i} differs from Baku export report (${g.size[i]} vs ${fmt(bb.size[i], 4)})`);
          }
          if (Math.abs(bb.min[i] - g.min[i]) > 0.01) {
            ok = false;
            fail(`${asset.file}: bounds min axis ${i} differs from Baku export report (${g.min[i]} vs ${fmt(bb.min[i], 4)})`);
          }
          if (Math.abs(bb.max[i] - g.max[i]) > 0.01) {
            ok = false;
            fail(`${asset.file}: bounds max axis ${i} differs from Baku export report (${g.max[i]} vs ${fmt(bb.max[i], 4)})`);
          }
        }
      }
      if (!ok) crossCheckMismatches += 1;
    }
  }

  // Suggested collision footprint from measured bounds.
  const halfX = g ? Math.max(Math.abs(g.min[0]), Math.abs(g.max[0])) : 0;
  const halfZ = g ? Math.max(Math.abs(g.min[2]), Math.abs(g.max[2])) : 0;
  const collision = asset.collision?.shape === 'circle'
    ? { shape: 'circle', units: 'm', radius: ceil2(Math.max(halfX, halfZ)), note: asset.collision.note }
    : { shape: 'box', units: 'm', halfExtents: { x: ceil2(halfX), z: ceil2(halfZ) }, note: asset.collision.note };

  measured.push({
    id: asset.id,
    file: asset.file,
    object: asset.object,
    category: asset.category,
    intendedUse: asset.intendedUse,
    generator: asset.generator,
    gltfGenerator: glb.gltfGenerator ?? null,
    license: asset.license,
    attribution: asset.attribution,
    preview: asset.preview,
    notes: asset.notes,
    originNote: asset.originNote,
    dimensions: {
      units: 'm',
      width: g?.size[0] ?? null,
      height: g?.size[1] ?? null,
      depth: g?.size[2] ?? null,
      axes: 'glTF world axes: X width, Y height (up), Z depth',
    },
    boundsYUp: g ?? null,
    minY: g ? g.min[1] : null,
    centerXZ: glb.centerXZ ?? null,
    footprintRadius: glb.footprintRadius ?? null,
    collision,
    triangles: glb.triangles,
    vertices: glb.vertices,
    bytes: glb.bytes,
    materials: glb.counts?.materials ?? null,
    materialNames: glb.materials.map((m) => m.name),
    materialDetails: glb.materials,
    meshes: glb.counts?.meshes ?? null,
    meshNodes: glb.counts?.meshNodes ?? null,
    nodes: glb.counts?.nodes ?? null,
    primitives: glb.counts?.primitives ?? null,
    accessors: glb.counts?.accessors ?? null,
    hasNormals: glb.hasNormals === true,
    emissiveMaterials: glb.emissiveMaterialCount ?? null,
    extensionsUsed: glb.extensionsUsed ?? [],
    gltfVersion: glb.gltfVersion,
    limits: asset.limits,
  });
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
  if (check.width !== undefined && (png.width !== check.width || png.height !== check.height)) {
    fail(`${check.file}: is ${png.width}x${png.height}, expected ${check.width}x${check.height}`);
  }
  if (check.minWidth !== undefined && (png.width < check.minWidth || png.width > check.maxWidth)) {
    fail(`${check.file}: width ${png.width} outside expected ${check.minWidth}–${check.maxWidth}px`);
  }
  if (check.minHeight !== undefined && (png.height < check.minHeight || png.height > check.maxHeight)) {
    fail(`${check.file}: height ${png.height} outside expected ${check.minHeight}–${check.maxHeight}px`);
  }

  let stats = null;
  let statsNote = null;
  if (check.report) {
    const rep = report(check.report);
    stats = getPath(rep, check.statsPath);
  }
  if (stats) {
    if (stats.is_blank !== false) fail(`${check.file}: Baku reports a blank image`);
    if (typeof stats.std_luma === 'number' && stats.std_luma < 0.05) fail(`${check.file}: std_luma ${stats.std_luma} too low (flat/empty image)`);
    if (typeof stats.mean_luma === 'number' && (stats.mean_luma < 0.15 || stats.mean_luma > 0.92)) fail(`${check.file}: mean_luma ${stats.mean_luma} outside 0.15–0.92`);
    if (typeof stats.clipped_pct === 'number' && stats.clipped_pct > 5) fail(`${check.file}: ${stats.clipped_pct}% of pixels are clipped`);
    if (stats.width !== undefined && stats.width !== png.width) fail(`${check.file}: Baku stats width ${stats.width} != PNG width ${png.width}`);
    if (stats.height !== undefined && stats.height !== png.height) fail(`${check.file}: Baku stats height ${stats.height} != PNG height ${png.height}`);
  } else {
    statsNote = 'Baku render stats unavailable (run via run.sh for full validation)';
    warn(`${check.file}: ${statsNote}`);
  }
  if (png.bytes < 30_000) warn(`${check.file}: only ${bytesFmt(png.bytes)} (unusually small for a preview)`);

  measuredPreviews.push({
    file: check.file,
    assetId: check.assetId,
    role: check.role,
    title: check.title,
    width: png.width,
    height: png.height,
    bytes: png.bytes,
    colorType: png.colorType === 2 ? 'RGB' : png.colorType === 6 ? 'RGBA' : `type ${png.colorType}`,
    pngCrcChecked: png.crcAvailable,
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

// ------------------------------------------------------ stray-file check -----

const expectedFiles = new Set(['manifest.json', ...ASSETS.map((a) => a.file), ...PREVIEWS.map((p) => p.file)]);
const stray = [];
if (existsSync(PUBLIC_DIR)) {
  (function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (!expectedFiles.has(relative(PUBLIC_DIR, full).split('\\').join('/'))) stray.push(relative(PUBLIC_DIR, full).split('\\').join('/'));
    }
  })(PUBLIC_DIR);
}
if (stray.length) warn(`unexpected file(s) in the homestead folder (not listed in the manifest): ${stray.join(', ')}`);

// ---------------------------------------------------------------- manifest ---

let bakuVersion = null;
try {
  const v = execFileSync('ba', ['--version'], { encoding: 'utf8', timeout: 15_000 }).trim();
  bakuVersion = /^ba\s+([^\s]+)/.exec(v)?.[1] ?? v;
} catch {
  // Baku is not required just to validate files.
}

const totals = measured.reduce(
  (acc, a) => {
    acc.files += 1;
    acc.bytes += a.bytes;
    acc.triangles += a.triangles;
    acc.vertices += a.vertices;
    return acc;
  },
  { files: 0, bytes: 0, triangles: 0, vertices: 0 },
);

const contactSheetCheck = PREVIEWS.find((p) => p.role === 'overview contact sheet');

const manifest = {
  schema: PACK.schema,
  pack: {
    id: PACK.id,
    branch: PACK.branch,
    title: PACK.title,
    summary: PACK.summary,
    generatorScripts: PACK.generatorScripts,
    assetsDir: PACK.assetsDir,
    previewsDir: PACK.previewsDir,
  },
  tooling: {
    name: TOOLING.name,
    version: bakuVersion ?? TOOLING.testedVersion,
    testedVersion: TOOLING.testedVersion,
    install: TOOLING.install,
    runtime: TOOLING.runtime,
    language: TOOLING.language,
    source: TOOLING.source,
    license: TOOLING.license,
    render: TOOLING.renderSettings,
    ...(TOOLING.externalValidation ? { externalValidation: TOOLING.externalValidation } : {}),
  },
  license: LICENSE,
  conventions: CONVENTIONS,
  palette: PALETTE,
  confirmations: CONFIRMATIONS,
  budgets: {
    ...LIMITS,
    perAssetScale: Object.fromEntries(ASSETS.map((a) => [a.id, {
      width: a.limits.width,
      height: a.limits.height,
      depth: a.limits.depth,
      ...(a.limits.footprintRadius ? { footprintRadius: a.limits.footprintRadius } : {}),
    }])),
  },
  assets: measured,
  previews: measuredPreviews,
  ...(contactSheetCheck
    ? {
        contactSheet: {
          file: contactSheetCheck.file,
          master: 'previews/well.png, previews/bench.png, previews/lantern.png, previews/fence.png',
          layout: '4 tiles in a 2x2 grid, 800x600 each, gutter 12, with title and labels',
          generatedWith: 'Baku render.contact_sheet (--detail true)',
        },
      }
    : {}),
  totals: {
    glbFiles: totals.files,
    glbBytes: totals.bytes,
    triangles: totals.triangles,
    vertices: totals.vertices,
    previews: measuredPreviews.length,
    ...(contactSheetCheck ? { contactSheetIncluded: measuredPreviews.some((p) => p.file === contactSheetCheck.file) } : {}),
  },
  validation: {
    writtenBy: 'scripts/world-assets/homestead/validate.mjs (run via scripts/world-assets/homestead/run.sh)',
    checks: [
      'GLB magic "glTF", container version 2, header length matches file size, exactly [JSON, BIN] chunks ending at EOF, asset.version 2.0, Blender/Baku exporter generator',
      'single embedded buffer with no uri; bufferViews/accessors in bounds; POSITION accessor min/max re-verified against the raw vertex data; NORMAL vectors unit length; indices in range and a multiple of 3',
      'exactly one node / one mesh / one identity-transform mesh node with the expected name, no children, no cameras, no animations, no skins, no morph targets',
      'embedded buffer only; no textures, images, samplers, UV sets (TEXCOORD_0), tangents or vertex colours; no normal/occlusion/emissive textures; Principled materials with named RGBA baseColorFactor and allowed extensions only',
      'no required glTF extensions; only KHR_materials_specular and KHR_materials_emissive_strength may be declared (lantern glass emission)',
      'world-space bounds measured from every transformed POSITION; scale ranges, base at y=0, x/z centring, footprint radius, triangle/material/file-size budgets, pack-wide triangle and < 500 KB budgets',
      'emissive policy: only the lantern has an emissive material ("HomesteadLanternGlow"); every other material is non-emissive',
      'suggested collision footprint derived from measured bounds (circle radius for well/lantern; box half extents for bench/fence)',
      'Baku export reports cross-checked for bytes, triangles, object count and bounds min/max/size when the build dir is present',
      'preview PNGs: signature, chunk walk, IHDR dimensions, CRC32 of every chunk, IEND at EOF, 1024x768, and Baku non-blank luminance statistics (is_blank=false, std_luma >= 0.05, 0.15 <= mean_luma <= 0.92, clipped <= 5%)',
      'manifest written only if every check passes; no timestamps, so rebuilds do not churn the file',
    ],
    bakuReports: {
      found: reportsFound,
      missing: reportsMissing,
      note: 'Baku reports live in the build dir (default /tmp/creaton-homestead-build), not in git',
    },
    bakuExportCrossCheck: {
      reportsAvailable: crossCheckedExports,
      mismatches: crossCheckMismatches,
      note: crossCheckedExports > 0 ? 'on-disk bytes, triangles and bounds matched the Baku export reports from the same run' : 'skipped: no Baku export reports in the build dir',
    },
    externalGltfValidator: TOOLING.externalValidation ?? 'Not run by run.sh; see README "Optional extra validation".',
    result: failures.length === 0 ? 'pass' : 'fail',
  },
};

if (failures.length === 0) {
  mkdirSync(PUBLIC_DIR, { recursive: true });
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
}

// ----------------------------------------------------------------- report ----

console.log('');
console.log('Homestead props — validation');
console.log('  repo:      ' + REPO);
console.log('  Baku:      ' + (bakuVersion ?? 'not on PATH (using testedVersion ' + TOOLING.testedVersion + ')'));
console.log('  reports:   ' + (reportsFound.length ? reportsFound.join(', ') : 'none') + ' from ' + BUILD_DIR);
console.log('');
console.log('  ' + 'ASSET'.padEnd(10) + ' ' + 'FILE'.padEnd(12) + ' ' + 'W x H x D (m)'.padEnd(22) + ' ' + 'MIN Y'.padStart(7) + ' ' + 'TRIS'.padStart(6) + ' ' + 'VERTS'.padStart(6) + ' ' + 'MATS'.padStart(5) + ' ' + 'BYTES'.padStart(9) + '  CENTRE X/Z');
for (const a of measured) {
  const d = a.dimensions;
  console.log(
    '  ' +
      a.id.padEnd(10) + ' ' +
      a.file.padEnd(12) + ' ' +
      `${d.width.toFixed(3)} x ${d.height.toFixed(3)} x ${d.depth.toFixed(3)}`.padEnd(22) + ' ' +
      String(a.minY).padStart(7) + ' ' +
      String(a.triangles).padStart(6) + ' ' +
      String(a.vertices).padStart(6) + ' ' +
      String(a.materials).padStart(5) + ' ' +
      bytesFmt(a.bytes).padStart(9) + '  ' +
      `${a.centerXZ.x.toFixed(3)} / ${a.centerXZ.z.toFixed(3)}`,
  );
}
console.log('');
console.log('  ' + 'COLLISION FOOTPRINT (suggested)');
for (const a of measured) {
  const c = a.collision;
  const desc = c.shape === 'circle' ? `circle radius ${c.radius.toFixed(2)} m (diameter ${(c.radius * 2).toFixed(2)} m)` : `box half extents x ${c.halfExtents.x.toFixed(2)} m, z ${c.halfExtents.z.toFixed(2)} m`;
  console.log('  ' + a.id.padEnd(10) + ' ' + desc);
}
console.log('');
console.log('  ' + 'PREVIEW'.padEnd(32) + ' ' + 'SIZE'.padEnd(11) + ' ' + 'BYTES'.padStart(9) + '  LUMINANCE (mean / std / clipped%)');
for (const p of measuredPreviews) {
  const lum = p.luminance ? `${p.luminance.mean} / ${p.luminance.std} / ${p.luminance.clippedPct}%` : 'n/a';
  console.log('  ' + p.file.padEnd(32) + ' ' + `${p.width}x${p.height}`.padEnd(11) + ' ' + bytesFmt(p.bytes).padStart(9) + '  ' + lum);
}
console.log('');
for (const w of warnings) console.log('  warning: ' + w);
for (const f of failures) console.log('  FAIL: ' + f);
console.log('');
if (failures.length) {
  console.log(`FAILED — ${failures.length} check(s) failed; manifest was not written.`);
  process.exit(1);
}
console.log(`OK — ${measured.length} GLBs (${totals.triangles} triangles, ${bytesFmt(totals.bytes)}), ${measuredPreviews.length} previews.`);
console.log(`manifest: ${relative(REPO, MANIFEST)}`);
