import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_HUB_PORTALS,
  type HubChatEventData,
  type HubInterestPayload,
  type HubWorldDefinition,
} from "../src/index.js";
import {
  ALLOW_ALL,
  MockTransport,
  NOW,
  PLAYER_A,
  PLAYER_A_KEYS,
  PLAYER_B,
  PLAYER_B_KEYS,
  PLAYER_C,
  PLAYER_C_KEYS,
  authFor,
  buildHost,
  commandFor,
  joinAs,
  makeClock,
  openRuntime,
  tempDir,
  TWO_PORTALS,
  type TestClock,
} from "./support.js";

async function command(
  runtime: Awaited<ReturnType<typeof openRuntime>>,
  sessionId: string,
  pubkey: string,
  type: string,
  payload: unknown,
  clock: TestClock,
  overrides: { commandId?: string } = {},
) {
  return runtime.handleCommand(
    sessionId,
    commandFor(runtime, pubkey, type, payload as never, clock.nowSeconds(), overrides),
  );
}

test("join requires a single-use session proof and builds the interest payload", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir);
  const runtime = await openRuntime(host, { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();

    const missing = await runtime.joinSession("s-x", new MockTransport(), { pubkey: PLAYER_A });
    assert.deepEqual(missing, { ok: false, reason: "auth_required" });
    const badKey = await runtime.joinSession("s-y", new MockTransport(), { pubkey: "not-a-pubkey", auth: {} });
    assert.deepEqual(badKey, { ok: false, reason: "invalid_player_pubkey" });

    const authA = authFor(runtime, PLAYER_A_KEYS, clock.nowSeconds());
    assert.deepEqual(await runtime.joinSession("s-a", transportA, { pubkey: PLAYER_A, name: "Ada", auth: authA }), {
      ok: true,
    });
    const interestA = transportA.latest("world:interest") as HubInterestPayload;
    assert.equal(interestA.worldId, "commons");
    assert.equal(interestA.shardId, "main");
    assert.equal(interestA.tick, 0);
    assert.equal(interestA.worldTimeSeconds, 0);
    assert.equal(interestA.serverTime, NOW);
    assert.deepEqual(interestA.self, { pubkey: PLAYER_A, name: "Ada", x: 0, z: 0, yaw: 0 });
    assert.deepEqual(interestA.players, []);
    assert.deepEqual(interestA.props, []);
    assert.deepEqual(interestA.portals, DEFAULT_HUB_PORTALS);
    assert.equal(interestA.revision, 0);
    assert.deepEqual(interestA.history, [
      {
        revision: 0,
        at: NOW,
        authorPubkey: host.keypair.pubkey,
        authorName: "The Commons",
        opCount: 0,
      },
    ]);

    // The same proof cannot be replayed, and the same pubkey cannot join twice.
    const replay = await runtime.joinSession("s-replay", new MockTransport(), {
      pubkey: PLAYER_A,
      name: "Ada",
      auth: authA,
    });
    assert.deepEqual(replay, { ok: false, reason: "auth_replayed" });
    const secondSession = await joinAs(runtime, new MockTransport(), PLAYER_A_KEYS, "Ada", clock);
    assert.deepEqual(secondSession.result, { ok: false, reason: "already_joined" });

    // A second player sees Ada and is seen by her.
    const joinedB = await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    assert.deepEqual(joinedB.result, { ok: true });
    assert.deepEqual(transportB.latest("world:interest").self, { pubkey: PLAYER_B, name: "Ben", x: 0, z: 0, yaw: 0 });
    assert.deepEqual(transportB.latest("world:interest").players, [
      { pubkey: PLAYER_A, name: "Ada", x: 0, z: 0, yaw: 0 },
    ]);
    assert.deepEqual(transportA.latest("world:interest").players, [
      { pubkey: PLAYER_B, name: "Ben", x: 0, z: 0, yaw: 0 },
    ]);

    await runtime.leaveSession("s-a");
    assert.deepEqual(transportB.latest("world:interest").players, []);
    assert.equal(runtime.playerCount, 1);
  } finally {
    await runtime.dispose();
  }
});

test("join enforces ban, capacity and display-name cleaning", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, {
    worlds: [{ worldId: "commons", name: "The Commons", kind: "hub", playerCapacity: 1 }],
  });
  const runtime = await openRuntime(host, {
    clock,
    moderation: { isBanned: (pubkey) => pubkey === PLAYER_C, isMuted: () => false },
  });
  try {
    const banned = await joinAs(runtime, new MockTransport(), PLAYER_C_KEYS, "Eve", clock);
    assert.deepEqual(banned.result, { ok: false, reason: "banned" });
    // A banned player's proof was refused before consumption.
    assert.equal(runtime.ledger.authProofCount, 0);

    const transportA = new MockTransport();
    const joinedA = await joinAs(runtime, transportA, PLAYER_A_KEYS, "  Ada \n Lovelace  ", clock, { sessionId: "s-a" });
    assert.deepEqual(joinedA.result, { ok: true });
    assert.equal(transportA.latest("world:interest").self.name, "Ada Lovelace");

    const joinedB = await joinAs(runtime, new MockTransport(), PLAYER_B_KEYS, "Ben", clock);
    assert.deepEqual(joinedB.result, { ok: false, reason: "world_full" });
  } finally {
    await runtime.dispose();
  }
});

