/**
 * A video in the post being written: pick a file, and the browser prepares and uploads it; or, when it cannot, the
 * original file may be posted as it is. One pick at a time: a new pick, Cancel, Remove and leaving the page each stop
 * the work in flight, and its late results are dropped (`draft-state.ts`).
 *
 * Preparing and uploading are two steps. The prepared video is kept (as Blobs the browser may hold on disk) until it is
 * uploaded or the draft goes, so an upload that fails can be sent again ("Try again") from the first file the server
 * did not take, without preparing again.
 */

import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import type { PostVideo } from "@creaton/core/social/post-video.ts";

import { draftReducer, IDLE_DRAFT, type VideoDraft } from "./lib/draft-state";
import type { EncodedVideo } from "./lib/encode";
import type { SaleTerms } from "./lib/item-publish";
import type { Prepared, Report } from "./lib/prepare";
import {
  type PrivateChoice,
  PUBLIC_CHOICE,
  withBackersFree,
  withOpening,
  withPrice,
} from "./lib/private-choice";
import { SALE_STOP_WORDS, type SaleStepName } from "./lib/sale-copy";
import { SaleGate } from "./lib/sale-gate";
import type { SaleRun } from "./lib/sale-run";
import { saleChoiceOf } from "./lib/sale-terms";
import type { SaleSetup } from "./lib/sale-wire";
import { originalAfterFailure, videoFailureWords } from "./lib/video-copy";

/** What putting the video up for sale came to: the video to post (the files may have been made again), or why not. */
type SellResult = { ok: true; video: PostVideo } | { ok: false; words: string };

export interface VideoDraftControls {
  draft: VideoDraft;
  /** Whether the next video picked is made private, and its free opening. Changes nothing for a video in flight. */
  choice: PrivateChoice;
  setPrivate(on: boolean): void;
  setOpening(seconds: number): void;
  /** The price to watch, as typed; empty keeps the video for the people who back the creator. */
  setPrice(text: string): void;
  setBackersFree(on: boolean): void;
  /**
   * Where a video for sale is sold from: the project, the account and the sender that acts for it, or null while none is
   * ready (no project, a project run by two people, no wallet connected). Set by the sale fields (`SaleFields`).
   */
  setSale(setup: SaleSetup | null): void;
  /** A video with a price cannot be picked until its sale is set up and the price is one the shop takes; the fields say why. */
  pickBlocked: boolean;
  /** The video in this draft is put up for sale when the post is sent: `sell` first. */
  forSale: boolean;
  /** What putting it up for sale is doing now, or null. */
  saleStep: SaleStepName | null;
  /** A press is running (from the click to its end, including the first look at the network, before any step is named). */
  selling: boolean;
  /** The sale of this draft's video is on the network and only its post is left: the video cannot be removed until it is posted. */
  saleLive: boolean;
  /** Said once, when another post went up first and the video was made again. */
  saleNote: string | null;
  /**
   * Puts the video up for sale: settles with the network first (a sale that already went through asks nothing), asks the wallet
   * at most once, and answers with the video to post. Null when a press is already running. Pressed again after any stop.
   */
  sell(): Promise<SellResult | null>;
  /** The post is out: the note kept for finishing it after a reload is dropped. */
  posted(): void;
  /**
   * The free opening, in seconds, of the private video in this draft; null for an ordinary one. Fixed when the video
   * was picked: changing the choice afterwards does not change a video already being made.
   */
  sealedOpening: number | null;
  /** The poster made in this browser, as an address for the preview; revoked when the draft changes. */
  preview: string | null;
  /** True while the page is hidden: preparing waits until it is seen again. */
  hidden: boolean;
  pick(file: File): void;
  /** Stops the work in flight; nothing is posted. */
  cancel(): void;
  /** Takes the video out of the post (also used once the post is sent). */
  remove(): void;
  postOriginal(): void;
  /** Sends the prepared video again after its upload failed. */
  retryUpload(): void;
}

