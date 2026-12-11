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

import { draftReducer, IDLE_DRAFT, type VideoDraft } from "./lib/draft-state";
import type { EncodedVideo } from "./lib/encode";
import type { Prepared, Report } from "./lib/prepare";
import {
  type PrivateChoice,
  PUBLIC_CHOICE,
  withOpening,
} from "./lib/private-choice";
import { originalAfterFailure, videoFailureWords } from "./lib/video-copy";

export interface VideoDraftControls {
  draft: VideoDraft;
  /** Whether the next video picked is made private, and its free opening. Changes nothing for a video in flight. */
  choice: PrivateChoice;
  setPrivate(on: boolean): void;
  setOpening(seconds: number): void;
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

  const pick = useCallback(
    (picked: File) => {
      const gen = next();
      file.current = picked;
      const request = choice.on
        ? { openingSeconds: choice.openingSeconds }
        : undefined;
      sealed.current = request !== undefined;
      setSealedOpening(request ? request.openingSeconds : null);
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
          return upload(steps, signal, report, gen);
        },
        picked,
      );
    },
    [choice, next, run, upload],
  );

  const clear = useCallback(() => {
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
        return upload(steps, signal, report, gen);
      },
      picked,
    );
  }, [draft, run, upload]);

  // Leaving the page stops the work and lets go of the prepared video.
  useEffect(
    () => () => {
      work.current?.abort();
      held.current = null;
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

  return {
    draft,
    choice,
    setPrivate,
    setOpening,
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
