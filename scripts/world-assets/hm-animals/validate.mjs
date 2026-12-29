#!/usr/bin/env node
// validate.mjs — independent validator + manifest writer for the farm-animal pack.
//
// This script does NOT trust the generator's report: it re-parses every GLB
// byte-for-byte, rebuilds the skinning and the four-legged clips from the GLB
// data alone (node rest pose, inverse bind matrices, accessors, animation
// samplers), and checks heights, budgets, clip names/durations, loop closure,
// in-place motion and foot grounding at keys and between keys. It then runs
// Khronos glTF-Validator, rebuilds each animal in memory to prove the
// byte-identical repeatability of the generator, checks the preview PNGs and
// writes the manifest.
//
// Usage: node scripts/world-assets/hm-animals/validate.mjs [--no-manifest]
//        GLTF_VALIDATOR_MODULE=/path/to/gltf-validator to override auto-detect.
// Exits non-zero on any failure.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANIMALS, ANIMAL_ORDER, CLIP_CONTRACT, LICENSE_NOTE, MANIFEST_SCHEMA, PACK_ID } from './animals.mjs';
import { buildAnimal } from './hm-animals.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const PUBLIC_DIR = resolve(REPO, 'gameweb/public/world-assets/hm/animals');
const PREVIEW_DIR = resolve(REPO, 'gameweb/public/world-assets/hm/previews/animals');
const MANIFEST = join(PUBLIC_DIR, 'manifest.json');
const args = process.argv.slice(2);
const writeManifest = !args.includes('--no-manifest');

const errors = [];
const warnings = [];
const fail = (m) => errors.push(m);
const warn = (m) => warnings.push(m);
const rel = (p) => (p.startsWith(REPO + '/') ? p.slice(REPO.length + 1) : p);
const fmt = (v, n = 4) => Number(v.toFixed(n));

// The contract is restated here on purpose, independently of the generator data.
const EXPECTED_CLIPS = {
  dog: [{ name: 'Idle', range: [2.0, 3.0] }, { name: 'Walk', range: [0.8, 1.2] }, { name: 'Run', range: [0.6, 1.0] }],
  hen: [{ name: 'Idle', range: [2.0, 3.0] }, { name: 'Walk', range: [0.8, 1.2] }],
  cow: [{ name: 'Idle', range: [2.0, 3.0] }, { name: 'Walk', range: [0.8, 1.2] }],
  sheep: [{ name: 'Idle', range: [2.0, 3.0] }, { name: 'Walk', range: [0.8, 1.2] }],
};
const BUDGET = {
  dog: { height: [0.55, 0.75], length: [0.75, 1.0] },
  hen: { height: [0.35, 0.5] },
  cow: { height: [1.1, 1.35] },
  sheep: { height: [0.75, 0.95] },
  triMax: 12000,
  bytesMax: 2_000_000,
  totalBytesMax: 6_000_000,
};
// Dog Run has a designed flight lift on two keys; grounded clips stay at 0.
const RUN_TARGETS = [0, 0.006, 0.03, 0.012, 0, 0.006, 0.03, 0.012, 0];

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
const LANES = { rotation: 4, translation: 3, scale: 3 };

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

// ----------------------------------------------------- linear algebra (FK) ---
const matIdentity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const matMul = (a, b) => {
  const o = new Array(16).fill(0);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) o[r * 4 + c] += a[r * 4 + k] * b[k * 4 + c];
  return o;
};
const matTRS = (t, q, s) => {
  const [x, y, z, w] = q;
  const r00 = 1 - 2 * (y * y + z * z), r01 = 2 * (x * y - z * w), r02 = 2 * (x * z + y * w);
  const r10 = 2 * (x * y + z * w), r11 = 1 - 2 * (x * x + z * z), r12 = 2 * (y * z - x * w);
  const r20 = 2 * (x * z - y * w), r21 = 2 * (y * z + x * w), r22 = 1 - 2 * (x * x + y * y);
  return [r00 * s[0], r01 * s[1], r02 * s[2], t[0], r10 * s[0], r11 * s[1], r12 * s[2], t[1], r20 * s[0], r21 * s[1], r22 * s[2], t[2], 0, 0, 0, 1];
};
const slerp = (a, b, t) => {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let bb = b;
  if (d < 0) {
    bb = b.map((v) => -v);
    d = -d;
  }
  if (d > 0.9995) {
    const q = a.map((v, i) => v + (bb[i] - v) * t);
    const n = Math.hypot(...q);
    return q.map((v) => v / n);
  }
  const th = Math.acos(Math.max(-1, Math.min(1, d)));
  const s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s;
  const wb = Math.sin(t * th) / s;
  return a.map((v, i) => v * wa + bb[i] * wb);
};

// One animation channel sample set, keyed by node index + path.
function clipTracks(json, bin, anim) {
  const times = accessor(json, bin, anim.samplers[0].input);
  const tracks = new Map();
  for (const ch of anim.channels) {
    const sampler = anim.samplers[ch.sampler];
    const lanes = LANES[ch.target.path];
    const out = accessor(json, bin, sampler.output);
    const keys = [];
    for (let k = 0; k < times.length; k++) keys.push(out.slice(k * lanes, k * lanes + lanes));
    tracks.set(`${ch.target.node}:${ch.target.path}`, { path: ch.target.path, node: ch.target.node, keys });
  }
  return { times, tracks };
}

