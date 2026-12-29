// Source of truth for the Nature pack manifest.
//
// convert.mjs reads MODELS to know which Quaternius source models to convert and
// which textures are opaque; validate.mjs merges this metadata with measurements
// parsed from the final GLBs and writes the generated manifest. Edit descriptions,
// expected materials/bounds and limits here, not in the generated manifest.

export const PACK = {
  schema: "creaton.world-assets.nature/1",
  id: "creaton-world-assets-nature",
  branch: "gameframework",
  title: "Creaton nature props — Quaternius Stylized Nature MegaKit",
  summary:
    "A curated, textured low-poly nature set for the Harvest Moon-style Creaton world, converted from the CC0 Quaternius Stylized Nature MegaKit: oak and pine trees, a bush and flowering bush, a flower clump, tall grass, a boulder and mushrooms. Eight GLBs with embedded 512px base-colour textures, no normal maps and no runtime dependencies.",
  generatorScripts: "scripts/world-assets/nature/",
  assetsDir: "gameweb/public/world-assets/nature/",
  previewsDir: "gameweb/public/world-assets/nature/previews/",
};

export const SOURCE = {
  title: "Quaternius Stylized Nature MegaKit (Standard free edition, 68/116 models)",
  author: "Quaternius",
  url: "https://quaternius.com/packs/stylizednaturemegakit.html",
  license: "CC0 1.0 Universal (CC0 1.0) Public Domain Dedication",
  licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
  licenseFile: "LICENSE.txt",
  sourceCopy: "The source glTF folder is not committed; pass --source <dir> or set QUATERNIUS_NATURE_SRC (see README).",
};

export const TOOLING = {
  name: "@gltf-transform/cli",
  version: "4.5.1",
  install: "npx --yes @gltf-transform/cli@4.5.1",
  node: "24",
  license: "MIT",
  source: "https://gltf-transform.dev/",
  preview: "Baku 0.7.5 / bundled Blender 5.3 EEVEE (optional, previews only)",
  externalValidation:
    "Khronos glTF-Validator 2.0.0-dev.3.10 (npm gltf-validator) run manually on all 8 final GLBs: 0 errors, 0 warnings, 0 hints, 2 infos (IMAGE_NPOT_DIMENSIONS for the 512x498 flower texture shared by flower-bush.glb and flowers.glb). Not part of run.sh; see README \"Optional extra validation\".",
};

export const LICENSE = {
  id: "CC0-1.0",
  name: "CC0 1.0 Universal (CC0 1.0) Public Domain Dedication",
  url: SOURCE.licenseUrl,
  attribution: "Models by Quaternius — https://quaternius.com (attribution appreciated, not required under CC0).",
  note: "The source pack's LICENSE.txt is copied into the public pack folder with trailing whitespace trimmed (text unchanged). The curated geometry and textures are third-party CC0 work; the conversion scripts in this repository are original. No paywalled/pro-only models are included: the free edition ships 68 of 116 models.",
};

export const CONVENTIONS = {
  units: "metres; native model scale, no rescaling in the GLB",
  up: "Y-up in glTF (Blender Z-up converted by the exporter), right-handed",
  origin: "each GLB keeps the source model origin at the base of the plant/boulder; trunk/root flare may sit slightly below y=0 (recorded per asset)",
  transforms: "one root mesh node per GLB, identity-ish native transform only; placement yaw/scale come from the host's signed-in-client scene prop",
  materials: "metallic-roughness, metalness 0, double-sided, baseColorTexture only (normal/occlusion/emissive maps removed)",
  opacity:
    "opaque materials are stored as baseline OPAQUE with JPEG textures; leaf/flower materials keep MASK alpha (cutoff 0.2) with PNG textures",
  vertexColors:
    "COLOR_0 vertex colours are preserved because the One Game GLB loader multiplies them into diffuse colour (important for dark bark)",
  textures: "embedded in the GLB binary chunk; no external URIs; max 512px, power-of-two where the source was power-of-two",
  collision:
    "none embedded. The manifest records a suggested footprint derived from the measured bounds and the demo host declares its collision separately (scene props never add collision).",
  runtime: "catalogue shared by host and client in packages/game-play/src/scene-assets.ts (SCENE_ASSET_FILES)",
};

