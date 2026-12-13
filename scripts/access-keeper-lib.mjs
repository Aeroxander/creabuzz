// The parts of scripts/access-keeper.mjs that can be tested without a chain: its arguments, its gas key, the cursor file it
// resumes from, the bounded scan of the sales contract's log for who may be subscribed, the plan of what to renew and what
// to claim, and the one rule that decides what each outcome does to the record kept for a subscriber.
// Nothing here prints a key or puts one in an error, and nothing here holds a subscriber's key: a renewal is a call anyone
// may make, paid for by the keeper's own gas key, that pulls what the subscriber already agreed to.
import { existsSync, readFileSync } from "node:fs";

import {
  encodeCall,
  signatureOf,
} from "../packages/creaton-core/src/pot/abi-codec.ts";
import { ask } from "../packages/creaton-core/src/pot/pot-reads.ts";
import { OPERATOR_SET_ABI } from "../packages/creaton-core/src/storage/operator-set-abi.generated.ts";
import { topicOf } from "../packages/creaton-core/src/launchpad/work.ts";
import { ACCESS_SALES_ABI } from "../packages/creaton-core/src/storage/access-sales-abi.generated.ts";
import {
  asBool,
  asSafeInt,
} from "../packages/creaton-core/src/storage/network-reads.ts";
import {
  addressOfKey,
  keyFromHex,
} from "../packages/creaton-core/src/storage/node-tx.ts";
import { planWord } from "../packages/creaton-core/src/storage/seal-checkin.ts";
import {
  isRevert,
  NotEnoughCoin,
  Refused,
  RpcError,
  SendFailed,
} from "./chain-rpc.mjs";
import { UsageError } from "./seal-keeper-lib.mjs";

export {
  mapPool,
  saveCursor,
  scanStart,
  UsageError,
} from "./seal-keeper-lib.mjs";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const LOWER_ADDRESS = /^0x[0-9a-f]{40}$/;
const WORD = /^0x[0-9a-fA-F]{64}$/;

// --- What the contract says -------------------------------------------------------------------------------------------------

/**
 * The codes `AccessSales.renewable` answers with (`RENEW_*`), by name. The contract is the source of truth;
 * `access-keeper-lib.test.mjs` holds this table to the numbers in `AccessSales.sol`.
 */
export const RENEW = {
  ok: 0,
  paused: 1,
  noSubscription: 2,
  notRenewing: 3,
  tooEarly: 4,
  tooLate: 5,
  notOffered: 6,
  priceAboveMax: 7,
  balanceTooLow: 8,
  allowanceTooLow: 9,
  /** The subscriber's own token refused the pull (a frozen address, a stopped token). `renewable` cannot predict it. */
  tokenRefused: 10,
  /** The first day of the round belongs to the operator the list picked, and the caller is not that operator. */
  reserved: 11,
};
/** `AccessSales.TAKEOVER_BEFORE`: the exclusive first day ends this long before the paid time does, in seconds. */
export const TAKEOVER_BEFORE_SECONDS = 2 * 86_400;
/** `AccessSales.RENEW_EARLY`: a renewal is refused earlier than this before the paid time ends, in seconds. */
export const RENEW_EARLY_SECONDS = 3 * 86_400;
/** `AccessSales.RENEW_LATE`: a renewal is refused later than this after the paid time ends (or after an unpause), in seconds. */
export const RENEW_LATE_SECONDS = 7 * 86_400;

/** The error each refusal of `renew` is called, by the code `renewable` gives for the same case. */
export const REFUSAL_CODE = {
  Paused: RENEW.paused,
  NoSubscription: RENEW.noSubscription,
  NotRenewing: RENEW.notRenewing,
  TooEarly: RENEW.tooEarly,
  TooLate: RENEW.tooLate,
  NotOffered: RENEW.notOffered,
  PriceAboveMax: RENEW.priceAboveMax,
  BalanceTooLow: RENEW.balanceTooLow,
  AllowanceTooLow: RENEW.allowanceTooLow,
  TransferFailed: RENEW.tokenRefused,
  SlotReserved: RENEW.reserved,
};

/** What a refusal of `claim` means: the money stays owed, safe, and adds up. Nothing failed. */
export const CLAIM_WAITS = new Set([
  "BelowPotMinimum",
  "PotHasNoBackers",
  "PotRefused",
  "NothingToClaim",
]);

/**
 * What the keeper does with a subscriber, by the code `renewable` gave:
 *  - `ready`: a renewal would go through now;
 *  - `early`: the window has not opened: look again when it does;
 *  - `paused`: the platform paused sales: look again next run;
 *  - `blocked`: the subscriber's own money, allowance or ceiling stops it, or the creator has the subscription unlisted
 *    for now: nothing is sent, look again next run, and the paid time lapses by itself at the end of the window if it is
 *    not fixed (or, for an unlisted subscription, offered again). Nothing in the log names the people of a plan when its
 *    creator lists it again, so these are never forgotten before the window closes;
 *  - `reserved`: the first day of the round belongs to another operator (code 11): nothing is sent, and they are NOT
 *    forgotten: the keeper looks again when that day ends (two days before the paid time does), when the takeover opens;
 *  - `lapsed`: the window closed;
 *  - `off`: no renewal is wanted (none on, or never subscribed): forget the subscriber (Resumed or Subscribed brings them back).
 */
export function kindOfReason(code) {
  switch (code) {
    case RENEW.ok:
      return "ready";
    case RENEW.tooEarly:
      return "early";
    case RENEW.paused:
      return "paused";
    case RENEW.priceAboveMax:
    case RENEW.balanceTooLow:
    case RENEW.allowanceTooLow:
    // The subscriber's own token refused the pull: theirs to fix, never a failure of the keeper (the contract's view cannot
    // say it before; only a call, or a batch, finds it out, and it is then kept as a record, see `applyOutcome`).
    case RENEW.tokenRefused:
    // Unlisted for now: the price event of a plan names no people, so forgetting them would lose them for good. They are
    // read again each run and let go only when the window closes.
    case RENEW.notOffered:
      return "blocked";
    case RENEW.reserved:
      return "reserved";
    case RENEW.tooLate:
      return "lapsed";
    case RENEW.noSubscription:
    case RENEW.notRenewing:
      return "off";
    default:
      throw new Error(
        "The contract gave a renewal reason this keeper does not know.",
      );
  }
}

/** The words for each reason (what the person running a keeper reads; the codes stay in the structured log). */
export const REASON_WORDS = {
  [RENEW.ok]: "can be renewed now",
  [RENEW.paused]: "sales are paused, so nothing can be renewed yet",
  [RENEW.noSubscription]: "has no subscription",
  [RENEW.notRenewing]: "switched renewal off",
  [RENEW.tooEarly]: "is not yet in the renewal window",
  [RENEW.tooLate]: "was not renewed in time, so the paid time has run out",
  [RENEW.notOffered]:
    "is on a plan whose subscription is not offered right now, so nothing can be renewed yet",
  [RENEW.priceAboveMax]: "agreed to less than the price is now",
  [RENEW.balanceTooLow]: "does not hold enough dollars",
  [RENEW.allowanceTooLow]: "has used up the allowance they gave",
  [RENEW.tokenRefused]:
    "could not be charged because their dollars were refused",
  [RENEW.reserved]:
    "is in the first day of its round, which belongs to another operator",
};

// --- Arguments --------------------------------------------------------------------------------------------------------------

