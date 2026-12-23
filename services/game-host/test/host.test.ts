import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { after, before, test } from "node:test";
import { matchMaker } from "@colyseus/core";
import { ColyseusSDK, type Room as ClientRoom } from "@colyseus/sdk";
import {
  matchPublicKeyFromSeed,
  signMatchTicket,
} from "@creaton/core/play/match-ticket.ts";
import { createGameHost, type GameHost } from "../src/server.js";
import {
  fixturePackage,
  freePort,
  scratchDataDir,
  sha256,
  startContentServer,
  waitFor,
} from "./helpers.js";

const seed = randomBytes(32).toString("base64url");
const publicKey = matchPublicKeyFromSeed(seed);
const WRONG_SEED = randomBytes(32).toString("base64url");
const BAD_ID = "a".repeat(64);

let content: Awaited<ReturnType<typeof startContentServer>>;
let scratch: Awaited<ReturnType<typeof scratchDataDir>>;
let host: GameHost;
let base = "";
const mainPackage = fixturePackage({ roomName: "host_test_arena" });
const lazyPackage = fixturePackage({ roomName: "host_test_lazy" });

before(async () => {
  scratch = await scratchDataDir();
  content = await startContentServer(
    new Map([
      [mainPackage.id, mainPackage.zip],
      [lazyPackage.id, lazyPackage.zip],
      [BAD_ID, mainPackage.zip], // wrong bytes for this id: digest mismatch
    ]),
  );
  host = await createGameHost({
    hostId: "test-host",
    contentUrl: content.url,
    packages: [mainPackage.id],
    dataDir: scratch.dir,
    publicKey,
  });
  const port = await freePort();
  await host.listen(port, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
});

after(async () => {
  await host?.close();
  await content?.close();
  await scratch?.cleanup();
});

interface MatchReply {
  roomId: string;
  roomName: string;
}

async function openMatch(
  matchKey: string,
  packageId = mainPackage.id,
): Promise<{ status: number; body: MatchReply & { error?: string } }> {
  const response = await fetch(`${base}/__host/matches`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ matchKey, packageId }),
  });
  return {
    status: response.status,
    body: (await response.json()) as MatchReply & { error?: string },
  };
}

function ticketFor(
  roomId: string,
  matchKey: string,
  name: string,
  options: { seed?: string; exp?: number } = {},
): string {
  return signMatchTicket(
    {
      matchKey,
      roomId,
      name,
      ...(options.exp === undefined ? {} : { exp: options.exp }),
    },
    options.seed ?? seed,
  );
}

function sdkWithTicket(ticket?: string): ColyseusSDK {
  const sdk = new ColyseusSDK(base);
  if (ticket !== undefined) sdk.http.authToken = ticket;
  return sdk;
}

async function joinWith(sdk: ColyseusSDK, roomId: string): Promise<ClientRoom> {
  const room = await sdk.joinById(roomId, {});
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("timed out waiting for initial state")),
      3_000,
    );
    room.onStateChange.once(() => {
      clearTimeout(timer);
      resolve();
    });
  });
  return room;
}

function stateOf(room: ClientRoom): { matchKey: string; players: string[] } {
  const state = room.state as unknown as {
    toJSON?: () => { matchKey: string; players: string[] };
  };
  return state.toJSON
    ? state.toJSON()
    : (room.state as unknown as { matchKey: string; players: string[] });
}

