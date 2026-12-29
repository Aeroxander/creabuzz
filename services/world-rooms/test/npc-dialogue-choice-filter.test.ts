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
import type { CommandResult } from "@creaton/game-world-sdk";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  resolveHostConfig,
  type NpcDefinition,
  type NpcDialogueTreeDefinition,
  type NpcQuestDefinition,
  type WorldDefinition,
} from "@creaton/game-mmorpg";
import { manifestForWorld, WorldRuntime, type SessionTransport } from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";
import { getStoredQuestStatus, setStoredQuestStatus } from "@creaton/game-mmorpg";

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
const ELDER_POSE = { x: 1.5, z: 0.5 };
const GUIDE_SPAWN = { x: 1, z: 0.5 };
const UNKNOWN_CHOICE = { code: "unknown_dialogue_choice", error: "That reply is not available." };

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
// Fixtures and helpers
// ---------------------------------------------------------------------------

const SINGLE_QUEST: NpcQuestDefinition = {
  id: "single",
  title: "Single Errand",
  need: { item: "turnip", count: 2 },
  reward: { items: { carrot: 1 } },
};

const SINGLE_TREE: NpcDialogueTreeDefinition = {
  start: "greet",
  nodes: [
    {
      id: "greet",
      text: "Need a hand?",
      choices: [
        { id: "accept", label: "Accept.", next: "accepted", acceptQuest: "single" },
        { id: "handin", label: "Hand in.", next: "thanks", completeQuest: "single" },
        { id: "leave", label: "Leave.", next: "farewell" },
      ],
    },
    { id: "accepted", text: "Bring two turnips." },
    { id: "thanks", text: "Thanks!" },
    { id: "farewell", text: "Bye." },
  ],
};

const REPEAT_QUEST: NpcQuestDefinition = {
  id: "repeat",
  title: "Repeatable Errand",
  need: { item: "turnip", count: 1 },
  reward: { items: { carrot: 1 } },
  repeatable: true,
};

const REPEAT_TREE: NpcDialogueTreeDefinition = {
  start: "greet",
  nodes: [
    {
      id: "greet",
      text: "Again?",
      choices: [
        { id: "accept", label: "Accept.", next: "greet", acceptQuest: "repeat" },
        { id: "handin", label: "Hand in.", next: "thanks", completeQuest: "repeat" },
        { id: "leave", label: "Leave.", next: "farewell" },
      ],
    },
    { id: "thanks", text: "Thanks!" },
    { id: "farewell", text: "Bye." },
  ],
};

const MULTI_QUEST: NpcQuestDefinition = {
  id: "multi",
  title: "Multi Errand",
  need: { items: { turnip: 1, carrot: 2 } },
  reward: { items: { tomato: 1 } },
};

const MULTI_TREE: NpcDialogueTreeDefinition = {
  start: "greet",
  nodes: [
    {
      id: "greet",
      text: "Bundle?",
      choices: [
        { id: "accept", label: "Accept.", next: "accepted", acceptQuest: "multi" },
        { id: "handin", label: "Hand in.", next: "thanks", completeQuest: "multi" },
        { id: "leave", label: "Leave.", next: "farewell" },
      ],
    },
    { id: "accepted", text: "Bring a turnip and two carrots." },
    { id: "thanks", text: "Thanks!" },
    { id: "farewell", text: "Bye." },
  ],
};

const ALL_HIDDEN_QUEST: NpcQuestDefinition = {
  id: "single",
  title: "Single Errand",
  need: { item: "turnip", count: 1 },
  reward: { items: { carrot: 1 } },
};

const ALL_HIDDEN_TREE: NpcDialogueTreeDefinition = {
  start: "hub",
  nodes: [
    {
      id: "hub",
      text: "Well?",
      choices: [
        { id: "go", label: "Go.", next: "offer" },
        { id: "handin", label: "Hand in.", next: "thanks", completeQuest: "single" },
        { id: "leave", label: "Leave.", next: "farewell" },
      ],
    },
    {
      id: "offer",
      text: "Will you help?",
      choices: [{ id: "accept", label: "Accept.", next: "offer", acceptQuest: "single" }],
    },
    { id: "thanks", text: "Thanks!" },
    { id: "farewell", text: "Bye." },
  ],
};

const FIRST_QUEST: NpcQuestDefinition = {
  id: "first",
  title: "First Errand",
  need: { item: "turnip", count: 1 },
  reward: { items: { carrot: 1 } },
};

const SECOND_QUEST: NpcQuestDefinition = {
  id: "second",
  title: "Second Errand",
  need: { item: "carrot", count: 1 },
  reward: { items: { tomato: 1 } },
  requires: { npcId: "guide", questId: "first" },
};

const GUIDE_CHAIN_TREE: NpcDialogueTreeDefinition = {
  start: "hub",
  nodes: [
    {
      id: "hub",
      text: "First?",
      choices: [
        { id: "accept-first", label: "Accept first.", next: "hub", acceptQuest: "first" },
        { id: "complete-first", label: "Complete first.", next: "hub", completeQuest: "first" },
        { id: "leave", label: "Leave.", next: "farewell" },
      ],
    },
    { id: "farewell", text: "Bye." },
  ],
};

