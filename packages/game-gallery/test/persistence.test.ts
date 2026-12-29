import assert from "node:assert/strict";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { JsonFileStore } from "@creaton/game-world-sdk";
import {
  GalleryRuntime,
  validateGallerySave,
  type GalleryRuntimeStore,
  type GallerySave,
  type GalleryTagView,
  type GalleryWorldDefinition,
} from "../src/index.js";
import {
  ALLOW_ALL,
  MockTransport,
  PLAYER_A,
  PLAYER_A_KEYS,
  authFor,
  buildHost,
  commandFor,
  joinAs,
  makeClock,
  openRuntime,
  tempDir,
  type TestClock,
} from "./support.js";

const WALL: GalleryWorldDefinition = { worldId: "gallery", name: "The Tag Wall", kind: "gallery" };

function savePath(dir: string): string {
  return path.join(dir, "worlds", "gallery.json");
}

function lockPath(dir: string): string {
  return path.join(dir, "worlds", "gallery.lock");
}

async function postTag(runtime: GalleryRuntime, sessionId: string, clock: TestClock, text: string) {
  return runtime.handleCommand(
    sessionId,
    commandFor(runtime, PLAYER_A, "postTag", { text }, clock.nowSeconds()),
  );
}

async function writeSave(dir: string, save: unknown): Promise<void> {
  await mkdir(path.join(dir, "worlds"), { recursive: true });
  await writeFile(savePath(dir), `${JSON.stringify(save, null, 2)}\n`, "utf8");
}

class FlakyStore implements GalleryRuntimeStore {
  saves = 0;
  failNext = 0;

  constructor(private readonly inner: GalleryRuntimeStore) {}

  load(): Promise<GallerySave | null> {
    return this.inner.load();
  }

  async save(snapshot: GallerySave): Promise<void> {
    this.saves += 1;
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new Error("disk full");
    }
    await this.inner.save(snapshot);
  }

  async whenIdle(): Promise<void> {
    await this.inner.whenIdle?.();
  }
}

async function withMutedErrors<T>(fn: () => Promise<T>): Promise<T> {
  const original = console.error;
  console.error = () => undefined;
  try {
    return await fn();
  } finally {
    console.error = original;
  }
}

