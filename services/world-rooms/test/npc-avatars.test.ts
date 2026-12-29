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
import { DEFAULT_WORLDS } from "../src/cli.js";
import {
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

test("npc avatar config exports the supported models, defaults to wren, and copies only documented fields", () => {
  assert.deepEqual(SUPPORTED_NPC_AVATARS, ["wren", "gardener", "merchant"]);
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
      { message: 'world-host: npc "guide" avatar must be one of wren, gardener, merchant' },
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

test("CLI defaults and examples/local.json define Wren (id guide), Moss, Pip, Bram, and Tilly with avatars and normalized fields", async () => {
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ] as const) {
    // Wren (id `guide`) relies on the wren default: no avatar field in source config.
    for (const world of worlds) {
      assert.deepEqual(
        world.npcs?.map((npc) => npc.id),
        ["guide", "moss", "pip", "bram", "tilly"],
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
        [EXPECTED_GUIDE, EXPECTED_MOSS, EXPECTED_PIP, EXPECTED_BRAM, EXPECTED_TILLY],
        `${label}/${world.worldId}: normalized demo NPCs`,
      );
      assert.deepEqual(
        world.npcs.map((npc) => npc.avatar),
        ["wren", "gardener", "merchant", "wren", "gardener"],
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
          ["guide", "moss", "pip", "bram", "tilly"],
          `${label}/${world.worldId}: NPC order`,
        );
        assert.deepEqual(
          views.map((view) => view.avatar),
          ["wren", "gardener", "merchant", "wren", "gardener"],
          `${label}/${world.worldId}: avatars`,
        );
        assert.deepEqual(
          views.map((view) => view.activity),
          ["greeting", "tending", "trading", null, "resting"],
          `${label}/${world.worldId}: initial schedule and utility activities`,
        );
        // Moss, Pip, Bram and the initially resting Tilly are stationary at this
        // snapshot (one-point routes) and talkable. Moss's configured (6.5, 6.0)
        // station snaps to the nearest walkable cell centre (6.5, 6.5); Pip's
        // (11.5, 1.5) station is already a cell centre; Tilly starts on her rest
        // activity at (2.5, 6.5) before choosing stroll at the first boundary.
        assert.deepEqual(
          views.slice(1).map((view) => ({ id: view.id, x: view.x, z: view.z, speed: view.speed, talkable: view.talkable })),
          [
            { id: "moss", x: 6.5, z: 6.5, speed: 0, talkable: true },
            { id: "pip", x: 11.5, z: 1.5, speed: 0, talkable: true },
            { id: "bram", x: 3.5, z: 1.5, speed: 0, talkable: true },
            { id: "tilly", x: 2.5, z: 6.5, speed: 0, talkable: true },
          ],
          `${label}/${world.worldId}: stationary villagers and snapped stations`,
        );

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
