import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assignRole,
  canPerform,
  claimAtPoint,
  claimsForPlayer,
  createClaim,
  effectiveRole,
  findInactiveClaims,
  touchClaim,
  transferClaim,
  type ClaimRecord,
  type ClaimStore,
} from "../src/index.js";
import {
  ALICE,
  BOB,
  CAROL,
  DAVE,
  ERIN,
  NOW,
  boundsAt,
  emptyStore,
  seedClaim,
  unwrap,
} from "./helpers.js";

test("JSON round-trip: ids, roles, bounds and optional fields survive and behavior continues", () => {
  const seeded = seedClaim(emptyStore(), "plot-1", ALICE, {
    bounds: boundsAt(1.5, -2.5, 10, 20),
    label: "Homestead",
    metadata: {
      crop: "turnip",
      nested: { tags: ["a", "b"], count: 2, ready: null, watered: true },
    },
    expiresAt: NOW + 5000,
    now: NOW,
  });

  let store = seeded.store;
  store = seedClaim(store, "plot-2", BOB, { bounds: boundsAt(100, 0) }).store;
  store = unwrap(
    assignRole(store, "plot-1", ALICE, BOB, "co-owner", undefined, NOW + 10),
  ).store;
  store = unwrap(
    assignRole(store, "plot-1", ALICE, CAROL, "trusted", undefined, NOW + 20),
  ).store;
  store = unwrap(
    assignRole(store, "plot-1", ALICE, DAVE, "visitor", undefined, NOW + 30),
  ).store;

  const serialized = JSON.stringify(store);
  const parsed = JSON.parse(serialized) as ClaimStore;
  assert.deepEqual(parsed, store);

  const parsedPlot = parsed.claims["plot-1"] as ClaimRecord;
  assert.deepEqual(parsedPlot.bounds, {
    x: 1.5,
    z: -2.5,
    width: 10,
    depth: 20,
  });
  assert.equal(parsedPlot.label, "Homestead");
  assert.equal(parsedPlot.expiresAt, NOW + 5000);
  assert.deepEqual(parsedPlot.metadata, {
    crop: "turnip",
    nested: { tags: ["a", "b"], count: 2, ready: null, watered: true },
  });

  // Roles and ids still resolve after parsing.
  assert.equal(effectiveRole(parsedPlot, ALICE), "owner");
  assert.equal(effectiveRole(parsedPlot, BOB), "co-owner");
  assert.equal(effectiveRole(parsedPlot, CAROL), "trusted");
  assert.equal(effectiveRole(parsedPlot, DAVE), "visitor");
  assert.equal(effectiveRole(parsedPlot, ERIN), null);
  assert.equal(canPerform(parsedPlot, CAROL, "harvest"), true);
  assert.equal(canPerform(parsedPlot, DAVE, "harvest"), false);
  assert.equal(canPerform(parsedPlot, DAVE, "build"), false);
  assert.equal(canPerform(parsedPlot, ALICE, "transfer"), true);

  // Mutating operations continue to work on the parsed snapshot.
  const touched = unwrap(
    touchClaim(parsed, "plot-1", CAROL, undefined, NOW + 100),
  );
  assert.equal(touched.claim.lastActiveAt, NOW + 100);
  assert.equal(touched.claim.createdAt, NOW);
  assert.equal(touched.claim.expiresAt, NOW + 5000);

  const assigned = unwrap(
    assignRole(parsed, "plot-1", ALICE, ERIN, "trusted", undefined, NOW + 110),
  );
  assert.equal(assigned.claim.members[ERIN], "trusted");
  assert.deepEqual(claimsForPlayer(assigned.store, ERIN), [assigned.claim]);

  const transferred = unwrap(
    transferClaim(parsed, "plot-1", ALICE, BOB, undefined, NOW + 120),
  );
  assert.equal(transferred.claim.owner, BOB);
  assert.deepEqual(transferred.claim.members, {
    alice: "co-owner",
    carol: "trusted",
    dave: "visitor",
  });
  assert.equal(Object.hasOwn(transferred.claim.members, BOB), false);
  assert.equal(transferred.claim.createdAt, NOW);
  assert.equal(transferred.claim.lastActiveAt, NOW + 120);
  assert.equal(transferred.claim.expiresAt, NOW + 5000);
  assert.equal(transferred.claim.label, "Homestead");

  // Queries and lifecycle checks still use the parsed ids and timestamps.
  assert.deepEqual(
    claimsForPlayer(parsed, BOB).map((claim) => claim.claimId),
    ["plot-1", "plot-2"],
  );
  assert.deepEqual(
    claimsForPlayer(parsed, ALICE, "owner").map((claim) => claim.claimId),
    ["plot-1"],
  );
  assert.deepEqual(
    claimAtPoint(parsed, { x: 1.5, z: -2.5 }).map((claim) => claim.claimId),
    ["plot-1"],
  );
  assert.deepEqual(findInactiveClaims(parsed, NOW + 5000, {}), ["plot-1"]);

  // None of those operations mutated the parsed input.
  assert.deepEqual(parsed, store);
});

test("own-key safety: prototype-colliding claim ids and member pubkeys stay ordinary keys", () => {
  const created = unwrap(
    createClaim(
      emptyStore(),
      { claimId: "__proto__", owner: ALICE, bounds: boundsAt(0, 0) },
      undefined,
      NOW,
    ),
  );
  assert.equal(Object.hasOwn(created.store.claims, "__proto__"), true);
  assert.equal(Object.getPrototypeOf(created.store.claims), Object.prototype);

  const assigned = unwrap(
    assignRole(
      created.store,
      "__proto__",
      ALICE,
      "__proto__",
      "visitor",
      undefined,
      NOW + 1,
    ),
  );
  assert.equal(Object.hasOwn(assigned.claim.members, "__proto__"), true);
  assert.equal(Object.getPrototypeOf(assigned.claim.members), Object.prototype);
  assert.equal(effectiveRole(assigned.claim, "__proto__"), "visitor");
  assert.equal(canPerform(assigned.claim, "__proto__", "visit"), true);
  assert.equal(canPerform(assigned.claim, "__proto__", "use"), false);
  assert.equal(({} as { polluted?: unknown }).polluted, undefined);

  // The unusual keys also survive JSON, with no prototype lookup involved.
  const roundTripped = JSON.parse(JSON.stringify(assigned.store)) as ClaimStore;
  assert.equal(Object.hasOwn(roundTripped.claims, "__proto__"), true);
  const roundTrippedClaim = roundTripped.claims["__proto__"] as ClaimRecord;
  assert.equal(roundTrippedClaim.claimId, "__proto__");
  assert.equal(effectiveRole(roundTrippedClaim, "__proto__"), "visitor");
  assert.deepEqual(
    claimsForPlayer(roundTripped, "__proto__", "visitor").map(
      (claim) => claim.claimId,
    ),
    ["__proto__"],
  );
});
