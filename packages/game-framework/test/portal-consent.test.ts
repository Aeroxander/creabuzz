import assert from "node:assert/strict";
import { test } from "node:test";
import { finalizeEvent } from "nostr-tools/pure";
import {
  buildRuleset,
  createPortalConsentEvent,
  createPortalTicket,
  createPortalTicketWithConsent,
  createPortalTicketWithConsentEvent,
  generateServerKeypair,
  PLAYER_SESSION_KIND,
  PLAYER_SESSION_TAG,
  PROTOCOL_VERSION,
  signManifest,
  signPortalConsent,
  verifyPlayerSessionProofEvent,
  verifyPortalConsentEvent,
  verifyPortalTicket,
  type NostrEvent,
  type PortalTicket,
  type PortalTicketInput,
  type SignedWorldManifest,
  type WorldManifest,
} from "../src/index.js";

const NOW = 1500;

type Keypair = ReturnType<typeof generateServerKeypair>;

function manifestFixture(): { manifest: SignedWorldManifest; keypair: Keypair } {
  const keypair = generateServerKeypair();
  const ruleset = buildRuleset({
    gameId: "plaza",
    engine: "creaton-world-v1",
    engineVersion: "0.1.0",
    stateSchemaVersion: 1,
    assetSchemaVersion: 1,
    economyMode: "none",
    rules: { maxPlayers: 32, tickHz: 10 },
  });
  const manifest: WorldManifest = {
    protocolVersion: PROTOCOL_VERSION,
    serverId: "host-a",
    serverPubkey: keypair.pubkey,
    operatorPubkey: keypair.pubkey,
    worldId: "plaza",
    name: "Plaza",
    ruleset,
    rulesetHash: ruleset.rulesetHash,
    shards: [{ shardId: "main", live: true, roomType: "plaza" }],
    url: "http://localhost:4100",
    features: ["portals"],
    issuedAt: 1000,
    expiresAt: 2000,
  };
  return { manifest: signManifest(manifest, keypair.secretKey), keypair };
}

const SOURCE = manifestFixture();
const PLAYER = generateServerKeypair();
const OTHER = generateServerKeypair();

function consentInput(overrides: Partial<PortalTicketInput> = {}): PortalTicketInput {
  return {
    rulesetHash: SOURCE.manifest.rulesetHash,
    playerPubkey: PLAYER.pubkey,
    sourceServerId: SOURCE.manifest.serverId,
    targetWorldId: "plaza",
    targetShardId: "main",
    nonce: "consent-nonce-1",
    exportId: "export-1",
    issuedAt: NOW,
    expiresAt: NOW + 120,
    ...overrides,
  };
}

function consentEvent(
  overrides: Partial<PortalTicketInput> = {},
  signer: Keypair = PLAYER,
  createdAt: number = NOW,
): NostrEvent {
  const input = consentInput({ playerPubkey: signer.pubkey, ...overrides });
  return createPortalConsentEvent(input, signer.secretKey, { now: createdAt });
}

function consentExpected(
  overrides: Partial<PortalTicketInput & { now?: number; maxLifetimeSeconds?: number }> = {},
): PortalTicketInput & { now?: number; maxLifetimeSeconds?: number } {
  return { ...consentInput(), now: NOW, ...overrides };
}

function contentOf(event: NostrEvent): Record<string, unknown> {
  return JSON.parse(event.content) as Record<string, unknown>;
}

/** Re-sign a modified template so a test reaches checks that happen after signature verification. */
function resign(
  event: NostrEvent,
  changes: { kind?: number; created_at?: number; tags?: string[][]; content?: string } = {},
  signer: Keypair = PLAYER,
): NostrEvent {
  return finalizeEvent(
    {
      kind: changes.kind ?? event.kind,
      created_at: changes.created_at ?? event.created_at,
      tags: changes.tags ?? event.tags,
      content: changes.content ?? event.content,
    },
    signer.secretKey,
  ) as NostrEvent;
}

