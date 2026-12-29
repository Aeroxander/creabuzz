import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { HmItemIcon, type HmItemIconKind } from "./HmItemIcon";
import {
  hourLabel,
  ownedToolUpgrades,
  pocketInventoryEntries,
  seedOptionsFor,
  toolHudLabel,
  toolUpgradeLabel,
  type PocketInventoryEntry,
} from "./helpers";
import { CARD_CLASS } from "./styles";
import type {
  CalendarView,
  SeedCrop,
  SendAction,
  ShipmentView,
  ToolUpgradeView,
  ToolView,
  WorldInfo,
} from "./types";

/** Icon kind for one Pocket entry. */
function entryIconKind(entry: PocketInventoryEntry): HmItemIconKind {
  if (entry.kind === "seed") return "seed";
  if (entry.kind === "produce") return "produce";
  if (entry.kind === "dish") return "dish";
  return "ui";
}

/** A stable slug for a slot test id, e.g. "seed:turnip" -> "seed-turnip". */
function slotSlug(key: string): string {
  return key.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "");
}

/** Display label for a legacy lowercase seed option ("turnip" -> "Turnip"). */
function sentenceCase(text: string): string {
  return text.length > 0 ? `${text[0]!.toUpperCase()}${text.slice(1)}` : text;
}

/** One Pocket page: two rows of five icon slots, like a small inventory page. */
const POCKET_PAGE_SIZE = 10;