const ELDER_CHAIN_TREE: NpcDialogueTreeDefinition = {
  start: "hub",
  nodes: [
    {
      id: "hub",
      text: "Second?",
      choices: [
        { id: "accept-second", label: "Accept second.", next: "hub", acceptQuest: "second" },
        { id: "complete-second", label: "Complete second.", next: "hub", completeQuest: "second" },
        { id: "leave", label: "Leave.", next: "farewell" },
      ],
    },
    { id: "farewell", text: "Bye." },
  ],
};

const PLAIN_FILTER_TREE: NpcDialogueTreeDefinition = {
  start: "hi",
  nodes: [
    { id: "hi", text: "Hello.", choices: [{ id: "ok", label: "OK.", next: "bye" }] },
    { id: "bye", text: "Bye." },
  ],
};

function guideNpc(
  quests: NpcQuestDefinition[],
  dialogueTree: NpcDialogueTreeDefinition,
  overrides: Partial<NpcDefinition> = {},
): NpcDefinition {
  return {
    id: "guide",
    name: "Guide",
    kind: "guide",
    route: [{ ...GUIDE_POSE }],
    speed: 1.5,
    loop: true,
    dialogueTree,
    ...(quests.length === 0 ? {} : { quests }),
    ...overrides,
  };
}

function linearNpc(): NpcDefinition {
  return {
    id: "linear",
    name: "Linear",
    kind: "guide",
    route: [{ ...ELDER_POSE }],
    speed: 1.5,
    loop: true,
    dialogue: ["Hello there."],
  };
}

function plazaWorld(npcs: NpcDefinition[], filterDialogueChoices?: boolean): WorldDefinition {
  return {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { ...GUIDE_SPAWN },
    ...(filterDialogueChoices === undefined ? {} : { filterDialogueChoices }),
    npcs,
  };
}

function resolveHost(worlds: WorldDefinition[], dataDir = "/tmp/creaton-choice-filter-config-unused") {
  return resolveHostConfig({
    serverId: "choice-filter-test",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "choice-filter-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds,
  });
}

async function openRuntime(dataDir: string, world: WorldDefinition, clock: Clock): Promise<WorldRuntime> {
  const config = resolveHost([world], dataDir);
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld, clock.seconds());
  return WorldRuntime.create({ world: resolvedWorld, config, manifest, now: () => clock.nowMs });
}

async function makeRuntime(label: string, world: WorldDefinition, options: { clock?: Clock } = {}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-choice-filter-${label}-`));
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
      nonce: `choice-filter-auth-${authCounter}`,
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
    commandId: `choice-filter-cmd-${commandCounter}`,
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

function sessionOf(runtime: WorldRuntime, sessionId: string) {
  return (
    runtime as unknown as {
      sessions: Map<string, { npcDialogueNodes?: Record<string, string> }>;
    }
  ).sessions.get(sessionId)!;
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

test("filterDialogueChoices is optional, defaults off without changing the resolved world shape, and resolves true only when enabled", () => {
  const baseKeys = [
    "collision",
    "features",
    "kind",
    "name",
    "npcs",
    "playerCapacity",
    "restSpots",
    "roomType",
    "scene",
    "shardId",
    "spawn",
    "toolMode",
    "worldId",
  ];
  const omitted = resolveHost([{ worldId: "plaza", name: "Plaza", kind: "plaza" }]).worlds[0]!;
  assert.equal("filterDialogueChoices" in omitted, false);
  assert.equal(omitted.filterDialogueChoices, undefined);
  assert.deepEqual(Object.keys(omitted).sort(), baseKeys);

  const explicitFalse = resolveHost([
    { worldId: "plaza", name: "Plaza", kind: "plaza", filterDialogueChoices: false },
  ]).worlds[0]!;
  assert.equal("filterDialogueChoices" in explicitFalse, false);
  assert.deepEqual(Object.keys(explicitFalse).sort(), baseKeys);

  const enabled = resolveHost([
    {
      worldId: "plaza",
      name: "Plaza",
      kind: "plaza",
      filterDialogueChoices: true,
      unknownField: "dropped",
    } as unknown as WorldDefinition,
  ]).worlds[0]!;
  assert.equal(enabled.filterDialogueChoices, true);
  assert.equal("unknownField" in enabled, false);
  assert.deepEqual(Object.keys(enabled).sort(), [...baseKeys, "filterDialogueChoices"].sort());
});

test("non-boolean filterDialogueChoices values fail startup with a clear world-scoped error", () => {
  for (const value of ["true", "false", 1, 0, null, {}, [], Number.NaN]) {
    const world = {
      worldId: "plaza",
      name: "Plaza",
      kind: "plaza",
      filterDialogueChoices: value,
    } as unknown as WorldDefinition;
    assert.throws(
      () => resolveHost([world]),
      /world-host: world "plaza" filterDialogueChoices must be a boolean$/,
      `value ${JSON.stringify(value)}`,
    );
  }
  const garden = {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    filterDialogueChoices: "yes",
  } as unknown as WorldDefinition;
  assert.throws(
    () => resolveHost([garden]),
    /world-host: world "garden" filterDialogueChoices must be a boolean$/,
  );
});

test("filterDialogueChoices stays host-local: manifests, /worlds, saves and exports are unchanged", async () => {
  const worldOff = plazaWorld([guideNpc([SINGLE_QUEST], SINGLE_TREE)], false);
  const worldOn = plazaWorld([guideNpc([SINGLE_QUEST], SINGLE_TREE)], true);
  const offConfig = resolveHost([worldOff]);
  const onConfig = resolveHost([worldOn]);
  const manifestOff = manifestForWorld(offConfig, offConfig.worlds[0]!, 1_700_000_000);
  const manifestOn = manifestForWorld(onConfig, onConfig.worlds[0]!, 1_700_000_000);
  assert.deepEqual({ ...manifestOn, signature: "" }, { ...manifestOff, signature: "" });
  assert.equal(JSON.stringify(manifestOn).includes("filterDialogueChoices"), false);

  const hostDataDir = await mkdtemp(path.join(tmpdir(), "creaton-choice-filter-host-"));
  const port = await freePort();
  const host = await createWorldHost({
    serverId: "choice-filter-host",
    url: `http://127.0.0.1:${port}`,
    dataDir: hostDataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "choice-filter-host", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [worldOn],
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { worlds: any[] };
    assert.equal("filterDialogueChoices" in body.worlds[0]!, false);
    assert.equal(JSON.stringify(body).includes("filterDialogueChoices"), false);
  } finally {
    await host.shutdown();
    await rm(hostDataDir, { recursive: true, force: true });
  }

  const { runtime, dataDir, clock } = await makeRuntime("host-local", worldOn);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock);
    runtime.state.players[PLAYER_A]!.inventory = { turnip: 2 };
    await runtime.flush();
    const saved = await readFile(runtime.storePath, "utf8");
    assert.equal(saved.includes("filterDialogueChoices"), false);
    assert.equal("filterDialogueChoices" in runtime.state, false);
    const envelope = runtime.createPlayerExport(PLAYER_A);
    assert.equal(JSON.stringify(envelope).includes("filterDialogueChoices"), false);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("both demo configs enable filterDialogueChoices on both worlds and resolve it true", async () => {
  const raw = JSON.parse(await readFile(new URL("../examples/local.json", import.meta.url), "utf8")) as {
    worlds?: WorldDefinition[];
  };
  assert.ok(Array.isArray(raw.worlds), "examples/local.json must declare worlds");
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", raw.worlds],
  ] as const) {
    assert.deepEqual(worlds.map((world) => world.worldId), ["plaza", "garden"], label);
    for (const world of worlds) {
      assert.equal(world.filterDialogueChoices, true, `${label}/${world.worldId}: raw flag`);
      const resolved = resolveHost([world]).worlds[0]!;
      assert.equal(resolved.filterDialogueChoices, true, `${label}/${world.worldId}: resolved flag`);
    }
  }
});

