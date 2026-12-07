/**
 * A project's growth numbers over time (`lib/growth.ts`), from the update records the page already reads.
 *
 * The founder's records come from the read made by author, which nobody else can cut short; a team member's come from
 * the project's own read. Only the team's count, as the project record now lists it.
 */

import { useMemo } from "react";

import { teamOf } from "./lib/help-request";
import { type GrowthSeries, growthSeries } from "./lib/growth";
import type { Launch } from "./models";
import { useProjectUpdates } from "./use-help-requests";

export interface GrowthRead {
  /** Null while reading, and when the read failed. */
  series: GrowthSeries | null;
  failed: boolean;
  retry: () => void;
}

export function useGrowth(project: Launch["record"]): GrowthRead {
  const updates = useProjectUpdates(project);
  const { data } = updates;
  const series = useMemo(() => {
    if (!data) return null;
    const byId = new Map(
      [...data.founder.updates, ...data.updates].map((u) => [u.id, u]),
    );
    return growthSeries([...byId.values()], teamOf(project));
  }, [data, project]);
  return {
    series,
    failed: updates.isError,
    retry: () => void updates.refetch(),
  };
}
