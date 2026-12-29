import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SCENE_ASSET_FILES } from "@creaton/game-play";
import {
  generateServerKeypair,
  serverKeypairFromHex,
  verifyManifest,
  type JsonValue,
} from "@creaton/game-framework";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  MAX_SCENE_PROPS,
  MAX_SCENE_PROP_SCALE,
  MIN_SCENE_PROP_SCALE,
  SUPPORTED_SCENE_ASSETS,
  resolveHostConfig,
  type ResolvedWorldDefinition,
  type ScenePropDefinition,
  type WorldDefinition,
  type WorldHostConfig,
} from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";

const HOST_KEYS = serverKeypairFromHex("55".repeat(32));
const RULES: JsonValue = {
  tickRateHz: 10,
  movement: { speedUnitsPerSecond: 6, boundsHalfExtent: 24 },
  interest: { enterRadius: 12, exitRadius: 16, cellSize: 8 },
  chat: { maxLength: 240, minIntervalMs: 400 },
  maxPlayers: 8,
};

const PILLAR_BOXES = [
  { id: "pillar-nw", minX: -12.25, maxX: -11.75, minZ: -12.25, maxZ: -11.75 },
  { id: "pillar-ne", minX: 11.75, maxX: 12.25, minZ: -12.25, maxZ: -11.75 },
  { id: "pillar-sw", minX: -12.25, maxX: -11.75, minZ: 11.75, maxZ: 12.25 },
  { id: "pillar-se", minX: 11.75, maxX: 12.25, minZ: 11.75, maxZ: 12.25 },
];
// Tree trunks and boulders for the original HM-inspired nature props.
const NATURE_CIRCLES = [
  { id: "hm-oak-west", x: -19, z: 8, radius: 0.7 },
  { id: "hm-oak-east", x: 19, z: 9, radius: 0.7 },
  { id: "hm-pine-west", x: -21, z: -6, radius: 0.55 },
  { id: "hm-pine-east", x: 21, z: -6, radius: 0.55 },
  { id: "hm-pine-south-west", x: -20, z: 19, radius: 0.55 },
  { id: "hm-oak-south-east", x: 20, z: 20, radius: 0.7 },
  { id: "hm-oak-north-west", x: -20, z: -20, radius: 0.7 },
  { id: "hm-pine-north", x: 8, z: -22, radius: 0.55 },
  { id: "hm-rock-west", x: -20, z: 2, radius: 0.95 },
  { id: "hm-rock-east", x: 20, z: 1.5, radius: 0.95 },
  { id: "hm-rock-north", x: -4, z: -22, radius: 0.85 },
  { id: "hm-rock-north-east", x: 18.5, z: -21, radius: 0.95 },
];
const HOMESTEAD_CIRCLES = [
  { id: "well", x: 9.5, z: 5, radius: 1.1 },
  { id: "lantern", x: 1, z: 8.2, radius: 0.17 },
];
const BENCH_BOX = { id: "bench", minX: 2.28, maxX: 4.12, minZ: 3.61, maxZ: 4.39 };
const FENCE_BOX = { id: "fence-east", minX: 2, maxX: 8, minZ: 8.48, maxZ: 8.72 };
const FARMHOUSE_BOX = { id: "farmhouse", minX: -2.9, maxX: 2.9, minZ: -16.4, maxZ: -11.4 };
const BARN_BOX = { id: "barn", minX: 11.8, maxX: 17.2, minZ: -17.55, maxZ: -12.75 };
const COOP_BOX = { id: "chicken-coop", minX: -15.9, maxX: -13.05, minZ: -15.45, maxZ: -13.05 };
const SHIPPING_BIN_BOX = { id: "shipping-bin", minX: 8.92, maxX: 10.68, minZ: -0.44, maxZ: 0.44 };
const WINDMILL_BOX = { id: "windmill", minX: -1.7, maxX: 1.7, minZ: -21.4, maxZ: -18.4 };
const VILLAGE_STORE_BOX = { id: "village-store", minX: 2.35, maxX: 8.05, minZ: -5.15, maxZ: 0.05 };
const GARDEN_BUILDING_BOXES = [FARMHOUSE_BOX, BARN_BOX, COOP_BOX, SHIPPING_BIN_BOX, WINDMILL_BOX];
const HOMESTEAD_PROPS: ScenePropDefinition[] = [
  { asset: "well", x: 9.5, z: 5, scale: 1 },
  { asset: "bench", x: 3.2, z: 4, scale: 1 },
  { asset: "lantern", x: 1, z: 8.2, scale: 1 },
  { asset: "fence", x: 3, z: 8.6, scale: 1 },
  { asset: "fence", x: 5, z: 8.6, scale: 1 },
  { asset: "fence", x: 7, z: 8.6, scale: 1 },
];
// Original HM-inspired farmstead buildings (Garden only).
const GARDEN_BUILDING_PROPS: ScenePropDefinition[] = [
  { asset: "hm-farmhouse", x: 0, z: -14, yaw: 0, scale: 1 },
  { asset: "hm-barn", x: 14.5, z: -15.2, yaw: 0, scale: 1 },
  { asset: "hm-chicken-coop", x: -14.5, z: -14.5, yaw: 0, scale: 1 },
  { asset: "hm-shipping-bin", x: 9.8, z: 0, yaw: 0, scale: 1 },
  { asset: "hm-windmill", x: 0, z: -20, yaw: 0, scale: 1 },
];
// Original HM-inspired nature props shared by both demo worlds.
const NATURE_PROPS: ScenePropDefinition[] = [
  { asset: "hm-oak", x: -19, z: 8, yaw: 0.4, scale: 1.5 },
  { asset: "hm-oak", x: 19, z: 9, yaw: 2.1, scale: 1.45 },
  { asset: "hm-pine", x: -21, z: -6, yaw: 1.2, scale: 1.35 },
  { asset: "hm-pine", x: 21, z: -6, yaw: 0.7, scale: 1.35 },
  { asset: "hm-pine", x: -20, z: 19, yaw: 3.4, scale: 1.25 },
  { asset: "hm-oak", x: 20, z: 20, yaw: 5.2, scale: 1.5 },
  { asset: "hm-oak", x: -20, z: -20, yaw: 1.1, scale: 1.45 },
  { asset: "hm-pine", x: 8, z: -22, yaw: 2.7, scale: 1.25 },
  { asset: "hm-rock", x: -20, z: 2, yaw: 0.5, scale: 2.2 },
  { asset: "hm-rock", x: 20, z: 1.5, yaw: 2.2, scale: 2.2 },
  { asset: "hm-rock", x: -4, z: -22, yaw: 4.1, scale: 2 },
  { asset: "hm-rock", x: 18.5, z: -21, yaw: 1.3, scale: 2.2 },
  { asset: "hm-bush", x: -13, z: 5.2, yaw: 0.4, scale: 1.4 },
  { asset: "hm-bush", x: -13.2, z: 9.4, yaw: 2.2, scale: 1.3 },
  { asset: "hm-bush", x: 13.2, z: -6.8, yaw: 1.4, scale: 1.45 },
  { asset: "hm-bush", x: 12.7, z: 9.2, yaw: 3.1, scale: 1.35 },
  { asset: "hm-bush", x: 6.5, z: -11.2, yaw: 0.8, scale: 1.3 },
  { asset: "hm-bush", x: -6.5, z: -11.2, yaw: 2.9, scale: 1.25 },
  { asset: "hm-flower-bush", x: -4.7, z: 10.8, yaw: 0.9, scale: 1.25 },
  { asset: "hm-flower-bush", x: 9.8, z: 11.2, yaw: 2.7, scale: 1.25 },
  { asset: "hm-flower-bush", x: 12.9, z: -2.2, yaw: 4, scale: 1.2 },
  { asset: "hm-flower-bush", x: -13, z: -3.2, yaw: 5.5, scale: 1.2 },
  { asset: "hm-flower-bush", x: -7, z: 13.2, yaw: 1.7, scale: 1.15 },
  { asset: "hm-flowers", x: -10.6, z: 9.4, yaw: 0.3, scale: 2.4 },
  { asset: "hm-flowers", x: 11, z: 9.8, yaw: 1.7, scale: 2.4 },
  { asset: "hm-flowers", x: -11.6, z: -1.2, yaw: 2.9, scale: 2.2 },
  { asset: "hm-flowers", x: 11.5, z: -3.4, yaw: 4.4, scale: 2.4 },
  { asset: "hm-flowers", x: -9.4, z: -11.6, yaw: 5.8, scale: 2.2 },
  { asset: "hm-flowers", x: 4.2, z: -10.8, yaw: 2.5, scale: 2.6 },
  { asset: "hm-flowers", x: -4.2, z: -10.8, yaw: 0.7, scale: 2.6 },
  { asset: "hm-grass", x: -13.4, z: 2.2, yaw: 0.2, scale: 1 },
  { asset: "hm-grass", x: -14, z: 7.8, yaw: 1.1, scale: 1.05 },
  { asset: "hm-grass", x: -12.9, z: 10.6, yaw: 2, scale: 1 },
  { asset: "hm-grass", x: 13.4, z: 4.4, yaw: 2.6, scale: 1 },
  { asset: "hm-grass", x: 14.6, z: 8.6, yaw: 3.3, scale: 1.05 },
  { asset: "hm-grass", x: 13.4, z: 10.6, yaw: 4, scale: 1 },
  { asset: "hm-grass", x: -15.8, z: -5.2, yaw: 4.8, scale: 1 },
  { asset: "hm-grass", x: -15.4, z: -8.6, yaw: 5.4, scale: 1.05 },
  { asset: "hm-grass", x: 14.2, z: -7.8, yaw: 0.9, scale: 1 },
  { asset: "hm-grass", x: 11.6, z: 10.6, yaw: 1.6, scale: 0.95 },
  { asset: "hm-grass", x: -6.6, z: -10.6, yaw: 2.4, scale: 0.95 },
  { asset: "hm-grass", x: 7.6, z: -10.6, yaw: 3.7, scale: 1 },
  { asset: "hm-mushroom", x: -15.6, z: 6.8, yaw: 0.5, scale: 1.6 },
  { asset: "hm-mushroom", x: 13.2, z: 8.1, yaw: 1.9, scale: 1.5 },
  { asset: "hm-mushroom", x: -17.8, z: -8.2, yaw: 3, scale: 1.7 },
  { asset: "hm-mushroom", x: 16.4, z: -9.8, yaw: 4.2, scale: 1.6 },
  { asset: "hm-mushroom", x: 4.2, z: 10.6, yaw: 5.1, scale: 1.4 },
];
const PLAZA_SCENE_PROPS: ScenePropDefinition[] = [
  { asset: "hm-village-store", x: 5.2, z: -2.8, yaw: 0, scale: 1 },
  ...NATURE_PROPS,
  ...HOMESTEAD_PROPS,
];
const GARDEN_SCENE_PROPS: ScenePropDefinition[] = [
  ...NATURE_PROPS,
  ...HOMESTEAD_PROPS,
  ...GARDEN_BUILDING_PROPS,
];

