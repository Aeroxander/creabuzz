import { readFailureWords } from "../../core/client/readable-error.ts";
import {
  NO_GAME_HEART,
  NO_PLAY_STATS,
  type GameHeart,
  type GamePlayStats,
} from "../../core/project/game.ts";
import { Link } from "../../../compat/tanstack-router.tsx";
import { Gamepad2, Heart, Play, Plus, Users } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { useAccount } from "../../lib/account";
import { useFollows } from "../../lib/follows";
import { nameOf, pictureOf, useProfiles } from "../../lib/profiles";
import { Avatar } from "../../ui/avatar";
import { Button, ButtonLink, buttonClass } from "../../ui/button";
import { EmptyState } from "../../ui/empty-state";
import { RetryAction } from "../account/RetryAction";
import { projectRef, type Project } from "../project/project-record";
import { GameArt } from "./GameArt";
import { GameCard } from "./GameCard";
import {
  compactCount,
  GAME_SORT_LABEL,
  GAME_SORTS,
  playingWords,
  playsWords,
  type GameSort,
} from "./game-words";
import { sortGames } from "./play-sort";
import { useGameBoard, useGameSearch } from "./use-games";

const NO_STATS: ReadonlyMap<string, GamePlayStats> = new Map();
const NO_HEARTS: ReadonlyMap<string, GameHeart> = new Map();

function SortChip({
  sort,
  active,
  onPick,
}: {
  sort: GameSort;
  active: boolean;
  onPick: (sort: GameSort) => void;
}) {
  return (
    <button
      aria-pressed={active}
      className={
        active
          ? "shrink-0 rounded-full bg-white/90 px-3.5 py-2 text-sm font-semibold text-night"
          : "shrink-0 rounded-full border border-white/20 bg-white/5 px-3.5 py-2 text-sm font-semibold text-muted hover:text-ink"
      }
      data-testid={`play-sort-${sort}`}
      onClick={() => onPick(sort)}
      type="button"
    >
      {GAME_SORT_LABEL[sort]}
    </button>
  );
}

function Hero({
  project,
  profiles,
  stats,
  hearts,
  label,
}: {
  project: Project;
  profiles: ReturnType<typeof useProfiles>["data"];
  stats: GamePlayStats;
  hearts: GameHeart;
  label: string;
}) {
  if (!project.game) return null;
  const name = nameOf(profiles, project.author);
  return (
    <Link
      className="group relative block overflow-hidden rounded-[1.75rem] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint-ink"
      data-testid="play-hero"
      params={{ ref: projectRef(project) }}
      to="/g/$ref"
    >
      <GameArt
        className="aspect-[4/5] w-full rounded-[1.75rem]"
        game={project.game}
        large
      >
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-black via-black/25 to-transparent"
        />
        <p className="absolute top-4 left-4 rounded-full bg-white/15 px-3 py-1 text-2xs font-semibold tracking-wide text-white uppercase backdrop-blur-sm">
          {label}
        </p>
        <div className="absolute inset-x-0 bottom-0 flex flex-col gap-2 p-4">
          <div className="flex min-w-0 items-center gap-2 text-sm text-white/85">
            <Avatar
              name={name}
              picture={pictureOf(profiles, project.author)}
              pubkey={project.author}
              size="sm"
            />
            <span className="truncate font-semibold">{name}</span>
          </div>
          <h2 className="headline text-4xl text-white">{project.name}</h2>
          {project.pitch ? (
            <p className="line-clamp-2 text-sm text-white/80">
              {project.pitch}
            </p>
          ) : null}
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-white/90">
            {stats.playing > 0 ? (
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-full bg-mint"
                />
                {playingWords(stats.playing)}
              </span>
            ) : null}
            {stats.plays > 0 ? <span>{playsWords(stats.plays)}</span> : null}
            {hearts.hearts > 0 ? (
              <span className="inline-flex items-center gap-1">
                <Heart aria-hidden="true" fill="currentColor" size={14} />
                <span aria-hidden="true">{compactCount(hearts.hearts)}</span>
                <span className="sr-only">
                  {hearts.hearts === 1 ? "heart" : "hearts"}
                </span>
              </span>
            ) : null}
          </p>
          <span
            aria-hidden="true"
            className={`${buttonClass({ variant: "primary" })} mt-1 w-fit`}
          >
            <Play fill="currentColor" size={18} />
            Play
          </span>
        </div>
      </GameArt>
    </Link>
  );
}

function SkeletonGrid() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-4">
      <div className="aspect-[4/5] w-full animate-pulse rounded-[1.75rem] bg-white/10" />
      <div className="grid grid-cols-2 gap-3">
        <div className="aspect-[4/5] animate-pulse rounded-3xl bg-white/10" />
        <div className="aspect-[4/5] animate-pulse rounded-3xl bg-white/10" />
      </div>
    </div>
  );
}

/**
 * Play: the games made here, seen the way their covers want to be seen. One featured game, a small order of sorts,
 * then two-column cards. A game opens on its own page, where it is played and talked about.
 */
