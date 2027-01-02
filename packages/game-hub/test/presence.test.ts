import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import type { ServerKeypair } from "@creaton/game-framework";
import {
  HUB_EMOTE_EVENT,
  HUB_EMOTES,
  HUB_PRESENCE_EVENT,
  HUB_REACT_EVENT,
  HUB_REACTIONS,
  PROP_BOUNDS_INSET,
  invitePropClearance,
  verifyHubInviteToken,
  type HubEmoteEventData,
  type HubInviteView,
  type HubPresenceEventData,
  type HubReactEventData,
  type HubWorldDefinition,
} from "../src/index.js";
import {
  HUB_SEED_PROPS,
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
  type TestClock,
} from "./support.js";

type Runtime = Awaited<ReturnType<typeof openRuntime>>;

async function command(
  runtime: Runtime,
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

async function joinWithInvite(
  runtime: Runtime,
  transport: MockTransport,
  keypair: ServerKeypair,
  name: string,
  clock: TestClock,
  invite: unknown,
  options: { sessionId?: string; auth?: unknown } = {},
) {
  const sessionId = options.sessionId ?? `invite-${keypair.pubkey.slice(0, 6)}-${clock.now()}`;
  const auth = options.auth === undefined ? authFor(runtime, keypair, clock.nowSeconds()) : options.auth;
  const result = await runtime.joinSession(sessionId, transport, {
    pubkey: keypair.pubkey,
    name,
    auth,
    invite,
  } as never);
  return { sessionId, result };
}

function eventsOf(transport: MockTransport, type: string): any[] {
  return transport.events().filter((event) => event.type === type);
}

function presenceOf(transport: MockTransport): HubPresenceEventData[] {
  return eventsOf(transport, HUB_PRESENCE_EVENT).map((event) => event.data as HubPresenceEventData);
}

function forward(yawDegrees: number): { x: number; z: number } {
  const rad = (yawDegrees * Math.PI) / 180;
  return { x: -Math.sin(rad), z: -Math.cos(rad) };
}

function assertFaces(joiner: { x: number; z: number; yaw: number }, target: { x: number; z: number }): void {
  const dx = target.x - joiner.x;
  const dz = target.z - joiner.z;
  const length = Math.hypot(dx, dz);
  assert.ok(length > 0, "joiner must not stand exactly on the inviter");
  const dir = forward(joiner.yaw);
  const dot = (dir.x * dx + dir.z * dz) / length;
  assert.ok(dot > 0.999, `joiner yaw ${joiner.yaw} should face the inviter (dot ${dot})`);
}

function assertBesideInviter(joiner: { x: number; z: number; yaw: number }, inviter: { x: number; z: number }): void {
  const distance = Math.hypot(joiner.x - inviter.x, joiner.z - inviter.z);
  assert.ok(distance > 0 && distance <= 2, `distance ${distance} should be within 2 m`);
  assert.ok(joiner.x >= -24 + PROP_BOUNDS_INSET && joiner.x <= 24 - PROP_BOUNDS_INSET);
  assert.ok(joiner.z >= -24 + PROP_BOUNDS_INSET && joiner.z <= 24 - PROP_BOUNDS_INSET);
  assertFaces(joiner, inviter);
}

function worldWith(overrides: Partial<HubWorldDefinition> = {}): HubWorldDefinition {
  return { worldId: "commons", name: "The Commons", kind: "hub", ...overrides };
}

test("createInvite mints a host-signed token, is rate-limited and replaces the previous invite", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir);
  const runtime = await openRuntime(host, { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, {
      sessionId: "s-a",
    });

    const created = await command(runtime, "s-a", PLAYER_A, "createInvite", {}, clock);
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const invite = (created.result as unknown as { invite: HubInviteView }).invite;
    assert.equal((created as any).invite.token, invite.token);
    assert.equal(invite.worldId, "commons");
    assert.equal(invite.shardId, "main");
    assert.equal(invite.inviter, PLAYER_A);
    assert.equal(invite.issuedAt, NOW);
    assert.equal(invite.expiresAt, NOW + 600);
    const verified = verifyHubInviteToken(invite.token, {
      serverId: host.config.serverId,
      worldId: "commons",
      shardId: "main",
      serverPubkey: host.keypair.pubkey,
      now: clock.nowSeconds(),
    });
    assert.equal(verified.ok, true);

    const tooSoon = await command(runtime, "s-a", PLAYER_A, "createInvite", {}, clock);
    assert.equal(tooSoon.ok, false);
    if (!tooSoon.ok) {
      assert.equal(tooSoon.code, "invite_rate_limited");
      assert.equal((tooSoon as any).reason, "invite_rate_limited");
    }

    clock.advanceSeconds(5);
    const second = await command(runtime, "s-a", PLAYER_A, "createInvite", {}, clock);
    assert.equal(second.ok, true);
    if (!second.ok) return;
    const secondInvite = (second.result as unknown as { invite: HubInviteView }).invite;
    assert.notEqual(secondInvite.token, invite.token);
    assert.equal(secondInvite.issuedAt, NOW + 5);
    assert.equal(secondInvite.expiresAt, NOW + 605);

    // The replaced token is refused; the newest token joins.
    const stale = await joinWithInvite(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, invite.token, {
      sessionId: "s-b",
    });
    assert.deepEqual(stale.result, { ok: false, reason: "invite_superseded" });
    assert.equal(runtime.playerCount, 1);
    const fresh = await joinWithInvite(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, secondInvite.token, {
      sessionId: "s-b2",
    });
    assert.deepEqual(fresh.result, { ok: true });
    assert.equal(runtime.playerCount, 2);

    const badPayload = await command(runtime, "s-a", PLAYER_A, "createInvite", ["nope"], clock);
    assert.equal(badPayload.ok, false);
    if (!badPayload.ok) assert.equal(badPayload.code, "invalid_payload");
    const unjoined = await command(runtime, "s-ghost", PLAYER_A, "createInvite", {}, clock);
    assert.equal(unjoined.ok, false);
    if (!unjoined.ok) assert.equal(unjoined.code, "not_joined");
  } finally {
    await runtime.dispose();
  }
});

