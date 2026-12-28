import { resolveClaimPolicy } from "./policy.js";
import type {
  BoundsValidationResult,
  ClaimAtPointOptions,
  ClaimBounds,
  ClaimFailure,
  ClaimPoint,
  ClaimPolicy,
  ClaimRecord,
  ClaimStore,
} from "./types.js";
import {
  compareStrings,
  fail,
  isFiniteNumber,
  isPlainObject,
} from "./validate.js";

/** A validated rectangle as edge coordinates. */
interface Edges {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/**
 * Snapshot and validate a bounds value. Bounds must be a plain object with
 * finite `x`/`z` centers and finite, strictly positive `width`/`depth`; all
 * four edge coordinates must also be finite. Returns a fresh bounds object
 * (ignoring extra fields) or `undefined`.
 */
function readBounds(value: unknown): ClaimBounds | undefined {
  if (!isPlainObject(value)) return undefined;
  const { x, z, width, depth } = value;
  if (
    !isFiniteNumber(x) ||
    !isFiniteNumber(z) ||
    !isFiniteNumber(width) ||
    !isFiniteNumber(depth)
  ) {
    return undefined;
  }
  if (width <= 0 || depth <= 0) return undefined;

  const halfWidth = width / 2;
  const halfDepth = depth / 2;
  if (
    !Number.isFinite(x - halfWidth) ||
    !Number.isFinite(x + halfWidth) ||
    !Number.isFinite(z - halfDepth) ||
    !Number.isFinite(z + halfDepth)
  ) {
    return undefined;
  }
  return { x, z, width, depth };
}

function edgesOf(bounds: ClaimBounds): Edges {
  const halfWidth = bounds.width / 2;
  const halfDepth = bounds.depth / 2;
  return {
    x0: bounds.x - halfWidth,
    x1: bounds.x + halfWidth,
    z0: bounds.z - halfDepth,
    z1: bounds.z + halfDepth,
  };
}

function edgesOrThrow(bounds: unknown, label: string): Edges {
  const read = readBounds(bounds);
  if (read === undefined)
    throw new RangeError(`invalid claim bounds for ${label}`);
  return edgesOf(read);
}

/** Strict overlap of two edge rectangles: touching edges are not overlap. */
function edgesOverlap(a: Edges, b: Edges): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
}

/**
 * Check bounds structure and the optional `policy.maxClaimSize` area cap.
 * Returns a fresh, validated bounds snapshot on success.
 */
export function checkClaimBounds(
  bounds: unknown,
  maxClaimSize: number | null,
): { ok: true; bounds: ClaimBounds } | ClaimFailure {
  const read = readBounds(bounds);
  if (read === undefined) return fail("invalid_bounds");
  if (maxClaimSize !== null && read.width * read.depth > maxClaimSize) {
    return fail("claim_too_large");
  }
  return { ok: true, bounds: read };
}

/**
 * Validate a bounds value for claim creation.
 *
 * Reasons: `invalid_bounds` for a missing/malformed rectangle, non-finite or
 * non-positive extents, or overflowing edges; `claim_too_large` when
 * `policy.maxClaimSize` is set and `width * depth` exceeds it; `invalid_policy`
 * for a malformed policy. Accepts `unknown` so untrusted JSON can be checked.
 */
export function validateClaimBounds(
  bounds: unknown,
  policy?: ClaimPolicy,
): BoundsValidationResult {
  let maxClaimSize: number | null;
  try {
    maxClaimSize = resolveClaimPolicy(policy).maxClaimSize;
  } catch {
    return fail("invalid_policy");
  }

  const checked = checkClaimBounds(bounds, maxClaimSize);
  return checked.ok ? { ok: true } : checked;
}

/**
 * Whether two axis-aligned ground-plane rectangles overlap, using centered
 * bounds. Touching edges (including corners) do not overlap.
 *
 * @throws RangeError when either bounds value is invalid. Use
 * {@link validateClaimBounds} to check untrusted bounds without throwing.
 */
export function rectanglesOverlap(a: ClaimBounds, b: ClaimBounds): boolean {
  return edgesOverlap(
    edgesOrThrow(a, "first rectangle"),
    edgesOrThrow(b, "second rectangle"),
  );
}

/**
 * Find the first existing claim that overlaps `bounds`, or `undefined`.
 *
 * Candidates are checked in ascending `ClaimRecord.claimId` order (map key as
 * a tie-breaker) so the result is deterministic regardless of insertion order.
 * `options.ignoreClaimId` skips a matching map key or record id.
 *
 * @throws RangeError when `bounds` or any stored claim bounds are invalid.
 */
export function findOverlappingClaim(
  claims: Readonly<Record<string, ClaimRecord>>,
  bounds: ClaimBounds,
  options: { ignoreClaimId?: string } = {},
): ClaimRecord | undefined {
  const query = edgesOrThrow(bounds, "query rectangle");
  const ignore = options.ignoreClaimId;

  const entries = Object.entries(claims)
    .filter(
      ([key, claim]) =>
        ignore === undefined || (key !== ignore && claim.claimId !== ignore),
    )
    .sort(
      ([keyA, claimA], [keyB, claimB]) =>
        compareStrings(claimA.claimId, claimB.claimId) ||
        compareStrings(keyA, keyB),
    );

  for (const [, claim] of entries) {
    if (
      edgesOverlap(edgesOrThrow(claim.bounds, `claim ${claim.claimId}`), query)
    )
      return claim;
  }
  return undefined;
}

/**
 * Return every claim whose rectangle contains `point`, sorted by claim id.
 * Containment is inclusive of the rectangle edges, so a point on an edge that
 * two claims share belongs to both (even though those claims do not overlap).
 * `options.ignoreClaimId` skips a matching map key or record id.
 *
 * @throws RangeError when the point is not finite or stored bounds are invalid.
 */
export function claimAtPoint(
  store: ClaimStore,
  point: ClaimPoint,
  options: ClaimAtPointOptions = {},
): ClaimRecord[] {
  if (!isPlainObject(point))
    throw new RangeError("invalid point: expected finite x and z");
  const { x, z } = point;
  if (!isFiniteNumber(x) || !isFiniteNumber(z)) {
    throw new RangeError("invalid point: expected finite x and z");
  }

  const ignore = options.ignoreClaimId;
  const entries = Object.entries(store.claims)
    .filter(
      ([key, claim]) =>
        ignore === undefined || (key !== ignore && claim.claimId !== ignore),
    )
    .sort(
      ([keyA, claimA], [keyB, claimB]) =>
        compareStrings(claimA.claimId, claimB.claimId) ||
        compareStrings(keyA, keyB),
    );

  const matches: ClaimRecord[] = [];
  for (const [, claim] of entries) {
    const edges = edgesOrThrow(claim.bounds, `claim ${claim.claimId}`);
    if (x >= edges.x0 && x <= edges.x1 && z >= edges.z0 && z <= edges.z1)
      matches.push(claim);
  }
  return matches;
}
