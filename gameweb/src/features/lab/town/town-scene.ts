import { Animation, Scene, World, type Geometry } from "one/game";
import { OPEN_AIR_LOOKS, type OpenAirLook } from "../openair/look";
import { grassWind, toonLight } from "../openair/shaders";
import { meadowTufts } from "../world/meadow";

/**
 * Alderwick's look-dev scene.
 *
 * It reuses the open-air terrain/sky/wind work from Windworn Vale but changes
 * the light and composition for a lived-in town: the sun travels toward the
 * valley (front-lighting the façades), the foreground home leads the eye down
 * a flagstone path to a common with a well, pantry, notice board, meeting house
 * and residents.
 *
 * The cast is the Alderwick storybook recut of our original procedural
 * characters; the town buildings are the original kit in Alderwick's palette
 * (see scripts/world-assets/alderwick-*). Nature and homestead props are the
 * existing original/CC0 assets. The new geometry here is the flagstone path,
 * the plaza ring, the meeting-house approach and the notice board.
 */

export interface TownOrbit {
  yaw: number;
  pitch: number;
  radius: number;
}

export const TOWN_ORBIT: TownOrbit = { yaw: 0.15, pitch: 0.115, radius: 21.5 };
export const TOWN_ORBIT_LIMITS = {
  minYaw: -0.42,
  maxYaw: 0.62,
  minPitch: 0.045,
  maxPitch: 0.28,
  minRadius: 17.5,
  maxRadius: 25.5,
} as const;
export const TOWN_TARGET: readonly [number, number, number] = [0.25, 1.55, -5.8];
export const TOWN_FOV = 0.88;

interface Hill {
  x: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  cy: number;
  color: string;
}

const HILLS: readonly Hill[] = [
  { x: 0, z: 0, rx: 46, ry: 9, rz: 46, cy: -8, color: "#789654" },
  { x: -40, z: -35, rx: 40, ry: 15, rz: 40, cy: -9, color: "#63825b" },
  { x: 36, z: -56, rx: 52, ry: 20, rz: 52, cy: -10, color: "#607c6d" },
  { x: -6, z: -98, rx: 86, ry: 27, rz: 86, cy: -12, color: "#58706c" },
];
const MAIN_HILL = HILLS[0]!;

interface Peak {
  x: number;
  z: number;
  radius: number;
  height: number;
  yaw: number;
  color: string;
}

const PEAKS: readonly Peak[] = [
  { x: -210, z: -250, radius: 82, height: 48, yaw: 2.2, color: "#8f9f9f" },
  { x: -90, z: -160, radius: 48, height: 33, yaw: 0.5, color: "#7a9086" },
  { x: 80, z: -180, radius: 55, height: 38, yaw: 1.9, color: "#7d928a" },
  { x: -10, z: -150, radius: 70, height: 26, yaw: 0.2, color: "#788d83" },
  { x: 25, z: -300, radius: 100, height: 66, yaw: 0.2, color: "#8798a0" },
  { x: 150, z: -250, radius: 82, height: 54, yaw: 1.1, color: "#8fa0a5" },
];

/**
 * Golden-hour light, tuned for a town seen from its own lane rather than a
 * view out over a valley. The sun comes from the camera's side so the timber,
 * plaster and shopfronts are legible; the warm sky and blue-green ridges keep
 * the distance quiet.
 */
export const TOWN_LOOK: OpenAirLook = {
  ...OPEN_AIR_LOOKS.day,
  id: "day",
  label: "Golden hour",
  caption: "Evening settles over the common.",
  sunDirection: [-0.55, -0.34, -0.6],
  sunColor: [1, 0.82, 0.62],
  sunIlluminance: 34_000,
  ambientColor: [0.64, 0.68, 0.88],
  ambientIntensity: 0.34,
  skyZenith: [0.1, 0.26, 0.54],
  skyHorizon: [0.95, 0.72, 0.52],
  skyGround: [0.2, 0.19, 0.16],
  clouds: 0.4,
  cloudSpeed: [0.0034, 0.0012],
  fogColor: [0.82, 0.67, 0.55],
  fogNear: 22,
  fogFar: 360,
  grade: {
    temperature: 0.11,
    tint: 0.012,
    saturation: 1.1,
    contrast: 1.06,
    lift: [0.018, 0.01, 0.006],
    gamma: [1.03, 1.0, 0.97],
    gain: [1.06, 0.99, 0.92],
  },
  bloom: { intensity: 0.24, threshold: 1.08, knee: 0.55, radius: 0.58 },
};

