/** Words and plain formatting for the game screens. */
import type { GameColor, GameMode } from "@creaton/core/project/game.ts";

export const GAME_SORTS = ["hot", "top", "new", "following"] as const;
export type GameSort = (typeof GAME_SORTS)[number];

export const GAME_SORT_LABEL: Record<GameSort, string> = {
  hot: "Hot",
  top: "Top",
  new: "New",
  following: "Following",
};

/** A count in the shortest form people read on a card: 812, 30k, 2.7M. */
export function compactCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "0";
  if (count < 1_000) return String(Math.floor(count));
  if (count < 1_000_000) {
    const thousands = count / 1_000;
    return `${thousands >= 100 ? Math.round(thousands) : Number(thousands.toFixed(1))}k`;
  }
  const millions = count / 1_000_000;
  return `${millions >= 100 ? Math.round(millions) : Number(millions.toFixed(1))}M`;
}

export function playsWords(count: number): string {
  return `${compactCount(count)} ${count === 1 ? "play" : "plays"}`;
}

export function playingWords(count: number): string {
  return `${compactCount(count)} playing`;
}

export const GAME_COLOR_LABEL: Record<GameColor, string> = {
  violet: "Violet",
  pink: "Pink",
  lime: "Lime",
  cyan: "Cyan",
  amber: "Amber",
  red: "Red",
};

export const GAME_MODE_LABEL: Record<GameMode, string> = {
  solo: "Solo",
  multi: "Multiplayer",
};

export function gameModeLabel(mode: GameMode): string {
  return GAME_MODE_LABEL[mode];
}
