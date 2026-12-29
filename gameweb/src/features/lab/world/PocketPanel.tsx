import { Coins, Leaf, Wheat } from "lucide-react";
import {
  hourLabel,
  ownedToolUpgrades,
  preparedDishes,
  preparedDishesText,
  seedOptionsFor,
  shippableItems,
  toolHudLabel,
  toolUpgradeLabel,
} from "./helpers";
import { CARD_CLASS } from "./styles";
import {
  SEED_CROPS,
  type CalendarView,
  type SeedCrop,
  type SendAction,
  type ShipmentView,
  type ToolUpgradeView,
  type ToolView,
  type WorldInfo,
} from "./types";

/** Pocket card: coins, seed inventory, energy, owned tools, shipping and the Garden seed picker. */
export function PocketPanel({
  activeWorld,
  selfCoins,
  selfInventory,
  selfEnergy,
  selfTools,
  selfToolUpgrades = [],
  equippedTool,
  seed,
  onSeedChange,
  onAction,
  calendar = null,
  shipment = null,
}: {
  activeWorld: WorldInfo | null;
  selfCoins: number | null;
  selfInventory: Record<string, number>;
  selfEnergy: { current: number; max: number } | null;
  selfTools: ToolView[];
  /** Host-configured upgrade offers; only offers for owned source tools render. */
  selfToolUpgrades?: ToolUpgradeView[];
  equippedTool: string | null;
  seed: SeedCrop;
  onSeedChange: (seed: SeedCrop) => void;
  onAction: SendAction;
  calendar?: CalendarView | null;
  shipment?: ShipmentView | null;
}) {
  const cropTable = activeWorld?.cropTable;
  const calendarMode = Boolean(activeWorld?.calendar && cropTable);
  const seedOptions = seedOptionsFor(activeWorld);
  const ownedUpgrades = ownedToolUpgrades(selfTools, selfToolUpgrades);
  const selectedSeed = seedOptions.some((option) => option.id === seed) ? seed : (seedOptions[0]?.id ?? seed);
  const seedInventoryText = calendarMode
    ? `Pocket: ${seedOptions
        .map(({ id }) => {
          const crop = cropTable?.[id];
          return `${crop?.name ?? id} ${selfInventory[crop?.seedItem ?? id] ?? 0}`;
        })
        .join(" · ")}`
    : `Pocket: ${SEED_CROPS.map((crop) => `${crop} × ${selfInventory[crop] ?? 0}`).join(" · ")}`;
  // Harvested produce lives in the same pocket as seeds; show it alongside the
  // seed counts once there is something to ship or hand in.
  const produceText = calendarMode
    ? (cropTable
        ? Object.values(cropTable)
            .filter((crop) => (selfInventory[crop.harvestItem] ?? 0) > 0)
            .map((crop) => `${crop.name || crop.id} ×${selfInventory[crop.harvestItem] ?? 0}`)
        : []
      ).join(" · ")
    : "";
  // Owned cooked dishes follow seeds and produce without changing either when none are owned.
  const dishText = preparedDishesText(preparedDishes(activeWorld?.cooking, selfInventory));
  const inventoryText = [seedInventoryText, produceText, dishText]
    .filter((part) => part.length > 0)
    .join(" · ");
  const shipping = calendarMode ? activeWorld?.shipping : undefined;
  const shippingOpen = calendar !== null && shipping !== undefined && calendar.hour < shipping.cutoffHour;
  const shippable = shippableItems(activeWorld, selfInventory);
  return (
    <section className={CARD_CLASS} data-testid="world-lab-pocket">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-2xs font-semibold tracking-wide text-muted uppercase">Pocket</h2>
        {selfCoins !== null ? (
          <p className="hm-purse font-mono text-xs text-mint-ink" data-testid="world-lab-coins">
            <Coins aria-hidden="true" size={13} />
            Coins {selfCoins}
          </p>
        ) : null}
      </div>
      <p className="mt-1.5 font-mono text-xs text-muted" data-testid="world-lab-inventory">
        {inventoryText}
      </p>
      {selfEnergy ? (
        <div className="mt-2">
          <div
            aria-label="Energy"
            aria-valuemax={selfEnergy.max}
            aria-valuemin={0}
            aria-valuenow={selfEnergy.current}
            className="hm-energy-track h-1.5 overflow-hidden rounded-full bg-white/10"
            role="progressbar"
          >
            <span
              className="hm-energy-fill block h-full rounded-full bg-mint-ink transition-[width]"
              style={{
                width: `${Math.max(0, Math.min(100, (selfEnergy.current / selfEnergy.max) * 100))}%`,
              }}
            />
          </div>
          <p className="hm-energy-line mt-1 font-mono text-2xs text-mint-ink" data-testid="world-lab-energy">
            <Leaf aria-hidden="true" size={12} />
            Energy {selfEnergy.current.toFixed(1)} / {selfEnergy.max}
            {activeWorld?.energy
              ? ` · plant ${activeWorld.energy.plantCost} · water ${activeWorld.energy.waterCost} · harvest ${activeWorld.energy.harvestCost} · ${
                  calendarMode ? "daily stamina" : `+${activeWorld.energy.regenPerSecond}/s`
                }`
              : ""}
          </p>
        </div>
      ) : null}
      {calendarMode && shipping !== undefined && (shippable.length > 0 || (shipment?.value ?? 0) > 0) ? (
        <div className="mt-2 border-t border-white/10 pt-2" data-testid="world-lab-shipping">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-2xs font-semibold tracking-wide text-muted uppercase">Shipping</h2>
            <p className="font-mono text-xs text-mint-ink" data-testid="world-lab-shipping-value">
              Shipping: {shipment?.value ?? 0} coins pending
            </p>
          </div>
          <p className="mt-1 font-mono text-2xs text-muted" data-testid="world-lab-shipping-status">
            {calendar
              ? shippingOpen
                ? `Shipping open · closes at ${hourLabel(shipping.cutoffHour)}`
                : `Shipping closed · cutoff ${hourLabel(shipping.cutoffHour)}`
              : "Shipping status pending"}
          </p>
          {shippable.length > 0 ? (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {shippable.map((entry) => (
                <button
                  className="rounded-full border border-white/10 bg-black/25 px-2.5 py-1 text-xs font-semibold text-ink transition hover:bg-white/10 disabled:opacity-40"
                  data-testid={`world-lab-ship-${entry.item}`}
                  disabled={!shippingOpen}
                  key={`${entry.kind}-${entry.id}`}
                  onClick={() => onAction("ship", { item: entry.item, count: 1 })}
                  type="button"
                >
                  Ship {entry.name} (+{entry.sellPrice})
                </button>
              ))}
            </div>
          ) : null}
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
      {ownedUpgrades.length > 0 ? (
        <div
          aria-label="Tool upgrades"
          className="mt-2 flex flex-wrap gap-1.5"
          data-testid="world-lab-tool-upgrades"
          role="group"
        >
          {ownedUpgrades.map(({ tool, upgrade }) => {
            const label = toolUpgradeLabel(tool.name, upgrade);
            return (
              <button
                aria-label={label}
                className="rounded-full border border-mint-ink/40 bg-mint-ink/10 px-2.5 py-1 text-2xs font-semibold text-mint-ink transition hover:bg-mint-ink/20 focus-visible:outline-2 focus-visible:outline-mint-ink"
                data-testid={`world-lab-tool-upgrade-${upgrade.fromToolId}`}
                key={upgrade.fromToolId}
                onClick={() => onAction("upgradeTool", { toolId: upgrade.toToolId })}
                type="button"
              >
                {label}
              </button>
            );
          })}
        </div>
      ) : null}
      {activeWorld?.kind === "garden" ? (
        <label
          className="hm-satchel mt-2 flex items-center justify-between gap-2 text-2xs font-semibold text-muted"
          htmlFor="world-lab-seed"
        >
          <span className="hm-satchel-label">
            <Wheat aria-hidden="true" size={14} />
            Seed
          </span>
          <select
            className="rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-xs text-ink"
            data-testid="world-lab-seed"
            id="world-lab-seed"
            onChange={(event) => {
              const next = event.target.value;
              if (!seedOptions.some((option) => option.id === next)) return;
              onSeedChange(next);
            }}
            value={selectedSeed}
          >
            {seedOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </section>
  );
}
