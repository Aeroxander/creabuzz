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
import { NPC_TALK_RANGE } from "@creaton/game-play";
import type { CommandResult } from "@creaton/game-world-sdk";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  MAX_NPC_QUESTS,
  MAX_QUEST_COUNT,
  MAX_QUEST_ENERGY_REWARD,
  MAX_QUEST_ID_LENGTH,
  MAX_QUEST_ITEM_LENGTH,
  MAX_QUEST_NEED_ITEMS,
  MAX_QUEST_REWARD_ITEMS,
  MAX_QUEST_TITLE_LENGTH,
  resolveHostConfig,
  type NpcDefinition,
  type NpcDialogueTreeDefinition,
  type NpcQuestDefinition,
  type WorldDefinition,
} from "@creaton/game-mmorpg";
import {
  manifestForWorld,
  WorldRuntime,
  type InterestPayload,
  type QuestView,
  type RuntimeModeration,
  type SessionTransport,
} from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";
import {
  emptyWorldSave,
  ensureStoredPlayer,
  ensureStoredQuests,
  setStoredQuestStatus,
  softStateOf,
  validateWorldSave,
} from "@creaton/game-mmorpg";

const HOST_KEYS = serverKeypairFromHex("66".repeat(32));
const PLAYER_A_KEYS = serverKeypairFromHex("11".repeat(32));
const PLAYER_B_KEYS = serverKeypairFromHex("22".repeat(32));
const PLAYER_A = PLAYER_A_KEYS.pubkey;
const PLAYER_B = PLAYER_B_KEYS.pubkey;
const OWNER = "a".repeat(64);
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

// MARKER strings make any accidental manifest/soft-state leak easy to spot.
const QUEST_TREE: NpcDialogueTreeDefinition = {
  start: "greet",
  nodes: [
    {
      id: "greet",
      text: "QUEST_MARKER Something I can help with?",
      choices: [
        { id: "accept", label: "I'll take the turnip errand.", next: "accepted", acceptQuest: "turnip-run" },
        { id: "turnin", label: "Here are your turnips.", next: "done", completeQuest: "turnip-run" },
        { id: "leave", label: "Not now.", next: "farewell" },
      ],
    },
    { id: "accepted", text: "QUEST_MARKER Two turnips, please.", choices: [] },
    { id: "done", text: "QUEST_MARKER Wonderful! Take this.", choices: [] },
    { id: "farewell", text: "QUEST_MARKER Farewell.", choices: [] },
  ],
};
const GREET_TEXT = QUEST_TREE.nodes[0]!.text;
const ACCEPTED_TEXT = QUEST_TREE.nodes[1]!.text;
const DONE_TEXT = QUEST_TREE.nodes[2]!.text;
const GREET_CHOICES = [
  { id: "accept", label: "I'll take the turnip errand." },
  { id: "turnin", label: "Here are your turnips." },
  { id: "leave", label: "Not now." },
];
const TURNIP_QUEST: NpcQuestDefinition = {
  id: "turnip-run",
  title: "Turnip Run",
  need: { item: "turnip", count: 2 },
  reward: { items: { carrot: 1, tomato: 2 }, energy: 3 },
};
const PLAIN_TREE: NpcDialogueTreeDefinition = {
  start: "hi",
  nodes: [
    { id: "hi", text: "PLAIN_MARKER Hello.", choices: [{ id: "ok", label: "OK.", next: "bye" }] },
    { id: "bye", text: "PLAIN_MARKER Bye.", choices: [] },
  ],
};
const UNKNOWN_CHOICE = { code: "unknown_dialogue_choice", error: "That reply is not available." };
const RATE_LIMITED = { code: "talk_rate_limited", error: "Slow down a little before talking again." };
const QUEST_NOT_ACTIVE = { code: "quest_not_active", error: "That errand is not active." };
const QUEST_ALREADY_DONE = { code: "quest_not_active", error: "That errand is already complete." };
const QUEST_NOT_READY = { code: "quest_not_ready", error: "You don't have everything for that errand yet." };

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

// ---------------------------------------------------------------------------
// Config helpers
// ---------------------------------------------------------------------------

function resolveQuestHost(worlds: WorldDefinition[], dataDir = "/tmp/creaton-npc-quests-config-unused") {
  return resolveHostConfig({
    serverId: "npc-quests-test",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-quests-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds,
  });
}

function gardenWorld(npcs: NpcDefinition[]): WorldDefinition {
  return {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    spawn: { ...GUIDE_SPAWN },
    garden: { growSeconds: 0, energy: { ...ENERGY } },
    npcs,
  };
}

function resolveQuestConfig(npcs: unknown[], withEnergy = true): ReturnType<typeof resolveQuestHost> {
  const world: WorldDefinition = withEnergy
    ? gardenWorld(npcs as NpcDefinition[])
    : { worldId: "plaza", name: "Plaza", kind: "plaza", playerCapacity: 8, npcs: npcs as NpcDefinition[] };
  return resolveQuestHost([world]);
}

function rawQuest(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    title: "Turnip Run",
    need: { item: "turnip", count: 2 },
    reward: { items: { carrot: 1 } },
    ...overrides,
  };
}

/** Raw tree with one choice per accept/complete reference; choice ids stay short enough for 32-char quest ids. */
function rawQuestTree(accept: string[], complete: string[]): unknown {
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

function rawQuestNpc(
  quests: unknown,
  tree: unknown = rawQuestTree(["q1"], ["q1"]),
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return { id: "guide", name: "Guide", route: [{ x: 0, z: 0 }], ...overrides, dialogueTree: tree, quests };
}

function assertQuestRejected(
  quests: unknown,
  pattern: RegExp,
  message: string,
  options: { tree?: unknown; withEnergy?: boolean } = {},
): void {
  const npc = rawQuestNpc(quests, options.tree ?? rawQuestTree(["q1"], ["q1"]));
  assert.throws(() => resolveQuestConfig([npc], options.withEnergy ?? true), pattern, message);
}

/** Dialogue tree with one accept and one complete choice per quest id, both staying on the hub. */
function simpleQuestTree(questIds: string[]): NpcDialogueTreeDefinition {
  return {
    start: "hub",
    nodes: [
      {
        id: "hub",
        text: "Work?",
        choices: [
          ...questIds.map((id, index) => ({ id: `accept-${index}`, label: `Accept ${id}.`, next: "hub", acceptQuest: id })),
          ...questIds.map((id, index) => ({ id: `complete-${index}`, label: `Complete ${id}.`, next: "hub", completeQuest: id })),
        ],
      },
    ],
  };
}

function simpleQuestNpc(id: string, name: string, quests: NpcQuestDefinition[]): NpcDefinition {
  return {
    id,
    name,
    kind: "guide",
    route: [{ ...GUIDE_POSE }],
    speed: 1.5,
    loop: true,
    dialogueTree: simpleQuestTree(quests.map((quest) => quest.id)),
    quests,
  };
}

function guideNpc(overrides: Partial<NpcDefinition> = {}): NpcDefinition {
  return {
    id: "guide",
    name: "Guide",
    kind: "guide",
    route: [{ ...GUIDE_POSE }],
    speed: 1.5,
    loop: true,
    dialogueTree: QUEST_TREE,
    quests: [TURNIP_QUEST],
    ...overrides,
  };
}

function questWorld(npcs: NpcDefinition[] = [guideNpc()], overrides: Partial<WorldDefinition> = {}): WorldDefinition {
  return { ...gardenWorld(npcs), ...overrides };
}

function plainWorld(): WorldDefinition {
  return {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { ...GUIDE_SPAWN },
    npcs: [{ id: "guide", name: "Guide", kind: "guide", route: [{ ...GUIDE_POSE }], dialogueTree: PLAIN_TREE }],
  };
}

// ---------------------------------------------------------------------------
// Runtime helpers
// ---------------------------------------------------------------------------

async function openRuntime(dataDir: string, world: WorldDefinition, clock: Clock): Promise<WorldRuntime> {
  const config = resolveQuestHost([world], dataDir);
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld, clock.seconds());
  return WorldRuntime.create({ world: resolvedWorld, config, manifest, now: () => clock.nowMs });
}