test("players, tags, clock and ledger persist across dispose and reopen", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { worlds: [WALL] });
  const runtime = await openRuntime(host, { clock });
  let reopened: GalleryRuntime | undefined;
  try {
    const authA = authFor(runtime, PLAYER_A_KEYS, clock.nowSeconds());
    const transportA = new MockTransport();
    assert.deepEqual(
      await runtime.joinSession("s-a", transportA, { pubkey: PLAYER_A, name: "Ada", auth: authA }),
      { ok: true },
    );
    const posted = await postTag(runtime, "s-a", clock, "persisted note");
    assert.equal(posted.ok, true);
    const tag = (posted as { ok: true; result: unknown }).result as GalleryTagView;
    assert.deepEqual(transportA.latest("world:interest").tags, [tag]);

    // Advance the world clock and record ledger entries of every kind, then let
    // one tick schedule its background save and await an explicit flush.
    runtime.tick(500);
    assert.equal(runtime.clock.tick, 5);
    assert.equal(runtime.clock.elapsedSeconds, 0.5);
    await runtime.flush();
    assert.equal(runtime.ledger.consumeNonce("host-portal-nonce"), true);
    assert.equal(runtime.ledger.consumeExport("host-export-id"), true);
    assert.equal(runtime.ledger.consumeAuthProof("host-proof-id"), true);
    runtime.markDirty();
    await runtime.flush();

    // Saving uses `dataDir/worlds/<worldId>.json` with the documented shape.
    const savedRaw = await readFile(savePath(dir), "utf8");
    const saved = JSON.parse(savedRaw) as Record<string, any>;
    assert.deepEqual(Object.keys(saved).sort(), [
      "clock",
      "kind",
      "ledger",
      "players",
      "rulesetHash",
      "schemaVersion",
      "shardId",
      "tags",
      "worldId",
    ]);
    assert.equal(saved.schemaVersion, 1);
    assert.equal(saved.worldId, "gallery");
    assert.equal(saved.shardId, "main");
    assert.equal(saved.kind, "gallery");
    assert.equal(saved.rulesetHash, host.manifest.rulesetHash);
    assert.deepEqual(saved.clock, { seed: "gallery", tickRateHz: 10, elapsedSeconds: 0.5, tick: 5 });
    assert.deepEqual(saved.ledger.portalNonces, ["host-portal-nonce"]);
    assert.deepEqual(saved.ledger.usedExports, ["host-export-id"]);
    assert.deepEqual(saved.ledger.usedAuthProofs.slice().sort(), [authA.id, "host-proof-id"].sort());
    assert.equal(saved.players[PLAYER_A].name, "Ada");
    assert.equal(saved.players[PLAYER_A].pubkey, PLAYER_A);
    assert.equal(saved.players[PLAYER_A].joinedAt, clock.nowSeconds());
    assert.deepEqual(saved.tags, [
      { id: tag.id, text: tag.text, authorPubkey: tag.authorPubkey, createdAt: tag.createdAt },
    ]);
    assert.equal(validateGallerySave(saved), true);

    await runtime.dispose();
    assert.equal(runtime.lockPath, lockPath(dir));
    await assert.rejects(() => access(lockPath(dir)));

    // Reopen with the same host config: tags, players, clock and ledger return.
    reopened = await openRuntime(host, { clock });
    const reopenedRuntime = reopened;
    assert.equal(reopenedRuntime.tagCount, 1);
    assert.equal(reopenedRuntime.clock.tick, 5);
    assert.equal(reopenedRuntime.clock.elapsedSeconds, 0.5);
    assert.equal(reopenedRuntime.state.players[PLAYER_A]?.name, "Ada");
    assert.equal(reopenedRuntime.state.tags[0]?.text, "persisted note");
    assert.equal(reopenedRuntime.ledger.hasNonce("host-portal-nonce"), true);
    assert.equal(reopenedRuntime.ledger.hasExport("host-export-id"), true);
    assert.equal(reopenedRuntime.ledger.hasAuthProof("host-proof-id"), true);
    assert.equal(reopenedRuntime.ledger.hasAuthProof(authA.id), true);

    // The used join proof is still single-use after restart...
    const replay = await reopenedRuntime.joinSession("s-a-replay", new MockTransport(), {
      pubkey: PLAYER_A,
      name: "Ada",
      auth: authA,
    });
    assert.deepEqual(replay, { ok: false, reason: "auth_replayed" });
    // ...a fresh proof joins into the restored wall and sees the persisted tag.
    const transport = new MockTransport();
    const joined = await joinAs(reopenedRuntime, transport, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a-2" });
    assert.deepEqual(joined.result, { ok: true });
    assert.deepEqual(
      transport.latest("world:interest").tags.map((view: GalleryTagView) => view.text),
      ["persisted note"],
    );
    assert.equal(reopenedRuntime.state.tags[0]?.id, tag.id);
  } finally {
    await runtime.dispose().catch(() => undefined);
    await reopened?.dispose().catch(() => undefined);
  }
});

test("a second writer is refused while the lock is held and a failed open releases it", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { worlds: [WALL] });
  const runtime = await openRuntime(host, { clock });
  try {
    assert.deepEqual((await joinAs(runtime, new MockTransport(), PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" })).result, {
      ok: true,
    });
    const posted = await postTag(runtime, "s-a", clock, "locked note");
    assert.equal(posted.ok, true);
    await runtime.flush();

    // A live holder blocks another writer for the same shard.
    await assert.rejects(() => openRuntime(host, { clock }), /world lock .* is held by live pid/);
    assert.equal(runtime.playerCount, 1);
    assert.equal(runtime.tagCount, 1);
  } finally {
    await runtime.dispose();
  }
  await assert.rejects(() => access(lockPath(dir)));

  const original: Record<string, any> = JSON.parse(await readFile(savePath(dir), "utf8"));

  // A snapshot that loads structurally but belongs to another ruleset is
  // rejected after the lock is taken; the failed open must release the lock.
  const wrongRuleset = { ...original, rulesetHash: "0".repeat(64) };
  await writeSave(dir, wrongRuleset);
  await assert.rejects(() => openRuntime(host, { clock }), /uses ruleset .*but this host runs/);
  await assert.rejects(() => access(lockPath(dir)));

  // With the original snapshot back, the shard opens again.
  await writeSave(dir, original);
  const reopened = await openRuntime(host, { clock });
  try {
    assert.equal(reopened.tagCount, 1);
    assert.equal(reopened.state.tags[0]?.text, "locked note");
  } finally {
    await reopened.dispose();
  }
});

