#!/usr/bin/env node
// Validate the Alderwick buildings pack and write its manifest.
//
//   node scripts/world-assets/alderwick-kit/validate.mjs [--build-dir DIR] [--no-write]
//        [--gltf-validator-dir /path/to/node_modules]
//
// Reads every GLB in gameweb/public/world-assets/alderwick/buildings/ from bytes
// (GLB container, JSON chunk, binary accessors, node transforms), then:
//
//   1. parses the GLB container / JSON / POSITION + index accessors by hand
//      and computes bounds, per-material bounds, triangles and vertices;
//   2. checks structure: one mesh node with the expected name, glTF 2.0,
//      materials present and double-sided, no textures/images/samplers/UVs,
//      no animations/skins, no preview-only materials or stage objects;
//   3. checks dimensions against the per-asset envelopes in assets.mjs,
//      origin at y = 0, +Z front feature materials (door / windows / plaque /
//      sign / sails / ramp / nest box / hinges), budgets (<= 12k tris,
//      <= 2 MB) and the collision footprint;
//   4. checks the preview PNGs (signature + IHDR size) and, when Baku build
//      reports exist in --build-dir, cross-checks Baku's own export/render
//      numbers (bounds, triangles, vertices, bytes, non-blank / clipped stats);
//   5. when the Khronos glTF-Validator module is resolvable (or
//      --gltf-validator-dir / ALDERWICK_GLTF_VALIDATOR_DIR is given), validates
//      each GLB with it and fails on any reported error;
//   6. checks the asset + preview folders contain only expected files;
//   7. writes manifest.json only when every check passes.
//
// No timestamps are written, so a clean rebuild leaves manifest.json stable.
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSETS, PACK, LICENSE, CONVENTIONS, PALETTE, STYLE, STYLE_CHANGES } from './assets.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const PUBLIC_DIR = join(REPO, 'gameweb/public/world-assets/alderwick/buildings');
const PREVIEW_DIR = join(REPO, 'gameweb/public/world-assets/alderwick/previews/buildings');
const MANIFEST = join(PUBLIC_DIR, 'manifest.json');
const argv = process.argv.slice(2);
const arg = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const BUILD_DIR = arg('--build-dir') || '/tmp/creaton-alderwick-kit-build';
const NO_WRITE = argv.includes('--no-write');
const GLTF_VALIDATOR_DIR = arg('--gltf-validator-dir') || process.env.ALDERWICK_GLTF_VALIDATOR_DIR || '';

const failures = [];
const warnings = [];
const passes = [];
function fail(msg) {
  failures.push(msg);
}
function warn(msg) {
  warnings.push(msg);
}
function ok(msg) {
  passes.push(msg);
}
const round = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;
const fmt = (n) => Number(n).toLocaleString('en-US');

// ------------------------------------------------------------ glTF helpers ---
const GL = {
  COMP: {
    5120: { size: 1, get: (b, o) => b.readInt8(o) },
    5121: { size: 1, get: (b, o) => b.readUInt8(o) },
    5122: { size: 2, get: (b, o) => b.readInt16LE(o) },
    5123: { size: 2, get: (b, o) => b.readUInt16LE(o) },
    5125: { size: 4, get: (b, o) => b.readUInt32LE(o) },
    5126: { size: 4, get: (b, o) => b.readFloatLE(o) },
  },
  NCOMP: { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 },
};

function parseGlb(file) {
  const buf = readFileSync(file);
  if (buf.length < 20) throw new Error('file is too small to be a GLB');
  if (buf.toString('ascii', 0, 4) !== 'glTF') throw new Error('bad magic (not "glTF")');
  const version = buf.readUInt32LE(4);
  if (version !== 2) throw new Error(`unsupported GLB version ${version}`);
  const declared = buf.readUInt32LE(8);
  if (declared !== buf.length) throw new Error(`GLB length ${declared} != file size ${buf.length}`);
  let off = 12;
  let json = null;
  let bin = null;
  while (off < buf.length) {
    if (off + 8 > buf.length) throw new Error('truncated chunk header');
    const len = buf.readUInt32LE(off);
    const type = buf.readUInt32LE(off + 4);
    off += 8;
    if (off + len > buf.length) throw new Error('chunk overruns file');
    const data = buf.subarray(off, off + len);
    if (type === 0x4e4f534a) {
      if (json) throw new Error('duplicate JSON chunk');
      json = JSON.parse(data.toString('utf8'));
      while (data.length && data[data.length - 1] === 0) {
        // JSON chunk is padded with spaces per spec; nothing to strip for JSON.parse.
      }
    } else if (type === 0x004e4942) {
      if (bin) throw new Error('duplicate BIN chunk');
      bin = data;
    }
    off += len;
  }
  if (!json) throw new Error('missing JSON chunk');
  if (!bin) throw new Error('missing BIN chunk');
  return { buf, json, bin };
}

