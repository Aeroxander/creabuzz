// Builder registry: crop id -> stage builder function.
// Each builder signature is (meshBuilder, stageNumber) and appends the stage's
// geometry in metres (Blender +Z up, soil line z = 0, stage origin at x = y = 0).
import { buildTurnip } from './turnip.js';
import { buildPotato } from './potato.js';
import { buildCucumber } from './cucumber.js';
import { buildStrawberry } from './strawberry.js';
import { buildCabbage } from './cabbage.js';
import { buildTomato } from './tomato.js';
import { buildCorn } from './corn.js';
import { buildOnion } from './onion.js';
import { buildPumpkin } from './pumpkin.js';
import { buildPineapple } from './pineapple.js';
import { buildEggplant } from './eggplant.js';
import { buildCarrot } from './carrot.js';
import { buildSweetPotato } from './sweet-potato.js';
import { buildSpinach } from './spinach.js';
import { buildGreenPepper } from './green-pepper.js';
import { buildMoondrop } from './moondrop.js';
import { buildToyflower } from './toyflower.js';
import { buildPinkcat } from './pinkcat.js';
import { buildMagicGrass } from './magic-grass.js';

export const BUILDERS = {
  turnip: buildTurnip,
  potato: buildPotato,
  cucumber: buildCucumber,
  strawberry: buildStrawberry,
  cabbage: buildCabbage,
  tomato: buildTomato,
  corn: buildCorn,
  onion: buildOnion,
  pumpkin: buildPumpkin,
  pineapple: buildPineapple,
  eggplant: buildEggplant,
  carrot: buildCarrot,
  'sweet-potato': buildSweetPotato,
  spinach: buildSpinach,
  'green-pepper': buildGreenPepper,
  moondrop: buildMoondrop,
  toyflower: buildToyflower,
  pinkcat: buildPinkcat,
  'magic-grass': buildMagicGrass,
};
