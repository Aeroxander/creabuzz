import assert from "node:assert/strict";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import {
  createExportEnvelope,
  verifyExportEnvelope,
  type ExportEnvelope,
  type SoftExportPayload,
} from "@creaton/game-framework";
import { issuePortalTicket } from "@creaton/game-world-sdk";
import {
  HubRuntime,
  MAX_SAVE_HISTORY,
  hubStateHash,
  validateHubSave,
  type HubRuntimeStore,
  type HubSave,
  type HubWorldDefinition,
} from "../src/index.js";
import {
  MockTransport,
  NOW,
  PLAYER_A,
  PLAYER_A_KEYS,
  PLAYER_B,
  PLAYER_B_KEYS,
  PLAYER_C,
  authFor,
  buildHost,
  commandFor,
  joinAs,
  makeClock,
  openRuntime,
  tempDir,
  TWO_PORTALS,
  type TestClock,
  type TestHost,
} from "./support.js";

const WORLD: HubWorldDefinition = {
  worldId: "commons",
  name: "The Commons",
  kind: "hub",
  portals: TWO_PORTALS,
  props: [{ id: "seed-bench", kind: "bench", x: 2, z: 3, yaw: 90, scale: 1, color: "#8b5e3c" }],
};

function savePath(dir: string): string {
  return path.join(dir, "worlds", "commons.json");
}

function lockPath(dir: string): string {
  return path.join(dir, "worlds", "commons.lock");
}

async function writeSave(dir: string, save: unknown): Promise<void> {
  await mkdir(path.join(dir, "worlds"), { recursive: true });
  await writeFile(savePath(dir), `${JSON.stringify(save, null, 2)}\n`, "utf8");
}

class FlakyStore implements HubRuntimeStore {
  saves = 0;
  failNext = 0;

  constructor(private readonly inner: HubRuntimeStore) {}

  load(): Promise<HubSave | null> {
    return this.inner.load();
  }

  async save(snapshot: HubSave): Promise<void> {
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

async function edit(
  runtime: HubRuntime,
  sessionId: string,
  clock: TestClock,
  type: string,
  payload: unknown,
) {
  return runtime.handleCommand(
    sessionId,
    commandFor(runtime, PLAYER_A, type, payload as never, clock.nowSeconds()),
  );
}

test("props, history, players, positions, clock and ledger persist across dispose and reopen", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { worlds: [WORLD] });
  const runtime = await openRuntime(host, { clock });
  let reopened: HubRuntime | undefined;
  try {
    const transportA = new MockTransport();
    const authA = authFor(runtime, PLAYER_A_KEYS, clock.nowSeconds());
    assert.deepEqual(
      await runtime.joinSession("s-a", transportA, { pubkey: PLAYER_A, name: "Ada", auth: authA }),
      { ok: true },
    );
    const moved = await runtime.handleCommand(
      "s-a",
      commandFor(runtime, PLAYER_A, "move", { x: 3, z: 4, yaw: 90 }, clock.nowSeconds()),
    );
    assert.equal(moved.ok, true);
    clock.advanceSeconds(1);
    const placed = await edit(runtime, "s-a", clock, "submitPrompt", { text: "place bench at 4 -3" });
    assert.equal(placed.ok, true);
    if (!placed.ok) return;
    assert.equal((placed as any).revision, 1);
    await edit(runtime, "s-a", clock, "submitPrompt", { text: "move prop-1 to 5 5" });
    const rolled = await edit(runtime, "s-a", clock, "rollback", { toRevision: 1 });
    assert.equal(rolled.ok, true);
    if (!rolled.ok) return;
    assert.equal((rolled as any).revision, 3);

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
      "history",
      "kind",
      "ledger",
      "players",
      "props",
      "revision",
      "rulesetHash",
      "shardId",
      "version",
      "worldId",
    ]);
    assert.equal(saved.version, 1);
    assert.equal(saved.worldId, "commons");
    assert.equal(saved.shardId, "main");
    assert.equal(saved.kind, "hub");
    assert.equal(saved.rulesetHash, host.manifest.rulesetHash);
    assert.deepEqual(saved.clock, { seed: "commons", tickRateHz: 10, elapsedSeconds: 0.5, tick: 5 });
    assert.deepEqual(saved.ledger.portalNonces, ["host-portal-nonce"]);
    assert.deepEqual(saved.ledger.usedExports, ["host-export-id"]);
    assert.deepEqual(saved.ledger.usedAuthProofs.slice().sort(), [authA.id, "host-proof-id"].sort());
    assert.equal(saved.revision, 3);
    assert.equal(saved.history.length, 4);
    assert.equal(saved.history[3].rollbackOf, 1);
    assert.equal(saved.history[3].stateHash, hubStateHash(3, saved.props));
    assert.equal(validateHubSave(saved), true);
    assert.equal(saved.players[PLAYER_A].name, "Ada");
    assert.equal(saved.players[PLAYER_A].x, 3);
    assert.equal(saved.players[PLAYER_A].z, 4);
    assert.equal(saved.players[PLAYER_A].yaw, 90);
    assert.equal(saved.players[PLAYER_A].joinedAt, NOW);
    assert.deepEqual(saved.props, [
      { id: "seed-bench", kind: "bench", x: 2, z: 3, yaw: 90, scale: 1, color: "#8b5e3c" },
      { id: "prop-1", kind: "bench", x: 4, z: -3, yaw: 0, scale: 1, color: "#8b5e3c" },
    ]);

