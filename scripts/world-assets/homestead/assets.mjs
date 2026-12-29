// Source of truth for the Homestead Props pack manifest.
//
// validate.mjs merges this metadata with measurements parsed from the actual
// GLB/PNG files (and from the Baku build reports when present) and writes
// gameweb/public/world-assets/homestead/manifest.json. Edit descriptions and
// limits here, not in the generated manifest.
//
// This pack is separate from the World Assets spike: it has its own manifest,
// README and previews under gameweb/public/world-assets/homestead/.

export const PACK = {
  id: 'creaton-world-assets-homestead',
  branch: 'gameframework',
  title: 'Creaton homestead props — village well, garden bench, lantern post, picket fence',
  summary:
    'A self-contained four-asset homestead props pack for the Harvest Moon-style Creaton world: a stone well, a slatted garden bench, a timber lantern post with a warm emissive head, and a modular picket fence segment. Original procedural low-poly geometry generated with Baku/Psychoscript; no third-party art packs, textures, fonts or models.',
  generatorScripts: 'scripts/world-assets/homestead/',
  assetsDir: 'gameweb/public/world-assets/homestead/',
  previewsDir: 'gameweb/public/world-assets/homestead/previews/',
  schema: 'creaton.world-assets.homestead/1',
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
    previewSize: '1024x768',
    samples: '48 (64 for the lantern preview)',
    lighting: 'procedural gradient world sky + warm key sun + cool shadowless fill sun; the lantern preview uses a slightly later-day sky so the emissive head reads',
  },
  license: 'GPL-3.0-or-later — build-time tool only; Baku/Blender code is not linked into the generated assets.',
  source: 'https://github.com/anomalyco/baku',
  externalValidation:
    'Khronos glTF-Validator 2.0.0-dev.3.10 (npm gltf-validator) run manually on this build: all 4 GLBs reported 0 errors, 0 warnings, 0 infos and 0 hints. Not part of run.sh; see README "Optional extra validation".',
};

export const LICENSE = {
  assets:
    'Original procedural work created for Creaton. No third-party art assets, textures, fonts or models are included; all four GLBs are generated from the geometry code in scripts/world-assets/homestead/props.js.',
  attribution:
    'Procedurally generated for Creaton by scripts/world-assets/homestead/props.js (Baku / Psychoscript), December 2026.',
  thirdPartyAssets: 'None. No asset packs, fonts, textures or reference models were downloaded or imported.',
  tooling:
    'Baku 0.7.5 is GPL-3.0-or-later and is a build-time tool only. Blender is a trademark of the Blender Foundation.',
};

export const CONVENTIONS = {
  units: 'metres',
  up: '+Y (glTF 2.0 convention; Blender source is +Z up, converted by the exporter)',
  front:
    'assets face +Z in glTF (Blender -Y). The bench front and the well/hanging-bucket side face +Z; the lantern and fence are front/back symmetric (the fence pickets are on the front, +Z side in glTF, with the posts set behind them).',
  origin: 'ground/base at y = 0, centred on x/z (see per-asset originNote and measured centeredXZ)',
  shading: 'flat-shaded low-poly; Principled BSDF base colours only (no textures, no UVs, no normal maps)',
  materials:
    'named Principled materials, one per colour family; all export doubleSided=true (Blender backface culling off)',
  gltfExtensions:
    'KHR_materials_specular (optional) and KHR_materials_emissive_strength (optional; only on the lantern glass). Core emissiveFactor drives the lantern glow; a loader that ignores the extensions still renders every asset.',
  animations: 'none — all four assets are static meshes without animations or skins',
  lod: 'none — single LOD per asset',
  collision:
    'no collision meshes are included; the manifest records a suggested collision footprint derived from the measured world-space bounds (circle radius for well/lantern, box half extents for bench/fence)',
};

