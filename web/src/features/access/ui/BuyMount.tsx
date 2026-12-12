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
import { BuySheet, type BuyFor } from "./BuySheet";

function BuyEntry({
  chainId,
  sales,
  target,
  tail,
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
  price: bigint | null;
  address: string;
  wallet: import("@creaton/core/pot/send/wallet-types.ts").MoneyWallet;
  onPaid: () => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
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
  const lock = useQuery({
    queryKey: [
      "access",
      "lock",
      sales,
      target.plan,
      tail,
      address.toLowerCase(),
    ],
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () =>
      (await import("../lib/sold-wire")).holdsLock(address, target.plan, tail),
  });
  if (lock.isSuccess && !lock.data)
    return (
      <p
        className="max-w-xs text-sm"
        data-testid="post-video-no-lock"
        role="status"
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
      <Button
        data-testid="post-video-buy"
        disabled={!dollar.data || !lock.isSuccess}
        onClick={() => setOpen(true)}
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
  price,
  onPaid,
}: {
  target: BuyFor;
  /** The raw number the post's key is asked for (a period, or `0x80000000 + item`). */
  tail: number;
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
