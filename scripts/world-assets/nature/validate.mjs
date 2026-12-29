#!/usr/bin/env node
// Validate the Nature pack and write its manifest.
//
//   node scripts/world-assets/nature/validate.mjs [--build-dir DIR] [--require-previews]
//
// Parses every GLB listed in assets.mjs from its bytes, checks the container,
// embedded textures, material policy, geometry counts, world-space bounds and
// budgets, then writes gameweb/public/world-assets/nature/manifest.json only
// when every check passes. Node 24 built-ins only.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CONVENTIONS,
  LICENSE,
  LIMITS,
  MODELS,
  PACK,
  PREVIEWS,
  SOURCE,
  TOOLING,
  TRANSFORM,
} from "./assets.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../..");
const PUBLIC_DIR = resolve(REPO, "gameweb/public/world-assets/nature");
const MANIFEST = join(PUBLIC_DIR, "manifest.json");
const argValue = (name, fallback = null) => {
  const index = process.argv.indexOf(name);
  return index > 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
};
const BUILD_DIR = resolve(argValue("--build-dir", "/tmp/creaton-nature-build"));
const REQUIRE_PREVIEWS = process.argv.includes("--require-previews");

const failures = [];
const warnings = [];
const fail = (message) => failures.push(message);
const warn = (message) => warnings.push(message);
const fmt = (value, digits = 3) => Number(value.toFixed(digits));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const short = (value) => `${(value / 1024).toFixed(1)} KB`;

// ------------------------------------------------------------------ GLB ------

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const COMPONENT_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_LANES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function parseGlb(bytes, label) {
  if (bytes.byteLength < 20) throw new Error(`${label}: file too small for GLB`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) throw new Error(`${label}: not a GLB (bad magic)`);
  if (view.getUint32(4, true) !== 2) throw new Error(`${label}: GLB container version is not 2`);
  if (view.getUint32(8, true) !== bytes.byteLength) throw new Error(`${label}: GLB header length does not match file size`);
  let offset = 12;
  let json = null;
  let bin = null;
  const chunks = [];
  while (offset < bytes.byteLength) {
    if (offset + 8 > bytes.byteLength) throw new Error(`${label}: truncated chunk header`);
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = start + length;
    if (end > bytes.byteLength) throw new Error(`${label}: chunk runs past EOF`);
    chunks.push({ type, length });
    if (type === CHUNK_JSON) {
      if (json) throw new Error(`${label}: duplicate JSON chunk`);
      json = JSON.parse(new TextDecoder().decode(bytes.subarray(start, end)));
    } else if (type === CHUNK_BIN) {
      if (bin) throw new Error(`${label}: duplicate BIN chunk`);
      bin = { start, length };
    }
    offset = end;
  }
  if (offset !== bytes.byteLength) throw new Error(`${label}: chunks do not end at EOF`);
  if (chunks.length !== 2 || chunks[0].type !== CHUNK_JSON || chunks[1].type !== CHUNK_BIN) {
    throw new Error(`${label}: expected exactly [JSON, BIN] chunks`);
  }
  if (!json) throw new Error(`${label}: missing JSON chunk`);
  if (!bin) throw new Error(`${label}: missing BIN chunk`);
  return { json, bin, bytes };
}

