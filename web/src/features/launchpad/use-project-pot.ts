/**
 * A project's money as the server read it from the chain: the newest record the server signed for the pot the
 * founder's record names (`chain-key`), believed only when it is that record's own launch (`lib/pot-record.ts`).
 * Nothing is read for a project that names no pot, while investing is off, or before the server's own key is known.
 * These are figures to read; anything that moves money asks the chain itself.
 */

import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";

import { KIND_PROJECT_NUMBERS } from "@/shared/constants/kinds";
import { queryEvents } from "@/shared/lib/nostr-client";
import { relayWsUrl } from "@/shared/lib/relay-url";
import { serverRelaySigner } from "@/shared/lib/server-settings";

import { investingSwitchOn } from "./lib/investing-offered";
import {
  type NumbersEvent,
  type ProjectNumbers,
  parseNumbers,
  type RemovedNumbers,
} from "./lib/pot-record";
import { type LaunchRecord, launchCoordinate } from "./models";

/** How long to wait before asking again for a record that is not there yet; false once it is time to stop. */
function lookAgainEvery(waited: number): number | false {
  if (waited < 30_000) return 5_000;
  if (waited < 120_000) return 15_000;
  return false;
}

export function useProjectPot(record: LaunchRecord | null | undefined) {
  const chainKey = record?.chainKey ?? null;
  const coordinate = record ? launchCoordinate(record.author, record.id) : "";
  const signer = serverRelaySigner();
  const relay = relayWsUrl();
  const on = investingSwitchOn() && Boolean(chainKey && signer);
  // When this page began waiting for this project's record: another project starts a new wait.
  const watchKey = `${chainKey ?? ""}|${coordinate}`;
  const watching = useRef({ key: watchKey, at: Date.now() });
  if (watching.current.key !== watchKey)
    watching.current = { key: watchKey, at: Date.now() };
  const read = useQuery({
    // The coordinate is part of the key: two records naming one pot are checked each on its own.
    queryKey: ["launchpad", "pot", relay, chainKey, coordinate, signer],
    enabled: on,
    staleTime: 20_000,
    refetchOnWindowFocus: false,
    // A pot just launched has no record until the server has read it: look again soon, then less often, then stop.
    refetchInterval: (query) =>
      query.state.data === null
        ? lookAgainEvery(Date.now() - watching.current.at)
        : false,
    queryFn: async (): Promise<ProjectNumbers | RemovedNumbers | null> => {
      if (!chainKey) return null;
      const events = await queryEvents(relay, {
        kinds: [KIND_PROJECT_NUMBERS],
        "#d": [chainKey],
        limit: 5,
      });
      const newest = [...events].sort(
        (a, b) => b.created_at - a.created_at || (a.id < b.id ? 1 : -1),
      );
      for (const event of newest) {
        const numbers = parseNumbers(event as NumbersEvent, signer, {
          coordinate,
          chainKey,
        });
        if (numbers) return numbers;
      }
      return null;
    },
  });
  return {
    /** False when this project has no pot to show at all: the card draws nothing. */
    offered: on,
    /** The record; null when the server has signed none yet; undefined while the read is out. */
    numbers: read.data,
    failed: read.isError && read.data === undefined,
    retry: () => void read.refetch(),
  };
}
