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

test("the room owns hits, health, score and respawn", async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const room = await colyseus.sdk.create("godot_fps", { name: "Ada" });
  const ada = await colyseus.connectTo(room, { name: "Ada" });
  const bob = await colyseus.connectTo(room, { name: "Bob" });
  await wait(80);
  const shooter = room.state.players.get(ada.sessionId);
  const target = room.state.players.get(bob.sessionId);
  assert.equal(target.health, 100);
  assert.equal(target.alive, true);
  const spawn = { x: target.x, y: target.y, z: target.z };
  // Aim from the shooter's server-side eye to the target's hit centre; the test server's initial seat shifts spawn indices.
  const aim = {
    x: target.x - shooter.x,
    y: target.y + 0.9 - (shooter.y + 1.55),
    z: target.z - shooter.z,
    weapon: 0,
  };
  ada.send("fire", aim);
  await wait(300);
  assert.equal(target.health, 75);
  for (let i = 0; i < 3; i += 1) {
    ada.send("fire", aim);
    await wait(300);
  }
  assert.equal(target.health, 0);
  assert.equal(target.alive, false);
  assert.equal(shooter.score, 1);
  await wait(2_200);
  assert.equal(target.health, 100);
  assert.equal(target.alive, true);
  assert.deepEqual([target.x, target.y, target.z], [spawn.x, spawn.y, spawn.z]);
  ada.leave();
  bob.leave();
});
