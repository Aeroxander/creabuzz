import assert from "node:assert/strict";
import { test, mock } from "node:test";
import type { JsonValue } from "@creaton/game-framework";
import { validateWorldSave } from "@creaton/game-mmorpg";
import {
  joinSimPlayer,
  makeSimCommand,
  openSimRuntime,
  replaySimulation,
  runSimulation,
  SimStore,
  type SimOptions,
  type SimResult,
} from "../sim/harness.js";
import { stateHash } from "../sim/invariants.js";
import { resolveSimWorld, SIM_T0_MS, SIM_TICK_RATE_HZ, simPlayerKeys } from "../sim/world.js";

const STEP_MS = 1000 / SIM_TICK_RATE_HZ;

/** Run a reproduction of an earlier result, ensuring the same options and events. */
async function assertReplay(result: SimResult): Promise<void> {
  const replay = await replaySimulation({ options: result.options, events: result.events });
  assert.equal(replay.ok, true, `replay failed: ${JSON.stringify(replay.firstFailure)}`);
  assert.equal(replay.stateHash, result.stateHash, "replay state hash must match the original run");
  assert.deepEqual(replay.events, result.events, "replay must execute the same event log");
  assert.deepEqual(replay.commands, result.commands);
  assert.deepEqual(replay.coverage, result.coverage);
}

/** Silence the runtime's expected persist/auth error logging while injecting store failures. */
function expectErrorLogs(): () => void {
  const patched = mock.method(console, "error", () => undefined);
  return () => patched.mock.restore();
}

test("seeded simulations are deterministic and exact event replay reproduces state and counters", async () => {
  const first = await runSimulation({ seed: 7 });
  const second = await runSimulation({ seed: 7 });
  assert.equal(first.ok, true, JSON.stringify(first.firstFailure));
  assert.equal(second.ok, true, JSON.stringify(second.firstFailure));
  assert.deepEqual(first.events, second.events);
  assert.equal(first.stateHash, second.stateHash);
  assert.deepEqual(first.commands, second.commands);
  assert.deepEqual(first.coverage, second.coverage);
  assert.deepEqual(first.invariants, []);
  await assertReplay(first);
});

test("a seeded run exercises crops, seasons, quests, cooking, shipping, trades and tools", async () => {
  const result = await runSimulation({ seed: 12 });
  assert.equal(result.ok, true, JSON.stringify(result.firstFailure));
  assert.deepEqual(result.invariants, []);
  assert.ok(result.coverage.days >= 18, `expected most of the 20 simulated days, got ${result.coverage.days}`);
  assert.deepEqual(result.coverage.seasons, ["spring", "summer", "autumn", "winter"]);
  assert.ok(result.coverage.plantings >= 5, `plantings ${result.coverage.plantings}`);
  assert.ok(result.coverage.tills >= 2, `tills ${result.coverage.tills}`);
  assert.ok(result.coverage.waterings >= 5, `waterings ${result.coverage.waterings}`);
  assert.ok(result.coverage.harvests >= 5, `harvests ${result.coverage.harvests}`);
  assert.ok((result.coverage.plantedByCrop.turnip ?? 0) >= 1, "turnips should be planted for Bram's errand");
  assert.ok(Object.keys(result.coverage.harvestedByCrop).length >= 3, "at least three crop types should be harvested");
  assert.ok(result.coverage.seedTrades >= 5, `seed trades ${result.coverage.seedTrades}`);
  assert.ok(result.coverage.barterTrades >= 1, "barter trades should be attempted");
  assert.ok(result.coverage.cooks >= 1, `cooks ${result.coverage.cooks}`);
  assert.ok(result.coverage.eats >= 1, `eats ${result.coverage.eats}`);
  assert.ok(result.coverage.shipments >= 1, `shipments ${result.coverage.shipments}`);
  assert.ok(result.coverage.rests >= 1, `rests ${result.coverage.rests}`);
  assert.ok(result.coverage.toolsUnlocked >= 2, `tools unlocked ${result.coverage.toolsUnlocked}`);
  assert.ok(result.coverage.questsDone >= 1, "Bram's turnip errand should be completed");
  assert.ok((result.commands.okByType.equipTool ?? 0) >= 1, "equipTool should succeed in equip-mode world");
  assert.ok((result.commands.okByType.upgradeTool ?? 0) >= 1, "upgradeTool should succeed with the copper hoe chain");
  assert.ok(result.saveAttempts >= 30, "auto-save should run repeatedly across simulated days");
  assert.equal(result.saveFailures, 0);
  await assertReplay(result);
});

