import { useCallback, useEffect, useMemo, useState } from "react";
import { buildPlayerSessionProof } from "./world-auth";

/**
 * Host-local private social layer for the reference world:
 * private friend requests/friends/blocks, invite-only/open groups/towns with roles, and player reports.
 * This complements the Nostr mutual-follow "Friends & Safety" panel: it is private to this host and not yet portable
 * across hosts; the world protocol itself has no social-graph primitive.
 */

interface SocialGroupView {
  groupId: string;
  worldId: string;
  name: string;
  owner: string;
  visibility: "invite-only" | "open";
  members: Record<string, "owner" | "moderator" | "member">;
  memberCount: number;
  joined: boolean;
  invited: boolean;
  inviteFrom?: string;
  createdAt: number;
}

interface SocialStateView {
  playerPubkey: string;
  friends: Array<{ pubkey: string; since: number }>;
  incomingFriendRequests: Array<{ from: string; createdAt: number }>;
  outgoingFriendRequests: Array<{ to: string; createdAt: number }>;
  blocked: string[];
  groups: SocialGroupView[];
  incomingGroupInvites: Array<{ groupId: string; groupName: string; from: string; createdAt: number }>;
}

interface WorldSocialPanelProps {
  hostUrl: string;
  hostServerId: string;
  worldId: string;
  shardId: string;
  playerPubkey: string;
  players: Array<{ pubkey: string; name: string }>;
}

function short(pubkey: string): string {
  return pubkey.length > 12 ? `${pubkey.slice(0, 6)}…${pubkey.slice(-4)}` : pubkey;
}

