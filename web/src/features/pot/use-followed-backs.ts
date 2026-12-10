/**
 * What people you follow back, for Home, a list of projects and a project's page: who you follow (`useFollowing`), the
 * wallet each of them links now (kind 37017, at most `MOST_FOLLOWED` people, one bounded read), and the records the
 * caller already read (`useMoneyFacts`, or the project's own). The lines are made in `lib/followed-backs.ts`; nothing
 * is said for someone signed out, and nothing while a read is out, so a line never starts as a count and turns into names.
 */

import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { hasUserName, resolveUserName } from "@/features/profiles/use-profiles";
import { usePeopleRead } from "@/features/social/use-people";
import { useFollowing } from "@/features/social/use-social-data";
import { existingUserPubkey } from "@/shared/lib/identity";
import { queryEvents } from "@/shared/lib/nostr-client";
import { relayWsUrl } from "@/shared/lib/relay-url";

import {
  backedByLine,
  backsLead,
  followedBacks,
  followedNote,
  followedToAsk,
  homeOrder,
  walletsFilter,
  walletsOf,
} from "./lib/followed-backs";
import type { RecordsRead } from "./lib/held-projects";

/** How many people one line names. */
const NAMED = 2;

/** One project's line about the people you follow who back it. */
export interface FollowedLine {
  coordinate: string;
  /** "Backed by Jo and 2 others you follow": a row's and a page's line. */
  backedBy: string;
  /** "Jo and 2 others you follow back": Home's words before the project's name. */
  lead: string;
}

export function useFollowedBacks(
  /** The records read, by coordinate; null until they are. */
  records: ReadonlyMap<string, ProjectNumbers> | null,
  /** How the records were read, when it was a list (said as "may be missing"); leave out for one project's own. */
  listRead?: { read: RecordsRead | undefined; cut: boolean },
) {
  const me = existingUserPubkey();
  const relay = relayWsUrl();
  const following = useFollowing(me);
  const ask = useMemo(
    () => followedToAsk(following.data ?? [], me),
    [following.data, me],
  );
  const wallets = useQuery({
    queryKey: ["pot", "followed-wallets", relay, ask.people],
    enabled: ask.people.length > 0,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
    queryFn: async () =>
      walletsOf(
        await queryEvents(relay, walletsFilter(ask.people)),
        ask.people,
      ),
  });
  const backs = useMemo(
    () =>
      records && wallets.data
        ? followedBacks(
            records,
            wallets.data.walletByPerson,
            Math.floor(Date.now() / 1000),
          )
        : null,
    [records, wallets.data],
  );
  const shown = useMemo(
    () =>
      backs
        ? [...backs.byProject.values()].flatMap((list) => list.slice(0, NAMED))
        : [],
    [backs],
  );
  const { profiles, settled } = usePeopleRead(shown);
  const lines = useMemo(() => {
    const out = new Map<string, FollowedLine>();
    if (!backs || !settled) return out;
    for (const coordinate of homeOrder(backs.byProject)) {
      const list = backs.byProject.get(coordinate) ?? [];
      const names = list
        .slice(0, NAMED)
        .filter((key) => hasUserName(profiles[key]))
        .map((key) => resolveUserName(profiles[key], key));
      const backedBy = backedByLine(names, list.length);
      const lead = backsLead(names, list.length);
      if (backedBy && lead) out.set(coordinate, { coordinate, backedBy, lead });
    }
    return out;
  }, [backs, profiles, settled]);
  const note =
    backs && wallets.data
      ? followedNote({
          followedCut: ask.cut,
          walletsWhole: wallets.data.whole,
          recordsCut: listRead?.cut ?? false,
          recordsFailed: listRead?.read?.failed.length ?? 0,
          recordsUnsure: listRead?.read?.unsure.length ?? 0,
          holdersCut: backs.cut,
        })
      : null;
  return {
    /** Each project's line, by coordinate, most people you follow first; empty until everything is read. */
    lines,
    /** Said once under a list when a line may be missing; null when nothing is. */
    note,
  };
}