function withSceneDefaults(props: ScenePropDefinition[]) {
  return props.map(({ asset, x, z, yaw = 0, scale = 1 }) => ({ asset, x, z, yaw, scale }));
}

const PLAZA_RESOLVED_SCENE_PROPS = withSceneDefaults(PLAZA_SCENE_PROPS);
const GARDEN_RESOLVED_SCENE_PROPS = withSceneDefaults(GARDEN_SCENE_PROPS);

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

function resolveWorlds(worlds: WorldDefinition[]): ResolvedWorldDefinition[] {
  return resolveHostConfig({
    serverId: "scene-config-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-scene-config-unused",
    keypair: HOST_KEYS,
    ruleset: { rules: RULES },
    worlds,
  }).worlds;
}

function worldWithScene(scene: unknown): WorldDefinition {
  return { worldId: "plaza", name: "Plaza", kind: "plaza", scene: scene as WorldDefinition["scene"] };
}

function resolveSceneProps(scene: unknown): ResolvedWorldDefinition["scene"]["props"] {
  return resolveWorlds([worldWithScene(scene)])[0]!.scene.props;
}

// The host's error message lists every supported asset; build the matcher from
// the shared catalogue so adding a pack cannot leave a stale regex behind.
const ASSET_ERROR = new RegExp(
  `^world-host: scene\\.props\\[0\\] for plaza\\.asset must be one of ${SUPPORTED_SCENE_ASSETS.join(", ")}`,
);

