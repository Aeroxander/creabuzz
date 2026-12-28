import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assignRole,
  canPerform,
  leaveClaim,
  removeMember,
  transferClaim,
  type ClaimPolicy,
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
  requireClaim,
  seedClaim,
  unwrap,
} from "./helpers.js";

/**
 * Owner alice; co-owners carol and bob (carol inserted first so promotion must
 * use pubkey order); dave trusted; erin visitor. lastActiveAt = NOW + 4.
 */
function memberFixture(): {
  store: ClaimStore;
  claim: ClaimRecord;
} {
  let store = seedClaim(emptyStore(), "plot", ALICE, {
    bounds: boundsAt(0, 0),
  }).store;
  store = unwrap(
    assignRole(store, "plot", ALICE, CAROL, "co-owner", undefined, NOW + 1),
  ).store;
  store = unwrap(
    assignRole(store, "plot", ALICE, BOB, "co-owner", undefined, NOW + 2),
  ).store;
  store = unwrap(
    assignRole(store, "plot", ALICE, DAVE, "trusted", undefined, NOW + 3),
  ).store;
  store = unwrap(
    assignRole(store, "plot", ALICE, ERIN, "visitor", undefined, NOW + 4),
  ).store;
  return { store, claim: store.claims.plot as ClaimRecord };
}

