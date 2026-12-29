import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createPlayerSessionProofEvent,
  generateServerKeypair,
  serverKeypairFromHex,
  type CommandEnvelope,
  type JsonValue,
  type ServerKeypair,
} from "@creaton/game-framework";
import { PLAYER_RADIUS } from "@creaton/game-play";
import type { CommandResult, FeatureContext } from "@creaton/game-world-sdk";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  DEFAULT_GARDEN_ENERGY_HARVEST_COST,
  DEFAULT_GARDEN_ENERGY_PLANT_COST,
  DEFAULT_GARDEN_ENERGY_REGEN_PER_SECOND,
  DEFAULT_GARDEN_ENERGY_WATER_COST,
  MAX_GARDEN_ENERGY,
  resolveHostConfig,
  type GardenEnergyOptions,
  type GardenWorldOptions,
  type ResolvedGardenEnergyOptions,
  type ResolvedWorldDefinition,
  type WorldDefinition,
  type WorldHostConfig,
} from "@creaton/game-mmorpg";
import {
  createGardenModule,
  NOT_ENOUGH_ENERGY_CODE,
  NOT_ENOUGH_ENERGY_ERROR,
  normalizeGardenEnergy,
  roundGardenEnergy,
  type GardenOptions,
} from "@creaton/game-mmorpg";
import { manifestForWorld, WorldRuntime, type SessionTransport } from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";
import {
  applySoftState,
  emptyWorldSave,
  ensureStoredPlayer,
  softStateOf,
  validateWorldSave,
  type WorldSave,
} from "@creaton/game-mmorpg";

const OWNER = "a".repeat(64);
const OTHER = "b".repeat(64);
const CO_OWNER = "c".repeat(64);
const TRUSTED = "d".repeat(64);
const OFFLINE = "9".repeat(64);

const PLAYER_A_KEYS = serverKeypairFromHex("11".repeat(32));
const PLAYER_B_KEYS = serverKeypairFromHex("22".repeat(32));
const PLAYER_A = PLAYER_A_KEYS.pubkey;
const PLAYER_B = PLAYER_B_KEYS.pubkey;
const HOST_KEYS = serverKeypairFromHex("66".repeat(32));

const RULES: JsonValue = {
  tickRateHz: 10,
  movement: { speedUnitsPerSecond: 6, boundsHalfExtent: 24 },
  interest: { enterRadius: 12, exitRadius: 16, cellSize: 8 },
  chat: { maxLength: 240, minIntervalMs: 400 },
  maxPlayers: 8,
};

const DEMO_ENERGY: ResolvedGardenEnergyOptions = {
  max: 100,
  starting: 100,
  plantCost: 2,
  waterCost: 2,
  harvestCost: 1,
  regenPerSecond: 0,
};

function energyConfig(overrides: Partial<ResolvedGardenEnergyOptions> = {}): ResolvedGardenEnergyOptions {
  return {
    max: 10,
    starting: 10,
    plantCost: 4,
    waterCost: 2,
    harvestCost: 3,
    regenPerSecond: 1,
    ...overrides,
  };
}

function gardenWorld(energy?: GardenEnergyOptions, gardenOverrides: Partial<GardenWorldOptions> = {}): WorldDefinition {
  return {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    garden: {
      growSeconds: 0,
      plots: [
        { plotId: "plot-1", x: 0, z: 0, width: 5, depth: 5 },
        { plotId: "plot-2", x: 10, z: 0, width: 5, depth: 5 },
      ],
      ...(energy === undefined ? {} : { energy }),
      ...gardenOverrides,
    },
  };
}

const PLAZA: WorldDefinition = { worldId: "plaza", name: "Plaza", kind: "plaza", playerCapacity: 8 };

function resolveWorlds(worlds: WorldDefinition[]): ResolvedWorldDefinition[] {
  return resolveHostConfig({
    serverId: "energy-config-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-energy-config-unused",
    keypair: HOST_KEYS,
    ruleset: { rules: RULES },
    worlds,
  }).worlds;
}

function resolveGarden(garden?: GardenWorldOptions): NonNullable<ResolvedWorldDefinition["garden"]> | undefined {
  const world: WorldDefinition = {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    ...(garden === undefined ? {} : { garden }),
  };
  return resolveWorlds([world])[0]!.garden;
}

function resolveEnergy(energy: unknown): ResolvedGardenEnergyOptions | undefined {
  return resolveGarden({ energy: energy as GardenEnergyOptions })?.energy;
}

async function readExampleWorlds(): Promise<WorldDefinition[]> {
  const raw = JSON.parse(await readFile(new URL("../examples/local.json", import.meta.url), "utf8")) as Partial<WorldHostConfig>;
  assert.ok(Array.isArray(raw.worlds));
  return raw.worlds;
}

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

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