    const expectedHash = runtime.state.history[3]!.stateHash;
    await runtime.dispose();
    await assert.rejects(access(lockPath(dir)), /ENOENT/);

    // A restart keeps the committed props and history, the clock, players and ledger.
    reopened = await openRuntime(host, { clock });
    assert.equal(reopened.state.revision, 3);
    assert.deepEqual(reopened.state.props, saved.props);
    assert.equal(reopened.state.history.length, 4);
    assert.equal(reopened.state.history[3]!.stateHash, expectedHash);
    assert.deepEqual(reopened.state.history[3]!.props, saved.props);
    assert.equal(reopened.clock.tick, 5);
    assert.equal(reopened.clock.elapsedSeconds, 0.5);
    assert.equal(reopened.ledger.hasNonce("host-portal-nonce"), true);
    assert.equal(reopened.ledger.hasAuthProof(authA.id), true);
    assert.equal(reopened.state.players[PLAYER_A]!.name, "Ada");
    assert.equal(reopened.state.players[PLAYER_A]!.x, 3);
    assert.equal(reopened.state.players[PLAYER_A]!.z, 4);

    // The history survives a restart: a rollback to a revision from before the restart works.
    const transportB = new MockTransport();
    await joinAs(reopened, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    const afterRestart = await reopened.handleCommand(
      "s-b",
      commandFor(reopened, PLAYER_B, "rollback", { toRevision: 0 }, clock.nowSeconds()),
    );
    assert.equal(afterRestart.ok, true);
    if (!afterRestart.ok) return;
    assert.equal((afterRestart as any).revision, 4);
    assert.equal((afterRestart as any).rollbackOf, 0);
    assert.deepEqual(reopened.state.props, [
      { id: "seed-bench", kind: "bench", x: 2, z: 3, yaw: 90, scale: 1, color: "#8b5e3c" },
    ]);
    assert.deepEqual(transportB.latest("world:interest").props, reopened.state.props);
  } finally {
    await runtime.dispose().catch(() => undefined);
    await reopened?.dispose().catch(() => undefined);
  }
});

test("the single-writer lock refuses a second open and a failed open releases it", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { worlds: [WORLD] });
  const runtime = await openRuntime(host, { clock });
  try {
    await assert.rejects(openRuntime(host, { clock }), /held by live pid/);
  } finally {
    await runtime.dispose();
  }
  await assert.rejects(access(lockPath(dir)), /ENOENT/);

  // A corrupt snapshot fails the open and must not leave the lock behind.
  await mkdir(path.join(dir, "worlds"), { recursive: true });
  await writeFile(savePath(dir), "{ not json", "utf8");
  await assert.rejects(openRuntime(host, { clock }), /not valid JSON/);
  await assert.rejects(access(lockPath(dir)), /ENOENT/);

  // A structurally invalid snapshot fails validation and releases the lock too.
  await writeFile(savePath(dir), JSON.stringify({ version: 1 }), "utf8");
  await assert.rejects(openRuntime(host, { clock }), /failed validation/);
  await assert.rejects(access(lockPath(dir)), /ENOENT/);
});

