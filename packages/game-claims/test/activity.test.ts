import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assignRole,
  claimsForPlayer,
  createClaim,
  findInactiveClaims,
  reclaimInactive,
  touchClaim,
  type ClaimRecord,
  type ClaimRole,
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
  expectFailure,
  seedClaim,
  unwrap,
} from "./helpers.js";

/** Owner alice; bob co-owner; carol trusted; dave visitor. lastActiveAt = NOW + 3. */
function activityFixture(): {
  store: ClaimStore;
  claim: ClaimRecord;
} {
  let store = seedClaim(emptyStore(), "plot", ALICE, {
    bounds: boundsAt(0, 0),
  }).store;
  store = unwrap(
    assignRole(store, "plot", ALICE, BOB, "co-owner", undefined, NOW + 1),
  ).store;
  store = unwrap(
    assignRole(store, "plot", ALICE, CAROL, "trusted", undefined, NOW + 2),
  ).store;
  store = unwrap(
    assignRole(store, "plot", ALICE, DAVE, "visitor", undefined, NOW + 3),
  ).store;
  return { store, claim: store.claims.plot as ClaimRecord };
}

function ids(records: ClaimRecord[]): string[] {
  return records.map((claim) => claim.claimId);
}

test("touchClaim: owners and contributors refresh activity; visitors and outsiders do not", () => {
  const fixture = activityFixture();
  const store = fixture.store;
  const before = structuredClone(store);
  assert.equal(fixture.claim.lastActiveAt, NOW + 3);

  expectFailure(
    touchClaim(store, "plot", DAVE, undefined, NOW + 10),
    "not_allowed",
  );
  // Lowering "use" to visitor never gives visitors activity rights.
  expectFailure(
    touchClaim(
      store,
      "plot",
      DAVE,
      { permissions: { use: "visitor" } },
      NOW + 10,
    ),
    "not_allowed",
  );
  expectFailure(
    touchClaim(store, "plot", ERIN, undefined, NOW + 10),
    "not_allowed",
  );
  assert.deepEqual(store, before);

  const trusted = unwrap(touchClaim(store, "plot", CAROL, undefined, NOW + 20));
  assert.deepEqual(trusted.claim, { ...fixture.claim, lastActiveAt: NOW + 20 });
  assert.equal(trusted.claim.createdAt, NOW);
  assert.equal(trusted.claim.owner, ALICE);
  assert.notEqual(trusted.store, store);
  assert.equal(trusted.store.claims.plot, trusted.claim);
  assert.deepEqual(store, before);
  const trustedSnapshot = structuredClone(trusted.store);

  const coOwner = unwrap(
    touchClaim(trusted.store, "plot", BOB, undefined, NOW + 30),
  );
  assert.equal(coOwner.claim.lastActiveAt, NOW + 30);
  assert.deepEqual(trusted.store, trustedSnapshot);

  const owner = unwrap(
    touchClaim(coOwner.store, "plot", ALICE, undefined, NOW + 40),
  );
  assert.equal(owner.claim.lastActiveAt, NOW + 40);
  assert.deepEqual(owner.claim, { ...fixture.claim, lastActiveAt: NOW + 40 });
  assert.deepEqual(store, before);

  // Raising "use" above trusted can restrict trusted members; the owner still qualifies.
  expectFailure(
    touchClaim(
      store,
      "plot",
      CAROL,
      { permissions: { use: "co-owner" } },
      NOW + 50,
    ),
    "not_allowed",
  );
  const coOwnerOnly = unwrap(
    touchClaim(
      store,
      "plot",
      BOB,
      { permissions: { use: "co-owner" } },
      NOW + 50,
    ),
  );
  assert.equal(coOwnerOnly.claim.lastActiveAt, NOW + 50);
  assert.deepEqual(store, before);
});

test("touchClaim: rejects missing claims, invalid ids/now and malformed policies", () => {
  const fixture = activityFixture();
  const store = fixture.store;
  const before = structuredClone(store);

  expectFailure(
    touchClaim(store, "missing", ALICE, undefined, NOW + 10),
    "claim_not_found",
  );
  expectFailure(
    touchClaim(store, "", ALICE, undefined, NOW + 10),
    "invalid_claim_id",
  );
  expectFailure(
    touchClaim(store, "plot", ALICE, undefined, Number.NaN),
    "invalid_now",
  );
  expectFailure(
    touchClaim(store, "plot", ALICE, { inactivitySeconds: -1 }, NOW + 10),
    "invalid_policy",
  );
  assert.deepEqual(store, before);
});

