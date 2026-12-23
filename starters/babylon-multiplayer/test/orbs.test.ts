import assert from "node:assert/strict";
import { type AddressInfo, createServer } from "node:net";
import { after, before, test } from "node:test";
import { defineRoom, defineServer } from "@colyseus/core";
import { ColyseusTestServer } from "@colyseus/testing";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { MAX_PLAYERS, ORB_COUNT } from "../src/shared/constants.js";
import { OrbsRoom, room as exportedRoom } from "../src/server/index.js";

let colyseus: ColyseusTestServer;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
async function until(
  condition: () => boolean,
  what: string,
  timeoutMs = 4_000,
): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs)
      throw new Error(`timed out waiting for ${what}`);
    await sleep(20);
  }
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

before(async () => {
  const port = await freePort();
  const server = defineServer({
    greet: false,
    rooms: { orbs: defineRoom(OrbsRoom) },
    transport: new WebSocketTransport(),
  });
  await server.listen(port, "127.0.0.1");
  colyseus = new ColyseusTestServer(server);
});

after(async () => {
  await colyseus?.shutdown();
});

test("the server entry exports the room class and starts with orbs", async () => {
  assert.equal(exportedRoom, OrbsRoom);
  const room = (await colyseus.createRoom("orbs", {})) as OrbsRoom;
  assert.equal(room.state.orbs.length, ORB_COUNT);
  assert.equal(room.maxClients, MAX_PLAYERS);
  await room.disconnect();
});

test("two clients join with names and appear in the same state", async () => {
  const room = (await colyseus.createRoom("orbs", {})) as OrbsRoom;
  const alice = await colyseus.connectTo(room, { name: "Alice" });
  const bob = await colyseus.connectTo(room, { name: "Bob" });
  assert.equal(room.state.players.size, 2);
  assert.equal(room.state.players.get(alice.sessionId)?.name, "Alice");
  assert.equal(room.state.players.get(bob.sessionId)?.name, "Bob");
  assert.notEqual(
    room.state.players.get(alice.sessionId)?.color,
    room.state.players.get(bob.sessionId)?.color,
  );
  await alice.leave();
  await bob.leave();
});

test("a move message drives the authoritative position and stays in the arena", async () => {
  const room = (await colyseus.createRoom("orbs", {})) as OrbsRoom;
  const client = await colyseus.connectTo(room, { name: "Runner" });
  const player = room.state.players.get(client.sessionId);
  assert.ok(player);
  const startX = player.x;
  const startZ = player.z;
  client.send("move", { x: 1, z: 0 });
  await until(
    () =>
      Math.abs(
        (room.state.players.get(client.sessionId)?.x ?? startX) - startX,
      ) > 0.3,
    "the player to move right",
  );
  assert.ok((room.state.players.get(client.sessionId)?.x ?? 0) > startX);
  client.send("move", { x: -1, z: 0 });
  await until(
    () =>
      Math.abs(
        (room.state.players.get(client.sessionId)?.x ?? startX) - startX,
      ) < 0.1,
    "the player to come back",
  );
  assert.ok(
    Math.abs((room.state.players.get(client.sessionId)?.z ?? startZ) - startZ) <
      0.1,
  );
  await client.leave();
});

test("touching an orb awards a point to the player", async () => {
  const room = (await colyseus.createRoom("orbs", {})) as OrbsRoom;
  const client = await colyseus.connectTo(room, { name: "Collector" });
  const player = room.state.players.get(client.sessionId);
  const orb = room.state.orbs[0];
  assert.ok(player);
  assert.ok(orb);
  player.x = orb.x;
  player.z = orb.z;
  await until(
    () => (room.state.players.get(client.sessionId)?.score ?? 0) === 1,
    "the orb pickup",
  );
  assert.equal(room.state.orbs.length, ORB_COUNT);
  await client.leave();
});

test("a leaving player is removed from the room", async () => {
  const room = (await colyseus.createRoom("orbs", {})) as OrbsRoom;
  const client = await colyseus.connectTo(room, { name: "Leaver" });
  assert.equal(room.state.players.size, 1);
  await client.leave();
  await until(() => room.state.players.size === 0, "the player to leave");
});
