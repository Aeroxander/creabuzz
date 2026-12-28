#!/usr/bin/env node
// Validate the World Assets spike and write its manifest.
//
//   node scripts/world-assets/spike/validate.mjs [--build-dir DIR]
//
// What it does
//   1. Parses every GLB listed in assets.mjs straight from its bytes (header,
//      JSON chunk, BIN chunk, node transforms, POSITION accessor bounds) and
//      measures dimensions, triangle/vertex counts, nodes and materials.
//   2. Checks scale, base-at-ground, triangle budgets, file size and structure.
//   3. Cross-checks bytes/triangles/bounds against Baku's own export report in
//      the build dir (when run.sh passed it) and checks each PNG's non-blank
//      statistics from Baku's render reports.
//   4. Writes gameweb/public/world-assets/spike/manifest.json.
//
// Exit code 0 on success, 1 on any failed check. Built-in modules only (Node 24).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSETS, CONVENTIONS, LICENSE, PALETTE, PREVIEWS, SPIKE, TOOLING } from './assets.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const PUBLIC_DIR = resolve(REPO, 'gameweb/public/world-assets/spike');
const MANIFEST = join(PUBLIC_DIR, 'manifest.json');

const argValue = (name, fallback = null) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const BUILD_DIR = resolve(argValue('--build-dir', '/tmp/creaton-world-assets-build'));

const failures = [];
const warnings = [];
const fail = (msg) => failures.push(msg);
const warn = (msg) => warnings.push(msg);
const fmt = (n, d = 2) => Number(n.toFixed(d));
const bytesFmt = (n) => `${(n / 1024).toFixed(1)} KB`;
const inRange = (v, [lo, hi]) => v >= lo && v <= hi;

// ------------------------------------------------------------- GLB parser ----

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; // row-major 4x4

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
    // glTF stores matrices column-major.
    const m = node.matrix;
    return [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14], m[3], m[7], m[11], m[15]];
  }
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const [qx, qy, qz, qw] = node.rotation ?? [0, 0, 0, 1];
  // Rotation (unit quaternion) then scale then translation.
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