test("validateHubSave refuses tampered, foreign or inconsistent snapshots", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { worlds: [WORLD] });
  const runtime = await openRuntime(host, { clock });
  let saved: HubSave;
  try {
    await joinAs(runtime, new MockTransport(), PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await edit(runtime, "s-a", clock, "submitPrompt", { text: "place bench at 4 -3" });
    await edit(runtime, "s-a", clock, "submitPrompt", { text: "place tree at -4 -3" });
    await edit(runtime, "s-a", clock, "rollback", { toRevision: 1 });
    await runtime.flush();
    saved = JSON.parse(await readFile(savePath(dir), "utf8")) as HubSave;
    assert.equal(validateHubSave(saved), true);
  } finally {
    await runtime.dispose();
  }
  const clone = (): any => JSON.parse(JSON.stringify(saved));

  const tamperedHash = clone();
  tamperedHash.history[1].stateHash = "0".repeat(64);
  assert.equal(validateHubSave(tamperedHash), false);

  const tamperedProp = clone();
  tamperedProp.props[1].x = 9;
  assert.equal(validateHubSave(tamperedProp), false);

  const tamperedRevisionHash = clone();
  tamperedRevisionHash.history[3].stateHash = tamperedRevisionHash.history[2].stateHash;
  assert.equal(validateHubSave(tamperedRevisionHash), false);

  const wrongVersion = clone();
  wrongVersion.version = 2;
  assert.equal(validateHubSave(wrongVersion), false);

  const wrongKind = clone();
  wrongKind.kind = "gallery";
  assert.equal(validateHubSave(wrongKind), false);

  const badPropColor = clone();
  badPropColor.props[1].color = "#ABCDEF";
  assert.equal(validateHubSave(badPropColor), false);

  const badPropKind = clone();
  badPropKind.props[1].kind = "dragon";
  assert.equal(validateHubSave(badPropKind), false);

  const duplicatePropIds = clone();
  duplicatePropIds.props[1].id = duplicatePropIds.props[0].id;
  assert.equal(validateHubSave(duplicatePropIds), false);

  const tooManyProps = clone();
  tooManyProps.props = Array.from({ length: 65 }, (_, i) => ({
    id: `p-${i}`,
    kind: "cube",
    x: 0,
    z: 0,
    yaw: 0,
    scale: 1,
    color: "#ffffff",
  }));
  tooManyProps.history[3].props = tooManyProps.props;
  assert.equal(validateHubSave(tooManyProps), false);

  const historyMismatch = clone();
  historyMismatch.history = historyMismatch.history.slice(0, 3);
  assert.equal(validateHubSave(historyMismatch), false);

  const propsMismatch = clone();
  propsMismatch.props = [{ id: "other", kind: "cube", x: 0, z: 0, yaw: 0, scale: 1, color: "#ffffff" }];
  assert.equal(validateHubSave(propsMismatch), false);

  const rollbackMismatch = clone();
  rollbackMismatch.history[3].props[0].x = 1;
  rollbackMismatch.history[3].stateHash = hubStateHash(3, rollbackMismatch.history[3].props);
  rollbackMismatch.props = rollbackMismatch.history[3].props;
  assert.equal(validateHubSave(rollbackMismatch), false);

  const rollbackNotOlder = clone();
  rollbackNotOlder.history[3].rollbackOf = 3;
  assert.equal(validateHubSave(rollbackNotOlder), false);

  const rollbackWithOps = clone();
  rollbackWithOps.history[3].ops = [{ op: "removeProp", id: "prop-1" }];
  assert.equal(validateHubSave(rollbackWithOps), false);

  const nonAscending = clone();
  nonAscending.history[1].revision = 0;
  assert.equal(validateHubSave(nonAscending), false);

  const tooLongHistory = clone();
  while (tooLongHistory.history.length <= MAX_SAVE_HISTORY) {
    const last = tooLongHistory.history[tooLongHistory.history.length - 1];
    tooLongHistory.history.push({ ...last, revision: last.revision + 1 });
  }
  assert.equal(validateHubSave(tooLongHistory), false);

  const badPlayer = clone();
  badPlayer.players[PLAYER_A].yaw = 360;
  assert.equal(validateHubSave(badPlayer), false);

  const badPlayerName = clone();
  badPlayerName.players[PLAYER_A].name = "";
  assert.equal(validateHubSave(badPlayerName), false);

  const badLedger = clone();
  badLedger.ledger.portalNonces = "nope";
  assert.equal(validateHubSave(badLedger), false);

  const badClock = clone();
  badClock.clock.tickRateHz = 0;
  assert.equal(validateHubSave(badClock), false);
});