const WELL = { x: 0.3, z: -11.1 } as const;
const NOTICE = { x: 1.9, z: -8.25, yaw: -0.26 } as const;

function hillHeight(hill: Hill, x: number, z: number): number {
  const dx = (x - hill.x) / hill.rx;
  const dz = (z - hill.z) / hill.rz;
  const radiusSquared = dx * dx + dz * dz;
  if (radiusSquared >= 1) return Number.NEGATIVE_INFINITY;
  return hill.cy + hill.ry * Math.sqrt(1 - radiusSquared);
}

export function townHeightAt(x: number, z: number): number {
  let height = -9;
  for (const hill of HILLS) height = Math.max(height, hillHeight(hill, x, z));
  return height;
}

export function townCameraEye(orbit: TownOrbit): [number, number, number] {
  const horizontal = Math.cos(orbit.pitch) * orbit.radius;
  return [
    TOWN_TARGET[0] + horizontal * Math.sin(orbit.yaw),
    TOWN_TARGET[1] + Math.sin(orbit.pitch) * orbit.radius,
    TOWN_TARGET[2] + horizontal * Math.cos(orbit.yaw),
  ];
}

export function updateTownCamera(base: TownWorld, orbit: TownOrbit): void {
  const pose = Scene.lookAt(townCameraEye(orbit), TOWN_TARGET);
  const transform = base.world.entity(base.camera).get(Scene.Transform);
  transform.position.set(...pose.position);
  transform.rotation.set(...pose.rotation);
}

export interface TownWorld {
  world: ReturnType<typeof World.create>;
  camera: number;
  sunEntity: number;
  atmosphereEntity: number;
  terrainMaterial: number;
  grassMaterial: number;
}

type Point = readonly [number, number];

/** Flagstones from the farmhouse door, down the ridge, around the common. */
const PATH_POINTS: readonly Point[] = [
  [-5.1, 5.2],
  [-3.6, 5.3],
  [-2.2, 5.0],
  [-1.0, 4.3],
  [-0.3, 3.2],
  [0.2, 2.0],
  [0.5, 0.8],
  [0.7, -0.4],
  [0.9, -1.6],
  [1.0, -2.8],
  [1.0, -4.0],
  [0.9, -5.2],
  [0.85, -6.4],
  [0.8, -7.6],
  [0.65, -8.8],
  [0.4, -9.8],
  [0.25, -10.8],
];

/** A short approach from the well's ring to the meeting-house door. */
const HALL_APPROACH: readonly Point[] = [
  [0.12, -13.25],
  [0.08, -14.2],
  [0.04, -15.15],
  [0, -16.1],
];

function createPaving(base: TownWorld): void {
  const widths = [0.86, 0.78, 0.9, 0.74, 0.82, 0.7];
  const depths = [0.52, 0.6, 0.48, 0.56, 0.5, 0.62];
  const shades = ["#cbb893", "#bda984", "#d2c09d"];
  const buckets: Geometry[][] = shades.map(() => []);

  const addStone = (x: number, z: number, width: number, depth: number, yaw: number, index: number) => {
    const y = townHeightAt(x, z);
    if (!Number.isFinite(y)) return;
    const stone = Scene.geometry.place(Scene.geometry.box({ size: [width, 0.065, depth] }), {
      position: [x, y + 0.03, z],
      rotation: [0, yaw, 0],
    });
    buckets[index % buckets.length]!.push(stone);
  };

  PATH_POINTS.forEach(([x, z], index) => {
    const previous = PATH_POINTS[Math.max(0, index - 1)]!;
    const next = PATH_POINTS[Math.min(PATH_POINTS.length - 1, index + 1)]!;
    const dx = next[0] - previous[0];
    const dz = next[1] - previous[1];
    const length = Math.hypot(dx, dz) || 1;
    const side = index % 2 === 0 ? 1 : -1;
    const spread = 0.2 + (index % 3) * 0.05;
    addStone(
      x + (-dz / length) * side * spread,
      z + (dx / length) * side * spread,
      widths[index % widths.length]!,
      depths[index % depths.length]!,
      Math.atan2(dx, dz) + side * 0.09,
      index,
    );
  });

  HALL_APPROACH.forEach(([x, z], index) => {
    const side = index % 2 === 0 ? 1 : -1;
    addStone(
      x + side * 0.09,
      z,
      widths[(index + 2) % widths.length]!,
      depths[(index + 1) % depths.length]!,
      side * 0.07,
      index + 2,
    );
  });

  // A loose ring around the well gives the green a centre without needing a
  // flat slab laid over the hill.
  for (let index = 0; index < 14; index += 1) {
    const angle = (index / 14) * Math.PI * 2;
    addStone(
      WELL.x + Math.cos(angle) * 1.72,
      WELL.z + Math.sin(angle) * 1.72,
      0.74 + (index % 2) * 0.08,
      0.48 + (index % 3) * 0.035,
      angle + Math.PI / 2,
      index + 1,
    );
  }

  for (let index = 0; index < buckets.length; index += 1) {
    const stones = buckets[index]!;
    if (stones.length === 0) continue;
    base.world.spawn(
      Scene.Transform(),
      Scene.Model({
        mesh: Scene.mesh(Scene.geometry.merge(...stones)),
        material: base.terrainMaterial,
        color: Scene.color(shades[index]!),
      }),
      Scene.NoShadowCast(),
    );
  }
}

