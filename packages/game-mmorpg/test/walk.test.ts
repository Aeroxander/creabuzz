import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createPlayerSessionProofEvent,
  serverKeypairFromHex,
  type CommandEnvelope,
  type JsonValue,
  type ServerKeypair,
} from "@creaton/game-framework";
import { isPositionFree, PLAYER_RADIUS } from "@creaton/game-play";
import { resolveHostConfig, type WorldDefinition } from "../src/config.js";
import { manifestForWorld, WorldRuntime, type SessionTransport } from "../src/runtime.js";

const HOST_KEYS = serverKeypairFromHex("44".repeat(32));
const PLAYER_KEYS = serverKeypairFromHex("11".repeat(32));
const OBSERVER_KEYS = serverKeypairFromHex("22".repeat(32));
const PLAYER = PLAYER_KEYS.pubkey;
const RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  // A wide interest radius keeps the observer in range while the walker crosses the arena.
  interest: { enterRadius: 100, exitRadius: 110, cellSize: 20 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};

class MockTransport implements SessionTransport {
  readonly messages: Array<{ type: string; payload: unknown }> = [];
  send(type: "world:interest" | "world:event", payload: unknown): void {
    this.messages.push({ type, payload });
  }
  latest(type: "world:interest" | "world:event"): any {
    return [...this.messages].reverse().find((message) => message.type === type)?.payload;
  }
}

interface WalkPayload {
  moveX: number;
  moveZ: number;
  sprint?: JsonValue;
  jump?: JsonValue;
}

