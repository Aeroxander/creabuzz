// Source of truth for the HM buildings pack manifest.
//
// validate.mjs merges this editorial metadata with measurements parsed from
// the exported GLB files and writes
// gameweb/public/world-assets/hm/buildings/manifest.json. Edit names,
// descriptions, envelopes and preview cameras here, not in the generated
// manifest.

export const PACK = {
  schema: 'creaton.world-assets.hm-buildings/1',
  id: 'creaton-world-assets-hm-buildings',
  branch: 'gameframework',
  title: 'Creaton HM farmstead buildings — farmhouse, barn, chicken coop, shipping bin, windmill, village store',
  summary:
    'A coherent six-asset set of original Harvest-Moon-inspired farmstead buildings for the Creaton world: a cream-and-timber farmhouse with a terracotta gable roof and chimney, a red gambrel-roof barn with cream X-braced double doors, a raised cream-and-red chicken coop with a wire window and ramp, a chunky oak shipping chest with a hinged lid and produce inside, a tapered lattice-sail windmill, and a village store with a striped awning and FRESH sign. Original procedural low-poly geometry generated with Baku/Psychoscript; no third-party art packs, textures, fonts or models.',
  generatorScripts: 'scripts/world-assets/hm-buildings/',
  assetsDir: 'gameweb/public/world-assets/hm/buildings/',
  previewsDir: 'gameweb/public/world-assets/hm/previews/buildings/',
};

export const LICENSE = {
  assets:
    'Original procedural work inspired by the Harvest Moon reference; no third-party or extracted assets. All geometry is generated from scratch by scripts/world-assets/hm-buildings/buildings.js; there are no downloaded, traced, copied or extracted Harvest Moon models, textures, sprites, fonts or audio. Harvest Moon is a trademark of its respective owners; this pack is an original stylistic homage, not affiliated with or endorsed by them.',
  attribution:
    'Procedurally generated for Creaton by scripts/world-assets/hm-buildings/buildings.js (Baku / Psychoscript), December 2026.',
  thirdPartyAssets: 'None. No asset packs, textures, reference models or fonts were downloaded or imported.',
  tooling:
    'Baku 0.7.5 / bundled Blender 5.3 is a build-time tool only and is not linked into the generated assets. Baku is GPL-3.0-or-later; Blender is a trademark of the Blender Foundation.',
};

export const CONVENTIONS = {
  units: 'metres',
  up: '+Y (glTF 2.0 convention; Blender source is +Z up, converted on export)',
  front:
    'All façades face +Z in glTF (Blender -Y): the farmhouse door and windows, barn double doors / hayloft, coop pop-hole / wire window / ramp, shipping-bin plaque and latch, windmill sails, and store awning / sign / door are on +Z.',
  origin:
    'Ground plane at y = 0; footprints are centred on x = 0 (±0.05 m) except the coop where the side nest box makes the bounds slightly asymmetric; the measured footprint is recorded per asset.',
  shading: 'flat-shaded low-poly; named Principled BSDF base colours only (no textures, no UVs, no normal maps); windows use emission',
  materials:
    'named Principled materials, one per colour family; all export doubleSided=true (Blender back-face culling off); unused shared palette entries are not exported into a given GLB',
  gltfExtensions: 'KHR_materials_emissive_strength (optional; warm windows), core emissiveFactor otherwise; a loader that ignores the extension still renders every asset',
  animations: 'none — all six assets are static meshes without animations or skins',
  lod: 'none — single LOD per asset',
  collision:
    'no collision meshes are included; each manifest entry records a suggested axis-aligned collision footprint (minX/maxX/minZ/maxZ, metres relative to the asset origin). For five assets it equals the measured XZ bounds; for the windmill it is the tower base only (sails overhang it at ~3–5.5 m height) and is labelled accordingly.',
  text:
    'The SHIP plaque on the shipping bin and the FRESH sign and hanging crate icon on the village store are built from original 3x5 pixel-block lettering and simple coloured prisms; no font files are used.',
};

