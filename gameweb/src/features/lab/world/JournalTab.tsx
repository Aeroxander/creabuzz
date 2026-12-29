import {
  BadgeCheck,
  CalendarDays,
  Check,
  CloudRain,
  CloudSun,
  Feather,
  HandHeart,
  Hourglass,
  Leaf,
  Mail,
  Package,
  ScrollText,
  ShoppingBasket,
  Sparkles,
  Sprout,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { HmHearts } from "./HmHearts";
import {
  BRAM_LETTER,
  CHAPTER_ONE,
  LATER_CHAPTERS,
  VILLAGE_NAME,
  chapterSeasonLabel,
  companionCards,
  journalGoals,
  laterChapterStatus,
  todayInValley,
  villagerCards,
  type JournalGoalId,
} from "./story";
import type {
  CalendarView,
  FriendshipView,
  NpcView,
  QuestView,
  ShipmentView,
  WorldInfo,
} from "./types";

const GOAL_ICONS: Record<JournalGoalId, LucideIcon> = {
  seeds: Sprout,
  harvest: ShoppingBasket,
  bram: HandHeart,
  shipping: Package,
};

/**
 * Journal menu tab: the story page of the menu. It presents the valley premise, Bram's opening letter,
 * Chapter 1 with live-derived goals, today's almanac, the five villagers and the Biscuit
 * companion card. Every piece of progress shown here is read from the host's interest payload
 * or the world catalog; nothing is stored locally.
 */
export function JournalTab({
  activeWorld,
  calendar,
  npcs,
  quests,
  inventory,
  shipment,
  friendship = [],
}: {
  activeWorld: WorldInfo | null;
  calendar: CalendarView | null;
  npcs: NpcView[];
  quests: QuestView[];
  inventory: Record<string, number>;
  shipment: ShipmentView | null;
  /** Host-authoritative friendship rows; absent on hosts/worlds without the feature. */
  friendship?: FriendshipView[];
}) {
  const today = todayInValley(calendar);
  const goals = journalGoals({ world: activeWorld, inventory, quests, shipment });
  const cards = villagerCards(npcs, quests, friendship);
  const companions = companionCards(npcs, friendship);
  const doneCount = goals.filter((goal) => goal.done).length;
  const inHandCount = goals.filter((goal) => goal.state === "in-hand").length;
  const allDone = doneCount === goals.length;
  const TodayIcon = today.fallback ? CloudSun : today.rainy ? CloudRain : Sun;

  return (
    <div className="hm-journal" data-testid="world-lab-journal">
      <header className="hm-journal-masthead">
        <div className="hm-journal-masthead-copy">
          <p className="hm-journal-eyebrow">
            <Feather aria-hidden="true" size={13} />
            The Valley Journal
          </p>
          <h3 className="hm-journal-title">{VILLAGE_NAME}</h3>
          <p className="hm-journal-subtitle">Small kindnesses, gathered one basket at a time.</p>
        </div>
        <div className="hm-journal-today" data-testid="world-lab-journal-today">
          <span aria-hidden="true" className="hm-journal-today-icon">
            <TodayIcon size={20} />
          </span>
          <div className="hm-journal-today-copy">
            <p className="hm-journal-today-label">Today in the valley</p>
            <p className="hm-journal-today-date">{today.dateLine}</p>
            <p className="hm-journal-today-meta">
              {today.fallback
                ? "Follow the lanterns; they know the way."
                : [today.weekday, today.weather].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>
      </header>

      <section
        aria-labelledby="world-lab-journal-letter-title"
        className="hm-journal-letter"
        data-testid="world-lab-journal-letter"
      >
        <div className="hm-journal-letter-head">
          <h4 className="hm-journal-letter-title" id="world-lab-journal-letter-title">
            <Mail aria-hidden="true" size={15} />
            {BRAM_LETTER.title}
          </h4>
          <span aria-hidden="true" className="hm-journal-letter-ornament">
            <Leaf size={13} />
          </span>
        </div>
        <p className="hm-journal-letter-greeting">{BRAM_LETTER.greeting}</p>
        {BRAM_LETTER.paragraphs.map((paragraph) => (
          <p className="hm-journal-letter-body" key={paragraph}>
            {paragraph}
          </p>
        ))}
        <div className="hm-journal-letter-signoff">
          <div>
            <p className="hm-journal-signature">{BRAM_LETTER.signoff}</p>
            <p className="hm-journal-signature-role">{BRAM_LETTER.signoffRole}</p>
          </div>
          <span aria-hidden="true" className="hm-journal-seal" title="Bram's seal">
            {BRAM_LETTER.seal}
          </span>
        </div>
      </section>

      <section
        aria-labelledby="world-lab-journal-chapter-1-title"
        className="hm-journal-chapter"
        data-testid="world-lab-journal-chapter-1"
      >
        <div className="hm-journal-chapter-head">
          <span className="hm-journal-ribbon">
            <span aria-hidden="true" className="hm-journal-ribbon-dot" />
            {CHAPTER_ONE.kicker}
          </span>
          <span className="hm-journal-chapter-season">
            <CalendarDays aria-hidden="true" size={12} />
            {chapterSeasonLabel(calendar)}
          </span>
        </div>
        <h4 className="hm-journal-chapter-title" id="world-lab-journal-chapter-1-title">
          {CHAPTER_ONE.title}
        </h4>
        {CHAPTER_ONE.paragraphs.map((paragraph) => (
          <p className="hm-journal-chapter-body" key={paragraph}>
            {paragraph}
          </p>
        ))}

        <div className="hm-journal-goals">
          <div className="hm-journal-goals-head">
            <h5 className="hm-journal-goals-title" id="world-lab-journal-goals-title">
              Kindnesses for the lanterns
            </h5>
            <span className="hm-journal-goals-tally">
              {inHandCount > 0 ? (
                <span className="hm-journal-goals-inhand">{inHandCount} in hand</span>
              ) : null}
              <span className="hm-journal-goals-count">
                {doneCount} of {goals.length}
              </span>
            </span>
          </div>
          <div
            aria-label="Chapter 1 progress"
            aria-valuemax={goals.length}
            aria-valuemin={0}
            aria-valuenow={doneCount}
            aria-valuetext={`${doneCount} of ${goals.length} goals done${inHandCount > 0 ? `, ${inHandCount} in hand` : ""}`}
            className="hm-journal-progress"
            role="progressbar"
          >
            <span
              className="hm-journal-progress-fill"
              style={{ width: `${Math.round((doneCount / goals.length) * 100)}%` }}
            />
          </div>
          <ul aria-labelledby="world-lab-journal-goals-title" className="hm-journal-goal-list">
            {goals.map((goal) => {
              const GoalIcon = GOAL_ICONS[goal.id];
              const stateClass = goal.done ? " is-done" : goal.state === "in-hand" ? " is-in-hand" : "";
              return (
                <li
                  className={`hm-journal-goal${stateClass}`}
                  data-done={goal.done ? "true" : "false"}
                  data-state={goal.state}
                  data-testid={`world-lab-journal-goal-${goal.id}`}
                  key={goal.id}
                >
                  <span aria-hidden="true" className="hm-journal-goal-icon">
                    {goal.done ? <Check size={15} strokeWidth={3} /> : <GoalIcon size={15} />}
                  </span>
                  <div className="hm-journal-goal-copy">
                    <p className="hm-journal-goal-title">{goal.title}</p>
                    <p className="hm-journal-goal-detail">{goal.detail}</p>
                  </div>
                  <span className={`hm-journal-goal-state${stateClass}`}>
                    {goal.done ? "Done" : goal.state === "in-hand" ? "In hand" : "To do"}
                  </span>
                </li>
              );
            })}
          </ul>
          {allDone ? (
            <p className="hm-journal-chapter-complete" data-testid="world-lab-journal-complete">
              <Sparkles aria-hidden="true" size={15} />
              Chapter complete — the lanterns are burning a little brighter.
            </p>
          ) : inHandCount > 0 ? (
            <p className="hm-journal-chapter-note hm-journal-chapter-note--inhand">
              A kindness is in hand — finish it to brighten the lane.
            </p>
          ) : (
            <p className="hm-journal-chapter-note">
              Every small kindness adds a little light to the lane.
            </p>
          )}
        </div>
      </section>

      <section aria-labelledby="world-lab-journal-villagers-title" className="hm-journal-villagers">
        <div className="hm-journal-section-head">
          <h4 className="hm-journal-section-title" id="world-lab-journal-villagers-title">
            Neighbours of the hollow
          </h4>
          <p className="hm-journal-section-sub">Five familiar faces, and where they are today.</p>
        </div>
        <ul className="hm-journal-villager-list">
          {cards.map((card) => {
            const requestText = card.request
              ? card.request.status === "active"
                ? card.request.count > 1
                  ? `${card.request.count} open requests — ${card.request.title}`
                  : `Has a request: ${card.request.title}`
                : `Errand complete: ${card.request.title}`
              : null;
            // One status line: live activity first, then the live request state when there is one.
            const statusText = [card.activity, requestText].filter(Boolean).join(" · ");
            const StatusIcon =
              card.request?.status === "active"
                ? ScrollText
                : card.request?.status === "done"
                  ? BadgeCheck
                  : Leaf;
            return (
              <li
                className="hm-journal-villager"
                data-testid={`world-lab-journal-villager-${card.key}`}
                key={card.key}
              >
                <span aria-hidden="true" className="hm-journal-villager-medallion">
                  {card.name.charAt(0)}
                </span>
                <div className="hm-journal-villager-copy">
                  <div className="hm-journal-villager-head">
                    <h5 className="hm-journal-villager-name">{card.name}</h5>
                    <span className="hm-journal-villager-role">{card.role}</span>
                    {card.friendship ? (
                      <span className="hm-journal-villager-hearts">
                        <HmHearts
                          hearts={card.friendship.hearts}
                          maxHearts={card.friendship.maxHearts}
                          name={card.name}
                          size={11}
                          testId={`world-lab-journal-friendship-${card.key}`}
                        />
                      </span>
                    ) : null}
                  </div>
                  <p className="hm-journal-villager-bio">{card.bio}</p>
                  {statusText ? (
                    <p
                      className="hm-journal-villager-status"
                      data-request-state={card.request?.status ?? undefined}
                    >
                      <StatusIcon aria-hidden="true" size={12} />
                      {statusText}
                    </p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section
        aria-labelledby="world-lab-journal-companions-title"
        className="hm-journal-villagers hm-journal-companions"
        data-testid="world-lab-journal-companions"
      >
        <div className="hm-journal-section-head">
          <h4 className="hm-journal-section-title" id="world-lab-journal-companions-title">
            Companions
          </h4>
          <p className="hm-journal-section-sub">The friends who follow the lane home.</p>
        </div>
        <ul className="hm-journal-villager-list">
          {companions.map((card) => (
            <li
              className="hm-journal-villager"
              data-testid={`world-lab-journal-companion-${card.key}`}
              key={card.key}
            >
              <span aria-hidden="true" className="hm-journal-villager-medallion">
                {card.name.charAt(0)}
              </span>
              <div className="hm-journal-villager-copy">
                <div className="hm-journal-villager-head">
                  <h5 className="hm-journal-villager-name">{card.name}</h5>
                  <span className="hm-journal-villager-role">{card.role}</span>
                  {card.friendship ? (
                    <span className="hm-journal-villager-hearts">
                      <HmHearts
                        hearts={card.friendship.hearts}
                        maxHearts={card.friendship.maxHearts}
                        name={card.name}
                        size={11}
                        testId={`world-lab-journal-friendship-${card.key}`}
                      />
                    </span>
                  ) : null}
                </div>
                <p className="hm-journal-villager-bio">{card.bio}</p>
                {card.activity ? (
                  <p className="hm-journal-villager-status">
                    <Leaf aria-hidden="true" size={12} />
                    {card.activity}
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section
        aria-labelledby="world-lab-journal-ahead-title"
        className="hm-journal-ahead"
        data-testid="world-lab-journal-ahead"
      >
        <div className="hm-journal-section-head">
          <h4 className="hm-journal-section-title" id="world-lab-journal-ahead-title">
            Ahead in the almanac
          </h4>
          <p className="hm-journal-section-sub">Pages still waiting for their seasons.</p>
        </div>
        <ul className="hm-journal-ahead-list">
          {LATER_CHAPTERS.map((chapter) => {
            const inSeason = laterChapterStatus(chapter, calendar) === "in-season";
            return (
              <li
                className={`hm-journal-ahead-card${inSeason ? " is-in-season" : ""}`}
                data-in-season={inSeason ? "true" : "false"}
                data-testid={`world-lab-journal-chapter-${chapter.number}-ahead`}
                key={chapter.number}
              >
                <div className="hm-journal-ahead-top">
                  <span className="hm-journal-ahead-number">Chapter {chapter.number}</span>
                  <span className="hm-journal-ahead-season">
                    <CalendarDays aria-hidden="true" size={11} />
                    {chapter.seasonLabel}
                  </span>
                  <span className="hm-journal-ahead-state">
                    <Hourglass aria-hidden="true" size={10} />
                    {inSeason ? "This season" : "Ahead"}
                  </span>
                </div>
                <p className="hm-journal-ahead-title">{chapter.title}</p>
                <p className="hm-journal-ahead-teaser">{chapter.teaser}</p>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
