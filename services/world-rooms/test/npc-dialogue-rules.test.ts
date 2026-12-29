import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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
  MAX_NPC_ACTIVITY_LENGTH,
  MAX_NPC_DIALOGUE_ENERGY,
  MAX_NPC_DIALOGUE_LINES,
  MAX_NPC_DIALOGUE_LINE_LENGTH,
  MAX_NPC_DIALOGUE_MIN_COUNT,
  MAX_NPC_DIALOGUE_RULES,
  MIN_NPC_DIALOGUE_ENERGY,
  resolveHostConfig,
  type NpcDefinition,
  type NpcDialogueRule,
  type ResolvedNpcDialogueRule,
  type ResolvedNpcDefinition,
  type WorldDefinition,
  type WorldHostConfig,
} from "@creaton/game-mmorpg";
import {
  manifestForWorld,
  WorldRuntime,
  type InterestPayload,
  type NpcView,
  type RuntimeModeration,
  type SessionTransport,
} from "@creaton/game-mmorpg";

const HOST_KEYS = serverKeypairFromHex("55".repeat(32));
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
const BASE_LINES = ["base-0", "base-1"];
const TURNIP_LINES = ["turnip-0", "turnip-1"];
const PATROL_LINES = ["patrol-0", "patrol-1"];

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
  /** All world:event payloads, optionally filtered by event type. */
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

function resolveConfig(dataDir: string, worlds: WorldDefinition[]) {
  return resolveHostConfig({
    serverId: "npc-dialogue-rules-runtime",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-dialogue-rules-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds,
  });
}

function worldWithNpcs(npcs: unknown): WorldDefinition {
  return { worldId: "plaza", name: "Plaza", kind: "plaza", npcs: npcs as NpcDefinition[] };
}

function guideNpc(overrides: Partial<NpcDefinition> = {}): NpcDefinition {
  return {
    id: "guide",
    name: "Guide",
    kind: "guide",
    route: [{ ...GUIDE_POSE }],
    speed: 1.5,
    loop: true,
    ...overrides,
  };
}

/** A plaza with one stationary Guide at a walkable cell centre and a player spawn 0.5m away. */
function guideWorld(npcs: NpcDefinition[], overrides: Partial<WorldDefinition> = {}): WorldDefinition {
  return {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { x: 1, z: 0.5 },
    npcs,
    ...overrides,
  };
}

function gardenWorld(npcs: NpcDefinition[], energy: { starting?: number; max?: number } = {}) {
  return guideWorld(npcs, {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    spawn: { x: 1, z: 0.5 },
    garden: {
      growSeconds: 0,
      energy: {
        max: energy.max ?? 100,
        starting: energy.starting ?? 10,
        plantCost: 5,
        waterCost: 2,
        harvestCost: 3,
        regenPerSecond: 0,
      },
    },
  });
}

