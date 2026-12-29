import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AnimationStateMachine,
  CharacterController,
  FarmModel,
  GRAVITY,
  JUMP_SPEED,
  NavigationGrid,
  PathFollower,
  PLAYER_RADIUS,
  moveWithCollisions,
  type CollisionWorld,
} from "../src/index.ts";

const OPEN_BOUNDS = { minX: -10, maxX: 10, minZ: -10, maxZ: 10 };
const OPEN_WORLD: CollisionWorld = {
  bounds: OPEN_BOUNDS,
  boxes: [],
  circles: [],
};

test("package root exports the shared gameplay surface", () => {
  assert.equal(typeof CharacterController, "function");
  assert.equal(typeof moveWithCollisions, "function");
  assert.equal(typeof AnimationStateMachine, "function");
  assert.equal(typeof NavigationGrid, "function");
  assert.equal(typeof PathFollower, "function");
  assert.equal(typeof FarmModel, "function");
  assert.equal(PLAYER_RADIUS, 0.38);
  assert.equal(JUMP_SPEED, 5.4);
  assert.equal(GRAVITY, 16);
});

test("the default controller radius keeps the player PLAYER_RADIUS inside bounds", () => {
  const world: CollisionWorld = {
    bounds: { ...OPEN_BOUNDS, maxX: 1 },
    boxes: [],
    circles: [],
  };
  const controller = new CharacterController(world);
  for (let i = 0; i < 180; i++) {
    controller.update(1 / 60, { moveX: 1, moveZ: 0, sprint: true });
  }
  assert.ok(Math.abs(controller.state.x - (1 - PLAYER_RADIUS)) < 1e-6);
  assert.equal(controller.events.collided, true);
});

test("collision and animation rules run without a runtime", () => {
  const openMove = moveWithCollisions(OPEN_WORLD, 0, 0, 2, 0, PLAYER_RADIUS);
  assert.ok(Math.abs(openMove.x - 2) < 1e-9);

  const walledWorld: CollisionWorld = {
    bounds: OPEN_BOUNDS,
    boxes: [{ minX: 1, maxX: 2, minZ: -5, maxZ: 5 }],
    circles: [],
  };
  const blocked = moveWithCollisions(walledWorld, 0, 0, 3, 0, PLAYER_RADIUS);
  assert.equal(blocked.hitX, true);
  assert.ok(blocked.x <= 1 - PLAYER_RADIUS + 1e-9);

  const animation = new AnimationStateMachine();
  assert.equal(animation.snapshot.state, "idle");
  assert.equal(animation.update(1 / 60, { speed: 3, grounded: true }).state, "walk");
  animation.triggerUse();
  assert.equal(animation.snapshot.state, "use");
});

test("navigation and farm models are usable from the package root", () => {
  const grid = new NavigationGrid({ minX: 0, maxX: 4, minZ: 0, maxZ: 4 });
  const path = grid.findPath({ x: 0.5, z: 0.5 }, { x: 3.5, z: 3.5 });
  assert.ok(path.length > 1);
  const follower = new PathFollower();
  follower.setPath(path);
  follower.update(1);
  assert.equal(follower.state.done, false);

  let now = 0;
  const farm = new FarmModel([{ id: "plot", x: 0, z: 0 }], {
    growSeconds: 1,
    now: () => now,
  });
  assert.equal(farm.apply("plot", "till").ok, true);
  assert.equal(farm.apply("plot", "plant").ok, true);
  assert.equal(farm.apply("plot", "water").ok, true);
  now = 1;
  farm.tick();
  assert.equal(farm.apply("plot", "harvest").ok, true);
  assert.equal(farm.inventory.turnip, 1);
});
