import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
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
import {
  MAX_QUEST_REQUIREMENT_ID_LENGTH,
  resolveHostConfig,
  type NpcDefinition,
  type NpcDialogueChoiceDefinition,
  type NpcDialogueNodeDefinition,
  type NpcDialogueTreeDefinition,
  type NpcQuestDefinition,
  type WorldDefinition,
} from "../src/config.js";
import {
  manifestForWorld,
  WorldRuntime,
  type InterestPayload,
  type SessionTransport,
} from "../src/runtime.js";
import {
  ensureStoredPlayer,
  setStoredQuestStatus,
  softStateOf,
  validateWorldSave,
} from "../src/state.js";

const HOST_KEYS = serverKeypairFromHex("77".repeat(32));
const PLAYER_A_KEYS = serverKeypairFromHex("33".repeat(32));
const PLAYER_B_KEYS = serverKeypairFromHex("44".repeat(32));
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
const ELDER_POSE = { x: 4.5, z: 0.5 };
const SPAWN = { x: 1, z: 0.5 };
const ENERGY = { max: 10, starting: 4, plantCost: 1, waterCost: 1, harvestCost: 1, regenPerSecond: 0 };
/** Exact locked-accept failure required by the host protocol. */
const QUEST_LOCKED = { code: "quest_locked", error: "Finish the earlier errand first." };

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
// Config helpers
// ---------------------------------------------------------------------------

function resolveQuestHost(worlds: WorldDefinition[], dataDir = "/tmp/creaton-npc-quest-chains-config-unused") {
  return resolveHostConfig({
    serverId: "npc-quest-chains-test",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-chains-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds,
  });
}

function gardenWorld(npcs: NpcDefinition[]): WorldDefinition {
  return {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    spawn: { ...SPAWN },
    garden: { growSeconds: 0, energy: { ...ENERGY } },
    npcs,
  };
}

function worldWith(npcs: unknown[]): WorldDefinition {
  return {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    spawn: { ...SPAWN },
    garden: { growSeconds: 0, energy: { ...ENERGY } },
    npcs: npcs as NpcDefinition[],
  };
}

function resolveConfig(npcs: unknown[], extraWorlds: WorldDefinition[] = []) {
  return resolveQuestHost([worldWith(npcs), ...extraWorlds]);
}

/** Dialogue tree with one accept and one complete choice per quest id, at most four choices per node. */
function treeFor(accept: string[], complete: string[]): NpcDialogueTreeDefinition {
  const choices: NpcDialogueChoiceDefinition[] = [
    ...accept.map(
      (id, index): NpcDialogueChoiceDefinition => ({
        id: `a${index}`,
        label: `Accept ${id}.`,
        next: "hub",
        acceptQuest: id,
      }),
    ),
    ...complete.map(
      (id, index): NpcDialogueChoiceDefinition => ({
        id: `c${index}`,
        label: `Complete ${id}.`,
        next: "hub",
        completeQuest: id,
      }),
    ),
  ];
  const nodes: NpcDialogueNodeDefinition[] = [];
  for (let start = 0; start < choices.length; start += 4) {
    nodes.push({
      id: start === 0 ? "hub" : `n${start}`,
      text: "Work?",
      choices: choices.slice(start, start + 4),
    });
  }
  return { start: "hub", nodes };
}

function rawQuest(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    title: `Quest ${id}`,
    need: { item: "turnip", count: 1 },
    reward: { items: { carrot: 1 } },
    ...overrides,
  };
}

function questNpc(
  id: string,
  quests: unknown[],
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const ids = quests.map((quest) => (quest as { id: string }).id);
  return {
    id,
    name: id === "guide" ? "Guide" : `NPC ${id}`,
    kind: "guide",
    route: [{ x: 0, z: 0 }],
    ...overrides,
    dialogueTree: overrides.dialogueTree ?? treeFor(ids, ids),
    quests,
  };
}