test("touchClaim: refuses an absolutely expired claim and never extends expiry", () => {
  const seeded = seedClaim(emptyStore(), "expiring", ALICE, {
    bounds: boundsAt(0, 0),
    expiresAt: NOW + 100,
  });
  const store = seeded.store;
  const before = structuredClone(store);

  expectFailure(
    touchClaim(store, "expiring", ALICE, undefined, NOW + 100),
    "claim_expired",
  );
  expectFailure(
    touchClaim(store, "expiring", ALICE, undefined, NOW + 200),
    "claim_expired",
  );
  assert.deepEqual(store, before);
  assert.deepEqual(findInactiveClaims(store, NOW + 100), ["expiring"]);

  // Before expiry a touch succeeds, but it never changes expiresAt or revives the claim later.
  const touched = unwrap(
    touchClaim(store, "expiring", ALICE, undefined, NOW + 50),
  );
  assert.equal(touched.claim.lastActiveAt, NOW + 50);
  assert.equal(touched.claim.expiresAt, NOW + 100);
  assert.deepEqual(findInactiveClaims(touched.store, NOW + 99), []);
  assert.deepEqual(findInactiveClaims(touched.store, NOW + 100), ["expiring"]);
  assert.deepEqual(store, before);
});

test("findInactiveClaims: inactivity threshold, boundary, sorting and no-policy behavior", () => {
  let store = emptyStore();
  store = seedClaim(store, "old", ALICE, {
    bounds: boundsAt(0, 0),
    now: NOW - 1000,
  }).store;
  store = seedClaim(store, "fresh", BOB, {
    bounds: boundsAt(100, 0),
    now: NOW - 10,
  }).store;
  store = seedClaim(store, "edge", CAROL, {
    bounds: boundsAt(200, 0),
    now: NOW - 100,
  }).store;
  store = seedClaim(store, "future", DAVE, {
    bounds: boundsAt(300, 0),
    now: NOW,
  }).store;
  const before = structuredClone(store);

  // The threshold is inclusive: now - lastActiveAt === inactivitySeconds is inactive.
  assert.deepEqual(findInactiveClaims(store, NOW, { inactivitySeconds: 100 }), [
    "edge",
    "old",
  ]);
  assert.deepEqual(findInactiveClaims(store, NOW, { inactivitySeconds: 99 }), [
    "edge",
    "old",
  ]);
  assert.deepEqual(findInactiveClaims(store, NOW, { inactivitySeconds: 999 }), [
    "old",
  ]);
  assert.deepEqual(
    findInactiveClaims(store, NOW, { inactivitySeconds: 1000 }),
    ["old"],
  );
  assert.deepEqual(
    findInactiveClaims(store, NOW, { inactivitySeconds: 1001 }),
    [],
  );
  assert.deepEqual(findInactiveClaims(store, NOW, { inactivitySeconds: 0 }), [
    "edge",
    "fresh",
    "future",
    "old",
  ]);

  // No inactivity policy (omitted, null, or empty) means only absolute expiry is considered.
  assert.deepEqual(findInactiveClaims(store, NOW), []);
  assert.deepEqual(findInactiveClaims(store, NOW, {}), []);
  assert.deepEqual(
    findInactiveClaims(store, NOW, { inactivitySeconds: null }),
    [],
  );
  assert.deepEqual(store, before);
});

test("findInactiveClaims: absolute expiry is authoritative and inclusive", () => {
  let store = emptyStore();
  store = seedClaim(store, "expired-now", ALICE, {
    bounds: boundsAt(0, 0),
    now: NOW,
    expiresAt: NOW + 1,
  }).store;
  store = seedClaim(store, "expired-past", BOB, {
    bounds: boundsAt(100, 0),
    now: NOW,
    expiresAt: NOW + 10,
  }).store;
  store = seedClaim(store, "alive", CAROL, {
    bounds: boundsAt(200, 0),
    now: NOW,
    expiresAt: NOW + 100,
  }).store;
  store = seedClaim(store, "no-expiry", DAVE, {
    bounds: boundsAt(300, 0),
    now: NOW,
  }).store;
  const before = structuredClone(store);

  assert.deepEqual(findInactiveClaims(store, NOW, {}), []);
  assert.deepEqual(findInactiveClaims(store, NOW + 1, {}), ["expired-now"]);
  assert.deepEqual(findInactiveClaims(store, NOW + 10, {}), [
    "expired-now",
    "expired-past",
  ]);
  assert.deepEqual(findInactiveClaims(store, NOW + 100, {}), [
    "alive",
    "expired-now",
    "expired-past",
  ]);
  assert.deepEqual(store, before);
});

