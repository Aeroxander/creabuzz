import { CARD_CLASS } from "./styles";
import type { WorldInfo } from "./types";

/** Connection/loading card shown while the world is being joined or the host is unreachable. */
export function WelcomeCard({
  activeWorld,
  connectionError,
  status,
  onRetry,
  onOpenConnectionSettings,
}: {
  activeWorld: WorldInfo | null;
  connectionError: string | null;
  status: string;
  onRetry: () => void;
  onOpenConnectionSettings: () => void;
}) {
  return (
    <section className={`${CARD_CLASS} w-full`}>
      <p className="text-2xs font-semibold tracking-[0.18em] text-mint-ink uppercase">One Game</p>
      <h1 className="headline mt-1 text-3xl">{activeWorld ? activeWorld.name : "Finding a world…"}</h1>
      <p className="mt-1 text-sm text-muted">
        {activeWorld
          ? "You're connected. The world is loading around you."
          : connectionError
            ? "The world host could not be reached. Check that the host is running, or set another one in Lab tools."
            : "Connecting to the world host and checking its signed worlds."}
      </p>
      <p className="mt-2 font-mono text-xs text-mint-ink">{status}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          className="btn btn-secondary btn-sm"
          data-testid="world-lab-welcome-retry"
          onClick={onRetry}
          type="button"
        >
          Try again
        </button>
        <button className="btn btn-ghost btn-sm text-ink" onClick={onOpenConnectionSettings} type="button">
          Connection settings
        </button>
      </div>
    </section>
  );
}