async function makeRuntime(label: string, collision?: WorldDefinition["collision"]) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-walk-${label}-`));
  const world: WorldDefinition = {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    ...(collision === undefined ? {} : { collision }),
  };
  const config = resolveHostConfig({
    serverId: "walk-runtime",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    allowLegacyMove: true,
    ruleset: { gameId: "walk-runtime-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: [world],
  });
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld);
  const runtime = await WorldRuntime.create({ world: resolvedWorld, config, manifest });
  return { runtime, dataDir };
}

let authCounter = 0;

async function join(
  runtime: WorldRuntime,
  sessionId: string,
  transport: SessionTransport,
  keys: ServerKeypair,
  name: string,
): Promise<void> {
  authCounter += 1;
  const now = Math.floor(Date.now() / 1000);
  const auth = createPlayerSessionProofEvent(
    {
      purpose: "join",
      playerPubkey: keys.pubkey,
      serverId: runtime.config.serverId,
      worldId: runtime.world.worldId,
      shardId: runtime.world.shardId,
      nonce: `walk-auth-${authCounter}`,
      issuedAt: now,
      expiresAt: now + 120,
    },
    keys.secretKey,
    { now },
  );
  const joined = await runtime.joinSession(sessionId, transport, { pubkey: keys.pubkey, name, auth });
  assert.equal(joined.ok, true, `join failed: ${JSON.stringify(joined)}`);
}

let commandCounter = 0;

function commandFor(
  runtime: WorldRuntime,
  playerPubkey: string,
  type: string,
  payload: JsonValue,
  overrides: Partial<CommandEnvelope> = {},
): CommandEnvelope {
  commandCounter += 1;
  return {
    protocolVersion: "creaton-game-world/0.1",
    commandId: `walk-cmd-${commandCounter}`,
    playerPubkey,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type,
    payload,
    issuedAt: Math.floor(Date.now() / 1000),
    ...overrides,
  };
}

function selfOf(transport: MockTransport): { pubkey: string; x: number; z: number; y: number } {
  return transport.latest("world:interest").self;
}

function observedBy(transport: MockTransport, pubkey = PLAYER): { x: number; z: number; y: number } | undefined {
  return transport.latest("world:interest").players.find((player: any) => player.pubkey === pubkey);
}

/** Send one `walk` command and assert it was accepted. */
async function walkOnce(
  runtime: WorldRuntime,
  sessionId: string,
  input: WalkPayload,
  overrides: Partial<CommandEnvelope> = {},
) {
  const payload: Record<string, JsonValue> = { moveX: input.moveX, moveZ: input.moveZ };
  if (input.sprint !== undefined) payload.sprint = input.sprint;
  if (input.jump !== undefined) payload.jump = input.jump;
  const outcome = await runtime.handleCommand(sessionId, commandFor(runtime, PLAYER, "walk", payload, overrides));
  assert.equal(outcome.ok, true, `walk should succeed: ${JSON.stringify(outcome)}`);
  if (!outcome.ok) throw new Error("walk command was rejected");
  return outcome;
}

/** Hold input by sending a fresh `walk` every tick, as the client does. */
async function holdWalk(runtime: WorldRuntime, sessionId: string, ticks: number, input: WalkPayload): Promise<void> {
  for (let tick = 0; tick < ticks; tick += 1) {
    await walkOnce(runtime, sessionId, input);
    runtime.tick(50);
  }
}

/** Send one legacy absolute `move` command and assert it was accepted. */
async function legacyMove(runtime: WorldRuntime, sessionId: string, payload: JsonValue) {
  const outcome = await runtime.handleCommand(sessionId, commandFor(runtime, PLAYER, "move", payload));
  assert.equal(outcome.ok, true, `legacy move should succeed: ${JSON.stringify(outcome)}`);
  if (!outcome.ok) throw new Error("legacy move was rejected");
  return outcome;
}

test("walk moves at walk and sprint speeds and zero input decelerates to a stop", async () => {
  const { runtime, dataDir } = await makeRuntime("speed");
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "speed-a", a, PLAYER_KEYS, "Walker");
    await join(runtime, "speed-b", b, OBSERVER_KEYS, "Watcher");
    runtime.tick(50);
    assert.equal(selfOf(a).z, 0);

    // Hold forward input at the client tick rate; the first ticks include acceleration.
    await holdWalk(runtime, "speed-a", 8, { moveX: 0, moveZ: 1 });
    let start = selfOf(a).z;
    await holdWalk(runtime, "speed-a", 4, { moveX: 0, moveZ: 1 });
    let speed = (selfOf(a).z - start) / 0.2;
    assert.ok(Math.abs(speed - 3.2) < 0.06, `walk speed should be ~3.2, got ${speed}`);
    // The observer receives the accepted x/z, not just self.
    const seen = observedBy(b);
    assert.ok(seen, "observer should see the walker");
    assert.equal(seen.x, selfOf(a).x);
    assert.equal(seen.z, selfOf(a).z);

    await holdWalk(runtime, "speed-a", 8, { moveX: 0, moveZ: 1, sprint: true });
    start = selfOf(a).z;
    await holdWalk(runtime, "speed-a", 4, { moveX: 0, moveZ: 1, sprint: true });
    speed = (selfOf(a).z - start) / 0.2;
    assert.ok(Math.abs(speed - 5.2) < 0.06, `sprint speed should be ~5.2, got ${speed}`);

    // Sprint is per-command: dropping the flag returns to walk speed.
    await holdWalk(runtime, "speed-a", 6, { moveX: 0, moveZ: 1 });
    start = selfOf(a).z;
    await holdWalk(runtime, "speed-a", 4, { moveX: 0, moveZ: 1 });
    speed = (selfOf(a).z - start) / 0.2;
    assert.ok(Math.abs(speed - 3.2) < 0.06, `dropping sprint should return to walk speed, got ${speed}`);

    // Zero input decelerates to rest; without new commands the player stays stopped.
    await walkOnce(runtime, "speed-a", { moveX: 0, moveZ: 0 });
    for (let tick = 0; tick < 8; tick += 1) runtime.tick(50);
    const stopped = selfOf(a);
    for (let tick = 0; tick < 4; tick += 1) runtime.tick(50);
    assert.deepEqual(selfOf(a), stopped);
    const stoppedForObserver = observedBy(b);
    assert.ok(stoppedForObserver);
    assert.equal(stoppedForObserver.x, stopped.x);
    assert.equal(stoppedForObserver.z, stopped.z);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("walk input goes stale after four unrenewed ticks and decelerates to a stop", async () => {
  const { runtime, dataDir } = await makeRuntime("stale");
  try {
    const a = new MockTransport();
    await join(runtime, "stale-a", a, PLAYER_KEYS, "Stale");
    runtime.tick(50);

    // One walk command at the origin, then silence (as if packets stopped arriving).
    await walkOnce(runtime, "stale-a", { moveX: 0, moveZ: 1 });
    const zs: number[] = [selfOf(a).z];
    for (let tick = 0; tick < 9; tick += 1) {
      runtime.tick(50);
      zs.push(selfOf(a).z);
    }
    const step = (tick: number): number => (zs[tick + 1] ?? 0) - (zs[tick] ?? 0);

    // Ticks 1-4 still use the held input, reaching full walk speed by the fourth.
    assert.ok(Math.abs(step(3) - 3.2 * 0.05) < 1e-6, `tick 4 should still walk at full speed, got ${step(3)}`);
    // Tick 5 is past the stale window: horizontal input is cleared and deceleration begins.
    assert.ok(step(4) < step(3) * 0.85, `stale input should decelerate on tick 5, got ${step(4)} after ${step(3)}`);
    assert.ok(step(4) > 0.05, "deceleration should not stop instantaneously");
    assert.ok(step(5) < step(4), "deceleration should continue on the next tick");
    assert.ok(step(6) < 0.005, `player should be nearly stopped by tick 7, got ${step(6)}`);
    assert.equal(step(7), 0, "player should be at rest by tick 8");
    assert.equal(step(8), 0, "player should stay at rest");

    // A fresh walk re-arms input after the stale window.
    const stoppedZ = zs[9] ?? 0;
    await walkOnce(runtime, "stale-a", { moveX: 0, moveZ: 1 });
    runtime.tick(50);
    assert.ok(selfOf(a).z > stoppedZ, "a fresh walk should move the player again");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("walk jump is host-authoritative: the arc broadcasts, double jumps are ignored and landing allows another jump", async () => {
  const { runtime, dataDir } = await makeRuntime("jump");
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "jump-a", a, PLAYER_KEYS, "Jumper");
    await join(runtime, "jump-b", b, OBSERVER_KEYS, "Watcher");
    runtime.tick(50);
    assert.equal(selfOf(a).y, 0);
    assert.equal(observedBy(b)?.y, 0);

    // Stationary jump: XZ input is zero and the jump flag is consumed by the next tick.
    await walkOnce(runtime, "jump-a", { moveX: 0, moveZ: 0, jump: true });
    let maxSelfY = 0;
    let maxObservedY = 0;
    let requestedSecondJump = false;
    let landed = false;
    for (let tick = 0; tick < 40; tick += 1) {
      runtime.tick(50);
      const self = selfOf(a);
      const observed = observedBy(b);
      assert.ok(observed, "observer should keep seeing the jumper");
      maxSelfY = Math.max(maxSelfY, self.y);
      maxObservedY = Math.max(maxObservedY, observed.y);
      if (!requestedSecondJump && self.y > 0.35) {
        // Asking to jump again while airborne must be ignored.
        requestedSecondJump = true;
        await walkOnce(runtime, "jump-a", { moveX: 0, moveZ: 0, jump: true });
      }
      if (requestedSecondJump && self.y === 0) {
        landed = true;
        break;
      }
    }
    assert.equal(requestedSecondJump, true, "the first jump should leave the ground");
    assert.equal(landed, true, "the character should land");
    // A single JUMP_SPEED 5.4 / GRAVITY 16 arc peaks near 0.91 m; a double jump would exceed 1.05 m.
    assert.ok(maxSelfY > 0.75 && maxSelfY < 1.05, `single-jump peak expected, got ${maxSelfY}`);
    assert.ok(maxObservedY > 0.75, `observer should see the jump, got ${maxObservedY}`);
    assert.ok(Math.abs(maxObservedY - maxSelfY) < 1e-9, "self and observer should see the same arc");
    assert.equal(selfOf(a).y, 0);
    assert.equal(observedBy(b)?.y, 0);
    assert.deepEqual({ x: selfOf(a).x, z: selfOf(a).z }, { x: 0, z: 0 });

    // The ignored airborne press was consumed, so landing does not auto-jump.
    runtime.tick(50);
    runtime.tick(50);
    assert.equal(selfOf(a).y, 0, "an ignored airborne jump must not fire after landing");

    // Landing restores the ability to jump again.
    await walkOnce(runtime, "jump-a", { moveX: 0, moveZ: 0, jump: true });
    runtime.tick(50);
    assert.ok(selfOf(a).y > 0.1, "a fresh walk jump after landing should rise");
    assert.ok((observedBy(b)?.y ?? 0) > 0.1, "the observer should see the second jump");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("walk collides with configured boxes, slides along a face and still clamps to world bounds", async () => {
  const { runtime, dataDir } = await makeRuntime("box", {
    boxes: [{ id: "crate", minX: 2, maxX: 4, minZ: -1, maxZ: 1 }],
    circles: [],
  });
  try {
    const a = new MockTransport();
    await join(runtime, "box-a", a, PLAYER_KEYS, "Walker");
    runtime.tick(50);
    const contactX = 2 - PLAYER_RADIUS;

    // Straight into the box: the centre stops one player radius short of its face.
    await holdWalk(runtime, "box-a", 40, { moveX: 1, moveZ: 0 });
    let self = selfOf(a);
    assert.ok(Math.abs(self.x - contactX) < 1e-4, `expected x≈${contactX}, got ${self.x}`);
    assert.ok(self.x <= contactX + 1e-6, "player must not penetrate the box");
    assert.equal(self.z, 0);
    assert.equal(isPositionFree(runtime.collisionWorld, self.x, self.z, PLAYER_RADIUS), true);

    // Diagonal input into the box: x stays at the face while z keeps sliding.
    const faceX = self.x;
    await holdWalk(runtime, "box-a", 8, { moveX: 1, moveZ: 1 });
    self = selfOf(a);
    assert.ok(Math.abs(self.x - faceX) < 1e-6, `x should stay at the face, got ${self.x}`);
    assert.ok(self.z > 0.5, `z should slide along the box, got ${self.z}`);
    assert.ok(self.z < 1.3, `the slide check should stay beside the box, got z=${self.z}`);
    assert.equal(isPositionFree(runtime.collisionWorld, self.x, self.z, PLAYER_RADIUS), true);

    // Bounds still hold in controller mode; the centre clamps at ±boundsHalfExtent.
    await holdWalk(runtime, "box-a", 260, { moveX: -1, moveZ: -1 });
    self = selfOf(a);
    assert.ok(Math.abs(self.x + 24) < 1e-6, `expected x≈-24, got ${self.x}`);
    assert.ok(Math.abs(self.z + 24) < 1e-6, `expected z≈-24, got ${self.z}`);
    assert.ok(self.x >= -24 - 1e-6 && self.z >= -24 - 1e-6, "bounds must hold");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("walk rejects invalid input, enforces not_joined and does not re-apply duplicate command ids", async () => {
  const { runtime, dataDir } = await makeRuntime("validation");
  try {
    const a = new MockTransport();
    await join(runtime, "val-a", a, PLAYER_KEYS, "Validator");
    runtime.tick(50);

    const invalidPayloads: JsonValue[] = [
      {},
      [],
      { moveX: 1 },
      { moveZ: 1 },
      { moveX: "1", moveZ: 0 },
      { moveX: 0, moveZ: "0" },
      { moveX: null, moveZ: 0 },
      { moveX: Number.POSITIVE_INFINITY, moveZ: 0 },
      { moveX: 0, moveZ: Number.NaN },
    ];
    for (const payload of invalidPayloads) {
      const result = await runtime.handleCommand("val-a", commandFor(runtime, PLAYER, "walk", payload));
      assert.equal(result.ok, false, `payload ${JSON.stringify(payload)} should be rejected`);
      if (!result.ok) {
        assert.equal(result.code, "invalid_walk");
        assert.equal(result.error, "Walk needs finite moveX/moveZ input.");
      }
    }
    // Rejected commands neither move the player nor arm input.
    const before = selfOf(a);
    runtime.tick(50);
    assert.deepEqual(selfOf(a), before);

    const unknownSession = await runtime.handleCommand(
      "no-such-session",
      commandFor(runtime, PLAYER, "walk", { moveX: 0, moveZ: 0 }),
    );
    assert.equal(unknownSession.ok, false);
    if (!unknownSession.ok) assert.equal(unknownSession.code, "not_joined");

    // Duplicate command id returns the cached success and does not refresh stale input.
    const firstCommand = commandFor(runtime, PLAYER, "walk", { moveX: 0, moveZ: 1 }, { commandId: "walk-dup-1" });
    const first = await runtime.handleCommand("val-a", firstCommand);
    assert.equal(first.ok, true);
    assert.equal(first.duplicate, undefined);
    if (first.ok) assert.deepEqual(first.result, { accepted: true });
    for (let tick = 0; tick < 4; tick += 1) runtime.tick(50);
    const beforeReplay = selfOf(a).z;
    assert.ok(beforeReplay > 0.4, `four held ticks should move the walker, got z=${beforeReplay}`);

    const replay = await runtime.handleCommand("val-a", firstCommand);
    assert.equal(replay.ok, true);
    assert.equal(replay.duplicate, true);
    if (replay.ok) assert.deepEqual(replay.result, { accepted: true });
    runtime.tick(50);
    const stepAfterReplay = selfOf(a).z - beforeReplay;
    // If the replay had re-armed the input, stale would reset and this tick would still walk
    // at 3.2 m/s (0.16 m). Without re-application the input is stale and decelerates (~0.117 m).
    assert.ok(stepAfterReplay < 0.14, `duplicate must not re-apply input, step was ${stepAfterReplay}`);
    assert.ok(stepAfterReplay > 0.05, "the player should still decelerate rather than stop instantly");

    // A replayed jump command after landing must not jump again (cached success only).
    for (let tick = 0; tick < 8; tick += 1) runtime.tick(50);
    const jumpCommand = commandFor(
      runtime,
      PLAYER,
      "walk",
      { moveX: 0, moveZ: 0, jump: true },
      { commandId: "walk-dup-jump" },
    );
    const jumpFirst = await runtime.handleCommand("val-a", jumpCommand);
    assert.equal(jumpFirst.ok, true);
    runtime.tick(50);
    assert.ok(selfOf(a).y > 0.1, "first jump command should leave the ground");
    for (let tick = 0; tick < 30 && selfOf(a).y > 0; tick += 1) runtime.tick(50);
    assert.equal(selfOf(a).y, 0);
    const jumpReplay = await runtime.handleCommand("val-a", jumpCommand);
    assert.equal(jumpReplay.ok, true);
    assert.equal(jumpReplay.duplicate, true);
    runtime.tick(50);
    assert.equal(selfOf(a).y, 0, "a replayed jump command must not jump again");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("walk clamps direction components and only boolean true flags count as sprint or jump", async () => {
  const { runtime, dataDir } = await makeRuntime("flags");
  try {
    const a = new MockTransport();
    await join(runtime, "flag-a", a, PLAYER_KEYS, "Flags");
    runtime.tick(50);

    // Components above 1 are clamped, so moveZ: 5 moves at walk speed, not five times it.
    await holdWalk(runtime, "flag-a", 8, { moveX: 0, moveZ: 5 });
    let start = selfOf(a).z;
    await holdWalk(runtime, "flag-a", 4, { moveX: 0, moveZ: 5 });
    let speed = (selfOf(a).z - start) / 0.2;
    assert.ok(Math.abs(speed - 3.2) < 0.06, `moveZ:5 should clamp to walk speed, got ${speed}`);

    // A truthy but non-boolean sprint flag does not sprint.
    start = selfOf(a).z;
    await holdWalk(runtime, "flag-a", 4, { moveX: 0, moveZ: 1, sprint: 1 });
    speed = (selfOf(a).z - start) / 0.2;
    assert.ok(Math.abs(speed - 3.2) < 0.06, `sprint:1 should not sprint, got ${speed}`);

    // A truthy but non-boolean jump flag does not leave the ground.
    await walkOnce(runtime, "flag-a", { moveX: 0, moveZ: 0 });
    for (let tick = 0; tick < 8; tick += 1) runtime.tick(50);
    for (const jump of [1, "true"] as JsonValue[]) {
      await walkOnce(runtime, "flag-a", { moveX: 0, moveZ: 0, jump });
      for (let tick = 0; tick < 3; tick += 1) {
        runtime.tick(50);
        assert.equal(selfOf(a).y, 0, `jump:${JSON.stringify(jump)} must not jump`);
      }
    }
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("switching legacy move -> walk -> legacy move preserves accepted position and vertical state", async () => {
  const { runtime, dataDir } = await makeRuntime("switch");
  try {
    const a = new MockTransport();
    await join(runtime, "switch-a", a, PLAYER_KEYS, "Switcher");
    runtime.tick(50);

    // Legacy move, then a legacy jump left airborne.
    const firstMove = await legacyMove(runtime, "switch-a", { x: 5, z: 3, yaw: 0.4 });
    assert.deepEqual(firstMove.result, { x: 5, z: 3, yaw: 0.4 });
    await legacyMove(runtime, "switch-a", { x: 5, z: 3, jump: true });
    runtime.tick(50);
    runtime.tick(50);
    const legacyAirY = selfOf(a).y;
    assert.ok(legacyAirY > 0.3, `legacy jump should be airborne, got ${legacyAirY}`);

    // First walk enters controller mode without teleporting or restarting the arc.
    await walkOnce(runtime, "switch-a", { moveX: 0, moveZ: 0 });
    runtime.tick(50);
    let self = selfOf(a);
    assert.deepEqual({ x: self.x, z: self.z }, { x: 5, z: 3 });
    assert.equal(runtime.state.players[PLAYER]!.yaw, 0.4, "entering controller mode should keep the accepted facing");
    assert.ok(self.y > legacyAirY, `controller should continue the rising arc, got ${self.y} after ${legacyAirY}`);
    assert.ok(self.y - legacyAirY < 0.35, "entering controller mode must not jump vertically");

    // Finish the arc in controller mode.
    for (let tick = 0; tick < 30 && selfOf(a).y > 0; tick += 1) runtime.tick(50);
    assert.equal(selfOf(a).y, 0);

    // Controller-mode walking updates accepted XZ and yaw.
    await holdWalk(runtime, "switch-a", 8, { moveX: 0, moveZ: 1 });
    self = selfOf(a);
    assert.equal(self.x, 5);
    assert.ok(self.z > 4, `walk should advance z, got ${self.z}`);
    assert.equal(runtime.state.players[PLAYER]!.yaw, 0);
    const walkedZ = self.z;

    // Legacy move takes over: position is accepted, vertical state is handed back and
    // the old walk intent is cleared so a legacy tick does not keep walking.
    const backMove = await legacyMove(runtime, "switch-a", { x: 8, z: 4, yaw: 0.5 });
    assert.deepEqual(backMove.result, { x: 8, z: 4, yaw: 0.5 });
    runtime.tick(50);
    self = selfOf(a);
    assert.deepEqual({ x: self.x, z: self.z, y: self.y }, { x: 8, z: 4, y: 0 });
    assert.equal(self.z, 4, "cleared walk input must not keep moving in legacy mode");
    assert.equal(runtime.state.players[PLAYER]!.yaw, 0.5);
    assert.ok(walkedZ > 4);

    // Controller -> legacy while airborne continues from the controller's height/velocity.
    await legacyMove(runtime, "switch-a", { x: 8, z: 4, jump: true });
    runtime.tick(50);
    runtime.tick(50);
    assert.ok(selfOf(a).y > 0.3, "legacy jump should be airborne before the hand-off");
    await walkOnce(runtime, "switch-a", { moveX: 0, moveZ: 0 });
    runtime.tick(50);
    const beforeLegacy = selfOf(a).y;
    assert.ok(beforeLegacy > 0.3);
    await legacyMove(runtime, "switch-a", { x: 8, z: 4 });
    runtime.tick(50);
    self = selfOf(a);
    assert.ok(self.y > beforeLegacy, `legacy should continue the rising arc, got ${self.y} after ${beforeLegacy}`);
    assert.ok(self.y - beforeLegacy < 0.35, "hand-off must not jump vertically");
    assert.deepEqual({ x: self.x, z: self.z }, { x: 8, z: 4 });

    // Manual vertical simulation resumes and lands at 0; it is not double-integrated.
    for (let tick = 0; tick < 30 && selfOf(a).y > 0; tick += 1) runtime.tick(50);
    assert.equal(selfOf(a).y, 0);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});