function assertRejected(
  npcs: unknown[],
  pattern: RegExp,
  message: string,
  extraWorlds: WorldDefinition[] = [],
): void {
  assert.throws(() => resolveConfig(npcs, extraWorlds), pattern, message);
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

async function makeRuntime(label: string, world: WorldDefinition) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-quest-chains-${label}-`));
  const clock = makeClock();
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
      nonce: `npc-quest-chains-auth-${authCounter}`,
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
    commandId: `npc-quest-chains-cmd-${commandCounter}`,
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

/**
 * Start a conversation and select one choice, letting the per-session talk
 * cooldown elapse on both sides. Used only where a same-timestamp probe is not
 * what the test is about.
 */
async function talkAndChoose(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  npcId: string,
  choiceId: string,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  clock.advance(250);
  await talkAs(runtime, sessionId, playerPubkey, npcId, clock);
  clock.advance(250);
  return talkChoiceAs(runtime, sessionId, playerPubkey, npcId, choiceId, clock);
}

function failureOf(result: CommandResult): { code?: string; error: string } {
  if (result.ok) throw new Error(`expected a failed command, got ${JSON.stringify(result)}`);
  return { code: result.code, error: result.error };
}

function successResultOf(result: CommandResult): JsonValue {
  if (!result.ok) throw new Error(`expected a successful command, got ${JSON.stringify(result)}`);
  return result.result;
}

function standAt(runtime: WorldRuntime, pubkey: string, pose: { x: number; z: number }): void {
  const player = runtime.state.players[pubkey]!;
  player.x = pose.x;
  player.z = pose.z;
}

/** JSON round-trip so null-prototype quest maps can be compared with plain object literals. */
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

// ---------------------------------------------------------------------------
// Runtime worlds
// ---------------------------------------------------------------------------

/** One NPC with two quests: `second` requires `first` on the same NPC. */
function sameNpcChainWorld(): WorldDefinition {
  const quests: NpcQuestDefinition[] = [
    { id: "first", title: "First Errand", need: { item: "turnip", count: 1 }, reward: { items: { carrot: 1 } } },
    {
      id: "second",
      title: "Second Errand",
      need: { item: "carrot", count: 1 },
      reward: { items: { tomato: 2 } },
      requires: { npcId: "guide", questId: "first" },
    },
  ];
  return gardenWorld([
    {
      id: "guide",
      name: "Guide",
      kind: "guide",
      route: [{ ...GUIDE_POSE }],
      speed: 1.5,
      loop: true,
      dialogueTree: treeFor(["first", "second"], ["first", "second"]),
      quests,
    },
  ]);
}

/**
 * Two NPCs in a cross-NPC chain: the elder's `return` requires the guide's
 * `fetch`. `fetch` has no prerequisite, so accepting it also covers plain
 * (pre-requires) quest behavior.
 */
function crossNpcChainWorld(withRequires = true): WorldDefinition {
  const fetchQuest: NpcQuestDefinition = {
    id: "fetch",
    title: "Fetch Turnip",
    need: { item: "turnip", count: 1 },
    reward: { items: { carrot: 2 } },
  };
  const returnQuest: NpcQuestDefinition = {
    id: "return",
    title: "Return Carrot",
    need: { item: "carrot", count: 1 },
    reward: { items: { tomato: 2 } },
    ...(withRequires ? { requires: { npcId: "guide", questId: "fetch" } } : {}),
  };
  return gardenWorld([
    {
      id: "guide",
      name: "Guide",
      kind: "guide",
      route: [{ ...GUIDE_POSE }],
      speed: 1.5,
      loop: true,
      dialogueTree: treeFor(["fetch"], ["fetch"]),
      quests: [fetchQuest],
    },
    {
      id: "elder",
      name: "Elder",
      kind: "elder",
      route: [{ ...ELDER_POSE }],
      speed: 1.5,
      loop: true,
      dialogueTree: treeFor(["return"], ["return"]),
      quests: [returnQuest],
    },
  ]);
}

/** One NPC with two repeatable quests: `second` requires `first` on the same NPC. */
function repeatableChainWorld(): WorldDefinition {
  const quests: NpcQuestDefinition[] = [
    {
      id: "first",
      title: "First Errand",
      need: { item: "turnip", count: 1 },
      reward: { items: { carrot: 1 } },
      repeatable: true,
    },
    {
      id: "second",
      title: "Second Errand",
      need: { item: "carrot", count: 1 },
      reward: { items: { tomato: 2 } },
      requires: { npcId: "guide", questId: "first" },
      repeatable: true,
    },
  ];
  return gardenWorld([
    {
      id: "guide",
      name: "Guide",
      kind: "guide",
      route: [{ ...GUIDE_POSE }],
      speed: 1.5,
      loop: true,
      dialogueTree: treeFor(["first", "second"], ["first", "second"]),
      quests,
    },
  ]);
}

// ---------------------------------------------------------------------------
// Configuration and validation
// ---------------------------------------------------------------------------

test("npc quest prerequisites resolve same-NPC and cross-NPC references and are omitted when absent", () => {
  const resolved = resolveConfig([
    questNpc("guide", [
      rawQuest("first"),
      rawQuest("second", { requires: { npcId: "guide", questId: "first" } }),
    ]),
    questNpc("elder", [rawQuest("return", { requires: { npcId: "guide", questId: "second" } })]),
  ]);
  const resolvedGuide = resolved.worlds[0]!.npcs[0]!;
  const resolvedElder = resolved.worlds[0]!.npcs[1]!;

  assert.deepEqual(resolvedGuide.quests, [
    {
      id: "first",
      title: "Quest first",
      need: { items: [{ item: "turnip", count: 1 }] },
      reward: { items: { carrot: 1 }, energy: null },
      repeatable: false,
      timeLimitSeconds: null,
    },
    {
      id: "second",
      title: "Quest second",
      need: { items: [{ item: "turnip", count: 1 }] },
      reward: { items: { carrot: 1 }, energy: null },
      repeatable: false,
      timeLimitSeconds: null,
      requires: { npcId: "guide", questId: "first" },
    },
  ]);
  // A quest without `requires` keeps its exact pre-requires shape.
  assert.equal(Object.hasOwn(resolvedGuide.quests![0]!, "requires"), false);
  assert.deepEqual(Object.keys(resolvedGuide.quests![0]!), [
    "id",
    "title",
    "need",
    "reward",
    "repeatable",
    "timeLimitSeconds",
  ]);
  assert.deepEqual(Object.keys(resolvedGuide.quests![1]!), [
    "id",
    "title",
    "need",
    "reward",
    "repeatable",
    "timeLimitSeconds",
    "requires",
  ]);
  assert.deepEqual(resolvedElder.quests, [
    {
      id: "return",
      title: "Quest return",
      need: { items: [{ item: "turnip", count: 1 }] },
      reward: { items: { carrot: 1 }, energy: null },
      repeatable: false,
      timeLimitSeconds: null,
      requires: { npcId: "guide", questId: "second" },
    },
  ]);
});

test("prerequisite ids are trimmed, unknown fields dropped and capped at 32 characters", () => {
  assert.equal(MAX_QUEST_REQUIREMENT_ID_LENGTH, 32);

  const resolved = resolveConfig([
    questNpc("guide", [
      rawQuest(" target "),
      rawQuest("dep", {
        requires: { npcId: " guide ", questId: " target ", note: "ignored", extra: 1 },
        icon: "ignored",
      }),
    ]),
  ]);
  const dependent = resolved.worlds[0]!.npcs[0]!.quests![1]!;
  assert.deepEqual(dependent.requires, { npcId: "guide", questId: "target" });
  assert.deepEqual(Object.keys(dependent.requires!), ["npcId", "questId"]);
  assert.deepEqual(Object.keys(dependent), [
    "id",
    "title",
    "need",
    "reward",
    "repeatable",
    "timeLimitSeconds",
    "requires",
  ]);
  assert.equal("icon" in dependent, false);
  assert.equal("note" in dependent.requires!, false);

  // 32-character ids are accepted on both sides of the reference.
  const longNpcId = "n".repeat(MAX_QUEST_REQUIREMENT_ID_LENGTH);
  const longQuestId = "q".repeat(MAX_QUEST_REQUIREMENT_ID_LENGTH);
  const atCaps = resolveConfig([
    questNpc(longNpcId, [rawQuest(longQuestId)]),
    questNpc("guide", [rawQuest("dep", { requires: { npcId: longNpcId, questId: longQuestId } })]),
  ]);
  assert.deepEqual(atCaps.worlds[0]!.npcs[1]!.quests![0]!.requires, {
    npcId: longNpcId,
    questId: longQuestId,
  });
});

test("malformed prerequisite fields fail startup with requires errors", () => {
  const cases: Array<[string, unknown, RegExp]> = [
    ["array requires", [], /world-host: npc "guide" quests\[0\]\.requires must be an object$/],
    ["string requires", "guide", /world-host: npc "guide" quests\[0\]\.requires must be an object$/],
    ["number requires", 7, /world-host: npc "guide" quests\[0\]\.requires must be an object$/],
    ["null requires", null, /world-host: npc "guide" quests\[0\]\.requires must be an object$/],
    [
      "missing npcId",
      { questId: "q1" },
      /world-host: npc "guide" quests\[0\]\.requires\.npcId must be a non-empty string$/,
    ],
    [
      "empty npcId",
      { npcId: "", questId: "q1" },
      /world-host: npc "guide" quests\[0\]\.requires\.npcId must be a non-empty string$/,
    ],
    [
      "whitespace npcId",
      { npcId: "   ", questId: "q1" },
      /world-host: npc "guide" quests\[0\]\.requires\.npcId must be a non-empty string$/,
    ],
    [
      "number npcId",
      { npcId: 7, questId: "q1" },
      /world-host: npc "guide" quests\[0\]\.requires\.npcId must be a non-empty string$/,
    ],
    [
      "null npcId",
      { npcId: null, questId: "q1" },
      /world-host: npc "guide" quests\[0\]\.requires\.npcId must be a non-empty string$/,
    ],
    [
      "missing questId",
      { npcId: "guide" },
      /world-host: npc "guide" quests\[0\]\.requires\.questId must be a non-empty string$/,
    ],
    [
      "empty questId",
      { npcId: "guide", questId: "" },
      /world-host: npc "guide" quests\[0\]\.requires\.questId must be a non-empty string$/,
    ],
    [
      "whitespace questId",
      { npcId: "guide", questId: "   " },
      /world-host: npc "guide" quests\[0\]\.requires\.questId must be a non-empty string$/,
    ],
    [
      "number questId",
      { npcId: "guide", questId: 7 },
      /world-host: npc "guide" quests\[0\]\.requires\.questId must be a non-empty string$/,
    ],
    [
      "array questId",
      { npcId: "guide", questId: ["q1"] },
      /world-host: npc "guide" quests\[0\]\.requires\.questId must be a non-empty string$/,
    ],
    [
      "long npcId",
      { npcId: "n".repeat(MAX_QUEST_REQUIREMENT_ID_LENGTH + 1), questId: "q1" },
      /world-host: npc "guide" quests\[0\]\.requires\.npcId must be at most 32 characters$/,
    ],
    [
      "long questId",
      { npcId: "guide", questId: "q".repeat(MAX_QUEST_REQUIREMENT_ID_LENGTH + 1) },
      /world-host: npc "guide" quests\[0\]\.requires\.questId must be at most 32 characters$/,
    ],
  ];
  for (const [label, requires, pattern] of cases) {
    assertRejected([questNpc("guide", [rawQuest("q1", { requires })])], pattern, label);
  }
});

test("prerequisites must name an NPC in the same world and a quest that NPC defines", () => {
  assertRejected(
    [questNpc("guide", [rawQuest("q1", { requires: { npcId: "ghost", questId: "x" } })])],
    /world-host: npc "guide" quests\[0\]\.requires\.npcId must name an NPC in this world, got "ghost"$/,
    "unknown NPC",
  );

  // An NPC that exists only in another world does not satisfy a same-world reference.
  const otherWorld: WorldDefinition = {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    npcs: [{ id: "other", name: "Other", route: [{ x: 0, z: 0 }] }],
  };
  assertRejected(
    [questNpc("guide", [rawQuest("q1", { requires: { npcId: "other", questId: "x" } })])],
    /world-host: npc "guide" quests\[0\]\.requires\.npcId must name an NPC in this world, got "other"$/,
    "NPC in another world",
    [otherWorld],
  );

  // A known NPC that does not define the named quest.
  assertRejected(
    [
      questNpc("guide", [rawQuest("q1", { requires: { npcId: "elder", questId: "missing" } })]),
      questNpc("elder", [rawQuest("e1")]),
    ],
    /world-host: npc "guide" quests\[0\]\.requires\.questId must name a quest on NPC "elder", got "missing"$/,
    "unknown quest on known NPC",
  );

  // A known NPC that defines no quests at all.
  assertRejected(
    [
      questNpc("guide", [rawQuest("q1", { requires: { npcId: "silent", questId: "q1" } })]),
      { id: "silent", name: "Silent", route: [{ x: 0, z: 0 }] },
    ],
    /world-host: npc "guide" quests\[0\]\.requires\.questId must name a quest on NPC "silent", got "q1"$/,
    "known NPC with no quests",
  );
});

test("self-references and two- or three-node prerequisite cycles fail startup", () => {
  assertRejected(
    [questNpc("guide", [rawQuest("q1", { requires: { npcId: "guide", questId: "q1" } })])],
    /world-host: npc "guide" quests\[0\]\.requires creates a quest dependency cycle: guide\/q1 -> guide\/q1$/,
    "self-reference",
  );

  assertRejected(
    [
      questNpc("guide", [
        rawQuest("q1", { requires: { npcId: "guide", questId: "q2" } }),
        rawQuest("q2", { requires: { npcId: "guide", questId: "q1" } }),
      ]),
    ],
    /world-host: npc "guide" quests\[1\]\.requires creates a quest dependency cycle: guide\/q1 -> guide\/q2 -> guide\/q1$/,
    "two-node cycle on one NPC",
  );

  assertRejected(
    [
      questNpc("guide", [rawQuest("q1", { requires: { npcId: "elder", questId: "e1" } })]),
      questNpc("elder", [rawQuest("e1", { requires: { npcId: "guide", questId: "q1" } })]),
    ],
    /world-host: npc "elder" quests\[0\]\.requires creates a quest dependency cycle: guide\/q1 -> elder\/e1 -> guide\/q1$/,
    "two-node cross-NPC cycle",
  );

  assertRejected(
    [
      questNpc("guide", [
        rawQuest("q1", { requires: { npcId: "guide", questId: "q2" } }),
        rawQuest("q2", { requires: { npcId: "guide", questId: "q3" } }),
        rawQuest("q3", { requires: { npcId: "guide", questId: "q1" } }),
      ]),
    ],
    /world-host: npc "guide" quests\[2\]\.requires creates a quest dependency cycle: guide\/q1 -> guide\/q2 -> guide\/q3 -> guide\/q1$/,
    "three-node cycle",
  );
});

test("multi-level prerequisite chains across NPCs resolve", () => {
  const resolved = resolveConfig([
    questNpc("guide", [
      rawQuest("q1"),
      rawQuest("q2", { requires: { npcId: "guide", questId: "q1" } }),
      rawQuest("q3", { requires: { npcId: "guide", questId: "q2" } }),
    ]),
    questNpc("elder", [rawQuest("e1", { requires: { npcId: "guide", questId: "q3" } })]),
  ]);
  const guide = resolved.worlds[0]!.npcs[0]!;
  const elder = resolved.worlds[0]!.npcs[1]!;
  assert.equal(Object.hasOwn(guide.quests![0]!, "requires"), false);
  assert.deepEqual(guide.quests![1]!.requires, { npcId: "guide", questId: "q1" });
  assert.deepEqual(guide.quests![2]!.requires, { npcId: "guide", questId: "q2" });
  assert.deepEqual(elder.quests![0]!.requires, { npcId: "guide", questId: "q3" });
});

test("cross-NPC prerequisites do not relax same-NPC effect and accept/complete coverage rules", () => {
  // The elder's tree may not accept a quest that lives on the guide.
  assertRejected(
    [
      questNpc("guide", [rawQuest("fetch")]),
      {
        id: "elder",
        name: "Elder",
        route: [{ x: 0, z: 0 }],
        dialogueTree: treeFor(["fetch"], ["return"]),
        quests: [rawQuest("return", { requires: { npcId: "guide", questId: "fetch" } })],
      },
    ],
    /world-host: npc "elder" quests dialogueTree\.nodes\[0\]\.choices\[0\]\.acceptQuest must name a quest on this NPC, got "fetch"$/,
    "cross-NPC accept effect",
  );

  // Every quest still needs its own accept and complete choice even with a prerequisite.
  assertRejected(
    [
      questNpc("guide", [rawQuest("fetch")]),
      {
        id: "elder",
        name: "Elder",
        route: [{ x: 0, z: 0 }],
        dialogueTree: treeFor(["return"], []),
        quests: [rawQuest("return", { requires: { npcId: "guide", questId: "fetch" } })],
      },
    ],
    /world-host: npc "elder" quests quest "return" is not completed by any dialogueTree choice$/,
    "dependent quest still needs a complete choice",
  );
});

// ---------------------------------------------------------------------------
// Runtime: accept lock, idempotency and chains
// ---------------------------------------------------------------------------

test("a first accept is locked until its prerequisite is done, with no state, node, event or cooldown change", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("locked-before-done", sameNpcChainWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 1, carrot: 3 };
    const energyBefore = player.energy;
    standAt(runtime, PLAYER_A, GUIDE_POSE);

    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    const at = clock.seconds();
    const before = plain(player);
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "a1", clock)), QUEST_LOCKED);
    assert.deepEqual(plain(player), before, "locked accept mutates no player state");
    assert.equal(player.energy, energyBefore, "energy is untouched");
    assert.deepEqual(player.inventory, { turnip: 1, carrot: 3 }, "inventory is untouched");
    assert.equal(Object.hasOwn(player, "quests"), false, "no quest map is created");
    assert.equal(a.countEvents("npc:talk"), 1, "no node advance and no talk event");
    assert.equal(a.countEvents("quest"), 0);
    assert.equal(a.countEvents("player:action"), 1);

    // Same timestamp: the failed lock stamped no cooldown and left the hub node
    // active, so accepting the quest without a prerequisite still works.
    const accepted = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "a0", clock));
    assert.deepEqual(accepted, {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "Work?",
      nodeId: "hub",
      choices: [
        { id: "a0", label: "Accept first." },
        { id: "a1", label: "Accept second." },
        { id: "c0", label: "Complete first." },
        { id: "c1", label: "Complete second." },
      ],
      quest: { npcId: "guide", questId: "first", status: "accepted" },
      at,
    });
    assert.deepEqual(plain(player.quests), { guide: { first: "active" } });
    assert.equal(a.countEvents("quest"), 1);
    assert.equal(a.countEvents("npc:talk"), 2);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a prerequisite that is only active still locks, and a completed one unlocks the accept", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("locked-while-active", sameNpcChainWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    standAt(runtime, PLAYER_A, GUIDE_POSE);
    await talkAndChoose(runtime, "sA", PLAYER_A, "guide", "a0", clock);
    assert.deepEqual(plain(player.quests), { guide: { first: "active" } });

    clock.advance(250);
    const before = plain(player);
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "a1", clock)), QUEST_LOCKED);
    assert.deepEqual(plain(player), before, "an active prerequisite still locks without mutation");
    assert.equal(a.countEvents("quest"), 1, "the locked reply emits no quest event");
    assert.equal(a.countEvents("npc:talk"), 2, "the locked reply emits no talk event");

    // Same timestamp: finishing the prerequisite is allowed because the locked
    // attempt consumed neither the cooldown nor the active node, and it unlocks.
    player.inventory.turnip = 1;
    const completed = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "c0", clock));
    assert.deepEqual((completed as Record<string, unknown>).quest, {
      npcId: "guide",
      questId: "first",
      status: "completed",
    });
    assert.equal(player.quests!.guide!.first, "done");
    clock.advance(250);
    const unlocked = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "a1", clock));
    assert.deepEqual((unlocked as Record<string, unknown>).quest, {
      npcId: "guide",
      questId: "second",
      status: "accepted",
    });
    assert.equal(player.quests!.guide!.second, "active");
    assert.deepEqual(
      a.events("quest").map((event) => [event.data.questId, event.data.status]),
      [
        ["first", "accepted"],
        ["first", "completed"],
        ["second", "accepted"],
      ],
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("accept of an already-active or done quest stays idempotent with odd prerequisite state", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("idempotent-chain", crossNpcChainWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    await talkAndChoose(runtime, "sA", PLAYER_A, "guide", "a0", clock);
    player.inventory.turnip = 1;
    await talkAndChoose(runtime, "sA", PLAYER_A, "guide", "c0", clock);
    standAt(runtime, PLAYER_A, ELDER_POSE);
    await talkAndChoose(runtime, "sA", PLAYER_A, "elder", "a0", clock);
    assert.deepEqual(plain(player.quests), { guide: { fetch: "done" }, elder: { return: "active" } });
    assert.equal(a.countEvents("quest"), 3);

    // The prerequisite regresses to active: accepting the already-active quest
    // still advances the reply normally, with no quest event or reset.
    player.quests!.guide!.fetch = "active";
    const activeAgain = successResultOf(await talkAndChoose(runtime, "sA", PLAYER_A, "elder", "a0", clock)) as Record<
      string,
      unknown
    >;
    assert.equal(activeAgain.nodeId, "hub");
    assert.equal("quest" in activeAgain, false);
    assert.equal(player.quests!.elder!.return, "active");
    assert.equal(a.countEvents("quest"), 3);

    // Complete the second quest, then erase the prerequisite entirely: a done
    // quest stays done and the accept remains an idempotent no-op.
    player.quests!.guide!.fetch = "done";
    await talkAndChoose(runtime, "sA", PLAYER_A, "elder", "c0", clock);
    assert.equal(player.quests!.elder!.return, "done");
    assert.equal(a.countEvents("quest"), 4);
    delete player.quests!.guide;
    const doneAgain = successResultOf(await talkAndChoose(runtime, "sA", PLAYER_A, "elder", "a0", clock)) as Record<
      string,
      unknown
    >;
    assert.equal("quest" in doneAgain, false);
    assert.equal(doneAgain.nodeId, "hub");
    assert.equal(player.quests!.elder!.return, "done");
    assert.equal(a.countEvents("quest"), 4);
    assert.deepEqual(
      a.events("quest").map((event) => [event.data.questId, event.data.status]),
      [
        ["fetch", "accepted"],
        ["fetch", "completed"],
        ["return", "accepted"],
        ["return", "completed"],
      ],
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a done repeatable dependent quest re-runs its prerequisite gate on re-accept, locking while the prerequisite is active", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("repeatable-chain", repeatableChainWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    standAt(runtime, PLAYER_A, GUIDE_POSE);

    // First accept of the dependent quest is locked while `first` is missing.
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "a1", clock)), QUEST_LOCKED);
    assert.equal(Object.hasOwn(player, "quests"), false);
    assert.equal(a.countEvents("quest"), 0);
    assert.equal(a.countEvents("npc:talk"), 1);

    // Same timestamp: the locked reply consumed neither the cooldown nor the
    // hub node, so the independent repeatable prerequisite can be accepted.
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "a0", clock)).ok, true);
    assert.deepEqual(plain(player.quests), { guide: { first: "active" } });

    // An active (not done) prerequisite still locks the first accept.
    clock.advance(250);
    const beforeActiveLock = plain(player);
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "a1", clock)), QUEST_LOCKED);
    assert.deepEqual(plain(player), beforeActiveLock, "an active prerequisite locks without mutation");
    assert.equal(a.countEvents("quest"), 1);
    assert.equal(a.countEvents("npc:talk"), 2);

    // Completing `first` unlocks the dependent quest.
    player.inventory.turnip = 1;
    clock.advance(250);
    const firstDone = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "c0", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(firstDone.quest, { npcId: "guide", questId: "first", status: "completed" });
    assert.deepEqual(player.inventory, { carrot: 1 });
    clock.advance(250);
    const secondAccepted = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "a1", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(secondAccepted.quest, { npcId: "guide", questId: "second", status: "accepted" });
    assert.deepEqual(plain(player.quests), { guide: { first: "done", second: "active" } });

    // Completing `second` marks it done; it can be re-accepted while its
    // prerequisite is done.
    clock.advance(250);
    await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "c1", clock);
    assert.deepEqual(plain(player.quests), { guide: { first: "done", second: "done" } });
    assert.deepEqual(player.inventory, { tomato: 2 });
    await talkAndChoose(runtime, "sA", PLAYER_A, "guide", "a1", clock);
    assert.deepEqual(plain(player.quests), { guide: { first: "done", second: "active" } });
    assert.equal(a.countEvents("quest"), 5);

    // Complete `second` again, then re-accept the repeatable prerequisite so
    // it is active while `second` is done.
    player.inventory.carrot = 1;
    await talkAndChoose(runtime, "sA", PLAYER_A, "guide", "c1", clock);
    assert.equal(player.quests!.guide!.second, "done");
    await talkAndChoose(runtime, "sA", PLAYER_A, "guide", "a0", clock);
    assert.deepEqual(plain(player.quests), { guide: { first: "active", second: "done" } });
    assert.equal(a.countEvents("quest"), 7);

    // Re-accepting the done dependent quest re-runs the gate: with `first`
    // active it is locked and mutates nothing. The failed re-accept stamped no
    // cooldown and left the hub node active.
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    const beforeReacceptLock = plain(player);
    const questsBefore = a.countEvents("quest");
    const talksBefore = a.countEvents("npc:talk");
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "a1", clock)), QUEST_LOCKED);
    assert.deepEqual(plain(player), beforeReacceptLock, "a locked re-accept mutates nothing");
    assert.equal(a.countEvents("quest"), questsBefore);
    assert.equal(a.countEvents("npc:talk"), talksBefore);

    // Completion is unaffected by the active prerequisite: `first` can still
    // be finished at the same timestamp (the failed re-accept stamped no
    // cooldown), and the next re-accept is now unlocked.
    player.inventory = { tomato: 4, turnip: 1 };
    const completed = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "c0", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(completed.quest, { npcId: "guide", questId: "first", status: "completed" });
    clock.advance(250);
    const reaccepted = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "a1", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(reaccepted.quest, { npcId: "guide", questId: "second", status: "accepted" });
    assert.deepEqual(plain(player.quests), { guide: { first: "done", second: "active" } });

    // Re-accept the prerequisite while `second` is active: an already-active
    // quest is not re-gated, and completing `second` still succeeds while its
    // prerequisite is active.
    await talkAndChoose(runtime, "sA", PLAYER_A, "guide", "a0", clock);
    assert.deepEqual(plain(player.quests), { guide: { first: "active", second: "active" } });
    await talkAndChoose(runtime, "sA", PLAYER_A, "guide", "c1", clock);
    assert.deepEqual(plain(player.quests), { guide: { first: "active", second: "done" } });
    assert.deepEqual(player.inventory, { tomato: 6 });
    assert.deepEqual(
      a.events("quest").map((event) => [event.data.questId, event.data.status]),
      [
        ["first", "accepted"],
        ["first", "completed"],
        ["second", "accepted"],
        ["second", "completed"],
        ["second", "accepted"],
        ["second", "completed"],
        ["first", "accepted"],
        ["first", "completed"],
        ["second", "accepted"],
        ["first", "accepted"],
        ["second", "completed"],
      ],
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a cross-NPC chain unlocks after the earlier quest is done and tracks both in config order", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("cross-chain", crossNpcChainWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.quests, [], "unaccepted locked quests are not listed");
    const player = runtime.state.players[PLAYER_A]!;

    // The guide's quest has no prerequisite, so it can be accepted right away.
    assert.equal(Object.hasOwn(runtime.world.npcs[0]!.quests![0]!, "requires"), false);
    await talkAndChoose(runtime, "sA", PLAYER_A, "guide", "a0", clock);
    assert.deepEqual(plain(player.quests), { guide: { fetch: "active" } });

    // While the prerequisite is only active, the elder's quest is locked and
    // leaves no state, event or tracker trace.
    standAt(runtime, PLAYER_A, ELDER_POSE);
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "elder", clock);
    clock.advance(250);
    const before = plain(player);
    const talksBefore = a.countEvents("npc:talk");
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "elder", "a0", clock)), QUEST_LOCKED);
    assert.deepEqual(plain(player), before);
    assert.equal(a.countEvents("npc:talk"), talksBefore);
    runtime.tick(100);
    assert.deepEqual(
      a.latestInterest().self.quests?.map((quest) => [quest.npcId, quest.questId, quest.status]),
      [["guide", "fetch", "active"]],
      "the locked elder quest is absent from interest",
    );

    // Complete the guide's fetch, which grants the carrots needed later.
    player.inventory.turnip = 1;
    standAt(runtime, PLAYER_A, GUIDE_POSE);
    await talkAndChoose(runtime, "sA", PLAYER_A, "guide", "c0", clock);
    assert.equal(player.quests!.guide!.fetch, "done");
    assert.deepEqual(player.inventory, { carrot: 2 });

    // The elder's return now unlocks across the NPC boundary.
    standAt(runtime, PLAYER_A, ELDER_POSE);
    await talkAndChoose(runtime, "sA", PLAYER_A, "elder", "a0", clock);
    assert.deepEqual(plain(player.quests), { guide: { fetch: "done" }, elder: { return: "active" } });

    // Tracker rows follow NPC config order then quest config order; `have` is capped.
    player.inventory.carrot = 5;
    runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.quests, [
      {
        npcId: "guide",
        npcName: "Guide",
        questId: "fetch",
        title: "Fetch Turnip",
        item: "turnip",
        count: 1,
        have: 0,
        status: "done",
        reward: { items: { carrot: 2 }, energy: null },
      },
      {
        npcId: "elder",
        npcName: "Elder",
        questId: "return",
        title: "Return Carrot",
        item: "carrot",
        count: 1,
        have: 1,
        status: "active",
        reward: { items: { tomato: 2 }, energy: null },
      },
    ]);

    // Completing the second quest consumes its need and grants its reward.
    await talkAndChoose(runtime, "sA", PLAYER_A, "elder", "c0", clock);
    assert.equal(player.quests!.elder!.return, "done");
    assert.equal(player.inventory.carrot, 4);
    assert.equal((player.inventory as Record<string, number>).tomato, 2);
    runtime.tick(100);
    assert.deepEqual(
      a.latestInterest().self.quests?.map((quest) => [quest.questId, quest.status]),
      [
        ["fetch", "done"],
        ["return", "done"],
      ],
    );
    assert.deepEqual(
      a.events("quest").map((event) => [event.data.questId, event.data.status]),
      [
        ["fetch", "accepted"],
        ["fetch", "completed"],
        ["return", "accepted"],
        ["return", "completed"],
      ],
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("multi-item quests work with cross-NPC prerequisites, all-or-nothing hand-in and ordered tracker rows", async () => {
  const world = gardenWorld([
    {
      id: "guide",
      name: "Guide",
      kind: "guide",
      route: [{ ...GUIDE_POSE }],
      speed: 1.5,
      loop: true,
      dialogueTree: treeFor(["gather"], ["gather"]),
      quests: [
        {
          id: "gather",
          title: "Gather Basket",
          need: { items: { turnip: 1, carrot: 1 } },
          reward: { items: { carrot: 2 } },
        },
      ],
    },
    {
      id: "elder",
      name: "Elder",
      kind: "elder",
      route: [{ ...ELDER_POSE }],
      speed: 1.5,
      loop: true,
      dialogueTree: treeFor(["deliver"], ["deliver"]),
      quests: [
        {
          id: "deliver",
          title: "Deliver Basket",
          need: { items: { carrot: 2, tomato: 1 } },
          reward: { items: { tomato: 2 } },
          requires: { npcId: "guide", questId: "gather" },
        },
      ],
    },
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("multi-cross-npc", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;

    // Accept and partially fill the first multi-item quest: the hand-in is
    // refused with nothing consumed, and the elder's dependent quest stays
    // locked until the first quest is actually done.
    standAt(runtime, PLAYER_A, GUIDE_POSE);
    await talkAndChoose(runtime, "sA", PLAYER_A, "guide", "a0", clock);
    assert.deepEqual(plain(player.quests), { guide: { gather: "active" } });
    player.inventory = { turnip: 1 };
    clock.advance(250);
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "c0", clock)),
      { code: "quest_not_ready", error: "You don't have everything for that errand yet." },
    );
    assert.deepEqual(player.inventory, { turnip: 1 });
    assert.equal(player.quests!.guide!.gather, "active");

    standAt(runtime, PLAYER_A, ELDER_POSE);
    assert.deepEqual(failureOf(await talkAndChoose(runtime, "sA", PLAYER_A, "elder", "a0", clock)), QUEST_LOCKED);
    assert.equal(Object.hasOwn(player.quests!, "elder"), false, "the locked elder quest stores nothing");
    assert.equal(a.countEvents("quest"), 1);

    // Completing the first multi-item quest consumes both stacks and grants
    // the carrots the elder's multi-item quest requires.
    standAt(runtime, PLAYER_A, GUIDE_POSE);
    player.inventory = { turnip: 1, carrot: 1 };
    await talkAndChoose(runtime, "sA", PLAYER_A, "guide", "c0", clock);
    assert.equal(player.quests!.guide!.gather, "done");
    assert.deepEqual(player.inventory, { carrot: 2 });

    standAt(runtime, PLAYER_A, ELDER_POSE);
    await talkAndChoose(runtime, "sA", PLAYER_A, "elder", "a0", clock);
    assert.deepEqual(plain(player.quests), { guide: { gather: "done" }, elder: { deliver: "active" } });

    // Plenty of carrots but no tomato: the dependent multi-item hand-in fails
    // atomically and leaves the active node and cooldown usable.
    player.inventory = { carrot: 3 };
    clock.advance(250);
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "elder", "c0", clock)),
      { code: "quest_not_ready", error: "You don't have everything for that errand yet." },
    );
    assert.deepEqual(player.inventory, { carrot: 3 });
    assert.equal(player.quests!.elder!.deliver, "active");

    // Tracker rows in NPC then quest config order, with per-stack have values
    // capped at the requirement.
    runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.quests, [
      {
        npcId: "guide",
        npcName: "Guide",
        questId: "gather",
        title: "Gather Basket",
        items: [
          { item: "turnip", count: 1, have: 0 },
          { item: "carrot", count: 1, have: 1 },
        ],
        status: "done",
        reward: { items: { carrot: 2 }, energy: null },
      },
      {
        npcId: "elder",
        npcName: "Elder",
        questId: "deliver",
        title: "Deliver Basket",
        items: [
          { item: "carrot", count: 2, have: 2 },
          { item: "tomato", count: 1, have: 0 },
        ],
        status: "active",
        reward: { items: { tomato: 2 }, energy: null },
      },
    ]);

    // Fill the missing tomato at the same timestamp: the refused hand-in did
    // not consume the cooldown or advance the node, so the chain completes.
    player.inventory = { carrot: 3, tomato: 1 };
    const done = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "elder", "c0", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(done.quest, { npcId: "elder", questId: "deliver", status: "completed" });
    assert.deepEqual(player.inventory, { carrot: 1, tomato: 2 });
    assert.equal(player.quests!.elder!.deliver, "done");

    runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.quests, [
      {
        npcId: "guide",
        npcName: "Guide",
        questId: "gather",
        title: "Gather Basket",
        items: [
          { item: "turnip", count: 1, have: 0 },
          { item: "carrot", count: 1, have: 1 },
        ],
        status: "done",
        reward: { items: { carrot: 2 }, energy: null },
      },
      {
        npcId: "elder",
        npcName: "Elder",
        questId: "deliver",
        title: "Deliver Basket",
        items: [
          { item: "carrot", count: 2, have: 1 },
          { item: "tomato", count: 1, have: 1 },
        ],
        status: "done",
        reward: { items: { tomato: 2 }, energy: null },
      },
    ]);
    assert.deepEqual(
      a.events("quest").map((event) => [event.data.questId, event.data.status]),
      [
        ["gather", "accepted"],
        ["gather", "completed"],
        ["deliver", "accepted"],
        ["deliver", "completed"],
      ],
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("chain progress and prerequisite locks are independent per player", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("per-player", crossNpcChainWorld());
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const playerA = runtime.state.players[PLAYER_A]!;
    const playerB = runtime.state.players[PLAYER_B]!;

    // Ada completes the guide's fetch and accepts the elder's return.
    await talkAndChoose(runtime, "sA", PLAYER_A, "guide", "a0", clock);
    playerA.inventory.turnip = 1;
    await talkAndChoose(runtime, "sA", PLAYER_A, "guide", "c0", clock);
    standAt(runtime, PLAYER_A, ELDER_POSE);
    await talkAndChoose(runtime, "sA", PLAYER_A, "elder", "a0", clock);
    assert.deepEqual(plain(playerA.quests), { guide: { fetch: "done" }, elder: { return: "active" } });

    // Bob's return stays locked even though Ada finished the prerequisite.
    standAt(runtime, PLAYER_B, ELDER_POSE);
    await talkAs(runtime, "sB", PLAYER_B, "elder", clock);
    clock.advance(250);
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sB", PLAYER_B, "elder", "a0", clock)), QUEST_LOCKED);
    assert.equal(Object.hasOwn(playerB, "quests"), false, "Bob gets no quest state from Ada's progress");
    assert.deepEqual(plain(playerA.quests), { guide: { fetch: "done" }, elder: { return: "active" } });

    // Bob accepts his own copy of the first quest; Ada's progress is untouched.
    standAt(runtime, PLAYER_B, GUIDE_POSE);
    await talkAndChoose(runtime, "sB", PLAYER_B, "guide", "a0", clock);
    assert.deepEqual(plain(playerB.quests), { guide: { fetch: "active" } });
    assert.deepEqual(plain(playerA.quests), { guide: { fetch: "done" }, elder: { return: "active" } });

    runtime.tick(100);
    assert.deepEqual(
      a.latestInterest().self.quests?.map((quest) => [quest.questId, quest.status]),
      [
        ["fetch", "done"],
        ["return", "active"],
      ],
    );
    assert.deepEqual(
      b.latestInterest().self.quests?.map((quest) => [quest.questId, quest.status]),
      [["fetch", "active"]],
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("both prerequisite and dependent quest statuses persist across a restart", async () => {
  const clock = makeClock();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-quest-chains-persist-"));
  const world = crossNpcChainWorld();
  try {
    let runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      await talkAndChoose(runtime, "sA", PLAYER_A, "guide", "a0", clock);
      runtime.state.players[PLAYER_A]!.inventory.turnip = 1;
      await talkAndChoose(runtime, "sA", PLAYER_A, "guide", "c0", clock);
      standAt(runtime, PLAYER_A, ELDER_POSE);
      await talkAndChoose(runtime, "sA", PLAYER_A, "elder", "a0", clock);
      await runtime.flush();
      assert.deepEqual(plain(runtime.state.players[PLAYER_A]!.quests), {
        guide: { fetch: "done" },
        elder: { return: "active" },
      });
    } finally {
      await runtime.dispose();
    }

    // First restart: both statuses survive and the chain remains consistent.
    runtime = await openRuntime(dataDir, world, clock);
    try {
      assert.equal(validateWorldSave(runtime.state), true);
      assert.deepEqual(plain(runtime.state.players[PLAYER_A]!.quests), {
        guide: { fetch: "done" },
        elder: { return: "active" },
      });
      const a = new MockTransport();
      await join(runtime, "sA-2", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.deepEqual(
        a.latestInterest().self.quests?.map((quest) => [quest.npcId, quest.questId, quest.status]),
        [
          ["guide", "fetch", "done"],
          ["elder", "return", "active"],
        ],
      );

      // Complete the dependent quest after the restart, then flush again.
      await talkAndChoose(runtime, "sA-2", PLAYER_A, "elder", "c0", clock);
      assert.equal(runtime.state.players[PLAYER_A]!.quests!.elder!.return, "done");
      await runtime.flush();
    } finally {
      await runtime.dispose();
    }

    // Second restart: the dependent completion persisted too.
    runtime = await openRuntime(dataDir, world, clock);
    try {
      assert.equal(validateWorldSave(runtime.state), true);
      assert.deepEqual(plain(runtime.state.players[PLAYER_A]!.quests), {
        guide: { fetch: "done" },
        elder: { return: "done" },
      });
      const a = new MockTransport();
      await join(runtime, "sA-3", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.deepEqual(
        a.latestInterest().self.quests?.map((quest) => [quest.questId, quest.status]),
        [
          ["fetch", "done"],
          ["return", "done"],
        ],
      );
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("soft exports and imports neither carry nor clear prerequisite progress", async () => {
  const world = crossNpcChainWorld();
  const source = await makeRuntime("export-source", world);
  const target = await makeRuntime("export-target", world);
  const fresh = await makeRuntime("export-fresh", world);
  try {
    const a = new MockTransport();
    await join(source.runtime, "sA", a, PLAYER_A_KEYS, source.clock, "Ada");
    await talkAndChoose(source.runtime, "sA", PLAYER_A, "guide", "a0", source.clock);
    source.runtime.state.players[PLAYER_A]!.inventory.turnip = 1;
    await talkAndChoose(source.runtime, "sA", PLAYER_A, "guide", "c0", source.clock);
    standAt(source.runtime, PLAYER_A, ELDER_POSE);
    await talkAndChoose(source.runtime, "sA", PLAYER_A, "elder", "a0", source.clock);

    const envelope = source.runtime.createPlayerExport(PLAYER_A);
    const keys = envelope.payload.entries.map((entry) => entry.key).sort();
    assert.deepEqual(keys, ["displayName", "inventory.carrot"]);
    assert.equal(keys.some((key) => /quest|require/i.test(key)), false, "exports never include quest progress");
    const payload = JSON.stringify(envelope);
    for (const marker of ["fetch", "return", "requires", "quests"]) {
      assert.equal(payload.includes(marker), false, `the export payload never mentions ${marker}`);
    }
    const soft = softStateOf(source.runtime.state.players[PLAYER_A]!);
    assert.equal(Object.keys(soft).some((key) => /quest|require/i.test(key)), false);

    // Merge into a target that already has both statuses: they must survive.
    const targetPlayer = ensureStoredPlayer(target.runtime.state, PLAYER_A, "Ada", 100);
    setStoredQuestStatus(targetPlayer, "guide", "fetch", "done");
    setStoredQuestStatus(targetPlayer, "elder", "return", "active");
    // The source clock advanced past the target's while accepting; give the import a later "now".
    target.clock.advance(1000);
    fresh.clock.advance(1000);
    const merged = target.runtime.importSoft({
      envelope,
      mode: "merge",
      sourceManifest: source.runtime.manifest,
      now: target.clock.seconds(),
    });
    assert.equal(merged.ok, true, JSON.stringify(merged));
    assert.deepEqual(plain(target.runtime.state.players[PLAYER_A]!.quests), {
      guide: { fetch: "done" },
      elder: { return: "active" },
    });
    assert.equal(target.runtime.state.players[PLAYER_A]!.inventory.carrot, 2);

    // A fresh character import carries the soft inventory but no prerequisite
    // completion, so the dependent quest stays locked.
    const freshEnvelope = source.runtime.createPlayerExport(PLAYER_A);
    const created = fresh.runtime.importSoft({
      envelope: freshEnvelope,
      mode: "new-character",
      sourceManifest: source.runtime.manifest,
      now: fresh.clock.seconds(),
    });
    assert.equal(created.ok, true);
    assert.equal(Object.hasOwn(fresh.runtime.state.players[PLAYER_A]!, "quests"), false);
    const f = new MockTransport();
    await join(fresh.runtime, "sF", f, PLAYER_A_KEYS, fresh.clock, "Ada");
    standAt(fresh.runtime, PLAYER_A, ELDER_POSE);
    await talkAs(fresh.runtime, "sF", PLAYER_A, "elder", fresh.clock);
    fresh.clock.advance(250);
    assert.deepEqual(
      failureOf(await talkChoiceAs(fresh.runtime, "sF", PLAYER_A, "elder", "a0", fresh.clock)),
      QUEST_LOCKED,
    );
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

test("prerequisites never change the signed manifest or its gameplay descriptor", () => {
  const withRequires = resolveQuestHost([crossNpcChainWorld(true)]);
  const withoutRequires = resolveQuestHost([crossNpcChainWorld(false)]);
  const withManifest = manifestForWorld(withRequires, withRequires.worlds[0]!, 1_700_000_000);
  const withoutManifest = manifestForWorld(withoutRequires, withoutRequires.worlds[0]!, 1_700_000_000);
  assert.deepEqual(withManifest.gameplay, withoutManifest.gameplay);
  assert.deepEqual({ ...withManifest, signature: "" }, { ...withoutManifest, signature: "" });
  const json = JSON.stringify(withManifest);
  for (const marker of ['"requires"', '"quests"', "fetch", "return"]) {
    assert.equal(json.includes(marker), false, `the signed manifest never carries ${marker}`);
  }
});
