/**
 * The small pieces the Selling card's dialogs share: a labelled money field whose help and error are tied to it, and the
 * table that shows where the money of a sale goes (a real table with a header row and row headers, never a picture).
 */

import { type KeyboardEvent, type ReactNode, useId } from "react";

import { Input } from "@/shared/ui/input";

import type { FeeTable } from "../lib/selling-view";

/** A price field: a visible label, help under it, and an error line tied to it (`aria-describedby`, `aria-invalid`). */
export function MoneyField({
  label,
  help,
  value,
  onChange,
  error,
  testId,
  disabled = false,
  onKeyDown,
  errorId: namedErrorId,
}: {
  label: string;
  help?: string;
  value: string;
  onChange: (text: string) => void;
  /** The sentence for why the text is wrong, or null. */
  error: string | null;
  testId: string;
  /** The field is fixed for now (a video made with this price is waiting). */
  disabled?: boolean;
  /** Keys pressed in the field (a form around it may be sent by Enter: the caller can keep that from happening). */
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  /** The id of the error line, when another control must point at it. */
  errorId?: string;
}) {
  const id = useId();
  const helpId = `${id}-help`;
  const errorId = namedErrorId ?? `${id}-error`;
  const described = [help ? helpId : null, error ? errorId : null]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="flex flex-col gap-1">
      <label className="text-sm font-medium" htmlFor={id}>
        {label}
      </label>
      <Input
        aria-describedby={described || undefined}
        aria-invalid={error ? true : undefined}
        autoComplete="off"
        className="max-sm:h-11"
        data-testid={testId}
        disabled={disabled}
        id={id}
        inputMode="decimal"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        value={value}
      />
      {help ? (
        <p className="text-xs text-muted-foreground" id={helpId}>
          {help}
        </p>
      ) : null}
      {error ? (
        <p
          className="text-sm text-destructive"
          data-testid={`${testId}-error`}
          id={errorId}
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Where the money of a sale goes, before the price is saved. Nothing when there is no price to show. */
export function FeeTableView({
  table,
  testId = "selling-split",
}: {
  table: FeeTable | null;
  testId?: string;
}) {
  if (!table) return null;
  return (
    <table className="w-full text-sm" data-testid={testId}>
      <caption className="mb-1 text-left text-sm text-muted-foreground">
        {table.caption}
      </caption>
      <thead>
        <tr>
          {table.head.map((name) => (
            <th
              className="px-2 py-1 text-left align-bottom font-medium"
              key={name}
              scope="col"
            >
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row) => (
          <tr className="border-t border-border" key={row.label}>
            <th className="px-2 py-1 text-left font-medium" scope="row">
              {row.label}
            </th>
            {row.cells.map((cell, index) => (
              <td
                className="px-2 py-1"
                key={`${row.label}-${table.head[index + 1]}`}
              >
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A form section with a visible legend, as a group the keyboard and a screen reader both find. */
export function Group({
  legend,
  children,
}: {
  legend: string;
  children: ReactNode;
}) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <legend className="mb-1 p-0 text-sm font-medium">{legend}</legend>
      {children}
    </fieldset>
  );
}
