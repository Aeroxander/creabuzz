import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Client, type Room as ClientRoom } from "@colyseus/sdk";
import {
  createPlayerSessionProofEvent,
  createPortalConsentEvent,
  createPortalTicket,
  generateServerKeypair,
  parseWorldOfferEvent,
  serverKeypairFromHex,
  signPortalConsent,
  verifyManifest,
  type CommandEnvelope,
  type ExportEnvelope,
  type JsonValue,
  type PlayerSessionPurpose,
  type PortalTicket,
  type ServerKeypair,
  type SignedWorldManifest,
} from "@creaton/game-framework";
import { createHostManifest } from "@creaton/game-world-sdk";
import { resolveHostConfig, type WorldDefinition } from "@creaton/game-mmorpg";
import { createWorldHost, type WorldHost } from "../src/server.js";

const RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  interest: { enterRadius: 5, exitRadius: 7, cellSize: 5 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};

const PLAYER_A_KEYS = serverKeypairFromHex("11".repeat(32));
const PLAYER_B_KEYS = serverKeypairFromHex("22".repeat(32));
const PLAYER_C_KEYS = serverKeypairFromHex("33".repeat(32));
const PLAYER_A = PLAYER_A_KEYS.pubkey;
const PLAYER_B = PLAYER_B_KEYS.pubkey;
const PLAYER_C = PLAYER_C_KEYS.pubkey;
const ADMIN_TOKEN = "host-test-admin-token";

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

let commandCounter = 0;
let authCounter = 0;

/** Fresh single-use player session proof for one host operation. */
function authFor(
  keys: ServerKeypair,
  purpose: PlayerSessionPurpose,
  serverId: string,
  worldId: string,
  shardId = "main",
  now = Math.floor(Date.now() / 1000),
) {
  authCounter += 1;
  return createPlayerSessionProofEvent(
    {
      purpose,
      playerPubkey: keys.pubkey,
      serverId,
      worldId,
      shardId,
      nonce: `host-test-auth-${authCounter}`,
      issuedAt: now,
      expiresAt: now + 120,
    },
    keys.secretKey,
    { now },
  );
}

function commandFor(manifest: SignedWorldManifest, playerPubkey: string, type: string, payload: JsonValue, overrides: Partial<CommandEnvelope> = {}): CommandEnvelope {
  commandCounter += 1;
  return {
    protocolVersion: "creaton-game-world/0.1",
    commandId: `host-cmd-${commandCounter}`,
    playerPubkey,
    worldId: manifest.worldId,
    shardId: manifest.shards[0]!.shardId,
    rulesetHash: manifest.rulesetHash,
    type,
    payload,
    issuedAt: Math.floor(Date.now() / 1000),
    ...overrides,
  };
}

interface ClientHarness {
  client: Client;
  room: ClientRoom;
  interests: any[];
  events: any[];
  results: any[];
  latestInterest: () => any;
  sendCommand: (command: CommandEnvelope) => Promise<any>;
}

async function connect(port: number, worldId: string, keys: ServerKeypair, name: string, serverId: string): Promise<ClientHarness> {
  const client = new Client(`http://127.0.0.1:${port}`);
  const room = await client.joinOrCreate(`world:${worldId}`, {
    playerPubkey: keys.pubkey,
    name,
    auth: authFor(keys, "join", serverId, worldId),
  });
  const interests: any[] = [];
  const events: any[] = [];
  const results: any[] = [];
  room.onMessage("world:interest", (payload: any) => interests.push(payload));
  room.onMessage("world:event", (payload: any) => events.push(payload));
  room.onMessage("world:command-result", (payload: any) => results.push(payload));
  return {
    client,
    room,
    interests,
    events,
    results,
    latestInterest: () => [...interests].reverse().find((payload) => payload.worldId === worldId),
    sendCommand: async (command) => {
      const startIndex = results.length;
      room.send("world:command", command);
      return waitFor(
        () => results.slice(startIndex).find((result) => result.commandId === command.commandId),
        `command ${command.commandId}`,
      );
    },
  };
}

