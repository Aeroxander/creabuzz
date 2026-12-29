import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
import type { CommandResult } from "@creaton/game-world-sdk";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  MAX_NPC_TRADES,
  MAX_TRADE_ID_LENGTH,
  MAX_TRADE_ITEMS,
  MAX_TRADE_ITEM_LENGTH,
  MAX_TRADE_LABEL_LENGTH,
  MAX_TRADE_STOCK,
  MAX_TRADE_TOOLS,
  resolveHostConfig,
  type NpcDefinition,
  type NpcTradeDefinition,
  type ResolvedNpcDefinition,
  type ResolvedNpcTrade,
  type ToolDefinition,
  type WorldDefinition,
  type WorldHostConfig,
} from "@creaton/game-mmorpg";
import {
  manifestForWorld,
  WorldRuntime,
  type InterestPayload,
  type NpcTradeView,
  type RuntimeModeration,
  type SessionTransport,
} from "@creaton/game-mmorpg";
import {
  emptyWorldSave,
  ensureStoredPlayer,
  getStoredTradeCount,
  incrementStoredTradeCount,
  softStateOf,
  validateWorldSave,
  type WorldSave,
} from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";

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
const TRADE_POSE = { x: 0.5, z: 0.5 };
const SPAWN = { x: 1, z: 0.5 };

