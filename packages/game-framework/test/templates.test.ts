import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildCommandEnvelope,
  createPlayerSessionProofEvent,
  createPortalConsentEvent,
  generateServerKeypair,
  PLAYER_SESSION_KIND,
  PLAYER_SESSION_TAG,
  playerSessionProofTemplate,
  portalConsentTemplate,
  PROTOCOL_VERSION,
  serverKeypairFromHex,
  validateCommandEnvelope,
  verifyPlayerSessionProofEvent,
  verifyPortalConsentEvent,
  type CommandEnvelope,
  type PlayerSessionProofInput,
  type PortalTicketInput,
} from "../src/index.js";

const NOW = 10_000;
const PLAYER = serverKeypairFromHex("11".repeat(32));
const OTHER = serverKeypairFromHex("22".repeat(32));

function proofInput(overrides: Partial<PlayerSessionProofInput> = {}): PlayerSessionProofInput {
  return {
    purpose: "join",
    playerPubkey: PLAYER.pubkey,
    serverId: "host-a",
    worldId: "plaza",
    shardId: "main",
    nonce: "nonce-1",
    issuedAt: NOW,
    expiresAt: NOW + 120,
    ...overrides,
  };
}

function consentInput(overrides: Partial<PortalTicketInput> = {}): PortalTicketInput {
  return {
    rulesetHash: "a".repeat(64),
    playerPubkey: PLAYER.pubkey,
    sourceServerId: "host-a",
    targetWorldId: "plaza",
    targetShardId: "main",
    nonce: "consent-nonce-1",
    exportId: "export-1",
    issuedAt: NOW,
    expiresAt: NOW + 120,
    ...overrides,
  };
}

test("playerSessionProofTemplate matches the signed proof field for field", () => {
  const input = proofInput();
  const template = playerSessionProofTemplate(input, { now: NOW });
  const event = createPlayerSessionProofEvent(input, PLAYER.secretKey, { now: NOW });

  assert.deepEqual(template, {
    kind: event.kind,
    created_at: event.created_at,
    tags: event.tags,
    content: event.content,
  });
  assert.equal(template.kind, PLAYER_SESSION_KIND);
  assert.equal(template.created_at, NOW);
  assert.equal("id" in template, false);
  assert.equal("pubkey" in template, false);
  assert.equal("sig" in template, false);
  // The signed event is still exactly what the host verifies.
  assert.deepEqual(verifyPlayerSessionProofEvent(event, { purpose: "join", serverId: "host-a", playerPubkey: PLAYER.pubkey, worldId: "plaza", shardId: "main", now: NOW + 1 }), { ok: true });
});

test("playerSessionProofTemplate handles optional fields, created_at and errors like the signed builder", () => {
  const optional = proofInput({ worldId: undefined, shardId: undefined });
  const template = playerSessionProofTemplate(optional, { now: NOW + 0.9 });
  const event = createPlayerSessionProofEvent(optional, PLAYER.secretKey, { now: NOW + 0.9 });
  assert.equal(template.created_at, NOW);
  assert.deepEqual(template, { kind: event.kind, created_at: event.created_at, tags: event.tags, content: event.content });
  assert.equal(template.tags.some((tag) => tag[0] === "world" || tag[0] === "shard"), false);

  // created_at defaults to now when no clock is supplied.
  const before = Math.floor(Date.now() / 1000);
  const defaulted = playerSessionProofTemplate(proofInput({ issuedAt: before, expiresAt: before + 120 }));
  const after = Math.floor(Date.now() / 1000);
  assert.ok(defaulted.created_at >= before && defaulted.created_at <= after);

  // Validation happens before signing, with the same messages as create.
  const badInputs: Array<[Partial<PlayerSessionProofInput>, RegExp]> = [
    [{ purpose: "portal-issue" as never }, /purpose/],
    [{ serverId: " " }, /serverId/],
    [{ playerPubkey: "not-a-pubkey" }, /playerPubkey/],
    [{ worldId: "" }, /worldId/],
    [{ shardId: "" }, /shardId/],
    [{ nonce: "bad\nnonce" }, /nonce/],
    [{ issuedAt: Number.NaN }, /issuedAt/],
    [{ expiresAt: Number.POSITIVE_INFINITY }, /expiresAt/],
    [{ expiresAt: NOW }, /expiresAt/],
  ];
  for (const [overrides, pattern] of badInputs) {
    const input = proofInput(overrides);
    assert.throws(() => playerSessionProofTemplate(input, { now: NOW }), pattern);
    assert.throws(() => createPlayerSessionProofEvent(input, PLAYER.secretKey, { now: NOW }), pattern);
  }
  assert.throws(() => playerSessionProofTemplate(proofInput(), { now: Number.NaN }), /now/);

  // The template does not check a signing key; create still does.
  const otherPlayerTemplate = playerSessionProofTemplate(proofInput({ playerPubkey: OTHER.pubkey }), { now: NOW });
  assert.equal(otherPlayerTemplate.content.includes(OTHER.pubkey), true);
  assert.throws(
    () => createPlayerSessionProofEvent(proofInput({ playerPubkey: OTHER.pubkey }), PLAYER.secretKey, { now: NOW }),
    /signing key/,
  );
});

