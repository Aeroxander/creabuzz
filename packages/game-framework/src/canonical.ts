import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

/** JSON values the protocol can canonicalize. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function serialize(value: unknown, seen: Set<object>): string {
  if (value === null || typeof value === "boolean") return String(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("jcs: non-finite numbers are not JSON");
    // RFC 8785 requires ECMAScript number serialization; JSON.stringify already does this
    // (including -0 => "0" and shortest round-trip formatting).
    return JSON.stringify(value);
  }
  if (typeof value === "string") {
    if (LONE_SURROGATE.test(value)) throw new TypeError("jcs: lone surrogate in string");
    return JSON.stringify(value);
  }
  if (typeof value !== "object") {
    throw new TypeError(`jcs: unsupported value type ${typeof value}`);
  }
  if (seen.has(value)) throw new TypeError("jcs: cyclic value");
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return `[${value.map((item) => serialize(item, seen)).join(",")}]`;
    }
    const prototype = Object.getPrototypeOf(value) as object | null;
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError("jcs: only plain objects and arrays are supported");
    }
    const keys = Object.keys(value as Record<string, unknown>).sort();
    const parts: string[] = [];
    for (const key of keys) {
      if (LONE_SURROGATE.test(key)) throw new TypeError("jcs: lone surrogate in object key");
      const member = (value as Record<string, unknown>)[key];
      if (member === undefined) throw new TypeError("jcs: undefined is not a JSON value");
      parts.push(`${JSON.stringify(key)}:${serialize(member, seen)}`);
    }
    return `{${parts.join(",")}}`;
  } finally {
    seen.delete(value);
  }
}

/**
 * RFC 8785 JSON Canonicalization Scheme.
 *
 * Object keys sort by UTF-16 code units, arrays keep order, numbers use
 * ECMAScript serialization, and strings use JSON escaping. Non-JSON values,
 * cycles and lone surrogates are rejected.
 */
export function jcs(value: JsonValue): string {
  return serialize(value, new Set());
}

/** SHA-256 as lowercase hex. Strings are UTF-8 encoded. */
export function sha256Hex(data: Uint8Array | string): string {
  return bytesToHex(sha256(typeof data === "string" ? utf8ToBytes(data) : data));
}

/** Bytes hashed for a domain-separated payload: UTF-8 `${domain}\n${jcs(payload)}`. */
export function domainBytes(domain: string, payload: JsonValue): Uint8Array {
  if (!domain || domain.includes("\n")) throw new Error("canonical: domain must be a non-empty single line");
  return utf8ToBytes(`${domain}\n${jcs(payload)}`);
}

/** SHA-256 over domain-separated canonical bytes, as lowercase hex. */
export function domainHash(domain: string, payload: JsonValue): string {
  return bytesToHex(sha256(domainBytes(domain, payload)));
}

/** SHA-256 over domain-separated canonical bytes, as 32 bytes (for BIP-340 signing). */
export function domainDigest(domain: string, payload: JsonValue): Uint8Array {
  return sha256(domainBytes(domain, payload));
}
