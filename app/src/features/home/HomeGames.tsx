import {
  NO_GAME_HEART,
  NO_PLAY_STATS,
  type GameHeart,
  type GamePlayStats,
} from "@creaton/core/project/game.ts";
import { Link } from "@tanstack/react-router";
import { Gamepad2, Heart, Plus } from "lucide-react";
import { useMemo } from "react";
import { nameOf, pictureOf, useProfiles } from "../../lib/profiles";
import { Avatar } from "../../ui/avatar";
import { ButtonLink } from "../../ui/button";
import { Card } from "../../ui/card";
import { projectRef, type Project } from "../project/project-record";
import { GameArt } from "../games/GameArt";
import { GameCard } from "../games/GameCard";
import { compactCount, playingWords, playsWords } from "../games/game-words";
import { sortGames } from "../games/play-sort";
import { useGameBoard } from "../games/use-games";

const NO_STATS: ReadonlyMap<string, GamePlayStats> = new Map();
const NO_HEARTS: ReadonlyMap<string, GameHeart> = new Map();

function HomeGameHero({
  project,
  profiles,
  stats,
  hearts,
}: {
  project: Project;
  profiles: ReturnType<typeof useProfiles>["data"];
  stats: GamePlayStats;
  hearts: GameHeart;
}) {
  if (!project.game) return null;
  const name = nameOf(profiles, project.author);
  return (
    <Link
      className="group relative block overflow-hidden rounded-[1.75rem] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint-ink"
      data-testid="home-game-hero"
      params={{ ref: projectRef(project) }}
      to="/g/$ref"
    >
      <GameArt
        className="aspect-[16/10] w-full rounded-[1.75rem]"
        game={project.game}
        large
      >
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-black via-black/35 to-transparent"
        />
        <p className="absolute top-4 left-4 rounded-full bg-white/15 px-3 py-1 text-2xs font-semibold tracking-wide text-white uppercase backdrop-blur-sm">
          Featured
        </p>
        <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1.5 p-4">
          <div className="flex min-w-0 items-center gap-2 text-xs text-white/85">
            <Avatar
              name={name}
              picture={pictureOf(profiles, project.author)}
              pubkey={project.author}
              size="sm"
            />
            <span className="truncate font-semibold">{name}</span>
          </div>
          <h2 className="headline text-3xl text-white">{project.name}</h2>
          {project.pitch ? (
            <p className="line-clamp-2 text-sm text-white/80">
              {project.pitch}
            </p>
          ) : null}
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-white/90">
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
                <Heart aria-hidden="true" fill="currentColor" size={12} />
                <span aria-hidden="true">{compactCount(hearts.hearts)}</span>
                <span className="sr-only">
                  {hearts.hearts === 1 ? "heart" : "hearts"}
                </span>
              </span>
            ) : null}
            {stats.playing === 0 && stats.plays === 0 && hearts.hearts === 0 ? (
              <span>Just added</span>
            ) : null}
          </p>
        </div>
      </GameArt>
    </Link>
  );
}

/** The game-first part of Home: one featured game, a small grid, and a loud path to Make. */
export function HomeGames() {
  const board = useGameBoard();
  const games = board.games;
  const stats = board.stats.data ?? NO_STATS;
  const hearts = board.hearts.data ?? NO_HEARTS;
  const profiles = useProfiles(
    games.slice(0, 24).map((game) => game.author),
  ).data;
  const sorted = useMemo(
    () =>
      sortGames(games, stats, hearts, "hot", {
        people: new Set<string>(),
        projects: new Set<string>(),
      }),
    [games, stats, hearts],
  );

  if (board.list.isPending) {
    return <Card className="aspect-[16/10] animate-pulse" />;
  }
  if (games.length === 0) return null;
  const hero = sorted[0];
  const rest = sorted.slice(1, 7);
  return (
    <section className="flex flex-col gap-4" data-testid="home-games">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="headline text-2xl">Play</h2>
          <p className="text-xs text-muted">Made here. Playable right now.</p>
        </div>
        <ButtonLink
          data-testid="home-games-all"
          size="sm"
          to="/play"
          variant="secondary"
        >
          Browse all
        </ButtonLink>
      </div>
      {hero ? (
        <HomeGameHero
          hearts={hearts.get(hero.coordinate) ?? NO_GAME_HEART}
          profiles={profiles}
          project={hero}
          stats={stats.get(hero.coordinate) ?? NO_PLAY_STATS}
        />
      ) : null}
      {rest.length > 0 ? (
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
      ) : null}
      <div className="flex flex-wrap justify-center gap-2">
        <ButtonLink data-testid="home-make-games" to="/make" size="sm">
          <Plus aria-hidden="true" size={16} />
          Make a game
        </ButtonLink>
        <ButtonLink to="/play" size="sm" variant="secondary">
          <Gamepad2 aria-hidden="true" size={16} />
          All games
        </ButtonLink>
      </div>
    </section>
  );
}
