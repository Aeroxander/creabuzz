import assert from "node:assert/strict";
import type { JsonValue } from "@creaton/game-framework";
import {
  createClaim,
  type ClaimBounds,
  type ClaimPolicy,
  type ClaimRecord,
  type ClaimStore,
} from "../src/index.js";

export const NOW = 1_700_000_000;
export const ALICE = "alice";
export const BOB = "bob";
export const CAROL = "carol";
export const DAVE = "dave";
export const ERIN = "erin";

export const BOUNDS: ClaimBounds = { x: 0, z: 0, width: 10, depth: 10 };

/** A non-overlapping rectangle centered at (x, z). */
export function boundsAt(
  x: number,
  z: number,
  width = 10,
  depth = 10,
): ClaimBounds {
  return { x, z, width, depth };
}

export function emptyStore(): ClaimStore {
  return { claims: {} };
}

/** Narrow a success result, throwing with the failure reason in tests. */
export function unwrap<T extends { ok: boolean }>(
  result: T,
): Extract<T, { ok: true }> {
  if (!result.ok) {
    const failure = result as { reason?: string };
    throw new Error(
      `expected success, got failure: ${failure.reason ?? "unknown"}`,
    );
  }
  return result as Extract<T, { ok: true }>;
}

/** Assert a failure result and its machine-readable reason. */
export function expectFailure(
  result: { ok: boolean; reason?: string },
  reason: string,
): void {
  assert.equal(result.ok, false);
  assert.equal(result.reason, reason);
}

/** Assert that a leave result survived and return the claim record. */
export function requireClaim(claim: ClaimRecord | null): ClaimRecord {
  if (claim === null) throw new Error("expected a claim, got null");
  return claim;
}

/** Create a claim through the public API and return the new store and record. */
export function seedClaim(
  store: ClaimStore,
  claimId: string,
  owner: string,
  options: {
    bounds?: ClaimBounds;
    now?: number;
    policy?: ClaimPolicy;
    expiresAt?: number;
    label?: string;
    metadata?: JsonValue;
  } = {},
): { store: ClaimStore; claim: ClaimRecord } {
  const created = unwrap(
    createClaim(
      store,
      {
        claimId,
        owner,
        bounds: options.bounds ?? BOUNDS,
        ...(options.expiresAt !== undefined
          ? { expiresAt: options.expiresAt }
          : {}),
        ...(options.label !== undefined ? { label: options.label } : {}),
        ...(options.metadata !== undefined
          ? { metadata: options.metadata }
          : {}),
      },
      options.policy,
      options.now ?? NOW,
    ),
  );
  return { store: created.store, claim: created.claim };
}
