import { Link } from "../../../compat/tanstack-router.tsx";
import { Heart, Users } from "lucide-react";
import type { ProfileMetadata } from "../../lib/profiles";
import { nameOf } from "../../lib/profiles";
import type { Project } from "../project/project-record";
import { projectRef } from "../project/project-record";
import { compactCount, playingWords, playsWords } from "./game-words";
import { GameArt } from "./GameArt";

/** A game on a grid: its drawn cover, its name and maker, who is playing and how it was played. */
export function GameCard({
  project,
  profiles,
  stats,
  hearts,
}: {
  project: Project;
  profiles: Record<string, ProfileMetadata> | undefined;
  stats?: { playing: number; plays: number };
  hearts?: { hearts: number };
}) {
  if (!project.game) return null;
  return (
    <Link
      className="group block rounded-3xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint-ink"
      data-testid="game-card"
      params={{ ref: projectRef(project) }}
      to="/g/$ref"
    >
      <GameArt
        className="aspect-[4/5] w-full rounded-3xl shadow-[0_10px_30px_-18px_rgba(0,0,0,0.9)] transition-transform duration-200 group-hover:-translate-y-0.5"
        game={project.game}
      >
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent"
        />
        {(stats?.playing ?? 0) > 0 ? (
          <p className="absolute top-2.5 left-2.5 flex items-center gap-1 rounded-full bg-black/55 px-2 py-1 text-2xs font-semibold text-white/95 backdrop-blur-sm">
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full bg-mint"
            />
            {playingWords(stats?.playing ?? 0)}
          </p>
        ) : null}
        {project.game.mode === "multi" ? (
          <p className="absolute top-2.5 right-2.5 flex items-center gap-1 rounded-full bg-black/40 px-2 py-1 text-2xs font-semibold text-white/85">
            <Users aria-hidden="true" size={11} />
            Multi
          </p>
        ) : null}
        <div className="absolute inset-x-0 bottom-0 flex flex-col gap-0.5 p-3">
          <h3 className="headline line-clamp-2 text-base leading-tight text-white">
            {project.name}
          </h3>
          <p className="truncate text-2xs text-white/75">
            by {nameOf(profiles, project.author)}
          </p>
          <p className="mt-1 flex items-center gap-2 text-2xs text-white/85">
            {stats && stats.plays > 0 ? (
              <span>{playsWords(stats.plays)}</span>
            ) : null}
            {hearts && hearts.hearts > 0 ? (
              <span className="inline-flex items-center gap-0.5">
                <Heart aria-hidden="true" fill="currentColor" size={11} />
                <span aria-hidden="true">{compactCount(hearts.hearts)}</span>
                <span className="sr-only">
                  {hearts.hearts === 1 ? "heart" : "hearts"}
                </span>
              </span>
            ) : null}
            {stats && hearts && stats.plays === 0 && hearts.hearts === 0 ? (
              <span>New game</span>
            ) : null}
          </p>
        </div>
      </GameArt>
    </Link>
  );
}