test("health reports the loaded package set", async () => {
  const response = await fetch(`${base}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    hostId: "test-host",
    packages: [mainPackage.id],
  });
});

test("a match request is idempotent, concurrent, and rejects unknown packages", async () => {
  const first = await openMatch("match-idem");
  assert.equal(first.status, 201);
  assert.equal(first.body.roomName, "host_test_arena");
  assert.match(first.body.roomId, /^[A-Za-z0-9_-]+$/);
  const again = await openMatch("match-idem");
  assert.equal(again.status, 200);
  assert.equal(again.body.roomId, first.body.roomId);

  const [left, right] = await Promise.all([
    openMatch("match-race"),
    openMatch("match-race"),
  ]);
  assert.equal(left.body.roomId, right.body.roomId);
  assert.deepEqual([left.status, right.status].sort(), [200, 201]);

  const unknown = await openMatch("match-unknown", "f".repeat(64));
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.error, "package_not_found");

  const bad = await fetch(`${base}/__host/matches`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ matchKey: "bad key!", packageId: mainPackage.id }),
  });
  assert.equal(bad.status, 400);
});

test("valid ticket joins; forged, expired, and wrong-match tickets are rejected", async () => {
  const created = await openMatch("match-auth");
  const roomId = created.body.roomId;
  const other = await openMatch("match-auth-other");

  const valid = await joinWith(
    sdkWithTicket(ticketFor(roomId, "match-auth", "Alice")),
    roomId,
  );
  assert.equal(stateOf(valid).matchKey, "match-auth");
  assert.deepEqual(stateOf(valid).players, ["Alice"]);

  const forged = sdkWithTicket(
    ticketFor(roomId, "match-auth", "Eve", { seed: WRONG_SEED }),
  );
  await assert.rejects(
    forged.joinById(roomId, {}),
    /match ticket|invalid|expired|AUTH/i,
  );

  const noTicket = sdkWithTicket();
  await assert.rejects(noTicket.joinById(roomId, {}));

  const expired = sdkWithTicket(
    ticketFor(roomId, "match-auth", "Old", {
      exp: Math.floor(Date.now() / 1000) - 10,
    }),
  );
  await assert.rejects(
    expired.joinById(roomId, {}),
    /match ticket|invalid|expired|AUTH/i,
  );

  // A correctly signed ticket for another match (and another room) must not enter this one.
  const wrongMatch = sdkWithTicket(
    ticketFor(other.body.roomId, "match-auth-other", "Bob"),
  );
  await assert.rejects(wrongMatch.joinById(roomId, {}), /match ticket|AUTH/i);

  const wrongRoom = sdkWithTicket(
    ticketFor("some-other-room", "match-auth", "Bob"),
  );
  await assert.rejects(wrongRoom.joinById(roomId, {}), /match ticket|AUTH/i);

  // Rejections must not poison the room: a valid player can still join.
  const second = await joinWith(
    sdkWithTicket(ticketFor(roomId, "match-auth", "Bob")),
    roomId,
  );
  await waitFor(() => stateOf(second).players.includes("Bob"), "Bob in state");
  assert.deepEqual([...stateOf(second).players].sort(), ["Alice", "Bob"]);

  await valid.leave();
  await second.leave();
});

test("manifest maxPlayers caps the room and reconnection keeps the seat", async () => {
  const created = await openMatch("match-cap");
  const roomId = created.body.roomId;
  const clients: ClientRoom[] = [];
  for (let index = 0; index < 4; index += 1) {
    clients.push(
      await joinWith(
        sdkWithTicket(ticketFor(roomId, "match-cap", `P${index}`)),
        roomId,
      ),
    );
  }
  const fifth = sdkWithTicket(ticketFor(roomId, "match-cap", "P4"));
  await assert.rejects(fifth.joinById(roomId, {}));

  const first = clients[0];
  assert.ok(first);
  first.reconnection.minUptime = 0;
  const transport = first.connection.transport as unknown as {
    ws?: { close?: (code?: number) => void };
  };
  const reconnected = new Promise<void>((resolve, reject) => {
    first.onReconnect.once(() => resolve());
    first.onLeave.once(() => reject(new Error("left instead of reconnecting")));
    setTimeout(
      () => reject(new Error("timed out waiting for reconnection")),
      4_000,
    );
  });
  transport.ws?.close?.(4010);
  await reconnected;
  await waitFor(
    () => stateOf(first).players.length === 4,
    "the reconnected state",
  );

  for (const client of clients) await client.leave();
});

test("a gone room is recreated for the same match key", async () => {
  const first = await openMatch("match-recreate");
  const firstId = first.body.roomId;
  const room = await joinWith(
    sdkWithTicket(ticketFor(firstId, "match-recreate", "Solo")),
    firstId,
  );
  await room.leave();
  await waitFor(
    () => matchMaker.getLocalRoomById(firstId) === undefined,
    "room disposal",
    5_000,
  );

  const second = await openMatch("match-recreate");
  assert.equal(second.status, 201);
  assert.notEqual(second.body.roomId, firstId);
});

test("a freshly opened room is held until the first client arrives", async () => {
  const opened = await openMatch("match-hold");
  assert.equal(opened.status, 201);
  // Empty Colyseus rooms normally dispose after one second. A game bundle may take longer than that to load after
  // the matchmaker handed out the room id, so the host holds a not-yet-joined room before enabling normal disposal.
  await new Promise((resolve) => setTimeout(resolve, 1_600));
  assert.ok(
    matchMaker.getLocalRoomById(opened.body.roomId),
    "the room should still be joinable",
  );
  const room = await joinWith(
    sdkWithTicket(ticketFor(opened.body.roomId, "match-hold", "Slow")),
    opened.body.roomId,
  );
  assert.equal(stateOf(room).players.length, 1);
  await room.leave();
});

test("wildcard host lazy-loads a package and rejects bad bytes or unsafe zips", async () => {
  const lazyScratch = await scratchDataDir();
  const unsafeZip = zipSync({
    "game.json": strToU8(
      JSON.stringify({
        format: 1,
        name: "Unsafe",
        entry: "client/index.html",
        server: { entry: "server/index.js", room: "host_test_unsafe" },
      }),
    ),
    "client/index.html": strToU8("x"),
    "server/index.js": strToU8("export const room = 1;"),
    "../escaped.txt": strToU8("nope"),
  });
  const unsafeId = sha256(unsafeZip);
  const lazyContent = await startContentServer(
    new Map([
      [lazyPackage.id, lazyPackage.zip],
      [BAD_ID, mainPackage.zip],
      [unsafeId, unsafeZip],
    ]),
  );
  let lazy: GameHost | undefined;
  try {
    lazy = await createGameHost({
      hostId: "lazy-host",
      contentUrl: lazyContent.url,
      packages: ["*"],
      dataDir: lazyScratch.dir,
      publicKey,
    });
    const port = await freePort();
    await lazy.listen(port, "127.0.0.1");
    const lazyBase = `http://127.0.0.1:${port}`;
    const health = await fetch(`${lazyBase}/health`);
    assert.deepEqual(await health.json(), {
      ok: true,
      hostId: "lazy-host",
      packages: ["*"],
    });

    const call = async (matchKey: string, packageId: string) => {
      const response = await fetch(`${lazyBase}/__host/matches`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ matchKey, packageId }),
      });
      return {
        status: response.status,
        body: (await response.json()) as MatchReply & { error?: string },
      };
    };
    const opened = await call("lazy-match", lazyPackage.id);
    assert.equal(opened.status, 201);
    assert.equal(opened.body.roomName, "host_test_lazy");
    const afterLoad = await fetch(`${lazyBase}/health`);
    assert.deepEqual(await afterLoad.json(), {
      ok: true,
      hostId: "lazy-host",
      packages: ["*", lazyPackage.id],
    });
    const mismatch = await call("lazy-bad-digest", BAD_ID);
    assert.equal(mismatch.status, 422);
    assert.equal(mismatch.body.error, "package_digest_mismatch");
    const unsafe = await call("lazy-unsafe", unsafeId);
    assert.equal(unsafe.status, 422);
    assert.equal(unsafe.body.error, "bad_package");
  } finally {
    await lazy?.close();
    await lazyContent.close();
    await lazyScratch.cleanup();
  }
});
