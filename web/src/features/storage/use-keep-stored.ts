/**
 * Keeping a posted video stored by the storage network, for the keep dialog: the wallet (the pot's own wallet path),
 * the video's files from its hash-checked list, what keeping them costs for the length and copies chosen, and the run
 * that opens one deal per file.
 *
 * A run reads every file back from the community server once (its opening, and proof the server holds exactly those
 * bytes), reads the chain again, stops if the price went up, and only then sends, file by file, each checked against the
 * chain right before it is sent (`lib/keep-run.ts`). One run at a time; closing the dialog or leaving the page stops it.
 */

import { pressLatch, pressPot } from "@/features/pot/lib/pot-press";
import { rereadWallet, usePotWallet } from "@/features/pot/use-pot-wallet";
import { useReadRetry } from "@/features/pot/use-read-retry";
import {
  serverFetchBytes,
  serverFetchStream,
} from "@/features/video/lib/server-video";
import { videoHostOf } from "@/features/video/lib/video-url";
import { queryEventsHttp } from "@/shared/lib/http-query";
import type { StoredVideoRef } from "@creaton/core/social/post-video.ts";
import { dealRoot } from "@creaton/core/storage/chunk-tree.ts";
import type { DealOpening } from "@creaton/core/storage/deal.ts";
import {
  filesToKeep,
  KEEP_COPIES,
  keepQuote,
  offeredChoices,
  videoFiles,
} from "@creaton/core/storage/keep-plan.ts";
import type { StorageNetworkSettings } from "@creaton/core/storage/storage-settings.ts";
import type { Part } from "@creaton/core/storage/video-list.ts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { deliverKept } from "./lib/keep-deliver";
import { stakedOperators } from "./lib/keep-receivers";
import {
  type DeliveryView,
  deliveryText,
  SEND_LOOKUP_FAILED,
} from "./lib/keep-send-copy";

import {
  INCOMPLETE_READ,
  keepStopText,
  NO_LENGTH,
  READ_FAILED,
} from "./lib/keep-copy";
import { KeepStop, readOpenings } from "./lib/keep-openings";
import {
  dealLandedFrom,
  fileStillNeeded,
  readKeepState,
  readVideoList,
} from "./lib/keep-reads";
import {
  checkBeforeSending,
  type KeepFile,
  type KeepStep,
  keepPressInput,
  keepStillNeeded,
  runKeep,
} from "./lib/keep-run";
import { receiveRules, storageLogs, storageRead } from "./lib/storage-network";

/** Where the dialog is: choosing a length and copies, reading the files back, sending, finished, or stopped part-way. */
export type KeepPhase = "choosing" | "reading" | "sending" | "done" | "stopped";

/** What is happening now, for a polite live region. */
export type KeepProgress =
  | { kind: "reading"; done: number; total: number }
  | { kind: "step"; step: KeepStep }
  | null;

const add = (into: Part[], more: readonly Part[]) => [
  ...into,
  ...more.filter((p) => !into.some((q) => q.hash === p.hash)),
];