const DEMO_TOOLS: ToolDefinition[] = [
  { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 },
  { id: "watering-can", name: "Watering Can", effect: "waterEnergyDiscount", value: 1 },
  { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
];

const ITEM_TRADE: NpcTradeDefinition = {
  id: "carrots-for-turnips",
  label: "Carrots for Turnips",
  give: { items: { turnip: 2 } },
  receive: { items: { carrot: 2 } },
};

const CAN_TRADE: NpcTradeDefinition = {
  id: "watering-can-for-carrots",
  label: "Watering Can (2 carrots)",
  give: { items: { carrot: 2 } },
  receive: { tools: ["watering-can"] },
};

const SICKLE_TRADE: NpcTradeDefinition = {
  id: "sickle-for-turnips",
  label: "Sickle (2 turnips)",
  give: { items: { turnip: 2 } },
  receive: { tools: ["sickle"] },
};

function stockTrade(trade: NpcTradeDefinition, stock: number): NpcTradeDefinition {
  return { ...trade, stock };
}

// ---------------------------------------------------------------------------
// Config helpers
// ---------------------------------------------------------------------------

function resolveWorlds(worlds: WorldDefinition[]) {
  return resolveHostConfig({
    serverId: "trades-config-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-trades-config-unused",
    keypair: HOST_KEYS,
    ruleset: { rules: RULES },
    worlds,
  }).worlds;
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

function buildConfigWorld(
  trades: unknown,
  options: { tools?: unknown; omitTools?: boolean; npc?: Record<string, unknown> } = {},
): WorldDefinition {
  const npc: Record<string, unknown> = {
    id: "pip",
    name: "Pip",
    kind: "merchant",
    route: [{ ...TRADE_POSE }],
    dialogue: ["Fresh goods."],
    ...(options.npc ?? {}),
    ...(trades === undefined ? {} : { trades }),
  };
  return {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    ...(options.omitTools ? {} : { tools: (options.tools ?? DEMO_TOOLS) as ToolDefinition[] }),
    npcs: [npc as unknown as NpcDefinition],
  };
}

function assertTradesRejected(
  trades: unknown,
  expected: string,
  options: { tools?: unknown; omitTools?: boolean; npc?: Record<string, unknown> } = {},
): void {
  assert.throws(() => resolveWorlds([buildConfigWorld(trades, options)]), { message: expected });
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

function tradeNpc(
  id: string,
  trades: NpcTradeDefinition[],
  overrides: Partial<NpcDefinition> = {},
): NpcDefinition {
  return {
    id,
    name: id === "pip" ? "Pip" : id,
    kind: "merchant",
    route: [{ ...TRADE_POSE }],
    dialogue: ["Fresh goods."],
    ...overrides,
    trades,
  };
}

/** A plaza with Pip at (0.5, 0.5) and a player spawning 0.5 m away. */
function tradeWorld(
  npcs?: NpcDefinition[],
  overrides: Partial<WorldDefinition> = {},
): WorldDefinition {
  return {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { ...SPAWN },
    tools: DEMO_TOOLS,
    npcs: npcs ?? [tradeNpc("pip", [ITEM_TRADE, CAN_TRADE, SICKLE_TRADE])],
    ...overrides,
  };
}

async function openRuntime(
  dataDir: string,
  world: WorldDefinition,
  clock: Clock,
  moderation?: RuntimeModeration,
): Promise<WorldRuntime> {
  const config = resolveHostConfig({
    serverId: "trades-host",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: generateServerKeypair(),
    ruleset: { gameId: "trades-runtime-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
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
  clock = makeClock(),
  moderation?: RuntimeModeration,
) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-trades-${label}-`));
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
      nonce: `trades-auth-${authCounter}`,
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
  commandId?: string,
): CommandEnvelope {
  commandCounter += 1;
  return {
    protocolVersion: "creaton-game-world/0.1",
    commandId: commandId ?? `trades-cmd-${commandCounter}`,
    playerPubkey,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type,
    payload,
    issuedAt: Math.floor(clock.nowMs / 1000),
  };
}

async function tradePayloadAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  payload: unknown,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  return runtime.handleCommand(
    sessionId,
    commandFor(runtime, playerPubkey, "trade", payload as JsonValue, clock),
  );
}

async function tradeAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  npcId: unknown,
  tradeId: unknown,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  return tradePayloadAs(runtime, sessionId, playerPubkey, { npcId, tradeId }, clock);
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

function failureOf(result: CommandResult): { code?: string; error: string } {
  if (result.ok) throw new Error(`expected a failed command, got ${JSON.stringify(result)}`);
  return { code: result.code, error: result.error };
}

function successResultOf(result: CommandResult): JsonValue {
  if (!result.ok) throw new Error(`expected a successful command, got ${JSON.stringify(result)}`);
  return result.result;
}

function readExampleWorlds(): Promise<WorldDefinition[]> {
  return readFile(new URL("../examples/local.json", import.meta.url), "utf8").then((raw) => {
    const parsed = JSON.parse(raw) as Partial<WorldHostConfig>;
    assert.ok(Array.isArray(parsed.worlds));
    return parsed.worlds;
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

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

// ---------------------------------------------------------------------------
// Config: trades
// ---------------------------------------------------------------------------

test("trades config is optional, resolves item-for-item, item-for-tool and combined trades, trims fields and drops unknown fields", () => {
  assert.equal(MAX_NPC_TRADES, 32);
  assert.equal(MAX_TRADE_ID_LENGTH, 32);
  assert.equal(MAX_TRADE_LABEL_LENGTH, 60);
  assert.equal(MAX_TRADE_ITEM_LENGTH, 32);
  assert.equal(MAX_TRADE_ITEMS, 4);
  assert.equal(MAX_TRADE_TOOLS, 4);

  const rawTrades = [
    {
      id: " item-for-item ",
      label: " Item for Item ",
      give: { items: { " turnip ": 2, carrot: 1 }, energy: 5 },
      receive: { items: { " tomato ": 3 }, energy: 5 },
      price: 10,
    },
    {
      id: "tool",
      label: "Tool",
      give: { items: { turnip: 1 } },
      receive: { tools: [" watering-can "], bonus: true },
      note: "ignored",
    },
    {
      id: "both",
      label: "Both",
      give: { items: { turnip: 1 } },
      receive: { items: { carrot: 1 }, tools: ["hoe", "sickle"] },
      stock: 1,
    },
  ];
  const world: WorldDefinition = {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    tools: DEMO_TOOLS,
    npcs: [
      { id: "plain", name: "Plain", route: [{ x: -0.5, z: 0.5 }], dialogue: ["Hello."] },
      {
        id: "pip",
        name: "Pip",
        kind: "merchant",
        route: [{ ...TRADE_POSE }],
        dialogue: ["Fresh goods."],
        trades: rawTrades as unknown as NpcTradeDefinition[],
      },
    ],
  };
  const resolved = resolveWorlds([world])[0]!;
  const [plain, pip] = resolved.npcs as [ResolvedNpcDefinition, ResolvedNpcDefinition];
  assert.equal(Object.hasOwn(plain, "trades"), false, "omitted trades keep the exact prior NPC shape");
  assert.deepEqual(Object.keys(plain), [
    "id",
    "name",
    "kind",
    "avatar",
    "route",
    "speed",
    "loop",
    "dialogue",
    "dialogueRules",
    "schedule",
  ]);
  assert.deepEqual(pip.trades, [
    {
      id: "item-for-item",
      label: "Item for Item",
      give: { items: { turnip: 2, carrot: 1 } },
      receive: { items: { tomato: 3 }, tools: [] },
      stock: null,
    },
    {
      id: "tool",
      label: "Tool",
      give: { items: { turnip: 1 } },
      receive: { items: {}, tools: ["watering-can"] },
      stock: null,
    },
    {
      id: "both",
      label: "Both",
      give: { items: { turnip: 1 } },
      receive: { items: { carrot: 1 }, tools: ["hoe", "sickle"] },
      stock: 1,
    },
  ]);
  assert.deepEqual(Object.keys(pip).slice(-1), ["trades"], "trades stay present on the resolved NPC");
  assert.equal(JSON.stringify(pip.trades).includes("bonus"), false, "unknown fields never reach the runtime");
  assert.equal(JSON.stringify(pip.trades).includes("energy"), false);
});

test("trades config accepts NPCs made talkable only by dialogueRules or a dialogueTree", () => {
  const rulesOnly = resolveWorlds([
    buildConfigWorld([rawTrade()], {
      npc: {
        dialogue: undefined,
        dialogueRules: [{ hasItem: "turnip", minCount: 1, lines: ["Yum."] }],
      },
    }),
  ])[0]!.npcs[0]!;
  assert.deepEqual(rulesOnly.dialogue, []);
  assert.equal(rulesOnly.dialogueRules.length, 1);
  assert.equal(rulesOnly.trades?.length, 1);
  assert.equal(Object.hasOwn(rulesOnly, "dialogueTree"), false);

  const treeOnly = resolveWorlds([
    buildConfigWorld([rawTrade()], {
      npc: {
        dialogue: undefined,
        dialogueTree: { start: "greet", nodes: [{ id: "greet", text: "Hello." }] },
      },
    }),
  ])[0]!.npcs[0]!;
  assert.deepEqual(treeOnly.dialogue, []);
  assert.equal(treeOnly.dialogueTree?.start, "greet");
  assert.equal(treeOnly.trades?.length, 1);

  // A silent NPC without rules or a tree is rejected below; adding any one of
  // the three talkable sources is what makes trades valid.
  const dialogueOnly = resolveWorlds([buildConfigWorld([rawTrade()])])[0]!.npcs[0]!;
  assert.deepEqual(dialogueOnly.dialogue, ["Fresh goods."]);
  assert.equal(dialogueOnly.trades?.length, 1);
});

test("trades config validates optional stock as an integer 1..MAX_TRADE_STOCK, defaults to null and drops unknown fields", () => {
  assert.equal(MAX_TRADE_STOCK, 1000);
  const prefix = 'world-host: npc "pip" trades[0].stock';
  for (const stock of [
    0,
    -1,
    1.5,
    MAX_TRADE_STOCK + 1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    "2",
    null,
    true,
    {},
    [],
  ]) {
    assertTradesRejected(
      [rawTrade({ stock })],
      `${prefix} must be an integer between 1 and ${MAX_TRADE_STOCK}`,
    );
  }

  const resolved = resolveWorlds([
    buildConfigWorld([
      rawTrade({ id: "unlimited", stockNote: "ignored" }),
      rawTrade({ id: "one", stock: 1, bonusStock: 5 }),
      rawTrade({ id: "max", stock: MAX_TRADE_STOCK }),
    ]),
  ])[0]!.npcs[0]!;
  assert.deepEqual(resolved.trades, [
    {
      id: "unlimited",
      label: "Exchange",
      give: { items: { turnip: 2 } },
      receive: { items: { carrot: 2 }, tools: [] },
      stock: null,
    },
    {
      id: "one",
      label: "Exchange",
      give: { items: { turnip: 2 } },
      receive: { items: { carrot: 2 }, tools: [] },
      stock: 1,
    },
    {
      id: "max",
      label: "Exchange",
      give: { items: { turnip: 2 } },
      receive: { items: { carrot: 2 }, tools: [] },
      stock: MAX_TRADE_STOCK,
    },
  ]);
  assert.deepEqual(Object.keys(resolved.trades![0]!), ["id", "label", "give", "receive", "stock"]);
  assert.equal(JSON.stringify(resolved.trades).includes("stockNote"), false, "unknown fields never reach the runtime");
  assert.equal(JSON.stringify(resolved.trades).includes("bonusStock"), false);
});

test("trades config rejects non-array, empty and over-limit trade lists with exact errors", () => {
  const prefix = 'world-host: npc "pip" trades';
  assertTradesRejected("nope", `${prefix} must be an array when present`);
  assertTradesRejected(42, `${prefix} must be an array when present`);
  assertTradesRejected({}, `${prefix} must be an array when present`);
  assertTradesRejected([], `${prefix} must contain between 1 and ${MAX_NPC_TRADES} trades`);
  assertTradesRejected([null], `${prefix}[0] must be an object`);
  assertTradesRejected(["trade"], `${prefix}[0] must be an object`);
  assertTradesRejected(
    Array.from({ length: MAX_NPC_TRADES + 1 }, (_, index) => rawTrade({ id: `trade-${index}` })),
    `${prefix} must contain between 1 and ${MAX_NPC_TRADES} trades`,
  );

  const eight = resolveWorlds([
    buildConfigWorld(Array.from({ length: MAX_NPC_TRADES }, (_, index) => rawTrade({ id: `trade-${index}` }))),
  ])[0]!.npcs[0]!;
  assert.equal(eight.trades?.length, MAX_NPC_TRADES);
});

test("trades config rejects malformed ids, labels and duplicate ids with exact errors", () => {
  const prefix = 'world-host: npc "pip" trades';
  for (const [, id] of [
    ["missing", undefined],
    ["number", 7],
    ["blank", "   "],
    ["empty", ""],
  ] as const) {
    assertTradesRejected(
      [rawTrade({ id })],
      `${prefix}[0].id must be a non-empty string`,
    );
  }
  assertTradesRejected(
    [rawTrade({ id: "i".repeat(MAX_TRADE_ID_LENGTH + 1) })],
    `${prefix}[0].id must be at most ${MAX_TRADE_ID_LENGTH} characters`,
  );
  assertTradesRejected(
    [rawTrade({ id: "dup" }), rawTrade({ id: " dup " })],
    `${prefix} id "dup" is duplicated`,
  );

  for (const [, tradeLabel] of [
    ["missing", undefined],
    ["number", 7],
    ["blank", "   "],
    ["empty", ""],
  ] as const) {
    assertTradesRejected(
      [rawTrade({ label: tradeLabel })],
      `${prefix}[0].label must be a non-empty string`,
    );
  }
  assertTradesRejected(
    [rawTrade({ label: "l".repeat(MAX_TRADE_LABEL_LENGTH + 1) })],
    `${prefix}[0].label must be at most ${MAX_TRADE_LABEL_LENGTH} characters`,
  );

  const maxed = resolveWorlds([
    buildConfigWorld([rawTrade({ id: "i".repeat(MAX_TRADE_ID_LENGTH), label: "l".repeat(MAX_TRADE_LABEL_LENGTH) })]),
  ])[0]!.npcs[0]!;
  assert.equal(maxed.trades?.[0]?.id.length, MAX_TRADE_ID_LENGTH);
  assert.equal(maxed.trades?.[0]?.label.length, MAX_TRADE_LABEL_LENGTH);
});

test("trades config rejects malformed give inventories with exact errors", () => {
  const prefix = 'world-host: npc "pip" trades[0].give';
  assertTradesRejected([rawTrade({ give: undefined })], `${prefix} must be an object`);
  assertTradesRejected([rawTrade({ give: [] })], `${prefix} must be an object`);
  assertTradesRejected([rawTrade({ give: "turnip" })], `${prefix} must be an object`);
  assertTradesRejected([rawTrade({ give: {} })], `${prefix}.items must be an object`);
  assertTradesRejected([rawTrade({ give: { items: undefined } })], `${prefix}.items must be an object`);
  assertTradesRejected([rawTrade({ give: { items: [] } })], `${prefix}.items must be an object`);
  assertTradesRejected([rawTrade({ give: { items: "turnip" } })], `${prefix}.items must be an object`);
  assertTradesRejected([rawTrade({ give: { items: {} } })], `${prefix}.items must contain between 1 and ${MAX_TRADE_ITEMS} entries`);
  assertTradesRejected(
    [rawTrade({ give: { items: { a: 1, b: 1, c: 1, d: 1, e: 1 } } })],
    `${prefix}.items must contain between 1 and ${MAX_TRADE_ITEMS} entries`,
  );
  assertTradesRejected([rawTrade({ give: { items: { " ": 1 } } })], `${prefix}.items key must be a non-empty string`);
  assertTradesRejected([rawTrade({ give: { items: { "  ": 1 } } })], `${prefix}.items key must be a non-empty string`);
  assertTradesRejected(
    [rawTrade({ give: { items: { ["k".repeat(MAX_TRADE_ITEM_LENGTH + 1)]: 1 } } })],
    `${prefix}.items key must be at most ${MAX_TRADE_ITEM_LENGTH} characters`,
  );
  assertTradesRejected(
    [rawTrade({ give: { items: { turnip: 1, " turnip ": 2 } } })],
    `${prefix}.items key "turnip" is duplicated`,
  );
  for (const [, count] of [
    ["zero", 0],
    ["negative", -1],
    ["fraction", 1.5],
    ["too large", 1001],
    ["string", "2"],
  ] as const) {
    assertTradesRejected(
      [rawTrade({ give: { items: { turnip: count } } })],
      `${prefix}.items["turnip"] must be an integer between 1 and 1000`,
    );
  }
  const accepted = resolveWorlds([
    buildConfigWorld([rawTrade({ give: { items: { turnip: 1000, ["k".repeat(MAX_TRADE_ITEM_LENGTH)]: 1 } } })]),
  ])[0]!.npcs[0]!;
  assert.deepEqual(accepted.trades?.[0]?.give.items, { turnip: 1000, ["k".repeat(MAX_TRADE_ITEM_LENGTH)]: 1 });
});

test("trades config rejects malformed receive sides, item maps and tool lists with exact errors", () => {
  const prefix = 'world-host: npc "pip" trades[0].receive';
  assertTradesRejected([rawTrade({ receive: undefined })], `${prefix} must be an object`);
  assertTradesRejected([rawTrade({ receive: [] })], `${prefix} must be an object`);
  assertTradesRejected([rawTrade({ receive: {} })], `${prefix} must supply items or tools`);
  assertTradesRejected([rawTrade({ receive: { items: {} } })], `${prefix}.items must contain between 1 and ${MAX_TRADE_ITEMS} entries`);
  assertTradesRejected([rawTrade({ receive: { items: "carrot" } })], `${prefix}.items must be an object when present`);
  assertTradesRejected([rawTrade({ receive: { items: 7 } })], `${prefix}.items must be an object when present`);
  assertTradesRejected(
    [rawTrade({ receive: { items: { a: 1, b: 1, c: 1, d: 1, e: 1 } } })],
    `${prefix}.items must contain between 1 and ${MAX_TRADE_ITEMS} entries`,
  );
  assertTradesRejected([rawTrade({ receive: { items: { carrot: 0 } } })], `${prefix}.items["carrot"] must be an integer between 1 and 1000`);
  assertTradesRejected([rawTrade({ receive: { items: { carrot: 1.5 } } })], `${prefix}.items["carrot"] must be an integer between 1 and 1000`);
  assertTradesRejected([rawTrade({ receive: { items: { carrot: 1001 } } })], `${prefix}.items["carrot"] must be an integer between 1 and 1000`);
  assertTradesRejected([rawTrade({ receive: { items: { " ": 1 } } })], `${prefix}.items key must be a non-empty string`);
  assertTradesRejected(
    [rawTrade({ receive: { items: { ["k".repeat(MAX_TRADE_ITEM_LENGTH + 1)]: 1 } } })],
    `${prefix}.items key must be at most ${MAX_TRADE_ITEM_LENGTH} characters`,
  );
  assertTradesRejected(
    [rawTrade({ receive: { items: { carrot: 1, " carrot ": 2 } } })],
    `${prefix}.items key "carrot" is duplicated`,
  );

  assertTradesRejected([rawTrade({ receive: { tools: "watering-can" } })], `${prefix}.tools must be an array when present`);
  assertTradesRejected([rawTrade({ receive: { tools: [] } })], `${prefix}.tools must contain between 1 and ${MAX_TRADE_TOOLS} entries`);
  assertTradesRejected(
    [rawTrade({ receive: { tools: ["hoe", "watering-can", "sickle", "a", "b"] } })],
    `${prefix}.tools must contain between 1 and ${MAX_TRADE_TOOLS} entries`,
  );
  assertTradesRejected([rawTrade({ receive: { tools: [7] } })], `${prefix}.tools[0] must be a non-empty string`);
  assertTradesRejected([rawTrade({ receive: { tools: ["   "] } })], `${prefix}.tools[0] must be a non-empty string`);
  assertTradesRejected(
    [rawTrade({ receive: { tools: ["t".repeat(MAX_TRADE_ITEM_LENGTH + 1)] } })],
    `${prefix}.tools[0] must be at most ${MAX_TRADE_ITEM_LENGTH} characters`,
  );
  assertTradesRejected(
    [rawTrade({ receive: { tools: ["sickle", " sickle "] } })],
    `${prefix}.tools id "sickle" is duplicated`,
  );
  assertTradesRejected(
    [rawTrade({ receive: { tools: ["axe"] } })],
    `${prefix}.tools[0] must name a configured tool, got "axe"`,
  );
  // Tools are optional when items are supplied; combined sides resolve both.
  assertTradesRejected([rawTrade({ receive: { items: { carrot: 1 }, tools: ["axe"] } })], `${prefix}.tools[0] must name a configured tool, got "axe"`);
  assertTradesRejected(
    [rawTrade({ receive: { tools: ["watering-can"] } })],
    `${prefix}.tools is only allowed when the world configures tools`,
    { omitTools: true },
  );
  const combined = resolveWorlds([
    buildConfigWorld([rawTrade({ receive: { items: { carrot: 1 }, tools: [" watering-can "] } })]),
  ])[0]!.npcs[0]!;
  assert.deepEqual(combined.trades?.[0]?.receive, { items: { carrot: 1 }, tools: ["watering-can"] });
});

test("trades config rejects non-talkable NPCs under the trades prefix", () => {
  const prefix = 'world-host: npc "pip" trades';
  assertTradesRejected(
    [rawTrade()],
    `${prefix} require dialogue, dialogueRules or a dialogueTree`,
    { npc: { dialogue: undefined } },
  );
  // Empty dialogue is rejected by its own validator before the talkable check,
  // so a silent NPC must omit dialogue entirely.
  assert.throws(
    () => resolveWorlds([buildConfigWorld([rawTrade()], { npc: { dialogue: [] } })]),
    { message: 'world-host: npc "pip" dialogue must contain between 1 and 16 lines' },
  );
  // Existing validation errors keep their own prefixes and ordering.
  assertTradesRejected(
    [rawTrade({ id: " " })],
    `${prefix}[0].id must be a non-empty string`,
    { npc: { dialogue: undefined } },
  );
});

// ---------------------------------------------------------------------------
// Runtime: successful trades
// ---------------------------------------------------------------------------

test("item-for-item trades consume give, delete zero keys, net same-item sides, are repeatable and replay idempotently", async () => {
  const netTrade: NpcTradeDefinition = {
    id: "net-trade",
    label: "Net Trade",
    give: { items: { turnip: 2 } },
    receive: { items: { turnip: 1, carrot: 1 } },
  };
  const world = tradeWorld([tradeNpc("pip", [ITEM_TRADE, netTrade])]);
  const { runtime, dataDir, clock } = await makeRuntime("item-item", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 2 };
    const at = clock.seconds();
    const first = await tradeAs(runtime, "sA", PLAYER_A, " pip ", " carrots-for-turnips ", clock);
    assert.deepEqual(successResultOf(first), {
      npcId: "pip",
      tradeId: "carrots-for-turnips",
      label: "Carrots for Turnips",
      at,
    });
    assert.deepEqual(player.inventory, { carrot: 2 }, "give key is consumed and deleted at zero");
    assert.equal(Object.hasOwn(player, "tools"), false, "item-only trades grant no tools");

    // Two more identical item trades execute in the same instant: no cooldown.
    player.inventory = { turnip: 4, carrot: 2 };
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)).ok, true);
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)).ok, true);
    assert.deepEqual(player.inventory, { carrot: 6 }, "item-only trades repeat and delete turnip at zero");

    // An item on both sides is consumed first and then added, keeping the leftover.
    player.inventory = { turnip: 2, carrot: 6 };
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "net-trade", clock)).ok, true);
    assert.deepEqual(player.inventory, { turnip: 1, carrot: 7 }, "same-item trade nets give then receive");

    // Replaying one command id returns the cached success without re-applying.
    player.inventory = { turnip: 2 };
    const envelope = commandFor(runtime, PLAYER_A, "trade", { npcId: "pip", tradeId: "carrots-for-turnips" }, clock);
    const beforeTrades = a.countEvents("trade");
    const beforeActions = a.countEvents("player:action");
    const applied = await runtime.handleCommand("sA", envelope);
    assert.equal(applied.ok, true);
    assert.equal(applied.duplicate, undefined);
    assert.deepEqual(player.inventory, { carrot: 2 });
    const replay = await runtime.handleCommand("sA", envelope);
    assert.equal(replay.ok, true);
    assert.equal(replay.duplicate, true, "duplicate command id is reported as a replay");
    assert.equal(replay.ok && replay.result && (replay.result as any).tradeId, "carrots-for-turnips");
    assert.deepEqual(player.inventory, { carrot: 2 }, "replay does not consume or grant twice");
    assert.equal(a.countEvents("trade"), beforeTrades + 1, "replay emits no second trade event");
    assert.equal(a.countEvents("player:action"), beforeActions + 1, "replay emits no second action event");
    assert.equal(Object.hasOwn(player, "tradeCounts"), false, "unlimited trades write no per-player counts");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("item-for-tool trades grant the tool, expose it in interest self.tools and reject a second purchase as already owned", async () => {
  const world = tradeWorld([tradeNpc("pip", [CAN_TRADE])]);
  const { runtime, dataDir, clock } = await makeRuntime("item-tool", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { carrot: 3, turnip: 1 };
    const result = await tradeAs(runtime, "sA", PLAYER_A, "pip", "watering-can-for-carrots", clock);
    assert.deepEqual(successResultOf(result), {
      npcId: "pip",
      tradeId: "watering-can-for-carrots",
      label: "Watering Can (2 carrots)",
      at: clock.seconds(),
    });
    assert.deepEqual(player.inventory, { carrot: 1, turnip: 1 }, "only the give side changes inventory");
    assert.deepEqual(player.tools, ["watering-can"]);
    runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.tools, [
      { id: "watering-can", name: "Watering Can", effect: "waterEnergyDiscount", value: 1 },
    ]);

    // The same tool trade is refused while owned, even with the cost in hand.
    player.inventory = { carrot: 2, turnip: 1 };
    const again = await tradeAs(runtime, "sA", PLAYER_A, "pip", "watering-can-for-carrots", clock);
    assert.deepEqual(failureOf(again), { code: "trade_already_owned", error: "You already own that tool." });
    assert.deepEqual(player.inventory, { carrot: 2, turnip: 1 }, "already-owned rejection consumes nothing");
    assert.deepEqual(player.tools, ["watering-can"]);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("combined item-and-tool trades apply multiple rewards, broadcast exact trade/action shapes and touch no other state", async () => {
  const bundle: NpcTradeDefinition = {
    id: "bundle",
    label: "Harvest Bundle",
    give: { items: { turnip: 1, carrot: 1 } },
    receive: { items: { tomato: 2, carrot: 1 }, tools: ["watering-can", "sickle"] },
  };
  const world = tradeWorld([tradeNpc("pip", [bundle])]);
  const { runtime, dataDir, clock } = await makeRuntime("combined", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 1, carrot: 1 };
    const updatedAt = player.updatedAt;
    const untouched = structuredClone({
      claims: runtime.state.claims,
      crops: runtime.state.crops,
      clock: runtime.state.clock,
      ledger: runtime.state.ledger,
    });
    const at = clock.seconds();
    const result = await tradeAs(runtime, "sA", PLAYER_A, "pip", "bundle", clock);
    assert.deepEqual(successResultOf(result), {
      npcId: "pip",
      tradeId: "bundle",
      label: "Harvest Bundle",
      at,
    });
    assert.deepEqual(player.inventory, { tomato: 2, carrot: 1 }, "give items consumed then all receive items added");
    assert.deepEqual(player.tools, ["watering-can", "sickle"], "all receive tools granted in config order");
    assert.equal(player.updatedAt, updatedAt, "trade leaves the unrelated player timestamp untouched");

    const tradeEvent = a.latestEvent("trade");
    assert.deepEqual(tradeEvent, {
      type: "trade",
      data: {
        from: PLAYER_A,
        name: "Ada",
        npcId: "pip",
        tradeId: "bundle",
        label: "Harvest Bundle",
        at,
      },
    });
    assert.deepEqual(a.events().slice(-2), [
      tradeEvent,
      { type: "player:action", data: { from: PLAYER_A, action: "trade", npcId: "pip" } },
    ]);
    assert.deepEqual(
      structuredClone({
        claims: runtime.state.claims,
        crops: runtime.state.crops,
        clock: runtime.state.clock,
        ledger: runtime.state.ledger,
      }),
      untouched,
      "trade leaves claims, crops, clock and ledger untouched",
    );
    runtime.tick(100);
    assert.deepEqual(
      a.latestInterest().self.tools?.map((tool) => tool.id),
      ["watering-can", "sickle"],
      "both granted tools are visible in interest",
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("trade rejects invalid payloads, not-joined, unknown NPCs and unknown trades without mutating state", async () => {
  const world = tradeWorld([tradeNpc("pip", [ITEM_TRADE])]);
  const { runtime, dataDir, clock } = await makeRuntime("failures", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 2, carrot: 2 };
    const before = structuredClone(player);

    const invalid: unknown[] = [
      {},
      { npcId: "pip" },
      { tradeId: "carrots-for-turnips" },
      { npcId: "", tradeId: "carrots-for-turnips" },
      { npcId: "   ", tradeId: "carrots-for-turnips" },
      { npcId: 7, tradeId: "carrots-for-turnips" },
      { npcId: "pip", tradeId: "" },
      { npcId: "pip", tradeId: "   " },
      { npcId: "pip", tradeId: 7 },
      { npcId: null, tradeId: null },
    ];
    for (const payload of invalid) {
      const failure = failureOf(await tradePayloadAs(runtime, "sA", PLAYER_A, payload, clock));
      assert.deepEqual(failure, { code: "invalid_trade", error: "Choose a trade." }, JSON.stringify(payload));
    }

    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "ghost", "carrots-for-turnips", clock)),
      { code: "unknown_npc", error: "That NPC is not here." },
    );
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "not-a-trade", clock)),
      { code: "unknown_trade", error: "That trade is not available." },
    );
    assert.deepEqual(player, before, "invalid and unknown targets leave the player untouched");
    assert.equal(a.countEvents("trade"), 0);
    assert.equal(a.countEvents("player:action"), 0);

    // A live session whose stored player is gone reaches the handler's own
    // not-joined guard (the router-level guard answers before the handler).
    delete runtime.state.players[PLAYER_A];
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)),
      { code: "not_joined", error: "Join the world before trading." },
    );
    assert.equal(a.countEvents("trade"), 0);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("trade range uses the shared inclusive 2.5 m talk range against authoritative poses", async () => {
  const world = tradeWorld([tradeNpc("pip", [ITEM_TRADE])]);
  const { runtime, dataDir, clock } = await makeRuntime("range", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(100);
    const pip = a.latestInterest().npcs.find((npc) => npc.id === "pip")!;
    assert.deepEqual({ x: pip.x, z: pip.z }, TRADE_POSE, "authoritative NPC pose");

    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 4 };

    player.x = pip.x + 3;
    player.z = pip.z;
    const before = structuredClone(player);
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)),
      { code: "too_far", error: "Pip is too far away to trade with." },
    );
    assert.deepEqual(player, before, "a too-far trade mutates nothing");

    // Exactly at the inclusive boundary succeeds.
    player.x = pip.x + 2.5;
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)).ok, true);
    assert.deepEqual(player.inventory, { turnip: 2, carrot: 2 });

    // Just outside the boundary is refused again.
    player.x = pip.x + 2.5001;
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)),
      { code: "too_far", error: "Pip is too far away to trade with." },
    );
    assert.deepEqual(player.inventory, { turnip: 2, carrot: 2 });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("trade_already_owned runs before affordability when any receive tool is owned, consuming nothing", async () => {
  const doubleToolTrade: NpcTradeDefinition = {
    id: "double-tool",
    label: "Double Tool",
    give: { items: { carrot: 2 } },
    receive: { tools: ["hoe", "watering-can"] },
  };
  const world = tradeWorld([tradeNpc("pip", [CAN_TRADE, doubleToolTrade])]);
  const { runtime, dataDir, clock } = await makeRuntime("already-owned", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.tools = ["watering-can"];
    // No carrots at all: ownership must win over affordability.
    player.inventory = {};
    const before = structuredClone(player);
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "watering-can-for-carrots", clock)),
      { code: "trade_already_owned", error: "You already own that tool." },
    );
    assert.deepEqual(player, before, "already-owned check precedes affordability and mutates nothing");

    // One already-owned tool among several receive tools still rejects the
    // whole trade before the cost is consumed.
    player.inventory = { carrot: 2 };
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "double-tool", clock)),
      { code: "trade_already_owned", error: "You already own that tool." },
    );
    assert.deepEqual(player.inventory, { carrot: 2 });
    assert.deepEqual(player.tools, ["watering-can"]);
    assert.equal(a.countEvents("trade"), 0);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("trade_cannot_afford checks every give item before any mutation", async () => {
  const bundleGive: NpcTradeDefinition = {
    id: "bundle-give",
    label: "Bundle Give",
    give: { items: { carrot: 1, turnip: 1 } },
    receive: { items: { tomato: 1 } },
  };
  const world = tradeWorld([tradeNpc("pip", [CAN_TRADE, bundleGive])]);
  const { runtime, dataDir, clock } = await makeRuntime("afford", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { carrot: 1 };
    const before = structuredClone(player);
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "watering-can-for-carrots", clock)),
      { code: "trade_cannot_afford", error: "You don't have what that trade needs." },
    );
    assert.deepEqual(player, before);
    assert.equal(Object.hasOwn(player, "tools"), false);

    // One give item is present and one is missing: nothing is partially consumed.
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "bundle-give", clock)),
      { code: "trade_cannot_afford", error: "You don't have what that trade needs." },
    );
    assert.deepEqual(player.inventory, { carrot: 1 }, "no partial consumption on an unaffordable trade");
    assert.equal(Object.hasOwn(player, "tools"), false);
    assert.equal(a.countEvents("trade"), 0);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("muted players can still trade while chat and talk remain muted", async () => {
  const moderation: RuntimeModeration = {
    isBanned: () => false,
    isMuted: () => true,
  };
  const limited = stockTrade(
    { ...ITEM_TRADE, id: "limited-carrots-for-turnips", label: "Limited Carrots for Turnips" },
    1,
  );
  const world = tradeWorld([tradeNpc("pip", [ITEM_TRADE, limited])]);
  const { runtime, dataDir, clock } = await makeRuntime("muted", world, makeClock(), moderation);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 4 };

    const chat = await runtime.handleCommand(
      "sA",
      commandFor(runtime, PLAYER_A, "chat", { text: "hello" }, clock),
    );
    assert.deepEqual(failureOf(chat), { code: "muted", error: "You are muted by a host moderator." });
    const talk = await talkAs(runtime, "sA", PLAYER_A, "pip", clock);
    assert.deepEqual(failureOf(talk), { code: "muted", error: "You are muted by a host moderator." });

    const traded = await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock);
    assert.equal(traded.ok, true, "trading is not chat and has no mute gate");
    assert.deepEqual(player.inventory, { turnip: 2, carrot: 2 });
    assert.equal(a.countEvents("trade"), 1);

    const stocked = await tradeAs(runtime, "sA", PLAYER_A, "pip", "limited-carrots-for-turnips", clock);
    assert.equal(stocked.ok, true, "a muted player can still complete a stocked trade");
    assert.deepEqual(player.inventory, { carrot: 4 });
    assert.deepEqual(plain(player.tradeCounts), { pip: { "limited-carrots-for-turnips": 1 } });
    assert.equal(a.countEvents("trade"), 2);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("trade leaves talk cooldown, dialogue cursors and an open dialogue-tree node untouched", async () => {
  const pip = tradeNpc("pip", [ITEM_TRADE], { dialogue: ["First line.", "Second line."] });
  const bram: NpcDefinition = {
    id: "bram",
    name: "Bram",
    kind: "elder",
    route: [{ ...TRADE_POSE }],
    dialogueTree: {
      start: "greet",
      nodes: [
        { id: "greet", text: "Hello.", choices: [{ id: "ask", label: "Ask", next: "answer" }] },
        { id: "answer", text: "Answer." },
      ],
    },
    trades: [ITEM_TRADE],
  };
  const world = tradeWorld([pip, bram]);
  const { runtime, dataDir, clock } = await makeRuntime("dialogue-state", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    runtime.state.players[PLAYER_A]!.inventory = { turnip: 20 };

    const t0 = clock.seconds();
    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "pip", clock)).ok, true);
    clock.advance(200);
    const traded = await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock);
    assert.equal(traded.ok, true, "trade has no cooldown right after a talk");
    clock.advance(60);
    // 260 ms after the talk (60 ms after the trade) the talk cooldown has
    // elapsed, so trade neither reset it nor advanced the linear cursor.
    const secondLine = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "pip", clock)) as any;
    assert.equal(secondLine.line, "Second line.", "trade did not consume a dialogue line");
    assert.equal(secondLine.lineIndex, 1);

    // Open Bram's tree conversation, trade while it is open, then use the same
    // active node's choice: the node must still be "greet".
    clock.advance(250);
    const opened = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "bram", clock)) as any;
    assert.equal(opened.nodeId, "greet");
    assert.deepEqual(opened.choices, [{ id: "ask", label: "Ask" }]);
    const bramTrade = await tradeAs(runtime, "sA", PLAYER_A, "bram", "carrots-for-turnips", clock);
    assert.equal(bramTrade.ok, true, "a trade is allowed while a dialogue node is open");
    clock.advance(250);
    const answer = await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "ask", clock);
    assert.equal(answer.ok, true, "the open dialogue node survives the trade");
    assert.equal((successResultOf(answer) as any).nodeId, "answer");
    assert.equal(a.countEvents("trade"), 2);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Runtime: persistence, exports, interest and demo
// ---------------------------------------------------------------------------

test("trades are per-player, persist inventory and tools across restart, and old saves without tools still load", async () => {
  const world = tradeWorld();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-trades-persist-"));
  const clock = makeClock();
  try {
    let runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      const b = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
      runtime.state.players[PLAYER_A]!.inventory = { turnip: 2, carrot: 1 };
      runtime.state.players[PLAYER_B]!.inventory = { carrot: 4 };
      assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)).ok, true);
      assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "watering-can-for-carrots", clock)).ok, true);
      assert.deepEqual(runtime.state.players[PLAYER_A]!.inventory, { carrot: 1 });
      assert.deepEqual(runtime.state.players[PLAYER_A]!.tools, ["watering-can"]);
      assert.deepEqual(runtime.state.players[PLAYER_B]!.inventory, { carrot: 4 }, "another player's inventory is independent");
      assert.equal(Object.hasOwn(runtime.state.players[PLAYER_B]!, "tools"), false);

      await runtime.flush();
      const saved = JSON.parse(await readFile(runtime.storePath, "utf8")) as WorldSave;
      assert.deepEqual(saved.players[PLAYER_A]!.tools, ["watering-can"]);
      assert.deepEqual(saved.players[PLAYER_B]!.inventory, { carrot: 4 });
      assert.equal(Object.hasOwn(saved, "trades"), false, "trades are host config, never world-save state");
      assert.equal(Object.hasOwn(saved, "tools"), false, "tools are never world-save top-level config");
      assert.equal(validateWorldSave(saved), true);
    } finally {
      await runtime.dispose();
    }

    runtime = await openRuntime(dataDir, world, clock);
    try {
      assert.deepEqual(runtime.state.players[PLAYER_A]!.inventory, { carrot: 1 });
      assert.deepEqual(runtime.state.players[PLAYER_A]!.tools, ["watering-can"]);
      assert.deepEqual(runtime.state.players[PLAYER_B]!.inventory, { carrot: 4 });
      assert.equal(Object.hasOwn(runtime.state.players[PLAYER_B]!, "tools"), false);
      const a = new MockTransport();
      await join(runtime, "sA-restarted", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.deepEqual(
        a.latestInterest().self.tools?.map((tool) => tool.id),
        ["watering-can"],
        "restarted interest exposes the traded tool",
      );
    } finally {
      await runtime.dispose();
    }

    // Simulate a save written before owned tools existed, then reopen it.
    const saved = JSON.parse(await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8")) as any;
    delete saved.players[PLAYER_A].tools;
    delete saved.players[PLAYER_B].tools;
    assert.equal(validateWorldSave(saved), true, "save without tools still validates");
    await writeFile(path.join(dataDir, "worlds", "plaza.json"), JSON.stringify(saved));

    runtime = await openRuntime(dataDir, world, clock);
    try {
      assert.equal(Object.hasOwn(runtime.state.players[PLAYER_A]!, "tools"), false);
      assert.deepEqual(runtime.state.players[PLAYER_A]!.inventory, { carrot: 1 });
      const a = new MockTransport();
      await join(runtime, "sA-old-save", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.deepEqual(a.latestInterest().self.tools, [], "an old save reopens with no owned tools");
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("soft exports and imports neither carry nor clear owned tools, and manifests and saves stay trades-free", async () => {
  const world = tradeWorld();
  const source = await makeRuntime("export-source", world);
  const target = await makeRuntime("export-target", world);
  const fresh = await makeRuntime("export-fresh", world);
  try {
    const a = new MockTransport();
    await join(source.runtime, "sA", a, PLAYER_A_KEYS, source.clock, "Ada");
    const sourcePlayer = source.runtime.state.players[PLAYER_A]!;
    sourcePlayer.inventory = { turnip: 4 };
    assert.equal((await tradeAs(source.runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", source.clock)).ok, true);
    assert.equal((await tradeAs(source.runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", source.clock)).ok, true);
    assert.equal((await tradeAs(source.runtime, "sA", PLAYER_A, "pip", "watering-can-for-carrots", source.clock)).ok, true);
    assert.deepEqual(sourcePlayer.inventory, { carrot: 2 });
    assert.deepEqual(sourcePlayer.tools, ["watering-can"]);

    const envelope = source.runtime.createPlayerExport(PLAYER_A);
    const keys = envelope.payload.entries.map((entry) => entry.key);
    assert.equal(keys.some((key) => /tool|trade/i.test(key)), false, "exports never include tools or trades");
    assert.equal(JSON.stringify(envelope).includes("watering-can"), false, "export payload never names a tool id");
    assert.equal(JSON.stringify(envelope).includes("carrots-for-turnips"), false, "export payload never names a trade id");

    // A target that already owns a tool keeps it across a merge import.
    const targetB = new MockTransport();
    await join(target.runtime, "sB", targetB, PLAYER_B_KEYS, target.clock, "Bob");
    const targetPlayer = target.runtime.state.players[PLAYER_B]!;
    targetPlayer.inventory = { turnip: 2 };
    assert.equal((await tradeAs(target.runtime, "sB", PLAYER_B, "pip", "sickle-for-turnips", target.clock)).ok, true);
    assert.deepEqual(targetPlayer.tools, ["sickle"]);
    target.clock.advance(1000);
    fresh.clock.advance(1000);
    // Import the source player's own pubkey into a target that also owns a tool.
    const targetA = {
      pubkey: PLAYER_A,
      name: "Ada",
      x: 1,
      z: 0.5,
      yaw: 0,
      inventory: {},
      profile: {},
      tools: ["sickle"],
      updatedAt: 100,
    };
    target.runtime.state.players[PLAYER_A] = targetA;
    const merged = target.runtime.importSoft({
      envelope,
      mode: "merge",
      sourceManifest: source.runtime.manifest,
      now: target.clock.seconds(),
    });
    assert.equal(merged.ok, true, JSON.stringify(merged));
    assert.deepEqual(target.runtime.state.players[PLAYER_A]!.tools, ["sickle"], "imports never clear owned tools");
    assert.equal(target.runtime.state.players[PLAYER_A]!.inventory.carrot, 2, "portable inventory still imports");

    // A new-character import creates no owned-tool list and applies no trades.
    const created = fresh.runtime.importSoft({
      envelope: source.runtime.createPlayerExport(PLAYER_A),
      mode: "new-character",
      sourceManifest: source.runtime.manifest,
      now: fresh.clock.seconds(),
    });
    assert.equal(created.ok, true, JSON.stringify(created));
    assert.equal(Object.hasOwn(fresh.runtime.state.players[PLAYER_A]!, "tools"), false);
    assert.equal(Object.hasOwn(fresh.runtime.state.players[PLAYER_A]!, "trades"), false);

    // Trades are host config: neither the signed manifest nor the save carries them.
    assert.equal(JSON.stringify(source.runtime.manifest).includes('"trades"'), false, "manifest has no trades");
    assert.equal(JSON.stringify(source.runtime.manifest).includes('"tools"'), false, "manifest has no tools");
    await source.runtime.flush();
    const savedRaw = await readFile(source.runtime.storePath, "utf8");
    assert.equal(savedRaw.includes('"trades"'), false, "world save has no trades");
    assert.equal(JSON.parse(savedRaw).players[PLAYER_A].tools[0], "watering-can", "only owned tools persist");
  } finally {
    await source.runtime.dispose();
    await target.runtime.dispose();
    await fresh.runtime.dispose();
    await rm(source.dataDir, { recursive: true, force: true });
    await rm(target.dataDir, { recursive: true, force: true });
    await rm(fresh.dataDir, { recursive: true, force: true });
  }
});

test("interest npcs[].trades lists trimmed {id,label} in config order only for configured NPCs and keeps old view shapes", async () => {
  const pip = tradeNpc("pip", [SICKLE_TRADE, ITEM_TRADE]);
  const guide: NpcDefinition = {
    id: "guide",
    name: "Guide",
    kind: "guide",
    route: [{ x: -1.5, z: 0.5 }],
    dialogue: ["Welcome."],
  };
  const bram: NpcDefinition = {
    id: "bram",
    name: "Bram",
    kind: "elder",
    route: [{ x: 2.5, z: 0.5 }],
    dialogue: ["Hello."],
  };
  const world = tradeWorld([guide, pip, bram]);
  const { runtime, dataDir, clock } = await makeRuntime("interest", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const views = a.latestInterest().npcs;
    assert.deepEqual(views.map((view) => view.id), ["guide", "pip", "bram"]);
    const oldKeys = ["id", "name", "kind", "avatar", "x", "z", "yaw", "speed", "talkable", "activity"];
    assert.deepEqual(Object.keys(views[0]!), oldKeys, "NPCs without trades keep the exact prior NpcView keys");
    assert.deepEqual(Object.keys(views[2]!), oldKeys);
    assert.equal(Object.hasOwn(views[0]!, "trades"), false);
    assert.equal(Object.hasOwn(views[2]!, "trades"), false);
    assert.deepEqual(Object.keys(views[1]!), [...oldKeys, "trades"]);
    assert.deepEqual(views[1]!.trades, [
      { id: "sickle-for-turnips", label: "Sickle (2 turnips)" },
      { id: "carrots-for-turnips", label: "Carrots for Turnips" },
    ]);
    for (const trade of views[1]!.trades!) assert.deepEqual(Object.keys(trade), ["id", "label"]);
    assert.equal(JSON.stringify(views[1]!.trades).includes("give"), false, "views expose no trade costs or rewards");
    const typed: NpcTradeView[] | undefined = views[1]!.trades;
    assert.equal(typed?.length, 2);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("both demo configs give Pip fifteen seed trades and three stock-limited barter trades, keep the rest of Pip and other NPCs intact, and complete Bram's reward into Pip's Watering Can in both worlds", async () => {
  const seedSpecs = [
    { id: "turnip", name: "Turnip", price: 4 },
    { id: "potato", name: "Potato", price: 6 },
    { id: "cucumber", name: "Cucumber", price: 8 },
    { id: "strawberry", name: "Strawberry", price: 12 },
    { id: "cabbage", name: "Cabbage", price: 14 },
    { id: "tomato", name: "Tomato", price: 10 },
    { id: "corn", name: "Corn", price: 14 },
    { id: "onion", name: "Onion", price: 8 },
    { id: "pineapple", name: "Pineapple", price: 30 },
    { id: "pumpkin", name: "Pumpkin", price: 18 },
    { id: "eggplant", name: "Eggplant", price: 10 },
    { id: "carrot", name: "Carrot", price: 6 },
    { id: "sweet-potato", name: "Sweet Potato", price: 10 },
    { id: "spinach", name: "Spinach", price: 5 },
    { id: "green-pepper", name: "Green Pepper", price: 8 },
  ] as const;
  const rawTrades: NpcTradeDefinition[] = [
    ...seedSpecs.map(({ id, name, price }) => ({
      id: `buy-${id}-seeds`,
      label: `${name} seeds (${price} coins)`,
      give: { coins: price },
      receive: { items: { [`${id}-seed`]: 1 } },
    })),
    {
      id: "watering-can-for-carrots",
      label: "Watering Can (2 carrots)",
      give: { items: { carrot: 2 } },
      receive: { tools: ["watering-can"] },
      stock: 1,
    },
    {
      id: "sickle-for-turnips",
      label: "Sickle (2 turnips)",
      give: { items: { turnip: 2 } },
      receive: { tools: ["sickle"] },
      stock: 1,
    },
    {
      id: "carrot-for-turnip",
      label: "Carrot (1 turnip)",
      give: { items: { turnip: 1 } },
      receive: { items: { carrot: 1 } },
      stock: 2,
    },
  ];
  const resolvedTrades: ResolvedNpcTrade[] = [
    ...seedSpecs.map(({ id, name, price }) => ({
      id: `buy-${id}-seeds`,
      label: `${name} seeds (${price} coins)`,
      give: { items: {}, coins: price },
      receive: { items: { [`${id}-seed`]: 1 }, tools: [] },
      stock: null,
    })),
    {
      id: "watering-can-for-carrots",
      label: "Watering Can (2 carrots)",
      give: { items: { carrot: 2 } },
      receive: { items: {}, tools: ["watering-can"] },
      stock: 1,
    },
    {
      id: "sickle-for-turnips",
      label: "Sickle (2 turnips)",
      give: { items: { turnip: 2 } },
      receive: { items: {}, tools: ["sickle"] },
      stock: 1,
    },
    {
      id: "carrot-for-turnip",
      label: "Carrot (1 turnip)",
      give: { items: { turnip: 1 } },
      receive: { items: { carrot: 1 }, tools: [] },
      stock: 2,
    },
  ];
  const expectedPipRest = {
    id: "pip",
    name: "Pip",
    kind: "merchant",
    avatar: "merchant",
    speed: 1.2,
    loop: true,
    route: [{ x: 11.5, z: 1.5 }],
    dialogue: [
      "Seeds, tools, fair trades—Pip's stall is open from first light till the lanterns are lit.",
      "If it grows in this valley, I've probably got a packet of it. No coin? Bring me a turnip and we'll come to an arrangement.",
    ],
    dialogueRules: [
      { hasItem: "turnip", minCount: 1, lines: ["A turnip with shoulders! I'll trade you a carrot for it, straight up."] },
      { hasItem: "tomato", minCount: 1, lines: ["Now that's a tomato. You grew this yourself? I'd say you've a feel for the soil."] },
    ],
    schedule: [{ from: 0, to: 86400, activity: "trading", route: [{ x: 11.5, z: 1.5 }] }],
  };

  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ] as const) {
    assert.deepEqual(worlds.map((world) => world.worldId), ["plaza", "garden"], `${label}: both demo worlds`);
    for (const world of worlds) {
      const rawPip = world.npcs?.find((npc) => npc.id === "pip");
      assert.ok(rawPip, `${label}/${world.worldId}: Pip`);
      const { trades: rawPipTrades, ...rawPipRest } = rawPip;
      assert.deepEqual(rawPipTrades, rawTrades, `${label}/${world.worldId}: raw Pip trades`);
      assert.deepEqual(rawPipRest, expectedPipRest, `${label}/${world.worldId}: all other Pip fields untouched`);
      assert.deepEqual(
        world.npcs?.filter((npc) => npc.trades !== undefined).map((npc) => npc.id),
        ["pip"],
        `${label}/${world.worldId}: only Pip configures trades`,
      );
    }

    const resolved = resolveWorlds([...worlds]);
    assert.deepEqual(resolved.map((world) => world.worldId), ["plaza", "garden"], label);
    for (const world of resolved) {
      const pip = world.npcs.find((npc) => npc.id === "pip")!;
      const { trades, ...rest } = pip;
      assert.deepEqual(trades, resolvedTrades, `${label}/${world.worldId}: resolved Pip trades`);
      assert.deepEqual(rest, expectedPipRest, `${label}/${world.worldId}: resolved Pip keeps original fields`);
      assert.equal(
        pip.dialogueRules.length,
        expectedPipRest.dialogueRules.length,
        `${label}/${world.worldId}: Pip keeps his dialogue rules`,
      );
      assert.deepEqual(
        world.npcs.filter((npc) => npc.trades !== undefined).map((npc) => npc.id),
        ["pip"],
        `${label}/${world.worldId}: only Pip resolves trades`,
      );
    }

    // End-to-end loop in each demo world: farm a turnip, hand it to Bram for
    // carrots + Hoe, then spend the two carrots with Pip for the Watering Can.
    for (const world of worlds) {
      const clock = makeClock();
      const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-trades-demo-"));
      const runtime = await openRuntime(dataDir, world, clock);
      try {
        const a = new MockTransport();
        await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
        runtime.tick(100);
        const views = a.latestInterest().npcs;
        const pipView = views.find((npc) => npc.id === "pip")!;
        assert.equal(pipView.talkable, true, `${label}/${world.worldId}: Pip remains talkable`);
        assert.deepEqual(
          pipView.trades,
          rawTrades.map(({ id, label: tradeLabel, stock }) => ({
            id,
            label: tradeLabel,
            ...(stock === undefined ? {} : { remaining: stock }),
          })),
          `${label}/${world.worldId}: Pip advertises the seed trades and all stocked trades at full remaining`,
        );
        const bramView = views.find((npc) => npc.id === "bram")!;
        assert.equal(Object.hasOwn(bramView, "trades"), false, `${label}/${world.worldId}: Bram has no trades`);

        const player = runtime.state.players[PLAYER_A]!;
        player.x = bramView.x;
        player.z = bramView.z;
        await talkAs(runtime, "sA", PLAYER_A, "bram", clock);
        clock.advance(250);
        assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "offer", clock)).ok, true);
        clock.advance(250);
        assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "accept", clock)).ok, true);
        player.inventory.turnip = 1;
        clock.advance(250);
        await talkAs(runtime, "sA", PLAYER_A, "bram", clock);
        clock.advance(250);
        const handin = await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "handin", clock);
        assert.equal(handin.ok, true, `${label}/${world.worldId}: Bram hand-in`);
        assert.deepEqual(player.inventory, { carrot: 2 }, `${label}/${world.worldId}: Bram's two carrots`);
        assert.deepEqual(player.tools, ["hoe"], `${label}/${world.worldId}: Bram's Hoe`);

        player.x = pipView.x;
        player.z = pipView.z;
        const bought = await tradeAs(runtime, "sA", PLAYER_A, "pip", "watering-can-for-carrots", clock);
        assert.equal(bought.ok, true, `${label}/${world.worldId}: Pip trade`);
        assert.deepEqual(player.inventory, {}, `${label}/${world.worldId}: carrots paid to Pip`);
        assert.deepEqual(player.tools, ["hoe", "watering-can"], `${label}/${world.worldId}: Watering Can bought`);
        runtime.tick(100);
        assert.deepEqual(
          a.latestInterest().self.tools?.map((tool) => tool.id),
          ["hoe", "watering-can"],
          `${label}/${world.worldId}: interest exposes the traded tool`,
        );

        // The repeatable turnip-for-carrot trade works exactly twice, then the
        // third attempt is sold out for this player. Stock on the tool trades
        // is visible in interest and still lets each tool trade complete once.
        player.inventory = { turnip: 4 };
        assert.equal(
          (await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrot-for-turnip", clock)).ok,
          true,
          `${label}/${world.worldId}: first carrot-for-turnip`,
        );
        assert.equal(
          (await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrot-for-turnip", clock)).ok,
          true,
          `${label}/${world.worldId}: second carrot-for-turnip`,
        );
        assert.deepEqual(player.inventory, { turnip: 2, carrot: 2 }, `${label}/${world.worldId}: two carrot trades`);
        assert.deepEqual(
          failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrot-for-turnip", clock)),
          { code: "trade_out_of_stock", error: "That trade is sold out." },
          `${label}/${world.worldId}: third carrot trade is sold out`,
        );
        assert.deepEqual(player.inventory, { turnip: 2, carrot: 2 }, `${label}/${world.worldId}: sold-out trade mutates nothing`);
        runtime.tick(100);
        assert.deepEqual(
          a.latestInterest().npcs.find((npc) => npc.id === "pip")!.trades,
          rawTrades.map(({ id, label: tradeLabel, stock }) => ({
            id,
            label: tradeLabel,
            ...(stock === undefined
              ? {}
              : {
                  remaining:
                    id === "watering-can-for-carrots" || id === "carrot-for-turnip" ? 0 : stock,
                }),
          })),
          `${label}/${world.worldId}: interest remaining reflects the demo stock`,
        );
        assert.equal(
          (await tradeAs(runtime, "sA", PLAYER_A, "pip", "sickle-for-turnips", clock)).ok,
          true,
          `${label}/${world.worldId}: Sickle trade still works once`,
        );
        assert.deepEqual(player.tools, ["hoe", "watering-can", "sickle"]);
        assert.deepEqual(
          failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "sickle-for-turnips", clock)),
          { code: "trade_already_owned", error: "You already own that tool." },
          `${label}/${world.worldId}: a repeated Sickle purchase is already owned`,
        );
      } finally {
        await runtime.dispose();
        await rm(dataDir, { recursive: true, force: true });
      }
    }
  }
});

test("equip-mode trades auto-select the first owned configured tool only when no valid active tool exists", async () => {
  const HOE_TRADE: NpcTradeDefinition = {
    id: "hoe-for-turnips",
    label: "Hoe (2 turnips)",
    give: { items: { turnip: 2 } },
    receive: { tools: ["hoe"] },
  };
  const world = tradeWorld([tradeNpc("pip", [ITEM_TRADE, CAN_TRADE, SICKLE_TRADE, HOE_TRADE])], {
    toolMode: "equip",
  });
  const { runtime, dataDir, clock } = await makeRuntime("equip-grant", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const ada = runtime.state.players[PLAYER_A]!;
    ada.inventory = { turnip: 4, carrot: 2 };
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "sickle-for-turnips", clock)).ok, true);
    assert.deepEqual(ada.tools, ["sickle"]);
    assert.equal(ada.equippedTool, "sickle", "first grant auto-equips when no valid tool was active");
    clock.advance(1000);
    assert.equal(
      (await tradeAs(runtime, "sA", PLAYER_A, "pip", "watering-can-for-carrots", clock)).ok,
      true,
    );
    assert.deepEqual(ada.tools, ["sickle", "watering-can"]);
    assert.equal(ada.equippedTool, "sickle", "a later grant keeps the valid active tool");
    runtime.tick(100);
    assert.equal(a.latestInterest().self.equippedTool, "sickle");

    // A stale stored selection is not a valid active tool, so the grant records
    // the first owned tool in world config order (hoe before sickle).
    const b = new MockTransport();
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const bob = runtime.state.players[PLAYER_B]!;
    bob.inventory = { turnip: 2 };
    bob.tools = ["sickle"];
    bob.equippedTool = "removed-tool";
    assert.equal((await tradeAs(runtime, "sB", PLAYER_B, "pip", "hoe-for-turnips", clock)).ok, true);
    assert.deepEqual(bob.tools, ["sickle", "hoe"]);
    assert.equal(bob.equippedTool, "hoe", "first owned configured tool in world config order");
    runtime.tick(100);
    assert.equal(b.latestInterest().self.equippedTool, "hoe");
    assert.equal(a.latestInterest().self.equippedTool, "sickle", "players remain independent");

    // An item-only trade grants no tool and never records a selection, even
    // when the player owns a tool but has no valid equipped marker yet.
    const c = new MockTransport();
    const playerCKeys = serverKeypairFromHex("33".repeat(32));
    await join(runtime, "sC", c, playerCKeys, clock, "Cara");
    const cara = runtime.state.players[playerCKeys.pubkey]!;
    cara.inventory = { turnip: 2 };
    cara.tools = ["sickle"];
    assert.equal(Object.hasOwn(cara, "equippedTool"), false);
    assert.equal((await tradeAs(runtime, "sC", playerCKeys.pubkey, "pip", "carrots-for-turnips", clock)).ok, true);
    assert.deepEqual(cara.tools, ["sickle"]);
    assert.equal(Object.hasOwn(cara, "equippedTool"), false, "an item-only trade does not auto-equip");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Limited-stock trades
// ---------------------------------------------------------------------------

test("stocked item trades succeed exactly stock times, then report trade_out_of_stock without mutating state or emitting events", async () => {
  const world = tradeWorld([tradeNpc("pip", [stockTrade(ITEM_TRADE, 2)])]);
  const { runtime, dataDir, clock } = await makeRuntime("stock-item", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 5 };

    assert.deepEqual(
      successResultOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)),
      { npcId: "pip", tradeId: "carrots-for-turnips", label: "Carrots for Turnips", at: clock.seconds() },
    );
    assert.deepEqual(plain(player.tradeCounts), { pip: { "carrots-for-turnips": 1 } }, "the first success counts one");
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)).ok, true);
    assert.deepEqual(plain(player.tradeCounts), { pip: { "carrots-for-turnips": 2 } }, "the second success counts two");
    assert.deepEqual(player.inventory, { turnip: 1, carrot: 4 });
    assert.equal(a.countEvents("trade"), 2);
    assert.equal(a.countEvents("player:action"), 2);

    const before = structuredClone(player);
    const eventCount = a.events().length;
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)),
      { code: "trade_out_of_stock", error: "That trade is sold out." },
    );
    assert.deepEqual(plain(player), before, "a sold-out refusal mutates nothing");
    assert.equal(a.events().length, eventCount, "a sold-out refusal emits no events");
    assert.equal(a.countEvents("trade"), 2);
    assert.equal(a.countEvents("player:action"), 2);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a stock=1 trade succeeds once and is refused when the stored count already equals the limit", async () => {
  const world = tradeWorld([tradeNpc("pip", [stockTrade(ITEM_TRADE, 1)])]);
  const { runtime, dataDir, clock } = await makeRuntime("stock-one", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 4 };

    // Exactly at the limit before any success in this session: refused.
    player.tradeCounts = { pip: { "carrots-for-turnips": 1 } };
    const atLimit = structuredClone(player);
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)),
      { code: "trade_out_of_stock", error: "That trade is sold out." },
    );
    assert.deepEqual(player, atLimit, "an at-limit refusal mutates nothing");
    assert.equal(a.countEvents("trade"), 0);
    assert.equal(a.countEvents("player:action"), 0);

    // Starting below the limit, exactly one completion works.
    player.tradeCounts = { pip: { "carrots-for-turnips": 0 } };
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)).ok, true);
    assert.deepEqual(plain(player.tradeCounts), { pip: { "carrots-for-turnips": 1 } });
    assert.deepEqual(player.inventory, { turnip: 2, carrot: 2 });
    const afterSuccess = structuredClone(player);
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)),
      { code: "trade_out_of_stock", error: "That trade is sold out." },
    );
    assert.deepEqual(player, afterSuccess, "the second completion mutates nothing");
    assert.equal(a.countEvents("trade"), 1);
    assert.equal(a.countEvents("player:action"), 1);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("stocked trade counts and interest remaining are per-player while unlimited trades stay {id,label}", async () => {
  const limited = stockTrade(
    { ...ITEM_TRADE, id: "limited-carrots-for-turnips", label: "Limited Carrots for Turnips" },
    2,
  );
  const unlimited = { ...ITEM_TRADE, id: "unlimited-carrots-for-turnips", label: "Unlimited Carrots for Turnips" };
  const world = tradeWorld([tradeNpc("pip", [limited, unlimited])]);
  const { runtime, dataDir, clock } = await makeRuntime("stock-per-player", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const ada = runtime.state.players[PLAYER_A]!;
    const bob = runtime.state.players[PLAYER_B]!;
    ada.inventory = { turnip: 10 };
    bob.inventory = { turnip: 6 };

    const pipTrades = (transport: MockTransport) =>
      transport.latestInterest().npcs.find((npc) => npc.id === "pip")!.trades!;
    runtime.tick(100);
    const initial = [
      { id: "limited-carrots-for-turnips", label: "Limited Carrots for Turnips", remaining: 2 },
      { id: "unlimited-carrots-for-turnips", label: "Unlimited Carrots for Turnips" },
    ];
    assert.deepEqual(pipTrades(a), initial);
    assert.deepEqual(pipTrades(b), initial);
    assert.deepEqual(Object.keys(pipTrades(a)[1]!), ["id", "label"], "an unlimited trade keeps exactly {id,label}");

    // A exhausts the limited trade (and uses the unlimited one twice, which must
    // neither write nor consume a stock count).
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "limited-carrots-for-turnips", clock)).ok, true);
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "unlimited-carrots-for-turnips", clock)).ok, true);
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "unlimited-carrots-for-turnips", clock)).ok, true);
    assert.deepEqual(plain(ada.tradeCounts), { pip: { "limited-carrots-for-turnips": 1 } });
    runtime.tick(100);
    assert.deepEqual(pipTrades(a), [
      { id: "limited-carrots-for-turnips", label: "Limited Carrots for Turnips", remaining: 1 },
      { id: "unlimited-carrots-for-turnips", label: "Unlimited Carrots for Turnips" },
    ]);
    assert.deepEqual(pipTrades(b), initial, "B still has the full stock");
    assert.deepEqual(Object.keys(pipTrades(a)[1]!), ["id", "label"]);

    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "limited-carrots-for-turnips", clock)).ok, true);
    assert.deepEqual(plain(ada.tradeCounts), { pip: { "limited-carrots-for-turnips": 2 } });
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "limited-carrots-for-turnips", clock)),
      { code: "trade_out_of_stock", error: "That trade is sold out." },
    );
    runtime.tick(100);
    assert.equal(pipTrades(a)[0]!.remaining, 0);
    assert.equal(pipTrades(b)[0]!.remaining, 2, "A's sold-out trade does not affect B");
    const beforeFresh = pipTrades(a);
    runtime.tick(100);
    assert.notStrictEqual(pipTrades(a)[0], beforeFresh[0], "each interest snapshot builds fresh trade views");

    // B can still complete the same trade up to the shared limit.
    assert.equal((await tradeAs(runtime, "sB", PLAYER_B, "pip", "limited-carrots-for-turnips", clock)).ok, true);
    assert.equal((await tradeAs(runtime, "sB", PLAYER_B, "pip", "limited-carrots-for-turnips", clock)).ok, true);
    assert.deepEqual(plain(bob.tradeCounts), { pip: { "limited-carrots-for-turnips": 2 } });
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sB", PLAYER_B, "pip", "limited-carrots-for-turnips", clock)),
      { code: "trade_out_of_stock", error: "That trade is sold out." },
    );
    runtime.tick(100);
    assert.equal(pipTrades(b)[0]!.remaining, 0);
    assert.equal(Object.hasOwn(pipTrades(b)[1]!, "remaining"), false);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("lowered stock sells out from the stored count, raised stock reveals more, and removed stock is unlimited again", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-trades-stock-change-"));
  const clock = makeClock();
  const stockWorld = (stock: number | undefined): WorldDefinition =>
    tradeWorld([
      tradeNpc("pip", [{ ...ITEM_TRADE, ...(stock === undefined ? {} : { stock }) }]),
    ]);
  const remainingFor = (transport: MockTransport) =>
    transport.latestInterest().npcs.find((npc) => npc.id === "pip")!.trades![0]!;
  try {
    let runtime = await openRuntime(dataDir, stockWorld(3), clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      const ada = runtime.state.players[PLAYER_A]!;
      ada.inventory = { turnip: 40 };
      assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)).ok, true);
      assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)).ok, true);
      assert.deepEqual(plain(ada.tradeCounts), { pip: { "carrots-for-turnips": 2 } });
      runtime.tick(100);
      assert.equal(remainingFor(a).remaining, 1);
      await runtime.flush();
    } finally {
      await runtime.dispose();
    }

    // Lowered to 1: the stored count of 2 is already at/over the limit, so the
    // trade is sold out for A, while a fresh player still gets one completion.
    runtime = await openRuntime(dataDir, stockWorld(1), clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      const ada = runtime.state.players[PLAYER_A]!;
      assert.deepEqual(plain(ada.tradeCounts), { pip: { "carrots-for-turnips": 2 } });
      runtime.tick(100);
      assert.equal(remainingFor(a).remaining, 0);
      const before = structuredClone(ada);
      assert.deepEqual(
        failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)),
        { code: "trade_out_of_stock", error: "That trade is sold out." },
      );
      assert.deepEqual(ada, before, "a lowered-stock refusal mutates nothing");

      const b = new MockTransport();
      await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
      const bob = runtime.state.players[PLAYER_B]!;
      bob.inventory = { turnip: 4 };
      runtime.tick(100);
      assert.equal(remainingFor(b).remaining, 1, "B gets the full lowered stock");
      assert.equal((await tradeAs(runtime, "sB", PLAYER_B, "pip", "carrots-for-turnips", clock)).ok, true);
      assert.deepEqual(plain(bob.tradeCounts), { pip: { "carrots-for-turnips": 1 } });
      runtime.tick(100);
      assert.equal(remainingFor(b).remaining, 0);
      await runtime.flush();
    } finally {
      await runtime.dispose();
    }

    // Raised to 4: A's two completions leave two remaining and another works.
    runtime = await openRuntime(dataDir, stockWorld(4), clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      const ada = runtime.state.players[PLAYER_A]!;
      ada.inventory = { turnip: 4 };
      runtime.tick(100);
      assert.equal(remainingFor(a).remaining, 2);
      assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)).ok, true);
      assert.deepEqual(plain(ada.tradeCounts), { pip: { "carrots-for-turnips": 3 } });
      runtime.tick(100);
      assert.equal(remainingFor(a).remaining, 1);

      const b = new MockTransport();
      await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
      runtime.tick(100);
      assert.equal(remainingFor(b).remaining, 3, "B's raised stock reflects its one stored completion");
      await runtime.flush();
    } finally {
      await runtime.dispose();
    }

    // Stock removed: the old count is ignored and the trade is unlimited.
    runtime = await openRuntime(dataDir, stockWorld(undefined), clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      const ada = runtime.state.players[PLAYER_A]!;
      const savedCounts = plain(ada.tradeCounts);
      runtime.tick(100);
      assert.deepEqual(remainingFor(a), { id: "carrots-for-turnips", label: "Carrots for Turnips" });
      assert.equal(Object.hasOwn(remainingFor(a), "remaining"), false);
      ada.inventory = { turnip: 8 };
      assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)).ok, true);
      assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)).ok, true);
      assert.deepEqual(plain(ada.tradeCounts), savedCounts, "unlimited trades leave historical counts untouched");
      runtime.tick(100);
      assert.deepEqual(remainingFor(a), { id: "carrots-for-turnips", label: "Carrots for Turnips" });
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("stocked trade counts persist across flush and restart, and old saves without tradeCounts reopen at zero", async () => {
  const world = tradeWorld([tradeNpc("pip", [stockTrade(ITEM_TRADE, 2)])]);
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-trades-stock-persist-"));
  const clock = makeClock();
  try {
    let runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.state.players[PLAYER_A]!.inventory = { turnip: 6 };
      assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)).ok, true);
      await runtime.flush();
      const saved = JSON.parse(await readFile(runtime.storePath, "utf8")) as WorldSave;
      assert.deepEqual(saved.players[PLAYER_A]!.tradeCounts, { pip: { "carrots-for-turnips": 1 } });
      assert.equal(validateWorldSave(saved), true);
      assert.equal(Object.hasOwn(saved, "tradeCounts"), false, "counts are player-local, never save-top-level");
    } finally {
      await runtime.dispose();
    }

    runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      const ada = runtime.state.players[PLAYER_A]!;
      assert.deepEqual(ada.tradeCounts, { pip: { "carrots-for-turnips": 1 } }, "counts survive the restart");
      runtime.tick(100);
      assert.equal(a.latestInterest().npcs.find((npc) => npc.id === "pip")!.trades![0]!.remaining, 1);
      assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)).ok, true);
      assert.deepEqual(ada.tradeCounts, { pip: { "carrots-for-turnips": 2 } });
      runtime.tick(100);
      assert.equal(a.latestInterest().npcs.find((npc) => npc.id === "pip")!.trades![0]!.remaining, 0);
      assert.deepEqual(
        failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)),
        { code: "trade_out_of_stock", error: "That trade is sold out." },
      );
      await runtime.flush();
    } finally {
      await runtime.dispose();
    }

    // Simulate a save written before trade counts existed, then reopen it.
    const savedPath = path.join(dataDir, "worlds", "plaza.json");
    const oldSave = JSON.parse(await readFile(savedPath, "utf8")) as any;
    delete oldSave.players[PLAYER_A].tradeCounts;
    assert.equal(validateWorldSave(oldSave), true, "a save without tradeCounts still validates");
    await writeFile(savedPath, JSON.stringify(oldSave));

    runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      const ada = runtime.state.players[PLAYER_A]!;
      assert.equal(Object.hasOwn(ada, "tradeCounts"), false, "old saves reopen with no counts map");
      runtime.tick(100);
      assert.equal(a.latestInterest().npcs.find((npc) => npc.id === "pip")!.trades![0]!.remaining, 2);
      ada.inventory = { turnip: 2 };
      assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)).ok, true);
      assert.deepEqual(plain(ada.tradeCounts), { pip: { "carrots-for-turnips": 1 } }, "a reopened old save starts counting from zero");
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("trade checks stock after target/range/ownership and before affordability", async () => {
  const item = stockTrade(ITEM_TRADE, 1);
  const can = stockTrade(CAN_TRADE, 1);
  const world = tradeWorld([tradeNpc("pip", [item, can])]);
  const { runtime, dataDir, clock } = await makeRuntime("stock-order", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const ada = runtime.state.players[PLAYER_A]!;
    runtime.tick(100);
    ada.inventory = {};
    ada.tools = ["watering-can"];
    ada.tradeCounts = {
      pip: { "carrots-for-turnips": 1, "watering-can-for-carrots": 1 },
    };
    const before = structuredClone(ada);

    // ids, target and range checks still win over the stock gate.
    assert.deepEqual(
      failureOf(await tradePayloadAs(runtime, "sA", PLAYER_A, {}, clock)),
      { code: "invalid_trade", error: "Choose a trade." },
    );
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "ghost", "carrots-for-turnips", clock)),
      { code: "unknown_npc", error: "That NPC is not here." },
    );
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "not-a-trade", clock)),
      { code: "unknown_trade", error: "That trade is not available." },
    );
    ada.x = 100;
    ada.z = 100;
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)),
      { code: "too_far", error: "Pip is too far away to trade with." },
    );
    ada.x = SPAWN.x;
    ada.z = SPAWN.z;

    // Already-owned precedes stock even when the stock is exhausted and the
    // player cannot afford the cost.
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "watering-can-for-carrots", clock)),
      { code: "trade_already_owned", error: "You already own that tool." },
    );
    // Sold out plus unaffordable reports the sold-out trade, not affordability.
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)),
      { code: "trade_out_of_stock", error: "That trade is sold out." },
    );
    assert.deepEqual(ada, before, "all ordering refusals mutate nothing");
    assert.equal(a.countEvents("trade"), 0);
    assert.equal(a.countEvents("player:action"), 0);

    // With stock available, affordability still runs before any mutation.
    ada.tradeCounts = { pip: { "carrots-for-turnips": 0, "watering-can-for-carrots": 1 } };
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)),
      { code: "trade_cannot_afford", error: "You don't have what that trade needs." },
    );
    assert.deepEqual(ada.inventory, {});
    assert.deepEqual(ada.tradeCounts, { pip: { "carrots-for-turnips": 0, "watering-can-for-carrots": 1 } });

    ada.inventory = { turnip: 2 };
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)).ok, true);
    assert.deepEqual(ada.tradeCounts, { pip: { "carrots-for-turnips": 1, "watering-can-for-carrots": 1 } });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a sold-out trade leaves dialogue, cooldown, inventory, tools and quests untouched", async () => {
  const pip = tradeNpc("pip", [stockTrade(ITEM_TRADE, 1)], { dialogue: ["First line.", "Second line."] });
  const world = tradeWorld([pip]);
  const { runtime, dataDir, clock } = await makeRuntime("stock-dialogue-state", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 10 };
    player.tools = ["hoe"];
    player.quests = { bram: { "turnip-errand": "active" } };
    player.tradeCounts = { pip: { "carrots-for-turnips": 1 } };
    const before = structuredClone(player);

    // The first talk advances the cursor and starts the 250ms cooldown.
    const firstTalk = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "pip", clock)) as any;
    assert.equal(firstTalk.line, "First line.");
    assert.equal(firstTalk.lineIndex, 0);
    const tradeEventsBefore = a.countEvents("trade");
    const actionEventsBefore = a.countEvents("player:action");

    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", clock)),
      { code: "trade_out_of_stock", error: "That trade is sold out." },
    );
    assert.deepEqual(player, before, "inventory, tools, quests and counts are untouched by the refusal");
    assert.equal(a.countEvents("trade"), tradeEventsBefore);
    assert.equal(a.countEvents("player:action"), actionEventsBefore, "the refusal emits no action event");

    // The cooldown still applies immediately after the refusal, and the
    // dialogue cursor still points at the second line once it elapses.
    assert.deepEqual(
      failureOf(await talkAs(runtime, "sA", PLAYER_A, "pip", clock)),
      { code: "talk_rate_limited", error: "Slow down a little before talking again." },
    );
    clock.advance(250);
    const secondTalk = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "pip", clock)) as any;
    assert.equal(secondTalk.line, "Second line.", "the refused trade neither consumed nor advanced a dialogue line");
    assert.equal(secondTalk.lineIndex, 1);
    assert.deepEqual(player, before, "the talks leave trade-related player state untouched");
    assert.equal(a.countEvents("trade"), 0);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("equip-mode stocked tool trades auto-equip and consume stock normally", async () => {
  const world = tradeWorld([tradeNpc("pip", [stockTrade(CAN_TRADE, 1)])], { toolMode: "equip" });
  const { runtime, dataDir, clock } = await makeRuntime("stock-equip", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const ada = runtime.state.players[PLAYER_A]!;
    ada.inventory = { carrot: 2 };
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "pip", "watering-can-for-carrots", clock)).ok, true);
    assert.deepEqual(ada.tools, ["watering-can"]);
    assert.equal(ada.equippedTool, "watering-can", "the stocked tool trade still auto-equips the first tool");
    assert.deepEqual(plain(ada.tradeCounts), { pip: { "watering-can-for-carrots": 1 } });
    runtime.tick(100);
    const interest = a.latestInterest();
    assert.deepEqual(interest.self.tools, [
      { id: "watering-can", name: "Watering Can", effect: "waterEnergyDiscount", value: 1 },
    ]);
    assert.equal(interest.self.equippedTool, "watering-can");
    assert.deepEqual(interest.npcs.find((npc) => npc.id === "pip")!.trades, [
      { id: "watering-can-for-carrots", label: "Watering Can (2 carrots)", remaining: 0 },
    ]);
    // Ownership still precedes stock for a repeat purchase.
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sA", PLAYER_A, "pip", "watering-can-for-carrots", clock)),
      { code: "trade_already_owned", error: "You already own that tool." },
    );

    // A player whose stock is already used but who owns no tool is sold out and
    // never receives or equips the tool.
    const b = new MockTransport();
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const bob = runtime.state.players[PLAYER_B]!;
    bob.inventory = { carrot: 2 };
    bob.tradeCounts = { pip: { "watering-can-for-carrots": 1 } };
    runtime.tick(100);
    assert.equal(b.latestInterest().npcs.find((npc) => npc.id === "pip")!.trades![0]!.remaining, 0);
    assert.deepEqual(
      failureOf(await tradeAs(runtime, "sB", PLAYER_B, "pip", "watering-can-for-carrots", clock)),
      { code: "trade_out_of_stock", error: "That trade is sold out." },
    );
    assert.equal(Object.hasOwn(bob, "tools"), false, "a sold-out tool trade grants nothing");
    assert.equal(Object.hasOwn(bob, "equippedTool"), false, "a sold-out tool trade equips nothing");
    runtime.tick(100);
    assert.equal(b.latestInterest().self.equippedTool, null);
    assert.equal(b.latestInterest().npcs.find((npc) => npc.id === "pip")!.trades![0]!.remaining, 0);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("validateWorldSave accepts optional per-player trade counts and rejects malformed maps and out-of-range counts", () => {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  const player = ensureStoredPlayer(state, PLAYER_A, "Ada", 100);
  assert.equal(Object.hasOwn(emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10), "tradeCounts"), false);
  assert.equal(Object.hasOwn(player, "tradeCounts"), false);
  assert.equal(validateWorldSave(state), true, "old saves without tradeCounts");

  for (const [label, tradeCounts] of [
    ["empty map", {}],
    ["empty npc map", { pip: {} }],
    ["zero", { pip: { "carrots-for-turnips": 0 } }],
    ["one", { pip: { "carrots-for-turnips": 1 } }],
    ["historical max", { pip: { "carrots-for-turnips": MAX_TRADE_STOCK } }],
    ["several npcs", { pip: { a: 0, b: 1000 }, bram: { c: 2 } }],
  ] as const) {
    player.tradeCounts = tradeCounts as typeof player.tradeCounts;
    assert.equal(validateWorldSave(state), true, label);
  }

  const invalid: Array<[string, unknown]> = [
    ["string", "counts"],
    ["array", []],
    ["null", null],
    ["number", 3],
    ["nested string", { pip: "1" }],
    ["nested array", { pip: [1] }],
    ["nested null", { pip: null }],
    ["nested number", { pip: 4 }],
    ["empty npc id", { "": { trade: 1 } }],
    ["empty trade id", { pip: { "": 1 } }],
    ["negative", { pip: { trade: -1 } }],
    ["fraction", { pip: { trade: 1.5 } }],
    ["over historical max", { pip: { trade: MAX_TRADE_STOCK + 1 } }],
    ["NaN", { pip: { trade: Number.NaN } }],
    ["Infinity", { pip: { trade: Number.POSITIVE_INFINITY } }],
    ["string count", { pip: { trade: "1" } }],
    ["null count", { pip: { trade: null } }],
    ["boolean count", { pip: { trade: true } }],
    ["missing count", { pip: { trade: undefined } }],
  ];
  for (const [label, tradeCounts] of invalid) {
    const candidate = structuredClone(state);
    (candidate.players[PLAYER_A] as { tradeCounts?: unknown }).tradeCounts = tradeCounts;
    assert.equal(validateWorldSave(candidate), false, label);
  }

  // A non-plain outer object is rejected even when its entries look valid.
  const custom = Object.create({ inherited: true }) as Record<string, unknown>;
  custom.pip = { trade: 1 };
  const nonPlain = structuredClone(state);
  (nonPlain.players[PLAYER_A] as { tradeCounts?: unknown }).tradeCounts = custom;
  assert.equal(validateWorldSave(nonPlain), false, "custom-prototype outer map");
});

