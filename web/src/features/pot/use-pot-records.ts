/**
 * The server's records (kind 39009) of the pots the listed projects name, for Your Shares across projects and the money on
 * project lists. Bounded: the newest `limit` projects (`MOST_PROJECTS` unless the person asked to check more), `KEYS_PER_ASK`
 * keys a request, the server's own records only (`lib/held-projects.ts`). Each request is its own read, so checking more
 * projects asks only for the new ones. A request that fails, or comes back full, is kept apart, so the list never reads it
 * as "none". The records only say where to look: every figure a row shows is read from the chain.
 */

import { useQueries } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";

import type { NumbersEvent } from "@/features/launchpad/lib/pot-record";
import { queryEvents } from "@/shared/lib/nostr-client";
import { relayWsUrl } from "@/shared/lib/relay-url";

import {
  type AskAnswer,
  combineAsks,
  MOST_PROJECTS,
  type PotProject,
  recordsFilter,
  recordsToAsk,
} from "./lib/held-projects";

export function usePotRecords(
  projects: readonly PotProject[],
  signer: string | null,
  /** Whether the project list has answered: until it has, there is nothing to ask about yet. */
  projectsRead = true,
  /** How many of the projects that name a pot are checked, newest first. */
  limit: number = MOST_PROJECTS,
) {
  const relay = relayWsUrl();
  const plan = useMemo(() => recordsToAsk(projects, limit), [projects, limit]);
  const enabled = signer !== null && projectsRead;
  const combine = useCallback(
    (
      results: {
        data: NumbersEvent[] | undefined;
        isError: boolean;
        refetch: () => unknown;
        isFetching: boolean;
      }[],
    ) => {
      const answers: AskAnswer[] = results.map((r) =>
        r.isError
          ? { state: "failed" }
          : r.data === undefined
            ? { state: "pending" }
            : { state: "answered", events: r.data },
      );
      return {
        read: enabled ? combineAsks(plan.asks, answers) : undefined,
        reading: results.some((r) => r.isFetching),
        retry: () => {
          for (const r of results) if (r.isError) void r.refetch();
        },
      };
    },
    [enabled, plan.asks],
  );
  const asked = useQueries({
    queries: plan.asks.map((keys) => ({
      queryKey: ["pot", "records", relay, signer, keys],
      enabled,
      staleTime: 60_000,
      refetchOnWindowFocus: false,
      retry: false,
      queryFn: async (): Promise<NumbersEvent[]> =>
        signer
          ? ((await queryEvents(
              relay,
              recordsFilter(keys, signer),
            )) as NumbersEvent[])
          : [],
    })),
    combine,
  });
  return {
    /** The projects asked about (the newest `limit` that name a pot). */
    projects: plan.projects,
    /** Projects that name a pot were left out by the bound. */
    cut: plan.cut,
    /** How many listed projects name a pot. */
    named: plan.named,
    /** What was read; undefined until every request is back. */
    read: asked.read,
    /** True while a read is out. */
    reading: asked.reading,
    /** Ask again (the failed requests). */
    retry: asked.retry,
  };
}