export function PlayPage() {
  const { pubkey } = useAccount();
  const board = useGameBoard();
  const follows = useFollows();
  const [sort, setSort] = useState<GameSort>("hot");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const needle = deferredQuery.trim().toLowerCase();
  const search = useGameSearch(deferredQuery);
  const allGames = board.games;
  const localMatches = useMemo(
    () =>
      needle === ""
        ? allGames
        : allGames.filter(
            (game) =>
              game.name.toLowerCase().includes(needle) ||
              game.pitch.toLowerCase().includes(needle),
          ),
    [allGames, needle],
  );
  const searching = needle !== "";
  const searchPending = searching && search.isPending;
  const searchFailed = searching && search.isError;
  // If the relay search fails, fall back to the pages already loaded rather than showing nothing.
  const games = searching
    ? searchFailed
      ? localMatches
      : (search.data ?? [])
    : allGames;
  const profiles = useProfiles(games.map((game) => game.author)).data;
  const followed = useMemo(
    () => ({
      people: new Set(follows.data?.people ?? []),
      projects: new Set(follows.data?.projects ?? []),
    }),
    [follows.data],
  );
  const stats = board.stats.data ?? NO_STATS;
  const hearts = board.hearts.data ?? NO_HEARTS;
  const sorted = useMemo(
    () => sortGames(games, stats, hearts, sort, followed),
    [games, stats, hearts, sort, followed],
  );
  const sorts: readonly GameSort[] = pubkey
    ? GAME_SORTS
    : GAME_SORTS.filter((name) => name !== "following");
  const hero = sorted[0];
  const rest = sorted.slice(1);
  const playingNow = sorted.reduce(
    (total, game) => total + (stats.get(game.coordinate)?.playing ?? 0),
    0,
  );
  const heroLabel =
    sort === "new"
      ? "New game"
      : sort === "top"
        ? "Top game"
        : sort === "following"
          ? "From someone you follow"
          : hero && (stats.get(hero.coordinate)?.playing ?? 0) > 0
            ? "Playing now"
            : "Featured";

  return (
    <main
      className="screen mx-auto flex max-w-lg flex-col gap-6"
      data-testid="play-page"
    >
      <header className="flex items-center justify-between gap-3 pt-2">
        <h1 className="headline text-4xl">Play</h1>
        <ButtonLink
          data-testid="play-make"
          size="sm"
          to="/make"
          variant="secondary"
        >
          <Plus aria-hidden="true" size={16} />
          Make a game
        </ButtonLink>
      </header>
      <div className="-mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
        <p>Games made by people here.</p>
        <Link
          className="text-mint-ink hover:underline"
          data-testid="play-hosting"
          to="/hosting"
        >
          Hosting
        </Link>
        {playingNow > 0 ? (
          <p className="inline-flex items-center gap-1.5 text-mint-ink">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-mint" />
            {playingNow} playing now
          </p>
        ) : null}
      </div>

      {board.list.isPending && !searching ? (
        <SkeletonGrid />
      ) : searchPending ? (
        <p className="text-sm text-muted" data-testid="play-search-loading">
          Searching games…
        </p>
      ) : board.list.isError && !searching ? (
        <EmptyState
          action={
            <RetryAction
              error={board.list.error}
              onRetry={() => void board.list.refetch()}
            />
          }
          title="Games could not be read"
        >
          {readFailureWords(board.list.error).text}
        </EmptyState>
      ) : games.length === 0 ? (
        <EmptyState
          action={
            <ButtonLink data-testid="play-empty-make" to="/make">
              Make a game
            </ButtonLink>
          }
          icon={<Gamepad2 size={30} />}
          testId="play-empty"
          title="No games yet"
        >
          A game is a project with a place to play it. Make the first one.
        </EmptyState>
      ) : (
        <>
          <fieldset
            aria-label="Order games"
            className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
          >
            {sorts.map((name) => (
              <SortChip
                active={sort === name}
                key={name}
                onPick={setSort}
                sort={name}
              />
            ))}
          </fieldset>

          <label className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3 py-2">
            <span className="sr-only">Search games</span>
            <input
              className="w-full bg-transparent text-sm text-ink outline-none placeholder:text-muted"
              data-testid="play-search"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search all games"
              type="search"
              value={query}
            />
          </label>

          {searchFailed ? (
            <p
              className="text-xs text-muted"
              data-testid="play-search-fallback"
            >
              Search is unavailable right now; showing matches from loaded
              games.
            </p>
          ) : null}

          {games.length === 0 && searching && !searchPending ? (
            <EmptyState
              icon={<Gamepad2 size={28} />}
              testId="play-search-empty"
              title="No matching games"
            >
              Try another word, or clear the search.
            </EmptyState>
          ) : null}

          {board.stats.isError || board.hearts.isError ? (
            <div
              className="glass glass-text flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs text-muted"
              data-testid="play-counts-error"
            >
              <span>Play counts could not be read.</span>
              <button
                className="font-semibold text-mint-ink underline-offset-2 hover:underline"
                onClick={() => {
                  void board.stats.refetch();
                  void board.hearts.refetch();
                }}
                type="button"
              >
                Try again
              </button>
            </div>
          ) : null}

          {hero ? (
            <Hero
              hearts={hearts.get(hero.coordinate) ?? NO_GAME_HEART}
              label={heroLabel}
              profiles={profiles}
              project={hero}
              stats={stats.get(hero.coordinate) ?? NO_PLAY_STATS}
            />
          ) : query.trim() === "" ? (
            <EmptyState
              icon={<Users size={28} />}
              testId="play-following-empty"
              title="No games from people you follow yet"
            >
              Follow makers on their profiles and their games show up here.
            </EmptyState>
          ) : null}

          {rest.length > 0 ? (
            <section className="flex flex-col gap-3" data-testid="play-more">
              <h2 className="headline text-xl">More to play</h2>
              <ul className="grid grid-cols-2 gap-3">
                {rest.map((game) => (
                  <li key={game.coordinate}>
                    <GameCard
                      hearts={hearts.get(game.coordinate)}
                      profiles={profiles}
                      project={game}
                      stats={stats.get(game.coordinate)}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {!searching && board.hasMore ? (
            <Button
              block
              data-testid="play-load-more"
              disabled={board.loadingMore}
              onClick={board.loadMore}
              variant="secondary"
            >
              {board.loadingMore ? "Loading…" : "Load more games"}
            </Button>
          ) : null}
        </>
      )}
    </main>
  );
}
