import { shortKey } from "./helpers";
import type { DirectoryHost, ImportMode, PlayerView, WorldInfo } from "./types";

/** World & travel menu tab: current world, quick portal travel, target picker and host discovery. */
export function TravelPanel({
  activeWorld,
  worlds,
  hostUrl,
  hostServerId,
  players,
  status,
  connected,
  targetHostUrl,
  targetHostServerId,
  targetWorldId,
  targetWorlds,
  importMode,
  travelStatus,
  travelError,
  traveling,
  discoveringTarget,
  targetHostInput,
  directoryHosts,
  onSelectSameHostTarget,
  onTargetWorldChange,
  onImportModeChange,
  onTravel,
  onTargetHostInputChange,
  onDiscoverTarget,
}: {
  activeWorld: WorldInfo | null;
  worlds: WorldInfo[];
  hostUrl: string;
  hostServerId: string | null;
  players: PlayerView[];
  status: string;
  connected: boolean;
  targetHostUrl: string;
  targetHostServerId: string | null;
  targetWorldId: string | null;
  targetWorlds: WorldInfo[];
  importMode: ImportMode;
  travelStatus: string | null;
  travelError: string | null;
  traveling: boolean;
  discoveringTarget: boolean;
  targetHostInput: string;
  directoryHosts: DirectoryHost[];
  onSelectSameHostTarget: (worldId: string) => void;
  onTargetWorldChange: (worldId: string | null) => void;
  onImportModeChange: (mode: ImportMode) => void;
  onTravel: () => void;
  onTargetHostInputChange: (value: string) => void;
  onDiscoverTarget: (urlOverride?: string, preferredWorldId?: string) => void;
}) {
  const otherWorlds = worlds.filter((world) => world.worldId !== activeWorld?.worldId);
  const targetWorld = targetWorlds.find((world) => world.worldId === targetWorldId) ?? null;

  return (
    <div className="flex flex-col gap-3" data-testid="world-lab-travel">
      <section className="rounded-2xl border border-white/10 bg-black/20 p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-2xs font-semibold tracking-wide text-muted uppercase">You are in</p>
            <p className="mt-0.5 text-base font-semibold">{activeWorld?.name ?? "Not connected yet"}</p>
            <p className="mt-0.5 text-2xs text-muted">
              {activeWorld
                ? `${activeWorld.kind} · ${activeWorld.worldId} · ${players.length} in range`
                : "Set a world host from Lab tools, or close the menu and retry."}
            </p>
          </div>
          <span className="rounded-full bg-white/10 px-2.5 py-1 font-mono text-2xs text-muted">
            {connected ? "Connected" : status}
          </span>
        </div>
      </section>
      <section className="rounded-2xl border border-white/10 bg-black/20 p-3">
        <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Travel to another world</h3>
        <p className="mt-1 text-xs text-muted">
          Portal travel carries your soft profile — display name, inventory and profile fields. Claims and land stay
          behind; the target must trust this host&apos;s signed manifest.
        </p>
        <div className="mt-2 flex flex-col gap-1.5">
          {otherWorlds.map((worldInfo) => {
            const selected = targetWorldId === worldInfo.worldId && targetHostUrl === hostUrl;
            return (
              <button
                aria-pressed={selected}
                className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition ${
                  selected ? "border-mint-ink/60 bg-mint-ink/10" : "border-white/10 bg-black/20 hover:bg-white/5"
                }`}
                data-testid={`world-lab-quick-travel-${worldInfo.worldId}`}
                key={worldInfo.worldId}
                onClick={() => onSelectSameHostTarget(worldInfo.worldId)}
                type="button"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{worldInfo.name}</span>
                  <span className="block text-2xs text-muted">
                    {worldInfo.kind} · {worldInfo.players ?? 0} / {worldInfo.capacity ?? "?"} players
                  </span>
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-2xs font-semibold ${
                    selected ? "bg-mint-ink text-night" : "bg-white/10 text-muted"
                  }`}
                >
                  {selected ? "Selected" : "Travel here"}
                </span>
              </button>
            );
          })}
          {otherWorlds.length === 0 ? (
            <p className="text-xs text-muted">
              This host has no other worlds to visit. You can discover another host below.
            </p>
          ) : null}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <label className="text-xs font-semibold text-muted" htmlFor="world-lab-target-world">
            Destination world
            <select
              className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-ink"
              data-testid="world-lab-target-world"
              id="world-lab-target-world"
              onChange={(event) => onTargetWorldChange(event.target.value || null)}
              value={targetWorldId ?? ""}
            >
              {targetWorlds.length === 0 ? <option value="">No target worlds</option> : null}
              {targetWorlds.map((worldInfo) => (
                <option key={worldInfo.worldId} value={worldInfo.worldId}>
                  {worldInfo.name} · {worldInfo.kind}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-muted" htmlFor="world-lab-import-mode">
            Profile import
            <select
              className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-ink"
              data-testid="world-lab-import-mode"
              id="world-lab-import-mode"
              onChange={(event) => onImportModeChange(event.target.value as ImportMode)}
              value={importMode}
            >
              <option value="new-character">new-character (empty profile only)</option>
              <option value="merge">merge (refuse conflicts)</option>
              <option value="visitor-snapshot">visitor-snapshot (do not merge)</option>
            </select>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            className="btn btn-secondary btn-sm"
            data-testid="world-lab-travel-button"
            disabled={!activeWorld || !targetWorld || traveling || discoveringTarget}
            onClick={() => void onTravel()}
            type="button"
          >
            {traveling ? "Travelling…" : targetWorld ? `Travel to ${targetWorld.name}` : "Travel"}
          </button>
          <span className="text-2xs text-muted">
            {activeWorld && targetWorld
              ? `${activeWorld.name} → ${targetWorld.name} on ${targetHostServerId ? shortKey(targetHostServerId) : "target host"}`
              : "Join a source world and choose a target."}
          </span>
        </div>
        {travelStatus ? (
          <p className="mt-2 text-xs text-mint-ink" data-testid="world-lab-travel-status">
            {travelStatus}
          </p>
        ) : null}
        {travelError ? (
          <p className="mt-2 text-xs text-danger" data-testid="world-lab-travel-error">
            {travelError}
          </p>
        ) : null}
      </section>
      <details className="rounded-2xl border border-white/10 bg-black/20 p-3" data-testid="world-lab-other-hosts">
        <summary className="cursor-pointer text-2xs font-semibold tracking-wide text-muted uppercase">
          Travel to another host
        </summary>
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void onDiscoverTarget();
          }}
        >
          <label className="min-w-48 flex-1 text-xs font-semibold text-muted" htmlFor="world-lab-target-host">
            Target host
            <input
              className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs text-ink"
              data-testid="world-lab-target-host"
              id="world-lab-target-host"
              onChange={(event) => onTargetHostInputChange(event.target.value)}
              spellCheck={false}
              value={targetHostInput}
            />
          </label>
          <button
            className="btn btn-secondary btn-sm"
            data-testid="world-lab-target-discover"
            disabled={discoveringTarget}
            type="submit"
          >
            {discoveringTarget ? "Looking…" : "Find worlds"}
          </button>
        </form>
        {directoryHosts.length > 0 ? (
          <div className="mt-3 border-t border-white/10 pt-3" data-testid="world-lab-directory">
            <p className="text-xs font-semibold text-muted">
              Seed directory from {hostServerId ? shortKey(hostServerId) : "this host"}
            </p>
            <div className="mt-2 flex flex-col gap-1.5">
              {directoryHosts.map((directoryHost) => (
                <div className="flex flex-wrap items-center gap-2" key={directoryHost.serverId}>
                  <span className="font-mono text-2xs text-muted">{directoryHost.serverId}</span>
                  {directoryHost.manifests.map((directoryWorld) => (
                    <button
                      className="rounded-full bg-white/10 px-2.5 py-1 text-xs font-semibold text-ink hover:bg-white/20"
                      data-testid={`world-lab-directory-${directoryHost.serverId}-${directoryWorld.worldId}`}
                      key={`${directoryHost.serverId}-${directoryWorld.worldId}`}
                      onClick={() => void onDiscoverTarget(directoryWorld.url || directoryHost.url, directoryWorld.worldId)}
                      type="button"
                    >
                      {directoryWorld.name} · {directoryWorld.worldId}
                    </button>
                  ))}
                </div>
              ))}
            </div>
            <p className="mt-2 text-2xs text-muted">
              Discovery is not trust: portals still require the target to trust the source manifest.
            </p>
          </div>
        ) : null}
      </details>
    </div>
  );
}