function withContent(event: NostrEvent, mutate: (content: Record<string, unknown>) => void): NostrEvent {
  const content = contentOf(event);
  mutate(content);
  return resign(event, { content: JSON.stringify(content) });
}

function ticketOptions() {
  return {
    sourceManifest: SOURCE.manifest,
    targetRulesetHash: SOURCE.manifest.rulesetHash,
    targetWorldId: "plaza",
    targetShardId: "main",
    now: NOW,
  };
}

test("portal consent event has the documented kind, tags and content order and verifies inside its window", () => {
  const input = consentInput();
  const event = createPortalConsentEvent(input, PLAYER.secretKey, { now: NOW });
  assert.equal(event.kind, PLAYER_SESSION_KIND);
  assert.equal(event.kind, 27000);
  assert.equal(event.pubkey, PLAYER.pubkey);
  assert.equal(event.created_at, NOW);
  assert.equal(event.id.length, 64);
  assert.equal(event.sig.length, 128);
  assert.deepEqual(event.tags, [
    ["t", PLAYER_SESSION_TAG],
    ["purpose", "portal-consent"],
    ["player", PLAYER.pubkey],
    ["ruleset", input.rulesetHash],
    ["source", input.sourceServerId],
    ["target", input.targetWorldId],
    ["shard", "main"],
    ["nonce", input.nonce],
    ["export", "export-1"],
    ["expiration", String(input.expiresAt)],
    ["protocol", PROTOCOL_VERSION],
  ]);
  assert.equal(
    event.content,
    JSON.stringify({
      protocolVersion: PROTOCOL_VERSION,
      purpose: "portal-consent",
      playerPubkey: PLAYER.pubkey,
      rulesetHash: input.rulesetHash,
      sourceServerId: input.sourceServerId,
      targetWorldId: input.targetWorldId,
      targetShardId: "main",
      nonce: input.nonce,
      exportId: "export-1",
      issuedAt: NOW,
      expiresAt: NOW + 120,
    }),
  );
  assert.deepEqual(verifyPortalConsentEvent(event, consentExpected()), { ok: true });

  // Portal consent is a distinct purpose and is not accepted as a player session proof.
  assert.equal(
    verifyPlayerSessionProofEvent(event, { purpose: "join", serverId: SOURCE.manifest.serverId, now: NOW }).ok,
    false,
  );

  // Optional journey fields are omitted from both content and tags when absent.
  const genericInput = consentInput({ targetShardId: undefined, exportId: undefined });
  const generic = createPortalConsentEvent(genericInput, PLAYER.secretKey, { now: NOW });
  assert.deepEqual(generic.tags, [
    ["t", PLAYER_SESSION_TAG],
    ["purpose", "portal-consent"],
    ["player", PLAYER.pubkey],
    ["ruleset", genericInput.rulesetHash],
    ["source", genericInput.sourceServerId],
    ["target", genericInput.targetWorldId],
    ["nonce", genericInput.nonce],
    ["expiration", String(genericInput.expiresAt)],
    ["protocol", PROTOCOL_VERSION],
  ]);
  assert.equal("targetShardId" in contentOf(generic), false);
  assert.equal("exportId" in contentOf(generic), false);
  assert.equal(
    verifyPortalConsentEvent(generic, { ...genericInput, targetShardId: undefined, exportId: undefined, now: NOW }).ok,
    true,
  );
});

