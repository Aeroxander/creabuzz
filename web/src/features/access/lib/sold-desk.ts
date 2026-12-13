/**
 * The key desk for what is sold (docs/next-version/ACCESS-AND-PAYMENTS.md 3.5 and 4.2): the desk a player asks for the key of
 * a post, a pass period or a subscription month when the creator sells it. It speaks for the person's own account: it asks the
 * key servers with a signature of the account's wallet, using the lock (sealed header) the person's library holds for that
 * post, and says `needs-purchase`, with the price, when the servers refuse because nothing was bought.
 *
 * Where the very first lock of a post comes from is the `published` source (`lock-source.ts`: the lock file the creator put on
 * the community's server, found by the hash the chain holds for the item and checked against it). With no such source, or when
 * it finds nothing, a post whose lock this device does not hold is answered `no-lock`, whether it is for sale or already owned,
 * so nothing offers a purchase that could never be opened (design 4.4: the Buy button is not shown when the lock is not found,
 * and nobody is charged). A source that could not be reached at all is not "no lock": the answer is `not-answering`, and the
 * Buy button says so and offers Try again. With no account shared with the page the library cannot be looked in, so the chain's
 * own answer stands (`needs-purchase` with its price) and the Buy button looks for the lock itself (`lockOf`) once the person
 * is connected. Nothing about a person is guessed.
 *
 * Alias-free on purpose: `sold-desk.test.mjs` drives it under `node --test`.
 */

import type { ReadCall } from "@creaton/core/pot/pot-reads.ts";
import { isItemNumber, kindOfTail } from "@creaton/core/storage/access-ids.ts";
import { readItem, readItemSale } from "@creaton/core/storage/access-read.ts";
import { readSubscriptionTerms } from "@creaton/core/storage/access-selling-read.ts";
import type {
  KeyAnswer,
  KeyDesk,
  KeyRequest,
} from "@creaton/core/storage/key-desk.ts";
import type {
  SealedKey,
  SealNetwork,
} from "@creaton/core/storage/seal-unlock.ts";
import { SealDesk } from "@creaton/core/storage/seal-unlock.ts";

import {
  type HeaderStorage,
  saveHeader,
  savedHeader,
} from "./header-library.ts";

/**
 * The place a lock is looked for could not be reached (the network, a timeout, a server error): not the same as the lock being
 * absent, which is `null`. A desk that meets it answers "not answering", never "no lock", so a person is not told that a
 * video has no lock only because their connection dropped.
 */
export class LockUnreachable extends Error {
  constructor() {
    super("the place that keeps the lock could not be reached");
    this.name = "LockUnreachable";
  }
}

/** What the sold desk needs from the page: the chain, the wallet and the library. */
export interface SoldDeskOptions {
  /** The chain, the contracts that sell and the key servers. */
  network: SealNetwork;
  /** The sales contract's address (the one `priceOf` and the ownership look read). */
  access: string;
  read: ReadCall;
  /** The account the wallet shares with this page without asking, or null. */
  account: () => Promise<string | null>;
  /** The wallet's signature of a line of text for `address`; missing when the wallet cannot sign (a passkey account). */
  signMessage?: (address: string, message: string) => Promise<string>;
  /** The person's library of locks, by account. */
  headers: (account: string) => HeaderStorage;
  /**
   * Where a lock this device does not hold yet is published (`lock-source.ts`): the lock found there is kept in the library
   * once it has opened the post, so it is never looked for again. Resolves null when there is none, and throws
   * `LockUnreachable` when the place could not be reached.
   */
  published?: (
    plan: string,
    period: number,
    signal?: AbortSignal,
  ) => Promise<SealedKey | null>;
  /** The browser's `fetch`; a test passes its own. */
  fetch?: typeof fetch;
  now?: () => number;
  serverTimeoutMs?: number;
}

/**
 * The price of what is asked for, from the chain: an item's own price, or the monthly price for a month. Null when it is not
 * sold on its own (free, closed, or not offered).
 */
async function priceFrom(
  options: SoldDeskOptions,
  plan: string,
  tail: number,
): Promise<bigint | null> {
  if (kindOfTail(tail) === "item") {
    const number = tail & 0x7fff_ffff;
    if (!isItemNumber(number)) return null;
    const item = await readItem(options.read, {
      access: options.access,
      plan,
      number,
    });
    return item && !item.free && !item.notForSale && item.price > 0n
      ? item.price
      : null;
  }
  const terms = await readSubscriptionTerms(options.read, {
    access: options.access,
    plan,
  });
  return terms.price > 0n ? terms.price : null;
}

/** The key desk of what is sold. Build one for a player; it holds the keys it was given for as long as it lives. */
export class SoldDesk implements KeyDesk {
  /** What the desk was given. */
  readonly options: SoldDeskOptions;
  private inner: {
    account: string;
    desk: SealDesk;
    sealed: Map<string, SealedKey | null>;
  } | null = null;

  constructor(options: SoldDeskOptions) {
    this.options = options;
  }

