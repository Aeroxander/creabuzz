import { checkClaimBounds, findOverlappingClaim } from "./geometry.js";
import {
  canPerformWithPolicy,
  canRefreshClaimActivityWithPolicy,
  effectiveRole,
  resolveClaimPolicy,
  type ResolvedClaimPolicy,
} from "./policy.js";
import type {
  ClaimMutationResult,
  ClaimPolicy,
  ClaimRecord,
  ClaimRole,
  ClaimStore,
  CreateClaimInput,
  LeaveClaimResult,
  ReclaimInactiveSuccess,
} from "./types.js";
import {
  compareStrings,
  fail,
  isClaimRole,
  isJsonValue,
  isNonEmptyString,
  isPlainObject,
  isUnixSeconds,
} from "./validate.js";

/** Unix seconds now, or the explicit `now` argument when supplied. */
function nowSeconds(now: number | undefined): number {
  return now === undefined ? Math.floor(Date.now() / 1000) : now;
}

/** Resolve a policy for a failure-returning function, converting malformed policy to `invalid_policy`. */
function policyForResult(
  policy?: ClaimPolicy,
): { ok: true; policy: ResolvedClaimPolicy } | { ok: false; reason: string } {
  try {
    return { ok: true, policy: resolveClaimPolicy(policy) };
  } catch {
    return fail("invalid_policy");
  }
}

function lookupClaim(
  store: ClaimStore,
  claimId: string,
): ClaimRecord | undefined {
  if (!Object.hasOwn(store.claims, claimId)) return undefined;
  return store.claims[claimId];
}

/** A new store with `claim` stored under its claim id, using safe own-property creation. */
function storeWithClaim(store: ClaimStore, claim: ClaimRecord): ClaimStore {
  return { claims: { ...store.claims, [claim.claimId]: claim } };
}

/** A new store without the given map keys. */
function storeWithoutClaimKeys(
  store: ClaimStore,
  keys: ReadonlySet<string>,
): ClaimStore {
  return {
    claims: Object.fromEntries(
      Object.entries(store.claims).filter(([key]) => !keys.has(key)),
    ),
  };
}

/**
 * Create a claim.
 *
 * Validates the id, owner, bounds, optional label/metadata and optional
 * `expiresAt` (which, when present, must be strictly greater than `now`), then
 * refuses overlaps and owner capacity limits. The new claim has `members: {}`,
 * `createdAt = lastActiveAt = now`. The input store is copied, never mutated.
 *
 * Failure reasons: `invalid_input`, `invalid_claim_id`, `claim_exists`,
 * `invalid_owner`, `invalid_policy`, `invalid_bounds`, `claim_too_large`,
 * `invalid_now`, `invalid_expires_at`, `invalid_label`, `invalid_metadata`,
 * `claim_overlap`, `claim_limit`.
 *
 * `now` defaults to the current Unix time (floored seconds) when omitted.
 */
