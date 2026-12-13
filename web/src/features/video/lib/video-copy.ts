/**
 * Every sentence a person reads while adding a video to a post, and the plain words for each way it can go wrong.
 *
 * Alias-free: `video-copy.test.mjs` drives it under `node --test`, and checks no sentence names the machinery.
 */

import { uploadFailureWords } from "@creaton/core/client/media-refusal.ts";
import type { FailureWords } from "@creaton/core/client/readable-error.ts";
import { DESCRIPTOR_MISMATCH } from "../../../shared/lib/descriptor-check.ts";
import { originalOffered } from "./draft-state.ts";
import { SALE_STOP_BY_WHY } from "./sale-copy.ts";
import {
  KeysElsewhereError,
  KeysNotKeptError,
  KeysUnreadableError,
} from "./private-keys.ts";

export const VIDEO_COPY = {
  add: "Add a video",
  cancel: "Cancel",
  cancelName: "Cancel the video",
  remove: "Remove the video",
  postOriginal: "Post the original file",
  tryAgain: "Try again",
  tryAgainName: "Try again to upload the video",
  ready: "Your video is ready.",
  originalReady: "Your video is ready. It will play as it was filmed.",
  dropHint: "Drop a picture or a video to add it",
  dropBusy: "Wait until your video is ready, or cancel it first.",
  noVideoHere: "A video can't be added here. Add it to a post of its own.",
  poster: "The first picture of your video",
  keepOpen: "Keep this page open. Preparing pauses while it's hidden.",
  paused: "Paused until you come back to this page.",
  leave: "Leave this page? Your video will be lost.",
  cannotPrepare: "This browser can't prepare videos.",
  cannotRead: "This video can't be read in this browser.",
  /** What to do next after a stop, when the original can be posted. */
  withOriginal:
    "You can post the original file as it is, or try another browser.",
  /** What to do next when the original is not an MP4, so it cannot be posted as it is. */
  notMp4: "Try another browser, or a video saved as MP4.",
  /** What to do next when the original is over the server's limit. */
  originalTooBig: "Try another browser, or a shorter video.",
  tooLong: "This video is longer than 10 minutes. Choose a shorter one.",
  tooBig: "This video is too big for this server. Choose a shorter one.",
  mismatch: "The server kept a different file than the one sent. Try again.",
  failed: "Your video wasn't prepared. Try again, or choose another file.",
  uploadFailed:
    "Your video is ready but didn't finish uploading. Check your connection, then try again.",
  /** What to do next after a stop when the video is private: its original file is never posted instead. */
  privateNoOriginal:
    "A private video is never posted as the original file. Try another browser.",
  openingTooLong:
    "This video is no longer than its free opening, so none of it would be private. Choose a shorter free opening, or post it as an ordinary video.",
  privateUnavailable:
    "This account signs in a way that doesn't let this browser keep private-video keys. Use an account made with a recovery key, or post this as an ordinary video.",
  keysElsewhere:
    "Your private videos' keys are in another browser, or were cleared from this one, so a new private video wasn't started. Post it from the browser you used before, or post it as an ordinary video.",
  keyNotKept:
    "Your private video wasn't started, because this browser couldn't keep its key. Free some space in this browser, then try again.",
  keysUnreadable:
    "This browser keeps keys for private videos that this account can't open, so a new private video wasn't started. Sign in with the account that posted them, or post this one as an ordinary video.",
} as const;

export function preparingWords(percent: number): string {
  return `Preparing your video… ${percent}%`;
}

/** The file being sent, counted from 1, so the line never reads "0 of 12". */
export function uploadingWords(done: number, total: number): string {
  return `Uploading… ${Math.min(done + 1, total)} of ${total}`;
}

/**
 * The percent to announce to a screen reader: only each tenth, so it hears "10%", "20%", … and not every step. The
 * line on screen shows every percent; the announced copy changes only at these.
 */
export function announceStep(percent: number): number {
  if (!Number.isFinite(percent) || percent <= 0) return 0;
  return Math.min(100, Math.floor(percent / 10) * 10);
}

/** Why a video cannot be prepared or posted, as one of a few known reasons. */
export type VideoStopCode =
  | "cannot-prepare"
  | "cannot-read"
  | "too-long"
  | "too-big"
  /** A private video whose free opening is as long as the video. */
  | "opening-too-long"
  /** A private video, and no key of the account that this page can use. */
  | "private-unavailable";