test("a valid invite places the joiner beside the inviter facing them and announces viaInvite", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, {
    worlds: [worldWith({ props: HUB_SEED_PROPS })],
  });
  const runtime = await openRuntime(host, { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, {
      sessionId: "s-a",
    });
    clock.advanceSeconds(0.1);
    const moved = await command(runtime, "s-a", PLAYER_A, "move", { x: 5, z: -3, yaw: 0 }, clock);
    assert.equal(moved.ok, true);

    const created = await command(runtime, "s-a", PLAYER_A, "createInvite", {}, clock);
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const invite = (created.result as unknown as { invite: HubInviteView }).invite;
    transportA.messages.length = 0;

    const joined = await joinWithInvite(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, invite.token, {
      sessionId: "s-b",
    });
    assert.deepEqual(joined.result, { ok: true });
    const selfB = transportB.latest("world:interest").self as {
      pubkey: string;
      name: string;
      x: number;
      z: number;
      yaw: number;
    };
    assert.equal(selfB.pubkey, PLAYER_B);
    assert.equal(selfB.name, "Ben");
    assertBesideInviter(selfB, { x: 5, z: -3 });
    for (const prop of HUB_SEED_PROPS) {
      assert.ok(
        Math.hypot(prop.x - selfB.x, prop.z - selfB.z) >= invitePropClearance(prop),
        `joiner overlaps prop ${prop.id}`,
      );
    }
    // The inviter sees the joiner at the same spot in interest.
    const seenByA = transportA.latest("world:interest").players as Array<{
      pubkey: string;
      x: number;
      z: number;
    }>;
    assert.deepEqual(seenByA, [{ pubkey: PLAYER_B, name: "Ben", x: selfB.x, z: selfB.z, yaw: selfB.yaw }]);
    assert.equal((transportA.latest("world:interest").self as any).x, 5);

    // Presence: the inviter gets the viaInvite announcement; the joiner does not get its own join.
    assert.deepEqual(presenceOf(transportA), [
      {
        action: "joined",
        pubkey: PLAYER_B,
        name: "Ben",
        at: NOW + 0.1,
        welcome: true,
        viaInvite: "Ada",
        inviterPubkey: PLAYER_A,
      },
    ]);
    assert.equal(presenceOf(transportB).length, 0);
  } finally {
    await runtime.dispose();
  }
});