/** Blocks read again at the start of a run that follows a run that reached the head: a block near the head may be replaced. */
export const DEFAULT_OVERLAP_BLOCKS = 64;
export const DEFAULT_PAGE_BLOCKS = 2_000;
export const DEFAULT_MAX_PAGES = 500;
export const DEFAULT_READ_CONCURRENCY = 16;
/** Most subscribers remembered by default; `--max-subscribers` may raise it to `MOST_SUBSCRIBERS`. */
export const DEFAULT_MAX_SUBSCRIBERS = 50_000;
export const MOST_SUBSCRIBERS = 500_000;
/** How many hours before the paid time ends the keeper renews, by default (the window opens at 72). */
export const DEFAULT_RENEW_WITHIN_HOURS = 48;
/** Hours before the paid time ends that a keeper that is not an operator starts acting (the takeover opens at 48; it waits a day more). */
export const DEFAULT_FALLBACK_HOURS = 24;
/** The renewals one `renewMany` call carries by default; the contract takes at most 50 (`MAX_BATCH`). */
export const DEFAULT_BATCH = 20;
export const MOST_BATCH = 50;
export const DEFAULT_MAX_FAILURES = 5;
export const DEFAULT_BACKOFF_BASE = 60;
export const DEFAULT_BACKOFF_MAX = 6 * 3_600;

export const USAGE = `access-keeper: renew subscriptions to the sales contract just before they run out, and send earnings on for creators who asked.

  node scripts/access-keeper.mjs --rpc <url> --access <address> [options]

  --from-block <n>        first block to read the contract's log from (default 0, or where the cursor file left off; the block the
                          contract was deployed in is the right one)
  --cursor <file>         where to keep its place and its notes on each subscriber (default ./access-keeper-<access>.json)
  --plan <64 hex>         look after this plan only (can be given many times; default: every plan on the contract)
  --renew-within <hours>  renew when this many hours or fewer are left of the paid month, 0 to 72 (default ${DEFAULT_RENEW_WITHIN_HOURS}); a month that
                          ran out is renewed as soon as the contract allows, up to 7 days after it
  --operator <address>    the operator address this keeper acts as: with a key it must be that key's address; with --dry-run and no
                          key it is the address the questions are asked as (default: the key's address)
  --fallback-hours <h>    a keeper that is NOT on the operator list waits until this many hours or fewer are left, 0 to 72 (default
                          ${DEFAULT_FALLBACK_HOURS}), so the operators keep the first day and a day of takeover
  --batch <n>             most renewals one call carries when this keeper is an operator, 1 to ${MOST_BATCH} (default ${DEFAULT_BATCH})
  --claim <64 hex>        also send this plan's earnings on (it must be a plan whose creator asked; can be given many times)
  --claim-file <file>     the same, one plan per line (# starts a comment)
  --claim-min <dollars>   send earnings on only when at least this much is owed (default 1.00; the project's pot takes no less); an
                          operator also sends what it earned itself on at this amount
  --max-renewals <n>      most renewals in one run (default 100); the rest wait for the next run
  --max-claims <n>        most earnings sent in one run (default 50)
  --max-subscribers <n>   most subscribers remembered, up to ${MOST_SUBSCRIBERS} (default ${DEFAULT_MAX_SUBSCRIBERS})
  --max-failures <n>      calls that failed for one subscriber before the keeper stops trying until something changes (default ${DEFAULT_MAX_FAILURES})
  --backoff <seconds>     wait after a first failure, doubling after each next one (default ${DEFAULT_BACKOFF_BASE})
  --backoff-max <seconds> longest wait (default ${DEFAULT_BACKOFF_MAX})
  --page-blocks <n>       blocks per read of the log (default ${DEFAULT_PAGE_BLOCKS}; it halves by itself when the node refuses)
  --max-pages <n>         most log pages per run (default ${DEFAULT_MAX_PAGES}); the cursor resumes the rest next run
  --overlap <n>           blocks read again at the start of a run, in case the newest blocks were replaced (default ${DEFAULT_OVERLAP_BLOCKS})
  --read-concurrency <n>  reads at once (default ${DEFAULT_READ_CONCURRENCY})
  --log text|json         one line per decision, as plain words (default) or as JSON lines, on stderr
  --dry-run               read and plan, send nothing, write nothing (needs no key)
  --json                  print the summary as JSON on stdout

On a chain with very short blocks (Robinhood Chain makes about nine a second) a first scan from block 0 cannot finish in one run:
give --from-block <the block the contract was deployed in> (a first run without it is refused when the head is beyond
page-blocks times max-pages), and for a fast chain widen the pages, for example:
  --from-block <deploy block> --page-blocks 20000 --overlap 600
(about 66 seconds of chain; the page size a paid node accepts is not measured). The defaults suit a local node.

How it acts depends on the operator list (the contract's own): a keeper on the list renews its own turns in the first day and
everyone's after it; a keeper not on the list waits until the takeover has had a day; with no list, anyone may act from the start
of the window. Whether a call is allowed is always the contract's own answer for this key.

The key that pays for the calls comes from ACCESS_KEEPER_KEY, or from the file named by ACCESS_KEEPER_KEY_FILE (readable by
you only). It is only for gas: a renewal pulls what the subscriber agreed to into the plan, never into this key. It is never
printed. Without one the keeper refuses to run, unless it is a --dry-run.
Exit codes: 0 done (or nothing to do), 1 something failed or the run was refused, 2 the arguments are wrong.`;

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

const planArg = (value, name) => {
  const bare = String(value ?? "").replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{64}$/.test(bare))
    throw new UsageError(`${name} must be 64 hex characters.`);
  return `0x${bare.toLowerCase()}`;
};

/** `1.00` as 1000000n at 6 places. Null when the text is not a plain decimal. */
export function parseDollars(text, decimals = 6) {
  const m = /^(\d+)(?:\.(\d*))?$/.exec(String(text ?? "").trim());
  if (!m) return null;
  const fraction = m[2] ?? "";
  if (fraction.length > decimals) return null;
  return (
    BigInt(m[1]) * 10n ** BigInt(decimals) +
    BigInt(fraction.padEnd(decimals, "0") || "0")
  );
}