test("createPortalConsentEvent rejects malformed input and a mismatched signing key", () => {
  assert.throws(() => consentEvent({ playerPubkey: PLAYER.pubkey }, OTHER), /player secret key/);
  assert.throws(() => consentEvent({ playerPubkey: "not-a-pubkey" }), /playerPubkey/);
  assert.throws(() => consentEvent({ rulesetHash: "" }), /rulesetHash/);
  assert.throws(() => consentEvent({ sourceServerId: "   " }), /sourceServerId/);
  assert.throws(() => consentEvent({ targetWorldId: "" }), /targetWorldId/);
  assert.throws(() => consentEvent({ targetShardId: "" }), /targetShardId/);
  assert.throws(() => consentEvent({ exportId: "  " }), /exportId/);
  assert.throws(() => consentEvent({ nonce: "" }), /nonce/);
  assert.throws(() => consentEvent({ nonce: "has\nnewline" }), /nonce/);
  assert.throws(() => consentEvent({ nonce: "has\u0007bell" }), /nonce/);
  assert.throws(() => consentEvent({ nonce: " " }), /nonce/);
  assert.throws(() => consentEvent({ nonce: "x".repeat(257) }), /nonce/);
  assert.throws(() => consentEvent({ issuedAt: Number.NaN }), /issuedAt/);
  assert.throws(() => consentEvent({ expiresAt: Number.POSITIVE_INFINITY }), /expiresAt/);
  assert.throws(() => consentEvent({ expiresAt: NOW }), /expiresAt/);
  assert.throws(() => consentEvent({ expiresAt: NOW - 1 }), /expiresAt/);
  assert.throws(
    () => createPortalConsentEvent(consentInput(), PLAYER.secretKey, { now: Number.NaN }),
    /now/,
  );

  // A 256-character printable nonce and absent optional shard/export are valid.
  const longest = consentEvent({ nonce: "n".repeat(256), targetShardId: undefined, exportId: undefined });
  assert.equal(
    verifyPortalConsentEvent(longest, consentExpected({ nonce: "n".repeat(256), targetShardId: undefined, exportId: undefined })).ok,
    true,
  );
});

test("portal consent event rejects tampered, swapped and malformed envelopes", () => {
  const event = consentEvent();

  assert.deepEqual(verifyPortalConsentEvent(null as never, consentExpected()), {
    ok: false,
    reason: "portal_consent_missing",
  });
  assert.deepEqual(verifyPortalConsentEvent(undefined as never, consentExpected()), {
    ok: false,
    reason: "portal_consent_missing",
  });
  assert.deepEqual(verifyPortalConsentEvent(5 as never, consentExpected()), {
    ok: false,
    reason: "portal_consent_invalid",
  });
  assert.deepEqual(verifyPortalConsentEvent({ ...event, kind: 1 } as NostrEvent, consentExpected()), {
    ok: false,
    reason: "portal_consent_invalid",
  });
  assert.deepEqual(verifyPortalConsentEvent({ ...event, tags: undefined } as unknown as NostrEvent, consentExpected()), {
    ok: false,
    reason: "portal_consent_invalid",
  });
  assert.deepEqual(verifyPortalConsentEvent({ ...event, sig: 42 } as unknown as NostrEvent, consentExpected()), {
    ok: false,
    reason: "portal_consent_invalid",
  });

  // Changing the signed identity or any signed field without re-signing fails the NIP-01 signature.
  assert.deepEqual(verifyPortalConsentEvent({ ...event, pubkey: OTHER.pubkey }, consentExpected()), {
    ok: false,
    reason: "portal_consent_bad_signature",
  });
  assert.deepEqual(
    verifyPortalConsentEvent({ ...event, content: event.content.replace("plaza", "garden") }, consentExpected()),
    { ok: false, reason: "portal_consent_bad_signature" },
  );
  assert.deepEqual(verifyPortalConsentEvent({ ...event, sig: "00".repeat(64) }, consentExpected()), {
    ok: false,
    reason: "portal_consent_bad_signature",
  });
  assert.deepEqual(verifyPortalConsentEvent({ ...event, id: "ff".repeat(32) }, consentExpected()), {
    ok: false,
    reason: "portal_consent_bad_signature",
  });

  const wrongPlayer = consentEvent({}, OTHER);
  assert.deepEqual(verifyPortalConsentEvent(wrongPlayer, consentExpected()), {
    ok: false,
    reason: "portal_consent_wrong_player",
  });
  assert.equal(
    verifyPortalConsentEvent(wrongPlayer, consentExpected({ playerPubkey: OTHER.pubkey })).ok,
    true,
  );

  // A signed event whose claimed player differs from its signing key is rejected.
  const swappedPlayer = resign(event, {
    content: JSON.stringify({ ...contentOf(event), playerPubkey: OTHER.pubkey }),
    tags: event.tags.map((tag) => (tag[0] === "player" ? ["player", OTHER.pubkey] : tag)),
  });
  assert.deepEqual(verifyPortalConsentEvent(swappedPlayer, consentExpected()), {
    ok: false,
    reason: "portal_consent_wrong_player",
  });
});