test("tampered, expired, wrong-world and malformed invites are rejected without joining or burning the proof", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir);
  const runtime = await openRuntime(host, { clock });
  const otherDir = await tempDir(t);
  const otherHost = buildHost(otherDir, {
    keypair: host.keypair,
    worlds: [worldWith({ worldId: "gallery", name: "Gallery" })],
  });
  const otherRuntime = await openRuntime(otherHost, { clock });
  try {
    const transportA = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, {
      sessionId: "s-a",
    });
    const created = await command(runtime, "s-a", PLAYER_A, "createInvite", {}, clock);
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const invite = (created.result as unknown as { invite: HubInviteView }).invite;
    transportA.messages.length = 0;

    // Tampered signature -> invite_invalid, no join, no presence, proof still usable.
    const tampered = `${invite.token.slice(0, -1)}${invite.token.endsWith("0") ? "1" : "0"}`;
    const authB = authFor(runtime, PLAYER_B_KEYS, clock.nowSeconds());
    const proofsBefore = runtime.ledger.authProofCount;
    const transportB = new MockTransport();
    const rejected = await runtime.joinSession("s-b", transportB, {
      pubkey: PLAYER_B,
      name: "Ben",
      auth: authB,
      invite: tampered,
    } as never);
    assert.deepEqual(rejected, { ok: false, reason: "invite_invalid" });
    assert.equal(runtime.playerCount, 1);
    assert.equal(runtime.state.players[PLAYER_B], undefined);
    assert.equal(transportB.messages.length, 0);
    assert.equal(transportA.events().length, 0);
    assert.equal(runtime.ledger.authProofCount, proofsBefore);

    // The same (unconsumed) proof joins with the valid token.
    const accepted = await runtime.joinSession("s-b", transportB, {
      pubkey: PLAYER_B,
      name: "Ben",
      auth: authB,
      invite: invite.token,
    } as never);
    assert.deepEqual(accepted, { ok: true });
    assert.equal(runtime.playerCount, 2);

    // Non-string invite payload is rejected.
    const malformed = await joinWithInvite(runtime, new MockTransport(), PLAYER_C_KEYS, "Cara", clock, 123, {
      sessionId: "s-c-bad",
    });
    assert.deepEqual(malformed.result, { ok: false, reason: "invite_invalid" });

    // Wrong world: a token minted for commons is refused on the gallery runtime.
    const transportB2 = new MockTransport();
    const wrongWorld = await joinWithInvite(otherRuntime, transportB2, PLAYER_B_KEYS, "Ben", clock, invite.token, {
      sessionId: "s-b-gallery",
    });
    assert.deepEqual(wrongWorld.result, {
      ok: false,
      reason: "invite_wrong_world",
    });
    assert.equal(otherRuntime.playerCount, 0);
    assert.equal(transportB2.messages.length, 0);

    // Expired: advance past the 10-minute TTL.
    clock.advanceSeconds(600);
    const transportC = new MockTransport();
    const expired = await joinWithInvite(runtime, transportC, PLAYER_C_KEYS, "Cara", clock, invite.token, {
      sessionId: "s-c",
    });
    assert.deepEqual(expired.result, { ok: false, reason: "invite_expired" });
    assert.equal(runtime.playerCount, 2);
    assert.equal(runtime.state.players[PLAYER_C], undefined);
    assert.equal(transportC.messages.length, 0);
  } finally {
    await runtime.dispose();
    await otherRuntime.dispose();
  }
});

