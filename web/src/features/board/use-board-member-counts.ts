/**
 * How many people are on each listed board, for the number on a board's row.
 *
 * One read of the member lists a hundred boards at a time (the same record a board's own page and "your boards" read),
 * newest list per board. It is only a number on a row: while it is read, when the server refuses or fails it, and for a
 * board whose list is not returned, `undefined` comes back and the row prints no number. It never says zero for
 * "unknown".
 */

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { queryEvents } from "@/shared/lib/nostr-client";
import { relayWsUrl } from "@/shared/lib/relay-url";

import { memberCounts } from "./lib/members";
import { readRecordsNaming } from "./lib/named-boards";

const KIND_GROUP_MEMBERS = 39002;

export function useBoardMemberCounts(
  boardIds: readonly string[],
): ReadonlyMap<string, number> | undefined {
  const key = useMemo(() => [...boardIds].sort().join(","), [boardIds]);
  const query = useQuery({
    queryKey: ["board-member-counts", key],
    // The same read of member lists by board id that finds who runs a project's boards, a hundred ids at a time.
    queryFn: async () =>
      memberCounts(
        await readRecordsNaming(
          (filter) => queryEvents(relayWsUrl(), filter),
          KIND_GROUP_MEMBERS,
          key.split(","),
        ),
      ),
    enabled: key !== "",
    staleTime: 60_000,
    retry: 1,
    // The boards read so far keep their numbers while a longer list is read.
    placeholderData: keepPreviousData,
  });
  return query.isError ? undefined : query.data;
}
