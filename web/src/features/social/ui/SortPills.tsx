/**
 * A small group of pills that pick one of a few options: Everyone's Hot / New / Top, a board's Active / New / Top and
 * All / Proposals, and the boards list's All / Joined. A fieldset with a hidden legend and pressed-state buttons, so a
 * screen reader hears one group and each button's state, and Tab, Space and Enter work as on any buttons.
 */

import { cn } from "@/shared/lib/cn";

export interface SortOption<K extends string> {
  key: K;
  label: string;
}

export function SortPills<K extends string>({
  legend,
  options,
  value,
  onChange,
  testIdPrefix,
  tall = false,
}: {
  legend: string;
  options: readonly SortOption<K>[];
  value: K;
  onChange: (key: K) => void;
  /** Each pill's test id is `<prefix>-<key>`. */
  testIdPrefix: string;
  /** On a phone each pill is a full-size tap target (a page's own controls; Home's long-standing bar stays small). */
  tall?: boolean;
}) {
  return (
    <fieldset className="m-0 flex min-w-0 shrink-0 rounded-full border border-black/10 p-0.5 dark:border-white/15">
      <legend className="sr-only">{legend}</legend>
      {options.map((option) => (
        <button
          aria-pressed={value === option.key}
          className={cn(
            "rounded-full px-3 py-0.5 text-xs font-semibold focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
            tall && "max-sm:min-h-11 max-sm:px-4",
            value === option.key
              ? "bg-black/10 text-black dark:bg-white/15 dark:text-white"
              : "text-black/60 hover:bg-black/5 dark:text-muted-foreground dark:hover:bg-white/10",
          )}
          data-testid={`${testIdPrefix}-${option.key}`}
          key={option.key}
          onClick={() => onChange(option.key)}
          type="button"
        >
          {option.label}
        </button>
      ))}
    </fieldset>
  );
}
