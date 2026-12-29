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
import { findNearestTalkableNpc, NPC_TALK_RANGE } from "@creaton/game-play";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  DEFAULT_GARDEN_PLOTS,
  DEFAULT_NPC_AVATAR,
  SUPPORTED_NPC_AVATARS,
  resolveHostConfig,
  type NpcAvatar,
  type NpcDefinition,
  type ResolvedNpcDefinition,
  type WorldDefinition,
  type WorldHostConfig,
} from "@creaton/game-mmorpg";
import {
  manifestForWorld,
  WorldRuntime,
  type InterestPayload,
  type SessionTransport,
} from "@creaton/game-mmorpg";

const HOST_KEYS = serverKeypairFromHex("44".repeat(32));
const PLAYER_A_KEYS = serverKeypairFromHex("11".repeat(32));
const PLAYER_B_KEYS = serverKeypairFromHex("22".repeat(32));
const PLAYER_A = PLAYER_A_KEYS.pubkey;
const RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  interest: { enterRadius: 100, exitRadius: 110, cellSize: 20 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};
const START_MS = 1_700_000_000_000;

interface Clock {
  nowMs: number;
  advance(ms: number): void;
  seconds(): number;
}

function makeClock(): Clock {
  return {
    nowMs: START_MS,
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
}

function resolveConfig(dataDir: string, worlds: WorldDefinition[]) {
  return resolveHostConfig({
    serverId: "npc-avatars-runtime",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-avatars-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds,
  });
}

function worldWithNpcs(npcs: unknown): WorldDefinition {
  return { worldId: "plaza", name: "Plaza", kind: "plaza", npcs: npcs as NpcDefinition[] };
}

async function readExampleWorlds(): Promise<WorldDefinition[]> {
  const raw = JSON.parse(
    await readFile(new URL("../examples/local.json", import.meta.url), "utf8"),
  ) as Partial<WorldHostConfig>;
  assert.ok(Array.isArray(raw.worlds));
  return raw.worlds;
}

async function openRuntime(dataDir: string, world: WorldDefinition, now?: () => number): Promise<WorldRuntime> {
  const config = resolveConfig(dataDir, [world]);
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld);
  return WorldRuntime.create({
    world: resolvedWorld,
    config,
    manifest,
    ...(now === undefined ? {} : { now }),
  });
}