// Skinning context reconstructed purely from the GLB.
function skinContext(json, bin) {
  const nodes = json.nodes;
  const parentOf = new Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => (n.children ?? []).forEach((c) => (parentOf[c] = i)));
  const skin = json.skins[0];
  const ibm = accessor(json, bin, skin.inverseBindMatrices);
  const jointIndex = new Map(skin.joints.map((node, j) => [node, j]));
  // Rest world position of each joint = sum of node translations along the
  // parent chain; the inverse bind matrix must be its pure-translation inverse.
  const restWorld = (n) => {
    let p = [0, 0, 0];
    for (let at = n; at >= 0; at = parentOf[at]) {
      const t = nodes[at].translation ?? [0, 0, 0];
      p = [p[0] + t[0], p[1] + t[1], p[2] + t[2]];
    }
    return p;
  };
  const ibmT = [];
  for (let j = 0; j < skin.joints.length; j++) {
    const m = ibm.slice(j * 16, j * 16 + 16);
    for (let k = 0; k < 16; k++) {
      if (k >= 12 && k <= 14) continue;
      const want = k === 0 || k === 5 || k === 10 || k === 15 ? 1 : 0;
      if (Math.abs(m[k] - want) > 1e-6) throw new Error(`inverse bind matrix for joint ${j} is not a pure translation inverse at ${k}`);
    }
    const rest = restWorld(skin.joints[j]);
    for (let a = 0; a < 3; a++) {
      if (Math.abs(m[12 + a] + rest[a]) > 1e-5) throw new Error(`inverse bind matrix for joint ${j} does not match the rest pose on axis ${a}`);
    }
    ibmT.push([m[12], m[13], m[14]]);
  }
  return { nodes, parentOf, skin, jointIndex, ibmT };
}

// Skinned vertex y minimum for a pose ({node: {t,q,s}}).
function lowestAt(ctx, tracks, times, t, meshVerts) {
  const { nodes, parentOf } = ctx;
  const world = new Array(nodes.length);
  const sample = (key) => {
    const tr = tracks.get(key);
    if (!tr) return null;
    const ts = times;
    let i = 0;
    while (i < ts.length - 2 && t > ts[i + 1]) i++;
    const a = Math.max(0, Math.min(1, (t - ts[i]) / (ts[i + 1] - ts[i])));
    const v0 = tr.keys[i];
    const v1 = tr.keys[Math.min(ts.length - 1, i + 1)];
    if (tr.path === 'rotation') return slerp(v0, v1, a);
    return v0.map((v, k) => v + (v1[k] - v) * a);
  };
  for (let n = 0; n < nodes.length; n++) {
    const node = nodes[n];
    const restT = node.translation ?? [0, 0, 0];
    const tr = sample(`${n}:translation`);
    const q = sample(`${n}:rotation`) ?? [0, 0, 0, 1];
    const s = sample(`${n}:scale`) ?? [1, 1, 1];
    const local = matTRS(tr ?? restT, q, s);
    world[n] = parentOf[n] >= 0 ? matMul(world[parentOf[n]], local) : local;
  }
  let lowest = Infinity;
  for (const v of meshVerts) {
    const j = ctx.jointIndex.get(v.node);
    if (j === undefined) continue;
    const w = world[v.node];
    const b = ctx.ibmT[j];
    const x = v.x + b[0], y = v.y + b[1], z = v.z + b[2];
    const py = w[4] * x + w[5] * y + w[6] * z + w[7];
    if (py < lowest) lowest = py;
  }
  return lowest;
}