test("portal consent content and tags must agree and use the fixed protocol and purpose", () => {
  const event = consentEvent();

  const contentOnly = withContent(event, (content) => {
    content.targetWorldId = "garden";
  });
  assert.deepEqual(verifyPortalConsentEvent(contentOnly, consentExpected()), {
    ok: false,
    reason: "portal_consent_bad_content",
  });

  const tagOnly = resign(event, {
    tags: event.tags.map((tag) => (tag[0] === "target" ? ["target", "garden"] : tag)),
  });
  assert.deepEqual(verifyPortalConsentEvent(tagOnly, consentExpected()), {
    ok: false,
    reason: "portal_consent_bad_content",
  });

  const notJson = resign(event, { content: "not json" });
  assert.deepEqual(verifyPortalConsentEvent(notJson, consentExpected()), {
    ok: false,
    reason: "portal_consent_bad_content",
  });

  const notObject = resign(event, { content: "null" });
  assert.deepEqual(verifyPortalConsentEvent(notObject, consentExpected()), {
    ok: false,
    reason: "portal_consent_bad_content",
  });

  const wrongProtocolContent = withContent(event, (content) => {
    content.protocolVersion = "creaton-game-world/0.2";
  });
  assert.deepEqual(verifyPortalConsentEvent(wrongProtocolContent, consentExpected()), {
    ok: false,
    reason: "portal_consent_bad_content",
  });

  const wrongPurpose = withContent(event, (content) => {
    content.purpose = "join";
  });
  assert.deepEqual(verifyPortalConsentEvent(wrongPurpose, consentExpected()), {
    ok: false,
    reason: "portal_consent_bad_content",
  });

  const wrongProtocolTag = resign(event, {
    tags: event.tags.map((tag) => (tag[0] === "protocol" ? ["protocol", "creaton-game-world/0.2"] : tag)),
  });
  assert.deepEqual(verifyPortalConsentEvent(wrongProtocolTag, consentExpected()), {
    ok: false,
    reason: "portal_consent_bad_content",
  });

  const wrongExpiration = withContent(event, (content) => {
    content.expiresAt = NOW + 121;
  });
  assert.deepEqual(verifyPortalConsentEvent(wrongExpiration, consentExpected()), {
    ok: false,
    reason: "portal_consent_bad_content",
  });

  const missingOptionalTag = resign(event, {
    tags: event.tags.filter((tag) => tag[0] !== "export"),
  });
  assert.deepEqual(verifyPortalConsentEvent(missingOptionalTag, consentExpected()), {
    ok: false,
    reason: "portal_consent_bad_content",
  });

  const missingOptionalContent = withContent(event, (content) => {
    delete content.exportId;
  });
  assert.deepEqual(verifyPortalConsentEvent(missingOptionalContent, consentExpected()), {
    ok: false,
    reason: "portal_consent_bad_content",
  });

  const nonStringTimes = withContent(event, (content) => {
    content.issuedAt = String(NOW);
  });
  assert.deepEqual(verifyPortalConsentEvent(nonStringTimes, consentExpected()), {
    ok: false,
    reason: "portal_consent_bad_content",
  });

  const badNonce = "bad\nnonce";
  const badNonceEvent = resign(event, {
    content: JSON.stringify({ ...contentOf(event), nonce: badNonce }),
    tags: event.tags.map((tag) => (tag[0] === "nonce" ? ["nonce", badNonce] : tag)),
  });
  assert.deepEqual(verifyPortalConsentEvent(badNonceEvent, consentExpected()), {
    ok: false,
    reason: "portal_consent_bad_content",
  });
});

