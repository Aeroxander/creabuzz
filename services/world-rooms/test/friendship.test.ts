import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
  MAX_FRIENDSHIP_DAY_KEY_LENGTH,
  MAX_FRIENDSHIP_GAIN,
  MAX_FRIENDSHIP_HEARTS,
  MAX_FRIENDSHIP_POINTS,
  manifestForWorld,
  resolveHostConfig,
  softStateOf,
  validateWorldSave,
  WorldRuntime,
  worldGenreFields,
  type InterestPayload,
  type NpcDefinition,
  type NpcDialogueTreeDefinition,
  type NpcQuestDefinition,
  type NpcTradeDefinition,
  type ResolvedWorldDefinition,
  type SessionTransport,
  type StoredPlayer,
  type WorldDefinition,
  type WorldFriendshipDefinition,
  type WorldHostConfig,
  type WorldSave,
} from "@creaton/game-mmorpg";

const HOST_KEYS = serverKeypairFromHex("66".repeat(32));
const PLAYER_A_KEYS = serverKeypairFromHex("11".repeat(32));
const PLAYER_A = PLAYER_A_KEYS.pubkey;
const RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  interest: { enterRadius: 100, exitRadius: 110, cellSize: 20 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};
const START_MS = 1_700_000_000_000;
const START_SECONDS = Math.floor(START_MS / 1000);
const DAY0 = Math.floor(START_SECONDS / 86400);
const POSE = { x: 0.5, z: 0.5 };
const SPAWN = { x: 1, z: 0.5 };
const FRIENDSHIP: WorldFriendshipDefinition = {
  talkGain: 2,
  tradeGain: 2,
  questGain: 10,
  max: 100,
  hearts: 5,
};
const DAY_MS = 86400 * 1000;

const ITEM_TRADE: NpcTradeDefinition = {
  id: "turnips-for-carrots",
  label: "Turnips for Carrots",
  give: { items: { turnip: 1 } },
  receive: { items: { carrot: 1 } },
};

const TURNIP_QUEST: NpcQuestDefinition = {
  id: "turnip-run",
  title: "Turnip Run",
  need: { item: "turnip", count: 2 },
  reward: { items: { carrot: 1 } },
  repeatable: true,
};

const QUEST_TREE: NpcDialogueTreeDefinition = {
  start: "greet",
  nodes: [
    {
      id: "greet",
      text: "Need a hand with the harvest?",
      choices: [
        { id: "accept", label: "I'll take the turnip errand.", next: "accepted", acceptQuest: "turnip-run" },
        { id: "turnin", label: "Here are your turnips.", next: "done", completeQuest: "turnip-run" },
        { id: "stay", label: "Just saying hello.", next: "greet" },
      ],
    },
    { id: "accepted", text: "Two turnips, please.", choices: [] },
    { id: "done", text: "Wonderful! Take this.", choices: [] },
  ],
};

function guideNpc(): NpcDefinition {
  return {
    id: "guide",
    name: "Guide",
    kind: "guide",
    route: [{ ...POSE }],
    dialogue: ["Lovely day for it."],
    trades: [ITEM_TRADE],
  };
}

function bramNpc(options: { trades?: NpcTradeDefinition[] } = {}): NpcDefinition {
  return {
    id: "bram",
    name: "Bram",
    kind: "neighbor",
    route: [{ ...POSE }],
    dialogueTree: QUEST_TREE,
    quests: [TURNIP_QUEST],
    ...(options.trades === undefined ? {} : { trades: options.trades }),
  };
}

function silentNpc(): NpcDefinition {
  return { id: "silent", name: "Quiet", kind: "neighbor", route: [{ ...POSE }] };
}

/** A plaza with a linear-talk trader (Guide), a tree NPC with a repeatable quest (Bram), and a silent NPC. */
function friendshipWorld(
  options: { friendship?: WorldFriendshipDefinition | false; npcs?: NpcDefinition[] } = {},
): WorldDefinition {
  const { friendship = FRIENDSHIP, npcs } = options;
  return {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { ...SPAWN },
    ...(friendship === false ? {} : { friendship }),
    npcs: npcs ?? [guideNpc(), bramNpc(), silentNpc()],
  };
}