test("opening a snapshot from another ruleset, world or tick rate is refused", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { worlds: [WORLD] });
  const runtime = await openRuntime(host, { clock });
  try {
    await joinAs(runtime, new MockTransport(), PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await edit(runtime, "s-a", clock, "submitPrompt", { text: "place bench at 4 -3" });
    await runtime.flush();
  } finally {
    await runtime.dispose();
  }

  const otherRules = buildHost(dir, { worlds: [WORLD], ruleset: { gameId: "other-game" } });
  await assert.rejects(openRuntime(otherRules, { clock }), /uses ruleset .* but this host runs/);
  await assert.rejects(access(lockPath(dir)), /ENOENT/);

  const otherTick = buildHost(dir, {
    worlds: [{ ...WORLD, tickRateHz: 20 }],
  });
  await assert.rejects(openRuntime(otherTick, { clock }), /uses tick rate 10, but this host runs 20/);
  await assert.rejects(access(lockPath(dir)), /ENOENT/);

  const otherShard = buildHost(dir, { worlds: [{ ...WORLD, shardId: "shard-2" }] });
  await assert.rejects(openRuntime(otherShard, { clock }), /belongs to a different world\/shard\/kind/);
  await assert.rejects(access(lockPath(dir)), /ENOENT/);

  // The original host still opens and sees its committed props.
  const reopened = await openRuntime(host, { clock });
  try {
    assert.equal(reopened.state.revision, 1);
    assert.deepEqual(
      reopened.state.props.map((prop) => prop.id),
      ["seed-bench", "prop-1"],
    );
  } finally {
    await reopened.dispose();
  }
});