// ---------------------------------------------------------------------------
// Runtime availability
// ---------------------------------------------------------------------------

test("flag off (omitted and explicit false): choices stay unfiltered and legacy quest errors and events are unchanged", async () => {
  const allGreetChoices = [
    { id: "accept", label: "Accept." },
    { id: "handin", label: "Hand in." },
    { id: "leave", label: "Leave." },
  ];
  const allElderChoices = [
    { id: "accept-second", label: "Accept second." },
    { id: "complete-second", label: "Complete second." },
    { id: "leave", label: "Leave." },
  ];

  for (const flag of [undefined, false] as const) {
    const label = flag === undefined ? "omitted" : "explicit false";

    // Single-item quest: unfiltered lists and the old quest_* failures.
    const single = await makeRuntime(
      `off-single-${label.replace(/\s+/g, "-")}`,
      plazaWorld([guideNpc([SINGLE_QUEST], SINGLE_TREE)], flag),
    );
    try {
      const a = new MockTransport();
      await join(single.runtime, "sA", a, PLAYER_A_KEYS, single.clock, "Ada");
      const player = single.runtime.state.players[PLAYER_A]!;

      // No stored status: every configured choice is returned, in config order.
      const noStatus = successResultOf(
        await talkAs(single.runtime, "sA", PLAYER_A, "guide", single.clock),
      ) as Record<string, unknown>;
      assert.deepEqual(noStatus.choices, allGreetChoices, `${label}: unfiltered greet`);
      assert.deepEqual(a.latestEvent("npc:talk").data.choices, allGreetChoices, `${label}: unfiltered event`);

      // Not-ready hand-in still reports the legacy quest_not_active error.
      single.clock.advance(250);
      assert.deepEqual(
        failureOf(
          await talkChoiceAs(single.runtime, "sA", PLAYER_A, "guide", "handin", single.clock),
        ),
        { code: "quest_not_active", error: "That errand is not active." },
      );
      assert.equal(a.countEvents("quest"), 0);

      // Active but missing items: the list stays unfiltered and the hand-in
      // still reports quest_not_ready.
      setStoredQuestStatus(player, "guide", "single", "active");
      single.clock.advance(250);
      const active = successResultOf(
        await talkAs(single.runtime, "sA", PLAYER_A, "guide", single.clock),
      ) as Record<string, unknown>;
      assert.deepEqual(active.choices, allGreetChoices, `${label}: active unfiltered greet`);
      single.clock.advance(250);
      assert.deepEqual(
        failureOf(
          await talkChoiceAs(single.runtime, "sA", PLAYER_A, "guide", "handin", single.clock),
        ),
        { code: "quest_not_ready", error: "You don't have everything for that errand yet." },
      );
      assert.equal(a.countEvents("quest"), 0);

      // Active accept remains an idempotent advance with no quest event.
      single.clock.advance(250);
      const activeAccept = successResultOf(
        await talkChoiceAs(single.runtime, "sA", PLAYER_A, "guide", "accept", single.clock),
      ) as Record<string, unknown>;
      assert.equal(activeAccept.nodeId, "accepted");
      assert.equal("quest" in activeAccept, false);
      assert.equal(getStoredQuestStatus(player, "guide", "single"), "active");
      assert.equal(a.countEvents("quest"), 0);

      // Done non-repeatable: accept stays an idempotent advance and the hand-in
      // reports the legacy already-complete error.
      setStoredQuestStatus(player, "guide", "single", "done");
      single.clock.advance(250);
      const done = successResultOf(
        await talkAs(single.runtime, "sA", PLAYER_A, "guide", single.clock),
      ) as Record<string, unknown>;
      assert.deepEqual(done.choices, allGreetChoices, `${label}: done unfiltered greet`);
      single.clock.advance(250);
      const doneAccept = successResultOf(
        await talkChoiceAs(single.runtime, "sA", PLAYER_A, "guide", "accept", single.clock),
      ) as Record<string, unknown>;
      assert.equal(doneAccept.nodeId, "accepted");
      assert.equal("quest" in doneAccept, false);
      assert.equal(getStoredQuestStatus(player, "guide", "single"), "done");
      assert.equal(a.countEvents("quest"), 0);
      single.clock.advance(250);
      await talkAs(single.runtime, "sA", PLAYER_A, "guide", single.clock);
      single.clock.advance(250);
      assert.deepEqual(
        failureOf(
          await talkChoiceAs(single.runtime, "sA", PLAYER_A, "guide", "handin", single.clock),
        ),
        { code: "quest_not_active", error: "That errand is already complete." },
      );
      assert.equal(a.countEvents("quest"), 0);
    } finally {
      await single.runtime.dispose();
      await rm(single.dataDir, { recursive: true, force: true });
    }

    // Locked prerequisite accept: still shown and still reports quest_locked.
    const chain = await makeRuntime(
      `off-chain-${label.replace(/\s+/g, "-")}`,
      plazaWorld(
        [
          guideNpc([FIRST_QUEST], GUIDE_CHAIN_TREE),
          guideNpc([SECOND_QUEST], ELDER_CHAIN_TREE, {
            id: "elder",
            name: "Elder",
            kind: "elder",
            route: [{ ...ELDER_POSE }],
          }),
        ],
        flag,
      ),
    );
    try {
      const a = new MockTransport();
      await join(chain.runtime, "sA", a, PLAYER_A_KEYS, chain.clock, "Ada");
      const player = chain.runtime.state.players[PLAYER_A]!;
      const lockedTalk = successResultOf(
        await talkAs(chain.runtime, "sA", PLAYER_A, "elder", chain.clock),
      ) as Record<string, unknown>;
      assert.deepEqual(lockedTalk.choices, allElderChoices, `${label}: locked accept stays visible`);
      chain.clock.advance(250);
      assert.deepEqual(
        failureOf(
          await talkChoiceAs(chain.runtime, "sA", PLAYER_A, "elder", "accept-second", chain.clock),
        ),
        { code: "quest_locked", error: "Finish the earlier errand first." },
      );
      assert.equal(getStoredQuestStatus(player, "elder", "second"), undefined);
      assert.equal(a.countEvents("quest"), 0);
    } finally {
      await chain.runtime.dispose();
      await rm(chain.dataDir, { recursive: true, force: true });
    }
  }
});