async function readExampleWorlds(): Promise<WorldDefinition[]> {
  const raw = JSON.parse(
    await readFile(new URL("../examples/local.json", import.meta.url), "utf8"),
  ) as Partial<WorldHostConfig>;
  assert.ok(Array.isArray(raw.worlds));
  return raw.worlds;
}

test("scene config exposes the supported assets/limits and defaults omitted scenes to empty props", () => {
  assert.deepEqual(SUPPORTED_SCENE_ASSETS, [
    "tree",
    "cafe-set",
    "well",
    "bench",
    "lantern",
    "fence",
    "oak-tree",
    "pine-tree",
    "bush",
    "flower-bush",
    "flowers",
    "grass",
    "rock",
    "mushroom",
    "hm-oak",
    "hm-pine",
    "hm-bush",
    "hm-flower-bush",
    "hm-flowers",
    "hm-grass",
    "hm-rock",
    "hm-mushroom",
    "hm-reeds",
    "hm-lilypad",
    "hm-farmhouse",
    "hm-barn",
    "hm-chicken-coop",
    "hm-shipping-bin",
    "hm-windmill",
    "hm-village-store",
  ]);
  assert.equal(MAX_SCENE_PROPS, 64);
  assert.equal(MIN_SCENE_PROP_SCALE, 0.25);
  assert.equal(MAX_SCENE_PROP_SCALE, 4);

  const resolved = resolveWorlds([
    { worldId: "omitted", name: "Omitted", kind: "plaza" },
    { worldId: "empty-scene", name: "Empty Scene", kind: "plaza", scene: {} },
    { worldId: "empty-props", name: "Empty Props", kind: "plaza", scene: { props: [] } },
  ]);
  assert.deepEqual(
    resolved.map((world) => world.scene),
    [{ props: [] }, { props: [] }, { props: [] }],
  );
});

