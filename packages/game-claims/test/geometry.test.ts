import assert from "node:assert/strict";
import { test } from "node:test";
import {
  claimAtPoint,
  findOverlappingClaim,
  rectanglesOverlap,
  validateClaimBounds,
  type ClaimBounds,
  type ClaimRole,
} from "../src/index.js";
import { ALICE, BOB, boundsAt, emptyStore, seedClaim } from "./helpers.js";

test("rectanglesOverlap: axis-aligned overlap, containment, separation and edge contact", () => {
  assert.equal(
    rectanglesOverlap(boundsAt(0, 0, 10, 10), boundsAt(5, 0, 10, 10)),
    true,
  );
  assert.equal(
    rectanglesOverlap(boundsAt(0, 0, 10, 10), boundsAt(0, 5, 10, 10)),
    true,
  );
  assert.equal(
    rectanglesOverlap(boundsAt(0, 0, 10, 10), boundsAt(20, 0, 10, 10)),
    false,
  );
  assert.equal(
    rectanglesOverlap(boundsAt(0, 0, 10, 10), boundsAt(0, 20, 10, 10)),
    false,
  );

  // Touching an edge, including at a corner, is not overlap.
  assert.equal(
    rectanglesOverlap(boundsAt(0, 0, 10, 10), boundsAt(10, 0, 10, 10)),
    false,
  );
  assert.equal(
    rectanglesOverlap(boundsAt(0, 0, 10, 10), boundsAt(0, 10, 10, 10)),
    false,
  );
  assert.equal(
    rectanglesOverlap(boundsAt(0, 0, 10, 10), boundsAt(10, -10, 10, 10)),
    false,
  );

  // Containment is overlap, and the predicate is symmetric.
  assert.equal(
    rectanglesOverlap(boundsAt(0, 0, 100, 100), boundsAt(3, -2, 4, 2)),
    true,
  );
  assert.equal(
    rectanglesOverlap(boundsAt(3, -2, 4, 2), boundsAt(0, 0, 100, 100)),
    true,
  );

  // Negative coordinates work the same way.
  assert.equal(
    rectanglesOverlap(boundsAt(-10, -10, 4, 4), boundsAt(-7, -10, 4, 4)),
    true,
  );
});

test("rectanglesOverlap: invalid bounds throw RangeError", () => {
  const valid = boundsAt(0, 0, 10, 10);
  assert.throws(
    () => rectanglesOverlap({ x: 0, z: 0, width: 0, depth: 10 }, valid),
    RangeError,
  );
  assert.throws(
    () => rectanglesOverlap({ x: 0, z: 0, width: 10, depth: -1 }, valid),
    RangeError,
  );
  assert.throws(
    () =>
      rectanglesOverlap({ x: Number.NaN, z: 0, width: 10, depth: 10 }, valid),
    RangeError,
  );
  assert.throws(
    () =>
      rectanglesOverlap(
        { x: Number.MAX_VALUE, z: 0, width: Number.MAX_VALUE, depth: 10 },
        valid,
      ),
    RangeError,
  );
  assert.throws(
    () => rectanglesOverlap({} as unknown as ClaimBounds, valid),
    RangeError,
  );
  assert.throws(
    () =>
      rectanglesOverlap(valid, {
        x: 0,
        z: 0,
        width: 10,
        depth: Number.POSITIVE_INFINITY,
      }),
    RangeError,
  );
});

test("validateClaimBounds: finite positive extents, area cap and policy validation", () => {
  assert.deepEqual(validateClaimBounds(boundsAt(0, 0, 10, 10)), { ok: true });
  assert.deepEqual(validateClaimBounds(boundsAt(-5, 7, 2.5, 40)), { ok: true });
  assert.deepEqual(
    validateClaimBounds(boundsAt(0, 0, 10, 10), { maxClaimSize: 100 }),
    {
      ok: true,
    },
  );
  assert.deepEqual(
    validateClaimBounds(boundsAt(0, 0, 10, 10), { maxClaimSize: 99 }),
    {
      ok: false,
      reason: "claim_too_large",
    },
  );
  // maxClaimSize caps area, not either side length.
  assert.deepEqual(
    validateClaimBounds(boundsAt(0, 0, 2, 40), { maxClaimSize: 80 }),
    {
      ok: true,
    },
  );

  const invalidBounds: unknown[] = [
    null,
    undefined,
    [],
    {},
    { x: 0, z: 0, width: 10 },
    { x: 0, z: 0, width: 0, depth: 10 },
    { x: 0, z: 0, width: 10, depth: -1 },
    { x: Number.NaN, z: 0, width: 10, depth: 10 },
    { x: 0, z: Number.POSITIVE_INFINITY, width: 10, depth: 10 },
    { x: 0, z: 0, width: Number.POSITIVE_INFINITY, depth: 10 },
    { x: Number.MAX_VALUE, z: 0, width: Number.MAX_VALUE, depth: 10 },
    "not bounds",
  ];
  for (const bounds of invalidBounds) {
    assert.deepEqual(validateClaimBounds(bounds), {
      ok: false,
      reason: "invalid_bounds",
    });
  }

  // Bounds are checked before the policy, and malformed policies are rejected.
  assert.deepEqual(
    validateClaimBounds(boundsAt(0, 0, 10, 10), { maxClaimSize: 0 }),
    {
      ok: false,
      reason: "invalid_policy",
    },
  );
  assert.deepEqual(
    validateClaimBounds(boundsAt(0, 0, 10, 10), {
      permissions: { visit: "admin" as unknown as ClaimRole },
    }),
    { ok: false, reason: "invalid_policy" },
  );
});