function accessorElements(json, bin, index) {
  const a = json.accessors?.[index];
  if (!a) throw new Error(`accessor ${index} missing`);
  const bv = json.bufferViews?.[a.bufferView];
  if (!bv) throw new Error(`bufferView for accessor ${index} missing`);
  if ((bv.buffer ?? 0) !== 0) throw new Error(`accessor ${index} references external buffer ${bv.buffer}`);
  const comp = GL.COMP[a.componentType];
  const n = GL.NCOMP[a.type];
  if (!comp || !n) throw new Error(`unsupported accessor type ${a.type}/${a.componentType}`);
  const stride = bv.byteStride || comp.size * n;
  const base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const out = [];
  for (let i = 0; i < a.count; i++) {
    const o = base + i * stride;
    if (o + comp.size * n > bin.length) throw new Error(`accessor ${index} reads past BIN chunk`);
    const v = [];
    for (let k = 0; k < n; k++) v.push(comp.get(bin, o + k * comp.size));
    out.push(n === 1 ? v[0] : v);
  }
  return out;
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
// Column-major 4x4, matching glTF node.matrix.
function mul4(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  }
  return o;
}
function nodeMatrix(n) {
  if (Array.isArray(n.matrix) && n.matrix.length === 16) return n.matrix;
  const [tx, ty, tz] = n.translation || [0, 0, 0];
  const [qx, qy, qz, qw] = n.rotation || [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale || [1, 1, 1];
  const x2 = qx + qx;
  const y2 = qy + qy;
  const z2 = qz + qz;
  const xx = qx * x2;
  const xy = qx * y2;
  const xz = qx * z2;
  const yy = qy * y2;
  const yz = qy * z2;
  const zz = qz * z2;
  const wx = qw * x2;
  const wy = qw * y2;
  const wz = qw * z2;
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    tx, ty, tz, 1,
  ];
}
function applyMatrix(m, p) {
  const [x, y, z] = p;
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function srgbHex(linear) {
  const c = linear.map((v) => {
    const x = Math.max(0, Math.min(1, v));
    const s = x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055;
    return Math.round(s * 255);
  });
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
}

// Parse + measure one GLB. Throws on malformed input so the caller records a failure.
function analyseGlb(file) {
  const { buf, json, bin } = parseGlb(file);
  if (json.asset?.version !== '2.0') throw new Error(`asset.version is ${json.asset?.version}, expected 2.0`);
  const nodeMeshes = [];
  const visit = (idx, parent) => {
    const n = json.nodes?.[idx];
    if (!n) throw new Error(`scene references missing node ${idx}`);
    const world = mul4(parent, nodeMatrix(n));
    if (n.mesh !== undefined) nodeMeshes.push({ node: n, index: idx, world });
    for (const c of n.children || []) visit(c, world);
  };
  for (const root of json.scenes?.[json.scene ?? 0]?.nodes || []) visit(root, IDENTITY);
  if (nodeMeshes.length === 0) throw new Error('no mesh nodes reachable from the scene');

  const materials = (json.materials || []).map((m, i) => {
    const pbr = m.pbrMetallicRoughness || {};
    const base = pbr.baseColorFactor || [1, 1, 1, 1];
    const em = m.emissiveFactor || [0, 0, 0];
    const strength = m.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
    return {
      index: i,
      name: m.name || `material_${i}`,
      baseColor: srgbHex(base.slice(0, 3)),
      baseColorLinear: base.slice(0, 3).map((v) => round(v, 4)),
      metallic: round(pbr.metallicFactor ?? 1, 3),
      roughness: round(pbr.roughnessFactor ?? 1, 3),
      emissiveColor: em.some((v) => v > 0) ? srgbHex(em) : null,
      emissiveStrength: em.some((v) => v > 0) ? round(strength, 3) : null,
      doubleSided: m.doubleSided === true,
    };
  });

  let triangles = 0;
  let vertices = 0;
  let primitives = 0;
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const matStats = new Map();
  const matTris = new Map();
  const allVerts = [];
  const attrKeys = new Set();
  for (const { node, world } of nodeMeshes) {
    const mesh = json.meshes?.[node.mesh];
    if (!mesh) throw new Error(`node "${node.name}" references missing mesh ${node.mesh}`);
    for (const prim of mesh.primitives) {
      primitives++;
      if (prim.mode !== undefined && prim.mode !== 4) throw new Error(`primitive mode ${prim.mode} is not TRIANGLES`);
      const attrs = prim.attributes || {};
      for (const k of Object.keys(attrs)) attrKeys.add(k);
      if (attrs.POSITION === undefined) throw new Error('primitive has no POSITION');
      const pos = accessorElements(json, bin, attrs.POSITION);
      vertices += pos.length;
      const worldPos = pos.map((p) => applyMatrix(world, p));
      allVerts.push(...worldPos);
      const idx = prim.indices !== undefined ? accessorElements(json, bin, prim.indices) : pos.map((_, i) => i);
      if (idx.length % 3 !== 0) throw new Error('index count is not a multiple of 3');
      triangles += idx.length / 3;
      for (let i = 0; i < idx.length; i += 3) {
        const a = worldPos[idx[i]];
        const b = worldPos[idx[i + 1]];
        const c = worldPos[idx[i + 2]];
        if (!a || !b || !c) throw new Error('index out of range');
        for (const p of [a, b, c]) {
          for (let k = 0; k < 3; k++) {
            if (!Number.isFinite(p[k])) throw new Error('non-finite vertex position');
            bounds.min[k] = Math.min(bounds.min[k], p[k]);
            bounds.max[k] = Math.max(bounds.max[k], p[k]);
          }
        }
      }
      const mi = prim.material;
      if (mi === undefined || !materials[mi]) throw new Error(`primitive references missing material ${mi}`);
      matTris.set(mi, (matTris.get(mi) || 0) + idx.length / 3);
      let s = matStats.get(mi);
      if (!s) {
        s = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
        matStats.set(mi, s);
      }
      for (const p of worldPos) {
        for (let k = 0; k < 3; k++) {
          s.min[k] = Math.min(s.min[k], p[k]);
          s.max[k] = Math.max(s.max[k], p[k]);
        }
      }
    }
  }
  return {
    bytes: buf.length,
    json,
    nodeMeshes,
    materials,
    usedMaterials: [...matStats.keys()].map((i) => materials[i]),
    matStats,
    matTris,
    triangles,
    vertices,
    primitives,
    bounds,
    allVerts,
    attrKeys: [...attrKeys].sort(),
  };
}

// ------------------------------------------------------------ PNG helpers ----
function pngInfo(file) {
  const buf = readFileSync(file);
  const sig = '89504e470d0a1a0a';
  if (buf.subarray(0, 8).toString('hex') !== sig) throw new Error('not a PNG (bad signature)');
  if (buf.toString('ascii', 12, 16) !== 'IHDR') throw new Error('PNG has no IHDR first chunk');
  return {
    bytes: buf.length,
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24],
    colorType: buf[25],
  };
}

