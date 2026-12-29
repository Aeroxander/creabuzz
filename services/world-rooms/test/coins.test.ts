import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createPlayerSessionProofEvent,
  serverKeypairFromHex,
  type CommandEnvelope,
  type JsonValue,
  type ServerKeypair,
} from "@creaton/game-framework";
import { issuePortalTicket, type CommandResult } from "@creaton/game-world-sdk";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  MAX_COINS,
  resolveHostConfig,
  type NpcDefinition,
  type NpcDialogueTreeDefinition,
  type NpcQuestDefinition,
  type NpcTradeDefinition,
  type ResolvedWorldDefinition,
  type ToolDefinition,
  type WorldDefinition,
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
  addStoredCoins,
  effectiveCoins,
  emptyWorldSave,
  ensureStoredPlayer,
  setStoredCoins,
  softStateOf,
  validateWorldSave,
  type StoredPlayer,
  type WorldSave,
} from "@creaton/game-mmorpg";

const HOST_KEYS = serverKeypairFromHex("66".repeat(32));
const PLAYER_A_KEYS = serverKeypairFromHex("11".repeat(32));
const PLAYER_B_KEYS = serverKeypairFromHex("22".repeat(32));
const PLAYER_A = PLAYER_A_KEYS.pubkey;
const PLAYER_B = PLAYER_B_KEYS.pubkey;
const RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  interest: { enterRadius: 100, exitRadius: 110, cellSize: 20 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};
const START_MS = 1_700_000_000_000;
const POSE = { x: 0.5, z: 0.5 };
const SPAWN = { x: 1, z: 0.5 };
const QUEST_ENERGY = { max: 10, starting: 4, plantCost: 1, waterCost: 1, harvestCost: 1, regenPerSecond: 0 };
const DEFAULT_TOOLS: ToolDefinition[] = [
  { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 },
  { id: "watering-can", name: "Watering Can", effect: "waterEnergyDiscount", value: 1 },
  { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
];
const HOE = DEFAULT_TOOLS[0]!;

// ---------------------------------------------------------------------------
// Generic helpers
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
  countEvents(type: string): number {
    return this.events(type).length;
  }
  latestEvent(type: string): any {
    const events = this.events(type);
    return events[events.length - 1];
  }
}

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function failureOf(result: CommandResult): { code?: string; error: string } {
  if (result.ok) throw new Error(`expected a failed command, got ${JSON.stringify(result)}`);
  return { code: result.code, error: result.error };
}

function successOf(result: CommandResult): Record<string, any> {
  if (!result.ok) throw new Error(`expected a successful command, got ${JSON.stringify(result)}`);
  return result.result as Record<string, any>;
}

// ---------------------------------------------------------------------------
// Config helpers and fixtures
// ---------------------------------------------------------------------------

function resolveWorldsRaw(worlds: unknown[]): ResolvedWorldDefinition[] {
  return resolveHostConfig({
    serverId: "coins-config-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-coins-config-unused",
    keypair: HOST_KEYS,
    ruleset: { rules: RULES },
    worlds: worlds as WorldDefinition[],
  }).worlds;
}

function resolveWorlds(worlds: WorldDefinition[]): ResolvedWorldDefinition[] {
  return resolveWorldsRaw(worlds);
}

function rawPlaza(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { worldId: "plaza", name: "Plaza", kind: "plaza", playerCapacity: 8, ...overrides };
}

function assertWorldsRejected(world: unknown, expected: string): void {
  assert.throws(() => resolveWorldsRaw([world]), { message: expected });
}

const CONFIG_QUEST_TREE: NpcDialogueTreeDefinition = {
  start: "greet",
  nodes: [
    {
      id: "greet",
      text: "Hello.",
      choices: [
        { id: "accept", label: "Accept", next: "accepted", acceptQuest: "q1" },
        { id: "turnin", label: "Turn in", next: "done", completeQuest: "q1" },
      ],
    },
    { id: "accepted", text: "Accepted.", choices: [] },
    { id: "done", text: "Done.", choices: [] },
  ],
};

function rawQuest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "q1",
    title: "Quest One",
    need: { item: "turnip", count: 1 },
    reward: { items: { carrot: 1 } },
    ...overrides,
  };
}

function questConfigWorld(
  quests: unknown,
  options: { coins?: unknown; omitCoins?: boolean; tools?: unknown; energy?: boolean } = {},
): Record<string, unknown> {
  const garden = options.energy === true;
  return rawPlaza({
    worldId: garden ? "garden" : "plaza",
    kind: garden ? "garden" : "plaza",
    ...(garden ? { garden: { growSeconds: 0, energy: { ...QUEST_ENERGY } } } : {}),
    ...(options.omitCoins ? {} : { coins: options.coins === undefined ? { starting: 10 } : options.coins }),
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    npcs: [
      {
        id: "guide",
        name: "Guide",
        kind: "elder",
        route: [{ ...POSE }],
        dialogueTree: CONFIG_QUEST_TREE,
        quests,
      },
    ],
  });
}

function rawTrade(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "exchange",
    label: "Exchange",
    give: { items: { turnip: 2 } },
    receive: { items: { carrot: 2 } },
    ...overrides,
  };
}

function tradeConfigWorld(
  trades: unknown,
  options: { coins?: unknown; omitCoins?: boolean; tools?: unknown; omitTools?: boolean } = {},
): Record<string, unknown> {
  return rawPlaza({
    ...(options.omitTools ? {} : { tools: options.tools === undefined ? DEFAULT_TOOLS : options.tools }),
    ...(options.omitCoins ? {} : { coins: options.coins === undefined ? { starting: 10 } : options.coins }),
    npcs: [
      {
        id: "pip",
        name: "Pip",
        kind: "merchant",
        route: [{ ...POSE }],
        dialogue: ["Fresh goods."],
        ...(trades === undefined ? {} : { trades }),
      },
    ],
  });
}

function assertTradeRejected(
  trades: unknown,
  expected: string,
  options: { omitCoins?: boolean; tools?: unknown; omitTools?: boolean } = {},
): void {
  assertWorldsRejected(tradeConfigWorld(trades, options), expected);
}

// ---------------------------------------------------------------------------
// Runtime helpers and fixtures
// ---------------------------------------------------------------------------

function tradeNpc(trades: NpcTradeDefinition[]): NpcDefinition {
  return {
    id: "pip",
    name: "Pip",
    kind: "merchant",
    route: [{ ...POSE }],
    dialogue: ["Fresh goods."],
    trades,
  };
}

function runtimeTradeWorld(
  trades: NpcTradeDefinition[],
  options: { starting?: number; noCoins?: boolean; tools?: ToolDefinition[]; omitTools?: boolean } = {},
): WorldDefinition {
  return {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { ...SPAWN },
    ...(options.noCoins ? {} : { coins: { starting: options.starting ?? 10 } }),
    ...(options.omitTools ? {} : { tools: options.tools ?? DEFAULT_TOOLS }),
    npcs: [tradeNpc(trades)],
  };
}

function questTreeFor(questIds: string[]): NpcDialogueTreeDefinition {
  const choices = questIds.flatMap((questId, index) => [
    { id: `accept-${index}`, label: `Accept ${questId}`, next: "accepted", acceptQuest: questId },
    { id: `turnin-${index}`, label: `Turn in ${questId}`, next: "done", completeQuest: questId },
  ]);
  return {
    start: "greet",
    nodes: [
      { id: "greet", text: "Hello.", choices },
      { id: "accepted", text: "Accepted.", choices: [] },
      { id: "done", text: "Done.", choices: [] },
    ],
  };
}

function questNpc(quests: NpcQuestDefinition[]): NpcDefinition {
  return {
    id: "guide",
    name: "Guide",
    kind: "elder",
    route: [{ ...POSE }],
    dialogueTree: questTreeFor(quests.map((quest) => quest.id)),
    quests,
  };
}

