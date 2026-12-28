// Source of truth for the World Assets spike manifest.
//
// validate.mjs merges this metadata with measurements parsed from the actual
// GLB/PNG files (and from the Baku build reports when present) and writes
// gameweb/public/world-assets/spike/manifest.json. Edit descriptions here, not
// in the generated manifest.

export const SPIKE = {
  id: 'creaton-world-assets-spike',
  branch: 'gameframework',
  title: 'Creaton world asset spike — Harvest Moon-style farm set',
  summary:
    'A small, self-contained 3D asset spike proving the agent -> Baku (Psychoscript) -> glTF binary -> EEVEE preview pipeline for Creaton. All geometry is original procedural low-poly work; no third-party art packs are included.',
  generatorScripts: 'scripts/world-assets/spike/',
  assetsDir: 'gameweb/public/world-assets/spike/',
  previewsDir: 'gameweb/public/world-assets/spike/previews/',
};

export const TOOLING = {
  name: 'Baku',
  testedVersion: '0.7.5',
  install: 'curl -fsSL https://anoma.ly/release/baku/cli/stable/install | sh',
  runtime: 'Baku-bundled Blender 5.3.0 (in-process bpy), EEVEE on Apple Silicon (Metal) GPU',
  language: 'Psychoscript (Baku JavaScript dialect of Blender bpy)',
  renderSettings: {
    engine: 'BLENDER_EEVEE',
    viewTransform: 'Standard',
    look: 'None',
    exposure: 0,
    previewSize: '1024x768 (turnip stage close-ups 512x512)',
    lighting: 'procedural gradient world sky + warm key sun + cool shadowless fill sun',
  },
  license: 'GPL-3.0-or-later — build-time tool only; Baku/Blender code is not linked into the generated assets.',
  source: 'https://github.com/anomalyco/baku',
};

export const LICENSE = {
  assets: 'Original procedural work created for Creaton. No third-party art assets, textures, fonts or models are included.',
  attribution: 'Procedurally generated for Creaton by the scripts in scripts/world-assets/spike/ (Baku / Psychoscript), December 2026.',
  thirdPartyAssets: 'None. No Quaternius or other asset packs were downloaded or converted for this spike.',
  tooling: 'Baku 0.7.5 is GPL-3.0-or-later and is a build-time tool only. Blender is a trademark of the Blender Foundation.',
};

export const CONVENTIONS = {
  units: 'metres',
  up: '+Y (glTF 2.0 convention; Blender source is +Z up, converted by the exporter)',
  front: 'assets face -Y in Blender = +Z in glTF (front of the café, front of the menu board)',
  origin: 'ground/base at y = 0, centred on x/z (see per-asset originNote)',
  shading: 'flat-shaded low-poly; Principled BSDF base colours only (no textures, no UVs, no normal maps)',
  materials: 'named Principled materials, one per colour family; all export doubleSided=true (Blender backface culling off)',
  gltfExtensions: 'KHR_materials_specular (optional; specular factor on the Principled materials). Windows use the standard core emissiveFactor, no extension required.',
  animations: 'sprout.glb is skinned and carries five clips (Idle, Walk, Run, Jump, Use); every other asset is a static mesh without animations or skins',
  lod: 'none — single LOD per asset',
};

export const PALETTE = {
  foliage: ['#3F6B3C', '#57873F', '#7BA64B', '#D79A3C', '#C47B33'],
  bark: ['#553824', '#6B4A33', '#86613F'],
  apple: ['#C93F2E', '#E06A44'],
  turnip: {
    bulb: ['#F2E7CE', '#A55D9B', '#84437E', '#633462'],
    leaves: ['#4E803F', '#74A146', '#3C6938'],
    soil: ['#573A27', '#6A4A32', '#7E5A3C'],
  },
  cafe: {
    plaster: '#F2E2C4',
    timber: ['#5A3D2A', '#7B573A', '#8A5F3C'],
    roof: ['#C25B36', '#9E4428', '#A65E45'],
    awning: ['#C25B36', '#F4E4C6'],
    door: '#4F7770',
    windowGlow: '#FFC46A',
    stone: ['#B7A88F', '#9C8D76', '#C6B79E'],
    planters: ['#C06A45', '#E07852', '#EFBB45', '#F6EBD2', '#D57A92'],
  },
};

// ------------------------------------------------------------------ assets --

const GEN = (script) => `scripts/world-assets/spike/${script} (Baku 0.7.5 / Psychoscript)`;
const ORIGINAL = 'Original procedural work for Creaton — no third-party assets';