async function openRuntime(dataDir: string, world: WorldDefinition, clock: Clock, moderation?: RuntimeModeration) {
  const config = resolveConfig(dataDir, [world]);
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld);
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
  options: { clock?: Clock; moderation?: RuntimeModeration } = {},
) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-dialogue-rules-${label}-`));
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
      nonce: `npc-dialogue-rules-auth-${authCounter}`,
      issuedAt: now,
      expiresAt: now + 120,
    },
    keys.secretKey,
    { now },
  );
  const joined = await runtime.joinSession(sessionId, transport, { pubkey: keys.pubkey, name, auth });
  assert.equal(joined.ok, true, `join failed: ${JSON.stringify(joined)}`);
}

async function joinBoth(runtime: WorldRuntime, clock: Clock): Promise<{ a: MockTransport; b: MockTransport }> {
  const a = new MockTransport();
  const b = new MockTransport();
  await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
  await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
  return { a, b };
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
    commandId: `npc-dialogue-rules-cmd-${commandCounter}`,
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

function failureOf(result: CommandResult): { code?: string; error: string } {
  if (result.ok) throw new Error(`expected a failed command, got ${JSON.stringify(result)}`);
  return { code: result.code, error: result.error };
}

function successResultOf(result: CommandResult): JsonValue {
  if (!result.ok) throw new Error(`expected a successful command, got ${JSON.stringify(result)}`);
  return result.result;
}

/** Advance both the host clock (NPC schedule) and the injectable test clock by whole seconds. */
function advanceWorld(runtime: WorldRuntime, clock: Clock, seconds: number): void {
  for (let step = 0; step < seconds; step += 1) {
    runtime.tick(1000);
    clock.advance(1000);
  }
}

async function readExampleWorlds(): Promise<WorldDefinition[]> {
  const raw = JSON.parse(await readFile(new URL("../examples/local.json", import.meta.url), "utf8")) as Partial<WorldHostConfig>;
  assert.ok(Array.isArray(raw.worlds), "examples/local.json must declare worlds");
  return raw.worlds;
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

test("dialogueRules config defaults to [], resolves in order, and keeps only documented fields", () => {
  assert.equal(MAX_NPC_DIALOGUE_RULES, 8);
  assert.equal(MAX_NPC_DIALOGUE_MIN_COUNT, 1_000_000);
  assert.equal(MIN_NPC_DIALOGUE_ENERGY, 0);
  assert.equal(MAX_NPC_DIALOGUE_ENERGY, 10000);

  const resolved = resolveConfig("/tmp/creaton-npc-dialogue-rules-config-unused", [
    worldWithNpcs([
      { id: "plain", name: "Plain", route: [{ x: 0, z: 0 }] },
      {
        id: "guide",
        name: "Guide",
        route: [{ x: 0, z: 0 }],
        dialogue: ["Base."],
        dialogueRules: [
          { maxEnergy: 10, lines: ["  Rest.  "], color: "red" },
          {
            activity: "  patrolling ",
            hasItem: "  turnip  ",
            minCount: 3,
            minEnergy: 0,
            maxEnergy: 10000,
            lines: ["  One ", "Two"],
            extra: true,
          },
          { hasItem: "carrot", lines: ["Carrot"] },
          { activity: "greeting", lines: ["Greeting"] },
          { minEnergy: 5, lines: ["Low."], extra: "dropped" },
        ],
        unknownNpcField: true,
      },
    ]),
  ]);
  const [plain, guide] = resolved.worlds[0]!.npcs as [ResolvedNpcDefinition, ResolvedNpcDefinition];
  assert.deepEqual(plain.dialogue, [], "an omitted base dialogue stays []");
  assert.deepEqual(plain.dialogueRules, [], "an omitted dialogueRules resolves to []");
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
  assert.deepEqual(guide.dialogue, ["Base."], "base dialogue is unchanged by rules");
  assert.deepEqual(guide.dialogueRules, [
    { maxEnergy: 10, lines: ["Rest."] },
    {
      activity: "patrolling",
      hasItem: "turnip",
      minCount: 3,
      minEnergy: 0,
      maxEnergy: 10000,
      lines: ["One", "Two"],
    },
    { hasItem: "carrot", minCount: 1, lines: ["Carrot"] },
    { activity: "greeting", lines: ["Greeting"] },
    { minEnergy: 5, lines: ["Low."] },
  ] satisfies ResolvedNpcDialogueRule[]);
  assert.deepEqual(Object.keys(guide.dialogueRules[0]!), ["maxEnergy", "lines"]);
  assert.deepEqual(Object.keys(guide.dialogueRules[1]!), [
    "activity",
    "hasItem",
    "minCount",
    "minEnergy",
    "maxEnergy",
    "lines",
  ]);
  assert.deepEqual(Object.keys(guide.dialogueRules[2]!), ["hasItem", "minCount", "lines"]);
  assert.deepEqual(Object.keys(guide.dialogueRules[3]!), ["activity", "lines"]);
  assert.deepEqual(Object.keys(guide.dialogueRules[4]!), ["minEnergy", "lines"]);
  assert.equal("color" in guide.dialogueRules[0]!, false);
  assert.equal("extra" in guide.dialogueRules[1]!, false);
  assert.equal("extra" in guide.dialogueRules[4]!, false);
  assert.equal("unknownNpcField" in guide, false);
  assert.equal("minCount" in guide.dialogueRules[4]!, false);
});

test("dialogueRules config accepts the upper bounds for rules, conditions, and lines", () => {
  const longActivity = "a".repeat(MAX_NPC_ACTIVITY_LENGTH);
  const longItem = "i".repeat(MAX_NPC_ACTIVITY_LENGTH);
  const maxLines = Array.from(
    { length: MAX_NPC_DIALOGUE_LINES },
    (_, index) => ` ${"x".repeat(MAX_NPC_DIALOGUE_LINE_LENGTH - 1)}${index % 10} `,
  );
  const rules = Array.from({ length: MAX_NPC_DIALOGUE_RULES }, (_, index) => ({
    activity: longActivity,
    hasItem: longItem,
    minCount: index === 0 ? MAX_NPC_DIALOGUE_MIN_COUNT : 1,
    minEnergy: MIN_NPC_DIALOGUE_ENERGY,
    maxEnergy: MAX_NPC_DIALOGUE_ENERGY,
    lines: maxLines,
    ignored: index,
  }));
  const resolved = resolveConfig("/tmp/creaton-npc-dialogue-rules-config-unused", [
    worldWithNpcs([{ id: "guide", name: "Guide", route: [{ x: 0, z: 0 }], dialogueRules: rules }]),
  ]);
  const dialogueRules = resolved.worlds[0]!.npcs[0]!.dialogueRules;
  assert.equal(dialogueRules.length, MAX_NPC_DIALOGUE_RULES);
  assert.equal(dialogueRules[0]!.minCount, MAX_NPC_DIALOGUE_MIN_COUNT);
  assert.equal(dialogueRules[1]!.minCount, 1);
  for (const rule of dialogueRules) {
    assert.equal(rule.activity, longActivity);
    assert.equal(rule.hasItem, longItem);
    assert.equal(rule.minEnergy, MIN_NPC_DIALOGUE_ENERGY);
    assert.equal(rule.maxEnergy, MAX_NPC_DIALOGUE_ENERGY);
    assert.equal(rule.lines.length, MAX_NPC_DIALOGUE_LINES);
    assert.ok(rule.lines.every((line) => line.length === MAX_NPC_DIALOGUE_LINE_LENGTH));
    assert.equal("ignored" in rule, false);
  }
});

test("dialogueRules config rejects malformed rules with world-host: npc dialogueRules errors", () => {
  const npcWithRules = (dialogueRules: unknown) => ({
    id: "guide",
    name: "Guide",
    route: [{ x: 0, z: 0 }],
    dialogueRules,
  });
  const okLine = ["ok"];
  const tooManyRules = Array.from({ length: MAX_NPC_DIALOGUE_RULES + 1 }, (_, index) => ({
    activity: `activity-${index}`,
    lines: [`line-${index}`],
  }));
  const tooManyLines = Array.from({ length: MAX_NPC_DIALOGUE_LINES + 1 }, (_, index) => `line-${index}`);
  const cases: Array<{ name: string; dialogueRules: unknown; pattern: RegExp }> = [
    {
      name: "non-array object",
      dialogueRules: {},
      pattern: /world-host: npc "guide" dialogueRules must be an array when present$/,
    },
    {
      name: "non-array string",
      dialogueRules: "rules",
      pattern: /world-host: npc "guide" dialogueRules must be an array when present$/,
    },
    {
      name: "non-array null",
      dialogueRules: null,
      pattern: /world-host: npc "guide" dialogueRules must be an array when present$/,
    },
    {
      name: "empty array",
      dialogueRules: [],
      pattern: /world-host: npc "guide" dialogueRules must contain between 1 and 8 rules$/,
    },
    {
      name: "too many rules",
      dialogueRules: tooManyRules,
      pattern: /world-host: npc "guide" dialogueRules must contain between 1 and 8 rules$/,
    },
    {
      name: "null rule",
      dialogueRules: [null],
      pattern: /world-host: npc "guide" dialogueRules\[0\] must be an object$/,
    },
    {
      name: "string rule",
      dialogueRules: ["activity"],
      pattern: /world-host: npc "guide" dialogueRules\[0\] must be an object$/,
    },
    {
      name: "missing conditions with lines",
      dialogueRules: [{ lines: okLine }],
      pattern:
        /world-host: npc "guide" dialogueRules\[0\] must supply at least one of activity, hasItem, minEnergy or maxEnergy$/,
    },
    {
      name: "only unknown fields and lines",
      dialogueRules: [{ foo: "bar", lines: okLine }],
      pattern:
        /world-host: npc "guide" dialogueRules\[0\] must supply at least one of activity, hasItem, minEnergy or maxEnergy$/,
    },
    {
      name: "minCount without hasItem",
      dialogueRules: [{ minCount: 1, lines: okLine }],
      pattern: /world-host: npc "guide" dialogueRules\[0\]\.minCount is only allowed with hasItem$/,
    },
    {
      name: "minCount without hasItem and invalid value",
      dialogueRules: [{ minCount: 0, lines: okLine }],
      pattern: /world-host: npc "guide" dialogueRules\[0\]\.minCount is only allowed with hasItem$/,
    },
    {
      name: "non-string activity",
      dialogueRules: [{ activity: 7, lines: okLine }],
      pattern: /world-host: npc "guide" dialogueRules\[0\]\.activity must be a non-empty string$/,
    },
    {
      name: "blank activity",
      dialogueRules: [{ activity: "   ", lines: okLine }],
      pattern: /world-host: npc "guide" dialogueRules\[0\]\.activity must be a non-empty string$/,
    },
    {
      name: "activity over the cap",
      dialogueRules: [{ activity: "x".repeat(MAX_NPC_ACTIVITY_LENGTH + 1), lines: okLine }],
      pattern: /world-host: npc "guide" dialogueRules\[0\]\.activity must be at most 64 characters$/,
    },
    {
      name: "non-string hasItem",
      dialogueRules: [{ hasItem: 7, lines: okLine }],
      pattern: /world-host: npc "guide" dialogueRules\[0\]\.hasItem must be a non-empty string$/,
    },
    {
      name: "blank hasItem",
      dialogueRules: [{ hasItem: "  ", lines: okLine }],
      pattern: /world-host: npc "guide" dialogueRules\[0\]\.hasItem must be a non-empty string$/,
    },
    {
      name: "hasItem over the cap",
      dialogueRules: [{ hasItem: "x".repeat(MAX_NPC_ACTIVITY_LENGTH + 1), lines: okLine }],
      pattern: /world-host: npc "guide" dialogueRules\[0\]\.hasItem must be at most 64 characters$/,
    },
    ...[
      ["minCount zero", 0],
      ["minCount negative", -1],
      ["minCount fractional", 1.5],
      ["minCount over the cap", MAX_NPC_DIALOGUE_MIN_COUNT + 1],
      ["minCount string", "1"],
      ["minCount NaN", Number.NaN],
      ["minCount infinite", Number.POSITIVE_INFINITY],
    ].map(([name, minCount]) => ({
      name: String(name),
      dialogueRules: [{ hasItem: "turnip", minCount, lines: okLine }],
      pattern: /world-host: npc "guide" dialogueRules\[0\]\.minCount must be an integer between 1 and 1000000$/,
    })),
    ...[
      ["minEnergy negative", "minEnergy", -1],
      ["minEnergy over the cap", "minEnergy", MAX_NPC_DIALOGUE_ENERGY + 1],
      ["minEnergy string", "minEnergy", "1"],
      ["minEnergy NaN", "minEnergy", Number.NaN],
      ["minEnergy infinite", "minEnergy", Number.POSITIVE_INFINITY],
      ["maxEnergy negative", "maxEnergy", -1],
      ["maxEnergy over the cap", "maxEnergy", MAX_NPC_DIALOGUE_ENERGY + 1],
      ["maxEnergy string", "maxEnergy", "1"],
      ["maxEnergy NaN", "maxEnergy", Number.NaN],
      ["maxEnergy infinite", "maxEnergy", Number.POSITIVE_INFINITY],
    ].map(([name, field, value]) => ({
      name: String(name),
      dialogueRules: [{ [String(field)]: value, lines: okLine }],
      pattern: new RegExp(
        `world-host: npc "guide" dialogueRules\\[0\\]\\.${String(field)} must be a finite number between 0 and 10000$`,
      ),
    })),
    {
      name: "minEnergy above maxEnergy",
      dialogueRules: [{ minEnergy: 11, maxEnergy: 10, lines: okLine }],
      pattern:
        /world-host: npc "guide" dialogueRules\[0\]\.minEnergy must be less than or equal to maxEnergy$/,
    },
    {
      name: "missing lines",
      dialogueRules: [{ activity: "greeting" }],
      pattern: /world-host: npc "guide" dialogueRules\[0\]\.lines must be an array of strings$/,
    },
    {
      name: "non-array lines",
      dialogueRules: [{ activity: "greeting", lines: { text: "ok" } }],
      pattern: /world-host: npc "guide" dialogueRules\[0\]\.lines must be an array of strings$/,
    },
    {
      name: "empty lines",
      dialogueRules: [{ activity: "greeting", lines: [] }],
      pattern: /world-host: npc "guide" dialogueRules\[0\]\.lines must contain between 1 and 16 lines$/,
    },
    {
      name: "too many lines",
      dialogueRules: [{ activity: "greeting", lines: tooManyLines }],
      pattern: /world-host: npc "guide" dialogueRules\[0\]\.lines must contain between 1 and 16 lines$/,
    },
    {
      name: "non-string line",
      dialogueRules: [{ activity: "greeting", lines: ["ok", 7] }],
      pattern: /world-host: npc "guide" dialogueRules\[0\]\.lines\[1\] must be a string$/,
    },
    {
      name: "blank line",
      dialogueRules: [{ activity: "greeting", lines: ["ok", "   "] }],
      pattern: /world-host: npc "guide" dialogueRules\[0\]\.lines\[1\] must be a non-empty string$/,
    },
    {
      name: "line over the cap",
      dialogueRules: [
        { activity: "greeting", lines: ["ok", "x".repeat(MAX_NPC_DIALOGUE_LINE_LENGTH + 1)] },
      ],
      pattern:
        /world-host: npc "guide" dialogueRules\[0\]\.lines\[1\] must be at most 280 characters$/,
    },
  ];
  for (const entry of cases) {
    assert.throws(
      () => resolveConfig("/tmp/creaton-npc-dialogue-rules-config-unused", [worldWithNpcs([npcWithRules(entry.dialogueRules)])]),
      entry.pattern,
      entry.name,
    );
  }
});

// ---------------------------------------------------------------------------
// Rule evaluation and cursors
// ---------------------------------------------------------------------------

test("talk selects the first matching activity/item rule live, falls back to base, and cycles/resets per pool", async () => {
  const world = guideWorld([
    guideNpc({
      dialogue: BASE_LINES,
      dialogueRules: [
        { hasItem: "turnip", minCount: 1, lines: TURNIP_LINES },
        { activity: "patrolling", lines: PATROL_LINES },
      ],
      schedule: [
        { from: 0, to: 10, activity: "greeting", route: [{ ...GUIDE_POSE }] },
        { from: 10, to: 20, activity: "patrolling", route: [{ ...GUIDE_POSE }] },
      ],
    }),
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("live", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    const view = (): NpcView => a.latestInterest().npcs[0]!;
    const expectTalk = async (line: string, lineIndex: number): Promise<void> => {
      const at = clock.seconds();
      const outcome = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
      assert.deepEqual(successResultOf(outcome), {
        npcId: "guide",
        name: "Guide",
        kind: "guide",
        line,
        lineIndex,
        at,
      });
      clock.advance(250);
    };

    assert.equal(view().talkable, true);
    assert.equal(view().activity, "greeting");

    // Base pool cycles and wraps before any rule matches.
    await expectTalk("base-0", 0);
    await expectTalk("base-1", 1);
    await expectTalk("base-0", 0);

    // Inventory becomes authoritative host state: the item rule takes over at
    // line 0, cycles, and wraps within its own pool.
    player.inventory.turnip = 1;
    await expectTalk("turnip-0", 0);
    await expectTalk("turnip-1", 1);
    await expectTalk("turnip-0", 0);

    // Removing the item returns to base, which restarts at line 0 rather than
    // resuming the old base position.
    delete player.inventory.turnip;
    await expectTalk("base-0", 0);
    await expectTalk("base-1", 1);

    // The schedule advances at the exact boundary; activity rules now match.
    advanceWorld(runtime, clock, 10);
    assert.equal(view().activity, "patrolling");
    await expectTalk("patrol-0", 0);
    await expectTalk("patrol-1", 1);

    // Rule order wins: the item rule precedes the activity rule while patrolling.
    player.inventory.turnip = 2;
    await expectTalk("turnip-0", 0);
    await expectTalk("turnip-1", 1);

    // Returning to an earlier pool restarts it at line 0.
    delete player.inventory.turnip;
    await expectTalk("patrol-0", 0);
    await expectTalk("patrol-1", 1);

    // The cycle wraps back to greeting; base is selected again and restarts at 0.
    advanceWorld(runtime, clock, 10);
    assert.equal(view().activity, "greeting");
    await expectTalk("base-0", 0);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("hasItem thresholds are inclusive and honor default and custom minCount", async () => {
  const world = guideWorld([
    guideNpc({
      dialogue: ["base"],
      dialogueRules: [
        { hasItem: "turnip", minCount: 2, lines: ["two-turnips"] },
        { hasItem: "turnip", lines: ["one-turnip"] },
        { hasItem: "carrot", lines: ["carrot"] },
      ],
    }),
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("thresholds", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const inventory = runtime.state.players[PLAYER_A]!.inventory;
    const expectLine = async (line: string): Promise<void> => {
      const at = clock.seconds();
      const outcome = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
      assert.deepEqual(successResultOf(outcome), {
        npcId: "guide",
        name: "Guide",
        kind: "guide",
        line,
        lineIndex: 0,
        at,
      });
      clock.advance(250);
    };

    await expectLine("base");
    inventory.turnip = 0;
    await expectLine("base");
    // One turnip does not satisfy minCount 2, but does satisfy the later rule's default 1.
    inventory.turnip = 1;
    await expectLine("one-turnip");
    // The custom threshold is inclusive at exactly 2.
    inventory.turnip = 2;
    await expectLine("two-turnips");
    inventory.turnip = 5;
    await expectLine("two-turnips");
    // Different items use their own rules; absent items count as 0.
    inventory.turnip = 0;
    inventory.carrot = 1;
    await expectLine("carrot");
    inventory.carrot = 0;
    // Extra client-supplied selection fields are ignored: only authoritative
    // inventory state can select a rule.
    const at = clock.seconds();
    const spoofed = await runtime.handleCommand(
      "sA",
      commandFor(
        runtime,
        PLAYER_A,
        "talk",
        { npcId: "guide", hasItem: "turnip", minCount: 1, turnip: 99, inventory: { turnip: 99 } },
        clock,
      ),
    );
    assert.deepEqual(successResultOf(spoofed), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "base",
      lineIndex: 0,
      at,
    });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("energy rules use normalized host energy with inclusive bounds and never match when energy is disabled", async () => {
  const energyRules: NpcDialogueRule[] = [
    { minEnergy: 10, maxEnergy: 10, lines: ["exact-ten"] },
    { maxEnergy: 9.999, lines: ["tired"] },
    { minEnergy: 100, maxEnergy: 100, lines: ["full"] },
    { minEnergy: 90, lines: ["energized"] },
  ];
  const garden = gardenWorld([guideNpc({ dialogue: ["base"], dialogueRules: energyRules })]);
  const gardenRun = await makeRuntime("energy", garden);
  try {
    const a = new MockTransport();
    await join(gardenRun.runtime, "sA", a, PLAYER_A_KEYS, gardenRun.clock, "Ada");
    const player = gardenRun.runtime.state.players[PLAYER_A]!;
    const expectLine = async (line: string): Promise<void> => {
      const at = gardenRun.clock.seconds();
      const outcome = await talkAs(gardenRun.runtime, "sA", PLAYER_A, "guide", gardenRun.clock);
      assert.deepEqual(successResultOf(outcome), {
        npcId: "guide",
        name: "Guide",
        kind: "guide",
        line,
        lineIndex: 0,
        at,
      });
      gardenRun.clock.advance(250);
    };

    // A missing stored value uses the configured starting energy (10 here).
    delete player.energy;
    await expectLine("exact-ten");
    // Stored values are normalized/rounded exactly like interest: 10.0004 -> 10.
    player.energy = 10.0004;
    await expectLine("exact-ten");
    // 10.001 does not round down to 10 and matches no rule.
    player.energy = 10.001;
    await expectLine("base");
    // maxEnergy is inclusive at exactly 9.999.
    player.energy = 9.999;
    await expectLine("tired");
    // minEnergy is inclusive at exactly 90.
    player.energy = 90;
    await expectLine("energized");
    // Both bounds are inclusive at exactly 100.
    player.energy = 100;
    await expectLine("full");
    // Values above max clamp to 100 before evaluation.
    player.energy = 500;
    await expectLine("full");
    // minEnergy 10 is not satisfied at 0; only the maxEnergy 9.999 rule matches.
    player.energy = 0;
    await expectLine("tired");
  } finally {
    await gardenRun.runtime.dispose();
    await rm(gardenRun.dataDir, { recursive: true, force: true });
  }

  // With Garden energy disabled, a rule carrying any energy condition never
  // matches, even when the player record happens to carry an energy value.
  const plaza = guideWorld([
    guideNpc({
      dialogue: ["base"],
      dialogueRules: [
        { minEnergy: 0, lines: ["energy-only"] },
        { hasItem: "turnip", minEnergy: 0, lines: ["item-and-energy"] },
      ],
    }),
  ]);
  const plazaRun = await makeRuntime("energy-disabled", plaza);
  try {
    const a = new MockTransport();
    await join(plazaRun.runtime, "sA", a, PLAYER_A_KEYS, plazaRun.clock, "Ada");
    const player = plazaRun.runtime.state.players[PLAYER_A]!;
    player.energy = 10;
    player.inventory.turnip = 1;
    assert.equal("energy" in a.latestInterest().self, false, "plaza interest never exposes energy");
    const at = plazaRun.clock.seconds();
    const outcome = await talkAs(plazaRun.runtime, "sA", PLAYER_A, "guide", plazaRun.clock);
    assert.deepEqual(successResultOf(outcome), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "base",
      lineIndex: 0,
      at,
    });
  } finally {
    await plazaRun.runtime.dispose();
    await rm(plazaRun.dataDir, { recursive: true, force: true });
  }
});

test("talk broadcasts rule-selected lines with a pool-relative lineIndex and unchanged player:action payloads", async () => {
  const world = guideWorld([
    guideNpc({
      dialogue: BASE_LINES,
      dialogueRules: [{ hasItem: "turnip", lines: TURNIP_LINES }],
    }),
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("payloads", world);
  try {
    const { a, b } = await joinBoth(runtime, clock);
    runtime.state.players[PLAYER_A]!.inventory.turnip = 1;

    const firstAt = clock.seconds();
    const first = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(first), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "turnip-0",
      lineIndex: 0,
      at: firstAt,
    });
    clock.advance(250);
    const secondAt = clock.seconds();
    const second = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(second), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "turnip-1",
      lineIndex: 1,
      at: secondAt,
    });

    const expectedTalks = [
      {
        type: "npc:talk",
        data: {
          from: PLAYER_A,
          name: "Guide",
          npcId: "guide",
          kind: "guide",
          line: "turnip-0",
          lineIndex: 0,
          at: firstAt,
        },
      },
      {
        type: "npc:talk",
        data: {
          from: PLAYER_A,
          name: "Guide",
          npcId: "guide",
          kind: "guide",
          line: "turnip-1",
          lineIndex: 1,
          at: secondAt,
        },
      },
    ];
    const expectedActions = [
      { type: "player:action", data: { from: PLAYER_A, action: "talk", npcId: "guide" } },
      { type: "player:action", data: { from: PLAYER_A, action: "talk", npcId: "guide" } },
    ];
    for (const transport of [a, b]) {
      assert.deepEqual(transport.events("npc:talk"), expectedTalks);
      assert.deepEqual(transport.events("player:action"), expectedActions);
      assert.deepEqual(
        transport.events().map((event) => event.type),
        ["npc:talk", "player:action", "npc:talk", "player:action"],
      );
    }
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("per-player dialogue cursors are independent, stay ephemeral, and reconnect resets to the selected pool's line 0", async () => {
  const world = guideWorld([
    guideNpc({
      dialogue: BASE_LINES,
      dialogueRules: [{ hasItem: "turnip", lines: TURNIP_LINES }],
    }),
  ]);
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-dialogue-rules-persist-"));
  const clock = makeClock();
  let runtime = await openRuntime(dataDir, world, clock);
  try {
    const { a, b } = await joinBoth(runtime, clock);
    const expectTalk = async (sessionId: string, pubkey: string, line: string, lineIndex: number): Promise<void> => {
      const at = clock.seconds();
      const outcome = await talkAs(runtime, sessionId, pubkey, "guide", clock);
      assert.deepEqual(successResultOf(outcome), {
        npcId: "guide",
        name: "Guide",
        kind: "guide",
        line,
        lineIndex,
        at,
      });
      clock.advance(250);
    };

    // Both players cycle the base pool independently.
    await expectTalk("sA", PLAYER_A, "base-0", 0);
    await expectTalk("sA", PLAYER_A, "base-1", 1);
    await expectTalk("sB", PLAYER_B, "base-0", 0);
    await expectTalk("sB", PLAYER_B, "base-1", 1);

    // A's pool switch does not change B's selected pool or cursor.
    runtime.state.players[PLAYER_A]!.inventory.turnip = 1;
    await expectTalk("sA", PLAYER_A, "turnip-0", 0);
    await expectTalk("sA", PLAYER_A, "turnip-1", 1);
    await expectTalk("sB", PLAYER_B, "base-0", 0);
    await expectTalk("sB", PLAYER_B, "base-1", 1);
    // A wraps within its own item pool without affecting B.
    await expectTalk("sA", PLAYER_A, "turnip-0", 0);
    await expectTalk("sB", PLAYER_B, "base-0", 0);

    // Cursors are session-only and never stored in WorldSave.
    assert.equal("npcTalkCursors" in runtime.state, false);
    assert.equal("lastTalkAt" in runtime.state, false);
    assert.equal("npcTalkCursors" in runtime.state.players[PLAYER_A]!, false);
    await runtime.flush();
    const raw = await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8");
    const saved = JSON.parse(raw) as Record<string, unknown>;
    assert.equal("npcs" in saved, false);
    assert.equal("npcTalkCursors" in saved, false);
    assert.equal("lastTalkAt" in saved, false);
    for (const line of [...BASE_LINES, ...TURNIP_LINES]) {
      assert.equal(raw.includes(line), false, "dialogue lines must not be persisted in WorldSave");
    }
    await runtime.dispose();

    // A reconnect creates a fresh session; the same player has turnips stored,
    // so the item pool is selected again and restarts at its line 0.
    runtime = await openRuntime(dataDir, world, clock);
    const reconnected = new MockTransport();
    await join(runtime, "sA-reconnected", reconnected, PLAYER_A_KEYS, clock, "Ada");
    assert.equal(runtime.state.players[PLAYER_A]!.inventory.turnip, 1);
    const at = clock.seconds();
    const outcome = await talkAs(runtime, "sA-reconnected", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(outcome), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "turnip-0",
      lineIndex: 0,
      at,
    });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("cooldown applies across pools and rejected talks leave the selected pool cursor untouched", async () => {
  const world = guideWorld([
    guideNpc({
      dialogue: BASE_LINES,
      dialogueRules: [{ hasItem: "turnip", lines: TURNIP_LINES }],
    }),
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("cooldown", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;

    const firstAt = clock.seconds();
    const first = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(first), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "base-0",
      lineIndex: 0,
      at: firstAt,
    });
    assert.equal(a.countEvents("npc:talk"), 1);
    assert.equal(a.countEvents("player:action"), 1);

    // Changing the authoritative inventory selects a different pool, but the
    // one per-session cooldown still applies before any success.
    player.inventory.turnip = 1;
    const immediate = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(failureOf(immediate), {
      code: "talk_rate_limited",
      error: "Slow down a little before talking again.",
    });
    clock.advance(249);
    const almost = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(failureOf(almost), {
      code: "talk_rate_limited",
      error: "Slow down a little before talking again.",
    });
    assert.equal(a.countEvents("npc:talk"), 1, "rejected talks must not broadcast");
    assert.equal(a.countEvents("player:action"), 1);

    // At exactly 250ms the new pool is selected and starts at line 0; a rejected
    // talk neither switched pools nor advanced the old cursor.
    clock.advance(1);
    const secondAt = clock.seconds();
    const second = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(second), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "turnip-0",
      lineIndex: 0,
      at: secondAt,
    });
    assert.equal(a.countEvents("npc:talk"), 2);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("mute rejects talk before rule selection and does not consume its cursor or cooldown", async () => {
  let mutedA = true;
  const moderation: RuntimeModeration = {
    isBanned: () => false,
    isMuted: (pubkey) => mutedA && pubkey === PLAYER_A,
  };
  const world = guideWorld([
    guideNpc({
      dialogue: BASE_LINES,
      dialogueRules: [{ hasItem: "turnip", lines: TURNIP_LINES }],
    }),
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("muted", world, { moderation });
  try {
    const { a, b } = await joinBoth(runtime, clock);
    const player = runtime.state.players[PLAYER_A]!;
    player.inventory.turnip = 1;

    // A first successful talk while muted (before muting) sets a cursor.
    mutedA = false;
    const firstAt = clock.seconds();
    const first = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(first), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "turnip-0",
      lineIndex: 0,
      at: firstAt,
    });
    clock.advance(250);

    mutedA = true;
    const muted = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(failureOf(muted), { code: "muted", error: "You are muted by a host moderator." });
    assert.equal(a.countEvents("npc:talk"), 1);
    assert.equal(a.countEvents("player:action"), 1);
    assert.equal(b.countEvents("npc:talk"), 1, "other clients see only the successful talk");

    // The muted attempt did not reset the cooldown, so a retry 100ms later (350ms
    // after the last success) succeeds and yields the next line in the same pool.
    clock.advance(100);
    mutedA = false;
    const secondAt = clock.seconds();
    const second = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(second), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "turnip-1",
      lineIndex: 1,
      at: secondAt,
    });
    assert.equal(a.countEvents("npc:talk"), 2);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("range is still checked before rule selection with the inclusive shared 2.5m radius", async () => {
  assert.equal(NPC_TALK_RANGE, 2.5);
  const rulesOnly = guideNpc({ dialogueRules: [{ hasItem: "turnip", lines: ["turnip"] }] });
  const farWorld = guideWorld([rulesOnly], {
    spawn: { x: GUIDE_POSE.x + NPC_TALK_RANGE + 0.0001, z: GUIDE_POSE.z },
  });
  const farRun = await makeRuntime("range-far", farWorld);
  try {
    const a = new MockTransport();
    await join(farRun.runtime, "sA", a, PLAYER_A_KEYS, farRun.clock, "Ada");
    farRun.runtime.state.players[PLAYER_A]!.inventory.turnip = 1;
    assert.equal(a.latestInterest().npcs[0]!.talkable, true);
    const tooFar = await talkAs(farRun.runtime, "sA", PLAYER_A, "guide", farRun.clock);
    assert.deepEqual(failureOf(tooFar), { code: "too_far", error: "Guide is too far away to talk to." });
    // Client-supplied coordinates and selection hints are ignored.
    const spoofed = await farRun.runtime.handleCommand(
      "sA",
      commandFor(
        farRun.runtime,
        PLAYER_A,
        "talk",
        { npcId: "guide", x: GUIDE_POSE.x, z: GUIDE_POSE.z, turnip: 99, energy: 100 },
        farRun.clock,
      ),
    );
    assert.deepEqual(failureOf(spoofed), { code: "too_far", error: "Guide is too far away to talk to." });
    assert.equal(a.countEvents("npc:talk"), 0);
    assert.equal(a.countEvents("player:action"), 0);
  } finally {
    await farRun.runtime.dispose();
    await rm(farRun.dataDir, { recursive: true, force: true });
  }

  const inRangeWorld = guideWorld([rulesOnly], {
    spawn: { x: GUIDE_POSE.x + NPC_TALK_RANGE, z: GUIDE_POSE.z },
  });
  const inRangeRun = await makeRuntime("range-in", inRangeWorld);
  try {
    const a = new MockTransport();
    await join(inRangeRun.runtime, "sA", a, PLAYER_A_KEYS, inRangeRun.clock, "Ada");
    inRangeRun.runtime.state.players[PLAYER_A]!.inventory.turnip = 1;
    const at = inRangeRun.clock.seconds();
    const outcome = await talkAs(inRangeRun.runtime, "sA", PLAYER_A, "guide", inRangeRun.clock);
    assert.deepEqual(successResultOf(outcome), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "turnip",
      lineIndex: 0,
      at,
    });
  } finally {
    await inRangeRun.runtime.dispose();
    await rm(inRangeRun.dataDir, { recursive: true, force: true });
  }
});

test("rules-only NPCs are talkable and return npc_no_dialogue when no rule matches", async () => {
  const world = guideWorld([
    guideNpc({
      dialogueRules: [
        // This NPC has no schedule, so activity is null and this rule can never match.
        { activity: "patrolling", lines: ["patrol"] },
        { hasItem: "turnip", lines: ["turnip"] },
      ],
    }),
    { ...guideNpc({ id: "silent", name: "Silent", kind: "silent" }), dialogueRules: undefined },
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("rules-only", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const views = a.latestInterest().npcs;
    assert.deepEqual(
      views.map((view) => ({ id: view.id, talkable: view.talkable, activity: view.activity })),
      [
        { id: "guide", talkable: true, activity: null },
        { id: "silent", talkable: false, activity: null },
      ],
    );
    assert.deepEqual(Object.keys(views[0]!), ["id", "name", "kind", "avatar", "x", "z", "yaw", "speed", "talkable", "activity"]);

    // No rule matches and base dialogue is empty: npc_no_dialogue before cooldown.
    const noMatch = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(failureOf(noMatch), {
      code: "npc_no_dialogue",
      error: "Guide has nothing to say right now.",
    });
    assert.equal(a.countEvents("npc:talk"), 0);
    assert.equal(a.countEvents("player:action"), 0);

    // The failure did not consume the cooldown or a cursor: the same timestamp
    // succeeds once a rule matches.
    runtime.state.players[PLAYER_A]!.inventory.turnip = 1;
    const at = clock.seconds();
    const matched = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(matched), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: "turnip",
      lineIndex: 0,
      at,
    });

    const silent = await talkAs(runtime, "sA", PLAYER_A, "silent", clock);
    assert.deepEqual(failureOf(silent), {
      code: "npc_no_dialogue",
      error: "Silent has nothing to say right now.",
    });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Demo configuration
// ---------------------------------------------------------------------------

test("demo config adds Wren's three dialogue rules in order on both worlds while keeping base lines", async () => {
  const demoBaseLines = [
    "Welcome to Larkspur Hollow, neighbour. Mind the step—the lane's older than it looks.",
    "The Garden gate is just north of the plaza. Whatever you grow there goes straight into your pocket.",
    "I'll be walking my rounds, so wave if you need a hand finding your way.",
  ];
  const demoRules: NpcDialogueRule[] = [
    { maxEnergy: 10, lines: ["You look worn through. Sit a spell on the bench—the beds will keep."] },
    { hasItem: "turnip", minCount: 1, lines: ["Now that's a fine turnip. Bram will be glad to see it on the welcome table."] },
    { activity: "patrolling", lines: ["Just making my rounds. The lantern posts could use a little company."] },
  ];
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ] as const) {
    const resolved = resolveConfig("/tmp/creaton-npc-dialogue-rules-demo-unused", worlds);
    assert.deepEqual(resolved.worlds.map((world) => world.worldId), ["plaza", "garden"], label);
    for (const world of resolved.worlds) {
      const guide = world.npcs.find((npc) => npc.id === "guide");
      assert.ok(guide, `${label}/${world.worldId}: Guide must exist`);
      assert.deepEqual(guide.dialogue, demoBaseLines, `${label}/${world.worldId}: base lines stay unchanged`);
      assert.deepEqual(guide.dialogueRules, demoRules, `${label}/${world.worldId}: rule order and text`);
      assert.equal(guide.dialogueRules.length, 3);
      assert.deepEqual(
        guide.dialogueRules.map((rule) => Object.keys(rule)),
        [
          ["maxEnergy", "lines"],
          ["hasItem", "minCount", "lines"],
          ["activity", "lines"],
        ],
        `${label}/${world.worldId}: normalized demo rule shapes`,
      );
      assert.ok(
        guide.schedule.some((segment) => segment.activity === "patrolling"),
        `${label}/${world.worldId}: the patrolling activity exists`,
      );
    }
  }
});