test("invite to an absent inviter or a fully blocked spot falls back to the world spawn", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir);
  const runtime = await openRuntime(host, { clock });
  const blockedDir = await tempDir(t);
  const blockedHost = buildHost(blockedDir, {
    worlds: [
      worldWith({
        spawn: { x: 2, z: 2, yaw: 0 },
        props: [
          {
            id: "huge",
            kind: "arch",
            x: 0,
            z: 0,
            yaw: 0,
            scale: 3,
            color: "#c2b280",
          },
        ],
      }),
    ],
  });
  const blockedRuntime = await openRuntime(blockedHost, { clock });
  try {
    // Case 1: inviter left after creating the invite.
    const transportA = new MockTransport();
    const transportC = new MockTransport();
    const transportB = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, {
      sessionId: "s-a",
    });
    clock.advanceSeconds(0.1);
    await command(runtime, "s-a", PLAYER_A, "move", { x: 5, z: -3 }, clock);
    const created = await command(runtime, "s-a", PLAYER_A, "createInvite", {}, clock);
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const invite = (created.result as unknown as { invite: HubInviteView }).invite;
    await runtime.leaveSession("s-a");
    await joinAs(runtime, transportC, PLAYER_C_KEYS, "Cara", clock, {
      sessionId: "s-c",
    });
    transportC.messages.length = 0;

    const joined = await joinWithInvite(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, invite.token, {
      sessionId: "s-b",
    });
    assert.deepEqual(joined.result, { ok: true });
    assert.deepEqual(transportB.latest("world:interest").self, {
      pubkey: PLAYER_B,
      name: "Ben",
      x: 0,
      z: 0,
      yaw: 0,
    });
    const presence = presenceOf(transportC);
    assert.equal(presence.length, 1);
    assert.equal(presence[0]!.action, "joined");
    assert.equal((presence[0] as any).viaInvite, undefined);
    assert.equal((presence[0] as any).inviterPubkey, undefined);
    assert.equal((presence[0] as any).welcome, true);

    // Case 2: inviter is present but every spot within 2 m overlaps the huge prop.
    const transportA2 = new MockTransport();
    const transportC2 = new MockTransport();
    const transportB2 = new MockTransport();
    await joinAs(blockedRuntime, transportA2, PLAYER_A_KEYS, "Ada", clock, {
      sessionId: "bs-a",
    });
    clock.advanceSeconds(0.1);
    await command(blockedRuntime, "bs-a", PLAYER_A, "move", { x: 0, z: 0 }, clock);
    const created2 = await command(blockedRuntime, "bs-a", PLAYER_A, "createInvite", {}, clock);
    assert.equal(created2.ok, true);
    if (!created2.ok) return;
    const invite2 = (created2.result as unknown as { invite: HubInviteView }).invite;
    await joinAs(blockedRuntime, transportC2, PLAYER_C_KEYS, "Cara", clock, {
      sessionId: "bs-c",
    });
    transportC2.messages.length = 0;
    const joined2 = await joinWithInvite(blockedRuntime, transportB2, PLAYER_B_KEYS, "Ben", clock, invite2.token, {
      sessionId: "bs-b",
    });
    assert.deepEqual(joined2.result, { ok: true });
    assert.deepEqual(transportB2.latest("world:interest").self, {
      pubkey: PLAYER_B,
      name: "Ben",
      x: 2,
      z: 2,
      yaw: 0,
    });
    const presence2 = presenceOf(transportC2);
    assert.equal(presence2.length, 1);
    assert.equal((presence2[0] as any).viaInvite, undefined);
  } finally {
    await runtime.dispose();
    await blockedRuntime.dispose();
  }
});