async function makeRuntime(label: string, world: WorldDefinition, options: { clock?: Clock } = {}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-quests-${label}-`));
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
      nonce: `npc-quests-auth-${authCounter}`,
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
    commandId: `npc-quests-cmd-${commandCounter}`,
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

/** JSON round-trip so null-prototype quest maps can be compared with plain object literals. */
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Legacy single-requirement tracker rows carry `have`; multi-requirement rows carry `items`. */
function haveOf(quest: QuestView): number | undefined {
  return "have" in quest ? quest.have : undefined;
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

test("npc quest config resolves quests, effect choices and defaults while dropping unknown fields", () => {
  assert.equal(MAX_NPC_QUESTS, 4);
  assert.equal(MAX_QUEST_ID_LENGTH, 32);
  assert.equal(MAX_QUEST_TITLE_LENGTH, 60);
  assert.equal(MAX_QUEST_ITEM_LENGTH, 32);
  assert.equal(MAX_QUEST_COUNT, 1000);
  assert.equal(MAX_QUEST_REWARD_ITEMS, 8);
  assert.equal(MAX_QUEST_ENERGY_REWARD, 10000);

  const rawTree = {
    start: " greet ",
    version: 9,
    nodes: [
      {
        id: " greet ",
        text: "  Work?  ",
        choices: [
          { id: " accept ", label: " I'll help. ", next: " accepted ", acceptQuest: " turnip-run ", tone: "friendly" },
          { id: " turnin ", label: " Done. ", next: " done ", completeQuest: " turnip-run " },
          { id: " leave ", label: " Later. ", next: " farewell " },
        ],
      },
      { id: "accepted", text: "Bring turnips.", choices: [] },
      { id: "done", text: "Thanks.", choices: [] },
      { id: "farewell", text: "Bye.", choices: [] },
    ],
  };
  const rawQuests = [
    {
      id: " turnip-run ",
      title: " Turnip Run ",
      need: { item: " turnip ", count: 2, note: "ignored" },
      reward: { items: { " carrot ": 1, tomato: 2 }, energy: 3 },
      icon: "turnip",
    },
  ];
  const resolved = resolveQuestConfig([
    rawQuestNpc(rawQuests, rawTree),
    { id: "plain", name: "Plain", route: [{ x: 0, z: 0 }], dialogue: ["Hi."] },
  ]);
  const [guide, plain] = resolved.worlds[0]!.npcs;
  assert.deepEqual(guide!.quests, [
    {
      id: "turnip-run",
      title: "Turnip Run",
      need: { items: [{ item: "turnip", count: 2 }] },
      reward: { items: { carrot: 1, tomato: 2 }, energy: 3 },
      repeatable: false,
      timeLimitSeconds: null,
    },
  ]);
  assert.deepEqual(Object.keys(guide!.quests![0]!), [
    "id",
    "title",
    "need",
    "reward",
    "repeatable",
    "timeLimitSeconds",
  ]);
  assert.deepEqual(Object.keys(guide!.quests![0]!.need), ["items"]);
  assert.deepEqual(Object.keys(guide!.quests![0]!.need.items[0]!), ["item", "count"]);
  assert.deepEqual(Object.keys(guide!.quests![0]!.reward), ["items", "energy"]);
  assert.equal("icon" in guide!.quests![0]!, false);
  assert.equal("note" in guide!.quests![0]!.need, false);

  const choices = guide!.dialogueTree!.nodes[0]!.choices;
  assert.deepEqual(choices[0], { id: "accept", label: "I'll help.", next: "accepted", acceptQuest: "turnip-run" });
  assert.deepEqual(choices[1], { id: "turnin", label: "Done.", next: "done", completeQuest: "turnip-run" });
  assert.deepEqual(choices[2], { id: "leave", label: "Later.", next: "farewell" });
  assert.deepEqual(Object.keys(choices[2]!), ["id", "label", "next"]);
  assert.equal("acceptQuest" in choices[2]!, false);
  assert.equal("completeQuest" in choices[2]!, false);
  assert.equal("tone" in choices[0]!, false);

  assert.deepEqual(Object.keys(guide!), [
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
    "dialogueTree",
    "quests",
  ]);
  // NPCs without quests keep their exact pre-quest shape.
  assert.equal("quests" in plain!, false);
  assert.equal("dialogueTree" in plain!, false);
});

test("npc quest repeatable defaults to false, accepts true, and rejects non-boolean values with the exact error", () => {
  const defaulted = resolveQuestConfig([rawQuestNpc([rawQuest("q1")], rawQuestTree(["q1"], ["q1"]))]);
  const defaultQuest = defaulted.worlds[0]!.npcs[0]!.quests![0]!;
  assert.deepEqual(defaultQuest, {
    id: "q1",
    title: "Turnip Run",
    need: { items: [{ item: "turnip", count: 2 }] },
    reward: { items: { carrot: 1 }, energy: null },
    repeatable: false,
    timeLimitSeconds: null,
  });
  assert.deepEqual(Object.keys(defaultQuest), [
    "id",
    "title",
    "need",
    "reward",
    "repeatable",
    "timeLimitSeconds",
  ]);

  for (const value of [true, false]) {
    const resolved = resolveQuestConfig([rawQuestNpc([rawQuest("q1", { repeatable: value })])]);
    assert.equal(resolved.worlds[0]!.npcs[0]!.quests![0]!.repeatable, value, `repeatable ${value}`);
  }

  for (const [label, value] of [
    ["string true", "true"],
    ["string false", "false"],
    ["number", 1],
    ["zero", 0],
    ["null", null],
    ["array", []],
    ["object", {}],
  ] as const) {
    assertQuestRejected(
      [rawQuest("q1", { repeatable: value })],
      /world-host: npc "guide" quests\[0\]\.repeatable must be a boolean$/,
      `repeatable ${label}`,
    );
  }
});

test("npc quest rewards resolve items-only and energy-only shapes with energy defaulting to null", () => {
  const quests = [
    { id: "items-only", title: "Items", need: { item: "turnip", count: 1 }, reward: { items: { carrot: 2 } } },
    { id: "energy-only", title: "Energy", need: { item: "carrot", count: 1 }, reward: { energy: 5 } },
  ];
  const tree = {
    start: "hub",
    nodes: [
      {
        id: "hub",
        text: "Work?",
        choices: [
          { id: "a1", label: "A1.", next: "hub", acceptQuest: "items-only" },
          { id: "c1", label: "C1.", next: "hub", completeQuest: "items-only" },
          { id: "a2", label: "A2.", next: "hub", acceptQuest: "energy-only" },
          { id: "c2", label: "C2.", next: "hub", completeQuest: "energy-only" },
        ],
      },
    ],
  };
  const resolved = resolveQuestConfig([rawQuestNpc(quests, tree)]);
  const resolvedQuests = resolved.worlds[0]!.npcs[0]!.quests!;
  assert.deepEqual(resolvedQuests[0]!.reward, { items: { carrot: 2 }, energy: null });
  assert.deepEqual(resolvedQuests[1]!.reward, { items: {}, energy: 5 });
  assert.deepEqual(Object.keys(resolvedQuests[0]!.reward), ["items", "energy"]);
  assert.deepEqual(Object.keys(resolvedQuests[1]!.reward), ["items", "energy"]);
});

test("npc quests must be an array of 1..4 quest objects", () => {
  const five = Array.from({ length: 5 }, (_, index) => rawQuest(`q${index + 1}`));
  assertQuestRejected([], /world-host: npc "guide" quests must contain between 1 and 4 quests$/, "empty quests");
  assertQuestRejected(five, /world-host: npc "guide" quests must contain between 1 and 4 quests$/, "five quests");
  assertQuestRejected("nope", /world-host: npc "guide" quests must be an array when present$/, "non-array quests");
  assertQuestRejected([null], /world-host: npc "guide" quests\[0\] must be an object$/, "null quest entry");
  assertQuestRejected([7], /world-host: npc "guide" quests\[0\] must be an object$/, "number quest entry");

  // The caps themselves are accepted.
  const four = [
    rawQuest("q1"),
    rawQuest("q2"),
    rawQuest("q3"),
    rawQuest("q4"),
  ];
  // Four quests need eight effect choices; the dialogue tree cap is four per node.
  const treeForFour = {
    start: "n0",
    nodes: [
      {
        id: "n0",
        text: "Work?",
        choices: [
          { id: "a1", label: "Accept q1.", next: "n0", acceptQuest: "q1" },
          { id: "c1", label: "Complete q1.", next: "n0", completeQuest: "q1" },
          { id: "a2", label: "Accept q2.", next: "n0", acceptQuest: "q2" },
          { id: "c2", label: "Complete q2.", next: "n0", completeQuest: "q2" },
        ],
      },
      {
        id: "n1",
        text: "More?",
        choices: [
          { id: "a3", label: "Accept q3.", next: "n0", acceptQuest: "q3" },
          { id: "c3", label: "Complete q3.", next: "n0", completeQuest: "q3" },
          { id: "a4", label: "Accept q4.", next: "n0", acceptQuest: "q4" },
          { id: "c4", label: "Complete q4.", next: "n0", completeQuest: "q4" },
        ],
      },
    ],
  };
  const resolved = resolveQuestConfig([rawQuestNpc(four, treeForFour, { id: "guide" })]);
  assert.equal(resolved.worlds[0]!.npcs[0]!.quests!.length, 4);
});

test("npc quest ids, titles and need items enforce trimmed limits, types and uniqueness", () => {
  const longId = "q".repeat(MAX_QUEST_ID_LENGTH);
  const atCaps = resolveQuestConfig([
    rawQuestNpc(
      [rawQuest(longId, { title: "t".repeat(MAX_QUEST_TITLE_LENGTH), need: { item: "i".repeat(MAX_QUEST_ITEM_LENGTH), count: 1 } })],
      rawQuestTree([longId], [longId]),
    ),
  ]);
  const quest = atCaps.worlds[0]!.npcs[0]!.quests![0]!;
  assert.equal(quest.id.length, MAX_QUEST_ID_LENGTH);
  assert.equal(quest.title.length, MAX_QUEST_TITLE_LENGTH);
  assert.equal(quest.need.items[0]!.item.length, MAX_QUEST_ITEM_LENGTH);

  const trimmed = resolveQuestConfig([
    rawQuestNpc([rawQuest(" q1 ", { title: "  Title  ", need: { item: " turnip ", count: 1 } })], rawQuestTree(["q1"], ["q1"])),
  ]);
  assert.deepEqual(trimmed.worlds[0]!.npcs[0]!.quests![0], {
    id: "q1",
    title: "Title",
    need: { items: [{ item: "turnip", count: 1 }] },
    reward: { items: { carrot: 1 }, energy: null },
    repeatable: false,
    timeLimitSeconds: null,
  });

  for (const [label, value] of [
    ["missing", undefined],
    ["number", 7],
    ["empty", ""],
    ["whitespace", "   "],
  ] as const) {
    assertQuestRejected([rawQuest("q1", { id: value })], /world-host: npc "guide" quests\[0\]\.id must be a non-empty string$/, `id ${label}`);
    assertQuestRejected([rawQuest("q1", { title: value })], /world-host: npc "guide" quests\[0\]\.title must be a non-empty string$/, `title ${label}`);
    assertQuestRejected(
      [rawQuest("q1", { need: { item: value, count: 1 } })],
      /world-host: npc "guide" quests\[0\]\.need\.item must be a non-empty string$/,
      `need item ${label}`,
    );
  }
  assertQuestRejected(
    [rawQuest("q1", { id: "x".repeat(MAX_QUEST_ID_LENGTH + 1) })],
    /world-host: npc "guide" quests\[0\]\.id must be at most 32 characters$/,
    "id over cap",
  );
  assertQuestRejected(
    [rawQuest("q1", { title: "t".repeat(MAX_QUEST_TITLE_LENGTH + 1) })],
    /world-host: npc "guide" quests\[0\]\.title must be at most 60 characters$/,
    "title over cap",
  );
  assertQuestRejected(
    [rawQuest("q1", { need: { item: "i".repeat(MAX_QUEST_ITEM_LENGTH + 1), count: 1 } })],
    /world-host: npc "guide" quests\[0\]\.need\.item must be at most 32 characters$/,
    "need item over cap",
  );
  assertQuestRejected([rawQuest("q1", { need: undefined })], /world-host: npc "guide" quests\[0\]\.need must be an object$/, "missing need");
  assertQuestRejected([rawQuest("q1", { need: [] })], /world-host: npc "guide" quests\[0\]\.need must be an object$/, "array need");
  assertQuestRejected([rawQuest("q1"), rawQuest("q1")], /world-host: npc "guide" quests id "q1" is duplicated$/, "duplicate quest ids");
});

test("npc quest need counts and reward item maps are bounded, typed and non-empty", () => {
  for (const [count, label] of [
    [1, "minimum"],
    [1000, "maximum"],
  ] as const) {
    const resolved = resolveQuestConfig([rawQuestNpc([rawQuest("q1", { need: { item: "turnip", count } })])]);
    assert.equal(resolved.worlds[0]!.npcs[0]!.quests![0]!.need.items[0]!.count, count, label);
  }
  for (const count of [0, 1001, -1, 1.5, "2", null, true, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertQuestRejected(
      [rawQuest("q1", { need: { item: "turnip", count } })],
      /world-host: npc "guide" quests\[0\]\.need\.count must be an integer between 1 and 1000$/,
      `need count ${String(count)}`,
    );
  }

  assertQuestRejected([rawQuest("q1", { reward: undefined })], /world-host: npc "guide" quests\[0\]\.reward must be an object$/, "missing reward");
  assertQuestRejected([rawQuest("q1", { reward: "carrot" })], /world-host: npc "guide" quests\[0\]\.reward must be an object$/, "string reward");
  assertQuestRejected([rawQuest("q1", { reward: { items: undefined } })], /world-host: npc "guide" quests\[0\]\.reward must supply items, energy or tools$/, "empty reward");
  assertQuestRejected([rawQuest("q1", { reward: {} })], /world-host: npc "guide" quests\[0\]\.reward must supply items, energy or tools$/, "no reward fields");
  assertQuestRejected([rawQuest("q1", { reward: { items: "carrot" } })], /world-host: npc "guide" quests\[0\]\.reward\.items must be an object when present$/, "string items");
  assertQuestRejected([rawQuest("q1", { reward: { items: [] } })], /world-host: npc "guide" quests\[0\]\.reward\.items must be an object when present$/, "array items");
  assertQuestRejected(
    [rawQuest("q1", { reward: { items: {} } })],
    /world-host: npc "guide" quests\[0\]\.reward\.items must contain between 1 and 8 entries$/,
    "empty items map",
  );

  const rewardItems = (count: number) =>
    Object.fromEntries(Array.from({ length: count }, (_, index) => [`item${index}`, 1]));
  const eight = resolveQuestConfig([rawQuestNpc([rawQuest("q1", { reward: { items: rewardItems(8) } })])]);
  assert.equal(Object.keys(eight.worlds[0]!.npcs[0]!.quests![0]!.reward.items).length, 8);
  assertQuestRejected(
    [rawQuest("q1", { reward: { items: rewardItems(9) } })],
    /world-host: npc "guide" quests\[0\]\.reward\.items must contain between 1 and 8 entries$/,
    "nine reward items",
  );

  for (const value of [0, 1001, -1, 1.5, "1", null, true, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertQuestRejected(
      [rawQuest("q1", { reward: { items: { carrot: value } } })],
      /world-host: npc "guide" quests\[0\]\.reward\.items\["carrot"\] must be an integer between 1 and 1000$/,
      `reward item count ${String(value)}`,
    );
  }
  assertQuestRejected(
    [rawQuest("q1", { reward: { items: { "  ": 1 } } })],
    /world-host: npc "guide" quests\[0\]\.reward\.items key must be a non-empty string$/,
    "empty reward item key",
  );
  assertQuestRejected(
    [rawQuest("q1", { reward: { items: { ["k".repeat(MAX_QUEST_ITEM_LENGTH + 1)]: 1 } } })],
    /world-host: npc "guide" quests\[0\]\.reward\.items key must be at most 32 characters$/,
    "long reward item key",
  );
  assertQuestRejected(
    [rawQuest("q1", { reward: { items: { " turnip ": 1, turnip: 2 } } })],
    /world-host: npc "guide" quests\[0\]\.reward\.items key "turnip" is duplicated$/,
    "duplicate trimmed reward item keys",
  );
});

test("npc quest needs accept legacy item/count and multi-item maps, normalizing both to an ordered items array", () => {
  assert.equal(MAX_QUEST_NEED_ITEMS, 4);
  const resolveNeed = (need: unknown) =>
    resolveQuestConfig([rawQuestNpc([rawQuest("q1", { need })])]).worlds[0]!.npcs[0]!.quests![0]!.need;

  // The legacy single-stack form becomes a one-entry array and keeps its
  // existing trimming, count validation and unknown-field dropping.
  const legacy = resolveNeed({ item: " turnip ", count: 2, note: "ignored" });
  assert.deepEqual(legacy, { items: [{ item: "turnip", count: 2 }] });
  assert.deepEqual(Object.keys(legacy), ["items"]);
  assert.deepEqual(Object.keys(legacy.items[0]!), ["item", "count"]);
  assert.equal("item" in legacy, false);
  assert.equal("count" in legacy, false);
  assert.equal("note" in legacy, false);

  // The new form accepts one, two and the maximum of four entries. Its map
  // order is preserved and unknown need fields are dropped.
  assert.deepEqual(resolveNeed({ items: { " turnip ": 1 }, extra: "ignored" }), {
    items: [{ item: "turnip", count: 1 }],
  });
  assert.deepEqual(resolveNeed({ items: { turnip: 2, carrot: 1 } }), {
    items: [
      { item: "turnip", count: 2 },
      { item: "carrot", count: 1 },
    ],
  });
  const four = resolveNeed({ items: { turnip: 1, carrot: 2, tomato: 3, potato: 4 } });
  assert.equal(four.items.length, MAX_QUEST_NEED_ITEMS);
  assert.deepEqual(
    four.items.map(({ item, count }) => [item, count]),
    [
      ["turnip", 1],
      ["carrot", 2],
      ["tomato", 3],
      ["potato", 4],
    ],
  );

  // Keys are trimmed and remain distinct after trimming.
  assert.deepEqual(resolveNeed({ items: { " turnip ": 2, " carrot ": 1 } }), {
    items: [
      { item: "turnip", count: 2 },
      { item: "carrot", count: 1 },
    ],
  });

  // Key length and count caps are accepted at their bounds.
  assert.deepEqual(resolveNeed({ items: { ["k".repeat(MAX_QUEST_ITEM_LENGTH)]: MAX_QUEST_COUNT } }), {
    items: [{ item: "k".repeat(MAX_QUEST_ITEM_LENGTH), count: MAX_QUEST_COUNT }],
  });
});

test("npc quest need shapes reject both forms, malformed maps and bad counts with exact errors", () => {
  const rejected = (need: unknown, pattern: RegExp, message: string): void =>
    assertQuestRejected([rawQuest("q1", { need })], pattern, message);

  for (const need of ["turnip", 7, true, null, []]) {
    rejected(need, /world-host: npc "guide" quests\[0\]\.need must be an object$/, `need ${JSON.stringify(need)}`);
  }
  // Neither form: no item/count and no items map.
  for (const [label, need] of [
    ["empty need", {}],
    ["unknown only", { note: "ignored" }],
    ["undefined items", { items: undefined }],
  ] as const) {
    rejected(
      need,
      /world-host: npc "guide" quests\[0\]\.need must supply item\/count or items$/,
      label,
    );
  }
  // Both forms: items may not be combined with item and/or count.
  for (const [label, need] of [
    ["items plus both", { item: "turnip", count: 1, items: { turnip: 1 } }],
    ["items plus item", { item: "turnip", items: { turnip: 1 } }],
    ["items plus count", { count: 1, items: { turnip: 1 } }],
  ] as const) {
    rejected(
      need,
      /world-host: npc "guide" quests\[0\]\.need must not combine item\/count with items$/,
      label,
    );
  }

  for (const items of ["turnip", 7, true, null, []]) {
    rejected(
      { items },
      /world-host: npc "guide" quests\[0\]\.need\.items must be an object$/,
      `items ${JSON.stringify(items)}`,
    );
  }
  const stacks = (count: number) =>
    Object.fromEntries(Array.from({ length: count }, (_, index) => [`item${index}`, 1]));
  for (const [label, items] of [
    ["empty items", {}],
    ["five items", stacks(5)],
  ] as const) {
    rejected(
      { items },
      /world-host: npc "guide" quests\[0\]\.need\.items must contain between 1 and 4 entries$/,
      label,
    );
  }

  for (const key of ["", "   "]) {
    rejected(
      { items: { [key]: 1 } },
      /world-host: npc "guide" quests\[0\]\.need\.items key must be a non-empty string$/,
      `empty items key ${JSON.stringify(key)}`,
    );
  }
  rejected(
    { items: { ["k".repeat(MAX_QUEST_ITEM_LENGTH + 1)]: 1 } },
    /world-host: npc "guide" quests\[0\]\.need\.items key must be at most 32 characters$/,
    "long items key",
  );
  rejected(
    { items: { " turnip ": 1, turnip: 2 } },
    /world-host: npc "guide" quests\[0\]\.need\.items key "turnip" is duplicated$/,
    "duplicate trimmed items keys",
  );

  for (const count of [0, 1001, -1, 1.5, "2", null, true, Number.NaN, Number.POSITIVE_INFINITY]) {
    rejected(
      { items: { turnip: count } },
      /world-host: npc "guide" quests\[0\]\.need\.items\["turnip"\] must be an integer between 1 and 1000$/,
      `items count ${String(count)}`,
    );
  }

  // The legacy form keeps its exact errors.
  rejected(
    { item: "   ", count: 1 },
    /world-host: npc "guide" quests\[0\]\.need\.item must be a non-empty string$/,
    "legacy blank item",
  );
  rejected(
    { item: "turnip", count: 0 },
    /world-host: npc "guide" quests\[0\]\.need\.count must be an integer between 1 and 1000$/,
    "legacy bad count",
  );
  rejected(
    { count: 1 },
    /world-host: npc "guide" quests\[0\]\.need\.item must be a non-empty string$/,
    "legacy missing item",
  );
  rejected(
    { item: "turnip" },
    /world-host: npc "guide" quests\[0\]\.need\.count must be an integer between 1 and 1000$/,
    "legacy missing count",
  );
});

test("npc quest energy rewards are bounded and allowed only when Garden energy is configured", () => {
  const rewardWith = (reward: unknown) =>
    resolveQuestConfig([rawQuestNpc([rawQuest("q1", { reward })], rawQuestTree(["q1"], ["q1"]))]);

  for (const energy of [1, 1.5, 10000]) {
    assert.equal(rewardWith({ energy }).worlds[0]!.npcs[0]!.quests![0]!.reward.energy, energy, `energy ${energy}`);
  }
  assert.deepEqual(rewardWith({ energy: 1 }).worlds[0]!.npcs[0]!.quests![0]!.reward, { items: {}, energy: 1 });
  assert.equal(rewardWith({ items: { carrot: 1 }, energy: 2 }).worlds[0]!.npcs[0]!.quests![0]!.reward.energy, 2);

  for (const energy of [0, -1, 10001, "3", null, true, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertQuestRejected(
      [rawQuest("q1", { reward: { energy } })],
      /world-host: npc "guide" quests\[0\]\.reward\.energy must be a finite number greater than 0 and at most 10000$/,
      `energy ${String(energy)}`,
    );
  }

  // No Garden energy on a plaza world: even a well-formed energy reward fails startup.
  assertQuestRejected(
    [rawQuest("q1", { reward: { energy: 3 } })],
    /world-host: npc "guide" quests\[0\]\.reward\.energy is only allowed when the world's Garden enables energy$/,
    "plaza energy reward",
    { withEnergy: false },
  );
  assertQuestRejected(
    [rawQuest("q1", { reward: { items: { carrot: 1 }, energy: 3 } })],
    /world-host: npc "guide" quests\[0\]\.reward\.energy is only allowed when the world's Garden enables energy$/,
    "plaza mixed reward",
    { withEnergy: false },
  );

  // A Garden world with `energy` omitted is not energy-enabled either.
  assert.throws(
    () =>
      resolveQuestHost([
        {
          worldId: "garden",
          name: "Garden",
          kind: "garden",
          garden: { growSeconds: 0 },
          npcs: [rawQuestNpc([rawQuest("q1", { reward: { energy: 3 } })]) as unknown as NpcDefinition],
        },
      ]),
    /world-host: npc "guide" quests\[0\]\.reward\.energy is only allowed when the world's Garden enables energy$/,
    "garden without energy config",
  );
});

test("npc quests require a dialogue tree, existing quest references and full accept/complete coverage", () => {
  // quests without a dialogueTree on the same NPC
  assert.throws(
    () =>
      resolveQuestConfig([
        { id: "guide", name: "Guide", route: [{ x: 0, z: 0 }], quests: [rawQuest("q1")] },
      ]),
    /world-host: npc "guide" quests require a dialogueTree on the same NPC$/,
    "quests without a dialogue tree",
  );

  assertQuestRejected(
    [rawQuest("q1")],
    /world-host: npc "guide" quests dialogueTree\.nodes\[0\]\.choices\[0\]\.acceptQuest must name a quest on this NPC, got "ghost"$/,
    "unknown accept reference",
    { tree: rawQuestTree(["ghost"], ["q1"]) },
  );
  assertQuestRejected(
    [rawQuest("q1")],
    /world-host: npc "guide" quests dialogueTree\.nodes\[0\]\.choices\[1\]\.completeQuest must name a quest on this NPC, got "ghost"$/,
    "unknown complete reference",
    { tree: rawQuestTree(["q1"], ["ghost"]) },
  );

  // The same effect reference on an NPC that configures no quests also fails.
  assert.throws(
    () =>
      resolveQuestConfig([
        { id: "guide", name: "Guide", route: [{ x: 0, z: 0 }], dialogueTree: rawQuestTree(["q1"], ["q1"]) },
      ]),
    /world-host: npc "guide" quests dialogueTree\.nodes\[0\]\.choices\[0\]\.acceptQuest must name a quest on this NPC, got "q1"$/,
    "effect without quest config",
  );

  // Empty, whitespace, non-string and null effect values fail with the choice path.
  const badEffectTree = (field: "acceptQuest" | "completeQuest", value: unknown) => ({
    start: "hub",
    nodes: [
      {
        id: "hub",
        text: "Work?",
        choices: [
          { id: "accept", label: "Accept.", next: "hub", acceptQuest: "q1" },
          { id: "complete", label: "Complete.", next: "hub", completeQuest: "q1" },
          { id: "bad", label: "Bad.", next: "hub", [field]: value },
        ],
      },
    ],
  });
  for (const value of ["", "   ", 7, true, null, {}, ["q1"]]) {
    for (const field of ["acceptQuest", "completeQuest"] as const) {
      assertQuestRejected(
        [rawQuest("q1")],
        new RegExp(
          `world-host: npc "guide" quests dialogueTree\\.nodes\\[0\\]\\.choices\\[2\\]\\.${field} must be a non-empty string$`,
        ),
        `${field} ${JSON.stringify(value)}`,
        { tree: badEffectTree(field, value) },
      );
    }
  }

  // At most one of acceptQuest/completeQuest per choice.
  assertQuestRejected(
    [rawQuest("q1")],
    /world-host: npc "guide" quests dialogueTree\.nodes\[0\]\.choices\[0\] cannot set both acceptQuest and completeQuest$/,
    "both effects on one choice",
    {
      tree: {
        start: "hub",
        nodes: [
          {
            id: "hub",
            text: "Work?",
            choices: [{ id: "both", label: "Both.", next: "hub", acceptQuest: "q1", completeQuest: "q1" }],
          },
        ],
      },
    },
  );

  // Every quest needs at least one accept choice and at least one complete choice.
  assertQuestRejected(
    [rawQuest("q1")],
    /world-host: npc "guide" quests quest "q1" is not accepted by any dialogueTree choice$/,
    "quest missing an accept choice",
    { tree: rawQuestTree([], ["q1"]) },
  );
  assertQuestRejected(
    [rawQuest("q1")],
    /world-host: npc "guide" quests quest "q1" is not completed by any dialogueTree choice$/,
    "quest missing a complete choice",
    { tree: rawQuestTree(["q1"], []) },
  );

  // Repeated references and cycles are allowed.
  const cyclic = {
    start: "hub",
    nodes: [
      {
        id: "hub",
        text: "Work?",
        choices: [
          { id: "a1", label: "Accept 1.", next: "loop", acceptQuest: "q1" },
          { id: "a2", label: "Accept 2.", next: "hub", acceptQuest: "q1" },
          { id: "c1", label: "Complete 1.", next: "hub", completeQuest: "q1" },
          { id: "c2", label: "Complete 2.", next: "loop", completeQuest: "q1" },
        ],
      },
      { id: "loop", text: "Back.", choices: [{ id: "back", label: "Back.", next: "hub" }] },
    ],
  };
  const resolved = resolveQuestConfig([rawQuestNpc([rawQuest("q1")], cyclic)]);
  const choices = resolved.worlds[0]!.npcs[0]!.dialogueTree!.nodes[0]!.choices;
  assert.equal(choices.filter((choice) => choice.acceptQuest === "q1").length, 2);
  assert.equal(choices.filter((choice) => choice.completeQuest === "q1").length, 2);
});

// ---------------------------------------------------------------------------
// Player state and persistence
// ---------------------------------------------------------------------------

test("old saves without quests load unchanged and quest maps are created lazily with null prototypes", () => {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  const player = ensureStoredPlayer(state, OWNER, "Owner", 100);
  assert.equal(validateWorldSave(state), true);
  assert.equal(validateWorldSave(JSON.parse(JSON.stringify(state))), true);
  assert.equal(Object.hasOwn(player, "quests"), false);
  assert.deepEqual(softStateOf(player), { displayName: "Owner" });

  const quests = ensureStoredQuests(player);
  assert.equal(Object.getPrototypeOf(quests), null, "outer quest map is null-prototype");
  assert.deepEqual(Object.entries(quests), []);
  setStoredQuestStatus(player, "guide", "turnip-run", "active");
  assert.equal(Object.getPrototypeOf(player.quests), null);
  assert.equal(Object.getPrototypeOf(player.quests!.guide), null, "inner NPC quest map is null-prototype");
  assert.deepEqual(plain(player.quests), { guide: { "turnip-run": "active" } });
  assert.equal(validateWorldSave(state), true);
  assert.equal(validateWorldSave(JSON.parse(JSON.stringify(state))), true);
  // Quest progress is host-local and never leaks into the portable soft view.
  assert.deepEqual(softStateOf(player), { displayName: "Owner" });
});

test("validateWorldSave accepts optional quest progress and rejects malformed maps and statuses", () => {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  const player = ensureStoredPlayer(state, OWNER, "Owner", 100);
  assert.equal(validateWorldSave(state), true, "old saves without quests");

  for (const [label, quests] of [
    ["empty map", {}],
    ["empty npc map", { guide: {} }],
    ["active", { guide: { "turnip-run": "active" } }],
    ["done", { guide: { "turnip-run": "done" } }],
    ["several npcs", { guide: { a: "active" }, oracle: { b: "done", c: "active" } }],
  ] as const) {
    player.quests = quests as typeof player.quests;
    assert.equal(validateWorldSave(state), true, label);
  }

  const invalid: Array<[string, unknown]> = [
    ["quests string", "quests"],
    ["quests array", []],
    ["quests null", null],
    ["quests number", 3],
    ["nested string", { guide: "active" }],
    ["nested array", { guide: ["turnip-run"] }],
    ["nested null", { guide: null }],
    ["nested number", { guide: 4 }],
    ["status pending", { guide: { "turnip-run": "pending" } }],
    ["status uppercase", { guide: { "turnip-run": "ACTIVE" } }],
    ["status null", { guide: { "turnip-run": null } }],
    ["status boolean", { guide: { "turnip-run": true } }],
    ["status number", { guide: { "turnip-run": 1 } }],
    ["empty npc id", { "": { "turnip-run": "active" } }],
    ["empty quest id", { guide: { "": "active" } }],
  ];
  for (const [label, quests] of invalid) {
    const candidate = structuredClone(state);
    (candidate.players[OWNER] as { quests?: unknown }).quests = quests;
    assert.equal(validateWorldSave(candidate), false, label);
  }
});

test("quest progress persists in the world save across flush and restart, including completion", async () => {
  const clock = makeClock();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-quests-persist-"));
  try {
    let runtime = await openRuntime(dataDir, questWorld(), clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
      clock.advance(250);
      const accepted = await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock);
      assert.equal(accepted.ok, true);
      await runtime.flush();
      assert.deepEqual(plain(runtime.state.players[PLAYER_A]!.quests), { guide: { "turnip-run": "active" } });
    } finally {
      await runtime.dispose();
    }

    // First restart: the active quest survives and is still tracked.
    runtime = await openRuntime(dataDir, questWorld(), clock);
    try {
      assert.equal(validateWorldSave(runtime.state), true);
      assert.deepEqual(plain(runtime.state.players[PLAYER_A]!.quests), { guide: { "turnip-run": "active" } });
      const a = new MockTransport();
      await join(runtime, "sA-2", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.deepEqual(
        a.latestInterest().self.quests?.map((quest) => [quest.questId, quest.status]),
        [["turnip-run", "active"]],
      );

      // Complete it after the restart, then flush again.
      await talkAs(runtime, "sA-2", PLAYER_A, "guide", clock);
      clock.advance(250);
      runtime.state.players[PLAYER_A]!.inventory.turnip = 2;
      const completed = await talkChoiceAs(runtime, "sA-2", PLAYER_A, "guide", "turnin", clock);
      assert.equal(completed.ok, true);
      await runtime.flush();
      assert.deepEqual(plain(runtime.state.players[PLAYER_A]!.quests), { guide: { "turnip-run": "done" } });
    } finally {
      await runtime.dispose();
    }

    // Second restart: completion persisted too.
    runtime = await openRuntime(dataDir, questWorld(), clock);
    try {
      assert.equal(validateWorldSave(runtime.state), true);
      assert.deepEqual(plain(runtime.state.players[PLAYER_A]!.quests), { guide: { "turnip-run": "done" } });
      const a = new MockTransport();
      await join(runtime, "sA-3", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.deepEqual(
        a.latestInterest().self.quests?.map((quest) => [quest.questId, quest.status]),
        [["turnip-run", "done"]],
      );
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("multi-item quest status persists in the unchanged status map across a restart", async () => {
  const multi: NpcQuestDefinition = {
    id: "basket",
    title: "Basket",
    need: { items: { carrot: 2, turnip: 1 } },
    reward: { items: { tomato: 1 } },
  };
  const world = questWorld([simpleQuestNpc("guide", "Guide", [multi])]);
  const clock = makeClock();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-quests-multi-persist-"));
  try {
    let runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
      clock.advance(250);
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept-0", clock);
      clock.advance(250);
      runtime.state.players[PLAYER_A]!.inventory = { carrot: 2, turnip: 1 };
      const done = await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "complete-0", clock);
      assert.equal(done.ok, true);
      await runtime.flush();
    } finally {
      await runtime.dispose();
    }

    runtime = await openRuntime(dataDir, world, clock);
    try {
      assert.equal(validateWorldSave(runtime.state), true);
      assert.deepEqual(plain(runtime.state.players[PLAYER_A]!.quests), { guide: { basket: "done" } });
      assert.deepEqual(runtime.state.players[PLAYER_A]!.inventory, { tomato: 1 });
      const a = new MockTransport();
      await join(runtime, "sA-2", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.deepEqual(a.latestInterest().self.quests, [
        {
          npcId: "guide",
          npcName: "Guide",
          questId: "basket",
          title: "Basket",
          items: [
            { item: "carrot", count: 2, have: 0 },
            { item: "turnip", count: 1, have: 0 },
          ],
          status: "done",
          reward: { items: { tomato: 1 }, energy: null },
        },
      ]);
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a repeatable quest's status map persists across save/restart without adding save fields", async () => {
  const quest: NpcQuestDefinition = {
    id: "basket",
    title: "Basket",
    need: { item: "turnip", count: 1 },
    reward: { items: { carrot: 1 } },
    repeatable: true,
  };
  const world = questWorld([simpleQuestNpc("guide", "Guide", [quest])]);
  const clock = makeClock();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-quests-repeat-persist-"));
  try {
    let runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      const player = runtime.state.players[PLAYER_A]!;
      await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
      clock.advance(250);
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept-0", clock);
      player.inventory = { turnip: 1 };
      clock.advance(250);
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "complete-0", clock);
      assert.equal(player.quests!.guide!.basket, "done");
      clock.advance(250);
      const reactivated = successResultOf(
        await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept-0", clock),
      ) as Record<string, unknown>;
      assert.deepEqual(reactivated.quest, { npcId: "guide", questId: "basket", status: "accepted" });
      assert.equal(player.quests!.guide!.basket, "active");
      await runtime.flush();

      // The save carries only the existing status map: no repeatable marker,
      // completion counter or any other new player field.
      const saved = JSON.parse(await readFile(runtime.storePath, "utf8")) as {
        players: Record<string, Record<string, unknown>>;
      };
      assert.equal(validateWorldSave(saved), true);
      const savedPlayer = saved.players[PLAYER_A]!;
      assert.deepEqual(plain(savedPlayer.quests), { guide: { basket: "active" } });
      assert.equal("repeatable" in savedPlayer, false);
      assert.equal(JSON.stringify(savedPlayer).includes("repeatable"), false);
      assert.deepEqual(
        Object.keys(savedPlayer).filter((key) => /repeat|completion|counter/i.test(key)),
        [],
      );
    } finally {
      await runtime.dispose();
    }

    // First restart: the re-accepted status and the repeatable tracker marker
    // survive, and completing again writes only `done` to the same map.
    runtime = await openRuntime(dataDir, world, clock);
    try {
      assert.equal(validateWorldSave(runtime.state), true);
      assert.deepEqual(plain(runtime.state.players[PLAYER_A]!.quests), { guide: { basket: "active" } });
      const a = new MockTransport();
      await join(runtime, "sA-2", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.deepEqual(
        a.latestInterest().self.quests?.map((row) => [row.questId, row.status, row.repeatable]),
        [["basket", "active", true]],
      );
      const player = runtime.state.players[PLAYER_A]!;
      await talkAs(runtime, "sA-2", PLAYER_A, "guide", clock);
      clock.advance(250);
      player.inventory.turnip = 1;
      assert.equal(
        (await talkChoiceAs(runtime, "sA-2", PLAYER_A, "guide", "complete-0", clock)).ok,
        true,
      );
      assert.equal(player.quests!.guide!.basket, "done");
      await runtime.flush();
      const saved = JSON.parse(await readFile(runtime.storePath, "utf8")) as {
        players: Record<string, Record<string, unknown>>;
      };
      assert.deepEqual(plain(saved.players[PLAYER_A]!.quests), { guide: { basket: "done" } });
      assert.equal(JSON.stringify(saved.players[PLAYER_A]).includes("repeatable"), false);
    } finally {
      await runtime.dispose();
    }

    // Second restart: the persisted `done` status can still be re-accepted.
    runtime = await openRuntime(dataDir, world, clock);
    try {
      assert.equal(validateWorldSave(runtime.state), true);
      assert.deepEqual(plain(runtime.state.players[PLAYER_A]!.quests), { guide: { basket: "done" } });
      const a = new MockTransport();
      await join(runtime, "sA-3", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.deepEqual(
        a.latestInterest().self.quests?.map((row) => [row.questId, row.status, row.repeatable]),
        [["basket", "done", true]],
      );
      await talkAs(runtime, "sA-3", PLAYER_A, "guide", clock);
      clock.advance(250);
      const reactivated = successResultOf(
        await talkChoiceAs(runtime, "sA-3", PLAYER_A, "guide", "accept-0", clock),
      ) as Record<string, unknown>;
      assert.deepEqual(reactivated.quest, { npcId: "guide", questId: "basket", status: "accepted" });
      assert.equal(runtime.state.players[PLAYER_A]!.quests!.guide!.basket, "active");
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("soft exports and imports neither carry nor clear quest progress", async () => {
  const world = questWorld();
  const source = await makeRuntime("export-source", world);
  const target = await makeRuntime("export-target", world);
  const fresh = await makeRuntime("export-fresh", world);
  try {
    const a = new MockTransport();
    await join(source.runtime, "sA", a, PLAYER_A_KEYS, source.clock, "Ada");
    await talkAs(source.runtime, "sA", PLAYER_A, "guide", source.clock);
    source.clock.advance(250);
    await talkChoiceAs(source.runtime, "sA", PLAYER_A, "guide", "accept", source.clock);
    source.runtime.state.players[PLAYER_A]!.inventory = { turnip: 1 };

    const envelope = source.runtime.createPlayerExport(PLAYER_A);
    const keys = envelope.payload.entries.map((entry) => entry.key);
    assert.deepEqual(keys.sort(), ["displayName", "inventory.turnip"]);
    assert.equal(keys.some((key) => /quest/i.test(key)), false, "exports never include quest progress");
    assert.equal(
      JSON.stringify(envelope).includes("turnip-run"),
      false,
      "the export payload never mentions a quest id",
    );
    const soft = softStateOf(source.runtime.state.players[PLAYER_A]!);
    assert.equal(Object.keys(soft).some((key) => /quest/i.test(key)), false);

    // Merge into a target that already has its own quest progress: quests must survive.
    const targetPlayer = ensureStoredPlayer(target.runtime.state, PLAYER_A, "Ada", 100);
    setStoredQuestStatus(targetPlayer, "guide", "turnip-run", "done");
    // The source clock advanced past the target's while accepting; give the imports a later "now".
    target.clock.advance(1000);
    fresh.clock.advance(1000);
    const merged = target.runtime.importSoft({
      envelope,
      mode: "merge",
      sourceManifest: source.runtime.manifest,
      now: target.clock.seconds(),
    });
    assert.equal(merged.ok, true, JSON.stringify(merged));
    assert.deepEqual(plain(target.runtime.state.players[PLAYER_A]!.quests), { guide: { "turnip-run": "done" } });
    assert.equal(target.runtime.state.players[PLAYER_A]!.inventory.turnip, 1);

    // A fresh character import creates no quest map at all.
    const freshEnvelope = source.runtime.createPlayerExport(PLAYER_A);
    const created = fresh.runtime.importSoft({
      envelope: freshEnvelope,
      mode: "new-character",
      sourceManifest: source.runtime.manifest,
      now: fresh.clock.seconds(),
    });
    assert.equal(created.ok, true);
    assert.equal(Object.hasOwn(fresh.runtime.state.players[PLAYER_A]!, "quests"), false);
  } finally {
    await source.runtime.dispose();
    await target.runtime.dispose();
    await fresh.runtime.dispose();
    await rm(source.dataDir, { recursive: true, force: true });
    await rm(target.dataDir, { recursive: true, force: true });
    await rm(fresh.dataDir, { recursive: true, force: true });
  }
});

test("multi-item repeatable quest needs stay host-local: saves, exports/imports, manifests and /worlds are unchanged", async () => {
  const multi: NpcQuestDefinition = {
    id: "basket",
    title: "Basket",
    need: { items: { carrot: 2, turnip: 1 } },
    reward: { items: { tomato: 1 } },
    repeatable: true,
  };
  const multiWorld = questWorld([simpleQuestNpc("guide", "Guide", [multi])]);
  const withoutQuestsWorld = questWorld([guideNpc({ dialogueTree: PLAIN_TREE, quests: undefined })]);

  // The signed manifest never carries quest needs, reward items or ids.
  const withMultiConfig = resolveQuestHost([multiWorld]);
  const withoutQuestsConfig = resolveQuestHost([withoutQuestsWorld]);
  const withMultiManifest = manifestForWorld(withMultiConfig, withMultiConfig.worlds[0]!, 1_700_000_000);
  const withoutQuestsManifest = manifestForWorld(withoutQuestsConfig, withoutQuestsConfig.worlds[0]!, 1_700_000_000);
  assert.deepEqual(withMultiManifest.gameplay, withoutQuestsManifest.gameplay);
  assert.deepEqual({ ...withMultiManifest, signature: "" }, { ...withoutQuestsManifest, signature: "" });
  const manifestJson = JSON.stringify(withMultiManifest);
  for (const marker of ["basket", "carrot", "turnip", '"quests"', '"need"', '"repeatable"']) {
    assert.equal(manifestJson.includes(marker), false, `the signed manifest never carries ${marker}`);
  }

  const source = await makeRuntime("multi-compat-source", multiWorld);
  try {
    const a = new MockTransport();
    await join(source.runtime, "sA", a, PLAYER_A_KEYS, source.clock, "Ada");
    await talkAs(source.runtime, "sA", PLAYER_A, "guide", source.clock);
    source.clock.advance(250);
    await talkChoiceAs(source.runtime, "sA", PLAYER_A, "guide", "accept-0", source.clock);
    source.runtime.state.players[PLAYER_A]!.inventory = { carrot: 2, turnip: 1 };

    // Saves keep only the existing status map; no need or item-list data is added.
    await source.runtime.flush();
    const saved = JSON.parse(await readFile(source.runtime.storePath, "utf8")) as {
      players: Record<string, Record<string, unknown>>;
    };
    assert.equal(validateWorldSave(saved), true);
    assert.deepEqual(plain(saved.players[PLAYER_A]!.quests), { guide: { basket: "active" } });
    assert.equal("need" in saved.players[PLAYER_A]!, false);
    assert.equal("needs" in saved.players[PLAYER_A]!, false);
    assert.equal("questNeeds" in saved.players[PLAYER_A]!, false);
    assert.equal("repeatable" in saved.players[PLAYER_A]!, false);
    assert.equal(JSON.stringify(saved.players[PLAYER_A]).includes("repeatable"), false);

    // Soft exports carry inventory but never the need or quest progress.
    const envelope = source.runtime.createPlayerExport(PLAYER_A);
    const keys = envelope.payload.entries.map((entry) => entry.key).sort();
    assert.deepEqual(keys, ["displayName", "inventory.carrot", "inventory.turnip"]);
    const exportJson = JSON.stringify(envelope);
    for (const marker of ["basket", '"quests"', '"need"', '"items"', "repeatable"]) {
      assert.equal(exportJson.includes(marker), false, `the export payload never mentions ${marker}`);
    }
    const soft = softStateOf(source.runtime.state.players[PLAYER_A]!);
    assert.equal(Object.keys(soft).some((key) => /quest|need|repeat/i.test(key)), false);

    // Importing into a player with this multi quest done leaves the status map
    // alone while still merging the soft inventory.
    const target = await makeRuntime("multi-compat-target", multiWorld);
    try {
      const targetPlayer = ensureStoredPlayer(target.runtime.state, PLAYER_A, "Ada", 100);
      setStoredQuestStatus(targetPlayer, "guide", "basket", "done");
      target.clock.advance(1000);
      const merged = target.runtime.importSoft({
        envelope,
        mode: "merge",
        sourceManifest: source.runtime.manifest,
        now: target.clock.seconds(),
      });
      assert.equal(merged.ok, true, JSON.stringify(merged));
      assert.deepEqual(plain(target.runtime.state.players[PLAYER_A]!.quests), { guide: { basket: "done" } });
      assert.deepEqual(target.runtime.state.players[PLAYER_A]!.inventory, { carrot: 2, turnip: 1 });
    } finally {
      await target.runtime.dispose();
      await rm(target.dataDir, { recursive: true, force: true });
    }
  } finally {
    await source.runtime.dispose();
    await rm(source.dataDir, { recursive: true, force: true });
  }

  // `/worlds` does not advertise quests, needs or their item maps.
  const hostDataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-quests-multi-worlds-"));
  const port = await freePort();
  const host = await createWorldHost({
    serverId: "npc-quests-multi-worlds",
    url: `http://127.0.0.1:${port}`,
    dataDir: hostDataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-quests-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [multiWorld],
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = await response.text();
    for (const marker of ["basket", '"quests"', '"need"', '"items"', "repeatable"]) {
      assert.equal(body.includes(marker), false, `/worlds exposes no ${marker}`);
    }
  } finally {
    await host.shutdown();
    await rm(hostDataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Runtime: accepting, completing and tracker
// ---------------------------------------------------------------------------

test("accepting a quest via a choice updates state and interest, clears the terminal node, and emits npc:talk then quest", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("accept", questWorld());
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");

    const at0 = clock.seconds();
    assert.deepEqual(successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: GREET_TEXT,
      nodeId: "greet",
      choices: GREET_CHOICES,
      at: at0,
    });
    clock.advance(250);
    const at1 = clock.seconds();
    const accepted = await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock);
    assert.deepEqual(successResultOf(accepted), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: ACCEPTED_TEXT,
      nodeId: "accepted",
      choices: [],
      quest: { npcId: "guide", questId: "turnip-run", status: "accepted" },
      at: at1,
    });
    assert.deepEqual(plain(runtime.state.players[PLAYER_A]!.quests), { guide: { "turnip-run": "active" } });
    assert.equal(Object.hasOwn(runtime.state.players[PLAYER_B]!, "quests"), false);

    const expectedQuestEvent = {
      type: "quest",
      data: {
        from: PLAYER_A,
        name: "Ada",
        npcId: "guide",
        questId: "turnip-run",
        title: "Turnip Run",
        status: "accepted",
        at: at1,
      },
    };
    for (const transport of [a, b]) {
      // Within the terminal-targeting accept command the order is npc:talk, quest, then the generic player:action.
      assert.deepEqual(
        transport.events().slice(-3).map((event) => event.type),
        ["npc:talk", "quest", "player:action"],
      );
      assert.deepEqual(transport.events("quest"), [expectedQuestEvent]);
      const talks = transport.events("npc:talk");
      assert.deepEqual(talks[talks.length - 1]!.data.choices, []);
      assert.equal(talks[talks.length - 1]!.data.nodeId, "accepted");
    }

    // The reply targets a terminal node: active node state is cleared, so a later choice is refused.
    clock.advance(250);
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "turnin", clock)), UNKNOWN_CHOICE);
    assert.equal(a.countEvents("npc:talk"), 2);
    assert.equal(a.countEvents("quest"), 1);

    // Interest shows the active quest; `have` is capped at the required count.
    runtime.tick(100);
    const expectedView: QuestView = {
      npcId: "guide",
      npcName: "Guide",
      questId: "turnip-run",
      title: "Turnip Run",
      item: "turnip",
      count: 2,
      have: 0,
      status: "active",
      reward: { items: { carrot: 1, tomato: 2 }, energy: 3 },
    };
    assert.deepEqual(a.latestInterest().self.quests, [expectedView]);
    assert.deepEqual(b.latestInterest().self.quests, [], "a player with no stored progress gets an empty tracker");

    runtime.state.players[PLAYER_A]!.inventory.turnip = 5;
    runtime.tick(100);
    assert.equal(haveOf(a.latestInterest().self.quests![0]!), 2, "have is capped at count");
    assert.deepEqual(Object.keys(a.latestInterest().self.quests![0]!), [
      "npcId",
      "npcName",
      "questId",
      "title",
      "item",
      "count",
      "have",
      "status",
      "reward",
    ]);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("accepting a quest is idempotent and never resets active or done progress", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("idempotent", questWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");

    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    const first = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(first.quest, { npcId: "guide", questId: "turnip-run", status: "accepted" });
    assert.equal(a.countEvents("quest"), 1);

    // Same quest accepted again while active: the reply advances, but no
    // quest event, result marker or state reset is produced.
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    const again = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock)) as Record<
      string,
      unknown
    >;
    assert.equal("quest" in again, false);
    assert.equal(again.nodeId, "accepted");
    assert.equal(a.countEvents("quest"), 1);
    assert.equal(runtime.state.players[PLAYER_A]!.quests!.guide!["turnip-run"], "active");

    // Complete it, then accept yet again: a done quest stays done.
    runtime.state.players[PLAYER_A]!.inventory.turnip = 2;
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    const completed = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "turnin", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(completed.quest, { npcId: "guide", questId: "turnip-run", status: "completed" });
    assert.equal(a.countEvents("quest"), 2);

    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    const afterDone = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock),
    ) as Record<string, unknown>;
    assert.equal("quest" in afterDone, false);
    assert.equal(afterDone.nodeId, "accepted");
    assert.equal(runtime.state.players[PLAYER_A]!.quests!.guide!["turnip-run"], "done");
    assert.equal(a.countEvents("quest"), 2);
    assert.deepEqual(
      a.events("quest").map((event) => event.data.status),
      ["accepted", "completed"],
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("accept of a done repeatable quest re-activates it, while an active repeatable accept stays idempotent", async () => {
  const repeatable: NpcQuestDefinition = { ...TURNIP_QUEST, repeatable: true };
  const { runtime, dataDir, clock } = await makeRuntime(
    "repeatable-reaccept",
    questWorld([guideNpc({ quests: [repeatable] })]),
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;

    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    const accepted = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(accepted.quest, { npcId: "guide", questId: "turnip-run", status: "accepted" });
    assert.equal(accepted.nodeId, "accepted");
    assert.equal(player.quests!.guide!["turnip-run"], "active");

    // Accepting while active stays an idempotent no-op that still advances to `accepted`.
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    const activeAgain = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock),
    ) as Record<string, unknown>;
    assert.equal("quest" in activeAgain, false);
    assert.equal(activeAgain.nodeId, "accepted");
    assert.equal(player.quests!.guide!["turnip-run"], "active");
    assert.equal(a.countEvents("quest"), 1);

    // Complete the first cycle.
    player.inventory.turnip = 2;
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    const completed = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "turnin", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(completed.quest, { npcId: "guide", questId: "turnip-run", status: "completed" });
    assert.equal(player.quests!.guide!["turnip-run"], "done");
    assert.deepEqual(player.inventory, { carrot: 1, tomato: 2 });
    assert.equal(player.energy, 7);
    assert.equal(a.countEvents("quest"), 2);

    // Re-accepting the done repeatable quest moves it back to active and
    // advances the greeting node like a fresh accept, emitting `quest: accepted`.
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    const at = clock.seconds();
    const reactivated = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock),
    ) as Record<string, unknown>;
    assert.equal(reactivated.nodeId, "accepted");
    assert.equal(reactivated.line, ACCEPTED_TEXT);
    assert.deepEqual(reactivated.quest, { npcId: "guide", questId: "turnip-run", status: "accepted" });
    assert.equal(player.quests!.guide!["turnip-run"], "active");
    assert.equal(a.countEvents("quest"), 3);
    assert.deepEqual(a.events().slice(-3).map((event) => event.type), ["npc:talk", "quest", "player:action"]);
    assert.deepEqual(a.events("quest").at(-1), {
      type: "quest",
      data: {
        from: PLAYER_A,
        name: "Ada",
        npcId: "guide",
        questId: "turnip-run",
        title: "Turnip Run",
        status: "accepted",
        at,
      },
    });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a failed repeatable re-accept or hand-in leaves state and cooldown untouched, and hand-in without re-accept stays refused", async () => {
  const quest: NpcQuestDefinition = {
    id: "basket",
    title: "Basket",
    need: { item: "turnip", count: 2 },
    reward: { items: { carrot: 1 } },
    repeatable: true,
  };
  const { runtime, dataDir, clock } = await makeRuntime(
    "repeatable-cooldown",
    questWorld([simpleQuestNpc("guide", "Guide", [quest])]),
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    const snapshot = () =>
      plain({
        inventory: player.inventory,
        energy: player.energy,
        quests: player.quests,
        tools: player.tools,
      });

    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept-0", clock)).ok, true);
    player.inventory = { turnip: 2 };
    clock.advance(250);
    const completed = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "complete-0", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(completed.quest, { npcId: "guide", questId: "basket", status: "completed" });
    assert.equal(player.quests!.guide!.basket, "done");
    assert.deepEqual(player.inventory, { carrot: 1 });
    assert.equal(a.countEvents("quest"), 2);
    assert.equal(a.countEvents("npc:talk"), 3);

    // The done check runs before the cooldown: an immediate hand-in without a
    // re-accept is refused as already complete and mutates nothing.
    const doneSnapshot = snapshot();
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "complete-0", clock)),
      QUEST_ALREADY_DONE,
    );
    assert.deepEqual(snapshot(), doneSnapshot);
    assert.equal(a.countEvents("quest"), 2);
    assert.equal(a.countEvents("npc:talk"), 3);

    // The re-accept is eligible (done + repeatable), then the cooldown check
    // runs: pressing immediately is rate-limited without mutating state, the
    // hub node or the cooldown.
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept-0", clock)),
      RATE_LIMITED,
    );
    assert.deepEqual(snapshot(), doneSnapshot);
    assert.equal(player.quests!.guide!.basket, "done");
    assert.equal(a.countEvents("quest"), 2);
    assert.equal(a.countEvents("npc:talk"), 3);

    clock.advance(249);
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept-0", clock)),
      RATE_LIMITED,
    );
    clock.advance(1);
    const at = clock.seconds();
    const reactivated = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept-0", clock),
    ) as Record<string, unknown>;
    assert.equal(reactivated.nodeId, "hub");
    assert.equal(reactivated.at, at);
    assert.deepEqual(reactivated.quest, { npcId: "guide", questId: "basket", status: "accepted" });
    assert.equal(player.quests!.guide!.basket, "active");
    assert.equal(a.countEvents("quest"), 3);
    assert.equal(a.countEvents("npc:talk"), 4);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a repeatable multi-objective quest completes twice with fresh rewards, clamped energy and deduped tools", async () => {
  const multi: NpcQuestDefinition = {
    id: "basket",
    title: "Basket",
    need: { items: { carrot: 2, turnip: 1 } },
    reward: { items: { tomato: 1 }, energy: 3, tools: ["hoe"] },
    repeatable: true,
  };
  const world = questWorld([simpleQuestNpc("guide", "Guide", [multi])], {
    tools: [{ id: "hoe", name: "Hoe", effect: "harvestBonus", value: 2 }],
    toolMode: "equip",
  });
  const { runtime, dataDir, clock } = await makeRuntime("repeatable-multi-cycle", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;

    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept-0", clock)).ok, true);
    assert.equal(player.quests!.guide!.basket, "active");

    // First cycle: both required stacks are consumed, then items, clamped
    // energy and the tool are granted.
    player.inventory = { carrot: 2, turnip: 1 };
    player.energy = 9;
    clock.advance(250);
    const firstDone = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "complete-0", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(firstDone.quest, { npcId: "guide", questId: "basket", status: "completed" });
    assert.deepEqual(player.inventory, { tomato: 1 }, "every required stack is consumed");
    assert.equal(player.energy, 10, "energy reward clamps at the configured max");
    assert.deepEqual(player.tools, ["hoe"]);
    assert.equal(player.equippedTool, "hoe");
    assert.equal(player.quests!.guide!.basket, "done");

    // A hand-in without re-accept stays refused; the hub node remains active.
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "complete-0", clock)),
      QUEST_ALREADY_DONE,
    );

    // Re-accept, then complete a second time: the same need is consumed again
    // and every reward is granted again except the already-owned tool.
    clock.advance(250);
    const secondAccept = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept-0", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(secondAccept.quest, { npcId: "guide", questId: "basket", status: "accepted" });
    assert.equal(player.quests!.guide!.basket, "active");
    player.inventory = { carrot: 2, turnip: 1, tomato: 1 };
    player.energy = 9;
    clock.advance(250);
    const secondDone = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "complete-0", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(secondDone.quest, { npcId: "guide", questId: "basket", status: "completed" });
    assert.deepEqual(player.inventory, { tomato: 2 }, "the second cycle consumes all stacks again");
    assert.equal(player.energy, 10, "energy reward clamps again");
    assert.deepEqual(player.tools, ["hoe"], "the tool reward is deduped");
    assert.equal(player.equippedTool, "hoe");
    assert.equal(player.quests!.guide!.basket, "done");
    assert.deepEqual(
      a.events("quest").map((event) => [event.data.questId, event.data.status]),
      [
        ["basket", "accepted"],
        ["basket", "completed"],
        ["basket", "accepted"],
        ["basket", "completed"],
      ],
    );
    assert.equal(a.countEvents("quest"), 4);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("handing in before accepting fails quest_not_active without advancing the node or consuming the cooldown", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("not-active", questWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    runtime.state.players[PLAYER_A]!.inventory.turnip = 2;
    clock.advance(250);
    const at1 = clock.seconds();

    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "turnin", clock)), QUEST_NOT_ACTIVE);
    assert.equal(Object.hasOwn(runtime.state.players[PLAYER_A]!, "quests"), false);
    assert.deepEqual(runtime.state.players[PLAYER_A]!.inventory, { turnip: 2 });
    assert.equal(runtime.state.players[PLAYER_A]!.energy, undefined);
    assert.equal(a.countEvents("npc:talk"), 1);
    assert.equal(a.countEvents("quest"), 0);
    assert.equal(a.countEvents("player:action"), 1);

    // Same timestamp: the still-active greet node accepts the reply, proving
    // the failed hand-in did not advance the node or stamp the cooldown.
    const accepted = await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock);
    assert.equal(accepted.ok, true);
    assert.deepEqual(successResultOf(accepted), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: ACCEPTED_TEXT,
      nodeId: "accepted",
      choices: [],
      quest: { npcId: "guide", questId: "turnip-run", status: "accepted" },
      at: at1,
    });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("handing in an already-complete quest fails with the already-complete message and leaves state untouched", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("already-done", questWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock);
    runtime.state.players[PLAYER_A]!.inventory.turnip = 2;
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    const completed = await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "turnin", clock);
    assert.equal(completed.ok, true);
    assert.equal(runtime.state.players[PLAYER_A]!.quests!.guide!["turnip-run"], "done");
    assert.equal(a.countEvents("quest"), 2);

    // Restart the conversation and try to hand in again with enough turnips.
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    runtime.state.players[PLAYER_A]!.inventory.turnip = 2;
    const before = plain(runtime.state.players[PLAYER_A]!);
    // The done check runs before the cooldown, so even an immediate press reports already complete.
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "turnin", clock)),
      QUEST_ALREADY_DONE,
    );
    assert.deepEqual(plain(runtime.state.players[PLAYER_A]!), before);
    assert.equal(a.countEvents("npc:talk"), 5);
    assert.equal(a.countEvents("quest"), 2);

    // The greet prompt is still active after the failed hand-in: another reply advances.
    clock.advance(250);
    const at = clock.seconds();
    assert.deepEqual(successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "leave", clock)), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "QUEST_MARKER Farewell.",
      nodeId: "farewell",
      choices: [],
      at,
    });
    assert.equal(a.countEvents("npc:talk"), 6);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("handing in without enough of the required item fails quest_not_ready without consuming or advancing", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("not-ready", questWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock);
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    // Let the bare talk's own cooldown lapse so the failed hand-in below is the only thing that could block.
    clock.advance(250);

    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 1, carrot: 4 };
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "turnin", clock)), QUEST_NOT_READY);
    assert.deepEqual(player.inventory, { turnip: 1, carrot: 4 }, "inventory untouched");
    assert.equal(player.energy, undefined, "energy untouched");
    assert.equal(player.quests!.guide!["turnip-run"], "active");
    assert.equal(a.countEvents("npc:talk"), 3);
    assert.equal(a.countEvents("quest"), 1);

    // Top up at the same timestamp: the still-active greet node completes.
    player.inventory.turnip = 2;
    const done = await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "turnin", clock);
    assert.equal(done.ok, true);
    assert.deepEqual(player.inventory, { carrot: 5, tomato: 2 }, "existing reward item count is added to; need key is deleted");
    assert.equal(player.energy, 7, "energy reward adds to the Garden starting amount");
    assert.equal(player.quests!.guide!["turnip-run"], "done");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("the 250ms talk cooldown blocks a valid hand-in without consuming items or advancing, then permits it", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("cooldown", questWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock);
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);

    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 2 };
    // The cooldown check runs after eligibility: the hand-in is ready, so it is rate-limited.
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "turnin", clock)), RATE_LIMITED);
    assert.deepEqual(player.inventory, { turnip: 2 });
    assert.equal(player.energy, undefined);
    assert.equal(player.quests!.guide!["turnip-run"], "active");
    assert.equal(a.countEvents("npc:talk"), 3);
    assert.equal(a.countEvents("quest"), 1);

    clock.advance(249);
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "turnin", clock)), RATE_LIMITED);
    clock.advance(1);
    const done = await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "turnin", clock);
    assert.equal(done.ok, true);
    assert.deepEqual(player.inventory, { carrot: 1, tomato: 2 });
    assert.equal(player.energy, 7);
    assert.equal(player.quests!.guide!["turnip-run"], "done");
    assert.equal(a.countEvents("npc:talk"), 4);
    assert.equal(a.countEvents("quest"), 2);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("completion consumes the need, grants items and clamped energy, marks done and emits events with a quest result", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("complete", questWorld());
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock);
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);

    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 2 };
    // Energy 9 + reward 3 clamps to the configured maximum of 10.
    player.energy = 9;
    clock.advance(250);
    const at = clock.seconds();
    const result = await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "turnin", clock);
    assert.deepEqual(successResultOf(result), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: DONE_TEXT,
      nodeId: "done",
      choices: [],
      quest: { npcId: "guide", questId: "turnip-run", status: "completed" },
      at,
    });
    assert.equal(player.energy, 10, "energy reward is clamped at max");
    assert.deepEqual(player.inventory, { carrot: 1, tomato: 2 });
    assert.equal(Object.hasOwn(player.inventory, "turnip"), false, "need key is deleted at zero");
    assert.equal(player.quests!.guide!["turnip-run"], "done");

    const expectedCompleted = {
      type: "quest",
      data: {
        from: PLAYER_A,
        name: "Ada",
        npcId: "guide",
        questId: "turnip-run",
        title: "Turnip Run",
        status: "completed",
        at,
      },
    };
    for (const transport of [a, b]) {
      assert.deepEqual(
        transport.events().slice(-3).map((event) => event.type),
        ["npc:talk", "quest", "player:action"],
      );
      assert.deepEqual(transport.events("quest").at(-1), expectedCompleted);
    }

    runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.quests, [
      {
        npcId: "guide",
        npcName: "Guide",
        questId: "turnip-run",
        title: "Turnip Run",
        item: "turnip",
        count: 2,
        have: 0,
        status: "done",
        reward: { items: { carrot: 1, tomato: 2 }, energy: 3 },
      },
    ]);

    // Completion targeted a terminal node: its active state is cleared.
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "turnin", clock)), UNKNOWN_CHOICE);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a quest that requires and rewards the same item consumes first and then grants", async () => {
  const swap: NpcQuestDefinition = {
    id: "swap",
    title: "Turnip Swap",
    need: { item: "turnip", count: 2 },
    reward: { items: { turnip: 3 } },
  };
  const world = questWorld([simpleQuestNpc("guide", "Guide", [swap])]);
  const { runtime, dataDir, clock } = await makeRuntime("same-item", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept-0", clock);
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory.turnip = 5;
    clock.advance(250);
    const done = await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "complete-0", clock);
    assert.equal(done.ok, true);
    assert.equal(player.inventory.turnip, 6, "5 - 2 consumed + 3 rewarded");
    assert.equal(player.quests!.guide!.swap, "done");
    assert.deepEqual((successResultOf(done) as Record<string, unknown>).quest, {
      npcId: "guide",
      questId: "swap",
      status: "completed",
    });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("multi-item hand-in needs every stack, is all-or-nothing, and grants items, energy and tools on success", async () => {
  const multi: NpcQuestDefinition = {
    id: "basket",
    title: "Basket",
    need: { items: { carrot: 2, turnip: 1 } },
    reward: { items: { carrot: 1, tomato: 2 }, energy: 3, tools: ["hoe"] },
  };
  const world = questWorld([simpleQuestNpc("guide", "Guide", [multi])], {
    tools: [{ id: "hoe", name: "Hoe", effect: "harvestBonus", value: 2 }],
    toolMode: "equip",
  });
  const { runtime, dataDir, clock } = await makeRuntime("multi-basket", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    const snapshot = () =>
      plain({
        inventory: player.inventory,
        energy: player.energy,
        quests: player.quests,
        tools: player.tools,
        equippedTool: player.equippedTool,
      });

    // Handing in before accepting is still refused with the queued error and
    // consumes nothing.
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    player.inventory = { carrot: 4, turnip: 1 };
    const beforeInactive = snapshot();
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "complete-0", clock)),
      QUEST_NOT_ACTIVE,
    );
    assert.deepEqual(snapshot(), beforeInactive, "an inactive quest mutates nothing");
    assert.equal(a.countEvents("quest"), 0);
    assert.equal(a.countEvents("npc:talk"), 1);

    // The refusal neither stamped the cooldown nor moved the active node, so
    // accepting at the same timestamp works.
    const accepted = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept-0", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(accepted.quest, { npcId: "guide", questId: "basket", status: "accepted" });
    assert.equal(player.quests!.guide!.basket, "active");

    // A ready hand-in inside the accept cooldown is rate-limited and consumes
    // nothing; the failed attempt does not advance the node or change state.
    player.inventory = { carrot: 4, turnip: 1 };
    const beforeRateLimited = snapshot();
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "complete-0", clock)),
      RATE_LIMITED,
    );
    assert.deepEqual(snapshot(), beforeRateLimited, "a rate-limited hand-in mutates nothing");
    assert.equal(a.countEvents("quest"), 1);
    assert.equal(a.countEvents("npc:talk"), 2);
    clock.advance(250);

    // Missing one stack, short one stack, or holding plenty of one stack while
    // missing another all refuse with quest_not_ready and leave every part of
    // the player, the active node and the cooldown untouched.
    for (const [label, inventory] of [
      ["missing turnip", { carrot: 4 }],
      ["short carrot", { carrot: 1, turnip: 2 }],
      ["missing carrot", { turnip: 2 }],
      ["short turnip", { carrot: 2, turnip: 0 }],
    ] as const) {
      player.inventory = { ...inventory };
      const before = snapshot();
      assert.deepEqual(
        failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "complete-0", clock)),
        QUEST_NOT_READY,
        label,
      );
      assert.deepEqual(snapshot(), before, `${label}: nothing is consumed or granted`);
      assert.equal(a.countEvents("quest"), 1, `${label}: no quest event`);
      assert.equal(a.countEvents("npc:talk"), 2, `${label}: no talk event`);
    }

    // Retrying at the same timestamp after the refusals succeeds, proving they
    // left the cooldown and active node untouched.
    // 4 carrots - 2 consumed + 1 rewarded = 3; 2 turnips - 1 consumed = 1;
    // the unrelated potato is kept. Energy 4 + 3 = 7 and the tool is equipped.
    player.inventory = { carrot: 4, turnip: 2, potato: 1 };
    assert.equal(player.energy, undefined, "no failed attempt granted energy");
    const at = clock.seconds();
    const done = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "complete-0", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(done.quest, { npcId: "guide", questId: "basket", status: "completed" });
    assert.equal(done.nodeId, "hub");
    assert.deepEqual(done.choices, [
      { id: "accept-0", label: "Accept basket." },
      { id: "complete-0", label: "Complete basket." },
    ]);
    assert.deepEqual(player.inventory, { carrot: 3, turnip: 1, potato: 1, tomato: 2 });
    assert.equal(player.energy, 7);
    assert.deepEqual(player.tools, ["hoe"]);
    assert.equal(player.equippedTool, "hoe");
    assert.equal(player.quests!.guide!.basket, "done");

    // The same npc:talk then quest events are emitted, after which the generic
    // player:action event follows.
    assert.deepEqual(a.events().slice(-3).map((event) => event.type), ["npc:talk", "quest", "player:action"]);
    assert.deepEqual(a.events("quest").at(-1), {
      type: "quest",
      data: {
        from: PLAYER_A,
        name: "Ada",
        npcId: "guide",
        questId: "basket",
        title: "Basket",
        status: "completed",
        at,
      },
    });

    // A repeated hand-in after completion is refused as already complete and
    // changes nothing, even at the same timestamp.
    const beforeRepeat = snapshot();
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "complete-0", clock)),
      QUEST_ALREADY_DONE,
    );
    assert.deepEqual(snapshot(), beforeRepeat, "a repeated hand-in mutates nothing");
    assert.equal(a.countEvents("quest"), 2);
    assert.equal(a.countEvents("npc:talk"), 3);

    // The save keeps only the status map; the multi-item need adds no fields.
    await runtime.flush();
    assert.equal(validateWorldSave(JSON.parse(JSON.stringify(runtime.state))), true);
    assert.deepEqual(plain(player.quests), { guide: { basket: "done" } });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("interest quest rows follow NPC config order then quest config order and omit untracked quests", async () => {
  const questsFor = (prefix: string, count: number): NpcQuestDefinition[] =>
    Array.from({ length: count }, (_, index) => ({
      id: `${prefix}${index + 1}`,
      title: `Quest ${prefix}${index + 1}`,
      need: { item: index === 1 ? "carrot" : "turnip", count: index === 1 ? 3 : index === 2 ? 1 : 2 },
      reward: index === 2 ? { energy: 2 } : { items: { tomato: 1 } },
    }));
  const first = simpleQuestNpc("first", "First", questsFor("q", 2));
  const second = simpleQuestNpc("second", "Second", questsFor("r", 2));
  const { runtime, dataDir, clock } = await makeRuntime("order", questWorld([first, second]));
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 5, carrot: 1 };
    // Insert in a different order than config: tracker must still follow config order.
    setStoredQuestStatus(player, "second", "r1", "active");
    setStoredQuestStatus(player, "first", "q2", "done");
    setStoredQuestStatus(player, "first", "q1", "active");
    runtime.tick(100);

    assert.deepEqual(a.latestInterest().self.quests, [
      {
        npcId: "first",
        npcName: "First",
        questId: "q1",
        title: "Quest q1",
        item: "turnip",
        count: 2,
        have: 2,
        status: "active",
        reward: { items: { tomato: 1 }, energy: null },
      },
      {
        npcId: "first",
        npcName: "First",
        questId: "q2",
        title: "Quest q2",
        item: "carrot",
        count: 3,
        have: 1,
        status: "done",
        reward: { items: { tomato: 1 }, energy: null },
      },
      {
        npcId: "second",
        npcName: "Second",
        questId: "r1",
        title: "Quest r1",
        item: "turnip",
        count: 2,
        have: 2,
        status: "active",
        reward: { items: { tomato: 1 }, energy: null },
      },
    ]);
    assert.equal(
      a.latestInterest().self.quests!.some((quest) => quest.questId === "r2"),
      false,
      "a quest with no stored status is not tracked",
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("interest rows keep the legacy single-stack shape and expose ordered items for multi-stack quests", async () => {
  const first = simpleQuestNpc("first", "First", [
    { id: "q1", title: "Single", need: { item: "turnip", count: 2 }, reward: { items: { tomato: 1 } } },
    { id: "q2", title: "Multi", need: { items: { carrot: 2, turnip: 1 } }, reward: { energy: 2 } },
  ]);
  const second = simpleQuestNpc("second", "Second", [
    { id: "r1", title: "Single Via Items", need: { items: { turnip: 3 } }, reward: { items: { tomato: 1 } } },
    { id: "r2", title: "Untracked", need: { items: { tomato: 2, carrot: 4 } }, reward: { items: { carrot: 1 } } },
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("mixed-views", questWorld([first, second]));
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 5, carrot: 1 };
    // Insert statuses out of config order: rows must still follow NPC then quest order.
    setStoredQuestStatus(player, "second", "r1", "active");
    setStoredQuestStatus(player, "first", "q2", "done");
    setStoredQuestStatus(player, "first", "q1", "active");
    runtime.tick(100);

    const legacyKeys = ["npcId", "npcName", "questId", "title", "item", "count", "have", "status", "reward"];
    const multiKeys = ["npcId", "npcName", "questId", "title", "items", "status", "reward"];
    const rows = a.latestInterest().self.quests!;
    assert.deepEqual(rows, [
      {
        npcId: "first",
        npcName: "First",
        questId: "q1",
        title: "Single",
        item: "turnip",
        count: 2,
        have: 2,
        status: "active",
        reward: { items: { tomato: 1 }, energy: null },
      },
      {
        npcId: "first",
        npcName: "First",
        questId: "q2",
        title: "Multi",
        items: [
          { item: "carrot", count: 2, have: 1 },
          { item: "turnip", count: 1, have: 1 },
        ],
        status: "done",
        reward: { items: {}, energy: 2 },
      },
      {
        npcId: "second",
        npcName: "Second",
        questId: "r1",
        title: "Single Via Items",
        item: "turnip",
        count: 3,
        have: 3,
        status: "active",
        reward: { items: { tomato: 1 }, energy: null },
      },
    ]);
    assert.deepEqual(Object.keys(rows[0]!), legacyKeys, "legacy single-stack row keys");
    assert.deepEqual(Object.keys(rows[1]!), multiKeys, "multi-stack row keys");
    assert.deepEqual(Object.keys(rows[2]!), legacyKeys, "items-with-one-entry keeps the legacy row keys");
    for (const key of ["item", "count", "have"]) {
      assert.equal(key in rows[1]!, false, `multi-stack row omits legacy "${key}"`);
    }
    assert.equal("items" in rows[0]!, false, "single-stack row has no items array");
    assert.equal("items" in rows[2]!, false, "items-with-one-entry row has no items array");
    const multi = rows[1] as Extract<QuestView, { items: unknown }>;
    assert.deepEqual(
      multi.items.map((stack) => Object.keys(stack)),
      [
        ["item", "count", "have"],
        ["item", "count", "have"],
      ],
    );
    assert.equal(rows.some((row) => row.questId === "r2"), false, "untracked quests stay omitted");

    // `have` follows the live inventory for every tracked row, done rows
    // included, and is capped per required stack.
    player.inventory = { turnip: 2, carrot: 4, tomato: 10 };
    runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.quests, [
      {
        npcId: "first",
        npcName: "First",
        questId: "q1",
        title: "Single",
        item: "turnip",
        count: 2,
        have: 2,
        status: "active",
        reward: { items: { tomato: 1 }, energy: null },
      },
      {
        npcId: "first",
        npcName: "First",
        questId: "q2",
        title: "Multi",
        items: [
          { item: "carrot", count: 2, have: 2 },
          { item: "turnip", count: 1, have: 1 },
        ],
        status: "done",
        reward: { items: {}, energy: 2 },
      },
      {
        npcId: "second",
        npcName: "Second",
        questId: "r1",
        title: "Single Via Items",
        item: "turnip",
        count: 3,
        have: 2,
        status: "active",
        reward: { items: { tomato: 1 }, energy: null },
      },
    ]);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("interest rows add repeatable: true only for repeatable quests in both row shapes and both statuses", async () => {
  const first = simpleQuestNpc("first", "First", [
    {
      id: "single-rep",
      title: "Single Repeatable",
      need: { item: "turnip", count: 2 },
      reward: { items: { tomato: 1 } },
      repeatable: true,
    },
    {
      id: "multi-plain",
      title: "Multi Plain",
      need: { items: { carrot: 2, turnip: 1 } },
      reward: { energy: 2 },
    },
  ]);
  const second = simpleQuestNpc("second", "Second", [
    {
      id: "single-plain",
      title: "Single Plain",
      need: { item: "turnip", count: 2 },
      reward: { items: { tomato: 1 } },
    },
    {
      id: "multi-rep",
      title: "Multi Repeatable",
      need: { items: { carrot: 2, turnip: 1 } },
      reward: { items: { carrot: 1 } },
      repeatable: true,
    },
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("repeatable-views", questWorld([first, second]));
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 5, carrot: 1 };
    setStoredQuestStatus(player, "first", "single-rep", "active");
    setStoredQuestStatus(player, "first", "multi-plain", "done");
    setStoredQuestStatus(player, "second", "single-plain", "active");
    setStoredQuestStatus(player, "second", "multi-rep", "done");
    runtime.tick(100);

    const legacyKeys = ["npcId", "npcName", "questId", "title", "item", "count", "have", "status", "reward"];
    const multiKeys = ["npcId", "npcName", "questId", "title", "items", "status", "reward"];
    const rows = a.latestInterest().self.quests!;
    assert.deepEqual(rows, [
      {
        npcId: "first",
        npcName: "First",
        questId: "single-rep",
        title: "Single Repeatable",
        item: "turnip",
        count: 2,
        have: 2,
        status: "active",
        reward: { items: { tomato: 1 }, energy: null },
        repeatable: true,
      },
      {
        npcId: "first",
        npcName: "First",
        questId: "multi-plain",
        title: "Multi Plain",
        items: [
          { item: "carrot", count: 2, have: 1 },
          { item: "turnip", count: 1, have: 1 },
        ],
        status: "done",
        reward: { items: {}, energy: 2 },
      },
      {
        npcId: "second",
        npcName: "Second",
        questId: "single-plain",
        title: "Single Plain",
        item: "turnip",
        count: 2,
        have: 2,
        status: "active",
        reward: { items: { tomato: 1 }, energy: null },
      },
      {
        npcId: "second",
        npcName: "Second",
        questId: "multi-rep",
        title: "Multi Repeatable",
        items: [
          { item: "carrot", count: 2, have: 1 },
          { item: "turnip", count: 1, have: 1 },
        ],
        status: "done",
        reward: { items: { carrot: 1 }, energy: null },
        repeatable: true,
      },
    ]);
    assert.deepEqual(Object.keys(rows[0]!), [...legacyKeys, "repeatable"], "single repeatable row keys");
    assert.deepEqual(Object.keys(rows[1]!), multiKeys, "multi non-repeatable row keys stay unchanged");
    assert.deepEqual(Object.keys(rows[2]!), legacyKeys, "single non-repeatable row keys stay unchanged");
    assert.deepEqual(Object.keys(rows[3]!), [...multiKeys, "repeatable"], "multi repeatable row keys");
    assert.equal("repeatable" in rows[1]!, false, "non-repeatable multi row omits the marker");
    assert.equal("repeatable" in rows[2]!, false, "non-repeatable single row omits the marker");

    // The marker follows the configured quest, not the status: a done single
    // and an active multi repeatable still carry it.
    player.quests!.first!["single-rep"] = "done";
    player.quests!.second!["multi-rep"] = "active";
    runtime.tick(100);
    const flipped = a.latestInterest().self.quests!;
    assert.equal(flipped[0]!.status, "done");
    assert.equal(flipped[0]!.repeatable, true);
    assert.equal(flipped[3]!.status, "active");
    assert.equal(flipped[3]!.repeatable, true);
    assert.equal("repeatable" in flipped[1]!, false);
    assert.equal("repeatable" in flipped[2]!, false);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("quest state, inventory and trackers are independent per player", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("independent", questWorld());
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");

    // Both players accept their own copy of the same quest.
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    await talkAs(runtime, "sB", PLAYER_B, "guide", clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock)).ok, true);
    // Same timestamp works because cooldowns are per session.
    assert.equal((await talkChoiceAs(runtime, "sB", PLAYER_B, "guide", "accept", clock)).ok, true);
    assert.deepEqual(plain(runtime.state.players[PLAYER_A]!.quests), { guide: { "turnip-run": "active" } });
    assert.deepEqual(plain(runtime.state.players[PLAYER_B]!.quests), { guide: { "turnip-run": "active" } });

    runtime.state.players[PLAYER_A]!.inventory.turnip = 2;
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    await talkAs(runtime, "sB", PLAYER_B, "guide", clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "turnin", clock)).ok, true);
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sB", PLAYER_B, "guide", "turnin", clock)),
      QUEST_NOT_READY,
    );

    runtime.tick(100);
    assert.deepEqual(
      a.latestInterest().self.quests?.map((quest) => [quest.questId, quest.status, haveOf(quest)]),
      [["turnip-run", "done", 0]],
    );
    assert.deepEqual(
      b.latestInterest().self.quests?.map((quest) => [quest.questId, quest.status, haveOf(quest)]),
      [["turnip-run", "active", 0]],
    );
    assert.deepEqual(runtime.state.players[PLAYER_A]!.inventory, { carrot: 1, tomato: 2 });
    assert.deepEqual(runtime.state.players[PLAYER_B]!.inventory, {});
    assert.equal(runtime.state.players[PLAYER_A]!.quests!.guide!["turnip-run"], "done");
    assert.equal(runtime.state.players[PLAYER_B]!.quests!.guide!["turnip-run"], "active");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("mute, range and unknown-NPC checks still apply to quest choices and leave progress and the active node intact", async () => {
  let muted = false;
  const moderation: RuntimeModeration = {
    isBanned: () => false,
    isMuted: (pubkey) => muted && pubkey === PLAYER_A,
  };
  const gatedDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-quests-gates-"));
  const gatedClock = makeClock();
  const config = resolveQuestHost([questWorld()], gatedDir);
  const world = config.worlds[0]!;
  const gated = await WorldRuntime.create({
    world,
    config,
    manifest: manifestForWorld(config, world, gatedClock.seconds()),
    now: () => gatedClock.nowMs,
    moderation,
  });
  try {
    const a = new MockTransport();
    const t = gatedClock;
    await join(gated, "sA", a, PLAYER_A_KEYS, t, "Ada");
    await talkAs(gated, "sA", PLAYER_A, "guide", t);
    t.advance(250);
    assert.equal((await talkChoiceAs(gated, "sA", PLAYER_A, "guide", "accept", t)).ok, true);
    t.advance(250);
    await talkAs(gated, "sA", PLAYER_A, "guide", t);
    // Let the bare talk's cooldown lapse; a failed gate below must not stamp a new one.
    t.advance(250);
    const player = gated.state.players[PLAYER_A]!;
    player.inventory.turnip = 2;

    muted = true;
    assert.deepEqual(failureOf(await talkChoiceAs(gated, "sA", PLAYER_A, "guide", "turnin", t)), {
      code: "muted",
      error: "You are muted by a host moderator.",
    });
    assert.equal(a.countEvents("npc:talk"), 3);
    assert.equal(a.countEvents("quest"), 1);

    muted = false;
    player.x = GUIDE_POSE.x + NPC_TALK_RANGE + 1;
    assert.deepEqual(failureOf(await talkChoiceAs(gated, "sA", PLAYER_A, "guide", "turnin", t)), {
      code: "too_far",
      error: "Guide is too far away to talk to.",
    });
    player.x = GUIDE_SPAWN.x;
    assert.deepEqual(failureOf(await talkChoiceAs(gated, "sA", PLAYER_A, "nobody", "turnin", t)), {
      code: "unknown_npc",
      error: "That NPC is not here.",
    });
    assert.deepEqual(player.inventory, { turnip: 2 });
    assert.equal(player.quests!.guide!["turnip-run"], "active");
    assert.equal(a.countEvents("npc:talk"), 3);
    assert.equal(a.countEvents("quest"), 1);

    // Same timestamp, unlocked and in range: the untouched greet node completes.
    assert.equal((await talkChoiceAs(gated, "sA", PLAYER_A, "guide", "turnin", t)).ok, true);
    assert.equal(player.quests!.guide!["turnip-run"], "done");
    assert.equal(a.countEvents("npc:talk"), 4);
    assert.equal(a.countEvents("quest"), 2);
  } finally {
    await gated.dispose();
    await rm(gatedDir, { recursive: true, force: true });
  }
});

test("worlds without any configured quests keep the exact self shape and emit no quest events", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("no-quests", plainWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    const ok = await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "ok", clock);
    assert.equal(ok.ok, true);
    runtime.tick(100);

    const self = a.latestInterest().self;
    assert.deepEqual(self, { pubkey: PLAYER_A, x: GUIDE_SPAWN.x, z: GUIDE_SPAWN.z, y: 0, inventory: {} });
    assert.equal(Object.hasOwn(self, "quests"), false);
    assert.equal(Object.hasOwn(self, "energy"), false);
    assert.equal(a.countEvents("quest"), 0);
    assert.equal(Object.hasOwn(runtime.state.players[PLAYER_A]!, "quests"), false);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Manifest and demo configuration
// ---------------------------------------------------------------------------

test("quests never change the signed manifest or its gameplay descriptor", () => {
  const withQuestsConfig = resolveQuestHost([questWorld()]);
  const withoutQuestsConfig = resolveQuestHost([
    questWorld([guideNpc({ dialogueTree: PLAIN_TREE, quests: undefined })]),
  ]);
  const withQuests = manifestForWorld(withQuestsConfig, withQuestsConfig.worlds[0]!, 1_700_000_000);
  const withoutQuests = manifestForWorld(withoutQuestsConfig, withoutQuestsConfig.worlds[0]!, 1_700_000_000);
  assert.deepEqual(withQuests.gameplay, withoutQuests.gameplay);
  assert.deepEqual({ ...withQuests, signature: "" }, { ...withoutQuests, signature: "" });
  const json = JSON.stringify(withQuests);
  assert.equal(json.includes("turnip-run"), false);
  // The test host's gameId (`npc-quests-test`) contains the substring, so check for a quest field name.
  assert.equal(json.includes('"quests"'), false);
  assert.equal(json.includes("QUEST_MARKER"), false);
});

test("CLI and example demo configs define Bram's repeatable turnip quest in both worlds, and the tree and quest open and complete twice", async () => {
  const raw = JSON.parse(await readFile(new URL("../examples/local.json", import.meta.url), "utf8")) as {
    worlds?: WorldDefinition[];
  };
  assert.ok(Array.isArray(raw.worlds), "examples/local.json must declare worlds");

  const expectedTree = {
    start: "greet",
    nodes: [
      {
        id: "greet",
        text: "Well met, neighbour. I'm Bram—I keep the welcome table and what's left of the lanterns. Have you a moment?",
        choices: [
          { id: "offer", label: "What's troubling you?", next: "errand" },
          { id: "handin", label: "Here's a turnip for the table.", next: "thanks", completeQuest: "turnip-errand" },
          { id: "bye", label: "I'll let you get on.", next: "farewell" },
        ],
      },
      {
        id: "errand",
        text: "The welcome table is a bowl short of a proper supper. One fresh turnip from your plot would see it right—and I'd not send you off empty-handed.",
        choices: [
          { id: "accept", label: "I'll bring you one.", next: "accepted", acceptQuest: "turnip-errand" },
          { id: "decline", label: "Another time.", next: "farewell" },
        ],
      },
      { id: "accepted", text: "That's the spirit. A turnip from your own ground, mind—no need to make it fancy.", choices: [] },
      { id: "thanks", text: "Now that's a welcome if ever I saw one. Take these carrots for your supper, and my old hoe for your rows. She's seen better days, but she'll mind you.", choices: [] },
      { id: "farewell", text: "Mind the lantern on your way out. The lane looks kindly on folk who stop to say hello.", choices: [] },
    ],
  };
  const expectedQuest = {
    id: "turnip-errand",
    title: "A turnip for the welcome table",
    need: { items: [{ item: "turnip", count: 1 }] },
    reward: { items: { carrot: 2 }, energy: null, tools: ["hoe"] },
    repeatable: true,
    timeLimitSeconds: null,
  };

  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", raw.worlds],
  ] as const) {
    for (const world of worlds) {
      const rawBram = world.npcs?.find((npc) => npc.id === "bram");
      assert.deepEqual(
        rawBram?.quests?.[0]?.need,
        { item: "turnip", count: 1 },
        `${label}/${world.worldId}: Bram's raw need stays the legacy { item, count } form`,
      );
      assert.deepEqual(Object.keys(rawBram!.quests![0]!.need), ["item", "count"]);
      assert.equal(rawBram?.quests?.[0]?.repeatable, true, `${label}/${world.worldId}: Bram's errand is repeatable`);
    }
    const resolved = resolveQuestHost(worlds);
    assert.deepEqual(resolved.worlds.map((world) => world.worldId), ["plaza", "garden"], label);
    for (const world of resolved.worlds) {
      assert.deepEqual(
        world.npcs.map((npc) => npc.id),
        // The Garden appends the four ambient farm animals after Tilly; they
        // configure no quests, so Bram remains the only quest NPC below.
        world.worldId === "garden"
          ? ["guide", "moss", "pip", "bram", "tilly", "biscuit", "nutmeg", "clover", "poppy"]
          : ["guide", "moss", "pip", "bram", "tilly"],
        `${label}/${world.worldId}: npc order`,
      );
      const bram = world.npcs.find((npc) => npc.id === "bram");
      assert.ok(bram, `${label}/${world.worldId}: Bram must exist`);
      assert.deepEqual(
        {
          id: bram.id,
          name: bram.name,
          kind: bram.kind,
          avatar: bram.avatar,
          speed: bram.speed,
          loop: bram.loop,
          route: bram.route,
        },
        {
          id: "bram",
          name: "Bram",
          kind: "elder",
          avatar: "wren",
          speed: 1.4,
          loop: true,
          route: [{ x: 3.5, z: 1.5 }],
        },
        `${label}/${world.worldId}: Bram resolved fields (avatar defaults to wren)`,
      );
      assert.deepEqual(bram.dialogueTree, expectedTree, `${label}/${world.worldId}: Bram tree`);
      assert.deepEqual(bram.quests, [expectedQuest], `${label}/${world.worldId}: Bram quest`);
      assert.deepEqual(
        world.npcs.filter((npc) => npc.quests !== undefined).map((npc) => npc.id),
        ["bram"],
        `${label}/${world.worldId}: only Bram configures quests`,
      );
    }
  }

  // Both worlds from both configs open with the quest-aware runtime, expose
  // Bram as talkable in interest, and complete his errand through the tree.
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", raw.worlds],
  ] as const) {
    for (const world of worlds) {
      const clock = makeClock();
      const labelSlug = label.replace(/[^a-z0-9]+/gi, "-");
      const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-quests-bram-${labelSlug}-${world.worldId}-`));
      try {
        const runtime = await openRuntime(dataDir, world, clock);
        try {
          const a = new MockTransport();
          await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
          runtime.tick(100);
          const bramView = a.latestInterest().npcs.find((npc) => npc.id === "bram");
          assert.ok(bramView, `${label}/${world.worldId}: Bram appears in interest`);
          assert.equal(bramView.avatar, "wren", `${label}/${world.worldId}: default avatar`);
          assert.equal(bramView.talkable, true, `${label}/${world.worldId}: Bram is talkable`);
          assert.deepEqual(a.latestInterest().self.quests, [], `${label}/${world.worldId}: no stored quests yet`);
          assert.equal(
            JSON.stringify(a.latestInterest().self.quests).includes("turnip-errand"),
            false,
            `${label}/${world.worldId}: an unaccepted quest is not listed`,
          );

          // Move the player to Bram's stationary station so the talk range check passes.
          const player = runtime.state.players[PLAYER_A]!;
          player.x = bramView.x;
          player.z = bramView.z;

          const greet = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "bram", clock)) as Record<
            string,
            unknown
          >;
          assert.equal(greet.nodeId, "greet");
          assert.equal(greet.line, expectedTree.nodes[0]!.text);
          assert.deepEqual(greet.choices, [
            { id: "offer", label: "What's troubling you?" },
            { id: "bye", label: "I'll let you get on." },
          ]);

          clock.advance(250);
          const errand = successResultOf(
            await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "offer", clock),
          ) as Record<string, unknown>;
          assert.equal(errand.nodeId, "errand");
          assert.deepEqual(errand.choices, [
            { id: "accept", label: "I'll bring you one." },
            { id: "decline", label: "Another time." },
          ]);

          clock.advance(250);
          const accepted = successResultOf(
            await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "accept", clock),
          ) as Record<string, unknown>;
          assert.equal(accepted.nodeId, "accepted");
          assert.deepEqual(accepted.quest, { npcId: "bram", questId: "turnip-errand", status: "accepted" });
          assert.equal(player.quests!.bram!["turnip-errand"], "active");

          player.inventory.turnip = 1;
          clock.advance(250);
          const greetWithTurnip = successResultOf(
            await talkAs(runtime, "sA", PLAYER_A, "bram", clock),
          ) as Record<string, unknown>;
          assert.deepEqual(greetWithTurnip.choices, [
            { id: "offer", label: "What's troubling you?" },
            { id: "handin", label: "Here's a turnip for the table." },
            { id: "bye", label: "I'll let you get on." },
          ]);
          clock.advance(250);
          const completed = successResultOf(
            await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "handin", clock),
          ) as Record<string, unknown>;
          assert.equal(completed.nodeId, "thanks");
          assert.deepEqual(completed.quest, { npcId: "bram", questId: "turnip-errand", status: "completed" });
          assert.deepEqual(player.inventory, { carrot: 2 });
          assert.equal(player.quests!.bram!["turnip-errand"], "done");

          // The demo errand is repeatable: after completion a fresh accept
          // re-activates it, and a second hand-in grants the same rewards again.
          player.inventory = { carrot: 2, turnip: 1 };
          clock.advance(250);
          const greetDoneWithTurnip = successResultOf(
            await talkAs(runtime, "sA", PLAYER_A, "bram", clock),
          ) as Record<string, unknown>;
          // A done quest can be re-accepted, but its hand-in stays hidden until
          // the player accepts it again.
          assert.deepEqual(greetDoneWithTurnip.choices, [
            { id: "offer", label: "What's troubling you?" },
            { id: "bye", label: "I'll let you get on." },
          ]);
          clock.advance(250);
          const errandAgain = successResultOf(
            await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "offer", clock),
          ) as Record<string, unknown>;
          assert.equal(errandAgain.nodeId, "errand");
          clock.advance(250);
          const reaccepted = successResultOf(
            await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "accept", clock),
          ) as Record<string, unknown>;
          assert.equal(reaccepted.nodeId, "accepted");
          assert.deepEqual(reaccepted.quest, { npcId: "bram", questId: "turnip-errand", status: "accepted" });
          assert.equal(player.quests!.bram!["turnip-errand"], "active");
          assert.deepEqual(player.inventory, { carrot: 2, turnip: 1 });

          clock.advance(250);
          const greetReactivated = successResultOf(
            await talkAs(runtime, "sA", PLAYER_A, "bram", clock),
          ) as Record<string, unknown>;
          assert.deepEqual(greetReactivated.choices, [
            { id: "offer", label: "What's troubling you?" },
            { id: "handin", label: "Here's a turnip for the table." },
            { id: "bye", label: "I'll let you get on." },
          ]);
          clock.advance(250);
          const completedAgain = successResultOf(
            await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "handin", clock),
          ) as Record<string, unknown>;
          assert.equal(completedAgain.nodeId, "thanks");
          assert.deepEqual(completedAgain.quest, { npcId: "bram", questId: "turnip-errand", status: "completed" });
          assert.equal(player.quests!.bram!["turnip-errand"], "done");
          assert.deepEqual(
            player.inventory,
            { carrot: 4 },
            `${label}/${world.worldId}: two carrots per completion, the second turnip consumed`,
          );
          assert.deepEqual(player.tools, ["hoe"], `${label}/${world.worldId}: the Hoe is granted once`);

          clock.advance(250);
          const greetAfterSecondHandin = successResultOf(
            await talkAs(runtime, "sA", PLAYER_A, "bram", clock),
          ) as Record<string, unknown>;
          assert.deepEqual(
            greetAfterSecondHandin.choices,
            [
              { id: "offer", label: "What's troubling you?" },
              { id: "bye", label: "I'll let you get on." },
            ],
            `${label}/${world.worldId}: hand-in is hidden again after completion`,
          );

          runtime.tick(100);
          assert.deepEqual(
            a.latestInterest().self.quests,
            [
              {
                npcId: "bram",
                npcName: "Bram",
                questId: "turnip-errand",
                title: "A turnip for the welcome table",
                item: "turnip",
                count: 1,
                have: 0,
                status: "done",
                reward: { items: { carrot: 2 }, energy: null },
                repeatable: true,
              },
            ],
            `${label}/${world.worldId}: completed repeatable quest appears in the legacy single-stack tracker row`,
          );
        } finally {
          await runtime.dispose();
        }
      } finally {
        await rm(dataDir, { recursive: true, force: true });
      }
    }
  }
});