/** The settings from the command line; throws `UsageError` for anything missing or wrong. */
export function parseArgs(argv) {
  const out = {
    rpc: null,
    access: null,
    fromBlock: null,
    cursor: null,
    plans: [],
    renewWithin: DEFAULT_RENEW_WITHIN_HOURS * 3_600,
    operator: null,
    fallbackHours: DEFAULT_FALLBACK_HOURS,
    batch: DEFAULT_BATCH,
    claims: [],
    claimFile: null,
    claimMinText: "1.00",
    maxRenewals: 100,
    maxClaims: 50,
    maxSubscribers: DEFAULT_MAX_SUBSCRIBERS,
    maxFailures: DEFAULT_MAX_FAILURES,
    backoffBase: DEFAULT_BACKOFF_BASE,
    backoffMax: DEFAULT_BACKOFF_MAX,
    pageBlocks: DEFAULT_PAGE_BLOCKS,
    maxPages: DEFAULT_MAX_PAGES,
    overlap: DEFAULT_OVERLAP_BLOCKS,
    readConcurrency: DEFAULT_READ_CONCURRENCY,
    log: "text",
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
      case "--access":
        out.access = addressArg(value, "--access");
        break;
      case "--from-block":
        out.fromBlock = WHOLE(value, "--from-block");
        break;
      case "--cursor":
        out.cursor = value;
        break;
      case "--plan":
        out.plans.push(planArg(value, "--plan"));
        break;
      case "--renew-within":
        out.renewWithin = WHOLE(value, "--renew-within", { max: 72 }) * 3_600;
        break;
      case "--operator":
        out.operator = addressArg(value, "--operator");
        break;
      case "--fallback-hours":
        out.fallbackHours = WHOLE(value, "--fallback-hours", { max: 72 });
        break;
      case "--batch":
        out.batch = WHOLE(value, "--batch", { min: 1, max: MOST_BATCH });
        break;
      case "--claim":
        out.claims.push(planArg(value, "--claim"));
        break;
      case "--claim-file":
        out.claimFile = value;
        break;
      case "--claim-min":
        if (parseDollars(value) === null)
          throw new UsageError(
            "--claim-min must be an amount of dollars such as 1.00 (at most 6 places).",
          );
        out.claimMinText = value;
        break;
      case "--max-renewals":
        out.maxRenewals = WHOLE(value, "--max-renewals", {
          min: 1,
          max: 100_000,
        });
        break;
      case "--max-claims":
        out.maxClaims = WHOLE(value, "--max-claims", { min: 1, max: 10_000 });
        break;
      case "--max-subscribers":
        out.maxSubscribers = WHOLE(value, "--max-subscribers", {
          min: 1,
          max: MOST_SUBSCRIBERS,
        });
        break;
      case "--max-failures":
        out.maxFailures = WHOLE(value, "--max-failures", { min: 1, max: 100 });
        break;
      case "--backoff":
        out.backoffBase = WHOLE(value, "--backoff", { min: 1, max: 86_400 });
        break;
      case "--backoff-max":
        out.backoffMax = WHOLE(value, "--backoff-max", {
          min: 1,
          max: 604_800,
        });
        break;
      case "--page-blocks":
        out.pageBlocks = WHOLE(value, "--page-blocks", { min: 1 });
        break;
      case "--max-pages":
        out.maxPages = WHOLE(value, "--max-pages", { min: 1 });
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
      case "--log":
        if (value !== "text" && value !== "json")
          throw new UsageError("--log must be text or json.");
        out.log = value;
        break;
      default:
        throw new UsageError(`${arg} is not an option. Try --help.`);
    }
  }
  if (out.help) return out;
  for (const [flag, field] of [
    ["--rpc", "rpc"],
    ["--access", "access"],
  ])
    if (out[field] === null) throw new UsageError(`${flag} is required.`);
  if (out.backoffMax < out.backoffBase)
    throw new UsageError("--backoff-max must not be shorter than --backoff.");
  out.plans = [...new Set(out.plans)].sort();
  out.cursor ??= `./access-keeper-${out.access.slice(2, 14)}.json`;
  return out;
}

/**
 * The plans in a `--claim-file` text: one 64-hex plan per line, `#` starts a comment, blank lines are skipped. A line that
 * is not a plan is an error naming its number (a creator's request is never half read).
 */
export function parseClaimFile(text, name = "the claim file") {
  const plans = [];
  for (const [i, raw] of String(text).split(/\r?\n/).entries()) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    plans.push(planArg(line, `${name}, line ${i + 1}`));
  }
  return plans;
}

/** The plans whose creators asked for their earnings to be sent on: `--claim` and `--claim-file` together, once each. */
export function claimPlans(
  config,
  readText = (file) => readFileSync(file, "utf8"),
) {
  const fromFile = [];
  if (config.claimFile) {
    let text;
    try {
      text = readText(config.claimFile);
    } catch {
      throw new UsageError("--claim-file names a file that cannot be read.");
    }
    fromFile.push(...parseClaimFile(text, config.claimFile));
  }
  return [...new Set([...config.claims, ...fromFile])].sort();
}

/**
 * The paying key, from ACCESS_KEEPER_KEY or the file named by ACCESS_KEEPER_KEY_FILE. `{ key, address }`, or null when none
 * is given. Errors say which setting is wrong and never carry the text of the key.
 */
export function loadKey(env, readText = (file) => readFileSync(file, "utf8")) {
  const direct = env.ACCESS_KEEPER_KEY?.trim();
  const file = env.ACCESS_KEEPER_KEY_FILE?.trim();
  if (direct && file)
    throw new UsageError(
      "Give the key once: ACCESS_KEEPER_KEY or ACCESS_KEEPER_KEY_FILE, not both.",
    );
  if (!direct && !file) return null;
  let text = direct;
  if (!text) {
    try {
      text = readText(file);
    } catch {
      throw new UsageError(
        "ACCESS_KEEPER_KEY_FILE names a file that cannot be read.",
      );
    }
  }
  let key;
  try {
    key = keyFromHex(text);
  } catch (error) {
    throw new UsageError(
      `${direct ? "ACCESS_KEEPER_KEY" : "The key file"}: ${error.message}`,
    );
  }
  return { key, address: addressOfKey(key) };
}

// --- The cursor file --------------------------------------------------------------------------------------------------------

/**
 * What the cursor file holds. `subs` is every subscriber the log named and the keeper still cares about (`SubRecord`s by
 * `plan:subscriber`), `claims` what went wrong when sending a plan's earnings on (`ClaimRecord`s by plan).
 */
export function emptyCursor({ chainId, access, plans, fromBlock }) {
  return {
    version: 1,
    chainId,
    access,
    plans,
    /** The next block of the contract's log to read. */
    nextBlock: fromBlock,
    /** True when the last scan read all the way to the chain's head: the next run then reads a few blocks again. */
    reachedHead: false,
    subs: {},
    claims: {},
    /** What went wrong sending this keeper's own earnings on, by its lower-case paying address (`ClaimRecord`s). */
    earnedClaims: {},
    /** The mode (`operator`, `fallback`, `open`) the `checkAt` times were worked out under (null: none yet). See `adoptMode`. */
    mode: null,
  };
}

/** The modes a cursor may name. */
const MODES = ["operator", "fallback", "open"];

/**
 * Make the cursor's look-again times belong to `mode`. Every `checkAt` is worked out with the window of the mode of the run that
 * read the subscriber (72 hours for an operator, less for the others), so one worked out under another mode would hide a
 * subscriber from a keeper whose window is longer, for a whole cycle (an operator added to the list would miss its first day).
 * When the stored mode is not `mode`, every `checkAt` goes back to 0 (read them all next) and the mode is stored. What went
 * wrong before is kept. Returns how many records were reset.
 */
export function adoptMode(cursor, mode) {
  if (cursor.mode === mode) return 0;
  let reset = 0;
  for (const entry of Object.values(cursor.subs)) {
    if (entry.checkAt !== 0) reset += 1;
    entry.checkAt = 0;
  }
  cursor.mode = mode;
  return reset;
}

/** A new record for a subscriber the log named: nothing is known about them yet, so the next run reads them. */
export function newSub(plan, subscriber) {
  return {
    plan,
    subscriber,
    /** The end of the paid time the last read saw (0: not read yet). */
    paidUntil: 0,
    /** Nothing is read for this subscriber before this chain time (0: read them now). */
    checkAt: 0,
    /** Calls for this paid time that failed since the last good one. */
    failures: 0,
    /** No call is tried for this subscriber before this chain time. */
    retryAt: 0,
    /** The paid-until the keeper gave up on (0: none): no call is tried for that paid time again. */
    gaveUp: 0,
    /** The last thing that happened, in words. */
    last: "",
  };
}