export function WorldSocialPanel({ hostUrl, hostServerId, worldId, shardId, playerPubkey, players }: WorldSocialPanelProps) {
  const [state, setState] = useState<SocialStateView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [friendTarget, setFriendTarget] = useState("");
  const [groupName, setGroupName] = useState("");
  const [groupVisibility, setGroupVisibility] = useState<"invite-only" | "open">("invite-only");
  const [inviteInput, setInviteInput] = useState<Record<string, string>>({});
  const [reportTarget, setReportTarget] = useState("");
  const [reportReason, setReportReason] = useState("harassment");
  const [reportDetail, setReportDetail] = useState("");

  const post = useCallback(
    async <T,>(path: string, body: Record<string, unknown> = {}): Promise<T> => {
      const auth = await buildPlayerSessionProof({
        purpose: "social",
        playerPubkey,
        serverId: hostServerId,
        worldId,
        shardId,
      });
      const response = await fetch(`${hostUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ worldId, playerPubkey, auth, ...body }),
      });
      const payload = (await response.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
      if (!response.ok || payload.ok === false) throw new Error(payload.error ?? `social action failed (HTTP ${response.status})`);
      return payload;
    },
    [hostUrl, hostServerId, worldId, shardId, playerPubkey],
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await post<SocialStateView>("/social/state");
      setState(result);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not load private social state.");
    } finally {
      setLoading(false);
    }
  }, [post]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const names = useMemo(() => new Map(players.map((player) => [player.pubkey, player.name])), [players]);
  const label = (pubkey: string) => names.get(pubkey) || short(pubkey);

  const act = async (action: () => Promise<unknown>, success?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      if (success) setNotice(success);
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The social action failed.");
    } finally {
      setBusy(false);
    }
  };

  const sendFriendRequest = () =>
    act(async () => {
      const target = friendTarget.trim().toLowerCase();
      if (!target) throw new Error("Enter a player pubkey first.");
      await post("/social/friends/request", { target });
      setFriendTarget("");
    }, "Friend request sent.");

  const reportPlayer = () =>
    act(async () => {
      const target = reportTarget.trim().toLowerCase();
      if (!target) throw new Error("Choose or enter the player to report.");
      await post("/social/reports", { target, reason: reportReason, ...(reportDetail.trim() ? { detail: reportDetail.trim() } : {}) });
      setReportTarget("");
      setReportDetail("");
    }, "Report sent to the host moderators.");

  return (
    <section className="glass rounded-2xl p-4" data-testid="world-lab-private-social">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">Private social &amp; groups</h2>
        <button className="btn btn-ghost btn-sm text-ink" disabled={busy || loading} onClick={() => void refresh()} type="button">
          Refresh
        </button>
      </div>
      <p className="mt-1 text-xs text-muted">
        Host-local private friends, invite-only/open groups (towns) and player reports. These are not yet portable
        across hosts and are separate from the public Nostr follows above. Never enter a recovery key here.
      </p>
      {loading ? <p className="mt-2 text-xs text-muted">Loading private social state…</p> : null}
      {error ? (
        <p className="mt-2 text-xs text-danger" data-testid="private-social-error">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="mt-2 text-xs text-mint-ink" data-testid="private-social-notice">
          {notice}
        </p>
      ) : null}

      {state ? (
        <div className="mt-3 grid gap-4 lg:grid-cols-2">
          <div>
            <h3 className="text-xs font-semibold text-muted">Private friends ({state.friends.length})</h3>
            {state.incomingFriendRequests.length > 0 ? (
              <div className="mt-2 rounded-lg border border-white/10 p-2" data-testid="incoming-friend-requests">
                <p className="text-2xs font-semibold text-muted uppercase">Incoming requests</p>
                <ul className="mt-1 flex flex-col gap-1 text-xs">
                  {state.incomingFriendRequests.map((request) => (
                    <li className="flex flex-wrap items-center justify-between gap-2" key={request.from}>
                      <span className="truncate">{label(request.from)}</span>
                      <span className="flex gap-1">
                        <button
                          className="btn btn-ghost btn-sm text-ink"
                          disabled={busy}
                          onClick={() => void act(() => post("/social/friends/respond", { from: request.from, accept: true }), "Friend request accepted.")}
                          type="button"
                        >
                          Accept
                        </button>
                        <button
                          className="btn btn-ghost btn-sm text-ink"
                          disabled={busy}
                          onClick={() => void act(() => post("/social/friends/respond", { from: request.from, accept: false }), "Friend request declined.")}
                          type="button"
                        >
                          Decline
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {state.outgoingFriendRequests.length > 0 ? (
              <p className="mt-2 text-2xs text-muted" data-testid="outgoing-friend-requests">
                Pending: {state.outgoingFriendRequests.map((request) => label(request.to)).join(", ")}
              </p>
            ) : null}
            <ul className="mt-2 flex flex-col gap-1 text-xs" data-testid="private-friends-list">
              {state.friends.map((friend) => (
                <li className="flex flex-wrap items-center justify-between gap-2" key={friend.pubkey}>
                  <span className="truncate font-semibold">{label(friend.pubkey)}</span>
                  <span className="flex gap-1">
                    <button
                      className="btn btn-ghost btn-sm text-ink"
                      disabled={busy}
                      onClick={() => void act(() => post("/social/friends/remove", { target: friend.pubkey }), "Friend removed.")}
                      type="button"
                    >
                      Remove
                    </button>
                    <button
                      className="btn btn-ghost btn-sm text-ink"
                      disabled={busy}
                      onClick={() => void act(() => post("/social/blocks", { target: friend.pubkey, blocked: true }), "Player blocked.")}
                      type="button"
                    >
                      Block
                    </button>
                  </span>
                </li>
              ))}
              {state.friends.length === 0 ? <li className="text-muted">No private friends yet.</li> : null}
            </ul>
            <form
              className="mt-2 flex flex-wrap gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void sendFriendRequest();
              }}
            >
              <label className="sr-only" htmlFor="private-friend-target">
                Player pubkey
              </label>
              <input
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs text-ink"
                data-testid="private-friend-target"
                id="private-friend-target"
                onChange={(event) => setFriendTarget(event.target.value)}
                placeholder="Friend's public key (64 hex)"
                spellCheck={false}
                value={friendTarget}
              />
              <button className="btn btn-secondary btn-sm" data-testid="private-friend-send" disabled={busy} type="submit">
                Add friend
              </button>
            </form>
            {state.blocked.length > 0 ? (
              <div className="mt-2" data-testid="blocked-list">
                <p className="text-2xs font-semibold text-muted uppercase">Blocked</p>
                <ul className="mt-1 flex flex-col gap-1 text-xs">
                  {state.blocked.map((blocked) => (
                    <li className="flex items-center justify-between gap-2" key={blocked}>
                      <span>{label(blocked)}</span>
                      <button
                        className="btn btn-ghost btn-sm text-ink"
                        disabled={busy}
                        onClick={() => void act(() => post("/social/blocks", { target: blocked, blocked: false }), "Player unblocked.")}
                        type="button"
                      >
                        Unblock
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>

          <div>
            <h3 className="text-xs font-semibold text-muted">Groups &amp; towns ({state.groups.length})</h3>
            <form
              className="mt-2 flex flex-wrap gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const name = groupName.trim();
                if (!name) return;
                void act(async () => {
                  await post("/social/groups", { name, visibility: groupVisibility });
                  setGroupName("");
                }, "Group created.");
              }}
            >
              <label className="sr-only" htmlFor="private-group-name">
                Group name
              </label>
              <input
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-ink"
                data-testid="private-group-name"
                id="private-group-name"
                maxLength={40}
                onChange={(event) => setGroupName(event.target.value)}
                placeholder="Town or group name"
                value={groupName}
              />
              <label className="sr-only" htmlFor="private-group-visibility">
                Visibility
              </label>
              <select
                className="rounded-lg border border-white/10 bg-black/30 px-2 py-2 text-xs text-ink"
                data-testid="private-group-visibility"
                id="private-group-visibility"
                onChange={(event) => setGroupVisibility(event.target.value as "invite-only" | "open")}
                value={groupVisibility}
              >
                <option value="invite-only">Invite only</option>
                <option value="open">Open to join</option>
              </select>
              <button className="btn btn-secondary btn-sm" data-testid="private-group-create" disabled={busy} type="submit">
                Create
              </button>
            </form>
            <ul className="mt-2 flex flex-col gap-2 text-xs" data-testid="private-groups-list">
              {state.groups.map((group) => {
                const myRole = group.members[playerPubkey];
                const isOwner = myRole === "owner";
                const isModerator = myRole === "moderator";
                return (
                  <li className="rounded-lg border border-white/10 p-2" data-testid={`private-group-${group.groupId}`} key={group.groupId}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">
                        {group.name}{" "}
                        <span className="font-normal text-muted">
                          · {group.visibility} · {group.memberCount}
                        </span>
                      </span>
                      <span className="flex flex-wrap gap-1">
                        {group.invited ? (
                          <>
                            <button
                              className="btn btn-ghost btn-sm text-ink"
                              disabled={busy}
                              onClick={() => void act(() => post("/social/groups/respond", { groupId: group.groupId, accept: true }), "Joined the group.")}
                              type="button"
                            >
                              Accept invite
                            </button>
                            <button
                              className="btn btn-ghost btn-sm text-ink"
                              disabled={busy}
                              onClick={() => void act(() => post("/social/groups/respond", { groupId: group.groupId, accept: false }), "Invite declined.")}
                              type="button"
                            >
                              Decline
                            </button>
                          </>
                        ) : null}
                        {!group.joined && !group.invited && group.visibility === "open" ? (
                          <button
                            className="btn btn-ghost btn-sm text-ink"
                            disabled={busy}
                            onClick={() => void act(() => post("/social/groups/join", { groupId: group.groupId }), "Joined the group.")}
                            type="button"
                          >
                            Join
                          </button>
                        ) : null}
                        {group.joined ? (
                          <button
                            className="btn btn-ghost btn-sm text-ink"
                            disabled={busy}
                            onClick={() => void act(() => post("/social/groups/leave", { groupId: group.groupId }), "Left the group.")}
                            type="button"
                          >
                            Leave
                          </button>
                        ) : null}
                      </span>
                    </div>
                    {group.joined ? (
                      <>
                        <ul className="mt-1 flex flex-col gap-1">
                          {Object.entries(group.members).map(([member, role]) => (
                            <li className="flex flex-wrap items-center justify-between gap-2" key={member}>
                              <span className="truncate">
                                {label(member)} <span className="text-muted">· {role}</span>
                              </span>
                              {member !== group.owner && (isOwner || (isModerator && role === "member")) ? (
                                <span className="flex gap-1">
                                  {isOwner ? (
                                    <button
                                      className="btn btn-ghost btn-sm text-ink"
                                      disabled={busy}
                                      onClick={() =>
                                        void act(
                                          () => post("/social/groups/role", { groupId: group.groupId, target: member, role: role === "moderator" ? "member" : "moderator" }),
                                          role === "moderator" ? "Demoted to member." : "Promoted to moderator.",
                                        )
                                      }
                                      type="button"
                                    >
                                      {role === "moderator" ? "Demote" : "Promote"}
                                    </button>
                                  ) : null}
                                  <button
                                    className="btn btn-ghost btn-sm text-ink"
                                    disabled={busy}
                                    onClick={() => void act(() => post("/social/groups/remove-member", { groupId: group.groupId, target: member }), "Member removed.")}
                                    type="button"
                                  >
                                    Remove
                                  </button>
                                </span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                        {isOwner || isModerator ? (
                          <form
                            className="mt-2 flex gap-2"
                            onSubmit={(event) => {
                              event.preventDefault();
                              const target = (inviteInput[group.groupId] ?? "").trim().toLowerCase();
                              if (!target) return;
                              void act(async () => {
                                await post("/social/groups/invite", { groupId: group.groupId, target });
                                setInviteInput((previous) => ({ ...previous, [group.groupId]: "" }));
                              }, "Group invite sent.");
                            }}
                          >
                            <label className="sr-only" htmlFor={`invite-${group.groupId}`}>
                              Invite pubkey
                            </label>
                            <input
                              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-2xs text-ink"
                              data-testid={`group-invite-target-${group.groupId}`}
                              id={`invite-${group.groupId}`}
                              onChange={(event) => setInviteInput((previous) => ({ ...previous, [group.groupId]: event.target.value }))}
                              placeholder="Invite player pubkey"
                              spellCheck={false}
                              value={inviteInput[group.groupId] ?? ""}
                            />
                            <button className="btn btn-ghost btn-sm text-ink" disabled={busy} type="submit">
                              Invite
                            </button>
                          </form>
                        ) : null}
                      </>
                    ) : null}
                  </li>
                );
              })}
              {state.groups.length === 0 ? <li className="text-muted">No groups visible in this world yet.</li> : null}
            </ul>
          </div>

          <div className="lg:col-span-2">
            <h3 className="text-xs font-semibold text-muted">Report a player</h3>
            <p className="mt-1 text-2xs text-muted">
              Reports go to this host&apos;s moderators. They do not automatically mute or ban anyone; an operator reviews
              them in the moderation lab.
            </p>
            <form
              className="mt-2 flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void reportPlayer();
              }}
            >
              <label className="min-w-52 flex-1 text-2xs font-semibold text-muted" htmlFor="private-report-target">
                Player
                <input
                  className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs text-ink"
                  data-testid="private-report-target"
                  id="private-report-target"
                  list="private-report-targets"
                  onChange={(event) => setReportTarget(event.target.value)}
                  placeholder="Pubkey or in-range player"
                  spellCheck={false}
                  value={reportTarget}
                />
                <datalist id="private-report-targets">
                  {players
                    .filter((player) => player.pubkey !== playerPubkey)
                    .map((player) => (
                      <option key={player.pubkey} value={player.pubkey}>
                        {player.name || short(player.pubkey)}
                      </option>
                    ))}
                </datalist>
              </label>
              <label className="text-2xs font-semibold text-muted" htmlFor="private-report-reason">
                Reason
                <select
                  className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-2 py-2 text-xs text-ink"
                  data-testid="private-report-reason"
                  id="private-report-reason"
                  onChange={(event) => setReportReason(event.target.value)}
                  value={reportReason}
                >
                  <option value="harassment">Harassment</option>
                  <option value="spam">Spam</option>
                  <option value="cheating">Cheating</option>
                  <option value="other">Other</option>
                </select>
              </label>
              <label className="min-w-52 flex-1 text-2xs font-semibold text-muted" htmlFor="private-report-detail">
                Details (optional)
                <input
                  className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-ink"
                  data-testid="private-report-detail"
                  id="private-report-detail"
                  maxLength={500}
                  onChange={(event) => setReportDetail(event.target.value)}
                  placeholder="What happened?"
                  value={reportDetail}
                />
              </label>
              <button className="btn btn-secondary btn-sm" data-testid="private-report-submit" disabled={busy} type="submit">
                Report
              </button>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}
