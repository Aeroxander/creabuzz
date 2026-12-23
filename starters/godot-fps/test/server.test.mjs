import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "node:net";
import { defineRoom, defineServer } from "@colyseus/core";
import { ColyseusTestServer } from "@colyseus/testing";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { GodotFpsRoom } from "../server/index.js";

let colyseus;

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

before(async () => {
  const port = await freePort();
  const server = defineServer({
    greet: false,
    transport: new WebSocketTransport(),
    rooms: { godot_fps: defineRoom(GodotFpsRoom) },
  });
  await server.listen(port, "127.0.0.1");
  colyseus = new ColyseusTestServer(server);
});
after(async () => {
  await colyseus?.shutdown();
});

test("the Godot room joins a player and relays clamped moves", async () => {
  const room = await colyseus.sdk.create("godot_fps", { name: "Ada" });
  const client = await colyseus.connectTo(room, { name: "Ada" });
  await new Promise((resolve) => setTimeout(resolve, 60));
  let player = room.state.players.get(client.sessionId);
  assert.equal(player?.name, "Ada");
  client.send("move", { x: 3, y: 1.5, z: -2, yaw: 0.5 });
  await new Promise((resolve) => setTimeout(resolve, 60));
  player = room.state.players.get(client.sessionId);
  assert.equal(player.x, 3);
  assert.equal(player.z, -2);
  assert.equal(player.yaw, 0.5);
  client.send("move", {
    x: Number.POSITIVE_INFINITY,
    y: -1000,
    z: 9999,
    yaw: "nope",
  });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(player.x, 0);
  assert.equal(player.y, -100);
  assert.equal(player.z, 500);
  assert.equal(player.yaw, 0);
  client.leave();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(room.state.players.get(client.sessionId), undefined);
});
