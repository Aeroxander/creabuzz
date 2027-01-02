import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Client } from "@colyseus/sdk";
import type { compilePrompt } from "../src/planner.js";
import {
  type TestForge,
  getJson,
  postJson,
  sleep,
  startTestForge,
  until,
} from "./helpers.js";

/**
 * Live smoke: start the real service, plan and build from a prompt, then connect two real Colyseus SDK clients to
 * the generated room over WebSocket and observe the shared authoritative state.
 */

interface ClientPlayer {
  name: string;
  x: number;
  z: number;
  score: number;
  color: number;
  it: boolean;
}

interface ClientOrb {
  id: string;
  x: number;
  z: number;
  hue: number;
}

function orbCount(state: ClientState | undefined): number {
  let count = 0;
  state?.orbs?.forEach(() => {
    count += 1;
  });
  return count;
}

interface ClientState {
  players: {
    size: number;
    get: (id: string) => ClientPlayer | undefined;
    forEach: (cb: (player: ClientPlayer, id: string) => void) => void;
  };
  orbs: {
    forEach: (cb: (orb: ClientOrb) => void) => void;
  };
  timeLeft: number;
  phase: number;
  winner: string;
}

interface ClientRoom {
  roomId: string;
  sessionId: string;
  state: ClientState;
  send: (type: string, message?: unknown) => void;
  leave: () => Promise<number>;
}

let forge: TestForge;

before(async () => {
  forge = await startTestForge();
});

after(async () => {
  await forge?.close();
});

async function planAndBuild(
  base: string,
  prompt: string,
): Promise<{
  packageId: string;
  playUrl: string;
  gameKey: string;
  spec: ReturnType<typeof compilePrompt>["spec"];
}> {
  const plan = await postJson(base, "/plan", { prompt });
  assert.equal(plan.status, 200);
  const built = await postJson(base, "/build", { spec: plan.json?.spec });
  assert.equal(built.status, 200);
  const packageId = String(built.json?.packageId);
  const playUrl = String(built.json?.playUrl);
  const configResponse = await fetch(
    `${base}/games/${packageId}/client/config.js`,
  );
  assert.equal(configResponse.status, 200);
  const configText = await configResponse.text();
  const match = /^window\.__FORGE_GAME__ = ([\s\S]*);\n$/.exec(configText);
  assert.ok(match?.[1]);
  const config = JSON.parse(match[1]) as {
    spec: ReturnType<typeof compilePrompt>["spec"];
    gameKey: string;
  };
  return { packageId, playUrl, gameKey: config.gameKey, spec: config.spec };
}

test("plan → build → two clients play the generated room and see synced state", async () => {
  const prompt =
    'make a fast tag game called "Live Smoke" with 4 players, 8 orbs, a 30 meter arena, speed 8, 45 seconds, 30 hz';
  const built = await planAndBuild(forge.base, prompt);
  assert.equal(built.spec.archetype, "tag");
  assert.equal(built.spec.name, "Live Smoke");
  assert.equal(built.spec.maxPlayers, 4);
  assert.equal(built.spec.objectCount, 8);
  assert.equal(built.spec.arenaSize, 30);
  assert.equal(built.spec.speed, 8);
  assert.equal(built.spec.duration, 45);
  assert.equal(built.spec.tickRate, 30);
  assert.equal(
    built.playUrl,
    `${forge.base}/games/${built.packageId}/client/index.html`,
  );

  const html = await fetch(built.playUrl);
  assert.equal(html.status, 200);
  assert.ok((await html.text()).includes("./main.js"));

  const listed = await getJson(forge.base, "/games");
  const games = listed.json?.games as Array<Record<string, unknown>>;
  assert.ok(games.some((game) => game.packageId === built.packageId));

  const alice = (await new Client(forge.base).joinOrCreate("forge", {
    gameKey: built.gameKey,
    name: "Alice",
  })) as unknown as ClientRoom;
  const bob = (await new Client(forge.base).joinOrCreate("forge", {
    gameKey: built.gameKey,
    name: "Bob",
  })) as unknown as ClientRoom;
  try {
    assert.equal(alice.roomId, bob.roomId, "both clients must share one room");
    await until(
      () => alice.state.players.size === 2 && bob.state.players.size === 2,
      "both players in both clients",
    );

    const seenByBob: string[] = [];
    bob.state.players.forEach((player) => {
      seenByBob.push(player.name);
    });
    assert.deepEqual(seenByBob.sort(), ["Alice", "Bob"]);
    await until(
      () => orbCount(alice.state) === 8 && orbCount(bob.state) === 8,
      "both clients to receive the 8 orbs",
    );
    assert.ok(alice.state.timeLeft <= 45 && alice.state.timeLeft > 0);
    assert.equal(alice.state.phase, 0);

    let itCount = 0;
    alice.state.players.forEach((player) => {
      if (player.it) itCount += 1;
    });
    assert.equal(itCount, 1, "tag room must have exactly one IT player");

    const aliceStartX = alice.state.players.get(alice.sessionId)?.x ?? 0;
    alice.send("move", { x: 1, z: 0 });
    await until(
      () =>
        (bob.state.players.get(alice.sessionId)?.x ?? aliceStartX) >
        aliceStartX + 0.3,
      "Bob to see Alice move right",
    );
    const movedX = bob.state.players.get(alice.sessionId)?.x ?? aliceStartX;
    assert.ok(movedX > aliceStartX + 0.3);
    alice.send("move", { x: 0, z: 0 });

    await sleep(50);
    const aliceOnBob = bob.state.players.get(alice.sessionId);
    const aliceOnAlice = alice.state.players.get(alice.sessionId);
    assert.ok(aliceOnBob);
    assert.ok(aliceOnAlice);
    assert.ok(Math.abs(aliceOnBob.x - aliceOnAlice.x) < 0.5);
  } finally {
    await alice.leave();
    await bob.leave();
  }
});

test("a second game gets its own room and an unknown gameKey is rejected", async () => {
  const first = await planAndBuild(
    forge.base,
    "collect 5 orbs with 2 players called Game One",
  );
  const second = await planAndBuild(
    forge.base,
    "collect 7 orbs with 2 players called Game Two",
  );
  assert.notEqual(first.gameKey, second.gameKey);
  const a = (await new Client(forge.base).joinOrCreate("forge", {
    gameKey: first.gameKey,
    name: "One",
  })) as unknown as ClientRoom;
  const b = (await new Client(forge.base).joinOrCreate("forge", {
    gameKey: second.gameKey,
    name: "Two",
  })) as unknown as ClientRoom;
  try {
    assert.notEqual(
      a.roomId,
      b.roomId,
      "different games must not share a room",
    );
    const stateA = a.state as ClientState | undefined;
    const stateB = b.state as ClientState | undefined;
    await until(
      () => stateA?.players?.size === 1 && orbCount(stateA) === 5,
      "Game One state",
    );
    await until(
      () => stateB?.players?.size === 1 && orbCount(stateB) === 7,
      "Game Two state",
    );
  } finally {
    await a.leave();
    await b.leave();
  }
  const rejected = await new Client(forge.base)
    .joinOrCreate("forge", {
      gameKey: "deadbeefdeadbeefdeadbeefdeadbeef",
      name: "Eve",
    })
    .then(
      () => "joined",
      (error: unknown) =>
        `rejected: ${error instanceof Error ? error.message : String(error)}`,
    );
  assert.match(rejected, /^rejected:/);
});
