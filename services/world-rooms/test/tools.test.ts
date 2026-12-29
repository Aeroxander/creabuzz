import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createPlayerSessionProofEvent,
  createPortalTicket,
  generateServerKeypair,
  serverKeypairFromHex,
  type CommandEnvelope,
  type JsonValue,
  type ServerKeypair,
} from "@creaton/game-framework";
import type { CommandResult, FeatureContext } from "@creaton/game-world-sdk";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  MAX_PLAYER_TOOLS,
  MAX_QUEST_REWARD_TOOLS,
  MAX_TOOL_DISCOUNT,
  MAX_TOOL_HARVEST_BONUS,
  MAX_TOOL_ID_LENGTH,
  MAX_TOOL_NAME_LENGTH,
  MAX_TOOL_USES,
  MAX_TOOLS,
  MIN_TOOL_HARVEST_BONUS,
  MIN_TOOL_USES,
  MIN_TOOLS,
  SUPPORTED_TOOL_EFFECTS,
  resolveHostConfig,
  type NpcDefinition,
  type NpcDialogueTreeDefinition,
  type NpcQuestRewardDefinition,
  type ResolvedToolDefinition,
  type ToolDefinition,
  type ToolEffect,
  type ToolMode,
  type WorldDefinition,
  type WorldHostConfig,
} from "@creaton/game-mmorpg";
import {
  createGardenModule,
  NOT_ENOUGH_ENERGY_CODE,
  NOT_ENOUGH_ENERGY_ERROR,
  type GardenOptions,
} from "@creaton/game-mmorpg";
import {
  manifestForWorld,
  WorldRuntime,
  type InterestPayload,
  type RuntimeModeration,
  type SessionTransport,
} from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";
import {
  emptyWorldSave,
  ensureStoredPlayer,
  getStoredQuestStatus,
  setStoredQuestStatus,
  softStateOf,
  validateWorldSave,
  type WorldSave,
} from "@creaton/game-mmorpg";

const HOST_KEYS = serverKeypairFromHex("66".repeat(32));
const PLAYER_A_KEYS = serverKeypairFromHex("11".repeat(32));
const PLAYER_B_KEYS = serverKeypairFromHex("22".repeat(32));
const PLAYER_A = PLAYER_A_KEYS.pubkey;
const PLAYER_B = PLAYER_B_KEYS.pubkey;
const OWNER = "a".repeat(64);
const OTHER = "b".repeat(64);
const RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  interest: { enterRadius: 100, exitRadius: 110, cellSize: 20 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};
const START_MS = 1_700_000_000_000;

const DEMO_TOOLS: ToolDefinition[] = [
  { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 },
  { id: "watering-can", name: "Watering Can", effect: "waterEnergyDiscount", value: 1 },
  { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
];

const DEMO_GARDEN_TOOLS: ToolDefinition[] = [
  ...DEMO_TOOLS,
  {
    id: "copper-hoe",
    name: "Copper Hoe",
    effect: "plantEnergyDiscount",
    value: 2,
    upgradeFrom: "hoe",
    upgradeCost: 60,
  },
  {
    id: "copper-watering-can",
    name: "Copper Watering Can",
    effect: "waterEnergyDiscount",
    value: 2,
    upgradeFrom: "watering-can",
    upgradeCost: 80,
  },
  {
    id: "copper-sickle",
    name: "Copper Sickle",
    effect: "harvestBonus",
    value: 2,
    upgradeFrom: "sickle",
    upgradeCost: 100,
  },
];

const QUEST_POSE = { x: 0.5, z: 0.5 };

function questTree(questId: string): NpcDialogueTreeDefinition {
  return {
    start: "greet",
    nodes: [
      {
        id: "greet",
        text: "TOOL_MARKER Something I can help with?",
        choices: [
          { id: "accept", label: "I'll take the errand.", next: "accepted", acceptQuest: questId },
          { id: "handin", label: "Here is your turnip.", next: "thanks", completeQuest: questId },
          { id: "leave", label: "Not now.", next: "farewell" },
        ],
      },
      { id: "accepted", text: "TOOL_MARKER Bring one turnip, please.", choices: [] },
      { id: "thanks", text: "TOOL_MARKER Wonderful! Take this.", choices: [] },
      { id: "farewell", text: "TOOL_MARKER Farewell.", choices: [] },
    ],
  };
}

function questNpc(
  id: string,
  questId: string,
  reward: NpcQuestRewardDefinition,
  pose: { x: number; z: number } = QUEST_POSE,
): NpcDefinition {
  return {
    id,
    name: id,
    kind: "elder",
    route: [{ ...pose }],
    quests: [{ id: questId, title: questId, need: { item: "turnip", count: 1 }, reward }],
    dialogueTree: questTree(questId),
  };
}

// ---------------------------------------------------------------------------
// Config helpers
// ---------------------------------------------------------------------------

function resolveWorlds(worlds: WorldDefinition[]) {
  return resolveHostConfig({
    serverId: "tools-config-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-tools-config-unused",
    keypair: HOST_KEYS,
    ruleset: { rules: RULES },
    worlds,
  }).worlds;
}

function toolWorld(
  tools: unknown,
  kind: "plaza" | "garden" = "plaza",
  overrides: Partial<WorldDefinition> = {},
): WorldDefinition {
  return {
    worldId: "plaza",
    name: "Plaza",
    kind,
    playerCapacity: 8,
    ...(tools === undefined ? {} : { tools: tools as ToolDefinition[] }),
    ...overrides,
  };
}

function assertToolsRejected(tools: unknown, pattern: RegExp, message: string): void {
  assert.throws(() => resolveWorlds([toolWorld(tools)]), pattern, message);
}

function worldWithRawReward(options: {
  tools?: unknown;
  reward: Record<string, unknown>;
  kind?: "plaza" | "garden";
  energy?: GardenOptions["energy"];
}): WorldDefinition {
  const world: Record<string, unknown> = {
    worldId: "plaza",
    name: "Plaza",
    kind: options.kind ?? "plaza",
    playerCapacity: 8,
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    ...(options.energy === undefined ? {} : { garden: { energy: options.energy } }),
    npcs: [
      {
        id: "bram",
        name: "Bram",
        route: [{ ...QUEST_POSE }],
        quests: [
          {
            id: "errand",
            title: "Errand",
            need: { item: "turnip", count: 1 },
            reward: options.reward,
          },
        ],
        dialogueTree: questTree("errand"),
      },
    ],
  };
  return world as unknown as WorldDefinition;
}

function assertRewardRejected(
  options: { tools?: unknown; reward: Record<string, unknown> },
  pattern: RegExp,
  message: string,
): void {
  assert.throws(() => resolveWorlds([worldWithRawReward(options)]), pattern, message);
}

// ---------------------------------------------------------------------------
// Runtime helpers
// ---------------------------------------------------------------------------

interface Clock {
  nowMs: number;
  advance(ms: number): void;
  seconds(): number;
}

function makeClock(startMs = START_MS): Clock {
  return {
    nowMs: startMs,
    advance(ms: number): void {
      this.nowMs += ms;
    },
    seconds(): number {
      return this.nowMs / 1000;
    },
  };
}

class MockTransport implements SessionTransport {
  readonly messages: Array<{ type: string; payload: any }> = [];
  send(type: "world:interest" | "world:event", payload: unknown): void {
    this.messages.push({ type, payload });
  }
  latestInterest(): InterestPayload {
    const found = [...this.messages].reverse().find((message) => message.type === "world:interest");
    assert.ok(found, "expected a world:interest message");
    return found.payload as InterestPayload;
  }
  events(type?: string): any[] {
    return this.messages
      .filter((message) => message.type === "world:event")
      .map((message) => message.payload)
      .filter((event) => type === undefined || event.type === type);
  }
  latestEvent(type: string): any {
    const events = this.events(type);
    return events[events.length - 1];
  }
  countEvents(type: string): number {
    return this.events(type).length;
  }
}

function energyOptions(overrides: Partial<GardenOptions> = {}): GardenOptions {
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
    energy: { max: 20, starting: 20, plantCost: 4, waterCost: 2, harvestCost: 3, regenPerSecond: 0 },
    ...overrides,
  };
}

function energyFreeOptions(overrides: Partial<GardenOptions> = {}): GardenOptions {
  const options = energyOptions(overrides);
  delete options.energy;
  return options;
}

function gardenWorld(overrides: Partial<WorldDefinition> = {}): WorldDefinition {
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
      energy: { max: 10, starting: 10, plantCost: 4, waterCost: 2, harvestCost: 3, regenPerSecond: 0 },
    },
    ...overrides,
  };
}

function questWorld(options: {
  tools?: ToolDefinition[];
  npcs?: NpcDefinition[];
  overrides?: Partial<WorldDefinition>;
} = {}): WorldDefinition {
  const npcs =
    options.npcs ?? [questNpc("bram", "errand", { items: { carrot: 1 }, tools: ["hoe"] })];
  return {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    garden: {
      growSeconds: 0,
      plots: [{ plotId: "plot-1", x: 0, z: 0, width: 5, depth: 5 }],
      energy: { max: 20, starting: 20, plantCost: 4, waterCost: 2, harvestCost: 3, regenPerSecond: 0 },
    },
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    npcs,
    ...options.overrides,
  };
}

async function openRuntime(
  dataDir: string,
  world: WorldDefinition,
  clock: Clock,
  moderation?: RuntimeModeration,
): Promise<WorldRuntime> {
  const config = resolveHostConfig({
    serverId: "tools-host",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: generateServerKeypair(),
    ruleset: { gameId: "tools-runtime-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: [world],
  });
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld, clock.seconds());
  return WorldRuntime.create({
    world: resolvedWorld,
    config,
    manifest,
    now: () => clock.nowMs,
    ...(moderation === undefined ? {} : { moderation }),
  });
}