/** A small timber notice board. The paper sheets are separate so they stay cream against the wood. */
function createNoticeBoard(base: TownWorld): void {
  const wood = Scene.geometry.merge(
    Scene.geometry.place(Scene.geometry.box({ size: [0.11, 1.52, 0.11] }), {
      position: [-0.72, 0.76, 0],
      rotation: [0, 0, -0.025],
    }),
    Scene.geometry.place(Scene.geometry.box({ size: [0.11, 1.52, 0.11] }), {
      position: [0.72, 0.76, 0],
      rotation: [0, 0, 0.025],
    }),
    Scene.geometry.place(Scene.geometry.box({ size: [1.7, 0.78, 0.1] }), {
      position: [0, 1.18, 0.04],
    }),
    Scene.geometry.place(Scene.geometry.box({ size: [2.04, 0.085, 0.44] }), {
      position: [0, 1.63, 0.05],
      rotation: [0.08, 0, 0],
    }),
    Scene.geometry.place(Scene.geometry.box({ size: [1.56, 0.085, 0.07] }), {
      position: [0, 0.76, 0.09],
    }),
  );
  const paper = Scene.geometry.merge(
    Scene.geometry.place(Scene.geometry.box({ size: [0.34, 0.28, 0.018] }), {
      position: [-0.43, 1.25, 0.1],
      rotation: [0, 0, 0.035],
    }),
    Scene.geometry.place(Scene.geometry.box({ size: [0.3, 0.36, 0.018] }), {
      position: [0.04, 1.22, 0.1],
      rotation: [0, 0, -0.025],
    }),
    Scene.geometry.place(Scene.geometry.box({ size: [0.3, 0.25, 0.018] }), {
      position: [0.46, 1.28, 0.1],
      rotation: [0, 0, -0.06],
    }),
  );
  const y = townHeightAt(NOTICE.x, NOTICE.z);
  if (!Number.isFinite(y)) return;

  const woodMaterial = Scene.material({
    color: Scene.color("#ffffff"),
    roughness: 0.82,
    metalness: 0,
    light: toonLight,
  });
  const paperMaterial = Scene.material({
    color: Scene.color("#ffffff"),
    roughness: 0.95,
    metalness: 0,
    light: toonLight,
  });
  const transform = Scene.Transform({
    position: [NOTICE.x, y + 0.01, NOTICE.z],
    rotation: Scene.turn(NOTICE.yaw),
  });
  base.world.spawn(
    transform,
    Scene.Model({ mesh: Scene.mesh(wood), material: woodMaterial, color: Scene.color("#76512f") }),
  );
  base.world.spawn(
    Scene.Transform({
      position: [NOTICE.x, y + 0.01, NOTICE.z],
      rotation: Scene.turn(NOTICE.yaw),
    }),
    Scene.Model({ mesh: Scene.mesh(paper), material: paperMaterial, color: Scene.color("#efe1c4") }),
    Scene.NoShadowCast(),
  );
}