test("snapshots from a different world, shard, ruleset or tick rate are refused; corrupt snapshots fail validation", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { worlds: [WALL] });
  const runtime = await openRuntime(host, { clock });
  try {
    assert.deepEqual((await joinAs(runtime, new MockTransport(), PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" })).result, {
      ok: true,
    });
    assert.equal((await postTag(runtime, "s-a", clock, "original note")).ok, true);
    await runtime.flush();
  } finally {
    await runtime.dispose();
  }
  const original = JSON.parse(await readFile(savePath(dir), "utf8")) as Record<string, any>;
  assert.equal(validateGallerySave(original), true);

  const cases: Array<{ name: string; save: unknown; host?: Parameters<typeof buildHost>[1]; pattern: RegExp }> = [
    {
      name: "different world",
      save: { ...original, worldId: "other-wall" },
      pattern: /belongs to a different world\/shard\/kind/,
    },
    {
      name: "different shard",
      save: { ...original, shardId: "shard-2" },
      pattern: /belongs to a different world\/shard\/kind/,
    },
    {
      name: "different ruleset",
      save: original,
      host: { ruleset: { gameId: "gallery-v2" } },
      pattern: /uses ruleset .*but this host runs/,
    },
    {
      name: "different tick rate",
      save: { ...original, clock: { ...original.clock, tickRateHz: 20 } },
      pattern: /uses tick rate 20, but this host runs 10/,
    },
    {
      name: "tag by an unknown player",
      save: { ...original, tags: [{ ...original.tags[0], authorPubkey: "f".repeat(64) }] },
      pattern: /failed validation/,
    },
    {
      name: "duplicate tag ids",
      save: { ...original, tags: [original.tags[0], { ...original.tags[0] }] },
      pattern: /failed validation/,
    },
    {
      name: "untagged text with control characters",
      save: { ...original, tags: [{ ...original.tags[0], text: "line\nbreak" }] },
      pattern: /failed validation/,
    },
    {
      name: "wrong schema version",
      save: { ...original, schemaVersion: 2 },
      pattern: /failed validation/,
    },
    {
      name: "missing ledger",
      save: { ...original, ledger: undefined },
      pattern: /failed validation/,
    },
  ];

  for (const entry of cases) {
    const caseDir = await tempDir(t);
    await writeSave(caseDir, entry.save);
    const caseHost = buildHost(caseDir, entry.host ?? {});
    await assert.rejects(() => openRuntime(caseHost, { clock }), entry.pattern, entry.name);
    // Every failed open released the single-writer lock.
    await assert.rejects(() => access(lockPath(caseDir)), entry.name);
  }

  // Sanity check: the unmodified snapshot opens in a fresh directory.
  const goodDir = await tempDir(t);
  await writeSave(goodDir, original);
  const goodHost = buildHost(goodDir, {});
  const good = await openRuntime(goodHost, { clock });
  try {
    assert.equal(good.tagCount, 1);
    assert.equal(good.state.tags[0]?.text, "original note");
  } finally {
    await good.dispose();
  }
});