  /** The desk that speaks for `account`; a new one when the account changed (keys are never shared between accounts). */
  private deskFor(account: string) {
    if (this.inner?.account === account) return this.inner;
    const { options } = this;
    const sealed = new Map<string, SealedKey | null>();
    const signMessage = options.signMessage;
    const desk = new SealDesk({
      network: options.network,
      signer: {
        address: account,
        signMessage: (message) => {
          if (!signMessage)
            return Promise.reject(new Error("this wallet cannot sign text"));
          return signMessage(account, message);
        },
      },
      ...(options.fetch ? { fetch: options.fetch } : {}),
      ...(options.now ? { now: options.now } : {}),
      ...(options.serverTimeoutMs
        ? { serverTimeoutMs: options.serverTimeoutMs }
        : {}),
      sealedKeyFor: async (plan, period) =>
        sealed.get(`${plan}:${period}`) ?? null,
      priceOf: async ({ plan, number, kind }) =>
        priceFrom(
          options,
          plan,
          kind === "item" ? number + 0x8000_0000 : number,
        ),
    });
    this.inner = { account, desk, sealed };
    return this.inner;
  }

  /**
   * The lock of `plan`'s content `period` for `account`: the one in the person's library, else the one found where the
   * creator published it (when the build knows a place), else null. A place that could not be reached is `"unreachable"` (the
   * network failed, which says nothing about whether the lock exists); any other failure of it is the same as no lock.
   */
  async lockOf(
    account: string,
    plan: string,
    period: number,
    signal?: AbortSignal,
  ): Promise<
    { sealed: SealedKey; fromLibrary: boolean } | null | "unreachable"
  > {
    const { options } = this;
    const kept = savedHeader(options.headers(account), plan, period);
    if (kept) return { sealed: kept, fromLibrary: true };
    if (!options.published) return null;
    try {
      const found = await options.published(plan, period, signal);
      return found ? { sealed: found, fromLibrary: false } : null;
    } catch (error) {
      return error instanceof LockUnreachable ? "unreachable" : null;
    }
  }

  /**
   * `needs-purchase` with the price, read from the chain alone, when `request` is an item that has a price and `account` owns
   * nothing of it; null otherwise, and null when the chain cannot be read (the servers then decide, as they always did).
   */
  private async unpaidItem(
    account: string,
    request: KeyRequest,
  ): Promise<KeyAnswer | null> {
    const number = request.period & 0x7fff_ffff;
    if (kindOfTail(request.period) !== "item" || !isItemNumber(number))
      return null;
    const { options } = this;
    try {
      const [sale, price] = await Promise.all([
        readItemSale(options.read, {
          access: options.access,
          plan: request.plan,
          user: account,
          number,
        }),
        priceFrom(options, request.plan, request.period),
      ]);
      return sale.why.reason === "none" && price !== null
        ? { ok: false, reason: "needs-purchase", price }
        : null;
    } catch {
      return null;
    }
  }

  async keyFor(request: KeyRequest): Promise<KeyAnswer> {
    const { options } = this;
    const account = await options.account();
    const found = account
      ? await this.lockOf(account, request.plan, request.period, request.signal)
      : null;
    // The place that keeps the lock could not be reached: the key service is not answering, which is not "no lock".
    if (found === "unreachable") return { ok: false, reason: "not-answering" };
    const lock = found;
    const sealed = lock?.sealed ?? null;
    const fromLibrary = lock?.fromLibrary ?? false;
    if (account && sealed) {
      // A lock found where the creator published it, for a post this person owns nothing of and that has a price: the chain
      // already says "not bought", so the servers are not asked (each would ask the wallet for a signature, for a person who has
      // not been given the chance to buy yet). They are asked once the chain says the person owns it.
      if (!fromLibrary) {
        const unpaid = await this.unpaidItem(account, request);
        if (unpaid) return unpaid;
      }
      const inner = this.deskFor(account);
      inner.sealed.set(`${request.plan}:${request.period}`, sealed);
      const answer = await inner.desk.keyFor(request);
      // Unlocked: the lock is kept in the person's library, so the key can be asked for again from this device alone.
      if (answer.ok && !fromLibrary)
        saveHeader(
          options.headers(account),
          request.plan,
          request.period,
          sealed,
        );
      return answer;
    }
    // No lock on this device and none published: the chain alone says whether this is sold and to this person.
    const kind = kindOfTail(request.period);
    let owned = false;
    if (
      account &&
      kind === "item" &&
      isItemNumber(request.period & 0x7fff_ffff)
    ) {
      const sale = await readItemSale(options.read, {
        access: options.access,
        plan: request.plan,
        user: account,
        number: request.period & 0x7fff_ffff,
      });
      owned = sale.why.reason !== "none";
    }
    const price = await priceFrom(options, request.plan, request.period);
    // A person who is known and holds no lock is never offered a purchase: what they paid for could not be opened.
    if (account && (owned || price !== null))
      return { ok: false, reason: "no-lock" };
    return price === null
      ? { ok: false, reason: "not-held" }
      : { ok: false, reason: "needs-purchase", price };
  }
}
