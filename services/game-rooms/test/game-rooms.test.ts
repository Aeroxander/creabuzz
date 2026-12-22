import assert from "node:assert/strict";
import { type AddressInfo, createServer } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { ColyseusTestServer } from "@colyseus/testing";
import type { Room as ServerRoom } from "@colyseus/core";
import { ColyseusSDK, type Room as ClientRoom } from "@colyseus/sdk";
import {
  MAX_DOC_BYTES,
  MAX_MESSAGE_BYTES,
  MAX_PLAYERS,
  normalizeGame,
} from "../src/PlayRoom.js";
import {
  allowedOriginsFromEnv,
  listenAddress,
  originAllowed,
} from "../src/origins.js";
import { createGameServer } from "../src/server.js";

const ORIGIN = "http://app.test";

interface Snapshot {
  game: string;
  host: string;
  players: Array<{ id: string; name: string }>;
  doc: string;
  seq: number;
}

function snapshot(room: { state: unknown }): Snapshot {
  const state = room.state as { toJSON?: () => unknown };
  return (state.toJSON ? state.toJSON() : state) as Snapshot;
}

function docOf(room: { state: unknown }): Record<string, unknown> {
  return JSON.parse(snapshot(room).doc) as Record<string, unknown>;
}

async function until(
  condition: () => boolean,
  what = "the expected state",
  timeoutMs = 2_000,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for ${what}`);
}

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

let colyseus: ColyseusTestServer;
let base: string;

before(async () => {
  const port = await freePort();
  const server = createGameServer({ origins: [ORIGIN] });
  await server.listen(port, "127.0.0.1");
  colyseus = new ColyseusTestServer(server);
  base = `http://127.0.0.1:${port}`;
});

after(async () => {
  await colyseus?.shutdown();
});

beforeEach(async () => {
  await colyseus.cleanup();
});

test("origin allowlist and listen settings", () => {
  assert.deepEqual(
    allowedOriginsFromEnv(" http://a.test , https://b.test ,, "),
    ["http://a.test", "https://b.test"],
  );
  assert.deepEqual(allowedOriginsFromEnv(undefined), []);
  assert.equal(originAllowed(undefined, []), true);
  assert.equal(originAllowed("http://a.test", ["http://a.test"]), true);
  assert.equal(originAllowed("http://b.test", ["http://a.test"]), false);
  assert.equal(originAllowed("http://b.test", ["*"]), true);
  assert.deepEqual(listenAddress({ PORT: "4567" }), {
    hostname: "127.0.0.1",
    port: 4567,
  });
  assert.deepEqual(
    listenAddress({ BUZZ_GAME_ROOMS_LISTEN: "127.0.0.1:3010", PORT: "4567" }),
    { hostname: "127.0.0.1", port: 3010 },
  );
  assert.throws(() => listenAddress({ PORT: "not-a-port" }));
});

test("game coordinates are optional, bounded and control-free", () => {
  assert.deepEqual(normalizeGame(undefined), { ok: true, game: "" });
  assert.deepEqual(normalizeGame("raft"), { ok: true, game: "raft" });
  assert.deepEqual(normalizeGame(7), { ok: false });
  assert.deepEqual(normalizeGame("x".repeat(301)), { ok: false });
  assert.deepEqual(normalizeGame("a\nb"), { ok: false });
});

test("the first player is host and the next takes over", async () => {
  const room = await colyseus.createRoom("play", { game: "raft" });
  const one = await colyseus.connectTo(room, { name: "Alice" });
  assert.equal(snapshot(one).host, one.sessionId);
  assert.equal(snapshot(one).game, "raft");

  const two = await colyseus.connectTo(room, { name: "Bob" });
  assert.equal(snapshot(two).host, one.sessionId);
  assert.deepEqual(snapshot(two).players, [
    { id: one.sessionId, name: "Alice" },
    { id: two.sessionId, name: "Bob" },
  ]);

  await one.leave();
  await until(() => snapshot(two).host === two.sessionId, "host handoff");
  assert.deepEqual(snapshot(two).players, [{ id: two.sessionId, name: "Bob" }]);
  await two.leave();
});

test("set updates are ordered and a late joiner gets the whole document", async () => {
  const room = await colyseus.createRoom("play", { game: "raft" });
  const one = await colyseus.connectTo(room, { name: "Alice" });
  const two = await colyseus.connectTo(room, { name: "Bob" });

  two.send("set", { values: { charge: 3, who: "two" } });
  await until(() => snapshot(one).seq === 1, "the document update");
  assert.deepEqual(docOf(one), { charge: 3, who: "two" });

  const three = await colyseus.connectTo(room, { name: "Cara" });
  assert.equal(snapshot(three).seq, 1);
  assert.deepEqual(docOf(three), { charge: 3, who: "two" });

  three.send("set", { delete: ["who"] });
  await until(() => snapshot(one).seq === 2, "the key removal");
  assert.deepEqual(docOf(one), { charge: 3 });

  await one.leave();
  await two.leave();
  await three.leave();
});

test("a document that would grow past the bound is refused", async () => {
  const room = await colyseus.createRoom("play", { game: "raft" });
  const one = await colyseus.connectTo(room, { name: "Alice" });
  const error = new Promise<Record<string, unknown>>((resolve) =>
    one.onMessage("error", (payload: Record<string, unknown>) =>
      resolve(payload),
    ),
  );
  one.send("set", { values: { big: "x".repeat(MAX_DOC_BYTES) } });
  assert.deepEqual(await error, { code: "doc_too_large" });
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(snapshot(one).seq, 0);
  assert.deepEqual(docOf(one), {});
  await one.leave();
});

