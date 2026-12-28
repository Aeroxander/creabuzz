import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommandEnvelope, JsonValue } from "@creaton/game-framework";
import type { FeatureContext } from "@creaton/game-world-sdk";
import { createGardenModule, cropStage, type GardenOptions } from "../src/garden.js";
import { emptyWorldSave, ensureStoredPlayer, type WorldSave } from "../src/state.js";

const OWNER = "a".repeat(64);
const OTHER = "b".repeat(64);

function options(overrides: Partial<GardenOptions> = {}): GardenOptions {
  return {
    growSeconds: 10,
    crops: ["turnip", "carrot"],
    plots: [{ plotId: "plot-1", x: 0, z: 0, width: 5, depth: 5 }],
    ...overrides,
  };
}

function fixture(opts: GardenOptions = options()) {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  ensureStoredPlayer(state, OWNER, "Owner", 100);
  ensureStoredPlayer(state, OTHER, "Other", 100);
  const events: Array<{ type: string; data?: unknown }> = [];
  let now = 100;
  const context: FeatureContext<WorldSave> = {
    state,
    worldId: "garden",
    shardId: "main",
    rulesetHash: "r".repeat(64),
    now,
    tick: 0,
    emit: (event) => events.push(event),
  };
  const module = createGardenModule(opts);
  const send = async (type: string, payload: JsonValue, player = OWNER, commandId = `${type}-${Math.random()}`) => {
    context.now = now;
    const command: CommandEnvelope = {
      protocolVersion: "creaton-game-world/0.1",
      commandId,
      playerPubkey: player,
      worldId: "garden",
      shardId: "main",
      rulesetHash: "r".repeat(64),
      type,
      payload,
      issuedAt: 1,
    };
    return module.onCommand!(context, command);
  };
  return { state, events, send, setNow: (value: number) => (now = value), getNow: () => now };
}

test("garden claims reject double claims, overlapping claims and unauthorized actions", async () => {
  const overlapOptions = options({
    plots: [
      { plotId: "plot-1", x: 0, z: 0, width: 5, depth: 5 },
      { plotId: "plot-2", x: 3, z: 0, width: 5, depth: 5 },
    ],
  });
  const { state, send } = fixture(overlapOptions);
  assert.deepEqual(await send("claim", { plotId: "plot-1" }), { ok: true, result: { plotId: "plot-1", owner: OWNER } });
  assert.deepEqual(await send("claim", { plotId: "plot-1" }, OTHER), {
    ok: false,
    error: "Someone already claimed that plot.",
    code: "claim_taken",
  });
  assert.deepEqual(await send("claim", { plotId: "plot-2" }, OTHER), {
    ok: false,
    error: "That plot overlaps an existing claim.",
    code: "claim_overlap",
  });
  // The same owner re-claiming the same plot is harmless.
  assert.equal((await send("claim", { plotId: "plot-1" }, OWNER))?.ok, true);
  assert.equal(Object.keys(state.claims).length, 1);

  assert.deepEqual(await send("plant", { plotId: "plot-1", crop: "turnip" }, OTHER), {
    ok: false,
    error: "Only the plot owner can do that.",
    code: "not_plot_owner",
  });
  assert.deepEqual(await send("plant", { plotId: "missing", crop: "turnip" }, OWNER), {
    ok: false,
    error: "That plot does not exist.",
    code: "unknown_plot",
  });
});

test("garden planting, watering and harvest are owner-only and time-gated", async () => {
  const { state, send, setNow, events } = fixture();
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }))?.ok, false);
  await send("claim", { plotId: "plot-1" });
  assert.deepEqual(await send("plant", { plotId: "plot-1", crop: "turnip" }), {
    ok: true,
    result: { plotId: "plot-1", crop: "turnip", plantedAt: 100, watered: false },
  });
  assert.equal((await send("plant", { plotId: "plot-1", crop: "carrot" }))?.ok, false);
  assert.equal((await send("water", { plotId: "plot-1" }, OTHER))?.ok, false);

  // A dry crop never grows.
  setNow(200);
  assert.equal((await send("harvest", { plotId: "plot-1" }))?.ok, false);
  assert.equal(cropStage(state.crops["plot-1"]!, 200, 10), 0);

  assert.deepEqual(await send("water", { plotId: "plot-1" }), { ok: true, result: { plotId: "plot-1", watered: true } });
  assert.equal(cropStage(state.crops["plot-1"]!, 104, 10), 1);
  assert.equal(cropStage(state.crops["plot-1"]!, 108, 10), 2);
  assert.equal(cropStage(state.crops["plot-1"]!, 110, 10), 3);

  setNow(105);
  assert.equal((await send("harvest", { plotId: "plot-1" }))?.ok, false);
  setNow(110);
  assert.deepEqual(await send("harvest", { plotId: "plot-1" }), { ok: true, result: { plotId: "plot-1", crop: "turnip", count: 1 } });
  assert.equal(state.crops["plot-1"], undefined);
  assert.equal(state.players[OWNER]?.inventory.turnip, 1);
  assert.equal((await send("harvest", { plotId: "plot-1" }))?.ok, false);
  assert.ok(events.some((event) => event.type === "garden:harvested"));

  // Release returns the plot and clears any crop; non-owners cannot release.
  await send("plant", { plotId: "plot-1", crop: "carrot" });
  assert.equal((await send("unclaim", { plotId: "plot-1" }, OTHER))?.ok, false);
  assert.deepEqual(await send("unclaim", { plotId: "plot-1" }), { ok: true, result: { plotId: "plot-1", owner: null } });
  assert.equal(state.claims["plot-1"], undefined);
  assert.equal(state.crops["plot-1"], undefined);
});

test("garden rejects unknown crops and invalid payloads", async () => {
  const { send } = fixture();
  await send("claim", { plotId: "plot-1" });
  assert.equal((await send("plant", { plotId: "plot-1", crop: "banana" }))?.ok, false);
  assert.equal((await send("claim", {}))?.ok, false);
  assert.equal(await send("unknown-command", {}), undefined);
});

test("growSeconds 0 makes a watered crop immediately harvestable", async () => {
  const { state, send } = fixture(options({ growSeconds: 0 }));
  await send("claim", { plotId: "plot-1" });
  await send("plant", { plotId: "plot-1", crop: "carrot" });
  await send("water", { plotId: "plot-1" });
  assert.equal(cropStage(state.crops["plot-1"]!, 100, 0), 3);
  assert.equal((await send("harvest", { plotId: "plot-1" }))?.ok, true);
  assert.equal(state.players[OWNER]?.inventory.carrot, 1);
});
