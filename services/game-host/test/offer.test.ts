import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, test } from "node:test";
import {
  nostrEventIsSigned,
  nostrKeyFromText,
} from "@creaton/core/storage/node-media.ts";
import { hostOfferFromEnv } from "../src/config.js";
import { freePort } from "./helpers.js";
import {
  GAME_HOST_OFFER_KIND,
  GAME_HOST_OFFER_TAG,
  HostOfferPublisher,
  hostOfferEvent,
} from "../src/offer.js";

const KEY = `0x${"11".repeat(32)}`;
const HOST = {
  id: "creator-host-1",
  name: "Sam's spare PC",
  region: "eu-west",
  url: "https://g.example/h/creator-host-1",
  packages: ["*"],
  capacity: 4,
  kind: "community" as const,
};
const cleanups: Array<() => Promise<void>> = [];
after(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

test("a host offer is a signed, replaceable Nostr event with the host terms", () => {
  const event = hostOfferEvent(HOST, nostrKeyFromText(KEY), 1_700_000_000);
  assert.equal(nostrEventIsSigned(event), true);
  assert.equal(event.kind, GAME_HOST_OFFER_KIND);
  assert.equal(event.created_at, 1_700_000_000);
  assert.deepEqual(event.tags, [
    ["d", HOST.id],
    ["t", GAME_HOST_OFFER_TAG],
  ]);
  assert.deepEqual(JSON.parse(event.content), {
    v: 1,
    hostId: HOST.id,
    name: HOST.name,
    region: HOST.region,
    url: HOST.url,
    kind: "community",
    packages: ["*"],
    capacity: 4,
  });
});

test("the publisher posts the signed event to the relay and reports a refusal", async () => {
  let received: unknown = null;
  let status = 200;
  const server = createServer((request, response) => {
    if (request.url === "/events" && request.method === "POST") {
      let raw = "";
      request.on("data", (chunk) => {
        raw += String(chunk);
      });
      request.on("end", () => {
        received = JSON.parse(raw);
        response.writeHead(status, { "content-type": "application/json" });
        response.end("{}");
      });
      return;
    }
    response.writeHead(404).end();
  });
  const port = await freePort();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  );
  const errors: string[] = [];
  const publisher = new HostOfferPublisher({
    relayUrl: `http://127.0.0.1:${port}`,
    host: HOST,
    secretKey: KEY,
    intervalMs: 60_000,
    onError: (message) => errors.push(message),
  });
  assert.equal(await publisher.publish(), true);
  assert.equal(nostrEventIsSigned(received), true);
  assert.equal((received as { kind: number }).kind, GAME_HOST_OFFER_KIND);
  status = 500;
  assert.equal(await publisher.publish(), false);
  assert.match(errors[0] ?? "", /refused \(500\)/);
  publisher.stop();
  status = 200;
  assert.equal(await publisher.publish(), true);
});

test("a bad key or relay URL is refused and offer env is both-or-neither", () => {
  assert.throws(
    () =>
      new HostOfferPublisher({
        relayUrl: "http://127.0.0.1:1",
        host: HOST,
        secretKey: "not-a-key",
      }),
    /Nostr key/,
  );
  assert.throws(
    () =>
      new HostOfferPublisher({
        relayUrl: "not a url",
        host: HOST,
        secretKey: KEY,
      }),
    /relay URL/,
  );
  assert.equal(hostOfferFromEnv({}), null);
  assert.deepEqual(
    hostOfferFromEnv({
      BUZZ_GAME_HOST_NOSTR_RELAY: "https://relay.example/",
      BUZZ_GAME_HOST_NOSTR_KEY: KEY,
    }),
    { relayUrl: "https://relay.example", secretKey: KEY },
  );
  assert.throws(
    () =>
      hostOfferFromEnv({ BUZZ_GAME_HOST_NOSTR_RELAY: "https://relay.example" }),
    /must be set together/,
  );
  assert.throws(
    () => hostOfferFromEnv({ BUZZ_GAME_HOST_NOSTR_KEY: KEY }),
    /must be set together/,
  );
});