async function makeRuntime(label: string, world: WorldDefinition) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-avatars-${label}-`));
  const runtime = await openRuntime(dataDir, world);
  return { runtime, dataDir };
}

let authCounter = 0;

async function join(
  runtime: WorldRuntime,
  sessionId: string,
  transport: SessionTransport,
  keys: ServerKeypair,
  name: string,
  nowSeconds: number,
): Promise<void> {
  authCounter += 1;
  const now = Math.floor(nowSeconds);
  const auth = createPlayerSessionProofEvent(
    {
      purpose: "join",
      playerPubkey: keys.pubkey,
      serverId: runtime.config.serverId,
      worldId: runtime.world.worldId,
      shardId: runtime.world.shardId,
      nonce: `npc-avatar-auth-${authCounter}`,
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

function talkAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  npcId: string,
  clock: Clock,
) {
  commandCounter += 1;
  const command: CommandEnvelope = {
    protocolVersion: "creaton-game-world/0.1",
    commandId: `npc-avatar-cmd-${commandCounter}`,
    playerPubkey,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type: "talk",
    payload: { npcId },
    issuedAt: Math.floor(clock.nowMs / 1000),
  };
  return runtime.handleCommand(sessionId, command);
}

function successResultOf(result: Awaited<ReturnType<typeof talkAs>>): any {
  if (!result.ok) throw new Error(`expected a successful command, got ${JSON.stringify(result)}`);
  return result.result;
}

function failureOf(result: Awaited<ReturnType<typeof talkAs>>): { code?: string; error: string } {
  if (result.ok) throw new Error(`expected a failed command, got ${JSON.stringify(result)}`);
  return { code: result.code, error: result.error };
}

/** Wren (id `guide`) definition, unchanged apart from her village name and the resolved default avatar. */
const EXPECTED_GUIDE: ResolvedNpcDefinition = {
  id: "guide",
  name: "Wren",
  kind: "guide",
  avatar: "wren",
  route: [
    { x: -10, z: -8 },
    { x: -10, z: 8 },
    { x: -2, z: 8 },
    { x: -2, z: 0 },
    { x: -10, z: 0 },
  ],
  speed: 1.4,
  loop: true,
  dialogue: [
    "Welcome to Larkspur Hollow, neighbour. Mind the step—the lane's older than it looks.",
    "The Garden gate is just north of the plaza. Whatever you grow there goes straight into your pocket.",
    "I'll be walking my rounds, so wave if you need a hand finding your way.",
  ],
  dialogueRules: [
    { maxEnergy: 10, lines: ["You look worn through. Sit a spell on the bench—the beds will keep."] },
    { hasItem: "turnip", minCount: 1, lines: ["Now that's a fine turnip. Bram will be glad to see it on the welcome table."] },
    { activity: "patrolling", lines: ["Just making my rounds. The lantern posts could use a little company."] },
  ],
  schedule: [
    { from: 0, to: 30, activity: "greeting", route: [{ x: -2, z: 0 }] },
    {
      from: 30,
      to: 90,
      activity: "patrolling",
      route: [
        { x: -10, z: -8 },
        { x: -10, z: 8 },
        { x: -2, z: 8 },
        { x: -2, z: 0 },
        { x: -10, z: 0 },
      ],
    },
  ],
};

const EXPECTED_MOSS: ResolvedNpcDefinition = {
  id: "moss",
  name: "Moss",
  kind: "gardener",
  avatar: "gardener",
  route: [{ x: 6.5, z: 6.0 }],
  speed: 1.2,
  loop: true,
  dialogue: [
    "Morning to you. The beds are still waking up—give them a day or two.",
    "Water's the whole trick. Well, water and showing up.",
  ],
  dialogueRules: [
    { hasItem: "carrot", minCount: 1, lines: ["Carrots! Pull one of those and the whole lane will smell supper coming."] },
  ],
  schedule: [{ from: 0, to: 86400, activity: "tending", route: [{ x: 6.5, z: 6.0 }] }],
};

const EXPECTED_PIP: ResolvedNpcDefinition = {
  id: "pip",
  name: "Pip",
  kind: "merchant",
  avatar: "merchant",
  route: [{ x: 11.5, z: 1.5 }],
  speed: 1.2,
  loop: true,
  dialogue: [
    "Seeds, tools, fair trades—Pip's stall is open from first light till the lanterns are lit.",
    "If it grows in this valley, I've probably got a packet of it. No coin? Bring me a turnip and we'll come to an arrangement.",
  ],
  dialogueRules: [
    { hasItem: "turnip", minCount: 1, lines: ["A turnip with shoulders! I'll trade you a carrot for it, straight up."] },
    { hasItem: "tomato", minCount: 1, lines: ["Now that's a tomato. You grew this yourself? I'd say you've a feel for the soil."] },
  ],
  trades: [
    ...(
      [
        ["turnip", "Turnip", 4],
        ["potato", "Potato", 6],
        ["cucumber", "Cucumber", 8],
        ["strawberry", "Strawberry", 12],
        ["cabbage", "Cabbage", 14],
        ["tomato", "Tomato", 10],
        ["corn", "Corn", 14],
        ["onion", "Onion", 8],
        ["pineapple", "Pineapple", 30],
        ["pumpkin", "Pumpkin", 18],
        ["eggplant", "Eggplant", 10],
        ["carrot", "Carrot", 6],
        ["sweet-potato", "Sweet Potato", 10],
        ["spinach", "Spinach", 5],
        ["green-pepper", "Green Pepper", 8],
      ] as const
    ).map(([id, name, price]) => ({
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
  ],
  schedule: [{ from: 0, to: 86400, activity: "trading", route: [{ x: 11.5, z: 1.5 }] }],
};

const EXPECTED_BRAM: ResolvedNpcDefinition = {
  id: "bram",
  name: "Bram",
  kind: "elder",
  avatar: "wren",
  route: [{ x: 3.5, z: 1.5 }],
  speed: 1.4,
  loop: true,
  dialogue: [],
  dialogueRules: [],
  schedule: [],
  dialogueTree: {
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
      {
        id: "accepted",
        text: "That's the spirit. A turnip from your own ground, mind—no need to make it fancy.",
        choices: [],
      },
      {
        id: "thanks",
        text: "Now that's a welcome if ever I saw one. Take these carrots for your supper, and my old hoe for your rows. She's seen better days, but she'll mind you.",
        choices: [],
      },
      {
        id: "farewell",
        text: "Mind the lantern on your way out. The lane looks kindly on folk who stop to say hello.",
        choices: [],
      },
    ],
  },
  quests: [
    {
      id: "turnip-errand",
      title: "A turnip for the welcome table",
      need: { items: [{ item: "turnip", count: 1 }] },
      reward: { items: { carrot: 2 }, energy: null, tools: ["hoe"] },
      repeatable: true,
      timeLimitSeconds: null,
    },
  ],
};

/** Needs-driven Tilly, with default `dialogueRules`/`schedule` arrays and resolved utility fields. */
const EXPECTED_TILLY: ResolvedNpcDefinition = {
  id: "tilly",
  name: "Tilly",
  kind: "gardener",
  avatar: "gardener",
  route: [{ x: -4.5, z: 1.5 }],
  speed: 1.4,
  loop: false,
  dialogue: ["The garden keeps its own hours. I just try to keep up."],
  dialogueRules: [
    { activity: "tending", lines: ["These beds are coming along nicely. You've a good hand with them."] },
    { activity: "resting", lines: ["Just letting my knees catch up with my morning. The weeds will wait."] },
    { activity: "strolling", lines: ["A little walk to stretch my legs. The beans are already pulling at their stakes."] },
  ],
  schedule: [],
  needs: [
    { id: "work", start: 0, max: 100, growthPerSecond: 0.5, weight: 1 },
    { id: "rest", start: 20, max: 100, growthPerSecond: 0.8, weight: 1 },
  ],
  activities: [
    {
      id: "tend",
      activity: "tending",
      route: [{ x: -4.5, z: 1.5 }],
      utility: 0.5,
      weatherUtility: { rain: -10, heat: -2 },
      timeOfDayUtility: { night: -6 },
      playerUtility: { radius: 4, near: 6, alone: 0 },
      satisfies: "work",
      relief: 30,
      durationSeconds: 10,
    },
    {
      id: "rest",
      activity: "resting",
      route: [{ x: 2.5, z: 6.5 }],
      utility: 0,
      weatherUtility: { rain: 12, heat: 2 },
      timeOfDayUtility: { night: 12 },
      playerUtility: { radius: 5, near: -12, alone: 0 },
      satisfies: "rest",
      relief: 30,
      durationSeconds: 8,
    },
    {
      id: "stroll",
      activity: "strolling",
      route: [
        { x: -8, z: -2 },
        { x: -8, z: 2 },
        { x: -4, z: 2 },
      ],
      utility: 5.5,
      weatherUtility: { rain: -12, heat: -3 },
      timeOfDayUtility: { night: -8 },
      playerUtility: null,
      satisfies: null,
      relief: 0,
      durationSeconds: 12,
    },
  ],
};

/** The demo Garden's four appended animal actors, in config order. */
const DEMO_ANIMAL_IDS = ["biscuit", "nutmeg", "clover", "poppy"] as const;
const DEMO_HUMAN_NPC_IDS = ["guide", "moss", "pip", "bram", "tilly"] as const;

const DEMO_ANIMAL_LINES = [
  "Biscuit's tail thumps the yard dust, twice, then a third time for luck.",
  "Biscuit sits, hopeful and very serious, and stares at your pocket.",
  "A cold nose bumps your hand, then sniffs every pocket in turn. No biscuit? He forgives you.",
  "Biscuit flops in the sun beside the farmhouse step, one ear up for footsteps.",
  "He trots a proud little circle around your boots, then waits to see where you're headed.",
  "Biscuit's ears lift at the sound of your voice, and his whole back end wags.",
];

const EXPECTED_BISCUIT: ResolvedNpcDefinition = {
  id: "biscuit",
  name: "Biscuit",
  kind: "animal",
  avatar: "dog",
  route: [
    { x: -11, z: -16 },
    { x: -6, z: -16 },
    { x: -6, z: -12 },
    { x: -11, z: -12 },
  ],
  speed: 1.2,
  loop: true,
  dialogue: DEMO_ANIMAL_LINES,
  dialogueRules: [],
  schedule: [],
};

const EXPECTED_NUTMEG: ResolvedNpcDefinition = {
  id: "nutmeg",
  name: "Nutmeg",
  kind: "animal",
  avatar: "hen",
  route: [
    { x: -16, z: -11 },
    { x: -11, z: -11 },
    { x: -11, z: -9 },
    { x: -16, z: -9 },
  ],
  speed: 0.7,
  loop: true,
  dialogue: [],
  dialogueRules: [],
  schedule: [],
};

const EXPECTED_CLOVER: ResolvedNpcDefinition = {
  id: "clover",
  name: "Clover",
  kind: "animal",
  avatar: "cow",
  route: [
    { x: 12, z: -10 },
    { x: 17, z: -10 },
    { x: 17, z: -7 },
    { x: 12, z: -7 },
  ],
  speed: 0.9,
  loop: true,
  dialogue: [],
  dialogueRules: [],
  schedule: [],
};

const EXPECTED_POPPY: ResolvedNpcDefinition = {
  id: "poppy",
  name: "Poppy",
  kind: "animal",
  avatar: "sheep",
  route: [
    { x: 13, z: 2 },
    { x: 17, z: 2 },
    { x: 17, z: 6 },
    { x: 13, z: 6 },
  ],
  speed: 0.8,
  loop: true,
  dialogue: [],
  dialogueRules: [],
  schedule: [],
};

/** Expected demo NPC ids for one world: Plaza stays human-only; Garden appends the four animals. */
function demoNpcIds(worldId: string): string[] {
  return worldId === "garden" ? [...DEMO_HUMAN_NPC_IDS, ...DEMO_ANIMAL_IDS] : [...DEMO_HUMAN_NPC_IDS];
}

/** Expected resolved demo NPCs for one world. */
function demoNpcs(worldId: string): ResolvedNpcDefinition[] {
  const humans = [EXPECTED_GUIDE, EXPECTED_MOSS, EXPECTED_PIP, EXPECTED_BRAM, EXPECTED_TILLY];
  return worldId === "garden"
    ? [...humans, EXPECTED_BISCUIT, EXPECTED_NUTMEG, EXPECTED_CLOVER, EXPECTED_POPPY]
    : humans;
}

/** Expected resolved demo avatars for one world, in NPC config order. */
function demoAvatars(worldId: string): string[] {
  return worldId === "garden"
    ? ["wren", "gardener", "merchant", "wren", "gardener", "dog", "hen", "cow", "sheep"]
    : ["wren", "gardener", "merchant", "wren", "gardener"];
}

test("npc avatar config exports the supported models, defaults to wren, and copies only documented fields", () => {
  assert.deepEqual(SUPPORTED_NPC_AVATARS, ["wren", "gardener", "merchant", "dog", "hen", "cow", "sheep"]);
  assert.equal(DEFAULT_NPC_AVATAR, "wren");

  const resolved = resolveConfig("/tmp/creaton-npc-avatars-config-unused", [
    worldWithNpcs([
      { id: "plain", name: "Plain", route: [{ x: 0, z: 0 }], color: "red", model: "ignored" },
      {
        id: "  grower ",
        name: "  Grower  ",
        kind: "  gardener  ",
        avatar: "gardener",
        route: [{ x: 1, z: 1 }],
        avatarUrl: "https://example.invalid/grower.glb",
      },
    ]),
  ]);
  const [plain, grower] = resolved.worlds[0]!.npcs as [ResolvedNpcDefinition, ResolvedNpcDefinition];
  assert.deepEqual(plain, {
    id: "plain",
    name: "Plain",
    kind: "npc",
    avatar: "wren",
    route: [{ x: 0, z: 0 }],
    speed: 1.5,
    loop: true,
    dialogue: [],
    dialogueRules: [],
    schedule: [],
  });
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
  assert.equal("color" in plain, false);
  assert.equal("model" in plain, false);
  assert.deepEqual(
    { id: grower.id, name: grower.name, kind: grower.kind, avatar: grower.avatar },
    { id: "grower", name: "Grower", kind: "gardener", avatar: "gardener" },
  );
  assert.equal("avatarUrl" in grower, false);
});

test("npc avatar config accepts each supported value exactly", () => {
  for (const avatar of SUPPORTED_NPC_AVATARS) {
    const resolved = resolveConfig("/tmp/creaton-npc-avatars-config-unused", [
      worldWithNpcs([{ id: "guide", name: "Guide", avatar, route: [{ x: 0, z: 0 }] }]),
    ]);
    assert.equal(resolved.worlds[0]!.npcs[0]!.avatar, avatar, `avatar ${avatar} should be accepted`);
  }
});

test("npc avatar config rejects unknown, non-string, blank, padded, and case-variant values", () => {
  const invalid: unknown[] = [
    "wizard",
    "",
    "   ",
    " wren ",
    "wren ",
    " wren",
    "Wren",
    "GARDENER",
    "Merchant",
    "wren\n",
    7,
    null,
    true,
    {},
    [],
    ["wren"],
  ];
  for (const avatar of invalid) {
    assert.throws(
      () =>
        resolveConfig("/tmp/creaton-npc-avatars-config-unused", [
          worldWithNpcs([{ id: "guide", name: "Guide", avatar, route: [{ x: 0, z: 0 }] }]),
        ]),
      { message: 'world-host: npc "guide" avatar must be one of wren, gardener, merchant, dog, hen, cow, sheep' },
      `avatar ${JSON.stringify(avatar)} should be rejected`,
    );
  }
});

test("NpcView carries each resolved avatar to every observer and keeps all existing view fields", async () => {
  const world: WorldDefinition = {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { x: 0.5, z: 0.5 },
    npcs: [
      { id: "guide", name: "Guide", kind: "guide", route: [{ x: -1.5, z: 0.5 }] },
      {
        id: "moss",
        name: "Moss",
        kind: "gardener",
        avatar: "gardener",
        route: [{ x: 6.5, z: 6.5 }],
        dialogue: ["The beds are looking healthy today."],
      },
      { id: "pip", name: "Pip", kind: "merchant", avatar: "merchant", route: [{ x: 11.5, z: 1.5 }] },
    ],
  };
  const { runtime, dataDir } = await makeRuntime("views", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    const nowSeconds = Math.floor(Date.now() / 1000);
    await join(runtime, "sA", a, PLAYER_A_KEYS, "Ada", nowSeconds);
    await join(runtime, "sB", b, PLAYER_B_KEYS, "Bob", nowSeconds);

    const expected = [
      { id: "guide", name: "Guide", kind: "guide", avatar: "wren", x: -1.5, z: 0.5, yaw: 0, speed: 0, talkable: false, activity: null },
      { id: "moss", name: "Moss", kind: "gardener", avatar: "gardener", x: 6.5, z: 6.5, yaw: 0, speed: 0, talkable: true, activity: null },
      { id: "pip", name: "Pip", kind: "merchant", avatar: "merchant", x: 11.5, z: 1.5, yaw: 0, speed: 0, talkable: false, activity: null },
    ];
    for (const transport of [a, b]) {
      const payload = transport.latestInterest();
      assert.deepEqual(payload.npcs, expected, "both observers receive every avatar");
      assert.deepEqual(Object.keys(payload.npcs[0]!), [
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
    }

    // Avatars are stable across ticks and stay identical for both observers.
    runtime.tick(100);
    runtime.tick(100);
    for (const transport of [a, b]) {
      const payload = transport.latestInterest();
      assert.deepEqual(payload.npcs, expected);
      assert.deepEqual(
        payload.npcs.map((view) => view.avatar),
        ["wren", "gardener", "merchant"],
      );
      const avatar: NpcAvatar = payload.npcs[1]!.avatar;
      assert.ok(SUPPORTED_NPC_AVATARS.includes(avatar));
    }
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("avatar selection leaves talk results, dialogue rules, schedules, and saved state unchanged", async () => {
  const world: WorldDefinition = {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { x: 1, z: 0.5 },
    npcs: [
      {
        id: "moss",
        name: "Moss",
        kind: "gardener",
        avatar: "gardener",
        speed: 1.2,
        loop: true,
        route: [{ x: 0.5, z: 0.5 }],
        dialogue: ["The beds are looking healthy today.", "Watering is thirsty work."],
        dialogueRules: [{ hasItem: "carrot", minCount: 1, lines: ["Carrots! Those will make a fine stew."] }],
        schedule: [{ from: 0, to: 86400, activity: "tending", route: [{ x: 0.5, z: 0.5 }] }],
      },
    ],
  };
  const clock = makeClock();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-avatars-talk-"));
  const runtime = await openRuntime(dataDir, world, () => clock.nowMs);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, "Ada", clock.seconds());
    const initial = a.latestInterest().npcs[0]!;
    assert.equal(initial.avatar, "gardener");
    assert.equal(initial.activity, "tending");
    assert.equal(initial.talkable, true);

    const baseResult = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "moss", clock));
    assert.deepEqual(baseResult, {
      npcId: "moss",
      name: "Moss",
      kind: "gardener",
      line: "The beds are looking healthy today.",
      lineIndex: 0,
      at: clock.seconds(),
    });
    // Talk responses and broadcasts keep their pre-avatar shape: avatar is a view field only.
    assert.deepEqual(Object.keys(baseResult), ["npcId", "name", "kind", "line", "lineIndex", "at"]);
    const talkEvent = a.latestEvent("npc:talk");
    assert.deepEqual(Object.keys(talkEvent.data), ["from", "name", "npcId", "kind", "line", "lineIndex", "at"]);
    assert.equal("avatar" in talkEvent.data, false);

    // The existing item-conditioned dialogue rule still selects over the base lines.
    clock.advance(250);
    runtime.state.players[PLAYER_A]!.inventory.carrot = 1;
    const ruleResult = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "moss", clock));
    assert.deepEqual(ruleResult, {
      npcId: "moss",
      name: "Moss",
      kind: "gardener",
      line: "Carrots! Those will make a fine stew.",
      lineIndex: 0,
      at: clock.seconds(),
    });

    // The schedule keeps its activity and the stationary station over later ticks.
    for (let tick = 1; tick <= 5; tick += 1) runtime.tick(1000);
    const view = a.latestInterest().npcs[0]!;
    assert.deepEqual(
      { x: view.x, z: view.z, speed: view.speed, avatar: view.avatar, activity: view.activity },
      { x: 0.5, z: 0.5, speed: 0, avatar: "gardener", activity: "tending" },
    );

    // Avatar selection never enters the persisted WorldSave.
    await runtime.flush();
    const savedRaw = await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8");
    assert.equal(savedRaw.includes("avatar"), false);
    assert.equal(savedRaw.includes("moss"), false);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("CLI defaults and examples/local.json define Wren (id guide), Moss, Pip, Bram and Tilly in both worlds plus the four Garden animals with avatars and normalized fields", async () => {
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ] as const) {
    // Wren (id `guide`) relies on the wren default: no avatar field in source config.
    for (const world of worlds) {
      assert.deepEqual(
        world.npcs?.map((npc) => npc.id),
        demoNpcIds(world.worldId),
        `${label}/${world.worldId}: npc order`,
      );
      const rawGuide = world.npcs![0]!;
      assert.equal("avatar" in rawGuide, false, `${label}/${world.worldId}: Guide must rely on the default avatar`);
      const rawBram = world.npcs![3]!;
      assert.equal("avatar" in rawBram, false, `${label}/${world.worldId}: Bram must rely on the default avatar`);
      const rawTilly = world.npcs![4]!;
      assert.equal(rawTilly.id, "tilly", `${label}/${world.worldId}: Tilly is appended after Bram`);
      assert.equal(rawTilly.avatar, "gardener", `${label}/${world.worldId}: Tilly avatar`);
      assert.equal(rawTilly.loop, false, `${label}/${world.worldId}: Tilly does not loop activity routes`);
      assert.deepEqual(
        rawTilly.dialogue,
        ["The garden keeps its own hours. I just try to keep up."],
        `${label}/${world.worldId}: Tilly dialogue`,
      );
    }

    const resolved = resolveConfig("/tmp/creaton-npc-avatars-demo-unused", [...worlds]);
    assert.deepEqual(resolved.worlds.map((world) => world.worldId), ["plaza", "garden"], label);
    for (const world of resolved.worlds) {
      assert.deepEqual(
        world.npcs,
        demoNpcs(world.worldId),
        `${label}/${world.worldId}: normalized demo NPCs`,
      );
      assert.deepEqual(
        world.npcs.map((npc) => npc.avatar),
        demoAvatars(world.worldId),
        `${label}/${world.worldId}: demo avatars`,
      );
    }
  }
});

test("both demo worlds open, expose all demo avatars, and keep Wren (id guide) nearest at her station from spawn", async () => {
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ] as const) {
    for (const world of worlds) {
      const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-avatars-demo-open-`));
      const runtime = await openRuntime(dataDir, world);
      try {
        const a = new MockTransport();
        await join(runtime, "sA", a, PLAYER_A_KEYS, "Ada", Date.now() / 1000);
        const views = a.latestInterest().npcs;
        assert.deepEqual(
          views.map((view) => view.id),
          demoNpcIds(world.worldId),
          `${label}/${world.worldId}: NPC order`,
        );
        assert.deepEqual(
          views.map((view) => view.avatar),
          demoAvatars(world.worldId),
          `${label}/${world.worldId}: avatars`,
        );
        assert.deepEqual(
          views.map((view) => view.activity),
          world.worldId === "garden"
            ? ["greeting", "tending", "trading", null, "resting", null, null, null, null]
            : ["greeting", "tending", "trading", null, "resting"],
          `${label}/${world.worldId}: initial schedule and utility activities`,
        );
        // Moss, Pip, Bram and the initially resting Tilly are stationary at this
        // snapshot (one-point routes) and talkable. Moss's configured (6.5, 6.0)
        // station snaps to the nearest walkable cell centre (6.5, 6.5); Pip's
        // (11.5, 1.5) station is already a cell centre; Tilly starts on her rest
        // activity at (2.5, 6.5) before choosing stroll at the first boundary.
        assert.deepEqual(
          views
            .filter((view) => ["moss", "pip", "bram", "tilly"].includes(view.id))
            .map((view) => ({ id: view.id, x: view.x, z: view.z, speed: view.speed, talkable: view.talkable })),
          [
            { id: "moss", x: 6.5, z: 6.5, speed: 0, talkable: true },
            { id: "pip", x: 11.5, z: 1.5, speed: 0, talkable: true },
            { id: "bram", x: 3.5, z: 1.5, speed: 0, talkable: true },
            { id: "tilly", x: 2.5, z: 6.5, speed: 0, talkable: true },
          ],
          `${label}/${world.worldId}: stationary villagers and snapped stations`,
        );

        if (world.worldId === "garden") {
          const animals = views.filter((view) => (DEMO_ANIMAL_IDS as readonly string[]).includes(view.id));
          assert.deepEqual(
            animals.map((view) => view.id),
            [...DEMO_ANIMAL_IDS],
            `${label}/${world.worldId}: animal NPC order`,
          );
          assert.deepEqual(
            animals.map((view) => view.avatar),
            ["dog", "hen", "cow", "sheep"],
            `${label}/${world.worldId}: animal avatars`,
          );
          assert.ok(animals.every((view) => view.kind === "animal"), `${label}/${world.worldId}: animal kind`);
          assert.deepEqual(
            animals.map((view) => view.talkable),
            [true, false, false, false],
            `${label}/${world.worldId}: only Biscuit is talkable among the animals`,
          );
          assert.deepEqual(
            animals.map((view) => view.activity),
            [null, null, null, null],
            `${label}/${world.worldId}: animals have no schedule or utility activity`,
          );
          // Every animal starts on the snapped cell centre of its route's first point, already
          // walking at its configured gentle speed. Runtime creation has pathfound every leg.
          assert.deepEqual(
            animals.map((view) => ({ id: view.id, x: view.x, z: view.z, speed: view.speed })),
            [
              { id: "biscuit", x: -10.5, z: -15.5, speed: 1.2 },
              { id: "nutmeg", x: -15.5, z: -10.5, speed: 0.7 },
              { id: "clover", x: 12.5, z: -9.5, speed: 0.9 },
              { id: "poppy", x: 13.5, z: 2.5, speed: 0.8 },
            ],
            `${label}/${world.worldId}: animal loop starts and speeds`,
          );
          // Interaction regression guard: a player within NPC_TALK_RANGE of Biscuit
          // must never also be within the plots' interaction range, otherwise the
          // client's plot-first focus offers "Claim plot" and E cannot pet him.
          // Sample every leg densely, and keep 0.75 m of margin for the runtime's
          // walkable-cell snapping (at most sqrt(0.5^2 + 0.5^2) per routed point).
          const plots = world.garden?.plots ?? DEFAULT_GARDEN_PLOTS;
          const plotRange = world.garden?.interactionRange ?? 2;
          const route = world.npcs!.find((npc) => npc.id === "biscuit")!.route!;
          let nearestPlot = Number.POSITIVE_INFINITY;
          for (let index = 0; index < route.length; index += 1) {
            const from = route[index]!;
            const to = route[(index + 1) % route.length]!;
            const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / 0.1));
            for (let step = 0; step < steps; step += 1) {
              const t = step / steps;
              const x = from.x + (to.x - from.x) * t;
              const z = from.z + (to.z - from.z) * t;
              for (const plot of plots) {
                const dx = Math.max(plot.x - plot.width / 2 - x, 0, x - (plot.x + plot.width / 2));
                const dz = Math.max(plot.z - plot.depth / 2 - z, 0, z - (plot.z + plot.depth / 2));
                nearestPlot = Math.min(nearestPlot, Math.hypot(dx, dz));
              }
            }
          }
          assert.ok(
            nearestPlot > NPC_TALK_RANGE + plotRange + 0.75,
            `${label}/garden: Biscuit's loop (${nearestPlot.toFixed(2)} m from plots) must stay clear of plot focus for players in talk range`,
          );
          for (const animal of animals) {
            assert.equal(
              Object.hasOwn(animal, "trades"),
              false,
              `${label}/${world.worldId}/${animal.id}: animals advertise no trades`,
            );
            assert.equal(
              Object.hasOwn(animal, "needs"),
              false,
              `${label}/${world.worldId}/${animal.id}: animals are not utility NPCs`,
            );
          }
        }

        // The Guide's configured (-2, 0) station snaps to the (-1.5, 0.5) walkable cell centre
        // and remains the nearest talkable NPC to the default (0, 0) spawn.
        const guide = views.find((view) => view.id === "guide")!;
        assert.deepEqual({ x: guide.x, z: guide.z }, { x: -1.5, z: 0.5 }, `${label}/${world.worldId}: Guide station`);
        const nearest = findNearestTalkableNpc({ x: 0, z: 0 }, views, NPC_TALK_RANGE);
        assert.equal(nearest?.id, "guide", `${label}/${world.worldId}: Guide should be the nearest talkable NPC from spawn`);
      } finally {
        await runtime.dispose();
        await rm(dataDir, { recursive: true, force: true });
      }
    }
  }
});