export function buildTownWorld(): TownWorld {
  const world = World.create();
  world.use(Scene.defaults());

  const camera = world.spawn(
    Scene.Transform(Scene.lookAt(townCameraEye(TOWN_ORBIT), TOWN_TARGET)),
    Scene.PerspectiveCamera({ fov: TOWN_FOV }),
  );

  const sunEntity = world.spawn(
    Scene.Transform({ rotation: Scene.aim(TOWN_LOOK.sunDirection) }),
    Scene.DirectionalLight({
      color: [...TOWN_LOOK.sunColor],
      illuminance: TOWN_LOOK.sunIlluminance,
    }),
    Scene.Shadow({ size: 2048, softness: 2.6 }),
  );

  const atmosphereEntity = world.spawn(
    Scene.Volume(),
    Scene.Sky({
      zenith: [...TOWN_LOOK.skyZenith],
      horizon: [...TOWN_LOOK.skyHorizon],
      ground: [...TOWN_LOOK.skyGround],
      clouds: TOWN_LOOK.clouds,
      cloudSpeed: [...TOWN_LOOK.cloudSpeed],
    }),
    Scene.Ambient({
      color: [...TOWN_LOOK.ambientColor],
      intensity: TOWN_LOOK.ambientIntensity,
    }),
    Scene.Fog({
      color: [...TOWN_LOOK.fogColor],
      near: TOWN_LOOK.fogNear,
      far: TOWN_LOOK.fogFar,
    }),
    Scene.Tonemap(),
    Scene.ColorGrade(TOWN_LOOK.grade),
    Scene.Bloom(TOWN_LOOK.bloom),
    Scene.Vignette({ intensity: 0.14, smoothness: 0.55 }),
    Scene.FilmGrain({ intensity: 0.012, size: 1.5 }),
  );

  const terrainMaterial = Scene.material({
    color: Scene.color("#ffffff"),
    roughness: 0.95,
    metalness: 0,
    light: toonLight,
  });
  const grassMaterial = Scene.material({
    color: Scene.color("#ffffff"),
    roughness: 0.92,
    metalness: 0,
    vertex: grassWind,
    light: toonLight,
  });

  const hillMesh = Scene.mesh(Scene.geometry.sphere({ radius: 1, segments: 48, rings: 24, flat: false }));
  const peakMesh = Scene.mesh(Scene.geometry.prism({ sides: 7, radius: 1, top: 0.045, height: 1, smooth: true }));
  const valleyMesh = Scene.mesh(Scene.geometry.plane({ size: 900, segments: 1 }));

  for (const hill of HILLS) {
    world.spawn(
      Scene.Transform({ position: [hill.x, hill.cy, hill.z], scale: [hill.rx, hill.ry, hill.rz] }),
      Scene.Model({ mesh: hillMesh, material: terrainMaterial, color: Scene.color(hill.color) }),
      Scene.NoShadowCast(),
    );
  }
  world.spawn(
    Scene.Transform({ position: [0, -9, 0] }),
    Scene.Model({ mesh: valleyMesh, material: terrainMaterial, color: Scene.color("#5b715a") }),
    Scene.NoShadowCast(),
  );
  for (const peak of PEAKS) {
    world.spawn(
      Scene.Transform({
        position: [peak.x, -9, peak.z],
        rotation: Scene.turn(peak.yaw),
        scale: [peak.radius, peak.height, peak.radius],
      }),
      Scene.Model({ mesh: peakMesh, material: terrainMaterial, color: Scene.color(peak.color) }),
      Scene.NoShadowCast(),
    );
  }

  const base: TownWorld = { world, camera, sunEntity, atmosphereEntity, terrainMaterial, grassMaterial };
  createPaving(base);
  createNoticeBoard(base);
  return base;
}

interface TreePlacement {
  kind: "oak" | "pine";
  x: number;
  z: number;
  scale: number;
  yaw: number;
}

const TREES: readonly TreePlacement[] = [
  { kind: "oak", x: 9.7, z: 2.7, scale: 1.22, yaw: 0.6 },
  { kind: "oak", x: -10.4, z: -2.1, scale: 1.08, yaw: 2.1 },
  { kind: "pine", x: 13.4, z: -9.2, scale: 1.25, yaw: 0.9 },
  { kind: "oak", x: -14.2, z: -8.4, scale: 1.32, yaw: 1.4 },
  { kind: "pine", x: 7.4, z: -22.6, scale: 1.75, yaw: 0.5 },
  { kind: "pine", x: -4.6, z: -24.8, scale: 1.65, yaw: 1.2 },
  { kind: "pine", x: -17.2, z: -19.0, scale: 1.9, yaw: 2.3 },
  { kind: "pine", x: 18.0, z: -20.0, scale: 2.0, yaw: 1.6 },
];

