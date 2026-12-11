/**
 * Every sentence on the live test page, and the plain words for each way a live can go wrong. The page is a test page for
 * the first slice of live video (docs/next-version/LIVE-VIDEO.md), reached by its address and in no menu.
 *
 * Alias-free: `live-copy.test.mjs` drives it under `node --test`.
 */

import { APP_NAME } from "@creaton/core/brand.ts";

export const LIVE_COPY = {
  title: "Live video test",
  note: "A test page for trying live video against a stand-in helper on this computer. It is not part of the app yet.",
  goLiveHeading: "Go live (test)",
  goLive: "Go live (test)",
  end: "End the live",
  helperLabel: "Helper address",
  helperHint:
    "Where the stand-in helper runs. Give two addresses, separated by a comma, to let watchers fall back to a second one.",
  sourceLabel: "Picture",
  sourceClock: "Test picture with a clock",
  sourceCamera: "Camera",
  pieceLabel: "Piece length",
  piece1: "1 second",
  piece2: "2 seconds",
  sizeLabel: "Size",
  sizeLarge: "Large (720 lines)",
  sizeSmall: "Small (360 lines)",
  keepOpen: `Keep ${APP_NAME} open and in front while you are live.`,
  starting: "Starting the live.",
  youAreLive: "You are live.",
  ending: "Ending the live.",
  ended: "The live has ended.",
  longest: "This was the longest a live can be, so it ended.",
  linkLabel: "Link for watchers",
  openLink: "Open it in a new window",
  watchHere: "Watch in this window",
  watchHeading: "Watch",
  helperControls: "Helper controls (test only)",
  backToLive: "Back to live",
  behind: "Seconds behind the newest piece",
  pictureLate: "Seconds late by the clock in the picture",
  received: "Pieces received",
  refused: "Pieces refused",
  headsRefused: "Notes refused",
  lost: "Pieces lost",
  joinedAt: "Started at piece",
  stateWaiting: "Waiting for the live to start.",
  stateLive: "Live",
  stateMayStop: "Live may have stopped.",
  stateStopped: "This live has stopped.",
  stateEnded: "The live has ended.",
  stateTrouble: "This live can't be read from the helper right now.",
  stateNoPlayer: "This browser can't play a live.",
  paused: "The picture is paused. Press play, or Back to live.",
  technical: "Technical details",
  cannotWatch: "This link is not one this page can watch.",
} as const;

const FAILURE_WORDS = {
  behind:
    "Your connection can't keep up with the live, so it ended. Try a smaller size, or a better connection.",
  refused: "The helper refused the video, so the live ended.",
  unreachable:
    "The helper didn't answer, so the live ended. Check it is running, then try again.",
  stalled: `${APP_NAME} was not in front, so the live ended. Keep this page open while you are live.`,
  pictureLost:
    "The camera stopped, so the live ended. Check that it is connected and allowed, then try again.",
  encoder:
    "This computer can't encode video fast enough, so the live ended. Try a smaller size.",
  noEncoder: "This browser can't prepare video for a live.",
  noPicture:
    "The picture could not be read. Allow the camera, or choose the test picture.",
  helper:
    "The helper could not be reached. Check its address and that it is running.",
  other: "The live could not start. Try again.",
} as const;

export type LiveFailureWords = keyof typeof FAILURE_WORDS;

/** What to tell the creator when their live could not start or had to end. */
export function liveFailureWords(failure: LiveFailureWords): string {
  return FAILURE_WORDS[failure];
}

/** One line for the viewer's state, from the session's status. */
export function stateWords(
  status:
    | "waiting"
    | "live"
    | "may-stop"
    | "stopped"
    | "ended"
    | "trouble"
    | "player-failed",
): string {
  switch (status) {
    case "waiting":
      return LIVE_COPY.stateWaiting;
    case "live":
      return LIVE_COPY.stateLive;
    case "may-stop":
      return LIVE_COPY.stateMayStop;
    case "stopped":
      return LIVE_COPY.stateStopped;
    case "ended":
      return LIVE_COPY.stateEnded;
    case "trouble":
      return LIVE_COPY.stateTrouble;
    case "player-failed":
      return LIVE_COPY.stateNoPlayer;
  }
}

/** Seconds as the page shows them: one decimal, or a dash before there is a number. */
export function secondsText(value: number | null): string {
  return value === null ? "–" : `${value.toFixed(1)} s`;
}