test("messages go to the other players and stay bounded", async () => {
  const room = await colyseus.createRoom("play", { game: "raft" });
  const one = await colyseus.connectTo(room, { name: "Alice" });
  const two = await colyseus.connectTo(room, { name: "Bob" });
  const received: unknown[] = [];
  const receivedByTwo = new Promise<void>((resolve) => {
    two.onMessage("msg", (payload: unknown) => {
      received.push(payload);
      resolve();
    });
  });
  const receivedByOne: unknown[] = [];
  one.onMessage("msg", (payload: unknown) => receivedByOne.push(payload));

  one.send("msg", { channel: "chat", text: "hello" });
  await receivedByTwo;
  assert.deepEqual(received, [
    { from: one.sessionId, data: { channel: "chat", text: "hello" } },
  ]);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(receivedByOne, []);

  const error = new Promise<Record<string, unknown>>((resolve) =>
    one.onMessage("error", (payload: Record<string, unknown>) =>
      resolve(payload),
    ),
  );
  one.send("msg", { text: "x".repeat(MAX_MESSAGE_BYTES) });
  assert.deepEqual(await error, { code: "message_too_large" });

  await one.leave();
  await two.leave();
});

test("a dropped connection keeps its seat and reconnects", async () => {
  const room = await colyseus.createRoom("play", { game: "raft" });
  const one = await colyseus.connectTo(room, { name: "Alice" });
  one.reconnection.minUptime = 0;
  const transport = one.connection.transport as unknown as {
    ws?: { close?: (code?: number) => void };
  };
  assert.equal(typeof transport.ws?.close, "function");
  const reconnected = new Promise<void>((resolve, reject) => {
    one.onReconnect.once(() => resolve());
    one.onLeave.once(() => reject(new Error("left instead of reconnecting")));
    setTimeout(
      () => reject(new Error("timed out waiting for reconnection")),
      5_000,
    );
  });
  transport.ws?.close?.(4010);
  await reconnected;
  assert.equal(snapshot(one).players.length, 1);
  assert.equal(snapshot(one).host, one.sessionId);
  await one.leave();
});

test("hello updates and cleans the player's name", async () => {
  const room = await colyseus.createRoom("play", { game: "raft" });
  const one = await colyseus.connectTo(room, { name: "Alice" });
  one.send("hello", { name: "  Al\nice  " });
  await until(
    () => snapshot(one).players[0]?.name === "Alice",
    "the cleaned name",
  );
  one.send("hello", { name: "x".repeat(100) });
  await until(
    () => snapshot(one).players[0]?.name === "x".repeat(40),
    "the shortened name",
  );
  await one.leave();
});

test("an eighth player is allowed and a ninth is refused", async () => {
  const room = await colyseus.createRoom("play", { game: "raft" });
  const clients: ClientRoom[] = [];
  for (let index = 0; index < MAX_PLAYERS; index += 1) {
    clients.push(
      await colyseus.connectTo(room, { name: `Player ${index + 1}` }),
    );
  }
  const first = clients[0];
  assert.ok(first);
  await until(
    () => snapshot(first).players.length === MAX_PLAYERS,
    "all eight players",
  );
  await assert.rejects(colyseus.connectTo(room, { name: "Late" }));
  for (const client of clients) await client.leave();
});

test("POST /rooms opens a room, health works, and CORS follows the allowlist", async () => {
  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });

  const allowed = await fetch(`${base}/health`, {
    headers: { Origin: ORIGIN },
  });
  assert.equal(allowed.headers.get("access-control-allow-origin"), ORIGIN);
  const blocked = await fetch(`${base}/health`, {
    headers: { Origin: "https://evil.test" },
  });
  assert.equal(
    blocked.headers.get("access-control-allow-origin"),
    "https://invalid.invalid",
  );

  const preflight = await fetch(`${base}/rooms`, {
    method: "OPTIONS",
    headers: {
      Origin: ORIGIN,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type",
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), ORIGIN);

  const created = await fetch(`${base}/rooms`, {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ game: "raft" }),
  });
  assert.equal(created.status, 201);
  const { id } = (await created.json()) as { id: string };
  assert.match(id, /^[A-Za-z0-9_-]+$/);
  const room = colyseus.getRoomById(id) as ServerRoom;
  assert.ok(room);
  const client = await colyseus.connectTo(room, { name: "Alice" });
  assert.equal(snapshot(client).game, "raft");
  await client.leave();

  const bad = await fetch(`${base}/rooms`, {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ game: "x".repeat(301) }),
  });
  assert.equal(bad.status, 400);
});

test("a WebSocket upgrade from an origin outside the allowlist is refused", async () => {
  const room = await colyseus.createRoom("play", { game: "raft" });
  const blocked = new ColyseusSDK(base, {
    headers: { Origin: "https://evil.test" },
  });
  await assert.rejects(blocked.joinById(room.roomId, { name: "Eve" }));
});

test("the SDK can create and join a room directly", async () => {
  const sdk = new ColyseusSDK(base);
  const client = await sdk.create("play", { game: "raft" });
  try {
    await new Promise<void>((resolve) =>
      client.onStateChange.once(() => resolve()),
    );
    assert.equal(snapshot(client).game, "raft");
    assert.equal(snapshot(client).players.length, 1);
  } finally {
    await client.leave();
  }
});
