/**
 * The agent's public key as one line a person can paste, and the reader that takes it back. The agent's program
 * (`scripts/pq-agent.mjs pubkey`) prints the line and the founder's page reads it with the same `parseAgentKey`, so what
 * one writes the other reads. Public data only: a public key holds no secret.
 *
 * The line is `creaton-agent-key:v1:<the 1,952-byte public key as hex>:<8 hex characters>`. The last part is the first four
 * bytes of the key's hash: a key that was cut short, or changed by one character on its way (a chat, an email), no longer
 * matches it and is refused with a sentence, so a grant is never made to a key the agent does not hold. The reader also
 * takes the small JSON file the program saves (`line`, or `publicKey`; a file with any other field, such as a private key
 * file's seed, is refused) and the key alone as hex (the older form, which
 * has no check part). QR scanning is not built: it needs a camera and a scanner library, for little gain on a test network.
 *
 * Pure. Unaudited, test networks only.
 */
import { fromHex, hex } from "./hex.ts";
import { keyHashOf, PUBLIC_KEY_BYTES } from "./mldsa.ts";
import { GRANT_WORDS } from "./pq-words.ts";

/** What a line starts with. */
export const AGENT_KEY_PREFIX = "creaton-agent-key:v1:";

/** The type a saved public key file carries. */
export const AGENT_PUBKEY_FILE_TYPE = "creaton/pq-agent-pubkey/v1";

/** The agent's public key as read, or why not. */
export type AgentKey =
  | { ok: true; publicKey: Uint8Array; keyHash: string }
  | { ok: false; words: string };

/** The check part of a line: the first four bytes of the key's hash, as 8 hex characters. */
export const checkOf = (keyHash: string): string => keyHash.slice(2, 10);

/** The one pasteable line for a public key (1,952 bytes). Throws when the bytes are not a public key's length. */
export function formatAgentKey(publicKey: Uint8Array): string {
  if (publicKey.length !== PUBLIC_KEY_BYTES)
    throw new Error("a public key is 1,952 bytes");
  return `${AGENT_KEY_PREFIX}${hex(publicKey).slice(2)}:${checkOf(keyHashOf(publicKey))}`;
}

/** The text of the small file the program saves for the founder's page: the line, and the key's hash, which is public. */
export function agentPubkeyFile(publicKey: Uint8Array): string {
  const line = formatAgentKey(publicKey);
  return `${JSON.stringify(
    {
      type: AGENT_PUBKEY_FILE_TYPE,
      line,
      publicKey: hex(publicKey),
      keyHash: keyHashOf(publicKey),
    },
    null,
    2,
  )}\n`;
}

/** The fields a public key file may have: nothing else is read. */
const PUBLIC_FILE_FIELDS = new Set(["type", "line", "publicKey", "keyHash"]);

let lastKey: { text: string; result: AgentKey } | null = null;

/**
 * The public key in `text`: a line from `formatAgentKey` (its check part must match), a JSON file with a `line` or a
 * `publicKey` field (and, if it has a `keyHash`, that must be the key's), or the key alone as hex (with or without 0x,
 * spaces and line breaks ignored). Works out the key's hash (a few milliseconds' work, so the last answer is kept).
 */
export function parseAgentKey(text: string): AgentKey {
  if (lastKey && lastKey.text === text) return lastKey.result;
  const result = readAgentKey(text);
  lastKey = { text, result };
  return result;
}

const FORMAT = (): AgentKey => ({
  ok: false,
  words: GRANT_WORDS.agentKeyFormat,
});

function readAgentKey(text: string): AgentKey {
  let raw = text.trim();
  if (raw === "") return { ok: false, words: GRANT_WORDS.agentKeyEmpty };
  let claimedHash: string | null = null;
  if (raw.startsWith("{")) {
    let json: {
      type?: unknown;
      line?: unknown;
      publicKey?: unknown;
      keyHash?: unknown;
    };
    try {
      json = JSON.parse(raw);
    } catch {
      return FORMAT();
    }
    if (json === null || typeof json !== "object" || Array.isArray(json))
      return FORMAT();
    // Only the public key file's own fields are read. A file with anything else (the agent's private key file has its
    // seed, the recovery file has its seed) is refused and never taken in, so a secret is not put in a form by mistake.
    if (
      Object.keys(json).some((name) => !PUBLIC_FILE_FIELDS.has(name)) ||
      (json.type !== undefined && json.type !== AGENT_PUBKEY_FILE_TYPE)
    )
      return { ok: false, words: GRANT_WORDS.agentKeyPrivate };
    const field = typeof json.line === "string" ? json.line : json.publicKey;
    raw = typeof field === "string" ? field.trim() : "";
    if (json.keyHash !== undefined) {
      if (typeof json.keyHash !== "string") return FORMAT();
      claimedHash = json.keyHash.toLowerCase();
    }
  }
  let check: string | null = null;
  let body = raw;
  if (raw.startsWith("creaton-agent-key:")) {
    const parts = raw.split(":");
    if (parts.length !== 4 || parts[1] !== "v1") return FORMAT();
    body = parts[2] as string;
    check = (parts[3] as string).trim().toLowerCase();
    if (!/^[0-9a-f]{8}$/.test(check))
      return { ok: false, words: GRANT_WORDS.agentKeyChecksum };
  }
  const bare = body.replace(/\s+/g, "").replace(/^0x/i, "");
  if (bare.length !== PUBLIC_KEY_BYTES * 2 || !/^[0-9a-fA-F]+$/.test(bare))
    return check === null
      ? FORMAT()
      : { ok: false, words: GRANT_WORDS.agentKeyChecksum };
  const publicKey = fromHex(bare);
  const keyHash = keyHashOf(publicKey);
  if (check !== null && check !== checkOf(keyHash))
    return { ok: false, words: GRANT_WORDS.agentKeyChecksum };
  if (claimedHash !== null && claimedHash !== keyHash) return FORMAT();
  return { ok: true, publicKey, keyHash };
}
