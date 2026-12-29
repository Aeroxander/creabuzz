import { toolHudLabel } from "./helpers";
import { CARD_CLASS } from "./styles";
import { SEED_CROPS, type SeedCrop, type SendAction, type ToolView, type WorldInfo } from "./types";

/** Pocket card: coins, seed inventory, energy, owned tools and the Garden seed picker. */
export function PocketPanel({
  activeWorld,
  selfCoins,
  selfInventory,
  selfEnergy,
  selfTools,
  equippedTool,
  seed,
  onSeedChange,
  onAction,
}: {
  activeWorld: WorldInfo | null;
  selfCoins: number | null;
  selfInventory: Record<string, number>;
  selfEnergy: { current: number; max: number } | null;
  selfTools: ToolView[];
  equippedTool: string | null;
  seed: SeedCrop;
  onSeedChange: (seed: SeedCrop) => void;
  onAction: SendAction;
}) {
  return (
    <section className={CARD_CLASS} data-testid="world-lab-pocket">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-2xs font-semibold tracking-wide text-muted uppercase">Pocket</h2>
        {selfCoins !== null ? (
          <p className="font-mono text-xs text-mint-ink" data-testid="world-lab-coins">
            Coins {selfCoins}
          </p>
        ) : null}
      </div>
      <p className="mt-1.5 font-mono text-xs text-muted" data-testid="world-lab-inventory">
        Pocket: {SEED_CROPS.map((crop) => `${crop} × ${selfInventory[crop] ?? 0}`).join(" · ")}
      </p>
      {selfEnergy ? (
        <div className="mt-2">
          <div
            aria-label="Energy"
            aria-valuemax={selfEnergy.max}
            aria-valuemin={0}
            aria-valuenow={selfEnergy.current}
            className="h-1.5 overflow-hidden rounded-full bg-white/10"
            role="progressbar"
          >
            <span
              className="block h-full rounded-full bg-mint-ink transition-[width]"
              style={{
                width: `${Math.max(0, Math.min(100, (selfEnergy.current / selfEnergy.max) * 100))}%`,
              }}
            />
          </div>
          <p className="mt-1 font-mono text-2xs text-mint-ink" data-testid="world-lab-energy">
            Energy {selfEnergy.current.toFixed(1)} / {selfEnergy.max}
            {activeWorld?.energy
              ? ` · plant ${activeWorld.energy.plantCost} · water ${activeWorld.energy.waterCost} · harvest ${activeWorld.energy.harvestCost} · +${activeWorld.energy.regenPerSecond}/s`
              : ""}
          </p>
        </div>
      ) : null}
      {selfTools.length > 0 ? (
        equippedTool ? (
          <div
            aria-label="Equipped tool"
            className="mt-2 flex flex-wrap items-center gap-1.5"
            data-testid="world-lab-tools"
            role="group"
          >
            <span className="font-mono text-2xs text-mint-ink">Tools:</span>
            {selfTools.map((tool) => {
              const active = tool.id === equippedTool;
              return (
                <button
                  aria-pressed={active}
                  className={`rounded-full px-2 py-1 text-2xs font-semibold ${
                    active ? "bg-mint-ink text-night" : "bg-white/10 text-muted hover:bg-white/20"
                  }`}
                  data-testid={`world-lab-tool-${tool.id}`}
                  key={tool.id}
                  onClick={() => onAction("equipTool", { toolId: tool.id })}
                  type="button"
                >
                  {toolHudLabel(tool)}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="mt-2 font-mono text-2xs text-mint-ink" data-testid="world-lab-tools">
            Tools: {selfTools.map(toolHudLabel).join(" · ")}
          </p>
        )
      ) : null}
      {activeWorld?.kind === "garden" ? (
        <label
          className="mt-2 flex items-center justify-between gap-2 text-2xs font-semibold text-muted"
          htmlFor="world-lab-seed"
        >
          Seed
          <select
            className="rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-xs text-ink"
            data-testid="world-lab-seed"
            id="world-lab-seed"
            onChange={(event) => {
              const next = event.target.value as SeedCrop;
              if (!SEED_CROPS.includes(next)) return;
              onSeedChange(next);
            }}
            value={seed}
          >
            {SEED_CROPS.map((crop) => (
              <option key={crop} value={crop}>
                {crop}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </section>
  );
}