/** Keep `video`'s files stored by the storage network `settings` names. */
export function useKeepStored({
  settings,
  video,
}: {
  settings: StorageNetworkSettings;
  video: StoredVideoRef;
}) {
  const wallet = usePotWallet(settings.chainId);
  const account = wallet.address;
  const queryClient = useQueryClient();
  const host = videoHostOf(video.listUrl);
  const source = useMemo(
    () => ({ read: storageRead(), logs: storageLogs(), settings }),
    [settings],
  );

  const list = useQuery({
    queryKey: ["storage", "list", video.list.hash],
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
    queryFn: ({ signal }) =>
      readVideoList({
        listPart: video.list,
        host,
        fetchBytes: serverFetchBytes(),
        signal,
      }),
  });
  const files = useMemo(
    () => (list.data ? videoFiles(video.list, list.data) : null),
    [list.data, video.list],
  );
  const stateKey = [
    "storage",
    "keep",
    settings.network,
    video.list.hash,
    account,
  ] as const;
  const state = useQuery({
    queryKey: stateKey,
    enabled: files !== null,
    retry: 1,
    queryFn: () => readKeepState({ ...source, files: files ?? [], account }),
  });

  const offered = state.data ? offeredChoices(state.data.terms.period) : [];
  const [chosenMonths, setMonths] = useState<number | null>(null);
  const months =
    chosenMonths !== null && offered.includes(chosenMonths)
      ? chosenMonths
      : (offered[0] ?? null);
  const [copies, setCopies] = useState<number>(KEEP_COPIES[0]);

  // Each file's opening, once read from the server; tiny, and kept while the dialog is open.
  const openings = useRef(new Map<string, DealOpening>());
  const [roots, setRoots] = useState<Map<string, string> | null>(null);
  const plan =
    files && state.data
      ? filesToKeep(
          files,
          state.data.deals,
          state.data.periodNow,
          state.data.terms,
          { rate: settings.rate, ...(roots ? { roots } : {}) },
        )
      : null;
  // Files counted as kept only by deals someone else opened, while the roots are not known: those deals may name another
  // root (and keep nothing), so the press can check them rather than say there is nothing to pay.
  const unchecked =
    roots === null &&
    plan !== null &&
    state.data !== undefined &&
    plan.kept.some(({ part }) =>
      (state.data?.deals.get(part.hash) ?? []).some(
        (d) => d.deal.payer.toLowerCase() !== (account ?? "").toLowerCase(),
      ),
    );
  const quote =
    plan && state.data && months !== null
      ? keepQuote({
          files: plan.toOpen,
          months,
          copies,
          terms: state.data.terms,
          periodNow: state.data.periodNow,
          rate: settings.rate,
        })
      : null;

  const [phase, setPhase] = useState<KeepPhase>("choosing");
  const [progress, setProgress] = useState<KeepProgress>(null);
  const [opened, setOpened] = useState<Part[]>([]);
  const [alreadyKept, setAlreadyKept] = useState<Part[]>([]);
  const [left, setLeft] = useState<Part[]>([]);
  const [problem, setProblem] = useState<string | null>(null);

  // Sending the opened files straight to servers: after the keep, never part of it, and stopped with the dialog.
  const [delivery, setDelivery] = useState<DeliveryView>(null);
  const delivering = useRef<AbortController | null>(null);

  const latch = useMemo(pressLatch, []);
  // A run called off while it was going, still waiting on the wallet's answer to the call it had out.
  const [settling, setSettling] = useState(false);
  const running = useRef<AbortController | null>(null);
  const stop = useCallback(() => {
    delivering.current?.abort();
    delivering.current = null;
    setDelivery(null);
    // The latch stays held until the call out in the wallet is answered: say so until then.
    if (running.current) setSettling(true);
    running.current?.abort();
    running.current = null;
    // A run called off mid-way starts again from the choice, read afresh: what landed meanwhile is not paid for again.
    setPhase((was) =>
      was === "reading" || was === "sending" ? "choosing" : was,
    );
    setProgress(null);
  }, []);
  // Leaving the page stops every read and the run between files.
  useEffect(() => stop, [stop]);

  /**
   * Send the files this run opened to the servers that take files directly, and say what came of it. The keep is already
   * done and paid: a failure here is a sentence, never a failed keep, and the servers not reached fetch the files as before.
   */
  const deliver = async (
    parts: readonly Part[],
    rootsNow: ReadonlyMap<string, string>,
    who: string,
  ) => {
    const controller = new AbortController();
    delivering.current = controller;
    const { signal } = controller;
    // nothing is said until a file is really on its way (`onStep`): the look-up for servers may find none
    try {
      const sent = await deliverKept({
        files: parts,
        roots: rootsNow,
        account: who,
        host,
        network: settings.network,
        chain: settings.chainId,
        rules: receiveRules(),
        query: (filters, options) =>
          queryEventsHttp(
            filters as Parameters<typeof queryEventsHttp>[0],
            options,
          ),
        readDeals: async () => {
          const read = await readKeepState({
            ...source,
            files: parts,
            roots: rootsNow,
          });
          return {
            deals: read.deals,
            periodNow: read.periodNow,
            stake: read.terms.stake,
          };
        },
        staked: (operators, stake) =>
          stakedOperators({ read: source.read, stake, operators, signal }),
        stream: serverFetchStream(),
        fetch: (url, init) => fetch(url, init),
        now: () => Math.floor(Date.now() / 1000),
        signal,
        onStep: (index, total) =>
          setDelivery({ kind: "sending", index, total }),
      });
      if (signal.aborted) return;
      const text = deliveryText(sent);
      setDelivery(text ? { kind: "text", text } : null);
    } catch {
      if (signal.aborted) return;
      setDelivery({ kind: "text", text: SEND_LOOKUP_FAILED });
    } finally {
      if (delivering.current === controller) delivering.current = null;
    }
  };

  /** One run: from the choice (fresh lists) or finishing what an earlier run left (the lists carry on). */
  const go = (finishing: boolean) =>
    latch.run(async () => {
      if (!files || !account || !quote || months === null) return;
      const shown = quote.total;
      stop();
      const controller = new AbortController();
      running.current = controller;
      const { signal } = controller;
      if (!finishing) {
        setOpened([]);
        setAlreadyKept([]);
        setLeft([]);
      }
      setProblem(null);
      try {
        // 1. Every file read back from the server once: its opening, and proof the server holds what operators fetch.
        const unread = files.filter((f) => !openings.current.has(f.hash));
        if (unread.length > 0) {
          setPhase("reading");
          const read = await readOpenings({
            files: unread,
            host,
            stream: serverFetchStream(),
            signal,
            onProgress: (done, total) =>
              setProgress({ kind: "reading", done, total }),
          });
          for (const [hash, opening] of read)
            openings.current.set(hash, opening);
        }
        const rootsNow = new Map<string, string>();
        for (const [hash, o] of openings.current)
          rootsNow.set(hash, dealRoot(o.tree, o.size));
        setRoots(rootsNow);
        // 2. The chain again, with the roots: nothing is sent above the price shown, or on half a read.
        const fresh = await readKeepState({
          ...source,
          files,
          account,
          roots: rootsNow,
        });
        if (signal.aborted) return;
        queryClient.setQueryData(stateKey, fresh);
        const checked = checkBeforeSending({
          files,
          fresh,
          roots: rootsNow,
          months,
          copies,
          rate: settings.rate,
          shown,
        });
        if (!checked.ok) {
          setProblem(checked.problem);
          setPhase(checked.priceChanged ? "choosing" : "stopped");
          return;
        }
        // 3. One deal per file, each checked against the chain right before it is sent.
        const terms = fresh.terms;
        const stillNeeded = keepStillNeeded({
          account,
          check: (file: KeepFile) =>
            fileStillNeeded({
              ...source,
              terms,
              part: file.part,
              root: rootsNow.get(file.part.hash),
            }),
        });
        const pressFile = async (file: KeepFile) => {
          const outcome = await pressPot(
            keepPressInput({
              wallet: wallet.wallet,
              account,
              chainId: settings.chainId,
              network: settings.network,
              dollar: terms.dollar,
              file,
              stillNeeded,
              landedFrom: (from) =>
                dealLandedFrom({
                  ...source,
                  terms,
                  part: file.part,
                  root: rootsNow.get(file.part.hash),
                  payer: from,
                }),
            }),
          );
          if (!outcome.ok && outcome.accountChanged)
            void rereadWallet(queryClient);
          return outcome;
        };
        setPhase("sending");
        const run = await runKeep({
          toOpen: checked.quote.files.map((f) => ({
            part: f.part,
            terms: f.terms,
            opening: openings.current.get(f.part.hash) as DealOpening,
          })),
          pressFile,
          stillNeeded,
          signal,
          onStep: (step) => setProgress({ kind: "step", step }),
          keptEarlier: finishing ? opened.length + alreadyKept.length : 0,
        });
        if (signal.aborted) return;
        setOpened((was) => add(was, run.opened));
        setAlreadyKept((was) => add(was, run.alreadyKept));
        setLeft(run.left);
        setProblem(run.problem);
        setPhase(run.left.length === 0 ? "done" : "stopped");
        if (run.opened.length > 0) void deliver(run.opened, rootsNow, account);
      } catch (error) {
        if (signal.aborted) return;
        setProblem(
          error instanceof KeepStop ? keepStopText(error.reason) : READ_FAILED,
        );
        setPhase("stopped");
      } finally {
        if (running.current === controller) running.current = null;
        setSettling(false);
        setProgress(null);
        // Whatever landed is read again: this dialog's numbers, the line under the post, and the dollars on the page.
        void queryClient.invalidateQueries({ queryKey: ["storage"] });
        void queryClient.invalidateQueries({ queryKey: ["pot"] });
      }
    });

  /** Why nothing can be offered yet, read from the chain: null while it loads or when all is well. */
  // A failure stays on screen while Try again reads again (React Query drops it back to "pending" meanwhile), so the
  // button the person pressed, and their focus on it, are not taken away mid-read.
  const listRetry = useReadRetry(list, ["storage", "list", video.list.hash]);
  const stateRetry = useReadRetry(state, stateKey);
  const readProblem =
    listRetry.error !== null || stateRetry.error !== null
      ? READ_FAILED
      : state.data && !state.data.complete
        ? INCOMPLETE_READ
        : state.data && offered.length === 0
          ? NO_LENGTH
          : null;

  return {
    wallet,
    /** The lengths offered (months) and copies; the chosen ones. */
    offered,
    copiesOffered: KEEP_COPIES,
    months,
    setMonths,
    copies,
    setCopies,
    /** Every file of the video, in its list's order; null until the list is read. */
    files,
    /** The network's terms as last read; null until read. */
    terms: state.data?.terms ?? null,
    /** True while the list and the chain are first read. */
    loading: list.isPending || (files !== null && state.isPending),
    readProblem,
    /** What keeping the files not yet kept costs, and until when; null until it can be worked out. */
    quote,
    /** Files kept already (by anyone), with until when. */
    keptBefore: plan?.kept ?? [],
    balance: state.data?.balance ?? null,
    phase,
    progress,
    opened,
    alreadyKept,
    left,
    problem,
    /** Where sending the opened files straight to servers is, or what it came to; null when there is nothing to say. */
    delivery,
    /** Keep the files at the price shown. */
    start: () => go(false),
    /** Keep what a stopped run left, read afresh: what was opened meanwhile is not paid for again. */
    finish: () => go(true),
    /** Stop reading and sending (closing the dialog). */
    stop,
    /** Read the list, or the chain, again after a read failed or could not be finished. */
    retry: () => {
      // The run's own "couldn't read" goes with the read problem it repeats: a read that comes back clears both.
      setProblem((was) => (was === READ_FAILED ? null : was));
      if (listRetry.error !== null) listRetry.retry();
      else stateRetry.retry();
    },
    /**
     * A run called off by closing the dialog still waits on the wallet's answer to the call it had out: a press does
     * nothing until it is answered, so the dialog says so instead of offering a press that silently does nothing.
     */
    settling,
    /** Nothing left to pay, but only by copies someone else's deals keep, not checked yet: the press checks them. */
    unchecked,
    /** A read is going (a first read, or one asked again). */
    retrying: list.isFetching || state.isFetching,
  };
}
