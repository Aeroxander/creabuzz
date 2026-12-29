import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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
import type { CommandResult } from "@creaton/game-world-sdk";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  MAX_COINS,
  MAX_NPC_DIALOGUE_LINE_LENGTH,
  MAX_QUEST_COUNT,
  MAX_QUEST_ITEM_LENGTH,
  MAX_QUEST_REWARD_ITEMS,
  MAX_QUEST_REWARD_TOOLS,
  MAX_TOOL_ID_LENGTH,
  resolveHostConfig,
  type NpcDefinition,
  type NpcDialogueTreeDefinition,
  type NpcQuestDefinition,
  type ToolDefinition,
  type WorldDefinition,
} from "@creaton/game-mmorpg";
import {
  manifestForWorld,
  WorldRuntime,
  type InterestPayload,
  type QuestView,
  type SessionTransport,
} from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";
import {
  getStoredQuestAcceptedAt,
  getStoredQuestStep,
  getStoredQuestStatus,
  setStoredQuestStep,
  softStateOf,
  validateWorldSave,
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
const GUIDE_POSE = { x: 0.5, z: 0.5 };
const GUIDE_SPAWN = { x: 1, z: 0.5 };
const ENERGY = { max: 10, starting: 4, plantCost: 1, waterCost: 1, harvestCost: 1, regenPerSecond: 0 };
const TOOLS: ToolDefinition[] = [
  { id: "hoe", name: "Hoe", effect: "harvestBonus", value: 2, uses: 3 },
  { id: "sickle", name: "Sickle", effect: "plantEnergyDiscount", value: 1, uses: 2 },
  { id: "watering-can", name: "Watering Can", effect: "waterEnergyDiscount", value: 1 },
];
const UNKNOWN_CHOICE = { code: "unknown_dialogue_choice", error: "That reply is not available." };
const QUEST_NOT_READY = { code: "quest_not_ready", error: "You don't have everything for that errand yet." };
const TALK_RATE_LIMITED = { code: "talk_rate_limited", error: "Slow down a little before talking again." };
const QUEST_EXPIRED = { code: "quest_expired", error: "That errand has expired." };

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
}

// ---------------------------------------------------------------------------
// Config fixtures and helpers
// ---------------------------------------------------------------------------

function questWorld(
  npcs: NpcDefinition[] = [],
  overrides: Partial<WorldDefinition> = {},
): WorldDefinition {
  return {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    spawn: { ...GUIDE_SPAWN },
    garden: { growSeconds: 0, energy: { ...ENERGY } },
    tools: TOOLS.map((tool) => ({ ...tool })),
    toolMode: "equip",
    coins: { starting: 3 },
    ...overrides,
    npcs,
  };
}

function resolveHost(worlds: WorldDefinition[], dataDir = "/tmp/creaton-npc-step-rewards-config-unused") {
  return resolveHostConfig({
    serverId: "npc-step-rewards-test",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-step-rewards-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds,
  });
}

function resolveQuestConfig(npcs: unknown[], overrides: Partial<WorldDefinition> = {}) {
  return resolveHost([questWorld(npcs as NpcDefinition[], overrides)]);
}

function rawQuest(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    title: "Stepped Errand",
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 1 } },
    ...overrides,
  };
}

function rawTree(accept: string[], complete: string[]): unknown {
  return {
    start: "hub",
    nodes: [
      {
        id: "hub",
        text: "Work?",
        choices: [
          ...accept.map((id, index) => ({ id: `a${index}`, label: `Accept ${id}.`, next: "hub", acceptQuest: id })),
          ...complete.map((id, index) => ({ id: `c${index}`, label: `Complete ${id}.`, next: "hub", completeQuest: id })),
        ],
      },
    ],
  };
}

function rawNpc(quests: unknown, tree: unknown = rawTree(["q1"], ["q1"])): Record<string, unknown> {
  return { id: "guide", name: "Guide", route: [{ x: 0, z: 0 }], dialogueTree: tree, quests };
}

function assertQuestRejected(
  overrides: Record<string, unknown>,
  pattern: RegExp,
  message: string,
  worldOverrides: Partial<WorldDefinition> = {},
): void {
  const npc = rawNpc([rawQuest("q1", overrides)]);
  assert.throws(() => resolveQuestConfig([npc], worldOverrides), pattern, message);
}

function assertStepRejected(
  step: Record<string, unknown>,
  pattern: RegExp,
  message: string,
  options: { stepIndex?: number; world?: Partial<WorldDefinition> } = {},
): void {
  const stepIndex = options.stepIndex ?? 0;
  const steps = Array.from({ length: stepIndex + 1 }, (_, index) =>
    index === stepIndex ? step : { need: { item: "turnip", count: 1 } },
  );
  const npc = rawNpc([rawQuest("q1", { steps })], rawTree(["q1"], ["q1"]));
  assert.throws(() => resolveQuestConfig([npc], options.world ?? {}), pattern, message);
}

function assertStepRewardRejected(
  reward: unknown,
  pattern: RegExp,
  message: string,
  worldOverrides: Partial<WorldDefinition> = {},
): void {
  assertStepRejected(
    { need: { item: "turnip", count: 1 }, reward },
    pattern,
    message,
    { stepIndex: 2, world: worldOverrides },
  );
}

// ---------------------------------------------------------------------------
// Runtime fixtures and helpers
// ---------------------------------------------------------------------------

function questTree(questId = "errand"): NpcDialogueTreeDefinition {
  return {
    start: "hub",
    nodes: [
      {
        id: "hub",
        text: "Need a hand?",
        choices: [
          { id: "accept", label: "Accept errand.", next: "hub", acceptQuest: questId },
          { id: "complete", label: "Complete errand.", next: "hub", completeQuest: questId },
        ],
      },
    ],
  };
}

/**
 * Dialogue tree whose hand-in destination is the separate `after` node. The
 * node is either terminal or offers its own hand-in and a cycle back to `hub`.
 */
function destinationTree(terminal: boolean): NpcDialogueTreeDefinition {
  return {
    start: "hub",
    nodes: [
      {
        id: "hub",
        text: "Need a hand?",
        choices: [
          { id: "accept", label: "Accept errand.", next: "hub", acceptQuest: "errand" },
          { id: "complete", label: "Complete errand.", next: "after", completeQuest: "errand" },
        ],
      },
      {
        id: "after",
        text: "Node text.",
        choices: terminal
          ? []
          : [
              { id: "after-complete", label: "Hand in more.", next: "after", completeQuest: "errand" },
              { id: "back", label: "Back.", next: "hub" },
            ],
      },
    ],
  };
}

function guideNpc(
  quests: NpcQuestDefinition[],
  tree?: NpcDialogueTreeDefinition,
  overrides: Partial<NpcDefinition> = {},
): NpcDefinition {
  return {
    id: "guide",
    name: "Guide",
    kind: "guide",
    route: [{ ...GUIDE_POSE }],
    speed: 1.5,
    loop: true,
    dialogueTree: tree ?? questTree(quests[0]!.id),
    quests,
    ...overrides,
  };
}

async function openRuntime(dataDir: string, world: WorldDefinition, clock: Clock): Promise<WorldRuntime> {
  const config = resolveHost([world], dataDir);
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld, clock.seconds());
  return WorldRuntime.create({ world: resolvedWorld, config, manifest, now: () => clock.nowMs });
}

