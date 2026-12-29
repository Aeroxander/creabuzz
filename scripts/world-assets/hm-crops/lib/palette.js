// Shared material palette for the HM crop stages.
//
// Every material is a plain Principled BSDF base colour (linear RGBA in glTF),
// no textures or UVs. Names are prefixed HM_ so they never collide with the
// other world-asset sets if a session is reused. Roughness is tuned per family:
// leaves and soil are matte, ripe produce is slightly glossy.
import { material } from './geo.js';

const MATTE = { roughness: 0.86, specular: 0.2 };
const LEAF = { roughness: 0.78, specular: 0.22 };
const SOIL = { roughness: 0.97, specular: 0.12 };
const WOOD = { roughness: 0.9, specular: 0.15 };
const GLOSS = { roughness: 0.36, specular: 0.5 };
const SOFT_GLOSS = { roughness: 0.5, specular: 0.38 };
const PETAL = { roughness: 0.7, specular: 0.25 };

// [name, sRGB hex, material options]
export const MATERIALS = [
  // --- soil / general -----------------------------------------------------
  ['HM_SoilDark', '#5B3E28', SOIL],
  ['HM_Soil', '#6D4C32', SOIL],
  ['HM_SoilLight', '#825F3E', SOIL],
  ['HM_Pebble', '#A4917A', MATTE],
  ['HM_PebbleWarm', '#BFA684', MATTE],
  ['HM_Stem', '#6FA33C', LEAF],
  ['HM_StemDark', '#4F7E2E', LEAF],
  ['HM_Wood', '#B98A52', WOOD],
  ['HM_WoodDark', '#8A6238', WOOD],

  // --- shared foliage -----------------------------------------------------
  ['HM_Leaf', '#4E9A3D', LEAF],
  ['HM_LeafLight', '#7BC24A', LEAF],
  ['HM_LeafDeep', '#34722F', LEAF],
  ['HM_LeafPale', '#A8D46A', LEAF],
  ['HM_LeafBlue', '#5A9E6A', LEAF],
  ['HM_LeafYellow', '#B9C94A', LEAF],

  // --- shared blossoms ----------------------------------------------------
  ['HM_FlowerWhite', '#FFF8EA', PETAL],
  ['HM_FlowerYellow', '#FFD64A', PETAL],
  ['HM_FlowerCenter', '#F2A62E', MATTE],
  ['HM_FlowerCenterDeep', '#D9821F', MATTE],
  ['HM_FlowerPink', '#F58BB2', PETAL],
  ['HM_FlowerLilac', '#E9D8FF', PETAL],

  // --- turnip -------------------------------------------------------------
  ['HM_TurnipCream', '#F5EAD2', SOFT_GLOSS],
  ['HM_TurnipPurpleLight', '#B06AB0', SOFT_GLOSS],
  ['HM_TurnipPurple', '#8E4A98', SOFT_GLOSS],
  ['HM_TurnipPurpleDeep', '#6B3A76', SOFT_GLOSS],

  // --- potato -------------------------------------------------------------
  ['HM_PotatoSkin', '#C89A62', MATTE],
  ['HM_PotatoSkinLight', '#DDB47C', MATTE],
  ['HM_PotatoSkinDark', '#A87B48', MATTE],

  // --- cucumber -----------------------------------------------------------
  ['HM_Cucumber', '#2F8A46', GLOSS],
  ['HM_CucumberLight', '#58AA5C', GLOSS],
  ['HM_CucumberDark', '#226B36', GLOSS],
  ['HM_CucumberYoung', '#8FC65A', SOFT_GLOSS],

  // --- strawberry ---------------------------------------------------------
  ['HM_Strawberry', '#E6353F', GLOSS],
  ['HM_StrawberryLight', '#FF5C61', GLOSS],
  ['HM_StrawberryDeep', '#C21F30', GLOSS],
  ['HM_StrawberrySeed', '#FFE08A', MATTE],
  ['HM_StrawberryUnripe', '#DCE6A6', SOFT_GLOSS],
  ['HM_StrawberryTurning', '#F59A5C', SOFT_GLOSS],

  // --- cabbage ------------------------------------------------------------
  ['HM_CabbageHead', '#DDE8B4', SOFT_GLOSS],
  ['HM_CabbageHeadLight', '#EEF4CC', SOFT_GLOSS],
  ['HM_CabbageHeadGreen', '#B9D488', SOFT_GLOSS],
  ['HM_CabbageOuter', '#5FA24A', LEAF],
  ['HM_CabbageOuterDeep', '#3F7E38', LEAF],

  // --- tomato -------------------------------------------------------------
  ['HM_Tomato', '#E83B2E', GLOSS],
  ['HM_TomatoLight', '#FF6A4F', GLOSS],
  ['HM_TomatoDeep', '#C3261F', GLOSS],
  ['HM_TomatoGreen', '#8FBF4E', SOFT_GLOSS],
  ['HM_TomatoTurning', '#F79A3E', SOFT_GLOSS],

  // --- corn ---------------------------------------------------------------
  ['HM_CornKernel', '#FFD34A', SOFT_GLOSS],
  ['HM_CornKernelLight', '#FFE98A', SOFT_GLOSS],
  ['HM_CornKernelDeep', '#E8AD2E', SOFT_GLOSS],
  ['HM_CornHusk', '#7DB54A', LEAF],
  ['HM_CornHuskLight', '#A5D06A', LEAF],
  ['HM_CornHuskDeep', '#5E9138', LEAF],
  ['HM_CornTassel', '#E8C96A', MATTE],
  ['HM_CornStalk', '#6E9E3C', LEAF],

  // --- onion --------------------------------------------------------------
  ['HM_OnionGold', '#E0AE52', SOFT_GLOSS],
  ['HM_OnionGoldLight', '#F2CD7E', SOFT_GLOSS],
  ['HM_OnionGoldDeep', '#BC8438', SOFT_GLOSS],
  ['HM_OnionSkin', '#C99245', MATTE],
  ['HM_OnionShoot', '#5E9E4A', LEAF],
  ['HM_OnionShootLight', '#8CC25E', LEAF],

  // --- pumpkin ------------------------------------------------------------
  ['HM_Pumpkin', '#F28A2A', SOFT_GLOSS],
  ['HM_PumpkinLight', '#FFA845', SOFT_GLOSS],
  ['HM_PumpkinDeep', '#CC6618', SOFT_GLOSS],
  ['HM_PumpkinYoung', '#8DBE4E', SOFT_GLOSS],
  ['HM_PumpkinYoungDeep', '#6A9A3A', SOFT_GLOSS],
  ['HM_PumpkinStem', '#7F9440', LEAF],
  ['HM_PumpkinStemDark', '#5C6F2E', LEAF],

  // --- pineapple ----------------------------------------------------------
  ['HM_PineappleGold', '#F0B63E', SOFT_GLOSS],
  ['HM_PineappleGoldLight', '#FFD36A', SOFT_GLOSS],
  ['HM_PineappleGoldDeep', '#CE8F2C', SOFT_GLOSS],
  ['HM_PineappleYoung', '#9CC456', SOFT_GLOSS],
  ['HM_PineappleYoungDeep', '#6F9A3C', SOFT_GLOSS],
  ['HM_PineappleCrown', '#4E9A3D', LEAF],
  ['HM_PineappleCrownDeep', '#347232', LEAF],

  // --- eggplant -----------------------------------------------------------
  ['HM_Eggplant', '#6B3A8E', GLOSS],
  ['HM_EggplantLight', '#8E5BB5', GLOSS],
  ['HM_EggplantDeep', '#4A2568', GLOSS],
  ['HM_EggplantCalyx', '#5E9A44', LEAF],
  ['HM_EggplantYoung', '#83B05A', SOFT_GLOSS],
  ['HM_EggplantFlower', '#F2E6FF', PETAL],

  // --- carrot -------------------------------------------------------------
  ['HM_Carrot', '#EE7A1E', SOFT_GLOSS],
  ['HM_CarrotLight', '#FF9A3C', SOFT_GLOSS],
  ['HM_CarrotDeep', '#CC5C12', SOFT_GLOSS],

  // --- sweet potato -------------------------------------------------------
  ['HM_SweetPotato', '#A8486E', SOFT_GLOSS],
  ['HM_SweetPotatoLight', '#C86B90', SOFT_GLOSS],
  ['HM_SweetPotatoDeep', '#7E2F52', SOFT_GLOSS],
  ['HM_SweetPotatoLeaf', '#5CA24E', LEAF],
  ['HM_SweetPotatoLeafDeep', '#3F8040', LEAF],
  ['HM_SweetPotatoStem', '#7E9A4A', LEAF],

  // --- spinach ------------------------------------------------------------
  ['HM_Spinach', '#2F7A3C', LEAF],
  ['HM_SpinachLight', '#4F9E4A', LEAF],
  ['HM_SpinachDeep', '#1F5B2E', LEAF],
  ['HM_SpinachStem', '#B65A3E', LEAF],

  // --- green pepper -------------------------------------------------------
  ['HM_Pepper', '#46B24C', GLOSS],
  ['HM_PepperLight', '#7AD86C', GLOSS],
  ['HM_PepperDeep', '#2C8A3A', GLOSS],
  ['HM_PepperStem', '#5E8E3A', LEAF],
  ['HM_PepperFlower', '#FFF8EA', PETAL],

  // --- flower extras ------------------------------------------------------
  ['HM_MoonBlue', '#6D8FE8', SOFT_GLOSS],
  ['HM_MoonBlueLight', '#9BB4FF', SOFT_GLOSS],
  ['HM_MoonBlueDeep', '#4A66C4', SOFT_GLOSS],
  ['HM_MoonCenter', '#FFE27A', MATTE],
  ['HM_ToyYellow', '#FFD23E', PETAL],
  ['HM_ToyOrange', '#FF9A2E', PETAL],
  ['HM_ToyCenter', '#E87A2E', MATTE],
  ['HM_Pinkcat', '#F27BA8', SOFT_GLOSS],
  ['HM_PinkcatLight', '#FFA6C8', SOFT_GLOSS],
  ['HM_PinkcatDeep', '#D4568A', SOFT_GLOSS],
  ['HM_MagicTeal', '#3FB8A8', SOFT_GLOSS],
  ['HM_MagicTealLight', '#7FE0CF', SOFT_GLOSS],
  ['HM_MagicTealDeep', '#2A8A88', SOFT_GLOSS],
  ['HM_MagicSpark', '#FFF6B0', { roughness: 0.4, specular: 0.4, emission: '#FFF2A0', emissionStrength: 1.6 }],
];

// Create every material once. Called at the start of the generator and the
// preview script (material() is lookup-or-create).
export function applyPalette() {
  for (const [name, hex, opts] of MATERIALS) material(name, hex, opts);
}

export const MATERIAL_NAMES = MATERIALS.map(([name]) => name);