test("a failed flush keeps the world dirty for retry and blocks admitting a join", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { worlds: [WORLD] });
  const pathForStore = savePath(dir);
  const store = new FlakyStore(new (await import("@creaton/game-world-sdk")).JsonFileStore<HubSave>(pathForStore, {
    validate: validateHubSave,
  }));
  const runtime = await HubRuntime.create({
    world: host.world,
    config: host.config,
    manifest: host.manifest,
    now: clock.now,
    store,
    lock: null,
  });
  try {
    store.failNext = 1;
    const auth = authFor(runtime, PLAYER_A_KEYS, clock.nowSeconds());
    await withMutedErrors(async () => {
      assert.deepEqual(
        await runtime.joinSession("s-a", new MockTransport(), { pubkey: PLAYER_A, name: "Ada", auth }),
        { ok: false, reason: "auth_ledger_unavailable" },
      );
      assert.equal(runtime.playerCount, 0);

      // The proof stays consumed in this process; a retry with the same proof is refused.
      assert.deepEqual(
        await runtime.joinSession("s-b", new MockTransport(), { pubkey: PLAYER_A, name: "Ada", auth }),
        { ok: false, reason: "auth_replayed" },
      );
    });

    // A fresh proof joins after the disk recovers.
    const joined = await joinAs(runtime, new MockTransport(), PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    assert.deepEqual(joined.result, { ok: true });

    // A failed edit flush keeps the state dirty; the next flush persists it.
    // A failed durable write fails the edit with storage_unavailable and rolls
    // the in-memory revision back; a retry applies it once.
    await withMutedErrors(async () => {
      store.failNext = 1;
      const failed = await runtime.handleCommand(
        "s-b",
        commandFor(runtime, PLAYER_B, "submitPrompt", { text: "place bench at 4 -3" }, clock.nowSeconds()),
      );
      assert.equal(failed.ok, false);
      if (!failed.ok) assert.equal(failed.code, "storage_unavailable");
      assert.equal(runtime.state.revision, 0);
      assert.deepEqual(runtime.state.props.map((prop) => prop.id), ["seed-bench"]);

      const placed = await runtime.handleCommand(
        "s-b",
        commandFor(runtime, PLAYER_B, "submitPrompt", { text: "place bench at 4 -3" }, clock.nowSeconds()),
      );
      assert.equal(placed.ok, true);
      if (placed.ok) assert.equal((placed as any).revision, 1);

      // A background flush failure keeps the world dirty for retry.
      runtime.markDirty();
      store.failNext = 1;
      await assert.rejects(runtime.flush(), /disk full/);
      await runtime.flush();
    });
    const saved = JSON.parse(await readFile(pathForStore, "utf8")) as HubSave;
    assert.equal(saved.revision, 1);
    assert.deepEqual(saved.props.map((prop) => prop.id), ["seed-bench", "prop-1"]);
  } finally {
    await runtime.dispose();
  }
});

test("an acknowledged edit, prompt and rollback are already on disk when the command resolves", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { worlds: [WORLD] });
  const runtime = await openRuntime(host, { clock });
  const readDisk = async (): Promise<HubSave> =>
    JSON.parse(await readFile(savePath(dir), "utf8")) as HubSave;
  try {
    await joinAs(runtime, new MockTransport(), PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });

    const placed = await edit(runtime, "s-a", clock, "submitPrompt", { text: "place bench at 4 -3" });
    assert.equal(placed.ok, true);
    let disk = await readDisk();
    assert.equal(disk.revision, 1);
    assert.deepEqual(disk.props.map((prop) => prop.id), ["seed-bench", "prop-1"]);
    assert.equal(disk.history[disk.history.length - 1]!.prompt, "place bench at 4 -3");
    assert.equal(disk.history[disk.history.length - 1]!.stateHash, hubStateHash(1, disk.props));

    const edited = await edit(runtime, "s-a", clock, "edit", {
      ops: [{ op: "setProp", id: "prop-1", x: 6, yaw: 45 }],
    });
    assert.equal(edited.ok, true);
    disk = await readDisk();
    assert.equal(disk.revision, 2);
    assert.equal(disk.props[1]!.x, 6);
    assert.equal(disk.props[1]!.yaw, 45);

    const rolled = await edit(runtime, "s-a", clock, "rollback", { toRevision: 0 });
    assert.equal(rolled.ok, true);
    disk = await readDisk();
    assert.equal(disk.revision, 3);
    assert.deepEqual(disk.props.map((prop) => prop.id), ["seed-bench"]);
    assert.equal(disk.history[disk.history.length - 1]!.rollbackOf, 0);

    const undone = await edit(runtime, "s-a", clock, "submitPrompt", { text: "undo" });
    assert.equal(undone.ok, true);
    disk = await readDisk();
    assert.equal(disk.revision, 4);
    assert.deepEqual(disk.props.map((prop) => prop.id), ["seed-bench", "prop-1"]);

    // Every acked revision in a burst is on disk before its response returns,
    // with no explicit flush and no tick-driven save in between.
    for (let index = 0; index < 12; index += 1) {
      const result = await edit(runtime, "s-a", clock, "edit", {
        ops: [{ op: "setProp", id: "prop-1", x: index + 1 }],
      });
      assert.equal(result.ok, true, `edit ${index}`);
      disk = await readDisk();
      assert.equal(disk.revision, 5 + index, `disk revision after edit ${index}`);
      assert.equal(disk.props[1]!.x, index + 1);
      assert.equal(disk.history[disk.history.length - 1]!.revision, 5 + index);
    }
  } finally {
    await runtime.dispose();
  }
});

