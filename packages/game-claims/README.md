# @creaton/game-claims

Optional, framework-agnostic land-claim and permission building blocks for Creaton game worlds.

> **Status: optional feature module, not integrated into the reference host yet.** Nothing in
> `@creaton/game-framework` or `services/world-rooms` imports this package, and the Plaza/Garden
> reference worlds do not use it. It contains no host runtime, persistence, networking, UI, farm or
> crop logic. A co-op town or Harvest Moon-style world can adopt it later; claims remain
> world-local and are never exported.

The module is pure TypeScript. Functions have no I/O, no ambient clock reads unless `now` is
omitted (see below), and never mutate their inputs: successful mutations return a fresh
`ClaimStore` plus the new `ClaimRecord`. A host owns persistence, validation of its own save
format, and any side effects (for example, emitting events for reclaimed claim ids).

```sh
pnpm --filter @creaton/game-claims check
pnpm --filter @creaton/game-claims test
```

Main entry point: [`src/index.ts`](src/index.ts).

## Quick start

```ts
import {
  assignRole,
  canPerform,
  claimAtPoint,
  createClaim,
  findInactiveClaims,
  reclaimInactive,
  transferClaim,
  type ClaimPolicy,
  type ClaimStore,
} from "@creaton/game-claims";

const policy: ClaimPolicy = {
  inactivitySeconds: 60 * 60 * 24 * 30,
  maxClaimsPerPlayer: 4,
  permissions: { fish: "trusted" }, // optional world-specific action
};
const alice = "a".repeat(64);
const bob = "b".repeat(64);
let store: ClaimStore = { claims: {} };

const created = createClaim(
  store,
  {
    claimId: "homestead-1",
    owner: alice,
    bounds: { x: 0, z: 0, width: 32, depth: 32 },
    label: "Homestead",
  },
  policy,
  1_700_000_000,
);
if (!created.ok) throw new Error(created.reason);
store = created.store;

const granted = assignRole(store, "homestead-1", alice, bob, "trusted", policy, 1_700_000_100);
if (!granted.ok) throw new Error(granted.reason);
store = granted.store;

canPerform(granted.claim, bob, "harvest", policy); // true (trusted)
canPerform(granted.claim, bob, "build", policy); // false (needs co-owner)
canPerform(granted.claim, bob, "fish", policy); // true (policy override)
claimAtPoint(store, { x: 2, z: -3 }); // [homestead-1]

// Hand ownership to bob. Alice, the previous owner, becomes a co-owner (the default).
const transferred = transferClaim(store, "homestead-1", alice, bob, policy, 1_700_000_200);
if (!transferred.ok) throw new Error(transferred.reason);
store = transferred.store;
canPerform(transferred.claim, bob, "transfer", policy); // true (owner)
canPerform(transferred.claim, alice, "harvest", policy); // true (co-owner)

// The host decides how to notify owners; this module only removes the claims.
const later = 1_700_000_000 + 60 * 60 * 24 * 31;
const inactiveIds = findInactiveClaims(store, later, policy); // ["homestead-1"]
const { store: nextStore, reclaimed } = reclaimInactive(
  store,
  later,
  policy,
);
store = nextStore;
```

## Data model

- **Roles and rank:** `owner` (4) > `co-owner` (3) > `trusted` (2) > `visitor` (1). A higher rank
  includes every permission of a lower rank. `CLAIM_ROLE_RANK` exports the ranks.
- **Owner is authoritative:** `ClaimRecord.owner` is the only source of ownership.
  `ClaimRecord.members` stores grants for non-owner players only (`visitor`, `trusted`,
  `co-owner`); the owner is not stored there. `assignRole` rejects the `owner` role and the owner
  as a target. A forged `"owner"` value in `members` is ignored by `effectiveRole` and
  `claimsForPlayer`; ownership cannot be gained through membership.
- **Bounds:** `{ x, z, width, depth }` is a centered ground-plane rectangle on x/z. `width` and
  `depth` must be finite and strictly greater than zero, and all four edges must be finite.
  Edge-touching (including corners) is **not** overlap. Point containment is **inclusive**, so a
  point on a shared edge belongs to both claims.
- **Time:** `createdAt`, `lastActiveAt` and `expiresAt` are finite, non-negative Unix seconds
  (fractional values are accepted). `createdAt` never changes after creation.
- **Store:** `{ claims: Record<string, ClaimRecord> }`. Claims are keyed by `claimId`, and
  `ClaimRecord.claimId` should equal its key. Ids, target pubkeys and owners are checked as
  non-empty strings (whitespace-only is rejected) but are never trimmed, rewritten or validated
  as hex keys. All other values are stored as given.
- **JSON:** records and stores are JSON-compatible. `metadata` must be a JSON value: no
  `undefined`, functions, symbols, bigints, non-finite numbers, class instances, sparse arrays,
  cycles or non-plain objects. `label` must be a string. A store round-trips through
  `JSON.stringify` / `JSON.parse`.

`ClaimPolicy.permissions` maps actions to their minimum role and is merged over these defaults:

| Action | Required role |
| --- | --- |
| `visit` | `visitor` |
| `use`, `harvest` | `trusted` |
| `build` | `co-owner` |
| `manage`, `transfer` | `owner` |
| any other action (unless overridden) | `owner` |

The owner always passes `canPerform`, including for unknown actions. Other roles pass when their
rank is at least the required role. A policy may also raise a default (for example
`harvest: "owner"`) or lower it. `manage` and `transfer` are therefore owner-only with the
default policy, but a world may delegate them through `permissions`.

## Policy options

| Option | Default | Meaning |
| --- | --- | --- |
| `permissions` | defaults above | Minimum role per action; keys may be world-specific |
| `allowCoOwners` | `true` | Whether `assignRole` may grant `co-owner` |
| `allowTransfer` | `true` | Whether `transferClaim` may run at all |
| `maxClaimsPerPlayer` | `null` | Maximum **owned** claims at creation (`null` = unlimited) |
| `inactivitySeconds` | `null` | Inactivity window in seconds (`null` = no inactivity reclaim) |
| `retainPreviousOwnerAsCoOwner` | `true` | On transfer, make the previous owner a co-owner |
| `maxClaimSize` | `null` | Maximum claim **area** (`width * depth`) at creation (`null` = no cap) |

`allowCoOwners: false` prevents new co-owner grants and transfer retention, and lets an owner
demote or remove existing co-owners. It does not retroactively delete existing co-owners, and
`leaveClaim` still promotes an existing co-owner if the owner leaves. Because transfer retention
creates a co-owner, it requires both `retainPreviousOwnerAsCoOwner: true` **and**
`allowCoOwners: true`; otherwise the previous owner is removed on transfer.

`maxClaimsPerPlayer` is enforced only by `createClaim` and counts claims still in the store
(including expired claims not yet reclaimed) whose `owner` matches. Membership in another
player's claim does not count. `transferClaim` does not check the new owner's capacity.

## Activity, expiry and reclaim

- **Activity refresh:** `touchClaim` succeeds for the owner, co-owner or trusted member, and
  requires the policy's `use` check. Visitors never refresh activity, even when
  `permissions.use` is lowered to `visitor`; raising `use` above `trusted` can restrict trusted
  members. `assignRole`, `removeMember` and `transferClaim` always refresh `lastActiveAt` on
  success. A non-owner `leaveClaim` refreshes it only when that leaver could refresh activity;
  a visitor leaving does not bump it. An owner leaving a surviving claim refreshes it.
- **Absolute expiry:** a claim with `expiresAt <= now` is inactive regardless of activity, and
  `touchClaim` refuses it with `claim_expired`. Touching never changes or clears `expiresAt`.
  Management operations (`assignRole`, `removeMember`, `transferClaim`, `leaveClaim`) do not
  check absolute expiry; the claim remains reclaimable until it is removed.
- **Inactivity:** a claim is inactive when `expiresAt <= now` **or**
  `now - lastActiveAt >= inactivitySeconds`. The comparison is inclusive at the threshold.
  With `inactivitySeconds` unset/`null`, only absolute expiry applies.
- `findInactiveClaims` returns claim ids sorted lexicographically. `reclaimInactive` removes
  exactly those claims, returns a fresh store and the same sorted ids, and sends no
  notification.

## Owner exit and transfer

- **Owner leaves, co-owner exists:** the co-owner with the alphabetically smallest pubkey
  (UTF-16 code-unit order, independent of insertion order or locale) becomes owner and is
  removed from `members`. The old owner is removed from `members`; other members keep their
  roles. `lastActiveAt` is refreshed. Existing co-owners are promoted even if
  `allowCoOwners` is now false or `allowTransfer` is false.
- **Owner leaves, no co-owner:** the claim is released (removed from the store) and the result
  has `claim: null`. Trusted members and visitors do not inherit it. `allowTransfer: false`
  does not block leaving.
- **Transfer:** the new owner is removed from `members`; the previous owner becomes a co-owner
  when retention applies, otherwise is removed. Other members keep their roles. The new owner
  need not already be a member. With a delegated `transfer` permission, the previous owner
  still becomes the co-owner and the acting co-owner keeps their membership.

## API

All functions and result types are exported from [`src/index.ts`](src/index.ts). Functions that
can fail at the domain level return `{ ok: true, ... } | ClaimFailure` instead of throwing;
`ClaimFailure` is `{ ok: false, reason: string }` with a stable snake_case `reason`.