/** The key of a subscriber's record. */
export const subKey = (plan, subscriber) => `${plan}:${subscriber}`;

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
  const isSub = (key, s) =>
    s &&
    typeof s === "object" &&
    WORD.test(s.plan ?? "") &&
    ADDRESS.test(s.subscriber ?? "") &&
    key === subKey(s.plan, s.subscriber) &&
    ["paidUntil", "checkAt", "failures", "retryAt", "gaveUp"].every(
      (f) => Number.isSafeInteger(s[f]) && s[f] >= 0,
    ) &&
    typeof s.last === "string";
  const isClaimRecord = (c) =>
    c &&
    typeof c === "object" &&
    Number.isSafeInteger(c.failures) &&
    Number.isSafeInteger(c.retryAt) &&
    typeof c.gaveUpOwed === "string" &&
    typeof c.last === "string";
  const isClaim = (plan, c) => WORD.test(plan) && isClaimRecord(c);
  // Keyed by the lower-case paying address, never mixed into `claims` (whose keys must be plans).
  const isEarnedClaim = (who, c) => LOWER_ADDRESS.test(who) && isClaimRecord(c);
  const ok =
    cursor?.version === 1 &&
    Number.isSafeInteger(cursor.chainId) &&
    ADDRESS.test(cursor.access ?? "") &&
    Array.isArray(cursor.plans) &&
    cursor.plans.every((p) => WORD.test(p)) &&
    Number.isSafeInteger(cursor.nextBlock) &&
    cursor.nextBlock >= 0 &&
    typeof cursor.reachedHead === "boolean" &&
    // A file written before the mode was kept has none: it loads as null, and the first run resets every look-again time.
    (cursor.mode === undefined ||
      cursor.mode === null ||
      MODES.includes(cursor.mode)) &&
    cursor.subs &&
    typeof cursor.subs === "object" &&
    Object.entries(cursor.subs).every(([k, s]) => isSub(k, s)) &&
    cursor.claims &&
    typeof cursor.claims === "object" &&
    Object.entries(cursor.claims).every(([k, c]) => isClaim(k, c)) &&
    // A file written before operators existed has no `earnedClaims`: it loads as none (the cursor version stays 1).
    (cursor.earnedClaims === undefined ||
      (cursor.earnedClaims &&
        typeof cursor.earnedClaims === "object" &&
        !Array.isArray(cursor.earnedClaims) &&
        Object.entries(cursor.earnedClaims).every(([k, c]) =>
          isEarnedClaim(k, c),
        )));
  if (!ok)
    throw new UsageError(
      `${file} is not a cursor file this keeper wrote. Move it away to start over; nothing was changed.`,
    );
  cursor.earnedClaims ??= {};
  cursor.mode ??= null;
  return cursor;
}

/** The cursor must be for this contract on this chain with these plans: another's place is never reused. */
export function checkCursorFits(cursor, { chainId, access, plans }, file) {
  if (
    cursor.chainId !== chainId ||
    cursor.access !== access ||
    JSON.stringify(cursor.plans) !== JSON.stringify(plans)
  )
    throw new UsageError(
      `${file} belongs to another contract, chain or list of plans. Give this run its own --cursor file.`,
    );
}

// --- The scan ---------------------------------------------------------------------------------------------------------------

const eventItem = (name) => {
  const item = ACCESS_SALES_ABI.find(
    (i) => i.type === "event" && i.name === name,
  );
  if (!item) throw new Error(`The sales contract's ABI has no ${name} event.`);
  return item;
};

/**
 * The events that can start or restart a subscriber's paid time or renewal: `Subscribed` (a sign-up), `Renewed` (someone
 * renewed: the date moved), `Gifted` (months were paid for the second address), `Resumed` (renewal switched back on) and
 * `MaxPriceSet` (a ceiling that was too low was raised). Every one has the plan first and the subscriber second.
 */
export const SUBSCRIBER_EVENTS = [
  "Subscribed",
  "Renewed",
  "Gifted",
  "Resumed",
  "MaxPriceSet",
];
/** The topic of each, by name. */
export const TOPICS = Object.fromEntries(
  SUBSCRIBER_EVENTS.map((name) => [
    name,
    topicOf(signatureOf(eventItem(name))),
  ]),
);
const WANTED_TOPICS = new Set(Object.values(TOPICS));

/**
 * Note one log of the sales contract: add the person it names to `subs` (a plain object of `SubRecord`s) or, when they are
 * already there, ask for them to be read again next run (`checkAt` 0; what went wrong before is kept). Returns `added`,
 * `known` or `skipped` (not a plan this keeper looks after, or not one of its events). A log of the right event with the
 * wrong shape throws: it is never read as something else.
 */
export function noteLog(
  subs,
  log,
  { plans = null, maxSubscribers = DEFAULT_MAX_SUBSCRIBERS } = {},
) {
  const topics = log?.topics;
  if (!Array.isArray(topics) || typeof topics[0] !== "string") return "skipped";
  if (!WANTED_TOPICS.has(topics[0].toLowerCase())) return "skipped";
  const [, plan, who] = topics;
  if (
    typeof plan !== "string" ||
    !WORD.test(plan) ||
    typeof who !== "string" ||
    !WORD.test(who)
  )
    throw new Error(
      "A log of the sales contract carried no plan or subscriber.",
    );
  const subscriber = `0x${who.slice(26)}`.toLowerCase();
  const planKey = plan.toLowerCase();
  if (plans && plans.length > 0 && !plans.includes(planKey)) return "skipped";
  const key = subKey(planKey, subscriber);
  const known = subs[key];
  if (known) {
    known.checkAt = 0;
    return "known";
  }
  if (Object.keys(subs).length >= maxSubscribers)
    throw new Error(
      `More than ${maxSubscribers} subscribers are remembered. Raise --max-subscribers on purpose, knowing the cursor file and the reads grow with it, or give each keeper its own plans with --plan.`,
    );
  subs[key] = newSub(planKey, subscriber);
  return "added";
}

/** Most refusals in a row for one range before the error is told (a page halves each time, so this is never near). */
const MAX_FAILURES = 80;

/**
 * Read the log of `access` from `fromBlock` to `toBlock` in pages and call `onLog` for each log of a subscriber event.
 * Bounded two ways: a page covers at most `pageBlocks` blocks (halved when the node refuses, down to one block), and at
 * most `maxPages` pages are read in one call. `fromBlock` may be at most one past `toBlock` (nothing new to read); beyond
 * that it throws, because "read nothing" must never look like "read everything".
 *
 * Returns where to resume (`nextBlock`: the first block not yet read) and whether the head was reached. `onPage(next)` is
 * called after each page so the caller can keep its place. `topics` are the event topics to read (default: the subscriber events).
 */
export async function scanLogs({
  rpc,
  access,
  fromBlock,
  toBlock,
  pageBlocks,
  maxPages,
  onLog,
  onPage = async () => {},
  topics = Object.values(TOPICS),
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
          address: access,
          topics: [topics],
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
      throw new Error("The node's answer to the log was not a list.");
    for (const log of found) {
      onLog(log);
      logs += 1;
    }
    pages += 1;
    next = last + 1;
    await onPage(next);
  }
  return { nextBlock: next, reachedHead: next > toBlock, pages, logs };
}

// --- Reading a subscriber ---------------------------------------------------------------------------------------------------

/**
 * `readSubscriber` with both questions put to one block: the number of the newest block is read first and each question names
 * it. Two questions to "the newest block" can fall either side of a block that lands between them (the date from before a
 * renewal, the reason from after it), and a keeper would take that for a month that is not due yet.
 */
export async function readSubscriberAtOneBlock(rpc, input) {
  return readSubscriberAtBlock(rpc, input, await rpc("eth_blockNumber"));
}

/**
 * `readSubscriber` with every question put to `block` (a block number as hex, or a tag). `input.from`, when given, is who the
 * `renewable` question is asked **as**: in an operator's first day the contract answers differently for each caller, so a
 * read without a sender is a stranger's view and a keeper that is an operator would read 11 where it holds the turn.
 */
export async function readSubscriberAtBlock(rpc, input, block) {
  const { from, ...rest } = input;
  return readSubscriber(
    (to, data, sender) =>
      rpc("eth_call", [
        sender ? { from: sender, to, data } : { to, data },
        block,
      ]),
    rest,
    from,
  );
}

