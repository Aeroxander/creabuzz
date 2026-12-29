// animals.mjs — source metadata for the original Creaton farm-animal pack.
//
// Pure data: names, palette slots (sRGB hex -> linear Principled baseColorFactor
// in the generator), per-animal joint rest poses and budgets. Geometry lives in
// hm-animals.mjs + designs/*.mjs, clips in lib/shows.mjs. No textures, UVs,
// fonts, morph targets or third-party assets are involved.
//
// The pack is original: Biscuit, Nutmeg, Clover and Poppy are new
// creations for the Creaton world. The cozy farm-life genre and the idea of a
// chibi farm-animal cast are the only debts to the Harvest Moon reference; no
// sprite, texture, model, name, story text or code from the reference (or from
// the fan HD replacement pack) is copied, traced, loaded or redistributed.

export const LICENSE_NOTE =
  'Original procedural work created for Creaton; no third-party, extracted or reference-pack art, names, story text or code included. Reference only: genre mood.';

export const PACK_ID = 'creaton-world-assets-hm-animals';
export const MANIFEST_SCHEMA = 'creaton.world-assets.hm-animals/1';

export const GENERATOR = 'scripts/world-assets/hm-animals/hm-animals.mjs (procedural glTF 2.0; original Creaton farm animals)';

// Roughness / metallic per material slot. Colours come from each animal's palette.
export const MATERIAL_DEFAULTS = {
  // shared
  cream: { roughness: 0.84 },
  creamLight: { roughness: 0.84 },
  eye: { roughness: 0.26 },
  eyeShine: { roughness: 0.08 },
  nose: { roughness: 0.4 },
  brow: { roughness: 0.8 },
  blush: { roughness: 0.82 },
  mouth: { roughness: 0.55 },
  tongue: { roughness: 0.46 },
  innerEar: { roughness: 0.72 },
  darkBrown: { roughness: 0.5 },
  collarRed: { roughness: 0.6 },
  collar: { roughness: 0.62 },
  brass: { roughness: 0.3, metallic: 0.55 },
  leaf: { roughness: 0.62 },
  leafDark: { roughness: 0.66 },
  hoof: { roughness: 0.5 },
  // dog
  honey: { roughness: 0.86 },
  honeyLight: { roughness: 0.86 },
  ear: { roughness: 0.87 },
  earInner: { roughness: 0.86 },
  // hen
  buff: { roughness: 0.86 },
  buffLight: { roughness: 0.86 },
  speckle: { roughness: 0.86 },
  wing: { roughness: 0.86 },
  tailDark: { roughness: 0.86 },
  comb: { roughness: 0.56 },
  beak: { roughness: 0.42 },
  beakDark: { roughness: 0.46 },
  legGold: { roughness: 0.52 },
  // cow
  patch: { roughness: 0.86 },
  patchLight: { roughness: 0.86 },
  muzzlePink: { roughness: 0.58 },
  udder: { roughness: 0.6 },
  horn: { roughness: 0.48 },
  hornTip: { roughness: 0.48 },
  mouth: { roughness: 0.55 },
  // sheep
  wool: { roughness: 0.93 },
  woolShade: { roughness: 0.93 },
  mocha: { roughness: 0.86 },
  muzzle: { roughness: 0.82 },
  hornShade: { roughness: 0.5 },
};

// Clip contract. Names are fixed by the host/client contract; the client plays
// `Idle` when a host NPC is stationary and `Walk` while it moves. `Run` is the
// optional extra on Biscuit, the farm dog.
export const CLIP_CONTRACT = {
  Idle: { duration: [2.0, 3.0], loop: true },
  Walk: { duration: [0.8, 1.2], loop: true },
  Run: { duration: [0.6, 1.0], loop: true, optional: true },
};

export const BASE_LIMITS = {
  bytes: 2_000_000,
  triangles: 12_000,
  groundTolerance: 0.004,
  centreTolerance: 0.06,
};

export const ANIMAL_ORDER = ['dog', 'hen', 'cow', 'sheep'];