async function makeRuntime(label: string, world: WorldDefinition, clock = makeClock(), moderation?: RuntimeModeration) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-tools-${label}-`));
  const runtime = await openRuntime(dataDir, world, clock, moderation);
  return { runtime, dataDir, clock };
}

let authCounter = 0;

async function join(
  runtime: WorldRuntime,
  sessionId: string,
  transport: SessionTransport,
  keys: ServerKeypair,
  clock: Clock,
  name: string,
): Promise<void> {
  authCounter += 1;
  const now = Math.floor(clock.nowMs / 1000);
  const auth = createPlayerSessionProofEvent(
    {
      purpose: "join",
      playerPubkey: keys.pubkey,
      serverId: runtime.config.serverId,
      worldId: runtime.world.worldId,
      shardId: runtime.world.shardId,
      nonce: `tools-auth-${authCounter}`,
      issuedAt: now,
      expiresAt: now + 120,
    },
    keys.secretKey,
    { now },
  );
  const joined = await runtime.joinSession(sessionId, transport, { pubkey: keys.pubkey, name, auth });
  assert.equal(joined.ok, true, `join failed: ${JSON.stringify(joined)}`);
}

let commandCounter = 0;

function commandFor(
  runtime: WorldRuntime,
  playerPubkey: string,
  type: string,
  payload: JsonValue,
  clock: Clock,
): CommandEnvelope {
  commandCounter += 1;
  return {
    protocolVersion: "creaton-game-world/0.1",
    commandId: `tools-cmd-${commandCounter}`,
    playerPubkey,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type,
    payload,
    issuedAt: Math.floor(clock.nowMs / 1000),
  };
}

async function equipAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  payload: JsonValue,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  return runtime.handleCommand(sessionId, commandFor(runtime, playerPubkey, "equipTool", payload, clock));
}

async function talkAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  npcId: string,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  return runtime.handleCommand(sessionId, commandFor(runtime, playerPubkey, "talk", { npcId }, clock));
}

async function talkChoiceAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  npcId: string,
  choiceId: unknown,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  return runtime.handleCommand(
    sessionId,
    commandFor(runtime, playerPubkey, "talk", { npcId, choiceId } as unknown as JsonValue, clock),
  );
}

function failureOf(result: CommandResult): { code?: string; error: string } {
  if (result.ok) throw new Error(`expected a failed command, got ${JSON.stringify(result)}`);
  return { code: result.code, error: result.error };
}

function successResultOf(result: CommandResult): JsonValue {
  if (!result.ok) throw new Error(`expected a successful command, got ${JSON.stringify(result)}`);
  return result.result;
}

async function acceptQuest(
  runtime: WorldRuntime,
  sessionId: string,
  keys: ServerKeypair,
  npcId: string,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  await talkAs(runtime, sessionId, keys.pubkey, npcId, clock);
  clock.advance(250);
  return talkChoiceAs(runtime, sessionId, keys.pubkey, npcId, "accept", clock);
}

async function completeQuest(
  runtime: WorldRuntime,
  sessionId: string,
  keys: ServerKeypair,
  npcId: string,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  await talkAs(runtime, sessionId, keys.pubkey, npcId, clock);
  clock.advance(250);
  return talkChoiceAs(runtime, sessionId, keys.pubkey, npcId, "handin", clock);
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

async function readExampleWorlds(): Promise<WorldDefinition[]> {
  const raw = JSON.parse(await readFile(new URL("../examples/local.json", import.meta.url), "utf8")) as Partial<WorldHostConfig>;
  assert.ok(Array.isArray(raw.worlds));
  return raw.worlds;
}

// ---------------------------------------------------------------------------
// Config: tools
// ---------------------------------------------------------------------------

test("tools config is optional, resolves the four effects, trims fields, drops unknown fields and works in both world kinds", () => {
  assert.equal(MIN_TOOLS, 1);
  assert.equal(MAX_TOOLS, 8);
  assert.equal(MAX_TOOL_ID_LENGTH, 32);
  assert.equal(MAX_TOOL_NAME_LENGTH, 40);
  assert.equal(MAX_TOOL_DISCOUNT, 10000);
  assert.equal(MIN_TOOL_HARVEST_BONUS, 1);
  assert.equal(MAX_TOOL_HARVEST_BONUS, 10);
  assert.equal(MAX_QUEST_REWARD_TOOLS, 8);
  assert.equal(MAX_PLAYER_TOOLS, 32);
  assert.deepEqual(SUPPORTED_TOOL_EFFECTS, [
    "plantEnergyDiscount",
    "waterEnergyDiscount",
    "harvestEnergyDiscount",
    "harvestBonus",
  ]);

  // Omitted (or explicitly undefined) tools keep the exact prior resolved shape.
  for (const tools of [undefined, undefined] as const) {
    const resolved = resolveWorlds([toolWorld(tools)])[0]!;
    assert.equal(Object.hasOwn(resolved, "tools"), false);
    assert.equal(resolved.tools, undefined);
  }

  const rawTools = [
    { id: " hoe ", name: " Hoe ", effect: "plantEnergyDiscount", value: 2, ignored: true },
    { id: "can", name: "Can", effect: "waterEnergyDiscount", value: 0.5 },
    { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 10 },
    { id: "scythe", name: "Scythe", effect: "harvestEnergyDiscount", value: 10000 },
  ];
  const expected: ResolvedToolDefinition[] = [
    { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 2 },
    { id: "can", name: "Can", effect: "waterEnergyDiscount", value: 0.5 },
    { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 10 },
    { id: "scythe", name: "Scythe", effect: "harvestEnergyDiscount", value: 10000 },
  ];

  // Tools are world-level, so both world kinds accept and normalize them.
  for (const kind of ["plaza", "garden"] as const) {
    const resolved = resolveWorlds([toolWorld(rawTools, kind)])[0]!;
    assert.deepEqual(resolved.tools, expected, `${kind} tools`);
    for (const tool of resolved.tools!) {
      assert.deepEqual(Object.keys(tool).sort(), ["effect", "id", "name", "value"]);
    }
  }
});

test("toolMode defaults to stack, accepts only exact stack/equip alongside tools and is always resolved", () => {
  const defaulted = resolveWorlds([gardenWorld({ tools: DEMO_TOOLS })])[0]!;
  assert.equal(defaulted.toolMode, "stack");
  assert.equal(
    resolveWorlds([gardenWorld({ tools: DEMO_TOOLS, toolMode: "stack" })])[0]!.toolMode,
    "stack",
  );
  assert.equal(
    resolveWorlds([gardenWorld({ tools: DEMO_TOOLS, toolMode: "equip" })])[0]!.toolMode,
    "equip",
  );
  // A tool-less world still resolves the default and keeps its prior shape.
  const bare = resolveWorlds([gardenWorld()])[0]!;
  assert.equal(bare.toolMode, "stack");
  assert.equal(Object.hasOwn(bare, "tools"), false);

  // Only the exact strings are accepted; no trimming, casing or coercion.
  const invalid: unknown[] = [" equip", "equip ", "Equip", "EQUIP", "Stack", "stacked", "", 7, null, true, {}];
  for (const toolMode of invalid) {
    assert.throws(
      () => resolveWorlds([gardenWorld({ tools: DEMO_TOOLS, toolMode: toolMode as ToolMode })]),
      /^Error: world-host: tools for garden toolMode must be "stack" or "equip"$/,
      `invalid toolMode ${JSON.stringify(toolMode)}`,
    );
    assert.throws(
      () => resolveWorlds([gardenWorld({ toolMode: toolMode as ToolMode })]),
      /^Error: world-host: tools for garden toolMode must be "stack" or "equip"$/,
      `invalid toolMode without tools ${JSON.stringify(toolMode)}`,
    );
  }
  for (const toolMode of ["stack", "equip"] as const) {
    assert.throws(
      () => resolveWorlds([gardenWorld({ toolMode })]),
      /^Error: world-host: tools for garden toolMode requires configured tools$/,
      `toolMode without tools: ${toolMode}`,
    );
  }
});

test("tools config rejects malformed lists, entries, ids, names and duplicates with exact errors", () => {
  assertToolsRejected(null, /world-host: tools for plaza must be an array$/, "null tools");
  assertToolsRejected({}, /world-host: tools for plaza must be an array$/, "object tools");
  assertToolsRejected("hoe", /world-host: tools for plaza must be an array$/, "string tools");
  assertToolsRejected([], /world-host: tools for plaza must contain between 1 and 8 entries$/, "empty tools");
  assertToolsRejected(
    Array.from({ length: 9 }, (_, index) => ({
      id: `tool-${index}`,
      name: "Tool",
      effect: "harvestBonus",
      value: 1,
    })),
    /world-host: tools for plaza must contain between 1 and 8 entries$/,
    "nine tools",
  );
  assertToolsRejected([null], /world-host: tools for plaza\[0\] must be an object$/, "null entry");
  assertToolsRejected(["hoe"], /world-host: tools for plaza\[0\] must be an object$/, "string entry");

  const base = { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 };
  assertToolsRejected(
    [{ ...base, id: undefined }],
    /world-host: tools for plaza\[0\]\.id must be a non-empty string$/,
    "missing id",
  );
  assertToolsRejected(
    [{ ...base, id: 5 }],
    /world-host: tools for plaza\[0\]\.id must be a non-empty string$/,
    "number id",
  );
  assertToolsRejected(
    [{ ...base, id: "   " }],
    /world-host: tools for plaza\[0\]\.id must be a non-empty string$/,
    "blank id",
  );
  assertToolsRejected(
    [{ ...base, id: "i".repeat(MAX_TOOL_ID_LENGTH + 1) }],
    /world-host: tools for plaza\[0\]\.id must be at most 32 characters$/,
    "long id",
  );
  assertToolsRejected(
    [{ ...base, name: undefined }],
    /world-host: tools for plaza\[0\]\.name must be a non-empty string$/,
    "missing name",
  );
  assertToolsRejected(
    [{ ...base, name: "   " }],
    /world-host: tools for plaza\[0\]\.name must be a non-empty string$/,
    "blank name",
  );
  assertToolsRejected(
    [{ ...base, name: "n".repeat(MAX_TOOL_NAME_LENGTH + 1) }],
    /world-host: tools for plaza\[0\]\.name must be at most 40 characters$/,
    "long name",
  );
  assertToolsRejected(
    [base, { ...base, id: " hoe " }],
    /world-host: tools for plaza id "hoe" is duplicated$/,
    "duplicate id after trimming",
  );
});

test("tools config rejects unknown effects and out-of-range discount and harvest values with exact errors", () => {
  const base = { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 };
  assertToolsRejected(
    [{ ...base, effect: "speedBoost" }],
    /world-host: tools for plaza\[0\]\.effect must be one of plantEnergyDiscount, waterEnergyDiscount, harvestEnergyDiscount, harvestBonus$/,
    "unknown effect",
  );
  assertToolsRejected(
    [{ ...base, effect: undefined }],
    /world-host: tools for plaza\[0\]\.effect must be one of plantEnergyDiscount, waterEnergyDiscount, harvestEnergyDiscount, harvestBonus$/,
    "missing effect",
  );
  for (const value of [0, -1, 10001, "1", Number.NaN, Number.POSITIVE_INFINITY]) {
    assertToolsRejected(
      [{ ...base, value }],
      /world-host: tools for plaza\[0\]\.value must be a finite number greater than 0 and at most 10000$/,
      `discount value ${String(value)}`,
    );
  }
  for (const value of [0, 11, 1.5, "1", Number.NaN, Number.POSITIVE_INFINITY]) {
    assertToolsRejected(
      [{ ...base, effect: "harvestBonus", value }],
      /world-host: tools for plaza\[0\]\.value must be an integer between 1 and 10$/,
      `harvest bonus ${String(value)}`,
    );
  }
});

// ---------------------------------------------------------------------------
// Config: quest reward.tools
// ---------------------------------------------------------------------------

test("quest reward.tools resolves trimmed unique configured ids, supports tools-only rewards and stays absent when unconfigured", () => {
  const tools = DEMO_TOOLS as unknown;

  const resolved = resolveWorlds([
    worldWithRawReward({ tools, reward: { items: { carrot: 1 }, tools: [" hoe ", "sickle"] } }),
  ])[0]!;
  const withTools = resolved.npcs[0]!.quests![0]!.reward;
  assert.deepEqual(withTools, { items: { carrot: 1 }, energy: null, tools: ["hoe", "sickle"] });
  assert.deepEqual(Object.keys(withTools), ["items", "energy", "tools"]);

  const toolsOnly = resolveWorlds([
    worldWithRawReward({ tools, reward: { tools: ["hoe"] } }),
  ])[0]!.npcs[0]!.quests![0]!.reward;
  assert.deepEqual(toolsOnly, { items: {}, energy: null, tools: ["hoe"] });

  // An old item/energy reward keeps the exact resolved shape and keys.
  const old = resolveWorlds([
    worldWithRawReward({ tools, reward: { items: { carrot: 2 } } }),
  ])[0]!.npcs[0]!.quests![0]!.reward;
  assert.deepEqual(old, { items: { carrot: 2 }, energy: null });
  assert.deepEqual(Object.keys(old), ["items", "energy"]);
  assert.equal(Object.hasOwn(old, "tools"), false);

  // Tools are world-level, so a quest in a non-Garden world can grant them too.
  const plazaTools = resolveWorlds([
    worldWithRawReward({ tools, kind: "plaza", reward: { tools: ["sickle"] } }),
  ])[0]!.npcs[0]!.quests![0]!.reward;
  assert.deepEqual(plazaTools.tools, ["sickle"]);
});

test("quest reward.tools rejects malformed, duplicated, oversized and unknown ids and worlds without tools", () => {
  const tools = DEMO_TOOLS as unknown;
  const good = { tools, reward: { tools: ["hoe"] } };

  assertRewardRejected(
    { tools, reward: { tools: "hoe" } },
    /world-host: npc "bram" quests\[0\]\.reward\.tools must be an array when present$/,
    "string tools",
  );
  assertRewardRejected(
    { tools, reward: { tools: [] } },
    /world-host: npc "bram" quests\[0\]\.reward\.tools must contain between 1 and 8 entries$/,
    "empty tools",
  );
  assertRewardRejected(
    {
      tools,
      reward: { tools: ["hoe", "watering-can", "sickle", "hoe", "watering-can", "sickle", "hoe", "watering-can", "sickle"] },
    },
    /world-host: npc "bram" quests\[0\]\.reward\.tools must contain between 1 and 8 entries$/,
    "nine reward tools",
  );
  assertRewardRejected(
    { tools, reward: { tools: [1] } },
    /world-host: npc "bram" quests\[0\]\.reward\.tools\[0\] must be a non-empty string$/,
    "number tool id",
  );
  assertRewardRejected(
    { tools, reward: { tools: ["   "] } },
    /world-host: npc "bram" quests\[0\]\.reward\.tools\[0\] must be a non-empty string$/,
    "blank tool id",
  );
  assertRewardRejected(
    { tools, reward: { tools: ["i".repeat(MAX_TOOL_ID_LENGTH + 1)] } },
    /world-host: npc "bram" quests\[0\]\.reward\.tools\[0\] must be at most 32 characters$/,
    "long tool id",
  );
  assertRewardRejected(
    { tools, reward: { tools: ["hoe", " hoe "] } },
    /world-host: npc "bram" quests\[0\]\.reward\.tools id "hoe" is duplicated$/,
    "duplicate reward tool id",
  );
  assertRewardRejected(
    { tools, reward: { tools: ["spade"] } },
    /world-host: npc "bram" quests\[0\]\.reward\.tools\[0\] must name a configured tool, got "spade"$/,
    "unknown reward tool",
  );
  // A world without a tools config rejects the field outright, even when an
  // otherwise valid reward could have been tools-only.
  assertRewardRejected(
    { reward: { tools: ["hoe"] } },
    /world-host: npc "bram" quests\[0\]\.reward\.tools is only allowed when the world configures tools$/,
    "world without tools",
  );

  // The valid baseline resolves, proving the rejections above are about the field under test.
  assert.equal(resolveWorlds([worldWithRawReward(good)])[0]!.npcs[0]!.quests![0]!.reward.tools?.[0], "hoe");
});

// ---------------------------------------------------------------------------
// Player state
// ---------------------------------------------------------------------------

test("validateWorldSave accepts old saves without tools and rejects malformed owned tool lists", () => {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  ensureStoredPlayer(state, OWNER, "Owner", 100);
  assert.equal(validateWorldSave(state), true, "old save without tools");

  for (const [label, tools] of [
    ["empty list", []],
    ["one tool", ["hoe"]],
    ["several tools", ["sickle", "hoe"]],
    ["max entries", Array.from({ length: MAX_PLAYER_TOOLS }, (_, index) => `tool-${index}`)],
  ] as const) {
    const candidate = structuredClone(state);
    candidate.players[OWNER]!.tools = [...tools];
    assert.equal(validateWorldSave(candidate), true, label);
  }

  const invalid: Array<[string, unknown]> = [
    ["string", "hoe"],
    ["object", { hoe: true }],
    ["null", null],
    ["number", 1],
    ["too many entries", Array.from({ length: MAX_PLAYER_TOOLS + 1 }, (_, index) => `tool-${index}`)],
    ["number entry", [1]],
    ["null entry", [null]],
    ["empty entry", [""]],
    ["blank entry", ["   "]],
    ["long entry", ["i".repeat(MAX_TOOL_ID_LENGTH + 1)]],
    ["duplicate entry", ["hoe", "hoe"]],
    ["duplicate after trim", ["hoe", " hoe "]],
  ];
  for (const [label, tools] of invalid) {
    const candidate = structuredClone(state);
    (candidate.players[OWNER] as { tools?: unknown }).tools = tools;
    assert.equal(validateWorldSave(candidate), false, label);
  }

  // A saved list may contain ids the current config no longer offers; validation
  // is structural and leaves old saves loadable.
  const stale = structuredClone(state);
  stale.players[OWNER]!.tools = ["removed-tool"];
  assert.equal(validateWorldSave(stale), true, "stale but well-formed id");
});

test("validateWorldSave accepts old saves without equippedTool, validates present ids and soft state never carries it", () => {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  const owner = ensureStoredPlayer(state, OWNER, "Owner", 100);
  assert.equal(validateWorldSave(state), true, "old save without equippedTool");
  assert.equal(Object.hasOwn(emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10), "equippedTool"), false);

  for (const equippedTool of ["hoe", " hoe ", "i".repeat(MAX_TOOL_ID_LENGTH)]) {
    const candidate = structuredClone(state);
    candidate.players[OWNER]!.equippedTool = equippedTool;
    assert.equal(validateWorldSave(candidate), true, `valid equippedTool ${JSON.stringify(equippedTool)}`);
  }

  const invalid: Array<[string, unknown]> = [
    ["empty", ""],
    ["blank", "   "],
    ["too long", "i".repeat(MAX_TOOL_ID_LENGTH + 1)],
    ["number", 7],
    ["object", { id: "hoe" }],
    ["array", ["hoe"]],
    ["null", null],
    ["boolean", true],
  ];
  for (const [label, equippedTool] of invalid) {
    const candidate = structuredClone(state);
    (candidate.players[OWNER] as { equippedTool?: unknown }).equippedTool = equippedTool;
    assert.equal(validateWorldSave(candidate), false, `invalid equippedTool: ${label}`);
  }

  // Host-local selection, owned tools and quest state stay out of portable soft state.
  owner.tools = ["hoe"];
  owner.equippedTool = "hoe";
  owner.quests = { bram: { errand: "done" } };
  owner.energy = 2;
  assert.deepEqual(softStateOf(owner), { displayName: "Owner" });
  assert.equal("equippedTool" in softStateOf(owner), false);
});

test("owned tools persist in the world save across flush and restart, and old saves without tools still load", async () => {
  const clock = makeClock();
  const world = questWorld({ tools: DEMO_TOOLS });
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-tools-persist-"));
  try {
    let runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      await acceptQuest(runtime, "sA", PLAYER_A_KEYS, "bram", clock);
      runtime.state.players[PLAYER_A]!.inventory.turnip = 1;
      clock.advance(250);
      const result = await completeQuest(runtime, "sA", PLAYER_A_KEYS, "bram", clock);
      assert.equal(result.ok, true);
      assert.deepEqual(runtime.state.players[PLAYER_A]!.tools, ["hoe"]);
      await runtime.flush();
      const saved = JSON.parse(await readFile(runtime.storePath, "utf8")) as WorldSave;
      assert.deepEqual(saved.players[PLAYER_A]!.tools, ["hoe"]);
      assert.equal(
        Object.hasOwn(saved.players[PLAYER_A]!, "equippedTool"),
        false,
        "stack worlds never write equippedTool",
      );
      assert.equal(Object.hasOwn(saved, "tools"), false, "tools are never world-save top-level config");
    } finally {
      await runtime.dispose();
    }

    // Restart: the stored player's owned tools load unchanged and interest exposes them.
    runtime = await openRuntime(dataDir, world, clock);
    try {
      assert.deepEqual(runtime.state.players[PLAYER_A]!.tools, ["hoe"]);
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.deepEqual(a.latestInterest().self.tools, [
        { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 },
      ]);
    } finally {
      await runtime.dispose();
    }

    // A save written before tools existed carries no field and still validates
    // after a flush/restart cycle.
    const oldDir = await mkdtemp(path.join(tmpdir(), "creaton-tools-old-save-"));
    try {
      const oldWorld = questWorld({
        npcs: [questNpc("bram", "errand", { items: { carrot: 1 } })],
      });
      let oldRuntime = await openRuntime(oldDir, oldWorld, clock);
      try {
        const a = new MockTransport();
        await join(oldRuntime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
        await oldRuntime.flush();
      } finally {
        await oldRuntime.dispose();
      }
      oldRuntime = await openRuntime(oldDir, oldWorld, clock);
      try {
        assert.equal(Object.hasOwn(oldRuntime.state.players[PLAYER_A]!, "tools"), false);
        assert.equal(validateWorldSave(oldRuntime.state), true);
      } finally {
        await oldRuntime.dispose();
      }
    } finally {
      await rm(oldDir, { recursive: true, force: true });
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("soft exports and imports neither carry nor clear owned tools", async () => {
  const world = questWorld({ tools: DEMO_TOOLS });
  const source = await makeRuntime("export-source", world);
  const target = await makeRuntime("export-target", world);
  const fresh = await makeRuntime("export-fresh", world);
  try {
    const a = new MockTransport();
    await join(source.runtime, "sA", a, PLAYER_A_KEYS, source.clock, "Ada");
    await acceptQuest(source.runtime, "sA", PLAYER_A_KEYS, "bram", source.clock);
    source.runtime.state.players[PLAYER_A]!.inventory.turnip = 1;
    source.clock.advance(250);
    assert.equal((await completeQuest(source.runtime, "sA", PLAYER_A_KEYS, "bram", source.clock)).ok, true);
    assert.deepEqual(source.runtime.state.players[PLAYER_A]!.tools, ["hoe"]);

    const envelope = source.runtime.createPlayerExport(PLAYER_A);
    const keys = envelope.payload.entries.map((entry) => entry.key);
    assert.equal(keys.some((key) => /tool/i.test(key)), false, "exports never include owned tools");
    assert.equal(JSON.stringify(envelope).includes('"hoe"'), false, "export payload never names a tool id");
    assert.equal(Object.keys(softStateOf(source.runtime.state.players[PLAYER_A]!)).some((key) => /tool/i.test(key)), false);

    // A target that already owns a tool keeps it across a merge import.
    const targetPlayer = ensureStoredPlayer(target.runtime.state, PLAYER_A, "Ada", 100);
    targetPlayer.tools = ["watering-can"];
    target.clock.advance(1000);
    fresh.clock.advance(1000);
    const merged = target.runtime.importSoft({
      envelope,
      mode: "merge",
      sourceManifest: source.runtime.manifest,
      now: target.clock.seconds(),
    });
    assert.equal(merged.ok, true, JSON.stringify(merged));
    assert.deepEqual(target.runtime.state.players[PLAYER_A]!.tools, ["watering-can"]);
    assert.equal(target.runtime.state.players[PLAYER_A]!.inventory.carrot, 1);

    // A new-character import creates no owned-tool list at all.
    const created = fresh.runtime.importSoft({
      envelope: source.runtime.createPlayerExport(PLAYER_A),
      mode: "new-character",
      sourceManifest: source.runtime.manifest,
      now: fresh.clock.seconds(),
    });
    assert.equal(created.ok, true, JSON.stringify(created));
    assert.equal(Object.hasOwn(fresh.runtime.state.players[PLAYER_A]!, "tools"), false);
  } finally {
    await source.runtime.dispose();
    await target.runtime.dispose();
    await fresh.runtime.dispose();
    await rm(source.dataDir, { recursive: true, force: true });
    await rm(target.dataDir, { recursive: true, force: true });
    await rm(fresh.dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Quest completion grants and interest
// ---------------------------------------------------------------------------

test("completing quests unlocks tools in grant order, exposes them in world config order, deduplicates and keeps result/event shapes", async () => {
  // World config order (hoe, watering-can, sickle) differs from the grant order
  // of the first quest (sickle, hoe) so interest order is proven to be config order.
  const world = questWorld({
    tools: DEMO_TOOLS,
    npcs: [
      questNpc("bram", "errand-one", { items: { carrot: 1 }, tools: ["sickle", "hoe"] }, { x: 0.5, z: 0.5 }),
      questNpc("oracle", "errand-two", { tools: ["hoe"] }, { x: -0.5, z: 0.5 }),
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("grant-order", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.tools, [], "configured world exposes an empty list before unlocking");

    await acceptQuest(runtime, "sA", PLAYER_A_KEYS, "bram", clock);
    assert.equal(Object.hasOwn(runtime.state.players[PLAYER_A]!, "tools"), false, "accept grants nothing");

    runtime.state.players[PLAYER_A]!.inventory.turnip = 1;
    clock.advance(250);
    const first = await completeQuest(runtime, "sA", PLAYER_A_KEYS, "bram", clock);
    assert.equal(first.ok, true);
    assert.deepEqual(runtime.state.players[PLAYER_A]!.tools, ["sickle", "hoe"], "grant order is preserved");
    assert.equal(
      Object.hasOwn(runtime.state.players[PLAYER_A]!, "equippedTool"),
      false,
      "stack mode never records an equipped tool on grant",
    );
    runtime.tick(100);
    assert.deepEqual(
      a.latestInterest().self.tools?.map((tool) => tool.id),
      ["hoe", "sickle"],
      "interest lists owned tools in world config order",
    );
    assert.deepEqual(a.latestInterest().self.tools, [
      { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 },
      { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
    ]);
    assert.equal(a.latestInterest().self.equippedTool, null, "stack mode exposes equippedTool as null");
    assert.deepEqual((successResultOf(first) as Record<string, unknown>).quest, {
      npcId: "bram",
      questId: "errand-one",
      status: "completed",
    });
    assert.equal(Object.hasOwn(successResultOf(first) as object, "tools"), false);
    const firstEvent = a.latestEvent("quest");
    assert.deepEqual(firstEvent, {
      type: "quest",
      data: {
        from: PLAYER_A,
        name: "Ada",
        npcId: "bram",
        questId: "errand-one",
        title: "errand-one",
        status: "completed",
        at: clock.seconds(),
      },
    });
    // A second quest grants a tool the player already owns; no duplicate and no
    // extra event beyond the ordinary completion event.
    clock.advance(250);
    await acceptQuest(runtime, "sA", PLAYER_A_KEYS, "oracle", clock);
    runtime.state.players[PLAYER_A]!.inventory.turnip = 1;
    const eventCountBeforeSecondCompletion = a.countEvents("quest");
    clock.advance(250);
    const second = await completeQuest(runtime, "sA", PLAYER_A_KEYS, "oracle", clock);
    assert.equal(second.ok, true);
    assert.deepEqual(runtime.state.players[PLAYER_A]!.tools, ["sickle", "hoe"], "duplicate grants are no-ops");
    assert.equal(
      a.countEvents("quest"),
      eventCountBeforeSecondCompletion + 1,
      "only the ordinary completion quest event is emitted",
    );
    runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.tools?.map((tool) => tool.id), ["hoe", "sickle"]);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("tools grant only to the completing player and only after a successful hand-in", async () => {
  const world = questWorld({ tools: DEMO_TOOLS });
  const { runtime, dataDir, clock } = await makeRuntime("grant-failures", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const playerA = runtime.state.players[PLAYER_A]!;
    const playerB = runtime.state.players[PLAYER_B]!;

    await acceptQuest(runtime, "sA", PLAYER_A_KEYS, "bram", clock);
    assert.equal(Object.hasOwn(playerA, "tools"), false, "accepting does not grant tools");
    assert.equal(Object.hasOwn(playerB, "tools"), false, "another player's accept grants nothing");

    // Hand-in without the required turnip fails and grants nothing.
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "bram", clock);
    clock.advance(250);
    const notReady = await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "handin", clock);
    assert.deepEqual(failureOf(notReady), {
      code: "quest_not_ready",
      error: "You don't have everything for that errand yet.",
    });
    assert.equal(Object.hasOwn(playerA, "tools"), false);
    assert.equal(getStoredQuestStatus(playerA, "bram", "errand"), "active");

    // With the item but inside the talk cooldown, the hand-in is refused and
    // still does not grant or consume anything.
    playerA.inventory.turnip = 1;
    await talkAs(runtime, "sA", PLAYER_A, "bram", clock);
    const rateLimited = await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "handin", clock);
    assert.deepEqual(failureOf(rateLimited), {
      code: "talk_rate_limited",
      error: "Slow down a little before talking again.",
    });
    assert.equal(Object.hasOwn(playerA, "tools"), false);
    assert.equal(playerA.inventory.turnip, 1);
    assert.equal(getStoredQuestStatus(playerA, "bram", "errand"), "active");

    // After the cooldown the same hand-in succeeds and grants only to Ada.
    clock.advance(250);
    const completed = await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "handin", clock);
    assert.equal(completed.ok, true);
    assert.deepEqual(playerA.tools, ["hoe"]);
    assert.equal(Object.hasOwn(playerB, "tools"), false, "Bob never completed the errand");
    runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.tools?.map((tool) => tool.id), ["hoe"]);
    assert.deepEqual(b.latestInterest().self.tools, []);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("interest self.tools is present only for tool-configured worlds, ignores removed config ids and is empty before any unlock", async () => {
  // A configured world exposes `tools`, including an empty list, and ignores an
  // owned id that is no longer in the current tool config.
  const configured = await makeRuntime(
    "interest-configured",
    gardenWorld({ tools: [DEMO_TOOLS[0]!, DEMO_TOOLS[2]!] }),
  );
  try {
    const a = new MockTransport();
    await join(configured.runtime, "sA", a, PLAYER_A_KEYS, configured.clock, "Ada");
    const player = configured.runtime.state.players[PLAYER_A]!;
    player.tools = ["removed-tool"];
    configured.runtime.tick(100);
    const self = a.latestInterest().self;
    assert.equal(Object.hasOwn(self, "tools"), true);
    assert.deepEqual(self.tools, []);

    // An owned configured tool appears in config order; a second stale id stays ignored.
    player.tools = ["removed-tool", "sickle", "hoe"];
    configured.runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.tools?.map((tool) => tool.id), ["hoe", "sickle"]);
  } finally {
    await configured.runtime.dispose();
    await rm(configured.dataDir, { recursive: true, force: true });
  }

  // A world without a tools config keeps the exact prior self shape, even when
  // the stored player carries an old tool id.
  const unconfigured = await makeRuntime("interest-unconfigured", gardenWorld());
  try {
    const a = new MockTransport();
    await join(unconfigured.runtime, "sA", a, PLAYER_A_KEYS, unconfigured.clock, "Ada");
    unconfigured.runtime.state.players[PLAYER_A]!.tools = ["hoe"];
    unconfigured.runtime.tick(100);
    const self = a.latestInterest().self;
    assert.equal(Object.hasOwn(self, "tools"), false);
    assert.equal(self.tools, undefined);
    assert.equal(Object.hasOwn(self, "equippedTool"), false, "no tools config keeps the prior self shape");
    assert.equal(self.equippedTool, undefined);
  } finally {
    await unconfigured.runtime.dispose();
    await rm(unconfigured.dataDir, { recursive: true, force: true });
  }
});

test("GET /worlds exposes resolved tools or null while manifests and world saves stay tools-free", async () => {
  const port = await freePort();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-tools-worlds-"));
  const host = await createWorldHost({
    serverId: "tools-worlds",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair: generateServerKeypair(),
    ruleset: { gameId: "tools-worlds", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [
      toolWorld(DEMO_TOOLS, "plaza"),
      questWorld({ tools: DEMO_TOOLS }),
    ],
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { worlds: any[] };
    const plaza = body.worlds.find((world) => world.worldId === "plaza");
    const garden = body.worlds.find((world) => world.worldId === "garden");
    assert.deepEqual(plaza.tools, DEMO_TOOLS);
    assert.deepEqual(garden.tools, DEMO_TOOLS);

    // A world entry without tools reports null; manifests and saves never carry
    // the tool config or an owned-tool list at their top level.
    for (const runtime of host.runtimes.values()) {
      assert.equal(JSON.stringify(runtime.manifest).includes('"tools"'), false, `${runtime.world.worldId}: manifest`);
      assert.equal(Object.hasOwn(runtime.state, "tools"), false, `${runtime.world.worldId}: save`);
      assert.equal(runtime.world.tools?.length, 3);
    }
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }

  // No tools configured: /worlds carries null for that world.
  const barePort = await freePort();
  const bareDir = await mkdtemp(path.join(tmpdir(), "creaton-tools-worlds-null-"));
  const bareHost = await createWorldHost({
    serverId: "tools-worlds-null",
    url: `http://127.0.0.1:${barePort}`,
    dataDir: bareDir,
    keypair: generateServerKeypair(),
    ruleset: { gameId: "tools-worlds-null", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${barePort}`],
    worlds: [gardenWorld()],
  });
  try {
    await bareHost.listen(barePort, "127.0.0.1");
    const body = (await (await fetch(`http://127.0.0.1:${barePort}/worlds`)).json()) as { worlds: any[] };
    assert.equal(body.worlds[0].tools, null);
  } finally {
    await bareHost.shutdown();
    await rm(bareDir, { recursive: true, force: true });
  }
});