test("move clamps to bounds, normalises yaw, rate-limits and broadcasts to interest", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });

    const moved = await command(runtime, "s-a", PLAYER_A, "move", { x: 3, z: 4, yaw: 90 }, clock);
    assert.equal(moved.ok, true);
    if (!moved.ok) return;
    assert.deepEqual(moved.result, { x: 3, z: 4, yaw: 90 });
    assert.equal((moved as any).x, 3);
    assert.deepEqual(transportB.latest("world:interest").players, [
      { pubkey: PLAYER_A, name: "Ada", x: 3, z: 4, yaw: 90 },
    ]);
    assert.deepEqual(transportA.latest("world:interest").self, { pubkey: PLAYER_A, name: "Ada", x: 3, z: 4, yaw: 90 });

    // Within 50 ms another move is refused and leaves the position unchanged.
    const tooFast = await command(runtime, "s-a", PLAYER_A, "move", { x: 5, z: 5 }, clock);
    assert.equal(tooFast.ok, false);
    if (!tooFast.ok) assert.equal(tooFast.code, "move_rate_limited");
    assert.deepEqual(runtime.state.players[PLAYER_A]!.x, 3);
    clock.advanceSeconds(0.05);
    const clamped = await command(runtime, "s-a", PLAYER_A, "move", { x: 999, z: -999, yaw: 450 }, clock);
    assert.equal(clamped.ok, true);
    if (clamped.ok) assert.deepEqual(clamped.result, { x: 24, z: -24, yaw: 90 });
    clock.advanceSeconds(0.1);
    const wrapped = await command(runtime, "s-a", PLAYER_A, "move", { x: 0, z: 0, yaw: -90 }, clock);
    assert.equal(wrapped.ok, true);
    if (wrapped.ok) assert.deepEqual(wrapped.result, { x: 0, z: 0, yaw: 270 });

    // Invalid payloads fail with move_invalid and never change state.
    for (const payload of [
      {},
      { x: "3", z: 4 },
      { x: 1 },
      { x: 1, z: 2, yaw: "north" },
      { x: Number.NaN, z: 0 },
    ]) {
      const bad = await command(runtime, "s-a", PLAYER_A, "move", payload, clock);
      assert.equal(bad.ok, false, JSON.stringify(payload));
      if (!bad.ok) assert.equal(bad.code, "move_invalid");
    }
    assert.equal(runtime.state.players[PLAYER_A]!.x, 0);
    assert.equal(runtime.state.players[PLAYER_A]!.z, 0);
    assert.equal(runtime.state.players[PLAYER_A]!.yaw, 270);
  } finally {
    await runtime.dispose();
  }
});

test("players outside interest range are filtered out and reappear when they come back", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    assert.equal(transportA.latest("world:interest").players.length, 1);

    // Ben walks beyond the exit radius (16): Ada no longer receives him.
    clock.advanceSeconds(0.1);
    const far = await command(runtime, "s-b", PLAYER_B, "move", { x: 20, z: 0 }, clock);
    assert.equal(far.ok, true);
    assert.deepEqual(transportA.latest("world:interest").players, []);
    assert.deepEqual(transportB.latest("world:interest").players, []);

    // Ben walks back inside the enter radius (12): both see each other again.
    clock.advanceSeconds(0.1);
    const near = await command(runtime, "s-b", PLAYER_B, "move", { x: 10, z: 0 }, clock);
    assert.equal(near.ok, true);
    assert.deepEqual(transportA.latest("world:interest").players, [
      { pubkey: PLAYER_B, name: "Ben", x: 10, z: 0, yaw: 0 },
    ]);
    assert.deepEqual(transportB.latest("world:interest").players, [
      { pubkey: PLAYER_A, name: "Ada", x: 0, z: 0, yaw: 0 },
    ]);

    // A hysteresis band (between enter 12 and exit 16) keeps an already-visible player visible.
    clock.advanceSeconds(0.1);
    const band = await command(runtime, "s-b", PLAYER_B, "move", { x: 14, z: 0 }, clock);
    assert.equal(band.ok, true);
    assert.equal(transportA.latest("world:interest").players.length, 1);
  } finally {
    await runtime.dispose();
  }
});

