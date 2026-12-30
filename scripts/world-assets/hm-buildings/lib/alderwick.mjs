// Alderwick style layer for the shared building generator.
//
// Pure data (no bpy import) so both the Baku generator (buildings.js) and the
// Alderwick pack validator (scripts/world-assets/alderwick-kit/validate.mjs)
// can read the same source of truth.
//
// The Alderwick pass is a palette + signage + preview-lighting skin over the
// original HM geometry in buildings.js. Material NAMES are deliberately kept
// as HM_* for backwards compatibility: the default (params.style omitted or
// "hm") path resolves every material from the original defineMaterials()
// table and exports byte-identical HM GLBs. When params.style is "alderwick"
// the same names are re-coloured through the tables below, per asset.
//
// Palette direction: a lived-in, honeyed storybook market town — honey
// limestone/roughcast plaster, cream and buff trim, darker oak half-timbering,
// slate (farmhouse + barn) and weathered terracotta (store + windmill) roofs,
// muted sage/teal joinery and awning, warm glowing windows, brass and iron.
// No textures are introduced: every material is still a flat Principled
// baseColor.

export const ALDERWICK_STYLE_ID = 'alderwick';
export const ALDERWICK_PALETTE_VERSION = 'alderwick-1';

// Shared palette. A value is either a hex string (baseColor only) or
// { hex, opts } where opts overrides the material() options (emission etc.).
export const ALDERWICK_SHARED_PALETTE = {
  // honey limestone roughcast plaster
  HM_Plaster: '#E6C085',
  HM_PlasterShade: '#D2A66A',
  HM_PlasterLight: '#F1D49B',
  // cream and buff trim; dark oak half-timbering
  HM_CreamTrim: '#F4E1B8',
  HM_CreamShade: '#E2C894',
  HM_TimberDark: '#38251A',
  HM_Timber: '#563823',
  HM_TimberLight: '#7B5332',
  // honey oak
  HM_Oak: '#B4763A',
  HM_OakLight: '#CE9352',
  HM_OakDark: '#8A582B',
  // muted sage
  HM_Sage: '#5E7350',
  HM_SageDark: '#43573B',
  HM_SageLight: '#7C9062',
  // weathered terracotta (store, windmill, coop)
  HM_RoofOrange: '#B1623D',
  HM_RoofOrangeLight: '#C7794D',
  HM_RoofOrangeDark: '#8E4C30',
  // slate (barn)
  HM_RoofRed: '#4E5A61',
  HM_RoofRedLight: '#64717A',
  HM_RoofRedDark: '#39444B',
  // russet oak-stain barn walls (windmill overrides to teal accents)
  HM_BarnRed: '#7A3C29',
  HM_BarnRedLight: '#8F4A33',
  HM_BarnRedDark: '#5C2A1C',
  // honey limestone ashlar, warm brick
  HM_Stone: '#C8AE84',
  HM_StoneDark: '#A78C63',
  HM_StoneLight: '#DFC69A',
  HM_StoneWarm: '#D3B587',
  HM_Brick: '#B25F3E',
  HM_BrickDark: '#8C482F',
  // muted teal joinery
  HM_DoorTeal: '#3B6C63',
  HM_DoorTealDark: '#2A514C',
  // warm glowing windows
  HM_WindowGlow: { hex: '#FFD179', opts: { roughness: 0.5, emission: '#FFAA3C', emissionStrength: 0.85 } },
  HM_WindowWarm: { hex: '#FFC76B', opts: { roughness: 0.5, emission: '#FFA037', emissionStrength: 0.7 } },
  HM_WindowDark: '#3A2C20',
  HM_InteriorDark: '#2A1F16',
  // brass and iron
  HM_Iron: { hex: '#3C3731', opts: { roughness: 0.48, metallic: 0.5 } },
  HM_IronDark: { hex: '#292622', opts: { roughness: 0.5, metallic: 0.45 } },
  HM_Brass: { hex: '#D9A54A', opts: { roughness: 0.35, metallic: 0.65 } },
  HM_BrassDark: { hex: '#AD7C2F', opts: { roughness: 0.4, metallic: 0.6 } },
  HM_Rope: '#C39B5D',
  // greenery and flowers (retained)
  HM_Leaf: '#557C38',
  HM_LeafLight: '#769D45',
  HM_LeafDeep: '#416733',
  HM_Stem: '#67853D',
  HM_FlowerCoral: '#DC6E47',
  HM_FlowerYellow: '#F0B83E',
  HM_FlowerCream: '#F6E7C8',
  HM_FlowerPink: '#D0728A',
  HM_FlowerLavender: '#AC83C0',
  HM_FlowerCentre: '#F2C146',
  HM_Terracotta: '#B7613B',
  HM_TerracottaDark: '#94492C',
  HM_Soil: '#4A3220',
  // hay / straw
  HM_Hay: '#E0AF48',
  HM_HayDark: '#BF8E30',
  HM_Straw: '#D2A54E',
  // produce (retained)
  HM_TurnipWhite: '#F0E2CA',
  HM_TurnipPurple: '#8F5796',
  HM_Carrot: '#E57826',
  HM_CarrotDark: '#C25E1B',
  HM_Cabbage: '#7AA045',
  HM_CabbageLight: '#9EBB60',
  // signage, awning, clock
  HM_SignCream: '#EFDBAF',
  HM_SignTeal: '#2E5A54',
  HM_SignInk: '#6F2C20',
  HM_AwningCream: '#F1DFB8',
  HM_AwningCoral: '#4C766C', // legacy name, resolves to muted teal in Alderwick
  HM_ClockFace: '#F4E7CB',
  HM_Chalk: '#EDE0C4',
};

