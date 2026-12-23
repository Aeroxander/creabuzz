import assert from "node:assert/strict";
import { type AddressInfo, createServer } from "node:net";
import { after, before, test } from "node:test";
import { defineRoom, defineServer } from "@colyseus/core";
import { ColyseusTestServer } from "@colyseus/testing";
import { WebSocketTransport } from "@colyseus/ws-transport";
import {
  LERP_DELAY_MS,
  MOVE_SPEED,
  TICK_RATE,
} from "../src/shared/constants.js";
import { ArenaInput } from "../src/shared/schema.js";
import { ArenaRoom, room as exportedRoom } from "../src/server/index.js";
import type { InputHandle } from "@colyseus/sdk";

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
  while (Date.now() - started < timeoutMs) {
    if (condition()) return;
    await sleep(20);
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

function setInput(
  handle: InputHandle<ArenaInput>,
  patch: Partial<{
    moveX: number;
    moveZ: number;
    yaw: number;
    pitch: number;
    fire: boolean;
  }>,
): void {
  handle.data.moveX = patch.moveX ?? 0;
  handle.data.moveZ = patch.moveZ ?? 0;
  handle.data.yaw = patch.yaw ?? 0;
  handle.data.pitch = patch.pitch ?? 0;
  handle.data.fire = patch.fire ?? false;
}

before(async () => {
  const port = await freePort();
  const server = defineServer({
    greet: false,
    rooms: { arena: defineRoom(ArenaRoom) },
    transport: new WebSocketTransport(),
  });
  await server.listen(port, "127.0.0.1");
  colyseus = new ColyseusTestServer(server);
});

after(async () => {
  await colyseus?.shutdown();
});

test("the server entry exports the arena room class", () => {
  assert.equal(exportedRoom, ArenaRoom);
  assert.equal(typeof exportedRoom, "function");
});

test("two clients join with names and take opposite teams", async () => {
  const room = (await colyseus.createRoom("arena", {})) as ArenaRoom;
  const alice = await colyseus.connectTo(room, { name: "Alice" });
  const bob = await colyseus.connectTo(room, { name: "Bob" });
  assert.equal(room.state.players.size, 2);
  assert.equal(room.state.players.get(alice.sessionId)?.name, "Alice");
  assert.equal(room.state.players.get(bob.sessionId)?.name, "Bob");
  assert.notEqual(
    room.state.players.get(alice.sessionId)?.team,
    room.state.players.get(bob.sessionId)?.team,
  );
  await alice.leave();
  await bob.leave();
});

test("an input moves the authoritative position at the shared speed", async () => {
  const room = (await colyseus.createRoom("arena", {})) as ArenaRoom;
  const client = await colyseus.connectTo(room, { name: "Runner" });
  const player = room.state.players.get(client.sessionId);
  assert.ok(player);
  const startZ = player.z;
  const input = client.input({ type: ArenaInput });
  for (let i = 0; i < 12; i += 1) {
    setInput(input, { moveZ: 1, yaw: 0 });
    input.send();
  }
  await until(() => input.lastProcessed >= 12, "the input acknowledgements");
  const after = room.state.players.get(client.sessionId);
  assert.ok(after);
  assert.ok(after.z < startZ - 1, "forward input should move down -Z");
  const expected = 12 * (1 / TICK_RATE) * MOVE_SPEED;
  assert.ok(
    Math.abs(startZ - after.z - expected) < 0.05,
    `moved ${startZ - after.z}, expected about ${expected}`,
  );
  await client.leave();
});

test("the server clamps impossible movement input and keeps players in the arena", async () => {
  const room = (await colyseus.createRoom("arena", {})) as ArenaRoom;
  const client = await colyseus.connectTo(room, { name: "Cheater" });
  const player = room.state.players.get(client.sessionId);
  assert.ok(player);
  const startX = player.x;
  const startZ = player.z;
  const input = client.input({ type: ArenaInput });
  for (let i = 0; i < 8; i += 1) {
    setInput(input, { moveX: 127, moveZ: 127, yaw: 0 });
    input.send();
  }
  await until(() => input.lastProcessed >= 8, "the clamped inputs");
  const after = room.state.players.get(client.sessionId);
  assert.ok(after);
  const distance = Math.hypot(after.x - startX, after.z - startZ);
  const maximum = 8 * (1 / TICK_RATE) * MOVE_SPEED + 0.05;
  assert.ok(
    distance <= maximum,
    `distance ${distance} exceeds the ${maximum} speed bound`,
  );
  assert.ok(distance > 0.5, "the clamped diagonal input still moves");
  assert.ok(Math.abs(after.x) <= 18 && Math.abs(after.z) <= 18);
  await client.leave();
});

test("a lag-compensated shot hits the target where the shooter saw it and scores", async () => {
  const room = (await colyseus.createRoom("arena", {})) as ArenaRoom;
  const shooter = await colyseus.connectTo(room, { name: "Shooter" });
  const target = await colyseus.connectTo(room, { name: "Target" });
  const shooterPlayer = room.state.players.get(shooter.sessionId);
  const targetPlayer = room.state.players.get(target.sessionId);
  assert.ok(shooterPlayer && targetPlayer);

  // Put both in the open west lane; leave them still long enough for the
  // rewind ring and the clients' snapshots to settle on this pose.
  shooterPlayer.x = -15;
  shooterPlayer.z = 4;
  shooterPlayer.yaw = 0;
  targetPlayer.x = -15;
  targetPlayer.z = 0;
  targetPlayer.hp = 25; // one hit should kill and therefore award a team point
  await sleep(350);

  const shots: unknown[] = [];
  const hits: unknown[] = [];
  const kills: unknown[] = [];
  target.onMessage("shot", (payload: unknown) => shots.push(payload));
  shooter.onMessage("shot", () => {});
  shooter.onMessage("hit", (payload: unknown) => hits.push(payload));
  shooter.onMessage("kill", (payload: unknown) => kills.push(payload));
  target.onMessage("kill", () => {});

  // The live target has moved far sideways. Aiming at the old spot only hits if
  // the server rewinds to the shooter's rendered view (100ms interp + RTT).
  targetPlayer.x = -10;
  // The real client wires this delay into a Predict reconciler; this raw test
  // input states the same interpolation buffer explicitly so the server rewinds
  // to the shooter's 100ms-behind render time.
  const input = shooter.input({ type: ArenaInput, renderDelay: LERP_DELAY_MS });
  setInput(input, { yaw: 0, pitch: 0, fire: true });
  input.send();

  await until(() => hits.length > 0, "the hit confirmation");
  await until(() => shots.length > 0, "the shot broadcast");
  assert.deepEqual(hits[0], {
    target: target.sessionId,
    damage: 25,
    killed: true,
  });
  assert.equal(targetPlayer.hp, 0);
  assert.equal(targetPlayer.alive, false);
  assert.equal(shooterPlayer.kills, 1);
  assert.equal(targetPlayer.deaths, 1);
  assert.equal(room.state.team0Score, 1);
  assert.equal(room.state.team1Score, 0);
  assert.equal((shots[0] as { from?: unknown }).from, shooter.sessionId);
  assert.equal((shots[0] as { hit?: unknown }).hit, target.sessionId);
  assert.equal(kills.length, 1);
  assert.equal(shooterPlayer.ammo, 29);

  await shooter.leave();
  await target.leave();
});

test("the server enforces the fire cooldown and ammo", async () => {
  const room = (await colyseus.createRoom("arena", {})) as ArenaRoom;
  const shooter = await colyseus.connectTo(room, { name: "Shooter" });
  const target = await colyseus.connectTo(room, { name: "Target" });
  const shooterPlayer = room.state.players.get(shooter.sessionId);
  const targetPlayer = room.state.players.get(target.sessionId);
  assert.ok(shooterPlayer && targetPlayer);
  shooterPlayer.x = -15;
  shooterPlayer.z = 4;
  shooterPlayer.yaw = 0;
  targetPlayer.x = -15;
  targetPlayer.z = 0;
  const hits: unknown[] = [];
  shooter.onMessage("hit", (payload: unknown) => hits.push(payload));
  shooter.onMessage("shot", () => {});
  target.onMessage("shot", () => {});
  const input = shooter.input({ type: ArenaInput });

  // Two fire inputs back-to-back land on consecutive ticks; the second is
  // inside the 0.2s cooldown and must not spend ammo or damage the target.
  setInput(input, { yaw: 0, fire: true });
  input.send();
  setInput(input, { yaw: 0, fire: true });
  input.send();
  await until(() => input.lastProcessed >= 2, "the first pair of fire inputs");
  await sleep(80);
  assert.equal(shooterPlayer.ammo, 29);
  assert.equal(targetPlayer.hp, 75);
  assert.equal(hits.length, 1);

  await sleep(250);
  setInput(input, { yaw: 0, fire: true });
  input.send();
  await until(() => input.lastProcessed >= 3, "the third fire input");
  await until(() => targetPlayer.hp === 50, "the second accepted shot");
  assert.equal(shooterPlayer.ammo, 28);
  assert.equal(hits.length, 2);

  await shooter.leave();
  await target.leave();
});

test("a dropped client's entity stays for the reconnect grace and then reconnects", async () => {
  const room = (await colyseus.createRoom("arena", {})) as ArenaRoom;
  const client = await colyseus.connectTo(room, { name: "Rejoiner" });
  const player = room.state.players.get(client.sessionId);
  assert.ok(player);
  player.x = -14;
  player.z = 2;
  client.reconnection.minUptime = 0;
  const transport = client.connection.transport as unknown as {
    ws?: { close?: (code?: number) => void };
  };
  assert.equal(typeof transport.ws?.close, "function");
  const reconnected = new Promise<void>((resolve, reject) => {
    client.onReconnect.once(() => resolve());
    client.onLeave.once(() =>
      reject(new Error("left instead of reconnecting")),
    );
    setTimeout(
      () => reject(new Error("timed out waiting for reconnection")),
      5_000,
    );
  });
  transport.ws?.close?.(4010);
  await reconnected;
  const same = room.state.players.get(client.sessionId);
  assert.ok(same, "the same session keeps its entity");
  assert.equal(same.x, -14);
  await client.leave();
  await until(
    () => !room.state.players.has(client.sessionId),
    "the player to be removed after leaving",
  );
});