/** What the chain says about one subscriber right now: the end of their paid time, whether renewal is on, and whether `renew` would go through. */
export async function readSubscriber(read, { access, plan, subscriber }, from) {
  const [[paidUntil, maxPrice, renewing], [ok, reason]] = await Promise.all([
    ask(read, ACCESS_SALES_ABI, access, "subscriptionOf", [
      planWord(plan),
      subscriber,
    ]),
    ask(
      from ? (to, data) => read(to, data, from) : read,
      ACCESS_SALES_ABI,
      access,
      "renewable",
      [planWord(plan), subscriber],
    ),
  ]);
  const code = asSafeInt(reason, "renewal reason");
  const kind = kindOfReason(code);
  const okNow = asBool(ok);
  if (okNow !== (code === RENEW.ok))
    throw new Error("The contract's two answers about a renewal disagree.");
  return {
    paidUntil: asSafeInt(paidUntil, "paid time"),
    maxPrice,
    renewing: asBool(renewing),
    ok: okNow,
    reason: code,
    kind,
  };
}

/** What a plan's creator side has earned and nobody has claimed yet (`owedOf`), in the dollar's smallest unit. */
export async function readOwed(read, { access, plan }) {
  const [owed] = await ask(read, ACCESS_SALES_ABI, access, "owedOf", [
    planWord(plan),
  ]);
  if (typeof owed !== "bigint") throw new Error("A number was expected.");
  return owed;
}

/** The dollar's decimals (`decimals` of `quote`), a whole number up to 30. */
export async function readDecimals(read, { access }) {
  const [dollar] = await ask(read, ACCESS_SALES_ABI, access, "quote", []);
  const answer = await read(String(dollar), "0x313ce567");
  const n = Number(BigInt(answer));
  if (!Number.isSafeInteger(n) || n > 30)
    throw new Error("The dollar's decimals were not readable.");
  return n;
}

// --- Whether this keeper is an operator ---------------------------------------------------------------------------------------

/** A clean answer of a contract: exactly one 32-byte word, as hex. Anything else (no code, a short or a long answer) is no answer. */
const cleanWord = (answer) =>
  typeof answer === "string" && /^0x[0-9a-fA-F]{64}$/.test(answer)
    ? BigInt(answer)
    : null;

/**
 * One question to the list or the sales contract that may fail the way a hostile or missing contract fails: a revert, no
 * code, or an answer that is not exactly one word. All of those are `null`, "nobody", which is also how the contract reads
 * them (the slot is then open). Only a real revert counts (`isRevert`); a failure of the node itself, a rate limit or a
 * timeout included, passes through so the run stops before it plans anything on a wrong mode.
 */
async function askWord(read, to, data) {
  try {
    return cleanWord(await read(to, data));
  } catch (error) {
    if (isRevert(error)) return null;
    throw error;
  }
}

/**
 * How the operator list treats this keeper, read once per run at one block, from the list's own interface only (`isOperator`
 * and `pick`; `members` is the reference list's extra and is never called, so any conforming list works):
 *  - `operator`: a list exists, the operators' slice is not zero and `isOperator(me)` answers a clean yes;
 *  - `fallback`: a list exists, the slice is not zero, the list is not empty (`pick(0)` answers an address) and `me` is not on it;
 *  - `open`: no list, a slice of zero, an empty list or one that does not answer: the slot is open to everyone, nobody earns.
 * The mode only chooses when the keeper acts. Whether a call is allowed is always the contract's answer for this sender
 * (`renewable` asked as `me`): this never re-implements the slot rule. `read(to, data)` is an `eth_call` at the run's block.
 * `me` is null for a keeper with no address (a stranger's view): it is never `operator`.
 */
export async function readOperatorMode(read, { access, me }) {
  const [set] = await ask(read, ACCESS_SALES_ABI, access, "operators", []);
  const setAddress = String(set).toLowerCase();
  if (!ADDRESS.test(setAddress) || /^0x0{40}$/.test(setAddress))
    return { mode: "open", set: null, renewBps: 0 };
  const [renewBps] = await ask(read, ACCESS_SALES_ABI, access, "carveOf", []);
  if (typeof renewBps !== "bigint" || renewBps === 0n)
    return { mode: "open", set: setAddress, renewBps: 0 };
  const bps = Number(renewBps);
  if (me) {
    const yes = await askWord(
      read,
      setAddress,
      encodeCall(OPERATOR_SET_ABI, "isOperator", [me]),
    );
    if (yes === 1n) return { mode: "operator", set: setAddress, renewBps: bps };
  }
  const first = await askWord(
    read,
    setAddress,
    encodeCall(OPERATOR_SET_ABI, "pick", [0n]),
  );
  // An address is a word below 2^160; anything above it is not an answer the contract would believe either.
  const listed = first !== null && first !== 0n && first >> 160n === 0n;
  return { mode: listed ? "fallback" : "open", set: setAddress, renewBps: bps };
}

/** Seconds before the end of the paid time at which an operator keeper acts: the whole window (the contract says who may). */
export const OPERATOR_RENEW_WITHIN_SECONDS = 72 * 3_600;

/**
 * How many seconds before the paid time ends the keeper acts, by mode:
 *  - `operator`: the whole 72 hours (`--renew-within` is ignored): the contract answers yes only for its own turns in the first
 *    day and for everything after it, and 11 for the rest, which wait;
 *  - `fallback`: the shorter of `--renew-within` and `--fallback-hours`, which leaves the operators the first day and a second day
 *    of takeover (a `--fallback-hours` above 48 reaches the first day and meets 11: it waits, it does not send);
 *  - `open`: `--renew-within`, as before.
 */
export function effectiveRenewWithin(mode, config) {
  if (mode === "operator") return OPERATOR_RENEW_WITHIN_SECONDS;
  if (mode === "fallback")
    return Math.min(config.renewWithin, config.fallbackHours * 3_600);
  return config.renewWithin;
}

/** What each mode says to the person who runs the keeper. */
export const MODE_WORDS = {
  operator:
    "This keeper is on the operator list: it renews its own turns first and everyone's after the first day.",
  fallback:
    "This keeper is not on the operator list: it renews only after the first two days have passed, and earns nothing.",
  open: "No operators are set: anyone may renew from the start of the window.",
};

/**
 * A fresh start (no cursor file) with no `--from-block` on a chain whose head is beyond what one run can read
 * (`pageBlocks * maxPages`) is refused: a scan from block 0 on a chain of nine blocks a second cannot finish in one run and
 * would look like progress for hours. A resumed run never meets this: its cursor file holds the place, whatever flags it is given.
 */
export function checkFreshStart({
  resumed,
  fromBlock,
  head,
  pageBlocks,
  maxPages,
}) {
  if (resumed) return;
  if ((fromBlock ?? 0) === 0 && head > pageBlocks * maxPages)
    throw new UsageError(
      `The chain is at block ${head}, too far to read from block 0 in one run. Give the block the contract was deployed in with --from-block. Nothing was read or written.`,
    );
}

// --- The plan ---------------------------------------------------------------------------------------------------------------

/**
 * The wait after the `failures`th failure in a row: `base` seconds after the first, doubling each time, never more than
 * `max`. Always at least one second, so a failure can never be tried again in the same second it happened.
 */
export function backoffSeconds(failures, base, max) {
  const n = Math.max(1, failures);
  return Math.max(1, Math.min(max, base * 2 ** Math.min(n - 1, 40)));
}

/**
 * Apply what a read found to a subscriber's record (pure but for the record): a new paid-until means everything
 * that went wrong for the old one no longer counts, and the record says when to look again. Returns the record.
 */
