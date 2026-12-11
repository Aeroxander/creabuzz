// The parts of scripts/seal-keeper.mjs that can be tested without a chain: its arguments, its key, the cursor file it
// resumes from, and the bounded scan of a Shares token's Transfer events for the people who may hold Shares.
// Nothing here prints a key or puts one in an error.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import {
  addressOfKey,
  keyFromHex,
} from "../packages/creaton-core/src/storage/node-tx.ts";
import { MAX_PLAN_INPUT } from "../packages/creaton-core/src/storage/seal-checkin.ts";
import { RpcError } from "./chain-rpc.mjs";

/** `Transfer(address,address,uint256)`: what a Shares token logs when a balance moves (and when Shares are made). */
export const TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const ZERO = "0x0000000000000000000000000000000000000000";
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/**
 * Most people the keeper remembers per plan by default. `--max-holders` may raise it, but never past what one plan reads
 * (`MAX_PLAN_INPUT`): a larger memory would hold names no run can look at.
 */
export const DEFAULT_MAX_HOLDERS = 50_000;
/** Blocks read again at the start of a run that follows a run that reached the head: a block near the head may be replaced. */
export const DEFAULT_OVERLAP_BLOCKS = 64;
export const DEFAULT_PAGE_BLOCKS = 2_000;
export const DEFAULT_MAX_PAGES = 500;
export const DEFAULT_READ_CONCURRENCY = 16;

export const USAGE = `seal-keeper: write a plan's backers down for the current period (PlanAccess.checkIn).

  node scripts/seal-keeper.mjs --rpc <url> --launcher <address> --access <address> --plan <64 hex> [options]

  --from-block <n>      first block to read Shares transfers from (default 0, or where the cursor file left off)
  --cursor <file>       where to keep its place and anything to retry (default ./seal-keeper-<plan>.json)
  --when auto|now       auto (default) runs once at the start of a period and once in its last quarter; now runs anyway
  --max-names <n>       most people to write down in one run (default 2000)
  --batch-size <n>      people per call, 1 to 100 (default 100)
  --page-blocks <n>     blocks per read of the transfer log (default ${DEFAULT_PAGE_BLOCKS}; it halves by itself when the node refuses)
  --max-pages <n>       most log pages per run (default ${DEFAULT_MAX_PAGES}); the cursor resumes the rest next run
  --max-holders <n>     most people remembered, up to ${MAX_PLAN_INPUT} (default ${DEFAULT_MAX_HOLDERS})
  --overlap <n>         blocks read again at the start of a run, in case the newest blocks were replaced (default ${DEFAULT_OVERLAP_BLOCKS})
  --read-concurrency <n>  reads at once (default ${DEFAULT_READ_CONCURRENCY})
  --dry-run             read and plan, send nothing (needs no key)
  --json                print the summary as JSON on stdout (the plain lines go to stderr)

The key that pays for the calls comes from SEAL_KEEPER_KEY, or from the file named by SEAL_KEEPER_KEY_FILE (readable by
you only). It is never printed. Without one the keeper refuses to run, unless it is a --dry-run.
Exit codes: 0 done (or nothing to do), 1 something was left to retry or the run was refused, 2 the arguments are wrong.`;

/** A mistake in the arguments or the environment: said in plain words, exit code 2. */
export class UsageError extends Error {}

const WHOLE = (
  value,
  name,
  { min = 0, max = Number.MAX_SAFE_INTEGER } = {},
) => {
  const n = Number(value);
  if (
    !/^\d+$/.test(String(value)) ||
    !Number.isSafeInteger(n) ||
    n < min ||
    n > max
  )
    throw new UsageError(
      `${name} must be a whole number from ${min} to ${max}.`,
    );
  return n;
};

const addressArg = (value, name) => {
  if (!ADDRESS.test(String(value ?? "")))
    throw new UsageError(
      `${name} must be an address (0x and 40 hex characters).`,
    );
  return value.toLowerCase();
};