test("invites are reusable within their TTL and vanish on host restart without touching the save", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir);
  const runtime = await openRuntime(host, { clock });
  let invite: HubInviteView | undefined;
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    const transportC = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, {
      sessionId: "s-a",
    });
    clock.advanceSeconds(0.1);
    await command(runtime, "s-a", PLAYER_A, "move", { x: 5, z: -3 }, clock);
    const created = await command(runtime, "s-a", PLAYER_A, "createInvite", {}, clock);
    assert.equal(created.ok, true);
    if (!created.ok) return;
    invite = (created.result as unknown as { invite: HubInviteView }).invite;

    const joinedB = await joinWithInvite(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, invite.token, {
      sessionId: "s-b",
    });
    assert.deepEqual(joinedB.result, { ok: true });
    const joinedC = await joinWithInvite(runtime, transportC, PLAYER_C_KEYS, "Cara", clock, invite.token, {
      sessionId: "s-c",
    });
    assert.deepEqual(joinedC.result, { ok: true });
    const selfB = transportB.latest("world:interest").self;
    const selfC = transportC.latest("world:interest").self;
    assertBesideInviter(selfB, { x: 5, z: -3 });
    assertBesideInviter(selfC, { x: 5, z: -3 });
    assert.ok(Math.hypot(selfB.x - selfC.x, selfB.z - selfC.z) >= 0.75, "invitees should not stack on one spot");
    assert.equal(presenceOf(transportA).filter((event) => event.action === "joined").length, 2);
    await runtime.flush();
  } finally {
    await runtime.dispose();
  }
  const saveText = await readFile(path.join(dir, "worlds", "commons.json"), "utf8");
  assert.equal(saveText.includes(invite!.token), false);
  for (const forbidden of ['"invites"', '"emote"', '"react"', '"presence"', '"seq"']) {
    assert.equal(saveText.includes(forbidden), false, `save should not contain ${forbidden}`);
  }

  // Restart: in-memory invite records are gone, so the token is unknown.
  const restarted = await openRuntime(host, { clock });
  try {
    const transportB = new MockTransport();
    const result = await joinWithInvite(restarted, transportB, PLAYER_B_KEYS, "Ben", clock, invite!.token, {
      sessionId: "s-b-restart",
    });
    assert.deepEqual(result.result, { ok: false, reason: "invite_unknown" });
    assert.equal(restarted.playerCount, 0);
    assert.equal(transportB.messages.length, 0);
  } finally {
    await restarted.dispose();
  }
});

