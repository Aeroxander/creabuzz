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

test("the Godot room accepts sequenced input and ignores client positions", async () => {
  const room = await colyseus.sdk.create("godot_fps", { name: "Ada" });
  const client = await colyseus.connectTo(room, { name: "Ada" });
  // Sky Run is the default; arena tests explicitly switch to the arena.
  client.send("mode", { mode: 0 });
  await new Promise((resolve) => setTimeout(resolve, 100));
  const player = room.state.players.get(client.sessionId);
  assert.equal(player?.name, "Ada");
  const startX = player.x;
  const startZ = player.z;
  // An input moves through the server simulation (and can jump); client-supplied positions are not part of it.
  client.send("input", { seq: 1, moveX: 1, moveZ: 0, yaw: 0, jump: true });
  await new Promise((resolve) => setTimeout(resolve, 140));
  assert.ok(player.x > startX);
  assert.ok(player.y > 0);
  assert.equal(player.yaw, 0);
  assert.equal(player.lastProcessedSeq, 1);
  client.leave();
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(room.state.players.get(client.sessionId), undefined);
});

test("the room owns hits, health, score and respawn", async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const room = await colyseus.sdk.create("godot_fps", { name: "Ada" });
  const ada = await colyseus.connectTo(room, { name: "Ada" });
  const bob = await colyseus.connectTo(room, { name: "Bob" });
  ada.send("mode", { mode: 0 });
  await wait(100);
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

test("Sky Run mode generates platforms and enemies and scores a kill", async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const room = await colyseus.sdk.create("godot_fps", { name: "Runner" });
  const client = await colyseus.connectTo(room, { name: "Runner" });
  await wait(60);
  client.send("mode", { mode: 1 });
  await wait(120);
  assert.equal(room.state.mode, 1);
  assert.ok(room.state.platforms.length >= 4);
  assert.ok(room.state.enemies.size >= 3);
  const shooter = room.state.players.get(client.sessionId);
  const enemy = [...room.state.enemies.values()][0];
  const startEnemy = [enemy.x, enemy.y, enemy.z];
  await wait(350);
  assert.notDeepEqual([enemy.x, enemy.y, enemy.z], startEnemy);
  const aim = {
    x: enemy.x - shooter.x,
    y: enemy.y - (shooter.y + 1.55),
    z: enemy.z - shooter.z,
    weapon: 0,
  };
  client.send("fire", aim);
  await wait(300);
  assert.equal(enemy.hp, 25);
  client.send("fire", aim);
  await wait(300);
  assert.equal(shooter.score, 1);
  assert.equal(room.state.enemies.has(enemy.id), false);
  const countAfterKill = room.state.enemies.size;
  await wait(2_700);
  assert.equal(room.state.enemies.size, countAfterKill + 1);
  client.leave();
  await wait(60);
});
