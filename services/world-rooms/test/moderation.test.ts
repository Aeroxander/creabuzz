import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Client, type Room as ClientRoom } from "@colyseus/sdk";
import {
  createPlayerSessionProofEvent,
  generateServerKeypair,
  serverKeypairFromHex,
  type CommandEnvelope,
  type JsonValue,
  type PlayerSessionPurpose,
  type ServerKeypair,
  type SignedWorldManifest,
} from "@creaton/game-framework";
import { resolveHostConfig, type WorldDefinition, type WorldHostConfig } from "@creaton/game-mmorpg";
import { InvalidPubkeyError, ModerationService, normalizeModerationPubkey } from "../src/moderation.js";
import { manifestForWorld, WorldRuntime, type SessionTransport } from "@creaton/game-mmorpg";
import { createWorldHost, type FarmWorldHost } from "./support/farm-host.js";

const RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  interest: { enterRadius: 5, exitRadius: 7, cellSize: 5 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};

const SERVER_ID = "moderation-host";
const ADMIN_TOKEN = "moderation-test-admin-token";
const PLAYER_A_KEYS = serverKeypairFromHex("11".repeat(32));
const PLAYER_B_KEYS = serverKeypairFromHex("22".repeat(32));
const PLAYER_C_KEYS = serverKeypairFromHex("33".repeat(32));
const PLAYER_A = PLAYER_A_KEYS.pubkey;
const PLAYER_B = PLAYER_B_KEYS.pubkey;
const PLAYER_C = PLAYER_C_KEYS.pubkey;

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
      nonce: `moderation-test-auth-${authCounter}`,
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
    commandId: `moderation-cmd-${commandCounter}`,
    playerPubkey,
    worldId: manifest.worldId,
    shardId: manifest.shards[0]!.shardId,
    rulesetHash: manifest.rulesetHash,
    type,
    payload,
    issuedAt: Math.floor(Date.now() / 1000),
  };
}

