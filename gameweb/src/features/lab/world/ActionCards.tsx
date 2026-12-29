import { shortKey } from "./helpers";
import { CARD_CLASS } from "./styles";
import type { DialogueChoice, PlotView, SeedCrop, SendAction } from "./types";

/** Focused-interaction prompt line ("Walk near … and press E." / current action hint). */
export function InteractHint({ hint }: { hint: string }) {
  return (
    <div className="pointer-events-none flex justify-center">
      <p
        className="hm-hint glass pointer-events-auto max-w-full rounded-full px-3 py-1.5 text-center font-mono text-2xs text-mint-ink"
        data-testid="world-lab-interact-hint"
      >
        {hint}
      </p>
    </div>
  );
}

/** Garden plot picker plus the claim / plant / water / harvest commands. */
export function GardenActions({
  plots,
  selectedPlot,
  seed,
  canTill = false,
  onSelectPlot,
  onAction,
}: {
  plots: PlotView[];
  selectedPlot: PlotView | null;
  seed: SeedCrop;
  /** Day-based calendar Gardens add the tilling step; legacy timed Gardens plant directly. */
  canTill?: boolean;
  onSelectPlot: (plotId: string) => void;
  onAction: SendAction;
}) {
  return (
    <section className={`${CARD_CLASS} hm-garden`} data-testid="world-lab-garden-actions">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-2xs font-semibold tracking-wide text-muted uppercase">Garden</h2>
        <p className="text-2xs text-muted">
          Target plot: <span className="font-mono text-ink">{selectedPlot?.plotId ?? "none in range"}</span>
        </p>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5" data-testid="world-lab-plots">
        {plots.map((plot) => {
          const selected = selectedPlot?.plotId === plot.plotId;
          const daily = plot.crop
            ? typeof plot.crop.daysGrown === "number" && typeof plot.crop.daysToReady === "number"
              ? ` · ${plot.crop.daysGrown}/${plot.crop.daysGrown + plot.crop.daysToReady} days${
                  typeof plot.crop.harvests === "number" && plot.crop.harvests > 0
                    ? ` · ${plot.crop.harvests} harvests`
                    : ""
                }`
              : ""
            : "";
          const tilled =
            typeof plot.tilled === "boolean" ? (plot.tilled ? " · tilled" : " · untilled") : "";
          return (
            <button
              aria-pressed={selected}
              className={`hm-plot rounded-xl border px-2.5 py-1.5 text-left text-xs transition ${
                selected ? "border-mint-ink/60 bg-mint-ink/10" : "border-white/10 bg-black/20 hover:bg-white/5"
              }`}
              data-testid={`world-lab-plot-button-${plot.plotId}`}
              key={plot.plotId}
              onClick={() => onSelectPlot(plot.plotId)}
              type="button"
            >
              <span className="block" data-testid={`world-lab-plot-${plot.plotId}`}>
                <span className="font-semibold">{plot.plotId}</span>
                <span className="text-muted">
                  {" "}
                  {plot.owner ? shortKey(plot.owner) : "unclaimed"}
                  {plot.crop
                    ? ` · ${plot.crop.crop} stage ${plot.crop.stage}${plot.crop.pest ? " · pests" : ""}${daily}${tilled}`
                    : tilled}
                </span>
              </span>
            </button>
          );
        })}
        {plots.length === 0 ? <span className="text-xs text-muted">No plots in range.</span> : null}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        <button
          className="btn btn-secondary btn-sm"
          data-testid="world-lab-claim"
          disabled={!selectedPlot}
          onClick={() => selectedPlot && onAction("claim", { plotId: selectedPlot.plotId })}
          type="button"
        >
          Claim plot
        </button>
        {canTill ? (
          <button
            className="btn btn-ghost btn-sm text-ink"
            data-testid="world-lab-till"
            disabled={!selectedPlot}
            onClick={() => selectedPlot && onAction("till", { plotId: selectedPlot.plotId })}
            type="button"
          >
            Till
          </button>
        ) : null}
        <button
          className="btn btn-ghost btn-sm text-ink"
          data-testid="world-lab-plant"
          disabled={!selectedPlot}
          onClick={() => selectedPlot && onAction("plant", { plotId: selectedPlot.plotId, crop: seed })}
          type="button"
        >
          Plant {seed}
        </button>
        <button
          className="btn btn-ghost btn-sm text-ink"
          data-testid="world-lab-water"
          disabled={!selectedPlot}
          onClick={() => selectedPlot && onAction("water", { plotId: selectedPlot.plotId })}
          type="button"
        >
          Water
        </button>
        <button
          className="btn btn-ghost btn-sm text-ink"
          data-testid="world-lab-harvest"
          disabled={!selectedPlot}
          onClick={() => selectedPlot && onAction("harvest", { plotId: selectedPlot.plotId })}
          type="button"
        >
          Harvest
        </button>
      </div>
    </section>
  );
}

/** Active dialogue line with host-provided choices, plus the focused NPC's trades. */
export function DialogueTrades({
  dialogue,
  dialogueChoices,
  focusTrades,
  onAction,
  onDialogueChoice,
}: {
  dialogue: { npcName: string; line: string } | null;
  dialogueChoices: DialogueChoice[];
  focusTrades: { npcId: string; trades: Array<{ id: string; label: string; remaining?: number }> } | null;
  onAction: SendAction;
  onDialogueChoice: (choice: DialogueChoice) => void;
}) {
  return (
    <section className={`${CARD_CLASS} hm-dialogue`}>
      {dialogue ? (
        <p aria-live="polite" className="text-sm text-ink" data-testid="world-lab-dialogue" role="status">
          <span className="hm-nameplate">{dialogue.npcName}</span> <span>{dialogue.line}</span>
        </p>
      ) : null}
      {dialogue && dialogueChoices.length > 0 ? (
        <div
          aria-label="Dialogue choices"
          className="mt-2 flex flex-wrap gap-2"
          data-testid="world-lab-dialogue-choices"
          role="group"
        >
          {dialogueChoices.map((choice) => (
            <button
              className="btn btn-ghost btn-sm text-ink"
              data-testid={`world-lab-dialogue-choice-${choice.id}`}
              key={choice.id}
              onClick={() => onDialogueChoice(choice)}
              type="button"
            >
              {choice.label}
            </button>
          ))}
        </div>
      ) : null}
      {focusTrades ? (
        <div
          className={`${dialogue ? "mt-3 border-t border-white/10 pt-3" : ""} flex flex-wrap items-center gap-2`}
          data-testid="world-lab-trades"
        >
          <span className="text-2xs font-semibold tracking-wide text-muted uppercase">Trades</span>
          {focusTrades.trades.map((trade) => {
            const soldOut = trade.remaining === 0;
            return (
              <span className="inline-flex items-center gap-1.5" key={trade.id}>
                <button
                  className="rounded-full border border-white/10 bg-black/25 px-2.5 py-1 text-xs font-semibold text-ink transition hover:bg-white/10 disabled:opacity-40"
                  data-testid={`world-lab-trade-${trade.id}`}
                  disabled={soldOut}
                  onClick={() => onAction("trade", { npcId: focusTrades.npcId, tradeId: trade.id })}
                  type="button"
                >
                  {trade.label}
                </button>
                {typeof trade.remaining === "number" ? (
                  <span
                    className={`font-mono text-2xs ${soldOut ? "text-warn" : "text-muted"}`}
                    data-testid={`world-lab-trade-stock-${trade.id}`}
                  >
                    {soldOut ? "Sold out" : `${trade.remaining} left`}
                  </span>
                ) : null}
              </span>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