// ------------------------------------------------------------- per-animal ----
function checkAnimal(id) {
  const spec = ANIMALS[id];
  const file = join(PUBLIC_DIR, spec.file);
  const r = { id, file: spec.file, errors: [], info: {} };
  const err = (m) => {
    r.errors.push(m);
    fail(`${spec.file}: ${m}`);
  };
  if (!existsSync(file)) {
    err('missing GLB');
    return r;
  }
  const bytes = readFileSync(file);
  const { errors: parseErrors, json, bin } = parseGlb(bytes);
  for (const e of parseErrors) err(`container: ${e}`);
  if (!json) return r;

  // --- generic contract checks ---------------------------------------------
  if (json.asset?.version !== '2.0') err('asset.version is not 2.0');
  if (!json.asset?.generator) err('asset.generator missing');
  if (json.extensionsUsed || json.extensionsRequired) err('extensions are not allowed');
  for (const key of ['textures', 'images', 'samplers', 'cameras', 'lights']) if (json[key]) err(`unexpected top-level ${key}`);
  if ((json.buffers ?? []).length !== 1) err('expected exactly one buffer');
  if (json.buffers?.[0]?.uri !== undefined) err('buffer must be embedded');
  if (json.buffers?.[0]?.byteLength !== bin.length) err('buffer byteLength does not match BIN chunk');
  if ((json.scenes ?? []).length !== 1 || json.scene !== 0) err('expected exactly one scene');
  if (!json.skins || json.skins.length !== 1) err('expected exactly one skin');
  if (!json.meshes || json.meshes.length !== 1) err('expected exactly one mesh');

  const nodes = json.nodes;
  const nameOf = (n) => nodes[n]?.name;
  const rigName = `${id[0].toUpperCase()}${id.slice(1)}Rig`;
  const bodyName = `${id[0].toUpperCase()}${id.slice(1)}Body`;
  if (nodes[0]?.name !== rigName) err(`node 0 is not the armature ${rigName}`);
  const meshNode = nodes.findIndex((n) => n.mesh !== undefined);
  if (meshNode < 0 || nodes[meshNode].name !== bodyName) err(`skinned mesh node must be named ${bodyName} and carry the mesh`);
  if (nodes[meshNode]?.skin !== 0) err('mesh node must reference skin 0');
  if (!json.scenes[0].nodes.includes(0) || !json.scenes[0].nodes.includes(meshNode)) err('scene roots must be the armature and the skinned mesh');
  if (nodes[0].children?.length !== 1 || nodes[0].children[0] !== 1) err('armature must have the Root joint as its only child');
  const parentOf = new Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => (n.children ?? []).forEach((c) => (parentOf[c] = i)));
  const skin = json.skins?.[0];
  const jointNodes = new Set(skin?.joints ?? []);
  for (const [i, n] of nodes.entries()) {
    if (jointNodes.has(i)) {
      if (n.mesh !== undefined) err(`joint ${n.name} carries a mesh`);
      if (i !== 1) {
        const allowedParent = jointNodes.has(parentOf[i]) || parentOf[i] === 0;
        if (!allowedParent) err(`joint ${n.name} has a non-joint parent`);
      }
    }
  }
  if (jointNodes.size !== nodes.length - 2) err(`expected ${nodes.length - 2} joints, found ${jointNodes.size}`);
  if (skin?.joints?.[0] !== 1 || skin?.skeleton !== 1) err('skin must start at the Root joint (node 1)');
  if (nameOf(1) !== 'Root') err('node 1 must be Root');
  if (Math.hypot(...(nodes[1]?.translation ?? [0, 0, 0])) > 1e-6) err('Root joint must sit at the origin');

  // --- skin / inverse bind matrices ----------------------------------------
  let ctx;
  try {
    ctx = skinContext(json, bin);
  } catch (error) {
    err(error.message);
    return r;
  }

  // --- mesh geometry ---------------------------------------------------------
  const mesh = json.meshes[0];
  const verts = [];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const usedJoints = new Set();
  let tris = 0;
  const materialUse = new Map();
  for (const [pi, prim] of mesh.primitives.entries()) {
    if (prim.mode !== undefined && prim.mode !== 4) err(`primitive ${pi} is not TRIANGLES`);
    if (prim.targets) err(`primitive ${pi} has morph targets`);
    const attrs = Object.keys(prim.attributes ?? {}).sort().join(',');
    if (attrs !== 'JOINTS_0,NORMAL,POSITION,WEIGHTS_0') err(`primitive ${pi} attributes are ${attrs}`);
    const pos = accessor(json, bin, prim.attributes.POSITION);
    const nrm = accessor(json, bin, prim.attributes.NORMAL);
    const jnt = accessor(json, bin, prim.attributes.JOINTS_0);
    const wgt = accessor(json, bin, prim.attributes.WEIGHTS_0);
    const idx = accessor(json, bin, prim.indices);
    const count = pos.length / 3;
    tris += idx.length / 3;
    if (json.accessors[prim.attributes.POSITION].min === undefined || json.accessors[prim.attributes.POSITION].max === undefined) err(`primitive ${pi} POSITION accessor lacks min/max`);
    for (let i = 0; i < count; i++) {
      const p = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
      for (let a = 0; a < 3; a++) {
        if (!(p[a] >= min[a])) min[a] = p[a];
        if (!(p[a] <= max[a])) max[a] = p[a];
      }
      const n = [nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]];
      if (Math.abs(Math.hypot(...n) - 1) > 1e-4) err(`primitive ${pi} vertex ${i} normal is not unit`);
      const hard = wgt[i * 4] === 1 && wgt[i * 4 + 1] === 0 && wgt[i * 4 + 2] === 0 && wgt[i * 4 + 3] === 0 && jnt[i * 4 + 1] === 0 && jnt[i * 4 + 2] === 0 && jnt[i * 4 + 3] === 0;
      if (!hard) err(`primitive ${pi} vertex ${i} is not a hard weight`);
      const j = jnt[i * 4];
      if (j >= skin.joints.length) err(`primitive ${pi} vertex ${i} joint out of range`);
      usedJoints.add(j);
      verts.push({ x: p[0], y: p[1], z: p[2], node: skin.joints[j] });
      if (p[1] < 0) err(`vertex below ground at y=${p[1]}`);
    }
    for (let t = 0; t < idx.length; t += 3) {
      const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
      if (a >= count || b >= count || c >= count) {
        err(`primitive ${pi} index out of range`);
        break;
      }
      const pa = [pos[a * 3], pos[a * 3 + 1], pos[a * 3 + 2]];
      const pb = [pos[b * 3], pos[b * 3 + 1], pos[b * 3 + 2]];
      const pc = [pos[c * 3], pos[c * 3 + 1], pos[c * 3 + 2]];
      const u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
      const v = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
      const geo = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const area = Math.hypot(...geo);
      if (area < 1e-10) {
        err(`primitive ${pi} triangle ${t / 3} is degenerate`);
        continue;
      }
      const gn = geo.map((q) => q / area);
      for (const vi of [a, b, c]) {
        const n = [nrm[vi * 3], nrm[vi * 3 + 1], nrm[vi * 3 + 2]];
        if (gn[0] * n[0] + gn[1] * n[1] + gn[2] * n[2] < 0.999) {
          err(`primitive ${pi} triangle ${t / 3} normal/winding mismatch`);
          break;
        }
      }
    }
    const mi = prim.material;
    if (mi === undefined || !json.materials?.[mi]) err(`primitive ${pi} has no material`);
    else {
      materialUse.set(mi, (materialUse.get(mi) ?? 0) + 1);
      const mat = json.materials[mi];
      if (mat.doubleSided !== true) err(`material ${mat.name} should be doubleSided`);
      if (!mat.pbrMetallicRoughness?.baseColorFactor || mat.pbrMetallicRoughness.baseColorFactor.length !== 4) err(`material ${mat.name} lacks baseColorFactor`);
      for (const key of ['baseColorTexture', 'metallicRoughnessTexture', 'normalTexture', 'occlusionTexture', 'emissiveTexture']) {
        if (mat.pbrMetallicRoughness?.[key] || mat[key]) err(`material ${mat.name} has a texture (${key})`);
      }
      if (mat.extensions) err(`material ${mat.name} has extensions`);
    }
  }
  if (usedJoints.has(0)) err('Root joint carries skinned vertices');
  for (let j = 1; j < skin.joints.length; j++) if (!usedJoints.has(j)) err(`joint ${nameOf(skin.joints[j])} has no skinned vertices`);
  for (let mi = 0; mi < json.materials.length; mi++) if (!materialUse.has(mi)) err(`material ${json.materials[mi].name} is unused`);

  // --- budgets / placement ---------------------------------------------------
  const H = max[1] - min[1];
  const L = max[2] - min[2];
  const W = max[0] - min[0];
  const budget = BUDGET[id];
  if (H < budget.height[0] || H > budget.height[1]) err(`height ${H.toFixed(3)} m outside ${budget.height[0]}–${budget.height[1]} m`);
  if (budget.length && (L < budget.length[0] || L > budget.length[1])) err(`length ${L.toFixed(3)} m outside ${budget.length[0]}–${budget.length[1]} m`);
  if (Math.abs(min[1]) > 0.002) err(`lowest vertex at y=${min[1].toFixed(4)}, expected 0`);
  if (tris > BUDGET.triMax) err(`${tris} triangles exceeds ${BUDGET.triMax}`);
  if (bytes.length > BUDGET.bytesMax) err(`${bytes.length} bytes exceeds ${BUDGET.bytesMax}`);
  // sole footprint centre: the lowest vertices (the paw/hoof contact points)
  let sx = 0, sz = 0, sn = 0;
  for (const v of verts) {
    if (v.y < 0.002) {
      sx += v.x;
      sz += v.z;
      sn++;
    }
  }
  const footX = sx / sn;
  const footZ = sz / sn;
  if (Math.abs(footX) > 0.06 || Math.abs(footZ) > 0.06) err(`footprint centre (${footX.toFixed(3)}, ${footZ.toFixed(3)}) is not under the origin`);
  if (!(max[2] > 0.1) || !(min[2] < -0.05)) err('animal does not face +Z / extend front-to-back around the origin');

  // --- animations -------------------------------------------------------------
  const expected = EXPECTED_CLIPS[id];
  const anims = json.animations ?? [];
  if (anims.length !== expected.length) err(`expected ${expected.length} clips (${expected.map((c) => c.name).join(', ')}), found ${anims.length}`);
  const clipReports = {};
  for (const ec of expected) {
    const anim = anims.find((a) => a.name === ec.name);
    if (!anim) {
      err(`missing required clip ${ec.name}`);
      continue;
    }
    const { times, tracks } = clipTracks(json, bin, anim);
    const duration = times[times.length - 1];
    if (Math.abs(times[0]) > 1e-9) err(`${anim.name}: first key is not at 0 s`);
    if (duration < ec.range[0] - 1e-6 || duration > ec.range[1] + 1e-6) err(`${anim.name}: duration ${duration} s outside ${ec.range[0]}–${ec.range[1]} s`);
    for (let k = 1; k < times.length; k++) if (!(times[k] > times[k - 1])) err(`${anim.name}: key times not strictly increasing`);
    for (const ch of anim.channels) {
      if (ch.target.path === 'translation' && nameOf(ch.target.node) !== 'Body') err(`${anim.name}: translation channel on ${nameOf(ch.target.node)} (only Body may bob)`);
      if (nameOf(ch.target.node) === 'Root') err(`${anim.name}: Root is animated; clips must be in place`);
      const sampler = anim.samplers[ch.sampler];
      if (sampler.interpolation !== 'LINEAR') err(`${anim.name}: sampler interpolation must be LINEAR`);
    }
    // loop closure: every channel's first and last value agree
    for (const [key, tr] of tracks) {
      const a = tr.keys[0];
      const b = tr.keys[tr.keys.length - 1];
      if (tr.path === 'rotation') {
        const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
        if (Math.abs(d - 1) > 1e-4) err(`${anim.name}: ${nameOf(tr.node)}.rotation does not loop (${d.toFixed(6)})`);
      } else {
        for (let k = 0; k < a.length; k++) if (Math.abs(a[k] - b[k]) > 1e-5) err(`${anim.name}: ${nameOf(tr.node)}.${tr.path}[${k}] does not loop`);
      }
    }
    // in-place: no net translation, body x/z only small weight shifts
    for (const [key, tr] of tracks) {
      if (tr.path !== 'translation') continue;
      if (Math.abs(tr.keys[0][0] - tr.keys[tr.keys.length - 1][0]) > 1e-5 || Math.abs(tr.keys[0][2] - tr.keys[tr.keys.length - 1][2]) > 1e-5) err(`${anim.name}: Body translation has net drift`);
      const maxXZ = Math.max(...tr.keys.map((k) => Math.max(Math.abs(k[0]), Math.abs(k[2]))));
      if (maxXZ > 0.06) err(`${anim.name}: Body horizontal offset ${maxXZ.toFixed(3)} m is too large for an in-place clip`);
    }
    if (!tracks.has(`${meshNode}:rotation`) && !tracks.size) err(`${anim.name}: empty animation`);
    // grounding from scratch: rebuild the skinned mesh at keys and sub-keys
    const ground = { keyMin: [], keyMax: [], sampledMin: Infinity, sampledMax: -Infinity };
    for (let k = 0; k < times.length; k++) {
      const y = lowestAt(ctx, tracks, times, times[k], verts);
      ground.keyMin.push(y);
      if (k < times.length - 1) {
        for (let s = 1; s < 8; s++) {
          const t = times[k] + ((times[k + 1] - times[k]) * s) / 8;
          const yy = lowestAt(ctx, tracks, times, t, verts);
          if (yy < ground.sampledMin) ground.sampledMin = yy;
          if (yy > ground.sampledMax) ground.sampledMax = yy;
        }
      }
    }
    ground.keyMinAll = Math.min(...ground.keyMin);
    ground.keyMaxAll = Math.max(...ground.keyMin);
    ground.sampledMin = Math.min(ground.sampledMin, ground.keyMinAll);
    ground.sampledMax = Math.max(ground.sampledMax, ground.keyMaxAll);
    if (anim.name === 'Run') {
      for (let k = 0; k < times.length; k++) if (Math.abs(ground.keyMin[k] - RUN_TARGETS[k]) > 0.003) err(`Run: key ${k} lowest skinned vertex ${ground.keyMin[k].toFixed(4)} m != designed target ${RUN_TARGETS[k]}`);
      if (ground.sampledMin < -0.012) err(`Run: skinned mesh sinks to ${ground.sampledMin.toFixed(4)} m between keys`);
      if (ground.sampledMax > 0.07) err(`Run: lowest skinned vertex rises to ${ground.sampledMax.toFixed(4)} m between keys`);
    } else {
      for (let k = 0; k < times.length; k++) if (Math.abs(ground.keyMin[k]) > 0.002) err(`${anim.name}: key ${k} lowest skinned vertex ${ground.keyMin[k].toFixed(4)} m is not grounded`);
      if (ground.sampledMin < -0.012) err(`${anim.name}: skinned mesh sinks to ${ground.sampledMin.toFixed(4)} m between keys`);
      if (ground.sampledMax > 0.03) err(`${anim.name}: lowest skinned vertex rises to ${ground.sampledMax.toFixed(4)} m between keys (feet leave the ground mid-step)`);
      const contacts = ground.keyMin.filter((y) => Math.abs(y) <= 0.002).length;
      if (contacts < Math.ceil(times.length * 0.6)) err(`${anim.name}: only ${contacts}/${times.length} keys are in ground contact`);
    }
    clipReports[anim.name] = {
      duration: fmt(duration, 3),
      keys: times.length,
      channels: anim.channels.length,
      loop: true,
      inPlace: true,
      groundKeyMin: fmt(ground.keyMinAll),
      groundKeyMax: fmt(ground.keyMaxAll),
      groundBetweenMin: fmt(ground.sampledMin),
      groundBetweenMax: fmt(ground.sampledMax),
    };
  }
  for (const anim of anims) if (!expected.some((c) => c.name === anim.name)) err(`unexpected clip ${anim.name}`);

  // --- previews ----------------------------------------------------------------
  const hero = join(PREVIEW_DIR, spec.heroFile);
  const heroInfo = pngInfo(hero);
  if (!heroInfo?.valid) err(`missing/invalid hero preview ${rel(hero)}`);
  else if (heroInfo.width !== 1024 || heroInfo.height !== 768) err(`hero preview ${spec.heroFile} is ${heroInfo.width}x${heroInfo.height}, expected 1024x768`);
  const turnaround = join(PREVIEW_DIR, `${id}-turnaround.png`);
  const ti = pngInfo(turnaround);
  if (!ti?.valid) err(`missing/invalid turnaround preview ${rel(turnaround)}`);
  else if (ti.width < 1400 || ti.height < 500) err(`turnaround ${id}-turnaround.png is ${ti.width}x${ti.height}, unexpectedly small`);

  // --- repeatability: rebuild in memory and compare bytes ---------------------
  let repeatable = false;
  try {
    const fresh = buildAnimal(id).glb;
    repeatable = fresh.equals(bytes);
    if (!repeatable) err('fresh in-memory rebuild differs from the bytes on disk');
  } catch (error) {
    err(`rebuild failed: ${error.message}`);
  }

  // stats
  r.info = {
    id,
    name: spec.name,
    role: spec.role,
    file: spec.file,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    height: fmt(H),
    length: fmt(L),
    width: fmt(W),
    groundY: fmt(min[1]),
    footprint: [fmt(footX), fmt(footZ)],
    triangles: tris,
    vertices: verts.length,
    materials: json.materials.length,
    materialNames: json.materials.map((m) => m.name),
    joints: jointNodes.size,
    jointNames: [...jointNodes].map((n) => nameOf(n)),
    clips: expected.map((c) => clipReports[c.name]).filter(Boolean),
    rig: { armature: rigName, meshNode: bodyName, skin: skin.name, rootNode: 'Root', hierarchy: Object.fromEntries([...jointNodes].filter((n) => n !== 1).map((n) => [nameOf(n), nameOf(parentOf[n])])) },
    budgets: `${BUDGET[id].height[0]}–${BUDGET[id].height[1]} m tall${BUDGET[id].length ? `, ${BUDGET[id].length[0]}–${BUDGET[id].length[1]} m long` : ''}, ≤ ${BUDGET.triMax} tris, ≤ ${BUDGET.bytesMax} bytes`,
    grounding: clipReports,
    repeatable,
    previews: {
      hero: { file: `previews/animals/${spec.heroFile}`, ...(heroInfo ?? {}) },
      turnaround: { file: `previews/animals/${id}-turnaround.png`, ...(ti ?? {}) },
    },
  };
  return r;
}