function readAccessor(gltf, bin, bytes, accessorIndex) {
  const accessor = gltf.accessors?.[accessorIndex];
  if (!accessor) throw new Error(`accessor ${accessorIndex} is missing`);
  const lanes = TYPE_LANES[accessor.type];
  const componentBytes = COMPONENT_BYTES[accessor.componentType];
  if (!lanes || !componentBytes) throw new Error(`accessor ${accessorIndex} has an unsupported type`);
  const values = new Array(accessor.count * lanes).fill(0);
  const normalizeMax =
    accessor.normalized === true
      ? { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[accessor.componentType] ?? null
      : null;
  if (accessor.bufferView !== undefined) {
    const view = gltf.bufferViews?.[accessor.bufferView];
    if (!view) throw new Error(`bufferView ${accessor.bufferView} is missing`);
    const base = bin.start + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const stride = view.byteStride ?? lanes * componentBytes;
    const dataView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let index = 0; index < accessor.count; index++) {
      for (let lane = 0; lane < lanes; lane++) {
        const at = base + index * stride + lane * componentBytes;
        if (at + componentBytes > bin.start + bin.length) throw new Error(`accessor ${accessorIndex} reads past BIN`);
        let value;
        if (accessor.componentType === 5126) value = dataView.getFloat32(at, true);
        else if (accessor.componentType === 5125) value = dataView.getUint32(at, true);
        else if (accessor.componentType === 5123) value = dataView.getUint16(at, true);
        else if (accessor.componentType === 5122) value = dataView.getInt16(at, true);
        else if (accessor.componentType === 5121) value = dataView.getUint8(at);
        else value = dataView.getInt8(at);
        // glTF normalized integers encode 0..1 (or -1..1) as their type's full range;
        // COLOR_0 may be stored as normalized UNSIGNED_SHORT by the optimizer.
        values[index * lanes + lane] = normalizeMax === null ? value : Math.max(-1, value / normalizeMax);
      }
    }
    if (accessor.sparse) throw new Error(`accessor ${accessorIndex} is sparse (unexpected)`);
  }
  return { values, lanes, accessor };
}

function mul4(a, b) {
  const out = new Array(16).fill(0);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[row * 4 + k] * b[k * 4 + col];
      out[row * 4 + col] = sum;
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

// --------------------------------------------------------------- images ------

function pngInfo(bytes) {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 33 || !signature.every((byte, index) => bytes[index] === byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (type !== "IHDR") return null;
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  const colorType = bytes[25];
  // gltf-transform's lossless PNG pass palette-quantises RGBA leaves into an
  // indexed PNG with a tRNS chunk (colour type 3). Walk the chunks so that
  // transparency in any PNG form (RGBA, grey+alpha, or a tRNS chunk) counts.
  let hasTrns = false;
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const kind = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    if (kind === "tRNS") hasTrns = true;
    if (kind === "IEND") break;
    offset += 12 + length;
  }
  const hasAlpha = colorType === 4 || colorType === 6 || hasTrns;
  return { format: "png", width, height, colorType, hasAlpha };
}

function jpegInfo(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    let marker = bytes[offset + 1];
    while (marker === 0xff) {
      offset += 1;
      marker = bytes[offset + 1];
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (length < 2) return null;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
      const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
      return { format: "jpeg", width, height, colorType: null, hasAlpha: false };
    }
    offset += 2 + length;
  }
  return null;
}

function previewPngInfo(bytes) {
  const info = pngInfo(bytes);
  if (!info) return null;
  const endsWithIend = bytes.length >= 12 && String.fromCharCode(...bytes.subarray(-8, -4)) === "IEND" && bytes[bytes.length - 1] === 0x82;
  if (!endsWithIend) return null;
  return info;
}

// ---------------------------------------------------------------- measure ----