/** A minimal shared-calendar Garden with a 60-second day and one linear-talk NPC. */
function calendarFriendshipWorld(friendship: WorldFriendshipDefinition = FRIENDSHIP): WorldDefinition {
  return {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    spawn: { ...SPAWN },
    garden: {
      growSeconds: 0,
      seasons: { cycle: [{ id: "spring", name: "Spring" }] },
      cropTable: {
        turnip: { name: "Turnip", seasons: ["spring"], days: [1, 1, 1], harvest: 1, sellPrice: 8 },
      },
      calendar: {
        dayLengthSeconds: 60,
        seasonDays: 10,
        start: { season: "spring", day: 1, year: 1, weekday: 0 },
      },
    },
    friendship,
    npcs: [guideNpc()],
  };
}

// ---------------------------------------------------------------------------
// Config helpers
// ---------------------------------------------------------------------------

function resolveWorlds(worlds: WorldDefinition[]): ResolvedWorldDefinition[] {
  return resolveHostConfig({
    serverId: "friendship-config-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-friendship-config-unused",
    keypair: HOST_KEYS,
    ruleset: { rules: RULES },
    worlds,
  }).worlds;
}

/** A raw world carrying whatever `friendship` value a validation test needs. */
function rawWorld(friendship?: unknown): WorldDefinition {
  return {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    ...(friendship === undefined ? {} : { friendship }),
  } as WorldDefinition;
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
}

async function openRuntime(
  dataDir: string,
  world: WorldDefinition,
  clock: Clock,
): Promise<WorldRuntime> {
  const config = resolveHostConfig({
    serverId: "friendship-host",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: generateServerKeypair(),
    ruleset: {
      gameId: "friendship-runtime-test",
      engine: "creaton-world-sdk",
      engineVersion: "0.1.0",
      rules: RULES,
    },
    worlds: [world],
  });
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld, clock.seconds());
  return WorldRuntime.create({
    world: resolvedWorld,
    config,
    manifest,
    now: () => clock.nowMs,
  });
}