export const PALETTE = {
  timber: ['#523726', '#6A4A32', '#8A623E', '#B27A48', '#C08A55'],
  roof: ['#C25B36', '#9E4428'],
  stone: ['#9C8D76', '#B7A88F', '#C9BAA0', '#5C5145'],
  water: '#3F6E73',
  accent: { cream: '#F1E4C8', teal: '#4F7770', brass: '#D2A24C', iron: '#3F3C37' },
  lanternGlow: { base: '#FFD58A', emission: '#FFB45A' },
  previewOnly: {
    grass: ['#8FA35E', '#7C9150'],
    stone: ['#C0B197', '#B3A288', '#9C8D76'],
    leaves: ['#4F7C40', '#6C9747'],
    flowers: ['#E07852', '#EFBB45', '#F6EBD2'],
    terracotta: '#C06A45',
  },
};

// Explicit confirmations recorded in the manifest so the constraints of the
// pack are auditable without reading the generator.
export const CONFIRMATIONS = {
  ownership:
    'Only scripts/world-assets/homestead/** and gameweb/public/world-assets/homestead/** were created for this pack. Existing spike generators, spike outputs, app code, host/services code and READMEs elsewhere were not modified; nothing was committed.',
  originality:
    'All four GLBs are generated from scratch by scripts/world-assets/homestead/props.js using shared MeshBuilder primitives and seeded PRNGs. No third-party models, textures, fonts or asset packs were used.',
  noTextures:
    'No textures, images, samplers, UV sets (TEXCOORD_0), tangents or normal maps are present. Materials are named Principled base colours; the lantern glass additionally uses emission.',
  sharedLibrary:
    'props.js imports the unmodified spike helpers ../spike/lib/geo.js (MeshBuilder, material, rng) and ../spike/lib/stage.js (sky, sun, ground, colorManagement, renderSettings). No spike file was edited.',
  previews:
    'All four previews and the optional contact sheet are rendered by Baku (EEVEE, 1024x768). Preview-only stage dressing (grass, flags, flowers, shrubs, pots) is built after export and is not included in any GLB.',
  sessionIsolation:
    'Each asset is built and exported in its own fresh Baku session (creaton-homestead-well|bench|lantern|fence); only those sessions and creaton-homestead-sheet are closed by run.sh.',
  deterministic:
    'Geometry is deterministic: fixed constants and seeded mulberry32 PRNGs; there is no build-time randomness or network access in the generator.',
  validation:
    'scripts/world-assets/homestead/validate.mjs re-parses each GLB from bytes, checks container/structure/scale/budgets/centering/base-at-ground, cross-checks Baku export reports and preview luminance stats when available, and writes manifest.json only when every check passes.',
};

const GEN = (script) => `scripts/world-assets/homestead/${script} (Baku 0.7.5 / Psychoscript)`;
const ORIGINAL = 'Original procedural work for Creaton — no third-party assets';

// Hard pack-wide budgets from the brief. Per-asset scale ranges live in
// ASSETS[].limits; the validator enforces both.
export const LIMITS = {
  bytes: [1_500, 500_000],
  triangles: [150, 3_000],
  materials: [4, 24],
  minY: 0.015, // |minY| tolerance in metres (base at ground)
  centerXZ: 0.03, // |bounds centre x| and |bounds centre z| tolerance in metres
  noTextures: true,
  allowedExtensions: ['KHR_materials_specular', 'KHR_materials_emissive_strength'],
};

