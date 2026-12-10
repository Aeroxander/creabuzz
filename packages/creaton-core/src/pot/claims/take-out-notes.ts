/**
 * After a Take out lands: which tasks it left money owed on (the book's claims it wrote), read from that transaction's own
 * logs and kept in this browser's history so the "Money you can claim" list finds them without a look back (plan section
 * 5.10). Best effort in every way: it never gates, delays or fails the Take out, and what it finds is read from the
 * network again before anything is shown. A look that could not find the transaction (it stopped at its bound, or the
 * network could not be asked) is kept as unsure on that step (`setNotesUnsure`), so the list never says "nothing to
 * claim" from it and points to the look back instead. Moved from the phone app's `app/src/features/pot/take-out-notes.ts`
 * (now a re-export) so the web app's Take out keeps them too.
 */
import { topicOf } from "../../launchpad/work.ts";
import { signatureOf } from "../abi-codec.ts";
import { TASK_BOOK_ABI } from "../abis.generated.ts";
import { rememberNotes, setNotesUnsure } from "../holding/own-history.ts";
import { type ReadCall, readBookOf } from "../pot-reads.ts";
import type { MoneyWallet } from "../send/wallet-types.ts";

const MINTED = (() => {
  const item = TASK_BOOK_ABI.find(
    (i) => i.type === "event" && i.name === "NoteMinted",
  );
  if (!item) throw new Error("The task book's ABI has no NoteMinted event.");
  return topicOf(signatureOf(item));
})();

/** How many blocks one ask covers: a range every node answers. */
export const TRACK_PIECE = 500;
/**
 * The most asks one look makes, newest first (20,000 blocks): a step that just landed is in the first piece unless the
 * page was slow to hear of it, and a look never runs on without end.
 */
export const TRACK_MAX_PIECES = 40;
const TX = /^0x[0-9a-f]{64}$/;

/** What a look found: the serials, and whether it found the transaction itself (or covered every block there is). */
export interface TrackedNotes {
  serials: bigint[];
  /** False when the look stopped at its bound before it found the transaction: the claims may not all be known. */
  complete: boolean;
}

/**
 * The serials of the tasks the transaction `txHash` wrote claims on for `holder`, in the book `book`: read back from the
 * newest block in pieces of `TRACK_PIECE`, at most `TRACK_MAX_PIECES` of them, stopping at the piece that holds the
 * transaction. Throws when the network cannot be asked.
 */
async function mintedSerials(
  wallet: Pick<MoneyWallet, "blockNumber" | "getLogs">,
  book: string,
  holder: string,
  txHash: string,
): Promise<TrackedNotes> {
  const head = await wallet.blockNumber();
  const holderTopic = `0x${holder.toLowerCase().slice(2).padStart(64, "0")}`;
  const tx = txHash.toLowerCase();
  if (!TX.test(tx)) return { serials: [], complete: false };
  let to = head;
  for (let piece = 0; piece < TRACK_MAX_PIECES && to >= 0; piece += 1) {
    const from = Math.max(0, to - TRACK_PIECE + 1);
    const logs = await wallet.getLogs({
      address: book,
      topics: [MINTED, null, holderTopic],
      from,
      to,
    });
    const serials: bigint[] = [];
    for (const log of logs) {
      if (
        log.address.toLowerCase() !== book.toLowerCase() ||
        log.topics[0]?.toLowerCase() !== MINTED ||
        log.topics.length !== 3 ||
        log.topics[2]?.toLowerCase() !== holderTopic ||
        (log.transactionHash ?? "").toLowerCase() !== tx
      )
        continue;
      serials.push(BigInt(log.topics[1] ?? "0x0"));
    }
    // A transaction lands in one block: the piece that holds its claims holds all of them.
    if (serials.length > 0) return { serials, complete: true };
    to = from - 1;
  }
  return { serials: [], complete: to < 0 };
}

/**
 * Reads the claims a landed Take out wrote and keeps them in the step's history. When the look could not find them, the
 * step is kept as unsure, so the list says one may be missing and offers the look back. Never throws and is never waited
 * on; the answer says what it found, for a caller that wants to know.
 */
export async function trackNotes(
  ready: {
    address: string;
    read: ReadCall;
    /** Where the landed transaction's logs are read: the phone app's wallet, or the web app's pot node. */
    wallet: Pick<MoneyWallet, "blockNumber" | "getLogs">;
  },
  treasury: string,
  txHash: string,
): Promise<TrackedNotes> {
  // Unsure until found, at once (before the first wait): the list never says "nothing to claim" while this look runs.
  setNotesUnsure(ready.address, txHash, true);
  try {
    const book = await readBookOf(ready.read, treasury);
    // No place for tasks: nothing can be owed, so nothing is unsure.
    if (book === null) {
      setNotesUnsure(ready.address, txHash, false);
      return { serials: [], complete: true };
    }
    const found = await mintedSerials(
      ready.wallet,
      book,
      ready.address,
      txHash,
    );
    // Found: kept, and no longer unsure. Not found: it stays unsure, so the list points to the look back.
    if (found.serials.length > 0)
      rememberNotes(ready.address, txHash, found.serials);
    return found;
  } catch {
    // The network could not be asked: it stays unsure, and the look back finds the claims.
    return { serials: [], complete: false };
  }
}
