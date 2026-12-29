import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Client } from "@colyseus/sdk";
import {
  createPlayerSessionProofEvent,
  generateServerKeypair,
  serverKeypairFromHex,
  type JsonValue,
  type PlayerSessionPurpose,
  type ServerKeypair,
} from "@creaton/game-framework";
import type { WorldDefinition, WorldHostConfig } from "@creaton/game-mmorpg";
import { createWorldHost, type FarmWorldHost } from "./support/farm-host.js";
import {
  isValidSocialState,
  normalizeSocialPubkey,
  SOCIAL_LIMITS,
  SocialError,
  SocialPersistenceError,
  SocialService,
  type GroupView,
} from "../src/social.js";

const RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  interest: { enterRadius: 5, exitRadius: 7, cellSize: 5 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};

const SERVER_ID = "social-host";
const ADMIN_TOKEN = "social-test-admin-token";
const A_KEYS = serverKeypairFromHex("11".repeat(32));
const B_KEYS = serverKeypairFromHex("22".repeat(32));
const C_KEYS = serverKeypairFromHex("33".repeat(32));
const D_KEYS = serverKeypairFromHex("44".repeat(32));
const E_KEYS = serverKeypairFromHex("55".repeat(32));

const A = { keys: A_KEYS, pubkey: A_KEYS.pubkey };
const B = { keys: B_KEYS, pubkey: B_KEYS.pubkey };
const C = { keys: C_KEYS, pubkey: C_KEYS.pubkey };
const D = { keys: D_KEYS, pubkey: D_KEYS.pubkey };
const E = { keys: E_KEYS, pubkey: E_KEYS.pubkey };
type Actor = typeof A;

const PLAZA: WorldDefinition = { worldId: "plaza", name: "Plaza", kind: "plaza", playerCapacity: 8 };
const GARDEN: WorldDefinition = { worldId: "garden", name: "Garden", kind: "garden", playerCapacity: 8 };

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

async function waitFor<T>(probe: () => T | undefined, what: string, timeoutMs = 5000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = probe();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for ${what}`);
}

let authCounter = 0;

/** Fresh single-use kind-27000 proof for one host operation. */
function authFor(
  keys: ServerKeypair,
  purpose: PlayerSessionPurpose,
  worldId: string,
  now = Math.floor(Date.now() / 1000),
) {
  authCounter += 1;
  return createPlayerSessionProofEvent(
    {
      purpose,
      playerPubkey: keys.pubkey,
      serverId: SERVER_ID,
      worldId,
      shardId: "main",
      nonce: `social-test-auth-${authCounter}`,
      issuedAt: now,
      expiresAt: now + 120,
    },
    keys.secretKey,
    { now },
  );
}

function hostConfig(
  dataDir: string,
  port: number,
  keypair: ServerKeypair,
  adminToken: string | undefined,
  worlds: WorldDefinition[],
): WorldHostConfig {
  return {
    serverId: SERVER_ID,
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair,
    ...(adminToken === undefined ? {} : { adminToken }),
    ruleset: { gameId: "social-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: ["http://localhost:3100", `http://127.0.0.1:${port}`],
    worlds,
  };
}

interface TestHost {
  host: FarmWorldHost;
  dataDir: string;
  port: number;
  keypair: ServerKeypair;
  base: string;
  now: () => number;
}

async function startHost(
  options: {
    worlds?: WorldDefinition[];
    adminToken?: string | null;
    dataDir?: string;
    keypair?: ServerKeypair;
    port?: number;
    /** Host clock in milliseconds. */
    now?: () => number;
  } = {},
): Promise<TestHost> {
  const dataDir = options.dataDir ?? (await mkdtemp(path.join(tmpdir(), "creaton-social-")));
  const port = options.port ?? (await freePort());
  const keypair = options.keypair ?? generateServerKeypair();
  const now = options.now ?? (() => Date.now());
  const config = hostConfig(
    dataDir,
    port,
    keypair,
    options.adminToken === null ? undefined : options.adminToken ?? ADMIN_TOKEN,
    options.worlds ?? [PLAZA, GARDEN],
  );
  const host = await createWorldHost(config, { now });
  await host.listen(port, "127.0.0.1");
  return { host, dataDir, port, keypair, base: `http://127.0.0.1:${port}`, now };
}

async function stopHost(handle: TestHost, keepData = false): Promise<void> {
  await handle.host.shutdown();
  if (!keepData) await rm(handle.dataDir, { recursive: true, force: true });
}

function nowSec(handle: TestHost): number {
  return Math.floor(handle.now() / 1000);
}

