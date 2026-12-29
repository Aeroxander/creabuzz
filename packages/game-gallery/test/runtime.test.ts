import assert from "node:assert/strict";
import { test } from "node:test";
import type { HostedWorldModeration } from "@creaton/game-world-sdk";
import {
  MODERATION_KICK_CLOSE_CODE,
  type GalleryTagView,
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
} from "./support.js";

async function withMutedErrors<T>(fn: () => T | Promise<T>): Promise<T> {
  const original = console.error;
  console.error = () => undefined;
  try {
    return await fn();
  } finally {
    console.error = original;
  }
}

test("join requires a kind-27000 proof bound to this host, world and shard, and consumes it once", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), { clock });
  try {
    const noAuth = await runtime.joinSession("s-no-auth", new MockTransport(), { pubkey: PLAYER_A, name: "Ada" });
    assert.deepEqual(noAuth, { ok: false, reason: "auth_required" });

    const now = clock.nowSeconds();
    const rejected: Array<{ name: string; pubkey?: string; auth: unknown; reason: string }> = [
      {
        name: "other server",
        auth: authFor(runtime, PLAYER_A_KEYS, now, { serverId: "another-host" }),
        reason: "auth_wrong_server",
      },
      {
        name: "other world",
        auth: authFor(runtime, PLAYER_A_KEYS, now, { worldId: "tag-wall" }),
        reason: "auth_wrong_world",
      },
      {
        name: "other shard",
        auth: authFor(runtime, PLAYER_A_KEYS, now, { shardId: "shard-2" }),
        reason: "auth_wrong_shard",
      },
      {
        name: "wrong purpose",
        auth: authFor(runtime, PLAYER_A_KEYS, now, { purpose: "export" }),
        reason: "auth_wrong_purpose",
      },
      {
        name: "wrong player",
        auth: authFor(runtime, PLAYER_B_KEYS, now),
        reason: "auth_wrong_player",
      },
      {
        name: "expired",
        auth: authFor(runtime, PLAYER_A_KEYS, now, { issuedAt: now - 200, expiresAt: now - 100 }),
        reason: "auth_expired",
      },
      {
        name: "lifetime too long",
        auth: authFor(runtime, PLAYER_A_KEYS, now, { issuedAt: now, expiresAt: now + 400 }),
        reason: "auth_lifetime_too_long",
      },
      {
        name: "issued in the future",
        auth: authFor(runtime, PLAYER_A_KEYS, now, { issuedAt: now + 61, expiresAt: now + 120 }),
        reason: "auth_not_yet_valid",
      },
      { name: "not an event", auth: "not-a-signed-event", reason: "auth_invalid" },
    ];
    for (const entry of rejected) {
      const transport = new MockTransport();
      const result = await runtime.joinSession(`s-${entry.name}`, transport, {
        pubkey: entry.pubkey ?? PLAYER_A,
        name: "Ada",
        auth: entry.auth,
      });
      assert.deepEqual(result, { ok: false, reason: entry.reason }, entry.name);
      assert.equal(transport.messages.length, 0, entry.name);
    }
    assert.equal(runtime.playerCount, 0);
    assert.deepEqual(runtime.activePubkeys, []);
    assert.deepEqual(Object.keys(runtime.state.players), []);
    assert.equal(runtime.ledger.authProofCount, 0);
    assert.equal(runtime.tagCount, 0);

    // Rejected attempts did not burn these proofs: the same proof still joins
    // once the scope matches. A second delivery is refused as a replay.
    const goodAuth = authFor(runtime, PLAYER_A_KEYS, clock.nowSeconds());
    const transport = new MockTransport();
    const joined = await runtime.joinSession("s-a", transport, { pubkey: PLAYER_A, name: "Ada", auth: goodAuth });
    assert.deepEqual(joined, { ok: true });
    assert.equal(runtime.playerCount, 1);
    assert.deepEqual(runtime.activePubkeys, [PLAYER_A]);
    assert.equal(runtime.ledger.authProofCount, 1);
    assert.deepEqual(runtime.ledger.authProofSet, new Set([goodAuth.id]));
    assert.equal(runtime.state.players[PLAYER_A]?.name, "Ada");

    const self = transport.latest("world:interest");
    assert.deepEqual(self.self, { pubkey: PLAYER_A, name: "Ada" });
    assert.deepEqual(self.players, []);
    assert.deepEqual(self.tags, []);
    assert.equal(self.worldId, "gallery");
    assert.equal(self.shardId, "main");

    const replayTransport = new MockTransport();
    const replay = await runtime.joinSession("s-a-replay", replayTransport, {
      pubkey: PLAYER_A,
      name: "Ada",
      auth: goodAuth,
    });
    assert.deepEqual(replay, { ok: false, reason: "auth_replayed" });
    assert.equal(replayTransport.messages.length, 0);
    assert.equal(runtime.playerCount, 1);
    assert.equal(runtime.ledger.authProofCount, 1);

    // A proof for another pubkey cannot join as this player even when the
    // envelope's claimed pubkey matches the proof it was built for.
    const wrongPlayerProof = authFor(runtime, PLAYER_B_KEYS, clock.nowSeconds());
    const wrongPlayer = await runtime.joinSession("s-wrong-player", new MockTransport(), {
      pubkey: PLAYER_A,
      name: "Ada",
      auth: wrongPlayerProof,
    });
    assert.deepEqual(wrongPlayer, { ok: false, reason: "auth_wrong_player" });
    assert.equal(runtime.ledger.hasAuthProof(wrongPlayerProof.id), false);
    assert.equal(runtime.playerCount, 1);
  } finally {
    await runtime.dispose();
  }
});

