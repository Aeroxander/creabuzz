import {
  CLAIM_ROLE_RANK,
  DEFAULT_CLAIM_PERMISSIONS,
  type ClaimAction,
  type ClaimPolicy,
  type ClaimRecord,
  type ClaimRole,
} from "./types.js";
import { isClaimRole, isFiniteNumber, isPlainObject } from "./validate.js";

/**
 * A policy with every default filled in. `permissions` always contains the
 * built-in defaults plus overrides, so action lookup is a plain own-property
 * check.
 */
export interface ResolvedClaimPolicy {
  permissions: Readonly<Record<string, ClaimRole>>;
  allowCoOwners: boolean;
  allowTransfer: boolean;
  maxClaimsPerPlayer: number | null;
  inactivitySeconds: number | null;
  retainPreviousOwnerAsCoOwner: boolean;
  maxClaimSize: number | null;
}

function invalidPolicy(message: string): never {
  throw new RangeError(`invalid claim policy: ${message}`);
}

function resolveBoolean(
  name: string,
  value: unknown,
  fallback: boolean,
): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") invalidPolicy(`${name} must be a boolean`);
  return value;
}

function resolveOptionalCount(name: string, value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    invalidPolicy(`${name} must be a non-negative integer or null`);
  }
  return value;
}

function resolveOptionalSeconds(name: string, value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (!isFiniteNumber(value) || value < 0) {
    invalidPolicy(`${name} must be a finite non-negative number or null`);
  }
  return value;
}

function resolveOptionalArea(name: string, value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (!isFiniteNumber(value) || value <= 0) {
    invalidPolicy(`${name} must be a finite positive number or null`);
  }
  return value;
}

/**
 * Fill in policy defaults and validate policy options. Malformed policies throw
 * `RangeError`; functions that can return a {@link ClaimFailure} convert this
 * to `invalid_policy` instead.
 */
export function resolveClaimPolicy(
  policy?: ClaimPolicy | null,
): ResolvedClaimPolicy {
  if (policy === undefined || policy === null) {
    return {
      permissions: { ...DEFAULT_CLAIM_PERMISSIONS },
      allowCoOwners: true,
      allowTransfer: true,
      maxClaimsPerPlayer: null,
      inactivitySeconds: null,
      retainPreviousOwnerAsCoOwner: true,
      maxClaimSize: null,
    };
  }
  if (!isPlainObject(policy)) invalidPolicy("policy must be a plain object");

  const raw = policy as unknown as Record<string, unknown>;
  const permissions: Record<string, ClaimRole> = {
    ...DEFAULT_CLAIM_PERMISSIONS,
  };
  const rawPermissions = raw.permissions;
  if (rawPermissions !== undefined && rawPermissions !== null) {
    if (!isPlainObject(rawPermissions)) {
      invalidPolicy("permissions must be an object mapping actions to roles");
    }
    for (const [action, role] of Object.entries(rawPermissions)) {
      if (role === undefined) continue;
      if (!isClaimRole(role)) {
        invalidPolicy(
          `permissions[${JSON.stringify(action)}] must be a claim role`,
        );
      }
      // defineProperty keeps even "__proto__" as an ordinary own key.
      Object.defineProperty(permissions, action, {
        value: role,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }

  return {
    permissions,
    allowCoOwners: resolveBoolean("allowCoOwners", raw.allowCoOwners, true),
    allowTransfer: resolveBoolean("allowTransfer", raw.allowTransfer, true),
    maxClaimsPerPlayer: resolveOptionalCount(
      "maxClaimsPerPlayer",
      raw.maxClaimsPerPlayer,
    ),
    inactivitySeconds: resolveOptionalSeconds(
      "inactivitySeconds",
      raw.inactivitySeconds,
    ),
    retainPreviousOwnerAsCoOwner: resolveBoolean(
      "retainPreviousOwnerAsCoOwner",
      raw.retainPreviousOwnerAsCoOwner,
      true,
    ),
    maxClaimSize: resolveOptionalArea("maxClaimSize", raw.maxClaimSize),
  };
}

/**
 * The role a player actually holds in a claim:
 * - `owner` when `actor` is the authoritative `claim.owner`;
 * - the member grant when `members` has an own `visitor`, `trusted` or
 *   `co-owner` entry for `actor`;
 * - `null` otherwise.
 *
 * Prototype keys are not consulted, and a member entry of `"owner"` is ignored
 * because ownership is read only from `claim.owner`.
 */
export function effectiveRole(
  claim: ClaimRecord,
  actor: string,
): ClaimRole | null {
  if (typeof actor !== "string" || actor.trim().length === 0) return null;
  if (claim.owner === actor) return "owner";

  const members: unknown = claim.members;
  if (!isPlainObject(members)) return null;
  if (!Object.hasOwn(members, actor)) return null;

  const role = members[actor];
  if (role === "visitor" || role === "trusted" || role === "co-owner")
    return role;
  return null;
}

/** Minimum role required for `action` under an already-resolved policy. */
export function requiredRoleForAction(
  action: ClaimAction,
  policy: ResolvedClaimPolicy,
): ClaimRole {
  if (Object.hasOwn(policy.permissions, action)) {
    const role = policy.permissions[action];
    if (role !== undefined) return role;
  }
  return "owner";
}

/**
 * Permission check against an already-resolved policy. The owner always
 * passes, including for unknown actions. Otherwise the actor's rank must be
 * at least the required role for the action.
 */
export function canPerformWithPolicy(
  claim: ClaimRecord,
  actor: string,
  action: ClaimAction,
  policy: ResolvedClaimPolicy,
): boolean {
  const role = effectiveRole(claim, actor);
  if (role === null) return false;
  if (role === "owner") return true;
  return (
    CLAIM_ROLE_RANK[role] >=
    CLAIM_ROLE_RANK[requiredRoleForAction(action, policy)]
  );
}

/**
 * Whether `actor` may perform `action` on `claim`.
 *
 * - Unknown actors are denied.
 * - The owner is always allowed.
 * - Other roles pass when their rank is at least the action's required role.
 * - Unknown actions require `owner` unless `policy.permissions` overrides them.
 *
 * This checks roles and policy only; it does not consider time or expiry.
 * Malformed policies throw `RangeError`.
 */
export function canPerform(
  claim: ClaimRecord,
  actor: string,
  action: ClaimAction,
  policy?: ClaimPolicy,
): boolean {
  return canPerformWithPolicy(claim, actor, action, resolveClaimPolicy(policy));
}

/**
 * Whether an actor's action should count as claim activity. Owners always
 * qualify; other actors must hold at least `trusted` and pass the policy's
 * `use` check. Visitors therefore never refresh activity, even when a policy
 * lowers `use` to `visitor`. Raising `permissions.use` above `trusted` can
 * restrict activity further.
 */
export function canRefreshClaimActivityWithPolicy(
  claim: ClaimRecord,
  actor: string,
  policy: ResolvedClaimPolicy,
): boolean {
  const role = effectiveRole(claim, actor);
  if (role === null) return false;
  if (role === "owner") return true;
  if (CLAIM_ROLE_RANK[role] < CLAIM_ROLE_RANK.trusted) return false;
  return canPerformWithPolicy(claim, actor, "use", policy);
}
