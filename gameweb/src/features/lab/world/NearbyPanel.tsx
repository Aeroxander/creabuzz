import { shortKey } from "./helpers";
import { CARD_CLASS } from "./styles";
import type { NpcView, PlayerView, WorldInfo } from "./types";

/** Nearby players, host NPCs (with needs) and the world-features note. */
export function NearbyPanel({
  activeWorld,
  players,
  npcs,
  hudSelf,
  displayName,
  playerPubkey,
}: {
  activeWorld: WorldInfo | null;
  players: PlayerView[];
  npcs: NpcView[];
  hudSelf: { pubkey: string; x: number; z: number } | null;
  displayName: string;
  playerPubkey: string | null;
}) {
  return (
    <section className={`${CARD_CLASS} hm-ledger`} data-testid="world-lab-nearby">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-2xs font-semibold tracking-wide text-muted uppercase">Nearby</h2>
        <span className="font-mono text-2xs text-muted">
          {players.length} {players.length === 1 ? "player" : "players"} · {npcs.length} NPCs
        </span>
      </div>
      <div className="mt-2">
        <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Players in range</h3>
        <ul className="mt-1.5 flex flex-col gap-1.5 text-xs" data-testid="world-lab-players">
          <li className="flex items-center justify-between gap-3" data-testid="world-lab-self-row">
            <span className="truncate font-semibold">{displayName} (you)</span>
            <span className="font-mono text-muted" data-testid="world-lab-self-pos">
              {hudSelf ? `${hudSelf.x.toFixed(1)} / ${hudSelf.z.toFixed(1)}` : "—"}
            </span>
          </li>
          {players
            .filter((player) => player.pubkey !== playerPubkey)
            .map((player) => (
              <li
                className="flex items-center justify-between gap-3"
                data-testid={`world-lab-player-${player.pubkey.slice(0, 8)}`}
                key={player.pubkey}
              >
                <span className="truncate font-semibold">{player.name || shortKey(player.pubkey)}</span>
                <span className="font-mono text-muted">
                  {player.x.toFixed(1)} / {player.z.toFixed(1)}
                </span>
              </li>
            ))}
        </ul>
        {players.length === 0 && activeWorld ? <p className="mt-2 text-xs text-muted">No one else in range.</p> : null}
      </div>
      {npcs.length > 0 ? (
        <div className="mt-3 border-t border-white/10 pt-3" data-testid="world-lab-npcs">
          <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Host NPCs</h3>
          <ul className="mt-1.5 flex flex-col gap-1.5 text-xs">
            {npcs.map((npc) => (
              <li className="flex flex-col gap-1" data-testid={`world-lab-npc-${npc.id}`} key={npc.id}>
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate font-semibold">
                    {npc.name}{" "}
                    <span className="font-mono text-2xs font-normal text-muted">
                      {npc.kind}
                      {npc.activity ? ` · ${npc.activity}` : ""}
                    </span>
                  </span>
                  <span className="font-mono text-muted">
                    {npc.x.toFixed(1)} / {npc.z.toFixed(1)}
                  </span>
                </div>
                {npc.needs && npc.needs.length > 0 ? (
                  <div
                    className="flex flex-wrap gap-1 font-mono text-2xs text-muted"
                    data-testid={`world-lab-npc-needs-${npc.id}`}
                  >
                    {npc.needs.map((need) => (
                      <span className="rounded bg-white/5 px-1.5 py-0.5" key={need.id}>
                        {need.id} {Math.round(need.value)}/{Math.round(need.max)}
                      </span>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {activeWorld && activeWorld.kind !== "garden" ? (
        <div className="mt-3 border-t border-white/10 pt-3">
          <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">World features</h3>
          <p className="mt-1 text-xs text-muted">
            This world has no claims module. Presence, chat, emotes and portals use the same protocol as the Garden
            sandbox.
          </p>
        </div>
      ) : null}
    </section>
  );
}