function runtimeQuestWorld(
  quests: NpcQuestDefinition[],
  options: { starting?: number; noCoins?: boolean; tools?: ToolDefinition[]; energy?: boolean } = {},
): WorldDefinition {
  const garden = options.energy === true;
  return {
    worldId: garden ? "garden" : "plaza",
    name: "World",
    kind: garden ? "garden" : "plaza",
    playerCapacity: 8,
    spawn: { ...SPAWN },
    ...(garden ? { garden: { growSeconds: 0, energy: { ...QUEST_ENERGY } } } : {}),
    ...(options.noCoins ? {} : { coins: { starting: options.starting ?? 0 } }),
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    npcs: [questNpc(quests)],
  };
}

async function openRuntime(
  dataDir: string,
  world: WorldDefinition,
  clock: Clock,
  moderation?: RuntimeModeration,
): Promise<WorldRuntime> {
  const config = resolveHostConfig({
    serverId: "coins-host",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "coins-runtime-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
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

async function makeRuntime(
  label: string,
  world: WorldDefinition,
  options: { moderation?: RuntimeModeration; clock?: Clock } = {},
) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-coins-${label}-`));
  const clock = options.clock ?? makeClock();
  const runtime = await openRuntime(dataDir, world, clock, options.moderation);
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
      nonce: `coins-auth-${authCounter}`,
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
    commandId: `coins-cmd-${commandCounter}`,
    playerPubkey,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type,
    payload,
    issuedAt: Math.floor(clock.nowMs / 1000),
  };
}

async function tradeAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  npcId: unknown,
  tradeId: unknown,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  return runtime.handleCommand(
    sessionId,
    commandFor(runtime, playerPubkey, "trade", { npcId, tradeId } as JsonValue, clock),
  );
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
  choiceId: string,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  return runtime.handleCommand(
    sessionId,
    commandFor(runtime, playerPubkey, "talk", { npcId, choiceId } as JsonValue, clock),
  );
}

/** Restart the conversation and select one choice, respecting the talk cooldown. */
async function choose(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  npcId: string,
  choiceId: string,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  clock.advance(250);
  const started = await talkAs(runtime, sessionId, playerPubkey, npcId, clock);
  assert.equal(started.ok, true, `talk failed: ${JSON.stringify(started)}`);
  clock.advance(250);
  return talkChoiceAs(runtime, sessionId, playerPubkey, npcId, choiceId, clock);
}

function mutablePlayerState(runtime: WorldRuntime, pubkey: string): Record<string, any> {
  const player = runtime.state.players[pubkey]!;
  return plain({
    inventory: player.inventory,
    tools: player.tools,
    coins: player.coins,
    tradeCounts: player.tradeCounts,
    quests: player.quests,
  });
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

function makeSave(): WorldSave {
  const save = emptyWorldSave("plaza", "main", "plaza", "ruleset-hash", "seed", 20);
  ensureStoredPlayer(save, PLAYER_A, "Ada", 1);
  return save;
}

// ---------------------------------------------------------------------------
// Config: world coins
// ---------------------------------------------------------------------------

test("world coins config accepts object defaults and bounds, drops unknown fields, and keeps coin-free shapes", () => {
  const absent = resolveWorlds([rawPlaza() as unknown as WorldDefinition])[0]!;
  assert.equal(Object.hasOwn(absent, "coins"), false, "coin-free resolved worlds have no coins key");
  assert.equal(JSON.stringify(absent).includes('"coins"'), false);

  const defaults = resolveWorldsRaw([rawPlaza({ coins: {} })])[0]!;
  assert.deepEqual(defaults.coins, { starting: 0 });
  assert.deepEqual(Object.keys(defaults.coins!), ["starting"]);

  const custom = resolveWorldsRaw([rawPlaza({ coins: { starting: 25, bogus: "drop me" } })])[0]!;
  assert.deepEqual(custom.coins, { starting: 25 });
  assert.equal(Object.hasOwn(custom, "coins"), true);
  assert.deepEqual(
    Object.keys(custom).filter((key) => key !== "coins"),
    Object.keys(absent),
    "only the configured world gains a coins key",
  );

  assert.equal(resolveWorldsRaw([rawPlaza({ coins: { starting: 0 } })])[0]!.coins!.starting, 0);
  assert.equal(
    resolveWorldsRaw([rawPlaza({ coins: { starting: MAX_COINS } })])[0]!.coins!.starting,
    MAX_COINS,
  );

  for (const bad of [null, [], "5", 5, true]) {
    assertWorldsRejected(rawPlaza({ coins: bad }), 'world-host: world "plaza" coins must be an object');
  }
  for (const bad of [-1, 1.5, "5", null, MAX_COINS + 1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertWorldsRejected(
      rawPlaza({ coins: { starting: bad } }),
      `world-host: world "plaza" coins.starting must be an integer between 0 and ${MAX_COINS}`,
    );
  }
});

// ---------------------------------------------------------------------------
// Config: quest reward coins
// ---------------------------------------------------------------------------

test("quest rewards accept coins only with configured world coins, in bounds, and keep coin-free resolved shapes", () => {
  const coinOnly = resolveWorldsRaw([questConfigWorld([rawQuest({ reward: { coins: 5 } })])])[0]!;
  assert.deepEqual(coinOnly.npcs[0]!.quests![0]!.reward, { items: {}, energy: null, coins: 5 });

  const withTools = resolveWorldsRaw([
    questConfigWorld([rawQuest({ reward: { coins: 5, tools: ["hoe"] } })], { tools: DEFAULT_TOOLS }),
  ])[0]!;
  assert.deepEqual(withTools.npcs[0]!.quests![0]!.reward, {
    items: {},
    energy: null,
    tools: ["hoe"],
    coins: 5,
  });

  const combined = resolveWorldsRaw([
    questConfigWorld(
      [rawQuest({ reward: { items: { carrot: 1 }, energy: 2, tools: ["hoe"], coins: MAX_COINS } })],
      { tools: DEFAULT_TOOLS, energy: true },
    ),
  ])[0]!;
  assert.deepEqual(combined.npcs[0]!.quests![0]!.reward, {
    items: { carrot: 1 },
    energy: 2,
    tools: ["hoe"],
    coins: MAX_COINS,
  });

  const rewardPrefix = 'world-host: npc "guide" quests[0].reward';
  for (const bad of [0, -1, 1.5, "5", null, MAX_COINS + 1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertWorldsRejected(
      questConfigWorld([rawQuest({ reward: { coins: bad } })]),
      `${rewardPrefix}.coins must be an integer between 1 and ${MAX_COINS}`,
    );
  }

  // Without configured world coins the field is rejected outright, including a
  // coins-only reward, and the legacy empty-reward wording is unchanged.
  assertWorldsRejected(
    questConfigWorld([rawQuest({ reward: { coins: 5 } })], { omitCoins: true }),
    `${rewardPrefix}.coins is only allowed when the world configures coins`,
  );
  assertWorldsRejected(
    questConfigWorld([rawQuest({ reward: { items: { carrot: 1 }, coins: 5 } })], { omitCoins: true }),
    `${rewardPrefix}.coins is only allowed when the world configures coins`,
  );
  assertWorldsRejected(
    questConfigWorld([rawQuest({ reward: {} })]),
    `${rewardPrefix} must supply items, energy, tools or coins`,
  );
  assertWorldsRejected(
    questConfigWorld([rawQuest({ reward: {} })], { omitCoins: true }),
    `${rewardPrefix} must supply items, energy or tools`,
  );

  const coinFree = resolveWorldsRaw([
    questConfigWorld(
      [rawQuest({ reward: { items: { carrot: 1 }, energy: 2, tools: ["hoe"] } })],
      { omitCoins: true, tools: DEFAULT_TOOLS, energy: true },
    ),
  ])[0]!;
  const coinFreeReward = coinFree.npcs[0]!.quests![0]!.reward;
  assert.deepEqual(coinFreeReward, { items: { carrot: 1 }, energy: 2, tools: ["hoe"] });
  assert.equal(Object.hasOwn(coinFreeReward, "coins"), false, "coin-free rewards keep their exact shape");
  assert.deepEqual(Object.keys(coinFreeReward), ["items", "energy", "tools"]);

  const coinFreePlain = resolveWorldsRaw([questConfigWorld([rawQuest()], { omitCoins: true })])[0]!;
  assert.deepEqual(coinFreePlain.npcs[0]!.quests![0]!.reward, { items: { carrot: 1 }, energy: null });
  assert.deepEqual(Object.keys(coinFreePlain.npcs[0]!.quests![0]!.reward), ["items", "energy"]);
});

// ---------------------------------------------------------------------------
// Config: trade coins
// ---------------------------------------------------------------------------

test("trades accept give/receive coins in bounds only with configured world coins and keep mixed and coin-free shapes", () => {
  const coinGive = resolveWorldsRaw([
    tradeConfigWorld([rawTrade({ give: { coins: 5 } })]),
  ])[0]!;
  assert.deepEqual(coinGive.npcs[0]!.trades![0]!.give, { items: {}, coins: 5 });
  assert.deepEqual(coinGive.npcs[0]!.trades![0]!.receive, { items: { carrot: 2 }, tools: [] });
  assert.deepEqual(Object.keys(coinGive.npcs[0]!.trades![0]!.give), ["items", "coins"]);

  const coinReceive = resolveWorldsRaw([
    tradeConfigWorld([rawTrade({ receive: { coins: MAX_COINS } })]),
  ])[0]!;
  assert.deepEqual(coinReceive.npcs[0]!.trades![0]!.give, { items: { turnip: 2 } });
  assert.deepEqual(coinReceive.npcs[0]!.trades![0]!.receive, { items: {}, tools: [], coins: MAX_COINS });
  assert.deepEqual(Object.keys(coinReceive.npcs[0]!.trades![0]!.receive), ["items", "tools", "coins"]);

  const mixed = resolveWorldsRaw([
    tradeConfigWorld(
      [
        rawTrade({
          give: { items: { turnip: 1 }, coins: 2, ignored: true },
          receive: { items: { carrot: 1 }, tools: ["hoe"], coins: 3, ignored: true },
        }),
      ],
      { tools: DEFAULT_TOOLS },
    ),
  ])[0]!;
  assert.deepEqual(mixed.npcs[0]!.trades![0]!.give, { items: { turnip: 1 }, coins: 2 });
  assert.deepEqual(mixed.npcs[0]!.trades![0]!.receive, { items: { carrot: 1 }, tools: ["hoe"], coins: 3 });

  const coinTrade = resolveWorldsRaw([
    tradeConfigWorld([
      rawTrade({ give: { coins: 1 }, receive: { coins: 1 } }),
    ]),
  ])[0]!;
  assert.deepEqual(coinTrade.npcs[0]!.trades![0]!.give, { items: {}, coins: 1 });
  assert.deepEqual(coinTrade.npcs[0]!.trades![0]!.receive, { items: {}, tools: [], coins: 1 });

  const givePrefix = 'world-host: npc "pip" trades[0].give.coins';
  const receivePrefix = 'world-host: npc "pip" trades[0].receive.coins';
  for (const bad of [0, -1, 1.5, "5", null, MAX_COINS + 1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertTradeRejected(
      [rawTrade({ give: { coins: bad } })],
      `${givePrefix} must be an integer between 1 and ${MAX_COINS}`,
    );
    assertTradeRejected(
      [rawTrade({ receive: { coins: bad } })],
      `${receivePrefix} must be an integer between 1 and ${MAX_COINS}`,
    );
  }

  // Without configured world coins every coin field is rejected outright,
  // including coin-only sides, while the legacy errors stay unchanged.
  for (const trade of [
    rawTrade({ give: { coins: 5 } }),
    rawTrade({ give: { items: { turnip: 1 }, coins: 5 } }),
  ]) {
    assertTradeRejected(
      [trade],
      `${givePrefix} is only allowed when the world configures coins`,
      { omitCoins: true },
    );
  }
  for (const trade of [
    rawTrade({ receive: { coins: 5 } }),
    rawTrade({ receive: { items: { carrot: 1 }, coins: 5 } }),
  ]) {
    assertTradeRejected(
      [trade],
      `${receivePrefix} is only allowed when the world configures coins`,
      { omitCoins: true },
    );
  }
  assertTradeRejected(
    [rawTrade({ give: {} })],
    'world-host: npc "pip" trades[0].give must supply items or coins',
  );
  assertTradeRejected(
    [rawTrade({ receive: {} })],
    'world-host: npc "pip" trades[0].receive must supply items, tools or coins',
  );
  assertTradeRejected(
    [rawTrade({ give: {} })],
    'world-host: npc "pip" trades[0].give.items must be an object',
    { omitCoins: true },
  );
  assertTradeRejected(
    [rawTrade({ receive: {} })],
    'world-host: npc "pip" trades[0].receive must supply items or tools',
    { omitCoins: true },
  );

  const coinFree = resolveWorldsRaw([
    tradeConfigWorld([rawTrade({ receive: { items: { carrot: 2 }, tools: ["hoe"] } })], {
      omitCoins: true,
      tools: DEFAULT_TOOLS,
    }),
  ])[0]!;
  const trade = coinFree.npcs[0]!.trades![0]!;
  assert.deepEqual(trade.give, { items: { turnip: 2 } });
  assert.deepEqual(trade.receive, { items: { carrot: 2 }, tools: ["hoe"] });
  assert.deepEqual(Object.keys(trade.give), ["items"]);
  assert.deepEqual(Object.keys(trade.receive), ["items", "tools"]);
  assert.equal(JSON.stringify(trade).includes('"coins"'), false);
});

// ---------------------------------------------------------------------------
// Config: demos fund the seed shop
// ---------------------------------------------------------------------------

test("demo CLI defaults and examples/local.json fund the seed shop with 30 starting coins", async () => {
  const parsed = JSON.parse(
    await readFile(new URL("../examples/local.json", import.meta.url), "utf8"),
  ) as { worlds: WorldDefinition[] };
  assert.ok(Array.isArray(parsed.worlds) && parsed.worlds.length > 0);
  for (const [label, rawWorlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", parsed.worlds],
  ] as const) {
    for (const raw of rawWorlds) {
      assert.deepEqual((raw as { coins?: unknown }).coins, { starting: 30 }, `${label}/${raw.worldId}: raw coins`);
    }
    for (const resolved of resolveWorlds(rawWorlds)) {
      assert.deepEqual(resolved.coins, { starting: 30 }, `${label}/${resolved.worldId}: resolved coins`);
    }
  }
  // The garden's seed shop is the coin sink; each coin-priced seed trade names
  // a seed item that the crop table consumes.
  const garden = resolveWorlds(DEFAULT_WORLDS).find((world) => world.worldId === "garden")!;
  const seedItems = new Set(Object.values(garden.garden!.cropTable!).map((crop) => crop.seedItem));
  const pip = garden.npcs.find((npc) => npc.id === "pip")!;
  const seedTrades = pip.trades!.filter((trade) => trade.give.coins !== undefined);
  assert.equal(seedTrades.length, 15);
  for (const trade of seedTrades) {
    assert.equal(trade.stock, null, `${trade.id}: seed trades are unlimited`);
    assert.ok(trade.give.coins! > 0);
    assert.equal(Object.keys(trade.receive.items).length, 1);
    assert.ok(seedItems.has(Object.keys(trade.receive.items)[0]!), `${trade.id}: sells a configured seed`);
    assert.equal(trade.receive.tools?.length ?? 0, 0);
  }
});

// ---------------------------------------------------------------------------
// Save state
// ---------------------------------------------------------------------------

test("validateWorldSave accepts optional non-negative integer coins and rejects malformed or out-of-range balances", () => {
  const oldSave = makeSave();
  assert.equal(Object.hasOwn(oldSave.players[PLAYER_A]!, "coins"), false, "old saves have no coins");
  assert.equal(validateWorldSave(oldSave), true);
  assert.equal(validateWorldSave(JSON.parse(JSON.stringify(oldSave))), true);

  for (const valid of [0, 1, 500, MAX_COINS]) {
    const candidate = makeSave();
    candidate.players[PLAYER_A]!.coins = valid;
    assert.equal(validateWorldSave(candidate), true, `coins=${valid} should load`);
  }

  for (const invalid of [-1, 1.5, "5", null, true, MAX_COINS + 1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const candidate = makeSave();
    (candidate.players[PLAYER_A] as unknown as { coins: unknown }).coins = invalid;
    assert.equal(validateWorldSave(candidate), false, `coins=${String(invalid)} must be rejected`);
  }
});

test("coin helpers fall back to the configured starting balance, first-write the stored balance and clamp at both bounds", () => {
  const coins = { starting: 10 };
  const player: StoredPlayer = {
    pubkey: PLAYER_A,
    name: "Ada",
    x: 0,
    z: 0,
    yaw: 0,
    inventory: {},
    profile: {},
    updatedAt: 1,
  };

  assert.equal(Object.hasOwn(player, "coins"), false);
  assert.equal(effectiveCoins(player, coins), 10, "absent balance uses the starting balance");
  assert.equal(effectiveCoins(player, undefined), 0, "coin-free worlds ignore any balance");
  player.coins = 7;
  assert.equal(effectiveCoins(player, coins), 7);
  assert.equal(effectiveCoins(player, undefined), 0, "stale stored coins are ignored without world coins");

  // The first addition writes the effective balance, not just the delta.
  assert.equal(addStoredCoins(player, coins, 5), 12);
  assert.equal(player.coins, 12);

  assert.equal(setStoredCoins(player, -5), 0);
  assert.equal(player.coins, 0);
  assert.equal(setStoredCoins(player, MAX_COINS + 100), MAX_COINS);
  assert.equal(player.coins, MAX_COINS);
  assert.equal(addStoredCoins(player, coins, 50), MAX_COINS, "additions clamp at the maximum");
  assert.equal(addStoredCoins(player, coins, -25), MAX_COINS - 25);
  assert.equal(effectiveCoins(player, undefined), 0, "coin-free worlds still report zero");

  const fresh = { ...player } as StoredPlayer;
  delete fresh.coins;
  assert.equal(addStoredCoins(fresh, { starting: MAX_COINS - 3 }, 10), MAX_COINS);
  const negative = { ...player } as StoredPlayer;
  delete negative.coins;
  assert.equal(addStoredCoins(negative, { starting: 0 }, -10), 0, "helpers never produce a negative balance");
});

test("coin balances persist across flush and restart, old saves without coins open at the starting balance, and absent balances stay unwritten", async () => {
  const sell: NpcTradeDefinition = {
    id: "sell-turnips",
    label: "Sell Turnips",
    give: { items: { turnip: 2 } },
    receive: { coins: 6 },
  };
  const clock = makeClock();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-coins-persist-"));
  let runtime = await openRuntime(dataDir, runtimeTradeWorld([sell], { starting: 10 }), clock);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    assert.equal(Object.hasOwn(player, "coins"), false, "joining does not write the starting balance");
    runtime.tick(100);
    assert.equal(a.latestInterest().self.coins, 10, "interest exposes the effective starting balance");

    player.inventory.turnip = 2;
    const sold = await tradeAs(runtime, "sA", PLAYER_A, "pip", "sell-turnips", clock);
    assert.equal(sold.ok, true, JSON.stringify(sold));
    assert.equal(player.coins, 16, "the first coin receipt writes starting plus the delta");

    await runtime.flush();
    const savedPath = runtime.storePath;
    const saved = JSON.parse(await readFile(savedPath, "utf8")) as WorldSave;
    assert.equal(saved.players[PLAYER_A]!.coins, 16);
    assert.equal(Object.hasOwn(saved, "coins"), false, "coins are per-player, never top-level");
    assert.equal(validateWorldSave(saved), true);
    await runtime.dispose();

    // Restart: the stored balance persists.
    runtime = await openRuntime(dataDir, runtimeTradeWorld([sell], { starting: 10 }), clock);
    try {
      const restarted = new MockTransport();
      await join(runtime, "sA-restarted", restarted, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.equal(runtime.state.players[PLAYER_A]!.coins, 16);
      assert.equal(restarted.latestInterest().self.coins, 16);
      await runtime.flush();
    } finally {
      await runtime.dispose();
    }

    // An old save with the coin field removed still loads and falls back to the
    // configured starting balance, without writing a balance on join.
    const oldRaw = await readFile(savedPath, "utf8");
    const oldSave = JSON.parse(oldRaw) as WorldSave;
    delete oldSave.players[PLAYER_A]!.coins;
    await writeFile(savedPath, JSON.stringify(oldSave));
    assert.equal(validateWorldSave(oldSave), true);

    runtime = await openRuntime(dataDir, runtimeTradeWorld([sell], { starting: 10 }), clock);
    try {
      const reopened = new MockTransport();
      await join(runtime, "sA-old", reopened, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.equal(reopened.latestInterest().self.coins, 10);
      assert.equal(Object.hasOwn(runtime.state.players[PLAYER_A]!, "coins"), false);
    } finally {
      await runtime.dispose();
    }
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("soft exports, soft imports and portal tickets neither carry nor clear host-local coins, and coin-free soft state stays unchanged", async () => {
  const sell: NpcTradeDefinition = {
    id: "sell-turnips",
    label: "Sell Turnips",
    give: { items: { turnip: 2 } },
    receive: { coins: 6 },
  };
  const source = await makeRuntime("soft-source", runtimeTradeWorld([sell], { starting: 5 }));
  const target = await makeRuntime("soft-target", runtimeTradeWorld([sell], { starting: 50 }));
  const fresh = await makeRuntime("soft-fresh", runtimeTradeWorld([sell], { starting: 50 }));
  try {
    const a = new MockTransport();
    await join(source.runtime, "sA", a, PLAYER_A_KEYS, source.clock, "Ada");
    source.runtime.state.players[PLAYER_A]!.inventory.turnip = 2;
    assert.equal((await tradeAs(source.runtime, "sA", PLAYER_A, "pip", "sell-turnips", source.clock)).ok, true);
    assert.equal(source.runtime.state.players[PLAYER_A]!.coins, 11);

    const envelope = source.runtime.createPlayerExport(PLAYER_A);
    const exportRaw = JSON.stringify(envelope);
    assert.equal(exportRaw.includes('"coins"'), false, "soft exports never carry coins");
    assert.equal(exportRaw.includes('"tradeCounts"'), false);
    assert.deepEqual(
      envelope.payload.entries.map((entry) => entry.key).sort(),
      ["displayName"],
      "only portable soft keys enter the export",
    );

    // A merge import must not clear the target player's existing balance.
    const targetA = new MockTransport();
    await join(target.runtime, "sA", targetA, PLAYER_A_KEYS, target.clock, "Ada");
    target.runtime.state.players[PLAYER_A]!.coins = 8;
    const merged = target.runtime.importSoft({
      envelope,
      mode: "merge",
      sourceManifest: source.runtime.manifest,
      now: target.clock.seconds(),
    });
    assert.equal(merged.ok, true, JSON.stringify(merged));
    assert.equal(target.runtime.state.players[PLAYER_A]!.coins, 8, "merge imports never clear coins");
    target.runtime.tick(100);
    assert.equal(targetA.latestInterest().self.coins, 8);

    // A new-character import creates no coin field, so the target starting
    // balance applies and nothing from the source is carried.
    const created = fresh.runtime.importSoft({
      envelope: source.runtime.createPlayerExport(PLAYER_A),
      mode: "new-character",
      sourceManifest: source.runtime.manifest,
      now: fresh.clock.seconds(),
    });
    assert.equal(created.ok, true, JSON.stringify(created));
    assert.equal(Object.hasOwn(fresh.runtime.state.players[PLAYER_A]!, "coins"), false);
    const freshA = new MockTransport();
    await join(fresh.runtime, "sA", freshA, PLAYER_A_KEYS, fresh.clock, "Ada");
    fresh.runtime.tick(100);
    assert.equal(freshA.latestInterest().self.coins, 50, "new characters get the target starting balance");

    // A portal ticket carries no coin payload and accepting it never clears the
    // target player's host-local balance.
    const now = Math.floor(source.clock.nowMs / 1000);
    const ticket = issuePortalTicket({
      sourceServerId: source.runtime.manifest.serverId,
      sourceSecretKey: source.runtime.config.keypair.secretKey,
      playerPubkey: PLAYER_A,
      playerSecretKey: PLAYER_A_KEYS.secretKey,
      targetManifest: source.runtime.manifest,
      targetShardId: source.runtime.world.shardId,
      nonce: "coins-portal-nonce",
      now,
    });
    assert.equal(JSON.stringify(ticket).includes('"coins"'), false, "portal tickets carry no coins");
    assert.equal(source.runtime.acceptPortal(ticket, source.runtime.manifest, now).ok, true);
    assert.equal(source.runtime.state.players[PLAYER_A]!.coins, 11, "portal acceptance never clears coins");

    // Coin-free soft views stay identical: coins never enter soft state.
    const coinFreePlayer = source.runtime.state.players[PLAYER_A]!;
    assert.equal(Object.hasOwn(softStateOf(coinFreePlayer), "coins"), false);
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
// Trades
// ---------------------------------------------------------------------------

test("coin trades buy items and tools with coins, grant no coins in the result/event shapes, and expose the updated balance in interest", async () => {
  const buyItems: NpcTradeDefinition = {
    id: "buy-carrots",
    label: "Buy Carrots",
    give: { coins: 3 },
    receive: { items: { carrot: 2 } },
  };
  const buyTool: NpcTradeDefinition = {
    id: "buy-can",
    label: "Buy Watering Can",
    give: { coins: 5 },
    receive: { tools: ["watering-can"] },
    stock: 2,
  };
  const { runtime, dataDir, clock } = await makeRuntime(
    "buy",
    runtimeTradeWorld([buyItems, buyTool], { starting: 10 }),
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    assert.equal(a.latestInterest().self.coins, 10);

    const at = clock.seconds();
    const itemResult = await tradeAs(runtime, "sA", PLAYER_A, "pip", "buy-carrots", clock);
    assert.deepEqual(successOf(itemResult), { npcId: "pip", tradeId: "buy-carrots", label: "Buy Carrots", at });
    assert.deepEqual(Object.keys(successOf(itemResult)), ["npcId", "tradeId", "label", "at"]);
    assert.deepEqual(a.latestEvent("trade").data, {
      from: PLAYER_A,
      name: "Ada",
      npcId: "pip",
      tradeId: "buy-carrots",
      label: "Buy Carrots",
      at,
    });
    assert.deepEqual(Object.keys(a.latestEvent("trade").data), ["from", "name", "npcId", "tradeId", "label", "at"]);
    assert.equal(JSON.stringify(a.events("trade")).includes("coins"), false, "trade events carry no coins");
    assert.equal(player.coins, 7);
    assert.deepEqual(player.inventory, { carrot: 2 });
    assert.deepEqual(player.tools, undefined, "items-only purchase grants no tool");

    const toolResult = await tradeAs(runtime, "sA", PLAYER_A, "pip", "buy-can", clock);
    assert.deepEqual(successOf(toolResult), { npcId: "pip", tradeId: "buy-can", label: "Buy Watering Can", at });
    assert.equal(JSON.stringify(successOf(toolResult)).includes("coins"), false);
    assert.equal(player.coins, 2);
    assert.deepEqual(player.tools, ["watering-can"]);
    assert.deepEqual(plain(player.tradeCounts), { pip: { "buy-can": 1 } });

    runtime.tick(100);
    const self = a.latestInterest().self;
    assert.equal(self.coins, 2, "interest reflects the current balance");
    assert.deepEqual(self.tools?.map((tool) => tool.id), ["watering-can"]);
    assert.equal(
      a.latestInterest().npcs[0]!.trades!.find((trade) => trade.id === "buy-can")!.remaining,
      1,
      "stock is decremented for a coin trade",
    );
    assert.deepEqual(
      a.latestInterest().npcs[0]!.trades!.find((trade) => trade.id === "buy-carrots"),
      { id: "buy-carrots", label: "Buy Carrots" },
      "unlimited coin trades expose no remaining field",
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("coin trades sell items for coins and support mixed item/coin/tool exchanges", async () => {
  const sell: NpcTradeDefinition = {
    id: "sell-turnips",
    label: "Sell Turnips",
    give: { items: { turnip: 2 } },
    receive: { coins: 6 },
  };
  const mixed: NpcTradeDefinition = {
    id: "mixed",
    label: "Mixed Exchange",
    give: { items: { turnip: 1 }, coins: 3 },
    receive: { items: { carrot: 1 }, tools: ["sickle"], coins: 2 },
  };
  const { runtime, dataDir, clock } = await makeRuntime(
    "sell-mixed",
    runtimeTradeWorld([sell, mixed], { starting: 20 }),
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory.turnip = 3;

    const sold = await tradeAs(runtime, "sA", PLAYER_A, "pip", "sell-turnips", clock);
    assert.equal(sold.ok, true, JSON.stringify(sold));
    assert.equal(player.coins, 26, "selling adds coins");
    assert.deepEqual(player.inventory, { turnip: 1 });

    const exchanged = await tradeAs(runtime, "sA", PLAYER_A, "pip", "mixed", clock);
    assert.equal(exchanged.ok, true, JSON.stringify(exchanged));
    assert.equal(player.coins, 25, "give coins are consumed before receive coins are added");
    assert.deepEqual(player.inventory, { carrot: 1 }, "give items are consumed and receive items granted");
    assert.deepEqual(player.tools, ["sickle"]);
    assert.equal(a.countEvents("trade"), 2);
    assert.equal(JSON.stringify(a.events("trade")).includes("coins"), false);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("coin trade failures follow the exact order, return trade_not_enough_coins with the required message, and mutate nothing", async () => {
  const expensive: NpcTradeDefinition = {
    id: "expensive",
    label: "Expensive",
    give: { coins: 3 },
    receive: { items: { carrot: 1 } },
    stock: 2,
  };
  const itemsFirst: NpcTradeDefinition = {
    id: "items-first",
    label: "Items First",
    give: { items: { turnip: 1 }, coins: 5 },
    receive: { items: { carrot: 1 } },
  };
  const ownedBeforeCoins: NpcTradeDefinition = {
    id: "owned-first",
    label: "Owned First",
    give: { coins: 99 },
    receive: { tools: ["watering-can"] },
    stock: 1,
  };
  const stockBeforeCoins: NpcTradeDefinition = {
    id: "stock-first",
    label: "Stock First",
    give: { coins: 99 },
    receive: { items: { carrot: 1 } },
    stock: 1,
  };
  const { runtime, dataDir, clock } = await makeRuntime(
    "failure-order",
    runtimeTradeWorld([expensive, itemsFirst, ownedBeforeCoins, stockBeforeCoins], { starting: 2 }),
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.tools = ["watering-can"];
    player.tradeCounts = { pip: { "stock-first": 1 } } as typeof player.tradeCounts;
    const before = mutablePlayerState(runtime, PLAYER_A);

    // Insufficient coins: the dedicated code/message, with no stock decrement,
    // no balance change and no events (including the generic action event).
    assert.deepEqual(failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "expensive", clock)), {
      code: "trade_not_enough_coins",
      error: "You don't have enough coins.",
    });
    assert.deepEqual(mutablePlayerState(runtime, PLAYER_A), before);
    assert.equal(a.countEvents("trade"), 0);
    assert.equal(a.events().length, 0);
    runtime.tick(100);
    assert.equal(
      a.latestInterest().npcs[0]!.trades!.find((trade) => trade.id === "expensive")!.remaining,
      2,
      "a refused coin trade does not consume stock",
    );

    // Missing items are reported before missing coins.
    assert.deepEqual(failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "items-first", clock)), {
      code: "trade_cannot_afford",
      error: "You don't have what that trade needs.",
    });
    assert.deepEqual(mutablePlayerState(runtime, PLAYER_A), before);

    // An already-owned receive tool is reported before insufficient coins.
    assert.deepEqual(failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "owned-first", clock)), {
      code: "trade_already_owned",
      error: "You already own that tool.",
    });
    assert.deepEqual(mutablePlayerState(runtime, PLAYER_A), before);

    // A sold-out trade is reported before insufficient coins.
    assert.deepEqual(failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "stock-first", clock)), {
      code: "trade_out_of_stock",
      error: "That trade is sold out.",
    });
    assert.deepEqual(mutablePlayerState(runtime, PLAYER_A), before);
    assert.equal(a.events().length, 0, "no failure emits any event");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("coin trades handle stock limits, repeated trades, per-player balances and muted players", async () => {
  const stocked: NpcTradeDefinition = {
    id: "stocked",
    label: "Stocked",
    give: { coins: 4 },
    receive: { items: { carrot: 1 } },
    stock: 2,
  };
  const repeat: NpcTradeDefinition = {
    id: "repeat",
    label: "Repeat",
    give: { coins: 1 },
    receive: { items: { turnip: 1 } },
  };
  const itemOnly: NpcTradeDefinition = {
    id: "barter",
    label: "Barter",
    give: { items: { carrot: 1 } },
    receive: { items: { tomato: 1 } },
  };
  const moderation: RuntimeModeration = {
    isBanned: () => false,
    isMuted: (pubkey) => pubkey === PLAYER_A,
  };
  const { runtime, dataDir, clock } = await makeRuntime(
    "stock-per-player-muted",
    runtimeTradeWorld([stocked, repeat, itemOnly], { starting: 10 }),
    { moderation },
  );
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const playerA = runtime.state.players[PLAYER_A]!;
    const playerB = runtime.state.players[PLAYER_B]!;

    // Muted players may still trade; no new cooldown is introduced.
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "stocked", clock)).ok, true);
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "stocked", clock)).ok, true);
    assert.equal(playerA.coins, 2);
    assert.equal(playerA.inventory.carrot, 2);
    assert.equal(a.countEvents("trade"), 2);
    assert.deepEqual(failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "stocked", clock)), {
      code: "trade_out_of_stock",
      error: "That trade is sold out.",
    });
    assert.equal(playerA.coins, 2);
    assert.equal(a.countEvents("trade"), 2);

    // Repeated coin trades work until the exact balance is exhausted, then
    // fail with trade_not_enough_coins and mutate nothing.
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "repeat", clock)).ok, true);
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "repeat", clock)).ok, true);
    assert.equal(playerA.coins, 0);
    assert.equal(playerA.inventory.turnip, 2);
    const afterRepeat = mutablePlayerState(runtime, PLAYER_A);
    assert.deepEqual(failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "repeat", clock)), {
      code: "trade_not_enough_coins",
      error: "You don't have enough coins.",
    });
    assert.deepEqual(mutablePlayerState(runtime, PLAYER_A), afterRepeat);
    assert.equal(a.countEvents("trade"), 4);

    // Per-player isolation: Bob keeps his starting balance and full stock.
    runtime.tick(100);
    assert.equal(b.latestInterest().self.coins, 10);
    assert.equal(
      b.latestInterest().npcs[0]!.trades!.find((trade) => trade.id === "stocked")!.remaining,
      2,
    );
    assert.equal(
      a.latestInterest().npcs[0]!.trades!.find((trade) => trade.id === "stocked")!.remaining,
      0,
    );
    assert.equal((await tradeAs(runtime, "sB", PLAYER_B, "pip", "stocked", clock)).ok, true);
    assert.equal(playerB.coins, 6);
    assert.equal(playerA.coins, 0);

    // Coin-free item barter still works alongside coin trades and leaves the
    // balance untouched.
    assert.equal((await tradeAs(runtime, "sB", PLAYER_B, "pip", "barter", clock)).ok, true);
    assert.equal(playerB.coins, 6);
    assert.deepEqual(playerB.inventory, { tomato: 1 }, "the barter consumes the carrot it received");
    runtime.tick(100);
    assert.equal(b.latestInterest().self.coins, 6);
    assert.equal(
      b.latestInterest().npcs[0]!.trades!.find((trade) => trade.id === "barter")!.remaining,
      undefined,
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("coin balances enforce exact boundaries and clamp overflow at the maximum, and coin-free trades keep their exact shapes", async () => {
  const buyOne: NpcTradeDefinition = {
    id: "buy-one",
    label: "Buy One",
    give: { coins: 1 },
    receive: { items: { turnip: 1 } },
  };
  const sellFive: NpcTradeDefinition = {
    id: "sell-five",
    label: "Sell Five",
    give: { items: { carrot: 1 } },
    receive: { coins: 5 },
  };
  const { runtime, dataDir, clock } = await makeRuntime(
    "bounds-overflow",
    runtimeTradeWorld([buyOne, sellFive], { starting: 0 }),
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    assert.equal(a.latestInterest().self.coins, 0);

    assert.deepEqual(failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "buy-one", clock)), {
      code: "trade_not_enough_coins",
      error: "You don't have enough coins.",
    });

    // Exact balance: one coin buys one item and lands on zero.
    player.coins = 1;
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "buy-one", clock)).ok, true);
    assert.equal(player.coins, 0);
    assert.equal(player.inventory.turnip, 1);
    assert.deepEqual(failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "buy-one", clock)), {
      code: "trade_not_enough_coins",
      error: "You don't have enough coins.",
    });

    // Overflow from a near-maximum balance clamps at 1e9, and spending from the
    // clamped balance works normally.
    player.coins = MAX_COINS - 1;
    player.inventory.carrot = 2;
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "sell-five", clock)).ok, true);
    assert.equal(player.coins, MAX_COINS);
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "buy-one", clock)).ok, true);
    assert.equal(player.coins, MAX_COINS - 1);
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "sell-five", clock)).ok, true);
    assert.equal(player.coins, MAX_COINS, "repeated receive clamps at the maximum");
    await runtime.flush();
    assert.equal(validateWorldSave(JSON.parse(await readFile(runtime.storePath, "utf8"))), true);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }

  // Coin-free trades behave exactly as before: no coins in the result, event,
  // interest self or trade view, and no stored coins.
  const { runtime: coinFree, dataDir: freeDir, clock: freeClock } = await makeRuntime(
    "coin-free-trade",
    runtimeTradeWorld(
      [
        {
          id: "barter",
          label: "Barter",
          give: { items: { turnip: 2 } },
          receive: { items: { carrot: 2 } },
        },
      ],
      { noCoins: true, omitTools: true },
    ),
  );
  try {
    const transport = new MockTransport();
    await join(coinFree, "sA", transport, PLAYER_A_KEYS, freeClock, "Ada");
    const player = coinFree.state.players[PLAYER_A]!;
    player.inventory.turnip = 2;
    assert.equal(Object.hasOwn(transport.latestInterest().self, "coins"), false);
    const at = freeClock.seconds();
    const result = await tradeAs(coinFree, "sA", PLAYER_A, "pip", "barter", freeClock);
    assert.deepEqual(successOf(result), { npcId: "pip", tradeId: "barter", label: "Barter", at });
    assert.deepEqual(Object.keys(successOf(result)), ["npcId", "tradeId", "label", "at"]);
    assert.deepEqual(transport.latestEvent("trade").data, {
      from: PLAYER_A,
      name: "Ada",
      npcId: "pip",
      tradeId: "barter",
      label: "Barter",
      at,
    });
    assert.deepEqual(Object.keys(transport.latestEvent("trade").data), [
      "from",
      "name",
      "npcId",
      "tradeId",
      "label",
      "at",
    ]);
    assert.equal(Object.hasOwn(player, "coins"), false);
    coinFree.tick(100);
    assert.equal(Object.hasOwn(transport.latestInterest().self, "coins"), false);
    assert.deepEqual(transport.latestInterest().npcs[0]!.trades, [{ id: "barter", label: "Barter" }]);
  } finally {
    await coinFree.dispose();
    await rm(freeDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Quests
// ---------------------------------------------------------------------------

test("a quest coin reward grants on completion with items, updates interest, and exposes coins in the reward view only when configured", async () => {
  const quest: NpcQuestDefinition = {
    id: "q1",
    title: "Coin Errand",
    need: { item: "turnip", count: 2 },
    reward: { items: { carrot: 1 }, coins: 5 },
  };
  const { runtime, dataDir, clock } = await makeRuntime(
    "quest-single",
    runtimeQuestWorld([quest], { starting: 10 }),
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    assert.equal(a.latestInterest().self.coins, 10);

    assert.equal((await choose(runtime, "sA", PLAYER_A, "guide", "accept-0", clock)).ok, true);
    runtime.tick(100);
    const activeView = a.latestInterest().self.quests![0]!;
    assert.deepEqual(activeView.reward, { items: { carrot: 1 }, energy: null, coins: 5 });
    assert.deepEqual(Object.keys(activeView.reward), ["items", "energy", "coins"]);

    player.inventory.turnip = 2;
    const completed = await choose(runtime, "sA", PLAYER_A, "guide", "turnin-0", clock);
    assert.deepEqual(successOf(completed).quest, { npcId: "guide", questId: "q1", status: "completed" });
    assert.deepEqual(Object.keys(successOf(completed).quest), ["npcId", "questId", "status"]);
    assert.equal(player.coins, 15, "the reward adds to the existing effective balance");
    assert.deepEqual(player.inventory, { carrot: 1 });
    assert.equal(a.countEvents("quest"), 2);
    assert.deepEqual(a.events("quest").map((event) => event.data.status), ["accepted", "completed"]);
    assert.deepEqual(Object.keys(a.latestEvent("quest").data), [
      "from",
      "name",
      "npcId",
      "questId",
      "title",
      "status",
      "at",
    ]);
    assert.equal(JSON.stringify(a.events("quest")).includes("coins"), false, "quest events carry no coins");

    runtime.tick(100);
    const doneView = a.latestInterest().self.quests![0]!;
    assert.deepEqual(doneView.reward, { items: { carrot: 1 }, energy: null, coins: 5 });
    assert.equal(a.latestInterest().self.coins, 15);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("coins-only multi-objective rewards and combined item/energy/tool/coin rewards apply atomically", async () => {
  const multi: NpcQuestDefinition = {
    id: "q1",
    title: "Multi Errand",
    need: { items: { turnip: 2, tomato: 1 } },
    reward: { coins: 7 },
  };
  const multiRun = await makeRuntime("quest-multi", runtimeQuestWorld([multi], { starting: 0 }));
  try {
    const a = new MockTransport();
    await join(multiRun.runtime, "sA", a, PLAYER_A_KEYS, multiRun.clock, "Ada");
    const player = multiRun.runtime.state.players[PLAYER_A]!;
    assert.equal((await choose(multiRun.runtime, "sA", PLAYER_A, "guide", "accept-0", multiRun.clock)).ok, true);
    player.inventory.turnip = 2;
    player.inventory.tomato = 1;
    assert.equal((await choose(multiRun.runtime, "sA", PLAYER_A, "guide", "turnin-0", multiRun.clock)).ok, true);
    assert.equal(player.coins, 7);
    assert.deepEqual(player.inventory, {});
    multiRun.runtime.tick(100);
    const view = a.latestInterest().self.quests![0]!;
    assert.deepEqual(view.reward, { items: {}, energy: null, coins: 7 });
    assert.equal(a.latestInterest().self.coins, 7);
  } finally {
    await multiRun.runtime.dispose();
    await rm(multiRun.dataDir, { recursive: true, force: true });
  }

  const combined: NpcQuestDefinition = {
    id: "q1",
    title: "Combined Errand",
    need: { item: "turnip", count: 2 },
    reward: { items: { carrot: 1 }, energy: 3, tools: ["hoe"], coins: 4 },
  };
  const combinedRun = await makeRuntime(
    "quest-combined",
    runtimeQuestWorld([combined], { starting: 1, tools: [HOE], energy: true }),
  );
  try {
    const a = new MockTransport();
    await join(combinedRun.runtime, "sA", a, PLAYER_A_KEYS, combinedRun.clock, "Ada");
    const player = combinedRun.runtime.state.players[PLAYER_A]!;
    assert.equal(
      (await choose(combinedRun.runtime, "sA", PLAYER_A, "guide", "accept-0", combinedRun.clock)).ok,
      true,
    );
    player.inventory.turnip = 2;
    assert.equal(
      (await choose(combinedRun.runtime, "sA", PLAYER_A, "guide", "turnin-0", combinedRun.clock)).ok,
      true,
    );
    assert.equal(player.coins, 5, "starting 1 plus a 4-coin reward");
    assert.equal(player.energy, 7, "starting 4 plus a 3-energy reward");
    assert.deepEqual(player.tools, ["hoe"]);
    assert.deepEqual(player.inventory, { carrot: 1 });
    combinedRun.runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.quests![0]!.reward, {
      items: { carrot: 1 },
      energy: 3,
      coins: 4,
    });
    assert.deepEqual(Object.keys(a.latestInterest().self.quests![0]!.reward), [
      "items",
      "energy",
      "coins",
    ]);
    assert.equal(a.latestInterest().self.coins, 5);
  } finally {
    await combinedRun.runtime.dispose();
    await rm(combinedRun.dataDir, { recursive: true, force: true });
  }
});

test("repeatable quests grant coins again on every completed cycle", async () => {
  const repeatable: NpcQuestDefinition = {
    id: "q1",
    title: "Repeatable Errand",
    need: { item: "turnip", count: 1 },
    reward: { coins: 5 },
    repeatable: true,
  };
  const { runtime, dataDir, clock } = await makeRuntime(
    "quest-repeatable",
    runtimeQuestWorld([repeatable], { starting: 0 }),
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;

    for (let cycle = 1; cycle <= 3; cycle += 1) {
      if (cycle === 1) {
        assert.equal((await choose(runtime, "sA", PLAYER_A, "guide", "accept-0", clock)).ok, true);
      } else {
        const accepted = await choose(runtime, "sA", PLAYER_A, "guide", "accept-0", clock);
        assert.equal(accepted.ok, true, JSON.stringify(accepted));
        assert.deepEqual(successOf(accepted).quest, { npcId: "guide", questId: "q1", status: "accepted" });
      }
      player.inventory.turnip = 1;
      const completed = await choose(runtime, "sA", PLAYER_A, "guide", "turnin-0", clock);
      assert.equal(completed.ok, true, JSON.stringify(completed));
      assert.equal(player.coins, cycle * 5, `cycle ${cycle} grants coins again`);
    }
    assert.equal(player.coins, 15);
    assert.equal(a.countEvents("quest"), 6);
    runtime.tick(100);
    assert.equal(a.latestInterest().self.coins, 15);
    assert.deepEqual(a.latestInterest().self.quests![0]!.reward, { items: {}, energy: null, coins: 5 });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("quest coin rewards clamp at the maximum balance and still produce a loadable save", async () => {
  const quest: NpcQuestDefinition = {
    id: "q1",
    title: "Overflow Errand",
    need: { item: "turnip", count: 1 },
    reward: { coins: 5 },
  };
  const { runtime, dataDir, clock } = await makeRuntime(
    "quest-clamp",
    runtimeQuestWorld([quest], { starting: MAX_COINS - 2 }),
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    assert.equal((await choose(runtime, "sA", PLAYER_A, "guide", "accept-0", clock)).ok, true);
    player.inventory.turnip = 1;
    assert.equal((await choose(runtime, "sA", PLAYER_A, "guide", "turnin-0", clock)).ok, true);
    assert.equal(player.coins, MAX_COINS);
    runtime.tick(100);
    assert.equal(a.latestInterest().self.coins, MAX_COINS);
    await runtime.flush();
    assert.equal(validateWorldSave(JSON.parse(await readFile(runtime.storePath, "utf8"))), true);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("quest prerequisites still gate acceptance and release normally when both quests reward coins", async () => {
  const first: NpcQuestDefinition = {
    id: "q1",
    title: "First Errand",
    need: { item: "turnip", count: 1 },
    reward: { coins: 3 },
  };
  const second: NpcQuestDefinition = {
    id: "q2",
    title: "Second Errand",
    need: { item: "turnip", count: 2 },
    reward: { coins: 4 },
    requires: { npcId: "guide", questId: "q1" },
  };
  const { runtime, dataDir, clock } = await makeRuntime(
    "quest-prerequisite",
    runtimeQuestWorld([first, second], { starting: 0 }),
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;

    // The second quest is locked before the first is done, even though it
    // carries a coin reward; nothing is accepted or granted.
    assert.deepEqual(failureOf(await choose(runtime, "sA", PLAYER_A, "guide", "accept-1", clock)), {
      code: "quest_locked",
      error: "Finish the earlier errand first.",
    });
    assert.equal(player.quests?.guide?.q2, undefined);
    assert.equal(player.coins, undefined);
    assert.equal(a.countEvents("quest"), 0);

    assert.equal((await choose(runtime, "sA", PLAYER_A, "guide", "accept-0", clock)).ok, true);
    player.inventory.turnip = 1;
    assert.equal((await choose(runtime, "sA", PLAYER_A, "guide", "turnin-0", clock)).ok, true);
    assert.equal(player.coins, 3);

    assert.equal((await choose(runtime, "sA", PLAYER_A, "guide", "accept-1", clock)).ok, true);
    player.inventory.turnip = 2;
    assert.equal((await choose(runtime, "sA", PLAYER_A, "guide", "turnin-1", clock)).ok, true);
    assert.equal(player.coins, 7, "both coin rewards stack");
    assert.equal(player.quests!.guide!.q1, "done");
    assert.equal(player.quests!.guide!.q2, "done");
    runtime.tick(100);
    assert.deepEqual(
      a.latestInterest().self.quests!.map((view) => [view.questId, view.status, view.reward.coins]),
      [
        ["q1", "done", 3],
        ["q2", "done", 4],
      ],
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("coin-free quests keep their exact reward views and never expose a coins key", async () => {
  const quest: NpcQuestDefinition = {
    id: "q1",
    title: "Plain Errand",
    need: { item: "turnip", count: 1 },
    reward: { items: { carrot: 2 }, tools: ["hoe"] },
  };
  const { runtime, dataDir, clock } = await makeRuntime(
    "quest-coin-free",
    runtimeQuestWorld([quest], { noCoins: true, tools: [HOE] }),
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    assert.equal(Object.hasOwn(a.latestInterest().self, "coins"), false);
    assert.equal((await choose(runtime, "sA", PLAYER_A, "guide", "accept-0", clock)).ok, true);
    runtime.tick(100);
    const view = a.latestInterest().self.quests![0]!;
    assert.deepEqual(view.reward, { items: { carrot: 2 }, energy: null });
    assert.deepEqual(Object.keys(view.reward), ["items", "energy"]);
    assert.equal(JSON.stringify(view).includes('"coins"'), false);
    assert.equal(JSON.stringify(a.latestInterest().self).includes('"coins"'), false);
    assert.equal(Object.hasOwn(runtime.state.players[PLAYER_A]!, "coins"), false);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Interest and public surfaces
// ---------------------------------------------------------------------------

test("interest self.coins is per player and updates after both coin trades and quest rewards", async () => {
  const sale: NpcTradeDefinition = {
    id: "sell-turnips",
    label: "Sell Turnips",
    give: { items: { turnip: 2 } },
    receive: { coins: 6 },
  };
  const quest: NpcQuestDefinition = {
    id: "q1",
    title: "Coin Errand",
    need: { item: "turnip", count: 1 },
    reward: { coins: 4 },
  };
  const world: WorldDefinition = {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { ...SPAWN },
    coins: { starting: 10 },
    npcs: [
      {
        id: "guide",
        name: "Guide",
        kind: "elder",
        route: [{ ...POSE }],
        dialogueTree: questTreeFor(["q1"]),
        trades: [sale],
        quests: [quest],
      },
    ],
  };
  const { runtime, dataDir, clock } = await makeRuntime("interest", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const playerA = runtime.state.players[PLAYER_A]!;
    const playerB = runtime.state.players[PLAYER_B]!;

    assert.equal(a.latestInterest().self.coins, 10);
    assert.equal(b.latestInterest().self.coins, 10);

    playerA.inventory.turnip = 2;
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "guide", "sell-turnips", clock)).ok, true);
    assert.equal(playerA.coins, 16);
    assert.equal(playerB.coins, undefined, "Ada's trade does not write Bob's balance");
    runtime.tick(100);
    assert.equal(a.latestInterest().self.coins, 16);
    assert.equal(b.latestInterest().self.coins, 10, "Bob keeps his own effective balance");

    playerB.inventory.turnip = 1;
    assert.equal((await choose(runtime, "sB", PLAYER_B, "guide", "accept-0", clock)).ok, true);
    assert.equal((await choose(runtime, "sB", PLAYER_B, "guide", "turnin-0", clock)).ok, true);
    assert.equal(playerB.coins, 14, "Bob's quest reward applies only to Bob");
    runtime.tick(100);
    assert.equal(a.latestInterest().self.coins, 16);
    assert.equal(b.latestInterest().self.coins, 14);

    playerA.inventory.turnip = 1;
    assert.equal((await choose(runtime, "sA", PLAYER_A, "guide", "accept-0", clock)).ok, true);
    assert.equal((await choose(runtime, "sA", PLAYER_A, "guide", "turnin-0", clock)).ok, true);
    assert.equal(playerA.coins, 20);
    runtime.tick(100);
    assert.equal(a.latestInterest().self.coins, 20);
    assert.equal(b.latestInterest().self.coins, 14);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("GET /worlds, signed manifests and top-level saves stay coins-free while coin balances persist per player", async () => {
  const sell: NpcTradeDefinition = {
    id: "sell-turnips",
    label: "Sell Turnips",
    give: { items: { turnip: 2 } },
    receive: { coins: 6 },
  };
  const port = await freePort();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-coins-worlds-"));
  const world = runtimeTradeWorld([sell], { starting: 3 });
  const host = await createWorldHost({
    serverId: "coins-worlds",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "coins-worlds", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [world],
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { worlds: any[] };
    const listed = body.worlds[0]!;
    assert.equal(Object.hasOwn(listed, "coins"), false, "/worlds exposes no coins");
    assert.equal(JSON.stringify(body).includes('"coins"'), false, "/worlds payload has no coin fields");

    for (const runtime of host.runtimes.values()) {
      assert.equal(JSON.stringify(runtime.manifest).includes('"coins"'), false, "manifest has no coins");
      assert.equal(Object.hasOwn(runtime.state, "coins"), false, "save top level has no coins");
    }

    // The configured coin balance is still host-local per player and persists.
    const runtime = [...host.runtimes.values()][0]!;
    const transport = new MockTransport();
    const clock = makeClock(Date.now());
    await join(runtime, "s-host", transport, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory.turnip = 2;
    assert.equal((await tradeAs(runtime, "s-host", PLAYER_A, "pip", "sell-turnips", clock)).ok, true);
    assert.equal(player.coins, 9, "starting 3 plus a 6-coin sale");
    runtime.tick(100);
    assert.equal(transport.latestInterest().self.coins, 9);
    await host.shutdown();

    const saved = JSON.parse(await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8")) as WorldSave;
    assert.equal(validateWorldSave(saved), true);
    assert.equal(saved.players[PLAYER_A]!.coins, 9, "only the per-player balance persists");
    assert.equal(Object.hasOwn(saved, "coins"), false);
  } finally {
    await host.shutdown().catch(() => undefined);
    await rm(dataDir, { recursive: true, force: true });
  }
});