test("garden energy config resolves defaults, drops unknown fields and stays disabled when omitted", () => {
  assert.equal(MAX_GARDEN_ENERGY, 10000);
  assert.equal(DEFAULT_GARDEN_ENERGY_PLANT_COST, 4);
  assert.equal(DEFAULT_GARDEN_ENERGY_WATER_COST, 2);
  assert.equal(DEFAULT_GARDEN_ENERGY_HARVEST_COST, 3);
  assert.equal(DEFAULT_GARDEN_ENERGY_REGEN_PER_SECOND, 1);

  // Omitted energy leaves the key absent and keeps every pre-existing garden field required.
  const omitted = resolveGarden();
  assert.ok(omitted);
  assert.equal(Object.hasOwn(omitted, "energy"), false);
  assert.deepEqual(Object.keys(omitted).sort(), [
    "crops",
    "growSeconds",
    "inactivitySeconds",
    "interactionRange",
    "maxClaimsPerPlayer",
    "plots",
  ]);

  // An explicit undefined is also disabled.
  const explicitUndefined = resolveGarden({ energy: undefined });
  assert.ok(explicitUndefined);
  assert.equal(Object.hasOwn(explicitUndefined, "energy"), false);

  // Defaults fill in from max.
  assert.deepEqual(resolveEnergy({ max: 10 }), {
    max: 10,
    starting: 10,
    plantCost: 4,
    waterCost: 2,
    harvestCost: 3,
    regenPerSecond: 1,
  });

  // Explicit values are kept and unknown fields are dropped, so only the six resolved keys exist.
  const explicit = resolveEnergy({
    max: 50,
    starting: 7,
    plantCost: 0,
    waterCost: 1,
    harvestCost: 2,
    regenPerSecond: 0.5,
    unknownField: "dropped",
  });
  assert.deepEqual(explicit, { max: 50, starting: 7, plantCost: 0, waterCost: 1, harvestCost: 2, regenPerSecond: 0.5 });
  assert.deepEqual(Object.keys(explicit!).sort(), ["harvestCost", "max", "plantCost", "regenPerSecond", "starting", "waterCost"]);
  assert.equal(JSON.stringify(explicit).includes("unknownField"), false);

  // Boundary values accepted by the limits.
  assert.deepEqual(resolveEnergy({ max: MAX_GARDEN_ENERGY, starting: 0, plantCost: 0, waterCost: 0, harvestCost: 0, regenPerSecond: 0 }), {
    max: 10000,
    starting: 0,
    plantCost: 0,
    waterCost: 0,
    harvestCost: 0,
    regenPerSecond: 0,
  });
  assert.deepEqual(resolveEnergy({ max: MAX_GARDEN_ENERGY, starting: MAX_GARDEN_ENERGY, regenPerSecond: MAX_GARDEN_ENERGY }), {
    max: 10000,
    starting: 10000,
    plantCost: 4,
    waterCost: 2,
    harvestCost: 3,
    regenPerSecond: 10000,
  });

  // A plaza ignores garden options entirely, so energy can never attach to it.
  const plaza = resolveWorlds([{ ...PLAZA, garden: { energy: { max: 10 } } }])[0]!;
  assert.equal(plaza.garden, undefined);
});

test("garden energy config rejects malformed energy, max, starting, costs and regen", () => {
  for (const [name, energy] of [
    ["null energy", null],
    ["array energy", []],
    ["string energy", "enabled"],
    ["number energy", 5],
    ["boolean energy", true],
  ] as const) {
    assert.throws(() => resolveEnergy(energy), /world-host: garden energy for garden must be an object/, name);
  }

  const maxCases: Array<[string, unknown]> = [
    ["empty object", {}],
    ["missing max", { starting: 1 }],
    ["max zero", { max: 0 }],
    ["max negative", { max: -1 }],
    ["max NaN", { max: Number.NaN }],
    ["max Infinity", { max: Number.POSITIVE_INFINITY }],
    ["max string", { max: "10" }],
    ["max above limit", { max: MAX_GARDEN_ENERGY + 1 }],
  ];
  for (const [name, energy] of maxCases) {
    assert.throws(
      () => resolveEnergy(energy),
      /world-host: garden energy for garden\.max must be a finite number greater than 0 and at most 10000/,
      name,
    );
  }

  const fieldCases: Array<[string, string, Record<string, unknown>]> = [
    ["starting negative", "starting", { max: 10, starting: -1 }],
    ["starting above max", "starting", { max: 10, starting: 11 }],
    ["starting NaN", "starting", { max: 10, starting: Number.NaN }],
    ["starting Infinity", "starting", { max: 10, starting: Number.POSITIVE_INFINITY }],
    ["starting string", "starting", { max: 10, starting: "5" }],
    ["plantCost negative", "plantCost", { max: 10, plantCost: -0.1 }],
    ["plantCost above max", "plantCost", { max: 10, plantCost: 10.5 }],
    ["plantCost NaN", "plantCost", { max: 10, plantCost: Number.NaN }],
    ["plantCost string", "plantCost", { max: 10, plantCost: "4" }],
    ["waterCost negative", "waterCost", { max: 10, waterCost: -1 }],
    ["waterCost above max", "waterCost", { max: 10, waterCost: 11 }],
    ["waterCost Infinite", "waterCost", { max: 10, waterCost: Number.POSITIVE_INFINITY }],
    ["harvestCost negative", "harvestCost", { max: 10, harvestCost: -1 }],
    ["harvestCost above max", "harvestCost", { max: 10, harvestCost: 11 }],
    ["harvestCost null", "harvestCost", { max: 10, harvestCost: null }],
    ["regenPerSecond negative", "regenPerSecond", { max: 10, regenPerSecond: -1 }],
    ["regenPerSecond above max", "regenPerSecond", { max: 10, regenPerSecond: 11 }],
    ["regenPerSecond NaN", "regenPerSecond", { max: 10, regenPerSecond: Number.NaN }],
    ["regenPerSecond string", "regenPerSecond", { max: 10, regenPerSecond: "1" }],
  ];
  for (const [name, field, energy] of fieldCases) {
    assert.throws(
      () => resolveEnergy(energy),
      new RegExp(`world-host: garden energy for garden\\.${field} must be a finite number between 0 and max`),
      name,
    );
  }
});

test("demo config enables energy on the garden world only", async () => {
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ] as const) {
    const resolved = resolveWorlds(worlds);
    assert.deepEqual(resolved.map((world) => world.worldId), ["plaza", "garden"], label);
    const plaza = resolved[0]!;
    const garden = resolved[1]!;
    assert.equal(plaza.garden, undefined, `${label}: plaza must stay without garden/energy`);
    assert.deepEqual(garden.garden?.energy, DEMO_ENERGY, `${label}: garden energy values`);
    assert.equal(garden.garden?.growSeconds, 20, `${label}: existing garden settings stay unchanged`);
  }
  const rawWorlds = await readExampleWorlds();
  assert.equal((rawWorlds[0]!.garden as { energy?: unknown } | undefined)?.energy, undefined);
  assert.deepEqual((rawWorlds[1]!.garden as { energy?: unknown } | undefined)?.energy, DEMO_ENERGY);
});