// Per-asset palette overrides layered over the shared palette.
export const ALDERWICK_ASSET_PALETTE = {
  // Slate roof on the honey-plaster, dark-oak cottage (terracotta pot retained).
  farmhouse: {
    HM_RoofOrange: '#4E5A61',
    HM_RoofOrangeLight: '#64717A',
    HM_RoofOrangeDark: '#39444B',
  },
  // Barn: slate gambrel roof + russet oak-stain walls come from the shared table.
  barn: {},
  // Windmill: the legacy "barn red" accent (belts, sail tips, threshold, tail
  // ball) becomes muted teal; sage ribs and terracotta cap come from shared.
  windmill: {
    HM_BarnRed: '#3E6E66',
    HM_BarnRedLight: '#4F8077',
    HM_BarnRedDark: '#2D534D',
  },
  // Store: weathered terracotta roof, muted teal awning stripes from shared.
  'village-store': {},
  // Market share bin: honey oak, iron, brass and dark ink from shared.
  'shipping-bin': {},
  // Meeting house: slate roof, honey plaster, stone and dark oak from shared.
  'meeting-house': {},
};

function normalisePaletteValue(value) {
  return typeof value === 'string' ? { hex: value } : value;
}

// Merged { materialName: { hex, opts? } } for one asset in the Alderwick style.
export function alderwickPaletteFor(assetId) {
  const out = {};
  for (const [name, value] of Object.entries(ALDERWICK_SHARED_PALETTE)) {
    out[name] = normalisePaletteValue(value);
  }
  for (const [name, value] of Object.entries(ALDERWICK_ASSET_PALETTE[assetId] || {})) {
    out[name] = normalisePaletteValue(value);
  }
  return out;
}

// Signage: text + lettering fit. All letters are in the original 3x5 FONT
// (S,H,I,P,F,R,E,G,T,O,A,M,N,C,L,D,K,Y); PANTRY, SHARE and HALL need no new
// glyphs and no font files.
//
// Geometry budget is only used where the longer word actually needs it:
//   - village-store: PANTRY at px 0.05 is 1.15 m wide on the 1.42 m board
//     (FRESH was 0.95 m); the board, trim and clock are unchanged.
//   - shipping-bin: SHARE at px 0.034 would overlap the two leaf motifs at
//     x = +/-0.305, so the letters step down to px 0.028 (0.532 m wide) to sit
//     between them; plaque, leaves and rivets are unchanged.
//   - meeting-house: HALL at px 0.05 is 0.75 m wide inside a 1.40 m board.
export const ALDERWICK_SIGNS = {
  'shipping-bin': { text: 'SHARE', px: 0.028, pz: 0.046, gap: 1 },
  'village-store': { text: 'PANTRY', px: 0.05, pz: 0.066, gap: 1 },
  'meeting-house': { text: 'HALL', px: 0.05, pz: 0.062, gap: 1 },
};

// Golden-hour preview stage for Alderwick (preview-only; never exported).
// Warmer, lower key light, amber horizon and richer olive ground than HM.
export const ALDERWICK_PREVIEW_STAGE = {
  horizon: '#F4CE96',
  zenith: '#819EC2',
  strength: 0.95,
  groundHex: '#7F8F54',
  sunEnergy: 3.7,
  sunHex: '#FFD199',
  sunRotation: [0.97, 0, -0.68],
  sunAngle: 0.11,
  fillEnergy: 0.9,
  fillHex: '#D2E0F8',
  exposure: 0.0,
  samples: 48,
};

// The optional sixth Alderwick-only asset. Identity fields used by the shared
// generator; editorial metadata for the pack manifest lives in
// scripts/world-assets/alderwick-kit/assets.mjs.
export const ALDERWICK_MEETING_HOUSE = {
  id: 'meeting-house',
  object: 'MeetingHouse',
  file: 'meeting-house.glb',
  preview: 'meeting-house.png',
  previewCamera: { location: [5.75, -12.0, 4.9], target: [0.0, -0.3, 2.45], lens: 50 },
};

// Provenance strings reused by the Alderwick manifest / README.
export const ALDERWICK_PROVENANCE = {
  generator: 'scripts/world-assets/hm-buildings/buildings.js',
  styleLayer: 'scripts/world-assets/hm-buildings/lib/alderwick.mjs',
  invocation: 'params.style = "alderwick" (default params.style omits the skin and reproduces the HM pack)',
  geometry:
    'Alderwick reuses the original procedural HM building geometry; the only shape edits are the sign-lettering fit (SHARE px 0.028 on the bin) and the new sixth meeting-house asset. No extracted or third-party assets.',
  materials:
    'Material names keep their legacy HM_* identifiers for backwards compatibility; the Alderwick palette resolves those names to new honey/sage/slate/teal base colours and warmer window emission. Untextured Principled baseColor only.',
};