test("banned players are refused before proof consumption; muted players can read and remove own tags but cannot post", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const banned = new Set<string>();
  const muted = new Set<string>();
  const moderation: HostedWorldModeration = {
    isBanned: (pubkey) => banned.has(pubkey),
    isMuted: (pubkey) => muted.has(pubkey),
  };
  const runtime = await openRuntime(buildHost(dir), { clock, moderation });
  try {
    banned.add(PLAYER_A);
    const bannedProof = authFor(runtime, PLAYER_A_KEYS, clock.nowSeconds());
    // Ban check happens before auth validation/consumption: even a missing proof
    // reports "banned", and the proof below stays unused.
    assert.deepEqual(
      await runtime.joinSession("s-banned-noauth", new MockTransport(), { pubkey: PLAYER_A, name: "Ada" }),
      { ok: false, reason: "banned" },
    );
    assert.deepEqual(
      await runtime.joinSession("s-banned", new MockTransport(), {
        pubkey: PLAYER_A,
        name: "Ada",
        auth: bannedProof,
      }),
      { ok: false, reason: "banned" },
    );
    assert.equal(runtime.ledger.authProofCount, 0);
    banned.delete(PLAYER_A);

    const transportA = new MockTransport();
    assert.deepEqual(
      await runtime.joinSession("s-a", transportA, { pubkey: PLAYER_A, name: "Ada", auth: bannedProof }),
      { ok: true },
    );

    // Muted players may join and read the wall; the mute only blocks new tags.
    muted.add(PLAYER_B);
    const transportB = new MockTransport();
    const joinedB = await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    assert.deepEqual(joinedB.result, { ok: true });

    const blocked = await runtime.handleCommand(
      joinedB.sessionId,
      commandFor(runtime, PLAYER_B, "postTag", { text: "hello wall" }, clock.nowSeconds()),
    );
    assert.deepEqual(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.code, "muted");
    assert.equal(runtime.tagCount, 0);
    assert.equal(transportA.count("world:event"), 0);
    assert.equal(transportB.count("world:event"), 0);

    muted.delete(PLAYER_B);
    const posted = await runtime.handleCommand(
      joinedB.sessionId,
      commandFor(runtime, PLAYER_B, "postTag", { text: "hello wall" }, clock.nowSeconds()),
    );
    assert.equal(posted.ok, true);
    assert.equal(runtime.tagCount, 1);
    const tag = (posted as { ok: true; result: GalleryTagView }).result;

    // Another player cannot remove it.
    const denied = await runtime.handleCommand(
      "s-a",
      commandFor(runtime, PLAYER_A, "removeTag", { id: tag.id }, clock.nowSeconds()),
    );
    assert.deepEqual(denied.ok, false);
    if (!denied.ok) assert.equal(denied.code, "not_tag_owner");
    assert.equal(runtime.tagCount, 1);

    // A muted player can still remove its own tag (the wall stays tidy).
    muted.add(PLAYER_B);
    const removed = await runtime.handleCommand(
      joinedB.sessionId,
      commandFor(runtime, PLAYER_B, "removeTag", { id: tag.id }, clock.nowSeconds()),
    );
    assert.equal(removed.ok, true);
    assert.equal(runtime.tagCount, 0);
    assert.equal(transportB.count("world:event"), 2);
  } finally {
    await runtime.dispose();
  }
});