test("network drops, duplicates and delayed commands keep invariants and replay exactly", async () => {
  const result = await runSimulation({
    seed: 11,
    dropRate: 0.1,
    duplicateRate: 0.15,
    delayRate: 0.15,
    delayMaxTicks: 4,
  } satisfies SimOptions);
  assert.equal(result.ok, true, JSON.stringify(result.firstFailure));
  assert.deepEqual(result.invariants, []);
  assert.ok(result.commands.dropped > 0, "drop fault should trigger");
  assert.ok(result.commands.delayed > 0, "delay fault should trigger");
  assert.ok(result.commands.duplicates > 0, "duplicate fault should trigger");
  assert.equal(
    result.commands.duplicateCacheHits,
    result.commands.duplicates,
    "every duplicate delivered before the run ends must hit the idempotency cache",
  );
  assert.ok(result.commands.accepted > 0);
  assert.ok(result.coverage.harvests > 0, "faulted run must still make real progress");
  await assertReplay(result);
});

test("graceful and crash restarts preserve invariants and replay exactly", async () => {
  for (const [label, options] of [
    ["graceful", { seed: 11, restartEveryTicks: 200 }],
    ["crash", { seed: 11, restartEveryTicks: 200, restartFlush: false }],
  ] as const) {
    const result = await runSimulation(options);
    assert.equal(result.ok, true, `${label}: ${JSON.stringify(result.firstFailure)}`);
    assert.deepEqual(result.invariants, [], label);
    assert.equal(result.restarts, 3, `${label}: expected three restarts across 800 ticks`);
    assert.ok(result.saveAttempts > 0, `${label}: restarts must persist through the store`);
    assert.ok(result.commands.accepted > 0, `${label}: players must continue acting after restarts`);
    await assertReplay(result);
  }
});

test("injected auto-save failures are retried without changing state or the event log", async () => {
  const restore = expectErrorLogs();
  try {
    const baseline = await runSimulation({ seed: 11 });
    const faulty = await runSimulation({ seed: 11, failSaveAt: [5, 7] });
    assert.equal(faulty.ok, true, JSON.stringify(faulty.firstFailure));
    assert.equal(faulty.saveFailures, 2, "both injected save failures should be observed");
    assert.ok(faulty.saveAttempts >= baseline.saveAttempts, "failed writes must be retried");
    assert.equal(faulty.stateHash, baseline.stateHash, "save failures must not change the authoritative state");
    assert.deepEqual(faulty.events, baseline.events, "save failures must not change player-visible decisions");
    assert.deepEqual(faulty.invariants, []);
    await assertReplay(faulty);
  } finally {
    restore();
  }
});

test("a join whose auth-ledger flush fails is refused rather than admitting an unrecorded proof", async () => {
  const restore = expectErrorLogs();
  try {
    const result = await runSimulation({ seed: 1, failSaveAt: [1] });
    assert.equal(result.ok, false);
    assert.match(result.firstFailure?.message ?? "", /auth_ledger_unavailable/);
    assert.equal(result.saveFailures, 1);
    assert.equal(result.commands.accepted, 0);
    assert.ok(result.invariants.length > 0);
  } finally {
    restore();
  }
});

test("a corrupt snapshot is rejected; the previous durable snapshot still opens and consumed proofs stay spent", async () => {
  const simWorld = resolveSimWorld({ seed: 1 });
  const store = new SimStore();
  const clock = { nowMs: SIM_T0_MS };
  let commandId = 0;
  let runtime = await openSimRuntime(simWorld, store, clock);
  const joined = await joinSimPlayer(runtime, 0, 1, clock.nowMs);
  const send = (type: string, payload: JsonValue) =>
    runtime.handleCommand(
      joined.sessionId,
      makeSimCommand(runtime, 0, type, payload, clock.nowMs, `snap-${(commandId += 1)}`),
    );
  for (const [type, payload] of [
    ["trade", { npcId: "pip", tradeId: "buy-turnip-seeds" }],
    ["claim", { plotId: "plot-n" }],
    ["till", { plotId: "plot-n" }],
    ["plant", { plotId: "plot-n", crop: "turnip" }],
    ["water", { plotId: "plot-n" }],
  ] as const) {
    const result = await send(type, payload);
    assert.equal(result.ok, true, `${type}: ${JSON.stringify(result)}`);
  }
  await runtime.flush();
  const good = store.durableState();
  assert.ok(good !== null);
  assert.equal(validateWorldSave(good), true);
  const goodHash = stateHash(good);

  const wrongRate = structuredClone(good);
  wrongRate.clock.tickRateHz = SIM_TICK_RATE_HZ * 2;
  store.snapshot = JSON.stringify(wrongRate);
  await assert.rejects(openSimRuntime(simWorld, store, clock), /tick rate/);

  store.snapshot = "{not json";
  await assert.rejects(openSimRuntime(simWorld, store, clock), /JSON|Unexpected|position/);

  store.snapshot = JSON.stringify(good);
  runtime = await openSimRuntime(simWorld, store, clock);
  assert.equal(stateHash(runtime.state), goodHash);
  assert.equal(runtime.ledger.authProofCount, 1);

  // The consumed join proof cannot be replayed into the restored world.
  await assert.rejects(joinSimPlayer(runtime, 0, 1, clock.nowMs), /auth_replayed/);
  const fresh = await joinSimPlayer(runtime, 0, 2, clock.nowMs);
  assert.ok(fresh.sessionId.length > 0);
  assert.equal(runtime.ledger.authProofCount, 2);
});