export const LIMITS = {
  maxAssetBytes: 600_000,
  maxPackGlbBytes: 2_000_000,
  maxTextureSize: 512,
  maxTrianglesPerAsset: 7000,
  maxPackTriangles: 20000,
};

// Source-model statistics come from the raw Quaternius glTF files and must be
// preserved by the conversion: geometry is copied, not simplified or re-skinned.
export const MODELS = [
  {
    id: "oak-tree",
    sourceModel: "CommonTree_1",
    title: "Oak tree",
    use: "Large leafy deciduous tree, 7.3 m native height; hero tree and world edge backdrop.",
    notes: "Darkened bark comes from COLOR_0 vertex colours; leaf cards use MASK alpha.",
    sourceTriangles: 6265,
    sourceVertices: 9458,
    expectedBounds: { min: [-2.2, -0.24, -2.23], max: [2.12, 7.02, 2.35] },
    materials: [
      { name: "Bark_NormalTree", alphaMode: "OPAQUE", image: "Bark_NormalTree", mime: "image/jpeg" },
      { name: "Leaves_NormalTree", alphaMode: "MASK", image: "Leaves_NormalTree_C", mime: "image/png", alphaCutoff: 0.2 },
    ],
    collisionHint: "trunk circle radius 0.8 at demo scales 1.1-1.25 (measured trunk flare ~0.6; canopy is decorative)",
  },
  {
    id: "pine-tree",
    sourceModel: "Pine_1",
    title: "Pine tree",
    use: "Tall conifer, 7.3 m native height; pairs with the oak for a mixed skyline.",
    notes: "Leaf cards use MASK alpha; shared bark texture is re-embedded per GLB.",
    sourceTriangles: 3947,
    sourceVertices: 5246,
    expectedBounds: { min: [-2.45, -0.24, -2.48], max: [2.49, 7.08, 2.06] },
    materials: [
      { name: "Bark_NormalTree", alphaMode: "OPAQUE", image: "Bark_NormalTree", mime: "image/jpeg" },
      { name: "Leaves_Pine", alphaMode: "MASK", image: "Leaf_Pine_C", mime: "image/png", alphaCutoff: 0.2 },
    ],
    collisionHint: "low-branch circle radius 1.2-1.3 at demo scales 1.1-1.2 (trunk alone ~0.25; branch tips reach ~2.0 m at 1.5 m height)",
  },
  {
    id: "bush",
    sourceModel: "Bush_Common",
    title: "Common bush",
    use: "Low leafy shrub, 1.6 m native height; softens pillar and path edges.",
    notes: "Deep green twisted-tree leaves.",
    sourceTriangles: 900,
    sourceVertices: 1800,
    expectedBounds: { min: [-0.92, -0.23, -0.97], max: [0.99, 1.35, 1.0] },
    materials: [{ name: "Leaves_TwistedTree", alphaMode: "MASK", image: "Leaves_TwistedTree_C", mime: "image/png", alphaCutoff: 0.2 }],
    collisionHint: "none (walk-through decoration)",
  },
  {
    id: "flower-bush",
    sourceModel: "Bush_Common_Flowers",
    title: "Flowering bush",
    use: "Leafy shrub with coral flowers, 1.6 m native height; village-edge colour.",
    notes: "Two MASK materials (leaves + flowers).",
    sourceTriangles: 1368,
    sourceVertices: 2515,
    expectedBounds: { min: [-0.92, -0.23, -0.97], max: [0.99, 1.35, 1.0] },
    materials: [
      { name: "Leaves_NormalTree", alphaMode: "MASK", image: "Leaves_NormalTree_C", mime: "image/png", alphaCutoff: 0.2 },
      { name: "Flowers", alphaMode: "MASK", image: "Flowers", mime: "image/png", alphaCutoff: 0.2 },
    ],
    collisionHint: "none (walk-through decoration)",
  },
  {
    id: "flowers",
    sourceModel: "Flower_3_Group",
    title: "Flower clump",
    use: "Small flower cluster, 2.0 m native height; scattered in beds and beside fences.",
    notes: "Two MASK materials; the tallest foliage is around 2 m.",
    sourceTriangles: 755,
    sourceVertices: 581,
    expectedBounds: { min: [-0.61, -0.03, -0.8], max: [0.88, 2.02, 0.79] },
    materials: [
      { name: "Leaves", alphaMode: "MASK", image: "Leaves", mime: "image/png", alphaCutoff: 0.2 },
      { name: "Flowers", alphaMode: "MASK", image: "Flowers", mime: "image/png", alphaCutoff: 0.2 },
    ],
    collisionHint: "none (walk-through decoration)",
  },
  {
    id: "grass",
    sourceModel: "Grass_Common_Tall",
    title: "Tall grass clump",
    use: "1.9 m native grass clump; cheap 326-triangle filler for edges and tree bases.",
    notes: "Opaque grass texture stored as baseline JPEG; best at 0.6-0.85 demo scale.",
    sourceTriangles: 326,
    sourceVertices: 303,
    expectedBounds: { min: [-0.41, -0.03, -0.47], max: [0.49, 1.84, 0.52] },
    materials: [{ name: "Grass", alphaMode: "OPAQUE", image: "Grass", mime: "image/jpeg" }],
    collisionHint: "none (walk-through decoration)",
  },
  {
    id: "rock",
    sourceModel: "Rock_Medium_1",
    title: "Medium boulder",
    use: "3.2 m wide, 2.3 m tall boulder; edges and background accents.",
    notes: "Opaque rock texture stored as baseline JPEG.",
    sourceTriangles: 342,
    sourceVertices: 351,
    expectedBounds: { min: [-1.72, -0.27, -1.15], max: [1.51, 1.99, 1.84] },
    materials: [{ name: "Rocks", alphaMode: "OPAQUE", image: "Rocks_Diffuse", mime: "image/jpeg" }],
    collisionHint: "circle radius 1.5-1.8 at demo scales 0.85-1.0 (host declares it separately)",
  },
  {
    id: "mushroom",
    sourceModel: "Mushroom_Common",
    title: "Common mushroom",
    use: "Tiny 0.46 m native mushroom cluster; scaled 1.6-2.0 in the demo for accent detail.",
    notes: "Opaque mushroom texture stored as baseline JPEG.",
    sourceTriangles: 880,
    sourceVertices: 555,
    expectedBounds: { min: [-0.33, -0.02, -0.45], max: [0.23, 0.45, 0.33] },
    materials: [{ name: "Mushrooms", alphaMode: "OPAQUE", image: "Mushrooms", mime: "image/jpeg" }],
    collisionHint: "none (tiny ground detail)",
  },
];