test("GET /worlds adds resolved toolMode only for tool-configured worlds and manifests/saves stay mode-free", async () => {
  const port = await freePort();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-tools-worlds-mode-"));
  const host = await createWorldHost({
    serverId: "tools-worlds-mode",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair: generateServerKeypair(),
    ruleset: { gameId: "tools-worlds-mode", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [
      questWorld({ tools: DEMO_TOOLS, overrides: { toolMode: "equip" } }),
      questWorld({ tools: DEMO_TOOLS, overrides: { worldId: "stack-garden", toolMode: "stack" } }),
      gardenWorld({ worldId: "bare-garden" }),
    ],
  });
  try {
    await host.listen(port, "127.0.0.1");
    const body = (await (await fetch(`http://127.0.0.1:${port}/worlds`)).json()) as { worlds: any[] };
    const equip = body.worlds.find((world) => world.worldId === "garden");
    const stack = body.worlds.find((world) => world.worldId === "stack-garden");
    const bare = body.worlds.find((world) => world.worldId === "bare-garden");
    assert.equal(equip.toolMode, "equip");
    assert.equal(stack.toolMode, "stack");
    assert.equal(bare.tools, null);
    assert.equal(Object.hasOwn(bare, "toolMode"), false, "tool-less world keeps its prior /worlds shape");
    assert.deepEqual(equip.tools, DEMO_TOOLS);
    assert.deepEqual(stack.tools, DEMO_TOOLS);

    // toolMode is host config convenience only: neither manifests nor saves carry it.
    for (const runtime of host.runtimes.values()) {
      assert.equal(JSON.stringify(runtime.manifest).includes('"toolMode"'), false, `${runtime.world.worldId}: manifest`);
      assert.equal(Object.hasOwn(runtime.state, "toolMode"), false, `${runtime.world.worldId}: save`);
      assert.equal(Object.hasOwn(runtime.state, "equippedTool"), false, `${runtime.world.worldId}: save`);
    }
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Garden effects
// ---------------------------------------------------------------------------

function gardenFixture(options: GardenOptions, tools?: readonly ToolDefinition[], toolMode: ToolMode = "stack") {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  for (const [pubkey, name] of [
    [OWNER, "Owner"],
    [OTHER, "Other"],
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
  const module = createGardenModule(options, undefined, tools, toolMode);
  const send = async (
    type: string,
    payload: JsonValue,
    player = OWNER,
  ): Promise<CommandResult & { code?: string } | undefined> => {
    context.now = now;
    return module.onCommand!(context, {
      protocolVersion: "creaton-game-world/0.1",
      commandId: `tools-garden-${type}-${Math.random()}`,
      playerPubkey: player,
      worldId: "garden",
      shardId: "main",
      rulesetHash: "r".repeat(64),
      type,
      payload,
      issuedAt: 1,
    });
  };
  return {
    state,
    events,
    send,
    setNow: (value: number) => {
      now = value;
    },
  };
}

const DISCOUNT_TOOLS: ToolDefinition[] = [
  { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 },
  { id: "spade", name: "Spade", effect: "plantEnergyDiscount", value: 2 },
  { id: "free-hoe", name: "Free Hoe", effect: "plantEnergyDiscount", value: 10 },
  { id: "can", name: "Can", effect: "waterEnergyDiscount", value: 1 },
  { id: "big-can", name: "Big Can", effect: "waterEnergyDiscount", value: 10 },
  { id: "scythe", name: "Scythe", effect: "harvestEnergyDiscount", value: 1 },
  { id: "big-scythe", name: "Big Scythe", effect: "harvestEnergyDiscount", value: 10 },
];

test("plant, water and harvest discounts are flat, cumulative across owned tools and clamp at zero", async () => {
  const { state, send } = gardenFixture(energyOptions(), DISCOUNT_TOOLS);
  const owner = state.players[OWNER]!;
  const other = state.players[OTHER]!;

  // Two plant discounts stack (1 + 2 = 3 off a 4-cost plant); water and harvest
  // each use only their matching effect.
  owner.tools = ["hoe", "spade", "can", "scythe"];
  owner.energy = 20;
  assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
  assert.equal(owner.energy, 20, "claim is free");
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
  assert.equal(owner.energy, 19, "plant 4 - (1 + 2) = 1");
  assert.equal((await send("water", { plotId: "plot-1" }))?.ok, true);
  assert.equal(owner.energy, 18, "water 2 - 1 = 1");
  assert.equal((await send("harvest", { plotId: "plot-1" }))?.ok, true);
  assert.equal(owner.energy, 16, "harvest 3 - 1 = 2");
  assert.equal(owner.inventory.turnip, 1);

  // Discounts larger than the base cost clamp the effective cost at zero, not negative.
  other.tools = ["free-hoe", "big-can", "big-scythe"];
  other.energy = 20;
  assert.equal((await send("claim", { plotId: "plot-2" }, OTHER))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-2", crop: "turnip" }, OTHER))?.ok, true);
  assert.equal(other.energy, 20, "plant cost clamps to 0");
  assert.equal((await send("water", { plotId: "plot-2" }, OTHER))?.ok, true);
  assert.equal(other.energy, 20, "water cost clamps to 0");
  assert.equal((await send("harvest", { plotId: "plot-2" }, OTHER))?.ok, true);
  assert.equal(other.energy, 20, "harvest cost clamps to 0");
});

test("not_enough_energy uses the reduced cost and interact charges discounted costs once", async () => {
  // Direct plant: base 4 minus discounts 1 + 2 = effective cost 1.
  {
    const { state, send } = gardenFixture(energyOptions(), DISCOUNT_TOOLS);
    const owner = state.players[OWNER]!;
    owner.tools = ["hoe", "spade"];
    assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
    owner.energy = 0;
    const before = structuredClone(state);
    assert.deepEqual(await send("plant", { plotId: "plot-1", crop: "turnip" }), {
      ok: false,
      error: NOT_ENOUGH_ENERGY_ERROR,
      code: NOT_ENOUGH_ENERGY_CODE,
    });
    assert.deepEqual(state, before, "failed plant mutates nothing");
    owner.energy = 1;
    assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
    assert.equal(owner.energy, 0, "exactly the reduced cost is enough");
  }

  // Interact delegates to the same handlers, so each step is charged its
  // discounted cost once rather than the base cost or twice.
  {
    const { state, send } = gardenFixture(energyOptions(), DISCOUNT_TOOLS);
    const owner = state.players[OWNER]!;
    owner.tools = ["hoe", "spade", "can", "scythe"];
    owner.energy = 10;
    owner.x = 0;
    owner.z = 0;
    for (const [action, expectedEnergy] of [
      ["claim", 10],
      ["plant", 9],
      ["water", 8],
      ["harvest", 6],
    ] as const) {
      const result = await send("interact", {});
      assert.equal(result?.ok, true, action);
      if (result?.ok) assert.equal((result.result as { action?: string }).action, action);
      assert.equal(owner.energy, expectedEnergy, `${action} energy`);
    }
    assert.equal(owner.inventory.turnip, 1);
  }
});

test("energy-disabled worlds ignore discounts, still apply harvest bonuses and never initialize energy", async () => {
  const tools: ToolDefinition[] = [
    { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 },
    { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
  ];
  const { state, send, events } = gardenFixture(energyFreeOptions(), tools);
  const owner = state.players[OWNER]!;
  owner.tools = ["hoe", "sickle"];
  owner.energy = 7;

  assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
  assert.equal((await send("water", { plotId: "plot-1" }))?.ok, true);
  const harvested = await send("harvest", { plotId: "plot-1" });
  assert.equal(harvested?.ok, true);
  if (harvested?.ok) {
    assert.deepEqual(harvested.result, { plotId: "plot-1", crop: "turnip", count: 2 });
  }
  // Energy is disabled: the discount is harmless and energy is never touched.
  assert.equal(owner.energy, 7);
  assert.equal(owner.inventory.turnip, 2, "1 base + 1 sickle bonus");
  assert.equal(
    (events.filter((event) => event.type === "garden:harvested").at(-1)?.data as { count?: number } | undefined)?.count,
    2,
  );

  // The same bonus applies through interact without energy.
  const interacted = gardenFixture(energyFreeOptions(), tools);
  const interactOwner = interacted.state.players[OWNER]!;
  interactOwner.tools = ["sickle"];
  interactOwner.x = 0;
  interactOwner.z = 0;
  assert.equal((await interacted.send("interact", {}))?.ok, true);
  assert.equal((await interacted.send("interact", {}))?.ok, true);
  assert.equal((await interacted.send("interact", {}))?.ok, true);
  const last = await interacted.send("interact", {});
  assert.equal(last?.ok, true);
  if (last?.ok) {
    assert.deepEqual(last.result, { action: "harvest", plotId: "plot-1", crop: "turnip", count: 2 });
  }
  assert.equal(interactOwner.inventory.turnip, 2);
  assert.equal(Object.hasOwn(interactOwner, "energy"), false);
});

test("harvest bonuses stack with the seasonal bonus for direct and interact harvests and report the total", async () => {
  const tools: ToolDefinition[] = [
    { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
    { id: "great-sickle", name: "Great Sickle", effect: "harvestBonus", value: 2 },
  ];
  const seasons: GardenOptions["seasons"] = {
    lengthSeconds: 60,
    cycle: [{ id: "spring", name: "Spring", crop: "turnip", growthMultiplier: 1 }],
  };
  assert.ok(seasons);

  // Direct: 1 base + 1 season + (1 + 2) tools = 5.
  {
    const { state, send, events, setNow } = gardenFixture(energyOptions({ seasons }), tools);
    const owner = state.players[OWNER]!;
    owner.tools = ["sickle", "great-sickle"];
    setNow(100);
    assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
    assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
    assert.equal((await send("water", { plotId: "plot-1" }))?.ok, true);
    const harvested = await send("harvest", { plotId: "plot-1" });
    assert.equal(harvested?.ok, true);
    if (harvested?.ok) {
      assert.deepEqual(harvested.result, { plotId: "plot-1", crop: "turnip", count: 5 });
    }
    assert.equal(owner.inventory.turnip, 5);
    assert.deepEqual(events.filter((event) => event.type === "garden:harvested").at(-1)?.data, {
      plotId: "plot-1",
      crop: "turnip",
      count: 5,
      from: OWNER,
    });
  }

  // Interact: same total through the delegated harvest.
  {
    const { state, send, events, setNow } = gardenFixture(energyOptions({ seasons }), tools);
    const owner = state.players[OWNER]!;
    owner.tools = ["sickle", "great-sickle"];
    owner.x = 0;
    owner.z = 0;
    setNow(100);
    assert.equal((await send("interact", {}))?.ok, true);
    assert.equal((await send("interact", {}))?.ok, true);
    assert.equal((await send("interact", {}))?.ok, true);
    const harvested = await send("interact", {});
    assert.equal(harvested?.ok, true);
    if (harvested?.ok) {
      assert.deepEqual(harvested.result, { action: "harvest", plotId: "plot-1", crop: "turnip", count: 5 });
    }
    assert.equal(owner.inventory.turnip, 5);
    assert.equal(
      (events.filter((event) => event.type === "garden:harvested").at(-1)?.data as { count?: number } | undefined)?.count,
      5,
    );
  }
});

test("unowned tools and owned ids missing from the world config have no effect", async () => {
  const tools: ToolDefinition[] = [
    { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 },
    { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
  ];
  const { state, send } = gardenFixture(energyOptions(), tools);
  const owner = state.players[OWNER]!;
  const other = state.players[OTHER]!;

  // Owner carries a stale id that is not in the current config: no crash, no effect.
  owner.tools = ["removed-tool"];
  owner.energy = 20;
  assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
  assert.equal(owner.energy, 16, "no plant discount from a removed id");
  assert.equal((await send("water", { plotId: "plot-1" }))?.ok, true);
  assert.equal(owner.energy, 14, "no water discount");
  assert.equal((await send("harvest", { plotId: "plot-1" }))?.ok, true);
  assert.equal(owner.energy, 11, "no harvest discount");
  assert.equal(owner.inventory.turnip, 1, "no harvest bonus from a removed id");

  // Other owns only the sickle: unowned Hoe must not discount planting, while
  // the owned Sickle's bonus still applies.
  other.tools = ["sickle"];
  other.energy = 20;
  assert.equal((await send("claim", { plotId: "plot-2" }, OTHER))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-2", crop: "turnip" }, OTHER))?.ok, true);
  assert.equal(other.energy, 16, "unowned Hoe does not discount");
  assert.equal((await send("water", { plotId: "plot-2" }, OTHER))?.ok, true);
  assert.equal(other.energy, 14);
  assert.equal((await send("harvest", { plotId: "plot-2" }, OTHER))?.ok, true);
  assert.equal(other.energy, 11);
  assert.equal(other.inventory.turnip, 2, "owned Sickle adds its bonus");
});

test("equip mode applies only the equipped tool's direct plant, water and harvest effects", async () => {
  for (const [equipped, expectedEnergy, expectedCount] of [
    ["hoe", [17, 15, 12], 1],
    ["watering-can", [16, 15, 12], 1],
    ["sickle", [16, 14, 11], 2],
  ] as const) {
    const { state, send, events } = gardenFixture(energyOptions(), DEMO_TOOLS, "equip");
    const owner = state.players[OWNER]!;
    owner.tools = ["hoe", "watering-can", "sickle"];
    owner.equippedTool = equipped;
    owner.energy = 20;
    assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true, `${equipped}: claim`);
    assert.equal(owner.energy, 20, `${equipped}: claim is free`);
    assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true, `${equipped}: plant`);
    assert.equal(owner.energy, expectedEnergy[0], `${equipped}: plant energy`);
    assert.equal((await send("water", { plotId: "plot-1" }))?.ok, true, `${equipped}: water`);
    assert.equal(owner.energy, expectedEnergy[1], `${equipped}: water energy`);
    const harvested = await send("harvest", { plotId: "plot-1" });
    assert.equal(harvested?.ok, true, `${equipped}: harvest`);
    if (harvested?.ok) {
      assert.deepEqual(harvested.result, { plotId: "plot-1", crop: "turnip", count: expectedCount });
    }
    assert.equal(owner.energy, expectedEnergy[2], `${equipped}: harvest energy`);
    assert.equal(owner.inventory.turnip, expectedCount, `${equipped}: only the equipped harvest bonus applies`);
    assert.equal(
      (events.filter((event) => event.type === "garden:harvested").at(-1)?.data as { count?: number } | undefined)?.count,
      expectedCount,
      `${equipped}: harvest event count`,
    );
  }
});

test("equip mode clamps the single equipped discount at zero and ignores other owned discounts", async () => {
  const { state, send } = gardenFixture(energyOptions(), DISCOUNT_TOOLS, "equip");
  const owner = state.players[OWNER]!;
  owner.tools = ["free-hoe", "spade", "big-can", "big-scythe"];
  owner.equippedTool = "free-hoe";
  owner.energy = 20;
  assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
  assert.equal(owner.energy, 20, "plant 4 - 10 clamps to 0; the owned spade does not add to it");
  assert.equal((await send("water", { plotId: "plot-1" }))?.ok, true);
  assert.equal(owner.energy, 18, "the owned Big Can discount is not active while the hoe is equipped");
  assert.equal((await send("harvest", { plotId: "plot-1" }))?.ok, true);
  assert.equal(owner.energy, 15, "the owned Big Scythe discount is not active while the hoe is equipped");
  assert.equal(owner.inventory.turnip, 1);
});

test("equip mode keeps energy-disabled harvest bonuses and seasonal stacking with only the equipped bonus", async () => {
  const seasons: GardenOptions["seasons"] = {
    lengthSeconds: 60,
    cycle: [{ id: "spring", name: "Spring", crop: "turnip", growthMultiplier: 1 }],
  };
  assert.ok(seasons);

  // Sickle equipped: 1 base + 1 season + 1 sickle = 3; energy stays disabled.
  {
    const { state, send } = gardenFixture(energyFreeOptions({ seasons }), DEMO_TOOLS, "equip");
    const owner = state.players[OWNER]!;
    owner.tools = ["hoe", "watering-can", "sickle"];
    owner.equippedTool = "sickle";
    owner.energy = 7;
    owner.x = 0;
    owner.z = 0;
    for (let step = 0; step < 4; step += 1) {
      const result = await send("interact", {});
      assert.equal(result?.ok, true, `sickle interact step ${step}`);
      if (step === 3 && result?.ok) {
        assert.deepEqual(result.result, { action: "harvest", plotId: "plot-1", crop: "turnip", count: 3 });
      }
    }
    assert.equal(owner.energy, 7, "an energy-disabled world never charges or initializes energy");
    assert.equal(owner.inventory.turnip, 3);
  }

  // Hoe equipped: the owned sickle's bonus is inactive, but the season bonus still applies.
  {
    const { state, send } = gardenFixture(energyFreeOptions({ seasons }), DEMO_TOOLS, "equip");
    const owner = state.players[OWNER]!;
    owner.tools = ["hoe", "watering-can", "sickle"];
    owner.equippedTool = "hoe";
    owner.x = 0;
    owner.z = 0;
    for (let step = 0; step < 4; step += 1) {
      const result = await send("interact", {});
      assert.equal(result?.ok, true, `hoe interact step ${step}`);
      if (step === 3 && result?.ok) {
        assert.deepEqual(result.result, { action: "harvest", plotId: "plot-1", crop: "turnip", count: 2 });
      }
    }
    assert.equal(owner.inventory.turnip, 2, "1 base + 1 season, without the owned Sickle's bonus");
    assert.equal(Object.hasOwn(owner, "energy"), false);
  }
});

test("equip mode applies the equipped tool on the interact path too", async () => {
  for (const [equipped, expectedEnergy, expectedCount] of [
    ["hoe", [17, 15, 12], 1],
    ["watering-can", [16, 15, 12], 1],
    ["sickle", [16, 14, 11], 2],
  ] as const) {
    const { state, send } = gardenFixture(energyOptions(), DEMO_TOOLS, "equip");
    const owner = state.players[OWNER]!;
    owner.tools = ["hoe", "watering-can", "sickle"];
    owner.equippedTool = equipped;
    owner.energy = 20;
    owner.x = 0;
    owner.z = 0;
    for (const [action, expectedAfter] of [
      ["claim", 20],
      ["plant", expectedEnergy[0]],
      ["water", expectedEnergy[1]],
      ["harvest", expectedEnergy[2]],
    ] as const) {
      const result = await send("interact", {});
      assert.equal(result?.ok, true, `${equipped}: ${action}`);
      if (result?.ok) {
        const resultView = result.result as { action?: string; count?: number };
        assert.equal(resultView.action, action, `${equipped}: action`);
        if (action === "harvest") {
          assert.deepEqual(result.result, { action: "harvest", plotId: "plot-1", crop: "turnip", count: expectedCount });
        }
      }
      assert.equal(owner.energy, expectedAfter, `${equipped}: ${action} energy`);
    }
    assert.equal(owner.inventory.turnip, expectedCount, `${equipped}: interact harvest count`);
  }
});

test("stack mode stays cumulative and ignores a recorded equippedTool", async () => {
  const { state, send } = gardenFixture(energyOptions(), DEMO_TOOLS, "stack");
  const owner = state.players[OWNER]!;
  owner.tools = ["hoe", "watering-can", "sickle"];
  owner.equippedTool = "hoe";
  owner.energy = 20;
  assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
  assert.equal(owner.energy, 17, "plant 4 - 1 (Hoe)");
  assert.equal((await send("water", { plotId: "plot-1" }))?.ok, true);
  assert.equal(owner.energy, 16, "water 2 - 1 (Watering Can still applies in stack mode)");
  assert.equal((await send("harvest", { plotId: "plot-1" }))?.ok, true);
  assert.equal(owner.energy, 13, "harvest 3 with no matching discount");
  assert.equal(owner.inventory.turnip, 2, "1 base + 1 Sickle bonus still applies in stack mode");
});

test("equip mode falls back to the first owned configured tool for absent, stale or unowned selections and switches back", async () => {
  const plots = [
    { plotId: "plot-1", x: 0, z: 0, width: 5, depth: 5 },
    { plotId: "plot-2", x: 10, z: 0, width: 5, depth: 5 },
    { plotId: "plot-3", x: 20, z: 0, width: 5, depth: 5 },
    { plotId: "plot-4", x: 30, z: 0, width: 5, depth: 5 },
    { plotId: "plot-5", x: 40, z: 0, width: 5, depth: 5 },
  ];
  // Config order is hoe then sickle; ownership order differs and includes an unknown id.
  const { state, send } = gardenFixture(
    energyOptions({ plots, maxClaimsPerPlayer: 5 }),
    [DEMO_TOOLS[0]!, DEMO_TOOLS[2]!],
    "equip",
  );
  const owner = state.players[OWNER]!;
  owner.tools = ["ghost", "sickle", "hoe"];
  const cycle = async (plotId: string) => {
    owner.energy = 20;
    owner.inventory = {};
    assert.equal((await send("claim", { plotId }))?.ok, true, `${plotId}: claim`);
    assert.equal((await send("plant", { plotId, crop: "turnip" }))?.ok, true, `${plotId}: plant`);
    const plantEnergy = owner.energy;
    assert.equal((await send("water", { plotId }))?.ok, true, `${plotId}: water`);
    const waterEnergy = owner.energy;
    const harvested = await send("harvest", { plotId });
    assert.equal(harvested?.ok, true, `${plotId}: harvest`);
    const count = harvested?.ok ? (harvested.result as { count: number }).count : -1;
    return { plantEnergy, waterEnergy, harvestEnergy: owner.energy, count };
  };

  // No recorded selection: fallback is the first owned configured tool in config order (hoe).
  assert.equal(Object.hasOwn(owner, "equippedTool"), false);
  assert.deepEqual(await cycle("plot-1"), { plantEnergy: 17, waterEnergy: 15, harvestEnergy: 12, count: 1 });

  // Stale id removed from the current config: fallback hoe, never an error.
  owner.equippedTool = "watering-can";
  assert.deepEqual(await cycle("plot-2"), { plantEnergy: 17, waterEnergy: 15, harvestEnergy: 12, count: 1 });

  // Recorded id is configured but no longer owned: fallback hoe, unknown owned ids ignored.
  owner.tools = ["ghost", "hoe"];
  owner.equippedTool = "sickle";
  assert.deepEqual(await cycle("plot-3"), { plantEnergy: 17, waterEnergy: 15, harvestEnergy: 12, count: 1 });

  // Valid selection switches to sickle: no plant/water discount, harvest bonus applies.
  owner.tools = ["ghost", "sickle", "hoe"];
  owner.equippedTool = "sickle";
  assert.deepEqual(await cycle("plot-4"), { plantEnergy: 16, waterEnergy: 14, harvestEnergy: 11, count: 2 });

  // Switching back re-applies only the hoe and drops the sickle bonus.
  owner.equippedTool = "hoe";
  assert.deepEqual(await cycle("plot-5"), { plantEnergy: 17, waterEnergy: 15, harvestEnergy: 12, count: 1 });
});

test("equip mode auto-records the first owned configured tool on quest grant, keeps valid selections and updates interest", async () => {
  const world = questWorld({
    tools: DEMO_TOOLS,
    npcs: [
      questNpc("bram", "errand-one", { items: { carrot: 1 }, tools: ["sickle", "hoe"] }, { x: 0.5, z: 0.5 }),
      questNpc("oracle", "errand-two", { tools: ["watering-can"] }, { x: -0.5, z: 0.5 }),
    ],
    overrides: { toolMode: "equip" },
  });
  const { runtime, dataDir, clock } = await makeRuntime("equip-grant", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    runtime.tick(100);
    assert.equal(Object.hasOwn(player, "equippedTool"), false, "nothing is recorded before a grant");
    assert.equal(a.latestInterest().self.equippedTool, null, "none owned resolves to null");
    assert.deepEqual(a.latestInterest().self.tools, []);

    await acceptQuest(runtime, "sA", PLAYER_A_KEYS, "bram", clock);
    assert.equal(Object.hasOwn(player, "equippedTool"), false, "accepting grants nothing");
    player.inventory.turnip = 1;
    clock.advance(250);
    const first = await completeQuest(runtime, "sA", PLAYER_A_KEYS, "bram", clock);
    assert.equal(first.ok, true);
    assert.deepEqual(player.tools, ["sickle", "hoe"], "grant order is preserved");
    assert.equal(player.equippedTool, "hoe", "auto-equip picks the first owned tool in world config order");
    runtime.tick(100);
    assert.equal(a.latestInterest().self.equippedTool, "hoe", "interest reflects the recorded tool");

    // A later grant keeps the still-valid active tool.
    clock.advance(250);
    await acceptQuest(runtime, "sA", PLAYER_A_KEYS, "oracle", clock);
    player.inventory.turnip = 1;
    clock.advance(250);
    const second = await completeQuest(runtime, "sA", PLAYER_A_KEYS, "oracle", clock);
    assert.equal(second.ok, true);
    assert.ok(player.tools?.includes("watering-can"));
    assert.equal(player.equippedTool, "hoe", "a later grant keeps the existing valid active tool");
    runtime.tick(100);
    assert.equal(a.latestInterest().self.equippedTool, "hoe");

    // Equipping another owned configured tool updates interest; tools stay config-ordered.
    const equipped = await equipAs(runtime, "sA", PLAYER_A, { toolId: "sickle" }, clock);
    assert.deepEqual(successResultOf(equipped), { toolId: "sickle", name: "Sickle", at: clock.seconds() });
    runtime.tick(100);
    assert.equal(a.latestInterest().self.equippedTool, "sickle");
    assert.deepEqual(a.latestInterest().self.tools?.map((tool) => tool.id), ["hoe", "watering-can", "sickle"]);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("equipTool rejects each failure code in validation order without mutating or broadcasting", async () => {
  const world = questWorld({ tools: DEMO_TOOLS, overrides: { toolMode: "equip" } });
  const { runtime, dataDir, clock } = await makeRuntime("equip-failures", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.tools = ["hoe", "sickle", "spade"];
    player.equippedTool = "hoe";
    player.energy = 9;
    player.inventory = { turnip: 2 };
    const before = structuredClone(player);
    const messageCount = a.messages.length;

    const invalidPayloads: JsonValue[] = [
      {},
      { toolId: "" },
      { toolId: "   " },
      { toolId: 7 },
      { toolId: null },
      { toolId: { id: "hoe" } },
      { toolId: ["hoe"] },
      { other: "hoe" },
    ];
    for (const payload of invalidPayloads) {
      assert.deepEqual(
        failureOf(await equipAs(runtime, "sA", PLAYER_A, payload, clock)),
        { code: "invalid_tool", error: "Choose a tool to equip." },
        JSON.stringify(payload),
      );
    }

    // Unknown before ownership: spade is owned but not configured.
    for (const toolId of ["spade", "  spade  "]) {
      assert.deepEqual(
        failureOf(await equipAs(runtime, "sA", PLAYER_A, { toolId }, clock)),
        { code: "unknown_tool", error: "That tool is not available here." },
      );
    }
    // Configured but not owned.
    assert.deepEqual(
      failureOf(await equipAs(runtime, "sA", PLAYER_A, { toolId: "watering-can" }, clock)),
      { code: "tool_not_owned", error: "You don't own that tool." },
    );
    assert.deepEqual(player, before, "every failure leaves the player unchanged");
    assert.equal(a.messages.length, messageCount, "failures broadcast no interest or events");

    // Shape is validated before the session; a valid shape with no player is not_joined.
    const savedPlayer = runtime.state.players[PLAYER_A]!;
    delete runtime.state.players[PLAYER_A];
    assert.deepEqual(
      failureOf(await equipAs(runtime, "sA", PLAYER_A, {}, clock)),
      { code: "invalid_tool", error: "Choose a tool to equip." },
    );
    assert.deepEqual(
      failureOf(await equipAs(runtime, "sA", PLAYER_A, { toolId: "hoe" }, clock)),
      { code: "not_joined", error: "Join the world before equipping a tool." },
    );
    runtime.state.players[PLAYER_A] = savedPlayer;
    assert.deepEqual(
      failureOf(
        await runtime.handleCommand(
          "ghost-session",
          commandFor(runtime, PLAYER_A, "equipTool", { toolId: "hoe" }, clock),
        ),
      ),
      { code: "not_joined", error: "Join the world before sending commands." },
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }

  // No tools configured: missing shape still wins over tools_not_configured.
  const noTools = await makeRuntime("equip-no-tools", gardenWorld());
  try {
    const a = new MockTransport();
    await join(noTools.runtime, "sA", a, PLAYER_A_KEYS, noTools.clock, "Ada");
    const player = noTools.runtime.state.players[PLAYER_A]!;
    assert.deepEqual(
      failureOf(await equipAs(noTools.runtime, "sA", PLAYER_A, { toolId: 7 }, noTools.clock)),
      { code: "invalid_tool", error: "Choose a tool to equip." },
    );
    assert.deepEqual(
      failureOf(await equipAs(noTools.runtime, "sA", PLAYER_A, { toolId: "hoe" }, noTools.clock)),
      { code: "tools_not_configured", error: "This world has no tools." },
    );
    assert.equal(Object.hasOwn(player, "equippedTool"), false);
  } finally {
    await noTools.runtime.dispose();
    await rm(noTools.dataDir, { recursive: true, force: true });
  }

  // Stack mode is checked before tool existence or ownership.
  const stacked = await makeRuntime("equip-stacked", questWorld({ tools: DEMO_TOOLS }));
  try {
    const a = new MockTransport();
    await join(stacked.runtime, "sA", a, PLAYER_A_KEYS, stacked.clock, "Ada");
    const player = stacked.runtime.state.players[PLAYER_A]!;
    player.tools = ["hoe"];
    const messageCount = a.messages.length;
    for (const toolId of ["hoe", "spade", "missing"]) {
      assert.deepEqual(
        failureOf(await equipAs(stacked.runtime, "sA", PLAYER_A, { toolId }, stacked.clock)),
        { code: "tool_mode_stacked", error: "This world applies all owned tools automatically." },
      );
    }
    assert.equal(Object.hasOwn(player, "equippedTool"), false, "stack mode never writes an equipped tool");
    assert.equal(a.messages.length, messageCount, "stacked failures broadcast nothing");
  } finally {
    await stacked.runtime.dispose();
    await rm(stacked.dataDir, { recursive: true, force: true });
  }
});

test("equipTool sets only equippedTool, trims ids, ignores extra fields, is idempotent, per-player and updates interest", async () => {
  const world = questWorld({ tools: DEMO_TOOLS, overrides: { toolMode: "equip" } });
  const { runtime, dataDir, clock } = await makeRuntime("equip-success", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const ada = runtime.state.players[PLAYER_A]!;
    const bob = runtime.state.players[PLAYER_B]!;
    ada.tools = ["hoe", "watering-can", "sickle"];
    ada.inventory = { turnip: 2 };
    ada.energy = 9;
    ada.quests = { bram: { errand: "active" } };
    const adaBefore = structuredClone(ada);
    const bobBefore = structuredClone(bob);
    const aMessageCount = a.messages.length;
    const bMessageCount = b.messages.length;

    const first = await equipAs(
      runtime,
      "sA",
      PLAYER_A,
      { toolId: " hoe ", ignored: "field", name: "not-a-name" },
      clock,
    );
    assert.deepEqual(successResultOf(first), { toolId: "hoe", name: "Hoe", at: clock.seconds() });
    assert.equal(ada.equippedTool, "hoe", "payload ids are trimmed");
    const adaWithoutEquipped: Record<string, unknown> = { ...ada };
    delete adaWithoutEquipped.equippedTool;
    assert.deepEqual(
      adaWithoutEquipped,
      adaBefore,
      "success changes no energy, inventory, quests, tools, profile or timestamp",
    );
    assert.deepEqual(bob, bobBefore, "another player is untouched");
    assert.equal(a.messages.length, aMessageCount, "success emits no world event or interest");
    assert.equal(b.messages.length, bMessageCount, "success emits nothing to other players");

    // Re-equipping the same tool with a fresh command id succeeds idempotently.
    assert.deepEqual(
      successResultOf(await equipAs(runtime, "sA", PLAYER_A, { toolId: "hoe" }, clock)),
      { toolId: "hoe", name: "Hoe", at: clock.seconds() },
    );
    assert.equal(ada.equippedTool, "hoe");
    assert.equal(a.messages.length, aMessageCount);

    // Same command id replays the cached success without executing again.
    const replayCommand = commandFor(runtime, PLAYER_A, "equipTool", { toolId: "sickle" }, clock);
    assert.equal((await runtime.handleCommand("sA", replayCommand)).ok, true);
    const replayed = await runtime.handleCommand("sA", replayCommand);
    assert.equal(replayed.ok, true);
    if (replayed.ok) assert.equal(replayed.duplicate, true);
    assert.equal(ada.equippedTool, "sickle");

    // Interest is per-player: Ada sees hoe/sickle, Bob (none owned) sees null.
    runtime.tick(100);
    assert.equal(a.latestInterest().self.equippedTool, "sickle");
    assert.equal(b.latestInterest().self.equippedTool, null, "none owned is still present as null");
    assert.deepEqual(b.latestInterest().self.tools, []);

    // Bob's own selection is independent of Ada's.
    bob.tools = ["watering-can"];
    assert.equal((await equipAs(runtime, "sB", PLAYER_B, { toolId: "watering-can" }, clock)).ok, true);
    assert.equal(ada.equippedTool, "sickle");
    assert.equal(bob.equippedTool, "watering-can");
    runtime.tick(100);
    assert.equal(a.latestInterest().self.equippedTool, "sickle");
    assert.equal(b.latestInterest().self.equippedTool, "watering-can");

    // Ada switches back; Bob keeps his own tool.
    assert.equal((await equipAs(runtime, "sA", PLAYER_A, { toolId: "hoe" }, clock)).ok, true);
    runtime.tick(100);
    assert.equal(a.latestInterest().self.equippedTool, "hoe");
    assert.equal(b.latestInterest().self.equippedTool, "watering-can");
    assert.equal(ada.equippedTool, "hoe");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("muted players may equip tools while chat stays muted", async () => {
  const world = questWorld({ tools: DEMO_TOOLS, overrides: { toolMode: "equip" } });
  const { runtime, dataDir, clock } = await makeRuntime("equip-muted", world, makeClock(), {
    isBanned: () => false,
    isMuted: () => true,
  });
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.tools = ["hoe"];
    const equipped = await equipAs(runtime, "sA", PLAYER_A, { toolId: "hoe" }, clock);
    assert.equal(equipped.ok, true, JSON.stringify(equipped));
    assert.equal(player.equippedTool, "hoe");
    assert.deepEqual(
      failureOf(await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "chat", { text: "hello" }, clock))),
      { code: "muted", error: "You are muted by a host moderator." },
      "the mute gate still applies to chat",
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("equip mode persists equippedTool and its effects across restart and sanitizes old or stale saves", async () => {
  const world = questWorld({ tools: DEMO_TOOLS, overrides: { toolMode: "equip" } });
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-tools-equip-restart-"));
  const clock = makeClock();
  try {
    let runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      const player = runtime.state.players[PLAYER_A]!;
      player.tools = ["hoe", "watering-can", "sickle"];
      assert.equal((await equipAs(runtime, "sA", PLAYER_A, { toolId: "watering-can" }, clock)).ok, true);
      await runtime.flush();
      const saved = JSON.parse(await readFile(runtime.storePath, "utf8")) as WorldSave;
      assert.equal(saved.players[PLAYER_A]!.equippedTool, "watering-can");
      assert.equal(Object.hasOwn(saved, "toolMode"), false, "save never carries toolMode");
      assert.equal(Object.hasOwn(saved, "equippedTool"), false, "equippedTool is per player, not top level");
      assert.equal(validateWorldSave(saved), true);
    } finally {
      await runtime.dispose();
    }

    // Restart: the selection loads unchanged and still drives only its own effect.
    runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.equal(a.latestInterest().self.equippedTool, "watering-can");
      const player = runtime.state.players[PLAYER_A]!;
      assert.equal(player.equippedTool, "watering-can");
      assert.equal(player.energy, 20, "a tick initializes the configured starting energy");
      assert.equal(
        (await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "claim", { plotId: "plot-1" }, clock))).ok,
        true,
      );
      assert.equal(
        (await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "plant", { plotId: "plot-1", crop: "turnip" }, clock))).ok,
        true,
      );
      assert.equal(player.energy, 16, "planting is not discounted by the equipped watering can");
      assert.equal(
        (await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "water", { plotId: "plot-1" }, clock))).ok,
        true,
      );
      assert.equal(player.energy, 15, "the persisted watering can still discounts watering");
      assert.equal(
        (await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "harvest", { plotId: "plot-1" }, clock))).ok,
        true,
      );
      assert.equal(player.energy, 12);
      assert.equal(player.inventory.turnip, 1, "the persisted watering can adds no harvest bonus");
    } finally {
      await runtime.dispose();
    }

    // An old save without equippedTool loads in an equip world and resolves the first owned configured tool.
    const savePath = path.join(dataDir, "worlds", "garden.json");
    const oldSave = JSON.parse(await readFile(savePath, "utf8")) as WorldSave;
    delete oldSave.players[PLAYER_A]!.equippedTool;
    assert.equal(validateWorldSave(oldSave), true, "old save without equippedTool validates");
    await writeFile(savePath, JSON.stringify(oldSave));
    runtime = await openRuntime(dataDir, world, clock);
    try {
      assert.equal(runtime.state.players[PLAYER_A]!.equippedTool, "hoe");
      await runtime.flush();
      const sanitized = JSON.parse(await readFile(savePath, "utf8")) as WorldSave;
      assert.equal(sanitized.players[PLAYER_A]!.equippedTool, "hoe", "sanitized selection is persisted");
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.equal(a.latestInterest().self.equippedTool, "hoe");
    } finally {
      await runtime.dispose();
    }

    // A stale saved id also sanitizes to the first owned configured tool.
    const staleSave = JSON.parse(await readFile(savePath, "utf8")) as WorldSave;
    staleSave.players[PLAYER_A]!.equippedTool = "removed-tool";
    await writeFile(savePath, JSON.stringify(staleSave));
    runtime = await openRuntime(dataDir, world, clock);
    try {
      assert.equal(runtime.state.players[PLAYER_A]!.equippedTool, "hoe");
      await runtime.flush();
      const sanitized = JSON.parse(await readFile(savePath, "utf8")) as WorldSave;
      assert.equal(sanitized.players[PLAYER_A]!.equippedTool, "hoe");
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("soft exports and imports neither carry nor clear equippedTool in equip worlds", async () => {
  const world = questWorld({ tools: DEMO_TOOLS, overrides: { toolMode: "equip" } });
  const source = await makeRuntime("equip-export-source", world);
  const target = await makeRuntime("equip-export-target", world);
  const fresh = await makeRuntime("equip-export-fresh", world);
  try {
    const a = new MockTransport();
    await join(source.runtime, "sA", a, PLAYER_A_KEYS, source.clock, "Ada");
    const sourcePlayer = source.runtime.state.players[PLAYER_A]!;
    sourcePlayer.tools = ["hoe", "sickle"];
    sourcePlayer.inventory = { turnip: 1 };
    assert.equal((await equipAs(source.runtime, "sA", PLAYER_A, { toolId: "hoe" }, source.clock)).ok, true);
    const envelope = source.runtime.createPlayerExport(PLAYER_A);
    const keys = envelope.payload.entries.map((entry) => entry.key);
    assert.equal(keys.some((key) => /tool|equip/i.test(key)), false, "export keys never name tools or equipped state");
    assert.equal(JSON.stringify(envelope).includes("hoe"), false, "export payload never names an equipped tool");
    assert.equal(JSON.stringify(envelope).includes("equippedTool"), false);

    const targetB = new MockTransport();
    await join(target.runtime, "sB", targetB, PLAYER_B_KEYS, target.clock, "Bob");
    target.clock.advance(1000);
    fresh.clock.advance(1000);
    target.runtime.state.players[PLAYER_A] = {
      pubkey: PLAYER_A,
      name: "Ada",
      x: 1,
      z: 0.5,
      yaw: 0,
      inventory: {},
      profile: {},
      tools: ["sickle"],
      equippedTool: "sickle",
      updatedAt: 100,
    };
    const merged = target.runtime.importSoft({
      envelope,
      mode: "merge",
      sourceManifest: source.runtime.manifest,
      now: target.clock.seconds(),
    });
    assert.equal(merged.ok, true, JSON.stringify(merged));
    assert.deepEqual(target.runtime.state.players[PLAYER_A]!.tools, ["sickle"], "imports never clear owned tools");
    assert.equal(
      target.runtime.state.players[PLAYER_A]!.equippedTool,
      "sickle",
      "imports never clear or overwrite equippedTool",
    );
    assert.equal(target.runtime.state.players[PLAYER_A]!.inventory.turnip, 1, "portable inventory still imports");

    const created = fresh.runtime.importSoft({
      envelope: source.runtime.createPlayerExport(PLAYER_A),
      mode: "new-character",
      sourceManifest: source.runtime.manifest,
      now: fresh.clock.seconds(),
    });
    assert.equal(created.ok, true, JSON.stringify(created));
    assert.equal(Object.hasOwn(fresh.runtime.state.players[PLAYER_A]!, "tools"), false);
    assert.equal(Object.hasOwn(fresh.runtime.state.players[PLAYER_A]!, "equippedTool"), false);
  } finally {
    await source.runtime.dispose();
    await target.runtime.dispose();
    await fresh.runtime.dispose();
    await rm(source.dataDir, { recursive: true, force: true });
    await rm(target.dataDir, { recursive: true, force: true });
    await rm(fresh.dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Demo configs and flow
// ---------------------------------------------------------------------------

test("both demo configs configure the base tools plus Garden copper upgrades and Bram's Hoe reward, and both worlds still open", async () => {
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ] as const) {
    for (const world of worlds) {
      const expectedTools = world.worldId === "garden" ? DEMO_GARDEN_TOOLS : DEMO_TOOLS;
      assert.deepEqual(world.tools, expectedTools, `${label}/${world.worldId}: raw tools`);
      assert.equal(
        Object.hasOwn(world, "toolMode"),
        false,
        `${label}/${world.worldId}: demo config stays unconfigured (default stack)`,
      );
      const bram = world.npcs?.find((npc) => npc.id === "bram");
      assert.ok(bram, `${label}/${world.worldId}: Bram`);
      assert.deepEqual(
        bram.quests?.find((quest) => quest.id === "turnip-errand")?.reward,
        { items: { carrot: 2 }, tools: ["hoe"] },
        `${label}/${world.worldId}: Bram reward includes the Hoe`,
      );
    }
    const resolved = resolveWorlds(worlds);
    for (const world of resolved) {
      const expectedTools = world.worldId === "garden" ? DEMO_GARDEN_TOOLS : DEMO_TOOLS;
      assert.deepEqual(world.tools, expectedTools, `${label}/${world.worldId}: resolved tools`);
      assert.equal(world.toolMode, "stack", `${label}/${world.worldId}: demo resolves to stack`);
      const bram = world.npcs.find((npc) => npc.id === "bram")!;
      assert.deepEqual(bram.quests?.[0]?.reward, {
        items: { carrot: 2 },
        energy: null,
        tools: ["hoe"],
      });
    }

    const port = await freePort();
    const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-tools-demo-open-"));
    const host = await createWorldHost({
      serverId: `tools-demo-${label.replace(/[^a-z0-9]+/gi, "-")}`,
      url: `http://127.0.0.1:${port}`,
      dataDir,
      keypair: generateServerKeypair(),
      ruleset: { gameId: "tools-demo", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
      origins: [`http://127.0.0.1:${port}`],
      worlds,
    });
    try {
      await host.listen(port, "127.0.0.1");
      assert.deepEqual([...host.runtimes.keys()].sort(), ["garden", "plaza"], `${label}: runtimes`);
      const body = (await (await fetch(`http://127.0.0.1:${port}/worlds`)).json()) as { worlds: any[] };
      for (const world of body.worlds) {
        const expectedTools = world.worldId === "garden" ? DEMO_GARDEN_TOOLS : DEMO_TOOLS;
        assert.deepEqual(world.tools, expectedTools, `${label}/${world.worldId}: /worlds tools`);
        assert.equal(world.toolMode, "stack", `${label}/${world.worldId}: /worlds toolMode`);
        assert.equal(JSON.stringify(world.manifest).includes('"tools"'), false, `${label}/${world.worldId}: manifest`);
      }
    } finally {
      await host.shutdown();
      await rm(dataDir, { recursive: true, force: true });
    }
  }
});

test("completing demo Bram's errand unlocks the Hoe and applies its -1 plant cost in the demo garden", async () => {
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ] as const) {
    const world = worlds.find((candidate) => candidate.worldId === "garden")!;
    const clock = makeClock();
    const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-tools-demo-flow-"));
    try {
      const runtime = await openRuntime(dataDir, world, clock);
      try {
        const a = new MockTransport();
        await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
        runtime.tick(100);
        assert.deepEqual(a.latestInterest().self.tools, [], `${label}: no tools before Bram's errand`);
        assert.equal(a.latestInterest().self.equippedTool, null, `${label}: demo stack world shows null`);

        const bramView = a.latestInterest().npcs.find((npc) => npc.id === "bram");
        assert.ok(bramView, `${label}: Bram appears in interest`);
        const player = runtime.state.players[PLAYER_A]!;
        player.x = bramView.x;
        player.z = bramView.z;

        // Accept then hand in one turnip through Bram's dialogue tree.
        await talkAs(runtime, "sA", PLAYER_A, "bram", clock);
        clock.advance(250);
        assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "offer", clock)).ok, true);
        clock.advance(250);
        assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "accept", clock)).ok, true);
        assert.equal(Object.hasOwn(player, "tools"), false, `${label}: accepting grants nothing`);
        player.inventory.turnip = 1;
        clock.advance(250);
        await talkAs(runtime, "sA", PLAYER_A, "bram", clock);
        clock.advance(250);
        const completed = await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "handin", clock);
        assert.equal(completed.ok, true, `${label}: Bram hand-in`);
        assert.deepEqual(player.tools, ["hoe"], `${label}: Hoe unlocked`);
        assert.equal(player.inventory.carrot, 2, `${label}: carrot reward still applies`);
        assert.deepEqual(Object.keys(player.inventory), ["carrot"], `${label}: no other reward items`);

        runtime.tick(100);
        assert.deepEqual(
          a.latestInterest().self.tools,
          [{ id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 }],
          `${label}: Hoe exposed in self.tools`,
        );

        // The demo garden starts at 100 energy and charges 2 per till/plant;
        // the Hoe turns each into 1, so tilling and planting after the errand
        // leaves 98. Daily planting also needs tilled soil and a seed.
        assert.equal(player.energy, 100, `${label}: starting energy`);
        assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "claim", { plotId: "plot-1" }, clock))).ok, true);
        const tilled = await runtime.handleCommand(
          "sA",
          commandFor(runtime, PLAYER_A, "till", { plotId: "plot-1" }, clock),
        );
        assert.equal(tilled.ok, true, `${label}: till with Hoe`);
        assert.equal(player.energy, 99, `${label}: till cost 2 - 1 = 1`);
        player.inventory["turnip-seed"] = 1;
        const planted = await runtime.handleCommand(
          "sA",
          commandFor(runtime, PLAYER_A, "plant", { plotId: "plot-1", crop: "turnip" }, clock),
        );
        assert.equal(planted.ok, true, `${label}: plant with Hoe`);
        assert.equal(player.energy, 98, `${label}: plant cost 2 - 1 = 1`);
        assert.equal(player.inventory["turnip-seed"], undefined, `${label}: seed consumed`);
        assert.equal(runtime.state.tilled?.["plot-1"], true, `${label}: plot stays tilled`);
      } finally {
        await runtime.dispose();
      }
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  }
});

// ---------------------------------------------------------------------------
// Tool durability: options (`uses`)
// ---------------------------------------------------------------------------

const DURABLE_TOOLS: ToolDefinition[] = [
  { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 2 },
  { id: "spade", name: "Spade", effect: "plantEnergyDiscount", value: 2, uses: 1 },
  { id: "free-hoe", name: "Free Hoe", effect: "plantEnergyDiscount", value: 10, uses: 1 },
  { id: "can", name: "Can", effect: "waterEnergyDiscount", value: 1, uses: 1 },
  { id: "scythe", name: "Scythe", effect: "harvestEnergyDiscount", value: 1, uses: 1 },
  { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1, uses: 2 },
];

function chargeGardenWorld(tools: ToolDefinition[], plotCount = 3): WorldDefinition {
  return {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    garden: {
      growSeconds: 0,
      plots: Array.from({ length: plotCount }, (_, index) => ({
        plotId: `plot-${index + 1}`,
        x: index * 10,
        z: 0,
        width: 5,
        depth: 5,
      })),
      energy: { max: 20, starting: 20, plantCost: 4, waterCost: 2, harvestCost: 3, regenPerSecond: 0 },
    },
    tools,
    npcs: [],
  };
}

test("tool uses config resolves only when configured and is omitted for unlimited tools", () => {
  assert.equal(MIN_TOOL_USES, 1);
  assert.equal(MAX_TOOL_USES, 10000);
  const resolved = resolveWorlds([
    toolWorld([
      { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 1, ignored: true },
      { id: "can", name: "Can", effect: "waterEnergyDiscount", value: 1 },
      { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1, uses: 10000 },
    ]),
  ])[0]!;
  assert.deepEqual(resolved.tools, [
    { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 1 },
    { id: "can", name: "Can", effect: "waterEnergyDiscount", value: 1 },
    { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1, uses: 10000 },
  ]);
  assert.equal(Object.hasOwn(resolved.tools![1]!, "uses"), false);
  assert.deepEqual(Object.keys(resolved.tools![1]!), ["id", "name", "effect", "value"]);
  for (const tool of DEMO_TOOLS) {
    assert.equal(Object.hasOwn(tool, "uses"), false, "demo tools stay unlimited without a configured uses key");
  }
});

test("tool uses config rejects non-integers, null and out-of-range values with exact errors", () => {
  const base = { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 };
  for (const uses of [
    0,
    -1,
    10001,
    1.5,
    "1",
    null,
    true,
    {},
    [],
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ]) {
    assertToolsRejected(
      [{ ...base, uses }],
      /^Error: world-host: tools for plaza\[0\]\.uses must be an integer between 1 and 10000$/,
      `uses ${String(uses)}`,
    );
  }
  for (const uses of [1, 2, 42, 10000]) {
    const tool = resolveWorlds([toolWorld([{ ...base, uses }])])[0]!.tools![0]!;
    assert.equal(tool.uses, uses, `valid uses ${uses}`);
  }
});

test("GET /worlds exposes resolved tool uses only when configured and manifests/saves stay unchanged", async () => {
  const port = await freePort();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-tools-uses-worlds-"));
  const tools = [
    { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 2 },
    { id: "can", name: "Can", effect: "waterEnergyDiscount", value: 1 },
  ];
  const host = await createWorldHost({
    serverId: "tools-uses-worlds",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair: generateServerKeypair(),
    ruleset: { gameId: "tools-uses-worlds", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [toolWorld(tools, "plaza")],
  });
  try {
    await host.listen(port, "127.0.0.1");
    const body = (await (await fetch(`http://127.0.0.1:${port}/worlds`)).json()) as { worlds: any[] };
    assert.deepEqual(body.worlds[0].tools, tools);
    assert.equal(Object.hasOwn(body.worlds[0].tools[1], "uses"), false, "unlimited tool keeps its prior /worlds shape");
    for (const runtime of host.runtimes.values()) {
      assert.equal(JSON.stringify(runtime.manifest).includes('"tools"'), false, "manifest stays tools-free");
      assert.equal(JSON.stringify(runtime.manifest).includes('"uses"'), false, "manifest stays uses-free");
      assert.equal(Object.hasOwn(runtime.state, "toolUses"), false, "save top level stays toolUses-free");
    }
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("validateWorldSave accepts old saves without toolUses and rejects malformed remaining-charge maps", () => {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  assert.equal(Object.hasOwn(state, "toolUses"), false, "empty save never writes toolUses");
  ensureStoredPlayer(state, OWNER, "Owner", 100);
  assert.equal(validateWorldSave(state), true, "old save without toolUses");

  for (const [label, toolUses] of [
    ["empty map", {}],
    ["zero charges", { hoe: 0 }],
    ["full charges", { hoe: MAX_TOOL_USES }],
    ["several tools", { hoe: 1, "watering-can": 2 }],
  ] as const) {
    const candidate = structuredClone(state);
    candidate.players[OWNER]!.toolUses = { ...toolUses };
    assert.equal(validateWorldSave(candidate), true, label);
  }

  const invalid: Array<[string, unknown]> = [
    ["string", "hoe"],
    ["number", 1],
    ["null", null],
    ["array", ["hoe"]],
    ["non-integer", { hoe: 1.5 }],
    ["negative", { hoe: -1 }],
    ["above max", { hoe: MAX_TOOL_USES + 1 }],
    ["string value", { hoe: "1" }],
    ["null value", { hoe: null }],
    ["empty id", { "": 1 }],
    ["blank id", { "   ": 1 }],
  ];
  for (const [label, toolUses] of invalid) {
    const candidate = structuredClone(state);
    (candidate.players[OWNER] as { toolUses?: unknown }).toolUses = toolUses;
    assert.equal(validateWorldSave(candidate), false, `invalid toolUses: ${label}`);
  }

  const owner = structuredClone(state).players[OWNER]!;
  owner.tools = ["hoe"];
  owner.toolUses = { hoe: 1 };
  owner.equippedTool = "hoe";
  owner.quests = { bram: { errand: "done" } };
  owner.tradeCounts = { moss: { trade: 1 } };
  owner.energy = 2;
  const soft = softStateOf(owner);
  assert.deepEqual(soft, { displayName: "Owner" });
  assert.equal(Object.keys(soft).some((key) => /tool|uses/i.test(key)), false);
});

test("charge-limited discounts consume one charge per contributing tool, including zero-cost clamped actions", async () => {
  const { state, send } = gardenFixture(
    energyOptions({
      plots: [
        { plotId: "plot-1", x: 0, z: 0, width: 5, depth: 5 },
        { plotId: "plot-2", x: 10, z: 0, width: 5, depth: 5 },
        { plotId: "plot-3", x: 20, z: 0, width: 5, depth: 5 },
      ],
    }),
    DURABLE_TOOLS,
  );
  const owner = state.players[OWNER]!;
  const other = state.players[OTHER]!;
  owner.tools = ["hoe", "spade"];
  owner.energy = 20;
  assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
  assert.equal(owner.energy, 19, "plant 4 - (1 + 2) = 1");
  assert.deepEqual({ ...owner.toolUses }, { hoe: 1, spade: 0 }, "one charge from each contributing stack tool");

  other.tools = ["free-hoe"];
  other.energy = 20;
  assert.equal((await send("claim", { plotId: "plot-2" }, OTHER))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-2", crop: "turnip" }, OTHER))?.ok, true);
  assert.equal(other.energy, 20, "plant cost clamps to 0");
  assert.deepEqual({ ...other.toolUses }, { "free-hoe": 0 }, "a clamped zero-cost action still consumes");
});

test("water and harvest discounts consume their matching tools once per successful action", async () => {
  const { state, send } = gardenFixture(energyOptions(), DURABLE_TOOLS);
  const owner = state.players[OWNER]!;
  owner.tools = ["can", "scythe", "sickle"];
  owner.energy = 20;
  assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
  assert.equal(Object.hasOwn(owner, "toolUses"), false, "an action with no contributing charge-limited tool writes no map");
  assert.equal((await send("water", { plotId: "plot-1" }))?.ok, true);
  assert.equal(owner.energy, 15, "water 2 - 1 = 1");
  assert.deepEqual({ ...owner.toolUses }, { can: 0 });
  const harvested = await send("harvest", { plotId: "plot-1" });
  assert.equal(harvested?.ok, true);
  assert.equal(owner.energy, 13, "harvest 3 - 1 = 2");
  assert.deepEqual({ ...owner.toolUses }, { can: 0, scythe: 0, sickle: 1 });
  assert.equal(owner.inventory.turnip, 2, "1 base + 1 sickle bonus");
});

test("refused garden actions consume no tool charges", async () => {
  // not_enough_energy: nothing is charged or consumed.
  {
    const { state, send } = gardenFixture(energyOptions(), DURABLE_TOOLS);
    const owner = state.players[OWNER]!;
    owner.tools = ["hoe"];
    owner.energy = 0;
    assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
    const before = structuredClone(state);
    const refused = await send("plant", { plotId: "plot-1", crop: "turnip" });
    assert.equal(refused?.ok, false);
    if (refused && !refused.ok) assert.equal(refused.code, NOT_ENOUGH_ENERGY_CODE);
    assert.deepEqual(state, before, "failed plant mutates neither state nor charges");
  }

  // plot_empty, not_plot_owner, plot_occupied and crop_not_ready.
  {
    const { state, send } = gardenFixture(energyOptions({ growSeconds: 10 }), DURABLE_TOOLS);
    const owner = state.players[OWNER]!;
    const other = state.players[OTHER]!;
    owner.tools = ["hoe", "can", "scythe", "sickle"];
    other.tools = ["hoe"];
    owner.energy = 20;
    other.energy = 20;
    assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);

    for (const type of ["water", "harvest"] as const) {
      const refused = await send(type, { plotId: "plot-1" });
      assert.equal(refused?.ok, false, type);
      if (refused && !refused.ok) assert.equal(refused.code, "plot_empty", type);
    }
    const notOwner = await send("plant", { plotId: "plot-1", crop: "turnip" }, OTHER);
    assert.equal(notOwner?.ok, false, "not_plot_owner");
    if (notOwner && !notOwner.ok) assert.equal(notOwner.code, "not_plot_owner");
    assert.equal(Object.hasOwn(owner, "toolUses"), false, "refusals before any success leave the owner untouched");
    assert.equal(Object.hasOwn(other, "toolUses"), false, "refusals leave the non-owner untouched");

    assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
    assert.deepEqual({ ...owner.toolUses }, { hoe: 1 }, "successful plant consumes the hoe once");
    const occupied = await send("plant", { plotId: "plot-1", crop: "turnip" });
    assert.equal(occupied?.ok, false, "plot_occupied");
    if (occupied && !occupied.ok) assert.equal(occupied.code, "plot_occupied");
    assert.deepEqual({ ...owner.toolUses }, { hoe: 1 }, "plot_occupied consumes nothing");

    assert.equal((await send("water", { plotId: "plot-1" }))?.ok, true);
    assert.deepEqual({ ...owner.toolUses }, { hoe: 1, can: 0 }, "successful water consumes the can once");
    const notReady = await send("harvest", { plotId: "plot-1" });
    assert.equal(notReady?.ok, false, "crop_not_ready");
    if (notReady && !notReady.ok) assert.equal(notReady.code, "crop_not_ready");
    assert.deepEqual({ ...owner.toolUses }, { hoe: 1, can: 0 }, "crop_not_ready consumes nothing");
  }
});

test("energy-disabled worlds skip discount consumption but still consume harvest bonuses", async () => {
  const tools: ToolDefinition[] = [
    { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 2 },
    { id: "can", name: "Can", effect: "waterEnergyDiscount", value: 1, uses: 2 },
    { id: "scythe", name: "Scythe", effect: "harvestEnergyDiscount", value: 1, uses: 2 },
    { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1, uses: 2 },
  ];
  const { state, send } = gardenFixture(energyFreeOptions(), tools);
  const owner = state.players[OWNER]!;
  owner.tools = ["hoe", "can", "scythe", "sickle"];
  owner.energy = 7;
  assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
  assert.equal((await send("water", { plotId: "plot-1" }))?.ok, true);
  const harvested = await send("harvest", { plotId: "plot-1" });
  assert.equal(harvested?.ok, true);
  assert.equal(owner.energy, 7, "energy stays untouched when the world disables it");
  assert.equal(owner.inventory.turnip, 2, "1 base + 1 harvest bonus");
  assert.deepEqual({ ...owner.toolUses }, { sickle: 1 }, "only the harvest bonus consumed a charge");
});

test("harvest bonuses stack with seasons, consume each contributing tool and ignore depleted bonuses", async () => {
  const tools: ToolDefinition[] = [
    { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1, uses: 2 },
    { id: "bonus-scythe", name: "Bonus Scythe", effect: "harvestBonus", value: 2, uses: 1 },
    { id: "harvest-discount", name: "Harvest Discount", effect: "harvestEnergyDiscount", value: 1, uses: 2 },
  ];
  const { state, send } = gardenFixture(
    energyOptions({
      seasons: {
        lengthSeconds: 1000,
        cycle: [{ id: "turnip-season", name: "Turnip Season", crop: "turnip", growthMultiplier: 1 }],
      },
    }),
    tools,
  );
  const owner = state.players[OWNER]!;
  owner.tools = ["sickle", "bonus-scythe", "harvest-discount"];
  owner.energy = 20;
  assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
  assert.equal((await send("water", { plotId: "plot-1" }))?.ok, true);
  assert.equal((await send("harvest", { plotId: "plot-1" }))?.ok, true);
  assert.equal(owner.energy, 12, "plant 4 + water 2 + harvest 3 - 1 = 8 spent");
  assert.equal(owner.inventory.turnip, 5, "1 base + 1 season + 1 sickle + 2 bonus scythe");
  assert.deepEqual(
    { ...owner.toolUses },
    { sickle: 1, "bonus-scythe": 0, "harvest-discount": 1 },
    "both active bonuses and the harvest discount each consumed once",
  );

  assert.equal((await send("claim", { plotId: "plot-2" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-2", crop: "turnip" }))?.ok, true);
  assert.equal((await send("water", { plotId: "plot-2" }))?.ok, true);
  assert.equal((await send("harvest", { plotId: "plot-2" }))?.ok, true);
  assert.equal(owner.energy, 4, "second cycle spends 4 + 2 + 2 = 8");
  assert.equal(owner.inventory.turnip, 8, "depleted bonus scythe adds 0; 1 base + 1 season + 1 sickle");
  assert.deepEqual(
    { ...owner.toolUses },
    { sickle: 0, "bonus-scythe": 0, "harvest-discount": 0 },
    "depleted bonus stays at zero and only active contributors consume",
  );
});

test("exhausted stack tools contribute zero alone and alongside an active tool", async () => {
  const { state, send } = gardenFixture(energyOptions(), DURABLE_TOOLS);
  const owner = state.players[OWNER]!;
  owner.tools = ["hoe", "spade", "sickle"];
  owner.energy = 20;
  owner.toolUses = { hoe: 0, spade: 1, sickle: 0 };
  assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
  assert.equal(owner.energy, 18, "exhausted hoe adds 0; spade alone reduces plant cost to 2");
  assert.deepEqual({ ...owner.toolUses }, { hoe: 0, spade: 0, sickle: 0 }, "only the active spade consumed");

  assert.equal((await send("claim", { plotId: "plot-2" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-2", crop: "turnip" }))?.ok, true);
  assert.equal(owner.energy, 14, "all discount tools are exhausted, so plant costs the base 4");
  assert.equal((await send("water", { plotId: "plot-2" }))?.ok, true);
  assert.equal((await send("harvest", { plotId: "plot-2" }))?.ok, true);
  assert.equal(owner.inventory.turnip, 1, "an exhausted harvest bonus alone adds 0");
  assert.deepEqual({ ...owner.toolUses }, { hoe: 0, spade: 0, sickle: 0 }, "depleted tools stay taxed nothing");
});

test("equip mode consumes only the active tool; an exhausted equipped tool gives nothing and switching works", async () => {
  const tools: ToolDefinition[] = [
    { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 1 },
    { id: "free-hoe", name: "Free Hoe", effect: "plantEnergyDiscount", value: 10, uses: 1 },
    { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1, uses: 1 },
  ];
  const { state, send } = gardenFixture(
    energyOptions({
      plots: [
        { plotId: "plot-1", x: 0, z: 0, width: 5, depth: 5 },
        { plotId: "plot-2", x: 10, z: 0, width: 5, depth: 5 },
        { plotId: "plot-3", x: 20, z: 0, width: 5, depth: 5 },
      ],
    }),
    tools,
    "equip",
  );
  const owner = state.players[OWNER]!;
  owner.tools = ["hoe", "free-hoe", "sickle"];
  owner.equippedTool = "hoe";
  owner.energy = 20;

  assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, true);
  assert.equal(owner.energy, 17, "equipped hoe discounts the plant");
  assert.deepEqual({ ...owner.toolUses }, { hoe: 0 }, "owned but inactive free-hoe was untouched");

  assert.equal((await send("claim", { plotId: "plot-2" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-2", crop: "turnip" }))?.ok, true);
  assert.equal(owner.energy, 13, "exhausted equipped hoe gives nothing even though free-hoe is owned");
  assert.deepEqual({ ...owner.toolUses }, { hoe: 0 }, "no other owned tool contributes in equip mode");

  owner.equippedTool = "free-hoe";
  assert.equal((await send("claim", { plotId: "plot-3" }))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-3", crop: "turnip" }))?.ok, true);
  assert.equal(owner.energy, 13, "switching to free-hoe clamps the plant cost to 0");
  assert.deepEqual({ ...owner.toolUses }, { hoe: 0, "free-hoe": 0 }, "the newly equipped tool consumed its charge");

  owner.equippedTool = "sickle";
  assert.equal((await send("water", { plotId: "plot-1" }))?.ok, true);
  const harvested = await send("harvest", { plotId: "plot-1" });
  assert.equal(harvested?.ok, true);
  if (harvested?.ok) assert.deepEqual(harvested.result, { plotId: "plot-1", crop: "turnip", count: 2 });
  assert.deepEqual(
    { ...owner.toolUses },
    { hoe: 0, "free-hoe": 0, sickle: 0 },
    "switching to the sickle consumes it for the harvest bonus",
  );
});

test("interact consumes exactly one charge per contributing tool for each nested action", async () => {
  const tools: ToolDefinition[] = [
    { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 5 },
    { id: "can", name: "Can", effect: "waterEnergyDiscount", value: 1, uses: 5 },
    { id: "scythe", name: "Scythe", effect: "harvestEnergyDiscount", value: 1, uses: 5 },
    { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1, uses: 5 },
  ];
  const { state, send } = gardenFixture(energyOptions(), tools);
  const owner = state.players[OWNER]!;
  owner.tools = ["hoe", "can", "scythe", "sickle"];
  owner.energy = 20;
  for (const [expectedAction, expectedEnergy] of [
    ["claim", 20],
    ["plant", 17],
    ["water", 16],
    ["harvest", 14],
  ] as const) {
    const result = await send("interact", {});
    assert.equal(result?.ok, true, expectedAction);
    if (result?.ok) assert.equal((result.result as { action?: string }).action, expectedAction);
    assert.equal(owner.energy, expectedEnergy, `${expectedAction} energy`);
  }
  assert.deepEqual(
    { ...owner.toolUses },
    { hoe: 4, can: 4, scythe: 4, sickle: 4 },
    "each contributing tool was consumed exactly once per nested action",
  );
  assert.equal(owner.inventory.turnip, 2, "1 base + 1 sickle bonus");
});

test("unlimited tools apply their effects without writing or consuming charges", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("uses-unlimited", questWorld({ tools: DEMO_TOOLS }));
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await acceptQuest(runtime, "sA", PLAYER_A_KEYS, "bram", clock);
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory.turnip = 1;
    clock.advance(250);
    assert.equal((await completeQuest(runtime, "sA", PLAYER_A_KEYS, "bram", clock)).ok, true);
    assert.deepEqual(player.tools, ["hoe"]);
    assert.equal(Object.hasOwn(player, "toolUses"), false, "granting unlimited tools writes no charge map");
    runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.tools, [
      { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 },
    ]);
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "claim", { plotId: "plot-1" }, clock))).ok, true);
    assert.equal(
      (await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "plant", { plotId: "plot-1", crop: "turnip" }, clock))).ok,
      true,
    );
    assert.equal(player.energy, 17, "unlimited hoe still discounts the plant cost");
    assert.equal(Object.hasOwn(player, "toolUses"), false, "consuming an unlimited tool writes no charge map");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("interest exposes uses and usesLeft only for configured tools, decrements them and isolates players", async () => {
  const tools: ToolDefinition[] = [
    { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 2 },
    { id: "can", name: "Can", effect: "waterEnergyDiscount", value: 1, uses: 3 },
    { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
  ];
  const { runtime, dataDir, clock } = await makeRuntime("uses-interest", chargeGardenWorld(tools));
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const playerA = runtime.state.players[PLAYER_A]!;
    const playerB = runtime.state.players[PLAYER_B]!;
    playerA.tools = ["hoe", "can", "sickle"];
    playerB.tools = ["hoe", "sickle"];
    playerA.toolUses = { hoe: 1, can: 5 };
    runtime.tick(100);

    assert.deepEqual(a.latestInterest().self.tools, [
      { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 2, usesLeft: 1 },
      { id: "can", name: "Can", effect: "waterEnergyDiscount", value: 1, uses: 3, usesLeft: 3 },
      { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
    ]);
    const bTools = b.latestInterest().self.tools!;
    assert.deepEqual(bTools, [
      { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 2, usesLeft: 2 },
      { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
    ]);
    assert.equal(Object.hasOwn(bTools[1]!, "uses"), false);
    assert.equal(Object.hasOwn(bTools[1]!, "usesLeft"), false);
    assert.equal(b.latestInterest().self.equippedTool, null);
    assert.notEqual(a.latestInterest().self.tools![0], b.latestInterest().self.tools![0], "tool views are fresh per player");

    // A spends one hoe charge planting and one can charge watering; B is untouched.
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "claim", { plotId: "plot-1" }, clock))).ok, true);
    assert.equal(
      (await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "plant", { plotId: "plot-1", crop: "turnip" }, clock))).ok,
      true,
    );
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "water", { plotId: "plot-1" }, clock))).ok, true);
    runtime.tick(100);
    const aAfter = a.latestInterest().self.tools!;
    assert.equal(aAfter[0]!.usesLeft, 0, "hoe decremented to zero");
    assert.equal(aAfter[1]!.usesLeft, 2, "can consumed from its clamped 3 to 2");
    assert.equal(b.latestInterest().self.tools![0]!.usesLeft, 2, "another player's charges are untouched");

    // A saved value above the configured maximum clamps on read.
    playerB.toolUses = { hoe: 99 };
    runtime.tick(100);
    assert.equal(b.latestInterest().self.tools![0]!.usesLeft, 2);
    assert.equal(b.latestInterest().self.tools![0]!.uses, 2);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("quest grants initialize charges and a repeatable re-grant refills an owned tool", async () => {
  const tools: ToolDefinition[] = [
    { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 2 },
    { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
  ];
  const bram = questNpc("bram", "errand", { items: { carrot: 1 }, tools: ["hoe", "sickle"] });
  bram.quests = bram.quests!.map((quest) => ({ ...quest, repeatable: true }));
  const { runtime, dataDir, clock } = await makeRuntime("uses-quest-grant", questWorld({ tools, npcs: [bram] }));
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    await acceptQuest(runtime, "sA", PLAYER_A_KEYS, "bram", clock);
    player.inventory.turnip = 1;
    clock.advance(250);
    assert.equal((await completeQuest(runtime, "sA", PLAYER_A_KEYS, "bram", clock)).ok, true);
    assert.deepEqual(player.tools, ["hoe", "sickle"]);
    assert.deepEqual({ ...player.toolUses }, { hoe: 2 }, "only the configured-charge tool gets a saved entry");
    runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.tools, [
      { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 2, usesLeft: 2 },
      { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
    ]);

    // Spend both hoe charges: plant, harvest the free bonus, then replant.
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "claim", { plotId: "plot-1" }, clock))).ok, true);
    assert.equal(
      (await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "plant", { plotId: "plot-1", crop: "turnip" }, clock))).ok,
      true,
    );
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "water", { plotId: "plot-1" }, clock))).ok, true);
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "harvest", { plotId: "plot-1" }, clock))).ok, true);
    assert.deepEqual({ ...player.toolUses }, { hoe: 1 }, "first plant consumed one charge; harvest bonus stayed unlimited");
    assert.equal(
      (await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "plant", { plotId: "plot-1", crop: "turnip" }, clock))).ok,
      true,
    );
    assert.deepEqual({ ...player.toolUses }, { hoe: 0 }, "second plant exhausted the hoe");

    // The repeatable quest hands out the already-owned hoe again: refill, no duplicate.
    clock.advance(250);
    await acceptQuest(runtime, "sA", PLAYER_A_KEYS, "bram", clock);
    player.inventory.turnip = 1;
    clock.advance(250);
    assert.equal((await completeQuest(runtime, "sA", PLAYER_A_KEYS, "bram", clock)).ok, true);
    assert.deepEqual(player.tools, ["hoe", "sickle"], "re-grant keeps grant order and adds no duplicate");
    assert.deepEqual({ ...player.toolUses }, { hoe: 2 }, "re-granting an owned tool refills it to full");
    runtime.tick(100);
    assert.equal(a.latestInterest().self.tools![0]!.usesLeft, 2);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("trade grants initialize tool charges and repeat trade refusal leaves them untouched", async () => {
  const tools: ToolDefinition[] = [
    { id: "can", name: "Can", effect: "waterEnergyDiscount", value: 1, uses: 3 },
    { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
  ];
  const moss: NpcDefinition = {
    id: "moss",
    name: "Moss",
    kind: "merchant",
    route: [{ x: 0.5, z: 0.5 }],
    dialogue: ["Fresh goods."],
    trades: [
      {
        id: "tool-trade",
        label: "Tool Trade",
        give: { items: { turnip: 1 } },
        receive: { tools: ["can", "sickle"] },
      },
    ],
  };
  const world = questWorld({ tools, npcs: [moss], overrides: { spawn: { x: 1, z: 0.5 } } });
  const { runtime, dataDir, clock } = await makeRuntime("uses-trade-grant", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory.turnip = 1;
    const first = await runtime.handleCommand(
      "sA",
      commandFor(runtime, PLAYER_A, "trade", { npcId: "moss", tradeId: "tool-trade" }, clock),
    );
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.deepEqual(player.tools, ["can", "sickle"]);
    assert.deepEqual({ ...player.toolUses }, { can: 3 }, "only the configured-charge tool gets a saved entry");
    runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.tools, [
      { id: "can", name: "Can", effect: "waterEnergyDiscount", value: 1, uses: 3, usesLeft: 3 },
      { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
    ]);

    // Spending a charge then repeating the trade is still refused and does not refill.
    player.toolUses!.can = 1;
    player.inventory.turnip = 1;
    const repeated = await runtime.handleCommand(
      "sA",
      commandFor(runtime, PLAYER_A, "trade", { npcId: "moss", tradeId: "tool-trade" }, clock),
    );
    assert.deepEqual(failureOf(repeated), {
      code: "trade_already_owned",
      error: "You already own that tool.",
    });
    assert.deepEqual({ ...player.toolUses }, { can: 1 }, "refused repeat trade neither refills nor clears charges");
    assert.deepEqual(player.tools, ["can", "sickle"]);
    assert.equal(player.inventory.turnip, 1, "a refused trade consumes nothing");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("tool charges persist across flush and restart, old saves start full and stale ids are ignored", async () => {
  const world = chargeGardenWorld([{ id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 3 }], 3);
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-tools-uses-persist-"));
  const clock = makeClock();
  try {
    let runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      const player = runtime.state.players[PLAYER_A]!;
      player.tools = ["hoe"];
      assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "claim", { plotId: "plot-1" }, clock))).ok, true);
      assert.equal(
        (await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "plant", { plotId: "plot-1", crop: "turnip" }, clock))).ok,
        true,
      );
      assert.deepEqual({ ...player.toolUses }, { hoe: 2 }, "a tool with no saved entry starts full");
      player.toolUses!["ghost"] = 4;
      await runtime.flush();
      const saved = JSON.parse(await readFile(runtime.storePath, "utf8")) as WorldSave;
      assert.deepEqual(saved.players[PLAYER_A]!.toolUses, { hoe: 2, ghost: 4 });
      assert.equal(validateWorldSave(saved), true);
      assert.equal(Object.hasOwn(saved, "toolUses"), false, "toolUses stays per player, never top-level");
    } finally {
      await runtime.dispose();
    }

    // Restart: remaining charges load, stale ids are ignored, and consumption continues.
    runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.deepEqual(a.latestInterest().self.tools, [
        { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 3, usesLeft: 2 },
      ]);
      assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "claim", { plotId: "plot-2" }, clock))).ok, true);
      assert.equal(
        (await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "plant", { plotId: "plot-2", crop: "turnip" }, clock))).ok,
        true,
      );
      assert.deepEqual({ ...runtime.state.players[PLAYER_A]!.toolUses }, { hoe: 1, ghost: 4 });
      await runtime.flush();
      const saved = JSON.parse(await readFile(runtime.storePath, "utf8")) as WorldSave;
      assert.deepEqual(saved.players[PLAYER_A]!.toolUses, { hoe: 1, ghost: 4 });
    } finally {
      await runtime.dispose();
    }

    // An old save without toolUses loads and the configured tool starts full.
    const savePath = path.join(dataDir, "worlds", "garden.json");
    const oldSave = JSON.parse(await readFile(savePath, "utf8")) as WorldSave;
    delete oldSave.players[PLAYER_A]!.toolUses;
    assert.equal(validateWorldSave(oldSave), true, "old save without toolUses validates");
    await writeFile(savePath, JSON.stringify(oldSave));
    runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.deepEqual(a.latestInterest().self.tools, [
        { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 3, usesLeft: 3 },
      ]);
      assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "claim", { plotId: "plot-3" }, clock))).ok, true);
      assert.equal(
        (await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "plant", { plotId: "plot-3", crop: "turnip" }, clock))).ok,
        true,
      );
      assert.deepEqual({ ...runtime.state.players[PLAYER_A]!.toolUses }, { hoe: 2 });
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("raised, lowered and removed tool uses clamp on read without rewriting saved entries", async () => {
  const hoeWorld = (uses?: number): WorldDefinition =>
    chargeGardenWorld([
      {
        id: "hoe",
        name: "Hoe",
        effect: "plantEnergyDiscount",
        value: 1,
        ...(uses === undefined ? {} : { uses }),
      },
    ]);
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-tools-uses-config-change-"));
  const clock = makeClock();
  try {
    // Seed a save with the configured maximum of 3 charges remaining.
    let runtime = await openRuntime(dataDir, hoeWorld(3), clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      const player = runtime.state.players[PLAYER_A]!;
      player.tools = ["hoe"];
      player.toolUses = { hoe: 3 };
      runtime.tick(100);
      assert.equal(a.latestInterest().self.tools![0]!.usesLeft, 3);
      await runtime.flush();
    } finally {
      await runtime.dispose();
    }

    // Raising uses keeps the saved lower remaining value.
    runtime = await openRuntime(dataDir, hoeWorld(5), clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.deepEqual(a.latestInterest().self.tools, [
        { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 5, usesLeft: 3 },
      ]);
      await runtime.flush();
    } finally {
      await runtime.dispose();
    }

    // Lowering uses clamps the saved 3 down to the new maximum 1.
    runtime = await openRuntime(dataDir, hoeWorld(1), clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.deepEqual(a.latestInterest().self.tools, [
        { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 1, usesLeft: 1 },
      ]);
      assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "claim", { plotId: "plot-1" }, clock))).ok, true);
      assert.equal(
        (await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "plant", { plotId: "plot-1", crop: "turnip" }, clock))).ok,
        true,
      );
      assert.deepEqual({ ...runtime.state.players[PLAYER_A]!.toolUses }, { hoe: 0 }, "consumption writes the clamped value minus one");
      await runtime.flush();
    } finally {
      await runtime.dispose();
    }

    // Removing uses makes the tool unlimited again; its stale saved entry is ignored and left alone.
    runtime = await openRuntime(dataDir, hoeWorld(), clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      const player = runtime.state.players[PLAYER_A]!;
      runtime.tick(100);
      assert.deepEqual(a.latestInterest().self.tools, [
        { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 },
      ]);
      assert.equal(Object.hasOwn(a.latestInterest().self.tools![0]!, "uses"), false);
      assert.equal(Object.hasOwn(a.latestInterest().self.tools![0]!, "usesLeft"), false);
      assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "claim", { plotId: "plot-2" }, clock))).ok, true);
      assert.equal(
        (await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "plant", { plotId: "plot-2", crop: "turnip" }, clock))).ok,
        true,
      );
      assert.equal(player.energy, 14, "the now-unlimited hoe still discounts the plant by 1");
      assert.deepEqual({ ...player.toolUses }, { hoe: 0 }, "stale saved charges are ignored and not rewritten");
      await runtime.flush();
      const saved = JSON.parse(await readFile(runtime.storePath, "utf8")) as WorldSave;
      assert.deepEqual(saved.players[PLAYER_A]!.toolUses, { hoe: 0 });
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("soft exports and imports neither carry nor clear tool charges", async () => {
  const tools: ToolDefinition[] = [
    { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 2 },
    { id: "can", name: "Can", effect: "waterEnergyDiscount", value: 1, uses: 2 },
  ];
  const world = chargeGardenWorld(tools);
  const source = await makeRuntime("uses-export-source", world);
  const target = await makeRuntime("uses-export-target", world);
  const fresh = await makeRuntime("uses-export-fresh", world);
  try {
    const a = new MockTransport();
    await join(source.runtime, "sA", a, PLAYER_A_KEYS, source.clock, "Ada");
    const sourcePlayer = source.runtime.state.players[PLAYER_A]!;
    sourcePlayer.tools = ["hoe"];
    sourcePlayer.toolUses = { hoe: 1 };
    sourcePlayer.inventory = { turnip: 2 };
    const envelope = source.runtime.createPlayerExport(PLAYER_A);
    const keys = envelope.payload.entries.map((entry) => entry.key);
    assert.equal(keys.some((key) => /tool|uses/i.test(key)), false, "exports never include tool state");
    assert.equal(JSON.stringify(envelope).includes("toolUses"), false);
    assert.equal(JSON.stringify(envelope).includes('"hoe"'), false);

    const targetPlayer = ensureStoredPlayer(target.runtime.state, PLAYER_A, "Ada", 100);
    targetPlayer.tools = ["hoe", "can"];
    targetPlayer.toolUses = { hoe: 0, can: 2 };
    target.clock.advance(1000);
    fresh.clock.advance(1000);
    const merged = target.runtime.importSoft({
      envelope,
      mode: "merge",
      sourceManifest: source.runtime.manifest,
      now: target.clock.seconds(),
    });
    assert.equal(merged.ok, true, JSON.stringify(merged));
    assert.deepEqual(targetPlayer.toolUses, { hoe: 0, can: 2 }, "merge imports neither carry nor clear charges");
    assert.deepEqual(targetPlayer.tools, ["hoe", "can"], "imports never clear owned tools");
    assert.equal(targetPlayer.inventory.turnip, 2, "portable inventory still imports");

    const created = fresh.runtime.importSoft({
      envelope: source.runtime.createPlayerExport(PLAYER_A),
      mode: "new-character",
      sourceManifest: source.runtime.manifest,
      now: fresh.clock.seconds(),
    });
    assert.equal(created.ok, true, JSON.stringify(created));
    assert.equal(Object.hasOwn(fresh.runtime.state.players[PLAYER_A]!, "toolUses"), false);
    assert.equal(Object.hasOwn(fresh.runtime.state.players[PLAYER_A]!, "tools"), false);
  } finally {
    await source.runtime.dispose();
    await target.runtime.dispose();
    await fresh.runtime.dispose();
    await rm(source.dataDir, { recursive: true, force: true });
    await rm(target.dataDir, { recursive: true, force: true });
    await rm(fresh.dataDir, { recursive: true, force: true });
  }
});

