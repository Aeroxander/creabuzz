// Which operators a posted file is pushed to, and how an operator's answer to a push is read
// (docs/next-version/STORAGE-DELIVERY.md). Pure: the deal, its seats and the announcements are read by the caller.
//
// A file is worth pushing only for a deal that is live and has a free seat. It goes to operators that announced a server
// (one operator per address) big enough for it, that the chain shows holding live stake, and that do not already hold a seat on this deal (they
// have the file). The order is fixed by the file and the operator, so different files spread over different operators
// and the same file always goes to the same ones first. A few more than there are free seats are chosen, so one that
// fails is replaced; the push stops as soon as enough took the file (`receive-push.ts`).

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { dealLive } from "./keep-plan.ts";
import type { PlanDeal } from "./network-reads.ts";
import type { ReceiveAnnouncement } from "./receive-announcement.ts";

const ZERO_ADDRESS = `0x${"0".repeat(40)}`;
/** How many more operators than free seats are chosen, to replace one that fails. */
export const SPARE_TARGETS = 1;
/** The longest wait an operator's "try again in" is believed, in milliseconds. */
export const MAX_RETRY_AFTER_MS = 60_000;

/** Where one file is pushed. */
export interface ReceiveTarget {
  /** The operator's address, lowercase 0x. */
  operator: string;
  /** Its address to push to (`ReceiveAnnouncement.url`). */
  url: string;
}

/** What `chooseReceivers` decided. */
export interface ReceiverChoice {
  /** Where to push, best first: at most `wanted + SPARE_TARGETS`. */
  targets: ReceiveTarget[];
  /** How many operators the deal still needs: its free seats. */
  wanted: number;
  /** In plain words, when nothing is to be pushed or fewer servers than seats could be chosen. */
  note: string | null;
}

/** The part of a file's address on an operator's server that names the deal and the file: `/deals/<id>/<sha256>`. */
export function receivePath(dealId: bigint, file: string): string {
  const hash = file.replace(/^0x/i, "").toLowerCase();
  if (dealId < 0n || !/^[0-9a-f]{64}$/.test(hash))
    throw new Error("A push names a deal and a file's sha256.");
  return `/deals/${dealId}/${hash}`;
}

/** The deal and file a path names, or null when it is anything else (the operator's side of `receivePath`). */
export function parseReceivePath(
  path: string,
): { dealId: bigint; file: string } | null {
  const found = /^\/deals\/(0|[1-9][0-9]{0,30})\/([0-9a-f]{64})$/.exec(path);
  return found
    ? { dealId: BigInt(found[1] as string), file: found[2] as string }
    : null;
}

/** The whole address for pushing deal `dealId`'s file `file` to `target`. */
export function receiveAddress(
  target: ReceiveTarget,
  dealId: bigint,
  file: string,
): string {
  return `${target.url}${receivePath(dealId, file)}`;
}

/** The order in which operators are tried for a file: a hash of the two, so it is the same on every screen. */
function rank(file: string, operator: string): string {
  return bytesToHex(sha256(utf8ToBytes(`${file.toLowerCase()}:${operator}`)));
}

/**
 * Choose where to push the file of one deal.
 *  - `periodNow`: the chain's period now; a deal that is over, closed or stopped gets nothing.
 *  - `staked`: lowercase addresses of operators the chain shows with live stake; one not in it is never chosen (an
 *    unreadable chain gives an empty set, so nothing is pushed on a guess).
 */
export function chooseReceivers(input: {
  announcements: readonly ReceiveAnnouncement[];
  staked: ReadonlySet<string>;
  deal: PlanDeal;
  periodNow: number;
}): ReceiverChoice {
  const { deal, seats } = input.deal;
  const none = (note: string): ReceiverChoice => ({
    targets: [],
    wanted: 0,
    note,
  });
  if (!dealLive(deal, input.deal.stopped, input.periodNow))
    return none("the deal is over, so nothing is sent");
  const wanted = seats.filter(
    (seat) => seat.operator.toLowerCase() === ZERO_ADDRESS,
  ).length;
  if (wanted === 0) return none("every copy is already taken");
  const held = new Set(seats.map((seat) => seat.operator.toLowerCase()));
  const candidates = input.announcements
    .filter(
      (a) =>
        input.staked.has(a.operator) &&
        !held.has(a.operator) &&
        a.maxBytes >= deal.size,
    )
    .sort((a, b) => {
      const [x, y] = [rank(deal.file, a.operator), rank(deal.file, b.operator)];
      return x < y ? -1 : x > y ? 1 : 0;
    });
  // one server is one copy however many operators announce it (an operator can announce any address, another's
  // included): the best ranked keeps it. Addresses are already in their plain form (`checkReceiveUrl`).
  const seen = new Set<string>();
  const distinct = candidates.filter((a) => {
    if (seen.has(a.url)) return false;
    seen.add(a.url);
    return true;
  });
  // a deal has at most MAX_SEATS seats, so this is at most MAX_SEATS + SPARE_TARGETS
  const count = Math.min(distinct.length, wanted + SPARE_TARGETS);
  const targets = distinct
    .slice(0, count)
    .map((a) => ({ operator: a.operator, url: a.url }));
  const note =
    targets.length === 0
      ? "no server is known that could take this file"
      : targets.length < wanted
        ? "fewer servers are known than there are copies to place"
        : null;
  return { targets, wanted, note };
}

/** What one push of the whole file to one server came to. */
export type SendOutcome =
  | { kind: "stored" }
  | { kind: "refused"; reason: string }
  | { kind: "retry"; reason: string; afterMs?: number };

/** `Retry-After` as seconds, in milliseconds and no more than `MAX_RETRY_AFTER_MS`; undefined when it is not plain seconds. */
export function retryAfterMs(
  header: string | null | undefined,
): number | undefined {
  if (
    header === null ||
    header === undefined ||
    !/^\d{1,6}$/.test(header.trim())
  )
    return undefined;
  return Math.min(Number(header.trim()) * 1000, MAX_RETRY_AFTER_MS);
}

/**
 * Read a server's answer to a push. A 2xx means the server checked and kept the file. Busy and passing trouble (a timeout,
 * too many requests, the server's own error) are worth another try; everything else says this server will not take this
 * file now (another file than the deal's, a deal that does not exist, no seat free, too big) and trying again cannot help.
 */
export function classifyReceiveStatus(
  status: number,
  retryAfter?: string | null,
): SendOutcome {
  if (status >= 200 && status < 300) return { kind: "stored" };
  if ([408, 425, 429, 500, 502, 503, 504].includes(status))
    return {
      kind: "retry",
      reason: `the server answered ${status}`,
      afterMs: retryAfterMs(retryAfter),
    };
  const why: Record<number, string> = {
    400: "the server did not accept the file as the deal's",
    404: "the server does not know the deal",
    409: "the server has no seat to take it for",
    411: "the server needs the file's length",
    413: "the file is too big for the server",
    507: "the server has no room for it",
  };
  return {
    kind: "refused",
    reason: why[status] ?? `the server answered ${status}`,
  };
}
