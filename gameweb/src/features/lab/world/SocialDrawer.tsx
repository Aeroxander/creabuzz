import { X } from "lucide-react";
import { nameOf, type ProfileMetadata } from "../../../lib/profiles";
import type { useFriends } from "../use-friends";
import { WorldSocialPanel } from "../WorldSocialPanel";
import { shortKey } from "./helpers";
import { CARD_CLASS, ICON_HUD_BUTTON_CLASS } from "./styles";
import type { PlayerView, WorldInfo } from "./types";

type FriendsState = ReturnType<typeof useFriends>;

/** Friends and private-social drawer: invite link, mutual friends, follow/mute actions and host social tools. */
export function SocialDrawer({
  displayName,
  inviteUrl,
  inviteCopied,
  socialActionError,
  social,
  friendProfiles,
  players,
  playerPubkey,
  activeWorld,
  hostServerId,
  hostUrl,
  onCopyInvite,
  onRunSocial,
  onClose,
}: {
  displayName: string;
  inviteUrl: string;
  inviteCopied: boolean;
  socialActionError: string | null;
  social: FriendsState;
  friendProfiles: Record<string, ProfileMetadata> | undefined;
  players: PlayerView[];
  playerPubkey: string | null;
  activeWorld: WorldInfo | null;
  hostServerId: string | null;
  hostUrl: string;
  onCopyInvite: () => void;
  onRunSocial: (action: () => Promise<unknown>) => void;
  onClose: () => void;
}) {
  const friendCount = social.friends.length;

  return (
    <div
      aria-label="Friends and social"
      aria-modal="true"
      className="fixed inset-0 z-50 flex justify-start"
      role="dialog"
    >
      <button
        aria-label="Close friends and social"
        className="absolute inset-0 cursor-default bg-black/65 backdrop-blur-sm"
        onClick={onClose}
        tabIndex={-1}
        type="button"
      />
      <div className="glass-text relative flex h-full w-[min(30rem,100vw)] flex-col overflow-hidden rounded-r-3xl border-r border-white/10 p-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-2xs font-semibold tracking-[0.18em] text-mint-ink uppercase">Social</p>
            <h2 className="headline mt-0.5 truncate text-2xl">Friends &amp; groups</h2>
            <p className="mt-0.5 truncate text-2xs text-muted">
              {displayName} · {friendCount} mutual friends
            </p>
          </div>
          <button
            aria-label="Close friends and social"
            className={ICON_HUD_BUTTON_CLASS}
            data-testid="world-lab-social-close"
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
          <div className="flex flex-col gap-3">
            {inviteUrl ? (
              <section className={CARD_CLASS} data-testid="world-lab-invite">
                <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Invite a friend</h3>
                <p className="mt-1 text-xs text-muted">Send this link; they open the same world as a second player.</p>
                <p
                  className="mt-1.5 break-all rounded-lg border border-white/10 bg-black/25 px-2 py-1.5 font-mono text-2xs text-muted"
                  data-testid="world-lab-invite-link"
                >
                  {inviteUrl}
                </p>
                <button
                  className="btn btn-secondary btn-sm mt-2"
                  data-testid="world-lab-invite-copy"
                  disabled={!inviteUrl}
                  onClick={() => void onCopyInvite()}
                  type="button"
                >
                  {inviteCopied ? "Invite link copied" : "Copy invite link"}
                </button>
              </section>
            ) : null}
            <section className={CARD_CLASS} data-testid="world-lab-social">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Friends &amp; safety</h3>
              </div>
              <p className="mt-1 text-xs text-muted">
                Friends are mutual follows on your Nostr identity (NIP-02); follow and private mute lists travel with
                your account. Muted players&apos; chat is hidden here. This is the social MVP; host moderation and private
                friend-request lists are the next layer.
              </p>
              {socialActionError ? (
                <p className="mt-2 text-xs text-danger" data-testid="world-lab-social-error">
                  {socialActionError}
                </p>
              ) : null}
              {social.error ? <p className="mt-2 text-xs text-warn">{social.error}</p> : null}
              <div className="mt-3 grid gap-4">
                <div>
                  <h4 className="text-xs font-semibold text-muted">Mutual friends ({social.friends.length})</h4>
                  <ul className="mt-1.5 flex flex-col gap-1 text-xs" data-testid="world-lab-friends">
                    {social.friends.map((friend) => (
                      <li
                        className="flex items-center justify-between gap-2"
                        data-testid={`world-lab-friend-${friend.slice(0, 8)}`}
                        key={friend}
                      >
                        <span className="truncate font-semibold">
                          {friendProfiles?.[friend] ? nameOf(friendProfiles, friend) : shortKey(friend)}
                        </span>
                        <button
                          className="btn btn-ghost btn-sm text-ink"
                          disabled={social.pending}
                          onClick={() => void onRunSocial(() => social.unfollow(friend))}
                          type="button"
                        >
                          Unfollow
                        </button>
                      </li>
                    ))}
                    {social.friends.length === 0 ? (
                      <li className="text-muted">
                        {!social.followersReady && !social.followersFailed
                          ? "Loading friends…"
                          : "No mutual friends yet. Follow someone in range and have them follow back."}
                      </li>
                    ) : null}
                  </ul>
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-muted">Players in range</h4>
                  <ul className="mt-1.5 flex flex-col gap-1 text-xs" data-testid="world-lab-player-actions">
                    {players
                      .filter((player) => player.pubkey !== playerPubkey)
                      .map((player) => {
                        const following = social.following.has(player.pubkey);
                        const muted = social.mutes.muted.has(player.pubkey);
                        const short = player.pubkey.slice(0, 8);
                        return (
                          <li className="flex flex-wrap items-center justify-between gap-2" key={player.pubkey}>
                            <span className="min-w-0 flex-1 truncate font-semibold">
                              {player.name || shortKey(player.pubkey)}
                            </span>
                            <span className="flex gap-1">
                              <button
                                className="btn btn-ghost btn-sm text-ink"
                                data-testid={`world-lab-follow-${short}`}
                                disabled={social.pending}
                                onClick={() =>
                                  void onRunSocial(() =>
                                    following ? social.unfollow(player.pubkey) : social.follow(player.pubkey, true),
                                  )
                                }
                                type="button"
                              >
                                {following ? "Following" : "Follow"}
                              </button>
                              <button
                                className="btn btn-ghost btn-sm text-ink"
                                data-testid={`world-lab-mute-${short}`}
                                disabled={social.pending}
                                onClick={() =>
                                  void onRunSocial(() =>
                                    muted ? social.showAgain(player.pubkey) : social.hide(player.pubkey),
                                  )
                                }
                                type="button"
                              >
                                {muted ? "Unmute" : "Mute"}
                              </button>
                            </span>
                          </li>
                        );
                      })}
                    {players.filter((player) => player.pubkey !== playerPubkey).length === 0 ? (
                      <li className="text-muted">No other players in range to follow or mute.</li>
                    ) : null}
                  </ul>
                </div>
              </div>
            </section>
            {activeWorld && hostServerId && playerPubkey ? (
              <WorldSocialPanel
                hostServerId={hostServerId}
                hostUrl={hostUrl}
                playerPubkey={playerPubkey}
                players={players}
                shardId={activeWorld.shardId}
                worldId={activeWorld.worldId}
              />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
