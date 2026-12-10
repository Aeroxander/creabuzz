/**
 * The Projects scoreboard: who is moving, who is new, who keeps their promises, who is asking for help, and who is most
 * backed. One row per project and one tap per row. The score is weeks in a row, promises kept and open requests, never a
 * price. Where a project has a pot, its row also shows the money in it, its backers and what one Share gives, from the
 * record the server signed (`features/pot/lib/money-facts-view.ts`), and "Most backed" orders by those backers.
 *
 * The tabs are a tab row: one tab stop, Left/Right move between tabs and select them, Home/End go to the ends.
 */

import { Link } from "@tanstack/react-router";
import { CircleCheck, Flame, TrendingUp, Users } from "lucide-react";
import {
  type KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { ProjectMark } from "@/features/feed/ui/MovingNow";
import { formatRevenue, growthRateLine } from "@/features/launchpad/lib/growth";
import { type Launch, launchCoordinate } from "@/features/launchpad/models";
import { useKnownFollowers } from "@/features/launchpad/use-supporters";
import {
  BACKED_FAILED,
  BACKED_PARTIAL,
  backedGap,
  listMoney,
} from "@/features/pot/lib/money-facts-view";
import { focusLost } from "@/features/pot/lib/read-failure";
import {
  MoneyFactsLine,
  ListMoneyNote,
} from "@/features/pot/ui/MoneyFactsLine";
import { BackedByLine } from "@/features/pot/ui/FollowedBacks";
import { useFollowedBacks } from "@/features/pot/use-followed-backs";
import { useMoneyFacts } from "@/features/pot/use-money-facts";
import { tabKeyTarget } from "@/features/social/ui/tab-strip-keys";
import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";
import { MoreInfo } from "@/shared/ui/more-info";

import {
  type BoardTab,
  boardOrder,
  boardTabs,
  keptWords,
  streakWords,
  usersWords,
} from "../lib/leaderboard";
import { useLeaderboard } from "../use-leaderboard";

/** Rows a tab shows before "Show more". */
const ROWS = 10;

const EMPTY: Record<BoardTab, string> = {
  reliable: "Nothing ranked yet.",
  growing: "No live project has shared its numbers yet.",
  backed: "No project has opened to backers yet.",
  moving: "Nothing posted this week yet.",
  new: "No projects yet.",
  kept: "No promises kept yet.",
  help: "No requests for help right now.",
};

export function ProjectBoard({ launches }: { launches: readonly Launch[] }) {
  const board = useLeaderboard(launches);
  // Per project, the line about followers the reader follows; no entry when there are none.
  const knownFollowers = useKnownFollowers(board.projects);
  const money = useMoneyFacts(launches);
  // Per project, "Backed by Jo, who you follow": the same records, the people the reader follows.
  const followed = useFollowedBacks(money.records, {
    read: money.read,
    cut: money.cut,
  });
  const tabs = boardTabs(money.shown);
  const [picked, setTab] = useState<BoardTab>(tabs[0].id);
  // A tab that is no longer offered (no project has a pot any more) leaves the first one selected.
  const tab = tabs.some((t) => t.id === picked) ? picked : tabs[0].id;
  const [shown, setShown] = useState(ROWS);
  const tabButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const panel = useRef<HTMLDivElement>(null);
  const byCoordinate = useMemo(
    () =>
      new Map(
        launches.map((l) => [
          launchCoordinate(l.record.author, l.record.id),
          l.record,
        ]),
      ),
    [launches],
  );
  // The time is read with the records: a row's place does not change on every draw.
  const pots = useMemo(
    () =>
      money.records
        ? { records: money.records, now: Math.floor(Date.now() / 1000) }
        : undefined,
    [money.records],
  );
  const rows = useMemo(
    () => (board.scores ? boardOrder(board.scores, tab, pots) : []),
    [board.scores, tab, pots],
  );
  const drawn = rows.slice(0, shown);
  const lines = money.records
    ? listMoney(
        money.records,
        drawn.map((s) => s.coordinate),
        Math.floor(Date.now() / 1000),
      )
    : null;
  const gap =
    tab === "backed" && money.read
      ? backedGap(money.projects, money.read, money.cut)
      : null;
  // Try again found every record: its button is gone, so focus goes to the tab's panel.
  const retried = useRef(false);
  const failed = gap === "failed";
  useEffect(() => {
    if (!failed && retried.current) {
      retried.current = false;
      if (focusLost(document.activeElement, document.body))
        panel.current?.focus();
    }
  }, [failed]);
  if (launches.length === 0) return null;
  const pick = (next: BoardTab) => {
    setTab(next);
    setShown(ROWS);
  };
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = tabKeyTarget(event.key, index, tabs.length);
    if (target === null) return;
    event.preventDefault();
    tabButtons.current[target]?.focus();
    pick(tabs[target].id);
  };
  return (
    <section
      aria-labelledby="project-board-title"
      className="flex flex-col gap-3"
      data-testid="project-board"
    >
      <h2 className="text-base font-semibold" id="project-board-title">
        Scoreboard
      </h2>
      <div
        aria-label="Order projects by"
        className="flex flex-wrap gap-2"
        role="tablist"
      >
        {tabs.map((entry, index) => (
          <button
            aria-controls="project-board-panel"
            aria-selected={tab === entry.id}
            className={`rounded-full px-3 py-1 text-sm font-semibold max-sm:min-h-11 ${
              tab === entry.id
                ? "bg-primary text-primary-foreground"
                : "bg-foreground/[0.07] text-foreground/80 hover:bg-foreground/10"
            }`}
            data-testid={`project-board-tab-${entry.id}`}
            id={`project-board-tab-${entry.id}`}
            key={entry.id}
            onClick={() => pick(entry.id)}
            onKeyDown={(event) => onTabKey(event, index)}
            ref={(element) => {
              tabButtons.current[index] = element;
            }}
            role="tab"
            tabIndex={tab === entry.id ? 0 : -1}
            type="button"
          >
            {entry.label}
          </button>
        ))}
      </div>
      <div
        aria-labelledby={`project-board-tab-${tab}`}
        className="flex flex-col gap-3 outline-none"
        id="project-board-panel"
        ref={panel}
        role="tabpanel"
        tabIndex={-1}
      >
        {tab === "reliable" ? (
          <div
            className="flex flex-wrap items-center gap-2"
            data-testid="project-board-note"
          >
            <Chip icon={Flame}>Weeks in a row</Chip>
            <Chip icon={CircleCheck}>Promises kept</Chip>
            <div className="basis-full">
              <MoreInfo
                label="How ranking works"
                testId="project-board-ranking"
              >
                Ordered by weeks posted in a row and promises kept, then by the
                newest real update. A run of weeks counts once a project has
                answered at least two promises and kept at least as many as it
                missed.
              </MoreInfo>
            </div>
          </div>
        ) : null}
        {tab === "growing" ? (
          <div
            className="flex flex-wrap items-center gap-2"
            data-testid="project-board-note"
          >
            <Chip icon={TrendingUp}>Reported by the team</Chip>
            <div className="basis-full">
              <MoreInfo
                label="How growth is worked out"
                testId="project-board-growth"
              >
                Live projects that shared a users number in the last seven
                weeks, fastest growing first. The weekly rate compares the
                newest number with the oldest one from the five weeks before it,
                and needs at least ten users to start from. Nobody checks these
                numbers; each team reports its own.
              </MoreInfo>
            </div>
            {board.numbers === "partial" ? (
              <p
                className="basis-full text-xs text-muted-foreground"
                data-testid="project-board-numbers-partial"
                role="status"
              >
                Not every number could be read just now, so no growth rates are
                shown and some numbers may be missing. A project's page has its
                whole record.
              </p>
            ) : null}
          </div>
        ) : null}
        {tab === "backed" ? (
          <div
            className="flex flex-wrap items-center gap-2"
            data-testid="project-board-note"
          >
            <Chip icon={Users}>Different backers first</Chip>
            <div className="basis-full">
              <MoreInfo
                label="How backing is counted"
                testId="project-board-backed"
              >
                Projects with the most different people backing them come first,
                then those whose backers hold the most money. The project's own
                people are not counted. The figures come from the server's own
                reading of each project's money, and a project whose figures are
                more than a day old is left out.
              </MoreInfo>
            </div>
            {gap === "failed" ? (
              <p
                className="basis-full text-sm"
                data-testid="project-board-backed-failed"
                role="alert"
              >
                {BACKED_FAILED}{" "}
                <Button
                  onClick={() => {
                    retried.current = true;
                    money.retry();
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Try again
                </Button>
              </p>
            ) : gap === "partial" ? (
              <p
                className="basis-full text-xs text-muted-foreground"
                data-testid="project-board-backed-partial"
                role="status"
              >
                {BACKED_PARTIAL}
              </p>
            ) : null}
          </div>
        ) : null}
        <ListMoneyNote money={lines} />
        {board.failed ? (
          <p
            className="text-sm"
            data-testid="project-board-failed"
            role="alert"
          >
            Couldn't load the scores.{" "}
            <Button
              onClick={board.retry}
              size="sm"
              type="button"
              variant="outline"
            >
              Try again
            </Button>
          </p>
        ) : board.scores === null ? (
          <p className="text-sm text-muted-foreground" role="status">
            Adding up the scores…
          </p>
        ) : tab === "backed" && money.records === null ? (
          <p className="text-sm text-muted-foreground" role="status">
            Reading who backs each project…
          </p>
        ) : rows.length === 0 && gap === "failed" ? null : rows.length === 0 ? (
          <p
            className="text-sm text-muted-foreground"
            data-testid="project-board-empty"
          >
            {EMPTY[tab]}
          </p>
        ) : (
          <ol className="flex flex-col gap-2" data-testid="project-board-rows">
            {drawn.map((score, index) => {
              const record = byCoordinate.get(score.coordinate);
              if (!record) return null;
              const followers = board.followers?.get(score.coordinate);
              const known = knownFollowers.get(score.coordinate);
              const numbers =
                tab === "growing"
                  ? [
                      usersWords(score.users),
                      score.usersRate === null
                        ? null
                        : growthRateLine(score.usersRate),
                      score.revenue
                        ? `${formatRevenue(score.revenue.amount, score.revenue.currency)} revenue last month`
                        : null,
                    ]
                  : [];
              const facts = [
                ...numbers,
                streakWords(score.streak),
                keptWords(score),
                score.openHelp === 0
                  ? null
                  : score.openHelp === 1
                    ? "1 open request for help"
                    : `${score.openHelp} open requests for help`,
                followers === undefined || followers === 0
                  ? null
                  : followers === 1
                    ? "1 follower"
                    : `${followers} followers`,
              ].filter((fact): fact is string => fact !== null);
              return (
                <li data-testid="project-board-row" key={score.coordinate}>
                  <Link
                    className="glass flex items-center gap-3 rounded-2xl border p-3 transition-colors hover:border-primary/60"
                    params={{ launchId: record.id }}
                    search={{ author: record.author }}
                    to="/launchpad/$launchId"
                  >
                    <span
                      aria-hidden
                      className="w-6 shrink-0 text-center text-sm font-black text-muted-foreground"
                    >
                      {index + 1}
                    </span>
                    <ProjectMark image={record.image} name={record.name} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold">
                        {record.name}
                      </span>
                      {record.pitch ? (
                        <span className="block truncate text-xs text-muted-foreground">
                          {record.pitch}
                        </span>
                      ) : null}
                      {score.line ? (
                        <span
                          className="line-clamp-2 text-xs text-foreground/80"
                          data-testid="project-board-line"
                        >
                          {score.line}
                        </span>
                      ) : null}
                      <span
                        className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs font-medium"
                        data-testid="project-board-facts"
                      >
                        {facts.length > 0
                          ? facts.map((fact) => <span key={fact}>{fact}</span>)
                          : "No updates yet"}
                      </span>
                      <MoneyFactsLine
                        line={lines?.lines.get(score.coordinate)}
                      />
                      <BackedByLine
                        line={followed.lines.get(score.coordinate)?.backedBy}
                      />
                      {known ? (
                        <span
                          className="mt-0.5 block text-xs text-muted-foreground"
                          data-testid="project-board-known"
                        >
                          {known}
                        </span>
                      ) : null}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {rows.length > shown ? (
        <div>
          <Button
            onClick={() => setShown((n) => n + ROWS)}
            size="sm"
            type="button"
            variant="outline"
          >
            Show more
          </Button>
        </div>
      ) : null}
      {board.cut ? (
        <p
          className="text-xs text-muted-foreground"
          data-testid="project-board-cut"
          role="status"
        >
          Scores cover the newest projects and records, so an older week or
          promise may be missing. A project's page has its whole record.
        </p>
      ) : null}
    </section>
  );
}
