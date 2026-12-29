import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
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
import {
  resolveHostConfig,
  type ResolvedWorldDefinition,
  type ResolvedToolDefinition,
  type ToolDefinition,
  type WorldDefinition,
} from "../src/config.js";
import { manifestForWorld, WorldRuntime, worldGenreFields, type SessionTransport } from "../src/runtime.js";
import { emptyWorldSave, ensureStoredPlayer, removeStoredTools } from "../src/state.js";

const PLAYER_KEYS = serverKeypairFromHex("22".repeat(32));
const T0_MS = 1_800_000_000_000;

const RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  interest: { enterRadius: 100, exitRadius: 110, cellSize: 20 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};

const UPGRADE_TOOLS: ToolDefinition[] = [
  { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 },
  {
    id: "copper-hoe",
    name: "Copper Hoe",
    effect: "plantEnergyDiscount",
    value: 2,
    upgradeFrom: "hoe",
    upgradeCost: 60,
  },
  {
    id: "gold-hoe",
    name: "Gold Hoe",
    effect: "plantEnergyDiscount",
    value: 3,
    upgradeFrom: "copper-hoe",
    upgradeCost: 200,
  },
  { id: "watering-can", name: "Watering Can", effect: "waterEnergyDiscount", value: 1, uses: 2 },
  {
    id: "copper-watering-can",
    name: "Copper Watering Can",
    effect: "waterEnergyDiscount",
    value: 2,
    uses: 3,
    upgradeFrom: "watering-can",
    upgradeCost: 80,
  },
  { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
  {
    id: "copper-sickle",
    name: "Copper Sickle",
    effect: "harvestBonus",
    value: 2,
    upgradeFrom: "sickle",
    upgradeCost: 50,
  },
];

class MockTransport implements SessionTransport {
  readonly messages: Array<{ type: "world:interest" | "world:event"; payload: any }> = [];
  send(type: "world:interest" | "world:event", payload: unknown): void {
    this.messages.push({ type, payload });
  }
  latestInterest(): any {
    return [...this.messages].reverse().find((message) => message.type === "world:interest")?.payload;
  }
  events(type?: string): any[] {
    return this.messages
      .filter((message) => message.type === "world:event")
      .map((message) => message.payload)
      .filter((event) => type === undefined || event.type === type);
  }
}

function authFor(runtime: WorldRuntime, nowSeconds: number) {
  return createPlayerSessionProofEvent(
    {
      purpose: "join",
      playerPubkey: PLAYER_KEYS.pubkey,
      serverId: runtime.config.serverId,
      worldId: runtime.world.worldId,
      shardId: runtime.world.shardId,
      nonce: "tool-upgrade-auth",
      issuedAt: nowSeconds,
      expiresAt: nowSeconds + 120,
    },
    PLAYER_KEYS.secretKey,
    { now: nowSeconds },
  );
}

let commandCounter = 0;
function commandFor(runtime: WorldRuntime, type: string, payload: JsonValue): CommandEnvelope {
  commandCounter += 1;
  return {
    protocolVersion: "creaton-game-world/0.1",
    commandId: `tool-upgrade-${commandCounter}`,
    playerPubkey: PLAYER_KEYS.pubkey,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type,
    payload,
    issuedAt: T0_MS / 1000,
  } as CommandEnvelope;
}

/** Drop the commandId the runtime echoes so result shapes can be asserted exactly. */
function withoutCommandId(result: { commandId?: string } & Record<string, unknown>): Record<string, unknown> {
  const { commandId: _commandId, ...rest } = result;
  return rest;
}

function worldWith(
  tools: ToolDefinition[],
  options: Partial<WorldDefinition> = {},
): WorldDefinition {
  return {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    coins: { starting: 300 },
    tools,
    garden: {
      growSeconds: 0,
      energy: { max: 10, starting: 10, plantCost: 4, waterCost: 2, harvestCost: 3, regenPerSecond: 0 },
      plots: [
        { plotId: "plot-1", x: 0, z: 0, width: 4, depth: 4 },
        { plotId: "plot-2", x: 10, z: 0, width: 4, depth: 4 },
      ],
    },
    ...options,
  };
}

function resolveWorld(tools: ToolDefinition[], options: Partial<WorldDefinition> = {}): ResolvedWorldDefinition {
  return resolveHostConfig({
    serverId: "tool-upgrade-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/tool-upgrade-test-unused",
    keypair: generateServerKeypair(),
    ruleset: { gameId: "tool-upgrade-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: [worldWith(tools, options)],
  }).worlds[0]!;
}

async function openRuntime(rawWorld: WorldDefinition = worldWith(UPGRADE_TOOLS)): Promise<{
  runtime: WorldRuntime;
  transport: MockTransport;
  clock: { nowMs: number };
  dataDir: string;
}> {
  let nowMs = T0_MS;
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-tool-upgrade-"));
  const config = resolveHostConfig({
    serverId: "tool-upgrade-runtime-test",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: serverKeypairFromHex("55".repeat(32)),
    ruleset: { gameId: "tool-upgrade-runtime-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: [rawWorld],
  });
  const runtime = await WorldRuntime.create({
    world: config.worlds[0]!,
    config,
    manifest: manifestForWorld(config, config.worlds[0]!),
    now: () => nowMs,
  });
  const transport = new MockTransport();
  const joined = await runtime.joinSession("sA", transport, {
    pubkey: PLAYER_KEYS.pubkey,
    name: "Ada",
    auth: authFor(runtime, T0_MS / 1000),
  });
  assert.equal(joined.ok, true, JSON.stringify(joined));
  return { runtime, transport, clock: { get nowMs() { return nowMs; }, set nowMs(value) { nowMs = value; } }, dataDir };
}

test("tool upgrade config resolves chains and rejects incomplete, unknown, duplicate, cyclic and underfunded links", () => {
  const resolved = resolveWorld(UPGRADE_TOOLS);
  assert.deepEqual(resolved.tools, UPGRADE_TOOLS);
  assert.deepEqual(worldGenreFields(resolved).tools, UPGRADE_TOOLS);
  assert.deepEqual(
    resolved.tools?.filter((tool) => tool.upgradeFrom !== undefined).map((tool: ResolvedToolDefinition) => [
      tool.id,
      tool.upgradeFrom,
      tool.upgradeCost,
    ]),
    [
      ["copper-hoe", "hoe", 60],
      ["gold-hoe", "copper-hoe", 200],
      ["copper-watering-can", "watering-can", 80],
      ["copper-sickle", "sickle", 50],
    ],
  );
  // Base tools keep their exact prior shape.
  assert.deepEqual(resolved.tools?.[0], {
    id: "hoe",
    name: "Hoe",
    effect: "plantEnergyDiscount",
    value: 1,
  });
  // Upgrade ids are trimmed like every other tool id.
  assert.equal(
    resolveWorld([
      { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 },
      {
        id: "copper-hoe",
        name: "Copper Hoe",
        effect: "plantEnergyDiscount",
        value: 2,
        upgradeFrom: " hoe ",
        upgradeCost: 60,
      },
    ]).tools?.[1]?.upgradeFrom,
    "hoe",
  );

  const base: ToolDefinition = { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 };
  const withUpgrade = (overrides: Partial<ToolDefinition>, extra: ToolDefinition[] = []): ToolDefinition[] => [
    base,
    { id: "copper-hoe", name: "Copper Hoe", effect: "plantEnergyDiscount", value: 2, ...overrides },
    ...extra,
  ];
  const rejects = (tools: ToolDefinition[], pattern: RegExp, options: Partial<WorldDefinition> = {}) => {
    assert.throws(() => resolveWorld(tools, options), pattern);
  };
  rejects(withUpgrade({ upgradeFrom: "hoe" }), /upgradeFrom and \.upgradeCost must be configured together/);
  rejects(withUpgrade({ upgradeCost: 60 }), /upgradeFrom and \.upgradeCost must be configured together/);
  rejects(withUpgrade({ upgradeFrom: "hoe", upgradeCost: 60 }), /upgradeFrom requires world coins/, { coins: undefined });
  rejects(withUpgrade({ upgradeFrom: "missing", upgradeCost: 60 }), /upgradeFrom must name a configured tool, got "missing"/);
  rejects(withUpgrade({ upgradeFrom: "copper-hoe", upgradeCost: 60 }), /upgradeFrom cannot name the tool itself/);
  rejects(withUpgrade({ upgradeFrom: "hoe", upgradeCost: 1.5 }), /upgradeCost must be an integer between 1 and 1000000000/);
  rejects(
    withUpgrade({ upgradeFrom: "hoe", upgradeCost: 60 }, [
      { id: "gold-hoe", name: "Gold Hoe", effect: "plantEnergyDiscount", value: 3, upgradeFrom: "hoe", upgradeCost: 200 },
    ]),
    /upgrade source "hoe" is used by more than one tool/,
  );
  rejects(
    [
      base,
      { id: "copper-hoe", name: "Copper Hoe", effect: "plantEnergyDiscount", value: 2, upgradeFrom: "gold-hoe", upgradeCost: 60 },
      { id: "gold-hoe", name: "Gold Hoe", effect: "plantEnergyDiscount", value: 3, upgradeFrom: "copper-hoe", upgradeCost: 200 },
    ],
    /tool upgrades cannot form a cycle/,
  );
  rejects(
    [
      base,
      { id: "copper-hoe", name: "Copper Hoe", effect: "plantEnergyDiscount", value: 2, upgradeFrom: "hoe", upgradeCost: 1.5 },
    ],
    /upgradeCost must be an integer between 1 and 1000000000/,
  );

  // Removing a tool also drops its charge entry and prunes emptied maps.
  const save = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  const player = ensureStoredPlayer(save, PLAYER_KEYS.pubkey, "Ada", 0);
  player.tools = ["hoe", "watering-can"];
  player.toolUses = { "watering-can": 1 };
  removeStoredTools(player, ["watering-can"]);
  assert.deepEqual(player.tools, ["hoe"]);
  assert.equal(player.toolUses, undefined);
  removeStoredTools(player, ["hoe", "missing"]);
  assert.equal(player.tools, undefined);
});

test("upgradeTool consumes the base tool and coins, starts the target at full charges, and applies the upgraded effect", async () => {
  const { runtime, transport, clock, dataDir } = await openRuntime();
  try {
    const player = runtime.state.players[PLAYER_KEYS.pubkey]!;
    player.tools = ["hoe", "watering-can"];
    runtime.tick(100);
    let interest = transport.latestInterest();
    assert.deepEqual(interest.self.toolUpgrades, [
      { fromToolId: "hoe", toToolId: "copper-hoe", name: "Copper Hoe", cost: 60 },
      { fromToolId: "copper-hoe", toToolId: "gold-hoe", name: "Gold Hoe", cost: 200 },
      { fromToolId: "watering-can", toToolId: "copper-watering-can", name: "Copper Watering Can", cost: 80 },
      { fromToolId: "sickle", toToolId: "copper-sickle", name: "Copper Sickle", cost: 50 },
    ]);
    assert.deepEqual(interest.self.tools.map((tool: any) => tool.id), ["hoe", "watering-can"]);
    assert.equal(interest.self.tools[1].usesLeft, 2);
    assert.equal(interest.self.coins, 300);
    assert.equal(player.energy, 10);

    // Base tools: Hoe takes 1 off planting, Watering Can 1 off watering.
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, "claim", { plotId: "plot-1" }))).ok, true);
    assert.equal(
      (await runtime.handleCommand("sA", commandFor(runtime, "plant", { plotId: "plot-1", crop: "turnip" }))).ok,
      true,
    );
    assert.equal(player.energy, 7);
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, "water", { plotId: "plot-1" }))).ok, true);
    assert.equal(player.energy, 6);
    assert.deepEqual({ ...player.toolUses }, { "watering-can": 1 });

    clock.nowMs = T0_MS + 1_000;
    assert.deepEqual(
      withoutCommandId(await runtime.handleCommand("sA", commandFor(runtime, "upgradeTool", { toolId: "copper-hoe" }))),
      { ok: true, result: { toolId: "copper-hoe", toolName: "Copper Hoe", fromToolId: "hoe", cost: 60 } },
    );
    assert.deepEqual(player.tools, ["watering-can", "copper-hoe"]);
    assert.equal(player.coins, 240);
    assert.equal(player.toolUses?.["watering-can"], 1, "unrelated charge entries survive");
    runtime.tick(100);
    interest = transport.latestInterest();
    assert.deepEqual(interest.self.tools.map((tool: any) => tool.id), ["copper-hoe", "watering-can"]);
    assert.equal(interest.self.tools[0].value, 2);
    assert.equal(interest.self.coins, 240);
    const upgradeEvent = transport.events("tool:upgraded").at(-1);
    assert.deepEqual(upgradeEvent.data, {
      from: PLAYER_KEYS.pubkey,
      name: "Ada",
      toolId: "copper-hoe",
      toolName: "Copper Hoe",
      fromToolId: "hoe",
      fromToolName: "Hoe",
      cost: 60,
      at: T0_MS / 1000 + 1,
    });
    assert.deepEqual(transport.events("player:action").at(-1)?.data, {
      from: PLAYER_KEYS.pubkey,
      action: "upgradeTool",
    });

    // Copper Hoe takes 2 off planting.
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, "claim", { plotId: "plot-2" }))).ok, true);
    assert.equal(
      (await runtime.handleCommand("sA", commandFor(runtime, "plant", { plotId: "plot-2", crop: "turnip" }))).ok,
      true,
    );
    assert.equal(player.energy, 4);
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, "water", { plotId: "plot-2" }))).ok, true);
    assert.equal(player.energy, 3);

    // Upgrading the charge-limited Watering Can clears its old entry and starts the target at full (3).
    assert.equal(
      (await runtime.handleCommand("sA", commandFor(runtime, "upgradeTool", { toolId: "copper-watering-can" }))).ok,
      true,
    );
    assert.deepEqual(player.tools, ["copper-hoe", "copper-watering-can"]);
    assert.equal(player.coins, 160);
    assert.deepEqual({ ...player.toolUses }, { "copper-watering-can": 3 });
    // Copper Watering Can clamps watering to zero energy and consumes one charge.
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, "water", { plotId: "plot-2" }))).ok, true);
    assert.equal(player.energy, 3);
    assert.deepEqual({ ...player.toolUses }, { "copper-watering-can": 2 });

    // Refusals are ordered and mutate nothing or emit no upgrade event.
    const toolsBefore = [...(player.tools ?? [])];
    const coinsBefore = player.coins;
    const upgradesBefore = transport.events("tool:upgraded").length;
    const fail = async (payload: JsonValue) =>
      runtime.handleCommand("sA", commandFor(runtime, "upgradeTool", payload));
    assert.deepEqual(withoutCommandId(await fail({})), { ok: false, error: "Choose a tool to upgrade.", code: "invalid_tool_upgrade" });
    assert.deepEqual(withoutCommandId(await fail({ toolId: "no-such-tool" })), {
      ok: false,
      error: "That tool is not available here.",
      code: "unknown_tool",
    });
    assert.deepEqual(withoutCommandId(await fail({ toolId: "hoe" })), {
      ok: false,
      error: "That tool cannot be upgraded.",
      code: "tool_not_upgradable",
    });
    assert.deepEqual(withoutCommandId(await fail({ toolId: "copper-hoe" })), {
      ok: false,
      error: "You already own that tool.",
      code: "tool_already_owned",
    });
    assert.deepEqual(withoutCommandId(await fail({ toolId: "copper-sickle" })), {
      ok: false,
      error: "You need a Sickle to upgrade.",
      code: "tool_upgrade_needs_source",
    });
    assert.deepEqual(withoutCommandId(await fail({ toolId: "gold-hoe" })), {
      ok: false,
      error: "You don't have enough coins.",
      code: "tool_not_enough_coins",
    });
    assert.deepEqual(player.tools, toolsBefore);
    assert.equal(player.coins, coinsBefore);
    assert.equal(transport.events("tool:upgraded").length, upgradesBefore);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("an equip-mode upgrade transfers the active tool to its upgrade target", async () => {
  const tools: ToolDefinition[] = [
    { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 },
    {
      id: "copper-hoe",
      name: "Copper Hoe",
      effect: "plantEnergyDiscount",
      value: 2,
      upgradeFrom: "hoe",
      upgradeCost: 60,
    },
    { id: "watering-can", name: "Watering Can", effect: "waterEnergyDiscount", value: 1 },
  ];
  const { runtime, transport, dataDir } = await openRuntime(worldWith(tools, { toolMode: "equip" }));
  try {
    const player = runtime.state.players[PLAYER_KEYS.pubkey]!;
    player.tools = ["hoe", "watering-can"];
    player.equippedTool = "hoe";
    runtime.tick(100);
    assert.equal(transport.latestInterest().self.equippedTool, "hoe");
    assert.deepEqual(
      withoutCommandId(await runtime.handleCommand("sA", commandFor(runtime, "upgradeTool", { toolId: "copper-hoe" }))),
      { ok: true, result: { toolId: "copper-hoe", toolName: "Copper Hoe", fromToolId: "hoe", cost: 60 } },
    );
    assert.deepEqual(player.tools, ["watering-can", "copper-hoe"]);
    assert.equal(player.equippedTool, "copper-hoe");
    runtime.tick(100);
    const interest = transport.latestInterest();
    assert.equal(interest.self.equippedTool, "copper-hoe");
    assert.deepEqual(interest.self.tools.map((tool: any) => tool.id), ["copper-hoe", "watering-can"]);
    assert.deepEqual(transport.events("tool:upgraded").at(-1)?.data?.toolId, "copper-hoe");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});
