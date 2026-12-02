import type { ReactNode } from "react";

import { TextField } from "@/features/launchpad/ui/decision-fields";

import {
  founderShareWarning,
  sharePreview,
} from "../../lib/contributor-project";
import { WeeklySaleFields } from "../WeeklySaleFields";
import type { SaleField } from "../../lib/weekly-sale";
import { Disclosure } from "./Disclosure";
import { SharesSplit } from "./SharesSplit";
import type { StepProps } from "./types";

const SALE_FIELDS: readonly SaleField[] = [
  "saleLot",
  "saleCliffDays",
  "saleDays",
];

/**
 * What the founder holds and how much work can be awarded: their starting Shares, the Shares for work, the code the
 * Shares go by, and the split that follows. The size limit of one work area and the weekly sale (only where the network's
 * kit has one) are behind their own disclosures, closed because what they start with is valid.
 */
export function SharesStep({
  draft,
  set,
  patch,
  errorFor,
  weekly,
  testNotice,
}: StepProps & {
  /** Whether the network's kit has a weekly sale, so its fields are part of this step. */
  weekly: boolean;
  /** On a test network, what its Shares are worth. */
  testNotice: string | null;
}) {
  const preview = sharePreview(draft);
  const warning = preview ? founderShareWarning(preview) : null;
  return (
    <div className="flex flex-col gap-5 max-sm:[&_input]:h-11">
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          after={
            warning ? (
              <span
                className="text-xs font-medium text-amber-800 dark:text-amber-200"
                data-testid="contributor-preview-warning"
                role="status"
              >
                {warning}
              </span>
            ) : null
          }
          error={errorFor("founderShares")}
          hint="Yours at the start."
          inputMode="numeric"
          label="Your Shares"
          onChange={set("founderShares")}
          testId="contributor-founder-shares"
          value={draft.founderShares}
        />
        <TextField
          error={errorFor("budgetShares")}
          hint="The most that can be awarded for work, in total."
          inputMode="numeric"
          label="Shares for work"
          onChange={set("budgetShares")}
          testId="contributor-budget-shares"
          value={draft.budgetShares}
        />
      </div>
      <TextField
        error={errorFor("symbol")}
        hint="2 to 8 letters or numbers, like CREA."
        label="Share code"
        onChange={set("symbol")}
        testId="contributor-symbol"
        value={draft.symbol}
      />
      {preview ? <SharesSplit preview={preview} /> : null}
      <Disclosure
        forceOpen={errorFor("projectCap") !== null}
        label="Limits"
        testId="contributor-limits"
      >
        <TextField
          error={errorFor("projectCap")}
          hint="The most one work area can award."
          inputMode="numeric"
          label="Most for one work area"
          onChange={set("projectCap")}
          testId="contributor-project-cap"
          value={draft.projectCap}
        />
      </Disclosure>
      {weekly ? (
        <Disclosure
          forceOpen={SALE_FIELDS.some((field) => errorFor(field) !== null)}
          label="Weekly sale"
          testId="contributor-weekly-disclosure"
        >
          <WeeklySaleFields
            draft={draft}
            errorFor={errorFor}
            onChange={patch}
          />
        </Disclosure>
      ) : null}
      <TestNotice text={testNotice} />
    </div>
  );
}

/** On a test network: what the Shares are worth. Said once here and once on the last step. */
export function TestNotice({ text }: { text: string | null }): ReactNode {
  return text ? (
    <p
      className="rounded-lg bg-secondary/60 px-3 py-2 text-sm font-medium"
      data-testid="contributor-test-records"
    >
      {text}
    </p>
  ) : null;
}