test("findInactiveClaims: inactivity and absolute expiry are combined", () => {
  let store = emptyStore();
  store = seedClaim(store, "late-active-expired", ALICE, {
    bounds: boundsAt(0, 0),
    now: NOW,
    expiresAt: NOW + 5,
  }).store;
  store = seedClaim(store, "stale-no-expiry", BOB, {
    bounds: boundsAt(100, 0),
    now: NOW - 1000,
  }).store;
  store = seedClaim(store, "late-active", CAROL, {
    bounds: boundsAt(200, 0),
    now: NOW,
  }).store;
  store = seedClaim(store, "stale-future-expiry", DAVE, {
    bounds: boundsAt(300, 0),
    now: NOW - 1000,
    expiresAt: NOW + 1000,
  }).store;

  // expired by expiry only, stale by inactivity only, and stale despite a future expiry.
  assert.deepEqual(
    findInactiveClaims(store, NOW + 10, { inactivitySeconds: 100 }),
    ["late-active-expired", "stale-future-expiry", "stale-no-expiry"],
  );
});

test("findInactiveClaims/reclaimInactive: invalid now or malformed policy throws RangeError", () => {
  const store = seedClaim(emptyStore(), "plot", ALICE, {
    bounds: boundsAt(0, 0),
  }).store;

  assert.throws(() => findInactiveClaims(store, Number.NaN), RangeError);
  assert.throws(() => findInactiveClaims(store, -1), RangeError);
  assert.throws(
    () => findInactiveClaims(store, NOW, { inactivitySeconds: -1 }),
    RangeError,
  );
  assert.throws(
    () =>
      findInactiveClaims(store, NOW, {
        inactivitySeconds: Number.POSITIVE_INFINITY,
      }),
    RangeError,
  );
  assert.throws(
    () => findInactiveClaims(store, NOW, { maxClaimsPerPlayer: 1.5 }),
    RangeError,
  );
  assert.throws(() => reclaimInactive(store, -1), RangeError);
  assert.throws(
    () => reclaimInactive(store, NOW, { inactivitySeconds: -1 }),
    RangeError,
  );
});

test("reclaimInactive: removes only inactive claims, returns sorted ids and fresh state", () => {
  let store = emptyStore();
  store = seedClaim(store, "z-stale", ALICE, {
    bounds: boundsAt(0, 0),
    now: NOW - 1000,
  }).store;
  store = seedClaim(store, "a-expired", BOB, {
    bounds: boundsAt(100, 0),
    now: NOW,
    expiresAt: NOW + 5,
  }).store;
  store = seedClaim(store, "m-active", CAROL, {
    bounds: boundsAt(200, 0),
    now: NOW,
  }).store;
  const before = structuredClone(store);

  const result = reclaimInactive(store, NOW + 10, { inactivitySeconds: 100 });
  assert.deepEqual(result, {
    ok: true,
    reclaimed: ["a-expired", "z-stale"],
    store: { claims: { "m-active": store.claims["m-active"] as ClaimRecord } },
  });
  assert.notEqual(result.store, store);
  assert.deepEqual(store, before);

  // A reclaimed id is free to be claimed again.
  const recreated = unwrap(
    createClaim(
      result.store,
      { claimId: "a-expired", owner: BOB, bounds: boundsAt(100, 0) },
      undefined,
      NOW + 11,
    ),
  );
  assert.equal(recreated.claim.claimId, "a-expired");

  // Without an inactivity policy only absolute expiry is reclaimed.
  assert.deepEqual(reclaimInactive(store, NOW + 10, {}).reclaimed, [
    "a-expired",
  ]);

  // Nothing inactive: empty reclaimed list and still a fresh store copy.
  const none = reclaimInactive(store, NOW, {});
  assert.equal(none.ok, true);
  assert.deepEqual(none.reclaimed, []);
  assert.deepEqual(none.store, store);
  assert.notEqual(none.store, store);
  assert.deepEqual(store, before);
});

