import assert from "node:assert/strict";
import { test } from "node:test";
import { finalizeEvent } from "nostr-tools/pure";
import {
  createPlayerSessionProofEvent,
  PLAYER_SESSION_KIND,
  PLAYER_SESSION_TAG,
  playerSessionProofId,
  serverKeypairFromHex,
  verifyPlayerSessionProofEvent,
  type NostrEvent,
  type PlayerSessionProofExpected,
  type PlayerSessionProofInput,
  type PlayerSessionPurpose,
} from "../src/index.js";

const PLAYER = serverKeypairFromHex("11".repeat(32));
const OTHER = serverKeypairFromHex("22".repeat(32));
const NOW = 10_000;

function proof(
  overrides: Partial<PlayerSessionProofInput> = {},
  signer: { secretKey: Uint8Array; pubkey: string } = PLAYER,
  createdAt: number = NOW,
): NostrEvent {
  return createPlayerSessionProofEvent(
    {
      purpose: "join",
      playerPubkey: signer.pubkey,
      serverId: "host-a",
      worldId: "plaza",
      shardId: "main",
      nonce: "nonce-1",
      issuedAt: NOW,
      expiresAt: NOW + 120,
      ...overrides,
    },
    signer.secretKey,
    { now: createdAt },
  );
}

function expected(overrides: Partial<PlayerSessionProofExpected> = {}): PlayerSessionProofExpected {
  return {
    purpose: "join",
    serverId: "host-a",
    playerPubkey: PLAYER.pubkey,
    worldId: "plaza",
    shardId: "main",
    now: NOW + 1,
    ...overrides,
  };
}

/** Re-sign a modified template so a test reaches checks that happen after signature verification. */
function resign(
  event: NostrEvent,
  changes: { kind?: number; created_at?: number; tags?: string[][]; content?: string } = {},
): NostrEvent {
  return finalizeEvent(
    {
      kind: changes.kind ?? event.kind,
      created_at: changes.created_at ?? event.created_at,
      tags: changes.tags ?? event.tags,
      content: changes.content ?? event.content,
    },
    PLAYER.secretKey,
  ) as NostrEvent;
}

function contentOf(event: NostrEvent): Record<string, unknown> {
  return JSON.parse(event.content) as Record<string, unknown>;
}

function withContent(event: NostrEvent, mutate: (content: Record<string, unknown>) => void): NostrEvent {
  const content = contentOf(event);
  mutate(content);
  return resign(event, { content: JSON.stringify(content) });
}

test("valid proof has the documented kind, tags, content order and verifies inside its window", () => {
  const event = proof();
  assert.equal(event.kind, PLAYER_SESSION_KIND);
  assert.equal(event.kind, 27000);
  assert.equal(event.pubkey, PLAYER.pubkey);
  assert.equal(event.created_at, NOW);
  assert.equal(event.id.length, 64);
  assert.equal(event.sig.length, 128);
  assert.deepEqual(event.tags, [
    ["t", PLAYER_SESSION_TAG],
    ["purpose", "join"],
    ["server", "host-a"],
    ["player", PLAYER.pubkey],
    ["nonce", "nonce-1"],
    ["expiration", String(NOW + 120)],
    ["protocol", "creaton-game-world/0.1"],
    ["world", "plaza"],
    ["shard", "main"],
  ]);
  assert.equal(
    event.content,
    JSON.stringify({
      protocolVersion: "creaton-game-world/0.1",
      purpose: "join",
      playerPubkey: PLAYER.pubkey,
      serverId: "host-a",
      worldId: "plaza",
      shardId: "main",
      nonce: "nonce-1",
      issuedAt: NOW,
      expiresAt: NOW + 120,
    }),
  );
  assert.equal(playerSessionProofId(event), event.id);
  assert.deepEqual(verifyPlayerSessionProofEvent(event, expected()), { ok: true });

  // Generic expectations may omit player/world/shard when the caller does not need to bind them.
  assert.equal(verifyPlayerSessionProofEvent(event, { purpose: "join", serverId: "host-a", now: NOW + 1 }).ok, true);
});

