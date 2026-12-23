import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, test } from "node:test";
import {
  matchPublicKeyFromSeed,
  signMatchTicket,
} from "@creaton/core/play/match-ticket.ts";
import { signMatchReceipt } from "@creaton/core/play/match-receipt.ts";
import {
  nostrEventIsSigned,
  nostrKeyFromText,
} from "@creaton/core/storage/node-media.ts";
import { hostConfigFromEnv } from "../src/config.js";
import { freePort } from "./helpers.js";
import {
  GAME_MATCH_RECEIPT_KIND,
  GAME_MATCH_RECEIPT_TAG,
  HostReceiptPublisher,
  hostReceiptEvent,
} from "../src/receipts.js";

const SEED = Buffer.alloc(32, 0x51).toString("base64url");
const PUBLIC_KEY = matchPublicKeyFromSeed(SEED);
const HOST_KEY = `0x${"22".repeat(32)}`;
const HOST_ID = "host-1";
const cleanups: Array<() => Promise<void>> = [];
after(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function receiptFor(matchKey: string, hostId = HOST_ID): string {
  return signMatchReceipt(
    {
      matchKey,
      packageId: "a".repeat(64),
      hostId,
      hostKind: "community",
      hostShareBps: 2500,
      roomId: `room-${matchKey}`,
      issuedAt: 1_700_000_000,
    },
    SEED,
  );
}

test("a host receipt event carries the platform receipt with matching kind and tags", () => {
  const token = receiptFor("lobby-1");
  const entry = {
    v: 1 as const,
    kind: "match-receipt" as const,
    matchKey: "lobby-1",
    packageId: "a".repeat(64),
    hostId: HOST_ID,
    hostKind: "community" as const,
    hostShareBps: 2500,
    roomId: "room-lobby-1",
    issuedAt: 1_700_000_000,
    receipt: token,
  };
  const event = hostReceiptEvent(
    entry,
    nostrKeyFromText(HOST_KEY),
    1_700_000_001,
  );
  assert.equal(nostrEventIsSigned(event), true);
  assert.equal(event.kind, GAME_MATCH_RECEIPT_KIND);
  assert.deepEqual(event.tags, [
    ["d", "lobby-1"],
    ["t", GAME_MATCH_RECEIPT_TAG],
  ]);
  const content = JSON.parse(event.content);
  assert.equal(content.receipt, token);
  assert.equal(content.hostId, HOST_ID);
  assert.equal(content.hostShareBps, 2500);
});

test("the publisher verifies receipts, publishes new ones once and skips invalid/foreign ones", async () => {
  const valid = receiptFor("lobby-1");
  const foreign = receiptFor("lobby-2", "other-host");
  const bad = `${valid.split(".")[0]}.${"A".repeat(86)}`;
  let rows: Array<{ receipt: string }> = [
    { receipt: valid },
    { receipt: foreign },
    { receipt: bad },
  ];
  const events: unknown[] = [];
  const server = createServer((request, response) => {
    if (
      request.method === "GET" &&
      request.url === `/hosts/${HOST_ID}/receipts`
    ) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ hostId: HOST_ID, receipts: rows }));
      return;
    }
    if (request.method === "POST" && request.url === "/events") {
      let raw = "";
      request.on("data", (chunk) => {
        raw += String(chunk);
      });
      request.on("end", () => {
        events.push(JSON.parse(raw));
        response.writeHead(200, { "content-type": "application/json" });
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
  const publisher = new HostReceiptPublisher({
    roomsUrl: `http://127.0.0.1:${port}`,
    hostId: HOST_ID,
    publicKey: PUBLIC_KEY,
    relayUrl: `http://127.0.0.1:${port}`,
    secretKey: HOST_KEY,
    onError: (message) => errors.push(message),
  });
  assert.deepEqual(await publisher.publishNew(), ["lobby-1"]);
  assert.equal(events.length, 1);
  assert.equal((events[0] as { kind: number }).kind, GAME_MATCH_RECEIPT_KIND);
  assert.equal(nostrEventIsSigned(events[0]), true);
  assert.match(errors.join("\n"), /skipped a receipt/);
  // A second pass does not republish the receipt already sent.
  assert.deepEqual(await publisher.publishNew(), []);
  assert.equal(events.length, 1);
  // A new receipt appears on the ledger and is published.
  rows = [{ receipt: valid }, { receipt: receiptFor("lobby-3") }];
  assert.deepEqual(await publisher.publishNew(), ["lobby-3"]);
  assert.equal(events.length, 2);
  publisher.stop();
});

test("a long ledger publishes in capped batches rather than starving older receipts", async () => {
  const rows = Array.from({ length: 102 }, (_, index) => ({
    receipt: receiptFor(`lobby-batch-${index}`),
  }));
  let posts = 0;
  const server = createServer((request, response) => {
    if (
      request.method === "GET" &&
      request.url === `/hosts/${HOST_ID}/receipts`
    ) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ hostId: HOST_ID, receipts: rows }));
      return;
    }
    if (request.method === "POST" && request.url === "/events") {
      request.resume();
      request.on("end", () => {
        posts += 1;
        response.writeHead(200, { "content-type": "application/json" });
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
  const publisher = new HostReceiptPublisher({
    roomsUrl: `http://127.0.0.1:${port}`,
    hostId: HOST_ID,
    publicKey: PUBLIC_KEY,
    relayUrl: `http://127.0.0.1:${port}`,
    secretKey: HOST_KEY,
    onError: () => {},
  });
  assert.equal((await publisher.publishNew()).length, 100);
  assert.equal(posts, 100);
  assert.equal((await publisher.publishNew()).length, 2);
  assert.equal(posts, 102);
  publisher.stop();
});

test("publishing receipts requires the Nostr relay/key and rooms URL", async () => {
  const dir = await import("node:fs/promises").then((fs) =>
    fs.mkdtemp("/tmp/nostr-receipts-"),
  );
  try {
    const base = {
      BUZZ_GAME_HOST_DATA_DIR: dir,
      BUZZ_GAME_HOST_ID: HOST_ID,
      BUZZ_GAME_HOST_NOSTR_RECEIPTS: "1",
      BUZZ_GAME_CONTENT_URL: "http://content",
      BUZZ_GAME_ROOMS_URL: "http://rooms",
    };
    await assert.rejects(hostConfigFromEnv(base), /NOSTR_RELAY/);
    const config = await hostConfigFromEnv({
      ...base,
      BUZZ_GAME_HOST_NOSTR_RELAY: "http://relay",
      BUZZ_GAME_HOST_NOSTR_KEY: HOST_KEY,
    });
    assert.equal(config.nostrReceipts, true);
  } finally {
    await import("node:fs/promises").then((fs) =>
      fs.rm(dir, { recursive: true, force: true }),
    );
  }
});