// ------------------------------------------------------------- run checks ----
const results = [];
for (const id of ANIMAL_ORDER) {
  const r = checkAnimal(id);
  results.push(r);
  const i = r.info ?? {};
  console.log(`${r.errors.length === 0 ? 'PASS' : 'FAIL'}  ${(i.file ?? id).padEnd(11)} ${i.height ?? '?'} m · ${i.length ?? '?'} m long · ${i.triangles ?? '?'} tris · ${i.vertices ?? '?'} verts · ${i.bytes ?? '?'} bytes · ${i.materials ?? '?'} materials · ${i.joints ?? '?'} joints · ${(i.clips ?? []).map((c) => `${c.duration}s`).join('/')} · rebuild ${i.repeatable ? 'identical' : 'DIFFERS'}`);
  for (const e of r.errors) console.log(`      ERROR: ${e}`);
}

// total pack size
const totalBytes = results.reduce((s, r) => s + (r.info?.bytes ?? 0), 0);
if (totalBytes > BUDGET.totalBytesMax) fail(`pack total ${totalBytes} bytes exceeds ${BUDGET.totalBytesMax}`);
console.log(`total GLB bytes: ${totalBytes} (budget ${BUDGET.totalBytesMax})`);

// stray files in the output directory
{
  const expectedFiles = new Set([...ANIMAL_ORDER.map((id) => ANIMALS[id].file), 'manifest.json']);
  for (const name of readdirSync(PUBLIC_DIR)) if (!expectedFiles.has(name)) warn(`unexpected file in animals/: ${name}`);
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
      for (const id of ANIMAL_ORDER) {
        const spec = ANIMALS[id];
        const file = join(PUBLIC_DIR, spec.file);
        const result = await validator.validateBytes(new Uint8Array(readFileSync(file)), { uri: spec.file });
        const issues = result.issues;
        validatorVersion = result.validatorVersion;
        files[spec.file] = {
          errors: issues.numErrors,
          warnings: issues.numWarnings,
          infos: issues.numInfos,
          hints: issues.numHints,
          messages: issues.messages.map((m) => ({ severity: m.severity, code: m.code, pointer: m.pointer, message: m.message })),
        };
        totals.errors += issues.numErrors;
        totals.warnings += issues.numWarnings;
        totals.infos += issues.numInfos;
        totals.hints += issues.numHints;
        if (issues.numErrors) fail(`${spec.file}: Khronos glTF-Validator reported ${issues.numErrors} error(s): ${issues.messages.filter((m) => m.severity === 0).map((m) => m.code).join(', ')}`);
        if (issues.numWarnings) fail(`${spec.file}: Khronos glTF-Validator reported ${issues.numWarnings} warning(s): ${issues.messages.filter((m) => m.severity === 1).map((m) => m.code).join(', ')}`);
      }
      khronos = { available: true, module: modulePath, validatorVersion, ...totals, files };
    } catch (error) {
      khronos = { available: false, note: `gltf-validator could not run: ${error.message}` };
      fail(`Khronos glTF-Validator could not run: ${error.message}`);
    }
  } else {
    fail('Khronos glTF-Validator not found (set GLTF_VALIDATOR_MODULE or install gltf-validator in /tmp/gltf-validator)');
  }
}