test("energy does not change the signed manifest or its gameplay descriptor", () => {
  const base = {
    serverId: "garden-manifest-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-energy-manifest-unused",
    keypair: HOST_KEYS,
    ruleset: { rules: RULES },
  };
  const withoutEnergy = resolveHostConfig({ ...base, worlds: [gardenWorld()] });
  const withEnergy = resolveHostConfig({ ...base, worlds: [gardenWorld(DEMO_ENERGY)] });
  const plainManifest = manifestForWorld(withoutEnergy, withoutEnergy.worlds[0]!, 1_700_000_000);
  const energyManifest = manifestForWorld(withEnergy, withEnergy.worlds[0]!, 1_700_000_000);
  assert.deepEqual(energyManifest.gameplay, plainManifest.gameplay);
  // Every signed field except the (non-deterministic) signature is byte-identical.
  assert.deepEqual({ ...energyManifest, signature: "" }, { ...plainManifest, signature: "" });
  assert.equal(JSON.stringify(energyManifest).includes("energy"), false);
});

// ---------------------------------------------------------------------------
// Player state
// ---------------------------------------------------------------------------

test("world save validation accepts old saves and optional energy, and rejects invalid energy", () => {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  ensureStoredPlayer(state, OWNER, "Owner", 100);
  assert.equal(validateWorldSave(state), true);
  assert.equal(validateWorldSave(JSON.parse(JSON.stringify(state))), true);
  assert.equal("energy" in state.players[OWNER]!, false);

  for (const energy of [0, 0.001, 12.5, 10000]) {
    state.players[OWNER]!.energy = energy;
    assert.equal(validateWorldSave(state), true, `energy ${energy} should be accepted`);
  }
  delete state.players[OWNER]!.energy;
  assert.equal(validateWorldSave(state), true, "old saves without energy still load");

  for (const [label, energy] of [
    ["NaN", Number.NaN],
    ["negative", -1],
    ["negative fraction", -0.001],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["string", "5"],
    ["null", null],
    ["object", {}],
    ["boolean", true],
  ] as const) {
    const candidate = structuredClone(state);
    (candidate.players[OWNER] as { energy?: unknown }).energy = energy;
    assert.equal(validateWorldSave(candidate), false, label);
  }
});

test("soft state never carries or overwrites host-local energy", () => {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  const player = ensureStoredPlayer(state, OWNER, "Owner", 100);
  player.energy = 7;
  player.inventory = { turnip: 2 };
  player.profile = { title: "Gardener" };

  assert.deepEqual(softStateOf(player), {
    displayName: "Owner",
    "inventory.turnip": 2,
    title: "Gardener",
  });
  assert.equal("energy" in softStateOf(player), false);

  applySoftState(player, { displayName: "Renamed", "inventory.carrot": 1, title: "Farmer" });
  assert.equal(player.energy, 7);
  assert.deepEqual(softStateOf(player), {
    displayName: "Renamed",
    "inventory.carrot": 1,
    title: "Farmer",
  });

  // Energy is not part of the portable state map either, so clearing/rewriting
  // soft fields leaves it untouched.
  applySoftState(player, {});
  assert.equal(player.energy, 7);
  assert.deepEqual(player.inventory, {});
  assert.deepEqual(player.profile, {});
});

// ---------------------------------------------------------------------------
// Garden commands
// ---------------------------------------------------------------------------

type TestCommandResult = CommandResult & { code?: string };

function options(overrides: Partial<GardenOptions> = {}): GardenOptions {
  return {
    growSeconds: 0,
    interactionRange: 2,
    crops: ["turnip", "carrot"],
    plots: [
      { plotId: "plot-1", x: 0, z: 0, width: 5, depth: 5 },
      { plotId: "plot-2", x: 10, z: 0, width: 5, depth: 5 },
    ],
    inactivitySeconds: null,
    maxClaimsPerPlayer: 4,
    energy: energyConfig(),
    ...overrides,
  };
}

function fixture(opts: GardenOptions = options()) {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  for (const [pubkey, name] of [
    [OWNER, "Owner"],
    [OTHER, "Other"],
    [CO_OWNER, "Co-owner"],
    [TRUSTED, "Trusted"],
  ] as const) {
    ensureStoredPlayer(state, pubkey, name, 100);
  }
  const events: Array<{ type: string; data?: unknown }> = [];
  let now = 100;
  const context: FeatureContext<WorldSave> = {
    state,
    worldId: "garden",
    shardId: "main",
    rulesetHash: "r".repeat(64),
    now,
    tick: 0,
    emit: (event) => events.push(event),
  };
  const module = createGardenModule(opts);
  const send = async (
    type: string,
    payload: JsonValue,
    player = OWNER,
    commandId = `${type}-${Math.random()}`,
  ): Promise<TestCommandResult | undefined> => {
    context.now = now;
    const command: CommandEnvelope = {
      protocolVersion: "creaton-game-world/0.1",
      commandId,
      playerPubkey: player,
      worldId: "garden",
      shardId: "main",
      rulesetHash: "r".repeat(64),
      type,
      payload,
      issuedAt: 1,
    };
    return module.onCommand!(context, command);
  };
  const tick = async (dtSeconds: number, at?: number) => {
    if (at !== undefined) now = at;
    context.now = now;
    context.tick += 1;
    await module.onTick!(context, dtSeconds);
  };
  return { state, events, send, tick, setNow: (value: number) => (now = value) };
}