test("history trimming keeps the current state and hash and persists across restart", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { worlds: [WORLD] });
  const runtime = await openRuntime(host, { clock });
  let reopened: HubRuntime | undefined;
  try {
    await joinAs(runtime, new MockTransport(), PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    const total = 105;
    for (let i = 0; i < total; i += 1) {
      const result = await edit(runtime, "s-a", clock, "edit", {
        ops: [{ op: "setProp", id: "seed-bench", x: (i % 10) + 1, z: 1 }],
      });
      assert.equal(result.ok, true, `edit ${i}`);
    }
    assert.equal(runtime.state.revision, total);
    assert.equal(runtime.state.history.length, 100);
    assert.equal(runtime.state.history[0]!.revision, total - 99);
    const currentProps = runtime.state.props;
    const currentHash = runtime.state.history[runtime.state.history.length - 1]!.stateHash;
    assert.equal(currentHash, hubStateHash(total, currentProps));

    // A trimmed revision can no longer be rolled back to; a retained one can.
    const trimmed = await edit(runtime, "s-a", clock, "rollback", { toRevision: 0 });
    assert.equal(trimmed.ok, false);
    if (!trimmed.ok) assert.equal(trimmed.code, "revision_not_found");
    const retained = await edit(runtime, "s-a", clock, "rollback", { toRevision: total - 1 });
    assert.equal(retained.ok, true);
    if (!retained.ok) return;
    assert.equal((retained as any).revision, total + 1);
    assert.equal((retained as any).rollbackOf, total - 1);
    assert.equal(runtime.state.history.length, 100);
    assert.equal(runtime.state.history[0]!.revision, total + 1 - 99);
    assert.equal(runtime.state.history[99]!.stateHash, hubStateHash(total + 1, runtime.state.props));
    await runtime.flush();

    const saved = JSON.parse(await readFile(savePath(dir), "utf8")) as HubSave;
    assert.equal(saved.revision, total + 1);
    assert.equal(saved.history.length, 100);
    assert.equal(saved.history[0]!.revision, total + 1 - 99);
    assert.equal(saved.history[99]!.stateHash, hubStateHash(total + 1, saved.props));
    await runtime.dispose();
    reopened = await openRuntime(host, { clock });
    assert.equal(reopened.state.revision, total + 1);
    assert.equal(reopened.state.history.length, 100);
    assert.deepEqual(reopened.state.props, saved.props);
  } finally {
    await runtime.dispose().catch(() => undefined);
    await reopened?.dispose().catch(() => undefined);
  }
});

function softEntry(key: string, value: string, kind = "profile-name"): SoftExportPayload["entries"][number] {
  return { key, valueClass: "soft", kind, value };
}

function signedExport(
  source: TestHost,
  playerPubkey: string,
  entries: SoftExportPayload["entries"],
  exportId: string,
  exportedAt = NOW,
): ExportEnvelope {
  return createExportEnvelope(
    {
      exportId,
      playerPubkey,
      sourceServerId: source.config.serverId,
      sourceServerPubkey: source.keypair.pubkey,
      rulesetHash: source.manifest.rulesetHash,
      exportedAt,
      payload: { schema: "creaton.world.soft.v1", schemaVersion: 1, entries },
    },
    source.keypair.secretKey,
  );
}