type FlowerKind = "flowers" | "flowerBush";
type FlowerPlacement = Omit<TreePlacement, "kind"> & { kind: FlowerKind };
const FLOWERS: readonly FlowerPlacement[] = [
  { kind: "flowerBush", x: -9.2, z: 3.7, scale: 0.82, yaw: 0.3 },
  { kind: "flowerBush", x: -1.6, z: 5.8, scale: 0.7, yaw: 1.8 },
  { kind: "flowers", x: 3.6, z: -6.0, scale: 0.85, yaw: 0.8 },
  { kind: "flowers", x: 0.7, z: -9.6, scale: 0.75, yaw: 2.2 },
  { kind: "flowerBush", x: 6.1, z: -7.6, scale: 0.85, yaw: 1.0 },
  { kind: "flowers", x: -1.8, z: 0.2, scale: 0.75, yaw: 0.2 },
];

type RockPlacement = Omit<TreePlacement, "kind"> & { kind: "rock" };
const ROCKS: readonly RockPlacement[] = [
  { kind: "rock", x: -6.7, z: -3.6, scale: 1.15, yaw: 0.4 },
  { kind: "rock", x: 6.5, z: 0.4, scale: 0.85, yaw: 2.0 },
  { kind: "rock", x: 6.2, z: -15.2, scale: 1.35, yaw: 1.2 },
];

interface BuildingPlacement {
  kind: "home" | "store" | "barn" | "windmill" | "shipping" | "hall";
  x: number;
  z: number;
  yaw: number;
}

const BUILDINGS: readonly BuildingPlacement[] = [
  { kind: "home", x: -5.2, z: 1.8, yaw: 0.1 },
  { kind: "store", x: 4.6, z: -11.5, yaw: -0.08 },
  { kind: "barn", x: -8.5, z: -14.5, yaw: 0.2 },
  { kind: "windmill", x: 10.0, z: -17.0, yaw: -0.28 },
  { kind: "shipping", x: -1.2, z: 1.6, yaw: 0.1 },
  { kind: "hall", x: 0, z: -19.2, yaw: 0.02 },
];

interface PropPlacement {
  kind: "well" | "bench" | "lantern";
  x: number;
  z: number;
  yaw: number;
  scale?: number;
}

const PROPS: readonly PropPlacement[] = [
  { kind: "well", x: WELL.x, z: WELL.z, yaw: 0.2 },
  { kind: "bench", x: -2.9, z: -9.85, yaw: 0.22 },
  { kind: "lantern", x: -3.25, z: 4.82, yaw: 0.1 },
  { kind: "lantern", x: -0.55, z: -1.9, yaw: -0.2 },
  { kind: "lantern", x: 2.65, z: -7.45, yaw: 0.1 },
  { kind: "lantern", x: -3.75, z: -9.2, yaw: 0.35 },
];

interface CharacterPlacement {
  kind: "rowan" | "wren" | "pip" | "bram" | "tilly";
  x: number;
  z: number;
  yaw: number;
  speed: number;
}

const RESIDENTS: readonly CharacterPlacement[] = [
  { kind: "rowan", x: 1.2, z: 3.35, yaw: -0.14, speed: 0.84 },
  { kind: "wren", x: -1.65, z: -4.25, yaw: 0.32, speed: 0.78 },
  { kind: "pip", x: 3.75, z: -7.9, yaw: -0.18, speed: 0.82 },
  { kind: "bram", x: -2.6, z: -11.2, yaw: 0.35, speed: 0.7 },
  { kind: "tilly", x: 2.4, z: -6.4, yaw: -0.28, speed: 0.76 },
];