| Function | Result |
| --- | --- |
| `rectanglesOverlap(a, b)` | `boolean`; throws `RangeError` for invalid bounds |
| `validateClaimBounds(bounds, policy?)` | `{ ok: true } \| ClaimFailure` (accepts `unknown`) |
| `findOverlappingClaim(claims, bounds, options?)` | first overlapping `ClaimRecord`, sorted by claim id; `undefined` if none; `options.ignoreClaimId` |
| `effectiveRole(claim, actor)` | `ClaimRole \| null` |
| `canPerform(claim, actor, action, policy?)` | `boolean`; throws `RangeError` for a malformed policy |
| `createClaim(store, input, policy?, now?)` | `{ ok: true, store, claim } \| ClaimFailure` |
| `assignRole(store, claimId, actor, targetPubkey, role, policy?, now?)` | `{ ok: true, store, claim } \| ClaimFailure` |
| `removeMember(store, claimId, actor, targetPubkey, policy?, now?)` | `{ ok: true, store, claim } \| ClaimFailure` |
| `transferClaim(store, claimId, actor, newOwner, policy?, now?)` | `{ ok: true, store, claim } \| ClaimFailure` |
| `leaveClaim(store, claimId, actor, policy?, now?)` | `{ ok: true, store, claim } \| ClaimFailure`; `claim` is `null` when released |
| `touchClaim(store, claimId, actor, policy?, now?)` | `{ ok: true, store, claim } \| ClaimFailure` |
| `findInactiveClaims(store, now, policy?)` | sorted claim ids; throws `RangeError` for invalid `now`/policy |
| `reclaimInactive(store, now, policy?)` | `{ ok: true, store, reclaimed }`; throws `RangeError` for invalid `now`/policy |
| `claimsForPlayer(store, pubkey, role?)` | claims sorted by claim id; `role` is an exact filter |
| `claimAtPoint(store, point, options?)` | containing claims sorted by claim id; `options.ignoreClaimId` |

`findOverlappingClaim` takes a claims map (`store.claims`); `claimAtPoint`,
`claimsForPlayer`, `findInactiveClaims` and `reclaimInactive` take the store. `claimsForPlayer`
without `role` returns every claim where the pubkey is owner or member; with `role`, only an
exact match is returned, and ownership counts as `owner` (never as a role in `members`).

`now` is optional on `createClaim` and the mutating functions; when omitted it defaults to
`Math.floor(Date.now() / 1000)`. Pass `now` explicitly in deterministic simulation,
reconciliation and tests. `findInactiveClaims` and `reclaimInactive` require `now`.

### Failure reasons

All domain failures have the shape `{ ok: false, reason }`; no extra fields are included.

| Reason | Where |
| --- | --- |
| `invalid_input` | `createClaim` input is not a plain object |
| `invalid_claim_id` | empty/whitespace/non-string id, including a mutation target id |
| `claim_not_found` | lookup failed in `assignRole`, `removeMember`, `transferClaim`, `leaveClaim`, `touchClaim` |
| `claim_exists` | `createClaim` id already exists |
| `invalid_owner` | `createClaim` owner is empty/whitespace/non-string |
| `invalid_bounds` | missing/malformed bounds, non-finite/non-positive extents, or overflowing edges |
| `claim_too_large` | bounds area exceeds `policy.maxClaimSize` |
| `invalid_policy` | malformed policy (returned by failure-returning functions) |
| `invalid_now` | `now` is not finite, non-negative Unix seconds |
| `invalid_expires_at` | `expiresAt` is not finite Unix seconds strictly greater than `now` |
| `invalid_label` | `label` is present and not a string |
| `invalid_metadata` | `metadata` is present and not a JSON value |
| `claim_overlap` | `createClaim` bounds overlap an existing claim |
| `claim_limit` | `createClaim` would exceed the owner's `maxClaimsPerPlayer` |
| `not_allowed` | actor lacks the required action/activity permission |
| `invalid_target` | `assignRole`/`removeMember` target is empty/whitespace/non-string |
| `target_is_owner` | `assignRole`/`removeMember` target is the claim owner |
| `invalid_role` | `assignRole` role is not `visitor`, `trusted` or `co-owner` (including `owner`) |
| `co_owners_disabled` | `assignRole` tries to grant `co-owner` with `allowCoOwners: false` |
| `member_not_found` | `removeMember` target is not in `members` (explicit, not idempotent) |
| `invalid_new_owner` | `transferClaim` new owner is empty/whitespace/non-string |
| `same_owner` | `transferClaim` new owner equals the current owner |
| `transfer_disabled` | `transferClaim` with `allowTransfer: false` |
| `claim_expired` | `touchClaim` on a claim with `expiresAt <= now` |

### Validation and throwing

- Expected domain refusals use the failure channel above. `invalid_bounds`,
  `invalid_expires_at`, `claim_limit`, overlap and permission refusals never throw.
- `rectanglesOverlap`, `findOverlappingClaim` and `claimAtPoint` throw `RangeError` when given
  invalid bounds/points or when a stored claim's bounds are invalid, because they have no
  failure channel. Use `validateClaimBounds` for untrusted rectangles.
- `canPerform`, `findInactiveClaims` and `reclaimInactive` throw `RangeError` for a malformed
  policy or invalid `now`. `effectiveRole` returns `null` for malformed membership entries.
- The store itself is assumed to have `ClaimStore` shape with `ClaimRecord` values; this module
  validates the domain values it writes and the actor/id/role inputs, not an arbitrary untrusted
  save file. Hosts should validate loaded stores structurally before calling into it.