function hostConfig(
  dataDir: string,
  port: number,
  keypair: ServerKeypair,
  adminToken: string | undefined,
  worlds: WorldDefinition[] = [PLAZA],
): WorldHostConfig {
  return {
    serverId: SERVER_ID,
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair,
    ...(adminToken === undefined ? {} : { adminToken }),
    allowLegacyMove: true,
    ruleset: { gameId: "moderation-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: ["http://localhost:3100", `http://127.0.0.1:${port}`],
    worlds,
  };
}

interface ClientHarness {
  client: Client;
  room: ClientRoom;
  leaves: Array<{ code: number; reason?: string }>;
  events: any[];
  sendCommand: (command: CommandEnvelope) => Promise<any>;
}

async function connect(
  port: number,
  worldId: string,
  keys: ServerKeypair,
  name: string,
  serverId: string,
  auth?: ReturnType<typeof authFor>,
): Promise<ClientHarness> {
  const client = new Client(`http://127.0.0.1:${port}`);
  const room = await client.joinOrCreate(`world:${worldId}`, {
    playerPubkey: keys.pubkey,
    name,
    auth: auth ?? authFor(keys, "join", serverId, worldId),
  });
  const events: any[] = [];
  const results: any[] = [];
  const leaves: Array<{ code: number; reason?: string }> = [];
  room.onMessage("world:event", (payload: any) => events.push(payload));
  room.onMessage("world:command-result", (payload: any) => results.push(payload));
  room.onLeave((code: number, reason?: string) => leaves.push({ code, reason }));
  return {
    client,
    room,
    leaves,
    events,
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

async function adminPost(base: string, route: string, body: unknown, token?: string): Promise<Response> {
  return fetch(`${base}${route}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token === undefined ? {} : { "x-world-admin-token": token }),
    },
    body: JSON.stringify(body),
  });
}

test("moderation service validates, sorts, persists and reverts failed writes", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-moderation-service-"));
  try {
    const service = new ModerationService(dir);
    await service.load();
    assert.deepEqual(service.snapshot(), { banned: [], muted: [] });
    assert.equal(service.isBanned(PLAYER_A), false);
    assert.equal(service.isMuted(PLAYER_A), false);

    // Boundary validation: lowercase hex only after trim/lowercase normalization.
    assert.throws(() => normalizeModerationPubkey("not-a-pubkey"), InvalidPubkeyError);
    assert.equal(normalizeModerationPubkey(`  ${PLAYER_A.toUpperCase()}  `), PLAYER_A);
    await assert.rejects(service.ban("not-a-pubkey"), InvalidPubkeyError);
    await assert.rejects(service.mute("not-a-pubkey"), InvalidPubkeyError);
    assert.equal(service.isBanned("not-a-pubkey"), false);
    assert.equal(service.isMuted("not-a-pubkey"), false);

    // Sorted, deduped state; uppercase input is stored lowercase.
    await service.ban(PLAYER_B);
    await service.ban(PLAYER_A.toUpperCase());
    await service.mute(PLAYER_A);
    await service.mute(PLAYER_A);
    assert.deepEqual(service.snapshot(), { banned: [PLAYER_A, PLAYER_B].sort(), muted: [PLAYER_A] });
    assert.equal(service.isBanned(PLAYER_A), true);
    assert.equal(service.isMuted(PLAYER_A), true);

    const reloaded = new ModerationService(dir);
    await reloaded.load();
    assert.deepEqual(reloaded.snapshot(), { banned: [PLAYER_A, PLAYER_B].sort(), muted: [PLAYER_A] });

    // A failed write must reject and revert the in-memory change instead of claiming success.
    const moderationPath = path.join(dir, "moderation.json");
    await rm(moderationPath);
    await mkdir(moderationPath);
    await assert.rejects(service.ban(PLAYER_C));
    assert.deepEqual(service.snapshot(), { banned: [PLAYER_A, PLAYER_B].sort(), muted: [PLAYER_A] });
    await service.whenIdle();

    // Once the disk is writable again the same mutation succeeds.
    await rm(moderationPath, { recursive: true, force: true });
    await service.ban(PLAYER_C);
    assert.deepEqual(service.snapshot().banned, [PLAYER_A, PLAYER_B, PLAYER_C].sort());
    await service.unban(PLAYER_A);
    await service.unmute(PLAYER_A);
    assert.deepEqual(service.snapshot(), { banned: [PLAYER_B, PLAYER_C].sort(), muted: [] });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("moderation admin endpoints require a configured token and accept header or Bearer auth", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-moderation-auth-"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const host = await createWorldHost(hostConfig(dataDir, port, generateServerKeypair(), ADMIN_TOKEN));
  try {
    await host.listen(port, "127.0.0.1");

    // Missing or wrong tokens are rejected; both supported header forms work.
    assert.equal((await fetch(`${base}/moderation`)).status, 401);
    assert.equal((await fetch(`${base}/moderation`, { headers: { "x-world-admin-token": "wrong" } })).status, 401);
    assert.equal((await fetch(`${base}/moderation`, { headers: { authorization: "Bearer wrong" } })).status, 401);
    const viaHeader = await fetch(`${base}/moderation`, { headers: { "x-world-admin-token": ADMIN_TOKEN } });
    assert.equal(viaHeader.status, 200);
    assert.deepEqual(await viaHeader.json(), { ok: true, banned: [], muted: [] });
    const viaBearer = await fetch(`${base}/moderation`, { headers: { authorization: `Bearer ${ADMIN_TOKEN}` } });
    assert.equal(viaBearer.status, 200);
    assert.deepEqual(await viaBearer.json(), { ok: true, banned: [], muted: [] });

    // Every mutating endpoint requires admin auth too.
    for (const route of ["/moderation/ban", "/moderation/unban", "/moderation/mute", "/moderation/unmute", "/moderation/kick"]) {
      const unauth = await adminPost(base, route, { pubkey: PLAYER_A });
      assert.equal(unauth.status, 401, `${route} without a token`);
      const wrong = await adminPost(base, route, { pubkey: PLAYER_A }, "wrong");
      assert.equal(wrong.status, 401, `${route} with a wrong token`);
    }
    assert.deepEqual(await (await fetch(`${base}/moderation`, { headers: { "x-world-admin-token": ADMIN_TOKEN } })).json(), {
      ok: true,
      banned: [],
      muted: [],
    });

    // Invalid or missing pubkeys are 400 invalid_pubkey and persist nothing.
    for (const route of ["/moderation/ban", "/moderation/unban", "/moderation/mute", "/moderation/unmute", "/moderation/kick"]) {
      for (const body of [{ pubkey: "not-a-pubkey" }, { pubkey: PLAYER_A.toUpperCase() + "x" }, {}, { pubkey: 42 }]) {
        const response = await adminPost(base, route, body, ADMIN_TOKEN);
        assert.equal(response.status, 400, `${route} invalid body`);
        assert.deepEqual(await response.json(), { ok: false, error: "invalid_pubkey" });
      }
    }
    assert.deepEqual(await (await fetch(`${base}/moderation`, { headers: { "x-world-admin-token": ADMIN_TOKEN } })).json(), {
      ok: true,
      banned: [],
      muted: [],
    });

    // Uppercase input is accepted and normalized to lowercase.
    const mute = await adminPost(base, "/moderation/mute", { pubkey: PLAYER_A.toUpperCase() }, ADMIN_TOKEN);
    assert.equal(mute.status, 200);
    assert.deepEqual(await mute.json(), { ok: true, muted: [PLAYER_A] });
    const unmute = await adminPost(base, "/moderation/unmute", { pubkey: ` ${PLAYER_A} ` }, ADMIN_TOKEN);
    assert.equal(unmute.status, 200);
    assert.deepEqual(await unmute.json(), { ok: true, muted: [] });
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("moderation admin endpoints stay closed when no admin token is configured", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-moderation-open-"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const host = await createWorldHost(hostConfig(dataDir, port, generateServerKeypair(), undefined));
  try {
    await host.listen(port, "127.0.0.1");
    const get = await fetch(`${base}/moderation`);
    assert.equal(get.status, 403);
    assert.deepEqual(await get.json(), { ok: false, error: "admin_not_configured" });
    for (const route of ["/moderation/ban", "/moderation/unban", "/moderation/mute", "/moderation/unmute", "/moderation/kick"]) {
      const noToken = await adminPost(base, route, { pubkey: PLAYER_A });
      assert.equal(noToken.status, 403, `${route} without configured admin token`);
      const anyToken = await adminPost(base, route, { pubkey: PLAYER_A }, "any-token");
      assert.equal(anyToken.status, 403, `${route} with arbitrary token`);
    }
    // Nothing was persisted by the refused calls.
    await assert.rejects(readFile(path.join(dataDir, "moderation.json"), "utf8"));
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("host mute blocks chat and emotes on every world but leaves movement allowed", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-moderation-mute-"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const host = await createWorldHost(hostConfig(dataDir, port, generateServerKeypair(), ADMIN_TOKEN, [PLAZA, GARDEN]));
  let aPlaza: ClientHarness | undefined;
  let aGarden: ClientHarness | undefined;
  let bPlaza: ClientHarness | undefined;
  try {
    await host.listen(port, "127.0.0.1");
    aPlaza = await connect(port, "plaza", PLAYER_A_KEYS, "Ada", host.serverId);
    bPlaza = await connect(port, "plaza", PLAYER_B_KEYS, "Bob", host.serverId);
    aGarden = await connect(port, "garden", PLAYER_A_KEYS, "Ada", host.serverId);
    const plazaManifest = host.manifests.get("plaza")!;
    const gardenManifest = host.manifests.get("garden")!;

    // Baseline: chat is broadcast before the mute.
    const beforeChat = await aPlaza.sendCommand(commandFor(plazaManifest, PLAYER_A, "chat", { text: "before mute" }));
    assert.equal(beforeChat.ok, true);
    await waitFor(() => bPlaza!.events.find((event) => event.type === "chat" && event.data.text === "before mute"), "baseline chat");
    const chatCount = bPlaza.events.filter((event) => event.type === "chat").length;
    const emoteCount = bPlaza.events.filter((event) => event.type === "emote").length;

    const muteResponse = await adminPost(base, "/moderation/mute", { pubkey: PLAYER_A }, ADMIN_TOKEN);
    assert.equal(muteResponse.status, 200);
    assert.deepEqual(await muteResponse.json(), { ok: true, muted: [PLAYER_A] });
    const moderation = (await (await fetch(`${base}/moderation`, { headers: { "x-world-admin-token": ADMIN_TOKEN } })).json()) as any;
    assert.deepEqual(moderation, { ok: true, banned: [], muted: [PLAYER_A] });

    // Muted chat and emote are rejected with code muted and never broadcast.
    const mutedChat = await aPlaza.sendCommand(commandFor(plazaManifest, PLAYER_A, "chat", { text: "while muted" }));
    assert.equal(mutedChat.ok, false);
    assert.equal(mutedChat.code, "muted");
    assert.equal(mutedChat.error, "You are muted by a host moderator.");
    const mutedEmote = await aPlaza.sendCommand(commandFor(plazaManifest, PLAYER_A, "emote", { emote: "wave" }));
    assert.equal(mutedEmote.ok, false);
    assert.equal(mutedEmote.code, "muted");
    assert.equal(mutedEmote.error, "You are muted by a host moderator.");
    // The mute is host-wide, not per world.
    const mutedGardenChat = await aGarden.sendCommand(commandFor(gardenManifest, PLAYER_A, "chat", { text: "garden while muted" }));
    assert.equal(mutedGardenChat.ok, false);
    assert.equal(mutedGardenChat.code, "muted");

    // Movement still works, and the muted player has not been disconnected.
    const moved = await aPlaza.sendCommand(commandFor(plazaManifest, PLAYER_A, "move", { x: 3, z: 0 }));
    assert.equal(moved.ok, true);
    const gardenMoved = await aGarden.sendCommand(commandFor(gardenManifest, PLAYER_A, "move", { x: 2, z: 0 }));
    assert.equal(gardenMoved.ok, true);

    // Give any (incorrect) broadcast a chance to arrive, then confirm none did.
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(bPlaza.events.filter((event) => event.type === "chat").length, chatCount);
    assert.equal(bPlaza.events.filter((event) => event.type === "emote").length, emoteCount);

    // Unmute restores both social actions.
    const unmuteResponse = await adminPost(base, "/moderation/unmute", { pubkey: PLAYER_A }, ADMIN_TOKEN);
    assert.equal(unmuteResponse.status, 200);
    assert.deepEqual(await unmuteResponse.json(), { ok: true, muted: [] });
    const afterChat = await aPlaza.sendCommand(commandFor(plazaManifest, PLAYER_A, "chat", { text: "after unmute" }));
    assert.equal(afterChat.ok, true);
    const afterEmote = await aPlaza.sendCommand(commandFor(plazaManifest, PLAYER_A, "emote", { emote: "sparkle" }));
    assert.equal(afterEmote.ok, true);
    await waitFor(() => bPlaza!.events.find((event) => event.type === "chat" && event.data.text === "after unmute"), "post-unmute chat");
    await waitFor(() => bPlaza!.events.find((event) => event.type === "emote" && event.data.emote === "sparkle"), "post-unmute emote");
  } finally {
    await aGarden?.room.leave().catch(() => undefined);
    await bPlaza?.room.leave().catch(() => undefined);
    await aPlaza?.room.leave().catch(() => undefined);
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("host ban kicks active sessions across worlds, blocks joins before auth, and unban restores access", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-moderation-ban-"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const host = await createWorldHost(hostConfig(dataDir, port, generateServerKeypair(), ADMIN_TOKEN, [PLAZA, GARDEN]));
  let aPlaza: ClientHarness | undefined;
  let aGarden: ClientHarness | undefined;
  let rejoined: ClientHarness | undefined;
  try {
    await host.listen(port, "127.0.0.1");
    aPlaza = await connect(port, "plaza", PLAYER_A_KEYS, "Ada", host.serverId);
    aGarden = await connect(port, "garden", PLAYER_A_KEYS, "Ada", host.serverId);

    // Ban persists first, then disconnects the player wherever they are connected.
    const banResponse = await adminPost(base, "/moderation/ban", { pubkey: PLAYER_A }, ADMIN_TOKEN);
    assert.equal(banResponse.status, 200);
    assert.deepEqual(await banResponse.json(), { ok: true, banned: [PLAYER_A] });
    await waitFor(() => (aPlaza!.leaves.length > 0 && aGarden!.leaves.length > 0 ? true : undefined), "ban leave events");
    assert.deepEqual(aPlaza.leaves[0], { code: 4001, reason: "banned" });
    assert.deepEqual(aGarden.leaves[0], { code: 4001, reason: "banned" });
    // Normal onLeave cleanup removed both sessions.
    await waitFor(
      () =>
        !host.runtimes.get("plaza")!.activePubkeys.includes(PLAYER_A) &&
        !host.runtimes.get("garden")!.activePubkeys.includes(PLAYER_A)
          ? true
          : undefined,
      "server-side ban cleanup",
    );

    // A banned pubkey is refused before auth even when no proof is supplied...
    const withoutAuth = new Client(base);
    await assert.rejects(() => withoutAuth.joinOrCreate("world:plaza", { playerPubkey: PLAYER_A, name: "Banned" }), /banned/);

    // ...and when a valid proof is supplied it is not consumed by the refused join.
    const unspentProof = authFor(PLAYER_A_KEYS, "join", host.serverId, "plaza");
    const withProof = new Client(base);
    await assert.rejects(
      () => withProof.joinOrCreate("world:plaza", { playerPubkey: PLAYER_A, name: "Banned", auth: unspentProof }),
      /banned/,
    );

    // Unban removes the ban; the same proof from the refused join can still be used.
    const unbanResponse = await adminPost(base, "/moderation/unban", { pubkey: PLAYER_A }, ADMIN_TOKEN);
    assert.equal(unbanResponse.status, 200);
    assert.deepEqual(await unbanResponse.json(), { ok: true, banned: [] });
    rejoined = await connect(port, "plaza", PLAYER_A_KEYS, "Ada", host.serverId, unspentProof);
    const chat = await rejoined.sendCommand(commandFor(host.manifests.get("plaza")!, PLAYER_A, "chat", { text: "back again" }));
    assert.equal(chat.ok, true);
  } finally {
    await rejoined?.room.leave().catch(() => undefined);
    await aGarden?.room.leave().catch(() => undefined);
    await aPlaza?.room.leave().catch(() => undefined);
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("host kick disconnects without banning and lets the player rejoin", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-moderation-kick-"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const host = await createWorldHost(hostConfig(dataDir, port, generateServerKeypair(), ADMIN_TOKEN, [PLAZA, GARDEN]));
  let aPlaza: ClientHarness | undefined;
  let aGarden: ClientHarness | undefined;
  let rejoined: ClientHarness | undefined;
  try {
    await host.listen(port, "127.0.0.1");
    aPlaza = await connect(port, "plaza", PLAYER_A_KEYS, "Ada", host.serverId);
    aGarden = await connect(port, "garden", PLAYER_A_KEYS, "Ada", host.serverId);

    const kickResponse = await adminPost(base, "/moderation/kick", { pubkey: PLAYER_A }, ADMIN_TOKEN);
    assert.equal(kickResponse.status, 200);
    assert.deepEqual(await kickResponse.json(), { ok: true, kicked: 2 });
    await waitFor(() => (aPlaza!.leaves.length > 0 && aGarden!.leaves.length > 0 ? true : undefined), "kick leave events");
    assert.deepEqual(aPlaza.leaves[0], { code: 4001, reason: "kicked" });
    assert.deepEqual(aGarden.leaves[0], { code: 4001, reason: "kicked" });
    await waitFor(
      () =>
        !host.runtimes.get("plaza")!.activePubkeys.includes(PLAYER_A) &&
        !host.runtimes.get("garden")!.activePubkeys.includes(PLAYER_A)
          ? true
          : undefined,
      "server-side kick cleanup",
    );

    // Kick persists no ban and no mute.
    const moderation = (await (await fetch(`${base}/moderation`, { headers: { "x-world-admin-token": ADMIN_TOKEN } })).json()) as any;
    assert.deepEqual(moderation, { ok: true, banned: [], muted: [] });

    // Kicking an absent player reports zero.
    const noSession = await adminPost(base, "/moderation/kick", { pubkey: PLAYER_A }, ADMIN_TOKEN);
    assert.equal(noSession.status, 200);
    assert.deepEqual(await noSession.json(), { ok: true, kicked: 0 });

    // A kicked player can rejoin with a fresh proof.
    rejoined = await connect(port, "plaza", PLAYER_A_KEYS, "Ada", host.serverId);
    const chat = await rejoined.sendCommand(commandFor(host.manifests.get("plaza")!, PLAYER_A, "chat", { text: "rejoined" }));
    assert.equal(chat.ok, true);
  } finally {
    await rejoined?.room.leave().catch(() => undefined);
    await aGarden?.room.leave().catch(() => undefined);
    await aPlaza?.room.leave().catch(() => undefined);
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("bans and mutes survive host shutdown and reload with the same data directory", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-moderation-restart-"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const keypair = generateServerKeypair();
  let host: FarmWorldHost | undefined = await createWorldHost(hostConfig(dataDir, port, keypair, ADMIN_TOKEN));
  let a: ClientHarness | undefined;
  let b: ClientHarness | undefined;
  try {
    await host.listen(port, "127.0.0.1");
    const mute = await adminPost(base, "/moderation/mute", { pubkey: PLAYER_A }, ADMIN_TOKEN);
    assert.equal(mute.status, 200);
    const ban = await adminPost(base, "/moderation/ban", { pubkey: PLAYER_B }, ADMIN_TOKEN);
    assert.equal(ban.status, 200);
    assert.deepEqual(await ban.json(), { ok: true, banned: [PLAYER_B] });
    // The moderation file lives under dataDir and contains both lists.
    const stored = JSON.parse(await readFile(path.join(dataDir, "moderation.json"), "utf8")) as any;
    assert.deepEqual(stored, { banned: [PLAYER_B], muted: [PLAYER_A] });

    await host.shutdown();
    host = await createWorldHost(hostConfig(dataDir, port, keypair, ADMIN_TOKEN));
    await host.listen(port, "127.0.0.1");

    const moderation = (await (await fetch(`${base}/moderation`, { headers: { "x-world-admin-token": ADMIN_TOKEN } })).json()) as any;
    assert.deepEqual(moderation, { ok: true, banned: [PLAYER_B], muted: [PLAYER_A] });

    // The persisted ban still blocks joins after restart.
    const bannedClient = new Client(base);
    await assert.rejects(() => bannedClient.joinOrCreate("world:plaza", { playerPubkey: PLAYER_B, name: "Bob" }), /banned/);

    // The persisted mute still blocks chat until an admin unmutes.
    a = await connect(port, "plaza", PLAYER_A_KEYS, "Ada", host.serverId);
    const plazaManifest = host.manifests.get("plaza")!;
    const mutedChat = await a.sendCommand(commandFor(plazaManifest, PLAYER_A, "chat", { text: "still muted" }));
    assert.equal(mutedChat.ok, false);
    assert.equal(mutedChat.code, "muted");
    const unmute = await adminPost(base, "/moderation/unmute", { pubkey: PLAYER_A }, ADMIN_TOKEN);
    assert.equal(unmute.status, 200);
    const unmutedChat = await a.sendCommand(commandFor(plazaManifest, PLAYER_A, "chat", { text: "now free" }));
    assert.equal(unmutedChat.ok, true);

    // Lifting the persisted ban restores join access.
    const unban = await adminPost(base, "/moderation/unban", { pubkey: PLAYER_B }, ADMIN_TOKEN);
    assert.equal(unban.status, 200);
    b = await connect(port, "plaza", PLAYER_B_KEYS, "Bob", host.serverId);
    assert.ok(b.room.sessionId);
  } finally {
    await b?.room.leave().catch(() => undefined);
    await a?.room.leave().catch(() => undefined);
    await host?.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a failed moderation write returns 503, keeps the old state and does not kick", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-moderation-failure-"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const host = await createWorldHost(hostConfig(dataDir, port, generateServerKeypair(), ADMIN_TOKEN));
  let a: ClientHarness | undefined;
  try {
    await host.listen(port, "127.0.0.1");
    a = await connect(port, "plaza", PLAYER_A_KEYS, "Ada", host.serverId);
    // Block the atomic write: moderation.json is a directory, so the rename fails.
    const moderationPath = path.join(dataDir, "moderation.json");
    await mkdir(moderationPath);

    const failedBan = await adminPost(base, "/moderation/ban", { pubkey: PLAYER_A }, ADMIN_TOKEN);
    assert.equal(failedBan.status, 503);
    assert.deepEqual(await failedBan.json(), { ok: false, error: "moderation_not_durable" });

    // The failed ban was reverted, not reported as success, and the active session was not kicked.
    const moderation = (await (await fetch(`${base}/moderation`, { headers: { "x-world-admin-token": ADMIN_TOKEN } })).json()) as any;
    assert.deepEqual(moderation, { ok: true, banned: [], muted: [] });
    assert.equal(a.leaves.length, 0);
    const chat = await a.sendCommand(commandFor(host.manifests.get("plaza")!, PLAYER_A, "chat", { text: "still here" }));
    assert.equal(chat.ok, true);

    // Once storage recovers, the same request succeeds and the ban is enforced.
    await rm(moderationPath, { recursive: true, force: true });
    const retriedBan = await adminPost(base, "/moderation/ban", { pubkey: PLAYER_A }, ADMIN_TOKEN);
    assert.equal(retriedBan.status, 200);
    assert.deepEqual(await retriedBan.json(), { ok: true, banned: [PLAYER_A] });
    await waitFor(() => (a!.leaves[0] ? a!.leaves[0] : undefined), "leave event after recovered ban");
    assert.deepEqual(a.leaves[0], { code: 4001, reason: "banned" });
  } finally {
    await a?.room.leave().catch(() => undefined);
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("runtime kick falls back to removing the session when the transport cannot close", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-moderation-fallback-"));
  const keypair = generateServerKeypair();
  try {
    const config = resolveHostConfig(hostConfig(dir, 4999, keypair, undefined));
    const world = config.worlds[0]!;
    const manifest = manifestForWorld(config, world);
    const runtime = await WorldRuntime.create({ world, config, manifest });
    try {
      const messages: unknown[] = [];
      const transport: SessionTransport = { send: (_type, payload) => messages.push(payload) };
      const joined = await runtime.joinSession("fallback-session", transport, {
        pubkey: PLAYER_A,
        name: "Ada",
        auth: authFor(PLAYER_A_KEYS, "join", config.serverId, world.worldId),
      });
      assert.equal(joined.ok, true);
      // Kick normalizes its pubkey argument like the HTTP boundary does.
      assert.equal(runtime.kick(PLAYER_A.toUpperCase(), "kicked"), true);
      assert.equal(runtime.kick(PLAYER_A, "kicked"), false);
      await waitFor(() => (runtime.activePubkeys.includes(PLAYER_A) ? undefined : true), "fallback session removal");
      assert.equal(runtime.playerCount, 0);
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runtime accepts an optional moderation dependency for direct joins", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-moderation-runtime-"));
  const keypair = generateServerKeypair();
  try {
    // Without a moderation dependency, a banned service does not affect direct runtime use.
    const moderation = new ModerationService(dir);
    await moderation.load();
    await moderation.ban(PLAYER_A);
    // Separate data dirs because each world shard takes a single-writer lock.
    const plainConfig = resolveHostConfig(hostConfig(path.join(dir, "plain"), 4999, keypair, undefined));
    const guardedConfig = resolveHostConfig(hostConfig(path.join(dir, "guarded"), 4999, keypair, undefined));
    const plainWorld = plainConfig.worlds[0]!;
    const guardedWorld = guardedConfig.worlds[0]!;
    const plain = await WorldRuntime.create({
      world: plainWorld,
      config: plainConfig,
      manifest: manifestForWorld(plainConfig, plainWorld),
    });
    const guarded = await WorldRuntime.create({
      world: guardedWorld,
      config: guardedConfig,
      manifest: manifestForWorld(guardedConfig, guardedWorld),
      moderation,
    });
    try {
      const transport: SessionTransport = { send: () => undefined };
      const plainJoin = await plain.joinSession("plain", transport, {
        pubkey: PLAYER_A,
        auth: authFor(PLAYER_A_KEYS, "join", plainConfig.serverId, plainWorld.worldId),
      });
      assert.equal(plainJoin.ok, true);
      // With the service passed, the same banned key is refused before auth consumption.
      const guardedJoin = await guarded.joinSession("guarded", transport, { pubkey: PLAYER_A });
      assert.deepEqual(guardedJoin, { ok: false, reason: "banned" });
      assert.equal(guarded.playerCount, 0);
    } finally {
      await plain.dispose();
      await guarded.dispose();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CORS preflight allows the admin token header used by browser moderation clients", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-moderation-cors-"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const origin = "http://localhost:3100";
  const host = await createWorldHost(hostConfig(dataDir, port, generateServerKeypair(), ADMIN_TOKEN));
  try {
    await host.listen(port, "127.0.0.1");
    const preflight = await fetch(`${base}/reports?status=open`, {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": "GET",
        "access-control-request-headers": "x-world-admin-token",
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
    const allowed = (preflight.headers.get("access-control-allow-headers") ?? "").toLowerCase();
    assert.ok(
      allowed.split(",").map((header) => header.trim()).includes("x-world-admin-token"),
      `preflight must allow X-World-Admin-Token, got: ${allowed}`,
    );
    // The real admin request still works from that origin and advertises the same allowlist.
    const reports = await fetch(`${base}/reports?status=open`, {
      headers: { origin, "x-world-admin-token": ADMIN_TOKEN },
    });
    assert.equal(reports.status, 200);
    assert.equal(reports.headers.get("access-control-allow-origin"), origin);
    assert.ok((reports.headers.get("access-control-allow-headers") ?? "").toLowerCase().includes("x-world-admin-token"));
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});