test("chat validates, rate-limits and broadcasts hub:chat to every session", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    transportA.messages.length = 0;
    transportB.messages.length = 0;

    const sent = await command(runtime, "s-a", PLAYER_A, "chat", { text: "  hello there  " }, clock);
    assert.equal(sent.ok, true);
    if (!sent.ok) return;
    const expected: HubChatEventData = { from: PLAYER_A, name: "Ada", text: "hello there", at: NOW };
    assert.deepEqual(sent.result, expected);
    for (const transport of [transportA, transportB]) {
      assert.deepEqual(transport.events(), [{ type: "hub:chat", data: expected }]);
    }
    // Chat does not change revisions or trigger interest refreshes.
    assert.equal(runtime.state.revision, 0);
    assert.equal(transportB.count("world:interest"), 0);

    const tooFast = await command(runtime, "s-a", PLAYER_A, "chat", { text: "again" }, clock);
    assert.equal(tooFast.ok, false);
    if (!tooFast.ok) assert.equal(tooFast.code, "chat_rate_limited");
    clock.advanceSeconds(0.4);
    const again = await command(runtime, "s-a", PLAYER_A, "chat", { text: "again" }, clock);
    assert.equal(again.ok, true);

    // Validation failures never emit events.
    transportA.messages.length = 0;
    transportB.messages.length = 0;
    const failures: Array<[unknown, string]> = [
      [{}, "invalid_payload"],
      [{ text: 5 }, "invalid_payload"],
      [{ text: "   " }, "chat_empty"],
      [{ text: "line one\nline two" }, "invalid_chat_text"],
      [{ text: "a".repeat(241) }, "chat_too_long"],
    ];
    for (const [payload, code] of failures) {
      clock.advanceSeconds(1);
      const result = await command(runtime, "s-a", PLAYER_A, "chat", payload, clock);
      assert.equal(result.ok, false, JSON.stringify(payload));
      if (!result.ok) assert.equal(result.code, code);
    }
    assert.equal(transportA.events().length, 0);
    assert.equal(transportB.events().length, 0);

    // The limit counts Unicode code points: 240 emoji fit, 241 do not.
    clock.advanceSeconds(1);
    const emoji = await command(runtime, "s-a", PLAYER_A, "chat", { text: "😀".repeat(240) }, clock);
    assert.equal(emoji.ok, true);
    clock.advanceSeconds(1);
    const tooManyEmoji = await command(runtime, "s-a", PLAYER_A, "chat", { text: "😀".repeat(241) }, clock);
    assert.equal(tooManyEmoji.ok, false);
    if (!tooManyEmoji.ok) assert.equal(tooManyEmoji.code, "chat_too_long");
  } finally {
    await runtime.dispose();
  }
});

test("muted players can join and move but chat, prompts, edits and rollbacks return muted", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), {
    clock,
    moderation: { isBanned: () => false, isMuted: (pubkey) => pubkey === PLAYER_A },
  });
  try {
    const transportA = new MockTransport();
    const joined = await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    assert.deepEqual(joined.result, { ok: true });
    const moved = await command(runtime, "s-a", PLAYER_A, "move", { x: 1, z: 1 }, clock);
    assert.equal(moved.ok, true);
    const chat = await command(runtime, "s-a", PLAYER_A, "chat", { text: "hi" }, clock);
    assert.equal(chat.ok, false);
    if (!chat.ok) assert.equal(chat.code, "muted");
    const prompt = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "place bench at 1 1" }, clock);
    assert.equal(prompt.ok, false);
    if (!prompt.ok) assert.equal(prompt.code, "muted");
    const edit = await command(
      runtime,
      "s-a",
      PLAYER_A,
      "edit",
      { ops: [{ op: "placeProp", prop: { kind: "cube", x: 1, z: 1 } }] },
      clock,
    );
    assert.equal(edit.ok, false);
    if (!edit.ok) assert.equal(edit.code, "muted");
    assert.equal(runtime.state.revision, 0);
    assert.equal(runtime.propCount, 0);
    assert.equal(transportA.events().length, 0);
  } finally {
    await runtime.dispose();
  }
});