export function observe(entry, read, { now, renewWithin }) {
  if (read.paidUntil !== entry.paidUntil) {
    entry.paidUntil = read.paidUntil;
    entry.failures = 0;
    entry.retryAt = 0;
    entry.gaveUp = 0;
  }
  entry.checkAt =
    read.kind === "early" ||
    (read.kind === "ready" && read.paidUntil - now > renewWithin)
      ? Math.max(0, read.paidUntil - renewWithin)
      : read.kind === "reserved"
        ? // the exclusive first day ends, and the takeover opens, this long before the paid time ends
          Math.max(0, read.paidUntil - TAKEOVER_BEFORE_SECONDS)
        : 0;
  return entry;
}

/**
 * Sort the subscribers whose records were just read into what to do (the chain's `now` and the `renewWithin` seconds
 * before the end the keeper renews at):
 *  - `ready`: renew now, the ones whose time ends first at the front, at most `maxRenewals`;
 *  - `deferred`: ready too, but over the cap (next run);
 *  - `notYet`: could renew but the month has more than `renewWithin` left, or the window is not open;
 *  - `blocked`, `paused`: the subscriber's money, allowance or ceiling (or a pause) stops it: nothing is sent;
 *  - `waiting`: a call failed lately and its wait has not run out;
 *  - `gaveUp`: calls failed `maxFailures` times for this paid time; nothing more is sent for it until it changes;
 *  - `reserved`: the first day belongs to another operator (code 11): nothing is sent and they are kept (`checkAt` is the end of
 *    that day); this bucket never reaches `off`, which forgets a subscriber for good and lets paid time lapse;
 *  - `lapsed`, `off`: forget the subscriber (the window closed, or no renewal is wanted: a subscription the creator
 *    unlisted is `blocked`, not `off`, so renewal resumes if it is offered again inside the window).
 * Nothing is sent from here; `reads` is parallel to `entries`.
 */
export function planRenewals({
  entries,
  reads,
  now,
  renewWithin,
  maxRenewals,
}) {
  const plan = {
    ready: [],
    deferred: [],
    notYet: [],
    blocked: [],
    paused: [],
    waiting: [],
    gaveUp: [],
    reserved: [],
    lapsed: [],
    off: [],
  };
  const ready = [];
  for (const [i, entry] of entries.entries()) {
    const read = reads[i];
    const item = { entry, read };
    switch (read.kind) {
      case "ready": {
        if (read.paidUntil - now > renewWithin) plan.notYet.push(item);
        else if (entry.gaveUp !== 0 && entry.gaveUp === read.paidUntil)
          plan.gaveUp.push(item);
        else if (entry.retryAt > now) plan.waiting.push(item);
        else ready.push(item);
        break;
      }
      case "early":
        plan.notYet.push(item);
        break;
      case "blocked":
        plan.blocked.push(item);
        break;
      case "paused":
        plan.paused.push(item);
        break;
      case "reserved":
        plan.reserved.push(item);
        break;
      case "lapsed":
        plan.lapsed.push(item);
        break;
      default:
        plan.off.push(item);
    }
  }
  // The month that ends first goes first: if the cap bites, the ones left are those with the most time.
  ready.sort(
    (a, b) =>
      a.read.paidUntil - b.read.paidUntil ||
      (a.entry.plan + a.entry.subscriber < b.entry.plan + b.entry.subscriber
        ? -1
        : 1),
  );
  plan.ready = ready.slice(0, maxRenewals);
  plan.deferred = ready.slice(maxRenewals);
  return plan;
}

/** The call that renews `subscriber`'s subscription to `plan` (`renew`): anyone may send it. */
export const renewCall = ({ access, plan, subscriber }) => ({
  to: access.toLowerCase(),
  data: encodeCall(ACCESS_SALES_ABI, "renew", [planWord(plan), subscriber]),
  value: "0x0",
});

// --- One renewal ------------------------------------------------------------------------------------------------------------

/**
 * Renew one subscriber, never pulling twice. `seen` is what the plan read; `io.read(entry)` reads the chain again and
 * `io.send(entry)` sends the call (it throws `Refused`, `SendFailed` or `NotEnoughCoin`; anything else is the node's or the
 * network's own error and passes through, never counted against the subscriber).
 *
 * 1. Read again first. If the paid-until is later than the plan saw, someone else renewed (another keeper, or the person
 *    themselves): nothing is sent. This is the "already renewed" read.
 * 2. If the chain no longer says yes, nothing is sent either.
 * 3. After the call, whatever it did, read once more and trust the chain: a paid-until that moved is a renewal (ours if the
 *    call went through, another's if ours was refused or failed), and one that did not is named by the refusal or is a failure.
 *
 * Outcome: `{ outcome, ... }` with `outcome` one of `renewed`, `already-renewed`, `in-flight` (another renewal for them waits in
 * the node's pool: nothing sent), `not-now` (the chain no longer says yes: `kind` and `reason`), `failed` (`why`, and `hash`
 * when a call was sent). The contract itself refuses a second pull inside a cycle
 * (`TooEarly`), so even a keeper that skipped 1 would never charge twice; this keeps it from spending gas and from calling it a failure.
 */
export async function renewOne(entry, seen, io) {
  const before = await io.read(entry);
  if (before.paidUntil > seen.paidUntil)
    return {
      outcome: "already-renewed",
      sent: false,
      paidUntil: before.paidUntil,
      by: "someone else",
    };
  if (before.kind !== "ready")
    return {
      outcome: "not-now",
      sent: false,
      kind: before.kind,
      reason: before.reason,
      paidUntil: before.paidUntil,
    };
  let hash = null;
  let refusal = null;
  let thrown = null;
  try {
    hash = await io.send(entry);
  } catch (error) {
    if (error instanceof NotEnoughCoin) throw error;
    if (error instanceof Refused) refusal = error.refusal ?? "refused";
    else if (!(error instanceof SendFailed)) throw error;
    thrown = error;
    hash = error.hash ?? null;
  }
  const after = await io.read(entry);
  if (after.paidUntil > seen.paidUntil)
    return thrown
      ? {
          outcome: "already-renewed",
          sent: hash !== null,
          hash,
          paidUntil: after.paidUntil,
          by: "someone else",
        }
      : { outcome: "renewed", sent: true, hash, paidUntil: after.paidUntil };
  // The subscriber's own token refused the pull: the contract's view said yes (it cannot know), the call was refused by the
  // token. Nothing was pulled and nothing will change by itself, so it is a record that counts (`applyOutcome`), never a
  // retry on every run for the whole window.
  if (refusal === "TransferFailed" && after.kind === "ready")
    return {
      outcome: "token-refused",
      sent: hash !== null,
      hash,
      paidUntil: after.paidUntil,
      refusal,
    };
  if (refusal !== null && refusal in REFUSAL_CODE) {
    const reason = REFUSAL_CODE[refusal];
    const kind = kindOfReason(reason);
    // The node refused the call but the newest block still says yes: the refusal came from the pool, where another renewal
    // for this person is waiting to be mined (a node tries a call on top of what waits). Nothing is sent; the chain decides
    // next run, and nothing is called a failure.
    if (kind !== "ready" && after.kind === "ready")
      return {
        outcome: "in-flight",
        sent: false,
        paidUntil: after.paidUntil,
        refusal,
      };
    // The chain said no between the plan's read and the call, for a reason that is not the keeper's to fix.
    if (kind !== "ready")
      return {
        outcome: "not-now",
        sent: false,
        kind,
        reason,
        paidUntil: after.paidUntil,
      };
  }
  if (thrown)
    return {
      outcome: "failed",
      sent: hash !== null,
      hash,
      why:
        thrown instanceof SendFailed && thrown.pending
          ? "no receipt came; the call may still land"
          : thrown.message,
    };
  return {
    outcome: "failed",
    sent: true,
    hash,
    why: "The call went through but the paid time did not move.",
  };
}

