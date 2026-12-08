import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";

import { KIND_PROFILE } from "@/shared/constants/kinds";

import {
  indexProfiles,
  type ProfileMetadata,
} from "../profiles/lib/index-profiles";
import { type Engagement, NO_ENGAGEMENT } from "./lib/engagement";
import { readEvents } from "./read";
import { fetchEngagement, socialKeys } from "./use-social-data";

const PROFILE_CHUNK = 50;
const ENGAGEMENT_CHUNK = 40;

function chunked<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size));
  return out;
}

export interface PeopleRead {
  profiles: Record<string, ProfileMetadata>;
  /** True once every batch has answered (or failed): a name that is missing now will not turn up by waiting. */
  settled: boolean;
}

/** One object for all batches. Defined once, so the result keeps its identity until a batch's answer changes. */
function combinePeople(
  results: readonly {
    data?: Record<string, ProfileMetadata>;
    isPending: boolean;
  }[],
): PeopleRead {
  return {
    profiles: Object.assign({}, ...results.map((r) => r.data ?? {})),
    settled: results.every((r) => !r.isPending),
  };
}

/**
 * Profiles for any number of people, fetched in batches so a long timeline
 * never leaves the later posts nameless, and whether every batch has answered. The query keys match `useProfiles`,
 * so both share one cache.
 */
export function usePeopleRead(pubkeys: readonly string[]): PeopleRead {
  const unique = useMemo(() => [...new Set(pubkeys)].sort(), [pubkeys]);
  return useQueries({
    queries: chunked(unique, PROFILE_CHUNK).map((authors) => ({
      queryKey: ["profiles", authors.join(",")],
      staleTime: 5 * 60_000,
      queryFn: async () =>
        indexProfiles(
          await readEvents({
            kinds: [KIND_PROFILE],
            authors,
            limit: authors.length,
          }),
        ),
    })),
    combine: combinePeople,
  });
}

/** {@link usePeopleRead}'s profiles alone. */
export function usePeople(
  pubkeys: readonly string[],
): Record<string, ProfileMetadata> {
  return usePeopleRead(pubkeys).profiles;
}

/** Engagement for any number of notes, fetched in batches. */
export function useEngagementMap(
  ids: readonly string[],
  viewer: string | null,
): Map<string, Engagement> {
  const unique = useMemo(() => [...new Set(ids)].sort(), [ids]);
  const results = useQueries({
    queries: chunked(unique, ENGAGEMENT_CHUNK).map((chunk) => ({
      queryKey: [...socialKeys.engagement, chunk, viewer],
      staleTime: 15_000,
      queryFn: () => fetchEngagement(chunk, viewer),
    })),
  });
  return useMemo(() => {
    const merged = new Map<string, Engagement>();
    for (const r of results)
      for (const [id, e] of r.data ?? []) merged.set(id, e);
    return merged;
  }, [results]);
}

export function engagementOf(
  map: ReadonlyMap<string, Engagement>,
  id: string,
): Engagement {
  return map.get(id) ?? NO_ENGAGEMENT;
}
