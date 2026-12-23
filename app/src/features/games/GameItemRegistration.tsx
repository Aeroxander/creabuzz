import {
  creatorAttestationCallData,
  itemStoreAddress,
  registerItemsCall,
} from "@creaton/core/play/game-items.ts";
import { useEffect, useState } from "react";
import { useRequireAccount } from "../../lib/use-require-account";
import { Button } from "../../ui/button";
import { Card } from "../../ui/card";
import { useToast } from "../../ui/toast";
import { useSender } from "../money/sender";
import { useGameItems } from "./use-game-items";

function storeFromEnv(): string | null {
  return itemStoreAddress(import.meta.env.VITE_CREATON_ITEM_STORE);
}
function chainFromEnv(): number | null {
  const chainId = Number(import.meta.env.VITE_CREATON_CHAIN_ID);
  return Number.isSafeInteger(chainId) && chainId > 0 ? chainId : null;
}

/**
 * Self-service item registration for a package's attested creator. When the connected passkey/wallet is the address
 * the platform attested for this package, the creator can write the manifest's current items (price, cap, token
 * payment) to the store in one sender batch. Everyone else never sees this card.
 */
export function GameItemRegistration({
  packageId,
}: {
  packageId: string | undefined;
}) {
  const store = storeFromEnv();
  const chainId = chainFromEnv();
  const items = useGameItems(store && chainId !== null ? packageId : undefined);
  const sender = useSender();
  const requireAccount = useRequireAccount();
  const toast = useToast();
  const [attested, setAttested] = useState(false);
  const [busy, setBusy] = useState(false);
  const canSend = sender.isAvailable();

  useEffect(() => {
    let cancelled = false;
    if (!canSend || !store || !packageId || items.length === 0) {
      setAttested(false);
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
      let raw: string;
      try {
        raw = await sender.readCall(
          store,
          creatorAttestationCallData(packageId),
        );
      } catch {
        return;
      }
      if (cancelled || typeof raw !== "string" || !/^0x[0-9a-f]+$/i.test(raw))
        return;
      const creator = `0x${raw.slice(-40)}`;
      setAttested(creator.toLowerCase() === owner.toLowerCase());
    })();
    return () => {
      cancelled = true;
    };
  }, [canSend, items, packageId, sender, store]);

  if (
    !packageId ||
    !store ||
    chainId === null ||
    items.length === 0 ||
    !attested
  )
    return null;

  const register = (): void => {
    requireAccount(() => {
      void (async () => {
        setBusy(true);
        try {
          await sender.sendCalls(
            [registerItemsCall({ store, packageId, items })],
            chainId,
          );
          toast("Your items are registered.", "done");
        } catch (error) {
          toast(
            error instanceof Error
              ? error.message
              : "The items were not registered. Try again.",
            "problem",
          );
        } finally {
          setBusy(false);
        }
      })();
    });
  };

  return (
    <Card
      className="flex items-center justify-between gap-3"
      data-testid="game-item-registration"
    >
      <div className="min-w-0">
        <h2 className="text-sm font-semibold">Your items</h2>
        <p className="text-xs text-muted">
          Publish the prices and stock from your game package.
        </p>
      </div>
      <Button
        aria-label="Register items"
        disabled={!canSend || busy}
        onClick={register}
        size="sm"
        variant="secondary"
      >
        {busy ? "Saving…" : "Register items"}
      </Button>
    </Card>
  );
}
