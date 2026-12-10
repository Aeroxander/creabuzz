/**
 * The recovery key's file: what the page saves for the founder to keep, and what it reads back when they choose it to take
 * a wallet back. The file holds the recovery key's seed, so anyone who has it can start a recovery of the wallet; its note
 * says so. It is built in the page, saved by the person, and never sent or kept anywhere else.
 *
 * Reading is strict: the text must be one file of this kind, within a size bound, with nothing extra, and its public key and
 * hash must be what its seed makes. A file that is anything else gives words, never a key. The seed is never put in an error.
 *
 * Alias-free on purpose: `recovery-file.test.mjs` drives it under `node --test`.
 */

import { fromHex, hex } from "@creaton/core/pq/hex.ts";
import { keyHashOf, publicKeyOf, SEED_BYTES } from "@creaton/core/pq/mldsa.ts";

/** What a recovery file says it is. */
export const RECOVERY_FILE_TYPE = "creaton/pq-recovery-key/v1";

/** The most text a recovery file may be; a public key is 3,906 characters of hex. */
export const MAX_RECOVERY_FILE_CHARS = 16_384;

/** Said inside the file: what it is, and to keep it offline. */
export const RECOVERY_FILE_NOTE =
  "This file holds the recovery key for one agent wallet. Anyone who has it can start taking the wallet over, so keep it offline and private. It is not kept anywhere else: without it a lost key cannot be replaced.";

/** A recovery file's fields. */
interface RecoveryFile {
  type: typeof RECOVERY_FILE_TYPE;
  role: "recovery";
  /** The key's 32-byte seed, as 64 lowercase hex characters (no 0x). */
  seed: string;
  publicKey: string;
  keyHash: string;
  /** The wallet it belongs to. */
  account: string;
  chain: number;
  note: string;
}

/** The words for a file that cannot be used. */
export const RECOVERY_FILE_WORDS = Object.freeze({
  unreadable:
    "That file is not a recovery file this page can read. Choose the file you saved when you made the wallet.",
  otherWallet:
    "That recovery file is for another wallet. Choose the file you saved for this one.",
  notTheKey:
    "That recovery file does not hold the key this wallet expects, so it cannot start a recovery. It may be from an earlier recovery; choose the newest file you saved.",
});

const ADDRESS = /^0x[0-9a-f]{40}$/;

/** The file's text for the recovery key `seed` of the wallet at `account` on `chain`. */
export function recoveryFileText(input: {
  seed: Uint8Array;
  account: string;
  chain: number;
}): string {
  const publicKey = publicKeyOf(input.seed);
  const file: RecoveryFile = {
    type: RECOVERY_FILE_TYPE,
    role: "recovery",
    seed: hex(input.seed).slice(2),
    publicKey: hex(publicKey),
    keyHash: keyHashOf(publicKey),
    account: input.account.toLowerCase(),
    chain: input.chain,
    note: RECOVERY_FILE_NOTE,
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** The name the file is saved under: the app's name and the start of the wallet's address. */
export function recoveryFileName(appName: string, account: string): string {
  const app =
    appName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "wallet";
  return `${app}-agent-wallet-recovery-${account.toLowerCase().slice(2, 10)}.json`;
}

/** What `parseRecoveryFile` gives: the file with its seed as bytes, or the sentence for why not. */
export type RecoveryRead =
  | { ok: true; file: RecoveryFile; seed: Uint8Array }
  | { ok: false; words: string };

const bad = (): RecoveryRead => ({
  ok: false,
  words: RECOVERY_FILE_WORDS.unreadable,
});

/** The recovery file in `text`, or why it cannot be used. */
export function parseRecoveryFile(text: unknown): RecoveryRead {
  if (typeof text !== "string" || text.length > MAX_RECOVERY_FILE_CHARS)
    return bad();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return bad();
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) return bad();
  const r = json as Record<string, unknown>;
  if (
    Object.keys(r).sort().join(",") !==
    "account,chain,keyHash,note,publicKey,role,seed,type"
  )
    return bad();
  if (
    r.type !== RECOVERY_FILE_TYPE ||
    r.role !== "recovery" ||
    typeof r.seed !== "string" ||
    !new RegExp(`^[0-9a-f]{${SEED_BYTES * 2}}$`).test(r.seed) ||
    typeof r.publicKey !== "string" ||
    typeof r.keyHash !== "string" ||
    typeof r.account !== "string" ||
    !ADDRESS.test(r.account) ||
    typeof r.chain !== "number" ||
    !Number.isSafeInteger(r.chain) ||
    r.chain < 1 ||
    typeof r.note !== "string" ||
    r.note.length > 1_000
  )
    return bad();
  const seed = fromHex(r.seed);
  const publicKey = publicKeyOf(seed);
  if (r.publicKey !== hex(publicKey) || r.keyHash !== keyHashOf(publicKey)) {
    seed.fill(0);
    return bad();
  }
  return {
    ok: true,
    seed,
    file: {
      type: RECOVERY_FILE_TYPE,
      role: "recovery",
      seed: r.seed,
      publicKey: r.publicKey,
      keyHash: r.keyHash,
      account: r.account,
      chain: r.chain,
      note: r.note,
    },
  };
}

/**
 * Whether a file read is the recovery key of the wallet at `account` on `chain` whose account holds `recoveryKeyHash`: its
 * seed when it is, else the sentence for why not. The seed is zeroed when it is not used.
 */
export function recoverySeedFor(
  read: RecoveryRead,
  wallet: { account: string; chain: number; recoveryKeyHash: string },
): { ok: true; seed: Uint8Array } | { ok: false; words: string } {
  if (!read.ok) return read;
  const { file, seed } = read;
  if (
    file.account !== wallet.account.toLowerCase() ||
    file.chain !== wallet.chain
  ) {
    seed.fill(0);
    return { ok: false, words: RECOVERY_FILE_WORDS.otherWallet };
  }
  if (file.keyHash !== wallet.recoveryKeyHash.toLowerCase()) {
    seed.fill(0);
    return { ok: false, words: RECOVERY_FILE_WORDS.notTheKey };
  }
  return { ok: true, seed };
}