test("known tags must be unique, present and well-formed; unknown extra tags are ignored", () => {
  const event = consentEvent();

  const duplicateTag = resign(event, { tags: [...event.tags, ["nonce", "consent-nonce-1"]] });
  assert.deepEqual(verifyPortalConsentEvent(duplicateTag, consentExpected()), {
    ok: false,
    reason: "portal_consent_invalid",
  });

  const missingTag = resign(event, { tags: event.tags.filter((tag) => tag[0] !== "ruleset") });
  assert.deepEqual(verifyPortalConsentEvent(missingTag, consentExpected()), {
    ok: false,
    reason: "portal_consent_invalid",
  });

  const longTag = resign(event, {
    tags: event.tags.map((tag) => (tag[0] === "source" ? ["source", "host-a", "extra"] : tag)),
  });
  assert.deepEqual(verifyPortalConsentEvent(longTag, consentExpected()), {
    ok: false,
    reason: "portal_consent_invalid",
  });

  const wrongSessionTag = resign(event, {
    tags: event.tags.map((tag) => (tag[0] === "t" ? ["t", "something-else"] : tag)),
  });
  assert.deepEqual(verifyPortalConsentEvent(wrongSessionTag, consentExpected()), {
    ok: false,
    reason: "portal_consent_invalid",
  });

  const extraTag = resign(event, { tags: [...event.tags, ["client", "gameweb"]] });
  assert.equal(verifyPortalConsentEvent(extraTag, consentExpected()).ok, true);
});

test("every expected journey field must match exactly, including optional shard and export", () => {
  const event = consentEvent();
  const expected = consentExpected();

  const mismatches: Array<Partial<PortalTicketInput>> = [
    { rulesetHash: "f".repeat(64) },
    { sourceServerId: "host-b" },
    { targetWorldId: "garden" },
    { targetShardId: "other" },
    { targetShardId: undefined },
    { nonce: "consent-nonce-2" },
    { exportId: "export-2" },
    { exportId: undefined },
    { issuedAt: NOW + 1 },
    { expiresAt: NOW + 121 },
  ];
  for (const mismatch of mismatches) {
    assert.deepEqual(verifyPortalConsentEvent(event, { ...expected, ...mismatch }), {
      ok: false,
      reason: "portal_consent_wrong_field",
    });
  }
  assert.deepEqual(verifyPortalConsentEvent(event, { ...expected, playerPubkey: OTHER.pubkey }), {
    ok: false,
    reason: "portal_consent_wrong_player",
  });

  // Events signed for a different journey are valid proofs, but not for this expected journey.
  const wrongJourneys: Array<Partial<PortalTicketInput>> = [
    { rulesetHash: "c".repeat(64) },
    { sourceServerId: "host-b" },
    { targetWorldId: "garden" },
    { targetShardId: "other" },
    { targetShardId: undefined },
    { nonce: "consent-nonce-2" },
    { exportId: "export-2" },
    { exportId: undefined },
    { issuedAt: NOW + 1, expiresAt: NOW + 121 },
  ];
  for (const journey of wrongJourneys) {
    const otherJourney = consentEvent(journey);
    assert.deepEqual(verifyPortalConsentEvent(otherJourney, expected), {
      ok: false,
      reason: "portal_consent_wrong_field",
    });
  }

  // Optional fields must be present iff expected defines them.
  const generic = consentEvent({ targetShardId: undefined, exportId: undefined });
  assert.deepEqual(verifyPortalConsentEvent(generic, expected), {
    ok: false,
    reason: "portal_consent_wrong_field",
  });
  assert.equal(
    verifyPortalConsentEvent(event, { ...expected, targetShardId: undefined, exportId: undefined }).ok,
    false,
  );
});