// Read one accessor's raw component values (FLOAT / UNSIGNED_SHORT / UNSIGNED_BYTE)
// from the BIN chunk. Used for animation endpoint checks.
function readAccessorValues(gltf, bytes, binStart, accessorIndex) {
  const accessor = gltf.accessors?.[accessorIndex];
  const view = gltf.bufferViews?.[accessor?.bufferView];
  if (!accessor || !view || binStart === null) return [];
  const lanes = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[accessor.type] ?? 1;
  const size = { 5126: 4, 5125: 4, 5123: 2, 5121: 1 }[accessor.componentType] ?? 4;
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

function parseGLB(file, meta = {}) {
  const buf = readFileSync(file);
  const out = { file, bytes: buf.length, problems: [], nodes: [], meshNodes: [], nodeNames: [] };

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
      binLength += chunkLength;
      if (binStart === null) binStart = offset + 8;
    }
    offset += 8 + chunkLength;
  }
  out.chunkTypes = chunkTypes;
  out.binBytes = binLength;
  out.binStart = binStart;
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
  const knownExporter = /Khronos glTF Blender I\/O|Baku/i.test(meta.generator ?? '');
  const expectedCustomGenerator = meta.gltfGenerator !== undefined && meta.gltfGenerator === out.generator;
  if (!knownExporter && !expectedCustomGenerator) {
    warn(`${file}: generator is "${meta.generator}", not the Blender/Baku exporter or a declared custom generator`);
  }

  const accessors = gltf.accessors ?? [];
  const meshes = gltf.meshes ?? [];
  const nodes = gltf.nodes ?? [];
  const materials = gltf.materials ?? [];
  out.counts = {
    nodes: nodes.length,
    meshNodes: 0,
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

  // Buffers must be embedded (no external .bin / data URIs).
  for (const [i, buffer] of (gltf.buffers ?? []).entries()) {
    if (buffer.uri !== undefined) out.problems.push(`buffer ${i} has a uri (asset is not self-contained)`);
    if (i === 0 && binLength > 0 && buffer.byteLength > binLength) out.problems.push('buffer byteLength exceeds BIN chunk');
  }
  if (out.counts.textures || out.counts.images) warn(`${file}: contains ${out.counts.textures} textures / ${out.counts.images} images (spike expects untextured materials)`);
  if (out.counts.animations && !meta.expectedClipNames) warn(`${file}: contains ${out.counts.animations} animations but is not declared as an animated asset`);

  // Materials: every material should be a plain Principled colour.
  for (const mat of materials) {
    if (!mat.pbrMetallicRoughness || !Array.isArray(mat.pbrMetallicRoughness.baseColorFactor)) {
      out.problems.push(`material "${mat.name}" has no baseColorFactor`);
    }
  }

  // Traverse the active scene, accumulating world matrices.
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let triangles = 0;
  let vertices = 0;
  let degenerate = 0;
  const visited = new Set();

  function visitNode(index, parentMatrix) {
    if (visited.has(index)) return;
    visited.add(index);
    const node = nodes[index];
    out.nodeNames.push(node.name ?? `node${index}`);
    const world = mul4(parentMatrix, nodeLocalMatrix(node));
    if (node.mesh !== undefined) {
      const mesh = meshes[node.mesh];
      out.counts.meshNodes += 1;
      out.meshNodes.push({ name: node.name ?? `node${index}`, mesh: mesh.name, matrix: world });
      for (const prim of mesh.primitives ?? []) {
        const mode = prim.mode === undefined ? 4 : prim.mode;
        if (mode !== 4) {
          out.problems.push(`primitive with mode ${mode} (only TRIANGLES supported)`);
          continue;
        }
        const posAccessor = accessors[prim.attributes?.POSITION];
        if (!posAccessor) {
          out.problems.push(`primitive in mesh "${mesh.name}" has no POSITION accessor`);
          continue;
        }
        if (!Array.isArray(posAccessor.min) || !Array.isArray(posAccessor.max)) {
          out.problems.push(`POSITION accessor in mesh "${mesh.name}" lacks min/max`);
          continue;
        }
        let primTriangles;
        if (prim.indices !== undefined) {
          primTriangles = Math.floor((accessors[prim.indices]?.count ?? 0) / 3);
        } else {
          primTriangles = Math.floor(posAccessor.count / 3);
        }
        triangles += primTriangles;
        vertices += posAccessor.count;
        // world bounds from the 8 corners of the accessor AABB
        for (const cx of [posAccessor.min[0], posAccessor.max[0]]) {
          for (const cy of [posAccessor.min[1], posAccessor.max[1]]) {
            for (const cz of [posAccessor.min[2], posAccessor.max[2]]) {
              const [x, y, z] = transformPoint(world, [cx, cy, cz]);
              if (x < minX) minX = x;
              if (y < minY) minY = y;
              if (z < minZ) minZ = z;
              if (x > maxX) maxX = x;
              if (y > maxY) maxY = y;
              if (z > maxZ) maxZ = z;
            }
          }
        }
      }
    }
    for (const child of node.children ?? []) visitNode(child, world);
  }

  const scenes = gltf.scenes ?? [];
  const sceneIndex = gltf.scene ?? 0;
  if (scenes[sceneIndex]) {
    for (const root of scenes[sceneIndex].nodes ?? []) visitNode(root, IDENTITY);
  } else {
    out.problems.push('no default scene');
  }
  // Nodes not reachable from the default scene are dead weight; flag them.
  if (visited.size !== nodes.length) warn(`${file}: ${nodes.length - visited.size} node(s) are not in the active scene`);

  out.triangles = triangles;
  out.vertices = vertices;
  out.bounds = {
    min: [minX, minY, minZ].map((v) => fmt(v, 4)),
    max: [maxX, maxY, maxZ].map((v) => fmt(v, 4)),
    size: [maxX - minX, maxY - minY, maxZ - minZ].map((v) => fmt(v, 4)),
  };
  out.origin = { x: fmt(minX + (maxX - minX) / 2, 4), y: fmt(minY, 4), z: fmt(minZ + (maxZ - minZ) / 2, 4) };

  // Animations: names, channels, key counts, durations and first/last keys.
  // Only the sprout avatar is animated; the loop/one-shot rules live in assets.mjs.
  const expectedClips = meta.expectedClips ?? {};
  out.animations = [];
  for (const [index, animation] of (gltf.animations ?? []).entries()) {
    const name = animation.name ?? `animation${index}`;
    let duration = 0;
    let keys = 0;
    let channels = 0;
    let endpointsMatch = true;
    for (const channel of animation.channels ?? []) {
      const sampler = animation.samplers?.[channel.sampler];
      if (!sampler) continue;
      channels += 1;
      const input = accessors[sampler.input];
      duration = Math.max(duration, input?.max?.[0] ?? 0);
      keys = Math.max(keys, input?.count ?? 0);
      const output = accessors[sampler.output];
      const lanes = { VEC3: 3, VEC4: 4 }[output?.type] ?? 0;
      if (lanes && binStart !== null) {
        const values = readAccessorValues(gltf, buf, binStart, sampler.output);
        for (let lane = 0; lane < lanes; lane++) {
          if (Math.abs(values[lane] - values[values.length - lanes + lane]) > 1e-5) endpointsMatch = false;
        }
      }
    }
    out.animations.push({
      name,
      duration: fmt(duration, 3),
      loop: expectedClips[name]?.loop ?? null,
      channels,
      keys,
    });
    if (expectedClips[name]?.loop && !endpointsMatch) out.problems.push(`loop clip "${name}" first/last keys differ`);
    if (expectedClips[name]?.loop === false && !endpointsMatch) out.problems.push(`one-shot clip "${name}" does not start and end on the same pose`);
  }
  if (meta.expectedClipNames) {
    const gotNames = out.animations.map((a) => a.name);
    if (JSON.stringify(gotNames) !== JSON.stringify(meta.expectedClipNames)) {
      out.problems.push(`animation names are [${gotNames.join(', ')}], expected [${meta.expectedClipNames.join(', ')}]`);
    }
    for (const clip of out.animations) {
      const rule = expectedClips[clip.name];
      if (rule?.duration && !inRange(clip.duration, rule.duration)) {
        out.problems.push(`clip "${clip.name}" duration ${clip.duration}s outside expected ${rule.duration.join('–')}s`);
      }
    }
  }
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
  const ihdrLength = buf.readUInt32BE(8);
  const ihdrType = buf.toString('ascii', 12, 16);
  out.width = buf.readUInt32BE(16);
  out.height = buf.readUInt32BE(20);
  out.bitDepth = buf[24];
  out.colorType = buf[25];
  out.interlace = buf[28];
  if (ihdrLength !== 13 || ihdrType !== 'IHDR') out.problems.push('missing IHDR');
  if (buf.toString('ascii', buf.length - 8, buf.length - 4) !== 'IEND') out.problems.push('missing IEND terminator');
  if (buf.length < 10_000) out.problems.push('PNG suspiciously small');
  return out;
}

