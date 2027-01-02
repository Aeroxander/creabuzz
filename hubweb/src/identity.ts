import type { NostrSigner } from "@creaton/game-client";
import { decode } from "nostr-tools/nip19";
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
} from "nostr-tools/pure";

/**
 * Dev-only browser identity for the hub client.
 *
 * A Nostr secret key is read from `?nsec=` (bech32 or 64-char hex) or generated
 * once and kept in `localStorage`; the pubkey is the player identity and the
 * same key signs the single-use kind-27000 join proof. This is explicitly a
 * development key store, not a wallet or NIP-07 bridge.
 */

const SECRET_STORAGE_KEY = "hubweb.dev.secret";
const NAME_STORAGE_KEY = "hubweb.dev.name";
const HEX_64 = /^[0-9a-fA-F]{64}$/;

export interface DevIdentity {
  secretKey: Uint8Array;
  pubkey: string;
  name: string;
  signer: NostrSigner;
  /** True when a fresh key was generated for this browser. */
  generated: boolean;
  /** True when the key came from `?nsec=` rather than localStorage. */
  fromQuery: boolean;
}

function safeStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1)
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function parseSecretQuery(raw: string): Uint8Array {
  const value = raw.trim();
  if (HEX_64.test(value)) return hexToBytes(value);
  if (value.startsWith("nsec1")) {
    try {
      const decoded = decode(value);
      if (
        decoded.type === "nsec" &&
        decoded.data instanceof Uint8Array &&
        decoded.data.length === 32
      ) {
        return decoded.data;
      }
    } catch {
      // Fall through to the readable error below.
    }
  }
  throw new Error(
    "The ?nsec= value is not a valid Nostr secret key (expected nsec1… or 64 hex characters).",
  );
}

function stripControlCharacters(raw: string): string {
  let cleaned = "";
  for (const character of raw) {
    const code = character.codePointAt(0) ?? 0;
    if (code >= 0x20 && code !== 0x7f) cleaned += character;
  }
  return cleaned;
}

function sanitizeName(raw: string | null): string | null {
  if (raw === null) return null;
  const cleaned = stripControlCharacters(raw).trim().slice(0, 32);
  return cleaned.length > 0 ? cleaned : null;
}

function readStoredSecret(storage: Storage | null): Uint8Array | null {
  if (!storage) return null;
  try {
    const stored = storage.getItem(SECRET_STORAGE_KEY);
    if (stored && HEX_64.test(stored)) return hexToBytes(stored);
  } catch {
    // Storage may be blocked (private mode); fall back to an ephemeral key.
  }
  return null;
}

function storeSecret(storage: Storage | null, secretKey: Uint8Array): void {
  if (!storage) return;
  try {
    storage.setItem(SECRET_STORAGE_KEY, bytesToHex(secretKey));
  } catch {
    // A blocked storage backend only means the key lasts for this page load.
  }
}

function resolveName(
  params: URLSearchParams,
  storage: Storage | null,
  pubkey: string,
): string {
  const fromQuery = sanitizeName(params.get("name"));
  if (fromQuery) return fromQuery;
  if (storage) {
    try {
      const stored = sanitizeName(storage.getItem(NAME_STORAGE_KEY));
      if (stored) return stored;
    } catch {
      // Ignore blocked storage.
    }
  }
  const generated = `Traveler ${pubkey.slice(0, 4)}`;
  if (storage) {
    try {
      storage.setItem(NAME_STORAGE_KEY, generated);
    } catch {
      // Ignore blocked storage.
    }
  }
  return generated;
}

/** Resolve (or create) the dev identity for this page load. */
export function resolveIdentity(
  params: URLSearchParams,
  storage: Storage | null = safeStorage(),
): DevIdentity {
  const querySecret = params.get("nsec");
  let secretKey: Uint8Array;
  let generated = false;
  let fromQuery = false;
  if (querySecret !== null && querySecret.trim() !== "") {
    secretKey = parseSecretQuery(querySecret);
    fromQuery = true;
  } else {
    const stored = readStoredSecret(storage);
    if (stored) {
      secretKey = stored;
    } else {
      secretKey = generateSecretKey();
      generated = true;
      storeSecret(storage, secretKey);
    }
  }
  const pubkey = getPublicKey(secretKey);
  const name = resolveName(params, storage, pubkey);
  const signer: NostrSigner = {
    getPublicKey: () => pubkey,
    signEvent: (template) => finalizeEvent(template, secretKey),
  };
  return { secretKey, pubkey, name, signer, generated, fromQuery };
}
