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
  MAX_QUEST_TIME_LIMIT_SECONDS,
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
  type SessionTransport,
} from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";
import {
  MAX_QUEST_ACCEPTED_AT,
  deleteStoredQuestAcceptedAt,
  deleteStoredQuestStatus,
  emptyWorldSave,
  ensureStoredPlayer,
  getStoredQuestAcceptedAt,
  getStoredQuestStatus,
  setStoredQuestAcceptedAt,
  setStoredQuestStatus,
  softStateOf,
  validateWorldSave,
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
const TIMED_LIMIT_SECONDS = 5;
const UNKNOWN_CHOICE = { code: "unknown_dialogue_choice", error: "That reply is not available." };
const QUEST_EXPIRED = { code: "quest_expired", error: "That errand has expired." };
const QUEST_NOT_ACTIVE = { code: "quest_not_active", error: "That errand is not active." };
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

function questDefinition(overrides: Partial<NpcQuestDefinition> = {}): NpcQuestDefinition {
  return {
    id: "errand",
    title: "Timed Errand",
    need: { item: "turnip", count: 2 },
    reward: { items: { carrot: 1 } },
    ...overrides,
  };
}

function timedQuest(overrides: Partial<NpcQuestDefinition> = {}): NpcQuestDefinition {
  return questDefinition({ timeLimitSeconds: TIMED_LIMIT_SECONDS, ...overrides });
}

function untimedQuest(overrides: Partial<NpcQuestDefinition> = {}): NpcQuestDefinition {
  return questDefinition(overrides);
}

/**
 * Dialogue tree covering every quest's accept/complete effects within the
 * four-choice node limit. Single-quest worlds also offer a leave choice; for
 * larger sets the hub keeps accepts (and the first few completes) and any
 * overflow completes live on the reachable `done` node.
 */
function questTree(questIds: string[]): NpcDialogueTreeDefinition {
  type TreeChoice = { id: string; label: string; next: string; acceptQuest?: string; completeQuest?: string };
  const accepts = questIds.map((id, index) => ({
    id: `accept-${index}`,
    label: `Accept ${id}.`,
    next: "accepted",
    acceptQuest: id,
  }));
  const completes = questIds.map((id, index) => ({
    id: `complete-${index}`,
    label: `Complete ${id}.`,
    next: "done",
    completeQuest: id,
  }));
  const leave = { id: "leave", label: "Leave.", next: "farewell" };
  let hubChoices: TreeChoice[] = [...accepts, ...completes];
  let extraChoices: TreeChoice[] = [];
  if (questIds.length === 1) {
    hubChoices = [...accepts, ...completes, leave];
  } else if (questIds.length === 3) {
    hubChoices = [...accepts, ...completes.slice(0, 1)];
    extraChoices = completes.slice(1);
  } else if (questIds.length > 3) {
    hubChoices = accepts;
    extraChoices = completes;
  }
  return {
    start: "hub",
    nodes: [
      {
        id: "hub",
        text: "Need a hand?",
        choices: hubChoices,
      },
      { id: "accepted", text: "Accepted." },
      {
        id: "done",
        text: "Done.",
        ...(extraChoices.length === 0
          ? {}
          : { choices: extraChoices.map((choice) => ({ ...choice, next: "done" })) }),
      },
      { id: "farewell", text: "Farewell." },
    ],
  };
}

function guideNpc(quests: NpcQuestDefinition[], overrides: Partial<NpcDefinition> = {}): NpcDefinition {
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

function questWorld(npcs: NpcDefinition[], overrides: Partial<WorldDefinition> = {}): WorldDefinition {
  return {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    spawn: { ...GUIDE_SPAWN },
    garden: { growSeconds: 0, energy: { ...ENERGY } },
    ...overrides,
    npcs,
  };
}

function resolveHost(worlds: WorldDefinition[], dataDir = "/tmp/creaton-npc-quest-timed-config-unused") {
  return resolveHostConfig({
    serverId: "npc-quest-timed-test",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-quest-timed-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds,
  });
}

// Raw config helpers keep deliberately malformed values out of the typed API.
function rawQuest(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    title: "Turnip Run",
    need: { item: "turnip", count: 2 },
    reward: { items: { carrot: 1 } },
    ...overrides,
  };
}

function rawTree(ids: string[]): unknown {
  const choices = [
    ...ids.map((id, index) => ({ id: `a${index}`, label: `Accept ${id}.`, next: "hub", acceptQuest: id })),
    ...ids.map((id, index) => ({ id: `c${index}`, label: `Complete ${id}.`, next: "hub", completeQuest: id })),
  ];
  const hubChoices = choices.slice(0, 4);
  const extraChoices = choices.slice(4).map((choice) => ({ ...choice, next: "done" }));
  return {
    start: "hub",
    nodes: [
      {
        id: "hub",
        text: "Work?",
        choices: hubChoices,
      },
      { id: "done", text: "Done.", ...(extraChoices.length === 0 ? {} : { choices: extraChoices }) },
    ],
  };
}

function rawNpc(quests: unknown, tree: unknown = rawTree(["q1"])): Record<string, unknown> {
  return { id: "guide", name: "Guide", route: [{ x: 0, z: 0 }], dialogueTree: tree, quests };
}

function rawGardenWorld(npcs: unknown[]): WorldDefinition {
  return {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    spawn: { ...GUIDE_SPAWN },
    garden: { growSeconds: 0, energy: { ...ENERGY } },
    npcs: npcs as NpcDefinition[],
  };
}

// Runtime helpers
async function openRuntime(dataDir: string, world: WorldDefinition, clock: Clock): Promise<WorldRuntime> {
  const config = resolveHost([world], dataDir);
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld, clock.seconds());
  return WorldRuntime.create({ world: resolvedWorld, config, manifest, now: () => clock.nowMs });
}

