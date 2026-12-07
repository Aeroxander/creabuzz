/**
 * The two growth boxes, users and revenue last month (with its currency), as Start and the weekly update both ask them.
 * Both are optional. What the boxes hold is checked by `growthProblem` (`@creaton/core/project/growth.ts`); this only
 * lays them out and points the one that is wrong at the form's message.
 */

import {
  GROWTH_CURRENCIES,
  GROWTH_LABEL,
  type GrowthCurrency,
  type GrowthDraft,
} from "../lib/growth";

import { Input } from "@/shared/ui/input";

export function GrowthFields({
  value,
  onChange,
  idPrefix,
  invalid,
  describedBy,
  fieldRef,
}: {
  value: GrowthDraft;
  onChange: (next: GrowthDraft) => void;
  /** Ids and test ids start with this, so two forms on one page never share one. */
  idPrefix: string;
  /** The box the form's message is about, if it is one of these. */
  invalid?: "users" | "revenue" | null;
  /** The id of the form's message, for the box it is about. */
  describedBy?: string;
  fieldRef?: (field: "users" | "revenue", el: HTMLInputElement | null) => void;
}) {
  const box = (field: "users" | "revenue") => ({
    "aria-describedby": invalid === field ? describedBy : undefined,
    "aria-invalid": invalid === field || undefined,
    ref: (el: HTMLInputElement | null) => fieldRef?.(field, el),
  });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <label className="text-sm font-medium" htmlFor={`${idPrefix}-users`}>
          {GROWTH_LABEL.users}
        </label>
        <Input
          {...box("users")}
          className="mt-1 bg-background max-sm:h-11"
          data-testid={`${idPrefix}-users`}
          id={`${idPrefix}-users`}
          inputMode="numeric"
          maxLength={20}
          onChange={(event) =>
            onChange({ ...value, users: event.target.value })
          }
          placeholder="e.g. 310"
          value={value.users}
        />
      </div>
      <div>
        <label className="text-sm font-medium" htmlFor={`${idPrefix}-revenue`}>
          {GROWTH_LABEL.revenue}
        </label>
        <div className="mt-1 flex gap-2">
          <Input
            {...box("revenue")}
            className="min-w-0 flex-1 bg-background max-sm:h-11"
            data-testid={`${idPrefix}-revenue`}
            id={`${idPrefix}-revenue`}
            inputMode="decimal"
            maxLength={20}
            onChange={(event) =>
              onChange({ ...value, revenue: event.target.value })
            }
            placeholder="e.g. 420"
            value={value.revenue}
          />
          <select
            aria-label="Currency"
            className="rounded-lg border border-input bg-background px-2 text-sm max-sm:h-11"
            data-testid={`${idPrefix}-currency`}
            onChange={(event) =>
              onChange({
                ...value,
                currency: event.target.value as GrowthCurrency,
              })
            }
            value={value.currency}
          >
            {GROWTH_CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
}
