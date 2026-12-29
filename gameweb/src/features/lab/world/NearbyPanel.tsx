import { Users } from "lucide-react";
import { HmHearts } from "./HmHearts";
import { shortKey } from "./helpers";
import { CARD_CLASS } from "./styles";
import type { FriendshipView, NpcView, PlayerView, WorldInfo } from "./types";

/**
 * Nearby players and host neighbours (villagers and farm animals), written as a
 * cozy neighbours card rather than a debug list: counts are icon chips, NPC rows
 * get a little medallion and role tag, and coordinates/need numbers live in hover
 * titles instead of the main reading line. Rows never imply trades or requests.
 */
export function NearbyPanel({
  activeWorld,
  players,
  npcs,
  hudSelf,
  displayName,
  playerPubkey,
  friendship = [],
}: {
  activeWorld: WorldInfo | null;
  players: PlayerView[];
  npcs: NpcView[];
  hudSelf: { pubkey: string; x: number; z: number } | null;
  displayName: string;
  playerPubkey: string | null;
  /** Host-authoritative friendships; absent on hosts/worlds without the feature. */
  friendship?: FriendshipView[];
}) {
  const others = players.filter((player) => player.pubkey !== playerPubkey);
  const friendshipByNpc = new Map(friendship.map((row) => [row.npcId, row]));
  return (
    <section className={`${CARD_CLASS} hm-ledger`} data-testid="world-lab-nearby">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-2xs font-semibold tracking-wide text-muted uppercase">Nearby</h2>
        <span className="hm-nearby-counts">
          <span
            aria-label={`${players.length} ${players.length === 1 ? "player" : "players"} nearby`}
            className="hm-nearby-count"
            title={`${players.length} ${players.length === 1 ? "player" : "players"} nearby`}
          >
            <Users aria-hidden="true" size={12} />
            {players.length}
          </span>
          <span
            aria-label={`${npcs.length} ${npcs.length === 1 ? "neighbour" : "neighbours"} nearby`}
            className="hm-nearby-count"
            title={`${npcs.length} ${npcs.length === 1 ? "neighbour" : "neighbours"} nearby`}
          >
            <span aria-hidden="true" className="hm-nearby-leaf" />
            {npcs.length}
          </span>
        </span>
      </div>

      <div className="mt-2">
        <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Players</h3>
        <ul className="mt-1.5 flex flex-col gap-1.5 text-xs" data-testid="world-lab-players">
          <li
            className="hm-nearby-player"
            data-testid="world-lab-self-row"
            title={hudSelf ? `Your spot: ${hudSelf.x.toFixed(1)}, ${hudSelf.z.toFixed(1)}` : undefined}
          >
            <span aria-hidden="true" className="hm-nearby-dot hm-nearby-dot--self" />
            <span className="truncate font-semibold">{displayName}</span>
            <span className="hm-nearby-you">You</span>
          </li>
          {others.map((player) => (
            <li
              className="hm-nearby-player"
              data-testid={`world-lab-player-${player.pubkey.slice(0, 8)}`}
              key={player.pubkey}
              title={`At ${player.x.toFixed(1)}, ${player.z.toFixed(1)}`}
            >
              <span aria-hidden="true" className="hm-nearby-dot" />
              <span className="truncate font-semibold">{player.name || shortKey(player.pubkey)}</span>
            </li>
          ))}
        </ul>
        {others.length === 0 ? (
          <p className="hm-nearby-quiet">
            {activeWorld ? "It’s quiet out here. Someone may wander by soon." : "No one else in range."}
          </p>
        ) : null}
      </div>

      {npcs.length > 0 ? (
        <div className="mt-3 border-t border-white/10 pt-3" data-testid="world-lab-npcs">
          <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Neighbours</h3>
          <ul className="mt-1.5 flex flex-col gap-2 text-xs">
            {npcs.map((npc) => {
              const bond = friendshipByNpc.get(npc.id);
              return (
                <li
                  className="hm-nearby-player"
                  data-testid={`world-lab-npc-${npc.id}`}
                  key={npc.id}
                  title={`${npc.name} is at ${npc.x.toFixed(1)}, ${npc.z.toFixed(1)}`}
                >
                  <span aria-hidden="true" className="hm-npc-medallion">
                    {npc.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="hm-npc-body">
                    <span className="hm-npc-name-line">
                      <span className="truncate font-semibold">{npc.name}</span>
                      <span className="hm-npc-role">{npc.kind}</span>
                    </span>
                    {npc.activity || bond ? (
                      <span className="hm-npc-meta-line">
                        {npc.activity ? <span className="hm-npc-activity">{npc.activity}</span> : null}
                        {bond ? (
                          <HmHearts
                            hearts={bond.hearts}
                            maxHearts={bond.maxHearts}
                            name={npc.name}
                            size={11}
                            testId={`world-lab-friendship-${npc.id}`}
                          />
                        ) : null}
                      </span>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
