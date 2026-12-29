import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { verifyEvent } from "nostr-tools/pure";
import {
  buildWorldOfferEvent,
  generateServerKeypair,
  sha256Hex,
  verifyWorldOfferEvent,
  type NostrEvent,
} from "@creaton/game-framework";
import { createHostManifest } from "@creaton/game-world-sdk";
import { createWorldHost } from "./support/farm-host.js";

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  return address.port;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

test("host publishes world offers to a relay and discovers relay offers in /directory", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-relay-offers-"));
  const relayEvents: NostrEvent[] = [];
  let eventsPosted = 0;

  const relay = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      try {
        const authorization = request.headers.authorization ?? "";
        if (!authorization.startsWith("Nostr ")) throw new Error("missing Nostr auth");
        const authEvent = JSON.parse(Buffer.from(authorization.slice("Nostr ".length), "base64").toString("utf8")) as NostrEvent;
        if (!verifyEvent(authEvent as never)) throw new Error("bad NIP-98 signature");
        const expectedUrl = `http://${request.headers.host}${request.url ?? ""}`;
        const tags = new Map(authEvent.tags.map((tag) => [tag[0], tag[1]]));
        if (authEvent.kind !== 27235 || tags.get("u") !== expectedUrl || tags.get("method") !== "POST") {
          throw new Error("bad NIP-98 scope");
        }
        if (tags.get("payload") !== sha256Hex(body)) throw new Error("bad NIP-98 payload hash");
        if (request.url === "/events") {
          const event = JSON.parse(body) as NostrEvent;
          if (event.kind !== 37025) throw new Error("unexpected kind");
          const verified = verifyWorldOfferEvent(event, { now: Math.floor(Date.now() / 1000) });
          if (!verified.ok) throw new Error(`invalid world offer: ${verified.reason}`);
          relayEvents.push(event);
          eventsPosted += 1;
          response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ event_id: event.id, accepted: true }));
          return;
        }
        if (request.url === "/query") {
          const filters = JSON.parse(body) as Array<{ kinds?: number[] }>;
          assert.deepEqual(filters[0]?.kinds, [37025]);
          response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(relayEvents));
          return;
        }
        response.writeHead(404).end();
      } catch (error) {
        response.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: error instanceof Error ? error.message : "bad auth" }));
      }
    });
  });
  const relayPort = await listen(relay);
  const relayUrl = `http://127.0.0.1:${relayPort}`;

  // A sibling host's offer already on the relay: the host should discover it through /query without trusting it.
  const peerKey = generateServerKeypair();
  const peerManifest = createHostManifest(
    {
      serverId: "peer-host",
      url: "http://127.0.0.1:4999",
      worldId: "peer-plaza",
      name: "Peer Plaza",
      features: ["portals"],
      gameId: "relay-test",
      engine: "creaton-world-sdk",
      engineVersion: "0.1.0",
      rules: {},
      shards: [{ shardId: "main", live: true, roomType: "world:peer-plaza" }],
    },
    { keypair: peerKey },
  );
  relayEvents.push(buildWorldOfferEvent(peerManifest, "main", peerKey.secretKey));

  const keypair = generateServerKeypair();
  const hostPort = await freePort();
  const host = await createWorldHost({
    serverId: "relay-host",
    url: `http://127.0.0.1:${hostPort}`,
    dataDir,
    keypair,
    ruleset: { gameId: "relay-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: {} },
    origins: ["http://localhost:3100"],
    worlds: [{ worldId: "plaza", name: "Relay Plaza", kind: "plaza", playerCapacity: 8 }],
    offerRelayUrls: [relayUrl],
    directoryRelayUrls: [relayUrl],
  });
  try {
    await host.listen(hostPort, "127.0.0.1");

    const published = await host.publishOffers();
    assert.equal(published.errors.length, 0);
    assert.equal(published.published, 1);
    assert.equal(eventsPosted, 1);
    assert.equal(relayEvents.filter((event) => event.pubkey === keypair.pubkey).length, 1);

    // Our own /directory finds the peer offer through the relay query and keeps our own manifest too.
    const directoryPayload = (await (await fetch(`http://127.0.0.1:${hostPort}/directory`)).json()) as {
      hosts: Array<{ serverId: string; manifests: Array<{ worldId: string }> }>;
      errors: Array<{ url: string; error: string }>;
    };
    assert.deepEqual(directoryPayload.errors, []);
    assert.deepEqual(directoryPayload.hosts.map((entry) => entry.serverId).sort(), ["peer-host", "relay-host"]);
    const peer = directoryPayload.hosts.find((entry) => entry.serverId === "peer-host");
    assert.deepEqual(peer?.manifests.map((manifest) => manifest.worldId), ["peer-plaza"]);
  } finally {
    await host.shutdown();
    await new Promise<void>((resolve) => relay.close(() => resolve()));
    await rm(dataDir, { recursive: true, force: true });
  }
});