// Joint tables are authored parent-first so forward kinematics can walk them in
// order. Names ending in .L are on the animal's left (+X), because the animal
// faces +Z. Root is the ground pivot at the origin and never carries vertices.
export const ANIMALS = {
  dog: {
    id: 'dog',
    file: 'dog.glb',
    name: 'Biscuit',
    role: 'farm dog',
    heroFile: 'dog.png',
    palette: {
      honey: '#D9A25A',
      honeyLight: '#EAC183',
      cream: '#F7E9CC',
      ear: '#6C4329',
      earInner: '#8C5B3A',
      eye: '#2A1B14',
      eyeShine: '#FFF9EC',
      nose: '#3A2419',
      brow: '#8A5A31',
      blush: '#EFA789',
      tongue: '#EE8E84',
      mouth: '#4A2B1E',
      collarRed: '#C8452F',
      leaf: '#6FA34A',
      leafDark: '#4F7F38',
      brass: '#D9A63C',
    },
    budgets: { height: [0.55, 0.75], length: [0.75, 1.0], width: [0.3, 0.6], triangles: 12_000, bytes: 2_000_000 },
    clips: [
      { name: 'Idle', duration: 2.4 },
      { name: 'Walk', duration: 1.0 },
      { name: 'Run', duration: 0.8 },
    ],
    joints: [
      ['Root', null, [0, 0, 0]],
      ['Body', 'Root', [0, 0.35, -0.04]],
      ['Chest', 'Body', [0, 0.385, 0.1]],
      ['Neck', 'Chest', [0, 0.455, 0.245]],
      ['Head', 'Neck', [0, 0.56, 0.35]],
      ['Ear.L', 'Head', [0.155, 0.6, 0.34]],
      ['Ear.R', 'Head', [-0.155, 0.6, 0.34]],
      ['Tail1', 'Body', [0, 0.46, -0.25]],
      ['Tail2', 'Tail1', [0, 0.56, -0.31]],
      ['LegFL', 'Body', [0.105, 0.31, 0.13]],
      ['PawFL', 'LegFL', [0.105, 0.2, 0.13]],
      ['LegFR', 'Body', [-0.105, 0.31, 0.13]],
      ['PawFR', 'LegFR', [-0.105, 0.2, 0.13]],
      ['LegBL', 'Body', [0.11, 0.3, -0.17]],
      ['PawBL', 'LegBL', [0.11, 0.185, -0.17]],
      ['LegBR', 'Body', [-0.11, 0.3, -0.17]],
      ['PawBR', 'LegBR', [-0.11, 0.185, -0.17]],
    ],
  },

  hen: {
    id: 'hen',
    file: 'hen.glb',
    name: 'Nutmeg',
    role: 'farm hen',
    heroFile: 'hen.png',
    palette: {
      buff: '#DBA45E',
      buffLight: '#EDCB93',
      cream: '#F8ECD2',
      speckle: '#A56B35',
      wing: '#C48D4A',
      tailDark: '#B37D3E',
      comb: '#D8442F',
      beak: '#F2B33D',
      beakDark: '#D28E28',
      legGold: '#E5A23C',
      eye: '#2A1B14',
      eyeShine: '#FFF9EC',
      blush: '#EFA789',
    },
    budgets: { height: [0.35, 0.5], length: [0.3, 0.7], width: [0.2, 0.5], triangles: 12_000, bytes: 2_000_000 },
    clips: [
      { name: 'Idle', duration: 2.4 },
      { name: 'Walk', duration: 1.0 },
    ],
    joints: [
      ['Root', null, [0, 0, 0]],
      ['Body', 'Root', [0, 0.225, -0.01]],
      ['Chest', 'Body', [0, 0.25, 0.07]],
      ['Neck', 'Chest', [0, 0.315, 0.075]],
      ['Head', 'Neck', [0, 0.37, 0.085]],
      ['Comb', 'Head', [0, 0.44, 0.075]],
      ['Beak', 'Head', [0, 0.365, 0.155]],
      ['Wing.L', 'Body', [0.115, 0.295, 0.0]],
      ['Wing.R', 'Body', [-0.115, 0.295, 0.0]],
      ['Tail', 'Body', [0, 0.3, -0.14]],
      ['Leg.L', 'Body', [0.055, 0.14, 0.0]],
      ['Shank.L', 'Leg.L', [0.055, 0.115, 0.008]],
      ['Leg.R', 'Body', [-0.055, 0.14, 0.0]],
      ['Shank.R', 'Leg.R', [-0.055, 0.115, 0.008]],
    ],
  },

  cow: {
    id: 'cow',
    file: 'cow.glb',
    name: 'Clover',
    role: 'farm cow',
    heroFile: 'cow.png',
    palette: {
      cream: '#F1E3C5',
      creamLight: '#FBF3E0',
      patch: '#6B432B',
      patchLight: '#7E5234',
      muzzlePink: '#F2B3A4',
      udder: '#F0B6AA',
      horn: '#EADCB8',
      hornTip: '#D6C29A',
      hoof: '#5C3B27',
      eye: '#2A1B14',
      eyeShine: '#FFF9EC',
      brow: '#5B3A24',
      blush: '#EFA891',
      collarRed: '#C8452F',
      brass: '#D9A63C',
      darkBrown: '#3B2418',
      innerEar: '#F2B2A0',
      mouth: '#4A2B1E',
    },
    budgets: { height: [1.1, 1.35], length: [1.0, 1.8], width: [0.5, 1.0], triangles: 12_000, bytes: 2_000_000 },
    clips: [
      { name: 'Idle', duration: 2.4 },
      { name: 'Walk', duration: 1.0 },
    ],
    joints: [
      ['Root', null, [0, 0, 0]],
      ['Body', 'Root', [0, 0.7, -0.06]],
      ['Chest', 'Body', [0, 0.75, 0.14]],
      ['Neck', 'Chest', [0, 0.84, 0.3]],
      ['Head', 'Neck', [0, 1.0, 0.42]],
      ['Ear.L', 'Head', [0.255, 1.05, 0.4]],
      ['Ear.R', 'Head', [-0.255, 1.05, 0.4]],
      ['Tail1', 'Body', [0, 0.82, -0.46]],
      ['Tail2', 'Tail1', [0, 0.66, -0.55]],
      ['LegFL', 'Body', [0.19, 0.48, 0.26]],
      ['PawFL', 'LegFL', [0.19, 0.22, 0.26]],
      ['LegFR', 'Body', [-0.19, 0.48, 0.26]],
      ['PawFR', 'LegFR', [-0.19, 0.22, 0.26]],
      ['LegBL', 'Body', [0.2, 0.48, -0.3]],
      ['PawBL', 'LegBL', [0.2, 0.22, -0.3]],
      ['LegBR', 'Body', [-0.2, 0.48, -0.3]],
      ['PawBR', 'LegBR', [-0.2, 0.22, -0.3]],
      ['Bell', 'Chest', [0, 0.79, 0.51]],
    ],
  },

  sheep: {
    id: 'sheep',
    file: 'sheep.glb',
    name: 'Poppy',
    role: 'farm sheep',
    heroFile: 'sheep.png',
    palette: {
      wool: '#F6EDD8',
      woolShade: '#EADDC2',
      mocha: '#6C4B38',
      muzzle: '#9A7660',
      horn: '#C49C6C',
      hornShade: '#A98253',
      hoof: '#4B3526',
      eye: '#2A1B14',
      eyeShine: '#FFF9EC',
      brow: '#4E3324',
      blush: '#EEA58F',
      innerEar: '#E7A995',
      collar: '#B2523A',
      brass: '#D9A63C',
      darkBrown: '#3A261B',
      mouth: '#3A261B',
    },
    budgets: { height: [0.75, 0.95], length: [0.6, 1.2], width: [0.4, 0.9], triangles: 12_000, bytes: 2_000_000 },
    clips: [
      { name: 'Idle', duration: 2.4 },
      { name: 'Walk', duration: 1.0 },
    ],
    joints: [
      ['Root', null, [0, 0, 0]],
      ['Body', 'Root', [0, 0.53, -0.02]],
      ['Chest', 'Body', [0, 0.57, 0.12]],
      ['Neck', 'Chest', [0, 0.64, 0.22]],
      ['Head', 'Neck', [0, 0.74, 0.335]],
      ['Ear.L', 'Head', [0.155, 0.775, 0.31]],
      ['Ear.R', 'Head', [-0.155, 0.775, 0.31]],
      ['Horn.L', 'Head', [0.14, 0.83, 0.29]],
      ['Horn.R', 'Head', [-0.14, 0.83, 0.29]],
      ['Tail', 'Body', [0, 0.565, -0.34]],
      ['Bell', 'Chest', [0, 0.61, 0.37]],
      ['LegFL', 'Body', [0.115, 0.37, 0.14]],
      ['PawFL', 'LegFL', [0.115, 0.18, 0.14]],
      ['LegFR', 'Body', [-0.115, 0.37, 0.14]],
      ['PawFR', 'LegFR', [-0.115, 0.18, 0.14]],
      ['LegBL', 'Body', [0.12, 0.36, -0.18]],
      ['PawBL', 'LegBL', [0.12, 0.17, -0.18]],
      ['LegBR', 'Body', [-0.12, 0.36, -0.18]],
      ['PawBR', 'LegBR', [-0.12, 0.17, -0.18]],
    ],
  },
};

export default ANIMALS;