test("portal consent expiry, future skew, lifetime cap and clock boundaries are enforced", () => {
  const event = consentEvent();

  assert.equal(verifyPortalConsentEvent(event, consentExpected({ now: NOW + 119 })).ok, true);
  assert.deepEqual(verifyPortalConsentEvent(event, consentExpected({ now: NOW + 120 })), {
    ok: false,
    reason: "portal_consent_expired",
  });
  assert.deepEqual(verifyPortalConsentEvent(event, consentExpected({ now: NOW + 121 })), {
    ok: false,
    reason: "portal_consent_expired",
  });

  // issuedAt at now+60 is tolerated; one second more is not yet valid.
  const boundary = consentEvent({ issuedAt: NOW + 60, expiresAt: NOW + 120 }, PLAYER, NOW + 60);
  assert.equal(verifyPortalConsentEvent(boundary, consentExpected({ issuedAt: NOW + 60, now: NOW })).ok, true);
  const future = consentEvent({ issuedAt: NOW + 61, expiresAt: NOW + 121 }, PLAYER, NOW + 61);
  assert.deepEqual(verifyPortalConsentEvent(future, consentExpected({ issuedAt: NOW + 61, expiresAt: NOW + 121, now: NOW })), {
    ok: false,
    reason: "portal_consent_not_yet_valid",
  });

  // A future created_at is refused even when the content timestamps look valid.
  const futureCreatedAt = consentEvent({}, PLAYER, NOW + 61);
  assert.deepEqual(verifyPortalConsentEvent(futureCreatedAt, consentExpected({ now: NOW })), {
    ok: false,
    reason: "portal_consent_not_yet_valid",
  });

  // Default max lifetime is 600s; the caller can raise it explicitly.
  const longLived = consentEvent({ expiresAt: NOW + 601 });
  assert.deepEqual(verifyPortalConsentEvent(longLived, consentExpected({ expiresAt: NOW + 601, now: NOW })), {
    ok: false,
    reason: "portal_consent_lifetime_too_long",
  });
  assert.equal(
    verifyPortalConsentEvent(longLived, consentExpected({ expiresAt: NOW + 601, now: NOW, maxLifetimeSeconds: 601 })).ok,
    true,
  );
  assert.deepEqual(verifyPortalConsentEvent(event, consentExpected({ maxLifetimeSeconds: 60 })), {
    ok: false,
    reason: "portal_consent_lifetime_too_long",
  });

  // expiresAt must be strictly after issuedAt.
  const backwards = resign(event, {
    content: JSON.stringify({ ...contentOf(event), issuedAt: NOW + 30, expiresAt: NOW + 20 }),
    tags: event.tags.map((tag) => (tag[0] === "expiration" ? ["expiration", String(NOW + 20)] : tag)),
  });
  assert.deepEqual(
    verifyPortalConsentEvent(backwards, consentExpected({ issuedAt: NOW + 30, expiresAt: NOW + 20, now: NOW })),
    { ok: false, reason: "portal_consent_invalid" },
  );

  assert.deepEqual(verifyPortalConsentEvent(event, consentExpected({ now: Number.NaN })), {
    ok: false,
    reason: "portal_consent_invalid",
  });
  assert.deepEqual(verifyPortalConsentEvent(event, consentExpected({ maxLifetimeSeconds: 0 })), {
    ok: false,
    reason: "portal_consent_invalid",
  });
});

