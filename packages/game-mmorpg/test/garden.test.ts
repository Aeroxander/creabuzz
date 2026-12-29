import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommandEnvelope, JsonValue } from "@creaton/game-framework";
import type { CommandResult, FeatureContext } from "@creaton/game-world-sdk";
import { createGardenModule, cropStage, type GardenOptions } from "../src/garden.js";
import { emptyWorldSave, ensureStoredPlayer, validateWorldSave, type WorldSave } from "../src/state.js";

const OWNER = "a".repeat(64);
const OTHER = "b".repeat(64);
const CO_OWNER = "c".repeat(64);
const TRUSTED = "d".repeat(64);
const VISITOR = "e".repeat(64);

/** Failure codes are optional on CommandResult; tests narrow through this intersection. */
type TestCommandResult = CommandResult & { code?: string };

function options(overrides: Partial<GardenOptions> = {}): GardenOptions {
  return {
    growSeconds: 10,
    interactionRange: 2,
    crops: ["turnip", "carrot"],
    plots: [{ plotId: "plot-1", x: 0, z: 0, width: 5, depth: 5 }],
    inactivitySeconds: null,
    maxClaimsPerPlayer: 4,
    ...overrides,
  };
}

function fixture(opts: GardenOptions = options()) {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  for (const [pubkey, name] of [
    [OWNER, "Owner"],
    [OTHER, "Other"],
    [CO_OWNER, "Co-owner"],
    [TRUSTED, "Trusted"],
    [VISITOR, "Visitor"],
  ] as const) {
    ensureStoredPlayer(state, pubkey, name, 100);
  }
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
  const send = async (type: string, payload: JsonValue, player = OWNER, commandId = `${type}-${Math.random()}`): Promise<TestCommandResult | undefined> => {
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
  const tick = async (value: number) => {
    now = value;
    context.now = now;
    context.tick += 1;
    await module.onTick!(context, 0.1);
  };
  return { state, events, send, tick, setNow: (value: number) => (now = value), getNow: () => now };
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
  assert.equal(Object.keys(state.claims.claims).length, 1);
  assert.equal(state.claims.claims["plot-1"]?.owner, OWNER);
  assert.deepEqual(state.claims.claims["plot-1"]?.members, {});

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

test("garden claim limits come from the claim policy", async () => {
  const limited = options({
    maxClaimsPerPlayer: 2,
    plots: [
      { plotId: "plot-1", x: 0, z: 0, width: 2, depth: 2 },
      { plotId: "plot-2", x: 10, z: 0, width: 2, depth: 2 },
      { plotId: "plot-3", x: 20, z: 0, width: 2, depth: 2 },
    ],
  });
  const { state, send } = fixture(limited);
  assert.equal((await send("claim", { plotId: "plot-1" }))?.ok, true);
  assert.equal((await send("claim", { plotId: "plot-2" }))?.ok, true);
  assert.deepEqual(await send("claim", { plotId: "plot-3" }), {
    ok: false,
    error: "You have reached the claim limit.",
    code: "claim_limit",
  });
  assert.equal(Object.keys(state.claims.claims).length, 2);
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
  // Garden events carry the acting player so other clients can play remote action/Use animations.
  const fromOf = (type: string) =>
    (events.find((event) => event.type === type) as { data?: { from?: string } } | undefined)?.data?.from;
  assert.equal(fromOf("garden:harvested"), OWNER);
  assert.equal(fromOf("garden:planted"), OWNER);
  assert.equal(fromOf("garden:watered"), OWNER);

  // Release returns the plot and clears any crop; non-owners cannot release.
  await send("plant", { plotId: "plot-1", crop: "carrot" });
  assert.equal((await send("unclaim", { plotId: "plot-1" }, OTHER))?.ok, false);
  assert.deepEqual(await send("unclaim", { plotId: "plot-1" }), { ok: true, result: { plotId: "plot-1", owner: null } });
  assert.equal(state.claims.claims["plot-1"], undefined);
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

test("garden roles: co-owners build, trusted members harvest, visitors are read-only", async () => {
  const { state, send, setNow } = fixture();
  await send("claim", { plotId: "plot-1" });
  assert.deepEqual(await send("assign-role", { plotId: "plot-1", target: CO_OWNER, role: "co-owner" }), {
    ok: true,
    result: { plotId: "plot-1", target: CO_OWNER, role: "co-owner" },
  });
  assert.equal((await send("assign-role", { plotId: "plot-1", target: TRUSTED, role: "trusted" }))?.ok, true);
  assert.equal((await send("assign-role", { plotId: "plot-1", target: VISITOR, role: "visitor" }))?.ok, true);
  assert.deepEqual(state.claims.claims["plot-1"]?.members, {
    [CO_OWNER]: "co-owner",
    [TRUSTED]: "trusted",
    [VISITOR]: "visitor",
  });

  // Trusted members and visitors cannot build (plant/water).
  assert.deepEqual(await send("plant", { plotId: "plot-1", crop: "turnip" }, TRUSTED), {
    ok: false,
    error: "Only the plot owner can do that.",
    code: "not_plot_owner",
  });
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }, VISITOR))?.ok, false);

  // A co-owner can plant and water. A trusted member still cannot water.
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" }, CO_OWNER))?.ok, true);
  assert.equal((await send("water", { plotId: "plot-1" }, TRUSTED))?.code, "not_plot_owner");
  assert.equal((await send("water", { plotId: "plot-1" }, CO_OWNER))?.ok, true);

  // Trusted members may harvest once the crop is ready.
  setNow(110);
  assert.deepEqual(await send("harvest", { plotId: "plot-1" }, TRUSTED), {
    ok: true,
    result: { plotId: "plot-1", crop: "turnip", count: 1 },
  });
  assert.equal(state.players[TRUSTED]?.inventory.turnip, 1);

  // Visitors cannot harvest, even when the crop is ready; trusted cannot plant.
  assert.equal((await send("plant", { plotId: "plot-1", crop: "carrot" }, CO_OWNER))?.ok, true);
  assert.equal((await send("water", { plotId: "plot-1" }, CO_OWNER))?.ok, true);
  setNow(120);
  assert.equal((await send("harvest", { plotId: "plot-1" }, VISITOR))?.code, "not_plot_owner");
  assert.equal((await send("harvest", { plotId: "plot-1" }, TRUSTED))?.ok, true);
  assert.equal((await send("plant", { plotId: "plot-1", crop: "carrot" }, TRUSTED))?.code, "not_plot_owner");
});

