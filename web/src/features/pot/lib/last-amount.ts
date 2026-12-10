/**
 * The person's last Back amount in this browser, so Back on a row opens on it: one press on the row, one to confirm.
 * Kept for one account only (the one that backed), as a whole number of dollar units; anything else found under the key
 * is ignored. A browser that refuses storage keeps nothing, and the row then opens on the project's smallest amount.
 *
 * Pure and alias-free on purpose: `last-amount.test.mjs` drives it under `node --test`.
 */

/** Where it is kept. */
const KEY = "creaton.pot.lastBack";

/** One dollar in dollar units: what a row opens on when a project names no smallest amount. */
const ONE_DOLLAR = 1_000_000n;

type Store = Pick<Storage, "getItem" | "setItem">;

/** The last amount `account` backed with in this browser, or null. */
export function lastBackAmount(
  store: Store | null,
  account: string,
): bigint | null {
  try {
    const kept = JSON.parse(store?.getItem(KEY) ?? "null") as {
      account?: unknown;
      amount?: unknown;
    } | null;
    if (
      !kept ||
      typeof kept.account !== "string" ||
      kept.account !== account.toLowerCase() ||
      typeof kept.amount !== "string" ||
      !/^[1-9]\d{0,30}$/.test(kept.amount)
    )
      return null;
    return BigInt(kept.amount);
  } catch {
    return null;
  }
}

/** Keep `amount` as `account`'s last Back amount. A browser that refuses keeps nothing, and nothing breaks. */
export function rememberBackAmount(
  store: Store | null,
  account: string,
  amount: bigint,
): void {
  if (amount <= 0n) return;
  try {
    store?.setItem(
      KEY,
      JSON.stringify({
        account: account.toLowerCase(),
        amount: amount.toString(),
      }),
    );
  } catch {
    // Nothing kept: the next row opens on the project's smallest amount.
  }
}

/** What a row's Back opens on: the last amount when the project takes it, else the project's smallest amount. */
export function backPrefill(last: bigint | null, min: bigint): bigint {
  if (last !== null && last >= min) return last;
  return min > 0n ? min : ONE_DOLLAR;
}