// ---------------------------------------------------- per-asset expectations ---
// Key materials that must be present, plus front (+Z) / side / back read
// checks against glTF coordinates (x right, y up, z front).
const EXPECTED = {
  farmhouse: {
    materials: [
      'HM_Plaster', 'HM_PlasterShade', 'HM_TimberDark', 'HM_Timber', 'HM_RoofOrange', 'HM_RoofOrangeLight',
      'HM_RoofOrangeDark', 'HM_Stone', 'HM_StoneDark', 'HM_Brick', 'HM_WindowGlow', 'HM_DoorTeal', 'HM_CreamTrim',
      'HM_Oak', 'HM_Terracotta', 'HM_Leaf', 'HM_FlowerCoral',
    ],
    checks: [
      { material: 'HM_DoorTeal', minZ: 1.9, note: 'teal front door leaf/frame on +Z' },
      { material: 'HM_WindowGlow', minZ: 1.85, note: 'glowing windows on +Z' },
      { material: 'HM_Oak', minZ: 1.95, note: 'flower boxes proud of the +Z front' },
      { material: 'HM_Brick', minX: 1.0, note: 'chimney sits right of centre' },
      { material: 'HM_Brick', minY: 3.1, note: 'brick chimney rises above the ridge' },
      { material: 'HM_RoofOrange', minY: 3.3, note: 'Alderwick slate roof reaches the ridge (legacy HM_RoofOrange* names resolve to slate)' },
      { material: 'HM_Terracotta', minY: 3.4, note: 'chimney pot tops the silhouette' },
      { material: 'HM_FlowerCoral', minZ: 1.9, note: 'front window-box flowers' },
    ],
    emissive: true,
    frontWindow: 'HM_WindowGlow',
  },
  barn: {
    materials: [
      'HM_BarnRed', 'HM_BarnRedDark', 'HM_BarnRedLight', 'HM_CreamTrim', 'HM_RoofRed', 'HM_RoofRedLight',
      'HM_RoofRedDark', 'HM_Stone', 'HM_WindowDark', 'HM_WindowWarm', 'HM_Hay', 'HM_Iron', 'HM_Brass', 'HM_Rope',
    ],
    checks: [
      { material: 'HM_BarnRedLight', minZ: 1.95, note: 'left front door leaf on +Z (Alderwick russet)' },
      { material: 'HM_BarnRed', minZ: 1.9, note: 'russet front wall and right door leaf on +Z' },
      { material: 'HM_CreamTrim', minZ: 2.0, note: 'buff X-braces / frames proud of the +Z doors' },
      { material: 'HM_WindowDark', minZ: 1.9, note: 'hayloft opening above the doors on +Z' },
      { material: 'HM_Hay', minY: 2.8, note: 'hay bale in the hayloft' },
      { material: 'HM_Iron', minZ: 2.0, note: 'front door strap hinges and pulley' },
      { material: 'HM_Rope', minZ: 2.2, note: 'hoist rope hangs in front of the hayloft on +Z' },
      { material: 'HM_Rope', minY: 2.3, note: 'hoist rope hangs down from the pulley' },
      { material: 'HM_WindowWarm', minX: 2.3, note: 'warm stable window on the +X side' },
      { material: 'HM_RoofRedLight', minY: 3.9, note: 'Alderwick slate gambrel roof reaches the ridge' },
    ],
    emissive: true,
    frontWindow: 'HM_WindowDark',
  },
  'shipping-bin': {
    materials: [
      'HM_Oak', 'HM_OakLight', 'HM_OakDark', 'HM_Iron', 'HM_IronDark', 'HM_Brass', 'HM_BrassDark', 'HM_CreamTrim',
      'HM_SignCream', 'HM_SignInk', 'HM_Leaf', 'HM_LeafLight', 'HM_TurnipWhite', 'HM_TurnipPurple', 'HM_Carrot',
      'HM_CarrotDark', 'HM_Cabbage', 'HM_CabbageLight', 'HM_InteriorDark',
    ],
    checks: [
      { material: 'HM_SignCream', minZ: 0.38, note: 'SHARE plaque board on +Z' },
      { material: 'HM_SignInk', minZ: 0.39, note: 'SHARE lettering proud of the +Z plaque' },
      { material: 'HM_Brass', minZ: 0.42, note: 'hasp / padlock on the +Z front' },
      { material: 'HM_Iron', minZ: 0.36, note: 'iron straps on the +Z front' },
      { material: 'HM_Brass', maxZ: -0.35, note: 'brass hinge barrels at the back of the lid' },
      { material: 'HM_TurnipWhite', minY: 0.8, note: 'turnip peeks above the rim' },
      { material: 'HM_Carrot', minZ: 0.22, note: 'carrots sit near the front of the interior' },
      { material: 'HM_Cabbage', minY: 0.8, note: 'cabbage peeks above the rim' },
      { material: 'HM_OakLight', minY: 1.0, note: 'lid planks reach above 1 m (propped open)' },
      { material: 'HM_Iron', minY: 1.0, note: 'lid straps reach above 1 m' },
    ],
    emissive: false,
    frontWindow: null,
  },
  windmill: {
    materials: [
      'HM_Plaster', 'HM_Stone', 'HM_StoneDark', 'HM_StoneLight', 'HM_StoneWarm', 'HM_Sage', 'HM_BarnRed',
      'HM_BarnRedDark', 'HM_RoofOrange', 'HM_RoofOrangeLight', 'HM_CreamTrim', 'HM_CreamShade', 'HM_TimberDark',
      'HM_Timber', 'HM_DoorTeal', 'HM_DoorTealDark', 'HM_WindowGlow', 'HM_Brass', 'HM_IronDark',
      'HM_Terracotta', 'HM_Leaf', 'HM_FlowerCoral',
    ],
    checks: [
      { material: 'HM_CreamTrim', minZ: 1.05, note: 'lattice sail bars on +Z' },
      { material: 'HM_CreamTrim', minY: 5.5, note: 'lattice sails reach the top of the silhouette' },
      { material: 'HM_Brass', minZ: 1.35, note: 'brass hub boss on +Z' },
      { material: 'HM_BarnRed', minZ: 1.0, note: 'Alderwick teal sail tips on +Z (legacy HM_BarnRed* name)' },
      { material: 'HM_DoorTeal', minZ: 0.95, note: 'teal tower door on +Z' },
      { material: 'HM_WindowGlow', minZ: 0.9, note: 'glowing round tower window on +Z' },
      { material: 'HM_RoofOrange', minY: 4.0, note: 'weathered terracotta cap' },
      { material: 'HM_TimberDark', minY: 4.4, note: 'gallery railing' },
      { material: 'HM_Terracotta', minY: 0.0, note: 'flower pots at the base' },
      { material: 'HM_FlowerCoral', minZ: 0.9, note: 'flowers at the stoop' },
    ],
    emissive: true,
    frontWindow: 'HM_WindowGlow',
  },
  'village-store': {
    materials: [
      'HM_Plaster', 'HM_PlasterShade', 'HM_Sage', 'HM_SageLight', 'HM_SageDark', 'HM_RoofOrange',
      'HM_RoofOrangeLight', 'HM_RoofOrangeDark', 'HM_Brick', 'HM_BrickDark', 'HM_Stone', 'HM_StoneDark',
      'HM_StoneLight', 'HM_AwningCoral', 'HM_AwningCream', 'HM_SignTeal', 'HM_CreamTrim', 'HM_DoorTeal',
      'HM_DoorTealDark', 'HM_WindowGlow', 'HM_ClockFace', 'HM_Brass', 'HM_Iron', 'HM_Oak', 'HM_OakDark',
      'HM_TurnipWhite', 'HM_Carrot', 'HM_Cabbage', 'HM_Leaf', 'HM_Terracotta', 'HM_FlowerCoral', 'HM_SignInk',
    ],
    checks: [
      { material: 'HM_AwningCoral', minZ: 2.5, note: 'muted teal awning stripes project over the +Z frontage (legacy name)' },
      { material: 'HM_AwningCream', minZ: 2.5, note: 'cream awning stripes project over the +Z frontage' },
      { material: 'HM_SignTeal', minZ: 1.9, note: 'deep teal PANTRY sign board on +Z' },
      { material: 'HM_CreamTrim', minY: 2.6, note: 'PANTRY lettering high on the +Z gable' },
      { material: 'HM_ClockFace', minZ: 1.9, note: 'clock face on +Z' },
      { material: 'HM_DoorTeal', minZ: 1.9, note: 'glazed teal shop door on +Z' },
      { material: 'HM_WindowGlow', minZ: 1.85, note: 'large glowing display window on +Z' },
      { material: 'HM_Brass', minZ: 2.0, note: 'door pull / wall lantern trim on +Z' },
      { material: 'HM_SignInk', minZ: 2.0, note: 'OPEN plaque inside the door glass' },
      { material: 'HM_Oak', minZ: 2.2, note: 'produce crates in front of the +Z frontage' },
      { material: 'HM_TurnipWhite', minZ: 2.1, note: 'crate produce on the +Z frontage' },
      { material: 'HM_AwningCoral', minY: 2.5, note: 'awning attaches high on the front' },
      { material: 'HM_RoofOrange', minY: 3.5, note: 'weathered terracotta roof reaches the ridge' },
      { material: 'HM_Sage', minY: 2.3, note: 'sage timber frame rises to the eave' },
      { material: 'HM_Terracotta', minY: 3.6, note: 'chimney pot tops the roof' },
    ],
    emissive: true,
    frontWindow: 'HM_WindowGlow',
  },
  'meeting-house': {
    materials: [
      'HM_Plaster', 'HM_PlasterShade', 'HM_Stone', 'HM_StoneDark', 'HM_StoneLight', 'HM_StoneWarm',
      'HM_TimberDark', 'HM_Timber', 'HM_RoofRed', 'HM_RoofRedLight', 'HM_RoofRedDark', 'HM_CreamTrim',
      'HM_CreamShade', 'HM_DoorTeal', 'HM_DoorTealDark', 'HM_WindowGlow', 'HM_WindowWarm', 'HM_Brass',
      'HM_BrassDark', 'HM_Iron', 'HM_IronDark', 'HM_SignTeal', 'HM_Oak', 'HM_OakDark', 'HM_Soil', 'HM_Leaf',
      'HM_LeafLight', 'HM_LeafDeep', 'HM_Stem', 'HM_FlowerCoral', 'HM_FlowerYellow', 'HM_FlowerCream',
      'HM_FlowerPink', 'HM_FlowerLavender', 'HM_FlowerCentre', 'HM_Terracotta', 'HM_TerracottaDark',
    ],
    checks: [
      { material: 'HM_SignTeal', minZ: 1.9, note: 'deep teal HALL sign board on +Z' },
      { material: 'HM_CreamTrim', minY: 2.6, note: 'HALL lettering high on the +Z facade' },
      { material: 'HM_DoorTeal', minZ: 1.9, note: 'central double teal doors on +Z' },
      { material: 'HM_WindowGlow', minZ: 1.95, note: 'glowing front windows / door lites on +Z' },
      { material: 'HM_WindowGlow', minY: 3.2, note: 'glowing gable oculus' },
      { material: 'HM_WindowWarm', minZ: 1.9, note: 'warm wall lanterns flanking the door on +Z' },
      { material: 'HM_Brass', minY: 4.6, note: 'brass belfry finial' },
      { material: 'HM_Brass', minZ: 2.0, note: 'lantern brass caps proud of the +Z front' },
      { material: 'HM_Plaster', minY: 3.5, note: 'plaster gable rises above the eave' },
      { material: 'HM_RoofRed', minY: 4.0, note: 'slate belfry cap tops the ridge' },
      { material: 'HM_Oak', minZ: 2.0, note: 'front flower boxes' },
      { material: 'HM_FlowerCoral', minZ: 1.9, note: 'front flower-box blooms' },
      { material: 'HM_Stone', maxY: 0.45, note: 'stone plinth and steps sit at ground level' },
    ],
    emissive: true,
    frontWindow: 'HM_WindowGlow',
  },
};