test("enterPortal returns the configured Play target and never changes world state", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const world: HubWorldDefinition = {
    worldId: "commons",
    name: "The Commons",
    kind: "hub",
    portals: TWO_PORTALS,
  };
  const runtime = await openRuntime(buildHost(dir, { worlds: [world] }), { clock });
  try {
    const transportA = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    transportA.messages.length = 0;

    const result = await command(runtime, "s-a", PLAYER_A, "enterPortal", { portalId: "portal-arena" }, clock);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const portal = {
      id: "portal-arena",
      label: "Arena",
      x: -8,
      z: -14,
      yaw: 0,
      target: { kind: "play", gameName: "Arena", url: "http://localhost:3100/play" },
    };
    assert.deepEqual(result.result, { ok: true, portal });
    // Flattened onto the response too.
    assert.deepEqual((result as any).portal, portal);
    assert.equal(runtime.state.revision, 0);
    assert.equal(transportA.messages.length, 0);

    const orbs = await command(runtime, "s-a", PLAYER_A, "enterPortal", { portalId: "portal-orbs" }, clock);
    assert.equal(orbs.ok, true);
    if (orbs.ok) assert.deepEqual((orbs.result as any).portal.target, {
      kind: "play",
      gameName: "Orb Collect",
      url: "http://localhost:3100/play",
    });

    const unknown = await command(runtime, "s-a", PLAYER_A, "enterPortal", { portalId: "portal-nope" }, clock);
    assert.equal(unknown.ok, false);
    if (!unknown.ok) {
      assert.equal(unknown.code, "portal_unknown");
      assert.equal((unknown as any).reason, "portal_unknown");
    }
    const missing = await command(runtime, "s-a", PLAYER_A, "enterPortal", {}, clock);
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.equal(missing.code, "invalid_payload");
  } finally {
    await runtime.dispose();
  }
});

test("tick advances the clock and sends interest to every connected session", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    transportA.messages.length = 0;
    transportB.messages.length = 0;
    runtime.tick(100);
    assert.equal(runtime.clock.tick, 1);
    assert.equal(runtime.clock.elapsedSeconds, 0.1);
    assert.equal(transportA.count("world:interest"), 1);
    assert.equal(transportB.count("world:interest"), 1);
    assert.equal(transportA.latest("world:interest").tick, 1);
    // Invalid dt is ignored.
    runtime.tick(0);
    runtime.tick(Number.NaN);
    assert.equal(runtime.clock.tick, 1);
    assert.equal(transportA.count("world:interest"), 1);
  } finally {
    await runtime.dispose();
  }
});

test("kick closes the transport, removes the session and keeps props and revisions", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    const placed = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "place bench at 4 -3" }, clock);
    assert.equal(placed.ok, true);

    assert.equal(runtime.kick(PLAYER_A, "cool off"), true);
    assert.deepEqual(transportA.closed, { code: 4001, reason: "cool off" });
    assert.equal(runtime.playerCount, 1);
    assert.deepEqual(transportB.latest("world:interest").players, []);
    assert.equal(runtime.state.revision, 1);
    assert.equal(runtime.propCount, 1);
    assert.equal(runtime.kick(PLAYER_A), false);
    assert.equal(runtime.kick("not-a-pubkey"), false);
  } finally {
    await runtime.dispose();
  }
});

test("unknown commands and unjoined sessions are rejected without touching state", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), { clock });
  try {
    const transport = new MockTransport();
    await joinAs(runtime, transport, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    const unjoined = await command(runtime, "s-ghost", PLAYER_A, "move", { x: 1, z: 1 }, clock);
    assert.equal(unjoined.ok, false);
    if (!unjoined.ok) assert.equal(unjoined.code, "not_joined");

    const unknown = await command(runtime, "s-a", PLAYER_A, "fly", { x: 1, z: 1 }, clock);
    assert.equal(unknown.ok, false);
    if (!unknown.ok) assert.equal(unknown.code, "unknown_command");

    // Identity mismatch: Ben's command sent on Ada's session.
    const mismatch = await runtime.handleCommand(
      "s-a",
      commandFor(runtime, PLAYER_B, "move", { x: 1, z: 1 }, clock.nowSeconds()),
    );
    assert.equal(mismatch.ok, false);
    if (!mismatch.ok) assert.equal(mismatch.code, "identity_mismatch");
    assert.deepEqual(runtime.state.players[PLAYER_A]!.x, 0);
  } finally {
    await runtime.dispose();
  }
});

test("invalid interest for a disconnected player and send failures do not break other sessions", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), { clock, moderation: ALLOW_ALL });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    transportA.failNextSend = true;
    const originalError = console.error;
    console.error = () => undefined;
    try {
      const moved = await command(runtime, "s-b", PLAYER_B, "move", { x: 2, z: 2 }, clock);
      assert.equal(moved.ok, true);
      assert.equal(transportB.latest("world:interest").players[0].x, 0);
    } finally {
      console.error = originalError;
    }
    // Ada's failed send is isolated: Ben still got his interest, and Ada recovers on the next send.
    clock.advanceSeconds(0.1);
    const again = await command(runtime, "s-b", PLAYER_B, "move", { x: 3, z: 3 }, clock);
    assert.equal(again.ok, true);
    assert.deepEqual(transportA.latest("world:interest").players, [
      { pubkey: PLAYER_B, name: "Ben", x: 3, z: 3, yaw: 0 },
    ]);
  } finally {
    await runtime.dispose();
  }
});
