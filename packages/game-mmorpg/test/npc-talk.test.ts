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
import {
  MAX_NPC_DIALOGUE_LINE_LENGTH,
  MAX_NPC_DIALOGUE_LINES,
  resolveHostConfig,
  type NpcDefinition,
  type WorldDefinition,
} from "../src/config.js";
import {
  manifestForWorld,
  WorldRuntime,
  type InterestPayload,
  type RuntimeModeration,
  type SessionTransport,
} from "../src/runtime.js";

const HOST_KEYS = serverKeypairFromHex("44".repeat(32));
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
const GUIDE_LINES = ["Welcome, traveler!", "The garden is north of the plaza.", "Whatever you grow goes into your pocket."];
const GUIDE_POSE = { x: 0.5, z: 0.5 };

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
    serverId: "npc-talk-runtime",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-talk-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds,
  });
}

function worldWithNpcs(npcs: unknown): WorldDefinition {
  return { worldId: "plaza", name: "Plaza", kind: "plaza", npcs: npcs as NpcDefinition[] };
}

/** A plaza with one stationary Guide at a walkable cell centre and a player spawn 0.5m away. */
function guideWorld(overrides: Partial<WorldDefinition> = {}): WorldDefinition {
  return {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { x: 1, z: 0.5 },
    npcs: [
      {
        id: "guide",
        name: "Guide",
        kind: "guide",
        route: [{ x: GUIDE_POSE.x, z: GUIDE_POSE.z }],
        speed: 1.5,
        loop: true,
        dialogue: GUIDE_LINES,
      },
    ],
    ...overrides,
  };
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

async function makeTalkRuntime(
  label: string,
  world: WorldDefinition,
  options: { clock?: Clock; moderation?: RuntimeModeration } = {},
) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-talk-${label}-`));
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
      nonce: `npc-talk-auth-${authCounter}`,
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
    commandId: `npc-talk-cmd-${commandCounter}`,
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

function closeTo(actual: number, expected: number, epsilon = 1e-9): boolean {
  return Math.abs(actual - expected) <= epsilon;
}

test("talk config defaults dialogue to [], trims lines, and keeps only documented NPC fields", () => {
  assert.equal(MAX_NPC_DIALOGUE_LINES, 16);
  assert.equal(MAX_NPC_DIALOGUE_LINE_LENGTH, 280);
  const longLine = `${"x".repeat(MAX_NPC_DIALOGUE_LINE_LENGTH - 1)}0`;
  const resolved = resolveConfig("/tmp/creaton-npc-talk-config-unused", [
    worldWithNpcs([
      {
        id: "guide",
        name: "Guide",
        route: [{ x: 0, z: 0 }],
        dialogue: ["  Welcome!  ", " The garden is north. "],
        dialogueColor: "red",
      },
      { id: "mute", name: "Mute", route: [{ x: 0, z: 0 }], color: "blue" },
      {
        id: "poet",
        name: "Poet",
        route: [{ x: 0, z: 0 }],
        // A full 16-line script at the 280-character cap is accepted, and
        // surrounding whitespace is trimmed before the cap is applied.
        dialogue: Array.from({ length: MAX_NPC_DIALOGUE_LINES }, () => ` ${longLine} `),
      },
    ]),
  ]);
  const npcs = resolved.worlds[0]!.npcs;
  assert.equal(npcs.length, 3);
  assert.deepEqual(npcs[0], {
    id: "guide",
    name: "Guide",
    kind: "npc",
    avatar: "wren",
    route: [{ x: 0, z: 0 }],
    speed: 1.5,
    loop: true,
    dialogue: ["Welcome!", "The garden is north."],
    dialogueRules: [],
    schedule: [],
  });
  assert.deepEqual(Object.keys(npcs[0]!), [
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
  assert.equal("dialogueColor" in npcs[0]!, false);
  assert.deepEqual(npcs[1]!.dialogue, []);
  assert.equal("color" in npcs[1]!, false);
  assert.equal(npcs[2]!.dialogue.length, MAX_NPC_DIALOGUE_LINES);
  assert.ok(npcs[2]!.dialogue.every((line) => line.length === MAX_NPC_DIALOGUE_LINE_LENGTH));
  assert.equal(npcs[2]!.dialogue[0], longLine);
});

test("talk config rejects malformed dialogue with world-host: npc dialogue errors", () => {
  const npc = (dialogue: unknown) => ({
    id: "guide",
    name: "Guide",
    route: [{ x: 0, z: 0 }],
    dialogue,
  });
  const cases: Array<{ name: string; dialogue: unknown; pattern: RegExp }> = [
    {
      name: "empty array",
      dialogue: [],
      pattern: /world-host: npc "guide" dialogue must contain between 1 and 16 lines$/,
    },
    {
      name: "too many lines",
      dialogue: Array.from({ length: MAX_NPC_DIALOGUE_LINES + 1 }, (_, index) => `line ${index}`),
      pattern: /world-host: npc "guide" dialogue must contain between 1 and 16 lines$/,
    },
    {
      name: "string instead of array",
      dialogue: "hello",
      pattern: /world-host: npc "guide" dialogue must be an array of strings when present$/,
    },
    {
      name: "object instead of array",
      dialogue: { lines: ["hello"] },
      pattern: /world-host: npc "guide" dialogue must be an array of strings when present$/,
    },
    {
      name: "null instead of array",
      dialogue: null,
      pattern: /world-host: npc "guide" dialogue must be an array of strings when present$/,
    },
    {
      name: "number line",
      dialogue: ["ok", 7],
      pattern: /world-host: npc "guide" dialogue\[1\] must be a string$/,
    },
    {
      name: "null line",
      dialogue: ["ok", null],
      pattern: /world-host: npc "guide" dialogue\[1\] must be a string$/,
    },
    {
      name: "object line",
      dialogue: ["ok", { text: "hi" }],
      pattern: /world-host: npc "guide" dialogue\[1\] must be a string$/,
    },
    {
      name: "blank line",
      dialogue: ["ok", "   "],
      pattern: /world-host: npc "guide" dialogue\[1\] must be a non-empty string$/,
    },
    {
      name: "newline-only line",
      dialogue: ["\n\t"],
      pattern: /world-host: npc "guide" dialogue\[0\] must be a non-empty string$/,
    },
    {
      name: "line over the cap",
      dialogue: ["ok", "x".repeat(MAX_NPC_DIALOGUE_LINE_LENGTH + 1)],
      pattern: /world-host: npc "guide" dialogue\[1\] must be at most 280 characters$/,
    },
  ];
  for (const entry of cases) {
    assert.throws(
      () => resolveConfig("/tmp/creaton-npc-talk-config-unused", [worldWithNpcs([npc(entry.dialogue)])]),
      entry.pattern,
      entry.name,
    );
  }
});

test("talk returns the first line, cycles through the script, and wraps back to line 0", async () => {
  const { runtime, dataDir, clock } = await makeTalkRuntime("cycle", guideWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    assert.equal(a.latestInterest().npcs[0]!.talkable, true);

    for (let index = 0; index < GUIDE_LINES.length + 1; index += 1) {
      const at = clock.seconds();
      const lineIndex = index % GUIDE_LINES.length;
      const outcome = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
      assert.deepEqual(
        successResultOf(outcome),
        { npcId: "guide", name: "Guide", kind: "guide", line: GUIDE_LINES[lineIndex], lineIndex, at },
        `talk ${index} should select line ${lineIndex}`,
      );
      clock.advance(250);
    }
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("talk validates its payload, refuses unknown or silent NPCs, and exposes talkable in interest views", async () => {
  const world = guideWorld({
    npcs: [
      {
        id: "guide",
        name: "Guide",
        kind: "guide",
        route: [{ x: GUIDE_POSE.x, z: GUIDE_POSE.z }],
        dialogue: GUIDE_LINES,
      },
      { id: "silent", name: "Silent", kind: "silent", route: [{ x: GUIDE_POSE.x, z: GUIDE_POSE.z }] },
    ],
  });
  const { runtime, dataDir, clock } = await makeTalkRuntime("validate", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");

    const views = a.latestInterest().npcs;
    assert.deepEqual(views, [
      { id: "guide", name: "Guide", kind: "guide", avatar: "wren", x: GUIDE_POSE.x, z: GUIDE_POSE.z, yaw: 0, speed: 0, talkable: true, activity: null },
      { id: "silent", name: "Silent", kind: "silent", avatar: "wren", x: GUIDE_POSE.x, z: GUIDE_POSE.z, yaw: 0, speed: 0, talkable: false, activity: null },
    ]);
    assert.deepEqual(Object.keys(views[0]!), ["id", "name", "kind", "avatar", "x", "z", "yaw", "speed", "talkable", "activity"]);

    const invalidPayloads: Array<{ name: string; payload: JsonValue }> = [
      { name: "missing npcId", payload: {} },
      { name: "non-string npcId", payload: { npcId: 7 } },
      { name: "empty npcId", payload: { npcId: "" } },
      { name: "blank npcId", payload: { npcId: "   " } },
    ];
    for (const entry of invalidPayloads) {
      const outcome = await runtime.handleCommand(
        "sA",
        commandFor(runtime, PLAYER_A, "talk", entry.payload, clock),
      );
      assert.deepEqual(
        failureOf(outcome),
        { code: "invalid_talk", error: "Choose an NPC to talk to." },
        entry.name,
      );
    }

    const unknown = await talkAs(runtime, "sA", PLAYER_A, "  nobody  ", clock);
    assert.deepEqual(failureOf(unknown), { code: "unknown_npc", error: "That NPC is not here." });

    // A silent NPC fails before the cooldown, so it must not consume the next talk.
    const silent = await talkAs(runtime, "sA", PLAYER_A, "silent", clock);
    assert.deepEqual(failureOf(silent), {
      code: "npc_no_dialogue",
      error: "Silent has nothing to say right now.",
    });
    const paddedId = await talkAs(runtime, "sA", PLAYER_A, "  guide  ", clock);
    assert.deepEqual(successResultOf(paddedId), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: GUIDE_LINES[0],
      lineIndex: 0,
      at: clock.seconds(),
    });

    const unknownSession = await talkAs(runtime, "missing", PLAYER_A, "guide", clock);
    assert.deepEqual(failureOf(unknownSession), {
      code: "not_joined",
      error: "Join the world before sending commands.",
    });
    delete runtime.state.players[PLAYER_A];
    const noPlayer = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(failureOf(noPlayer), { code: "not_joined", error: "Join the world before talking." });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("talk broadcasts exact npc:talk and player:action events to every client", async () => {
  const { runtime, dataDir, clock } = await makeTalkRuntime("broadcast", guideWorld());
  try {
    const { a, b } = await joinBoth(runtime, clock);
    const at = clock.seconds();
    const outcome = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(outcome), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: GUIDE_LINES[0],
      lineIndex: 0,
      at,
    });

    const expectedTalk = {
      type: "npc:talk",
      data: {
        from: PLAYER_A,
        name: "Guide",
        npcId: "guide",
        kind: "guide",
        line: GUIDE_LINES[0],
        lineIndex: 0,
        at,
      },
    };
    const expectedAction = {
      type: "player:action",
      data: { from: PLAYER_A, action: "talk", npcId: "guide" },
    };
    for (const transport of [a, b]) {
      assert.deepEqual(transport.events("npc:talk"), [expectedTalk]);
      assert.deepEqual(transport.events("player:action"), [expectedAction]);
      assert.deepEqual(
        transport.events().map((event) => event.type),
        ["npc:talk", "player:action"],
      );
    }
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("talk advances an independent line sequence per player", async () => {
  const { runtime, dataDir, clock } = await makeTalkRuntime("players", guideWorld());
  try {
    const { a, b } = await joinBoth(runtime, clock);
    const steps: Array<{ session: string; pubkey: string; lineIndex: number }> = [
      { session: "sA", pubkey: PLAYER_A, lineIndex: 0 },
      { session: "sB", pubkey: PLAYER_B, lineIndex: 0 },
      { session: "sA", pubkey: PLAYER_A, lineIndex: 1 },
      { session: "sB", pubkey: PLAYER_B, lineIndex: 1 },
      { session: "sA", pubkey: PLAYER_A, lineIndex: 2 },
      { session: "sB", pubkey: PLAYER_B, lineIndex: 2 },
    ];
    for (const step of steps) {
      const at = clock.seconds();
      const outcome = await talkAs(runtime, step.session, step.pubkey, "guide", clock);
      assert.deepEqual(
        successResultOf(outcome),
        {
          npcId: "guide",
          name: "Guide",
          kind: "guide",
          line: GUIDE_LINES[step.lineIndex],
          lineIndex: step.lineIndex,
          at,
        },
        `${step.session} should be on its own line ${step.lineIndex}`,
      );
      clock.advance(250);
    }
    // Both clients receive every talk broadcast, including the other player's.
    for (const transport of [a, b]) {
      assert.deepEqual(
        transport.events("npc:talk").map((event) => event.data.from),
        [PLAYER_A, PLAYER_B, PLAYER_A, PLAYER_B, PLAYER_A, PLAYER_B],
      );
      assert.deepEqual(
        transport.events("npc:talk").map((event) => event.data.lineIndex),
        [0, 0, 1, 1, 2, 2],
      );
    }
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("talk range is inclusive at the shared 2.5m radius and rejects just beyond without trusting client coordinates", async () => {
  assert.equal(NPC_TALK_RANGE, 2.5);
  const inRange = await makeTalkRuntime(
    "range-in",
    guideWorld({ spawn: { x: GUIDE_POSE.x + NPC_TALK_RANGE, z: GUIDE_POSE.z } }),
  );
  try {
    const a = new MockTransport();
    await join(inRange.runtime, "sA", a, PLAYER_A_KEYS, inRange.clock, "Ada");
    const outcome = await talkAs(inRange.runtime, "sA", PLAYER_A, "guide", inRange.clock);
    assert.deepEqual(successResultOf(outcome), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: GUIDE_LINES[0],
      lineIndex: 0,
      at: inRange.clock.seconds(),
    });
  } finally {
    await inRange.runtime.dispose();
    await rm(inRange.dataDir, { recursive: true, force: true });
  }

  const beyond = await makeTalkRuntime(
    "range-out",
    guideWorld({ spawn: { x: GUIDE_POSE.x + NPC_TALK_RANGE + 0.0001, z: GUIDE_POSE.z } }),
  );
  try {
    const a = new MockTransport();
    await join(beyond.runtime, "sA", a, PLAYER_A_KEYS, beyond.clock, "Ada");
    const tooFar = await talkAs(beyond.runtime, "sA", PLAYER_A, "guide", beyond.clock);
    assert.deepEqual(failureOf(tooFar), { code: "too_far", error: "Guide is too far away to talk to." });
    // Client-supplied coordinates are ignored; only the authoritative player pose counts.
    const spoofed = await beyond.runtime.handleCommand(
      "sA",
      commandFor(beyond.runtime, PLAYER_A, "talk", { npcId: "guide", x: GUIDE_POSE.x, z: GUIDE_POSE.z }, beyond.clock),
    );
    assert.deepEqual(failureOf(spoofed), { code: "too_far", error: "Guide is too far away to talk to." });
    assert.equal(a.countEvents("npc:talk"), 0);
    assert.equal(a.countEvents("player:action"), 0);
  } finally {
    await beyond.runtime.dispose();
    await rm(beyond.dataDir, { recursive: true, force: true });
  }
});

test("talk uses the NPC's current walking pose and never stops or resets its route", async () => {
  const world = guideWorld({
    spawn: { x: 0.5, z: 0.5 },
    npcs: [
      {
        id: "guide",
        name: "Guide",
        kind: "guide",
        route: [
          { x: -2.5, z: 0.5 },
          { x: 2.5, z: 0.5 },
        ],
        speed: 4,
        loop: true,
        dialogue: GUIDE_LINES,
      },
    ],
  });
  const { runtime, dataDir, clock } = await makeTalkRuntime("moving", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const initial = a.latestInterest().npcs[0]!;
    assert.ok(closeTo(initial.x, -2.5) && closeTo(initial.z, 0.5));
    assert.equal(initial.speed, 4);
    assert.equal(initial.talkable, true);

    // The route start is 3m away, so only a talk that checks the current pose
    // can succeed once the NPC has walked to within 2.5m.
    const beforeRange = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(failureOf(beforeRange), { code: "too_far", error: "Guide is too far away to talk to." });

    runtime.tick(100);
    const atMinus21 = a.latestInterest().npcs[0]!;
    assert.ok(closeTo(atMinus21.x, -2.1) && closeTo(atMinus21.z, 0.5), "first tick should move the NPC 0.4m");
    const stillFar = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(failureOf(stillFar), { code: "too_far", error: "Guide is too far away to talk to." });

    runtime.tick(100);
    const atMinus17 = a.latestInterest().npcs[0]!;
    assert.ok(closeTo(atMinus17.x, -1.7) && closeTo(atMinus17.z, 0.5));
    const first = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(first), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: GUIDE_LINES[0],
      lineIndex: 0,
      at: clock.seconds(),
    });

    // Talking does not touch the follower: the next tick moves it by the same
    // speed * dt step as before the conversation.
    clock.advance(250);
    runtime.tick(100);
    const atMinus13 = a.latestInterest().npcs[0]!;
    assert.ok(closeTo(atMinus13.x, -1.3) && closeTo(atMinus13.z, 0.5), "NPC should keep walking after the first talk");
    assert.equal(atMinus13.speed, 4);
    assert.equal(atMinus13.talkable, true);
    const second = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(second), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: GUIDE_LINES[1],
      lineIndex: 1,
      at: clock.seconds(),
    });

    for (const expectedX of [-0.9, -0.5, -0.1]) {
      runtime.tick(100);
      const view = a.latestInterest().npcs[0]!;
      assert.ok(closeTo(view.x, expectedX) && closeTo(view.z, 0.5), `NPC should reach x=${expectedX}`);
      assert.equal(view.speed, 4);
      assert.equal(view.talkable, true);
    }
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("talk enforces the 250ms per-session cooldown and failed attempts do not extend it", async () => {
  const { runtime, dataDir, clock } = await makeTalkRuntime("cooldown", guideWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");

    const at = clock.seconds();
    const first = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(first), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: GUIDE_LINES[0],
      lineIndex: 0,
      at,
    });
    assert.equal(a.countEvents("npc:talk"), 1);

    // Same timestamp: cooldown rejects and neither advances the line nor broadcasts.
    const immediate = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(failureOf(immediate), {
      code: "talk_rate_limited",
      error: "Slow down a little before talking again.",
    });
    assert.equal(a.countEvents("npc:talk"), 1);
    assert.equal(a.countEvents("player:action"), 1);

    // 249ms is still too soon; the rejected attempts must not move lastTalkAt.
    clock.advance(249);
    const almost = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(failureOf(almost), {
      code: "talk_rate_limited",
      error: "Slow down a little before talking again.",
    });

    // Exactly 250ms after the last success is accepted and yields the next line.
    clock.advance(1);
    const second = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(second), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: GUIDE_LINES[1],
      lineIndex: 1,
      at: clock.seconds(),
    });
    assert.equal(a.countEvents("npc:talk"), 2);

    // A second session is unaffected by the first session's cooldown.
    const b = new MockTransport();
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const otherPlayer = await talkAs(runtime, "sB", PLAYER_B, "guide", clock);
    assert.deepEqual(successResultOf(otherPlayer), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: GUIDE_LINES[0],
      lineIndex: 0,
      at: clock.seconds(),
    });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("talk is refused for a muted player without consuming its cursor or cooldown", async () => {
  let mutedA = true;
  const moderation: RuntimeModeration = {
    isBanned: () => false,
    isMuted: (pubkey) => mutedA && pubkey === PLAYER_A,
  };
  const { runtime, dataDir, clock } = await makeTalkRuntime("muted", guideWorld(), { moderation });
  try {
    const { a, b } = await joinBoth(runtime, clock);
    const at = clock.seconds();
    const muted = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(failureOf(muted), { code: "muted", error: "You are muted by a host moderator." });
    assert.equal(a.countEvents("npc:talk"), 0);
    assert.equal(a.countEvents("player:action"), 0);
    assert.equal(b.countEvents("npc:talk"), 0);
    assert.equal(b.countEvents("player:action"), 0);

    mutedA = false;
    const unmuted = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(unmuted), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: GUIDE_LINES[0],
      lineIndex: 0,
      at,
    });
    assert.equal(a.countEvents("npc:talk"), 1);

    const fromB = await talkAs(runtime, "sB", PLAYER_B, "guide", clock);
    assert.equal(fromB.ok, true);
    assert.equal(b.latestEvent("npc:talk").data.from, PLAYER_B);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("talk counters and cooldown are ephemeral, stay out of WorldSave, and reset on reconnect", async () => {
  const world = guideWorld();
  const clock = makeClock();
  const { runtime, dataDir } = await makeTalkRuntime("persist", world, { clock });
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    for (const expected of [0, 1]) {
      const at = clock.seconds();
      const outcome = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
      assert.deepEqual(successResultOf(outcome), {
        npcId: "guide",
        name: "Guide",
        kind: "guide",
        line: GUIDE_LINES[expected],
        lineIndex: expected,
        at,
      });
      clock.advance(250);
    }

    assert.equal("npcTalkCursors" in runtime.state, false);
    assert.equal("lastTalkAt" in runtime.state, false);
    assert.equal("npcTalkCursors" in runtime.state.players[PLAYER_A]!, false);

    await runtime.flush();
    const raw = await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8");
    const saved = JSON.parse(raw) as Record<string, unknown>;
    assert.equal("npcs" in saved, false);
    assert.equal("npcTalkCursors" in saved, false);
    assert.equal("lastTalkAt" in saved, false);
    for (const line of GUIDE_LINES) {
      assert.equal(raw.includes(line), false, "dialogue must not be persisted in WorldSave");
    }
  } finally {
    await runtime.dispose();
  }

  // A reconnect creates a fresh session: the per-player sequence restarts at line 0
  // even though the same player previously heard lines 0 and 1.
  const restarted = await openRuntime(dataDir, world, clock);
  try {
    const b = new MockTransport();
    await join(restarted, "sA-restarted", b, PLAYER_A_KEYS, clock, "Ada");
    const outcome = await talkAs(restarted, "sA-restarted", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(outcome), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: GUIDE_LINES[0],
      lineIndex: 0,
      at: clock.seconds(),
    });
  } finally {
    await restarted.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});