test("emote validates the allowlist, rate-limits at 2/s, broadcasts hub:emote to interested players and never persists", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir);
  const runtime = await openRuntime(host, { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    const transportC = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, {
      sessionId: "s-a",
    });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, {
      sessionId: "s-b",
    });
    await joinAs(runtime, transportC, PLAYER_C_KEYS, "Cara", clock, {
      sessionId: "s-c",
    });
    clock.advanceSeconds(0.1);
    await command(runtime, "s-c", PLAYER_C, "move", { x: 20, z: 0 }, clock);
    transportA.messages.length = 0;
    transportB.messages.length = 0;
    transportC.messages.length = 0;

    const sent = await command(runtime, "s-a", PLAYER_A, "emote", { emote: "wave" }, clock);
    assert.equal(sent.ok, true);
    if (!sent.ok) return;
    const emoteAt = clock.now() / 1000;
    const expected: HubEmoteEventData = {
      pubkey: PLAYER_A,
      name: "Ada",
      emote: "wave",
      seq: 1,
      at: emoteAt,
      expiresAt: emoteAt + 2,
    };
    assert.deepEqual(sent.result, expected);
    assert.equal((sent as any).emote, "wave");
    assert.equal((sent as any).seq, 1);
    for (const transport of [transportA, transportB]) {
      assert.deepEqual(eventsOf(transport, HUB_EMOTE_EVENT), [{ type: HUB_EMOTE_EVENT, data: expected }]);
    }
    assert.equal(eventsOf(transportC, HUB_EMOTE_EVENT).length, 0);

    // Rate limit: one accepted emote per 500 ms per player.
    clock.advanceSeconds(0.25);
    const tooFast = await command(runtime, "s-a", PLAYER_A, "emote", { emote: "dance" }, clock);
    assert.equal(tooFast.ok, false);
    if (!tooFast.ok) {
      assert.equal(tooFast.code, "emote_rate_limited");
      assert.equal((tooFast as any).reason, "emote_rate_limited");
    }
    assert.equal(eventsOf(transportB, HUB_EMOTE_EVENT).length, 1);
    clock.advanceSeconds(0.25);
    const second = await command(runtime, "s-a", PLAYER_A, "emote", { emote: "cheer" }, clock);
    assert.equal(second.ok, true);
    if (second.ok) assert.equal((second.result as HubEmoteEventData).seq, 2);
    clock.advanceSeconds(0.25);
    const thirdTooFast = await command(runtime, "s-a", PLAYER_A, "emote", { emote: "sit" }, clock);
    assert.equal(thirdTooFast.ok, false);
    if (!thirdTooFast.ok) assert.equal(thirdTooFast.code, "emote_rate_limited");
    clock.advanceSeconds(0.25);
    const third = await command(runtime, "s-a", PLAYER_A, "emote", { emote: "point" }, clock);
    assert.equal(third.ok, true);
    if (third.ok) assert.equal((third.result as HubEmoteEventData).seq, 3);
    assert.equal(eventsOf(transportB, HUB_EMOTE_EVENT).length, 3);

    // Allowlist: unknown emote and malformed payloads are rejected with no event.
    for (const [payload, code] of [
      [{ emote: "moonwalk" }, "emote_unknown"],
      [{ emote: "WAVE" }, "emote_unknown"],
      [{}, "invalid_payload"],
      [{ emote: 5 }, "invalid_payload"],
      [["wave"], "invalid_payload"],
    ] as Array<[unknown, string]>) {
      clock.advanceSeconds(1);
      const result = await command(runtime, "s-a", PLAYER_A, "emote", payload, clock);
      assert.equal(result.ok, false, JSON.stringify(payload));
      if (!result.ok) assert.equal(result.code, code, JSON.stringify(payload));
    }
    assert.equal(eventsOf(transportB, HUB_EMOTE_EVENT).length, 3);

    // Every allowlisted emote is accepted.
    for (const emote of HUB_EMOTES) {
      clock.advanceSeconds(1);
      const result = await command(runtime, "s-a", PLAYER_A, "emote", { emote }, clock);
      assert.equal(result.ok, true, emote);
    }

    // Idempotent retry: same commandId returns the cached result without re-broadcasting.
    clock.advanceSeconds(1);
    const before = eventsOf(transportB, HUB_EMOTE_EVENT).length;
    const envelope = commandFor(runtime, PLAYER_A, "emote", { emote: "wave" } as never, clock.nowSeconds(), {
      commandId: "emote-dup-1",
    });
    const first = await runtime.handleCommand("s-a", envelope);
    const retry = await runtime.handleCommand("s-a", envelope);
    assert.equal(first.ok, true);
    assert.equal(retry.ok, true);
    assert.equal((retry as any).duplicate, true);
    assert.equal(eventsOf(transportB, HUB_EMOTE_EVENT).length, before + 1);

    // Transient: never written to the save and not replayed after restart.
    await runtime.flush();
    const saveText = await readFile(path.join(dir, "worlds", "commons.json"), "utf8");
    for (const forbidden of ["hub:emote", '"emote"', '"seq"', "wave", "cheer"]) {
      assert.equal(saveText.includes(forbidden), false, `save should not contain ${forbidden}`);
    }
  } finally {
    await runtime.dispose();
  }

  const restarted = await openRuntime(host, { clock });
  try {
    const transportA = new MockTransport();
    await joinAs(restarted, transportA, PLAYER_A_KEYS, "Ada", clock, {
      sessionId: "s-a-restart",
    });
    assert.equal(eventsOf(transportA, HUB_EMOTE_EVENT).length, 0);
    assert.equal("emote" in transportA.latest("world:interest"), false);
    assert.equal("react" in transportA.latest("world:interest"), false);
    const sent = await command(restarted, "s-a-restart", PLAYER_A, "emote", { emote: "wave" }, clock);
    assert.equal(sent.ok, true);
    if (sent.ok) assert.equal((sent.result as HubEmoteEventData).seq, 1);
  } finally {
    await restarted.dispose();
  }
});

