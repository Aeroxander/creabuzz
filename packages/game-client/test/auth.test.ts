import assert from "node:assert/strict";
import { test } from "node:test";
import {
  generateServerKeypair,
  verifyPlayerSessionProofEvent,
  verifyPortalConsentEvent,
} from "@creaton/game-framework";
import { buildPlayerSessionProof, buildPortalConsentEvent } from "../src/index.js";
import { makeSigner, NOW } from "./helpers.js";

const SESSION_MISMATCH = "The active signer is not the player identity used for this world session.";
const CONSENT_MISMATCH = "The active signer is not the player identity used for this portal consent.";

test("buildPlayerSessionProof signs the framework template and verifies", async () => {
  const player = generateServerKeypair();
  const proof = await buildPlayerSessionProof({
    purpose: "join",
    playerPubkey: player.pubkey,
    serverId: "host-a",
    worldId: "plaza",
    shardId: "main",
    ttlSeconds: 90,
    signer: makeSigner(player.secretKey),
    now: NOW,
  });
  const content = JSON.parse(proof.content) as {
    purpose: string;
    serverId: string;
    playerPubkey: string;
    worldId: string;
    shardId: string;
    nonce: string;
    issuedAt: number;
    expiresAt: number;
    protocolVersion: string;
  };
  assert.equal(content.purpose, "join");
  assert.equal(content.serverId, "host-a");
  assert.equal(content.playerPubkey, player.pubkey);
  assert.equal(content.worldId, "plaza");
  assert.equal(content.shardId, "main");
  assert.equal(content.issuedAt, NOW);
  assert.equal(content.expiresAt, NOW + 90);
  assert.match(content.nonce, /^[0-9a-f]{32}$/);
  assert.equal(proof.pubkey, player.pubkey);
  assert.deepEqual(
    verifyPlayerSessionProofEvent(proof, {
      purpose: "join",
      serverId: "host-a",
      playerPubkey: player.pubkey,
      worldId: "plaza",
      shardId: "main",
      now: NOW,
    }),
    { ok: true },
  );
});

test("buildPlayerSessionProof uses fresh nonces and respects optional fields/defaults", async () => {
  const player = generateServerKeypair();
  const signer = makeSigner(player.secretKey);
  const input = {
    purpose: "export" as const,
    playerPubkey: player.pubkey,
    serverId: "host-a",
    signer,
    now: NOW,
  };
  const first = await buildPlayerSessionProof(input);
  const second = await buildPlayerSessionProof(input);
  const firstContent = JSON.parse(first.content) as { nonce: string; expiresAt: number; issuedAt: number };
  const secondContent = JSON.parse(second.content) as { nonce: string; expiresAt: number; issuedAt: number };
  assert.notEqual(firstContent.nonce, secondContent.nonce);
  assert.notEqual(first.id, second.id);
  // Optional world/shard fields stay absent from content and tags.
  assert.equal("worldId" in firstContent, false);
  assert.equal("shardId" in firstContent, false);
  assert.equal(first.tags.some((tag) => tag[0] === "world" || tag[0] === "shard"), false);
  // Default lifetime is 120 seconds.
  assert.equal(firstContent.expiresAt - firstContent.issuedAt, 120);
  assert.deepEqual(
    verifyPlayerSessionProofEvent(first, {
      purpose: "export",
      serverId: "host-a",
      playerPubkey: player.pubkey,
      now: NOW,
    }),
    { ok: true },
  );

  // Without `now`, timestamps track the wall clock.
  const before = Math.floor(Date.now() / 1000);
  const defaulted = await buildPlayerSessionProof({
    purpose: "social",
    playerPubkey: player.pubkey,
    serverId: "host-a",
    signer,
  });
  const after = Math.floor(Date.now() / 1000);
  const defaultedContent = JSON.parse(defaulted.content) as { issuedAt: number; expiresAt: number };
  assert.equal(defaultedContent.issuedAt >= before, true);
  assert.equal(defaultedContent.issuedAt <= after, true);
  assert.equal(defaultedContent.expiresAt, defaultedContent.issuedAt + 120);
});

