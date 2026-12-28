import assert from "node:assert/strict";
import { test } from "node:test";
import { InterestGrid, seededRandom, WorldClock, type InterestEntity } from "../src/index.js";

interface Spot extends InterestEntity {
  label: string;
}

function spot(id: string, x: number, z = 0): Spot {
  return { id, x, z, label: id };
}

test("interest grid returns only nearby entities and pages delta as entered/left", () => {
  const grid = new InterestGrid<Spot>({ enterRadius: 10, exitRadius: 12.5, cellSize: 8 });
  grid.upsert(spot("near", 5, 0));
  grid.upsert(spot("edge", 9.9, 0));
  grid.upsert(spot("far", 13, 0));
  grid.upsert(spot("far-z", 0, 30));

  const first = grid.updateObserver("player", { x: 0, z: 0 });
  assert.deepEqual(first.visible.map((entity) => entity.id), ["edge", "near"]);
  assert.deepEqual(first.entered.map((entity) => entity.id), ["edge", "near"]);
  assert.deepEqual(first.left, []);

  // Between enter and exit radius the entity stays visible: no flicker.
  const second = grid.updateObserver("player", { x: 0, z: 0 });
  assert.deepEqual(second.entered, []);
  assert.deepEqual(second.left, []);
  grid.upsert(spot("near", 11.5, 0));
  const hysteresis = grid.updateObserver("player", { x: 0, z: 0 });
  assert.deepEqual(hysteresis.visible.map((entity) => entity.id), ["edge", "near"]);

  // Past exit radius it leaves; a new entity outside enter radius does not enter yet.
  grid.upsert(spot("near", 13, 0));
  grid.upsert(spot("edge", 12.6, 0));
  const third = grid.updateObserver("player", { x: 0, z: 0 });
  assert.deepEqual(third.visible, []);
  assert.deepEqual(third.left, ["edge", "near"]);

  grid.upsert(spot("edge", 9.9, 0));
  const fourth = grid.updateObserver("player", { x: 0, z: 0 });
  assert.deepEqual(fourth.visible.map((entity) => entity.id), ["edge"]);
  assert.deepEqual(grid.visibleIds("player"), ["edge"]);

  // Proximity query is a pure radius query, used for server-side rules.
  assert.deepEqual(grid.query({ x: 0, z: 0 }, 10).map((entity) => entity.id), ["edge"]);
  assert.deepEqual(grid.query({ x: 13, z: 0 }, 10).map((entity) => entity.id), ["edge", "far", "near"]);
});

test("interest grid handles long distances, observers leaving and observers not seeing themselves", () => {
  const grid = new InterestGrid<Spot>({ enterRadius: 20, cellSize: 16 });
  for (let index = 0; index < 100; index += 1) grid.upsert(spot(`far-${index}`, 1000 + index, 1000));
  grid.upsert(spot("observer-as-entity", 0, 0));
  grid.upsert(spot("friend", 1.5, 0));

  const update = grid.updateObserver("observer-as-entity", { x: 0, z: 0 });
  assert.deepEqual(update.visible.map((entity) => entity.id), ["friend"]);
  assert.equal(grid.removeObserver("observer-as-entity").length, 1);
  assert.equal(grid.observerCount, 0);
  assert.deepEqual(grid.updateObserver("observer-as-entity", { x: 0, z: 0 }).entered.map((entity) => entity.id), ["friend"]);

  grid.upsert(spot("friend", 100, 0));
  assert.deepEqual(grid.updateObserver("observer-as-entity", { x: 0, z: 0 }).left, ["friend"]);
  assert.equal(grid.remove("friend"), true);
  assert.equal(grid.remove("friend"), false);
});

test("seeded random is deterministic and clock ticks at a fixed rate", () => {
  const a = seededRandom("world-seed");
  const b = seededRandom("world-seed");
  const c = seededRandom("other-seed");
  assert.equal(a(), b());
  assert.notEqual(a(), c());

  const clock = new WorldClock({ seed: "seed", tickRateHz: 10 });
  assert.equal(clock.tick, 0);
  assert.equal(clock.advance(0.25), 2);
  assert.equal(clock.advance(0.8), 10);
  assert.equal(clock.elapsedSeconds, 1.05);
  const restored = WorldClock.fromSnapshot(clock.snapshot());
  assert.deepEqual(restored.snapshot(), clock.snapshot());
  assert.throws(() => clock.advance(-1), /non-negative/);
  assert.equal(clock.random() instanceof Function, true);
});