test("all five purposes are created and verified with the matching expectation", () => {
  const purposes: PlayerSessionPurpose[] = ["join", "portal-accept", "export", "import", "social"];
  for (const purpose of purposes) {
    const event = proof({ purpose });
    assert.deepEqual(verifyPlayerSessionProofEvent(event, expected({ purpose })), { ok: true });
    for (const other of purposes.filter((candidate) => candidate !== purpose)) {
      assert.deepEqual(verifyPlayerSessionProofEvent(event, expected({ purpose: other })), {
        ok: false,
        reason: "auth_wrong_purpose",
      });
    }
  }
});

test("social purpose is carried by the kind-27000 proof without changing its shape or replay semantics", () => {
  const event = proof({ purpose: "social" });
  assert.equal(event.kind, PLAYER_SESSION_KIND);
  assert.equal(event.tags.find((tag) => tag[0] === "purpose")?.[1], "social");
  assert.equal(contentOf(event).purpose, "social");
  assert.deepEqual(verifyPlayerSessionProofEvent(event, expected({ purpose: "social" })), { ok: true });
  // A social proof is single-purpose: it cannot authorize a join, export, import or portal.
  for (const other of ["join", "portal-accept", "export", "import"] as const) {
    assert.deepEqual(verifyPlayerSessionProofEvent(event, expected({ purpose: other })), {
      ok: false,
      reason: "auth_wrong_purpose",
    });
  }
  // Replay, world/player binding and expiry are the same as every other purpose.
  assert.deepEqual(
    verifyPlayerSessionProofEvent(event, expected({ purpose: "social", usedProofIds: new Set([event.id]) })),
    { ok: false, reason: "auth_replayed" },
  );
  assert.deepEqual(verifyPlayerSessionProofEvent(event, expected({ purpose: "social", worldId: "garden" })), {
    ok: false,
    reason: "auth_wrong_world",
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(event, expected({ purpose: "social", playerPubkey: OTHER.pubkey })), {
    ok: false,
    reason: "auth_wrong_player",
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(event, expected({ purpose: "social", now: NOW + 120 })), {
    ok: false,
    reason: "auth_expired",
  });
  // The old four-purpose error text no longer rejects social, and still rejects unknown purposes.
  assert.throws(() => proof({ purpose: "social-ish" as PlayerSessionPurpose }), /social/);
});

test("world and shard are optional and must match when expected", () => {
  const generic = proof({ worldId: undefined, shardId: undefined });
  assert.equal(generic.tags.some((tag) => tag[0] === "world" || tag[0] === "shard"), false);
  assert.equal("worldId" in contentOf(generic), false);
  assert.equal("shardId" in contentOf(generic), false);
  assert.equal(verifyPlayerSessionProofEvent(generic, { purpose: "join", serverId: "host-a", now: NOW + 1 }).ok, true);
  assert.deepEqual(verifyPlayerSessionProofEvent(generic, expected()), { ok: false, reason: "auth_wrong_world" });
  assert.deepEqual(verifyPlayerSessionProofEvent(generic, expected({ worldId: undefined })), {
    ok: false,
    reason: "auth_wrong_shard",
  });

  const worldOnly = proof({ shardId: undefined });
  assert.equal(verifyPlayerSessionProofEvent(worldOnly, expected({ shardId: undefined })).ok, true);
  assert.deepEqual(verifyPlayerSessionProofEvent(worldOnly, expected()), { ok: false, reason: "auth_wrong_shard" });
});

test("create rejects malformed input, invalid times and a mismatched signing key", () => {
  assert.throws(() => proof({ playerPubkey: OTHER.pubkey }), /signing key/);
  assert.throws(() => proof({ playerPubkey: "not-a-pubkey" }), /playerPubkey/);
  assert.throws(() => proof({ purpose: "portal-issue" as PlayerSessionPurpose }), /purpose/);
  assert.throws(() => proof({ serverId: "" }), /serverId/);
  assert.throws(() => proof({ serverId: "   " }), /serverId/);
  assert.throws(() => proof({ worldId: "" }), /worldId/);
  assert.throws(() => proof({ shardId: "" }), /shardId/);
  assert.throws(() => proof({ nonce: "" }), /nonce/);
  assert.throws(() => proof({ nonce: "has\nnewline" }), /nonce/);
  assert.throws(() => proof({ nonce: "has\u0007bell" }), /nonce/);
  assert.throws(() => proof({ nonce: " " }), /nonce/);
  assert.throws(() => proof({ nonce: "x".repeat(257) }), /nonce/);
  assert.throws(() => proof({ issuedAt: Number.NaN }), /issuedAt/);
  assert.throws(() => proof({ expiresAt: Number.POSITIVE_INFINITY }), /expiresAt/);
  assert.throws(() => proof({ expiresAt: NOW }), /expiresAt/);
  assert.throws(() => proof({ expiresAt: NOW - 1 }), /expiresAt/);
  assert.throws(() => proof({}, PLAYER, Number.NaN), /now/);

  // A 256-character printable nonce and absent optional world/shard are valid.
  const longest = proof({ nonce: "n".repeat(256), worldId: undefined, shardId: undefined });
  assert.equal(verifyPlayerSessionProofEvent(longest, { purpose: "join", serverId: "host-a", now: NOW + 1 }).ok, true);
});

test("wrong signer, swapped pubkey and tampering fail", () => {
  const byOther = proof({}, OTHER);
  assert.deepEqual(verifyPlayerSessionProofEvent(byOther, expected()), { ok: false, reason: "auth_wrong_player" });
  assert.equal(verifyPlayerSessionProofEvent(byOther, expected({ playerPubkey: OTHER.pubkey })).ok, true);

  const event = proof();
  assert.deepEqual(verifyPlayerSessionProofEvent({ ...event, pubkey: OTHER.pubkey }, expected()), {
    ok: false,
    reason: "auth_bad_signature",
  });
  assert.deepEqual(verifyPlayerSessionProofEvent({ ...event, content: event.content.replace("plaza", "garden") }, expected()), {
    ok: false,
    reason: "auth_bad_signature",
  });
  assert.deepEqual(verifyPlayerSessionProofEvent({ ...event, sig: "00".repeat(64) }, expected()), {
    ok: false,
    reason: "auth_bad_signature",
  });
  assert.deepEqual(verifyPlayerSessionProofEvent({ ...event, id: "ff".repeat(32) }, expected()), {
    ok: false,
    reason: "auth_bad_signature",
  });
});

test("expected server, player, purpose, world and shard must match", () => {
  const event = proof();
  assert.deepEqual(verifyPlayerSessionProofEvent(event, expected({ serverId: "host-b" })), {
    ok: false,
    reason: "auth_wrong_server",
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(event, expected({ playerPubkey: OTHER.pubkey })), {
    ok: false,
    reason: "auth_wrong_player",
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(event, expected({ purpose: "export" })), {
    ok: false,
    reason: "auth_wrong_purpose",
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(event, expected({ worldId: "garden" })), {
    ok: false,
    reason: "auth_wrong_world",
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(event, expected({ shardId: "other" })), {
    ok: false,
    reason: "auth_wrong_shard",
  });
  assert.equal(verifyPlayerSessionProofEvent(event, expected({ worldId: undefined, shardId: undefined })).ok, true);
});

test("expiry, future skew, lifetime cap and clock boundaries are enforced", () => {
  const event = proof();
  assert.equal(verifyPlayerSessionProofEvent(event, expected({ now: NOW + 120 })).ok, false);
  assert.deepEqual(verifyPlayerSessionProofEvent(event, expected({ now: NOW + 120 })), { ok: false, reason: "auth_expired" });
  assert.deepEqual(verifyPlayerSessionProofEvent(event, expected({ now: NOW + 121 })), { ok: false, reason: "auth_expired" });
  assert.equal(verifyPlayerSessionProofEvent(event, expected({ now: NOW + 119 })).ok, true);

  // issuedAt at now+60 is tolerated; one second more is not yet valid.
  const boundary = proof({ issuedAt: NOW + 60 }, PLAYER, NOW + 60);
  assert.equal(verifyPlayerSessionProofEvent(boundary, expected({ now: NOW })).ok, true);
  const future = proof({ issuedAt: NOW + 61 });
  assert.deepEqual(verifyPlayerSessionProofEvent(future, expected({ now: NOW })), { ok: false, reason: "auth_not_yet_valid" });
  assert.equal(verifyPlayerSessionProofEvent(future, expected({ now: NOW + 1 })).ok, true);

  // A future created_at is refused even when the content timestamps look valid.
  const futureCreatedAt = proof({}, PLAYER, NOW + 61);
  assert.deepEqual(verifyPlayerSessionProofEvent(futureCreatedAt, expected({ now: NOW })), {
    ok: false,
    reason: "auth_not_yet_valid",
  });

  // Default max lifetime is 300s; the caller can raise it explicitly.
  const longLived = proof({ expiresAt: NOW + 301 });
  assert.deepEqual(verifyPlayerSessionProofEvent(longLived, expected({ now: NOW })), {
    ok: false,
    reason: "auth_lifetime_too_long",
  });
  assert.equal(verifyPlayerSessionProofEvent(longLived, expected({ now: NOW, maxLifetimeSeconds: 301 })).ok, true);
  assert.deepEqual(verifyPlayerSessionProofEvent(event, expected({ maxLifetimeSeconds: 60 })), {
    ok: false,
    reason: "auth_lifetime_too_long",
  });
});

test("used proof ids are rejected as replays and verification mutates nothing", () => {
  const event = proof();
  const used = new Set<string>([event.id]);
  assert.deepEqual(verifyPlayerSessionProofEvent(event, expected({ usedProofIds: used })), {
    ok: false,
    reason: "auth_replayed",
  });
  assert.equal(used.size, 1);
  assert.equal(verifyPlayerSessionProofEvent(event, expected({ usedProofIds: new Set() })).ok, true);
});

test("malformed kind, tags and event envelopes are rejected before trusting content", () => {
  const event = proof();
  assert.deepEqual(verifyPlayerSessionProofEvent(null as never, expected()), { ok: false, reason: "auth_missing" });
  assert.deepEqual(verifyPlayerSessionProofEvent(undefined as never, expected()), {
    ok: false,
    reason: "auth_missing",
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(5 as never, expected()), { ok: false, reason: "auth_invalid" });
  assert.deepEqual(verifyPlayerSessionProofEvent({ ...event, kind: 1 } as NostrEvent, expected()), {
    ok: false,
    reason: "auth_wrong_kind",
  });
  assert.deepEqual(verifyPlayerSessionProofEvent({ ...event, kind: 27000 + 1 } as NostrEvent, expected()), {
    ok: false,
    reason: "auth_wrong_kind",
  });

  const withoutT = resign(event, { tags: event.tags.filter((tag) => tag[0] !== "t") });
  assert.deepEqual(verifyPlayerSessionProofEvent(withoutT, expected()), { ok: false, reason: "auth_invalid" });

  const wrongT = resign(event, {
    tags: event.tags.map((tag) => (tag[0] === "t" ? ["t", "something-else"] : tag)),
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(wrongT, expected()), { ok: false, reason: "auth_invalid" });

  const duplicateT = resign(event, { tags: [...event.tags, ["t", PLAYER_SESSION_TAG]] });
  assert.deepEqual(verifyPlayerSessionProofEvent(duplicateT, expected()), { ok: false, reason: "auth_invalid" });

  const duplicateServer = resign(event, { tags: [...event.tags, ["server", "host-a"]] });
  assert.deepEqual(verifyPlayerSessionProofEvent(duplicateServer, expected()), { ok: false, reason: "auth_invalid" });

  const missingServer = resign(event, { tags: event.tags.filter((tag) => tag[0] !== "server") });
  assert.deepEqual(verifyPlayerSessionProofEvent(missingServer, expected()), { ok: false, reason: "auth_invalid" });

  const longServerTag = resign(event, {
    tags: event.tags.map((tag) => (tag[0] === "server" ? ["server", "host-a", "extra"] : tag)),
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(longServerTag, expected()), { ok: false, reason: "auth_invalid" });

  const malformedTag = { ...event, tags: [...event.tags, "not-a-tag"] } as unknown as NostrEvent;
  assert.deepEqual(verifyPlayerSessionProofEvent(malformedTag, expected()), { ok: false, reason: "auth_invalid" });

  const missingTags = { ...event, tags: undefined } as unknown as NostrEvent;
  assert.deepEqual(verifyPlayerSessionProofEvent(missingTags, expected()), { ok: false, reason: "auth_invalid" });

  const malformedSig = { ...event, sig: 42 } as unknown as NostrEvent;
  assert.deepEqual(verifyPlayerSessionProofEvent(malformedSig, expected()), { ok: false, reason: "auth_invalid" });

  // Unknown extra tags do not invalidate an otherwise self-consistent proof.
  const extraTag = resign(event, { tags: [...event.tags, ["client", "gameweb"]] });
  assert.equal(verifyPlayerSessionProofEvent(extraTag, expected()).ok, true);
});

test("content must be valid JSON matching the signed tags and expected shape", () => {
  const event = proof();

  const notJson = resign(event, { content: "not json" });
  assert.deepEqual(verifyPlayerSessionProofEvent(notJson, expected()), { ok: false, reason: "auth_bad_content" });

  const notObject = resign(event, { content: "null" });
  assert.deepEqual(verifyPlayerSessionProofEvent(notObject, expected()), { ok: false, reason: "auth_bad_content" });

  const wrongProtocol = withContent(event, (content) => {
    content.protocolVersion = "creaton-game-world/0.2";
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(wrongProtocol, expected()), { ok: false, reason: "auth_bad_content" });

  const wrongPurpose = withContent(event, (content) => {
    content.purpose = "export";
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(wrongPurpose, expected()), { ok: false, reason: "auth_bad_content" });

  const wrongPlayer = withContent(event, (content) => {
    content.playerPubkey = OTHER.pubkey;
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(wrongPlayer, expected()), { ok: false, reason: "auth_bad_content" });

  const wrongServer = withContent(event, (content) => {
    content.serverId = "host-b";
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(wrongServer, expected()), { ok: false, reason: "auth_bad_content" });

  const wrongNonce = withContent(event, (content) => {
    content.nonce = "nonce-2";
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(wrongNonce, expected()), { ok: false, reason: "auth_bad_content" });

  const wrongExpiration = withContent(event, (content) => {
    content.expiresAt = NOW + 121;
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(wrongExpiration, expected()), { ok: false, reason: "auth_bad_content" });

  const missingWorldTag = resign(event, { tags: event.tags.filter((tag) => tag[0] !== "world") });
  assert.deepEqual(verifyPlayerSessionProofEvent(missingWorldTag, expected()), { ok: false, reason: "auth_bad_content" });

  const missingWorldContent = withContent(event, (content) => {
    delete content.worldId;
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(missingWorldContent, expected()), { ok: false, reason: "auth_bad_content" });

  const missingShardTag = resign(event, { tags: event.tags.filter((tag) => tag[0] !== "shard") });
  assert.deepEqual(verifyPlayerSessionProofEvent(missingShardTag, expected()), { ok: false, reason: "auth_bad_content" });

  const missingPlayerTag = resign(event, { tags: event.tags.filter((tag) => tag[0] !== "player") });
  assert.deepEqual(verifyPlayerSessionProofEvent(missingPlayerTag, expected()), { ok: false, reason: "auth_invalid" });

  const wrongProtocolTag = resign(event, {
    tags: event.tags.map((tag) => (tag[0] === "protocol" ? ["protocol", "creaton-game-world/0.2"] : tag)),
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(wrongProtocolTag, expected()), { ok: false, reason: "auth_bad_content" });

  const missingPlayerContent = withContent(event, (content) => {
    delete content.playerPubkey;
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(missingPlayerContent, expected()), { ok: false, reason: "auth_bad_content" });

  const nonStringTimes = withContent(event, (content) => {
    content.issuedAt = String(NOW);
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(nonStringTimes, expected()), { ok: false, reason: "auth_bad_content" });

  const badNonce = "bad\nnonce";
  const badNonceEvent = resign(event, {
    tags: event.tags.map((tag) => (tag[0] === "nonce" ? ["nonce", badNonce] : tag)),
    content: JSON.stringify({ ...contentOf(event), nonce: badNonce }),
  });
  assert.deepEqual(verifyPlayerSessionProofEvent(badNonceEvent, expected()), { ok: false, reason: "auth_bad_content" });
});