test("react validates the emoji allowlist, rate-limits, broadcasts hub:react to interested players and never persists", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir);
  const runtime = await openRuntime(host, { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    const transportC = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, {
      sessionId: "s-a",
    });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, {
      sessionId: "s-b",
    });
    await joinAs(runtime, transportC, PLAYER_C_KEYS, "Cara", clock, {
      sessionId: "s-c",
    });
    clock.advanceSeconds(0.1);
    await command(runtime, "s-c", PLAYER_C, "move", { x: 20, z: 0 }, clock);
    transportA.messages.length = 0;
    transportB.messages.length = 0;
    transportC.messages.length = 0;

    let seq = 0;
    for (const emoji of HUB_REACTIONS) {
      clock.advanceSeconds(0.5);
      const sent = await command(runtime, "s-a", PLAYER_A, "react", { emoji }, clock);
      assert.equal(sent.ok, true, emoji);
      if (!sent.ok) continue;
      seq += 1;
      const expected: HubReactEventData = {
        pubkey: PLAYER_A,
        name: "Ada",
        emoji,
        seq,
        at: clock.now() / 1000,
        expiresAt: clock.now() / 1000 + 2,
      };
      assert.deepEqual(sent.result, expected);
      assert.equal((sent as any).emoji, emoji);
      for (const transport of [transportA, transportB]) {
        const events = eventsOf(transport, HUB_REACT_EVENT);
        assert.deepEqual(events.at(-1), {
          type: HUB_REACT_EVENT,
          data: expected,
        });
      }
      assert.equal(eventsOf(transportC, HUB_REACT_EVENT).length, 0);
    }
    assert.equal(eventsOf(transportB, HUB_REACT_EVENT).length, HUB_REACTIONS.length);

    // Rate limit: a second reaction within 500 ms is refused.
    const tooFast = await command(runtime, "s-a", PLAYER_A, "react", { emoji: "👍" }, clock);
    assert.equal(tooFast.ok, false);
    if (!tooFast.ok) {
      assert.equal(tooFast.code, "react_rate_limited");
      assert.equal((tooFast as any).reason, "react_rate_limited");
    }
    assert.equal(eventsOf(transportB, HUB_REACT_EVENT).length, HUB_REACTIONS.length);

    // Allowlist: unknown emoji and malformed payloads are rejected with no event.
    for (const [payload, code] of [
      [{ emoji: "😀" }, "react_unknown"],
      [{ emoji: "❤" }, "react_unknown"],
      [{ emoji: "💩" }, "react_unknown"],
      [{}, "invalid_payload"],
      [{ emoji: 5 }, "invalid_payload"],
      [["🔥"], "invalid_payload"],
    ] as Array<[unknown, string]>) {
      clock.advanceSeconds(1);
      const result = await command(runtime, "s-a", PLAYER_A, "react", payload, clock);
      assert.equal(result.ok, false, JSON.stringify(payload));
      if (!result.ok) assert.equal(result.code, code, JSON.stringify(payload));
    }
    assert.equal(eventsOf(transportB, HUB_REACT_EVENT).length, HUB_REACTIONS.length);

    await runtime.flush();
    const saveText = await readFile(path.join(dir, "worlds", "commons.json"), "utf8");
    for (const forbidden of ["hub:react", '"react"', '"emoji"', "🔥", '"seq"']) {
      assert.equal(saveText.includes(forbidden), false, `save should not contain ${forbidden}`);
    }
  } finally {
    await runtime.dispose();
  }
});