test("soft exports carry only displayName and imports validate source, mode and replay", async (t) => {
  const sourceDir = await tempDir(t);
  const targetDir = await tempDir(t);
  const clock = makeClock();
  const sourceHost = buildHost(sourceDir, { serverId: "hub-source", worlds: [WORLD] });
  const targetHost = buildHost(targetDir, { serverId: "hub-target", worlds: [WORLD] });
  const source = await openRuntime(sourceHost, { clock });
  const target = await openRuntime(targetHost, { clock });
  try {
    assert.deepEqual(
      (await joinAs(source, new MockTransport(), PLAYER_A_KEYS, "Ada", clock, { sessionId: "src-a" })).result,
      { ok: true },
    );
    await edit(source, "src-a", clock, "submitPrompt", { text: "place bench at 4 -3" });
    const exportA = source.createPlayerExport(PLAYER_A, clock.nowSeconds());
    assert.equal(exportA.valueClass, "soft");
    assert.equal(exportA.playerPubkey, PLAYER_A);
    assert.equal(exportA.sourceServerId, "hub-source");
    assert.equal(exportA.sourceServerPubkey, sourceHost.keypair.pubkey);
    assert.equal(exportA.rulesetHash, source.rulesetHash);
    assert.deepEqual(exportA.payload, {
      schema: "creaton.world.soft.v1",
      schemaVersion: 1,
      entries: [{ key: "displayName", valueClass: "soft", kind: "profile-name", value: "Ada" }],
    });
    assert.equal(
      verifyExportEnvelope(exportA, {
        sourceManifest: sourceHost.manifest,
        expectedRulesetHash: source.rulesetHash,
        expectedPlayerPubkey: PLAYER_A,
        now: clock.nowSeconds(),
      }).ok,
      true,
    );
    assert.throws(() => source.createPlayerExport(PLAYER_B, clock.nowSeconds()), /player_not_found/);
    assert.equal(JSON.stringify(exportA.payload).includes("bench"), false);

    const imported = target.importSoft({
      envelope: exportA,
      mode: "new-character",
      sourceManifest: sourceHost.manifest,
      now: clock.nowSeconds(),
    });
    assert.deepEqual(imported, {
      ok: true,
      mode: "new-character",
      exportId: exportA.exportId,
      state: { displayName: "Ada" },
    });
    assert.equal(target.state.players[PLAYER_A]?.name, "Ada");
    assert.deepEqual(target.state.props.map((prop) => prop.id), ["seed-bench"]);
    assert.equal(target.state.revision, 0);
    assert.equal(target.ledger.hasExport(exportA.exportId), true);
    assert.deepEqual(
      target.importSoft({
        envelope: exportA,
        mode: "new-character",
        sourceManifest: sourceHost.manifest,
        now: clock.nowSeconds(),
      }),
      { ok: false, reason: "export_replayed" },
    );

    // Only displayName is accepted: an inventory key refuses the whole import without consuming it.
    const withInventory = signedExport(
      sourceHost,
      PLAYER_B,
      [softEntry("displayName", "Ben"), softEntry("inventory", "sword", "item")],
      "inv-export",
    );
    assert.deepEqual(
      target.importSoft({
        envelope: withInventory,
        mode: "new-character",
        sourceManifest: sourceHost.manifest,
        now: clock.nowSeconds(),
      }),
      { ok: false, reason: "unsupported_soft_field" },
    );
    assert.equal(target.ledger.hasExport("inv-export"), false);

    // Merge applies an agreeing display name and refuses a conflicting one.
    assert.deepEqual(
      (await joinAs(target, new MockTransport(), PLAYER_B_KEYS, "Ben", clock, { sessionId: "dst-b" })).result,
      { ok: true },
    );
    const mergeOk = signedExport(sourceHost, PLAYER_B, [softEntry("displayName", "Ben")], "merge-ok");
    assert.deepEqual(
      target.importSoft({ envelope: mergeOk, mode: "merge", sourceManifest: sourceHost.manifest, now: clock.nowSeconds() }),
      { ok: true, mode: "merge", exportId: "merge-ok", state: { displayName: "Ben" } },
    );
    const grace = signedExport(sourceHost, PLAYER_A, [softEntry("displayName", "Grace")], "grace-export");
    assert.deepEqual(
      target.importSoft({ envelope: grace, mode: "merge", sourceManifest: sourceHost.manifest, now: clock.nowSeconds() }),
      { ok: false, reason: "merge_conflict" },
    );
    assert.equal(target.state.players[PLAYER_A]?.name, "Ada");
    assert.equal(target.ledger.hasExport("grace-export"), false);

    // A visitor snapshot never touches local state; an unknown player creates no record.
    const visitorOnly = signedExport(sourceHost, PLAYER_C, [softEntry("displayName", "Dee")], "visitor-only");
    const visitor = target.importSoft({
      envelope: visitorOnly,
      mode: "visitor-snapshot",
      sourceManifest: sourceHost.manifest,
      now: clock.nowSeconds(),
    });
    assert.equal(visitor.ok, true);
    if (visitor.ok) assert.deepEqual(visitor.visitor?.state, { displayName: "Dee" });
    assert.equal(Object.hasOwn(target.state.players, PLAYER_C), false);
  } finally {
    await source.dispose();
    await target.dispose();
  }
});

