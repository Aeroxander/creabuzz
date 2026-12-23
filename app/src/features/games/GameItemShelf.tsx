import {
  formatEthPrice,
  formatTokenPrice,
  gameItemTokenId,
  isTokenItem,
  itemBalanceCallData,
  itemBuyCalls,
  itemPriceToken,
  itemPriceWei,
  itemStoreAddress,
} from "@creaton/core/play/game-items.ts";
import type { GameItemManifest } from "@creaton/core/project/game-package.ts";
import { useEffect, useState } from "react";
import { track } from "../../lib/analytics";
import { useRequireAccount } from "../../lib/use-require-account";
import { Button } from "../../ui/button";
import { Card } from "../../ui/card";
import { useToast } from "../../ui/toast";
import { useSender } from "../money/sender";
import { useGameItems } from "./use-game-items";

function itemStoreFromEnv(): string | null {
  return itemStoreAddress(import.meta.env.VITE_CREATON_ITEM_STORE);
}
function itemChainFromEnv(): number | null {
  const chainId = Number(import.meta.env.VITE_CREATON_CHAIN_ID);
  return Number.isSafeInteger(chainId) && chainId > 0 ? chainId : null;
}

/** The shelf's price label: ETH for a native item, or the item's own token amount and symbol. */
function priceLabel(item: GameItemManifest): string {
  if (isTokenItem(item)) {
    return formatTokenPrice(
      itemPriceToken(item),
      item.paymentDecimals ?? 18,
      item.paymentSymbol ?? "tokens",
    );
  }
  return formatEthPrice(itemPriceWei(item));
}

/**
 * The small shop under a game that lists items in its package manifest. Buying sends the item store's `buy` call
 * through the person's chosen sender — the same passkey account with a sponsored fee, or the wallet in this browser —
 * and the item is minted to that account. It is shown only when the build has an item store address and a chain.
 */
export function GameItemShelf({
  packageId,
}: {
  packageId: string | undefined;
}) {
  const store = itemStoreFromEnv();
  const chainId = itemChainFromEnv();
  const items = useGameItems(store && chainId !== null ? packageId : undefined);
  const sender = useSender();
  const requireAccount = useRequireAccount();
  const toast = useToast();
  const [buying, setBuying] = useState<string | null>(null);
  const [owned, setOwned] = useState<ReadonlyMap<string, bigint>>(new Map());
  const canSend = sender.isAvailable();

  useEffect(() => {
    if (store && packageId && items.length > 0) {
      track("item_shelf_view", { game: packageId });
    }
  }, [store, packageId, items.length]);

  // What the account already owns comes from the store, so a reload keeps "Owned". A read that fails says nothing
  // about ownership: the item stays buyable and the next visit can read it again.
  useEffect(() => {
    let cancelled = false;
    if (!canSend || !store || !packageId || items.length === 0) {
      setOwned(new Map());
      return;
    }
    void (async () => {
      let owner: string | null = null;
      try {
        owner = await sender.connectedAddress();
      } catch {
        return;
      }
      if (!owner || cancelled) return;
      const next = new Map<string, bigint>();
      for (const item of items) {
        try {
          const raw = await sender.readCall(
            store,
            itemBalanceCallData(owner, gameItemTokenId(packageId, item.sku)),
          );
          if (typeof raw === "string" && /^0x[0-9a-f]+$/i.test(raw)) {
            next.set(item.sku, BigInt(raw));
          }
        } catch {
          // Unknown balance for this item; leave it as not shown-owned.
        }
      }
      if (!cancelled) setOwned(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [canSend, items, packageId, sender, store]);

  if (!packageId || items.length === 0 || !store || chainId === null)
    return null;

  const buy = (
    sku: string,
    name: string,
    item: (typeof items)[number],
  ): void => {
    requireAccount(() => {
      void (async () => {
        if (!canSend) {
          toast("Add a wallet or unlock your passkey to buy items.", "problem");
          return;
        }
        setBuying(sku);
        track("buy_started", { game: packageId ?? "", sku });
        try {
          await sender.sendCalls(
            itemBuyCalls({ store, packageId, item }),
            chainId,
          );
          track("buy_confirmed", { game: packageId ?? "", sku });
          setOwned((all) => {
            const next = new Map(all);
            next.set(sku, (all.get(sku) ?? 0n) + 1n);
            return next;
          });
          toast(`${name} is yours.`, "done");
        } catch (error) {
          toast(
            error instanceof Error
              ? error.message
              : "The item was not bought. Try again.",
            "problem",
          );
        } finally {
          setBuying(null);
        }
      })();
    });
  };

  return (
    <Card className="flex flex-col gap-3" data-testid="game-items">
      <div>
        <h2 className="text-sm font-semibold">Items</h2>
        <p className="text-xs text-muted">
          Bought items go to your account and stay yours.
        </p>
      </div>
      <ul className="flex flex-col gap-2">
        {items.map((item) => {
          const count = owned.get(item.sku) ?? 0n;
          const hasItem = count > 0n;
          const busy = buying === item.sku;
          const price = priceLabel(item);
          return (
            <li
              className="flex items-start justify-between gap-3 rounded-xl border border-white/10 p-3"
              data-testid={`game-item-${item.sku}`}
              key={item.sku}
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold">{item.name}</p>
                {item.description ? (
                  <p className="text-xs text-muted">{item.description}</p>
                ) : null}
                {item.maxSupply > 0 ? (
                  <p className="text-xs text-muted">
                    At most {item.maxSupply} made
                  </p>
                ) : null}
              </div>
              <Button
                aria-label={
                  hasItem
                    ? `${item.name} — owned`
                    : busy
                      ? `Buying ${item.name}`
                      : `Buy ${item.name} for ${price}`
                }
                disabled={!canSend || busy || hasItem}
                onClick={() => buy(item.sku, item.name, item)}
                size="sm"
                variant={hasItem ? "secondary" : "primary"}
              >
                {hasItem
                  ? count > 1n
                    ? `Owned ×${count}`
                    : "Owned"
                  : busy
                    ? "Confirming…"
                    : `Buy · ${price}`}
              </Button>
            </li>
          );
        })}
      </ul>
      {!canSend ? (
        <p className="text-xs text-muted">
          Add a wallet or unlock your passkey to buy items.
        </p>
      ) : (
        <p className="text-xs text-muted">
          Your {sender.kind === "passkey" ? "passkey" : "wallet"} confirms the
          purchase.
        </p>
      )}
    </Card>
  );
}
