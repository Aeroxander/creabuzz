// HM crop stage generator — Baku / Psychoscript.
//
// Builds every crop's five growth stages as original procedural low-poly meshes
// and exports one combined GLB per crop with the five stage nodes laid out along
// +X at -1.6, -0.8, 0, 0.8, 1.6 metres. Each stage has its own origin on the
// soil line (glTF y = 0) and faces +Z.
//
// Run through scripts/world-assets/hm-crops/run.sh, or directly (warm session):
//   ba --session hm-crops session.reset --width 1024 --height 768 --samples 32
//   ba --session hm-crops script scripts/world-assets/hm-crops/build-crops.js \
//      --root . --timeout_ms 900000 \
//      --params '{"outDir":"gameweb/public/world-assets/hm/crops"}'
//
// Params:
//   outDir          output directory for crop-<id>.glb (required, inside --root)
//   includeFlowers  true (default) to also build the 4 optional flower extras
//   (preview renders are handled by preview-crops.js in the same session, called by run.sh)
//   only            "turnip,corn" to build a subset (debugging)
//
// Returns a JSON build report (the shell wrapper stores it in the /tmp build
// dir); scripts/world-assets/hm-crops/validate.mjs writes manifest.json after
// measuring the GLBs on disk.
import bpy from 'bpy';
import { MeshBuilder } from './lib/geo.js';
import { applyPalette } from './lib/palette.js';
import { CROP_META, FLOWER_META, STAGE_LABELS, STAGE_X } from './crops.mjs';
import { BUILDERS } from './crops/index.js';

const OUT = String(params.outDir || '');
if (!OUT) throw new Error('params.outDir is required (e.g. "gameweb/public/world-assets/hm/crops")');
const includeFlowers = !(params.includeFlowers === false || params.includeFlowers === 'false');
const only = params.only ? String(params.only).split(',').map((s) => s.trim()).filter(Boolean) : null;

applyPalette();

const selected = [...CROP_META, ...(includeFlowers ? FLOWER_META : [])].filter((crop) => !only || only.includes(crop.id));
if (selected.length === 0) throw new Error('no crops selected');

function measure(b) {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const [x, y, z] of b.verts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  let triangles = 0;
  for (const f of b.faces) triangles += Math.max(0, f.length - 2);
  const round = (v, d = 4) => Number(v.toFixed(d));
  return {
    vertices: b.verts.length,
    triangles,
    height: round(maxZ),
    width: round(Math.max(maxX - minX, maxY - minY)),
    depth: round(maxY - minY),
    bounds: {
      min: [round(minX), round(minY), round(minZ)],
      max: [round(maxX), round(maxY), round(maxZ)],
    },
  };
}

const report = { generator: 'scripts/world-assets/hm-crops/build-crops.js', crops: [] };

for (const crop of selected) {
  const build = BUILDERS[crop.id];
  if (typeof build !== 'function') throw new Error(`no builder registered for crop "${crop.id}"`);

  const names = [];
  const stageStats = [];
  for (let n = 1; n <= 5; n++) {
    const name = `${crop.nodePrefix}_Stage_${n}`;
    const b = new MeshBuilder();
    build(b, n);
    const local = measure(b);
    if (local.bounds.min[2] < -0.004) {
      throw new Error(`${crop.id} stage ${n} dips below the soil line (min z ${local.bounds.min[2]})`);
    }
    const ob = b.build(name);
    ob.location = [STAGE_X[n - 1], 0, 0];
    names.push(name);
    stageStats.push({
      stage: n,
      label: STAGE_LABELS[n - 1],
      node: name,
      x: STAGE_X[n - 1],
      vertices: local.vertices,
      triangles: local.triangles,
      height: local.height,
      width: local.width,
      depth: local.depth,
      bounds: local.bounds,
    });
  }
  bpy.context.view_layer.update();

  const file = `crop-${crop.id}.glb`;
  const res = await ba.export.glb({ path: `${OUT}/${file}`, objects: names });
  report.crops.push({
    id: crop.id,
    name: crop.name,
    file,
    stages: stageStats,
    export: {
      path: res.path,
      bytes: res.bytes,
      triangles: res.triangles,
      vertices: res.vertices,
      bounds_yup: res.bounds_yup,
      degenerate_tris: res.degenerate_tris,
    },
  });
}

return report;