async function post(
  base: string,
  route: string,
  body: unknown,
  token?: string,
): Promise<{ status: number; json: any }> {
  const response = await fetch(`${base}${route}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token === undefined ? {} : { "x-world-admin-token": token }),
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() };
}

async function getJson(
  base: string,
  route: string,
  token?: string,
  bearer = false,
): Promise<{ status: number; json: any }> {
  const response = await fetch(`${base}${route}`, {
    headers:
      token === undefined ? {} : bearer ? { authorization: `Bearer ${token}` } : { "x-world-admin-token": token },
  });
  return { status: response.status, json: await response.json() };
}

interface SocialCallOptions {
  /** Override the proof (for wrong-purpose/tampered/replay tests). */
  auth?: unknown;
  /** Omit `auth` from the body entirely. */
  omitAuth?: boolean;
  /** Override the body's worldId (while keeping the proof generated for `worldId`). */
  bodyWorldId?: string;
  /** Override the body's playerPubkey. */
  playerPubkey?: string;
}

async function socialCall(
  handle: TestHost,
  route: string,
  actor: Actor,
  worldId: string,
  fields: Record<string, unknown> = {},
  options: SocialCallOptions = {},
): Promise<{ status: number; json: any; auth: ReturnType<typeof authFor> }> {
  const auth = authFor(actor.keys, "social", worldId, nowSec(handle));
  const body: Record<string, unknown> = {
    worldId: options.bodyWorldId ?? worldId,
    playerPubkey: options.playerPubkey ?? actor.pubkey,
    ...fields,
  };
  if (!options.omitAuth) body.auth = options.auth ?? auth;
  return { ...(await post(handle.base, route, body)), auth };
}

async function stateOf(handle: TestHost, actor: Actor, worldId = "plaza"): Promise<any> {
  const response = await socialCall(handle, "/social/state", actor, worldId);
  assert.equal(response.status, 200, JSON.stringify(response.json));
  assert.equal(response.json.ok, true);
  return response.json;
}

async function createGroup(
  handle: TestHost,
  actor: Actor,
  name: string,
  visibility?: string,
  worldId = "plaza",
): Promise<GroupView> {
  const response = await socialCall(handle, "/social/groups", actor, worldId, {
    name,
    ...(visibility === undefined ? {} : { visibility }),
  });
  assert.equal(response.status, 200, JSON.stringify(response.json));
  assert.equal(response.json.ok, true);
  return response.json.group;
}

async function addMember(handle: TestHost, groupId: string, owner: Actor, member: Actor, worldId = "plaza"): Promise<void> {
  const invite = await socialCall(handle, "/social/groups/invite", owner, worldId, { groupId, target: member.pubkey });
  assert.equal(invite.status, 200, JSON.stringify(invite.json));
  const respond = await socialCall(handle, "/social/groups/respond", member, worldId, { groupId, accept: true });
  assert.equal(respond.status, 200, JSON.stringify(respond.json));
}

async function joinRoom(handle: TestHost, actor: Actor, worldId = "plaza", name = "Player") {
  const client = new Client(handle.base);
  const room = await client.joinOrCreate(`world:${worldId}`, {
    playerPubkey: actor.pubkey,
    name,
    auth: authFor(actor.keys, "join", worldId, nowSec(handle)),
  });
  const leaves: Array<{ code: number; reason?: string }> = [];
  room.onLeave((code: number, reason?: string) => leaves.push({ code, reason }));
  return { client, room, leaves };
}

test("social endpoints require a fresh social proof, bind world/player, and reject banned actors", async () => {
  const handle = await startHost();
  try {
    // Every player POST authenticates before doing anything else.
    const routes: Array<[string, Record<string, unknown>]> = [
      ["/social/state", {}],
      ["/social/friends/request", { target: B.pubkey }],
      ["/social/friends/respond", { from: B.pubkey, accept: true }],
      ["/social/friends/remove", { target: B.pubkey }],
      ["/social/blocks", { target: B.pubkey, blocked: true }],
      ["/social/groups", { name: "No auth" }],
      ["/social/groups/invite", { groupId: "missing", target: B.pubkey }],
      ["/social/groups/respond", { groupId: "missing", accept: true }],
      ["/social/groups/join", { groupId: "missing" }],
      ["/social/groups/leave", { groupId: "missing" }],
      ["/social/groups/role", { groupId: "missing", target: B.pubkey, role: "moderator" }],
      ["/social/groups/remove-member", { groupId: "missing", target: B.pubkey }],
      ["/social/reports", { target: B.pubkey, reason: "spam" }],
    ];
    for (const [route, fields] of routes) {
      const missing = await socialCall(handle, route, A, "plaza", fields, { omitAuth: true });
      assert.equal(missing.status, 401, `${route} without auth`);
      assert.deepEqual(missing.json, { ok: false, error: "auth_required" });

      // A valid proof for the other world does not authorize this world.
      const wrongWorldProof = await socialCall(handle, route, A, "garden", fields, { bodyWorldId: "plaza" });
      assert.equal(wrongWorldProof.status, 401, `${route} wrong-world proof`);
      assert.deepEqual(wrongWorldProof.json, { ok: false, error: "auth_wrong_world" });
    }

    // Body shape, world lookup and player pubkey normalization happen at the boundary.
    const bodyWithoutWorld = await post(handle.base, "/social/state", {
      playerPubkey: A.pubkey,
      auth: authFor(A.keys, "social", "plaza", nowSec(handle)),
    });
    assert.equal(bodyWithoutWorld.status, 400);
    assert.deepEqual(bodyWithoutWorld.json, { ok: false, error: "world_required" });
    const unknownWorld = await post(handle.base, "/social/state", {
      worldId: "no-such-world",
      playerPubkey: A.pubkey,
      auth: authFor(A.keys, "social", "plaza", nowSec(handle)),
    });
    assert.equal(unknownWorld.status, 404);
    assert.deepEqual(unknownWorld.json, { ok: false, error: "world_not_found" });
    const invalidPlayer = await post(handle.base, "/social/state", {
      worldId: "plaza",
      playerPubkey: "not-a-pubkey",
      auth: authFor(A.keys, "social", "plaza", nowSec(handle)),
    });
    assert.equal(invalidPlayer.status, 400);
    assert.deepEqual(invalidPlayer.json, { ok: false, error: "invalid_pubkey" });

    // Purpose, signature and player binding failures keep the existing 401 semantics.
    const wrongPurpose = await socialCall(handle, "/social/state", A, "plaza", {}, {
      auth: authFor(A.keys, "join", "plaza", nowSec(handle)),
    });
    assert.equal(wrongPurpose.status, 401);
    assert.deepEqual(wrongPurpose.json, { ok: false, error: "auth_wrong_purpose" });
    const validProof = authFor(A.keys, "social", "plaza", nowSec(handle));
    const tampered = await socialCall(handle, "/social/state", A, "plaza", {}, {
      auth: { ...validProof, sig: "00".repeat(64) },
    });
    assert.equal(tampered.status, 401);
    assert.deepEqual(tampered.json, { ok: false, error: "auth_bad_signature" });
    const wrongPlayer = await socialCall(handle, "/social/state", A, "plaza", {}, {
      auth: authFor(B.keys, "social", "plaza", nowSec(handle)),
    });
    assert.equal(wrongPlayer.status, 401);
    assert.deepEqual(wrongPlayer.json, { ok: false, error: "auth_wrong_player" });

    // A consumed proof is refused on replay.
    const first = await socialCall(handle, "/social/state", A, "plaza");
    assert.equal(first.status, 200);
    const replay = await socialCall(handle, "/social/state", A, "plaza", {}, { auth: first.auth });
    assert.equal(replay.status, 403);
    assert.deepEqual(replay.json, { ok: false, error: "auth_replayed" });

    // Banned actors pass auth (so replay state is durable) but cannot use social endpoints.
    const ban = await post(handle.base, "/moderation/ban", { pubkey: A.pubkey }, ADMIN_TOKEN);
    assert.equal(ban.status, 200);
    const banned = await socialCall(handle, "/social/state", A, "plaza");
    assert.equal(banned.status, 403);
    assert.deepEqual(banned.json, { ok: false, error: "banned" });
    const unban = await post(handle.base, "/moderation/unban", { pubkey: A.pubkey }, ADMIN_TOKEN);
    assert.equal(unban.status, 200);
    const afterUnban = await socialCall(handle, "/social/state", A, "plaza");
    assert.equal(afterUnban.status, 200);
    assert.equal(afterUnban.json.ok, true);
  } finally {
    await stopHost(handle);
  }
});

test("friends: request, accept, decline, auto-accept, remove, block/unblock and state privacy", async () => {
  const handle = await startHost({ worlds: [PLAZA] });
  try {
    const emptyView = {
      playerPubkey: A.pubkey,
      friends: [],
      incomingFriendRequests: [],
      outgoingFriendRequests: [],
      blocked: [],
      groups: [],
      incomingGroupInvites: [],
    };
    assert.deepEqual(await stateOf(handle, A), { ok: true, ...emptyView });

    // Request -> incoming/outgoing state -> accept.
    const request = await socialCall(handle, "/social/friends/request", A, "plaza", { target: B.pubkey });
    assert.equal(request.status, 200);
    assert.deepEqual(request.json, { ok: true, autoAccepted: false });
    let aState = await stateOf(handle, A);
    let bState = await stateOf(handle, B);
    assert.equal(aState.outgoingFriendRequests.length, 1);
    assert.deepEqual(aState.outgoingFriendRequests[0], { to: B.pubkey, createdAt: aState.outgoingFriendRequests[0].createdAt });
    assert.equal(typeof aState.outgoingFriendRequests[0].createdAt, "number");
    assert.equal(aState.friends.length, 0);
    assert.equal(aState.incomingFriendRequests.length, 0);
    assert.deepEqual(bState.incomingFriendRequests, [{ from: A.pubkey, createdAt: aState.outgoingFriendRequests[0].createdAt }]);
    assert.equal(bState.outgoingFriendRequests.length, 0);

    // Identical pending request is idempotent (no duplicate, no error).
    const repeated = await socialCall(handle, "/social/friends/request", A, "plaza", { target: B.pubkey });
    assert.equal(repeated.status, 200);
    assert.deepEqual(repeated.json, { ok: true, autoAccepted: false });
    assert.equal((await stateOf(handle, B)).incomingFriendRequests.length, 1);

    // Accept: friendship for both sides and all pending requests between the pair disappear.
    const accept = await socialCall(handle, "/social/friends/respond", B, "plaza", { from: A.pubkey, accept: true });
    assert.equal(accept.status, 200);
    assert.equal(accept.json.ok, true);
    assert.equal(accept.json.accepted, true);
    assert.equal(typeof accept.json.since, "number");
    aState = await stateOf(handle, A);
    bState = await stateOf(handle, B);
    assert.deepEqual(aState.friends, [{ pubkey: B.pubkey, since: accept.json.since }]);
    assert.deepEqual(bState.friends, [{ pubkey: A.pubkey, since: accept.json.since }]);
    assert.equal(aState.outgoingFriendRequests.length, 0);
    assert.equal(aState.incomingFriendRequests.length, 0);
    assert.equal(bState.outgoingFriendRequests.length, 0);
    assert.equal(bState.incomingFriendRequests.length, 0);

    // Responding again finds nothing; requesting an existing friend is already_friends.
    const respondAgain = await socialCall(handle, "/social/friends/respond", B, "plaza", { from: A.pubkey, accept: true });
    assert.equal(respondAgain.status, 404);
    assert.deepEqual(respondAgain.json, { ok: false, error: "friend_request_not_found" });
    const already = await socialCall(handle, "/social/friends/request", A, "plaza", { target: B.pubkey });
    assert.equal(already.status, 409);
    assert.deepEqual(already.json, { ok: false, error: "already_friends" });

    // Remove is idempotent and reports whether a friendship existed.
    const removed = await socialCall(handle, "/social/friends/remove", A, "plaza", { target: B.pubkey });
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.json, { ok: true, removed: true });
    const removedAgain = await socialCall(handle, "/social/friends/remove", A, "plaza", { target: B.pubkey });
    assert.equal(removedAgain.status, 200);
    assert.deepEqual(removedAgain.json, { ok: true, removed: false });
    assert.equal((await stateOf(handle, A)).friends.length, 0);

    // Decline removes the request without creating a friendship.
    assert.equal((await socialCall(handle, "/social/friends/request", A, "plaza", { target: B.pubkey })).status, 200);
    const decline = await socialCall(handle, "/social/friends/respond", B, "plaza", { from: A.pubkey, accept: false });
    assert.equal(decline.status, 200);
    assert.deepEqual(decline.json, { ok: true, accepted: false });
    assert.equal((await stateOf(handle, A)).outgoingFriendRequests.length, 0);
    assert.equal((await stateOf(handle, B)).incomingFriendRequests.length, 0);
    assert.equal((await stateOf(handle, A)).friends.length, 0);
    const declineAgain = await socialCall(handle, "/social/friends/respond", B, "plaza", { from: A.pubkey, accept: false });
    assert.equal(declineAgain.status, 404);
    assert.deepEqual(declineAgain.json, { ok: false, error: "friend_request_not_found" });

    // A reverse pending request auto-accepts into a friendship.
    assert.equal((await socialCall(handle, "/social/friends/request", A, "plaza", { target: B.pubkey })).status, 200);
    const auto = await socialCall(handle, "/social/friends/request", B, "plaza", { target: A.pubkey });
    assert.equal(auto.status, 200);
    assert.deepEqual(auto.json, { ok: true, autoAccepted: true });
    aState = await stateOf(handle, A);
    bState = await stateOf(handle, B);
    assert.equal(aState.friends.length, 1);
    assert.equal(bState.friends.length, 1);
    assert.equal(aState.outgoingFriendRequests.length + aState.incomingFriendRequests.length, 0);
    assert.equal(bState.outgoingFriendRequests.length + bState.incomingFriendRequests.length, 0);

    // Blocking a friend removes the friendship and only the blocker sees the block.
    const block = await socialCall(handle, "/social/blocks", A, "plaza", { target: B.pubkey, blocked: true });
    assert.equal(block.status, 200);
    assert.deepEqual(block.json, { ok: true, blocked: true });
    aState = await stateOf(handle, A);
    bState = await stateOf(handle, B);
    assert.equal(aState.friends.length, 0);
    assert.equal(bState.friends.length, 0);
    assert.deepEqual(aState.blocked, [B.pubkey]);
    assert.deepEqual(bState.blocked, [], "the blocked player must not learn who blocked them");
    assert.equal(aState.outgoingFriendRequests.length + aState.incomingFriendRequests.length, 0);
    assert.equal(bState.outgoingFriendRequests.length + bState.incomingFriendRequests.length, 0);
    const blockAgain = await socialCall(handle, "/social/blocks", A, "plaza", { target: B.pubkey, blocked: true });
    assert.equal(blockAgain.status, 200);
    assert.deepEqual((await stateOf(handle, A)).blocked, [B.pubkey]);

    // Either direction is refused while a block exists.
    for (const [actor, target, label] of [
      [A, B, "blocker requests blocked player"],
      [B, A, "blocked player requests blocker"],
    ] as const) {
      const refused = await socialCall(handle, "/social/friends/request", actor, "plaza", { target: target.pubkey });
      assert.equal(refused.status, 403, label);
      assert.deepEqual(refused.json, { ok: false, error: "blocked" });
    }

    // Unblock is idempotent, then requests work again.
    const unblock = await socialCall(handle, "/social/blocks", A, "plaza", { target: B.pubkey, blocked: false });
    assert.equal(unblock.status, 200);
    assert.deepEqual(unblock.json, { ok: true, blocked: false });
    const unblockAgain = await socialCall(handle, "/social/blocks", A, "plaza", { target: B.pubkey, blocked: false });
    assert.equal(unblockAgain.status, 200);
    assert.deepEqual((await stateOf(handle, A)).blocked, []);
    assert.equal((await socialCall(handle, "/social/friends/request", B, "plaza", { target: A.pubkey })).status, 200);
    // Blocking removes a pending request from the blocked player to the blocker as well.
    const blockPending = await socialCall(handle, "/social/blocks", A, "plaza", { target: B.pubkey, blocked: true });
    assert.equal(blockPending.status, 200);
    assert.equal((await stateOf(handle, A)).incomingFriendRequests.length, 0);
    assert.equal((await stateOf(handle, B)).outgoingFriendRequests.length, 0);
    // Unblock, create the opposite pending direction, and verify a block by B removes it too.
    assert.equal((await socialCall(handle, "/social/blocks", A, "plaza", { target: B.pubkey, blocked: false })).status, 200);
    assert.equal((await socialCall(handle, "/social/friends/request", A, "plaza", { target: B.pubkey })).status, 200);
    assert.equal((await socialCall(handle, "/social/blocks", B, "plaza", { target: A.pubkey, blocked: true })).status, 200);
    assert.equal((await stateOf(handle, A)).outgoingFriendRequests.length, 0);
    assert.deepEqual((await stateOf(handle, B)).blocked, [A.pubkey]);
    assert.deepEqual((await stateOf(handle, A)).blocked, [], "no leakage in the other direction either");
    assert.equal((await socialCall(handle, "/social/blocks", B, "plaza", { target: A.pubkey, blocked: false })).status, 200);

    // Normalization accepts uppercase/whitespace and stores canonical lowercase.
    const normalized = await socialCall(handle, "/social/friends/request", A, "plaza", {
      target: `  ${B.pubkey.toUpperCase()}  `,
    });
    assert.equal(normalized.status, 200);
    const normalizedState = await stateOf(handle, B);
    assert.deepEqual(normalizedState.incomingFriendRequests.map((entry: any) => entry.from), [A.pubkey]);
    const normalizedAccept = await socialCall(handle, "/social/friends/respond", B, "plaza", {
      from: ` ${A.pubkey.toUpperCase()} `,
      accept: true,
    });
    assert.equal(normalizedAccept.status, 200);
    assert.equal(normalizedAccept.json.accepted, true);

    // Self and malformed inputs are rejected with stable errors.
    for (const [route, fields, error] of [
      ["/social/friends/request", { target: A.pubkey }, "cannot_friend_self"],
      ["/social/friends/remove", { target: A.pubkey }, "cannot_friend_self"],
      ["/social/blocks", { target: A.pubkey, blocked: true }, "cannot_block_self"],
      ["/social/friends/request", { target: "not-a-pubkey" }, "invalid_target"],
      ["/social/friends/remove", { target: "not-a-pubkey" }, "invalid_target"],
      ["/social/blocks", { target: "not-a-pubkey", blocked: true }, "invalid_target"],
      ["/social/friends/respond", { from: "not-a-pubkey", accept: true }, "invalid_from"],
      ["/social/friends/respond", { from: A.pubkey, accept: "yes" }, "invalid_accept"],
      ["/social/blocks", { target: B.pubkey, blocked: "yes" }, "invalid_blocked"],
    ] as const) {
      const rejected = await socialCall(handle, route, A, "plaza", fields as Record<string, unknown>);
      assert.equal(rejected.status, 400, `${route} ${error}`);
      assert.deepEqual(rejected.json, { ok: false, error });
    }
  } finally {
    await stopHost(handle);
  }
});

test("groups: create, visibility filtering, invites, respond, join and world scoping", async () => {
  const handle = await startHost();
  try {
    // Invite-only is the default; `open` is explicit. The creator is the owner.
    const alpha = await createGroup(handle, A, "Alpha");
    assert.equal(alpha.worldId, "plaza");
    assert.equal(alpha.owner, A.pubkey);
    assert.equal(alpha.visibility, "invite-only");
    assert.deepEqual(alpha.members, { [A.pubkey]: "owner" });
    assert.equal(alpha.memberCount, 1);
    assert.equal(alpha.joined, true);
    assert.equal(alpha.invited, false);
    assert.equal(typeof alpha.createdAt, "number");
    assert.ok(alpha.groupId.length > 0);
    const openTown = await createGroup(handle, A, "Open Town", "open");
    assert.equal(openTown.visibility, "open");

    // Invite-only groups are visible only to members/invitees; open groups are visible in their world.
    let bState = await stateOf(handle, B);
    assert.equal(bState.groups.some((group: GroupView) => group.groupId === alpha.groupId), false);
    const bOpen = bState.groups.find((group: GroupView) => group.groupId === openTown.groupId);
    assert.ok(bOpen);
    assert.equal(bOpen.joined, false);
    assert.equal(bOpen.invited, false);
    assert.equal(bOpen.memberCount, 1);
    assert.deepEqual(bOpen.members, { [A.pubkey]: "owner" });
    assert.deepEqual((await stateOf(handle, B, "garden")).groups, [], "groups are world-scoped");
    assert.deepEqual((await stateOf(handle, B, "garden")).incomingGroupInvites, []);

    // Name and visibility validation.
    for (const [fields, error] of [
      [{ name: "" }, "invalid_name"],
      [{ name: "   " }, "invalid_name"],
      [{ name: "x".repeat(41) }, "invalid_name"],
      [{ name: "Bad visibility", visibility: "secret" }, "invalid_visibility"],
      [{ name: 42 }, "invalid_name"],
    ] as const) {
      const rejected = await socialCall(handle, "/social/groups", A, "plaza", fields as Record<string, unknown>);
      assert.equal(rejected.status, 400, JSON.stringify(fields));
      assert.deepEqual(rejected.json, { ok: false, error });
    }
    const forty = await createGroup(handle, B, "n".repeat(40));
    assert.equal(forty.name.length, 40);

    // Only owners/moderators invite; members cannot.
    const nonMemberInvite = await socialCall(handle, "/social/groups/invite", B, "plaza", {
      groupId: alpha.groupId,
      target: C.pubkey,
    });
    assert.equal(nonMemberInvite.status, 403);
    assert.deepEqual(nonMemberInvite.json, { ok: false, error: "not_group_manager" });

    // Invite -> invitee sees the group and pending invite (but not before).
    const invite = await socialCall(handle, "/social/groups/invite", A, "plaza", {
      groupId: alpha.groupId,
      target: B.pubkey,
    });
    assert.equal(invite.status, 200);
    assert.equal(invite.json.ok, true);
    bState = await stateOf(handle, B);
    const bAlpha = bState.groups.find((group: GroupView) => group.groupId === alpha.groupId);
    assert.ok(bAlpha);
    assert.equal(bAlpha.joined, false);
    assert.equal(bAlpha.invited, true);
    assert.equal(bAlpha.inviteFrom, A.pubkey);
    assert.equal(bAlpha.memberCount, 1);
    assert.equal(bState.incomingGroupInvites.length, 1);
    assert.deepEqual(
      { ...bState.incomingGroupInvites[0], createdAt: 0 },
      { groupId: alpha.groupId, groupName: "Alpha", from: A.pubkey, createdAt: 0 },
    );
    assert.equal(typeof bState.incomingGroupInvites[0].createdAt, "number");
    // Group list is unchanged for players with neither membership nor invite.
    assert.equal((await stateOf(handle, C)).groups.some((group: GroupView) => group.groupId === alpha.groupId), false);

    const duplicateInvite = await socialCall(handle, "/social/groups/invite", A, "plaza", {
      groupId: alpha.groupId,
      target: B.pubkey,
    });
    assert.equal(duplicateInvite.status, 409);
    assert.deepEqual(duplicateInvite.json, { ok: false, error: "already_invited" });
    const selfInvite = await socialCall(handle, "/social/groups/invite", A, "plaza", {
      groupId: alpha.groupId,
      target: A.pubkey,
    });
    assert.equal(selfInvite.status, 400);
    assert.deepEqual(selfInvite.json, { ok: false, error: "cannot_invite_self" });
    const invalidTarget = await socialCall(handle, "/social/groups/invite", A, "plaza", {
      groupId: alpha.groupId,
      target: "nope",
    });
    assert.equal(invalidTarget.status, 400);
    assert.deepEqual(invalidTarget.json, { ok: false, error: "invalid_target" });

    // Only the invitee can respond; decline removes the invite.
    const wrongResponder = await socialCall(handle, "/social/groups/respond", C, "plaza", {
      groupId: alpha.groupId,
      accept: true,
    });
    assert.equal(wrongResponder.status, 404);
    assert.deepEqual(wrongResponder.json, { ok: false, error: "group_invite_not_found" });
    const decline = await socialCall(handle, "/social/groups/respond", B, "plaza", {
      groupId: alpha.groupId,
      accept: false,
    });
    assert.equal(decline.status, 200);
    assert.equal(decline.json.accepted, false);
    assert.equal(decline.json.group.joined, false);
    assert.equal(decline.json.group.invited, false);
    bState = await stateOf(handle, B);
    assert.equal(bState.incomingGroupInvites.length, 0);
    assert.equal(bState.groups.some((group: GroupView) => group.groupId === alpha.groupId), false);
    assert.equal(decline.json.group.memberCount, 1);

    // Re-invite and accept: B becomes a plain member; the invite is consumed.
    assert.equal(
      (await socialCall(handle, "/social/groups/invite", A, "plaza", { groupId: alpha.groupId, target: B.pubkey })).status,
      200,
    );
    const accept = await socialCall(handle, "/social/groups/respond", B, "plaza", {
      groupId: alpha.groupId,
      accept: true,
    });
    assert.equal(accept.status, 200);
    assert.equal(accept.json.accepted, true);
    assert.equal(accept.json.group.joined, true);
    assert.equal(accept.json.group.invited, false);
    assert.equal(accept.json.group.memberCount, 2);
    assert.deepEqual(accept.json.group.members, { [A.pubkey]: "owner", [B.pubkey]: "member" });
    bState = await stateOf(handle, B);
    assert.equal(bState.groups.find((group: GroupView) => group.groupId === alpha.groupId)?.joined, true);
    assert.equal(bState.incomingGroupInvites.length, 0);
    const inviteMember = await socialCall(handle, "/social/groups/invite", A, "plaza", {
      groupId: alpha.groupId,
      target: B.pubkey,
    });
    assert.equal(inviteMember.status, 409);
    assert.deepEqual(inviteMember.json, { ok: false, error: "target_already_member" });

    // Invite-only join without an invite is refused with invite_required.
    const noInvite = await socialCall(handle, "/social/groups/join", C, "plaza", { groupId: alpha.groupId });
    assert.equal(noInvite.status, 403);
    assert.deepEqual(noInvite.json, { ok: false, error: "invite_required" });
    assert.equal((await stateOf(handle, C)).groups.some((group: GroupView) => group.groupId === alpha.groupId), false);

    // Open groups can be joined directly, idempotently.
    const joinedOpen = await socialCall(handle, "/social/groups/join", C, "plaza", { groupId: openTown.groupId });
    assert.equal(joinedOpen.status, 200);
    assert.equal(joinedOpen.json.group.joined, true);
    assert.equal(joinedOpen.json.group.memberCount, 2);
    const joinedOpenAgain = await socialCall(handle, "/social/groups/join", C, "plaza", { groupId: openTown.groupId });
    assert.equal(joinedOpenAgain.status, 200);
    assert.equal(joinedOpenAgain.json.group.memberCount, 2);

    // Joining an invite-only group with a pending invite consumes it (the respond path is equivalent).
    assert.equal(
      (await socialCall(handle, "/social/groups/invite", A, "plaza", { groupId: alpha.groupId, target: C.pubkey })).status,
      200,
    );
    const joinedInvited = await socialCall(handle, "/social/groups/join", C, "plaza", { groupId: alpha.groupId });
    assert.equal(joinedInvited.status, 200);
    assert.equal(joinedInvited.json.group.joined, true);
    assert.equal(joinedInvited.json.group.memberCount, 3);
    assert.equal((await stateOf(handle, C)).incomingGroupInvites.length, 0);

    // A plain member still cannot invite.
    const memberInvite = await socialCall(handle, "/social/groups/invite", B, "plaza", {
      groupId: alpha.groupId,
      target: D.pubkey,
    });
    assert.equal(memberInvite.status, 403);
    assert.deepEqual(memberInvite.json, { ok: false, error: "not_group_manager" });

    // Groups belong to one world: a player authenticated for plaza cannot act on a garden group.
    const gardenGroup = await createGroup(handle, A, "Garden Town", "open", "garden");
    assert.equal(gardenGroup.worldId, "garden");
    assert.equal((await stateOf(handle, A, "garden")).groups.some((group: GroupView) => group.groupId === gardenGroup.groupId), true);
    assert.equal((await stateOf(handle, A, "plaza")).groups.some((group: GroupView) => group.groupId === gardenGroup.groupId), false);
    assert.equal((await stateOf(handle, B, "plaza")).groups.some((group: GroupView) => group.groupId === gardenGroup.groupId), false);
    for (const [route, fields] of [
      ["/social/groups/join", { groupId: gardenGroup.groupId }],
      ["/social/groups/invite", { groupId: gardenGroup.groupId, target: D.pubkey }],
      ["/social/groups/leave", { groupId: gardenGroup.groupId }],
    ] as const) {
      const crossWorld = await socialCall(handle, route, A, "plaza", fields as Record<string, unknown>);
      assert.equal(crossWorld.status, 404, route);
      assert.deepEqual(crossWorld.json, { ok: false, error: "group_not_found" });
    }

    // Unknown and malformed group ids.
    for (const [route, fields, status, error] of [
      ["/social/groups/join", { groupId: "missing" }, 404, "group_not_found"],
      ["/social/groups/join", { groupId: "" }, 400, "invalid_group_id"],
      ["/social/groups/join", { groupId: 42 }, 400, "invalid_group_id"],
      ["/social/groups/invite", { groupId: "missing", target: B.pubkey }, 404, "group_not_found"],
      ["/social/groups/respond", { groupId: "missing", accept: true }, 404, "group_not_found"],
      ["/social/groups/leave", { groupId: "missing" }, 404, "group_not_found"],
      ["/social/groups/role", { groupId: "missing", target: B.pubkey, role: "moderator" }, 404, "group_not_found"],
      ["/social/groups/remove-member", { groupId: "missing", target: B.pubkey }, 404, "group_not_found"],
    ] as const) {
      const rejected = await socialCall(handle, route, A, "plaza", fields as Record<string, unknown>);
      assert.equal(rejected.status, status, route);
      assert.deepEqual(rejected.json, { ok: false, error });
    }
    const invalidAccept = await socialCall(handle, "/social/groups/respond", A, "plaza", {
      groupId: alpha.groupId,
      accept: "yes",
    });
    assert.equal(invalidAccept.status, 400);
    assert.deepEqual(invalidAccept.json, { ok: false, error: "invalid_accept" });
  } finally {
    await stopHost(handle);
  }
});

test("groups: roles, removal constraints, and owner leave promotion/deletion", async () => {
  const handle = await startHost({ worlds: [PLAZA] });
  try {
    // Build a group with an owner, two moderators and plain members.
    const roles = await createGroup(handle, A, "Roles");
    await addMember(handle, roles.groupId, A, B);
    await addMember(handle, roles.groupId, A, C);
    await addMember(handle, roles.groupId, A, D);
    await addMember(handle, roles.groupId, A, E);

    // Role changes are owner-only and limited to moderator/member.
    const notOwner = await socialCall(handle, "/social/groups/role", B, "plaza", {
      groupId: roles.groupId,
      target: C.pubkey,
      role: "moderator",
    });
    assert.equal(notOwner.status, 403);
    assert.deepEqual(notOwner.json, { ok: false, error: "not_group_owner" });
    const promote = await socialCall(handle, "/social/groups/role", A, "plaza", {
      groupId: roles.groupId,
      target: B.pubkey,
      role: "moderator",
    });
    assert.equal(promote.status, 200);
    assert.equal(promote.json.group.members[B.pubkey], "moderator");
    const promoteD = await socialCall(handle, "/social/groups/role", A, "plaza", {
      groupId: roles.groupId,
      target: D.pubkey,
      role: "moderator",
    });
    assert.equal(promoteD.status, 200);
    assert.equal(promoteD.json.group.members[D.pubkey], "moderator");
    for (const [fields, status, error] of [
      [{ target: B.pubkey, role: "owner" }, 400, "invalid_role"],
      [{ target: A.pubkey, role: "moderator" }, 400, "cannot_change_owner_role"],
      [{ target: E.pubkey, role: "admin" }, 400, "invalid_role"],
      [{ target: "not-a-pubkey", role: "moderator" }, 400, "invalid_target"],
    ] as const) {
      const rejected = await socialCall(handle, "/social/groups/role", A, "plaza", {
        groupId: roles.groupId,
        ...fields,
      });
      assert.equal(rejected.status, status, JSON.stringify(fields));
      assert.deepEqual(rejected.json, { ok: false, error });
    }
    // A non-member is target_not_member.
    const nonMemberTarget = await socialCall(handle, "/social/groups/role", A, "plaza", {
      groupId: roles.groupId,
      target: "66".repeat(32),
      role: "moderator",
    });
    assert.equal(nonMemberTarget.status, 404);
    assert.deepEqual(nonMemberTarget.json, { ok: false, error: "target_not_member" });

    // A moderator can invite and can remove plain members...
    const moderatorInvite = await socialCall(handle, "/social/groups/invite", B, "plaza", {
      groupId: roles.groupId,
      target: "77".repeat(32),
    });
    assert.equal(moderatorInvite.status, 200);
    const moderatorRemove = await socialCall(handle, "/social/groups/remove-member", B, "plaza", {
      groupId: roles.groupId,
      target: C.pubkey,
    });
    assert.equal(moderatorRemove.status, 200);
    assert.equal(Object.hasOwn(moderatorRemove.json.group.members, C.pubkey), false);
    assert.equal((await stateOf(handle, C)).groups.some((group: GroupView) => group.groupId === roles.groupId), false);

    // ...but not another moderator, the owner, or themselves.
    for (const [actor, target, status, error] of [
      [B, D, 403, "insufficient_role"],
      [B, A, 403, "cannot_remove_owner"],
      [B, B, 400, "cannot_remove_self"],
      [E, C, 403, "not_group_manager"],
    ] as const) {
      const rejected = await socialCall(handle, "/social/groups/remove-member", actor, "plaza", {
        groupId: roles.groupId,
        target: target.pubkey,
      });
      assert.equal(rejected.status, status, `${error}`);
      assert.deepEqual(rejected.json, { ok: false, error });
    }
    // The owner can remove a moderator, but not themselves; missing target is target_not_member.
    const ownerRemove = await socialCall(handle, "/social/groups/remove-member", A, "plaza", {
      groupId: roles.groupId,
      target: B.pubkey,
    });
    assert.equal(ownerRemove.status, 200);
    assert.equal(Object.hasOwn(ownerRemove.json.group.members, B.pubkey), false);
    assert.equal((await stateOf(handle, B)).groups.some((group: GroupView) => group.groupId === roles.groupId), false);
    const ownerSelf = await socialCall(handle, "/social/groups/remove-member", A, "plaza", {
      groupId: roles.groupId,
      target: A.pubkey,
    });
    assert.equal(ownerSelf.status, 400);
    assert.deepEqual(ownerSelf.json, { ok: false, error: "cannot_remove_self" });
    const removeMissing = await socialCall(handle, "/social/groups/remove-member", A, "plaza", {
      groupId: roles.groupId,
      target: "88".repeat(32),
    });
    assert.equal(removeMissing.status, 404);
    assert.deepEqual(removeMissing.json, { ok: false, error: "target_not_member" });

    // Owner leaving promotes the alphabetically first moderator.
    const promotion = await createGroup(handle, A, "Promotion");
    await addMember(handle, promotion.groupId, A, B);
    await addMember(handle, promotion.groupId, A, C);
    await addMember(handle, promotion.groupId, A, D);
    for (const moderator of [B, C]) {
      assert.equal(
        (
          await socialCall(handle, "/social/groups/role", A, "plaza", {
            groupId: promotion.groupId,
            target: moderator.pubkey,
            role: "moderator",
          })
        ).status,
        200,
      );
    }
    const moderatorOrder = [B.pubkey, C.pubkey].sort();
    let firstOwner = moderatorOrder[0]!;
    let secondOwner = moderatorOrder[1]!;
    const leaveOwner = await socialCall(handle, "/social/groups/leave", A, "plaza", { groupId: promotion.groupId });
    assert.equal(leaveOwner.status, 200);
    assert.equal(leaveOwner.json.group.owner, firstOwner);
    assert.equal(leaveOwner.json.group.members[firstOwner], "owner");
    assert.equal(leaveOwner.json.group.members[secondOwner], "moderator");
    assert.equal(leaveOwner.json.group.members[D.pubkey], "member");
    assert.equal(leaveOwner.json.group.joined, false);
    assert.equal(leaveOwner.json.group.memberCount, 3);
    assert.equal(Object.hasOwn(leaveOwner.json.group.members, A.pubkey), false);
    assert.equal((await stateOf(handle, A)).groups.some((group: GroupView) => group.groupId === promotion.groupId), false);
    // The old owner is no longer a member.
    const oldOwnerAgain = await socialCall(handle, "/social/groups/leave", A, "plaza", { groupId: promotion.groupId });
    assert.equal(oldOwnerAgain.status, 403);
    assert.deepEqual(oldOwnerAgain.json, { ok: false, error: "not_group_member" });

    // New owner leaves: the remaining moderator is promoted over the plain member.
    const firstActor = [B, C].find((actor) => actor.pubkey === firstOwner)!;
    const secondActor = [B, C].find((actor) => actor.pubkey === secondOwner)!;
    const leaveSecond = await socialCall(handle, "/social/groups/leave", firstActor, "plaza", {
      groupId: promotion.groupId,
    });
    assert.equal(leaveSecond.status, 200);
    assert.equal(leaveSecond.json.group.owner, secondOwner);
    assert.equal(leaveSecond.json.group.members[secondOwner], "owner");
    assert.equal(leaveSecond.json.group.members[D.pubkey], "member");
    // The remaining owner leaves: the plain member is promoted.
    const leaveThird = await socialCall(handle, "/social/groups/leave", secondActor, "plaza", {
      groupId: promotion.groupId,
    });
    assert.equal(leaveThird.status, 200);
    assert.equal(leaveThird.json.group.owner, D.pubkey);
    assert.equal(leaveThird.json.group.members[D.pubkey], "owner");
    assert.equal(leaveThird.json.group.memberCount, 1);

    // Pending invites are removed when the last member deletes the group.
    const inviteE = await socialCall(handle, "/social/groups/invite", D, "plaza", {
      groupId: promotion.groupId,
      target: E.pubkey,
    });
    assert.equal(inviteE.status, 200);
    // A pending invitee is not a member and cannot leave.
    const nonMemberLeave = await socialCall(handle, "/social/groups/leave", E, "plaza", {
      groupId: promotion.groupId,
    });
    assert.equal(nonMemberLeave.status, 403);
    assert.deepEqual(nonMemberLeave.json, { ok: false, error: "not_group_member" });
    assert.equal((await stateOf(handle, E)).incomingGroupInvites.length, 1);
    const deleteGroup = await socialCall(handle, "/social/groups/leave", D, "plaza", {
      groupId: promotion.groupId,
    });
    assert.equal(deleteGroup.status, 200);
    assert.equal(deleteGroup.json.group, null);
    assert.equal((await stateOf(handle, D)).groups.some((group: GroupView) => group.groupId === promotion.groupId), false);
    const eState = await stateOf(handle, E);
    assert.equal(eState.incomingGroupInvites.length, 0);
    assert.equal(eState.groups.some((group: GroupView) => group.groupId === promotion.groupId), false);
    const respondDeleted = await socialCall(handle, "/social/groups/respond", E, "plaza", {
      groupId: promotion.groupId,
      accept: true,
    });
    assert.equal(respondDeleted.status, 404);
    assert.deepEqual(respondDeleted.json, { ok: false, error: "group_not_found" });

    // With no moderators, the owner leaving promotes the alphabetically first member.
    const membersOnly = await createGroup(handle, A, "Members Only");
    await addMember(handle, membersOnly.groupId, A, B);
    await addMember(handle, membersOnly.groupId, A, C);
    await addMember(handle, membersOnly.groupId, A, D);
    const firstMember = [B.pubkey, C.pubkey, D.pubkey].sort()[0]!;
    const leaveMembersOnly = await socialCall(handle, "/social/groups/leave", A, "plaza", {
      groupId: membersOnly.groupId,
    });
    assert.equal(leaveMembersOnly.status, 200);
    assert.equal(leaveMembersOnly.json.group.owner, firstMember);
    assert.equal(leaveMembersOnly.json.group.members[firstMember], "owner");
    assert.equal(leaveMembersOnly.json.group.memberCount, 3);

    // The sole owner leaving deletes the group.
    const solo = await createGroup(handle, A, "Solo");
    const soloDelete = await socialCall(handle, "/social/groups/leave", A, "plaza", { groupId: solo.groupId });
    assert.equal(soloDelete.status, 200);
    assert.equal(soloDelete.json.group, null);
    assert.equal((await stateOf(handle, A)).groups.some((group: GroupView) => group.groupId === solo.groupId), false);
    const soloMissing = await socialCall(handle, "/social/groups/join", B, "plaza", { groupId: solo.groupId });
    assert.equal(soloMissing.status, 404);
    assert.deepEqual(soloMissing.json, { ok: false, error: "group_not_found" });
  } finally {
    await stopHost(handle);
  }
});

test("reports: validation, admin queue, dismiss/mute/ban, kick, and durable rollback paths", async () => {
  let clock = 1_800_000_000_000;
  const handle = await startHost({ worlds: [PLAZA, GARDEN], now: () => clock });
  let cRoom: Awaited<ReturnType<typeof joinRoom>> | undefined;
  try {
    const advance = (seconds: number) => {
      clock += seconds * 1000;
    };

    // Player validation: self, target, reason and detail bounds.
    for (const [fields, error] of [
      [{ target: A.pubkey, reason: "self" }, "cannot_report_self"],
      [{ target: "not-a-pubkey", reason: "x" }, "invalid_target"],
      [{ target: B.pubkey, reason: "" }, "invalid_reason"],
      [{ target: B.pubkey, reason: "x".repeat(81) }, "invalid_reason"],
      [{ target: B.pubkey, reason: 42 }, "invalid_reason"],
      [{ target: B.pubkey, reason: "x", detail: "d".repeat(501) }, "invalid_detail"],
      [{ target: B.pubkey, reason: "x", detail: 42 }, "invalid_detail"],
    ] as const) {
      const rejected = await socialCall(handle, "/social/reports", A, "plaza", fields as Record<string, unknown>);
      assert.equal(rejected.status, 400, JSON.stringify(fields));
      assert.deepEqual(rejected.json, { ok: false, error });
    }
    // Boundary lengths are accepted (80-char reason, 500-char detail) and trimmed.
    const boundary = await socialCall(handle, "/social/reports", A, "plaza", {
      target: ` ${B.pubkey.toUpperCase()} `,
      reason: ` ${"r".repeat(80)} `,
      detail: ` ${"d".repeat(500)} `,
    });
    assert.equal(boundary.status, 200, JSON.stringify(boundary.json));
    assert.equal(boundary.json.ok, true);
    assert.equal(typeof boundary.json.reportId, "string");
    const boundaryId = boundary.json.reportId as string;
    let reports = (await getJson(handle.base, "/reports", ADMIN_TOKEN)).json.reports as any[];
    assert.equal(reports.length, 1);
    assert.equal(reports[0].reportId, boundaryId);
    assert.equal(reports[0].reporter, A.pubkey);
    assert.equal(reports[0].target, B.pubkey);
    assert.equal(reports[0].worldId, "plaza");
    assert.equal(reports[0].reason.length, 80);
    assert.equal(reports[0].detail.length, 500);
    assert.equal(reports[0].status, "open");
    assert.equal(reports[0].resolvedAt, undefined);
    assert.equal(typeof reports[0].createdAt, "number");
    // Clean up the boundary report so later open/report counts are simple.
    assert.equal(
      (await post(handle.base, `/reports/${boundaryId}/resolve`, { action: "dismiss" }, ADMIN_TOKEN)).status,
      200,
    );

    // Reports are host-local and can be filed without joining a room or targeting a player in the actor's world.
    advance(2);
    const r1 = (await socialCall(handle, "/social/reports", A, "plaza", { target: C.pubkey, reason: "harassment", detail: "details" })).json.reportId as string;
    advance(2);
    const r2 = (await socialCall(handle, "/social/reports", A, "plaza", { target: C.pubkey, reason: "spam" })).json.reportId as string;
    advance(2);
    const r3 = (await socialCall(handle, "/social/reports", B, "garden", { target: A.pubkey, reason: "griefing" })).json.reportId as string;

    // Admin auth semantics match /moderation*: configured token required in header or Bearer form.
    for (const token of [undefined, "wrong", "Bearer-ish"]) {
      const denied = await getJson(handle.base, "/reports", token);
      assert.equal(denied.status, token === undefined ? 401 : 401);
      assert.deepEqual(denied.json, { ok: false, error: "admin_auth_required" });
    }
    const bearer = await getJson(handle.base, "/reports", ADMIN_TOKEN, true);
    assert.equal(bearer.status, 200);
    assert.equal(bearer.json.ok, true);
    const all = await getJson(handle.base, "/reports", ADMIN_TOKEN);
    assert.equal(all.status, 200);
    reports = all.json.reports;
    // The earlier boundary report was dismissed, so it is oldest and resolved, but still listed.
    assert.deepEqual(reports.map((report: any) => report.reportId), [r3, r2, r1, boundaryId], "newest first");
    assert.equal(reports[0].worldId, "garden");
    assert.equal(reports[1].worldId, "plaza");
    assert.equal(reports[0].status, "open");
    assert.equal(reports[3].status, "dismissed");
    // Filters.
    assert.deepEqual((await getJson(handle.base, "/reports?status=open", ADMIN_TOKEN)).json.reports.map((r: any) => r.reportId), [r3, r2, r1]);
    assert.deepEqual((await getJson(handle.base, "/reports?status=resolved", ADMIN_TOKEN)).json.reports, []);
    assert.deepEqual((await getJson(handle.base, "/reports?status=dismissed", ADMIN_TOKEN)).json.reports.map((r: any) => r.reportId), [boundaryId]);
    const badStatus = await getJson(handle.base, "/reports?status=bogus", ADMIN_TOKEN);
    assert.equal(badStatus.status, 400);
    assert.deepEqual(badStatus.json, { ok: false, error: "invalid_status" });

    // Resolve input validation and not-found behaviour do not mutate anything.
    for (const [body, status, error] of [
      [{ action: "kick" }, 400, "invalid_action"],
      [{}, 400, "invalid_action"],
      [{ action: "dismiss", note: "n".repeat(501) }, 400, "invalid_note"],
      [{ action: "dismiss", note: 42 }, 400, "invalid_note"],
      [{ action: "dismiss" }, 404, "report_not_found"],
    ] as const) {
      const rejected = await post(handle.base, "/reports/does-not-exist/resolve", body, ADMIN_TOKEN);
      assert.equal(rejected.status, status, JSON.stringify(body));
      assert.deepEqual(rejected.json, { ok: false, error });
    }

    // Dismiss: closes the report without touching moderation.
    const dismiss = await post(handle.base, `/reports/${r1}/resolve`, { action: "dismiss", note: "not a violation" }, ADMIN_TOKEN);
    assert.equal(dismiss.status, 200);
    assert.equal(dismiss.json.ok, true);
    assert.equal(dismiss.json.report.reportId, r1);
    assert.equal(dismiss.json.report.status, "dismissed");
    assert.equal(dismiss.json.report.resolvedBy, "admin");
    assert.equal(dismiss.json.report.resolutionNote, "not a violation");
    assert.equal(dismiss.json.report.resolvedAt, Math.floor(clock / 1000));
    assert.equal(dismiss.json.kicked, 0);
    assert.deepEqual((await getJson(handle.base, "/moderation", ADMIN_TOKEN)).json, { ok: true, banned: [], muted: [] });
    const dismissAgain = await post(handle.base, `/reports/${r1}/resolve`, { action: "dismiss" }, ADMIN_TOKEN);
    assert.equal(dismissAgain.status, 409);
    assert.deepEqual(dismissAgain.json, { ok: false, error: "report_not_open" });
    assert.deepEqual((await getJson(handle.base, "/reports?status=dismissed", ADMIN_TOKEN)).json.reports.map((r: any) => r.reportId).sort(), [boundaryId, r1].sort());

    // Mute: host-wide moderation mute is persisted, then the report is resolved.
    advance(2);
    const mute = await post(handle.base, `/reports/${r2}/resolve`, { action: "mute", note: "muted after review" }, ADMIN_TOKEN);
    assert.equal(mute.status, 200, JSON.stringify(mute.json));
    assert.equal(mute.json.report.status, "resolved");
    assert.equal(mute.json.report.resolutionNote, "muted after review");
    assert.equal(mute.json.report.resolvedBy, "admin");
    assert.equal(mute.json.report.resolvedAt, Math.floor(clock / 1000));
    assert.equal(mute.json.kicked, 0);
    assert.deepEqual((await getJson(handle.base, "/moderation", ADMIN_TOKEN)).json, { ok: true, banned: [], muted: [C.pubkey] });
    assert.equal(handle.host.moderation.isMuted(C.pubkey), true);
    assert.equal(handle.host.moderation.isBanned(C.pubkey), false);
    const muteAgain = await post(handle.base, `/reports/${r2}/resolve`, { action: "mute" }, ADMIN_TOKEN);
    assert.equal(muteAgain.status, 409);
    assert.deepEqual(muteAgain.json, { ok: false, error: "report_not_open" });

    // Ban: persists the host-wide ban, kicks active sessions, and resolves the report.
    cRoom = await joinRoom(handle, C, "plaza", "Cleo");
    await waitFor(() => (handle.host.runtimes.get("plaza")!.activePubkeys.includes(C.pubkey) ? true : undefined), "C join");
    advance(2);
    const r4 = (await socialCall(handle, "/social/reports", D, "plaza", { target: C.pubkey, reason: "abuse" })).json.reportId as string;
    const ban = await post(handle.base, `/reports/${r4}/resolve`, { action: "ban", note: "banned after review" }, ADMIN_TOKEN);
    assert.equal(ban.status, 200, JSON.stringify(ban.json));
    assert.equal(ban.json.report.status, "resolved");
    assert.equal(ban.json.report.resolutionNote, "banned after review");
    assert.equal(ban.json.kicked, 1);
    assert.deepEqual((await getJson(handle.base, "/moderation", ADMIN_TOKEN)).json, {
      ok: true,
      banned: [C.pubkey],
      muted: [C.pubkey],
    });
    await waitFor(() => cRoom!.leaves[0], "ban kick leave event");
    assert.deepEqual(cRoom.leaves[0], { code: 4001, reason: "banned" });
    await waitFor(
      () => (handle.host.runtimes.get("plaza")!.activePubkeys.includes(C.pubkey) ? undefined : true),
      "ban server-side cleanup",
    );
    const bannedSocial = await socialCall(handle, "/social/state", C, "plaza");
    assert.equal(bannedSocial.status, 403);
    assert.deepEqual(bannedSocial.json, { ok: false, error: "banned" });
    assert.deepEqual(
      (await getJson(handle.base, "/reports?status=resolved", ADMIN_TOKEN)).json.reports.map((r: any) => r.reportId),
      [r4, r2],
    );

    // A failed moderation write leaves the report open and applies no ban.
    advance(2);
    const r5 = (await socialCall(handle, "/social/reports", A, "plaza", { target: E.pubkey, reason: "mod failure" })).json.reportId as string;
    const moderationPath = path.join(handle.dataDir, "moderation.json");
    await rm(moderationPath, { force: true });
    await mkdir(moderationPath);
    const failedModeration = await post(handle.base, `/reports/${r5}/resolve`, { action: "ban", note: "should fail" }, ADMIN_TOKEN);
    assert.equal(failedModeration.status, 503);
    assert.deepEqual(failedModeration.json, { ok: false, error: "moderation_not_durable" });
    const moderationAfterFailure = (await getJson(handle.base, "/moderation", ADMIN_TOKEN)).json;
    assert.deepEqual(moderationAfterFailure, { ok: true, banned: [C.pubkey], muted: [C.pubkey] });
    assert.equal((await getJson(handle.base, "/reports?status=open", ADMIN_TOKEN)).json.reports.some((r: any) => r.reportId === r5), true);
    assert.equal((await getJson(handle.base, "/reports?status=open", ADMIN_TOKEN)).json.reports.find((r: any) => r.reportId === r5).status, "open");
    // Storage recovers; retrying the same resolve applies the ban and closes the report.
    await rm(moderationPath, { recursive: true, force: true });
    const retriedBan = await post(handle.base, `/reports/${r5}/resolve`, { action: "ban", note: "retried" }, ADMIN_TOKEN);
    assert.equal(retriedBan.status, 200, JSON.stringify(retriedBan.json));
    assert.equal(retriedBan.json.report.status, "resolved");
    assert.deepEqual((await getJson(handle.base, "/moderation", ADMIN_TOKEN)).json.banned, [C.pubkey, E.pubkey].sort());

    // A failed report save applies moderation first, returns report_not_durable, and leaves the report open for retry.
    advance(2);
    const r6 = (await socialCall(handle, "/social/reports", A, "plaza", { target: D.pubkey, reason: "report save failure" })).json.reportId as string;
    const socialPath = path.join(handle.dataDir, "social.json");
    await rm(socialPath, { force: true });
    await mkdir(socialPath);
    const failedReport = await post(handle.base, `/reports/${r6}/resolve`, { action: "mute", note: "should fail" }, ADMIN_TOKEN);
    assert.equal(failedReport.status, 503);
    assert.deepEqual(failedReport.json, { ok: false, error: "report_not_durable" });
    const moderationAfterReportFailure = (await getJson(handle.base, "/moderation", ADMIN_TOKEN)).json;
    assert.deepEqual(moderationAfterReportFailure.muted, [C.pubkey, D.pubkey].sort());
    assert.deepEqual(moderationAfterReportFailure.banned, [C.pubkey, E.pubkey].sort());
    assert.equal(handle.host.moderation.isMuted(D.pubkey), true);
    const openAfterReportFailure = (await getJson(handle.base, "/reports?status=open", ADMIN_TOKEN)).json.reports as any[];
    const stillOpen = openAfterReportFailure.find((report) => report.reportId === r6);
    assert.ok(stillOpen, "report remains open after a failed save");
    assert.equal(stillOpen.status, "open");
    assert.equal(stillOpen.resolvedAt, undefined);
    // Once the report file is writable again, retrying resolves it (the mute is idempotent).
    await rm(socialPath, { recursive: true, force: true });
    const retriedReport = await post(handle.base, `/reports/${r6}/resolve`, { action: "mute", note: "retried" }, ADMIN_TOKEN);
    assert.equal(retriedReport.status, 200, JSON.stringify(retriedReport.json));
    assert.equal(retriedReport.json.report.status, "resolved");
    assert.equal(retriedReport.json.report.resolutionNote, "retried");
    assert.deepEqual((await getJson(handle.base, "/moderation", ADMIN_TOKEN)).json.muted, [C.pubkey, D.pubkey].sort());
  } finally {
    await cRoom?.room.leave().catch(() => undefined);
    await stopHost(handle);
  }
});

test("reports admin endpoints require a configured admin token while player social stays open", async () => {
  const handle = await startHost({ adminToken: null });
  try {
    const reports = await getJson(handle.base, "/reports");
    assert.equal(reports.status, 403);
    assert.deepEqual(reports.json, { ok: false, error: "admin_not_configured" });
    const arbitrary = await getJson(handle.base, "/reports", "any-token");
    assert.equal(arbitrary.status, 403);
    assert.deepEqual(arbitrary.json, { ok: false, error: "admin_not_configured" });
    const resolve = await post(handle.base, "/reports/whatever/resolve", { action: "dismiss" });
    assert.equal(resolve.status, 403);
    assert.deepEqual(resolve.json, { ok: false, error: "admin_not_configured" });
    const resolveWithToken = await post(handle.base, "/reports/whatever/resolve", { action: "dismiss" }, "any-token");
    assert.equal(resolveWithToken.status, 403);
    assert.deepEqual(resolveWithToken.json, { ok: false, error: "admin_not_configured" });

    // Player social actions work without any admin token configured.
    const state = await stateOf(handle, A);
    assert.deepEqual(state.friends, []);
    const request = await socialCall(handle, "/social/friends/request", A, "plaza", { target: B.pubkey });
    assert.equal(request.status, 200);
    const report = await socialCall(handle, "/social/reports", A, "plaza", { target: B.pubkey, reason: "works" });
    assert.equal(report.status, 200);
    assert.equal(typeof report.json.reportId, "string");
  } finally {
    await stopHost(handle);
  }
});

test("social state survives host shutdown/restart with the same data directory", async () => {
  let handle = await startHost();
  const { dataDir, port, keypair } = handle;
  try {
    // Build friends, a block, a group with a member, a pending group invite and two reports.
    assert.equal((await socialCall(handle, "/social/friends/request", A, "plaza", { target: B.pubkey })).status, 200);
    assert.equal((await socialCall(handle, "/social/friends/respond", B, "plaza", { from: A.pubkey, accept: true })).status, 200);
    const blocked = await socialCall(handle, "/social/blocks", A, "plaza", { target: C.pubkey, blocked: true });
    assert.equal(blocked.status, 200);
    const group = await createGroup(handle, A, "Persisted Town");
    await addMember(handle, group.groupId, A, B);
    assert.equal(
      (await socialCall(handle, "/social/groups/invite", A, "plaza", { groupId: group.groupId, target: D.pubkey })).status,
      200,
    );
    const openReport = (await socialCall(handle, "/social/reports", A, "plaza", { target: C.pubkey, reason: "open report" })).json.reportId as string;
    const dismissedReport = (await socialCall(handle, "/social/reports", B, "plaza", { target: C.pubkey, reason: "dismissed report" })).json.reportId as string;
    assert.equal((await post(handle.base, `/reports/${dismissedReport}/resolve`, { action: "dismiss", note: "old" }, ADMIN_TOKEN)).status, 200);

    const beforeA = await stateOf(handle, A);
    const beforeD = await stateOf(handle, D);
    assert.equal(beforeA.friends.length, 1);
    assert.deepEqual(beforeA.blocked, [C.pubkey]);
    assert.equal(beforeA.groups.find((candidate: GroupView) => candidate.groupId === group.groupId)?.memberCount, 2);
    assert.equal(beforeD.incomingGroupInvites.length, 1);
    // Both reports survive; same-second timestamps mean their tie order is not asserted (ordering is covered above).
    const beforeReports = (await getJson(handle.base, "/reports", ADMIN_TOKEN)).json.reports as any[];
    const beforeById = new Map(beforeReports.map((report) => [report.reportId, report]));
    assert.equal(beforeById.size, 2);
    assert.equal(beforeById.get(openReport)?.status, "open");
    assert.equal(beforeById.get(dismissedReport)?.status, "dismissed");

    // Save a used proof to confirm the world auth ledger also survives the restart.
    const usedProof = (await socialCall(handle, "/social/state", A, "plaza")).auth;

    const stored = JSON.parse(await readFile(path.join(dataDir, "social.json"), "utf8"));
    assert.equal(isValidSocialState(stored), true);
    assert.equal(stored.friendships.length, 1);
    assert.equal(stored.groups.length, 1);

    await stopHost(handle, true);
    handle = await startHost({ dataDir, port, keypair, worlds: [PLAZA, GARDEN] });

    // All in-memory state is reloaded from social.json.
    const afterA = await stateOf(handle, A);
    const afterB = await stateOf(handle, B);
    const afterD = await stateOf(handle, D);
    assert.deepEqual(afterA.friends, beforeA.friends);
    assert.deepEqual(afterB.friends, beforeA.friends.map((entry: any) => ({ ...entry })).map((entry: any) => ({ pubkey: A.pubkey, since: entry.since })));
    assert.deepEqual(afterA.blocked, [C.pubkey]);
    assert.deepEqual(afterA.groups.find((candidate: GroupView) => candidate.groupId === group.groupId)?.members, {
      [A.pubkey]: "owner",
      [B.pubkey]: "member",
    });
    assert.equal(afterD.incomingGroupInvites.length, 1);
    assert.equal(afterD.incomingGroupInvites[0].groupId, group.groupId);
    const afterReports = (await getJson(handle.base, "/reports", ADMIN_TOKEN)).json.reports as any[];
    const afterById = new Map(afterReports.map((report) => [report.reportId, report]));
    assert.equal(afterById.size, 2);
    assert.equal(afterById.get(openReport)?.status, "open");
    assert.equal(afterById.get(dismissedReport)?.status, "dismissed");

    // The consumed social proof is still rejected as a replay after restart.
    const replay = await socialCall(handle, "/social/state", A, "plaza", {}, { auth: usedProof });
    assert.equal(replay.status, 403);
    assert.deepEqual(replay.json, { ok: false, error: "auth_replayed" });

    // Mutations keep working after reload: D accepts the pending invite.
    const accepted = await socialCall(handle, "/social/groups/respond", D, "plaza", { groupId: group.groupId, accept: true });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.json.group.joined, true);
    assert.equal(accepted.json.group.memberCount, 3);
    assert.equal((await stateOf(handle, A)).groups.find((candidate: GroupView) => candidate.groupId === group.groupId)?.memberCount, 3);
  } finally {
    await stopHost(handle, true);
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("SocialService enforces limits, validates snapshots and rolls back failed persistence", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-social-service-"));
  try {
    // Document the production defaults.
    assert.deepEqual(SOCIAL_LIMITS, {
      maxNameLength: 40,
      maxReasonLength: 80,
      maxDetailLength: 500,
      maxNoteLength: 500,
      maxOwnedGroups: 20,
      maxGroupMembers: 100,
      maxOutgoingFriendRequests: 100,
      maxOpenReports: 20,
    });
    assert.throws(() => normalizeSocialPubkey("nope"), (error: unknown) => {
      assert.ok(error instanceof SocialError);
      assert.equal(error.code, "invalid_pubkey");
      assert.equal(error.status, 400);
      return true;
    });
    assert.equal(normalizeSocialPubkey(`  ${A.pubkey.toUpperCase()}  `), A.pubkey);

    let now = 1000;
    const service = new SocialService(dir, {
      now: () => now,
      limits: {
        maxOutgoingFriendRequests: 2,
        maxOwnedGroups: 2,
        maxGroupMembers: 2,
        maxOpenReports: 5,
      },
    });
    await service.load();
    assert.deepEqual(service.snapshot(), {
      version: 1,
      friendRequests: [],
      friendships: [],
      blocks: [],
      groupInvites: [],
      groups: [],
      reports: [],
    });
    assert.equal(isValidSocialState(service.snapshot()), true);
    assert.equal(isValidSocialState({}), false);
    assert.equal(isValidSocialState({ ...service.snapshot(), version: 2 }), false);

    // Outgoing friend-request cap; an identical pending request stays idempotent; decline frees capacity.
    await service.requestFriend(A.pubkey, B.pubkey);
    await service.requestFriend(A.pubkey, C.pubkey);
    await assert.rejects(service.requestFriend(A.pubkey, D.pubkey), (error: unknown) => {
      assert.ok(error instanceof SocialError);
      assert.equal(error.code, "friend_request_limit");
      assert.equal(error.status, 409);
      return true;
    });
    assert.deepEqual(await service.requestFriend(A.pubkey, B.pubkey), { autoAccepted: false });
    assert.deepEqual(await service.respondFriendRequest(B.pubkey, A.pubkey, false), { accepted: false });
    await service.requestFriend(A.pubkey, D.pubkey);
    assert.equal(service.snapshot().friendRequests.length, 2);

    // Owned-group and member/invite caps.
    const inviteOnly = await service.createGroup(A.pubkey, "plaza", { name: "Invite Only" });
    const open = await service.createGroup(A.pubkey, "plaza", { name: "Open", visibility: "open" });
    await assert.rejects(service.createGroup(A.pubkey, "plaza", { name: "Third" }), (error: unknown) => {
      assert.ok(error instanceof SocialError);
      assert.equal(error.code, "group_limit_reached");
      return true;
    });
    // Another player's ownership is counted separately.
    await service.createGroup(B.pubkey, "plaza", { name: "B's group" });
    // Invite cap counts pending invites: owner + 1 pending = max 2.
    await service.inviteToGroup(A.pubkey, "plaza", inviteOnly.groupId, B.pubkey);
    await assert.rejects(service.inviteToGroup(A.pubkey, "plaza", inviteOnly.groupId, C.pubkey), (error: unknown) => {
      assert.ok(error instanceof SocialError);
      assert.equal(error.code, "group_full");
      return true;
    });
    // Open join cap: owner + one member = max 2.
    await service.joinGroup(C.pubkey, "plaza", open.groupId);
    await assert.rejects(service.joinGroup(D.pubkey, "plaza", open.groupId), (error: unknown) => {
      assert.ok(error instanceof SocialError);
      assert.equal(error.code, "group_full");
      return true;
    });
    // Accepting a pending invite fills the invite-only group; later invites fail.
    assert.equal((await service.respondToGroupInvite(B.pubkey, "plaza", inviteOnly.groupId, true)).accepted, true);
    await assert.rejects(service.inviteToGroup(A.pubkey, "plaza", inviteOnly.groupId, D.pubkey), (error: unknown) => {
      assert.ok(error instanceof SocialError);
      assert.equal(error.code, "group_full");
      return true;
    });

    // Report caps and report ordering/filtering use the injected clock.
    const reportIds: string[] = [];
    for (const [offset, target, reason] of [
      [0, B, "older"],
      [3, C, "middle"],
      [6, D, "newest"],
      [9, B, "fourth"],
      [12, C, "fifth"],
    ] as const) {
      now = 1000 + offset;
      reportIds.push((await service.createReport(E.pubkey, "plaza", { target: target.pubkey, reason })).reportId);
    }
    now = 1015;
    await assert.rejects(service.createReport(E.pubkey, "plaza", { target: D.pubkey, reason: "sixth" }), (error: unknown) => {
      assert.ok(error instanceof SocialError);
      assert.equal(error.code, "report_limit_reached");
      assert.equal(error.status, 409);
      return true;
    });
    const newestFirst = service.listReports();
    assert.deepEqual(newestFirst.map((report) => report.reportId), [...reportIds].reverse());
    assert.deepEqual(newestFirst.map((report) => report.reason), ["fifth", "fourth", "newest", "middle", "older"]);
    assert.equal(service.listReports("open").length, 5);
    assert.equal(service.listReports("resolved").length, 0);
    assert.throws(() => service.listReports("bogus"), (error: unknown) => {
      assert.ok(error instanceof SocialError);
      assert.equal(error.code, "invalid_status");
      return true;
    });
    // Dismissing one report frees an open-report slot; note and status are recorded.
    const dismissedId = reportIds[0]!;
    const dismissed = await service.resolveReport(dismissedId, { status: "dismissed", note: "  dismissed note  " });
    assert.equal(dismissed.status, "dismissed");
    assert.equal(dismissed.resolutionNote, "dismissed note");
    assert.equal(dismissed.resolvedBy, "admin");
    assert.equal(dismissed.resolvedAt, 1015);
    assert.equal(service.listReports("open").length, 4);
    await assert.rejects(service.resolveReport(dismissedId, { status: "resolved" }), (error: unknown) => {
      assert.ok(error instanceof SocialError);
      assert.equal(error.code, "report_not_open");
      assert.equal(error.status, 409);
      return true;
    });

    // Failed save: in-memory state is not committed, the error is a persistence error, and a later retry succeeds.
    const beforeFailure = service.snapshot();
    const socialPath = path.join(dir, "social.json");
    await rm(socialPath, { force: true });
    await mkdir(socialPath);
    await assert.rejects(service.setBlocked(B.pubkey, E.pubkey, true), SocialPersistenceError);
    await assert.rejects(service.setBlocked(B.pubkey, E.pubkey, true), (error: unknown) => {
      assert.ok(error instanceof SocialPersistenceError);
      assert.equal(error.code, "social_not_durable");
      return true;
    });
    assert.deepEqual(service.snapshot(), beforeFailure, "failed writes must not remain in memory");

    // Report rollback: the moderation/apply hook may run, but the report stays open until the save succeeds.
    await rm(socialPath, { recursive: true, force: true });
    const rollbackReport = (await service.createReport(E.pubkey, "plaza", { target: B.pubkey, reason: "rollback" })).reportId;
    await rm(socialPath, { force: true });
    await mkdir(socialPath);
    let applyCalls = 0;
    await assert.rejects(
      service.resolveReport(rollbackReport, {
        status: "resolved",
        note: "applied then failed",
        apply: async () => {
          applyCalls += 1;
        },
      }),
      SocialPersistenceError,
    );
    assert.equal(applyCalls, 1);
    const stillOpen = service.snapshot().reports.find((report) => report.reportId === rollbackReport);
    assert.ok(stillOpen);
    assert.equal(stillOpen.status, "open");
    assert.equal(stillOpen.resolvedAt, undefined);
    assert.equal(stillOpen.resolutionNote, undefined);
    // Recover storage and retry; the report resolves and the retry is no longer open.
    await rm(socialPath, { recursive: true, force: true });
    const retried = await service.resolveReport(rollbackReport, {
      status: "resolved",
      note: "retried",
      apply: async () => {
        applyCalls += 1;
      },
    });
    assert.equal(applyCalls, 2);
    assert.equal(retried.status, "resolved");
    assert.equal(retried.resolutionNote, "retried");
    assert.equal(service.snapshot().reports.find((report) => report.reportId === rollbackReport)?.status, "resolved");
    // The few in-memory friends/groups survived all failed writes.
    assert.equal(service.snapshot().groups.length, 3);

    // A reload sees exactly what was persisted.
    const reloaded = new SocialService(dir);
    await reloaded.load();
    assert.deepEqual(reloaded.snapshot(), service.snapshot());

    // Corrupt snapshots are refused rather than silently treated as empty.
    const badDir = await mkdtemp(path.join(tmpdir(), "creaton-social-bad-"));
    try {
      await writeFile(path.join(badDir, "social.json"), "{}\n");
      const bad = new SocialService(badDir);
      await assert.rejects(bad.load(), /failed validation/);
    } finally {
      await rm(badDir, { recursive: true, force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