test("garden role management is owner-only and validates targets and roles", async () => {
  const { state, send } = fixture();
  await send("claim", { plotId: "plot-1" });

  // Non-owners lack `manage`, and the owner cannot be assigned as a member.
  assert.equal((await send("assign-role", { plotId: "plot-1", target: TRUSTED, role: "trusted" }, OTHER))?.code, "not_allowed");
  assert.equal((await send("assign-role", { plotId: "plot-1", target: OWNER, role: "trusted" }))?.code, "target_is_owner");
  assert.equal((await send("assign-role", { plotId: "plot-1", target: CO_OWNER, role: "owner" }))?.code, "invalid_role");
  assert.equal((await send("assign-role", { plotId: "plot-1", target: "", role: "trusted" }))?.code, "invalid_target");
  assert.equal((await send("assign-role", { plotId: "missing", target: CO_OWNER, role: "trusted" }))?.code, "claim_not_found");

  // Assign, then remove a member. Removing an absent member is an explicit failure.
  assert.equal((await send("assign-role", { plotId: "plot-1", target: TRUSTED, role: "trusted" }))?.ok, true);
  assert.equal((await send("remove-member", { plotId: "plot-1", target: TRUSTED }, TRUSTED))?.code, "not_allowed");
  assert.deepEqual(await send("remove-member", { plotId: "plot-1", target: TRUSTED }), {
    ok: true,
    result: { plotId: "plot-1", target: TRUSTED },
  });
  assert.equal(Object.hasOwn(state.claims.claims["plot-1"]!.members, TRUSTED), false);
  assert.equal((await send("remove-member", { plotId: "plot-1", target: TRUSTED }))?.code, "member_not_found");
  assert.equal((await send("remove-member", { plotId: "plot-1", target: OWNER }))?.code, "target_is_owner");
});