test("portal tickets neither carry nor clear tool charges", async () => {
  const world = chargeGardenWorld([{ id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1, uses: 2 }]);
  const { runtime, dataDir, clock } = await makeRuntime("uses-portal", world);
  try {
    const player = ensureStoredPlayer(runtime.state, PLAYER_A, "Ada", 100);
    player.tools = ["hoe"];
    player.toolUses = { hoe: 1 };
    const nowSec = Math.floor(clock.nowMs / 1000);
    const ticket = createPortalTicket(
      {
        rulesetHash: runtime.manifest.rulesetHash,
        playerPubkey: PLAYER_A,
        sourceServerId: runtime.manifest.serverId,
        targetWorldId: runtime.world.worldId,
        targetShardId: runtime.world.shardId,
        nonce: "uses-portal-nonce-1",
        issuedAt: nowSec,
        expiresAt: nowSec + 120,
      },
      runtime.config.keypair.secretKey,
      PLAYER_A_KEYS.secretKey,
    );
    assert.equal(JSON.stringify(ticket).includes("toolUses"), false);
    assert.equal(JSON.stringify(ticket).includes("hoe"), false);
    const accepted = runtime.acceptPortal(ticket, runtime.manifest, nowSec);
    assert.equal(accepted.ok, true, JSON.stringify(accepted));
    assert.deepEqual({ ...player.toolUses }, { hoe: 1 }, "portal acceptance does not clear or alter charges");
    assert.deepEqual(player.tools, ["hoe"]);
    await runtime.flush();
    const saved = JSON.parse(await readFile(runtime.storePath, "utf8")) as WorldSave;
    assert.deepEqual(saved.players[PLAYER_A]!.toolUses, { hoe: 1 });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});
