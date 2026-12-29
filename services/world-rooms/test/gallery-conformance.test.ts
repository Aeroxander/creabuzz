import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { finalizeEvent } from "nostr-tools/pure";
import {
  generateServerKeypair,
  serverKeypairFromHex,
  type NostrEvent,
  type ServerKeypair,
  type UnsignedNostrEvent,
} from "@creaton/game-framework";
import {
  WorldConnection,
  discoverWorlds,
  type BaseWorldInfo,
  type NostrSigner,
} from "@creaton/game-client";
import { worldHostAdapter as galleryHostAdapter } from "@creaton/game-gallery/host-adapter";
import { createWorldHost } from "../src/server.js";

/**
 * The genericity proof at the composition layer: the generic world-rooms host
 * runs a non-farm genre through its adapter, the browser world SDK discovers
 * and joins it, a command persists a tag, and a fresh host process reopens the
 * same shard and serves it again. No farm type, world or vocabulary is involved.
 */

const GALLERY_WORLD = { worldId: "gallery", name: "The Tag Wall", kind: "gallery" as const };
const PLAYER_KEYS = serverKeypairFromHex("44".repeat(32));

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function testSigner(): NostrSigner {
  return {
    getPublicKey: () => PLAYER_KEYS.pubkey,
    // The SDK passes a complete NIP-01 event template (kind, created_at, tags, content).
    signEvent: (template: UnsignedNostrEvent) =>
      finalizeEvent(template, PLAYER_KEYS.secretKey) as NostrEvent,
  };
}

function nextInterest(
  connection: WorldConnection,
  predicate: (payload: { self: { pubkey: string; name: string }; tags: unknown[] }) => boolean,
  label: string,
): Promise<{ self: { pubkey: string; name: string }; tags: Array<{ text: string; authorName: string }> }> {
  return new Promise((resolve, reject) => {
    let off: (() => void) | undefined;
    const timer = setTimeout(() => {
      off?.();
      reject(new Error(`timed out waiting for ${label}`));
    }, 8_000);
    off = connection.onInterest((payload) => {
      const parsed = payload as {
        self: { pubkey: string; name: string };
        tags: Array<{ text: string; authorName: string }>;
      };
      if (!parsed?.self || !Array.isArray(parsed.tags) || !predicate(parsed)) return;
      clearTimeout(timer);
      off?.();
      resolve(parsed);
    });
  });
}

async function commandResult(connection: WorldConnection, label: string): Promise<{ ok: boolean }> {
  return new Promise((resolve, reject) => {
    let off: (() => void) | undefined;
    const timer = setTimeout(() => {
      off?.();
      reject(new Error(`timed out waiting for ${label}`));
    }, 8_000);
    off = connection.onCommandResult((result) => {
      clearTimeout(timer);
      off?.();
      resolve(result as { ok: boolean });
    });
  });
}

async function startGalleryHost(
  dataDir: string,
  keypair: ServerKeypair,
  serverId: string,
): Promise<{ hostUrl: string; stop: () => Promise<void> }> {
  const port = await freePort();
  const hostUrl = `http://127.0.0.1:${port}`;
  const host = await createWorldHost(galleryHostAdapter, {
    serverId,
    url: hostUrl,
    dataDir,
    keypair,
    origins: ["http://localhost:3100", "http://127.0.0.1:3100"],
    worlds: [GALLERY_WORLD],
  });
  await host.listen(port, "127.0.0.1");
  return {
    hostUrl,
    stop: async () => {
      await host.shutdown();
    },
  };
}

test("generic host + browser SDK runs a gallery world and persists across restart", async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-gallery-host-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const hostKeypair = generateServerKeypair();
  const serverId = "gallery-conformance";
  const created: Array<() => Promise<void>> = [];
  t.after(async () => {
    for (const stop of created.reverse()) await stop().catch(() => undefined);
  });

  const first = await startGalleryHost(dataDir, hostKeypair, serverId);
  created.push(first.stop);

  const discovered = await discoverWorlds<BaseWorldInfo>(first.hostUrl);
  assert.equal(discovered.serverId, serverId);
  assert.deepEqual(
    discovered.worlds.map((world) => [world.worldId, world.kind]),
    [["gallery", "gallery"]],
  );
  const world = discovered.worlds[0]!;
  assert.equal(world.manifestVerified, true);

  const connection = new WorldConnection({
    hostUrl: first.hostUrl,
    serverId: discovered.serverId!,
    worldId: world.worldId,
    shardId: world.shardId,
    rulesetHash: world.rulesetHash,
    roomType: world.roomType,
    playerPubkey: PLAYER_KEYS.pubkey,
    signer: testSigner(),
  });
  created.push(async () => {
    await connection.leave();
  });

  const joined = nextInterest(connection, (payload) => payload.self.pubkey === PLAYER_KEYS.pubkey, "join interest");
  await connection.connect();
  const initial = await joined;
  assert.equal(initial.tags.length, 0);
  assert.equal(initial.self.name, `Traveler ${PLAYER_KEYS.pubkey.slice(0, 6)}`);

  const posted = commandResult(connection, "postTag result");
  const tagged = nextInterest(connection, (payload) => payload.tags.length === 1, "tagged interest");
  connection.sendCommand("postTag", { text: "A quiet line for the next visitor." });
  assert.equal((await posted).ok, true);
  const afterPost = await tagged;
  assert.equal(afterPost.tags[0]?.text, "A quiet line for the next visitor.");
  assert.equal(afterPost.tags[0]?.authorName, `Traveler ${PLAYER_KEYS.pubkey.slice(0, 6)}`);

  await connection.leave();
  await first.stop();
  created.length = 0;

  // A brand-new host process over the same data directory: the wall and its author name are still there.
  const second = await startGalleryHost(dataDir, hostKeypair, serverId);
  created.push(second.stop);
  const discoveredAgain = await discoverWorlds<BaseWorldInfo>(second.hostUrl);
  const worldAgain = discoveredAgain.worlds[0]!;
  const reopened = new WorldConnection({
    hostUrl: second.hostUrl,
    serverId: discoveredAgain.serverId!,
    worldId: worldAgain.worldId,
    shardId: worldAgain.shardId,
    rulesetHash: worldAgain.rulesetHash,
    roomType: worldAgain.roomType,
    playerPubkey: PLAYER_KEYS.pubkey,
    signer: testSigner(),
  });
  created.push(async () => {
    await reopened.leave();
  });
  const persisted = nextInterest(reopened, (payload) => payload.tags.length === 1, "persisted tag");
  await reopened.connect();
  const afterRestart = await persisted;
  assert.equal(afterRestart.tags[0]?.text, "A quiet line for the next visitor.");
  assert.equal(afterRestart.tags[0]?.authorName, `Traveler ${PLAYER_KEYS.pubkey.slice(0, 6)}`);
});
