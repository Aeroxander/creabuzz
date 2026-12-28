import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { KIND_CONTACT_LIST } from "../../core/kinds";
import { useAccount } from "../../lib/account";
import { useFollowPerson, useFollows } from "../../lib/follows";
import { useMutes } from "../../lib/mutes";
import { read, type NostrEvent } from "../../lib/relay";

/**
 * MVP friends layer over the existing Creaton/Nostr social graph.
 *
 * - following: the player's NIP-02 contact list (kind 3)
 * - followers: authors whose latest kind-3 list includes the player
 * - friends: mutual follows
 * - mutes: the player's private NIP-51 mute list (kind 10000), used as local hide/block
 *
 * It is deliberately not a new friendship protocol: a stronger private/mutual
 * friend-request list (and host-side moderation roles) can replace this later
 * without changing the world protocol.
 */
export function useFriends() {
  const { pubkey } = useAccount();
  const follows = useFollows();
  const followPerson = useFollowPerson();
  const mutes = useMutes();

  const followers = useQuery({
    queryKey: ["lab-followers", pubkey] as const,
    enabled: pubkey !== null,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const me = pubkey as string;
      const events = await read({ kinds: [KIND_CONTACT_LIST], "#p": [me], limit: 500 });
      // A contact list is replaceable: only the newest committed kind-3 event per author counts, so an old
      // list that once mentioned me does not keep someone a follower after they unfollow.
      const latest = new Map<string, NostrEvent>();
      for (const event of events) {
        if (event.kind !== KIND_CONTACT_LIST || event.pubkey === me) continue;
        const current = latest.get(event.pubkey);
        if (!current || event.created_at > current.created_at || (event.created_at === current.created_at && event.id > current.id)) {
          latest.set(event.pubkey, event);
        }
      }
      const meLower = me.toLowerCase();
      return [...latest.values()]
        .filter((event) => event.tags.some((tag) => tag[0] === "p" && tag[1]?.toLowerCase() === meLower))
        .map((event) => event.pubkey);
    },
  });

  const following = useMemo(() => follows.data?.people ?? new Set<string>(), [follows.data]);
  const followersSet = useMemo(() => new Set(followers.data ?? []), [followers.data]);
  const friends = useMemo(() => [...following].filter((person) => followersSet.has(person)).sort(), [following, followersSet]);
  const friendsSet = useMemo(() => new Set(friends), [friends]);

  const follow = (target: string, followTarget: boolean) => followPerson.mutateAsync({ pubkey: target, follow: followTarget });
  const hide = async (target: string) => {
    await mutes.hide(target);
  };
  const showAgain = async (target: string) => {
    await mutes.showAgain(target);
  };

  return {
    pubkey,
    following,
    friends,
    friendsSet,
    followersReady: followers.isSuccess,
    followersFailed: followers.isError,
    mutes,
    follow,
    unfollow: (target: string) => follow(target, false),
    hide,
    showAgain,
    pending: followPerson.isPending || mutes.pending,
    error:
      followPerson.error instanceof Error
        ? followPerson.error.message
        : followers.isError
          ? "Could not load followers from the relay."
          : null,
  };
}
