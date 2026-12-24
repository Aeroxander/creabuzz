import { gamePlayTemplate } from "@creaton/core/project/game.ts";
import { useQueryClient } from "@tanstack/react-query";
import { Expand, ExternalLink, Play, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAccount } from "../../lib/account";
import { track } from "../../lib/analytics";
import { publishAsUser } from "../../lib/relay";
import { Button, buttonClass } from "../../ui/button";
import { cn } from "../../ui/cn";
import type { Project } from "../project/project-record";
import { GameArt } from "./GameArt";
import { GAME_FRAME_ATTRIBUTES, frameSandbox } from "./game-frame";
import { playingWords } from "./game-words";
import { withItemFrameSettings } from "./item-frame";
import { useItemOwnerBridge } from "./use-item-owner";

function newSession(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** One play and then a heartbeat while the game is open: one session, many records, one play in the count. */
function usePlayBeacon(
  project: Project,
  session: string | null,
  playing: boolean,
) {
  const { pubkey } = useAccount();
  const queryClient = useQueryClient();
  const [problem, setProblem] = useState(false);
  const trackedPlay = useRef<string | null>(null);
  useEffect(() => {
    if (!playing || !pubkey || !session) return;
    let stopped = false;
    let lastSent = 0;
    const send = async () => {
      try {
        await publishAsUser(
          gamePlayTemplate(
            project.coordinate,
            project.author,
            session,
            Math.floor(Date.now() / 1000),
          ),
          "Your play could not be counted.",
        );
        if (trackedPlay.current !== session) {
          trackedPlay.current = session;
          track("play_start", { game: project.coordinate });
        }
        if (stopped) return;
        lastSent = Date.now();
        setProblem(false);
        void queryClient.invalidateQueries({ queryKey: ["games", "plays"] });
      } catch {
        if (!stopped) setProblem(true);
      }
    };
    void send();
    // While the tab is visible, send the same session again — a heartbeat, not a new play.
    const beat = () => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - lastSent >= 45_000
      ) {
        void send();
      }
    };
    const timer = window.setInterval(beat, 15_000);
    document.addEventListener("visibilitychange", beat);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", beat);
    };
  }, [
    playing,
    pubkey,
    session,
    project.coordinate,
    project.author,
    queryClient,
  ]);
  return problem;
}

/**
 * The game area. Before the press it is the drawn cover; the press loads the link in a sandboxed frame on its own
 * origin, counts a play for a signed-in player and keeps the "playing now" heartbeat going while the tab is visible.
 */
export function GamePlayer({
  project,
  playingNow,
}: {
  project: Project;
  playingNow: number;
}) {
  const game = project.game;
  const [playing, setPlaying] = useState(false);
  const [session, setSession] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const shell = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const problem = usePlayBeacon(project, session, playing);
  const gameOrigin = (() => {
    try {
      return game ? new URL(game.url).origin : "";
    } catch {
      return "";
    }
  })();
  useItemOwnerBridge(frameRef, gameOrigin);
  if (!game) return null;

  const sandbox = frameSandbox(game.url);
  const begin = () => {
    setLoaded(false);
    setSession(newSession());
    setPlaying(true);
  };
  const stop = () => {
    setPlaying(false);
    setSession(null);
    setLoaded(false);
  };
  const fullscreen = () => {
    void shell.current?.requestFullscreen?.().catch(() => undefined);
  };

  return (
    <div className="flex flex-col gap-2" data-testid="game-player">
      <div
        className="relative aspect-[4/3] w-full overflow-hidden rounded-3xl bg-black"
        ref={shell}
      >
        {playing && sandbox ? (
          <>
            <iframe
              {...GAME_FRAME_ATTRIBUTES}
              allow="autoplay; gamepad; cross-origin-isolated"
              allowFullScreen
              className="absolute inset-0 h-full w-full border-0 bg-black"
              data-testid="game-frame"
              onLoad={() => setLoaded(true)}
              ref={frameRef}
              referrerPolicy="no-referrer"
              sandbox={sandbox}
              src={withItemFrameSettings(game.url, game.package)}
              title={`${project.name}, playable game`}
            />
            {!loaded ? (
              <p className="glass glass-text pointer-events-none absolute bottom-3 left-3 rounded-full px-3 py-1 text-xs text-white">
                Loading the game…
              </p>
            ) : null}
            <div className="absolute top-2 right-2 flex gap-1.5">
              <Button
                aria-label="Full screen"
                className="w-10 rounded-full px-0"
                data-testid="game-fullscreen"
                onClick={fullscreen}
                size="sm"
                variant="secondary"
              >
                <Expand aria-hidden="true" size={16} />
              </Button>
              <Button
                aria-label="Close the game"
                className="w-10 rounded-full px-0"
                data-testid="game-close"
                onClick={stop}
                size="sm"
                variant="secondary"
              >
                <X aria-hidden="true" size={16} />
              </Button>
            </div>
          </>
        ) : (
          <GameArt className="h-full w-full" game={game} large>
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent"
            />
            {playingNow > 0 ? (
              <p className="absolute top-3 left-3 flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 text-xs font-semibold text-white/95 backdrop-blur-sm">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-mint"
                />
                {playingWords(playingNow)}
              </p>
            ) : null}
            {sandbox ? (
              <div className="absolute inset-x-0 bottom-4 flex justify-center">
                <button
                  className={cn(
                    buttonClass({ variant: "primary" }),
                    "h-14 px-8 text-lg shadow-[0_12px_30px_-10px_rgba(0,0,0,0.8)]",
                  )}
                  data-testid="game-play"
                  onClick={begin}
                  type="button"
                >
                  <Play aria-hidden="true" fill="currentColor" size={20} />
                  Play
                </button>
              </div>
            ) : (
              <div className="absolute inset-x-0 bottom-0 p-4">
                <p className="rounded-xl bg-black/60 p-3 text-sm text-white/90">
                  This game's link is on this site, so it is not opened inside
                  this page. You can open it in a new tab instead.
                </p>
              </div>
            )}
          </GameArt>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted">
        <a
          className="inline-flex items-center gap-1 font-semibold text-mint-ink underline-offset-2 hover:underline"
          href={game.url}
          rel="noopener noreferrer"
          target="_blank"
        >
          Open in a new tab
          <ExternalLink aria-hidden="true" size={12} />
        </a>
        {problem ? (
          <p className="text-warn" role="status">
            Your play is not being counted right now. We will try again.
          </p>
        ) : null}
      </div>
    </div>
  );
}