export const ASSETS = [
  {
    id: 'well',
    file: 'well.glb',
    object: 'Well',
    category: 'homestead-prop',
    intendedUse:
      'Village square / farmstead landmark well. A round stone well with a timber frame, terracotta gable roof, windlass, rope and a hanging bucket; reads as a 2.2 m wide, 2.76 m tall centrepiece and doubles as a water/interaction point.',
    generator: GEN('props.js'),
    license: ORIGINAL,
    attribution: LICENSE.attribution,
    preview: 'previews/well.png',
    notes:
      'One mesh node "Well". Three slightly jittered courses of stone blocks (12 + 12 + 14) around an open shaft with a dark inner wall and teal water surface; two timber posts with knee braces, a top beam and king post carrying a terracotta gable roof with ridge cap; a timber windlass roller with flanges, support blocks, three cream rope wraps and an iron crank with wooden grip; a staved bucket with two iron hoops and an arched iron handle hangs from a rope over the opening. No emissive materials, rig, LOD or collision mesh.',
    originNote:
      'Stone courses rest on y = 0; the stone ring (radius ~1.10 m including the overhanging cap stones), roof and crank are all inside that footprint and centred on x/z.',
    collision: {
      shape: 'circle',
      derive: 'maxHorizontalHalfExtent',
      note: 'Suggested circular collider radius = the larger horizontal half-extent of the measured AABB (stone ring + roof overhang + crank).',
    },
    limits: {
      bytes: [3_000, 500_000],
      triangles: [150, 3_000],
      materials: [4, 24],
      width: [2.0, 2.3],
      height: [2.5, 2.8],
      depth: [2.0, 2.3],
      footprintRadius: [0.9, 1.12],
      minY: 0.015,
      centerXZ: 0.03,
    },
  },
  {
    id: 'bench',
    file: 'bench.glb',
    object: 'Bench',
    category: 'homestead-prop',
    intendedUse:
      'Garden / village seating prop for paths, patios and the well or café. A slatted wooden bench with armrests and a teal cushion; faces +Z so it can be placed along a path edge looking into the scene.',
    generator: GEN('props.js'),
    license: ORIGINAL,
    attribution: LICENSE.attribution,
    preview: 'previews/bench.png',
    notes:
      'One mesh node "Bench". Two timber side frames (front legs, reclined rear posts, armrests with two brass bolt heads each, side stretchers and seat rails), four seat slats, three gently reclined backrest slats, and a teal cushion with a cream button on the right-hand seat. Total height 0.96 m (backrest top). No emissive materials, rig, LOD or collision mesh.',
    originNote:
      'Front leg feet and rear post feet rest on y = 0; width is centred on x and the bounding box is centred on z within the validator tolerance. Front (seat/armrest overhang) faces +Z in glTF.',
    collision: {
      shape: 'box',
      derive: 'aabbHalfExtents',
      note: 'Suggested axis-aligned box half extents = measured AABB half extents in X and Z; use the bench front (+Z) as the facing direction.',
    },
    limits: {
      bytes: [2_500, 500_000],
      triangles: [150, 3_000],
      materials: [4, 24],
      width: [1.5, 2.0],
      height: [0.8, 1.0],
      depth: [0.6, 0.9],
      minY: 0.015,
      centerXZ: 0.03,
    },
  },
  {
    id: 'lantern',
    file: 'lantern.glb',
    object: 'Lantern',
    category: 'homestead-prop',
    intendedUse:
      'Path / gate lantern post for evening ambience or as a landmark at the well, bench or fence. Timber post with a warm emissive lantern head; small centred footprint for easy placement along paths.',
    generator: GEN('props.js'),
    license: ORIGINAL,
    attribution: LICENSE.attribution,
    preview: 'previews/lantern.png',
    notes:
      'One mesh node "Lantern". Two-tier stone plinth, tapered timber post with a base collar, lower iron band, cream band, upper iron band with four brass studs, timber cross bracket and deck, a four-panel lantern head (warm emissive glass block framed by four corner stiles and eight rails), a square terracotta cap and a brass finial ball. "HomesteadLanternGlow" is the only emissive material (emissiveFactor + optional KHR_materials_emissive_strength). No rig, LOD or collision mesh.',
    originNote:
      'Stone plinth rests on y = 0; post, plinth, lantern head, cap and finial are concentric on x/z.',
    collision: {
      shape: 'circle',
      derive: 'maxHorizontalHalfExtent',
      note: 'Suggested circular collider radius = the larger horizontal half-extent of the measured AABB (the lantern cap, 0.34 m square).',
    },
    limits: {
      bytes: [2_500, 500_000],
      triangles: [150, 3_000],
      materials: [4, 24],
      width: [0.3, 0.5],
      height: [2.0, 2.6],
      depth: [0.3, 0.5],
      footprintRadius: [0.15, 0.25],
      minY: 0.015,
      centerXZ: 0.03,
    },
  },
  {
    id: 'fence',
    file: 'fence.glb',
    object: 'Fence',
    category: 'homestead-prop',
    intendedUse:
      'Modular picket fence segment for gardens, yards and path edges. 2.00 m wide with a capped post at each end so copies tile end to end; place with the picket side facing +Z.',
    generator: GEN('props.js'),
    license: ORIGINAL,
    attribution: LICENSE.attribution,
    preview: 'previews/fence.png',
    notes:
      'One mesh node "Fence". Two capped timber posts at x = ±0.93 (posts set slightly behind the pickets), two horizontal rails running into the posts, and five pointed pickets (pentagon prisms) in two warm wood tones. Width is exactly 2.00 m including post caps; each post is double-ended so adjacent segments overlap the end posts when tiled. No emissive materials, rig, LOD or collision mesh.',
    originNote:
      'Posts and pickets rest on y = 0; the bounding box is centred on x/z (posts occupy the back/Blender +Y side, pickets the front/Blender -Y side).',
    collision: {
      shape: 'box',
      derive: 'aabbHalfExtents',
      note: 'Suggested axis-aligned box half extents = measured AABB half extents in X and Z (0.24 m deep including posts, rails and pickets).',
    },
    limits: {
      bytes: [2_000, 500_000],
      triangles: [150, 3_000],
      materials: [4, 24],
      width: [1.95, 2.05],
      height: [0.8, 1.1],
      depth: [0.2, 0.3],
      minY: 0.015,
      centerXZ: 0.02,
    },
  },
];