/**
 * Pocket card: the farm-sim inventory.
 *
 * Owned items are shown as icon slots with stack counts (seed packets first, then produce, dishes and
 * any other host items) rather than a dot-separated text list. Selecting a slot fills the description
 * strip below; selecting a seed packet also arms it for planting. Tools sit on a belt and owned
 * upgrade offers show as coin-priced tool slots. Coins, energy, shipping and the seed picker stay
 * compact so the card reads as an inventory a player can scan at a glance.
 */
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
  const selectedSeedLabel = sentenceCase(
    seedOptions.find((option) => option.id === selectedSeed)?.label ?? selectedSeed,
  );
  const entries = useMemo(
    () => pocketInventoryEntries(activeWorld, selfInventory),
    [activeWorld, selfInventory],
  );
  const activeSeedKey = entries.find((entry) => entry.kind === "seed" && entry.seedId === selectedSeed)?.key ?? null;
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(entries.length / POCKET_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visibleEntries = entries.slice(
    (currentPage - 1) * POCKET_PAGE_SIZE,
    currentPage * POCKET_PAGE_SIZE,
  );

  // Keep the description strip on a real, owned item when the pocket changes (a seed is used up,
  // produce is shipped, a new item arrives, or the Garden seed picker changes).
  useEffect(() => {
    if (selectedKey && entries.some((entry) => entry.key === selectedKey)) {
      if (page > pageCount) setPage(pageCount);
      return;
    }
    const nextKey = activeSeedKey ?? entries[0]?.key ?? null;
    const nextIndex = entries.findIndex((entry) => entry.key === nextKey);
    setSelectedKey(nextKey);
    setPage(nextIndex >= 0 ? Math.floor(nextIndex / POCKET_PAGE_SIZE) + 1 : 1);
  }, [entries, selectedKey, activeSeedKey, page, pageCount]);

  const selectedEntry = entries.find((entry) => entry.key === selectedKey) ?? entries[0] ?? null;
  const selectedSeedCount = entries.find((entry) => entry.kind === "seed" && entry.seedId === selectedSeed)?.count ?? 0;
  const shipping = calendarMode ? activeWorld?.shipping : undefined;
  const shippingOpen = calendar !== null && shipping !== undefined && calendar.hour < shipping.cutoffHour;
  const shippingCutoff = shipping ? hourLabel(shipping.cutoffHour) : null;
  const pendingCoins = shipment?.value ?? 0;
  const shippableCount = entries.filter((entry) => entry.ship).length;
  const emptySlots = Math.max(0, POCKET_PAGE_SIZE - visibleEntries.length);
  const energyTitle = activeWorld?.energy
    ? `Planting costs ${activeWorld.energy.plantCost}, watering ${activeWorld.energy.waterCost}, harvesting ${activeWorld.energy.harvestCost}.${
        calendarMode ? "" : ` Regenerates ${activeWorld.energy.regenPerSecond} per second.`
      }`
    : undefined;
  const energyLabel = selfEnergy
    ? `Energy ${selfEnergy.current} of ${selfEnergy.max}.${energyTitle ? ` ${energyTitle}` : ""}`
    : undefined;
  const energyPercent = selfEnergy
    ? Math.max(0, Math.min(100, (selfEnergy.current / selfEnergy.max) * 100))
    : 0;

  return (
    <section className={`${CARD_CLASS} hm-pocket`} data-testid="world-lab-pocket">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-2xs font-semibold tracking-wide text-muted uppercase">Pocket</h2>
        {selfCoins !== null ? (
          <p
            aria-label={`${selfCoins} coins`}
            className="hm-purse"
            data-testid="world-lab-coins"
            title={`${selfCoins} coins`}
          >
            <HmItemIcon item="coin" kind="ui" size={15} />
            <span>{selfCoins}</span>
          </p>
        ) : null}
      </div>

      <div
        aria-label="Pocket inventory"
        className="hm-inventory"
        data-testid="world-lab-inventory"
        role="group"
      >
        {visibleEntries.map((entry) => {
          const seedSelected = entry.kind === "seed" && entry.seedId === selectedSeed;
          // Only the item shown in the description strip gets the selection ring; the armed seed
          // stays visible in the Seed picker row even when the player inspects produce or a dish.
          const selected = selectedKey === entry.key;
          return (
            <button
              aria-label={`${entry.label}, ${entry.count} in pocket.${seedSelected ? " Selected for planting." : ""}`}
              aria-pressed={selected}
              className="hm-inv-slot"
              data-item={entry.item}
              data-testid={`world-lab-item-${slotSlug(entry.key)}`}
              key={entry.key}
              onClick={() => {
                setSelectedKey(entry.key);
                if (entry.kind === "seed" && entry.seedId) onSeedChange(entry.seedId);
              }}
              title={entry.label}
              type="button"
            >
              <HmItemIcon item={entry.item} kind={entryIconKind(entry)} size={30} />
              <span aria-hidden="true" className="hm-slot-count">
                {entry.count}
              </span>
            </button>
          );
        })}
        {Array.from({ length: emptySlots }, (_, index) => (
          <span aria-hidden="true" className="hm-inv-slot hm-inv-slot-empty" key={`hm-empty-slot-${index}`} />
        ))}
      </div>
      {pageCount > 1 ? (
        <div className="hm-inventory-pager">
          <button
            aria-label="Previous pocket page"
            className="hm-pager-btn"
            data-testid="world-lab-inventory-prev"
            disabled={currentPage <= 1}
            onClick={() => {
              const nextPage = Math.max(1, currentPage - 1);
              setPage(nextPage);
              setSelectedKey(entries[(nextPage - 1) * POCKET_PAGE_SIZE]?.key ?? null);
            }}
            type="button"
          >
            <ChevronLeft aria-hidden="true" size={15} />
          </button>
          <span aria-live="polite" className="hm-pager-label">
            Page {currentPage} of {pageCount}
          </span>
          <button
            aria-label="Next pocket page"
            className="hm-pager-btn"
            data-testid="world-lab-inventory-next"
            disabled={currentPage >= pageCount}
            onClick={() => {
              const nextPage = Math.min(pageCount, currentPage + 1);
              setPage(nextPage);
              setSelectedKey(entries[(nextPage - 1) * POCKET_PAGE_SIZE]?.key ?? null);
            }}
            type="button"
          >
            <ChevronRight aria-hidden="true" size={15} />
          </button>
        </div>
      ) : null}

      {selectedEntry ? (
        <div className="hm-item-detail" data-testid="world-lab-item-detail">
          <div className="hm-item-detail-head">
            <span className="hm-item-detail-icon" aria-hidden="true">
              <HmItemIcon item={selectedEntry.item} kind={entryIconKind(selectedEntry)} size={30} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="hm-item-detail-title">
                <span className="hm-item-detail-name">{selectedEntry.label}</span>
                <span className="hm-item-detail-count">×{selectedEntry.count}</span>
                {selectedEntry.kind === "seed" && selectedEntry.seedId === selectedSeed ? (
                  <span className="hm-item-detail-tag">Planting</span>
                ) : null}
              </div>
              <p className="hm-item-detail-note">{selectedEntry.description}</p>
            </div>
          </div>
          {selectedEntry.ship && shipping !== undefined ? (
            <div className="hm-item-detail-actions">
              <button
                aria-label={`Ship ${selectedEntry.label} for ${selectedEntry.ship.sellPrice} coins`}
                className="btn btn-ghost btn-sm hm-ship-btn"
                data-testid={`world-lab-ship-${selectedEntry.ship.item}`}
                disabled={!shippingOpen}
                onClick={() =>
                  selectedEntry.ship &&
                  onAction("ship", { item: selectedEntry.ship.item, count: 1 })
                }
                title={
                  shippingOpen
                    ? `Ship one ${selectedEntry.label} for ${selectedEntry.ship.sellPrice} coins`
                    : `Shipping is closed. The bin closes at ${shippingCutoff ?? "the cutoff"}.`
                }
                type="button"
              >
                <HmItemIcon item="basket" kind="ui" size={17} />
                <span>Ship</span>
                <span className="hm-ship-price">
                  <HmItemIcon item="coin" kind="ui" size={12} />
                  +{selectedEntry.ship.sellPrice}
                </span>
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="hm-item-detail hm-item-detail-empty" data-testid="world-lab-item-detail">
          Nothing in your pocket yet.
        </p>
      )}

      {selfEnergy ? (
        <div className="hm-energy">
          <div className="hm-energy-head">
            <span className="hm-energy-caption">
              <HmItemIcon item="leaf" kind="ui" size={14} />
              Energy
            </span>
            <span
              aria-label={energyLabel}
              className="hm-energy-value"
              data-testid="world-lab-energy"
              title={energyTitle}
            >
              {Math.round(selfEnergy.current)} / {selfEnergy.max}
            </span>
          </div>
          <div
            aria-label={energyLabel}
            aria-valuemax={selfEnergy.max}
            aria-valuemin={0}
            aria-valuenow={selfEnergy.current}
            className="hm-energy-track"
            role="progressbar"
            title={energyTitle}
          >
            <span className="hm-energy-fill block h-full rounded-full" style={{ width: `${energyPercent}%` }} />
          </div>
        </div>
      ) : null}

      {calendarMode && shipping !== undefined && (shippableCount > 0 || pendingCoins > 0) ? (
        <div
          className="hm-shipping"
          data-testid="world-lab-shipping"
          title={`Shipping bin. ${shippingOpen ? `Open until ${shippingCutoff}.` : `Closed after the ${shippingCutoff} cutoff.`} ${pendingCoins} coins pending.`}
        >
          <span className="hm-shipping-label">
            <HmItemIcon item="basket" kind="ui" size={17} />
            Shipping
          </span>
          <span
            className={`hm-shipping-chip ${shippingOpen ? "hm-shipping-chip--open" : "hm-shipping-chip--closed"}`}
            data-testid="world-lab-shipping-status"
          >
            {shippingOpen ? "Open" : "Closed"}
          </span>
          <span
            aria-label={`${pendingCoins} coins pending from shipped items`}
            className="hm-shipping-coins"
            data-testid="world-lab-shipping-value"
            title={`${pendingCoins} coins pending from shipped items`}
          >
            <HmItemIcon item="coin" kind="ui" size={14} />
            <span>{pendingCoins}</span>
          </span>
        </div>
      ) : null}

      {selfTools.length > 0 ? (
        <div className="hm-belt-wrap">
          <span className="hm-belt-caption">Tools</span>
          <div className="hm-belt">
            <div aria-label="Tool belt" className="hm-belt-group" data-testid="world-lab-tools" role="group">
              {selfTools.map((tool) => {
                const active = tool.id === equippedTool;
                const label = toolHudLabel(tool);
                const usesLeft =
                  typeof tool.uses === "number" && typeof tool.usesLeft === "number" ? tool.usesLeft : null;
                const content = (
                  <>
                    <HmItemIcon item={tool.id} kind="tool" size={26} />
                    {usesLeft !== null ? (
                      <span aria-hidden="true" className="hm-slot-count">
                        {usesLeft}
                      </span>
                    ) : null}
                  </>
                );
                return equippedTool ? (
                  <button
                    aria-label={label}
                    aria-pressed={active}
                    className="hm-belt-slot"
                    data-testid={`world-lab-tool-${tool.id}`}
                    key={tool.id}
                    onClick={() => onAction("equipTool", { toolId: tool.id })}
                    title={label}
                    type="button"
                  >
                    {content}
                  </button>
                ) : (
                  <span
                    aria-label={label}
                    className="hm-belt-slot hm-belt-slot-static"
                    data-testid={`world-lab-tool-${tool.id}`}
                    key={tool.id}
                    role="img"
                    title={label}
                  >
                    {content}
                  </span>
                );
              })}
            </div>
            {ownedUpgrades.length > 0 ? (
              <div
                aria-label="Tool upgrades"
                className="hm-belt-group"
                data-testid="world-lab-tool-upgrades"
                role="group"
              >
                {ownedUpgrades.map(({ tool, upgrade }) => {
                  const label = toolUpgradeLabel(tool.name, upgrade);
                  return (
                    <button
                      aria-label={label}
                      className="hm-belt-slot hm-belt-slot-upgrade"
                      data-testid={`world-lab-tool-upgrade-${upgrade.fromToolId}`}
                      key={upgrade.fromToolId}
                      onClick={() => onAction("upgradeTool", { toolId: upgrade.toToolId })}
                      title={label}
                      type="button"
                    >
                      <HmItemIcon item={upgrade.toToolId} kind="tool" size={26} />
                      <span aria-hidden="true" className="hm-slot-cost">
                        <HmItemIcon item="coin" kind="ui" size={11} />
                        {upgrade.cost}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {activeWorld?.kind === "garden" ? (
        <div className="hm-planting-wrap">
          <label className="hm-satchel hm-planting" htmlFor="world-lab-seed">
            <span className="hm-satchel-label">
              <HmItemIcon item={selectedSeed} kind="seed" size={24} />
              Seed
            </span>
            <span className="hm-planting-select">
              <select
                aria-label="Seed to plant"
                data-testid="world-lab-seed"
                id="world-lab-seed"
                onChange={(event) => {
                  const next = event.target.value;
                  if (!seedOptions.some((option) => option.id === next)) return;
                  onSeedChange(next);
                  const nextKey = entries.find((entry) => entry.kind === "seed" && entry.seedId === next)?.key;
                  setSelectedKey(nextKey ?? null);
                  const nextIndex = entries.findIndex((entry) => entry.key === nextKey);
                  if (nextIndex >= 0) setPage(Math.floor(nextIndex / POCKET_PAGE_SIZE) + 1);
                }}
                title={
                  selectedSeedCount > 0
                    ? `${selectedSeedCount} ${selectedSeedLabel} seeds in your pocket`
                    : `No ${selectedSeedLabel} seeds in your pocket`
                }
                value={selectedSeed}
              >
                {seedOptions.map((option) => {
                  const count = entries.find((entry) => entry.kind === "seed" && entry.seedId === option.id)?.count ?? 0;
                  return (
                    <option key={option.id} value={option.id}>
                      {sentenceCase(option.label)}
                      {count > 0 ? ` (${count})` : ""}
                    </option>
                  );
                })}
              </select>
              <span
                aria-label={`${selectedSeedCount} in pocket`}
                className="hm-planting-count"
                title={`${selectedSeedCount} ${selectedSeedLabel} seeds in your pocket`}
              >
                ×{selectedSeedCount}
              </span>
            </span>
          </label>
          {selectedSeedCount === 0 ? (
            <p className="hm-planting-empty" role="status">
              No {selectedSeedLabel} seeds in your pocket. Pip sells seed packets in the Plaza.
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
