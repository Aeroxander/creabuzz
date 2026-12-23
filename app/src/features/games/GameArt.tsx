/**
 * A game's cover, drawn on the device from the colours and the mark the maker chose. No picture is loaded from another
 * website, so a card cannot fail to load because of someone else's server, and cannot be tracked by one.
 */
import type { GameInfo, GameColor } from "@creaton/core/project/game.ts";
import type { ReactNode } from "react";
import { cn } from "../../ui/cn";

interface Palette {
  from: string;
  to: string;
  glow: string;
}

export const GAME_PALETTES: Record<GameColor, Palette> = {
  violet: { from: "#1a0b3f", to: "#8b5cf6", glow: "rgba(255, 208, 255, 0.55)" },
  pink: { from: "#3b0a2a", to: "#ec4899", glow: "rgba(255, 204, 229, 0.55)" },
  lime: { from: "#052e1c", to: "#84cc16", glow: "rgba(220, 255, 170, 0.5)" },
  cyan: { from: "#052a3a", to: "#06b6d4", glow: "rgba(196, 246, 255, 0.55)" },
  amber: { from: "#3a1a04", to: "#f59e0b", glow: "rgba(255, 228, 168, 0.55)" },
  red: { from: "#3b0a10", to: "#ef4444", glow: "rgba(255, 205, 170, 0.5)" },
};

export function GameArt({
  game,
  className,
  large = false,
  children,
}: {
  game: GameInfo;
  className?: string;
  /** A hero mark (one size larger than a card's). */
  large?: boolean;
  children?: ReactNode;
}) {
  const palette = GAME_PALETTES[game.color];
  return (
    <div
      className={cn("relative isolate overflow-hidden bg-night", className)}
      data-game-art={game.color}
    >
      {game.cover ? (
        <img
          alt=""
          className="absolute inset-0 h-full w-full object-cover"
          decoding="async"
          loading="lazy"
          referrerPolicy="no-referrer"
          src={game.cover}
        />
      ) : (
        <>
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{
              background: `radial-gradient(90% 80% at 14% 0%, ${palette.glow} 0%, transparent 58%), linear-gradient(145deg, ${palette.from} 0%, ${palette.to} 100%)`,
            }}
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 opacity-25"
            style={{
              backgroundImage:
                "radial-gradient(circle at 1px 1px, rgba(255,255,255,0.9) 1px, transparent 1.6px)",
              backgroundSize: "22px 22px",
            }}
          />
          <span
            aria-hidden="true"
            className={cn(
              "absolute -right-3 -bottom-5 -rotate-12 leading-none opacity-35 select-none",
              large ? "text-9xl" : "text-8xl",
            )}
          >
            {game.mark}
          </span>
          <span
            aria-hidden="true"
            className={cn(
              "absolute -top-5 -left-3 rotate-12 leading-none opacity-25 select-none",
              large ? "text-8xl" : "text-6xl",
            )}
          >
            {game.mark}
          </span>
        </>
      )}
      {children}
    </div>
  );
}
