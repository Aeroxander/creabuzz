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
import type { CommandResult, FeatureContext } from "@creaton/game-world-sdk";
import { DEFAULT_WORLDS } from "../src/cli.js";
import {
  MAX_PLAYER_TOOLS,
  MAX_QUEST_REWARD_TOOLS,
  MAX_TOOL_DISCOUNT,
  MAX_TOOL_HARVEST_BONUS,
  MAX_TOOL_ID_LENGTH,
  MAX_TOOL_NAME_LENGTH,
  MAX_TOOLS,
  MIN_TOOL_HARVEST_BONUS,
  MIN_TOOLS,
  SUPPORTED_TOOL_EFFECTS,
  resolveHostConfig,
  type NpcDefinition,
  type NpcDialogueTreeDefinition,
  type NpcQuestRewardDefinition,
  type ResolvedToolDefinition,
  type ToolDefinition,
  type ToolEffect,
  type WorldDefinition,
  type WorldHostConfig,
} from "../src/config.js";
import {
  createGardenModule,
  NOT_ENOUGH_ENERGY_CODE,
  NOT_ENOUGH_ENERGY_ERROR,
  type GardenOptions,
} from "../src/garden.js";
import {
  manifestForWorld,
  WorldRuntime,
  type InterestPayload,
  type SessionTransport,
} from "../src/runtime.js";
import { createWorldHost } from "../src/server.js";
import {
  emptyWorldSave,
  ensureStoredPlayer,
  getStoredQuestStatus,
  setStoredQuestStatus,
  softStateOf,
  validateWorldSave,
  type WorldSave,
} from "../src/state.js";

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

async function openRuntime(dataDir: string, world: WorldDefinition, clock: Clock): Promise<WorldRuntime> {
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
  return WorldRuntime.create({ world: resolvedWorld, config, manifest, now: () => clock.nowMs });
}

async function makeRuntime(label: string, world: WorldDefinition, clock = makeClock()) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-tools-${label}-`));
  const runtime = await openRuntime(dataDir, world, clock);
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

// ---------------------------------------------------------------------------
// Garden effects
// ---------------------------------------------------------------------------

function gardenFixture(options: GardenOptions, tools?: readonly ToolDefinition[]) {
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
  const module = createGardenModule(options, undefined, tools);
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

// ---------------------------------------------------------------------------
// Demo configs and flow
// ---------------------------------------------------------------------------

test("both demo configs configure the three tools and Bram's Hoe reward, and both worlds still open", async () => {
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ] as const) {
    for (const world of worlds) {
      assert.deepEqual(world.tools, DEMO_TOOLS, `${label}/${world.worldId}: raw tools`);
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
      assert.deepEqual(world.tools, DEMO_TOOLS, `${label}/${world.worldId}: resolved tools`);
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
        assert.deepEqual(world.tools, DEMO_TOOLS, `${label}/${world.worldId}: /worlds tools`);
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
        assert.deepEqual(player.inventory, { carrot: 2 }, `${label}: carrot reward still applies`);

        runtime.tick(100);
        assert.deepEqual(
          a.latestInterest().self.tools,
          [{ id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 }],
          `${label}: Hoe exposed in self.tools`,
        );

        // The demo garden starts at 100 energy and charges 5 per plant; the Hoe
        // turns that into 4, so planting after the errand leaves 96.
        assert.equal(player.energy, 100, `${label}: starting energy`);
        assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "claim", { plotId: "plot-1" }, clock))).ok, true);
        const planted = await runtime.handleCommand(
          "sA",
          commandFor(runtime, PLAYER_A, "plant", { plotId: "plot-1", crop: "turnip" }, clock),
        );
        assert.equal(planted.ok, true, `${label}: plant with Hoe`);
        assert.equal(player.energy, 96, `${label}: plant cost 5 - 1 = 4`);
      } finally {
        await runtime.dispose();
      }
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  }
});
