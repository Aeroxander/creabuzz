import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  FeatureRegistry,
  IdempotencyCache,
  InstanceLock,
  JsonFileStore,
  type WorldFeatureModule,
} from "../src/index.js";

test("the idempotency cache bounds player buckets with LRU eviction and per-player entry counts", () => {
  let now = 0;
  const cache = new IdempotencyCache({ maxPlayers: 3, maxPerPlayer: 2, ttlMs: 1000, now: () => now });
  cache.set("alice", "1", { ok: true, result: 1 });
  cache.set("alice", "2", { ok: true, result: 2 });
  cache.set("alice", "3", { ok: true, result: 3 });
  assert.equal(cache.playerCount, 1);
  assert.equal(cache.get("alice", "1"), undefined, "third entry evicts the oldest entry in the bucket");
  assert.deepEqual(cache.get("alice", "2"), { ok: true, result: 2 });
  assert.deepEqual(cache.get("alice", "3"), { ok: true, result: 3 });

  cache.set("bob", "1", { ok: true, result: 1 });
  cache.set("carol", "1", { ok: true, result: 1 });
  assert.equal(cache.playerCount, 3);
  // Writing to alice refreshes its recency, so bob is now the oldest bucket.
  cache.set("alice", "4", { ok: true, result: 4 });
  cache.set("dave", "1", { ok: true, result: 1 });
  assert.equal(cache.playerCount, 3);
  assert.equal(cache.get("bob", "1"), undefined, "the least-recently-written bucket is evicted");
  assert.deepEqual(cache.get("alice", "4"), { ok: true, result: 4 });
  assert.deepEqual(cache.get("dave", "1"), { ok: true, result: 1 });
  assert.deepEqual(cache.get("carol", "1"), { ok: true, result: 1 });

  now = 1001;
  assert.equal(cache.get("alice", "4"), undefined, "expired entries are pruned on read");
  assert.equal(cache.playerCount, 3, "the bucket still holds another lazily-pruned entry");
  assert.equal(cache.get("alice", "3"), undefined, "expired entries are pruned on read");
  assert.equal(cache.playerCount, 2, "empty buckets are dropped when their last entry expires");
});

test("a failed snapshot rename removes its temp file and leaves no leak", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-sdk-temp-cleanup-"));
  try {
    // Make the final path a non-empty directory so rename(temp, final) fails.
    const filePath = path.join(dir, "world.json");
    await mkdir(filePath);
    await writeFile(path.join(filePath, "keep"), "occupied", "utf8");
    const store = new JsonFileStore<{ count: number }>(filePath);
    await assert.rejects(store.save({ count: 1 }));
    await store.whenIdle();
    const entries = await readdir(dir);
    assert.deepEqual(entries, ["world.json"], "no .tmp file may remain after a failed rename");
    assert.deepEqual(await readdir(filePath), ["keep"], "the existing path must not be clobbered");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a lock path whose read fails is not mistaken for an absent holder", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-sdk-lock-io-"));
  try {
    const lockPath = path.join(dir, "world.lock");
    // open('wx') sees EEXIST for a directory; reading it fails with EISDIR. The
    // old code swallowed that read error and tried to reclaim the "empty" lock.
    await mkdir(lockPath);
    const lock = new InstanceLock(lockPath);
    await assert.rejects(lock.acquire(), (error: NodeJS.ErrnoException) => {
      assert.ok(
        error.code === "EISDIR" || error.code === "ENOTDIR" || error.code === "EACCES",
        `expected an I/O error to propagate, got ${String(error.code)}: ${error.message}`,
      );
      return true;
    });
    assert.equal(lock.isHeld, false);
    assert.deepEqual(await readdir(lockPath), [], "the unreadable lock path must be left untouched");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("feature ticks are synchronous and ordered before any await", () => {
  interface State {
    score: number;
  }
  const registry = new FeatureRegistry<State>();
  const order: string[] = [];
  const module = (id: string, delta: number): WorldFeatureModule<State> => ({
    id,
    onTick: (context) => {
      context.state.score += delta;
      order.push(id);
    },
  });
  registry.register(module("first", 1));
  registry.register(module("second", 2));
  const context = {
    state: { score: 0 },
    worldId: "plaza",
    shardId: "main",
    rulesetHash: "r",
    now: 1,
    tick: 1,
    emit: () => undefined,
  };
  const returned = registry.tick(context, 0.05);
  // No await: the mutations and ordering must be complete when tick() returns.
  assert.equal(returned, undefined);
  assert.deepEqual(order, ["first", "second"]);
  assert.equal(context.state.score, 3);
});
