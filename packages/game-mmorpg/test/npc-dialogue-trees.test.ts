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
  MAX_NPC_DIALOGUE_CHOICE_ID_LENGTH,
  MAX_NPC_DIALOGUE_CHOICE_LABEL_LENGTH,
  MAX_NPC_DIALOGUE_CHOICES,
  MAX_NPC_DIALOGUE_NODE_ID_LENGTH,
  MAX_NPC_DIALOGUE_NODE_TEXT_LENGTH,
  MAX_NPC_DIALOGUE_TREE_NODES,
  resolveHostConfig,
  type NpcDefinition,
  type NpcDialogueTreeDefinition,
  type WorldDefinition,
} from "../src/config.js";
import {
  manifestForWorld,
  WorldRuntime,
  type InterestPayload,
  type RuntimeModeration,
  type SessionTransport,
} from "../src/runtime.js";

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

/** TREE_MARKER makes any accidental persistence or manifest leak easy to spot. */
const TREE: NpcDialogueTreeDefinition = {
  start: "greet",
  nodes: [
    {
      id: "greet",
      text: "TREE_MARKER Welcome, traveler. What brings you here?",
      choices: [
        { id: "ask", label: "Tell me about the garden.", next: "garden" },
        { id: "bye", label: "Just passing through.", next: "farewell" },
      ],
    },
    {
      id: "garden",
      text: "TREE_MARKER The garden is north of the plaza.",
      choices: [{ id: "back", label: "Thanks.", next: "greet" }],
    },
    { id: "farewell", text: "TREE_MARKER Safe travels.", choices: [] },
  ],
};
const GREET = TREE.nodes[0]!;
const GARDEN = TREE.nodes[1]!;
const FAREWELL = TREE.nodes[2]!;
const GREET_CHOICES = [
  { id: "ask", label: "Tell me about the garden." },
  { id: "bye", label: "Just passing through." },
];
const GARDEN_CHOICES = [{ id: "back", label: "Thanks." }];
const ORACLE_TREE: NpcDialogueTreeDefinition = {
  start: "o-start",
  nodes: [
    {
      id: "o-start",
      text: "ORACLE_MARKER Ask, and I will answer.",
      choices: [{ id: "o-next", label: "Continue.", next: "o-end" }],
    },
    { id: "o-end", text: "ORACLE_MARKER That is all.", choices: [] },
  ],
};
const UNKNOWN_CHOICE = { code: "unknown_dialogue_choice", error: "That reply is not available." };
const RATE_LIMITED = { code: "talk_rate_limited", error: "Slow down a little before talking again." };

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
    serverId: "npc-dialogue-trees-runtime",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-dialogue-trees-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds,
  });
}

function worldWithNpcs(npcs: unknown): WorldDefinition {
  return { worldId: "plaza", name: "Plaza", kind: "plaza", npcs: npcs as NpcDefinition[] };
}

function resolveNpcs(npcs: unknown[]) {
  return resolveConfig("/tmp/creaton-npc-dialogue-trees-config-unused", [worldWithNpcs(npcs)]);
}

function treeNpc(tree: unknown, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: "guide", name: "Guide", route: [{ x: 0, z: 0 }], ...overrides, dialogueTree: tree };
}

function rejectTree(tree: unknown, pattern: RegExp, message: string, overrides: Record<string, unknown> = {}): void {
  assert.throws(() => resolveNpcs([treeNpc(tree, overrides)]), pattern, message);
}

function treeNpcDefinition(overrides: Partial<NpcDefinition> = {}): NpcDefinition {
  return {
    id: "guide",
    name: "Guide",
    kind: "guide",
    route: [{ ...GUIDE_POSE }],
    speed: 1.5,
    loop: true,
    ...overrides,
    dialogueTree: overrides.dialogueTree ?? TREE,
  };
}

function plainNpc(overrides: Partial<NpcDefinition> = {}): NpcDefinition {
  return {
    id: "plain",
    name: "Plain",
    kind: "guide",
    route: [{ ...GUIDE_POSE }],
    speed: 1.5,
    loop: true,
    dialogue: ["PLAIN-0", "PLAIN-1"],
    ...overrides,
  };
}

/** A plaza with stationary NPCs at a walkable cell centre and a player spawn 0.5m away. */
function guideWorld(npcs: NpcDefinition[], overrides: Partial<WorldDefinition> = {}): WorldDefinition {
  return {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { ...GUIDE_SPAWN },
    npcs,
    ...overrides,
  };
}

