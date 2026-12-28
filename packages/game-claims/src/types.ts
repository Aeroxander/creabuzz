import type { JsonValue } from "@creaton/game-framework";

/**
 * A player's role in a claim, ordered by rank:
 * `owner` (4) > `co-owner` (3) > `trusted` (2) > `visitor` (1).
 *
 * A higher-ranked role satisfies every permission of a lower-ranked role.
 * The owner is stored in `ClaimRecord.owner`, not in `ClaimRecord.members`;
 * see {@link ClaimRecord}.
 */
export type ClaimRole = "visitor" | "trusted" | "co-owner" | "owner";

/**
 * A built-in claim action or any world-specific action name. Built-in actions
 * have defaults in {@link DEFAULT_CLAIM_PERMISSIONS}; an action that has no
 * default and no policy override requires the `owner` role.
 */
export type ClaimAction =
  | "visit"
  | "use"
  | "harvest"
  | "build"
  | "manage"
  | "transfer"
  | (string & {});

/**
 * A ground-plane (x/z) rectangle. `x` and `z` are the center of the rectangle;
 * `width` and `depth` are its full extents, both finite and strictly positive.
 * Edges that merely touch do not overlap.
 */
export interface ClaimBounds {
  /** Center on the x axis. */
  x: number;
  /** Center on the z axis. */
  z: number;
  /** Full x-axis extent, finite and > 0. */
  width: number;
  /** Full z-axis extent, finite and > 0. */
  depth: number;
}

/** A ground-plane point used for containment queries. */
export interface ClaimPoint {
  x: number;
  z: number;
}

/**
 * A stored land claim.
 *
 * The model is deliberately strict:
 * - `owner` is the single authoritative owner pubkey; ownership is never read
 *   from `members`.
 * - `members` stores grants for non-owner players only (`visitor`, `trusted`
 *   or `co-owner`). The owner is not stored there. A forged `"owner"` value
 *   in `members` is ignored by {@link effectiveRole} and rejected by
 *   {@link assignRole}.
 * - All timestamps are finite, non-negative Unix seconds.
 *
 * Records are plain JSON-compatible values (the optional `metadata` value is
 * a {@link JsonValue}); the module never stores functions or `Date` objects.
 */
export interface ClaimRecord {
  /** Stable unique claim id; the same value keys the claim in a {@link ClaimStore}. */
  claimId: string;
  /** Ground-plane rectangle occupied by the claim. */
  bounds: ClaimBounds;
  /** Authoritative owner pubkey. The module only requires a non-empty string, not a hex key. */
  owner: string;
  /** Non-owner grants keyed by pubkey. The owner is intentionally absent; see the interface docs. */
  members: Record<string, ClaimRole>;
  /** Unix seconds when the claim was created. Never changed by the module. */
  createdAt: number;
  /** Unix seconds of the last activity accepted by the module. */
  lastActiveAt: number;
  /** Optional absolute expiry (Unix seconds). At or after this instant the claim is inactive. */
  expiresAt?: number;
  /** Optional world-defined display label. */
  label?: string;
  /** Optional world-defined JSON metadata. Never interpreted by this module. */
  metadata?: JsonValue;
}

/**
 * Policy for claim operations. Every field is optional; omitted fields use the
 * defaults documented below.
 */
export interface ClaimPolicy {
  /**
   * Minimum role per action, merged over {@link DEFAULT_CLAIM_PERMISSIONS}.
   * Keys may be built-in or world-specific actions. Actions absent from both
   * the defaults and this map require `owner`. `owner` always passes.
   */
  permissions?: Partial<Record<string, ClaimRole>>;
  /** Whether `co-owner` grants may be created (default `true`). Never retracts existing co-owners. */
  allowCoOwners?: boolean;
  /** Whether `transferClaim` may run at all (default `true`). Does not affect `leaveClaim`. */
  allowTransfer?: boolean;
  /** Maximum number of claims a pubkey may own when creating a claim (default `null` = unlimited). */
  maxClaimsPerPlayer?: number | null;
  /**
   * Inactivity window in seconds: a claim is inactive when
   * `now - lastActiveAt >= inactivitySeconds` (default `null` = no inactivity reclaim).
   */
  inactivitySeconds?: number | null;
  /**
   * On transfer, make the previous owner a co-owner (default `true`). The
   * previous owner is removed instead when this is `false` or when
   * `allowCoOwners` is `false`.
   */
  retainPreviousOwnerAsCoOwner?: boolean;
  /** Maximum claim area (`width * depth`) accepted by create/validate (default `null` = no cap). */
  maxClaimSize?: number | null;
}

