import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { type Room, defineRoom, defineServer } from "@colyseus/core";
import { ColyseusTestServer } from "@colyseus/testing";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { createGamePackage } from "../src/build.js";
import { getTemplate } from "../src/template.js";
import { DATA_ROOT, freePort, until, validSpec } from "./helpers.js";

interface TestPlayer {
  name: string;
  x: number;
  z: number;
  score: number;
  color: number;
  it: boolean;
}

interface TestOrb {
  id: string;
  x: number;
  z: number;
  hue: number;
}

interface TestRoomState {
  players: {
    size: number;
    get: (id: string) => TestPlayer | undefined;
    forEach: (cb: (player: TestPlayer, id: string) => void) => void;
  };
  orbs: TestOrb[];
  timeLeft: number;
  phase: number;
  winner: string;
}

interface TestRoom {
  state: TestRoomState;
  maxClients: number;
  disconnect: () => Promise<void>;
}

interface TestClient {
  sessionId: string;
  send: (type: string, message: unknown) => void;
  leave: () => Promise<number>;
}

interface RoomModule {
  room: unknown;
  default: unknown;
}

let colyseus: ColyseusTestServer;
const cleanupDirs: string[] = [];
let tagModule: RoomModule;
let collectModule: RoomModule;

async function connect(
  room: TestRoom,
  options: Record<string, unknown>,
): Promise<TestClient> {
  return (await colyseus.connectTo(
    room as unknown as Room,
    options,
  )) as unknown as TestClient;
}

function entriesOf(room: TestRoom): Array<[string, TestPlayer]> {
  const entries: Array<[string, TestPlayer]> = [];
  room.state.players.forEach((player, id) => {
    entries.push([id, player]);
  });
  return entries;
}

async function loadRoom(
  specOverrides: Parameters<typeof validSpec>[0],
): Promise<RoomModule> {
  const spec = validSpec(specOverrides);
  const built = createGamePackage(spec, await getTemplate());
  const dir = path.join(DATA_ROOT, `pkg-${built.packageId.slice(0, 12)}`);
  await fs.mkdir(DATA_ROOT, { recursive: true });
  await fs.rm(dir, { recursive: true, force: true });
  for (const [relative, bytes] of Object.entries(built.files)) {
    const target = path.join(dir, ...relative.split("/"));
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes);
  }
  cleanupDirs.push(dir);
  return (await import(
    pathToFileURL(path.join(dir, "server/index.js")).href
  )) as RoomModule;
}

before(async () => {
  tagModule = await loadRoom({
    name: "Tag Check",
    archetype: "tag",
    arenaSize: 24,
    objectCount: 6,
    speed: 8,
    maxPlayers: 4,
    tickRate: 30,
    duration: 40,
    colors: {
      background: "#101020",
      accent: "#38bdf8",
      objects: ["#ef4444", "#22d3ee", "#facc15"],
    },
  });
  collectModule = await loadRoom({
    name: "Collect Check",
    archetype: "collect",
    arenaSize: 20,
    objectCount: 5,
    speed: 6,
    maxPlayers: 6,
    tickRate: 20,
    duration: 45,
  });
  const server = defineServer({
    greet: false,
    rooms: {
      tag: defineRoom(tagModule.room as Parameters<typeof defineRoom>[0]),
      collect: defineRoom(
        collectModule.room as Parameters<typeof defineRoom>[0],
      ),
    },
    transport: new WebSocketTransport(),
  });
  await server.listen(await freePort(), "127.0.0.1");
  colyseus = new ColyseusTestServer(server);
});

