import { questNeedsText, questRewardText, questStepText, questTimerText } from "./helpers";
import { CARD_CLASS } from "./styles";
import type { QuestView } from "./types";

/** Visual marker for repeatable quests (accept + complete again after a done cycle). */
function questRepeatableMark(quest: QuestView) {
  return quest.repeatable ? (
    <>
      {" "}
      <span
        aria-label="Repeatable quest"
        className="font-mono text-2xs text-muted"
        role="img"
        title="Repeatable quest"
      >
        ↻
      </span>
    </>
  ) : null;
}

/** Active and completed host quests for the current player. */
export function QuestTracker({ quests }: { quests: QuestView[] }) {
  const activeQuestCount = quests.filter((quest) => quest.status === "active").length;
  return (
    <section className={`${CARD_CLASS} hm-ledger`} data-testid="world-lab-quests">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-2xs font-semibold tracking-wide text-muted uppercase">Quests</h2>
        <span className="font-mono text-2xs text-muted">{activeQuestCount} active</span>
      </div>
      <ul className="mt-2 flex flex-col gap-1.5 text-xs">
        {quests.map((quest) => (
          <li data-testid={`world-lab-quest-${quest.npcId}-${quest.questId}`} key={`${quest.npcId}:${quest.questId}`}>
            {quest.status === "done" ? (
              <span className="text-mint-ink">
                ✓ {quest.title}
                {questRepeatableMark(quest)}
              </span>
            ) : (
              <>
                <span className="font-semibold">{quest.title}</span>
                {questRepeatableMark(quest)}
                <span className="text-muted">
                  {" "}
                  — {questStepText(quest)}
                  {questNeedsText(quest)} · reward {questRewardText(quest)}
                  {questTimerText(quest)}
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