function treeWorld(overrides: Partial<WorldDefinition> = {}): WorldDefinition {
  return guideWorld([treeNpcDefinition()], overrides);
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
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-dialogue-trees-${label}-`));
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
      nonce: `npc-dialogue-trees-auth-${authCounter}`,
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
    commandId: `npc-dialogue-trees-cmd-${commandCounter}`,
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

async function talkPayloadAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  payload: Record<string, unknown>,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  return runtime.handleCommand(sessionId, commandFor(runtime, playerPubkey, "talk", payload as unknown as JsonValue, clock));
}

async function talkChoiceAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  npcId: string,
  choiceId: unknown,
  clock: Clock,
): Promise<CommandResult & { commandId?: string }> {
  return talkPayloadAs(runtime, sessionId, playerPubkey, { npcId, choiceId }, clock);
}

function failureOf(result: CommandResult): { code?: string; error: string } {
  if (result.ok) throw new Error(`expected a failed command, got ${JSON.stringify(result)}`);
  return { code: result.code, error: result.error };
}

function successResultOf(result: CommandResult): JsonValue {
  if (!result.ok) throw new Error(`expected a successful command, got ${JSON.stringify(result)}`);
  return result.result;
}

/** Expected tree result shape: no `lineIndex`, choices only with `id`/`label`. */
function treeResult(
  nodeId: string,
  line: string,
  choices: Array<{ id: string; label: string }>,
  at: number,
): Record<string, unknown> {
  return { npcId: "guide", name: "Guide", kind: "guide", line, nodeId, choices, at };
}

/** Expected tree event shape with the actor's pubkey. */
function treeEvent(
  from: string,
  nodeId: string,
  line: string,
  choices: Array<{ id: string; label: string }>,
  at: number,
): Record<string, unknown> {
  return {
    type: "npc:talk",
    data: { from, name: "Guide", npcId: "guide", kind: "guide", line, nodeId, choices, at },
  };
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

test("dialogueTree config resolves start, choices and terminal nodes, trims fields, and drops unknown fields", () => {
  assert.equal(MAX_NPC_DIALOGUE_TREE_NODES, 16);
  assert.equal(MAX_NPC_DIALOGUE_CHOICES, 4);
  assert.equal(MAX_NPC_DIALOGUE_NODE_ID_LENGTH, 32);
  assert.equal(MAX_NPC_DIALOGUE_NODE_TEXT_LENGTH, 280);
  assert.equal(MAX_NPC_DIALOGUE_CHOICE_ID_LENGTH, 32);
  assert.equal(MAX_NPC_DIALOGUE_CHOICE_LABEL_LENGTH, 60);

  const rawTree = {
    start: "  greet  ",
    version: 3,
    nodes: [
      {
        id: " greet ",
        text: `  ${GREET.text}  `,
        speaker: "guide",
        choices: [
          { id: " ask ", label: ` ${GREET_CHOICES[0]!.label} `, next: " garden ", tone: "friendly" },
          { id: " bye ", label: ` ${GREET_CHOICES[1]!.label} `, next: " farewell " },
        ],
      },
      {
        id: "garden",
        text: GARDEN.text,
        choices: [{ id: "back", label: "Thanks.", next: "greet" }],
      },
      { id: "farewell", text: FAREWELL.text },
      { id: "quiet", text: "Well, then.", choices: [] },
    ],
  };
  const resolved = resolveNpcs([treeNpc(rawTree), { id: "plain", name: "Plain", route: [{ x: 0, z: 0 }], dialogue: ["Hello."] }]);
  const [tree, plain] = resolved.worlds[0]!.npcs;

  assert.deepEqual(tree!.dialogueTree, {
    start: "greet",
    nodes: [GREET, GARDEN, FAREWELL, { id: "quiet", text: "Well, then.", choices: [] }],
  });
  assert.deepEqual(Object.keys(tree!), [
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
  ]);
  assert.deepEqual(tree!.dialogue, []);
  assert.deepEqual(tree!.dialogueRules, []);
  assert.deepEqual(Object.keys(tree!.dialogueTree!.nodes[0]!), ["id", "text", "choices"]);
  assert.deepEqual(Object.keys(tree!.dialogueTree!.nodes[0]!.choices[0]!), ["id", "label", "next"]);
  assert.deepEqual(tree!.dialogueTree!.nodes[3]!.choices, []);
  assert.equal("speaker" in tree!.dialogueTree!.nodes[0]!, false);
  assert.equal("tone" in tree!.dialogueTree!.nodes[0]!.choices[0]!, false);
  assert.equal("version" in tree!.dialogueTree!, false);

  // A plain NPC keeps its exact pre-tree shape: no dialogueTree key at all.
  assert.equal("dialogueTree" in plain!, false);
  assert.deepEqual(Object.keys(plain!), [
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
});

test("dialogueTree config accepts the node and choice caps and rejects one over each", () => {
  const nodes = (count: number) =>
    Array.from({ length: count }, (_, nodeIndex) => ({
      id: `n${nodeIndex}`,
      text: `Node ${nodeIndex}.`,
      choices: Array.from({ length: MAX_NPC_DIALOGUE_CHOICES }, (_, choiceIndex) => ({
        id: `c${choiceIndex}`,
        label: `Choice ${choiceIndex}.`,
        next: "n0",
      })),
    }));

  const atCaps = resolveNpcs([treeNpc({ start: "n0", nodes: nodes(MAX_NPC_DIALOGUE_TREE_NODES) })]);
  const npc = atCaps.worlds[0]!.npcs[0]!;
  assert.equal(npc.dialogueTree!.nodes.length, 16);
  assert.ok(npc.dialogueTree!.nodes.every((node) => node.choices.length === 4));
  // Self-referencing and backward choices are cycles, which are allowed.
  assert.deepEqual(npc.dialogueTree!.nodes[0]!.choices.map((choice) => choice.next), ["n0", "n0", "n0", "n0"]);

  rejectTree(
    { start: "n0", nodes: nodes(17) },
    /world-host: npc "guide" dialogueTree\.nodes must contain between 1 and 16 nodes$/,
    "17 nodes",
  );
  const fiveChoices = [
    {
      id: "n0",
      text: "Node.",
      choices: Array.from({ length: 5 }, (_, index) => ({ id: `c${index}`, label: `Choice ${index}.`, next: "n0" })),
    },
  ];
  rejectTree(
    { start: "n0", nodes: fiveChoices },
    /world-host: npc "guide" dialogueTree\.nodes\[0\]\.choices must contain between 0 and 4 choices$/,
    "five choices",
  );
});

test("dialogueTree config enforces node id, text, choice id and label length limits", () => {
  const longId = "a".repeat(MAX_NPC_DIALOGUE_NODE_ID_LENGTH);
  const longText = "t".repeat(MAX_NPC_DIALOGUE_NODE_TEXT_LENGTH);
  const longChoiceId = "c".repeat(MAX_NPC_DIALOGUE_CHOICE_ID_LENGTH);
  const longLabel = "l".repeat(MAX_NPC_DIALOGUE_CHOICE_LABEL_LENGTH);

  const atCaps = resolveNpcs([
    treeNpc({
      start: ` ${longId} `,
      nodes: [
        {
          id: ` ${longId} `,
          text: ` ${longText} `,
          choices: [{ id: ` ${longChoiceId} `, label: ` ${longLabel} `, next: ` ${longId} ` }],
        },
      ],
    }),
  ]);
  const node = atCaps.worlds[0]!.npcs[0]!.dialogueTree!.nodes[0]!;
  assert.equal(node.id, longId);
  assert.equal(node.text.length, MAX_NPC_DIALOGUE_NODE_TEXT_LENGTH);
  assert.equal(node.choices[0]!.id, longChoiceId);
  assert.equal(node.choices[0]!.label.length, MAX_NPC_DIALOGUE_CHOICE_LABEL_LENGTH);
  assert.equal(node.choices[0]!.next, longId);

  const nodeWith = (id: string, text: string, choices: unknown[] = [], start = id) => ({
    start,
    nodes: [{ id, text, choices }],
  });
  rejectTree(
    nodeWith("a".repeat(33), "Text.", [], "a".repeat(33)),
    /world-host: npc "guide" dialogueTree\.nodes\[0\]\.id must be at most 32 characters$/,
    "node id over the cap",
  );
  rejectTree(
    nodeWith("node", "t".repeat(281)),
    /world-host: npc "guide" dialogueTree\.nodes\[0\]\.text must be at most 280 characters$/,
    "node text over the cap",
  );
  rejectTree(
    nodeWith("node", "Text.", [{ id: "c".repeat(33), label: "Label.", next: "node" }]),
    /world-host: npc "guide" dialogueTree\.nodes\[0\]\.choices\[0\]\.id must be at most 32 characters$/,
    "choice id over the cap",
  );
  rejectTree(
    nodeWith("node", "Text.", [{ id: "c", label: "l".repeat(61), next: "node" }]),
    /world-host: npc "guide" dialogueTree\.nodes\[0\]\.choices\[0\]\.label must be at most 60 characters$/,
    "choice label over the cap",
  );
});

test("dialogueTree config rejects empty or malformed nodes, duplicate node ids, and missing or invalid start", () => {
  const node = (overrides: Record<string, unknown> = {}) => ({ id: "a", text: "Node.", ...overrides });

  rejectTree(null, /dialogueTree must be an object when present$/, "null tree");
  rejectTree("tree", /dialogueTree must be an object when present$/, "string tree");
  rejectTree([], /dialogueTree must be an object when present$/, "array tree");
  rejectTree({}, /dialogueTree\.nodes must be an array$/, "missing nodes");
  rejectTree({ start: "a", nodes: "nope" }, /dialogueTree\.nodes must be an array$/, "non-array nodes");
  rejectTree({ start: "a", nodes: [] }, /dialogueTree\.nodes must contain between 1 and 16 nodes$/, "empty nodes");
  rejectTree({ start: "a", nodes: [null] }, /dialogueTree\.nodes\[0\] must be an object$/, "non-object node");
  rejectTree(
    { start: "a", nodes: [node({ id: undefined })] },
    /dialogueTree\.nodes\[0\]\.id must be a non-empty string$/,
    "missing node id",
  );
  rejectTree(
    { start: "a", nodes: [node({ id: "   " })] },
    /dialogueTree\.nodes\[0\]\.id must be a non-empty string$/,
    "blank node id",
  );
  rejectTree(
    { start: "a", nodes: [node({ id: 7 })] },
    /dialogueTree\.nodes\[0\]\.id must be a non-empty string$/,
    "non-string node id",
  );
  rejectTree(
    { start: "a", nodes: [node(), node({ id: " a " })] },
    /dialogueTree node id "a" is duplicated$/,
    "duplicate node ids",
  );
  rejectTree(
    { start: "a", nodes: [node({ text: undefined })] },
    /dialogueTree\.nodes\[0\]\.text must be a non-empty string$/,
    "missing node text",
  );
  rejectTree(
    { start: "a", nodes: [node({ text: "  \n\t " })] },
    /dialogueTree\.nodes\[0\]\.text must be a non-empty string$/,
    "blank node text",
  );
  rejectTree(
    { start: "a", nodes: [node({ text: 7 })] },
    /dialogueTree\.nodes\[0\]\.text must be a non-empty string$/,
    "non-string node text",
  );
  rejectTree({ nodes: [node()] }, /dialogueTree\.start must be a non-empty string$/, "missing start");
  rejectTree({ start: "   ", nodes: [node()] }, /dialogueTree\.start must be a non-empty string$/, "blank start");
  rejectTree({ start: 7, nodes: [node()] }, /dialogueTree\.start must be a non-empty string$/, "non-string start");
  rejectTree(
    { start: "missing", nodes: [node()] },
    /dialogueTree\.start must match an existing node id, got "missing"$/,
    "start does not name a node",
  );
});

test("dialogueTree config rejects malformed choices, duplicate choice ids and next targets that do not exist", () => {
  const tree = (choices: unknown) => ({ start: "a", nodes: [{ id: "a", text: "Node.", choices }] });
  const choice = (overrides: Record<string, unknown> = {}) => ({ id: "ask", label: "Ask.", next: "a", ...overrides });

  rejectTree(tree("yes"), /dialogueTree\.nodes\[0\]\.choices must be an array when present$/, "non-array choices");
  rejectTree(tree([null]), /dialogueTree\.nodes\[0\]\.choices\[0\] must be an object$/, "non-object choice");
  rejectTree(
    tree([choice({ id: undefined })]),
    /dialogueTree\.nodes\[0\]\.choices\[0\]\.id must be a non-empty string$/,
    "missing choice id",
  );
  rejectTree(
    tree([choice({ id: "   " })]),
    /dialogueTree\.nodes\[0\]\.choices\[0\]\.id must be a non-empty string$/,
    "blank choice id",
  );
  rejectTree(
    tree([choice({ id: 7 })]),
    /dialogueTree\.nodes\[0\]\.choices\[0\]\.id must be a non-empty string$/,
    "non-string choice id",
  );
  rejectTree(
    tree([choice(), choice({ id: " ask " })]),
    /dialogueTree\.nodes\[0\] choice id "ask" is duplicated$/,
    "duplicate choice ids in one node",
  );
  rejectTree(
    tree([choice({ label: undefined })]),
    /dialogueTree\.nodes\[0\]\.choices\[0\]\.label must be a non-empty string$/,
    "missing choice label",
  );
  rejectTree(
    tree([choice({ label: "   " })]),
    /dialogueTree\.nodes\[0\]\.choices\[0\]\.label must be a non-empty string$/,
    "blank choice label",
  );
  rejectTree(
    tree([choice({ label: 7 })]),
    /dialogueTree\.nodes\[0\]\.choices\[0\]\.label must be a non-empty string$/,
    "non-string choice label",
  );
  rejectTree(
    tree([choice({ next: undefined })]),
    /dialogueTree\.nodes\[0\]\.choices\[0\]\.next must be a non-empty string$/,
    "missing next",
  );
  rejectTree(
    tree([choice({ next: "   " })]),
    /dialogueTree\.nodes\[0\]\.choices\[0\]\.next must be a non-empty string$/,
    "blank next",
  );
  rejectTree(
    tree([choice({ next: 7 })]),
    /dialogueTree\.nodes\[0\]\.choices\[0\]\.next must be a non-empty string$/,
    "non-string next",
  );
  rejectTree(
    tree([choice({ next: "missing" })]),
    /dialogueTree\.nodes\[0\]\.choices\[0\]\.next must match an existing node id, got "missing"$/,
    "next does not name a node",
  );
});

test("dialogueTree config rejects combining with dialogue or dialogueRules and allows movement, schedule and avatar fields", () => {
  const conflict = /world-host: npc "guide" dialogueTree cannot be combined with dialogue or dialogueRules$/;
  rejectTree(TREE, conflict, "dialogue", { dialogue: ["Hello."] });
  rejectTree(TREE, conflict, "dialogueRules", { dialogueRules: [{ hasItem: "turnip", lines: ["Hello."] }] });
  rejectTree(TREE, conflict, "both", {
    dialogue: ["Hello."],
    dialogueRules: [{ hasItem: "turnip", lines: ["Hello."] }],
  });

  const resolved = resolveNpcs([
    treeNpc(TREE, {
      avatar: "merchant",
      speed: 4,
      loop: false,
      route: [
        { x: 0, z: 0 },
        { x: 1, z: 1 },
      ],
      schedule: [{ from: 0, to: 3600, activity: "tending", route: [{ x: 0, z: 0 }] }],
    }),
  ]);
  const npc = resolved.worlds[0]!.npcs[0]!;
  assert.equal(npc.avatar, "merchant");
  assert.equal(npc.speed, 4);
  assert.equal(npc.loop, false);
  assert.deepEqual(npc.route, [
    { x: 0, z: 0 },
    { x: 1, z: 1 },
  ]);
  assert.deepEqual(npc.schedule, [{ from: 0, to: 3600, activity: "tending", route: [{ x: 0, z: 0 }] }]);
  assert.deepEqual(npc.dialogueTree, TREE);
  assert.deepEqual(npc.dialogue, []);
  assert.deepEqual(npc.dialogueRules, []);
});

// ---------------------------------------------------------------------------
// Runtime: starting, advancing and ending a conversation
// ---------------------------------------------------------------------------

test("tree NPCs are talkable, and a fresh talk starts at the start node with exact result and event shapes", async () => {
  const world = guideWorld([
    treeNpcDefinition(),
    { id: "silent", name: "Silent", kind: "silent", route: [{ ...GUIDE_POSE }] },
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("start", world);
  try {
    const { a, b } = await joinBoth(runtime, clock);
    const views = a.latestInterest().npcs;
    assert.deepEqual(
      views.map((view) => [view.id, view.talkable]),
      [
        ["guide", true],
        ["silent", false],
      ],
    );
    assert.deepEqual(Object.keys(views[0]!), [
      "id",
      "name",
      "kind",
      "avatar",
      "x",
      "z",
      "yaw",
      "speed",
      "talkable",
      "activity",
    ]);

    const at = clock.seconds();
    const outcome = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(outcome), treeResult("greet", GREET.text, GREET_CHOICES, at));
    assert.equal("lineIndex" in (successResultOf(outcome) as Record<string, unknown>), false);

    const expectedTalk = treeEvent(PLAYER_A, "greet", GREET.text, GREET_CHOICES, at);
    const expectedAction = { type: "player:action", data: { from: PLAYER_A, action: "talk", npcId: "guide" } };
    for (const transport of [a, b]) {
      assert.deepEqual(transport.events("npc:talk"), [expectedTalk]);
      assert.deepEqual(transport.events("player:action"), [expectedAction]);
      assert.deepEqual(
        transport.events().map((event) => event.type),
        ["npc:talk", "player:action"],
      );
    }
    assert.deepEqual(Object.keys(a.latestEvent("npc:talk").data), [
      "from",
      "name",
      "npcId",
      "kind",
      "line",
      "nodeId",
      "choices",
      "at",
    ]);
    // Observers receive the same configured line and public choice labels.
    assert.equal(b.latestEvent("npc:talk").data.line, GREET.text);
    assert.deepEqual(b.latestEvent("npc:talk").data.choices, GREET_CHOICES);

    // A silent non-tree NPC is still not talkable and still refuses `talk`.
    assert.deepEqual(failureOf(await talkAs(runtime, "sA", PLAYER_A, "silent", clock)), {
      code: "npc_no_dialogue",
      error: "Silent has nothing to say right now.",
    });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a valid choice advances to its next node, terminal nodes clear the active state, and a fresh talk restarts", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("terminal", treeWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");

    // A no-choice talk restarts at start even while a prompt is active.
    const at0 = clock.seconds();
    assert.deepEqual(successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), treeResult("greet", GREET.text, GREET_CHOICES, at0));
    clock.advance(250);
    const at1 = clock.seconds();
    assert.deepEqual(successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), treeResult("greet", GREET.text, GREET_CHOICES, at1));

    // A configured reply advances to the choice's `next` node.
    clock.advance(250);
    const at2 = clock.seconds();
    assert.deepEqual(
      successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "ask", clock)),
      treeResult("garden", GARDEN.text, GARDEN_CHOICES, at2),
    );

    // Another choice from the new node returns to the start node.
    clock.advance(250);
    const at3 = clock.seconds();
    assert.deepEqual(
      successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "back", clock)),
      treeResult("greet", GREET.text, GREET_CHOICES, at3),
    );

    // A terminal node has an empty choices array and clears the active state.
    clock.advance(250);
    const at4 = clock.seconds();
    const terminal = await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "bye", clock);
    assert.deepEqual(successResultOf(terminal), treeResult("farewell", FAREWELL.text, [], at4));
    assert.deepEqual(a.latestEvent("npc:talk").data.choices, []);
    assert.equal(a.latestEvent("npc:talk").data.nodeId, "farewell");
    assert.equal(a.countEvents("npc:talk"), 5);
    assert.equal(a.countEvents("player:action"), 5);

    // After a terminal node, replies from any earlier node are refused without
    // broadcasting, even inside what would have been the cooldown window.
    for (const stale of ["ask", "back", "bye"]) {
      assert.deepEqual(
        failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", stale, clock)),
        UNKNOWN_CHOICE,
        `stale choice ${stale}`,
      );
    }
    assert.equal(a.countEvents("npc:talk"), 5);
    assert.equal(a.countEvents("player:action"), 5);

    // A fresh no-choice talk restarts at start rather than resuming the old node.
    clock.advance(250);
    const at5 = clock.seconds();
    assert.deepEqual(successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), treeResult("greet", GREET.text, GREET_CHOICES, at5));
    assert.deepEqual(
      a.events("npc:talk").map((event) => event.data.nodeId),
      ["greet", "greet", "garden", "greet", "farewell", "greet"],
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("replies are validated before the cooldown: missing, unknown, stale and malformed choiceIds are refused without changing node state", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("choices", treeWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");

    // No active node yet: no configured reply is available.
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "ask", clock)), UNKNOWN_CHOICE);
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "back", clock)), UNKNOWN_CHOICE);
    // Non-string and empty choice ids are refused the same way.
    for (const bad of [7, true, {}, ["ask"], "", "   "]) {
      assert.deepEqual(
        failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", bad, clock)),
        UNKNOWN_CHOICE,
        `choiceId ${JSON.stringify(bad)}`,
      );
    }
    assert.equal(a.countEvents("npc:talk"), 0);
    assert.equal(a.countEvents("player:action"), 0);

    const at0 = clock.seconds();
    assert.deepEqual(successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), treeResult("greet", GREET.text, GREET_CHOICES, at0));

    // Unknown, malformed and empty ids are refused as unknown_dialogue_choice
    // even within the cooldown window; they must not consume the cooldown.
    for (const bad of ["nope", "garden", 7, "", "   "]) {
      assert.deepEqual(
        failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", bad, clock)),
        UNKNOWN_CHOICE,
        `unknown choice ${JSON.stringify(bad)}`,
      );
    }
    assert.equal(a.countEvents("npc:talk"), 1);

    // A valid choice inside the cooldown is rate-limited and does not advance.
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "ask", clock)), RATE_LIMITED);
    assert.equal(a.countEvents("npc:talk"), 1);

    // 250ms after the last success the same choice advances from the still-active
    // greet node, proving the rejected presses changed no node state or cooldown.
    clock.advance(250);
    const at1 = clock.seconds();
    assert.deepEqual(
      successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "ask", clock)),
      treeResult("garden", GARDEN.text, GARDEN_CHOICES, at1),
    );

    // `choiceId: null` counts as absent and restarts at start from a live node.
    clock.advance(250);
    const at2 = clock.seconds();
    assert.deepEqual(
      successResultOf(await talkPayloadAs(runtime, "sA", PLAYER_A, { npcId: "guide", choiceId: null }, clock)),
      treeResult("greet", GREET.text, GREET_CHOICES, at2),
    );

    // Client-supplied node ids are ignored: only a configured choice on the
    // current node selects the next node, and a no-choice talk still restarts.
    clock.advance(250);
    const at3 = clock.seconds();
    assert.deepEqual(
      successResultOf(
        await talkPayloadAs(runtime, "sA", PLAYER_A, { npcId: "guide", choiceId: "ask", nodeId: "farewell" }, clock),
      ),
      treeResult("garden", GARDEN.text, GARDEN_CHOICES, at3),
    );
    clock.advance(250);
    const at4 = clock.seconds();
    assert.deepEqual(
      successResultOf(await talkPayloadAs(runtime, "sA", PLAYER_A, { npcId: "guide", nodeId: "farewell" }, clock)),
      treeResult("greet", GREET.text, GREET_CHOICES, at4),
    );
    assert.deepEqual(
      a.events("npc:talk").map((event) => event.data.nodeId),
      ["greet", "garden", "greet", "garden", "greet"],
    );
    assert.equal(a.countEvents("player:action"), 5);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("active dialogue nodes are tracked per NPC so two trees do not overwrite each other", async () => {
  const oracle = treeNpcDefinition({ id: "oracle", name: "Oracle", kind: "oracle", dialogueTree: ORACLE_TREE });
  const { runtime, dataDir, clock } = await makeRuntime("per-npc", guideWorld([treeNpcDefinition(), oracle]));
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");

    const at0 = clock.seconds();
    assert.deepEqual(successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), treeResult("greet", GREET.text, GREET_CHOICES, at0));

    clock.advance(250);
    const at1 = clock.seconds();
    assert.deepEqual(successResultOf(await talkAs(runtime, "sA", PLAYER_A, "oracle", clock)), {
      npcId: "oracle",
      name: "Oracle",
      kind: "oracle",
      line: ORACLE_TREE.nodes[0]!.text,
      nodeId: "o-start",
      choices: [{ id: "o-next", label: "Continue." }],
      at: at1,
    });

    // The oracle reaches its terminal node while the guide's `greet` stays active.
    clock.advance(250);
    const at2 = clock.seconds();
    assert.deepEqual(successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "oracle", "o-next", clock)), {
      npcId: "oracle",
      name: "Oracle",
      kind: "oracle",
      line: ORACLE_TREE.nodes[1]!.text,
      nodeId: "o-end",
      choices: [],
      at: at2,
    });
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "oracle", "o-next", clock)), UNKNOWN_CHOICE);

    // The guide's own active node and replies are unaffected by the oracle.
    clock.advance(250);
    const at3 = clock.seconds();
    assert.deepEqual(
      successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "ask", clock)),
      treeResult("garden", GARDEN.text, GARDEN_CHOICES, at3),
    );
    clock.advance(250);
    const at4 = clock.seconds();
    assert.deepEqual(
      successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "back", clock)),
      treeResult("greet", GREET.text, GREET_CHOICES, at4),
    );

    assert.deepEqual(
      a.events("npc:talk").map((event) => [event.data.npcId, event.data.nodeId]),
      [
        ["guide", "greet"],
        ["oracle", "o-start"],
        ["oracle", "o-end"],
        ["guide", "garden"],
        ["guide", "greet"],
      ],
    );
    assert.equal(a.countEvents("player:action"), 5);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("cooldown blocks a choice without advancing the node and accepts it exactly 250ms later", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("cooldown", treeWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");

    const at0 = clock.seconds();
    assert.deepEqual(successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), treeResult("greet", GREET.text, GREET_CHOICES, at0));
    assert.equal(a.countEvents("npc:talk"), 1);

    // 249ms: the reply is valid but rate-limited, so the node and cooldown stay put.
    clock.advance(249);
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "ask", clock)), RATE_LIMITED);
    assert.equal(a.countEvents("npc:talk"), 1);
    assert.equal(a.countEvents("player:action"), 1);

    // 1ms later the same reply is accepted and lands on `garden`, not a later node.
    clock.advance(1);
    const at1 = clock.seconds();
    assert.deepEqual(
      successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "ask", clock)),
      treeResult("garden", GARDEN.text, GARDEN_CHOICES, at1),
    );
    assert.equal(a.countEvents("npc:talk"), 2);
    assert.equal(a.countEvents("player:action"), 2);

    // The shared cooldown also covers no-choice restart talks.
    assert.deepEqual(failureOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), RATE_LIMITED);
    clock.advance(250);
    const at2 = clock.seconds();
    assert.deepEqual(successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), treeResult("greet", GREET.text, GREET_CHOICES, at2));
    assert.equal(a.countEvents("npc:talk"), 3);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("active nodes are per-player: observers see the same line and choices while their own talk starts at start", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("players", treeWorld());
  try {
    const { a, b } = await joinBoth(runtime, clock);

    const at0 = clock.seconds();
    assert.deepEqual(successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), treeResult("greet", GREET.text, GREET_CHOICES, at0));

    // A moves to `garden`...
    clock.advance(250);
    const at1 = clock.seconds();
    assert.deepEqual(
      successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "ask", clock)),
      treeResult("garden", GARDEN.text, GARDEN_CHOICES, at1),
    );

    // ...while Bob's own no-choice talk starts at `greet`, not at A's active node.
    clock.advance(250);
    const at2 = clock.seconds();
    assert.deepEqual(successResultOf(await talkAs(runtime, "sB", PLAYER_B, "guide", clock)), treeResult("greet", GREET.text, GREET_CHOICES, at2));

    // Each player's node advances independently afterwards.
    clock.advance(250);
    const at3 = clock.seconds();
    assert.deepEqual(
      successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "back", clock)),
      treeResult("greet", GREET.text, GREET_CHOICES, at3),
    );
    assert.deepEqual(
      successResultOf(await talkChoiceAs(runtime, "sB", PLAYER_B, "guide", "ask", clock)),
      treeResult("garden", GARDEN.text, GARDEN_CHOICES, at3),
    );

    // Both clients observe every talk with identical line/choices/node metadata.
    assert.deepEqual(a.events("npc:talk"), b.events("npc:talk"));
    assert.deepEqual(
      a.events("npc:talk").map((event) => [event.data.from, event.data.nodeId]),
      [
        [PLAYER_A, "greet"],
        [PLAYER_A, "garden"],
        [PLAYER_B, "greet"],
        [PLAYER_A, "greet"],
        [PLAYER_B, "garden"],
      ],
    );
    assert.deepEqual(
      a.events("npc:talk").map((event) => event.data.line),
      [GREET.text, GARDEN.text, GREET.text, GREET.text, GARDEN.text],
    );
    assert.deepEqual(
      a.events("npc:talk").map((event) => event.data.choices),
      [GREET_CHOICES, GARDEN_CHOICES, GREET_CHOICES, GREET_CHOICES, GARDEN_CHOICES],
    );
    assert.deepEqual(a.events("player:action"), b.events("player:action"));
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("mute, range and unknown-NPC checks still apply to choice presses and leave the active node intact", async () => {
  let muted = false;
  const moderation: RuntimeModeration = {
    isBanned: () => false,
    isMuted: (pubkey) => muted && pubkey === PLAYER_A,
  };
  const { runtime, dataDir, clock } = await makeRuntime("gates", treeWorld(), { moderation });
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");

    const at0 = clock.seconds();
    assert.deepEqual(successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), treeResult("greet", GREET.text, GREET_CHOICES, at0));

    // A muted choice press is refused without changing node state or cooldown.
    muted = true;
    clock.advance(250);
    const at1 = clock.seconds();
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "ask", clock)), {
      code: "muted",
      error: "You are muted by a host moderator.",
    });
    assert.equal(a.countEvents("npc:talk"), 1);
    assert.equal(a.countEvents("player:action"), 1);

    // Same timestamp, unmuted: the mute rejection consumed nothing, and the
    // still-active `greet` node accepts the reply.
    muted = false;
    assert.deepEqual(
      successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "ask", clock)),
      treeResult("garden", GARDEN.text, GARDEN_CHOICES, at1),
    );

    // A too-far choice press is refused without changing node state or cooldown.
    clock.advance(250);
    const at2 = clock.seconds();
    const player = runtime.state.players[PLAYER_A]!;
    player.x = GUIDE_POSE.x + NPC_TALK_RANGE + 1;
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "back", clock)), {
      code: "too_far",
      error: "Guide is too far away to talk to.",
    });
    assert.equal(a.countEvents("npc:talk"), 2);
    assert.equal(a.countEvents("player:action"), 2);

    // An unknown NPC is still unknown_npc when a choiceId is supplied.
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "nobody", "back", clock)), {
      code: "unknown_npc",
      error: "That NPC is not here.",
    });
    assert.equal(a.countEvents("npc:talk"), 2);

    // Back in range at the same timestamp: the failed presses changed nothing.
    player.x = GUIDE_SPAWN.x;
    assert.deepEqual(
      successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "back", clock)),
      treeResult("greet", GREET.text, GREET_CHOICES, at2),
    );
    assert.equal(a.countEvents("npc:talk"), 3);
    assert.deepEqual(
      a.events("npc:talk").map((event) => event.data.nodeId),
      ["greet", "garden", "greet"],
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("reconnect resets the active node in a fresh session", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("reconnect", treeWorld());
  try {
    const first = new MockTransport();
    await join(runtime, "sA", first, PLAYER_A_KEYS, clock, "Ada");
    const at0 = clock.seconds();
    assert.deepEqual(successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), treeResult("greet", GREET.text, GREET_CHOICES, at0));
    clock.advance(250);
    const at1 = clock.seconds();
    assert.deepEqual(
      successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "ask", clock)),
      treeResult("garden", GARDEN.text, GARDEN_CHOICES, at1),
    );
    assert.equal(first.countEvents("npc:talk"), 2);

    await runtime.leaveSession("sA");
    const fresh = new MockTransport();
    await join(runtime, "sA-restarted", fresh, PLAYER_A_KEYS, clock, "Ada");

    // The old `garden` node is gone: its reply is refused and no active node is
    // carried over.
    assert.deepEqual(failureOf(await talkChoiceAs(runtime, "sA-restarted", PLAYER_A, "guide", "back", clock)), UNKNOWN_CHOICE);
    assert.equal(fresh.countEvents("npc:talk"), 0);

    // The fresh session also has no cooldown carried over: a no-choice talk at
    // the same timestamp succeeds and starts at the start node.
    assert.deepEqual(successResultOf(await talkAs(runtime, "sA-restarted", PLAYER_A, "guide", clock)), treeResult("greet", GREET.text, GREET_CHOICES, at1));
    clock.advance(250);
    const at2 = clock.seconds();
    assert.deepEqual(
      successResultOf(await talkChoiceAs(runtime, "sA-restarted", PLAYER_A, "guide", "ask", clock)),
      treeResult("garden", GARDEN.text, GARDEN_CHOICES, at2),
    );

    // The old transport no longer receives broadcasts; the new one does.
    assert.equal(first.countEvents("npc:talk"), 2);
    assert.equal(fresh.countEvents("npc:talk"), 2);
    assert.deepEqual(fresh.events("npc:talk").map((event) => event.data.from), [PLAYER_A, PLAYER_A]);
    assert.deepEqual(fresh.events("npc:talk").map((event) => event.data.nodeId), ["greet", "garden"]);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("cyclic dialogue trees can loop through the same nodes repeatedly", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("cycle", treeWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");

    const at0 = clock.seconds();
    assert.deepEqual(successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), treeResult("greet", GREET.text, GREET_CHOICES, at0));
    const steps = [
      { choice: "ask", nodeId: "garden", line: GARDEN.text, choices: GARDEN_CHOICES },
      { choice: "back", nodeId: "greet", line: GREET.text, choices: GREET_CHOICES },
      { choice: "ask", nodeId: "garden", line: GARDEN.text, choices: GARDEN_CHOICES },
      { choice: "back", nodeId: "greet", line: GREET.text, choices: GREET_CHOICES },
      { choice: "ask", nodeId: "garden", line: GARDEN.text, choices: GARDEN_CHOICES },
    ];
    for (const step of steps) {
      clock.advance(250);
      const at = clock.seconds();
      assert.deepEqual(
        successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", step.choice, clock)),
        treeResult(step.nodeId, step.line, step.choices, at),
        `choice ${step.choice} should advance to ${step.nodeId}`,
      );
    }
    assert.deepEqual(
      a.events("npc:talk").map((event) => event.data.nodeId),
      ["greet", "garden", "greet", "garden", "greet", "garden"],
    );
    assert.equal(a.countEvents("player:action"), 6);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("plain dialogue NPCs keep their cursor, result and event shape and ignore choiceId", async () => {
  const world = guideWorld([plainNpc(), treeNpcDefinition()]);
  const { runtime, dataDir, clock } = await makeRuntime("plain", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");

    const plainResult = (line: string, lineIndex: number, at: number) => ({
      npcId: "plain",
      name: "Plain",
      kind: "guide",
      line,
      lineIndex,
      at,
    });
    const plainEvent = (line: string, lineIndex: number, at: number) => ({
      type: "npc:talk",
      data: { from: PLAYER_A, name: "Plain", npcId: "plain", kind: "guide", line, lineIndex, at },
    });

    // Plain talk: exact legacy result and event, with no tree-only fields.
    const at0 = clock.seconds();
    const first = await talkAs(runtime, "sA", PLAYER_A, "plain", clock);
    assert.deepEqual(successResultOf(first), plainResult("PLAIN-0", 0, at0));
    assert.equal("choices" in (successResultOf(first) as Record<string, unknown>), false);
    assert.equal("nodeId" in (successResultOf(first) as Record<string, unknown>), false);
    assert.deepEqual(a.latestEvent("npc:talk"), plainEvent("PLAIN-0", 0, at0));
    assert.deepEqual(Object.keys(a.latestEvent("npc:talk").data), [
      "from",
      "name",
      "npcId",
      "kind",
      "line",
      "lineIndex",
      "at",
    ]);
    assert.equal("choices" in a.latestEvent("npc:talk").data, false);
    assert.equal("nodeId" in a.latestEvent("npc:talk").data, false);

    // A choiceId on a plain NPC is ignored like any other extra payload field:
    // the line cursor still advances to the next line and the event keeps its shape.
    clock.advance(250);
    const at1 = clock.seconds();
    const second = await talkChoiceAs(runtime, "sA", PLAYER_A, "plain", "ask", clock);
    assert.deepEqual(successResultOf(second), plainResult("PLAIN-1", 1, at1));
    assert.deepEqual(a.latestEvent("npc:talk"), plainEvent("PLAIN-1", 1, at1));
    assert.equal("choices" in a.latestEvent("npc:talk").data, false);
    assert.equal("nodeId" in a.latestEvent("npc:talk").data, false);

    // Talking to the tree NPC in between does not disturb the plain NPC's cursor.
    clock.advance(250);
    const at2 = clock.seconds();
    assert.deepEqual(successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), treeResult("greet", GREET.text, GREET_CHOICES, at2));
    assert.equal("lineIndex" in a.latestEvent("npc:talk").data, false);

    // A non-string choiceId is ignored on plain NPCs too, and the line script wraps.
    clock.advance(250);
    const at3 = clock.seconds();
    const third = await talkPayloadAs(runtime, "sA", PLAYER_A, { npcId: "plain", choiceId: 7 }, clock);
    assert.deepEqual(successResultOf(third), plainResult("PLAIN-0", 0, at3));
    assert.deepEqual(a.latestEvent("npc:talk"), plainEvent("PLAIN-0", 0, at3));

    assert.deepEqual(
      a.events("npc:talk").map((event) => [event.data.npcId, event.data.line, event.data.lineIndex]),
      [
        ["plain", "PLAIN-0", 0],
        ["plain", "PLAIN-1", 1],
        ["guide", GREET.text, undefined],
        ["plain", "PLAIN-0", 0],
      ],
    );
    assert.equal(a.countEvents("player:action"), 4);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Persistence and manifest boundaries
// ---------------------------------------------------------------------------

test("dialogue-tree state and node metadata stay out of WorldSave, exports and the signed manifest", async () => {
  const { runtime, dataDir, clock } = await makeRuntime("persist", treeWorld());
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const at0 = clock.seconds();
    assert.deepEqual(successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)), treeResult("greet", GREET.text, GREET_CHOICES, at0));
    clock.advance(250);
    const at1 = clock.seconds();
    assert.deepEqual(
      successResultOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "ask", clock)),
      treeResult("garden", GARDEN.text, GARDEN_CHOICES, at1),
    );
    assert.equal(a.countEvents("npc:talk"), 2);

    // Ephemeral session state lives on the session only, not in the save or player.
    assert.equal("npcDialogueNodes" in runtime.state, false);
    assert.equal("dialogueTree" in runtime.state, false);
    assert.equal("npcDialogueNodes" in runtime.state.players[PLAYER_A]!, false);
    assert.equal("dialogueTree" in runtime.state.players[PLAYER_A]!, false);

    await runtime.flush();
    const raw = await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8");
    const saved = JSON.parse(raw) as Record<string, unknown>;
    assert.equal("npcs" in saved, false);
    assert.equal("dialogueTree" in saved, false);
    assert.equal("npcDialogueNodes" in saved, false);
    assert.equal("lastTalkAt" in saved, false);
    assert.equal(raw.includes("TREE_MARKER"), false, "dialogue tree text and labels must not be persisted");
    assert.equal(raw.includes("dialogueTree"), false);
    assert.equal(raw.includes("npcDialogueNodes"), false);

    // Player exports carry portable soft state only; tree metadata never leaks in.
    const exported = JSON.stringify(runtime.createPlayerExport(PLAYER_A));
    assert.equal(exported.includes("TREE_MARKER"), false, "dialogue tree metadata must not be exported");
    assert.equal(exported.includes("dialogueTree"), false);
    assert.equal(exported.includes("npcDialogueNodes"), false);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }

  // The signed manifest payload is identical with or without NPC dialogue
  // trees: trees are host config, not signed gameplay metadata. (BIP-340
  // signing uses fresh auxiliary randomness, so only the signature bytes vary.)
  const treeConfig = resolveConfig("/tmp/creaton-npc-dialogue-trees-manifest-unused", [treeWorld()]);
  const plainConfig = resolveConfig("/tmp/creaton-npc-dialogue-trees-manifest-unused", [guideWorld([plainNpc()])]);
  const treeManifest = manifestForWorld(treeConfig, treeConfig.worlds[0]!, 1_700_000_000);
  const plainManifest = manifestForWorld(plainConfig, plainConfig.worlds[0]!, 1_700_000_000);
  const { signature: treeSignature, ...treePayload } = treeManifest;
  const { signature: plainSignature, ...plainPayload } = plainManifest;
  assert.match(treeSignature, /^[0-9a-f]{128}$/);
  assert.match(plainSignature, /^[0-9a-f]{128}$/);
  assert.deepEqual(treePayload, plainPayload);
  assert.equal(JSON.stringify(treeManifest).includes("dialogueTree"), false);
  assert.equal(JSON.stringify(treeManifest).includes("TREE_MARKER"), false);
});
