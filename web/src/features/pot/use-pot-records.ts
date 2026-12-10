/**
 * The server's records (kind 39009) of the pots the listed projects name, for Your Shares across projects. Bounded: at
 * most `MOST_PROJECTS` projects, `KEYS_PER_ASK` keys a request, the server's own records only (`lib/held-projects.ts`).
 * A request that fails, or comes back full, is kept apart, so the list never reads it as "none". The records only say
 * where to look: every figure a row shows is read from the chain.
 */

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import type { NumbersEvent } from "@/features/launchpad/lib/pot-record";
import { queryEvents } from "@/shared/lib/nostr-client";
import { relayWsUrl } from "@/shared/lib/relay-url";

import {
  type PotProject,
  type RecordsRead,
  recordsFilter,
  recordsToAsk,
  recordsWhole,
} from "./lib/held-projects";

export function usePotRecords(
  projects: readonly PotProject[],
  signer: string | null,
  /** Whether the project list has answered: until it has, there is nothing to ask about yet. */
  projectsRead = true,
) {
  const relay = relayWsUrl();
  const plan = useMemo(() => recordsToAsk(projects), [projects]);
  const read = useQuery({
    queryKey: ["pot", "records", relay, signer, plan.asks],
    enabled: signer !== null && projectsRead,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: async (): Promise<RecordsRead> => {
      if (!signer) return { events: [], failed: [], unsure: [] };
      const answers = await Promise.allSettled(
        plan.asks.map((keys) =>
          queryEvents(relay, recordsFilter(keys, signer)),
        ),
      );
      const events: NumbersEvent[] = [];
      const failed: string[] = [];
      const unsure: string[] = [];
      answers.forEach((answer, i) => {
        const keys = plan.asks[i];
        if (answer.status === "rejected") failed.push(...keys);
        else {
          events.push(...(answer.value as NumbersEvent[]));
          if (!recordsWhole(keys, answer.value.length)) unsure.push(...keys);
        }
      });
      return { events, failed, unsure };
    },
  });
  return {
    /** The projects asked about (at most `MOST_PROJECTS`). */
    projects: plan.projects,
    /** Projects that name a pot were left out by the bound. */
    cut: plan.cut,
    /** What was read; undefined until the first read is back. */
    read: read.data,
    /** True while a read is out. */
    reading: read.isFetching,
    /** Ask again (the failed requests with the rest). */
    retry: () => void read.refetch(),
  };
}