async function makeRuntime(label: string, world: WorldDefinition, options: { clock?: Clock } = {}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-quest-timed-${label}-`));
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
      nonce: `npc-quest-timed-auth-${authCounter}`,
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
    commandId: `npc-quest-timed-cmd-${commandCounter}`,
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

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

test("timed quest config resolves timeLimitSeconds, defaults to null and rejects invalid bounds with the exact error", () => {
  assert.equal(MAX_QUEST_TIME_LIMIT_SECONDS, 86400);

  const resolved = resolveHost([
    rawGardenWorld([
      rawNpc(
        [
          rawQuest("one", { timeLimitSeconds: 1, timeLimit: "ignored" }),
          rawQuest("max", { timeLimitSeconds: 86400 }),
          rawQuest("none"),
        ],
        rawTree(["one", "max", "none"]),
      ),
    ]),
  ]);
  const quests = resolved.worlds[0]!.npcs[0]!.quests!;
  assert.deepEqual(quests, [
    {
      id: "one",
      title: "Turnip Run",
      need: { items: [{ item: "turnip", count: 2 }] },
      reward: { items: { carrot: 1 }, energy: null },
      repeatable: false,
      timeLimitSeconds: 1,
    },
    {
      id: "max",
      title: "Turnip Run",
      need: { items: [{ item: "turnip", count: 2 }] },
      reward: { items: { carrot: 1 }, energy: null },
      repeatable: false,
      timeLimitSeconds: 86400,
    },
    {
      id: "none",
      title: "Turnip Run",
      need: { items: [{ item: "turnip", count: 2 }] },
      reward: { items: { carrot: 1 }, energy: null },
      repeatable: false,
      timeLimitSeconds: null,
    },
  ]);
  assert.equal("timeLimit" in quests[0]!, false, "unknown fields are dropped");
  assert.equal("timeLimitSeconds" in quests[2]!, true, "omitted limits resolve to null, not an absent key");

  const message =
    'world-host: npc "guide" quests[0].timeLimitSeconds must be an integer between 1 and 86400';
  for (const [label, value] of [
    ["zero", 0],
    ["negative", -1],
    ["fraction", 1.5],
    ["above maximum", 86401],
    ["string", "5"],
    ["null", null],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["boolean", true],
  ] as const) {
    assert.throws(
      () =>
        resolveHost([
          rawGardenWorld([rawNpc([rawQuest("q1", { timeLimitSeconds: value })], rawTree(["q1"]))]),
        ]),
      (error: unknown) => {
        assert.ok(error instanceof Error, label);
        assert.equal(error.message, message, label);
        return true;
      },
      label,
    );
  }
});

test("time limits stay host-local: demo configs are untimed and manifests and /worlds are unchanged", async () => {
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
            Object.hasOwn(quest, "timeLimitSeconds"),
            false,
            `${label}/${world.worldId}/${npc.id}/${quest.id}: raw demo quest stays untimed`,
          );
        }
      }
    }
    const resolved = resolveHost(worlds);
    for (const world of resolved.worlds) {
      for (const npc of world.npcs) {
        for (const quest of npc.quests ?? []) {
          assert.equal(
            quest.timeLimitSeconds,
            null,
            `${label}/${world.worldId}/${npc.id}/${quest.id}: resolved demo quest is untimed`,
          );
        }
      }
    }
  }

  const timedWorld = questWorld([guideNpc([timedQuest()])]);
  const untimedWorld = questWorld([guideNpc([untimedQuest()])]);
  const timedConfig = resolveHost([timedWorld]);
  const untimedConfig = resolveHost([untimedWorld]);
  const timedManifest = manifestForWorld(timedConfig, timedConfig.worlds[0]!, 1_700_000_000);
  const untimedManifest = manifestForWorld(untimedConfig, untimedConfig.worlds[0]!, 1_700_000_000);
  assert.deepEqual(timedManifest.gameplay, untimedManifest.gameplay);
  assert.deepEqual({ ...timedManifest, signature: "" }, { ...untimedManifest, signature: "" });
  const manifestJson = JSON.stringify(timedManifest);
  for (const marker of ["timeLimitSeconds", "remainingSeconds", "questAcceptedAt", "errand", '"quests"']) {
    assert.equal(manifestJson.includes(marker), false, `the signed manifest never carries ${marker}`);
  }

  const hostDataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-quest-timed-worlds-"));
  const port = await freePort();
  const host = await createWorldHost({
    serverId: "npc-quest-timed-worlds",
    url: `http://127.0.0.1:${port}`,
    dataDir: hostDataDir,
    keypair: HOST_KEYS,
    ruleset: {
      gameId: "npc-quest-timed-test",
      engine: "creaton-world-sdk",
      engineVersion: "0.1.0",
      rules: RULES,
    },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [timedWorld],
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = await response.text();
    for (const marker of ["timeLimitSeconds", "remainingSeconds", "questAcceptedAt", "errand", '"quests"']) {
      assert.equal(body.includes(marker), false, `/worlds never carries ${marker}`);
    }
  } finally {
    await host.shutdown();
    await rm(hostDataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// State: validation, helpers, persistence and portable-state isolation
// ---------------------------------------------------------------------------

test("validateWorldSave accepts optional questAcceptedAt and rejects malformed timer maps", () => {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  const player = ensureStoredPlayer(state, OWNER, "Owner", 100);
  assert.equal(validateWorldSave(state), true, "old saves without timers");

  for (const [label, timers] of [
    ["empty map", {}],
    ["empty npc map", { guide: {} }],
    ["zero", { guide: { errand: 0 } }],
    ["fractional", { guide: { errand: 1700000000.125 } }],
    ["maximum", { guide: { errand: MAX_QUEST_ACCEPTED_AT } }],
    ["several", { guide: { a: 1 }, oracle: { b: 2 } }],
  ] as const) {
    (player as unknown as { questAcceptedAt?: unknown }).questAcceptedAt = timers;
    assert.equal(validateWorldSave(state), true, label);
  }

  const invalid: Array<[string, unknown]> = [
    ["string", "timers"],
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
    ["negative", { guide: { errand: -1 } }],
    ["NaN", { guide: { errand: Number.NaN } }],
    ["Infinity", { guide: { errand: Number.POSITIVE_INFINITY } }],
    ["above bound", { guide: { errand: MAX_QUEST_ACCEPTED_AT + 1 } }],
  ];
  for (const [label, timers] of invalid) {
    const candidate = structuredClone(state);
    (candidate.players[OWNER] as unknown as { questAcceptedAt?: unknown }).questAcceptedAt = timers;
    assert.equal(validateWorldSave(candidate), false, label);
  }
});

test("questAcceptedAt helpers are prototype-safe, prune empty maps and stay out of soft state", () => {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  const player = ensureStoredPlayer(state, OWNER, "Owner", 100);
  assert.equal(Object.hasOwn(player, "questAcceptedAt"), false);

  setStoredQuestAcceptedAt(player, "guide", "errand", 100);
  assert.equal(Object.getPrototypeOf(player.questAcceptedAt), null, "outer timer map is null-prototype");
  assert.equal(Object.getPrototypeOf(player.questAcceptedAt!.guide), null, "inner timer map is null-prototype");
  assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), 100);

  setStoredQuestAcceptedAt(player, "__proto__", "constructor", 200);
  setStoredQuestAcceptedAt(player, "constructor", "toString", 300);
  assert.equal(Object.hasOwn(player.questAcceptedAt!, "__proto__"), true, "__proto__ is stored as data");
  assert.equal(Object.hasOwn(player.questAcceptedAt!, "constructor"), true, "constructor is stored as data");
  assert.equal(Object.getPrototypeOf(player.questAcceptedAt), null);
  assert.equal(getStoredQuestAcceptedAt(player, "__proto__", "constructor"), 200);
  assert.equal(getStoredQuestAcceptedAt(player, "constructor", "toString"), 300);
  assert.equal(getStoredQuestAcceptedAt(player, "guide", "__proto__"), undefined);
  assert.equal(getStoredQuestAcceptedAt(player, "toString", "errand"), undefined);
  assert.equal(validateWorldSave(state), true);
  assert.equal(validateWorldSave(JSON.parse(JSON.stringify(state))), true);
  assert.deepEqual(softStateOf(player), { displayName: "Owner" });
  assert.equal(Object.keys(softStateOf(player)).some((key) => /quest|accept|timer/i.test(key)), false);

  // Loaded (plain-object) maps stay safe when arbitrary ids are stored later.
  const loaded = ensureStoredPlayer(state, PLAYER_B, "Bob", 100);
  loaded.questAcceptedAt = JSON.parse('{"guide":{"errand":50}}') as typeof loaded.questAcceptedAt;
  setStoredQuestAcceptedAt(loaded, "guide", "__proto__", 60);
  assert.equal(Object.hasOwn(loaded.questAcceptedAt!.guide!, "__proto__"), true);
  assert.equal(getStoredQuestAcceptedAt(loaded, "guide", "__proto__"), 60);
  assert.equal(getStoredQuestAcceptedAt(loaded, "guide", "errand"), 50);
  assert.equal(validateWorldSave(state), true);

  // Deletion no-ops on missing entries and prunes both levels when the last timer goes.
  deleteStoredQuestAcceptedAt(player, "guide", "missing");
  deleteStoredQuestAcceptedAt(player, "missing", "errand");
  assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), 100);
  deleteStoredQuestAcceptedAt(player, "guide", "errand");
  assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), undefined);
  assert.equal(Object.hasOwn(player.questAcceptedAt!, "guide"), false, "empty inner map is pruned");
  deleteStoredQuestAcceptedAt(player, "__proto__", "constructor");
  deleteStoredQuestAcceptedAt(player, "constructor", "toString");
  assert.equal(Object.hasOwn(player, "questAcceptedAt"), false, "empty outer map field is pruned");
  deleteStoredQuestAcceptedAt(player, "guide", "errand");

  // Quest status deletion has the same pruning and arbitrary-id safety.
  setStoredQuestStatus(player, "guide", "errand", "active");
  setStoredQuestStatus(player, "__proto__", "constructor", "done");
  assert.equal(getStoredQuestStatus(player, "__proto__", "constructor"), "done");
  deleteStoredQuestStatus(player, "guide", "errand");
  assert.equal(getStoredQuestStatus(player, "guide", "errand"), undefined);
  assert.equal(Object.hasOwn(player.quests!, "guide"), false);
  deleteStoredQuestStatus(player, "__proto__", "constructor");
  assert.equal(Object.hasOwn(player, "quests"), false);
  deleteStoredQuestStatus(player, "guide", "errand");
});