test("transfer-claim makes the previous owner a co-owner and the new owner can manage", async () => {
  const { state, send } = fixture();
  await send("claim", { plotId: "plot-1" });
  await send("plant", { plotId: "plot-1", crop: "turnip" });
  await send("water", { plotId: "plot-1" });

  assert.equal((await send("transfer-claim", { plotId: "plot-1", newOwner: TRUSTED }, OTHER))?.code, "not_allowed");
  assert.equal((await send("transfer-claim", { plotId: "plot-1", newOwner: OWNER }))?.code, "same_owner");
  assert.equal((await send("transfer-claim", { plotId: "plot-1", newOwner: "" }))?.code, "invalid_new_owner");
  assert.equal((await send("transfer-claim", { plotId: "missing", newOwner: OTHER }))?.code, "claim_not_found");

  assert.deepEqual(await send("transfer-claim", { plotId: "plot-1", newOwner: OTHER }), {
    ok: true,
    result: { plotId: "plot-1", owner: OTHER },
  });
  const claim = state.claims.claims["plot-1"]!;
  assert.equal(claim.owner, OTHER);
  assert.deepEqual(claim.members, { [OWNER]: "co-owner" });
  // The crop and its timestamps survive ownership transfer.
  assert.equal(state.crops["plot-1"]?.crop, "turnip");
  assert.equal(claim.createdAt, 100);

  // Transfer rights moved: the old owner can build as a co-owner but cannot manage.
  assert.equal((await send("assign-role", { plotId: "plot-1", target: TRUSTED, role: "trusted" }, OWNER))?.code, "not_allowed");
  assert.equal((await send("plant", { plotId: "plot-1", crop: "carrot" }, OWNER))?.code, "plot_occupied");
  assert.equal((await send("assign-role", { plotId: "plot-1", target: TRUSTED, role: "trusted" }, OTHER))?.ok, true);
  assert.equal(state.claims.claims["plot-1"]?.members[TRUSTED], "trusted");
});

test("leave-claim: owner exit promotes a co-owner, keeps the crop and transfers management", async () => {
  const { state, send, events } = fixture();
  await send("claim", { plotId: "plot-1" });
  await send("assign-role", { plotId: "plot-1", target: CO_OWNER, role: "co-owner" });
  await send("assign-role", { plotId: "plot-1", target: TRUSTED, role: "trusted" });
  await send("plant", { plotId: "plot-1", crop: "turnip" });
  await send("water", { plotId: "plot-1" });

  const left = await send("leave-claim", { plotId: "plot-1" });
  assert.equal(left?.ok, true);
  if (left?.ok) {
    const result = left.result as { plotId: string; claim: { owner: string; members: Record<string, string> } | null };
    assert.equal(result.plotId, "plot-1");
    assert.equal(result.claim?.owner, CO_OWNER);
    // The promoted owner is removed from members; the old owner is removed entirely.
    assert.deepEqual(result.claim?.members, { [TRUSTED]: "trusted" });
  }
  const claim = state.claims.claims["plot-1"]!;
  assert.equal(claim.owner, CO_OWNER);
  assert.equal(claim.members[OWNER], undefined);
  assert.equal(claim.members[TRUSTED], "trusted");
  assert.equal(state.crops["plot-1"]?.crop, "turnip");
  assert.ok(events.some((event) => event.type === "garden:owner-changed"));
  assert.equal((await send("assign-role", { plotId: "plot-1", target: VISITOR, role: "visitor" }, OWNER))?.code, "not_allowed");
  assert.equal((await send("assign-role", { plotId: "plot-1", target: VISITOR, role: "visitor" }, CO_OWNER))?.ok, true);
});

test("leave-claim: owner exit without a co-owner releases the claim and clears the crop", async () => {
  const { state, send, events } = fixture();
  await send("claim", { plotId: "plot-1" });
  await send("assign-role", { plotId: "plot-1", target: TRUSTED, role: "trusted" });
  await send("plant", { plotId: "plot-1", crop: "turnip" });

  const left = await send("leave-claim", { plotId: "plot-1" });
  assert.deepEqual(left, { ok: true, result: { plotId: "plot-1", claim: null } });
  assert.deepEqual(state.claims.claims, {});
  assert.equal(state.crops["plot-1"], undefined);
  assert.ok(events.some((event) => event.type === "garden:unclaimed"));
});

