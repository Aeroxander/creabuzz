import { formatTokenPrice } from "@creaton/core/play/game-items.ts";
import {
  presaleBuyCalls,
  presalePackCost,
  readPresaleState,
  type PresaleState,
} from "@creaton/core/play/game-presale.ts";
import { useCallback, useEffect, useState } from "react";
import { useRequireAccount } from "../../lib/use-require-account";
import { Button } from "../../ui/button";
import { Card } from "../../ui/card";
import { useToast } from "../../ui/toast";
import { useSender } from "../money/sender";
import { useGameToken } from "./use-game-token";

function publicRpcFromEnv(): string | null {
  const value = import.meta.env.VITE_CREATON_ITEM_RPC_URL;
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}
function chainFromEnv(): number | null {
  const chainId = Number(import.meta.env.VITE_CREATON_CHAIN_ID);
  return Number.isSafeInteger(chainId) && chainId > 0 ? chainId : null;
}

/**
 * The optional early sale on a game page: the creator-set fixed price of the game's token, read from the presale
 * contract, and a passkey/wallet purchase that delivers the token in the same batch. The contract is the authority for
 * price, sold count and the currency; the manifest only points at it and sets the pack size.
 */
export function GameTokenSale({
  packageId,
}: {
  packageId: string | undefined;
}) {
  const token = useGameToken(packageId);
  const rpcUrl = publicRpcFromEnv();
  const chainId = chainFromEnv();
  const sender = useSender();
  const requireAccount = useRequireAccount();
  const toast = useToast();
  const [sale, setSale] = useState<PresaleState | null>(null);
  const [problem, setProblem] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bought, setBought] = useState(0n);
  const canSend = sender.isAvailable();

  const refresh = useCallback(async (): Promise<PresaleState | null> => {
    if (!token || !rpcUrl) return null;
    const next = await readPresaleState({ presale: token.presale, rpcUrl });
    setSale(next);
    setProblem(false);
    return next;
  }, [token, rpcUrl]);

  useEffect(() => {
    if (!token || !rpcUrl || chainId === null) return;
    let cancelled = false;
    void (async () => {
      try {
        const next = await readPresaleState({ presale: token.presale, rpcUrl });
        if (!cancelled) {
          setSale(next);
          setProblem(false);
        }
      } catch {
        if (!cancelled) setProblem(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, rpcUrl, chainId]);

  if (!packageId || !token || !rpcUrl || chainId === null) return null;

  const pack = BigInt(token.pack);
  const packLabel = formatTokenPrice(
    pack,
    sale?.tokenDecimals ?? 18,
    token.symbol,
  );
  const cost = sale
    ? presalePackCost(pack, sale.price, sale.tokenDecimals)
    : 0n;
  const costLabel = sale
    ? formatTokenPrice(cost, token.paymentDecimals, token.paymentSymbol)
    : "";
  const ended = sale ? sale.closed || sale.soldOut : false;

  const buy = (): void => {
    requireAccount(() => {
      void (async () => {
        if (!canSend) {
          toast(
            "Add a wallet or unlock your passkey to buy the token.",
            "problem",
          );
          return;
        }
        setBusy(true);
        try {
          const fresh = await refresh();
          if (!fresh || fresh.closed || fresh.soldOut) {
            toast("The early sale has ended.", "problem");
            return;
          }
          const freshCost = presalePackCost(
            pack,
            fresh.price,
            fresh.tokenDecimals,
          );
          await sender.sendCalls(
            presaleBuyCalls({
              presale: token.presale,
              currency: fresh.currency,
              amount: pack,
              cost: freshCost,
            }),
            chainId,
          );
          setBought((value) => value + pack);
          toast(`${packLabel} is yours.`, "done");
          await refresh().catch(() => {
            // The purchase is done; a read-back failure only means the sold counter waits for the next visit.
          });
        } catch (error) {
          toast(
            error instanceof Error
              ? error.message
              : "The token was not bought. Try again.",
            "problem",
          );
        } finally {
          setBusy(false);
        }
      })();
    });
  };

  return (
    <Card className="flex flex-col gap-3" data-testid="game-token-sale">
      <div>
        <h2 className="text-sm font-semibold">Early sale · {token.symbol}</h2>
        <p className="text-xs text-muted">
          Buy before the auction. Tokens arrive as soon as you confirm.
        </p>
      </div>
      {problem ? (
        <p className="text-xs text-danger">
          The early sale could not be read just now. Try again in a moment.
        </p>
      ) : sale === null ? (
        <p className="text-xs text-muted">Reading the sale…</p>
      ) : ended ? (
        <p className="text-xs text-muted" data-testid="game-token-sale-ended">
          {sale.soldOut ? "Sold out." : "The early sale is closed."}
        </p>
      ) : (
        <>
          <p
            className="text-xs text-muted"
            data-testid="game-token-sale-progress"
          >
            {formatTokenPrice(sale.sold, sale.tokenDecimals, token.symbol)} of{" "}
            {formatTokenPrice(sale.cap, sale.tokenDecimals, token.symbol)} sold
          </p>
          <div className="flex items-center justify-between gap-3">
            <p
              className="text-sm font-semibold"
              data-testid="game-token-sale-price"
            >
              {packLabel} · {costLabel}
            </p>
            <Button
              aria-label={`Buy ${packLabel} for ${costLabel}`}
              disabled={!canSend || busy}
              onClick={buy}
              size="sm"
            >
              {busy ? "Confirming…" : "Buy"}
            </Button>
          </div>
        </>
      )}
      {bought > 0n ? (
        <p
          className="text-xs text-mint-ink"
          data-testid="game-token-sale-bought"
        >
          You bought{" "}
          {formatTokenPrice(bought, sale?.tokenDecimals ?? 18, token.symbol)}.
        </p>
      ) : null}
      {!canSend ? (
        <p className="text-xs text-muted">
          Add a wallet or unlock your passkey to buy the token.
        </p>
      ) : null}
    </Card>
  );
}