/**
 * A JSON-compatible snapshot of claims keyed by `claimId`. Mutating operations
 * in this module return a new store and never modify the input store.
 */
export interface ClaimStore {
  claims: Record<string, ClaimRecord>;
}

/** A machine-readable domain refusal. `reason` is a stable snake_case code. */
export interface ClaimFailure {
  ok: false;
  reason: string;
}

/** Successful result of a single-claim mutation (create, role, transfer, touch). */
export interface ClaimMutationSuccess {
  ok: true;
  /** A new store; the input store was not modified. */
  store: ClaimStore;
  /** The created or updated claim. */
  claim: ClaimRecord;
}

/** Result of a single-claim mutation. */
export type ClaimMutationResult = ClaimMutationSuccess | ClaimFailure;

/** Successful result of {@link leaveClaim}; `claim` is `null` when the claim was released. */
export interface LeaveClaimSuccess {
  ok: true;
  /** A new store; the input store was not modified. */
  store: ClaimStore;
  /** The updated claim, or `null` if the owner left and the claim was released. */
  claim: ClaimRecord | null;
}

/** Result of {@link leaveClaim}. */
export type LeaveClaimResult = LeaveClaimSuccess | ClaimFailure;

/** Result of {@link validateClaimBounds}. */
export type BoundsValidationResult = { ok: true } | ClaimFailure;

/** Result of {@link reclaimInactive}. Reclaimed claim ids are sorted lexicographically. */
export interface ReclaimInactiveSuccess {
  ok: true;
  /** A new store containing only claims that were not reclaimed. */
  store: ClaimStore;
  /** Claim ids removed from the store, sorted lexicographically. */
  reclaimed: string[];
}

/** Input to {@link createClaim}. A new claim always starts with no members. */
export interface CreateClaimInput {
  /** Non-empty unique claim id. */
  claimId: string;
  /** Non-empty owner pubkey. */
  owner: string;
  /** Valid, non-overlapping rectangle. */
  bounds: ClaimBounds;
  /** Optional absolute expiry in Unix seconds; if present it must be greater than `now`. */
  expiresAt?: number;
  /** Optional display label. */
  label?: string;
  /** Optional JSON-compatible metadata. */
  metadata?: JsonValue;
}

/** Options for {@link claimAtPoint}. */
export interface ClaimAtPointOptions {
  /** Skip this claim id (both the map key and `ClaimRecord.claimId` are checked). */
  ignoreClaimId?: string;
}

/**
 * Numeric rank of each role. Higher ranks include all permissions of lower
 * ranks: owner (4) > co-owner (3) > trusted (2) > visitor (1).
 */
export const CLAIM_ROLE_RANK: Readonly<Record<ClaimRole, number>> =
  Object.freeze({
    visitor: 1,
    trusted: 2,
    "co-owner": 3,
    owner: 4,
  });

/**
 * Default minimum role per built-in action:
 * `visit` = visitor, `use`/`harvest` = trusted, `build` = co-owner,
 * `manage`/`transfer` = owner. Any action not present here requires `owner`.
 */
export const DEFAULT_CLAIM_PERMISSIONS: Readonly<Record<string, ClaimRole>> =
  Object.freeze({
    visit: "visitor",
    use: "trusted",
    harvest: "trusted",
    build: "co-owner",
    manage: "owner",
    transfer: "owner",
  });