test("muted players cannot emote or react and nothing is broadcast", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), {
    clock,
    moderation: {
      isBanned: () => false,
      isMuted: (pubkey) => pubkey === PLAYER_A,
    },
  });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, {
      sessionId: "s-a",
    });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, {
      sessionId: "s-b",
    });
    transportA.messages.length = 0;
    transportB.messages.length = 0;
    for (const [type, payload] of [
      ["emote", { emote: "wave" }],
      ["react", { emoji: "🔥" }],
    ] as Array<[string, unknown]>) {
      const result = await command(runtime, "s-a", PLAYER_A, type, payload, clock);
      assert.equal(result.ok, false, type);
      if (!result.ok) assert.equal(result.code, "muted");
    }
    assert.equal(eventsOf(transportA, HUB_EMOTE_EVENT).length, 0);
    assert.equal(eventsOf(transportA, HUB_REACT_EVENT).length, 0);
    assert.equal(eventsOf(transportB, HUB_EMOTE_EVENT).length, 0);
    assert.equal(eventsOf(transportB, HUB_REACT_EVENT).length, 0);
  } finally {
    await runtime.dispose();
  }
});

test("join and leave presence reaches only interested players, welcomes first-time joiners and survives restart", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir);
  const runtime = await openRuntime(host, { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    const transportC = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, {
      sessionId: "s-a",
    });
    transportA.messages.length = 0;

    // Ben's first join reaches Ada (welcome) and not Ben himself.
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, {
      sessionId: "s-b",
    });
    assert.deepEqual(presenceOf(transportA), [
      {
        action: "joined",
        pubkey: PLAYER_B,
        name: "Ben",
        at: NOW,
        welcome: true,
      },
    ]);
    assert.equal(presenceOf(transportB).length, 0);

    // Cara joins and walks far away: she is not interested in Ben's comings and goings.
    await joinAs(runtime, transportC, PLAYER_C_KEYS, "Cara", clock, {
      sessionId: "s-c",
    });
    clock.advanceSeconds(0.1);
    await command(runtime, "s-c", PLAYER_C, "move", { x: 20, z: 0 }, clock);
    transportA.messages.length = 0;
    transportB.messages.length = 0;
    transportC.messages.length = 0;

    // Ben leaves: Ada gets the left event, Cara does not.
    await runtime.leaveSession("s-b");
    assert.deepEqual(presenceOf(transportA), [{ action: "left", pubkey: PLAYER_B, name: "Ben", at: NOW + 0.1 }]);
    assert.equal(presenceOf(transportC).length, 0);

    // Ben rejoins: returning player is not welcomed again.
    transportA.messages.length = 0;
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, {
      sessionId: "s-b2",
    });
    const rejoined = presenceOf(transportA);
    assert.equal(rejoined.length, 1);
    assert.equal(rejoined[0]!.action, "joined");
    assert.equal((rejoined[0] as any).welcome, undefined);
    assert.equal(presenceOf(transportC).length, 0);

    // Kick announces a leave to interested players only.
    transportA.messages.length = 0;
    transportC.messages.length = 0;
    assert.equal(runtime.kick(PLAYER_B, "cool off"), true);
    assert.deepEqual(presenceOf(transportA), [{ action: "left", pubkey: PLAYER_B, name: "Ben", at: NOW + 0.1 }]);
    assert.equal(presenceOf(transportC).length, 0);

    // Flush player records so a restart proves `welcome` is not repeated.
    await runtime.flush();
  } finally {
    await runtime.dispose();
  }

  const restarted = await openRuntime(host, { clock });
  try {
    const transportB = new MockTransport();
    const transportA = new MockTransport();
    await joinAs(restarted, transportB, PLAYER_B_KEYS, "Ben", clock, {
      sessionId: "s-b-restart",
    });
    transportB.messages.length = 0;
    await joinAs(restarted, transportA, PLAYER_A_KEYS, "Ada", clock, {
      sessionId: "s-a-restart",
    });
    const joined = presenceOf(transportB);
    assert.equal(joined.length, 1);
    assert.equal(joined[0]!.action, "joined");
    assert.equal((joined[0] as any).welcome, undefined);
  } finally {
    await restarted.dispose();
  }
});
