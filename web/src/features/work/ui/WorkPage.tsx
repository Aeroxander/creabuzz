/**
 * Work: a board of what there is to do. Open requests for help from every listed project, and, signed in, the tasks
 * the person was given or that others do for their projects, in lanes by what is true of each now (To accept, In
 * progress, In review, Done). What only the person can move forward is a short strip above it. On a phone the lanes
 * are tabs, one at a time.
 *
 * Every lane has its own read: one that has not answered shows a skeleton, one that failed says so with a retry,
 * one that hit its limit says it cannot tell, and none of them is drawn as an empty lane. Reads are bounded: the
 * requests come from the newest projects, and when a list was not read to its end one quiet line says a card may be
 * missing.
 */

import { useIsFetching } from "@tanstack/react-query";
import { Hammer, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { SIGN_IN_EVENT } from "@/features/identity/lib/account-copy";
import { teamOf } from "@/features/launchpad/lib/help-request";
import { raisesOffered } from "@/features/launchpad/lib/raises-offered";
import { useViewerIsAgent } from "@/features/launchpad/use-account-agent";
import { useStillOpen } from "@/features/launchpad/use-help-requests";
import { useLaunches } from "@/features/launchpad/use-launches";
import type { LaunchRecord } from "@/features/launchpad/models";
import { useMyNeeds } from "@/features/launchpad/use-my-projects";
import { useUserNames } from "@/features/profiles/use-profiles";
import { railHelpCandidates } from "@/features/social/lib/rail";
import { useMediaQuery } from "@/shared/hooks/use-media-query";
import { existingUserPubkey } from "@/shared/lib/identity";
import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";
import { MoreInfo } from "@/shared/ui/more-info";

import type { SizeFilter } from "../lib/open-work";
import {
  buildWorkBoard,
  defaultLane,
  type LaneId,
  projectKeyOf,
  projectsOnBoard,
  type Scope,
  type TaskSource,
} from "../lib/work-board";
import { laneReads } from "../lib/work-reads";
import { NeedsYouStrip } from "./NeedsYouStrip";
import { WorkBoard } from "./WorkBoard";
import { WorkProvider } from "./work-context";
import { WorkLaneTabs } from "./WorkLaneTabs";
import { WorkSignedOut } from "./WorkSignedOut";
import { WorkToolbar } from "./WorkToolbar";

/** How many requests the page checks and lists: the newest, one per project. */
const REQUESTS = 60;

type Mine = ReturnType<typeof useMyNeeds>;

/** Where a card the person just acted on is now, and where it was: the page follows it with the keyboard. */
interface Follow {
  key: string;
  from: LaneId | null;
  at: number;
}

export function WorkPage() {
  return existingUserPubkey() ? <WithMine /> : <WorkView mine={null} />;
}

function WithMine() {
  const needs = useMyNeeds();
  const agent = useViewerIsAgent();
  return <WorkView mine={{ needs, agent }} />;
}

function WorkView({ mine }: { mine: { needs: Mine; agent: boolean } | null }) {
  const me = existingUserPubkey();
  const needs = mine?.needs ?? null;
  const launches = useLaunches();
  const raises = raisesOffered();
  const candidates = useMemo(
    () => railHelpCandidates(launches.data ?? [], raises, REQUESTS),
    [launches.data, raises],
  );
  const open = useStillOpen(candidates, REQUESTS);
  // The words of every help request a team asked in, by update id, so an offer row in "Needs you" says what it answers.
  // Read from all the team's updates, not only each project's newest request: the count in "Needs you" covers those too.
  const asks = useMemo(() => {
    const out = new Map<string, string>();
    for (const launch of launches.data ?? []) {
      const team = teamOf(launch.record);
      for (const update of launch.updates)
        if (update.help && team.has(update.author))
          out.set(update.id, update.help.text);
    }
    return out;
  }, [launches.data]);
  const desktop = useMediaQuery("(min-width: 1024px)");
  const fetching = useIsFetching({ queryKey: ["launchpad"] }) > 0;

  const [scope, setScope] = useState<Scope>("mine");
  const [size, setSize] = useState<SizeFilter>("all");
  const [projectKey, setProjectKey] = useState<string | null>(null);
  const [agentsOnly, setAgentsOnly] = useState(false);
  const [picked, setPicked] = useState<LaneId | null>(null);
  const [follow, setFollow] = useState<Follow | null>(null);
  const [tick, setTick] = useState(0);
  const [said, setSaid] = useState("");
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const timer = setInterval(
      () => setNow(Math.floor(Date.now() / 1000)),
      60_000,
    );
    return () => clearInterval(timer);
  }, []);

  const categories = useMemo(
    () =>
      new Map(
        (launches.data ?? []).map((launch) => [
          projectKeyOf(launch.record),
          launch.record.category,
        ]),
      ),
    [launches.data],
  );
  const categoryOf = useCallback(
    (project: { id: string; author: string }) =>
      categories.get(projectKeyOf(project)) ?? null,
    [categories],
  );

  const mineSources = useMemo(
    (): TaskSource[] =>
      (needs?.myTasks ?? []).flatMap(({ record, tasks }) =>
        record ? [{ project: record, tasks }] : [],
      ),
    [needs?.myTasks],
  );
  const projectSources = useMemo(
    (): TaskSource[] =>
      (needs?.projectTasks ?? []).map(({ project, tasks }) => ({
        project,
        tasks,
      })),
    [needs?.projectTasks],
  );
  const checkable = useMemo(
    () =>
      new Set(
        mine?.agent ? [] : (needs?.projectTasks ?? []).flatMap((p) => p.checks),
      ),
    [needs?.projectTasks, mine?.agent],
  );
  const needsTask = useMemo(
    () =>
      new Set(
        (needs?.needs ?? []).flatMap(({ need }) =>
          "taskId" in need ? [need.taskId] : [],
        ),
      ),
    [needs?.needs],
  );

  const board = useMemo(
    () =>
      buildWorkBoard({
        requests: open.requests,
        offers: open.offers,
        mine: mineSources,
        ofProjects: projectSources,
        scope,
        size,
        projectKey,
        agentsOnly,
        categoryOf,
        me,
        now,
        checkable,
        needsTask,
      }),
    [
      open.requests,
      open.offers,
      mineSources,
      projectSources,
      scope,
      size,
      projectKey,
      agentsOnly,
      categoryOf,
      me,
      now,
      checkable,
      needsTask,
    ],
  );
  const projects = useMemo(
    () =>
      projectsOnBoard({
        requests: open.requests,
        mine: mineSources,
        ofProjects: projectSources,
      }),
    [open.requests, mineSources, projectSources],
  );

  const signedIn = me !== null && needs !== null;
  const tasksReady = needs
    ? scope === "mine"
      ? needs.myTasksKnown
      : needs.ready
    : true;
  const tasksFailed = needs
    ? scope === "mine"
      ? needs.loadFailed && !needs.myTasksKnown
      : needs.failed
    : false;
  const reads = laneReads({
    signedIn,
    projectsFailed: launches.isError && !launches.data,
    projectsLoading: launches.isLoading,
    candidates: candidates.length,
    openKnown: open.known,
    openFailed: open.failed,
    openCut: open.cut,
    tasksReady,
    tasksFailed,
  });
  const loading = Object.values(reads).some((read) => read.kind === "loading");
  const retry = (lane: LaneId) => {
    if (lane === "open") {
      if (launches.isError && !launches.data) void launches.refetch();
      else open.retry();
    } else needs?.retry();
  };

  const filtersOn = size !== "all" || projectKey !== null || agentsOnly;
  const clearFilters = () => {
    setSize("all");
    setProjectKey(null);
    setAgentsOnly(false);
  };
  const lane = picked ?? defaultLane(board.lanes, signedIn);
  // A change of filter keeps the lane the person was on: it never moves them to another by itself.
  const keepLane = () => setPicked((was) => was ?? lane);

  const records = useMemo(() => {
    const out = new Map<string, LaunchRecord>();
    for (const { record } of needs?.myTasks ?? [])
      if (record) out.set(projectKeyOf(record), record);
    for (const { project } of needs?.projectTasks ?? [])
      out.set(projectKeyOf(project), project);
    return out;
  }, [needs?.myTasks, needs?.projectTasks]);

  const helpers = useMemo(
    () => [
      ...new Set(
        board.lanes.flatMap((l) =>
          l.cards.flatMap((card) => (card.helper ? [card.helper] : [])),
        ),
      ),
    ],
    [board],
  );
  const nameOf = useUserNames(scope === "projects" ? helpers : []);

  // Follow a card the person just moved (a yes) into its new lane, and put the keyboard on it.
  const root = useRef<HTMLDivElement | null>(null);
  const boardEl = useRef<HTMLElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: looked for again whenever the board or the read changes
  useEffect(() => {
    if (!follow) return;
    const now_ = board.lanes.find((l) =>
      l.cards.some((card) => card.key === follow.key),
    )?.id;
    const age = Date.now() - follow.at;
    const wait = () => {
      const timer = setTimeout(() => setTick((n) => n + 1), 400);
      return () => clearTimeout(timer);
    };
    const moved = now_ !== undefined && now_ !== follow.from;
    // Still the card it was and still being read again: what it turns into is not drawn yet.
    // A read that never settles does not hold the follow for ever.
    if (!moved && age < 10_000 && (fetching || age < 2000)) return wait();
    if (now_ !== undefined && !desktop && lane !== now_) {
      setPicked(now_);
      return;
    }
    const target = root.current?.querySelector<HTMLElement>(
      `[data-card-id="${follow.key}"] [data-card-title]`,
    );
    // The person went on elsewhere meanwhile: focus is not pulled back to the board.
    const there = document.activeElement;
    if (
      there &&
      there !== document.body &&
      root.current &&
      !root.current.contains(there)
    ) {
      setFollow(null);
      return;
    }
    // The card is gone (it changed meanwhile): the board itself, so focus is never dropped on the page.
    (
      target ??
      boardEl.current ??
      root.current?.querySelector<HTMLElement>(
        '[role="tab"][aria-selected="true"]',
      )
    )?.focus();
    setFollow(null);
  }, [follow, board, fetching, desktop, lane, tick]);

  const announce = useCallback((text: string) => setSaid(text), []);
  // What was said is cleared after a while, so saying it again later is heard again.
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(""), 6000);
    return () => clearTimeout(timer);
  }, [said]);
  const accepted = useCallback(
    (taskId: string) => {
      const key = `task:${taskId}`;
      setFollow({
        key,
        at: Date.now(),
        from:
          board.lanes.find((l) => l.cards.some((card) => card.key === key))
            ?.id ?? null,
      });
    },
    [board],
  );
  const context = {
    me,
    now,
    scope,
    nameOf,
    recordOf: (project: { id: string; author: string }) =>
      records.get(projectKeyOf(project)) ?? null,
    announce,
    accepted,
    filtersOn,
    clearFilters,
  };

  const partial =
    launches.hasMore ||
    launches.cut ||
    launches.newsCut ||
    // Both scopes: the Needs you strip reads the state of only the first few projects the person acts for.
    (needs
      ? needs.partial ||
        (scope !== "mine" &&
          needs.projectTasks.some((project) => !project.known))
      : false);
  const toolbar = (
    <WorkToolbar
      agentsOnly={agentsOnly}
      filtersOn={filtersOn}
      onAgentsOnly={(on) => {
        keepLane();
        setAgentsOnly(on);
      }}
      onClear={clearFilters}
      onProject={(key) => {
        keepLane();
        setProjectKey(key);
      }}
      onScope={(next) => {
        keepLane();
        setScope(next);
      }}
      onSize={(next) => {
        keepLane();
        setSize(next);
      }}
      projectKey={projectKey}
      projects={projects}
      scope={scope}
      signedIn={signedIn}
      size={size}
    />
  );

  return (
    <WorkProvider value={context}>
      <div
        className="mx-auto flex w-full max-w-[90rem] flex-col gap-4 px-4 py-4 lg:px-6 lg:py-6"
        data-testid="work-page"
        ref={root}
      >
        <p
          aria-live="polite"
          className="sr-only"
          data-testid="work-status"
          role="status"
        >
          {said || (loading ? "Loading work" : "")}
        </p>
        <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Hammer aria-hidden className="h-5 w-5" /> Work
          </h1>
          {toolbar}
        </div>
        {signedIn && needs ? (
          <NeedsYouStrip
            asks={asks}
            failed={needs.failed}
            needs={needs.needs}
            ready={needs.ready}
            retry={needs.retry}
          />
        ) : null}
        {signedIn && tasksFailed ? (
          <p
            className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-4 py-2 text-sm"
            data-testid="work-yours-failed"
            role="alert"
          >
            {scope === "mine"
              ? "Couldn't load your tasks."
              : "Couldn't load your projects' tasks."}
            <Button
              onClick={() => needs?.retry()}
              size="sm"
              type="button"
              variant="outline"
            >
              Try again
            </Button>
          </p>
        ) : null}
        {!signedIn ? (
          <WorkSignedOut
            lane={board.lanes[0]}
            onSignIn={() => window.dispatchEvent(new Event(SIGN_IN_EVENT))}
            onRetry={() => retry("open")}
            read={reads.open}
          />
        ) : desktop ? (
          <WorkBoard
            busy={loading}
            ensure={follow?.key ?? null}
            lanes={board.lanes}
            onRetry={retry}
            reads={reads}
            ref={boardEl}
          />
        ) : (
          <WorkLaneTabs
            ensure={follow?.key ?? null}
            lanes={board.lanes}
            onPick={setPicked}
            onRetry={retry}
            reads={reads}
            selected={lane}
          />
        )}
        {partial ? (
          <div
            className="flex flex-wrap items-center gap-2"
            data-testid="work-open-partial"
            role="status"
          >
            <Chip
              data-testid="work-yours-partial"
              icon={TriangleAlert}
              tone="warning"
            >
              Partial
            </Chip>
            <MoreInfo label="Why partial?">
              Some projects could not be read in full, so a card may be missing.
            </MoreInfo>
          </div>
        ) : null}
      </div>
    </WorkProvider>
  );
}