test("portalConsentTemplate matches the signed consent event field for field", () => {
  const input = consentInput();
  const template = portalConsentTemplate(input, { now: NOW });
  const event = createPortalConsentEvent(input, PLAYER.secretKey, { now: NOW });

  assert.deepEqual(template, {
    kind: event.kind,
    created_at: event.created_at,
    tags: event.tags,
    content: event.content,
  });
  assert.equal(template.kind, PLAYER_SESSION_KIND);
  assert.equal(template.tags[0]?.[1], PLAYER_SESSION_TAG);
  assert.deepEqual(
    verifyPortalConsentEvent(event, { ...input, now: NOW }),
    { ok: true },
  );

  // Optional journey fields are omitted from both content and tags, as before.
  const genericInput = consentInput({ targetShardId: undefined, exportId: undefined });
  const genericTemplate = portalConsentTemplate(genericInput, { now: NOW });
  const genericEvent = createPortalConsentEvent(genericInput, PLAYER.secretKey, { now: NOW });
  assert.deepEqual(genericTemplate, {
    kind: genericEvent.kind,
    created_at: genericEvent.created_at,
    tags: genericEvent.tags,
    content: genericEvent.content,
  });
  assert.equal(genericTemplate.tags.some((tag) => tag[0] === "shard" || tag[0] === "export"), false);
});

test("portalConsentTemplate uses the same validation and clock handling as the signed builder", () => {
  const badInputs: Array<[Partial<PortalTicketInput>, RegExp]> = [
    [{ rulesetHash: "" }, /rulesetHash/],
    [{ playerPubkey: "not-a-pubkey" }, /playerPubkey/],
    [{ sourceServerId: " " }, /sourceServerId/],
    [{ targetWorldId: "" }, /targetWorldId/],
    [{ targetShardId: "" }, /targetShardId/],
    [{ exportId: " " }, /exportId/],
    [{ nonce: "bad\nnonce" }, /nonce/],
    [{ issuedAt: Number.NaN }, /issuedAt/],
    [{ expiresAt: Number.POSITIVE_INFINITY }, /expiresAt/],
    [{ expiresAt: NOW }, /expiresAt/],
  ];
  for (const [overrides, pattern] of badInputs) {
    const input = consentInput(overrides);
    assert.throws(() => portalConsentTemplate(input, { now: NOW }), pattern);
    assert.throws(() => createPortalConsentEvent(input, PLAYER.secretKey, { now: NOW }), pattern);
  }
  assert.throws(() => portalConsentTemplate(consentInput(), { now: Number.NaN }), /now/);
  assert.equal(portalConsentTemplate(consentInput(), { now: NOW + 0.9 }).created_at, NOW);

  // The template does not check a signing key; create still does.
  const otherPlayerTemplate = portalConsentTemplate(consentInput({ playerPubkey: OTHER.pubkey }), { now: NOW });
  assert.equal(otherPlayerTemplate.content.includes(OTHER.pubkey), true);
  assert.throws(
    () => createPortalConsentEvent(consentInput({ playerPubkey: OTHER.pubkey }), PLAYER.secretKey, { now: NOW }),
    /player secret key/,
  );
});

test("buildCommandEnvelope supplies protocol version, id and issuedAt defaults and validates", () => {
  const before = Math.floor(Date.now() / 1000);
  const command = buildCommandEnvelope({
    playerPubkey: PLAYER.pubkey,
    worldId: "plaza",
    shardId: "main",
    rulesetHash: "b".repeat(64),
    type: "walk",
    payload: { moveX: 0.25, moveZ: -1, sprint: false },
  });
  const after = Math.floor(Date.now() / 1000);

  assert.equal(command.protocolVersion, PROTOCOL_VERSION);
  assert.equal(command.playerPubkey, PLAYER.pubkey);
  assert.equal(command.worldId, "plaza");
  assert.equal(command.shardId, "main");
  assert.equal(command.rulesetHash, "b".repeat(64));
  assert.equal(command.type, "walk");
  assert.deepEqual(command.payload, { moveX: 0.25, moveZ: -1, sprint: false });
  assert.equal(typeof command.commandId, "string");
  assert.ok(command.commandId.length > 0);
  assert.ok(command.issuedAt >= before && command.issuedAt <= after);
  assert.equal("expiresAt" in command, false);
  assert.deepEqual(
    validateCommandEnvelope(command, { worldId: "plaza", shardId: "main", rulesetHash: "b".repeat(64) }),
    { ok: true },
  );
  // Consecutive default ids are distinct.
  const other = buildCommandEnvelope({
    playerPubkey: PLAYER.pubkey,
    worldId: "plaza",
    shardId: "main",
    rulesetHash: "b".repeat(64),
    type: "walk",
    payload: {},
  });
  assert.notEqual(other.commandId, command.commandId);
});