test("duplicate sessions and duplicate pubkeys are refused without disturbing the active session", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), { clock });
  try {
    const transportA = new MockTransport();
    const first = await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    assert.deepEqual(first.result, { ok: true });

    // Same pubkey, different session: the new proof is consumed (matching the
    // shared runtime's proof-before-admission order) and no second session appears.
    const secondTransport = new MockTransport();
    const secondAuth = authFor(runtime, PLAYER_A_KEYS, clock.nowSeconds());
    assert.deepEqual(
      await runtime.joinSession("s-a-2", secondTransport, { pubkey: PLAYER_A, name: "Ada", auth: secondAuth }),
      { ok: false, reason: "already_joined" },
    );
    assert.equal(secondTransport.messages.length, 0);
    assert.equal(runtime.playerCount, 1);
    assert.equal(runtime.ledger.authProofCount, 2);
    assert.equal(runtime.ledger.hasAuthProof(secondAuth.id), true);

    // Same session id, different player: refused while the session is live.
    const sessionClashTransport = new MockTransport();
    assert.deepEqual(
      await runtime.joinSession("s-a", sessionClashTransport, {
        pubkey: PLAYER_B,
        name: "Ben",
        auth: authFor(runtime, PLAYER_B_KEYS, clock.nowSeconds()),
      }),
      { ok: false, reason: "already_joined" },
    );
    assert.equal(sessionClashTransport.messages.length, 0);
    assert.deepEqual(runtime.activePubkeys, [PLAYER_A]);
    assert.equal(Object.hasOwn(runtime.state.players, PLAYER_B), false);

    // After the original session leaves, its id and pubkey are free again
    // (each new join still needs a fresh proof).
    await runtime.leaveSession("s-a");
    assert.equal(runtime.playerCount, 0);
    const replacement = await joinAs(runtime, new MockTransport(), PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-a" });
    assert.deepEqual(replacement.result, { ok: true });
    assert.deepEqual(runtime.activePubkeys, [PLAYER_B]);
    assert.equal(runtime.playerCount, 1);
  } finally {
    await runtime.dispose();
  }
});

test("capacity is enforced after proof consumption and the proof stays single-use", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, {
    worlds: [{ worldId: "gallery", name: "The Tag Wall", kind: "gallery", playerCapacity: 1 }],
  });
  const runtime = await openRuntime(host, { clock });
  try {
    const first = await joinAs(runtime, new MockTransport(), PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    assert.deepEqual(first.result, { ok: true });

    // Proof-before-admission: a valid proof for a full world is consumed before
    // the capacity check, matching the shared runtime's guaranteed ordering.
    const blockedAuth = authFor(runtime, PLAYER_B_KEYS, clock.nowSeconds());
    const blockedTransport = new MockTransport();
    assert.deepEqual(
      await runtime.joinSession("s-b", blockedTransport, { pubkey: PLAYER_B, name: "Ben", auth: blockedAuth }),
      { ok: false, reason: "world_full" },
    );
    assert.equal(blockedTransport.messages.length, 0);
    assert.equal(runtime.playerCount, 1);
    assert.equal(Object.hasOwn(runtime.state.players, PLAYER_B), false);
    assert.equal(runtime.ledger.hasAuthProof(blockedAuth.id), true);

    await runtime.leaveSession("s-a");
    assert.deepEqual(
      await runtime.joinSession("s-b-retry", new MockTransport(), {
        pubkey: PLAYER_B,
        name: "Ben",
        auth: blockedAuth,
      }),
      { ok: false, reason: "auth_replayed" },
    );
    const fresh = await joinAs(runtime, new MockTransport(), PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b-fresh" });
    assert.deepEqual(fresh.result, { ok: true });
    assert.deepEqual(runtime.activePubkeys, [PLAYER_B]);
  } finally {
    await runtime.dispose();
  }
});