test("claim, unclaim, roles and transfers are free; plant, water and harvest each charge once", async () => {
  const { state, send, setNow } = fixture();
  for (const pubkey of [OWNER, OTHER, CO_OWNER, TRUSTED]) state.players[pubkey]!.energy = 10;

  // claim and unclaim are free on an otherwise untouched plot.
  assert.equal((await send("claim", { plotId: "plot-2" }, OTHER))?.ok, true);
  assert.equal(state.players[OTHER]!.energy, 10, "claim is free");
  assert.equal((await send("unclaim", { plotId: "plot-2" }, OTHER))?.ok, true);
  assert.equal(state.players[OTHER]!.energy, 10, "unclaim is free");

  assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
  assert.equal(state.players[OWNER]!.energy, 10, "claim is free");
  assert.equal((await send("assign-role", { plotId: "plot-1", target: CO_OWNER, role: "co-owner" }))?.ok, true);
  assert.equal((await send("assign-role", { plotId: "plot-1", target: TRUSTED, role: "trusted" }))?.ok, true);
  assert.equal(state.players[OWNER]!.energy, 10, "role management is free");

  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
  assert.equal(state.players[OWNER]!.energy, 6, "plant charges 4 once");
  assert.equal((await send("water", { plotId: "plot-1" }))?.ok, true);
  assert.equal(state.players[OWNER]!.energy, 4, "water charges 2 once");
  setNow(110);
  assert.equal((await send("harvest", { plotId: "plot-1" }))?.ok, true);
  assert.equal(state.players[OWNER]!.energy, 1, "harvest charges 3 once");

  assert.equal((await send("remove-member", { plotId: "plot-1", target: TRUSTED }))?.ok, true);
  assert.equal((await send("transfer-claim", { plotId: "plot-1", newOwner: OTHER }))?.ok, true);
  assert.equal(state.players[OWNER]!.energy, 1, "remove-member/transfer are free");
  assert.equal(state.players[OTHER]!.energy, 10, "transfer never charges the new owner");

  assert.equal((await send("leave-claim", { plotId: "plot-1" }, CO_OWNER))?.ok, true);
  assert.equal(state.players[CO_OWNER]!.energy, 10, "leave-claim is free");
  assert.equal((await send("assign-role", { plotId: "plot-1", target: CO_OWNER, role: "co-owner" }, OTHER))?.ok, true);
  assert.equal(state.players[OTHER]!.energy, 10, "assign-role is free");
  assert.equal((await send("unclaim", { plotId: "plot-1" }, OTHER))?.ok, true);
  assert.equal(state.players[OTHER]!.energy, 10, "unclaim is free");
});

test("energy boundaries hold and insufficient plant, water or harvest mutates nothing", async () => {
  // Plant: 1 < 4 fails without touching the claim/crop/energy; exactly 4 succeeds to 0.
  {
    const { state, send, setNow } = fixture();
    const owner = state.players[OWNER]!;
    assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
    owner.energy = 1;
    setNow(110);
    const before = structuredClone(state);
    assert.deepEqual(await send("plant", { plotId: "plot-1", crop: "turnip" }), {
      ok: false,
      error: NOT_ENOUGH_ENERGY_ERROR,
      code: NOT_ENOUGH_ENERGY_CODE,
    });
    assert.deepEqual(state, before, "failed plant leaves claim, crop, inventory and energy untouched");
    owner.energy = 4;
    assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
    assert.equal(owner.energy, 0, "exact plant cost leaves zero, never negative");
  }

  // Water: 1 < 2 fails without touching the claim/crop/energy; exactly 2 succeeds to 0.
  {
    const { state, send, setNow } = fixture();
    const owner = state.players[OWNER]!;
    owner.energy = 10;
    assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
    assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
    assert.equal((await send("claim", { plotId: "plot-2" }))?.ok, true);
    assert.equal((await send("plant", { plotId: "plot-2", crop: "turnip" }))?.ok, true);
    assert.equal(owner.energy, 2);
    owner.energy = 1;
    setNow(110);
    const before = structuredClone(state);
    assert.deepEqual(await send("water", { plotId: "plot-1" }), {
      ok: false,
      error: NOT_ENOUGH_ENERGY_ERROR,
      code: NOT_ENOUGH_ENERGY_CODE,
    });
    assert.deepEqual(state, before, "failed water leaves claim, crop, inventory and energy untouched");
    owner.energy = 2;
    assert.equal((await send("water", { plotId: "plot-1" }))?.ok, true);
    assert.equal(owner.energy, 0, "exact water cost leaves zero, never negative");
  }

  // Harvest: 2 < 3 fails without touching the claim/crop/inventory/energy; exactly 3 succeeds to 0.
  {
    const { state, send, setNow } = fixture();
    const owner = state.players[OWNER]!;
    owner.energy = 10;
    assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
    assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
    assert.equal((await send("water", { plotId: "plot-1" }))?.ok, true);
    owner.energy = 2;
    setNow(110);
    const before = structuredClone(state);
    assert.deepEqual(await send("harvest", { plotId: "plot-1" }), {
      ok: false,
      error: NOT_ENOUGH_ENERGY_ERROR,
      code: NOT_ENOUGH_ENERGY_CODE,
    });
    assert.deepEqual(state, before, "failed harvest leaves claim, crop, inventory and energy untouched");
    owner.energy = 3;
    assert.equal((await send("harvest", { plotId: "plot-1" }))?.ok, true);
    assert.equal(owner.energy, 0, "exact harvest cost leaves zero, never negative");
    assert.equal(owner.inventory.turnip, 1);
  }
});

