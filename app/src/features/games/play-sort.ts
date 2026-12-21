/**
 * The order of the games on Play. Hot puts a game with people in it first and then the one played most recently; Top
 * is plays then hearts; New is when it was first published. Following keeps only games by people or projects this
 * reader follows, in Hot order. The tie-break is the coordinate, so the order never flickers.
 */
import type { GameSort } from "./game-words";
import {
  NO_GAME_HEART,
  NO_PLAY_STATS,
  type GameHeart,
  type GamePlayStats,
} from "@creaton/core/project/game.ts";

export interface SortableGame {
  coordinate: string;
  author: string;
  startedAt: number;
  updatedAt: number;
}

function tie(a: { coordinate: string }, b: { coordinate: string }): number {
  return a.coordinate < b.coordinate ? -1 : a.coordinate > b.coordinate ? 1 : 0;
}

function hot<T extends SortableGame>(
  games: readonly T[],
  stats: ReadonlyMap<string, GamePlayStats>,
): T[] {
  const score = (game: T) => stats.get(game.coordinate) ?? NO_PLAY_STATS;
  return [...games].sort(
    (a, b) =>
      Number(score(b).playing > 0) - Number(score(a).playing > 0) ||
      score(b).lastAt - score(a).lastAt ||
      score(b).plays - score(a).plays ||
      b.updatedAt - a.updatedAt ||
      tie(a, b),
  );
}

export function sortGames<T extends SortableGame>(
  games: readonly T[],
  stats: ReadonlyMap<string, GamePlayStats>,
  hearts: ReadonlyMap<string, GameHeart>,
  sort: GameSort,
  followed: {
    people: ReadonlySet<string>;
    projects: ReadonlySet<string>;
  },
): T[] {
  const plays = (game: T) => stats.get(game.coordinate) ?? NO_PLAY_STATS;
  const heartsOf = (game: T) => hearts.get(game.coordinate) ?? NO_GAME_HEART;
  switch (sort) {
    case "top":
      return [...games].sort(
        (a, b) =>
          plays(b).plays - plays(a).plays ||
          heartsOf(b).hearts - heartsOf(a).hearts ||
          b.updatedAt - a.updatedAt ||
          tie(a, b),
      );
    case "new":
      return [...games].sort(
        (a, b) =>
          b.startedAt - a.startedAt || b.updatedAt - a.updatedAt || tie(a, b),
      );
    case "following":
      return hot(
        games.filter(
          (game) =>
            followed.people.has(game.author) ||
            followed.projects.has(game.coordinate),
        ),
        stats,
      );
    default:
      return hot(games, stats);
  }
}
