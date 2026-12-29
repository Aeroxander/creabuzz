import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createPlayerSessionProofEvent,
  createPortalTicket,
  serverKeypairFromHex,
  type CommandEnvelope,
  type JsonValue,
  type ServerKeypair,
} from "@creaton/game-framework";
import type { CommandResult } from "@creaton/game-world-sdk";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  MAX_QUEST_STEPS,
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
  type SessionTransport,
} from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";
import {
  MAX_QUEST_STEP,
  deleteStoredQuestStep,
  emptyWorldSave,
  ensureStoredPlayer,
  getStoredQuestAcceptedAt,
  getStoredQuestStep,
  getStoredQuestStatus,
  setStoredQuestStep,
  setStoredQuestStatus,
  softStateOf,
  validateWorldSave,
  type StoredPlayerQuestSteps,
} from "@creaton/game-mmorpg";

const HOST_KEYS = serverKeypairFromHex("66".repeat(32));
const PLAYER_A_KEYS = serverKeypairFromHex("11".repeat(32));
const PLAYER_B_KEYS = serverKeypairFromHex("22".repeat(32));
const PLAYER_C_KEYS = serverKeypairFromHex("33".repeat(32));
const PLAYER_A = PLAYER_A_KEYS.pubkey;
const PLAYER_B = PLAYER_B_KEYS.pubkey;
const PLAYER_C = PLAYER_C_KEYS.pubkey;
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
const UNKNOWN_CHOICE = { code: "unknown_dialogue_choice", error: "That reply is not available." };
const QUEST_NOT_ACTIVE = { code: "quest_not_active", error: "That errand is not active." };
const QUEST_LOCKED = { code: "quest_locked", error: "Finish the earlier errand first." };
const QUEST_NOT_READY = { code: "quest_not_ready", error: "You don't have everything for that errand yet." };

/**
 * Default fixture: two intermediate hand-ins (one single-stack, one
 * multi-stack) before the final single-stack `need`, with every reward kind.
 */
const STEPPED_QUEST: NpcQuestDefinition = {
  id: "errand",
  title: "Stepped Errand",
  steps: [
    { need: { item: "turnip", count: 2 } },
    { need: { items: { carrot: 1, tomato: 2 } } },
  ],
  need: { item: "pumpkin", count: 1 },
  reward: { items: { melon: 2 }, energy: 2, tools: ["hoe"], coins: 5 },
};

const ORDER_QUEST: NpcQuestDefinition = {
  id: "order",
  title: "Ordered Errand",
  steps: [{ need: { item: "turnip", count: 2 } }],
  need: { item: "pumpkin", count: 1 },
  reward: { items: { melon: 1 } },
};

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
  expiredEvents(): any[] {
    return this.events("quest").filter((event) => event.data.status === "expired");
  }
  countEvents(type: string): number {
    return this.events(type).length;
  }
}

// ---------------------------------------------------------------------------
// Fixtures and helpers
// ---------------------------------------------------------------------------

function questTree(questIds: string[]): NpcDialogueTreeDefinition {
  const choices = [
    ...questIds.map((id, index) => ({
      id: `accept-${index}`,
      label: `Accept ${id}.`,
      next: "hub",
      acceptQuest: id,
    })),
    ...questIds.map((id, index) => ({
      id: `complete-${index}`,
      label: `Complete ${id}.`,
      next: "hub",
      completeQuest: id,
    })),
  ];
  return {
    start: "hub",
    nodes: [
      { id: "hub", text: "Need a hand?", choices: choices.slice(0, 4) },
      { id: "done", text: "Done.", choices: choices.slice(4) },
    ],
  };
}

function guideNpc(
  quests: NpcQuestDefinition[] = [STEPPED_QUEST],
  overrides: Partial<NpcDefinition> = {},
): NpcDefinition {
  return {
    id: "guide",
    name: "Guide",
    kind: "guide",
    route: [{ ...GUIDE_POSE }],
    speed: 1.5,
    loop: true,
    dialogueTree: questTree(quests.map((quest) => quest.id)),
    quests,
    ...overrides,
  };
}

function questWorld(
  npcs: NpcDefinition[] = [guideNpc()],
  overrides: Partial<WorldDefinition> = {},
): WorldDefinition {
  return {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    spawn: { ...GUIDE_SPAWN },
    garden: { growSeconds: 0, energy: { ...ENERGY } },
    tools: [{ id: "hoe", name: "Hoe", effect: "harvestBonus", value: 2 }],
    toolMode: "equip",
    coins: { starting: 3 },
    ...overrides,
    npcs,
  };
}

function resolveHost(worlds: WorldDefinition[], dataDir = "/tmp/creaton-npc-quest-steps-config-unused") {
  return resolveHostConfig({
    serverId: "npc-quest-steps-test",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-quest-steps-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds,
  });
}

// Raw config helpers keep deliberately malformed values out of the typed API.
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

function resolveConfig(npcs: unknown[]): ReturnType<typeof resolveHost> {
  const world: WorldDefinition = {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    spawn: { ...GUIDE_SPAWN },
    garden: { growSeconds: 0, energy: { ...ENERGY } },
    npcs: npcs as NpcDefinition[],
  };
  return resolveHost([world]);
}

function assertQuestRejected(overrides: Record<string, unknown>, pattern: RegExp, message: string): void {
  const npc = rawNpc([rawQuest("q1", overrides)]);
  assert.throws(() => resolveConfig([npc]), pattern, message);
}

// Runtime helpers
async function openRuntime(dataDir: string, world: WorldDefinition, clock: Clock): Promise<WorldRuntime> {
  const config = resolveHost([world], dataDir);
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld, clock.seconds());
  return WorldRuntime.create({ world: resolvedWorld, config, manifest, now: () => clock.nowMs });
}