export const PALETTE = {
  plaster: ['#F4E6C8', '#EAD4AC', '#FAF0DA'],
  timber: ['#5A3B28', '#7A5334', '#A9794C'],
  oak: ['#C08A55', '#D5A26B', '#98683D'],
  sage: ['#72815A', '#586647', '#8E9D6E'],
  roofOrange: ['#D2602F', '#E0773F', '#B24A25'],
  roofRed: ['#B63A2E', '#CC4B39', '#8E2A23'],
  barnRed: ['#B83A2E', '#CC4A3B', '#93291F'],
  stone: ['#B5A68D', '#968873', '#CBBBA0'],
  trim: ['#F6EDD8', '#EADCB9'],
  door: ['#3F7770', '#2F5B56'],
  brass: '#D9A84E',
  iron: '#3F3A34',
  windowGlow: { base: '#FFD37F', emission: '#FFB347', strength: 0.7 },
  hay: ['#E8BB54', '#C99A3A'],
  foliage: ['#5C8B42', '#7FA84E', '#47703A'],
  flowers: ['#E07852', '#EFBB45', '#F6EBD2', '#D57A92', '#B58BC9'],
  produce: { turnip: '#F2E6D2', turnipPurple: '#9B5E9E', carrot: '#E9812E', cabbage: '#7FA84E' },
  awning: ['#F6E9CE', '#D8623F'],
  previewOnly: {
    grass: '#8A9A5A',
    stone: ['#C0B197', '#B3A288', '#9C8D76'],
    leaves: ['#4F7C40', '#6C9747'],
    trunk: '#5F4530',
    flowers: ['#E07852', '#EFBB45', '#F6EBD2'],
  },
};