test("zero-cost actions charge nothing even at zero energy", async () => {
  const { state, send, setNow } = fixture(
    options({ energy: energyConfig({ max: 10, starting: 10, plantCost: 0, waterCost: 0, harvestCost: 0, regenPerSecond: 0 }) }),
  );
  const owner = state.players[OWNER]!;
  owner.energy = 10;
  assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
  assert.equal(owner.energy, 10);
  assert.equal((await send("water", { plotId: "plot-1" }))?.ok, true);
  assert.equal(owner.energy, 10);
  setNow(110);
  assert.equal((await send("harvest", { plotId: "plot-1" }))?.ok, true);
  assert.equal(owner.energy, 10);

  // Zero-cost planting is still allowed when the player has no energy left.
  owner.energy = 0;
  assert.equal((await send("claim", { plotId: "plot-2" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-2", crop: "carrot" }))?.ok, true);
  assert.equal(owner.energy, 0);
  assert.equal(state.crops["plot-2"]?.crop, "carrot");
});

test("missing energy is treated as starting and an insufficient failure never initializes it", async () => {
  {
    const { state, send } = fixture(options({ energy: energyConfig({ max: 10, starting: 2, plantCost: 4 }) }));
    const owner = state.players[OWNER]!;
    assert.equal(owner.energy, undefined);
    assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
    assert.equal(owner.energy, undefined, "free commands do not initialize energy");
    const before = structuredClone(state);
    assert.deepEqual(await send("plant", { plotId: "plot-1", crop: "turnip" }), {
      ok: false,
      error: NOT_ENOUGH_ENERGY_ERROR,
      code: NOT_ENOUGH_ENERGY_CODE,
    });
    assert.deepEqual(state, before);
    assert.equal(owner.energy, undefined, "failed action leaves the lazily-created field absent");
  }
  {
    const { state, send } = fixture(options({ energy: energyConfig({ max: 10, starting: 4, plantCost: 4 }) }));
    const owner = state.players[OWNER]!;
    assert.equal(owner.energy, undefined);
    assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
    assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
    assert.equal(owner.energy, 0, "starting 4 pays an exact 4-cost plant");
  }
});

test("interact charges once per step and propagates not_enough_energy", async () => {
  const { state, send } = fixture();
  const owner = state.players[OWNER]!;
  owner.energy = 10;
  owner.x = 0;
  owner.z = 0;

  // claim is free
  let result = await send("interact", {});
  assert.equal(result?.ok, true);
  if (result?.ok) assert.equal((result.result as { action?: string }).action, "claim");
  assert.equal(owner.energy, 10);

  // plant charges plantCost once
  result = await send("interact", {});
  assert.equal(result?.ok, true);
  if (result?.ok) assert.equal((result.result as { action?: string }).action, "plant");
  assert.equal(owner.energy, 6);

  // water charges waterCost once
  result = await send("interact", {});
  assert.equal(result?.ok, true);
  if (result?.ok) assert.equal((result.result as { action?: string }).action, "water");
  assert.equal(owner.energy, 4);

  // harvest (growSeconds 0) charges harvestCost once: total 4 + 2 + 3 = 9, not 18.
  result = await send("interact", {});
  assert.equal(result?.ok, true);
  if (result?.ok) assert.equal((result.result as { action?: string }).action, "harvest");
  assert.equal(owner.energy, 1);
  assert.equal(owner.inventory.turnip, 1);

  // Harvest keeps the claim, so the next interact step is plant; the nested
  // plant refusal propagates through interact and mutates nothing.
  owner.energy = 1;
  const beforePlant = structuredClone(state);
  assert.deepEqual(await send("interact", {}), {
    ok: false,
    error: NOT_ENOUGH_ENERGY_ERROR,
    code: NOT_ENOUGH_ENERGY_CODE,
  });
  assert.deepEqual(state, beforePlant);

  // With exactly the plant cost, planting works and the plant step's energy is
  // spent once; the following water step then fails and propagates the code.
  owner.energy = 4;
  result = await send("interact", {});
  assert.equal(result?.ok, true);
  if (result?.ok) assert.equal((result.result as { action?: string }).action, "plant");
  assert.equal(owner.energy, 0);
  const beforeWater = structuredClone(state);
  assert.deepEqual(await send("interact", {}), {
    ok: false,
    error: NOT_ENOUGH_ENERGY_ERROR,
    code: NOT_ENOUGH_ENERGY_CODE,
  });
  assert.deepEqual(state, beforeWater);
  assert.equal(state.crops["plot-1"]?.watered, false);
});

test("co-owners and other players pay from independent energy pools", async () => {
  const { state, send, setNow } = fixture();
  for (const pubkey of [OWNER, OTHER, CO_OWNER, TRUSTED]) state.players[pubkey]!.energy = 10;

  assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
  assert.equal((await send("assign-role", { plotId: "plot-1", target: CO_OWNER, role: "co-owner" }))?.ok, true);
  assert.equal((await send("assign-role", { plotId: "plot-1", target: TRUSTED, role: "trusted" }))?.ok, true);
  assert.equal(state.players[OWNER]!.energy, 10);
  assert.equal(state.players[CO_OWNER]!.energy, 10);
  assert.equal(state.players[TRUSTED]!.energy, 10);
  assert.equal(state.players[OTHER]!.energy, 10);

  // The owner plants: only the owner's pool shrinks.
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
  assert.equal(state.players[OWNER]!.energy, 6);
  assert.equal(state.players[CO_OWNER]!.energy, 10);
  assert.equal(state.players[TRUSTED]!.energy, 10);
  assert.equal(state.players[OTHER]!.energy, 10);

  // A co-owner waters: only the co-owner's pool shrinks.
  assert.equal((await send("water", { plotId: "plot-1" }, CO_OWNER))?.ok, true);
  assert.equal(state.players[OWNER]!.energy, 6);
  assert.equal(state.players[CO_OWNER]!.energy, 8);

  // A trusted member harvests: only the trusted member's pool shrinks.
  setNow(110);
  assert.equal((await send("harvest", { plotId: "plot-1" }, TRUSTED))?.ok, true);
  assert.equal(state.players[TRUSTED]!.energy, 7);
  assert.equal(state.players[OWNER]!.energy, 6);
  assert.equal(state.players[CO_OWNER]!.energy, 8);
  assert.equal(state.players[OTHER]!.energy, 10);

  // A co-owner plants on a second plot, paid by the co-owner alone.
  assert.equal((await send("claim", { plotId: "plot-2" }))?.ok, true);
  assert.equal((await send("assign-role", { plotId: "plot-2", target: CO_OWNER, role: "co-owner" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-2", crop: "carrot" }, CO_OWNER))?.ok, true);
  assert.equal(state.players[CO_OWNER]!.energy, 4);
  assert.equal(state.players[OWNER]!.energy, 6);

  // Permission failures never charge the unauthorized player.
  const otherBefore = structuredClone(state.players[OTHER]!);
  assert.equal((await send("plant", { plotId: "plot-1", crop: "carrot" }, OTHER))?.code, "not_plot_owner");
  assert.deepEqual(state.players[OTHER], otherBefore);
});

// ---------------------------------------------------------------------------
// Runtime: tick, interest, persistence, exports/imports, /worlds
// ---------------------------------------------------------------------------

class MockTransport implements SessionTransport {
  readonly messages: Array<{ type: string; payload: unknown }> = [];
  send(type: "world:interest" | "world:event", payload: unknown): void {
    this.messages.push({ type, payload });
  }
  latest(type: "world:interest" | "world:event"): any {
    return [...this.messages].reverse().find((message) => message.type === type)?.payload;
  }
}

let authCounter = 0;
let commandCounter = 0;

async function makeRuntime(
  world: WorldDefinition,
  dataDir: string,
  keypair: ServerKeypair = generateServerKeypair(),
  serverId = "energy-host",
) {
  const config = resolveHostConfig({
    serverId,
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair,
    ruleset: { gameId: "energy-runtime-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: [world],
  });
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld);
  const runtime = await WorldRuntime.create({ world: resolvedWorld, config, manifest });
  return { runtime, config };
}

function authFor(runtime: WorldRuntime, keypair: ServerKeypair) {
  const now = Math.floor(Date.now() / 1000);
  authCounter += 1;
  return createPlayerSessionProofEvent(
    {
      purpose: "join",
      playerPubkey: keypair.pubkey,
      serverId: runtime.config.serverId,
      worldId: runtime.world.worldId,
      shardId: runtime.world.shardId,
      nonce: `energy-auth-${authCounter}`,
      issuedAt: now,
      expiresAt: now + 120,
    },
    keypair.secretKey,
    { now },
  );
}

function commandFor(runtime: WorldRuntime, playerPubkey: string, type: string, payload: JsonValue): CommandEnvelope {
  commandCounter += 1;
  return {
    protocolVersion: "creaton-game-world/0.1",
    commandId: `energy-cmd-${commandCounter}`,
    playerPubkey,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type,
    payload,
    issuedAt: Math.floor(Date.now() / 1000),
  };
}

test("runtime tick initializes, regenerates and caps all stored players, including offline ones, with rounding", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-energy-regen-"));
  const precisionDir = await mkdtemp(path.join(tmpdir(), "creaton-energy-precision-"));
  const keypair = generateServerKeypair();
  const world = gardenWorld(energyConfig({ max: 10, starting: 5, regenPerSecond: 1.5 }));
  try {
    const { runtime } = await makeRuntime(world, dir, keypair, "energy-regen");
    try {
      const a = new MockTransport();
      const b = new MockTransport();
      assert.equal(
        (await runtime.joinSession("sA", a, { pubkey: PLAYER_A, name: "Ada", auth: authFor(runtime, PLAYER_A_KEYS) })).ok,
        true,
      );
      assert.equal(
        (await runtime.joinSession("sB", b, { pubkey: PLAYER_B, name: "Bob", auth: authFor(runtime, PLAYER_B_KEYS) })).ok,
        true,
      );
      // First tick initializes missing energy to starting (clamped) without also regenerating.
      runtime.tick(1000);
      assert.equal(runtime.state.players[PLAYER_A]!.energy, 5);
      assert.equal(runtime.state.players[PLAYER_B]!.energy, 5);

      // Bob disconnects; his stored player continues to regenerate deterministically.
      await runtime.leaveSession("sB");
      runtime.tick(250);
      assert.equal(runtime.state.players[PLAYER_A]!.energy, 5.375);
      assert.equal(runtime.state.players[PLAYER_B]!.energy, 5.375);
      runtime.tick(250);
      assert.equal(runtime.state.players[PLAYER_A]!.energy, 5.75);
      assert.equal(runtime.state.players[PLAYER_B]!.energy, 5.75);
      runtime.tick(250);
      assert.equal(runtime.state.players[PLAYER_A]!.energy, 6.125);
      assert.equal(runtime.state.players[PLAYER_B]!.energy, 6.125);
      runtime.tick(250);
      assert.equal(runtime.state.players[PLAYER_A]!.energy, 6.5);
      assert.equal(runtime.state.players[PLAYER_B]!.energy, 6.5);

      // Loaded values above max are clamped back to max.
      runtime.state.players[PLAYER_A]!.energy = 999;
      runtime.state.players[PLAYER_B]!.energy = 999;
      runtime.tick(100);
      assert.equal(runtime.state.players[PLAYER_A]!.energy, 10);
      assert.equal(runtime.state.players[PLAYER_B]!.energy, 10);

      // An offline stored player with no session and no energy field initializes too.
      ensureStoredPlayer(runtime.state, OFFLINE, "Offline", 100);
      assert.equal(runtime.state.players[OFFLINE]!.energy, undefined);
      runtime.tick(1000);
      assert.equal(runtime.state.players[OFFLINE]!.energy, 5);
      runtime.tick(1000);
      assert.equal(runtime.state.players[OFFLINE]!.energy, 6.5);
      assert.equal(runtime.state.players[PLAYER_A]!.energy, 10);
    } finally {
      await runtime.dispose();
    }

    // Rounding: 0.3333/s for 0.1s adds 0.03333; stored values stay at 3 decimals.
    const precisionWorld = gardenWorld(
      energyConfig({ max: 10, starting: 0, plantCost: 0, waterCost: 0, harvestCost: 0, regenPerSecond: 0.3333 }),
    );
    const precision = await makeRuntime(precisionWorld, precisionDir, keypair, "energy-precision");
    try {
      assert.equal(
        (
          await precision.runtime.joinSession("sA", new MockTransport(), {
            pubkey: PLAYER_A,
            name: "Ada",
            auth: authFor(precision.runtime, PLAYER_A_KEYS),
          })
        ).ok,
        true,
      );
      precision.runtime.tick(1000);
      assert.equal(precision.runtime.state.players[PLAYER_A]!.energy, 0);
      precision.runtime.tick(100);
      assert.equal(precision.runtime.state.players[PLAYER_A]!.energy, 0.033);
      precision.runtime.tick(100);
      assert.equal(precision.runtime.state.players[PLAYER_A]!.energy, 0.066);
      precision.runtime.tick(100);
      assert.equal(precision.runtime.state.players[PLAYER_A]!.energy, 0.099);
      precision.runtime.tick(100);
      assert.equal(precision.runtime.state.players[PLAYER_A]!.energy, 0.132);
      assert.equal(roundGardenEnergy(1.23456), 1.235);
      assert.equal(normalizeGardenEnergy(99, energyConfig({ max: 10 })), 10);
      assert.equal(normalizeGardenEnergy(-4, energyConfig({ max: 10 })), 0);
    } finally {
      await precision.runtime.dispose();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(precisionDir, { recursive: true, force: true });
  }
});

test("interest self carries energy/energyMax only for energy-enabled gardens and follows spend and regen", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-energy-interest-"));
  const plainDir = await mkdtemp(path.join(tmpdir(), "creaton-energy-interest-plain-"));
  const keypair = generateServerKeypair();
  try {
    const world = gardenWorld(energyConfig({ max: 10, starting: 10, plantCost: 4, waterCost: 2, harvestCost: 3, regenPerSecond: 1 }));
    const { runtime } = await makeRuntime(world, dir, keypair, "energy-interest");
    try {
      const a = new MockTransport();
      assert.equal(
        (await runtime.joinSession("sA", a, { pubkey: PLAYER_A, name: "Ada", auth: authFor(runtime, PLAYER_A_KEYS) })).ok,
        true,
      );
      // Before the first tick a missing energy value still reports starting in self.
      assert.deepEqual(a.latest("world:interest").self, {
        pubkey: PLAYER_A,
        x: 0,
        z: 0,
        y: 0,
        inventory: {},
        energy: 10,
        energyMax: 10,
      });
      runtime.tick(1000);
      assert.equal(runtime.state.players[PLAYER_A]!.energy, 10);
      assert.equal(a.latest("world:interest").self.energy, 10);
      assert.equal(a.latest("world:interest").self.energyMax, 10);

      assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "claim", { plotId: "plot-1" }))).ok, true);
      assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "plant", { plotId: "plot-1", crop: "turnip" }))).ok, true);
      assert.equal(runtime.state.players[PLAYER_A]!.energy, 6);
      runtime.tick(1000);
      assert.equal(runtime.state.players[PLAYER_A]!.energy, 7);
      assert.deepEqual(a.latest("world:interest").self, {
        pubkey: PLAYER_A,
        x: 0,
        z: 0,
        y: 0,
        inventory: {},
        energy: 7,
        energyMax: 10,
      });

      // Regen caps at max and over-max loaded values are reported clamped.
      runtime.state.players[PLAYER_A]!.energy = 9.5;
      runtime.tick(1000);
      assert.equal(a.latest("world:interest").self.energy, 10);
      runtime.state.players[PLAYER_A]!.energy = 250;
      runtime.tick(100);
      assert.equal(a.latest("world:interest").self.energy, 10);
    } finally {
      await runtime.dispose();
    }

    // Worlds without energy keep the exact prior self shape and keys.
    const plain = await makeRuntime(PLAZA, plainDir, keypair, "energy-interest-plain");
    try {
      const a = new MockTransport();
      assert.equal(
        (await plain.runtime.joinSession("sA", a, { pubkey: PLAYER_A, name: "Ada", auth: authFor(plain.runtime, PLAYER_A_KEYS) })).ok,
        true,
      );
      plain.runtime.tick(100);
      const self = a.latest("world:interest").self;
      assert.deepEqual(self, { pubkey: PLAYER_A, x: 0, z: 0, y: 0, inventory: {} });
      assert.equal(Object.hasOwn(self, "energy"), false);
      assert.equal(Object.hasOwn(self, "energyMax"), false);
      assert.equal(Object.hasOwn(plain.runtime.state.players[PLAYER_A]!, "energy"), false);
    } finally {
      await plain.runtime.dispose();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(plainDir, { recursive: true, force: true });
  }
});