test("trade count helpers start at zero, clamp at stock, use null prototypes and stay out of soft state", () => {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  const player = ensureStoredPlayer(state, PLAYER_A, "Ada", 100);
  assert.equal(getStoredTradeCount(player, "pip", "carrots-for-turnips"), 0);
  assert.deepEqual(softStateOf(player), { displayName: "Ada" });

  incrementStoredTradeCount(player, "pip", "carrots-for-turnips", 2);
  assert.equal(getStoredTradeCount(player, "pip", "carrots-for-turnips"), 1);
  assert.equal(getStoredTradeCount(player, "bram", "missing"), 0, "a missing trade reads as zero");
  assert.equal(Object.getPrototypeOf(player.tradeCounts), null, "outer count map is null-prototype");
  assert.equal(Object.getPrototypeOf(player.tradeCounts!.pip), null, "inner count map is null-prototype");
  incrementStoredTradeCount(player, "pip", "carrots-for-turnips", 2);
  incrementStoredTradeCount(player, "pip", "carrots-for-turnips", 2);
  assert.equal(getStoredTradeCount(player, "pip", "carrots-for-turnips"), 2, "increments never exceed stock");
  // Arbitrary configured ids such as "__proto__" are stored as data, never as a
  // prototype mutation, and still validate.
  incrementStoredTradeCount(player, "__proto__", "__proto__", 1);
  assert.equal(getStoredTradeCount(player, "__proto__", "__proto__"), 1);
  assert.equal(Object.hasOwn(player.tradeCounts!, "__proto__"), true);
  assert.equal(Object.hasOwn(player.tradeCounts!["__proto__"]!, "__proto__"), true);
  assert.equal(({} as { polluted?: unknown }).polluted, undefined);
  assert.equal(validateWorldSave(state), true);
  assert.equal(validateWorldSave(JSON.parse(JSON.stringify(state))), true);
  // Counts are host-local and never leak into the portable soft view.
  assert.deepEqual(softStateOf(player), { displayName: "Ada" });
});