test("leave-claim: members leave without releasing the claim; non-members are refused", async () => {
  const { state, send } = fixture();
  await send("claim", { plotId: "plot-1" });
  await send("assign-role", { plotId: "plot-1", target: VISITOR, role: "visitor" });
  await send("assign-role", { plotId: "plot-1", target: TRUSTED, role: "trusted" });
  await send("plant", { plotId: "plot-1", crop: "turnip" });

  const visitorLeft = await send("leave-claim", { plotId: "plot-1" }, VISITOR);
  assert.equal(visitorLeft?.ok, true);
  assert.equal(state.claims.claims["plot-1"]?.owner, OWNER);
  assert.equal(Object.hasOwn(state.claims.claims["plot-1"]!.members, VISITOR), false);
  assert.equal(state.crops["plot-1"]?.crop, "turnip");

  assert.equal((await send("leave-claim", { plotId: "plot-1" }, TRUSTED))?.ok, true);
  assert.deepEqual(state.claims.claims["plot-1"]?.members, {});
  assert.equal(state.claims.claims["plot-1"]?.owner, OWNER);
  assert.equal((await send("leave-claim", { plotId: "plot-1" }, OTHER))?.code, "not_allowed");
  assert.equal((await send("leave-claim", { plotId: "missing" }, OTHER))?.code, "claim_not_found");
});

test("unclaim is the owner's exit: a co-owner is promoted and the crop survives", async () => {
  const { state, send, events } = fixture();
  await send("claim", { plotId: "plot-1" });
  await send("assign-role", { plotId: "plot-1", target: CO_OWNER, role: "co-owner" });
  await send("plant", { plotId: "plot-1", crop: "turnip" });
  await send("water", { plotId: "plot-1" });

  // A member cannot use the owner-only `unclaim` command.
  assert.equal((await send("unclaim", { plotId: "plot-1" }, CO_OWNER))?.code, "not_plot_owner");
  assert.deepEqual(await send("unclaim", { plotId: "plot-1" }), {
    ok: true,
    result: { plotId: "plot-1", owner: CO_OWNER },
  });
  assert.equal(state.claims.claims["plot-1"]?.owner, CO_OWNER);
  assert.equal(state.crops["plot-1"]?.crop, "turnip");
  assert.ok(events.some((event) => event.type === "garden:owner-changed"));
});

test("inactivity reclaim removes stale claims, clears their crops and refreshes on garden activity", async () => {
  const opts = options({ inactivitySeconds: 50 });
  const { state, send, tick, events } = fixture(opts);
  await send("claim", { plotId: "plot-1" });
  await send("plant", { plotId: "plot-1", crop: "turnip" });
  await send("water", { plotId: "plot-1" });
  assert.equal(state.claims.claims["plot-1"]?.lastActiveAt, 100);

  // Exactly at the inactivity threshold the claim is reclaimed with its crop.
  await tick(149);
  assert.ok(state.claims.claims["plot-1"]);
  assert.equal(state.crops["plot-1"]?.crop, "turnip");
  await tick(150);
  assert.equal(Object.hasOwn(state.claims.claims, "plot-1"), false);
  assert.equal(state.crops["plot-1"], undefined);
  assert.ok(events.some((event) => event.type === "garden:reclaimed" && (event.data as any).plotId === "plot-1"));

  // Watering refreshes `lastActiveAt`; the claim then survives a later tick.
  await send("claim", { plotId: "plot-1" });
  await send("plant", { plotId: "plot-1", crop: "carrot" });
  await tick(199);
  await send("water", { plotId: "plot-1" });
  assert.equal(state.claims.claims["plot-1"]?.lastActiveAt, 199);
  await tick(248);
  assert.ok(state.claims.claims["plot-1"]);
  await tick(249);
  assert.equal(Object.hasOwn(state.claims.claims, "plot-1"), false);
  assert.equal(state.crops["plot-1"], undefined);
});

test("without an inactivity window, ticking leaves claims alone", async () => {
  const { state, send, tick } = fixture(options({ inactivitySeconds: null }));
  await send("claim", { plotId: "plot-1" });
  await send("plant", { plotId: "plot-1", crop: "turnip" });
  await tick(100_000);
  assert.equal(state.claims.claims["plot-1"]?.owner, OWNER);
  assert.equal(state.crops["plot-1"]?.crop, "turnip");
});