test("claimsForPlayer: sorted owner/member claims, exact role filters and owner precedence", () => {
  let store = emptyStore();
  // Insertion order is c2, c3, c1; expected results are sorted by claim id.
  store = seedClaim(store, "c2", BOB, { bounds: boundsAt(100, 0) }).store;
  store = seedClaim(store, "c3", CAROL, { bounds: boundsAt(200, 0) }).store;
  store = seedClaim(store, "c1", ALICE, { bounds: boundsAt(0, 0) }).store;
  store = unwrap(
    assignRole(store, "c1", ALICE, BOB, "co-owner", undefined, NOW + 1),
  ).store;
  store = unwrap(
    assignRole(store, "c1", ALICE, CAROL, "trusted", undefined, NOW + 2),
  ).store;
  store = unwrap(
    assignRole(store, "c1", ALICE, DAVE, "visitor", undefined, NOW + 3),
  ).store;
  store = unwrap(
    assignRole(store, "c2", BOB, ALICE, "trusted", undefined, NOW + 4),
  ).store;
  const before = structuredClone(store);

  // alice owns c1 and is trusted on c2.
  assert.deepEqual(ids(claimsForPlayer(store, ALICE)), ["c1", "c2"]);
  assert.deepEqual(ids(claimsForPlayer(store, ALICE, "owner")), ["c1"]);
  assert.deepEqual(ids(claimsForPlayer(store, ALICE, "trusted")), ["c2"]);
  assert.deepEqual(ids(claimsForPlayer(store, ALICE, "co-owner")), []);
  assert.deepEqual(ids(claimsForPlayer(store, ALICE, "visitor")), []);

  // bob is co-owner on c1 and owns c2.
  assert.deepEqual(ids(claimsForPlayer(store, BOB)), ["c1", "c2"]);
  assert.deepEqual(ids(claimsForPlayer(store, BOB, "co-owner")), ["c1"]);
  assert.deepEqual(ids(claimsForPlayer(store, BOB, "owner")), ["c2"]);
  assert.deepEqual(ids(claimsForPlayer(store, BOB, "trusted")), []);

  // carol is trusted on c1 and owns c3.
  assert.deepEqual(ids(claimsForPlayer(store, CAROL)), ["c1", "c3"]);
  assert.deepEqual(ids(claimsForPlayer(store, CAROL, "trusted")), ["c1"]);
  assert.deepEqual(ids(claimsForPlayer(store, CAROL, "owner")), ["c3"]);
  assert.deepEqual(ids(claimsForPlayer(store, CAROL, "co-owner")), []);

  assert.deepEqual(ids(claimsForPlayer(store, DAVE)), ["c1"]);
  assert.deepEqual(ids(claimsForPlayer(store, DAVE, "visitor")), ["c1"]);
  assert.deepEqual(ids(claimsForPlayer(store, DAVE, "trusted")), []);

  // Unknown, empty, whitespace-only and non-member pubkeys match nothing.
  assert.deepEqual(claimsForPlayer(store, ERIN), []);
  assert.deepEqual(claimsForPlayer(store, ""), []);
  assert.deepEqual(claimsForPlayer(store, "   "), []);
  assert.deepEqual(claimsForPlayer(store, "outsider", "visitor"), []);
  // An invalid runtime role matches nothing instead of throwing.
  assert.deepEqual(
    claimsForPlayer(store, ALICE, "admin" as unknown as ClaimRole),
    [],
  );

  // Records are returned by reference and do not mutate the input store.
  assert.equal(claimsForPlayer(store, ALICE)[0], store.claims.c1);
  assert.deepEqual(store, before);

  // Ownership always counts as owner, even if a stray member entry disagrees.
  const forged = structuredClone(store);
  const forgedOwner = forged.claims.c2 as ClaimRecord;
  forgedOwner.members[BOB] = "visitor";
  assert.deepEqual(ids(claimsForPlayer(forged, BOB, "owner")), ["c2"]);
  assert.deepEqual(ids(claimsForPlayer(forged, BOB, "visitor")), []);
});