test("stock counts stay host-local: exports/imports neither carry nor clear them, and manifests and saves gain nothing", async () => {
  const world = tradeWorld([tradeNpc("pip", [stockTrade(ITEM_TRADE, 2)])]);
  const source = await makeRuntime("stock-export-source", world);
  const target = await makeRuntime("stock-export-target", world);
  const fresh = await makeRuntime("stock-export-fresh", world);
  try {
    const a = new MockTransport();
    await join(source.runtime, "sA", a, PLAYER_A_KEYS, source.clock, "Ada");
    const sourcePlayer = source.runtime.state.players[PLAYER_A]!;
    sourcePlayer.inventory = { turnip: 6 };
    assert.equal((await tradeAs(source.runtime, "sA", PLAYER_A, "pip", "carrots-for-turnips", source.clock)).ok, true);
    assert.deepEqual(plain(sourcePlayer.tradeCounts), { pip: { "carrots-for-turnips": 1 } });

    const envelope = source.runtime.createPlayerExport(PLAYER_A);
    const keys = envelope.payload.entries.map((entry) => entry.key);
    assert.equal(keys.some((key) => /trade|count/i.test(key)), false, "exports never include trade counts");
    assert.equal(JSON.stringify(envelope).includes("carrots-for-turnips"), false, "export payload never names a trade id");
    assert.equal(JSON.stringify(envelope).includes("tradeCounts"), false);

    // A merge import into a player who already has a sold-out count keeps it.
    const targetA = new MockTransport();
    await join(target.runtime, "sA-target", targetA, PLAYER_A_KEYS, target.clock, "Ada");
    const targetPlayer = target.runtime.state.players[PLAYER_A]!;
    targetPlayer.inventory = {};
    targetPlayer.tradeCounts = { pip: { "carrots-for-turnips": 2 } };
    target.clock.advance(1000);
    fresh.clock.advance(1000);
    const merged = target.runtime.importSoft({
      envelope,
      mode: "merge",
      sourceManifest: source.runtime.manifest,
      now: target.clock.seconds(),
    });
    assert.equal(merged.ok, true, JSON.stringify(merged));
    assert.deepEqual(targetPlayer.tradeCounts, { pip: { "carrots-for-turnips": 2 } }, "imports never clear trade counts");
    assert.equal(targetPlayer.inventory.carrot, 2, "portable inventory still imports");
    target.runtime.tick(100);
    assert.equal(
      targetA.latestInterest().npcs.find((npc) => npc.id === "pip")!.trades![0]!.remaining,
      0,
      "the sold-out target stays sold out after the import",
    );

    // A new-character import creates no trade counts and starts with full stock.
    const created = fresh.runtime.importSoft({
      envelope: source.runtime.createPlayerExport(PLAYER_A),
      mode: "new-character",
      sourceManifest: source.runtime.manifest,
      now: fresh.clock.seconds(),
    });
    assert.equal(created.ok, true, JSON.stringify(created));
    assert.equal(Object.hasOwn(fresh.runtime.state.players[PLAYER_A]!, "tradeCounts"), false);
    const freshTransport = new MockTransport();
    await join(fresh.runtime, "sA-fresh", freshTransport, PLAYER_A_KEYS, fresh.clock, "Ada");
    fresh.runtime.tick(100);
    assert.equal(freshTransport.latestInterest().npcs.find((npc) => npc.id === "pip")!.trades![0]!.remaining, 2);

    // Trades and stock are host config: neither the signed manifest nor save
    // state gains them, while the per-player counts persist inside the save.
    const manifestRaw = JSON.stringify(source.runtime.manifest);
    for (const needle of ['"trades"', '"tradeCounts"', '"stock"', '"remaining"', "carrots-for-turnips"]) {
      assert.equal(manifestRaw.includes(needle), false, `manifest must not include ${needle}`);
    }
    await source.runtime.flush();
    const savedRaw = await readFile(source.runtime.storePath, "utf8");
    const saved = JSON.parse(savedRaw) as any;
    assert.equal(Object.hasOwn(saved, "trades"), false, "the world save has no trades config");
    assert.equal(Object.hasOwn(saved, "stock"), false);
    assert.equal(Object.hasOwn(saved, "tradeCounts"), false, "trade counts are player-local, never top-level");
    assert.equal(savedRaw.includes('"trades"'), false);
    assert.equal(savedRaw.includes('"stock"'), false);
    assert.deepEqual(saved.players[PLAYER_A].tradeCounts, { pip: { "carrots-for-turnips": 1 } });
    assert.equal(validateWorldSave(saved), true);
  } finally {
    await source.runtime.dispose();
    await target.runtime.dispose();
    await fresh.runtime.dispose();
    await rm(source.dataDir, { recursive: true, force: true });
    await rm(target.dataDir, { recursive: true, force: true });
    await rm(fresh.dataDir, { recursive: true, force: true });
  }
});