// Per-asset editorial metadata + acceptance envelopes. `width` is the
// measured X extent (glTF X), `height` the measured Y extent (glTF Y, from the
// y=0 ground plane), `depth` the measured Z extent (glTF Z).
export const ASSETS = [
  {
    id: 'farmhouse',
    object: 'Farmhouse',
    file: 'farmhouse.glb',
    preview: 'farmhouse.png',
    name: 'Cozy Farmhouse',
    description:
      'One-storey cream-plaster cottage with dark timber framing, a warm terracotta front-gabled roof with shingle courses and ridge cap, a stone foundation and front step, a teal plank front door with a small glowing lite under a little pent porch, two flower-boxed glowing front windows with teal shutters, a round gable window, a stone chimney with a terracotta pot, side/back windows and a climbing ivy patch.',
    features: [
      'front-gabled terracotta roof with five shingle courses per slope and a raised ridge cap',
      'cream plaster walls with dark timber corner posts, sill, top plate, gable collar beam, braces and king-style gable framing',
      'offset teal front door with cream frame, brass knob, letter slot and glowing lite, under a small pent porch',
      'two glowing front windows in cream frames with mullions, teal shutters, oak flower boxes with coral/yellow/cream flowers and leaves',
      'round glowing bullseye gable window with cream ring and cross mullions',
      'stone foundation with individually coloured ashlar blocks, front stone step, and a stone chimney with cap and terracotta pot',
      'one glowing window on each side wall and one on the back wall; ivy climbing the front-left corner',
    ],
    limits: { width: [5.0, 5.8], height: [3.0, 3.6], depth: [4.2, 4.8], triangles: 12000, bytes: 2 * 1024 * 1024 },
    previewCamera: { location: [5.6, -11.0, 4.3], target: [-0.05, -0.15, 1.85], lens: 50 },
    previewNote: 'three-quarter front-right view showing the door, both front windows, flower boxes, gable window, chimney and right-side window',
    prompt: 'cream/timber cottage with warm orange/terracotta gable roof and chimney, stone foundation, door on +Z, glowing windows, flower boxes and ivy',
    doorNote: 'door centred at x = -0.45 m, visibly offset on the +Z front',
  },
  {
    id: 'barn',
    object: 'Barn',
    file: 'barn.glb',
    preview: 'barn.png',
    name: 'Red Gambrel Barn',
    description:
      'Classic red timber barn with cream trim, a gambrel roof with four shingle-banded slopes, a stone plinth, cream-framed double doors with cream X-bracing, brass handles and iron strap hinges, a hayloft window with open shutters and a hay bale, a projecting hoist beam with pulley and rope hook, side stable windows, and cream corner boards and bargeboards.',
    features: [
      'gambrel roof with steep lower and shallow upper slopes, shingle courses, a raised cream ridge cap and cream bargeboards on both gables',
      'red board-and-batten walls with darker red battens, cream corner boards, base and top trim',
      'big double front doors (2.2 m opening) with cream X-bracing on each leaf, vertical plank grooves, iron strap hinges and brass pull handles',
      'hayloft window above the doors with a cream frame, open red shutters, dark interior and a golden hay bale; projecting hoist beam with iron pulley and rope hook',
      'stone plinth with coloured ashlar blocks and a front stone threshold',
      'small glowing stable windows on both side walls and a rear hay door',
    ],
    limits: { width: [4.6, 5.4], height: [3.4, 4.2], depth: [4.0, 4.8], triangles: 12000, bytes: 2 * 1024 * 1024 },
    previewCamera: { location: [5.21, -10.55, 4.31], target: [-0.05, -0.15, 2.0], lens: 50 },
    previewNote: 'three-quarter front-right view showing the gambrel gable, double doors, hayloft, hoist beam and side window',
    prompt: 'red barn with gambrel roof, cream trim, double doors on +Z, hayloft window, stone plinth',
    doorNote: 'double doors centred at x = 0 on the +Z front',
  },
  {
    id: 'chicken-coop',
    object: 'ChickenCoop',
    file: 'chicken-coop.glb',
    preview: 'chicken-coop.png',
    name: 'Chicken Coop',
    description:
      'Small raised cream-and-red timber chicken coop on four short legs with stone footings. Steep red-orange gable roof with cream bargeboards and ridge cap, boarded red base skirt and corner posts, an arched pop-hole with a cleated wooden ramp, a cream-framed chicken-wire window with a dark straw-filled interior, a front perch, a side nesting box with a red hinged lid and brass latch, a gable vent, and a plump cream hen on the ground beside the ramp.',
    features: [
      'raised timber floor on four legs with stone footings and a red skirt',
      'steep terracotta-red gable roof with shingle courses, raised ridge cap and cream bargeboards',
      'frosted cream plaster walls with red corner boards, top plate and base boards',
      'arched pop-hole with a red-and-cream frame and a cleated oak ramp to the ground',
      'cream-framed chicken-wire window with iron lattice bars, dark interior and a straw nest',
      'front timber perch on brackets; side nesting box with a sloped red lid, brass latch and dark hatch',
      'round slatted gable vent and a small original low-poly cream hen with a red comb beside the ramp',
    ],
    limits: { width: [2.2, 2.8], height: [1.9, 2.4], depth: [1.8, 2.3], triangles: 8000, bytes: 2 * 1024 * 1024 },
    previewCamera: { location: [2.75, -5.5, 2.25], target: [0.03, -0.18, 0.98], lens: 50 },
    previewNote: 'three-quarter front-right view showing the ramp, pop-hole, wire window, perch, hen, gable vent and side nest box',
    prompt: 'small cream/red timber coop with steep roof, chicken-wire/door front, ramp or perch',
    doorNote: 'pop-hole and ramp at x = -0.38 m on the +Z front; wire window at x = 0.52 m',
  },
  {
    id: 'shipping-bin',
    object: 'ShippingBin',
    file: 'shipping-bin.glb',
    preview: 'shipping-bin.png',
    name: 'Shipping Bin',
    description:
      'Chunky honey-oak shipping chest on four short feet, built from layered horizontal planks with dark seams, iron corner straps and rivets, and a gently arched plank lid hinged at the back and propped slightly ajar. Inside, a turnip, carrots and a cabbage peek out. Two iron straps cross the lid into the front, brass hinge barrels sit at the back, and a brass hasp with padlock sits at the front. A cream plaque with hand-built dark-red SHIP lettering and a small leaf marks the front.',
    features: [
      'chunky oak chest with nine-plank body, varied honey-oak boards, dark seams and corner posts',
      'four sturdy feet with iron shoes',
      'gently arched multi-slat lid on two brass hinges, propped slightly open to reveal dark interior and produce',
      'iron straps over the lid and down the front with brass rivets',
      'cream SHIP plaque with original 3x5 pixel-block lettering and a leaf motif, brass rivets',
      'brass hasp and padlock on the front, rope pull handles on both sides',
      'produce inside: white/purple turnip, orange carrots with green tops and a green cabbage',
    ],
    limits: { width: [1.4, 1.8], height: [0.9, 1.15], depth: [0.7, 0.9], triangles: 6000, bytes: 2 * 1024 * 1024 },
    previewCamera: { location: [1.84, -3.12, 1.94], target: [0.0, -0.02, 0.58], lens: 50 },
    previewNote: 'close three-quarter front-right view showing the SHIP plaque, brass hasp, iron straps, hinges, ajar lid and produce',
    prompt: 'chunky wooden shipping chest with hinged lid, metal straps/hinges and a small sign/plaque',
    doorNote: 'plaque and hasp on the +Z front',
  },
  {
    id: 'windmill',
    object: 'Windmill',
    file: 'windmill.glb',
    preview: 'windmill.png',
    name: 'Lattice-Sail Windmill',
    description:
      'Tapered octagonal cream-plaster windmill tower on a stone base, with sage and red timber framing, a small teal door and step, a round glowing window, a tiny side chimney pipe, a conical terracotta cap with brass finial, and four large lattice sails on a brass-and-iron hub facing +Z. An iron tail pole and wooden gallery ledge complete the silhouette.',
    features: [
      'octagonal tapered tower on a stone base with sage corner ribs, red belts and cream plaster panels',
      'conical terracotta roof with shingle bands and a brass finial',
      'four latticed sails (timber spar, crossbar and cream lattice slats) set at 45 degrees in the XZ plane facing +Z, mounted on a projecting axle and brass hub',
      'small teal arched plank door with stone step on the +Z base and a round glowing tower window above',
      'timber gallery ledge with iron brackets at the base of the cap',
      'tail pole and a squat side chimney pipe',
    ],
    limits: { width: [3.0, 4.0], height: [5.0, 6.5], depth: [2.0, 2.8], triangles: 10000, bytes: 2 * 1024 * 1024 },
    footprint: { minX: -1.2, maxX: 1.2, minZ: -1.2, maxZ: 1.45 },
    footprintNote:
      'suggested collision footprint is the octagonal tower base 2.4 m square plus the front stoop to z = 1.45 m (2.4 × 2.65 m, 2.0–2.8 m envelope); the sails span ~3.2 m wide and overhang the base at about 2.8–5.9 m height so they are excluded from ground collision',
    previewCamera: { location: [4.95, -12.2, 5.15], target: [0.0, -0.35, 2.9], lens: 50 },
    previewNote: 'three-quarter front-right view showing the tower, sails, door, round window and cap against the sky',
    prompt: '2.0-2.8m footprint, 5-6.5m tall, lattice sails',
    doorNote: 'door and sails face +Z; hub at y = -1.0 m in front of the tower',
  },
  {
    id: 'village-store',
    object: 'VillageStore',
    file: 'village-store.glb',
    preview: 'village-store.png',
    name: 'Village Store',
    description:
      'Charming village shop in the same cream-plaster, sage-timber and terracotta family as the farmhouse. A wide coral-and-cream striped scalloped awning shades a big glowing display window and a teal glazed shop door; a teal FRESH sign with cream pixel-block letters sits above the awning under the front-gable roof. A round cream clock, wall lantern, flower boxes, flower pots and stacked produce crates of turnips, carrots and cabbages dress the frontage; the roof has shingle courses, a ridge cap and a small brick chimney.',
    features: [
      'front-gabled terracotta shingle roof with ridge cap, cream bargeboards and a small stone chimney',
      'cream plaster upper walls over sage-green board wainscot with sage corner posts, beams and cream trim',
      'wide coral-and-cream striped awning with scalloped valance tabs and iron brackets',
      'teal FRESH sign board with cream original 3x5 pixel-block lettering and brass corner rivets, plus a round cream clock with brass hub and twelve ticks in the gable',
      'big glowing cream-framed display window with mullions and a flower box, plus a small side window',
      'teal glazed front door with brass handle and stone step; a wall lantern beside the window',
      'three produce crates (two stacked) and two terracotta flower pots on the +Z frontage, plus a striped awning valance with eighteen rounded scallop tabs',
    ],
    limits: { width: [4.7, 5.7], height: [3.4, 4.1], depth: [4.2, 5.2], triangles: 12000, bytes: 2 * 1024 * 1024 },
    previewCamera: { location: [5.55, -11.2, 4.25], target: [-0.05, -0.35, 1.8], lens: 50 },
    previewNote: 'three-quarter front-right view showing the striped awning, FRESH sign, display window, door, clock, crates and flower pots',
    prompt: 'HM-style shop with striped awning and sign; ~4.8-5.6m wide',
    doorNote: 'shop door at x = -1.35 m and FRESH sign centred on the +Z front',
  },
];

export const ASSET_BY_ID = Object.fromEntries(ASSETS.map((a) => [a.id, a]));

export const PREVIEWS = [
  ...ASSETS.map((a) => ({ file: `previews/buildings/${a.preview}`, asset: a.id, kind: 'single render' })),
  { file: 'previews/buildings/contact-sheet.png', asset: 'all', kind: 'contact sheet' },
];
