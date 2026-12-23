import {
  creatorAttestationCallData,
  formatEthPrice,
  formatTokenPrice,
} from "@creaton/core/play/game-items.ts";
import {
  readItemSales,
  summarizeItemEarnings,
  type ItemEarningRow,
} from "@creaton/core/play/item-earnings.ts";
import { useEffect, useState } from "react";
import { Card } from "../../ui/card";
import { useSender } from "../money/sender";
import { useGameItems } from "./use-game-items";

function env(name: string): string {
  const value = (import.meta.env as Record<string, unknown>)[name];
  return typeof value === "string" ? value.trim() : "";
}
function storeFromEnv(): string | null {
  return env("VITE_CREATON_ITEM_STORE") || null;
}
function chainFromEnv(): number | null {
  const chainId = Number(env("VITE_CREATON_CHAIN_ID"));
  return Number.isSafeInteger(chainId) && chainId > 0 ? chainId : null;
}

function rowAmount(row: ItemEarningRow, amount: bigint): string {
  return row.symbol === "ETH"
    ? formatEthPrice(amount)
    : formatTokenPrice(amount, row.decimals, row.symbol);
}

/**
 * A creator-only earnings panel. It reads `ItemBought` logs for the attested creator over a recent block window and
 * aggregates per item and payment asset. It is explicitly recent-only: it is not a complete history index.
 */
export function CreatorEarnings({
  packageId,
}: {
  packageId: string | undefined;
}) {
  const store = storeFromEnv();
  const chainId = chainFromEnv();
  const rpcUrl = env("VITE_CREATON_ITEM_RPC_URL") || null;
  const items = useGameItems(store && chainId !== null ? packageId : undefined);
  const sender = useSender();
  const [allowed, setAllowed] = useState(false);
  const [rows, setRows] = useState<ItemEarningRow[] | null>(null);
  const [problem, setProblem] = useState(false);
  const canSend = sender.isAvailable();

  useEffect(() => {
    let cancelled = false;
    setAllowed(false);
    setRows(null);
    setProblem(false);
    if (!canSend || !store || !packageId || !rpcUrl || items.length === 0)
      return;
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
      const attested = `0x${raw.slice(-40)}`;
      if (attested.toLowerCase() !== owner.toLowerCase()) return;
      setAllowed(true);
      try {
        const read = await readItemSales({
          store,
          creator: owner,
          rpcUrl,
          windowBlocks: 100_000,
        });
        const summary = summarizeItemEarnings({
          sales: read.sales,
          packageId,
          items,
        });
        if (!cancelled) setRows(summary);
      } catch {
        if (!cancelled) setProblem(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canSend, items, packageId, rpcUrl, sender, store]);

  if (!allowed || !packageId || !store || chainId === null) return null;

  return (
    <Card className="flex flex-col gap-3" data-testid="creator-earnings">
      <div>
        <h2 className="text-sm font-semibold">Your earnings</h2>
        <p className="text-xs text-muted">
          Sales from the recent window, paid straight to your wallet.
        </p>
      </div>
      {problem ? (
        <p className="text-xs text-danger">
          The recent sales could not be read just now.
        </p>
      ) : rows === null ? (
        <p className="text-xs text-muted">Reading recent sales…</p>
      ) : rows.length === 0 ? (
        <p className="text-xs text-muted" data-testid="creator-earnings-empty">
          No sales in the recent window yet.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => (
            <li
              className="rounded-xl border border-white/10 p-3"
              data-testid={`creator-earning-${row.sku}`}
              key={row.sku}
            >
              <p className="text-sm font-semibold">{row.name}</p>
              <p className="text-xs text-muted">
                {row.sales} {row.sales === 1 ? "sale" : "sales"} ·{" "}
                {rowAmount(row, row.gross)} gross ·{" "}
                {rowAmount(row, row.platformFee)} fee ·{" "}
                {row.hostShare > 0n
                  ? `${rowAmount(row, row.hostShare)} host share · `
                  : ""}
                {rowAmount(row, row.net)} net
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