after(async () => {
  await colyseus?.shutdown().catch(() => undefined);
  for (const dir of cleanupDirs) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("the generated server entry exports the trusted room class and starts with the spec's objects", async () => {
  assert.equal(typeof tagModule.room, "function");
  assert.equal(tagModule.room, tagModule.default);
  const room = (await colyseus.createRoom("tag", {})) as unknown as TestRoom;
  try {
    assert.equal(room.maxClients, 4);
    assert.equal(room.state.orbs.length, 6);
    assert.ok(Math.abs(room.state.timeLeft - 40) < 0.5);
    assert.equal(room.state.phase, 0);
  } finally {
    await room.disconnect();
  }
});

test("two clients join the generated room and see the same authoritative state", async () => {
  const room = (await colyseus.createRoom(
    "collect",
    {},
  )) as unknown as TestRoom;
  try {
    const alice = await connect(room, { name: "Alice" });
    const bob = await connect(room, { name: "Bob" });
    assert.equal(room.state.players.size, 2);
    assert.equal(room.state.players.get(alice.sessionId)?.name, "Alice");
    assert.equal(room.state.players.get(bob.sessionId)?.name, "Bob");
    assert.notEqual(
      room.state.players.get(alice.sessionId)?.color,
      room.state.players.get(bob.sessionId)?.color,
    );

    const startX = room.state.players.get(alice.sessionId)?.x ?? 0;
    alice.send("move", { x: 1, z: 0 });
    await until(
      () =>
        (room.state.players.get(alice.sessionId)?.x ?? startX) > startX + 0.3,
      "Alice to move right",
    );
    await alice.leave();
    await bob.leave();
    await until(() => room.state.players.size === 0, "players to leave");
  } finally {
    await room.disconnect();
  }
});

test("touching an orb scores and respawns it in a collect room", async () => {
  const room = (await colyseus.createRoom(
    "collect",
    {},
  )) as unknown as TestRoom;
  try {
    const client = await connect(room, { name: "Collector" });
    const player = room.state.players.get(client.sessionId);
    const orb = room.state.orbs[0];
    assert.ok(player);
    assert.ok(orb);
    const orbX = orb.x;
    const orbZ = orb.z;
    player.x = orbX;
    player.z = orbZ;
    await until(
      () => (room.state.players.get(client.sessionId)?.score ?? 0) === 1,
      "the orb pickup",
    );
    assert.equal(room.state.orbs.length, 5);
    const moved = room.state.orbs[0];
    assert.ok(moved);
    assert.ok(moved.x !== orbX || moved.z !== orbZ);
    assert.equal(room.state.players.get(client.sessionId)?.it, false);
    await client.leave();
  } finally {
    await room.disconnect();
  }
});

test("tag rooms start with one player IT and pass IT on contact", async () => {
  const room = (await colyseus.createRoom("tag", {})) as unknown as TestRoom;
  try {
    const alice = await connect(room, { name: "Alice" });
    const bob = await connect(room, { name: "Bob" });
    const players = entriesOf(room);
    assert.equal(players.filter(([, player]) => player.it).length, 1);
    const itEntry = players.find(([, player]) => player.it);
    const otherEntry = players.find(([, player]) => !player.it);
    assert.ok(itEntry);
    assert.ok(otherEntry);
    const [itId, itPlayer] = itEntry;
    const [, otherPlayer] = otherEntry;
    // Park the orbs in a corner so the contact test only scores the tag, not a pickup.
    for (const orb of room.state.orbs) {
      orb.x = -10;
      orb.z = -10;
    }
    const scoreBefore = itPlayer.score;
    itPlayer.x = 6;
    itPlayer.z = 6;
    otherPlayer.x = 6;
    otherPlayer.z = 6;
    await until(
      () => otherPlayer.it === true,
      "IT to pass to the other player",
    );
    assert.equal(room.state.players.get(itId)?.it, false);
    assert.equal(room.state.players.get(itId)?.score, scoreBefore + 1);
    await alice.leave();
    await bob.leave();
  } finally {
    await room.disconnect();
  }
});

test("the round ends at zero time and names the highest scorer", async () => {
  const room = (await colyseus.createRoom(
    "collect",
    {},
  )) as unknown as TestRoom;
  try {
    const alice = await connect(room, { name: "Alice" });
    const bob = await connect(room, { name: "Bob" });
    const alicePlayer = room.state.players.get(alice.sessionId);
    assert.ok(alicePlayer);
    alicePlayer.score = 3;
    room.state.timeLeft = 0.05;
    await until(() => room.state.phase === 1, "the round to end");
    assert.equal(room.state.winner, "Alice");
    await alice.leave();
    await bob.leave();
  } finally {
    await room.disconnect();
  }
});
