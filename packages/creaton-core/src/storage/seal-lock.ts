// Locking small secrets: the one lock every key file of a private video uses.
//
// A private video is stored as scrambled bytes; the keys that open them travel in small locked records: the video's
// key wrapped under a period key, the "earlier months" file, a person's locked backup. All of them are the same lock:
// AES-256-GCM through the browser's own WebCrypto, with a fresh random 12-byte nonce for every lock and the 16-byte
// tag after the data. What a record is FOR goes in the "associated data" (`aadOf`): the lock opens only where it was
// made, so a wrapped key cannot be moved to another video, plan or period.
//
// The rule behind the code (STORAGE-PRIVATE-AND-PAY.md section 2.3, rule d): a nonce is never used twice under one
// key. Random 96-bit nonces make that overwhelmingly likely by themselves; every `Locker` also refuses an all-zero
// nonce and one ANY `Locker` used a moment ago, so a random source that is stuck stops the lock instead of reusing a
// nonce. The memory of recent nonces is shared by the whole module, not kept per `Locker`: the callers (a backup, a
// vault, a video's sealing) each make a new `Locker` for a single record, and a per-instance memory would never see
// a repeat. A repeated 96-bit nonce is a broken random source whichever key it was used under.
//
// It does no network or disk work. Everything is bounded: a locked record is at most `MAX_LOCKED_BYTES`.

/** Bytes of a key: 256 bits. */
export const KEY_BYTES = 32;
/** Bytes of the nonce in front of a locked record. */
export const NONCE_BYTES = 12;
/** Bytes of the tag behind a locked record's data. */
export const TAG_BYTES = 16;
/** The longest locked record this module will make or open. The largest real one is a locked backup, under 0.5 MB. */
export const MAX_LOCKED_BYTES = 1024 * 1024;
/** How many recent nonces every `Locker` together remembers to catch a stuck random source. */
const RECENT_NONCES = 256;
/** The recent nonces, oldest first (a Set keeps the order things were added). Shared by every `Locker`. */
const recentNonces = new Set<string>();

/** Fresh random bytes. The caller passes its own in tests; the default is the platform's random source. */
export type RandomBytes = (length: number) => Uint8Array;

export const platformRandom: RandomBytes = (length) =>
  globalThis.crypto.getRandomValues(new Uint8Array(length));

