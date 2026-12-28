import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CLAIM_ROLE_RANK,
  DEFAULT_CLAIM_PERMISSIONS,
  assignRole,
  canPerform,
  createClaim,
  effectiveRole,
  type ClaimAction,
  type ClaimPolicy,
  type ClaimRecord,
  type ClaimRole,
  type ClaimStore,
  type CreateClaimInput,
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

function roleFixture(): { store: ClaimStore; claim: ClaimRecord } {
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

test("createClaim: builds a complete record without mutating the input store", () => {
  const store = emptyStore();
  const snapshot = structuredClone(store);
  const inputBounds = boundsAt(1, 2, 10, 20);
  const created = unwrap(
    createClaim(
      store,
      {
        claimId: "plot-1",
        owner: ALICE,
        bounds: inputBounds,
        label: "Homestead",
        metadata: { crop: "turnip", tags: ["a", "b"] },
      },
      undefined,
      NOW,
    ),
  );

  assert.notEqual(created.store, store);
  assert.deepEqual(store, snapshot);
  assert.equal(created.store.claims["plot-1"], created.claim);
  assert.equal(created.claim.claimId, "plot-1");
  assert.equal(created.claim.owner, ALICE);
  assert.deepEqual(created.claim.members, {});
  assert.deepEqual(created.claim.bounds, { x: 1, z: 2, width: 10, depth: 20 });
  assert.notEqual(created.claim.bounds, inputBounds);
  assert.equal(created.claim.createdAt, NOW);
  assert.equal(created.claim.lastActiveAt, NOW);
  assert.equal(created.claim.label, "Homestead");
  assert.deepEqual(created.claim.metadata, {
    crop: "turnip",
    tags: ["a", "b"],
  });
  assert.equal("expiresAt" in created.claim, false);

  // Existing records are carried over without being rewritten.
  const second = unwrap(
    createClaim(
      created.store,
      { claimId: "plot-2", owner: BOB, bounds: boundsAt(100, 0) },
      undefined,
      NOW + 1,
    ),
  );
  assert.equal(second.store.claims["plot-1"], created.claim);
  assert.equal(Object.hasOwn(created.store.claims, "plot-2"), false);
});

test("createClaim: omits optional fields and accepts a future expiry", () => {
  const minimal = unwrap(
    createClaim(
      emptyStore(),
      { claimId: "minimal", owner: ALICE, bounds: boundsAt(0, 0) },
      undefined,
      NOW,
    ),
  );
  assert.deepEqual(minimal.claim, {
    claimId: "minimal",
    bounds: boundsAt(0, 0),
    owner: ALICE,
    members: {},
    createdAt: NOW,
    lastActiveAt: NOW,
  });

  const expiring = unwrap(
    createClaim(
      emptyStore(),
      {
        claimId: "expiring",
        owner: ALICE,
        bounds: boundsAt(0, 0),
        expiresAt: NOW + 60,
      },
      undefined,
      NOW,
    ),
  );
  assert.equal(expiring.claim.expiresAt, NOW + 60);
});

test("createClaim: defaults now to floored Unix seconds when omitted", () => {
  const before = Math.floor(Date.now() / 1000);
  const created = unwrap(
    createClaim(emptyStore(), {
      claimId: "clock",
      owner: ALICE,
      bounds: boundsAt(0, 0),
    }),
  );
  const after = Math.floor(Date.now() / 1000);
  assert.ok(
    created.claim.createdAt >= before && created.claim.createdAt <= after,
  );
  assert.equal(created.claim.createdAt, created.claim.lastActiveAt);
});

test("createClaim: refuses duplicate ids and invalid claim fields", () => {
  const existing = seedClaim(emptyStore(), "existing", ALICE, {
    bounds: boundsAt(0, 0),
  });
  const base = existing.store;
  const before = structuredClone(base);

  expectFailure(
    createClaim(
      base,
      { claimId: "existing", owner: BOB, bounds: boundsAt(50, 0) },
      undefined,
      NOW,
    ),
    "claim_exists",
  );
  expectFailure(
    createClaim(
      base,
      { claimId: "  ", owner: BOB, bounds: boundsAt(50, 0) },
      undefined,
      NOW,
    ),
    "invalid_claim_id",
  );
  expectFailure(
    createClaim(
      base,
      {
        claimId: 42,
        owner: BOB,
        bounds: boundsAt(50, 0),
      } as unknown as CreateClaimInput,
      undefined,
      NOW,
    ),
    "invalid_claim_id",
  );
  expectFailure(
    createClaim(
      base,
      { claimId: "ok", owner: "  ", bounds: boundsAt(50, 0) },
      undefined,
      NOW,
    ),
    "invalid_owner",
  );
  expectFailure(
    createClaim(
      base,
      {
        claimId: "ok",
        owner: ALICE,
        bounds: { x: 0, z: 0, width: 0, depth: 10 },
      },
      undefined,
      NOW,
    ),
    "invalid_bounds",
  );
  expectFailure(
    createClaim(
      base,
      {
        claimId: "ok",
        owner: ALICE,
        bounds: { x: Number.NaN, z: 0, width: 10, depth: 10 },
      },
      undefined,
      NOW,
    ),
    "invalid_bounds",
  );
  expectFailure(
    createClaim(
      base,
      {
        claimId: "ok",
        owner: ALICE,
        bounds: boundsAt(50, 0),
        label: 7,
      } as unknown as CreateClaimInput,
      undefined,
      NOW,
    ),
    "invalid_label",
  );
  expectFailure(
    createClaim(
      base,
      {
        claimId: "ok",
        owner: ALICE,
        bounds: boundsAt(50, 0),
        metadata: { nested: [1, undefined] },
      } as unknown as CreateClaimInput,
      undefined,
      NOW,
    ),
    "invalid_metadata",
  );
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  expectFailure(
    createClaim(
      base,
      {
        claimId: "ok",
        owner: ALICE,
        bounds: boundsAt(50, 0),
        metadata: cyclic,
      } as unknown as CreateClaimInput,
      undefined,
      NOW,
    ),
    "invalid_metadata",
  );
  expectFailure(
    createClaim(
      emptyStore(),
      null as unknown as CreateClaimInput,
      undefined,
      NOW,
    ),
    "invalid_input",
  );
  assert.deepEqual(base, before);
});

test("createClaim: refuses overlaps, allows edge contact and never overwrites a claim", () => {
  const store = seedClaim(emptyStore(), "plot-a", ALICE, {
    bounds: boundsAt(0, 0, 10, 10),
  }).store;
  const before = structuredClone(store);

  expectFailure(
    createClaim(
      store,
      { claimId: "plot-b", owner: BOB, bounds: boundsAt(5, 0, 10, 10) },
      undefined,
      NOW,
    ),
    "claim_overlap",
  );
  expectFailure(
    createClaim(
      store,
      { claimId: "plot-a", owner: BOB, bounds: boundsAt(100, 0, 10, 10) },
      undefined,
      NOW,
    ),
    "claim_exists",
  );
  assert.deepEqual(store, before);

  // plot-a spans x in [-5, 5]; the new claim spans [5, 15] and only touches it.
  const touching = unwrap(
    createClaim(
      store,
      { claimId: "plot-edge", owner: BOB, bounds: boundsAt(10, 0, 10, 10) },
      undefined,
      NOW + 1,
    ),
  );
  assert.equal(touching.claim.claimId, "plot-edge");
  assert.deepEqual(touching.store.claims["plot-a"], before.claims["plot-a"]);
  assert.deepEqual(store, before);
});

test("createClaim: enforces maxClaimsPerPlayer per owner and does not count membership", () => {
  const policy: ClaimPolicy = { maxClaimsPerPlayer: 1 };
  const first = seedClaim(emptyStore(), "alice-1", ALICE, {
    bounds: boundsAt(0, 0),
  });
  assert.equal(first.claim.owner, ALICE);

  const bob = seedClaim(first.store, "bob-1", BOB, {
    bounds: boundsAt(100, 0),
  });
  expectFailure(
    createClaim(
      bob.store,
      { claimId: "alice-2", owner: ALICE, bounds: boundsAt(200, 0) },
      policy,
      NOW,
    ),
    "claim_limit",
  );

  // Being a member of bob-1 does not consume alice's owned-claim allowance.
  const withMember = unwrap(
    assignRole(bob.store, "bob-1", BOB, ALICE, "trusted", policy, NOW),
  );
  expectFailure(
    createClaim(
      withMember.store,
      { claimId: "alice-2", owner: ALICE, bounds: boundsAt(200, 0) },
      policy,
      NOW,
    ),
    "claim_limit",
  );

  // Without the cap (or with null) alice may create another claim.
  const second = unwrap(
    createClaim(
      bob.store,
      { claimId: "alice-2", owner: ALICE, bounds: boundsAt(200, 0) },
      undefined,
      NOW,
    ),
  );
  assert.equal(second.claim.owner, ALICE);
  const unlimited = unwrap(
    createClaim(
      bob.store,
      { claimId: "alice-3", owner: ALICE, bounds: boundsAt(300, 0) },
      { maxClaimsPerPlayer: null },
      NOW,
    ),
  );
  assert.equal(unlimited.claim.claimId, "alice-3");

  expectFailure(
    createClaim(
      emptyStore(),
      { claimId: "any", owner: ALICE, bounds: boundsAt(0, 0) },
      { maxClaimsPerPlayer: 0 },
      NOW,
    ),
    "claim_limit",
  );
});

test("createClaim: enforces maxClaimSize through the policy", () => {
  expectFailure(
    createClaim(
      emptyStore(),
      { claimId: "big", owner: ALICE, bounds: boundsAt(0, 0, 100, 100) },
      { maxClaimSize: 100 },
      NOW,
    ),
    "claim_too_large",
  );
  const allowed = unwrap(
    createClaim(
      emptyStore(),
      { claimId: "fits", owner: ALICE, bounds: boundsAt(0, 0, 10, 10) },
      { maxClaimSize: 100 },
      NOW,
    ),
  );
  assert.equal(allowed.claim.claimId, "fits");
});

test("createClaim: validates optional expiresAt and now", () => {
  const base = { claimId: "p", owner: ALICE, bounds: boundsAt(0, 0) };
  expectFailure(
    createClaim(emptyStore(), { ...base, expiresAt: NOW }, undefined, NOW),
    "invalid_expires_at",
  );
  expectFailure(
    createClaim(emptyStore(), { ...base, expiresAt: NOW - 1 }, undefined, NOW),
    "invalid_expires_at",
  );
  expectFailure(
    createClaim(
      emptyStore(),
      { ...base, expiresAt: Number.NaN },
      undefined,
      NOW,
    ),
    "invalid_expires_at",
  );
  expectFailure(
    createClaim(
      emptyStore(),
      { ...base, expiresAt: Number.POSITIVE_INFINITY },
      undefined,
      NOW,
    ),
    "invalid_expires_at",
  );
  expectFailure(createClaim(emptyStore(), base, undefined, -1), "invalid_now");
  expectFailure(
    createClaim(emptyStore(), base, undefined, Number.NaN),
    "invalid_now",
  );
  expectFailure(
    createClaim(emptyStore(), base, undefined, Number.POSITIVE_INFINITY),
    "invalid_now",
  );

  const future = unwrap(
    createClaim(emptyStore(), { ...base, expiresAt: NOW + 1 }, undefined, NOW),
  );
  assert.equal(future.claim.expiresAt, NOW + 1);
});

test("createClaim: malformed policies are refused with invalid_policy", () => {
  const malformed: unknown[] = [
    [],
    { maxClaimsPerPlayer: -1 },
    { maxClaimsPerPlayer: 1.5 },
    { inactivitySeconds: -1 },
    { inactivitySeconds: Number.POSITIVE_INFINITY },
    { maxClaimSize: 0 },
    { maxClaimSize: Number.POSITIVE_INFINITY },
    { allowCoOwners: "yes" },
    { allowTransfer: 1 },
    { retainPreviousOwnerAsCoOwner: "no" },
    { permissions: [] },
    { permissions: { visit: "admin" } },
  ];
  for (const policy of malformed) {
    expectFailure(
      createClaim(
        emptyStore(),
        { claimId: "p", owner: ALICE, bounds: boundsAt(0, 0) },
        policy as ClaimPolicy,
        NOW,
      ),
      "invalid_policy",
    );
  }
});

test("roles: documented ranks, defaults, and owner precedence", () => {
  assert.deepEqual(CLAIM_ROLE_RANK, {
    visitor: 1,
    trusted: 2,
    "co-owner": 3,
    owner: 4,
  });
  assert.deepEqual(DEFAULT_CLAIM_PERMISSIONS, {
    visit: "visitor",
    use: "trusted",
    harvest: "trusted",
    build: "co-owner",
    manage: "owner",
    transfer: "owner",
  });

  const { claim } = roleFixture();
  assert.equal(effectiveRole(claim, ALICE), "owner");
  assert.equal(effectiveRole(claim, BOB), "co-owner");
  assert.equal(effectiveRole(claim, CAROL), "trusted");
  assert.equal(effectiveRole(claim, DAVE), "visitor");
  assert.equal(effectiveRole(claim, ERIN), null);

  // Prototype properties are not member grants.
  for (const actor of [
    "",
    "   ",
    "outsider",
    "constructor",
    "__proto__",
    "toString",
    "hasOwnProperty",
  ]) {
    assert.equal(
      effectiveRole(claim, actor),
      null,
      `actor ${JSON.stringify(actor)}`,
    );
    assert.equal(
      canPerform(claim, actor, "visit"),
      false,
      `actor ${JSON.stringify(actor)}`,
    );
  }

  // Ownership is read only from claim.owner; a forged member "owner" grant does nothing.
  const forged: ClaimRecord = {
    ...claim,
    members: { ...claim.members, [ERIN]: "owner" as ClaimRole },
  };
  assert.equal(effectiveRole(forged, ERIN), null);
  assert.equal(canPerform(forged, ERIN, "visit"), false);
  assert.equal(canPerform(forged, ERIN, "manage"), false);
  // An owner with a stray member entry still acts as owner, not as the lower role.
  const ownerAsMember: ClaimRecord = {
    ...claim,
    members: { ...claim.members, [ALICE]: "visitor" },
  };
  assert.equal(effectiveRole(ownerAsMember, ALICE), "owner");
  assert.equal(canPerform(ownerAsMember, ALICE, "transfer"), true);
});

test("permissions: role hierarchy across built-in and unknown actions", () => {
  const { claim } = roleFixture();
  const actions: ClaimAction[] = [
    "visit",
    "use",
    "harvest",
    "build",
    "manage",
    "transfer",
    "world-specific-action",
  ];
  const allowedByRole: Record<ClaimRole, ClaimAction[]> = {
    visitor: ["visit"],
    trusted: ["visit", "use", "harvest"],
    "co-owner": ["visit", "use", "harvest", "build"],
    owner: actions,
  };
  const actors: Array<[string, ClaimRole]> = [
    [DAVE, "visitor"],
    [CAROL, "trusted"],
    [BOB, "co-owner"],
    [ALICE, "owner"],
  ];

  for (const [actor, role] of actors) {
    assert.equal(effectiveRole(claim, actor), role);
    for (const action of actions) {
      const expected = allowedByRole[role].includes(action);
      assert.equal(
        canPerform(claim, actor, action),
        expected,
        `${role} ${expected ? "should" : "should not"} be able to ${action}`,
      );
    }
  }

  // Unknown actors are denied every action, including visit and unknown actions.
  for (const action of actions) {
    assert.equal(canPerform(claim, ERIN, action), false);
  }
});

test("permissions: policy overrides work for built-in and world-specific actions", () => {
  const { claim } = roleFixture();
  const policy: ClaimPolicy = {
    permissions: {
      build: "visitor",
      work: "trusted",
      repair: "co-owner",
      manage: "co-owner",
      transfer: "co-owner",
    },
  };

  // Lowering build to visitor lets every role build; trusted and co-owner also inherit it.
  assert.equal(canPerform(claim, DAVE, "build", policy), true);
  assert.equal(canPerform(claim, CAROL, "build", policy), true);
  assert.equal(canPerform(claim, BOB, "build", policy), true);
  assert.equal(canPerform(claim, ALICE, "build", policy), true);

  // World-specific actions are owner-only unless explicitly overridden.
  assert.equal(canPerform(claim, DAVE, "work", policy), false);
  assert.equal(canPerform(claim, CAROL, "work", policy), true);
  assert.equal(canPerform(claim, DAVE, "work"), false);
  assert.equal(canPerform(claim, BOB, "repair", policy), true);
  assert.equal(canPerform(claim, CAROL, "repair", policy), false);
  assert.equal(canPerform(claim, BOB, "repair"), false);
  assert.equal(canPerform(claim, ALICE, "anything-world-specific"), true);

  // manage and transfer can be delegated by policy, but are owner-only by default.
  assert.equal(canPerform(claim, BOB, "manage", policy), true);
  assert.equal(canPerform(claim, BOB, "transfer", policy), true);
  assert.equal(canPerform(claim, BOB, "manage"), false);
  assert.equal(canPerform(claim, BOB, "transfer"), false);
  assert.equal(canPerform(claim, CAROL, "manage", policy), false);

  // Raising a requirement restricts lower roles; the owner is never restricted.
  assert.equal(
    canPerform(claim, CAROL, "harvest", {
      permissions: { harvest: "co-owner" },
    }),
    false,
  );
  assert.equal(
    canPerform(claim, BOB, "harvest", { permissions: { harvest: "co-owner" } }),
    true,
  );
  assert.equal(
    canPerform(claim, ALICE, "harvest", { permissions: { harvest: "owner" } }),
    true,
  );
  assert.equal(
    canPerform(claim, ALICE, "dance", { permissions: { dance: "owner" } }),
    true,
  );
  assert.equal(
    canPerform(claim, CAROL, "dance", { permissions: { dance: "co-owner" } }),
    false,
  );

  // An empty or absent permissions map keeps the built-in defaults.
  assert.equal(canPerform(claim, CAROL, "harvest", { permissions: {} }), true);
  assert.equal(canPerform(claim, CAROL, "build", { permissions: {} }), false);
});

test("permissions: malformed policies throw RangeError from canPerform", () => {
  const { claim } = roleFixture();
  assert.throws(
    () =>
      canPerform(claim, CAROL, "use", {
        permissions: { use: "admin" as unknown as ClaimRole },
      }),
    RangeError,
  );
  assert.throws(
    () => canPerform(claim, CAROL, "use", { inactivitySeconds: -1 }),
    RangeError,
  );
  assert.throws(
    () => canPerform(claim, CAROL, "use", { maxClaimsPerPlayer: 1.5 }),
    RangeError,
  );
});