export const ASSETS = [
  {
    id: 'tree',
    file: 'tree.glb',
    category: 'vegetation',
    intendedUse:
      'Orchard / farmstead tree for field edges, farm plots and village outskirts. A harvest apple tree with green canopy, golden accents, red apples and a few fallen apples at its base.',
    generator: GEN('tree.js'),
    license: ORIGINAL,
    attribution: LICENSE.attribution,
    preview: 'previews/tree.png',
    notes:
      'Single mesh node "Tree". 10 materials. Lumpy icosphere canopy clusters (80 tris each), tapered tube branches, lathed trunk with root buttresses. Apples are embedded in the foliage (not floating). Includes 2 fallen apples and one fallen leaf as part of the asset. No rig, LOD or collision mesh.',
    originNote: 'Trunk base ring at y = 0, tree centred on x/z.',
    limits: {
      bytes: [50_000, 2_000_000],
      triangles: [800, 8000],
      width: [4.5, 6.5],
      height: [5.0, 7.0],
      depth: [3.5, 6.0],
      minY: 0.03,
    },
  },
  {
    id: 'crop-turnip-stage-1',
    file: 'crop-turnip-stage-1.glb',
    category: 'crop',
    stage: 1,
    stageLabel: 'Sprout',
    intendedUse:
      'Planted / freshly sprouted state of a turnip crop, stage 1 of 5. For planted field tiles and early growth feedback.',
    generator: GEN('crop-turnip.js'),
    license: ORIGINAL,
    attribution: LICENSE.attribution,
    preview: 'previews/crop-turnip-stage-1.png',
    notes: 'Two arching seed leaves on a short green stem above a soil mound with four pebbles. No bulb visible yet.',
    originNote: 'Soil line at y = 0, centred on the mound.',
    limits: { bytes: [5_000, 2_000_000], triangles: [100, 3000], width: [0.15, 0.9], height: [0.18, 0.8], depth: [0.15, 0.9], minY: 0.03 },
  },
  {
    id: 'crop-turnip-stage-2',
    file: 'crop-turnip-stage-2.glb',
    category: 'crop',
    stage: 2,
    stageLabel: 'Seedling',
    intendedUse: 'Turnip crop growth stage 2 of 5 — four leaves and a tiny purple-shouldered bulb breaking the soil.',
    generator: GEN('crop-turnip.js'),
    license: ORIGINAL,
    attribution: LICENSE.attribution,
    preview: 'previews/crop-turnip-stage-2.png',
    notes: 'Four leaves (one outer), small bulb (radius 5 cm) with cream belly and purple top, soil mound and pebbles.',
    originNote: 'Soil line at y = 0, centred on the mound.',
    limits: { bytes: [5_000, 2_000_000], triangles: [100, 3000], width: [0.15, 0.9], height: [0.18, 0.8], depth: [0.15, 0.9], minY: 0.03 },
  },
  {
    id: 'crop-turnip-stage-3',
    file: 'crop-turnip-stage-3.glb',
    category: 'crop',
    stage: 3,
    stageLabel: 'Young',
    intendedUse: 'Turnip crop growth stage 3 of 5 — fuller rosette, clearly visible bulb.',
    generator: GEN('crop-turnip.js'),
    license: ORIGINAL,
    attribution: LICENSE.attribution,
    preview: 'previews/crop-turnip-stage-3.png',
    notes: 'Six leaves, bulb radius 7.5 cm, soil mound and pebbles.',
    originNote: 'Soil line at y = 0, centred on the mound.',
    limits: { bytes: [5_000, 2_000_000], triangles: [100, 3000], width: [0.15, 0.9], height: [0.18, 0.8], depth: [0.15, 0.9], minY: 0.03 },
  },
  {
    id: 'crop-turnip-stage-4',
    file: 'crop-turnip-stage-4.glb',
    category: 'crop',
    stage: 4,
    stageLabel: 'Bulbing',
    intendedUse: 'Turnip crop growth stage 4 of 5 — large bulb and broad leaves, almost harvest-ready.',
    generator: GEN('crop-turnip.js'),
    license: ORIGINAL,
    attribution: LICENSE.attribution,
    preview: 'previews/crop-turnip-stage-4.png',
    notes: 'Eight leaves, bulb radius 9.5 cm, soil mound and pebbles.',
    originNote: 'Soil line at y = 0, centred on the mound.',
    limits: { bytes: [5_000, 2_000_000], triangles: [100, 3000], width: [0.15, 0.9], height: [0.18, 0.8], depth: [0.15, 0.9], minY: 0.03 },
  },
  {
    id: 'crop-turnip-stage-5',
    file: 'crop-turnip-stage-5.glb',
    category: 'crop',
    stage: 5,
    stageLabel: 'Mature',
    intendedUse: 'Harvest-ready turnip crop, stage 5 of 5 — fullest rosette and largest bulb for the harvest interaction.',
    generator: GEN('crop-turnip.js'),
    license: ORIGINAL,
    attribution: LICENSE.attribution,
    preview: 'previews/crop-turnip-stage-5.png',
    notes: 'Ten leaves in two rings, bulb radius 11.5 cm (~0.66 m tall overall), soil mound and pebbles. Harvest particles / pickup animation are out of scope.',
    originNote: 'Soil line at y = 0, centred on the mound.',
    limits: { bytes: [5_000, 2_000_000], triangles: [100, 3000], width: [0.15, 0.9], height: [0.18, 0.8], depth: [0.15, 0.9], minY: 0.03 },
  },
  {
    id: 'crop-turnip-stages',
    file: 'crop-turnip-stages.glb',
    category: 'crop',
    intendedUse:
      'Convenience/overview file: all five turnip growth stages in one GLB, laid out along +X for a quick lineup or preview. Use the individual stage files for gameplay swapping.',
    generator: GEN('crop-turnip.js'),
    license: ORIGINAL,
    attribution: LICENSE.attribution,
    preview: 'previews/crop-turnip-stages.png',
    notes:
      'Exactly five mesh nodes, "Turnip_Stage_1" … "Turnip_Stage_5", translated along X at -1.6, -0.8, 0, 0.8 and 1.6 m (0.8 m spacing; W = 3.62 m overall). Geometry is identical to the individual stage GLBs.',
    originNote: 'Each stage origin sits on the soil line at y = 0; group centred on x = 0.',
    expectedNodes: ['Turnip_Stage_1', 'Turnip_Stage_2', 'Turnip_Stage_3', 'Turnip_Stage_4', 'Turnip_Stage_5'],
    limits: { bytes: [20_000, 2_000_000], triangles: [800, 12000], width: [2.8, 4.5], height: [0.18, 0.8], depth: [0.15, 0.9], minY: 0.03 },
  },
  {
    id: 'cafe-set',
    file: 'cafe-set.glb',
    category: 'building-set',
    intendedUse:
      'Cozy café / bakery set for the village square: cream plaster kiosk with terracotta roof, timber frame, glowing serving window + side window, teal door, striped scalloped awning, hanging coffee-cup sign, counter shelf with espresso machine / cups / pastries, two pedestal tables with four bistro chairs, cups, a pastry plate, a flower vase, an A-frame chalkboard menu and two terracotta planters.',
    generator: GEN('cafe-set.js'),
    license: ORIGINAL,
    attribution: LICENSE.attribution,
    preview: 'previews/cafe-set.png',
    notes:
      'One mesh node "CafeSet" (7,292 triangles) made of many box/lathe/ico/tube primitives. 43 materials. Windows are warm emissive panels (emission strength 0.55). No readable text on the sign or chalkboard (icon + chalk lines only). No interior, no collision mesh, no rig. Preview-only grass, patio and background shrubs are NOT part of the GLB.',
    originNote: 'Ground/build line at y = 0; bounds x ∈ [-3.44, 3.78], z ∈ [-2.62, 2.37] (7.22 x 4.99 m footprint).',
    limits: { bytes: [100_000, 2_000_000], triangles: [3000, 20000], width: [6.0, 10.0], height: [3.0, 6.0], depth: [3.0, 7.0], minY: 0.03 },
  },
  {
    id: 'sprout',
    file: 'sprout.glb',
    category: 'character',
    intendedUse:
      'Animated sprout avatar for the One Game gameplay lab: a cute low-poly seedling with a round cream head, blush, leaf arms and a leaf crown. Import with Scene.prefab and select clips with Animation.clip({ glb, animation: "<name>" }).',
    generator: 'scripts/world-assets/spike/sprout.mjs (Node.js, procedural glTF 2.0)',
    gltfGenerator: 'scripts/world-assets/spike/sprout.mjs (procedural glTF 2.0)',
    license: ORIGINAL,
    attribution: 'Procedurally generated for Creaton by scripts/world-assets/spike/sprout.mjs (Node.js), December 2026.',
    preview: 'previews/sprout.png',
    notes:
      'One skinned mesh node "SproutBody" on a two-joint rig, RigRoot → Root (joint 0, ground pivot) → Tip (joint 1, y = 0.5 pivot), the same hierarchy as the engine-spike avatar. Flat-shaded, hard-weighted low-poly geometry: 8 materials, two root feet, tapered stem, cream head with eyes/highlights/blush/mouth, leafy collar, two leaf arms, a sprout stalk and three crown leaves. Five clips: Idle (2.0 s, loop), Walk (1.0 s, loop), Run (0.7 s, loop), Jump (0.5 s, one-shot), Use (0.6 s, one-shot). Root animates rotation/translation/scale; Tip animates rotation. Idle/Walk/Run start and end on identical keys; Jump/Use start and end on the rest pose. No textures, no morph targets.',
    originNote: 'Root feet and stem base sit at y = 0; character centred on x/z and facing +Z.',
    expectedClipNames: ['Idle', 'Walk', 'Run', 'Jump', 'Use'],
    expectedClips: {
      Idle: { duration: [1.8, 2.2], loop: true },
      Walk: { duration: [0.9, 1.1], loop: true },
      Run: { duration: [0.6, 0.75], loop: true },
      Jump: { duration: [0.4, 0.6], loop: false },
      Use: { duration: [0.5, 0.7], loop: false },
    },
    limits: { bytes: [30_000, 400_000], triangles: [400, 2000], width: [0.8, 1.5], height: [1.8, 2.2], depth: [0.4, 0.8], minY: 0.03 },
  },
];