test("flush persists clock and ledger, and retries cleanly after a failed write", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { worlds: [WALL] });
  const inner = new JsonFileStore<GallerySave>(savePath(dir), { validate: validateGallerySave });
  const flaky = new FlakyStore(inner);
  const runtime = await GalleryRuntime.create({
    world: host.world,
    config: host.config,
    manifest: host.manifest,
    moderation: ALLOW_ALL,
    now: clock.now,
    store: flaky,
    lock: null,
  });
  try {
    const auth = authFor(runtime, PLAYER_A_KEYS, clock.nowSeconds());
    const transport = new MockTransport();
    assert.deepEqual(
      await runtime.joinSession("s-a", transport, { pubkey: PLAYER_A, name: "Ada", auth }),
      { ok: true },
    );
    assert.equal(flaky.saves, 1); // join flushed the used proof before admitting

    runtime.clock.advance(0.5);
    runtime.ledger.consumeNonce("nonce-after-failure");
    runtime.ledger.consumeExport("export-after-failure");
    runtime.ledger.consumeAuthProof("proof-after-failure");
    runtime.markDirty();

    flaky.failNext = 1;
    await withMutedErrors(async () => {
      await assert.rejects(() => runtime.flush(), /disk full/);
    });
    assert.equal(flaky.saves, 2);
    // The failed write left the snapshot dirty; the on-disk copy is unchanged.
    const afterFailure = JSON.parse(await readFile(savePath(dir), "utf8")) as Record<string, any>;
    assert.equal(afterFailure.clock.tick, 0);
    assert.equal(afterFailure.clock.elapsedSeconds, 0);
    assert.deepEqual(afterFailure.ledger.portalNonces, []);
    assert.deepEqual(afterFailure.ledger.usedExports, []);
    assert.deepEqual(afterFailure.ledger.usedAuthProofs, [auth.id]);

    // The next flush retries the same snapshot and writes clock + ledger.
    await runtime.flush();
    assert.equal(flaky.saves, 3);
    const saved = JSON.parse(await readFile(savePath(dir), "utf8")) as Record<string, any>;
    assert.equal(saved.clock.tick, 5);
    assert.equal(saved.clock.elapsedSeconds, 0.5);
    assert.deepEqual(saved.ledger.portalNonces, ["nonce-after-failure"]);
    assert.deepEqual(saved.ledger.usedExports, ["export-after-failure"]);
    assert.deepEqual(
      saved.ledger.usedAuthProofs.slice().sort(),
      [auth.id, "proof-after-failure"].sort(),
    );
    assert.equal(saved.players[PLAYER_A].name, "Ada");

    // A clean runtime is a no-op and does not write again.
    await runtime.flush();
    assert.equal(flaky.saves, 3);
  } finally {
    await runtime.dispose();
  }
});

test("join flushes the proof ledger before admission; a storage failure admits nobody and stays single-use", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { worlds: [WALL] });
  const inner = new JsonFileStore<GallerySave>(savePath(dir), { validate: validateGallerySave });
  const flaky = new FlakyStore(inner);
  const runtime = await GalleryRuntime.create({
    world: host.world,
    config: host.config,
    manifest: host.manifest,
    moderation: ALLOW_ALL,
    now: clock.now,
    store: flaky,
    lock: null,
  });
  try {
    const auth = authFor(runtime, PLAYER_A_KEYS, clock.nowSeconds());
    const transport = new MockTransport();
    flaky.failNext = 1;
    const failed = await withMutedErrors(() =>
      runtime.joinSession("s-a", transport, { pubkey: PLAYER_A, name: "Ada", auth }),
    );
    assert.deepEqual(failed, { ok: false, reason: "auth_ledger_unavailable" });
    assert.equal(runtime.playerCount, 0);
    assert.deepEqual(runtime.activePubkeys, []);
    assert.deepEqual(Object.keys(runtime.state.players), []);
    assert.equal(transport.messages.length, 0);
    assert.equal(runtime.ledger.hasAuthProof(auth.id), true); // consumed in this process
    assert.equal(flaky.saves, 1);

    // The proof is still single-use in this process even though its durable
    // write is pending; retrying it is a replay, not a second admission.
    const retry = await runtime.joinSession("s-a-retry", new MockTransport(), {
      pubkey: PLAYER_A,
      name: "Ada",
      auth,
    });
    assert.deepEqual(retry, { ok: false, reason: "auth_replayed" });
    assert.equal(runtime.playerCount, 0);
    assert.equal(flaky.saves, 1);

    // A fresh proof succeeds once storage recovers; the retry flush persists
    // both the previously consumed id and the new one.
    const fresh = authFor(runtime, PLAYER_A_KEYS, clock.nowSeconds());
    assert.deepEqual(
      await runtime.joinSession("s-a-fresh", new MockTransport(), { pubkey: PLAYER_A, name: "Ada", auth: fresh }),
      { ok: true },
    );
    assert.equal(runtime.playerCount, 1);
    assert.equal(flaky.saves, 2);
    // The admission itself is marked dirty after the proof flush; the next
    // flush persists the new player record together with both used proofs.
    await runtime.flush();
    assert.equal(flaky.saves, 3);
    const saved = JSON.parse(await readFile(savePath(dir), "utf8")) as Record<string, any>;
    assert.deepEqual(
      saved.ledger.usedAuthProofs.slice().sort(),
      [auth.id, fresh.id].sort(),
    );
    assert.equal(saved.players[PLAYER_A]?.name, "Ada");
    assert.equal(runtime.ledger.hasAuthProof(auth.id), true);
    assert.equal(runtime.ledger.hasAuthProof(fresh.id), true);
  } finally {
    await runtime.dispose();
  }
});

