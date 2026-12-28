import type { JsonValue } from "@creaton/game-framework";
import type { ClaimFailure, ClaimRole } from "./types.js";

const ROLE_VALUES: ReadonlySet<string> = new Set<ClaimRole>([
  "visitor",
  "trusted",
  "co-owner",
  "owner",
]);

/** True when `value` is one of the four claim roles. */
export function isClaimRole(value: unknown): value is ClaimRole {
  return typeof value === "string" && ROLE_VALUES.has(value);
}

/**
 * True for a string with at least one non-whitespace character. Ids, pubkeys and
 * targets are checked this way; stored values are never trimmed or rewritten.
 */
export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** True for a finite number. */
export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** True for finite, non-negative Unix seconds. Fractional values are accepted. */
export function isUnixSeconds(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0;
}

/** True for a plain JSON-style object (not null, not an array, not a class instance). */
export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

/** Build a domain failure. */
export function fail(reason: string): ClaimFailure {
  return { ok: false, reason };
}

/** Compare strings by UTF-16 code unit so results do not depend on locale. */
export function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * True for a JSON-compatible value: null, boolean, finite number, string,
 * array of JSON values, or plain object with JSON values. Cycles and values
 * that `JSON.stringify` would drop or coerce (undefined, functions, symbols,
 * bigints, non-finite numbers, class instances) are rejected.
 */
export function isJsonValue(
  value: unknown,
  ancestors: Set<object> = new Set(),
): value is JsonValue {
  if (value === null) return true;

  switch (typeof value) {
    case "string":
    case "boolean":
      return true;
    case "number":
      return Number.isFinite(value);
    case "object": {
      if (ancestors.has(value)) return false;
      ancestors.add(value);
      let valid = true;

      if (Array.isArray(value)) {
        // Holes would stringify as null; treat them as non-JSON input.
        for (let index = 0; index < value.length; index += 1) {
          if (!(index in value) || !isJsonValue(value[index], ancestors)) {
            valid = false;
            break;
          }
        }
      } else if (isPlainObject(value)) {
        for (const child of Object.values(value)) {
          if (!isJsonValue(child, ancestors)) {
            valid = false;
            break;
          }
        }
      } else {
        valid = false;
      }

      ancestors.delete(value);
      return valid;
    }
    default:
      return false;
  }
}
