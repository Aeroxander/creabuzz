/**
 * Which media source this browser plays a stored video through: the classic `MediaSource`, or Apple's
 * `ManagedMediaSource`, the only one an iPhone has (since iOS 17.1). The player, the check of what this device can
 * play, and the composer's plan all ask here, so they agree.
 *
 * A managed source asks for data only while it says it is streaming (`startstreaming` to `endstreaming`), may drop
 * loaded time when it likes (`bufferedchange`), and opens only on a video that does not offer AirPlay of the source
 * (`disableRemotePlayback`). The player follows all three.
 *
 * Alias-free: `mse-player.test.mjs` drives it under `node --test`.
 */

/** The constructor of a media source, with the type check every one of them has. */
interface SourceMaker {
  new (): MediaSource;
  isTypeSupported(type: string): boolean;
}

export interface PlaybackSource {
  make: SourceMaker;
  /** True for a `ManagedMediaSource`. */
  managed: boolean;
}

/** The media source to play through here, or null when there is none. The classic one is preferred where both are. */
export function playbackSource(
  scope: object = globalThis,
): PlaybackSource | null {
  const found = scope as {
    MediaSource?: SourceMaker;
    ManagedMediaSource?: SourceMaker;
  };
  for (const [make, managed] of [
    [found.MediaSource, false],
    [found.ManagedMediaSource, true],
  ] as const) {
    if (make && typeof make.isTypeSupported === "function") {
      return { make, managed };
    }
  }
  return null;
}

/** Whether this browser's player takes a media type (`video/mp4; codecs="…"`). */
export function playsType(type: string, scope: object = globalThis): boolean {
  const source = playbackSource(scope);
  if (!source) return false;
  try {
    return source.make.isTypeSupported(type);
  } catch {
    return false;
  }
}