test("GET /worlds and the signed manifest gain no trade, stock or count fields", async () => {
  const port = await freePort();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-trades-stock-worlds-"));
  const host = await createWorldHost({
    serverId: "trades-stock-worlds",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair: generateServerKeypair(),
    ruleset: { gameId: "trades-stock-worlds", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [tradeWorld([tradeNpc("pip", [stockTrade(ITEM_TRADE, 2), CAN_TRADE])])],
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { worlds: any[] };
    const world = body.worlds[0]!;
    for (const key of ["trades", "stock", "tradeCounts", "remaining"]) {
      assert.equal(Object.hasOwn(world, key), false, `/worlds must not expose ${key}`);
    }
    const worldsRaw = JSON.stringify(body);
    for (const needle of ['"trades"', '"tradeCounts"', '"stock"', '"remaining"', "carrots-for-turnips"]) {
      assert.equal(worldsRaw.includes(needle), false, `/worlds must not include ${needle}`);
    }
    for (const runtime of host.runtimes.values()) {
      const manifestRaw = JSON.stringify(runtime.manifest);
      for (const needle of ['"trades"', '"tradeCounts"', '"stock"', '"remaining"', "carrots-for-turnips", "watering-can-for-carrots"]) {
        assert.equal(manifestRaw.includes(needle), false, `${runtime.world.worldId}: manifest must not include ${needle}`);
      }
      assert.equal(Object.hasOwn(runtime.state, "trades"), false, `${runtime.world.worldId}: save has no trades config`);
      assert.equal(Object.hasOwn(runtime.state, "stock"), false);
      assert.equal(Object.hasOwn(runtime.state, "tradeCounts"), false);
    }
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});
