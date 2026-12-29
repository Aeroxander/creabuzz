// preview.js — optional Baku previews for the Nature pack (not an exporter).
//
// Run via run.sh, or:
//   MODELS="$(node scripts/world-assets/nature/preview-params.mjs)"
//   ba --session creaton-nature-preview session.reset --width 1024 --height 768 --samples 32
//   ba --session creaton-nature-preview script scripts/world-assets/nature/preview.js \
//      --root . --module_paths "$PWD/scripts/world-assets" --timeout_ms 900000 \
//      --params "{\"previewDir\":\"$PWD/gameweb/public/world-assets/nature/previews\",\"models\":$MODELS}"
//
// Imports each converted GLB with Blender's glTF importer, frames it from a
// three-quarter view against a neutral meadow stage, and writes a 1024x768 PNG.
// Preview-only sky, suns and ground never enter the GLBs.
import bpy from 'bpy';
import { sky, sun, ground, colorManagement, renderSettings } from '../spike/lib/stage.js';

const PREV = params.previewDir;
const MODELS = params.models;
if (!PREV || !Array.isArray(MODELS) || MODELS.length === 0) throw new Error('preview.js needs previewDir and a non-empty models array');

sky({ horizon: '#F7E8CE', zenith: '#9DBBD9', strength: 0.95 });
sun({ energy: 3.0, hex: '#FFF1DA', rotation: [0.95, 0, -0.55], angle: 0.14 });
sun({ energy: 0.7, hex: '#D8E6FF', rotation: [1.0, 0, 1.1], angle: 0.3, shadow: false, name: 'Prev_Fill' });
ground({ hex: '#81945B', size: 140, roughness: 0.96 });
colorManagement({ viewTransform: 'Standard', look: 'None', exposure: 0 });
renderSettings({ width: 1024, height: 768, samples: 48 });

const VERTICAL_FOV = 2 * Math.atan((36 * (3 / 4)) / (2 * 50));
const HORIZONTAL_FOV = 2 * Math.atan(36 / (2 * 50));
const AZIMUTH = 0.58;
const ELEVATION = 0.24;

const shots = [];
for (const model of MODELS) {
  const { min, max, size } = model.bounds;
  // glTF is Y-up; Blender is Z-up: (x, y, z) -> (x, -z, y).
  const target = [(min[0] + max[0]) / 2, -(min[2] + max[2]) / 2, (min[1] + max[1]) / 2];
  const apparentWidth = size[0] * Math.cos(AZIMUTH) + size[2] * Math.sin(AZIMUTH);
  const fitHeight = ((size[1] / 2) * 1.18) / Math.tan(VERTICAL_FOV / 2);
  const fitWidth = ((apparentWidth / 2) * 1.16) / Math.tan(HORIZONTAL_FOV / 2);
  const distance = Math.max(fitHeight, fitWidth) + size[2] * 0.3;
  const horizontal = distance * Math.cos(ELEVATION);
  const location = [
    target[0] + Math.sin(AZIMUTH) * horizontal,
    target[1] - Math.cos(AZIMUTH) * horizontal,
    target[2] + Math.sin(ELEVATION) * distance,
  ];

  const before = new Set(Array.from(bpy.data.objects));
  const imported = bpy.ops.import_scene.gltf({ filepath: `${params.outDir}/${model.id}.glb` });
  const added = Array.from(bpy.data.objects).filter((object) => !before.has(object));
  if (added.length === 0) throw new Error(`${model.id}: GLB import produced no objects`);
  const shot = await ba.render.frame({
    path: `${PREV}/${model.id}.png`,
    view: { location, target, lens: 50 },
    attach: 'none',
  });
  shots.push({ id: model.id, sourceModel: model.sourceModel, objects: added.length, view: { location, target, lens: 50 } });
  // Clear the imported objects so the next asset renders alone. Orphaned data
  // (meshes, materials, images) stays in the session and is discarded with it.
  for (const object of added) {
    bpy.data.objects.remove(object, true);
  }
  void imported;
}

return { assets: shots.length, previewDir: PREV, shots };
