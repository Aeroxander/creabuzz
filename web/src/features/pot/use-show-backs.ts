/**
 * Whether a person's backs show, and the two presses that change it for the signed-in person: show them (link the
 * wallet in this browser to their account, one signed record, through the payment-wallet link flow web already has:
 * `features/identity/lib/siwe.ts` `signInWithWallet`) and hide them (withdraw that link). What is offered and said is
 * decided by `lib/show-backs.ts`; this only reads and sends.
 *
 * One read of a person's own wallet links (kind 37017), shared by their profile's backs and these presses, so after a
 * change both read the same answer again.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Event } from "nostr-tools/pure";
import { useMemo } from "react";

import { withdrawWalletLink } from "@/features/identity/lib/public-wallet";
import { signInWithWallet } from "@/features/identity/lib/siwe";
import { existingUserPubkey } from "@/shared/lib/identity";
import { queryEvents } from "@/shared/lib/nostr-client";
import { relayWsUrl } from "@/shared/lib/relay-url";

import {
  type BacksShowing,
  backsShowing,
  hideProblem,
  personLinksFilter,
  showProblem,
} from "./lib/show-backs";
import { useReadRetry } from "./use-read-retry";

const LINKS_KEY = ["pot", "person-links"] as const;

/** `person`'s own wallet links and where their backs stand; `showing` is undefined while not read. */
export function usePersonLinks(person: string | null) {
  const relay = relayWsUrl();
  const links = useQuery({
    queryKey: [...LINKS_KEY, relay, person],
    enabled: person !== null && /^[0-9a-f]{64}$/.test(person),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry: 1,
    queryFn: () =>
      queryEvents(relay, personLinksFilter(person ?? "")) as Promise<Event[]>,
  });
  const showing = useMemo<BacksShowing | undefined>(
    () => (links.data && person ? backsShowing(links.data, person) : undefined),
    [links.data, person],
  );
  return { links, showing, key: [...LINKS_KEY, relay, person] };
}

/** The signed-in person's backs: where they stand, and show / hide. */
export function useShowBacks() {
  const me = existingUserPubkey();
  const queryClient = useQueryClient();
  const { links, showing, key } = usePersonLinks(me);
  // A failed read stays on screen while Try again runs, so the button the person pressed is not taken away.
  const reading = useReadRetry(links, key);
  const reread = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: LINKS_KEY }),
      // Who you follow back, and the payment wallet on a profile, read the same links.
      queryClient.invalidateQueries({ queryKey: ["pot", "followed-wallets"] }),
      queryClient.invalidateQueries({
        queryKey: ["identity", "payment-wallet"],
      }),
    ]);
  const show = useMutation({
    mutationFn: async (account: string | undefined) => {
      // Only ever links to an account already signed in: this is never a way to make one.
      if (!existingUserPubkey()) throw new Error("Sign in first.");
      // Newer than the newest link, so it replaces a withdrawal of the same wallet. With `account`, only that one.
      await signInWithWallet({
        publicProof: true,
        newerThan: showing && showing.kind !== "none" ? showing.createdAt : 0,
        account,
      });
    },
    onSettled: reread,
  });
  const hide = useMutation({
    mutationFn: async () => {
      if (showing?.kind !== "shown") return;
      const id = showing.eventId;
      const event = links.data?.find((e) => e.id === id);
      if (!event) throw new Error("");
      await withdrawWalletLink(event);
    },
    onSettled: reread,
  });
  return {
    me,
    /** Undefined while the links are read. */
    showing,
    /** The links could not be read (kept while Try again runs). */
    failed: reading.error !== null,
    /** Try again, and where focus goes once it found the answer (`useFocusAfterRetry`). */
    reading,
    // Each press forgets what the other one said last.
    /** Link the wallet in this browser; with `account`, only when the wallet still shows that account. */
    show: (account?: string) => {
      hide.reset();
      return show.mutateAsync(account).catch(() => undefined);
    },
    hide: () => {
      show.reset();
      return hide.mutateAsync().catch(() => undefined);
    },
    busy: show.isPending || hide.isPending,
    /** What the last press said went wrong, or null. */
    problem: show.isError
      ? showProblem(show.error)
      : hide.isError
        ? hideProblem(hide.error)
        : null,
    /** The last press worked: "shown" or "hidden". */
    done: show.isSuccess ? "shown" : hide.isSuccess ? "hidden" : null,
  };
}