const ASSET_URLS = {
  grass: "/world-assets/hm/nature/grass-tall.glb",
  oak: "/world-assets/nature/oak-tree.glb",
  pine: "/world-assets/nature/pine-tree.glb",
  flowers: "/world-assets/nature/flowers.glb",
  flowerBush: "/world-assets/nature/flower-bush.glb",
  rock: "/world-assets/nature/rock.glb",
  home: "/world-assets/alderwick/buildings/farmhouse.glb",
  store: "/world-assets/alderwick/buildings/village-store.glb",
  barn: "/world-assets/alderwick/buildings/barn.glb",
  windmill: "/world-assets/alderwick/buildings/windmill.glb",
  shipping: "/world-assets/alderwick/buildings/shipping-bin.glb",
  hall: "/world-assets/alderwick/buildings/meeting-house.glb",
  well: "/world-assets/homestead/well.glb",
  bench: "/world-assets/homestead/bench.glb",
  lantern: "/world-assets/homestead/lantern.glb",
  rowan: "/world-assets/alderwick/characters/farmer.glb",
  wren: "/world-assets/alderwick/characters/wren.glb",
  pip: "/world-assets/alderwick/characters/pip.glb",
  bram: "/world-assets/alderwick/characters/bram.glb",
  tilly: "/world-assets/alderwick/characters/tilly.glb",
} as const;

type AssetKey = keyof typeof ASSET_URLS;

export interface TownSceneCounts {
  buildings: number;
  props: number;
  characters: number;
  trees: number;
  flowers: number;
  grass: number;
}

export interface TownSceneResult {
  counts: TownSceneCounts;
  warnings: string[];
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`${url} HTTP ${response.status}`);
  return response.arrayBuffer();
}

function placeAt(x: number, z: number, yOffset = 0.02): [number, number, number] | null {
  const y = townHeightAt(x, z);
  return Number.isFinite(y) ? [x, y + yOffset, z] : null;
}

/**
 * Load the town's GLBs and populate the already-built terrain. Missing
 * optional assets become warnings; the scene still opens.
 */