test("demo Garden animals are value-identical in CLI defaults and examples/local.json; only Biscuit speaks or carries any other NPC mechanic", async () => {
  const exampleWorlds = await readExampleWorlds();
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", exampleWorlds],
  ] as const) {
    const plaza = worlds.find((world) => world.worldId === "plaza")!;
    assert.deepEqual(
      plaza.npcs?.map((npc) => npc.id),
      [...DEMO_HUMAN_NPC_IDS],
      `${label}: the Plaza stays human-only`,
    );
    assert.ok(
      plaza.npcs!.every((npc) => !["dog", "hen", "cow", "sheep"].includes(npc.avatar ?? "")),
      `${label}: no Plaza NPC advertises an animal avatar`,
    );

    const garden = worlds.find((world) => world.worldId === "garden")!;
    const humans = garden.npcs!.slice(0, DEMO_HUMAN_NPC_IDS.length).map((npc) => npc.id);
    assert.deepEqual(humans, [...DEMO_HUMAN_NPC_IDS], `${label}: the original villagers keep their order`);
    const rawAnimals = garden.npcs!.slice(DEMO_HUMAN_NPC_IDS.length);
    assert.deepEqual(
      rawAnimals.map((npc) => npc.id),
      [...DEMO_ANIMAL_IDS],
      `${label}: the four animals are appended after Tilly`,
    );
    assert.deepEqual(
      rawAnimals.map((npc) => ({ name: npc.name, kind: npc.kind, avatar: npc.avatar, speed: npc.speed, loop: npc.loop })),
      [
        { name: "Biscuit", kind: "animal", avatar: "dog", speed: 1.2, loop: true },
        { name: "Nutmeg", kind: "animal", avatar: "hen", speed: 0.7, loop: true },
        { name: "Clover", kind: "animal", avatar: "cow", speed: 0.9, loop: true },
        { name: "Poppy", kind: "animal", avatar: "sheep", speed: 0.8, loop: true },
      ],
      `${label}: original animal names, kinds, avatars and gentle speeds`,
    );
    // Biscuit's raw script is a handful of short original action lines, with no
    // quoted speech and no dialogue rules replacing them.
    const rawBiscuit = rawAnimals[0]!;
    assert.deepEqual(rawBiscuit.dialogue, DEMO_ANIMAL_LINES, `${label}: Biscuit's raw lines`);
    assert.ok(
      rawBiscuit.dialogue!.length >= 5 && rawBiscuit.dialogue!.length <= 6,
      `${label}: Biscuit has five or six lines`,
    );
    for (const line of rawBiscuit.dialogue!) {
      assert.ok(line.length > 0 && line.length <= 280, `${label}: Biscuit line length`);
      assert.equal(/^["“']|["”']$/.test(line), false, `${label}: Biscuit's lines are actions, not quoted speech: ${line}`);
    }
    // Everything except the base route and Biscuit's lines is absent in the
    // source config, so the animals add no new mechanics or host state.
    for (const animal of rawAnimals) {
      for (const field of ["dialogueRules", "dialogueTree", "quests", "trades", "schedule", "needs", "activities"]) {
        assert.equal(
          Object.hasOwn(animal, field),
          false,
          `${label}/${animal.id}: raw animal config has no ${field}`,
        );
      }
    }
    for (const silent of rawAnimals.slice(1)) {
      assert.equal(
        Object.hasOwn(silent, "dialogue"),
        false,
        `${label}/${silent.id}: silent animals configure no dialogue`,
      );
    }

    const resolved = resolveConfig("/tmp/creaton-npc-avatars-demo-unused", [...worlds]);
    const resolvedGarden = resolved.worlds.find((world) => world.worldId === "garden")!;
    assert.deepEqual(
      resolvedGarden.npcs.slice(DEMO_HUMAN_NPC_IDS.length),
      [EXPECTED_BISCUIT, EXPECTED_NUTMEG, EXPECTED_CLOVER, EXPECTED_POPPY],
      `${label}: resolved animals`,
    );
  }

  // demo.ts and examples/local.json must declare exactly the same animal actors.
  const demoGarden = DEFAULT_WORLDS.find((world) => world.worldId === "garden")!;
  const exampleGarden = exampleWorlds.find((world) => world.worldId === "garden")!;
  assert.deepEqual(
    exampleGarden.npcs!.slice(DEMO_HUMAN_NPC_IDS.length),
    demoGarden.npcs!.slice(DEMO_HUMAN_NPC_IDS.length),
    "Garden animals in demo.ts and examples/local.json are value-identical",
  );
});

test("demo Garden opens with all four animals walking open ground; Biscuit's first talk raises friendship and the silent animals never gain hearts", async () => {
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ] as const) {
    const garden = worlds.find((world) => world.worldId === "garden")!;
    for (const world of [garden]) {
      const clock = makeClock();
      const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-animals-talk-`));
      const runtime = await openRuntime(dataDir, world, () => clock.nowMs);
      try {
        const a = new MockTransport();
        await join(runtime, "sA", a, PLAYER_A_KEYS, "Ada", clock.seconds());
        const animalView = (views: any[], id: string) => views.find((view) => view.id === id)!;
        const initial = a.latestInterest();
        assert.deepEqual(
          initial.npcs.map((view) => view.id),
          [...DEMO_HUMAN_NPC_IDS, ...DEMO_ANIMAL_IDS],
          `${label}: NPC order`,
        );
        // The host schedules every configured NPC in its friendship rows, so the
        // animals start at zero (they never gain hearts) and Biscuit's row moves
        // only after a real accepted talk.
        const initialBond = initial.self.friendship!.find((row) => row.npcId === "biscuit");
        assert.deepEqual(initialBond, {
          npcId: "biscuit",
          name: "Biscuit",
          points: 0,
          max: 100,
          hearts: 0,
          maxHearts: 5,
        });
        for (const id of ["nutmeg", "clover", "poppy"]) {
          assert.equal(
            initial.self.friendship!.find((row) => row.npcId === id)?.points,
            0,
            `${label}/${id}: starts at zero friendship`,
          );
        }

        // Talk to Biscuit at his current authoritative pose. The first accepted
        // talk returns the first action line and stores the configured +2 points.
        const player = runtime.state.players[PLAYER_A]!;
        const biscuitAtStart = animalView(initial.npcs, "biscuit");
        player.x = biscuitAtStart.x;
        player.z = biscuitAtStart.z;
        const firstTalk = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "biscuit", clock));
        assert.deepEqual(firstTalk, {
          npcId: "biscuit",
          name: "Biscuit",
          kind: "animal",
          line: DEMO_ANIMAL_LINES[0],
          lineIndex: 0,
          at: clock.seconds(),
        });
        const talkEvent = a.latestEvent("npc:talk");
        assert.deepEqual(
          { from: talkEvent.data.from, name: talkEvent.data.name, npcId: talkEvent.data.npcId, kind: talkEvent.data.kind, line: talkEvent.data.line },
          { from: PLAYER_A, name: "Biscuit", npcId: "biscuit", kind: "animal", line: DEMO_ANIMAL_LINES[0] },
          `${label}: Biscuit's talk broadcasts the standard npc:talk event`,
        );
        runtime.tick(100);
        const afterTalk = a.latestInterest();
        const biscuitBond = afterTalk.self.friendship!.find((row) => row.npcId === "biscuit")!;
        assert.equal(biscuitBond.points, 2, `${label}: Biscuit's first accepted talk raises friendship by talkGain`);
        assert.equal(
          biscuitBond.hearts,
          Math.floor((biscuitBond.points * biscuitBond.maxHearts) / biscuitBond.max),
          `${label}: Biscuit's heart count is derived from host points`,
        );
        assert.equal(runtime.state.players[PLAYER_A]!.friendship?.biscuit, 2, `${label}: points are host-stored`);

        // Every other animal is silent: an in-range talk is rejected as
        // npc_no_dialogue, writes no npc:talk event and leaves no friendship row
        // for the player (the interest row stays at zero).
        const silentIds = ["nutmeg", "clover", "poppy"] as const;
        for (const id of silentIds) {
          const view = animalView(a.latestInterest().npcs, id);
          player.x = view.x;
          player.z = view.z;
          clock.advance(250);
          const eventsBefore = a.events("npc:talk").length;
          assert.deepEqual(
            failureOf(await talkAs(runtime, "sA", PLAYER_A, id, clock)),
            { code: "npc_no_dialogue", error: `${view.name} has nothing to say right now.` },
            `${label}/${id}: silent animal talk is rejected`,
          );
          assert.equal(a.events("npc:talk").length, eventsBefore, `${label}/${id}: no talk event`);
          assert.equal(
            Object.hasOwn(runtime.state.players[PLAYER_A]!, "friendship") &&
              Object.hasOwn(runtime.state.players[PLAYER_A]!.friendship!, id),
            false,
            `${label}/${id}: silent talk stores no friendship points`,
          );
        }

        // The animals keep walking their loops at their configured gentle speeds
        // (below the animation Run threshold) and stay inside the Garden bounds.
        const walkedPath = new Map(
          a
            .latestInterest()
            .npcs.filter((view) => (DEMO_ANIMAL_IDS as readonly string[]).includes(view.id))
            .map((view) => [view.id, { x: view.x, z: view.z, distance: 0 }]),
        );
        // Sum the per-second displacement instead of comparing only the start
        // and end positions: Biscuit's shorter side-yard loop can bring him
        // back near his starting point after 15 s even though he walked the
        // whole time. The follower also loses up to one tick at waypoint turns.
        for (let tick = 0; tick < 15; tick += 1) {
          runtime.tick(1000);
          const views = a.latestInterest().npcs;
          for (const id of DEMO_ANIMAL_IDS) {
            const view = animalView(views, id);
            const last = walkedPath.get(id)!;
            last.distance += Math.hypot(view.x - last.x, view.z - last.z);
            last.x = view.x;
            last.z = view.z;
          }
        }
        const walked = a.latestInterest();
        for (const id of DEMO_ANIMAL_IDS) {
          const view = animalView(walked.npcs, id);
          assert.ok(
            walkedPath.get(id)!.distance > 1,
            `${label}/${id}: animal keeps walking its loop`,
          );
          assert.ok(Math.abs(view.x) <= 24 && Math.abs(view.z) <= 24, `${label}/${id}: animal stays inside the Garden bounds`);
          assert.ok(view.speed > 0 && view.speed < 4.2, `${label}/${id}: gentle speed stays below the Run animation threshold`);
        }
        const end = a.latestInterest();
        for (const id of silentIds) {
          assert.equal(
            end.self.friendship!.find((row) => row.npcId === id)!.points,
            0,
            `${label}/${id}: still zero friendship after walking`,
          );
          assert.equal(
            Object.hasOwn(runtime.state.players[PLAYER_A]!.friendship ?? {}, id),
            false,
            `${label}/${id}: no stored friendship entry`,
          );
        }
        assert.equal(
          end.self.friendship!.find((row) => row.npcId === "biscuit")!.points,
          2,
          `${label}: only Biscuit has friendship points`,
        );
      } finally {
        await runtime.dispose();
        await rm(dataDir, { recursive: true, force: true });
      }
    }
  }
});

