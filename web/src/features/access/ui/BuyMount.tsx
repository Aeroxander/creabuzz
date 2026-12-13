/**
 * The Buy button of a locked post and the sheet it opens (docs/next-version/ACCESS-AND-PAYMENTS.md 4.2). It lives in the lock
 * note of the player, so a locked post asks for money in the place it says it is locked, never on a page of its own. The wallet
 * gate speaks first (connect, switch network); once the person can send, one button says what it costs, and pressing it opens
 * the sheet. This whole file is loaded on first use (`PrivateNote` imports it lazily), so a page that never sells never loads it.
 */

import { readDollar } from "@creaton/core/storage/access-read.ts";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { potRead } from "@/features/pot/lib/pot-read";
import { PotGate } from "@/features/pot/ui/PotGate";
import {
  pressable,
  useFocusAfterRetry,
  useReadRetry,
} from "@/features/pot/use-read-retry";
import { Button } from "@/shared/ui/button";

import { soldNetwork } from "../lib/access-network";
import * as words from "../lib/buy-words";
import type { LockPlace } from "../lib/sold-wire";
import { BuySheet, type BuyFor } from "./BuySheet";

/** The place that keeps the lock could not be reached: the query fails with this, so the block says so and offers Try again. */
class LockUnreachableRead extends Error {
  constructor() {
    super("the place that keeps the lock could not be reached");
    this.name = "LockUnreachableRead";
  }
}

function BuyEntry({
  chainId,
  sales,
  target,
  tail,
  place,
  price,
  address,
  wallet,
  onPaid,
}: {
  chainId: number;
  sales: string;
  target: BuyFor;
  /** The raw number the post's key is asked for: the lock of this content is looked for under it. */
  tail: number;
  /** Where the post's files are and the hash of its list: the lock is looked for there when the library has none. */
  place: LockPlace | null;
  price: bigint | null;
  address: string;
  wallet: import("@creaton/core/pot/send/wallet-types.ts").MoneyWallet;
  onPaid: () => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  /** The note that says no lock was found: it takes focus when a Try again ends there, and the button it replaced is gone. */
  const note = useRef<HTMLParagraphElement>(null);
  // The one dollar the contract counts in, read from the contract itself.
  const dollarKey = ["access", "dollar", sales];
  const dollar = useQuery({
    queryKey: dollarKey,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    queryFn: () => readDollar(potRead(), { access: sales }),
  });
  // A read that failed says so and offers Try again, never a dead button; once it works, focus goes to the Buy button.
  const retry = useReadRetry(dollar, dollarKey);
  useFocusAfterRetry(retry.error !== null, retry, () => pressable(button));
  // Nobody is offered a purchase whose lock is not on hand: they would pay and never be able to watch (design 4.4).
  // A first-time buyer's device holds no lock: it is found where the creator published it, by the hash the chain holds, and
  // only for the list this post names. A post with no list hash gets no place and so no Buy beyond what the library holds.
  const lockKey = [
    "access",
    "lock",
    sales,
    target.plan,
    tail,
    address.toLowerCase(),
    place?.host ?? "",
    place?.list ?? "",
  ];
  const lock = useQuery({
    queryKey: lockKey,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const held = await (await import("../lib/sold-wire")).holdsLock(
        address,
        target.plan,
        tail,
        place ?? undefined,
      );
      // Not reaching the place is not "no lock": it is a read that failed, and says so with Try again.
      if (held === "unreachable") throw new LockUnreachableRead();
      return held === "yes";
    },
  });
  const lockRetry = useReadRetry(lock, lockKey);
  // Focus goes to the Buy button, or to the note when the retry ended in "no lock" (there is no button then).
  useFocusAfterRetry(
    lockRetry.error !== null,
    lockRetry,
    () => pressable(button) ?? note.current,
  );
  if (lockRetry.error !== null)
    return (
      <div
        className="flex flex-col items-center gap-2"
        data-testid="post-video-lock-unreachable"
        role="alert"
      >
        <p className="max-w-xs text-sm">{words.LOCK_UNREACHABLE_NOTE}</p>
        <Button
          disabled={lock.isFetching}
          onClick={lockRetry.retry}
          type="button"
          variant="outline"
        >
          {words.KEY_TRY_AGAIN}
        </Button>
      </div>
    );
  if (lock.isSuccess && !lock.data)
    return (
      <p
        className="max-w-xs text-sm outline-none"
        data-testid="post-video-no-lock"
        ref={note}
        role="status"
        tabIndex={-1}
      >
        {words.NO_LOCK_NOTE}
      </p>
    );
  if (retry.error !== null)
    return (
      <div
        className="flex flex-col items-center gap-2"
        data-testid="post-video-buy-unread"
        role="alert"
      >
        <p className="max-w-xs text-sm">{words.DOLLAR_UNREAD}</p>
        <Button
          disabled={dollar.isFetching}
          onClick={retry.retry}
          type="button"
          variant="outline"
        >
          {words.KEY_TRY_AGAIN}
        </Button>
      </div>
    );
  return (
    <>
      {/* Not `disabled` while the price is read: a disabled button cannot take focus, so a Try again that ends here would
          drop focus to the page. It is dimmed and does nothing until it can be pressed. */}
      <Button
        aria-disabled={!dollar.data || !lock.isSuccess}
        className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
        data-testid="post-video-buy"
        onClick={() => {
          if (dollar.data && lock.isSuccess) setOpen(true);
        }}
        ref={button}
        type="button"
        variant="secondary"
      >
        {price === null ? words.BUY_BUTTON : words.buyButtonWithPrice(price)}
      </Button>
      {dollar.data ? (
        <BuySheet
          chainId={chainId}
          dollar={dollar.data}
          onClose={() => setOpen(false)}
          onPaid={onPaid}
          open={open}
          ready={{ address, wallet }}
          needsKey
          returnFocus={button}
          sales={sales}
          target={target}
        />
      ) : null}
    </>
  );
}

/** The button and the sheet for a locked post of `target`; nothing when the build sells nothing. */
export default function BuyMount({
  target,
  tail,
  place = null,
  price,
  onPaid,
}: {
  target: BuyFor;
  /** The raw number the post's key is asked for (a period, or `0x80000000 + item`). */
  tail: number;
  /** Where the post's files are and the hash of its list; null when it names none (nothing is looked for beyond the library). */
  place?: LockPlace | null;
  /** What the key desk said it costs, when it did. */
  price: bigint | null;
  onPaid: () => void;
}) {
  const network = soldNetwork();
  if (!network) return null;
  return (
    <PotGate chainId={network.chainId} what="watch this">
      {(ready) => (
        <BuyEntry
          address={ready.address}
          chainId={network.chainId}
          onPaid={onPaid}
          place={place}
          price={price}
          sales={network.sales}
          tail={tail}
          target={target}
          wallet={ready.wallet}
        />
      )}
    </PotGate>
  );
}
