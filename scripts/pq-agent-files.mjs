// The files of scripts/pq-agent.mjs: the agent's key file, the small gas key file, and the public key file for the
// founder. A key file is made with mode 0600 and never over another file, is refused when others can read it, and is read
// through one open file (so what was checked is what is read). No message here ever carries a key or the text of a file.
import { randomBytes } from "node:crypto";
import {
  closeSync,
  fchmodSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { AGENT_WORDS } from "../packages/creaton-core/src/pq/agent-words.ts";
import { agentPubkeyFile } from "../packages/creaton-core/src/pq/agent-key.ts";
import { fromHex, hex } from "../packages/creaton-core/src/pq/hex.ts";
import {
  keyHashOf,
  publicKeyOf,
  SEED_BYTES,
} from "../packages/creaton-core/src/pq/mldsa.ts";
import {
  addressOfKey,
  keyFromHex,
} from "../packages/creaton-core/src/storage/node-tx.ts";

/** A setting that is missing or wrong: the program says so and exits 4. */
export class ConfigError extends Error {}

/** What an agent key file's `type` says. */
export const AGENT_KEY_FILE_TYPE = "creaton/pq-agent-key/v1";

/** The most bytes of a key file or deployments file this program reads: a real one is a few kilobytes. */
export const MAX_FILE_BYTES = 65_536;

/**
 * Read a file that must be private: opened once, its mode looked at on that open file (a file anyone but its owner can
 * read, write or run is refused, and the message names it and says chmod 600), at most `MAX_FILE_BYTES` read. Gives the
 * text. Errors say which file and why, never what it held.
 */
export function readPrivateFile(path) {
  let fd;
  try {
    fd = openSync(path, "r");
  } catch {
    throw new ConfigError(AGENT_WORDS.keyFileUnreadable(path));
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new ConfigError(AGENT_WORDS.keyFileNotAKey(path));
    if ((stat.mode & 0o077) !== 0)
      throw new ConfigError(AGENT_WORDS.keyFileReadable(path));
    if (stat.size > MAX_FILE_BYTES)
      throw new ConfigError(AGENT_WORDS.keyFileNotAKey(path));
    try {
      return readFileSync(fd, "utf8");
    } catch {
      throw new ConfigError(AGENT_WORDS.keyFileUnreadable(path));
    }
  } finally {
    closeSync(fd);
  }
}

/**
 * The agent's key from its file: `{seed, publicKey, keyHash}` (the seed is not enumerable, so a key that is printed or
 * turned into JSON by mistake shows none). The file must be private (`readPrivateFile`), of the right type, and consistent:
 * the public key and hash it names must be the ones its seed gives, so a file that was edited or mixed up is refused.
 */
export function readAgentKeyFile(path) {
  const text = readPrivateFile(path);
  const bad = () => new ConfigError(AGENT_WORDS.keyFileNotAKey(path));
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw bad();
  }
  if (!json || typeof json !== "object" || json.type !== AGENT_KEY_FILE_TYPE)
    throw bad();
  let seed;
  try {
    if (!/^0x[0-9a-f]{64}$/.test(String(json.seed))) throw bad();
    seed = fromHex(json.seed);
  } catch {
    throw bad();
  }
  if (seed.length !== SEED_BYTES) throw bad();
  const publicKey = publicKeyOf(seed);
  const keyHash = keyHashOf(publicKey);
  if (json.publicKey !== hex(publicKey) || json.keyHash !== keyHash)
    throw bad();
  const key = { publicKey, keyHash };
  Object.defineProperty(key, "seed", { value: seed, enumerable: false });
  return key;
}

/** The gas key from its file (64 hex characters): `{key, address}`, with the key not enumerable. Private files only. */
export function readGasKeyFile(path) {
  const text = readPrivateFile(path);
  let key;
  try {
    key = keyFromHex(text);
  } catch {
    throw new ConfigError(AGENT_WORDS.gasKeyNotAKey(path));
  }
  const out = { address: addressOfKey(key) };
  Object.defineProperty(out, "key", { value: key, enumerable: false });
  return out;
}

/**
 * Write `text` to a new file `path` with mode 0600, in a folder made with mode 0700 when it is not there yet. Never
 * writes over a file (`wx`), and the file is given its mode on the open file, whatever the umask. Gives nothing.
 * `mode` 0o644 is for public data (the key line for the founder).
 */
export function writeNewFile(path, text, mode = 0o600) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  let fd;
  try {
    fd = openSync(path, "wx", mode);
  } catch (error) {
    if (error?.code === "EEXIST")
      throw new ConfigError(AGENT_WORDS.fileExists(path));
    throw new ConfigError(AGENT_WORDS.keyFileUnreadable(path));
  }
  try {
    fchmodSync(fd, mode);
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
}

/** Make an agent key from crypto-quality randomness and save it: `{file, keyHash, line source}`. Prints and returns no seed. */
export function makeAgentKey(path, random = randomBytes) {
  const seed = Uint8Array.from(random(SEED_BYTES));
  const publicKey = publicKeyOf(seed);
  const keyHash = keyHashOf(publicKey);
  writeNewFile(
    path,
    `${JSON.stringify(
      {
        type: AGENT_KEY_FILE_TYPE,
        seed: hex(seed),
        publicKey: hex(publicKey),
        keyHash,
      },
      null,
      2,
    )}\n`,
  );
  return { file: path, keyHash };
}

/** Make the small gas key (a plain secret key, 64 hex characters) and save it; gives its address only. */
export function makeGasKey(path, random = randomBytes) {
  let key = null;
  for (let tries = 0; tries < 16 && key === null; tries += 1) {
    const text = Buffer.from(random(32)).toString("hex");
    try {
      key = keyFromHex(text);
    } catch {
      key = null; // a value the curve does not accept: draw again
    }
  }
  if (key === null) throw new Error("no gas key could be made");
  writeNewFile(path, `${Buffer.from(key).toString("hex")}\n`);
  return { file: path, address: addressOfKey(key) };
}

/** Save the public key file the founder's page can choose (public data: any reader may have it). Never over a file. */
export function writePubkeyFile(path, publicKey) {
  writeNewFile(path, agentPubkeyFile(publicKey), 0o644);
}

/** Write `text` to `path` through a temporary file in the same folder and a rename, so a reader never sees half of it. */
export function writeFileAtomic(path, text) {
  const tmp = join(dirname(path), `.${process.pid}-${Date.now()}.tmp`);
  try {
    writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
    renameSync(tmp, path);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      // not made
    }
    throw error;
  }
}