test("legacy config and persisted save without avatars reopen with the wren default", async () => {
  // A world written before avatars existed: no avatar field on the NPC.
  const legacyWorld: WorldDefinition = {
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
        route: [{ x: 0.5, z: 0.5 }],
        dialogue: ["Welcome, traveler!"],
      },
    ],
  };
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-avatars-legacy-"));
  try {
    const runtime = await openRuntime(dataDir, legacyWorld);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, "Ada", Date.now() / 1000);
      assert.equal(a.latestInterest().npcs[0]!.avatar, "wren");

      runtime.tick(100);
      await runtime.flush();
      const savedRaw = await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8");
      assert.equal(savedRaw.includes("avatar"), false, "avatar selection is never persisted in WorldSave");
    } finally {
      await runtime.dispose();
    }

    // A restart from the pre-avatar save keeps the default instead of exposing a missing model.
    const restarted = await openRuntime(dataDir, legacyWorld);
    try {
      const b = new MockTransport();
      await join(restarted, "sA-restarted", b, PLAYER_A_KEYS, "Ada", Date.now() / 1000);
      const view = b.latestInterest().npcs[0]!;
      assert.equal(view.avatar, "wren");
      assert.deepEqual(Object.keys(view), ["id", "name", "kind", "avatar", "x", "z", "yaw", "speed", "talkable", "activity"]);
    } finally {
      await restarted.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