test("acceptedAt persists in the world save across flush and restart and drives expiry", async () => {
  const clock = makeClock();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-quest-timed-persist-"));
  const world = questWorld([guideNpc([timedQuest({ timeLimitSeconds: 10 })])]);
  try {
    let runtime = await openRuntime(dataDir, world, clock);
    let acceptMs: number;
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      await talkAs(runtime, "sA", PLAYER_A, clock);
      clock.advance(250);
      assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
      acceptMs = clock.nowMs;
      const acceptedAt = acceptMs / 1000;
      assert.deepEqual(plain(runtime.state.players[PLAYER_A]!.questAcceptedAt), { guide: { errand: acceptedAt } });
      await runtime.flush();
      const saved = JSON.parse(await readFile(runtime.storePath, "utf8")) as {
        players: Record<string, Record<string, unknown>>;
      };
      assert.equal(validateWorldSave(saved), true);
      assert.deepEqual(plain(saved.players[PLAYER_A]!.questAcceptedAt), { guide: { errand: acceptedAt } });
      assert.deepEqual(plain(saved.players[PLAYER_A]!.quests), { guide: { errand: "active" } });
    } finally {
      await runtime.dispose();
    }

    // Reopen after one second: the stored acceptance time is unchanged.
    clock.advance(1000);
    runtime = await openRuntime(dataDir, world, clock);
    try {
      assert.equal(validateWorldSave(runtime.state), true);
      assert.equal(getStoredQuestAcceptedAt(runtime.state.players[PLAYER_A]!, "guide", "errand"), acceptMs / 1000);
      const a = new MockTransport();
      await join(runtime, "sA-2", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      const row = a.latestInterest().self.quests![0]!;
      assert.equal(row.status, "active");
      assert.equal(row.expiresAt, acceptMs / 1000 + 10);
      assert.ok(
        Math.abs(row.remainingSeconds! - (acceptMs / 1000 + 10 - clock.seconds())) < 1e-9,
        "remaining time is derived from the persisted acceptance time",
      );

      // No expiry just before the deadline.
      clock.advance(8999);
      runtime.tick(100);
      assert.equal(a.expiredEvents().length, 0);
      assert.equal(getStoredQuestStatus(runtime.state.players[PLAYER_A]!, "guide", "errand"), "active");

      // The exact deadline expires it and removes both stored fields.
      clock.advance(1);
      runtime.tick(100);
      const expired = a.expiredEvents();
      assert.equal(expired.length, 1);
      assert.equal(expired[0]!.data.at, acceptMs / 1000 + 10);
      assert.equal(Object.hasOwn(runtime.state.players[PLAYER_A]!, "quests"), false);
      assert.equal(Object.hasOwn(runtime.state.players[PLAYER_A]!, "questAcceptedAt"), false);
      assert.deepEqual(a.latestInterest().self.quests, []);
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("questAcceptedAt never leaks into soft exports, imports or portal tickets", async () => {
  const world = questWorld([guideNpc([timedQuest({ timeLimitSeconds: 30 })])]);
  const source = await makeRuntime("timed-export-source", world);
  const target = await makeRuntime("timed-export-target", world);
  const fresh = await makeRuntime("timed-export-fresh", world);
  try {
    const a = new MockTransport();
    await join(source.runtime, "sA", a, PLAYER_A_KEYS, source.clock, "Ada");
    await talkAs(source.runtime, "sA", PLAYER_A, source.clock);
    source.clock.advance(250);
    assert.equal((await talkChoiceAs(source.runtime, "sA", PLAYER_A, "accept-0", source.clock)).ok, true);
    const sourcePlayer = source.runtime.state.players[PLAYER_A]!;
    sourcePlayer.inventory = { turnip: 2 };
    assert.equal(typeof getStoredQuestAcceptedAt(sourcePlayer, "guide", "errand"), "number");
    assert.deepEqual(Object.keys(softStateOf(sourcePlayer)).sort(), ["displayName", "inventory.turnip"]);

    const envelope = source.runtime.createPlayerExport(PLAYER_A);
    const exportJson = JSON.stringify(envelope);
    for (const marker of ["questAcceptedAt", "acceptedAt", "errand", "remainingSeconds"]) {
      assert.equal(exportJson.includes(marker), false, `the export payload never mentions ${marker}`);
    }
    assert.equal(
      envelope.payload.entries.some((entry) => /quest|accept|timer/i.test(entry.key)),
      false,
    );

    // Importing a soft export into a player with an existing timer leaves it intact.
    const targetPlayer = ensureStoredPlayer(target.runtime.state, PLAYER_A, "Ada", 100);
    setStoredQuestStatus(targetPlayer, "guide", "errand", "active");
    setStoredQuestAcceptedAt(targetPlayer, "guide", "errand", 42);
    target.clock.advance(1000);
    fresh.clock.advance(1000);
    const merged = target.runtime.importSoft({
      envelope,
      mode: "merge",
      sourceManifest: source.runtime.manifest,
      now: target.clock.seconds(),
    });
    assert.equal(merged.ok, true, JSON.stringify(merged));
    assert.equal(getStoredQuestAcceptedAt(targetPlayer, "guide", "errand"), 42);
    assert.equal(getStoredQuestStatus(targetPlayer, "guide", "errand"), "active");
    assert.equal(targetPlayer.inventory.turnip, 2);

    // A fresh-character import creates neither quest progress nor timers.
    const created = fresh.runtime.importSoft({
      envelope,
      mode: "new-character",
      sourceManifest: source.runtime.manifest,
      now: fresh.clock.seconds(),
    });
    assert.equal(created.ok, true, JSON.stringify(created));
    const freshPlayer = fresh.runtime.state.players[PLAYER_A]!;
    assert.equal(Object.hasOwn(freshPlayer, "quests"), false);
    assert.equal(Object.hasOwn(freshPlayer, "questAcceptedAt"), false);

    // Portal tickets carry no player timers and consuming one changes none.
    const nowSec = Math.floor(target.clock.nowMs / 1000);
    const ticket = createPortalTicket(
      {
        rulesetHash: target.runtime.manifest.rulesetHash,
        playerPubkey: PLAYER_A,
        sourceServerId: target.runtime.manifest.serverId,
        targetWorldId: target.runtime.world.worldId,
        targetShardId: target.runtime.world.shardId,
        nonce: "timed-quest-portal-nonce-1",
        issuedAt: nowSec,
        expiresAt: nowSec + 120,
      },
      HOST_KEYS.secretKey,
      PLAYER_A_KEYS.secretKey,
    );
    const ticketJson = JSON.stringify(ticket);
    for (const marker of ["questAcceptedAt", "acceptedAt", "errand", "remainingSeconds"]) {
      assert.equal(ticketJson.includes(marker), false, `the portal ticket never mentions ${marker}`);
    }
    assert.equal(target.runtime.acceptPortal(ticket, target.runtime.manifest, nowSec).ok, true);
    assert.equal(getStoredQuestAcceptedAt(targetPlayer, "guide", "errand"), 42);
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

// ---------------------------------------------------------------------------
// Runtime: acceptance, completion, expiry and trackers
// ---------------------------------------------------------------------------

test("accepting timed quests records acceptedAt; untimed accepts record nothing and idempotent accepts leave it alone", async () => {
  const world = questWorld([
    guideNpc([
      timedQuest({ id: "timed", timeLimitSeconds: 10 }),
      untimedQuest({
        id: "plain",
        need: { item: "carrot", count: 1 },
        reward: { items: { tomato: 1 } },
        repeatable: true,
      }),
    ]),
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("accept-timed-untimed", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;

    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    const timedAcceptedAt = clock.seconds();
    assert.equal(getStoredQuestStatus(player, "guide", "timed"), "active");
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "timed"), timedAcceptedAt);
    assert.equal(Object.hasOwn(player.questAcceptedAt!, "guide"), true);
    assert.equal(Object.hasOwn(player.questAcceptedAt!.guide!, "plain"), false);
    assert.equal(a.countEvents("quest"), 1);

    // Re-accepting an already active timed quest is idempotent: no timer reset, no event.
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "timed"), timedAcceptedAt);
    assert.equal(a.countEvents("quest"), 1);

    // An untimed first accept writes no timer.
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-1", clock)).ok, true);
    assert.equal(getStoredQuestStatus(player, "guide", "plain"), "active");
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "plain"), undefined);
    assert.equal(Object.hasOwn(player.questAcceptedAt!.guide!, "plain"), false);
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "timed"), timedAcceptedAt);
    assert.equal(a.countEvents("quest"), 2);

    // A stale timer on an untimed quest is cleared when that quest is activated again.
    player.inventory = { ...player.inventory, carrot: 1 };
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-1", clock)).ok, true);
    assert.equal(getStoredQuestStatus(player, "guide", "plain"), "done");
    setStoredQuestAcceptedAt(player, "guide", "plain", 123);
    assert.equal(validateWorldSave(runtime.state), true);
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-1", clock)).ok, true);
    assert.equal(getStoredQuestStatus(player, "guide", "plain"), "active");
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "plain"), undefined);
    assert.equal(Object.hasOwn(player.questAcceptedAt!.guide!, "plain"), false);
    assert.equal(
      getStoredQuestAcceptedAt(player, "guide", "timed"),
      timedAcceptedAt,
      "untimed activation never touches another quest's timer",
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("repeatable timed re-accept overwrites acceptedAt; completion clears it and done timed quests never expire", async () => {
  const world = questWorld([
    guideNpc([timedQuest({ id: "errand", timeLimitSeconds: 5, repeatable: true })]),
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("repeatable-timed", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;

    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    const firstAcceptedAt = clock.seconds();
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), firstAcceptedAt);
    player.inventory.turnip = 2;

    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)).ok, true);
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "done");
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), undefined);
    assert.equal(Object.hasOwn(player, "questAcceptedAt"), false);
    assert.deepEqual(plain(player.quests), { guide: { errand: "done" } });
    assert.equal(a.events("quest").at(-1).data.status, "completed");

    // Advancing well past the first deadline never expires a completed quest.
    clock.advance(10_000);
    runtime.tick(100);
    assert.equal(a.expiredEvents().length, 0);
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "done");
    const doneRow = a.latestInterest().self.quests!.find((row) => row.questId === "errand")!;
    assert.equal(doneRow.status, "done");
    assert.equal("expiresAt" in doneRow, false);
    assert.equal("remainingSeconds" in doneRow, false);

    // Re-accepting the done repeatable quest starts a fresh timer.
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    const reacceptedAt = clock.seconds();
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), reacceptedAt);
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active");
    assert.equal(a.events("quest").at(-1).data.status, "accepted");

    // An active repeatable accept stays idempotent and does not reset the new timer.
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), reacceptedAt);
    assert.equal(a.events("quest").filter((event) => event.data.status === "accepted").length, 2);

    const nowAtTick = clock.seconds();
    runtime.tick(100);
    const activeRow = a.latestInterest().self.quests![0]!;
    assert.equal(activeRow.expiresAt, reacceptedAt + 5);
    assert.ok(Math.abs(activeRow.remainingSeconds! - (reacceptedAt + 5 - nowAtTick)) < 1e-9);
    assert.ok(activeRow.remainingSeconds! > 0, "the fresh timer is not the old deadline");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("an active timed quest without acceptedAt gets a full timer at the tick, interest shows the full limit, and missing timers never expire hand-ins", async () => {
  const world = questWorld([guideNpc([timedQuest({ timeLimitSeconds: 5 })])]);
  const { runtime, dataDir, clock } = await makeRuntime("missing-timer", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const t0 = clock.seconds();

    // Simulate an old save (or a config that gained a time limit later): active, no timer.
    const bPlayer = ensureStoredPlayer(runtime.state, PLAYER_B, "Bob", t0);
    setStoredQuestStatus(bPlayer, "guide", "errand", "active");
    const b = new MockTransport();
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const beforeTick = b.latestInterest().self.quests![0]!;
    assert.equal(beforeTick.status, "active");
    assert.equal(beforeTick.expiresAt, t0 + 5);
    assert.equal(beforeTick.remainingSeconds, 5);
    assert.equal(
      getStoredQuestAcceptedAt(bPlayer, "guide", "errand"),
      undefined,
      "interest treats a missing timer as accepted now without mutating it",
    );

    // The tick initializes the timer at its own host time instead of expiring.
    runtime.tick(100);
    assert.equal(getStoredQuestAcceptedAt(bPlayer, "guide", "errand"), t0);
    assert.equal(a.expiredEvents().length, 0);
    assert.equal(b.expiredEvents().length, 0);
    const afterTick = b.latestInterest().self.quests![0]!;
    assert.equal(afterTick.expiresAt, t0 + 5);
    assert.equal(afterTick.remainingSeconds, 5);

    clock.advance(2000);
    runtime.tick(100);
    assert.equal(a.expiredEvents().length, 0);
    assert.equal(b.latestInterest().self.quests![0]!.remainingSeconds, 3);

    clock.advance(3000);
    runtime.tick(100);
    const expired = a.expiredEvents();
    assert.equal(expired.length, 1);
    assert.equal(expired[0]!.data.from, PLAYER_B);
    assert.equal(expired[0]!.data.at, t0 + 5);
    assert.equal(Object.hasOwn(bPlayer, "quests"), false);
    assert.equal(Object.hasOwn(bPlayer, "questAcceptedAt"), false);

    // Missing acceptedAt is also treated as not expired by hand-in before any tick.
    const cPlayer = ensureStoredPlayer(runtime.state, PLAYER_C, "Cara", clock.seconds());
    setStoredQuestStatus(cPlayer, "guide", "errand", "active");
    const c = new MockTransport();
    await join(runtime, "sC", c, PLAYER_C_KEYS, clock, "Cara");
    assert.equal(getStoredQuestAcceptedAt(cPlayer, "guide", "errand"), undefined);
    cPlayer.inventory.turnip = 2;
    await talkAs(runtime, "sC", PLAYER_C, clock);
    clock.advance(250);
    const completed = await talkChoiceAs(runtime, "sC", PLAYER_C, "complete-0", clock);
    assert.equal(completed.ok, true, JSON.stringify(completed));
    assert.deepEqual(successResultOf(completed), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "Done.",
      nodeId: "done",
      choices: [],
      quest: { npcId: "guide", questId: "errand", status: "completed" },
      at: clock.seconds(),
    });
    assert.equal(getStoredQuestStatus(cPlayer, "guide", "errand"), "done");
    assert.equal(getStoredQuestAcceptedAt(cPlayer, "guide", "errand"), undefined);
    assert.deepEqual(cPlayer.inventory, { carrot: 1 });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("the expiry tick expires at the exact deadline with one event, no side effects, and is idempotent; re-accept starts fresh", async () => {
  const world = questWorld(
    [
      guideNpc([
        timedQuest({
          id: "errand",
          timeLimitSeconds: 5,
          reward: { items: { carrot: 1 }, energy: 2, tools: ["hoe"], coins: 5 },
        }),
      ]),
    ],
    { coins: { starting: 3 }, tools: [{ id: "hoe", name: "Hoe", effect: "harvestBonus", value: 2 }] },
  );
  const { runtime, dataDir, clock } = await makeRuntime("expiry-main", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const player = runtime.state.players[PLAYER_A]!;

    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    const acceptMs = clock.nowMs;
    const acceptedAt = acceptMs / 1000;
    player.inventory = { turnip: 2 };

    // Leave the player on the hub with a recorded talk, then tick just before
    // the deadline: nothing expires and no side effect appears.
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(acceptMs + 4999 - clock.nowMs);
    runtime.tick(100);
    assert.equal(a.expiredEvents().length, 0);
    const justBefore = a.latestInterest().self.quests![0]!;
    assert.equal(justBefore.status, "active");
    assert.equal(justBefore.expiresAt, acceptedAt + 5);
    assert.ok(justBefore.remainingSeconds! > 0 && justBefore.remainingSeconds! <= 0.0011);

    const before = {
      inventory: plain(player.inventory),
      energy: player.energy,
      tools: player.tools === undefined ? undefined : [...player.tools],
      coins: player.coins,
      claims: plain(runtime.state.claims),
      lastTalkAt: sessionOf(runtime, "sA").lastTalkAt,
      nodes: plain(sessionOf(runtime, "sA").npcDialogueNodes ?? {}),
    };

    clock.advance(1);
    runtime.tick(100);
    const expectedEvent = {
      type: "quest",
      data: {
        from: PLAYER_A,
        name: "Ada",
        npcId: "guide",
        questId: "errand",
        title: "Timed Errand",
        status: "expired",
        at: acceptedAt + 5,
      },
    };
    for (const transport of [a, b]) {
      assert.deepEqual(transport.expiredEvents(), [expectedEvent]);
    }
    assert.equal(Object.hasOwn(player, "quests"), false);
    assert.equal(Object.hasOwn(player, "questAcceptedAt"), false);
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), undefined);
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), undefined);
    assert.deepEqual(a.latestInterest().self.quests, [], "the tracker row is gone on the same tick");
    assert.deepEqual(b.latestInterest().self.quests, []);

    // No rewards, inventory, energy, tools, coins, claims, dialogue node or
    // session state changed.
    assert.deepEqual(plain(player.inventory), before.inventory);
    assert.equal(player.energy, before.energy);
    assert.deepEqual(player.tools === undefined ? undefined : [...player.tools], before.tools);
    assert.equal(player.coins, before.coins);
    assert.deepEqual(plain(runtime.state.claims), before.claims);
    assert.equal(sessionOf(runtime, "sA").lastTalkAt, before.lastTalkAt);
    assert.deepEqual(plain(sessionOf(runtime, "sA").npcDialogueNodes ?? {}), before.nodes);

    // A second tick emits nothing and changes nothing.
    runtime.tick(100);
    assert.equal(a.expiredEvents().length, 1);
    assert.equal(a.countEvents("quest"), 2, "quick accept and expiry only");
    assert.equal(b.countEvents("quest"), 2);

    // After the tick removal, hand-in behaves as inactive.
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)), QUEST_NOT_ACTIVE);

    // Re-accepting after expiry activates the quest with a fresh full timer.
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    const reacceptedAt = clock.seconds();
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active");
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), reacceptedAt);
    assert.equal(a.events("quest").at(-1).data.status, "accepted");
    runtime.tick(100);
    const freshRow = a.latestInterest().self.quests![0]!;
    assert.equal(freshRow.expiresAt, reacceptedAt + 5);
    assert.equal(freshRow.remainingSeconds, 5);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("expiry handles multiple quests, multiple players and offline players with one event each", async () => {
  const world = questWorld([
    guideNpc([
      timedQuest({ id: "first", title: "First", timeLimitSeconds: 5 }),
      timedQuest({ id: "second", title: "Second", timeLimitSeconds: 5 }),
    ]),
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("expiry-multi", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const now0 = clock.seconds();
    const aPlayer = runtime.state.players[PLAYER_A]!;
    const bPlayer = runtime.state.players[PLAYER_B]!;

    setStoredQuestStatus(aPlayer, "guide", "first", "active");
    setStoredQuestAcceptedAt(aPlayer, "guide", "first", now0);
    setStoredQuestStatus(aPlayer, "guide", "second", "active");
    setStoredQuestAcceptedAt(aPlayer, "guide", "second", now0);
    setStoredQuestStatus(bPlayer, "guide", "second", "active");
    setStoredQuestAcceptedAt(bPlayer, "guide", "second", now0 + 1);

    // Offline player C never joins a session but still owns an active timed quest.
    const cPlayer = ensureStoredPlayer(runtime.state, PLAYER_C, "Cara", now0);
    setStoredQuestStatus(cPlayer, "guide", "first", "active");
    setStoredQuestAcceptedAt(cPlayer, "guide", "first", now0);

    clock.advance(5000);
    runtime.tick(100);
    const expectedAt = now0 + 5;
    const expectedExpired = [
      {
        type: "quest",
        data: {
          from: PLAYER_A,
          name: "Ada",
          npcId: "guide",
          questId: "first",
          title: "First",
          status: "expired",
          at: expectedAt,
        },
      },
      {
        type: "quest",
        data: {
          from: PLAYER_A,
          name: "Ada",
          npcId: "guide",
          questId: "second",
          title: "Second",
          status: "expired",
          at: expectedAt,
        },
      },
      {
        type: "quest",
        data: {
          from: PLAYER_C,
          name: "Cara",
          npcId: "guide",
          questId: "first",
          title: "First",
          status: "expired",
          at: expectedAt,
        },
      },
    ];
    assert.deepEqual(a.expiredEvents(), expectedExpired);
    assert.deepEqual(b.expiredEvents(), expectedExpired);
    assert.equal(Object.hasOwn(aPlayer, "quests"), false);
    assert.equal(Object.hasOwn(aPlayer, "questAcceptedAt"), false);
    assert.equal(Object.hasOwn(cPlayer, "quests"), false);
    assert.equal(Object.hasOwn(cPlayer, "questAcceptedAt"), false);
    assert.equal(getStoredQuestStatus(bPlayer, "guide", "second"), "active");
    assert.equal(getStoredQuestAcceptedAt(bPlayer, "guide", "second"), now0 + 1);
    assert.equal(validateWorldSave(runtime.state), true);

    assert.deepEqual(a.latestInterest().self.quests, []);
    const bRow = b.latestInterest().self.quests![0]!;
    assert.equal(bRow.questId, "second");
    assert.equal(bRow.expiresAt, now0 + 6);
    assert.equal(bRow.remainingSeconds, 1);

    // One second later the remaining player's timer expires too.
    clock.advance(1000);
    runtime.tick(100);
    assert.equal(a.expiredEvents().length, 4);
    assert.equal(b.expiredEvents().length, 4);
    assert.deepEqual(a.expiredEvents().at(-1), {
      type: "quest",
      data: {
        from: PLAYER_B,
        name: "Bob",
        npcId: "guide",
        questId: "second",
        title: "Second",
        status: "expired",
        at: now0 + 6,
      },
    });
    assert.equal(Object.hasOwn(bPlayer, "quests"), false);
    assert.equal(Object.hasOwn(bPlayer, "questAcceptedAt"), false);
    assert.deepEqual(b.latestInterest().self.quests, []);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("an expired prerequisite locks new dependents while active dependents survive, and done timed quests stay done", async () => {
  const first = timedQuest({ id: "first", title: "First", timeLimitSeconds: 5, repeatable: true });
  const second = untimedQuest({
    id: "second",
    title: "Second",
    requires: { npcId: "guide", questId: "first" },
  });
  const third = untimedQuest({
    id: "third",
    title: "Third",
    requires: { npcId: "guide", questId: "first" },
  });
  const world = questWorld([guideNpc([first, second, third])]);
  const { runtime, dataDir, clock } = await makeRuntime("chain-expiry", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;

    // Complete the timed prerequisite before its first deadline.
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    player.inventory.turnip = 2;
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)).ok, true);
    assert.equal(getStoredQuestStatus(player, "guide", "first"), "done");

    // The done timed quest is never expired, even well past its original deadline.
    clock.advance(10_000);
    runtime.tick(100);
    assert.equal(a.expiredEvents().length, 0);
    assert.equal(getStoredQuestStatus(player, "guide", "first"), "done");
    assert.equal(Object.hasOwn(player, "questAcceptedAt"), false);
    const doneRow = a.latestInterest().self.quests!.find((row) => row.questId === "first")!;
    assert.equal(doneRow.status, "done");
    assert.equal("expiresAt" in doneRow, false);
    assert.equal("remainingSeconds" in doneRow, false);

    // Accept a dependent while the prerequisite is still done.
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-1", clock)).ok, true);
    assert.equal(getStoredQuestStatus(player, "guide", "second"), "active");
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "second"), undefined);

    // Re-activate the repeatable prerequisite to give it a new timer, while
    // the dependent remains active.
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    const reacceptedAt = clock.seconds();
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "first"), reacceptedAt);
    assert.equal(getStoredQuestStatus(player, "guide", "second"), "active");

    const deadlineMs = Math.round(reacceptedAt * 1000) + 5000;
    clock.advance(deadlineMs - clock.nowMs);
    runtime.tick(100);
    const expired = a.expiredEvents();
    assert.equal(expired.length, 1);
    assert.equal(expired[0]!.data.questId, "first");
    assert.equal(expired[0]!.data.title, "First");
    assert.equal(getStoredQuestStatus(player, "guide", "first"), undefined);
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "first"), undefined);
    assert.equal(
      getStoredQuestStatus(player, "guide", "second"),
      "active",
      "an already active dependent survives prerequisite expiry",
    );

    // A new dependent cannot be accepted while the prerequisite is expired.
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    const locked = await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-2", clock);
    assert.deepEqual(failureOf(locked), QUEST_LOCKED);
    assert.equal(getStoredQuestStatus(player, "guide", "third"), undefined);
    assert.equal(getStoredQuestStatus(player, "guide", "second"), "active");
    const rows = a.latestInterest().self.quests!;
    assert.deepEqual(
      rows.map((row) => [row.questId, row.status]),
      [["second", "active"]],
      "only the surviving active dependent is tracked",
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("hand-in at the deadline fails quest_expired before the tick, item check or cooldown, while an earlier hand-in succeeds", async () => {
  const world = questWorld([guideNpc([timedQuest({ timeLimitSeconds: 5 })])]);
  const { runtime, dataDir, clock } = await makeRuntime("completion-deadline", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const aPlayer = runtime.state.players[PLAYER_A]!;

    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    const acceptMs = clock.nowMs;
    // Insufficient items prove the expiry check runs before the item check.
    aPlayer.inventory = { turnip: 1 };
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, clock);
    clock.advance(acceptMs + 5000 - clock.nowMs);
    const talkCount = a.countEvents("npc:talk");
    const questCount = a.countEvents("quest");
    const lastTalkAt = sessionOf(runtime, "sA").lastTalkAt;
    const nodes = plain(sessionOf(runtime, "sA").npcDialogueNodes ?? {});
    const timerBefore = getStoredQuestAcceptedAt(aPlayer, "guide", "errand");

    const expired = await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock);
    assert.deepEqual(failureOf(expired), QUEST_EXPIRED);
    assert.equal(getStoredQuestStatus(aPlayer, "guide", "errand"), "active");
    assert.equal(getStoredQuestAcceptedAt(aPlayer, "guide", "errand"), timerBefore);
    assert.deepEqual(aPlayer.inventory, { turnip: 1 });
    assert.equal(a.countEvents("npc:talk"), talkCount, "no talk event on a rejected hand-in");
    assert.equal(a.countEvents("quest"), questCount, "no quest event on a rejected hand-in");
    assert.equal(sessionOf(runtime, "sA").lastTalkAt, lastTalkAt, "cooldown is not stamped");
    assert.deepEqual(plain(sessionOf(runtime, "sA").npcDialogueNodes ?? {}), nodes, "node does not advance");

    // A fresh player accepting and handing in just before the deadline succeeds.
    const b = new MockTransport();
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const bPlayer = runtime.state.players[PLAYER_B]!;
    await talkAs(runtime, "sB", PLAYER_B, clock);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sB", PLAYER_B, "accept-0", clock)).ok, true);
    const bAcceptMs = clock.nowMs;
    bPlayer.inventory.turnip = 2;
    clock.advance(250);
    await talkAs(runtime, "sB", PLAYER_B, clock);
    clock.advance(bAcceptMs + 4999 - clock.nowMs);
    const completed = await talkChoiceAs(runtime, "sB", PLAYER_B, "complete-0", clock);
    assert.equal(completed.ok, true, JSON.stringify(completed));
    assert.deepEqual(successResultOf(completed), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "Done.",
      nodeId: "done",
      choices: [],
      quest: { npcId: "guide", questId: "errand", status: "completed" },
      at: clock.seconds(),
    });
    assert.equal(getStoredQuestStatus(bPlayer, "guide", "errand"), "done");
    assert.equal(getStoredQuestAcceptedAt(bPlayer, "guide", "errand"), undefined);
    assert.deepEqual(bPlayer.inventory, { carrot: 1 });
    assert.equal(b.events("quest").at(-1).data.status, "completed");
    // The overdue player's state is untouched by the other player's success.
    assert.equal(getStoredQuestStatus(aPlayer, "guide", "errand"), "active");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("choice filtering hides an overdue hand-in before the tick and shows accept again once expiration removes the status", async () => {
  const world = questWorld([guideNpc([timedQuest({ timeLimitSeconds: 5 })])], {
    filterDialogueChoices: true,
  });
  const { runtime, dataDir, clock } = await makeRuntime("choice-filter-timed", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;

    const initial = successResultOf(await talkAs(runtime, "sA", PLAYER_A, clock)) as Record<string, unknown>;
    assert.deepEqual(initial.choices, [
      { id: "accept-0", label: "Accept errand." },
      { id: "leave", label: "Leave." },
    ]);

    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    const acceptMs = clock.nowMs;
    player.inventory.turnip = 2;

    clock.advance(250);
    const active = successResultOf(await talkAs(runtime, "sA", PLAYER_A, clock)) as Record<string, unknown>;
    assert.deepEqual(active.choices, [
      { id: "complete-0", label: "Complete errand." },
      { id: "leave", label: "Leave." },
    ]);

    // Move past the deadline without ticking: the hand-in is already hidden.
    clock.advance(acceptMs + 5000 - clock.nowMs);
    const talkCount = a.countEvents("npc:talk");
    const questCount = a.countEvents("quest");
    const lastTalkAt = sessionOf(runtime, "sA").lastTalkAt;
    const nodes = plain(sessionOf(runtime, "sA").npcDialogueNodes ?? {});
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "complete-0", clock)),
      UNKNOWN_CHOICE,
    );
    assert.equal(getStoredQuestStatus(player, "guide", "errand"), "active");
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), acceptMs / 1000);
    assert.deepEqual(player.inventory, { turnip: 2 });
    assert.equal(a.countEvents("npc:talk"), talkCount);
    assert.equal(a.countEvents("quest"), questCount);
    assert.equal(sessionOf(runtime, "sA").lastTalkAt, lastTalkAt);
    assert.deepEqual(plain(sessionOf(runtime, "sA").npcDialogueNodes ?? {}), nodes);

    // The tick removes the overdue status and emits the expiry event.
    runtime.tick(100);
    assert.equal(a.expiredEvents().length, 1);
    assert.equal(Object.hasOwn(player, "quests"), false);
    assert.deepEqual(a.latestInterest().self.quests, []);

    // Accept becomes available again; the hand-in stays hidden until re-accepted.
    const afterExpiry = successResultOf(await talkAs(runtime, "sA", PLAYER_A, clock)) as Record<string, unknown>;
    assert.deepEqual(afterExpiry.choices, [
      { id: "accept-0", label: "Accept errand." },
      { id: "leave", label: "Leave." },
    ]);
    clock.advance(250);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "accept-0", clock)).ok, true);
    const reacceptedAt = clock.seconds();
    assert.equal(getStoredQuestAcceptedAt(player, "guide", "errand"), reacceptedAt);
    assert.equal(a.events("quest").at(-1).data.status, "accepted");

    clock.advance(250);
    const reactivated = successResultOf(await talkAs(runtime, "sA", PLAYER_A, clock)) as Record<string, unknown>;
    assert.deepEqual(reactivated.choices, [
      { id: "complete-0", label: "Complete errand." },
      { id: "leave", label: "Leave." },
    ]);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("interest exposes expiresAt and remainingSeconds only for active timed quests, in both row shapes and per player", async () => {
  const world = questWorld([
    guideNpc([
      timedQuest({ id: "single", title: "Single", timeLimitSeconds: 10 }),
      timedQuest({
        id: "multi",
        title: "Multi",
        need: { items: { carrot: 2, turnip: 1 } },
        reward: { energy: 2 },
        timeLimitSeconds: 20,
      }),
      timedQuest({
        id: "repeat",
        title: "Repeat",
        need: { item: "turnip", count: 1 },
        reward: { items: { tomato: 1 } },
        repeatable: true,
        timeLimitSeconds: 30,
      }),
      untimedQuest({
        id: "plain",
        title: "Plain",
        need: { item: "carrot", count: 1 },
        reward: { items: { tomato: 1 } },
      }),
    ]),
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("interest-shapes", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const t0 = clock.seconds();
    const aPlayer = runtime.state.players[PLAYER_A]!;
    const bPlayer = runtime.state.players[PLAYER_B]!;

    setStoredQuestStatus(aPlayer, "guide", "single", "active");
    setStoredQuestAcceptedAt(aPlayer, "guide", "single", t0);
    setStoredQuestStatus(aPlayer, "guide", "multi", "active");
    setStoredQuestAcceptedAt(aPlayer, "guide", "multi", t0 + 4);
    setStoredQuestStatus(aPlayer, "guide", "repeat", "active");
    setStoredQuestAcceptedAt(aPlayer, "guide", "repeat", t0 + 10);
    setStoredQuestStatus(aPlayer, "guide", "plain", "active");

    setStoredQuestStatus(bPlayer, "guide", "single", "active");
    setStoredQuestAcceptedAt(bPlayer, "guide", "single", t0 + 2);
    setStoredQuestStatus(bPlayer, "guide", "repeat", "done");
    setStoredQuestAcceptedAt(bPlayer, "guide", "repeat", t0);
    setStoredQuestStatus(bPlayer, "guide", "plain", "active");

    runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.quests, [
      {
        npcId: "guide",
        npcName: "Guide",
        questId: "single",
        title: "Single",
        item: "turnip",
        count: 2,
        have: 0,
        status: "active",
        expiresAt: t0 + 10,
        remainingSeconds: 10,
        reward: { items: { carrot: 1 }, energy: null },
      },
      {
        npcId: "guide",
        npcName: "Guide",
        questId: "multi",
        title: "Multi",
        items: [
          { item: "carrot", count: 2, have: 0 },
          { item: "turnip", count: 1, have: 0 },
        ],
        status: "active",
        expiresAt: t0 + 24,
        remainingSeconds: 24,
        reward: { items: {}, energy: 2 },
      },
      {
        npcId: "guide",
        npcName: "Guide",
        questId: "repeat",
        title: "Repeat",
        item: "turnip",
        count: 1,
        have: 0,
        status: "active",
        expiresAt: t0 + 40,
        remainingSeconds: 40,
        reward: { items: { tomato: 1 }, energy: null },
        repeatable: true,
      },
      {
        npcId: "guide",
        npcName: "Guide",
        questId: "plain",
        title: "Plain",
        item: "carrot",
        count: 1,
        have: 0,
        status: "active",
        reward: { items: { tomato: 1 }, energy: null },
      },
    ]);
    assert.deepEqual(b.latestInterest().self.quests, [
      {
        npcId: "guide",
        npcName: "Guide",
        questId: "single",
        title: "Single",
        item: "turnip",
        count: 2,
        have: 0,
        status: "active",
        expiresAt: t0 + 12,
        remainingSeconds: 12,
        reward: { items: { carrot: 1 }, energy: null },
      },
      {
        npcId: "guide",
        npcName: "Guide",
        questId: "repeat",
        title: "Repeat",
        item: "turnip",
        count: 1,
        have: 0,
        status: "done",
        reward: { items: { tomato: 1 }, energy: null },
        repeatable: true,
      },
      {
        npcId: "guide",
        npcName: "Guide",
        questId: "plain",
        title: "Plain",
        item: "carrot",
        count: 1,
        have: 0,
        status: "active",
        reward: { items: { tomato: 1 }, energy: null },
      },
    ]);
    for (const row of [
      ...a.latestInterest().self.quests!,
      ...b.latestInterest().self.quests!,
    ]) {
      if (row.questId === "plain" || row.status === "done") {
        assert.equal("expiresAt" in row, false, `${row.questId}/${row.status} omits expiresAt`);
        assert.equal("remainingSeconds" in row, false, `${row.questId}/${row.status} omits remainingSeconds`);
      }
    }

    // Countdowns are fresh per tick and decrease for each active timed quest.
    clock.advance(2000);
    runtime.tick(100);
    const aRows = a.latestInterest().self.quests!;
    assert.deepEqual(
      aRows.map((row) => [row.questId, row.expiresAt, row.remainingSeconds]),
      [
        ["single", t0 + 10, 8],
        ["multi", t0 + 24, 22],
        ["repeat", t0 + 40, 38],
        ["plain", undefined, undefined],
      ],
    );
    assert.equal(b.latestInterest().self.quests![0]!.remainingSeconds, 10);

    // Rejoin B after B's single deadline but before any tick: the active row
    // remains and its countdown floors at zero.
    await runtime.leaveSession("sB");
    clock.advance(11_000);
    const b2 = new MockTransport();
    await join(runtime, "sB-2", b2, PLAYER_B_KEYS, clock, "Bob");
    const overdue = b2.latestInterest().self.quests![0]!;
    assert.equal(overdue.questId, "single");
    assert.equal(overdue.status, "active");
    assert.equal(overdue.expiresAt, t0 + 12);
    assert.equal(overdue.remainingSeconds, 0);

    // The next tick removes A's and B's overdue single runs together.
    runtime.tick(100);
    assert.deepEqual(
      a.expiredEvents().map((event) => [event.data.from, event.data.questId]),
      [
        [PLAYER_A, "single"],
        [PLAYER_B, "single"],
      ],
    );
    assert.equal(validateWorldSave(runtime.state), true);
    assert.deepEqual(
      a.latestInterest().self.quests!.map((row) => [row.questId, row.status, row.expiresAt, row.remainingSeconds]),
      [
        ["multi", "active", t0 + 24, 11],
        ["repeat", "active", t0 + 40, 27],
        ["plain", "active", undefined, undefined],
      ],
    );
    assert.deepEqual(
      b2.latestInterest().self.quests!.map((row) => [row.questId, row.status, row.expiresAt, row.remainingSeconds]),
      [
        ["repeat", "done", undefined, undefined],
        ["plain", "active", undefined, undefined],
      ],
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("stale timers for untimed, unknown and done quests are ignored and malformed or late timers never break a tick", async () => {
  const world = questWorld([
    guideNpc([
      timedQuest({ id: "timed", timeLimitSeconds: 5 }),
      untimedQuest({
        id: "plain",
        need: { item: "carrot", count: 1 },
        reward: { items: { tomato: 1 } },
      }),
    ]),
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("stale-timers", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const now0 = clock.seconds();
    const aPlayer = runtime.state.players[PLAYER_A]!;
    const bPlayer = runtime.state.players[PLAYER_B]!;

    // Stale entries for an untimed active quest, a removed quest and a removed NPC.
    setStoredQuestStatus(aPlayer, "guide", "plain", "active");
    setStoredQuestAcceptedAt(aPlayer, "guide", "plain", 0);
    setStoredQuestAcceptedAt(aPlayer, "guide", "ghost", 0);
    setStoredQuestAcceptedAt(aPlayer, "nobody", "ghost", 0);

    // Malformed in-memory timer: treated as missing and initialized at the tick.
    setStoredQuestStatus(bPlayer, "guide", "timed", "active");
    setStoredQuestAcceptedAt(bPlayer, "guide", "timed", Number.NaN);

    assert.doesNotThrow(() => runtime.tick(100));
    assert.equal(a.expiredEvents().length, 0);
    assert.equal(b.expiredEvents().length, 0);
    assert.equal(getStoredQuestStatus(aPlayer, "guide", "plain"), "active");
    const untimedRow = a.latestInterest().self.quests![0]!;
    assert.equal(untimedRow.questId, "plain");
    assert.equal("expiresAt" in untimedRow, false);
    assert.equal("remainingSeconds" in untimedRow, false);
    assert.equal(getStoredQuestAcceptedAt(bPlayer, "guide", "timed"), now0);
    const malformedRow = b.latestInterest().self.quests![0]!;
    assert.equal(malformedRow.expiresAt, now0 + 5);
    assert.equal(malformedRow.remainingSeconds, 5);

    // A late (future) timer stays active and never throws or expires early.
    setStoredQuestAcceptedAt(bPlayer, "guide", "timed", now0 + 1000);
    clock.advance(500);
    assert.doesNotThrow(() => runtime.tick(100));
    assert.equal(b.expiredEvents().length, 0);
    const lateRow = b.latestInterest().self.quests![0]!;
    assert.equal(lateRow.status, "active");
    assert.equal(lateRow.expiresAt, now0 + 1005);
    assert.equal(lateRow.remainingSeconds, 1004.5);

    // A malformed outer map is rebuilt at the tick rather than throwing.
    setStoredQuestStatus(aPlayer, "guide", "timed", "active");
    (aPlayer as unknown as { questAcceptedAt?: unknown }).questAcceptedAt = null;
    assert.doesNotThrow(() => runtime.tick(100));
    assert.equal(getStoredQuestAcceptedAt(aPlayer, "guide", "timed"), clock.seconds());
    const rebuiltRow = a.latestInterest().self.quests!.find((row) => row.questId === "timed")!;
    assert.equal(rebuiltRow.status, "active");
    assert.equal(rebuiltRow.remainingSeconds, 5);
    assert.equal(a.expiredEvents().length, 0);
    assert.equal(validateWorldSave(runtime.state), true);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});