function isCancel(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

type Steps = typeof import("./lib/prepare");

/** A prepared video waiting to be (or being) uploaded, for one generation, with the files the server took. */
interface Held {
  gen: number;
  encoded: EncodedVideo;
  confirmed: Map<string, string>;
}

/**
 * The sale of the video in a generation: where it is sold from, its terms, the run once the servers have proved themselves, and
 * the gate that says who may touch the video while it is put up (`sale-gate.ts`).
 */
interface SaleHold {
  gen: number;
  setup: SaleSetup;
  terms: SaleTerms;
  run: SaleRun | null;
  gate: SaleGate;
}

function subscribeVisibility(changed: () => void): () => void {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
}
const pageHidden = () => document.visibilityState === "hidden";

type WakeLock = { request(type: "screen"): Promise<{ release(): unknown }> };

/**
 * Keeps the screen on while `on` (a phone that locks hides the page, and preparing then waits). The browser lets go of
 * the lock when the page is hidden, so it is asked for again when the page comes back; it is released whenever `on`
 * ends or the composer goes. A lock granted after that is released at once.
 */
function useWakeLock(on: boolean): void {
  useEffect(() => {
    const wakeLock = (navigator as Navigator & { wakeLock?: WakeLock })
      .wakeLock;
    if (!on || !wakeLock) return;
    let alive = true;
    let held: { release(): unknown } | null = null;
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      wakeLock.request("screen").then(
        (lock) => {
          if (alive) held = lock;
          else void lock.release();
        },
        () => {},
      );
    };
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", ask);
      void held?.release();
      held = null;
    };
  }, [on]);
}

