import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FLOOR_Y,
  MAX_JUMPS,
  PLAYER_RADIUS,
  WORLD_HALF,
  applyMovement,
  resolvePosition,
} from "../server/movement.js";

test("movement resolves the circle inside the arena and out of obstacles", () => {
  const edge = resolvePosition(999, -999);
  assert.equal(edge.x, WORLD_HALF - PLAYER_RADIUS);
  assert.equal(edge.z, -(WORLD_HALF - PLAYER_RADIUS));
  // The first wall is centred at (-1.92, -6.9), half-extents 1.25 x 0.45.
  const pushed = resolvePosition(-1.92, -6.9);
  const insideBox =
    Math.abs(pushed.x + 1.92) < 1.25 && Math.abs(pushed.z + 6.9) < 0.45;
  assert.equal(insideBox, false);
  assert.ok(
    Math.hypot(pushed.x + 1.92, pushed.z + 6.9) >= PLAYER_RADIUS - 1e-6,
  );
});

test("a jump leaves the floor, double-jumps, and gravity returns to the floor", () => {
  const player = { x: 0, y: FLOOR_Y, z: 0, yaw: 0, vy: 0, jumps: MAX_JUMPS };
  applyMovement(player, { moveX: 0, moveZ: 0, yaw: 0, jump: true });
  assert.ok(player.y > FLOOR_Y);
  assert.equal(player.jumps, MAX_JUMPS - 1);
  applyMovement(player, { moveX: 0, moveZ: 0, yaw: 0, jump: false });
  applyMovement(player, { moveX: 0, moveZ: 0, yaw: 0, jump: true });
  assert.equal(player.jumps, 0);
  for (let i = 0; i < 180; i += 1)
    applyMovement(player, { moveX: 0, moveZ: 0, yaw: 0, jump: false });
  assert.equal(player.y, FLOOR_Y);
  assert.equal(player.vy, 0);
  assert.equal(player.jumps, MAX_JUMPS);
});

test("movement is fixed-step and respects walls", () => {
  const player = { x: 0, y: FLOOR_Y, z: 0, yaw: 0, vy: 0, jumps: MAX_JUMPS };
  for (let i = 0; i < 60; i += 1)
    applyMovement(player, { moveX: 0, moveZ: -1, yaw: 0, jump: false });
  assert.ok(Math.abs(player.z + 5) < 0.01);
  assert.equal(player.x, 0);
});