test("scripted graceful restart plus rejoin matches leave/rejoin on the live runtime", async () => {
  async function runScenario(restart: boolean): Promise<string> {
    const simWorld = resolveSimWorld({ seed: 1 });
    const store = new SimStore();
    const clock = { nowMs: SIM_T0_MS };
    let runtime = await openSimRuntime(simWorld, store, clock);
    const sessions: Record<number, string> = {};
    let joinNumber = 0;
    let commandId = 0;

    const step = async (ticks: number): Promise<void> => {
      for (let index = 0; index < ticks; index += 1) {
        await runtime.advance(STEP_MS);
        clock.nowMs += STEP_MS;
      }
    };
    const send = async (player: number, type: string, payload: JsonValue): Promise<void> => {
      const result = await runtime.handleCommand(
        sessions[player]!,
        makeSimCommand(runtime, player, type, payload, clock.nowMs, `scenario-${(commandId += 1)}`),
      );
      assert.equal(result.ok, true, `${type} for player ${player}: ${JSON.stringify(result)}`);
    };

    for (const player of [0, 1]) sessions[player] = (await joinSimPlayer(runtime, player, (joinNumber += 1), clock.nowMs)).sessionId;
    await send(0, "trade", { npcId: "pip", tradeId: "buy-turnip-seeds" });
    await send(1, "trade", { npcId: "pip", tradeId: "buy-carrot-seeds" });
    for (const [player, plotId, crop] of [
      [0, "plot-n", "turnip"],
      [1, "plot-s", "carrot"],
    ] as const) {
      await send(player, "claim", { plotId });
      await send(player, "till", { plotId });
      await send(player, "plant", { plotId, crop });
      await send(player, "water", { plotId });
    }
    // The injected clock advances after each tick, so the 2 s rollover is
    // applied by tick 40 (the 41st tick of the day window).
    await step(41); // day 2
    await send(0, "water", { plotId: "plot-n" });
    await send(1, "water", { plotId: "plot-s" });

    // Checkpoint: persist, then either restart the runtime or only rotate sessions.
    await runtime.flush();
    for (const player of [0, 1]) await runtime.leaveSession(sessions[player]!);
    if (restart) runtime = await openSimRuntime(simWorld, store, clock);
    for (const player of [0, 1]) sessions[player] = (await joinSimPlayer(runtime, player, (joinNumber += 1), clock.nowMs)).sessionId;

    await step(40); // day 3
    await send(0, "water", { plotId: "plot-n" });
    await send(1, "water", { plotId: "plot-s" });
    await step(40); // day 4, crops are ready
    await send(0, "harvest", { plotId: "plot-n" });
    await send(1, "harvest", { plotId: "plot-s" });
    await send(0, "ship", { item: "turnip", count: 1 });
    await send(1, "ship", { item: "carrot", count: 1 });
    await step(40); // shipment payout at the next rollover
    await runtime.flush();
    return stateHash(runtime.state);
  }

  const live = await runScenario(false);
  const restarted = await runScenario(true);
  assert.equal(restarted, live, "a graceful restart must resume with the exact same durable state");
});

test("concurrent duplicate deliveries are serialized: one executes, the retry returns the cached result", async () => {
  const simWorld = resolveSimWorld({ seed: 1 });
  const store = new SimStore();
  const clock = { nowMs: SIM_T0_MS };
  const runtime = await openSimRuntime(simWorld, store, clock);
  const { sessionId } = await joinSimPlayer(runtime, 0, 1, clock.nowMs);
  const command = makeSimCommand(runtime, 0, "trade", { npcId: "pip", tradeId: "buy-turnip-seeds" }, clock.nowMs, "race-1");
  const [first, second] = await Promise.all([
    runtime.handleCommand(sessionId, command),
    runtime.handleCommand(sessionId, command),
  ]);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(first.duplicate, undefined);
  assert.equal(second.duplicate, true, "the concurrent retry must hit the idempotency cache");
  const player = runtime.state.players[simPlayerKeys(0).pubkey]!;
  assert.equal(player.coins, 50 - 4, "coins must be debited exactly once");
  assert.equal(player.inventory["turnip-seed"], 1, "exactly one seed packet must be granted");
});