test("every supported scene asset maps to a shipped GLB through the shared catalogue", () => {
  assert.deepEqual(Object.keys(SCENE_ASSET_FILES), SUPPORTED_SCENE_ASSETS);
  const seen = new Set<string>();
  for (const [asset, file] of Object.entries(SCENE_ASSET_FILES)) {
    assert.match(file, /^[a-z0-9][a-z0-9/_-]*\.glb$/, asset);
    assert.equal(file.startsWith("/") || file.includes(".."), false, `${asset} file must stay inside /world-assets`);
    assert.equal(seen.has(file), false, `${asset}: ${file} is mapped twice`);
    seen.add(file);
    const bytes = readFileSync(new URL(`../../../gameweb/public/world-assets/${file}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString("latin1"), "glTF", `${asset}: ${file} is not a GLB`);
    assert.equal(bytes.readUInt32LE(4), 2, `${asset}: ${file} is not glTF 2`);
    assert.equal(bytes.readUInt32LE(8), bytes.byteLength, `${asset}: ${file} has a truncated header length`);
  }
  const served = new Set<string>(Object.values(SCENE_ASSET_FILES));
  for (const asset of ["oak-tree", "pine-tree", "bush", "flower-bush", "flowers", "grass", "rock", "mushroom"]) {
    assert.ok(served.has(`nature/${asset}.glb`), `${asset} should use the nature pack`);
  }
  for (const asset of ["oak", "pine", "bush", "flower-bush", "flowers", "grass-tall", "rock", "mushroom", "reeds", "lilypad"]) {
    assert.ok(served.has(`hm/nature/${asset}.glb`), `hm nature ${asset} should be reachable`);
  }
});

test("scene props keep config order, resolve yaw/scale defaults, and drop unknown fields", () => {
  const resolved = resolveWorlds([
    {
      worldId: "plaza",
      name: "Plaza",
      kind: "plaza",
      scene: {
        ignoredSceneField: "drop",
        props: [
          { asset: "tree", x: 1, z: 2, extra: "drop", nested: { evil: true } },
          { asset: "cafe-set", x: -3, z: 4, yaw: 2 * Math.PI + 0.5, scale: 0.5, rotation: "drop" },
          { asset: "tree", x: 24, z: -24, yaw: -7.25, scale: 4 },
          { asset: "cafe-set", x: 0, z: 0, scale: 0.25 },
        ],
      } as unknown as WorldDefinition["scene"],
    },
  ])[0]!;

  assert.deepEqual(resolved.scene.props, [
    { asset: "tree", x: 1, z: 2, yaw: 0, scale: 1 },
    { asset: "cafe-set", x: -3, z: 4, yaw: 2 * Math.PI + 0.5, scale: 0.5 },
    { asset: "tree", x: 24, z: -24, yaw: -7.25, scale: 4 },
    { asset: "cafe-set", x: 0, z: 0, yaw: 0, scale: 0.25 },
  ]);
  assert.deepEqual(Object.keys(resolved.scene), ["props"]);
  for (const prop of resolved.scene.props) {
    // Empty resolved prop key set is stable: no caller-supplied extras leak through.
    assert.deepEqual(Object.keys(prop), ["asset", "x", "z", "yaw", "scale"]);
  }
  // Radians are not normalized.
  assert.equal(resolved.scene.props[1]!.yaw, 2 * Math.PI + 0.5);
  assert.equal(resolved.scene.props[2]!.yaw, -7.25);
  assert.equal("ignoredSceneField" in resolved.scene, false);

  const full = Array.from({ length: MAX_SCENE_PROPS }, (_, index) => ({
    asset: "tree" as const,
    x: -20 + (index % 40),
    z: 0,
  }));
  assert.equal(resolveSceneProps({ props: full }).length, MAX_SCENE_PROPS);
});

test("scene config rejects malformed scenes, props, assets, positions, yaw and scale", () => {
  const tooManyProps = Array.from({ length: MAX_SCENE_PROPS + 1 }, (_, index) => ({
    asset: "tree",
    x: index % 20,
    z: 0,
  }));
  const cases: Array<{ name: string; scene: unknown; message: RegExp }> = [
    { name: "string scene", scene: "north", message: /^world-host: scene for plaza must be an object/ },
    { name: "array scene", scene: [], message: /^world-host: scene for plaza must be an object/ },
    { name: "null scene", scene: null, message: /^world-host: scene for plaza must be an object/ },
    { name: "props not an array", scene: { props: {} }, message: /^world-host: scene\.props for plaza must be an array/ },
    { name: "string props", scene: { props: "tree" }, message: /^world-host: scene\.props for plaza must be an array/ },
    { name: "null props", scene: { props: null }, message: /^world-host: scene\.props for plaza must be an array/ },
    {
      name: "more than 64 props",
      scene: { props: tooManyProps },
      message: /^world-host: scene\.props for plaza supports at most 64 entries/,
    },
    { name: "null prop", scene: { props: [null] }, message: /^world-host: scene\.props\[0\] for plaza must be an object/ },
    { name: "string prop", scene: { props: ["tree"] }, message: /^world-host: scene\.props\[0\] for plaza must be an object/ },
    { name: "array prop", scene: { props: [[]] }, message: /^world-host: scene\.props\[0\] for plaza must be an object/ },
    {
      name: "missing asset",
      scene: { props: [{ x: 0, z: 0 }] },
      message: ASSET_ERROR,
    },
    {
      name: "unknown asset",
      scene: { props: [{ asset: "statue", x: 0, z: 0 }] },
      message: ASSET_ERROR,
    },
    {
      name: "case-mismatched asset",
      scene: { props: [{ asset: "Tree", x: 0, z: 0 }] },
      message: ASSET_ERROR,
    },
    {
      name: "non-string asset",
      scene: { props: [{ asset: 7, x: 0, z: 0 }] },
      message: ASSET_ERROR,
    },
    {
      name: "missing x",
      scene: { props: [{ asset: "tree", z: 0 }] },
      message: /^world-host: scene\.props\[0\] for plaza\.x must be a finite number/,
    },
    {
      name: "NaN x",
      scene: { props: [{ asset: "tree", x: Number.NaN, z: 0 }] },
      message: /^world-host: scene\.props\[0\] for plaza\.x must be a finite number/,
    },
    {
      name: "infinite z",
      scene: { props: [{ asset: "tree", x: 0, z: Number.POSITIVE_INFINITY }] },
      message: /^world-host: scene\.props\[0\] for plaza\.z must be a finite number/,
    },
    {
      name: "string z",
      scene: { props: [{ asset: "tree", x: 0, z: "0" }] },
      message: /^world-host: scene\.props\[0\] for plaza\.z must be a finite number/,
    },
    {
      name: "x above bounds",
      scene: { props: [{ asset: "tree", x: 24.01, z: 0 }] },
      message: /^world-host: scene\.props\[0\] for plaza\.x must be within ±24 of the origin/,
    },
    {
      name: "x below negative bounds",
      scene: { props: [{ asset: "tree", x: -25, z: 0 }] },
      message: /^world-host: scene\.props\[0\] for plaza\.x must be within ±24 of the origin/,
    },
    {
      name: "z above bounds",
      scene: { props: [{ asset: "tree", x: 0, z: 24.01 }] },
      message: /^world-host: scene\.props\[0\] for plaza\.z must be within ±24 of the origin/,
    },
    {
      name: "z below negative bounds",
      scene: { props: [{ asset: "tree", x: 0, z: -25 }] },
      message: /^world-host: scene\.props\[0\] for plaza\.z must be within ±24 of the origin/,
    },
    {
      name: "NaN yaw",
      scene: { props: [{ asset: "tree", x: 0, z: 0, yaw: Number.NaN }] },
      message: /^world-host: scene\.props\[0\] for plaza\.yaw must be a finite number when present/,
    },
    {
      name: "infinite yaw",
      scene: { props: [{ asset: "tree", x: 0, z: 0, yaw: Number.POSITIVE_INFINITY }] },
      message: /^world-host: scene\.props\[0\] for plaza\.yaw must be a finite number when present/,
    },
    {
      name: "string yaw",
      scene: { props: [{ asset: "tree", x: 0, z: 0, yaw: "0" }] },
      message: /^world-host: scene\.props\[0\] for plaza\.yaw must be a finite number when present/,
    },
    {
      name: "NaN scale",
      scene: { props: [{ asset: "tree", x: 0, z: 0, scale: Number.NaN }] },
      message: /^world-host: scene\.props\[0\] for plaza\.scale must be a finite number between 0\.25 and 4/,
    },
    {
      name: "infinite scale",
      scene: { props: [{ asset: "tree", x: 0, z: 0, scale: Number.POSITIVE_INFINITY }] },
      message: /^world-host: scene\.props\[0\] for plaza\.scale must be a finite number between 0\.25 and 4/,
    },
    {
      name: "string scale",
      scene: { props: [{ asset: "tree", x: 0, z: 0, scale: "1" }] },
      message: /^world-host: scene\.props\[0\] for plaza\.scale must be a finite number between 0\.25 and 4/,
    },
    {
      name: "scale below minimum",
      scene: { props: [{ asset: "tree", x: 0, z: 0, scale: 0.24 }] },
      message: /^world-host: scene\.props\[0\] for plaza\.scale must be a finite number between 0\.25 and 4/,
    },
    {
      name: "scale above maximum",
      scene: { props: [{ asset: "tree", x: 0, z: 0, scale: 4.01 }] },
      message: /^world-host: scene\.props\[0\] for plaza\.scale must be a finite number between 0\.25 and 4/,
    },
    {
      name: "zero scale",
      scene: { props: [{ asset: "tree", x: 0, z: 0, scale: 0 }] },
      message: /^world-host: scene\.props\[0\] for plaza\.scale must be a finite number between 0\.25 and 4/,
    },
    {
      name: "negative scale",
      scene: { props: [{ asset: "tree", x: 0, z: 0, scale: -1 }] },
      message: /^world-host: scene\.props\[0\] for plaza\.scale must be a finite number between 0\.25 and 4/,
    },
  ];
  for (const { name, scene, message } of cases) {
    assert.throws(
      () => resolveSceneProps(scene),
      (error: unknown) => {
        assert.ok(error instanceof Error, name);
        assert.match(error.message, message, name);
        return true;
      },
      name,
    );
  }
});

test("scene props do not derive or mutate collision", () => {
  const collision = {
    boxes: [{ id: "crate", minX: -1, maxX: 1, minZ: -1, maxZ: 1 }],
    circles: [{ id: "existing-tree", x: 5, z: 5, radius: 0.5 }],
  };
  const withCollision = resolveWorlds([
    {
      worldId: "plaza",
      name: "Plaza",
      kind: "plaza",
      collision,
      scene: { props: [{ asset: "tree", x: 10, z: 10 }, { asset: "cafe-set", x: -10, z: -10 }] },
    },
  ])[0]!;
  // The scene adds no boxes/circles and leaves the configured layout byte-for-byte equivalent.
  assert.deepEqual(withCollision.collision, collision);
  assert.deepEqual(Object.keys(withCollision.collision), ["boxes", "circles"]);
  assert.deepEqual(collision, {
    boxes: [{ id: "crate", minX: -1, maxX: 1, minZ: -1, maxZ: 1 }],
    circles: [{ id: "existing-tree", x: 5, z: 5, radius: 0.5 }],
  });

  const sceneOnly = resolveWorlds([worldWithScene({ props: [{ asset: "tree", x: 0, z: 0 }] })])[0]!;
  assert.deepEqual(sceneOnly.collision, { boxes: [], circles: [] });
});

test("GET /worlds exposes scene while manifests and the world save stay scene-free", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-scene-host-"));
  const port = await freePort();
  const keypair = generateServerKeypair();
  const collision = {
    boxes: [{ id: "crate", minX: 2, maxX: 4, minZ: -1, maxZ: 1 }],
    circles: [{ id: "existing-tree", x: 8, z: 8, radius: 1.5 }],
  };
  const host = await createWorldHost({
    serverId: "scene-host",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair,
    ruleset: { gameId: "scene-host-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [
      {
        worldId: "plaza",
        name: "Plaza",
        kind: "plaza",
        playerCapacity: 8,
        collision,
        scene: { props: [{ asset: "cafe-set", x: 1, z: 2, yaw: 0.75, scale: 1.5 }] },
      },
      { worldId: "garden", name: "Garden", kind: "garden", playerCapacity: 8, garden: { growSeconds: 20 } },
    ],
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { worlds: any[] };
    assert.deepEqual(
      body.worlds.map((world) => world.worldId),
      ["plaza", "garden"],
    );
    assert.deepEqual(body.worlds[0]!.scene, {
      props: [{ asset: "cafe-set", x: 1, z: 2, yaw: 0.75, scale: 1.5 }],
    });
    assert.deepEqual(body.worlds[1]!.scene, { props: [] });
    // Scene is host-local convenience data, not gameplay: collision is untouched.
    assert.deepEqual(body.worlds[0]!.collision, collision);
    assert.deepEqual(body.worlds[1]!.collision, { boxes: [], circles: [] });

    for (const world of body.worlds) {
      const manifest = world.manifest;
      assert.equal(
        verifyManifest(manifest, { now: Math.floor(Date.now() / 1000), expectedServerPubkey: keypair.pubkey }).ok,
        true,
      );
      assert.equal("scene" in manifest, false, `${world.worldId} manifest must not carry scene`);
      assert.equal("scene" in manifest.gameplay, false, `${world.worldId} gameplay must not carry scene`);
      assert.equal(JSON.stringify(manifest).includes("cafe-set"), false);
    }

    const runtime = host.runtimes.get("plaza")!;
    assert.equal("scene" in runtime.state, false, "WorldSave must not carry scene");
    assert.equal(JSON.stringify(runtime.state).includes("cafe-set"), false);
    runtime.markDirty();
    await runtime.flush();
    const savedRaw = await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8");
    const saved = JSON.parse(savedRaw) as Record<string, unknown>;
    assert.equal("scene" in saved, false, "persisted world save must not carry scene");
    assert.equal(savedRaw.includes("cafe-set"), false);
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("CLI default demo worlds carry the specified props and matching collision", async () => {
  const worlds = resolveWorlds(DEFAULT_WORLDS);
  assert.deepEqual(worlds.map((world) => world.worldId), ["plaza", "garden"]);
  assert.deepEqual(worlds[0]!.scene.props, PLAZA_RESOLVED_SCENE_PROPS);
  assert.deepEqual(worlds[1]!.scene.props, GARDEN_RESOLVED_SCENE_PROPS);
  assert.deepEqual(worlds[0]!.collision, {
    boxes: [...PILLAR_BOXES, VILLAGE_STORE_BOX, BENCH_BOX, FENCE_BOX],
    circles: [...NATURE_CIRCLES, ...HOMESTEAD_CIRCLES],
  });
  assert.deepEqual(worlds[1]!.collision, {
    boxes: [...PILLAR_BOXES, BENCH_BOX, FENCE_BOX, ...GARDEN_BUILDING_BOXES],
    circles: [...NATURE_CIRCLES, ...HOMESTEAD_CIRCLES],
  });
});

test("examples/local.json demo worlds carry the specified props and matching collision", async () => {
  const worlds = resolveWorlds(await readExampleWorlds());
  assert.deepEqual(worlds.map((world) => world.worldId), ["plaza", "garden"]);
  assert.deepEqual(worlds[0]!.scene.props, PLAZA_RESOLVED_SCENE_PROPS);
  assert.deepEqual(worlds[1]!.scene.props, GARDEN_RESOLVED_SCENE_PROPS);
  assert.deepEqual(worlds[0]!.collision, {
    boxes: [...PILLAR_BOXES, VILLAGE_STORE_BOX, BENCH_BOX, FENCE_BOX],
    circles: [...NATURE_CIRCLES, ...HOMESTEAD_CIRCLES],
  });
  assert.deepEqual(worlds[1]!.collision, {
    boxes: [...PILLAR_BOXES, BENCH_BOX, FENCE_BOX, ...GARDEN_BUILDING_BOXES],
    circles: [...NATURE_CIRCLES, ...HOMESTEAD_CIRCLES],
  });
});

async function openDemoHost(worlds: WorldDefinition[], label: string): Promise<{ base: string; scene: unknown[] }> {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-scene-demo-${label}-`));
  const port = await freePort();
  const keypair = generateServerKeypair();
  const host = await createWorldHost({
    serverId: `scene-demo-${label}`,
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair,
    ruleset: { gameId: "scene-demo-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds,
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200, label);
    const body = (await response.json()) as { worlds: Array<{ worldId: string; scene: unknown }> };
    return { base: `http://127.0.0.1:${port}`, scene: body.worlds.map((world) => world.scene) };
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
}

async function assertGuideBaseRoutesReachable(worlds: WorldDefinition[], label: string): Promise<void> {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-scene-base-${label}-`));
  const keypair = generateServerKeypair();
  // Demo Guides use a schedule, so runtime creation normally validates only the
  // scheduled routes. Strip the schedule on a throwaway host to prove the base
  // route is also reachable with the tree circles in place.
  const baseWorlds = worlds.map((world) => ({
    ...world,
    scene: undefined,
    npcs: world.npcs?.map((npc) => ({ ...npc, schedule: undefined })),
  }));
  const host = await createWorldHost({
    serverId: `scene-base-${label}`,
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair,
    ruleset: { gameId: "scene-base-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: baseWorlds,
  });
  try {
    assert.equal(host.runtimes.size, 2, `${label}: both demo worlds should open with base routes`);
    for (const runtime of host.runtimes.values()) {
      assert.equal(runtime.world.npcs[0]!.schedule.length, 0);
    }
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
}

test("CLI default demo worlds open, keep Guide base/scheduled routes reachable, and expose scene", async () => {
  const worlds = DEFAULT_WORLDS;
  const resolved = resolveWorlds(worlds);
  const opened = await openDemoHost(worlds, "cli");
  assert.deepEqual(
    opened.scene,
    resolved.map((world) => world.scene),
    "CLI host /worlds should advertise the resolved scene per world",
  );
  assert.deepEqual(opened.scene, [
    { props: PLAZA_RESOLVED_SCENE_PROPS },
    { props: GARDEN_RESOLVED_SCENE_PROPS },
  ]);
  // Both world runtimes opened (scheduled Guide routes validated by creation) above.
  await assertGuideBaseRoutesReachable(worlds, "cli");
});

test("examples/local.json demo worlds open, keep Guide base/scheduled routes reachable, and expose scene", async () => {
  const worlds = await readExampleWorlds();
  const resolved = resolveWorlds(worlds);
  const opened = await openDemoHost(worlds, "example");
  assert.deepEqual(
    opened.scene,
    resolved.map((world) => world.scene),
    "example host /worlds should advertise the resolved scene per world",
  );
  assert.deepEqual(opened.scene, [
    { props: PLAZA_RESOLVED_SCENE_PROPS },
    { props: GARDEN_RESOLVED_SCENE_PROPS },
  ]);
  await assertGuideBaseRoutesReachable(worlds, "example");
});
