import { TextField } from "@/features/launchpad/ui/decision-fields";

import type { ContributorDraft } from "../lib/contributor-project";
import {
  SALE_CLIFF_HINT,
  SALE_DAYS_HINT,
  SALE_INTRO,
} from "../lib/contributor-start-copy";
import { SALE_DEFAULTS, type SaleField } from "../lib/weekly-sale";

/**
 * The weekly sale of Shares, for a project started on the weekly-sale kit (`lib/weekly-sale.ts`): how many Shares one lot
 * holds, and how the founder's own Shares unlock for sale. The defaults are filled in, so a founder who changes nothing
 * starts with a sensible schedule; buyers pay in the free test token, which is said here and again on the Trading card.
 * Shown inside the Shares step's "Weekly sale" disclosure, which stays closed because the defaults are valid.
 */
export function WeeklySaleFields({
  draft,
  errorFor,
  onChange,
}: {
  draft: ContributorDraft;
  errorFor: (field: SaleField) => string | null;
  onChange: (patch: Pick<ContributorDraft, SaleField>) => void;
}) {
  const value = (field: SaleField, fallback: string) =>
    draft[field] ?? fallback;
  const patch = (field: SaleField) => (text: string) =>
    onChange({ [field]: text } as Pick<ContributorDraft, SaleField>);
  return (
    <div
      className="flex flex-col gap-3 max-sm:[&_input]:h-11"
      data-testid="contributor-weekly"
    >
      <p className="text-xs text-muted-foreground">{SALE_INTRO}</p>
      <TextField
        error={errorFor("saleLot")}
        inputMode="decimal"
        label="Shares in one lot"
        onChange={patch("saleLot")}
        testId="contributor-sale-lot"
        value={value("saleLot", SALE_DEFAULTS.lot)}
      />
      <TextField
        error={errorFor("saleCliffDays")}
        hint={SALE_CLIFF_HINT}
        inputMode="numeric"
        label="Days before you can sell any of your Shares"
        onChange={patch("saleCliffDays")}
        testId="contributor-sale-cliff"
        value={value("saleCliffDays", SALE_DEFAULTS.cliffDays)}
      />
      <TextField
        error={errorFor("saleDays")}
        hint={SALE_DAYS_HINT}
        inputMode="numeric"
        label="Days over which your Shares unlock"
        onChange={patch("saleDays")}
        testId="contributor-sale-days"
        value={value("saleDays", SALE_DEFAULTS.days)}
      />
    </div>
  );
}