async function makeRuntime(label: string, world: WorldDefinition, options: { clock?: Clock } = {}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-step-rewards-${label}-`));
  const clock = options.clock ?? makeClock();
  const runtime = await openRuntime(dataDir, world, clock);
  return { runtime, dataDir, clock };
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
      nonce: `npc-step-rewards-auth-${authCounter}`,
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
    commandId: `npc-step-rewards-cmd-${commandCounter}`,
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
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  return runtime.handleCommand(sessionId, commandFor(runtime, playerPubkey, "talk", { npcId: "guide" }, clock));
}

async function talkChoiceAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  choiceId: unknown,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  return runtime.handleCommand(
    sessionId,
    commandFor(runtime, playerPubkey, "talk", { npcId: "guide", choiceId } as unknown as JsonValue, clock),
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

/** JSON round-trip so null-prototype maps can be compared with plain object literals. */
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function sessionOf(runtime: WorldRuntime, sessionId: string) {
  return (
    runtime as unknown as {
      sessions: Map<string, { lastTalkAt?: number; npcDialogueNodes?: Record<string, string> }>;
    }
  ).sessions.get(sessionId)!;
}

function rowOf(interest: InterestPayload, questId: string): QuestView {
  const row = interest.self.quests?.find((quest) => quest.questId === questId);
  assert.ok(row, `expected an interest row for ${questId}`);
  return row;
}

// ---------------------------------------------------------------------------
// Config: step lines
// ---------------------------------------------------------------------------

test("step lines resolve trimmed and stay absent when unconfigured while steps without reward or line keep their exact shape", () => {
  const npc = rawNpc(
    [
      rawQuest("q1", {
        steps: [
          {
            need: { item: " turnip ", count: 2 },
            line: "  Say this.  ",
            reward: { items: { " plum ": 2 } },
            label: "ignored",
          },
          { need: { items: { carrot: 1 } }, extra: true },
          { need: { item: "tomato", count: 1 }, line: "Only a line." },
          { need: { item: "radish", count: 1 }, reward: { energy: 2 } },
        ],
      }),
    ],
    rawTree(["q1"], ["q1"]),
  );
  const quest = resolveQuestConfig([npc]).worlds[0]!.npcs[0]!.quests![0]!;
  assert.equal(quest.steps!.length, 4);
  assert.deepEqual(quest.steps![0], {
    need: { items: [{ item: "turnip", count: 2 }] },
    reward: { items: { plum: 2 }, energy: null },
    line: "Say this.",
  });
  assert.deepEqual(Object.keys(quest.steps![0]!), ["need", "reward", "line"], "unknown step fields are dropped");
  assert.deepEqual(quest.steps![1], { need: { items: [{ item: "carrot", count: 1 }] } });
  assert.deepEqual(Object.keys(quest.steps![1]!), ["need"], "unconfigured reward/line stay absent");
  assert.deepEqual(quest.steps![2], { need: { items: [{ item: "tomato", count: 1 }] }, line: "Only a line." });
  assert.deepEqual(Object.keys(quest.steps![2]!), ["need", "line"]);
  assert.deepEqual(quest.steps![3], {
    need: { items: [{ item: "radish", count: 1 }] },
    reward: { items: {}, energy: 2 },
  });
  assert.deepEqual(Object.keys(quest.steps![3]!), ["need", "reward"]);
});

test("step lines reject non-strings, empty or whitespace text and over-length lines under the step path", () => {
  const stepWith = (line: unknown): Record<string, unknown> => ({ need: { item: "turnip", count: 1 }, line });
  for (const [label, line] of [
    ["number", 7],
    ["null", null],
    ["boolean", true],
    ["array", ["x"]],
    ["object", { text: "x" }],
  ] as const) {
    assertStepRejected(
      stepWith(line),
      /world-host: npc "guide" quests\[0\]\.steps\[1\]\.line must be a string$/,
      `${label} line`,
      { stepIndex: 1 },
    );
  }
  for (const [label, line] of [
    ["empty", ""],
    ["whitespace", "   "],
  ] as const) {
    assertStepRejected(
      stepWith(line),
      /world-host: npc "guide" quests\[0\]\.steps\[1\]\.line must be a non-empty string$/,
      `${label} line`,
      { stepIndex: 1 },
    );
  }
  assertStepRejected(
    stepWith("x".repeat(MAX_NPC_DIALOGUE_LINE_LENGTH + 1)),
    new RegExp(
      `world-host: npc "guide" quests\\[0\\]\\.steps\\[1\\]\\.line must be at most ${MAX_NPC_DIALOGUE_LINE_LENGTH} characters$`,
    ),
    "over-length line",
    { stepIndex: 1 },
  );

  // The trimmed limit is accepted, so surrounding whitespace does not count.
  const atLimit = resolveQuestConfig([
    rawNpc([
      rawQuest("q1", {
        steps: [{ need: { item: "turnip", count: 1 }, line: `  ${"x".repeat(MAX_NPC_DIALOGUE_LINE_LENGTH)}  ` }],
      }),
    ]),
  ]).worlds[0]!.npcs[0]!.quests![0]!.steps![0]!;
  assert.equal(atLimit.line, "x".repeat(MAX_NPC_DIALOGUE_LINE_LENGTH));
});

// ---------------------------------------------------------------------------
// Config: step rewards
// ---------------------------------------------------------------------------

test("step rewards resolve all four reward kinds, trim fields, drop unknown fields and stay absent when unconfigured", () => {
  const npc = rawNpc([
    rawQuest("q1", {
      steps: [
        {
          need: { item: "turnip", count: 1 },
          reward: { items: { " plum ": 2, carrot: 1 }, energy: 3, tools: [" hoe ", "sickle"], coins: 5, ignored: true },
        },
        { need: { item: "carrot", count: 1 }, reward: { tools: ["hoe"] } },
        { need: { item: "tomato", count: 1 }, reward: { coins: 2 } },
        { need: { item: "radish", count: 1 }, reward: { energy: 1 } },
        { need: { item: "pumpkin", count: 1 } },
      ],
    }),
  ]);
  const steps = resolveQuestConfig([npc]).worlds[0]!.npcs[0]!.quests![0]!.steps!;
  assert.deepEqual(steps[0]!.reward, {
    items: { plum: 2, carrot: 1 },
    energy: 3,
    tools: ["hoe", "sickle"],
    coins: 5,
  });
  assert.deepEqual(Object.keys(steps[0]!.reward!), ["items", "energy", "tools", "coins"]);
  assert.deepEqual(steps[1]!.reward, { items: {}, energy: null, tools: ["hoe"] });
  assert.deepEqual(Object.keys(steps[1]!.reward!), ["items", "energy", "tools"]);
  assert.deepEqual(steps[2]!.reward, { items: {}, energy: null, coins: 2 });
  assert.deepEqual(Object.keys(steps[2]!.reward!), ["items", "energy", "coins"]);
  assert.deepEqual(steps[3]!.reward, { items: {}, energy: 1 });
  assert.deepEqual(Object.keys(steps[3]!.reward!), ["items", "energy"]);
  assert.equal(Object.hasOwn(steps[4]!, "reward"), false);
  assert.deepEqual(Object.keys(steps[4]!), ["need"]);
});

test("step reward objects reject malformed shapes and item errors under the step reward prefix", () => {
  for (const [label, reward] of [
    ["string", "carrot"],
    ["null", null],
    ["array", []],
    ["number", 7],
  ] as const) {
    assertStepRewardRejected(
      reward,
      /world-host: npc "guide" quests\[0\]\.steps\[2\]\.reward must be an object$/,
      `${label} reward`,
    );
  }
  assertStepRewardRejected(
    {},
    /world-host: npc "guide" quests\[0\]\.steps\[2\]\.reward must supply items, energy, tools or coins$/,
    "empty step reward",
  );
  for (const [label, items] of [
    ["string", "carrot"],
    ["array", []],
    ["boolean", true],
    ["null", null],
  ] as const) {
    assertStepRewardRejected(
      { items },
      /world-host: npc "guide" quests\[0\]\.steps\[2\]\.reward\.items must be an object when present$/,
      `${label} reward items`,
    );
  }
  for (const [label, items] of [
    ["empty", {}],
    ["nine", Object.fromEntries(Array.from({ length: MAX_QUEST_REWARD_ITEMS + 1 }, (_, index) => [`item${index}`, 1]))],
  ] as const) {
    assertStepRewardRejected(
      { items },
      new RegExp(
        `world-host: npc "guide" quests\\[0\\]\\.steps\\[2\\]\\.reward\\.items must contain between 1 and ${MAX_QUEST_REWARD_ITEMS} entries$`,
      ),
      `${label} reward items`,
    );
  }
  for (const count of [0, -1, MAX_QUEST_COUNT + 1, 1.5, "2", null, true, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertStepRewardRejected(
      { items: { carrot: count } },
      new RegExp(
        `world-host: npc "guide" quests\\[0\\]\\.steps\\[2\\]\\.reward\\.items\\["carrot"\\] must be an integer between 1 and ${MAX_QUEST_COUNT}$`,
      ),
      `reward item count ${String(count)}`,
    );
  }
  for (const key of ["", "   "]) {
    assertStepRewardRejected(
      { items: { [key]: 1 } },
      /world-host: npc "guide" quests\[0\]\.steps\[2\]\.reward\.items key must be a non-empty string$/,
      `blank reward item key ${JSON.stringify(key)}`,
    );
  }
  assertStepRewardRejected(
    { items: { ["k".repeat(MAX_QUEST_ITEM_LENGTH + 1)]: 1 } },
    new RegExp(
      `world-host: npc "guide" quests\\[0\\]\\.steps\\[2\\]\\.reward\\.items key must be at most ${MAX_QUEST_ITEM_LENGTH} characters$`,
    ),
    "long reward item key",
  );
  assertStepRewardRejected(
    { items: { " carrot ": 1, carrot: 2 } },
    /world-host: npc "guide" quests\[0\]\.steps\[2\]\.reward\.items key "carrot" is duplicated$/,
    "duplicate trimmed reward item keys",
  );
});

test("step reward energy, tools and coins reuse quest reward bounds and world gating under the step path", () => {
  for (const energy of [0, -1, -0.5, 10001, "3", null, true, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertStepRewardRejected(
      { energy },
      /world-host: npc "guide" quests\[0\]\.steps\[2\]\.reward\.energy must be a finite number greater than 0 and at most 10000$/,
      `step energy ${String(energy)}`,
    );
  }
  assertStepRewardRejected(
    { energy: 2 },
    /world-host: npc "guide" quests\[0\]\.steps\[2\]\.reward\.energy is only allowed when the world's Garden enables energy$/,
    "step energy without Garden energy",
    { garden: undefined },
  );

  assertStepRewardRejected(
    { tools: ["hoe"] },
    /world-host: npc "guide" quests\[0\]\.steps\[2\]\.reward\.tools is only allowed when the world configures tools$/,
    "step tools without configured tools",
    { tools: undefined, toolMode: undefined },
  );
  assertStepRewardRejected(
    { tools: "hoe" },
    /world-host: npc "guide" quests\[0\]\.steps\[2\]\.reward\.tools must be an array when present$/,
    "string step tools",
  );
  for (const [label, tools] of [
    ["empty", []],
    ["nine", Array.from({ length: MAX_QUEST_REWARD_TOOLS + 1 }, () => "hoe")],
  ] as const) {
    assertStepRewardRejected(
      { tools },
      new RegExp(
        `world-host: npc "guide" quests\\[0\\]\\.steps\\[2\\]\\.reward\\.tools must contain between 1 and ${MAX_QUEST_REWARD_TOOLS} entries$`,
      ),
      `${label} step tools`,
    );
  }
  assertStepRewardRejected(
    { tools: [1] },
    /world-host: npc "guide" quests\[0\]\.steps\[2\]\.reward\.tools\[0\] must be a non-empty string$/,
    "number step tool",
  );
  assertStepRewardRejected(
    { tools: ["   "] },
    /world-host: npc "guide" quests\[0\]\.steps\[2\]\.reward\.tools\[0\] must be a non-empty string$/,
    "blank step tool",
  );
  assertStepRewardRejected(
    { tools: ["t".repeat(MAX_TOOL_ID_LENGTH + 1)] },
    new RegExp(
      `world-host: npc "guide" quests\\[0\\]\\.steps\\[2\\]\\.reward\\.tools\\[0\\] must be at most ${MAX_TOOL_ID_LENGTH} characters$`,
    ),
    "long step tool",
  );
  assertStepRewardRejected(
    { tools: ["hoe", " hoe "] },
    /world-host: npc "guide" quests\[0\]\.steps\[2\]\.reward\.tools id "hoe" is duplicated$/,
    "duplicate step tool",
  );
  assertStepRewardRejected(
    { tools: ["spade"] },
    /world-host: npc "guide" quests\[0\]\.steps\[2\]\.reward\.tools\[0\] must name a configured tool, got "spade"$/,
    "unknown step tool",
  );

  assertStepRewardRejected(
    { coins: 5 },
    /world-host: npc "guide" quests\[0\]\.steps\[2\]\.reward\.coins is only allowed when the world configures coins$/,
    "step coins without configured coins",
    { coins: undefined },
  );
  for (const coins of [0, -1, 1.5, "5", null, MAX_COINS + 1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertStepRewardRejected(
      { coins },
      new RegExp(
        `world-host: npc "guide" quests\\[0\\]\\.steps\\[2\\]\\.reward\\.coins must be an integer between 1 and ${MAX_COINS}$`,
      ),
      `step coins ${String(coins)}`,
    );
  }
});

test("quest-level reward validation keeps its exact wording and resolved shape after sharing the reward helper", () => {
  assertQuestRejected(
    { reward: undefined },
    /world-host: npc "guide" quests\[0\]\.reward must be an object$/,
    "missing quest reward",
  );
  assertQuestRejected(
    { reward: null },
    /world-host: npc "guide" quests\[0\]\.reward must be an object$/,
    "null quest reward",
  );
  assertQuestRejected(
    { reward: {} },
    /world-host: npc "guide" quests\[0\]\.reward must supply items, energy, tools or coins$/,
    "empty quest reward",
  );
  assertQuestRejected(
    { reward: {} },
    /world-host: npc "guide" quests\[0\]\.reward must supply items, energy or tools$/,
    "empty coin-free quest reward",
    { coins: undefined },
  );
  assertQuestRejected(
    { reward: { items: { carrot: 0 } } },
    /world-host: npc "guide" quests\[0\]\.reward\.items\["carrot"\] must be an integer between 1 and 1000$/,
    "bad quest reward item count",
  );
  assertQuestRejected(
    { reward: { energy: 2 } },
    /world-host: npc "guide" quests\[0\]\.reward\.energy is only allowed when the world's Garden enables energy$/,
    "quest energy without Garden energy",
    { garden: undefined },
  );
  assertQuestRejected(
    { reward: { tools: ["spade"] } },
    /world-host: npc "guide" quests\[0\]\.reward\.tools\[0\] must name a configured tool, got "spade"$/,
    "unknown quest reward tool",
  );
  assertQuestRejected(
    { reward: { coins: 2 } },
    /world-host: npc "guide" quests\[0\]\.reward\.coins is only allowed when the world configures coins$/,
    "quest coins without configured coins",
    { coins: undefined },
  );
  assertQuestRejected(
    { reward: { coins: MAX_COINS + 1 } },
    new RegExp(
      `world-host: npc "guide" quests\\[0\\]\\.reward\\.coins must be an integer between 1 and ${MAX_COINS}$`,
    ),
    "bad quest reward coins",
  );

  const quest = resolveQuestConfig([
    rawNpc([
      rawQuest("q1", {
        reward: { items: { " plum ": 2 }, energy: 3, tools: [" hoe "], coins: 5, ignored: true },
      }),
    ]),
  ]).worlds[0]!.npcs[0]!.quests![0]!;
  assert.deepEqual(quest.reward, { items: { plum: 2 }, energy: 3, tools: ["hoe"], coins: 5 });
  assert.deepEqual(Object.keys(quest.reward), ["items", "energy", "tools", "coins"]);
});

test("demo CLI defaults and examples/local.json configure no step rewards or lines", async () => {
  const raw = JSON.parse(await readFile(new URL("../examples/local.json", import.meta.url), "utf8")) as {
    worlds?: WorldDefinition[];
  };
  assert.ok(Array.isArray(raw.worlds), "examples/local.json must declare worlds");

  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", raw.worlds],
  ] as const) {
    for (const world of worlds) {
      for (const npc of world.npcs ?? []) {
        for (const quest of npc.quests ?? []) {
          assert.equal(
            Object.hasOwn(quest, "steps"),
            false,
            `${label}/${world.worldId}/${npc.id}/${quest.id}: demo quests stay unstepped`,
          );
          for (const step of quest.steps ?? []) {
            assert.equal(Object.hasOwn(step, "reward"), false, `${label}: demo steps carry no reward`);
            assert.equal(Object.hasOwn(step, "line"), false, `${label}: demo steps carry no line`);
          }
        }
      }
    }
    const resolved = resolveHost(worlds);
    for (const world of resolved.worlds) {
      for (const npc of world.npcs) {
        for (const quest of npc.quests ?? []) {
          for (const step of quest.steps ?? []) {
            assert.equal(Object.hasOwn(step, "reward"), false, `${label}: resolved demo steps carry no reward`);
            assert.equal(Object.hasOwn(step, "line"), false, `${label}: resolved demo steps carry no line`);
          }
        }
      }
    }
  }
});

// ---------------------------------------------------------------------------
// Runtime: step rewards
// ---------------------------------------------------------------------------

test("intermediate step rewards grant items after consumption, net repeated items while keeping the active timer and event shapes", async () => {
  const quest: NpcQuestDefinition = {
    id: "errand",
    title: "Stepped Errand",
    timeLimitSeconds: 30,
    steps: [
      {
        need: { items: { turnip: 2, radish: 1 } },
        reward: { items: { turnip: 2, carrot: 3, plum: 1 } },
      },
      { need: { item: "tomato", count: 2 }, reward: { items: { carrot: 1 } } },
    ],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 2 }, energy: 2 },
  };
  const { runtime, dataDir, clock } = await makeRuntime("items-final", questWorld([guideNpc([quest])]));
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept", clock)).ok, true);
    const acceptedAt = clock.nowMs / 1000;
    player.inventory = { turnip: 2, radish: 1, tomato: 2, pumpkin: 1 };
    player.energy = 5;
    player.coins = 7;

    clock.advance(250);
    const atOne = clock.seconds();
    const first = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(first.quest, {
      npcId: "guide",
      questId: "errand",
      status: "progress",
      step: 1,
      stepCount: 3,
    });
    assert.equal(first.line, "Need a hand?");
    assert.equal(first.nodeId, "hub");
    assert.deepEqual(
      plain(player.inventory),
      { turnip: 2, carrot: 3, plum: 1, tomato: 2, pumpkin: 1 },
      "the consumed turnip/radish keys are replaced by the step's multi-item reward",
    );
    assert.equal(Object.hasOwn(player.inventory, "radish"), false, "a consumed stack with no reward removes its key");
    assert.equal(player.energy, 5, "an item-only step grants no energy");
    assert.equal(player.coins, 7, "an item-only step grants no coins");
    assert.equal(player.tools, undefined, "an item-only step grants no tools");
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active");
    assert.equal(getStoredQuestStep(player, "guide", "errand"), 1);
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), acceptedAt, "the timer is unchanged");
    assert.equal(sessionOf(runtime, "sA").lastTalkAt, atOne, "the talk cooldown is stamped normally");
    assert.equal(sessionOf(runtime, "sA").npcDialogueNodes!.guide, "hub");
    assert.deepEqual(a.events("quest").at(-1), {
      type: "quest",
      data: {
        from: PLAYER_A,
        name: "Ada",
        npcId: "guide",
        questId: "errand",
        title: "Stepped Errand",
        status: "progress",
        step: 1,
        stepCount: 3,
        at: atOne,
      },
    });

    clock.advance(250);
    const second = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(second.quest, {
      npcId: "guide",
      questId: "errand",
      status: "progress",
      step: 2,
      stepCount: 3,
    });
    assert.deepEqual(
      plain(player.inventory),
      { turnip: 2, carrot: 4, plum: 1, pumpkin: 1 },
      "step 2 consumes its tomato stack and adds its carrot reward",
    );
    assert.equal(player.energy, 5);
    assert.equal(player.coins, 7);
    assert.equal(player.tools, undefined);
    assert.equal(getStoredQuestStep(player, "guide", "errand"), 2);
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), acceptedAt);

    clock.advance(250);
    const finalAt = clock.seconds();
    const final = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(final.quest, { npcId: "guide", questId: "errand", status: "completed" });
    assert.equal(Object.hasOwn(final.quest as object, "step"), false);
    assert.equal(Object.hasOwn(final.quest as object, "stepCount"), false);
    assert.deepEqual(
      plain(player.inventory),
      { turnip: 2, carrot: 4, plum: 1, melon: 2 },
      "the final hand-in grants only the final reward on top of the earlier step rewards",
    );
    assert.equal(player.energy, 7, "only the final reward adds energy");
    assert.equal(player.coins, 7, "no step reward is granted again on completion");
    assert.equal(player.tools, undefined);
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "done");
    assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined);
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), undefined);
    assert.deepEqual(
      a.events("quest").map((event) => [event.data.status, event.data.step, event.data.stepCount]),
      [
        ["accepted", undefined, undefined],
        ["progress", 1, 3],
        ["progress", 2, 3],
        ["completed", undefined, undefined],
      ],
    );
    assert.equal(a.events("quest").at(-1)!.data.at, finalAt);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("intermediate step rewards clamp energy and coins and grant tools with charges, dedupe and equip semantics", async () => {
  const quest: NpcQuestDefinition = {
    id: "errand",
    title: "Resourceful Errand",
    steps: [
      {
        need: { item: "turnip", count: 1 },
        reward: { energy: 9, tools: ["hoe", "sickle"], coins: 5 },
      },
      { need: { item: "carrot", count: 1 }, reward: { tools: ["hoe"], coins: MAX_COINS } },
    ],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 1 } },
  };
  const { runtime, dataDir, clock } = await makeRuntime("resources", questWorld([guideNpc([quest])]));
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept", clock)).ok, true);
    player.inventory = { turnip: 1, carrot: 1 };
    player.energy = 5;
    player.coins = 7;

    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)).ok, true);
    assert.equal(player.energy, 10, "step energy clamps at the Garden maximum");
    assert.equal(player.coins, 12, "step coins add to the stored balance");
    assert.deepEqual(player.tools, ["hoe", "sickle"], "tool grant order is kept");
    assert.deepEqual(plain(player.toolUses), { hoe: 3, sickle: 2 }, "charge-limited granted tools start full");
    assert.equal(player.equippedTool, "hoe", "the first granted tool auto-equips when none is selected");
    assert.deepEqual(plain(player.inventory), { carrot: 1 }, "the step stack is consumed before the reward");
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active");
    assert.equal(getStoredQuestStep(player, "guide", "errand"), 1);

    // Spend charges and select a different valid tool before the next step.
    player.toolUses!.hoe = 1;
    player.toolUses!.sickle = 0;
    player.equippedTool = "sickle";

    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)).ok, true);
    assert.equal(player.energy, 10, "step 2 has no energy reward");
    assert.equal(player.coins, MAX_COINS, "step coins clamp at the maximum balance");
    assert.deepEqual(player.tools, ["hoe", "sickle"], "re-granting an already-owned tool dedupes");
    assert.deepEqual(
      plain(player.toolUses),
      { hoe: 3, sickle: 0 },
      "a re-granted charge-limited tool refills while other tools keep their charges",
    );
    assert.equal(player.equippedTool, "sickle", "an existing valid active tool is kept");
    assert.deepEqual(plain(player.inventory), {}, "the step's carrot stack is consumed and no items are rewarded");
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active");
    assert.equal(getStoredQuestStep(player, "guide", "errand"), 2);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("failed intermediate hand-ins grant no step reward and change no state, step, event or cooldown", async () => {
  const quest: NpcQuestDefinition = {
    id: "errand",
    title: "Stepped Errand",
    timeLimitSeconds: 30,
    steps: [
      {
        need: { item: "turnip", count: 2 },
        reward: { items: { plum: 1 }, energy: 2, tools: ["hoe"], coins: 5 },
      },
    ],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 1 } },
  };
  const { runtime, dataDir, clock } = await makeRuntime("failed", questWorld([guideNpc([quest])]));
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept", clock)).ok, true);
    const acceptedAt = clock.nowMs / 1000;
    player.inventory = { pumpkin: 1 };
    player.energy = 5;
    player.coins = 7;
    const lastTalkAt = sessionOf(runtime, "sA").lastTalkAt;
    const questEvents = a.countEvents("quest");
    const talkEvents = a.countEvents("npc:talk");

    const assertNoMutation = (inventory: Record<string, number>, label: string): void => {
      assert.deepEqual(plain(player.inventory), inventory, `${label}: inventory`);
      assert.equal(player.energy, 5, `${label}: energy`);
      assert.equal(player.coins, 7, `${label}: coins`);
      assert.equal(player.tools, undefined, `${label}: tools`);
      assert.equal(player.equippedTool, undefined, `${label}: equipped tool`);
      assert.equal(player.toolUses, undefined, `${label}: tool uses`);
      assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active", `${label}: status`);
      assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined, `${label}: step`);
      assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), acceptedAt, `${label}: timer`);
      assert.equal(sessionOf(runtime, "sA").lastTalkAt, lastTalkAt, `${label}: cooldown`);
      assert.equal(sessionOf(runtime, "sA").npcDialogueNodes!.guide, "hub", `${label}: active node`);
      assert.equal(a.countEvents("quest"), questEvents, `${label}: quest events`);
      assert.equal(a.countEvents("npc:talk"), talkEvents, `${label}: talk events`);
    };

    // The final item alone is the wrong order: the step is still missing.
    clock.advance(250);
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)), QUEST_NOT_READY);
    assertNoMutation({ pumpkin: 1 }, "wrong-order hand-in");

    // A short stack of the current step is refused all-or-nothing.
    player.inventory = { turnip: 1 };
    clock.advance(250);
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)), QUEST_NOT_READY);
    assertNoMutation({ turnip: 1 }, "under-supplied step");

    // Past the deadline the hand-in is expired even with every required item.
    player.inventory = { turnip: 2, pumpkin: 1 };
    clock.advance(31_000);
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)), QUEST_EXPIRED);
    assertNoMutation({ turnip: 2, pumpkin: 1 }, "expired hand-in");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("filtered-out step choices and the talk cooldown refuse without granting the step reward", async () => {
  const quest: NpcQuestDefinition = {
    id: "errand",
    title: "Stepped Errand",
    steps: [
      {
        need: { item: "turnip", count: 2 },
        reward: { items: { plum: 1 }, energy: 2, tools: ["hoe"], coins: 5 },
      },
    ],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 1 } },
  };
  const world = questWorld([guideNpc([quest])], { filterDialogueChoices: true });
  const { runtime, dataDir, clock } = await makeRuntime("filtered-cooldown", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept", clock)).ok, true);
    const lastTalkAt = sessionOf(runtime, "sA").lastTalkAt;
    const questEvents = a.countEvents("quest");
    const talkEvents = a.countEvents("npc:talk");
    player.inventory = { pumpkin: 1 };
    player.energy = 5;
    player.coins = 7;

    // The step item is missing, so filtering hides the complete choice and the
    // attempted hand-in is refused before the cooldown or any mutation.
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)), UNKNOWN_CHOICE);
    assert.equal(sessionOf(runtime, "sA").lastTalkAt, lastTalkAt);
    assert.deepEqual(plain(player.inventory), { pumpkin: 1 });
    assert.equal(player.energy, 5);
    assert.equal(player.coins, 7);
    assert.equal(player.tools, undefined);
    assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined);
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active");
    assert.equal(a.countEvents("quest"), questEvents);
    assert.equal(a.countEvents("npc:talk"), talkEvents);

    // With the step supplied the choice is available, but the talk cooldown
    // still refuses it without a grant, mutation or fresh cooldown stamp.
    player.inventory = { turnip: 2, pumpkin: 1 };
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)), TALK_RATE_LIMITED);
    assert.equal(sessionOf(runtime, "sA").lastTalkAt, lastTalkAt);
    assert.deepEqual(plain(player.inventory), { turnip: 2, pumpkin: 1 });
    assert.equal(player.energy, 5);
    assert.equal(player.coins, 7);
    assert.equal(player.tools, undefined);
    assert.equal(player.equippedTool, undefined);
    assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined);
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active");
    assert.equal(a.countEvents("quest"), questEvents);
    assert.equal(a.countEvents("npc:talk"), talkEvents);

    // After the cooldown the same hand-in succeeds and grants exactly once.
    clock.advance(250);
    const ok = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(ok.quest, {
      npcId: "guide",
      questId: "errand",
      status: "progress",
      step: 1,
      stepCount: 2,
    });
    assert.deepEqual(plain(player.inventory), { pumpkin: 1, plum: 1 });
    assert.equal(player.energy, 7);
    assert.equal(player.coins, 12);
    assert.deepEqual(player.tools, ["hoe"]);
    assert.equal(player.equippedTool, "hoe");
    assert.equal(getStoredQuestStep(player, "guide", "errand"), 1);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a step without a reward still grants nothing while a later rewarded step grants only its own reward", async () => {
  const quest: NpcQuestDefinition = {
    id: "errand",
    title: "Mixed Rewards",
    steps: [
      { need: { item: "turnip", count: 1 } },
      { need: { item: "carrot", count: 1 }, reward: { items: { plum: 2 } } },
    ],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 1 } },
  };
  const { runtime, dataDir, clock } = await makeRuntime("no-step-reward", questWorld([guideNpc([quest])]));
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept", clock)).ok, true);
    player.inventory = { turnip: 1, carrot: 1, pumpkin: 1 };
    player.energy = 5;
    player.coins = 7;

    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)).ok, true);
    assert.deepEqual(plain(player.inventory), { carrot: 1, pumpkin: 1 });
    assert.equal(player.energy, 5, "the unrewarded step grants no energy");
    assert.equal(player.coins, 7, "the unrewarded step grants no coins");
    assert.equal(player.tools, undefined, "the unrewarded step grants no tools");
    assert.equal(getStoredQuestStep(player, "guide", "errand"), 1);
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active");

    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)).ok, true);
    assert.deepEqual(plain(player.inventory), { pumpkin: 1, plum: 2 });
    assert.equal(player.energy, 5);
    assert.equal(player.coins, 7);
    assert.equal(player.tools, undefined);
    assert.equal(getStoredQuestStep(player, "guide", "errand"), 2);

    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)).ok, true);
    assert.deepEqual(plain(player.inventory), { plum: 2, melon: 1 });
    assert.equal(player.energy, 5);
    assert.equal(player.coins, 7);
    assert.equal(player.tools, undefined);
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "done");
    assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a repeatable stepped quest grants its step rewards again on every cycle and re-accept clears stale progress", async () => {
  const quest: NpcQuestDefinition = {
    id: "errand",
    title: "Repeatable Stepped Errand",
    repeatable: true,
    steps: [
      { need: { item: "turnip", count: 1 }, reward: { items: { plum: 1 }, coins: 2 } },
      { need: { item: "carrot", count: 1 }, reward: { items: { plum: 1 }, energy: 2 } },
    ],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 1 } },
  };
  const { runtime, dataDir, clock } = await makeRuntime("repeatable", questWorld([guideNpc([quest])]));
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept", clock)).ok, true);
    player.inventory = { turnip: 1, carrot: 1, pumpkin: 1 };
    player.energy = 4;
    player.coins = 3;

    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)).ok, true);
    assert.deepEqual(plain(player.inventory), { carrot: 1, pumpkin: 1, plum: 1 });
    assert.equal(player.coins, 5, "first cycle step coin reward");
    assert.equal(player.energy, 4);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)).ok, true);
    assert.deepEqual(plain(player.inventory), { pumpkin: 1, plum: 2 });
    assert.equal(player.energy, 6, "first cycle step energy reward");
    assert.equal(player.coins, 5);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)).ok, true);
    assert.deepEqual(plain(player.inventory), { plum: 2, melon: 1 });
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "done");
    assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined);
    assert.equal(player.energy, 6);
    assert.equal(player.coins, 5);

    // Stale progress from an older save is cleared by the done -> active accept.
    setStoredQuestStep(player, "guide", "errand", 1);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept", clock)).ok, true);
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active");
    assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined, "the second cycle starts at step 1");
    assert.deepEqual(plain(player.inventory), { plum: 2, melon: 1 }, "re-accept grants nothing by itself");
    assert.equal(player.energy, 6);
    assert.equal(player.coins, 5);

    player.inventory.turnip = 1;
    player.inventory.carrot = 1;
    player.inventory.pumpkin = 1;
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)).ok, true);
    assert.deepEqual(plain(player.inventory), { plum: 3, melon: 1, carrot: 1, pumpkin: 1 });
    assert.equal(player.coins, 7, "second cycle step coin reward is granted again");
    assert.equal(player.energy, 6);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)).ok, true);
    assert.deepEqual(plain(player.inventory), { plum: 4, melon: 1, pumpkin: 1 });
    assert.equal(player.energy, 8, "second cycle step energy reward is granted again");
    assert.equal(player.coins, 7);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)).ok, true);
    assert.deepEqual(plain(player.inventory), { plum: 4, melon: 2 }, "the second cycle grants the final reward again");
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "done");
    assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined);
    assert.deepEqual(
      a.events("quest").map((event) => [event.data.status, event.data.step, event.data.stepCount]),
      [
        ["accepted", undefined, undefined],
        ["progress", 1, 3],
        ["progress", 2, 3],
        ["completed", undefined, undefined],
        ["accepted", undefined, undefined],
        ["progress", 1, 3],
        ["progress", 2, 3],
        ["completed", undefined, undefined],
      ],
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("expiry and re-accept reset step progress without re-granting old step rewards", async () => {
  const quest: NpcQuestDefinition = {
    id: "errand",
    title: "Timed Stepped Errand",
    timeLimitSeconds: 30,
    steps: [
      { need: { item: "turnip", count: 1 }, reward: { items: { plum: 1 }, energy: 2 } },
      { need: { item: "carrot", count: 1 }, reward: { items: { plum: 1 }, coins: 1 } },
    ],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 1 } },
  };
  const { runtime, dataDir, clock } = await makeRuntime("expiry", questWorld([guideNpc([quest])]));
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept", clock)).ok, true);
    const acceptedAt = clock.nowMs / 1000;
    player.inventory = { turnip: 1, carrot: 1 };
    player.energy = 5;
    player.coins = 7;
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)).ok, true);
    assert.deepEqual(plain(player.inventory), { carrot: 1, plum: 1 });
    assert.equal(player.energy, 7);
    assert.equal(player.coins, 7);
    assert.equal(getStoredQuestStep(player, "guide", "errand"), 1);
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), acceptedAt);

    clock.advance(31_000);
    const expiredAt = clock.seconds();
    runtime.tick(100);
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), undefined, "expiry removes the active status");
    assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined, "expiry clears step progress");
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), undefined, "expiry clears the timer");
    assert.deepEqual(plain(player.inventory), { carrot: 1, plum: 1 }, "expiry grants and removes no items");
    assert.equal(player.energy, 7, "expiry grants no energy");
    assert.equal(player.coins, 7, "expiry grants no coins");
    const expired = a.events("quest").at(-1)!;
    assert.deepEqual(expired, {
      type: "quest",
      data: {
        from: PLAYER_A,
        name: "Ada",
        npcId: "guide",
        questId: "errand",
        title: "Timed Stepped Errand",
        status: "expired",
        at: expiredAt,
      },
    });
    assert.equal(Object.hasOwn(expired.data, "line"), false);
    assert.equal(Object.hasOwn(expired.data, "step"), false);

    // Re-accepting starts a fresh run at step 1 and grants nothing by itself.
    clock.advance(250);
    const acceptedAgain = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "accept", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(acceptedAgain.quest, { npcId: "guide", questId: "errand", status: "accepted" });
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active");
    assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined, "re-accept starts at step 1");
    assert.notEqual(getStoredQuestAcceptedAt(player, "guide", "errand"), acceptedAt, "a fresh timer starts");
    assert.deepEqual(plain(player.inventory), { carrot: 1, plum: 1 }, "re-accept does not re-grant old rewards");
    assert.equal(player.energy, 7);
    assert.equal(player.coins, 7);

    // A new step hand-in grants the step reward once again.
    player.inventory.turnip = 1;
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)).ok, true);
    assert.deepEqual(plain(player.inventory), { carrot: 1, plum: 2 });
    assert.equal(player.energy, 9);
    assert.equal(player.coins, 7);
    assert.equal(getStoredQuestStep(player, "guide", "errand"), 1);
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("step rewards and progress persist across flush and restart without adding save fields", async () => {
  const quest: NpcQuestDefinition = {
    id: "errand",
    title: "Stepped Errand",
    timeLimitSeconds: 30,
    steps: [
      {
        need: { item: "turnip", count: 2 },
        reward: { items: { plum: 2 }, energy: 3, coins: 4 },
      },
    ],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 1 } },
  };
  const clock = makeClock();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-step-rewards-persist-"));
  try {
    let runtime = await openRuntime(dataDir, questWorld([guideNpc([quest])]), clock);
    let acceptedAt: number | undefined;
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      const player = runtime.state.players[PLAYER_A]!;
      await talkAs(runtime, "sA", PLAYER_A, clock);
      clock.advance(250);
      assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept", clock)).ok, true);
      acceptedAt = clock.nowMs / 1000;
      player.inventory = { turnip: 2, pumpkin: 1 };
      player.energy = 4;
      player.coins = 7;
      clock.advance(250);
      assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)).ok, true);
      assert.deepEqual(plain(player.inventory), { plum: 2, pumpkin: 1 });
      assert.equal(player.energy, 7);
      assert.equal(player.coins, 11);
      assert.equal(getStoredQuestStep(player, "guide", "errand"), 1);

      await runtime.flush();
      const saved = JSON.parse(await readFile(runtime.storePath, "utf8")) as {
        players: Record<string, Record<string, unknown>>;
      };
      assert.equal(validateWorldSave(saved), true);
      const savedPlayer = saved.players[PLAYER_A]!;
      assert.deepEqual(plain(savedPlayer.questSteps), { guide: { errand: 1 } });
      assert.deepEqual(plain(savedPlayer.quests), { guide: { errand: "active" } });
      assert.deepEqual(plain(savedPlayer.questAcceptedAt), { guide: { errand: acceptedAt } });
      assert.deepEqual(savedPlayer.inventory, { plum: 2, pumpkin: 1 });
      assert.equal(savedPlayer.energy, 7);
      assert.equal(savedPlayer.coins, 11);
      assert.equal(Object.hasOwn(savedPlayer, "steps"), false);
      assert.equal(Object.hasOwn(savedPlayer, "reward"), false);
      const savedJson = JSON.stringify(saved);
      for (const marker of ["Stepped Errand", '"steps"', '"line"']) {
        assert.equal(savedJson.includes(marker), false, `the save carries no ${marker}`);
      }
    } finally {
      await runtime.dispose();
    }

    // Restart: granted step rewards, progress and the timer all survive.
    runtime = await openRuntime(dataDir, questWorld([guideNpc([quest])]), clock);
    try {
      assert.equal(validateWorldSave(runtime.state), true);
      const player = runtime.state.players[PLAYER_A]!;
      assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active");
      assert.equal(getStoredQuestStep(player, "guide", "errand"), 1);
      assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), acceptedAt);
      assert.deepEqual(plain(player.inventory), { plum: 2, pumpkin: 1 });
      assert.equal(player.energy, 7);
      assert.equal(player.coins, 11);

      const a = new MockTransport();
      await join(runtime, "sA-2", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      const row = rowOf(a.latestInterest(), "errand");
      assert.equal(row.status, "active");
      assert.equal(row.step, 2);
      assert.equal(row.stepCount, 2);
      assert.equal("item" in row ? row.item : undefined, "pumpkin");

      await talkAs(runtime, "sA-2", PLAYER_A, clock);
      clock.advance(250);
      assert.equal((await talkChoiceAs(runtime, "sA-2", PLAYER_A, "complete", clock)).ok, true);
      assert.equal(getStoredQuestStatus(player, "guide", "errand"), "done");
      assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined);
      assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), undefined);
      assert.deepEqual(plain(player.inventory), { plum: 2, melon: 1 });
      assert.equal(player.energy, 7);
      assert.equal(player.coins, 11);

      await runtime.flush();
      const saved = JSON.parse(await readFile(runtime.storePath, "utf8")) as {
        players: Record<string, Record<string, unknown>>;
      };
      assert.equal(validateWorldSave(saved), true);
      const savedPlayer = saved.players[PLAYER_A]!;
      assert.equal(Object.hasOwn(savedPlayer, "questSteps"), false);
      assert.equal(Object.hasOwn(savedPlayer, "questAcceptedAt"), false);
      assert.deepEqual(plain(savedPlayer.quests), { guide: { errand: "done" } });
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Runtime: step lines
// ---------------------------------------------------------------------------

test("a progress talk uses the step line for speaker and observers while the destination node owns nodeId, active state and choices", async () => {
  const quest: NpcQuestDefinition = {
    id: "errand",
    title: "Stepped Errand",
    steps: [
      { need: { item: "turnip", count: 1 }, reward: { items: { carrot: 1 } }, line: "  Step one line.  " },
      { need: { item: "carrot", count: 1 }, reward: { items: { plum: 1 } }, line: "Step two line." },
    ],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 1 } },
  };
  const world = questWorld([guideNpc([quest], destinationTree(false))], { filterDialogueChoices: true });
  const { runtime, dataDir, clock } = await makeRuntime("line-progress", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const player = runtime.state.players[PLAYER_A]!;
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept", clock)).ok, true);
    player.inventory = { turnip: 1, pumpkin: 1 };
    clock.advance(250);

    const at = clock.seconds();
    const result = await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock);
    assert.deepEqual(successResultOf(result), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "Step one line.",
      nodeId: "after",
      choices: [
        { id: "after-complete", label: "Hand in more." },
        { id: "back", label: "Back." },
      ],
      quest: { npcId: "guide", questId: "errand", status: "progress", step: 1, stepCount: 3 },
      at,
    });
    assert.deepEqual(plain(player.inventory), { carrot: 1, pumpkin: 1 }, "the step reward is granted");
    assert.equal(getStoredQuestStep(player, "guide", "errand"), 1);
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active");
    assert.equal(
      sessionOf(runtime, "sA").npcDialogueNodes!.guide,
      "after",
      "the stored active node comes from the configured destination",
    );
    for (const transport of [a, b]) {
      const talk = transport.events("npc:talk").at(-1)!;
      assert.equal(talk.data.line, "Step one line.", "speaker and observer receive the same step line");
      assert.equal(talk.data.nodeId, "after");
      assert.deepEqual(talk.data.choices, [
        { id: "after-complete", label: "Hand in more." },
        { id: "back", label: "Back." },
      ]);
      assert.equal(talk.data.at, at);
      assert.deepEqual(transport.events("quest").at(-1), {
        type: "quest",
        data: {
          from: PLAYER_A,
          name: "Ada",
          npcId: "guide",
          questId: "errand",
          title: "Stepped Errand",
          status: "progress",
          step: 1,
          stepCount: 3,
          at,
        },
      });
      assert.equal(
        Object.hasOwn(transport.events("quest").at(-1)!.data, "line"),
        false,
        "the quest progress event shape is unchanged",
      );
    }
    assert.deepEqual(a.events("npc:talk").at(-1)!.data.choices, [
      { id: "after-complete", label: "Hand in more." },
      { id: "back", label: "Back." },
    ]);

    // Following the destination node's cycle returns to hub and its own text.
    clock.advance(250);
    const back = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "back", clock)) as Record<
      string,
      unknown
    >;
    assert.equal(back.line, "Need a hand?", "the destination node without a quest effect uses its own text");
    assert.equal(back.nodeId, "hub");
    assert.equal(sessionOf(runtime, "sA").npcDialogueNodes!.guide, "hub");
    assert.deepEqual(
      back.choices,
      [{ id: "complete", label: "Complete errand." }],
      "hub's rerendered filtered choices reflect the active quest and the ready second step",
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("destination node text is used without a step line and step lines never affect accept, final completion or expiry", async () => {
  const quest: NpcQuestDefinition = {
    id: "errand",
    title: "Line Fallback",
    timeLimitSeconds: 30,
    steps: [
      { need: { item: "turnip", count: 1 }, line: "Step one line." },
      { need: { item: "carrot", count: 1 } },
      { need: { item: "tomato", count: 1 }, line: "Step three line." },
    ],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 1 } },
  };
  const world = questWorld([guideNpc([quest], destinationTree(false))]);
  const { runtime, dataDir, clock } = await makeRuntime("line-fallback", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    const accepted = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "accept", clock)) as Record<
      string,
      unknown
    >;
    assert.equal(accepted.line, "Need a hand?", "accept never replaces its line with the first step's line");
    assert.equal(accepted.nodeId, "hub");

    // Expiry before any hand-in neither uses nor emits a step line.
    clock.advance(31_000);
    const expiredAt = clock.seconds();
    runtime.tick(100);
    const expired = a.events("quest").at(-1)!;
    assert.equal(expired.data.status, "expired");
    assert.equal(expired.data.at, expiredAt);
    assert.equal(Object.hasOwn(expired.data, "line"), false);
    assert.equal(Object.hasOwn(expired.data, "step"), false);
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), undefined);
    assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined);
    assert.equal(Object.hasOwn(player.inventory, "melon"), false, "expiry grants nothing");

    // Re-accept and hand in all three steps plus the final need.
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept", clock)).ok, true);
    player.inventory = { turnip: 1, carrot: 1, tomato: 1, pumpkin: 1 };

    clock.advance(250);
    let result = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)) as Record<
      string,
      unknown
    >;
    assert.equal(result.line, "Step one line.");
    assert.equal(result.nodeId, "after");

    clock.advance(250);
    result = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "after-complete", clock)) as Record<
      string,
      unknown
    >;
    assert.equal(result.line, "Node text.", "a step without a line uses the destination node's text");
    assert.equal(result.nodeId, "after");

    clock.advance(250);
    result = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "after-complete", clock)) as Record<
      string,
      unknown
    >;
    assert.equal(result.line, "Step three line.");
    assert.equal(result.nodeId, "after");

    clock.advance(250);
    result = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "after-complete", clock)) as Record<
      string,
      unknown
    >;
    assert.equal(result.line, "Node text.", "final completion never uses the last step's line");
    assert.equal(result.nodeId, "after");
    assert.deepEqual(result.quest, { npcId: "guide", questId: "errand", status: "completed" });
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "done");
    assert.deepEqual(plain(player.inventory), { melon: 1 });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a step line on a terminal destination still clears the active node and the next talk restarts at the tree start", async () => {
  const quest: NpcQuestDefinition = {
    id: "errand",
    title: "Terminal Destination",
    steps: [{ need: { item: "turnip", count: 1 }, line: "Terminal step line." }],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 1 } },
  };
  const world = questWorld([guideNpc([quest], destinationTree(true))]);
  const { runtime, dataDir, clock } = await makeRuntime("line-terminal", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept", clock)).ok, true);
    player.inventory = { turnip: 1 };
    clock.advance(250);
    const step = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)) as Record<
      string,
      unknown
    >;
    assert.equal(step.line, "Terminal step line.");
    assert.equal(step.nodeId, "after");
    assert.deepEqual(step.choices, []);
    assert.equal(
      sessionOf(runtime, "sA").npcDialogueNodes?.guide,
      undefined,
      "a terminal destination clears the active node",
    );
    assert.equal(getStoredQuestStep(player, "guide", "errand"), 1);

    // Without a fresh no-choice talk, a stale choice id is still refused.
    const questEventsBefore = a.countEvents("quest");
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "after-complete", clock)),
      UNKNOWN_CHOICE,
    );
    assert.equal(a.countEvents("quest"), questEventsBefore);
    assert.equal(getStoredQuestStep(player, "guide", "errand"), 1);

    // The next talk restarts at the tree start and its text, not the step line.
    clock.advance(250);
    const restarted = successResultOf(await talkAs(runtime, "sA", PLAYER_A, clock)) as Record<string, unknown>;
    assert.equal(restarted.line, "Need a hand?");
    assert.equal(restarted.nodeId, "hub");
    assert.equal(sessionOf(runtime, "sA").npcDialogueNodes!.guide, "hub");

    // The final hand-in lands on the terminal node again and uses its own text.
    player.inventory.pumpkin = 1;
    clock.advance(250);
    const final = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)) as Record<
      string,
      unknown
    >;
    assert.equal(final.line, "Node text.");
    assert.equal(final.nodeId, "after");
    assert.deepEqual(final.choices, []);
    assert.equal(sessionOf(runtime, "sA").npcDialogueNodes?.guide, undefined);
    assert.deepEqual(final.quest, { npcId: "guide", questId: "errand", status: "completed" });
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "done");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Host-local shapes
// ---------------------------------------------------------------------------

test("step rewards and lines stay host-local: interest rows, manifests, /worlds and soft exports keep their shapes", async () => {
  const stepQuest: NpcQuestDefinition = {
    id: "secret-errand",
    title: "Secret Errand",
    steps: [
      {
        need: { item: "turnip", count: 1 },
        reward: { energy: 2, coins: 5 },
        line: "Step secret line.",
      },
    ],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { "final-melon": 1 } },
  };
  const baselineQuest: NpcQuestDefinition = { ...stepQuest, steps: undefined };
  const world = questWorld([guideNpc([stepQuest])]);
  const baselineWorld = questWorld([guideNpc([baselineQuest])]);
  const config = resolveHost([world]);
  const baselineConfig = resolveHost([baselineWorld]);
  const manifest = manifestForWorld(config, config.worlds[0]!, 1_700_000_000);
  const baselineManifest = manifestForWorld(baselineConfig, baselineConfig.worlds[0]!, 1_700_000_000);
  assert.deepEqual(manifest.gameplay, baselineManifest.gameplay);
  assert.deepEqual(
    { ...manifest, signature: "" },
    { ...baselineManifest, signature: "" },
    "step reward and line config change no manifest field other than the signature",
  );
  const forbiddenMarkers = [
    "questSteps",
    "stepCount",
    "secret-errand",
    "Secret Errand",
    "Step secret line",
    "final-melon",
    '"steps"',
    '"quests"',
  ];
  const manifestJson = JSON.stringify(manifest);
  for (const marker of forbiddenMarkers) {
    assert.equal(manifestJson.includes(marker), false, `the signed manifest never carries ${marker}`);
  }

  const { runtime, dataDir, clock } = await makeRuntime("host-local", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept", clock)).ok, true);
    player.inventory = { turnip: 1, pumpkin: 1 };
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete", clock)).ok, true);
    assert.equal(player.energy, 6, "the step energy reward lands in host-local state");
    assert.equal(player.coins, 8, "the step coin reward lands in host-local state");
    runtime.tick(100);

    const row = rowOf(a.latestInterest(), "secret-errand");
    assert.deepEqual(
      row.reward,
      { items: { "final-melon": 1 }, energy: null },
      "the interest row exposes only the quest's final reward and no step reward",
    );
    assert.deepEqual(Object.keys(row.reward), ["items", "energy"]);
    assert.equal(Object.hasOwn(row, "line"), false);
    assert.equal(JSON.stringify(row).includes("Step secret line"), false);

    assert.deepEqual(
      softStateOf(player),
      { displayName: "Ada", "inventory.pumpkin": 1 },
      "the player's carried items are portable soft state while step energy/coins are not",
    );
    const envelope = runtime.createPlayerExport(PLAYER_A);
    const exportJson = JSON.stringify(envelope);
    for (const marker of forbiddenMarkers) {
      assert.equal(exportJson.includes(marker), false, `the soft export never carries ${marker}`);
    }
    assert.equal(envelope.payload.entries.some((entry) => /quest|step/i.test(entry.key)), false);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }

  const hostDataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-step-rewards-worlds-"));
  const port = await freePort();
  const host = await createWorldHost({
    serverId: "npc-step-rewards-worlds",
    url: `http://127.0.0.1:${port}`,
    dataDir: hostDataDir,
    keypair: HOST_KEYS,
    ruleset: {
      gameId: "npc-step-rewards-test",
      engine: "creaton-world-sdk",
      engineVersion: "0.1.0",
      rules: RULES,
    },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [world],
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = await response.text();
    for (const marker of forbiddenMarkers) {
      assert.equal(body.includes(marker), false, `/worlds never carries ${marker}`);
    }
  } finally {
    await host.shutdown();
    await rm(hostDataDir, { recursive: true, force: true });
  }
});
