import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { hasUserName, resolveUserName } from "@/features/profiles/use-profiles";
import { usePeople } from "@/features/social/use-people";
import { useFollowing } from "@/features/social/use-social-data";
import { existingUserPubkey } from "@/shared/lib/identity";
import { queryEvents } from "@/shared/lib/nostr-client";
import { relayWsUrl } from "@/shared/lib/relay-url";

import {
  knownFollowers,
  knownFollowersLine,
  supporterCounts,
  supporterPeople,
} from "./lib/supporters";

/** NIP-51 bookmark list: where "follow this launch" is stored. */
const KIND_BOOKMARKS = 10003;
const MAX_LISTS = 1000;
/** How many people one line names. */
const NAMED = 2;

function supportersQuery(coordinates: readonly string[]) {
  const key = [...coordinates].sort();
  return {
    queryKey: ["launchpad", "supporters", key],
    enabled: key.length > 0,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const events = await queryEvents(relayWsUrl(), {
        kinds: [KIND_BOOKMARKS],
        "#a": key,
        limit: MAX_LISTS,
      });
      return supporterPeople(events, key);
    },
  };
}

/**
 * Supporter counts for the given launch coordinates, one read for all of them.
 * Empty until loaded: a count is shown only once known, never as a zero.
 */
export function useSupporters(coordinates: readonly string[]) {
  return useQuery({ ...supportersQuery(coordinates), select: supporterCounts });
}

/**
 * For each coordinate, the line about followers the reader knows ("Followed by Robin Lee, who you follow"), from the
 * same read as the counts. A coordinate with nobody the reader follows has no entry, and neither does anyone's
 * while either read is out: a line is shown only once known.
 */
export function useKnownFollowers(
  coordinates: readonly string[],
): ReadonlyMap<string, string> {
  const me = existingUserPubkey();
  const people = useQuery(supportersQuery(coordinates)).data;
  const following = useFollowing(me).data;
  const known = useMemo(() => {
    const out = new Map<string, string[]>();
    if (!people || !following) return out;
    for (const [coordinate, followers] of people) {
      const list = knownFollowers(followers, following, me);
      if (list.length > 0) out.set(coordinate, list);
    }
    return out;
  }, [people, following, me]);
  const shown = useMemo(
    () => [...known.values()].flatMap((list) => list.slice(0, NAMED)),
    [known],
  );
  const profiles = usePeople(shown);
  return useMemo(() => {
    const lines = new Map<string, string>();
    for (const [coordinate, list] of known) {
      const names = list
        .slice(0, NAMED)
        .filter((key) => hasUserName(profiles[key]))
        .map((key) => resolveUserName(profiles[key], key));
      const line = knownFollowersLine(names, list.length);
      if (line) lines.set(coordinate, line);
    }
    return lines;
  }, [known, profiles]);
}
