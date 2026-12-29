import { perfSummaryText } from "../world-performance";
import type { PerfHud } from "./types";

/** Settings menu tab: low-power toggle, renderer readout and layout notes. */
export function SettingsTab({
  lowPower,
  onChangeLowPower,
  perfHud,
}: {
  lowPower: boolean;
  onChangeLowPower: (next: boolean) => void;
  perfHud: PerfHud | null;
}) {
  return (
    <div className="flex flex-col gap-3">
      <section
        className="rounded-2xl border border-white/10 bg-black/20 p-3"
        data-testid="world-lab-performance"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Performance &amp; quality</h3>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-ink">
            <input
              checked={lowPower}
              className="accent-mint-ink"
              data-testid="world-lab-low-power"
              onChange={(event) => onChangeLowPower(event.target.checked)}
              type="checkbox"
            />
            Low-power mode
          </label>
        </div>
        <p className="mt-2 font-mono text-2xs text-muted" data-testid="world-lab-perf">
          {perfSummaryText(perfHud)}
        </p>
        <p className="mt-1 text-2xs text-muted">
          Quality: {lowPower ? "low — 30 fps cap, reduced resolution and shadows" : "medium"}. Low-power mode starts on
          coarse-pointer or narrow viewports (phones/tablets) and the choice is remembered on this device.
        </p>
      </section>
      <section className="rounded-2xl border border-white/10 bg-black/20 p-3">
        <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Layout</h3>
        <p className="mt-1 text-xs text-muted">
          Friends and private groups live behind the Friends button in the top-left. Chat is docked bottom-right on
          desktop and opens from the chat button on smaller screens. The menu opens with the Menu button or Escape.
        </p>
      </section>
    </div>
  );
}