test("world host serves manifests/offers, syncs interest in Plaza and same protocol drives Garden claims", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-host-"));
  const port = await freePort();
  const keypair = generateServerKeypair();
  const host = await createWorldHost({
    serverId: "host-integration",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair,
    adminToken: ADMIN_TOKEN,
    allowLegacyMove: true,
    ruleset: { gameId: "host-integration-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: ["http://localhost:3100", `http://127.0.0.1:${port}`],
    worlds: [
      { worldId: "plaza", name: "Plaza", kind: "plaza", playerCapacity: 8 },
      {
        worldId: "garden",
        name: "Garden",
        kind: "garden",
        playerCapacity: 8,
        garden: {
          growSeconds: 0,
          plots: [
            { plotId: "plot-1", x: 2, z: 0, width: 2, depth: 2 },
            { plotId: "plot-2", x: 2, z: 2, width: 2, depth: 2 },
          ],
        },
      },
    ],
  });
  const base = `http://127.0.0.1:${port}`;
  let a: ClientHarness | undefined;
  let b: ClientHarness | undefined;
  let gardenClient: ClientHarness | undefined;
  try {
    await host.listen(port, "127.0.0.1");

    const health = (await (await fetch(`${base}/health`)).json()) as any;
    assert.equal(health.ok, true);
    assert.equal(health.serverId, "host-integration");
    assert.equal(health.worlds.length, 2);
    assert.ok(health.worlds.every((world: any) => world.ok));

    const directory = (await (await fetch(`${base}/.well-known/creaton-worlds.json`)).json()) as any;
    assert.equal(directory.manifests.length, 2);
    for (const manifest of directory.manifests as SignedWorldManifest[]) {
      assert.equal(verifyManifest(manifest, { now: Math.floor(Date.now() / 1000) }).ok, true);
    }
    const plazaManifestResponse = await fetch(`${base}/.well-known/creaton-worlds/plaza.json`);
    assert.equal(plazaManifestResponse.headers.get("content-type")?.includes("application/json"), true);
    const plazaManifest = (await plazaManifestResponse.json()) as SignedWorldManifest;
    assert.equal(plazaManifest.worldId, "plaza");
    assert.equal(verifyManifest(plazaManifest, { expectedServerPubkey: keypair.pubkey }).ok, true);
    const gardenManifest = host.manifests.get("garden")!;
    assert.equal((await fetch(`${base}/.well-known/creaton-worlds/unknown.json`)).status, 404);

    const offersPayload = (await (await fetch(`${base}/offers`)).json()) as any;
    assert.equal(offersPayload.offers.length, 2);
    for (const event of offersPayload.offers) {
      assert.equal(event.kind, 37025);
      const parsed = parseWorldOfferEvent(event, { now: Math.floor(Date.now() / 1000) });
      assert.equal(parsed.ok, true);
    }

    const worlds = (await (await fetch(`${base}/worlds`)).json()) as any;
    assert.equal(worlds.worlds.length, 2);
    assert.ok(worlds.worlds.every((world: any) => typeof world.roomId === "string" && world.roomId.length > 0));

    const seedDirectory = (await (await fetch(`${base}/directory`)).json()) as any;
    assert.equal(seedDirectory.serverId, "host-integration");
    assert.deepEqual(seedDirectory.hosts.map((host: any) => host.serverId), ["host-integration"]);
    assert.deepEqual(
      seedDirectory.hosts[0].manifests.map((manifest: any) => manifest.worldId).sort(),
      ["garden", "plaza"],
    );
    assert.deepEqual(seedDirectory.errors, []);

    // CORS answers allowlisted browser origins and omits the header for others.
    const corsAllowed = await fetch(`${base}/health`, { headers: { Origin: "http://localhost:3100" } });
    assert.equal(corsAllowed.headers.get("access-control-allow-origin"), "http://localhost:3100");
    const corsDenied = await fetch(`${base}/health`, { headers: { Origin: "https://evil.example" } });
    assert.notEqual(corsDenied.headers.get("access-control-allow-origin"), "https://evil.example");

    // Two clients in Plaza: interest sync, movement, chat and idempotent replay.
    // A join without a signed session proof is refused. (The Colyseus SDK surfaces the host's reason.)
    const unauthenticated = new Client(base);
    await assert.rejects(
      () => unauthenticated.joinOrCreate("world:plaza", { playerPubkey: PLAYER_A, name: "No Auth" }),
      /auth_required/,
    );

    a = await connect(port, "plaza", PLAYER_A_KEYS, "Ada", host.serverId);
    await waitFor(() => a!.latestInterest(), "Ada's initial interest");
    b = await connect(port, "plaza", PLAYER_B_KEYS, "Bob", host.serverId);
    await waitFor(() => a!.latestInterest()?.players.some((player: any) => player.pubkey === PLAYER_B), "Ada seeing Bob");
    await waitFor(() => b!.latestInterest()?.players.some((player: any) => player.pubkey === PLAYER_A), "Bob seeing Ada");
    assert.equal(a.latestInterest().players.some((player: any) => player.pubkey === PLAYER_A), false);

    const far = await b.sendCommand(commandFor(plazaManifest, PLAYER_B, "move", { x: 12, z: 0 }));
    assert.equal(far.ok, true);
    await waitFor(() => a!.latestInterest()?.players.length === 0, "Ada no longer seeing far Bob");
    await waitFor(() => b!.latestInterest()?.players.length === 0, "Bob no longer seeing far Ada");
    const back = await b.sendCommand(commandFor(plazaManifest, PLAYER_B, "move", { x: 2, z: 0 }));
    assert.equal(back.ok, true);
    await waitFor(() => a!.latestInterest()?.players.some((player: any) => player.pubkey === PLAYER_B), "Ada seeing Bob again");

    const chat = commandFor(plazaManifest, PLAYER_A, "chat", { text: "hello from Ada" });
    const chatResult = await a.sendCommand(chat);
    assert.equal(chatResult.ok, true);
    await waitFor(() => b!.events.find((event) => event.type === "chat" && event.data.text === "hello from Ada"), "Bob receiving chat");
    const replay = await a.sendCommand(chat);
    assert.equal(replay.ok, true);
    assert.equal(replay.duplicate, true);
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(b.events.filter((event) => event.type === "chat" && event.data.text === "hello from Ada").length, 1);

    const spoof = await a.sendCommand(commandFor(plazaManifest, PLAYER_B, "chat", { text: "not Ada" }));
    assert.equal(spoof.ok, false);
    assert.equal(spoof.code, "identity_mismatch");
    assert.equal((await a.sendCommand(commandFor(plazaManifest, PLAYER_A, "nope", {}))).code, "unknown_command");

    await a.room.leave();
    await b.room.leave();
    await waitFor(() => true, "clients left");
    a = undefined;
    b = undefined;

    // The same client/protocol drives the Garden claim sandbox; claims are opt-in.
    gardenClient = await connect(port, "garden", PLAYER_C_KEYS, "Gardenia", host.serverId);
    const plots = await waitFor(() => {
      const current = gardenClient!.latestInterest();
      return current?.plots?.length ? current.plots : undefined;
    }, "Garden plots in interest");
    assert.ok(plots.some((plot: any) => plot.plotId === "plot-1"));

    assert.equal((await gardenClient.sendCommand(commandFor(gardenManifest, PLAYER_C, "claim", { plotId: "plot-1" }))).ok, true);
    assert.equal((await gardenClient.sendCommand(commandFor(gardenManifest, PLAYER_C, "plant", { plotId: "plot-1", crop: "turnip" }))).ok, true);
    assert.equal((await gardenClient.sendCommand(commandFor(gardenManifest, PLAYER_C, "water", { plotId: "plot-1" }))).ok, true);
    assert.equal((await gardenClient.sendCommand(commandFor(gardenManifest, PLAYER_C, "harvest", { plotId: "plot-1" }))).ok, true);
    await waitFor(() => {
      const plot = gardenClient!.latestInterest()?.plots?.find((candidate: any) => candidate.plotId === "plot-1");
      return plot?.owner === PLAYER_C && plot.crop === null ? plot : undefined;
    }, "harvested plot state in interest");

    // HTTP export contains the soft profile and inventory, never the claim.
    // Player-auth endpoints require a fresh proof; a missing proof is 401.
    const exportWithoutAuth = await fetch(`${base}/exports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ worldId: "garden", playerPubkey: PLAYER_C }),
    });
    assert.equal(exportWithoutAuth.status, 401);
    assert.deepEqual(await exportWithoutAuth.json(), { ok: false, error: "auth_required" });

    // A proof for another world is refused, so an export proof cannot be replayed across shards.
    const exportWrongWorld = await fetch(`${base}/exports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        worldId: "garden",
        playerPubkey: PLAYER_C,
        auth: authFor(PLAYER_C_KEYS, "export", host.serverId, "plaza"),
      }),
    });
    assert.equal(exportWrongWorld.status, 401);
    assert.deepEqual(await exportWrongWorld.json(), { ok: false, error: "auth_wrong_world" });

    const exportAuth = authFor(PLAYER_C_KEYS, "export", host.serverId, "garden");
    const exportResponse = await fetch(`${base}/exports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ worldId: "garden", playerPubkey: PLAYER_C, auth: exportAuth }),
    });
    assert.equal(exportResponse.status, 201);
    const exported = (await exportResponse.json()) as { envelope: ExportEnvelope };
    assert.equal(exported.envelope.playerPubkey, PLAYER_C);
    const exportedKeys = exported.envelope.payload.entries.map((entry) => entry.key);
    assert.deepEqual(exportedKeys.sort(), ["displayName", "inventory.turnip"]);
    assert.equal(exportedKeys.some((key) => /claim|plot/i.test(key)), false);

    // Reusing a consumed proof is refused even though it still has a valid signature and lifetime.
    const replayExportAuth = await fetch(`${base}/exports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ worldId: "garden", playerPubkey: PLAYER_C, auth: exportAuth }),
    });
    assert.equal(replayExportAuth.status, 403);
    assert.deepEqual(await replayExportAuth.json(), { ok: false, error: "auth_replayed" });

    // HTTP import into the claim-free Plaza creates a profile, then refuses replay and overwrite.
    // Missing auth is refused before the export id can be consumed.
    const importWithoutAuth = await fetch(`${base}/imports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ worldId: "plaza", mode: "new-character", envelope: exported.envelope }),
    });
    assert.equal(importWithoutAuth.status, 401);
    assert.deepEqual(await importWithoutAuth.json(), { ok: false, error: "auth_required" });

    const importResponse = await fetch(`${base}/imports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        worldId: "plaza",
        mode: "new-character",
        envelope: exported.envelope,
        auth: authFor(PLAYER_C_KEYS, "import", host.serverId, "plaza"),
      }),
    });
    assert.equal(importResponse.status, 200);
    const imported = (await importResponse.json()) as any;
    assert.equal(imported.ok, true);
    assert.deepEqual(imported.state, { displayName: "Gardenia", "inventory.turnip": 1 });
    const replayImport = await fetch(`${base}/imports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        worldId: "plaza",
        mode: "new-character",
        envelope: exported.envelope,
        auth: authFor(PLAYER_C_KEYS, "import", host.serverId, "plaza"),
      }),
    });
    assert.equal(replayImport.status, 400);
    assert.deepEqual(await replayImport.json(), { ok: false, reason: "export_replayed" });

    const secondExportResponse = await fetch(`${base}/exports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        worldId: "garden",
        playerPubkey: PLAYER_C,
        auth: authFor(PLAYER_C_KEYS, "export", host.serverId, "garden"),
      }),
    });
    const secondExported = (await secondExportResponse.json()) as { envelope: ExportEnvelope };
    const overwriteImport = await fetch(`${base}/imports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        worldId: "plaza",
        mode: "new-character",
        envelope: secondExported.envelope,
        auth: authFor(PLAYER_C_KEYS, "import", host.serverId, "plaza"),
      }),
    });
    assert.equal(overwriteImport.status, 400);
    assert.deepEqual(await overwriteImport.json(), { ok: false, reason: "profile_exists" });

    // A configured admin token bypasses player auth for exports/imports; a wrong token does not.
    const adminHeaders = { "content-type": "application/json", "x-world-admin-token": ADMIN_TOKEN };
    const badAdminExport = await fetch(`${base}/exports`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-world-admin-token": "wrong-token" },
      body: JSON.stringify({ worldId: "garden", playerPubkey: PLAYER_C }),
    });
    assert.equal(badAdminExport.status, 401);
    assert.deepEqual(await badAdminExport.json(), { ok: false, error: "auth_required" });
    const adminExport = await fetch(`${base}/exports`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ worldId: "garden", playerPubkey: PLAYER_C }),
    });
    assert.equal(adminExport.status, 201);
    const adminEnvelope = ((await adminExport.json()) as { envelope: ExportEnvelope }).envelope;
    const adminImport = await fetch(`${base}/imports`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ worldId: "plaza", mode: "visitor-snapshot", envelope: adminEnvelope }),
    });
    assert.equal(adminImport.status, 200);
    const adminImported = (await adminImport.json()) as any;
    assert.equal(adminImported.ok, true);
    assert.deepEqual(adminImported.visitor.state, { displayName: "Gardenia", "inventory.turnip": 1 });

    // Portal handshake on one host: player signs consent, source co-signs, target consumes once.
    const playerKeys = generateServerKeypair();
    const now = Math.floor(Date.now() / 1000);
    const consentInput = {
      rulesetHash: gardenManifest.rulesetHash,
      playerPubkey: playerKeys.pubkey,
      sourceServerId: host.serverId,
      targetWorldId: gardenManifest.worldId,
      targetShardId: gardenManifest.shards[0]!.shardId,
      nonce: "host-portal-nonce-1",
      exportId: exported.envelope.exportId,
      issuedAt: now,
      expiresAt: now + 120,
    };
    const consent = signPortalConsent(consentInput, playerKeys.secretKey);
    const issueResponse = await fetch(`${base}/portals/issue`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetManifest: gardenManifest,
        targetShardId: consentInput.targetShardId,
        playerPubkey: playerKeys.pubkey,
        playerConsentSignature: consent,
        nonce: consentInput.nonce,
        exportId: consentInput.exportId,
        issuedAt: now,
        expiresAt: now + 120,
      }),
    });
    assert.equal(issueResponse.status, 201);
    const { ticket } = (await issueResponse.json()) as { ticket: PortalTicket };
    const acceptAuth = authFor(
      playerKeys,
      "portal-accept",
      host.serverId,
      gardenManifest.worldId,
      gardenManifest.shards[0]!.shardId,
      now,
    );
    // Missing auth is rejected (even with a valid admin token) before the ticket is consumed.
    const acceptWithoutAuth = await fetch(`${base}/portals/accept`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-world-admin-token": ADMIN_TOKEN },
      body: JSON.stringify({ ticket }),
    });
    assert.equal(acceptWithoutAuth.status, 401);
    assert.deepEqual(await acceptWithoutAuth.json(), { ok: false, error: "auth_required" });
    // A proof for a different player cannot accept this ticket, and the ticket remains usable.
    const acceptWrongPlayer = await fetch(`${base}/portals/accept`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ticket,
        auth: authFor(PLAYER_A_KEYS, "portal-accept", host.serverId, gardenManifest.worldId, gardenManifest.shards[0]!.shardId, now),
      }),
    });
    assert.equal(acceptWrongPlayer.status, 401);
    assert.deepEqual(await acceptWrongPlayer.json(), { ok: false, error: "auth_wrong_player" });
    const acceptResponse = await fetch(`${base}/portals/accept`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket, auth: acceptAuth }),
    });
    assert.equal(acceptResponse.status, 200);
    const accepted = (await acceptResponse.json()) as any;
    assert.equal(accepted.ok, true);
    assert.equal(accepted.worldId, "garden");
    // Reusing the consumed proof is refused before the ticket is examined again.
    const replayAuthAccept = await fetch(`${base}/portals/accept`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket, auth: acceptAuth }),
    });
    assert.equal(replayAuthAccept.status, 403);
    assert.deepEqual(await replayAuthAccept.json(), { ok: false, error: "auth_replayed" });
    // A fresh proof for the same player reaches the ticket's own single-use ledger.
    const replayAccept = await fetch(`${base}/portals/accept`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ticket,
        auth: authFor(playerKeys, "portal-accept", host.serverId, gardenManifest.worldId, gardenManifest.shards[0]!.shardId, now),
      }),
    });
    assert.equal(replayAccept.status, 400);
    assert.deepEqual(await replayAccept.json(), { ok: false, error: "portal_nonce_replayed" });

    // Event-based consent: the player signs a kind-27000 consent event and the source embeds it.
    const eventConsentInput = { ...consentInput, nonce: "host-portal-event-nonce-1" };
    const consentEvent = createPortalConsentEvent(eventConsentInput, playerKeys.secretKey, { now });
    const eventIssueResponse = await fetch(`${base}/portals/issue`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetManifest: gardenManifest,
        targetShardId: eventConsentInput.targetShardId,
        playerPubkey: playerKeys.pubkey,
        playerConsentEvent: consentEvent,
        nonce: eventConsentInput.nonce,
        exportId: eventConsentInput.exportId,
        issuedAt: now,
        expiresAt: now + 120,
      }),
    });
    assert.equal(eventIssueResponse.status, 201);
    const eventTicket = ((await eventIssueResponse.json()) as { ticket: PortalTicket }).ticket;
    assert.equal(eventTicket.playerConsentEvent?.id, consentEvent.id);
    assert.equal(eventTicket.playerConsentSignature, undefined);
    const eventAcceptResponse = await fetch(`${base}/portals/accept`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ticket: eventTicket,
        auth: authFor(playerKeys, "portal-accept", host.serverId, gardenManifest.worldId, gardenManifest.shards[0]!.shardId, now),
      }),
    });
    assert.equal(eventAcceptResponse.status, 200);
    assert.equal(((await eventAcceptResponse.json()) as any).ok, true);

    // A validly signed ticket that names a different ruleset is refused.
    const wrongRuleset = createPortalTicket(
      {
        ...consentInput,
        rulesetHash: "f".repeat(64),
        nonce: "host-portal-wrong-ruleset",
        issuedAt: now,
        expiresAt: now + 120,
      },
      keypair.secretKey,
      playerKeys.secretKey,
    );
    const wrongResponse = await fetch(`${base}/portals/accept`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ticket: wrongRuleset,
        auth: authFor(playerKeys, "portal-accept", host.serverId, gardenManifest.worldId, gardenManifest.shards[0]!.shardId, now),
      }),
    });
    assert.equal(wrongResponse.status, 400);
    assert.deepEqual(await wrongResponse.json(), { ok: false, error: "portal_ruleset_mismatch" });

    // Issuing a ticket to a manifest with a different ruleset is refused too.
    const otherKeypair = generateServerKeypair();
    const otherConfig = resolveHostConfig({
      serverId: "other-host",
      url: "http://127.0.0.1:4999",
      dataDir,
      keypair: otherKeypair,
      ruleset: { gameId: "other-game", engine: "other-engine", engineVersion: "9", rules: { different: true } },
      worlds: [{ worldId: "garden", name: "Other Garden", kind: "garden" }],
    });
    const otherManifest = createHostManifest(
      {
        serverId: otherConfig.serverId,
        worldId: "garden",
        name: "Other Garden",
        url: otherConfig.url,
        features: ["portals"],
        gameId: otherConfig.ruleset.gameId,
        engine: otherConfig.ruleset.engine,
        engineVersion: otherConfig.ruleset.engineVersion,
        stateSchemaVersion: otherConfig.ruleset.stateSchemaVersion,
        assetSchemaVersion: otherConfig.ruleset.assetSchemaVersion,
        economyMode: otherConfig.ruleset.economyMode,
        rules: otherConfig.ruleset.rules,
        shards: [{ shardId: "main", live: true, roomType: "world:garden" }],
      },
      { keypair: otherKeypair },
    );
    const mismatchIssue = await fetch(`${base}/portals/issue`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetManifest: otherManifest,
        playerPubkey: playerKeys.pubkey,
        playerConsentSignature: "00".repeat(64),
        nonce: "mismatch-issue",
        issuedAt: now,
        expiresAt: now + 120,
      }),
    });
    assert.equal(mismatchIssue.status, 409);
    assert.deepEqual(await mismatchIssue.json(), { ok: false, error: "ruleset_mismatch" });

    // A ticket cannot target a shard the target does not advertise, nor outlive the target manifest.
    const deadShard = await fetch(`${base}/portals/issue`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetManifest: gardenManifest,
        targetShardId: "missing-shard",
        playerPubkey: playerKeys.pubkey,
        playerConsentSignature: "00".repeat(64),
        nonce: "dead-shard-issue",
        issuedAt: now,
        expiresAt: now + 120,
      }),
    });
    assert.equal(deadShard.status, 400);
    assert.deepEqual(await deadShard.json(), { ok: false, error: "target_shard_not_live" });

    const shortLived = createHostManifest(
      {
        serverId: "short-lived-target",
        worldId: "garden",
        name: "Short-lived target",
        url: "http://127.0.0.1:4997",
        features: ["portals"],
        gameId: host.config.ruleset.gameId,
        engine: host.config.ruleset.engine,
        engineVersion: host.config.ruleset.engineVersion,
        stateSchemaVersion: host.config.ruleset.stateSchemaVersion,
        assetSchemaVersion: host.config.ruleset.assetSchemaVersion,
        economyMode: host.config.ruleset.economyMode,
        rules: host.config.ruleset.rules,
        shards: [{ shardId: "main", live: true, roomType: "world:garden" }],
      },
      { keypair: otherKeypair },
      { now, ttlSeconds: 60 },
    );
    const outlives = await fetch(`${base}/portals/issue`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetManifest: shortLived,
        targetShardId: "main",
        playerPubkey: playerKeys.pubkey,
        playerConsentSignature: "00".repeat(64),
        nonce: "outlives-issue",
        issuedAt: now,
        expiresAt: now + 120,
      }),
    });
    assert.equal(outlives.status, 400);
    assert.deepEqual(await outlives.json(), { ok: false, error: "ticket_outlives_target_manifest" });

    // Consent is required; a missing or mismatched consent event is a 400, never a ticket.
    const missingConsent = await fetch(`${base}/portals/issue`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetManifest: gardenManifest,
        targetShardId: "main",
        playerPubkey: playerKeys.pubkey,
        nonce: "missing-consent",
        issuedAt: now,
        expiresAt: now + 120,
      }),
    });
    assert.equal(missingConsent.status, 400);
    assert.deepEqual(await missingConsent.json(), { ok: false, error: "player_consent_required" });

    const wrongJourneyEvent = createPortalConsentEvent(
      { ...consentInput, nonce: "wrong-journey-event-nonce" },
      playerKeys.secretKey,
      { now },
    );
    const mismatchedEvent = await fetch(`${base}/portals/issue`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetManifest: gardenManifest,
        targetShardId: "main",
        playerPubkey: playerKeys.pubkey,
        playerConsentEvent: wrongJourneyEvent,
        nonce: "different-body-nonce",
        issuedAt: now,
        expiresAt: now + 120,
      }),
    });
    assert.equal(mismatchedEvent.status, 400);
    const mismatchedBody = (await mismatchedEvent.json()) as { ok: boolean; error: string; detail?: string };
    assert.equal(mismatchedBody.ok, false);
    assert.equal(mismatchedBody.error, "invalid_portal_request");
    assert.match(mismatchedBody.detail ?? "", /portal_consent_wrong_field/);

    const tamperedEvent = { ...wrongJourneyEvent, content: wrongJourneyEvent.content.replace("garden", "plaza") };
    const invalidEvent = await fetch(`${base}/portals/issue`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetManifest: gardenManifest,
        targetShardId: "main",
        playerPubkey: playerKeys.pubkey,
        playerConsentEvent: tamperedEvent,
        nonce: "wrong-journey-event-nonce",
        issuedAt: now,
        expiresAt: now + 120,
      }),
    });
    assert.equal(invalidEvent.status, 400);
    const invalidEventBody = (await invalidEvent.json()) as { ok: boolean; error: string; detail?: string };
    assert.equal(invalidEventBody.ok, false);
    assert.equal(invalidEventBody.error, "invalid_portal_request");
    assert.match(invalidEventBody.detail ?? "", /portal_consent_bad_signature/);
  } finally {
    await gardenClient?.room.leave().catch(() => undefined);
    await a?.room.leave().catch(() => undefined);
    await b?.room.leave().catch(() => undefined);
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});