test("portal tickets are consumed once and the nonce survives a restart", async (t) => {
  const sourceDir = await tempDir(t);
  const targetDir = await tempDir(t);
  const clock = makeClock();
  const sourceHost = buildHost(sourceDir, { serverId: "hub-source", worlds: [WORLD] });
  const targetHost = buildHost(targetDir, { serverId: "hub-target", worlds: [WORLD] });
  const target = await openRuntime(targetHost, { clock });
  let reopened: HubRuntime | undefined;
  const issue = (nonce: string) =>
    issuePortalTicket({
      sourceServerId: sourceHost.config.serverId,
      sourceSecretKey: sourceHost.keypair.secretKey,
      playerPubkey: PLAYER_A,
      playerSecretKey: PLAYER_A_KEYS.secretKey,
      targetManifest: targetHost.manifest,
      targetShardId: targetHost.world.shardId,
      nonce,
      now: clock.nowSeconds(),
    });
  try {
    const ticket = issue("portal-nonce-1");
    assert.equal(ticket.targetWorldId, "commons");
    assert.equal(ticket.targetShardId, "main");
    assert.equal(ticket.rulesetHash, target.rulesetHash);
    assert.deepEqual(target.acceptPortal(ticket, sourceHost.manifest, clock.nowSeconds()), { ok: true });
    assert.equal(target.ledger.hasNonce("portal-nonce-1"), true);
    assert.equal(target.state.revision, 0);
    assert.deepEqual(target.acceptPortal(ticket, sourceHost.manifest, clock.nowSeconds()), {
      ok: false,
      reason: "portal_nonce_replayed",
    });
    await target.flush();
    await target.dispose();
    reopened = await openRuntime(targetHost, { clock });
    assert.equal(reopened.ledger.hasNonce("portal-nonce-1"), true);
    assert.deepEqual(reopened.acceptPortal(ticket, sourceHost.manifest, clock.nowSeconds()), {
      ok: false,
      reason: "portal_nonce_replayed",
    });
    const fresh = issue("portal-nonce-2");
    assert.deepEqual(reopened.acceptPortal(fresh, sourceHost.manifest, clock.nowSeconds()), { ok: true });
  } finally {
    await target.dispose().catch(() => undefined);
    await reopened?.dispose().catch(() => undefined);
  }
});

test("health, validateManifest and snapshotSummary describe the runtime", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { worlds: [WORLD] });
  const runtime = await openRuntime(host, { clock });
  try {
    await joinAs(runtime, new MockTransport(), PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await edit(runtime, "s-a", clock, "submitPrompt", { text: "place bench at 4 -3" });
    clock.advanceSeconds(5);
    const health = runtime.health();
    assert.equal(health.ok, true);
    assert.equal(health.worldId, "commons");
    assert.equal(health.players, 1);
    assert.equal(health.capacity, 32);
    assert.equal(health.rulesetHash, runtime.rulesetHash);
    assert.equal(runtime.validateManifest().ok, true);
    assert.deepEqual(runtime.snapshotSummary(), {
      worldId: "commons",
      shardId: "main",
      players: 1,
      connected: 1,
      props: 2,
      revision: 1,
      tick: 0,
    });
    assert.deepEqual(runtime.activePubkeys, [PLAYER_A]);
  } finally {
    await runtime.dispose();
  }
});
