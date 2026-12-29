import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { Client, type Room as ClientRoom } from "@colyseus/sdk";
import {
  createPlayerSessionProofEvent,
  createPortalConsentEvent,
  createPortalTicket,
  generateServerKeypair,
  signPortalConsent,
  verifyExportEnvelope,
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
import { resolveHostConfig } from "@creaton/game-mmorpg";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(HERE, "../src/cli.ts");
const RULES: JsonValue = {
  tickRateHz: 10,
  movement: { speedUnitsPerSecond: 6, boundsHalfExtent: 24 },
  interest: { enterRadius: 12, exitRadius: 16, cellSize: 8 },
  chat: { maxLength: 240, minIntervalMs: 0 },
  maxPlayers: 8,
};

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

async function waitFor<T>(probe: () => T | undefined, what: string, timeoutMs = 6000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = probe();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
}

class ChildHost {
  readonly child: ChildProcess;
  logs = "";
  constructor(configPath: string, port: number) {
    this.child = spawn(
      process.execPath,
      ["--import", "tsx", CLI, "--adapter", "@creaton/game-mmorpg/host-adapter", "--config", configPath, "--port", String(port)],
      {
        cwd: path.resolve(HERE, ".."),
        env: { ...process.env, NODE_ENV: "test" },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const append = (chunk: Buffer) => {
      this.logs = `${this.logs}${chunk.toString("utf8")}`.slice(-12_000);
    };
    this.child.stdout?.on("data", append);
    this.child.stderr?.on("data", append);
  }
  async waitForHealth(url: string, timeoutMs = 15_000): Promise<any> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (this.child.exitCode !== null) throw new Error(`host exited early (${this.child.exitCode}):\n${this.logs}`);
      try {
        const response = await fetch(`${url}/health`);
        if (response.ok) {
          const payload = (await response.json()) as any;
          if (payload.ok) return payload;
        }
      } catch {
        // still starting
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`host did not become healthy:\n${this.logs}`);
  }
  async stop(): Promise<void> {
    if (this.child.exitCode !== null) return;
    this.child.kill("SIGTERM");
    const exited = await Promise.race([
      once(this.child, "exit").then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5000)),
    ]);
    if (!exited && this.child.exitCode === null) {
      this.child.kill("SIGKILL");
      await once(this.child, "exit").catch(() => undefined);
    }
  }
}

let commandCounter = 0;
let authCounter = 0;

/** Fresh single-use player session proof for one host operation. */
function authFor(keys: ServerKeypair, purpose: PlayerSessionPurpose, serverId: string, worldId: string, shardId = "main") {
  const now = Math.floor(Date.now() / 1000);
  authCounter += 1;
  return createPlayerSessionProofEvent(
    {
      purpose,
      playerPubkey: keys.pubkey,
      serverId,
      worldId,
      shardId,
      nonce: `federation-auth-${authCounter}`,
      issuedAt: now,
      expiresAt: now + 120,
    },
    keys.secretKey,
    { now },
  );
}

function commandFor(manifest: SignedWorldManifest, playerPubkey: string, type: string, payload: JsonValue): CommandEnvelope {
  commandCounter += 1;
  return {
    protocolVersion: "creaton-game-world/0.1",
    commandId: `federation-cmd-${commandCounter}`,
    playerPubkey,
    worldId: manifest.worldId,
    shardId: manifest.shards[0]!.shardId,
    rulesetHash: manifest.rulesetHash,
    type,
    payload,
    issuedAt: Math.floor(Date.now() / 1000),
  };
}