test("session proofs reject a signer that is not the requested player", async () => {
  const player = generateServerKeypair();
  const other = generateServerKeypair();
  await assert.rejects(
    buildPlayerSessionProof({
      purpose: "join",
      playerPubkey: player.pubkey,
      serverId: "host-a",
      signer: makeSigner(other.secretKey),
      now: NOW,
    }),
    { message: SESSION_MISMATCH },
  );
  // A signer that claims the right pubkey but returns an event signed by
  // another key is caught from the signed event itself.
  const lyingSigner = {
    getPublicKey: () => player.pubkey,
    signEvent: (template: { kind: number; created_at: number; tags: string[][]; content: string }) => ({
      ...template,
      id: "0".repeat(64),
      pubkey: other.pubkey,
      sig: "0".repeat(128),
    }),
  };
  await assert.rejects(
    buildPlayerSessionProof({
      purpose: "join",
      playerPubkey: player.pubkey,
      serverId: "host-a",
      signer: lyingSigner,
      now: NOW,
    }),
    { message: SESSION_MISMATCH },
  );
});

test("buildPortalConsentEvent signs the framework consent template and verifies", async () => {
  const player = generateServerKeypair();
  const input = {
    rulesetHash: "a".repeat(64),
    playerPubkey: player.pubkey,
    sourceServerId: "host-a",
    targetWorldId: "garden",
    targetShardId: "main",
    nonce: "consent-nonce-1",
    exportId: "export-1",
    issuedAt: NOW,
    expiresAt: NOW + 120,
  };
  const signed = await buildPortalConsentEvent(input, makeSigner(player.secretKey), { now: NOW });
  assert.equal(signed.kind, 27000);
  assert.equal(signed.created_at, NOW);
  assert.equal(signed.pubkey, player.pubkey);
  assert.deepEqual(verifyPortalConsentEvent(signed, { ...input, now: NOW }), { ok: true });

  // Optional journey fields stay absent from tags and content when omitted.
  const genericInput = {
    rulesetHash: "a".repeat(64),
    playerPubkey: player.pubkey,
    sourceServerId: "host-a",
    targetWorldId: "garden",
    nonce: "consent-nonce-2",
    issuedAt: NOW,
    expiresAt: NOW + 120,
  };
  const generic = await buildPortalConsentEvent(genericInput, makeSigner(player.secretKey), { now: NOW });
  assert.equal(generic.tags.some((tag) => tag[0] === "shard" || tag[0] === "export"), false);
  assert.equal(generic.content.includes("targetShardId"), false);
  assert.equal(generic.content.includes("exportId"), false);
  assert.deepEqual(verifyPortalConsentEvent(generic, { ...genericInput, now: NOW }), { ok: true });
});

test("portal consent rejects a wrong signer and invalid journey input", async () => {
  const player = generateServerKeypair();
  const other = generateServerKeypair();
  const input = {
    rulesetHash: "a".repeat(64),
    playerPubkey: player.pubkey,
    sourceServerId: "host-a",
    targetWorldId: "garden",
    nonce: "consent-nonce-1",
    issuedAt: NOW,
    expiresAt: NOW + 120,
  };
  await assert.rejects(buildPortalConsentEvent(input, makeSigner(other.secretKey), { now: NOW }), {
    message: CONSENT_MISMATCH,
  });
  const lyingSigner = {
    getPublicKey: () => player.pubkey,
    signEvent: (template: { kind: number; created_at: number; tags: string[][]; content: string }) => ({
      ...template,
      id: "0".repeat(64),
      pubkey: other.pubkey,
      sig: "0".repeat(128),
    }),
  };
  await assert.rejects(buildPortalConsentEvent(input, lyingSigner, { now: NOW }), {
    message: CONSENT_MISMATCH,
  });
  await assert.rejects(
    buildPortalConsentEvent({ ...input, rulesetHash: "" }, makeSigner(player.secretKey), { now: NOW }),
    /rulesetHash/,
  );
});