export async function loadTownScene(base: TownWorld): Promise<TownSceneResult> {
  const warnings: string[] = [];
  const counts: TownSceneCounts = {
    buildings: 0,
    props: 0,
    characters: 0,
    trees: 0,
    flowers: 0,
    grass: 0,
  };

  const keys = Object.keys(ASSET_URLS) as AssetKey[];
  const bytes = new Map<AssetKey, ArrayBuffer>();
  await Promise.all(
    keys.map(async (key) => {
      try {
        bytes.set(key, await fetchBytes(ASSET_URLS[key]));
      } catch (cause) {
        warnings.push(`${ASSET_URLS[key]}: ${cause instanceof Error ? cause.message : "load failed"}`);
      }
    }),
  );

  const prefabs = new Map<AssetKey, number>();
  for (const key of keys) {
    const data = bytes.get(key);
    if (!data) continue;
    try {
      prefabs.set(key, Scene.prefab(data));
    } catch (cause) {
      warnings.push(`${ASSET_URLS[key]}: ${cause instanceof Error ? cause.message : "prefab failed"}`);
    }
  }

  for (const tree of TREES) {
    const prefab = prefabs.get(tree.kind);
    const position = placeAt(tree.x, tree.z);
    if (prefab === undefined || !position) continue;
    base.world.spawn(
      Scene.Transform({
        position,
        rotation: Scene.turn(tree.yaw),
        scale: [tree.scale, tree.scale, tree.scale],
      }),
      Scene.Instance({ prefab }),
    );
    counts.trees += 1;
  }

  for (const flower of FLOWERS) {
    const prefab = prefabs.get(flower.kind);
    const position = placeAt(flower.x, flower.z);
    if (prefab === undefined || !position) continue;
    base.world.spawn(
      Scene.Transform({
        position,
        rotation: Scene.turn(flower.yaw),
        scale: [flower.scale, flower.scale, flower.scale],
      }),
      Scene.Instance({ prefab }),
    );
    counts.flowers += 1;
  }

  for (const rock of ROCKS) {
    const prefab = prefabs.get(rock.kind);
    const position = placeAt(rock.x, rock.z);
    if (prefab === undefined || !position) continue;
    base.world.spawn(
      Scene.Transform({
        position,
        rotation: Scene.turn(rock.yaw),
        scale: [rock.scale, rock.scale, rock.scale],
      }),
      Scene.Instance({ prefab }),
    );
  }

  for (const building of BUILDINGS) {
    const prefab = prefabs.get(building.kind);
    const position = placeAt(building.x, building.z, 0.025);
    if (prefab === undefined || !position) continue;
    base.world.spawn(
      Scene.Transform({
        position,
        rotation: Scene.turn(building.yaw),
      }),
      Scene.Instance({ prefab }),
    );
    counts.buildings += 1;
  }

  for (const prop of PROPS) {
    const prefab = prefabs.get(prop.kind);
    const position = placeAt(prop.x, prop.z, 0.025);
    if (prefab === undefined || !position) continue;
    const scale = prop.scale ?? 1;
    base.world.spawn(
      Scene.Transform({
        position,
        rotation: Scene.turn(prop.yaw),
        scale: [scale, scale, scale],
      }),
      Scene.Instance({ prefab }),
    );
    counts.props += 1;
  }

  // Foreground meadow only: the town green stays readable, while the lane
  // down from the house gets the same wind-in-the-grass life as Windworn Vale.
  const grassBytes = bytes.get("grass");
  if (grassBytes) {
    try {
      const parts = Scene.glb(grassBytes);
      const geometries = parts
        .map((part) => Scene.geometry.read(part.mesh))
        .filter((geometry): geometry is Geometry => geometry !== undefined);
      if (geometries.length === 0) throw new Error("no readable mesh geometry");
      const blade = Scene.geometry.merge(...geometries);
      const tufts = meadowTufts({
        halfExtent: 17.5,
        spacing: 1.35,
        gapChance: 0.08,
        edgeMargin: 0.4,
        margin: 0.45,
        boxes: [
          { minX: -8.2, maxX: -2.2, minZ: -0.8, maxZ: 4.4 },
          { minX: 2.6, maxX: 6.8, minZ: -12.0, maxZ: -8.4 },
        ],
        circles: [
          { x: 1.2, z: 3.35, radius: 0.7 },
          { x: -1.65, z: -4.25, radius: 0.6 },
          { x: 2.4, z: -6.4, radius: 0.6 },
          { x: 3.75, z: -7.9, radius: 0.6 },
          { x: -2.6, z: -11.2, radius: 0.6 },
          { x: 9.7, z: 2.7, radius: 1.1 },
          { x: -10.4, z: -2.1, radius: 1.0 },
        ],
        seed: 0x71a1b3,
      });
      const buckets: Geometry[][] = ["#82a052", "#769446", "#8dab5d", "#6b893f"].map(() => []);
      for (const tuft of tufts) {
        const onLeftMeadow = tuft.z > 4.2 && tuft.x < -4.6;
        const onRightMeadow = tuft.z > 4.2 && tuft.x > 3.0;
        if (!onLeftMeadow && !onRightMeadow) continue;
        const y = hillHeight(MAIN_HILL, tuft.x, tuft.z);
        if (!Number.isFinite(y)) continue;
        const placed = Scene.geometry.place(blade, {
          position: [tuft.x, y - 0.04, tuft.z],
          rotation: [0, tuft.yaw, 0],
          scale: tuft.scale * 1.18,
        });
        buckets[tuft.shade % buckets.length]!.push(placed);
        counts.grass += 1;
      }
      for (let index = 0; index < buckets.length; index += 1) {
        const placed = buckets[index]!;
        if (placed.length === 0) continue;
        base.world.spawn(
          Scene.Transform(),
          Scene.Model({
            mesh: Scene.mesh(Scene.geometry.merge(...placed)),
            material: base.grassMaterial,
            color: Scene.color(["#82a052", "#769446", "#8dab5d", "#6b893f"][index]!),
          }),
          Scene.NoShadowCast(),
        );
      }
    } catch (cause) {
      warnings.push(`grass: ${cause instanceof Error ? cause.message : "build failed"}`);
    }
  }

  for (const resident of RESIDENTS) {
    const data = bytes.get(resident.kind);
    const position = placeAt(resident.x, resident.z, 0.02);
    if (!data || !position) continue;
    try {
      const prefab = Scene.prefab(data);
      const idle = Animation.clip({ glb: data, animation: "Idle" });
      base.world.spawn(
        Scene.Transform({
          position,
          rotation: Scene.turn(resident.yaw),
        }),
        Scene.Instance({ prefab }),
        Animation.Player({ clip: idle, loop: true, playing: true, speed: resident.speed }),
      );
      counts.characters += 1;
    } catch (cause) {
      warnings.push(`${ASSET_URLS[resident.kind]}: ${cause instanceof Error ? cause.message : "character failed"}`);
    }
  }

  return { counts, warnings };
}

export const TOWN_ASSET_PATHS = ASSET_URLS;