export function useVideoDraft(): VideoDraftControls {
  const [draft, dispatch] = useReducer(draftReducer, IDLE_DRAFT);
  const [preview, setPreview] = useState<string | null>(null);
  const [choice, setChoice] = useState<PrivateChoice>(PUBLIC_CHOICE);
  const [sealedOpening, setSealedOpening] = useState<number | null>(null);
  /** Whether the video in this draft is private, as it was when picked: its original file is then never posted. */
  const sealed = useRef(false);
  const hidden = useSyncExternalStore(
    subscribeVisibility,
    pageHidden,
    () => false,
  );
  const generation = useRef(0);
  const work = useRef<AbortController | null>(null);
  const file = useRef<File | null>(null);
  const held = useRef<Held | null>(null);
  const saleHold = useRef<SaleHold | null>(null);
  const [saleSetup, setSale] = useState<SaleSetup | null>(null);
  const [forSale, setForSale] = useState(false);
  const [saleStep, setSaleStep] = useState<SaleStepName | null>(null);
  const [saleNote, setSaleNote] = useState<string | null>(null);
  const [saleLive, setSaleLive] = useState(false);
  const [selling, setSelling] = useState(false);

  useWakeLock(draft.step === "preparing");

  // The preview's address is let go of whenever it changes and when the composer goes away.
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  /** Stops what is in flight, lets go of any prepared video, and starts a new generation. */
  const next = useCallback(() => {
    work.current?.abort();
    work.current = null;
    held.current = null;
    // The video's key and the servers' shares are wiped with the draft.
    saleHold.current?.run?.dispose();
    saleHold.current = null;
    setForSale(false);
    setSaleNote(null);
    setSaleLive(false);
    generation.current += 1;
    setPreview(null);
    return generation.current;
  }, []);

  /**
   * Runs one piece of work for generation `gen`, reporting into the draft only while it is still the current one.
   * The job sets `phase.uploading` once its video is prepared, so a failure after that can be sent again.
   */
  const run = useCallback(
    (
      gen: number,
      job: (
        steps: Steps,
        signal: AbortSignal,
        report: Report,
        phase: { uploading: boolean },
      ) => Promise<Prepared>,
      picked: File,
    ) => {
      const controller = new AbortController();
      work.current = controller;
      const { signal } = controller;
      const phase = { uploading: false };
      const report: Report = {
        preparing: (percent) => dispatch({ type: "progress", gen, percent }),
        uploading: (done, total) =>
          dispatch({ type: "uploading", gen, done, total }),
      };
      // Loaded only now: none of the preparing code is in the page until a video is picked.
      import("./lib/prepare")
        .then((steps) => job(steps, signal, report, phase))
        .then((prepared) => {
          if (signal.aborted) return;
          // Every file is on the server: the prepared Blobs are no longer needed.
          if (held.current?.gen === gen) held.current = null;
          if (prepared.poster) setPreview(URL.createObjectURL(prepared.poster));
          dispatch({ type: "ready", gen, video: prepared.video });
        })
        .catch((error: unknown) => {
          if (signal.aborted || isCancel(error)) return;
          const offered = originalAfterFailure(error, picked, sealed.current);
          const retryUpload = phase.uploading && held.current?.gen === gen;
          dispatch({
            type: "failed",
            gen,
            problem: videoFailureWords(error, {
              original: { file: picked, offered },
              uploading: retryUpload,
              sealed: sealed.current,
            }),
            canPostOriginal: offered,
            retryUpload,
          });
        })
        .finally(() => {
          if (work.current === controller) work.current = null;
        });
    },
    [],
  );

  /** Uploads what is held for `gen`, from the first file the server has not taken. */
  const upload = useCallback(
    (steps: Steps, signal: AbortSignal, report: Report, gen: number) => {
      const prepared = held.current;
      if (!prepared || prepared.gen !== gen) {
        return Promise.reject(new Error("nothing prepared to upload"));
      }
      return steps.uploadPrepared(
        prepared.encoded,
        prepared.confirmed,
        signal,
        report,
      );
    },
    [],
  );

  /**
   * Makes the video of generation `gen` for sale: the servers prove themselves (once), then the video is made for the number the
   * contract will give it and uploaded. Run again after a failure it goes on from where it stopped.
   */
  const makeSale = useCallback(
    async (
      steps: Steps,
      signal: AbortSignal,
      report: Report,
      gen: number,
    ): Promise<Prepared> => {
      const hold = saleHold.current;
      const prepared = held.current;
      if (!hold || hold.gen !== gen || !prepared || prepared.gen !== gen)
        throw new Error("nothing prepared to put up for sale");
      if (!hold.run) {
        const started = await steps.startSale({
          setup: hold.setup,
          terms: hold.terms,
          encoded: prepared.encoded,
          confirmed: prepared.confirmed,
          signal,
        });
        // The draft moved on while the servers were asked: this sale's key is wiped, not left in memory.
        if (saleHold.current !== hold) {
          started.dispose();
          throw new DOMException("The video was cancelled.", "AbortError");
        }
        hold.run = started;
      }
      return steps.prepareSale(hold.run, prepared.encoded, signal, report);
    },
    [],
  );

  // What the choice asks for: today's way, a sale to put the video up with, or nothing yet (the fields say why).
  const asked = saleChoiceOf(choice, saleSetup?.plan ?? null);
  const pickBlocked = asked.kind === "blocked";

  const pick = useCallback(
    (picked: File) => {
      // A price typed, and no sale to put it up with: the fields say why, and nothing is started.
      if (asked.kind === "blocked") return;
      const sale =
        asked.kind === "sale" && saleSetup
          ? { setup: saleSetup, terms: asked.terms }
          : null;
      const gen = next();
      file.current = picked;
      const request = choice.on
        ? { openingSeconds: choice.openingSeconds, sale: sale !== null }
        : undefined;
      sealed.current = request !== undefined;
      setSealedOpening(request ? request.openingSeconds : null);
      setForSale(sale !== null);
      saleHold.current = sale
        ? {
            gen,
            setup: sale.setup,
            terms: sale.terms,
            run: null,
            gate: new SaleGate(),
          }
        : null;
      dispatch({ type: "pick", gen });
      run(
        gen,
        async (steps, signal, report, phase) => {
          const encoded = await steps.prepareOnly(
            picked,
            signal,
            report,
            request,
          );
          signal.throwIfAborted();
          held.current = { gen, encoded, confirmed: new Map() };
          phase.uploading = true;
          return sale
            ? makeSale(steps, signal, report, gen)
            : upload(steps, signal, report, gen);
        },
        picked,
      );
    },
    [asked, choice, makeSale, next, run, saleSetup, upload],
  );

  const clear = useCallback(() => {
    // A video being put up for sale is not taken away from under the press, nor once the sale shows (only its post is left).
    if (saleHold.current && !saleHold.current.gate.canRemove()) return;
    file.current = null;
    sealed.current = false;
    setSealedOpening(null);
    dispatch({ type: "clear", gen: next() });
  }, [next]);

  const postOriginal = useCallback(() => {
    const picked = file.current;
    // A private video's original is never posted in its place.
    if (sealed.current) return;
    if (!picked || draft.step !== "failed" || !draft.canPostOriginal) return;
    work.current?.abort();
    const gen = draft.gen;
    dispatch({ type: "postOriginal", gen });
    run(
      gen,
      (steps, signal, report) => steps.postOriginal(picked, signal, report),
      picked,
    );
  }, [draft, run]);

  const retryUpload = useCallback(() => {
    const picked = file.current;
    if (!picked || draft.step !== "failed" || !draft.retryUpload) return;
    if (held.current?.gen !== draft.gen) return;
    work.current?.abort();
    const gen = draft.gen;
    dispatch({ type: "retryUpload", gen });
    run(
      gen,
      (steps, signal, report, phase) => {
        phase.uploading = true;
        return saleHold.current?.gen === gen
          ? makeSale(steps, signal, report, gen)
          : upload(steps, signal, report, gen);
      },
      picked,
    );
  }, [draft, makeSale, run, upload]);

  // Leaving the page stops the work and lets go of the prepared video.
  useEffect(
    () => () => {
      work.current?.abort();
      held.current = null;
      saleHold.current?.run?.dispose();
      saleHold.current = null;
    },
    [],
  );

  const setPrivate = useCallback(
    (on: boolean) => setChoice((now) => ({ ...now, on })),
    [],
  );
  const setOpening = useCallback(
    (seconds: number) => setChoice((now) => withOpening(now, seconds)),
    [],
  );

  const setPrice = useCallback(
    (text: string) => setChoice((now) => withPrice(now, text)),
    [],
  );
  const setBackersFree = useCallback(
    (on: boolean) => setChoice((now) => withBackersFree(now, on)),
    [],
  );

  const sell = useCallback(async (): Promise<SellResult | null> => {
    const hold = saleHold.current;
    if (!hold?.run || hold.gen !== draft.gen || draft.step !== "ready")
      return { ok: false, words: SALE_STOP_WORDS.upload };
    // One press at a time: a second click while the wallet is open starts nothing.
    if (!hold.gate.begin()) return null;
    setSelling(true);
    setSaleNote(null);
    try {
      const outcome = await hold.run.sell({
        say: (step) => setSaleStep(step),
        moved: () => setSaleNote(SALE_STOP_WORDS.moved),
      });
      if (outcome.ok) {
        hold.gate.markLive();
        if (saleHold.current === hold) setSaleLive(true);
      }
      return outcome.ok
        ? { ok: true, video: outcome.built.video }
        : { ok: false, words: outcome.words };
    } finally {
      hold.gate.end();
      setSelling(false);
      setSaleStep(null);
    }
  }, [draft]);

  const posted = useCallback(() => saleHold.current?.run?.posted(), []);

  return {
    draft,
    choice,
    setPrivate,
    setOpening,
    setPrice,
    setBackersFree,
    setSale,
    pickBlocked,
    forSale,
    saleStep,
    selling,
    saleLive,
    saleNote,
    sell,
    posted,
    sealedOpening,
    preview,
    hidden,
    pick,
    cancel: clear,
    remove: clear,
    postOriginal,
    retryUpload,
  };
}