test("display names are cleaned, bounded and given a stable fallback; rejoining keeps the stored name", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), { clock });
  try {
    const transportA = new MockTransport();
    const joinedA = await joinAs(runtime, transportA, PLAYER_A_KEYS, "  Ada\n  Lovelace  ", clock, {
      sessionId: "s-a",
    });
    assert.deepEqual(joinedA.result, { ok: true });
    assert.equal(runtime.state.players[PLAYER_A]?.name, "Ada Lovelace");
    assert.equal(transportA.latest("world:interest").self.name, "Ada Lovelace");

    const transportB = new MockTransport();
    const joinedB = await joinAs(runtime, transportB, PLAYER_B_KEYS, "   ", clock, { sessionId: "s-b" });
    assert.deepEqual(joinedB.result, { ok: true });
    const fallbackB = `Traveler ${PLAYER_B.slice(0, 6)}`;
    assert.equal(runtime.state.players[PLAYER_B]?.name, fallbackB);
    assert.equal(transportB.latest("world:interest").self.name, fallbackB);

    const longName = "y".repeat(60);
    const transportC = new MockTransport();
    const joinedC = await joinAs(runtime, transportC, PLAYER_C_KEYS, longName, clock, { sessionId: "s-c" });
    assert.deepEqual(joinedC.result, { ok: true });
    assert.equal(runtime.state.players[PLAYER_C]?.name, "y".repeat(40));
    assert.equal(transportC.latest("world:interest").self.name, "y".repeat(40));

    const firstJoinedAt = runtime.state.players[PLAYER_A]!.joinedAt;
    assert.equal(firstJoinedAt, NOW);
    await runtime.leaveSession("s-a");
    clock.advanceSeconds(30);
    // A rejoin with a different claimed name keeps the stored identity; name
    // changes only come through a signed soft import.
    const rejoin = await joinAs(runtime, new MockTransport(), PLAYER_A_KEYS, "Someone Else", clock, {
      sessionId: "s-a-again",
    });
    assert.deepEqual(rejoin.result, { ok: true });
    assert.equal(runtime.state.players[PLAYER_A]?.name, "Ada Lovelace");
    assert.equal(runtime.state.players[PLAYER_A]?.joinedAt, firstJoinedAt);
    assert.equal(runtime.state.players[PLAYER_A]?.updatedAt, NOW + 30);
  } finally {
    await runtime.dispose();
  }
});

