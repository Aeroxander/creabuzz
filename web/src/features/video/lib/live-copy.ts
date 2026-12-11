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
  transportLabel: "Where to send it",
  transportHelper: "A helper on this computer",
  transportServer: "This server",
  serverNote:
    "Goes live through this server: only members can watch, and a moderator can end it.",
  serverNeedsKey:
    "Going live on the server needs the secret key kept in this browser. It cannot be done with a browser extension.",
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
  stateEndedByModerator: "A moderator ended this live.",
  stateEndedByLimit: "This live reached its limit and ended.",
  stateTrouble: "This live can't be read from the helper right now.",
  stateNoPlayer: "This browser can't play a live.",
  stateLocked: "Backers only.",
  paused: "The picture is paused. Press play, or Back to live.",
  technical: "Technical details",
  cannotWatch: "This link is not one this page can watch.",
  watchNeedsKey:
    "Watching a live on the server needs the secret key kept in this browser. It cannot be done with a browser extension.",
  serverNotReady:
    "This server cannot show this live yet. Open the link on the server it came from, or reload this page and try again.",
  onlyMembers: "Only members of this community can watch this live.",
  notHere:
    "This server does not have this live. Check that the link is the whole link you were given.",
} as const;

const FAILURE_WORDS = {
  behind:
    "Your connection can't keep up with the live, so it ended. Try a smaller size, or a better connection.",
  refused: "The helper refused the video, so the live ended.",
  serverEnded:
    "The server ended this live (a moderator ended it, it reached its limit, or your permission to post ran out). Start a new live to go on.",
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
  serverUnreachable:
    "This server didn't answer, so the live ended. Check your connection, then start a new live.",
  serverRefused:
    "This server refused the video, so the live ended. Try a smaller size, then start a new live.",
  permissionRefused:
    "The server did not accept your permission to post. Check that this computer's clock is right, then try again.",
  other: "The live could not start. Try again.",
  notAllowed:
    "You are not allowed to go live on this server. Ask an admin to let you.",
  alreadyLive:
    "You are already live. End that live before you start another. If you just closed a live, wait a couple of minutes and try again.",
  serverBusy:
    "This server has as many lives running as it can hold right now. Try again in a little while.",
  noLiveOnServer: "This server does not have live video turned on.",
  noServerKey:
    "Going live on the server needs the secret key kept in this browser.",
  nextKeyMissing:
    "This month is nearly over and next month's key is not made yet, so a live for backers cannot start. Make next month's key, then try again.",
  noKeyForLive:
    "The key for this live isn't kept in this browser, so a live for backers cannot start here. Open it in the browser where your keys are kept.",
  noKeyYet:
    "You have no key for your backers yet. Choose Private video when you post a video, which makes it, then come back and go live for backers.",
  nextKeyNotReady:
    "Next month's key was not ready when this month ended, so the live stopped there. It never went on without the key. Start a new live once the key is made.",
  tooManyKeys:
    "This live changed its key as often as it can, so it ended. Start a new live.",
  sealFailed:
    "The video could not be locked for your backers, so the live ended. Nothing was sent unlocked. Try again.",
  badTestKeys:
    "The test key settings must be whole numbers: seconds from 5 to 3600, and keys made for 0 to 64 stretches.",
  needSignIn:
    "A live for backers needs the secret key kept in this browser, to lock the video. Sign in with it, then try again.",
} as const;

export type LiveFailureWords = keyof typeof FAILURE_WORDS;

/** What to tell the creator when their live could not start or had to end. */
export function liveFailureWords(failure: LiveFailureWords): string {
  return FAILURE_WORDS[failure];
}

/** The words for a server's answer to starting a live, from its status; anything unexpected is the general one. */
export function startRefusalWords(status: number): LiveFailureWords {
  switch (status) {
    case 401:
    case 403:
      return "notAllowed";
    case 400:
      return "permissionRefused";
    case 404:
      return "noLiveOnServer";
    case 409:
      return "alreadyLive";
    case 429:
    case 503:
      return "serverBusy";
    default:
      return "other";
  }
}

/** One line for an ended live, from who ended it (the server's own word); the plain "ended" when it is not known. */
export function endedWords(by: string | null): string {
  switch (by) {
    case "moderator":
    case "restricted":
      return LIVE_COPY.stateEndedByModerator;
    case "length":
    case "key_window":
    case "quiet":
      return LIVE_COPY.stateEndedByLimit;
    default:
      return LIVE_COPY.stateEnded;
  }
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
    | "locked"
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
    case "locked":
      return LIVE_COPY.stateLocked;
    case "player-failed":
      return LIVE_COPY.stateNoPlayer;
  }
}

/** Seconds as the page shows them: one decimal, or a dash before there is a number. */
export function secondsText(value: number | null): string {
  return value === null ? "–" : `${value.toFixed(1)} s`;
}
