/**
 * The browser's parts of a live, handed to the creator (`live-creator.ts`): the camera or the test picture, the check of
 * which picture family this browser can encode and play, and the encoder. Kept apart so the creator's state machine, with
 * everything that can go wrong in it, is tested without a browser.
 */

import { makeNip98AuthHeader } from "@creaton/core/client/nip98.ts";
import { signDelegation } from "@creaton/core/storage/live-delegation.ts";
import type { PictureFamily } from "@creaton/core/storage/video-encode-plan.ts";
import { bytesToHex } from "@noble/hashes/utils.js";
import { accountSecret } from "./account-keys";
import type {
  LiveParts,
  PendingEnd,
  PendingEnds,
  ServerParts,
} from "./live-creator";
import { LiveEncoder } from "./live-encode";
import {
  type LiveSource,
  openCameraSource,
  openClockSource,
} from "./live-source";
import { liveStep } from "./live-step";
import { playsType } from "./playback-source";
import { VideoStop } from "./video-copy";

/** The first picture family whose encoder and player both take the size: H.264 first, then VP9. */
async function chooseFamily(
  source: LiveSource,
  lines: number,
): Promise<PictureFamily> {
  for (const family of ["avc", "vp9"] as const) {
    const step = liveStep(source, family, lines);
    let encodes = false;
    try {
      encodes =
        (
          await VideoEncoder.isConfigSupported({
            codec: step.codecString,
            width: step.width,
            height: step.height,
            bitrate: step.bitsPerSecond,
            framerate: step.framesPerSecond,
            latencyMode: "realtime",
            ...(family === "avc" ? { avc: { format: "avc" as const } } : {}),
          })
        ).supported === true;
    } catch {
      encodes = false;
    }
    if (encodes && playsType(`video/mp4; codecs="${step.codecString}"`)) {
      return family;
    }
  }
  throw new VideoStop("cannot-prepare");
}

const PENDING_KEY = "creaton.live.pending-ends";

/** The lives not yet confirmed ended, kept in this browser. Storage that cannot be read or written keeps nothing. */
function browserPending(): PendingEnds {
  return {
    load: () => {
      try {
        const parsed: unknown = JSON.parse(
          localStorage.getItem(PENDING_KEY) ?? "[]",
        );
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(
          (entry): entry is PendingEnd =>
            typeof entry?.base === "string" &&
            typeof entry?.session === "string" &&
            /^[a-z0-9-]{8,64}$/.test(entry.session),
        );
      } catch {
        return [];
      }
    },
    save: (list) => {
      try {
        localStorage.setItem(PENDING_KEY, JSON.stringify(list));
      } catch {
        // Nothing can be kept here: a live this page cannot end is ended by the server's own cutoff.
      }
    },
  };
}

export const browserParts: LiveParts = {
  supported: () =>
    typeof VideoEncoder !== "undefined" &&
    typeof OffscreenCanvas !== "undefined",
  openSource: (kind, signal) =>
    kind === "camera"
      ? openCameraSource(signal)
      : Promise.resolve(openClockSource()),
  chooseFamily,
  startEncoder: (input) => LiveEncoder.start(input),
  pending: browserPending(),
};

/**
 * Going live on this server: the account signs the permission for the live's key with its own secret key (so a browser
 * extension, which never hands the key over, cannot go live this way), and signs the requests that start and end it.
 */
export function serverParts(base: string): ServerParts {
  return {
    base,
    permission: (key, nowSeconds, seconds) => {
      const secret = accountSecret();
      return secret
        ? signDelegation(bytesToHex(secret), key, nowSeconds, seconds)
        : null;
    },
    authorize: (url, method, body) =>
      makeNip98AuthHeader(
        url,
        method,
        body === undefined ? undefined : { body },
      ),
  };
}

/**
 * Whether this page holds the account's secret key: going live on the server needs it (the account signs the permission),
 * and so does watching there (every read is signed, and a browser extension would ask the person each time).
 */
export function canGoLiveOnServer(): boolean {
  return accountSecret() !== null;
}
