/**
 * Discover — the directory this product opens on.
 *
 * "It's important everything is very visible, so that it's a fully
 * discoverable launchpad where people can join any project they find
 * interesting." Three sections in one screen, scan-first (cards, not
 * chrome), each answering the Paperclip questions in order: *what is
 * happening* (section description + card state), *does it need me* (stage,
 * open roles, seats), *what do I do about it* (one CTA per card, routing to
 * dialogs that already exist — nothing is rebuilt here).
 *
 * Honest edges: the counts line states every record that could not be
 * listed, each empty state says what would fill it, and a relay failure
 * renders `QueryError` instead of three empty grids that would read as
 * "nothing exists".
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Lightbulb, Plus, Search } from "lucide-react";

import { useChainBlockHeight } from "@/features/feed/use-feed";
import { investingOffered } from "@/features/launchpad/lib/investing-offered";
import { raisesOffered } from "@/features/launchpad/lib/raises-offered";
import { MoreProjects } from "@/features/launchpad/ui/MoreProjects";
import { StartIdeaDialog } from "@/features/launchpad/ui/StartIdeaDialog";
import { useLaunches } from "@/features/launchpad/use-launches";
import { PitchDialog } from "@/features/projects/ui/PitchDialog";
import { SignRecovery } from "@/features/identity/ui/SignRecovery";
import { useUserNames } from "@/features/profiles/use-profiles";
import { cn } from "@/shared/lib/cn";
import { relayWsUrl } from "@/shared/lib/relay-url";
import { useMediaQuery } from "@/shared/hooks/use-media-query";
import { Button } from "@/shared/ui/button";
import { PageHeader } from "@/shared/ui/PageHeader";
import { QueryError, errorMessage } from "@/shared/ui/query-error";
import { CategoryBrowse } from "./CategoryBrowse";
import { ProjectBoard } from "./ProjectBoard";
import { ProjectRecordLine } from "./ProjectRecordLine";

import {
  directoryNotice,
  discoverFilters,
  launchesForFilter,
  projectCountLine,
  listedLaunches,
  visibleSections,
  DISCOVER_EVENT_KINDS,
  type DiscoverFilter,
} from "../lib/directory";
import { useDiscover } from "../use-discover";
import { useLeaderboard } from "../use-leaderboard";
import {
  DiscoverDaoCard,
  DiscoverLaunchCard,
  DiscoverProjectCard,
} from "./DiscoverCards";
import { countOf } from "@/shared/lib/count-of";

/** The contributor-only build's one way to start something: a contributor project. */
function StartProjectButton({ variant }: { variant?: "outline" }) {
  return (
    <Button asChild className="max-sm:h-11" size="sm" variant={variant}>
      <Link data-testid="discover-start-project" to="/start/contributor">
        <Plus className="mr-1 h-4 w-4" aria-hidden /> Start a project
      </Link>
    </Button>
  );
}

function EmptyState({
  testId,
  message,
  onPitch,
  children,
}: {
  testId: string;
  message: string;
  /** The default CTA: open the pitch dialog (pass `children` to override). */
  onPitch?: () => void;
  children?: ReactNode;
}) {
  return (
    <div
      className="rounded-2xl border border-dashed border-black/15 px-5 py-8 text-center dark:border-white/15"
      data-testid={testId}
    >
      <p className="text-sm text-black/60 dark:text-muted-foreground">
        {message}
      </p>
      <div className="mt-3 flex justify-center">
        {children ?? (
          <Button onClick={onPitch} className="max-sm:h-11" size="sm">
            <Plus className="mr-1 h-4 w-4" aria-hidden /> Pitch a project
          </Button>
        )}
      </div>
    </div>
  );
}

function SectionHeading({
  title,
  count,
  more = false,
  description,
}: {
  title: string;
  count: number;
  /** There are more than `count`: the list is read a page at a time and has not reached its end. */
  more?: boolean;
  description: string;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-base font-semibold text-black dark:text-white">
        {title}
        <span className="ml-2 text-xs font-normal text-black/60 dark:text-muted-foreground">
          {more ? `${count} shown so far` : `${count} listed`}
        </span>
      </h2>
      <p className="text-xs text-black/60 dark:text-muted-foreground">
        {description}
      </p>
    </div>
  );
}