test("flag on: single-item quest choices follow status and inventory at every state, keeping non-effect choices", async () => {
  const { runtime, dataDir, clock } = await makeRuntime(
    "single-matrix",
    plazaWorld([guideNpc([SINGLE_QUEST], SINGLE_TREE)], true),
  );
  try {
    assert.equal(runtime.world.npcs[0]!.dialogueTree!.nodes[0]!.choices.length, 3);
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const player = runtime.state.players[PLAYER_A]!;
    const accept = { id: "accept", label: "Accept." };
    const handin = { id: "handin", label: "Hand in." };
    const leave = { id: "leave", label: "Leave." };
    const talkAndAssert = async (expected: Array<{ id: string; label: string }>) => {
      clock.advance(250);
      const result = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<
        string,
        unknown
      >;
      assert.equal(result.nodeId, "greet");
      assert.deepEqual(result.choices, expected);
      const own = a.latestEvent("npc:talk");
      assert.equal(own.data.nodeId, "greet");
      assert.deepEqual(own.data.choices, expected);
      // Observers receive the speaker's filtered list.
      assert.deepEqual(b.latestEvent("npc:talk").data.choices, expected);
    };

    // No stored status: accept is available, hand-in is not.
    await talkAndAssert([accept, leave]);
    // Active with no items: both quest effects are hidden.
    setStoredQuestStatus(player, "guide", "single", "active");
    player.inventory = {};
    await talkAndAssert([leave]);
    // Active with every stack present: hand-in becomes available.
    player.inventory = { turnip: 2 };
    await talkAndAssert([handin, leave]);
    // Done non-repeatable: neither accept nor hand-in is available.
    setStoredQuestStatus(player, "guide", "single", "done");
    player.inventory = {};
    await talkAndAssert([leave]);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("flag on: hidden choices are rejected as unknown_dialogue_choice before cooldown with no mutation, while available choices still succeed", async () => {
  const { runtime, dataDir, clock } = await makeRuntime(
    "hidden-single",
    plazaWorld([guideNpc([SINGLE_QUEST], SINGLE_TREE)], true),
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    const snapshot = () => ({
      quests: plain(player.quests ?? {}),
      inventory: plain(player.inventory),
      talkEvents: a.countEvents("npc:talk"),
      questEvents: a.countEvents("quest"),
      actionEvents: a.countEvents("player:action"),
    });
    const expectHidden = async (choiceId: string) => {
      const before = snapshot();
      assert.deepEqual(
        failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", choiceId, clock)),
        UNKNOWN_CHOICE,
        `hidden ${choiceId}`,
      );
      assert.deepEqual(snapshot(), before, `hidden ${choiceId} must not mutate state or emit events`);
    };

    // No stored status: a not-ready hand-in and unknown ids are hidden/refused.
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    await expectHidden("handin");
    await expectHidden("nope");
    // The rejected sends stamped no cooldown and did not clear the active node:
    // an available navigation reply succeeds immediately and advances from greet.
    const navigated = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "leave", clock),
    ) as Record<string, unknown>;
    assert.equal(navigated.nodeId, "farewell");

    // Active not ready: the hand-in and an already-active accept are both hidden.
    setStoredQuestStatus(player, "guide", "single", "active");
    player.inventory = {};
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    clock.advance(250);
    await expectHidden("handin");
    await expectHidden("accept");
    assert.equal(getStoredQuestStatus(player, "guide", "single"), "active");
    const activeLeave = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "leave", clock),
    ) as Record<string, unknown>;
    assert.equal(activeLeave.nodeId, "farewell");

    // Active with every stack present: the hand-in is available and succeeds.
    player.inventory = { turnip: 2 };
    clock.advance(250);
    const ready = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(ready.choices, [
      { id: "handin", label: "Hand in." },
      { id: "leave", label: "Leave." },
    ]);
    clock.advance(250);
    const completed = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "handin", clock),
    ) as Record<string, unknown>;
    assert.equal(completed.nodeId, "thanks");
    assert.deepEqual(completed.choices, []);
    assert.deepEqual(completed.quest, { npcId: "guide", questId: "single", status: "completed" });
    assert.deepEqual(player.inventory, { carrot: 1 });
    assert.equal(getStoredQuestStatus(player, "guide", "single"), "done");
    assert.equal(a.countEvents("quest"), 1);
    // The terminal node clears the active state: a stale hand-in is refused.
    clock.advance(250);
    await expectHidden("handin");

    // Done non-repeatable: both quest effects are hidden; navigation still works.
    clock.advance(250);
    const doneTalk = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(doneTalk.choices, [{ id: "leave", label: "Leave." }]);
    clock.advance(250);
    await expectHidden("accept");
    await expectHidden("handin");
    const doneLeave = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "leave", clock),
    ) as Record<string, unknown>;
    assert.equal(doneLeave.nodeId, "farewell");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("flag on: a node whose choices are all hidden returns choices: [], stays active, and a bare talk restarts at start", async () => {
  const { runtime, dataDir, clock } = await makeRuntime(
    "all-hidden",
    plazaWorld([guideNpc([ALL_HIDDEN_QUEST], ALL_HIDDEN_TREE)], true),
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const hubChoices = [
      { id: "go", label: "Go." },
      { id: "leave", label: "Leave." },
    ];

    const hub = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<
      string,
      unknown
    >;
    assert.equal(hub.nodeId, "hub");
    assert.deepEqual(hub.choices, hubChoices);

    clock.advance(250);
    const offer = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "go", clock),
    ) as Record<string, unknown>;
    assert.equal(offer.nodeId, "offer");
    assert.deepEqual(offer.choices, [{ id: "accept", label: "Accept." }]);

    clock.advance(250);
    const accepted = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock),
    ) as Record<string, unknown>;
    assert.equal(accepted.nodeId, "offer");
    assert.deepEqual(accepted.choices, []);
    assert.deepEqual(accepted.quest, { npcId: "guide", questId: "single", status: "accepted" });
    assert.deepEqual(a.latestEvent("npc:talk").data.choices, []);
    // The configured node id stays active even though every choice is hidden.
    assert.equal(sessionOf(runtime, "sA").npcDialogueNodes?.guide, "offer");

    clock.advance(250);
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock)),
      UNKNOWN_CHOICE,
    );
    assert.equal(sessionOf(runtime, "sA").npcDialogueNodes?.guide, "offer");

    const restarted = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<
      string,
      unknown
    >;
    assert.equal(restarted.nodeId, "hub");
    assert.deepEqual(restarted.choices, hubChoices);
    assert.equal(sessionOf(runtime, "sA").npcDialogueNodes?.guide, "hub");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("flag on: repeatable done shows accept again, post-effect lists re-filter, and a done hand-in needs a re-accept", async () => {
  const { runtime, dataDir, clock } = await makeRuntime(
    "repeat",
    plazaWorld([guideNpc([REPEAT_QUEST], REPEAT_TREE)], true),
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    const acceptChoice = { id: "accept", label: "Accept." };
    const handinChoice = { id: "handin", label: "Hand in." };
    const leaveChoice = { id: "leave", label: "Leave." };

    // No status with a turnip in hand: accept is offered, hand-in is not.
    player.inventory = { turnip: 1 };
    const firstGreet = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(firstGreet.choices, [acceptChoice, leaveChoice]);

    // Accepting re-filters the result node after the effect: accept hides, hand-in appears.
    clock.advance(250);
    const firstAccept = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock),
    ) as Record<string, unknown>;
    assert.equal(firstAccept.nodeId, "greet");
    assert.deepEqual(firstAccept.choices, [handinChoice, leaveChoice]);
    assert.deepEqual(firstAccept.quest, { npcId: "guide", questId: "repeat", status: "accepted" });
    assert.deepEqual(a.latestEvent("npc:talk").data.choices, [handinChoice, leaveChoice]);
    assert.equal(getStoredQuestStatus(player, "guide", "repeat"), "active");
    assert.deepEqual(player.inventory, { turnip: 1 });

    clock.advance(250);
    const firstHandin = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "handin", clock),
    ) as Record<string, unknown>;
    assert.equal(firstHandin.nodeId, "thanks");
    assert.deepEqual(firstHandin.choices, []);
    assert.deepEqual(firstHandin.quest, { npcId: "guide", questId: "repeat", status: "completed" });
    assert.equal(getStoredQuestStatus(player, "guide", "repeat"), "done");
    assert.deepEqual(player.inventory, { carrot: 1 });

    // Done: accept is visible again, even before the repeatable quest is re-accepted.
    clock.advance(250);
    const doneGreet = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(doneGreet.choices, [acceptChoice, leaveChoice]);

    // With a turnip ready, a done repeatable hand-in is still hidden until re-accept.
    player.inventory = { carrot: 1, turnip: 1 };
    clock.advance(250);
    const doneWithItem = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(doneWithItem.choices, [acceptChoice, leaveChoice]);
    clock.advance(250);
    const eventsBefore = a.countEvents("npc:talk");
    const questEventsBefore = a.countEvents("quest");
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "handin", clock)),
      UNKNOWN_CHOICE,
    );
    assert.equal(a.countEvents("npc:talk"), eventsBefore);
    assert.equal(a.countEvents("quest"), questEventsBefore);
    assert.equal(getStoredQuestStatus(player, "guide", "repeat"), "done");
    assert.deepEqual(player.inventory, { carrot: 1, turnip: 1 });

    // The rejected send stamped no cooldown: re-accepting succeeds immediately and
    // the post-effect list offers the ready hand-in again.
    const reaccept = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock),
    ) as Record<string, unknown>;
    assert.equal(reaccept.nodeId, "greet");
    assert.deepEqual(reaccept.choices, [handinChoice, leaveChoice]);
    assert.deepEqual(reaccept.quest, { npcId: "guide", questId: "repeat", status: "accepted" });
    assert.equal(getStoredQuestStatus(player, "guide", "repeat"), "active");

    clock.advance(250);
    const secondHandin = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "handin", clock),
    ) as Record<string, unknown>;
    assert.equal(secondHandin.nodeId, "thanks");
    assert.deepEqual(secondHandin.quest, { npcId: "guide", questId: "repeat", status: "completed" });
    assert.deepEqual(player.inventory, { carrot: 2 });
    assert.equal(getStoredQuestStatus(player, "guide", "repeat"), "done");

    clock.advance(250);
    const doneAgain = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(doneAgain.choices, [acceptChoice, leaveChoice]);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("flag on: multi-item readiness requires every stack, partial hand-ins are hidden, and completion stays all-or-nothing", async () => {
  const { runtime, dataDir, clock } = await makeRuntime(
    "multi",
    plazaWorld([guideNpc([MULTI_QUEST], MULTI_TREE)], true),
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    const acceptChoice = { id: "accept", label: "Accept." };
    const handinChoice = { id: "handin", label: "Hand in." };
    const leaveChoice = { id: "leave", label: "Leave." };

    const greet = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(greet.choices, [acceptChoice, leaveChoice]);
    clock.advance(250);
    const accepted = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(accepted.choices, []);
    assert.equal(getStoredQuestStatus(player, "guide", "multi"), "active");

    // Active without items, with one stack, and with a partial second stack: only leave.
    clock.advance(250);
    assert.deepEqual(
      (successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<string, unknown>)
        .choices,
      [leaveChoice],
    );
    player.inventory = { turnip: 1 };
    clock.advance(250);
    assert.deepEqual(
      (successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<string, unknown>)
        .choices,
      [leaveChoice],
    );
    player.inventory = { turnip: 1, carrot: 1 };
    clock.advance(250);
    assert.deepEqual(
      (successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<string, unknown>)
        .choices,
      [leaveChoice],
    );

    // A partial hand-in is refused as unknown without consuming anything, and
    // leaves the node and cooldown untouched (the available leave works at once).
    clock.advance(250);
    const partialEvents = a.countEvents("npc:talk");
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "handin", clock)),
      UNKNOWN_CHOICE,
    );
    assert.equal(a.countEvents("npc:talk"), partialEvents);
    assert.deepEqual(player.inventory, { turnip: 1, carrot: 1 });
    assert.equal(getStoredQuestStatus(player, "guide", "multi"), "active");
    const leaveAfterPartial = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "leave", clock),
    ) as Record<string, unknown>;
    assert.equal(leaveAfterPartial.nodeId, "farewell");

    // Every stack present: the hand-in is offered and consumes all stacks atomically.
    player.inventory = { turnip: 1, carrot: 2 };
    clock.advance(250);
    const ready = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(ready.choices, [handinChoice, leaveChoice]);
    assert.deepEqual(a.latestEvent("npc:talk").data.choices, [handinChoice, leaveChoice]);
    clock.advance(250);
    const completed = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "handin", clock),
    ) as Record<string, unknown>;
    assert.equal(completed.nodeId, "thanks");
    assert.deepEqual(completed.choices, []);
    assert.deepEqual(completed.quest, { npcId: "guide", questId: "multi", status: "completed" });
    assert.equal(getStoredQuestStatus(player, "guide", "multi"), "done");
    assert.deepEqual(player.inventory, { tomato: 1 });
    assert.equal(a.countEvents("quest"), 2);
    assert.equal(a.latestEvent("quest").data.status, "completed");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("flag on: a locked cross-NPC prerequisite hides accept until the prerequisite is done", async () => {
  const guide = guideNpc([FIRST_QUEST], GUIDE_CHAIN_TREE);
  const elder = guideNpc([SECOND_QUEST], ELDER_CHAIN_TREE, {
    id: "elder",
    name: "Elder",
    kind: "elder",
    route: [{ ...ELDER_POSE }],
  });
  const { runtime, dataDir, clock } = await makeRuntime(
    "prerequisite",
    plazaWorld([guide, elder], true),
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const player = runtime.state.players[PLAYER_A]!;
    const acceptFirst = { id: "accept-first", label: "Accept first." };
    const completeFirst = { id: "complete-first", label: "Complete first." };
    const acceptSecond = { id: "accept-second", label: "Accept second." };
    const completeSecond = { id: "complete-second", label: "Complete second." };
    const leave = { id: "leave", label: "Leave." };

    // Elder's accept is prerequisite-locked at first; a direct send is hidden.
    const lockedTalk = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "elder", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(lockedTalk.choices, [leave]);
    clock.advance(250);
    const beforeLocked = {
      quests: plain(player.quests ?? {}),
      inventory: plain(player.inventory),
      events: a.countEvents("npc:talk"),
    };
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sA", PLAYER_A, "elder", "accept-second", clock)),
      UNKNOWN_CHOICE,
    );
    assert.deepEqual(
      { quests: plain(player.quests ?? {}), inventory: plain(player.inventory), events: a.countEvents("npc:talk") },
      beforeLocked,
    );
    // No cooldown stamp and no node change: leave succeeds immediately.
    const lockedLeave = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "elder", "leave", clock),
    ) as Record<string, unknown>;
    assert.equal(lockedLeave.nodeId, "farewell");

    // Guide's accept is available; accepting hides it while active.
    clock.advance(250);
    const guideTalk = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(guideTalk.choices, [acceptFirst, leave]);
    clock.advance(250);
    const guideAccept = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "accept-first", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(guideAccept.choices, [leave]);
    assert.equal(getStoredQuestStatus(player, "guide", "first"), "active");

    // The prerequisite is only active: the elder's accept stays hidden.
    clock.advance(250);
    assert.deepEqual(
      (successResultOf(await talkAs(runtime, "sA", PLAYER_A, "elder", clock)) as Record<string, unknown>)
        .choices,
      [leave],
    );

    // Complete the prerequisite, then the elder's accept unlocks.
    player.inventory = { turnip: 1 };
    clock.advance(250);
    const readyFirst = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(readyFirst.choices, [completeFirst, leave]);
    clock.advance(250);
    const firstDone = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "complete-first", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(firstDone.choices, [leave]);
    assert.equal(getStoredQuestStatus(player, "guide", "first"), "done");
    assert.deepEqual(player.inventory, { carrot: 1 });

    clock.advance(250);
    const unlocked = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "elder", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(unlocked.choices, [acceptSecond, leave]);
    assert.deepEqual(a.latestEvent("npc:talk").data.choices, [acceptSecond, leave]);

    // Accepting the unlocked quest re-filters the node after the effect: with the
    // carrot already in hand, the complete choice appears and completes the chain.
    clock.advance(250);
    const elderAccept = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "elder", "accept-second", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(elderAccept.choices, [completeSecond, leave]);
    assert.equal(getStoredQuestStatus(player, "elder", "second"), "active");
    clock.advance(250);
    const secondDone = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "elder", "complete-second", clock),
    ) as Record<string, unknown>;
    assert.deepEqual(secondDone.choices, [leave]);
    assert.deepEqual(secondDone.quest, { npcId: "elder", questId: "second", status: "completed" });
    assert.equal(getStoredQuestStatus(player, "elder", "second"), "done");
    assert.deepEqual(player.inventory, { tomato: 1 });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("flag on: two players on the same node see different choices and cannot send the other's", async () => {
  const { runtime, dataDir, clock } = await makeRuntime(
    "per-player",
    plazaWorld([guideNpc([SINGLE_QUEST], SINGLE_TREE)], true),
  );
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const playerA = runtime.state.players[PLAYER_A]!;
    const playerB = runtime.state.players[PLAYER_B]!;
    setStoredQuestStatus(playerA, "guide", "single", "active");
    playerA.inventory = { turnip: 2 };
    playerB.inventory = {};

    // Ada sees the ready hand-in; Bob at the same node sees the accept.
    clock.advance(250);
    const adaTalk = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(adaTalk.choices, [
      { id: "handin", label: "Hand in." },
      { id: "leave", label: "Leave." },
    ]);
    // Bob's transport observes Ada's speaker-filtered list.
    assert.equal(b.latestEvent("npc:talk").data.from, PLAYER_A);
    assert.deepEqual(b.latestEvent("npc:talk").data.choices, adaTalk.choices);

    const bobTalk = successResultOf(await talkAs(runtime, "sB", PLAYER_B, "guide", clock)) as Record<
      string,
      unknown
    >;
    assert.deepEqual(bobTalk.choices, [
      { id: "accept", label: "Accept." },
      { id: "leave", label: "Leave." },
    ]);
    // Ada's transport observes Bob's speaker-filtered list.
    assert.equal(a.latestEvent("npc:talk").data.from, PLAYER_B);
    assert.deepEqual(a.latestEvent("npc:talk").data.choices, bobTalk.choices);

    // Bob sends a choice that is visible only to Ada: hidden for the sender.
    clock.advance(250);
    const bobBefore = {
      quests: plain(playerB.quests ?? {}),
      inventory: plain(playerB.inventory),
      talkEventsA: a.countEvents("npc:talk"),
      talkEventsB: b.countEvents("npc:talk"),
    };
    const adaBefore = { quests: plain(playerA.quests ?? {}), inventory: plain(playerA.inventory) };
    assert.deepEqual(
      failureOf(await talkChoiceAs(runtime, "sB", PLAYER_B, "guide", "handin", clock)),
      UNKNOWN_CHOICE,
    );
    assert.deepEqual(
      {
        quests: plain(playerB.quests ?? {}),
        inventory: plain(playerB.inventory),
        talkEventsA: a.countEvents("npc:talk"),
        talkEventsB: b.countEvents("npc:talk"),
      },
      bobBefore,
    );
    assert.deepEqual(
      { quests: plain(playerA.quests ?? {}), inventory: plain(playerA.inventory) },
      adaBefore,
    );

    // Bob's rejected send stamped no cooldown: his available leave succeeds at once.
    const bobLeave = successResultOf(
      await talkChoiceAs(runtime, "sB", PLAYER_B, "guide", "leave", clock),
    ) as Record<string, unknown>;
    assert.equal(bobLeave.nodeId, "farewell");

    // Ada's own available hand-in still succeeds and completes her quest.
    clock.advance(250);
    const adaHandin = successResultOf(
      await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "handin", clock),
    ) as Record<string, unknown>;
    assert.equal(adaHandin.nodeId, "thanks");
    assert.deepEqual(adaHandin.quest, { npcId: "guide", questId: "single", status: "completed" });
    assert.deepEqual(playerA.inventory, { carrot: 1 });
    assert.deepEqual(playerB.inventory, {});
    assert.deepEqual(playerB.quests ?? {}, {});
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("flag on: quest-free dialogue trees, linear dialogue and dialogue-tree-free NPCs are unaffected", async () => {
  const run = async (flag: boolean | undefined) => {
    const world = plazaWorld([guideNpc([], PLAIN_FILTER_TREE), linearNpc()], flag);
    const { runtime, dataDir, clock } = await makeRuntime(`plain-${String(flag)}`, world);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      const first = successResultOf(await talkAs(runtime, "sA", PLAYER_A, "guide", clock));
      clock.advance(250);
      const second = successResultOf(
        await talkChoiceAs(runtime, "sA", PLAYER_A, "guide", "ok", clock),
      );
      clock.advance(250);
      const linear = await talkAs(runtime, "sA", PLAYER_A, "linear", clock);
      return {
        first,
        second,
        linear: linear.ok ? { ok: true, result: linear.result } : linear,
        guideEvents: a.events("npc:talk").map((event) => ({ ...event.data, at: undefined })),
      };
    } finally {
      await runtime.dispose();
      await rm(dataDir, { recursive: true, force: true });
    }
  };
  const off = await run(undefined);
  const on = await run(true);
  assert.deepEqual(on, off);
  assert.deepEqual((on.first as Record<string, unknown>).choices, [{ id: "ok", label: "OK." }]);
  assert.equal(on.linear.ok, true);
  assert.equal(
    "choices" in ((on.linear as { result?: Record<string, unknown> }).result ?? {}),
    false,
    "linear dialogue never gains a choices field",
  );
});