test("validateWorldSave accepts ClaimStore snapshots and rejects malformed claim records", async () => {
  const { state, send } = fixture();
  await send("claim", { plotId: "plot-1" });
  await send("assign-role", { plotId: "plot-1", target: CO_OWNER, role: "co-owner" });
  await send("assign-role", { plotId: "plot-1", target: TRUSTED, role: "trusted" });
  await send("assign-role", { plotId: "plot-1", target: VISITOR, role: "visitor" });
  const claim = state.claims.claims["plot-1"]!;
  claim.label = "Homestead";
  claim.metadata = { crop: "turnip", tags: ["a", "b"], count: 1, ready: null };
  claim.expiresAt = 500;

  assert.equal(validateWorldSave(state), true);
  assert.equal(validateWorldSave(JSON.parse(JSON.stringify(state))), true);

  const malformed: Array<[string, (save: any) => void]> = [
    ["old flat claim map", (save) => (save.claims = { "plot-1": { plotId: "plot-1", owner: OWNER, bounds: claim.bounds, claimedAt: 100 } })],
    ["missing store wrapper", (save) => (save.claims = {})],
    ["missing members", (save) => delete save.claims.claims["plot-1"].members],
    ["mismatched claim id", (save) => (save.claims.claims["plot-1"].claimId = "other")],
    ["zero-width bounds", (save) => (save.claims.claims["plot-1"].bounds.width = 0)],
    ["non-finite bounds", (save) => (save.claims.claims["plot-1"].bounds.x = Number.NaN)],
    ["invalid member role", (save) => (save.claims.claims["plot-1"].members[TRUSTED] = "admin")],
    ["owner stored as member", (save) => (save.claims.claims["plot-1"].members[OWNER] = "co-owner")],
    ["negative timestamp", (save) => (save.claims.claims["plot-1"].createdAt = -1)],
    ["non-finite activity", (save) => (save.claims.claims["plot-1"].lastActiveAt = Number.POSITIVE_INFINITY)],
    ["invalid expiry", (save) => (save.claims.claims["plot-1"].expiresAt = Number.NaN)],
    ["non-string label", (save) => (save.claims.claims["plot-1"].label = 7)],
    ["non-JSON metadata", (save) => (save.claims.claims["plot-1"].metadata = { nested: [1, undefined] })],
  ];
  for (const [name, mutate] of malformed) {
    const candidate = structuredClone(state);
    mutate(candidate);
    assert.equal(validateWorldSave(candidate), false, name);
  }
});

test("interact advances the nearest in-range plot and rejects out-of-range or missing plots", async () => {
  const { state, send, setNow, events } = fixture();
  state.players[OWNER]!.x = 20;
  state.players[OWNER]!.z = 20;
  assert.deepEqual(await send("interact", {}), {
    ok: false,
    error: "Nothing is close enough to interact with.",
    code: "no_interaction",
  });

  // A 5x5 plot centred at 0,0 extends to x=2.5; range 2.0 allows a player at x=4.5.
  state.players[OWNER]!.x = 4.5;
  state.players[OWNER]!.z = 0;
  const claim = await send("interact", {});
  assert.equal(claim?.ok, true);
  if (claim?.ok) assert.equal((claim.result as { action?: string }).action, "claim");
  assert.equal(state.claims.claims["plot-1"]?.owner, OWNER);
  assert.equal((events.find((event) => event.type === "garden:claimed") as { data?: { from?: string } } | undefined)?.data?.from, OWNER);

  state.players[OWNER]!.x = 0;
  state.players[OWNER]!.z = 0;
  const plant = await send("interact", {});
  assert.equal(plant?.ok, true);
  if (plant?.ok) assert.equal((plant.result as { action?: string }).action, "plant");
  assert.equal(state.crops["plot-1"]?.crop, "turnip");
  assert.equal(state.crops["plot-1"]?.watered, false);

  const water = await send("interact", {});
  assert.equal(water?.ok, true);
  if (water?.ok) assert.equal((water.result as { action?: string }).action, "water");
  assert.equal(state.crops["plot-1"]?.watered, true);
  assert.deepEqual(await send("interact", {}), {
    ok: false,
    error: "That crop is still growing.",
    code: "crop_not_ready",
  });

  setNow(110);
  const harvest = await send("interact", {});
  assert.equal(harvest?.ok, true);
  if (harvest?.ok) assert.equal((harvest.result as { action?: string }).action, "harvest");
  assert.equal(state.crops["plot-1"], undefined);
  assert.equal(state.players[OWNER]?.inventory.turnip, 1);

  assert.deepEqual(await send("interact", { plotId: "missing" }), {
    ok: false,
    error: "That plot does not exist.",
    code: "unknown_plot",
  });
  state.players[OWNER]!.x = 20;
  state.players[OWNER]!.z = 20;
  assert.deepEqual(await send("interact", { plotId: "plot-1" }), {
    ok: false,
    error: "Nothing is close enough to interact with.",
    code: "no_interaction",
  });

  // A nearby non-owner cannot advance a claimed plot; the host re-validates ownership inside the delegated action.
  state.players[OWNER]!.x = 0;
  state.players[OWNER]!.z = 0;
  state.players[OTHER]!.x = 0;
  state.players[OTHER]!.z = 0;
  assert.deepEqual(await send("interact", {}, OTHER), {
    ok: false,
    error: "Only the plot owner can do that.",
    code: "not_plot_owner",
  });
});