const ALLOWED_EXTENSIONS = ['KHR_materials_specular', 'KHR_materials_emissive_strength'];
const MAX_TRIS = 12000;
const MAX_BYTES = 2 * 1024 * 1024;
const FRONT = 'front (+Z)';

// --------------------------------------------------------------- validate ---
const parsed = [];
const previews = [];

console.log(`Alderwick buildings validation — ${relative(REPO, PUBLIC_DIR)}`);
console.log(`build reports: ${existsSync(BUILD_DIR) ? BUILD_DIR : '(none found)'}\n`);

for (const asset of ASSETS) {
  const file = join(PUBLIC_DIR, asset.file);
  const tag = `${asset.id} (${asset.file})`;
  const failStart = failures.length;
  if (!existsSync(file)) {
    fail(`${tag}: missing GLB`);
    continue;
  }
  let a;
  try {
    a = analyseGlb(file);
  } catch (e) {
    fail(`${tag}: GLB parse/measure failed: ${e.message}`);
    continue;
  }
  parsed.push({ asset, a, file });

  // --- container / structure
  const rootName = a.nodeMeshes[0]?.node?.name;
  if (rootName !== asset.object) fail(`${tag}: root mesh node is "${rootName}", expected "${asset.object}"`);
  if (a.nodeMeshes.length !== 1) fail(`${tag}: expected 1 mesh node, found ${a.nodeMeshes.length}`);
  if (a.primitives < 1) fail(`${tag}: no primitives`);
  const json = a.json;
  if (json.images?.length) fail(`${tag}: contains ${json.images.length} image(s)`);
  if (json.textures?.length) fail(`${tag}: contains ${json.textures.length} texture(s)`);
  if (json.samplers?.length) fail(`${tag}: contains ${json.samplers.length} sampler(s)`);
  if (json.skins?.length) fail(`${tag}: contains skins`);
  if (json.animations?.length) fail(`${tag}: contains animations`);
  if (json.cameras?.length) fail(`${tag}: contains cameras`);
  if (json.lights) fail(`${tag}: contains lights`);
  if (a.attrKeys.some((k) => k !== 'POSITION' && k !== 'NORMAL')) fail(`${tag}: unexpected vertex attributes ${a.attrKeys.join(',')} (expected POSITION + NORMAL only)`);
  if (!a.attrKeys.includes('NORMAL')) warn(`${tag}: no NORMAL attribute (flat shading would be computed by the renderer)`);
  for (const ext of json.extensionsUsed || []) {
    if (!ALLOWED_EXTENSIONS.includes(ext)) fail(`${tag}: unexpected extension ${ext}`);
  }
  if (json.extensionsRequired?.length) fail(`${tag}: requires extensions ${json.extensionsRequired.join(',')}`);
  for (const m of a.materials) {
    if (!m.doubleSided) fail(`${tag}: material ${m.name} is not doubleSided`);
    if (/^Prev_|Preview/i.test(m.name)) fail(`${tag}: preview-only material leaked into GLB: ${m.name}`);
    if (m.baseColorLinear.some((v) => v < 0 || v > 1)) fail(`${tag}: material ${m.name} baseColor out of range`);
  }
  if (a.materials.length < 6) fail(`${tag}: only ${a.materials.length} materials`);
  if (new Set(a.materials.map((m) => m.name)).size !== a.materials.length) fail(`${tag}: duplicate material names`);

  // --- expectations: key materials, front/side reads
  const ex = EXPECTED[asset.id];
  if (!ex) {
    fail(`${tag}: no EXPECTED entry in validate.mjs`);
  } else {
    const used = new Set(a.usedMaterials.map((m) => m.name));
    for (const name of ex.materials) {
      if (!used.has(name)) fail(`${tag}: expected key material ${name} is not used by the exported mesh`);
    }
    for (const c of ex.checks) {
      const mi = a.materials.findIndex((m) => m.name === c.material);
      if (mi < 0 || !a.matStats.has(mi)) {
        fail(`${tag}: check "${c.note}" needs material ${c.material}, which is absent`);
        continue;
      }
      const s = a.matStats.get(mi);
      if (c.minZ !== undefined && !(s.max[2] >= c.minZ - 0.03)) {
        fail(`${tag}: check "${c.note}" failed — ${c.material} maxZ=${round(s.max[2])}, expected >= ${c.minZ}`);
      }
      if (c.maxZ !== undefined && !(s.min[2] <= c.maxZ + 0.03)) {
        fail(`${tag}: check "${c.note}" failed — ${c.material} minZ=${round(s.min[2])}, expected <= ${c.maxZ}`);
      }
      if (c.minX !== undefined && !(s.max[0] >= c.minX - 0.03)) {
        fail(`${tag}: check "${c.note}" failed — ${c.material} maxX=${round(s.max[0])}, expected >= ${c.minX}`);
      }
      if (c.maxX !== undefined && !(s.min[0] <= c.maxX + 0.03)) {
        fail(`${tag}: check "${c.note}" failed — ${c.material} minX=${round(s.min[0])}, expected <= ${c.maxX}`);
      }
      if (c.minY !== undefined && !(s.max[1] >= c.minY - 0.03)) {
        fail(`${tag}: check "${c.note}" failed — ${c.material} maxY=${round(s.max[1])}, expected >= ${c.minY}`);
      }
      if (c.maxY !== undefined && !(s.min[1] <= c.maxY + 0.03)) {
        fail(`${tag}: check "${c.note}" failed — ${c.material} minY=${round(s.min[1])}, expected <= ${c.maxY}`);
      }
    }
    const emissiveMats = a.materials.filter((m) => m.emissiveColor);
    if (ex.emissive && emissiveMats.length === 0) fail(`${tag}: expected at least one emissive window material`);
    if (ex.emissive) {
      const glow = emissiveMats.find((m) => /Window/.test(m.name));
      if (!glow) fail(`${tag}: no emissive Window* material found`);
    }
    if (ex.frontWindow) {
      const mi = a.materials.findIndex((m) => m.name === ex.frontWindow);
      if (mi >= 0 && a.matStats.has(mi)) {
        const s = a.matStats.get(mi);
        if (!(s.max[2] > 0.5)) fail(`${tag}: ${ex.frontWindow} is not on the +Z front (maxZ=${round(s.max[2])})`);
      }
    }
  }

  // --- dimensions / origin / centring
  const size = [a.bounds.max[0] - a.bounds.min[0], a.bounds.max[1] - a.bounds.min[1], a.bounds.max[2] - a.bounds.min[2]];
  const dim = { width: size[0], height: size[1], depth: size[2] };
  for (const axis of ['width', 'height', 'depth']) {
    const [lo, hi] = asset.limits[axis];
    if (!(dim[axis] >= lo - 0.005 && dim[axis] <= hi + 0.005)) {
      fail(`${tag}: ${axis} ${round(dim[axis])} m is outside the envelope [${lo}, ${hi}] m`);
    }
  }
  if (!(a.bounds.min[1] >= -0.002 && a.bounds.min[1] <= 0.02)) {
    fail(`${tag}: ground origin is not at y = 0 (minY = ${round(a.bounds.min[1], 4)})`);
  }
  if (!(a.bounds.max[1] >= 0.5)) fail(`${tag}: maxY suspiciously low (${round(a.bounds.max[1])})`);
  const centreX = (a.bounds.min[0] + a.bounds.max[0]) / 2;
  if (Math.abs(centreX) > 0.08) fail(`${tag}: not centred on x (centre = ${round(centreX)} m)`);
  if (!(a.triangles >= 100)) fail(`${tag}: only ${a.triangles} triangles`);
  if (!(a.triangles <= asset.limits.triangles)) fail(`${tag}: ${a.triangles} triangles exceeds ${asset.limits.triangles}`);
  if (a.triangles > MAX_TRIS) fail(`${tag}: ${a.triangles} triangles exceeds the pack budget of ${MAX_TRIS}`);
  if (a.bytes > MAX_BYTES) fail(`${tag}: ${a.bytes} bytes exceeds the 2 MB budget`);

  // --- collision footprint
  const isBoundsFootprint = !asset.footprint;
  const fp = isBoundsFootprint
    ? { minX: a.bounds.min[0], maxX: a.bounds.max[0], minZ: a.bounds.min[2], maxZ: a.bounds.max[2] }
    : asset.footprint;
  if (!isBoundsFootprint) {
    if (!(fp.minX >= a.bounds.min[0] - 0.001 && fp.maxX <= a.bounds.max[0] + 0.001 && fp.minZ >= a.bounds.min[2] - 0.001 && fp.maxZ <= a.bounds.max[2] + 0.001)) {
      fail(`${tag}: declared collision footprint lies outside the measured bounds`);
    }
    // every vertex below the sail zone must sit inside the declared footprint
    const cut = 1.25;
    let outside = 0;
    let low = 0;
    for (const p of a.allVerts) {
      if (p[1] > cut) continue;
      low++;
      if (p[0] < fp.minX - 0.02 || p[0] > fp.maxX + 0.02 || p[2] < fp.minZ - 0.02 || p[2] > fp.maxZ + 0.02) outside++;
    }
    if (low === 0) fail(`${tag}: no ground-level geometry for footprint check`);
    if (outside > 0) fail(`${tag}: ${outside} of ${low} ground-level vertices lie outside the declared collision footprint`);
    const fpW = fp.maxX - fp.minX;
    const fpD = fp.maxZ - fp.minZ;
    if (fpW < 2.0 || fpW > 2.8 || fpD < 2.0 || fpD > 2.8) fail(`${tag}: collision footprint ${round(fpW, 2)} × ${round(fpD, 2)} m is outside 2.0–2.8 m`);
  }

  // --- Baku build report cross-check (optional)
  const reportFile = join(BUILD_DIR, `${asset.id}.json`);
  let report = null;
  if (existsSync(reportFile)) {
    try {
      report = JSON.parse(readFileSync(reportFile, 'utf8'));
    } catch (e) {
      fail(`${tag}: Baku report ${reportFile} is not valid JSON: ${e.message}`);
    }
  } else {
    warn(`${tag}: no Baku build report at ${reportFile}; skipped export/render cross-check`);
  }
  if (report) {
    const res = report.result || report;
    const exp = res.export || {};
    const rnd = res.render || {};
    if (exp.objects !== 1) fail(`${tag}: Baku export reports ${exp.objects} objects, expected 1`);
    if (Math.abs(exp.triangles - a.triangles) > 0) fail(`${tag}: triangle mismatch Baku=${exp.triangles} vs parsed=${a.triangles}`);
    if (Math.abs(exp.vertices - a.vertices) > 0) fail(`${tag}: vertex mismatch Baku=${exp.vertices} vs parsed=${a.vertices}`);
    if (Math.abs(exp.bytes - a.bytes) > 0) fail(`${tag}: byte mismatch Baku=${exp.bytes} vs parsed=${a.bytes}`);
    for (const k of ['x', 'y', 'z']) {
      const i = { x: 0, y: 1, z: 2 }[k];
      if (Math.abs(exp.bounds_yup.max[i] - a.bounds.max[i]) > 0.002 || Math.abs(exp.bounds_yup.min[i] - a.bounds.min[i]) > 0.002) {
        fail(`${tag}: bounds mismatch on ${k} vs Baku report`);
      }
    }
    if (rnd.stats) {
      if (rnd.stats.is_blank) fail(`${tag}: Baku render reports a blank preview`);
      if (rnd.stats.clipped_pct > 0) fail(`${tag}: Baku render clipped_pct = ${rnd.stats.clipped_pct}`);
      if (rnd.stats.mean_luma < 0.2 || rnd.stats.mean_luma > 0.95) fail(`${tag}: preview mean_luma ${rnd.stats.mean_luma} out of [0.2, 0.95]`);
      if (rnd.path) {
        const p = join(PREVIEW_DIR, asset.preview);
        if (!existsSync(p)) fail(`${tag}: preview PNG missing: ${p}`);
        else if (statSync(p).size !== readFileSync(p).length) fail(`${tag}: preview PNG unreadable`);
      }
    } else {
      warn(`${tag}: Baku report has no render stats`);
    }
    if (Array.isArray(rnd.warnings) && rnd.warnings.length) warn(`${tag}: Baku render warnings: ${rnd.warnings.join('; ')}`);
  }

  const matList = a.usedMaterials
    .slice()
    .sort((m, n) => m.name.localeCompare(n.name))
    .map((m) => ({
      name: m.name,
      baseColor: m.baseColor,
      metallic: m.metallic,
      roughness: m.roughness,
      ...(m.emissiveColor ? { emissiveColor: m.emissiveColor, emissiveStrength: m.emissiveStrength } : {}),
      doubleSided: m.doubleSided,
    }));

  parsed[parsed.length - 1].summary = {
    id: asset.id,
    file: asset.file,
    name: asset.name,
    description: asset.description,
    object: asset.object,
    dimensions: { width: round(dim.width), height: round(dim.height), depth: round(dim.depth) },
    footprint: { minX: round(fp.minX), maxX: round(fp.maxX), minZ: round(fp.minZ), maxZ: round(fp.maxZ) },
    footprintSource: isBoundsFootprint ? 'measured XZ bounds' : 'declared collision footprint (tower base + stoop; sails overhang)',
    ...(asset.footprintNote ? { footprintNote: asset.footprintNote } : {}),
    bounds: {
      minX: round(a.bounds.min[0]), minY: round(a.bounds.min[1]), minZ: round(a.bounds.min[2]),
      maxX: round(a.bounds.max[0]), maxY: round(a.bounds.max[1]), maxZ: round(a.bounds.max[2]),
    },
    triangles: a.triangles,
    vertices: a.vertices,
    bytes: a.bytes,
    materialCount: matList.length,
    materials: matList,
    emissiveMaterials: matList.filter((m) => m.emissiveColor).map((m) => m.name),
    extensionsUsed: a.json.extensionsUsed || [],
    preview: `previews/buildings/${asset.preview}`,
    generator:
      'scripts/world-assets/hm-buildings/buildings.js (Baku 0.7.5 / Psychoscript), params.style = "alderwick"; style layer scripts/world-assets/hm-buildings/lib/alderwick.mjs',
    style: 'alderwick-1',
    sign: asset.sign ?? null,
    styleNote: asset.styleNote || null,
    original: 'Original procedural Alderwick town-kit work for Creaton; no third-party or extracted assets.',
    license: LICENSE.assets,
    features: asset.features,
    doorNote: asset.doorNote,
    prompt: asset.prompt,
    budgets: { triangles: asset.limits.triangles, bytes: MAX_BYTES },
    previewCamera: asset.previewCamera,
    previewNote: asset.previewNote,
  };

  // --- preview PNG
  const previewFile = join(PREVIEW_DIR, asset.preview);
  if (!existsSync(previewFile)) {
    fail(`${tag}: preview PNG missing (${relative(REPO, previewFile)})`);
  } else {
    try {
      const info = pngInfo(previewFile);
      if (info.width !== 1024 || info.height !== 768) fail(`${tag}: preview is ${info.width}x${info.height}, expected 1024x768`);
      if (info.bytes < 60 * 1024) fail(`${tag}: preview PNG is suspiciously small (${info.bytes} bytes)`);
      previews.push({ asset: asset.id, file: `previews/buildings/${asset.preview}`, ...info });
    } catch (e) {
      fail(`${tag}: preview PNG invalid: ${e.message}`);
    }
  }

  console.log(
    `  [${failures.filter((f) => f.startsWith(asset.id)).length ? '!!' : 'ok'}] ${asset.id.padEnd(13)} ` +
      `${dim.width.toFixed(2)} × ${dim.height.toFixed(2)} × ${dim.depth.toFixed(2)} m  |  ${fmt(a.triangles).padStart(6)} tris  |  ` +
      `${fmt(a.vertices).padStart(6)} verts  |  ${(a.bytes / 1024).toFixed(0).padStart(4)} KB  |  ${matList.length} mats`,
  );
  if (failures.length === failStart) {
    ok(`${asset.id}: GLB parsed; ${a.triangles} tris / ${a.bytes} bytes; ${dim.width.toFixed(2)}×${dim.height.toFixed(2)}×${dim.depth.toFixed(2)} m; ` +
      `ground at y=0; ${matList.length} used materials; front reads, budgets and footprint OK`);
  }
}