/** A known reason the preparation stopped. Its message is the code; people read `videoFailureWords`. */
export class VideoStop extends Error {
  readonly code: VideoStopCode;
  constructor(code: VideoStopCode) {
    super(code);
    this.name = "VideoStop";
    this.code = code;
  }
}

const STOP_WORDS: Record<VideoStopCode, string> = {
  "cannot-prepare": VIDEO_COPY.cannotPrepare,
  "cannot-read": VIDEO_COPY.cannotRead,
  "too-long": VIDEO_COPY.tooLong,
  "too-big": VIDEO_COPY.tooBig,
  "opening-too-long": VIDEO_COPY.openingTooLong,
  "private-unavailable": VIDEO_COPY.privateUnavailable,
};

/** True when the browser could not prepare the video, so the original may be posted instead. */
export function mayPostOriginalAfter(error: unknown): boolean {
  return (
    error instanceof VideoStop &&
    (error.code === "cannot-prepare" || error.code === "cannot-read")
  );
}

/**
 * Whether the original file may be posted instead after a failure. Never for a private video: posting its original
 * would show everyone the video its creator chose to keep private.
 */
export function originalAfterFailure(
  error: unknown,
  file: { type: string; size: number },
  sealed: boolean,
): boolean {
  return !sealed && mayPostOriginalAfter(error) && originalOffered(file);
}

/** The picked file, and whether the server would take it as it is (`originalOffered`). */
export interface OriginalChoice {
  file: { type: string; size: number };
  offered: boolean;
}

/**
 * What to say next after the browser could not prepare or read the video: post the original when it is offered, and
 * otherwise why it cannot be (not an MP4, or over the server's limit) and what to try instead. The words and the
 * "Post the original file" button come from the same `offered`, so the sentence never invites what is not there.
 */
function nextStepAfterStop(original: OriginalChoice | null): string {
  if (!original) return VIDEO_COPY.notMp4;
  if (original.offered) return VIDEO_COPY.withOriginal;
  return original.file.type === "video/mp4"
    ? VIDEO_COPY.originalTooBig
    : VIDEO_COPY.notMp4;
}

/**
 * A failed preparation or upload in plain words, with the browser's or server's own words kept for Technical details.
 * `original` is the picked file and whether it may be posted as it is; `uploading` says the video was prepared and
 * only the upload failed (so the words say it is ready, and "Try again" picks the upload up again).
 */
export function videoFailureWords(
  error: unknown,
  context: {
    original?: OriginalChoice | null;
    uploading?: boolean;
    /** The video being added is private: the original file is never offered. */
    sealed?: boolean;
  } = {},
): FailureWords {
  if (error instanceof KeysElsewhereError) {
    return { text: VIDEO_COPY.keysElsewhere, detail: null };
  }
  if (error instanceof KeysNotKeptError) {
    return { text: VIDEO_COPY.keyNotKept, detail: error.reason };
  }
  if (error instanceof KeysUnreadableError) {
    return { text: VIDEO_COPY.keysUnreadable, detail: null };
  }
  // A stop of putting the video up for sale (`SaleStop`, named by its `why`): the module that throws it is loaded only for a sale.
  if (error instanceof Error && error.name === "SaleStop") {
    const why = (error as Error & { why?: string }).why ?? "";
    const text = Object.keys(SALE_STOP_BY_WHY).includes(why)
      ? SALE_STOP_BY_WHY[why as keyof typeof SALE_STOP_BY_WHY]
      : null;
    if (text) return { text, detail: null };
  }
  if (error instanceof VideoStop) {
    const text = STOP_WORDS[error.code];
    if (!mayPostOriginalAfter(error)) return { text, detail: null };
    return {
      text: `${text} ${
        context.sealed
          ? VIDEO_COPY.privateNoOriginal
          : nextStepAfterStop(context.original ?? null)
      }`,
      detail: null,
    };
  }
  const raw = error instanceof Error ? error.message : String(error);
  if (raw === DESCRIPTOR_MISMATCH) {
    return { text: VIDEO_COPY.mismatch, detail: raw };
  }
  return uploadFailureWords(
    error,
    context.uploading ? VIDEO_COPY.uploadFailed : VIDEO_COPY.failed,
  );
}
