import { Link } from "../../../compat/tanstack-router.tsx";
import { Play } from "lucide-react";
import { gameModeLabel } from "./game-words";
import { GAME_PALETTES } from "./GameArt";
import { projectRef, type Project } from "../project/project-record";

/** A playable project's way from its project page to its game page. */
export function GameBanner({ project }: { project: Project }) {
  const game = project.game;
  if (!game) return null;
  const palette = GAME_PALETTES[game.color];
  return (
    <Link
      className="glass glass-text flex items-center gap-3 rounded-2xl p-4 transition-[filter] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-mint-ink"
      data-testid="project-game-link"
      params={{ ref: projectRef(project) }}
      to="/g/$ref"
    >
      <span
        aria-hidden="true"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-2xl"
        style={{
          background: `linear-gradient(135deg, ${palette.from}, ${palette.to})`,
        }}
      >
        {game.mark}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">Play the game</span>
        <span className="block text-xs text-muted">
          {gameModeLabel(game.mode)}
        </span>
      </span>
      <Play aria-hidden="true" className="shrink-0 text-mint-ink" size={18} />
    </Link>
  );
}