async function makeRuntime(label: string, world: WorldDefinition, clock = makeClock()) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-friendship-${label}-`));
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
      nonce: `friendship-auth-${authCounter}`,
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
    commandId: `friendship-cmd-${commandCounter}`,
    playerPubkey,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type,
    payload,
    issuedAt: Math.floor(clock.nowMs / 1000),
  };
}

async function commandAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  type: string,
  payload: unknown,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  return runtime.handleCommand(
    sessionId,
    commandFor(runtime, playerPubkey, type, payload as JsonValue, clock),
  );
}

async function talkPayloadAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  payload: unknown,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  return commandAs(runtime, sessionId, playerPubkey, "talk", payload, clock);
}

async function talkAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  npcId: string,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  return talkPayloadAs(runtime, sessionId, playerPubkey, { npcId }, clock);
}

async function talkChoiceAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  npcId: string,
  choiceId: string,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  return talkPayloadAs(runtime, sessionId, playerPubkey, { npcId, choiceId }, clock);
}

async function tradeAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  npcId: string,
  tradeId: string,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  return commandAs(runtime, sessionId, playerPubkey, "trade", { npcId, tradeId }, clock);
}

function failureOf(result: CommandResult): { code?: string; error: string } {
  if (result.ok) throw new Error(`expected a failed command, got ${JSON.stringify(result)}`);
  return { code: result.code, error: result.error };
}

function pointsOf(runtime: WorldRuntime, npcId: string): number | undefined {
  return runtime.state.players[PLAYER_A]?.friendship?.[npcId];
}

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function readExampleWorlds(): Promise<WorldDefinition[]> {
  return readFile(new URL("../examples/local.json", import.meta.url), "utf8").then((raw) => {
    const parsed = JSON.parse(raw) as Partial<WorldHostConfig>;
    assert.ok(Array.isArray(parsed.worlds));
    return parsed.worlds;
  });
}

// ---------------------------------------------------------------------------
// Config: friendship
// ---------------------------------------------------------------------------

test("friendship config is opt-in, resolves safe defaults and normalized bounds, and disabled resolves absent", () => {
  assert.equal(MAX_FRIENDSHIP_GAIN, 1000);
  assert.equal(MAX_FRIENDSHIP_POINTS, 1_000_000);
  assert.equal(MAX_FRIENDSHIP_HEARTS, 100);
  assert.equal(MAX_FRIENDSHIP_DAY_KEY_LENGTH, 64);

  // Omitting the block leaves the resolved world shape untouched.
  const omitted = resolveWorlds([rawWorld()])[0]!;
  assert.equal(Object.hasOwn(omitted, "friendship"), false);
  assert.equal(omitted.friendship, undefined);

  // An empty block opts in at the documented defaults.
  const defaults = resolveWorlds([rawWorld({})])[0]!;
  assert.deepEqual(defaults.friendship, {
    talkGain: 2,
    tradeGain: 2,
    questGain: 10,
    max: 100,
    hearts: 5,
  });
  assert.deepEqual(Object.keys(defaults.friendship!).sort(), [
    "hearts",
    "max",
    "questGain",
    "talkGain",
    "tradeGain",
  ]);

  // Explicit values are kept, unknown fields are dropped, and zero gains are allowed.
  const normalized = resolveWorlds([
    rawWorld({ enabled: true, talkGain: 3, tradeGain: 4, questGain: 25, max: 50, hearts: 10, extra: "ignored" }),
  ])[0]!;
  assert.deepEqual(normalized.friendship, { talkGain: 3, tradeGain: 4, questGain: 25, max: 50, hearts: 10 });
  const zeroGains = resolveWorlds([rawWorld({ talkGain: 0, tradeGain: 0, questGain: 0 })])[0]!;
  assert.deepEqual(zeroGains.friendship, { talkGain: 0, tradeGain: 0, questGain: 0, max: 100, hearts: 5 });

  // `enabled: false` resolves to no configuration at all, exactly like an omitted block.
  const disabled = resolveWorlds([rawWorld({ enabled: false, talkGain: 9, max: 50 })])[0]!;
  assert.equal(Object.hasOwn(disabled, "friendship"), false);
  assert.equal(disabled.friendship, undefined);

  // Non-boolean and non-object values fail with world-scoped errors.
  for (const value of [null, true, "on", []]) {
    assert.throws(() => resolveWorlds([rawWorld(value)]), {
      message: 'world-host: world "plaza" friendship must be an object',
    });
  }
  assert.throws(() => resolveWorlds([rawWorld({ enabled: "yes" })]), {
    message: 'world-host: world "plaza" friendship.enabled must be a boolean',
  });

  const bad: Array<[Record<string, unknown>, string]> = [
    [{ talkGain: -1 }, 'friendship.talkGain must be an integer between 0 and 1000'],
    [{ talkGain: 1001 }, 'friendship.talkGain must be an integer between 0 and 1000'],
    [{ talkGain: 1.5 }, 'friendship.talkGain must be an integer between 0 and 1000'],
    [{ talkGain: "2" }, 'friendship.talkGain must be an integer between 0 and 1000'],
    [{ tradeGain: -1 }, 'friendship.tradeGain must be an integer between 0 and 1000'],
    [{ tradeGain: 1001 }, 'friendship.tradeGain must be an integer between 0 and 1000'],
    [{ questGain: -1 }, 'friendship.questGain must be an integer between 0 and 1000'],
    [{ questGain: 1001 }, 'friendship.questGain must be an integer between 0 and 1000'],
    [{ max: 0 }, 'friendship.max must be an integer between 1 and 1000000'],
    [{ max: 1_000_001 }, 'friendship.max must be an integer between 1 and 1000000'],
    [{ max: 2.5 }, 'friendship.max must be an integer between 1 and 1000000'],
    [{ hearts: 0 }, 'friendship.hearts must be an integer between 1 and 100'],
    [{ hearts: 101 }, 'friendship.hearts must be an integer between 1 and 100'],
    [{ hearts: 2.5 }, 'friendship.hearts must be an integer between 1 and 100'],
  ];
  for (const [overrides, expected] of bad) {
    assert.throws(() => resolveWorlds([rawWorld(overrides)]), {
      message: `world-host: world "plaza" ${expected}`,
    });
  }

  // Bounds are still checked while the block is disabled, so a later re-enable cannot reintroduce garbage.
  assert.throws(() => resolveWorlds([rawWorld({ enabled: false, talkGain: -1 })]), {
    message: 'world-host: world "plaza" friendship.talkGain must be an integer between 0 and 1000',
  });
});

test("both demo worlds and examples/local.json enable the same friendship block", async () => {
  const exampleWorlds = await readExampleWorlds();
  const expectedRaw = { enabled: true, talkGain: 2, tradeGain: 2, questGain: 10, max: 100, hearts: 5 };
  const expectedResolved = { talkGain: 2, tradeGain: 2, questGain: 10, max: 100, hearts: 5 };
  const sources: Array<[string, WorldDefinition[]]> = [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", exampleWorlds],
  ];
  for (const [label, worlds] of sources) {
    assert.deepEqual(
      worlds.map((world) => world.worldId).sort(),
      ["garden", "plaza"],
      `${label}: demo worlds`,
    );
    for (const world of worlds) {
      assert.deepEqual(world.friendship, expectedRaw, `${label}/${world.worldId}: raw friendship`);
      const resolved = resolveWorlds([world])[0]!;
      assert.deepEqual(resolved.friendship, expectedResolved, `${label}/${world.worldId}: resolved friendship`);
      // Host-local: the feature is never advertised through `/worlds`.
      assert.equal(
        JSON.stringify(worldGenreFields(resolved)).includes("friendship"),
        false,
        `${label}/${world.worldId}: /worlds fields stay free of friendship`,
      );
    }
  }
  for (const worldId of ["plaza", "garden"]) {
    const demo = DEFAULT_WORLDS.find((world) => world.worldId === worldId)!;
    const example = exampleWorlds.find((world) => world.worldId === worldId)!;
    assert.deepEqual(
      demo.friendship,
      example.friendship,
      `${worldId}: demo.ts and examples/local.json friendship blocks are value-identical`,
    );
  }
});

// ---------------------------------------------------------------------------
// Runtime: disabled worlds
// ---------------------------------------------------------------------------

test("worlds without friendship keep the exact self shape and create no friendship state", async () => {
  const variants: Array<[string, WorldFriendshipDefinition | false]> = [
    ["omitted block", false],
    ["enabled:false block", { enabled: false, talkGain: 9, max: 50 }],
  ];
  for (const [label, friendship] of variants) {
    const { runtime, dataDir, clock } = await makeRuntime(`disabled-${label.replace(/\W+/g, "-")}`, friendshipWorld({ friendship }));
    try {
      assert.equal(Object.hasOwn(runtime.world, "friendship"), false, `${label}: resolved world stays absent`);
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.state.players[PLAYER_A]!.inventory = { turnip: 4 };

      // Real talk, trade and quest completion on a feature-off world.
      assert.equal((await talkAs(runtime, "sA", PLAYER_A, "guide", clock)).ok, true, label);
      clock.advance(300);
      assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "guide", ITEM_TRADE.id, clock)).ok, true, label);
      clock.advance(300);
      assert.equal((await talkAs(runtime, "sA", PLAYER_A, "bram", clock)).ok, true, label);
      clock.advance(300);
      assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "accept", clock)).ok, true, label);
      runtime.state.players[PLAYER_A]!.inventory.turnip = 2;
      clock.advance(300);
      assert.equal((await talkAs(runtime, "sA", PLAYER_A, "bram", clock)).ok, true, label);
      clock.advance(300);
      assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "turnin", clock)).ok, true, label);
      assert.equal(runtime.state.players[PLAYER_A]!.quests!.bram!["turnip-run"], "done", label);

      runtime.tick(100);
      const self = a.latestInterest().self;
      assert.equal(Object.hasOwn(self, "friendship"), false, `${label}: self has no friendship key`);
      assert.equal("friendship" in self, false, `${label}: self shape unchanged`);

      const player = runtime.state.players[PLAYER_A]!;
      assert.equal(Object.hasOwn(player, "friendship"), false, `${label}: no points stored`);
      assert.equal(Object.hasOwn(player, "friendshipTalkDays"), false, `${label}: no talk day stored`);
      assert.equal(
        JSON.stringify(softStateOf(player)).includes("friendship"),
        false,
        `${label}: friendship never leaks into portable soft state`,
      );
      assert.equal(
        JSON.stringify(runtime.manifest).includes('"friendship"'),
        false,
        `${label}: manifest stays free of friendship`,
      );
      await runtime.flush();
      const raw = await readFile(runtime.storePath, "utf8");
      assert.equal(raw.includes('"friendship"'), false, `${label}: save has no friendship state`);
      assert.equal(raw.includes('"friendshipTalkDays"'), false, `${label}: save has no talk-day state`);
    } finally {
      await runtime.dispose();
      await rm(dataDir, { recursive: true, force: true });
    }
  }
});

// ---------------------------------------------------------------------------
// Runtime: talk gains
// ---------------------------------------------------------------------------

test("talk earns once per UTC day in a non-calendar world, rate limiting still applies, and the next day earns again", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("utc-day", friendshipWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;

    // First accepted talk earns talkGain and records the UTC day key.
    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "guide", clock)).ok, true);
    assert.equal(pointsOf(runtime, "guide"), 2);
    assert.equal(player.friendshipTalkDays!.guide, `utc:${DAY0}`);

    // The talk cooldown still refuses an immediate repeat and awards nothing.
    assert.deepEqual(failureOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), {
      code: "talk_rate_limited",
      error: "Slow down a little before talking again.",
    });
    assert.equal(pointsOf(runtime, "guide"), 2);
    assert.equal(a.events("npc:talk").length, 1);

    // A later accepted talk on the same UTC day succeeds but does not farm points.
    clock.advance(300);
    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "guide", clock)).ok, true);
    assert.equal(pointsOf(runtime, "guide"), 2);

    // A failed talk (out of range) awards nothing.
    player.x = 12;
    player.z = 12;
    clock.advance(300);
    assert.deepEqual(failureOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), {
      code: "too_far",
      error: "Guide is too far away to talk to.",
    });
    assert.equal(pointsOf(runtime, "guide"), 2);
    player.x = SPAWN.x;
    player.z = SPAWN.z;

    // Client-supplied point fields are ignored: only the host's config can change points.
    clock.advance(300);
    const forged = await talkPayloadAs(
      runtime,
      "sA",
      PLAYER_A,
      { npcId: "guide", points: 999, friendship: { guide: 999 }, hearts: 5 },
      clock,
    );
    assert.equal(forged.ok, true);
    assert.equal(pointsOf(runtime, "guide"), 2);

    // Daily talk grants are per NPC: Bram's own first talk still earns.
    clock.advance(300);
    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "bram", clock)).ok, true);
    assert.equal(pointsOf(runtime, "bram"), 2);

    // The next UTC day earns once more for the same NPC.
    clock.nowMs = ((DAY0 + 1) * 86400 + 3600) * 1000;
    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "guide", clock)).ok, true);
    assert.equal(pointsOf(runtime, "guide"), 4);
    assert.equal(player.friendshipTalkDays!.guide, `utc:${DAY0 + 1}`);

    runtime.tick(100);
    assert.deepEqual(a.latestInterest().self.friendship, [
      { npcId: "guide", name: "Guide", points: 4, max: 100, hearts: 0, maxHearts: 5 },
      { npcId: "bram", name: "Bram", points: 2, max: 100, hearts: 0, maxHearts: 5 },
      { npcId: "silent", name: "Quiet", points: 0, max: 100, hearts: 0, maxHearts: 5 },
    ]);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("dialogue-tree talk, continuations and choices share one once-per-day gain; only real quest completions add questGain", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("tree-quest", friendshipWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;

    // A choice with no talk to continue is invalid and awards nothing.
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "accept", clock)), {
      code: "unknown_dialogue_choice",
      error: "That reply is not available.",
    });
    assert.equal(pointsOf(runtime, "bram"), undefined);
    assert.equal(Object.hasOwn(player, "friendship"), false);

    // Bare tree talk earns talkGain once; the continuation and later choices do not earn talk again today.
    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "bram", clock)).ok, true);
    assert.equal(pointsOf(runtime, "bram"), 2);
    clock.advance(300);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "accept", clock)).ok, true);
    assert.equal(player.quests!.bram!["turnip-run"], "active");
    assert.equal(pointsOf(runtime, "bram"), 2, "accepting a quest adds no friendship");

    // Another bare talk and a failed hand-in add nothing either.
    clock.advance(300);
    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "bram", clock)).ok, true);
    clock.advance(300);
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "turnin", clock)), {
      code: "quest_not_ready",
      error: "You don't have everything for that errand yet.",
    });
    assert.equal(pointsOf(runtime, "bram"), 2);

    // A real completion adds questGain once; the talk that carried it still does not add a second talk gain.
    player.inventory.turnip = 2;
    clock.advance(300);
    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "bram", clock)).ok, true);
    clock.advance(300);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "turnin", clock)).ok, true);
    assert.equal(player.quests!.bram!["turnip-run"], "done");
    assert.equal(pointsOf(runtime, "bram"), 12);

    // The repeatable quest pays again on its next real completion.
    clock.advance(300);
    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "bram", clock)).ok, true);
    clock.advance(300);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "accept", clock)).ok, true);
    assert.equal(player.quests!.bram!["turnip-run"], "active");
    player.inventory.turnip = 2;
    clock.advance(300);
    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "bram", clock)).ok, true);
    clock.advance(300);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "turnin", clock)).ok, true);
    assert.equal(player.quests!.bram!["turnip-run"], "done");
    assert.equal(pointsOf(runtime, "bram"), 22);
    assert.equal(player.friendshipTalkDays!.bram, `utc:${DAY0}`, "all tree replies stayed on the same talk-day grant");

    runtime.tick(100);
    assert.equal(a.latestInterest().self.friendship![1]!.points, 22);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Runtime: trade gains, cap and heart math
// ---------------------------------------------------------------------------

test("accepted trades each earn tradeGain, points clamp at max with floor heart math, and a full row never blocks an action", async () => {
  const friendship: WorldFriendshipDefinition = {
    talkGain: 19,
    tradeGain: 1,
    questGain: 1000,
    max: 100,
    hearts: 5,
  };
  const world = friendshipWorld({
    friendship,
    npcs: [guideNpc(), bramNpc({ trades: [ITEM_TRADE] })],
  });
  const { runtime, dataDir, clock } = await makeRuntime("trade-cap", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory = { turnip: 5 };

    // 19 points is 0 whole hearts; 20 points is exactly 1 heart; 21 points is still 1 heart.
    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "guide", clock)).ok, true);
    assert.equal(pointsOf(runtime, "guide"), 19);
    clock.advance(300);
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "guide", ITEM_TRADE.id, clock)).ok, true);
    assert.equal(pointsOf(runtime, "guide"), 20);
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "guide", ITEM_TRADE.id, clock)).ok, true);
    assert.equal(pointsOf(runtime, "guide"), 21, "trades are not capped per day");
    runtime.tick(100);
    assert.deepEqual(
      a.latestInterest().self.friendship!.map((row) => [row.npcId, row.points, row.hearts]),
      [
        ["guide", 21, 1],
        ["bram", 0, 0],
      ],
    );

    // A failed trade awards nothing.
    player.inventory.turnip = 0;
    assert.deepEqual(failureOf(await tradeAs(runtime, "sA", PLAYER_A, "guide", ITEM_TRADE.id, clock)), {
      code: "trade_cannot_afford",
      error: "You don't have what that trade needs.",
    });
    assert.equal(pointsOf(runtime, "guide"), 21);

    // Quest completion adds questGain but clamps at max (100, not 1000 more).
    clock.advance(300);
    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "bram", clock)).ok, true);
    assert.equal(pointsOf(runtime, "bram"), 19);
    clock.advance(300);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "accept", clock)).ok, true);
    player.inventory.turnip = 2;
    clock.advance(300);
    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "bram", clock)).ok, true);
    clock.advance(300);
    assert.equal((await talkChoiceAs(runtime, "sA", PLAYER_A, "bram", "turnin", clock)).ok, true);
    assert.equal(pointsOf(runtime, "bram"), 100);

    // A full row does not block trading: the trade still applies and the row stays at max.
    player.inventory.turnip = 1;
    assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "bram", ITEM_TRADE.id, clock)).ok, true);
    assert.equal(pointsOf(runtime, "bram"), 100);
    assert.equal(player.inventory.carrot, 4, "trades still run at the friendship cap");
    assert.equal(Object.hasOwn(player.inventory, "turnip"), false);

    runtime.tick(100);
    assert.deepEqual(
      a.latestInterest().self.friendship!.map((row) => [row.npcId, row.points, row.hearts, row.maxHearts]),
      [
        ["guide", 21, 1, 5],
        ["bram", 100, 5, 5],
      ],
    );

    // A full row does not block talking either: the next day's talk succeeds and stays capped.
    clock.nowMs = ((Math.floor(clock.seconds() / 86400) + 1) * 86400 + 3600) * 1000;
    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "bram", clock)).ok, true);
    assert.equal(pointsOf(runtime, "bram"), 100);
    runtime.tick(100);
    assert.equal(a.latestInterest().self.friendship![1]!.points, 100);
    assert.equal(a.latestInterest().self.friendship![1]!.hearts, 5);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Runtime: calendar day key
// ---------------------------------------------------------------------------

test("calendar Gardens key the talk limit to the shared garden day, not the UTC date", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("garden-day", calendarFriendshipWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;

    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "guide", clock)).ok, true);
    assert.equal(pointsOf(runtime, "guide"), 2);
    assert.equal(player.friendshipTalkDays!.guide, "garden:0");

    // Same 60-second garden day: another accepted talk earns nothing.
    clock.advance(300);
    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "guide", clock)).ok, true);
    assert.equal(pointsOf(runtime, "guide"), 2);

    // Crossing into the next garden day earns again, even though it is still the same UTC day.
    clock.advance(60_000);
    assert.equal((await talkAs(runtime, "sA", PLAYER_A, "guide", clock)).ok, true);
    assert.equal(pointsOf(runtime, "guide"), 4);
    assert.equal(player.friendshipTalkDays!.guide, "garden:1");

    runtime.tick(100);
    const row = a.latestInterest().self.friendship![0]!;
    assert.deepEqual(row, {
      npcId: "guide",
      name: "Guide",
      points: 4,
      max: 100,
      hearts: 0,
      maxHearts: 5,
    });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Runtime: persistence, pruning and old saves
// ---------------------------------------------------------------------------

test("friendship persists across restart, prunes removed NPCs, clamps saved over-max points, and old saves open at zero", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-friendship-persist-"));
  const clock = makeClock();
  const world = friendshipWorld();
  try {
    let runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.state.players[PLAYER_A]!.inventory = { turnip: 2 };
      assert.equal((await talkAs(runtime, "sA", PLAYER_A, "guide", clock)).ok, true);
      clock.advance(300);
      assert.equal((await tradeAs(runtime, "sA", PLAYER_A, "guide", ITEM_TRADE.id, clock)).ok, true);
      clock.advance(300);
      assert.equal((await talkAs(runtime, "sA", PLAYER_A, "bram", clock)).ok, true);

      const player = runtime.state.players[PLAYER_A]!;
      assert.deepEqual(plain(player.friendship), { guide: 4, bram: 2 });
      assert.deepEqual(plain(player.friendshipTalkDays), {
        guide: `utc:${DAY0}`,
        bram: `utc:${DAY0}`,
      });

      await runtime.flush();
      const saved = JSON.parse(await readFile(runtime.storePath, "utf8")) as WorldSave;
      assert.equal(validateWorldSave(saved), true);
      assert.deepEqual(plain(saved.players[PLAYER_A]!.friendship), { guide: 4, bram: 2 });
      assert.deepEqual(plain(saved.players[PLAYER_A]!.friendshipTalkDays), {
        guide: `utc:${DAY0}`,
        bram: `utc:${DAY0}`,
      });
      assert.equal(Object.hasOwn(saved, "friendship"), false, "friendship never becomes world-save top-level state");
      assert.equal(Object.hasOwn(saved, "friendshipTalkDays"), false);

      // Malformed friendship state is rejected on load (validateWorldSave is the load gate).
      const malformed: Array<[string, (target: StoredPlayer) => void]> = [
        ["friendship is not a map", (target) => { (target as any).friendship = []; }],
        ["negative points", (target) => { target.friendship = { guide: -1 }; }],
        ["fractional points", (target) => { target.friendship = { guide: 1.5 }; }],
        ["points above bound", (target) => { target.friendship = { guide: MAX_FRIENDSHIP_POINTS + 1 }; }],
        ["points as a string", (target) => { (target as any).friendship = { guide: "2" }; }],
        ["talk days not a map", (target) => { (target as any).friendshipTalkDays = "utc:1"; }],
        ["empty talk day", (target) => { target.friendshipTalkDays = { guide: "" }; }],
        ["talk day too long", (target) => { target.friendshipTalkDays = { guide: "x".repeat(MAX_FRIENDSHIP_DAY_KEY_LENGTH + 1) }; }],
        ["untrimmed talk day", (target) => { target.friendshipTalkDays = { guide: " utc:1 " }; }],
        ["talk day as a number", (target) => { (target as any).friendshipTalkDays = { guide: 5 }; }],
      ];
      for (const [label, mutate] of malformed) {
        const bad = structuredClone(saved);
        mutate(bad.players[PLAYER_A]!);
        assert.equal(validateWorldSave(bad), false, `${label} must be rejected`);
      }
    } finally {
      await runtime.dispose();
    }

    // Restart on the same day: rows persist and the talk limit survives.
    runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA-restart", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.deepEqual(a.latestInterest().self.friendship, [
        { npcId: "guide", name: "Guide", points: 4, max: 100, hearts: 0, maxHearts: 5 },
        { npcId: "bram", name: "Bram", points: 2, max: 100, hearts: 0, maxHearts: 5 },
        { npcId: "silent", name: "Quiet", points: 0, max: 100, hearts: 0, maxHearts: 5 },
      ]);
      clock.advance(300);
      assert.equal((await talkAs(runtime, "sA-restart", PLAYER_A, "guide", clock)).ok, true);
      assert.equal(pointsOf(runtime, "guide"), 4, "same-day talk after restart adds nothing");
      clock.advance(300);
      assert.equal((await talkAs(runtime, "sA-restart", PLAYER_A, "bram", clock)).ok, true);
      assert.equal(pointsOf(runtime, "bram"), 2, "persisted talk day applies per NPC");
    } finally {
      await runtime.dispose();
    }

    // Simulate a save with a removed NPC, a ghost row and an over-max value.
    const savedPath = path.join(dataDir, "worlds", "plaza.json");
    let saved = JSON.parse(await readFile(savedPath, "utf8")) as WorldSave;
    saved.players[PLAYER_A]!.friendship = { guide: 250, bram: 2, ghost: 77 };
    saved.players[PLAYER_A]!.friendshipTalkDays = {
      guide: `utc:${DAY0}`,
      bram: `utc:${DAY0}`,
      ghost: "utc:1",
    };
    assert.equal(validateWorldSave(saved), true, "an old save naming removed NPCs still validates");
    await writeFile(savedPath, JSON.stringify(saved));
    const prunedWorld = friendshipWorld({ npcs: [guideNpc(), silentNpc()] });
    runtime = await openRuntime(dataDir, prunedWorld, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA-prune", a, PLAYER_A_KEYS, clock, "Ada");
      const player = runtime.state.players[PLAYER_A]!;
      assert.deepEqual(plain(player.friendship), { guide: 100 }, "removed and ghost NPC rows are dropped; points clamp");
      assert.deepEqual(plain(player.friendshipTalkDays), { guide: `utc:${DAY0}` }, "talk days for removed NPCs are dropped");
      runtime.tick(100);
      assert.deepEqual(a.latestInterest().self.friendship, [
        { npcId: "guide", name: "Guide", points: 100, max: 100, hearts: 5, maxHearts: 5 },
        { npcId: "silent", name: "Quiet", points: 0, max: 100, hearts: 0, maxHearts: 5 },
      ]);
      await runtime.flush();
      const raw = await readFile(runtime.storePath, "utf8");
      assert.equal(raw.includes("ghost"), false);
      assert.equal(raw.includes('"bram"'), false);
    } finally {
      await runtime.dispose();
    }

    // Old save written before friendship existed: both fields are absent and reopen at zero.
    saved = JSON.parse(await readFile(savedPath, "utf8")) as WorldSave;
    delete saved.players[PLAYER_A]!.friendship;
    delete saved.players[PLAYER_A]!.friendshipTalkDays;
    assert.equal(validateWorldSave(saved), true, "a save without friendship still validates");
    await writeFile(savedPath, JSON.stringify(saved));
    runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA-old", a, PLAYER_A_KEYS, clock, "Ada");
      const player = runtime.state.players[PLAYER_A]!;
      assert.equal(Object.hasOwn(player, "friendship"), false);
      assert.equal(Object.hasOwn(player, "friendshipTalkDays"), false);
      runtime.tick(100);
      for (const row of a.latestInterest().self.friendship!) {
        assert.equal(row.points, 0);
        assert.equal(row.hearts, 0);
      }
      clock.advance(300);
      assert.equal((await talkAs(runtime, "sA-old", PLAYER_A, "guide", clock)).ok, true);
      assert.equal(pointsOf(runtime, "guide"), 2, "an old save earns from the first accepted talk");
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Runtime: row shape edge cases
// ---------------------------------------------------------------------------

test("self.friendship lists every configured NPC in config order with zero rows, and is [] when no NPC is configured", async () => {
  {
    const { runtime, dataDir, clock } = await makeRuntime(
      "zero-rows",
      friendshipWorld({ npcs: [silentNpc(), guideNpc()] }),
    );
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      assert.deepEqual(a.latestInterest().self.friendship, [
        { npcId: "silent", name: "Quiet", points: 0, max: 100, hearts: 0, maxHearts: 5 },
        { npcId: "guide", name: "Guide", points: 0, max: 100, hearts: 0, maxHearts: 5 },
      ]);
      // A silent NPC is listed with zero points but cannot be talked to, so nothing is stored.
      assert.deepEqual(failureOf(await talkAs(runtime, "sA", PLAYER_A, "silent", clock)), {
        code: "npc_no_dialogue",
        error: "Quiet has nothing to say right now.",
      });
      runtime.tick(100);
      assert.equal(a.latestInterest().self.friendship![0]!.points, 0);
      assert.equal(Object.hasOwn(runtime.state.players[PLAYER_A]!, "friendship"), false);
    } finally {
      await runtime.dispose();
      await rm(dataDir, { recursive: true, force: true });
    }
  }
  {
    const { runtime, dataDir, clock } = await makeRuntime(
      "no-npcs",
      friendshipWorld({ npcs: [] }),
    );
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(100);
      const self = a.latestInterest().self;
      assert.equal(Object.hasOwn(self, "friendship"), true, "enabled worlds always expose the field");
      assert.deepEqual(self.friendship, []);
    } finally {
      await runtime.dispose();
      await rm(dataDir, { recursive: true, force: true });
    }
  }
});
