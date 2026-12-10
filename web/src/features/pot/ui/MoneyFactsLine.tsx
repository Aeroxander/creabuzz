/**
 * The money line on a project's row or card: the money in the project, how many people back it and what one Share gives
 * if taken out now, as `lib/money-facts-view.ts` words it. Nothing at all when the row has no line (no pot, no record the
 * server signed, or a record older than a day). `ListMoneyNote` says once above a list what holds for all its rows:
 * "Play money", and that what a Share gives is not a return.
 */

import { NOT_A_RETURN } from "@/features/launchpad/lib/pot-words";
import { Chip } from "@/shared/ui/chip";

import type { ListMoney } from "../lib/money-facts-view";

export function MoneyFactsLine({ line }: { line: string | undefined }) {
  if (!line) return null;
  return (
    <span
      className="mt-1 block text-xs font-medium text-foreground/80"
      data-testid="money-facts"
    >
      {line}
    </span>
  );
}

/** Said once above a list whose rows show money: nothing when no row does. */
export function ListMoneyNote({ money }: { money: ListMoney | null }) {
  if (!money || (!money.playMoney && !money.notReturn)) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {money.playMoney ? (
        <Chip data-testid="money-facts-play" tone="neutral">
          Play money
        </Chip>
      ) : null}
      {money.notReturn ? (
        <p
          className="text-xs text-muted-foreground"
          data-testid="money-facts-not-return"
        >
          {NOT_A_RETURN}
        </p>
      ) : null}
    </div>
  );
}