/** Owner alice; bob co-owner; carol trusted; dave visitor. lastActiveAt = NOW + 3. */
function transferFixture(): {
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

test("assignRole: the owner grants/changes non-owner roles and refreshes activity", () => {
  const seeded = seedClaim(emptyStore(), "plot", ALICE, {
    bounds: boundsAt(0, 0),
  });
  const store = seeded.store;
  const snapshot = structuredClone(store);

  const trusted = unwrap(
    assignRole(store, "plot", ALICE, BOB, "trusted", undefined, NOW + 10),
  );
  assert.deepEqual(trusted.claim.members, { bob: "trusted" });
  assert.equal(trusted.claim.lastActiveAt, NOW + 10);
  assert.equal(trusted.claim.createdAt, NOW);
  assert.equal(trusted.claim.owner, ALICE);
  assert.notEqual(trusted.store, store);
  assert.equal(trusted.store.claims.plot, trusted.claim);
  assert.deepEqual(store, snapshot);
  const trustedSnapshot = structuredClone(trusted.store);

  const visitor = unwrap(
    assignRole(
      trusted.store,
      "plot",
      ALICE,
      CAROL,
      "visitor",
      undefined,
      NOW + 20,
    ),
  );
  assert.deepEqual(visitor.claim.members, { bob: "trusted", carol: "visitor" });
  assert.equal(visitor.claim.lastActiveAt, NOW + 20);
  assert.deepEqual(trusted.store, trustedSnapshot);

  // Reassigning an existing member changes only that role, preserves others, and touches.
  const reassigned = unwrap(
    assignRole(
      visitor.store,
      "plot",
      ALICE,
      BOB,
      "co-owner",
      undefined,
      NOW + 30,
    ),
  );
  assert.deepEqual(reassigned.claim.members, {
    bob: "co-owner",
    carol: "visitor",
  });
  assert.equal(reassigned.claim.lastActiveAt, NOW + 30);
  assert.equal(reassigned.claim.createdAt, NOW);
  assert.notEqual(reassigned.store, visitor.store);
});

test("assignRole: rejects non-managers, owner targets, owner/invalid roles and disabled co-owners", () => {
  const fixture = memberFixture();
  const store = fixture.store;
  const before = structuredClone(store);

  // Default policy: manage is owner-only, so a co-owner cannot assign.
  expectFailure(
    assignRole(store, "plot", BOB, ERIN, "trusted", undefined, NOW + 10),
    "not_allowed",
  );
  expectFailure(
    assignRole(store, "plot", "outsider", ERIN, "trusted", undefined, NOW + 10),
    "not_allowed",
  );
  expectFailure(
    assignRole(store, "plot", ALICE, "", "trusted", undefined, NOW + 10),
    "invalid_target",
  );
  expectFailure(
    assignRole(store, "plot", ALICE, "   ", "trusted", undefined, NOW + 10),
    "invalid_target",
  );
  expectFailure(
    assignRole(store, "plot", ALICE, ALICE, "trusted", undefined, NOW + 10),
    "target_is_owner",
  );
  expectFailure(
    assignRole(store, "plot", ALICE, ERIN, "owner", undefined, NOW + 10),
    "invalid_role",
  );
  expectFailure(
    assignRole(
      store,
      "plot",
      ALICE,
      ERIN,
      "admin" as unknown as ClaimRole,
      undefined,
      NOW + 10,
    ),
    "invalid_role",
  );
  expectFailure(
    assignRole(
      store,
      "plot",
      ALICE,
      DAVE,
      "co-owner",
      { allowCoOwners: false },
      NOW + 10,
    ),
    "co_owners_disabled",
  );
  expectFailure(
    assignRole(store, "missing", ALICE, ERIN, "trusted", undefined, NOW + 10),
    "claim_not_found",
  );
  expectFailure(
    assignRole(store, "", ALICE, ERIN, "trusted", undefined, NOW + 10),
    "invalid_claim_id",
  );
  expectFailure(
    assignRole(
      store,
      "plot",
      ALICE,
      ERIN,
      "trusted",
      { inactivitySeconds: -1 },
      NOW + 10,
    ),
    "invalid_policy",
  );
  expectFailure(
    assignRole(store, "plot", ALICE, ERIN, "trusted", undefined, Number.NaN),
    "invalid_now",
  );
  assert.deepEqual(store, before);

  // With co-owners disabled, visitors and trusted members can still be assigned.
  const visitor = unwrap(
    assignRole(
      store,
      "plot",
      ALICE,
      ERIN,
      "visitor",
      { allowCoOwners: false },
      NOW + 20,
    ),
  );
  assert.equal(visitor.claim.members[ERIN], "visitor");
  assert.equal(visitor.claim.lastActiveAt, NOW + 20);
  const trusted = unwrap(
    assignRole(
      visitor.store,
      "plot",
      ALICE,
      ERIN,
      "trusted",
      { allowCoOwners: false },
      NOW + 21,
    ),
  );
  assert.equal(trusted.claim.members[ERIN], "trusted");

  // Demoting an existing co-owner is still allowed when grants are disabled.
  const demoted = unwrap(
    assignRole(
      trusted.store,
      "plot",
      ALICE,
      BOB,
      "trusted",
      { allowCoOwners: false },
      NOW + 22,
    ),
  );
  assert.equal(demoted.claim.members[BOB], "trusted");
  assert.equal(demoted.claim.members[CAROL], "co-owner");
  assert.deepEqual(store, before);
});

test("removeMember: owner-only by default, protects the owner and reports absent members", () => {
  const fixture = memberFixture();
  const store = fixture.store;
  const before = structuredClone(store);

  expectFailure(
    removeMember(store, "plot", BOB, CAROL, undefined, NOW + 10),
    "not_allowed",
  );
  expectFailure(
    removeMember(store, "plot", "outsider", CAROL, undefined, NOW + 10),
    "not_allowed",
  );
  expectFailure(
    removeMember(store, "plot", ALICE, ALICE, undefined, NOW + 10),
    "target_is_owner",
  );
  expectFailure(
    removeMember(store, "plot", ALICE, "", undefined, NOW + 10),
    "invalid_target",
  );
  expectFailure(
    removeMember(store, "plot", ALICE, "nobody", undefined, NOW + 10),
    "member_not_found",
  );
  expectFailure(
    removeMember(store, "missing", ALICE, CAROL, undefined, NOW + 10),
    "claim_not_found",
  );
  expectFailure(
    removeMember(store, "", ALICE, CAROL, undefined, NOW + 10),
    "invalid_claim_id",
  );
  expectFailure(
    removeMember(
      store,
      "plot",
      ALICE,
      CAROL,
      undefined,
      Number.POSITIVE_INFINITY,
    ),
    "invalid_now",
  );
  assert.deepEqual(store, before);

  const removed = unwrap(
    removeMember(store, "plot", ALICE, CAROL, undefined, NOW + 20),
  );
  assert.equal(Object.hasOwn(removed.claim.members, CAROL), false);
  assert.equal(removed.claim.members[BOB], "co-owner");
  assert.equal(removed.claim.members[DAVE], "trusted");
  assert.equal(removed.claim.members[ERIN], "visitor");
  assert.equal(removed.claim.owner, ALICE);
  assert.equal(removed.claim.lastActiveAt, NOW + 20);
  assert.equal(removed.claim.createdAt, NOW);
  assert.equal(Object.hasOwn(removed.claim.members, ALICE), false);
  assert.deepEqual(store, before);

  // Removing an absent member is an explicit failure, not an idempotent success.
  expectFailure(
    removeMember(removed.store, "plot", ALICE, CAROL, undefined, NOW + 21),
    "member_not_found",
  );

  // Removing a visitor is a management action, so activity is refreshed.
  const removedVisitor = unwrap(
    removeMember(fixture.store, "plot", ALICE, ERIN, undefined, NOW + 22),
  );
  assert.equal(Object.hasOwn(removedVisitor.claim.members, ERIN), false);
  assert.equal(removedVisitor.claim.lastActiveAt, NOW + 22);
});

test("management: permissions.manage can delegate assignRole and removeMember to co-owners", () => {
  const policy: ClaimPolicy = { permissions: { manage: "co-owner" } };
  let store = seedClaim(emptyStore(), "plot", ALICE, {
    bounds: boundsAt(0, 0),
  }).store;
  store = unwrap(
    assignRole(store, "plot", ALICE, BOB, "co-owner", undefined, NOW),
  ).store;

  // Without the policy the co-owner is still denied.
  expectFailure(
    assignRole(store, "plot", BOB, CAROL, "trusted", undefined, NOW + 1),
    "not_allowed",
  );

  const granted = unwrap(
    assignRole(store, "plot", BOB, CAROL, "trusted", policy, NOW + 10),
  );
  assert.equal(granted.claim.members[CAROL], "trusted");
  assert.equal(granted.claim.lastActiveAt, NOW + 10);

  // A delegated manager may grant co-owner when allowCoOwners is enabled.
  const coOwnerGrant = unwrap(
    assignRole(granted.store, "plot", BOB, DAVE, "co-owner", policy, NOW + 11),
  );
  assert.equal(coOwnerGrant.claim.members[DAVE], "co-owner");
  assert.equal(coOwnerGrant.claim.members[CAROL], "trusted");

  // Trusted members do not inherit the delegated manage permission.
  expectFailure(
    removeMember(coOwnerGrant.store, "plot", CAROL, DAVE, policy, NOW + 12),
    "not_allowed",
  );

  const removed = unwrap(
    removeMember(coOwnerGrant.store, "plot", BOB, CAROL, policy, NOW + 20),
  );
  assert.equal(Object.hasOwn(removed.claim.members, CAROL), false);
  assert.equal(removed.claim.members[DAVE], "co-owner");
  assert.equal(removed.claim.lastActiveAt, NOW + 20);

  // Delegation never makes the owner assignable or removable.
  expectFailure(
    removeMember(removed.store, "plot", BOB, ALICE, policy, NOW + 21),
    "target_is_owner",
  );
  expectFailure(
    assignRole(removed.store, "plot", BOB, ALICE, "visitor", policy, NOW + 21),
    "target_is_owner",
  );
  // And without the policy, the delegated co-owner loses management again.
  expectFailure(
    assignRole(
      removed.store,
      "plot",
      BOB,
      ERIN,
      "visitor",
      undefined,
      NOW + 22,
    ),
    "not_allowed",
  );
});

test("transferClaim: default transfer retains the previous owner as co-owner and cleans members", () => {
  const fixture = transferFixture();
  const store = fixture.store;
  const before = structuredClone(store);

  // dave is a visitor member who becomes owner; he must be removed from members.
  const transferred = unwrap(
    transferClaim(store, "plot", ALICE, DAVE, undefined, NOW + 10),
  );
  assert.equal(transferred.claim.owner, DAVE);
  assert.deepEqual(transferred.claim.members, {
    alice: "co-owner",
    bob: "co-owner",
    carol: "trusted",
  });
  assert.equal(Object.hasOwn(transferred.claim.members, DAVE), false);
  assert.equal(Object.hasOwn(transferred.claim.members, ALICE), true);
  assert.equal(transferred.claim.createdAt, NOW);
  assert.equal(transferred.claim.lastActiveAt, NOW + 10);
  assert.deepEqual(transferred.claim.bounds, boundsAt(0, 0));
  assert.notEqual(transferred.store, store);
  assert.deepEqual(store, before);

  // The previous owner is now a co-owner and loses transfer rights by default.
  assert.equal(canPerform(transferred.claim, ALICE, "transfer"), false);
  assert.equal(canPerform(transferred.claim, DAVE, "transfer"), true);
  expectFailure(
    transferClaim(transferred.store, "plot", ALICE, CAROL, undefined, NOW + 20),
    "not_allowed",
  );

  // Transferring onward: the new previous owner becomes a co-owner, and the new owner is removed.
  const onward = unwrap(
    transferClaim(transferred.store, "plot", DAVE, CAROL, undefined, NOW + 30),
  );
  assert.equal(onward.claim.owner, CAROL);
  assert.deepEqual(onward.claim.members, {
    alice: "co-owner",
    bob: "co-owner",
    dave: "co-owner",
  });
  assert.equal(Object.hasOwn(onward.claim.members, CAROL), false);
  assert.equal(onward.claim.lastActiveAt, NOW + 30);
  assert.deepEqual(transferred.store, {
    claims: { plot: transferred.claim },
  });

  // Transferring to an existing member removes that member's old grant.
  const toCoOwner = unwrap(
    transferClaim(store, "plot", ALICE, BOB, undefined, NOW + 40),
  );
  assert.equal(toCoOwner.claim.owner, BOB);
  assert.deepEqual(toCoOwner.claim.members, {
    alice: "co-owner",
    carol: "trusted",
    dave: "visitor",
  });
  assert.equal(Object.hasOwn(toCoOwner.claim.members, BOB), false);
});

test("transferClaim: enforces owner-only default, allowTransfer, new-owner checks and retention options", () => {
  const fixture = transferFixture();
  const store = fixture.store;
  const before = structuredClone(store);

  expectFailure(
    transferClaim(store, "plot", BOB, CAROL, undefined, NOW + 10),
    "not_allowed",
  );
  expectFailure(
    transferClaim(store, "plot", "outsider", CAROL, undefined, NOW + 10),
    "not_allowed",
  );
  expectFailure(
    transferClaim(store, "plot", ALICE, "", undefined, NOW + 10),
    "invalid_new_owner",
  );
  expectFailure(
    transferClaim(store, "plot", ALICE, "   ", undefined, NOW + 10),
    "invalid_new_owner",
  );
  expectFailure(
    transferClaim(store, "plot", ALICE, ALICE, undefined, NOW + 10),
    "same_owner",
  );
  expectFailure(
    transferClaim(
      store,
      "plot",
      ALICE,
      CAROL,
      { allowTransfer: false },
      NOW + 10,
    ),
    "transfer_disabled",
  );
  expectFailure(
    transferClaim(store, "missing", ALICE, CAROL, undefined, NOW + 10),
    "claim_not_found",
  );
  expectFailure(
    transferClaim(store, "", ALICE, CAROL, undefined, NOW + 10),
    "invalid_claim_id",
  );
  expectFailure(
    transferClaim(
      store,
      "plot",
      ALICE,
      CAROL,
      { inactivitySeconds: -1 },
      NOW + 10,
    ),
    "invalid_policy",
  );
  expectFailure(
    transferClaim(store, "plot", ALICE, CAROL, undefined, Number.NaN),
    "invalid_now",
  );
  assert.deepEqual(store, before);

  // retainPreviousOwnerAsCoOwner: false removes the old owner instead.
  const noRetain = unwrap(
    transferClaim(
      store,
      "plot",
      ALICE,
      CAROL,
      { retainPreviousOwnerAsCoOwner: false },
      NOW + 20,
    ),
  );
  assert.equal(noRetain.claim.owner, CAROL);
  assert.deepEqual(noRetain.claim.members, {
    bob: "co-owner",
    dave: "visitor",
  });
  assert.equal(Object.hasOwn(noRetain.claim.members, ALICE), false);
  assert.equal(Object.hasOwn(noRetain.claim.members, CAROL), false);

  // A world with co-owners disabled never gains a co-owner from transfer retention,
  // even though retainPreviousOwnerAsCoOwner defaults to true.
  const noCoOwners = unwrap(
    transferClaim(
      store,
      "plot",
      ALICE,
      CAROL,
      { allowCoOwners: false },
      NOW + 30,
    ),
  );
  assert.equal(noCoOwners.claim.owner, CAROL);
  assert.deepEqual(noCoOwners.claim.members, {
    bob: "co-owner",
    dave: "visitor",
  });
  assert.equal(Object.hasOwn(noCoOwners.claim.members, ALICE), false);

  // The policy can delegate transfer to a co-owner. The *previous owner* still
  // becomes a co-owner, while the acting co-owner keeps their own membership.
  const delegatedPolicy: ClaimPolicy = {
    permissions: { transfer: "co-owner" },
  };
  const delegated = unwrap(
    transferClaim(store, "plot", BOB, ERIN, delegatedPolicy, NOW + 40),
  );
  assert.equal(delegated.claim.owner, ERIN);
  assert.deepEqual(delegated.claim.members, {
    alice: "co-owner",
    bob: "co-owner",
    carol: "trusted",
    dave: "visitor",
  });

  // Trusted members still cannot transfer under the delegated policy.
  expectFailure(
    transferClaim(
      delegated.store,
      "plot",
      CAROL,
      BOB,
      delegatedPolicy,
      NOW + 50,
    ),
    "not_allowed",
  );
  assert.deepEqual(store, before);
});

test("leaveClaim: members leave, visitors do not bump activity, contributors do", () => {
  const fixture = memberFixture();
  const store = fixture.store;
  const before = structuredClone(store);
  assert.equal(fixture.claim.lastActiveAt, NOW + 4);

  // A visitor leaving is removed but does not refresh activity.
  const visitorLeft = unwrap(
    leaveClaim(store, "plot", ERIN, undefined, NOW + 10),
  );
  const visitorClaim = requireClaim(visitorLeft.claim);
  assert.equal(Object.hasOwn(visitorClaim.members, ERIN), false);
  assert.equal(visitorClaim.members[BOB], "co-owner");
  assert.equal(visitorClaim.members[CAROL], "co-owner");
  assert.equal(visitorClaim.members[DAVE], "trusted");
  assert.equal(visitorClaim.owner, ALICE);
  assert.equal(visitorClaim.lastActiveAt, NOW + 4);
  assert.notEqual(visitorLeft.store, store);
  assert.deepEqual(store, before);

  // Even if a policy lowers "use" to visitor, visitors never refresh activity.
  const relaxedVisitor = unwrap(
    leaveClaim(
      store,
      "plot",
      ERIN,
      { permissions: { use: "visitor" } },
      NOW + 10,
    ),
  );
  assert.equal(requireClaim(relaxedVisitor.claim).lastActiveAt, NOW + 4);

  // A trusted member leaving does refresh activity.
  const trustedLeft = unwrap(
    leaveClaim(visitorLeft.store, "plot", DAVE, undefined, NOW + 20),
  );
  const trustedClaim = requireClaim(trustedLeft.claim);
  assert.equal(Object.hasOwn(trustedClaim.members, DAVE), false);
  assert.equal(trustedClaim.members[BOB], "co-owner");
  assert.equal(trustedClaim.lastActiveAt, NOW + 20);

  // A co-owner leaving does refresh activity.
  const coOwnerLeft = unwrap(
    leaveClaim(trustedLeft.store, "plot", CAROL, undefined, NOW + 30),
  );
  const coOwnerClaim = requireClaim(coOwnerLeft.claim);
  assert.equal(Object.hasOwn(coOwnerClaim.members, CAROL), false);
  assert.equal(coOwnerClaim.members[BOB], "co-owner");
  assert.equal(coOwnerClaim.members[DAVE], undefined);
  assert.equal(coOwnerClaim.lastActiveAt, NOW + 30);

  // Raising "use" above trusted means a trusted leaver no longer refreshes activity.
  const restricted = unwrap(
    leaveClaim(
      store,
      "plot",
      DAVE,
      { permissions: { use: "co-owner" } },
      NOW + 40,
    ),
  );
  const restrictedClaim = requireClaim(restricted.claim);
  assert.equal(Object.hasOwn(restrictedClaim.members, DAVE), false);
  assert.equal(restrictedClaim.lastActiveAt, NOW + 4);
  assert.deepEqual(store, before);
});

test("leaveClaim: failures for outsiders, missing claims and invalid arguments", () => {
  const fixture = memberFixture();
  const store = fixture.store;
  const before = structuredClone(store);

  expectFailure(
    leaveClaim(store, "plot", "outsider", undefined, NOW + 10),
    "not_allowed",
  );
  expectFailure(
    leaveClaim(store, "missing", BOB, undefined, NOW + 10),
    "claim_not_found",
  );
  expectFailure(
    leaveClaim(store, "", BOB, undefined, NOW + 10),
    "invalid_claim_id",
  );
  expectFailure(
    leaveClaim(store, "plot", ERIN, { inactivitySeconds: -1 }, NOW + 10),
    "invalid_policy",
  );
  expectFailure(
    leaveClaim(store, "plot", ERIN, undefined, Number.NaN),
    "invalid_now",
  );
  assert.deepEqual(store, before);
});

test("leaveClaim: owner exit promotes the alphabetically first co-owner, not the first inserted", () => {
  const fixture = memberFixture();
  const store = fixture.store;
  const before = structuredClone(store);

  // Fixture insertion order: carol was granted before bob.
  assert.deepEqual(Object.keys(fixture.claim.members).slice(0, 2), [
    CAROL,
    BOB,
  ]);
  assert.equal(fixture.claim.lastActiveAt, NOW + 4);

  const left = unwrap(leaveClaim(store, "plot", ALICE, undefined, NOW + 100));
  const promoted = requireClaim(left.claim);
  assert.equal(promoted.owner, BOB);
  assert.equal(Object.hasOwn(promoted.members, BOB), false);
  assert.equal(Object.hasOwn(promoted.members, ALICE), false);
  assert.equal(promoted.members[CAROL], "co-owner");
  assert.equal(promoted.members[DAVE], "trusted");
  assert.equal(promoted.members[ERIN], "visitor");
  assert.equal(promoted.createdAt, NOW);
  assert.equal(promoted.lastActiveAt, NOW + 100);
  assert.deepEqual(promoted.bounds, fixture.claim.bounds);
  assert.equal(promoted.claimId, "plot");
  assert.notEqual(left.store, store);
  assert.deepEqual(store, before);

  // Old owner is now a co-owner; the promoted owner holds owner permissions.
  assert.equal(canPerform(promoted, ALICE, "transfer"), false);
  assert.equal(canPerform(promoted, BOB, "transfer"), true);
  assert.equal(canPerform(promoted, CAROL, "transfer"), false);

  // Existing co-owners are still promoted when grants are disabled or transfer is off.
  const coOwnersDisabled = unwrap(
    leaveClaim(store, "plot", ALICE, { allowCoOwners: false }, NOW + 110),
  );
  assert.equal(requireClaim(coOwnersDisabled.claim).owner, BOB);
  const transferDisabled = unwrap(
    leaveClaim(store, "plot", ALICE, { allowTransfer: false }, NOW + 120),
  );
  assert.equal(requireClaim(transferDisabled.claim).owner, BOB);
});

test("leaveClaim: owner exit without a co-owner releases the claim; siblings survive", () => {
  let store = seedClaim(emptyStore(), "plot", ALICE, {
    bounds: boundsAt(0, 0),
  }).store;
  store = unwrap(
    assignRole(store, "plot", ALICE, BOB, "trusted", undefined, NOW + 1),
  ).store;
  store = unwrap(
    assignRole(store, "plot", ALICE, CAROL, "visitor", undefined, NOW + 2),
  ).store;
  store = seedClaim(store, "other", BOB, { bounds: boundsAt(100, 0) }).store;
  const before = structuredClone(store);

  const left = unwrap(leaveClaim(store, "plot", ALICE, undefined, NOW + 10));
  assert.equal(left.claim, null);
  assert.equal(Object.hasOwn(left.store.claims, "plot"), false);
  assert.equal(Object.hasOwn(left.store.claims, "other"), true);
  assert.deepEqual(left.store.claims.other, before.claims.other);
  assert.notEqual(left.store, store);
  assert.deepEqual(store, before);

  // No members at all: the claim is still released rather than left ownerless.
  const solo = seedClaim(emptyStore(), "solo", ALICE, {
    bounds: boundsAt(0, 0),
  });
  const soloBefore = structuredClone(solo.store);
  const soloLeft = unwrap(
    leaveClaim(solo.store, "solo", ALICE, undefined, NOW + 10),
  );
  assert.equal(soloLeft.claim, null);
  assert.deepEqual(soloLeft.store.claims, {});
  assert.deepEqual(solo.store, soloBefore);
});