test("event-based portal tickets carry the consent event and verify at the target", () => {
  const input = consentInput();
  const event = createPortalConsentEvent(input, PLAYER.secretKey, { now: NOW });
  const ticket = createPortalTicketWithConsentEvent(input, SOURCE.keypair.secretKey, event, { now: NOW });

  assert.equal(ticket.protocolVersion, PROTOCOL_VERSION);
  assert.equal(ticket.sourceServerPubkey, SOURCE.manifest.serverPubkey);
  assert.equal(ticket.playerConsentEvent, event);
  assert.equal(ticket.playerConsentSignature, undefined);
  assert.equal("playerConsentSignature" in ticket, false);

  assert.equal(verifyPortalTicket(ticket, ticketOptions()).ok, true);
  // The embedded event is re-verified by the target; no raw player signature is needed.
  assert.deepEqual(verifyPortalTicket(ticket, ticketOptions()), { ok: true });

  // The source's own route signature is still required.
  assert.equal(verifyPortalTicket({ ...ticket, sourceSignature: "00".repeat(64) }, ticketOptions()).ok, false);
  // Tickets still never carry hard assets.
  assert.deepEqual(verifyPortalTicket({ ...ticket, assets: [] } as unknown as PortalTicket, ticketOptions()), {
    ok: false,
    reason: "portal_ticket_has_assets",
  });
});

test("createPortalTicketWithConsentEvent validates input times, nonce and the exact journey", () => {
  const input = consentInput();
  const event = createPortalConsentEvent(input, PLAYER.secretKey, { now: NOW });

  assert.throws(
    () => createPortalTicketWithConsentEvent({ ...input, nonce: "has\nnewline" }, SOURCE.keypair.secretKey, event, { now: NOW }),
    /nonce/,
  );
  assert.throws(
    () => createPortalTicketWithConsentEvent({ ...input, issuedAt: Number.NaN }, SOURCE.keypair.secretKey, event, { now: NOW }),
    /issuedAt/,
  );
  assert.throws(
    () => createPortalTicketWithConsentEvent({ ...input, expiresAt: NOW }, SOURCE.keypair.secretKey, event, { now: NOW }),
    /expiresAt/,
  );
  assert.throws(
    () => createPortalTicketWithConsentEvent(input, SOURCE.keypair.secretKey, event, { now: Number.NaN }),
    /now/,
  );

  // Wrong player, wrong journey and an expired consent event are all refused.
  const otherPlayerEvent = createPortalConsentEvent(
    consentInput({ playerPubkey: OTHER.pubkey }),
    OTHER.secretKey,
    { now: NOW },
  );
  assert.throws(
    () => createPortalTicketWithConsentEvent(input, SOURCE.keypair.secretKey, otherPlayerEvent, { now: NOW }),
    /portal_consent_wrong_player/,
  );
  const otherTargetEvent = createPortalConsentEvent(consentInput({ targetWorldId: "garden" }), PLAYER.secretKey, { now: NOW });
  assert.throws(
    () => createPortalTicketWithConsentEvent(input, SOURCE.keypair.secretKey, otherTargetEvent, { now: NOW }),
    /portal_consent_wrong_field/,
  );
  assert.throws(
    () => createPortalTicketWithConsentEvent(input, SOURCE.keypair.secretKey, event, { now: NOW + 121 }),
    /portal_consent_expired/,
  );
  const tampered = { ...event, content: event.content.replace("plaza", "garden") };
  assert.throws(
    () => createPortalTicketWithConsentEvent(input, SOURCE.keypair.secretKey, tampered, { now: NOW }),
    /portal_consent_bad_signature/,
  );
});