test("energy persists across runtime restart and old saves without energy initialize to starting", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-energy-persist-"));
  const oldDir = await mkdtemp(path.join(tmpdir(), "creaton-energy-old-save-"));
  const keypair = generateServerKeypair();
  const energyWorld = gardenWorld(energyConfig({ max: 10, starting: 6, plantCost: 4, waterCost: 2, harvestCost: 3, regenPerSecond: 1 }));
  const disabledWorld = gardenWorld();
  try {
    const first = await makeRuntime(energyWorld, dir, keypair, "energy-persist");
    try {
      const a = new MockTransport();
      assert.equal(
        (await first.runtime.joinSession("sA", a, { pubkey: PLAYER_A, name: "Ada", auth: authFor(first.runtime, PLAYER_A_KEYS) })).ok,
        true,
      );
      first.runtime.tick(1000);
      assert.equal(first.runtime.state.players[PLAYER_A]!.energy, 6);
      assert.equal((await first.runtime.handleCommand("sA", commandFor(first.runtime, PLAYER_A, "claim", { plotId: "plot-1" }))).ok, true);
      assert.equal((await first.runtime.handleCommand("sA", commandFor(first.runtime, PLAYER_A, "plant", { plotId: "plot-1", crop: "turnip" }))).ok, true);
      assert.equal(first.runtime.state.players[PLAYER_A]!.energy, 2);
      await first.runtime.flush();
    } finally {
      await first.runtime.dispose();
    }

    const restarted = await makeRuntime(energyWorld, dir, keypair, "energy-persist");
    try {
      assert.equal(restarted.runtime.state.players[PLAYER_A]!.energy, 2, "persisted energy is restored");
      const a = new MockTransport();
      assert.equal(
        (await restarted.runtime.joinSession("sA", a, { pubkey: PLAYER_A, name: "Ada", auth: authFor(restarted.runtime, PLAYER_A_KEYS) })).ok,
        true,
      );
      assert.equal(a.latest("world:interest").self.energy, 2);
      restarted.runtime.tick(1000);
      assert.equal(restarted.runtime.state.players[PLAYER_A]!.energy, 3, "restored energy regenerates instead of resetting");
      assert.equal(a.latest("world:interest").self.energy, 3);
      await restarted.runtime.flush();
    } finally {
      await restarted.runtime.dispose();
    }

    // Write a legacy save with a host that has no energy configured.
    const old = await makeRuntime(disabledWorld, oldDir, keypair, "energy-old-save");
    try {
      assert.equal(
        (
          await old.runtime.joinSession("sA", new MockTransport(), {
            pubkey: PLAYER_A,
            name: "Ada",
            auth: authFor(old.runtime, PLAYER_A_KEYS),
          })
        ).ok,
        true,
      );
      old.runtime.tick(1000);
      assert.equal(Object.hasOwn(old.runtime.state.players[PLAYER_A]!, "energy"), false);
      await old.runtime.flush();
    } finally {
      await old.runtime.dispose();
    }

    // Enabling energy later loads the old save and initializes lazily to starting.
    const upgraded = await makeRuntime(energyWorld, oldDir, keypair, "energy-old-save");
    try {
      assert.equal(validateWorldSave(upgraded.runtime.state), true);
      assert.equal(Object.hasOwn(upgraded.runtime.state.players[PLAYER_A]!, "energy"), false);
      const a = new MockTransport();
      assert.equal(
        (
          await upgraded.runtime.joinSession("sA", a, {
            pubkey: PLAYER_A,
            name: "Ada",
            auth: authFor(upgraded.runtime, PLAYER_A_KEYS),
          })
        ).ok,
        true,
      );
      assert.equal(a.latest("world:interest").self.energy, 6);
      upgraded.runtime.tick(1000);
      assert.equal(upgraded.runtime.state.players[PLAYER_A]!.energy, 6, "missing energy initializes to starting");
      assert.equal(a.latest("world:interest").self.energy, 6);
      await upgraded.runtime.flush();
    } finally {
      await upgraded.runtime.dispose();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(oldDir, { recursive: true, force: true });
  }
});

