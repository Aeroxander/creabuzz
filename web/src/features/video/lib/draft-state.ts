/**
 * A video being added to a post, as plain state: picked, prepared, uploaded, ready to post, failed, or the original
 * file being posted as it is.
 *
 * Every step of the work is asynchronous and can be overtaken: the person cancels, removes the video, or picks
 * another. Each pick (and each cancel or removal) starts a new generation, and every result carries the generation it
 * was started for. A result from an older generation is dropped, so a cancelled preparation can never come back as a
 * ready video and be posted.
 *
 * Alias-free: `draft-state.test.mjs` drives it under `node --test`.
 */

import type { FailureWords } from "@creaton/core/client/readable-error.ts";
import type { PostVideo } from "@creaton/core/social/post-video.ts";
import { UPLOAD_LIMITS } from "@creaton/core/client/upload-limits.ts";

export type VideoDraft =
  | { step: "idle"; gen: number }
  | { step: "preparing"; gen: number; percent: number }
  | { step: "uploading"; gen: number; done: number; total: number }
  | { step: "ready"; gen: number; video: PostVideo }
  | {
      step: "failed";
      gen: number;
      problem: FailureWords;
      /** The original file may be posted as it is. */
      canPostOriginal: boolean;
      /** The video was prepared and only its upload failed: it can be sent again without preparing it again. */
      retryUpload: boolean;
    }
  | { step: "postingOriginal"; gen: number; done: number; total: number };

export type DraftAction =
  /** A new file was picked: a new generation starts preparing. */
  | { type: "pick"; gen: number }
  /** The person stopped the work, or removed the video: a new generation, with nothing in it. */
  | { type: "clear"; gen: number }
  | { type: "progress"; gen: number; percent: number }
  | { type: "uploading"; gen: number; done: number; total: number }
  | { type: "ready"; gen: number; video: PostVideo }
  | {
      type: "failed";
      gen: number;
      problem: FailureWords;
      canPostOriginal: boolean;
      retryUpload?: boolean;
    }
  /** The person asked to post the original instead. */
  | { type: "postOriginal"; gen: number }
  /** The person asked to send the prepared video again after its upload failed. */
  | { type: "retryUpload"; gen: number };

export const IDLE_DRAFT: VideoDraft = { step: "idle", gen: 0 };

/** True while the browser is preparing or uploading: the post waits, and Cancel is offered. */
export function videoWorking(draft: VideoDraft): boolean {
  return (
    draft.step === "preparing" ||
    draft.step === "uploading" ||
    draft.step === "postingOriginal"
  );
}

/** The video to attach to the post: only one whose every file is uploaded and checked. */
export function videoToPost(draft: VideoDraft): PostVideo | null {
  return draft.step === "ready" ? draft.video : null;
}

/**
 * The server takes an original only as an MP4, under its video limit (it then checks the file itself), so posting the
 * original is offered only for such a file.
 */
export function originalOffered(file: { type: string; size: number }): boolean {
  return file.type === "video/mp4" && file.size <= UPLOAD_LIMITS.video;
}

function whole(n: number): number {
  return Math.max(0, Math.floor(Number.isFinite(n) ? n : 0));
}

export function draftReducer(
  draft: VideoDraft,
  action: DraftAction,
): VideoDraft {
  switch (action.type) {
    case "pick":
      return action.gen > draft.gen
        ? { step: "preparing", gen: action.gen, percent: 0 }
        : draft;
    case "clear":
      return action.gen > draft.gen ? { step: "idle", gen: action.gen } : draft;
    default:
      break;
  }
  // A result for an older pick, or for one the person cancelled, changes nothing.
  if (action.gen !== draft.gen) return draft;
  switch (action.type) {
    case "progress":
      return draft.step === "preparing"
        ? { ...draft, percent: Math.min(100, whole(action.percent)) }
        : draft;
    case "uploading":
      if (draft.step === "preparing" || draft.step === "uploading") {
        return {
          step: "uploading",
          gen: draft.gen,
          done: whole(action.done),
          total: whole(action.total),
        };
      }
      if (draft.step === "postingOriginal") {
        return {
          ...draft,
          done: whole(action.done),
          total: whole(action.total),
        };
      }
      return draft;
    case "ready":
      return videoWorking(draft)
        ? { step: "ready", gen: draft.gen, video: action.video }
        : draft;
    case "failed":
      return videoWorking(draft)
        ? {
            step: "failed",
            gen: draft.gen,
            problem: action.problem,
            canPostOriginal: action.canPostOriginal,
            // Only a failure while uploading leaves a prepared video to send again.
            retryUpload:
              action.retryUpload === true && draft.step === "uploading",
          }
        : draft;
    case "postOriginal":
      return draft.step === "failed" && draft.canPostOriginal
        ? { step: "postingOriginal", gen: draft.gen, done: 0, total: 1 }
        : draft;
    case "retryUpload":
      return draft.step === "failed" && draft.retryUpload
        ? { step: "uploading", gen: draft.gen, done: 0, total: 1 }
        : draft;
  }
}