/**
 * What an outcome does to the subscriber's record, as a plain list for the log (`event`, `level`, `text`) and whether to
 * forget them. A failure counts, waits (`backoffSeconds`) and after `maxFailures` of them stops the keeper trying for that paid
 * time (`gaveUp`); nothing else counts as a failure, least of all the subscriber's own money running out.
 */
export function applyOutcome(
  entry,
  outcome,
  { now, renewWithin, maxFailures, backoffBase, backoffMax },
) {
  switch (outcome.outcome) {
    case "renewed":
    case "already-renewed":
    case "lost-race":
      entry.paidUntil = outcome.paidUntil;
      entry.failures = 0;
      entry.retryAt = 0;
      entry.gaveUp = 0;
      entry.checkAt = Math.max(0, outcome.paidUntil - renewWithin);
      entry.last =
        outcome.outcome === "renewed" ? "renewed" : "renewed by someone else";
      return { forget: false, gaveUp: false };
    case "token-refused": {
      // A refusal that counts, like a failed call, so one frozen subscriber is not sent a paid call on every run for the
      // whole window; it clears when the paid time moves (`observe`).
      entry.failures += 1;
      entry.retryAt =
        now + backoffSeconds(entry.failures, backoffBase, backoffMax);
      entry.last = REASON_WORDS[RENEW.tokenRefused];
      const gaveUp = entry.failures >= maxFailures;
      if (gaveUp) entry.gaveUp = entry.paidUntil;
      return { forget: false, gaveUp, blockedByToken: true };
    }
    case "in-flight":
      entry.checkAt = 0;
      entry.last = "someone else's renewal is waiting to land";
      return { forget: false, gaveUp: false };
    case "not-now": {
      const kind = outcome.kind;
      entry.checkAt =
        kind === "early"
          ? Math.max(0, outcome.paidUntil - renewWithin)
          : kind === "reserved"
            ? Math.max(0, outcome.paidUntil - TAKEOVER_BEFORE_SECONDS)
            : 0;
      entry.last = REASON_WORDS[outcome.reason] ?? kind;
      return { forget: kind === "off" || kind === "lapsed", gaveUp: false };
    }
    default: {
      entry.failures += 1;
      entry.retryAt =
        now + backoffSeconds(entry.failures, backoffBase, backoffMax);
      entry.last = outcome.why;
      const gaveUp = entry.failures >= maxFailures;
      if (gaveUp) entry.gaveUp = entry.paidUntil;
      return { forget: false, gaveUp };
    }
  }
}

// --- A batch of renewals (an operator keeper) --------------------------------------------------------------------------------

/** The topic of the sales contract's `Renewed(plan, subscriber, by, paidUntil, price)` event. */
export const RENEWED_TOPIC = topicOf(signatureOf(eventItem("Renewed")));

/**
 * The renewals a receipt proves, as a Map from `plan:subscriber` to `{ by, paidUntil }`: only logs of **the sales contract**
 * (the emitting address is checked, so another contract's `Renewed`-shaped log is nothing), only the exact topic, and only a log
 * of the right shape (a plan, a subscriber and a sender as topics, the new paid time first in the data); a log of the
 * right topic and the wrong shape throws, it is never read as something else. A repeated item keeps its first log.
 */
export function renewalsInReceipt(receipt, access) {
  const found = new Map();
  for (const log of receipt?.logs ?? []) {
    if (String(log?.address ?? "").toLowerCase() !== access.toLowerCase())
      continue;
    const topics = log.topics;
    if (
      !Array.isArray(topics) ||
      String(topics[0] ?? "").toLowerCase() !== RENEWED_TOPIC
    )
      continue;
    if (
      topics.length !== 4 ||
      !topics.slice(1).every((t) => typeof t === "string" && WORD.test(t)) ||
      typeof log.data !== "string" ||
      !/^0x[0-9a-fA-F]{128}$/.test(log.data)
    )
      throw new Error(
        "A Renewed log of the sales contract had the wrong shape.",
      );
    const key = subKey(
      topics[1].toLowerCase(),
      `0x${topics[2].slice(26)}`.toLowerCase(),
    );
    if (!found.has(key))
      found.set(key, {
        by: `0x${topics[3].slice(26)}`.toLowerCase(),
        paidUntil: Number(BigInt(`0x${log.data.slice(2, 66)}`)),
      });
  }
  return found;
}

/** The call that renews each of `entries` in one transaction (`renewMany`): the keeper that sends it is the operator for every item. */
export const renewManyCall = ({ access, entries }) => ({
  to: access.toLowerCase(),
  data: encodeCall(ACCESS_SALES_ABI, "renewMany", [
    entries.map((e) => [planWord(e.plan), e.subscriber]),
  ]),
  value: "0x0",
});

/**
 * Renew several subscribers in one `renewMany` call and say what happened to each, from what the chain wrote and never
 * from a guess. `items` are `{ entry, seen }` (what the plan read); `me` is the paying address. `io.read(entry)` reads a
 * subscriber again (at the newest block), `io.readAt(entry, blockHex)` at one block, `io.sendMany(entries)` sends the call and
 * returns its hash (it throws like `io.send` of `renewOne`) and `io.receipt(hash)` gives the receipt.
 *
 * 1. Each item is read again first, exactly as `renewOne` does: a paid time that moved is `already-renewed`, a reason that is
 *    not yes is `not-now` (`reserved`, `early`, ...). Only the rest is sent, nothing at all when none is left.
 * 2. A call that reverts or never lands makes every item in it one `failed`.
 * 3. After it, the receipt's **logs** decide, because the per-item codes of `renewMany` are return values a receipt does not
 *    carry and a re-read cannot tell our renewal from a rival's (after either, the paid time has moved): an item with a
 *    `Renewed` by `me` is `renewed` (ours); one whose paid time moved at the receipt's block with no `Renewed` by `me` is
 *    `lost-race` (not ours, not a failure); one that did not move is read again as `me`: a yes means the only refusal the
 *    view cannot predict happened (the subscriber's token refused: `token-refused`, the durable record), and any other reason
 *    classifies as `renewOne` does.
 * Returns one `{ entry, seen, result }` per item, in order. `result.outcome` is one of `renewed`, `already-renewed`,
 * `lost-race`, `not-now`, `token-refused`, `failed`.
 */
export async function renewBatch(items, io, { me, access }) {
  const results = new Array(items.length);
  const toSend = [];
  for (const [i, { entry, seen }] of items.entries()) {
    const before = await io.read(entry);
    if (before.paidUntil > seen.paidUntil)
      results[i] = {
        outcome: "already-renewed",
        sent: false,
        paidUntil: before.paidUntil,
        by: "someone else",
      };
    else if (before.kind !== "ready")
      results[i] = {
        outcome: "not-now",
        sent: false,
        kind: before.kind,
        reason: before.reason,
        paidUntil: before.paidUntil,
      };
    else toSend.push(i);
  }
  const out = () =>
    items.map(({ entry, seen }, i) => ({ entry, seen, result: results[i] }));
  if (toSend.length === 0) return out();
  let hash = null;
  try {
    hash = await io.sendMany(toSend.map((i) => items[i].entry));
  } catch (error) {
    if (error instanceof NotEnoughCoin) throw error;
    if (!(error instanceof Refused) && !(error instanceof SendFailed))
      throw error;
    for (const i of toSend)
      results[i] = {
        outcome: "failed",
        sent: error.hash != null,
        hash: error.hash ?? null,
        why:
          error instanceof SendFailed && error.pending
            ? "no receipt came; the call may still land"
            : error.message,
      };
    return out();
  }
  const receipt = await io.receipt(hash);
  const renewed = renewalsInReceipt(receipt, access);
  const block = receipt.blockNumber;
  for (const i of toSend) {
    const { entry, seen } = items[i];
    const mine = renewed.get(subKey(entry.plan, entry.subscriber));
    if (mine && mine.by === me.toLowerCase()) {
      results[i] = {
        outcome: "renewed",
        sent: true,
        hash,
        paidUntil: mine.paidUntil,
      };
      continue;
    }
    const after = await io.readAt(entry, block);
    if (after.paidUntil > seen.paidUntil) {
      results[i] = {
        outcome: "lost-race",
        sent: true,
        hash,
        paidUntil: after.paidUntil,
        by: mine ? mine.by : "someone else",
      };
    } else if (after.kind === "ready") {
      results[i] = {
        outcome: "token-refused",
        sent: true,
        hash,
        paidUntil: after.paidUntil,
      };
    } else {
      results[i] = {
        outcome: "not-now",
        sent: true,
        hash,
        kind: after.kind,
        reason: after.reason,
        paidUntil: after.paidUntil,
      };
    }
  }
  return out();
}