// ---------------------------------------------------------------- previews --
// report: file under the Baku build dir; statsPath: where Baku's pixel stats live
// in that JSON ("result." is prepended automatically where needed).

export const PREVIEWS = [
  {
    file: 'previews/tree.png',
    assetId: 'tree',
    role: 'hero preview',
    report: 'tree.json',
    statsPath: 'result.render.stats',
    width: 1024,
    height: 768,
    title: 'Harvest apple tree — 3/4 preview with preview-only grass dressing',
  },
  {
    file: 'previews/crop-turnip-stage-1.png',
    assetId: 'crop-turnip-stage-1',
    role: 'stage close-up',
    report: 'crop.json',
    statsPath: 'result.stageRenders[0].stats',
    width: 512,
    height: 512,
    title: 'Turnip stage 1 (Sprout) close-up',
  },
  {
    file: 'previews/crop-turnip-stage-2.png',
    assetId: 'crop-turnip-stage-2',
    role: 'stage close-up',
    report: 'crop.json',
    statsPath: 'result.stageRenders[1].stats',
    width: 512,
    height: 512,
    title: 'Turnip stage 2 (Seedling) close-up',
  },
  {
    file: 'previews/crop-turnip-stage-3.png',
    assetId: 'crop-turnip-stage-3',
    role: 'stage close-up',
    report: 'crop.json',
    statsPath: 'result.stageRenders[2].stats',
    width: 512,
    height: 512,
    title: 'Turnip stage 3 (Young) close-up',
  },
  {
    file: 'previews/crop-turnip-stage-4.png',
    assetId: 'crop-turnip-stage-4',
    role: 'stage close-up',
    report: 'crop.json',
    statsPath: 'result.stageRenders[3].stats',
    width: 512,
    height: 512,
    title: 'Turnip stage 4 (Bulbing) close-up',
  },
  {
    file: 'previews/crop-turnip-stage-5.png',
    assetId: 'crop-turnip-stage-5',
    role: 'stage close-up',
    report: 'crop.json',
    statsPath: 'result.stageRenders[4].stats',
    width: 512,
    height: 512,
    title: 'Turnip stage 5 (Mature) close-up',
  },
  {
    file: 'previews/crop-turnip-stages.png',
    assetId: 'crop-turnip-stages',
    role: 'growth-stage sheet',
    report: 'crop.json',
    statsPath: 'result.sheet.stats',
    minWidth: 1900,
    maxWidth: 2200,
    minHeight: 380,
    maxHeight: 640,
    title: 'Five-stage turnip growth sheet (Baku contact sheet, labelled Stage 1–5)',
  },
  {
    file: 'previews/cafe-set.png',
    assetId: 'cafe-set',
    role: 'hero preview',
    report: 'cafe.json',
    statsPath: 'result.render.stats',
    width: 1024,
    height: 768,
    title: 'Café set — 3/4 preview with preview-only stone patio and background shrubs',
  },
  {
    file: 'previews/sprout.png',
    assetId: 'sprout',
    role: 'hero preview',
    report: 'sprout.json',
    statsPath: 'result.render.stats',
    width: 1024,
    height: 768,
    title: 'Sprout avatar — Baku preview of the imported sprout.glb, holding the Idle clip with preview-only grass and stones',
  },
  {
    file: 'previews/contact-sheet.png',
    assetId: null,
    role: 'overview contact sheet',
    report: 'sheet.json',
    statsPath: 'stats',
    minWidth: 2300,
    maxWidth: 2600,
    minHeight: 620,
    maxHeight: 820,
    title: 'Contact sheet: tree, turnip stages and café set (Baku render.contact_sheet, --detail true)',
  },
];
