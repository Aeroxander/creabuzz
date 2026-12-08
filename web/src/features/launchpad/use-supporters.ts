import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { hasUserName, resolveUserName } from "@/features/profiles/use-profiles";
import { usePeopleRead } from "@/features/social/use-people";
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

/** A project as the known-followers line needs it: where it is, and who is on its team. */
export interface FollowedProject {
  coordinate: string;
  team: ReadonlySet<string>;
}

/**
 * For each project, the line about followers the reader knows ("Followed by Robin Lee, who you follow"), from the
 * same read as the counts. The project's own team never counts. A project with nobody the reader follows has no
 * entry, and neither does anyone's while a read is out, the names included: a line is shown only once known, so it
 * never starts as a count and then changes into names.
 */
export function useKnownFollowers(
  projects: readonly FollowedProject[],
): ReadonlyMap<string, string> {
  const me = existingUserPubkey();
  const coordinates = useMemo(
    () => projects.map((p) => p.coordinate),
    [projects],
  );
  const people = useQuery(supportersQuery(coordinates)).data;
  const following = useFollowing(me).data;
  const known = useMemo(() => {
    const out = new Map<string, string[]>();
    if (!people || !following) return out;
    const teams = new Map(projects.map((p) => [p.coordinate, p.team]));
    for (const [coordinate, followers] of people) {
      const list = knownFollowers(
        followers,
        following,
        me,
        teams.get(coordinate),
      );
      if (list.length > 0) out.set(coordinate, list);
    }
    return out;
  }, [people, following, me, projects]);
  const shown = useMemo(
    () => [...known.values()].flatMap((list) => list.slice(0, NAMED)),
    [known],
  );
  const { profiles, settled } = usePeopleRead(shown);
  return useMemo(() => {
    const lines = new Map<string, string>();
    if (!settled) return lines;
    for (const [coordinate, list] of known) {
      const names = list
        .slice(0, NAMED)
        .filter((key) => hasUserName(profiles[key]))
        .map((key) => resolveUserName(profiles[key], key));
      const line = knownFollowersLine(names, list.length);
      if (line) lines.set(coordinate, line);
    }
    return lines;
  }, [known, profiles, settled]);
}