/** Materials whose base-colour texture is fully opaque even though the raw export tags them MASK. */
export const OPAQUE_MATERIALS = ["Bark_NormalTree", "Rocks", "Mushrooms", "Grass"];

export const TRANSFORM = {
  strip: "remove normal/occlusion/emissive/metallicRoughness texture slots, drop their images, mark opaque materials OPAQUE",
  clamp: "clamp COLOR_0 float values to 0..1 (raw exports exceed 1 by up to ~0.0002; Khronos glTF-Validator rejects unclamped colors)",
  embed: "gltf-transform copy (embedded buffer, no external URIs)",
  resize: "gltf-transform resize --width 512 --height 512 (Lanczos3, never upscaled)",
  png: "gltf-transform png --effort 100 (lossless recompression of retained PNGs)",
  jpeg: "gltf-transform jpeg --quality 82 --formats png (only textures on OPAQUE materials convert; MASK textures keep PNG)",
  discard: "normal maps and other unused maps are dropped before embedding; geometry, UVs, skinless nodes and COLOR_0 are preserved",
};

export const PREVIEWS = [
  { file: "previews/oak-tree.png", asset: "oak-tree", title: "oak-tree.glb (CommonTree_1)" },
  { file: "previews/pine-tree.png", asset: "pine-tree", title: "pine-tree.glb (Pine_1)" },
  { file: "previews/bush.png", asset: "bush", title: "bush.glb (Bush_Common)" },
  { file: "previews/flower-bush.png", asset: "flower-bush", title: "flower-bush.glb (Bush_Common_Flowers)" },
  { file: "previews/flowers.png", asset: "flowers", title: "flowers.glb (Flower_3_Group)" },
  { file: "previews/grass.png", asset: "grass", title: "grass.glb (Grass_Common_Tall)" },
  { file: "previews/rock.png", asset: "rock", title: "rock.glb (Rock_Medium_1)" },
  { file: "previews/mushroom.png", asset: "mushroom", title: "mushroom.glb (Mushroom_Common)" },
  { file: "previews/contact-sheet.png", role: "overview contact sheet", title: "Nature pack contact sheet" },
];