// ----------------------------------- Khronos glTF-Validator (optional) ------
// The npm package is not a repo dependency. When it is resolvable (global /
// NODE_PATH / --gltf-validator-dir), run it on every GLB and record the
// results in the manifest; any reported error fails the validation.
const khronos = {
  available: false,
  package: 'gltf-validator',
  note: 'Optional external check. Install outside the repo: npm install --prefix /tmp/alderwick-kit-tools gltf-validator; then pass --gltf-validator-dir /tmp/alderwick-kit-tools/node_modules.',
};
let khronosModule = null;
try {
  const req = createRequire(import.meta.url);
  khronosModule = GLTF_VALIDATOR_DIR ? req(join(GLTF_VALIDATOR_DIR, 'gltf-validator')) : req('gltf-validator');
} catch (e) {
  khronos.whyNot = e.code || e.message;
}
if (khronosModule) {
  khronos.available = true;
  khronos.assets = [];
  for (const p of parsed) {
    const buf = readFileSync(p.file);
    let report;
    try {
      report = await khronosModule.validateBytes(new Uint8Array(buf), {
        uri: p.asset.file,
        format: 'glb',
        writeTimestamp: false,
        maxIssues: 1000,
      });
    } catch (e) {
      fail(`${p.asset.id}: Khronos glTF-Validator threw: ${e.message}`);
      continue;
    }
    const issues = report.issues || {};
    const row = {
      asset: p.asset.id,
      file: p.asset.file,
      validatorVersion: report.validatorVersion || null,
      errors: issues.numErrors || 0,
      warnings: issues.numWarnings || 0,
      infos: issues.numInfos || 0,
      hints: issues.numHints || 0,
      messages: (issues.messages || []).map((m) => ({
        code: m.code,
        message: m.message,
        severity: m.severity,
        pointer: m.pointer,
      })),
    };
    khronos.assets.push(row);
    if (row.errors > 0) {
      const detail = row.messages
        .filter((m) => m.severity === 0)
        .slice(0, 6)
        .map((m) => `${m.code}: ${m.message}`)
        .join(' | ');
      fail(`${p.asset.id}: Khronos glTF-Validator reported ${row.errors} error(s)${detail ? ' — ' + detail : ''}`);
    } else if (row.warnings > 0) {
      warn(`${p.asset.id}: Khronos glTF-Validator: 0 errors, ${row.warnings} warning(s), ${row.infos} info(s), ${row.hints} hint(s)`);
      ok(`${p.asset.id}: Khronos glTF-Validator 0 errors (${row.warnings} warning(s))`);
    } else {
      ok(`${p.asset.id}: Khronos glTF-Validator clean (0 errors, 0 warnings, ${row.infos} info(s), ${row.hints} hint(s))`);
    }
  }
  khronos.summary = {
    validatorVersion: khronos.assets[0]?.validatorVersion || null,
    assets: khronos.assets.length,
    errors: khronos.assets.reduce((n, r) => n + r.errors, 0),
    warnings: khronos.assets.reduce((n, r) => n + r.warnings, 0),
    infos: khronos.assets.reduce((n, r) => n + r.infos, 0),
    hints: khronos.assets.reduce((n, r) => n + r.hints, 0),
  };
} else {
  warn(
    `Khronos glTF-Validator not available (${khronos.whyNot || 'not resolvable'}); skipped. ` +
      'Install it outside the repo and rerun with --gltf-validator-dir to include it in the manifest.',
  );
}