test("two independent hosts federate: consent portal, rule mismatch refusal, soft export/import and claims stay local", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-federation-"));
  const dirA = path.join(dir, "host-a");
  const dirB = path.join(dir, "host-b");
  await mkdir(dirA, { recursive: true });
  await mkdir(dirB, { recursive: true });
  const portA = await freePort();
  const portB = await freePort();
  const keyA = generateServerKeypair();
  await writeFile(path.join(dirA, "server.key"), `${Buffer.from(keyA.secretKey).toString("hex")}\n`, { mode: 0o600 });
  const urlA = `http://127.0.0.1:${portA}`;
  const urlB = `http://127.0.0.1:${portB}`;
  const ruleset = { gameId: "federation-proof", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES };
  const configA = {
    serverId: "host-a",
    url: urlA,
    dataDir: dirA,
    ruleset,
    origins: ["http://localhost:3100"],
    // Directory-only discovery of B; A does not trust B for incoming portals.
    directoryPeerUrls: [`${urlB}/.well-known/creaton-worlds/garden.json`],
    worlds: [{ worldId: "plaza", name: "Federation Plaza", kind: "plaza", playerCapacity: 8 }],
  };
  const configB = {
    serverId: "host-b",
    url: urlB,
    dataDir: dirB,
    ruleset,
    origins: ["http://localhost:3100"],
    worlds: [
      {
        worldId: "garden",
        name: "Federation Garden",
        kind: "garden",
        playerCapacity: 8,
        garden: { growSeconds: 0, plots: [{ plotId: "plot-1", x: 2, z: 0, width: 2, depth: 2 }] },
      },
    ],
    trustedSourceUrls: [`${urlA}/.well-known/creaton-worlds/plaza.json`],
  };
  const configPathA = path.join(dir, "host-a.json");
  const configPathB = path.join(dir, "host-b.json");
  await writeFile(configPathA, JSON.stringify(configA), "utf8");
  await writeFile(configPathB, JSON.stringify(configB), "utf8");

  let hostA: ChildHost | undefined;
  let hostB: ChildHost | undefined;
  let roomA: ClientRoom | undefined;
  let roomB: ClientRoom | undefined;
  try {
    hostA = new ChildHost(configPathA, portA);
    await hostA.waitForHealth(urlA);
    hostB = new ChildHost(configPathB, portB);
    await hostB.waitForHealth(urlB);

    const manifestA = (await (await fetch(`${urlA}/.well-known/creaton-worlds/plaza.json`)).json()) as SignedWorldManifest;
    const manifestB = (await (await fetch(`${urlB}/.well-known/creaton-worlds/garden.json`)).json()) as SignedWorldManifest;
    assert.equal(manifestA.serverId, "host-a");
    assert.equal(manifestB.serverId, "host-b");
    assert.notEqual(manifestA.serverPubkey, manifestB.serverPubkey);
    assert.equal(manifestA.rulesetHash, manifestB.rulesetHash);
    assert.equal(verifyManifest(manifestA, { now: Math.floor(Date.now() / 1000), expectedServerPubkey: keyA.pubkey }).ok, true);
    assert.equal(verifyManifest(manifestB, { now: Math.floor(Date.now() / 1000) }).ok, true);

    // Player joins host A (Plaza, no claims) so it has portable soft state to export.
    const player = generateServerKeypair();
    const clientA = new Client(urlA);
    roomA = await clientA.joinOrCreate("world:plaza", {
      playerPubkey: player.pubkey,
      name: "Ada",
      auth: authFor(player, "join", "host-a", "plaza", "main"),
    });
    await waitFor(() => true, "joined Plaza");
    await new Promise((resolve) => setTimeout(resolve, 150));

    // Exports require a signed player session proof bound to host A, Plaza and its shard.
    const exportWithoutAuth = await fetch(`${urlA}/exports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ worldId: "plaza", playerPubkey: player.pubkey }),
    });
    assert.equal(exportWithoutAuth.status, 401);
    assert.deepEqual(await exportWithoutAuth.json(), { ok: false, error: "auth_required" });

    const exportResponse = await fetch(`${urlA}/exports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        worldId: "plaza",
        playerPubkey: player.pubkey,
        auth: authFor(player, "export", "host-a", "plaza", "main"),
      }),
    });
    assert.equal(exportResponse.status, 201);
    const exported = (await exportResponse.json()) as { envelope: ExportEnvelope };
    assert.equal(exported.envelope.sourceServerId, "host-a");
    assert.equal(verifyExportEnvelope(exported.envelope, { sourceManifest: manifestA, expectedPlayerPubkey: player.pubkey }).ok, true);

    // Player signs consent; host A co-signs a portal ticket to host B.
    const now = Math.floor(Date.now() / 1000);
    const consentInput = {
      rulesetHash: manifestB.rulesetHash,
      playerPubkey: player.pubkey,
      sourceServerId: manifestA.serverId,
      targetWorldId: manifestB.worldId,
      targetShardId: manifestB.shards[0]!.shardId,
      nonce: "federation-nonce-1",
      exportId: exported.envelope.exportId,
      issuedAt: now,
      expiresAt: now + 120,
    };
    const consent = signPortalConsent(consentInput, player.secretKey);
    const issue = await fetch(`${urlA}/portals/issue`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetManifest: manifestB,
        targetShardId: consentInput.targetShardId,
        playerPubkey: player.pubkey,
        playerConsentSignature: consent,
        nonce: consentInput.nonce,
        exportId: consentInput.exportId,
        issuedAt: now,
        expiresAt: now + 120,
      }),
    });
    assert.equal(issue.status, 201);
    const ticket = ((await issue.json()) as { ticket: PortalTicket }).ticket;
    assert.equal(ticket.sourceServerId, "host-a");
    assert.equal(ticket.sourceServerPubkey, keyA.pubkey);

    // Host B accepts once, only with a proof for the ticket's player; missing auth does not consume the ticket.
    const acceptWithoutAuth = await fetch(`${urlB}/portals/accept`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket }),
    });
    assert.equal(acceptWithoutAuth.status, 401);
    assert.deepEqual(await acceptWithoutAuth.json(), { ok: false, error: "auth_required" });
    const acceptAuth = authFor(player, "portal-accept", "host-b", "garden", "main");
    const accept = await fetch(`${urlB}/portals/accept`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket, auth: acceptAuth }),
    });
    assert.equal(accept.status, 200);
    const accepted = (await accept.json()) as any;
    assert.equal(accepted.ok, true);
    assert.equal(accepted.worldId, "garden");
    assert.equal(accepted.targetServerId, "host-b");
    // A consumed proof is a replay even when the ticket is already used.
    const replayAuth = await fetch(`${urlB}/portals/accept`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket, auth: acceptAuth }),
    });
    assert.equal(replayAuth.status, 403);
    assert.deepEqual(await replayAuth.json(), { ok: false, error: "auth_replayed" });
    // With a fresh proof, the ticket's own persisted nonce ledger refuses the replay.
    const replay = await fetch(`${urlB}/portals/accept`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket, auth: authFor(player, "portal-accept", "host-b", "garden", "main") }),
    });
    assert.equal(replay.status, 400);
    assert.deepEqual(await replay.json(), { ok: false, error: "portal_nonce_replayed" });

    // Event-based consent crosses hosts too: A co-signs the player's kind-27000 consent event, B accepts it.
    const eventConsentInput = { ...consentInput, nonce: "federation-event-nonce-1" };
    const consentEvent = createPortalConsentEvent(eventConsentInput, player.secretKey, { now });
    const eventIssue = await fetch(`${urlA}/portals/issue`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetManifest: manifestB,
        targetShardId: eventConsentInput.targetShardId,
        playerPubkey: player.pubkey,
        playerConsentEvent: consentEvent,
        nonce: eventConsentInput.nonce,
        exportId: eventConsentInput.exportId,
        issuedAt: now,
        expiresAt: now + 120,
      }),
    });
    assert.equal(eventIssue.status, 201);
    const eventTicket = ((await eventIssue.json()) as { ticket: PortalTicket }).ticket;
    assert.equal(eventTicket.playerConsentEvent?.id, consentEvent.id);
    assert.equal(eventTicket.playerConsentSignature, undefined);
    const eventAccept = await fetch(`${urlB}/portals/accept`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ticket: eventTicket,
        auth: authFor(player, "portal-accept", "host-b", "garden", "main"),
      }),
    });
    assert.equal(eventAccept.status, 200);
    assert.equal(((await eventAccept.json()) as any).ok, true);

    // A ticket whose ruleset hash differs from the target is refused, even though its signatures are valid.
    const wrongRulesetTicket = createPortalTicket(
      { ...consentInput, rulesetHash: "f".repeat(64), nonce: "federation-wrong-ruleset", issuedAt: now, expiresAt: now + 120 },
      keyA.secretKey,
      player.secretKey,
    );
    const wrongRuleset = await fetch(`${urlB}/portals/accept`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ticket: wrongRulesetTicket,
        auth: authFor(player, "portal-accept", "host-b", "garden", "main"),
      }),
    });
    assert.equal(wrongRuleset.status, 400);
    assert.deepEqual(await wrongRuleset.json(), { ok: false, error: "portal_ruleset_mismatch" });

    // Source A refuses to co-sign a portal to a target on a different ruleset.
    const otherKey = generateServerKeypair();
    const otherConfig = resolveHostConfig({
      serverId: "host-other",
      url: "http://127.0.0.1:4998",
      dataDir: dir,
      keypair: otherKey,
      ruleset: { gameId: "other-game", engine: "other-engine", engineVersion: "9", rules: { changed: true } },
      worlds: [{ worldId: "garden", name: "Other", kind: "garden" }],
    });
    const otherManifest = createHostManifest(
      {
        serverId: otherConfig.serverId,
        worldId: "garden",
        name: "Other",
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
      { keypair: otherKey },
    );
    const mismatchIssue = await fetch(`${urlA}/portals/issue`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetManifest: otherManifest,
        playerPubkey: player.pubkey,
        playerConsentSignature: "00".repeat(64),
        nonce: "mismatch-issue",
        issuedAt: now,
        expiresAt: now + 120,
      }),
    });
    assert.equal(mismatchIssue.status, 409);
    assert.deepEqual(await mismatchIssue.json(), { ok: false, error: "ruleset_mismatch" });

    // Soft export A → B: new character, replay refusal, no hard/claim data.
    const importWithoutAuth = await fetch(`${urlB}/imports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ worldId: "garden", mode: "new-character", envelope: exported.envelope }),
    });
    assert.equal(importWithoutAuth.status, 401);
    assert.deepEqual(await importWithoutAuth.json(), { ok: false, error: "auth_required" });
    const importResponse = await fetch(`${urlB}/imports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        worldId: "garden",
        mode: "new-character",
        envelope: exported.envelope,
        auth: authFor(player, "import", "host-b", "garden", "main"),
      }),
    });
    assert.equal(importResponse.status, 200);
    const imported = (await importResponse.json()) as any;
    assert.equal(imported.ok, true);
    assert.deepEqual(imported.state, { displayName: "Ada" });
    const replayImport = await fetch(`${urlB}/imports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        worldId: "garden",
        mode: "new-character",
        envelope: exported.envelope,
        auth: authFor(player, "import", "host-b", "garden", "main"),
      }),
    });
    assert.equal(replayImport.status, 400);
    assert.deepEqual(await replayImport.json(), { ok: false, reason: "export_replayed" });

    const exportAgain = await fetch(`${urlA}/exports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        worldId: "plaza",
        playerPubkey: player.pubkey,
        auth: authFor(player, "export", "host-a", "plaza", "main"),
      }),
    });
    const secondEnvelope = ((await exportAgain.json()) as { envelope: ExportEnvelope }).envelope;
    const overwrite = await fetch(`${urlB}/imports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        worldId: "garden",
        mode: "new-character",
        envelope: secondEnvelope,
        auth: authFor(player, "import", "host-b", "garden", "main"),
      }),
    });
    assert.equal(overwrite.status, 400);
    assert.deepEqual(await overwrite.json(), { ok: false, reason: "profile_exists" });

    // The imported soft profile is used when the player joins host B, and B exports it with B's own signature.
    const clientB = new Client(urlB);
    roomB = await clientB.joinOrCreate("world:garden", {
      playerPubkey: player.pubkey,
      name: "ignored new name",
      auth: authFor(player, "join", "host-b", "garden", "main"),
    });
    const events: any[] = [];
    roomB.onMessage("world:event", (payload: any) => events.push(payload));
    await new Promise((resolve) => setTimeout(resolve, 150));
    const chatCommand = commandFor(manifestB, player.pubkey, "chat", { text: "hello across hosts" });
    roomB.send("world:command", chatCommand);
    await waitFor(() => events.find((event) => event.type === "chat" && event.data.text === "hello across hosts"), "B chat event");
    assert.equal(events.find((event) => event.type === "chat" && event.data.text === "hello across hosts").data.name, "Ada");

    const bExportResponse = await fetch(`${urlB}/exports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        worldId: "garden",
        playerPubkey: player.pubkey,
        auth: authFor(player, "export", "host-b", "garden", "main"),
      }),
    });
    assert.equal(bExportResponse.status, 201);
    const bExport = ((await bExportResponse.json()) as { envelope: ExportEnvelope }).envelope;
    assert.equal(bExport.sourceServerId, "host-b");
    assert.equal(verifyExportEnvelope(bExport, { sourceManifest: manifestB, expectedPlayerPubkey: player.pubkey }).ok, true);
    assert.deepEqual(
      bExport.payload.entries.map((entry) => entry.key).sort(),
      ["displayName"],
    );

    // Offers from both hosts parse and point at their own manifests.
    for (const url of [urlA, urlB]) {
      const offers = (await (await fetch(`${url}/offers`)).json()) as any;
      assert.equal(offers.offers.length, 1);
      const parsed = offers.offers[0];
      assert.equal(parsed.kind, 37025);
      assert.equal(parsed.pubkey, url === urlA ? keyA.pubkey : manifestB.serverPubkey);
      assert.ok(parsed.tags.some((tag: string[]) => tag[0] === "t" && tag[1] === "creaton-world-server"));
    }

    // Seed-host directories converge: A learns B through its directory peer URL, B through trust.
    for (const url of [urlA, urlB]) {
      const directory = (await (await fetch(`${url}/directory`)).json()) as any;
      assert.deepEqual(directory.hosts.map((host: any) => host.serverId).sort(), ["host-a", "host-b"]);
      assert.deepEqual(directory.errors, []);
    }
  } finally {
    await roomB?.leave().catch(() => undefined);
    await roomA?.leave().catch(() => undefined);
    await hostB?.stop();
    await hostA?.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