test("create rejects a world id that is not a resolved gallery id before touching storage", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { worlds: [WALL] });
  const escaped = { ...host.world, worldId: "../escape" };
  await assert.rejects(
    () =>
      GalleryRuntime.create({
        world: escaped,
        config: host.config,
        manifest: host.manifest,
        moderation: ALLOW_ALL,
        now: clock.now,
        lock: null,
      }),
    /resolved gallery world with a valid worldId/,
  );
  await assert.rejects(() => access(savePath(dir)));
});

test("dispose flushes and releases the lock; a closed runtime rejects joins and commands; dispose is idempotent", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { worlds: [WALL] });
  const runtime = await openRuntime(host, { clock });
  let reopened: GalleryRuntime | undefined;
  try {
    const joined = await joinAs(runtime, new MockTransport(), PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    assert.deepEqual(joined.result, { ok: true });
    const posted = await postTag(runtime, "s-a", clock, "before close");
    assert.equal(posted.ok, true);
    await runtime.dispose();
    await assert.rejects(() => access(lockPath(dir)));

    const afterClose = authFor(runtime, PLAYER_A_KEYS, clock.nowSeconds());
    assert.deepEqual(
      await runtime.joinSession("s-a-after", new MockTransport(), {
        pubkey: PLAYER_A,
        name: "Ada",
        auth: afterClose,
      }),
      { ok: false, reason: "host_closed" },
    );
    // Rejecting a closed join does not consume the proof.
    assert.equal(runtime.ledger.hasAuthProof(afterClose.id), false);

    const cmd = commandFor(runtime, PLAYER_A, "postTag", { text: "after close" }, clock.nowSeconds(), {
      commandId: "closed-command",
    });
    const closedResult = await runtime.handleCommand("s-a", cmd);
    assert.deepEqual(
      { ok: closedResult.ok, code: closedResult.ok ? undefined : closedResult.code, commandId: closedResult.commandId },
      { ok: false, code: "host_closed", commandId: "closed-command" },
    );
    assert.equal(runtime.tagCount, 1);

    // Calling dispose again is safe and does not throw.
    await runtime.dispose();
    await assert.rejects(() => access(lockPath(dir)));

    // The tag written before dispose is visible after a fresh open.
    reopened = await openRuntime(host, { clock });
    assert.equal(reopened.tagCount, 1);
    const transport = new MockTransport();
    const joinedAgain = await joinAs(reopened, transport, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a-2" });
    assert.deepEqual(joinedAgain.result, { ok: true });
    assert.deepEqual(
      transport.latest("world:interest").tags.map((view: GalleryTagView) => view.text),
      ["before close"],
    );
  } finally {
    await runtime.dispose().catch(() => undefined);
    await reopened?.dispose().catch(() => undefined);
  }
});