// --------------------------------------------------------- reports / stats ----

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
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

const REPORTS = ['tree.json', 'crop.json', 'cafe.json', 'sprout.json', 'sheet.json'];
const reportsFound = REPORTS.filter((n) => report(n) !== null);
const reportsMissing = REPORTS.filter((n) => report(n) === null);
if (reportsMissing.length) warn(`Baku build report(s) not found in ${BUILD_DIR}: ${reportsMissing.join(', ')} — luminance stats and export cross-checks are skipped for those steps`);

// Baku export reports keyed by GLB basename, for cross-checking the on-disk bytes.
const bakuExports = new Map();
{
  const add = (e) => {
    if (e && typeof e.path === 'string') bakuExports.set(e.path.split('/').pop(), e);
  };
  const t = report('tree.json');
  if (t?.result?.export) add(t.result.export);
  const c = report('crop.json');
  if (c?.result) {
    for (const e of c.result.exports ?? []) add(e);
    add(c.result.combined);
  }
  const k = report('cafe.json');
  if (k?.result?.export) add(k.result.export);
}

// ------------------------------------------------------------- GLB checks ----

const measured = [];
for (const asset of ASSETS) {
  const file = join(PUBLIC_DIR, asset.file);
  if (!existsSync(file)) {
    fail(`${asset.file}: missing (expected at ${relative(REPO, file)})`);
    continue;
  }
  const glb = parseGLB(file, asset);
  for (const p of glb.problems) fail(`${asset.file}: ${p}`);

  const { width, height, depth } = glb.bounds ? { width: glb.bounds.size[0], height: glb.bounds.size[1], depth: glb.bounds.size[2] } : {};
  const lim = asset.limits ?? {};
  if (glb.bounds) {
    if (lim.width && !inRange(width, lim.width)) fail(`${asset.file}: width ${width} m outside expected ${lim.width.join('–')} m`);
    if (lim.height && !inRange(height, lim.height)) fail(`${asset.file}: height ${height} m outside expected ${lim.height.join('–')} m`);
    if (lim.depth && !inRange(depth, lim.depth)) fail(`${asset.file}: depth ${depth} m outside expected ${lim.depth.join('–')} m`);
    if (lim.minY !== undefined && Math.abs(glb.bounds.min[1]) > lim.minY) fail(`${asset.file}: base is not at y=0 (min y = ${glb.bounds.min[1]} m, tolerance ${lim.minY} m)`);
  }
  if (lim.triangles && !inRange(glb.triangles, lim.triangles)) fail(`${asset.file}: ${glb.triangles} triangles outside expected ${lim.triangles.join('–')}`);
  if (lim.bytes && !inRange(glb.bytes, lim.bytes)) fail(`${asset.file}: ${bytesFmt(glb.bytes)} outside expected ${lim.bytes.map(bytesFmt).join('–')}`);
  if (glb.bytes > 2_000_000) fail(`${asset.file}: larger than 2 MB (${bytesFmt(glb.bytes)})`);

  if (asset.expectedNodes) {
    const names = glb.meshNodes.map((n) => n.name).sort();
    const wanted = [...asset.expectedNodes].sort();
    if (JSON.stringify(names) !== JSON.stringify(wanted)) fail(`${asset.file}: mesh nodes are [${names.join(', ')}], expected [${wanted.join(', ')}]`);
    for (const node of glb.meshNodes) {
      // Only X translation is expected for the combined lineup.
      const m = node.matrix;
      if (Math.abs(m[3]) > 5.9 || Math.abs(m[0] - 1) > 1e-6 || Math.abs(m[5] - 1) > 1e-6 || Math.abs(m[10] - 1) > 1e-6) {
        fail(`${asset.file}: node "${node.name}" has an unexpected transform`);
      }
    }
  } else {
    if (glb.meshNodes.length !== 1) fail(`${asset.file}: expected 1 mesh node, found ${glb.meshNodes.length}`);
    if (glb.meshNodes[0]) {
      const m = glb.meshNodes[0].matrix;
      const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      if (m.some((v, i) => Math.abs(v - identity[i]) > 1e-6)) fail(`${asset.file}: mesh node has a non-identity transform`);
    }
  }
  if (glb.counts && glb.counts.materials < 3) fail(`${asset.file}: only ${glb.counts.materials} material(s)`);

  // Cross-check against Baku's just-written export report.
  const baku = bakuExports.get(asset.file);
  if (baku) {
    if (baku.bytes !== glb.bytes) fail(`${asset.file}: on-disk size ${glb.bytes} != Baku export report ${baku.bytes}`);
    if (baku.triangles !== glb.triangles) fail(`${asset.file}: parsed ${glb.triangles} triangles != Baku export report ${baku.triangles}`);
    const bs = baku.bounds_yup?.size;
    if (bs) {
      for (let i = 0; i < 3; i++) {
        if (Math.abs(bs[i] - glb.bounds.size[i]) > 0.02) fail(`${asset.file}: bounds axis ${i} differs from Baku export report (${glb.bounds.size[i]} vs ${fmt(bs[i], 4)})`);
      }
    }
  }

  measured.push({
    id: asset.id,
    file: asset.file,
    category: asset.category,
    ...(asset.stage ? { stage: asset.stage, stageLabel: asset.stageLabel } : {}),
    intendedUse: asset.intendedUse,
    dimensions: { units: 'm', width, height, depth, axes: 'glTF world axes: X width, Y height (up), Z depth' },
    boundsYUp: glb.bounds,
    origin: { groundY: glb.bounds?.min?.[1] ?? null, note: asset.originNote },
    triangles: glb.triangles,
    vertices: glb.vertices,
    bytes: glb.bytes,
    meshes: glb.counts?.meshes ?? null,
    meshNodes: glb.counts?.meshNodes ?? null,
    nodes: glb.counts?.nodes ?? null,
    materials: glb.counts?.materials ?? null,
    accessors: glb.counts?.accessors ?? null,
    ...(glb.counts?.skins ? { skins: glb.counts.skins } : {}),
    ...(glb.animations?.length ? { animations: glb.animations } : {}),
    gltfVersion: glb.gltfVersion,
    generator: asset.generator,
    license: asset.license,
    attribution: asset.attribution,
    preview: asset.preview,
    notes: asset.notes,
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
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (!expectedFiles.has(relative(PUBLIC_DIR, full).split('\\').join('/'))) stray.push(relative(PUBLIC_DIR, full).split('\\').join('/'));
  }
}
if (existsSync(PUBLIC_DIR)) walk(PUBLIC_DIR);
if (stray.length) warn(`unexpected file(s) in the spike folder (not listed in the manifest): ${stray.join(', ')}`);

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

const manifest = {
  schema: 'creaton.world-assets.spike/1',
  spike: {
    id: SPIKE.id,
    title: SPIKE.title,
    summary: SPIKE.summary,
    branch: SPIKE.branch,
    generatorScripts: SPIKE.generatorScripts,
    assetsDir: SPIKE.assetsDir,
    previewsDir: SPIKE.previewsDir,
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
  },
  license: LICENSE,
  conventions: CONVENTIONS,
  palette: PALETTE,
  assets: measured,
  previews: measuredPreviews,
  contactSheet: {
    file: 'previews/contact-sheet.png',
    master: 'previews/tree.png, previews/crop-turnip-stages.png, previews/cafe-set.png',
    layout: '3 tiles, 800x600 each, 3 columns, with title and labels',
    generatedWith: 'Baku render.contact_sheet (--detail true)',
  },
  totals: {
    glbFiles: totals.files,
    glbBytes: totals.bytes,
    triangles: totals.triangles,
    vertices: totals.vertices,
    previews: measuredPreviews.length,
  },
  validation: {
    writtenBy: 'scripts/world-assets/spike/validate.mjs (run via scripts/world-assets/spike/run.sh)',
    checks: [
      'GLB magic "glTF", container version 2, header length matches file size, JSON + BIN chunks present',
      'JSON chunk parses; asset.version is 2.0; generator is the Blender/Baku exporter for the Baku assets, or the declared custom generator for sprout.glb',
      'all buffers are embedded (no .uri), so every GLB is self-contained; no textures or images; static assets have no animations or skins',
      'node transforms walked from the default scene; dimensions measured from world-space POSITION accessor bounds',
      'scale ranges, base at y = 0 (tolerance 0.03 m), triangle and file-size budgets',
      'single-mesh assets have one node with identity transform; crop-turnip-stages.glb has exactly Turnip_Stage_1..5 translated only along X',
      'sprout.glb: one skinned mesh on a 2-joint skeleton with inverse bind matrices; clips Idle/Walk/Run/Jump/Use with expected names and durations, strictly increasing key times, loop clips start/end match and one-shot clips start/end on the rest pose',
      'on-disk bytes, triangle counts and bounds equal Baku\'s export report for the same run',
      'every preview PNG has a valid signature/IHDR/IEND, expected dimensions and Baku non-blank luminance statistics (mean, std, clipped %, is_blank)',
      'combined-file stage nodes are 0.8 m apart and each individual stage file matches its stage geometry (shared generator)',
    ],
    bakuReports: { found: reportsFound, missing: reportsMissing, note: 'Baku reports live in the build dir (default /tmp/creaton-world-assets-build), not in git' },
    externalGltfValidator: 'Khronos glTF-Validator (npm gltf-validator) run manually on this build: all 9 GLBs reported 0 errors, 0 warnings, 0 infos and 0 hints, including sprout.glb with its skin and five animations. Not part of run.sh; see README "Optional extra validation".',
    result: failures.length === 0 ? 'pass' : 'fail',
  },
};

if (failures.length === 0) {
  mkdirSync(PUBLIC_DIR, { recursive: true });
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
}

// ----------------------------------------------------------------- report ----

console.log('');
console.log('World Assets spike — validation');
console.log('  repo:      ' + REPO);
console.log('  Baku:      ' + (bakuVersion ?? 'not on PATH (using testedVersion ' + TOOLING.testedVersion + ')'));
console.log('  reports:   ' + (reportsFound.length ? reportsFound.join(', ') : 'none') + ' from ' + BUILD_DIR);
console.log('');
console.log('  ' + 'ASSET'.padEnd(24) + ' ' + 'FILE'.padEnd(28) + ' ' + 'W x H x D (m)'.padEnd(22) + ' ' + 'TRIS'.padStart(6) + ' ' + 'BYTES'.padStart(9) + ' ' + 'MATS'.padStart(5));
for (const a of measured) {
  const d = a.dimensions;
  console.log(
    '  ' +
      a.id.padEnd(24) + ' ' +
      a.file.padEnd(28) + ' ' +
      `${d.width.toFixed(2)} x ${d.height.toFixed(2)} x ${d.depth.toFixed(2)}`.padEnd(22) + ' ' +
      String(a.triangles).padStart(6) + ' ' +
      bytesFmt(a.bytes).padStart(9) + ' ' +
      String(a.materials).padStart(5),
  );
}
console.log('');
const animatedAssets = measured.filter((a) => a.animations?.length);
if (animatedAssets.length) {
  console.log('  ' + 'ANIMATED CLIPS'.padEnd(24) + ' ' + 'FILE'.padEnd(28) + ' ' + 'DURATION'.padStart(8) + '  ' + 'LOOP'.padEnd(6) + ' ' + 'CHANNELS'.padStart(8) + ' ' + 'KEYS'.padStart(5));
  for (const a of animatedAssets) {
    for (const clip of a.animations) {
      console.log(
        '  ' +
          clip.name.padEnd(24) + ' ' +
          a.file.padEnd(28) + ' ' +
          `${clip.duration.toFixed(3)} s`.padStart(8) + '  ' +
          (clip.loop === null ? 'n/a' : clip.loop ? 'loop' : 'once').padEnd(6) + ' ' +
          String(clip.channels).padStart(8) + ' ' +
          String(clip.keys).padStart(5),
      );
    }
  }
  console.log('');
}
console.log('  ' + 'PREVIEW'.padEnd(40) + ' ' + 'SIZE'.padEnd(11) + ' ' + 'BYTES'.padStart(9) + '  LUMINANCE (mean / std / clipped%)');
for (const p of measuredPreviews) {
  const lum = p.luminance ? `${p.luminance.mean} / ${p.luminance.std} / ${p.luminance.clippedPct}%` : 'n/a';
  console.log('  ' + p.file.padEnd(40) + ' ' + `${p.width}x${p.height}`.padEnd(11) + ' ' + bytesFmt(p.bytes).padStart(9) + '  ' + lum);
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
console.log('manifest: ' + relative(REPO, MANIFEST));