// ---------------------------------------------------------------- previews --
// report: JSON report under the Baku build dir; statsPath: where Baku's pixel
// statistics live in that JSON ("result." is prepended automatically where
// needed). The contact sheet is optional in the brief but generated by
// run.sh and validated here.

export const PREVIEWS = [
  {
    file: 'previews/well.png',
    assetId: 'well',
    role: 'hero preview',
    report: 'well.json',
    statsPath: 'result.render.stats',
    width: 1024,
    height: 768,
    title: 'Village stone well — 3/4 preview with preview-only flagstone path, grass, flowers and shrubs',
  },
  {
    file: 'previews/bench.png',
    assetId: 'bench',
    role: 'hero preview',
    report: 'bench.json',
    statsPath: 'result.render.stats',
    width: 1024,
    height: 768,
    title: 'Slatted garden bench — 3/4 preview with preview-only flagstones, potted plants, grass and shrubs',
  },
  {
    file: 'previews/lantern.png',
    assetId: 'lantern',
    role: 'hero preview',
    report: 'lantern.json',
    statsPath: 'result.render.stats',
    width: 1024,
    height: 768,
    title: 'Lantern post — later-day 3/4 preview showing the warm emissive lantern head, with preview-only path, flowers, grass and shrubs',
  },
  {
    file: 'previews/fence.png',
    assetId: 'fence',
    role: 'hero preview',
    report: 'fence.json',
    statsPath: 'result.render.stats',
    width: 1024,
    height: 768,
    title: 'Modular picket fence segment — 3/4 preview with preview-only flower bed, path, grass and shrubs',
  },
  {
    file: 'previews/contact-sheet.png',
    assetId: null,
    role: 'overview contact sheet',
    report: 'sheet.json',
    statsPath: 'stats',
    minWidth: 1500,
    maxWidth: 1850,
    minHeight: 1150,
    maxHeight: 1500,
    title: 'Contact sheet: well, bench, lantern and fence (Baku render.contact_sheet, 2x2, --detail true)',
  },
];