test("exports and imports neither carry nor overwrite host-local energy", async () => {
  const sourceDir = await mkdtemp(path.join(tmpdir(), "creaton-energy-export-source-"));
  const targetDir = await mkdtemp(path.join(tmpdir(), "creaton-energy-export-target-"));
  const freshDir = await mkdtemp(path.join(tmpdir(), "creaton-energy-export-fresh-"));
  const world = gardenWorld(energyConfig({ max: 10, starting: 10, plantCost: 4, waterCost: 2, harvestCost: 3, regenPerSecond: 0 }));
  const source = await makeRuntime(world, sourceDir, generateServerKeypair(), "energy-export-source");
  const target = await makeRuntime(world, targetDir, generateServerKeypair(), "energy-export-target");
  const fresh = await makeRuntime(world, freshDir, generateServerKeypair(), "energy-export-fresh");
  try {
    assert.equal(
      (
        await source.runtime.joinSession("sA", new MockTransport(), {
          pubkey: PLAYER_A,
          name: "Ada",
          auth: authFor(source.runtime, PLAYER_A_KEYS),
        })
      ).ok,
      true,
    );
    source.runtime.tick(1000);
    assert.equal((await source.runtime.handleCommand("sA", commandFor(source.runtime, PLAYER_A, "claim", { plotId: "plot-1" }))).ok, true);
    assert.equal((await source.runtime.handleCommand("sA", commandFor(source.runtime, PLAYER_A, "plant", { plotId: "plot-1", crop: "turnip" }))).ok, true);
    assert.equal((await source.runtime.handleCommand("sA", commandFor(source.runtime, PLAYER_A, "water", { plotId: "plot-1" }))).ok, true);
    assert.equal((await source.runtime.handleCommand("sA", commandFor(source.runtime, PLAYER_A, "harvest", { plotId: "plot-1" }))).ok, true);
    assert.equal(source.runtime.state.players[PLAYER_A]!.energy, 1);

    const envelope = source.runtime.createPlayerExport(PLAYER_A);
    const keys = envelope.payload.entries.map((entry) => entry.key);
    assert.deepEqual(keys.sort(), ["displayName", "inventory.turnip"]);
    assert.equal(keys.some((key) => /energy/i.test(key)), false, "exports never include host-local energy");

    // Merge into a target that already has its own energy: the import must not overwrite it.
    const existing = ensureStoredPlayer(target.runtime.state, PLAYER_A, "Ada", 100);
    existing.energy = 5;
    const merged = target.runtime.importSoft({ envelope, mode: "merge", sourceManifest: source.runtime.manifest });
    assert.equal(merged.ok, true);
    assert.equal(target.runtime.state.players[PLAYER_A]!.energy, 5);
    assert.equal(target.runtime.state.players[PLAYER_A]!.inventory.turnip, 1);

    // A fresh host creates the player without an energy field; the first tick initializes it.
    const freshEnvelope = source.runtime.createPlayerExport(PLAYER_A);
    const created = fresh.runtime.importSoft({
      envelope: freshEnvelope,
      mode: "new-character",
      sourceManifest: source.runtime.manifest,
    });
    assert.equal(created.ok, true);
    assert.equal(Object.hasOwn(fresh.runtime.state.players[PLAYER_A]!, "energy"), false);
    fresh.runtime.tick(1000);
    assert.equal(fresh.runtime.state.players[PLAYER_A]!.energy, 10);
  } finally {
    await source.runtime.dispose();
    await target.runtime.dispose();
    await fresh.runtime.dispose();
    await rm(sourceDir, { recursive: true, force: true });
    await rm(targetDir, { recursive: true, force: true });
    await rm(freshDir, { recursive: true, force: true });
  }
});