test("kick closes and removes sessions; health follows the manifest, tick, uptime and capacity", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    assert.deepEqual((await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" })).result, {
      ok: true,
    });
    assert.deepEqual((await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" })).result, {
      ok: true,
    });

    const initial = runtime.health(clock.nowSeconds());
    assert.equal(initial.ok, true);
    assert.equal(initial.serverId, "gallery-host");
    assert.equal(initial.worldId, "gallery");
    assert.equal(initial.shardId, "main");
    assert.equal(initial.rulesetHash, runtime.rulesetHash);
    assert.equal(initial.manifestHash, runtime.manifestHash);
    assert.equal(initial.manifestExpiresAt, NOW + 3600);
    assert.equal(initial.manifestExpiresInSeconds, 3600);
    assert.equal(initial.manifestExpiringSoon, false);
    assert.equal(initial.startedAt, NOW);
    assert.equal(initial.uptimeSeconds, 0);
    assert.equal(initial.tick, 0);
    assert.equal(initial.players, 2);
    assert.equal(initial.capacity, 32);

    // One tick advances the world clock, refreshes interest and schedules a save.
    clock.advanceSeconds(15);
    runtime.tick(500);
    assert.equal(runtime.clock.tick, 5);
    assert.equal(runtime.clock.elapsedSeconds, 0.5);
    assert.equal(runtime.state.clock.tick, 5);
    const afterTick = runtime.health(clock.nowSeconds());
    assert.equal(afterTick.tick, 5);
    assert.equal(afterTick.uptimeSeconds, 15);
    assert.equal(afterTick.manifestExpiresInSeconds, 3585);
    assert.equal(afterTick.ok, true);
    assert.equal(transportA.latest("world:interest").tick, 5);
    assert.equal(transportA.latest("world:interest").self.name, "Ada");
    assert.deepEqual(transportA.latest("world:interest").players, [{ pubkey: PLAYER_B, name: "Ben" }]);
    // Non-positive/NaN deltas are ignored rather than advancing or throwing.
    runtime.tick(0);
    runtime.tick(-100);
    runtime.tick(Number.NaN);
    assert.equal(runtime.clock.tick, 5);
    runtime.tick(5_000); // clamped to one second
    assert.equal(runtime.clock.tick, 15);
    await runtime.flush();

    assert.equal(runtime.health(NOW + 3600 - 100).manifestExpiringSoon, true);
    assert.equal(runtime.health(NOW + 3600 - 100).manifestExpiresInSeconds, 100);
    assert.equal(runtime.health(NOW + 3600 - 100).ok, true);
    const expired = runtime.health(NOW + 3600);
    assert.equal(expired.ok, false);
    assert.equal(expired.manifestExpiresInSeconds, 0);
    assert.equal(expired.manifestExpiringSoon, false);
    assert.equal(runtime.validateManifest(NOW).ok, true);
    assert.equal(runtime.validateManifest(NOW + 3600).ok, false);

    // kick closes the transport with the moderation close code and removes the
    // session immediately (interest for the remaining player is refreshed).
    assert.equal(runtime.kick(PLAYER_A, "moderator"), true);
    assert.deepEqual(transportA.closed, { code: MODERATION_KICK_CLOSE_CODE, reason: "moderator" });
    assert.deepEqual(runtime.activePubkeys, [PLAYER_B]);
    assert.equal(runtime.playerCount, 1);
    assert.deepEqual(transportB.latest("world:interest").players, []);
    assert.equal(runtime.health().players, 1);
    assert.equal(runtime.kick(PLAYER_A), false);
    assert.equal(runtime.kick("not-a-pubkey"), false);
    // The kicked player's identity stays persisted for its tags and soft export.
    assert.equal(Object.hasOwn(runtime.state.players, PLAYER_A), true);

    // A throwing close callback must not prevent removal.
    transportB.closeThrows = true;
    assert.equal(await withMutedErrors(() => runtime.kick(PLAYER_B, "bye")), true);
    assert.deepEqual(transportB.closed, { code: MODERATION_KICK_CLOSE_CODE, reason: "bye" });
    assert.deepEqual(runtime.activePubkeys, []);
    assert.equal(runtime.playerCount, 0);

    // A transport without a close capability still loses its session.
    const noCloseTransport = { sent: 0, send() { this.sent += 1; } };
    assert.deepEqual(
      await runtime.joinSession("s-c", noCloseTransport, {
        pubkey: PLAYER_C,
        name: "Cy",
        auth: authFor(runtime, PLAYER_C_KEYS, clock.nowSeconds()),
      }),
      { ok: true },
    );
    assert.equal(runtime.kick(PLAYER_C), true);
    assert.deepEqual(runtime.activePubkeys, []);
    assert.equal(runtime.playerCount, 0);
    assert.equal(runtime.tagCount, 0);
    assert.ok(noCloseTransport.sent > 0);
  } finally {
    await runtime.dispose();
  }
});

test("allowing only a subset of moderation still joins cleanly", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), { clock, moderation: ALLOW_ALL });
  try {
    const joined = await joinAs(runtime, new MockTransport(), PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    assert.deepEqual(joined.result, { ok: true });
    assert.equal(runtime.playerCount, 1);
  } finally {
    await runtime.dispose();
  }
});