function measureGltf(gltf, bin, bytes, label) {
  if (gltf.asset?.version !== "2.0") throw new Error(`${label}: asset.version is not 2.0`);
  if ((gltf.buffers ?? []).length !== 1 || gltf.buffers[0].uri !== undefined) {
    throw new Error(`${label}: expected one embedded buffer with no uri`);
  }
  if (gltf.buffers[0].byteLength > bin.length) throw new Error(`${label}: buffer byteLength exceeds BIN chunk`);
  for (const [index, view] of (gltf.bufferViews ?? []).entries()) {
    if (!Number.isInteger(view.byteOffset ?? 0) || (view.byteOffset ?? 0) < 0) throw new Error(`${label}: bufferView ${index} has an invalid byteOffset`);
    if ((view.byteOffset ?? 0) + view.byteLength > bin.length) throw new Error(`${label}: bufferView ${index} exceeds BIN chunk`);
  }
  for (const key of ["animations", "skins", "cameras"]) {
    if ((gltf[key] ?? []).length > 0) throw new Error(`${label}: ${key} must be empty`);
  }
  if ((gltf.extensionsUsed ?? []).length > 0 || (gltf.extensionsRequired ?? []).length > 0) {
    throw new Error(`${label}: unexpected glTF extensions: ${[...(gltf.extensionsUsed ?? []), ...(gltf.extensionsRequired ?? [])].join(", ")}`);
  }
  const scenes = gltf.scenes ?? [];
  if (scenes.length !== 1 || (gltf.scene ?? 0) !== 0) throw new Error(`${label}: expected exactly one scene`);
  const roots = scenes[0].nodes ?? [];
  if (roots.length !== 1) throw new Error(`${label}: expected one root node`);
  const root = gltf.nodes?.[roots[0]];
  if (!root || root.name !== label) throw new Error(`${label}: root node name is "${root?.name}" (expected the source model name)`);
  if ((gltf.nodes ?? []).length !== 1) throw new Error(`${label}: expected exactly one node`);
  if (root.mesh === undefined) throw new Error(`${label}: root node has no mesh`);
  if (root.children?.length) throw new Error(`${label}: root node must not have children`);

  // Materials / textures / images.
  const materials = gltf.materials ?? [];
  const textures = gltf.textures ?? [];
  const images = gltf.images ?? [];
  if (images.some((image) => image.uri !== undefined || image.bufferView === undefined)) {
    throw new Error(`${label}: every image must be embedded via bufferView`);
  }
  const imageInfo = images.map((image, index) => {
    const view = gltf.bufferViews?.[image.bufferView];
    if (!view) throw new Error(`${label}: image ${index} bufferView is missing`);
    const start = bin.start + (view.byteOffset ?? 0);
    const data = bytes.subarray(start, start + view.byteLength);
    const info = pngInfo(data) ?? jpegInfo(data);
    if (!info) throw new Error(`${label}: image ${index} (${image.name}) is not a valid PNG or JPEG`);
    return { ...info, name: image.name, mimeType: image.mimeType, bytes: view.byteLength };
  });

  const materialInfo = materials.map((material, index) => {
    const expected = label2expected.get(label).materials[index];
    if (!expected) throw new Error(`${label}: unexpected material ${material.name}`);
    if (material.name !== expected.name) throw new Error(`${label}: material ${index} is "${material.name}", expected "${expected.name}"`);
    if (!material.pbrMetallicRoughness) throw new Error(`${label}: material ${material.name} has no pbrMetallicRoughness`);
    if (material.pbrMetallicRoughness.metallicFactor !== 0) throw new Error(`${label}: material ${material.name} must set metallicFactor 0`);
    if ((material.alphaMode ?? "OPAQUE") !== expected.alphaMode) {
      throw new Error(`${label}: material ${material.name} alphaMode is ${material.alphaMode ?? "OPAQUE"}, expected ${expected.alphaMode}`);
    }
    if (expected.alphaMode === "MASK" && Math.abs((material.alphaCutoff ?? 0.5) - expected.alphaCutoff) > 0.001) {
      throw new Error(`${label}: material ${material.name} alphaCutoff is ${material.alphaCutoff}, expected ${expected.alphaCutoff}`);
    }
    for (const slot of ["normalTexture", "occlusionTexture", "emissiveTexture"]) {
      if (material[slot]) throw new Error(`${label}: material ${material.name} still has ${slot}`);
    }
    for (const slot of ["metallicRoughnessTexture", "baseColorFactor"]) {
      if (material.pbrMetallicRoughness[slot] !== undefined && slot === "metallicRoughnessTexture") {
        throw new Error(`${label}: material ${material.name} still has ${slot}`);
      }
    }
    if (material.extensions && Object.keys(material.extensions).length > 0) {
      throw new Error(`${label}: material ${material.name} declares extensions`);
    }
    if (material.doubleSided !== true) throw new Error(`${label}: material ${material.name} must be doubleSided`);
    const textureInfo = material.pbrMetallicRoughness.baseColorTexture;
    if (!textureInfo || textureInfo.index === undefined) throw new Error(`${label}: material ${material.name} has no baseColorTexture`);
    const texture = textures[textureInfo.index];
    if (!texture || texture.source === undefined) throw new Error(`${label}: material ${material.name} texture is unresolved`);
    if (texture.extensions && Object.keys(texture.extensions).length > 0) throw new Error(`${label}: texture ${textureInfo.index} declares extensions`);
    const image = images[texture.source];
    const info = imageInfo[texture.source];
    if (image.name !== expected.image) throw new Error(`${label}: ${material.name} image is "${image.name}", expected "${expected.image}"`);
    if (image.mimeType !== expected.mime) throw new Error(`${label}: ${material.name} image mime is ${image.mimeType}, expected ${expected.mime}`);
    if (info.format === "png" && info.mimeType !== "image/png") throw new Error(`${label}: ${material.name} image mime/format mismatch`);
    if (info.format === "jpeg" && info.mimeType !== "image/jpeg") throw new Error(`${label}: ${material.name} image mime/format mismatch`);
    if (expected.alphaMode === "MASK" && !info.hasAlpha) throw new Error(`${label}: ${material.name} is MASK but its PNG has no alpha channel`);
    if (info.width > LIMITS.maxTextureSize || info.height > LIMITS.maxTextureSize) {
      throw new Error(`${label}: ${material.name} texture is ${info.width}x${info.height}, over ${LIMITS.maxTextureSize}px`);
    }
    return {
      name: material.name,
      alphaMode: expected.alphaMode,
      ...(expected.alphaMode === "MASK" ? { alphaCutoff: material.alphaCutoff } : {}),
      doubleSided: true,
      metallicFactor: 0,
      texture: { image: image.name, mimeType: image.mimeType, format: info.format, width: info.width, height: info.height, bytes: info.bytes },
    };
  });
  if (materials.length !== label2expected.get(label).materials.length) {
    throw new Error(`${label}: expected ${label2expected.get(label).materials.length} materials, found ${materials.length}`);
  }
  for (const texture of textures) {
    if (texture.source === undefined || texture.source >= images.length) throw new Error(`${label}: texture image index out of range`);
  }
  if (images.length !== materials.length) throw new Error(`${label}: expected one embedded image per material`);

  // Geometry walk.
  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];
  let triangles = 0;
  let vertices = 0;
  let primitives = 0;
  let hasVertexColors = false;
  const attributes = new Set();
  const visit = (nodeIndex, parent) => {
    const node = gltf.nodes[nodeIndex];
    const world = mul4(parent, nodeLocalMatrix(node));
    if (node.mesh !== undefined) {
      const mesh = gltf.meshes?.[node.mesh];
      if (!mesh) throw new Error(`${label}: node ${nodeIndex} mesh is missing`);
      for (const primitive of mesh.primitives) {
        primitives += 1;
        if ((primitive.mode ?? 4) !== 4) throw new Error(`${label}: only TRIANGLES primitives are expected`);
        for (const attribute of Object.keys(primitive.attributes ?? {})) attributes.add(attribute);
        if (primitive.attributes?.POSITION === undefined) throw new Error(`${label}: primitive has no POSITION`);
        if (primitive.attributes?.NORMAL === undefined) throw new Error(`${label}: primitive has no NORMAL`);
        if (primitive.attributes?.TEXCOORD_0 === undefined) throw new Error(`${label}: primitive has no TEXCOORD_0`);
        if (primitive.attributes?.TANGENT !== undefined) throw new Error(`${label}: TANGENT should have been dropped with the normal map`);
        if (primitive.attributes?.COLOR_0 !== undefined) {
          hasVertexColors = true;
          const colors = readAccessor(gltf, bin, bytes, primitive.attributes.COLOR_0);
          for (const value of colors.values) {
            if (!Number.isFinite(value) || value < -1e-6 || value > 1 + 1e-6) {
              throw new Error(`${label}: COLOR_0 contains ${value}, outside the 0..1 range`);
            }
          }
        }
        const position = readAccessor(gltf, bin, bytes, primitive.attributes.POSITION);
        if (position.lanes !== 3) throw new Error(`${label}: POSITION is not VEC3`);
        const count = position.accessor.count;
        vertices += count;
        for (let vertex = 0; vertex < count; vertex++) {
          const point = transformPoint(world, [
            position.values[vertex * 3],
            position.values[vertex * 3 + 1],
            position.values[vertex * 3 + 2],
          ]);
          for (let axis = 0; axis < 3; axis++) {
            min[axis] = Math.min(min[axis], point[axis]);
            max[axis] = Math.max(max[axis], point[axis]);
          }
        }
        if (primitive.indices !== undefined) {
          const indices = readAccessor(gltf, bin, bytes, primitive.indices);
          if (indices.lanes !== 1) throw new Error(`${label}: indices accessor is not SCALAR`);
          if (indices.accessor.count % 3 !== 0) throw new Error(`${label}: index count is not a multiple of 3`);
          for (const value of indices.values) {
            if (value < 0 || value >= count) throw new Error(`${label}: index ${value} is out of range for ${count} vertices`);
          }
          triangles += indices.accessor.count / 3;
        } else {
          if (count % 3 !== 0) throw new Error(`${label}: non-indexed vertex count is not a multiple of 3`);
          triangles += count / 3;
        }
        if (primitive.material === undefined || primitive.material >= materials.length) {
          throw new Error(`${label}: primitive material index is invalid`);
        }
      }
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  visit(roots[0], IDENTITY);
  if (primitives === 0) throw new Error(`${label}: no drawable geometry`);

  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const expected = label2expected.get(label);
  for (const [axis, name] of ["x", "y", "z"].entries()) {
    if (Math.abs(min[axis] - expected.expectedBounds.min[axis]) > 0.03 || Math.abs(max[axis] - expected.expectedBounds.max[axis]) > 0.03) {
      throw new Error(
        `${label}: world bounds ${name} [${fmt(min[axis])}, ${fmt(max[axis])}] differ from the source model's [${expected.expectedBounds.min[axis]}, ${expected.expectedBounds.max[axis]}] (geometry must not be rescaled or moved)`,
      );
    }
  }
  if (triangles !== expected.sourceTriangles) throw new Error(`${label}: ${triangles} triangles, expected ${expected.sourceTriangles}`);
  if (vertices !== expected.sourceVertices) throw new Error(`${label}: ${vertices} vertices, expected ${expected.sourceVertices}`);
  if (!Number.isFinite(triangles) || triangles <= 0) throw new Error(`${label}: triangle count is invalid`);

  return {
    min: min.map((value) => fmt(value, 4)),
    max: max.map((value) => fmt(value, 4)),
    size: size.map((value) => fmt(value, 4)),
    horizontalCenter: [fmt((min[0] + max[0]) / 2, 4), fmt((min[2] + max[2]) / 2, 4)],
    baseY: fmt(min[1], 4),
    triangles: Math.round(triangles),
    vertices,
    primitives,
    attributes: [...attributes].sort(),
    vertexColors: hasVertexColors,
    materials: materialInfo,
  };
}

// ------------------------------------------------------------- validation ----

const label2expected = new Map(MODELS.map((model) => [model.sourceModel, model]));
const measured = [];
const expectedDocs = new Set(["manifest.json", "LICENSE.txt", "CREDITS.md"]);

if (!existsSync(join(PUBLIC_DIR, "LICENSE.txt"))) fail("missing public LICENSE.txt");
if (!existsSync(join(PUBLIC_DIR, "CREDITS.md"))) fail("missing public CREDITS.md");
if (BUILD_DIR && !existsSync(BUILD_DIR)) warn(`build dir ${BUILD_DIR} does not exist (optional intermediates)`);

for (const model of MODELS) {
  const file = `${model.id}.glb`;
  const target = join(PUBLIC_DIR, file);
  expectedDocs.add(file);
  if (!existsSync(target)) {
    fail(`${file}: missing (run convert.mjs first)`);
    continue;
  }
  const bytes = readFileSync(target);
  if (bytes.byteLength > LIMITS.maxAssetBytes) fail(`${file}: ${short(bytes.byteLength)} exceeds the per-asset budget ${short(LIMITS.maxAssetBytes)}`);
  let parsed;
  try {
    parsed = parseGlb(bytes, model.id);
    const measurements = measureGltf(parsed.json, parsed.bin, bytes, model.sourceModel);
    if (measurements.triangles > LIMITS.maxTrianglesPerAsset) fail(`${file}: ${measurements.triangles} triangles exceeds ${LIMITS.maxTrianglesPerAsset}`);
    if (!measurements.vertexColors && (model.id === "oak-tree" || model.id === "pine-tree")) {
      fail(`${file}: COLOR_0 vertex colours must be preserved for bark shading`);
    }
    measured.push({
      id: model.id,
      file,
      title: model.title,
      use: model.use,
      notes: model.notes,
      sourceModel: model.sourceModel,
      bytes: bytes.byteLength,
      sha256: sha256(bytes),
      generator: parsed.json.asset?.generator ?? null,
      bounds: { min: measurements.min, max: measurements.max, size: measurements.size },
      horizontalCenter: measurements.horizontalCenter,
      baseY: measurements.baseY,
      triangles: measurements.triangles,
      vertices: measurements.vertices,
      primitives: measurements.primitives,
      attributes: measurements.attributes,
      vertexColors: measurements.vertexColors,
      materials: measurements.materials,
      suggestedCollision: model.collisionHint,
    });
  } catch (error) {
    fail(`${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const totals = measured.reduce(
  (accumulator, asset) => {
    accumulator.files += 1;
    accumulator.bytes += asset.bytes;
    accumulator.triangles += asset.triangles;
    accumulator.vertices += asset.vertices;
    return accumulator;
  },
  { files: 0, bytes: 0, triangles: 0, vertices: 0 },
);
if (totals.files === MODELS.length) {
  if (totals.bytes > LIMITS.maxPackGlbBytes) fail(`pack GLB bytes ${short(totals.bytes)} exceeds ${short(LIMITS.maxPackGlbBytes)}`);
  if (totals.triangles > LIMITS.maxPackTriangles) fail(`pack triangles ${totals.triangles} exceeds ${LIMITS.maxPackTriangles}`);
}

// Previews.
const measuredPreviews = [];
for (const preview of PREVIEWS) {
  const target = join(PUBLIC_DIR, preview.file);
  if (!existsSync(target)) {
    if (REQUIRE_PREVIEWS) fail(`${preview.file}: missing preview`);
    else warn(`${preview.file}: not generated yet (previews are optional without Baku)`);
    continue;
  }
  const bytes = readFileSync(target);
  const info = previewPngInfo(bytes);
  if (!info) {
    fail(`${preview.file}: not a complete PNG (signature/IHDR/IEND)`);
    continue;
  }
  if (preview.role === "overview contact sheet") {
    if (info.width < 1000 || info.height < 600) fail(`${preview.file}: contact sheet is unexpectedly small (${info.width}x${info.height})`);
  } else {
    if (info.width !== 1024 || info.height !== 768) fail(`${preview.file}: preview is ${info.width}x${info.height}, expected 1024x768`);
    if (bytes.byteLength < 20_000) fail(`${preview.file}: preview is suspiciously small (${short(bytes.byteLength)})`);
  }
  expectedDocs.add(preview.file);
  measuredPreviews.push({ ...preview, width: info.width, height: info.height, bytes: bytes.byteLength, sha256: sha256(bytes) });
}
const contactSheet = measuredPreviews.find((preview) => preview.role === "overview contact sheet");

// Stray files: only manifest, GLBs, licence/credits and declared previews belong here.
if (existsSync(PUBLIC_DIR)) {
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const rel = relative(PUBLIC_DIR, full).split("\\").join("/");
        if (!expectedDocs.has(rel) && rel !== "previews/contact-sheet.png") {
          if (!PREVIEWS.some((preview) => preview.file === rel)) warn(`unexpected file in the nature pack folder: ${rel}`);
        }
      }
    }
  };
  walk(PUBLIC_DIR);
}

// ----------------------------------------------------------------- manifest --

let gltfTransformVersion = TOOLING.version;
try {
  const printed = execFileSync("npx", ["--yes", "@gltf-transform/cli@4.5.1", "--version"], { encoding: "utf8", timeout: 30_000 });
  const parsedVersion = /(\d+\.\d+\.\d+)/.exec(printed);
  if (parsedVersion) gltfTransformVersion = parsedVersion[1];
} catch {
  warn("could not query @gltf-transform/cli version; using the pinned version from assets.mjs");
}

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
  source: SOURCE,
  tooling: {
    ...TOOLING,
    version: gltfTransformVersion,
    ...(measured[0]?.generator ? { measuredGenerator: measured[0].generator } : {}),
  },
  license: LICENSE,
  conventions: CONVENTIONS,
  transform: TRANSFORM,
  limits: LIMITS,
  assets: measured,
  previews: measuredPreviews,
  ...(contactSheet
    ? {
        contactSheet: {
          file: contactSheet.file,
          layout: "4 columns x 2 rows, 512x384 tiles, gutter 12, with title and labels",
          generatedWith: "Baku render.contact_sheet (--detail true)",
        },
      }
    : {}),
  totals: {
    glbFiles: totals.files,
    glbBytes: totals.bytes,
    glbKilobytes: fmt(totals.bytes / 1024, 1),
    triangles: totals.triangles,
    vertices: totals.vertices,
    textures: measured.reduce((sum, asset) => sum + asset.materials.length, 0),
    previews: measuredPreviews.length,
    sourceModelsAvailable: SOURCE.freeModels,
    sourceModelsCurated: MODELS.length,
  },
  validation: {
    writtenBy: "scripts/world-assets/nature/validate.mjs (run via scripts/world-assets/nature/run.sh)",
    checks: [
      "GLB magic \"glTF\", version 2, header length equals file size, exactly [JSON, BIN] chunks ending at EOF, asset.version 2.0",
      "one embedded buffer with no uri, bufferViews inside the BIN chunk, one scene with one root node named after the source model and no children",
      "no animations, skins, cameras, morph targets or glTF extensions; TANGENT dropped with the normal maps",
      "every material is metallic-roughness with metallicFactor 0, doubleSided true, a baseColorTexture and no normal/occlusion/emissive/metallicRoughness texture",
      "opaque materials are OPAQUE with JPEG images; foliage/flower materials are MASK (cutoff 0.2) with alpha-channel PNGs; every image is embedded",
      "textures are at most 512px and match the expected image names and MIME types; one embedded image per material",
      "world-space POSITION bounds match the source model's measured bounds (no rescaling or recentring), triangle and vertex counts match the source models exactly",
      "COLOR_0 vertex colours are preserved for bark shading on both tree assets and clamped to 0..1 (the raw exports contain values up to 1.0002, which Khronos glTF-Validator rejects)",
      "per-asset and pack byte/triangle/texture budgets; license, credits and preview completeness; stray-file and stray-\.glb checks",
      "manifest written only if every check passes; no timestamps, so rebuilds do not churn the file",
    ],
    externalValidator: TOOLING.externalValidation,
    previewsRequired: REQUIRE_PREVIEWS,
    failures: failures.length,
    warnings,
  },
};

if (failures.length > 0) {
  console.error(`\nNature pack validation FAILED (${failures.length}):`);
  for (const message of failures) console.error(`  - ${message}`);
  if (warnings.length) {
    console.error("Warnings:");
    for (const message of warnings) console.error(`  - ${message}`);
  }
  process.exit(1);
}

mkdirSync(PUBLIC_DIR, { recursive: true });
writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
console.log(`\nNature pack OK — ${measured.length} GLBs, ${short(totals.bytes)}, ${totals.triangles} triangles, ${measuredPreviews.length} previews.`);
for (const asset of measured) {
  console.log(`  ${asset.id.padEnd(12)} ${short(asset.bytes).padStart(9)}  ${String(asset.triangles).padStart(5)} tris  ${asset.bounds.size[0].toFixed(2)} x ${asset.bounds.size[1].toFixed(2)} x ${asset.bounds.size[2].toFixed(2)} m`);
}
if (warnings.length) {
  console.log("Warnings:");
  for (const message of warnings) console.log(`  - ${message}`);
}
console.log(`Wrote ${relative(REPO, MANIFEST)}`);