test("findOverlappingClaim: detects overlaps, ignores stale claims, respects edge contact", () => {
  let store = emptyStore();
  store = seedClaim(store, "plot-a", ALICE, {
    bounds: boundsAt(0, 0, 10, 10),
  }).store;
  store = seedClaim(store, "plot-b", BOB, {
    bounds: boundsAt(100, 0, 10, 10),
  }).store;

  assert.equal(
    findOverlappingClaim(store.claims, boundsAt(2, 2, 10, 10))?.claimId,
    "plot-a",
  );
  assert.equal(
    findOverlappingClaim(store.claims, boundsAt(100, 0, 10, 10))?.claimId,
    "plot-b",
  );
  assert.equal(
    findOverlappingClaim(store.claims, boundsAt(50, 50, 10, 10)),
    undefined,
  );

  // The query touches plot-a's right edge at x = 5, so it does not overlap.
  assert.equal(
    findOverlappingClaim(store.claims, boundsAt(10, 0, 10, 10)),
    undefined,
  );

  // ignoreClaimId skips a matching record id or map key.
  assert.equal(
    findOverlappingClaim(store.claims, boundsAt(2, 2, 10, 10), {
      ignoreClaimId: "plot-a",
    }),
    undefined,
  );
  assert.equal(
    findOverlappingClaim(store.claims, boundsAt(2, 2, 10, 10), {
      ignoreClaimId: "plot-b",
    })?.claimId,
    "plot-a",
  );

  assert.throws(
    () => findOverlappingClaim(store.claims, { ...boundsAt(0, 0), width: 0 }),
    RangeError,
  );
});

test("findOverlappingClaim: checks candidate claims in claim id order, not insertion order", () => {
  const store = {
    claims: {
      "z-key": {
        claimId: "z-claim",
        bounds: boundsAt(0, 0, 10, 10),
        owner: ALICE,
        members: {},
        createdAt: 1,
        lastActiveAt: 1,
      },
      "a-key": {
        claimId: "a-claim",
        bounds: boundsAt(0, 0, 10, 10),
        owner: BOB,
        members: {},
        createdAt: 1,
        lastActiveAt: 1,
      },
    },
  };

  assert.equal(
    findOverlappingClaim(store.claims, boundsAt(0, 0, 2, 2))?.claimId,
    "a-claim",
  );
  assert.equal(
    findOverlappingClaim(store.claims, boundsAt(0, 0, 2, 2), {
      ignoreClaimId: "a-claim",
    })?.claimId,
    "z-claim",
  );
});

test("claimAtPoint: inclusive edges, shared boundaries and sorted results", () => {
  let store = emptyStore();
  store = seedClaim(store, "z-claim", ALICE, {
    bounds: boundsAt(0, 0, 10, 10),
  }).store;
  store = seedClaim(store, "a-claim", BOB, {
    bounds: boundsAt(10, 0, 10, 10),
  }).store;

  // The claims touch at x = 5 but do not overlap.
  assert.equal(
    findOverlappingClaim(store.claims, boundsAt(10, 0, 10, 10), {
      ignoreClaimId: "a-claim",
    }),
    undefined,
  );

  const idsAt = (
    point: { x: number; z: number },
    ignoreClaimId?: string,
  ): string[] =>
    claimAtPoint(
      store,
      point,
      ignoreClaimId === undefined ? undefined : { ignoreClaimId },
    ).map((claim) => claim.claimId);

  assert.deepEqual(idsAt({ x: 0, z: 0 }), ["z-claim"]);
  assert.deepEqual(idsAt({ x: 4.999, z: -4.999 }), ["z-claim"]);
  // A point on the shared edge belongs to both claims.
  assert.deepEqual(idsAt({ x: 5, z: 0 }), ["a-claim", "z-claim"]);
  assert.deepEqual(idsAt({ x: 10, z: 0 }), ["a-claim"]);

  // Rectangle edges are inclusive at the exact corner and exclusive just past it.
  assert.deepEqual(idsAt({ x: -5, z: 5 }), ["z-claim"]);
  assert.deepEqual(idsAt({ x: -5, z: 5.0001 }), []);
  assert.deepEqual(idsAt({ x: 15.0001, z: 0 }), []);
  assert.deepEqual(idsAt({ x: 50, z: 50 }), []);

  assert.deepEqual(idsAt({ x: 5, z: 0 }, "a-claim"), ["z-claim"]);
  assert.deepEqual(idsAt({ x: 5, z: 0 }, "z-claim"), ["a-claim"]);

  assert.throws(() => claimAtPoint(store, { x: Number.NaN, z: 0 }), RangeError);
  assert.throws(
    () => claimAtPoint(store, { x: 0, z: Number.POSITIVE_INFINITY }),
    RangeError,
  );
});