// ------------------------------------------------------- contact sheet PNG ---
const sheetFile = join(PREVIEW_DIR, 'contact-sheet.png');
if (!existsSync(sheetFile)) {
  fail('contact-sheet.png: missing preview (run run.sh to regenerate)');
} else {
  try {
    const info = pngInfo(sheetFile);
    if (info.width < 1200 || info.height < 600) fail(`contact-sheet.png: unexpected size ${info.width}x${info.height}`);
    if (info.bytes < 150 * 1024) fail(`contact-sheet.png: suspiciously small (${info.bytes} bytes)`);
    previews.push({ asset: 'all', file: 'previews/buildings/contact-sheet.png', ...info });
    ok(`contact-sheet.png: ${info.width}×${info.height}, ${fmt(info.bytes)} bytes`);
  } catch (e) {
    fail(`contact-sheet.png: invalid PNG: ${e.message}`);
  }
}

// ------------------------------------------------------ stray-file checks ----
const expectedGlbs = new Set(ASSETS.map((a) => a.file));
const expectedPublic = new Set([...expectedGlbs, 'manifest.json']);
const expectedPreviews = new Set([...ASSETS.map((a) => a.preview), 'contact-sheet.png']);
const allPublic = existsSync(PUBLIC_DIR) ? readdirSync(PUBLIC_DIR) : [];
const allPreviews = existsSync(PREVIEW_DIR) ? readdirSync(PREVIEW_DIR) : [];
// Hidden entries (e.g. Baku's transient .ba-export-* work dirs) and any other
// stray files are hard failures: the client copies these trees verbatim.
for (const f of allPublic) {
  if (f.startsWith('.')) fail(`hidden/temp entry in buildings/: ${f} (keep Baku export staging under /tmp)`);
  else if (!expectedPublic.has(f)) fail(`unexpected entry in buildings/: ${f}`);
}
for (const f of allPreviews) {
  if (f.startsWith('.')) fail(`hidden/temp entry in previews/buildings/: ${f}`);
  else if (!expectedPreviews.has(f)) fail(`unexpected entry in previews/buildings/: ${f}`);
}
const actualPublic = allPublic.filter((f) => !f.startsWith('.'));
const actualPreviews = allPreviews.filter((f) => !f.startsWith('.'));
for (const f of expectedPublic) if (f !== 'manifest.json' && !actualPublic.includes(f)) fail(`expected GLB missing from buildings/: ${f}`);
for (const f of expectedPreviews) if (!actualPreviews.includes(f)) fail(`expected preview missing from previews/buildings/: ${f}`);
if (failures.length === 0) ok('folder audit: exactly the expected GLBs, manifest and preview PNGs (no stray files)');