// -------------------------------------------------------------- manifest -----
const manifest = {
  schema: MANIFEST_SCHEMA,
  pack: {
    id: PACK_ID,
    title: 'Creaton farm animals — Biscuit the dog, Nutmeg the hen, Clover the cow and Poppy the sheep',
    summary:
      'Four original, procedurally modelled and skinned low-poly farm animals for the cozy /lab/world game, matching the warm storybook-chibi cast (big readable heads, chunky bodies, short legs, warm saturated earthy palette, glossy expressive eyes). Each GLB is a self-contained glTF 2.0 binary with Idle (2.4 s loop) and Walk (1.0 s loop); Biscuit also has Run (0.8 s loop). Faces +Z, origin at the feet centre on y = 0, in-place clips, flat-shaded flat-Principled materials with no textures, UVs, fonts, morph targets or third-party assets.',
    generatorScripts: 'scripts/world-assets/hm-animals/',
    generator: 'scripts/world-assets/hm-animals/hm-animals.mjs',
    assetsDir: 'gameweb/public/world-assets/hm/animals/',
    previewsDir: 'gameweb/public/world-assets/hm/previews/animals/',
    rebuild: 'bash scripts/world-assets/hm-animals/run.sh',
    validate: 'node scripts/world-assets/hm-animals/validate.mjs',
    docs: 'scripts/world-assets/hm-animals/README.md',
  },
  license: LICENSE_NOTE,
  originalWork: true,
  inspiration: 'The cozy farm-life genre and the idea of a chibi farm-animal cast; all names, designs, meshes, palettes, rigs and clips are original Creaton work.',
  provenance: {
    authored: 'New procedural geometry, materials, rigs and clip tables written for this pack (December 2026).',
    technicalBase: 'GLB container/animation writer adapted from this repo’s scripts/world-assets/hm-characters/hm-characters.mjs; generic flat-shaded mesh primitives adapted from scripts/world-assets/hm-characters/lib/mesh.mjs (originally adapted from scripts/world-assets/villager/villager.mjs). No third-party code or assets.',
    referenceOnly: 'The user-supplied Harvest Moon: Back to Nature decompilation and HM_BTN_HD_PACK texture/sprite replacement pack were available only as high-level reference for animal poses and colour mood. No file from either was opened into the generator, imported, traced, copied, sampled, embedded or included in tracked files. No Harvest Moon / Story of Seasons art, sprites, textures, names, story text or code is present.',
  },
  technicalContract: {
    format: 'glTF 2.0 binary (.glb), one embedded buffer, JSON + BIN chunks',
    skinned: true,
    units: 'metres',
    up: '+Y',
    facing: '+Z (nose / beak / face point +Z); +X is the animal’s left',
    origin: 'at the centre of the feet footprint, soles/hooves at y = 0',
    root: 'Root joint at (0, 0, 0); never animated',
    rigPattern: '<Name>Rig -> Root -> Body -> {Chest -> Neck -> Head -> ears/beak/comb/horns, tail chain} and Body -> leg chains + accessories; mesh node <Name>Body; skin <Name>Skin',
    weights: 'hard weights [1,0,0,0] (flat-shaded low-poly, one joint per vertex)',
    clips: {
      Idle: { duration: '2.4 s', loop: true, notes: 'Biscuit: breathing, curious head tilt, ear flop, tail wag; Nutmeg: look-around + peck + wing ruffle; Clover: breathing, ear flicks, tail swish, bell swing; Poppy: wool breathing, head tilt, ear flop, tail wiggle.' },
      Walk: { duration: '1.0 s', loop: true, notes: 'In-place diagonal trot for dog/cow/sheep, two-legged waddle + head-bob for the hen; every key grounded.' },
      Run: { duration: '0.8 s', loop: true, optional: true, only: 'dog', notes: 'Bouncy diagonal run with a small designed flight lift (max ~4 cm).' },
    },
    inPlace: 'Root has no animation channels. Only Body has a translation channel: a small lateral weight shift plus the grounding offset, returning to its start value.',
    ground: 'At every Idle/Walk key the lowest skinned vertex is solved to y = 0; between keys the lowest vertex stays within about [-1.2 cm, +3 cm] (Run: [0, +7 cm]). Validated by independent FK skinning from the GLB bytes.',
    load: 'Standard glTF 2.0 skinned loader (e.g. three.js GLTFLoader / engine Scene.prefab(bytes) + Animation.clip({ glb, animation: "Idle" | "Walk" | "Run" })). Clip names are exactly Idle, Walk and (dog only) Run.',
    noTextures: true,
    noMorphTargets: true,
    materials: 'Principled baseColorFactor only (sRGB palette converted to linear), matte fur roughness 0.84–0.93, glossier eyes/noses, a little metallic on brass tags, bells and buckles; doubleSided flat-shaded faces.',
  },
  animals: results.map((r) => ({
    ...r.info,
    path: `gameweb/public/world-assets/hm/animals/${r.file}`,
  })),
  integration: {
    publicDir: '/world-assets/hm/animals/',
    manifestUrl: '/world-assets/hm/animals/manifest.json',
    previewUrlBase: '/world-assets/hm/previews/animals/',
    ids: ANIMAL_ORDER,
    files: Object.fromEntries(ANIMAL_ORDER.map((id) => [id, ANIMS_FILE(id)])),
    clips: Object.fromEntries(ANIMAL_ORDER.map((id) => [id, EXPECTED_CLIPS[id].map((c) => c.name)])),
    suggestedHostNpcIds: { dog: 'biscuit', hen: 'nutmeg', cow: 'clover', sheep: 'poppy' },
    defaultClip: 'Idle',
    stationeryClip: 'Idle',
    movingClip: 'Walk',
    notes: 'Play Idle when a host NPC is stationary and Walk while it moves; both loop cleanly. For a faster movement state Biscuit can play Run. All four face +Z with the feet centre at the origin, so existing NPC placement/steering code can drop them in like the human cast. Sizes are larger than the 1.3 m chibi humans for cow/sheep and smaller for dog/hen, so pick a sensible follow distance/camera target height per species.',
  },
  previews: {
    dir: 'gameweb/public/world-assets/hm/previews/animals/',
    heroes: ANIMAL_ORDER.map((id) => ({ id, file: ANIMALS[id].heroFile })),
    turnarounds: ANIMAL_ORDER.map((id) => ({ id, file: `${id}-turnaround.png` })),
    renderer: 'Baku 0.7.5 / Blender 5.3 EEVEE; preview-only garden stage and studio backdrop (never exported into a GLB).',
  },
  validation: {
    generatorSelfCheck: {
      description: 'Built into hm-animals.mjs; runs on every generation and exits non-zero on failure.',
      checks: [
        'GLB container, chunks, embedded buffer, accessors, no textures/extensions/morph targets',
        'Nodes (armature + joints + skinned mesh), rest translations, hierarchy, skin joints and inverse bind matrices',
        'Unit flat normals, winding agreement, degenerate triangles, hard weights, joint coverage, material list and PBR values',
        'Bounds, height/length/width budgets, min y = 0, footprint centre, byte/triangle budgets',
        'Clip names/durations, strictly increasing keys, loop closure, in-place (Root untouched, only Body bobs), Body horizontal drift limit',
        'Grounding audit over every key plus 8 sub-key samples using forward kinematics on the real skinned mesh',
      ],
      result: 'PASS — see the generator output; rebuilt GLBs match the saved bytes exactly',
    },
    independentValidator: {
      script: 'scripts/world-assets/hm-animals/validate.mjs',
      description: 'Re-parses each GLB from bytes, rebuilds the skeleton, inverse bind matrices, skinning and clip interpolation independently of the generator, checks the full contract, rebuilds each animal in memory for SHA-256 repeatability, runs Khronos glTF-Validator, checks previews and writes this manifest.',
      result: errors.length === 0 ? 'PASS' : `FAIL (${errors.length} error${errors.length === 1 ? '' : 's'})`,
      animals: results.map((r) => ({ id: r.id, ok: r.errors.length === 0, errors: r.errors, repeatable: r.info?.repeatable ?? false })),
    },
    khronos,
    repeatability: {
      method: 'Rebuild each animal in memory with the deterministic generator and compare the bytes with the files on disk.',
      result: results.every((r) => r.info?.repeatable) ? `PASS (${results.length}/${results.length} byte-identical)` : 'FAIL',
      sha256: Object.fromEntries(results.map((r) => [r.id, r.info?.sha256])),
    },
    warnings,
    tooling: {
      node: `Node ${process.version} (repo Hermit toolchain); generator and validator use built-in modules only`,
      baku: 'Baku 0.7.5 with bundled Blender for hero + studio previews',
      khronos: khronos.available ? `gltf-validator ${khronos.validatorVersion}` : 'not available during this build',
    },
  },
  notDelivered: [
    'No in-engine browser smoke test was run from this asset task; the GLBs follow the same skinned glTF 2.0 contract as the existing character pack and were structurally validated, re-skinned independently and rendered in Baku.',
    'No human eyeball pass: the authoring model has no image input, so visual checks relied on geometry/FK audits, procedural preview renders and pixel/entropy checks of the PNGs.',
    'The optional hen peck/eat clip is folded into the hen Idle (a peck + look-around) rather than shipped as a separate clip, so the clip set stays exactly Idle + Walk (plus dog Run).',
  ],
};

function ANIMS_FILE(id) {
  return `gameweb/public/world-assets/hm/animals/${ANIMALS[id].file}`;
}

if (writeManifest && errors.length === 0) {
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`\nmanifest written: ${rel(MANIFEST)} (${statSync(MANIFEST).size} bytes)`);
}

console.log('');
console.log(`independent validator: ${errors.length === 0 ? 'PASS' : `FAIL (${errors.length} error${errors.length === 1 ? '' : 's'})`}`);
for (const w of warnings) console.log(`  warning: ${w}`);
for (const e of errors) console.log(`  error: ${e}`);
console.log(`khronos: ${khronos.available ? `${khronos.errors} errors, ${khronos.warnings} warnings, ${khronos.infos} infos, ${khronos.hints} hints (validator ${khronos.validatorVersion})` : khronos.note}`);
console.log(`repeatability: ${results.every((r) => r.info?.repeatable) ? 'PASS (byte-identical rebuild)' : 'FAIL'}`);
if (errors.length) process.exit(1);