/** The settings from the command line; throws `UsageError` for anything missing or wrong. */
export function parseArgs(argv) {
  const out = {
    rpc: null,
    launcher: null,
    access: null,
    plan: null,
    fromBlock: null,
    cursor: null,
    when: "auto",
    maxNames: 2_000,
    batchSize: 100,
    pageBlocks: DEFAULT_PAGE_BLOCKS,
    maxPages: DEFAULT_MAX_PAGES,
    maxHolders: DEFAULT_MAX_HOLDERS,
    overlap: DEFAULT_OVERLAP_BLOCKS,
    readConcurrency: DEFAULT_READ_CONCURRENCY,
    dryRun: false,
    json: false,
    help: false,
  };
  const flags = new Set(["--dry-run", "--json", "--help", "-h"]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (flags.has(arg)) {
      if (arg === "--dry-run") out.dryRun = true;
      else if (arg === "--json") out.json = true;
      else out.help = true;
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--"))
      throw new UsageError(`${arg} needs a value.`);
    i += 1;
    switch (arg) {
      case "--rpc":
        if (!/^https?:\/\//.test(value))
          throw new UsageError("--rpc must start with http:// or https://.");
        out.rpc = value;
        break;
      case "--launcher":
        out.launcher = addressArg(value, "--launcher");
        break;
      case "--access":
        out.access = addressArg(value, "--access");
        break;
      case "--plan": {
        const bare = value.replace(/^0x/i, "");
        if (!/^[0-9a-fA-F]{64}$/.test(bare))
          throw new UsageError("--plan must be 64 hex characters.");
        out.plan = `0x${bare.toLowerCase()}`;
        break;
      }
      case "--from-block":
        out.fromBlock = WHOLE(value, "--from-block");
        break;
      case "--cursor":
        out.cursor = value;
        break;
      case "--when":
        if (value !== "auto" && value !== "now")
          throw new UsageError("--when must be auto or now.");
        out.when = value;
        break;
      case "--max-names":
        out.maxNames = WHOLE(value, "--max-names", { min: 1, max: 100_000 });
        break;
      case "--batch-size":
        out.batchSize = WHOLE(value, "--batch-size", { min: 1, max: 100 });
        break;
      case "--page-blocks":
        out.pageBlocks = WHOLE(value, "--page-blocks", { min: 1 });
        break;
      case "--max-pages":
        out.maxPages = WHOLE(value, "--max-pages", { min: 1 });
        break;
      case "--max-holders":
        out.maxHolders = WHOLE(value, "--max-holders", {
          min: 1,
          max: MAX_PLAN_INPUT,
        });
        break;
      case "--overlap":
        out.overlap = WHOLE(value, "--overlap", { min: 0, max: 100_000 });
        break;
      case "--read-concurrency":
        out.readConcurrency = WHOLE(value, "--read-concurrency", {
          min: 1,
          max: 256,
        });
        break;
      default:
        throw new UsageError(`${arg} is not an option. Try --help.`);
    }
  }
  if (out.help) return out;
  for (const [flag, field] of [
    ["--rpc", "rpc"],
    ["--launcher", "launcher"],
    ["--access", "access"],
    ["--plan", "plan"],
  ])
    if (out[field] === null) throw new UsageError(`${flag} is required.`);
  out.cursor ??= `./seal-keeper-${out.plan.slice(2, 14)}.json`;
  return out;
}

/**
 * The paying key, from SEAL_KEEPER_KEY or the file named by SEAL_KEEPER_KEY_FILE. `{ key, address }`, or null when none
 * is given. Errors say which setting is wrong and never carry the text of the key.
 */
export function loadKey(env, readText = (file) => readFileSync(file, "utf8")) {
  const direct = env.SEAL_KEEPER_KEY?.trim();
  const file = env.SEAL_KEEPER_KEY_FILE?.trim();
  if (direct && file)
    throw new UsageError(
      "Give the key once: SEAL_KEEPER_KEY or SEAL_KEEPER_KEY_FILE, not both.",
    );
  if (!direct && !file) return null;
  let text = direct;
  if (!text) {
    try {
      text = readText(file);
    } catch {
      throw new UsageError(
        "SEAL_KEEPER_KEY_FILE names a file that cannot be read.",
      );
    }
  }
  let key;
  try {
    key = keyFromHex(text);
  } catch (error) {
    throw new UsageError(
      `${direct ? "SEAL_KEEPER_KEY" : "The key file"}: ${error.message}`,
    );
  }
  return { key, address: addressOfKey(key) };
}

// --- The cursor file -----------------------------------------------------------------------------------------------

/** What the cursor file holds. */
export function emptyCursor({ chainId, access, plan, shares, fromBlock }) {
  return {
    version: 1,
    chainId,
    access,
    plan,
    shares,
    /** The next block of the transfer log to read. */
    nextBlock: fromBlock,
    /** True when the last scan read all the way to the chain's head: the next run then reads a few blocks again. */
    reachedHead: false,
    /** Everyone who received Shares and may still hold some (lower case). */
    candidates: [],
    /** Batches that did not finish: tried again by the next run (`RetryRecord`s). */
    retries: [],
    /** What finished runs did in the current period (`RunRecord`), or null. */
    runs: null,
  };
}

/** The cursor at `file`, or null when there is none. A file that is there but is not a cursor is an error, never ignored. */
export function loadCursor(file, read = readFileSync, exists = existsSync) {
  if (!exists(file)) return null;
  let cursor;
  try {
    cursor = JSON.parse(read(file, "utf8"));
  } catch {
    throw new UsageError(
      `${file} is not a readable cursor file. Move it away to start over; nothing was changed.`,
    );
  }
  const ok =
    cursor?.version === 1 &&
    Number.isSafeInteger(cursor.chainId) &&
    ADDRESS.test(cursor.access ?? "") &&
    /^0x[0-9a-f]{64}$/.test(cursor.plan ?? "") &&
    ADDRESS.test(cursor.shares ?? "") &&
    Number.isSafeInteger(cursor.nextBlock) &&
    cursor.nextBlock >= 0 &&
    (cursor.reachedHead === undefined ||
      typeof cursor.reachedHead === "boolean") &&
    Array.isArray(cursor.candidates) &&
    cursor.candidates.every((a) => ADDRESS.test(a)) &&
    Array.isArray(cursor.retries);
  if (!ok)
    throw new UsageError(
      `${file} is not a cursor file this keeper wrote. Move it away to start over; nothing was changed.`,
    );
  return cursor;
}

/** The cursor must be for this plan on this chain and adapter: another's place is never reused. */
export function checkCursorFits(
  cursor,
  { chainId, access, plan, shares },
  file,
) {
  if (
    cursor.chainId !== chainId ||
    cursor.access !== access ||
    cursor.plan !== plan ||
    cursor.shares !== shares
  )
    throw new UsageError(
      `${file} belongs to another plan, adapter or chain. Give this run its own --cursor file.`,
    );
}

/**
 * Where this run's scan starts, or a refusal. The scan never starts past the block after the head: a start beyond it
 * means the cursor (or `--from-block`) was written against a different chain, a reset one, or a node that is further on
 * than this one, and reading from there would skip every transfer in between yet look finished. After a run that reached
 * the head, the scan steps back `overlap` blocks, because the newest blocks may have been replaced since: reading a
 * block twice only adds names to a set.
 */
export function scanStart(cursor, head, overlap, { resumed }) {
  if (cursor.nextBlock > head + 1)
    throw new UsageError(
      resumed
        ? `The cursor file says the next block to read is ${cursor.nextBlock}, but this node's chain is only at block ${head}. Either the node is behind (wait for it and run again) or the chain was reset (move the cursor file away to start over). Nothing was read or written.`
        : `--from-block ${cursor.nextBlock} is past the end of the chain (block ${head}). Nothing was read or written.`,
    );
  if (resumed && cursor.reachedHead === true)
    return Math.max(0, cursor.nextBlock - overlap);
  return cursor.nextBlock;
}

/**
 * Who to give the plan: the people who hold at least `wanted` Shares and are not already written down. The names to retry
 * come first, so a cut never takes them. Everyone filtered out here is one fewer name against the plan's input limit, so
 * a list longer than the limit is covered over several runs: each run writes people, and the next one starts without them.
 */
export function planHolders({
  addresses,
  balances,
  wanted,
  written,
  wroteEarlier,
  first = [],
}) {
  const firstSet = new Set(first);
  const order = [
    ...addresses.filter((a) => firstSet.has(a)),
    ...addresses.filter((a) => !firstSet.has(a)),
  ];
  const balanceOf = new Map(addresses.map((a, i) => [a, balances[i]]));
  return order
    .filter((address) => balanceOf.get(address) >= wanted)
    .filter((address) => !written.has(address))
    .map((address) => ({
      address,
      balance: balanceOf.get(address),
      wroteEarlier: wroteEarlier.has(address),
    }));
}

/** Write the cursor so a crash never leaves half a file: a temporary file, then a rename. */
export function saveCursor(
  file,
  cursor,
  { write = writeFileSync, rename = renameSync } = {},
) {
  const tmp = `${file}.tmp`;
  write(tmp, `${JSON.stringify(cursor)}\n`, { mode: 0o600 });
  rename(tmp, file);
}

// --- The scan -------------------------------------------------------------------------------------------------------

/** Most refusals in a row for one range before the error is told (a page halves each time, so this is never near). */
const MAX_FAILURES = 80;

/**
 * Read the Transfer log of `shares` from `fromBlock` to `toBlock` in pages and add every receiver to `candidates` (a
 * Set of lower-case addresses). Bounded three ways: a page covers at most `pageBlocks` blocks (halved when the node
 * refuses, down to one block), at most `maxPages` pages are read in one call, and the set may hold at most
 * `maxHolders` names (`prune`, when given, is asked once to make room before it is an error).
 *
 * `fromBlock` may be at most one past `toBlock` (nothing new to read); beyond that it throws, because "read nothing" must
 * never look like "read everything".
 *
 * Returns where to resume (`nextBlock`: the first block not yet read) and whether the head was reached. `onPage(next)` is
 * called after each page so the caller can keep its place.
 */
export async function scanTransfers({
  rpc,
  shares,
  fromBlock,
  toBlock,
  pageBlocks,
  maxPages,
  maxHolders,
  candidates,
  prune = null,
  onPage = async () => {},
}) {
  if (fromBlock > toBlock + 1)
    throw new Error(
      `The scan was asked to start at block ${fromBlock}, past the end of the chain (block ${toBlock}).`,
    );
  let next = fromBlock;
  let pages = 0;
  let logs = 0;
  let size = Math.max(1, pageBlocks);
  let failures = 0;
  while (next <= toBlock && pages < maxPages) {
    const last = Math.min(next + size - 1, toBlock);
    let found;
    try {
      found = await rpc("eth_getLogs", [
        {
          address: shares,
          topics: [TRANSFER_TOPIC],
          fromBlock: `0x${next.toString(16)}`,
          toBlock: `0x${last.toString(16)}`,
        },
      ]);
    } catch (error) {
      failures += 1;
      if (error instanceof RpcError && size > 1 && failures < MAX_FAILURES) {
        size = Math.max(1, Math.floor(size / 2));
        continue;
      }
      throw error;
    }
    failures = 0;
    if (!Array.isArray(found))
      throw new Error("The node's answer to the transfer log was not a list.");
    for (const log of found) {
      const topic = log?.topics?.[2];
      if (typeof topic !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(topic))
        throw new Error("A transfer log carried no receiver.");
      const to = `0x${topic.slice(26)}`.toLowerCase();
      if (to !== ZERO) candidates.add(to);
      logs += 1;
    }
    if (candidates.size > maxHolders && prune) await prune();
    if (candidates.size > maxHolders)
      throw new Error(
        `More than ${maxHolders} people have held this plan's Shares. Raise --max-holders on purpose, knowing the cursor file and the reads grow with it.`,
      );
    pages += 1;
    next = last + 1;
    await onPage(next);
  }
  return { nextBlock: next, reachedHead: next > toBlock, pages, logs };
}

/** Run `fn` over `items` with at most `limit` in flight; results in order. The first failure stops the rest. */
export async function mapPool(items, limit, fn) {
  const results = new Array(items.length);
  let at = 0;
  let failed = null;
  const worker = async () => {
    while (failed === null && at < items.length) {
      const i = at;
      at += 1;
      try {
        results[i] = await fn(items[i], i);
      } catch (error) {
        failed ??= { error };
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  if (failed) throw failed.error;
  return results;
}
