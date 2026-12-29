import {
  Apple,
  Carrot,
  Cherry,
  Check,
  Citrus,
  Clock,
  Coins,
  Grape,
  Leaf,
  Milestone,
  Repeat2,
  Salad,
  Soup,
  Sprout,
  Wheat,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { itemLabel } from "./helpers";
import { CARD_CLASS } from "./styles";
import type { QuestView, WorldInfo } from "./types";

/** Item glyphs for request chips: a seed/crop/dish family, with a leaf fallback for unknown produce. */
function itemGlyph(item: string): LucideIcon {
  const id = item.toLowerCase();
  if (/seed/.test(id)) return Sprout;
  if (/carrot/.test(id)) return Carrot;
  if (/corn/.test(id)) return Wheat;
  if (/tomato|strawberr|cherr/.test(id)) return Cherry;
  if (/grape/.test(id)) return Grape;
  if (/apple/.test(id)) return Apple;
  if (/citrus|orange|lemon/.test(id)) return Citrus;
  if (/soup|stew/.test(id)) return Soup;
  if (/salad/.test(id)) return Salad;
  return Leaf;
}

function ItemGlyph({ item }: { item: string }) {
  const Icon = itemGlyph(item);
  return <Icon aria-hidden="true" className="hm-request-glyph" size={13} />;
}

/** Display name for a quest item, preferring the world's crop names and title-casing legacy ids. */
function questItemLabel(world: WorldInfo | null | undefined, item: string): string {
  const label = itemLabel(world, item);
  if (label !== item) return label;
  return item
    .replace(/[-_]+/g, " ")
    .trim()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

interface QuestNeedView {
  item: string;
  count: number;
  have: number;
}

/** Single-item or multi-objective requirements, capped at the target like the host's row. */
function questNeeds(quest: QuestView): QuestNeedView[] {
  if (quest.items && quest.items.length > 0) {
    return quest.items.map((entry) => ({
      item: entry.item,
      count: entry.count,
      have: Math.max(0, Math.min(entry.have, entry.count)),
    }));
  }
  if (!quest.item) return [];
  const count = quest.count ?? 0;
  return [{ item: quest.item, count, have: Math.max(0, Math.min(quest.have ?? 0, count)) }];
}

/** Compact countdown for timed requests; seconds under a minute, then m/s and h/m. */
function timerLabel(remainingSeconds: number): string {
  const total = Math.max(0, Math.ceil(remainingSeconds));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) {
    const seconds = total % 60;
    return seconds === 0 ? `${minutes}m` : `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  }
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

function RequestPips({ need }: { need: QuestNeedView }) {
  if (need.count <= 0) return null;
  if (need.count > 6) {
    return (
      <span aria-hidden="true" className="hm-request-bar">
        <span
          className="hm-request-bar-fill"
          style={{ width: `${Math.round((need.have / need.count) * 100)}%` }}
        />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className="hm-request-pips">
      {Array.from({ length: need.count }, (_, index) => (
        <span className={`hm-request-pip${index < need.have ? " is-filled" : ""}`} key={index} />
      ))}
    </span>
  );
}

/**
 * Active and completed host requests for the current player, as a compact storybook request card:
 * villager + state, title, item glyph/pips with `have/count`, and icon-led reward chips.
 * It reads host quest rows only; step, timer, repeatable and reward fields come straight from the host.
 */
export function QuestTracker({
  quests,
  activeWorld = null,
}: {
  quests: QuestView[];
  /** World catalog used only to resolve item display names; never for quest state. */
  activeWorld?: WorldInfo | null;
}) {
  const activeQuestCount = quests.filter((quest) => quest.status === "active").length;
  return (
    <section
      aria-labelledby="world-lab-requests-title"
      className={`${CARD_CLASS} hm-requests`}
      data-testid="world-lab-quests"
    >
      <div className="hm-requests-head">
        <h2 className="hm-requests-title" id="world-lab-requests-title">
          Requests
        </h2>
        <span className="hm-requests-count">
          {activeQuestCount > 0 ? `${activeQuestCount} open` : "All done"}
        </span>
      </div>
      <ul className="hm-request-list">
        {quests.map((quest) => {
          const done = quest.status === "done";
          const needs = questNeeds(quest);
          const rewardItems = Object.entries(quest.reward.items ?? {});
          const rewardCoins = typeof quest.reward.coins === "number" ? quest.reward.coins : null;
          const rewardEnergy = typeof quest.reward.energy === "number" ? quest.reward.energy : null;
          const hasRewards = rewardItems.length > 0 || rewardCoins !== null || rewardEnergy !== null;
          const hasStep = typeof quest.step === "number" && typeof quest.stepCount === "number";
          const hasTimer = typeof quest.remainingSeconds === "number";
          return (
            <li
              className={`hm-request${done ? " is-done" : ""}`}
              data-testid={`world-lab-quest-${quest.npcId}-${quest.questId}`}
              key={`${quest.npcId}:${quest.questId}`}
            >
              <div className="hm-request-head">
                <span className="hm-request-from">{quest.npcName}</span>
                <span className="hm-request-state">{done ? "Done" : "Open"}</span>
                {quest.repeatable ? (
                  <span className="hm-request-repeat" title="Repeatable quest">
                    <Repeat2 aria-hidden="true" size={12} />
                    <span className="sr-only">Repeatable quest</span>
                  </span>
                ) : null}
              </div>
              <h3 className="hm-request-title">{quest.title}</h3>
              {done ? (
                <p className="hm-request-delivered">
                  <Check aria-hidden="true" size={13} strokeWidth={3} />
                  Delivered — thank you
                </p>
              ) : (
                <>
                  {needs.length > 0 ? (
                    <ul className="hm-request-needs">
                      {needs.map((need) => {
                        const label = questItemLabel(activeWorld, need.item);
                        return (
                          <li className="hm-request-need" key={need.item}>
                            <span className="hm-request-item">
                              <ItemGlyph item={need.item} />
                              <span className="hm-request-item-name">{label}</span>
                            </span>
                            <RequestPips need={need} />
                            <span
                              aria-label={`Have ${need.have} of ${need.count} ${label}`}
                              className="hm-request-have"
                            >
                              {need.have}/{need.count}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                  {hasRewards ? (
                    <ul aria-label="Reward" className="hm-request-rewards">
                      {rewardItems.map(([item, count]) => {
                        const label = questItemLabel(activeWorld, item);
                        return (
                          <li
                            className="hm-request-chip"
                            key={item}
                            title={`${label} ×${count}`}
                          >
                            <ItemGlyph item={item} />
                            <span className="hm-request-chip-name">{label}</span>
                            <span className="hm-request-chip-count">×{count}</span>
                          </li>
                        );
                      })}
                      {rewardCoins !== null ? (
                        <li
                          className="hm-request-chip hm-request-chip--coins"
                          title={`${rewardCoins} coins`}
                        >
                          <Coins aria-hidden="true" className="hm-request-glyph" size={13} />
                          <span className="hm-request-chip-count">{rewardCoins}</span>
                          <span className="sr-only"> coins</span>
                        </li>
                      ) : null}
                      {rewardEnergy !== null ? (
                        <li
                          className="hm-request-chip hm-request-chip--energy"
                          title={`${rewardEnergy} energy`}
                        >
                          <Zap aria-hidden="true" className="hm-request-glyph" size={13} />
                          <span className="hm-request-chip-count">+{rewardEnergy}</span>
                          <span className="sr-only"> energy</span>
                        </li>
                      ) : null}
                    </ul>
                  ) : null}
                  {hasStep || hasTimer ? (
                    <p className="hm-request-meta">
                      {hasStep ? (
                        <span className="hm-request-step">
                          <Milestone aria-hidden="true" size={12} />
                          Step {quest.step}/{quest.stepCount}
                        </span>
                      ) : null}
                      {hasTimer ? (
                        <span className="hm-request-timer">
                          <Clock aria-hidden="true" size={12} />
                          {timerLabel(quest.remainingSeconds ?? 0)} left
                        </span>
                      ) : null}
                    </p>
                  ) : null}
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