test("verifyPortalTicket supports both consent paths and defines their precedence", () => {
  const input = consentInput();
  const event = createPortalConsentEvent(input, PLAYER.secretKey, { now: NOW });

  // Legacy raw-signature tickets still verify.
  const rawTicket = createPortalTicket(input, SOURCE.keypair.secretKey, PLAYER.secretKey);
  assert.equal(verifyPortalTicket(rawTicket, ticketOptions()).ok, true);
  assert.equal(verifyPortalTicket({ ...rawTicket, playerConsentSignature: "00".repeat(64) }, ticketOptions()).ok, false);

  const rawConsent = signPortalConsent(input, PLAYER.secretKey);
  const coSignedRaw = createPortalTicketWithConsent(input, SOURCE.keypair.secretKey, rawConsent);
  assert.equal(verifyPortalTicket(coSignedRaw, ticketOptions()).ok, true);

  // A null event is treated as absent and falls back to the legacy raw signature.
  assert.equal(
    verifyPortalTicket({ ...rawTicket, playerConsentEvent: null } as unknown as PortalTicket, ticketOptions()).ok,
    true,
  );

  // Neither consent proof -> a dedicated missing-consent reason.
  assert.deepEqual(
    verifyPortalTicket({ ...rawTicket, playerConsentSignature: undefined }, ticketOptions()),
    { ok: false, reason: "portal_player_consent_missing" },
  );
  const { playerConsentSignature: _rawRemoved, ...noConsent } = rawTicket;
  assert.deepEqual(verifyPortalTicket(noConsent, ticketOptions()), {
    ok: false,
    reason: "portal_player_consent_missing",
  });

  const eventTicket = createPortalTicketWithConsentEvent(input, SOURCE.keypair.secretKey, event, { now: NOW });
  assert.deepEqual(verifyPortalTicket({ ...eventTicket, playerConsentEvent: undefined }, ticketOptions()), {
    ok: false,
    reason: "portal_player_consent_missing",
  });

  // When the event is present it is authoritative; a legacy raw signature is ignored.
  assert.equal(
    verifyPortalTicket({ ...eventTicket, playerConsentSignature: "00".repeat(64) }, ticketOptions()).ok,
    true,
  );
  // A broken event is not rescued by a valid legacy raw signature.
  const tamperedEvent = { ...event, content: event.content.replace("plaza", "garden") };
  assert.deepEqual(verifyPortalTicket({ ...rawTicket, playerConsentEvent: tamperedEvent }, ticketOptions()), {
    ok: false,
    reason: "portal_consent_bad_signature",
  });
  // A valid event for another journey is rejected even when the raw signature matches this ticket.
  const otherJourneyEvent = createPortalConsentEvent(consentInput({ targetWorldId: "garden" }), PLAYER.secretKey, { now: NOW });
  assert.deepEqual(verifyPortalTicket({ ...rawTicket, playerConsentEvent: otherJourneyEvent }, ticketOptions()), {
    ok: false,
    reason: "portal_consent_wrong_field",
  });
  // A channel-built wrong-player event is rejected too.
  const otherPlayerEvent = createPortalConsentEvent(
    consentInput({ playerPubkey: OTHER.pubkey }),
    OTHER.secretKey,
    { now: NOW },
  );
  assert.deepEqual(verifyPortalTicket({ ...rawTicket, playerConsentEvent: otherPlayerEvent }, ticketOptions()), {
    ok: false,
    reason: "portal_consent_wrong_player",
  });
});

test("event-based ticket verification maps consent lifetime and future-created_at failures", () => {
  // A long-lived raw ticket with an event consent over the same journey reaches the event lifetime cap.
  const longInput = consentInput({ nonce: "long-lived", expiresAt: NOW + 601 });
  const longRaw = createPortalTicket(longInput, SOURCE.keypair.secretKey, PLAYER.secretKey);
  const longEvent = createPortalConsentEvent(longInput, PLAYER.secretKey, { now: NOW });
  assert.deepEqual(
    verifyPortalTicket({ ...longRaw, playerConsentSignature: undefined, playerConsentEvent: longEvent }, ticketOptions()),
    { ok: false, reason: "portal_consent_lifetime_too_long" },
  );

  // created_at beyond the 60s future allowance is rejected even when ticket content times are valid.
  const input = consentInput({ nonce: "future-created-at" });
  const futureEvent = createPortalConsentEvent(input, PLAYER.secretKey, { now: NOW + 61 });
  const futureTicket = createPortalTicketWithConsentEvent(input, SOURCE.keypair.secretKey, futureEvent, { now: NOW + 61 });
  assert.deepEqual(verifyPortalTicket(futureTicket, ticketOptions()), {
    ok: false,
    reason: "portal_consent_not_yet_valid",
  });
});
