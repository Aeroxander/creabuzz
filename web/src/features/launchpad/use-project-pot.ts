/**
 * A project's money as the server read it from the chain: the newest record the server signed for the pot the
 * founder's record names (`chain-key`), believed only when it is that record's own launch (`lib/pot-record.ts`).
 * Nothing is read for a project that names no pot, before the server's own key is known, or on a build with neither
 * switch on: the old one (investing) or a pot network of its own (`features/pot/lib/pot-offered.ts`).
 * These are figures to read; anything that moves money asks the chain itself.
 */

import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";

import { potCardShown, potSwitches } from "@/features/pot/lib/pot-offered";
import { KIND_PROJECT_NUMBERS } from "@/shared/constants/kinds";
import { queryEvents } from "@/shared/lib/nostr-client";
import { relayWsUrl } from "@/shared/lib/relay-url";
import { serverRelaySigner } from "@/shared/lib/server-settings";

import { lookAgainEvery, readAgainEvery } from "./lib/pot-refresh";
import {
  type NumbersEvent,
  type ProjectNumbers,
  parseNumbers,
  type RemovedNumbers,
} from "./lib/pot-record";
import { type LaunchRecord, launchCoordinate } from "./models";

/** The server signed a record for this pot, and it is another project's: this project shows no money at all. */
const ANOTHER_PROJECTS = "another-projects";

type PotRead = ProjectNumbers | RemovedNumbers | typeof ANOTHER_PROJECTS | null;

export function useProjectPot(record: LaunchRecord | null | undefined) {
  const chainKey = record?.chainKey ?? null;
  const coordinate = record ? launchCoordinate(record.author, record.id) : "";
  const signer = serverRelaySigner();
  const relay = relayWsUrl();
  const on = potCardShown({
    namesPot: Boolean(chainKey),
    signerKnown: Boolean(signer),
    ...potSwitches(),
  });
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
    // A record that is there is read again about as often as the server rebuilds it (only while the tab is in view).
    refetchInterval: (query) => {
      const data = query.state.data;
      if (data === null)
        return lookAgainEvery(Date.now() - watching.current.at);
      if (data && data !== ANOTHER_PROJECTS && data.removed === false)
        return readAgainEvery(data.refreshEverySecs);
      return false;
    },
    queryFn: async (): Promise<PotRead> => {
      if (!chainKey) return null;
      const events = await queryEvents(relay, {
        kinds: [KIND_PROJECT_NUMBERS],
        "#d": [chainKey],
        limit: 5,
      });
      const newest = [...events].sort(
        (a, b) => b.created_at - a.created_at || (a.id < b.id ? 1 : -1),
      );
      let anothers = false;
      for (const event of newest) {
        const numbers = parseNumbers(event as NumbersEvent, signer, {
          coordinate,
          chainKey,
        });
        if (numbers) return numbers;
        // The server's own record for this pot, read without asking whose it is: it names another project.
        if (parseNumbers(event as NumbersEvent, signer)) anothers = true;
      }
      return anothers ? ANOTHER_PROJECTS : null;
    },
  });
  const another = read.data === ANOTHER_PROJECTS;
  return {
    /**
     * False when this project has no pot to show at all: the card draws nothing. That includes a record naming a pot
     * the server knows as another project's.
     */
    offered: on && !another,
    /** The record; null when the server has signed none yet; undefined while the read is out. */
    numbers: another ? null : (read.data as Exclude<PotRead, string>),
    failed: read.isError && read.data === undefined,
    /** True while a read is out, the first one or one asked for. */
    reading: read.isFetching,
    /** When the record on screen was last read (reading it makes the card draw again after every read). */
    readAt: read.dataUpdatedAt,
    /** Ask again now, and start looking again for a record that was not there. */
    retry: () => {
      watching.current = { key: watchKey, at: Date.now() };
      void read.refetch();
    },
  };
}