test("GET /worlds exposes resolved energy or null while the signed gameplay descriptor stays unchanged", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-energy-worlds-"));
  const port = await freePort();
  const keypair = generateServerKeypair();
  const energy = { max: 25, starting: 12, plantCost: 1, waterCost: 1, harvestCost: 1, regenPerSecond: 0.5 };
  const host = await createWorldHost({
    serverId: "garden-worlds-host",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair,
    ruleset: { gameId: "garden-worlds-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [
      { worldId: "plaza", name: "Plaza", kind: "plaza", playerCapacity: 8 },
      { worldId: "garden", name: "Garden", kind: "garden", playerCapacity: 8, garden: { growSeconds: 20, energy } },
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
    const plaza = body.worlds[0]!;
    const garden = body.worlds[1]!;
    assert.equal(plaza.energy, null);
    assert.deepEqual(garden.energy, energy);
    assert.equal(plaza.manifest.gameplay.interactionRange, null);
    assert.deepEqual(garden.manifest.gameplay, {
      schema: "creaton.gameplay.v1",
      collision: garden.collision,
      boundsHalfExtent: 24,
      playerRadius: PLAYER_RADIUS,
      interactionRange: 2,
      spawn: { x: 0, z: 0 },
    });
    assert.equal("energy" in garden.manifest.gameplay, false);
    assert.equal(JSON.stringify(garden.manifest).includes("energy"), false);
    assert.equal(JSON.stringify(plaza.manifest).includes("energy"), false);
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});
