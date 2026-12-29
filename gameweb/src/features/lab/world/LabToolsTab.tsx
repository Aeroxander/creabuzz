import { Link } from "one";
import type { AvatarAssets, WorldInfo } from "./types";

/** Lab tools menu tab: host connection, world picker, manifest state and reference-client notes. */
export function LabToolsTab({
  hostInput,
  onHostInputChange,
  onConnect,
  loadingWorlds,
  worlds,
  selectedWorldId,
  onSelectWorld,
  activeWorld,
  avatarAssets,
  npcAssets,
}: {
  hostInput: string;
  onHostInputChange: (value: string) => void;
  onConnect: () => void;
  loadingWorlds: boolean;
  worlds: WorldInfo[];
  selectedWorldId: string | null;
  onSelectWorld: (worldId: string) => void;
  activeWorld: WorldInfo | null;
  avatarAssets: AvatarAssets | "loading" | "failed";
  npcAssets: Record<string, AvatarAssets> | "loading";
}) {
  return (
    <div className="flex flex-col gap-3">
      <section className="rounded-2xl border border-white/10 bg-black/20 p-3">
        <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">World host</h3>
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            onConnect();
          }}
        >
          <label className="min-w-48 flex-1 text-xs font-semibold text-muted" htmlFor="world-lab-host">
            World host
            <input
              className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs text-ink"
              data-testid="world-lab-host-input"
              id="world-lab-host"
              onChange={(event) => onHostInputChange(event.target.value)}
              spellCheck={false}
              value={hostInput}
            />
          </label>
          <button className="btn btn-secondary btn-sm" data-testid="world-lab-connect" disabled={loadingWorlds} type="submit">
            {loadingWorlds ? "Connecting…" : "Connect"}
          </button>
        </form>
        <div className="mt-3 flex flex-wrap gap-2" data-testid="world-lab-worlds">
          {worlds.map((worldInfo) => (
            <button
              aria-pressed={worldInfo.worldId === selectedWorldId}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                worldInfo.worldId === selectedWorldId ? "bg-mint-ink text-night" : "bg-white/10 text-ink"
              }`}
              data-testid={`world-tab-${worldInfo.worldId}`}
              key={worldInfo.worldId}
              onClick={() => onSelectWorld(worldInfo.worldId)}
              type="button"
            >
              {worldInfo.name} · {worldInfo.kind}
            </button>
          ))}
          {worlds.length === 0 ? <span className="text-xs text-muted">No worlds loaded.</span> : null}
        </div>
        {activeWorld ? (
          <p className="mt-2 font-mono text-2xs text-muted" data-testid="world-lab-manifest">
            {activeWorld.manifestVerified
              ? `Signed manifest verified · ${(activeWorld.verifiedManifestHash ?? "").slice(0, 24)}…`
              : `Manifest not verified · ${activeWorld.manifestReason ?? "unknown"}`}
          </p>
        ) : null}
      </section>
      <section className="rounded-2xl border border-white/10 bg-black/20 p-3">
        <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Reference client</h3>
        <p className="mt-1 text-xs text-muted">
          A world-agnostic reference client for the Creaton game-framework protocol. The host owns players, claims and
          crops; this page only renders the entities in interest range and sends commands.
        </p>
        <p className="mt-2 text-xs text-muted">
          WASD moves camera-relative, Shift runs, Space jumps; drag the scene to orbit and use the wheel to zoom. The
          local controller predicts against the host&apos;s advertised collision layout; the host simulates the same
          jump/gravity arc, clamps step speed/collision and owns the accepted position. Remote players are smoothly
          interpolated, and their garden actions replay the host-validated event as a <span className="font-mono">Use</span>{" "}
          animation. Press E near a host NPC to talk, or near a Garden plot to tend it. Chat and emotes broadcast through
          Colyseus.
        </p>
        <p className="mt-2 font-mono text-2xs text-muted" data-testid="world-lab-avatar">
          {avatarAssets === "loading"
            ? "Loading five-clip farmer avatar…"
            : avatarAssets === "failed"
              ? "Box avatar fallback (farmer and sprout assets unavailable)"
              : "Five-clip farmer avatar (Idle/Walk/Run/Jump/Use; sprout fallback)"}
        </p>
        <p className="mt-1 font-mono text-2xs text-muted" data-testid="world-lab-npc-avatar">
          {npcAssets === "loading"
            ? "Loading villager NPC avatars…"
            : Object.keys(npcAssets).length === 0
              ? "Host NPC avatar: farmer fallback (villager assets unavailable)"
              : "Host NPC avatars: Wren, Pip, Bram and Tilly rigs (Idle/Walk/Run/Jump/Use)"}
        </p>
        <p className="mt-2 text-2xs text-muted">
          Labs: <Link className="text-mint-ink underline" href="/lab/one-game">FPS</Link> ·{" "}
          <Link className="text-mint-ink underline" href="/lab/engine">Engine</Link> ·{" "}
          <Link className="text-mint-ink underline" href="/lab/assets">Assets</Link> ·{" "}
          <Link className="text-mint-ink underline" href="/lab/play">Play</Link> ·{" "}
          <Link className="text-mint-ink underline" href="/lab/moderation">Moderation</Link>
        </p>
      </section>
    </div>
  );
}