export function DiscoverPage() {
  const directory = useDiscover();
  // The projects come from the paged read of project records, apart from the rest of the directory: one bounded
  // snapshot of every kind would lose projects on a busy server.
  const paged = useLaunches();
  const chainHead = useChainBlockHeight();
  const data = directory.data;
  const isLoading = directory.isLoading || paged.isLoading;
  const error = directory.error ?? paged.error;
  const refetch = () => {
    void directory.refetch();
    void paged.refetch();
  };
  // A contributor-only build (the hosted pilot) lists no raise, offers no backing and no pitch board: its projects are
  // contributor projects, and starting one is the only way in.
  const raises = raisesOffered();
  // With no sale to set up (investing off), a project made with Start is a project, not an "idea": one list, no chips.
  const ideasSplit = investingOffered();
  const filters = discoverFilters(raises, ideasSplit);
  const [filter, setFilter] = useState<DiscoverFilter>("all");
  const [pitchOpen, setPitchOpen] = useState(false);
  // `?start=idea` (the Start page's "Share an idea", where a contributor-only build sends it here) opens the idea dialog
  // once; a build with raises keeps it on the launchpad.
  const startIdea =
    (useSearch({ strict: false }) as { start?: unknown }).start === "idea";
  const [ideaOpen, setIdeaOpen] = useState(startIdea && !raises);
  const navigate = useNavigate();
  useEffect(() => {
    // Dropped once read, so a reload does not open the dialog again.
    if (startIdea) void navigate({ to: "/discover", replace: true });
  }, [startIdea, navigate]);

  // A phone shows each project as a compact row; a wider screen as a card.
  const compact = useMediaQuery("(max-width: 639px)");
  const sections = visibleSections(filter, raises);
  const snapshot = paged.data ? data : undefined;
  const daos = snapshot?.daos ?? [];
  const allLaunches = useMemo(
    () => listedLaunches(paged.data ?? [], raises, chainHead),
    [paged.data, raises, chainHead],
  );
  const launches = launchesForFilter(allLaunches, filter, raises);
  // The same read the scoreboard makes (one query), so a card can carry its project's one line and promises kept.
  const board = useLeaderboard(allLaunches);
  const projects = snapshot?.projects ?? [];
  const founders = [
    ...daos.map((card) => card.founder),
    ...projects.map((card) => card.founder),
  ].filter((pubkey): pubkey is string => pubkey !== null);
  const nameOf = useUserNames(founders);
  const notice = snapshot ? directoryNotice(snapshot.counts) : null;
  const nothingHere =
    snapshot !== undefined &&
    // A contributor-only build shows no DAOs section, so its DAOs cannot fill the page there.
    (daos.length === 0 || !raises) &&
    allLaunches.length === 0 &&
    // Older projects not read yet may be listed ones: then the page is not empty, it has more to show.
    !paged.hasMore &&
    !paged.moreError &&
    // The pitch board is not shown where raises are not offered, so its pitches cannot fill the page there.
    (projects.length === 0 || !raises);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-8">
      <PageHeader
        action={
          raises ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                asChild
                className="max-sm:h-11"
                size="sm"
                variant="outline"
              >
                <Link to="/launchpad" data-testid="discover-launches">
                  Launches
                </Link>
              </Button>
              <Button asChild className="max-sm:h-11" size="sm" variant="ghost">
                <Link data-testid="discover-board" to="/projects">
                  Project board
                </Link>
              </Button>
              <Button
                className="max-sm:h-11"
                onClick={() => setPitchOpen(true)}
                size="sm"
              >
                <Plus className="mr-1 h-4 w-4" aria-hidden /> Pitch a project
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                data-testid="discover-share-idea-header"
                onClick={() => setIdeaOpen(true)}
                className="max-sm:h-11"
                size="sm"
                variant="outline"
              >
                <Lightbulb aria-hidden className="mr-1 h-4 w-4" /> Share an idea
              </Button>
              <StartProjectButton />
            </div>
          )
        }
        description={
          raises
            ? "Who is posting every week, who keeps their promises, and who is looking for people. Raises open now and projects that hold shared money are below."
            : "Who is posting every week, who keeps their promises, and who is looking for people."
        }
        title={
          <span className="flex items-center gap-2">
            <Search aria-hidden className="h-5 w-5" /> Projects
          </span>
        }
      />

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 max-sm:gap-x-4">
        {filters.length > 0 ? (
          <div
            aria-label="Filter what is shown"
            className="flex flex-wrap items-center gap-x-6 gap-y-2 max-sm:gap-x-4"
            role="tablist"
          >
            {filters.map((entry) => (
              <button
                aria-selected={filter === entry.id}
                className={cn(
                  "border-b-[3px] px-1 pb-1.5 text-base font-semibold transition-colors max-sm:min-h-11",
                  filter === entry.id
                    ? "border-primary text-foreground"
                    : "border-transparent text-foreground/60 hover:text-foreground",
                )}
                key={entry.id}
                onClick={() => setFilter(entry.id)}
                role="tab"
                type="button"
              >
                <span data-testid={`discover-filter-${entry.id}`}>
                  {entry.label}
                </span>
              </button>
            ))}
          </div>
        ) : null}
        <span
          className="ml-auto text-xs text-black/60 dark:text-muted-foreground"
          data-testid="discover-count-line"
        >
          {isLoading
            ? "Loading…"
            : raises
              ? `${countOf(launches.length, "project")} · ${countOf(daos.length, "DAO")} · ${countOf(projects.length, "pitch", "pitches")}`
              : projectCountLine(allLaunches, ideasSplit)}
        </span>
      </div>

      <CategoryBrowse />

      {isLoading ? (
        <p className="py-8 text-center text-sm text-black/60 dark:text-muted-foreground">
          Loading…
        </p>
      ) : error ? (
        <QueryError
          description="The server didn't answer, so we can't show what is here."
          error={error}
          kinds={DISCOVER_EVENT_KINDS}
          message={errorMessage(error)}
          onRetry={refetch}
          recovery={(onUnlocked) => (
            <SignRecovery
              autoResume
              onUnlocked={onUnlocked}
              showHeadline={false}
            />
          )}
          relayUrl={relayWsUrl()}
          testId="discover-load-error"
          title="Couldn't load this page"
        />
      ) : snapshot ? (
        <>
          {notice ? (
            <p
              className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
              data-testid="discover-counts"
            >
              {notice}
            </p>
          ) : null}

          {nothingHere ? (
            raises ? (
              <EmptyState
                message="No projects on this server yet. Start one: add a pitch and the roles you need, and it shows up here for everyone."
                onPitch={() => setPitchOpen(true)}
                testId="discover-empty"
              />
            ) : (
              <EmptyState
                message="No projects on this server yet. Start one and it shows up here."
                testId="discover-empty"
              >
                <StartProjectButton />
              </EmptyState>
            )
          ) : (
            <>
              {filter === "all" ? (
                <ProjectBoard launches={allLaunches} />
              ) : null}
              {sections.launches ? (
                <section className="flex flex-col gap-3">
                  <SectionHeading
                    count={launches.length}
                    more={paged.hasMore || paged.cut}
                    description={
                      raises
                        ? "Projects on this server. A raise shows its stage, target and progress as the sale itself reports them."
                        : filter === "ideas"
                          ? "Ideas people shared before starting a project."
                          : ideasSplit
                            ? "Projects looking for people to help, and ideas shared before one starts."
                            : "Projects on this server, and who they are looking for."
                    }
                    title={
                      raises
                        ? "Projects"
                        : filter === "ideas"
                          ? "Ideas"
                          : "Projects"
                    }
                  />
                  {launches.length === 0 &&
                  (paged.hasMore || paged.moreError) ? (
                    <p className="text-sm text-black/60 dark:text-muted-foreground">
                      None among the newest projects read so far.
                    </p>
                  ) : launches.length === 0 && !raises ? (
                    <EmptyState
                      message={
                        filter === "ideas"
                          ? "No ideas yet. Share one and it shows up here."
                          : "No projects yet. Start one and it shows up here."
                      }
                      testId="discover-launches-empty"
                    >
                      {filter === "ideas" ? (
                        <Button
                          data-testid="discover-share-idea"
                          onClick={() => setIdeaOpen(true)}
                          size="sm"
                        >
                          <Lightbulb aria-hidden className="mr-1 h-4 w-4" />{" "}
                          Share an idea
                        </Button>
                      ) : (
                        <StartProjectButton />
                      )}
                    </EmptyState>
                  ) : launches.length === 0 ? (
                    <EmptyState
                      message="No projects listed right now. Start one and it shows up here."
                      testId="discover-launches-empty"
                    >
                      <Button asChild className="max-sm:h-11" size="sm">
                        <Link to="/start">
                          <Plus className="mr-1 h-4 w-4" aria-hidden /> Start a
                          project
                        </Link>
                      </Button>
                    </EmptyState>
                  ) : (
                    <ul
                      className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3"
                      data-testid="discover-launch-list"
                    >
                      {launches.map((launch) => (
                        <DiscoverLaunchCard
                          compact={compact}
                          key={`${launch.record.author}:${launch.record.id}`}
                          launch={launch}
                          raises={raises}
                          summary={
                            <ProjectRecordLine score={board.scoreOf(launch)} />
                          }
                        />
                      ))}
                    </ul>
                  )}
                  <MoreProjects launches={paged} />
                </section>
              ) : null}

              {sections.projects ? (
                <section className="flex flex-col gap-3">
                  <SectionHeading
                    count={projects.length}
                    description="Pitches with the roles they need. Each tag is a role you can ask to join."
                    title="Project board"
                  />
                  {projects.length === 0 ? (
                    <EmptyState
                      message="No pitches on the board yet. Pitch the idea, the role you take, and the roles you need."
                      onPitch={() => setPitchOpen(true)}
                      testId="discover-projects-empty"
                    />
                  ) : (
                    <ul
                      className="grid grid-cols-1 gap-4 md:grid-cols-2"
                      data-testid="discover-project-list"
                    >
                      {projects.map((card) => (
                        <DiscoverProjectCard
                          card={card}
                          key={card.key}
                          nameOf={nameOf}
                        />
                      ))}
                    </ul>
                  )}
                </section>
              ) : null}
              {sections.daos ? (
                <section className="flex flex-col gap-3">
                  <SectionHeading
                    count={daos.length}
                    description="A DAO is a project run by its holders' votes, with its money held in the open."
                    title="DAOs"
                  />
                  {daos.length === 0 ? (
                    <EmptyState
                      message="No projects with shared funds yet. One shows up here once it is set up."
                      testId="discover-daos-empty"
                    >
                      {raises ? (
                        <Button
                          asChild
                          className="max-sm:h-11"
                          size="sm"
                          variant="outline"
                        >
                          <Link to="/launchpad">Open the launchpad</Link>
                        </Button>
                      ) : (
                        <StartProjectButton variant="outline" />
                      )}
                    </EmptyState>
                  ) : (
                    <ul
                      className="grid grid-cols-1 gap-4 md:grid-cols-2"
                      data-testid="discover-dao-list"
                    >
                      {daos.map((card) => (
                        <DiscoverDaoCard
                          card={card}
                          key={card.projectId}
                          nameOf={nameOf}
                        />
                      ))}
                    </ul>
                  )}
                </section>
              ) : null}
            </>
          )}
        </>
      ) : null}

      {raises ? (
        <PitchDialog onOpenChange={setPitchOpen} open={pitchOpen} />
      ) : null}
      {ideaOpen ? <StartIdeaDialog onClose={() => setIdeaOpen(false)} /> : null}
    </div>
  );
}
