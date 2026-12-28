import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  CommandRouter,
  IdempotencyCache,
  InstanceLock,
  JsonFileStore,
  MemorySnapshotStore,
  withInstanceLock,
} from "../src/index.js";
import type { CommandEnvelope } from "@creaton/game-framework";

test("JSON snapshot store persists, restarts, serializes concurrent writes and rejects corrupt files", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-sdk-store-"));
  try {
    const file = path.join(dir, "world.json");
    const store = new JsonFileStore<{ count: number }>(file);
    assert.equal(await store.load(), null);
    await store.save({ count: 1 });
    assert.deepEqual(await store.load(), { count: 1 });

    await Promise.all([store.save({ count: 2 }), store.save({ count: 3 })]);
    assert.deepEqual(await new JsonFileStore<{ count: number }>(file).load(), { count: 3 });
    const files = await readdir(dir);
    assert.deepEqual(files, ["world.json"]);

    await writeFile(file, "{not json", "utf8");
    await assert.rejects(() => store.load(), /not valid JSON/);

    const memory = new MemorySnapshotStore<{ count: number }>();
    await memory.save({ count: 7 });
    assert.deepEqual(await memory.load(), { count: 7 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("JSON snapshot store can validate restored data", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-sdk-validate-"));
  try {
    const file = path.join(dir, "world.json");
    const store = new JsonFileStore<{ count: number }>(file, {
      validate: (value): value is { count: number } =>
        typeof value === "object" && value !== null && Number.isInteger((value as { count?: unknown }).count),
    });
    await store.save({ count: 1 });
    assert.deepEqual(await store.load(), { count: 1 });
    await writeFile(file, JSON.stringify({ count: "bad" }), "utf8");
    await assert.rejects(() => store.load(), /failed validation/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("instance lock enforces a single writer and reclaims stale lock files", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-sdk-lock-"));
  try {
    const lockPath = path.join(dir, "world.lock");
    const first = new InstanceLock(lockPath);
    await first.acquire();
    assert.equal(first.isHeld, true);
    const second = new InstanceLock(lockPath);
    await assert.rejects(() => second.acquire(), /held by live pid/);
    assert.equal(second.isHeld, false);
    await first.release();
    await second.acquire();
    await second.release();

    await writeFile(lockPath, JSON.stringify({ pid: 2147483647, acquiredAt: 0 }), "utf8");
    const third = new InstanceLock(lockPath);
    await third.acquire();
    await third.release();

    await assert.rejects(
      () =>
        withInstanceLock(lockPath, async () => {
          throw new Error("boom");
        }),
      /boom/,
    );
    await third.acquire();
    await third.release();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("command router validates, deduplicates and returns the original success on replay", async () => {
  let nowMs = 0;
  const cache = new IdempotencyCache({ ttlMs: 1000, maxPerPlayer: 2, now: () => nowMs });
  const router = new CommandRouter<{ count: number }>(
    { worldId: "plaza", shardId: "main", rulesetHash: "b".repeat(64) },
    cache,
  );
  let invocations = 0;
  router.register("inc", ({ state, command }) => {
    invocations += 1;
    state.count += 1;
    return { ok: true, result: { count: state.count, by: command.playerPubkey } };
  });
  const state = { count: 0 };
  const command: CommandEnvelope = {
    protocolVersion: "creaton-game-world/0.1",
    commandId: "cmd-1",
    playerPubkey: "a".repeat(64),
    worldId: "plaza",
    shardId: "main",
    rulesetHash: "b".repeat(64),
    type: "inc",
    payload: {},
    issuedAt: 500,
  };
  const options = { now: 500, authenticatedPlayerPubkey: "a".repeat(64) };

  const first = await router.handle(state, command, options);
  assert.deepEqual(first, { ok: true, result: { count: 1, by: "a".repeat(64) } });
  const replay = await router.handle(state, command, options);
  assert.deepEqual(replay, { ok: true, result: { count: 1, by: "a".repeat(64) }, duplicate: true });
  assert.equal(invocations, 1);
  assert.equal(state.count, 1);

  assert.equal((await router.handle(state, { ...command, commandId: "cmd-2" }, options)).ok, true);
  assert.equal(state.count, 2);
  // The cache is bounded per player: a third distinct command evicts the oldest entry.
  assert.equal((await router.handle(state, { ...command, commandId: "cmd-3" }, options)).ok, true);
  assert.equal(state.count, 3);
  const evicted = await router.handle(state, { ...command, commandId: "cmd-1" }, options);
  assert.equal(evicted.ok, true);
  assert.equal(state.count, 4);

  // TTL expiry permits a retry to execute again.
  const fresh = { ...command, commandId: "cmd-4" };
  assert.equal((await router.handle(state, fresh, options)).ok, true);
  assert.equal(state.count, 5);
  nowMs = 1001;
  assert.equal((await router.handle(state, fresh, options)).ok, true);
  assert.equal(state.count, 6);
  assert.equal(invocations, 6);
});

test("command router rejects mismatched identity, world, shard, ruleset and unknown types", async () => {
  const router = new CommandRouter<{ count: number }>({
    worldId: "plaza",
    shardId: "main",
    rulesetHash: "b".repeat(64),
  });
  let called = 0;
  router.register("inc", () => {
    called += 1;
    return { ok: true, result: 1 };
  });
  const command: CommandEnvelope = {
    protocolVersion: "creaton-game-world/0.1",
    commandId: "cmd-1",
    playerPubkey: "a".repeat(64),
    worldId: "plaza",
    shardId: "main",
    rulesetHash: "b".repeat(64),
    type: "inc",
    payload: {},
    issuedAt: 500,
  };
  const state = { count: 0 };
  const options = { now: 500 };
  assert.deepEqual(await router.handle(state, command, { ...options, authenticatedPlayerPubkey: "c".repeat(64) }), {
    ok: false,
    error: "not_authenticated_as_player",
    code: "identity_mismatch",
  });
  assert.equal((await router.handle(state, { ...command, worldId: "garden" }, options)).ok, false);
  assert.equal((await router.handle(state, { ...command, shardId: "other" }, options)).ok, false);
  assert.equal((await router.handle(state, { ...command, rulesetHash: "c".repeat(64) }, options)).ok, false);
  assert.equal((await router.handle(state, { ...command, type: "unknown" }, options)).ok, false);
  assert.equal(called, 0);

  const failRouter = new CommandRouter<{ count: number }>({
    worldId: "plaza",
    shardId: "main",
    rulesetHash: "b".repeat(64),
  });
  let failures = 0;
  failRouter.register("fail", () => {
    failures += 1;
    return { ok: false, error: "not_ready", code: "not_ready" };
  });
  assert.equal((await failRouter.handle(state, { ...command, type: "fail" }, options)).ok, false);
  assert.equal((await failRouter.handle(state, { ...command, type: "fail" }, options)).ok, false);
  assert.equal(failures, 2);
});