/** A copy that WebCrypto's types accept: a view of a plain ArrayBuffer, never of a shared one. */
export function owned(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

function subtle(): SubtleCrypto {
  const api = globalThis.crypto?.subtle;
  if (!api) throw new Error("this device cannot lock or unlock keys");
  return api;
}

/** Some bytes to a hex string: for names of nonces and for tests. */
export function hexOf(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

/** A hex string to bytes, or null when it is not an even run of lowercase hex digits. */
export function bytesOfHex(text: string): Uint8Array | null {
  if (text.length % 2 !== 0 || !/^[0-9a-f]*$/.test(text)) return null;
  const out = new Uint8Array(text.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(text.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** True when `a` and `b` hold the same bytes. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let different = 0;
  for (let i = 0; i < a.length; i++) different |= a[i] ^ b[i];
  return different === 0;
}

/** A whole number of four bytes, most significant first. */
export function u32Bytes(value: number): Uint8Array {
  if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff) {
    throw new Error("a number here is a whole number from 0 to 4294967295");
  }
  return Uint8Array.of(
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  );
}

/** Four bytes at `at`, most significant first. */
export function readU32(data: Uint8Array, at: number): number {
  return (
    ((data[at] << 24) |
      (data[at + 1] << 16) |
      (data[at + 2] << 8) |
      data[at + 3]) >>>
    0
  );
}

/**
 * The associated data of a lock: a label saying what the record is, then each part of what it is bound to. Every
 * part is written with its kind and length, so two different lists of parts can never give the same bytes.
 */
export function aadOf(
  label: string,
  ...parts: readonly (string | number | Uint8Array)[]
): Uint8Array {
  const chunks: Uint8Array[] = [];
  const add = (kind: number, bytes: Uint8Array) => {
    chunks.push(Uint8Array.of(kind), u32Bytes(bytes.length), bytes);
  };
  add(1, new TextEncoder().encode(label));
  for (const part of parts) {
    if (typeof part === "string") add(1, new TextEncoder().encode(part));
    else if (typeof part === "number") add(2, u32Bytes(part));
    else add(3, part);
  }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

function checkKey(key: Uint8Array): void {
  if (key.length !== KEY_BYTES) throw new Error("a key is 32 bytes");
}

async function importGcm(key: Uint8Array): Promise<CryptoKey> {
  checkKey(key);
  return subtle().importKey("raw", owned(key), "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

/** Locks records under one key, each with a fresh nonce. */
export class Locker {
  private readonly key: Promise<CryptoKey>;
  private readonly random: RandomBytes;

  constructor(key: Uint8Array, random: RandomBytes = platformRandom) {
    // A key that does not fit is refused now, not at the first lock.
    checkKey(key);
    this.key = importGcm(key);
    this.random = random;
  }

  /** The record: the nonce, then the data locked, then the tag. `aad` is what the record is bound to. */
  async lock(plaintext: Uint8Array, aad: Uint8Array): Promise<Uint8Array> {
    if (plaintext.length + NONCE_BYTES + TAG_BYTES > MAX_LOCKED_BYTES) {
      throw new Error("this record is too large to lock");
    }
    const nonce = this.freshNonce();
    const sealed = new Uint8Array(
      await subtle().encrypt(
        {
          name: "AES-GCM",
          iv: owned(nonce),
          additionalData: owned(aad),
          tagLength: 128,
        },
        await this.key,
        owned(plaintext),
      ),
    );
    const out = new Uint8Array(NONCE_BYTES + sealed.length);
    out.set(nonce, 0);
    out.set(sealed, NONCE_BYTES);
    return out;
  }

  private freshNonce(): Uint8Array {
    const nonce = this.random(NONCE_BYTES).slice();
    if (nonce.length !== NONCE_BYTES) {
      throw new Error("the random source gave the wrong number of bytes");
    }
    const name = hexOf(nonce);
    if (nonce.every((byte) => byte === 0) || recentNonces.has(name)) {
      throw new Error("the random source repeated itself: nothing was locked");
    }
    recentNonces.add(name);
    if (recentNonces.size > RECENT_NONCES) {
      recentNonces.delete(recentNonces.values().next().value as string);
    }
    return nonce;
  }
}

/**
 * The data inside a locked record, or null when it does not open: the wrong key, a changed byte anywhere, other
 * associated data, or a record too short or too long to be one. Never throws for bad input.
 */
export async function unlock(
  key: Uint8Array,
  record: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array | null> {
  if (
    key.length !== KEY_BYTES ||
    record.length < NONCE_BYTES + TAG_BYTES ||
    record.length > MAX_LOCKED_BYTES
  ) {
    return null;
  }
  try {
    const opened = await subtle().decrypt(
      {
        name: "AES-GCM",
        iv: owned(record.subarray(0, NONCE_BYTES)),
        additionalData: owned(aad),
        tagLength: 128,
      },
      await importGcm(key),
      owned(record.subarray(NONCE_BYTES)),
    );
    return new Uint8Array(opened);
  } catch {
    return null;
  }
}

/**
 * Locks `plaintext` under `key` with a nonce the caller gives. ONLY for a key that is made fresh for this one record
 * (a key-box record's key comes from a Diffie-Hellman with the box's one-off key): with a key that locks anything
 * else, a given nonce would repeat. Everything else uses a `Locker`, which draws a new nonce each time.
 */
export async function lockUnderFreshKey(
  key: Uint8Array,
  nonce: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array> {
  if (nonce.length !== NONCE_BYTES) throw new Error("a nonce is 12 bytes");
  return new Uint8Array(
    await subtle().encrypt(
      {
        name: "AES-GCM",
        iv: owned(nonce),
        additionalData: owned(aad),
        tagLength: 128,
      },
      await importGcm(key),
      owned(plaintext),
    ),
  );
}

/** Opens what `lockUnderFreshKey` made, or gives null. */
export async function unlockUnderFreshKey(
  key: Uint8Array,
  nonce: Uint8Array,
  locked: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array | null> {
  if (
    key.length !== KEY_BYTES ||
    nonce.length !== NONCE_BYTES ||
    locked.length < TAG_BYTES ||
    locked.length > MAX_LOCKED_BYTES
  ) {
    return null;
  }
  try {
    return new Uint8Array(
      await subtle().decrypt(
        {
          name: "AES-GCM",
          iv: owned(nonce),
          additionalData: owned(aad),
          tagLength: 128,
        },
        await importGcm(key),
        owned(locked),
      ),
    );
  } catch {
    return null;
  }
}