async function makeRuntime(label: string, world: WorldDefinition, options: { clock?: Clock } = {}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-quest-steps-${label}-`));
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
      nonce: `npc-quest-steps-auth-${authCounter}`,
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
    commandId: `npc-quest-steps-cmd-${commandCounter}`,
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

/** JSON round-trip so null-prototype quest maps can be compared with plain object literals. */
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
// Configuration
// ---------------------------------------------------------------------------

test("stepped quest config resolves ordered single and multi-item steps and omits steps when not configured", () => {
  assert.equal(MAX_QUEST_STEPS, 7);
  const sevenSteps = Array.from({ length: MAX_QUEST_STEPS }, (_, index) => ({
    need: { item: ` item-${index} `, count: index + 1 },
  }));
  const npc = rawNpc(
    [
      rawQuest("q1", {
        steps: [
          { need: { item: " turnip ", count: 2 }, label: "ignored" },
          { need: { items: { carrot: 1, " tomato ": 2 } }, extra: true },
        ],
      }),
      rawQuest("q2", { steps: sevenSteps }),
    ],
    rawTree(["q1", "q2"], ["q1", "q2"]),
  );
  const quests = resolveConfig([npc]).worlds[0]!.npcs[0]!.quests!;
  assert.equal(quests.length, 2);
  assert.deepEqual(
    quests[0]!.steps,
    [
      { need: { items: [{ item: "turnip", count: 2 }] } },
      { need: { items: [{ item: "carrot", count: 1 }, { item: "tomato", count: 2 }] } },
    ],
    "single and multi-item step needs normalize to the ordered quest need shape",
  );
  assert.deepEqual(Object.keys(quests[0]!.steps![0]!), ["need"], "unknown step fields are dropped");
  assert.deepEqual(
    quests[0]!.need,
    { items: [{ item: "pumpkin", count: 1 }] },
    "need stays the quest's final hand-in",
  );
  assert.equal(quests[1]!.steps!.length, MAX_QUEST_STEPS, "the maximum of seven steps is accepted");
  assert.deepEqual(quests[1]!.steps![6], { need: { items: [{ item: "item-6", count: 7 }] } });

  const unstepped = resolveConfig([rawNpc([rawQuest("q1")])]).worlds[0]!.npcs[0]!.quests![0]!;
  assert.equal(Object.hasOwn(unstepped, "steps"), false, "steps is omitted when not configured");
  assert.deepEqual(unstepped.need, { items: [{ item: "pumpkin", count: 1 }] });
});

test("step containers reject non-arrays, empty maps, over-limit lists and non-object entries", () => {
  const validStep = { need: { item: "turnip", count: 1 } };
  const eightSteps = Array.from({ length: 8 }, () => validStep);
  const cases: Array<[string, unknown, RegExp]> = [
    ["string", "steps", /world-host: npc "guide" quests\[0\]\.steps must be an array$/],
    ["null", null, /world-host: npc "guide" quests\[0\]\.steps must be an array$/],
    ["object", {}, /world-host: npc "guide" quests\[0\]\.steps must be an array$/],
    ["number", 3, /world-host: npc "guide" quests\[0\]\.steps must be an array$/],
    [
      "empty",
      [],
      /world-host: npc "guide" quests\[0\]\.steps must contain between 1 and 7 entries$/,
    ],
    [
      "eight",
      eightSteps,
      /world-host: npc "guide" quests\[0\]\.steps must contain between 1 and 7 entries$/,
    ],
    ["null entry", [null], /world-host: npc "guide" quests\[0\]\.steps\[0\] must be an object$/],
    ["string entry", ["bad"], /world-host: npc "guide" quests\[0\]\.steps\[0\] must be an object$/],
    ["array entry", [[]], /world-host: npc "guide" quests\[0\]\.steps\[0\] must be an object$/],
    [
      "second entry",
      [validStep, 7],
      /world-host: npc "guide" quests\[0\]\.steps\[1\] must be an object$/,
    ],
  ];
  for (const [label, steps, pattern] of cases) {
    assertQuestRejected({ steps }, pattern, label);
  }
});

test("step needs reuse quest need validation and mirror its exact error wording", () => {
  const cases: Array<[string, unknown[], RegExp]> = [
    [
      "missing need",
      [{}],
      /world-host: npc "guide" quests\[0\]\.steps\[0\]\.need must be an object$/,
    ],
    [
      "null need",
      [{ need: null }],
      /world-host: npc "guide" quests\[0\]\.steps\[0\]\.need must be an object$/,
    ],
    [
      "empty need",
      [{ need: {} }],
      /world-host: npc "guide" quests\[0\]\.steps\[0\]\.need must supply item\/count or items$/,
    ],
    [
      "combined forms",
      [{ need: { item: "turnip", count: 1, items: { carrot: 1 } } }],
      /world-host: npc "guide" quests\[0\]\.steps\[0\]\.need must not combine item\/count with items$/,
    ],
    [
      "empty item",
      [{ need: { item: "", count: 1 } }],
      /world-host: npc "guide" quests\[0\]\.steps\[0\]\.need\.item must be a non-empty string$/,
    ],
    [
      "bad count",
      [{ need: { item: "turnip", count: 0 } }],
      /world-host: npc "guide" quests\[0\]\.steps\[0\]\.need\.count must be an integer between 1 and 1000$/,
    ],
    [
      "empty items map",
      [{ need: { items: {} } }],
      /world-host: npc "guide" quests\[0\]\.steps\[0\]\.need\.items must contain between 1 and 4 entries$/,
    ],
    [
      "string stack count",
      [{ need: { items: { carrot: "1" } } }],
      /world-host: npc "guide" quests\[0\]\.steps\[0\]\.need\.items\["carrot"\] must be an integer between 1 and 1000$/,
    ],
    [
      "empty stack key",
      [{ need: { items: { "": 1 } } }],
      /world-host: npc "guide" quests\[0\]\.steps\[0\]\.need\.items key must be a non-empty string$/,
    ],
    [
      "second step",
      [{ need: { item: "turnip", count: 1 } }, { need: { items: {} } }],
      /world-host: npc "guide" quests\[0\]\.steps\[1\]\.need\.items must contain between 1 and 4 entries$/,
    ],
  ];
  for (const [label, steps, pattern] of cases) {
    assertQuestRejected({ steps }, pattern, label);
  }
});

// ---------------------------------------------------------------------------
// State: validation, helpers and portable-state isolation
// ---------------------------------------------------------------------------

test("validateWorldSave accepts optional questSteps and rejects malformed step maps", () => {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  const player = ensureStoredPlayer(state, OWNER, "Owner", 100);
  assert.equal(validateWorldSave(state), true, "old saves without questSteps load");
  assert.equal(Object.hasOwn(player, "questSteps"), false);

  for (const [label, steps] of [
    ["empty map", {}],
    ["empty npc map", { guide: {} }],
    ["zero", { guide: { errand: 0 } }],
    ["maximum", { guide: { errand: MAX_QUEST_STEP } }],
    ["several", { guide: { a: 1, b: 7 }, oracle: { c: 0 } }],
  ] as const) {
    player.questSteps = steps as StoredPlayerQuestSteps;
    assert.equal(validateWorldSave(state), true, label);
  }

  const invalid: Array<[string, unknown]> = [
    ["string", "steps"],
    ["array", []],
    ["null", null],
    ["number", 3],
    ["nested string", { guide: "x" }],
    ["nested array", { guide: ["errand"] }],
    ["nested null", { guide: null }],
    ["nested number", { guide: 4 }],
    ["empty npc id", { "": { errand: 1 } }],
    ["empty quest id", { guide: { "": 1 } }],
    ["string value", { guide: { errand: "1" } }],
    ["null value", { guide: { errand: null } }],
    ["boolean value", { guide: { errand: true } }],
    ["object value", { guide: { errand: {} } }],
    ["negative", { guide: { errand: -1 } }],
    ["fractional", { guide: { errand: 1.5 } }],
    ["NaN", { guide: { errand: Number.NaN } }],
    ["Infinity", { guide: { errand: Number.POSITIVE_INFINITY } }],
    ["above maximum", { guide: { errand: MAX_QUEST_STEP + 1 } }],
  ];
  for (const [label, steps] of invalid) {
    const candidate = structuredClone(state);
    (candidate.players[OWNER] as { questSteps?: unknown }).questSteps = steps;
    assert.equal(validateWorldSave(candidate), false, label);
  }
});

test("questSteps helpers are prototype-safe, prune empty maps and stay out of soft state", () => {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  const player = ensureStoredPlayer(state, OWNER, "Owner", 100);
  assert.equal(Object.hasOwn(player, "questSteps"), false);

  setStoredQuestStep(player, "guide", "errand", 1);
  assert.equal(Object.getPrototypeOf(player.questSteps), null, "outer step map is null-prototype");
  assert.equal(Object.getPrototypeOf(player.questSteps!.guide), null, "inner step map is null-prototype");
  assert.equal(getStoredQuestStep(player, "guide", "errand"), 1);

  setStoredQuestStep(player, "__proto__", "constructor", MAX_QUEST_STEP);
  setStoredQuestStep(player, "constructor", "toString", 0);
  assert.equal(Object.hasOwn(player.questSteps!, "__proto__"), true, "__proto__ is stored as data");
  assert.equal(Object.hasOwn(player.questSteps!, "constructor"), true, "constructor is stored as data");
  assert.equal(Object.getPrototypeOf(player.questSteps), null);
  assert.equal(getStoredQuestStep(player, "__proto__", "constructor"), MAX_QUEST_STEP);
  assert.equal(getStoredQuestStep(player, "constructor", "toString"), 0);
  assert.equal(getStoredQuestStep(player, "guide", "__proto__"), undefined);
  assert.equal(getStoredQuestStep(player, "toString", "errand"), undefined);
  assert.equal(validateWorldSave(state), true);
  assert.equal(validateWorldSave(JSON.parse(JSON.stringify(state))), true);
  assert.deepEqual(softStateOf(player), { displayName: "Owner" });
  assert.equal(Object.keys(softStateOf(player)).some((key) => /quest|step/i.test(key)), false);

  // Loaded (plain-object) maps stay safe when arbitrary ids are stored later.
  const loaded = ensureStoredPlayer(state, PLAYER_B, "Bob", 100);
  loaded.questSteps = JSON.parse('{"guide":{"errand":3}}') as StoredPlayerQuestSteps;
  setStoredQuestStep(loaded, "guide", "__proto__", 4);
  assert.equal(Object.hasOwn(loaded.questSteps!.guide!, "__proto__"), true);
  assert.equal(getStoredQuestStep(loaded, "guide", "__proto__"), 4);
  assert.equal(getStoredQuestStep(loaded, "guide", "errand"), 3);
  assert.equal(validateWorldSave(state), true);

  // Deletion no-ops on missing entries and prunes both levels when the last step goes.
  deleteStoredQuestStep(player, "guide", "missing");
  deleteStoredQuestStep(player, "missing", "errand");
  assert.equal(getStoredQuestStep(player, "guide", "errand"), 1);
  deleteStoredQuestStep(player, "guide", "errand");
  assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined);
  assert.equal(Object.hasOwn(player.questSteps!, "guide"), false, "empty inner map is pruned");
  deleteStoredQuestStep(player, "__proto__", "constructor");
  deleteStoredQuestStep(player, "constructor", "toString");
  assert.equal(Object.hasOwn(player, "questSteps"), false, "empty outer map field is pruned");
  deleteStoredQuestStep(player, "guide", "errand");
  assert.equal(validateWorldSave(state), true);

  // Malformed maps are safe no-ops for reads and deletes, and a later set repairs them.
  const malformed = ensureStoredPlayer(state, PLAYER_C, "Cy", 100);
  malformed.questSteps = { guide: "bad" } as unknown as StoredPlayerQuestSteps;
  assert.equal(getStoredQuestStep(malformed, "guide", "errand"), undefined);
  deleteStoredQuestStep(malformed, "guide", "errand");
  assert.deepEqual(malformed.questSteps, { guide: "bad" });
  assert.equal(validateWorldSave(state), false, "a malformed inner map is rejected");
  setStoredQuestStep(malformed, "guide", "errand", 2);
  assert.equal(getStoredQuestStep(malformed, "guide", "errand"), 2);
  assert.equal(validateWorldSave(state), true);
  malformed.questSteps = "bad" as unknown as StoredPlayerQuestSteps;
  assert.equal(getStoredQuestStep(malformed, "guide", "errand"), undefined);
  deleteStoredQuestStep(malformed, "guide", "errand");
  assert.equal(malformed.questSteps as unknown, "bad");
  assert.equal(validateWorldSave(state), false, "a malformed outer map is rejected");
  setStoredQuestStep(malformed, "guide", "errand", 0);
  assert.equal(getStoredQuestStep(malformed, "guide", "errand"), 0);
  assert.equal(validateWorldSave(state), true);
});

// ---------------------------------------------------------------------------
// Runtime: acceptance, steps, completion and rewards
// ---------------------------------------------------------------------------

test("accept resets fresh and stale step progress while idempotent active and done non-repeatable accepts leave it", async () => {
  const cycle: NpcQuestDefinition = {
    id: "cycle",
    title: "Cycle",
    steps: [{ need: { item: "turnip", count: 1 } }],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 1 } },
  };
  const plain: NpcQuestDefinition = {
    id: "plain",
    title: "Plain",
    need: { item: "carrot", count: 1 },
    reward: { items: { tomato: 1 } },
  };
  const world = questWorld([guideNpc([cycle, plain])]);
  const { runtime, dataDir, clock } = await makeRuntime("accept-reset", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    // Stale progress left by an older save or config: a stepped cycle at step 2
    // and an unstepped quest that no longer configures steps.
    setStoredQuestStep(player, "guide", "cycle", 1);
    setStoredQuestStep(player, "guide", "plain", 2);
    assert.equal(validateWorldSave(runtime.state), true);

    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    assert.equal(getStoredQuestStep(player, "guide", "cycle"), undefined, "a fresh accept deletes stale step progress");
    assert.equal(getStoredQuestStep(player, "guide", "plain"), 2, "accepting one quest leaves another quest's progress");
    assert.equal(getStoredQuestStatus(player, "guide", "cycle"), "active");

    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-1", clock)).ok, true);
    assert.equal(getStoredQuestStep(player, "guide", "plain"), undefined, "unstepped accepts clear stale progress too");
    assert.equal(getStoredQuestStatus(player, "guide", "plain"), "active");

    // Advance the stepped cycle to step 2, then accept it again while active.
    player.inventory.turnip = 1;
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)).ok, true);
    assert.equal(getStoredQuestStep(player, "guide", "cycle"), 1);
    const questEventsBefore = a.events("quest").length;
    clock.advance(250);
    const again = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)) as Record<
      string,
      unknown
    >;
    assert.equal("quest" in again, false, "an idempotent active accept produces no quest effect");
    assert.equal(getStoredQuestStep(player, "guide", "cycle"), 1, "an idempotent active accept keeps step progress");
    assert.equal(a.events("quest").length, questEventsBefore);

    // Finish the cycle, then simulate stale progress on the done non-repeatable
    // quest: a later accept stays a no-op and must not delete it.
    player.inventory.pumpkin = 1;
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)).ok, true);
    assert.equal(getStoredQuestStatus(player, "guide", "cycle"), "done");
    assert.equal(getStoredQuestStep(player, "guide", "cycle"), undefined, "final hand-in clears step progress");
    setStoredQuestStep(player, "guide", "cycle", 1);
    clock.advance(250);
    const afterDone = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)) as Record<
      string,
      unknown
    >;
    assert.equal("quest" in afterDone, false);
    assert.equal(getStoredQuestStatus(player, "guide", "cycle"), "done");
    assert.equal(getStoredQuestStep(player, "guide", "cycle"), 1, "done non-repeatable accepts leave progress alone");
    assert.equal(a.events("quest").length, questEventsBefore + 1);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a repeatable stepped quest starts every cycle at step 1 and clears stale progress on re-accept", async () => {
  const repeat: NpcQuestDefinition = {
    id: "repeat",
    title: "Repeat",
    steps: [{ need: { item: "turnip", count: 1 } }],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 1 } },
    repeatable: true,
  };
  const world = questWorld([guideNpc([repeat])]);
  const { runtime, dataDir, clock } = await makeRuntime("repeatable-cycle", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;

    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    player.inventory = { turnip: 1 };
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)).ok, true);
    assert.equal(getStoredQuestStep(player, "guide", "repeat"), 1);
    assert.equal(getStoredQuestStatus(player, "guide", "repeat"), "active");
    player.inventory.pumpkin = 1;
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)).ok, true);
    assert.equal(getStoredQuestStatus(player, "guide", "repeat"), "done");
    assert.equal(getStoredQuestStep(player, "guide", "repeat"), undefined);
    assert.deepEqual(plain(player.inventory), { melon: 1 }, "the first cycle granted its reward");

    // Stale progress from an older save is cleared by the done->active re-accept.
    setStoredQuestStep(player, "guide", "repeat", 1);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    assert.equal(getStoredQuestStatus(player, "guide", "repeat"), "active");
    assert.equal(getStoredQuestStep(player, "guide", "repeat"), undefined, "the second cycle starts at step 1");
    runtime.tick(100);
    const freshRow = rowOf(a.latestInterest(), "repeat");
    assert.equal(freshRow.step, 1);
    assert.equal(freshRow.stepCount, 2);
    assert.equal("item" in freshRow ? freshRow.item : undefined, "turnip");

    // The second cycle hands in step 1 and the final need again, granting the
    // reward a second time.
    player.inventory = { melon: 1, turnip: 1, pumpkin: 1 };
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)).ok, true);
    assert.equal(getStoredQuestStep(player, "guide", "repeat"), 1);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)).ok, true);
    assert.equal(getStoredQuestStatus(player, "guide", "repeat"), "done");
    assert.equal(getStoredQuestStep(player, "guide", "repeat"), undefined);
    assert.deepEqual(plain(player.inventory), { melon: 2 }, "the second cycle grants its reward again");
    assert.deepEqual(
      a.events("quest").map((event) => [event.data.status, event.data.step, event.data.stepCount]),
      [
        ["accepted", undefined, undefined],
        ["progress", 1, 2],
        ["completed", undefined, undefined],
        ["accepted", undefined, undefined],
        ["progress", 1, 2],
        ["completed", undefined, undefined],
      ],
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("an intermediate hand-in consumes only its step, advances, grants nothing and keeps the active timer", async () => {
  const quest: NpcQuestDefinition = { ...STEPPED_QUEST, timeLimitSeconds: 30 };
  const world = questWorld([guideNpc([quest])]);
  const { runtime, dataDir, clock } = await makeRuntime("intermediate", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const player = runtime.state.players[PLAYER_A]!;

    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    const acceptedMs = clock.nowMs;
    const acceptedAt = acceptedMs / 1000;
    player.inventory = { turnip: 5, carrot: 3, tomato: 3, pumpkin: 2, melon: 1, extra: 4 };
    player.energy = 5;
    player.coins = 7;

    clock.advance(250);
    const at = clock.seconds();
    const result = await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock);
    assert.deepEqual(successResultOf(result), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "Need a hand?",
      nodeId: "hub",
      choices: [
        { id: "accept-0", label: "Accept errand." },
        { id: "complete-0", label: "Complete errand." },
      ],
      quest: { npcId: "guide", questId: "errand", status: "progress", step: 1, stepCount: 3 },
      at,
    });

    assert.deepEqual(
      plain(player.inventory),
      { turnip: 3, carrot: 3, tomato: 3, pumpkin: 2, melon: 1, extra: 4 },
      "only the current step's two turnips are consumed",
    );
    assert.equal(player.energy, 5, "no energy reward");
    assert.equal(player.coins, 7, "no coin reward");
    assert.equal(player.tools, undefined, "no tool reward");
    assert.equal(player.toolUses, undefined, "no tool-use grant");
    assert.equal(player.equippedTool, undefined, "no equip change");
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active", "the quest stays active");
    assert.equal(getStoredQuestStep(player, "guide", "errand"), 1);
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), acceptedAt, "the deadline is unchanged");
    assert.equal(sessionOf(runtime, "sA").lastTalkAt, at, "the talk cooldown is stamped normally");
    assert.equal(sessionOf(runtime, "sA").npcDialogueNodes!.guide, "hub", "the node advances normally");

    const expectedEvent = {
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
    };
    for (const transport of [a, b]) {
      assert.deepEqual(transport.events("quest").at(-1), expectedEvent);
      assert.deepEqual(
        transport.events().slice(-3).map((event) => event.type),
        ["npc:talk", "quest", "player:action"],
      );
      assert.equal(transport.countEvents("quest"), 2, "only the accept and the progress event");
    }

    // Interest reflects the next step and the unchanged deadline.
    runtime.tick(100);
    const row = a.latestInterest().self.quests![0]!;
    assert.equal(row.status, "active");
    assert.equal(row.step, 2);
    assert.equal(row.stepCount, 3);
    assert.deepEqual(row.status === "active" && "items" in row ? row.items : [], [
      { item: "carrot", count: 1, have: 1 },
      { item: "tomato", count: 2, have: 2 },
    ]);
    assert.equal(row.expiresAt, acceptedAt + 30);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a wrong-order hand-in with only the final item fails quest_not_ready without mutation or cooldown", async () => {
  const world = questWorld([guideNpc([ORDER_QUEST])]);
  const { runtime, dataDir, clock } = await makeRuntime("wrong-order", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    const lastTalkAt = sessionOf(runtime, "sA").lastTalkAt;
    player.inventory = { pumpkin: 1 };
    player.energy = 5;
    player.coins = 7;
    const questEventsBefore = a.countEvents("quest");
    const talkEventsBefore = a.countEvents("npc:talk");

    // The final item is present, but the intermediate step is not: the final
    // item must not be consumed or the quest completed out of order.
    clock.advance(250);
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)),
      QUEST_NOT_READY,
    );
    assert.deepEqual(plain(player.inventory), { pumpkin: 1 });
    assert.equal(player.energy, 5);
    assert.equal(player.coins, 7);
    assert.equal(getStoredQuestStatus(player, "guide", "order"), "active");
    assert.equal(getStoredQuestStep(player, "guide", "order"), undefined);
    assert.equal(sessionOf(runtime, "sA").lastTalkAt, lastTalkAt, "a failed hand-in does not stamp cooldown");
    assert.equal(sessionOf(runtime, "sA").npcDialogueNodes!.guide, "hub", "the active node is unchanged");
    assert.equal(a.countEvents("quest"), questEventsBefore);
    assert.equal(a.countEvents("npc:talk"), talkEventsBefore);

    // Supplying the current step lets both hand-ins proceed in order.
    player.inventory = { turnip: 5, pumpkin: 1 };
    clock.advance(250);
    const step = await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock);
    assert.deepEqual((successResultOf(step) as Record<string, unknown>).quest, {
      npcId: "guide",
      questId: "order",
      status: "progress",
      step: 1,
      stepCount: 2,
    });
    assert.deepEqual(plain(player.inventory), { turnip: 3, pumpkin: 1 });
    assert.equal(getStoredQuestStep(player, "guide", "order"), 1);
    assert.equal(getStoredQuestStatus(player, "guide", "order"), "active");

    clock.advance(250);
    const final = await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock);
    assert.deepEqual((successResultOf(final) as Record<string, unknown>).quest, {
      npcId: "guide",
      questId: "order",
      status: "completed",
    });
    assert.deepEqual(plain(player.inventory), { turnip: 3, melon: 1 });
    assert.equal(getStoredQuestStatus(player, "guide", "order"), "done");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("the final hand-in grants rewards, marks done, clears step progress and timer and emits no step fields", async () => {
  const quest: NpcQuestDefinition = { ...STEPPED_QUEST, timeLimitSeconds: 30 };
  const world = questWorld([guideNpc([quest])]);
  const { runtime, dataDir, clock } = await makeRuntime("final-reward", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const player = runtime.state.players[PLAYER_A]!;
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    player.inventory = { turnip: 2, carrot: 1, tomato: 2, pumpkin: 1 };
    player.energy = 5;
    player.coins = 7;

    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)).ok, true);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)).ok, true);
    assert.equal(getStoredQuestStep(player, "guide", "errand"), 2, "both intermediate steps are recorded");
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active");
    assert.equal(player.energy, 5, "intermediate hand-ins granted nothing");
    assert.equal(player.coins, 7);
    assert.equal(player.tools, undefined);

    clock.advance(250);
    const at = clock.seconds();
    const result = await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock);
    const resultValue = successResultOf(result) as Record<string, unknown>;
    assert.deepEqual(resultValue.quest, { npcId: "guide", questId: "errand", status: "completed" });
    assert.equal(Object.hasOwn(resultValue.quest as object, "step"), false);
    assert.equal(Object.hasOwn(resultValue.quest as object, "stepCount"), false);

    assert.deepEqual(plain(player.inventory), { melon: 2 }, "the final need is consumed before rewards are granted");
    assert.equal(player.energy, 7, "energy reward is granted and clamped");
    assert.equal(player.coins, 12, "coins are granted");
    assert.deepEqual(player.tools, ["hoe"], "the tool reward is granted");
    assert.equal(player.equippedTool, "hoe", "an equip world auto-selects the granted tool");
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "done");
    assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined, "step progress is cleared");
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), undefined, "the timer is cleared");
    assert.equal(Object.hasOwn(player, "questSteps"), false, "the empty step field is pruned");
    assert.equal(Object.hasOwn(player, "questAcceptedAt"), false, "the empty timer field is pruned");

    const expectedCompleted = {
      type: "quest",
      data: {
        from: PLAYER_A,
        name: "Ada",
        npcId: "guide",
        questId: "errand",
        title: "Stepped Errand",
        status: "completed",
        at,
      },
    };
    for (const transport of [a, b]) {
      assert.deepEqual(transport.events("quest").at(-1), expectedCompleted);
      assert.equal(Object.hasOwn(transport.events("quest").at(-1)!.data, "step"), false);
      assert.equal(Object.hasOwn(transport.events("quest").at(-1)!.data, "stepCount"), false);
    }
    assert.deepEqual(
      a.events("quest").map((event) => [event.data.status, event.data.step, event.data.stepCount]),
      [
        ["accepted", undefined, undefined],
        ["progress", 1, 3],
        ["progress", 2, 3],
        ["completed", undefined, undefined],
      ],
    );

    // Done rows show the final need and omit the step fields.
    runtime.tick(100);
    const row = rowOf(a.latestInterest(), "errand");
    assert.equal(row.status, "done");
    assert.equal("step" in row, false);
    assert.equal("stepCount" in row, false);
    assert.equal("item" in row ? row.item : undefined, "pumpkin");
    assert.equal("have" in row ? row.have : undefined, 0);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("multi-item intermediate hand-ins are all-or-nothing, consume only their own stacks and grant no reward", async () => {
  const multi: NpcQuestDefinition = {
    id: "basket",
    title: "Basket",
    steps: [
      { need: { items: { carrot: 2, turnip: 1 } } },
      { need: { item: "tomato", count: 1 } },
    ],
    need: { items: { pumpkin: 1, melon: 1 } },
    reward: { items: { plum: 1 } },
  };
  const world = questWorld([guideNpc([multi])]);
  const { runtime, dataDir, clock } = await makeRuntime("multi-intermediate", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    player.inventory = { carrot: 3, tomato: 1, pumpkin: 1, melon: 1 };
    const lastTalkAt = sessionOf(runtime, "sA").lastTalkAt;
    const questEventsBefore = a.countEvents("quest");

    // The multi-stack step is missing its turnip stack: nothing is consumed.
    clock.advance(250);
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)),
      QUEST_NOT_READY,
    );
    assert.deepEqual(plain(player.inventory), { carrot: 3, tomato: 1, pumpkin: 1, melon: 1 });
    assert.equal(getStoredQuestStep(player, "guide", "basket"), undefined);
    assert.equal(getStoredQuestStatus(player, "guide", "basket"), "active");
    assert.equal(sessionOf(runtime, "sA").lastTalkAt, lastTalkAt);
    assert.equal(a.countEvents("quest"), questEventsBefore);

    player.inventory.turnip = 1;
    clock.advance(250);
    const first = await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock);
    assert.deepEqual((successResultOf(first) as Record<string, unknown>).quest, {
      npcId: "guide",
      questId: "basket",
      status: "progress",
      step: 1,
      stepCount: 3,
    });
    assert.deepEqual(
      plain(player.inventory),
      { carrot: 1, tomato: 1, pumpkin: 1, melon: 1 },
      "exactly two carrots and one turnip are consumed; the zero turnip key is removed",
    );
    assert.equal(getStoredQuestStep(player, "guide", "basket"), 1);
    assert.equal(getStoredQuestStatus(player, "guide", "basket"), "active");

    clock.advance(250);
    const second = await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock);
    assert.deepEqual((successResultOf(second) as Record<string, unknown>).quest, {
      npcId: "guide",
      questId: "basket",
      status: "progress",
      step: 2,
      stepCount: 3,
    });
    assert.deepEqual(plain(player.inventory), { carrot: 1, pumpkin: 1, melon: 1 });
    assert.equal(getStoredQuestStep(player, "guide", "basket"), 2);
    assert.equal(player.tools, undefined, "no reward was granted on any intermediate step");

    clock.advance(250);
    const final = await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock);
    assert.deepEqual((successResultOf(final) as Record<string, unknown>).quest, {
      npcId: "guide",
      questId: "basket",
      status: "completed",
    });
    assert.deepEqual(plain(player.inventory), { carrot: 1, plum: 1 });
    assert.equal(getStoredQuestStatus(player, "guide", "basket"), "done");
    assert.equal(getStoredQuestStep(player, "guide", "basket"), undefined);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("filtered complete choices follow the current step's need at every stage", async () => {
  const filtered: NpcQuestDefinition = {
    id: "filtered",
    title: "Filtered",
    steps: [
      { need: { item: "turnip", count: 1 } },
      { need: { item: "carrot", count: 1 } },
    ],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 1 } },
  };
  const world = questWorld([guideNpc([filtered])], { filterDialogueChoices: true });
  const { runtime, dataDir, clock } = await makeRuntime("filtered-steps", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;

    // Before acceptance only the accept choice is available.
    const greeting = successResultOf(await talkAs(runtime, "sA", PLAYER_A, clock)) as Record<string, unknown>;
    assert.deepEqual(greeting.choices, [{ id: "accept-0", label: "Accept filtered." }]);
    clock.advance(250);
    const accepted = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(accepted.quest, { npcId: "guide", questId: "filtered", status: "accepted" });
    assert.deepEqual(accepted.choices, [], "no hand-in is available without the current step");

    // Only the final item is present: the filtered complete choice is treated
    // as unknown before the cooldown and changes nothing.
    player.inventory = { pumpkin: 1 };
    const lastTalkAt = sessionOf(runtime, "sA").lastTalkAt;
    const questEventsBefore = a.countEvents("quest");
    clock.advance(250);
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)),
      UNKNOWN_CHOICE,
    );
    assert.deepEqual(plain(player.inventory), { pumpkin: 1 });
    assert.equal(getStoredQuestStatus(player, "guide", "filtered"), "active");
    assert.equal(getStoredQuestStep(player, "guide", "filtered"), undefined);
    assert.equal(sessionOf(runtime, "sA").lastTalkAt, lastTalkAt);
    assert.equal(a.countEvents("quest"), questEventsBefore);

    // The current step makes the hand-in choice available.
    player.inventory = { turnip: 1, pumpkin: 1 };
    clock.advance(250);
    const stepOne = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(stepOne.quest, {
      npcId: "guide",
      questId: "filtered",
      status: "progress",
      step: 1,
      stepCount: 3,
    });
    assert.deepEqual(stepOne.choices, [], "the next step is still missing");
    assert.equal(getStoredQuestStep(player, "guide", "filtered"), 1);

    player.inventory = { carrot: 1 };
    clock.advance(250);
    const stepTwo = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(stepTwo.quest, {
      npcId: "guide",
      questId: "filtered",
      status: "progress",
      step: 2,
      stepCount: 3,
    });
    assert.deepEqual(stepTwo.choices, [], "the final need is still missing");
    assert.equal(getStoredQuestStep(player, "guide", "filtered"), 2);

    player.inventory = { pumpkin: 1 };
    clock.advance(250);
    const completed = successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(completed.quest, { npcId: "guide", questId: "filtered", status: "completed" });
    assert.deepEqual(completed.choices, []);
    assert.deepEqual(plain(player.inventory), { melon: 1 });
    assert.equal(getStoredQuestStatus(player, "guide", "filtered"), "done");
    assert.equal(getStoredQuestStep(player, "guide", "filtered"), undefined);

    // A done non-repeatable quest offers neither quest choice.
    clock.advance(250);
    const afterDone = successResultOf(await talkAs(runtime, "sA", PLAYER_A, clock)) as Record<string, unknown>;
    assert.deepEqual(afterDone.choices, []);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Interest, timers and per-player isolation
// ---------------------------------------------------------------------------

test("interest rows expose the current step's need, shape, have and step/stepCount while unstepped and done rows omit them", async () => {
  const single: NpcQuestDefinition = {
    id: "single",
    title: "Single Step",
    steps: [{ need: { item: "turnip", count: 2 } }],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 1 } },
  };
  const mixed: NpcQuestDefinition = {
    id: "mixed",
    title: "Mixed Step",
    steps: [
      { need: { items: { carrot: 1, tomato: 2 } } },
      { need: { item: "turnip", count: 1 } },
    ],
    need: { items: { pumpkin: 2, melon: 1 } },
    reward: { energy: 2 },
  };
  const plain: NpcQuestDefinition = {
    id: "plain",
    title: "Plain",
    need: { item: "carrot", count: 3 },
    reward: { items: { tomato: 1 } },
  };
  const plainMulti: NpcQuestDefinition = {
    id: "plain-multi",
    title: "Plain Multi",
    need: { items: { carrot: 1, tomato: 1 } },
    reward: { items: { melon: 1 } },
  };
  const world = questWorld([guideNpc([single, mixed, plain, plainMulti])]);
  const { runtime, dataDir, clock } = await makeRuntime("interest-shapes", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 5, carrot: 5, tomato: 5, pumpkin: 5, melon: 5 };

    setStoredQuestStatus(player, "guide", "single", "active");
    setStoredQuestStep(player, "guide", "single", 0);
    setStoredQuestStatus(player, "guide", "mixed", "active");
    setStoredQuestStep(player, "guide", "mixed", 0);
    setStoredQuestStatus(player, "guide", "plain", "active");
    setStoredQuestStatus(player, "guide", "plain-multi", "active");

    runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.quests, [
      {
        npcId: "guide",
        npcName: "Guide",
        questId: "single",
        title: "Single Step",
        item: "turnip",
        count: 2,
        have: 2,
        status: "active",
        step: 1,
        stepCount: 2,
        reward: { items: { melon: 1 }, energy: null },
      },
      {
        npcId: "guide",
        npcName: "Guide",
        questId: "mixed",
        title: "Mixed Step",
        items: [
          { item: "carrot", count: 1, have: 1 },
          { item: "tomato", count: 2, have: 2 },
        ],
        status: "active",
        step: 1,
        stepCount: 3,
        reward: { items: {}, energy: 2 },
      },
      {
        npcId: "guide",
        npcName: "Guide",
        questId: "plain",
        title: "Plain",
        item: "carrot",
        count: 3,
        have: 3,
        status: "active",
        reward: { items: { tomato: 1 }, energy: null },
      },
      {
        npcId: "guide",
        npcName: "Guide",
        questId: "plain-multi",
        title: "Plain Multi",
        items: [
          { item: "carrot", count: 1, have: 1 },
          { item: "tomato", count: 1, have: 1 },
        ],
        status: "active",
        reward: { items: { melon: 1 }, energy: null },
      },
    ]);
    assert.deepEqual(b.latestInterest().self.quests, [], "a player with no stored progress gets an empty tracker");

    // Advance both stepped quests and finish both unstepped quests.
    setStoredQuestStep(player, "guide", "single", 1);
    setStoredQuestStep(player, "guide", "mixed", 1);
    setStoredQuestStatus(player, "guide", "plain", "done");
    setStoredQuestStatus(player, "guide", "plain-multi", "done");
    runtime.tick(100);
    const rows = a.latestInterest().self.quests!;
    assert.deepEqual(rowOf(a.latestInterest(), "single"), {
      npcId: "guide",
      npcName: "Guide",
      questId: "single",
      title: "Single Step",
      item: "pumpkin",
      count: 1,
      have: 1,
      status: "active",
      step: 2,
      stepCount: 2,
      reward: { items: { melon: 1 }, energy: null },
    });
    assert.deepEqual(rowOf(a.latestInterest(), "mixed"), {
      npcId: "guide",
      npcName: "Guide",
      questId: "mixed",
      title: "Mixed Step",
      item: "turnip",
      count: 1,
      have: 1,
      status: "active",
      step: 2,
      stepCount: 3,
      reward: { items: {}, energy: 2 },
    });
    assert.deepEqual(rowOf(a.latestInterest(), "plain"), {
      npcId: "guide",
      npcName: "Guide",
      questId: "plain",
      title: "Plain",
      item: "carrot",
      count: 3,
      have: 3,
      status: "done",
      reward: { items: { tomato: 1 }, energy: null },
    });
    assert.deepEqual(rowOf(a.latestInterest(), "plain-multi"), {
      npcId: "guide",
      npcName: "Guide",
      questId: "plain-multi",
      title: "Plain Multi",
      items: [
        { item: "carrot", count: 1, have: 1 },
        { item: "tomato", count: 1, have: 1 },
      ],
      status: "done",
      reward: { items: { melon: 1 }, energy: null },
    });
    for (const row of rows) {
      if (row.questId === "plain" || row.questId === "plain-multi" || row.status === "done") {
        assert.equal("step" in row, false, `${row.questId}/${row.status} omits step`);
        assert.equal("stepCount" in row, false, `${row.questId}/${row.status} omits stepCount`);
      }
    }

    // Done stepped rows show the final need even when stale step progress is
    // stored, and omit both step fields. The last active stepped row shows its
    // final multi-stack need at step 3 of 3.
    setStoredQuestStatus(player, "guide", "single", "done");
    setStoredQuestStep(player, "guide", "single", 1);
    setStoredQuestStep(player, "guide", "mixed", 2);
    runtime.tick(100);
    assert.deepEqual(rowOf(a.latestInterest(), "single"), {
      npcId: "guide",
      npcName: "Guide",
      questId: "single",
      title: "Single Step",
      item: "pumpkin",
      count: 1,
      have: 1,
      status: "done",
      reward: { items: { melon: 1 }, energy: null },
    });
    assert.deepEqual(rowOf(a.latestInterest(), "mixed"), {
      npcId: "guide",
      npcName: "Guide",
      questId: "mixed",
      title: "Mixed Step",
      items: [
        { item: "pumpkin", count: 2, have: 2 },
        { item: "melon", count: 1, have: 1 },
      ],
      status: "active",
      step: 3,
      stepCount: 3,
      reward: { items: {}, energy: 2 },
    });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("timed stepped rows compose timer fields, and expiry clears step progress so re-accept starts at step 1", async () => {
  const quest: NpcQuestDefinition = { ...STEPPED_QUEST, timeLimitSeconds: 5 };
  const world = questWorld([guideNpc([quest])]);
  const { runtime, dataDir, clock } = await makeRuntime("timed-steps", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const player = runtime.state.players[PLAYER_A]!;

    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    const acceptedMs = clock.nowMs;
    const acceptedAt = acceptedMs / 1000;
    player.inventory = { turnip: 2, carrot: 1, tomato: 2, pumpkin: 1 };
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)).ok, true);
    assert.equal(getStoredQuestStep(player, "guide", "errand"), 1);

    // Just before the deadline the row is still active at step 2 of 3 with the
    // original deadline and a fresh countdown.
    clock.advance(acceptedMs + 4999 - clock.nowMs);
    runtime.tick(100);
    assert.equal(a.expiredEvents().length, 0);
    const justBefore = rowOf(a.latestInterest(), "errand");
    assert.equal(justBefore.status, "active");
    assert.equal(justBefore.step, 2);
    assert.equal(justBefore.stepCount, 3);
    assert.equal(justBefore.expiresAt, acceptedAt + 5);
    assert.ok(justBefore.remainingSeconds! > 0 && justBefore.remainingSeconds! <= 0.0011);

    clock.advance(1);
    runtime.tick(100);
    const expectedExpired = {
      type: "quest",
      data: {
        from: PLAYER_A,
        name: "Ada",
        npcId: "guide",
        questId: "errand",
        title: "Stepped Errand",
        status: "expired",
        at: acceptedAt + 5,
      },
    };
    for (const transport of [a, b]) {
      assert.deepEqual(transport.expiredEvents(), [expectedExpired]);
      assert.equal(Object.hasOwn(transport.expiredEvents()[0]!.data, "step"), false);
      assert.equal(Object.hasOwn(transport.expiredEvents()[0]!.data, "stepCount"), false);
    }
    assert.equal(Object.hasOwn(player, "quests"), false);
    assert.equal(Object.hasOwn(player, "questAcceptedAt"), false);
    assert.equal(Object.hasOwn(player, "questSteps"), false, "expiry clears and prunes step progress");
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), undefined);
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), undefined);
    assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined);
    assert.deepEqual(a.latestInterest().self.quests, [], "the tracker row is gone on the same tick");
    assert.equal(a.countEvents("quest"), 3, "accept, one progress and one expiry event");

    // Re-accepting starts a fresh cycle at step 1 with a full timer.
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    const reacceptedAt = clock.seconds();
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active");
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), reacceptedAt);
    assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined);
    const reacceptedEvent = a.events("quest").at(-1)!;
    assert.equal(reacceptedEvent.data.status, "accepted");
    assert.equal(Object.hasOwn(reacceptedEvent.data, "step"), false);
    runtime.tick(100);
    const freshRow = rowOf(a.latestInterest(), "errand");
    assert.equal(freshRow.step, 1);
    assert.equal(freshRow.stepCount, 3);
    assert.equal("item" in freshRow ? freshRow.item : undefined, "turnip");
    assert.equal(freshRow.expiresAt, reacceptedAt + 5);
    assert.equal(freshRow.remainingSeconds, 5);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("step progress is tracked independently per player and does not leak across acceptances", async () => {
  const world = questWorld([guideNpc([ORDER_QUEST])]);
  const { runtime, dataDir, clock } = await makeRuntime("per-player-steps", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const playerA = runtime.state.players[PLAYER_A]!;
    const playerB = runtime.state.players[PLAYER_B]!;

    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    await talkAs(runtime, "sB", PLAYER_B, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sB", PLAYER_B, "accept-0", clock)).ok, true);

    playerA.inventory.turnip = 2;
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)).ok, true);
    assert.equal(getStoredQuestStep(playerA, "guide", "order"), 1);
    assert.equal(getStoredQuestStep(playerB, "guide", "order"), undefined);
    runtime.tick(100);
    assert.equal(rowOf(a.latestInterest(), "order").step, 2);
    assert.equal(rowOf(b.latestInterest(), "order").step, 1);
    assert.equal(
      "item" in rowOf(b.latestInterest(), "order") ? (rowOf(b.latestInterest(), "order") as { item: string }).item : undefined,
      "turnip",
    );

    playerB.inventory.turnip = 2;
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sB", PLAYER_B, "complete-0", clock)).ok, true);
    assert.equal(getStoredQuestStep(playerB, "guide", "order"), 1);
    runtime.tick(100);
    assert.equal(rowOf(a.latestInterest(), "order").step, 2);
    assert.equal(rowOf(b.latestInterest(), "order").step, 2);

    // A finishes while B remains active at step 2.
    playerA.inventory.pumpkin = 1;
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)).ok, true);
    runtime.tick(100);
    assert.equal(rowOf(a.latestInterest(), "order").status, "done");
    assert.equal("step" in rowOf(a.latestInterest(), "order"), false);
    assert.equal(rowOf(b.latestInterest(), "order").status, "active");
    assert.equal(rowOf(b.latestInterest(), "order").step, 2);
    assert.equal(getStoredQuestStatus(playerA, "guide", "order"), "done");
    assert.equal(getStoredQuestStatus(playerB, "guide", "order"), "active");
    assert.equal(getStoredQuestStep(playerA, "guide", "order"), undefined);
    assert.equal(getStoredQuestStep(playerB, "guide", "order"), 1);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a stepped quest still requires its prerequisite to be done before accepting", async () => {
  const first: NpcQuestDefinition = {
    id: "first",
    title: "First",
    need: { item: "turnip", count: 1 },
    reward: { items: { carrot: 1 } },
  };
  const second: NpcQuestDefinition = {
    id: "second",
    title: "Second",
    steps: [{ need: { item: "carrot", count: 1 } }],
    need: { item: "pumpkin", count: 1 },
    reward: { items: { melon: 1 } },
    requires: { npcId: "guide", questId: "first" },
  };
  const world = questWorld([guideNpc([first, second])]);
  const { runtime, dataDir, clock } = await makeRuntime("prereq-steps", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;

    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-1", clock)),
      QUEST_LOCKED,
    );
    assert.equal(getStoredQuestStatus(player, "guide", "second"), undefined);
    assert.equal(getStoredQuestStep(player, "guide", "second"), undefined);

    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    player.inventory.turnip = 1;
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)).ok, true);
    assert.deepEqual(plain(player.inventory), { carrot: 1 });

    // The prerequisite is done, so the stepped quest accepts and runs normally.
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-1", clock)).ok, true);
    assert.equal(getStoredQuestStatus(player, "guide", "second"), "active");
    assert.equal(getStoredQuestStep(player, "guide", "second"), undefined);
    clock.advance(250);
    const step = await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-1", clock);
    assert.deepEqual((successResultOf(step) as Record<string, unknown>).quest, {
      npcId: "guide",
      questId: "second",
      status: "progress",
      step: 1,
      stepCount: 2,
    });
    assert.deepEqual(plain(player.inventory), {});
    player.inventory.pumpkin = 1;
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-1", clock)).ok, true);
    assert.equal(getStoredQuestStatus(player, "guide", "second"), "done");
    assert.deepEqual(plain(player.inventory), { melon: 1 });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Persistence and portable-state isolation
// ---------------------------------------------------------------------------

test("step progress persists across flush and restart and the final hand-in clears it", async () => {
  const clock = makeClock();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-quest-steps-persist-"));
  try {
    let runtime = await openRuntime(dataDir, questWorld(), clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      await talkAs(runtime, "sA", PLAYER_A, clock);
      clock.advance(250);
      assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
      const player = runtime.state.players[PLAYER_A]!;
      player.inventory = { turnip: 2, carrot: 1, tomato: 2, pumpkin: 1 };
      clock.advance(250);
      assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)).ok, true);
      clock.advance(250);
      assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)).ok, true);
      assert.equal(getStoredQuestStep(player, "guide", "errand"), 2);
      await runtime.flush();
      const saved = JSON.parse(await readFile(runtime.storePath, "utf8")) as {
        players: Record<string, Record<string, unknown>>;
      };
      assert.equal(validateWorldSave(saved), true);
      assert.deepEqual(plain(saved.players[PLAYER_A]!.questSteps), { guide: { errand: 2 } });
      assert.deepEqual(plain(saved.players[PLAYER_A]!.quests), { guide: { errand: "active" } });
    } finally {
      await runtime.dispose();
    }

    // Restart: progress 2 survives, so the tracker shows step 3 of 3 and the
    // final hand-in is available.
    runtime = await openRuntime(dataDir, questWorld(), clock);
    try {
      assert.equal(validateWorldSave(runtime.state), true);
      const player = runtime.state.players[PLAYER_A]!;
      assert.equal(getStoredQuestStep(player, "guide", "errand"), 2);
      const a = new MockTransport();
      await join(runtime, "sA-2", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      const row = rowOf(a.latestInterest(), "errand");
      assert.equal(row.status, "active");
      assert.equal(row.step, 3);
      assert.equal(row.stepCount, 3);
      assert.equal("item" in row ? row.item : undefined, "pumpkin");
      assert.equal("have" in row ? row.have : undefined, 1);

      await talkAs(runtime, "sA-2", PLAYER_A, clock);
      clock.advance(250);
      assert.equal((await talkChoiceAs(runtime, "sA-2", PLAYER_A, "complete-0", clock)).ok, true);
      assert.equal(getStoredQuestStatus(player, "guide", "errand"), "done");
      assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined);
      await runtime.flush();
      const saved = JSON.parse(await readFile(runtime.storePath, "utf8")) as {
        players: Record<string, Record<string, unknown>>;
      };
      assert.equal(validateWorldSave(saved), true);
      assert.equal(Object.hasOwn(saved.players[PLAYER_A]!, "questSteps"), false);
      assert.deepEqual(plain(saved.players[PLAYER_A]!.quests), { guide: { errand: "done" } });
    } finally {
      await runtime.dispose();
    }

    // Second restart: the cleared progress stays gone and the quest stays done.
    runtime = await openRuntime(dataDir, questWorld(), clock);
    try {
      assert.equal(validateWorldSave(runtime.state), true);
      const player = runtime.state.players[PLAYER_A]!;
      assert.equal(getStoredQuestStep(player, "guide", "errand"), undefined);
      assert.equal(getStoredQuestStatus(player, "guide", "errand"), "done");
      const a = new MockTransport();
      await join(runtime, "sA-3", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      const row = rowOf(a.latestInterest(), "errand");
      assert.equal(row.status, "done");
      assert.equal("step" in row, false);
      assert.equal("stepCount" in row, false);
      assert.equal("item" in row ? row.item : undefined, "pumpkin");
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("questSteps never leaks into soft exports, imports or portal tickets", async () => {
  const world = questWorld();
  const source = await makeRuntime("steps-export-source", world);
  const target = await makeRuntime("steps-export-target", world);
  const fresh = await makeRuntime("steps-export-fresh", world);
  try {
    const a = new MockTransport();
    await join(source.runtime, "sA", a, PLAYER_A_KEYS, source.clock, "Ada");
    await talkAs(source.runtime, "sA", PLAYER_A, source.clock);
    source.clock.advance(250);
    assert.equal((await talkChoiceAs(source.runtime, "sA", PLAYER_A, "accept-0", source.clock)).ok, true);
    const sourcePlayer = source.runtime.state.players[PLAYER_A]!;
    sourcePlayer.inventory = { turnip: 3, pumpkin: 2 };
    source.clock.advance(250);
    assert.equal((await talkChoiceAs(source.runtime, "sA", PLAYER_A, "complete-0", source.clock)).ok, true);
    assert.equal(getStoredQuestStep(sourcePlayer, "guide", "errand"), 1);
    assert.deepEqual(Object.keys(softStateOf(sourcePlayer)).sort(), [
      "displayName",
      "inventory.pumpkin",
      "inventory.turnip",
    ]);

    const envelope = source.runtime.createPlayerExport(PLAYER_A);
    const exportJson = JSON.stringify(envelope);
    for (const marker of ["questSteps", "stepCount", "errand", "Stepped Errand"]) {
      assert.equal(exportJson.includes(marker), false, `the export payload never mentions ${marker}`);
    }
    assert.equal(
      envelope.payload.entries.some((entry) => /quest|step/i.test(entry.key)),
      false,
    );

    // Importing a soft export into a player with existing step progress leaves it intact.
    const targetPlayer = ensureStoredPlayer(target.runtime.state, PLAYER_A, "Ada", 100);
    setStoredQuestStatus(targetPlayer, "guide", "errand", "active");
    setStoredQuestStep(targetPlayer, "guide", "errand", 1);
    target.clock.advance(1000);
    fresh.clock.advance(1000);
    const merged = target.runtime.importSoft({
      envelope,
      mode: "merge",
      sourceManifest: source.runtime.manifest,
      now: target.clock.seconds(),
    });
    assert.equal(merged.ok, true, JSON.stringify(merged));
    assert.equal(getStoredQuestStep(targetPlayer, "guide", "errand"), 1);
    assert.equal(getStoredQuestStatus(targetPlayer, "guide", "errand"), "active");
    assert.equal(targetPlayer.inventory.turnip, 1);
    assert.equal(targetPlayer.inventory.pumpkin, 2);

    // A fresh-character import creates neither quest progress nor step progress.
    const created = fresh.runtime.importSoft({
      envelope,
      mode: "new-character",
      sourceManifest: source.runtime.manifest,
      now: fresh.clock.seconds(),
    });
    assert.equal(created.ok, true, JSON.stringify(created));
    const freshPlayer = fresh.runtime.state.players[PLAYER_A]!;
    assert.equal(Object.hasOwn(freshPlayer, "quests"), false);
    assert.equal(Object.hasOwn(freshPlayer, "questSteps"), false);

    // Portal tickets carry no step progress and consuming one changes none.
    const nowSec = Math.floor(target.clock.nowMs / 1000);
    const ticket = createPortalTicket(
      {
        rulesetHash: target.runtime.manifest.rulesetHash,
        playerPubkey: PLAYER_A,
        sourceServerId: target.runtime.manifest.serverId,
        targetWorldId: target.runtime.world.worldId,
        targetShardId: target.runtime.world.shardId,
        nonce: "quest-steps-portal-nonce-1",
        issuedAt: nowSec,
        expiresAt: nowSec + 120,
      },
      HOST_KEYS.secretKey,
      PLAYER_A_KEYS.secretKey,
    );
    const ticketJson = JSON.stringify(ticket);
    for (const marker of ["questSteps", "stepCount", "errand", "Stepped Errand"]) {
      assert.equal(ticketJson.includes(marker), false, `the portal ticket never mentions ${marker}`);
    }
    assert.equal(target.runtime.acceptPortal(ticket, target.runtime.manifest, nowSec).ok, true);
    assert.equal(getStoredQuestStep(targetPlayer, "guide", "errand"), 1);
    assert.equal(getStoredQuestStatus(targetPlayer, "guide", "errand"), "active");
  } finally {
    await source.runtime.dispose();
    await target.runtime.dispose();
    await fresh.runtime.dispose();
    await rm(source.dataDir, { recursive: true, force: true });
    await rm(target.dataDir, { recursive: true, force: true });
    await rm(fresh.dataDir, { recursive: true, force: true });
  }
});

test("stepped quests stay host-local: demo configs carry no steps and manifests and /worlds are unchanged", async () => {
  const raw = JSON.parse(await readFile(new URL("../examples/local.json", import.meta.url), "utf8")) as {
    worlds?: WorldDefinition[];
  };
  const demoWorlds = raw.worlds;
  assert.ok(Array.isArray(demoWorlds), "examples/local.json must declare worlds");

  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", demoWorlds],
  ] as const) {
    for (const world of worlds) {
      for (const npc of world.npcs ?? []) {
        for (const quest of npc.quests ?? []) {
          assert.equal(
            Object.hasOwn(quest, "steps"),
            false,
            `${label}/${world.worldId}/${npc.id}/${quest.id}: raw demo quest stays unstepped`,
          );
        }
      }
    }
    const resolved = resolveHost(worlds);
    for (const world of resolved.worlds) {
      for (const npc of world.npcs) {
        for (const quest of npc.quests ?? []) {
          assert.equal(
            Object.hasOwn(quest, "steps"),
            false,
            `${label}/${world.worldId}/${npc.id}/${quest.id}: resolved demo quest is unstepped`,
          );
        }
      }
    }
  }

  const steppedWorld = questWorld([guideNpc([STEPPED_QUEST])]);
  const plainWorld = questWorld([guideNpc([{ ...STEPPED_QUEST, steps: undefined }])]);
  const steppedConfig = resolveHost([steppedWorld]);
  const plainConfig = resolveHost([plainWorld]);
  const steppedManifest = manifestForWorld(steppedConfig, steppedConfig.worlds[0]!, 1_700_000_000);
  const plainManifest = manifestForWorld(plainConfig, plainConfig.worlds[0]!, 1_700_000_000);
  assert.deepEqual(steppedManifest.gameplay, plainManifest.gameplay);
  assert.deepEqual({ ...steppedManifest, signature: "" }, { ...plainManifest, signature: "" });
  const manifestJson = JSON.stringify(steppedManifest);
  for (const marker of [
    "questSteps",
    "stepCount",
    "Stepped Errand",
    "errand",
    '"steps"',
    '"quests"',
  ]) {
    assert.equal(manifestJson.includes(marker), false, `the signed manifest never carries ${marker}`);
  }

  const hostDataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-quest-steps-worlds-"));
  const port = await freePort();
  const host = await createWorldHost({
    serverId: "npc-quest-steps-worlds",
    url: `http://127.0.0.1:${port}`,
    dataDir: hostDataDir,
    keypair: HOST_KEYS,
    ruleset: {
      gameId: "npc-quest-steps-test",
      engine: "creaton-world-sdk",
      engineVersion: "0.1.0",
      rules: RULES,
    },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [steppedWorld],
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = await response.text();
    for (const marker of [
      "questSteps",
      "stepCount",
      "Stepped Errand",
      "errand",
      '"steps"',
      '"quests"',
    ]) {
      assert.equal(body.includes(marker), false, `/worlds never carries ${marker}`);
    }
  } finally {
    await host.shutdown();
    await rm(hostDataDir, { recursive: true, force: true });
  }
});
