import {
  buyItemCall,
  formatEthPrice,
  itemPriceWei,
  itemStoreAddress,
} from "@creaton/core/play/game-items.ts";
import { useState } from "react";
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
  const [bought, setBought] = useState<ReadonlySet<string>>(new Set());

  if (!packageId || items.length === 0 || !store || chainId === null)
    return null;
  const canSend = sender.isAvailable();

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
        try {
          await sender.sendCalls(
            [buyItemCall({ store, packageId, item })],
            chainId,
          );
          setBought((all) => new Set(all).add(sku));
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
          const owned = bought.has(item.sku);
          const busy = buying === item.sku;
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
                aria-label={`Buy ${item.name} for ${formatEthPrice(itemPriceWei(item))}`}
                disabled={!canSend || busy || owned}
                onClick={() => buy(item.sku, item.name, item)}
                size="sm"
                variant={owned ? "secondary" : "primary"}
              >
                {owned
                  ? "Bought"
                  : busy
                    ? "Confirming…"
                    : `Buy · ${formatEthPrice(itemPriceWei(item))}`}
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