export function createClaim(
  store: ClaimStore,
  input: CreateClaimInput,
  policy?: ClaimPolicy,
  now?: number,
): ClaimMutationResult {
  if (!isPlainObject(input)) return fail("invalid_input");
  const raw = input as unknown as Record<string, unknown>;
  const claimId = raw.claimId;
  const owner = raw.owner;
  const bounds = raw.bounds;
  const expiresAt = raw.expiresAt;
  const label = raw.label;
  const metadata = raw.metadata;

  if (!isNonEmptyString(claimId)) return fail("invalid_claim_id");
  if (Object.hasOwn(store.claims, claimId)) return fail("claim_exists");
  if (!isNonEmptyString(owner)) return fail("invalid_owner");

  const policyResult = policyForResult(policy);
  if (!policyResult.ok) return policyResult;
  const resolved = policyResult.policy;

  const boundsResult = checkClaimBounds(bounds, resolved.maxClaimSize);
  if (!boundsResult.ok) return boundsResult;

  const at = nowSeconds(now);
  if (!isUnixSeconds(at)) return fail("invalid_now");

  let expires: number | undefined;
  if (expiresAt !== undefined) {
    if (!isUnixSeconds(expiresAt) || expiresAt <= at)
      return fail("invalid_expires_at");
    expires = expiresAt;
  }
  if (label !== undefined && typeof label !== "string")
    return fail("invalid_label");
  if (metadata !== undefined && !isJsonValue(metadata))
    return fail("invalid_metadata");

  if (findOverlappingClaim(store.claims, boundsResult.bounds) !== undefined) {
    return fail("claim_overlap");
  }

  if (resolved.maxClaimsPerPlayer !== null) {
    const ownedCount = Object.values(store.claims).filter(
      (claim) => claim.owner === owner,
    ).length;
    if (ownedCount >= resolved.maxClaimsPerPlayer) return fail("claim_limit");
  }

  const claim: ClaimRecord = {
    claimId,
    bounds: boundsResult.bounds,
    owner,
    members: {},
    createdAt: at,
    lastActiveAt: at,
    ...(expires !== undefined ? { expiresAt: expires } : {}),
    ...(label !== undefined ? { label } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
  };

  return { ok: true, store: storeWithClaim(store, claim), claim };
}

/**
 * Grant or change a non-owner member's role.
 *
 * The actor must pass the policy's `manage` check (owner by default). The
 * target must be non-empty and must not be the owner; the role must be
 * `visitor`, `trusted` or `co-owner`. `co-owner` requires `allowCoOwners`.
 * Owners can never be assigned, modified or removed through `members`.
 * Success refreshes `lastActiveAt`.
 *
 * Failure reasons: `invalid_claim_id`, `claim_not_found`, `invalid_policy`,
 * `not_allowed`, `invalid_target`, `target_is_owner`, `invalid_role`,
 * `co_owners_disabled`, `invalid_now`.
 *
 * `now` defaults to floored current Unix seconds when omitted.
 */
export function assignRole(
  store: ClaimStore,
  claimId: string,
  actor: string,
  targetPubkey: string,
  role: ClaimRole,
  policy?: ClaimPolicy,
  now?: number,
): ClaimMutationResult {
  if (!isNonEmptyString(claimId)) return fail("invalid_claim_id");
  const existing = lookupClaim(store, claimId);
  if (existing === undefined) return fail("claim_not_found");

  const policyResult = policyForResult(policy);
  if (!policyResult.ok) return policyResult;
  const resolved = policyResult.policy;

  if (!canPerformWithPolicy(existing, actor, "manage", resolved))
    return fail("not_allowed");
  if (!isNonEmptyString(targetPubkey)) return fail("invalid_target");
  if (targetPubkey === existing.owner) return fail("target_is_owner");
  if (!isClaimRole(role) || role === "owner") return fail("invalid_role");
  if (role === "co-owner" && !resolved.allowCoOwners)
    return fail("co_owners_disabled");

  const at = nowSeconds(now);
  if (!isUnixSeconds(at)) return fail("invalid_now");

  // Computed properties create own keys safely, including for "__proto__".
  const members: Record<string, ClaimRole> = {
    ...existing.members,
    [targetPubkey]: role,
  };
  const claim: ClaimRecord = { ...existing, members, lastActiveAt: at };
  return { ok: true, store: storeWithClaim(store, claim), claim };
}

/**
 * Remove a non-owner member.
 *
 * The actor must pass the policy's `manage` check (owner by default). The
 * owner can never be removed here (use {@link leaveClaim} for an owner exit);
 * removing someone who is absent fails explicitly with `member_not_found`
 * rather than succeeding idempotently. Success refreshes `lastActiveAt`.
 *
 * Failure reasons: `invalid_claim_id`, `claim_not_found`, `invalid_policy`,
 * `not_allowed`, `invalid_target`, `target_is_owner`, `member_not_found`,
 * `invalid_now`.
 *
 * `now` defaults to floored current Unix seconds when omitted.
 */
export function removeMember(
  store: ClaimStore,
  claimId: string,
  actor: string,
  targetPubkey: string,
  policy?: ClaimPolicy,
  now?: number,
): ClaimMutationResult {
  if (!isNonEmptyString(claimId)) return fail("invalid_claim_id");
  const existing = lookupClaim(store, claimId);
  if (existing === undefined) return fail("claim_not_found");

  const policyResult = policyForResult(policy);
  if (!policyResult.ok) return policyResult;
  const resolved = policyResult.policy;

  if (!canPerformWithPolicy(existing, actor, "manage", resolved))
    return fail("not_allowed");
  if (!isNonEmptyString(targetPubkey)) return fail("invalid_target");
  if (targetPubkey === existing.owner) return fail("target_is_owner");
  if (!Object.hasOwn(existing.members, targetPubkey))
    return fail("member_not_found");

  const at = nowSeconds(now);
  if (!isUnixSeconds(at)) return fail("invalid_now");

  const members = Object.fromEntries(
    Object.entries(existing.members).filter(
      ([pubkey]) => pubkey !== targetPubkey,
    ),
  );
  const claim: ClaimRecord = { ...existing, members, lastActiveAt: at };
  return { ok: true, store: storeWithClaim(store, claim), claim };
}

/**
 * Transfer ownership to `newOwner`.
 *
 * The actor must pass the policy's `transfer` check (owner by default) and
 * `allowTransfer` must be enabled. `newOwner` must be non-empty and different
 * from the current owner. On success the new owner is removed from `members`
 * and the previous owner becomes a `co-owner` when both
 * `retainPreviousOwnerAsCoOwner` and `allowCoOwners` are enabled; otherwise the
 * previous owner is removed. `lastActiveAt` is refreshed and `createdAt` is
 * unchanged. This function does not enforce `maxClaimsPerPlayer` for the new
 * owner (that limit applies to claim creation).
 *
 * Failure reasons: `invalid_claim_id`, `claim_not_found`, `invalid_policy`,
 * `transfer_disabled`, `not_allowed`, `invalid_new_owner`, `same_owner`,
 * `invalid_now`.
 *
 * `now` defaults to floored current Unix seconds when omitted.
 */
export function transferClaim(
  store: ClaimStore,
  claimId: string,
  actor: string,
  newOwner: string,
  policy?: ClaimPolicy,
  now?: number,
): ClaimMutationResult {
  if (!isNonEmptyString(claimId)) return fail("invalid_claim_id");
  const existing = lookupClaim(store, claimId);
  if (existing === undefined) return fail("claim_not_found");

  const policyResult = policyForResult(policy);
  if (!policyResult.ok) return policyResult;
  const resolved = policyResult.policy;

  if (!resolved.allowTransfer) return fail("transfer_disabled");
  if (!canPerformWithPolicy(existing, actor, "transfer", resolved))
    return fail("not_allowed");
  if (!isNonEmptyString(newOwner)) return fail("invalid_new_owner");
  if (newOwner === existing.owner) return fail("same_owner");

  const at = nowSeconds(now);
  if (!isUnixSeconds(at)) return fail("invalid_now");

  const previousOwner = existing.owner;
  const retainPreviousOwner =
    resolved.retainPreviousOwnerAsCoOwner && resolved.allowCoOwners;
  const entries: Array<[string, ClaimRole]> = Object.entries(
    existing.members,
  ).filter(([pubkey]) => pubkey !== previousOwner && pubkey !== newOwner);
  if (retainPreviousOwner) entries.push([previousOwner, "co-owner"]);
  const members: Record<string, ClaimRole> = Object.fromEntries(entries);

  const claim: ClaimRecord = {
    ...existing,
    owner: newOwner,
    members,
    lastActiveAt: at,
  };
  return { ok: true, store: storeWithClaim(store, claim), claim };
}

/**
 * Leave a claim as its owner or as a member.
 *
 * - A non-owner member is removed. Their leave refreshes `lastActiveAt` only
 *   when they can refresh activity (at least `trusted` and allowed `use`; see
 *   {@link touchClaim}); a visitor leaving does not bump activity.
 * - The owner leaving promotes the co-owner with the alphabetically smallest
 *   pubkey (UTF-16 code-unit order) and removes them from `members`. The old
 *   owner is removed, whether or not they had a stray member entry. The claim
 *   survives with the promoted owner and refreshed `lastActiveAt`.
 * - The owner leaving with no co-owner releases the claim: it is removed from
 *   the store and `claim` is `null`. Trusted members and visitors do not
 *   inherit ownership.
 *
 * Existing co-owners are promoted even if `allowCoOwners` is now disabled, and
 * `allowTransfer: false` does not block leaving. A released claim has no
 * record to touch.
 *
 * Failure reasons: `invalid_claim_id`, `claim_not_found`, `invalid_policy`,
 * `not_allowed`, `invalid_now`.
 *
 * `now` defaults to floored current Unix seconds when omitted.
 */
export function leaveClaim(
  store: ClaimStore,
  claimId: string,
  actor: string,
  policy?: ClaimPolicy,
  now?: number,
): LeaveClaimResult {
  if (!isNonEmptyString(claimId)) return fail("invalid_claim_id");
  const existing = lookupClaim(store, claimId);
  if (existing === undefined) return fail("claim_not_found");

  const policyResult = policyForResult(policy);
  if (!policyResult.ok) return policyResult;
  const resolved = policyResult.policy;

  const role = effectiveRole(existing, actor);
  if (role === null) return fail("not_allowed");

  const at = nowSeconds(now);
  if (!isUnixSeconds(at)) return fail("invalid_now");

  if (role === "owner") {
    const successors = Object.keys(existing.members)
      .filter(
        (pubkey) =>
          pubkey !== existing.owner && existing.members[pubkey] === "co-owner",
      )
      .sort(compareStrings);
    const successor = successors[0];

    if (successor === undefined) {
      return {
        ok: true,
        store: storeWithoutClaimKeys(store, new Set([claimId])),
        claim: null,
      };
    }

    const members: Record<string, ClaimRole> = Object.fromEntries(
      Object.entries(existing.members).filter(
        ([pubkey]) => pubkey !== existing.owner && pubkey !== successor,
      ),
    );
    const claim: ClaimRecord = {
      ...existing,
      owner: successor,
      members,
      lastActiveAt: at,
    };
    return { ok: true, store: storeWithClaim(store, claim), claim };
  }

  const refreshActivity = canRefreshClaimActivityWithPolicy(
    existing,
    actor,
    resolved,
  );
  const members: Record<string, ClaimRole> = Object.fromEntries(
    Object.entries(existing.members).filter(([pubkey]) => pubkey !== actor),
  );
  const claim: ClaimRecord = {
    ...existing,
    members,
    ...(refreshActivity ? { lastActiveAt: at } : {}),
  };
  return { ok: true, store: storeWithClaim(store, claim), claim };
}

/**
 * Record activity on a claim.
 *
 * `actor` must be allowed to refresh activity: owner, co-owner or trusted
 * member, and must pass the policy's `use` check. Visitors are always denied,
 * even if `permissions.use` is lowered to `visitor`; raising `use` above
 * `trusted` can restrict trusted members. A successful touch sets
 * `lastActiveAt = now`.
 *
 * An absolutely expired claim (`expiresAt <= now`) is refused with
 * `claim_expired`; touching never revives or extends it. Use {@link leaveClaim}
 * or management operations for cleanup, and {@link reclaimInactive} to remove
 * inactive claims.
 *
 * Failure reasons: `invalid_claim_id`, `claim_not_found`, `invalid_policy`,
 * `not_allowed`, `invalid_now`, `claim_expired`.
 *
 * `now` defaults to floored current Unix seconds when omitted.
 */
export function touchClaim(
  store: ClaimStore,
  claimId: string,
  actor: string,
  policy?: ClaimPolicy,
  now?: number,
): ClaimMutationResult {
  if (!isNonEmptyString(claimId)) return fail("invalid_claim_id");
  const existing = lookupClaim(store, claimId);
  if (existing === undefined) return fail("claim_not_found");

  const policyResult = policyForResult(policy);
  if (!policyResult.ok) return policyResult;
  const resolved = policyResult.policy;

  if (!canRefreshClaimActivityWithPolicy(existing, actor, resolved))
    return fail("not_allowed");

  const at = nowSeconds(now);
  if (!isUnixSeconds(at)) return fail("invalid_now");
  if (existing.expiresAt !== undefined && existing.expiresAt <= at)
    return fail("claim_expired");

  const claim: ClaimRecord = { ...existing, lastActiveAt: at };
  return { ok: true, store: storeWithClaim(store, claim), claim };
}

/**
 * Ids of claims that are inactive at `now`, sorted lexicographically.
 *
 * A claim is inactive when either:
 * - it has an absolute `expiresAt` at or before `now`; or
 * - `policy.inactivitySeconds` is set and `now - lastActiveAt >= inactivitySeconds`.
 *
 * No inactivity policy means only absolute expiry is considered. The input is
 * not modified. `now` must be finite, non-negative Unix seconds and a
 * malformed policy throws `RangeError` (this function has no failure channel).
 *
 * @throws RangeError for an invalid `now` or malformed policy.
 */
export function findInactiveClaims(
  store: ClaimStore,
  now: number,
  policy?: ClaimPolicy,
): string[] {
  if (!isUnixSeconds(now)) {
    throw new RangeError(
      "invalid now: expected finite non-negative Unix seconds",
    );
  }
  const { inactivitySeconds } = resolveClaimPolicy(policy);

  const inactive = new Set<string>();
  for (const claim of Object.values(store.claims)) {
    const absolutelyExpired =
      claim.expiresAt !== undefined && claim.expiresAt <= now;
    const timedOut =
      inactivitySeconds !== null &&
      now - claim.lastActiveAt >= inactivitySeconds;
    if (absolutelyExpired || timedOut) inactive.add(claim.claimId);
  }
  return [...inactive].sort(compareStrings);
}

/**
 * Remove all claims that {@link findInactiveClaims} reports at `now`.
 *
 * Pure: the returned store is a fresh copy and the input is untouched. The
 * returned ids are sorted lexicographically. There is no owner notification;
 * a caller that needs one can emit it for the returned ids.
 *
 * @throws RangeError for an invalid `now` or malformed policy.
 */
export function reclaimInactive(
  store: ClaimStore,
  now: number,
  policy?: ClaimPolicy,
): ReclaimInactiveSuccess {
  const reclaimed = findInactiveClaims(store, now, policy);
  const inactive = new Set(reclaimed);
  const claims = Object.fromEntries(
    Object.entries(store.claims).filter(
      ([, claim]) => !inactive.has(claim.claimId),
    ),
  );
  return { ok: true, store: { claims }, reclaimed };
}

/**
 * Claims in which `pubkey` holds `role`, sorted by claim id.
 *
 * With `role` omitted, every claim where the pubkey is the owner or a member
 * is returned. With `role` supplied, the match is exact; ownership always
 * counts as `owner` (never as a role stored in `members`), so
 * `claimsForPlayer(store, owner, "owner")` includes their owned claims and
 * `claimsForPlayer(store, owner, "co-owner")` does not. Unknown or empty
 * pubkeys match nothing.
 */
export function claimsForPlayer(
  store: ClaimStore,
  pubkey: string,
  role?: ClaimRole,
): ClaimRecord[] {
  if (!isNonEmptyString(pubkey)) return [];
  if (role !== undefined && !isClaimRole(role)) return [];

  const matches: ClaimRecord[] = [];
  for (const claim of Object.values(store.claims)) {
    const actual = effectiveRole(claim, pubkey);
    if (actual === null) continue;
    if (role !== undefined && actual !== role) continue;
    matches.push(claim);
  }
  return matches.sort((a, b) => compareStrings(a.claimId, b.claimId));
}