// --- Earnings ---------------------------------------------------------------------------------------------------------------

/** A record for a plan's earnings that failed to go on. */
export const newClaimRecord = () => ({
  failures: 0,
  retryAt: 0,
  gaveUpOwed: "",
  last: "",
});

/**
 * Which of the plans that asked have enough owed to send on, and which wait. `owed` is a Map of plan to bigint.
 *  - `claim`: at least `minOwed`, not waiting after a failure, not given up on (a plan given up on is tried again when
 *    what is owed has changed), at most `maxClaims`;
 *  - `small`: owed is under `minOwed` (nothing is sent; it adds up);
 *  - `waiting`, `gaveUp`: as for renewals;
 *  - `deferred`: over the cap.
 * The biggest amounts go first.
 */
export function planClaims({ plans, owed, minOwed, records, now, maxClaims }) {
  const out = { claim: [], small: [], waiting: [], gaveUp: [], deferred: [] };
  const due = [];
  for (const plan of plans) {
    const amount = owed.get(plan) ?? 0n;
    const record = records[plan];
    if (amount === 0n || amount < minOwed)
      out.small.push({ plan, owed: amount });
    else if (
      record &&
      record.gaveUpOwed !== "" &&
      record.gaveUpOwed === amount.toString()
    )
      out.gaveUp.push({ plan, owed: amount });
    else if (record && record.retryAt > now && record.gaveUpOwed === "")
      out.waiting.push({ plan, owed: amount });
    else due.push({ plan, owed: amount });
  }
  due.sort((a, b) =>
    a.owed === b.owed ? (a.plan < b.plan ? -1 : 1) : a.owed > b.owed ? -1 : 1,
  );
  out.claim = due.slice(0, maxClaims);
  out.deferred = due.slice(maxClaims);
  return out;
}

/**
 * Send one plan's earnings on. `io.owed(plan)` reads what is owed, `io.send(plan)` makes the call (as for `renewOne`).
 * Outcome: `claimed` (what was owed before and after), `waiting` (the pot cannot take it yet, or someone else already sent it:
 * nothing is lost, `why` is the contract's refusal), `failed`. The read before the call is the plan's own: it is read again
 * so a plan someone else claimed a second ago is not sent and not counted as a failure.
 */
export async function claimOne(plan, io) {
  const before = await io.owed(plan);
  if (before === 0n)
    return { outcome: "waiting", sent: false, owed: 0n, why: "NothingToClaim" };
  let hash = null;
  try {
    hash = await io.send(plan);
  } catch (error) {
    if (error instanceof NotEnoughCoin) throw error;
    if (error instanceof Refused) {
      const name = error.refusal ?? "refused";
      return CLAIM_WAITS.has(name)
        ? { outcome: "waiting", sent: false, owed: before, why: name }
        : { outcome: "failed", sent: false, owed: before, why: error.message };
    }
    if (error instanceof SendFailed) {
      const after = await io.owed(plan);
      return after < before
        ? {
            outcome: "claimed",
            sent: true,
            hash: error.hash,
            owed: before,
            left: after,
          }
        : {
            outcome: "failed",
            sent: error.hash != null,
            hash: error.hash,
            owed: before,
            why: error.pending
              ? "no receipt came; the call may still land"
              : error.message,
          };
    }
    throw error;
  }
  const after = await io.owed(plan);
  return after < before
    ? { outcome: "claimed", sent: true, hash, owed: before, left: after }
    : {
        outcome: "failed",
        sent: true,
        hash,
        owed: before,
        why: "The call went through but what is owed did not go down.",
      };
}

/** What an outcome does to a plan's claim record; returns whether the keeper gave up on it. */
export function applyClaimOutcome(
  records,
  plan,
  outcome,
  { now, maxFailures, backoffBase, backoffMax },
) {
  if (outcome.outcome === "claimed" || outcome.outcome === "waiting") {
    delete records[plan];
    return false;
  }
  const record = records[plan] ?? newClaimRecord();
  record.failures += 1;
  record.retryAt =
    now + backoffSeconds(record.failures, backoffBase, backoffMax);
  record.last = outcome.why;
  const gaveUp = record.failures >= maxFailures;
  if (gaveUp) record.gaveUpOwed = outcome.owed.toString();
  records[plan] = record;
  return gaveUp;
}

/**
 * Whether this operator's own earnings (`earnedOf(me)`) are to be sent on (`claimEarned(me)`): the same rules as a plan's
 * (`planClaims`), for one address. `records` is `cursor.earnedClaims`, keyed by the lower-case paying address. Returns
 * `{ action }`: `claim`, `small` (under the minimum or nothing), `waiting` (a failure's wait), or `gaveUp` (until the amount changes).
 */
export function planEarnedClaim({ me, earned, minOwed, records, now }) {
  const key = me.toLowerCase();
  const plan = planClaims({
    plans: [key],
    owed: new Map([[key, earned]]),
    minOwed,
    records,
    now,
    maxClaims: 1,
  });
  if (plan.claim.length > 0) return { action: "claim", owed: earned };
  if (plan.waiting.length > 0) return { action: "waiting", owed: earned };
  if (plan.gaveUp.length > 0) return { action: "gaveUp", owed: earned };
  return { action: "small", owed: earned };
}

/**
 * Send this operator's earnings on. `io.earned()` reads `earnedOf(me)`, `io.send()` makes the `claimEarned(me)` call (as for
 * `claimOne`: the dollars go to `me`, never to the sender, which is `me`). Same outcomes as `claimOne`: a `NothingToClaim` is
 * a wait, never a failure.
 */
export const claimEarnedOne = (me, io) =>
  claimOne(me.toLowerCase(), {
    owed: () => io.earned(),
    send: () => io.send(),
  });

// --- The log ----------------------------------------------------------------------------------------------------------------

const replacer = (_key, value) =>
  typeof value === "bigint" ? value.toString() : value;

/**
 * The structured log: `log(event, fields, text)` writes one line, plain words (`text`) or a JSON object
 * (`{ at, event, ...fields }`) as `format` says, through `write`. Fields never carry a key: callers pass only what the
 * chain and the plan hold. Returns every line's object so a run can count and a test can read them.
 */
export function makeLog({
  format = "text",
  write = () => {},
  clock = () => new Date().toISOString(),
} = {}) {
  const lines = [];
  const log = (event, fields = {}, text = event) => {
    const line = { at: clock(), event, ...fields };
    lines.push(line);
    write(format === "json" ? JSON.stringify(line, replacer) : text);
  };
  log.lines = lines;
  return log;
}