test("interact honors a crop selection for planting, defaults to turnip and rejects unsupported crops", async () => {
  const { state, send, events } = fixture(options({ crops: ["turnip", "carrot", "tomato"], growSeconds: 0 }));
  state.players[OWNER]!.x = 0;
  state.players[OWNER]!.z = 0;

  // The claim step ignores a supplied crop, even one that is not supported.
  assert.deepEqual(await send("interact", { crop: "banana" }), {
    ok: true,
    result: { action: "claim", plotId: "plot-1", owner: OWNER },
  });
  assert.equal(state.claims.claims["plot-1"]?.owner, OWNER);
  assert.equal(Object.hasOwn(state.crops, "plot-1"), false);

  // An unsupported or non-string crop is refused at the plant step and nothing is planted.
  assert.deepEqual(await send("interact", { crop: "banana" }), {
    ok: false,
    error: "That crop is not supported here.",
    code: "unknown_crop",
  });
  assert.equal(Object.hasOwn(state.crops, "plot-1"), false);
  assert.deepEqual(await send("interact", { crop: 7 }), {
    ok: false,
    error: "That crop is not supported here.",
    code: "unknown_crop",
  });
  assert.equal(Object.hasOwn(state.crops, "plot-1"), false);

  // A carrot selection reaches the delegated plant handler: result, event and plot row agree.
  assert.deepEqual(await send("interact", { crop: "carrot" }), {
    ok: true,
    result: { action: "plant", plotId: "plot-1", crop: "carrot", plantedAt: 100, watered: false },
  });
  assert.equal(state.crops["plot-1"]?.crop, "carrot");
  assert.equal(state.crops["plot-1"]?.plantedAt, 100);
  assert.equal(state.crops["plot-1"]?.watered, false);

  // The water and harvest steps ignore a supplied crop and keep the planted carrot.
  assert.deepEqual(await send("interact", { crop: "banana" }), {
    ok: true,
    result: { action: "water", plotId: "plot-1", watered: true },
  });
  assert.equal(state.crops["plot-1"]?.crop, "carrot");
  assert.equal(state.crops["plot-1"]?.watered, true);
  assert.deepEqual(await send("interact", { crop: "banana" }), {
    ok: true,
    result: { action: "harvest", plotId: "plot-1", crop: "carrot", count: 1 },
  });
  assert.equal(state.players[OWNER]?.inventory.carrot, 1);

  // A tomato selection plants and harvests a tomato the same way.
  assert.deepEqual(await send("interact", { crop: "tomato" }), {
    ok: true,
    result: { action: "plant", plotId: "plot-1", crop: "tomato", plantedAt: 100, watered: false },
  });
  assert.equal(state.crops["plot-1"]?.crop, "tomato");
  assert.equal((await send("interact", {}))?.ok, true);
  assert.deepEqual(await send("interact", {}), {
    ok: true,
    result: { action: "harvest", plotId: "plot-1", crop: "tomato", count: 1 },
  });
  assert.equal(state.players[OWNER]?.inventory.tomato, 1);

  // With no crop selection the plant step keeps the turnip default.
  assert.deepEqual(await send("interact", {}), {
    ok: true,
    result: { action: "plant", plotId: "plot-1", crop: "turnip", plantedAt: 100, watered: false },
  });
  assert.equal(state.crops["plot-1"]?.crop, "turnip");
  assert.deepEqual(
    events.filter((event) => event.type === "garden:planted").map((event) => (event.data as { crop?: string }).crop),
    ["carrot", "tomato", "turnip"],
  );
});