test("buildCommandEnvelope keeps explicit commandId, issuedAt and optional expiresAt", () => {
  const command = buildCommandEnvelope({
    playerPubkey: PLAYER.pubkey,
    worldId: "plaza",
    shardId: "main",
    rulesetHash: "b".repeat(64),
    type: "interact",
    payload: { plotId: "plot-1" },
    commandId: "cmd-explicit",
    issuedAt: NOW,
    expiresAt: NOW + 30,
  });
  assert.deepEqual(command, {
    protocolVersion: PROTOCOL_VERSION,
    commandId: "cmd-explicit",
    playerPubkey: PLAYER.pubkey,
    worldId: "plaza",
    shardId: "main",
    rulesetHash: "b".repeat(64),
    type: "interact",
    payload: { plotId: "plot-1" },
    issuedAt: NOW,
    expiresAt: NOW + 30,
  });
  const expected = { worldId: "plaza", shardId: "main", rulesetHash: "b".repeat(64), now: NOW };
  assert.deepEqual(validateCommandEnvelope(command, expected), { ok: true });
  assert.deepEqual(
    validateCommandEnvelope(command, { ...expected, now: NOW + 30 }),
    { ok: false, reason: "command_expired" },
  );
});

test("buildCommandEnvelope falls back to a time/random command id without crypto.randomUUID", () => {
  const crypto = globalThis.crypto;
  const original = crypto.randomUUID;
  try {
    Object.defineProperty(crypto, "randomUUID", { configurable: true, value: undefined });
    const command = buildCommandEnvelope({
      playerPubkey: PLAYER.pubkey,
      worldId: "plaza",
      shardId: "main",
      rulesetHash: "b".repeat(64),
      type: "walk",
      payload: {},
    });
    assert.match(command.commandId, /^cmd-\d+-[0-9]+$/);
    assert.equal(command.protocolVersion, PROTOCOL_VERSION);
  } finally {
    if (original === undefined) {
      delete (crypto as { randomUUID?: unknown }).randomUUID;
    } else {
      Object.defineProperty(crypto, "randomUUID", { configurable: true, value: original });
    }
  }
});

test("buildCommandEnvelope rejects blank required strings and non-finite timestamps", () => {
  const base = {
    playerPubkey: PLAYER.pubkey,
    worldId: "plaza",
    shardId: "main",
    rulesetHash: "b".repeat(64),
    type: "walk",
    payload: {},
  };
  assert.throws(() => buildCommandEnvelope({ ...base, playerPubkey: "" }), /playerPubkey/);
  assert.throws(() => buildCommandEnvelope({ ...base, playerPubkey: "  " }), /playerPubkey/);
  assert.throws(() => buildCommandEnvelope({ ...base, worldId: "" }), /worldId/);
  assert.throws(() => buildCommandEnvelope({ ...base, shardId: " " }), /shardId/);
  assert.throws(() => buildCommandEnvelope({ ...base, rulesetHash: "" }), /rulesetHash/);
  assert.throws(() => buildCommandEnvelope({ ...base, type: "" }), /type/);
  assert.throws(() => buildCommandEnvelope({ ...base, commandId: "  " }), /commandId/);
  assert.throws(() => buildCommandEnvelope({ ...base, issuedAt: Number.NaN }), /issuedAt/);
  assert.throws(() => buildCommandEnvelope({ ...base, issuedAt: Number.POSITIVE_INFINITY }), /issuedAt/);
  assert.throws(() => buildCommandEnvelope({ ...base, expiresAt: Number.NaN }), /expiresAt/);
  assert.throws(() => buildCommandEnvelope({ ...base, expiresAt: Number.POSITIVE_INFINITY }), /expiresAt/);

  // Payload and timestamp-window rules remain the validator's job.
  const nullPayload = buildCommandEnvelope({ ...base, payload: null }) as CommandEnvelope;
  assert.deepEqual(
    validateCommandEnvelope(nullPayload, { worldId: "plaza", shardId: "main", rulesetHash: "b".repeat(64) }),
    { ok: false, reason: "command_payload" },
  );
  const tooLong = buildCommandEnvelope({ ...base, commandId: "c".repeat(257) });
  assert.deepEqual(
    validateCommandEnvelope(tooLong, { worldId: "plaza", shardId: "main", rulesetHash: "b".repeat(64) }),
    { ok: false, reason: "command_id_too_long" },
  );
});