// ------------------------------------------------------------- manifest ------
if (failures.length) {
  console.error(`\nFAILED — ${failures.length} check(s) failed; manifest was NOT written.`);
  for (const f of failures) console.error('  ✗ ' + f);
  for (const w of warnings) console.warn('  ! ' + w);
  process.exit(1);
}

const manifest = {
  schema: PACK.schema,
  pack: {
    id: PACK.id,
    branch: PACK.branch,
    title: PACK.title,
    summary: PACK.summary,
    generatorScripts: PACK.generatorScripts,
    styleLayer: PACK.styleLayer,
    assetsDir: PACK.assetsDir,
    previewsDir: PACK.previewsDir,
    conventions: {
      units: CONVENTIONS.units,
      up: CONVENTIONS.up,
      front: CONVENTIONS.front,
      origin: CONVENTIONS.origin,
      shading: CONVENTIONS.shading,
      materials: CONVENTIONS.materials,
      gltfExtensions: CONVENTIONS.gltfExtensions,
      animations: CONVENTIONS.animations,
      lod: CONVENTIONS.lod,
      collision: CONVENTIONS.collision,
      text: CONVENTIONS.text,
    },
  },
  tooling: {
    name: 'Baku',
    testedVersion: '0.7.5',
    install: 'curl -fsSL https://anoma.ly/release/baku/cli/stable/install | sh',
    runtime: 'Baku-bundled Blender 5.3 (in-process bpy), EEVEE on Apple Silicon (Metal) GPU',
    language: 'Psychoscript (Baku JavaScript dialect of Blender bpy)',
    generator: 'scripts/world-assets/hm-buildings/buildings.js',
    invocation: '{"style":"alderwick","asset":"<id>","outDir":"<stage>","previewDir":"<stage>"} (run.sh passes absolute stage paths)',
    helpers: [
      'scripts/world-assets/hm-buildings/lib/geo.js — adapted from scripts/world-assets/spike/lib/geo.js plus slab/lettering helpers',
      'scripts/world-assets/hm-buildings/lib/stage.js — adapted from scripts/world-assets/spike/lib/stage.js',
      'scripts/world-assets/hm-buildings/lib/preview.js — preview-only set dressing and produce crates',
      'scripts/world-assets/hm-buildings/lib/alderwick.mjs — Alderwick palette overrides, sign text/fit, golden-hour preview stage and meeting-house identity (pure data)',
      'scripts/world-assets/alderwick-kit/assets.mjs — Alderwick pack metadata and manifest source of truth',
      'scripts/world-assets/alderwick-kit/validate.mjs — Alderwick validator + manifest writer',
    ],
    validation:
      'scripts/world-assets/alderwick-kit/validate.mjs (parses every GLB from bytes, checks envelopes and front reads; optional Khronos glTF-Validator)',
    buildCommand: 'bash scripts/world-assets/alderwick-kit/run.sh',
    validateCommand:
      'node scripts/world-assets/alderwick-kit/validate.mjs --build-dir /tmp/creaton-alderwick-kit-build [--gltf-validator-dir /tmp/alderwick-kit-tools/node_modules]',
    render: {
      engine: 'BLENDER_EEVEE',
      viewTransform: 'Standard',
      look: 'None',
      exposure: 0,
      previewSize: '1024x768',
      samples: '48',
      lighting:
        'Alderwick golden-hour stage: amber-horizon / soft-blue-zenith world sky, stronger warm key sun and cool shadowless fill sun; one preview-only olive grass ground plane',
      contactSheet: '3 columns x 2 rows of 800x600 tiles (Baku render.contact_sheet), one tile per asset',
    },
    license: LICENSE.tooling,
  },
  license: LICENSE,
  conventions: CONVENTIONS,
  palette: PALETTE,
  style: STYLE,
  budgets: {
    maxTrianglesPerAsset: MAX_TRIS,
    maxBytesPerAsset: MAX_BYTES,
    perAssetEnvelopes: Object.fromEntries(
      ASSETS.map((a) => [a.id, { width: a.limits.width, height: a.limits.height, depth: a.limits.depth, triangles: a.limits.triangles }]),
    ),
    groundOrigin: 'minY of every GLB lies in [-0.002, 0.02] (pack geometry starts at y = 0)',
    noTextures: true,
    noAnimations: true,
    singleLod: true,
    singleMeshNodePerGlb: true,
  },
  assets: parsed.map((p) => p.summary),
  previews: previews.map((p) => ({
    asset: p.asset,
    file: p.file,
    width: p.width,
    height: p.height,
    bytes: p.bytes,
  })),
  validation: {
    status: 'passed',
    manifestWrittenOnlyWhenAllChecksPass: true,
    glbParser:
      'scripts/world-assets/alderwick-kit/validate.mjs: container + JSON + BIN accessors parsed by hand; POSITION/NORMAL and indices measured from bytes',
    khronosGltfValidator: khronos,
    checkGroups: [
      'GLB container, glTF 2.0, single mesh node named per asset',
      'no images / textures / samplers / UVs / skins / animations / cameras / lights',
      'materials double-sided with valid base colours; only POSITION + NORMAL attributes; allowed extensions only',
      'dimensions within per-asset envelopes; ground origin at y=0; centred on x; budgets <= 12k tris and <= 2 MB',
      'front (+Z) feature reads from per-material bounds: doors, windows, SHARE / PANTRY / HALL lettering, plaque, sails, oculus, belfry, flower boxes, lanterns',
      'collision footprint present for every asset; windmill footprint covers all geometry below 1.25 m and is 2.0-2.8 m',
      'Baku build reports (when present) cross-checked for objects, triangles, vertices, bytes, bounds and non-blank / unclipped renders',
      'Khronos glTF-Validator (when resolvable) reports zero errors per GLB; results recorded here',
      'preview PNGs parsed for signature + IHDR dimensions; expected/extra files audited; any hidden or temporary entry in the public asset/preview folders is a hard failure',
    ],
    counts: {
      assets: parsed.length,
      glbsParsed: parsed.length,
      previews: previews.length,
      passedChecks: passes.length,
      warnings: warnings.length,
    },
    notes: [
      'No timestamps are written, so clean rebuilds leave manifest.json byte-stable.',
      'The windmill footprint is deliberately the tower base plus front stoop (2.4 x 2.65 m); the ~3.2 m sail span overhangs it at ~3-5.9 m height, so it is excluded from ground collision.',
      'Material names keep their legacy HM_* identifiers; the Alderwick palette resolves them to honey/sage/slate/teal base colours. See palette + style.changes.',
      'The five primary variants reuse the original HM procedural geometry. Only the shipping-bin SHARE lettering pitch (px 0.034 -> 0.028) changed to fit between the leaf motifs; the store PANTRY sign uses the same pitch and board. The meeting house is new original geometry.',
      'The HM pack (gameweb/public/world-assets/hm/**) and its generator defaults are untouched; params.style omitted or "hm" reproduces the HM outputs byte-for-byte.',
    ],
  },
};

if (!NO_WRITE) {
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
}
console.log('');
for (const p of passes.slice(-4)) console.log('  ✓ ' + p);
if (warnings.length) {
  console.log(`  ${warnings.length} warning(s):`);
  for (const w of warnings) console.warn('  ! ' + w);
}
console.log(`PASSED — ${parsed.length} GLBs, ${previews.length} previews, ${passes.length} checks${warnings.length ? `, ${warnings.length} warning(s)` : ''}.`);
console.log(`${NO_WRITE ? 'manifest NOT written (--no-write)' : 'manifest: ' + relative(REPO, MANIFEST)}`);
